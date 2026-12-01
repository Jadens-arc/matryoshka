// SPDX-License-Identifier: GPL-3.0-only
// Every row of every factory patch sounds (factory-rows.ts), at v1.32.0's level or better (factory-rows-1.32.json): with
// nothing armed, with each Steps track armed (the SEQ page arms the track it shows), and each track's patterns alone. The
// owner's 1.33.0 check found Scrounge playing only its kick once the SEQ page had armed VOICE 1, as it did on 1.32.0
// (D-1056 amended: rows 2 to 7 take their POKE from the Drum map that fired them).
import { describe, expect, it } from 'vitest';
import { Engine } from './engine';
import { FM1_PRESETS, factoryWithPatterns } from './presets';
import { keyPeaks, keyRows, patternPeaks, ROW_SR, type RowEngine } from './factory-rows';
import REF from './factory-rows-1.32.json';

/** a row heard at all: its peak at or above -46 dBFS (the quietest factory row, the 909 Kit's crash with DRUMS armed, peaks
 *  at about 0.015) */
const AUDIBLE = 0.005;
/** at 1.32's level or better: at most 1 dB under it */
const OR_BETTER = 10 ** (-1 / 20);
const make = (): RowEngine => new Engine(ROW_SR);
const ref = REF as { keys: Record<string, Record<string, Record<string, number>>>; patterns: Record<string, Record<string, Record<string, number>>> };
const bar = (was: number | undefined): number => Math.max(AUDIBLE, (was ?? 0) * OR_BETTER);

describe('every factory row sounds, at 1.32.0\'s level or better', () => {
  it.each(Object.keys(FM1_PRESETS))('%s: its keys, with nothing armed and with each track armed', (name) => {
    const p = FM1_PRESETS[name]();
    for (const { track, id, notes } of keyRows(p)) {
      const peaks = keyPeaks(make, p, id, notes);
      notes.forEach((n, k) => expect(peaks[k], `${track ?? 'nothing'} armed, key ${n}`).toBeGreaterThanOrEqual(bar(ref.keys[name]?.[track ?? '-']?.[n])));
    }
  }, 60000);

  // 300 s, not 60: a release candidate runs this under coverage (D-147), about 3× slower, and there the slowest case
  // (Scrounge's bank) took 169 s
  it.each(Object.keys(FM1_PRESETS))('%s: each track\'s patterns alone (the bank in full)', (name) => {
    for (const { track, pattern, peak } of patternPeaks(make, factoryWithPatterns(name)))
      expect(peak, `${track} pattern ${pattern}`).toBeGreaterThanOrEqual(bar(ref.patterns[name]?.[track]?.[pattern]));
  }, 300000);

  it('Scrounge with VOICE 1 armed plays every row as loud as with nothing armed (1.32.0: only the kick)', () => {
    const p = FM1_PRESETS.Scrounge();
    const [all, voice1] = keyRows(p);
    expect(voice1.track).toBe('VOICE 1');
    expect(voice1.notes).toEqual([53, 55, 57, 59, 60, 62, 64]);
    const armed = keyPeaks(make, p, voice1.id, voice1.notes), free = keyPeaks(make, p, null, voice1.notes);
    expect(all.notes).toEqual(voice1.notes);
    voice1.notes.forEach((n, k) => expect(armed[k], `key ${n}`).toBeCloseTo(free[k], 6));
    expect(voice1.notes.slice(1).map((n) => ref.keys.Scrounge['VOICE 1'][n])).toEqual([0, 0, 0, 0, 0, 0]);
  });
});
