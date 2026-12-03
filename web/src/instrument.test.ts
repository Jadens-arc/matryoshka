// SPDX-License-Identifier: GPL-3.0-only
// Instrument identity and versions (instrument.ts; docs/ledger/patches-and-presets.md D-1650 to D-1657).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssemblyInst } from './assembly';
import { archivedOriginals } from './community-factory';
import {
  applyPreset, capturePreset, currentValues, exportPresets, forkInstrument, importPresets, migrateUserPresets, olderPresets,
  presetsFor, presetsOf, PRESETS_BEFORE_IDENTITIES, REPLACED_MAX, replacedPresets, storePresetOf, updateClash, updatePreset,
  updatePresets, userPresets, type ListedPreset, type Preset,
} from './device-presets';
import { buildSelectedFactoryBank } from './factory-bank';
import { factoryPresets } from './factory-presets';
import { removeEffect } from './fx-drawer';
import { drawerScope } from './fx-preset';
import { drawerPresetInfo } from './fx-preset-format';
import {
  currentVersion, identityOf, importInstruments, instrument, instrumentOf, isOlder, recordEdit, recordEdits, translate,
  presetVersion, translatePreset, versionOf, versionsOf,
} from './instrument';
import LINEAGE from './preset-lineage.json';
import { migrateValues, PRESET_MIGRATIONS } from './preset-migrate';
import { DEFS } from './modules';
import { validatePatch, type Patch } from './patch';
import { DUCK_NAME } from './factory-duck';
import { structureOf } from './structure';

const ENGINES = (LINEAGE as unknown as { engines: Record<string, { structure: string; since?: string; rows: [string, string, number][] }[]> }).engines;
const bank = buildSelectedFactoryBank();
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

let memory: Map<string, string>;
beforeEach(() => {
  memory = new Map();
  vi.stubGlobal('localStorage', { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, v), removeItem: (k: string) => void memory.delete(k) });
});

/** a factory patch of today's bank and its first assembly of `engine`'s identity */
function factory(name: string, engine: string): { p: Patch; a: AssemblyInst } {
  const p = validatePatch(copy(bank.find((e) => e.name === name)!.patch), DEFS);
  return { p, a: p.assemblies!.find((x) => instrumentOf(p, x) === `f:${engine}`)! };
}
/** an archived Community original ("Algo Four v1.13") and its engine */
function archived(title: string): { p: Patch; a: AssemblyInst } {
  const p = archivedOriginals().find((o) => o.title === title)!.patch();
  return { p, a: p.assemblies!.find((x) => !x.drawer && identityOf(structureOf(p, x)).startsWith('f:'))! };
}
const initOf = (s: string): number[] => factoryPresets().find((p) => p.structure === s && p.name === 'Init')!.values;
/** values of an engine's earlier structure: each row a value inside its range that is not its Init */
const someValues = (rows: [string, string, number][]): number[] => rows.map((_, i) => (i % 2 ? 0 : 0.25));

describe('factory lineage (D-1655: every released structure joins its factory instrument)', () => {
  it('every structure of every factory engine is a version of that engine, oldest first, today\'s current', () => {
    for (const [engine, list] of Object.entries(ENGINES)) {
      const vs = versionsOf(`f:${engine}`);
      expect(vs.map((v) => v.structure), engine).toEqual(list.map((e) => e.structure));
      expect(vs.filter((v) => v.current).map((v) => v.structure), engine).toEqual([list[list.length - 1].structure]);
      for (const e of list) expect(identityOf(e.structure), `${engine} ${e.structure}`).toBe(`f:${engine}`);
      list.slice(0, -1).forEach((e) => expect(isOlder(`f:${engine}`, e.structure)).toBe(true));
    }
  });

  it('every earlier factory structure translates to today\'s by its map, exactly (D-1652, D-865)', () => {
    let mapped = 0;
    for (const [engine, list] of Object.entries(ENGINES)) {
      const today = list[list.length - 1].structure;
      for (const e of list.slice(0, -1)) {
        const vals = someValues(e.rows);
        const t = translate(vals, e.structure, today)!;
        expect(t, `${engine} ${e.structure}`).not.toBeNull();
        expect(t.values).toHaveLength(list[list.length - 1].rows.length);
        const m = PRESET_MIGRATIONS[e.structure];
        expect(m, `${engine} ${e.structure} has a map`).toBeDefined();
        mapped++;
        expect(t.how).toBe('map');
        expect(t.values, `${engine} ${e.structure}`).toEqual(migrateValues(m, vals, initOf(today)));
        // (every row of today's took a value: a carried one, or its default)
        expect(t.values.every(Number.isFinite)).toBe(true);
      }
    }
    expect(mapped).toBeGreaterThan(55);
  });

  it('the 909 refit (D-1055): the lean card\'s shared knobs keep their values, the mix levels move the voices\' levels, the new voices take Init', () => {
    const list = ENGINES['909 kit'];
    const lean = list[0], today = list[list.length - 1];
    const vals = lean.rows.map((_, i) => 0.1 + i / 100);
    const t = translate(vals, lean.structure, today.structure)!;
    expect(t.how).toBe('map');
    // (the kick's tune, a coarse row, is a knob of both)
    const coarse = lean.rows.findIndex((r) => r[0].endsWith('.coarse'));
    expect(t.values).toContain(vals[coarse]);
    for (const d of t.defaulted) expect(t.values[d.row]).toBe(initOf(today.structure)[d.row]);
    // (the three mix levels set the voices' own levels; the lean card's inner rows go)
    expect(t.dropped.map((d) => d.label)).not.toEqual(expect.arrayContaining(['kick']));
    expect(t.dropped.map((d) => d.label)).toEqual(expect.arrayContaining(['drive', 'snare tail', 'cowbell']));
  });

  it('a translation walks a map backwards too: today\'s preset on an earlier version', () => {
    const list = ENGINES['Algo Four'];
    const today = list[list.length - 1].structure, before = list[1].structure;
    const back = translate(initOf(today), today, before)!;
    expect(back.values).toHaveLength(list[1].rows.length);
    const again = translate(back.values, before, today)!;
    // (each row the map copies comes back as it was)
    PRESET_MIGRATIONS[before].rows.forEach((op, k) => { if (typeof op === 'number' && op >= 0) expect(again.values[k]).toBe(initOf(today)[k]); });
  });
});

describe('the archived Community originals (D-1655, D-1247)', () => {
  it('"Monolith D v1.13" is today\'s Monolith D version: its presets load exactly there', () => {
    const { p, a } = archived('Monolith D v1.13');
    expect(instrumentOf(p, a)).toBe('f:Monolith D');
    const mine = storePresetOf(p, a, 'Grit').put;
    const t = factory('Monolith D', 'Monolith D');
    expect(structureOf(t.p, t.a)).toBe(structureOf(p, a));
    const listed = presetsOf(t.p, t.a).find((x) => x.name === 'Grit')!;
    expect(listed.older).toBeUndefined();
    expect(listed.values).toEqual(mine.values);
  });

  it('a preset made on "Algo Four v1.13" loads on today\'s Algo Four, flagged as made on v1.13 (the owner\'s case, D-1650)', () => {
    const old = archived('Algo Four v1.13');
    expect(instrumentOf(old.p, old.a)).toBe('f:Algo Four');
    const v = versionOf('f:Algo Four', structureOf(old.p, old.a))!;
    expect([v.tag, v.current, isOlder('f:Algo Four', v.structure)]).toEqual(['v1.13', false, true]);
    const made = capturePreset(old.p, old.a, 'Velour Bass');
    storePresetOf(old.p, old.a, 'Velour Bass');
    const now = factory('Algo Four', 'Algo Four');
    const listed = presetsOf(now.p, now.a).find((x) => x.name === 'Velour Bass')!;
    expect(listed.older).toMatchObject({ from: v.structure, tag: 'v1.13' });
    expect(listed.values).toEqual(migrateValues(PRESET_MIGRATIONS[v.structure], made.values, initOf(structureOf(now.p, now.a))));
    expect(applyPreset(now.p, now.a, listed)).toBe(true);
    expect(currentValues(now.p, now.a)).toEqual(listed.values);
    expect(now.a.preset).toBe('Velour Bass');
    // (kept as made, D-1654)
    expect(userPresets().find((x) => x.name === 'Velour Bass')).toMatchObject({ structure: v.structure, instrument: 'f:Algo Four' });
    // and it is still exact on the original
    expect(presetsOf(old.p, old.a).find((x) => x.name === 'Velour Bass')!.older).toBeUndefined();
  });
});

describe('Hera 6 with and without Duck (D-1244)', () => {
  it('is one instrument version either way, and its FX drawer presets list on both', () => {
    const duck = factory('Hera 6', 'Hera 4');
    const without = factory('Hera 6', 'Hera 4');
    const d = drawerScope(without.p, without.a)!.effects.find((e) => e.label === DUCK_NAME || e.name === DUCK_NAME)!;
    removeEffect(without.p, d.id);
    expect(structureOf(without.p, without.a)).toBe(structureOf(duck.p, duck.a));
    expect(instrumentOf(without.p, without.a)).toBe('f:Hera 4');
    storePresetOf(without.p, without.a, 'No Duck');
    const listed = presetsOf(duck.p, duck.a).find((x) => x.name === 'No Duck')!;
    expect(listed.older).toBeUndefined();
    expect(drawerPresetInfo(listed)?.baseStructure).toBe(structureOf(duck.p, duck.a));
  });

  it('an FX drawer preset of an earlier Hera version translates its instrument rows, keeps its effects and loads', () => {
    const { p, a } = factory('Hera 6', 'Hera 4');
    const today = structureOf(p, a), before = ENGINES['Hera 4'][0].structure;
    const made = capturePreset(p, a, 'Old Hera');
    const back = translatePreset(made, before)!;
    expect(drawerPresetInfo(back.preset)?.baseStructure).toBe(before);
    const n = made.values.length, base = ENGINES['Hera 4'][1].rows.length;
    // (the effects' part is the same)
    expect(back.preset.values.slice(-(n - base) , -4)).toEqual(made.values.slice(base, -4));
    memory.set('matryoshka.presets', JSON.stringify([{ ...back.preset, instrument: 'f:Hera 4' }]));
    const listed = presetsOf(p, a).find((x) => x.name === 'Old Hera')!;
    expect(listed.older?.from).toBe(before);
    expect(drawerPresetInfo(listed)?.baseStructure).toBe(today);
    expect(applyPreset(p, a, listed, true)).toBe(true);
  });
});

describe('translation by names, rescaling, defaults and dropped rows (D-1652, D-1653)', () => {
  const rec = {
    id: 's:aaaaaaaa', name: 'Mine', versions: [
      { structure: 'aaaaaaaa', at: 1, rows: [['xfilt#1.cutoff', 'cutoff', 20, 20000, 1000, 0], ['xamp#2.gain', 'level', 0, 1, 0.5, 1], ['xlfo#3.rate', 'rate', 0, 10, 1, 2]] },
      { structure: 'bbbbbbbb', at: 2, rows: [['yfilt#1.cutoff', 'cutoff', 0, 1, 0.5, 0], ['xamp#2.gain', 'level', 0, 1, 0.8, 1], ['xenv#4.a', 'attack', 0, 1, 0.01, 2]] },
    ],
  };

  it('rows are matched by name where no map joins two versions; a range that changed is rescaled', () => {
    expect(importInstruments([rec])).toBe(1);
    const t = translate([10010, 0.3, 4], 'aaaaaaaa', 'bbbbbbbb', 's:aaaaaaaa')!;
    expect(t.how).toBe('names');
    expect(t.values[0]).toBeCloseTo(0.5);
    expect(t.values[1]).toBe(0.3);
    expect(t.values[2]).toBe(0.01);
    expect(t.rescaled).toEqual([{ row: 0, label: 'cutoff' }]);
    expect(t.defaulted).toEqual([{ row: 2, label: 'attack' }]);
    expect(t.dropped).toEqual([{ row: 2, label: 'rate' }]);
  });

  it('by names a stepped row carries only onto the same parameter and choices; a semitone tune on an octave Selector, or an amount 0..4 on a -4..4 one, takes its default (S2)', () => {
    importInstruments([{
      id: 's:cccccccc', name: 'Mono', versions: [
        { structure: 'cccccccc', at: 1, rows: [['osc#1.coarse', 'range', -48, 48, 0, 0], ['ladder#2.cvamt', 'contour', 0, 4, 2, 1], ['osc#1.wave', 'wave', 0, 5, 2, 2], ['ladder#2.res', 'emphasis', 0, 1, 0.2, 3]] },
        { structure: 'dddddddd', at: 2, rows: [['select#3.pos', 'range', 1, 8, 4, 0], ['scale#4.gain', 'contour', -4, 4, 1, 1], ['osc#5.wave', 'wave', 0, 5, 2, 2], ['filter#6.res', 'emphasis', 0, 1, 0.2, 3]] },
      ],
    }]);
    const t = translate([-12, 0, 3, 0.7], 'cccccccc', 'dddddddd', 's:cccccccc')!;
    expect(t.how).toBe('names');
    // range: the Selector's init, not -12 semitones rescaled onto positions; contour 0 stays the default, not -4
    expect(t.values).toEqual([4, 1, 3, 0.7]);
    expect(t.defaulted).toEqual([{ row: 0, label: 'range' }, { row: 1, label: 'contour' }]);
    expect(t.dropped).toEqual([{ row: 0, label: 'range' }, { row: 1, label: 'contour' }]);
  });

  it('a preset of more values than its version has rows is not translated', () => {
    importInstruments([rec]);
    expect(translate([1, 2, 3, 4], 'aaaaaaaa', 'bbbbbbbb', 's:aaaaaaaa')).toBeNull();
  });
});

describe('structural edits (D-1651: identity sticks; exact maps)', () => {
  it('removing a card row makes a new version of the factory instrument with an exact map; its presets stay listed', () => {
    const before = factory('Algo Four', 'Algo Four');
    const after = copy(before.p);
    const a = after.assemblies!.find((x) => x.id === before.a.id)!;
    const gone = a.params.splice(3, 1)[0];
    storePresetOf(before.p, before.a, 'Kept');
    const [r] = recordEdits(before.p, after);
    expect(r).toMatchObject({ instrument: 'f:Algo Four', from: structureOf(before.p, before.a), to: structureOf(after, a), added: [] });
    expect(r.dropped.map((d) => d.label)).toEqual([gone.label || gone.param]);
    expect(a.instrument).toBe('f:Algo Four');
    expect(identityOf(r.to)).toBe('f:Algo Four');
    const v = versionOf('f:Algo Four', r.to)!;
    expect([v.kind, v.current, isOlder('f:Algo Four', r.to)]).toEqual(['user', false, false]);
    expect(currentVersion('f:Algo Four')!.structure).toBe(r.from);
    const listed = presetsOf(after, a);
    const kept = listed.find((x) => x.name === 'Kept')!;
    expect(kept.older?.from).toBe(r.from);
    expect(drawerPresetInfo(kept)?.baseStructure).toBe(r.to);
    // (today's factory presets are carried to the user's version, translated)
    expect(listed.find((x) => x.name === 'Init')).toMatchObject({ factory: true });
    expect(applyPreset(after, a, kept, true)).toBe(true);
    // the same edit again records nothing new; an unchanged structure records nothing
    expect(recordEdits(before.p, copy(after)).length).toBe(1);
    expect(versionsOf('f:Algo Four').filter((x) => x.kind === 'user')).toHaveLength(1);
    expect(recordEdits(after, copy(after))).toEqual([]);
  });

  it('an instrument of no factory version is versioned from its first edit; a row the edit adds takes its value as made', () => {
    const now = factory('Algo Four', 'Algo Four');
    const before = copy(now.p);
    const a0 = before.assemblies!.find((x) => x.id === now.a.id)!;
    // (a row taken away: a structure no factory engine had)
    const row = a0.params.splice(0, 1)[0];
    const s0 = structureOf(before, a0);
    expect(identityOf(s0)).toBe(`s:${s0}`);
    // the user puts the row back: today's factory structure, but the instrument stays the user's
    const r = recordEdit(before, now.p, now.a.id)!;
    expect(r).toMatchObject({ instrument: `s:${s0}`, from: s0, to: structureOf(now.p, now.a), dropped: [] });
    expect(r.added.map((x) => x.label)).toEqual([row.label || row.param]);
    expect(now.a.instrument).toBe(`s:${s0}`);
    expect(instrumentOf(now.p, now.a)).toBe(`s:${s0}`);
    expect(instrument(`s:${s0}`)!.versions.map((x) => [x.structure, x.current])).toEqual([[s0, false], [r.to, true]]);
    // (a preset of the first version: the added row takes the value it had when it was added)
    const t = translate(currentValues(before, a0), s0, r.to, `s:${s0}`)!;
    const added = r.added[0].row;
    expect(t.defaulted).toEqual([{ row: added, label: row.label || row.param }]);
    expect(t.values[added]).toBe(currentValues(now.p, now.a)[added]);
  });

  it('an edit onto one of the instrument\'s factory versions (Update instrument) records no version of the user\'s', () => {
    const now = factory('Algo Four', 'Algo Four');
    const before = copy(now.p);
    const a0 = before.assemblies!.find((x) => x.id === now.a.id)!;
    a0.params.splice(0, 1);
    a0.instrument = 'f:Algo Four';
    expect(recordEdit(before, now.p, now.a.id)).toBeNull();
    expect(now.a.instrument).toBe('f:Algo Four');
    expect(versionsOf('f:Algo Four').some((v) => v.kind === 'user')).toBe(false);
  });
});

describe('clashes and updates (D-1654, D-1656)', () => {
  it('saving under its name on the new version replaces the older one (resaving, D-1654)', () => {
    const old = archived('Algo Four v1.13');
    storePresetOf(old.p, old.a, 'Velour Bass');
    const now = factory('Algo Four', 'Algo Four');
    expect(applyPreset(now.p, now.a, presetsOf(now.p, now.a).find((x) => x.name === 'Velour Bass')!)).toBe(true);
    const saved = storePresetOf(now.p, now.a, 'Velour Bass');
    expect(saved.replaced.map(presetVersion)).toEqual([structureOf(old.p, old.a)]);
    expect(userPresets().filter((x) => x.name === 'Velour Bass').map(presetVersion)).toEqual([structureOf(now.p, now.a)]);
    expect(presetsOf(now.p, now.a).filter((x) => x.name.startsWith('Velour Bass')).map((x) => !!x.older)).toEqual([false]);
  });

  it('identical values merge; other values list both, the older showing its version; an update of a merged one takes it out', () => {
    const old = archived('Algo Four v1.13');
    storePresetOf(old.p, old.a, 'Pad');
    const now = factory('Algo Four', 'Algo Four');
    const t = presetsOf(now.p, now.a).find((x) => x.name === 'Pad')!;
    const stored = userPresets();
    // a preset of today's of that name with other values: both listed
    memory.set('matryoshka.presets', JSON.stringify([...stored, { structure: t.structure, name: 'Pad', values: t.values.map((v) => v + 0.001), instrument: 'f:Algo Four' }]));
    expect(presetsOf(now.p, now.a).filter((x) => x.name.startsWith('Pad')).map((x) => [x.name, !!x.older])).toEqual([['Pad', false], ['Pad (v1.13)', true]]);
    // with the same values: one
    memory.set('matryoshka.presets', JSON.stringify([...stored, { structure: t.structure, name: 'Pad', values: t.values, instrument: 'f:Algo Four' }]));
    expect(presetsOf(now.p, now.a).filter((x) => x.name.startsWith('Pad')).map((x) => [x.name, !!x.older])).toEqual([['Pad', false]]);
    const [merged] = olderPresets('f:Algo Four');
    const u = updatePreset(merged)!;
    expect(u.put).toMatchObject({ structure: t.structure, name: 'Pad', values: t.values });
    expect(u.gone.map((x) => x.structure)).toEqual([structureOf(old.p, old.a)]);
    expect(userPresets().map((x) => x.structure)).toEqual([t.structure]);
  });

  it('Update on a clash asks: Replace replaces the newer one, Keep both keeps the tag as its name; each with Undo', () => {
    const old = archived('Algo Four v1.13');
    storePresetOf(old.p, old.a, 'Lead');
    const now = factory('Algo Four', 'Algo Four');
    const t = presetsOf(now.p, now.a).find((x) => x.name === 'Lead')!;
    const other = { structure: t.structure, name: 'Lead', values: t.values.map((v) => v + 0.001), instrument: 'f:Algo Four' };
    memory.set('matryoshka.presets', JSON.stringify([...userPresets(), other]));
    const older = presetsOf(now.p, now.a).find((x) => x.name === 'Lead (v1.13)')!;
    expect(updateClash(older)?.name).toBe('Lead');
    expect(updatePreset(older)).toBeNull();
    const keep = updatePreset(older, { clash: 'keep' })!;
    expect(keep.put.name).toBe('Lead (v1.13)');
    expect(userPresets().map((x) => [x.name, x.structure]).sort()).toEqual([['Lead (v1.13)', t.structure], ['Lead', t.structure]]);
    expect(presetVersion(replacedPresets()[0].preset)).toBe(structureOf(old.p, old.a));   // (the original kept to restore)
    keep.undo();
    expect(userPresets().map((x) => [x.name, presetVersion(x)]).sort()).toEqual([['Lead', structureOf(old.p, old.a)], ['Lead', structureOf(now.p, now.a)]]);
    const again = presetsOf(now.p, now.a).find((x) => x.name === 'Lead (v1.13)')!;
    const rep = updatePreset(again, { clash: 'replace' })!;
    expect(rep.replaced.map((x) => x.values)).toEqual([other.values]);
    expect(userPresets().map((x) => [x.name, x.structure])).toEqual([['Lead', t.structure]]);
    expect(userPresets()[0].values).toEqual(rep.translation.values);
    rep.undo();
    expect(userPresets()).toHaveLength(2);
  });

  it('Update all: one Undo, and the replaced history keeps the whole batch', () => {
    const old = archived('Algo Four v1.13');
    for (let i = 0; i < REPLACED_MAX + 3; i++) storePresetOf(old.p, old.a, `Sound ${i}`);
    expect(olderPresets('f:Algo Four')).toHaveLength(REPLACED_MAX + 3);
    const r = updatePresets(olderPresets('f:Algo Four'));
    expect([r.done.length, r.clashes.length, r.failed.length]).toEqual([REPLACED_MAX + 3, 0, 0]);
    expect(olderPresets('f:Algo Four')).toEqual([]);
    expect(replacedPresets()).toHaveLength(REPLACED_MAX + 3);
    expect(userPresets().every((x) => x.unsent && presetVersion(x) === currentVersion('f:Algo Four')!.structure)).toBe(true);
    r.undo();
    expect(olderPresets('f:Algo Four')).toHaveLength(REPLACED_MAX + 3);
  });
});

describe('Save as new instrument (D-1657)', () => {
  it('a fork is a new identity at version 1; "Copy presets too" copies what the card listed; afterwards they share none', () => {
    const old = archived('Algo Four v1.13');
    storePresetOf(old.p, old.a, 'Mine');
    const { p, a } = factory('Algo Four', 'Algo Four');
    const before = presetsOf(p, a);
    const f = forkInstrument(p, a, 'My Algo', { copyPresets: true });
    expect(f.id).toMatch(/^u:/);
    expect(a.instrument).toBe(f.id);
    expect(instrument(f.id)).toMatchObject({ name: 'My Algo', kind: 'user', forkOf: { id: 'f:Algo Four' } });
    expect(versionsOf(f.id).map((v) => [v.structure, v.n, v.current])).toEqual([[structureOf(p, a), 1, true]]);
    const mine = presetsOf(p, a);
    expect(mine.map((x) => x.name).sort()).toEqual(before.map((x) => x.name).sort());
    expect(mine.every((x) => !x.factory && !x.older)).toBe(true);
    // the original lists none of the fork's
    const other = factory('Algo Four', 'Algo Four');
    expect(presetsOf(other.p, other.a).map((x) => x.name).sort()).toEqual(before.map((x) => x.name).sort());
    expect(identityOf(structureOf(p, a))).toBe('f:Algo Four');
    f.undo();
    expect(instrument(f.id)).toBeNull();
    expect(userPresets().map((x) => x.name)).toEqual(['Mine']);
  });

  it('without copying, the fork lists nothing of its original', () => {
    const { p, a } = factory('Algo Four', 'Algo Four');
    forkInstrument(p, a, 'Bare', { copyPresets: false });
    expect(presetsOf(p, a)).toEqual([]);
  });
});

describe('existing content (D-1655)', () => {
  it('the stored presets keep their structure and values, gain their identity, and the raw list is kept once', () => {
    const algo = ENGINES['Algo Four'];
    const raw = [
      { structure: algo[0].structure, name: 'Oldest', values: someValues(algo[0].rows) },
      { structure: '0badf00d', name: 'Unknown', values: [1, 2] },
      { structure: algo[algo.length - 1].structure, name: 'Today', values: initOf(algo[algo.length - 1].structure) },
    ];
    memory.set('matryoshka.presets', JSON.stringify(raw));
    const own = factory('Algo Four', 'Algo Four');
    own.a.params.splice(0, 1);
    const ownStructure = structureOf(own.p, own.a);
    expect(migrateUserPresets([own.p])).toBe(3);
    expect(memory.get(PRESETS_BEFORE_IDENTITIES)).toBe(JSON.stringify(raw));
    expect(userPresets().map((x) => [x.structure, x.name, x.values, x.instrument])).toEqual([
      [raw[0].structure, 'Oldest', raw[0].values, 'f:Algo Four'],
      ['0badf00d', 'Unknown', [1, 2], 's:0badf00d'],
      [raw[2].structure, 'Today', raw[2].values, 'f:Algo Four'],
    ]);
    // (the patch's instrument of no factory version: versioned from now on, its rows known)
    expect(versionsOf(`s:${ownStructure}`)[0].rows).toHaveLength(own.a.params.length);
    expect(migrateUserPresets([own.p])).toBe(0);
  });

  it('a patch keeps an assembly\'s identity; one not an identity is dropped', () => {
    const { p, a } = factory('Algo Four', 'Algo Four');
    a.instrument = 'u:abcd1234';
    p.assemblies!.find((x) => x !== a && !x.drawer)!.instrument = 'nonsense';
    const back = validatePatch(copy(p), DEFS);
    expect(back.assemblies!.find((x) => x.id === a.id)!.instrument).toBe('u:abcd1234');
    expect(back.assemblies!.filter((x) => x.instrument === 'nonsense')).toEqual([]);
  });

  it('a library file carries the identities: a fork\'s presets come back as its own', () => {
    const { p, a } = factory('Algo Four', 'Algo Four');
    const f = forkInstrument(p, a, 'Carried', { copyPresets: false });
    storePresetOf(p, a, 'Forked');
    const file = exportPresets();
    expect(file.presets.map((x: Preset) => x.instrument)).toEqual([f.id]);
    expect(file.instruments.map((r) => r.id)).toEqual([f.id]);
    memory.clear();
    expect(importPresets(JSON.parse(JSON.stringify(file)))).toBe(1);
    expect(instrument(f.id)?.name).toBe('Carried');
    expect(presetsOf(p, a).map((x) => x.name)).toEqual(['Forked']);
    expect(presetsFor('f:Algo Four', structureOf(p, a)).some((x) => x.name === 'Forked')).toBe(false);
  });
});
