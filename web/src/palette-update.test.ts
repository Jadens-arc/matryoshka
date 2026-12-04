// SPDX-License-Identifier: GPL-3.0-only
// Update palette (owner 2026-12-02, Q15, issue #1540): a saved palette's sounds updated or folded (palette-update.ts),
// and the FM-1's palette (Palette.planUpdate / update) against the stand-in FM-1: an entry stored whole on an older
// version folds onto its factory slot, the user's own patch is rewritten with today's instrument, an older preset an
// entry names is translated and sent; one summary line per entry, one Undo.
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deviceName } from './bank';
import { DeviceLink } from './device';
import { currentValues, setFactoryPresets } from './device-presets';
import { presetVersion } from './instrument';
import { DEFS } from './modules';
import { validatePatch, type Patch } from './patch';
import { Palette, type PalettePorts } from './palette';
import { planSavedUpdate, updateNote, updateSound } from './palette-update';
import { olderInstruments } from './patch-update';
import { binStructure, entryOf, patchStructure } from './preset-fit';
import { FM1_PRESETS } from './presets';
import { FEATURE25_SLOT_GET, FEATURE5_FX_DRAWERS } from './protocol';
import { readPaletteFile, type PaletteSound } from './saved-palettes';
import { rowOrder, structureOf } from './structure';
import { setRows } from './fx-preset';
import { archivedOriginals } from './community-factory';
import { PaletteFm1 } from './test-palette-fm1';
import { parseBinary } from './bin-parse';

const mem = new Map<string, string>();
const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
beforeEach(() => {
  mem.clear();
  (globalThis as { localStorage?: unknown }).localStorage = storage;
  setFactoryPresets([]);
});

const NAMES = Object.keys(FM1_PRESETS);
const ALGO = NAMES.indexOf('Algo Four');
const engine = (p: Patch) => p.assemblies!.find((a) => a.name === 'Algo Four' && !a.drawer)!;
/** the sounds of a Library › Palettes file in test-fixtures (`stem`.palette.json), by name */
const saved = (stem: string): Map<string, PaletteSound> => new Map(readPaletteFile(JSON.parse(readFileSync(new URL(`./test-fixtures/${stem}.palette.json`, import.meta.url), 'utf8')), (p) => validatePatch(p, DEFS)).sounds.flatMap((s) => (s ? [[s.name, s]] : [])));
/** Algo Four as the 1.29 editor saved it into a palette, a card value moved: its engine is an older version (v1.13,
 *  before 1.31's velocity row) */
const oldAlgo = (): PaletteSound => structuredClone(saved('palette-4-1.29.0').get('Algo Four T')!);
/** the same with a setting no preset holds (the output level): a patch of the user's own, not a factory patch's */
function myAlgo(): Patch {
  const p = oldAlgo().patch;
  p.name = 'My Algo';
  p.modules.find((m) => m.type === 'output')!.params.level = 0.5;
  return p;
}
const today = (): string => { const p = FM1_PRESETS['Algo Four'](); return structureOf(p, engine(p)); };
const hex = (n: number): string => (n >>> 0).toString(16).padStart(8, '0');
const versions = (bin: Uint8Array | null): string[] => (bin ? parseBinary(bin)?.extras.map((e) => hex(e.structure)) ?? [] : []);

describe('Update palette on a saved palette (Q15)', () => {
  it('a sound stored whole on an older Algo Four folds into the factory Algo Four with a preset of its name, saying what it takes', () => {
    const s = oldAlgo();
    expect(olderInstruments(s.patch).map((o) => o.fromTag)).toEqual(['v1.13']);
    const u = updateSound(s);
    expect(u.older).toBe(true);
    expect(u.says).toMatch(/^folded: the factory Algo Four with preset Algo Four T \(takes /);
    expect(patchStructure(u.sound!.patch)).toBe(patchStructure(FM1_PRESETS['Algo Four']()));
    expect(u.sound!.presets.map((p) => [presetVersion(p), p.name])).toEqual([[today(), 'Algo Four T']]);
  });

  it('the user\'s own patch on an older Algo Four: its instrument updated, its own settings kept', () => {
    const u = updateSound({ name: 'Mine', patch: myAlgo(), presets: [] });
    expect(u.says).toMatch(/^updated Algo Four v1\.13 → v\S+/);
    expect(structureOf(u.sound!.patch, engine(u.sound!.patch))).toBe(today());
    expect(u.sound!.patch.modules.find((m) => m.type === 'output')!.params.level).toBe(0.5);
    expect(olderInstruments(u.sound!.patch)).toEqual([]);
  });

  it('a sound that is a factory patch plus presets folds into that factory patch (Q19); one of today: up to date', () => {
    const canvas = saved('palette-harm-c-1.30.1').get('Canvas T')!;
    const u = updateSound(canvas);
    expect([u.older, u.says]).toEqual([false, 'folded: the factory Canvas with preset Canvas T']);
    expect(patchStructure(u.sound!.patch)).toBe(patchStructure(FM1_PRESETS.Canvas()));
    const factory = updateSound({ name: 'Algo', patch: FM1_PRESETS['Algo Four'](), presets: [] });
    expect([factory.sound, factory.older]).toEqual([undefined, false]);
  });

  it('counts the entries on older versions and the ones it changes; the note says them in the owner\'s words', () => {
    const plan = planSavedUpdate([oldAlgo(), null, { name: 'Algo', patch: FM1_PRESETS['Algo Four'](), presets: [] }, saved('palette-harm-c-1.30.1').get('Canvas T')!]);
    expect([plan.older, plan.changes, plan.updates[1]]).toEqual([1, 2, null]);
    expect(updateNote(plan.older, plan.changes)).toBe('1 entry uses older versions');
    expect(updateNote(2, 3)).toBe('2 entries use older versions');
    expect(updateNote(0, 2)).toBe('2 entries can become presets');
    expect(updateNote(0, 0)).toBeNull();
  });
});

async function reset(mine: Patch[] = []) {
  const fm1 = new PaletteFm1({ features25: FEATURE25_SLOT_GET | FEATURE5_FX_DRAWERS });
  const g = globalThis as unknown as { window?: unknown; navigator: { requestMIDIAccess?: unknown } };
  g.window ??= globalThis;
  g.navigator.requestMIDIAccess = async () => ({ inputs: new Map([[fm1.i.id, fm1.i]]), outputs: new Map([[fm1.o.id, fm1.o]]), onstatechange: null });
  const link = new DeviceLink();
  await link.connect();
  const ports: PalettePorts = {
    device: link, candidates: () => [...NAMES.map((name) => ({ name, patch: FM1_PRESETS[name], factory: true })), ...mine.map((p) => ({ name: p.name, patch: () => p, factory: false }))], live: () => false,
    current: () => FM1_PRESETS['Algo Four'](), versions: () => [], open: () => {}, kept: () => {}, liveOff: () => {}, say: () => {}, full: () => {}, changed: () => {},
  };
  const palette = new Palette(ports, storage);
  link.onEvent = (e) => {
    if (e.kind === 'info') void palette.infoHeard();
    if (e.kind === 'palette') palette.received(e.now);
  };
  await palette.connected();
  NAMES.forEach((name, slot) => {
    const bin = link.encodeFor(FM1_PRESETS[name]());
    fm1.slots[slot] = { slot, used: true, length: bin.length, name: deviceName(name) };
    fm1.bins[slot] = bin;
  });
  /** `patch` stored in the first free slot as `name`, palette position `pos` pointing at it */
  const store = (pos: number, patch: Patch, name: string): number => {
    const slot = NAMES.length + pos, bin = link.encodeFor(patch);
    fm1.slots[slot] = { slot, used: true, length: bin.length, name };
    fm1.bins[slot] = bin;
    fm1.entries[pos] = entryOf(patch, slot, name);
    return slot;
  };
  return { fm1, link, palette, store };
}

describe('Update palette on the FM-1 (Q15: "Replaces the Consolidate / Fold anyway / Widen trio as the user-facing action")', () => {
  it('an entry stored whole on an older Algo Four folds onto the factory Algo Four slot, its extra slot freed; Undo puts it back', async () => {
    const { fm1, palette, store } = await reset();
    const at = store(0, oldAlgo().patch, 'ALGO FOUR T');
    const plan = await palette.planUpdate();
    if (typeof plan === 'string') throw new Error(plan);
    expect(plan.items.map((i) => [i.pos, i.fold?.step.to.slot, i.fold?.step.free])).toEqual([[0, ALGO, true]]);
    expect(plan.items[0].row.line).toBe(`1 · ALGO FOUR T → slot ${ALGO + 1} · ALGO FOUR with preset ALGO FOUR T; slot ${at + 1} freed`);
    const r = await palette.update(plan.items);
    await fm1.quiet();
    expect(r.entries).toEqual([expect.stringMatching(new RegExp(`^1 · ALGO FOUR T: folded onto slot ${ALGO + 1} · ALGO FOUR as preset ALGO FOUR T.*; slot ${at + 1} freed$`))]);
    expect([fm1.entries[0]?.slot, fm1.slots[at].used]).toEqual([ALGO, false]);
    expect(fm1.presets.map((p) => [presetVersion({ structure: p.structure, values: p.q16.map((v) => v / 65536) }), p.name])).toEqual([[today(), 'ALGO FOUR T']]);
    expect(await r.undo!()).toBe('Update palette undone: every entry, slot and preset is back as it was');
    await fm1.quiet();
    expect([fm1.entries[0]?.slot, fm1.slots[at].used, fm1.presets]).toEqual([at, true, []]);
  });

  it('the user\'s own patch on an older Algo Four: its slot rewritten with today\'s Algo Four; Undo stores it back as it was', async () => {
    const patch = myAlgo();
    const { fm1, palette, store } = await reset([patch]);
    const at = store(0, patch, 'MY ALGO');
    const was = fm1.bins[at]!;
    await palette.connected();
    expect(await palette.olderEntries()).toBe(1);
    const plan = await palette.planUpdate();
    if (typeof plan === 'string') throw new Error(plan);
    expect(plan.items.map((i) => [i.pos, !!i.rewrite, i.row.notes[0]])).toEqual([[0, true, expect.stringMatching(/^updated Algo Four v\S+ → v\S+/)]]);
    const r = await palette.update(plan.items);
    await fm1.quiet();
    expect(r.entries[0]).toMatch(new RegExp(`^1 · MY ALGO: updated Algo Four .*; slot ${at + 1} rewritten with today's version`));
    expect(versions(fm1.bins[at])).toContain(today());
    expect(fm1.entries[0]?.slot).toBe(at);
    expect(await palette.olderEntries()).toBe(0);
    await r.undo!();
    await fm1.quiet();
    expect(fm1.bins[at]).toEqual(was);
  });

  it('an entry on the factory slot naming a preset the FM-1 holds only for an older Algo Four: translated and sent under its name', async () => {
    const { fm1, link, palette } = await reset();
    const old = oldAlgo().patch, a = engine(old), oldValues = currentValues(old, a);
    fm1.presets.push({ structure: structureOf(old, a), name: 'Velour', q16: oldValues.map((v) => Math.round(v * 65536)) });
    const slotPatch = FM1_PRESETS['Algo Four']();
    engine(slotPatch).preset = 'Velour';
    fm1.entries[0] = entryOf(slotPatch, ALGO, 'ALGO FOUR');
    const plan = await palette.planUpdate();
    if (typeof plan === 'string') throw new Error(plan);
    expect(plan.items.map((i) => [i.pos, i.presets.map((p) => [p.structure, p.name])])).toEqual([[0, [[today(), 'Velour']]]]);
    expect(plan.items[0].says).toMatch(/^preset Velour translated from Algo Four v\S+ and sent/);
    const r = await palette.update(plan.items);
    await fm1.quiet();
    expect(r.entries[0]).toMatch(/^1 · ALGO FOUR: preset Velour translated/);
    expect(fm1.presets.map((p) => [p.structure, p.name]).sort()).toEqual([[structureOf(old, a), 'Velour'], [today(), 'Velour']].sort());
    expect(binStructure(fm1.bins[ALGO]!)).toBe(binStructure(link.encodeFor(FM1_PRESETS['Algo Four']())));
    await r.undo!();
    await fm1.quiet();
    expect(fm1.presets.map((p) => p.structure)).toEqual([structureOf(old, a)]);
  });

  it('counted again as the palette changes, Update palette\'s count reads back only the slots that changed (1.34.1: an entry naming presets does not read its slot again)', async () => {
    const { fm1, link, palette } = await reset();
    const slotPatch = FM1_PRESETS['Algo Four']();
    engine(slotPatch).preset = 'Velour';
    fm1.entries[0] = entryOf(slotPatch, ALGO, 'ALGO FOUR');
    await palette.connected();
    const reads = vi.spyOn(link, 'readSlotBin');
    expect(await palette.olderEntries()).toBe(0);
    expect(reads.mock.calls.map(([s]) => s)).toEqual([ALGO]);
    reads.mockClear();
    expect(await palette.olderEntries()).toBe(0);
    expect(reads).not.toHaveBeenCalled();
    // (an entry added on another slot, as Add to palette does: that slot alone is read)
    const mono = NAMES.indexOf('Monolith D');
    fm1.entries[1] = entryOf(FM1_PRESETS['Monolith D'](), mono, 'MONOLITH D');
    palette.received(await link.readPalette());
    await vi.waitFor(() => expect(palette.now?.positions[1]?.state).toBe(1));
    expect(await palette.olderEntries()).toBe(0);
    expect(reads.mock.calls.map(([s]) => s)).toEqual([mono]);
  });

  it('a palette of today\'s factory sounds is up to date', async () => {
    const { fm1, palette } = await reset();
    fm1.entries[0] = entryOf(FM1_PRESETS['Algo Four'](), ALGO, 'ALGO FOUR');
    const plan = await palette.planUpdate();
    if (typeof plan === 'string') throw new Error(plan);
    expect([plan.items, plan.kept, plan.current]).toEqual([[], [], 1]);
  });
});

/** Community's archived Monolith D v1.13 (today's Monolith D engine, in its patch from before the FX drawer) as `name`,
 *  its engine's first card value moved when `edit` */
function communityMono(name: string, edit = true): Patch {
  const p = archivedOriginals().find((o) => o.title === 'Monolith D v1.13')!.patch();
  p.name = name;
  if (edit) {
    const a = p.assemblies!.find((x) => x.name === 'Monolith D')!, values = currentValues(p, a);
    values[0] = values[0] === 0 ? 0.25 : values[0] / 2;
    setRows(p, rowOrder(p, a), values);
  }
  return p;
}
const MONO = NAMES.indexOf('Monolith D');

describe('Update palette folds a stored patch of today\'s engines whose factory patch added devices around them (#1563, D-1248)', () => {
  it('a saved palette: Community\'s Monolith D becomes the factory Monolith D with a preset of its name, the drawer off and the Harmonizer off; unedited, with no preset of its own', () => {
    const u = updateSound({ name: 'Mono T', patch: communityMono('Mono T'), presets: [] });
    expect([u.older, u.says]).toEqual([false, 'folded: the factory Monolith D with preset Mono T (Drive, Chorus, Delay, Reverb switched off; Harmonizer off)']);
    expect(patchStructure(u.sound!.patch)).toBe(patchStructure(FM1_PRESETS['Monolith D']()));
    expect(u.sound!.presets.map((p) => p.name)).toEqual(['Mono T']);
    const plain = updateSound({ name: 'Monolith D v1.13', patch: communityMono('Monolith D v1.13', false), presets: [] });
    expect(plain.says).toBe('folded: the factory Monolith D (Drive, Chorus, Delay, Reverb switched off; Harmonizer off)');
    expect(plain.sound!.presets).toEqual([]);
  });

  it('a saved palette: Community\'s Oracle V v1.13, an earlier engine, is not folded', () => {
    const p = archivedOriginals().find((o) => o.title === 'Oracle V v1.13')!.patch();
    expect(updateSound({ name: 'Oracle V v1.13', patch: p, presets: [] }).says).not.toMatch(/^folded/);
  });

  it('the FM-1: an entry stored whole as Community\'s Monolith D folds onto the factory Monolith D slot as a preset, its extra slot freed', async () => {
    const { fm1, palette, store } = await reset();
    const at = store(0, communityMono('Mono T'), 'MONO T');
    const plan = await palette.planUpdate();
    if (typeof plan === 'string') throw new Error(plan);
    expect(plan.items.map((i) => [i.pos, i.fold?.step.to.slot, i.fold?.step.free])).toEqual([[0, MONO, true]]);
    expect(plan.items[0].row.line).toBe(`1 · MONO T → slot ${MONO + 1} · MONOLITH D with preset MONO T; slot ${at + 1} freed`);
    expect(plan.items[0].row.notes).toEqual(expect.arrayContaining(['Drive, Chorus, Delay and Reverb switched off (not in this sound)', 'Harmonizer off (not in this sound)']));
    const r = await palette.update(plan.items);
    await fm1.quiet();
    expect([fm1.entries[0]?.slot, fm1.slots[at].used]).toEqual([MONO, false]);
    expect(fm1.presets.map((p) => p.name)).toEqual(['MONO T']);
    expect(r.undo).toBeTruthy();
  });
});
