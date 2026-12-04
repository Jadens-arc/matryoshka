// SPDX-License-Identifier: GPL-3.0-only
// The factory region's HELP section (1.36, D-1466): the words of the FM-1's controls sheet (each line's spec,
// controls-h.ts sheetLines) and of its settings menu's GUIDE (src/fm1-guide.ts), and the lines of each tab of the
// sheet. Firmware before 1.36 compiled them in; 1.36 reads them from the region as it draws a page (firmware/src/factory.c
// fc_help, fc_help_str, fc_help_tab) and shows a short note in their place when the region has none for it.
//
// The section sits between the image body's 16 zero bytes and the boot logo, inside the body's length and CRC, and ends
// with a 4-byte trailer: u16 the section's length (without the trailer), 'H', '1'. The firmware walks back from the
// logo's start (the body's end without a logo) through the trailers to the section whose signature is its own, so a later
// image may carry an older firmware's help as well. Firmware before 1.36 never reads past its own sections. All little
// endian:
//   12 bytes: u8 version (HELP_V), u8 blocks, u16 strings of the sheet (its lines), u16 strings of the GUIDE, u8 tabs, u8
//     spare, u32 the signature (helpSig: factory_tier.h FC_HELP_SIG, the firmware's own);
//   u16 per tab, the offset of its lines from the section's start (tab t * 9 + state, as controls.h HS_*);
//   8 bytes per block: u16 offset of its bytes from the section's start, u16 their length, u16 the block's length, u16 its
//     first string. Equal lengths: stored; else coded with the factory coder (factory-coder.ts mcPack), which the firmware
//     unpacks in place into a HELP_BLOCK buffer;
//   each tab's lines (controls.h CTL_COND's indexes), 0xFF after the last;
//   the blocks: the strings in order, the sheet's lines and then the GUIDE's, each NUL-ended (the patch buttons' place:
//     an empty string), no string split between blocks.
import { GUIDE, GUIDE_COLS } from '../src/fm1-guide';
import { sheetLines } from './controls-h';
import { mcCheckInPlace, mcPack } from './factory-coder';

export const HELP_V = 1;
export const HELP_BLOCK = 512;          // a block's bytes at most (factory.c FC_HELP_BLK: the buffer it decodes into)
const HEAD = 12, ENTRY = 8, TRAILER = 4, TAB_END = 0xff;
const MARK = [0x48, 0x31];              // 'H', '1'

/** what the section holds: the strings (the sheet's lines, then the GUIDE's), how many are the sheet's, each tab's lines */
export interface HelpText { strings: string[]; nlines: number; tabs: number[][] }

const bytesOf = (s: string, what: string): number[] => [...s].map((c) => {
  const k = c.charCodeAt(0);
  if (k < 0x20 || k > 0x7e) throw new Error(`help: ${what} "${s}" holds a character outside printable ASCII`);
  return k;
});

/** today's: controls.ts's lines and tabs, the GUIDE (each GUIDE line checked against D-200's rules) */
export function helpText(): HelpText {
  const { lines, tabs } = sheetLines();
  GUIDE.forEach((l, i) => {
    if (l.length > GUIDE_COLS + 1) throw new Error(`help: GUIDE line ${i} "${l}" is longer than ${GUIDE_COLS} characters`);
    if (l.includes(';') || /[a-z]/.test(l)) throw new Error(`help: GUIDE line ${i} "${l}" has a ';' or a small letter (D-200)`);
    if (l && !'# ~'.includes(l[0])) throw new Error(`help: GUIDE line ${i} "${l}" does not start with '#', ' ' or '~'`);
  });
  return { strings: [...lines.map((l) => l.spec ?? ''), ...GUIDE], nlines: lines.length, tabs: tabs.flat() };
}

/** the content's FNV-1a (32 bits) over the version, the counts, every string NUL-ended and every tab 0xFF-ended: the
 *  firmware compiles today's (factory_tier.h FC_HELP_SIG) and reads only a section that carries it */
export function helpSig(t: HelpText): number {
  let h = 0x811c9dc5;
  const add = (b: number): void => { h = Math.imul(h ^ (b & 0xff), 0x01000193) >>> 0; };
  [HELP_V, t.nlines, t.nlines >> 8, t.strings.length - t.nlines, (t.strings.length - t.nlines) >> 8].forEach(add);
  t.strings.forEach((s, i) => { bytesOf(s, `string ${i}`).forEach(add); add(0); });
  t.tabs.forEach((l) => { l.forEach(add); add(TAB_END); });
  return h;
}

/** the section with its trailer, the blocks coded where that saves bytes */
export function helpSection(t: HelpText = helpText()): Uint8Array {
  const blocks: { first: number; raw: Uint8Array }[] = [];
  let cur: number[] = [], first = 0;
  t.strings.forEach((s, i) => {
    const b = [...bytesOf(s, `string ${i}`), 0];
    if (b.length > HELP_BLOCK) throw new Error(`help: string ${i} is longer than a block`);
    if (cur.length + b.length > HELP_BLOCK) { blocks.push({ first, raw: Uint8Array.from(cur) }); cur = []; first = i; }
    cur.push(...b);
  });
  blocks.push({ first, raw: Uint8Array.from(cur) });
  if (blocks.length > 255 || t.tabs.length > 255) throw new Error('help: more than 255 blocks or tabs');
  const coded = blocks.map(({ raw }) => {
    const z = mcPack(raw);
    if (z.length >= raw.length) return raw;
    mcCheckInPlace(z, raw, HELP_BLOCK);      // (throws unless it decodes to the block in place, as fc_help_str does)
    return z;
  });
  const lists = t.tabs.map((l) => {
    if (l.some((n) => n < 0 || n >= t.nlines)) throw new Error('help: a tab names a line the sheet does not have');
    return [...l, TAB_END];
  });
  const out: number[] = new Array(HEAD + 2 * lists.length + ENTRY * blocks.length).fill(0);
  const u16 = (at: number, v: number): void => { out[at] = v & 0xff; out[at + 1] = v >> 8 & 0xff; };
  const sig = helpSig(t), nguide = t.strings.length - t.nlines;
  out[0] = HELP_V;
  out[1] = blocks.length;
  u16(2, t.nlines);
  u16(4, nguide);
  out[6] = lists.length;
  [0, 8, 16, 24].forEach((s, k) => { out[8 + k] = sig >>> s & 0xff; });
  lists.forEach((l, i) => { u16(HEAD + 2 * i, out.length); out.push(...l); });
  coded.forEach((z, i) => {
    const e = HEAD + 2 * lists.length + ENTRY * i;
    u16(e, out.length);
    u16(e + 2, z.length);
    u16(e + 4, blocks[i].raw.length);
    u16(e + 6, blocks[i].first);
    out.push(...z);
  });
  if (out.length > 0xffff) throw new Error(`help: the section takes ${out.length} bytes, its length 16 bits`);
  out.push(out.length & 0xff, out.length >> 8, ...MARK);
  return Uint8Array.from(out);
}

/** the signatures of an image's HELP sections, newest (nearest the logo) first, as the firmware walks them */
export function helpSigs(img: Uint8Array): number[] {
  const v = new DataView(img.buffer, img.byteOffset, img.byteLength);
  if (img.length < 64) return [];
  const sigs: number[] = [];
  let end = 64 + v.getUint32(12, true) - v.getUint16(60, true);
  while (end - TRAILER >= 64 && end <= img.length && img[end - 2] === MARK[0] && img[end - 1] === MARK[1]) {
    const start = end - TRAILER - v.getUint16(end - TRAILER, true);
    if (start < 64) break;
    sigs.push(v.getUint32(start + 8, true));
    end = start;
  }
  return sigs;
}
