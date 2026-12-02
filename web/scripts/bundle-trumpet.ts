// SPDX-License-Identifier: GPL-3.0-only
// The bundled trumpet (docs/ledger/samples.md D-1617): one held note of the trumpet in VS Chamber Orchestra: Community
// Edition (VSCO 2 CE, https://github.com/sgossner/VSCO-2-CE, CC0 1.0, recorded by Sam Gossner and Simon Dalzell), made
// into a sample that sustains while the key is held and breathes off when it is let go. Run it again only to remake it:
//   git clone --filter=blob:none https://github.com/sgossner/VSCO-2-CE   (then check out the file below)
//   cd web && npx vite-node scripts/bundle-trumpet.ts "<VSCO-2-CE>/Brass/Trumpet/sus/Sum_SHTrumpet_sus_A#3_v3_rr1.wav"
// With the editor's own steps (sample-edit.ts): the channels mixed to one and resampled to the stored rate (22,059 Hz),
// faded in over 1 ms.
// Kept: the attack and steady tone up to loop end, then the recording's own ending. The loop (LOOP_PERIODS cycles of
// B-flat 3, about 0.3 s) sits where the waveform at its end best matches the waveform before its start, and the XFADE
// before loop end is crossfaded into what precedes loop start, so the loop wraps without a click (the Sampler does not
// crossfade). After loop end comes what follows loop start, crossfaded over TAIL_X into the recording's last RELEASE
// seconds, so leaving the loop at its end (the release point) runs on with no jump. The peak is brought to -1 dB. It
// writes public/samples/trumpet-bb3.wav (16-bit mono) and trumpet-bb3.json (its root note and points) and prints them.
import { readFileSync, writeFileSync } from 'node:fs';
import { SAMPLE_RATE } from '../src/adpcm';
import { costOf, resample, toPcm16, wavFile } from '../src/sample-edit';
import { readWav } from './wav-read';

const ROOT = 58;                                 // B-flat 3 (VSCO's A#3)
const HZ = 440 * 2 ** ((ROOT - 69) / 12);
const LOOP_PERIODS = 70;
const SEARCH = [0.32, 0.42] as const;            // where loop start may go, seconds from the attack
const XFADE = 0.05, TAIL_X = 0.03, RELEASE = 0.4;

const src = process.argv[2];
if (!src) throw new Error('usage: npx vite-node scripts/bundle-trumpet.ts <the VSCO trumpet A#3 WAV>');
const { rate, channels } = readWav(readFileSync(src));
const mono = new Float32Array(channels[0].length);
channels.forEach((c) => c.forEach((v, i) => (mono[i] += v / channels.length)));
const x = resample(mono, rate, SAMPLE_RATE);
const S = (s: number): number => Math.round(s * SAMPLE_RATE);

// the attack: where the sound first passes 2 % of its peak, less 1 ms
let peak = 0;
for (const v of x) peak = Math.max(peak, Math.abs(v));
const onset = Math.max(0, x.findIndex((v) => Math.abs(v) > peak * 0.02) - S(0.001));
// the end of the sound: the last frame above 0.5 % of the peak
let end = x.length - 1;
while (end > 0 && Math.abs(x[end]) < peak * 0.005) end--;

// the loop: LOOP_PERIODS cycles long, its start where the waveform before its end best matches the one before its start
const L = Math.round((LOOP_PERIODS * SAMPLE_RATE) / HZ), W = S(XFADE);
let best = Infinity, ls = onset + S(SEARCH[0]);
for (let s = onset + S(SEARCH[0]); s <= onset + S(SEARCH[1]); s++) {
  let d = 0;
  for (let i = -W; i < 0; i++) d += (x[s + i] - x[s + L + i]) ** 2;
  if (d < best) { best = d; ls = s; }
}
const le = ls + L;
const tailFrom = end - S(RELEASE), X = S(TAIL_X);
const out = new Float32Array(le - onset + S(RELEASE));
out.set(x.subarray(onset, le));
// (the crossfade before loop end: into what comes before loop start, so loop end runs on into loop start)
for (let i = 0; i < W; i++) {
  const w = (i + 1) / W, at = le - W + i - onset;
  out[at] = (1 - w) * x[le - W + i] + w * x[ls - W + i];
}
// (after loop end: what follows loop start, crossfaded into the recording's ending)
for (let i = 0; i < out.length - (le - onset); i++) {
  const w = Math.min(1, i / X), a = Math.cos((w * Math.PI) / 2), b = Math.sin((w * Math.PI) / 2);
  out[le - onset + i] = a * (x[ls + i] ?? 0) + b * (x[tailFrom + i] ?? 0);
}
for (let i = 0; i < 22; i++) out[i] *= (i + 1) / 23;   // (1 ms in: the recording starts already sounding)
const pcm = toPcm16(out, true);
const points = { root: ROOT, start: 0, loopStart: ls - onset, loopEnd: le - onset, release: le - onset, frames: pcm.length };
writeFileSync(new URL('../public/samples/trumpet-bb3.wav', import.meta.url), wavFile(pcm, SAMPLE_RATE));
writeFileSync(new URL('../public/samples/trumpet-bb3.json', import.meta.url), JSON.stringify(points, null, 1) + '\n');
const c = costOf(pcm.length);
console.log(`trumpet-bb3: ${pcm.length} frames, ${c.seconds.toFixed(2)} s, ${c.slots} slots; loop ${points.loopStart}..${points.loopEnd} (${(L / SAMPLE_RATE).toFixed(3)} s, mismatch ${(best / W).toExponential(2)}), onset ${onset}, end ${end}`);
