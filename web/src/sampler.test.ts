// SPDX-License-Identifier: GPL-3.0-only
// The Sampler in the reference engine (modules.ts sampler, docs/ledger/samples.md D-1603, D-1604, D-1612): what it plays
// of a stored sample at its root and an octave up, its loop, its release, its end, and with no sample.
import { afterEach, describe, expect, it } from 'vitest';
import { adpcmDecode, adpcmEncode, packSample, setStoredSample, type SampleSpec } from './adpcm';
import { DEVICE_SR, exp2q16, IMPLS, SAMPLER_INC_MAX } from './modules';

const N = 128;

/** a slow ramp with a wobble, so every frame differs */
const SIGNAL = Int16Array.from({ length: 12000 }, (_, i) => Math.round(((i % 3000) - 1500) * 8 + 300 * Math.sin(i / 7)));

function store(over: Partial<SampleSpec> = {}): Int16Array {
  const s: SampleSpec = { num: 1, name: 'T', pcm: SIGNAL, root: 60, start: 0, loopStart: 2000, loopEnd: 4000, release: 9000,
    loop: false, releaseOn: false, ...over };
  expect(setStoredSample(s.num, packSample(s))).toBe(true);
  return adpcmDecode(adpcmEncode(s.pcm).bytes, s.pcm.length);   // what the engines decode
}

/** the Sampler for `len` samples: pitch (octaves) and gate per sample, its rows `p`; its output in Q16 */
function run(len: number, gate: (i: number) => number, pitch: (i: number) => number = () => 0, p: Record<string, number> = {}): number[] {
  const impl = IMPLS.sampler, st = impl.init(DEVICE_SR), res: number[] = [];
  for (let from = 0; from < len; from += N) {
    const n = Math.min(N, len - from), out = { out: new Float32Array(n) };
    const inp = { pitch: Float32Array.from({ length: n }, (_, i) => pitch(from + i)), gate: Float32Array.from({ length: n }, (_, i) => gate(from + i)),
      p1: new Float32Array(n), p2: new Float32Array(n) };
    impl.process({ sr: DEVICE_SR, n, inp, out, connected: {}, p: { sample: 1, tune: 0, level: 1, ...p }, voice: {} as never }, st);
    res.push(...Array.from(out.out, (v) => Math.round(v * 65536)));
  }
  return res;
}

/** a stored value as the Sampler gives it at level 1 */
const q = (v: number): number => 2 * v;

afterEach(() => setStoredSample(1, null));

describe('the Sampler', () => {
  it('works out its rate as engine.c exp2_q16 does', () => {
    expect(exp2q16(0)).toBe(1);
    expect(exp2q16(15 << 16)).toBe(32768);
    expect(exp2q16(16 << 16)).toBe(65536);
    expect(exp2q16(-1)).toBe(0);
    expect(exp2q16(40 << 16)).toBe(0x7fffffff);
    expect(Math.abs(exp2q16((15 << 16) + 65536 / 12) - 32768 * 2 ** (1 / 12))).toBeLessThan(2);
    expect(SAMPLER_INC_MAX).toBe(2 << 16);
  });

  it('at its root it reads half a stored frame a sample (its rate is half the FM-1\'s), between frames the middle', () => {
    const d = store();
    const out = run(400, () => 1);
    for (let k = 0; k < 190; k++) {
      expect(out[2 * k]).toBe(q(d[k]));
      expect(out[2 * k + 1]).toBe(q(d[k] + Math.floor((d[k + 1] - d[k]) / 2)));
    }
  });

  it('an octave up it reads a frame a sample; tune -12 brings it back', () => {
    const d = store();
    const up = run(300, () => 1, () => 1);
    for (let k = 0; k < 290; k++) expect(up[k]).toBe(q(d[k]));
    expect(run(300, () => 1, () => 1, { tune: -12 })).toEqual(run(300, () => 1));
  });

  it('reads at most 2 frames a sample, two octaves above the root (D-1622)', () => {
    const d = store();
    const out = run(600, () => 1, () => 6);
    for (let k = 0; k < 600; k++) expect(out[k]).toBe(q(d[2 * k]));
    expect(run(600, () => 1, () => 2)).toEqual(out);   // (two octaves up is the cap already)
  });

  it('plays a half-rate sample an octave lower than the same frames at the usual rate, so it sounds at its root (D-1623)', () => {
    const d = store({ half: true });
    const half = run(800, () => 1);
    for (let k = 0; k < 190; k++) expect(half[4 * k]).toBe(q(d[k]));   // (a quarter of a frame a sample at its root)
    const halfUp = run(800, () => 1, () => 1, { tune: 5 });
    store();
    expect(half).toEqual(run(800, () => 1, () => 0, { tune: -12 }));
    expect(halfUp).toEqual(run(800, () => 1, () => 0, { tune: 5 }));
  });

  it('a half-rate sample reads at most a frame a sample, the same two octaves above its root (D-1623)', () => {
    const d = store({ half: true });
    const out = run(600, () => 1, () => 6);
    for (let k = 0; k < 600; k++) expect(out[k]).toBe(q(d[k]));
    expect(run(600, () => 1, () => 2)).toEqual(out);
    expect(run(600, () => 1, () => 1.5)).not.toEqual(out);   // (below the cap it is slower)
  });

  it('the root note moves where it plays at its own speed', () => {
    store({ root: 48 });
    const atRoot48 = run(300, () => 1);
    const d = store();
    for (let k = 0; k < 290; k++) expect(atRoot48[k]).toBe(q(d[k]));   // (C4 is an octave above root C3)
  });

  it('starts at its start point with the decoder state stored there', () => {
    const d = store({ start: 1234, loopStart: 2000 });
    const out = run(200, () => 1, () => 1);
    for (let k = 0; k < 190; k++) expect(out[k]).toBe(q(d[1234 + k]));
  });

  it('loops between loop start and loop end while the gate is held', () => {
    const d = store({ loop: true, loopStart: 2000, loopEnd: 4000 });
    const out = run(8000, () => 1, () => 1);   // (a frame a sample: 4000 samples to loop end, then 2000 a lap)
    for (let k = 3990; k < 4000; k++) expect(out[k]).toBe(q(d[k]));
    for (let k = 4000; k < 8000; k++) expect(out[k]).toBe(q(d[2000 + ((k - 4000) % 2000)]));
  });

  it('between loop end\'s last frame and the next, it reads toward loop start, not past loop end (D-1621)', () => {
    const d = store({ loop: true, loopStart: 2000, loopEnd: 4000 });
    const out = run(8100, () => 1);   // (at its root: half a frame a sample, so out[2k + 1] is half way from frame k)
    expect(out[2 * 3998 + 1]).toBe(q(d[3998] + Math.floor((d[3999] - d[3998]) / 2)));
    expect(out[2 * 3999 + 1]).toBe(q(d[3999] + Math.floor((d[2000] - d[3999]) / 2)));
    expect(out[2 * 3999 + 1]).not.toBe(q(d[3999] + Math.floor((d[4000] - d[3999]) / 2)));
    expect(out[8000]).toBe(q(d[2000]));
  });

  it('leaving the loop for the release point, it reads toward the release point (D-1621)', () => {
    const d = store({ loop: true, releaseOn: true, release: 9000 });
    const out = run(8100, (i) => (i < 6000 ? 1 : 0));
    expect(out[2 * 3999 + 1]).toBe(q(d[3999] + Math.floor((d[9000] - d[3999]) / 2)));
    expect(out[8000]).toBe(q(d[9000]));
  });

  it('a sample replaced or deleted while it plays stops it; the next gate plays the new one (D-1613)', () => {
    store();
    const impl = IMPLS.sampler, st = impl.init(DEVICE_SR);
    const block = (g: number): number[] => {
      const out = { out: new Float32Array(N) };
      const inp = { pitch: new Float32Array(N), gate: new Float32Array(N).fill(g), p1: new Float32Array(N), p2: new Float32Array(N) };
      impl.process({ sr: DEVICE_SR, n: N, inp, out, connected: {}, p: { sample: 1, tune: 0, level: 1 }, voice: {} as never }, st);
      return Array.from(out.out, (v) => Math.round(v * 65536));
    };
    block(1);
    expect(block(1).some((v) => v !== 0)).toBe(true);
    const d = store({ pcm: SIGNAL.map((v) => -v) });
    expect(block(1).every((v) => v === 0)).toBe(true);   // (replaced: silent while the key is held)
    block(0);
    expect(block(1)[0]).toBe(q(d[0]));                     // (a new gate: the new sample)
    setStoredSample(1, null);
    expect(block(1).every((v) => v === 0)).toBe(true);   // (deleted)
  });

  it('the gate falling inside the loop plays on to loop end, then from the release point to the end (D-1618)', () => {
    const d = store({ loop: true, releaseOn: true, release: 9000 });
    const out = run(9000, (i) => (i < 3000 ? 1 : 0), () => 1);
    for (let k = 2990; k < 4000; k++) expect(out[k]).toBe(q(d[k]));   // (no cut where the key came up)
    for (let k = 4000; k < 6990; k++) expect(out[k]).toBe(q(d[9000 + k - 4000]));
    expect(out.slice(7000).every((v) => v === 0)).toBe(true);   // (the end: 12,000 frames)
  });

  it('with the release point at loop end, letting go inside the loop just leaves the loop: no jump at all', () => {
    const d = store({ loop: true, releaseOn: true, loopEnd: 4000, release: 4000 });
    const out = run(9000, (i) => (i < 5000 ? 1 : 0), () => 1);   // (let go on the second lap, at loop frame 3000)
    for (let k = 5000; k < 6000; k++) expect(out[k]).toBe(q(d[3000 + k - 5000]));
    for (let k = 6000; k < 9000; k++) expect(out[k]).toBe(q(d[4000 + k - 6000]));
  });

  it('letting go before the loop is reached jumps to the release point at once', () => {
    const d = store({ loop: true, releaseOn: true, release: 9000 });
    const out = run(4000, (i) => (i < 1000 ? 1 : 0), () => 1);
    expect(out[999]).toBe(q(d[999]));
    for (let k = 1000; k < 3990; k++) expect(out[k]).toBe(q(d[9000 + k - 1000]));
  });

  it('with the release off and the loop on, it keeps looping after the gate falls', () => {
    const d = store({ loop: true, releaseOn: false });
    const out = run(7000, (i) => (i < 3000 ? 1 : 0), () => 1);
    for (let k = 4000; k < 7000; k++) expect(out[k]).toBe(q(d[2000 + ((k - 4000) % 2000)]));
  });

  it('with both off it plays through to the end whatever the gate does, then is silent', () => {
    const d = store();
    const out = run(13000, (i) => (i < 10 ? 1 : 0), () => 1);
    for (let k = 0; k < 11990; k++) expect(out[k]).toBe(q(d[k]));
    expect(out.slice(12000).every((v) => v === 0)).toBe(true);
  });

  it('a loop that ends at the last frame wraps instead of stopping', () => {
    const d = store({ loop: true, loopStart: 10000, loopEnd: 12000 });
    const out = run(16000, () => 1, () => 1);
    for (let k = 12000; k < 16000; k++) expect(out[k]).toBe(q(d[10000 + ((k - 12000) % 2000)]));
  });

  it('a new gate starts it again from its start', () => {
    const d = store();
    const out = run(3000, (i) => (i < 1000 || i >= 1500 ? 1 : 0), () => 1);
    for (let k = 1500; k < 2500; k++) expect(out[k]).toBe(q(d[k - 1500]));
  });

  it('level scales it; no sample, or none stored under its number, is silence', () => {
    const d = store();
    const half = run(100, () => 1, () => 1, { level: 0.5 });
    for (let k = 0; k < 100; k++) expect(half[k]).toBe(Math.floor((d[k] * 32768) / 32768));
    expect(run(500, () => 1, () => 1, { sample: 0 }).every((v) => v === 0)).toBe(true);
    expect(run(500, () => 1, () => 1, { sample: 2 }).every((v) => v === 0)).toBe(true);
  });

  it('refuses pieces that make no whole sample', () => {
    const pieces = packSample({ num: 1, name: 'T', pcm: SIGNAL, root: 60, start: 0, loopStart: 2000, loopEnd: 4000, release: 9000, loop: false, releaseOn: false });
    expect(pieces.length).toBe(2);
    expect(setStoredSample(1, [pieces[0]])).toBe(false);
    expect(setStoredSample(1, [pieces[1], pieces[0]])).toBe(false);
    expect(setStoredSample(9, pieces)).toBe(false);
  });
});
