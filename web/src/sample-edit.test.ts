// SPDX-License-Identifier: GPL-3.0-only
// Library > Samples' workings (src/sample-edit.ts, docs/ledger/samples.md D-1615).
import { describe, expect, it } from 'vitest';
import { adpcmDecode, adpcmEncode, packSample, readSample, SAMPLE_RATE } from './adpcm';
import { costOf, editOf, freeSlots, mixdown, packEdit, parseSamples, parseSlots, resample, serializeSamples, snapZero, specOf, toPcm16, type SampleEdit } from './sample-edit';

const tone = (n: number, hz: number, sr: number, amp = 0.5): Float32Array => Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / sr));
const rms = (x: ArrayLike<number>, from = 0, to = x.length): number => {
  let s = 0;
  for (let i = from; i < to; i++) s += x[i] * x[i];
  return Math.sqrt(s / (to - from));
};

describe('opening audio', () => {
  it('mixes the channels to their mean', () => {
    const l = Float32Array.from([1, 0.5, -1]), r = Float32Array.from([0, 0.5, 1]);
    expect(Array.from(mixdown({ numberOfChannels: 2, sampleRate: 44100, length: 3, getChannelData: (c) => (c ? r : l) }))).toEqual([0.5, 0.5, 0]);
  });

  it('resamples 44.1 kHz to the stored rate keeping a tone in band at its level and its length', () => {
    const x = tone(44100, 1000, 44100), y = resample(x, 44100);
    expect(y.length).toBe(Math.round((44100 * SAMPLE_RATE) / 44100));
    expect(rms(y, 100, y.length - 100)).toBeCloseTo(0.5 / Math.SQRT2, 2);
    // (the tone where the stored rate says it is: 1000 Hz, by its zero crossings over the middle second)
    let up = 0;
    for (let i = 1; i < y.length; i++) if (y[i - 1] < 0 && y[i] >= 0) up++;
    expect(Math.abs(up - 1000)).toBeLessThan(3);
  });

  it('leaves out what lies above the stored rate’s band instead of folding it down', () => {
    const y = resample(tone(44100, 15000, 44100), 44100);   // (15 kHz: past 11 kHz, half the stored rate)
    expect(rms(y, 100, y.length - 100)).toBeLessThan(0.01);
  });

  it('upsamples a low-rate file and copies one already at the stored rate', () => {
    const y = resample(tone(11025, 440, 11025), 11025);
    expect(y.length).toBe(SAMPLE_RATE);
    expect(rms(y, 100, y.length - 100)).toBeCloseTo(0.5 / Math.SQRT2, 2);
    const same = tone(100, 440, SAMPLE_RATE);
    expect(resample(same, SAMPLE_RATE)).toEqual(same);
  });

  it('makes whole numbers, and brings the peak to −1 dB when asked', () => {
    expect(Array.from(toPcm16(Float32Array.from([0, 0.5, -1, 2])))).toEqual([0, 16384, -32767, 32767]);
    const n = toPcm16(Float32Array.from([0.1, -0.2]), true);
    expect(Math.max(...Array.from(n, Math.abs))).toBe(Math.round(0.891 * 32767));
  });
});

describe('placing points', () => {
  const pcm = toPcm16(tone(4000, 100, SAMPLE_RATE));   // (a crossing up every 220.59 frames)

  it('snaps to the nearest upward zero crossing, the value nearer zero', () => {
    const at = snapZero(pcm, 1000);
    expect(pcm[at - 1] < 0 || pcm[at] >= 0).toBe(true);
    expect(Math.abs(pcm[at])).toBeLessThan(400);
    expect(Math.abs(at - 1000)).toBeLessThan(221);
    expect(snapZero(new Int16Array(500).fill(100), 250)).toBe(250);   // (no crossing: where it was)
  });

  it('a loop between two snapped points joins without a jump', () => {
    const a = snapZero(pcm, 1000), b = snapZero(pcm, 3000);
    expect(Math.abs(pcm[b - 1] - pcm[a - 1])).toBeLessThan(800);
  });
});

describe('the kept part', () => {
  const pcm = toPcm16(tone(20000, 220, SAMPLE_RATE));
  const e: SampleEdit = { num: 3, name: 'T', pcm, from: 1000, to: 15000, start: 1200, loopStart: 5000, loopEnd: 9000, release: 12000, root: 57, loop: true, releaseOn: true };

  it('makes the points relative to the kept part', () => {
    const s = specOf(e);
    expect(s.pcm.length).toBe(14000);
    expect([s.start, s.loopStart, s.loopEnd, s.release]).toEqual([200, 4000, 8000, 11000]);
    expect(s.pcm[0]).toBe(pcm[1000]);
  });

  it('holds points that fall outside it inside it, in order', () => {
    const s = specOf({ ...e, start: 0, loopStart: 0, loopEnd: 0, release: 99999 });
    expect([s.start, s.loopStart, s.loopEnd, s.release]).toEqual([0, 0, 1, 14000]);
  });

  it('packs as the FM-1 stores it, and decodes back to the same settings', () => {
    const { spec, pieces } = packEdit(e);
    expect(pieces.length).toBe(costOf(14000).slots);
    const back = editOf(3, 'T', pieces)!;
    expect(back.pcm.length).toBe(14000);
    expect([back.start, back.loopStart, back.loopEnd, back.release, back.root, back.loop, back.releaseOn]).toEqual([spec.start, spec.loopStart, spec.loopEnd, spec.release, 57, true, true]);
    // (piece by piece from each piece's stored state: the values a straight decode of the whole gives, as the engines play)
    expect(back.pcm).toEqual(adpcmDecode(adpcmEncode(spec.pcm).bytes, 14000));
    expect(editOf(3, 'T', [pieces[0]])).toBeNull();
  });

  it('says what it costs', () => {
    expect(costOf(2 * SAMPLE_RATE)).toEqual({ slots: 6, seconds: 2, bytes: SAMPLE_RATE });
    expect(costOf(SAMPLE_RATE, true)).toEqual({ slots: 3, seconds: 2, bytes: (SAMPLE_RATE + 1) / 2 });   // (D-1623)
  });

  it('at half rate: resampled to half the stored rate, its points halved, a tone kept at its level (D-1623)', () => {
    const s = specOf({ ...e, half: true });
    expect(s.half).toBe(true);
    expect(s.pcm.length).toBe(7000);
    expect([s.start, s.loopStart, s.loopEnd, s.release]).toEqual([100, 2000, 4000, 5500]);
    expect(Math.abs(rms(s.pcm, 500, 6500) / rms(pcm, 2000, 14000) - 1)).toBeLessThan(0.05);
    expect(specOf(e).half).toBeUndefined();   // (off as made)
  });

  it('a half-rate sample packs with its flag and comes back as an edit at the stored rate, its points doubled', () => {
    const { spec, pieces } = packEdit({ ...e, half: true });
    expect(readSample(pieces)!.half).toBe(true);
    expect(pieces.length).toBe(costOf(7000, true).slots);
    const back = editOf(3, 'T', pieces)!;
    expect(back.half).toBe(true);
    expect(back.pcm.length).toBe(14000);
    expect([back.start, back.loopStart, back.loopEnd, back.release]).toEqual([spec.start, spec.loopStart, spec.loopEnd, spec.release].map((v) => 2 * v));
    const again = specOf(back);
    expect([again.start, again.loopStart, again.loopEnd, again.release, again.pcm.length]).toEqual([spec.start, spec.loopStart, spec.loopEnd, spec.release, 7000]);
  });
});

describe('slots on the FM-1', () => {
  it('picks empty slots from the top of the bank', () => {
    expect(freeSlots(new Set([47, 45]), 48, 3)).toEqual([43, 44, 46]);
    expect(freeSlots(new Set(), 48, 1)).toEqual([47]);
    expect(freeSlots(new Set(Array.from({ length: 47 }, (_, i) => i)), 48, 2)).toBeNull();
  });

  it('reads slots as people count them', () => {
    expect(parseSlots('46 47, 48', 48)).toEqual([45, 46, 47]);
    expect(parseSlots('0 1', 48)).toBeNull();
    expect(parseSlots('49', 48)).toBeNull();
    expect(parseSlots('', 48)).toBeNull();
  });
});

describe('this browser’s copies', () => {
  it('keep their pieces through storage text, and drop what is not a whole sample', () => {
    const pcm = toPcm16(tone(9000, 300, SAMPLE_RATE));
    const pieces = packSample({ num: 2, name: 'A', pcm, root: 60, start: 0, loopStart: 10, loopEnd: 20, release: 0, loop: false, releaseOn: false });
    const text = serializeSamples([{ num: 2, name: 'A', pieces }, { num: 4, name: 'B', pieces: [pieces[0]] }, { num: 9, name: 'C', pieces }]);
    const back = parseSamples(text);
    expect(back.map((s) => s.num)).toEqual([2]);
    expect(back[0].pieces).toEqual(pieces);
    expect(readSample(back[0].pieces)).not.toBeNull();
    expect(parseSamples('not json')).toEqual([]);
    expect(parseSamples(null)).toEqual([]);
  });
});
