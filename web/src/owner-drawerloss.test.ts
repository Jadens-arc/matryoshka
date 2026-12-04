// SPDX-License-Identifier: GPL-3.0-only
// The owner's FM-1 (…9a78) as his read-only backups hold it (build/owner-fm1-2026-11-30, -12-03; the diagnosis:
// build/drawerloss/report.md), on the stand-in FM-1 with 1.34's v2 records (test-palette-fm1.ts), through the editor's
// Update palette and connect banner (1.34.1, owner 2026-12-03: "yes, do it"; "conversions never lose settings").
// - 12-03: six entries name v1 records keyed to the 1.33 factory drawers. The FM-1 refuses them there (pages_ui.c
//   ds_check, modelled by `plays`), so they play the bare patch; 1.34.0's Update palette called all eight current. Now
//   they count older, are translated (older-drawer.ts), written under their own names and the entries pointed at them:
//   each plays its preset again, with Undo.
// - His edited HERA 6 and EXPANDER S slots of 11-30 never become the factory patch with a preset: their Output level
//   and Harmonizer no preset holds. GROWL folds onto IO 4 only as Fold anyway, which lists what it drops.
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import './factory-presets';
import { assemblyById } from './assembly';
import { readFm1Bin } from './bank';
import { DeviceLink } from './device';
import { drawerClash, olderOnFm1, updateOlderOnFm1 } from './fm1-older-presets';
import { todayDrawer } from './older-drawer';
import { Palette, type PalettePorts } from './palette';
import { convertible } from './patch-update';
import { layout } from './patchbin';
import { decodePresetV2 } from './preset-v2';
import { FM1_PRESETS } from './presets';
import { decodePaletteEntry, FEATURE25_PRESET_OVER_FACTORY, FEATURE25_SLOT_GET, FEATURE26_PALETTE_TEMPO, FEATURE26_PRESET_V2, FEATURE5_FX_DRAWERS, type PaletteEntry } from './protocol';
import { drawerPresetStructure } from './structure';
import type { FromFm1 } from './patch-reader';
import { PaletteFm1 } from './test-palette-fm1';

const B = '/Users/mg/projects/music/fm1/modular-1/build';
const OLD = `${B}/owner-fm1-2026-11-30`, NOW = `${B}/owner-fm1-2026-12-03`;
const here = existsSync(`${OLD}/manifest.json`) && existsSync(`${NOW}/manifest.json`);
const hex = (n: number): string => (n >>> 0).toString(16).padStart(8, '0');
const bin = (dir: string, slot: number): Uint8Array => new Uint8Array(readFileSync(`${dir}/slot-${String(slot).padStart(2, '0')}.bin`));
type Manifest = { slots: { slot: number; used: boolean; name: string }[]; presets: { structure: number; name: string; values: number[] }[]; palette: { entries: { pos: number; bytes: number[] }[] } };
const manifest = (dir: string): Manifest => JSON.parse(readFileSync(`${dir}/manifest.json`, 'utf8'));

/** the stand-in FM-1 holding the owner's 12-03 bank, presets (v1 and v2) and palette, linked to an editor's palette */
/** the stand-in FM-1, the editor's link to it and its palette */
interface Owner { fm1: PaletteFm1; palette: Palette; link: DeviceLink }
async function owner(): Promise<Owner> {
  const mem = new Map<string, string>();
  const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
  Object.assign(globalThis, { localStorage: storage, window: globalThis });
  const fm1 = new PaletteFm1({ features25: FEATURE25_SLOT_GET | FEATURE5_FX_DRAWERS | FEATURE25_PRESET_OVER_FACTORY, features26: FEATURE26_PALETTE_TEMPO | FEATURE26_PRESET_V2, presetRoom: 128 });
  Object.assign(navigator, { requestMIDIAccess: async () => ({ inputs: new Map([[fm1.i.id, fm1.i]]), outputs: new Map([[fm1.o.id, fm1.o]]), onstatechange: null }) });
  const man = manifest(NOW);
  for (const s of man.slots) {
    if (!s.used) continue;
    const b = bin(NOW, s.slot);
    fm1.slots[s.slot - 1] = { slot: s.slot - 1, used: true, length: b.length, name: s.name };
    fm1.bins[s.slot - 1] = b;
  }
  fm1.presets = man.presets.filter((p) => p.values.length).map((p) => ({ structure: hex(p.structure), name: p.name, q16: p.values }));
  const v2 = JSON.parse(readFileSync(`${NOW}/presets-v2.json`, 'utf8')) as { records: { structureHex: string; name: string; words: number[] }[] };
  for (const r of v2.records) fm1.presets.push({ structure: r.structureHex, name: r.name, q16: r.words.slice(1, 1 + (r.words[0] & 0x3ff)), words: r.words });
  for (const e of man.palette.entries) fm1.entries[e.pos - 1] = decodePaletteEntry(e.bytes);
  const link = new DeviceLink();
  await link.connect();
  const names = Object.keys(FM1_PRESETS);
  const ports = {
    device: link, candidates: () => names.map((name) => ({ name, patch: FM1_PRESETS[name], factory: true })), live: () => false, current: () => FM1_PRESETS['Monolith D'](),
    versions: () => [], open: () => {}, kept: () => {}, liveOff: () => {}, say: () => {}, full: () => {}, changed: () => {},
  } satisfies Partial<PalettePorts>;
  // (the ports Update palette uses; the rest of the editor is not here)
  const palette = new Palette(ports as unknown as PalettePorts, storage);
  await palette.connected();
  return { fm1, palette, link };
}

/** what the FM-1 plays for position `pos`, as firmware 1.34.0 finds an entry's presets (pages_ui.c dp_preset_of: the
 *  user record of its name under the entry's namespace, else under the device's structure, then its drawer's) and takes
 *  them (ds_check: only a record of the drawer the slot holds, a v2 one by its DRAWER section): each named device's preset
 *  name and its values, or null where it plays the bare slot */
async function plays(fm1: PaletteFm1, link: DeviceLink, pos: number): Promise<{ name: string; values: number[] | null }[]> {
  const e = fm1.entries[pos]!, read = (await readFm1Bin(link, fm1.bins[e.slot]!, fm1.slots[e.slot].name))!.patch;
  return e.devices.map((x) => {
    const asm = layout(read).devs[x.dev]?.asm, a = asm === undefined ? undefined : assemblyById(read, asm);
    const d = a && todayDrawer(read, a), base = d?.base ?? '', scope = d?.key ?? base;
    const find = (k: string) => fm1.presets.find((p) => p.structure === k && p.name.toUpperCase() === x.name.toUpperCase());
    const r = x.pstructure ? find(hex(x.pstructure)) : find(base) ?? find(scope);
    const drawer = r?.words ? decodePresetV2(r.words)?.drawer : undefined;
    const key = drawer ? drawerPresetStructure(r!.structure, drawer) : r?.structure;
    return { name: x.name, values: r && (key === scope || key === base) ? r.q16 : null };
  });
}

describe.skipIf(!here)("the owner's FM-1: presets of the older factory drawers (1.34.1)", () => {

  it('12-03: six entries play the bare patch; Update palette counts, translates, points them back and Undo restores', async () => {
    const { fm1, palette, link } = await owner();
    const was = { entries: structuredClone(fm1.entries), presets: fm1.presets.map((p) => `${p.structure} ${p.name}`) };
    const bare = [];
    for (const pos of [0, 1, 2, 5, 6, 7]) bare.push(...(await plays(fm1, link, pos)).map((p) => p.values));
    expect(bare).toEqual([null, null, null, null, null, null]);
    expect((await plays(fm1, link, 4))[0].values).not.toBeNull();   // (CANVAS 2: Canvas has no Drive, its drawer fits)

    expect(await palette.olderEntries()).toBe(6);
    const plan = await palette.planUpdate();
    if (typeof plan === 'string') throw new Error(plan);
    expect(plan.items.map((i) => i.pos)).toEqual([0, 1, 2, 5, 6, 7]);
    expect(plan.items.every((i) => !i.row.opt)).toBe(true);
    expect(plan.current).toBe(2);
    const r = await palette.update(plan.items);
    await fm1.quiet();
    expect(r.entries).toHaveLength(6);

    for (const pos of [0, 1, 2, 5, 6, 7]) {
      const [p] = await plays(fm1, link, pos);
      expect(p.values, `${pos + 1} · ${p.name}`).not.toBeNull();
      expect(p.name).toBe(was.entries[pos]!.devices[0].name);   // (its own name: never numbered)
    }
    // (HERA 6 2 and 3 had their v2 twins already, the 1.34.0 editor's translations: pointed at, not written again)
    const added = fm1.presets.filter((p) => !was.presets.includes(`${p.structure} ${p.name}`)).map((p) => p.name).sort();
    expect(added).toEqual(['ALGO FOUR 3', 'EXPANDER S 2', 'IO 4 2', 'TREMOR']);
    expect(fm1.entries[0]!.devices[0].pstructure).toBe(0x24fe2e10);
    expect(await palette.olderEntries()).toBe(0);

    await r.undo!();
    await fm1.quiet();
    expect(fm1.entries).toEqual(was.entries);
    expect(fm1.presets.map((p) => `${p.structure} ${p.name}`).sort()).toEqual([...was.presets].sort());
  }, 120_000);

  it("12-03: the connect banner counts the older drawers' presets, writes each under its own name and points the entries at them", async () => {
    const { fm1, palette, link } = await owner();
    const list = await olderOnFm1(link);
    const drawers = list.filter((o) => o.drawer);
    expect(drawers.map((o) => o.update.name)).toEqual(expect.arrayContaining(['HERA 6 2', 'IO 4 2', 'TREMOR', 'EXPANDER S 2', 'ALGO FOUR 3']));
    // (a current TREMOR of other values: asked, never numbered; left unless ticked)
    const tremor = drawers.find((o) => o.update.name === 'TREMOR' && o.original.structure === '4634bc18')!;
    fm1.presets.push({ structure: tremor.update.structure, name: 'TREMOR', q16: tremor.update.values.map(() => 0) });
    const again = await olderOnFm1(link);
    expect(again.filter(drawerClash).map((o) => o.update.name)).toEqual(['TREMOR']);
    const r = await updateOlderOnFm1(again, link);
    expect(r.line).toContain('TREMOR (the FM-1');
    const moved = await palette.repointOlderDrawers();
    await fm1.quiet();
    expect(moved.done).toEqual([0, 1, 2, 5, 7]);
    for (const pos of moved.done) expect((await plays(fm1, link, pos))[0].values).not.toBeNull();
    expect((await plays(fm1, link, 6))[0].values).toBeNull();   // (TREMOR left: the FM-1's current one stays)
    // (the originals stay for slots that still hold the older drawer)
    expect(fm1.presets.some((p) => p.structure === '4634bc18' && p.name === 'IO 4 2')).toBe(true);
    await moved.undo();
    await r.undo();
    await fm1.quiet();
  }, 120_000);
});

describe.skipIf(!here)("the owner's edited slots: conversions never lose settings (1.34.1)", () => {
  /** the 12-03 FM-1 with an 11-30 slot back at slot 22 under `name`, palette position 4 (ORACLE V, no preset) on it
   *  with the 11-30 entry `pos` */
  async function withOld(slot: number, name: string, pos: number): Promise<Owner & { patch: FromFm1 | null }> {
    const o = await owner();
    const b = bin(OLD, slot);
    o.fm1.slots[21] = { slot: 21, used: true, length: b.length, name };
    o.fm1.bins[21] = b;
    const e: PaletteEntry = { ...decodePaletteEntry(manifest(OLD).palette.entries[pos - 1].bytes)!, slot: 21, name };
    o.fm1.entries[3] = e;
    await o.palette.connected();
    return { ...o, patch: await readFm1Bin(o.link, b, name) };
  }

  it('HERA 6 (Output level 1.00) and EXPANDER S (Output 0.40, Harmonizer on) never convert to the factory patch with a preset', async () => {
    for (const [slot, name, pos, lists] of [[4, 'HERA 6 PAD', 1, ['Output level 1.00 → 0.39']], [6, 'EXPANDER S W', 6, ['Output level', 'Harmonizer on → off']]] as const) {
      const { fm1, palette, link, patch } = await withOld(slot, name, pos);
      expect(convertible(patch!.patch, name, (q) => link.encodeFor(q), { revisions: true }), name).toBeNull();
      const plan = await palette.planUpdate();
      if (typeof plan === 'string') throw new Error(plan);
      const row = plan.items.find((i) => i.pos === 3)!;
      // (no plain fold: only Fold anyway, unticked, listing every setting it drops)
      expect(row.row.opt, name).toBe('anyway');
      for (const s of lists) expect(row.row.notes.join(' '), name).toContain(s);
      const r = await palette.update(plan.items.filter((i) => !i.row.opt));
      await fm1.quiet();
      expect(fm1.bins[21], name).toEqual(bin(OLD, slot));
      expect(fm1.entries[3]!.slot, name).toBe(21);
      await r.undo?.();
    }
  }, 240_000);

  it('GROWL onto the factory IO 4: only Fold anyway, listing the Output level and the Harmonizer it drops; its Drive goes into its preset', async () => {
    const { fm1, palette } = await withOld(22, 'GROWL', 3);
    const plan = await palette.planUpdate();
    if (typeof plan === 'string') throw new Error(plan);
    const row = plan.items.find((i) => i.pos === 3)!;
    expect(row.row.opt).toBe('anyway');
    expect(row.row.notes[0]).toContain('Output level 1.00 → 0.74');
    expect(row.row.notes[0]).toContain('Harmonizer on → off');
    expect(row.row.notes[0]).not.toContain('Drive');
    // (the Drive's settings are its card's: the preset GROWL holds them, so they are not dropped)
    const drive = row.fold!.sound.modules.filter((m) => m.type === 'shape').map((m) => [m.params.drive, m.params.mode, m.params.sym].map((v) => Math.round(v * 100) / 100));
    expect(drive).toEqual([[1.93, 2, 0.94], [1.93, 2, 0.94]]);
    const r = await palette.update(plan.items.filter((i) => !i.row.opt));
    await fm1.quiet();
    expect(fm1.slots[21].used).toBe(true);
    expect(fm1.entries[3]!.slot).toBe(21);
    await r.undo?.();
  }, 120_000);
});
