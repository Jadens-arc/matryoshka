// SPDX-License-Identifier: GPL-3.0-only
// The factory version maps on released presets (#627, D-865, D-1652): a sample of every old version's factory presets,
// as the FM-1 shipped them (firmware/src/presets.h at the last release with that structure, Q16), translated to today's
// version, pinned on the rows that carry their sound. The renders that chose the levels and conversions (each preset
// within 1.5 dB and its brightness within 25 % of its original, or why not) are in the PR (build/mapfix/check.ts). Also
// the map ops the maps need: curves, one-value rows, and how lineage-lib composes them.
import { beforeEach, describe, expect, it } from 'vitest';
import { migrationsOf, type Lineage } from '../scripts/lineage-lib';
import './factory-presets';
import { currentVersion, translatePreset, type RowSpec } from './instrument';
import { migrateValues, type Migration } from './preset-migrate';
import { nameCopy } from './row-match';

const mem = new Map<string, string>();
beforeEach(() => {
  mem.clear();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  };
});

/** a released factory preset (engine, structure, name, its values in Q16 as presets.h has them) translated to today's
 * version: its values by today's row target, and what was dropped */
function today(engine: string, structure: string, name: string, q16: string): { at: (target: string) => number; how: string; dropped: string[]; carried: number } {
  const values = q16.split(' ').map((x) => Number(x) / 65536);
  const cur = currentVersion(`f:${engine}`)!;
  const t = translatePreset({ structure, name, values }, cur.structure, `f:${engine}`)!;
  const rows = cur.rows as RowSpec[];
  return {
    at: (target) => {
      const k = rows.findIndex((r) => r.target === target);
      if (k < 0) throw new Error(`${engine}: no row ${target} today`);
      return t.values[k];
    },
    how: t.how,
    dropped: t.dropped.map((d) => d.label),
    carried: 1 - t.dropped.length / values.length,
  };
}

describe('the 1.2 .. 1.4 factory versions carry to today by their maps (1.5.0 rebuilds)', () => {
  it('Io 4 v1.2 DARK: the filter, the one envelope on both, the width and wave on their switches, the level that plays it as loud', () => {
    const t = today('Io 4', '6573011a', 'DARK', '0 1310720 16384 47185920 131072 16384 65536 26214 196608 1311 39322 39322 36045 0 294912 0 32768 29491 39322 0 262144 0');
    expect(t.how).toBe('map');
    expect(t.dropped).toEqual(['ensemble depth', 'ensemble rate', 'voices']);
    expect(t.at('ladder#42.cutoff')).toBeCloseTo(720, 2);
    expect(t.at('ladder#42.cvamt')).toBe(2);
    expect([t.at('adsr#43.s'), t.at('adsr#46.s')].map((v) => +v.toFixed(3))).toEqual([0.55, 0.55]);
    expect(t.at('select#17.pos')).toBe(2);   // (pw 0.4: 40 %)
    expect(t.at('select#16.pos')).toBe(4);   // (square: PULSE)
    expect(t.at('select#27.pos')).toBe(4);   // (kybd on: 100 %)
    expect(t.at('select#51.pos')).toBe(2);   // (ensemble on)
    expect(t.at('vca#47.gain')).toBe(0.83);
  });

  it('Sallen 20 v1.2 PAD: the coarse tune on the 8\' scale, the waves, the envelopes, the mixer at 1.2 times', () => {
    const t = today('Sallen 20', '52587cb7', 'PAD', '26214 78643 0 32768 32768 131072 3932160 0 13107 0 98304 0 458752 0 0 196608 104857600 163840 29491 66 327680 65536 0 0 0 26214 26214 78643 45875 0');
    expect(t.how).toBe('map');
    expect(t.carried).toBeGreaterThanOrEqual(0.9);
    expect(t.dropped).toEqual(['drive', 'out']);
    expect([t.at('select#4.pos'), t.at('select#6.pos'), t.at('select#7.pos')]).toEqual([3, 2, 2]);
    expect(t.at('filter#16.cutoff')).toBeCloseTo(1600, 1);
    expect(t.at('scale#30.gain')).toBe(2.5);
    expect(t.at('adsr#22.a')).toBeCloseTo(0.4, 4);
    expect(t.at('mixer#14.l1')).toBeCloseTo(0.6, 3);
  });

  it('Vernon 100 v1.2 PLUCK: the filter, its mode on the notch, the decays on the DECAY knobs', () => {
    const t = today('Vernon 100', '00c036a8', 'PLUCK', '0 13107 29491 196608 131 22938 0 0 131 19661 0 0 131072 327680 72089600 144179 16384 22938 65536 0 0 0');
    expect(t.how).toBe('map');
    expect(t.dropped).toEqual(['s&h → filter', 'lfo → width', 'width', 'voices', 'kbd track']);
    expect(t.at('filter#45.cutoff')).toBeCloseTo(1100, 1);
    expect(t.at('select#46.pos')).toBe(4);
    expect(t.at('math#48.off')).toBeCloseTo(0.55, 3);
    expect(t.at('macro#11.value')).toBeCloseTo(Math.log(0.35 / 0.001) / Math.log(5000), 2);
    expect(t.at('wavetable#23.pos')).toBe(0.45);
  });

  it('Canvas v1.2 DARK: the modulation oscillator on + hi carried through the 1.11 frequency dial, the gate colour on LEVEL 1 PROC', () => {
    const t = today('Canvas', 'b708700b', 'DARK', '0 2621440 458752 0 0 2621 0 78643 144179 131072 6554 196608 197 39322 0 0');
    expect(t.how).toBe('map');
    expect(t.dropped).toEqual(['vactrol', 'folds', 'symmetry']);
    expect(t.at('macro#55.value')).toBeCloseTo(0.5667, 3);
    expect(t.at('osc#19.wave')).toBe(0);
    expect(t.at('shape#29.drive')).toBeCloseTo(2.2, 3);
  });

  it('Briefcase 3 v1.2 DARK: the cutoff at the envelope\'s middle, TONE on the output filters, the oscillator frequencies in octaves', () => {
    const t = today('Briefcase 3', '06ea3383', 'DARK', '9830 13107 1311 39322 91750 0 39322 19661 23592960 163840 36045 0 458752 393216 22938 19661 7864 0 16384 32768 45875 65536');
    expect(t.how).toBe('map');
    expect(t.at('ladder#14.cutoff')).toBeCloseTo(360 * 2 ** 1.25, 0);
    expect([t.at('macro#40.value'), t.at('macro#45.value')].map((v) => +v.toFixed(3))).toEqual([0.25, 0.25]);
    expect(t.at('mixer#21.l1')).toBe(0.65);
  });

  it('Silver Box v1.2 BRIGHT: the cutoff with the old accent\'s lift, the waveform on SAW, the tuning on its knob', () => {
    const t = today('Silver Box', 'e18a8dd2', 'BRIGHT', '163840 0 29491 37486592 170394 55706 16384 0 19661 0 104858 -786432 131072');
    expect(t.how).toBe('map');
    expect(t.at('ladder#11.cutoff')).toBeCloseTo(572 * 2 ** ((100 / 127) * 0.25 * 2.6), -1);
    expect(t.at('select#14.pos')).toBe(1);
    expect(t.at('macro#15.value')).toBeCloseTo(0.5, 3);
    expect(t.at('macro#10.value')).toBeCloseTo(0.85, 3);
  });

  it('Wanderer v1.2 BRIGHT: VCO 2 an octave and 4 cents up through the 1.11 pitch rows, the filter amounts on the MOD bus', () => {
    const t = today('Wanderer', '1486a89e', 'BRIGHT', '0 786432 262144 22938 196608 0 262 16384 0 129761280 157286 32768 65536 393216 29491 32768 131072 5767168 328 26214 19661 26214 0 0 0 131072');
    expect(t.how).toBe('map');
    expect(t.carried).toBeGreaterThanOrEqual(0.9);
    expect(t.at('math#22.off')).toBeCloseTo(1, 3);
    expect(t.at('select#19.v1')).toBeCloseTo(4 / 1200, 4);
    expect(t.at('scale#49.gain')).toBe(1.65);
  });

  it('Monolith D v1.2 PLUCK: the coarse tunes on the RANGE positions they play (no position off), contour 3 octaves as 3', () => {
    const t = today('Monolith D', '404a1620', 'PLUCK', '0 0 0 29491 131072 131 22938 16384 0 0 66 131 19661 13107 0 0 0 393216 26214 131072 45875200 196608 91750 19661 65536 39322 0 0 -786432 -262144 19661 196608');
    expect(t.how).toBe('map');
    expect(t.carried).toBeGreaterThanOrEqual(0.9);
    // (coarse 0, 0, -12: 8', 8', 16'; the -4 cents left on oscillator 3's fine)
    expect([t.at('select#6.pos'), t.at('select#7.pos'), t.at('select#8.pos')]).toEqual([4, 4, 3]);
    expect([t.at('osc#13.coarse'), t.at('osc#14.coarse'), t.at('osc#14.fine')]).toEqual([0, 0, -4]);
    expect(t.at('scale#27.gain')).toBe(3);
    expect(t.at('ladder#28.cutoff')).toBeCloseTo(700, 1);
  });
});

describe('the fixed hand maps', () => {
  it('909 Kit v1.14 DUB PRESSURE: the kick decay Macro as the kick\'s decay time, the mix levels on the voices\' levels', () => {
    const t = today('909 kit', '141e7773', 'DUB PRESSURE', '65536 104858 0 65536 163840 20316 19005 13763 4529 19661 39322 52671 52429 39322 -1703936 18350 1638 26214 19661 144179200 229376000 2418 2235 9175 52429 944 1291 42598 -458752');
    expect(t.how).toBe('map');
    expect(t.at('env#38.r3')).toBeCloseTo(0.0341 * 10000 ** (0.3 * 0.65), 2);   // (0.21 s, today's factory DUB PRESSURE's)
    expect(t.at('vca#44.gain')).toBeCloseTo(0.9 * (0.31 / 0.24) ** 0.64, 2);
    expect(t.at('env#94.r3')).toBeCloseTo(0.3, 3);
    expect(t.dropped).not.toContain('kick');
  });

  it('Hera 4 v1.2 GLASS PAD: its 15 % pulse on the PWM slider (mode MAN), the HPF on 3, chorus II, the decays on the long range, the level the Ladder\'s resonance took', () => {
    const t = today('Hera 4', '7ec3be68', 'GLASS PAD', '0 9830 3277 0 94372 0 0 9830 196608 39322 58982 45875 32768 262144000 52429 22938 65536 26214400 393216 131072 131072 196608 52429 0');
    expect(t.how).toBe('map');
    expect(t.at('select#48.pos')).toBe(2);
    expect(t.at('macro#45.value')).toBeCloseTo(0.35 / 0.44, 2);
    expect(t.at('select#53.pos')).toBe(4);
    expect(t.at('select#55.pos+select#56.pos')).toBe(3);
    expect(t.at('adsr#10.d')).toBeCloseTo(2 / 2.4, 3);
    expect(t.at('vca#11.gain')).toBeCloseTo(1.44 * 0.62, 2);
  });

  it('Algo Four v1.2 E PIANO: the volume at 0.56 of stack 1→2 mix (not copied: 5 dB louder), velocity off as before 1.31', () => {
    const t = today('Algo Four', '666a5214', 'E PIANO', '131 104858 32768 3277 0 0 0 72090 41288 26214 2949120 0 4587520 0 196608 786432 262144 32768 29491 36045 5243 131 45875 22938 0 45875 13107 131 117965 29491 0 58982 22938 0 0 98304 66 4588 6554 0 0');
    expect(t.how).toBe('map');
    expect(t.at('mixer#25.l1')).toBeCloseTo(0.63 * 0.56, 3);
    expect(t.at('scale#29.gain')).toBe(0);
  });

  it('Oracle V v1.9 POLY-MOD BELL: nothing dropped; pmod B→A times osc B\'s level (0 here, as it played), the LFO rate in Hz, the volume 1.4 times', () => {
    const t = today('Oracle V', '7a7a26f6', 'POLY-MOD BELL', '66 0 0 0 1245184 262144 0 0 327680 65536 0 196608 0 0 0 66 78643 78643 0 0 0 131 98304 98304 0 0 45875 196608 32768 0 62915 262144000 65536 6554 65536');
    expect(t.how).toBe('map');
    expect(t.dropped).toEqual([]);
    expect(t.at('scale#30.gain')).toBe(0);
    expect(t.at('vca#14.gain')).toBeCloseTo(0.96 * 1.4, 3);
    expect(t.at('const#60.value')).toBeCloseTo((8 * Math.log(5 / 0.022)) / Math.log(500 / 0.022) - 4, 2);
  });
});

describe('map ops (preset-migrate.ts) and their composition (lineage-lib.ts)', () => {
  const m = (rows: Migration['rows']): Migration => ({ engine: 'x', to: 'x', n: 3, rows });
  it('a curve is straight between its points and held at its ends, times `by`, plus `plus`; a table of no rows is one value', () => {
    const curve = { x: 0, at: [0, 1, 3], v: [0, 10, 20] };
    expect(migrateValues(m([curve, { ...curve, x: 1 }, { ...curve, x: 2 }]), [-1, 0.5, 9], [0, 0, 0])).toEqual([0, 5, 20]);
    expect(migrateValues(m([{ ...curve, x: 2 }]), [0, 0, 9], [0])).toEqual([20]);
    expect(migrateValues(m([{ ...curve, by: 1, plus: 2 }]), [0.5, 3, 1], [0])).toEqual([16]);
    expect(migrateValues(m([{ rows: [], lo: [], n: [], v: [0.83] }]), [1, 2, 3], [0])).toEqual([0.83]);
  });

  it('composes a later keyed line whose key the first step set to one value, a line over a curve, a copy of a value', () => {
    const rows = (...t: string[]): [string, string, number][] => t.map((x, i) => [x, x, i]);
    const lineage: Lineage = { about: '', engines: { x: [
      { structure: '00000001', rows: rows('osc#1.coarse', 'osc#1.fine') },
      { structure: '00000002', rows: rows('osc#2.coarse', 'select#3.pos', 'macro#4.value', 'vca#5.gain') },
      { structure: '00000003', rows: rows('macro#6.value', 'macro#7.value', 'vca#5.gain') },
    ] } };
    const { migrations, problems } = migrationsOf(lineage, [
      { engine: 'x', from: '00000001', to: '00000002', why: '', rows: {
        'osc#2.coarse': { from: 'osc#1.coarse' }, 'select#3.pos': { value: 2 },
        'macro#4.value': { curve: 'osc#1.fine', at: [-100, 100], v: [0, 1] }, 'vca#5.gain': { value: 0.5 },
      } },
      { engine: 'x', from: '00000002', to: '00000003', why: '', rows: {
        'macro#6.value': { line: 'osc#2.coarse', key: 'select#3.pos', lo: 1, mul: [1, 0.5], add: [0, 0.25], min: -4, max: 4 },
        'macro#7.value': { line: 'macro#4.value', mul: [2], add: [0], min: 0, max: 2 },
      } },
    ]);
    expect(problems).toEqual([]);
    // coarse 1 through position 2's line: 0.75; fine 0 (curve 0.5) doubled: 1; the level as the first step set it
    expect(migrateValues(migrations['00000001'], [1, 0], [0, 0, 0]).map((v) => +v.toFixed(3))).toEqual([0.75, 1, 0.5]);
  });

  it('name matching (nameCopy, D-1652): a stepped row only onto the same parameter and choices; no unipolar amount onto a bipolar one of another parameter', () => {
    const row = (param: string, min: number, max: number, stepped = false) => ({ param, min, max, stepped });
    expect(nameCopy(row('osc.coarse', -48, 48, true), row('select.pos', 1, 8, true))).toBe('default');
    expect(nameCopy(row('osc.wave', 0, 5, true), row('osc.wave', 0, 5, true))).toBe('copy');
    expect(nameCopy(row('osc.wave', 0, 5, true), row('osc.wave', 0, 3, true))).toBe('default');
    expect(nameCopy(row('ladder.cvamt', 0, 4), row('scale.gain', -4, 4))).toBe('default');
    expect(nameCopy(row('ladder.cutoff', 20, 16000), row('filter.cutoff', 20, 12000))).toBe('rescale');
    expect(nameCopy(row('vca.gain', 0, 2), row('mixer.l1', 0, 2))).toBe('copy');
  });
});
