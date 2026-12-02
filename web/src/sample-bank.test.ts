// SPDX-License-Identifier: GPL-3.0-only
// The bundled samples (src/sample-bank.ts, docs/ledger/samples.md D-1617): what they cost on the FM-1, and loops that
// join without a click, as made and as the FM-1 stores them.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { adpcmDecode, adpcmEncode, SAMPLE_RATE } from './adpcm';
import { BUNDLED_SAMPLES, GRAND_PIANO_URL, grandEdit, GUITAR_URL, guitarEdit, TRUMPET_POINTS_URL, TRUMPET_URL, trumpet, trumpetEdit, type Points, type Synth } from './sample-bank';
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

const file = (u: string): Uint8Array => new Uint8Array(readFileSync(new URL(`../public/${u}`, import.meta.url)));
const WAV = file(GRAND_PIANO_URL), TWAV = file(TRUMPET_URL), GWAV = file(GUITAR_URL);
const TPOINTS = JSON.parse(new TextDecoder().decode(file(TRUMPET_POINTS_URL))) as Points;

/** the pitch of x in cents from `hz`, by autocorrelation (a parabola through the peak for the fraction of a frame) */
function centsFrom(x: ArrayLike<number>, hz: number): number {
  const r = (l: number): number => { let s = 0; for (let i = 0; i + l < x.length; i++) s += x[i] * x[i + l]; return s; };
  const p0 = SAMPLE_RATE / hz;
  let lag = 0, best = -Infinity;
  for (let l = Math.floor(p0 * 0.8); l <= Math.ceil(p0 * 1.2); l++) { const v = r(l); if (v > best) { best = v; lag = l; } }
  const [a, b, c] = [r(lag - 1), r(lag), r(lag + 1)], p = lag + (a - c) / (2 * (a - 2 * b + c));
  return 1200 * Math.log2(SAMPLE_RATE / p / hz);
}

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
    expect(Math.abs(centsFrom(e.pcm.subarray(Math.round(0.3 * SAMPLE_RATE), Math.round(0.8 * SAMPLE_RATE)), 261.6255653))).toBeLessThan(10);
  });

  it('packs as the FM-1 stores it', () => {
    expect(packEdit(e).pieces.length).toBe(8);
  });

  it('refuses a file of another kind', () => {
    expect(() => grandEdit(1, new Uint8Array(100))).toThrow(/16-bit mono/);
  });
});

describe('the bundled acoustic guitar (FreePats, CC0)', () => {
  const e = guitarEdit(3, GWAV);

  it('is a one-shot of 1.6 s: 5 slots on the FM-1, root C4', () => {
    expect(e.pcm.length).toBe(Math.round(1.6 * SAMPLE_RATE));
    expect(costOf(e.pcm.length).slots).toBe(5);
    expect([e.loop, e.releaseOn, e.root, e.name]).toEqual([false, false, 60, 'GUITAR C4']);
    expect(Math.max(...Array.from(e.pcm, Math.abs))).toBe(Math.round(0.891 * 32767));
  });

  it('starts at the pluck from silence and fades to silence', () => {
    expect(Math.abs(e.pcm[0])).toBeLessThan(1500);
    expect(Math.max(...Array.from(e.pcm.subarray(e.pcm.length - 50), Math.abs))).toBeLessThan(40);
  });

  it('sounds C4: within 10 cents of 261.6 Hz', () => {
    expect(Math.abs(centsFrom(e.pcm.subarray(Math.round(0.2 * SAMPLE_RATE), Math.round(0.7 * SAMPLE_RATE)), 261.6255653))).toBeLessThan(10);
  });
});

describe('the bundled trumpet (VSCO 2 CE, CC0)', () => {
  const e = trumpetEdit(2, TWAV, TPOINTS);
  const step = (x: ArrayLike<number>, a: number, b: number): number => Math.abs(x[b] - x[a]);

  it('loops while held and breathes off when let go: 4 slots, root B-flat 3, release at loop end', () => {
    expect(costOf(e.pcm.length).slots).toBe(4);
    expect([e.root, e.loop, e.releaseOn, e.release]).toEqual([58, true, true, e.loopEnd]);
    expect((e.loopEnd - e.loopStart) / SAMPLE_RATE).toBeCloseTo(0.3, 2);
    expect(Math.max(...Array.from(e.pcm, Math.abs))).toBe(Math.round(0.891 * 32767));
  });

  it('sounds B-flat 3 (within 15 cents of 233.1 Hz: a player, not an oscillator)', () => {
    expect(Math.abs(centsFrom(e.pcm.subarray(e.loopStart, e.loopEnd), 233.0818808))).toBeLessThan(15);
  });

  it('wraps from loop end to loop start, and runs on past loop end, no bigger a step than the loop’s own', () => {
    let inLoop = 0;
    for (let i = e.loopStart + 1; i < e.loopEnd; i++) inLoop = Math.max(inLoop, step(e.pcm, i - 1, i));
    expect(step(e.pcm, e.loopEnd - 1, e.loopStart)).toBeLessThanOrEqual(inLoop);
    expect(step(e.pcm, e.loopEnd - 1, e.loopEnd)).toBeLessThanOrEqual(inLoop);
    const d = adpcmDecode(adpcmEncode(e.pcm).bytes, e.pcm.length);   // (as the FM-1 stores it)
    expect(step(d, e.loopEnd - 1, e.loopStart)).toBeLessThanOrEqual(inLoop * 1.2);
  });

  it('starts quietly and ends in silence', () => {
    expect(Math.abs(e.pcm[0])).toBeLessThan(1500);
    expect(Math.max(...Array.from(e.pcm.subarray(e.pcm.length - 50), Math.abs))).toBeLessThan(200);
  });

  it('refuses a file its points do not describe', () => {
    expect(() => trumpetEdit(2, TWAV, { ...TPOINTS, frames: TPOINTS.frames + 1 })).toThrow(/points/);
  });
});

describe('Bundled sample', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('offers the grand piano, the guitar, the recorded trumpet and the synthesized one, each saying where it comes from, as edits that pack', async () => {
    const files: Record<string, Uint8Array> = { [`/${GRAND_PIANO_URL}`]: WAV, [`/${GUITAR_URL}`]: GWAV, [`/${TRUMPET_URL}`]: TWAV, [`/${TRUMPET_POINTS_URL}`]: file(TRUMPET_POINTS_URL) };
    vi.stubGlobal('fetch', async (url: string) => {
      const b = files[url];
      expect(b).toBeDefined();
      return { ok: true, status: 200, arrayBuffer: async () => b.slice().buffer, json: async () => JSON.parse(new TextDecoder().decode(b)) };
    });
    expect(BUNDLED_SAMPLES.map((b) => b.label)).toEqual(['Grand piano C4 (Steinway B)', 'Acoustic guitar C4 (nylon)', 'Trumpet B♭3 (VSCO 2)', 'Trumpet C4 (synthesized)']);
    expect(BUNDLED_SAMPLES[0].source).toMatch(/Versilian Community Sample Library.*CC0/);
    expect(BUNDLED_SAMPLES[1].source).toMatch(/FreePats.*CC0/);
    expect(BUNDLED_SAMPLES[2].source).toMatch(/VS Chamber Orchestra.*CC0/);
    expect(BUNDLED_SAMPLES[3].source).toMatch(/additive synthesis.*no recording/);
    for (const b of BUNDLED_SAMPLES) {
      const e = await b.load(5);
      expect(e.num).toBe(5);
      expect(packEdit(e).pieces.length).toBe(costOf(e.pcm.length).slots);
    }
  });
});
