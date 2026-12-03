// SPDX-License-Identifier: GPL-3.0-only
// The sidebar's Save on a patch the user opened (owner 2026-12-02, Q10, Q11a, Q12; D-1660–D-1663): changed devices save
// over the presets they loaded, a factory patch becomes the user's only for what no preset holds, the user's own patch
// is saved over too, and the tempo and the selected pattern stay out.
import { beforeEach, describe, expect, it } from 'vitest';
import { assemblyById, type AssemblyInst } from './assembly';
import { applyPreset, currentValues, presetsOf, storePresetOf, userPresets } from './device-presets';
import './factory-presets';
import { setRows } from './fx-preset';
import { DEFS } from './modules';
import { validatePatch, type Patch } from './patch';
import { newPatchName, planSave, saveBase, saveOpenPatch, withoutPerformance, type SaveBase, type SavePorts } from './patch-save';
import type { SavedPreset } from './preset-sync';
import { FM1_PRESETS } from './presets';
import { putBackSaved, removeSaved, savedPatches, savePatch } from './saved';
import { presetEngines } from './snapshot-presets';
import { rowOrder } from './structure';

const mem = new Map<string, string>();
beforeEach(() => {
  mem.clear();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
});

const factory = (name: string): Patch => validatePatch(FM1_PRESETS[name](), DEFS);
const engine = (p: Patch): AssemblyInst => presetEngines(p)[0];
/** card row `row` of `a` moved by a step, as the card moves it */
function tweak(p: Patch, a: AssemblyInst, row = 0): void {
  const rows = rowOrder(p, a), values = currentValues(p, a), r = rows[row];
  const pd = DEFS[p.modules.find((x) => x.id === r.module)!.type].params.find((x) => x.name === r.param)!;
  const by = pd.step ?? (pd.max - pd.min) / 10;
  values[row] += values[row] + by <= pd.max ? by : -by;
  setRows(p, rows, values);
}
const main = (p: Patch): Patch['modules'][number] => p.modules.find((m) => m.type === 'fm1')!;

/** Save's ports over patch `p` (each save stores into this browser, as the editor's step does); the questions asked:
 *  `asked` the new presets' one name, `patchAsked` the new patch's name (filled in with), `grownAsked` a Mutate result's
 *  devices (ids). `o.grown` the sound is such a result, answered `o.names` in turn; `o.patchName` the patch's answer */
function ports(p: Patch, answer: string | null = 'Mine', o: { grown?: boolean; names?: (string | null)[]; patchName?: string | null } = {}) {
  const asked: string[][] = [], synced: SavedPreset[][] = [], patchAsked: string[] = [], grownAsked: number[] = [];
  const names = [...o.names ?? []];
  const io: SavePorts = {
    patch: () => p,
    ask: async (labels) => (asked.push([...labels]), answer),
    askPatch: async (initial) => (patchAsked.push(initial), o.patchName === undefined ? 'My Patch' : o.patchName),
    grown: !!o.grown,
    askGrown: async (id) => (grownAsked.push(id), names.shift() ?? null),
    savePresets: (list) => ({ saved: list.map(({ id, name }) => { const a = assemblyById(p, id)!; const loaded = a.preset; return { ...storePresetOf(p, a, name), ...(loaded ? { loaded } : {}) }; }), since: 0 }),
    sync: async (saved) => (synced.push([...saved]), { line: `presets ${saved.map((s) => s.put.name).join(', ')}`, undo: async () => 'presets back' }),
    keep: savePatch, saved: savedPatches, putBack: putBackSaved, remove: removeSaved,
  };
  return { io, asked, synced, patchAsked, grownAsked };
}

describe('which patch Save compares with', () => {
  it('the copy it was opened from, else the factory patch of its name, else the copy of its name, else none', () => {
    const kit = factory('909 Kit');
    expect(saveBase(kit, '', [])).toMatchObject({ mine: false, patch: { name: '909 Kit' } });
    savePatch({ ...kit, name: 'Mine' });
    expect(saveBase({ ...kit, name: 'Mine' }, '', savedPatches())).toMatchObject({ mine: true, patch: { name: 'Mine' } });
    expect(saveBase(kit, 'Mine', savedPatches())).toMatchObject({ mine: true, patch: { name: 'Mine' } });
    expect(saveBase({ ...kit, name: 'Elsewhere' }, '', savedPatches())).toBeNull();
  });
});

describe('what Save keeps (planSave)', () => {
  it('the factory patch as opened: nothing', () => {
    expect(planSave(factory('909 Kit'), factory('909 Kit'))).toEqual({ devices: [], playing: [], patch: '', tempo: null });
  });
  it('a changed engine: saved over the preset it loaded (the 909 Kit loads Init)', () => {
    const sound = factory('909 Kit');
    tweak(sound, engine(sound));
    expect(planSave(sound, factory('909 Kit'))).toEqual({ devices: [{ id: engine(sound).id, label: engine(sound).label || engine(sound).name, loaded: 'Init' }], playing: [], patch: '', tempo: null });
  });
  it('a factory engine that opens on Init\'s values without naming it loaded Init', () => {
    const sound = factory('Hera 6');
    expect(engine(sound).preset).toBeUndefined();
    tweak(sound, engine(sound));
    expect(planSave(sound, factory('Hera 6')).devices.map((d) => d.loaded)).toEqual(['Init']);
  });
  it('an engine that loaded no preset has none to save over', () => {
    const sound = factory('Monolith D');
    tweak(sound, engine(sound));
    expect(planSave(sound, factory('Monolith D')).devices.map((d) => d.loaded)).toEqual([undefined]);
  });
  it('an engine playing another preset as stored: nothing to save for it', () => {
    const sound = factory('909 Kit');
    const other = presetsOf(sound, engine(sound)).find((x) => x.name !== 'Init')!;
    applyPreset(sound, engine(sound), { ...other, factory: undefined });
    const plan = planSave(sound, factory('909 Kit'));
    expect(plan.devices).toEqual([]);
    expect(plan.playing).toEqual([{ label: engine(sound).label || engine(sound).name, preset: other.name }]);
  });
  it('the tempo alone makes no patch; the selected pattern is never saved', () => {
    const sound = factory('909 Kit');
    main(sound).params.tempo = 97;
    main(sound).seq = { ...main(sound).seq, pattern: 3 };
    expect(planSave(sound, factory('909 Kit'))).toEqual({ devices: [], playing: [], patch: '', tempo: { from: main(factory('909 Kit')).params.tempo ?? 120, to: 97 } });
  });
  it('structure, settings no preset holds, patterns and the name make a patch, each with its reason', () => {
    const cable = factory('Monolith D');
    cable.cables.pop();
    expect(planSave(cable, factory('Monolith D')).patch).toBe('its cables changed');
    const level = factory('Monolith D');
    const out = level.modules.find((m) => m.type === 'output')!;
    const k = Object.keys(out.params)[0] ?? DEFS.output.params[0].name;
    out.params[k] = (out.params[k] ?? DEFS.output.params[0].default) === 0.5 ? 0.25 : 0.5;
    expect(planSave(level, factory('Monolith D')).patch).toMatch(/^it changes settings no device preset holds: Output/);
    const notes = factory('909 Kit');
    const steps = notes.modules.find((m) => m.type === 'steps')!;
    steps.notes = [...(steps.notes ?? []), { s: 15, l: 1, n: 60, v: 100 } as never];
    expect(planSave(notes, factory('909 Kit')).patch).toMatch(/^it changes settings no device preset holds/);
    expect(planSave({ ...factory('909 Kit'), name: 'My Kit' }, factory('909 Kit')).patch).toBe('its name is not 909 Kit');
  });
});

describe('Save on a factory patch (owner 2026-12-02, Q10: "each changed device is saved over the preset it had loaded")', () => {
  const base = (name: string): SaveBase => ({ mine: false, patch: factory(name) });

  it('the 909 Kit edited saves a preset of the 909 Kit, not a patch (issue #1512), and with Undo', async () => {
    const sound = factory('909 Kit');
    tweak(sound, engine(sound));
    const { io, asked } = ports(sound);
    const r = await saveOpenPatch(base('909 Kit'), io);
    expect(asked).toEqual([]);
    expect(savedPatches()).toEqual([]);
    expect(userPresets().map((x) => x.name)).toEqual(['Init']);   // (in the factory Init's place, D-1229)
    expect(r.line).toBe('presets Init');
    expect(r.keptAs).toBeUndefined();
    expect(await r.undo!()).toBe('presets back');
    // (saved: Save again finds nothing changed, its pattern origins aside)
    const again = await saveOpenPatch(base('909 Kit'), ports(sound).io);
    expect(again).toEqual({ line: 'Nothing to save: 909 Kit is as opened', undo: null });
  });
  it('engines with no preset loaded ask once for one name for every new preset', async () => {
    const sound = factory('Monolith D');
    tweak(sound, engine(sound));
    const { io, asked } = ports(sound, 'Night');
    await saveOpenPatch(base('Monolith D'), io);
    expect(asked).toEqual([[engine(sound).label || engine(sound).name]]);
    expect(userPresets().map((x) => x.name)).toEqual(['Night']);
    expect(savedPatches()).toEqual([]);
  });
  it('cancelling the name saves nothing', async () => {
    const sound = factory('Monolith D');
    tweak(sound, engine(sound));
    const r = await saveOpenPatch(base('Monolith D'), ports(sound, null).io);
    expect(r).toMatchObject({ line: 'Nothing saved', undo: null, cancelled: true });
    expect(userPresets()).toEqual([]);
  });
  it('nothing changed: says so and makes nothing; the tempo is said to stay out', async () => {
    const sound = factory('909 Kit');
    main(sound).params.tempo = 97;
    const r = await saveOpenPatch(base('909 Kit'), ports(sound).io);
    expect(r.undo).toBeNull();
    expect(r.line).toMatch(/^Nothing to save: 909 Kit is as opened\. tempo 97 bpm not saved/);
    expect(savedPatches()).toEqual([]);
    expect(userPresets()).toEqual([]);
  });
  it('a structural change makes the user\'s patch under the name asked, with the reason, the presets saved over, and the tempo kept out', async () => {
    const sound = factory('909 Kit');
    sound.cables.pop();
    main(sound).params.tempo = 97;
    tweak(sound, engine(sound));
    const { io, patchAsked } = ports(sound, 'Mine', { patchName: 'Kit Mine' });
    const r = await saveOpenPatch(base('909 Kit'), io);
    expect(patchAsked).toEqual(['Init']);
    expect(r.keptAs).toBe('Kit Mine');
    expect(r.line).toContain('(its cables changed)');
    expect(savedPatches().map((e) => e.name)).toEqual(['Kit Mine']);
    expect(main(savedPatches()[0].patch).params.tempo).toBe(main(factory('909 Kit')).params.tempo);
    // (the engine's structure is the factory one: its edit is saved over Init too)
    expect(userPresets().map((x) => x.name)).toEqual(['Init']);
    await r.undo!();
    expect(savedPatches()).toEqual([]);
  });
  it('the first save of a new patch never takes the factory patch\'s name unasked (Q11a; the 1.33.1 checklist saved "Hera 6"), and cancelling saves nothing', async () => {
    const sound = factory('Hera 6');
    sound.cables.pop();
    tweak(sound, engine(sound));
    expect(newPatchName(sound, planSave(sound, factory('Hera 6')).devices)).toBe('Init');
    const { io, patchAsked } = ports(sound, 'Mine', { patchName: null });
    const r = await saveOpenPatch(base('Hera 6'), io);
    expect(patchAsked).toEqual(['Init']);
    expect(r).toMatchObject({ line: 'Nothing saved', undo: null, cancelled: true });
    expect(savedPatches()).toEqual([]);
    expect(userPresets()).toEqual([]);
    // (no preset name: the patch's)
    const bare = factory('Monolith D');
    bare.cables.pop();
    expect(newPatchName(bare)).toBe('Monolith D');
  });
});

describe('Save on a Mutate, Generate or Randomize result (owner 2026-12-02, N5: "saving one always asks for a name, prefilled with the preset\'s name")', () => {
  const base = (name: string): SaveBase => ({ mine: false, patch: factory(name) });

  it('asks each changed device its name instead of saving over its loaded preset; the name given is the preset saved', async () => {
    const sound = factory('909 Kit');
    tweak(sound, engine(sound));
    const { io, asked, grownAsked } = ports(sound, 'Mine', { grown: true, names: ['Init Grown'] });
    const r = await saveOpenPatch(base('909 Kit'), io);
    expect(grownAsked).toEqual([engine(sound).id]);
    expect(asked).toEqual([]);
    expect(userPresets().map((x) => x.name)).toEqual(['Init Grown']);
    expect(r.line).toBe('presets Init Grown');
  });
  it('a device with no preset loaded is asked as well, and cancelling saves nothing', async () => {
    const sound = factory('Monolith D');
    tweak(sound, engine(sound));
    const { io, asked, grownAsked } = ports(sound, 'Mine', { grown: true, names: [null] });
    const r = await saveOpenPatch(base('Monolith D'), io);
    expect(grownAsked).toEqual([engine(sound).id]);
    expect(asked).toEqual([]);
    expect(r).toMatchObject({ line: 'Nothing saved', undo: null, cancelled: true });
    expect(userPresets()).toEqual([]);
  });
});

describe('Save on the user\'s own patch (owner 2026-12-02, Q12: "changed devices save over their loaded presets AND the patch is saved over")', () => {
  it('saves the presets and the patch, one Undo putting both back', async () => {
    const kit = { ...factory('909 Kit'), name: 'Mine' };
    savePatch(kit);
    const sound = structuredClone(kit);
    tweak(sound, engine(sound));
    const { io, asked } = ports(sound);
    const r = await saveOpenPatch({ mine: true, patch: savedPatches()[0].patch }, io);
    expect(asked).toEqual([]);
    expect(userPresets().map((x) => x.name)).toEqual(['Init']);
    expect(r.keptAs).toBe('Mine');
    expect(currentValues(savedPatches()[0].patch, engine(savedPatches()[0].patch))).toEqual(currentValues(sound, engine(sound)));
    expect(await r.undo!()).toBe('the earlier "Mine" is back in Your patches. presets back');
    expect(currentValues(savedPatches()[0].patch, engine(savedPatches()[0].patch))).toEqual(currentValues(kit, engine(kit)));
  });
  it('an engine with no preset loaded is kept by the patch: no question', async () => {
    const own = { ...factory('Monolith D'), name: 'Mine' };
    savePatch(own);
    const sound = structuredClone(own);
    tweak(sound, engine(sound));
    const { io, asked } = ports(sound);
    const r = await saveOpenPatch({ mine: true, patch: savedPatches()[0].patch }, io);
    expect(asked).toEqual([]);
    expect(userPresets()).toEqual([]);
    expect(r.keptAs).toBe('Mine');
  });
  it('the tempo alone: nothing saved, the patch keeps its tempo', async () => {
    const own = { ...factory('909 Kit'), name: 'Mine' };
    savePatch(own);
    const sound = structuredClone(own);
    main(sound).params.tempo = 97;
    const r = await saveOpenPatch({ mine: true, patch: savedPatches()[0].patch }, ports(sound).io);
    expect(r.undo).toBeNull();
    expect(r.line).toMatch(/^Nothing to save: Mine is as saved\. tempo 97 bpm not saved/);
  });
});

describe('withoutPerformance', () => {
  it('takes the tempo, the selected pattern and the pattern origins from the patch as opened', () => {
    const was = factory('909 Kit'), now = structuredClone(was);
    main(now).params.tempo = 97;
    main(now).seq = { ...main(now).seq, pattern: 3 };
    expect(withoutPerformance(now, was)).toEqual(was);
  });
});
