// SPDX-License-Identifier: GPL-3.0-only
// User presets move when a factory engine's structure changes (#627, D-865): the lineage is up to date, every structure
// change has a map or a decision, and earlier presets show and play on today's factory patches with the values they had.
// The editor moves them; the FM-1 no longer does from 1.29.
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { entryOf, fillSince, firstRelease, lineageText, migrationsOf, migrationsText, readLineage, todaysEngines, LINEAGE_FILE, MIGRATIONS_FILE, type LineageEntry } from '../scripts/lineage-lib';
import { addUserPreset, applyPreset, importPresets, migrateUserPresets, presetsFor, presetsOf, PRESETS_FORMAT, userPresets, currentValues } from './device-presets';
import { factoryPresets } from './factory-presets';
import { renderPlay, ways } from './headroom';
import { migrateValues, PRESET_MIGRATIONS } from './preset-migrate';
import { PRESETS } from './presets';
import { relocatedPatches } from './community-factory';
import { structureOf } from './structure';
import type { AssemblyInst } from './assembly';
import type { Patch } from './patch';

const mem = new Map<string, string>();
beforeEach(() => {
  mem.clear();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  };
});

const lineage = readLineage();
const initOf = (s: string): number[] | undefined => factoryPresets().find((p) => p.structure === s && p.name === 'Init')?.values;
const entry = (structure: string): LineageEntry => Object.values(lineage.engines).flat().find((e) => e.structure === structure)!;

describe('the lineage (#627)', () => {
  it('has every factory engine\'s structure today as its newest (else: npx vite-node scripts/preset-lineage.ts)', () => {
    for (const [name, def] of todaysEngines()) {
      const list = lineage.engines[name];
      expect(list, name).toBeDefined();
      const { structure, rows } = list[list.length - 1];
      expect({ structure, rows }, name).toEqual(entryOf(def));
    }
  });

  it('is written as preset-lineage.ts writes it, and so are the migrations', () => {
    expect(readFileSync(LINEAGE_FILE, 'utf8')).toBe(lineageText(lineage));
    expect(readFileSync(MIGRATIONS_FILE, 'utf8')).toBe(migrationsText(migrationsOf(lineage).migrations));
  });

  it('has a map, or a decision of none, for every structure change that leaves a row out (preset-maps.ts)', () => {
    expect(migrationsOf(lineage).problems.map((p) => p.message)).toEqual([]);
  });

  it('a structure change with no decision fails', () => {
    const l = { ...lineage, engines: { x: [entry('d34140e9'), entry('15c37cee')] } };
    expect(migrationsOf(l, []).problems).toHaveLength(1);
  });

  it('moves every migrated preset to its engine\'s structure today', () => {
    for (const [from, m] of Object.entries(PRESET_MIGRATIONS)) {
      const today = lineage.engines[m.engine];
      expect(m.to, from).toBe(today[today.length - 1].structure);
      expect(m.rows.length, from).toBe(today[today.length - 1].rows.length);
    }
  });

  it('gives every structure a release shipped the first release that shipped it, as `since` (its version\'s tag)', () => {
    const first = firstRelease();
    for (const [engine, list] of Object.entries(lineage.engines)) for (const e of list) {
      const want = first(e.structure);
      if (want === null) return;   // (a checkout without the release tags)
      expect(e.since, `${engine} ${e.structure}`).toBe(want);
    }
    // (an entry no release shipped yet keeps none; one with a since keeps it)
    const e = entry('d34140e9');
    expect(fillSince({ ...lineage, engines: { x: [{ ...e, since: undefined }] } }, () => undefined).engines.x[0].since).toBeUndefined();
    expect(fillSince({ ...lineage, engines: { x: [e] } }, () => '9.9.9').engines.x[0].since).toBe('1.5.0');
  });
});

/** a preset of an earlier structure with real values: each row the value of today's Init on the row it becomes, moved a
 * little (a continuous one by 10 %, so it differs from Init) */
function earlierPreset(from: string): number[] {
  const m = PRESET_MIGRATIONS[from];
  const init = initOf(m.to)!;
  const old = entry(from).rows.map(() => 0);
  m.rows.forEach((op, k) => {
    if (typeof op === 'number' && op >= 0) old[op] = Number.isInteger(init[k]) || Math.abs(init[k]) < 0.05 ? init[k] : Math.round(init[k] * 0.9 * 1e4) / 1e4;
  });
  return old;
}

/** today's patch that has an engine of the structure, and that engine */
function factoryWith(structure: string): { name: string; p: Patch; a: AssemblyInst } {
  for (const [name, make] of Object.entries({ ...relocatedPatches, ...PRESETS })) {
    const p = make();
    const a = (p.assemblies ?? []).find((x) => structureOf(p, x) === structure);
    if (a) return { name, p, a };
  }
  throw new Error(`no patch has ${structure}`);
}

describe('a 1.9.0 preset on today\'s factory patch (#627 done-when; D-1654: kept as made, translated as it loads)', () => {
  for (const [engine, from] of [['Cassia 1', '2b89b424'], ['basic poly', '77fdb539'], ['Oracle V', 'ca47b1a9']] as const) {
    it(`${engine}: it shows, with the same values on its old rows and Init's on the new one, and plays`, () => {
      const old = earlierPreset(from);
      mem.set('matryoshka.presets', JSON.stringify([{ structure: from, name: 'My Sound', values: old }]));
      expect(migrateUserPresets()).toBe(1);
      const m = PRESET_MIGRATIONS[from];
      const { name, p, a } = factoryWith(m.to);
      const mine = presetsOf(p, a).find((x) => x.name === 'My Sound');
      expect(mine, `${engine} on the factory patch ${name}`).toBeDefined();
      expect(mine!.older?.from).toBe(from);
      expect(userPresets().filter((x) => x.name === 'My Sound').map((x) => [x.structure, x.values])).toEqual([[from, old]]);   // (stored as made)
      // each old row's value is on the row of the same module and parameter today; the new row has Init's value
      const before = entry(from).rows, now = entry(m.to).rows;
      const init = initOf(m.to)!;
      if (engine === 'Oracle V') {
        // (rebuilt in 1.11 with the Prophet-5's cut functions, #658: a hand map moves its rows, preset-maps.ts)
        expect(mine!.values).toEqual(migrateValues(m, old, init));
      } else {
        now.forEach((r, k) => {
          const j = before.findIndex((x) => x[0] === r[0]);
          expect(mine!.values[k], `${engine} ${r[0]} "${r[1]}"`).toBe(j >= 0 ? old[j] : init[k]);
        });
      }
      expect(applyPreset(p, a, mine!)).toBe(true);
      expect(currentValues(p, a)).toEqual(mine!.values);
      const [l, rr] = renderPlay(ways(p, engine, 4)[0], 0.5);
      let peak = 0;
      for (let i = 0; i < l.length; i++) peak = Math.max(peak, Math.abs(l[i]), Math.abs(rr[i]));
      expect(Number.isFinite(peak) && peak > 1e-3, `${engine} plays (peak ${peak})`).toBe(true);
    });
  }
});

describe('moving presets (D-865)', () => {
  it('Oracle V before #658: the waves land on the Prophet-5\'s wave switches, the levels on the mixer', () => {
    const m = PRESET_MIGRATIONS['7a7a26f6'];
    const old = entry('7a7a26f6').rows, now = entry(m.to).rows;
    const at = (rows: typeof old, id: string): number => rows.findIndex((r) => r[0] === id);
    const vals = old.map(() => 0.3);
    vals[at(old, 'osc#8.wave')] = 3;      // A: square
    vals[at(old, 'osc#7.wave')] = 0;      // B: sine
    vals[at(old, 'lfo#1.wave')] = 3;      // LFO: square
    vals[at(old, 'osc#8.level')] = 0.61;
    vals[at(old, 'ladder#12.cvamt')] = 2.5;
    const out = migrateValues(m, vals, initOf(m.to)!);
    const get = (id: string): number => out[at(now, id)];
    expect([get('select#22.pos'), get('select#23.pos')]).toEqual([1, 2]);                       // A: saw OFF, pulse ON
    expect([get('select#26.pos'), get('select#27.pos'), get('select#28.pos')]).toEqual([1, 2, 1]); // B: tri ON
    expect([get('select#43.pos'), get('select#44.pos'), get('select#45.pos')]).toEqual([1, 1, 2]); // LFO: square ON
    expect(get('mixer#29.l1')).toBe(0.61);    // A level
    expect(get('scale#37.gain')).toBe(2.5);   // env amt
  });

  it('a preset with fewer values than its rows (Cassia 1 stored on an FM-1 before 1.8.2): the rest take Init', () => {
    const old = earlierPreset('2b89b424').slice(0, 88);
    const m = PRESET_MIGRATIONS['2b89b424'];
    const out = migrateValues(m, old, initOf(m.to)!);
    expect(out).toHaveLength(m.rows.length);
    m.rows.forEach((op, k) => typeof op === 'number' && expect(out[k]).toBe(op >= 0 && op < 88 ? old[op] : initOf(m.to)![k]));
  });

  it('Cassia 1 before #430: the waves, line and modulation land on their Selector positions', () => {
    const from = '62d178d5';
    const rows = entry(from).rows;
    const old = rows.map(() => 0);
    const set = (t: string, v: number): void => void (old[rows.findIndex((r) => r[0] === t)] = v);
    set('const#10.value', 3);     // line 1: dbl sine
    set('const#13.value', 5);     // line 2: reso 1
    set('const#11.value', 0);     // line 1's wave 2: off
    set('const#14.value', 8);     // line 2's wave 2: reso 3, which has no place: reso 2
    set('select#43.pos', 3);      // 1+2'
    set('const#9.value', 1);      // .. with 1+1' on: 1+1'
    set('select#40.pos', 2);      // ring on
    set('select#42.pos', 1);      // noise off: ring
    const m = PRESET_MIGRATIONS[from];
    const out = migrateValues(m, old, initOf(m.to)!);
    const now = entry(m.to).rows;
    const at = (t: string): number => out[now.findIndex((r) => r[0] === t)];
    expect([at('select#10.pos'), at('select#13.pos'), at('select#11.pos'), at('select#14.pos')]).toEqual([4, 6, 1, 8]);
    expect(at('select#9.pos')).toBe(3);
    expect(at('select#37.pos')).toBe(2);
  });

  it('8 Lire before D-852: the hold Consts\' values are the Macros\'', () => {
    const from = 'd34140e9';
    const rows = entry(from).rows;
    const old = rows.map((_, i) => i / 100);
    const m = PRESET_MIGRATIONS[from];
    const out = migrateValues(m, old, initOf(m.to)!);
    const holdsBefore = rows.map((r, i) => (r[0].startsWith('const#') ? old[i] : null)).filter((x) => x !== null).sort();
    const holdsNow = entry(m.to).rows.map((r, k) => (r[0].startsWith('macro#') && r[1] === 'hold' ? out[k] : null)).filter((x) => x !== null).sort();
    expect(holdsNow).toEqual(holdsBefore);
  });

  it('a preset of an older structure is listed beside a newer one of its name: merged when the values agree, else tagged with its version (D-1656)', () => {
    const lire = earlierPreset('15c37cee');
    const to = PRESET_MIGRATIONS['15c37cee'].to;
    const moved = migrateValues(PRESET_MIGRATIONS['15c37cee'], lire, initOf(to)!);
    mem.set('matryoshka.presets', JSON.stringify([
      { structure: '15c37cee', name: 'Drone', values: lire },
      { structure: to, name: 'drone', values: moved },
      { structure: '15c37cee', name: 'Pad', values: lire },
      { structure: to, name: 'Pad', values: moved.map((v) => v + 0.01) },
      { structure: '77fdb539', name: 'Fat Bass', values: earlierPreset('77fdb539') },
    ]));
    migrateUserPresets();
    const lirePresets = presetsFor('f:8 Lire', to);
    expect(lirePresets.filter((x) => x.name.toLowerCase() === 'drone').map((x) => [x.name, !!x.older])).toEqual([['drone', false]]);
    expect(lirePresets.filter((x) => x.name.startsWith('Pad')).map((x) => [x.name, !!x.older])).toEqual([['Pad', false], ['Pad (v1.7)', true]]);
    const basic = presetsFor('f:basic poly', PRESET_MIGRATIONS['77fdb539'].to).filter((x) => x.name.startsWith('Fat Bass'));
    expect(basic.map((x) => [x.name, !!x.factory, !!x.older])).toEqual([['Fat Bass', true, false], ['Fat Bass (v1.2)', false, true]]);
    expect(userPresets().find((x) => x.name === 'Fat Bass')?.structure).toBe('77fdb539');
    expect(migrateUserPresets()).toBe(0);
  });

  it('a preset from an FM-1 and from a library file stay as they were made (D-1654), with their identity (D-1655)', () => {
    const v = earlierPreset('ca47b1a9');
    expect(addUserPreset('ca47b1a9', 'FROM FM1', v)).toBe('From Fm1');
    expect(userPresets().find((x) => x.name === 'From Fm1')).toMatchObject({ structure: 'ca47b1a9', instrument: 'f:Oracle V' });
    expect(importPresets({ format: PRESETS_FORMAT, presets: [{ structure: '77fdb539', name: 'Filed', values: earlierPreset('77fdb539') }] })).toBe(1);
    expect(userPresets().find((x) => x.name === 'Filed')).toMatchObject({ structure: '77fdb539', instrument: 'f:basic poly' });
  });

  it('a preset of a structure no factory engine had, or too long for its structure, stays and is not listed elsewhere', () => {
    mem.set('matryoshka.presets', JSON.stringify([
      { structure: '0badf00d', name: 'Other', values: [1, 2, 3] },
      { structure: '77fdb539', name: 'Long', values: Array(20).fill(0) },
    ]));
    expect(migrateUserPresets()).toBe(2);
    expect(userPresets().map((x) => [x.structure, x.instrument])).toEqual([['0badf00d', 's:0badf00d'], ['77fdb539', 'f:basic poly']]);
    expect(presetsFor('f:basic poly', PRESET_MIGRATIONS['77fdb539'].to).some((x) => x.name === 'Long')).toBe(false);
  });
});
