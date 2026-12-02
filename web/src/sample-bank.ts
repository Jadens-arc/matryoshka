// SPDX-License-Identifier: GPL-3.0-only
// The samples that come with the editor (docs/ledger/samples.md D-1608, D-1617): offered by Library > Samples' "Bundled
// sample". The acoustic guitar is a recording: C4 of FreePats' Spanish classical guitar (CC0), a one-shot made by
// scripts/bundle-guitar.ts, shipped as public/samples/guitar-c4.wav. The grand piano is a recording: one note of the Steinway Model B in the Versilian Community Sample Library
// (CC0), made into a one-shot by scripts/bundle-grand-piano.ts and shipped as public/samples/grand-piano-c4.wav. The
// trumpet is a recording too: one held B-flat 3 from VS Chamber Orchestra: Community Edition (CC0), made by
// scripts/bundle-trumpet.ts into a sample whose loop is crossfaded in its audio and whose release is the player's own
// breath-off, shipped as public/samples/trumpet-bb3.wav with its points in trumpet-bb3.json. The synthesized trumpet
// (additive synthesis, its loop rounded to whole cycles of every partial) stays as a lighter choice.
import { SAMPLE_RATE } from './adpcm';
import { readWav16, type SampleEdit } from './sample-edit';

export interface BundledSample {
  label: string;
  /** where it comes from and its license, shown when it is opened */
  source: string;
  /** it as an edit under sample number `num`: its audio at SAMPLE_RATE and its points */
  load(num: number): Promise<SampleEdit>;
}

const SOURCE = 'made by this editor by additive synthesis (web/src/sample-bank.ts), part of Matryoshka under GPL-3.0: no recording';
const VCSL = 'a Steinway Model B, close microphones, C4 without the pedal, from the Versilian Community Sample Library (github.com/sgossner/VCSL), CC0 1.0: public domain, no credit needed. A one-shot of 2.5 s (8 slots on the FM-1): trim it shorter to take fewer';
/** the grand piano's file, under the site's base (vite's public/) */
export const GRAND_PIANO_URL = 'samples/grand-piano-c4.wav';
const FREEPATS = 'a Spanish classical guitar (nylon strings), C4, recorded for FreePats by roberto@zenvoid.org (github.com/freepats/spanish-classical-guitar), CC0 1.0: public domain, no credit needed. A one-shot of 1.6 s (5 slots on the FM-1)';
/** the acoustic guitar's file (scripts/bundle-guitar.ts) */
export const GUITAR_URL = 'samples/guitar-c4.wav';
const VSCO = 'a trumpet holding B-flat 3, loud, from VS Chamber Orchestra: Community Edition (github.com/sgossner/VSCO-2-CE, recorded by Sam Gossner and Simon Dalzell), CC0 1.0: public domain, no credit needed. It loops while the key is held and breathes off when it is let go: 1.1 s, 4 slots on the FM-1';
/** the recorded trumpet's file and its points (scripts/bundle-trumpet.ts) */
export const TRUMPET_URL = 'samples/trumpet-bb3.wav';
export const TRUMPET_POINTS_URL = 'samples/trumpet-bb3.json';
/** what bundle-trumpet.ts writes beside the file */
export interface Points { root: number; start: number; loopStart: number; loopEnd: number; release: number; frames: number }

/** one partial: its frequency (Hz, before rounding), its level t seconds into the sound, and after the loop its level
 *  dt seconds past loop end, from `held`, its level through the loop */
interface Partial { hz: number; level(t: number): number; after(held: number, dt: number): number }

/** a sound in the stored format's terms: its audio and its points (frames) */
export interface Synth { pcm: Int16Array; loopStart: number; loopEnd: number; release: number }

/**
 * `partials` summed, `seconds` long, with a loop of `periods` cycles of f0 from `loopStart` seconds: each partial's
 * frequency rounded to whole cycles over the loop (left out above 0.45 of the rate), its level held through the loop.
 * Scaled to a peak of −1 dB full scale. The release point is loop end.
 */
export function synth(partials: Partial[], f0: number, periods: number, loopStart: number, seconds: number): Synth {
  const L = Math.round((periods * SAMPLE_RATE) / f0), ls = Math.round(loopStart * SAMPLE_RATE), le = ls + L;
  const frames = Math.round(seconds * SAMPLE_RATE), out = new Float64Array(frames);
  for (const p of partials) {
    const cycles = Math.round((p.hz * L) / SAMPLE_RATE);
    if (cycles < 1 || cycles / L > 0.45) continue;
    const w = (2 * Math.PI * cycles) / L, held = p.level(ls / SAMPLE_RATE);
    for (let i = 0; i < frames; i++) {
      const lvl = i < ls ? p.level(i / SAMPLE_RATE) : i < le ? held : p.after(held, (i - le) / SAMPLE_RATE);
      out[i] += lvl * Math.sin(w * i);
    }
  }
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  const g = peak ? (0.891 * 32767) / peak : 0;
  return { pcm: Int16Array.from(out, (v) => Math.round(v * g)), loopStart: ls, loopEnd: le, release: le };
}

const C4 = 261.6255653;

/** a brass note at C4: harmonics shaped by a formant near 1.2 kHz, coming in one after another (the higher, the later)
 *  over the first 0.12 s, a steady sustain to loop, and a fall of about 80 ms. 0.62 s, its loop 100 cycles: two slots */
export function trumpet(): Synth {
  const formant = (hz: number): number => Math.exp(-((Math.log2(hz / 1200) / 1.1) ** 2));
  const partials: Partial[] = [];
  for (let n = 1; n <= 30; n++) {
    const a = (0.25 + formant(n * C4)) / n ** 0.6, rise = 0.015 + 0.0035 * n;
    partials.push({ hz: n * C4, level: (t) => a * Math.min(1, t / rise) ** 2, after: (held, dt) => held * Math.exp(-dt / 0.03) });
  }
  return synth(partials, C4, 100, 0.12, 0.62);
}

const asEdit = (num: number, name: string, s: Synth): SampleEdit => ({
  num, name, pcm: s.pcm, from: 0, to: s.pcm.length, start: 0, loopStart: s.loopStart, loopEnd: s.loopEnd, release: s.release,
  root: 60, loop: true, releaseOn: true,
});

/** a one-shot's file as an edit (no loop, no release point: it plays to its end) at root C4 */
export function oneShotEdit(num: number, name: string, wav: Uint8Array): SampleEdit {
  const w = readWav16(wav);
  if (!w || w.rate !== SAMPLE_RATE) throw new Error(`the ${name.toLowerCase()} file is not 16-bit mono at the stored rate`);
  const n = w.pcm.length;
  return { num, name, pcm: w.pcm, from: 0, to: n, start: 0, loopStart: 0, loopEnd: n, release: n, root: 60, loop: false, releaseOn: false };
}
/** the grand piano's file as an edit */
export const grandEdit = (num: number, wav: Uint8Array): SampleEdit => oneShotEdit(num, 'GRAND PIANO C4', wav);
/** the acoustic guitar's file as an edit */
export const guitarEdit = (num: number, wav: Uint8Array): SampleEdit => oneShotEdit(num, 'GUITAR C4', wav);

/** a file under the site's base, its bytes */
async function fetchBytes(url: string, what: string): Promise<Uint8Array> {
  const r = await fetch(`${base()}${url}`);
  if (!r.ok) throw new Error(`the ${what} did not load (${r.status})`);
  return new Uint8Array(await r.arrayBuffer());
}

/** the recorded trumpet's file and points as an edit: it loops while held, and its release point is loop end */
export function trumpetEdit(num: number, wav: Uint8Array, p: Points): SampleEdit {
  const w = readWav16(wav);
  if (!w || w.rate !== SAMPLE_RATE || w.pcm.length !== p.frames) throw new Error('the trumpet’s file is not the one its points describe');
  const n = w.pcm.length;
  return { num, name: 'TRUMPET BB3', pcm: w.pcm, from: 0, to: n, start: p.start, loopStart: p.loopStart, loopEnd: p.loopEnd,
    release: p.release, root: p.root, loop: true, releaseOn: true };
}

/** the site's base for its files (vite's BASE_URL; '/' where there is none, as in the tests) */
const base = (): string => (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';

export const BUNDLED_SAMPLES: BundledSample[] = [
  {
    label: 'Grand piano C4 (Steinway B)', source: VCSL,
    load: async (num) => grandEdit(num, await fetchBytes(GRAND_PIANO_URL, 'grand piano')),
  },
  { label: 'Acoustic guitar C4 (nylon)', source: FREEPATS, load: async (num) => guitarEdit(num, await fetchBytes(GUITAR_URL, 'guitar')) },
  {
    label: 'Trumpet B♭3 (VSCO 2)', source: VSCO,
    load: async (num) => {
      const [w, p] = await Promise.all([fetch(`${base()}${TRUMPET_URL}`), fetch(`${base()}${TRUMPET_POINTS_URL}`)]);
      if (!w.ok || !p.ok) throw new Error(`the trumpet did not load (${w.ok ? p.status : w.status})`);
      return trumpetEdit(num, new Uint8Array(await w.arrayBuffer()), (await p.json()) as Points);
    },
  },
  { label: 'Trumpet C4 (synthesized)', source: SOURCE, load: async (num) => asEdit(num, 'TRUMPET C4', trumpet()) },
];

export const bundledEdit = (b: BundledSample, num: number): Promise<SampleEdit> => b.load(num);
