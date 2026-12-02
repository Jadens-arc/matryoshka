// SPDX-License-Identifier: GPL-3.0-only
// What the scripts that make the bundled samples from their CC0 sources share (bundle-grand-piano.ts, bundle-guitar.ts,
// bundle-trumpet.ts): reading a PCM WAV, mixing it to mono, and the one-shot the piano and the guitar are.
import { SAMPLE_RATE } from '../src/adpcm';
import { resample, toPcm16 } from '../src/sample-edit';

/** a PCM WAV's channels as -1..1 (16-, 24- or 32-bit integer), and its rate */
export function readWav(b: Buffer): { rate: number; channels: Float32Array[] } {
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') throw new Error('not a WAV file');
  let at = 12, fmt: { ch: number; rate: number; bits: number } | null = null;
  while (at + 8 <= b.length) {
    const id = b.toString('ascii', at, at + 4), len = b.readUInt32LE(at + 4), body = at + 8;
    if (id === 'fmt ') fmt = { ch: b.readUInt16LE(body + 2), rate: b.readUInt32LE(body + 4), bits: b.readUInt16LE(body + 14) };
    if (id === 'data' && fmt) {
      const bytes = fmt.bits / 8, n = Math.floor(len / (bytes * fmt.ch));
      const channels = Array.from({ length: fmt.ch }, () => new Float32Array(n));
      for (let i = 0; i < n; i++)
        for (let c = 0; c < fmt.ch; c++) {
          const o = body + (i * fmt.ch + c) * bytes;
          channels[c][i] = bytes === 2 ? b.readInt16LE(o) / 32768 : bytes === 3 ? b.readIntLE(o, 3) / 8388608 : b.readInt32LE(o) / 2147483648;
        }
      return { rate: fmt.rate, channels };
    }
    at = body + len + (len & 1);
  }
  throw new Error('no fmt and data chunks');
}

/** the channels' mean */
export function monoOf(channels: Float32Array[]): Float32Array {
  const mono = new Float32Array(channels[0].length);
  channels.forEach((c) => c.forEach((v, i) => (mono[i] += v / channels.length)));
  return mono;
}

/**
 * A one-shot from a struck or plucked note: cut to start 0.8 ms before the sound first passes 2 % of its peak, resampled
 * to the stored rate (22,059 Hz), faded in over 1 ms, kept for `seconds` with a cosine fade over its last `fade`
 * seconds, the peak brought to -1 dB. Where it started in the source, too.
 */
export function oneShot(mono: Float32Array, rate: number, seconds: number, fade: number): { pcm: Int16Array; onset: number } {
  let peak = 0;
  for (const v of mono) peak = Math.max(peak, Math.abs(v));
  const onset = Math.max(0, mono.findIndex((v) => Math.abs(v) > peak * 0.02) - Math.round(rate * 0.0008));
  const cut = mono.subarray(onset, onset + Math.ceil((seconds + 0.1) * rate));
  const at22 = resample(cut, rate, SAMPLE_RATE).subarray(0, Math.round(seconds * SAMPLE_RATE));
  for (let i = 0; i < 22; i++) at22[i] *= (i + 1) / 23;   // (1 ms in: a recording that starts at the strike does not click)
  const f = Math.round(fade * SAMPLE_RATE);
  for (let i = 0; i < f; i++) at22[at22.length - f + i] *= 0.5 + 0.5 * Math.cos((Math.PI * (i + 1)) / f);
  return { pcm: toPcm16(at22, true), onset };
}
