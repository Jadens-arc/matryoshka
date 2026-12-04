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

/** factory instrument patch `factory` as 1.32 built its drawer (no DUCK, the Drive without its dc row), named `name` */
function older(factory: string, name: string): Patch {
  const p = FM1_PRESETS[factory]();
  p.name = name;
  const a = p.assemblies!.find((x) => drawerScope(p, x))!;
  const d = todayDrawer(p, a)!;
  const form = olderDrawers(d.base, d.effects).find((f) => f.duck)!;
  const s = drawerScope(p, assemblyById(p, a.id)!)!;
  const dc = (t: { module: number; param: string }): boolean => t.param === DC_PARAM && p.modules.find((m) => m.id === t.module)?.type === 'shape';
  for (const i of form.dc) for (const card of [s.effects[i], ...descendants(p, s.effects[i])]) card.params = card.params.filter((r) => !dc(r));
  removeEffect(p, s.effects[s.effects.length - 1].id);
  return p;
}
const oldHera = (): Patch => older('Hera 6', 'Old Hera');

/** the editor's link to `fm1` (connected again: a page reload), a palette on it, and the editor's side of the catch-up:
 *  the open patch, its undo steps, the FM-1 slot it came from, the lines said and the last Undo. `live`: Live sync on, the
 *  FM-1 playing the editor's patch (a switch on the FM-1 is followed) */
async function editorOn(fm1: PaletteFm1, live = false) {
  const g = globalThis as unknown as { window?: unknown; navigator: { requestMIDIAccess?: unknown } };
  g.window ??= globalThis;
  g.navigator.requestMIDIAccess = async () => ({ inputs: new Map([[fm1.i.id, fm1.i]]), outputs: new Map([[fm1.o.id, fm1.o]]), onstatechange: null });
  const link = new DeviceLink();
  await link.connect();
  const ed = { patch: null as Patch | null, steps: [] as Patch[], slot: null as SlotOrigin | null, said: [] as string[], undo: null as (() => void) | null };
  const pal: PalettePorts = {
    device: link, candidates: () => [], live: () => live, current: () => ed.patch!, versions: () => [],
    open: (patch, x) => { ed.patch = patch; ed.slot = x.slot ?? null; },   // (as main.ts's loadNamed from the palette)
    kept: (slot) => { if (slot) ed.slot = slot; }, liveOff: () => {}, say: (t) => void ed.said.push(t), full: () => {}, changed: () => {},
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

/** an FM-1 at 1.35.0 whose slots 1..3 hold Hera 6, Algo Four and Expander S as 1.32 built their drawers (OLD HERA, OLD
 *  ALGO, OLD EXPANDER), palette positions 1..3 playing them; each slot's bytes */
async function threeSlots(): Promise<{ fm1: PaletteFm1; bins: Uint8Array[] }> {
  const fm1 = new PaletteFm1({ firmware: [1, 35, 0] });
  const { link } = await editorOn(fm1);
  const bins = ([['Hera 6', 'OLD HERA'], ['Algo Four', 'OLD ALGO'], ['Expander S', 'OLD EXPANDER']] as const).map(([factory, name], slot) => {
    const p = older(factory, name), bin = link.encodeFor(p);
    fm1.slots[slot] = { slot, used: true, length: bin.length, name };
    fm1.bins[slot] = bin;
    fm1.entries[slot] = entryOf(p, slot);
    return bin;
  });
  return { fm1, bins };
}

describe('the slot Update FX drawer writes is the one the editor shows (rig run 2026-12-04, build/release-1.35.2/qual/rig/fxdcheck.log)', () => {
  it('entries followed one after another under Live: a click on the offer while the editor follows the next entry writes no slot; then each entry\'s own click writes its own slot, Undo puts it back', async () => {
    const { fm1, bins } = await threeSlots();
    const a = await editorOn(fm1, true);
    // (the click's read of its slot waits until the editor has followed the next entry, as on the rig: SLOT_GET queued
    // behind the follow's own reads)
    const read = a.link.readSlotBin.bind(a.link);
    let hold: Promise<void> | null = null;
    a.link.readSlotBin = (s) => { const h = hold; hold = null; return h ? h.then(() => read(s)) : read(s); };
    const follow = async (pos: number, name: string): Promise<void> => {
      fm1.tap(pos);
      await vi.waitFor(() => expect(a.ed.patch?.name).toBe(name));
    };
    const unchanged = (): boolean[] => bins.map((b, i) => sameBytes(fm1.bins[i]!, b));
    await follow(0, 'OLD HERA');
    for (const [to, name] of [[1, 'OLD ALGO'], [2, 'OLD EXPANDER'], [0, 'OLD HERA'], [1, 'OLD ALGO']] as const) {
      let go!: () => void;
      hold = new Promise<void>((r) => { go = r; });
      const was = a.ed.slot!.slot;
      const click = drawerOpen(a.ports);
      await follow(to, name);
      go();
      await click;
      await fm1.quiet();
      expect(a.ed.said.at(-1)).toBe(`The open patch changed while FM-1 slot ${was + 1} was read: nothing was updated`);
      expect(unchanged()).toEqual([true, true, true]);
      expect(olderFxDrawers(a.ed.patch!)).toHaveLength(1);
      expect(a.ed.slot).toMatchObject({ slot: to, name });
      // (the offer of the entry open now: its own slot)
      const want = updateFxDrawersIn(a.ed.patch!)!;
      await drawerOpen(a.ports);
      await fm1.quiet();
      expect(a.ed.said.at(-1)).toBe(`Updated the FX drawer of slot ${to + 1} on the FM-1. ${drawerUpdateLine(want.updated[0])}`);
      expect(unchanged()).toEqual([0, 1, 2].map((i) => i !== to));
      a.ed.undo!();
      await vi.waitFor(() => expect(a.ed.said.at(-1)).toBe(`The FX drawer is back as before, in the editor and in FM-1 slot ${to + 1}`));
      expect(unchanged()).toEqual([true, true, true]);
    }
  });

  it('an origin that is not the open patch (any path that left it behind) writes nothing: the slot is checked against the open patch, name and structure, right before it is written', async () => {
    const { fm1, bins } = await threeSlots();
    const a = await editorOn(fm1);
    await a.palette.click(1);
    const algo = a.ed.slot;
    await a.palette.click(0);
    a.ed.slot = algo;
    const before = JSON.stringify(a.ed.patch);
    await drawerOpen(a.ports);
    await fm1.quiet();
    expect(a.ed.said.at(-1)).toBe('FM-1 slot 2 holds OLD ALGO, not the patch open in the editor (OLD HERA): nothing was updated');
    expect(JSON.stringify(a.ed.patch)).toBe(before);
    expect(bins.map((b, i) => sameBytes(fm1.bins[i]!, b))).toEqual([true, true, true]);
  });

  it("a second PALETTE_NOW of the same switch while the editor reads the slot (the rig's palette 1, HERA 6: no offer): the editor still follows it, its origin and offer the slot's", async () => {
    const { fm1 } = await threeSlots();
    const a = await editorOn(fm1, true);
    fm1.tap(1);
    await vi.waitFor(() => expect(a.ed.patch?.name).toBe('OLD ALGO'));
    // (the follow's first SLOT_GET waits until the second report is in)
    const read = a.link.readSlotBin.bind(a.link);
    let go!: () => void, held = false;
    const hold = new Promise<void>((r) => { go = r; });
    a.link.readSlotBin = (s) => { if (held) return read(s); held = true; return hold.then(() => read(s)); };
    fm1.tap(0);
    await vi.waitFor(() => expect(held).toBe(true));
    fm1.report();
    await fm1.quiet();
    go();
    await vi.waitFor(() => expect(a.ed.patch?.name).toBe('OLD HERA'));
    expect(a.ed.slot).toMatchObject({ slot: 0, name: 'OLD HERA' });
    expect(catchUpOffer(a.ed.patch!)).toEqual({ text: 'Uses an older FX drawer: Hera 6 (1.32)', label: 'Update FX drawer', kind: 'drawer' });
    await drawerOpen(a.ports);
    await fm1.quiet();
    expect(a.ed.said.at(-1)).toMatch(/^Updated the FX drawer of slot 1 on the FM-1\. Hera 6's FX drawer 1\.32/);
  });
});
