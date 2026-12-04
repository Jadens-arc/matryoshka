// SPDX-License-Identifier: GPL-3.0-only
// The factory region's HELP section (D-1466, web/scripts/help-section.ts): read back as firmware/src/factory.c fc_help /
// fc_help_tab / fc_help_str read it, it holds every line's words, the GUIDE and every tab's lines; today's image carries
// it with the firmware's signature; a later image can carry an older firmware's section before today's.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GUIDE } from './fm1-guide';
import { sheetLines } from '../scripts/controls-h';
import { mcUnpack } from '../scripts/factory-coder';
import { HELP_BLOCK, helpSection, helpSig, helpSigs, helpText, type HelpText } from '../scripts/help-section';

const image = new Uint8Array(readFileSync(new URL('../public/firmware/matryoshka-factory.bin', import.meta.url)));
const tierH = readFileSync(new URL('../../firmware/src/factory_tier.h', import.meta.url), 'utf8');

/** a section (its trailer last) read back: the strings and the tabs, as the firmware reads them */
function readSection(s: Uint8Array): HelpText & { sig: number } {
  const v = new DataView(s.buffer, s.byteOffset, s.byteLength);
  const n = v.getUint16(s.length - 4, true);
  expect([s[s.length - 2], s[s.length - 1]]).toEqual([0x48, 0x31]);
  expect(n).toBe(s.length - 4);
  expect(s[0]).toBe(1);
  const blocks = s[1], nlines = v.getUint16(2, true), nguide = v.getUint16(4, true), ntabs = s[6];
  const tabs: number[][] = [];
  for (let t = 0; t < ntabs; t++) {
    const l: number[] = [];
    for (let at = v.getUint16(12 + 2 * t, true); s[at] !== 0xff; at++) l.push(s[at]);
    tabs.push(l);
  }
  const strings: string[] = [];
  for (let b = 0; b < blocks; b++) {
    const e = 12 + 2 * ntabs + 8 * b, off = v.getUint16(e, true), z = v.getUint16(e + 2, true), len = v.getUint16(e + 4, true);
    expect(v.getUint16(e + 6, true)).toBe(strings.length);
    expect(len).toBeLessThanOrEqual(HELP_BLOCK);
    const raw = z === len ? s.subarray(off, off + z) : mcUnpack(s.subarray(off, off + z), len);
    strings.push(...new TextDecoder().decode(raw).split('\0').slice(0, -1));
  }
  expect(strings.length).toBe(nlines + nguide);
  return { strings, nlines, tabs, sig: v.getUint32(8, true) };
}

describe('the HELP section (D-1466)', () => {
  it('holds the sheet\'s lines, the GUIDE and every tab, read back as the firmware reads them', () => {
    const t = helpText(), { lines, tabs } = sheetLines();
    const back = readSection(helpSection(t));
    expect(back.strings).toEqual([...lines.map((l) => l.spec ?? ''), ...GUIDE]);
    expect(back.nlines).toBe(lines.length);
    expect(back.tabs).toEqual(tabs.flat());
    expect(back.sig).toBe(helpSig(t));
  });
  it('is coded: well under the 6 KB of words', () => {
    const t = helpText(), raw = t.strings.reduce((n, s) => n + s.length + 1, 0);
    expect(helpSection(t).length).toBeLessThan(raw * 0.65);
  });
  it('is in today\'s image before the logo, with the signature the firmware compiles in', () => {
    const sig = Number.parseInt(/FC_HELP_SIG 0x([0-9a-f]{8})u/.exec(tierH)![1], 16);
    expect(helpSigs(image)).toEqual([sig]);
    expect(helpSig(helpText())).toBe(sig);
    const v = new DataView(image.buffer, image.byteOffset), end = 64 + v.getUint32(12, true) - v.getUint16(60, true), s = helpSection();
    expect(Array.from(image.subarray(end - s.length, end))).toEqual(Array.from(s));
  });
  it('changes its signature with any word, line or tab', () => {
    const t = helpText(), sig = helpSig(t);
    expect(helpSig({ ...t, strings: t.strings.map((s, i) => (i === t.nlines + 3 ? `${s}.` : s)) })).not.toBe(sig);
    expect(helpSig({ ...t, tabs: t.tabs.map((l, i) => (i ? l : l.slice(1))) })).not.toBe(sig);
  });
  it('lets an image carry an older firmware\'s section before today\'s: the walk finds both, newest first', () => {
    const t = helpText(), older = { ...t, strings: t.strings.map((s, i) => (i === t.nlines ? '#AN OLDER GUIDE' : s)) };
    const a = helpSection(older), b = helpSection(t);
    const img = new Uint8Array(64 + 16 + a.length + b.length + 10);
    const v = new DataView(img.buffer);
    img.set(a, 80);
    img.set(b, 80 + a.length);
    v.setUint32(12, img.length - 64, true);
    v.setUint16(60, 10, true);
    expect(helpSigs(img)).toEqual([helpSig(t), helpSig(older)]);
  });
});
