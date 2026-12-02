// SPDX-License-Identifier: GPL-3.0-only
// Presets (#192, docs/ledger/vocabulary.md "Preset"): stored card values for one structure. An instrument with an FX drawer
// stores its drawer with it, always (FXD1, fx-preset.ts): the effects in order, their on/off and card values; loading one
// in the editor rebuilds the drawer to match. Older instrument-only presets ("no FX") load the instrument and leave its
// drawer as it is. An effect has presets of its own (its card values), loadable onto any copy. A plain module never has
// any. User presets live in localStorage `matryoshka.presets`; factory ones (#193) come with the app, read-only (a user
// preset saved under one's name takes its place in the lists, D-1229; the presets saves replaced are kept to restore, D-1230). A patch remembers which preset each assembly was set to (AssemblyInst.preset), for display
// only: the patch plays its own values. Not the A/B snapshot, not a patch (a patch is the whole stored thing).
import { type AssemblyDef, type AssemblyInst } from './assembly';
import { DEFS } from './modules';
import { topOf, type Patch } from './patch';
import { applyPresetPattern, clearPresetPattern } from './preset-patterns';
import { migrationRank, movePreset } from './preset-migrate';
import { rowOrder, structureOf } from './structure';
import { applyDrawerValues, checkDrawerPreset, currentDrawerValues, drawerChange, drawerScope, fxp1ToFxd1, presetEffects, rebuildDrawer, resolveEffects, setRows, withFactoryDuck, type DrawerScope } from './fx-preset';
import { drawerPresetInfo, splitDrawerValues } from './fx-preset-format';
import { PRESET_VALUES_MAX } from './protocol';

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
  /** shipped with the app: read-only */
  factory?: true;
  /** with `factory`: one of an archived Community instrument's engine (an earlier engine than today's factory one, owner
   *  2026-12-02), read-only like a factory preset but not one of the current factory sets, so never marked "(factory)" */
  community?: true;
  /** saved in this browser while no FM-1 was linked (or the FM-1 did not take it): Library › Presets marks it "not on the
   *  FM-1", and the editor offers to send it when an FM-1 connects (D-1231) */
  unsent?: true;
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
  const read = withFactoryDuck(fxp1ToFxd1(fx ? { structure: o.structure, name, values, fx } : { structure: o.structure, name, values }));
  return o.unsent === true ? { ...read, unsent: true } : read;
}

/** a factory engine's Init values for a structure, if it has them */
const initOf = (structure: string): number[] | undefined => factoryFor(structure).find((p) => p.name === 'Init')?.values;

/** a user preset stored for an earlier structure of a factory engine, moved to today's structure (D-865,
 * preset-migrate.ts): rows still there keep their values, new ones take the engine's Init values. Null when its structure
 * does not move, or a factory preset of today's structure has its name (it then stays as it is). */
export function movedPreset(structure: string, name: string, values: number[]): { structure: string; values: number[] } | null {
  const m = movePreset(structure, values, initOf);
  return m && !factoryFor(m.structure).some((f) => sameName(f.name, name)) ? m : null;
}

/** move the user's presets of earlier structures to today's (once as the app starts, D-865): each replaces its old copy,
 * and a preset of today's structure of the same name (the older structure's moved first, so the newer one's wins). Old
 * "+ FX" presets (FXP1) and factory drawer presets from before DUCK are stored again as userPresets reads them. How many
 * moved. */
export function migrateUserPresets(): number {
  const list = userPresets();
  const converted = storedRaw().filter((x) => { const p = fixPreset(x); return !!p && p.structure !== (x as Preset).structure; }).length;
  const due = list.map((p) => ({ p, r: migrationRank(p.structure) })).filter((x) => x.r >= 0).sort((a, b) => a.r - b.r);
  if (!due.length && !converted) return 0;
  let out = list;
  let n = converted;
  for (const { p } of due) {
    const m = movedPreset(p.structure, p.name, p.values);
    if (!m) continue;
    out = [...out.filter((x) => x !== p && !(x.structure === m.structure && sameName(x.name, p.name))), { structure: m.structure, name: p.name, values: m.values }];
    n++;
  }
  if (n) writeUser(out);
  return n;
}

/** the stored list as it is, unread */
function storedRaw(): unknown[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

/** the user's presets */
export function userPresets(): Preset[] {
  return storedRaw().map(fixPreset).filter((p): p is Preset => !!p);
}

function writeUser(list: readonly Preset[]): void {
  try {
    localStorage.setItem(STORE, JSON.stringify(list.map(({ structure, name, values, fx, unsent }) => ({ structure, name, values, ...(fx ? { fx } : {}), ...(unsent ? { unsent } : {}) }))));
  } catch {
    // storage full or blocked: the library stays as it was
  }
}

const byName = (a: Preset, b: Preset): number => a.name.localeCompare(b.name, undefined, { numeric: true });

/** `list` without the factory presets whose name one of its user presets has: a user preset saved under a factory
 *  preset's name takes its place (D-1229) */
const unshadowed = (list: Preset[]): Preset[] => list.filter((f) => !f.factory || !list.some((u) => !u.factory && sameName(u.name, f.name)));

/** the presets of a structure: factory first (in their own order, Init first), then the user's by name; a factory one
 *  whose name a user preset of the structure has is left out (that one takes its place) */
export function presetsFor(structure: string): Preset[] {
  return unshadowed([...factoryFor(structure), ...userPresets().filter((p) => p.structure === structure).sort(byName)]);
}

/** the factory preset user preset `u` takes the place of (one of its instrument's with its name), if any (D-1229) */
export function factoryShadowed(u: Preset): Preset | undefined {
  const base = drawerPresetInfo(u)?.baseStructure;
  const pool = [...factoryFor(u.structure), ...factoryDrawerPresets(u.structure), ...(base ? [...factoryDrawerPresets(base), ...factoryFor(base)] : [])];
  return pool.find((f) => sameName(f.name, u.name));
}

/** Values as this card can play them. Keep stored factory/user values intact for wider copies. */
function boundedValues(p: Patch, a: AssemblyInst, rows: { module: number; param: string }[], values: number[]): number[] {
  let bounded: number[] | undefined;
  rows.slice(0, values.length).forEach((r, i) => {
    const m = p.modules.find(x => x.id === r.module);
    const pd = m && DEFS[m.type]?.params.find(d => d.name === r.param);
    if (!pd) return;
    const cardTop = a.params.find(x => x.module === r.module && x.param === r.param)?.top;
    const value = Math.min(topOf(pd), cardTop ?? Infinity, Math.max(pd.min, values[i]));
    if (value !== values[i]) {
      bounded ??= [...values];
      bounded[i] = value;
    }
  });
  return bounded ?? values;
}

/** an instrument's FX drawer presets: the factory ones, then the user's by name (any chain: loading rebuilds the drawer) */
function drawerPresetsFor(base: string): Preset[] {
  return [...factoryDrawerPresets(base), ...userPresets().filter((p) => p.structure !== base && drawerPresetInfo(p)?.baseStructure === base).sort(byName)];
}

/** a preset of an instrument with its drawer that cannot be loaded here, and why */
export interface UnloadablePreset { preset: Preset; reason: string }

/** The presets this assembly can load, respecting its exposed row limits, and those it cannot (an FX drawer preset whose
 *  effects are not to be found). An instrument with a drawer lists its FX drawer presets, then its instrument-only ones
 *  ("no FX"); the factory instrument-only ones only when it has no factory FX drawer presets (those are the same sounds
 *  with their effects). Any other assembly (an effect too) lists its own structure's. */
export function presetChoices(p: Patch, a: AssemblyInst): { list: Preset[]; unloadable: UnloadablePreset[] } {
  const rows = rowOrder(p, a), base = structureOf(p, a), scope = drawerScope(p, a);
  const unloadable: UnloadablePreset[] = [];
  let list = presetsFor(base);
  if (scope) {
    const fx = drawerPresetsFor(base).filter((preset) => {
      const r = resolveEffects(p, a, preset, scope);
      if (typeof r === 'string') unloadable.push({ preset, reason: r });
      return typeof r !== 'string';
    });
    const authored = fx.some((preset) => preset.factory);
    list = [...fx.filter((preset) => preset.factory), ...list.filter((preset) => !preset.factory || !authored), ...fx.filter((preset) => !preset.factory)];
  }
  return {
    list: unshadowed(list).map((preset) => {
      const values = boundedValues(p, a, rows, preset.values);
      return values === preset.values ? preset : { ...preset, values };
    }),
    unloadable,
  };
}

/** The presets this assembly can load (presetChoices). */
export const presetsOf = (p: Patch, a: AssemblyInst): Preset[] => presetChoices(p, a).list;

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
    ? { structure: scope.structure, name, values: currentDrawerValues(p, a, scope, values), fx: presetEffects(p, scope) }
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
  if (!scope || preset.values.length > PRESET_VALUES_MAX || (!rebuild && preset.structure !== scope.structure)) return false;
  const effects = resolveEffects(p, a, preset, scope);
  if (typeof effects === 'string') return false;
  const split = checkDrawerPreset(p, a, preset, effects);
  if (!split) return false;
  if (preset.factory) applyPresetPattern(p, a, base, preset.name);
  else clearPresetPattern(p, a);
  const chain = preset.structure === scope.structure ? scope.effects : rebuildDrawer(p, scope, effects);
  setRows(p, rows, boundedValues(p, a, rows, split.rows));
  applyDrawerValues(p, scope.drawer, chain, split.effects);
  recalledStructures.set(a, preset.structure);
  a.preset = preset.name;
  return true;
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
export function rememberedPreset(p: Patch, a: AssemblyInst, list = presetsOf(p, a)): Preset | undefined {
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
 *  preset of `a` under its own name, never numbered (owner 2026-11-30, D-1229): a user preset of that name the assembly
 *  can load (its structure or another of its instrument's: with or without its FX drawer) is replaced, and goes to the
 *  replaced presets (replacedPresets); a factory preset of that name stays, and the user preset takes its place in the
 *  lists. It is marked unsent until it reaches the FM-1 (markSent). The assembly is left as it is. */
export function addPresetOf(p: Patch, a: AssemblyInst, preset: Preset): StoredPreset {
  const structure = preset.structure;
  if (drawerPresetInfo(preset) && preset.values.length > PRESET_VALUES_MAX)
    throw new Error(`${a.label} with its FX drawer needs ${preset.values.length} preset values, and a preset holds ${PRESET_VALUES_MAX} at most. Take an effect out of the drawer to store it.`);
  const name = fixName(preset.name) || 'Preset';
  const { list, unloadable } = presetChoices(p, a);
  const mine = [...list, ...unloadable.map((u) => u.preset)].filter((x) => !x.factory && sameName(x.name, name));
  const users = userPresets();
  const replaced = users.filter((x) => sameName(x.name, name) && (x.structure === structure || mine.some((m) => m.structure === x.structure)));
  const put: Preset = { structure, name, values: [...preset.values], ...(preset.fx ? { fx: preset.fx } : {}), unsent: true };
  writeUser([...users.filter((x) => !replaced.includes(x)), put]);
  rememberReplaced(replaced.filter((x) => !samePresetValues(x, put)));
  const factory = factoryShadowed(put);
  return { put, replaced, ...(factory ? { factory } : {}) };
}

/** two presets hold the same values (and structure) */
const samePresetValues = (x: Preset, y: Preset): boolean => x.structure === y.structure && x.values.length === y.values.length && x.values.every((v, i) => Math.abs(v - y.values[i]) < 1e-9);

/** take the user presets of these structures and names out of the library, then add `add` (an undo step's presets, #1031) */
export function replaceUserPresets(drop: readonly { structure: string; name: string }[], add: readonly Preset[]): void {
  const gone = (x: Preset): boolean => drop.some((d) => d.structure === x.structure && sameName(d.name, x.name));
  writeUser([...userPresets().filter((x) => !gone(x)), ...add.map((x) => ({ ...x, values: [...x.values] }))]);
}

/** keep `add` in the library over the user presets of their structures and names (a palette add's presets): each one
 *  replaced with other values goes to the replaced presets. The ones replaced */
export function keepUserPresets(add: readonly Preset[]): Preset[] {
  const replaced = userPresets().filter((x) => add.some((y) => y.structure === x.structure && sameName(y.name, x.name)));
  replaceUserPresets(add, add);
  rememberReplaced(replaced.filter((x) => !add.some((y) => sameName(y.name, x.name) && samePresetValues(x, y))));
  return replaced;
}

/** the user preset of this structure and name reached the FM-1: no longer marked unsent */
export function markSent(structure: string, name: string): void {
  const list = userPresets();
  const pr = list.find((x) => x.structure === structure && sameName(x.name, name));
  if (!pr?.unsent) return;
  delete pr.unsent;
  writeUser(list);
}

/** a preset a save replaced (D-1230): as it was (`browser`: this browser's copy; else only the FM-1 had it, with these
 *  values), when, and the FM-1's values it replaced on the FM-1 at the same time, if any */
export interface ReplacedPreset { preset: Preset; at: number; browser: boolean; fm1?: number[] }

/** the presets saves replaced, newest first, REPLACED_MAX at most: Library › Presets restores them, across reloads */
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
  try {
    localStorage.setItem(REPLACED_STORE, JSON.stringify(list.slice(0, REPLACED_MAX).map((r) => ({ ...r, preset: { ...r.preset, unsent: undefined } }))));
  } catch {
    // storage full or blocked: the history stays as it was
  }
}

/** browser presets a save replaced, onto the history (newest first) */
function rememberReplaced(list: readonly Preset[]): void {
  if (!list.length) return;
  const at = Date.now();
  writeReplaced([...list.map((preset) => ({ preset: { ...preset, values: [...preset.values] }, at, browser: true })), ...replacedPresets()]);
}

/** a save replaced the FM-1's preset of this structure and name, which held `values`: onto the newest history entry of
 *  that preset from this save, or a new entry of its own (only the FM-1 had it, or with other values) */
export function rememberFm1Replaced(structure: string, name: string, values: number[], since: number): void {
  const list = replacedPresets();
  const mine = list.find((r) => r.at >= since && r.preset.structure === structure && sameName(r.preset.name, name) && r.fm1 === undefined);
  if (mine) mine.fm1 = [...values];
  else list.unshift({ preset: { structure, name, values: [...values] }, at: Date.now(), browser: false, fm1: [...values] });
  writeReplaced(list);
}

/** the history entries of these presets made since `since` taken out (a save's Undo put them back) */
export function forgetReplaced(presets: readonly { structure: string; name: string }[], since: number): void {
  writeReplaced(replacedPresets().filter((r) => !(r.at >= since && presets.some((x) => x.structure === r.preset.structure && sameName(x.name, r.preset.name)))));
}

/** history entry `i` back as the user preset of its name (Library › Presets, Restore): the one it replaces goes onto the
 *  history in its turn. The preset restored (marked unsent: a linked FM-1 is sent it next), or null */
export function restoreReplaced(i: number): Preset | null {
  const list = replacedPresets();
  const r = list[i];
  if (!r) return null;
  writeReplaced(list.filter((_, k) => k !== i));
  const users = userPresets();
  const was = users.filter((x) => x.structure === r.preset.structure && sameName(x.name, r.preset.name));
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
  const gone = users.filter((x) => x.structure === u.structure && sameName(x.name, u.name));
  if (!f || !gone.length) return null;
  writeUser(users.filter((x) => !gone.includes(x)));
  rememberReplaced(gone);
  return f;
}

/** a user preset from elsewhere (the FM-1, #195): stored under its name, over one of the same structure and name in any
 * case (which keeps its own spelling, and goes to the replaced presets when its values differ); a name in capitals only,
 * as the FM-1 writes them, otherwise takes the editor's style (INIT 2 -> Init 2). One of an earlier structure of a factory
 * engine moves to today's (D-865); an old "+ FX" one (FXP1) becomes an FX drawer preset. One with a factory preset's name
 * takes its place (D-1229). False for an empty name. Returns the name it is stored under */
export function addUserPreset(structure: string, name: string, values: number[]): string | false {
  let n = fixName(name);
  const m = movedPreset(structure, n, values);   // (an FM-1 keeps such presets as they are from firmware 1.29, D-865)
  if (m) ({ structure, values } = m);
  const read = withFactoryDuck(fxp1ToFxd1({ structure, name: n, values }));
  if (!n) return false;
  const users = userPresets();
  const had = users.find((x) => x.structure === read.structure && sameName(x.name, n));
  if (had) n = had.name;
  else if (n === n.toUpperCase() && /[A-Z]/.test(n)) n = n.toLowerCase().replace(/(^|[\s-])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase());
  const put = { ...read, name: n, values: [...read.values] };
  writeUser([...users.filter((x) => x !== had), put]);
  if (had && !samePresetValues(had, put)) rememberReplaced([had]);
  return n;
}

/** rename a user preset; false when it is a factory one, missing, or the new name is taken */
export function renamePreset(structure: string, from: string, to: string): boolean {
  const n = fixName(to);
  const list = userPresets();
  const pr = list.find((x) => x.structure === structure && sameName(x.name, from));
  if (!pr || !n || presetsFor(structure).some((x) => sameName(x.name, n) && !sameName(x.name, from))) return false;
  pr.name = n;
  writeUser(list);
  return true;
}

/** delete a user preset; false when it is a factory one or missing */
export function deletePreset(structure: string, name: string): boolean {
  const list = userPresets();
  const kept = list.filter((x) => !(x.structure === structure && sameName(x.name, name)));
  if (kept.length === list.length) return false;
  writeUser(kept);
  return true;
}

/** the user's library as a file */
export const exportPresets = (): { format: string; presets: Preset[] } => ({ format: PRESETS_FORMAT, presets: userPresets().map(({ unsent: _, ...p }) => p) });

/** a library file's presets merged into the user's (same structure and name: the file's wins; one of an earlier structure
 * of a factory engine moves to today's, D-865); null when it is not one */
export function importPresets(raw: unknown): number | null {
  if (!raw || typeof raw !== 'object' || (raw as { format?: unknown }).format !== PRESETS_FORMAT) return null;
  const incoming = (Array.isArray((raw as { presets?: unknown }).presets) ? ((raw as { presets: unknown[] }).presets).map(fixPreset).filter((p): p is Preset => !!p) : [])
    .map((p) => ({ ...p, ...movedPreset(p.structure, p.name, p.values) }));   // (an older file: D-865)
  const key = (x: Preset): string => `${x.structure}/${x.name.toLowerCase()}`;
  const have = new Map(userPresets().map((x) => [key(x), x]));
  for (const x of incoming) have.set(key(x), x);
  writeUser([...have.values()]);
  return incoming.length;
}

/** step from the assembly's remembered preset to the next (dir 1) or previous (-1) one, round; null when it has none. One
 * that remembers none (a patch just loaded, #432) stands on the first preset whose values it has, as the FM-1 does
 * (pages_ui.c dp_current): a fresh factory engine is on Init, so the next is the first after it */
export function stepPreset(p: Patch, a: AssemblyInst, dir: 1 | -1): Preset | null {
  const list = presetsOf(p, a);
  if (!list.length) return null;
  const remembered = rememberedPreset(p, a, list);
  const i = a.preset ? list.indexOf(remembered!)
    : list.findIndex(pr => agreesWithPreset(p, a, pr));
  return list[i < 0 ? (dir > 0 ? 0 : list.length - 1) : (i + dir + list.length) % list.length];
}
