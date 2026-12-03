// SPDX-License-Identifier: GPL-3.0-only
// The dc row of an FX drawer's Drive and Overdrive (#1513, D-1125 amended): on every drawer card of theirs, its presets
// made before the row carried over by the instrument identities' effect versions, the factory drawers with it, and the
// Drive by its own name in the + list.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allModules, insertAssembly, rowTargets, type AssemblyInst } from './assembly';
import { applyPreset, capturePreset, olderPresets, presetsOf, setFactoryPresets, storePreset, updatePreset, userPresets, type Preset } from './device-presets';
import { buildSelectedFactoryBank } from './factory-bank';
import { allFactoryPresets } from './factory-presets';
import { addDrawer, dcEffectForms, EFFECT_CATALOG, insertEffect, withDcRows } from './fx-drawer';
import { drawerScope } from './fx-preset';
import { identityOf, versionsOf } from './instrument';
import { effectPresets, presetSource, renamedModuleEffects } from './library-effects';
import { DEFS } from './modules';
import { newPatch, validatePatch, type Patch } from './patch';
import { encodePatch } from './patchbin';
import { bringToSlot } from './preset-fit';
import { defStructure, structureOf } from './structure';

const bank = buildSelectedFactoryBank();
const factory = (name: string): Patch => validatePatch(structuredClone(bank.find((e) => e.name === name)!.patch), DEFS);
const instrumentOf = (p: Patch): AssemblyInst => p.assemblies!.find((x) => !!drawerScope(p, x))!;
const driveOf = (p: Patch): AssemblyInst => drawerScope(p, instrumentOf(p))!.effects.find((e) => e.label === 'Drive')!;
const shapes = (p: Patch, e: AssemblyInst) => allModules(p, e).map((id) => p.modules.find((m) => m.id === id)!).filter((m) => m.type === 'shape');
const entry = (name: string) => EFFECT_CATALOG.find((e) => e.name === name)!;
/** a card as 1.33 made it: without its dc row */
const withoutRow = (e: AssemblyInst): void => { e.params = e.params.filter((r) => r.param !== 'dc'); };

beforeEach(() => {
  const memory = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => memory.set(key, value) });
  setFactoryPresets(allFactoryPresets());
});

describe('a drawer Drive and Overdrive have a dc row', () => {
  it('last on the card, setting every copy\'s switch: on as the Library adds them, off in the 1.26 form', () => {
    for (const name of ['Drive', 'Overdrive']) {
      const p = newPatch(DEFS);
      const e = insertEffect(p, addDrawer(p, 'output'), entry(name).source);
      const row = e.params[e.params.length - 1];
      expect(row.param, name).toBe('dc');
      expect(rowTargets(row).map((t) => t.module).sort(), name).toEqual(shapes(p, e).map((m) => m.id).sort());
      expect(shapes(p, e).every((m) => m.params.dc === 1), name).toBe(true);
    }
    const forms = dcEffectForms();
    expect(forms.map((f) => `${f.name}${f.legacy ? ' legacy' : ''}`)).toEqual(['Drive', 'Drive legacy', 'Overdrive', 'Overdrive legacy']);
    for (const f of forms) {
      expect(f.def.params.length, f.name).toBe(f.before.params.length + 1);
      expect(defStructure(f.def), f.name).not.toBe(defStructure(f.before));
      expect(f.def.modules.filter((m) => m.type === 'shape').every((m) => (m.params.dc ?? 0) === (f.legacy ? 0 : 1)), f.name).toBe(true);
    }
  });

  it('on every factory drawer Drive, off as released: the factory patches play as before', () => {
    let drives = 0;
    for (const { name, patch } of bank) {
      for (const a of patch.assemblies ?? []) {
        if (!a.chain || a.name !== 'Drive') continue;
        drives++;
        expect(a.params.map((r) => r.param), name).toContain('dc');
        expect(shapes(patch, a).every((m) => (m.params.dc ?? 0) === 0), name).toBe(true);
      }
    }
    expect(drives).toBeGreaterThan(10);
  });

  it('a sound saved before the row meets its factory slot: the row is added, every switch as it was', () => {
    const slot = factory('Hera 6');
    const sound = structuredClone(slot);
    withoutRow(driveOf(sound));
    expect(structureOf(sound, driveOf(sound))).not.toBe(structureOf(slot, driveOf(slot)));
    const up = withDcRows(sound)!;
    expect(structureOf(up, driveOf(up))).toBe(structureOf(slot, driveOf(slot)));
    expect(up.modules).toEqual(sound.modules);
    const brought = bringToSlot(sound, slot, (x) => encodePatch(x, true));
    expect(brought?.patch).toEqual(up);
    expect(withDcRows(slot)).toBeNull();
  });
});

describe('presets made before the dc row carry over (the effect versions, instrument.ts)', () => {
  it('an old Drive effect preset loads onto a new drawer Drive with the dc row at its default, on', () => {
    const form = dcEffectForms().find((f) => f.name === 'Drive' && !f.legacy)!;
    // the card as 1.33 made it, its preset stored
    const was = newPatch(DEFS);
    const old = insertAssembly(was, DEFS, structuredClone(form.before), 0, 0);
    for (const m of shapes(was, old)) Object.assign(m.params, { drive: 5, sym: 0.4, dc: 0 });
    storePreset(was, old, 'Crunch');
    const stored = userPresets()[0];
    expect(stored.structure).toBe(defStructure(form.before));
    expect(identityOf(defStructure(form.def))).toBe(identityOf(stored.structure));
    expect(versionsOf(identityOf(stored.structure)).map((v) => [v.tag, v.current])).toEqual([['v1.33', false], ['v1.34', true]]);
    // today's card lists it, translated
    const p = newPatch(DEFS);
    const e = insertEffect(p, addDrawer(p, 'output'), entry('Drive').source);
    for (const m of shapes(p, e)) m.params.dc = 0;
    const listed = presetsOf(p, e).find((x) => x.name === 'Crunch')!;
    expect(listed.older?.translation.defaulted.map((r) => r.label)).toEqual(['dc']);
    expect(applyPreset(p, e, listed)).toBe(true);
    expect(shapes(p, e).map((m) => [m.params.drive, m.params.sym, m.params.dc])).toEqual([[5, 0.4, 1]]);
    // Library › Effect presets lists it and adds it as today's card
    const ep = effectPresets().find((x) => x.preset.name === 'Crunch')!;
    expect(ep.entry.name).toBe('Drive');
    expect(defStructure(presetSource(ep).def)).toBe(defStructure(form.def));
    // and its Update rewrites it for today's card (an old card is no older instrument: Library's "Update all" leaves it)
    expect(olderPresets()).toEqual([]);
    expect(updatePreset(listed)!.put.structure).toBe(defStructure(form.def));
  });

  it('an old Overdrive effect preset loads onto a new drawer Overdrive with the row at its default', () => {
    const form = dcEffectForms().find((f) => f.name === 'Overdrive' && !f.legacy)!;
    const was = newPatch(DEFS);
    storePreset(was, insertAssembly(was, DEFS, structuredClone(form.before), 0, 0), 'Old OD');
    const p = newPatch(DEFS);
    const e = insertEffect(p, addDrawer(p, 'output'), entry('Overdrive').source);
    for (const m of shapes(p, e)) m.params.dc = 0;
    const listed = presetsOf(p, e).find((x) => x.name === 'Old OD')!;
    expect(applyPreset(p, e, listed)).toBe(true);
    expect(shapes(p, e).map((m) => m.params.dc)).toEqual([1]);
  });

  it('an old drawer preset (its Drive without the row) loads onto today\'s drawer: the card keeps its row, the switch as the preset\'s Drive had it', () => {
    const was = factory('Hera 6');
    withoutRow(driveOf(was));
    for (const m of shapes(was, driveOf(was))) m.params.drive = 7;
    storePreset(was, instrumentOf(was), 'Old Hot');
    const stored: Preset = userPresets()[0];
    expect(stored.fx?.some((f) => f.def.params.length === 4)).toBe(true);
    // on a drawer that still has the old Drive card, it is as made
    const same = presetsOf(was, instrumentOf(was)).find((x) => x.name === 'Old Hot')!;
    expect(same.older).toBeUndefined();
    // on today's, translated: the card keeps its dc row, off as the old Drive played
    const p = factory('Hera 6');
    const a = instrumentOf(p), drive = driveOf(p).id;
    const listed = presetsOf(p, a).find((x) => x.name === 'Old Hot')!;
    expect(listed.older?.tag).toBe('v1.33');
    expect(listed.older?.translation.defaulted.map((r) => r.label)).toEqual(['Drive dc']);
    expect(applyPreset(p, a, listed, true)).toBe(true);
    expect(driveOf(p).id).toBe(drive);
    expect(driveOf(p).params.map((r) => r.param)).toContain('dc');
    expect(shapes(p, driveOf(p)).map((m) => [m.params.drive, m.params.dc])).toEqual([[7, 0], [7, 0]]);
    expect(capturePreset(p, a, 'x').structure).toBe(listed.structure);
    // (Library's "Update all" offers it: its Drive is older than today's)
    expect(olderPresets().map((x) => x.name)).toContain('Old Hot');
  });
});

describe('the Drive by its own name in the + list', () => {
  it('the Waveshaper the Library calls Drive has a row "Drive", so "drive" finds it beside Overdrive', () => {
    expect(renamedModuleEffects(EFFECT_CATALOG).map((x) => [x.entry.name, x.type, x.module])).toEqual([['Drive', 'shape', 'Waveshaper']]);
  });
});
