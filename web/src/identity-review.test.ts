// SPDX-License-Identifier: GPL-3.0-only
// The PR #1559 review's findings as tests (build/translate-review/report.md): B1 a fork's presets never touch the
// original's, S1 an edit's map is exact with a voices cap, S3 the load names dropped rows, S4 the translation cache follows
// the stores, S5 the identity migration never loses data, S6 a fork's copy stays the fork, S7 release tags.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { insertAssembly, toDef, validateAssemblyDef, type AssemblyInst } from './assembly';
import {
  addUserPreset, deletePreset, fm1Refusal, forkInstrument, markSent, migrateUserPresets, olderLoadText, presetsOf, presetsOfStructure,
  PRESETS_BEFORE_IDENTITIES, renamePreset, replaceUserPresets, storePresetOf, userPresets, type ListedPreset,
} from './device-presets';
import { buildSelectedFactoryBank } from './factory-bank';
import './factory-presets';
import { currentVersion, instrumentOf, instrumentsStored, recordEdits, translate, versionsOf } from './instrument';
import LINEAGE from './preset-lineage.json';
import { DEFS } from './modules';
import { validatePatch, type Patch } from './patch';
import { rowOrder } from './structure';

const bank = buildSelectedFactoryBank();
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

let memory: Map<string, string>;
let refuse: ((k: string) => boolean) | null;
beforeEach(() => {
  memory = new Map();
  refuse = null;
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => memory.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (refuse?.(k)) throw new Error('QuotaExceededError');
      memory.set(k, v);
    },
    removeItem: (k: string) => void memory.delete(k),
  });
});

function factory(name: string, engine: string): { p: Patch; a: AssemblyInst } {
  const p = validatePatch(copy(bank.find((e) => e.name === name)!.patch), DEFS);
  return { p, a: p.assemblies!.find((x) => instrumentOf(p, x) === `f:${engine}`)! };
}

/** the original's "Velour" and a fork of Algo Four with its presets copied */
function forked(): { s: string; fork: string; p: Patch; a: AssemblyInst } {
  const o = factory('Algo Four', 'Algo Four');
  storePresetOf(o.p, o.a, 'Velour');
  const s = userPresets()[0].structure;
  const { p, a } = factory('Algo Four', 'Algo Four');
  const f = forkInstrument(p, a, 'My Algo', { copyPresets: true });
  return { s, fork: f.id, p, a };
}
const owners = (name: string, fork: string): string[] => userPresets().filter((x) => x.name === name).map((x) => (x.instrument === fork ? 'fork' : x.instrument!)).sort();

describe('B1: a fork\'s presets never touch the original\'s', () => {
  it('delete, rename and an undo step\'s drop act on the identity they are given', () => {
    const { s, fork } = forked();
    expect(owners('Velour', fork)).toEqual(['f:Algo Four', 'fork']);
    expect(deletePreset(s, 'Velour', fork)).toBe(true);
    expect(owners('Velour', fork)).toEqual(['f:Algo Four']);
    replaceUserPresets([{ structure: s, name: 'Velour', instrument: fork }], []);
    expect(owners('Velour', fork)).toEqual(['f:Algo Four']);
  });

  it('rename of the fork\'s leaves the original\'s; without an identity it means the original\'s', () => {
    const { s, fork } = forked();
    expect(renamePreset(s, 'Velour', 'Fork Velour', fork)).toBe(true);
    expect(owners('Fork Velour', fork)).toEqual(['fork']);
    expect(owners('Velour', fork)).toEqual(['f:Algo Four']);
    expect(deletePreset(s, 'Velour')).toBe(true);
    expect(owners('Fork Velour', fork)).toEqual(['fork']);
    replaceUserPresets([{ structure: s, name: 'Fork Velour' }], []);
    expect(owners('Fork Velour', fork)).toEqual(['fork']);
  });

  it('the FM-1 handing back VELOUR updates the original\'s, never a fork\'s copy', () => {
    const { s, fork } = forked();
    const vals = userPresets()[0].values.map((v, i, l) => (i < l.length - 4 ? v + 0.01 : v));
    addUserPreset(s, 'VELOUR', vals);
    const byOwner = Object.fromEntries(userPresets().filter((x) => x.name === 'Velour').map((x) => [x.instrument === fork ? 'fork' : 'orig', x.values[0]]));
    expect(byOwner.orig).toBeCloseTo(vals[0]);
    expect(byOwner.fork).not.toBeCloseTo(vals[0]);
    markSent(s, 'Velour', fork);
    expect(userPresets().filter((x) => x.instrument === fork).every((x) => x.forkCopy && !x.unsent)).toBe(true);
  });

  it('copies are never sent; a preset saved on the fork is, unless the FM-1 holds the original\'s of its name', () => {
    const { s, fork, p, a } = forked();
    const copyOf = userPresets().find((x) => x.instrument === fork && x.name === 'Velour')!;
    expect(fm1Refusal(copyOf, () => false)).toMatch(/copied when My Algo was made/);
    const original = userPresets().find((x) => x.instrument !== fork && x.name === 'Velour')!;
    expect(fm1Refusal(original, () => true)).toBeNull();
    storePresetOf(p, a, 'Velour');
    const saved = userPresets().find((x) => x.instrument === fork && x.name === 'Velour')!;
    expect(saved.forkCopy).toBeUndefined();
    expect(owners('Velour', fork)).toEqual(['f:Algo Four', 'fork']);
    expect(fm1Refusal(saved, () => true)).toBe('the FM-1 can\'t tell this fork\'s "Velour" from Algo Four\'s until 1.34 — rename it to send');
    expect(fm1Refusal(saved, () => false)).toBeNull();
    storePresetOf(p, a, 'Only Mine');
    const own = userPresets().find((x) => x.name === 'Only Mine')!;
    expect(own.structure).toBe(s);
    expect(fm1Refusal(own, () => true)).toBeNull();
  });
});

describe('S1: an edit of an instrument with a voices cap maps exactly', () => {
  for (const [name, engine] of [['Oracle V', 'Oracle V'], ['Cassia 1', 'Cassia 1']] as const) {
    it(`${name}: today's factory presets keep every value on the edited version`, () => {
      const { p, a } = factory(name, engine);
      const after = copy(p);
      const a1 = after.assemblies!.find((x) => x.id === a.id)!;
      a1.params.splice(a1.params.findIndex((r) => r.param !== 'voices'), 1);
      const [r] = recordEdits(p, after);
      const old = rowOrder(p, a), cur = rowOrder(after, a1);
      const today = currentVersion(`f:${engine}`)!;
      const presets = presetsOfStructure(today.structure).filter((x) => x.factory && x.values.length === today.rows!.length);
      expect(presets.length).toBeGreaterThan(0);
      for (const f of presets) {
        const t = translate(f.values, today.structure, r.to, `f:${engine}`)!;
        expect(t.rescaled).toEqual([]);
        cur.forEach((row, j) => expect(t.values[j]).toBe(f.values[old.findIndex((o) => o.module === row.module && o.param === row.param)]));
      }
    });
  }
});

describe('S3: loading a translated preset says what it lost', () => {
  it('names the dropped and defaulted rows, a few at most', () => {
    const o = { from: 'x', tag: 'v1.13', original: { structure: '00000000', name: 'A', values: [] }, translation: { values: [], how: 'map' as const, rescaled: [], dropped: [{ row: 0, label: 'Drive' }], defaulted: ['A', 'B', 'C', 'D', 'E'].map((label, row) => ({ row, label })) } };
    expect(olderLoadText(o)).toBe('made on v1.13: dropped Drive; defaulted A, B, C +2 more');
    expect(olderLoadText({ ...o, translation: { ...o.translation, dropped: [], defaulted: [] } })).toBe('made on v1.13, every row carried');
  });
});

describe('S4: the translations listed follow the stores', () => {
  it('a preset of another version re-translates once the identity records change', () => {
    const { p, a } = factory('Algo Four', 'Algo Four');
    storePresetOf(p, a, 'Pad');
    const after = copy(p);
    const a1 = after.assemblies!.find((x) => x.id === a.id)!;
    a1.params.splice(a1.params.findIndex((r) => r.param !== 'voices'), 1);
    recordEdits(p, after);
    const first = presetsOf(after, a1).find((x) => x.name === 'Pad') as ListedPreset;
    expect(first.older).toBeDefined();
    expect(presetsOf(after, a1).find((x) => x.name === 'Pad')).toStrictEqual(first);
    renamePreset(userPresets()[0].structure, 'Pad', 'Pad 2');
    expect(presetsOf(after, a1).map((x) => x.name)).toContain('Pad 2');
  });
});

describe('S5: the identity migration never loses data', () => {
  const raw = JSON.stringify([{ structure: '0badf00d', name: 'Good', values: [1] }, { structure: 'nope', name: 'Bad', values: [] }]);

  it('the backup failing leaves the store untouched and tries again next start', () => {
    memory.set('matryoshka.presets', raw);
    refuse = (k) => k === PRESETS_BEFORE_IDENTITIES;
    expect(migrateUserPresets()).toBeNull();
    expect(memory.get('matryoshka.presets')).toBe(raw);
    expect(instrumentsStored()).toBe(false);
    refuse = null;
    expect(migrateUserPresets()).toBe(1);
    expect(memory.get(PRESETS_BEFORE_IDENTITIES)).toBe(raw);
    expect(JSON.parse(memory.get('matryoshka.presets')!)).toEqual([{ structure: '0badf00d', name: 'Good', values: [1], instrument: 's:0badf00d' }, { structure: 'nope', name: 'Bad', values: [] }]);
    expect(instrumentsStored()).toBe(true);
  });

  it('a save keeps the entries it cannot read', () => {
    memory.set('matryoshka.presets', raw);
    const { p, a } = factory('Algo Four', 'Algo Four');
    storePresetOf(p, a, 'New');
    expect(JSON.parse(memory.get('matryoshka.presets')!).map((x: { name: string }) => x.name).sort()).toEqual(['Bad', 'Good', 'New']);
  });
});

describe('S6: a fork stays the fork through copy, paste and the Library', () => {
  it('its definition carries the identity, a paste takes it, a file keeps it', () => {
    const { p, a } = factory('Algo Four', 'Algo Four');
    const f = forkInstrument(p, a, 'Mine', { copyPresets: false });
    const def = validateAssemblyDef(copy(toDef(p, a)), DEFS);
    expect(def.instrument).toBe(f.id);
    const into = factory('Algo Four', 'Algo Four').p;
    const pasted = insertAssembly(into, DEFS, def, 0, 0);
    expect(instrumentOf(into, pasted)).toBe(f.id);
    expect(toDef(p, a, true).instrument).toBeUndefined();
  });
});

describe('S7: version tags are releases', () => {
  it('every factory version shows the release that first shipped it; the user\'s own an edit number', () => {
    for (const engine of Object.keys((LINEAGE as unknown as { engines: Record<string, unknown> }).engines)) {
      for (const v of versionsOf(`f:${engine}`)) expect(`${engine} ${v.tag}`).toMatch(/ v\d+\.\d+$/);
    }
    const { p, a } = factory('Algo Four', 'Algo Four');
    const after = copy(p);
    const a1 = after.assemblies!.find((x) => x.id === a.id)!;
    a1.params.splice(0, 1);
    const [r] = recordEdits(p, after);
    expect(versionsOf('f:Algo Four').find((v) => v.structure === r.to)?.tag).toBe('edit 1');
  });
});
