// SPDX-License-Identifier: GPL-3.0-only
// Saving a preset reaches a linked FM-1 too, and Undo puts both copies back (owner 2026-11-30, D-1229, D-1230, D-1231,
// D-1235)
import { beforeEach, describe, expect, it } from 'vitest';
import { FACTORY } from './assemblies';
import { insertAssembly } from './assembly';
import { currentValues, replacedPresets, setFactoryPresets, storePresetOf, userPresets, type Preset } from './device-presets';
import { DEFS } from './modules';
import { newPatch } from './patch';
import { devicePresetName } from './protocol';
import { presetsSaved, restoreFromHistory, sendToFm1, type PresetLink } from './preset-sync';
import { structureOf } from './structure';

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

/** an FM-1 preset store: name (as the FM-1 keeps it) → values, one structure each */
function fakeFm1(over = false): PresetLink & { store: Map<string, { structure: string; values: number[] }>; puts: string[] } {
  const store = new Map<string, { structure: string; values: number[] }>();
  const puts: string[] = [];
  const key = (name: string): string => devicePresetName(name).toUpperCase();
  return {
    store,
    puts,
    connected: true,
    hasPresets: true,
    presetsOverFactory: over,
    presetFits: () => true,
    listPresets: async () => [...store].map(([name, e], index) => ({ index, count: store.size, structure: e.structure, name, n: e.values.length })),
    getPreset: async (structure, name) => {
      const e = store.get(key(name));
      return e && e.structure === structure ? [...e.values] : null;
    },
    putPreset: async (structure, name, values) => {
      puts.push(name);
      store.set(key(name), { structure, values: [...values] });
    },
    deletePreset: async (_structure, name) => void store.delete(key(name)),
  };
}

function hera() {
  const p = newPatch(DEFS);
  const a = insertAssembly(p, DEFS, FACTORY.find((d) => d.name === 'Hera 4')!, 0, 0);
  return { p, a, s: structureOf(p, a) };
}

const nudged = (v: number[], k: number): number[] => v.map((x, i) => (i === 0 ? x + k * 0.01 : x));

describe('presetsSaved', () => {
  it('a save over Pad replaces it in this browser and on the FM-1; Undo puts both copies back', async () => {
    const { p, a, s } = hera();
    const d = fakeFm1();
    const first = storePresetOf(p, a, 'Pad');
    const before = [...first.put.values];
    d.store.set('PAD', { structure: s, values: nudged(before, 3) });           // the FM-1's own Pad, other values
    const fm1Before = [...d.store.get('PAD')!.values];
    const since = Date.now();
    const m = p.modules.find((x) => x.id === a.params[0].module)!;
    m.params[a.params[0].param] += 0.02;
    const saved = storePresetOf(p, a, 'Pad');
    const change = await presetsSaved([{ ...saved, loaded: 'Pad' }], d, since);
    expect(change.line).toMatch(/^Saved over preset Pad; on the FM-1 too \(replaced its Pad\)/);
    expect(d.store.get('PAD')!.values).toEqual(currentValues(p, a));
    expect(userPresets().find((x) => x.name === 'Pad')!.unsent).toBeUndefined();
    expect(replacedPresets()[0]).toMatchObject({ browser: true, fm1: fm1Before });

    expect(await change.undo()).toBe('Pad back as before, on the FM-1 too');
    expect(userPresets().find((x) => x.name === 'Pad')!.values).toEqual(before);
    expect(d.store.get('PAD')!.values).toEqual(fm1Before);
    expect(replacedPresets()).toHaveLength(0);
  });

  it('a new preset the FM-1 lacked: Undo deletes it there', async () => {
    const { p, a } = hera();
    const d = fakeFm1();
    const since = Date.now();
    const change = await presetsSaved([storePresetOf(p, a, 'Lead')], d, since);
    expect(change.line).toBe('Saved preset Lead; on the FM-1 too');
    expect(d.store.has('LEAD')).toBe(true);
    await change.undo();
    expect(d.store.has('LEAD')).toBe(false);
    expect(userPresets()).toHaveLength(0);
  });

  it('offline: kept in this browser, marked not on the FM-1', async () => {
    const { p, a } = hera();
    const d = { ...fakeFm1(), connected: false };
    const change = await presetsSaved([storePresetOf(p, a, 'Pad')], d, Date.now());
    expect(change.line).toContain('not on the FM-1: no FM-1 linked');
    expect(userPresets()[0].unsent).toBe(true);
  });

  it('a user preset in a factory one\'s place goes to the FM-1 only with INFO byte 25 bit 6 (D-1235)', async () => {
    const { p, a, s } = hera();
    setFactoryPresets([{ structure: s, name: 'Bright', values: nudged(currentValues(p, a), 5) }]);
    a.preset = 'Bright';
    const old = fakeFm1(false);
    const saved = storePresetOf(p, a, 'Bright');
    const line = (await presetsSaved([{ ...saved, loaded: 'Bright' }], old, Date.now())).line;
    expect(line).toContain('in this browser only: the FM-1 keeps its factory Bright');
    expect(old.puts).toEqual([]);
    expect(userPresets()[0].unsent).toBe(true);
    const next = fakeFm1(true);
    expect((await sendToFm1(userPresets(), next)).line).toBe('1 preset sent to the FM-1');
    expect(next.puts).toEqual(['Bright']);
  });

  it('a factory preset\'s stand-in with the factory\'s own values still takes its place, and older firmware keeps it in the browser', async () => {
    const { p, a, s } = hera();
    const values = currentValues(p, a);
    setFactoryPresets([{ structure: s, name: 'Bright', values }]);
    a.preset = 'Bright';
    const saved = storePresetOf(p, a, 'Bright');
    expect(saved.factory?.name).toBe('Bright');
    expect(saved.put.values).toEqual(values);
    const d = fakeFm1(false);
    expect((await presetsSaved([{ ...saved, loaded: 'Bright' }], d, Date.now())).line).toContain('in this browser only');
    expect(d.puts).toEqual([]);
  });
});

describe('restoreFromHistory', () => {
  it('puts a replaced preset back in this browser and on a linked FM-1', async () => {
    const { p, a, s } = hera();
    const first = [...storePresetOf(p, a, 'Pad').put.values];
    const m = p.modules.find((x) => x.id === a.params[0].module)!;
    m.params[a.params[0].param] += 0.02;
    storePresetOf(p, a, 'Pad');
    const d = fakeFm1();
    d.store.set('PAD', { structure: s, values: currentValues(p, a) });
    expect(await restoreFromHistory(0, d)).toBe('Preset Pad restored, on the FM-1 too');
    expect(userPresets().find((x) => x.name === 'Pad')!.values).toEqual(first);
    expect(d.store.get('PAD')!.values).toEqual(first);
    expect(replacedPresets()[0].preset.values).toEqual(currentValues(p, a));
    expect(await restoreFromHistory(9, d)).toMatch(/^Nothing to restore/);
  });

  it('offline: restored in this browser only', async () => {
    const { p, a } = hera();
    storePresetOf(p, a, 'Pad');
    const m = p.modules.find((x) => x.id === a.params[0].module)!;
    m.params[a.params[0].param] += 0.02;
    storePresetOf(p, a, 'Pad');
    const preset: Preset = userPresets()[0];
    expect(preset.name).toBe('Pad');
    expect(await restoreFromHistory(0, { ...fakeFm1(), connected: false })).toBe('Preset Pad restored in this browser; not on the FM-1: no FM-1 linked');
  });
});
