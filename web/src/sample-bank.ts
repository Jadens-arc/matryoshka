// SPDX-License-Identifier: GPL-3.0-only
// The samples that come with the editor (docs/ledger/samples.md D-1608, D-1617): offered by Library > Samples' "Bundled
// sample". They are this project's own: made here by additive synthesis when one is chosen (no recording ships), under
// the project's license. Each loops without a click: every partial's frequency is rounded to a whole number of cycles
// over the loop, and the levels hold still inside it, so the loop's last frame runs on into its first. The patch's
// envelope shapes a held note's level; the release point plays how the sound dies away.
import { SAMPLE_RATE } from './adpcm';
import type { SampleEdit } from './sample-edit';

export interface BundledSample {
  label: string;
  /** where it comes from and its license, shown when it is opened */
  source: string;
  /** it as an edit under sample number `num`: its audio at SAMPLE_RATE and its points */
  edit(num: number): SampleEdit;
}

const SOURCE = 'made by this editor by additive synthesis (web/src/sample-bank.ts), part of Matryoshka under GPL-3.0: no recording';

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

/** a struck string at C4: slightly stretched partials (inharmonicity 0.0004), the hammer's comb on their levels (struck
 *  at 0.13 of the string), each falling in two stages and faster the higher it is; past the loop the damper stops it in
 *  about a tenth of a second, the highest first. 1.28 s, its loop 100 cycles (0.38 s) from 0.45 s: four slots */
export function piano(): Synth {
  const partials: Partial[] = [];
  for (let n = 1; n <= 24; n++) {
    const a = (Math.abs(Math.sin(Math.PI * n * 0.13)) + 0.08) / n ** 1.1, fast = 0.12 / (1 + 0.35 * n), slow = 2.6 / (1 + 0.18 * n);
    const level = (t: number): number => a * (0.55 * Math.exp(-t / fast) + 0.45 * Math.exp(-t / slow)) * Math.min(1, t / 0.002);
    partials.push({ hz: n * C4 * Math.sqrt(1 + 0.0004 * n * n), level, after: (held, dt) => held * Math.exp(-dt / (0.12 / (1 + 0.1 * n))) });
  }
  return synth(partials, C4, 100, 0.45, 1.28);
}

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

export const BUNDLED_SAMPLES: BundledSample[] = [
  { label: 'Piano C4 (synthesized)', source: SOURCE, edit: (num) => asEdit(num, 'PIANO C4', piano()) },
  { label: 'Trumpet C4 (synthesized)', source: SOURCE, edit: (num) => asEdit(num, 'TRUMPET C4', trumpet()) },
];

export const bundledEdit = (b: BundledSample, num: number): SampleEdit => b.edit(num);
