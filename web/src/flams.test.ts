// SPDX-License-Identifier: GPL-3.0-only
// Flams (format 73): a Steps note's flam in its timing word, the track's `flam` interval, the edits that keep it, and where
// the engine plays its two hits.
import { describe, expect, it } from 'vitest';
import { Engine } from './engine';
import { DEFS } from './modules';
import { addModule, connect, emptyPatch, validatePatch, type Patch } from './patch';
import { encodePatch, FORMAT_1_31, FORMAT_1_33 } from './patchbin';
import {
  COND_FILL, FLAM_CODE, FLAM_DEFAULT, FLAM_MS, flamSamples, fixNotes, hasTiming, HITS_FLAM, hitsOf, hitsTiming, noteWords,
  overdub, RATCHET_MAX, setChord, setTiming, stepView, timeWord, wordsNotes, type StepNote,
} from './track';

const SR = 48000; // 120 bpm: a 1/16 step every 6000 samples
const note = (at: number, n = 60, extra: Partial<StepNote> = {}): StepNote => ({ at, len: 1, note: n, vel: 100, ...extra });

/** Main (120 bpm, 1/16 steps) and one Steps track of `len` steps, its trig into the output's left side */
function rig(notes: StepNote[], len: number, params: Record<string, number> = {}): Patch {
  const p = emptyPatch('flams');
  addModule(p, DEFS.fm1, 0, 0).params.tempo = 120;
  const out = addModule(p, DEFS.output, 0, 0);
  out.params.level = 1;
  const s = addModule(p, DEFS.steps, 0, 0);
  Object.assign(s.params, { len, gate: 0.25 }, params);
  s.notes = fixNotes(notes);
  connect(p, DEFS, { module: s.id, port: 'trig' }, { module: out.id, port: 'l' });
  return p;
}
/** the samples on which a note started in the `n` samples from the transport's start: the trig rose, or it fell for the
 * one low sample a note that starts while one sounds gives it (its first step falls on sample 0) */
function starts(p: Patch, n: number): number[] {
  const e = new Engine(SR);
  e.load(p);
  e.transport(true);
  const l = new Float32Array(n), r = new Float32Array(n);
  e.render(l, r);
  const up = (i: number): boolean => i >= 0 && l[i] > 0.5;
  return [...l.keys()].filter((i) => (up(i) && !up(i - 1) && !up(i - 2)) || (!up(i) && up(i - 1) && up(i + 1)));
}

describe('flams: the timing word and the track\'s interval (format 73)', () => {
  it('a flam is FLAM_CODE in its timing word\'s ratchet field, with micro timing and a condition, and comes back', () => {
    const ns = [note(0, 60, { flam: true }), note(1, 62, { flam: true, micro: -5 }), note(2, 64, { cond: COND_FILL, flam: true }), note(3)];
    expect(FLAM_CODE).toBe(RATCHET_MAX);
    expect(timeWord(ns[0]) >>> 0).toBe((0 | (32 << 6) | (60 << 12) | (FLAM_CODE << 26) | 0x80000000) >>> 0);
    const w = noteWords(ns);
    expect(w).toHaveLength(8);
    expect(wordsNotes(w)).toEqual(ns);
  });

  it('a flam takes a timing word and never sits with a ratchet: fixNotes keeps the flam', () => {
    expect(hasTiming(note(0, 60, { flam: true }))).toBe(true);
    expect(fixNotes([note(0, 60, { flam: true, ratchet: 3 })])).toEqual([note(0, 60, { flam: true })]);
    expect(fixNotes([{ ...note(0), flam: 1 } as unknown as StepNote])).toEqual([note(0)]);
  });

  it('the interval: the TR-909\'s eight FLAM positions, 10 to 38 ms, in samples at the rate', () => {
    expect(FLAM_MS).toEqual([10, 12, 15, 18, 21, 26, 31, 38]);
    expect(FLAM_MS[FLAM_DEFAULT]).toBe(18);
    expect(flamSamples(0, 48000)).toBe(480);
    expect(flamSamples(7, 44118)).toBe(1676);
    expect(flamSamples(9, 48000)).toBe(1824);
    const pd = DEFS.steps.params.find((q) => q.name === 'flam')!;
    expect([pd.min, pd.max, pd.default, pd.since]).toEqual([0, 7, FLAM_DEFAULT, FORMAT_1_33]);
  });

  it('only a patch with a flam note or the interval off its default is written as format 73; it passes validatePatch', () => {
    expect(encodePatch(rig([note(0, 60, { ratchet: 2 })], 4), true)[1]).toBeLessThanOrEqual(FORMAT_1_31);
    const p = rig([note(0, 60, { flam: true })], 4);
    expect(encodePatch(p, true)[1]).toBe(FORMAT_1_33);
    expect(validatePatch(JSON.parse(JSON.stringify(p)), DEFS).modules.find((m) => m.type === 'steps')!.notes).toEqual([note(0, 60, { flam: true })]);
    expect(encodePatch(rig([note(0)], 4, { flam: 6 }), true)[1]).toBe(FORMAT_1_33);
    expect(encodePatch(rig([note(0)], 4, { flam: FLAM_DEFAULT }), true)[1]).toBeLessThan(FORMAT_1_33);
  });

  it('the edits keep a step\'s flam: a chord entered, a note recorded over it; setTiming swaps it with a ratchet', () => {
    const t = [note(2, 60, { flam: true, micro: -2 })];
    expect(stepView(t, 2)).toMatchObject({ flam: true, ratchet: 1, micro: -2 });
    expect(setChord(t, 2, [{ note: 62, vel: 90 }])).toEqual([note(2, 62, { vel: 90, flam: true, micro: -2 })]);
    expect(overdub(t, [note(2, 60, { vel: 127 })])).toEqual([note(2, 60, { vel: 127, flam: true, micro: -2 })]);
    expect(setTiming(t, () => true, { ratchet: 3 })).toEqual([note(2, 60, { ratchet: 3, micro: -2 })]);
    expect(setTiming([note(2, 60, { ratchet: 3 })], () => true, { flam: true })).toEqual([note(2, 60, { flam: true })]);
    expect(setTiming(t, () => true, { flam: false })).toEqual([note(2, 60, { micro: -2 })]);
  });

  it('the hits a held step + PRESET steps through: x1, ratchets x2..x5, then a flam', () => {
    expect(HITS_FLAM).toBe(RATCHET_MAX + 1);
    expect([note(0), note(0, 60, { ratchet: 4 }), note(0, 60, { flam: true })].map(hitsOf)).toEqual([1, 4, HITS_FLAM]);
    expect(hitsTiming(HITS_FLAM)).toEqual({ ratchet: 1, flam: true });
    expect(hitsTiming(3)).toEqual({ ratchet: 3, flam: false });
  });
});

describe('flams: where the engine plays them', () => {
  it('a flam plays its note twice, the track\'s interval apart, each hit as long as a note', () => {
    for (const pos of [0, FLAM_DEFAULT, 7])
      expect(starts(rig([note(0, 60, { flam: true })], 2, { flam: pos }), 11999), `flam ${pos}`).toEqual([0, flamSamples(pos, SR)]);
    // (each hit the gate of a step long: the first still sounds when the second starts, at 38 ms too)
    const e = new Engine(SR);
    e.load(rig([note(0, 60, { flam: true })], 2, { flam: 7 }));
    e.transport(true);
    const l = new Float32Array(6000), r = new Float32Array(6000);
    e.render(l, r);
    expect(l[flamSamples(7, SR) + 1500 - 2]).toBe(1);
    expect(l[flamSamples(7, SR) + 1500 + 2]).toBe(0);
  });

  it('micro timing moves both hits; a step shorter than the interval takes the second hit on its next step\'s start', () => {
    expect(starts(rig([note(0), note(1, 60, { flam: true, micro: 6 })], 2), 11999)).toEqual([0, 5999 + 1500, 5999 + 1500 + flamSamples(FLAM_DEFAULT, SR)]);
    // (1/64 at 120 bpm: 1,500 samples a step, shorter than 38 ms. The second hit comes a step after the first, on sample
    // 1500: where step 2 starts after this one, which from the transport's start falls a sample early, on 1499)
    expect(starts(rig([note(0, 60, { flam: true }), note(1, 62)], 2, { rate: 8, flam: 7 }), 2000)).toEqual([0, 1499, 1500]);
    expect(starts(rig([note(0, 60, { flam: true })], 2, { rate: 8, flam: 7 }), 2000)).toEqual([0, 1500]);
  });

  it('a drone ignores its flam', () => {
    expect(starts(rig([note(0, 60, { len: 64, wrap: true, flam: true })], 2), 24000)).toEqual([0]);
  });
});
