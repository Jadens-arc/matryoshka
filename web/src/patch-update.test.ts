// SPDX-License-Identifier: GPL-3.0-only
// Catching up old patches (D-1665..D-1669): Update instrument swaps an older factory instrument for today's, carrying its
// values; Convert finds a patch that is a factory patch plus presets.
import { beforeEach, describe, expect, it } from 'vitest';
import { assemblyById, outsideCables, type AssemblyInst } from './assembly';
import { relocatedPatches } from './community-factory';
import { currentValues, setFactoryPresets, userPresets } from './device-presets';
import { setRows } from './fx-preset';
import { translate } from './instrument';
import { DEFS } from './modules';
import type { Patch } from './patch';
import { encodePatch } from './patchbin';
import { convertible, convertKeep, convertText, olderInstruments, updateAllSaved, updateInstrument, updateInstrumentsIn, updateLine } from './patch-update';
import { FM1_PRESETS } from './presets';
import { replacedPatches, restoreReplacedPatch, savedPatches, savePatch } from './saved';
import { rowOrder, structureOf } from './structure';

const mem = new Map<string, string>();
const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
beforeEach(() => {
  mem.clear();
  (globalThis as { localStorage?: unknown }).localStorage = storage;
  setFactoryPresets([]);
});

/** the archived Algo Four original (an older version of the factory Algo Four) */
const oldAlgo = (): Patch => relocatedPatches['Algo Four']();
const engine = (p: Patch, name: string): AssemblyInst => p.assemblies!.find((a) => a.name === name && !a.drawer)!;
/** card row `row` of `a` moved by a step */
function tweak(p: Patch, a: AssemblyInst, row = 0): void {
  const rows = rowOrder(p, a), values = currentValues(p, a), r = rows[row];
  const pd = DEFS[p.modules.find((x) => x.id === r.module)!.type].params.find((x) => x.name === r.param)!;
  const by = pd.step ?? (pd.max - pd.min) / 10;
  values[row] += values[row] + by <= pd.max ? by : -by;
  setRows(p, rows, values);
}

describe('Update instrument (Q14: "one click swaps in the current version, carries values by Q4")', () => {
  it('finds the older factory instrument, and none in a factory patch of today', () => {
    expect(olderInstruments(oldAlgo()).map((o) => o.name)).toEqual(['Algo Four']);
    expect(olderInstruments(FM1_PRESETS['Algo Four']())).toEqual([]);
    expect(updateInstrumentsIn(FM1_PRESETS['Algo Four']())).toBeNull();
  });
  it("swaps in today's structure on the same card, its cables and translated values kept", () => {
    const p = oldAlgo();
    const a = engine(p, 'Algo Four');
    tweak(p, a, 2);
    const [o] = olderInstruments(p);
    const want = translate(currentValues(p, a), o.from, o.to, o.instrument)!;
    const label = a.label, outside = outsideCables(p, a).length, at = { x: a.x, y: a.y };
    const u = updateInstrument(p, a.id)!;
    const n = assemblyById(p, a.id)!;
    expect(structureOf(p, n)).toBe(o.to);
    expect({ label: n.label, x: n.x, y: n.y, instrument: n.instrument }).toEqual({ label, ...at, instrument: o.instrument });
    expect(outsideCables(p, n)).toHaveLength(outside);
    expect(u.cables).toEqual([]);
    currentValues(p, n).forEach((v, i) => expect(v).toBeCloseTo(want.values[i], 6));
    expect(u.defaulted).toEqual([...new Set(want.defaulted.map((r) => r.label))]);
    expect(updateLine(u)).toMatch(/^Algo Four v\S+ → v\S+/);
    expect(() => encodePatch(p, true)).not.toThrow();
    expect(olderInstruments(p)).toEqual([]);
  });
  it('updateInstrumentsIn leaves its patch as it was', () => {
    const p = oldAlgo(), before = JSON.stringify(p);
    const r = updateInstrumentsIn(p)!;
    expect(r.updated).toHaveLength(1);
    expect(JSON.stringify(p)).toBe(before);
  });
  it('Update instruments in all patches: every saved patch with an older one, dates kept, one Undo', () => {
    savePatch({ ...oldAlgo(), name: 'Old pad' });
    savePatch({ ...FM1_PRESETS['Algo Four'](), name: 'New pad' });
    const dates = savedPatches().map((e) => [e.name, e.saved]);
    const r = updateAllSaved()!;
    expect(r.done.map((d) => d.name)).toEqual(['Old pad']);
    expect(savedPatches().map((e) => [e.name, e.saved])).toEqual(dates);
    expect(olderInstruments(savedPatches().find((e) => e.name === 'Old pad')!.patch)).toEqual([]);
    expect(updateAllSaved()).toBeNull();
    r.undo();
    expect(olderInstruments(savedPatches().find((e) => e.name === 'Old pad')!.patch)).toHaveLength(1);
  });
});

describe('Convert (Q19: "Can become <factory patch> + preset \'<name>\' · Convert")', () => {
  const tweaked = (): Patch => {
    const p = { ...FM1_PRESETS['Monolith D'](), name: 'My Mono' };
    tweak(p, engine(p, 'Monolith D'));
    return p;
  };
  it('a factory patch with other card values: that factory patch plus a new preset named after the patch', () => {
    const p = tweaked();
    const c = convertible(p)!;
    expect(c.factory).toBe('Monolith D');
    expect(c.presets.map((x) => [x.preset.name, x.fresh])).toEqual([['My Mono', true]]);
    expect(convertText(c)).toBe('Can become Monolith D + preset "My Mono"');
    expect(currentValues(c.base, engine(c.base, 'Monolith D'))).toEqual(currentValues(p, engine(p, 'Monolith D')));
    expect(convertible(p, 'Grit')!.presets[0].preset.name).toBe('Grit');
  });
  it('none for the factory patch itself, a tempo change, or a structural change', () => {
    expect(convertible(FM1_PRESETS['Monolith D']())).toBeNull();
    const tempo = tweaked();
    tempo.modules.find((m) => m.type === 'fm1')!.params.tempo += 7;
    expect(convertible(tempo)).toBeNull();
    const wired = tweaked();
    wired.cables.pop();
    expect(convertible(wired)).toBeNull();
  });
  it('convertKeep saves the preset and moves the saved patch to the Replaced history; Undo puts both back', () => {
    const p = tweaked();
    savePatch(p);
    const c = convertible(p)!;
    const k = convertKeep(c, 'My Mono');
    expect(userPresets().map((x) => [x.name, x.unsent])).toEqual([['My Mono', true]]);
    expect(savedPatches()).toEqual([]);
    expect(replacedPatches().map((r) => [r.entry.name, r.why])).toEqual([['My Mono', 'became the Monolith D with preset My Mono']]);
    expect(k.line).toBe('"My Mono" became the Monolith D with preset My Mono (saved preset My Mono); "My Mono" is in Library › Your patches › Replaced');
    k.undo();
    expect(userPresets()).toEqual([]);
    expect(savedPatches().map((e) => e.name)).toEqual(['My Mono']);
    expect(replacedPatches()).toEqual([]);
  });
  it('with revisions (Update palette): a patch from before a factory revision converts, saying what it takes', () => {
    const p = { ...FM1_PRESETS['Silver Box'](), name: 'Old box' };
    tweak(p, engine(p, 'Silver Box'));
    const logic = p.modules.find((m) => m.type === 'logic' && Math.abs(m.params.thresh - 0.79) < 1e-6)!;
    logic.params.thresh = 0.9;
    expect(convertible(p)).toBeNull();
    const c = convertible(p, 'Old box', undefined, { revisions: true })!;
    expect(c.factory).toBe('Silver Box');
    expect(c.takes).toEqual(["Silver Box's new accent threshold: from velocity 101"]);
    expect(convertible(tweaked())!.takes).toEqual([]);
  });
  it('a replaced patch restores, and one of its name saved since goes to the history in its turn', () => {
    const p = tweaked();
    savePatch(p);
    convertKeep(convertible(p)!, 'My Mono');
    savePatch({ ...FM1_PRESETS['Monolith D'](), name: 'My Mono' });
    expect(restoreReplacedPatch(0)?.name).toBe('My Mono');
    expect(replacedPatches().map((r) => r.why)).toEqual(['replaced by a restore']);
    expect(convertible(savedPatches()[0].patch)?.factory).toBe('Monolith D');
  });
});
