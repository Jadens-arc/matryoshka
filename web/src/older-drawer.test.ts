// SPDX-License-Identifier: GPL-3.0-only
// The 1.34.1 translation of FX drawer records keyed to an older drawer (older-drawer.ts; build/design/v1341/translation.md):
// every factory drawer's older forms, checked against the editor's own browser path (fx-preset.ts withChainCopies,
// withFactoryDuck, instrument.ts translatePreset) where that path knows the drawer, and the owner's real records
// (build/owner-fm1-2026-12-03, read-only): "HERA 6 2" translated equals its v2 twin the 1.34.0 editor wrote. With
// V1341_VECTORS=<path> it writes the vectors the firmware's host test checks ([{from, to, name, values_in, values_out}],
// keys as 8 hex digits, values in Q16 as the FM-1 stores them).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import './factory-presets';
import { factoryOlderDrawers } from './fm1-older-presets';
import { withChainCopies, withFactoryDuck } from './fx-preset';
import { drawerPresetValues } from './fx-preset-format';
import { identityOf, translatePreset } from './instrument';
import { drawerRecordFor, drawerRecordUpdate, olderDrawers } from './older-drawer';
import { q16 } from './preset-fit';

const OWNER = '/Users/mg/projects/music/fm1/modular-1/build/owner-fm1-2026-12-03';
const toQ16 = (xs: readonly number[]): number[] => xs.map(q16);
const fromQ16 = (xs: readonly number[]): number[] => xs.map((v) => v / 65536);

/** a record of drawer `d`'s older form `f` with every value distinct where the layout allows: each effect's on/off
 *  alternating, its rows 0.1, 0.2, … (the instrument's rows likewise), its footer */
function recordOf(base: string, effects: { structure: string; rows: number }[], own: number): number[] {
  let k = 0;
  return drawerPresetValues(base, Array.from({ length: own }, () => ++k / 64), effects.map((e, i) => ({ on: i % 2 === 0, values: Array.from({ length: e.rows }, () => ++k / 64) })));
}

describe('older-drawer: the 1.34.1 translation', () => {
  const index = factoryOlderDrawers();
  const vectors: { from: string; to: string; name: string; values_in: number[]; values_out: number[] }[] = [];

  it('knows the older forms of every factory drawer with a Drive or DUCK, and none of a drawer without', () => {
    expect(index.size).toBeGreaterThan(20);
    // (Hera 6: 1.33's 5966904f → today's a83a1500, the report's key)
    expect(index.get('5966904f')?.key).toBe('a83a1500');
    for (const k of ['4634bc18', '0779aaf4', '3c714c64', '8f10a701']) expect(index.has(k), k).toBe(true);
    // (Canvas, no Drive: only its drawer from before DUCK is older, so its 1.33 records still fit)
    expect([...index.values()].filter((d) => d.key === 'ad46b35b').length).toBe(1);
  });

  it('translates each older form as the editor does in the browser, the dc row 0 and DUCK appended off', () => {
    for (const [from, d] of index) {
      const form = olderDrawers(d.base, d.effects).find((f) => f.key === from)!;
      const own = 7;
      const values = recordOf(d.base, form.effects, own);
      const out = drawerRecordUpdate(from, values, d.base, d.effects);
      expect(out, from).not.toBeNull();
      expect(out!.length).toBe(own + d.effects.reduce((k, e) => k + 1 + e.rows, 0) + 4);
      vectors.push({ from, to: d.key, name: `${from}→${d.key}`, values_in: toQ16(values), values_out: toQ16(out!) });
      // (the browser's path, where its factory chains know the drawer: the same values)
      const chained = withChainCopies({ structure: from, name: 'x', values });
      if (!chained.fx) continue;
      const t = translatePreset(withFactoryDuck(chained), d.base, identityOf(d.base));
      if (t?.preset.structure !== d.key) continue;
      expect(toQ16(out!), from).toEqual(toQ16(t.preset.values));
    }
  });

  it("translates the owner's 1.33 records: HERA 6 2 comes out as its v2 twin, value for value", () => {
    if (!existsSync(`${OWNER}/manifest.json`)) return;
    const man = JSON.parse(readFileSync(`${OWNER}/manifest.json`, 'utf8')) as { presets: { structure: number; name: string; values: number[] }[] };
    const v2 = JSON.parse(readFileSync(`${OWNER}/presets-v2.json`, 'utf8')) as { records: { structureHex: string; name: string; words: number[] }[] };
    const hex = (n: number): string => (n >>> 0).toString(16).padStart(8, '0');
    const old = man.presets.filter((p) => p.values.length && index.has(hex(p.structure)));
    expect(old.map((p) => p.name).sort()).toEqual(expect.arrayContaining(['ALGO FOUR 2', 'ALGO FOUR 3', 'EXPANDER S 2', 'HERA 6 2', 'HERA 6 3', 'IO 4 2', 'Oracle V G', 'TREMOR']));
    for (const p of old) {
      const d = index.get(hex(p.structure))!;
      const t = drawerRecordFor({ structure: hex(p.structure), name: p.name, values: fromQ16(p.values) }, d);
      expect(t, p.name).not.toBeNull();
      vectors.push({ from: hex(p.structure), to: d.key, name: p.name, values_in: p.values, values_out: toQ16(t!.values) });
    }
    const hera = old.find((p) => p.name === 'HERA 6 2')!, twin = v2.records.find((r) => r.name === 'HERA 6 2')!;
    const t = drawerRecordFor({ structure: hex(hera.structure), name: hera.name, values: fromQ16(hera.values) }, index.get(hex(hera.structure))!)!;
    expect(toQ16(t.values)).toEqual(twin.words.slice(1, 1 + (twin.words[0] & 0x3ff)));
    if (process.env.V1341_VECTORS) writeFileSync(process.env.V1341_VECTORS, `${JSON.stringify(vectors, null, 1)}\n`);
  });
});
