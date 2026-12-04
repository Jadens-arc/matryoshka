// SPDX-License-Identifier: GPL-3.0-only
// The stored samples' codec and pieces (src/adpcm.ts, docs/ledger/samples.md D-1602, D-1609, D-1611).
import { describe, expect, it } from 'vitest';
import {
  AUDIO, AUDIO0, HALF_RATE, INFO_LEN, PIECE_HDR, PIECE_MAX, SAMPLE_RATE, adpcmDecode, adpcmEncode, nameBytes, packSample, piecesFor,
  readSample, sampleProblem, type SampleSpec,
} from './adpcm';

function sine(n: number, hz: number, amp = 20000): Int16Array {
  return Int16Array.from({ length: n }, (_, i) => Math.round(amp * Math.sin((2 * Math.PI * hz * i) / SAMPLE_RATE)));
}

function noise(n: number, seed = 1): Int16Array {
  let x = seed >>> 0;
  return Int16Array.from({ length: n }, () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return (x >>> 16) - 32768;
  });
}

/** signal to error in dB */
function snr(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let s = 0, e = 0;
  for (let i = 0; i < a.length; i++) { s += a[i] * a[i]; e += (a[i] - b[i]) ** 2; }
  return 10 * Math.log10(s / Math.max(e, 1));
}

const spec = (pcm: Int16Array, over: Partial<SampleSpec> = {}): SampleSpec => ({
  num: 1, name: 'PIANO C4', pcm, root: 60, start: 0, loopStart: Math.floor(pcm.length / 4),
  loopEnd: Math.floor(pcm.length / 2), release: Math.floor((pcm.length * 3) / 4), loop: true, releaseOn: true, ...over,
});

describe('the ADPCM codec', () => {
  it('packs two values a byte, a quarter of 16-bit size', () => {
    expect(adpcmEncode(sine(1000, 440)).bytes.length).toBe(500);
    expect(adpcmEncode(sine(1001, 440)).bytes.length).toBe(501);
  });

  it('keeps a 440 Hz tone and a low one clean (over 25 dB signal to error)', () => {
    for (const hz of [110, 440]) {
      const pcm = sine(22059, hz);
      expect(snr(pcm, adpcmDecode(adpcmEncode(pcm).bytes, pcm.length))).toBeGreaterThan(25);
    }
  });

  it('silence decodes to silence', () => {
    const out = adpcmDecode(adpcmEncode(new Int16Array(500)).bytes, 500);
    expect(Math.max(...Array.from(out, Math.abs))).toBeLessThanOrEqual(8);
  });

  it('stays in range on full-scale noise and clipping squares', () => {
    const sq = Int16Array.from({ length: 2000 }, (_, i) => ((i >> 6) & 1 ? 32767 : -32768));
    for (const pcm of [noise(4000), sq]) {
      const out = adpcmDecode(adpcmEncode(pcm).bytes, pcm.length);
      expect(out.every((v) => v >= -32768 && v <= 32767)).toBe(true);
    }
  });

  it('decoding from a mark\'s state gives the same values as decoding from the start', () => {
    const pcm = noise(3000, 7).map((v) => v >> 2);
    const marks = [0, 1, 1234, 1235, 2999, 3000];
    const { bytes, states } = adpcmEncode(pcm, marks);
    const all = adpcmDecode(bytes, pcm.length);
    marks.forEach((m, i) => {
      expect(adpcmDecode(bytes, pcm.length - m, m, states[i])).toEqual(all.subarray(m));
    });
  });

  it('refuses a mark outside the audio', () => {
    expect(() => adpcmEncode(sine(10, 440), [11])).toThrow(RangeError);
    expect(() => adpcmEncode(sine(10, 440), [-1])).toThrow(RangeError);
  });
});

describe('a sample\'s pieces (D-1609)', () => {
  it('fills 3,776 audio bytes in the first slot and 3,824 in the rest', () => {
    expect(AUDIO0).toBe(3776);
    expect(AUDIO).toBe(3824);
    expect(piecesFor(1)).toBe(1);
    expect(piecesFor(2 * AUDIO0)).toBe(1);
    expect(piecesFor(2 * AUDIO0 + 1)).toBe(2);
    expect(piecesFor(2 * (AUDIO0 + AUDIO))).toBe(2);
    expect(piecesFor(2 * (AUDIO0 + AUDIO) + 1)).toBe(3);
  });

  it('about 0.35 seconds a slot', () => {
    expect((2 * AUDIO) / SAMPLE_RATE).toBeCloseTo(0.347, 3);
  });

  it('lays out the headers, the settings and the audio as samplestore.c reads them', () => {
    const pcm = sine(20000, 261.6);
    const s = spec(pcm, { num: 3, loop: true, releaseOn: false });
    const pieces = packSample(s);
    const { bytes } = adpcmEncode(pcm);
    expect(pieces.length).toBe(3);
    let at = 0;
    pieces.forEach((p, k) => {
      const v = new DataView(p.buffer);
      const head = PIECE_HDR + (k === 0 ? INFO_LEN : 0);
      const nb = v.getUint16(8, true);
      expect([p[0], p[1], p[2]]).toEqual([3, k, 3]);
      expect(p.length).toBe(head + nb);
      expect(p.length).toBeLessThanOrEqual(PIECE_MAX);
      expect(v.getUint32(12, true)).toBe(0);                       // the write ID: the FM-1 sets it
      expect(p.subarray(head)).toEqual(bytes.subarray(at, at + nb));
      // the piece's own state decodes its audio as the whole stream does
      const own = adpcmDecode(p.subarray(head), 2 * nb, 0, { pred: v.getInt16(4, true), step: p[6] });
      expect(own).toEqual(adpcmDecode(bytes, pcm.length).subarray(2 * at, 2 * at + own.length));
      at += nb;
    });
    expect(at).toBe(bytes.length);
    const v = new DataView(pieces[0].buffer);
    const o = PIECE_HDR;
    expect([0, 4, 8, 12, 16].map((d) => v.getUint32(o + d, true))).toEqual([20000, 0, 5000, 10000, 15000]);
    expect([pieces[0][o + 20], pieces[0][o + 21]]).toEqual([60, 1]);
  });

  it('stores the decoder state at loop start and at the release point', () => {
    const pcm = noise(9000, 3).map((v) => v >> 3);
    const s = spec(pcm, { start: 100, loopStart: 2001, loopEnd: 6000, release: 7777 });
    const p = packSample(s)[0];
    const v = new DataView(p.buffer);
    const { bytes } = adpcmEncode(pcm);
    const all = adpcmDecode(bytes, pcm.length);
    [[s.start, 24], [s.loopStart, 28], [s.release, 32]].forEach(([f, off]) => {
      const st = { pred: v.getInt16(PIECE_HDR + off, true), step: p[PIECE_HDR + off + 2] };
      expect(adpcmDecode(bytes, pcm.length - f, f, st)).toEqual(all.subarray(f));
    });
  });

  it('refuses what the FM-1 would refuse', () => {
    const pcm = sine(1000, 440);
    expect(sampleProblem(spec(pcm))).toBeNull();
    expect(sampleProblem(spec(pcm, { num: 0 }))).toMatch(/number/);
    expect(sampleProblem(spec(pcm, { num: 9 }))).toMatch(/number/);
    expect(sampleProblem(spec(new Int16Array(0)))).toMatch(/empty/);
    expect(sampleProblem(spec(pcm, { loopEnd: 1001 }))).toMatch(/past the end/);
    expect(sampleProblem(spec(pcm, { loopEnd: 250, loopStart: 250 }))).toMatch(/before it starts/);
    expect(sampleProblem(spec(pcm, { start: 300, loopStart: 200 }))).toMatch(/before the start/);
    expect(sampleProblem(spec(pcm, { release: 1001 }))).toMatch(/release/);
    expect(sampleProblem(spec(pcm, { root: 128 }))).toMatch(/root/);
    expect(sampleProblem(spec(sine(2 * AUDIO0 + 1, 440)), 1)).toMatch(/2 slots/);
    expect(() => packSample(spec(pcm, { num: 0 }))).toThrow(RangeError);
  });

  it('marks a half-rate sample in its flags and reads it back; refuses a flag it does not know (D-1623)', () => {
    const pcm = sine(1000, 440, 10000);
    const plain = packSample(spec(pcm)), half = packSample(spec(pcm, { half: true }));
    expect(half[0][PIECE_HDR + 21]).toBe(plain[0][PIECE_HDR + 21] | 4);
    expect(readSample(plain)!.half).toBe(false);
    expect(readSample(half)!.half).toBe(true);
    expect(HALF_RATE).toBe(SAMPLE_RATE / 2);
    const later = half.map((p) => p.slice());
    later[0][PIECE_HDR + 21] |= 8;
    expect(readSample(later)).toBeNull();
  });

  it('writes names as 20 printable bytes', () => {
    expect(Array.from(nameBytes('AB'))).toEqual([65, 66, ...new Array(18).fill(0)]);
    expect(nameBytes('é')[0]).toBe(63);
    expect(nameBytes('X'.repeat(30)).length).toBe(20);
  });
});
