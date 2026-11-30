// SPDX-License-Identifier: GPL-3.0-only
import { beforeEach, describe, expect, it } from 'vitest';
import { FACTORY } from './assemblies';
import { insertAssembly, promote, toDef, type AssemblyDef } from './assembly';
import { addUserPreset, applyPreset, currentValues, deletePreset, exportPresets, factoryShadowed, importPresets, markSent, matchesPreset, presetsOf, renamePreset, REPLACED_MAX, replacedPresets, restoreFactory, restoreReplaced, setFactoryPresets, stepPreset, storePreset, storePresetOf, userPresets } from './device-presets';
import { DEFS } from './modules';
import { connect, newPatch, validatePatch } from './patch';
import { defStructure, rowOrder, structureOf } from './structure';
import { buildSelectedFactoryBank } from './factory-bank';
import type { Preset } from './device-presets';

const mem = new Map<string, string>();
beforeEach(() => {
  mem.clear();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  };
  setFactoryPresets([]);
});

const named = (name: string): AssemblyDef => FACTORY.find((d) => d.name === name)!;

describe('structure (#192)', () => {
  it('is the same for every copy, whatever its label, position or values, and the same as its definition', () => {
    for (const def of FACTORY) {
      const p = newPatch(DEFS);
      const a = insertAssembly(p, DEFS, def, 0, 0);
      const b = insertAssembly(p, DEFS, def, 900, 400);
      b.label = 'another name';
      const m = p.modules.find((x) => x.id === b.params[0]?.module);
      if (m && b.params[0]) m.params[b.params[0].param] = (m.params[b.params[0].param] ?? 0) + 0.01;
      expect(structureOf(p, a), def.name).toBe(structureOf(p, b));
      expect(structureOf(p, a), def.name).toBe(defStructure(def));
    }
  });

  it('tells different assemblies apart, and changes with a card row or a cable', () => {
    const all = new Set(FACTORY.map(defStructure));
    expect(all.size).toBeGreaterThan(FACTORY.length * 0.9); // (some tiny factory parts may share one)
    const p = newPatch(DEFS);
    const a = insertAssembly(p, DEFS, named('Oracle V'), 0, 0);
    const before = structureOf(p, a);
    const row = a.params[0];
    a.params.push(a.params.shift()!); // row order is not structure
    expect(structureOf(p, a)).toBe(before);
    a.params.unshift(a.params.pop()!);
    const m = p.modules.find((x) => x.id === row.module)!;
    const spare = Object.keys(m.params).find((k) => !a.params.some((r) => r.module === m.id && r.param === k));
    if (spare) {
      promote(a, m.id, spare);
      expect(structureOf(p, a)).not.toBe(before);
    }
    const p2 = newPatch(DEFS);
    const c = insertAssembly(p2, DEFS, named('Oracle V'), 0, 0);
    const [x, y] = c.modules;
    connect(p2, DEFS, { module: x, port: DEFS[p2.modules.find((q) => q.id === x)!.type].outputs[0]?.name ?? 'out' }, { module: y, port: DEFS[p2.modules.find((q) => q.id === y)!.type].inputs[0]?.name ?? 'in' });
    expect(structureOf(p2, c) === before).toBe(toDef(p2, c).cables.length === named('Oracle V').cables.length);
  });
});

describe('presets (#192)', () => {
  it('loads wider presets within this card cap without changing their stored values or match identity', () => {
    const p = buildSelectedFactoryBank().find(entry => entry.name === 'Cassia 1')!.patch;
    const a = p.assemblies!.find(a => a.params.some(r => r.param === 'voices'))!;
    const rows = rowOrder(p, a), at = rows.findIndex(r => r.param === 'voices');
    const allocator = p.modules.find(m => m.id === rows[at].module)!;
    const stored: Preset = { name: 'Wide', structure: structureOf(p, a), values: currentValues(p, a), factory: true };
    stored.values[at] = 7;
    setFactoryPresets([stored]);
    expect(applyPreset(p, a, stored)).toBe(true);
    expect(allocator.params.voices).toBe(5);
    expect(presetsOf(p, a)[0].values[at]).toBe(5);
    expect(matchesPreset(p, a)).toBe(true);
    expect(stored.values[at]).toBe(7);
    a.params.find(r => r.module === allocator.id && r.param === 'voices')!.top = 7;
    expect(applyPreset(p, a, stored)).toBe(true);
    expect(allocator.params.voices).toBe(7);
    expect(matchesPreset(p, a)).toBe(true);
  });
  it('store on one copy, load on another (one structure), and the patch remembers the name', () => {
    const p = newPatch(DEFS);
    const a = insertAssembly(p, DEFS, named('Hera 4'), 0, 0);
    const b = insertAssembly(p, DEFS, named('Hera 4'), 900, 0);
    const r = a.params.find((x) => DEFS[p.modules.find((m) => m.id === x.module)!.type].params.find((d) => d.name === x.param)?.max)!;
    const m = p.modules.find((x) => x.id === r.module)!;
    const pd = DEFS[m.type].params.find((d) => d.name === r.param)!;
    m.params[r.param] = pd.max;
    expect(storePreset(p, a, 'Bright')).toBe('Bright');
    expect(a.preset).toBe('Bright');
    expect(presetsOf(p, b).map((x) => x.name)).toEqual(['Bright']);
    expect(matchesPreset(p, b)).toBe(false);
    expect(applyPreset(p, b, presetsOf(p, b)[0])).toBe(true);
    expect(currentValues(p, b)).toEqual(currentValues(p, a));
    expect(b.preset).toBe('Bright');
    expect(matchesPreset(p, b)).toBe(true);
    // the remembered name survives a save and load
    const back = validatePatch(JSON.parse(JSON.stringify(p)), DEFS);
    expect(back.assemblies!.find((x) => x.id === b.id)!.preset).toBe('Bright');
    // an edit: the name stays, the match goes
    const mb = p.modules.find((x) => x.id === b.params[0].module)!;
    mb.params[b.params[0].param] = (mb.params[b.params[0].param] ?? 0) === 0 ? 0.5 : 0;
    expect(matchesPreset(p, b)).toBe(false);
  });

  it('does not load into another structure', () => {
    const p = newPatch(DEFS);
    const a = insertAssembly(p, DEFS, named('Hera 4'), 0, 0);
    const o = insertAssembly(p, DEFS, named('Oracle V'), 900, 0);
    storePreset(p, a, 'x');
    expect(presetsOf(p, o)).toEqual([]);
    expect(applyPreset(p, o, userPresets()[0])).toBe(false);
  });

  it('overwrite, rename, delete, step; a name in use is replaced, never numbered, and a factory one\'s takes its place (D-1229)', () => {
    const p = newPatch(DEFS);
    const a = insertAssembly(p, DEFS, named('Hera 4'), 0, 0);
    const s = structureOf(p, a);
    setFactoryPresets([{ structure: s, name: 'Init', values: currentValues(p, a) }]);
    expect(storePreset(p, a, 'Init')).toBe('Init');
    expect(presetsOf(p, a).map((x) => [x.name, !!x.factory])).toEqual([['Init', false]]);   // (in the factory one's place)
    storePreset(p, a, 'Pad');
    expect(storePresetOf(p, a, 'pad').replaced.map((x) => x.name)).toEqual(['Pad']);   // overwrite, in any case: still one
    expect(presetsOf(p, a).map((x) => x.name)).toEqual(['Init', 'pad']);
    expect(renamePreset(s, 'pad', 'Init')).toBe(false); // taken
    expect(renamePreset(s, 'pad', 'Strings')).toBe(true);
    expect(deletePreset(s, 'Init')).toBe(true);           // the user's Init: the factory one is listed again
    expect(presetsOf(p, a).map((x) => [x.name, !!x.factory])).toEqual([['Init', true], ['Strings', false]]);
    expect(deletePreset(s, 'Init')).toBe(false);
    a.preset = 'Init';
    expect(stepPreset(p, a, 1)!.name).toBe('Strings');
    expect(stepPreset(p, a, -1)!.name).toBe('Strings');
    a.preset = undefined;                                         // none remembered, its values Init's: on Init (#432)
    expect(stepPreset(p, a, 1)!.name).toBe('Strings');
    expect(stepPreset(p, a, -1)!.name).toBe('Strings');
  });

  it('an assembly that remembers no preset stands on the first one whose values it has (#432), else before the first', () => {
    const p = newPatch(DEFS);
    const a = insertAssembly(p, DEFS, named('Hera 4'), 0, 0);
    const s = structureOf(p, a);
    const init = currentValues(p, a);
    const other = init.map((x, i) => (i === 0 ? x + 1 : x));
    const third = init.map((x, i) => (i === 0 ? x + 2 : x));
    setFactoryPresets([{ structure: s, name: 'Init', values: init }, { structure: s, name: 'Bright', values: other }, { structure: s, name: 'Dark', values: other }]);
    expect(stepPreset(p, a, 1)!.name).toBe('Bright');             // on Init: the next is the first after it
    expect(stepPreset(p, a, -1)!.name).toBe('Dark');              // and the previous the last
    setFactoryPresets([{ structure: s, name: 'Init', values: other }, { structure: s, name: 'Bright', values: init }, { structure: s, name: 'Dark', values: init }]);
    expect(stepPreset(p, a, 1)!.name).toBe('Dark');               // Bright's values (Dark's too): the first of them
    setFactoryPresets([{ structure: s, name: 'Init', values: other }, { structure: s, name: 'Bright', values: third }]);
    expect(stepPreset(p, a, 1)!.name).toBe('Init');               // none matches: right is the first, left the last
    expect(stepPreset(p, a, -1)!.name).toBe('Bright');
  });

  it('keeps the last REPLACED_MAX presets saves replaced, newest first, in localStorage, and restores one (D-1230)', () => {
    const p = newPatch(DEFS);
    const a = insertAssembly(p, DEFS, named('Hera 4'), 0, 0);
    const row = rowOrder(p, a)[0];
    const m = p.modules.find((x) => x.id === row.module)!;
    const base = m.params[row.param];
    const stored: number[][] = [];
    for (let k = 0; k <= REPLACED_MAX + 1; k++) {
      m.params[row.param] = base + k * 0.001;
      storePreset(p, a, 'Pad');
      stored.push(currentValues(p, a));
    }
    storePreset(p, a, 'Pad');                                     // the same values again: nothing replaced
    const kept = replacedPresets();
    expect(kept).toHaveLength(REPLACED_MAX);
    expect(kept[0].preset.values).toEqual(stored[REPLACED_MAX]);
    expect(kept.every((r) => r.browser && r.preset.name === 'Pad')).toBe(true);
    expect(JSON.parse(mem.get('matryoshka.presets.replaced')!)).toHaveLength(REPLACED_MAX);   // (a reload reads it back)
    const back = restoreReplaced(2)!;
    expect(back.values).toEqual(stored[REPLACED_MAX - 2]);
    expect(userPresets().find((x) => x.name === 'Pad')!.values).toEqual(back.values);
    expect(replacedPresets()[0].preset.values).toEqual(stored[REPLACED_MAX + 1]);   // the one it replaced
    expect(replacedPresets()).toHaveLength(REPLACED_MAX);
    expect(restoreReplaced(99)).toBeNull();
  });

  it('a user preset in a factory one\'s place: Restore factory takes it out (onto the replaced list) (D-1229)', () => {
    const p = newPatch(DEFS);
    const a = insertAssembly(p, DEFS, named('Hera 4'), 0, 0);
    const s = structureOf(p, a);
    const other = currentValues(p, a).map((x, i) => (i === 0 ? x + 1 : x));
    setFactoryPresets([{ structure: s, name: 'Init', values: other }, { structure: s, name: 'Bright', values: other }]);
    a.preset = 'Bright';
    const { put, factory } = storePresetOf(p, a, 'Bright');
    expect(factory?.name).toBe('Bright');
    expect(factoryShadowed(put)?.factory).toBe(true);
    expect(matchesPreset(p, a)).toBe(true);
    expect(restoreFactory(put)?.name).toBe('Bright');
    expect(presetsOf(p, a).map((x) => [x.name, !!x.factory])).toEqual([['Init', true], ['Bright', true]]);
    expect(replacedPresets()[0].preset.name).toBe('Bright');
    expect(restoreFactory({ ...put, name: 'Nothing' })).toBeNull();
  });

  it('a preset saved is marked unsent until it reaches the FM-1; a file never carries the mark (D-1231)', () => {
    const p = newPatch(DEFS);
    const a = insertAssembly(p, DEFS, named('Hera 4'), 0, 0);
    storePreset(p, a, 'Pad');
    expect(userPresets()[0].unsent).toBe(true);
    expect(exportPresets().presets[0].unsent).toBeUndefined();
    markSent(structureOf(p, a), 'PAD');
    expect(userPresets()[0].unsent).toBeUndefined();
  });

  it('names are one name in any case: the FM-1\'s capitals meet the editor\'s spelling', () => {
    const p = newPatch(DEFS);
    const a = insertAssembly(p, DEFS, named('Hera 4'), 0, 0);
    const s = structureOf(p, a);
    setFactoryPresets([{ structure: s, name: 'Init', values: currentValues(p, a) }]);
    expect(addUserPreset(s, 'INIT 2', currentValues(p, a))).toBe('Init 2');        // a new one from the FM-1: the editor's style
    storePreset(p, a, 'Bright 2');
    const v = currentValues(p, a).map((x, i) => (i === 0 ? x + 1 : x));
    expect(addUserPreset(s, 'BRIGHT 2', v)).toBe('Bright 2');                       // over the one you have, its spelling kept
    expect(presetsOf(p, a).map((x) => x.name)).toEqual(['Init', 'Bright 2', 'Init 2']);
    expect(addUserPreset(s, '', v)).toBe(false);                                    // no name
    a.preset = 'BRIGHT 2';                                                          // as a patch from the FM-1 remembers it
    expect(stepPreset(p, a, 1)!.name).toBe('Init 2');
    expect(storePreset(p, a, 'bright 2')).toBe('bright 2');
    expect(presetsOf(p, a).filter((x) => x.name.toLowerCase() === 'bright 2')).toHaveLength(1);
  });

  it('export and import the library', () => {
    const p = newPatch(DEFS);
    const a = insertAssembly(p, DEFS, named('Hera 4'), 0, 0);
    storePreset(p, a, 'One');
    const file = JSON.parse(JSON.stringify(exportPresets()));
    mem.clear();
    expect(importPresets({ format: 'something else' })).toBeNull();
    expect(importPresets(file)).toBe(1);
    expect(presetsOf(p, a).map((x) => x.name)).toEqual(['One']);
  });
});
