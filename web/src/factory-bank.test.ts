// SPDX-License-Identifier: GPL-3.0-only
import { describe, expect, it } from 'vitest';
import { buildFactoryBank, buildSelectedFactoryBank, factoryFile, factoryFxAudit, SC_OUT_KITS, scOutAside, selectedFactoryNames, selectedFactoryProfile, shippedFactoryBank } from './factory-bank';
import { FACTORY_KITS, withKitPatterns } from './factory-kit-patterns';
import { applyFactoryLayout } from './factory-layout';
import SOURCE from '../factory/bank.json';
import { assemblyById, drawers, rackOf, type AssemblyInst } from './assembly';
import type { FxStageKind } from './fx-legacy';
import { EXAMPLE_PRESETS, factoryShape, FM1_PRESETS, PRESETS, shapeOf } from './presets';
import type { Patch } from './patch';

const OMIT_ALL: readonly FxStageKind[] = ['drive', 'chorus', 'delay', 'reverb'];
const patchOf = (name: string, bank = buildFactoryBank()): Patch => bank.find(entry => entry.name === name)!.patch;

describe('hardware candidate measurement profiles', () => {

  it('unions measured omissions with interface effects and leaves original auxiliary mono voices alone', () => {
    const p = patchOf('Hera 4', buildFactoryBank({ 'Hera 4': { voices: 3, omit: ['delay', 'reverb', 'delay'] } }));
    expect(p.modules.filter(m => m.type === 'alloc').map(m => m.params.voices)).toEqual([3, 1]);
    expect(rackOf(p).effects.map(e => assemblyById(p, e.asm)!.label)).toEqual(['Drive']);
  });


  it.each([0, 1, 2, 2.5, 6, NaN, Infinity])('rejects an invalid Oracle V voice request %s', voices => {
    expect(() => buildFactoryBank({ 'Oracle V': { voices } })).toThrow(/voices/);
  });

  it.each([1, 2])('allows the owner-approved Expander S reduction to %s without relaxing other engines', voices => {
    const p = patchOf('Expander S', buildFactoryBank({ 'Expander S': { voices, omit: OMIT_ALL } }));
    expect(p.modules.find(m => m.type === 'alloc')!.params.voices).toBe(voices);
    expect(() => buildFactoryBank({ 'Io 4': { voices } })).toThrow(/voices/);
  });

  it('rejects mono conversion, protected drum/drone changes and non-candidate names', () => {
    expect(() => buildFactoryBank({ 'Monolith D': { voices: 3 } })).toThrow(/voices/);
    expect(() => buildFactoryBank({ '808 Kit': { voices: 3 } })).toThrow(/protected/);
    expect(() => buildFactoryBank({ '808 Kit': { omit: ['reverb'] } })).toThrow(/protected/);
    expect(() => buildFactoryBank({ '808 Kit': { drumRack: true, voices: 3 } })).toThrow(/protected/);
    expect(() => buildFactoryBank({ '8 Lire': { omit: ['reverb'] } })).toThrow(/protected/);
    expect(() => buildFactoryBank({ '8 Lire': { drumRack: true } })).toThrow(/drum kit/);
    expect(() => buildFactoryBank({ '909 Kit': { drawer: ['shape'], drumRack: true } })).toThrow(/protected/);
    expect(() => buildFactoryBank({ '909 Kit': { drawer: ['shape'], voices: 3 } })).toThrow(/protected/);
    expect(() => buildFactoryBank({ '8 Lire': { drawer: ['shape'] } })).toThrow(/drum kit/);
    expect(() => buildFactoryBank({ 'Hera 4': { drumRack: true } })).toThrow(/drum kit/);
    expect(() => buildFactoryBank({ Init: { voices: 3 } })).toThrow(/Unknown factory candidate/);
    expect(() => buildFactoryBank({ 'Hera 4': { harmonizer: 'removed' } })).toThrow(/monophonic/);
    expect(() => buildFactoryBank({ 'Hera 4': { bankName: 'Oracle V' } })).toThrow(/unique/);
  });

  it('keeps the unselected allocation and fresh copies after building or editing measured variants', () => {
    const original = patchOf('Expander S');
    const variant = patchOf('Expander S', buildFactoryBank({ 'Expander S': { voices: 3, omit: OMIT_ALL } }));
    expect(variant.modules.find(m => m.type === 'alloc')!.params.voices).toBe(3);
    expect(variant.assemblies!.flatMap(a => a.params).find(row => row.param === 'voices')!.top).toBe(3);
    variant.modules[0].params.tempo = 12;
    expect(patchOf('Expander S')).toEqual(original);
    const opened = FM1_PRESETS['Expander S']();
    opened.modules[0].params.tempo = 13;
    expect(FM1_PRESETS['Expander S']().modules[0].params.tempo).not.toBe(13);
  });

});

describe('owner-selected factory defaults', () => {
  const bank = Object.entries(FM1_PRESETS).map(([name, make]) => ({ name, patch: make() }));

  it('exposes the selected names in order, with examples only in the editor', () => {
    expect(Object.keys(FM1_PRESETS)).toEqual(selectedFactoryNames);
    for (const name of Object.keys(EXAMPLE_PRESETS)) {
      expect(FM1_PRESETS[name]).toBeUndefined();
      expect(PRESETS[name]).toBe(EXAMPLE_PRESETS[name]);
    }
    expect(FM1_PRESETS['Hera 4']).toBeUndefined();
    expect(PRESETS['Hera 4']).toBeUndefined();
    expect(factoryShape('Hera 4')).toBeUndefined();
    expect(factoryShape('Hera 6')).toBe(shapeOf(FM1_PRESETS['Hera 6']()));
  });

  it('uses the selected graphs unchanged in browser defaults and generated numeric files', () => {
    expect(bank).toEqual(buildSelectedFactoryBank());
    const generated = import.meta.glob<Patch>('../presets/[0-9]*.json', { eager: true, import: 'default' });
    expect(Object.keys(generated).sort()).toEqual(bank.map(({ name }, index) => `../presets/${factoryFile(index, name)}`).sort());
    for (const [index, { name, patch }] of bank.entries()) {
      expect(generated[`../presets/${factoryFile(index, name)}`], name).toEqual(patch);
      expect(patch.name).toBe(name);
    }
  });

  it('preserves protected patches byte for byte and sets only the selected melodic Outputs', () => {
    const protectedEntries = SOURCE.filter(entry => !factoryFxAudit.some(audit => audit.name === entry.name));
    expect(bank).toHaveLength(SOURCE.length);
    expect(bank.map(entry => entry.name)).toEqual(SOURCE.map(entry => selectedFactoryProfile[entry.name]?.bankName ?? entry.name));
    // (the patches of UNSHIPPED_PATTERNS ship without their patterns: the shipped bank is the full one without them, and
    // the full one holds the protected patches to their source)
    const full = buildSelectedFactoryBank({ full: true });
    expect(bank).toEqual(shippedFactoryBank(full));
    for (const source of protectedEntries) {
      // (a drum kit with a pattern set, D-829: its source plus those patterns, links and songs, nothing else; D-1053, D-1055;
      // a kit of SC_OUT_KITS that plus SC OUT, taken out again here, D-1241. Its top-level cards sit where Tidy lays them
      // out, D-1458)
      const kit = FACTORY_KITS.some(k => k.patch === source.name);
      const original = structuredClone(kit ? withKitPatterns(structuredClone(source.patch) as unknown as Patch) : source.patch as unknown as Patch);
      applyFactoryLayout(original, selectedFactoryProfile[source.name]?.bankName ?? source.name);
      const built = patchOf(source.name, full);
      const held = SC_OUT_KITS[source.name] ? scOutAside(built) : built;
      expect(held, `${source.name}: SC OUT as withScOut makes it`).not.toBeNull();
      if (!selectedFactoryProfile[source.name]) {
        expect(held).toEqual(original);
        continue;
      }
      // (a drum kit with the factory FX: every module and cable of the kit as it was, but the Output's, which the chain now
      // feeds; the kit's assemblies as they were but for its FX drawer; every effect bypassed; FX finds the drawer, the
      // other buttons as they were; owner 2026-11-19, D-1200; #1214; the 909 Kit's drawer of the 1.27 forms, D-1055)
      expect(selectedFactoryProfile[source.name].drumRack ?? !!selectedFactoryProfile[source.name].drawer).toBe(true);
      const p = held!;
      const output = original.modules.find(m => m.type === 'output')!.id;
      for (const m of original.modules) expect(p.modules.find(x => x.id === m.id), `${source.name} ${m.id}`).toEqual(m);
      for (const c of original.cables.filter(c => c.to.module !== output)) expect(p.cables).toContainEqual(c);
      const drawerIds = new Set(drawers(p).map(d => d.id));
      const withoutDrawer = (a: AssemblyInst): AssemblyInst => {
        const children = a.children?.filter(c => !drawerIds.has(c));
        return { ...a, children: children?.length ? children : undefined };
      };
      expect((p.assemblies ?? []).slice(0, original.assemblies?.length ?? 0).map(withoutDrawer)).toEqual((original.assemblies ?? []).map(withoutDrawer));
      const effects = rackOf(p).effects;
      expect(effects.length, source.name).toBeGreaterThan(0);
      for (const e of effects) for (const id of e.targets) expect(p.modules.find(m => m.id === id)!.bypass).toBe(true);
    }
    for (const [name, options] of Object.entries(selectedFactoryProfile)) if (options.outputLevel !== undefined) {
      expect(factoryFxAudit.some(audit => audit.name === name), name).toBe(true);
      expect(patchOf(options.bankName ?? name, bank).modules.find(module => module.type === 'output')!.params.level, name).toBe(options.outputLevel);
    }
  });

  it.each(factoryFxAudit.map(audit => audit.name))('retains selected voices and keeps added FX bypassed for %s', sourceName => {
    const options = selectedFactoryProfile[sourceName];
    const p = patchOf(options?.bankName ?? sourceName, bank);
    const source = SOURCE.find(entry => entry.name === sourceName)!.patch as unknown as Patch;
    for (const m of p.modules.filter(m => m.type === 'alloc')) {
      const original = source.modules.find(o => o.id === m.id)!.params.voices;
      expect(m.params.voices, `${sourceName} alloc ${m.id}`).toBe(options?.voices !== undefined && original > 1 ? options.voices : original);
    }
    for (const e of rackOf(p).effects) {
      for (const id of e.targets) expect(p.modules.find(m => m.id === id)!.bypass).toBe(true);
    }
    if (options?.harmonizer === 'removed') expect(p.modules.some(m => m.type === 'harm')).toBe(false);
    else expect(p.modules.find(m => m.type === 'harm')!.bypass).toBe(true);
    expect(p.modules.find(m => m.type === 'arp')!.bypass).toBe(true);
    const audit = factoryFxAudit.find(entry => entry.name === sourceName)!;
    for (const effect of audit.existingFx) for (const id of effect.kernels) {
      const original = source.modules.find(m => m.id === id)!;
      expect(p.modules.find(m => m.id === id)!.params).toEqual(original.params);
      expect(p.modules.find(m => m.id === id)!.bypass).toEqual('bypass' in original ? original.bypass : undefined);
    }
  });


  it.each(['Wanderer', 'Vernon 100', 'Canvas'])('does not alter original articulation or DSP parameters for %s', name => {
    const p = patchOf(name, bank);
    const source = SOURCE.find(entry => entry.name === name)!.patch;
    for (const m of source.modules) expect(p.modules.find(candidate => candidate.id === m.id)!.params).toEqual(m.params);
    const ids = new Set(source.modules.filter(m => !['fm1', 'arp', 'harm', 'steps', 'output'].includes(m.type)).map(m => m.id));
    expect(p.cables.filter(c => ids.has(c.from.module) && ids.has(c.to.module)))
      .toEqual(source.cables.filter(c => ids.has(c.from.module) && ids.has(c.to.module)));
  });
});
