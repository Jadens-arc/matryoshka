// SPDX-License-Identifier: GPL-3.0-only
// A drum track's row mutes (#1510, docs/ledger/steps.md D-1551): the rows muted on a Steps track that drives a Drum map, as
// the notes they play. Four 32-bit words, bit n & 31 of word n >> 5 for note n (firmware/src/engine.c StepsState rmute,
// modules.ts StepsState.rmute); a note muted starts nothing on that track. Runtime state like a track's mute (D-504):
// never saved, no undo step. The MUTE / MUTE_NOW frames carry them as 16 bytes, note n in bit n & 7 of byte n >> 3
// (protocol.ts muteFrame, INFO byte 25 bit 7).

/** the words of a track with no row muted */
export const ROWS_NONE: readonly number[] = [0, 0, 0, 0];

/** note n is muted in `rows` */
export const rowMuted = (rows: readonly number[] | undefined, note: number): boolean =>
  note >= 0 && note < 128 && !!rows && ((rows[note >> 5] ?? 0) >>> (note & 31)) % 2 === 1;

/** `rows` with note n muted (on) or not, as new words */
export function withRowMute(rows: readonly number[] | undefined, note: number, on: boolean): number[] {
  const w = [0, 1, 2, 3].map((i) => (rows?.[i] ?? 0) >>> 0);
  if (note < 0 || note > 127) return w;
  const b = (1 << (note & 31)) >>> 0;
  w[note >> 5] = (on ? w[note >> 5] | b : w[note >> 5] & ~b) >>> 0;
  return w;
}

/** the words muting exactly these notes */
export const rowsOf = (notes: Iterable<number>): number[] => {
  let w = [0, 0, 0, 0];
  for (const n of notes) w = withRowMute(w, n, true);
  return w;
};

/** two sets of words are the same */
export const sameRows = (a: readonly number[] | undefined, b: readonly number[] | undefined): boolean =>
  [0, 1, 2, 3].every((i) => ((a?.[i] ?? 0) >>> 0) === ((b?.[i] ?? 0) >>> 0));

/** no note muted */
export const noRows = (rows: readonly number[] | undefined): boolean => sameRows(rows, ROWS_NONE);

/** the words as the 16 bytes of a MUTE frame (note n: bit n & 7 of byte n >> 3) */
export const rowBytes = (rows: readonly number[] | undefined): number[] =>
  Array.from({ length: 16 }, (_, i) => (((rows?.[i >> 2] ?? 0) >>> ((i & 3) * 8)) & 0xff));

/** 16 bytes of a MUTE frame as the words */
export const bytesRows = (b: ArrayLike<number>, at = 0): number[] =>
  [0, 1, 2, 3].map((i) => ((b[at + 4 * i] ?? 0) | ((b[at + 4 * i + 1] ?? 0) << 8) | ((b[at + 4 * i + 2] ?? 0) << 16) | ((b[at + 4 * i + 3] ?? 0) << 24)) >>> 0);

/** a drum row's solo (D-1551): exactly every other row of the list muted, the soloed row's note not (rows sharing its
 * note play with it) */
export const soloRows = (rowNotes: readonly number[], note: number): number[] => rowsOf(rowNotes.filter((n) => n !== note));

/** the row of `note` plays alone: unmuted while every other row's note is muted (and there is another) */
export const rowSoloed = (rows: readonly number[] | undefined, rowNotes: readonly number[], note: number): boolean =>
  !rowMuted(rows, note) && rowNotes.some((n) => n !== note) && rowNotes.every((n) => n === note || rowMuted(rows, n));
