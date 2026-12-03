// SPDX-License-Identifier: GPL-3.0-only
// The preset record v2's payload words (1.34, FEATURE26_PRESET_V2; build/design/v134/fw-contract.md (a), D-1683): what
// PRESET_PUT2 sends and PRESET_DATA2 answers (protocol.ts presetPut2Frames, parsePresetData2), the FM-1's presetstore.c
// ps_put2 / ps_section its twin.
//
//   w0                 descriptor: bits 0..9 nvals (<= 351), bits 16..23 nsections, bits 24..31 layout = 2
//   w1 .. w[nvals]     the values (Q16), as a v1 record holds them (FXD1's layout for a drawer instrument)
//   then nsections x   { head = type (bits 0..15) | words (bits 16..31); `words` words }
//
// 1 + nvals + sum(1 + words) = nwords <= 352. A reader skips the section types it does not know.
import { PRESET2_WORDS_MAX, PRESET_VALUES_V2_MAX, presetQ16 } from './protocol';

/** a DRAWER section's effects at most (the rack section's effect limit, fx-preset-format.ts DRAWER_EFFECTS_MAX) */
export const PRESET_V2_DRAWER_MAX = 32;
const LAYOUT = 2;
export const SECTION_DRAWER = 1, SECTION_PATTERN = 2, SECTION_SONG = 3;

/** a PATTERN pointer: the pattern store's id, its payload's hash (pattern-store.ts fnv), the pattern number (0..63) it was
 *  saved from */
export interface PresetPatternPointer { id: number; hash: number; index: number }
/** one SONG entry: the pattern (0..63), its shift (-128..127) and the store id carrying it (0: not carried) */
export interface PresetSongEntry { pattern: number; shift: number; id: number }
/** a SONG pointer: the song (0..7) and its entries */
export interface PresetSongPointer { index: number; entries: PresetSongEntry[] }
/** a v2 record as the editor holds it: the values (real numbers) and its sections. `drawer`: the effects' structures (8 hex
 *  digits), in chain order */
export interface PresetV2 { values: number[]; drawer?: string[]; pattern?: PresetPatternPointer; song?: PresetSongPointer }

const u32 = (hex: string): number => {
  if (!/^[0-9a-f]{1,8}$/i.test(hex)) throw new Error(`not a structure: ${hex}`);
  return parseInt(hex, 16) | 0;
};
const byte = (v: number, lo: number, hi: number, what: string): number => {
  if (!Number.isInteger(v) || v < lo || v > hi) throw new Error(`${what} goes from ${lo} to ${hi}`);
  return v & 0xff;
};

/** a preset's payload words (signed 32-bit); throws when it does not fit a record (more than 351 values, 352 words) or a
 *  pointer is out of range */
export function encodePresetV2(p: PresetV2): number[] {
  if (p.values.length > PRESET_VALUES_V2_MAX) throw new Error(`a preset holds ${PRESET_VALUES_V2_MAX} values at most`);
  const sections: number[][] = [];
  if (p.drawer) {
    if (p.drawer.length > PRESET_V2_DRAWER_MAX) throw new Error(`a drawer holds ${PRESET_V2_DRAWER_MAX} effects at most`);
    sections.push([SECTION_DRAWER, p.drawer.length, ...p.drawer.map(u32)]);
  }
  if (p.pattern) {
    const { id, hash, index } = p.pattern;
    if (!Number.isInteger(id) || id < 0 || id > 0xffff) throw new Error('a pattern store id goes from 0 to 65535');
    sections.push([SECTION_PATTERN, id, hash | 0, byte(index, 0, 63, 'a pattern')]);
  }
  if (p.song) {
    const { index, entries } = p.song;
    sections.push([SECTION_SONG, byte(index, 0, 7, 'a song') | byte(entries.length, 0, 255, 'a song\'s entries') << 8,
      ...entries.map((e) => {
        if (!Number.isInteger(e.id) || e.id < 0 || e.id > 0xffff) throw new Error('a pattern store id goes from 0 to 65535');
        return byte(e.pattern, 0, 63, 'a pattern') | byte(e.shift, -128, 127, 'a shift') << 8 | e.id << 16;
      })]);
  }
  const words = [p.values.length | sections.length << 16 | LAYOUT << 24, ...p.values.map(presetQ16),
    ...sections.flatMap(([type, ...body]) => [type | body.length << 16, ...body])];
  if (words.length > PRESET2_WORDS_MAX) throw new Error(`a preset record holds ${PRESET2_WORDS_MAX} words at most`);
  return words;
}

/** a record's payload words read back (values as real numbers); sections of a type it does not know are skipped. Null when
 *  the words are not a v2 payload: another layout, more than 351 values or 352 words, a section running past the end or
 *  words left after the last, a DRAWER whose count does not match its words */
export function decodePresetV2(words: readonly number[]): PresetV2 | null {
  if (!words.length || words.length > PRESET2_WORDS_MAX) return null;
  const d = words[0];
  const nvals = d & 0x3ff, nsections = (d >>> 16) & 0xff;
  if (d >>> 24 !== LAYOUT || (d & 0xfc00) || nvals > PRESET_VALUES_V2_MAX || 1 + nvals > words.length) return null;
  const out: PresetV2 = { values: words.slice(1, 1 + nvals).map((w) => (w | 0) / 65536) };
  let at = 1 + nvals;
  for (let s = 0; s < nsections; s++) {
    if (at >= words.length) return null;
    const type = words[at] & 0xffff, n = words[at] >>> 16;
    const body = words.slice(at + 1, at + 1 + n);
    if (body.length !== n) return null;
    at += 1 + n;
    if (type === SECTION_DRAWER) {
      if (body[0] !== n - 1 || n - 1 > PRESET_V2_DRAWER_MAX) return null;
      out.drawer = body.slice(1).map((w) => (w >>> 0).toString(16).padStart(8, '0'));
    } else if (type === SECTION_PATTERN) {
      if (n !== 3) return null;
      out.pattern = { id: body[0] & 0xffff, hash: body[1] >>> 0, index: body[2] };
    } else if (type === SECTION_SONG) {
      const count = (body[0] >>> 8) & 0xff;
      if (n !== 1 + count) return null;
      out.song = { index: body[0] & 0xff, entries: body.slice(1).map((w) => ({ pattern: w & 0xff, shift: (w << 16) >> 24, id: w >>> 16 })) };
    }
  }
  return at === words.length ? out : null;
}
