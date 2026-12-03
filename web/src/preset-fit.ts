// SPDX-License-Identifier: GPL-3.0-only
// Whether a sound is a version of a patch that device presets reach (D-1240, D-1319): the same patch (its name, modules,
// cables and drawers) with other card values, tempo or patterns, each differing device then taking a preset of its values
// (one this browser or the FM-1 has, else a new one). Add to palette (palette.ts) points a palette entry at an FM-1 slot
// with it; a candidate's Save… (candidate-save.ts) stores those presets instead of a new patch.
import { assemblyById, bypassAssembly, deleteAssembly, descendants, deviceModules, drawers, effectsOf, moveAssembly, ownerOf, parentOf, type AssemblyInst } from './assembly';
import { parseBinary, type BinPatch } from './bin-parse';
import { dcRowAdded, removeEffect, withDcRows } from './fx-drawer';
import { deviceName } from './bank';
import { KIND_LABEL, kindOf, type ButtonKind } from './buttons';
import type { DeviceLink } from './device';
import { applyPreset, capturePreset, currentValues, factoryShadowed, matchesPreset, presetsOf, rememberedPreset, sameName, type Preset } from './device-presets';
import { identityOf, translate, versionOf } from './instrument';
import { withSlotScOut } from './factory-bank';
import { drawerScope, factoryDrawerBefore, setEffectEnabled } from './fx-preset';
import { DEFS, PANEL_BUTTONS } from './modules';
import { cableScaleText, connect, EDITOR_ONLY, removeModule, type Patch } from './patch';
import { placeOf, type Device } from './pages';
import { layout } from './patchbin';
import { PRESET_MIGRATIONS } from './preset-migrate';
import { devicePresetName, PALETTE_DEVS, PRESET_VALUES_MAX, type PaletteDevice, type PaletteEntry } from './protocol';
import { rowOrder, structureAndRows, structureOf } from './structure';
import { fixSeq } from './track';

/** the characters of a preset name the patch binary keeps (the FM-1 compares this many) */
export const BIN_PRESET_CHARS = 12;

/** a preset name as an entry's: the same, case aside, over the characters the FM-1 compares when one side is longer */
export const samePreset = (a: string | undefined, b: string): boolean =>
  !!a && (sameName(a, b) || ((a.length > BIN_PRESET_CHARS || b.length > BIN_PRESET_CHARS) && sameName(a.slice(0, BIN_PRESET_CHARS), b.slice(0, BIN_PRESET_CHARS))));

/** the devices of `patch` that hold a preset, as an entry keeps them: the device's index in the binary's device extras,
 *  its structure, the preset's namespace (the structure the preset belongs to: the device's own, or that of its instrument
 *  with its FX drawer, FXD1; 0 when not known, and the FM-1 looks the name up), the preset's name. A device with no preset
 *  name plays the slot's own values and is left out; the first PALETTE_DEVS are kept */
export function paletteDevices(patch: Patch): PaletteDevice[] {
  const out: PaletteDevice[] = [];
  layout(patch).devs.forEach((d, dev) => {
    const a = d.asm === undefined ? undefined : assemblyById(patch, d.asm);
    const name = devicePresetName(a?.preset ?? '');
    if (!a || !name) return;
    const structure = parseInt(structureAndRows(patch, a).structure, 16) >>> 0;
    if (!structure) return;
    const known = rememberedPreset(patch, a);
    out.push({ dev, structure, pstructure: known ? parseInt(known.structure, 16) >>> 0 : 0, name });
  });
  return out.slice(0, PALETTE_DEVS);
}

/** the user presets the entry of `patch` names, as this browser keeps them, each under the name the entry gives it: the
 *  ones the FM-1 needs to be sent (a factory preset is on it already; a name this browser has no preset of has nothing

/** two binaries are the same, byte for byte */
export const sameBytes = (a: ArrayLike<number>, b: ArrayLike<number>): boolean => a.length === b.length && Array.prototype.every.call(a, (x: number, i: number) => x === b[i]);

/** the selected pattern of `patch` (0-based) */
export const patchPattern = (patch: Patch): number => patch.modules.find((m) => m.type === 'fm1')?.seq?.pattern ?? 0;

/** the entry of `patch` in slot `slot` under `name`, the slot's own name (default: the patch's, as the editor names the
 *  slots it stores), with the patch's own tempo (Main's TEMPO row, Q11a: the FM-1 keeps it with FEATURE26_PALETTE_TEMPO) */
export const entryOf = (patch: Patch, slot: number, name = deviceName(patch.name.trim() || 'PATCH')): PaletteEntry => {
  const tempo = patch.modules.find((m) => m.type === 'fm1')?.params.tempo;
  return { slot, pattern: patchPattern(patch), name, devices: paletteDevices(patch), ...(tempo ? { tempo } : {}) };
};

/** device `a` of `p` still plays its card's preset name (owner 2026-11-27, D-1226: a palette entry records a preset name
 *  only when it is true): its card values are exactly those of a preset of that name, one this browser has (factory or
 *  the user's) or one of `extra` (a saved sound's own presets, the FM-1's, the presets an add makes), compared as the
 *  FM-1 keeps values (Q16). An instrument with an FX drawer counts with its drawer or alone */
export function truePresetName(p: Patch, a: AssemblyInst, extra: readonly Preset[] = []): boolean {
  if (!a.preset) return false;
  if (matchesPreset(p, a)) return true;
  const now = [capturePreset(p, a, '')];
  if (drawerScope(p, a)) now.push({ structure: structureOf(p, a), name: '', values: currentValues(p, a) });
  return extra.some((x) => samePreset(x.name, a.preset!) && now.some((n) => n.structure === x.structure && n.values.length === x.values.length && n.values.every((v, i) => q16(v) === q16(x.values[i]))));
}

/** a copy of `patch` whose devices keep only the preset names that are true (truePresetName), the rest dropped: a stale
 *  "Init" after knob edits names nothing. `extra` as truePresetName's */
export function truePresetNames(patch: Patch, extra: readonly Preset[] = []): Patch {
  const out = structuredClone(patch);
  for (const a of out.assemblies ?? []) if (a.preset && !truePresetName(out, a, extra)) delete a.preset;
  return out;
}

/**
 * The entry applied to `patch` (a copy of its slot's patch) as the FM-1 applies it before its load: each device whose
 * preset name differs from the entry's takes the entry's preset (factory first, then the user's, by name), values only,
 * as the FM-1 brings no preset pattern; an FX drawer preset only where the drawer holds its effects already (the FM-1
 * never rebuilds a drawer). Then the entry's pattern is selected and no song plays. Returns the preset names this
 * browser has not got (those devices keep the slot's values, as on an FM-1 without them). `extra`: presets looked up
 * first, not stored yet (Add to palette trying the presets it would make, presetFit)
 */
export function applyEntry(patch: Patch, entry: PaletteEntry, extra: readonly Preset[] = []): string[] {
  const gone: string[] = [];
  const devs = layout(patch).devs;
  const structureOf = (asm: number | undefined): number => {
    const a = asm === undefined ? undefined : assemblyById(patch, asm);
    return a ? parseInt(structureAndRows(patch, a).structure, 16) >>> 0 : 0;
  };
  for (const e of entry.devices) {
    const d = structureOf(devs[e.dev]?.asm) === e.structure ? devs[e.dev] : devs.find((x) => structureOf(x.asm) === e.structure);
    const a = d?.asm === undefined ? undefined : assemblyById(patch, d.asm);
    if (!a) { gone.push(e.name); continue; }
    if (samePreset(a.preset, e.name)) continue;
    const mine = [structureAndRows(patch, a).structure, drawerScope(patch, a)?.structure];
    const list = [...extra.filter((p) => mine.includes(p.structure)), ...presetsOf(patch, a)];
    const preset = list.find((p) => samePreset(p.name, e.name) && (!e.pstructure || parseInt(p.structure, 16) >>> 0 === e.pstructure)) ?? list.find((p) => samePreset(p.name, e.name));
    if (!preset || !applyPreset(patch, a, { ...preset, factory: undefined })) gone.push(e.name);
  }
  const main = patch.modules.find((m) => m.type === 'fm1');
  if (main) {
    const seq = fixSeq({ ...main.seq, pattern: entry.pattern, song: 0 });
    if (seq) main.seq = seq;
    else delete main.seq;
  }
  return gone;
}

/** a patch's structure as device presets see it (the identity Add to palette needs to reach a sound with presets alone,
 *  owner 2026-11-24): its modules (id and type), its cables, and each assembly's structure, its FX drawers' chains
 *  with them; values, names, tempo and patterns aside */
export function patchStructure(p: Patch): string {
  return JSON.stringify([
    p.modules.map((m) => [m.id, m.type]),
    p.cables.map((c) => `${c.from.module}.${c.from.port}>${c.to.module}.${c.to.port}`).sort(),
    (p.assemblies ?? []).map((a) => [a.id, structureOf(p, a), !!a.chain, !!a.drawer]),
  ]);
}

/** what a palette entry plays from its slot whatever the sound added (owner 2026-11-24: "tempo and pattern difference
 *  should not send a new patch"): the Main module's tempo, its pattern and songs, and each Steps module's notes, patterns,
 *  P-locks and pattern origins with pattern 1's length and rate */
const TRACK_FIELDS = ['notes', 'patterns', 'locks', 'factoryPatterns'] as const;
const TRACK_PARAMS = ['len', 'rate'] as const;

/** `to` takes `from`'s tempo and patterns (TRACK_FIELDS; the same structure). `pair`: the module of `from` that stands for
 *  a module of `to` (default: the one with its id) */
export function takeTempoAndPatterns(to: Patch, from: Patch, pair: (m: Patch['modules'][number]) => Patch['modules'][number] | undefined = (m) => from.modules.find((x) => x.id === m.id)): void {
  for (const m of to.modules) {
    const o = pair(m);
    if (!o) continue;
    const keys: string[] = m.type === 'fm1' ? ['tempo'] : m.type === 'steps' ? [...TRACK_PARAMS] : [];
    for (const k of keys) {
      if (o.params[k] === undefined) delete m.params[k];
      else m.params[k] = o.params[k];
    }
    const fields: (keyof typeof m)[] = m.type === 'fm1' ? ['seq'] : m.type === 'steps' ? [...TRACK_FIELDS] : [];
    for (const k of fields) {
      if (o[k] === undefined) delete m[k];
      else (m as unknown as Record<string, unknown>)[k] = structuredClone(o[k]);
    }
  }
}

/**
 * `slot`, a slot's patch read back from the FM-1 (patch-reader.ts: its own module ids, its cards rebuilt), as a patch of
 * `sound`'s structure: the sound with each device's card values and preset names (an instrument's with its FX drawer), the
 * tempo and the patterns of the slot's patch, and its devices in the slot's order. Each device is paired with the slot's
 * of its kind (an assembly's structure, a plain module's type): the one of the same modules when the sound was read back
 * too (Consolidate: the reader numbers modules as the binary lists them, and both binaries list the same modules), else
 * the one in the same turn. So a sound whose cards sat elsewhere is still that patch: the device order is where the cards
 * sit (D-1458), and a Tidy may have changed it since the sound was saved (owner 2026-11-28: the 1.30 factory patches
 * against palettes saved before; Briefcase 3's mixers, all of one type, came in another order). Its cards then take the
 * slot's places. Null when their devices differ in number or kind. It encodes to the slot's bytes exactly when the two
 * differ in nothing else: then it is the slot's patch as presetFit compares it, which Add to palette needs when this
 * browser has no copy of what the slot holds (owner 2026-11-27: a slot stored by an earlier add, a hold-save of the
 * FM-1's own edits, another browser).
 */
export function asSlot(sound: Patch, slot: Patch): Patch | null {
  const out = structuredClone(sound);
  const mine = layout(out).devs, theirs = layout(slot).devs;
  if (mine.length !== theirs.length) return null;
  const asmOf = (p: Patch, d: (typeof mine)[number]): AssemblyInst | undefined => (d.asm === undefined ? undefined : assemblyById(p, d.asm));
  const kindOf = (p: Patch, d: (typeof mine)[number]): string => {
    const a = asmOf(p, d);
    return a ? `a${structureOf(p, a)}` : `m${p.modules.find((m) => m.id === d.module)?.type}`;
  };
  const left = theirs.map((t) => kindOf(slot, t));
  // (the same device: an assembly of the same first module, a plain module of the same id. Its first: a slot's patch read
  // back and narrowed after (narrowTo, withSlotEffects) lacks the modules of the effects it took out, so the modules the
  // binary lists after them are numbered past the sound's)
  const idOf = (p: Patch, d: (typeof mine)[number]): string => {
    const a = asmOf(p, d);
    return a ? `a${Math.min(...a.modules)}` : `m${d.module}`;
  };
  const same = mine.map((d) => theirs.findIndex((t, k) => left[k] === kindOf(out, d) && idOf(slot, t) === idOf(out, d)));
  const pairs: [(typeof mine)[number], (typeof theirs)[number]][] = [];
  if (same.every((k) => k >= 0) && new Set(same).size === same.length) mine.forEach((d, i) => pairs.push([d, theirs[same[i]]]));
  else for (const d of mine) {
    const k = left.indexOf(kindOf(out, d));
    if (k < 0) return null;
    left[k] = '';
    pairs.push([d, theirs[k]]);
  }
  for (const [d, td] of pairs) {
    const a = asmOf(out, d), t = asmOf(slot, td);
    if (!a || !t || a.chain || a.drawer) continue;
    const want = capturePreset(slot, t, ''), have = capturePreset(out, a, '');
    if (want.structure !== have.structure || want.values.length !== have.values.length || !applyPreset(out, a, want)) return null;
    if (t.preset) a.preset = t.preset;
    else delete a.preset;
    const there = drawerScope(slot, t)?.effects ?? [];
    (drawerScope(out, a)?.effects ?? []).forEach((e, k) => {
      if (there[k]?.preset) e.preset = there[k].preset;
      else delete e.preset;
    });
  }
  // (another order: each top-level card where the slot's paired card sits, so the reading order is the slot's)
  if (pairs.some(([, t], i) => t !== theirs[i])) {
    for (const [d, td] of pairs) {
      const a = asmOf(out, d), t = asmOf(slot, td);
      if (a && t) {
        if (parentOf(out, a.id) || a.drawer) continue;
        const to = placeOf(slot, t), at = placeOf(out, a);
        moveAssembly(out, a, to.x - at.x, to.y - at.y);
        continue;
      }
      const m = out.modules.find((x) => x.id === d.module), tm = slot.modules.find((x) => x.id === td.module);
      if (m && tm) [m.x, m.y] = [tm.x, tm.y];
    }
  }
  // (the Main module and the Steps modules, each paired with the slot's of its type in the same place: the binary keeps
  // their order)
  const main = out.modules.find((m) => m.type === 'fm1');
  const names = main?.seq?.names;
  takeTempoAndPatterns(out, slot, (m) => (m.type === 'fm1' || m.type === 'steps' ? slot.modules.filter((x) => x.type === m.type)[out.modules.filter((x) => x.type === m.type).indexOf(m)] : undefined));
  if (main && names) main.seq = { ...main.seq, names };   // (editor only, never in the binary: the reader has none)
  return out;
}

/** `to` with each card where `from`, of the same structure (patchStructure), has it: the canvas's reading order, which is
 *  the FM-1's device order (D-1458), becomes `from`'s */
function takePlaces(to: Patch, from: Patch): void {
  for (const m of to.modules) {
    const f = from.modules.find((x) => x.id === m.id);
    if (f) [m.x, m.y] = [f.x, f.y];
  }
  for (const a of to.assemblies ?? []) {
    const f = assemblyById(from, a.id);
    if (f) [a.x, a.y, a.open] = [f.x, f.y, f.open];
  }
}

/** each of `p`'s devices `devs` with its structure: as binary `bin`, which `p` was read back from, keeps it (`listed`: the
 *  devices the binary lists, `devs` by default), else worked out. The reader keeps a card whose definition this browser
 *  does not have (an earlier revision) as rebuilt from its pages, so its structure worked out again is not the
 *  factory's. A drawer Drive or Overdrive the binary keeps from before the dc row that `p` has given it since
 *  (withDcRows, #1513) is worked out. Null when the binary lists other devices */
function deviceStructures(p: Patch, devs: Device[], bin?: ArrayLike<number>, listed = devs): ((d: Device) => string) | null {
  const kept = bin && parseBinary(bin)?.extras;
  if (bin && kept?.length !== listed.length) return null;
  return (d) => {
    const asm = d.asm === undefined ? undefined : assemblyById(p, d.asm);
    if (!kept) return structureOf(p, asm!);
    const was = (kept[listed.findIndex((x) => x.asm === d.asm && x.module === d.module)].structure >>> 0).toString(16).padStart(8, '0');
    const now = asm && structureOf(p, asm);
    return now && dcRowAdded(was, now) ? now : was;
  };
}

/** `slot` with the effects of its FX drawers that `sound`'s lack taken out, when its drawers hold every effect the
 *  sound's do, in the same order, and more; a drawer the sound has none of goes too (a Verona Drum 1 against one with a
 *  drawer holding a Drive). Drawers pair by their owners' structures (the sound's as binary `soundBin` keeps them, when
 *  it was read back from one: deviceStructures), or an owner's earlier structure in the factory lineage (laterInLineage:
 *  Algo Four's velocity row), so bringToSlot can bring such a sound up after. `off` lists those effects (their ids in
 *  `slot`, their names); `asMade`: one the factory added to the slot's drawer after the sound's (factoryDrawerBefore:
 *  DUCK, D-1241) and the slot holds switched off, as made. `asMade` true: only those go, the rest of the slot stays. Null
 *  otherwise, or when the sound lacks none */
export function narrowTo(sound: Patch, slot: Patch, asMade = false, soundBin?: ArrayLike<number>): { patch: Patch; off: { id: number; name: string; asMade: boolean }[] } | null {
  const narrowed = structuredClone(slot), off: { id: number; name: string; asMade: boolean }[] = [], gone: number[] = [];
  const devs = layout(sound).devs, kept = soundBin ? deviceStructures(sound, devs, soundBin) : null;
  const ownerKey = (p: Patch, d: AssemblyInst): string => {
    const o = ownerOf(p, d), dev = p === sound && o !== 'output' ? devs.find((x) => x.asm === o.id) : undefined;
    return o === 'output' ? 'output' : `a${kept && dev ? kept(dev) : structureOf(p, o)}`;
  };
  const left = drawers(sound).map((d) => ({ key: ownerKey(sound, d), d }));
  for (const d of drawers(narrowed)) {
    const key = ownerKey(narrowed, d);
    let k = left.findIndex((x) => x.key === key);
    if (k < 0 && key !== 'output') k = left.findIndex((x) => x.key !== 'output' && laterVersion(x.key.slice(1), key.slice(1)));
    const want = k < 0 ? [] : effectsOf(sound, left[k].d).map((e) => structureOf(sound, e));
    if (k < 0) gone.push(d.id);
    else left.splice(k, 1);
    const effects = effectsOf(narrowed, d);
    const before = key === 'output' ? null : factoryDrawerBefore(key.slice(1), effects.map((e) => structureOf(narrowed, e)));
    // (the sound's effects, in their order, within the slot's: the first that fits each)
    let at = 0;
    for (const [i, e] of effects.entries()) {
      if (at < want.length && structureOf(narrowed, e) === want[at]) at++;
      else off.push({ id: e.id, name: e.label || e.name, asMade: before !== null && i >= before && !!e.bypass });
    }
    if (at < want.length) return null;
  }
  const out = asMade ? off.filter((e) => e.asMade) : off;
  if (left.length || !out.length) return null;
  for (const e of out) removeEffect(narrowed, e.id);
  if (!asMade) for (const id of gone) deleteAssembly(narrowed, id);
  return { patch: narrowed, off: out };
}

/** a copy of `p` with its cables in one order (by the modules' places in the list, then the ports): the binary lists them
 *  as the patch does, and the order changes nothing the FM-1 plays (an input with several sources adds them, in integers,
 *  engine.c), but an effect taken out and put back leaves them in another */
function cablesInOrder(p: Patch): Patch {
  const at = new Map(p.modules.map((m, i) => [m.id, i]));
  const key = (c: Patch['cables'][number]): string => [at.get(c.to.module) ?? -1, c.to.port, at.get(c.from.module) ?? -1, c.from.port, c.side ?? ''].map((v) => String(v).padStart(6, '0')).join('|');
  return { ...p, cables: [...p.cables].sort((x, y) => (key(x) < key(y) ? -1 : key(x) > key(y) ? 1 : 0)) };
}

/**
 * `sound` as a patch of `slot`'s structure when the slot's FX drawers hold every effect the sound's do, in the same order,
 * and more (owner 2026-11-28: GAUZE, a Hera 6 whose Drive was taken out): the slot with the sound's values, each effect
 * the sound lacks switched off, and `off` naming those, but `asMade` those the factory added to the slot's drawer after
 * the sound's (DUCK, D-1241) and the slot holds switched off as made: a sound saved before them never had them, and
 * switching them off changes nothing the slot plays. A switched-off effect passes its input through sample for sample
 * in both engines (engine.c m_bypass; renders of Verona Drum 1 and Hera 6 with and without switched-off effects agree bit
 * for bit), so it plays as the sound does, and a preset (FXD1) holds those switches. Proven, not assumed: the slot with
 * those effects taken out (narrowTo) and the sound's values (asSlot) must encode to the sound's bytes, the cables' order
 * aside (cablesInOrder). Null otherwise, or when the sound lacks none (then it is the slot's structure or not that patch
 * at all). The other way round (`slot` a sound with more effects than the slot `sound`): the slot widened with them,
 * switched off, which plays as the slot does (Consolidate's widening, #1406).
 */
export function withSlotEffects(sound: Patch, slot: Patch, encode: (p: Patch) => Uint8Array): { patch: Patch; off: string[]; asMade: string[] } | null {
  const narrow = narrowTo(sound, slot);
  const as = narrow && asSlot(narrow.patch, sound);
  try {
    if (!narrow || !as || !sameBytes(encode(cablesInOrder(as)), encode(cablesInOrder(sound)))) return null;
  } catch {
    return null;
  }
  const { off } = narrow;
  // (the slot's modules and cards with the values, switches, places and preset names they have there: the same ids)
  const out = structuredClone(slot);
  out.modules = out.modules.map((m) => structuredClone(as.modules.find((x) => x.id === m.id) ?? m));
  for (const a of out.assemblies ?? []) {
    const f = assemblyById(as, a.id);
    if (!f) continue;
    for (const k of ['x', 'y', 'open', 'preset', 'bypass', 'kept'] as const) {
      if (f[k] === undefined) delete a[k];
      else Object.assign(a, { [k]: structuredClone(f[k]) });
    }
  }
  for (const e of off) {
    const a = assemblyById(out, e.id);
    if (a) setEffectEnabled(out, a, false);
  }
  return { patch: out, off: off.filter((e) => !e.asMade).map((e) => e.name), asMade: off.filter((e) => e.asMade).map((e) => e.name) };
}

/** the instrument of `slot` whose FX drawer, holding effects already, `wide` (`slot` widened with more, withSlotEffects)
 *  gives more: its presets with their drawer (FXD1) are kept under the effects it holds now, so they would no longer
 *  fit it (a drawer it gains holds no presets yet). Its label, or null */
export function addsToDrawer(slot: Patch, wide: Patch): string | null {
  for (const d of drawers(slot)) {
    const o = ownerOf(slot, d), n = effectsOf(slot, d).length;
    if (o === 'output' || !n) continue;
    const w = drawers(wide).find((x) => { const wo = ownerOf(wide, x); return wo !== 'output' && structureOf(wide, wo) === structureOf(slot, o); });
    if (w && effectsOf(wide, w).length > n) return o.label || o.name;
  }
  return null;
}

/** `s` is an earlier structure of a factory engine whose structure is `t` now: the factory lineage knows the step
 *  (preset-lineage.json, its moves preset-migrations.json, written from the factory engines' history) */
const laterInLineage = (s: string, t: string): boolean => s !== t && PRESET_MIGRATIONS[s]?.to === t;

/** `t` is a later version of the instrument whose version `s` is (owner 2026-12-02, Q2/Q15): a step of the factory
 *  lineage, or a later version in its identity's list (instrument.ts: a user's own edits, an archived original). Update
 *  palette folds an entry onto a slot of the later version, its values translated (upgradeToSlot) */
function laterVersion(s: string, t: string): boolean {
  if (laterInLineage(s, t)) return true;
  const id = identityOf(s);
  if (s === t || id !== identityOf(t)) return false;
  const a = versionOf(id, s), b = versionOf(id, t);
  return !!a && !!b && b.n > a.n;
}

/** the factory's revisions of its patches' keys path, the lineage of a rewiring no engine's structure records (D-1227):
 *  a factory patch whose engine (its definition's name) is one of `engines` ran its keys through the modules `was` (by type,
 *  from Main on) up to `since`, and through `now` from it. 1.31: the Harmonizer before Steps, so Steps records the chord
 *  (owner 2026-11-29, D-1228) */
export const KEY_ORDER_REVISIONS: readonly { since: string; engines: readonly string[]; was: readonly string[]; now: readonly string[]; says: string }[] = [
  {
    since: '1.31.0',
    engines: ['Monolith D', 'Oracle V', 'Silver Box', 'Hera 4', 'Expander S', 'Algo Four', 'Wanderer', 'Io 4', 'Vernon 100', 'Cassia 1', 'Shush 101'],
    was: ['fm1', 'steps', 'harm', 'arp'],
    now: ['fm1', 'harm', 'steps', 'arp'],
    says: 'new key order: Harmonizer before Steps',
  },
];
/** the factory's revisions of a setting no card row holds, the lineage of a value no preset can carry (D-1227): from
 *  `since`, the factory patch whose engine (its definition's name) is `engine` sets parameter `param` of its `type`
 *  module to `now` where it had `was`. 1.31: Silver Box's accent from velocity 101 (#1397, the Logic's threshold) */
export const VALUE_REVISIONS: readonly { since: string; engine: string; type: string; param: string; was: number; now: number; says: string }[] = [
  { since: '1.31.0', engine: 'Silver Box', type: 'logic', param: 'thresh', was: 0.9, now: 0.79, says: 'new accent threshold: from velocity 101' },
];
/** the module types a keys-path revision rewires among */
const KEY_CHAIN = new Set(KEY_ORDER_REVISIONS.flatMap((r) => r.now));
/** a keys cable between two modules of KEY_CHAIN */
const chainCable = (p: Patch, c: Patch['cables'][number]): boolean => {
  const type = (id: number): string => p.modules.find((m) => m.id === id)?.type ?? '';
  return c.from.port === 'keys' && c.to.port === 'keys' && KEY_CHAIN.has(type(c.from.module)) && KEY_CHAIN.has(type(c.to.module));
};
/** the modules a patch's keys run through from Main among KEY_CHAIN, by type; null when they branch */
function keyChain(p: Patch): string[] | null {
  let at = p.modules.find((m) => m.type === 'fm1');
  const out: string[] = [];
  while (at && out.length <= KEY_CHAIN.size) {
    out.push(at.type);
    const id = at.id, next = p.cables.filter((c) => c.from.module === id && chainCable(p, c));
    if (next.length > 1) return null;
    at = next.length ? p.modules.find((m) => m.id === next[0].to.module) : undefined;
  }
  return out;
}

/**
 * `sound` brought up to `slot`'s patch when the slot holds a later factory revision of an engine the sound has: the slot's
 * patch with everything the sound had, at the sound's values, and what the revision added at the slot's (the owner's
 * intent, D-1227: every sound goes in on its factory slot). Only along the factory lineage (an engine's structure then and
 * now, laterInLineage), never a guess at a user's patch, and only for a revision that adds: the revised engine holds the
 * sound's modules in their order, then its new ones (gen-assemblies appends them), each nested assembly the same way;
 * every other device, module and cable the same. Each of the sound's modules is paired with the slot's (devices in turn,
 * an assembly's modules in their order, the rest by type) and takes the sound's settings whole (values, switches, data,
 * the panel's targets and pages, notes and patterns); a module the revision added keeps the slot's. `takes` names what
 * the sound takes ("Algo Four's new velocity row"). A factory revision of the keys path (KEY_ORDER_REVISIONS) is a step
 * too: the sound's keys run as the factory's did, the slot's as they do now, every other cable the same; the sound takes
 * the slot's ("Wanderer's new key order: Harmonizer before Steps"). The effects the factory added to a drawer after the
 * sound's (DUCK, D-1241) that the slot holds switched off, as made, stay as the slot holds them, unnamed (narrowTo
 * `asMade`): a sound saved before them never had them; on their own they are no step (withSlotEffects takes that sound).
 * A drawer Drive or Overdrive from before the dc row takes it first, every switch as it was, when the slot's have it
 * (withDcRows, #1513); on its own it is no step either.
 * Null when no engine is a later revision and no keys revision fits, or the revision takes something out or rewires
 * what lies outside the engine. `bins`: the binaries the sound and the slot's patch were read back from
 * (patch-reader.ts), whose devices' structures count: the reader keeps a card whose definition this browser does not
 * have (an earlier revision) as rebuilt from its pages, so its structure worked out again is not the factory's.
 */
export function upgradeToSlot(sound: Patch, target: Patch, bins: { sound?: ArrayLike<number>; slot?: ArrayLike<number> } = {}): { patch: Patch; takes: string[] } | null {
  const dc = withDcRows(sound);
  if (dc && !withDcRows(target)) return upgradeToSlot(dc, target, bins);
  // (paired without those effects: the same ids, so the slot's patch keeps them)
  const slot = narrowTo(sound, target, true, bins.sound)?.patch ?? target;
  const mine = layout(sound).devs, theirs = layout(slot).devs;
  if (mine.length !== theirs.length) return null;
  const asmOf = (p: Patch, d: Device): AssemblyInst | undefined => (d.asm === undefined ? undefined : assemblyById(p, d.asm));
  const ours = deviceStructures(sound, mine, bins.sound), slots = deviceStructures(slot, theirs, bins.slot, slot === target ? theirs : layout(target).devs);
  if (!ours || !slots) return null;
  const typeOf = (p: Patch, id: number): string | undefined => p.modules.find((m) => m.id === id)?.type;
  const shown = (p: Patch, id: number): boolean => EDITOR_ONLY.has(typeOf(p, id) ?? '');
  const mods = new Map<number, number>(), asms = new Map<number, number>(), changed: [AssemblyInst, AssemblyInst][] = [];
  /** devices of a later version of their instrument whose modules do not pair (rows renamed, removed, rebuilt): the
   *  slot's kept whole, at the sound's card values translated (instrument.ts translate, Q4/Q5) */
  const translated: { a: AssemblyInst; b: AssemblyInst; values: number[]; says: string }[] = [];
  /** a device's assembly paired with the slot's: its modules (its nested ones too, an FX drawer's not) each with the
   *  slot's next of its type in patch order, the order the binary and gen-assemblies keep (a card the reader rebuilt holds
   *  them all, unnested); `later`: the slot's may hold more after them all, the modules the revision added. Scopes
   *  (EDITOR_ONLY) pair apart, when both have as many: the binary holds none, so a card read back has none, or has its
   *  definition's after the rest */
  const pairAsm = (a: AssemblyInst, b: AssemblyInst, later: boolean): boolean => {
    const ids = (p: Patch, x: AssemblyInst, scopes: boolean): number[] => {
      const at = new Map(p.modules.map((m, i) => [m.id, i]));
      return deviceModules(p, x).filter((id) => shown(p, id) === scopes).sort((u, v) => (at.get(u) ?? 0) - (at.get(v) ?? 0));
    };
    const sm = ids(sound, a, false), tm = ids(slot, b, false), ss = ids(sound, a, true), ts = ids(slot, b, true);
    if (ss.length === ts.length) ss.forEach((id, i) => mods.set(id, ts[i]));
    let last = -1;
    for (const id of sm) {
      const k = tm.findIndex((x, i) => i > last && typeOf(slot, x) === typeOf(sound, id));
      if (k < 0) return false;
      mods.set(id, tm[k]);
      last = k;
    }
    const paired = new Set(mods.values());
    if (later ? tm.slice(0, last + 1).some((x) => !paired.has(x)) : sm.length !== tm.length) return false;
    asms.set(a.id, b.id);
    const ac = descendants(sound, a, true), bc = descendants(slot, b, true);
    if (ac.length === bc.length) ac.forEach((c, i) => asms.set(c.id, bc[i].id));
    return true;
  };
  const left = theirs.map((_, k) => k);
  for (const d of mine) {
    const a = asmOf(sound, d), s = a && ours(d);
    const k = left.findIndex((i) => {
      const b = asmOf(slot, theirs[i]);
      if (!a || !b) return !a && !b && d.module !== undefined && typeOf(sound, d.module) === typeOf(slot, theirs[i].module ?? -1);
      const t = slots(theirs[i]);
      return s === t || laterVersion(s!, t);
    });
    if (k < 0) return null;
    const td = theirs[left[k]];
    left.splice(k, 1);
    const b = asmOf(slot, td);
    if (!a || !b) {
      if (d.module !== undefined && td.module !== undefined) mods.set(d.module, td.module);
      continue;
    }
    const later = slots(td) !== s, before = new Map(mods);
    if (pairAsm(a, b, later)) {
      if (later) changed.push([a, b]);
      continue;
    }
    // (a later recorded version of its instrument whose modules do not line up: the card rows carried by the version map,
    // else by name; never for a structure the instrument has no record of)
    const id = later && versionOf(identityOf(s!), slots(td)) ? identityOf(s!) : null;
    const t = id ? translate(currentValues(sound, a), s!, slots(td), id) : null;
    if (!id || !t) return null;
    mods.clear();
    before.forEach((v, k) => mods.set(k, v));
    asms.set(a.id, b.id);
    const tag = (v: string): string => versionOf(id, v)?.tag ?? v;
    const notes = [...(t.dropped.length ? [`not carried: ${t.dropped.map((r) => r.label).join(', ')}`] : []), ...(t.defaulted.length ? [`new, at their defaults: ${t.defaulted.map((r) => r.label).join(', ')}`] : [])];
    translated.push({ a, b, values: t.values, says: `${b.label || b.name} ${tag(s!)} → ${tag(slots(td))}${notes.length ? ` (${notes.join('; ')})` : ''}` });
  }
  // (the FX drawers by their owners; then every other module by its type, the revised engines' new ones aside. With no
  // engine revised, the keys path may still be: the cables say, below)
  for (const d of drawers(sound)) {
    const o = ownerOf(sound, d);
    const t = drawers(slot).find((x) => { const to = ownerOf(slot, x); return o === 'output' ? to === 'output' : to !== 'output' && asms.get(o.id) === to.id; });
    if (!t) return null;
    asms.set(d.id, t.id);
  }
  const added = new Set([...changed.map(([, b]) => b), ...translated.map((x) => x.b)].flatMap((b) => deviceModules(slot, b)));
  const kept = new Set(translated.flatMap((x) => deviceModules(sound, x.a)));
  const paired = new Set(mods.values());
  const rest = slot.modules.filter((m) => !paired.has(m.id) && !added.has(m.id));
  for (const m of sound.modules) {
    if (mods.has(m.id) || kept.has(m.id)) continue;
    const k = rest.findIndex((x) => x.type === m.type);
    if (k >= 0) {
      mods.set(m.id, rest[k].id);
      rest.splice(k, 1);
    } else if (!EDITOR_ONLY.has(m.type)) return null;   // (a module the slot has none of: the revision took it out)
  }
  if (rest.some((m) => !EDITOR_ONLY.has(m.type))) return null;
  // (the cables outside each revised engine the same, a Scope's aside: inside, the lineage vouches for the sound's wiring
  // as the factory's)
  const within = (p: Patch, list: AssemblyInst[]): ((c: Patch['cables'][number]) => boolean) => {
    const sets = list.map((a) => new Set(deviceModules(p, a)));
    return (c) => shown(p, c.from.module) || shown(p, c.to.module) || sets.some((x) => x.has(c.from.module) && x.has(c.to.module));
  };
  const inMine = within(sound, [...changed.map(([a]) => a), ...translated.map((x) => x.a)]), inTheirs = within(slot, [...changed.map(([, b]) => b), ...translated.map((x) => x.b)]);
  // (a cable into or out of a translated device keys by that device and the port)
  const edge = (p: Patch, side: 'a' | 'b'): Map<number, string> => new Map(translated.flatMap((x) => deviceModules(p, x[side]).map((id): [number, string] => [id, `a${x.b.id}`])));
  const edgeMine = edge(sound, 'a'), edgeTheirs = edge(slot, 'b');
  const key = (c: Patch['cables'][number], f: (id: number) => number | string | undefined): string => `${f(c.from.module)}.${c.from.port}>${f(c.to.module)}.${c.to.port}${c.side ?? ''}×${c.gain ?? 1}+${c.offset ?? 0}`;
  const outMine = sound.cables.filter((c) => !inMine(c)).map((c) => key(c, (id) => edgeMine.get(id) ?? mods.get(id))).sort();
  const outTheirs = slot.cables.filter((c) => !inTheirs(c)).map((c) => key(c, (id) => edgeTheirs.get(id) ?? id)).sort();
  let rekeyed: string | null = null;
  if (JSON.stringify(outMine) !== JSON.stringify(outTheirs)) {
    // (only the keys path rewired, as the factory did: the rest the same)
    const rest = (p: Patch, inside: (c: Patch['cables'][number]) => boolean, f: (id: number) => number | undefined): string =>
      JSON.stringify(p.cables.filter((c) => !inside(c) && !chainCable(p, c)).map((c) => key(c, f)).sort());
    if (rest(sound, inMine, (id) => mods.get(id)) !== rest(slot, inTheirs, (id) => id)) return null;
    const was = JSON.stringify(keyChain(sound)), now = JSON.stringify(keyChain(slot)), pairedT = new Set(asms.values());
    for (const r of KEY_ORDER_REVISIONS) {
      const engine = slot.assemblies?.find((a) => pairedT.has(a.id) && r.engines.includes(a.name));
      if (engine && was === JSON.stringify(r.was) && now === JSON.stringify(r.now)) rekeyed = `${engine.label || engine.name}'s ${r.says}`;
    }
    if (!rekeyed) return null;
  }
  // (a setting no card row holds that the factory revised, VALUE_REVISIONS: the sound has the earlier value, the slot the
  // new one; Q16 in a binary read back, so near is enough)
  const near = (a: number | undefined, b: number): boolean => a !== undefined && Math.abs(a - b) < 1e-4;
  const revalued: { id: number; param: string; now: number; says: string }[] = [];
  const pairedAsms = new Set(asms.values());
  for (const r of VALUE_REVISIONS) {
    const engine = slot.assemblies?.find((a) => pairedAsms.has(a.id) && a.name === r.engine);
    if (!engine) continue;
    const inside = new Set(deviceModules(slot, engine));
    for (const [sid, tid] of mods) {
      const s = sound.modules.find((m) => m.id === sid), t = slot.modules.find((m) => m.id === tid);
      if (s?.type === r.type && t && inside.has(tid) && near(s.params[r.param], r.was) && near(t.params[r.param], r.now))
        revalued.push({ id: tid, param: r.param, now: t.params[r.param], says: `${engine.label || engine.name}'s ${r.says}` });
    }
  }
  if (!changed.length && !translated.length && !rekeyed && !revalued.length) return null;
  // (the slot's patch with the sound's settings on the modules it had, in the slot's places; its effects as made too)
  const out = structuredClone(target);
  const ref = (key: string): string => {
    const m = /^([am])(\d+)$/.exec(key);
    const to = m && (m[1] === 'a' ? asms : mods).get(Number(m[2]));
    return to === undefined || !m ? key : `${m[1]}${to}`;
  };
  for (const m of sound.modules) {
    const id = mods.get(m.id), i = out.modules.findIndex((x) => x.id === id);
    if (id === undefined) continue;   // (a Scope the slot's card read back has none of)
    const copy = { ...structuredClone(m), id, x: out.modules[i].x, y: out.modules[i].y };
    if (copy.panel?.targets) {
      copy.panel.targets = Object.fromEntries(Object.entries(copy.panel.targets).map(([b, t]) =>
        [b, 'asm' in t ? { asm: asms.get(t.asm) ?? t.asm } : { module: mods.get(t.module) ?? t.module }]));
    }
    if (copy.panel?.pages) copy.panel.pages = Object.fromEntries(Object.entries(copy.panel.pages).map(([b, list]) => [b, list.map((e) => ({ ...e, device: ref(e.device) }))]));
    out.modules[i] = copy;
  }
  const revised = new Set([...changed.map(([, b]) => b.id), ...translated.map((x) => x.b.id)]);
  const whole = new Set(translated.map((x) => x.b.id));
  for (const [from, to] of asms) {
    const a = assemblyById(sound, from)!, b = assemblyById(out, to)!;
    if (a.bypass) b.bypass = true;
    else delete b.bypass;
    // (a preset name of a revised engine names a preset of its earlier structure: dropped; the fit names one if true)
    if (a.preset && !revised.has(to)) b.preset = a.preset;
    else delete b.preset;
    // (a translated device keeps the slot's version whole, its own kept modules with it)
    if (whole.has(to)) continue;
    if (a.kept) b.kept = a.kept.map((id) => mods.get(id) ?? id);
    else delete b.kept;
  }
  // (a translated device: its card rows at the translated values)
  for (const x of translated) {
    const b = assemblyById(out, x.b.id)!;
    rowOrder(out, b).forEach((r, i) => {
      const m = out.modules.find((q) => q.id === r.module);
      if (m && i < x.values.length) m.params[r.param] = x.values[i];
    });
  }
  if (sound.midiLearn?.length) out.midiLearn = sound.midiLearn.map((x) => ({ ...x, module: mods.get(x.module) ?? x.module }));
  else delete out.midiLearn;
  for (const v of revalued) out.modules.find((m) => m.id === v.id)!.params[v.param] = v.now;
  out.name = sound.name;
  const takes = changed.map(([, b]) => {
    const fresh = b.params.filter((r) => !paired.has(r.module) && added.has(r.module) && !EDITOR_ONLY.has(typeOf(slot, r.module) ?? '')).map((r) => r.label || r.param);
    const label = b.label || b.name;
    // (a row label that repeats, one per channel, named once)
    return fresh.length ? `${label}'s new ${[...new Set(fresh)].join(', ')} row${fresh.length > 1 ? 's' : ''}` : `${label}'s revision`;
  });
  return { patch: out, takes: [...takes, ...translated.map((x) => x.says), ...(rekeyed ? [rekeyed] : []), ...new Set(revalued.map((v) => v.says))] };
}

/** binary patch `b`'s SC OUT, a factory kit's since D-1241 (factory-bank.ts withSlotScOut): its device and module, as
 *  the rack lists an effect's */
const scOutDevices = (b: BinPatch): { device: number; targets: number[] }[] =>
  b.devices.flatMap((d, i) => (d.kind !== 1 && d.name === 'SC OUT' && b.modules[d.module]?.type === 'nout' ? [{ device: i, targets: [d.module] }] : []));

/** binary patch `b` without what the factory added after `a` (D-1241): the effects it added to an FX drawer
 *  (factoryDrawerBefore: DUCK) — a drawer of `b` that is its instrument's factory drawer today, `a`'s drawer of that
 *  instrument (or of an earlier factory revision of it, laterInLineage) holding the effects it held before — and a kit's
 *  SC OUT `a` has none of. Its modules, devices and cables, the cables' module indices as without them, and each source
 *  cabled into such a module cabled on to where its output went, one side to its side (DUCK is one Compressor, so `a`
 *  cables those sources there) */
function withoutFactoryAdded(a: BinPatch, b: BinPatch): Pick<BinPatch, 'modules' | 'extras' | 'cables'> {
  const hex = (s: number): string => (s >>> 0).toString(16).padStart(8, '0');
  const fxOf = (x: BinPatch, d: { first: number; count: number }): string[] => x.rack!.effects.slice(d.first, d.first + d.count).map((e) => hex(x.extras[e.device]?.structure ?? 0));
  const dropped = scOutDevices(a).length ? [] : scOutDevices(b);
  for (const d of b.rack?.drawers ?? []) {
    const owner = hex(b.extras[d.owner]?.structure ?? 0), fx = fxOf(b, d), before = factoryDrawerBefore(owner, fx);
    if (before === null) continue;
    const was = a.rack?.drawers.find((x) => { const o = hex(a.extras[x.owner]?.structure ?? 0); return o === owner || laterVersion(o, owner); });
    if (was && JSON.stringify(fxOf(a, was)) === JSON.stringify(fx.slice(0, before))) dropped.push(...b.rack!.effects.slice(d.first + before, d.first + d.count));
  }
  if (!dropped.length) return b;
  const devices = new Set(dropped.map((e) => e.device));
  const gone = new Set(dropped.flatMap((e) => [...e.targets, ...(b.extras[e.device]?.members ?? [])]));
  const at = new Map<number, number>();
  b.modules.forEach((_, i) => { if (!gone.has(i)) at.set(i, at.size); });
  const through = b.cables.filter((o) => gone.has(o.from) && !gone.has(o.to)).flatMap((o) => b.cables
    .filter((i) => i.to === o.from && !gone.has(i.from) && (!i.side || !o.side || i.side === o.side))
    .map(({ side: _, ...i }) => ({ ...i, to: o.to, toPort: o.toPort })));
  return {
    modules: b.modules.filter((_, i) => !gone.has(i)),
    extras: b.extras.filter((_, i) => !devices.has(i)),
    cables: [...b.cables.filter((c) => !gone.has(c.from) && !gone.has(c.to)), ...through].map((c) => ({ ...c, from: at.get(c.from)!, to: at.get(c.to)! })),
  };
}

/** the patch of binary `bin` has an engine of which binary `slot`'s patch holds a later factory revision, each of its
 *  other devices' structures being one the slot has too; or both hold the same devices and modules and differ only in
 *  cables among KEY_CHAIN's modules (a factory revision of the keys path, KEY_ORDER_REVISIONS) or in what the factory
 *  added to the slot's patch since (withoutFactoryAdded): worth reading both back to bring the one up to the other
 *  (bringToSlot). A drawer Drive or Overdrive from before the dc row is no earlier engine: it counts as the slot's with
 *  the row (bringToSlot gives it, withDcRows, #1513) */
export function binLineage(bin: ArrayLike<number>, slot: ArrayLike<number>): boolean {
  const read = parseBinary(bin), full = parseBinary(slot);
  if (!read || !full) return false;
  const hex = (s: number): string => (s >>> 0).toString(16).padStart(8, '0');
  const theirs = full.extras.map((e) => hex(e.structure));
  const dc = new Map<number, number>();
  let later = false;
  for (const e of read.extras) {
    const s = hex(e.structure);
    if (!e.structure || theirs.includes(s)) continue;
    if (!theirs.some((t) => laterVersion(s, t))) return false;
    const row = full.extras.find((x) => dcRowAdded(s, hex(x.structure)));
    if (row) dc.set(e.structure, row.structure);
    else later = true;
  }
  if (later) return true;
  const a: BinPatch = dc.size ? { ...read, extras: read.extras.map((e) => ({ ...e, structure: dc.get(e.structure) ?? e.structure })) } : read;
  const b = withoutFactoryAdded(a, full);
  // (devices in any order: the order is where the cards sit, D-1458, and a rewiring moves them)
  const types = (x: Pick<BinPatch, 'modules' | 'extras'>): string => JSON.stringify([x.modules.map((m) => m.type), x.extras.map((e) => e.structure).sort()]);
  if (types(a) !== types(b)) return false;
  const rest = (x: Pick<BinPatch, 'modules' | 'cables'>, chain: boolean): string =>
    JSON.stringify(x.cables.filter((c) => (KEY_CHAIN.has(x.modules[c.from]?.type) && KEY_CHAIN.has(x.modules[c.to]?.type)) === chain).map((c) => JSON.stringify(c)).sort());
  return rest(a, false) === rest(b, false) && (rest(a, true) !== rest(b, true) || b !== full);
}

/** the top-level cards' structures of `p`, its FX drawers and their effects aside, in no order: the instruments a factory
 *  patch adds devices around (aroundEngines) */
export const cardsKey = (p: Patch): string =>
  (p.assemblies ?? []).filter((a) => !a.drawer && !a.chain && !parentOf(p, a.id)).map((a) => structureOf(p, a)).sort().join(' ');

/** a patch binary's cards as cardsKey has them: the structures of its devices that are assemblies, its FX rack's effects
 *  aside, in no order. Null when this editor does not read the binary */
export function binCards(bin: ArrayLike<number>): string | null {
  const b = parseBinary(bin);
  if (!b) return null;
  const fx = new Set((b.rack?.effects ?? []).map((e) => e.device));
  return JSON.stringify(b.extras.filter((e, i) => !fx.has(i) && e.structure).map((e) => e.structure).sort((x, y) => x - y));
}

/** the module types a factory patch adds around its instrument besides an FX drawer (factory-bank.ts buildFactoryBank):
 *  a Harmonizer, then a track, each in the keys path */
const AROUND_TYPES = ['harm', 'steps'] as const;

/** module `id` of `p` taken out of the keys path it sits in: its one keys input's source cabled to where its keys went,
 *  and every panel button aimed at it unassigned (factory-bank.ts removeHarmony). False when it has other cables or
 *  sits in a card */
function outOfKeys(p: Patch, id: number): boolean {
  const ins = p.cables.filter((c) => c.to.module === id), outs = p.cables.filter((c) => c.from.module === id);
  if (ins.length !== 1 || ins[0].to.port !== 'keys' || outs.some((c) => c.from.port !== 'keys' || c.to.port !== 'keys')) return false;
  if ((p.assemblies ?? []).some((a) => a.modules.includes(id))) return false;
  for (const m of p.modules) {
    const panel = m.panel;
    for (const [b, t] of Object.entries(panel?.targets ?? {})) {
      if (!('module' in t) || t.module !== id) continue;
      panel!.toggle = panel!.toggle?.filter((k) => k !== b);
      panel!.on = panel!.on?.filter((k) => k !== b);
      delete panel!.targets![b];
      delete panel!.labels?.[b];
      delete panel!.pages?.[b];
      panel!.kinds = { ...panel!.kinds, [b]: 'nothing' };
    }
  }
  removeModule(p, id);
  return outs.every((o) => connect(p, DEFS, ins[0].from, o.to));
}

/** `p` with each Output's r cables left out when they are its l cables: an Output whose r is not cabled plays its l on
 *  both sides (engine.ts, engine.c), so the two play alike. A drawer taken out (narrowTo) leaves only the l cable */
function monoOutputs(p: Patch): Patch {
  const key = (c: Patch['cables'][number]): string => `${c.from.module}.${c.from.port}${c.side ?? ''}×${c.gain ?? 1}+${c.offset ?? 0}`;
  const drop = new Set<Patch['cables'][number]>();
  for (const o of p.modules.filter((m) => m.type === 'output')) {
    const into = (port: string): Patch['cables'] => p.cables.filter((c) => c.to.module === o.id && c.to.port === port);
    const l = into('l').map(key).sort(), r = into('r');
    if (r.length && JSON.stringify(l) === JSON.stringify(r.map(key).sort())) r.forEach((c) => drop.add(c));
  }
  return drop.size ? { ...p, cables: p.cables.filter((c) => !drop.has(c)) } : p;
}

/** what panel button `b` of `p`'s Main does, as one string, or null when it does nothing (a Gate or Nothing with no
 *  cable from it, no target, no pages, not switching): its kind, press, state, target, pages and where its cables go
 *  (its label only shows) */
function buttonDoes(p: Patch, b: string): string | null {
  const main = p.modules.find((m) => m.type === 'fm1'), panel = main?.panel;
  const to = p.cables.filter((c) => c.from.module === main?.id && c.from.port === b).map((c) => `${c.to.module}.${c.to.port}${c.side ?? ''}×${c.gain ?? 1}+${c.offset ?? 0}`).sort();
  const kind = kindOf(panel, b);
  if ((kind === 'gate' || kind === 'nothing') && !to.length && !panel?.targets?.[b] && !panel?.pages?.[b]?.length && !panel?.toggle?.includes(b)) return null;
  return JSON.stringify(canonical([kind, !!panel?.toggle?.includes(b), !!panel?.on?.includes(b), panel?.targets?.[b] ?? null, panel?.pages?.[b] ?? [], to]));
}

/** what aroundEngines gives: `slot`'s patch as the sound, the effects it switches off that the sound lacks (DUCK as made
 *  aside), the devices the slot adds around its engine as the sound plays them ("Harmonizer off", "track PATTERN empty"),
 *  and what the slot plays otherwise than the sound outside every card ("Canvas › Env L/R curve 0.00 → 1.00", a button
 *  the slot has elsewhere: "SWITCH on EDIT (was FX)") */
export interface AroundFit { patch: Patch; off: string[]; around: string[]; differs: string[] }

/**
 * `sound` as `slot`'s patch when the slot holds the sound's instruments (cardsKey) with the devices a factory patch added
 * around them since (owner 2026-12-02, #1563: "the goal is to create new patches as rarely as possible"; Community's
 * "Monolith D v1.13" is today's Monolith D engine in its patch from before the FX drawer): an FX drawer the sound has
 * none of or fewer effects in (narrowTo), a Harmonizer and a track in the keys path (AROUND_TYPES, the ones past the
 * sound's of their type: the factory appends them). The slot with the sound's card values, tempo and patterns (asSlot),
 * each effect the sound lacks switched off (as withSlotEffects), each Harmonizer it adds off and each track it adds empty:
 * a switched-off effect passes its input through, a Harmonizer off passes its keys, an empty track its keys. Proven, not
 * assumed: the slot with those taken out (a Harmonizer's or a track's keys cabled past it, a button aimed at it
 * unassigned) and the sound's values must encode to the sound's bytes, with the sound's modules (each the same id, its
 * settings outside its cards) and cards (their pages' captions: Canvas's short ones), the cables' order aside
 * (cablesInOrder), an Output's r cabled as its l counted as uncabled (monoOutputs), and a button the slot has elsewhere
 * (the factory moved Sallen 20's SWITCH from FX to EDIT) counted where the sound has it. What the slot then plays
 * otherwise than the sound (a setting outside every card, a moved button) is `differs`, which the line says. Null
 * otherwise, or when the slot adds nothing.
 */
export function aroundEngines(sound: Patch, slot: Patch, encode: (p: Patch) => Uint8Array): AroundFit | null {
  const cards = cardsKey(sound);
  if (!cards || cards !== cardsKey(slot)) return null;
  const narrow = narrowTo(sound, slot);
  const stripped = structuredClone(narrow?.patch ?? slot);
  const added: Patch['modules'] = [];
  for (const type of AROUND_TYPES) {
    const n = sound.modules.filter((m) => m.type === type).length, theirs = stripped.modules.filter((m) => m.type === type);
    if (theirs.length < n) return null;
    added.push(...theirs.slice(n));
  }
  if (!added.length && !narrow) return null;
  for (const m of added) if (!outOfKeys(stripped, m.id)) return null;
  const as = asSlot(stripped, sound);
  if (!as || as.modules.length !== sound.modules.length || as.modules.some((m, i) => m.id !== sound.modules[i].id || m.type !== sound.modules[i].type)) return null;
  // (the panel's buttons by what each does: one the slot has elsewhere is counted where the sound has it)
  const main = sound.modules.find((m) => m.type === 'fm1');
  const moved = new Map<string, string>(), differs: string[] = [];
  if (main) {
    const theirs = new Map(PANEL_BUTTONS.flatMap((b) => { const d = buttonDoes(sound, b); return d ? [[d, b] as const] : []; }));
    for (const b of PANEL_BUTTONS) {
      const d = buttonDoes(as, b), at = d && theirs.get(d);
      if (!at || at === b) continue;
      moved.set(b, at);
      const label = main.panel?.labels?.[at] || as.modules.find((m) => m.type === 'fm1')?.panel?.labels?.[b];
      differs.push(`${label || `the ${at.toUpperCase()} button`} on ${b.toUpperCase()} (was ${at.toUpperCase()})`);
    }
  }
  const cmp = structuredClone(as);
  cmp.modules = sound.modules.map((m) => structuredClone(m));
  if (sound.assemblies) cmp.assemblies = structuredClone(sound.assemblies);
  for (const c of cmp.cables) if (main && c.from.module === main.id && moved.has(c.from.port)) c.from = { ...c.from, port: moved.get(c.from.port)! };
  try {
    if (!sameBytes(encode(cablesInOrder(monoOutputs(cmp))), encode(cablesInOrder(monoOutputs(sound))))) return null;
  } catch {
    return null;
  }
  // (the settings outside every card the slot plays otherwise: its own, the sound's panel aside, said above)
  const unpaneled = structuredClone(as);
  const own = unpaneled.modules.find((m) => m.type === 'fm1');
  if (own && main) {
    if (main.panel) own.panel = structuredClone(main.panel);
    else delete own.panel;
  }
  differs.unshift(...settingChanges(sound, unpaneled).map((c) => c.change));
  // (the slot's modules with the values, switches, places and preset names they have there: the same ids; its Main's
  // panel as the slot has it)
  const out = structuredClone(slot);
  out.modules = out.modules.map((m) => {
    const f = as.modules.find((x) => x.id === m.id);
    if (!f) return m;
    const copy = structuredClone(f);
    if (m.type === 'fm1') {
      if (m.panel) copy.panel = structuredClone(m.panel);
      else delete copy.panel;
    }
    return copy;
  });
  for (const a of out.assemblies ?? []) {
    const f = assemblyById(as, a.id);
    if (!f) continue;
    for (const k of ['x', 'y', 'open', 'preset', 'bypass', 'kept'] as const) {
      if (f[k] === undefined) delete a[k];
      else Object.assign(a, { [k]: structuredClone(f[k]) });
    }
  }
  const off = narrow?.off ?? [];
  for (const e of off) {
    const a = assemblyById(out, e.id);
    if (a) setEffectEnabled(out, a, false);
  }
  const around: string[] = [];
  for (const { id } of added) {
    const m = out.modules.find((x) => x.id === id)!;
    if (m.type === 'harm') {
      m.bypass = true;
      around.push(`${m.name || 'Harmonizer'} off`);
    } else {
      for (const k of TRACK_FIELDS) delete m[k];
      around.push(`${m.name ? `track ${m.name}` : 'a track'} empty`);
    }
  }
  return { patch: out, off: off.filter((e) => !e.asMade).map((e) => e.name), around, differs };
}

/** `sound` taken as a slot's patch (bringToSlot): what it gets, said by `off` (withSlotEffects' `off`, when it names
 *  any), `takes` (upgradeToSlot), `around` and `differs` (aroundEngines) */
export interface Brought { patch: Patch; off?: string[]; takes?: string[]; around?: string[]; differs?: string[] }

/** `sound` taken as `slot`'s patch, when it is not of its structure: with the slot's effects it lacks switched off
 *  (withSlotEffects), or brought up to a later factory revision (upgradeToSlot), or both: brought up to the slot narrowed
 *  to its effects (narrowTo), then taken with the others off; or the slot holding its instruments with devices the
 *  factory added around them (aroundEngines, #1563). A kit from before its SC OUT takes the slot's first, off as made and
 *  unnamed, as DUCK (withSlotScOut, D-1241); a sound whose drawer Drives or Overdrives are from before the dc row takes
 *  it first, every switch as it was, when the slot's have it (fx-drawer.ts withDcRows, #1513). Null when none fits */
export function bringToSlot(sound: Patch, slot: Patch, encode: (p: Patch) => Uint8Array, bins: { sound?: ArrayLike<number>; slot?: ArrayLike<number> } = {}): Brought | null {
  const sc = withSlotScOut(sound, slot);
  // (its devices no longer the binary's it was read back from)
  if (sc) return patchStructure(sc) === patchStructure(slot) ? { patch: sc } : bringToSlot(sc, slot, encode, { slot: bins.slot });
  const dc = withDcRows(sound);
  // (its devices still the binary's it was read back from, a Drive's row aside: deviceStructures)
  if (dc && !withDcRows(slot)) return patchStructure(dc) === patchStructure(slot) ? { patch: dc } : bringToSlot(dc, slot, encode, bins);
  const w = withSlotEffects(sound, slot, encode);
  if (w) return { patch: w.patch, ...(w.off.length ? { off: w.off } : {}) };
  const up = upgradeToSlot(sound, slot, bins);
  if (up) return { patch: up.patch, takes: up.takes };
  const narrow = narrowTo(sound, slot, false, bins.sound), both = narrow && upgradeToSlot(sound, narrow.patch, { sound: bins.sound });
  const off = both && withSlotEffects(both.patch, slot, encode);
  if (off) return { patch: off.patch, ...(off.off.length ? { off: off.off } : {}), takes: both.takes };
  const a = aroundEngines(sound, slot, encode);
  return a ? { patch: a.patch, ...(a.off.length ? { off: a.off } : {}), around: a.around, ...(a.differs.length ? { differs: a.differs } : {}) } : null;
}

/** two patch binaries hold the same modules and cables (bin-parse.ts): what no device preset changes */
export function sameWiring(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  const x = parseBinary(a), y = parseBinary(b);
  return !!x && !!y && JSON.stringify([x.modules.map((m) => m.type), x.cables]) === JSON.stringify([y.modules.map((m) => m.type), y.cables]);
}

/** a patch binary's structure as no device preset, tempo, pattern or card place changes it, compared across slots (owner
 *  2026-11-27, D-1227: a sound is recognised by its structure, not its name): its module types, its cables, its devices'
 *  structure fingerprints and its FX drawers (each by its instrument's fingerprint), in no order, as a Tidy may change the
 *  device order (D-1458). Null when this editor does not read the binary */
export function binStructure(bin: ArrayLike<number>): string | null {
  const b = parseBinary(bin);
  if (!b) return null;
  return JSON.stringify([b.modules.map((m) => m.type), b.cables, b.extras.map((e) => e.structure).sort((x, y) => x - y),
    (b.rack?.drawers ?? []).map((d) => [b.extras[d.owner]?.structure ?? -1, d.count]).sort((x, y) => x[0] - y[0] || x[1] - y[1])]);
}

/** a patch binary's structure as binStructure has it with its FX rack's effects and a factory kit's SC OUT (D-1241) left
 *  out: its devices' structure fingerprints and the types of the modules outside every effect, in no order. Two slots of
 *  one patch whose FX drawers hold other effects (one added or taken out, or another order) have one, and no preset makes
 *  one the other: an FXD1 preset sets the effects a drawer holds, never which (D-1215). A kit with SC OUT or from before
 *  it has one too (bringToSlot takes the one as the other). Null when this editor does not read the binary */
export function binCore(bin: ArrayLike<number>): string | null {
  const b = parseBinary(bin);
  if (!b) return null;
  const effects = [...(b.rack?.effects ?? []), ...scOutDevices(b)];
  const fx = new Set(effects.map((e) => e.device));
  const inFx = new Set(effects.flatMap((e) => [...e.targets, ...(b.extras[e.device]?.members ?? [])]));
  return JSON.stringify([b.extras.filter((_, i) => !fx.has(i)).map((e) => e.structure).sort((x, y) => x - y),
    b.modules.flatMap((m, i) => (inFx.has(i) ? [] : [m.type])).sort()]);
}

/** why the patch of binary `bin` is not that of `base` (slot `label`'s), one of the same binCore: what each FX drawer
 *  holds in both (owner 2026-11-28: a palette entry Consolidate leaves says why), else that their cables differ */
export function drawerDifference(bin: ArrayLike<number>, base: ArrayLike<number>, label: string): string {
  const fxOf = (b: BinPatch): Map<number, string> => new Map((b.rack?.drawers ?? []).map((d): [number, string] =>
    [b.extras[d.owner]?.structure ?? -1, b.rack!.effects.slice(d.first, d.first + d.count).map((e) => b.devices[e.device]?.name || 'an effect').join(', ') || 'no effects']));
  const x = parseBinary(bin), y = parseBinary(base);
  const mine = x ? fxOf(x) : new Map<number, string>(), theirs = y ? fxOf(y) : new Map<number, string>();
  const parts = [...new Set([...mine.keys(), ...theirs.keys()])].filter((k) => mine.get(k) !== theirs.get(k)).map((k) => {
    const a = mine.get(k), b = theirs.get(k);
    return `${a === undefined ? 'it has no FX drawer' : `its FX drawer holds ${a}`} and ${label}${b === undefined ? ' has none' : `'s holds ${b}`}`;
  });
  return parts.length ? `${parts.join('; ')}: a preset cannot add or move an effect` : `it has other cables than ${label}`;
}

/** the notes of `p` as a palette entry would change them: its tracks' patterns and the song it plays and keeps (the
 *  selected pattern aside: the entry selects the sound's; pattern origins and store links aside: bookkeeping) */
const patternsOf = (p: Patch): string => JSON.stringify(p.modules.map((m) =>
  m.type === 'fm1' ? [m.seq?.song ?? 0, m.seq?.songs ?? []]
    : m.type === 'steps' ? [m.notes ?? [], m.patterns ?? [], m.locks ?? [], TRACK_PARAMS.map((k) => m.params[k])] : 0));

/** what a palette entry plays from its slot `slot` instead of `sound`'s own: "tempo", "patterns", "tempo and patterns",
 *  or '' (the same) */
export function slotPlays(sound: Patch, slot: Patch): string {
  const [tempo, was] = [sound, slot].map((p) => p.modules.find((m) => m.type === 'fm1')?.params.tempo ?? 120);
  const t = tempo !== was, n = patternsOf(sound) !== patternsOf(slot);
  return t && n ? 'tempo and patterns' : t ? 'tempo' : n ? 'patterns' : '';
}

/** a device preset a sound reached with presets names, for the device of assembly `asm`: one this browser has (`browser`,
 *  a user preset; `factory`), one only the FM-1 has (`fm1`), one only a saved sound brought (`sound`: sent, and it joins
 *  this browser's presets as a made one does), or one it makes (`new`) */
export interface PresetPick { preset: Preset; from: 'browser' | 'factory' | 'fm1' | 'sound' | 'new'; asm: number }

/** a sound reached from a slot's patch with device presets: the sound as the FM-1 plays it then (each device under the
 *  preset name the entry gives it), the presets named, and what the entry plays from the slot instead (slotPlays) */
export interface PresetFit { named: Patch; picks: PresetPick[]; plays: string }

/** why Add to palette stores a patch: no slot's patch has the sound's modules, cables and drawers */
export const NO_SAME_STRUCTURE = 'no patch with its modules and cables is on the FM-1';

/** `sound` and `held` are one patch as device presets see it: its name, as the FM-1 keeps names, and its structure */
export const samePatch = (sound: Patch, held: Patch): boolean =>
  deviceName(sound.name.trim()) === deviceName(held.name.trim()) && patchStructure(sound) === patchStructure(held);

/** values agree as the editor keeps them */
const sameValues = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-9);
/** a value as the FM-1 keeps it (Q16) */
export const q16 = (v: number): number => Math.round(v * 65536);

/** a value as JSON writes it with each object's keys in one order, so two of the same content compare alike */
const canonical = (v: unknown): unknown => (Array.isArray(v) ? v.map(canonical)
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)).map(([k, x]) => [k, canonical(x)])) : v);

/** the button settings of a panel (MainPanel), each button's together */
const buttonsOf = (p: Patch['modules'][number]['panel'] = {}): Map<string, string> => {
  const keys = new Set([...(p.toggle ?? []), ...(p.on ?? []), ...[p.labels, p.kinds, p.targets, p.pages].flatMap((r) => Object.keys(r ?? {}))]);
  return new Map([...keys].map((b) => [b, JSON.stringify(canonical([p.toggle?.includes(b), p.on?.includes(b), p.labels?.[b], p.kinds?.[b], p.targets?.[b], p.pages?.[b]]))]));
};

/** one setting that differs between two patches of one structure: its name as a reason gives it (`the FX button`; a
 *  parameter's is its module's, `param` then naming it) and the change from the first patch's value to the second's */
interface SettingChange { name: string; change: string; param?: string }

/** a value as a change shows it */
const shown = (v: number | undefined): string => (v === undefined ? 'none' : Math.abs(v) >= 100 ? String(Math.round(v)) : v.toFixed(2));
/** a button's kind as the editor's button card says it (Nothing is "unassigned") */
const kindName = (k: ButtonKind): string => (k === 'nothing' ? 'unassigned' : KIND_LABEL[k].toLowerCase());

/** the settings that differ between two patches of one structure (patchStructure), module by module: a switch, each
 *  parameter (Q16, as the FM-1 keeps values), each panel button's kind, label, press, target, pages and state, any other
 *  setting of a module (its numbers in Q16 too: a patch read back holds an envelope's curve so); with no module's, an
 *  assembly's card rows and MIDI learn */
function settingChanges(a: Patch, b: Patch): SettingChange[] {
  const same = (x: unknown, y: unknown): boolean => JSON.stringify(canonical(x)) === JSON.stringify(canonical(y));
  const named = (m: Patch['modules'][number]): string => m.name || DEFS[m.type]?.label || m.type;
  const target = (p: Patch, t: { module: number } | { asm: number } | undefined): string => {
    if (!t) return 'none';
    if ('asm' in t) return assemblyById(p, t.asm)?.label ?? 'an assembly';
    const m = p.modules.find((x) => x.id === t.module);
    return m ? named(m) : 'a module';
  };
  const out: SettingChange[] = [];
  for (const m of a.modules) {
    const o = b.modules.find((x) => x.id === m.id);
    if (!o) continue;
    const asm = (a.assemblies ?? []).find((x) => x.modules.includes(m.id));
    const name = asm ? `${asm.label || asm.name} › ${named(m)}` : named(m);
    const state = (x: Patch['modules'][number]): string => (x.bypass ? 'off' : 'on');
    if (!!m.bypass !== !!o.bypass) out.push({ name: `${name} switched ${state(m)}`, change: `${name} ${state(m)} → ${state(o)}` });
    for (const k of new Set([...Object.keys(m.params), ...Object.keys(o.params)])) {
      // (a parameter a patch leaves out has its default, as validatePatch gives it: one appended after the patch was made)
      const d = DEFS[m.type]?.params.find((pd) => pd.name === k)?.default;
      const was = m.params[k] ?? d, now = o.params[k] ?? d;
      if (was === undefined || now === undefined || q16(was) !== q16(now)) out.push({ name, param: k, change: `${name} ${k} ${shown(was)} → ${shown(now)}` });
    }
    const x = m.panel ?? {}, y = o.panel ?? {};
    const mine = buttonsOf(x), theirs = buttonsOf(y);
    for (const key of new Set([...mine.keys(), ...theirs.keys()])) {
      if (mine.get(key) === theirs.get(key)) continue;
      const B = key.toUpperCase(), parts: string[] = [];
      const kx = x.kinds?.[key] ?? 'gate', ky = y.kinds?.[key] ?? 'gate';
      if (kx !== ky) parts.push(`${kindName(kx)} → ${kindName(ky)}`);
      if ((x.labels?.[key] ?? '') !== (y.labels?.[key] ?? '')) parts.push(`label "${x.labels?.[key] ?? ''}" → "${y.labels?.[key] ?? ''}"`);
      const press = (p: typeof x): string => (p.toggle?.includes(key) ? 'switches' : 'holds');
      if (press(x) !== press(y)) parts.push(`press ${press(x)} → ${press(y)}`);
      if (!same(x.targets?.[key], y.targets?.[key])) parts.push(`target ${target(a, x.targets?.[key])} → ${target(b, y.targets?.[key])}`);
      if (!same(x.pages?.[key] ?? [], y.pages?.[key] ?? [])) parts.push(`pages ${(x.pages?.[key] ?? []).length} → ${(y.pages?.[key] ?? []).length}`);
      const lit = (p: typeof x): string => (p.on?.includes(key) ? 'on' : 'off');
      if (lit(x) !== lit(y)) parts.push(`${lit(x)} → ${lit(y)}`);
      for (const part of parts) out.push({ name: `the ${B} button`, change: `${B} button ${part}` });
    }
    // (every number as the FM-1 keeps it)
    const kept = (v: unknown): unknown => (typeof v === 'number' ? q16(v) : Array.isArray(v) ? v.map(kept)
      : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, kept(x)])) : v);
    const rest = (v: Patch['modules'][number]): unknown => kept({ ...v, x: 0, y: 0, params: 0, bypass: 0, panel: 0 });
    if (!same(rest(m), rest(o))) out.push({ name, change: `${name}'s other settings` });
  }
  {   // the cables' gains and offsets (#1475): no preset holds them
    const end = (p: Patch, e: { module: number; port: string }): string => {
      const m = p.modules.find((x) => x.id === e.module);
      return `${m ? named(m) : 'a module'} ${e.port}`;
    };
    const ends = (c: Patch['cables'][number]): string => `${c.from.module}.${c.from.port}>${c.to.module}.${c.to.port}`;
    const theirs = new Map(b.cables.map((c) => [ends(c), c]));
    for (const c of a.cables) {
      const d = theirs.get(ends(c));
      if (d && (q16(c.gain ?? 1) !== q16(d.gain ?? 1) || q16(c.offset ?? 0) !== q16(d.offset ?? 0)))
        out.push({ name: 'cable gains', change: `cable ${end(a, c.from)} → ${end(a, c.to)} ${cableScaleText(c) || '×1'} → ${cableScaleText(d) || '×1'}` });
    }
  }
  if (!out.length) {
    for (const x of a.assemblies ?? []) {
      const y = assemblyById(b, x.id);
      if (y && !same(x.params, y.params)) out.push({ name: `${x.label || x.name}'s card`, change: `${x.label || x.name}'s card rows` });
    }
    if (!same(a.midiLearn ?? [], b.midiLearn ?? [])) out.push({ name: 'MIDI learn', change: 'MIDI learn' });
  }
  return out;
}

/**
 * The settings that differ between two patches of one structure (patchStructure), as the user knows them: what a
 * device preset cannot hold when their presets agree (owner 2026-11-28: the line names it). A parameter by its module
 * (`Output level`; inside an assembly `Hera 6 › filter cutoff`), a module's switch as `a` has it (`Harmonizer switched
 * on`), a panel button (`the FX button`), any other setting of a module (`Main`), the cables' gains and offsets (`cable
 * gains`, #1475); with none of those, an assembly's card or MIDI learn. "settings no device preset holds", and what they are.
 */
export function unheldSettings(a: Patch, b: Patch): string {
  const params = new Map<string, string[]>(), order: string[] = [];
  for (const c of settingChanges(a, b)) {
    // (a module's parameters together: "Output level")
    const key = c.param === undefined ? c.name : `\0${c.name}`;
    if (!order.includes(key)) order.push(key);
    if (c.param !== undefined) params.set(c.name, [...(params.get(c.name) ?? []), c.param]);
  }
  const list = order.map((k) => {
    if (!k.startsWith('\0')) return k;
    const ps = params.get(k.slice(1))!;
    return `${k.slice(1)} ${ps.slice(0, 3).join(', ')}${ps.length > 3 ? '…' : ''}`;
  });
  return `settings no device preset holds${list.length ? `: ${list.slice(0, 4).join(', ')}${list.length > 4 ? ` and ${list.length - 4} more` : ''}` : ''}`;
}

/** each setting that differs between two patches of one structure, as its change from `a`'s value to `b`'s: "Output
 *  level 1.00 → 0.39", "FX button unassigned → gate", "Harmonizer on → off" (Consolidate's Fold anyway lists them) */
export const unheldChanges = (a: Patch, b: Patch): string[] => settingChanges(a, b).map((c) => c.change);

/** `p` as the FM-1 plays its FX drawers: one switched off by its own ⏻ as one switched on with each effect off. The
 *  FM-1 keeps no drawer switch (the binary holds its modules' bypass, and a slot reads back so, assembly-match.ts
 *  rebuildRack), so an effect left on inside a drawer that is off plays off there, and a preset (FXD1) that switches it on
 *  would play it (owner 2026-11-28). The same bytes; `p` itself when no drawer is off, else a copy */
function drawersAsPlayed(p: Patch): Patch {
  if (!drawers(p).some((d) => d.bypass)) return p;
  const out = structuredClone(p);
  for (const d of drawers(out)) {
    if (!d.bypass) continue;
    bypassAssembly(out, d, false);
    for (const e of effectsOf(out, d)) setEffectEnabled(out, e, false);
  }
  return out;
}

/**
 * The sound `sound` reached from `slot` (a slot's patch) with device presets (owner 2026-11-24: "it should first
 * determine if it's a preset of the instrument the fm1 has already"), or why not. Both need one structure (patchStructure;
 * the names aside: a slot of another name holding that structure is that patch, D-1227). Each device (a top-level
 * assembly; an instrument with an FX drawer with its drawer, FXD1) whose card
 * values differ from the slot's takes a preset of exactly those values: one this browser has (factory or the user's, the
 * one the device remembers first), else one of `extra` (a saved sound's own presets), else one of `onFm1` (the FM-1's
 * own user presets), else a new one named `name` (the name the sound is added under). A name in use is never numbered
 * (owner 2026-11-30, D-1229): the new preset replaces the browser's and the FM-1's of that name; but the slot's own
 * device preset name cannot (the FM-1 recalls a preset only by a name the slot's device is not on), and that is a reason
 * to store the patch. A user preset in a factory preset's place reaches the FM-1 only when `o.overFactory` (its firmware
 * lets it win, INFO byte 25 bit 6); else the factory preset is named when it has exactly those values, and otherwise it
 * is a reason to store the patch. A device whose values agree keeps the slot's preset name, which the FM-1 leaves
 * as it is. Then the entry applied to `slot` (applyEntry) must give the sound byte for byte as `encode` writes it,
 * tempo and patterns aside (the entry plays the slot's, with the sound's selected pattern): anything else (a module's
 * setting outside its card, a device past `o.maxValues` values (default PRESET_VALUES_MAX; a 1.34 FM-1 takes
 * PRESET_VALUES_V2_MAX), the panel, names) is a reason to store the patch.
 * Both are taken as the FM-1 plays their FX drawers (drawersAsPlayed).
 */
export function presetFit(sound: Patch, slot: Patch, name: string, encode: (p: Patch) => Uint8Array, onFm1: readonly Preset[] = [], extra: readonly Preset[] = [], o: { overFactory?: boolean; maxValues?: number } = {}): PresetFit | { why: string } {
  const maxValues = o.maxValues ?? PRESET_VALUES_MAX;
  /** a preset the FM-1 recalls as this browser holds it: not a user preset in a factory one's place on firmware that
   *  plays the factory one by that name */
  const recalled = (p: Preset): boolean => !!o.overFactory || p.factory || !factoryShadowed(p);
  if (patchStructure(sound) !== patchStructure(slot)) return { why: NO_SAME_STRUCTURE };
  const named = structuredClone(drawersAsPlayed(sound)), held = drawersAsPlayed(slot);
  // (its cards where the slot's are: they set the device order the binary lists, D-1458)
  takePlaces(named, held);
  const picks: PresetPick[] = [];
  const base = devicePresetName(name) || 'Preset';
  for (const d of layout(named).devs) {
    const a = d.asm === undefined ? undefined : assemblyById(named, d.asm);
    const h = a && assemblyById(held, a.id);
    if (!a || !h || a.chain || a.drawer) continue;
    const want = capturePreset(named, a, base), was = capturePreset(held, h, '');
    // (a drawer's effects go with their instrument's preset: their own preset names stay the slot's)
    for (const e of drawerScope(named, a)?.effects ?? []) {
      const he = assemblyById(held, e.id)?.preset;
      if (he) e.preset = he;
      else delete e.preset;
    }
    const keep = (n: string | undefined): void => { if (n) a.preset = n; else delete a.preset; };
    const same = (x: readonly number[]): boolean => x.length === want.values.length && x.every((v, i) => q16(v) === q16(want.values[i]));
    // (as the FM-1 keeps values: a slot read back holds them in Q16, and a device left as it is takes no preset of its own)
    if (want.structure === was.structure && same(was.values)) {
      // (it keeps the slot's preset name, unless the sound's own name is true and another: the entry then names that
      // preset, which has these values, D-1226)
      // (an instrument with an FX drawer: a preset with its drawer, or of the instrument alone)
      const mine = presetsOf(named, a), alone = { structure: structureOf(named, a), values: currentValues(named, a) };
      const truth = (p: Preset): boolean => sameName(p.name, a.preset) && (p.structure === want.structure ? same(p.values)
        : p.structure === alone.structure && p.values.length === alone.values.length && p.values.every((v, i) => q16(v) === q16(alone.values[i])));
      const own = a.preset && !samePreset(h.preset, a.preset) ? [...mine, ...extra, ...onFm1].find((p) => truth(p) && (!mine.includes(p) || recalled(p))) : undefined;
      if (!own) { keep(h.preset); continue; }
      const from = mine.includes(own) ? (own.factory ? 'factory' : 'browser') : extra.includes(own) ? 'sound' : 'fm1';
      const preset = from === 'fm1' ? { ...own, name: devicePresetName(own.name) } : own;
      keep(preset.name);
      picks.push({ preset, from, asm: a.id });
      continue;
    }
    const label = a.label || a.name;
    if (want.values.length > maxValues) return { why: `${label} needs ${want.values.length} preset values, ${maxValues} at most` };
    // (a preset of the slot's device's name is never applied by the FM-1: the name is all it compares)
    const usable = (p: Preset): boolean => p.structure === want.structure && !samePreset(h.preset, p.name);
    const known = presetsOf(named, a);
    const mine = [...known, ...extra.filter((p) => p.structure === want.structure && !known.some((x) => x.structure === p.structure && sameName(x.name, p.name)))];
    const theirs = onFm1.filter((p) => usable(p) && !mine.some((x) => x.structure === p.structure && sameName(x.name, p.name)));
    const found = mine.filter((p) => usable(p) && sameValues(p.values, want.values));
    // (an instrument with an FX drawer that is as the slot has it: a preset of the instrument alone holds the sound too,
    // one made on an older version of it among them, D-1654; the FM-1 loads it and leaves the drawer as it is. Compared
    // in Q16, as the FM-1 keeps values)
    const alone = drawerScope(named, a) && want.structure === was.structure ? { structure: structureOf(named, a), values: currentValues(named, a) } : null;
    const q16Same = (x: readonly number[], y: readonly number[]): boolean => x.length === y.length && x.every((v, i) => q16(v) === q16(y[i]));
    if (!found.length && alone && q16Same(want.values.slice(alone.values.length), was.values.slice(alone.values.length)))
      found.push(...mine.filter((p) => p.structure === alone.structure && !samePreset(h.preset, p.name) && q16Same(p.values, alone.values)));
    const own = found.find((p) => recalled(p) && sameName(p.name, a.preset)) ?? found.find(recalled);
    // (a user preset in a factory one's place this FM-1 would not recall: the factory one when it has these values)
    const stand = own ? undefined : found.find((p) => !recalled(p));
    const factory = stand && factoryShadowed(stand);
    if (stand && !(factory && usable(factory) && sameValues(factory.values, want.values)))
      return { why: `${label} is on preset ${stand.name}, which takes the factory ${stand.name}'s place in this browser, and this FM-1 plays the factory one by that name: update the FM-1` };
    const there = own || factory ? undefined : theirs.find((p) => p.values.length === want.values.length && p.values.every((v, i) => q16(v) === q16(want.values[i])));
    let pick: PresetPick;
    if (own) pick = { preset: own, from: own.factory ? 'factory' : known.includes(own) ? 'browser' : 'sound', asm: a.id };
    else if (factory) pick = { preset: factory, from: 'factory', asm: a.id };
    else if (there) pick = { preset: { ...want, name: devicePresetName(there.name) }, from: 'fm1', asm: a.id };
    else {
      // (never numbered: a preset of that name, the browser's or the FM-1's, is replaced, D-1229)
      if (samePreset(h.preset, base)) return { why: `the slot's ${label} is on preset ${base} already, and the FM-1 recalls a preset only by a name the slot's device is not on` };
      if (!recalled({ ...want, name: base })) return { why: `preset ${base} would take the factory ${base}'s place, and this FM-1 plays the factory one by that name: update the FM-1` };
      pick = { preset: { ...want, name: base }, from: 'new', asm: a.id };
    }
    keep(pick.preset.name);
    picks.push(pick);
  }
  const played = structuredClone(held);
  const gone = applyEntry(played, entryOf(named, 0), picks.map((p) => p.preset));
  const norm = structuredClone(named);
  norm.name = played.name;
  takeTempoAndPatterns(norm, played);
  let same: boolean;
  try {
    same = !gone.length && sameBytes(encode(norm), encode(played));
  } catch (e) {
    return { why: (e as Error).message };
  }
  if (!same) return { why: `it changes ${unheldSettings(norm, played)}` };
  return { named, picks, plays: slotPlays(sound, held) };
}

/** the FM-1's own user presets of the structures `sound`'s devices' presets would have, with their values (none
 *  without the preset store) */
export async function fm1Presets(sound: Patch, d: Pick<DeviceLink, 'hasPresets' | 'listPresets' | 'getPreset'>): Promise<Preset[]> {
  if (!d.hasPresets) return [];
  const structures = new Set(layout(sound).devs.flatMap((x) => {
    const a = x.asm === undefined ? undefined : assemblyById(sound, x.asm);
    return a && !a.chain && !a.drawer ? [capturePreset(sound, a, '').structure] : [];
  }));
  const out: Preset[] = [];
  for (const e of await d.listPresets()) {
    if (!structures.has(e.structure)) continue;
    const values = await d.getPreset(e.structure, e.name);
    if (values) out.push({ structure: e.structure, name: e.name, values });
  }
  return out;
}
