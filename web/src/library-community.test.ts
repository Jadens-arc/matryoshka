// SPDX-License-Identifier: GPL-3.0-only
import { beforeEach, describe, expect, it } from 'vitest';
import { migrateArchivedTitles, passes, RETITLED } from './library-community';
import { addedTitles, chipOfEntry, type CommunityPatch } from './community';
import { relocatedPatches } from './community-factory';
import { PRESETS } from './presets';
import { renameSaved, savedPatches, savePatch } from './saved';
import { recoveredLines } from './test-buffer-budget';

describe('Community allocation capability', () => {
  it('uses the same rule for filters and chips, including when a connection changes', () => {
    const c: CommunityPatch = { entry: { title: 'Recovered memory fixture', author: 'test', licence: 'CC-BY-SA-4.0', source: '', code: '', added: '2026-11-10' }, patch: recoveredLines() };
    for (const rule of [0, 1, 0, 1] as const) {
      expect(passes(c, 'fm1', [], rule)).toBe(rule === 1);
      expect(passes(c, 'sandbox', [], rule)).toBe(rule === 0);
      expect(chipOfEntry(c, rule).fits).toBe(rule === 1);
    }
  });
});

describe('the archived originals’ new titles in this browser (owner 2026-12-02)', () => {
  const mem = new Map<string, string>();
  beforeEach(() => {
    mem.clear();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
    };
  });
  const names = (): string[] => savedPatches().map((e) => e.name).sort();

  it('keeps an added original added, under its new title', () => {
    mem.set('matryoshka.community-added', JSON.stringify(['Monolith D', 'Sol 29N', 'Hera 6 XL']));
    expect(migrateArchivedTitles()).toEqual([]);
    expect(addedTitles()).toEqual(['Monolith D v1.13', 'Sol 29N', 'Hera 6 XL']);
  });

  it('gives a copy of the original saved under the bare name its title, and leaves every other patch its name', () => {
    const old = relocatedPatches['Monolith D']();
    const m = old.modules.find((x) => Object.values(x.params).some((v) => typeof v === 'number'))!;
    const key = Object.keys(m.params).find((k) => typeof m.params[k] === 'number')!;
    m.params[key] += 1;   // (its values changed: still that instrument)
    savePatch(old);
    savePatch(PRESETS['Oracle V']());   // (today's factory Oracle V, saved under its name)
    savePatch(relocatedPatches['Canvas']());
    savePatch({ ...relocatedPatches['Canvas'](), name: 'Canvas v1.13' });   // (the title taken already)
    savePatch({ ...relocatedPatches['Wanderer'](), name: 'My Wanderer' });   // (a name of the user's own)
    expect(migrateArchivedTitles()).toEqual([['Monolith D', 'Monolith D v1.13']]);
    expect(names()).toEqual(['Canvas', 'Canvas v1.13', 'Monolith D v1.13', 'My Wanderer', 'Oracle V']);
    const moved = savedPatches().find((e) => e.name === 'Monolith D v1.13')!;
    expect(moved.patch.name).toBe('Monolith D v1.13');
    expect(moved.patch.modules.find((x) => x.id === m.id)!.params[key]).toBe(m.params[key]);
    expect(mem.get(RETITLED)).toBe('1');
  });

  it('runs once: a copy the user names back afterwards keeps that name', () => {
    savePatch(relocatedPatches['Monolith D']());
    expect(migrateArchivedTitles()).toHaveLength(1);
    expect(renameSaved('Monolith D v1.13', 'Monolith D')).toBe(true);
    expect(migrateArchivedTitles()).toEqual([]);
    expect(names()).toEqual(['Monolith D']);
  });
});
