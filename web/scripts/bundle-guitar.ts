// SPDX-License-Identifier: GPL-3.0-only
// The bundled acoustic guitar (docs/ledger/samples.md D-1617): C4 of the Spanish classical guitar (nylon strings) FreePats
// recorded (https://github.com/freepats/spanish-classical-guitar, roberto@zenvoid.org, CC0 1.0), made into a one-shot.
// Run it again only to remake the file:
//   git clone --filter=blob:none https://github.com/freepats/spanish-classical-guitar   (then check out samples/C4.flac)
//   ffmpeg -i samples/C4.flac C4.wav
//   cd web && npx vite-node scripts/bundle-guitar.ts <path>/C4.wav
// With bundle-common.ts oneShot: resampled to 22,059 Hz, 1 ms in, kept for SECONDS with a cosine fade over its last FADE
// seconds (by then the note has fallen about 37 dB), the peak at -1 dB. It writes public/samples/guitar-c4.wav.
import { readFileSync, writeFileSync } from 'node:fs';
import { SAMPLE_RATE } from '../src/adpcm';
import { costOf, wavFile } from '../src/sample-edit';
import { monoOf, oneShot, readWav } from './bundle-common';

export const SECONDS = 1.6;
export const FADE = 0.4;

const src = process.argv[2];
if (!src) throw new Error('usage: npx vite-node scripts/bundle-guitar.ts <FreePats C4 as WAV>');
const { rate, channels } = readWav(readFileSync(src));
const mono = monoOf(channels);
const { pcm, onset } = oneShot(mono, rate, SECONDS, FADE);
const out = new URL('../public/samples/guitar-c4.wav', import.meta.url);
writeFileSync(out, wavFile(pcm, SAMPLE_RATE));
const c = costOf(pcm.length);
console.log(`${out.pathname}: ${pcm.length} frames, ${c.seconds.toFixed(2)} s, ${c.slots} slots, onset at ${onset} of ${mono.length} (${rate} Hz)`);
