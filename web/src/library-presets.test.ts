// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';
import { FACTORY } from './assemblies';
import { insertAssembly, type AssemblyInst } from './assembly';
import type { DeviceLink } from './device';
import { addUserPreset, applyPreset, capturePreset, currentValues, presetsOf, setFactoryPresets, storePreset, userPresets } from './device-presets';
import { instrument, instrumentOf, translatePreset, versionsOf } from './instrument';
import { defIsEngine } from './engines';
import { drawerScope } from './fx-preset';
import { drawerPresetInfo } from './fx-preset-format';
import { buildPresetsSection, engineOf, factoryInstruments } from './library-presets';
import { DEFS } from './modules';
import { newPatch, validatePatch, type Patch } from './patch';
import { bindPatchPresetTransfer } from './patch-presets';
import { FM1_PRESETS } from './presets';
import type { DevicePresetEntry } from './protocol';
import { defStructure, structureOf } from './structure';

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
beforeEach(() => { localStorage.clear(); setFactoryPresets([]); vi.restoreAllMocks(); });

it('explicitly transfers a saved Supersaw Stack preset after reopening the patch (#829)', async () => {
  const patch = newPatch(DEFS);
  const assembly = insertAssembly(patch, DEFS, FACTORY.find((d) => d.name === 'supersaw stack')!, 0, 0);
  storePreset(patch, assembly, 'My Stack');
  const reopened = validatePatch(JSON.parse(JSON.stringify(patch)), DEFS);
  const copy = reopened.assemblies!.find((a) => a.id === assembly.id)!;
  const preset = userPresets()[0];
  expect(structureOf(reopened, copy)).toBe(preset.structure);
  expect(currentValues(reopened, copy)).toEqual(preset.values);
  const putPreset = vi.fn(async () => {});
  const device = { connected: true, hasPresets: true, presetFits: () => true,
    listPresets: async () => [], putPreset } as unknown as DeviceLink;
  const root = document.createElement('div');
  const section = buildPresetsSection(root, device, { changed() {} });
  section.enter();
  await flush();
  expect(putPreset).not.toHaveBeenCalled();
  const send = [...root.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'send "My Stack" to the FM-1')!;
  send.click();
  await flush();
  expect(putPreset).toHaveBeenCalledWith(preset.structure, preset.name, preset.values, expect.objectContaining({ name: preset.name }));
});

it.each([
  { partial: true, sendAll: false },
  { partial: true, sendAll: true },
  { partial: false, sendAll: false },
  { partial: false, sendAll: true },
])('refreshes an open Library after patch transfer (partial=$partial), then sends over the FM-1\'s at once with Undo (all=$sendAll, D-1231)', async ({ partial, sendAll }) => {
  const patch = newPatch(DEFS);
  const assembly = insertAssembly(patch, DEFS, FACTORY.find((d) => d.name === 'supersaw stack')!, 0, 0);
  storePreset(patch, assembly, 'My Stack');
  storePreset(patch, assembly, 'Second');
  const stored: DevicePresetEntry[] = [];
  const putPreset = vi.fn(async (structure: string, name: string, values: number[]) => {
    if (partial && name === 'Second') throw new Error('FM-1: full');
    stored.push({ structure, name, index: stored.length, count: 1, n: values.length });
  });
  const deletePreset = vi.fn(async () => {});
  // (the FM-1's copies hold other values: a send replaces them)
  const device = { connected: true, hasPresets: true, presetsOverFactory: false, presetFits: () => true,
    listPresets: async () => [...stored], getPreset: async (_s: string, name: string) => (stored.some((e) => e.name === name) ? [0.5] : null), putPreset, deletePreset } as unknown as DeviceLink;
  const root = document.createElement('div');
  const section = buildPresetsSection(root, device, { changed() {} });
  section.enter();
  await flush();
  expect(root.querySelector('.lib-state')!.textContent).toBe('On the FM-1 · 0 presets');
  expect([...root.querySelectorAll('.lib-away')]).toHaveLength(2);   // (saved here only)
  const button = document.createElement('button');
  const status = document.createElement('p');
  bindPatchPresetTransfer(button, () => patch, device, (message) => { status.textContent = message; }, () => section.deviceChanged(true));
  button.click();
  expect(button.disabled).toBe(true);
  await flush();

  expect(status.textContent).toContain(partial ? '1 of 2 presets sent. FM-1: full' : '2 presets sent');
  expect(button.disabled).toBe(false);
  expect(root.querySelector('.lib-state')!.textContent).toBe(partial ? 'On the FM-1 · 1 preset' : 'On the FM-1 · 2 presets');
  expect([...root.querySelectorAll('button')].some((b) => b.getAttribute('aria-label') === 'copy "My Stack" into this browser')).toBe(true);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  putPreset.mockClear();
  const send = [...root.querySelectorAll('button')].find((b) => sendAll
    ? b.textContent === 'Send all to FM-1'
    : b.getAttribute('aria-label') === 'send "My Stack" to the FM-1')!;
  expect(send.disabled).toBe(false);
  send.click();
  await flush();
  expect(confirm).not.toHaveBeenCalled();
  expect(putPreset).toHaveBeenCalledWith(expect.any(String), 'My Stack', expect.any(Array), expect.objectContaining({ name: 'My Stack' }));
  expect(root.querySelector('.lib-status')!.textContent).toContain('replaced its My Stack');
  // Undo puts the FM-1's own back
  putPreset.mockClear();
  document.querySelector<HTMLButtonElement>('.toast button')!.click();
  await flush();
  expect(putPreset).toHaveBeenCalledWith(expect.any(String), 'My Stack', [0.5], expect.objectContaining({ name: 'My Stack' }));
});

/** a factory patch as the editor opens it and its one instrument (the drawer's effects are devices, not instruments) */
function factoryInstrument(name: string): { patch: Patch; instrument: AssemblyInst } {
  const patch = validatePatch(JSON.parse(JSON.stringify(FM1_PRESETS[name]())), DEFS);
  const found = factoryInstruments(patch);
  return { patch, instrument: found.length === 1 ? found[0] : undefined! };
}

it('labels a preset stored from the factory Hera 6 with its drawer "Hera 6 with FX", not its library engine "Hera 4" (owner 2026-11-23)', () => {
  const { patch, instrument } = factoryInstrument('Hera 6');
  storePreset(patch, instrument, 'gauze');
  const root = document.createElement('div');
  buildPresetsSection(root, { connected: false, hasPresets: false } as unknown as DeviceLink, { changed() {} });
  const row = root.querySelector('.bank-row')!;
  expect(row.querySelector('.grow')!.textContent).toBe('gauze');
  expect(row.querySelector('.muted')!.textContent).toBe('Hera 6 with FX');
});

it('names every factory instrument as its patch shows it, with "with FX" for its drawer; library engines in no patch keep their own names', () => {
  const bankStructures = new Set<string>();
  for (const name of Object.keys(FM1_PRESETS)) {
    const { patch, instrument } = factoryInstrument(name);
    expect(instrument, `${name}: one instrument`).toBeDefined();
    const base = structureOf(patch, instrument);
    bankStructures.add(base);
    expect(engineOf(base), name).toBe(name);
    const scope = drawerScope(patch, instrument);
    if (scope) expect(engineOf(scope.structure, capturePreset(patch, instrument, 'x').values), name).toBe(`${name} with FX`);
  }
  for (const def of FACTORY.filter((d) => defIsEngine(d) && !bankStructures.has(defStructure(d)))) expect(engineOf(defStructure(def))).toBe(def.name);
  // the library's Hera 4 is the Hera 6 patch's instrument at four voices (D-873): one structure, so one preset list
  expect(engineOf(defStructure(FACTORY.find((d) => d.name === 'Hera 4')!))).toBe('Hera 6');
});

it('loads a Hera 6 preset with its drawer only where a drawer is; its instrument-only presets fit the library Hera 4 as well', () => {
  const { patch, instrument } = factoryInstrument('Hera 6');
  storePreset(patch, instrument, 'gauze');
  const gauze = userPresets()[0];
  expect(drawerPresetInfo(gauze)).not.toBeNull();
  const other = factoryInstrument('Hera 6');
  expect(presetsOf(other.patch, other.instrument).some((p) => p.name === 'gauze')).toBe(true);
  expect(applyPreset(other.patch, other.instrument, gauze)).toBe(true);
  const lib = newPatch(DEFS);
  const hera4 = insertAssembly(lib, DEFS, FACTORY.find((d) => d.name === 'Hera 4')!, 0, 0);
  expect(structureOf(lib, hera4)).toBe(structureOf(patch, instrument));
  expect(presetsOf(lib, hera4).some((p) => p.name === 'gauze')).toBe(false);
  expect(applyPreset(lib, hera4, gauze, true)).toBe(false);
  storePreset(lib, hera4, 'plain');
  const plain = userPresets().find((p) => p.name === 'plain')!;
  expect(drawerPresetInfo(plain)).toBeNull();
  expect(applyPreset(other.patch, other.instrument, plain)).toBe(true);
  expect(currentValues(other.patch, other.instrument)).toEqual(plain.values);
});

it('an older-version preset\'s row: "<tag> older version · Update", a clash\'s Replace / Keep both, and Update all older presets of Hera 4 (D-1658, D-1659)', async () => {
  const patch = newPatch(DEFS);
  const hera = insertAssembly(patch, DEFS, FACTORY.find((d) => d.name === 'Hera 4')!, 0, 0);
  const s = structureOf(patch, hera), id = instrumentOf(patch, hera);
  const old = versionsOf(id).find((v) => !v.current && v.kind === 'factory')!;
  const add = (name: string, k: number): void => {
    const values = currentValues(patch, hera).map((v, i) => (i === 0 ? v + k * 0.01 : v));
    const t = translatePreset({ structure: s, name, values }, old.structure, id)!;
    addUserPreset(t.preset.structure, name, t.preset.values);
  };
  storePreset(patch, hera, 'Velour Bass');   // (today's, other values: a name clash; saved first, as a save replaces its older namesake)
  add('Pad', 0);
  add('Lead', 2);
  add('Velour Bass', 4);
  const putPreset = vi.fn(async () => {});
  const device = { connected: false, hasPresets: false, presetsOverFactory: false, presetFits: () => true, listPresets: async () => [], putPreset } as unknown as DeviceLink;
  const root = document.createElement('div');
  const changed = vi.fn();
  buildPresetsSection(root, device, { changed });
  const buttons = (): HTMLButtonElement[] => [...root.querySelectorAll('button')];
  // (the row of that name with an older-version mark, else the only one)
  const row = (name: string): HTMLElement => {
    const rows = [...root.querySelectorAll<HTMLElement>('.bank-row')].filter((r) => r.querySelector('.grow')?.textContent === name);
    return rows.find((r) => r.querySelector('.lib-older')) ?? rows[0];
  };
  expect([...root.querySelectorAll('.lib-older')].map((b) => b.textContent)).toEqual(Array(3).fill(`${old.tag} older version · Update`));
  expect(row('Pad').textContent).toContain(`${old.tag} older version · Update`);
  const all = buttons().find((b) => b.textContent?.startsWith('Update all older presets of '))!;
  expect(all.textContent).toBe(`Update all older presets of ${instrument(id)!.name}`);

  // one: at once, no dialog; the clash leaves its row offering the choice
  row('Pad').querySelector<HTMLButtonElement>('.lib-older')!.click();
  await flush();
  expect(userPresets().find((p) => p.name === 'Pad')!.structure).toBe(s);
  expect(changed).toHaveBeenCalled();
  expect(root.querySelector('.lib-status')!.textContent).toMatch(/^Updated preset Pad from /);
  row('Velour Bass').querySelector<HTMLButtonElement>('.lib-older')!.click();
  expect([...row('Velour Bass').querySelectorAll('.lib-older')].map((b) => b.textContent)).toEqual(['Replace "Velour Bass"', 'Keep both']);

  // all: the one left updated, the clash still waiting for its choice
  buttons().find((b) => b.textContent?.startsWith('Update all older presets of '))!.click();
  await flush();
  expect(root.querySelector('.lib-status')!.textContent).toMatch(/^Updated 1 older preset of .*1 shares a name with a preset of the current version \(Velour Bass/);
  expect(userPresets().find((p) => p.name === 'Lead')!.structure).toBe(s);
  buttons().find((b) => b.textContent === 'Keep both')!.click();
  await flush();
  expect(userPresets().filter((p) => p.structure === s).map((p) => p.name).sort()).toEqual(['Lead', 'Pad', 'Velour Bass', `Velour Bass (${old.tag})`]);
  expect(root.querySelector('.lib-older')).toBeNull();
  expect(buttons().some((b) => b.textContent?.startsWith('Update all older presets of '))).toBe(false);
  expect(putPreset).not.toHaveBeenCalled();
});
