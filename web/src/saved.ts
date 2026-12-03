// SPDX-License-Identifier: GPL-3.0-only
// The user's own patches, kept in the browser (localStorage), as many as they like, whatever the FM-1 budget.
// Saving under an existing name replaces that patch. Separate from the FM-1 bank (bank.ts), which is the list to upload.
import { DEFS } from './modules';
import { validatePatch, type Patch } from './patch';
import { tweakBody } from './snapshots';

const STORE = 'matryoshka.patches';

export interface SavedPatch {
  name: string;
  patch: Patch;
  /** ms since the epoch, of the last save */
  saved: number;
}

const listeners = new Set<() => void>();
/** called after every save or removal (the Open picker and the Library list rebuild) */
export const onSavedChange = (fn: () => void): void => void listeners.add(fn);

function write(list: SavedPatch[]): boolean {
  try {
    localStorage.setItem(STORE, JSON.stringify(list));
  } catch {
    return false;
  }
  for (const fn of listeners) fn();
  return true;
}

/** the saved patches, most recently saved first */
export function savedPatches(): SavedPatch[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE) ?? '[]') as SavedPatch[];
    if (!Array.isArray(raw)) return [];
    const out: SavedPatch[] = [];
    for (const e of raw) {
      if (typeof e?.name !== 'string' || !e.patch) continue;
      try {
        out.push({ name: e.name, patch: validatePatch(e.patch, DEFS), saved: Number(e.saved) || 0 });
      } catch {
        /* a patch this version cannot read: skipped, left in storage */
      }
    }
    return out.sort((a, b) => b.saved - a.saved);
  } catch {
    return [];
  }
}

function rawList(): SavedPatch[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE) ?? '[]') as SavedPatch[];
    return Array.isArray(raw) ? raw.filter((e) => typeof e?.name === 'string') : [];
  } catch {
    return [];
  }
}

/** keep a copy of `p` under its name (replacing one of that name); returns a status line, whether it was kept, and the
 *  entry it replaced as it was stored (for `putBackSaved`), or null */
export function savePatch(p: Patch): { msg: string; ok: boolean; replaced: SavedPatch | null } {
  const name = p.name.trim() || 'Untitled';
  const list = rawList();
  const i = list.findIndex((e) => e.name === name);
  const entry = { name, patch: JSON.parse(JSON.stringify({ ...p, name })) as Patch, saved: Date.now() };
  const replaced = i >= 0 ? list[i] : null;
  if (i >= 0) list[i] = entry;
  else list.push(entry);
  if (!write(list)) return { msg: `"${name}" was not saved: the browser refused the storage`, ok: false, replaced: null };
  return { msg: `"${name}" ${i >= 0 ? 'saved (replaced the earlier copy)' : 'saved'} in Your patches`, ok: true, replaced };
}

/** undo of a save over a name: puts the replaced entry back as it was (its date too), over the copy of that name */
export function putBackSaved(entry: SavedPatch): boolean {
  const list = rawList().filter((e) => e.name !== entry.name);
  list.push(entry);
  return write(list);
}

/** the patch as compared for unsaved changes: without the view, the keyboard's octave and the name (as the editor's undo),
 *  keys sorted so a copy read back from storage compares equal to the live patch */
const content = (p: Patch): string => {
  const { view: _view, octave: _octave, name: _name, ...rest } = p;
  return JSON.stringify(rest, (_k, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v);
};

/** `p` has changes not kept in Your patches: it differs from the saved copy of its name, or there is none. `p` is compared
 *  as its copy reads back (`savedPatches` validates it), so what validation fills or drops is no change: a module built
 *  before a format gave it a parameter (a factory Harmonizer without `invkeys`, format 68), an empty list */
export function unsavedChanges(p: Patch, saved: SavedPatch[]): boolean {
  const copy = saved.find((e) => e.name === (p.name.trim() || 'Untitled'));
  if (!copy) return true;
  try {
    return content(copy.patch) !== content(validatePatch(JSON.parse(JSON.stringify(p)), DEFS));
  } catch {
    return true; // a patch this version cannot read back differs from any copy it could read
  }
}

/** `p` sounds or is wired differently from the patch as saved (owner 2026-12-02, N4: a sound named after its patch gets an
 *  asterisk then): the copy of its name in `saved`, else `factory` (the factory patch of its name), else `opened`, the
 *  patch as it opened when it has `p`'s name (a Community patch, a shared link, a file: it is saved where it came from,
 *  so opening one unedited shows no asterisk); with none, it differs. Compared as they read back (validatePatch), and
 *  card positions, the view, the name and the preset names cards show do not count (snapshots.ts tweakBody) */
export function differsFromSaved(p: Patch, saved: SavedPatch[], factory?: Patch | null, opened?: Patch | null): boolean {
  const name = p.name.trim() || 'Untitled';
  const copy = saved.find((e) => e.name === name)?.patch ?? factory ?? (opened && (opened.name.trim() || 'Untitled') === name ? opened : null);
  if (!copy) return true;
  const read = (x: Patch): string => tweakBody(validatePatch(JSON.parse(JSON.stringify(x)), DEFS));
  try {
    return read(copy) !== read(p);
  } catch {
    return true;
  }
}

/** delete the saved patch of that name; returns it as stored (for `restoreSaved`), or null when there was none */
export function removeSaved(name: string): SavedPatch | null {
  const list = rawList();
  const i = list.findIndex((e) => e.name === name);
  if (i < 0) return null;
  const [gone] = list.splice(i, 1);
  return write(list) ? gone : null;
}

/** undo of `removeSaved`: puts the entry back as it was (its date too), unless a patch of that name was saved since */
export function restoreSaved(entry: SavedPatch): boolean {
  const list = rawList();
  if (list.some((e) => e.name === entry.name)) return false;
  list.push(entry);
  return write(list);
}

/** put these entries in place of the saved patches of their names (each keeps the date it is given; Update instruments
 *  in all patches keeps each patch's). The entries they replaced as stored (to put back the same way), or null when the
 *  browser refused the storage */
export function rewriteSaved(entries: readonly SavedPatch[]): SavedPatch[] | null {
  const list = rawList();
  const was: SavedPatch[] = [];
  for (const e of entries) {
    const i = list.findIndex((x) => x.name === e.name);
    if (i < 0) continue;
    was.push(list[i]);
    list[i] = { name: e.name, patch: JSON.parse(JSON.stringify({ ...e.patch, name: e.name })) as Patch, saved: e.saved };
  }
  return write(list) ? was : null;
}

/** where the saved patches Convert replaced are kept (D-1667), newest first */
const REPLACED_STORE = 'matryoshka.patches.replaced';
/** how many replaced patches Library › Your patches keeps to restore */
export const REPLACED_PATCHES_MAX = 10;

/** a saved patch Convert took out of Your patches (D-1667): as it was stored, when, and what it became */
export interface ReplacedPatch { entry: SavedPatch; at: number; why: string }

/** the saved patches Convert replaced, newest first, REPLACED_PATCHES_MAX at most (kept as stored, unread) */
export function replacedPatches(): ReplacedPatch[] {
  try {
    const raw = JSON.parse(localStorage.getItem(REPLACED_STORE) ?? '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter((x: Partial<ReplacedPatch>) => typeof x?.entry?.name === 'string' && !!x.entry.patch && typeof x.at === 'number')
      .map((x: ReplacedPatch) => ({ entry: x.entry, at: x.at, why: String(x.why ?? '') }));
  } catch {
    return [];
  }
}

function writeReplaced(list: readonly ReplacedPatch[]): boolean {
  try {
    localStorage.setItem(REPLACED_STORE, JSON.stringify(list.slice(0, REPLACED_PATCHES_MAX)));
  } catch {
    return false;
  }
  for (const fn of listeners) fn();
  return true;
}

/** take the saved patch of that name out of Your patches onto the replaced history, saying `why` ("became the 808 Kit
 *  with preset Dusty"); the history entry, or null when there is none of that name or the storage refused */
export function replaceSaved(name: string, why: string): ReplacedPatch | null {
  const list = rawList();
  const entry = list.find((e) => e.name === name);
  if (!entry) return null;
  const r = { entry, at: Date.now(), why };
  if (!writeReplaced([r, ...replacedPatches()])) return null;
  write(list.filter((e) => e !== entry));
  return r;
}

/** undo of `replaceSaved`: the entry back in Your patches (unless one of its name was saved since) and off the history */
export function unreplaceSaved(r: ReplacedPatch): boolean {
  writeReplaced(replacedPatches().filter((x) => !(x.at === r.at && x.entry.name === r.entry.name)));
  return restoreSaved(r.entry);
}

/** history entry `i` back in Your patches (Library › Your patches, Restore): a saved patch of its name goes onto the
 *  history in its turn. The entry restored, or null */
export function restoreReplacedPatch(i: number): SavedPatch | null {
  const list = replacedPatches();
  const r = list[i];
  if (!r) return null;
  const rest = list.filter((_, k) => k !== i);
  const saved = rawList();
  const there = saved.find((e) => e.name === r.entry.name);
  if (!writeReplaced(there ? [{ entry: there, at: Date.now(), why: 'replaced by a restore' }, ...rest] : rest)) return null;
  return write([...saved.filter((e) => e !== there), r.entry]) ? r.entry : null;
}

export const isSaved = (name: string): boolean => rawList().some((e) => e.name === name);

/** rename a saved patch (its date stays); false when there is none of that name, or `to` is taken */
export function renameSaved(from: string, to: string): boolean {
  const name = to.trim();
  const list = rawList();
  const e = list.find((x) => x.name === from);
  if (!e || !name || list.some((x) => x.name === name)) return false;
  e.name = name;
  e.patch = { ...e.patch, name };
  return write(list);
}
