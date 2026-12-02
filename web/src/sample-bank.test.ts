// SPDX-License-Identifier: GPL-3.0-only
// The bundled samples (src/sample-bank.ts, docs/ledger/samples.md D-1617): what they cost on the FM-1, and loops that
// join without a click, as made and as the FM-1 stores them.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { adpcmDecode, adpcmEncode, SAMPLE_RATE } from './adpcm';
import { BUNDLED_SAMPLES, GRAND_PIANO_URL, grandEdit, trumpet, type Synth } from './sample-bank';
import { costOf, packEdit } from './sample-edit';

/** the largest step between neighbouring frames inside the loop */
const maxStep = (x: ArrayLike<number>, from: number, to: number): number => {
  let m = 0;
  for (let i = from + 1; i < to; i++) m = Math.max(m, Math.abs(x[i] - x[i - 1]));
  return m;
};

describe.each([['trumpet', trumpet, 2]] as [string, () => Synth, number][])('the bundled %s', (_, make, slots) => {
  const s = make();

  it(`takes ${slots} slots on the FM-1 and loops 100 cycles of C4`, () => {
    expect(costOf(s.pcm.length).slots).toBe(slots);
    expect(s.loopEnd - s.loopStart).toBe(Math.round((100 * SAMPLE_RATE) / 261.6255653));
    expect(s.release).toBe(s.loopEnd);
    expect(Math.max(...Array.from(s.pcm, Math.abs))).toBe(Math.round(0.891 * 32767));
  });

  it('runs on from its loop end into its loop start as it runs on inside the loop', () => {
    // (the frame after loop end, with the levels still held, is the loop start's frame)
    expect(Math.abs(s.pcm[s.loopEnd] - s.pcm[s.loopStart])).toBeLessThanOrEqual(1);
    expect(Math.abs(s.pcm[s.loopStart] - s.pcm[s.loopEnd - 1])).toBeLessThanOrEqual(maxStep(s.pcm, s.loopStart, s.loopEnd));
  });

  it('as the FM-1 stores it, the wrap is no bigger a step than the loop’s own', () => {
    const d = adpcmDecode(adpcmEncode(s.pcm).bytes, s.pcm.length);
    const wrap = Math.abs(d[s.loopStart] - d[s.loopEnd - 1]);
    expect(wrap).toBeLessThanOrEqual(maxStep(d, s.loopStart, s.loopEnd) * 1.2);
  });

  it('dies away to near silence by its end', () => {
    const tail = Array.from(s.pcm.subarray(s.pcm.length - 200), Math.abs);
    expect(Math.max(...tail)).toBeLessThan(3000);
  });
});

const WAV = new Uint8Array(readFileSync(new URL(`../public/${GRAND_PIANO_URL}`, import.meta.url)));

describe('the bundled grand piano (VCSL Steinway B, CC0)', () => {
  const e = grandEdit(1, WAV);

  it('is a one-shot of 2.5 s at the stored rate: 8 slots on the FM-1', () => {
    expect(e.pcm.length).toBe(Math.round(2.5 * SAMPLE_RATE));
    expect(costOf(e.pcm.length).slots).toBe(8);
    expect([e.loop, e.releaseOn, e.root, e.start]).toEqual([false, false, 60, 0]);
    expect(Math.max(...Array.from(e.pcm, Math.abs))).toBe(Math.round(0.891 * 32767));
  });

  it('starts from silence and fades to silence, with no click either end', () => {
    expect(Math.abs(e.pcm[0])).toBeLessThan(1500);
    expect(Math.max(...Array.from(e.pcm.subarray(e.pcm.length - 50), Math.abs))).toBeLessThan(40);
  });

  it('sounds C4: its fundamental by autocorrelation within 10 cents of 261.6 Hz', () => {
    const x = e.pcm.subarray(Math.round(0.3 * SAMPLE_RATE), Math.round(0.8 * SAMPLE_RATE));
    let best = 0, lag = 0;
    for (let l = 60; l < 110; l++) {   // (C4's period: 84.3 frames)
      let s = 0;
      for (let i = 0; i + l < x.length; i++) s += x[i] * x[i + l];
      if (s > best) { best = s; lag = l; }
    }
    // (a parabola through the peak and its neighbours for the fraction of a frame)
    const r = (l: number): number => { let s = 0; for (let i = 0; i + l < x.length; i++) s += x[i] * x[i + l]; return s; };
    const [a, b, c] = [r(lag - 1), r(lag), r(lag + 1)], p = lag + (a - c) / (2 * (a - 2 * b + c));
    const cents = 1200 * Math.log2(SAMPLE_RATE / p / 261.6255653);
    expect(Math.abs(cents)).toBeLessThan(10);
  });

  it('packs as the FM-1 stores it', () => {
    expect(packEdit(e).pieces.length).toBe(8);
  });

  it('refuses a file of another kind', () => {
    expect(() => grandEdit(1, new Uint8Array(100))).toThrow(/16-bit mono/);
  });
});

describe('Bundled sample', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('offers the grand piano and the trumpet, each saying where it comes from, as edits that pack', async () => {
    vi.stubGlobal('fetch', async (url: string) => {
      expect(url).toBe(`/${GRAND_PIANO_URL}`);
      return { ok: true, status: 200, arrayBuffer: async () => WAV.slice().buffer };
    });
    expect(BUNDLED_SAMPLES.map((b) => b.label)).toEqual(['Grand piano C4 (Steinway B)', 'Trumpet C4 (synthesized)']);
    expect(BUNDLED_SAMPLES[0].source).toMatch(/Versilian Community Sample Library.*CC0/);
    expect(BUNDLED_SAMPLES[1].source).toMatch(/additive synthesis.*no recording/);
    for (const b of BUNDLED_SAMPLES) {
      const e = await b.load(5);
      expect(e.num).toBe(5);
      expect(packEdit(e).pieces.length).toBe(costOf(e.pcm.length).slots);
    }
  });
});
