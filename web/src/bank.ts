// SPDX-License-Identifier: GPL-3.0-only
import type { BufferAllocation } from './signal-buffers';
// Library > Patches (#218): two columns. "In this browser" lists Your patches (saved.ts): each has → (into the FM-1
// column), Rename and Delete (at once, with Undo); a sandbox patch (over the FM-1's budget, patchbin.ts deviceBudget) is
// marked SANDBOX and has no working →. The community patches added in Library > Community (community.ts) are listed there
// too, with their authors, until saved as the user's own: their Delete takes them out again (un-adds them). Add from factory ▾ under the list puts a factory patch into the FM-1 column (the
// factory patches are only a source for it). "FM-1" always shows: without a device it is the offline copy of the bank
// (`matryoshka.bank`, each entry a factory patch by name or a copy of a patch; it takes new entries up to the 48 slots of a
// 1.26 FM-1, BANK_SLOTS, and keeps the up to 64 an older one could hold), edited here (order, rename,
// remove) and sent whole with Send bank to FM-1; with a device it is what the FM-1's slots really hold (readBank: read on
// connect and on entering the section; 48 slots on a 1.26 FM-1, 60 on an older one or a 1.26 one that kept that layout),
// named after the bank when it holds the offline copy, else "Unsaved bank" with
// Save as bank…. Nothing merges on its own. ← copies this browser's own copy of the slot's patch: one with the slot's name
// and binary length (bankCopy). Without one, firmware 1.26 or later sends the slot's binary back (SLOT_GET, with the stored
// patterns it links), which patch-reader.ts rebuilds with the assemblies this browser knows (readFm1Slot); older firmware
// cannot send a patch back (SLOT_INFO gives a name and a length), so such a slot has no ← there. One bank for
// now; several named banks are #220. To a 1.26 FM-1 each patch's patterns go into its pattern store first, then the patch
// (DeviceLink.uploadSlot, #1202). Restore FM-1 bank backup writes the bank backup this browser keeps (bank-backup.ts, made
// by the Flash tab before older firmware) back into the slots.
// HOME + PRESET on the FM-1 steps through the bank; with an empty bank it steps through the factory patches built into
// the firmware.
import { PatchRefused, sameBinary, storeFullText, type DeviceLink } from './device';
import { DEFS } from './modules';
import { validatePatch, type Patch } from './patch';
import { deviceBudget, encodePatch, type BudgetStore } from './patchbin';
import { EXAMPLE_PRESETS, FM1_PRESETS, PRESETS } from './presets';
import { BANK_SLOTS, holdsPatch, NAME_BYTES, SLOTS_MAX, slotLabel, type SlotInfo } from './protocol';
import { restoreBankBackup, savedSlots } from './bank-backup';
import { renamedKey } from './storage-key';
import { addCommunity, addedCommunity, onAddedChange, openCommunity, removeCommunity } from './community';
import { relocatedPatches } from './community-factory';
import { chipEl } from './sandbox';
import { isSaved, onSavedChange, putBackSaved, renameSaved, replacedPatches, REPLACED_PATCHES_MAX, restoreReplacedPatch, savedPatches, savePatch } from './saved';
import { convertible, convertText, drawerUpdateLine, drawerUpdateRefusal, olderFxDrawers, olderInstruments, updateAllDrawersLine, updateAllLine, updateAllSaved, updateAllSavedDrawers, updateFxDrawersIn, type DrawerUpdate } from './patch-update';
import { runningVersion } from './fm1-version';
import { showToast, showUndo } from './toast';
import { patchDragSource, type PatchDragItem } from './patch-drag';
import { linkedIds, readFromFm1, readLabel, type FromFm1 } from './patch-reader';
import { browserLibrary } from './assembly-match';

interface Entry {
  name: string;
  /** A stored graph; name-only entries resolve to current defaults or preserved former factory patches. */
  patch?: Patch;
}

/** the bank's name in the FM-1 column (one bank for now: #220 makes several, named) */
export const BANK_NAME = 'Bank';
const STORE = renamedKey('matryoshka.bank', 'modular-1.bank');
/** the old list of patches over the FM-1's budget (before #218): folded into Your patches on the next read */
const STORE_OVER = 'matryoshka.bank-over';

/** whether a patch fits the FM-1 (`store`: patchbin.ts BudgetStore), remembered by its content (a patch's budget takes a
 *  while to work out, and the Library rows ask again on every change) */
const fitsKnown = new Map<string, boolean>();
const fits = (p: Patch, allocation: BufferAllocation = 0, store: BudgetStore = 'assume'): boolean => {
  const key = allocation + store + JSON.stringify(p);
  let ok = fitsKnown.get(key);
  if (ok === undefined) {
    ok = deviceBudget(p, allocation, store).fits;
    if (fitsKnown.size >= 256) fitsKnown.clear();
    fitsKnown.set(key, ok);
  }
  return ok;
};

function loadOver(): Entry[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_OVER) ?? '[]') as Entry[];
    if (Array.isArray(raw)) return raw.filter((e) => typeof e?.name === 'string' && e.patch).map((e) => ({ name: e.name, patch: validatePatch(e.patch, DEFS) }));
  } catch {
    /* fall through: none */
  }
  return [];
}

/** factory defaults renamed since a bank was stored: the stored name, today's (the same instrument: a name-only entry
 *  follows it; a saved copy keeps the name it was saved under) */
const RENAMED: Record<string, string> = { 'Hera 3': 'Hera 6' };

function load(): Entry[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE) ?? 'null') as Entry[] | null;
    if (Array.isArray(raw)) {
      const ok = raw
        .map((e) => (e && !e.patch && typeof e.name === 'string' && RENAMED[e.name] ? { name: RENAMED[e.name] } : e))
        .filter((e) => typeof e?.name === 'string' && (e.patch ? true : e.name in PRESETS || e.name in relocatedPatches))
        .map((e) => e.patch ? { name: e.name, patch: validatePatch(e.patch, DEFS) }
          : e.name in FM1_PRESETS || e.name in relocatedPatches ? { name: e.name } : { name: e.name, patch: PRESETS[e.name]() })
        .slice(0, SLOTS_MAX);
      return ok;
    }
  } catch {
    /* fall through to the default */
  }
  return Object.keys(FM1_PRESETS).slice(0, BANK_SLOTS).map((name) => ({ name }));
}

function save(list: Entry[]): void {
  try {
    localStorage.setItem(STORE, JSON.stringify(list));
  } catch {
    /* storage blocked: the list is not remembered */
  }
}

const patchOf = (e: Entry): Patch => (e.patch ? e.patch : (FM1_PRESETS[e.name] ?? relocatedPatches[e.name])());
const copyOf = (p: Patch): Patch => validatePatch(JSON.parse(JSON.stringify(p)), DEFS);

/** the bank, with the patches that cannot go to the FM-1 moved out: the old over-budget list, and a copy that no longer
 *  fits (saved before the budget, or a larger factory build), go to Your patches (unless a patch of that name is there). A
 *  copy that fits a 1.26 FM-1 with its patterns stored stays (#1202) */
function reread(): Entry[] {
  let list = load();
  const misfit = list.filter((e) => e.patch && !fits(e.patch, 0, 'every'));
  const over = loadOver();
  for (const e of [...over, ...misfit]) if (!isSaved(e.name)) savePatch({ ...e.patch!, name: e.name });
  if (over.length) {
    try {
      localStorage.removeItem(STORE_OVER);
    } catch {
      /* storage blocked */
    }
  }
  if (misfit.length) {
    list = list.filter((e) => !misfit.includes(e));
    save(list);
  }
  return list;
}

/** put `e` into the list under its name (replacing a copy of that name; a factory entry of that name too when
 *  `overFactory`); an error line, or null when it went in */
function putEntry(list: Entry[], e: Entry, overFactory = false): string | null {
  const i = list.findIndex((x) => x.name === e.name);
  if (i >= 0 && !list[i].patch && e.patch && !overFactory) return `"${e.name}" is a factory patch's name: rename yours to put it in the bank`;
  if (i >= 0) {
    list[i] = e;
    return null;
  }
  if (list.length >= BANK_SLOTS) return `the bank is full (${BANK_SLOTS} slots): "${e.name}" was not added`;
  list.push(e);
  return null;
}

/** Put a patch into the bank (the offline copy) under its name, replacing one of that name; a factory patch of that name is
 *  left alone, and a patch over the FM-1's budget stays out (the tutorial's Save patch to the bank). Returns a status line */
export function addToBank(p: Patch): string {
  const name = p.name.trim() || 'PATCH';
  const copy = copyOf({ ...p, name });
  if (!fits(copy)) return `"${name}" is a sandbox patch, too big for the FM-1, so it cannot go into the bank: Your patches keep it, marked SANDBOX`;
  const list = load();
  const had = list.some((e) => e.name === name);
  const err = putEntry(list, { name, patch: copy });
  if (err) return err;
  save(list);
  return `"${name}" ${had ? 'updated in' : 'kept in'} the bank`;
}

/** a name as the FM-1 keeps it after an upload (slotFrame: capitals, the first NAME_BYTES characters, printable ASCII only) */
export const deviceName = (name: string): string =>
  [...name.toUpperCase().slice(0, NAME_BYTES)].filter((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) < 127).join('');

/** the used slots an upload of `names` would lose: the ones past the list (erased), and the ones holding a patch whose name
 *  is not in the list (overwritten). Upload asks before it writes when there are any (#148) */
export function uploadLoses(have: SlotInfo[], names: string[]): SlotInfo[] {
  const kept = new Set(names.map(deviceName));
  return have.filter((s) => holdsPatch(s) && (s.slot >= names.length || !kept.has(s.name)));
}

/** the slot a patch named `name` goes to on the FM-1: the used slot of that name (it replaces it: asked first), else the
 *  first empty one; null when the bank is full */
export function slotFor(have: SlotInfo[], name: string): { slot: number; replaces: SlotInfo | null } | null {
  const n = deviceName(name);
  const same = have.find((s) => holdsPatch(s) && s.name === n);
  if (same) return { slot: same.slot, replaces: same };
  const free = have.find((s) => !s.used);
  return free ? { slot: free.slot, replaces: null } : null;
}

/** the FM-1's bank holds the offline copy: its used slots are 0..n-1, with the copy's names and binary lengths in order */
export function bankMatches(have: SlotInfo[], copy: { name: string; length: number }[]): boolean {
  return have.filter(holdsPatch).length === copy.length
    && copy.every((e, i) => have[i]?.used && have[i].name === deviceName(e.name) && have[i].length === e.length);
}

/** the length of the binary a patch takes in a slot of an FM-1 that counts with `store` (patchbin.ts BudgetStore: `every`
 *  on a 1.26 FM-1, whose slots link every pattern 2..64); a patch that cannot be encoded: -1, which no slot has */
export const binLength = (p: Patch, store: BudgetStore = 'assume'): number => {
  try {
    return encodePatch(p, true, 0, 0, store).length;
  } catch {
    return -1;
  }
};

export interface Candidate {
  name: string;
  patch: () => Patch;
  /** a factory patch (the bank keeps it by name) */
  factory?: boolean;
}

/** a slot's patch as this browser has it: the name it goes by here, the patch, and whether it is a factory patch */
export interface KnownCopy { name: string; patch: Patch; factory: boolean }

/** this browser's copy of a slot's patch: the first candidate with the slot's name and binary length; null when there is
 *  none (slotCopy then reads it from an FM-1 that can send it) */
export function knownCopy(s: SlotInfo, candidates: Candidate[], length: (p: Patch) => number = binLength): KnownCopy | null {
  if (!holdsPatch(s)) return null;
  for (const c of candidates) {
    if (deviceName(c.name) !== s.name) continue;
    const p = c.patch();
    if (length(p) === s.length) return { name: c.name, patch: p, factory: !!c.factory };
  }
  return null;
}

/** what reading a slot from the FM-1 takes (DeviceLink): SLOT_GET (firmware that readsSlots) and PAT_GET */
export type SlotReader = Pick<DeviceLink, 'readsSlots' | 'readSlotBin' | 'getPattern'>;

/** slot `slot`'s patch read from the FM-1 itself: its binary as stored (SLOT_GET) with the stored patterns it links
 *  (PAT_GET; one the FM-1 does not send is left out), rebuilt by patch-reader.ts under `name` with every assembly
 *  definition this browser has. Null when the firmware cannot send slots, the slot is empty, the read fails, or the
 *  binary is not one this editor reads */
export async function readFm1Slot(d: SlotReader, slot: number, name: string): Promise<FromFm1 | null> {
  if (!d.readsSlots) return null;
  const bin = await d.readSlotBin(slot).catch(() => null);
  return bin && readFm1Bin(d, bin, name);
}

/** a slot's binary `bin`, read from the FM-1 already, rebuilt as readFm1Slot rebuilds it (the stored patterns it links read
 *  with PAT_GET); null when this editor does not read it */
export async function readFm1Bin(d: Pick<DeviceLink, 'getPattern'>, bin: Uint8Array, name: string): Promise<FromFm1 | null> {
  const patterns = new Map<number, Uint8Array>();
  for (const id of linkedIds(bin)) {
    const payload = await d.getPattern(id).catch(() => null);
    if (payload) patterns.set(id, payload);
  }
  return readFromFm1(bin, { name, library: browserLibrary(load().flatMap((e) => (e.patch ? [e.patch] : []))), patterns });
}

/** what Update FX drawers on the FM-1 takes of the link */
export type SlotWriter = Pick<DeviceLink, 'readSlotBin' | 'getPattern' | 'uploadSlot' | 'uploadSlotBin'>;

/**
 * Update FX drawers on the FM-1 (D-1238): each used slot of `slots` whose patch, read back from the FM-1 (readFm1Bin),
 * has an older factory FX drawer is written back under its own name with today's drawer (updateFxDrawersIn: the slot's
 * own patch, nothing else changed). Its line, and an Undo that puts back the bytes of each slot that still holds what
 * this wrote (null when no slot was written). `step` before each slot is read
 */
export async function updateFm1Drawers(d: SlotWriter, slots: readonly SlotInfo[], step?: (i: number, n: number, s: SlotInfo) => void): Promise<{ line: string; undo: (() => Promise<string>) | null }> {
  const used = slots.filter((s) => s.used);
  const done: { s: SlotInfo; was: Uint8Array; bin: Uint8Array; updated: DrawerUpdate[] }[] = [];
  const failed: string[] = [];
  for (const [i, s] of used.entries()) {
    step?.(i, used.length, s);
    const was = await d.readSlotBin(s.slot).catch(() => null);
    const read = was && (await readFm1Bin(d, was, s.name));
    const u = read && updateFxDrawersIn(read.patch);
    if (!was || !u) continue;
    try {
      done.push({ s, was, bin: (await d.uploadSlot(s.slot, s.name, u.patch)).bin, updated: u.updated });
    } catch (e) {
      failed.push(`slot ${slotLabel(s.slot)} ${s.name} (${(e as Error).message})`);
    }
  }
  const notWritten = failed.length ? `Not written: ${failed.join('; ')}` : '';
  if (!done.length) return { line: notWritten || 'No slot on the FM-1 has an older factory FX drawer', undo: null };
  const line = `Updated the FX drawers of ${done.length} FM-1 slot${done.length > 1 ? 's' : ''}: ${done.map((x) => `${slotLabel(x.s.slot)} ${x.s.name} (${x.updated.map(drawerUpdateLine).join('; ')})`).join('; ')}${notWritten ? `. ${notWritten}` : ''}`;
  return {
    line,
    undo: async () => {
      const left: string[] = [];
      for (const x of done) {
        try {
          const now = await d.readSlotBin(x.s.slot);
          if (sameBinary(now, x.bin)) await d.uploadSlotBin(x.s.slot, x.s.name, x.was);
          else left.push(`${slotLabel(x.s.slot)} ${x.s.name} (changed since)`);
        } catch (e) {
          left.push(`${slotLabel(x.s.slot)} ${x.s.name} (${(e as Error).message})`);
        }
      }
      return `The FM-1's slots are back as before${left.length ? `, but ${left.join('; ')}, left as ${left.length > 1 ? 'they are' : 'it is'}` : ''}`;
    },
  };
}

/** a slot's patch for ← and Save as bank: this browser's copy (knownCopy) first, else the patch read from the FM-1
 *  (readFm1Slot, under the slot's name; `read` says how it was rebuilt); null with neither */
export async function slotCopy(s: SlotInfo, candidates: Candidate[], d: SlotReader, length: (p: Patch) => number = binLength): Promise<(KnownCopy & { read?: FromFm1 }) | null> {
  const copy = knownCopy(s, candidates, length);
  if (copy || !holdsPatch(s)) return copy;
  const read = await readFm1Slot(d, s.slot, s.name);
  return read && { name: s.name, patch: read.patch, factory: false, read };
}

/** the candidates for a slot's patch, in this order: the offline copy (`list`), Your patches, the added community
 *  patches, the factory patches, the examples */
export const bankCandidates = (list: Entry[] = load()): Candidate[] => [
  ...list.map((e) => ({ name: e.name, patch: () => patchOf(e), factory: !e.patch })),
  ...savedPatches().map((s) => ({ name: s.name, patch: () => s.patch })),
  ...addedCommunity().map((c) => ({ name: c.entry.title, patch: () => openCommunity(c) })),
  ...Object.entries(FM1_PRESETS).map(([name, make]) => ({ name, patch: make, factory: true })),
  ...Object.entries(EXAMPLE_PRESETS).map(([name, make]) => ({ name, patch: make })),
];

/** where Send bank moves each patch (#1196, the palette follows it): old slot → new slot of each used slot whose patch
 *  (its name and binary length) the sent list holds, at that list index; a patch the list does not hold is left out */
export function slotMoves(have: SlotInfo[], sent: { name: string; length: number }[]): Map<number, number> {
  const moves = new Map<number, number>();
  const taken = new Set<number>();
  for (const s of have) {
    if (!holdsPatch(s)) continue;
    const i = sent.findIndex((e, k) => !taken.has(k) && deviceName(e.name) === s.name && e.length === s.length);
    if (i < 0) continue;
    taken.add(i);
    moves.set(s.slot, i);
  }
  return moves;
}

/** Stored copies and archived names are always opened; `factory` can cheaply filter current defaults by shape. */
export const bankPatches = (factory: (name: string) => boolean = () => true): { name: string; patch: Patch }[] =>
  load().filter((e) => e.patch || !(e.name in FM1_PRESETS) || factory(e.name)).map((e) => ({ name: e.name, patch: patchOf(e) }));

/** the bank list (Send bank) has a patch that goes into a slot named `slotName` (Consolidate never frees that slot) */
export const inBank = (slotName: string): boolean => load().some((e) => deviceName(e.name) === slotName);

/** a row's name, dragged onto a palette chip (#1196): it carries the row's patch */
function dragName(span: HTMLElement, item: PatchDragItem): HTMLElement {
  span.title = 'Drag onto a palette chip to add it to the FM-1’s palette';
  patchDragSource(span, () => item);
  return span;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  const { class: cls, ...rest } = props as Record<string, unknown>;
  if (cls) e.className = String(cls);
  Object.assign(e, rest);
  e.append(...kids);
  return e;
}

export interface PatchesEvents {
  /** delete one of Your patches at once, with an Undo toast (main.ts deleteSaved) */
  remove(name: string): void;
  /** Send bank moved patches to other slots (slotMoves): the palette points its entries at the new ones */
  slotsMoved?(moves: Map<number, number>): void;
  /** Convert saved patch `name` into its factory patch with presets (catch-up.ts convertSaved, D-1668) */
  convert?(name: string, patch: Patch): void;
}

/** one of the Library's sections with an FM-1 column */
export interface LibrarySection {
  /** reread what this browser holds */
  refresh(): void;
  /** the section is shown: reread, and read the FM-1 when one is connected */
  enter(): void;
  /** an FM-1 connected or went away; `shown`: the section is on screen (it reads the FM-1 now, else on entering) */
  deviceChanged(shown: boolean): void;
}

/** Library > Patches, built into `root` */
export function buildPatchesSection(root: HTMLElement, device: DeviceLink, ev: PatchesEvents): LibrarySection {
  let list = reread();
  /** the FM-1's slots as last read; null: not read since it connected */
  let slots: SlotInfo[] | null = null;
  let busy = false;

  const mineEl = el('div', { class: 'bank-list' });
  const mineCount = el('span', { class: 'muted' });
  const factorySel = el('select', { className: 'lib-factory', title: 'The factory patches: read-only, a source for the FM-1 column' });
  factorySel.setAttribute('aria-label', 'Add a factory patch to the FM-1 column');
  const stateEl = el('span', { class: 'lib-state' });
  const saveAs = el('button', { className: 'lib-saveas', textContent: 'Save as bank…', title: 'Keep what the FM-1 holds as the bank in this browser (it replaces the offline copy; asks first)' });
  const bankEl = el('div', { class: 'bank-list' });
  const countEl = el('p', { class: 'muted lib-count' });
  const status = el('p', { class: 'muted lib-status' });
  /** Update instruments in all patches (D-1665): every saved patch with an older factory instrument, one Undo */
  const updateAll = el('button', { textContent: 'Update instruments in all patches', title: 'Each of Your patches that uses an older version of a factory instrument gets the current version, its values carried (you can undo it)', onclick: () => {
    const r = updateAllSaved();
    if (!r) return say('None of Your patches uses an older factory instrument');
    const line = updateAllLine(r.done);
    status.textContent = line;
    showUndo(line, () => { r.undo(); status.textContent = 'Your patches are back as before'; });
  } });
  /** Update FX drawers in all patches (D-1238): every saved patch whose FX drawer is a factory drawer as an older release
   *  built it, one Undo; refused while linked to an FM-1 older than 1.34.1 (its presets of the older drawers would stop) */
  const updateDrawers = el('button', { textContent: 'Update FX drawers in all patches', title: 'Each of Your patches whose FX drawer is a factory drawer as an older release built it gets today’s: the effects added since go in, off, and every setting stays (you can undo it)', onclick: () => {
    const refused = device.connected ? drawerUpdateRefusal(runningVersion(device.info)) : null;
    if (refused) return say(refused);
    const r = updateAllSavedDrawers();
    if (!r) return say('None of Your patches has an older factory FX drawer');
    const line = updateAllDrawersLine(r.done);
    status.textContent = line;
    showUndo(line, () => { r.undo(); status.textContent = 'Your patches are back as before'; });
  } });
  /** Update FX drawers on the FM-1 (D-1238): each slot whose patch has an older factory FX drawer written back with
   *  today's (updateFm1Drawers), one line and one Undo; refused as the Your patches one is */
  const updateFm1 = el('button', { textContent: 'Update FX drawers on the FM-1', title: 'Each FM-1 slot whose FX drawer is a factory drawer as an older release built it gets today’s, written into the slot: the effects added since go in, off, and every setting stays (you can undo it)', onclick: () => {
    const refused = drawerUpdateRefusal(runningVersion(device.info));
    if (refused) return say(refused);
    void run('Updating the FX drawers on the FM-1', async () => {
      bar.hidden = false;
      const r = await updateFm1Drawers(device, slots ?? (await device.readBank()), (i, n, s) => {
        status.textContent = `Reading slot ${slotLabel(s.slot)} · ${s.name} (${i + 1} of ${n})…`;
        bar.value = (100 * i) / n;
      });
      slots = await device.readBank();
      say(r.line);
      const undo = r.undo;
      if (undo) showUndo(r.line, () => void run('Putting the FM-1’s slots back', async () => {
        say(await undo());
        slots = await device.readBank();
      }));
    });
  } });
  const replacedHead = el('h3', { class: 'lib-sub' });
  const replacedEl = el('div', { class: 'bank-list' });
  const bar = el('progress', { max: 100, value: 0 });
  bar.hidden = true;
  const send = el('button', { class: 'primary', textContent: 'Send bank to FM-1' });
  const readBtn = el('button', { textContent: 'Read again', title: 'Read the FM-1’s slots again' });
  const erase = el('button', { textContent: 'Empty the FM-1 bank', title: 'Erase every slot on the FM-1 (asks first)' });
  const resetList = el('button', { textContent: 'All factory patches', title: 'Make the offline copy the factory patches' });
  const emptyList = el('button', { textContent: 'Empty the list', title: 'Empty the offline copy' });
  const restoreBackup = el('button', { textContent: 'Restore FM-1 bank backup', title: 'Write the bank backup this browser keeps (the Flash tab makes one before installing older firmware) into the FM-1’s slots (asks first)' });

  const live = (): boolean => device.connected;
  /** the store the FM-1's budget and its slots' lengths count with (patchbin.ts BudgetStore) */
  const store = (): BudgetStore => device.budgetStore;
  /** the candidates for a slot's patch: the offline copy, Your patches, the factory patches */
  const candidates = (): Candidate[] => bankCandidates(list);
  const lengthIn = (p: Patch): number => binLength(p, store());
  const factoryLength = new Map<string, number>(); // a factory patch's binary length, by store and name
  const lengthOf = (e: Entry): number => {
    if (e.patch) return lengthIn(e.patch);
    const key = store() + e.name;
    if (!factoryLength.has(key)) factoryLength.set(key, lengthIn(patchOf(e)));
    return factoryLength.get(key)!;
  };
  const matches = (): boolean => !!slots && bankMatches(slots, list.map((e) => ({ name: e.name, length: lengthOf(e) })));

  const run = async (what: string, fn: () => Promise<void>): Promise<void> => {
    if (busy) return;
    busy = true;
    refresh();
    try {
      await fn();
    } catch (e) {
      status.textContent = `${what} failed: ${(e as Error).message}`;
    } finally {
      busy = false;
      bar.hidden = true;
      refresh();
    }
  };
  const changed = (): void => {
    save(list);
    refresh();
  };
  const readDevice = (): Promise<void> => run('Reading the FM-1', async () => {
    status.textContent = 'Reading the FM-1’s bank…';
    slots = await device.readBank();
    status.textContent = '';
  });

  /** a patch into the FM-1 column: the offline copy without a device, the FM-1's slots with one */
  /** a result of → or Add from factory: in the column's status line and in a toast (the status line can be below the fold) */
  const say = (msg: string): void => {
    status.textContent = msg;
    showToast(msg);
  };
  /** a patch into the FM-1 column: the offline copy without a device (an entry of that name, factory or not, is replaced
   *  at once with Undo: it is kept in this browser), the FM-1's slots with one (a used slot of that name asks first) */
  const toFm1 = (name: string, patch: Patch, factory: boolean): void => {
    if (!live()) {
      const i = list.findIndex((e) => e.name === name);
      const was = i >= 0 ? list[i] : null;
      const err = putEntry(list, factory ? { name } : { name, patch: copyOf({ ...patch, name }) }, true);
      if (err) return say(err);
      changed();
      if (!was) return say(`"${name}" added to the bank, slot ${slotLabel(list.length - 1)}`);
      showUndo(`"${name}" replaced in slot ${slotLabel(i)} of the bank${was.patch ? '' : ' (it was the factory patch)'}`, () => {
        const j = list.findIndex((e) => e.name === name);
        if (j >= 0) list[j] = was;
        changed();
        status.textContent = `slot ${slotLabel(j)} holds "${name}" as it was`;
      });
      status.textContent = `"${name}" replaced in slot ${slotLabel(i)}`;
      return;
    }
    if (!slots) return say('Read the FM-1 first');
    const to = slotFor(slots, name);
    if (!to) return say(`The FM-1's bank is full (${device.bankSlots} slots): "${name}" was not sent`);
    if (to.replaces && !window.confirm(`FM-1 slot ${slotLabel(to.slot)} holds "${to.replaces.name}". Replace it with "${name}"?`)) return say('Nothing was sent');
    void run('Sending', async () => {
      status.textContent = `Sending "${name}" to slot ${slotLabel(to.slot)}…`;
      let full = '';
      try {
        const sent = await device.uploadSlot(to.slot, name.toUpperCase(), patch);
        if (sent.inline.length) full = ` ${storeFullText(name, sent.inline)}`;
        slots![to.slot] = await device.readSlot(to.slot);
      } catch (e) {
        showToast(`Sending "${name}" failed: ${(e as Error).message}`);
        throw e;
      }
      say((to.replaces ? `"${name}" replaced FM-1 slot ${slotLabel(to.slot)}` : `"${name}" added to FM-1 slot ${slotLabel(to.slot)}`) + full);
    });
  };
  /** a copy into Your patches; one of that name is replaced, with Undo */
  const toBrowser = (name: string, patch: Patch): void => {
    const r = savePatch({ ...copyOf(patch), name });
    status.textContent = r.msg;
    if (r.replaced) {
      const was = r.replaced;
      showUndo(`"${was.name}" replaced in Your patches`, () => void putBackSaved(was));
    }
  };

  const refresh = (): void => {
    // off screen (another view or section): redrawn when shown (enter)
    if (root.closest('[hidden]')) return;
    const ready = live() && !busy;
    // In this browser: Your patches, then the community patches added to them (not those saved as the user's own since)
    const mine = savedPatches();
    const added = addedCommunity().filter((c) => !mine.some((e) => e.name === c.entry.title));
    const total = mine.length + added.length;
    mineCount.textContent = `${total} patch${total === 1 ? '' : 'es'}`;
    // a full bank leaves → working: it can still replace a patch of the same name, and else says the bank is full
    const full = live() ? !!slots && !slots.some((s) => !s.used) : list.length >= BANK_SLOTS;
    const waiting = live() && !slots;
    const sandbox = (): HTMLElement => chipEl({ fits: false, text: 'SANDBOX' });
    const toFm1Btn = (name: string, ok: boolean, patch: () => Patch): HTMLElement =>
      el('button', { class: 'lib-move', textContent: '→', ariaLabel: `add "${name}" to the FM-1's bank`,
        title: !ok ? 'A sandbox patch: too big for the FM-1, it plays in the browser' : live() ? 'Add it to the FM-1’s bank, or replace the slot of that name (written on the FM-1, asks first)' : 'Add it to the bank (the offline copy), or replace the entry of that name (you can undo it)',
        disabled: !ok || busy || waiting, onclick: () => toFm1(name, patch(), false) });
    mineEl.replaceChildren(
      ...(total ? [...mine.map((e) => {
        const ok = fits(e.patch, device.bufferAllocation, store());
        const c = ev.convert ? convertible(e.patch) : null;
        return el('div', { class: 'bank-row' },
          dragName(el('span', { class: 'grow', textContent: e.name }), { name: e.name, patch: () => e.patch }),
          ...(ok ? [] : [sandbox()]),
          ...olderInstruments(e.patch).map((o) => el('span', { class: 'muted', textContent: `older ${o.name}`, title: `Uses ${o.name} ${o.fromTag}; the current version is ${o.toTag}. Update instruments in all patches (below) brings it up to date.` })),
          ...olderFxDrawers(e.patch).map((o) => el('span', { class: 'muted', textContent: `older FX drawer (${o.label})`, title: `${o.label}’s FX drawer is the factory one as ${o.release} built it. Update FX drawers in all patches (below) brings it up to date, every setting kept.` })),
          ...(c ? [el('button', { textContent: 'Convert', title: `${convertText(c)}: saves the preset, points palette entries at the factory patch, and moves "${e.name}" to Replaced (you can undo it)`, onclick: () => ev.convert?.(e.name, e.patch) })] : []),
          el('span', { class: 'muted', textContent: e.saved ? new Date(e.saved).toLocaleDateString() : '' }),
          el('button', { textContent: 'Rename', title: `rename "${e.name}"`, onclick: () => {
            const to = window.prompt(`Rename "${e.name}" to:`, e.name)?.trim();
            if (!to || to === e.name) return;
            status.textContent = renameSaved(e.name, to) ? `"${e.name}" is now "${to}"` : `"${to}" is taken in Your patches`;
          } }),
          el('button', { class: 'delete', textContent: 'Delete', title: `delete "${e.name}" from Your patches (you can undo it)`, onclick: () => ev.remove(e.name) }),
          toFm1Btn(e.name, ok, () => e.patch),
        );
      }), ...added.map((c) => {
        const name = c.entry.title;
        const ok = fits(c.patch, device.bufferAllocation, store());
        return el('div', { class: 'bank-row' },
          dragName(el('span', { class: 'grow' }, name, el('span', { class: 'muted', textContent: ` · ${c.entry.author}` })), { name, patch: () => openCommunity(c) }),
          ...(ok ? [] : [sandbox()]),
          el('span', { class: 'muted', textContent: 'community', title: 'Added from Library > Community: it follows the bundled patch until you save it as your own' }),
          el('button', { class: 'delete', textContent: 'Remove', title: `take "${name}" out of Your patches (you can undo it; Library > Community still has it)`, onclick: () => {
            if (!removeCommunity(name)) return;
            showUndo(`"${name}" taken out of Your patches`, () => { addCommunity(name); });
          } }),
          toFm1Btn(name, ok, () => openCommunity(c)),
        );
      })] : [el('p', { class: 'muted', textContent: 'None yet. Save (beside New patch, or Ctrl/Cmd+S) keeps the open patch here.' })]),
    );
    updateAll.disabled = !mine.some((e) => olderInstruments(e.patch).length);
    updateDrawers.disabled = !mine.some((e) => olderFxDrawers(e.patch).length);
    // (the saved patches Convert replaced, D-1667: restorable, newest first)
    const gone = replacedPatches();
    replacedHead.hidden = replacedEl.hidden = !gone.length;
    replacedHead.textContent = `Replaced (the last ${REPLACED_PATCHES_MAX})`;
    replacedEl.replaceChildren(...gone.map((r, i) => el('div', { class: 'bank-row' },
      el('span', { class: 'grow', textContent: r.entry.name, title: r.why }),
      el('span', { class: 'muted', textContent: `${r.why} · ${new Date(r.at).toLocaleDateString()}` }),
      el('button', { textContent: 'Restore', title: `"${r.entry.name}" back in Your patches (one of its name saved since goes here in its turn)`, onclick: () => {
        say(restoreReplacedPatch(i) ? `"${r.entry.name}" is back in Your patches` : `"${r.entry.name}" could not be restored: the browser refused the storage`);
      } }),
    )));
    factorySel.replaceChildren(new Option('Add from factory ▾', ''), ...Object.keys(FM1_PRESETS).map((n) => new Option(n, n)));
    factorySel.disabled = busy || full || waiting;

    // FM-1: the device's slots, or the offline copy
    const onDevice = live() && !!slots;
    const same = onDevice && matches();
    stateEl.textContent = !live() ? 'Not connected · offline copy' : !slots ? 'Connected · reading…' : same ? `On the FM-1 · ${BANK_NAME}` : 'On the FM-1 · Unsaved bank';
    stateEl.className = `lib-state${!onDevice ? '' : same ? ' live' : ' unsaved'}`;
    saveAs.hidden = !onDevice || same;
    saveAs.disabled = busy;
    send.disabled = !ready || list.length === 0;
    send.title = live() ? `Write the ${BANK_NAME.toLowerCase()} kept in this browser into the FM-1's slots, replacing what they hold (asks first when it would lose a patch)` : 'Connect an FM-1 first';
    readBtn.hidden = erase.hidden = !live();
    readBtn.disabled = erase.disabled = !ready;
    updateFm1.hidden = !live() || !device.readsSlots;
    updateFm1.disabled = !ready;
    restoreBackup.hidden = !live() || !savedSlots().length;
    restoreBackup.disabled = !ready;
    resetList.hidden = emptyList.hidden = live();
    resetList.disabled = emptyList.disabled = busy;
    if (onDevice) {
      const used = slots!.filter(holdsPatch);
      const known = candidates();
      // (firmware 1.26 or later sends a slot back: one this browser has no copy of is read from the FM-1, readFm1Slot)
      const reads = device.readsSlots;
      bankEl.replaceChildren(...(used.length ? used.map((s) => {
        const copy = knownCopy(s, known, lengthIn);
        return el('div', { class: 'bank-row' },
          el('span', { class: 'slot', textContent: slotLabel(s.slot) }),
          dragName(el('span', { class: 'grow', textContent: s.name }), { name: copy?.name ?? s.name, patch: () => copy?.patch ?? null, slot: { slot: s.slot, name: s.name } }),
          el('button', { class: 'delete', textContent: '×', title: 'Erase this slot on the FM-1 (asks first)', ariaLabel: `erase slot ${slotLabel(s.slot)} on the FM-1`, disabled: busy, onclick: () => {
            if (!window.confirm(`Erase FM-1 slot ${slotLabel(s.slot)} ("${s.name}")? ${copy ? 'This browser keeps its copy.' : reads ? 'This browser has no copy of it (← reads it from the FM-1 into Your patches first), so it is gone for good.' : 'This browser has no copy of it, so it is gone for good.'}`)) return;
            void run('Erasing', async () => {
              await device.eraseSlot(s.slot);
              slots![s.slot] = await device.readSlot(s.slot);
              status.textContent = `slot ${slotLabel(s.slot)} is empty`;
            });
          } }),
          el('button', { class: 'lib-move', textContent: '←', ariaLabel: `copy "${s.name}" into Your patches`, disabled: busy || (!copy && !reads),
            title: copy ? `Copy into Your patches as "${copy.name}" (this browser's copy of it${reads ? '' : ': the FM-1 cannot send a patch back'})`
              : reads ? 'Copy into Your patches, read from the FM-1: its assemblies rebuilt from the ones this browser knows'
                : 'This browser has no copy of this patch, and the FM-1 cannot send a patch back before firmware 1.26',
            onclick: () => {
              if (copy) return toBrowser(copy.name, copy.patch);
              void run('Reading from the FM-1', async () => {
                status.textContent = `Reading slot ${slotLabel(s.slot)} · ${s.name} from the FM-1…`;
                const r = await readFm1Slot(device, s.slot, s.name);
                if (!r) return void (status.textContent = `Slot ${slotLabel(s.slot)} · ${s.name} could not be read from the FM-1, and this browser has no copy of it`);
                toBrowser(s.name, r.patch);
                status.textContent = `${status.textContent}. ${readLabel(r)}`;
              });
            } }),
        );
      }) : [el('p', { class: 'muted', textContent: 'The bank is empty: HOME + PRESET steps through the factory patches built into the firmware.' })]));
      countEl.textContent = `${used.length} of ${device.bankSlots} slots used on the FM-1`;
    } else {
      bankEl.replaceChildren(...(list.length ? list.map((e, i) => el('div', { class: 'bank-row' },
        el('span', { class: 'slot', textContent: slotLabel(i) }),
        dragName(el('span', { class: 'grow', textContent: e.name }), { name: e.name, patch: () => patchOf(e) }),
        ...(e.patch ? [] : [el('span', { class: 'muted', textContent: 'factory' })]),
        el('button', { textContent: '▲', title: 'move up', ariaLabel: `move "${e.name}" up`, disabled: busy || i === 0, onclick: () => { [list[i - 1], list[i]] = [list[i], list[i - 1]]; changed(); } }),
        el('button', { textContent: '▼', title: 'move down', ariaLabel: `move "${e.name}" down`, disabled: busy || i === list.length - 1, onclick: () => { [list[i + 1], list[i]] = [list[i], list[i + 1]]; changed(); } }),
        el('button', { textContent: 'Rename', title: `rename "${e.name}" in the bank (the FM-1 shows the first ${NAME_BYTES} characters, in capitals)`, disabled: busy, onclick: () => {
          const to = window.prompt(`Rename "${e.name}" in the bank to:`, e.name)?.trim();
          if (!to || to === e.name) return;
          if (list.some((x) => x.name === to)) return void (status.textContent = `"${to}" is already in the bank`);
          list[i] = { name: to, patch: { ...copyOf(patchOf(e)), name: to } };
          changed();
        } }),
        el('button', { class: 'delete', textContent: '×', title: 'take it out of the bank (Your patches keep theirs)', ariaLabel: `take "${e.name}" out of the bank`, disabled: busy, onclick: () => { list.splice(i, 1); changed(); } }),
        el('button', { class: 'lib-move', textContent: '←', ariaLabel: `copy "${e.name}" into Your patches`, title: 'Copy into Your patches', disabled: busy, onclick: () => toBrowser(e.name, patchOf(e)) }),
      )) : [el('p', { class: 'muted', textContent: 'Empty. → beside a patch, or Add from factory, puts one here.' })]));
      countEl.textContent = live() ? '' : `${list.length} of ${BANK_SLOTS} slots${list.length > BANK_SLOTS ? `: the last ${list.length - BANK_SLOTS} do not fit the ${BANK_SLOTS} slots of a 1.26 FM-1` : ''}`;
    }
  };

  factorySel.onchange = () => {
    const name = factorySel.value;
    factorySel.value = '';
    if (!name) return;
    if (!live() && list.some((e) => e.name === name && !e.patch)) return say(`"${name}" is already in the bank`);
    toFm1(name, FM1_PRESETS[name](), true);
  };
  saveAs.onclick = () => {
    if (!slots) return;
    const used = slots.filter(holdsPatch);
    const known = candidates();
    const missing = used.filter((s) => !knownCopy(s, known, lengthIn));
    const reads = device.readsSlots;
    const which = `${missing.length} of them (${missing.slice(0, 6).map((s) => `${slotLabel(s.slot)} ${s.name}`).join(', ')}${missing.length > 6 ? ', …' : ''})`;
    const lose = !missing.length ? '' : reads ? ` This browser has no copy of ${which}: they are read from the FM-1, their assemblies rebuilt from the ones this browser knows.`
      : ` This browser has no copy of ${which}: they are left out, since the FM-1 cannot send a patch back before firmware 1.26.`;
    if (!window.confirm(`Keep the ${used.length} patches on the FM-1 as the ${BANK_NAME.toLowerCase()} in this browser? This replaces its offline copy (${list.length} patches).${lose}`)) return;
    void run('Saving as bank', async () => {
      if (missing.length && reads) status.textContent = `Reading ${missing.length} patch${missing.length === 1 ? '' : 'es'} from the FM-1…`;
      const next: Entry[] = [];
      let left = 0, read = 0;
      for (const s of used) {
        const copy = await slotCopy(s, known, device, lengthIn);
        if (!copy) left++;
        else if (copy.read) read++;
        if (copy) next.push(copy.factory ? { name: copy.name } : { name: copy.name, patch: copyOf(copy.patch) });
      }
      list = next;
      changed();
      const notes = [...(read ? [`${read} read from the FM-1`] : []), ...(left ? [`less ${left} this browser has no copy of`] : [])];
      status.textContent = `the ${BANK_NAME.toLowerCase()} is what the FM-1 holds${notes.length ? `, ${notes.join(', ')}` : ''}`;
    });
  };
  send.onclick = () => void run('Sending the bank', async () => {
    // an FM-1 whose pattern store is on has fewer slots than the offline copy can hold (#901, 48 from 1.26): the entries
    // past them stay
    const room = device.bankSlots;
    if (list.length > room && !window.confirm(`This FM-1 has ${room} slots: the last ${list.length - room} entr${list.length - room === 1 ? 'y' : 'ies'} of the ${BANK_NAME.toLowerCase()} (${list.slice(room, room + 6).map((e) => e.name).join(', ')}${list.length - room > 6 ? ', …' : ''}) do not fit and are not sent. Send the first ${room}?`)) {
      status.textContent = 'Nothing was sent.';
      return;
    }
    const total = Math.min(list.length, room);
    status.textContent = 'Reading the bank on the FM-1…';
    const have = await device.readBank();
    slots = have;
    const lost = uploadLoses(have, list.slice(0, total).map((e) => e.name));
    const shown = lost.slice(0, 8).map((s) => `${slotLabel(s.slot)} ${s.name}`).join(', ') + (lost.length > 8 ? ', …' : '');
    if (lost.length && !window.confirm(`Sending the ${BANK_NAME.toLowerCase()} replaces ${lost.length} patch${lost.length === 1 ? '' : 'es'} on the FM-1 that it does not hold (${shown}). Send anyway?`)) {
      status.textContent = 'Nothing was sent.';
      return;
    }
    const moves = slotMoves(have, list.slice(0, total).map((e) => ({ name: e.name, length: lengthOf(e) })));
    bar.hidden = false;
    // (to a 1.26 FM-1 each patch's patterns go into its store, then the patch, before the next patch's: #1202. A patch the
    // store has no room for and that does not fit with its patterns inside is refused, its slot left as it was)
    const notes: string[] = [];
    for (let i = 0; i < total; i++) {
      status.textContent = `Sending ${i + 1} of ${total}: ${list[i].name}`;
      bar.value = (100 * i) / total;
      try {
        const sent = await device.uploadSlot(i, list[i].name.toUpperCase(), patchOf(list[i]));
        if (sent.inline.length) notes.push(storeFullText(list[i].name, sent.inline));
      } catch (e) {
        if (!(e instanceof PatchRefused)) throw e;
        notes.push(`Slot ${slotLabel(i)} was left as it was: ${e.message}`);
      }
    }
    for (let i = total; i < have.length; i++)
      if (holdsPatch(have[i])) {
        status.textContent = `Emptying slot ${slotLabel(i)}`;
        await device.eraseSlot(i);
      }
    bar.value = 100;
    slots = await device.readBank();
    ev.slotsMoved?.(moves);
    status.textContent = `${total} patches are on the FM-1. Hold HOME and turn PRESET to step through them.${notes.length ? ` ${notes.join(' ')}` : ''}`;
    if (notes.length) showToast(notes.join(' '));
  });
  readBtn.onclick = () => void readDevice();
  restoreBackup.onclick = () => void run('Restoring the bank backup', async () => {
    status.textContent = await restoreBankBackup(device);
    slots = await device.readBank();
  });
  erase.onclick = () => {
    if (busy || !window.confirm('Erase every patch slot on the FM-1? HOME + PRESET then steps through the factory patches built into the firmware.')) return;
    void run('Emptying the FM-1 bank', async () => {
      const have = await device.readBank();
      for (const s of have) if (holdsPatch(s)) await device.eraseSlot(s.slot);   // (a stored sample's pieces stay: D-1606)
      slots = await device.readBank();
      status.textContent = 'The FM-1 bank is empty.';
    });
  };
  resetList.onclick = () => { list = Object.keys(FM1_PRESETS).slice(0, BANK_SLOTS).map((name) => ({ name })); changed(); };
  emptyList.onclick = () => { list = []; changed(); };

  onSavedChange(refresh);
  onAddedChange(refresh);
  root.append(
    el('div', { class: 'lib-cols' },
      el('section', { class: 'card lib-col', ariaLabel: 'In this browser' },
        el('h2', {}, el('span', { class: 'mtag src', textContent: 'MINE' }), 'In this browser', mineCount),
        el('p', { class: 'muted', textContent: 'Your patches, kept in this browser. → adds one to the FM-1’s bank; one marked SANDBOX is too big for the FM-1 and plays here in the browser.' }),
        mineEl,
        el('div', { class: 'toolbar lib-foot' }, factorySel, updateAll, updateDrawers),
        replacedHead,
        replacedEl,
      ),
      el('section', { class: 'card lib-col', ariaLabel: 'FM-1' },
        el('h2', {}, el('span', { class: 'mtag util', textContent: 'FM-1' }), 'FM-1', stateEl, saveAs),
        // (the bank picker of #220 goes before Send bank to FM-1; with one bank the header's state names it)
        el('div', { class: 'toolbar' }, send, readBtn, erase, restoreBackup, updateFm1, resetList, emptyList),
        bar,
        bankEl,
        countEl,
        status,
      ),
    ),
  );
  refresh();
  return {
    refresh() {
      list = reread();
      refresh();
    },
    enter() {
      list = reread();
      refresh();
      if (live()) void readDevice();
    },
    deviceChanged(shown) {
      slots = null;
      refresh();
      if (shown && live()) void readDevice();
    },
  };
}
