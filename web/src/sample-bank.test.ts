// SPDX-License-Identifier: GPL-3.0-only
// The bundled samples (src/sample-bank.ts, docs/ledger/samples.md D-1617): what they cost on the FM-1, and loops that
// join without a click, as made and as the FM-1 stores them.
import { describe, expect, it } from 'vitest';
import { adpcmDecode, adpcmEncode, SAMPLE_RATE } from './adpcm';
import { BUNDLED_SAMPLES, piano, trumpet, type Synth } from './sample-bank';
import { costOf, packEdit } from './sample-edit';

/** the largest step between neighbouring frames inside the loop */
const maxStep = (x: ArrayLike<number>, from: number, to: number): number => {
  let m = 0;
  for (let i = from + 1; i < to; i++) m = Math.max(m, Math.abs(x[i] - x[i - 1]));
  return m;
};

describe.each([['piano', piano, 4], ['trumpet', trumpet, 2]] as [string, () => Synth, number][])('the bundled %s', (_, make, slots) => {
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

describe('Bundled sample', () => {
  it('offers the piano and the trumpet, each made here and saying so, as an edit that packs', () => {
    expect(BUNDLED_SAMPLES.map((b) => b.label)).toEqual(['Piano C4 (synthesized)', 'Trumpet C4 (synthesized)']);
    for (const b of BUNDLED_SAMPLES) {
      expect(b.source).toMatch(/additive synthesis.*no recording/);
      const e = b.edit(5);
      expect([e.num, e.root, e.loop, e.releaseOn]).toEqual([5, 60, true, true]);
      expect(packEdit(e).pieces.length).toBe(costOf(e.pcm.length).slots);
    }
  });
});
