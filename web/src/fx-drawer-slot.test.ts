// SPDX-License-Identifier: GPL-3.0-only
// Update FX drawer on a patch opened from an FM-1 slot (1.35.2; owner 2026-12-04: "when i load slot 1: 'uses an older fx
// drawer: hera 6 (1.32)' … i click the link, it says it worked, then when i refresh and reconnect and reload slot 1, it
// does not update"). 1.35.1 updated only the editor's copy (and, under Live, the patch the FM-1 plays); the slot kept
// its 1.32 drawer unless Store on FM-1 followed. Now the click writes the slot it was opened from too (D-1238 amended):
// only a slot that still holds the bytes it was opened from, only on an FM-1 from 1.34.1, with one Undo for both. The
// stand-in FM-1 (test-palette-fm1.ts) runs firmware 1.35.0; its palette's position 1 plays slot 1, a 1.32 Hera 6.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { assemblyById, descendants } from './assembly';
import { readFm1Bin, updateFm1Drawers } from './bank';
import { catchUpOffer, drawerOpen, type CatchUpPorts } from './catch-up';
import { setFactoryPresets } from './device-presets';
import { DeviceLink } from './device';
import './factory-presets';
import { DC_PARAM } from './fx-dc';
import { removeEffect } from './fx-drawer';
import { drawerScope } from './fx-preset';
import { olderDrawers, todayDrawer } from './older-drawer';
import { Palette, type PalettePorts, type SlotOrigin } from './palette';
import { type Patch } from './patch';
import { drawerUpdateLine, olderFxDrawers, updateAllDrawersLine, updateFxDrawersIn } from './patch-update';
import { entryOf, sameBytes } from './preset-fit';
import { FM1_PRESETS } from './presets';
import { PaletteFm1 } from './test-palette-fm1';

const mem = new Map<string, string>();
const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
beforeEach(() => {
  mem.clear();
  (globalThis as { localStorage?: unknown }).localStorage = storage;
  setFactoryPresets([]);
});

/** factory Hera 6 as 1.32 built its drawer (no DUCK, the Drive without its dc row), named Old Hera */
function oldHera(): Patch {
  const p = FM1_PRESETS['Hera 6']();
  p.name = 'Old Hera';
  const a = p.assemblies!.find((x) => drawerScope(p, x))!;
  const d = todayDrawer(p, a)!;
  const form = olderDrawers(d.base, d.effects).find((f) => f.duck)!;
  const s = drawerScope(p, assemblyById(p, a.id)!)!;
  const dc = (t: { module: number; param: string }): boolean => t.param === DC_PARAM && p.modules.find((m) => m.id === t.module)?.type === 'shape';
  for (const i of form.dc) for (const card of [s.effects[i], ...descendants(p, s.effects[i])]) card.params = card.params.filter((r) => !dc(r));
  removeEffect(p, s.effects[s.effects.length - 1].id);
  return p;
}

/** the editor's link to `fm1` (connected again: a page reload), a palette on it, and the editor's side of the catch-up:
 *  the open patch, its undo steps, the FM-1 slot it came from, the lines said and the last Undo */
async function editorOn(fm1: PaletteFm1) {
  const g = globalThis as unknown as { window?: unknown; navigator: { requestMIDIAccess?: unknown } };
  g.window ??= globalThis;
  g.navigator.requestMIDIAccess = async () => ({ inputs: new Map([[fm1.i.id, fm1.i]]), outputs: new Map([[fm1.o.id, fm1.o]]), onstatechange: null });
  const link = new DeviceLink();
  await link.connect();
  const ed = { patch: null as Patch | null, steps: [] as Patch[], slot: null as SlotOrigin | null, said: [] as string[], undo: null as (() => void) | null };
  const pal: PalettePorts = {
    device: link, candidates: () => [], live: () => false, current: () => ed.patch!, versions: () => [],
    open: (patch, x) => { ed.patch = patch; ed.slot = x.slot ?? null; },   // (as main.ts's loadNamed from the palette)
    kept: () => {}, liveOff: () => {}, say: (t) => void ed.said.push(t), full: () => {}, changed: () => {},
  };
  const palette = new Palette(pal, storage);
  link.onEvent = (e) => { if (e.kind === 'palette') palette.received(e.now); };
  await palette.connected();
  const ports: CatchUpPorts = {
    patch: () => ed.patch!,
    transact: (fn) => { ed.steps.push(structuredClone(ed.patch!)); fn(); return true; },
    undo: () => { ed.patch = ed.steps.pop()!; },
    openedFrom: () => '',
    open: (p) => { ed.patch = p; },
    say: (t) => void ed.said.push(t),
    sayUndo: (t, undo) => { ed.said.push(t); ed.undo = undo; },
    askName: async () => null,
    palettes: { all: () => [], setSound: () => false },
    device: link,
    palette: () => palette,
    refresh: () => {},
    fm1Slot: () => ed.slot,
    setFm1Slot: (o) => { ed.slot = o; },
  };
  return { link, palette, ed, ports };
}

/** an FM-1 on firmware `firmware` whose slot 1 holds the 1.32 Hera 6 as OLD HERA, palette position 1 playing it */
async function fm1With(firmware: [number, number, number] = [1, 35, 0]): Promise<{ fm1: PaletteFm1; bin: Uint8Array }> {
  const fm1 = new PaletteFm1({ firmware });
  const { link } = await editorOn(fm1);
  const p = oldHera(), bin = link.encodeFor(p);
  fm1.slots[0] = { slot: 0, used: true, length: bin.length, name: 'OLD HERA' };
  fm1.bins[0] = bin;
  fm1.entries[0] = entryOf(p, 0);
  return { fm1, bin };
}

/** the patch slot 1 holds now, as the editor reads it back */
const slotPatch = async (fm1: PaletteFm1): Promise<Patch> => (await readFm1Bin({ getPattern: async () => null }, fm1.bins[0]!, 'OLD HERA'))!.patch;

describe("Update FX drawer on a patch opened from an FM-1 slot (owner 2026-12-04, D-1238 amended)", () => {
  it("the owner's report: open slot 1 from the palette, Update FX drawer, reconnect, open slot 1 again: it is updated", async () => {
    const { fm1, bin } = await fm1With();
    const a = await editorOn(fm1);
    await a.palette.click(0);
    expect(catchUpOffer(a.ed.patch!)).toEqual({ text: 'Uses an older FX drawer: Hera 6 (1.32)', label: 'Update FX drawer', kind: 'drawer' });
    const want = updateFxDrawersIn(a.ed.patch!)!;
    await drawerOpen(a.ports);
    await fm1.quiet();
    // (a page reload: connected again, slot 1 opened again from the palette: today's drawer, no offer)
    const b = await editorOn(fm1);
    await b.palette.click(0);
    expect(olderFxDrawers(b.ed.patch!)).toEqual([]);
    expect(catchUpOffer(b.ed.patch!)?.kind).not.toBe('drawer');
    expect(olderFxDrawers(await slotPatch(fm1))).toEqual([]);
    // (the line; the slot: the update and nothing else, under its name; the palette entry as it was)
    expect(a.ed.said.at(-1)).toBe(`Updated the FX drawer of slot 1 on the FM-1. ${drawerUpdateLine(want.updated[0])}`);
    expect(olderFxDrawers(a.ed.patch!)).toEqual([]);
    expect(fm1.slots[0]).toMatchObject({ used: true, name: 'OLD HERA' });
    expect(sameBytes(fm1.bins[0]!, a.link.encodeFor(want.patch))).toBe(true);
    expect(sameBytes(fm1.bins[0]!, bin)).toBe(false);
    expect(fm1.entries[0]).toMatchObject({ slot: 0, name: 'OLD HERA' });
    expect(b.ed.slot).toMatchObject({ slot: 0, name: 'OLD HERA' });
  });

  it('Undo puts back the editor\'s drawer and the slot\'s bytes', async () => {
    const { fm1, bin } = await fm1With();
    const a = await editorOn(fm1);
    await a.palette.click(0);
    const before = JSON.stringify(a.ed.patch);
    await drawerOpen(a.ports);
    await fm1.quiet();
    a.ed.undo!();
    await vi.waitFor(() => expect(a.ed.said.at(-1)).toBe('The FX drawer is back as before, in the editor and in FM-1 slot 1'));
    expect(JSON.stringify(a.ed.patch)).toBe(before);
    expect(sameBytes(fm1.bins[0]!, bin)).toBe(true);
    expect(a.ed.said.at(-1)).toBe('The FX drawer is back as before, in the editor and in FM-1 slot 1');
    expect(a.ed.slot && sameBytes(a.ed.slot.bin, bin)).toBe(true);
  });

  it('refused, nothing changed, when the slot changed on the FM-1 since it was opened', async () => {
    const { fm1 } = await fm1With();
    const a = await editorOn(fm1);
    await a.palette.click(0);
    const before = JSON.stringify(a.ed.patch);
    const other = oldHera();
    other.modules.find((m) => m.type === 'output')!.params.level = 0.5;   // (SAVE on the FM-1 after a knob turn)
    fm1.bins[0] = a.link.encodeFor(other);
    const changed = fm1.bins[0];
    await drawerOpen(a.ports);
    await fm1.quiet();
    expect(a.ed.said.at(-1)).toBe('FM-1 slot 1 no longer holds the OLD HERA opened from it: it changed since, on the FM-1 or stored from elsewhere. Nothing was updated: open it again, then Update FX drawer');
    expect(JSON.stringify(a.ed.patch)).toBe(before);
    expect(fm1.bins[0]).toBe(changed);
  });

  it('refused for an FM-1 older than 1.34.1, the slot and the editor as they were', async () => {
    const { fm1, bin } = await fm1With([1, 34, 0]);
    const a = await editorOn(fm1);
    await a.palette.click(0);
    const before = JSON.stringify(a.ed.patch);
    await drawerOpen(a.ports);
    expect(a.ed.said.at(-1)).toMatch(/^Update the FM-1 first: it runs Matryoshka 1\.34\.0,/);
    expect(JSON.stringify(a.ed.patch)).toBe(before);
    expect(sameBytes(fm1.bins[0]!, bin)).toBe(true);
  });

  it('a patch from no FM-1 slot: updated in the editor, and the line says Store on FM-1 keeps it', async () => {
    const { fm1, bin } = await fm1With();
    const a = await editorOn(fm1);
    a.ed.patch = oldHera();
    const want = updateFxDrawersIn(a.ed.patch)!;
    await drawerOpen(a.ports);
    expect(a.ed.said.at(-1)).toBe(`Updated in the editor; Store on FM-1 to keep it. ${drawerUpdateLine(want.updated[0])}`);
    expect(sameBytes(fm1.bins[0]!, bin)).toBe(true);
  });

  it('the Library\'s Update FX drawers in all patches says it leaves the FM-1\'s slots as they are', () => {
    const p = oldHera(), u = updateFxDrawersIn(p)!;
    expect(updateAllDrawersLine([{ name: 'Old pad', updated: u.updated }])).toBe(`Updated the FX drawers of 1 patch in this browser: Old pad (${drawerUpdateLine(u.updated[0])}). The FM-1's slots are left as they are: Update FX drawers on the FM-1, beside Send bank to FM-1, updates them`);
  });

  it('Update FX drawers on the FM-1: each slot with an older drawer written back updated, the others untouched; Undo puts back each slot still holding what it wrote', async () => {
    const { fm1, bin } = await fm1With();
    const a = await editorOn(fm1);
    const today = FM1_PRESETS['Hera 6'](), other = oldHera();
    other.name = 'Other';
    other.modules.find((m) => m.type === 'output')!.params.level = 0.5;
    const put = (slot: number, p: Patch, name: string): Uint8Array => {
      const b = a.link.encodeFor(p);
      fm1.slots[slot] = { slot, used: true, length: b.length, name };
      fm1.bins[slot] = b;
      return b;
    };
    const todayBin = put(1, today, 'HERA 6'), otherBin = put(2, other, 'OTHER');
    const steps: string[] = [];
    const r = await updateFm1Drawers(a.link, await a.link.readBank(), (i, n, s) => void steps.push(`${i + 1}/${n} ${s.name}`));
    await fm1.quiet();
    expect(steps).toEqual(['1/3 OLD HERA', '2/3 HERA 6', '3/3 OTHER']);
    const line = drawerUpdateLine(updateFxDrawersIn(oldHera())!.updated[0]);
    expect(r.line).toBe(`Updated the FX drawers of 2 FM-1 slots: 01 OLD HERA (${line}); 03 OTHER (${line})`);
    expect(sameBytes(fm1.bins[0]!, a.link.encodeFor(updateFxDrawersIn(oldHera())!.patch))).toBe(true);
    expect(sameBytes(fm1.bins[1]!, todayBin)).toBe(true);
    expect(olderFxDrawers((await readFm1Bin({ getPattern: async () => null }, fm1.bins[2]!, 'OTHER'))!.patch)).toEqual([]);
    expect(fm1.slots.slice(0, 3).map((s) => s.name)).toEqual(['OLD HERA', 'HERA 6', 'OTHER']);
    fm1.bins[2] = otherBin;   // (slot 3 written over since: Undo leaves it)
    expect(await r.undo!()).toBe("The FM-1's slots are back as before, but 03 OTHER (changed since), left as it is");
    expect(sameBytes(fm1.bins[0]!, bin)).toBe(true);
    expect((await updateFm1Drawers(a.link, [fm1.slots[1]])).line).toBe('No slot on the FM-1 has an older factory FX drawer');
  });
});
