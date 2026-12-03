// SPDX-License-Identifier: GPL-3.0-only
// A preset made on an older version of its instrument reaches an FM-1 as its translation for the FM-1's version, under
// its stored name, and the stored original is marked sent (D-1654, D-1231): Library › Presets Send / Send all, the
// save's auto-send and Restore (preset-sync.ts), Add to palette (palette.ts), Send this patch's presets (patch-presets.ts).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssemblyInst } from './assembly';
import { archivedOriginals } from './community-factory';
import { DeviceLink } from './device';
import { addUserPreset, applyPreset, currentValues, fm1Copy, presetsOf, replacedPresets, storePresetOf, userPresets, type ListedPreset, type Preset } from './device-presets';
import { buildSelectedFactoryBank } from './factory-bank';
import { setRows } from './fx-preset';
import { currentVersion, fm1Version, identityOf, instrumentOf, isOlder, presetVersion } from './instrument';
import { DEFS } from './modules';
import { newPatch, validatePatch, type Patch } from './patch';
import { Palette, type PalettePorts } from './palette';
import { sendPatchPresets } from './patch-presets';
import { presetsSaved, restoreFromHistory, sendToFm1 } from './preset-sync';
import { FEATURE25_SLOT_GET, FEATURE5_FX_DRAWERS } from './protocol';
import { rowOrder, structureOf } from './structure';
import { PaletteFm1 } from './test-palette-fm1';

const bank = buildSelectedFactoryBank();
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
let memory: Map<string, string>;
const storage = { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, v), removeItem: (k: string) => void memory.delete(k) };
beforeEach(() => {
  memory = new Map();
  vi.stubGlobal('localStorage', storage);
});

/** today's factory patch `name` and its first assembly of `engine`'s identity */
function factory(name: string, engine: string): { p: Patch; a: AssemblyInst } {
  const p = validatePatch(copy(bank.find((e) => e.name === name)!.patch), DEFS);
  p.name = name;
  return { p, a: p.assemblies!.find((x) => instrumentOf(p, x) === `f:${engine}`)! };
}
/** an archived Community original and its factory engine's assembly */
function archived(title: string): { p: Patch; a: AssemblyInst } {
  const p = archivedOriginals().find((o) => o.title === title)!.patch();
  return { p, a: p.assemblies!.find((x) => !x.drawer && identityOf(structureOf(p, x)).startsWith('f:'))! };
}

/** the owner's case: Velour Bass made on Community "Algo Four v1.13", kept as made; today's Algo Four lists it */
function velour() {
  const old = archived('Algo Four v1.13');
  const saved = storePresetOf(old.p, old.a, 'Velour Bass');
  const now = factory('Algo Four', 'Algo Four');
  const listed = presetsOf(now.p, now.a).find((x) => x.name === 'Velour Bass')!;
  return { old, saved, now, listed, made: structureOf(old.p, old.a), today: structureOf(now.p, now.a) };
}
/** the user's Velour Bass made on v1.13, as stored */
const stored = (): Preset => userPresets().find((x) => x.name === 'Velour Bass' && isOlder('f:Algo Four', presetVersion(x)))!;

/** the editor's link to a stand-in FM-1 (firmware 1.33: presets, FX drawer presets, the palette) */
async function linked() {
  const fm1 = new PaletteFm1({ features25: FEATURE25_SLOT_GET | FEATURE5_FX_DRAWERS });
  const g = globalThis as unknown as { window?: unknown; navigator: { requestMIDIAccess?: unknown } };
  g.window ??= globalThis;
  g.navigator.requestMIDIAccess = async () => ({ inputs: new Map([[fm1.i.id, fm1.i]]), outputs: new Map([[fm1.o.id, fm1.o]]), onstatechange: null });
  const link = new DeviceLink();
  await link.connect();
  return { fm1, link };
}
const q16 = (values: readonly number[]): number[] => values.map((v) => Math.round(v * 65536));
/** the FM-1 holds Velour Bass as today's Algo Four lists it, and nothing for v1.13 */
function holdsTranslation(fm1: PaletteFm1, v: ReturnType<typeof velour>): void {
  expect(v.listed.older).toMatchObject({ tag: 'v1.13' });
  expect(fm1.findPreset(v.listed.structure, 'Velour Bass')?.q16).toEqual(q16(v.listed.values));
  expect(fm1.presets.filter((x) => x.structure === v.saved.put.structure)).toEqual([]);
  // (kept as made, and no longer marked "not on the FM-1")
  expect(stored()).toMatchObject({ structure: v.saved.put.structure });
  expect(stored().unsent).toBeUndefined();
}

/** a Velour Bass of the user's on today's Algo Four too, with other values: the v1.13 one is listed "Velour Bass (v1.13)" */
function clash(v: ReturnType<typeof velour>): Preset {
  const values = v.listed.values.map((x, i) => (i === 0 ? x + 0.125 : x));
  addUserPreset(v.listed.structure, 'Velour Bass', values);
  return userPresets().find((x) => x.structure === v.listed.structure)!;
}

describe('the version an FM-1 holds (fm1Version) and what it gets (fm1Copy)', () => {
  it('library-wide: an older version\'s preset goes to its instrument\'s current version; a current one and the user\'s own version of a factory instrument as made; a device in question wins', () => {
    const v = velour();
    expect(v.made).not.toBe(v.today);
    expect(fm1Version('f:Algo Four', v.made)).toBe(currentVersion('f:Algo Four')!.structure);
    expect(fm1Version('f:Algo Four', v.today)).toBe(v.today);
    expect(fm1Version('f:Algo Four', v.made, v.made)).toBe(v.made);
    const c = fm1Copy(stored());
    expect(c.stored).toEqual(stored());
    expect(c.send).toMatchObject({ name: 'Velour Bass', structure: v.listed.structure, values: v.listed.values });
    // (a listed one means its original, translated for the version listed)
    expect(fm1Copy(v.listed).send).toMatchObject({ name: 'Velour Bass', structure: v.listed.structure, values: v.listed.values });
    expect(fm1Copy(v.listed).stored).toEqual(stored());
    // (on the v1.13 device itself: as made)
    expect(fm1Copy(stored(), presetVersion(stored())).send).toEqual(stored());
  });

  it('a name another preset has on that version (listed "Velour Bass (v1.13)", D-1656): not sent until the user chooses', () => {
    const v = velour();
    clash(v);
    expect(presetsOf(v.now.p, v.now.a).map((x) => x.name)).toEqual(expect.arrayContaining(['Velour Bass', 'Velour Bass (v1.13)']));
    const c = fm1Copy(stored());
    expect(c.send).toBeNull();
    expect(c.why).toMatch(/^its instrument's v[\d.]+ has another preset named Velour Bass: Update it to choose$/);
  });
});

describe('Library › Presets and the save (preset-sync.ts)', () => {
  it('Send all: the translation for today\'s Algo Four, under its stored name; Undo takes it off', async () => {
    const v = velour();
    const { fm1, link } = await linked();
    const r = await sendToFm1(userPresets(), link);
    expect(r.line).toBe('1 preset sent to the FM-1');
    holdsTranslation(fm1, v);
    expect(await r.undo()).toMatch(/back as before, on the FM-1 too/);
    expect(fm1.findPreset(v.listed.structure, 'Velour Bass')).toBeUndefined();
    expect(stored().unsent).toBe(true);
  });

  it('a clash on that version: the current one goes, the older one stays unsent and the line says why', async () => {
    const v = velour();
    const mine = clash(v);
    const { fm1, link } = await linked();
    const r = await sendToFm1(userPresets(), link);
    expect(r.line).toMatch(/^1 preset sent to the FM-1; not sent: Velour Bass \(its instrument's v[\d.]+ has another preset named Velour Bass: Update it to choose\)$/);
    expect(fm1.findPreset(mine.structure, 'Velour Bass')?.q16).toEqual(q16(mine.values));
    expect(stored().unsent).toBe(true);
  });

  it('the save\'s auto-send (D-1231): a save on the v1.13 card reaches today\'s Algo Four', async () => {
    const v = velour();
    const { fm1, link } = await linked();
    const since = Date.now();
    const r = await presetsSaved([v.saved], link, since);
    expect(r.line).toMatch(/Saved preset Velour Bass; on the FM-1 too/);
    holdsTranslation(fm1, v);
  });

  it('Restore from the Replaced history: the restored preset reaches today\'s Algo Four', async () => {
    const v = velour();
    const rows = rowOrder(v.old.p, v.old.a), values = currentValues(v.old.p, v.old.a);
    setRows(v.old.p, rows, values.map((x, i) => (i === 0 ? x + 0.125 : x)));
    storePresetOf(v.old.p, v.old.a, 'Velour Bass');
    expect(replacedPresets()[0].preset).toMatchObject({ name: 'Velour Bass', structure: v.made });
    const { fm1, link } = await linked();
    expect(await restoreFromHistory(0, link)).toBe('Preset Velour Bass restored, on the FM-1 too');
    holdsTranslation(fm1, v);
  });
});

describe('Send this patch\'s presets (patch-presets.ts, #829)', () => {
  it('today\'s Algo Four patch sends Velour Bass made on v1.13, translated, under its stored name', async () => {
    const v = velour();
    const { fm1, link } = await linked();
    expect(await sendPatchPresets(v.now.p, link, () => true)).toMatch(/^1 preset sent/);
    holdsTranslation(fm1, v);
  });
});

describe('Add to palette (palette.ts)', () => {
  async function palette(link: DeviceLink) {
    const said: string[] = [];
    const ports: PalettePorts = {
      device: link, candidates: () => [], live: () => false, current: () => newPatch(DEFS), versions: () => [], open: () => {},
      kept: () => {}, liveOff: () => {}, say: (t) => void said.push(t), full: () => {}, changed: () => {},
    };
    const pal = new Palette(ports, storage);
    await pal.connected();
    return { pal, said };
  }
  /** today's Algo Four on Velour Bass as its card lists it */
  const onVelour = (v: ReturnType<typeof velour>): Patch => {
    const q = structuredClone(v.now.p);
    const qa = q.assemblies!.find((x) => x.id === v.now.a.id)!;
    expect(applyPreset(q, qa, presetsOf(q, qa).find((x) => x.name === 'Velour Bass') as ListedPreset)).toBe(true);
    return q;
  };

  it('as a preset on the slot holding today\'s Algo Four (its FX drawer as the slot has it): the translation goes under its stored name, the entry names it, no slot written', async () => {
    const v = velour();
    const { fm1, link } = await linked();
    fm1.slots[5] = { slot: 5, used: true, length: link.encodeFor(v.now.p).length, name: 'ALGO FOUR' };
    fm1.bins[5] = link.encodeFor(v.now.p);
    const { pal, said } = await palette(link);
    expect(await pal.add('Velour', onVelour(v))).toBe(true);
    expect(said.at(-1)).toMatch(/^"Velour" is palette 1: slot 6 · ALGO FOUR, uses preset Velour Bass \(preset Velour Bass sent to the FM-1\)$/);
    holdsTranslation(fm1, v);
    expect(fm1.slots.filter((s) => s.used).map((s) => s.slot)).toEqual([5]);
    expect(fm1.entries.find((e) => e)).toMatchObject({ slot: 5, devices: [expect.objectContaining({ name: 'Velour Bass' })] });
  });

  it('stored as a new patch: the preset its entry names goes too, translated', async () => {
    const v = velour();
    const { fm1, link } = await linked();
    const { pal } = await palette(link);
    expect(await pal.add('Velour', onVelour(v))).toBe(true);
    holdsTranslation(fm1, v);
  });
});
