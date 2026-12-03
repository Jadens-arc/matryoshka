// SPDX-License-Identifier: GPL-3.0-only
// Saving a preset reaches a linked FM-1 too, and Undo puts both copies back (owner 2026-11-30, D-1229, D-1230, D-1231,
// D-1235)
import { beforeEach, describe, expect, it } from 'vitest';
import { FACTORY } from './assemblies';
import { insertAssembly } from './assembly';
import { addUserPreset, currentValues, olderPresets, replacedPresets, restoreFactory, setFactoryPresets, storePresetOf, userPresets, type ListedPreset, type Preset } from './device-presets';
import { instrumentOf, translatePreset, versionsOf } from './instrument';
import { DEFS } from './modules';
import { newPatch } from './patch';
import { devicePresetName } from './protocol';
import { factoryRestored, notCarried, presetsSaved, restoreFromHistory, sendToFm1, updateAllOlder, updateOlder, type PresetLink } from './preset-sync';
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

describe('factoryRestored (Restore factory on the FM-1 too, D-1229, D-1235)', () => {
  it('deletes the FM-1\'s user preset in the factory one\'s place; Undo puts it back there and in this browser', async () => {
    const { p, a, s } = hera();
    setFactoryPresets([{ structure: s, name: 'Bright', values: nudged(currentValues(p, a), 5) }]);
    a.preset = 'Bright';
    const d = fakeFm1(true);
    const saved = storePresetOf(p, a, 'Bright');
    await presetsSaved([{ ...saved, loaded: 'Bright' }], d, Date.now());
    const mine = userPresets()[0];
    const onFm1 = [...d.store.get('BRIGHT')!.values];
    const since = Date.now();
    expect(restoreFactory(mine)?.name).toBe('Bright');
    const r = await factoryRestored(mine, saved.factory!, d, since);
    expect(r.line).toBe('Preset Bright is the factory one again, on the FM-1 too (your Bright is under Replaced in Library › Presets)');
    expect(d.store.has('BRIGHT')).toBe(false);
    expect(userPresets()).toEqual([]);
    expect(replacedPresets()[0]).toMatchObject({ preset: { name: 'Bright' }, fm1: onFm1 });

    expect(await r.undo()).toBe('Your preset Bright takes the factory one\'s place again, on the FM-1 too');
    expect(d.store.get('BRIGHT')!.values).toEqual(onFm1);
    expect(userPresets().map((x) => x.name)).toEqual(['Bright']);
    expect(replacedPresets()).toHaveLength(0);
  });

  it('an FM-1 not linked keeps its copy, and says so; firmware that never took it has nothing to delete', async () => {
    const { p, a, s } = hera();
    setFactoryPresets([{ structure: s, name: 'Bright', values: nudged(currentValues(p, a), 5) }]);
    a.preset = 'Bright';
    const saved = storePresetOf(p, a, 'Bright');
    const mine = userPresets()[0];
    restoreFactory(mine);
    const away = { ...fakeFm1(true), connected: false };
    expect((await factoryRestored(mine, saved.factory!, away, Date.now())).line).toContain('the FM-1 is not linked: its copy stays until you restore it there');
    const old = fakeFm1(false);
    old.store.set('BRIGHT', { structure: s, values: [1] });   // (its own, not the user's: older firmware plays the factory one)
    expect((await factoryRestored(mine, saved.factory!, old, Date.now())).line).toBe('Preset Bright is the factory one again (your Bright is under Replaced in Library › Presets)');
    expect(old.store.has('BRIGHT')).toBe(true);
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

/** Hera 4 with a preset `name` of it made on one of its older factory versions (today's values translated there), as the
 *  older-version preset its list shows; and that version's tag */
function olderHera(name: string, k = 0) {
  const h = hera();
  const id = instrumentOf(h.p, h.a);
  const old = versionsOf(id).find((v) => !v.current && v.kind === 'factory')!;
  const t = translatePreset({ structure: h.s, name, values: nudged(currentValues(h.p, h.a), k) }, old.structure, id)!;
  addUserPreset(t.preset.structure, name, t.preset.values);
  const listed = (n = name): ListedPreset => olderPresets(id).find((l) => l.older!.original.name === n)!;
  return { ...h, id, old, listed };
}

describe('updateOlder (an older-version preset\'s Update, D-1658)', () => {
  it('rewrites it for today\'s version at once and sends it to a linked FM-1; Undo puts both back', async () => {
    const { s, old, listed } = olderHera('Pad');
    const d = fakeFm1();
    const r = updateOlder(listed(), d)!;
    expect(r.put).toMatchObject({ name: 'Pad', structure: s });
    const change = await r.sent;
    expect(change.line).toMatch(new RegExp(`^Updated preset Pad from ${old.tag.replace('.', '\\.')} to v[0-9.]+`));
    expect(change.line).toContain('; on the FM-1 too');
    expect(d.store.get('PAD')).toEqual({ structure: s, values: r.put.values });
    expect(userPresets().map((x) => [x.name, x.structure])).toEqual([['Pad', s]]);
    expect(userPresets()[0].unsent).toBeUndefined();
    expect(olderPresets()).toHaveLength(0);
    expect(await change.undo()).toBe('Pad back as before, on the FM-1 too');
    expect(userPresets().map((x) => [x.name, x.structure])).toEqual([['Pad', old.structure]]);
    expect(d.store.has('PAD')).toBe(false);
  });

  it('offline: kept in this browser, marked not on the FM-1', async () => {
    const { listed } = olderHera('Pad');
    const change = await updateOlder(listed(), { ...fakeFm1(), connected: false })!.sent;
    expect(change.line).toContain('not on the FM-1: no FM-1 linked');
    expect(userPresets()[0].unsent).toBe(true);
  });

  it('a name clash on today\'s version (other values): null until the user chooses; Replace replaces it with Undo, Keep both keeps the version tag as its name (Q20, never "2")', async () => {
    const h = hera();
    storePresetOf(h.p, h.a, 'Velour Bass');   // (today's, with other values; saved first: a save replaces its older namesake)
    const { s, old, listed } = olderHera('Velour Bass', 4);
    const d = fakeFm1();
    const clash = listed();
    expect(updateOlder(clash, d)).toBeNull();
    expect(d.puts).toEqual([]);
    const replace = await updateOlder(clash, d, 'replace')!.sent;
    expect(replace.line).toContain(', replaced Velour Bass');
    expect(userPresets().filter((x) => x.structure === s).map((x) => x.name)).toEqual(['Velour Bass']);
    await replace.undo();
    expect(userPresets()).toHaveLength(2);
    const keep = updateOlder(listed(), d, 'keep')!;
    expect(keep.put.name).toBe(`Velour Bass (${old.tag})`);
    await keep.sent;
    expect(userPresets().filter((x) => x.structure === s).map((x) => x.name).sort()).toEqual(['Velour Bass', `Velour Bass (${old.tag})`]);
  });
});

describe('updateAllOlder (Update all older presets of <instrument>, D-1659)', () => {
  it('updates every one with one Undo, lists the rows not carried, and leaves the clashes to choose for', async () => {
    const h = hera();
    storePresetOf(h.p, h.a, 'Velour Bass');   // (today's: saved first, as a save replaces its older namesake)
    const { s, listed } = olderHera('Pad');
    olderHera('Lead', 2);
    olderHera('Velour Bass', 4);
    const d = fakeFm1();
    const list = ['Pad', 'Lead', 'Velour Bass'].map((n) => listed(n));
    const r = await updateAllOlder(list, 'Hera 4', d);
    expect(r.line).toMatch(/^Updated 2 older presets of Hera 4/);
    expect(r.line).toContain('1 shares a name with a preset of the current version (Velour Bass');
    expect(r.line).toContain('on the FM-1 too');
    expect(r.clashes.map((c) => c.older!.original.name)).toEqual(['Velour Bass']);
    expect([...d.store.keys()].sort()).toEqual(['LEAD', 'PAD']);
    expect(userPresets().filter((x) => x.structure === s).map((x) => x.name).sort()).toEqual(['Lead', 'Pad', 'Velour Bass']);
    expect(await r.undo()).toBe('The 2 presets back as before, on the FM-1 too');
    expect(userPresets().filter((x) => x.structure === s).map((x) => x.name)).toEqual(['Velour Bass']);
    expect(d.store.size).toBe(0);
  });

  it('says the rows a translation could not carry as they were, by kind', () => {
    expect(notCarried({ dropped: [{ row: 3, label: 'Drive' }, { row: 4, label: 'Body' }], defaulted: [{ row: 5, label: 'Tone' }], rescaled: [{ row: 1, label: 'Cutoff' }] }))
      .toBe('not carried: Drive, Body · at the default: Tone · rescaled: Cutoff');
    expect(notCarried({ dropped: [], defaulted: [{ row: 5, label: 'Tone' }], rescaled: [] })).toBe('at the default: Tone');
    expect(notCarried({ dropped: [], defaulted: [], rescaled: [] })).toBe('');
  });
});
