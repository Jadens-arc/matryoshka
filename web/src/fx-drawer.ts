// SPDX-License-Identifier: GPL-3.0-only
// FX drawers (docs/ledger/vocabulary.md "FX drawer"): an instrument's own chain of stereo audio effects, or the Output
// drawer shared by the whole patch. A drawer is an assembly with `drawer` (assembly.ts); its children are its effects in
// signal order, each an assembly with `chain` (its stereo in / out jacks). This file is the only place that writes the
// chain's cables: after every drawer edit `rewire` makes them follow the chain, so taking an effect out never leaves the
// sound with a gap (#1214). Plain modules and mono assemblies become stereo effects first (`wrapEffect`): an in-line
// effect runs as one stereo module (#1141; an L/R pair in 1.26 drawers and where a member has no stereo mode), a stereo
// one (mono in, two outputs) as a pair with a correction, a wet one takes a mono mix and adds its wet to both sides (the
// D-1010 bus's rules), except a Reverb: one Reverb hearing both sides (WET_DRAWER_FORM).
import {
  addChild,
  allModules,
  assembliesOf,
  assemblyById,
  assemblyOf,
  deleteAssembly,
  descendants,
  drawerOf,
  drawerOfEffect,
  drawers,
  effectsOf,
  exposePort,
  findRef,
  insertAssembly,
  makeAssembly,
  mergeRows,
  moveAssembly,
  outputDrawer,
  ownerOf,
  parentOf,
  reconcile,
  removeChild,
  promote,
  removeMember,
  rowTargets,
  targetsOf,
  toDef,
  validateAssemblyDef,
  type AssemblyDef,
  type AssemblyInst,
  type RowTarget,
  type ChainMode,
  type ParamRef,
  type PortRef,
  type Target,
  uniqueLabel,
} from './assembly';
import { addDcRow, defWithDcRow, defWithoutDcRow } from './fx-dc';
import { convertLegacyBus as convertBus, fxBusOf, LEGACY_STAGE_ROWS, type FxStageKind } from './fx-legacy';
import { DEFS, RIGHT_IN } from './modules';
import { addModule, connect, disconnect, sameEnd, SIDE_KEYS, thruInput, type Cable, type Endpoint, type ModuleInst, type Patch } from './patch';
import { PAIR_LEFT, stereoModule } from './stereo';
import { defStructure, structureOf } from './structure';

// (the drawers' read side lives in assembly.ts, so the engine and the binary read it without the catalog)
export {
  chainHelpers, deviceModules, drawerOf, drawerOfEffect, drawers, effectsOf, outputDrawer, ownerOf, rackOf,
  type ChainMode, type Rack, type RackDrawer, type RackEffect,
} from './assembly';

/** a chain channel: 0 = left, 1 = right */
export type Channel = 0 | 1;
/** the Library's headings for the modes */
export const CHAIN_MODE_LABELS: Record<ChainMode, string> = { stereo: 'Stereo', pair: 'In line, in stereo', wet: 'Wet, added to both sides' };
/**
 * How a new drawer Reverb is made (C7b, owner 2026-11-25): 'stereo-dry' is one Reverb, the chain's L into its `in` and R
 * into its `r`, its own mix crossfading as on the canvas (dry·(1−mix) + wet·mix); 'helpers' is the 1.26 form, six modules,
 * the dry at unity and the wet × Mix added. Drawers made before keep the form they have (classicMix).
 */
export type WetForm = 'helpers' | 'stereo-dry';
export const WET_DRAWER_FORM: WetForm = 'stereo-dry';
/** how wrapEffect makes an effect: `legacy`: the 1.26 forms (an in-line effect as an L/R pair, a Reverb with the helpers:
 *  what convertLegacyBus made, so presets of converted patches key on it); else the 1.27 ones, a Reverb's by `wet`
 *  (default WET_DRAWER_FORM), a Drive's and an Overdrive's Waveshaper with its DC filter on (`dc`, #1469) and their card
 *  with the dc row (fx-dc.ts, #1513) */
export interface WrapForm { legacy?: boolean; wet?: WetForm }

/** an effect the Library offers: a module type or a factory assembly (the plain card the canvas gets); `dc`: its 1.27
 *  drawer form turns its Waveshapers' DC filter on (#1469) and has the dc row (fx-dc.ts, #1513) */
export interface EffectEntry {
  name: string;
  mode: ChainMode;
  blurb: string;
  source: { type: string } | { def: AssemblyDef };
  dc?: true;
}
/** what insertEffect takes: a module or an assembly in the patch, a saved assembly, or a module type */
export type EffectSource = { module: number } | { assembly: number } | { def: AssemblyDef } | { type: string };

// ---- the effects there are ----

/** module types that are audio effects: their mode, the Library name when it is not the type's label, a blurb, and `dc`
 *  when the 1.27 drawer form turns the Waveshaper's DC filter on and has the dc row */
const MODULE_EFFECTS: Record<string, { mode: ChainMode; name?: string; blurb: string; dc?: true }> = {
  shape: { mode: 'pair', name: 'Drive', blurb: 'Pushes the sound into distortion, from warm to harsh.', dc: true },
  filter: { mode: 'pair', blurb: 'Cuts lows or highs; sweep it for movement.' },
  ladder: { mode: 'pair', blurb: 'A warm low-pass filter with a singing peak.' },
  vowel: { mode: 'pair', blurb: 'Makes the sound speak vowels.' },
  phaser: { mode: 'pair', blurb: 'A sweeping, swirling notch.' },
  crush: { mode: 'pair', blurb: 'Lo-fi grit: fewer bits, a lower sample rate.' },
  dyn: { mode: 'pair', blurb: 'Evens out the loud and quiet parts.' },
  comb: { mode: 'pair', blurb: 'A tuned, metallic ring.' },
  modal: { mode: 'pair', blurb: 'Makes the sound ring like a struck object.' },
  shift: { mode: 'pair', blurb: 'Moves every frequency by the same amount, for clangy or drifting tones.' },
  limit: { mode: 'pair', blurb: 'Keeps the peaks under a ceiling.' },
  eq: { mode: 'pair', blurb: 'Boosts or cuts one band of frequencies.' },
  chorus: { mode: 'stereo', blurb: 'Thickens the sound with slightly detuned copies, spread left and right.' },
  delay: { mode: 'stereo', blurb: 'Repeats the sound as echoes.' },
  pan: { mode: 'stereo', blurb: 'Places the sound between left and right.' },
  reverb: { mode: 'wet', blurb: 'Adds the sound of a room or a hall.' },
  grain: { mode: 'wet', blurb: 'Breaks the sound into tiny grains and scatters them.' },
};
/** factory assemblies (src/assemblies/<file>.json, Effects and Textures shelves) that are audio effects */
const ASSEMBLY_EFFECTS: Record<string, { mode: ChainMode; name: string; blurb: string; dc?: true }> = {
  'auto-pan': { mode: 'stereo', name: 'Auto pan', blurb: 'Moves the sound from side to side.' },
  'overdrive': { mode: 'pair', name: 'Overdrive', blurb: 'Smooth drive with a tone filter.', dc: true },
  'octave-fuzz': { mode: 'pair', name: 'Octave fuzz', blurb: 'Fuzz with an octave above.' },
  'eq': { mode: 'pair', name: 'Three-band EQ', blurb: 'Shapes the lows, mids and highs.' },
  'envelope-filter': { mode: 'pair', name: 'Envelope filter', blurb: 'A filter that opens the louder you play.' },
  'talking-filter': { mode: 'pair', name: 'Talking filter', blurb: 'A vowel filter that follows how loud you play.' },
  'barber-pole': { mode: 'pair', name: 'Barber pole', blurb: 'A sweep that seems to rise forever.' },
  'resonator-bank': { mode: 'pair', name: 'Resonator bank', blurb: 'Tuned resonators that ring along with the sound.' },
  'sidechain-pump': { mode: 'pair', name: 'Sidechain pump', blurb: 'Ducks the sound in time, for a pumping feel.' },
  'slicer': { mode: 'pair', name: 'Slicer', blurb: 'Chops the sound into rhythmic slices.' },
  'stutter': { mode: 'pair', name: 'Stutter', blurb: 'Repeats short bits of the sound in time.' },
  'echo': { mode: 'wet', name: 'Echo', blurb: 'Echoes that fade into a soft room.' },
  'ducking-delay': { mode: 'wet', name: 'Ducking delay', blurb: 'Echoes that stay quiet while you play and swell in the gaps.' },
  'shimmer': { mode: 'wet', name: 'Shimmer', blurb: 'A reverb that rises an octave as it fades.' },
  'gated-reverb': { mode: 'wet', name: 'Gated reverb', blurb: 'A big reverb cut off short.' },
  'cloud': { mode: 'wet', name: 'Cloud', blurb: 'Turns the sound into a cloud of grains.' },
  'time-smear': { mode: 'wet', name: 'Time smear', blurb: 'Blurs the sound in time.' },
};
/** the D-1010 stage each legacy-form module type makes (its rows, its starting values) */
const LEGACY_KIND: Record<string, FxStageKind> = { shape: 'drive', chorus: 'chorus', delay: 'delay', reverb: 'reverb' };

const FACTORY_FILES = import.meta.glob('./assemblies/*.json', { eager: true, import: 'default' }) as Record<string, unknown>;

/** every audio effect the Library offers, module types first (each mode's entries in this order) */
export const EFFECT_CATALOG: EffectEntry[] = [
  ...Object.entries(MODULE_EFFECTS).filter(([type]) => DEFS[type]).map(([type, e]): EffectEntry =>
    ({ name: e.name ?? DEFS[type].label, mode: e.mode, blurb: e.blurb, source: { type }, ...(e.dc ? { dc: e.dc } : {}) })),
  ...Object.entries(ASSEMBLY_EFFECTS).flatMap(([file, e]): EffectEntry[] => {
    const raw = FACTORY_FILES[`./assemblies/${file}.json`];
    if (!raw) return [];
    const def = validateAssemblyDef(structuredClone(raw), DEFS);
    return [{ name: e.name, mode: e.mode, blurb: def.blurb ?? e.blurb, source: { def }, ...(e.dc ? { dc: e.dc } : {}) }];
  }),
];

/** how a module type or a factory assembly (by its Library name or its file's name) sits in the chain; null: not an effect */
export function effectKind(typeOrDefName: string): ChainMode | null {
  if (MODULE_EFFECTS[typeOrDefName]) return MODULE_EFFECTS[typeOrDefName].mode;
  const n = typeOrDefName.toLowerCase();
  return EFFECT_CATALOG.find((e) => e.name.toLowerCase() === n || ('def' in e.source && e.source.def.name.toLowerCase() === n))?.mode
    ?? ASSEMBLY_EFFECTS[typeOrDefName]?.mode ?? null;
}

const catalogDefs = new WeakMap<EffectEntry, AssemblyDef>();
const legacyDefs = new WeakMap<EffectEntry, AssemblyDef>();
/** a catalog entry as the effect a drawer holds (its stereo wrapper), as a saved assembly, in `form` (wrapEffect); in the
 *  legacy form Drive, Chorus, Delay and Reverb are exactly the stages of the D-1010 bus, so presets of converted patches
 *  load onto one */
export function catalogEffectDef(entry: EffectEntry, form: WrapForm = {}): AssemblyDef {
  const cache = form.legacy ? legacyDefs : (form.wet ?? WET_DRAWER_FORM) === WET_DRAWER_FORM ? catalogDefs : null;
  let def = cache?.get(entry);
  if (!def) {
    const p: Patch = { version: 2, name: 'scratch', modules: [], cables: [] };
    let e: AssemblyInst;
    if ('type' in entry.source) {
      const m = addModule(p, DEFS[entry.source.type], 0, 0);
      const kind = LEGACY_KIND[m.type];
      if (kind === 'drive') Object.assign(m.params, { drive: 1, level: 1 });
      if (kind === 'delay') Object.assign(m.params, { length: 500, rate: 0 });
      e = wrapEffect(p, { module: m.id }, entry.mode, entry.name, form);
    } else {
      const a = insertAssembly(p, DEFS, structuredClone(entry.source.def), 0, 0);
      e = wrapEffect(p, { assembly: a.id }, entry.mode, entry.name, form);
    }
    def = toDef(p, e);
    cache?.set(entry, def);
  }
  return structuredClone(def);
}

/** what convertLegacyBus makes of a D-1010 stage of this kind, as a saved assembly (presets of converted patches key on it) */
export function legacyEffectDef(kind: FxStageKind): AssemblyDef {
  const type = kind === 'drive' ? 'shape' : kind;
  return catalogEffectDef(EFFECT_CATALOG.find((e) => 'type' in e.source && e.source.type === type)!, { legacy: true });
}

/** a Drive's or an Overdrive's drawer form (#1513): its name, `legacy` for the 1.26 one, its definition with the dc row
 *  and as cards made before the row have it (`before`: the 1.26 form as catalogEffectDef and convertLegacyBus make it) */
export interface DcForm { name: string; legacy: boolean; def: AssemblyDef; before: AssemblyDef }
let dcForms: DcForm[] | undefined;
/** the drawer forms of the catalog's effects with `dc`, each in its 1.27 and its 1.26 form */
export function dcEffectForms(): DcForm[] {
  dcForms ??= EFFECT_CATALOG.filter((e) => e.dc).flatMap((e) => [false, true].map((legacy): DcForm => {
    const made = catalogEffectDef(e, { legacy });
    return legacy ? { name: e.name, legacy, def: defWithDcRow(made)!, before: made } : { name: e.name, legacy, def: made, before: defWithoutDcRow(made)! };
  }));
  return dcForms;
}

/**
 * Give `p`'s drawer Drives and Overdrives made before the dc row (#1513: each the structure of a dcEffectForms `before`)
 * the row, every switch as it was, so it plays as before; whether it gave any. The factory build does it to the drawers
 * it converts from the master FX bus (factory-bank.ts), so every factory drawer Drive has the row.
 */
export function addDcRows(p: Patch): boolean {
  const before = new Set(dcEffectForms().map((f) => defStructure(f.before)));
  let added = false;
  for (const d of drawers(p)) for (const e of effectsOf(p, d)) if (before.has(structureOf(p, e))) added = addDcRow(p, e) || added;
  return added;
}

/** a copy of `p` with addDcRows' rows; null when it has no card for them. What a sound saved with a drawer Drive from
 *  before the row takes to meet a factory slot whose Drive has it (preset-fit.ts bringToSlot) */
export function withDcRows(p: Patch): Patch | null {
  const out = structuredClone(p);
  return addDcRows(out) ? out : null;
}

/** structure `now` is structure `was` given addDcRows' row: a drawer Drive or Overdrive from before the row, as a binary
 *  it was read back from keeps it, that withDcRows has given the row since (preset-fit.ts deviceStructures) */
export function dcRowAdded(was: string, now: string): boolean {
  return dcEffectForms().some((f) => defStructure(f.before) === was && defStructure(f.def) === now);
}

/** a 1.26 drawer Reverb (the helper form: dry at unity, the wet × Mix added), unlike a new one that crossfades: its card
 *  says "classic mix" */
export function classicMix(p: Patch, e: AssemblyInst): boolean {
  const type = (id: number): string | undefined => moduleById(p, id)?.type;
  return !!e.chain?.helpers?.some((id) => type(id) === 'scale') && e.modules.some((id) => type(id) === 'reverb');
}

/** the endpoints of an effect's chain input / output on a channel (a jack's `also` included) */
export const chainIns = (e: AssemblyInst, ch: Channel): Target[] => targetsOf(e.inputs[e.chain!.ins[ch]]);
export const chainOuts = (e: AssemblyInst, ch: Channel): Target[] => targetsOf(e.outputs[e.chain!.outs[ch]]);

/** the endpoints an instrument drawer's tap on a channel stands for: its instrument's jack, with that jack's `also` */
function tapEnds(p: Patch, d: AssemblyInst, ch: Channel): Target[] {
  const t = d.drawer!.taps![ch];
  const owner = parentOf(p, d.id);
  const ref = owner && findRef(owner, 'out', t.module, t.port);
  return ref ? targetsOf(ref) : [{ module: t.module, port: t.port }];
}

const outputModule = (p: Patch): ModuleInst | undefined => {
  const outs = p.modules.filter((m) => m.type === 'output');
  return outs.length === 1 ? outs[0] : undefined;
};

/**
 * Where an instrument's sound after its FX comes out on a channel: the last effect's chain output, or the tap while the
 * drawer is empty. Cables "from the instrument's out L / R" are made from these. None: the instrument has no drawer.
 */
export function drawerOutput(p: Patch, instrumentId: number, ch: Channel): Endpoint[] {
  const d = drawerOf(p, instrumentId);
  if (!d?.drawer?.taps) return [];
  const fx = effectsOf(p, d);
  return fx.length ? chainOuts(fx[fx.length - 1], ch) : tapEnds(p, d, ch);
}

const has = (list: readonly Endpoint[], e: Endpoint): boolean => list.some((x) => sameEnd(x, e));

/**
 * Why a new cable may not use this jack (`dir`: whether the endpoint is an input or an output), or null. The chain's
 * jacks belong to the editor: an effect's chain input while it is in a drawer, an effect's chain output except the last
 * one of an instrument's drawer (that is the drawer's output), and an instrument's tapped outputs while its drawer holds
 * effects. Modulation inputs of effects in a drawer stay ordinary; so do the Output's inputs (rewire takes a new source
 * there into the Output drawer).
 */
export function chainJackProblem(p: Patch, end: Endpoint, dir: 'in' | 'out'): string | null {
  for (const d of drawers(p)) {
    const owner = ownerOf(p, d);
    const whose = owner === 'output' ? 'the Output' : `${owner.label}'s`;
    const fx = effectsOf(p, d);
    const why = `This jack is part of ${whose} FX chain: drag the effect out of the drawer, or cable the drawer's output instead.`;
    for (const [k, e] of fx.entries()) {
      if (dir === 'in' && (has(chainIns(e, 0), end) || has(chainIns(e, 1), end))) return why;
      if (dir === 'out' && (has(chainOuts(e, 0), end) || has(chainOuts(e, 1), end)) && (owner === 'output' || k < fx.length - 1)) {
        return owner === 'output' ? `This jack is part of the Output FX chain: drag the effect out of the drawer to cable it.` : why;
      }
    }
    if (dir === 'out' && owner !== 'output' && fx.length && (has(tapEnds(p, d, 0), end) || has(tapEnds(p, d, 1), end)))
      return `This jack feeds ${owner.label}'s FX drawer: cable the drawer's output instead.`;
  }
  return null;
}

/** why a new cable from `from` to `to` would break an FX chain, or null: either jack is the chain's (chainJackProblem), or
 *  it would take a drawer's output back into its own instrument */
export function chainCableProblem(p: Patch, from: Endpoint, to: Endpoint): string | null {
  const why = chainJackProblem(p, from, 'out') ?? chainJackProblem(p, to, 'in');
  if (why) return why;
  for (const d of drawers(p)) {
    const owner = ownerOf(p, d);
    if (owner === 'output') continue;
    const outs = [...drawerOutput(p, owner.id, 0), ...drawerOutput(p, owner.id, 1)];
    if (has(outs, from) && allModules(p, owner).includes(to.module)) return `${owner.label}'s FX drawer output cannot go back into ${owner.label}.`;
  }
  return null;
}

// ---- the chain's cables ----

/** the chain's ends before an edit: what feeds it per channel, and where its output goes per channel */
interface Ends { sources: Endpoint[][]; dests: Endpoint[][] }

const key = (e: Endpoint): string => `${e.module}:${e.port}`;
const addOnce = (list: Endpoint[], e: Endpoint): void => { if (!has(list, e)) list.push({ module: e.module, port: e.port }); };

/** the cables of a drawer's chain (the editor's): into an effect's chain input from outside that effect; from a tap or an
 *  effect's chain output to outside the instrument (an instrument drawer); into the Output's l / r, and from an effect's
 *  chain output to outside that effect (the Output drawer) */
function chainCables(p: Patch, d: AssemblyInst): Cable[] {
  const fx = effectsOf(p, d);
  const members = new Map(fx.map((e) => [e, new Set(allModules(p, e))]));
  const ins = fx.map((e) => ({ e, ends: [...chainIns(e, 0), ...chainIns(e, 1)] }));
  const outs = fx.flatMap((e) => [...chainOuts(e, 0), ...chainOuts(e, 1)].map((x) => ({ e, x })));
  const intoChain = (c: Cable): boolean => ins.some(({ e, ends }) => has(ends, c.to) && !members.get(e)!.has(c.from.module));
  const owner = ownerOf(p, d);
  if (owner === 'output') {
    const out = outputModule(p);
    return p.cables.filter((c) => intoChain(c) || (out && c.to.module === out.id && (c.to.port === 'l' || c.to.port === 'r')) ||
      outs.some(({ e, x }) => sameEnd(x, c.from) && !members.get(e)!.has(c.to.module)));
  }
  const region = new Set(allModules(p, owner));
  const from = [...tapEnds(p, d, 0), ...tapEnds(p, d, 1), ...outs.map(({ x }) => x)];
  return p.cables.filter((c) => intoChain(c) || (has(from, c.from) && !region.has(c.to.module)));
}

/** a drawer's ends as its cables show them now (see the invariant in rewire) */
function endsOf(p: Patch, d: AssemblyInst): Ends {
  const fx = effectsOf(p, d);
  const cables = chainCables(p, d);
  const owner = ownerOf(p, d);
  if (owner === 'output') {
    const out = outputModule(p);
    if (!out) return { sources: [[], []], dests: [[], []] };
    const region = new Set(allModules(p, d));
    const sources: Endpoint[][] = [[], []];
    for (const c of cables) {
      if (region.has(c.from.module)) continue;
      if (c.to.module === out.id) addOnce(sources[sideOf(c) ?? (c.to.port === 'r' ? 1 : 0)], c.from);
      else for (const ch of [0, 1] as const) if ((sideOf(c) ?? ch) === ch && fx.some((e) => has(chainIns(e, ch), c.to))) addOnce(sources[ch], c.from);
    }
    if (!sources[1].length) sources[1] = [...sources[0]];
    return { sources, dests: [[{ module: out.id, port: 'l' }], [{ module: out.id, port: 'r' }]] };
  }
  const region = new Set(allModules(p, owner));
  const fromCh: Endpoint[][] = [0, 1].map((ch) => [...tapEnds(p, d, ch as Channel), ...fx.flatMap((e) => chainOuts(e, ch as Channel))]);
  const dests: Endpoint[][] = [[], []];
  for (const c of cables) {
    if (region.has(c.to.module)) continue;
    const l = has(fromCh[0], c.from), r = has(fromCh[1], c.from);
    if (!l && !r) continue;
    addOnce(dests[l && r ? sideOf(c) ?? (c.to.port === 'r' ? 1 : 0) : l ? 0 : 1], c.to);
  }
  // a mono instrument cabled only into the Output's l: its R side is the Output's r (applyChain leaves it free: r plays l)
  const out = outputModule(p);
  const taps = d.drawer!.taps!;
  if (out && !dests[1].length && sameEnd(taps[0], taps[1]) && has(dests[0], { module: out.id, port: 'l' }) &&
      !p.cables.some((c) => c.to.module === out.id && c.to.port === 'r'))
    dests[1].push({ module: out.id, port: 'r' });
  return { sources: [tapEnds(p, d, 0), tapEnds(p, d, 1)], dests };
}

/** the channel a side cable carries (Cable.side), undefined for a whole one */
const sideOf = (c: Cable): Channel | undefined => (c.side ? (c.side === 'r' ? 1 : 0) : undefined);
/** two lists of endpoints are the same jacks (both channels of a one-module stereo effect's jack) */
const sameEnds = (a: readonly Endpoint[], b: readonly Endpoint[]): boolean => a.length === b.length && a.every((x) => has(b, x));

/** `t` is the right jack (`r`) of an input pair (the Output's l / r, an effect's in / r) whose left jack is in `left` */
function pairRight(p: Patch, t: Endpoint, left: readonly Endpoint[]): boolean {
  const type = moduleById(p, t.module)?.type ?? '';
  return t.port === 'r' && !!PAIR_LEFT[type] && has(left, { module: t.module, port: PAIR_LEFT[type] });
}

/**
 * Make a drawer's chain cables what the invariant wants from `ends`, touching no cable that already is right. Where a
 * one-module stereo effect meets its neighbours (#1141) the cables are side cables (Cable.side), so stereo never collapses
 * to mono: into its jack (both channels one jack) two different sides join (L 'l', R 'r'); out of it into two jacks it
 * splits (L 'l', R 'r'). A source on both sides (a stereo pair's correction, a wet return), or one source for both (mono
 * into both copies, stereo into stereo), is a whole cable, as is a jack that takes both sides. One source set for both
 * sides into a jack pair (an effect's `in` / `r`, the Output's `l` / `r`) feeds the left jack only: with `r` free the
 * effect plays its mono path and its `r` out is its `out`, the Output plays `l` on both sides (the jack-pair rule), with
 * half the cables (a 909's eleven voices would otherwise go in twice). Saved cables stay until an edit rewires the drawer.
 * A stereo effect whose ST was switched off hears both sides summed, as any jack fed twice.
 */
function applyChain(p: Patch, d: AssemblyInst, ends: Ends): void {
  const want: Cable[] = [];
  const link = (from: Endpoint[], to: Endpoint[], side?: Cable['side']): void => {
    for (const f of from) for (const t of to) if (!want.some((c) => sameEnd(c.from, f) && sameEnd(c.to, t))) want.push({ from: { ...f }, to: { ...t }, ...(side ? { side } : {}) });
  };
  const stereo = (list: Endpoint[]): boolean => list.length > 0 && list.every((e) => stereoModule(p, e.module));
  const step = (from: Endpoint[][], to: Endpoint[][]): void => {
    if (sameEnds(to[0], to[1]) && stereo(to[0]) && !sameEnds(from[0], from[1])) {
      for (const f of from[0]) link([f], to[0], has(from[1], f) ? undefined : 'l');
      link(from[1].filter((f) => !has(from[0], f)), to[0], 'r');
    } else if (sameEnds(from[0], from[1]) && stereo(from[0]) && !sameEnds(to[0], to[1])) {
      for (const t of to[0]) link(from[0], [t], has(to[1], t) ? undefined : 'l');
      link(from[1], to[1].filter((t) => !has(to[0], t)), 'r');
    } else {
      link(from[0], to[0]);
      link(from[1], sameEnds(from[0], from[1]) ? to[1].filter((t) => !pairRight(p, t, to[0])) : to[1]);
    }
  };
  let prev = ends.sources;
  for (const e of effectsOf(p, d)) {
    step(prev, [chainIns(e, 0), chainIns(e, 1)]);
    prev = [chainOuts(e, 0), chainOuts(e, 1)];
  }
  step(prev, ends.dests);
  const id = (c: Cable): string => `${key(c.from)}>${key(c.to)}${c.side ?? ''}`;
  const wanted = new Set(want.map(id));
  for (const c of chainCables(p, d)) if (!wanted.has(id(c))) disconnect(p, c);
  for (const c of want) connect(p, DEFS, c.from, c.to, c.side);
}

/**
 * Make a drawer's cables follow its chain, for each channel: an instrument's drawer: tap → E1 in, Ek out → Ek+1 in, En out
 * → the drawer's destinations (where the chain's end went, outside the instrument); empty: tap → destinations. The Output
 * drawer: its sources (what fed the Output's l / r from outside the drawer; the right side takes the left's when it had
 * none) → E1 in, ..., En out → the Output's l / r; empty: sources → l / r. A jack's `also` endpoints all connect.
 */
export function rewire(p: Patch, drawer: AssemblyInst): void {
  applyChain(p, drawer, endsOf(p, drawer));
}

// ---- editing drawers ----

const nextId = (p: Patch): number => assembliesOf(p).reduce((m, a) => Math.max(m, a.id), 0) + 1;
const kindOf = (m: ModuleInst | undefined, dir: 'in' | 'out', port: string): string | undefined =>
  m && (dir === 'in' ? DEFS[m.type]?.inputs : DEFS[m.type]?.outputs)?.find((q) => q.name === port)?.kind;
const moduleById = (p: Patch, id: number): ModuleInst | undefined => p.modules.find((m) => m.id === id);

/**
 * Give an instrument (a top-level assembly) its FX drawer, or the patch its Output drawer; an existing one is returned.
 * An instrument's drawer taps the outputs it has cabled to the Output (l, r), else its first two audio outputs, else its
 * one (both sides). Throws when there is nothing to tap.
 */
export function addDrawer(p: Patch, owner: number | 'output'): AssemblyInst {
  if (owner === 'output') {
    const had = outputDrawer(p);
    if (had) return had;
    const out = outputModule(p);
    if (!out) throw new Error('The Output drawer needs the patch\'s Output.');
    const d: AssemblyInst = { v: 1, id: nextId(p), name: 'Output FX', label: 'Output FX', x: out.x, y: out.y, open: false, modules: [], inputs: [], outputs: [], params: [], drawer: {} };
    p.assemblies = [...assembliesOf(p), d];
    rewire(p, d);
    return d;
  }
  const inst = assemblyById(p, owner);
  if (!inst || parentOf(p, inst.id) || inst.drawer || inst.chain) throw new Error('Only an instrument on the canvas has an FX drawer.');
  const had = drawerOf(p, owner);
  if (had) return had;
  const audio = inst.outputs.filter((r) => kindOf(moduleById(p, r.module), 'out', r.port) === 'audio');
  const out = outputModule(p);
  const cabled = (port: 'l' | 'r'): PortRef | undefined => inst.outputs.find((r) => p.cables.some((c) => has(targetsOf(r), c.from) && c.to.module === out?.id && c.to.port === port));
  const l = cabled('l') ?? audio[0];
  const r = (cabled('l') ? cabled('r') ?? cabled('l') : audio[1] ?? audio[0])!;
  if (!l) throw new Error(`${inst.label} has no audio output for an FX drawer.`);
  const d: AssemblyInst = {
    v: 1, id: nextId(p), name: 'FX', label: `${inst.label} FX`, x: inst.x, y: inst.y, open: false, modules: [], inputs: [], outputs: [], params: [],
    drawer: { taps: [{ module: l.module, port: l.port }, { module: r.module, port: r.port }] },
  };
  p.assemblies = [...assembliesOf(p), d];
  inst.children = [...(inst.children ?? []), d.id];
  rewire(p, d);
  return d;
}

/**
 * Take an empty drawer away (D-1348): the patch is again the same instrument (or Output) with no drawer. The chain's
 * cables already run tap → destinations; the Output's `r` that the drawer freed for a mono sound (applyChain: the jack
 * pair plays `l` on both sides) gets its cable back beside the `l` one, as a sound into the Output is cabled without a
 * drawer. Throws for a drawer that holds effects.
 */
export function removeDrawer(p: Patch, drawerId: number): void {
  const d = assemblyById(p, drawerId);
  if (!d?.drawer) throw new Error('That is not an FX drawer.');
  if (effectsOf(p, d).length) throw new Error('Take the effects out of the drawer first.');
  const owner = ownerOf(p, d);
  const out = outputModule(p);
  const taps = d.drawer.taps;
  if (out && !p.cables.some((c) => c.to.module === out.id && c.to.port === 'r') && (owner === 'output' || (taps && sameEnd(taps[0], taps[1])))) {
    const from = owner === 'output' ? null : tapEnds(p, d, 0);
    for (const c of [...p.cables]) {
      if (c.to.module !== out.id || c.to.port !== 'l' || c.side || (from && !has(from, c.from))) continue;
      p.cables.splice(p.cables.indexOf(c) + 1, 0, { from: { ...c.from }, to: { module: out.id, port: 'r' } });
    }
  }
  if (owner !== 'output') {
    const rest = (owner.children ?? []).filter((id) => id !== d.id);
    if (rest.length) owner.children = rest;
    else delete owner.children;
  }
  p.assemblies = assembliesOf(p).filter((a) => a !== d);
}

/** take every cable off an effect's chain jacks that runs to or from outside it (its modulation cables stay) */
function unplug(p: Patch, e: AssemblyInst): void {
  const members = new Set(allModules(p, e));
  const ins = [...chainIns(e, 0), ...chainIns(e, 1)];
  const outs = [...chainOuts(e, 0), ...chainOuts(e, 1)];
  p.cables = p.cables.filter((c) => !(has(ins, c.to) && !members.has(c.from.module)) && !(has(outs, c.from) && !members.has(c.to.module)));
}

/** put an effect at `at` in a drawer's children (the end when out of range) */
function place(d: AssemblyInst, id: number, at?: number): void {
  const rest = (d.children ?? []).filter((x) => x !== id);
  rest.splice(at === undefined || at < 0 || at > rest.length ? rest.length : at, 0, id);
  d.children = rest;
}

/**
 * Put an effect into a drawer at `at` (default: the end) and rewire. The effect is a module or an assembly of the patch
 * (it leaves where it was: its former audio cables go, its modulation cables stay; a drawer it was in closes the gap),
 * a saved assembly or a catalog module type (made new). Plain modules and assemblies without `chain` are wrapped first
 * (wrapEffect). Returns the effect.
 */
export function insertEffect(p: Patch, drawer: AssemblyInst, effect: EffectSource, at?: number, mode?: ChainMode): AssemblyInst {
  if (!drawer.drawer) throw new Error(`"${drawer.label}" is no FX drawer.`);
  const owner = ownerOf(p, drawer);
  const where = owner === 'output' ? drawer : owner;
  let e: AssemblyInst;
  let extra: Ends = { sources: [[], []], dests: [[], []] };
  if ('def' in effect) {
    const made = insertAssembly(p, DEFS, structuredClone(effect.def), where.x, where.y);
    e = made.chain ? made : wrapEffect(p, { assembly: made.id }, mode);
  } else if ('type' in effect) {
    const entry = EFFECT_CATALOG.find((x) => 'type' in x.source && x.source.type === effect.type);
    if (!entry) throw new Error(`A ${DEFS[effect.type]?.label ?? effect.type} is no audio effect: it cannot go in an FX drawer.`);
    e = insertAssembly(p, DEFS, catalogEffectDef(entry), where.x, where.y);
  } else if ('module' in effect) {
    const host = assemblyOf(p, effect.module);
    if (host) removeMember(p, host, effect.module);
    const m = moduleById(p, effect.module);
    const ports = m && audioPorts(p, { module: m });
    if (ports) extra = inLine(p, drawer, ports, new Set([effect.module]));
    e = wrapEffect(p, { module: effect.module });
  } else {
    const a = assemblyById(p, effect.assembly);
    if (!a || a.drawer) throw new Error('That is no effect.');
    const from = drawerOfEffect(p, a.id);
    if (from === drawer) {
      moveEffect(p, drawer, a.id, at ?? effectsOf(p, drawer).length - 1);
      return a;
    }
    if (from) leave(p, from, a);
    else if (parentOf(p, a.id)) removeChild(p, parentOf(p, a.id)!, a.id);
    const ports = a.chain ? { input: [...chainIns(a, 0), ...chainIns(a, 1)], outputs: [chainOuts(a, 0), chainOuts(a, 1)] } : audioPorts(p, { assembly: a });
    if (ports && !from) extra = inLine(p, drawer, ports, new Set(allModules(p, a)));
    if (a.chain) {
      unplug(p, a);
      e = a;
    } else e = wrapEffect(p, { assembly: a.id }, mode);
  }
  const ends = endsOf(p, drawer);
  for (const ch of [0, 1] as const) {
    for (const s of extra.sources[ch]) addOnce(ends.sources[ch], s);
    for (const t of extra.dests[ch]) addOnce(ends.dests[ch], t);
  }
  // its card's name (#1298): its own, numbered only when another effect of this drawer already has it ("Smear",
  // "Smear 2"); cards elsewhere in the patch do not count, and the number comes from what the drawer holds now, so an
  // add that was undone leaves none behind
  e.label = uniqueLabel(effectsOf(p, drawer).filter((x) => x.id !== e.id).map((x) => x.label), ownName(e));
  addChild(p, drawer, e.id);
  place(drawer, e.id, at);
  applyChain(p, drawer, ends);
  return e;
}

/** an effect's own name: its label, less a number it took only because another card had the same name ("Smear 2" of an
 *  effect named "Smear"); a name the user gave it stays */
function ownName(a: AssemblyInst): string {
  const label = a.label || a.name;
  const n = label.startsWith(`${a.name} `) ? label.slice(a.name.length + 1) : '';
  return /^\d+$/.test(n) ? a.name : label;
}

/**
 * What a canvas effect did in line with a drawer's sound, kept when it moves into that drawer (so the sound never stops):
 * one fed by an instrument drawer's output hands its destinations to the drawer; one feeding the Output hands what fed it
 * to the Output drawer.
 */
function inLine(p: Patch, d: AssemblyInst, ports: { input: Endpoint[]; outputs: Endpoint[][] }, inside: Set<number>): Ends {
  const extra: Ends = { sources: [[], []], dests: [[], []] };
  const owner = ownerOf(p, d);
  if (owner !== 'output') {
    const end = [...drawerOutput(p, owner.id, 0), ...drawerOutput(p, owner.id, 1)];
    if (!p.cables.some((c) => has(ports.input, c.to) && has(end, c.from))) return extra;
    ports.outputs.forEach((list, k) => {
      for (const c of p.cables) if (has(list, c.from) && !inside.has(c.to.module))
        addOnce(extra.dests[ports.outputs.length > 1 ? Math.min(k, 1) : c.to.port === 'r' ? 1 : 0], c.to);
    });
    return extra;
  }
  const out = outputModule(p);
  if (!out || !p.cables.some((c) => has(ports.outputs.flat(), c.from) && c.to.module === out.id)) return extra;
  for (const c of p.cables) if (has(ports.input, c.to) && !inside.has(c.from.module)) for (const ch of [0, 1] as const) addOnce(extra.sources[ch], c.from);
  return extra;
}

/** an effect leaves its drawer: it becomes top level with nothing on its chain jacks, and the chain closes the gap */
function leave(p: Patch, d: AssemblyInst, e: AssemblyInst): void {
  const ends = endsOf(p, d);
  unplug(p, e);
  removeChild(p, d, e.id);
  applyChain(p, d, ends);
}

/** move an effect to position `to` in its drawer's chain and rewire */
export function moveEffect(p: Patch, drawer: AssemblyInst, effectId: number, to: number): void {
  if (!drawer.children?.includes(effectId)) return;
  const ends = endsOf(p, drawer);
  place(drawer, effectId, Math.max(0, to));
  applyChain(p, drawer, ends);
}

/** drag an effect out of its drawer onto the canvas at (x, y): an ordinary top-level effect, nothing on its chain jacks;
 *  the chain closes the gap */
export function takeOut(p: Patch, effectId: number, x: number, y: number): void {
  const e = assemblyById(p, effectId);
  const d = e && drawerOfEffect(p, effectId);
  if (!e || !d) return;
  leave(p, d, e);
  moveAssembly(p, e, x - e.x, y - e.y);
}

/** delete an effect with its modules; the chain (if it was in a drawer) closes the gap */
export function removeEffect(p: Patch, effectId: number): void {
  const d = drawerOfEffect(p, effectId);
  const ends = d && endsOf(p, d);
  deleteAssembly(p, effectId);
  if (d && ends) applyChain(p, d, ends);
}

/** the D-1010 bus of an old patch as an FX drawer (fx-legacy.ts; validatePatch does it on open) */
export const convertLegacyBus = (p: Patch): Patch => convertBus(p, DEFS);

/** a D-1010 stage's card name */
export const legacyStageName = (kind: FxStageKind): string => kind[0].toUpperCase() + kind.slice(1);

/** promote a D-1010 stage's rows onto a card (one row per control, both channels tied), labelled as the stage's card had them */
export function promoteLegacyRows(p: Patch, a: AssemblyInst, rows: RowTarget[][], kind: FxStageKind): void {
  rows.forEach((targets, i) => {
    for (const t of targets) promote(a, t.module, t.param, p);
    for (const t of targets.slice(1)) mergeRows(p, a, DEFS, targets[0], t);
    a.params.find((r) => r.module === targets[0].module && r.param === targets[0].param)!.label = LEGACY_STAGE_ROWS[kind][i];
  });
}

const STAGE_KINDS: readonly FxStageKind[] = ['drive', 'chorus', 'delay', 'reverb'];

/**
 * An old binary's master FX bus (formats 55..65: each stage's kind, 0 drive to 3 reverb, and its target modules) over the
 * plain card that holds its modules: the card becomes the D-1010 bus (its stages its children, as the editor wrote it) and
 * convertLegacyBus turns that into FX drawers, as opening such a patch's JSON does. Null when the card is not exactly that bus.
 */
export function restoreLegacyBus(src: Patch, stages: readonly { kind: number; targets: readonly number[] }[]): Patch | null {
  const p = structuredClone(src);
  const kinds = stages.map((s) => STAGE_KINDS[s.kind]);
  const card = assembliesOf(p).find((a) => !parentOf(p, a.id) && !a.children?.length && stages.every((s) => s.targets.every((id) => a.modules.includes(id))));
  if (!card || !stages.length || kinds.some((k) => !k)) return null;
  const targets = new Set(stages.flatMap((s) => s.targets));
  // the root's own members: the Chorus / Delay corrections (fed by those stages' targets), the rest the Reverb's helpers
  const corrections = card.modules.filter((id) => !targets.has(id) && p.cables.some((c) => c.to.module === id && c.to.port === 'a' &&
    stages.some((s, i) => (kinds[i] === 'chorus' || kinds[i] === 'delay') && s.targets.includes(c.from.module))));
  const helpers = card.modules.filter((id) => !targets.has(id) && !corrections.includes(id));
  const typeOf = (id: number): string | undefined => p.modules.find((m) => m.id === id)?.type;
  try {
    const built = stages.map((s, i) => {
      const kind = kinds[i];
      const rows = kind === 'reverb'
        ? LEGACY_STAGE_ROWS.reverb.map((param) => [param === 'mix' ? { module: helpers.find((id) => typeOf(id) === 'macro')!, param: 'value' } : { module: s.targets[0], param }])
        : LEGACY_STAGE_ROWS[kind].map((param) => s.targets.map((module) => ({ module, param })));
      const a = makeAssembly(p, kind === 'reverb' ? [...s.targets, ...helpers] : [...s.targets], legacyStageName(kind));
      promoteLegacyRows(p, a, rows, kind);
      const inputs = kind === 'reverb' ? helpers.filter((id) => typeOf(id) === 'scale') : s.targets;
      for (const id of inputs) exposePort(a, 'in', id, 'in');
      if (s.targets.every((id) => p.modules.find((m) => m.id === id)!.bypass)) Object.assign(a, { bypass: true, kept: [] });
      return { kind, rows };
    });
    card.params = [];
    for (const s of built) {
      promoteLegacyRows(p, card, s.rows, s.kind);
      card.params.find((r) => r.module === s.rows[0][0].module)!.head = legacyStageName(s.kind);
    }
  } catch {
    return null;
  }
  return fxBusOf(p, DEFS) ? convertBus(p, DEFS) : null;
}

// ---- wrapping: a plain module or a mono assembly as a stereo effect ----

/** the parameters a wrapped module's card shows: the D-1010 stage's for its legacy types, else every one its card has */
const moduleRowNames = (type: string): string[] =>
  LEGACY_KIND[type] ? [...LEGACY_STAGE_ROWS[LEGACY_KIND[type]]] : DEFS[type].params.filter((pd) => !pd.onScreen && !pd.screen).map((pd) => pd.name);

/** a copy of a module beside it: the same values, matrix and switch */
function twinModule(p: Patch, m: ModuleInst): ModuleInst {
  const b = addModule(p, DEFS[m.type], m.x, m.y + 280);
  b.params = structuredClone(m.params);
  for (const k of ['att', 'map', 'range', 'inputMap', 'paramsB', 'mutateLock'] as const) if (m[k]) (b as unknown as Record<string, unknown>)[k] = structuredClone(m[k]);
  if (m.bypass) b.bypass = true;
  return b;
}

const math = (p: Patch, x: number, y: number, ka: number, kb: number): ModuleInst => {
  const m = addModule(p, DEFS.math, x, y);
  Object.assign(m.params, { ka, kb, off: 0 });
  return m;
};
const wire = (p: Patch, from: Endpoint, to: Endpoint): void => { connect(p, DEFS, from, to); };
const ref = (ends: Endpoint[], label: string): PortRef =>
  ({ module: ends[0].module, port: ends[0].port, label, ...(ends.length > 1 ? { also: ends.slice(1).map((e) => ({ module: e.module, port: e.port })) } : {}) });

/** the correction of a stereo pair (C = .25 (Ar + Bl - Al - Br); out L = Al + C, out R = Br + C): a Math cabled from the
 *  pair's outputs [A first, A second] and [B first, B second]; returns it and the outputs [L, R] */
function correction(p: Patch, a: Endpoint[][], b: Endpoint[][], x: number, y: number): { helper: ModuleInst; outs: Endpoint[][] } {
  const helper = math(p, x, y, 0.25, 0.25);
  for (const e of [...a[1], ...b[0]]) wire(p, e, { module: helper.id, port: 'a' });
  for (const e of [...a[0], ...b[1]]) wire(p, e, { module: helper.id, port: 'b' });
  const sub = { module: helper.id, port: 'sub' };
  return { helper, outs: [[...a[0], sub], [...b[1], sub]] };
}

/** a wet effect's mix around a mono kernel fed `into`: the dry scales (L, R), the send (their mean) and what `wet` adds
 *  (the return); returns the new modules and the outputs [L, R] */
function wetMix(p: Patch, into: Endpoint[], x: number, y: number, wet: (send: ModuleInst) => { ret: ModuleInst[]; out: Endpoint }) {
  const dry = [0, 1].map((ch) => addModule(p, DEFS.scale, x, y + (ch + 1) * 280));
  const send = math(p, x, y + 840, 0.5, 0.5);
  dry.forEach((m, ch) => wire(p, { module: m.id, port: 'out' }, { module: send.id, port: ch ? 'b' : 'a' }));
  for (const t of into) wire(p, { module: send.id, port: 'add' }, t);
  const { ret, out } = wet(send);
  return { dry, send, ret, outs: dry.map((m) => [{ module: m.id, port: 'out' }, out]) };
}

/** inputs a wrapper shows that feed the same jack on both copies of a pair become one jack feeding both */
function tieTwins(a: AssemblyInst, twin: Map<number, number>): void {
  if (!twin.size || !a.chain) return;
  const chainRefs = a.chain.ins.map((i) => a.inputs[i]);
  const gone = new Set<PortRef>();
  for (const r of a.inputs) {
    const t = twin.get(r.module);
    if (t === undefined || chainRefs.includes(r) || gone.has(r)) continue;
    const other = a.inputs.find((x) => x !== r && !chainRefs.includes(x) && !gone.has(x) && x.module === t && x.port === r.port);
    if (!other) continue;
    r.also = [...(r.also ?? []), ...targetsOf(other)];
    gone.add(other);
  }
  a.inputs = a.inputs.filter((x) => !gone.has(x));
  a.chain.ins = [a.inputs.indexOf(chainRefs[0]), a.inputs.indexOf(chainRefs[1])];
}

/** a module's or an assembly's audio input and outputs (their first audio ones; an assembly without an audio input kind
 *  offers its first control input, D-1436, and without an audio output kind its first output) */
function audioPorts(p: Patch, src: { module: ModuleInst } | { assembly: AssemblyInst }): { input: Endpoint[]; outputs: Endpoint[][] } | null {
  if ('module' in src) {
    const d = DEFS[src.module.type];
    const input = d.inputs.find((q) => q.kind === 'audio')?.name;
    const outs = d.outputs.filter((q) => q.kind === 'audio').map((q) => q.name);
    if (!input || !outs.length) return null;
    return { input: [{ module: src.module.id, port: input }], outputs: outs.map((port) => [{ module: src.module.id, port }]) };
  }
  const a = src.assembly;
  const kind = (dir: 'in' | 'out', want: string) => (r: PortRef): boolean => kindOf(moduleById(p, r.module), dir, r.port) === want;
  const input = a.inputs.find(kind('in', 'audio')) ?? a.inputs.find(kind('in', 'control'));
  const outs = a.outputs.filter(kind('out', 'audio'));
  const outputs = outs.length ? outs : a.outputs.slice(0, 1);
  if (!input || !outputs.length) return null;
  return { input: targetsOf(input), outputs: outputs.map(targetsOf) };
}

/** a jack read as a right side by its label ("in R", "R", "Right out") */
const rightSide = (r: PortRef): boolean => /(^|[^a-z])(r|right)([^a-z]|$)/i.test(r.label);

/** an assembly's audio inputs and outputs (an input or an output of control kind counts when it has no audio one: a Math
 *  takes the sound in, or sums bands, D-1436; gate, keys and clock jacks never count), a pair labelled right then left put
 *  in L / R order */
function audioJacks(p: Patch, a: AssemblyInst): { ins: PortRef[]; outs: PortRef[] } {
  const kind = (dir: 'in' | 'out', want: string) => (r: PortRef): boolean => kindOf(moduleById(p, r.module), dir, r.port) === want;
  const lr = (list: PortRef[]): PortRef[] => (list.length > 1 && rightSide(list[0]) && !rightSide(list[1]) ? [list[1], list[0], ...list.slice(2)] : list);
  const ins = a.inputs.filter(kind('in', 'audio')), outs = a.outputs.filter(kind('out', 'audio'));
  return { ins: lr(ins.length ? ins : a.inputs.filter(kind('in', 'control'))), outs: lr(outs.length ? outs : a.outputs.filter(kind('out', 'control'))) };
}

/**
 * How a top-level assembly can sit in an FX drawer, the first mode the one it takes unless told; a string says why it
 * cannot. A factory effect: its catalog mode. The user's own, from its audio jacks: two inputs and two outputs: stereo as
 * it is (its first two of each are L / R); one input: an L/R pair (two copies, one set of controls) or wet (a mono mix in,
 * its sound added to both sides), stereo first when it has two outputs (a pair with the correction, as the factory's
 * stereo effects). Already an effect (`chain`): stereo.
 */
export function effectModes(p: Patch, a: AssemblyInst): ChainMode[] | string {
  if (a.chain) return ['stereo'];
  const known = a.fxMode ? null : effectKind(a.name);
  if (known) return [known];
  const { ins, outs } = audioJacks(p, a);
  const name = a.label || a.name;
  if (!ins.length) return `"${name}" has no audio or control input, so it cannot go into an FX drawer.`;
  if (!outs.length) return `"${name}" has no audio or control output, so it cannot go into an FX drawer.`;
  if (ins.length > 1 && outs.length > 1) return ['stereo'];
  return outs.length > 1 ? ['stereo', 'wet'] : ['pair', 'wet'];
}

/**
 * Make a top-level module or assembly a stereo effect (an assembly with `chain`) in `mode` (default: the assembly's own
 * `fxMode`, else its catalog mode, else the first of effectModes), in `form` (WrapForm). The user's stereo assembly (two
 * audio inputs and outputs) becomes one as it is: its jacks are the chain's. A pair: one stereo module (#1141: its two
 * copies are the sides; an assembly's members all stereo when every one has a stereo mode); in the legacy form, or for an
 * assembly with a member that has none, a copy beside it (an assembly's copy made with toDef / insertAssembly), every row
 * of the card tied to the copy's, modulation cables into the original copied onto the copy; stereo with one input: a pair
 * with the correction Math; wet: the mix around it (a module's own mix moves to a Mix row), or for a Reverb in the
 * stereo-dry form the Reverb alone, the right side into its `r`. Its former audio cables go. Returns the effect (a wrapper
 * named `name`, else the catalog name).
 */
export function wrapEffect(p: Patch, target: { module: number } | { assembly: number }, mode?: ChainMode, name?: string, form: WrapForm = {}): AssemblyInst {
  if ('module' in target) {
    const m = moduleById(p, target.module);
    if (!m) throw new Error(`No module ${target.module}.`);
    const info = MODULE_EFFECTS[m.type];
    const ports = audioPorts(p, { module: m });
    if (!info || !ports) throw new Error(`A ${DEFS[m.type]?.label ?? m.type} is no audio effect: it cannot go in an FX drawer.`);
    const e = wrapModule(p, m, mode ?? info.mode, name ?? info.name ?? DEFS[m.type].label, ports, form, !!info.dc);
    if (info.dc && !form.legacy) addDcRow(p, e);
    return e;
  }
  const a = assemblyById(p, target.assembly);
  if (!a) throw new Error(`No assembly ${target.assembly}.`);
  if (a.chain) return a;
  const modes = effectModes(p, a);
  if (typeof modes === 'string') throw new Error(modes);
  const known = a.fxMode ? undefined : EFFECT_CATALOG.find((e) => 'def' in e.source && e.source.def.name === a.name);
  const chosen = mode ?? a.fxMode ?? modes[0];
  if (!known && chosen === 'stereo') {
    const jacks = audioJacks(p, a);
    if (jacks.ins.length > 1 && jacks.outs.length > 1) return chainAsIs(p, a, jacks);
  }
  const ports = audioPorts(p, { assembly: a });
  if (!ports) throw new Error(`"${a.label}" has no audio input and output: it cannot go in an FX drawer.`);
  const e = wrapAssembly(p, a, chosen, name ?? known?.name ?? ownName(a), ports, form, !!known?.dc);
  if (known?.dc && !form.legacy) addDcRow(p, e);
  return e;
}

/** the user's stereo assembly as an effect as it is: its first two audio inputs and outputs become the chain's L / R
 *  (nothing copied, nothing added: what the firmware already plays); its former audio cables on them go */
function chainAsIs(p: Patch, a: AssemblyInst, jacks: { ins: PortRef[]; outs: PortRef[] }): AssemblyInst {
  const [inL, inR] = jacks.ins, [outL, outR] = jacks.outs;
  cutAudio(p, new Set(allModules(p, a)), [...targetsOf(inL), ...targetsOf(inR)], [...targetsOf(outL), ...targetsOf(outR)]);
  a.chain = { ins: [a.inputs.indexOf(inL), a.inputs.indexOf(inR)], outs: [a.outputs.indexOf(outL), a.outputs.indexOf(outR)] };
  return a;
}

/** cut every cable into `input` and out of `outputs` from or to modules outside `inside` */
function cutAudio(p: Patch, inside: Set<number>, input: Endpoint[], outputs: Endpoint[]): void {
  p.cables = p.cables.filter((c) => !(has(input, c.to) && !inside.has(c.from.module)) && !(has(outputs, c.from) && !inside.has(c.to.module)));
}

/** `dc`: a stereo form turns the Waveshaper's DC filter on (#1469) */
function wrapModule(p: Patch, m: ModuleInst, mode: ChainMode, name: string, ports: { input: Endpoint[]; outputs: Endpoint[][] }, form: WrapForm, dc: boolean): AssemblyInst {
  cutAudio(p, new Set([m.id]), ports.input, ports.outputs.flat());
  const rows = moduleRowNames(m.type);
  const alone = (ins: Endpoint[][], outs: Endpoint[][]): AssemblyInst => {
    const a = makeAssembly(p, [m.id], name);
    a.params = rows.map((param) => ({ module: m.id, param, label: param }));
    return finish(p, a, ins, outs, [], !!m.bypass, new Map());
  };
  if (!form.legacy && mode === 'wet' && m.type === 'reverb' && (form.wet ?? WET_DRAWER_FORM) === 'stereo-dry')
    return alone([[{ module: m.id, port: 'in' }], [{ module: m.id, port: 'r' }]], [[{ module: m.id, port: 'out' }], [{ module: m.id, port: 'r' }]]);
  if (!form.legacy && mode === 'pair' && DEFS[m.type].stereo) {
    m.stereo = true;
    if (dc && m.type === 'shape') m.params.dc = 1;
    return alone([ports.input, ports.input], [ports.outputs[0], ports.outputs[0]]);
  }
  if (mode === 'wet') {
    const oldMix = m.params.mix;
    if (oldMix !== undefined) m.params.mix = 1;
    let mixMod: ModuleInst | undefined;
    const w = wetMix(p, ports.input, m.x, m.y, () => {
      mixMod = addModule(p, DEFS.macro, m.x, m.y + 1120);
      mixMod.params.value = oldMix ?? 1;
      const ret = math(p, m.x, m.y + 1400, 1, 1);
      for (const e of ports.outputs[0]) wire(p, e, { module: ret.id, port: 'a' });
      wire(p, { module: mixMod.id, port: 'out' }, { module: ret.id, port: 'b' });
      return { ret: [mixMod, ret], out: { module: ret.id, port: 'mul' } };
    });
    const helpers = [...w.dry, w.send, ...w.ret].map((x) => x.id);
    const a = makeAssembly(p, [m.id, ...helpers], name);
    a.params = rows.map((param) => (param === 'mix' && oldMix !== undefined ? { module: mixMod!.id, param: 'value', label: 'mix' } : { module: m.id, param, label: param }));
    return finish(p, a, w.dry.map((d) => [{ module: d.id, port: 'in' }]), w.outs, helpers, !!m.bypass, new Map());
  }
  const b = twinModule(p, m);
  for (const c of p.cables.filter((c) => c.to.module === m.id && !has(ports.input, c.to))) wire(p, c.from, { module: b.id, port: c.to.port });
  const bEnds = (list: Endpoint[]): Endpoint[] => list.map((e) => ({ module: b.id, port: e.port }));
  let outs: Endpoint[][];
  const helpers: number[] = [];
  if (mode === 'stereo' && ports.outputs.length > 1) {
    const c = correction(p, ports.outputs.slice(0, 2), ports.outputs.slice(0, 2).map(bEnds), m.x, m.y + 560);
    helpers.push(c.helper.id);
    outs = c.outs;
  } else outs = [ports.outputs[0], bEnds(ports.outputs[0])];
  const a = makeAssembly(p, [m.id, b.id, ...helpers], name);
  a.params = rows.map((param) => ({ module: m.id, param, label: param, also: [{ module: b.id, param }] }));
  return finish(p, a, [ports.input, bEnds(ports.input)], outs, helpers, !!m.bypass, new Map([[m.id, b.id]]));
}

/** `dc`: a stereo form turns its Waveshapers' DC filter on (#1469) */
function wrapAssembly(p: Patch, src: AssemblyInst, mode: ChainMode, name: string, ports: { input: Endpoint[]; outputs: Endpoint[][] }, form: WrapForm, dc: boolean): AssemblyInst {
  const inside = new Set(allModules(p, src));
  cutAudio(p, inside, ports.input, ports.outputs.flat());
  const x = src.x, y = src.y;
  const layout = (r: ParamRef): Partial<ParamRef> => {
    const { module: _m, param: _p, label: _l, also: _a, ...rest } = r;
    return rest;
  };
  const shown = (): ParamRef[] => src.params.map((r) => ({ ...layout(r), module: r.module, param: r.param, label: r.label, ...(r.also ? { also: r.also.map((t) => ({ ...t })) } : {}) }));
  if (!form.legacy && mode === 'pair' && [...inside].every((id) => DEFS[moduleById(p, id)!.type].stereo)) {
    for (const id of inside) {
      const m = moduleById(p, id)!;
      m.stereo = true;
      if (dc && m.type === 'shape') m.params.dc = 1;
    }
    const a = makeAssembly(p, [], name, [src.id]);
    a.params = shown();
    return finish(p, a, [ports.input, ports.input], [ports.outputs[0], ports.outputs[0]], [], false, new Map());
  }
  if (mode === 'wet') {
    const w = wetMix(p, ports.input, x, y + 300, (send) => {
      const ret = math(p, x, y + 1400, 1, 1);
      for (const e of ports.outputs[0]) wire(p, e, { module: ret.id, port: 'a' });
      wire(p, { module: send.id, port: 'add' }, { module: ret.id, port: 'b' });
      return { ret: [ret], out: { module: ret.id, port: 'sub' } };
    });
    const helpers = [...w.dry, w.send, ...w.ret].map((m) => m.id);
    const a = makeAssembly(p, helpers, name, [src.id]);
    a.params = shown();
    return finish(p, a, w.dry.map((d) => [{ module: d.id, port: 'in' }]), w.outs, helpers, false, new Map());
  }
  const order = [...src.modules, ...descendants(p, src).flatMap((d) => d.modules)];
  const before = p.modules.length;
  const copy = insertAssembly(p, DEFS, toDef(p, src), x, y + 300);
  const twin = new Map(order.map((id, i) => [id, p.modules[before + i].id]));
  const tw = (list: Endpoint[]): Endpoint[] => list.map((e) => ({ module: twin.get(e.module)!, port: e.port }));
  for (const c of p.cables.filter((c) => inside.has(c.to.module) && !inside.has(c.from.module) && !has(ports.input, c.to)))
    wire(p, c.from, { module: twin.get(c.to.module)!, port: c.to.port });
  let outs: Endpoint[][];
  const helpers: number[] = [];
  if (mode === 'stereo' && ports.outputs.length > 1) {
    const c = correction(p, ports.outputs.slice(0, 2), ports.outputs.slice(0, 2).map(tw), x, y + 600);
    helpers.push(c.helper.id);
    outs = c.outs;
  } else outs = [ports.outputs[0], tw(ports.outputs[0])];
  const a = makeAssembly(p, helpers, name, [src.id, copy.id]);
  a.params = src.params.map((r) => ({
    ...layout(r), module: r.module, param: r.param, label: r.label,
    also: [...(r.also ?? []).map((t) => ({ ...t })), ...rowTargets(r).map((t) => ({ module: twin.get(t.module)!, param: t.param }))],
  }));
  return finish(p, a, [ports.input, tw(ports.input)], outs, helpers, false, twin);
}

/** a wrapper's chain jacks, helpers and switch set, the overlay reconciled; both channels on the same jacks (a one-module
 *  stereo effect) make one jack for both */
function finish(p: Patch, a: AssemblyInst, ins: Endpoint[][], outs: Endpoint[][], helpers: number[], off: boolean, twin: Map<number, number>): AssemblyInst {
  const oneIn = sameEnds(ins[0], ins[1]), oneOut = sameEnds(outs[0], outs[1]);
  a.inputs = oneIn ? [ref(ins[0], 'in')] : [ref(ins[0], 'in L'), ref(ins[1], 'in R')];
  a.outputs = oneOut ? [ref(outs[0], 'out')] : [ref(outs[0], 'out L'), ref(outs[1], 'out R')];
  a.chain = { ins: oneIn ? [0, 0] : [0, 1], outs: oneOut ? [0, 0] : [0, 1], ...(helpers.length ? { helpers } : {}) };
  if (off) {
    a.bypass = true;
    a.kept = [];
  }
  reconcile(p, a, DEFS);
  tieTwins(a, twin);
  return a;
}

// ---- passing the sound when switched off (D-1443) ----

/** one side of an effect: the input jack the drawer's sound enters by and the output jack it leaves by (indices into
 *  `inputs` / `outputs`); an effect's chain sides, else an assembly's audio jacks (audioJacks) paired as effectModes reads them */
function passSides(p: Patch, a: AssemblyInst): { inRef: number; outRef: number }[] {
  if (a.chain) {
    const [i0, i1] = a.chain.ins, [o0, o1] = a.chain.outs;
    return i0 === i1 && o0 === o1 ? [{ inRef: i0, outRef: o0 }] : [{ inRef: i0, outRef: o0 }, { inRef: i1, outRef: o1 }];
  }
  const { ins, outs } = audioJacks(p, a);
  if (!ins.length || !outs.length) return [];
  const stereo = ins.length > 1 && outs.length > 1;
  return outs.slice(0, 2).map((o, k) => ({ inRef: a.inputs.indexOf(ins[stereo ? k : 0]), outRef: a.outputs.indexOf(o) }));
}

/** the input a bypassed module's output carries (engine.ts run: a jack pair's `r` output its `r` input when that has a
 *  cable, the Stereo utility its two sides), undefined when the output is silent */
function bypassFeed(p: Patch, m: ModuleInst, out: string): string | undefined {
  const rin = RIGHT_IN[m.type];
  if (out === 'r' && rin && p.cables.some((c) => c.to.module === m.id && c.to.port === rin)) return rin;
  if (m.type === 'stutil') return out === 'r' ? 'r' : 'in';
  return thruInput(DEFS[m.type]);
}

/**
 * Why an effect would go silent instead of passing its input when switched off, or null when it passes it. Off bypasses
 * every member but the effect's helpers (bypassAssembly), and a bypassed module passes only its through input (thruInput),
 * else is silent (D-405). The check follows the sound from the input jacks: through a bypassed member only by its through
 * input, through a helper (which keeps running) by any input. Every member output that still reaches an output jack when
 * off must carry it. Works on an effect in a drawer and on an assembly that is not one yet (its audio jacks).
 */
export const passThroughProblem = (p: Patch, a: AssemblyInst): string | null => passCheck(p, a)?.why ?? null;

/** passThroughProblem's reason, with the module that has no through input while the sound reaches it (`module`) */
function passCheck(p: Patch, a: AssemblyInst): { why: string; module?: number } | null {
  const members = new Set(allModules(p, a));
  const helpers = new Set(a.chain?.helpers ?? []);
  const inner = p.cables.filter((c) => members.has(c.from.module) && members.has(c.to.module));
  const label = (m: ModuleInst): string => DEFS[m.type]?.label ?? m.type;
  const sides = passSides(p, a);
  const outs = sides.flatMap((s) => targetsOf(a.outputs[s.outRef]));
  // the inputs and outputs that carry the sound when off
  const dryIn = new Set(sides.flatMap((s) => targetsOf(a.inputs[s.inRef]).map(key))), dryOut = new Set<string>();
  for (let grew = true; grew;) {
    grew = false;
    for (const c of inner) if (dryOut.has(key(c.from)) && !dryIn.has(key(c.to))) { dryIn.add(key(c.to)); grew = true; }
    for (const id of members) {
      const m = moduleById(p, id)!, def = DEFS[m.type];
      const anyIn = def.inputs.some((q) => dryIn.has(`${id}:${q.name}`));
      for (const q of def.outputs) {
        const k = `${id}:${q.name}`, feed = bypassFeed(p, m, q.name);
        if (!dryOut.has(k) && (helpers.has(id) ? anyIn : !!feed && dryIn.has(`${id}:${feed}`))) { dryOut.add(k); grew = true; }
      }
    }
  }
  // the outputs that still reach an output jack when off
  const live = new Set(outs.map(key));
  for (let grew = true; grew;) {
    grew = false;
    for (const c of inner) {
      if (live.has(key(c.from))) continue;
      const m = moduleById(p, c.to.module)!;
      if (DEFS[m.type].outputs.some((q) => live.has(`${m.id}:${q.name}`) && (helpers.has(m.id) || bypassFeed(p, m, q.name) === c.to.port))) { live.add(key(c.from)); grew = true; }
    }
  }
  const seen = new Set<number>();
  let culprit: number | undefined;
  const why = (e: Endpoint): string | null => {
    const m = moduleById(p, e.module);
    if (!m || seen.has(m.id)) return null;
    seen.add(m.id);
    const feeders = (port?: string): Endpoint[] =>
      inner.filter((c) => c.to.module === m.id && (port === undefined || c.to.port === port) && !dryOut.has(key(c.from))).map((c) => c.from);
    if (helpers.has(m.id)) {
      for (const f of feeders()) { const r = why(f); if (r) return r; }
      return 'the output never connects to the input';
    }
    const def = DEFS[m.type], feed = bypassFeed(p, m, e.port);
    const dryAt = def.inputs.find((q) => dryIn.has(`${m.id}:${q.name}`));
    if (!feed) {
      // (an earlier module that stops the sound before it gets here is the one to name: the OTT's input Math, not its sum)
      if (!dryAt) for (const f of feeders()) { const r = why(f); if (r && culprit !== undefined) return r; }
      if (dryAt) culprit = m.id;
      return dryAt ? `the ${label(m)} has no through input` : `the ${label(m)} is silent when bypassed`;
    }
    for (const f of feeders(feed)) { const r = why(f); if (r) return r; }
    if (dryAt) return `the sound reaches the ${label(m)} on ${dryAt.name}, not ${feed}`;
    return 'the output never connects to the input';
  };
  for (const k of live) {
    if (dryOut.has(k)) continue;
    const [module, port] = k.split(':');
    const id = Number(module);
    if (helpers.has(id) && !outs.some((o) => key(o) === k)) continue;
    const r = why({ module: id, port });
    if (r) return { why: r, module: culprit };
  }
  return null;
}

/** the line an effect's card and the drawer's notice show while passThroughProblem finds a reason */
export const passThroughText = (reason: string): string => `Won't pass sound when switched off: ${reason}`;

/** a Math that can become an Attenuverter and play the same: no cable into it but `a`'s (so its `b` and its parameter
 *  inputs are empty), only `add` / `sub` are used (with b empty both are a·ka + off, the Attenuverter's in·gain + offset) */
function swappable(p: Patch, m: ModuleInst): boolean {
  return m.type === 'math' &&
    !p.cables.some((c) => (c.to.module === m.id && c.to.port !== 'a') || (c.from.module === m.id && c.from.port !== 'add' && c.from.port !== 'sub'));
}

/**
 * The Maths to swap for Attenuverters so the effect passes its sound when switched off, in order, or null when that is not
 * the fix: each time the check stops at a Math the sound reaches that can be swapped, it is swapped (on a copy) and the
 * check runs again; anything else stopping the sound leaves the Mixer as the fix.
 */
function mathsToSwap(p: Patch, a: AssemblyInst): number[] | null {
  const q = structuredClone(p), qa = assemblyById(q, a.id)!;
  const ids: number[] = [];
  for (let c = passCheck(q, qa); c; c = passCheck(q, qa)) {
    const m = c.module === undefined ? undefined : moduleById(q, c.module);
    if (!m || !swappable(q, m)) return null;
    swapMath(q, m);
    ids.push(m.id);
  }
  return ids.length ? ids : null;
}

/** a Math becomes an Attenuverter in place (the same id): gain = ka, offset = off; its cables, the jacks and rows that
 *  name it (assemblies, MIDI learn) follow (a → in, add / sub → out, ka → gain, off → offset); a kb row goes */
function swapMath(p: Patch, m: ModuleInst): void {
  const name: Record<string, string> = { ka: 'gain', off: 'offset' };
  const port: Record<string, string> = { a: 'in', add: 'out', sub: 'out' };
  const rename = (rec: Record<string, number> | undefined): Record<string, number> | undefined =>
    rec && { gain: rec.ka ?? 1, offset: rec.off ?? 0 };
  m.type = 'scale';
  m.params = rename(m.params)!;
  if (m.paramsB) m.paramsB = rename(m.paramsB);
  if (m.mutateLock) m.mutateLock = m.mutateLock.filter((n) => name[n]).map((n) => name[n]);
  // (its matrix, with nothing cabled into its parameter inputs, follows renamed; the side-input routes go with their jacks)
  if (m.map) for (const k of Object.keys(m.map) as (keyof typeof m.map)[]) m.map[k] = m.map[k].filter((n) => name[n]).map((n) => name[n]);
  if (m.range) for (const side of Object.values(m.range)) for (const n of Object.keys(side ?? {})) {
    if (name[n]) side![name[n]] = side![n];
    delete side![n];
  }
  delete m.inputMap;
  const end = (e: Endpoint): void => { if (e.module === m.id && port[e.port]) e.port = port[e.port]; };
  for (const c of p.cables) { end(c.from); end(c.to); }
  for (const k of SIDE_KEYS) if (p[k]) end(p[k]!);
  for (const a of assembliesOf(p)) {
    for (const r of [...a.inputs, ...a.outputs]) for (const e of [r, ...(r.also ?? [])]) end(e);
    for (const t of a.drawer?.taps ?? []) end(t);
    a.params = a.params.filter((r) => !(r.module === m.id && r.param === 'kb'));
    for (const r of a.params) {
      if (r.module === m.id && name[r.param]) r.param = name[r.param];
      if (r.also) r.also = r.also.filter((t) => !(t.module === m.id && t.param === 'kb')).map((t) => (t.module === m.id && name[t.param] ? { ...t, param: name[t.param] } : t));
    }
  }
  if (p.midiLearn) p.midiLearn = p.midiLearn.filter((b) => !(b.module === m.id && b.param === 'kb')).map((b) => (b.module === m.id && name[b.param] ? { ...b, param: name[b.param] } : b));
}

/** the fix's name while an effect would go silent when switched off (its menus, its card, the notice), else null */
export function passThroughAction(p: Patch, a: AssemblyInst): string | null {
  if (!passThroughProblem(p, a)) return null;
  const swap = mathsToSwap(p, a);
  return !swap ? 'Add a pass-through mixer' : swap.length === 1 ? 'Swap the Math for an Attenuverter' : 'Swap the Maths for Attenuverters';
}

/** make an effect pass its sound when switched off (D-1443), as passThroughAction names it: the Maths swapped for
 *  Attenuverters (same sound on, the user's knobs kept) when that is enough, else the pass-through Mixer. Throws when there
 *  is nothing to fix */
export function fixPassThrough(p: Patch, a: AssemblyInst): void {
  if (!passThroughProblem(p, a)) throw new Error(`"${a.label || a.name}" already passes its sound when switched off.`);
  const swap = mathsToSwap(p, a);
  if (swap) for (const id of swap) swapMath(p, moduleById(p, id)!);
  else addPassThrough(p, a);
}

/**
 * Make an effect pass its input when switched off (D-1443): a Mixer as its last module on each side, its `in1` on the
 * side's input jack at level 0, the side's former output into `in2` at level 1, and its `out` the side's output. On, the
 * sound is the same (in2 × 1); off, the bypassed Mixer passes in1, the dry. A side both channels share (a stereo module)
 * gets one stereo Mixer. The Mixers are members of the effect, so it travels with it; in a drawer the chain is rewired,
 * on the canvas the cables on the jacks move with them.
 */
function addPassThrough(p: Patch, a: AssemblyInst): void {
  const d = drawerOfEffect(p, a.id);
  const ends = d && endsOf(p, d);
  if (d) unplug(p, a);
  const sides = passSides(p, a);
  const shared = !!a.chain && sides.length === 1;
  const done = new Set<number>();
  for (const { inRef, outRef } of sides) {
    if (done.has(outRef)) continue;
    done.add(outRef);
    const inR = a.inputs[inRef], outR = a.outputs[outRef];
    const old = targetsOf(outR);
    const at = moduleById(p, old[0].module)!;
    const mx = addModule(p, DEFS.mixer, at.x + 300, at.y);
    Object.assign(mx.params, { l1: 0, l2: 1, l3: 0, l4: 0 });
    if (shared && old.every((e) => moduleById(p, e.module)?.stereo)) mx.stereo = true;
    if (a.bypass) mx.bypass = true; // (an effect that is off: its Mixer is off with it, and comes on with it)
    a.modules = [...a.modules, mx.id];
    const in1 = { module: mx.id, port: 'in1' }, out = { module: mx.id, port: 'out' };
    if (!d) {
      const inside = new Set(allModules(p, a));
      const ins = targetsOf(inR);
      for (const c of p.cables.filter((c) => has(ins, c.to) && !inside.has(c.from.module))) wire(p, c.from, in1);
      for (const c of p.cables.filter((c) => has(old, c.from) && !inside.has(c.to.module))) {
        disconnect(p, c);
        wire(p, out, c.to);
      }
    }
    for (const e of old) wire(p, e, { module: mx.id, port: 'in2' });
    inR.also = [...(inR.also ?? []), in1];
    a.outputs[outRef] = { ...outR, module: mx.id, port: 'out' };
    delete a.outputs[outRef].also;
  }
  if (d && ends) applyChain(p, d, ends);
}
