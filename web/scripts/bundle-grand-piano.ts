// SPDX-License-Identifier: GPL-3.0-only
// The bundled grand piano (docs/ledger/samples.md D-1617): one note of the Steinway Model B in the Versilian Community
// Sample Library (VCSL, https://github.com/sgossner/VCSL, CC0 1.0), made into the one-shot Library > Samples offers.
// Run it again only to remake the file:
//   git clone --filter=blob:none https://github.com/sgossner/VCSL   (then check out the file below)
//   cd web && npx vite-node scripts/bundle-grand-piano.ts \
//     "<VCSL>/Chordophones/Zithers/Grand Piano, Steinway B/NoSus/JHPiano_NoSus_Close_C4_vl3_rr1.wav"
// What it does, with the editor's own steps (sample-edit.ts): the two channels mixed to one, cut to start a few frames
// before the hammer strikes (the recording already starts there), resampled to the stored rate (22,059 Hz), faded in
// over 1 ms, kept for SECONDS with a cosine fade over its last FADE seconds, the peak brought to -1 dB. It writes
// public/samples/grand-piano-c4.wav (16-bit mono) and prints its size.
import { readFileSync, writeFileSync } from 'node:fs';
import { SAMPLE_RATE } from '../src/adpcm';
import { costOf, resample, toPcm16, wavFile } from '../src/sample-edit';

export const SECONDS = 2.5;
export const FADE = 0.7;

/** a PCM WAV's channels as -1..1 (16-, 24- or 32-bit integer), and its rate */
function readWav(b: Buffer): { rate: number; channels: Float32Array[] } {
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

const src = process.argv[2];
if (!src) throw new Error('usage: npx vite-node scripts/bundle-grand-piano.ts <the VCSL C4 WAV>');
const { rate, channels } = readWav(readFileSync(src));
const mono = new Float32Array(channels[0].length);
channels.forEach((c) => c.forEach((v, i) => (mono[i] += v / channels.length)));
let peak = 0;
for (const v of mono) peak = Math.max(peak, Math.abs(v));
const onset = Math.max(0, mono.findIndex((v) => Math.abs(v) > peak * 0.02) - Math.round(rate * 0.0008));
const cut = mono.subarray(onset, onset + Math.ceil((SECONDS + 0.1) * rate));
const at22 = resample(cut, rate, SAMPLE_RATE).subarray(0, Math.round(SECONDS * SAMPLE_RATE));
for (let i = 0; i < 22; i++) at22[i] *= (i + 1) / 23;   // (1 ms in: the recording starts at the strike, a quarter of its peak)
const fade = Math.round(FADE * SAMPLE_RATE);
for (let i = 0; i < fade; i++) at22[at22.length - fade + i] *= 0.5 + 0.5 * Math.cos((Math.PI * (i + 1)) / fade);
const pcm = toPcm16(at22, true);
const out = new URL('../public/samples/grand-piano-c4.wav', import.meta.url);
writeFileSync(out, wavFile(pcm, SAMPLE_RATE));
const c = costOf(pcm.length);
console.log(`${out.pathname}: ${pcm.length} frames, ${c.seconds.toFixed(2)} s, ${c.slots} slots, onset at ${onset} of ${mono.length} (${rate} Hz)`);
