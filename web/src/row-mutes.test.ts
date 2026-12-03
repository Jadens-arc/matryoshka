// SPDX-License-Identifier: GPL-3.0-only
// A drum track's row mutes (#1510, D-1551): the words, the MUTE frame's bytes, and the engine: a muted row's notes start
// nothing (their ratchets' and micro timing's hits too), the other rows play on, its trig conditions are judged as ever.
import { describe, expect, it } from 'vitest';
import { Engine } from './engine';
import { DEFS } from './modules';
import { addModule, connect, emptyPatch, type Patch } from './patch';
import { CMD, FEATURE25_ROW_MUTE, muteFrame, muteRows, parse } from './protocol';
import { bytesRows, noRows, rowBytes, rowMuted, rowSoloed, rowsOf, ROWS_NONE, sameRows, soloRows, withRowMute } from './row-mutes';
import { COND_PRE, fixNotes, type StepNote } from './track';

const SR = 48000; // 120 bpm: a 1/16 step every 6000 samples
const note = (at: number, n: number, extra: Partial<StepNote> = {}): StepNote => ({ at, len: 1, note: n, vel: 100, ...extra });

/** Main (120 bpm) and a drum track into a Drum map: kick (row 1, 36) left, closed hat (row 4, 42) right */
function rig(notes: StepNote[]): { p: Patch; id: number } {
  const p = emptyPatch('row-mutes');
  addModule(p, DEFS.fm1, 0, 0).params.tempo = 120;
  const out = addModule(p, DEFS.output, 0, 0);
  out.params.level = 1;
  const s = addModule(p, DEFS.steps, 0, 0);
  Object.assign(s.params, { len: 8, gate: 0.25 });
  s.notes = fixNotes(notes);
  const dm = addModule(p, DEFS.drummap, 0, 0);
  connect(p, DEFS, { module: s.id, port: 'keys' }, { module: dm.id, port: 'keys' });
  connect(p, DEFS, { module: dm.id, port: 'g1' }, { module: out.id, port: 'l' });
  connect(p, DEFS, { module: dm.id, port: 'g4' }, { module: out.id, port: 'r' });
  return { p, id: s.id };
}
/** the steps (0..7) on which each side's gate rose in one pass, with the engine's row mutes set first */
function hits(p: Patch, id: number, rows: readonly number[]): { l: number[]; r: number[] } {
  const e = new Engine(SR);
  e.load(p);
  e.setRowMutes(id, rows);
  e.transport(true);
  const n = 6000 * 8, l = new Float32Array(n), r = new Float32Array(n);
  e.render(l, r);
  const rises = (x: Float32Array): number[] => [...new Set([...x.keys()].filter((i) => x[i] > 0.5 && !(x[i - 1] > 0.5)).map((i) => Math.floor(i / 6000)))];
  expect(e.stepsView().find((v) => v.id === id)?.rows).toEqual([...rows].map((w) => w >>> 0));
  return { l: rises(l), r: rises(r) };
}

describe('row mutes: the words and the frame bytes', () => {
  it('note n is bit n & 31 of word n >> 5; muting, unmuting, the 16 bytes and back', () => {
    const w = withRowMute(withRowMute(ROWS_NONE, 36, true), 127, true);
    expect(w).toEqual([0, 1 << 4, 0, 0x80000000]);
    expect(rowMuted(w, 36) && rowMuted(w, 127) && !rowMuted(w, 37) && !rowMuted(w, -1) && !rowMuted(w, 128)).toBe(true);
    expect(rowBytes(w)).toEqual([0, 0, 0, 0, 0x10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x80]);
    expect(bytesRows(rowBytes(w))).toEqual(w);
    expect(noRows(withRowMute(w, 36, false).map((x, i) => (i === 3 ? 0 : x)))).toBe(true);
    expect(sameRows(rowsOf([36, 127]), w)).toBe(true);
  });

  it('a solo mutes every other row\'s note, a row sharing its note plays with it; soloed while alone', () => {
    const rows = [36, 38, 42, 38];
    const s = soloRows(rows, 38);
    expect(rowMuted(s, 36) && rowMuted(s, 42) && !rowMuted(s, 38)).toBe(true);
    expect(rowSoloed(s, rows, 38)).toBe(true);
    expect(rowSoloed(s, rows, 36)).toBe(false);
    expect(rowSoloed(ROWS_NONE, [38], 38)).toBe(false);   // (one row: nothing to solo it from)
  });

  it('MUTE carries the rows only when asked (INFO byte 25 bit 7); MUTE_NOW\'s rows are read back', () => {
    expect(FEATURE25_ROW_MUTE).toBe(128);
    const plain = parse(muteFrame(3, true))!;
    expect(plain.cmd).toBe(CMD.mute);
    expect(plain.payload).toEqual([3, 1]);
    expect(muteRows(plain.payload)).toBeUndefined();
    const w = rowsOf([42]);
    const full = parse(muteFrame(3, false, w))!;
    expect(full.payload).toHaveLength(18);
    expect(muteRows(full.payload)).toEqual(w);
  });
});

describe('row mutes in the engine', () => {
  const ns = [note(0, 36), note(4, 36, { ratchet: 3 }), note(1, 42), note(3, 42, { micro: 6 }), note(5, 42, { micro: -6 }), note(7, 42)];
  const { p, id } = rig(ns);
  const free = hits(p, id, ROWS_NONE);
  it('nothing muted: every note plays', () => {
    expect(free.l).toHaveLength(2);
    expect(free.r).toHaveLength(4);
  });

  it('the hat\'s row muted: its notes start nothing (micro timing early and late too), the kick plays', () => {
    expect(hits(p, id, rowsOf([42]))).toEqual({ l: free.l, r: [] });
  });

  it('the kick\'s row muted: its ratchet\'s hits go too; the hat plays', () => {
    expect(hits(p, id, rowsOf([36]))).toEqual({ l: [], r: free.r });
  });

  it('a muted row\'s trig conditions are judged as ever: a PRE note after it plays when unmuted again as it would have', () => {
    const { p, id } = rig([note(0, 36, { chance: 50 }), note(1, 36, { cond: COND_PRE }), note(2, 42)]);
    const free = hits(p, id, ROWS_NONE), muted = hits(p, id, rowsOf([36]));
    expect(muted).toEqual({ l: [], r: free.r });
  });
});
