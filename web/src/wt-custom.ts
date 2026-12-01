// SPDX-License-Identifier: GPL-3.0-only
// A patch's own wavetables (#1473): each an ordered list of pointers to frames of the built-in banks (wavetables.json:
// five banks of eight frames, frame f = bank × 8 + its place), each frame with its own pitch shift in semitones. The
// Wavetable's bank choices after the built-in banks ("custom 1" .. "custom 4") read Patch.wavetables[0..3]; the engines
// read the frames they point at, so a table that lists one bank's eight frames in order plays exactly as that bank.
// Format 73 carries them (patchbin.ts wavetableRecord: flag bit 2, the retired disabled-input masks' place).
import WT from './wavetables.json';

/** a custom table: `frames` the built-in frames it plays, in order (0 .. WT_FRAMES - 1; empty: the table is not set), `pitch`
 *  each frame's shift in semitones (−WT_SHIFT_MAX .. WT_SHIFT_MAX; absent: all 0) */
export interface WaveTable {
  frames: number[];
  pitch?: number[];
}

/** the built-in banks (wavetables.json) and their frames */
export const WT_BUILTIN: number = WT.banks.length;
export const WT_FRAMES = WT_BUILTIN * 8;
/** the custom tables a patch can have: the bank choices custom 1 .. custom 4 */
export const WT_CUSTOM_MAX = 4;
/** the frames a custom table can list */
export const WT_TABLE_MAX = 16;
/** a frame's pitch shift reaches ± this many semitones (the Wavetable's coarse range) */
export const WT_SHIFT_MAX = 48;
/** the custom choices of the bank row */
export const WT_CUSTOM_NAMES = Array.from({ length: WT_CUSTOM_MAX }, (_, i) => `custom ${i + 1}`);
/** the section's head byte of a table (patchbin.ts wavetableRecord): its frame count, and this bit when shifts follow */
export const WT_SHIFTED = 0x80;

/** frame f's name: its bank and place ("formant 3") */
export const wtFrameName = (f: number): string => `${WT.banks[f >> 3] ?? '?'} ${(f & 7) + 1}`;

/** a bank's eight frames in order: the table that plays exactly as that bank */
export const bankFrames = (bank: number): number[] => Array.from({ length: 8 }, (_, i) => bank * 8 + i);

/** the table's shifts, all WT_TABLE_MAX of its frames' (0 where absent) */
export const shiftOf = (t: WaveTable, i: number): number => t.pitch?.[i] ?? 0;

/** does any frame of the table have a pitch shift */
export const shifted = (t: WaveTable): boolean => t.frames.some((_, i) => shiftOf(t, i) !== 0);

/**
 * A patch's wavetables as stored (validatePatch): at most WT_CUSTOM_MAX, each at most WT_TABLE_MAX frames in the built-in
 * range, whole semitone shifts clamped, no `pitch` when every shift is 0, trailing unset tables dropped; undefined when
 * none is set
 */
export function fixWavetables(raw: unknown): WaveTable[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: WaveTable[] = raw.slice(0, WT_CUSTOM_MAX).map((t) => {
    const fr = Array.isArray((t as WaveTable | null)?.frames) ? (t as WaveTable).frames : [];
    const frames = fr.slice(0, WT_TABLE_MAX).map((f) => Math.round(Number(f))).filter((f) => Number.isFinite(f) && f >= 0 && f < WT_FRAMES);
    const pr = Array.isArray((t as WaveTable | null)?.pitch) ? (t as WaveTable).pitch! : [];
    const pitch = frames.map((_, i) => {
      const v = Math.round(Number(pr[i] ?? 0));
      return Number.isFinite(v) ? Math.max(-WT_SHIFT_MAX, Math.min(WT_SHIFT_MAX, v)) : 0;
    });
    return pitch.some((v) => v !== 0) ? { frames, pitch } : { frames };
  });
  while (out.length && !out[out.length - 1].frames.length) out.pop();
  return out.length ? out : undefined;
}

/** the wavetables section's bytes (patchbin.ts wavetableRecord): u8 T, per table u8 head (its frame count n, WT_SHIFTED
 *  when shifts follow), n u8 frames, then with WT_SHIFTED n i8 shifts */
export function wavetableBytes(tables: readonly WaveTable[]): number[] {
  const out = [tables.length];
  for (const t of tables) {
    const sh = shifted(t);
    out.push(t.frames.length | (sh ? WT_SHIFTED : 0), ...t.frames);
    if (sh) out.push(...t.frames.map((_, i) => shiftOf(t, i) & 0xff));
  }
  return out;
}

/** the section read back (bin-parse.ts): the tables, null when malformed */
export function readWavetables(b: ArrayLike<number>, at: number): { tables: WaveTable[]; end: number } | null {
  if (at >= b.length) return null;
  const n = b[at++];
  if (n < 1 || n > WT_CUSTOM_MAX) return null;
  const tables: WaveTable[] = [];
  for (let k = 0; k < n; k++) {
    if (at >= b.length) return null;
    const head = b[at++], nf = head & 31;
    if (nf > WT_TABLE_MAX || head & 0x60 || (head & WT_SHIFTED && !nf) || at + nf * (head & WT_SHIFTED ? 2 : 1) > b.length) return null;
    const frames = Array.from({ length: nf }, (_, i) => b[at + i]);
    if (frames.some((f) => f >= WT_FRAMES)) return null;
    at += nf;
    if (head & WT_SHIFTED) {
      const pitch = Array.from({ length: nf }, (_, i) => (b[at + i] << 24) >> 24);
      if (pitch.some((v) => v < -WT_SHIFT_MAX || v > WT_SHIFT_MAX)) return null;
      tables.push({ frames, pitch });
      at += nf;
    } else tables.push({ frames });
  }
  return { tables, end: at };
}
