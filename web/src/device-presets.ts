// SPDX-License-Identifier: GPL-3.0-only
// Presets (#192, docs/ledger/vocabulary.md "Preset"): stored card values for one structure. An instrument with an FX drawer
// stores its drawer with it, always (FXD1, fx-preset.ts): the effects in order, their on/off and card values; loading one
// in the editor rebuilds the drawer to match. Older instrument-only presets ("no FX") load the instrument and leave its
// drawer as it is. An effect has presets of its own (its card values), loadable onto any copy. A plain module never has
// any. User presets live in localStorage `matryoshka.presets`; factory ones (#193) come with the app, read-only (a user
// preset saved under one's name takes its place in the lists, D-1229; the presets saves replaced are kept to restore, D-1230). A patch remembers which preset each assembly was set to (AssemblyInst.preset), for display
// only: the patch plays its own values. Not the A/B snapshot, not a patch (a patch is the whole stored thing).
// Each preset belongs to an instrument identity (instrument.ts, D-1650) and keeps exactly what it was made with (D-1654):
// a card lists its identity's presets made on other versions too, translated as they load (presetsFor).
import { DEFS } from './modules';
import { topOf, validInstrumentId, type Patch } from './patch';
import { applyPresetPattern, clearPresetPattern } from './preset-patterns';
import { parentOf, type AssemblyDef, type AssemblyInst } from './assembly';
import { currentVersion, exportInstruments, fm1Version, forgetRecord, forkRecord, identityOf, importInstruments, instrument as instrumentInfo, instrumentOf, instrumentsGeneration, instrumentsStored, isOlder, learnVersion, olderEffects, olderEffectsTag, presetInstrument, presetVersion, setFactoryInit, touchInstruments, translatePreset, versionOf, versionRows, versionsOf, type InstrumentId, type InstrumentRecord, type Translation, type VersionId } from './instrument';
import { rowOrder, structureOf } from './structure';
import { applyDrawerValues, checkDrawerPreset, currentDrawerValues, drawerChange, drawerScope, effectSettings, fxp1ToFxd1, presetEffects, rebuildDrawer, resolveEffects, setRows, withChainCopies, withFactoryDuck, type DrawerScope } from './fx-preset';
import type { EffectSettings } from './preset-v2';
import { drawerPresetInfo, splitDrawerValues } from './fx-preset-format';
import { rebuiltRecord } from './older-drawer';
import { devicePresetName, PRESET_VALUES_MAX, PRESET_VALUES_V2_MAX } from './protocol';
import { deviceSection } from './patchbin';
import { deviceView } from './poly';

/** an effect of an FX drawer preset, kept with it in the editor so loading can add a copy back */
export interface PresetEffect {
  name: string;
  /** its structure (structure.ts structureOf) */
  structure: string;
  def: AssemblyDef;
}

export interface Preset {
  /** the structure fingerprint it belongs to */
  structure: string;
  name: string;
  /** Canonical card rows (structure.ts rowOrder); an FX drawer preset's then hold its effects and a footer (FXD1). */
  values: number[];
  /** an FX drawer preset's effects, in chain order (editor only: one from the FM-1 has none, its effects are found by
   *  structure) */
  fx?: PresetEffect[];
  /** an FX drawer preset's effects' SETTINGS blocks, one per effect in chain order (null: none), every parameter and bypass
   *  of each one's modules (fx-preset.ts effectSettings; a v2 record's SETTINGS section, D-1237): what an effect a drawer
   *  rebuild adds takes, on the FM-1 and in the editor */
  settings?: (EffectSettings | null)[];
  /** shipped with the app: read-only */
  factory?: true;
  /** with `factory`: one of an archived Community instrument's engine (an earlier engine than today's factory one, owner
   *  2026-12-02), read-only like a factory preset but not one of the current factory sets, so never marked "(factory)" */
  community?: true;
  /** saved in this browser while no FM-1 was linked (or the FM-1 did not take it): Library › Presets marks it "not on the
   *  FM-1", and the editor offers to send it when an FM-1 connects (D-1231) */
  unsent?: true;
  /** its instrument identity (instrument.ts, D-1650; a user preset's, kept with it; absent: its version's identity) */
  instrument?: InstrumentId;
  /** a copy forkInstrument made as its fork was made: an FM-1 is never sent it (fm1Refusal); saving over it makes a
   *  preset of the fork's own */
  forkCopy?: true;
}

/** how a preset made on another version of the instrument is listed (D-1650, D-1656): the version it was made on and its
 *  tag, the preset as stored, and its translation (the listed preset's values) */
export interface OlderInfo { from: VersionId; tag: string; original: Preset; translation: Translation }

/** a preset as a card lists it: one made on another version carries `older`, its values and structure translated for the
 *  version listed, and its name tagged with its version when another preset there has that name (D-1656) */
export interface ListedPreset extends Preset { older?: OlderInfo }

/** what loading preset made on another version says (Q5, concise): the version, and the rows its translation dropped
 *  (the preset's, this version lacks) and defaulted (this version's, the preset lacks): "made on v1.13: dropped Drive,
 *  Tone; defaulted Sub +2 more" ("made on v1.13, every row carried" when none) */
export function olderLoadText(o: OlderInfo): string {
  const names = (rows: readonly { label: string }[]): string => rows.slice(0, 3).map((r) => r.label).join(', ') + (rows.length > 3 ? ` +${rows.length - 3} more` : '');
  const parts = [o.translation.dropped.length ? `dropped ${names(o.translation.dropped)}` : '', o.translation.defaulted.length ? `defaulted ${names(o.translation.defaulted)}` : ''].filter(Boolean);
  return parts.length ? `made on ${o.tag}: ${parts.join('; ')}` : `made on ${o.tag}, every row carried`;
}

/** the file format of an exported library */
export const PRESETS_FORMAT = 'matryoshka-presets';
const STORE = 'matryoshka.presets';
/** the user presets that saves replaced, newest first (D-1230) */
const REPLACED_STORE = 'matryoshka.presets.replaced';
/** how many replaced presets Library › Presets keeps to restore */
export const REPLACED_MAX = 10;
/** a preset name's length at most (the FM-1 shows 8 characters of it) */
export const PRESET_NAME_MAX = 24;

/** the factory presets: set by factory-presets.ts (#193), as a list or as a function that gives a structure's (called when a
 * structure's factory presets are first asked for, so the page does not work them all out as it loads); `drawers` gives
 * the FX drawer presets of an instrument structure (by the footer's, fx-preset-format.ts) */
let factorySource: Preset[] | ((structure: string) => Preset[]) = [];
let drawerSource: (base: string) => Preset[] = () => [];
const recalledStructures = new WeakMap<AssemblyInst, string>();
let factoryMade = new Map<string, Preset[]>();
let drawersMade = new Map<string, Preset[]>();
export function setFactoryPresets(list: Preset[] | ((structure: string) => Preset[]), drawers?: (base: string) => Preset[]): void {
  factorySource = list;
  drawerSource = drawers ?? (typeof list === 'function' ? () => [] : (base) => list.filter((p) => drawerPresetInfo(p)?.baseStructure === base));
  factoryMade = new Map();
  drawersMade = new Map();
  factoryGen++;
  setFactoryInit(initOf);
}
const asFactory = (list: Preset[]): Preset[] => list.map((p) => ({ ...p, factory: true as const }));
/** a structure's factory presets, in their own order (Init first) */
function factoryFor(structure: string): Preset[] {
  let out = factoryMade.get(structure);
  if (!out) {
    const src = factorySource;
    out = asFactory(typeof src === 'function' ? src(structure) : src.filter((p) => p.structure === structure));
    factoryMade.set(structure, out);
  }
  return out;
}
/** an instrument structure's factory FX drawer presets, in their own order */
export function factoryDrawerPresets(base: string): Preset[] {
  let out = drawersMade.get(base);
  if (!out) drawersMade.set(base, (out = asFactory(drawerSource(base))));
  return out;
}

/** preset names are one name whatever their case (the FM-1 shows and stores capitals: BRIGHT 2 is Bright 2) */
export const sameName = (a: string | undefined, b: string | undefined): boolean => !!a && !!b && a.toLowerCase() === b.toLowerCase();

const fixName = (s: unknown): string => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, PRESET_NAME_MAX);

const isEffect = (x: unknown): x is PresetEffect => {
  const o = x as Partial<PresetEffect> | null;
  return !!o && typeof o.name === 'string' && typeof o.structure === 'string' && /^[0-9a-f]{8}$/.test(o.structure) &&
    !!o.def && Array.isArray(o.def.modules) && Array.isArray(o.def.params) && Array.isArray(o.def.cables);
};
const isSettings = (x: unknown): x is EffectSettings | null => x === null || (Array.isArray(x) && x.every((m: unknown) => {
  const o = m as Partial<EffectSettings[number]> | null;
  return !!o && typeof o.bypass === 'boolean' && Array.isArray(o.values) && o.values.every((v) => typeof v === 'number' && Number.isFinite(v));
}));

/** a preset from anything, or null; an old "+ FX" one (FXP1) comes back as an FX drawer preset (fx-preset.ts fxp1ToFxd1),
 *  and one of a factory instrument's drawer from before DUCK with DUCK (fx-preset.ts withFactoryDuck) */
export function fixPreset(raw: unknown): Preset | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const name = fixName(o.name);
  if (typeof o.structure !== 'string' || !/^[0-9a-f]{8}$/.test(o.structure) || !name || !Array.isArray(o.values)) return null;
  const values = o.values.map(Number);
  if (values.some((v) => !Number.isFinite(v))) return null;
  const fx = Array.isArray(o.fx) && o.fx.every(isEffect) ? (o.fx as PresetEffect[]) : undefined;
  const settings = Array.isArray(o.settings) && o.settings.every(isSettings) ? (o.settings as (EffectSettings | null)[]) : undefined;
  const read: Preset = withFactoryDuck(fxp1ToFxd1({ structure: o.structure, name, values, ...(fx ? { fx } : {}), ...(settings ? { settings } : {}) }));
  return { ...read, ...(o.unsent === true ? { unsent: true as const } : {}), ...(o.forkCopy === true ? { forkCopy: true as const } : {}), ...(validInstrumentId(o.instrument) ? { instrument: o.instrument } : {}) };
}

/** a factory engine's Init values for a structure, if it has them */
const initOf = (structure: string): number[] | undefined => factoryFor(structure).find((p) => p.name === 'Init')?.values;

/** the user's presets as they were before the instrument identities (D-1655), kept once and never read back */
export const PRESETS_BEFORE_IDENTITIES = 'matryoshka.presets.before-identities';

/** Existing content gets instrument identities from known history (D-1655), once as the app starts: the stored presets
 *  are kept as they are (copied to PRESETS_BEFORE_IDENTITIES first) and each is given its version's identity; old "+ FX"
 *  presets (FXP1) and factory drawer presets from before DUCK are stored as userPresets reads them, and an entry it cannot
 *  read stays as it was stored. The instruments of `patches` (the saved ones, the open one) that are not factory versions
 *  have their rows recorded, so their presets translate when they change. Nothing moves to another structure (D-1654).
 *  It never loses data: when the copy cannot be written (storage full or blocked) nothing is rewritten and it runs again
 *  at the next start (identities are inferred as presets are read meanwhile). How many presets were given an identity;
 *  null when it could not run (the editor says so, MIGRATION_FAILED_TEXT) */
export function migrateUserPresets(patches: readonly Patch[] = []): number | null {
  if (instrumentsStored()) return 0;
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(STORE);
    if (raw !== null && localStorage.getItem(PRESETS_BEFORE_IDENTITIES) === null) localStorage.setItem(PRESETS_BEFORE_IDENTITIES, raw);
  } catch {
    return null;
  }
  let n = 0;
  const list = storedRaw().map((x) => {
    const p = fixPreset(x);
    if (!p) return x;
    n++;
    return storedForm({ ...p, instrument: presetInstrument(p) });
  });
  if (raw !== null && !writeRaw(list)) return null;
  for (const p of patches) {
    for (const a of p.assemblies ?? []) {
      if (a.drawer || (parentOf(p, a.id) && !parentOf(p, a.id)!.drawer)) continue;
      if (!instrumentOf(p, a).startsWith('f:')) learnVersion(p, a);
    }
  }
  return touchInstruments() ? n : null;
}

/** what the editor says when the identities could not be given (migrateUserPresets null) */
export const MIGRATION_FAILED_TEXT = 'Presets: browser storage is full or blocked, so your presets could not be given their instruments yet. Nothing was changed; the editor tries again next time it starts. Export and delete some presets (Library › Presets) to make room.';

/** the store's text as last read, and a number bumped whenever it changes */
let presetsRaw: string | null = null;
let presetsGen = 0;
/** bumped when the factory presets are set */
let factoryGen = 0;

/** the stored list as it is, unread */
function storedRaw(): unknown[] {
  try {
    const text = localStorage.getItem(STORE);
    if (text !== presetsRaw) {
      presetsRaw = text;
      presetsGen++;
    }
    const raw = JSON.parse(text ?? '[]') as unknown;
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

/** the user's presets */
export function userPresets(): Preset[] {
  return storedRaw().map(fixPreset).filter((p): p is Preset => !!p);
}

/** a preset as the store keeps it */
const storedForm = ({ structure, name, values, fx, unsent, forkCopy, instrument }: Preset): object =>
  ({ structure, name, values, ...(fx ? { fx } : {}), ...(unsent ? { unsent } : {}), ...(forkCopy ? { forkCopy } : {}), ...(instrument ? { instrument } : {}) });

/** the store written as `list`; false when storage is full or blocked (it stays as it was) */
function writeRaw(list: readonly unknown[]): boolean {
  try {
    localStorage.setItem(STORE, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

/** the user's presets written as `list`; the stored entries userPresets cannot read are kept as they are */
function writeUser(list: readonly Preset[]): void {
  writeRaw([...list.map(storedForm), ...storedRaw().filter((x) => !fixPreset(x))]);
}

/** (one collator: localeCompare with options builds one per call, the cost of a long list) */
const nameOrder = new Intl.Collator(undefined, { numeric: true });
const byName = (a: Preset, b: Preset): number => nameOrder.compare(a.name, b.name);

/** `list` without the factory presets whose name one of its user presets has: a user preset saved under a factory
 *  preset's name takes its place (D-1229) */
const unshadowed = <T extends Preset>(list: T[]): T[] => list.filter((f) => !f.factory || !list.some((u) => !u.factory && sameName(u.name, f.name)));

/** the presets of a structure: factory first (in their own order, Init first), then the user's by name, whatever their
 *  instrument; a factory one whose name a user preset of the structure has is left out (that one takes its place) */
export function presetsOfStructure(structure: string): Preset[] {
  return unshadowed([...factoryFor(structure), ...userPresets().filter((p) => p.structure === structure).sort(byName)]);
}

/** which user preset an operation means: its structure and name, and its instrument identity (D-1650, Q21: a fork's
 *  presets share their structure with the original's and never touch them). Without `instrument` (nor `values` to tell
 *  it) a key means the preset of its version's own identity, never a fork's */
export type PresetKey = Pick<Preset, 'structure' | 'name'> & Partial<Pick<Preset, 'values' | 'instrument'>>;

/** stored preset `x` is the one key `k` means */
export function isPreset(x: Preset, k: PresetKey): boolean {
  if (x.structure !== k.structure || !sameName(x.name, k.name)) return false;
  const id = validInstrumentId(k.instrument) ? k.instrument : k.values ? presetInstrument(k as Preset) : identityOf(presetVersion(x));
  return presetInstrument(x) === id;
}

/**
 * Why a linked FM-1 cannot be sent user preset `p`, or null when it can. Firmware 1.33.0 files presets by structure and
 * name only, and a fork shares its original's structure until it is edited (Q21, review B1; the owner may change this:
 * it is the one place that decides). A copy made as the fork was made is never sent. A preset saved on the fork is,
 * unless the FM-1 (`onFm1`: it holds one of that structure and name) holds one that is not the fork's: this browser has
 * one of that structure and name of another instrument, or a factory one.
 */
export function fm1Refusal(p: Preset, onFm1: (structure: string, name: string) => boolean): string | null {
  const id = presetInstrument(p);
  const fork = instrumentInfo(id);
  if (!fork?.forkOf || id === identityOf(presetVersion(p))) return null;
  const original = instrumentInfo(fork.forkOf.id)?.name ?? 'the original';
  if (p.forkCopy) return `"${p.name}" was copied when ${fork.name} was made and stays in this browser: the FM-1 can't tell ${fork.name}'s presets from ${original}'s until 1.34`;
  if (!onFm1(p.structure, p.name)) return null;
  const other = presetsOfStructure(p.structure).some((x) => sameName(x.name, p.name) && (x.factory || presetInstrument(x) !== id));
  return other ? `the FM-1 can't tell this fork's "${p.name}" from ${original}'s until 1.34 — rename it to send` : null;
}

/** two presets hold the same values (and structure) */
const samePresetValues = (x: Preset, y: Preset): boolean => x.structure === y.structure && x.values.length === y.values.length && x.values.every((v, i) => Math.abs(v - y.values[i]) < 1e-9);

/** a name tagged with the version a preset was made on, "Velour Bass (v1.13)", within PRESET_NAME_MAX (D-1656) */
export const taggedName = (name: string, tag: string): string => `${name.slice(0, Math.max(1, PRESET_NAME_MAX - tag.length - 3)).trim()} (${tag})`;

/** translations listed, by preset and version, while the presets, the identity records and the factory presets stay */
const olderMemo = new Map<string, ListedPreset[]>();
let olderMemoAt = '';

/** user preset `p` made on another version of `id`, or holding effects made on older versions of theirs (instrument.ts
 *  olderEffects, but those of structures `keep`), listed for version `to`: translated, with `older` (none when it cannot
 *  be translated). Kept until the stores change (a user preset is one per identity, structure and name) */
function listedOlder(p: Preset, id: InstrumentId, to: VersionId, keep: ReadonlySet<VersionId> = new Set()): ListedPreset[] {
  const at = `${presetsGen}/${instrumentsGeneration()}/${factoryGen}`;
  if (at !== olderMemoAt) {
    olderMemo.clear();
    olderMemoAt = at;
  }
  const key = `${p.factory ? 'f' : 'u'}\n${presetInstrument(p)}\n${id}\n${to}\n${p.structure}\n${p.name}\n${p.values.length}\n${[...keep].sort().join(',')}`;
  let out = olderMemo.get(key);
  if (!out) {
    const from = presetVersion(p);
    const t = translatePreset(p, to, id, keep);
    if (t) {
      const { preset, ...translation } = t;
      const tag = (from === to ? olderEffectsTag(p) : undefined) ?? versionOf(id, from)?.tag ?? from;
      out = [{ ...preset, older: { from, tag, original: p, translation } }];
    } else out = [];
    olderMemo.set(key, out);
  }
  return out;
}

/** `mine` (a version's own presets) with `older` (its identity's presets made on other versions, listed for it) after
 *  them (D-1656): one whose values equal a listed one's of its name is merged into it (left out); one whose name a listed
 *  one has shows its version, "Velour Bass (v1.13)". The newest version's first, so of two the newer keeps the name */
function withOlder(mine: ListedPreset[], older: ListedPreset[], id: InstrumentId): ListedPreset[] {
  const n = new Map(versionsOf(id).map((v) => [v.structure, v.n]));
  const out = [...mine];
  // (the listed presets by each name they go by, in lower case: their own and, one of another version, its original's)
  const byLower = new Map<string, ListedPreset[]>();
  const index = (x: ListedPreset): void => {
    for (const k of new Set([x.name.toLowerCase(), (x.older?.original.name ?? x.name).toLowerCase()])) {
      const at = byLower.get(k);
      if (at) at.push(x);
      else byLower.set(k, [x]);
    }
  };
  mine.forEach(index);
  for (const o of [...older].sort((a, b) => (n.get(b.older!.from) ?? 0) - (n.get(a.older!.from) ?? 0) || byName(a, b))) {
    const named = byLower.get(o.name.toLowerCase()) ?? [];
    if (named.some((x) => samePresetValues(x, o))) continue;
    const put = named.length ? { ...o, name: taggedName(o.name, o.older!.tag) } : o;
    out.push(put);
    index(put);
  }
  return out;
}

/** a user preset is of identity `id` */
const ofInstrument = (p: Preset, id: InstrumentId): boolean => presetInstrument(p) === id;

/** the factory presets (FX drawer ones with `drawer`) a user's own version `version` of factory instrument `id` lists:
 *  today's factory version's, translated (D-1651: an edit keeps its presets listed); none on any other version */
function carriedFactory(id: InstrumentId, version: VersionId, drawer: boolean): ListedPreset[] {
  if (!id.startsWith('f:') || versionOf(id, version)?.kind !== 'user') return [];
  const cur = currentVersion(id);
  return cur ? (drawer ? factoryDrawerPresets(cur.structure) : factoryFor(cur.structure)).flatMap((p) => listedOlder(p, id, version)) : [];
}

/**
 * The instrument-only presets of identity `id` on version `version` (D-1650): that version's own (factory first, Init
 * first, unless `id` is a fork, which never lists its original's; then the user's by name), then the identity's user
 * presets made on other versions, translated for this one and flagged `older` (D-1656 for names they share); on the
 * user's own version of a factory instrument, today's factory presets too (carriedFactory). An FX drawer preset is
 * listed by drawerPresetsFor.
 */
export function presetsFor(id: InstrumentId, version: VersionId): ListedPreset[] {
  const users = userPresets().filter((p) => !drawerPresetInfo(p) && ofInstrument(p, id));
  const factory = identityOf(version) === id ? factoryFor(version) : [];
  const mine = unshadowed([...factory, ...users.filter((p) => p.structure === version).sort(byName)]);
  const older = users.filter((p) => p.structure !== version).flatMap((p) => listedOlder(p, id, version));
  return withOlder(mine, [...carriedFactory(id, version, false), ...older], id);
}

/** the factory preset user preset `u` takes the place of (one of its instrument's with its name), if any (D-1229) */
export function factoryShadowed(u: Preset): Preset | undefined {
  const base = drawerPresetInfo(u)?.baseStructure;
  const pool = [...factoryFor(u.structure), ...factoryDrawerPresets(u.structure), ...(base ? [...factoryDrawerPresets(base), ...factoryFor(base)] : [])];
  return pool.find((f) => sameName(f.name, u.name));
}

/** each card row's range as this card plays it (its parameter's, under the row's `top`); null for a row of no parameter */
function rowBounds(p: Patch, a: AssemblyInst, rows: { module: number; param: string }[]): ({ lo: number; hi: number } | null)[] {
  return rows.map((r) => {
    const m = p.modules.find(x => x.id === r.module);
    const pd = m && DEFS[m.type]?.params.find(d => d.name === r.param);
    if (!pd) return null;
    const cardTop = a.params.find(x => x.module === r.module && x.param === r.param)?.top;
    return { lo: pd.min, hi: Math.min(topOf(pd), cardTop ?? Infinity) };
  });
}

/** `values` within `bounds` (rowBounds): the same array when every one is inside */
function withinBounds(values: number[], bounds: ({ lo: number; hi: number } | null)[]): number[] {
  let bounded: number[] | undefined;
  for (let i = 0; i < Math.min(values.length, bounds.length); i++) {
    const b = bounds[i];
    if (!b) continue;
    const value = Math.min(b.hi, Math.max(b.lo, values[i]));
    if (value !== values[i]) {
      bounded ??= [...values];
      bounded[i] = value;
    }
  }
  return bounded ?? values;
}

/** Values as this card can play them. Keep stored factory/user values intact for wider copies. */
const boundedValues = (p: Patch, a: AssemblyInst, rows: { module: number; param: string }[], values: number[]): number[] => withinBounds(values, rowBounds(p, a, rows));

/** an instrument's FX drawer presets on version `base` of identity `id`: the factory ones (not a fork's; on the user's own
 *  version, today's translated), then the user's by name (any chain: loading rebuilds the drawer), then the identity's
 *  made on other versions, or holding effects made on older versions of theirs (a Drive from before its dc row, #1513)
 *  but those of structures `keep` (the drawer has them as they are), translated (D-1650) */
function drawerPresetsFor(id: InstrumentId, base: VersionId, keep: ReadonlySet<VersionId> = new Set()): ListedPreset[] {
  const users = userPresets().filter((p) => !!drawerPresetInfo(p) && ofInstrument(p, id)).map(withChainCopies);
  const factory = identityOf(base) === id ? factoryDrawerPresets(base) : [];
  const current = (p: Preset): boolean => presetVersion(p) === base && !olderEffects(p, keep);
  const mine = [...factory, ...users.filter(current).sort(byName)];
  const older = users.filter((p) => !current(p)).flatMap((p) => listedOlder(p, id, base, keep));
  return withOlder(mine, [...carriedFactory(id, base, true), ...older], id);
}

/** a preset of an instrument with its drawer that cannot be loaded here, and why */
export interface UnloadablePreset { preset: Preset; reason: string }

/** The presets this assembly can load, respecting its exposed row limits, and those it cannot (an FX drawer preset whose
 *  effects are not to be found). An instrument with a drawer lists its FX drawer presets, then its instrument-only ones
 *  ("no FX"); the factory instrument-only ones only when it has no factory FX drawer presets (those are the same sounds
 *  with their effects). Any other assembly (an effect too) lists its own structure's. */
export function presetChoices(p: Patch, a: AssemblyInst): { list: ListedPreset[]; unloadable: UnloadablePreset[] } {
  const rows = rowOrder(p, a), base = structureOf(p, a), scope = drawerScope(p, a), id = instrumentOf(p, a);
  const unloadable: UnloadablePreset[] = [];
  let list = presetsFor(id, base);
  if (scope) {
    const fx = drawerPresetsFor(id, base, new Set(scope.effectStructures)).filter((preset) => {
      const r = resolveEffects(p, a, preset, scope);
      if (typeof r === 'string') unloadable.push({ preset, reason: r });
      return typeof r !== 'string';
    });
    const authored = fx.some((preset) => preset.factory);
    list = [...fx.filter((preset) => preset.factory), ...list.filter((preset) => !preset.factory || !authored), ...fx.filter((preset) => !preset.factory)];
  }
  const bounds = rowBounds(p, a, rows);
  return {
    list: unshadowed(list).map((preset) => {
      const values = withinBounds(preset.values, bounds);
      return values === preset.values ? preset : { ...preset, values };
    }),
    unloadable,
  };
}

/** The presets this assembly can load (presetChoices). */
export const presetsOf = (p: Patch, a: AssemblyInst): ListedPreset[] => presetChoices(p, a).list;

/** how a preset reads in the menu of an instrument with a drawer */
export interface PresetView {
  /** instrument-only: loading leaves the drawer as it is */
  noFx: boolean;
  /** its effects by name, in chain order, and whether each is on */
  chain: string[];
  on: boolean[];
  /** what loading adds to and removes from the drawer, by name */
  adds: string[];
  removes: string[];
}

/** How a preset of an instrument with a drawer reads in its menu; null for an assembly without a drawer (or a preset
 *  whose effects cannot be found). */
export function presetView(p: Patch, a: AssemblyInst, preset: Preset, scope = drawerScope(p, a)): PresetView | null {
  if (!scope) return null;
  if (!drawerPresetInfo(preset)) return { noFx: true, chain: [], on: [], adds: [], removes: [] };
  const r = resolveEffects(p, a, preset, scope);
  if (typeof r === 'string') return null;
  const split = splitDrawerValues(preset.values, rowOrder(p, a).length, r.map((e) => e.rows));
  return { noFx: false, chain: r.map((e) => e.name), on: split?.effects.map((e) => e.on) ?? r.map(() => true), ...drawerChange(scope, r) };
}

/** one effect as loading a preset would change it: kept as it is (`same`), added, removed, switched off or on, or with
 *  `values` of its card rows changed (also with `off` / `on`). `effect`: the drawer's effect it is now (null: an addition) */
export interface EffectChange {
  name: string;
  kind: 'same' | 'add' | 'gone' | 'off' | 'on' | 'values';
  values: number;
  /** on after the load (a removed one: as it is now) */
  on: boolean;
  effect: AssemblyInst | null;
}

/** What loading a preset into an instrument with a drawer changes (fxsound design D, owner 2026-11-24): how many of the
 *  instrument's card rows (`rows`), and each effect, in the chain's order after the load with the removed ones where they
 *  stand now. `noFx`: an instrument-only preset, the drawer stays. */
export interface PresetDiff {
  rows: number;
  fx: EffectChange[];
  noFx: boolean;
}

/** a preset's PresetDiff; null without a drawer, or for a preset that cannot load */
export function presetDiff(p: Patch, a: AssemblyInst, preset: Preset, scope = drawerScope(p, a)): PresetDiff | null {
  if (!scope) return null;
  const rows = rowOrder(p, a), now = currentValues(p, a);
  const differ = (was: readonly number[], next: readonly number[]): number => next.reduce((n, v, i) => n + (Math.abs(v - (was[i] ?? v)) > 1e-9 ? 1 : 0), 0);
  const same = (e: AssemblyInst): EffectChange => ({ name: e.label || e.name, kind: 'same', values: 0, on: !e.bypass, effect: e });
  if (!drawerPresetInfo(preset)) {
    if (preset.structure !== scope.base || preset.values.length > rows.length) return null;
    return { rows: differ(now, boundedValues(p, a, rows, preset.values)), fx: scope.effects.map(same), noFx: true };
  }
  const effects = resolveEffects(p, a, preset, scope);
  const split = typeof effects === 'string' ? null : checkDrawerPreset(p, a, preset, effects);
  if (!split || typeof effects === 'string') return null;
  // each preset effect takes the first unused effect of its structure, as rebuildDrawer does
  const used = scope.effects.map(() => false);
  const keyed: { at: number; c: EffectChange }[] = effects.map((want, k) => {
    const i = scope.effectStructures.findIndex((s, j) => !used[j] && s === want.structure);
    const next = split.effects[k];
    if (i < 0) return { at: k, c: { name: want.name, kind: 'add', values: 0, on: next.on, effect: null } };
    used[i] = true;
    const e = scope.effects[i];
    const values = differ(rowOrder(p, e).map((r) => p.modules.find((m) => m.id === r.module)?.params[r.param] ?? 0), next.values);
    const kind = !e.bypass && !next.on ? 'off' : !!e.bypass && next.on ? 'on' : values ? 'values' : 'same';
    return { at: k, c: { name: e.label || e.name, kind, values, on: next.on, effect: e } };
  });
  // a removed effect stands before the kept one that follows it now (at the end without one)
  scope.effects.forEach((e, i) => {
    if (used[i]) return;
    const after = scope.effects.findIndex((x, j) => j > i && used[j]);
    const at = after < 0 ? effects.length + i : keyed.find((x) => x.c.effect === scope.effects[after])!.at - 0.5 + i / 1000;
    keyed.push({ at, c: { ...same(e), kind: 'gone' } });
  });
  return { rows: differ(now, boundedValues(p, a, rows, split.rows)), fx: keyed.sort((x, y) => x.at - y.at).map((x) => x.c), noFx: false };
}

/** names in a sentence: "Drive", "Drive and Delay", "Drive, Chorus and Delay" */
const listed = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/** what loading a preset does to the drawer, as its menu row says it ("loading adds Drive, removes Chorus"); '' nothing */
export function drawerChangeText(adds: readonly string[], removes: readonly string[]): string {
  const parts = [adds.length ? `adds ${listed(adds)}` : '', removes.length ? `removes ${listed(removes)}` : ''].filter(Boolean);
  return parts.length ? `loading ${parts.join(', ')}` : '';
}

/** an assembly's card row values, in canonical order */
export function currentValues(p: Patch, a: AssemblyInst): number[] {
  return rowOrder(p, a).map((r) => p.modules.find((m) => m.id === r.module)?.params[r.param] ?? 0);
}

/** Capture an assembly's preset: an instrument with a drawer, the instrument with its whole drawer (FXD1, its effects'
 *  copies with it); any other assembly, its card rows. */
export function capturePreset(p: Patch, a: AssemblyInst, name: string): Preset {
  const values = currentValues(p, a), scope = drawerScope(p, a);
  return scope
    ? { structure: scope.structure, name, values: currentDrawerValues(p, a, scope, values), fx: presetEffects(p, scope), settings: scope.effects.map((e) => effectSettings(p, e)) }
    : { structure: structureOf(p, a), name, values };
}

/** Load a preset into an assembly: its card rows take the preset's values (clamped to each parameter's range), every
 * parameter a row sets (#357) too; the assembly remembers its name. A preset of fewer values than the card has rows (a
 * Cassia 1 preset the FM-1 stored before 1.8.2 kept 88 of 118, #485, D-858) sets the rows it has, in order; the rest keep
 * their values (shortBy says how many). An FX drawer preset is checked whole first, then sets the instrument's rows and
 * each effect's rows and on/off; with `rebuild` (the editor's menu) the drawer is first made to hold the preset's
 * effects in its order, else (the FM-1's palette) only a drawer that holds them already takes one. False when it does
 * not fit (another structure, more values than rows, a malformed record or effects not to be found): nothing changed. */
export function applyPreset(p: Patch, a: AssemblyInst, preset: Preset, rebuild = false): boolean {
  const base = structureOf(p, a), rows = rowOrder(p, a);
  if (drawerPresetInfo(preset)) return applyDrawerPreset(p, a, preset, base, rows, rebuild);
  if (preset.structure !== base || preset.values.length > rows.length || preset.values.some(v => !Number.isFinite(v))) return false;
  if (preset.factory) applyPresetPattern(p, a, base, preset.name);
  else clearPresetPattern(p, a);
  setRows(p, rows, boundedValues(p, a, rows, preset.values));
  recalledStructures.set(a, preset.structure);
  a.preset = preset.name;
  return true;
}

function applyDrawerPreset(p: Patch, a: AssemblyInst, preset: Preset, base: string, rows: { module: number; param: string }[], rebuild: boolean): boolean {
  const scope = drawerScope(p, a);
  if (!scope || preset.values.length > PRESET_VALUES_V2_MAX || (!rebuild && preset.structure !== scope.structure)) return false;
  const effects = resolveEffects(p, a, preset, scope);
  if (typeof effects === 'string') return false;
  const split = checkDrawerPreset(p, a, preset, effects);
  if (!split) return false;
  if (preset.factory) applyPresetPattern(p, a, base, preset.name);
  else clearPresetPattern(p, a);
  const chain = preset.structure === scope.structure ? scope.effects : rebuildDrawer(p, scope, effects, preset.settings);
  setRows(p, rows, boundedValues(p, a, rows, split.rows));
  applyDrawerValues(p, scope.drawer, chain, split.effects);
  recalledStructures.set(a, preset.structure);
  a.preset = preset.name;
  return true;
}

/** EFFECT DRAWER_NOW (FEATURE26_DRAWER_REBUILD, Q1): the FM-1 rebuilt device `device`'s drawer (its index in the patch's
 *  device pages section) loading the drawer preset keyed `key` (the instrument's base structure) named `name`. The editor
 *  does the same to its copy: that preset found in the instrument's list (`record`, the FM-1's own, when the list has not
 *  got it), an effect in its form from before the dc row made today's first as the FM-1 does (older-drawer.ts
 *  rebuiltRecord, D-1684), loaded as the editor's menu loads one, the drawer rebuilt to hold its effects. The instrument
 *  it loaded into; null when there is none, or the preset is not found or does not fit (nothing changed) */
export function applyDrawerNow(p: Patch, device: number, key: string, name: string, record?: Preset): AssemblyInst | null {
  const asm = deviceSection(p, deviceView(p, true).patch)[device]?.asm;
  const a = asm === undefined ? undefined : (p.assemblies ?? []).find((x) => x.id === asm);
  if (!a) return null;
  const keyed = (pr: Preset): boolean => {
    const info = drawerPresetInfo(pr);
    return !!info && parseInt(info.baseStructure, 16) === parseInt(key, 16) && sameName(devicePresetName(pr.name), devicePresetName(name));
  };
  const pr = presetsOf(p, a).find(keyed) ?? (record && keyed(record) ? record : undefined);
  return pr && applyPreset(p, a, rebuiltRecord(p, a, pr), true) ? a : null;
}

/** how many of the assembly's card rows a preset leaves as they are (it has fewer values than rows); 0 a whole one */
export function shortBy(p: Patch, a: AssemblyInst, preset: Preset): number {
  return drawerPresetInfo(preset) ? 0 : Math.max(0, rowOrder(p, a).length - preset.values.length);
}

/** what the editor says about a preset that leaves `missing` of an engine's `rows` rows as they are (D-858) */
export const shortPresetText = (engine: string, missing: number, rows: number): string =>
  `Stored before 1.8.2: ${missing} of ${engine}'s ${rows} rows are missing and keep their current values. To keep it, adjust and store it again, which saves all ${rows} rows. To start over, load a factory ${engine} preset and store it under this name, which replaces this one.`;

/** the assembly's values agree with a preset's (a shorter preset: its rows, the rest are not its; as the FM-1's dp_same,
 * one of no values never) */
const agrees = (now: number[], values: number[]): boolean => values.length > 0 && values.length <= now.length && values.every((v, i) => Math.abs(v - now[i]) < 1e-6);

/** the assembly's values are exactly preset `preset`'s (an FX drawer preset: with its drawer), the comparison matchesPreset
 *  and heldPreset make */
export function agreesWithPreset(p: Patch, a: AssemblyInst, preset: Preset, scope: DrawerScope | null = drawerScope(p, a)): boolean {
  if (drawerPresetInfo(preset)) {
    if (!scope || scope.structure !== preset.structure) return false;
    const now = currentDrawerValues(p, a, scope, currentValues(p, a));
    return now.length === preset.values.length && agrees(now, preset.values);
  }
  return preset.structure === structureOf(p, a) && agrees(currentValues(p, a), preset.values);
}

/** Names may exist both for the instrument alone and with its drawer. A live selection wins; after a patch reload, infer
 * it from the actual values, FX drawer presets first. */
export function rememberedPreset(p: Patch, a: AssemblyInst, list: ListedPreset[] = presetsOf(p, a)): ListedPreset | undefined {
  const named = list.filter(pr => sameName(pr.name, a.preset));
  if (named.length < 2) return named[0];
  const scope = drawerScope(p, a);
  return named.find(pr => pr.structure === recalledStructures.get(a))
    ?? named.find(pr => !!drawerPresetInfo(pr) && agreesWithPreset(p, a, pr, scope))
    ?? named.find(pr => agreesWithPreset(p, a, pr, scope)) ?? named[0];
}

/** whether the assembly's values still match the preset it remembers (false: edited since, or the preset is gone) */
export function matchesPreset(p: Patch, a: AssemblyInst): boolean {
  const pr = rememberedPreset(p, a);
  return !!pr && agreesWithPreset(p, a, pr);
}

/** the preset whose values the assembly holds: the one it remembers when it still matches, else the first of its list
 *  that does (a fresh factory engine holds Init); undefined when it holds none (edited) */
export function heldPreset(p: Patch, a: AssemblyInst): Preset | undefined {
  const list = presetsOf(p, a);
  const known = rememberedPreset(p, a, list);
  return known && agreesWithPreset(p, a, known) ? known : list.find((pr) => agreesWithPreset(p, a, pr));
}

/** what a save stored: the user preset, the user presets of the assembly's instrument it replaced (that name, any of its
 *  structures, D-1229), and the factory preset whose place it takes, if any */
export interface StoredPreset { put: Preset; replaced: Preset[]; factory?: Preset }

/** store the assembly's values as a user preset under `name` (addPresetOf); the assembly remembers it. Returns the name */
export function storePreset(p: Patch, a: AssemblyInst, name: string): string {
  return storePresetOf(p, a, name).put.name;
}

/** storePreset, with what it stored and replaced */
export function storePresetOf(p: Patch, a: AssemblyInst, name: string): StoredPreset {
  const out = addPresetOf(p, a, capturePreset(p, a, name));
  a.preset = out.put.name;
  recalledStructures.set(a, out.put.structure);
  clearPresetPattern(p, a);
  return out;
}

/** Store `preset` (values captured from the assembly `a` of `p`, or from a version of `p`: a snapshot, #1031) as a user
 *  preset of `a`'s instrument (D-1650) under its own name, never numbered (owner 2026-11-30, D-1229): a user preset of
 *  that name the assembly can load (its structure or another of its instrument's: with or without its FX drawer; one made
 *  on another version of it, which saving there replaces, D-1654) is replaced, and goes to the replaced presets
 *  (replacedPresets); a factory preset of that name stays, and the user preset takes its place in the lists. It is marked
 *  unsent until it reaches the FM-1 (markSent). The assembly is left as it is. */
export function addPresetOf(p: Patch, a: AssemblyInst, preset: Preset): StoredPreset {
  const structure = preset.structure;
  if (drawerPresetInfo(preset) && preset.values.length > PRESET_VALUES_MAX)
    throw new Error(`${a.label} with its FX drawer needs ${preset.values.length} preset values, and a preset holds ${PRESET_VALUES_MAX} at most. Take an effect out of the drawer to store it.`);
  const name = fixName(preset.name) || 'Preset';
  const id = instrumentOf(p, a);
  const { list, unloadable } = presetChoices(p, a);
  const all: ListedPreset[] = [...list, ...unloadable.map((u) => u.preset)];
  const mine = all.filter((x) => !x.factory && sameName(x.name, name));
  const originals = mine.flatMap((x) => (x.older ? [x.older.original] : []));
  const users = userPresets();
  const replaced = users.filter((x) => (sameName(x.name, name) && ofInstrument(x, id) && (x.structure === structure || mine.some((m) => m.structure === x.structure)))
    || originals.some((o) => o.structure === x.structure && sameName(o.name, x.name) && ofInstrument(x, id)));
  const put: Preset = { structure, name, values: [...preset.values], ...(preset.fx ? { fx: preset.fx } : {}), ...(preset.settings ? { settings: preset.settings } : {}), unsent: true, instrument: id };
  writeUser([...users.filter((x) => !replaced.includes(x)), put]);
  rememberReplaced(replaced.filter((x) => !samePresetValues(x, put)));
  const factory = factoryShadowed(put);
  return { put, replaced, ...(factory ? { factory } : {}) };
}

/** take these user presets (PresetKey: of their identity) out of the library, then add `add` (an undo step's presets,
 *  #1031) */
export function replaceUserPresets(drop: readonly PresetKey[], add: readonly Preset[]): void {
  const gone = (x: Preset): boolean => drop.some((d) => isPreset(x, d));
  writeUser([...userPresets().filter((x) => !gone(x)), ...add.map((x) => ({ ...x, values: [...x.values] }))]);
}

/** keep `add` in the library over the user presets they mean (PresetKey; a palette add's presets): each one replaced
 *  with other values goes to the replaced presets. The ones replaced */
export function keepUserPresets(add: readonly Preset[]): Preset[] {
  const replaced = userPresets().filter((x) => add.some((y) => isPreset(x, y)));
  replaceUserPresets(add, add);
  rememberReplaced(replaced.filter((x) => !add.some((y) => isPreset(x, y) && samePresetValues(x, y))));
  return replaced;
}

/** the user preset of this structure and name (of `instrument`; without: of its version's own identity) reached the
 *  FM-1: no longer marked unsent */
export function markSent(structure: string, name: string, instrument?: InstrumentId): void {
  const list = userPresets();
  const pr = list.find((x) => isPreset(x, { structure, name, instrument }));
  if (!pr?.unsent) return;
  delete pr.unsent;
  writeUser(list);
}

/** a preset a save replaced (D-1230): as it was (`browser`: this browser's copy; else only the FM-1 had it, with these
 *  values), when, and the FM-1's values it replaced on the FM-1 at the same time, if any */
export interface ReplacedPreset { preset: Preset; at: number; browser: boolean; fm1?: number[] }

/** the presets saves replaced, newest first, REPLACED_MAX at most (the newest save's whole, however many it replaced):
 *  Library › Presets restores them, across reloads */
export function replacedPresets(): ReplacedPreset[] {
  try {
    const raw = JSON.parse(localStorage.getItem(REPLACED_STORE) ?? '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((x: Partial<ReplacedPreset>) => {
      const preset = fixPreset(x?.preset);
      if (!preset || typeof x.at !== 'number') return [];
      const fm1 = Array.isArray(x.fm1) && x.fm1.every((v) => Number.isFinite(v)) ? { fm1: x.fm1 } : {};
      return [{ preset, at: x.at, browser: x.browser !== false, ...fm1 }];
    });
  } catch {
    return [];
  }
}

function writeReplaced(list: readonly ReplacedPreset[]): void {
  // (one save's entries share their `at`: an update of every older preset keeps all it replaced)
  const newest = list.filter((r) => r.at === list[0]?.at).length;
  try {
    localStorage.setItem(REPLACED_STORE, JSON.stringify(list.slice(0, Math.max(REPLACED_MAX, newest)).map((r) => ({ ...r, preset: { ...r.preset, unsent: undefined } }))));
  } catch {
    // storage full or blocked: the history stays as it was
  }
}

/** browser presets a save replaced, onto the history (newest first), as of `at` */
function rememberReplaced(list: readonly Preset[], at = Date.now()): void {
  if (!list.length) return;
  writeReplaced([...list.map((preset) => ({ preset: { ...preset, values: [...preset.values] }, at, browser: true })), ...replacedPresets()]);
}

/** a save replaced the FM-1's preset of this structure and name, which held `values`: onto the newest history entry of
 *  that preset from this save, or a new entry of its own as of `since` (only the FM-1 had it, or with other values), so
 *  the presets one save replaced stay together */
export function rememberFm1Replaced(structure: string, name: string, values: number[], since: number): void {
  const list = replacedPresets();
  const mine = list.find((r) => r.at >= since && r.preset.structure === structure && sameName(r.preset.name, name) && r.fm1 === undefined);
  if (mine) mine.fm1 = [...values];
  else list.unshift({ preset: { structure, name, values: [...values] }, at: since, browser: false, fm1: [...values] });
  writeReplaced(list.sort((x, y) => y.at - x.at));
}

/** the history entries of these presets (PresetKey) made since `since` taken out (a save's Undo put them back) */
export function forgetReplaced(presets: readonly PresetKey[], since: number): void {
  writeReplaced(replacedPresets().filter((r) => !(r.at >= since && presets.some((x) => isPreset(r.preset, x)))));
}

/** history entry `i` back as the user preset of its name (Library › Presets, Restore): the one it replaces goes onto the
 *  history in its turn. The preset restored (marked unsent: a linked FM-1 is sent it next), or null */
export function restoreReplaced(i: number): Preset | null {
  const list = replacedPresets();
  const r = list[i];
  if (!r) return null;
  writeReplaced(list.filter((_, k) => k !== i));
  const users = userPresets();
  const was = users.filter((x) => isPreset(x, r.preset));
  const put: Preset = { ...r.preset, values: [...r.preset.values], unsent: true };
  writeUser([...users.filter((x) => !was.includes(x)), put]);
  rememberReplaced(was.filter((x) => !samePresetValues(x, put)));
  return put;
}

/** Restore factory (D-1229): user preset `u`, which takes a factory preset's place, out of the library (onto the
 *  history), so the factory one is listed again. That factory preset, or null when `u` takes none's place */
export function restoreFactory(u: Preset): Preset | null {
  const f = factoryShadowed(u);
  const users = userPresets();
  const gone = users.filter((x) => isPreset(x, u));
  if (!f || !gone.length) return null;
  writeUser(users.filter((x) => !gone.includes(x)));
  rememberReplaced(gone);
  return f;
}

/** a user preset from elsewhere (the FM-1, #195): stored under its name, over the one of the same structure and name in
 * any case of its version's own identity (else a fork's own, not a copy: the FM-1 holds the one a fork sent, fm1Refusal),
 * which keeps its own spelling and goes to the replaced presets when its values differ; a name in capitals only, as the
 * FM-1 writes them, otherwise takes the editor's style (INIT 2 -> Init 2). It keeps the structure it was made on (D-1654)
 * and takes that version's instrument identity (D-1655); an old "+ FX" one (FXP1) becomes an FX drawer preset. One with
 * a factory preset's name takes its place (D-1229). False for an empty name. Returns the name it is stored under */
export function addUserPreset(structure: string, name: string, values: number[], settings?: (EffectSettings | null)[]): string | false {
  let n = fixName(name);
  const read = withFactoryDuck(fxp1ToFxd1({ structure, name: n, values, ...(settings ? { settings } : {}) }));
  if (!n) return false;
  const users = userPresets();
  const had = users.find((x) => isPreset(x, { structure: read.structure, name: n }))
    ?? users.find((x) => x.structure === read.structure && sameName(x.name, n) && !x.forkCopy);
  if (had) n = had.name;
  else if (n === n.toUpperCase() && /[A-Z]/.test(n)) n = n.toLowerCase().replace(/(^|[\s-])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase());
  const put: Preset = { ...read, name: n, values: [...read.values], instrument: had ? presetInstrument(had) : identityOf(presetVersion(read)) };
  writeUser([...users.filter((x) => x !== had), put]);
  if (had && !samePresetValues(had, put)) rememberReplaced([had]);
  return n;
}

/** rename a user preset (of `instrument`; without: of its version's own identity); false when it is a factory one,
 *  missing, or the new name is taken among its identity's presets of that structure */
export function renamePreset(structure: string, from: string, to: string, instrument?: InstrumentId): boolean {
  const n = fixName(to);
  const list = userPresets();
  const pr = list.find((x) => isPreset(x, { structure, name: from, instrument }));
  if (!pr || !n) return false;
  const id = presetInstrument(pr);
  const taken = presetsOfStructure(structure).some((x) => sameName(x.name, n) && !sameName(x.name, from) && (x.factory ? identityOf(presetVersion(x)) === id : presetInstrument(x) === id));
  if (taken) return false;
  pr.name = n;
  writeUser(list);
  return true;
}

/** delete a user preset (of `instrument`; without: of its version's own identity); false when it is a factory one or
 *  missing */
export function deletePreset(structure: string, name: string, instrument?: InstrumentId): boolean {
  const list = userPresets();
  const kept = list.filter((x) => !isPreset(x, { structure, name, instrument }));
  if (kept.length === list.length) return false;
  writeUser(kept);
  return true;
}

/** the user's library as a file: the presets with their instrument identities, and the records of those identities
 *  (instrument.ts: the user's versions and forks, D-1650) */
export function exportPresets(): { format: string; presets: Preset[]; instruments: InstrumentRecord[] } {
  const presets = userPresets().map(({ unsent: _, ...p }) => ({ ...p, instrument: presetInstrument(p) }));
  return { format: PRESETS_FORMAT, presets, instruments: exportInstruments([...new Set(presets.map((p) => p.instrument))]) };
}

/** a library file's presets merged into the user's (same instrument, structure and name: the file's wins), each as it was
 * made (D-1654), and its instrument records into this browser's; null when it is not one */
export function importPresets(raw: unknown): number | null {
  if (!raw || typeof raw !== 'object' || !('format' in raw) || raw.format !== PRESETS_FORMAT) return null;
  if ('instruments' in raw) importInstruments(raw.instruments);
  const incoming = 'presets' in raw && Array.isArray(raw.presets) ? raw.presets.map(fixPreset).filter((p): p is Preset => !!p).map((p) => ({ ...p, instrument: presetInstrument(p) })) : [];
  const key = (x: Preset): string => `${presetInstrument(x)}/${x.structure}/${x.name.toLowerCase()}`;
  const have = new Map(userPresets().map((x) => [key(x), x]));
  for (const x of incoming) have.set(key(x), x);
  writeUser([...have.values()]);
  return incoming.length;
}

/** an update of an older-version preset (D-1654, D-1656): the preset it is now (`put`: the one it merged into, when one
 *  of its name had its values), the stored presets it took out (`gone`: the original), those of its name it replaced, the
 *  translation (what was not carried), and its Undo */
export interface PresetUpdate { put: Preset; gone: Preset[]; replaced: Preset[]; translation: Translation; undo(): void }

/** how an update meets the presets of version `to`: the original, its identity, its translation, a preset of its name
 *  with the same values (merged into) or with others (a clash). Null for a factory preset carried to the user's version
 *  (nothing of the user's to update) */
function prepareUpdate(listed: ListedPreset, to: VersionId) {
  const original = listed.older?.original;
  if (!original || original.factory) return null;
  const id = presetInstrument(original);
  const t = translatePreset(original, to, id);
  if (!t) return null;
  const there = (drawerPresetInfo(original) ? drawerPresetsFor(id, to) : presetsFor(id, to)).filter((x) => !x.older && sameName(x.name, original.name));
  const same = there.find((x) => samePresetValues(x, t.preset));
  return { original, id, t, same, clash: same ? undefined : there[0], tag: listed.older!.tag };
}

/** the preset of version `to` (default: the version `listed` is listed for) an update of `listed` would meet under its
 *  name with other values (D-1656: the update then offers Replace or Keep both); null when none */
export const updateClash = (listed: ListedPreset, to: VersionId = presetVersion(listed)): Preset | null => prepareUpdate(listed, to)?.clash ?? null;

/** one update as of `at`; 'clash' when it meets a preset of its name with other values and `o.clash` does not say */
function updateOne(listed: ListedPreset, o: { clash?: 'replace' | 'keep'; to?: VersionId }, at: number): PresetUpdate | 'clash' | null {
  const prep = prepareUpdate(listed, o.to ?? presetVersion(listed));
  if (!prep) return null;
  const { original, id, t, same, clash } = prep;
  if (clash && !o.clash) return 'clash';
  const users = userPresets();
  const gone = users.filter((x) => x.structure === original.structure && sameName(x.name, original.name) && ofInstrument(x, id));
  const { preset: _, ...translation } = t;
  let put: Preset;
  let replaced: Preset[] = [];
  if (same) put = same;
  else {
    const name = clash && o.clash === 'keep' ? taggedName(original.name, prep.tag) : original.name;
    put = { structure: t.preset.structure, name, values: [...t.preset.values], ...(t.preset.fx ? { fx: t.preset.fx } : {}), ...(t.preset.settings ? { settings: t.preset.settings } : {}), unsent: true, instrument: id };
    replaced = users.filter((x) => !gone.includes(x) && x.structure === put.structure && sameName(x.name, name) && ofInstrument(x, id));
  }
  writeUser([...users.filter((x) => !gone.includes(x) && !replaced.includes(x)), ...(same ? [] : [put])]);
  rememberReplaced([...gone, ...replaced.filter((x) => !samePresetValues(x, put))], at);
  return {
    put, gone, replaced, translation,
    undo: () => {
      replaceUserPresets(same ? [] : [put], [...gone, ...replaced]);
      forgetReplaced([...gone, ...replaced], at);
    },
  };
}

/**
 * Update an older-version preset (D-1654, owner: "it should be clear and low effort to resave"): `listed` (one a list
 * flagged `older`) is rewritten for version `o.to` (default: the version it is listed for), one step with Undo. The
 * original goes to the replaced presets. One of its name there with the same values: merged into it. With other values
 * (D-1656): `o.clash` 'replace' replaces that one, 'keep' stores it under its version-tagged name ("Velour Bass (v1.13)");
 * without `o.clash` nothing changes and it returns null (updateClash says which). The preset put is marked unsent: the
 * caller sends it to a linked FM-1 (D-1231). Null too when it is not an older one or cannot be translated.
 */
export function updatePreset(listed: ListedPreset, o: { clash?: 'replace' | 'keep'; to?: VersionId } = {}): PresetUpdate | null {
  const r = updateOne(listed, o, Date.now());
  return r === 'clash' ? null : r;
}

/** Update several (Library › Presets, "Update all older presets of <instrument>"): one Undo, one batch of replaced
 *  presets. Those updated, those that meet a preset of their name with other values while `o.clash` does not say, those
 *  that cannot be translated */
export function updatePresets(list: readonly ListedPreset[], o: { clash?: 'replace' | 'keep' } = {}): { done: PresetUpdate[]; clashes: ListedPreset[]; failed: ListedPreset[]; undo(): void } {
  const at = Date.now();
  const done: PresetUpdate[] = [], clashes: ListedPreset[] = [], failed: ListedPreset[] = [];
  for (const x of list) {
    const r = updateOne(x, o, at);
    if (r === 'clash') clashes.push(x);
    else if (r) done.push(r);
    else failed.push(x);
  }
  return { done, clashes, failed, undo: () => { for (const r of [...done].reverse()) r.undo(); } };
}

/** every user preset made on an older version of its instrument (isOlder; of `id` only, with it), listed for that
 *  instrument's current version as a card lists it (a name tagged where it meets another, D-1656), and every FX drawer
 *  preset holding an effect made on an older version of its own (instrument.ts olderEffects: a Drive from before its dc
 *  row, #1513), listed for its instrument's version */
export function olderPresets(id?: InstrumentId): ListedPreset[] {
  const out: ListedPreset[] = [];
  const lists = new Map<string, ListedPreset[]>();
  for (const stored of userPresets()) {
    const p = withChainCopies(stored);
    const pid = presetInstrument(p);
    const cur = currentVersion(pid);
    const older = !!cur && isOlder(pid, presetVersion(p));
    if ((id && pid !== id) || !cur || (!older && !olderEffects(p))) continue;
    const to = older ? cur.structure : presetVersion(p);
    let listed = lists.get(`${pid}\n${to}`);
    if (!listed) lists.set(`${pid}\n${to}`, (listed = [...presetsFor(pid, to), ...drawerPresetsFor(pid, to)]));
    const shown = listed.find((x) => x.older?.original.structure === p.structure && sameName(x.older.original.name, p.name));
    out.push(...(shown ? [shown] : listedOlder(p, pid, to)));
  }
  return out;
}

/** what an FM-1 gets for a preset (D-1654, D-1231): `stored`, the preset as this browser keeps it (a listed one's original),
 *  which markSent marks once it is there; `send`, it translated for the version the FM-1 holds (instrument.ts
 *  fm1Version) under its stored name, or null with `why` when it cannot be carried there, or when that version lists it
 *  under its version's tag (D-1656: another preset there has its name until the user chooses with its Update) */
export interface Fm1Copy { stored: Preset; send: Preset | null; why?: string }

/** the FM-1 copy of `p`, a stored preset or one a card lists (its original is meant); `onDevice` as fm1Version's, by
 *  default a listed one's own version (the card's device). One a card lists with its older effects carried over to the
 *  card's drawer (instrument.ts olderEffects, #1513) goes as listed: that drawer is the FM-1's */
export function fm1Copy(p: Preset | ListedPreset, onDevice?: VersionId): Fm1Copy {
  const listed = (p as ListedPreset).older;
  const stored = listed?.original ?? p;
  const id = presetInstrument(stored), made = presetVersion(stored);
  const to = fm1Version(id, made, onDevice ?? (listed ? presetVersion(p) : undefined));
  if (to === made && listed && p.structure !== stored.structure && presetVersion(p) === made) {
    const { older: _, ...send } = p as ListedPreset;
    return { stored, send };
  }
  if (to === made) return { stored, send: stored };
  const tag = versionOf(id, to)?.tag ?? to;
  const t = translatePreset(stored, to, id);
  if (!t) return { stored, send: null, why: `it cannot be carried to its instrument's ${tag}` };
  const list = drawerPresetInfo(stored) ? drawerPresetsFor(id, to) : presetsFor(id, to);
  const shown = list.find((x) => x.older?.original === stored || (x.older?.original.structure === stored.structure && sameName(x.older.original.name, stored.name)));
  if (shown && !sameName(shown.name, stored.name)) return { stored, send: null, why: `its instrument's ${tag} has another preset named ${stored.name}: Update it to choose` };
  return { stored, send: t.preset };
}

/**
 * Save as new instrument (D-1657): assembly `a` of `p` becomes version 1 of a new instrument identity named `name`
 * (a.instrument is set: call it inside the editor's undo step). With `o.copyPresets` (offered once, pre-ticked) every
 * preset its card lists (factory ones and those of other versions too, translated) is copied as the fork's own; from then
 * on the two share none (every store operation keys on the identity, PresetKey). The copies stay in this browser
 * (`forkCopy`, fm1Refusal). The new identity, the copies, and an Undo for what it stored.
 */
export function forkInstrument(p: Patch, a: AssemblyInst, name: string, o: { copyPresets: boolean }): { id: InstrumentId; copied: Preset[]; undo(): void } {
  const { structure, rows } = versionRows(p, a);
  const list = o.copyPresets ? presetChoices(p, a).list : [];
  const id = forkRecord(instrumentOf(p, a), structure, name, rows);
  const copied: Preset[] = [];
  for (const x of list) {
    const n = fixName(x.name);
    if (copied.some((c) => c.structure === x.structure && sameName(c.name, n))) continue;
    copied.push({ structure: x.structure, name: n, values: [...x.values], ...(x.fx ? { fx: x.fx } : {}), ...(x.settings ? { settings: x.settings } : {}), forkCopy: true, instrument: id });
  }
  if (copied.length) writeUser([...userPresets(), ...copied]);
  a.instrument = id;
  return {
    id, copied,
    undo: () => {
      writeUser(userPresets().filter((x) => x.instrument !== id));
      forgetRecord(id);
    },
  };
}

/** step from the assembly's remembered preset to the next (dir 1) or previous (-1) one, round; null when it has none. One
 * that remembers none (a patch just loaded, #432) stands on the first preset whose values it has, as the FM-1 does
 * (pages_ui.c dp_current): a fresh factory engine is on Init, so the next is the first after it */
export function stepPreset(p: Patch, a: AssemblyInst, dir: 1 | -1): ListedPreset | null {
  const list = presetsOf(p, a);
  if (!list.length) return null;
  const remembered = rememberedPreset(p, a, list);
  const i = a.preset ? list.indexOf(remembered!)
    : list.findIndex(pr => agreesWithPreset(p, a, pr));
  return list[i < 0 ? (dir > 0 ? 0 : list.length - 1) : (i + dir + list.length) % list.length];
}
