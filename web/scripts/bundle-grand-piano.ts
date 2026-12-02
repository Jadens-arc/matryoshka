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
import { costOf, wavFile } from '../src/sample-edit';
import { monoOf, oneShot, readWav } from './bundle-common';

export const SECONDS = 2.5;
export const FADE = 0.7;

const src = process.argv[2];
if (!src) throw new Error('usage: npx vite-node scripts/bundle-grand-piano.ts <the VCSL C4 WAV>');
const { rate, channels } = readWav(readFileSync(src));
const mono = monoOf(channels);
const { pcm, onset } = oneShot(mono, rate, SECONDS, FADE);
const out = new URL('../public/samples/grand-piano-c4.wav', import.meta.url);
writeFileSync(out, wavFile(pcm, SAMPLE_RATE));
const c = costOf(pcm.length);
console.log(`${out.pathname}: ${pcm.length} frames, ${c.seconds.toFixed(2)} s, ${c.slots} slots, onset at ${onset} of ${mono.length} (${rate} Hz)`);
