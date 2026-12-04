// SPDX-License-Identifier: GPL-3.0-only
// The editor's side of catching up old patches (D-1665..D-1669, D-1238, patch-update.ts does the work): the status line
// offers Update instrument on a patch with an older factory instrument, else Update FX drawer on one whose FX drawer is a
// factory drawer as an older release built it, else Convert on a patch that is a factory patch plus presets; Library ›
// Your patches offers Convert per patch. Convert saves the presets (asking a name for new ones), points the saved
// palettes' sounds and a linked FM-1's palette entries that used the patch at the factory patch, writes the factory patch
// back to the FM-1 slot that held the patch, and moves the saved patch to the Replaced history: all with one Undo. Never
// on its own.
import { deviceName, readFm1Bin } from './bank';
import { parentOf } from './assembly';
import { storeFullText, type DeviceLink, type Sent } from './device';
import { isNumbered, type Palette, type SlotOrigin } from './palette';
import type { Patch } from './patch';
import { runningVersion } from './fm1-version';
import { convertible, convertKeep, convertText, drawerUpdateLine, drawerUpdateRefusal, olderFxDrawers, olderInstruments, updateFxDrawer, updateFxDrawersIn, updateInstrument, updateLine, type Convertible } from './patch-update';
import { entryOf, sameBytes, truePresetNames } from './preset-fit';
import { presetsSaved, sendToFm1 } from './preset-sync';
import { FM1_PRESETS } from './presets';
import type { PaletteEntry } from './protocol';
import { soundOf, type PaletteSound, type SavedPaletteStore } from './saved-palettes';
import { encodePatch } from './patchbin';
import { structureAndRows } from './structure';

/** what the editor lends the catch-up steps */
export interface CatchUpPorts {
  /** the open patch */
  patch(): Patch;
  /** one undo step of the editor (Editor.transact) */
  transact(fn: () => void): boolean;
  undo(): void;
  /** the name in Your patches the open patch was opened from or saved as, '' none */
  openedFrom(): string;
  /** put `p` in the editor (no Undo of its own: Convert's covers it), as opened from Your patches' `from` ('' none) */
  open(p: Patch, from: string): void;
  /** a line for the status line */
  say(line: string): void;
  /** with an Undo button */
  sayUndo(line: string, undo: () => void): void;
  /** asks a name ("Name for the new preset"), `initial` filled in; null cancelled */
  askName(initial: string): Promise<string | null>;
  palettes: Pick<SavedPaletteStore, 'all' | 'setSound'>;
  device: DeviceLink;
  palette(): Palette | null;
  /** the Library's lists to reread */
  refresh(): void;
  /** the FM-1 slot the open patch was opened from (the palette's SlotOrigin), null none */
  fm1Slot(): SlotOrigin | null;
  /** that slot holds `o` now (Update FX drawer wrote it, or its Undo put it back) */
  setFm1Slot(o: SlotOrigin): void;
}

/** the status line's offer for `p`: Update instrument first (it keeps the FX drawer: Update FX drawer may follow), else
 *  Update FX drawer (a Convert may follow), else Convert; null none */
export function catchUpOffer(p: Patch): { text: string; label: string; kind: 'update' | 'drawer' | 'convert' } | null {
  const older = olderInstruments(p);
  if (older.length) {
    const names = older.map((o) => `${o.name}${o.fromTag ? ` (${o.fromTag})` : ''}`);
    return { text: `Uses an older ${names.join(', ')}`, label: older.length > 1 ? 'Update instruments' : 'Update instrument', kind: 'update' };
  }
  const drawers = olderFxDrawers(p);
  if (drawers.length) {
    const names = drawers.map((o) => `${o.label} (${o.release})`);
    return drawers.length > 1
      ? { text: `Uses older FX drawers: ${names.join(', ')}`, label: 'Update FX drawers', kind: 'drawer' }
      : { text: `Uses an older FX drawer: ${names[0]}`, label: 'Update FX drawer', kind: 'drawer' };
  }
  const c = convertible(p);
  return c ? { text: convertText(c), label: 'Convert', kind: 'convert' } : null;
}

/** Update instrument on every older factory instrument of the open patch (Q14): one undo step, its line with Undo */
export function updateOpen(ports: CatchUpPorts): void {
  let lines: string[] = [];
  const ok = ports.transact(() => {
    const p = ports.patch();
    lines = olderInstruments(p).flatMap((o) => { const u = updateInstrument(p, o.asm); return u ? [updateLine(u)] : []; });
  });
  if (!ok || !lines.length) return ports.say('No instrument to update: its values do not translate to the current version');
  ports.sayUndo(`Updated ${lines.join('; ')}`, () => ports.undo());
}

/** whether `shown`, the patch open in the editor, is the patch FM-1 slot `name` holds (`base`, its own patch as read): its
 *  name is the slot's (or the slot's is it numbered, as Add to palette names a slot), and its devices are the slot's,
 *  device for device (each top card's structure, without the FX drawers, which an update or a drawer preset changes) */
export function slotShows(name: string, base: Patch, shown: Patch): boolean {
  const label = deviceName(shown.name.trim() || 'PATCH');
  const devices = (p: Patch): string => JSON.stringify((p.assemblies ?? []).filter((a) => !parentOf(p, a.id)).map((a) => structureAndRows(p, a).structure));
  return (label === name || isNumbered(name, label)) && devices(shown) === devices(base);
}

/**
 * Update FX drawer on every instrument of the open patch with an older factory FX drawer (D-1238): one undo step, its
 * line with Undo. Refused while linked to an FM-1 older than 1.34.1, which would no longer play the presets saved with
 * the older drawer. A patch opened from an FM-1 slot (fm1Slot) has that slot written too (the existing store path,
 * DeviceLink.uploadSlot, under the slot's name): the slot's own patch updated the same, not the editor's other edits or
 * a palette entry's presets, and only while the slot holds the bytes it was opened from and is the patch the editor
 * shows (slotShows), else nothing is updated (owner 2026-12-04: the editor said it worked and the slot kept its old
 * drawer). A patch the editor opens while the slot is read (a palette switch followed under Live: rig 2026-12-04, the
 * click wrote the slot of the patch before) stops it, nothing updated. The Undo puts the slot's bytes back too. Any
 * other patch is updated in the editor (Live sends it as any structural change); Store on FM-1 keeps it.
 */
export async function drawerOpen(ports: CatchUpPorts): Promise<void> {
  const d = ports.device;
  const refused = d.connected ? drawerUpdateRefusal(runningVersion(d.info)) : null;
  if (refused) return ports.say(refused);
  const shown = ports.patch(), origin = d.connected ? ports.fm1Slot() : null;
  let slot: Patch | null = null;
  if (origin) {
    const n = origin.slot + 1;
    const moved = (): boolean => ports.patch() !== shown || ports.fm1Slot() !== origin;
    const changed = `The open patch changed while FM-1 slot ${n} was read: nothing was updated`;
    let now: Uint8Array | null;
    try {
      now = await d.readSlotBin(origin.slot);
    } catch (e) {
      return ports.say(`FM-1 slot ${n} could not be read (${(e as Error).message}): nothing was updated`);
    }
    if (moved()) return ports.say(changed);
    if (!now || !sameBytes(now, origin.bin)) return ports.say(`FM-1 slot ${n} no longer holds the ${origin.name} opened from it: it changed since, on the FM-1 or stored from elsewhere. Nothing was updated: open it again, then Update FX drawer`);
    const base = origin.patch ?? (await readFm1Bin(d, now, origin.name))?.patch;
    if (moved()) return ports.say(changed);
    // (the slot about to be written is the patch on screen, checked right before: an origin any path left behind writes
    // nothing)
    if (!base) return ports.say(`FM-1 slot ${n} could not be read back into a patch: nothing was updated`);
    if (!slotShows(origin.name, base, shown)) return ports.say(`FM-1 slot ${n} holds ${origin.name}, not the patch open in the editor (${shown.name}): nothing was updated`);
    slot = updateFxDrawersIn(base)?.patch ?? null;
  }
  let lines: string[] = [];
  const ok = ports.transact(() => {
    const p = ports.patch();
    lines = olderFxDrawers(p).flatMap((o) => { const u = updateFxDrawer(p, o.asm); return u ? [drawerUpdateLine(u)] : []; });
  });
  if (!ok || !lines.length) return ports.say('No FX drawer to update: it does not become today\'s factory drawer keeping every effect');
  const what = lines.join('; '), done = ports.patch();
  if (!origin || !slot) return ports.sayUndo(`Updated in the editor; Store on FM-1 to keep it. ${what}`, () => ports.undo());
  const n = origin.slot + 1;
  let sent: Sent;
  try {
    sent = await d.uploadSlot(origin.slot, origin.name, slot);
  } catch (e) {
    return ports.sayUndo(`Updated in the editor; writing FM-1 slot ${n} failed (${(e as Error).message}): Store on FM-1 to keep it. ${what}`, () => ports.undo());
  }
  // (the origin and the editor's Undo are the open patch's only while it is still open: a palette switch followed since
  // has its own)
  const written: SlotOrigin = { ...origin, bin: sent.bin, patch: slot };
  if (ports.fm1Slot() === origin) ports.setFm1Slot(written);
  ports.refresh();
  // (the slot's bytes go back only while it holds what this wrote)
  const back = async (mine: boolean): Promise<string> => {
    const editor = mine ? 'The FX drawer is back as before in the editor' : 'The editor has another patch open now, left as it is';
    try {
      const now = await d.readSlotBin(origin.slot);
      if (!now || !sameBytes(now, sent.bin)) return `${editor}; FM-1 slot ${n} changed since, so it was left as it is`;
      await d.uploadSlotBin(origin.slot, origin.name, origin.bin);
    } catch (e) {
      return `${editor}; putting FM-1 slot ${n} back failed (${(e as Error).message})`;
    }
    if (ports.fm1Slot() === written) ports.setFm1Slot(origin);
    ports.refresh();
    return mine ? `The FX drawer is back as before, in the editor and in FM-1 slot ${n}` : `FM-1 slot ${n} is back as before; ${editor.toLowerCase()}`;
  };
  ports.sayUndo(`Updated the FX drawer of slot ${n} on the FM-1. ${what}${sent.inline.length ? ` ${storeFullText(origin.name, sent.inline)}` : ''}`, () => {
    const mine = ports.patch() === done;
    if (mine) ports.undo();
    void back(mine).then((t) => ports.say(t));
  });
}

/** Convert the open patch (Q19); the editor then holds the factory patch with the presets */
export async function convertOpen(ports: CatchUpPorts): Promise<void> {
  const p = ports.patch();
  const c = await named(p, ports);
  if (!c) return;
  const from = ports.openedFrom();
  const back = structuredClone(p);
  const done = await convert(c, back, from, ports);
  ports.open(structuredClone(c.base), '');
  ports.sayUndo(done.line, () => void done.undo().then((t) => { ports.open(back, from); ports.say(t); ports.refresh(); }));
}

/** Convert saved patch `name` (Library › Your patches); the editor is left as it is */
export async function convertSaved(name: string, patch: Patch, ports: CatchUpPorts): Promise<void> {
  const c = await named(patch, ports);
  if (!c) return;
  const done = await convert(c, patch, name, ports);
  ports.refresh();
  ports.sayUndo(done.line, () => void done.undo().then((t) => { ports.say(t); ports.refresh(); }));
}

/** `p`'s Convert, a name asked for its new presets (filled with the patch's); null cancelled or not convertible */
async function named(p: Patch, ports: CatchUpPorts): Promise<Convertible | null> {
  let c = convertible(p);
  if (!c) { ports.say(`"${p.name}" is no factory patch plus presets any more`); return null; }
  if (!c.presets.some((x) => x.fresh)) return c;
  const name = await ports.askName(c.presets.find((x) => x.fresh)!.preset.name);
  if (!name) return null;
  c = convertible(p, name);
  if (!c) ports.say(`"${p.name}" cannot become a factory patch with a preset named ${name}`);
  return c;
}

/** Convert `c` of `patch` (Your patches' `from`, '' none): the steps and their Undo (see the top of this file) */
async function convert(c: Convertible, patch: Patch, from: string, ports: CatchUpPorts): Promise<{ line: string; undo: () => Promise<string> }> {
  const since = Date.now();
  const kept = convertKeep(c, from);
  const presets = c.presets.map((x) => x.preset);
  const stored = kept.stored.map((s) => s.put);
  const parts = [kept.line];
  // (the saved palettes: each sound that is this patch byte for byte becomes the factory patch with the presets)
  const bytes = encodePatch(patch, true);
  const sounds: { id: string; pos: number; was: PaletteSound }[] = [];
  for (const pal of ports.palettes.all()) {
    pal.sounds.forEach((s, pos) => {
      if (!s || !sameBytes(encodePatch(s.patch, true), bytes)) return;
      if (ports.palettes.setSound(pal.id, pos, soundOf(s.name, c.base, [...presets, ...stored]))) sounds.push({ id: pal.id, pos, was: s });
    });
  }
  if (sounds.length) parts.push(`${sounds.length} saved palette sound${sounds.length > 1 ? 's' : ''} now ${c.factory} with the preset`);
  // (a linked FM-1: the presets sent, the slot that holds the patch given the factory patch back, its palette entries
  // pointed at it with the presets)
  const d = ports.device;
  const fm1 = d.connected ? await presetsSaved(kept.stored, d, since).catch(() => null) : null;
  if (fm1) parts.push(fm1.line);
  // (a user preset of this browser the patch already had, which the FM-1 may lack: the entry names it)
  const own = c.presets.filter((x) => !x.fresh && !x.preset.factory).map((x) => x.preset);
  const sentOwn = d.connected && d.hasPresets && own.length ? await sendToFm1(own, d).catch(() => null) : null;
  let slot: { slot: number; name: string; bin: Uint8Array } | null = null;
  let entries: { pos: number; was: PaletteEntry }[] = [];
  if (d.connected) {
    try {
      // (only a slot that holds this patch byte for byte as this link writes it: one of its name holding anything else, a
      // version edited on the FM-1 say, is never written over)
      const want = d.encodeFor(patch), label = deviceName(patch.name.trim() || 'PATCH');
      const named = (await d.readBank()).filter((x) => x.used && x.name === label);
      let s: (typeof named)[number] | undefined, bin: Uint8Array | null = null;
      for (const x of named) {
        const b = x.length === want.length ? await d.readSlotBin(x.slot) : null;
        if (b && sameBytes(b, want)) { s = x; bin = b; break; }
      }
      if (!s && named.length) parts.push(`FM-1 slot ${named.map((x) => x.slot + 1).join(', ')} named ${label} holds another version of it: left as it is`);
      if (s && bin) {
        const factory = deviceName(c.factory);
        await d.uploadSlot(s.slot, factory, FM1_PRESETS[c.factory]());
        slot = { slot: s.slot, name: s.name, bin };
        // (an entry that names presets of its own keeps them: it played the slot with them, and plays the factory patch
        // with them the same; each device it leaves on the slot's values takes the converted patch's preset. Owner
        // 2026-12-03: "conversions never lose settings")
        const entry = (e: PaletteEntry): PaletteEntry => {
          const made = entryOf(truePresetNames(c.base, [...presets, ...stored]), s.slot, factory);
          const own = e.devices.filter((x) => x.name);
          return { ...made, devices: [...made.devices.filter((v) => !own.some((x) => x.dev === v.dev)), ...own].sort((a, b) => a.dev - b.dev), pattern: e.pattern };
        };
        entries = await ports.palette()?.rewriteEntries((e) => (e.slot === s.slot ? entry(e) : null)) ?? [];
        parts.push(`FM-1 slot ${s.slot + 1} is the factory ${c.factory} again${entries.length ? `, palette ${entries.map((x) => x.pos + 1).join(', ')} on it with the preset` : ''}`);
      }
    } catch (e) {
      parts.push(`the FM-1 was not changed: ${(e as Error).message}`);
    }
  }
  return {
    line: parts.join('; '),
    undo: async () => {
      const said: string[] = [];
      if (slot) {
        try {
          await d.uploadSlotBin(slot.slot, slot.name, slot.bin);
          const was = new Map(entries.map((x) => [x.pos, x.was]));
          await ports.palette()?.rewriteEntries((_e, pos) => was.get(pos) ?? null);
        } catch (e) {
          said.push(`; putting FM-1 slot ${slot.slot + 1} back failed (${(e as Error).message})`);
        }
      }
      for (const s of sounds) ports.palettes.setSound(s.id, s.pos, s.was);
      const t = [fm1 ? await fm1.undo() : '', sentOwn ? await sentOwn.undo() : ''].filter(Boolean).join('; ');
      kept.undo();
      return `${from ? `"${from}"` : 'The patch'} is back as before${t ? ` (${t})` : ''}${said.join('')}`;
    },
  };
}
