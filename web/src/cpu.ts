// SPDX-License-Identifier: GPL-3.0-only
// The FM-1's CPU load of a patch (core 0's: the second core takes a split poly group's odd parts, #271), estimated from a
// table of costs (cpu-costs.json). The table comes from counting the
// FM-1 engine's instructions on an rv32imf model (tools/cpu, `npm run cpu-costs`), calibrated on the factory patches
// measured on the test rig (a scale plus a fixed time per block, and a factor for each factory engine: `rig`); a table
// measured on the FM-1 itself can replace it (`source`). Every figure here is an estimate.
import TABLE from './cpu-costs.json';
import PLAN from './plan-costs.json';
import { DEFS, LFO_RANGE_K, MATRIX_N, matrixPin, STACKS, TRACK_POLY } from './modules';
import { allModules, assembliesOf, chainHelpers, deviceModules, parentOf, rackOf } from './assembly';
import { flawOf, hasMorph, type ModuleInst, type Patch } from './patch';
import { deviceView } from './poly';
import { schedule, scheduleTime, scheduleWork, SCH_FORK, SCH_SYNC, type PlanCosts, type Schedule } from './schedule';
import { feedModel, outputRead, scaledSumInto, sourcesInto, stereoAt } from './feeds';
import { rackTargets } from './rack-plan';
import './device-shown';   // (what the FM-1 shows, for the device compile pass)
import { shifted, WT_BUILTIN } from './wt-custom';
import { STORED_SAMPLES } from './adpcm';

/** the Sampler's `sample` number whose survey sample is half rate (tools/cpu/prof.c PROF_HALF, D-1623) */
export const SAMPLER_HALF_ROW = 8;

/** what changes a module's cost: a choice / switch / small integer (its measured values, the nearest one counts), a number
 * being above its minimum (the oscillator's FM index turns FM mode on), a number across its range (measured points,
 * interpolated: the oscillator's pitch), a patched input, a patched output */
export type CostDim =
  | { param: string; values: number[] }
  | { param: string; above: number }
  | { param: string; points: number[] }
  /** exact fast paths, followed by one cell for every other value */
  | { param: string; exact: number[] }
  | { input: string }
  | { output: string };

export interface TypeCost {
  /** cycles per block: the module's own work and its parameter update, with nothing patched and every setting at its default */
  run: number;
  cv: number;
  dims?: CostDim[];
  /** run cost for every combination of the dims' values (row major, the first dim slowest) */
  grid?: number[];
  /** dims left out of the grid (too many combinations): cycles added per value, measured with everything else at default */
  extra?: { dim: CostDim; add: number[] }[];
  /** cycles added when the pitch input moves every sample (not just from the keyboard), per unison copy */
  moving?: number;
  /** a delay: cycles added while its time moves (a cable or the morph on `time`: the read position glides, #484) */
  glide?: number;
  /** an EQ: cycles added while any of its parameters moves (a cable or the morph): it works its coefficients out again
   * and ramps to them each block (#1107) */
  recompute?: number;
  /** oscillator pitch-conversion work for each unison count (1..5), measured with that many copies */
  movingCopies?: number[];
  /** cycles saved when the first output is not patched (nor the outputs FIRST_ALSO lists): work only it needs, the least any
   * other output saves when the module is heard through it alone; more with some inputs patched (firstOffWith: the filter's
   * second stage also works out its own coefficients while the cv moves) */
  firstOff?: number;
  firstOffWith?: Record<string, number>;
  /** cycles saved beyond firstOff when this output is the only one patched (the filter's lp12 alone: engine.c filter_run
   * skips the high pass and the stores to the other ports) */
  alone?: Record<string, number>;
  /** an oscillator: cycles its summed phase modulation adds (#518: pm2, pm3 or the index input patched), over the FM path
   * one patched pm input runs (OSC_PM_SUM) */
  pmSum?: number;
  /** a Steps track that Main's keys pass through (a cable into its keys in): cycles per key sounding through it, counted
   * for as many keys as the patch's largest poly group has parts (the worst case the checks hold too) */
  thru?: number;
  /** a Matrix (#525, engine.c m_matrix): `run` counts one output read with no pin in use; `out` the cycles each further
   * output read adds, `pins[k - 1]` what an output with k pins in use adds (a pin in use: its input patched, its amount off 0
   * or moved by a cable) */
  matrix?: { out: number; pins: number[] };
  /** cycles of the type's first copy in a block beyond any other copy's (D-1107: its code and tables fetched cold into the
   * caches, which every later copy of the type in the same block finds warm). The other costs are measured on a module
   * alone, so they hold it: the estimate counts it once per type the patch runs, and takes it off every copy */
  cold?: number;
}

/** a Matrix's cost over its `run` (TypeCost.matrix): its outputs read and, in each, its pins in use */
export function matrixCost(m: ModuleInst, t: NonNullable<TypeCost['matrix']>, inputs: Set<string>, outputs: Set<string>, moved: Set<string>): number {
  let add = -t.out;
  for (let o = 1; o <= MATRIX_N; o++) {
    if (!outputs.has(`out${o}`)) continue;
    add += t.out;
    let k = 0;
    for (let i = 1; i <= MATRIX_N; i++) if (inputs.has(`in${i}`) && (paramOf(m, matrixPin(i, o)) !== 0 || moved.has(matrixPin(i, o)))) k++;
    if (k) add += t.pins[k - 1];
  }
  return add;
}

export interface CpuTable {
  /** where the numbers come from */
  source: string;
  /** the table's unit per microsecond on the FM-1 */
  cyclesPerUs: number;
  /** the second core (#271): what an idle one costs core 0 a block (us), and the share of a split poly group's odd parts
   * that comes off core 0 (fitted on the rig: scripts/cpu-costs.ts CORES) */
  cores?: { idleUs: number; splitEff: number; survey: string };
  /** the master EQ (GLO › EQ, #1107, D-938), a setting of the FM-1, not of a patch: the first band on and each further band,
   * us a block (scripts/cpu-costs.ts MASTER_EQ). A patch's estimate leaves it out (masterEqUse) */
  masterEq?: { firstUs: number; bandUs: number; survey: string };
  /** the velocity to level (GLO › PANEL 2/2 › VEL TO LEVEL, D-1460), a setting of the FM-1, not of a patch: us a block for a
   * poly patch it scales, and for each scaling of a part's module (engine.c vl_part, its leaving outputs) (scripts/cpu-costs.ts
   * VEL_LEVEL). velLevelUse; cpuEstimate adds it unless the connected FM-1 reports it off (cpuSettings.velLevel) */
  velLevel?: { fixedUs: number; partUs: number; survey: string };
  /** the time per block the counted engine leaves out (the rest of the audio interrupt: key scan, USB poll), whatever the patch */
  fixedUs: number;
  /** the time the audio interrupt has per block (128 frames at 44118 Hz) */
  blockUs: number;
  /** the note the costs were counted at, through a module's pitch input (with nothing patched there a module plays C4, 60:
   * its `coarse` counts that much lower) */
  note: number;
  /** fixed costs: per rendered block, per Output module, per module instance */
  block: number;
  output: number;
  node: number;
  /** summing several cables into one input: per summed input, per source; `scaled`: the same for an input a scaled cable
   *  feeds (#1475, D-1047), a sum even of one source with a multiply per source and sample */
  sum: { port: number; source: number; scaled: { port: number; source: number } };
  /** parameter inputs (per block): per connected p1 / p2 or routed side input, per parameter it moves (linear / log), per
   * parameter while the patch has a morph B side */
  cv: { pin: number; lin: number; log: number; morph: number };
  /** a bypassed module copies its through input: per patched output */
  bypass: number;
  types: Record<string, TypeCost>;
  /** whole patches counted by the emulator, which the model must match (cpu.test.ts) */
  checks: { name: string; cycles: number }[];
  /** how the scale was found */
  calibration: Record<string, number | string>;
  /** a table that is not the firmware's (scripts/cpu-costs-emu.ts): the two-core plan's costs of one copy of each type and
   * of a bypassed module, in 64 cycles of a table at `cyclesPerUs`, as the firmware has them (engine.c DEF_COST and
   * DEF_COST_BYPASS, the rig's; DEF_TCOST and DEF_TCOST_BYPASS, the shipped table's; planCosts), so the estimate plans the
   * schedule the firmware plans */
  schedule?: { rig: PlanTable; table: PlanTable; cyclesPerUs: number; note: string };
  /** the test rig's survey of the factory patches (scripts/cpu-costs.ts RIG): per factory engine (a top-level assembly of
   * that name), the factor on its modules' cycles that makes the estimate read what the rig measured for its factory patch
   * (its steady peak; the scale and the fixed time per block are fitted on every patch together). `voices`: for an engine
   * the rig measured at several voice counts, the factor on its modules inside a poly group instead (the rest keep
   * `engines`'), fitted to the rig's rise from one voice count to the next, so the estimate follows the rig's slope as
   * voices are added; `blockUs`, that engine's time a block beyond its modules' counted cycles (us, once per block
   * whatever the voices), the least that reads at least the rig at every count measured. `fx`: the factor on the modules
   * of the effects in the patch's FX drawers (fx-drawer.ts rackOf), fitted to the rig's poly factory patches as shipped
   * (with the master FX bus those drawers replace) and with every effect on */
  rig?: { engines: Record<string, number>; voices?: Record<string, number>; blockUs?: Record<string, number>; fx?: number; survey: string };
}

export const CPU: CpuTable = TABLE as CpuTable;

/** above this the estimate warns: the table is an estimate, not a measurement */
export const CPU_WARN = 0.8;
/** the most a factory patch's VOICES top lets its estimate reach (D-870, scripts/factory-build.ts voiceTops): the estimate
 * reads the rig's steady peak, and the overload guard drops a voice when its mean passes 90 % of the half buffer
 * (D-362); the mean runs a few points under the peak, which leaves that much for note starts and the transport */
export const CPU_VOICE_TOP = 0.9;
/** the safety margin on every estimate (D-1123): `use` reads this much of the block over the model. The FM-1's
 * instruction-cache layout alone moves a patch by up to about 1.5 points between builds and rig sessions vary by about a
 * point, so a model fitted on one build can read under the next; a patch within 2.5 points of the limit reads over. `us`
 * stays the model (what the rig fits compare) */
export const CPU_MARGIN = 0.025;
/** what the FM-1's master EQ (GLO › EQ, D-938) adds to every patch's load, a fraction of the block, with `bands` of its
 * three off 0 dB (0: nothing, it does no work). A setting of the FM-1, not of the patch: cpuEstimate leaves it out, and
 * the editor's Master EQ dialog shows it (master-eq.ts) */
export const masterEqUse = (bands: number, table: CpuTable = CPU): number =>
  bands > 0 && table.masterEq ? (table.masterEq.firstUs + (bands - 1) * table.masterEq.bandUs) / table.blockUs : 0;

/** the FM-1 settings the estimate counts beyond the patch. velLevel: the FM-1's VEL TO LEVEL in % (0 off), or null when
 * not known: then its cost is reserved, as if on (D-1461). The editor page sets it (main.ts readFm1Vel): what the
 * connected FM-1 reports (DEVICE_SETTINGS' longer read), else null (no FM-1 connected, or its firmware cannot report it).
 * The editor's own FM-1 & MIDI › Velocity plays only in the editor and does not count. Off as made: the scripts and
 * tests estimate a patch alone, as the rig's surveys measured it */
export const cpuSettings: { velLevel: number | null } = { velLevel: 0 };
/** the velocity to level's cost counts: the FM-1 reports it on, or it is not known (D-1461) */
export const velLevelCounted = (): boolean => cpuSettings.velLevel === null || cpuSettings.velLevel > 0;

/** what the velocity to level (D-1460) adds to a patch's load at any amount, a fraction of the block. engine.c vl_build's
 * poly mode: the patch's time plus one vl_part a block for each part of each group module whose audio output a module
 * outside the group reads (more than 16 such outputs: nothing). The mono-only mode (every group only its Part) ramps the
 * Output's two sides, 256 samples, counted as two vl_parts' 128 (not measured alone). A patch with no group: nothing */
export function velLevelUse(source: Patch, table: CpuTable = CPU): number {
  const vl = table.velLevel;
  if (!vl) return 0;
  const { patch: p, groups } = deviceView(source, true);
  if (!groups.length) return 0;
  const typeOf = new Map(p.modules.map((m) => [m.id, m.type]));
  const groupOf = new Map<number, number>();
  groups.forEach((g, i) => g.modules.forEach((id) => groupOf.set(id, i)));
  if (!groups.some((g) => [...g.modules].some((id) => typeOf.get(id) !== 'part'))) return (vl.fixedUs + 2 * vl.partUs) / table.blockUs;
  const outs = new Set<string>(), mods = new Set<number>();
  for (const c of p.cables) {
    const g = groupOf.get(c.from.module);
    if (g === undefined || groupOf.get(c.to.module) === g) continue;
    if (DEFS[typeOf.get(c.from.module)!]?.outputs.find((o) => o.name === c.from.port)?.kind !== 'audio') continue;
    outs.add(`${c.from.module}:${c.from.port}`);
    mods.add(c.from.module);
  }
  if (!mods.size || outs.size > 16) return 0;
  let calls = 0;
  for (const id of mods) calls += groups[groupOf.get(id)!].cfg.parts;
  return (vl.fixedUs + calls * vl.partUs) / table.blockUs;
}

export interface CpuModule {
  id: number;
  type: string;
  /** instances: the parts of its poly assembly, its L and R copies in stereo mode (#1141) */
  copies: number;
  /** it runs in stereo mode: its two copies are L and R, not voices */
  stereo?: true;
  /** its cycles, with its factory engine's rig factor (CpuTable.rig) */
  cycles: number;
}

export interface CpuEstimate {
  /** the estimate with one core (core 1 held: update mode, or given up by its fallback) */
  oneCoreUs: number;
  /** every module's cycles, as one core renders them, as counted (without the rig's factors: the emulator's count,
   * cpu.test.ts) */
  cycles: number;
  /** the cycles the second core takes off core 0: with a two-core schedule (#802, engine.c sched_build) every item's
   * cycles less the scheduled block's (schedule.ts scheduleTime), else in a poly group of 2 or more parts the odd parts of
   * each module but a Steps (#271, render_split) (with the rig's factors) */
  split: number;
  /** the poly groups whose parts are split (each hands work over and waits for it); with a schedule, 1 (one job) */
  splitGroups: number;
  /** on core 0, with the second core (cores 2) or without it (1) */
  us: number;
  /** of it, the velocity to level's (D-1460): counted unless the connected FM-1 reports it off (velLevelCounted), else 0 */
  velLevelUs: number;
  /** fraction of the block's time */
  use: number;
  /** per module, the costliest first */
  modules: CpuModule[];
}

const nearest = (values: number[], v: number): number => values.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a));

const paramOf = (m: ModuleInst, name: string): number => m.params[name] ?? DEFS[m.type].params.find((p) => p.name === name)?.default ?? 0;

/** where a module's setting falls along a dim: [index into the dim's values, weight], two for a number between two points */
function place(d: CostDim, m: ModuleInst, inputs: Set<string>, outputs: Set<string>, moved: Set<string>, shift: number): [number, number][] {
  if ('exact' in d) {
    const i = moved.has(d.param) ? -1 : d.exact.indexOf(Math.round(paramOf(m, d.param) * 65536) / 65536);
    return [[i < 0 ? d.exact.length : i, 1]];
  }
  if ('values' in d) {
    let v = paramOf(m, d.param);
    // a Sampler's measured rows (tools/cpu/prof.c): numbers 1..7 hold a sample at the usual rate, SAMPLER_HALF_ROW one at half
    // rate (D-1623). A number counts as the half-rate row when the editor's copy of its sample is half rate, else as row 1
    if (m.type === 'sampler' && d.param === 'sample' && Math.round(v) >= 1) v = STORED_SAMPLES[Math.round(v)]?.half ? SAMPLER_HALF_ROW : 1;
    return [[d.values.indexOf(nearest(d.values, v)), 1]];
  }
  if ('above' in d) return [[moved.has(d.param) || paramOf(m, d.param) > d.above ? 1 : 0, 1]];
  if ('points' in d) {
    const pts = d.points;
    let v = paramOf(m, d.param) + (d.param === 'coarse' ? shift : 0);
    if (moved.has(d.param) && v <= pts[0] && pts.length > 1) v = pts[1];
    // a Sampler's cost is its decoding, which grows with the speed it plays at: with the pitch patched (the played note) or
    // its tune moved, it counts at the fastest, its cap, two octaves above the root (D-1622). The survey's highest tune
    // point plays at the cap (tools/cpu/prof.c: root C4 played at C5; tune +12 reaches it)
    if (m.type === 'sampler' && d.param === 'tune' && (inputs.has('pitch') || moved.has('tune'))) v = pts[pts.length - 1];
    if (v <= pts[0]) return [[0, 1]];
    for (let i = 1; i < pts.length; i++)
      if (v <= pts[i]) {
        const w = (v - pts[i - 1]) / (pts[i] - pts[i - 1]);
        return [[i - 1, 1 - w], [i, w]];
      }
    return [[pts.length - 1, 1]];
  }
  if ('input' in d) return [[inputs.has(d.input) ? 1 : 0, 1]];
  return [[outputs.has(d.output) ? 1 : 0, 1]];
}

export const dimSize = (d: CostDim): number => ('values' in d ? d.values.length : 'points' in d ? d.points.length : 'exact' in d ? d.exact.length + 1 : 2);

/** the run cost of one instance of `m`; `moved`: the parameters a parameter input or the morph moves (a mode that turns on
 * above a minimum counts as on then: the modulation may take it there) */
/** an oscillator's inputs that make it sum its phase modulation (#518, engine.c osc_pm) */
const OSC_PM_SUM = ['pm2', 'pm3', 'index'];

export function runCost(m: ModuleInst, t: TypeCost, inputs: Set<string>, outputs: Set<string>, moved: Set<string> = new Set(), note = CPU.note): number {
  const shift = DEFS[m.type]?.inputs.some((i) => i.name === 'pitch') && !inputs.has('pitch') ? 60 - note : 0;
  // a choice a parameter input or the morph moves counts at its costliest value: the modulation may take it there (a
  // Phase Distortion wave a Selector moves into the resonances)
  const worst = (d: CostDim): boolean => 'values' in d && moved.has(d.param);
  let c = t.run;
  if (t.dims && t.grid) {
    const parts = t.dims.map((d) => place(d, m, inputs, outputs, moved, shift));
    const sizes = t.dims.map(dimSize);
    const all = t.dims.map((d, k) => (worst(d) ? Array.from({ length: sizes[k] }, (_, i) => i) : null));
    const cost = (k: number, at: number): number => {
      if (k === parts.length) return t.grid![at];
      const each = all[k];
      if (each) return Math.max(...each.map((i) => cost(k + 1, at * sizes[k] + i)));
      let s = 0;
      for (const [i, w] of parts[k]) if (w) s += w * cost(k + 1, at * sizes[k] + i);
      return s;
    };
    c = cost(0, 0);
  }
  for (const { dim, add } of t.extra ?? []) {
    if (worst(dim)) c += Math.max(...add);
    else for (const [i, w] of place(dim, m, inputs, outputs, moved, shift)) c += w * add[i];
  }
  return c;
}

/** modules whose output may move every sample (a noisy or audio-rate signal; a glide, an envelope or a Random walk while it
 * moves, which can be all the time: a slow or modulated glide is, and the estimate is a worst case) */
const MOVERS = new Set(['osc', 'pd', 'noise', 'wavetable', 'string', 'grain', 'glide', 'adsr', 'env', 'env8', 'rateenv', 'random']);
/** a Wavetable's extra cycles on a custom table whose frames are shifted apart (#1473, two phases): measured on the cpu-costs
 *  model (tools/cpu, clang 22.1.7, C5) against the same table unshifted, 11,699 -> 13,732 with the pitch still and
 *  12,531 -> 15,767 with it moving */
const WT_SHIFT_STILL = 2033, WT_SHIFT_MOVING = 3236;
/** module m (a Wavetable) plays one of the patch's custom tables that has a pitch shift */
function wtShiftedTable(p: Patch, m: ModuleInst): boolean {
  const t = p.wavetables?.[Math.round(m.params.bank ?? 0) - WT_BUILTIN];
  return !!t && shifted(t);
}

/** outputs that need the same work as the first output (TypeCost.firstOff): the filter's mix is made from its lp24 */
export const FIRST_ALSO: Record<string, string[]> = { filter: ['mix'] };

/** the most a signal from module `id` changes per sample, in Q16 steps (Infinity: it may change every sample by any
 * amount): an LFO by its slope (rate x depth; sample & hold steps a few times a second), a Scale by its input's times its
 * gain, a Constant and the Main module per block; anything else as fast as the fastest thing feeding it */
function slope(p: Patch, id: number, seen = new Set<number>()): number {
  if (seen.has(id)) return 0;
  seen.add(id);
  const m = p.modules.find((x) => x.id === id);
  if (!m) return 0;
  if (MOVERS.has(m.type)) return Infinity;
  if (m.type === 'lfo') {
    const wave = Math.round(m.params.wave ?? 0);
    const ins = p.cables.filter((c) => c.to.module === id);
    const clocked = ins.some((c) => c.to.port === 'clk' || c.to.port === 'reset');
    if (wave === 4 && !clocked) return 0;                                            // sample & hold: a step per cycle, whatever its rate
    if (ins.length || wave === 2 || wave === 3) return Infinity;                    // modulated (a knob may turn the rate up), or a saw / square edge
    const sync = (m.params.sync ?? 0) >= 0.5;
    const range = Math.round(m.params.range ?? 0);
    const rate = !sync && range === 3 ? (m.params.wide ?? 4) : (m.params.rate ?? 4);
    const k = sync ? 1 : LFO_RANGE_K[range] ?? 1; // (the free rate's range)
    return (4 * rate * k * Math.abs(m.params.depth ?? 1) * 65536) / 44118; // a triangle's slope (a sine's is lower)
  }
  if (m.type === 'const' || m.type === 'fm1' || m.type === 'part') return 0;
  const inputs = p.cables.filter((c) => c.to.module === id).map((c) => slope(p, c.from.module, seen));
  const fastest = inputs.length ? Math.max(...inputs) : 0;
  if (m.type === 'scale') return (m.params.gain ?? 1) === 0 ? 0 : Number.isFinite(fastest) ? fastest * Math.abs(m.params.gain ?? 1) : fastest;
  return fastest;
}

/** does a signal from module `id` change about every sample (the oscillator works out its increments only when the pitch moves)? */
const keepsMoving = (p: Patch, id: number): boolean => slope(p, id) >= 0.5;

/** the two-core plan's costs (schedule.ts schedule, engine.c sched_build; export-defs writes engine.c's from them), in 64
 * cycles: `rig`, each type's median time per copy measured on the test rig (plan-costs.json, scripts/plan-costs.ts;
 * Proposed amendment of D-1101, #1073), and passing an input through at that scale; `table`, the CPU table's run and
 * parameter inputs, and its bypass. A table that is not the firmware's gives the firmware's (CpuTable.schedule) */
export function planCosts(table: CpuTable): { rig: PlanCosts; table: PlanCosts } {
  const own = (t: PlanTable): PlanCosts => ({ cost: (type) => t.cost[type] ?? 1, bypass: t.bypass });
  if (table.schedule) return { rig: own(table.schedule.rig), table: own(table.schedule.table) };
  const units = (type: string): number => Math.max(1, Math.round(((table.types[type]?.run ?? 0) + (table.types[type]?.cv ?? 0)) / 64));
  return {
    rig: { cost: (type) => (PLAN.types as Record<string, number>)[type] ?? units(type), bypass: PLAN.bypass },
    table: { cost: units, bypass: Math.max(1, Math.round(table.bypass / 64)) },
  };
}
/** one set of the plan's costs as data (CpuTable.schedule) */
export interface PlanTable {
  cost: Record<string, number>;
  bypass: number;
}

/** cores: 2, the FM-1 since #271 (core 0's time: the second core's share of a two-core schedule, #802, or of the split poly
 * groups' odd parts, plus an idle second core's cost); 1 as with core 1 held. `scheduleFits`: whether the schedule's buffers
 * and the lines fit the arena (patchbin.ts deviceBudget; else engine.c loads without the schedule); unknown: they fit */
export function cpuEstimate(source: Patch, table: CpuTable = CPU, cores: 1 | 2 = 2, scheduleFits?: (s: Schedule) => boolean): CpuEstimate {
  // counted on what the FM-1 runs (poly.ts deviceView): an allocator is a Part in each group it drives
  const { patch: p, groups } = deviceView(source, true);
  const groupOf = new Map<number, number>();
  groups.forEach((g, i) => g.modules.forEach((id) => groupOf.set(id, i)));
  // (copies and summed sources as eng_load takes them, feeds.ts: a stereo module's two, #1141)
  const fm = feedModel(p, groups), at = new Map(p.modules.map((m, i) => [m.id, i]));
  const ninst = (id: number): number => fm.copies[at.get(id)!];
  const morph = hasMorph(p);
  // the rig's factor of each module of a factory engine (CpuTable.rig), by its id (deviceView keeps the source's ids); a
  // module inside a poly group takes the engine's voice factor where the rig measured it at several voice counts, and
  // such an engine adds its own time a block; the master FX bus's modules take the bus's own factor
  const factor = new Map<number, number>();
  let engineUs = 0;
  for (const a of assembliesOf(source)) {
    const k = table.rig?.engines[a.name], kv = table.rig?.voices?.[a.name];
    if (k === undefined || parentOf(source, a.id)) continue;
    for (const id of deviceModules(source, a)) factor.set(id, kv !== undefined && groupOf.has(id) ? kv : k);
    engineUs += table.rig?.blockUs?.[a.name] ?? 0;
  }
  const kfx = table.rig?.fx;
  if (kfx !== undefined) for (const d of rackOf(source).drawers) for (const id of d.effects) {
    const a = source.assemblies?.find((x) => x.id === id);
    if (a) for (const m of allModules(source, a)) factor.set(m, kfx);
  }
  let total = table.block, split = 0, counted = table.block;
  const splitGroups = new Set<number>();
  const modules: CpuModule[] = [];
  const work = new Map<number, number>();   // a copy's cycles by module id, with the rig's factor (the schedule's items)
  const warm = new Set<string>();           // the types whose cold first copy is counted (TypeCost.cold)
  for (const m of p.modules) {
    const def = DEFS[m.type];
    const t = table.types[m.type];
    if (!def || !t) continue;
    const inputs = new Set<string>(), outputs = new Set<string>();
    // a summed input's cost: a scaled sum (#1475, engine.c SUM_SCL: a multiply per source and sample) or a plain one (two
    // sources or more)
    let one = table.node + t.cv;
    const i = at.get(m.id)!;
    for (const c of p.cables) if (c.to.module === m.id && !inputs.has(c.to.port)) {
      inputs.add(c.to.port);
      const n = sourcesInto(fm, i, c.to.port);
      if (scaledSumInto(fm, i, c.to.port)) one += table.sum.scaled.port + n * table.sum.scaled.source;
      else if (n >= 2) one += table.sum.port + n * table.sum.source;
    }
    for (const c of p.cables) if (c.from.module === m.id) outputs.add(c.from.port);
    for (const port of def.outputs) if (outputRead(fm, i, port.name)) outputs.add(port.name);   // (a pair's right output, #1141)
    const moved = new Set<string>();
    if (def.paramInputs) {
      for (const pin of ['p1', 'p2'] as const)
        if (inputs.has(pin)) {
          one += table.cv.pin;
          for (const name of m.map?.[pin] ?? []) moved.add(name);
        }
      for (const names of Object.values(m.inputMap ?? {}))
        if (names.length) {
          one += table.cv.pin;
          for (const name of names) moved.add(name);
        }
      for (const name of moved) one += def.params.find((q) => q.name === name)?.log ? table.cv.log : table.cv.lin;
    }
    if (morph && m.type !== 'fm1') {
      one += table.cv.morph * def.params.length;
      for (const [name, v] of Object.entries(m.paramsB ?? {})) if (v !== m.params[name]) moved.add(name);
    }
    const group = groups[groupOf.get(m.id) ?? -1];
    if (!m.bypass && m.type === 'vca' && group) {
      let work = 0;
      const pd = def.params.find((p) => p.name === 'gain')!;
      const base = Math.round(paramOf(m, 'gain') * 65536);
      for (let part = 0; part < group.cfg.parts; part++) {
        // Match apply_flaws: the level scales the Q16 base gain before the gain fast path is chosen.
        const level = flawOf(group.cfg, part).level;
        const scaled = Math.floor(base * Math.floor(level * 65536 / 100) / 65536) / 65536;
        const gain = Math.max(pd.min, Math.min(pd.max, scaled));
        work += runCost({ ...m, params: { ...m.params, gain } }, t, inputs, outputs, moved, table.note);
      }
      one += work / group.cfg.parts;
    } else if (!m.bypass && m.type === 'osc' && OSC_PM_SUM.some((i) => inputs.has(i))) {
      // the summed phase modulation (#518, engine.c osc_pm): the FM path as with pm patched, when any patched index is above 0
      const on = (['pm', 'pm2', 'pm3'] as const).some((k) => inputs.has(k) && (paramOf(m, k) > 0 || moved.has(k)));
      one += runCost({ ...m, params: { ...m.params, pm: on ? Math.max(1, paramOf(m, 'pm')) : 0 } }, t, new Set([...inputs, 'pm']), outputs, moved, table.note) + (on ? t.pmSum ?? 0 : 0);
    } else if (!m.bypass && t.matrix) one += t.run + matrixCost(m, t.matrix, inputs, outputs, moved);
    else one += m.bypass ? table.bypass * outputs.size : runCost(m, t, inputs, outputs, moved, table.note);
    if ((t.firstOff || t.alone) && !m.bypass && !outputs.has(def.outputs[0].name) && !(FIRST_ALSO[m.type] ?? []).some((o) => outputs.has(o))) {
      one -= (t.firstOff ?? 0) + Math.max(0, ...Object.entries(t.firstOffWith ?? {}).filter(([i]) => inputs.has(i)).map(([, v]) => v));
      if (outputs.size === 1) one -= t.alone?.[[...outputs][0]] ?? 0;
    }
    // a pitch input that keeps moving: something that never holds still reaches it (an envelope or a glide only moves for a moment)
    if (t.moving && !m.bypass && p.cables.some((c) => c.to.module === m.id && c.to.port === 'pitch' && keepsMoving(p, c.from.module))) {
      const copies = m.type === 'osc' ? Math.max(Math.round(m.params.unison ?? 1), STACKS[Math.round(m.params.stack ?? 0)]?.length ?? 1) : 1;
      one += t.movingCopies?.[copies - 1] ?? t.moving * copies;
    }
    // a Wavetable on a custom table with pitch shifts (#1473): a pair shifted apart runs two phases (engine.c m_wavetable),
    // counted as the worst case for any such table, at its cost on the cpu-costs model (tools/cpu, C5)
    if (m.type === 'wavetable' && !m.bypass && wtShiftedTable(p, m)) {
      const moving = p.cables.some((c) => c.to.module === m.id && c.to.port === 'pitch' && keepsMoving(p, c.from.module));
      one += moving ? WT_SHIFT_MOVING : WT_SHIFT_STILL;
    }
    if (t.glide && !m.bypass && moved.has('time')) one += t.glide;
    if (t.recompute && !m.bypass && moved.size) one += t.recompute;
    if (t.thru && m.type === 'steps' && inputs.has('keys')) one += t.thru * Math.min(TRACK_POLY, Math.max(1, ...groups.map((g) => g.cfg.parts)));
    if (m.type === 'output') (total += table.output), (counted += table.output);
    const k = ninst(m.id);
    // the type's code and tables come in cold once a block: on its first copy, every other copy finds them warm
    let cold = 0;
    if (t.cold && !m.bypass) {
      one -= t.cold;
      if (!warm.has(m.type)) (warm.add(m.type), (cold = t.cold));
    }
    counted += one * k + cold;
    one *= factor.get(m.id) ?? 1;
    cold *= factor.get(m.id) ?? 1;
    if (group && k >= 2 && m.type !== 'steps') {
      split += one * Math.floor(k / 2);
      splitGroups.add(groupOf.get(m.id)!);
    }
    modules.push({ id: m.id, type: m.type, copies: k, cycles: one * k + cold, ...(stereoAt(fm, i) ? { stereo: true as const } : {}) });
    work.set(m.id, one);
    total += one * k + cold;
  }
  modules.sort((a, b) => b.cycles - a.cycles);
  const oneCoreUs = total / table.cyclesPerUs + table.fixedUs + engineUs;
  const c = table.cores;
  let parted = splitGroups.size;
  if (cores === 2 && c) {
    const { rig, table: tc } = planCosts(table);
    const s = schedule(p, groups, rig, tc, chainHelpers(source), rackTargets(source));
    if (s.on && (scheduleFits?.(s) ?? true)) {
      const each = (m: number): number => work.get(p.modules[m].id) ?? 0;
      const items = s.order.reduce((n, m) => n + each(m) * s.copies[m], 0);
      // (the hand-over and the wait are in the schedule's units: engine.c SCH_SYNC, SCH_FORK)
      const unit = table.schedule ? (64 * table.cyclesPerUs) / table.schedule.cyclesPerUs : 64;
      split = items - scheduleTime(s, scheduleWork(s, each), SCH_SYNC * unit, SCH_FORK * unit);
      parted = 1;
    }
  }
  // the velocity to level unless the FM-1 reports it off (D-1460, D-1461): all of it on core 0, as if no part were split
  // (it cannot under-read)
  const vl = velLevelCounted() ? velLevelUse(source, table) * table.blockUs : 0;
  const us = (cores === 2 && c ? oneCoreUs + c.idleUs - (c.splitEff * split) / table.cyclesPerUs : oneCoreUs) + vl;
  return { cycles: counted, split, splitGroups: parted, oneCoreUs: oneCoreUs + vl, us, velLevelUs: vl, use: us / table.blockUs + CPU_MARGIN, modules };
}

/** what one card costs (#942): its share of the block's time (all its copies), and for a module or assembly inside a poly
 * group what one voice of it costs and how many voices play; `stereo`: a module in stereo mode (#1141), both copies in
 * its share */
export interface CardCost {
  share: number;
  perVoice?: number;
  voices?: number;
  stereo?: true;
}

/** every card's cost: modules and assemblies by id */
export interface CardCosts {
  modules: Map<number, CardCost>;
  assemblies: Map<number, CardCost>;
}

/** each module's card cost by its id, and each assembly's (every module in it, its nested assemblies' too) by its id, from
 * `est` (cpuEstimate of `source`) */
export function cardCosts(source: Patch, est: CpuEstimate, table: CpuTable = CPU): CardCosts {
  const block = table.cyclesPerUs * table.blockUs;
  const modules = new Map<number, CardCost>();
  for (const m of est.modules)
    modules.set(m.id, m.stereo ? { share: m.cycles / block, stereo: true } : m.copies > 1 ? { share: m.cycles / block, perVoice: m.cycles / m.copies / block, voices: m.copies } : { share: m.cycles / block });
  const assemblies = new Map<number, CardCost>();
  for (const a of assembliesOf(source)) {
    let share = 0, perVoice = 0, voices = 0;
    for (const id of deviceModules(source, a)) {
      const c = modules.get(id);
      if (!c) continue;
      share += c.share;
      if (c.voices) (perVoice += c.perVoice!), (voices = Math.max(voices, c.voices));
    }
    assemblies.set(a.id, voices ? { share, perVoice, voices } : { share });
  }
  return { modules, assemblies };
}

/** a card's readout: its share in percent, a poly card's per voice, a stereo module's marked so */
export const cardCostText = (c: CardCost): string =>
  c.voices ? `${(100 * c.perVoice!).toFixed(1)} %/v` : `${(100 * c.share).toFixed(c.share < 0.1 ? 1 : 0)} %${c.stereo ? ' st' : ''}`;

/** what the readout means, for its tooltip */
export function cardCostTitle(c: CardCost): string {
  const what = c.voices
    ? `About ${(100 * c.perVoice!).toFixed(1)} % of the FM-1's audio time a voice, ${(100 * c.share).toFixed(1)} % for its ${c.voices} voices`
    : `About ${(100 * c.share).toFixed(1)} % of the FM-1's audio time${c.stereo ? ', for its two copies (stereo: L and R)' : ''}`;
  return `${what}. A model estimate calibrated on whole factory patches measured on the test rig, not a measurement of this patch on the device. The FM-1 budget at the bottom right lists every card by cost.`;
}
