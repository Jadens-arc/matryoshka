// SPDX-License-Identifier: GPL-3.0-only
// What the page no longer works out as it loads (1.5.1): the factory patches built when first opened, the picker's chips worked
// out when shown, the factory presets made per structure, the structure labels found in one pass. Each gives what the eager
// computation gave, for factory and relocated community patches.
import { beforeEach, describe, expect, it } from 'vitest';
import { FACTORY } from './assemblies';
import { rowTargets, toDef, type AssemblyDef } from './assembly';
import { openableGroups } from './catalog';
import { presetsOfStructure, type Preset } from './device-presets';
import { factoryPresets, factoryRackPresets, communityEnginePresets } from './factory-presets';
import { DEFS } from './modules';
import { validatePatch, type Patch } from './patch';
import { deviceBudget } from './patchbin';
import { factoryShape, FM1_PRESETS, PRESETS, shapeOf } from './presets';
import { relocatedPatches } from './community-factory';
import { buildSelectedFactoryBank } from './factory-bank';
import { chipOf, chipOfBudget } from './sandbox';
import { defRowOrder, defStructure, defStructureAndOrder, fnv, rowOrder, structureAndRows, structureOf } from './structure';

const mem = new Map<string, string>();
beforeEach(() => {
  mem.clear();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  };
});

/** Eager selected defaults and preserved originals remain separate sources, even with matching names. */
const FM1 = buildSelectedFactoryBank().map(({ patch }) => patch);
const ORIGINALS = Object.values(import.meta.glob<unknown>('../community/factory/*.json', { eager: true, import: 'default' })).map(raw => validatePatch(structuredClone(raw), DEFS));
const ALL = [...FM1, ...ORIGINALS];

describe('factory patches built when first opened', () => {
  it('builds each patch with the content the eager check produced', () => {
    for (const p of FM1) expect(PRESETS[p.name](), p.name).toEqual(p);
    for (const p of ORIGINALS) expect(relocatedPatches[p.name](), p.name).toEqual(p);
  });

  it('gives a fresh copy each time', () => {
    const a = PRESETS.Init();
    a.modules[0].x += 1;
    expect(PRESETS.Init()).not.toEqual(a);
  });

  it('reads each shape from the file as the built patch has it (the morph picker builds only patches of the open shape)', () => {
    for (const [name, make] of Object.entries(PRESETS)) expect(factoryShape(name), name).toBe(shapeOf(make()));
  });
});

describe('the Open picker\'s chips', () => {
  it('are what the patch’s budget says, for every factory patch, asked once or again', () => {
    const items = openableGroups().find((g) => g.label === 'Factory patches')!.items;
    expect(items.map((o) => o.name)).toEqual(Object.keys(FM1_PRESETS));
    for (const o of items) {
      const want = chipOfBudget(deviceBudget(ALL.find((p) => p.name === o.name)!));
      expect(o.chip(), o.name).toEqual(want);
      expect(o.chip(), o.name).toEqual(want);
      expect(chipOf(PRESETS[o.name]()), o.name).toEqual(want);
    }
  });

  it('follow a patch\'s content: an edited copy gets its own chip', () => {
    const p = PRESETS.Init();
    const before = chipOf(p);
    p.modules.push(...ALL.find((x) => !chipOf(x).fits)!.modules.map((m, i) => ({ ...m, id: 1000 + i })));
    expect(chipOf(p)).toEqual(chipOfBudget(deviceBudget(p)));
    expect(chipOf(PRESETS.Init())).toEqual(before);
  });
});

/** the structure labels as worked out before 1.5.1 (every cable scanned for every module, every round) */
function oldLabels(def: AssemblyDef): Map<number, string> {
  const depth = new Map<number, number>();
  const nested = def.assemblies ?? [];
  const parent = new Map<number, number>();
  for (const n of nested) for (const c of n.children ?? []) parent.set(c, n.id);
  const levels = (id: number): number => { let k = 1; for (let x = parent.get(id); x !== undefined; x = parent.get(x)) k++; return k; };
  for (const n of nested) for (const m of n.modules) depth.set(m, levels(n.id));
  const rows = new Map<number, string[]>();
  for (const r of def.params) for (const t of rowTargets(r)) rows.set(t.module, [...(rows.get(t.module) ?? []), t.param]);
  let lab = new Map(def.modules.map((m) => [m.id, `${m.type}|${depth.get(m.id) ?? 0}|${[...(rows.get(m.id) ?? [])].sort().join(',')}`]));
  for (let k = 0; k < 4; k++) {
    const next = new Map<number, string>();
    for (const m of def.modules) {
      const outs = def.cables.filter((c) => c.from.module === m.id).map((c) => `>${c.from.port}:${c.to.port}:${lab.get(c.to.module)}`);
      const ins = def.cables.filter((c) => c.to.module === m.id).map((c) => `<${c.to.port}:${c.from.port}:${lab.get(c.from.module)}`);
      next.set(m.id, fnv([lab.get(m.id), ...outs.sort(), ...ins.sort()].join(';')));
    }
    lab = next;
  }
  return lab;
}
function oldStructure(def: AssemblyDef): string {
  const lab = oldLabels(def);
  const mods = def.modules.map((m) => `${m.type}:${lab.get(m.id)}`).sort();
  const cables = def.cables.map((c) => `${lab.get(c.from.module)}.${c.from.port}>${lab.get(c.to.module)}.${c.to.port}`).sort();
  const nests = (def.assemblies ?? []).map((n) => n.modules.map((id) => lab.get(id)).sort().join(',')).sort();
  const rows = def.params.map((r) => rowTargets(r).map((t) => `${lab.get(t.module)}.${t.param}`).join('+')).sort();
  return fnv([mods.join(' '), cables.join(' '), nests.join(' / '), rows.join(' ')].join('#'));
}
function oldRowOrder(def: AssemblyDef): number[] {
  const lab = oldLabels(def);
  const pos = new Map(def.modules.map((m, i) => [m.id, i]));
  return def.params.map((_, i) => i).sort((i, j) => {
    const a = def.params[i], b = def.params[j];
    const la = `${lab.get(a.module)}.${a.param}`, lb = `${lab.get(b.module)}.${b.param}`;
    return la < lb ? -1 : la > lb ? 1 : (pos.get(a.module)! - pos.get(b.module)!);
  });
}

describe('structure fingerprints and row orders', () => {
  it('are the same as before for every factory assembly and every assembly of a factory patch or XL', () => {
    // (an instrument's structure leaves its FX drawer out: toDef's `base`)
    const defs = [...FACTORY, ...ALL.flatMap((p) => (p.assemblies ?? []).filter((a) => !a.drawer).map((a) => toDef(p, a, true)))];
    expect(defs.length).toBeGreaterThan(100);
    for (const d of defs) {
      const want = { structure: oldStructure(d), order: oldRowOrder(d) };
      expect(defStructureAndOrder(d), d.name).toEqual(want);
      expect(defStructure(d), d.name).toBe(want.structure);
      expect(defRowOrder(d), d.name).toEqual(want.order);
    }
    for (const p of ALL) for (const a of p.assemblies ?? []) expect(structureAndRows(p, a)).toEqual({ structure: structureOf(p, a), rows: rowOrder(p, a) });
  });
});

describe('factory presets made per structure', () => {
  it('give each structure what the one eager list gave it', () => {
    // Factory card sounds, selected rack sounds, then unique Community-only sounds.
    const fm1 = factoryPresets();
    const seen = new Set(fm1.map((p) => p.structure));
    const communityOnly = Object.values(communityEnginePresets()).flat().filter((p) => !seen.has(p.structure));
    const old: Preset[] = [...fm1, ...factoryRackPresets(), ...communityOnly.filter((p, i) => communityOnly.findIndex((q) => q.structure === p.structure && q.name === p.name) === i)];
    const structures = new Set(old.map((p) => p.structure));
    expect(structures.size).toBeGreaterThan(10);
    for (const s of [...structures, '00000000']) expect(presetsOfStructure(s), s).toEqual(old.filter((p) => p.structure === s).map((p) => ({ ...p, factory: true })));
  });
});

describe('patch check', () => {
  it('drops a repeated cable and keeps the first', () => {
    const p = PRESETS.Init();
    const n = p.cables.length;
    expect(n).toBeGreaterThan(0);
    const again = validatePatch(JSON.parse(JSON.stringify({ ...p, cables: [...p.cables, ...p.cables.map((c) => structuredClone(c))] })), DEFS);
    expect(again.cables.length).toBe(n);
    expect(again.cables).toEqual(p.cables);
  });
});
