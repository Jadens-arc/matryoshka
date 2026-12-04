// SPDX-License-Identifier: GPL-3.0-only
// Presets of an instrument with its FX drawer (FXD1, fx-preset-format.ts; docs/ledger/patches-and-presets.md). The drawer
// is part of the instrument's sound, so its presets always hold it: the effects in chain order, each one's on/off and
// card values, and every parameter and bypass of each effect's modules (Preset.settings, a v2 record's SETTINGS section,
// D-1237). Loading one in the editor rebuilds the drawer to match (adds, removes and reorders effects, fx-drawer.ts) as
// the FM-1 does (D-1236): an effect that stays keeps its modules and every setting, one it adds takes its settings, with
// each effect found by its structure: the preset's own copy (Preset.fx), an effect in the patch, or one from the
// Library (EFFECT_CATALOG). The old "+ FX" presets of the master FX bus (FXP1) are converted to FXD1 where they are read,
// and a factory instrument's drawer presets from before DUCK gain it there (withFactoryDuck, D-1241).
import { bypassAssembly, chainHelpers, deviceModules, insertAssembly, parentOf, rowTargets, tiedTo, toDef, type AssemblyDef, type AssemblyInst } from './assembly';
import { FACTORY } from './assemblies';
import type { Preset, PresetEffect } from './device-presets';
import { duckPresetEffect } from './factory-duck';
import { FACTORY_FX_MASKS } from './factory-fx-recipes';
import { defWithoutDcRow } from './fx-dc';
import { catalogEffectDef, dcEffectForms, drawerOf, EFFECT_CATALOG, effectsOf, insertEffect, legacyEffectDef, moveEffect, removeEffect } from './fx-drawer';
import { drawerPresetInfo, drawerPresetValues, FX_PRESET_CONTROLS, FX_PRESET_KINDS, fxPresetInfo, splitDrawerValues, type DrawerValues, type FxPresetKind } from './fx-preset-format';
import { DEFS } from './modules';
import { emptyPatch, topOf, type Patch } from './patch';
import type { EffectSettings } from './preset-v2';
import { defStructureAndOrder, drawerPresetStructure, rowOrder, structureOf } from './structure';

/** an instrument with its drawer, as its presets see it */
export interface DrawerScope {
  drawer: AssemblyInst;
  /** its effects, in chain order */
  effects: AssemblyInst[];
  /** the instrument's own structure (drawer left out) */
  base: string;
  effectStructures: string[];
  /** the FXD1 structure of the instrument with this chain */
  structure: string;
}

/** a top-level instrument's drawer scope; null when it has no drawer (its presets are instrument-only, as before) */
export function drawerScope(p: Patch, a: AssemblyInst): DrawerScope | null {
  if (parentOf(p, a.id) || a.chain || a.drawer) return null;
  const drawer = drawerOf(p, a.id);
  if (!drawer) return null;
  const effects = effectsOf(p, drawer);
  const base = structureOf(p, a), effectStructures = effects.map(e => structureOf(p, e));
  return { drawer, effects, base, effectStructures, structure: drawerPresetStructure(base, effectStructures) };
}

/** an effect a preset can name: its structure, its card rows' count, its name and a definition to add a copy from */
export interface KnownEffect { structure: string; rows: number; name: string; def: AssemblyDef }

const known = (name: string, def: AssemblyDef): KnownEffect => ({ structure: defStructureAndOrder(def).structure, rows: def.params.length, name, def });

let libraryEffects: KnownEffect[] | undefined;
/** every effect the Library can add, in its 1.27 form and its legacy one (Drive, Chorus, Delay and Reverb there are the old
 *  bus stages exactly, catalogEffectDef), and a Drive's and an Overdrive's as 1.33 made them, without the dc row (#1513),
 *  so a preset of an older drawer still finds its effect */
function libraryKnown(): KnownEffect[] {
  libraryEffects ??= [
    ...EFFECT_CATALOG.flatMap(entry => [known(entry.name, catalogEffectDef(entry)), known(entry.name, catalogEffectDef(entry, { legacy: true }))]),
    ...dcEffectForms().flatMap(f => [known(f.name, f.def), known(f.name, f.before)]),
  ];
  return libraryEffects;
}
const legacyName = (kind: FxPresetKind): string => kind[0].toUpperCase() + kind.slice(1);

/** the effects a preset of this patch may name, by structure: the patch's own first (its copies keep their settings
 *  outside the card), then the Library's */
function knownEffects(p: Patch): Map<string, KnownEffect> {
  const out = new Map<string, KnownEffect>();
  for (const a of p.assemblies ?? []) if (a.chain) {
    const e = known(a.label || a.name, toDef(p, a));
    if (!out.has(e.structure)) out.set(e.structure, e);
  }
  for (const e of libraryKnown()) if (!out.has(e.structure)) out.set(e.structure, e);
  return out;
}

/** a preset's effects, found by structure; a string says why they cannot be */
export type Resolved = KnownEffect[] | string;

/** what the menu says about a preset whose effects cannot be found */
export const UNKNOWN_EFFECTS = 'Uses an effect that is neither in this patch nor in the Library, so it cannot be loaded here';

const found = new Map<string, string[]>();
/** the most effect lists tried for one preset before giving up (a preset of many effects from another editor) */
const SEARCH_MAX = 400_000;

/** The effects of an FXD1 preset of the instrument `a`: its own copies (Preset.fx), else the drawer's chain when it
 *  matches, else the chain of the factory drawer of that structure (factoryDrawerChains: the patch's own copy of each
 *  effect it has), else a search of the effects this patch and the Library have, by structure and value count. */
export function resolveEffects(p: Patch, a: AssemblyInst, preset: Preset, scope = drawerScope(p, a)): Resolved {
  const info = drawerPresetInfo(preset);
  if (!info || !scope || info.baseStructure !== scope.base) return 'Belongs to another instrument';
  const rows = rowOrder(p, a).length;
  const fits = (list: readonly string[]): boolean => drawerPresetStructure(scope.base, [...list]) === preset.structure;
  if (preset.fx?.length === info.count && fits(preset.fx.map(f => f.structure)))
    return preset.fx.map(f => ({ structure: f.structure, rows: f.def.params.length, name: f.name, def: f.def }));
  const pool = knownEffects(p);
  if (scope.effects.length === info.count && fits(scope.effectStructures))
    return scope.effects.map((e, i) => pool.get(scope.effectStructures[i])!);
  const chain = factoryDrawerChains().chains.get(preset.structure);
  if (chain?.length === info.count && preset.values.length === rows + 4 + chain.reduce((n, f) => n + 1 + f.def.params.length, 0)) {
    const own = new Set((p.assemblies ?? []).filter(x => x.chain).map(x => structureOf(p, x)));
    return chain.map(f => (own.has(f.structure) ? pool.get(f.structure)! : known(f.name, f.def)));
  }
  const key = `${preset.structure}/${preset.values.length}`;
  const hit = found.get(key);
  if (hit) return hit.every(s => pool.has(s)) ? hit.map(s => pool.get(s)!) : UNKNOWN_EFFECTS;
  // every effect list of `count` known effects whose rows fill the record exactly, until one hashes to its structure
  const budget = preset.values.length - rows - 4 - info.count;
  const all = [...pool.values()].filter(e => e.rows <= budget);
  const least = Math.min(...all.map(e => e.rows));
  const pick: string[] = [];
  let tries = 0;
  const search = (left: number): boolean => {
    const slots = info.count - pick.length;
    if (!slots) return left === 0 && fits(pick);
    if (left < least * slots || ++tries > SEARCH_MAX) return false;
    for (const e of all) if (e.rows <= left) {
      pick.push(e.structure);
      if (search(left - e.rows)) return true;
      pick.pop();
    }
    return false;
  };
  if (budget < 0 || (info.count && !all.length) || !search(budget)) return UNKNOWN_EFFECTS;
  found.set(key, [...pick]);
  return pick.map(s => pool.get(s)!);
}

/** each effect's card row value ranges from its definition, in canonical row order (the order a preset keeps them in) */
function defRanges(def: AssemblyDef): { min: number; max: number }[] {
  return defStructureAndOrder(def).order.map(i => {
    const r = def.params[i];
    const m = def.modules.find(x => x.id === r.module)!;
    const pd = DEFS[m.type]?.params.find(d => d.name === r.param);
    return pd ? { min: pd.min, max: topOf(pd) } : { min: -Infinity, max: Infinity };
  });
}

/** an FXD1 record of `a` checked whole before anything changes: its values split by the resolved effects, or null */
export function checkDrawerPreset(p: Patch, a: AssemblyInst, preset: Preset, effects: KnownEffect[]): DrawerValues | null {
  const rows = rowOrder(p, a);
  const split = splitDrawerValues(preset.values, rows.length, effects.map(e => e.rows));
  if (!split) return null;
  const outside = (v: number, r: { module: number; param: string }): boolean => {
    const m = p.modules.find(x => x.id === r.module);
    const pd = m && DEFS[m.type]?.params.find(d => d.name === r.param);
    return !!pd && (v < pd.min || v > topOf(pd));
  };
  if (split.rows.some((v, i) => outside(v, rows[i]))) return null;
  if (split.effects.some((e, k) => { const ranges = defRanges(effects[k].def); return e.values.some((v, i) => v < ranges[i].min || v > ranges[i].max); })) return null;
  return split;
}

/** How loading a preset changes the drawer: the effects it adds and removes, by name (empty both: the chain stays). */
export function drawerChange(scope: DrawerScope, effects: readonly KnownEffect[]): { adds: string[]; removes: string[] } {
  const left = [...scope.effectStructures];
  const adds: string[] = [];
  for (const e of effects) {
    const i = left.indexOf(e.structure);
    if (i >= 0) left[i] = '';
    else adds.push(e.name);
  }
  const removes = scope.effects.filter((_, i) => left[i]).map(e => e.label || e.name);
  return { adds, removes };
}

/** Make the drawer's chain the preset's (D-1236, as the FM-1's drawer.c drw_build makes it): each of the preset's effects
 *  keeps the drawer's first effect of its structure not kept yet, whole (its modules, its id, every setting), the drawer's
 *  other effects go, the rest go in from their definitions (their modules after every other module, in chain order),
 *  each taking its block of `settings` (the preset's, one per effect, applySettings), then they are put in the preset's
 *  order. The FM-1's rebuilt patch is the editor's module for module. The effects, in that order. */
export function rebuildDrawer(p: Patch, scope: DrawerScope, effects: readonly KnownEffect[], settings?: readonly (EffectSettings | null)[]): AssemblyInst[] {
  const free = scope.effects.map((e, i) => ({ e, s: scope.effectStructures[i], used: false }));
  const chosen: (AssemblyInst | null)[] = effects.map(want => {
    const have = free.find(f => !f.used && f.s === want.structure);
    if (!have) return null;
    have.used = true;
    return have.e;
  });
  for (const f of free) if (!f.used) removeEffect(p, f.e.id);
  const blocks = settings?.length === effects.length ? settings : undefined;
  const out = effects.map((want, k) => {
    if (chosen[k]) return chosen[k];
    const e = insertEffect(p, scope.drawer, { def: want.def });
    const block = blocks?.[k];
    if (block) applySettings(p, e, block);
    return e;
  });
  out.forEach((e, k) => { if (effectsOf(p, scope.drawer)[k]?.id !== e.id) moveEffect(p, scope.drawer, e.id, k); });
  return out;
}

/** an effect's SETTINGS block (D-1237): each of its modules in its device's member order (patchbin.ts writes the device's
 *  members so), every parameter in its definition's order and its bypass as the patch binary writes it (an effect's helper
 *  never bypassed); pages_ui.c dp_save's twin */
export function effectSettings(p: Patch, e: AssemblyInst): EffectSettings {
  const helpers = chainHelpers(p);
  return deviceModules(p, e).map((id) => {
    const m = p.modules.find((x) => x.id === id)!;
    return { values: (DEFS[m.type]?.params ?? []).map((pd) => m.params[pd.name] ?? pd.default), bypass: !!m.bypass && !helpers.has(id) };
  });
}

/** an effect definition's SETTINGS block, as the effect has them once added (effectSettings of it in a patch of its own) */
export function defSettings(def: AssemblyDef): EffectSettings {
  const p = emptyPatch();
  return effectSettings(p, insertAssembly(p, DEFS, structuredClone(def), 0, 0));
}

/** an effect a rebuild added takes a preset's SETTINGS block (drawer.c drw_settings' twin): module by module, every
 *  parameter it holds (a module of more parameters than its block, a later editor's: the rest as they are) and its bypass
 *  (a helper's never: its effect's switch leaves it running); a block of another module count is left out */
export function applySettings(p: Patch, e: AssemblyInst, block: EffectSettings): void {
  const ids = deviceModules(p, e), helpers = chainHelpers(p);
  if (ids.length !== block.length) return;
  ids.forEach((id, i) => {
    const m = p.modules.find((x) => x.id === id)!;
    (DEFS[m.type]?.params ?? []).slice(0, block[i].values.length).forEach((pd, j) => { m.params[pd.name] = block[i].values[j]; });
    if (helpers.has(id)) return;
    if (block[i].bypass) m.bypass = true;
    else delete m.bypass;
  });
}

/** set card rows (in canonical order) to values, every parameter a row sets with them, clamped to each one's range */
export function setRows(p: Patch, rows: readonly { module: number; param: string }[], values: readonly number[]): void {
  rows.slice(0, values.length).forEach((r, i) => {
    for (const t of tiedTo(p, r.module, r.param)) {
      const m = p.modules.find(x => x.id === t.module);
      const pd = m && DEFS[m.type]?.params.find(d => d.name === t.param);
      if (m && pd) m.params[t.param] = Math.min(topOf(pd), Math.max(pd.min, values[i]));
    }
  });
}

/** an effect on or off as its own ⏻ switches it (the whole effect, never the group switch's kept list); inside a drawer
 *  that is off, the drawer's ⏻ brings it back in that state */
export function setEffectEnabled(p: Patch, effect: AssemblyInst, on: boolean): number[] {
  delete effect.kept;
  const changed = bypassAssembly(p, effect, false);
  return on ? changed : bypassAssembly(p, effect, true);
}

/** Load the drawer part of a checked FXD1 record: each effect's rows, then its on/off. A drawer that is off stays off and
 *  brings each effect back as the preset has it. */
export function applyDrawerValues(p: Patch, drawer: AssemblyInst, effects: readonly AssemblyInst[], values: readonly { on: boolean; values: readonly number[] }[]): void {
  const off = !!drawer.bypass;
  if (off) bypassAssembly(p, drawer, false);
  effects.forEach((e, k) => {
    setRows(p, rowOrder(p, e), values[k].values);
    setEffectEnabled(p, e, values[k].on);
  });
  if (off) bypassAssembly(p, drawer, true);
}

/** the instrument's FXD1 record now: its rows, each effect's on/off and rows, the footer */
export function currentDrawerValues(p: Patch, a: AssemblyInst, scope: DrawerScope, rows: readonly number[]): number[] {
  return drawerPresetValues(scope.base, rows, scope.effects.map(e => ({ on: !e.bypass, values: rowOrder(p, e).map(r => p.modules.find(m => m.id === r.module)?.params[r.param] ?? 0) })));
}

/** the effects' own copies a captured preset carries, so loading it can add them back */
export const presetEffects = (p: Patch, scope: DrawerScope): PresetEffect[] =>
  scope.effects.map((e, i) => ({ name: e.label || e.name, structure: scope.effectStructures[i], def: toDef(p, e) }));

/** each old bus stage's controls (FX_PRESET_CONTROLS order) as its effect's canonical rows in the factory drawers: the
 *  converted stage, the Drive with its dc row (factory-bank.ts withFxDrawer, #1513), whose value is its default, off */
const legacyLayouts = new Map<FxPresetKind, { structure: string; def: AssemblyDef; fromControl: number[]; defaults: number[] }>();
function legacyLayout(kind: FxPresetKind) {
  let out = legacyLayouts.get(kind);
  if (out) return out;
  const def = kind === 'drive' ? dcEffectForms().find(f => f.legacy && f.name === 'Drive')!.def : legacyEffectDef(kind);
  const { structure, order } = defStructureAndOrder(def);
  const type = kind === 'drive' ? 'shape' : kind;
  const fromControl = order.map(i => {
    const targets = rowTargets(def.params[i]).map(t => ({ t, m: def.modules.find(x => x.id === t.module)! }));
    return FX_PRESET_CONTROLS[kind].findIndex(c => targets.some(({ t, m }) => kind === 'reverb' && c === 'mix' ? m.type === 'macro' && t.param === 'value' : m.type === type && t.param === c));
  });
  const defaults = order.map(i => def.modules.find(x => x.id === def.params[i].module)!.params[def.params[i].param] ?? 0);
  out = { structure, def, fromControl, defaults };
  legacyLayouts.set(kind, out);
  return out;
}

/** An old "+ FX" preset (FXP1) as an FXD1 one of the same instrument with its converted drawer (convertLegacyBus): each
 *  stage's on/off and controls go to its effect's card rows. Anything else comes back as it is. */
export function fxp1ToFxd1(preset: Preset): Preset {
  const info = fxPresetInfo(preset);
  if (!info) return preset;
  const kinds = FX_PRESET_KINDS.filter((_, i) => info.mask & (1 << i));
  let at = info.rows;
  const effects = kinds.map(kind => {
    const on = preset.values[at] === 1;
    const controls = preset.values.slice(at + 1, at + 1 + FX_PRESET_CONTROLS[kind].length);
    at += 1 + controls.length;
    return { on, values: legacyRows(kind, controls) };
  });
  const fx = legacyEffects(kinds);
  return {
    ...preset,
    structure: drawerPresetStructure(info.baseStructure, fx.map(f => f.structure)),
    values: drawerPresetValues(info.baseStructure, preset.values.slice(0, info.rows), effects),
    fx,
  };
}

let factoryDrawers: { moves: Map<string, string>; chains: Map<string, PresetEffect[]>; before: Map<string, number>; older: Set<string> } | undefined;
/** each factory instrument's FX drawer presets by structure: the effects they hold, its converted bus stages
 *  (FACTORY_FX_MASKS) as from 1.26.3 to 1.32 and, today, DUCK last (D-1241; Cassia 1's from 1.34, D-1682), each also with
 *  its Drive as 1.33 and before made it, without the dc row (#1513); each structure from before DUCK to the one with DUCK;
 *  how many effects each of those with DUCK held before it; and the structures of the drawers as an older release built
 *  them (`older`: before DUCK, or with the Drive from before the dc row), whose v1 records today's drawer refuses */
function factoryDrawerChains(): { moves: Map<string, string>; chains: Map<string, PresetEffect[]>; before: Map<string, number>; older: Set<string> } {
  if (!factoryDrawers) {
    const moves = new Map<string, string>(), chains = new Map<string, PresetEffect[]>(), before = new Map<string, number>(), older = new Set<string>();
    const duck = duckPresetEffect().effect;
    const drive = legacyEffects(['drive'])[0], old = defWithoutDcRow(drive.def)!;
    const oldDrive: PresetEffect = { ...drive, structure: defStructureAndOrder(old).structure, def: old };
    for (const def of FACTORY) {
      const mask = FACTORY_FX_MASKS[def.name];
      if (mask === undefined) continue;
      const base = defStructureAndOrder(def).structure;
      const now = legacyEffects(FX_PRESET_KINDS.filter((_, i) => mask & (1 << i)));
      const forms = now.some(f => f.structure === drive.structure) ? [now, now.map(f => (f.structure === drive.structure ? oldDrive : f))] : [now];
      for (const was of forms) {
        const then = drawerPresetStructure(base, was.map(f => f.structure));
        chains.set(then, was);
        const ducked = [...was, duck];
        const today = drawerPresetStructure(base, ducked.map(f => f.structure));
        chains.set(today, ducked);
        moves.set(then, today);
        before.set(today, was.length);
        older.add(then);
        if (was !== now) older.add(today);
      }
    }
    factoryDrawers = { moves, chains, before, older };
  }
  return factoryDrawers;
}

/** structure `s` is a factory instrument's FX drawer as today's factory builds it, the one its factory FXD1 presets are
 *  keyed to (factory-fx-presets.ts): not one as an older release built it (factoryDrawerChains `older`). Only such a
 *  drawer gained DUCK since (D-1241), so only its older records lack it (older-drawer.ts, the 1.34.1 translation) */
export const factoryPresetDrawer = (s: string): boolean => factoryDrawerChains().before.has(s) && !factoryDrawerChains().older.has(s);

/** FX drawer preset `preset` (FXD1) with its effects' copies (Preset.fx) from the factory drawer of its structure when
 *  it has none (one read back from an FM-1; factoryDrawerChains), so they are known where only copies tell them
 *  (instrument.ts translatePreset); anything else as it is */
export function withChainCopies(preset: Preset): Preset {
  const chain = preset.fx || !drawerPresetInfo(preset) ? undefined : factoryDrawerChains().chains.get(preset.structure);
  return chain ? { ...preset, fx: chain } : preset;
}

/** how many of the effects of an FX drawer of the instrument of structure `owner` (their structures, in order) that
 *  instrument's factory drawer held before DUCK, when they are its factory drawer today: the effects after those, DUCK,
 *  the factory added since (D-1241). Null when they are not */
export function factoryDrawerBefore(owner: string, effects: string[]): number | null {
  return factoryDrawerChains().before.get(drawerPresetStructure(owner, effects)) ?? null;
}

/** The effects' structures of an FXD1 preset, in chain order, when they are known without a patch: its own copies
 *  (Preset.fx), the factory drawer of that structure, or a search resolveEffects already made for it; null otherwise.
 *  What a 1.34 FM-1's v2 record names in its DRAWER section (device.ts putPreset, D-1683). */
export function knownDrawerEffects(preset: Pick<Preset, 'structure' | 'values'> & { fx?: readonly { structure: string }[] }): string[] | null {
  const info = drawerPresetInfo(preset);
  if (!info) return null;
  const lists = [preset.fx?.map(f => f.structure), factoryDrawerChains().chains.get(preset.structure)?.map(f => f.structure), found.get(`${preset.structure}/${preset.values.length}`)];
  return lists.find(l => l?.length === info.count && drawerPresetStructure(info.baseStructure, l) === preset.structure) ?? null;
}

/** an effect a drawer preset names, by structure, with a definition to build its EFD1 record from (effect-def.ts): the
 *  preset's own copy (Preset.fx), a factory drawer's, else the Library's; null when none is known (device.ts putPreset
 *  sends it to a 1.34 FM-1 that has not got it) */
export function knownEffectDef(structure: string, fx?: readonly { structure: string; name?: string; def?: AssemblyDef }[]): { name: string; def: AssemblyDef } | null {
  const own = fx?.find(f => f.structure === structure && f.def);
  if (own) return { name: own.name ?? own.def!.name, def: own.def! };
  for (const chain of factoryDrawerChains().chains.values()) {
    const f = chain.find(x => x.structure === structure);
    if (f) return { name: f.name, def: f.def };
  }
  return libraryKnown().find(e => e.structure === structure) ?? null;
}

/** An FX drawer preset (FXD1) of a factory instrument's drawer as it was before DUCK, as one of today's: DUCK added last,
 *  off as made (factory-duck.ts, D-1241), so it lists for the factory patch again and loading it keeps DUCK (presets are
 *  moved as D-865 moves them). Anything else comes back as it is. */
export function withFactoryDuck(preset: Preset): Preset {
  const to = factoryDrawerChains().moves.get(preset.structure);
  const info = to ? drawerPresetInfo(preset) : null;
  if (!to || !info) return preset;
  const duck = duckPresetEffect();
  const n = preset.values.length;
  const values = [...preset.values.slice(0, n - 4), 0, ...duck.values, preset.values[n - 4], preset.values[n - 3], info.count + 1, preset.values[n - 1]];
  return { ...preset, structure: to, values, ...(preset.fx ? { fx: [...preset.fx, duck.effect] } : {}), ...(preset.settings ? { settings: [...preset.settings, defSettings(duck.effect.def)] } : {}) };
}

/** the converted drawer's effects of an old bus with these stages: what factory presets of a converted factory drawer
 *  hold (factory-fx-presets.ts) */
export function legacyEffects(kinds: readonly FxPresetKind[]): PresetEffect[] {
  return kinds.map(kind => ({ name: legacyName(kind), structure: legacyLayout(kind).structure, def: legacyLayout(kind).def }));
}

/** a stage's controls in its converted effect's canonical row order (factory-fx-presets.ts) */
export function legacyRows(kind: FxPresetKind, controls: readonly number[]): number[] {
  const lay = legacyLayout(kind);
  return lay.fromControl.map((c, i) => (c >= 0 ? controls[c] : lay.defaults[i]));
}
