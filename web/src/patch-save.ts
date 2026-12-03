// SPDX-License-Identifier: GPL-3.0-only
// The sidebar's Save (the floppy) on a patch the user opened (owner 2026-12-02, Q10, Q11a, Q12): what it keeps where.
// Each device whose card values changed since the patch was opened is saved over the preset it had loaded (D-1229); a
// factory patch becomes a patch of the user's only for what no preset holds (its modules, cables, the Output drawer, an
// edit inside an engine, any other setting, patterns and songs as before); the user's own patch is saved over too.
// Performance state is never saved: the selected pattern (the global tempo, mutes, solos, arming and QUANTIZE are not
// in a patch). The patch tempo goes with the palette entry from firmware 1.34, so in 1.33.1 it is kept out of the patch.
import { assemblyById, fixAssemblies } from './assembly';
import { applyPreset, capturePreset, heldPreset, rememberedPreset, sameName } from './device-presets';
import { DEFS } from './modules';
import { ensureMain, type Patch } from './patch';
import { patchStructure, q16, unheldChanges, unheldSettings } from './preset-fit';
import { FM1_PRESETS } from './presets';
import { unsavedChanges, type SavedPatch } from './saved';
import type { PresetChange, SavedPreset } from './preset-sync';
import { presetEngines } from './snapshot-presets';
import { engineName } from './sound-names';
import { structureOf } from './structure';

/** the patch Save compares with: the user's copy in Your patches (`mine`), or a factory patch */
export interface SaveBase { mine: boolean; patch: Patch }

/** a factory patch as the editor opens it (Editor.setPatch: Main docked, its assemblies fixed), so a patch opened and
 *  left as it is compares equal */
function openedFactory(name: string): Patch {
  const p = FM1_PRESETS[name]();
  ensureMain(p, DEFS);
  fixAssemblies(p, DEFS);
  return p;
}

/** what Save compares `p` with: the copy in Your patches it was opened from or last saved as (`openedFrom`), else the
 *  factory patch of its name, else the copy of its name in Your patches; null for a patch of its own (it goes to Your
 *  patches as it is) */
export function saveBase(p: Patch, openedFrom: string, saved: readonly SavedPatch[]): SaveBase | null {
  const name = p.name.trim();
  const from = openedFrom && saved.find((e) => e.name === openedFrom);
  if (from) return { mine: true, patch: from.patch };
  if (Object.hasOwn(FM1_PRESETS, name)) return { mine: false, patch: openedFactory(name) };
  const own = saved.find((e) => e.name === name);
  return own ? { mine: true, patch: own.patch } : null;
}

/** a device whose card values changed since the patch was opened: its assembly id, its label, and the preset it had
 *  loaded (none: the device asks for a name) */
export interface ChangedDevice { id: number; label: string; loaded?: string }

/** what Save keeps of `sound` against `base`, the patch as opened */
export interface SavePlan {
  /** the devices to save over their presets (or as a new preset, `loaded` unset) */
  devices: ChangedDevice[];
  /** devices that now play another preset exactly as stored: nothing to save for them */
  playing: { label: string; preset: string }[];
  /** why the change needs a patch ('' none): a preset cannot hold it */
  patch: string;
  /** the patch tempo moved (kept out of the patch in 1.33.1) */
  tempo: { from: number; to: number } | null;
}

/** the Main module's tempo (bpm) */
export const tempoOf = (p: Patch): number => p.modules.find((m) => m.type === 'fm1')?.params.tempo ?? 120;

/** the status line's note when only the patch tempo is left unsaved (owner 2026-12-02, Q11a: it goes with the palette
 *  entry, which needs firmware 1.34) */
export const tempoNote = (t: { from: number; to: number }): string =>
  `tempo ${t.to} bpm not saved: a saved sound keeps its tempo in the palette from firmware 1.34, and this patch keeps ${t.from} bpm`;

/** values agree as the FM-1 keeps them */
const sameValues = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((v, i) => q16(v) === q16(b[i]));

/** `p` with `from`'s performance state and patch tempo (what Save never keeps in 1.33.1): Main's tempo and selected
 *  pattern, and each Steps track's pattern origins (bookkeeping a preset load or save moves). A copy */
export function withoutPerformance(p: Patch, from: Patch): Patch {
  const out = structuredClone(p);
  for (const m of out.modules) {
    const o = from.modules.find((x) => x.id === m.id && x.type === m.type);
    if (!o) continue;
    if (m.type === 'fm1') {
      if (o.params.tempo === undefined) delete m.params.tempo;
      else m.params.tempo = o.params.tempo;
      const pattern = o.seq?.pattern;
      const seq = { ...m.seq };
      if (pattern === undefined) delete seq.pattern;
      else seq.pattern = pattern;
      if (Object.keys(seq).length) m.seq = seq;
      else delete m.seq;
    }
    if (m.type === 'steps') {
      if (o.factoryPatterns) m.factoryPatterns = structuredClone(o.factoryPatterns);
      else delete m.factoryPatterns;
    }
  }
  return out;
}

/** which part of a patch's structure differs (patchStructure's parts) */
function structureChange(a: Patch, b: Patch): string {
  const mods = (p: Patch): string => JSON.stringify(p.modules.map((m) => [m.id, m.type]));
  const cables = (p: Patch): string => JSON.stringify(p.cables.map((c) => `${c.from.module}.${c.from.port}>${c.to.module}.${c.to.port}`).sort());
  if (mods(a) !== mods(b)) return 'its devices or modules changed';
  if (cables(a) !== cables(b)) return 'its cables changed';
  return 'an engine or a drawer was edited inside';
}

/**
 * What Save keeps of `sound` (the patch heard) against `base`, the patch as opened (a factory patch, or the user's copy
 * in Your patches). Each top-level engine with presets (presetEngines) of the same structure as in `base` whose card
 * values (with its FX drawer) differ is a changed device, unless it now plays a preset exactly as stored. The preset it
 * had loaded: the one its card remembers, else the one `base` played exactly (a factory engine opens on Init's values).
 * Everything else that differs needs a patch, with the reason; the tempo is reported apart.
 */
export function planSave(sound: Patch, base: Patch): SavePlan {
  const devices: ChangedDevice[] = [], playing: SavePlan['playing'] = [];
  const t0 = tempoOf(base), t1 = tempoOf(sound);
  const tempo = q16(t0) === q16(t1) ? null : { from: t0, to: t1 };
  const structure = patchStructure(sound) === patchStructure(base);
  const shaped = structuredClone(sound);
  for (const a of presetEngines(sound)) {
    const h = assemblyById(base, a.id);
    if (!h || structureOf(base, h) !== structureOf(sound, a)) continue;
    const was = capturePreset(base, h, ''), now = capturePreset(sound, a, '');
    // (the device as `base` has it, so what is left to compare is what no preset holds)
    const n = assemblyById(shaped, a.id);
    if (structure && n) {
      applyPreset(shaped, n, was);
      if (h.preset) n.preset = h.preset;
      else delete n.preset;
    }
    if (was.structure === now.structure && sameValues(was.values, now.values)) continue;
    const label = a.label || a.name;
    const opened = h.preset ?? heldPreset(base, h)?.name;
    const held = heldPreset(sound, a);
    // (one that plays the preset it opened on, as saved since, has nothing to say)
    if (held) { if (!sameName(held.name, opened)) playing.push({ label, preset: held.name }); continue; }
    const loaded = rememberedPreset(sound, a)?.name ?? a.preset ?? opened;
    devices.push({ id: a.id, label, ...(loaded ? { loaded } : {}) });
  }
  if (!structure) return { devices, playing, patch: structureChange(sound, base), tempo };
  // (after the presets: a preset load clears its track's pattern origin, which is bookkeeping)
  const norm = withoutPerformance(shaped, base);
  const why: string[] = [];
  if (sound.name.trim() !== base.name.trim()) why.push(`its name is not ${base.name.trim()}`);
  // (positions aside: settingChanges reads each module's settings, the cables' gains, then the cards and MIDI learn; a
  // module's empty list is none, as a track the editor gives `notes: []`)
  const was = structuredClone(base);
  for (const m of [...norm.modules, ...was.modules]) {
    const rec = m as unknown as Record<string, unknown>;
    for (const k of Object.keys(rec)) if (Array.isArray(rec[k]) && !(rec[k] as unknown[]).length) delete rec[k];
  }
  if (unheldChanges(norm, was).length) why.push(`it changes ${unheldSettings(norm, was)}`);
  const extras = (p: Patch): string => JSON.stringify([p.notes ?? '', p.comments ?? [], p.wavetables ?? [], p.morphName ?? '']);
  if (extras(sound) !== extras(base)) why.push('its notes, comments or wavetables changed');
  return { devices, playing, patch: why.join('; '), tempo };
}

/** what Save needs of the editor, the preset store's link and Your patches (main.ts; tests stand in) */
export interface SavePorts {
  /** the patch heard, as it is now (it changes when presets are saved: the cards name them) */
  patch(): Patch;
  /** the one question: a name for the new presets of devices `labels` (null: cancelled) */
  ask(labels: readonly string[], initial: string): Promise<string | null>;
  /** the name of the patch a factory patch's save makes (null: cancelled), `initial` filled in */
  askPatch(initial: string): Promise<string | null>;
  /** the sound is a Mutate, Generate or Randomize result (Snapshot.grown, N5) */
  grown: boolean;
  /** on such a result, device `id`'s preset name, asked as Save preset asks it there (Editor.askPresetName: the loaded
   *  preset's name filled in, "Replaces <name>" and Replace for a name in use, N5, N6); null: cancelled */
  askGrown(id: number): Promise<string | null>;
  /** Editor.savePresetsOver */
  savePresets(list: readonly { id: number; name: string }[]): { saved: SavedPreset[]; since: number } | null;
  /** preset-sync.ts presetsSaved: the linked FM-1 too, the line, the Undo */
  sync(saved: readonly SavedPreset[], since: number): Promise<PresetChange>;
  /** saved.ts savePatch, savedPatches, putBackSaved, removeSaved */
  keep(p: Patch): { msg: string; ok: boolean; replaced: SavedPatch | null };
  saved(): SavedPatch[];
  putBack(e: SavedPatch): boolean;
  remove(name: string): unknown;
}

/** what a Save did: its status line, its Undo (none when nothing was saved; it says what it put back), the Your patches
 *  name the patch was kept under, and whether the user cancelled the name question */
export interface SaveResult { line: string; undo: (() => Promise<string>) | null; keptAs?: string; cancelled?: boolean }

/** the name a factory patch's first save offers for the patch it makes (owner 2026-12-02, Q11a, N1): the sound's preset
 *  names (engineName, else the preset a changed device had loaded, `devices`), joined with " + ", without the asterisk;
 *  with none, the patch's name */
export function newPatchName(p: Patch, devices: readonly ChangedDevice[] = []): string {
  const parts = presetEngines(p).flatMap((a) => engineName(p, a)?.name ?? devices.find((d) => d.id === a.id)?.loaded ?? []);
  return parts.length ? [...new Set(parts)].join(' + ') : p.name.trim() || 'Untitled';
}

/**
 * Save the patch heard against `base` (owner 2026-12-02, Q10, Q11a, Q12). A patch is written when a preset cannot hold
 * the change (planSave's `patch`: a new one in Your patches, D-1661), and the user's own patch whenever it changed
 * (D-1662), always without the tempo and the selected pattern (D-1663). The new patch a factory patch makes is asked its
 * name first, the sound's preset name filled in (newPatchName), so it never takes the factory patch's name unasked. Each
 * changed device with a loaded preset is saved over it (D-1660). A device with none takes a preset only when no patch is
 * written (else the patch keeps its values): one name asked once for all of them. On a Mutate, Generate or Randomize
 * result nothing is saved over unasked (owner 2026-12-02, N5: "saving one always asks for a name, prefilled with the
 * preset's name"): each device that takes a preset is asked its name. One Undo for all of it.
 */
export async function saveOpenPatch(base: SaveBase, io: SavePorts): Promise<SaveResult> {
  const label = base.patch.name.trim();
  const plan = planSave(io.patch(), base.patch);
  const kept = (): Patch => withoutPerformance(io.patch(), base.patch);
  const writes = (): boolean => !!plan.patch || (base.mine && unsavedChanges(kept(), io.saved()));
  const cancelled: SaveResult = { line: 'Nothing saved', undo: null, cancelled: true };
  const makes = !!plan.patch && !base.mine;
  const patchName = makes ? await io.askPatch(newPatchName(io.patch(), plan.devices)) : null;
  if (makes && !patchName) return cancelled;
  const names = new Map<number, string>();
  const unnamed = plan.devices.filter((d) => !d.loaded);
  if (io.grown) {
    for (const d of plan.devices.filter((x) => x.loaded || !writes())) {
      const name = await io.askGrown(d.id);
      if (!name) return cancelled;
      names.set(d.id, name);
    }
  } else if (unnamed.length && !writes()) {
    const fresh = await io.ask(unnamed.map((d) => d.label), label);
    if (!fresh) return cancelled;
    for (const d of unnamed) names.set(d.id, fresh);
  }
  const list = plan.devices.flatMap((d) => {
    const name = names.get(d.id) ?? d.loaded;
    return name ? [{ id: d.id, name }] : [];
  });
  const r = list.length ? io.savePresets(list) : null;
  const sync = r ? await io.sync(r.saved, r.since) : null;
  let patchLine = '', keptAs: string | undefined, patchUndo: (() => string) | null = null;
  if (writes()) {
    const p = kept();
    if (patchName) p.name = patchName;
    const { msg, ok, replaced } = io.keep(p);
    patchLine = makes ? `${msg} (${plan.patch})` : msg;
    if (ok) {
      const name = p.name.trim() || 'Untitled';
      keptAs = name;
      patchUndo = () => {
        if (replaced) return io.putBack(replaced) ? `the earlier "${name}" is back in Your patches` : `"${name}" could not be put back: the browser refused the storage`;
        io.remove(name);
        return `"${name}" is out of Your patches again`;
      };
    }
  }
  const notes = [
    ...plan.playing.map((d) => `${d.label} plays preset ${d.preset} as stored`),
    ...(plan.tempo ? [tempoNote(plan.tempo)] : []),
  ];
  const done = [sync?.line ?? '', patchLine].filter(Boolean);
  const line = [...(done.length ? done : [`Nothing to save: ${label} is as ${base.mine ? 'saved' : 'opened'}`]), ...notes].join('. ');
  const undo = sync || patchUndo
    ? async (): Promise<string> => [patchUndo?.() ?? '', sync ? await sync.undo() : ''].filter(Boolean).join('. ')
    : null;
  return { line, undo, ...(keptAs ? { keptAs } : {}) };
}
