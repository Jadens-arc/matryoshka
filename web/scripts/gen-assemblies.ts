// SPDX-License-Identifier: GPL-3.0-only
// Writes the factory assemblies (src/assemblies/*.json) that are defined here as small patches: module grid positions,
// cables, the exposed ports (an input with `also` fans out to several inner inputs) and the promoted parameters.
// `voice` and `echo` are kept as files. Run from web/:  npx vite-node scripts/gen-assemblies.ts
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { DEFS, LFO_TEMPO, PD_RANGE_MAX, PD_WAVES, SELECT_N } from '../src/modules';
import { defaultMap, defaultParams, rowDef, STEP_VEL, type ModuleInst, type PolyCards, type Source } from '../src/patch';
import { defIsEngine } from '../src/engines';
import { pinsToParams, type AssemblyDef, type NestedDef, type PortRef, type ParamRef } from '../src/assembly';
import { cardRows } from '../src/preset-cards';
import { clap, drum, DRUM1_FM, DRUM1_HZ, DRUM2_FM, DRUM2_HZ, hihat, kick, multi, ownNoise, sharedNoise, snare, TRIG_NAMES, type Voice } from './verona-voices';
import { columnLabel, rowLabel } from './vcs3-board';
import { updateLineage } from './lineage-lib';
import { junoDef } from './xl/hera-6';

const OUT = new URL('../src/assemblies/', import.meta.url);
/** the touch plates of 8 Lire and Elvira 2: the white keys from F3 (the drum kits' rows, gen-presets.ts KIT_NOTES); their
 * Drum map repeats them over the keybed in blocks of eight white keys (`repeat`, #184: E2..E3, F3..F4, G4..G5, ..), a
 * black key playing the plate of the white key below it. PLATE_KEYS[1] is the F3 block. */
const WHITE = [0, 2, 4, 5, 7, 9, 11];
const whiteFrom = (note: number, n: number): number[] => {
  const out: number[] = [];
  for (let k = note; out.length < n; k++) if (WHITE.includes(k % 12)) out.push(k);
  return out;
};
const PLATE_KEYS = [40, 53, 67, 81].map((start) => whiteFrom(start, 8));
const GX = 320;
const GY = 560;

interface B {
  /** add a module at grid column / row; returns its local id */
  add(type: string, col: number, row: number, params?: Record<string, number>, o?: { p1?: string; p2?: string; att?: [number, number] }): number;
  wire(a: number, ap: string, b: number, bp: string): void;
  /** take out a cable wired above (a part added later that goes between two modules) */
  unwire(a: number, ap: string, b: number, bp: string): void;
  input(label: string, module: number, port: string, ...also: [number, string][]): void;
  output(label: string, module: number, port: string): void;
  /** `col`: a new column of the card starts here; `head`: a heading above it; `span`: a display reaches across this many
   * columns (its own and those to the right); `inner`: the label on a nested card (which has no headings), when it differs */
  param(label: string, module: number, param: string, o?: { col?: boolean; head?: string; group?: boolean; span?: number; inner?: string }): void;
  /** a nested assembly (collapsed) of these modules at grid column / row; a top-level port or parameter of one of its
   * modules is shown on it too (a parent only shows what its children show) */
  nest(name: string, col: number, row: number, members: number[], poly?: PolyCards): void;
  /** an input of a nested assembly only (fed from inside the top level) */
  nestInput(label: string, module: number, port: string, ...also: [number, string][]): void;
  /** an output of a nested assembly only (read inside the top level, e.g. by a scope) */
  nestOutput(label: string, module: number, port: string): void;
  /** a parameter shown on a nested assembly only */
  nestParam(label: string, module: number, param: string): void;
  /** a factory assembly defined above (no nesting of its own) as a nested assembly at grid column / row, with the ports and
   * parameters it shows; returns its modules' ids here, by their ids in the definition */
  include(name: string, col: number, row: number, label?: string): Map<number, number>;
  /** the module with this id (to set what `add` does not: a Steps track's name and pattern, pins) */
  module(id: number): ModuleInst;
}

function build(name: string, category: string, f: (b: B) => void, poly?: PolyCards): AssemblyDef {
  const modules: ModuleInst[] = [];
  const cables: AssemblyDef['cables'] = [];
  const inputs: (PortRef & { also?: { module: number; port: string }[] })[] = [];
  const outputs: PortRef[] = [];
  const params: ParamRef[] = [];
  const nested: NestedDef[] = [];
  const nestedDefs = nested;
  const nestOf = (module: number): NestedDef | undefined => nested.find((n) => n.modules.includes(module));
  const check = (id: number, port: string, dir: 'inputs' | 'outputs'): void => {
    const m = modules[id - 1];
    if (!m || !DEFS[m.type][dir].some((p) => p.name === port)) throw new Error(`${name}: no ${dir} ${port} on module ${id}`);
  };
  const b: B = {
    add(type, col, row, p = {}, o = {}) {
      const def = DEFS[type];
      if (!def) throw new Error(`${name}: no module type ${type}`);
      for (const k of Object.keys(p)) if (!def.params.some((q) => q.name === k)) throw new Error(`${name}: ${type} has no parameter ${k}`);
      const map = defaultMap(def) as Record<Source, string[]>;
      if (o.p1) map.p1 = [o.p1];
      if (o.p2) map.p2 = [o.p2];
      const m: ModuleInst = { id: modules.length + 1, type, x: col * GX, y: row * GY, params: { ...defaultParams(def), ...p } };
      if (def.paramInputs) {
        m.att = o.att ?? [1, 1];
        m.map = map;
      }
      modules.push(m);
      return m.id;
    },
    wire(a, ap, bb, bp) {
      check(a, ap, 'outputs');
      check(bb, bp, 'inputs');
      cables.push({ from: { module: a, port: ap }, to: { module: bb, port: bp } });
    },
    unwire(a, ap, bb, bp) {
      const i = cables.findIndex((c) => c.from.module === a && c.from.port === ap && c.to.module === bb && c.to.port === bp);
      if (i < 0) throw new Error(`${name}: no cable ${a}.${ap} -> ${bb}.${bp}`);
      cables.splice(i, 1);
    },
    input(label, module, port, ...also) {
      check(module, port, 'inputs');
      for (const [m, p] of also) check(m, p, 'inputs');
      const ref = { module, port, label, ...(also.length ? { also: also.map(([m, p]) => ({ module: m, port: p })) } : {}) };
      inputs.push(ref);
      for (const m of [module, ...also.map(([m]) => m)]) {
        const n = nestOf(m);
        if (n && !n.inputs.includes(ref)) n.inputs.push(ref);
      }
    },
    output(label, module, port) {
      check(module, port, 'outputs');
      outputs.push({ module, port, label });
      const n = nestOf(module);
      if (n && !n.outputs.some((r) => r.module === module && r.port === port)) n.outputs.push({ module, port, label });
    },
    param(label, module, param, o = {}) {
      const m = modules[module - 1];
      if (!m || !rowDef(DEFS[m.type], param)) throw new Error(`${name}: no parameter ${param} on module ${module}`);
      params.push({ module, param, label, ...(o.col && params.length ? { col: true as const } : {}), ...(o.head ? { head: o.head } : {}), ...(o.group && params.length ? { group: true as const } : {}), ...(o.span && o.span > 1 ? { span: o.span } : {}) });
      const n = nestOf(module);
      if (n && !n.params.some((r) => r.module === module && r.param === param)) n.params.push({ module, param, label: o.inner ?? label });
    },
    nestParam(label, module, param) {
      const m = modules[module - 1];
      const n = nestOf(module);
      if (!m || !rowDef(DEFS[m.type], param) || !n) throw new Error(`${name}: ${label} is not a parameter on a nested assembly`);
      n.params.push({ module, param, label });
    },
    include(from, col, row, label) {
      const d = defs.find((x) => x.name === from);
      if (!d || d.assemblies?.length) throw new Error(`${name}: cannot include ${from}`);
      const ids = new Map<number, number>();
      for (const src of d.modules) {
        const m: ModuleInst = { ...structuredClone(src), id: modules.length + 1, x: col * GX + src.x, y: row * GY + src.y };
        modules.push(m);
        ids.set(src.id, m.id);
      }
      for (const c of d.cables) b.wire(ids.get(c.from.module)!, c.from.port, ids.get(c.to.module)!, c.to.port);
      b.nest(label ?? from, col, row, [...ids.values()]);
      const nested = nestedDefs.at(-1)!;
      nested.name = from;
      for (const r of d.inputs as (PortRef & { also?: { module: number; port: string }[] })[])
        b.nestInput(r.label ?? r.port, ids.get(r.module)!, r.port, ...(r.also ?? []).map((a) => [ids.get(a.module)!, a.port] as [number, string]));
      for (const r of d.outputs) b.nestOutput(r.label ?? r.port, ids.get(r.module)!, r.port);
      for (const r of d.params) b.nestParam(r.label ?? r.param, ids.get(r.module)!, r.param);
      return ids;
    },
    module(id) {
      const m = modules[id - 1];
      if (!m) throw new Error(`${name}: no module ${id}`);
      return m;
    },
    nest(label, col, row, members, poly) {
      for (const m of members) if (!modules[m - 1] || nestOf(m)) throw new Error(`${name}: module ${m} cannot join ${label}`);
      nested.push({ id: nested.length + 1, name: label, label, x: col * GX, y: row * GY, open: false, modules: members, inputs: [], outputs: [], params: [], ...(poly ? { poly: { ...poly } } : {}) });
    },
    nestOutput(label, module, port) {
      check(module, port, 'outputs');
      const n = nestOf(module);
      if (!n) throw new Error(`${name}: ${label} is not on a nested assembly`);
      n.outputs.push({ module, port, label });
    },
    nestInput(label, module, port, ...also) {
      check(module, port, 'inputs');
      for (const [m, p] of also) check(m, p, 'inputs');
      const n = nestOf(module);
      if (!n || also.some(([m]) => nestOf(m) !== n)) throw new Error(`${name}: ${label} is not on one nested assembly`);
      n.inputs.push({ module, port, label, ...(also.length ? { also: also.map(([m, p]) => ({ module: m, port: p })) } : {}) });
    },
  };
  f(b);
  // drums are played by short trigs (a Steps track's gate is a fraction of a step): their level / rate envelopes are
  // one-shot, so the decay rows set the sound, not the trig's length
  if (category === 'Drums') for (const m of modules) if (m.type === 'env') m.params.shot = 1;
  return {
    format: 'matryoshka-assembly', version: 1, name, category, modules, cables, inputs, outputs, params,
    ...(nested.length ? { children: nested.map((n) => n.id), assemblies: nested } : {}),
    ...(poly ? { poly: { ...poly } } : {}),
  };
}

const defs: AssemblyDef[] = [];
/** category: the shelf of the editor's assembly browser (CATEGORIES in src/assemblies.ts) */
/** `poly`: a poly assembly (voice cards: its modules run once per voice of the Voice allocator that feeds them), with its flaws */
const asm = (name: string, category: string, f: (b: B) => void, poly?: PolyCards): void => {
  defs.push(build(name, category, f, poly));
};

// an FM operator: oscillator, DX-style level / rate envelope, VCA
asm('operator', 'Voices', (b) => {
  const osc = b.add('osc', 0, 0, { wave: 0, level: 1 });
  const env = b.add('env', 1, 0, { l1: 1, r1: 0.002, l2: 0.6, r2: 0.3, l3: 0.4, r3: 1, l4: 0, r4: 0.3 });
  const vca = b.add('vca', 2, 0);
  b.wire(osc, 'out', vca, 'in');
  b.wire(env, 'env', vca, 'cv');
  b.input('pitch', osc, 'pitch');
  b.input('gate', env, 'gate');
  b.input('pm', osc, 'pm');
  b.input('level cv', vca, 'p1');
  b.output('out', vca, 'out');
  b.param('ratio', osc, 'coarse', { head: 'oscillator' });
  b.param('detune', osc, 'fine');
  b.param('index', osc, 'pm');
  b.param('feedback', osc, 'fb');
  b.param('level', vca, 'gain');
  for (const q of ['l1', 'r1', 'l2', 'r2', 'l3', 'r3', 'l4', 'r4']) b.param(q, env, q, q === 'l1' ? { head: 'envelope' } : {});
});

// two operators: a modulator with its own envelope into the carrier's phase, the carrier with its envelope
asm('fm pair', 'Voices', (b) => {
  const mod = b.add('osc', 0, 0, { wave: 0, coarse: 12, level: 1 });
  const menv = b.add('env', 1, 0, { l1: 1, r1: 0.002, l2: 0.3, r2: 0.4, l3: 0.2, r3: 1, l4: 0, r4: 0.3 });
  const mvca = b.add('vca', 2, 0);
  const car = b.add('osc', 0, 1, { wave: 0, pm: 3, level: 0.8 });
  const cenv = b.add('env', 1, 1, { l1: 1, r1: 0.003, l2: 0.7, r2: 0.3, l3: 0.6, r3: 1, l4: 0, r4: 0.4 });
  const cvca = b.add('vca', 2, 1);
  b.wire(mod, 'out', mvca, 'in');
  b.wire(menv, 'env', mvca, 'cv');
  b.wire(mvca, 'out', car, 'pm');
  b.wire(car, 'out', cvca, 'in');
  b.wire(cenv, 'env', cvca, 'cv');
  b.input('pitch', car, 'pitch', [mod, 'pitch']);
  b.input('gate', cenv, 'gate', [menv, 'gate']);
  b.output('out', cvca, 'out');
  b.param('index', car, 'pm');
  b.param('ratio', mod, 'coarse');
  b.param('feedback', mod, 'fb');
  b.param('mod decay', menv, 'r2');
  b.param('mod sustain', menv, 'l3');
  b.param('attack', cenv, 'r1');
  b.param('release', cenv, 'r4');
});

// wavetable fm (#1337): the fm pair with a wavetable as the carrier. A wavetable has a pm input of its own, but here the
// Freq shifter at 0 Hz does it through its pm input, the way any sound can be a carrier: every partial of the wavetable gets
// the same index
asm('wavetable fm', 'Voices', (b) => {
  const mod = b.add('osc', 0, 0, { wave: 0, coarse: 12, level: 1 });
  const menv = b.add('env', 1, 0, { l1: 1, r1: 0.002, l2: 0.3, r2: 0.6, l3: 0.15, r3: 1, l4: 0, r4: 0.3 });
  const mvca = b.add('vca', 2, 0);
  const wt = b.add('wavetable', 0, 1, { bank: 2, pos: 0.4, level: 0.8 });
  const fs = b.add('shift', 1, 1, { shift: 0, mix: 1, pm: 2.5 });
  const cenv = b.add('env', 2, 1, { l1: 1, r1: 0.003, l2: 0.7, r2: 0.3, l3: 0.6, r3: 1, l4: 0, r4: 0.4 });
  const cvca = b.add('vca', 3, 1);
  b.wire(mod, 'out', mvca, 'in');
  b.wire(menv, 'env', mvca, 'cv');
  b.wire(mvca, 'out', fs, 'pm');
  b.wire(wt, 'out', fs, 'in');
  b.wire(fs, 'up', cvca, 'in');
  b.wire(cenv, 'env', cvca, 'cv');
  b.input('pitch', wt, 'pitch', [mod, 'pitch']);
  b.input('gate', cenv, 'gate', [menv, 'gate']);
  b.output('out', cvca, 'out');
  b.param('index', fs, 'pm');
  b.param('ratio', mod, 'coarse');
  b.param('bank', wt, 'bank');
  b.param('position', wt, 'pos');
  b.param('mod decay', menv, 'r2');
  b.param('attack', cenv, 'r1');
  b.param('release', cenv, 'r4');
});

// a boom kick (808 style): a sine with a short, shallow pitch drop and a long decay, no click: five modules
asm('boom kick', 'Drums', (b) => {
  const osc = b.add('osc', 0, 0, { wave: 0, coarse: -29, level: 1 });
  const penv = b.add('env', 1, 0, { l1: 1, r1: 0.001, l2: 0, r2: 0.04, l3: 0, r3: 0.1, l4: 0, r4: 0.05 });
  const sc = b.add('scale', 2, 0, { gain: 0.7, offset: 0 });
  const aenv = b.add('env', 0, 1, { l1: 1, r1: 0.001, l2: 0.6, r2: 0.15, l3: 0, r3: 0.6, l4: 0, r4: 0.1 });
  const vca = b.add('vca', 1, 1);
  b.wire(penv, 'env', sc, 'in');
  b.wire(sc, 'out', osc, 'pitch');
  b.wire(osc, 'out', vca, 'in');
  b.wire(aenv, 'env', vca, 'cv');
  b.input('gate', aenv, 'gate', [penv, 'gate']);
  b.output('out', vca, 'out');
  b.param('tune', osc, 'coarse');
  b.param('drop', sc, 'gain');
  b.param('drop time', penv, 'r2');
  b.param('decay', aenv, 'r3');
});

// a kick (909 style): a sine with a fast pitch drop, a decaying amplitude envelope, a 1 ms noise click and a little drive
asm('kick', 'Drums', (b) => {
  const osc = b.add('osc', 0, 0, { wave: 0, coarse: -26, level: 1 });
  const penv = b.add('env', 1, 0, { l1: 1, r1: 0.001, l2: 0, r2: 0.07, l3: 0, r3: 0.1, l4: 0, r4: 0.05 });
  const sc = b.add('scale', 2, 0, { gain: 2.5, offset: 0 });
  const aenv = b.add('env', 0, 1, { l1: 1, r1: 0.001, l2: 0.5, r2: 0.12, l3: 0, r3: 0.35, l4: 0, r4: 0.05 });
  const vca = b.add('vca', 1, 1);
  const drive = b.add('shape', 2, 1, { drive: 1.6, mode: 0, level: 0.9 });
  const nz = b.add('noise', 3, 0, { level: 0.5 });
  const cenv = b.add('env', 3, 1, { l1: 1, r1: 0.001, l2: 0, r2: 0.002, l3: 0, r3: 0.002, l4: 0, r4: 0.002 });
  const cvca = b.add('vca', 4, 0);
  const mix = b.add('mixer', 4, 1, { l1: 1, l2: 0.6, l3: 0, l4: 0 });
  b.wire(penv, 'env', sc, 'in');
  b.wire(sc, 'out', osc, 'pitch');
  b.wire(osc, 'out', vca, 'in');
  b.wire(aenv, 'env', vca, 'cv');
  b.wire(nz, 'out', cvca, 'in');
  b.wire(cenv, 'env', cvca, 'cv');
  b.wire(vca, 'out', mix, 'in1');
  b.wire(cvca, 'out', mix, 'in2');
  b.wire(mix, 'out', drive, 'in');
  b.input('gate', aenv, 'gate', [penv, 'gate'], [cenv, 'gate']);
  b.output('out', drive, 'out');
  b.param('tune', osc, 'coarse');
  b.param('drop', sc, 'gain');
  b.param('drop time', penv, 'r2');
  b.param('decay', aenv, 'r3');
  b.param('punch', aenv, 'r2');
  b.param('click', mix, 'l2');
  b.param('drive', drive, 'drive');
});

// a clap: a noise band with a flam (a two-bump envelope on a 20 ms trigger) and a longer tail
asm('clap', 'Drums', (b) => {
  const nz = b.add('noise', 0, 0, { level: 1 });
  const flt = b.add('filter', 1, 0, { cutoff: 1200, res: 0.55 });
  const pl = b.add('pulse', 0, 1, { time: 0.02 });
  const fenv = b.add('env', 1, 1, { l1: 1, r1: 0.001, l2: 0.1, r2: 0.01, l3: 0.9, r3: 0.008, l4: 0, r4: 0.01 });
  const fvca = b.add('vca', 2, 0);
  const tenv = b.add('env', 2, 1, { l1: 1, r1: 0.001, l2: 0, r2: 0.12, l3: 0, r3: 0.1, l4: 0, r4: 0.05 });
  const tvca = b.add('vca', 3, 0, { gain: 0.7 });
  const mix = b.add('mixer', 3, 1, { l1: 0.9, l2: 0.9, l3: 0, l4: 0 });
  b.wire(nz, 'out', flt, 'in');
  b.wire(flt, 'bp', fvca, 'in');
  b.wire(flt, 'bp', tvca, 'in');
  b.wire(pl, 'out', fenv, 'gate');
  b.wire(fenv, 'env', fvca, 'cv');
  b.wire(tenv, 'env', tvca, 'cv');
  b.wire(fvca, 'out', mix, 'in1');
  b.wire(tvca, 'out', mix, 'in2');
  b.input('gate', pl, 'trig', [tenv, 'gate']);
  b.output('out', mix, 'out');
  b.param('tone', flt, 'cutoff');
  b.param('tail', tenv, 'r2');
  b.param('flam', fenv, 'r2');
  b.param('tail level', tvca, 'gain');
});

// a rim shot / cross-stick: a 2 ms strike into a short inharmonic modal body and a tuned comb for the stick
asm('rim', 'Drums', (b) => {
  const pl = b.add('pulse', 0, 0, { time: 0.002 });
  const hit = b.add('scale', 0, 1, { gain: 0.06, offset: 0 });
  const md = b.add('modal', 1, 0, { coarse: 12, decay: 0.06, struct: 0.6, bright: 0.8, damp: 0.2 });
  const cb = b.add('comb', 2, 0, { coarse: 24, fb: 0.6, damp: 0.5, mix: 0.5 });
  b.wire(pl, 'out', hit, 'in');
  b.wire(hit, 'out', md, 'in');
  b.wire(md, 'out', cb, 'in');
  b.input('gate', pl, 'trig');
  b.output('out', cb, 'out');
  b.param('tune', md, 'coarse');
  b.param('decay', md, 'decay');
  b.param('stick', cb, 'mix');
  b.param('body', md, 'struct');
  b.param('hit', hit, 'gain');
});

// hi-hats: a detuned square cluster plus noise through a 7 kHz high pass; `gate` is the closed hat (short), `open` the open
// one (long), and the closed hat chokes the open one (a 250 ms pulse on the closed trigger shuts the open hat's VCA)
asm('hats', 'Drums', (b) => {
  const osc = b.add('osc', 0, 0, { wave: 3, coarse: 38, level: 0.6, unison: 5, detune: 90, pw: 0.3 });
  const nz = b.add('noise', 1, 0, { level: 0.5 });
  const src = b.add('mixer', 2, 0, { l1: 0.7, l2: 0.7, l3: 0, l4: 0 });
  const flt = b.add('filter', 3, 0, { cutoff: 7000, res: 0.2 });
  const cenv = b.add('env', 0, 1, { l1: 1, r1: 0.001, l2: 0.3, r2: 0.02, l3: 0, r3: 0.07, l4: 0, r4: 0.02 });
  const cvca = b.add('vca', 1, 1);
  const oenv = b.add('env', 2, 1, { l1: 1, r1: 0.001, l2: 0.4, r2: 0.05, l3: 0, r3: 0.45, l4: 0, r4: 0.05 });
  const ovca = b.add('vca', 3, 1);
  const choke = b.add('pulse', 0, 2, { time: 0.25 });
  const inv = b.add('scale', 1, 2, { gain: -1, offset: 1 });
  const cvca2 = b.add('vca', 2, 2);
  const mix = b.add('mixer', 3, 2, { l1: 0.9, l2: 0.9, l3: 0, l4: 0 });
  b.wire(osc, 'out', src, 'in1');
  b.wire(nz, 'out', src, 'in2');
  b.wire(src, 'out', flt, 'in');
  b.wire(flt, 'hp', cvca, 'in');
  b.wire(flt, 'hp', ovca, 'in');
  b.wire(cenv, 'env', cvca, 'cv');
  b.wire(oenv, 'env', ovca, 'cv');
  b.wire(choke, 'out', inv, 'in');
  b.wire(ovca, 'out', cvca2, 'in');
  b.wire(inv, 'out', cvca2, 'cv');
  b.wire(cvca, 'out', mix, 'in1');
  b.wire(cvca2, 'out', mix, 'in2');
  b.input('gate', cenv, 'gate', [choke, 'trig']);
  b.input('open', oenv, 'gate');
  b.output('out', mix, 'out');
  b.param('decay', cenv, 'r3');
  b.param('open decay', oenv, 'r3');
  b.param('tone', flt, 'cutoff');
  b.param('metal', src, 'l1');
  b.param('noise', src, 'l2');
});

// a cowbell: two squares a sixth apart through a band pass and a short envelope
asm('cowbell', 'Drums', (b) => {
  const o1 = b.add('osc', 0, 0, { wave: 3, coarse: 14, fine: -5, level: 0.7 });
  const o2 = b.add('osc', 0, 1, { wave: 3, coarse: 20, fine: 30, level: 0.7 });
  const mix = b.add('mixer', 1, 0, { l1: 0.7, l2: 0.7, l3: 0, l4: 0 });
  const flt = b.add('filter', 2, 0, { cutoff: 1000, res: 0.5 });
  const env = b.add('env', 1, 1, { l1: 1, r1: 0.001, l2: 0.3, r2: 0.02, l3: 0, r3: 0.3, l4: 0, r4: 0.03 });
  const vca = b.add('vca', 2, 1);
  b.wire(o1, 'out', mix, 'in1');
  b.wire(o2, 'out', mix, 'in2');
  b.wire(mix, 'out', flt, 'in');
  b.wire(flt, 'bp', vca, 'in');
  b.wire(env, 'env', vca, 'cv');
  b.input('gate', env, 'gate');
  b.output('out', vca, 'out');
  b.param('tune', o1, 'coarse');
  b.param('tune 2', o2, 'coarse');
  b.param('decay', env, 'r3');
  b.param('tone', flt, 'cutoff');
});

// a tom: a harmonic modal body struck by a 2 ms pulse, with a pitch drop; `tune` picks the size
asm('tom', 'Drums', (b) => {
  const pl = b.add('pulse', 0, 0, { time: 0.002 });
  const hit = b.add('scale', 2, 0, { gain: 0.015, offset: 0 });
  const md = b.add('modal', 1, 0, { coarse: -12, decay: 0.5, struct: 0, bright: 0.4, damp: 0.5 });
  const denv = b.add('env', 0, 1, { l1: 1, r1: 0.001, l2: 0, r2: 0.08, l3: 0, r3: 0.1, l4: 0, r4: 0.05 });
  const sc = b.add('scale', 1, 1, { gain: 0.6, offset: 0 });
  b.wire(pl, 'out', hit, 'in');
  b.wire(hit, 'out', md, 'in');
  b.wire(denv, 'env', sc, 'in');
  b.wire(sc, 'out', md, 'pitch');
  b.input('gate', pl, 'trig', [denv, 'gate']);
  b.output('out', md, 'out');
  b.param('tune', md, 'coarse');
  b.param('decay', md, 'decay');
  b.param('drop', sc, 'gain');
  b.param('bright', md, 'bright');
  b.param('hit', hit, 'gain');
});

// a tabla / membrane: a slightly inharmonic modal head hit by a pulse and a noise slap; velocity opens `bright`, a slow
// envelope bends the pitch down (the bass drum's "ghe")
asm('tabla', 'Drums', (b) => {
  const pl = b.add('pulse', 0, 0, { time: 0.0015 });
  const nz = b.add('noise', 1, 0, { level: 1 });
  const nenv = b.add('env', 2, 0, { l1: 1, r1: 0.001, l2: 0, r2: 0.008, l3: 0, r3: 0.01, l4: 0, r4: 0.01 });
  const nvca = b.add('vca', 3, 0, { gain: 0.3 });
  const exc = b.add('mixer', 0, 1, { l1: 0.03, l2: 0.03, l3: 0, l4: 0 });
  const md = b.add('modal', 1, 1, { coarse: -5, decay: 0.6, struct: 0.15, bright: 0.35, damp: 0.5 }, { p1: 'bright', att: [0.5, 1] });
  const denv = b.add('env', 2, 1, { l1: 1, r1: 0.001, l2: 0, r2: 0.25, l3: 0, r3: 0.1, l4: 0, r4: 0.05 });
  const sc = b.add('scale', 3, 1, { gain: 0.3, offset: 0 });
  b.wire(pl, 'out', exc, 'in1');
  b.wire(nz, 'out', nvca, 'in');
  b.wire(nenv, 'env', nvca, 'cv');
  b.wire(nvca, 'out', exc, 'in2');
  b.wire(exc, 'out', md, 'in');
  b.wire(denv, 'env', sc, 'in');
  b.wire(sc, 'out', md, 'pitch');
  b.input('gate', pl, 'trig', [nenv, 'gate'], [denv, 'gate']);
  b.input('vel', md, 'p1');
  b.input('pitch', md, 'pitch');
  b.output('out', md, 'out');
  b.param('tune', md, 'coarse');
  b.param('decay', md, 'decay');
  b.param('drop', sc, 'gain');
  b.param('drop time', denv, 'r2');
  b.param('slap', nvca, 'gain');
});

// a snare: a noise burst through a high pass and a short sine body, mixed
asm('snare', 'Drums', (b) => {
  const nz = b.add('noise', 0, 0, { level: 1 });
  const flt = b.add('filter', 1, 0, { cutoff: 1500, res: 0.3 });
  const nvca = b.add('vca', 2, 0);
  const nenv = b.add('env', 3, 0, { l1: 1, r1: 0.001, l2: 0.3, r2: 0.06, l3: 0, r3: 0.18, l4: 0, r4: 0.03 });
  const osc = b.add('osc', 0, 1, { wave: 0, coarse: -7, level: 1 });
  const bvca = b.add('vca', 1, 1);
  const benv = b.add('env', 2, 1, { l1: 1, r1: 0.001, l2: 0.2, r2: 0.05, l3: 0, r3: 0.08, l4: 0, r4: 0.03 });
  const mix = b.add('mixer', 3, 1, { l1: 0.8, l2: 0.6, l3: 0, l4: 0 });
  b.wire(nz, 'out', flt, 'in');
  b.wire(flt, 'hp', nvca, 'in');
  b.wire(nenv, 'env', nvca, 'cv');
  b.wire(osc, 'out', bvca, 'in');
  b.wire(benv, 'env', bvca, 'cv');
  b.wire(nvca, 'out', mix, 'in1');
  b.wire(bvca, 'out', mix, 'in2');
  b.input('gate', nenv, 'gate', [benv, 'gate']);
  b.output('out', mix, 'out');
  b.param('snap', flt, 'cutoff');
  b.param('decay', nenv, 'r3');
  b.param('noise', mix, 'l1');
  b.param('body', mix, 'l2', { group: true });
  b.param('body tune', osc, 'coarse');
});

// a hi-hat: noise through a high pass with a very short envelope
asm('hihat', 'Drums', (b) => {
  const nz = b.add('noise', 0, 0, { level: 1 });
  const flt = b.add('filter', 1, 0, { cutoff: 4000, res: 0.2 });
  const vca = b.add('vca', 2, 0, { gain: 0.8 });
  const env = b.add('env', 0, 1, { l1: 1, r1: 0.001, l2: 0.25, r2: 0.03, l3: 0, r3: 0.09, l4: 0, r4: 0.02 });
  b.wire(nz, 'out', flt, 'in');
  b.wire(flt, 'hp', vca, 'in');
  b.wire(env, 'env', vca, 'cv');
  b.input('gate', env, 'gate');
  b.output('out', vca, 'out');
  b.param('decay', env, 'r3');
  b.param('tone', flt, 'cutoff');
  b.param('level', vca, 'gain');
});

// a drum kit (#93, rebuilt for #137): keys in (a Steps track's keys out, or Main's keys) into a Drum map whose eight rows
// (General MIDI notes) play the factory drums, nested as cards: kick, snare, clap, the hats' closed and open gates (one
// hats assembly, so the open hat chokes), tom, rim, cowbell; two mixers. Each drum goes through a VCA whose cv is its
// row's velocity, gain 127 / 100, so a note at the default velocity (STEP_VEL 100) plays it at its own level (the hats
// follow the closed hat's velocity). The collapsed card shows the drums' main settings and the levels.
asm('drum kit', 'Drums', (b) => {
  const map = b.add('drummap', 0, 0, {});
  const mixA = b.add('mixer', 4, 0, { l1: 0.8, l2: 0.45, l3: 0.5, l4: 1 });
  const mixB = b.add('mixer', 4, 1, { l1: 0.35, l2: 0.45, l3: 0.35, l4: 0.3 });
  //            assembly     label      map rows (gate inputs)        settings                                      mixer, input
  const drums: [string, string, [number, string][], Record<string, number>, number, string][] = [
    ['boom kick', 'kick', [[1, 'gate']], {}, mixA, 'in1'],
    ['snare', 'snare', [[2, 'gate']], { 'body tune': 2, decay: 0.1, noise: 0.45, body: 0.75 }, mixA, 'in2'],
    ['clap', 'clap', [[3, 'gate']], {}, mixA, 'in3'],
    ['hats', 'hats', [[4, 'gate'], [5, 'open']], {}, mixB, 'in1'],
    ['tom', 'tom', [[6, 'gate']], {}, mixB, 'in2'],
    ['rim', 'rim', [[7, 'gate']], {}, mixB, 'in3'],
    ['cowbell', 'cowbell', [[8, 'gate']], {}, mixB, 'in4'],
  ];
  const rowOf = (from: string, ids: Map<number, number>, label: string): { module: number; param: string } => {
    const r = defs.find((d) => d.name === from)!.params.find((q) => q.label === label);
    if (!r) throw new Error(`drum kit: ${from} has no ${label}`);
    return { module: ids.get(r.module)!, param: r.param };
  };
  const shown: { label: string; at: { module: number; param: string } }[] = [];
  drums.forEach(([from, label, rows, settings, mix, port], i) => {
    const y = i * 0.55;
    const ids = b.include(from, 2, y, label);
    for (const [name, v] of Object.entries(settings)) {
      const r = rowOf(from, ids, name);
      b.module(r.module).params[r.param] = v;
    }
    for (const [row, input] of rows) {
      const into = defs.find((d) => d.name === from)!.inputs.find((q) => q.label === input)!;
      for (const t of [into, ...(into.also ?? [])]) b.wire(map, `g${row}`, ids.get(t.module)!, t.port);
    }
    const out = defs.find((d) => d.name === from)!.outputs[0];
    const vel = b.add('vca', 3, y, { gain: 127 / STEP_VEL });
    b.wire(ids.get(out.module)!, out.port, vel, 'in');
    b.wire(map, `v${rows[0][0]}`, vel, 'cv');
    b.wire(vel, 'out', mix, port);
    if (from === 'boom kick') shown.push({ label: 'kick tune', at: rowOf(from, ids, 'tune') }, { label: 'kick decay', at: rowOf(from, ids, 'decay') });
    if (from === 'snare') shown.push({ label: 'snare tone', at: rowOf(from, ids, 'body tune') }, { label: 'snare noise', at: rowOf(from, ids, 'noise') });
    if (from === 'clap') shown.push({ label: 'clap tail', at: rowOf(from, ids, 'tail') });
    if (from === 'hats') shown.push({ label: 'hat decay', at: rowOf(from, ids, 'decay') }, { label: 'open decay', at: rowOf(from, ids, 'open decay') });
    if (from === 'tom') shown.push({ label: 'tom tune', at: rowOf(from, ids, 'tune') });
    if (from === 'cowbell') shown.push({ label: 'cowbell tune', at: rowOf(from, ids, 'tune') });
  });
  b.wire(mixB, 'out', mixA, 'in4');
  b.input('keys', map, 'keys');
  // the level row (#448): a one-input mixer after the mixers, set by gen-presets for loudness
  const level = b.add('mixer', 8, 0, { l1: 0.5, l2: 0, l3: 0, l4: 0 });
  b.wire(mixA, 'out', level, 'in1');
  b.output('out', level, 'out');
  const half = Math.ceil((shown.length + 3) / 2); // the knobs and the three levels in two columns
  shown.forEach(({ label, at }, i) => b.param(label, at.module, at.param, i === 0 ? { head: 'drums' } : i === half ? { col: true } : {}));
  b.param('kick level', mixA, 'l1');
  b.param('snare level', mixA, 'l2');
  b.param('hats level', mixB, 'l1');
  b.param('level', level, 'l1');
});

// a plucked string with a tracking low pass for the body
asm('pluck', 'Voices', (b) => {
  const str = b.add('string', 0, 0, { decay: 2, damp: 0.3, burst: 0, level: 0.8 });
  const flt = b.add('filter', 1, 0, { cutoff: 3000, res: 0.1, track: 1 });
  b.wire(str, 'out', flt, 'in');
  b.input('pitch', str, 'pitch');
  b.input('gate', str, 'gate');
  b.input('exc', str, 'exc');
  b.output('out', flt, 'lp24');
  b.param('decay', str, 'decay');
  b.param('damp', str, 'damp');
  b.param('pick', str, 'burst');
  b.param('tone', flt, 'cutoff');
});

// a wavetable pad: slow sweep of the frame position, low pass, slow envelope
asm('wavetable pad', 'Voices', (b) => {
  const wt = b.add('wavetable', 0, 0, { bank: 2, pos: 0.3, level: 0.7 }, { p1: 'pos', att: [0.5, 1] });
  const lfo = b.add('lfo', 1, 0, { wave: 1, rate: 0.15, depth: 1 });
  const flt = b.add('filter', 2, 0, { cutoff: 2500, res: 0.2 });
  const env = b.add('adsr', 0, 1, { a: 0.4, d: 0.5, s: 0.8, r: 0.8 });
  const vca = b.add('vca', 1, 1);
  b.wire(lfo, 'out', wt, 'p1');
  b.wire(wt, 'out', flt, 'in');
  b.wire(flt, 'lp24', vca, 'in');
  b.wire(env, 'env', vca, 'cv');
  b.input('pitch', wt, 'pitch');
  b.input('gate', env, 'gate');
  b.output('out', vca, 'out');
  b.param('bank', wt, 'bank');
  b.param('position', wt, 'pos');
  b.param('sweep', lfo, 'rate');
  b.param('cutoff', flt, 'cutoff');
  b.param('attack', env, 'a');
  b.param('release', env, 'r');
});

// a sub bass: glide, a square an octave down, a dark tracking low pass
asm('sub bass', 'Voices', (b) => {
  const gl = b.add('glide', 0, 0, { time: 0.08 });
  const osc = b.add('osc', 1, 0, { wave: 3, coarse: -12, level: 0.8 });
  const flt = b.add('filter', 2, 0, { cutoff: 300, res: 0.3, track: 1 });
  const env = b.add('adsr', 0, 1, { a: 0.005, d: 0.2, s: 0.8, r: 0.1 });
  const vca = b.add('vca', 1, 1);
  b.wire(gl, 'out', osc, 'pitch');
  b.wire(osc, 'out', flt, 'in');
  b.wire(flt, 'lp24', vca, 'in');
  b.wire(env, 'env', vca, 'cv');
  b.input('pitch', gl, 'in');
  b.input('gate', env, 'gate');
  b.output('out', vca, 'out');
  b.param('glide', gl, 'time');
  b.param('cutoff', flt, 'cutoff');
  b.param('res', flt, 'res');
  b.param('release', env, 'r');
});

// a vowel voice: a saw through the vowel filter swept by an LFO
asm('vowel voice', 'Voices', (b) => {
  const osc = b.add('osc', 0, 0, { wave: 2, level: 0.8 });
  const vow = b.add('vowel', 1, 0, { vowel: 0, res: 0.6, level: 0.8 });
  const lfo = b.add('lfo', 2, 0, { wave: 1, rate: 0.3, depth: 1 });
  const sc = b.add('scale', 3, 0, { gain: 2, offset: 2 });
  const env = b.add('adsr', 0, 1, { a: 0.05, d: 0.3, s: 0.7, r: 0.3 });
  const vca = b.add('vca', 1, 1);
  b.wire(osc, 'out', vow, 'in');
  b.wire(lfo, 'out', sc, 'in');
  b.wire(sc, 'out', vow, 'vowel');
  b.wire(vow, 'out', vca, 'in');
  b.wire(env, 'env', vca, 'cv');
  b.input('pitch', osc, 'pitch');
  b.input('gate', env, 'gate');
  b.output('out', vca, 'out');
  b.param('rate', lfo, 'rate');
  b.param('res', vow, 'res');
  b.param('depth', sc, 'gain');
  b.param('release', env, 'r');
});

// a formant speech voice after Dennis Klatt's cascade / parallel synthesizer (MITalk, DECtalk; #1553). The sources: a saw
// for voicing (its -6 dB per octave stands in for the glottal pulse plus the lips' radiation) and one white noise for
// aspiration and frication. Cascade: voicing (AV) and aspiration (AH) through formant resonators in series, Multimode filters
// on lp12 (unity gain below the cutoff, a peak at it: the shape of Klatt's resonator), F1..F3 moved by tracks, F4 fixed.
// Nasals: a Crossfader (AN) brings in the same signal through the nasal pole (lp12 at 270 Hz) and the nasal zero (notch at
// 450 Hz) ahead of F1. Parallel: frication through one band pass whose frequency FF moves (AF: s, sh, the bursts of t, k)
// and frication with no resonance (AB: f, th, the burst of p), added after the cascade. Each Klatt parameter track is an
// Env 8: a step is a target and the time to reach it (a step at the level it already has holds it), so a gate speaks the
// word once. The voicing track holds its step 7 while the gate does (the last sound sings on) and fades in step 8 when it
// falls. A frequency track at level l puts its filter at base * 2^(l * oct) Hz (the filter's cutoff and cvamt).
const KLATT_F = [
  { base: 250, oct: 2, res: 0.85 },
  { base: 700, oct: 2, res: 0.9 },
  { base: 2000, oct: 1, res: 0.9 },
];
const KLATT_FF = { base: 1500, oct: 2, res: 0.75 };
/** one Env 8 step of every track: seconds to reach it, F1 F2 F3 FF (Hz), levels AV AH AF AB AN (0..1, absent 0) */
interface KlattStep { t: number; f1: number; f2: number; f3: number; ff?: number; av: number; ah?: number; af?: number; ab?: number; an?: number }
/** "hello" /h ɛ l oʊ/ */
const KLATT_HELLO: KlattStep[] = [
  { t: 0.01, f1: 530, f2: 1840, f3: 2480, av: 0, ah: 0.5 }, // h: aspiration through the next vowel's formants
  { t: 0.08, f1: 530, f2: 1840, f3: 2480, av: 0, ah: 0.5 },
  { t: 0.04, f1: 530, f2: 1840, f3: 2480, av: 1 }, // ɛ
  { t: 0.1, f1: 530, f2: 1840, f3: 2480, av: 1 },
  { t: 0.05, f1: 360, f2: 1000, f3: 2700, av: 0.7 }, // l
  { t: 0.06, f1: 360, f2: 1000, f3: 2700, av: 0.7 },
  { t: 0.08, f1: 540, f2: 1100, f3: 2300, av: 1 }, // oʊ: o, then gliding to ʊ
  { t: 0.25, f1: 380, f2: 950, f3: 2300, av: 0 }, // AV: the release after the gate falls
];
asm('klatt voice', 'Voices', (b) => {
  const osc = b.add('osc', 0, 0, { wave: 2, coarse: -12, level: 1 });
  const nz = b.add('noise', 1, 0, { level: 1 });
  const av = b.add('vca', 2, 0, { gain: 1 });
  const ah = b.add('vca', 3, 0, { gain: 1 });
  const mix = b.add('mixer', 4, 0, { l1: 0.25, l2: 0.25, l3: 0, l4: 0 }); // the resonances' peaks are loud
  const nasal = b.add('xfade', 0, 1, { mix: 0 });
  const np = b.add('filter', 1, 1, { cutoff: 270, res: 0.7 });
  const nzr = b.add('filter', 2, 1, { cutoff: 450, res: 0.5 });
  const fs = KLATT_F.map((f, k) => b.add('filter', 3 + k, 1, { cutoff: f.base, cvamt: f.oct, res: f.res }));
  const f4 = b.add('filter', 6, 1, { cutoff: 3500, res: 0.8 });
  const af = b.add('vca', 0, 2, { gain: 1 });
  const ab = b.add('vca', 1, 2, { gain: 1 });
  const ffr = b.add('filter', 2, 2, { cutoff: KLATT_FF.base, cvamt: KLATT_FF.oct, res: KLATT_FF.res });
  const out = b.add('mixer', 3, 2, { l1: 1, l2: 0.3, l3: 0.15, l4: 0 });
  const track = (col: number, at: (s: KlattStep) => number, o: { end?: number; sus?: number } = {}): number => {
    const p: Record<string, number> = { sus: o.sus ?? 0, end: o.end ?? 8 };
    KLATT_HELLO.forEach((s, k) => {
      p[`l${k + 1}`] = Math.round(Math.max(0, at(s)) * 100) / 100;
      p[`r${k + 1}`] = s.t;
    });
    return b.add('env8', col, 3, p);
  };
  const ft = KLATT_F.map((f, k) => track(k, (s) => Math.log2([s.f1, s.f2, s.f3][k] / f.base) / f.oct));
  const fft = track(3, (s) => Math.log2((s.ff ?? KLATT_FF.base) / KLATT_FF.base) / KLATT_FF.oct);
  const avt = track(4, (s) => s.av, { sus: 7 });
  const aht = track(5, (s) => s.ah ?? 0);
  const aft = track(6, (s) => s.af ?? 0);
  const abt = track(7, (s) => s.ab ?? 0);
  const ant = track(8, (s) => s.an ?? 0);
  b.wire(osc, 'out', av, 'in');
  for (const v of [ah, af, ab]) b.wire(nz, 'out', v, 'in');
  b.wire(avt, 'env', av, 'cv');
  b.wire(aht, 'env', ah, 'cv');
  b.wire(aft, 'env', af, 'cv');
  b.wire(abt, 'env', ab, 'cv');
  b.wire(av, 'out', mix, 'in1');
  b.wire(ah, 'out', mix, 'in2');
  b.wire(mix, 'out', nasal, 'a');
  b.wire(mix, 'out', np, 'in');
  b.wire(np, 'lp12', nzr, 'in');
  b.wire(nzr, 'notch', nasal, 'b');
  b.wire(ant, 'env', nasal, 'pos');
  b.wire(nasal, 'out', fs[0], 'in');
  fs.forEach((f, k) => {
    b.wire(ft[k], 'env', f, 'cv');
    b.wire(f, 'lp12', k + 1 < fs.length ? fs[k + 1] : f4, 'in');
  });
  b.wire(af, 'out', ffr, 'in');
  b.wire(fft, 'env', ffr, 'cv');
  b.wire(f4, 'lp12', out, 'in1');
  b.wire(ffr, 'bp', out, 'in2');
  b.wire(ab, 'out', out, 'in3');
  b.input('pitch', osc, 'pitch');
  b.input('gate', ft[0], 'gate', [ft[1], 'gate'], [ft[2], 'gate'], [fft, 'gate'], [avt, 'gate'], [aht, 'gate'], [aft, 'gate'], [abt, 'gate'], [ant, 'gate']);
  b.output('out', out, 'out');
  b.param('tune', osc, 'coarse');
  b.param('voice', av, 'gain');
  b.param('breath', ah, 'gain');
  b.param('hiss', af, 'gain');
  b.param('F4', f4, 'cutoff');
});

// ---- the recipes of the factory patches (presets.ts voice() / toOut()), so a patch opens as a few cards

// one oscillator through a filter into a VCA with one ADSR (the filter's cv is exposed for an envelope or LFO)
asm('filter voice', 'Voices', (b) => {
  const osc = b.add('osc', 0, 0, { wave: 2, level: 0.8 });
  const flt = b.add('filter', 1, 0, { cutoff: 1200, res: 0.3 });
  const env = b.add('adsr', 0, 1, { a: 0.01, d: 0.2, s: 0.6, r: 0.3 });
  const vca = b.add('vca', 1, 1);
  b.wire(osc, 'out', flt, 'in');
  b.wire(flt, 'lp12', vca, 'in');
  b.wire(env, 'env', vca, 'cv');
  b.input('pitch', osc, 'pitch');
  b.input('gate', env, 'gate');
  b.input('cutoff cv', flt, 'cv');
  b.output('out', vca, 'out');
  b.param('wave', osc, 'wave');
  b.param('cutoff', flt, 'cutoff');
  b.param('res', flt, 'res');
  for (const q of ['a', 'd', 's', 'r']) b.param(q, env, q);
});

// an oscillator into a VCA with an ADSR: the operator of the FM patches, a plain voice without a filter
asm('adsr operator', 'Voices', (b) => {
  const osc = b.add('osc', 0, 0, { wave: 0, level: 0.8 });
  const env = b.add('adsr', 1, 0, { a: 0.01, d: 0.2, s: 0.6, r: 0.3 });
  const vca = b.add('vca', 2, 0);
  b.wire(osc, 'out', vca, 'in');
  b.wire(env, 'env', vca, 'cv');
  b.input('pitch', osc, 'pitch');
  b.input('gate', env, 'gate');
  b.input('pm', osc, 'pm');
  b.output('out', vca, 'out');
  b.param('wave', osc, 'wave');
  b.param('ratio', osc, 'coarse');
  b.param('index', osc, 'pm');
  b.param('level', osc, 'level');
  for (const q of ['a', 'd', 's', 'r']) b.param(q, env, q);
});

// noise through a filter into a VCA with an ADSR: wind, hats, sweeps
asm('noise voice', 'Voices', (b) => {
  const nz = b.add('noise', 0, 0, { level: 0.6 });
  const flt = b.add('filter', 1, 0, { cutoff: 2000, res: 0.4 });
  const env = b.add('adsr', 0, 1, { a: 0.01, d: 0.2, s: 0.5, r: 0.3 });
  const vca = b.add('vca', 1, 1);
  b.wire(nz, 'out', flt, 'in');
  b.wire(flt, 'bp', vca, 'in');
  b.wire(env, 'env', vca, 'cv');
  b.input('gate', env, 'gate');
  b.input('cutoff cv', flt, 'cv');
  b.output('out', vca, 'out');
  b.param('color', nz, 'color');
  b.param('cutoff', flt, 'cutoff');
  b.param('res', flt, 'res');
  for (const q of ['a', 'd', 's', 'r']) b.param(q, env, q);
});

// two oscillators into a mixer, a filter and a VCA with an ADSR (a third oscillator can go into the mixer's in3)
asm('stack voice', 'Voices', (b) => {
  const o1 = b.add('osc', 0, 0, { wave: 2, level: 0.7 });
  const o2 = b.add('osc', 0, 1, { wave: 2, fine: 8, level: 0.7 });
  const mix = b.add('mixer', 1, 0, { l1: 0.7, l2: 0.7, l3: 0.7, l4: 0 });
  const flt = b.add('filter', 2, 0, { cutoff: 1500, res: 0.2 });
  const env = b.add('adsr', 1, 1, { a: 0.05, d: 0.3, s: 0.7, r: 0.4 });
  const vca = b.add('vca', 2, 1);
  b.wire(o1, 'out', mix, 'in1');
  b.wire(o2, 'out', mix, 'in2');
  b.wire(mix, 'out', flt, 'in');
  b.wire(flt, 'lp12', vca, 'in');
  b.wire(env, 'env', vca, 'cv');
  b.input('pitch', o1, 'pitch', [o2, 'pitch']);
  b.input('gate', env, 'gate');
  b.input('in3', mix, 'in3');
  b.input('cutoff cv', flt, 'cv');
  b.output('out', vca, 'out');
  b.param('detune', o2, 'fine');
  b.param('cutoff', flt, 'cutoff');
  b.param('res', flt, 'res');
  for (const q of ['a', 'd', 's', 'r']) b.param(q, env, q);
});

// a mono lead: one voice card fed by an allocator of one voice (so its legato and priority apply), whose portamento only
// acts on legato playing: the allocator's legato output lengthens the glide by `porta` of the time range while a note
// overlaps the one before
asm('mono lead', 'Voices', (b) => {
  const part = b.add('alloc', 0, 1, { voices: 1 });
  b.input('keys', part, 'keys');
  const gl = b.add('glide', 0, 0, { time: 0.001 }, { p1: 'time', att: [0.6, 1] });
  const osc = b.add('osc', 1, 0, { wave: 2, level: 0.8, unison: 2, detune: 6 });
  const flt = b.add('ladder', 2, 0, { cutoff: 1800, res: 0.35 });
  const env = b.add('adsr', 1, 1, { a: 0.005, d: 0.25, s: 0.6, r: 0.2 });
  const vca = b.add('vca', 2, 1);
  b.wire(part, 'pitch', gl, 'in');
  b.wire(part, 'legato', gl, 'p1');
  b.wire(part, 'gate', env, 'gate');
  b.wire(gl, 'out', osc, 'pitch');
  b.wire(osc, 'out', flt, 'in');
  b.wire(flt, 'lp24', vca, 'in');
  b.wire(env, 'env', vca, 'cv');
  b.input('cutoff cv', flt, 'cv');
  b.output('out', vca, 'out');
  b.param('porta', gl, 'time');
  b.param('curve', gl, 'curve');
  b.param('cutoff', flt, 'cutoff');
  b.param('res', flt, 'res');
  b.param('legato', part, 'legato');
  b.param('priority', part, 'priority');
  for (const q of ['a', 'd', 's', 'r']) b.param(q, env, q);
  b.param('level', vca, 'gain'); // the level row (#448): set by gen-presets for loudness
}, {});

// a supersaw pad of four voices: five detuned copies with the centre one held back (blend), an octave stacked on top, each
// voice panned by its index (spread across the stereo field by `width`)
asm('supersaw stack', 'Voices', (b) => {
  const part = b.add('alloc', 0, 2, { voices: 4 });
  b.input('keys', part, 'keys');
  const osc = b.add('osc', 0, 0, { wave: 2, level: 0.9, unison: 5, detune: 22, blend: 0.65, stack: 1 });
  const flt = b.add('filter', 1, 0, { cutoff: 3500, res: 0.15 });
  const env = b.add('adsr', 0, 1, { a: 0.02, d: 0.4, s: 0.75, r: 0.5 });
  const vca = b.add('vca', 1, 1);
  const width = b.add('scale', 1, 2, { gain: 0.6, offset: 0 });
  const pan = b.add('pan', 2, 0, { pan: 0 });
  b.wire(part, 'pitch', osc, 'pitch');
  b.wire(part, 'gate', env, 'gate');
  b.wire(part, 'index', width, 'in');
  b.wire(width, 'out', pan, 'pos');
  b.wire(osc, 'out', flt, 'in');
  b.wire(flt, 'lp12', vca, 'in');
  b.wire(env, 'env', vca, 'cv');
  b.wire(vca, 'out', pan, 'in');
  b.output('l', pan, 'l');
  b.output('r', pan, 'r');
  for (const q of ['unison', 'detune', 'blend', 'stack']) b.param(q, osc, q);
  b.param('cutoff', flt, 'cutoff');
  b.param('width', width, 'gain');
  b.param('voices', part, 'voices');
  for (const q of ['a', 'd', 's', 'r']) b.param(q, env, q);
  b.param('level', vca, 'gain'); // the level row (#448): set by gen-presets for loudness
}, {});

// an analog polysynth of four voices that has drifted out of spec: each oscillator's fine tune follows its own slow
// Random walk (a few cents), a fixed Random per voice card (its tolerance) offsets the cutoff and the decay. The cards'
// flaws (set by hand per card) add to that. The mixer's levels leave headroom: eight voices of its loudest preset peak
// about 0.83 (two oscillators into a resonant low pass sum hotter than basic poly's one; at 0.7 / 0.6 five clipped, #413).
asm('drift poly', 'Voices', (b) => {
  const part = b.add('alloc', 0, 2, { voices: 4 });
  b.input('keys', part, 'keys');
  const w1 = b.add('random', 1, 2, { mode: 1, rate: 0.7 });
  const w2 = b.add('random', 2, 2, { mode: 1, rate: 0.9 });
  const tol = b.add('random', 3, 2, { mode: 0 });
  const o1 = b.add('osc', 0, 0, { wave: 2, level: 0.7 }, { p1: 'fine', att: [0.03, 1] });
  const o2 = b.add('osc', 0, 1, { wave: 3, pw: 0.45, level: 0.6, fine: 4 }, { p1: 'fine', att: [0.045, 1] });
  const mix = b.add('mixer', 1, 0, { l1: 0.17, l2: 0.14, l3: 0, l4: 0 });
  const flt = b.add('filter', 2, 0, { cutoff: 1400, res: 0.25 }, { p1: 'cutoff', att: [0.08, 1] });
  const env = b.add('adsr', 1, 1, { a: 0.008, d: 0.35, s: 0.55, r: 0.3 }, { p1: 'd', att: [0.06, 1] });
  const vca = b.add('vca', 2, 1);
  b.wire(part, 'pitch', o1, 'pitch');
  b.wire(part, 'pitch', o2, 'pitch');
  b.wire(part, 'gate', env, 'gate');
  b.wire(w1, 'out', o1, 'p1');
  b.wire(w2, 'out', o2, 'p1');
  b.wire(tol, 'out', flt, 'p1');
  b.wire(tol, 'out', env, 'p1');
  b.wire(o1, 'out', mix, 'in1');
  b.wire(o2, 'out', mix, 'in2');
  b.wire(mix, 'out', flt, 'in');
  b.wire(flt, 'lp24', vca, 'in');
  b.wire(env, 'env', vca, 'cv');
  b.output('out', vca, 'out');
  b.param('voices', part, 'voices');
  b.param('drift rate', w1, 'rate');
  b.param('cutoff', flt, 'cutoff');
  b.param('res', flt, 'res');
  for (const q of ['a', 'd', 's', 'r']) b.param(q, env, q);
  b.param('level', vca, 'gain'); // the level row (#448): set by gen-presets for loudness
}, { flaws: [{ detune: 4, drift: 30, bright: 1, env: 5, level: 100 }, { detune: -6, drift: 45, bright: -2, env: -8, level: 95 }, { detune: 2, drift: 25, bright: 0, env: 12, level: 100 }, { detune: -3, drift: 35, bright: 3, env: -4, level: 92 }] });

// the plainest polysynth: a Voice allocator of four voices and their cards (saw, low pass, ADSR, VCA), each playing its own note
asm('basic poly', 'Voices', (b) => {
  const part = b.add('alloc', 0, 1, { voices: 4 });
  b.input('keys', part, 'keys');
  const osc = b.add('osc', 0, 0, { wave: 2, level: 0.8 });
  const flt = b.add('filter', 1, 0, { cutoff: 2000, res: 0.2 });
  const env = b.add('adsr', 1, 1, { a: 0.005, d: 0.3, s: 0.6, r: 0.3 });
  const vca = b.add('vca', 2, 0);
  b.wire(part, 'pitch', osc, 'pitch');
  b.wire(part, 'gate', env, 'gate');
  b.wire(osc, 'out', flt, 'in');
  b.wire(flt, 'lp24', vca, 'in');
  b.wire(env, 'env', vca, 'cv');
  b.input('cutoff cv', flt, 'cv');
  b.output('out', vca, 'out');
  b.param('voices', part, 'voices');
  b.param('wave', osc, 'wave');
  b.param('cutoff', flt, 'cutoff');
  b.param('res', flt, 'res');
  for (const q of ['a', 'd', 's', 'r']) b.param(q, env, q);
  b.param('level', vca, 'gain'); // the level row (#448): set by gen-presets for loudness
}, {});

// Oracle V, a five-voice analog polysynth after the Sequential Prophet-5 (Rev 4; Sequential's Prophet-5 User's Guide 1.3,
// chapter 2): the keyboard's keys go into the Voice allocator (the Z80), which plays four voice cards on the FM-1 (the Prophet-5 has five). A card: oscillator A
// (saw and pulse, each on or off, both at once; pulse width; sync to B) and oscillator B (saw, triangle and pulse at once;
// frequency, fine, pulse width; LO FREQ, keyboard on / off), the mixer (A, B, noise), the 24 dB ladder with its own ADSR
// and keyboard tracking, the amp ADSR, glide. The pulses and B's triangle are made from each oscillator's saw, as Oracle V
// XL makes its pulses, so they stay in phase and a pulse width moves per sample: a pulse is the saw against 2 pw - 1
// through a steep hard clip, the triangle |2 saw| - 1. Poly Mod, per voice: the filter envelope and oscillator B (its waves
// as mixed), each by its own amount, summed, into frequency A, pulse width A and the filter, each switched OFF / ON.
// Outside the voices, once, as on the instrument: the LFO (saw, triangle and square at once, the triangle and square made
// from the saw, so in phase) and the noise; Wheel-Mod: the LFO / noise source mix through the mod wheel (plug Main's mod
// into `wheel`) plus the LFO's initial amount and aftertouch, into frequency A, frequency B, pulse width A, pulse width B
// and the filter, each by its own amount. Frequency A and B reach each oscillator's pitch at audio rate (`freq A` 0.24 =
// +-48 cents at full), so the LFO's top rates still frequency-modulate. The LFO's frequency spans the guide's 0.022 to
// 500 Hz (chapter 2, LFO Controls: "Frequency: 0...10"): an Oscillator's saw on a Const and a Scale, equal ratios per step
// (the guide gives the ends, not the curve). Velocity (Rev 4) to the filter envelope's amount and to the amplifier, each OFF / ON,
// both ON at Init (#1397: the owner's 1.31 velocity changes); aftertouch
// (plug Main's at into `at`) to the filter and to the LFO amount. The keys: unison with its voice count and detune, key
// priority, retrigger, transpose (octaves, rounded to semitones), master tune (semitones) and the Release switch (OFF:
// both envelopes release fast). The release pedal (the guide's Global Settings, Release/Sustain, and The Release Switch:
// plug Main's sustain, MIDI CC 64, into `sustain`; down at 64 and over): `pedal` REL makes it a second Release switch,
// so with the switch OFF the pedal held plays the programmed release, as the original's footswitch does; HOLD holds both
// envelopes' gates while it is down, as a sustain pedal does. A-440: the reference tone, a square at 440 Hz beside the
// voices on the way out, which master tune does not move. The flaws are a mild out-of-tune set as on a well-kept vintage
// unit. Left out: the filter's Rev 1 / 2 character (it needs a filter model of its own, issue #658's follow-up),
// vintage, chord memory, the filter and volume expression pedals (the FM-1 has no jack for them and Main no MIDI
// controller output for them).
/** Oracle V's LFO frequency: `lfo freq` -4..4 spans the Prophet-5's 0.022 to 500 Hz, equal ratios per step. The LFO
 * Oscillator sits 4 octaves down (coarse -48), so the Scale's offset stays inside its -4..4. */
const ORACLE_LFO = { gain: Math.log2(500 / 0.022) / 8, offset: Math.log2(Math.sqrt(500 * 0.022) / 261.6255653) + 4 };
/** the `lfo freq` value of a rate in Hz */
const oracleLfoFreq = (hz: number): number => Math.round(((Math.log2(hz / 261.6255653) + 4 - ORACLE_LFO.offset) / ORACLE_LFO.gain) * 100) / 100;
asm('Oracle V', 'Voices', (b) => {
  // (modules 1..17 keep the ids Oracle V XL edits, scripts/xl/oracle-v.ts)
  const lfo = b.add('osc', 0, 0, { wave: 2, level: 1, coarse: -48 }); // the LFO: a saw 4 octaves down, then ORACLE_LFO's Scale
  const wheel = b.add('vca', 0, 1);
  const wFreqA = b.add('scale', 0, 2, { gain: 0.24, offset: 0 });
  const nz = b.add('noise', 1, 0, { level: 1 });
  const part = b.add('alloc', 1, 2, { voices: 5 });
  const gl = b.add('glide', 2, 1, { time: 0.001 });
  const oscB = b.add('osc', 2, 0, { wave: 2, level: 1, fine: 7, analog: 1 });
  const oscA = b.add('osc', 3, 0, { wave: 2, level: 1, analog: 1 });
  const polyEnv = b.add('scale', 3, 1, { gain: 0, offset: 0 });
  const sync = b.add('scale', 3, 2, { gain: 0, offset: 0 });
  const fenv = b.add('adsr', 4, 1, { a: 0.01, d: 0.6, s: 0.35, r: 0.4 }, { p2: 'r' });
  const flt = b.add('ladder', 5, 0, { cutoff: 600, res: 0.2, cvamt: 1, stsat: 1 }); // stsat: the CEM3320 saturates in every stage (#672)
  const aenv = b.add('adsr', 5, 1, { a: 0.01, d: 0.5, s: 0.8, r: 0.4 }, { p2: 'r' });
  const vca = b.add('vca', 6, 0, { gain: 0.6 });
  // scopes on the card: the filter envelope against the filter, the voices summed, the LFO against oscillator A
  const fScope = b.add('scope', 7, 0, { time: 16 });
  const aScope = b.add('scope', 7, 1, { time: 16 });
  const mScope = b.add('scope', 7, 2, { time: 500 });
  const offOn = (col: number, row: number, pos: number, p: Record<string, number> = {}): number => b.add('select', col, row, { count: 2, pos, ...p });

  // ---- per voice: oscillator A's pulse, B's pulse and triangle, made from their saws (as Oracle V XL makes its pulses),
  // so each follows its oscillator's pitch, sync and frequency rows and stays in phase, and a pulse width moves per
  // sample. A Math compares the saw with 2 pw - 1 (A: saw > 2 pw - 1; B: 2 saw > 4 pw - 2, with B's triangle from the same
  // Math: |2 saw| - 1); a pulse is that comparison less a half (+-0.5, about a saw's loudness). The switch adds the
  // offset when ON (its v2: -0.5 for a pulse, -1 for a triangle). The pulse widths are rows once (pwASet, pwBSet:
  // 0.05..0.95), set per voice with what moves them.
  const pwASet = b.add('scale', 3.5, 1.75, { gain: 0, offset: 0.5 });
  const pwBSet = b.add('scale', 2.5, 1.75, { gain: 0, offset: 0.5 });
  const pwA = b.add('scale', 3.5, 2, { gain: 2, offset: -1 });
  const cmpA = b.add('math', 3.5, 2.5, { ka: 1, kb: 1, off: 0 });
  // the wave switches, OFF / ON as on the panel (a Selector passing its in2 when ON)
  const sawA = offOn(4, 2.5, 2);
  const pulseA = offOn(4, 2.75, 1, { v2: -0.5 });
  const pwB = b.add('scale', 2.5, 2, { gain: 4, offset: -2 });
  const cmpB = b.add('math', 2.5, 2.5, { ka: 2, kb: 1, off: 0 });
  const sawB = offOn(3, 3, 2);
  const triB = offOn(3, 3.25, 1, { v2: -1 });
  const pulseB = offOn(3, 3.5, 1, { v2: -0.5 });
  const mix = b.add('mixer', 4, 0.5, { l1: 0.55, l2: 0.45, l3: 0, l4: 0 }); // the mixer: A, B, noise
  // Poly Mod: the filter envelope's and oscillator B's amounts, summed at each switch's input
  const pmB = b.add('scale', 3, 1.5, { gain: 0, offset: 0 });
  const toFreqA = offOn(4, 2, 2);
  const toPwA = offOn(4, 2.5, 1);
  const toFilter = offOn(4, 3, 1);
  // velocity: 1 with the switch OFF (v1), the key's velocity with it ON
  const velF = offOn(5, 2, 2, { v1: 1 });
  const velA = offOn(5, 2.5, 2, { v1: 1 });
  const fVel = b.add('vca', 5, 3, { gain: 1 });
  const envAmt = b.add('scale', 5, 3.5, { gain: 3.5, offset: 0 });
  const aVel = b.add('vca', 5.5, 3, { gain: 1 });
  // oscillator B's keyboard switch, unison detune
  const kbd = offOn(2, 3.5, 2);
  const uniDetune = b.add('vca', 1.5, 3, { gain: 0 });
  const voice = [gl, oscB, oscA, polyEnv, sync, fenv, flt, aenv, vca, pwA, cmpA, sawA, pulseA, pwB, cmpB, sawB, triB, pulseB, mix, pmB,
    toFreqA, toPwA, toFilter, velF, velA, fVel, envAmt, aVel, kbd, uniDetune];

  // ---- once: the LFO's three waves, Wheel-Mod, aftertouch, the keys' switches
  const lfoTri = b.add('math', 0.5, 0, { ka: 2, kb: 0, off: 0 });  // |2 saw| (- 1 at its switch); its cmp: saw > 0, 0 / 1
  const lfoSqS = b.add('scale', 0.75, 0.5, { gain: 2, offset: -1 });   // the square: that comparison to -1 / 1
  const lfoSaw = offOn(1, 0.5, 1);
  const lfoTriOn = offOn(1, 0.75, 2, { v2: -1 });
  const lfoSqOn = offOn(1, 1, 1);
  const source = b.add('xfade', 1, 1, { mix: 0 });                   // source mix: LFO .. noise
  const initial = b.add('const', 0.5, 1, { value: 0 });               // LFO initial amount
  const wFreqB = b.add('scale', 0.5, 2, { gain: 0.24, offset: 0 });
  const wPwA = b.add('scale', 0.5, 2.5, { gain: 0, offset: 0 });
  const wPwB = b.add('scale', 0.5, 3, { gain: 0, offset: 0 });
  const wFilter = b.add('scale', 0.5, 3.5, { gain: 0, offset: 0 });
  const atFilter = b.add('scale', 6.5, 4, { gain: 0, offset: 0 });
  const atLfo = b.add('scale', 6.5, 4.5, { gain: 0, offset: 0 });
  const loFreq = offOn(1, 3.5, 1, { v1: 0, v2: -7 });                  // B's LO FREQ: 7 octaves down
  const release = offOn(6, 5, 2, { v1: -0.8, v2: 0 });                // OFF: both releases 0.8 of their range shorter
  const transpose = b.add('select', 0, 5, { count: 5, pos: 3, v1: -2, v2: -1, v3: 0, v4: 1, v5: 2 }); // octaves
  const tune = b.add('const', 0, 5.5, { value: 0 });                   // master tune, semitones
  const tuneOct = b.add('scale', 0.5, 5.5, { gain: 1 / 12, offset: 0 }, { p1: 'offset', att: [1 / 8, 1] }); // (+ transpose on p1: offset's range is 8)
  const fltMod = b.add('scale', 0.5, 4, { gain: 1, offset: 0 });       // aftertouch and Wheel-Mod into the filter, once
  const lfoFreq = b.add('const', 0, 6, { value: oracleLfoFreq(5) });   // the LFO's frequency (lfo freq), 5 Hz
  const lfoPitch = b.add('scale', 1, 6, { gain: ORACLE_LFO.gain, offset: ORACLE_LFO.offset });
  const wFreq = b.add('scale', 2, 6, { gain: 1 / 6, offset: 0 }); // the Wheel-Mod into pitch: 1 = 200 cents, as the fine row moved
  // the pedal and A-440 (#862), after every earlier module so each keeps its id. The Selector's in1 is the pedal: on REL
  // (position 1) it passes it into the Release switch's position input, which a pedal at 0.5 or over (MIDI 64) moves to
  // ON; on HOLD (position 2) its g2 lets the pedal through the Logic into both envelopes' hold
  const pedal = b.add('select', 16, 0, { count: 2, pos: 1 });
  const hold = b.add('logic', 17, 0, { thresh: 0.5 });
  const a440 = b.add('osc', 16, 1, { wave: 3, coarse: 9, level: 0.093 }); // A4 from C4: 440 Hz, as loud as Init's one key held (-21 LUFS)
  const a440On = b.add('select', 17, 1, { count: 2, pos: 1 });              // OFF: the voices alone (in1); ON: with the tone (in2)

  // (the modules 1.11 added, laid out on the grid to the right of the first 17: the voice's, then those once)
  {
    const added = Array.from({ length: lfoTri - 18 + (tuneOct - lfoTri + 1) }, (_, k) => 18 + k);
    const inVoice = added.filter((id) => voice.includes(id)), once = added.filter((id) => !voice.includes(id));
    [inVoice, once].forEach((ids, g) => ids.forEach((id, k) => Object.assign(b.module(id), { x: (8 + 4 * g + (k % 4)) * GX, y: Math.floor(k / 4) * GY })));
  }
  b.nest('voice', 1, 1, voice, {
    flaws: [{ detune: 3, drift: 20, bright: 1, env: 4, level: 100 }, { detune: -4, drift: 25, bright: -1, env: -5, level: 97 }, { detune: 1, drift: 15, bright: 0, env: 6, level: 100 }, { detune: -2, drift: 20, bright: 2, env: -3, level: 95 }, { detune: 5, drift: 30, bright: -2, env: 2, level: 98 }],
  });
  // the keys: the key's pitch, transpose, tune and unison detune into the glide; A from it, B through its keyboard switch
  b.wire(part, 'pitch', gl, 'in');
  b.wire(tune, 'out', tuneOct, 'in');
  b.wire(transpose, 'out', tuneOct, 'p1');
  b.wire(tuneOct, 'out', gl, 'in');
  b.wire(part, 'index', uniDetune, 'in');
  b.wire(part, 'unison', uniDetune, 'cv');
  b.wire(uniDetune, 'out', gl, 'in');
  b.wire(gl, 'out', oscA, 'pitch');
  b.wire(gl, 'out', kbd, 'in2');
  b.wire(kbd, 'out', oscB, 'pitch');
  b.wire(loFreq, 'out', oscB, 'pitch');
  b.wire(part, 'gate', fenv, 'gate');
  b.wire(part, 'gate', aenv, 'gate');
  // the oscillators' waves into the mixer
  b.wire(pwASet, 'out', pwA, 'in');
  b.wire(oscA, 'out', cmpA, 'a');
  b.wire(pwA, 'out', cmpA, 'b');
  b.wire(oscA, 'out', sawA, 'in2');
  b.wire(cmpA, 'cmp', pulseA, 'in2');
  b.wire(pwBSet, 'out', pwB, 'in');
  b.wire(oscB, 'out', cmpB, 'a');
  b.wire(pwB, 'out', cmpB, 'b');
  b.wire(oscB, 'out', sawB, 'in2');
  b.wire(cmpB, 'abs', triB, 'in2');
  b.wire(cmpB, 'cmp', pulseB, 'in2');
  b.wire(sawA, 'out', mix, 'in1');
  b.wire(pulseA, 'out', mix, 'in1');
  for (const w of [sawB, triB, pulseB]) b.wire(w, 'out', mix, 'in2');
  b.wire(nz, 'out', mix, 'in3');
  b.wire(mix, 'out', flt, 'in');
  b.wire(oscB, 'out', sync, 'in');
  b.wire(sync, 'out', oscA, 'sync');
  // the filter envelope (times velocity) by its amount, the amp envelope (times velocity)
  b.wire(part, 'vel', velF, 'in2');
  b.wire(part, 'vel', velA, 'in2');
  b.wire(fenv, 'env', fVel, 'in');
  b.wire(velF, 'out', fVel, 'cv');
  b.wire(fVel, 'out', envAmt, 'in');
  b.wire(envAmt, 'out', flt, 'cv');
  b.wire(flt, 'lp24', vca, 'in');
  b.wire(aenv, 'env', aVel, 'in');
  b.wire(velA, 'out', aVel, 'cv');
  b.wire(aVel, 'out', vca, 'cv');
  // Poly Mod
  b.wire(fenv, 'env', polyEnv, 'in');
  for (const w of [sawB, triB, pulseB]) b.wire(w, 'out', pmB, 'in');
  for (const s of [toFreqA, toPwA, toFilter]) for (const src of [polyEnv, pmB]) b.wire(src, 'out', s, 'in2');
  b.wire(toFreqA, 'out', oscA, 'pitch');
  b.wire(toPwA, 'out', pwA, 'in');
  b.wire(toFilter, 'out', flt, 'cv');
  // the LFO: saw, triangle (|2 saw| - 1) and square (2 (saw > 0) - 1), in phase
  b.wire(lfo, 'out', lfoTri, 'a');
  b.wire(lfo, 'out', lfoSaw, 'in2');
  b.wire(lfoTri, 'abs', lfoTriOn, 'in2');
  b.wire(lfoTri, 'cmp', lfoSqS, 'in');
  b.wire(lfoSqS, 'out', lfoSqOn, 'in2');
  // Wheel-Mod: the source mix through the wheel (plus the initial amount and aftertouch), to its five destinations
  for (const w of [lfoSaw, lfoTriOn, lfoSqOn]) b.wire(w, 'out', source, 'a');
  b.wire(nz, 'out', source, 'b');
  b.wire(source, 'out', wheel, 'in');
  b.wire(initial, 'out', wheel, 'cv');
  b.wire(atLfo, 'out', wheel, 'cv');
  b.wire(atFilter, 'out', fltMod, 'in');
  b.wire(fltMod, 'out', flt, 'cv');
  b.wire(lfoFreq, 'out', lfoPitch, 'in');
  b.wire(lfoPitch, 'out', lfo, 'pitch');
  b.wire(wheel, 'out', wFreq, 'in');
  for (const d of [wFreqA, wFreqB]) b.wire(wFreq, 'out', d, 'in');
  for (const d of [wPwA, wPwB, wFilter]) b.wire(wheel, 'out', d, 'in');
  b.wire(wFreqA, 'out', oscA, 'pitch');
  b.wire(wFreqB, 'out', oscB, 'pitch');
  b.wire(wPwA, 'out', pwA, 'in');
  b.wire(wPwB, 'out', pwB, 'in');
  b.wire(wFilter, 'out', fltMod, 'in');
  // the Release switch on both envelopes' release; the pedal on REL turns it ON while down, on HOLD holds the envelopes
  b.wire(release, 'out', fenv, 'p2');
  b.wire(release, 'out', aenv, 'p2');
  b.wire(pedal, 'out', release, 'pos');
  b.wire(pedal, 'g2', hold, 'b');
  b.wire(hold, 'and', fenv, 'hold');
  b.wire(hold, 'and', aenv, 'hold');
  // A-440: the voices, and the tone beside them when ON
  b.wire(vca, 'out', a440On, 'in1');
  b.wire(vca, 'out', a440On, 'in2');
  b.wire(a440, 'out', a440On, 'in2');
  b.wire(flt, 'lp24', fScope, 'a');
  b.wire(vca, 'out', aScope, 'a');
  b.wire(source, 'out', mScope, 'a');
  b.wire(oscA, 'out', mScope, 'b');
  b.input('keys', part, 'keys');
  b.input('wheel', wheel, 'cv');
  b.input('at', atFilter, 'in', [atLfo, 'in']);
  b.input('sustain', pedal, 'in1', [hold, 'a']);
  b.nestInput('pitch', gl, 'in');
  b.nestInput('gate', fenv, 'gate', [aenv, 'gate']);
  b.nestInput('noise', mix, 'in3');
  b.nestInput('freq A', oscA, 'pitch');
  b.nestInput('freq B', oscB, 'pitch');
  b.nestInput('pw A', pwA, 'in');
  b.nestInput('pw B', pwB, 'in');
  b.nestInput('filter', flt, 'cv');
  b.nestInput('release', fenv, 'p2', [aenv, 'p2']);
  b.nestInput('hold', fenv, 'hold', [aenv, 'hold']);
  b.nestInput('lo freq', oscB, 'pitch');
  b.output('out', a440On, 'out');
  b.nestOutput('filter', flt, 'lp24');
  b.nestOutput('osc A', oscA, 'out');
  // the card, sectioned like the original's panel
  b.param('voices', part, 'voices', { head: 'voice' });
  b.param('unison', part, 'unison');
  b.param('uni voices', part, 'stack');
  b.param('uni detune', uniDetune, 'gain');
  b.param('priority', part, 'priority');
  b.param('retrigger', part, 'legato');
  b.param('glide', gl, 'time');
  b.param('transpose', transpose, 'pos');
  b.param('tune', tune, 'value');
  b.param('release', release, 'pos');
  b.param('pedal', pedal, 'pos');
  b.param('a-440', a440On, 'pos');
  b.param('saw', sawA, 'pos', { col: true, head: 'osc A', inner: 'A saw' });
  b.param('pulse', pulseA, 'pos', { inner: 'A pulse' });
  b.param('pw', pwASet, 'offset', { inner: 'A pw' });
  b.param('sync', sync, 'gain');
  b.param('freq', oscB, 'coarse', { head: 'osc B', inner: 'B freq' });
  b.param('fine', oscB, 'fine', { inner: 'B fine' });
  b.param('saw', sawB, 'pos', { inner: 'B saw' });
  b.param('tri', triB, 'pos', { inner: 'B tri' });
  b.param('pulse', pulseB, 'pos', { inner: 'B pulse' });
  b.param('pw', pwBSet, 'offset', { inner: 'B pw' });
  b.param('lo freq', loFreq, 'pos');
  b.param('keyboard', kbd, 'pos', { inner: 'B kbd' });
  b.param('A level', mix, 'l1', { head: 'mixer' });
  b.param('B level', mix, 'l2');
  b.param('noise', mix, 'l3');
  b.param('volume', vca, 'gain'); // the Prophet-5's VOLUME, the level row (#448): each voice's VCA, set by gen-presets for loudness
  b.param('out', aScope, 'view', { span: 3 }); // the voice sum across the card's foot
  b.param('cutoff', flt, 'cutoff', { col: true, head: 'filter' });
  b.param('res', flt, 'res');
  b.param('env amt', envAmt, 'gain');
  b.param('kbd track', flt, 'track');
  b.param('filter env', fenv, 'view');
  for (const q of ['a', 'd', 's', 'r']) b.param(q, fenv, q, { inner: `filter ${q}` });
  b.param('filter', fScope, 'view');
  b.param('amp env', aenv, 'view', { col: true, head: 'amp' });
  for (const q of ['a', 'd', 's', 'r']) b.param(q, aenv, q, { inner: `amp ${q}` });
  b.param('vel filter', velF, 'pos', { col: true, head: 'velocity · aftertouch' });
  b.param('vel amp', velA, 'pos');
  b.param('at filter', atFilter, 'gain');
  b.param('at lfo', atLfo, 'gain');
  b.param('filt env', polyEnv, 'gain', { col: true, head: 'poly mod', inner: 'pmod filt env' });
  b.param('osc B', pmB, 'gain', { inner: 'pmod osc B' });
  b.param('freq A', toFreqA, 'pos', { inner: 'pmod freq A' });
  b.param('pw A', toPwA, 'pos', { inner: 'pmod pw A' });
  b.param('filter', toFilter, 'pos', { inner: 'pmod filter' });
  b.param('lfo freq', lfoFreq, 'value', { head: 'lfo' });
  b.param('saw', lfoSaw, 'pos', { inner: 'lfo saw' });
  b.param('tri', lfoTriOn, 'pos', { inner: 'lfo tri' });
  b.param('square', lfoSqOn, 'pos', { inner: 'lfo square' });
  b.param('lfo / osc A', mScope, 'view');
  b.param('source mix', source, 'mix', { head: 'wheel mod' });
  b.param('lfo amount', initial, 'value');
  b.param('freq A', wFreqA, 'gain', { inner: 'wmod freq A' });
  b.param('freq B', wFreqB, 'gain', { inner: 'wmod freq B' });
  b.param('pw A', wPwA, 'gain', { inner: 'wmod pw A' });
  b.param('pw B', wPwB, 'gain', { inner: 'wmod pw B' });
  b.param('filter', wFilter, 'gain', { inner: 'wmod filter' });
});
// Monolith D, after the Minimoog Model D (its operation manual, Moog Music 1971-72): one voice (the allocator plays the
// lowest key held, single trigger), the controllers, the oscillator bank, the mixer, the 24 dB ladder with its contour and
// the loudness contour, laid out and named as the original's panel. The switches are Selectors:
//  - GLIDE on / off: the glided pitch or the key's. OSCILLATOR 3 CONTROL off takes oscillator 3 off the keyboard (it then
//    sits 2 octaves lower, so LO is sub-audio, and its FREQUENCY sweeps on its own).
//  - RANGE (LO, 32', 16', 8', 4', 2') adds octaves to an oscillator's pitch (LO: 2 octaves under 32'). WAVEFORM (triangle,
//    triangle/saw hybrid (reverse saw on oscillator 3), saw, square, wide and narrow rectangle) sets the oscillator's wave
//    and pulse width through its parameter inputs: value v gives wave 4 + 0.75v and pulse width 0.95 + 0.45v.
//  - KEYBOARD CONTROL (off, 1, 2, 1 + 2: none, a third, two thirds or all of the key's pitch into the cutoff) sets an
//    Attenuverter's gain through its pin.
//  - DECAY on makes each contour's release its decay time: a Macro per contour (its DECAY TIME, 0..1 over the decay's range
//    of 1 ms to 5 s) sets the ADSR's decay and, scaled to the same seconds, its release through the two pins; the switch's
//    -1 on the release's pin when off makes it the shortest.
//  - OSCILLATOR MODULATION and FILTER MODULATION pass the modulation mix (oscillator 3 or the noise, taken before the mixer's
//    volumes, through the MODULATION wheel VCA: plug Main's mod into `wheel`) to oscillators 1 and 2 or to the cutoff.
//  - A-440 adds the reference tone (a sine at A4) to the output.
// The ladder's cvamt is 1: the contour, the modulation and the keyboard each reach the cutoff through their own amount.
// TUNE and the PITCH wheel (half an octave: Main's bend, of which the key's pitch already carries 2 semitones; plug Main's
// bend into `bend`) are one Attenuverter. Left out, needing engine work (#351): the external input (audio input).
asm('Monolith D', 'Voices', (b) => {
  /** a module's parameter inputs: what each pin sets and their depths */
  const pins = (id: number, p1: string[], p2: string[], att: [number, number]): void => {
    const m = b.module(id);
    m.map = { ...m.map!, p1, p2 };
    m.att = att;
  };
  const part = b.add('alloc', 0, 3, { voices: 1, priority: 1 });
  const gl = b.add('glide', 0, 0, { time: 0.04 });
  const glOn = b.add('select', 0, 1, { count: 2, pos: 1 });
  const bend = b.add('scale', 0, 2, { gain: 1 / 3, offset: 0 });
  const o3ctl = b.add('select', 1, 3, { count: 2, pos: 2, v1: -2 });
  const range = (row: number, pos: number): number => b.add('select', 1, row, { count: 6, pos, v1: -4, v2: -2, v3: -1, v4: 0, v5: 1, v6: 2 });
  const wave = (row: number, pos: number): number => b.add('select', 2, row, { count: 6, pos, v1: -4, v2: row === 2 ? 1.333 : 0, v3: -2.667, v4: -1, v5: -1.556, v6: -1.889 });
  const osc = (row: number, p: Record<string, number>): number => {
    const o = b.add('osc', 3, row, { wave: 4, pw: 0.95, level: 1, ...p, analog: 1 });
    pins(o, ['wave'], ['pw'], [0.25, 0.5]);
    return o;
  };
  const r1 = range(0, 4);
  const r2 = range(1, 4);
  const r3 = range(2, 3);
  const w1 = wave(0, 3);
  const w2 = wave(1, 3);
  const w3 = wave(2, 4);
  const o1 = osc(0, {});
  const o2 = osc(1, { fine: 6 });
  const o3 = osc(2, { fine: -4 });
  const nz = b.add('noise', 3, 3, { level: 1, color: 0 });
  // WHITE / PINK: a Selector's value into the noise's color through its pin (pink: the color's one-pole low pass at 0.6)
  const pink = b.add('select', 2, 3, { count: 2, pos: 1, v1: 0, v2: 0.6 });
  pins(nz, ['color'], [], [1, 1]);
  b.wire(pink, 'out', nz, 'p1');
  const mix = b.add('mixer', 4, 0, { l1: 0.45, l2: 0.4, l3: 0.3, l4: 0 });
  const src = b.add('xfade', 4, 3, { mix: 0 });
  const wheel = b.add('vca', 5, 3, { gain: 1 });
  const oscMod = b.add('select', 6, 3, { count: 2, pos: 1 });
  const fltMod = b.add('select', 6, 2, { count: 2, pos: 2 });
  // the gain moves by the pin's value x 8 (its range): 1/24, 1/12, 1/8 give a third, two thirds, all
  const kbd = b.add('select', 4, 2, { count: 4, pos: 4, v1: 0, v2: 0.042, v3: 0.083, v4: 0.125 });
  const kbdAmt = b.add('scale', 5, 2, { gain: 0, offset: 0 });
  pins(kbdAmt, ['gain'], [], [1, 1]);
  const decayOn = b.add('select', 7, 2, { count: 2, pos: 2, v1: -1, v2: 0 });
  // a contour: its DECAY TIME a Macro (0..1 = the decay's range, 1 ms to 5 s) into the ADSR's decay on pin 1 and its release
  // on pin 2 (scaled to the same seconds: the release's range reaches 8 s); the DECAY switch's -1 on pin 2 when off
  const contour = (col: number, p: { a: number; d: number; s: number }): [number, number] => {
    const env = b.add('adsr', col, 1, { a: p.a, s: p.s, d: 0.001, r: 0.001 });
    const dt = b.add('macro', col, 4, { value: Math.round((Math.log(p.d / 0.001) / Math.log(5000)) * 100) / 100 });
    pins(env, ['d'], ['r'], [1, Math.round((Math.log(5000) / Math.log(8000)) * 1000) / 1000]);
    b.wire(dt, 'out', env, 'p1');
    b.wire(dt, 'out', env, 'p2');
    b.wire(decayOn, 'out', env, 'p2');
    return [env, dt];
  };
  const [fenv, fDecay] = contour(5, { a: 0.005, d: 0.45, s: 0.35 });
  const amount = b.add('scale', 6, 1, { gain: 3, offset: 0 });
  const flt = b.add('ladder', 5, 0, { cutoff: 700, res: 0.3, cvamt: 1, track: 0, drive: 1.4, stsat: 1 }); // stsat: the Moog ladder's transistor pairs saturate in every stage (#672)
  const [aenv, aDecay] = contour(7, { a: 0.004, d: 0.3, s: 0.85 });
  const vca = b.add('vca', 6, 0, { gain: 0.7 });
  const a440 = b.add('osc', 7, 3, { wave: 0, coarse: 9, level: 0.25 });
  const a440On = b.add('select', 7, 0, { count: 2, pos: 1 });
  b.wire(part, 'pitch', gl, 'in');
  b.wire(part, 'pitch', glOn, 'in1');
  b.wire(gl, 'out', glOn, 'in2');
  for (const [o, r, w] of [[o1, r1, w1], [o2, r2, w2], [o3, r3, w3]]) {
    b.wire(r, 'out', o, 'pitch');
    b.wire(w, 'out', o, 'p1');
    b.wire(w, 'out', o, 'p2');
  }
  for (const s of [glOn, bend]) {
    b.wire(s, 'out', o1, 'pitch');
    b.wire(s, 'out', o2, 'pitch');
    b.wire(s, 'out', o3ctl, 'in2');
  }
  b.wire(o3ctl, 'out', o3, 'pitch');
  b.wire(o1, 'out', mix, 'in1');
  b.wire(o2, 'out', mix, 'in2');
  b.wire(o3, 'out', mix, 'in3');
  b.wire(nz, 'out', mix, 'in4');
  b.wire(mix, 'out', flt, 'in');
  b.wire(o3, 'out', src, 'a');
  b.wire(nz, 'out', src, 'b');
  b.wire(src, 'out', wheel, 'in');
  b.wire(wheel, 'out', oscMod, 'in2');
  b.wire(wheel, 'out', fltMod, 'in2');
  b.wire(oscMod, 'out', o1, 'pitch');
  b.wire(oscMod, 'out', o2, 'pitch');
  b.wire(glOn, 'out', kbdAmt, 'in');
  b.wire(kbd, 'out', kbdAmt, 'p1');
  b.wire(part, 'gate', fenv, 'gate');
  b.wire(part, 'gate', aenv, 'gate');
  b.wire(fenv, 'env', amount, 'in');
  for (const s of [amount, kbdAmt]) b.wire(s, 'out', flt, 'cv');
  b.wire(fltMod, 'out', flt, 'fm');
  b.wire(flt, 'lp24', vca, 'in');
  b.wire(aenv, 'env', vca, 'cv');
  b.wire(vca, 'out', a440On, 'in1');
  b.wire(vca, 'out', a440On, 'in2');
  b.wire(a440, 'out', a440On, 'in2');
  b.input('keys', part, 'keys');
  b.input('wheel', wheel, 'cv');
  b.input('bend', bend, 'in');
  b.output('out', a440On, 'out');
  b.param('tune', bend, 'offset', { head: 'controllers' });
  b.param('glide', gl, 'time');
  b.param('glide on', glOn, 'pos');
  b.param('mod mix', src, 'mix');
  b.param('osc mod', oscMod, 'pos');
  b.param('osc 3 ctrl', o3ctl, 'pos');
  b.param('decay on', decayOn, 'pos');
  b.param('osc 1 range', r1, 'pos', { head: 'oscillators' });
  b.param('osc 1 wave', w1, 'pos');
  b.param('osc 2 range', r2, 'pos', { group: true });
  b.param('osc 2 freq', o2, 'coarse');
  b.param('osc 2 fine', o2, 'fine');
  b.param('osc 2 wave', w2, 'pos');
  b.param('osc 3 range', r3, 'pos', { group: true });
  b.param('osc 3 freq', o3, 'coarse');
  b.param('osc 3 fine', o3, 'fine');
  b.param('osc 3 wave', w3, 'pos');
  b.param('osc 1', mix, 'l1', { col: true, head: 'mixer' });
  b.param('osc 2', mix, 'l2');
  b.param('osc 3', mix, 'l3');
  b.param('noise', mix, 'l4');
  b.param('white/pink', pink, 'pos');
  b.param('cutoff', flt, 'cutoff', { head: 'filter' });
  b.param('emphasis', flt, 'res');
  b.param('contour', amount, 'gain');
  b.param('kbd control', kbd, 'pos');
  b.param('filter mod', fltMod, 'pos');
  b.param('filter contour', fenv, 'view', { col: true, head: 'contours' });
  b.param('attack', fenv, 'a');
  b.param('decay', fDecay, 'value');
  b.param('sustain', fenv, 's');
  b.param('loudness contour', aenv, 'view');
  b.param('attack', aenv, 'a');
  b.param('decay', aDecay, 'value');
  b.param('sustain', aenv, 's');
  b.param('volume', vca, 'gain', { head: 'output' }); // the Minimoog's MAIN OUTPUT VOLUME, the level row (#448): set by gen-presets for loudness
  b.param('a-440', a440On, 'pos');
});
/** the names of the positions of a factory assembly's Selector rows (#358), by row label (every row of that label) */
const namePositions = (asmName: string, names: Record<string, string[]>): void => {
  const d = defs.find((x) => x.name === asmName)!;
  for (const r of d.params) if (r.label && names[r.label]) r.names = names[r.label];
};
// Oracle V's switches are OFF / ON Selectors; its continuous rows share some of their labels (freq A, pw A, filter)
{
  const d = defs.find((x) => x.name === 'Oracle V')!;
  for (const r of d.params) if (d.modules[r.module - 1].type === 'select' && r.param === 'pos') r.names = r.label === 'transpose' ? ['-2 OCT', '-1 OCT', '0', '+1 OCT', '+2 OCT'] : r.label === 'pedal' ? ['REL', 'HOLD'] : ['OFF', 'ON'];
}
{
  const OFF_ON = ['OFF', 'ON'];
  const RANGE = ['LO', "32'", "16'", "8'", "4'", "2'"];
  const WAVE = ['TRIANGLE', 'TRI/SAW', 'SAW', 'SQUARE', 'WIDE RECT', 'NARROW RECT'];
  namePositions('Monolith D', {
    'glide on': OFF_ON, 'osc mod': OFF_ON, 'osc 3 ctrl': OFF_ON, 'decay on': OFF_ON, 'filter mod': OFF_ON, 'a-440': OFF_ON,
    'kbd control': ['OFF', '1', '2', '1+2'], 'white/pink': ['WHITE', 'PINK'],
    'osc 1 range': RANGE, 'osc 2 range': RANGE, 'osc 3 range': RANGE, 'osc 1 wave': WAVE, 'osc 2 wave': WAVE, 'osc 3 wave': WAVE.map((w, i) => i === 1 ? 'REVERSE SAW' : w),
  });
}

// Silver Box, the voice of the Roland TB-303 (its owner's manual, and Robin Whittle's description of the stock circuit in
// the Devil Fish documents): one voice, a saw or square into the resonant 24 dB ladder, the main envelope (MEG, the decay
// envelope) through ENV MOD into the cutoff, the volume envelope (a fixed slow decay, cut short when the key lifts) on the
// VCA, and no distortion after the filter. Slide as on the original: a note played while the last is still held glides to
// it in a fixed time (the allocator's legato output opens the glide through its pin, about 50 ms). Accent: a key at
// velocity 101 or more (a Steps accent, 127; a plain step, 100, is not: #1397) is accented (the Logic's threshold 0.79
// lies between 100 / 127 and 101 / 127 in both engines); the Logic module's `and` is the accent gate. An accented note's MEG
// runs with its shortest decay, 200 ms: a second ADSR on the accent gate, while the gate also pulls the first one's decay
// to its shortest through its pin (it adds a blip of about a millisecond). That MEG times ACCENT is the accent signal: it
// adds to the VCA's gain (its pin, up to half again at ACCENT 1) and, through the accent sweep circuit (a Slew limiter for the
// original's diode, 47 kOhm and 1 uF), to the cutoff. RESONANCE is a Macro that sets the ladder's resonance and the sweep's
// smoothing at once, as the original's resonance pot has a second gang in the sweep circuit: from 20 ms at 0 (the sweep
// follows the MEG) to 0.68 s at 10 (99 % of a 147 kOhm x 1 uF charge), so at high resonance consecutive accents build up.
// The ladder's cvamt is 1: ENV MOD and the accent each have their own amount. TUNING spans the knob's ±500 cents (the
// owner's manual, specifications, p. 89), more than the oscillator's fine tune reaches: a Macro (0..1, 0.5 in the middle)
// through an Attenuverter into the oscillator's pitch, x 54614 / 65536 octaves - 27307 / 65536 (both exact in Q16, so the
// middle plays exactly 0 in both engines: ±5 semitones to 0.006 cents). The sequencer is part of the instrument: a
// patch's Steps track is it (a pattern's pitch, accent, slide, tie and rest, octave, triplet time, tempo). Left out:
// MIX IN (needs audio input), the 64-pattern memory, the tracks that chain patterns with transpose, and song mode (#351).
asm('Silver Box', 'Voices', (b) => {
  const glideUnit = (t: number): number => Math.log(t / 0.001) / Math.log(5000);
  const part = b.add('alloc', 0, 1, { voices: 1, legato: 0 });
  const gl = b.add('glide', 1, 1, { time: 0.001 }, { p1: 'time', att: [0.45, 1] });
  const osc = b.add('osc', 1, 0, { wave: 2, level: 0.8, coarse: -12, analog: 1 }, { p1: 'wave' });
  const accOn = b.add('logic', 0, 2, { thresh: 0.79 });
  const meg = b.add('adsr', 2, 1, { a: 0.001, d: 0.3, s: 0, r: 0.05 }, { p1: 'd', att: [-1, 1] });
  const megAcc = b.add('adsr', 2, 2, { a: 0.001, d: 0.2, s: 0, r: 0.05 });
  const envMod = b.add('scale', 3, 1, { gain: 2.6, offset: 0 });
  const accent = b.add('scale', 3, 2, { gain: 1, offset: 0 });
  const sweep = b.add('glide', 4, 2, { time: 0.02 }, { p1: 'time', att: [Math.round((glideUnit(0.68) - glideUnit(0.02)) * 1000) / 1000, 1] });
  const res = b.add('macro', 4, 1, { value: 0.75 });
  const flt = b.add('ladder', 4, 0, { cutoff: 260, res: 0, cvamt: 1, drive: 1, diode: 1 }, { p1: 'res' }); // diode: the TB-303's diode ladder (#671)
  const aenv = b.add('adsr', 5, 1, { a: 0.002, d: 2.5, s: 0, r: 0.02 });
  // (twice the level it had, the accent's share as well, #448: the volume row after it, a Mixer's 0..1, then has the room
  // to bring the quiet presets to the loudness rule)
  const vca = b.add('vca', 5, 0, { gain: 1.6 }, { p1: 'gain', att: [0.5, 1] });
  const waveform = b.add('select', 1, -1, { count: 2, pos: 1, v1: 0, v2: 1 });
  b.wire(waveform, 'out', osc, 'p1'); // saw at the base; the second position adds up to the square at the range's top
  const tune = b.add('macro', 1, 2, { value: 0.5 });
  const tuneSpan = b.add('scale', 1, 3, { gain: 54614 / 65536, offset: -27307 / 65536 }); // 0..1 -> -5..+5 semitones
  b.wire(part, 'pitch', gl, 'in');
  b.wire(tune, 'out', tuneSpan, 'in');
  b.wire(tuneSpan, 'out', osc, 'pitch');
  b.wire(part, 'legato', gl, 'p1');
  b.wire(gl, 'out', osc, 'pitch');
  b.wire(part, 'vel', accOn, 'a');
  b.wire(part, 'gate', accOn, 'b');
  b.wire(part, 'gate', meg, 'gate');
  b.wire(accOn, 'and', meg, 'p1');
  b.wire(accOn, 'and', megAcc, 'gate');
  b.wire(meg, 'env', envMod, 'in');
  b.wire(megAcc, 'env', envMod, 'in');
  b.wire(megAcc, 'env', accent, 'in');
  b.wire(accent, 'out', sweep, 'in');
  b.wire(accent, 'out', vca, 'p1');
  b.wire(res, 'out', flt, 'p1');
  b.wire(res, 'out', sweep, 'p1');
  b.wire(osc, 'out', flt, 'in');
  b.wire(envMod, 'out', flt, 'cv');
  b.wire(sweep, 'out', flt, 'cv');
  b.wire(flt, 'lp24', vca, 'in');
  b.wire(part, 'gate', aenv, 'gate');
  b.wire(aenv, 'env', vca, 'cv');
  b.input('keys', part, 'keys');
  // the TB-303's VOLUME, the level row (#448): a one-input mixer after the VCA (whose gain the accent moves), set by gen-presets for loudness
  const volume = b.add('mixer', 6, 0, { l1: 0.5, l2: 0, l3: 0, l4: 0 });
  b.wire(vca, 'out', volume, 'in1');
  b.output('out', volume, 'out');
  b.param('waveform', waveform, 'pos', { head: 'tone' });
  b.param('tuning', tune, 'value');
  b.param('cut off freq', flt, 'cutoff');
  b.param('resonance', res, 'value');
  b.param('env mod', envMod, 'gain');
  b.param('decay', meg, 'd');
  b.param('accent', accent, 'gain');
  b.param('volume', volume, 'l1');
});
namePositions('Silver Box', { waveform: ['SAW', 'SQUARE'] });

// Hera 4, the Roland Juno-106 with four voices (the original has six): Hera 6 XL's whole panel (scripts/xl/hera-6.ts,
// `junoDef`, which says how each control is built), in Hera 6's old factory slot. Owner ruling 2026-11-07: "Let's ship a
// Hera 5 -- the five-voice version, and a Hera 6 XL for exact parity", and "Hera 5 replaces Hera 6"; if the FM-1 could not
// keep up, Hera 4 (D-873). The test rig could not keep up with five (the overload guard dropped voices, 2026-11-08), so it
// plays four: the owner in chat 2026-11-08, "recs".
/** Hera 4's voices: the one number to change (its name follows it) */
const HERA_VOICES = 4;
{
  const d = junoDef(HERA_VOICES, `Hera ${HERA_VOICES}`);
  // (laid out on the grid in the order the modules were added, eight a row: the XL's edits sit between the grid's places)
  for (const m of d.modules) Object.assign(m, { x: ((m.id - 1) % 8) * GX, y: Math.floor((m.id - 1) / 8) * GY });
  defs.push({ ...d, category: 'Voices' });
}

// Cassia 1, a phase distortion polysynth after the Casio CZ-1 (waveforms,
// line select, DCO / DCW / DCA envelopes, key follow, vibrato, ring and noise modulation, velocity and aftertouch). It was
// Cassia 1 XL until the PD Osc and Env 8 modules (#351) made this version fit the FM-1 (D-348). The FM-1 plays two
// voices; the original CZ-1 plays eight with two lines and sixteen with one. The missing features are listed below.
// A voice has both lines, each one PD Osc (the CZ's eight waveforms, a second waveform on every other cycle, the DCW
// input) with its DCW and DCA envelopes; every envelope (the DCO's too) is an Env 8: eight rates and levels, a sustain
// step and an end step, as on the CZ.
//  - a line's waveforms and resonance range, once for all voices, set the line's PD Osc: `wave` a Selector named after
//    the eight waves (saw .. reso 3), through p1 (x 1/7 of the wave's span: the position's value -4..3 on the PD Osc's
//    wave 4, so position k plays the k-th wave); `wave 2` a Selector of off and seven waves (saw .. reso 2: a Selector
//    has eight positions, so reso 3 is left out of wave 2 only), through the pm input routed to `wave2` (the position's
//    value (k - 5) / 8 on its wave2 4, so position k is wave2 k - 1: 0 off, else that wave on every other cycle; the
//    oscillator's own pm depth is 0, so pm does no phase modulation); `res` (the resonance range) an Offset through p2 (x 1/5, so the
//    Offset is the range in octaves). Being signals, they let 1+1' hand line 1's settings to line 2. Init has wave 2 off
//    on both lines and line 2 on reso 1 (#430).
//  - the DCW: the line's DCW envelope plus key follow, velocity and aftertouch, summed into the PD Osc's dcw input.
// Line select (`line`, a Selector), as the CZ's: 1 line 1, 2 line 2, 3 1+1', 4 1+2' (both lines). In 1+1' line 2 plays
// line 1's waveforms, range and DCW / DCA envelopes at line 2's pitch (`coarse`, `fine`): line 1'. The select's gate 3
// moves a Crossfader per setting (0 line 2's own, 1 line 1's). Line 2's modulation (`mod`, a Selector, as the CZ's one
// setting): 1 off, 2 ring (times line 1), 3 noise (times the noise); it picks a VCA's cv, 1 or the modulator. The DCO
// envelope moves both lines' pitch by `depth` octaves; vibrato's wave (the CZ's saw down is a negative vibrato `depth`), rate,
// depth in semitones (the LFO plays at 1/12: a step of the row is a cent, a click on the FM-1 8 cents) and delay; key
// follow lowers the DCW and DCA levels from C4; velocity opens the DCA and both lines' DCW (`vel dcw`, `vel dcw 2`: CASSIA_VEL_DCW at Init); aftertouch reaches
// DCW, DCA and vibrato depth (the `at` input).
// Left out: the CZ has a DCO envelope per line (one here moves both); the CZ-1's velocity curves; its cartridge, tone
// mix / split and multi-timbral MIDI modes (hardware and memory); reso 3 as a second waveform (wave 2's eight positions
// are off and saw .. reso 2). The rows are short (r1, l1 ..) and the switches are Selectors and Crossfaders, not Macros,
// to stay inside the FM-1's patch bytes (3,840: Cassia 1's factory patch takes 3,805) and 32 pages per device.
const CZ_STEPS = (s: [number, number][], sus: number, end: number): Record<string, number> => {
  const p: Record<string, number> = { sus, end };
  for (let k = 0; k < 8; k++) {
    const [r, l] = s[k] ?? [0.2, 0];
    p[`r${k + 1}`] = r;
    p[`l${k + 1}`] = l;
  }
  return p;
};
/** Cassia 1's chorus at Init (#658, the owner's feature parity by default: the CZ-1's chorus on) */
const CASSIA_CHORUS = 0.5;
/** Cassia 1's `vel dcw` and `vel dcw 2` at Init (#1397, the owner's "some velocity on brightness"): velocity 127 opens each
 *  line's DCW by 0.3 more than velocity 0 does */
const CASSIA_VEL_DCW = 0.3;
asm('Cassia 1', 'Voices', (b) => {
  const part = b.add('alloc', 0, 4, { voices: 5 });
  const lfo = b.add('lfo', 0, 0, { wave: 1, rate: 5.5, depth: 1 / 12 });
  const vibS = b.add('scale', 0, 0.5, { gain: 0, offset: 0 }); // the vibrato's depth in semitones (negative: the CZ's saw down)
  const nz = b.add('noise', 0, 1, { level: 1, color: 0 });
  const scope = b.add('scope', 12, 0, { time: 16 });
  const atVib = b.add('scale', 0, 2.5, { gain: 0, offset: 0 });
  const atW = b.add('scale', 0, 3, { gain: 0, offset: 0 });
  const atA = b.add('scale', 0, 3.5, { gain: 0, offset: 0 });
  b.wire(lfo, 'out', vibS, 'in');
  const members: number[] = [];
  const add = (type: string, col: number, row: number, p: Record<string, number> = {}, o: { p1?: string; p2?: string; att?: [number, number] } = {}): number => {
    const id = b.add(type, col, row, p, o);
    members.push(id);
    return id;
  };
  type R = [number, string];
  // ---- the line select, as the CZ's: 1 line 1, 2 line 2, 3 1+1' (both lines, line 2 playing line 1's settings), 4 1+2'
  // (both). Its gate 3 is 1+1': it moves the Crossfaders that hand line 2 line 1's settings
  const sel = add('select', 10, 0.5, { pos: 4, count: 4, fade: 0 });
  const mode: R = [sel, 'g3'];
  // ---- a line's settings, once for all voices: the wave Selectors and the range's Offset; line 2's go through a
  // Crossfader each (per voice: the line select is) that hands it line 1's in 1+1' (pos 0: its own, 1: line 1's)
  // position k's value: (k - 5) for wave (on p1, x 1/7 of its span: the PD Osc's wave 4 plus it), (k - 5) / 8 for wave 2
  // (through pm: its wave2 4 plus 8 times it, k - 1: position 1 off)
  const waves = (col: number, row: number, pos: number, at: (k: number) => number): number => {
    const v: Record<string, number> = {};
    for (let k = 1; k <= SELECT_N; k++) v[`v${k}`] = at(k);
    return b.add('select', col, row, { count: SELECT_N, pos, fade: 0, ...v });
  };
  const settings = (col: number, wave: number): { wave: number; wave2: number; range: number } => ({
    wave: waves(col, 0, wave + 1, (k) => k - 5),
    wave2: waves(col, 0.3, 1, (k) => (k - 5) / 8),
    range: b.add('const', col, 0.6, { value: 3 }),
  });
  const pick = (own: number, l1: number, row: number): R => {
    const x = add('xfade', 5, row, { mix: 0 });
    b.wire(own, 'out', x, 'a');
    b.wire(l1, 'out', x, 'b');
    b.wire(mode[0], mode[1], x, 'pos');
    return [x, 'out'];
  };
  const k1 = settings(1, 0);
  const k2 = settings(2, PD_WAVES.indexOf('reso 1'));
  const c1 = { wave: [k1.wave, 'out'] as R, wave2: [k1.wave2, 'out'] as R, range: [k1.range, 'out'] as R };
  const c2 = { wave: pick(k2.wave, k1.wave, 0.3), wave2: pick(k2.wave2, k1.wave2, 0.6), range: pick(k2.range, k1.range, 0.9) };

  // ---- per voice: pitch (DCO envelope, vibrato after its delay), key follow, velocity
  const dco = add('env8', 1, 5.5, CZ_STEPS([[0.05, 0], [0.3, 0], [0.5, 0]], 2, 3));
  const pdepth = add('scale', 1, 6, { gain: 1, offset: 0 });
  const vdel = add('adsr', 1, 7, { a: 0.6, d: 0.001, s: 1, r: 0.3 });
  const vgate = add('vca', 1, 7.5, { gain: 1 });
  const kfw = add('scale', 1, 8.5, { gain: -0.15, offset: 0 });
  const kfa = add('scale', 1, 9, { gain: -0.1, offset: 0 });
  const velW = add('scale', 1, 9.5, { gain: CASSIA_VEL_DCW, offset: 0 });
  b.wire(part, 'gate', dco, 'gate');
  b.wire(dco, 'env', pdepth, 'in');
  b.wire(part, 'gate', vdel, 'gate');
  b.wire(vibS, 'out', vgate, 'in');
  b.wire(vdel, 'env', vgate, 'cv');
  b.wire(atVib, 'out', vgate, 'cv');
  b.wire(part, 'pitch', kfw, 'in');
  b.wire(part, 'pitch', kfa, 'in');
  b.wire(part, 'vel', velW, 'in');
  // ---- the envelopes: up to the sustain at step 3, then three steps down
  const DCA = CZ_STEPS([[0.01, 1], [0.4, 0.8], [2, 0.6], [0.15, 0.3], [0.3, 0.09], [0.4, 0]], 3, 6);
  const dcw1 = add('env8', 3, 0, CZ_STEPS([[0.05, 0.9], [0.6, 0.6], [1.5, 0.4], [0.15, 0.2], [0.3, 0.06], [0.4, 0]], 3, 6));
  const dca1 = add('env8', 3, 1, DCA);
  const dcw2 = add('env8', 4, 0, CZ_STEPS([[0.1, 0.7], [0.8, 0.4], [2, 0.25], [0.15, 0.125], [0.3, 0.04], [0.4, 0]], 3, 6));
  const dca2 = add('env8', 4, 1, DCA);
  for (const e of [dcw1, dca1, dcw2, dca2]) b.wire(part, 'gate', e, 'gate');
  // 1 + 1': line 2 takes line 1's envelopes
  const own = (e2: number, e1: number, row: number): R => {
    const s = add('xfade', 4, row, { mix: 0 });
    b.wire(e2, 'env', s, 'a');
    b.wire(e1, 'env', s, 'b');
    b.wire(mode[0], mode[1], s, 'pos');
    return [s, 'out'];
  };
  const dcwX = own(dcw2, dcw1, 2);
  const dcaX = own(dca2, dca1, 2.5);
  // ---- a line: its PD Osc (dcw: the envelope plus the touch) and its DCA (velocity, key follow, aftertouch on its gain)
  const line = (col: number, c: { wave: R; wave2: R; range: R }, dcw: R): number => {
    const pd = add('pd', col, 3, { wave: 4, wave2: 4, dcw: 0, range: 0, pm: 0, level: 1 }, { p1: 'wave', p2: 'range', att: [1 / 7, 1 / PD_RANGE_MAX] });
    b.module(pd).inputMap = { pm: ['wave2'] };
    b.wire(c.wave[0], c.wave[1], pd, 'p1');
    b.wire(c.range[0], c.range[1], pd, 'p2');
    b.wire(c.wave2[0], c.wave2[1], pd, 'pm');
    b.wire(vgate, 'out', pd, 'pitch');   // pitch: the vibrato here; the key (glided), its DCO envelope and velocity below
    for (const [m, port] of [dcw, [atW, 'out']] as R[]) b.wire(m, port, pd, 'dcw'); // dcw: its envelope, aftertouch; key follow and velocity below
    return pd;
  };
  const dcaVca = (col: number): number => {
    const vca = add('vca', col, 5, { gain: 0.075 }, { p1: 'gain', att: [0.225, 1] }); // velocity 1 reaches 0.3 a line, 0.6 both (velocity and key follow below)
    b.wire(atA, 'out', vca, 'p1');
    return vca;
  };
  const pd1 = line(6, c1, [dcw1, 'env']);
  const pd2 = line(7, c2, dcwX);
  const v1 = dcaVca(6);
  const v2 = dcaVca(7);
  b.wire(pd1, 'out', v1, 'in');
  b.wire(dca1, 'env', v1, 'cv');
  // line 2's modulation before its DCA, as the CZ's: 1 off, 2 ring (times line 1), 3 noise (times the noise). A VCA whose
  // cv the `mod` Selector picks: 1 (its v1), line 1 or the noise
  const modV = add('vca', 9, 0, { gain: 1 });
  const mod = add('select', 9, 0.5, { pos: 1, count: 3, fade: 0, v1: 1 });
  b.wire(pd1, 'out', mod, 'in2');
  b.wire(nz, 'out', mod, 'in3');
  b.wire(mod, 'out', modV, 'cv');
  b.wire(pd2, 'out', modV, 'in');
  b.wire(modV, 'out', v2, 'in');
  b.wire(dcaX[0], dcaX[1], v2, 'cv');
  // the line select's outputs: 1 line 1, 2 line 2, 3 and 4 both
  b.wire(sel, 'out', scope, 'a');
  b.input('keys', part, 'keys');
  b.input('at', atVib, 'in', [atW, 'in'], [atA, 'in']);
  // the CZ-1's VOLUME, the level row (#448): a one-input mixer after the voices, once, set by gen-presets for loudness;
  // then the CZ-1's stereo chorus
  const volume = b.add('mixer', 11, 0.5, { l1: 0.5, l2: 0, l3: 0, l4: 0 });
  b.wire(sel, 'out', volume, 'in1');

  // ---- (1.11, #658: added after the modules above, so their numbers stay) per voice: line 2's own DCO envelope (the CZ
  // has one per line; line 1's in 1+1'), the glide, each line's velocity to its DCO, DCW and DCA, its key follow and LEVEL
  const dco2 = add('env8', 2, 5.5, CZ_STEPS([[0.05, 0], [0.3, 0], [0.5, 0]], 2, 3));
  const pdepth2 = add('scale', 2, 6, { gain: 1, offset: 0 });
  const glide = add('glide', 0, 5, { time: 0.001 });
  const velP1 = add('scale', 2, 9.5, { gain: 0, offset: 0 });
  const velP2 = add('scale', 2, 10, { gain: 0, offset: 0 });
  const kfw2 = add('scale', 3, 8.5, { gain: -0.15, offset: 0 });
  const kfa2 = add('scale', 3, 9, { gain: -0.1, offset: 0 });
  const velW2 = add('scale', 3, 9.5, { gain: CASSIA_VEL_DCW, offset: 0 });
  const velA1 = add('scale', 4, 9.5, { gain: 1, offset: 0 });
  const velA2 = add('scale', 4, 10, { gain: 1, offset: 0 });
  const dcoX = add('xfade', 4, 3, { mix: 0 });
  const lvl1 = add('scale', 8, 5, { gain: 1, offset: 0 });
  const lvl2 = add('scale', 8, 5.5, { gain: 1, offset: 0 });
  b.wire(part, 'gate', dco2, 'gate');
  b.wire(dco2, 'env', pdepth2, 'in');
  b.wire(pdepth2, 'out', dcoX, 'a');
  b.wire(pdepth, 'out', dcoX, 'b');
  b.wire(mode[0], mode[1], dcoX, 'pos');
  b.wire(part, 'pitch', glide, 'in');
  for (const m of [velP1, velP2, velW2, velA1, velA2]) b.wire(part, 'vel', m, 'in');
  for (const m of [kfw2, kfa2]) b.wire(part, 'pitch', m, 'in');
  for (const [pd, dco, kf, vw, vp] of [[pd1, pdepth, kfw, velW, velP1], [pd2, dcoX, kfw2, velW2, velP2]]) {
    for (const m of [glide, dco, vp]) b.wire(m, 'out', pd, 'pitch');
    for (const m of [kf, vw]) b.wire(m, 'out', pd, 'dcw');
  }
  for (const [v, va, kf, lvl, k] of [[v1, velA1, kfa, lvl1, 'in1'], [v2, velA2, kfa2, lvl2, 'in2']] as const) {
    b.wire(va, 'out', v, 'p1');
    b.wire(kf, 'out', v, 'p1');
    b.wire(v, 'out', lvl, 'in');
    for (const i of [k, 'in3', 'in4']) b.wire(lvl, 'out', sel, i);
  }
  b.nest('voice', 3, 6, members, {});
  // the performance controls, once (#658): the bend range (the Voicing's pitch carries 2 semitones of bend: taken out,
  // then the range put back), the mod wheel on the vibrato, OCTAVE (-1, 0, +1), into each voice's glide
  const bendIn = b.add('scale', 0, 11, { gain: BEND_OCT, offset: 0 });
  const unbend = b.add('scale', 0, 11.5, { gain: -BEND_OCT, offset: 0 });
  const octave = b.add('select', 0, 12, { count: 3, pos: 2, v1: -1, v2: 0, v3: 1 });
  const pitchBus = b.add('scale', 1, 11, { gain: 1, offset: 0 });
  for (const m of [bendIn, unbend, octave]) b.wire(m, 'out', pitchBus, 'in');
  b.wire(pitchBus, 'out', glide, 'in');
  const modVib = b.add('scale', 1, 12, { gain: 0, offset: 0 });
  b.wire(modVib, 'out', vgate, 'cv');
  b.input('bend', bendIn, 'in', [unbend, 'in']);
  b.input('wheel', modVib, 'in');
  const chorus = b.add('chorus', 12, 0.5, { mix: CASSIA_CHORUS });
  b.wire(volume, 'out', chorus, 'in');
  b.output('l', chorus, 'l');
  b.output('r', chorus, 'r');

  b.param('voices', part, 'voices', { head: 'voice' });
  b.param('line', sel, 'pos');
  b.param('vol', volume, 'l1'); // (the CZ-1's VOLUME, short: the patch has no bytes to spare)
  b.param('wave', lfo, 'wave', { head: 'vibrato' }); // (the vibrato rows' short names, as the CZ-1's VIBRATO WAVE / RATE / DEPTH / DELAY: room for the volume row, #448)
  b.param('rate', lfo, 'rate');
  b.param('depth', vibS, 'gain');
  b.param('delay', vdel, 'a');
  b.param('mod vib', modVib, 'gain');
  b.param('glide', glide, 'time', { head: 'keys' });
  b.param('bend', bendIn, 'gain');
  b.param('octave', octave, 'pos');
  b.param('chorus', chorus, 'mix');
  const envRows = (e: number, head: string, col: boolean): void => {
    b.param(head, e, 'view', { head, ...(col ? { col: true } : {}) });
    for (let k = 1; k <= 8; k++) {
      b.param(`r${k}`, e, `r${k}`);
      b.param(`l${k}`, e, `l${k}`);
    }
    b.param('sus', e, 'sus');
    b.param('end', e, 'end');
  };
  envRows(dco, 'dco env', false);
  b.param('depth', pdepth, 'gain');
  envRows(dco2, 'dco env 2', false);
  b.param('depth 2', pdepth2, 'gain');
  b.param('dcw kf', kfw, 'gain', { head: 'touch' });
  b.param('dca kf', kfa, 'gain');
  b.param('vel dcw', velW, 'gain');
  b.param('vel dca', velA1, 'gain');
  b.param('vel dco', velP1, 'gain');
  b.param('dcw kf 2', kfw2, 'gain');
  b.param('dca kf 2', kfa2, 'gain');
  b.param('vel dcw 2', velW2, 'gain');
  b.param('vel dca 2', velA2, 'gain');
  b.param('vel dco 2', velP2, 'gain');
  b.param('level 1', lvl1, 'gain');
  b.param('level 2', lvl2, 'gain');
  b.param('at dcw', atW, 'gain');
  b.param('at dca', atA, 'gain');
  b.param('at vib', atVib, 'gain');
  for (const [n, k, dcw, dca] of [[1, k1, dcw1, dca1], [2, k2, dcw2, dca2]] as const) {
    b.param('wave', k.wave, 'pos', { head: `line ${n}`, col: true });
    b.param('wave 2', k.wave2, 'pos');
    b.param('res', k.range, 'value'); // (the CZ's resonance range, short: room for the volume row, #448)
    if (n === 2) {
      b.param('mod', mod, 'pos');
      b.param('coarse', pd2, 'coarse');
      b.param('fine', pd2, 'fine');
    }
    envRows(dcw, `dcw ${n}`, true);
    envRows(dca, `dca ${n}`, true);
  }
  b.param('out', scope, 'view', { col: true });
});
namePositions('Cassia 1', { wave: PD_WAVES, 'wave 2': ['off', ...PD_WAVES.slice(0, SELECT_N - 1)], octave: ['-1', '0', '+1'] });

// Sallen 20, after the Korg MS-20 (its owner's manual, 1978; the MS-20 mini's, which reproduces its circuit, for the key
// priority): the instrument as it plays with nothing patched, its panel's controls named as the original names them. One
// voice (the highest key held). Two VCOs: SCALE (footages, a Selector adding octaves) and WAVEFORM switches (Selectors that
// set the oscillator's wave and pulse width through its pins, and pick the noise for VCO 1's fourth position, the ring
// modulator, VCO 1 times VCO 2, for VCO 2's), VCO 1's PW, VCO 2's PITCH (semitones and cents). PORTAMENTO, MASTER TUNE (the
// offset of the EG 1 amount's Attenuverter). Frequency modulation of both VCOs by the MG's triangle (MG/T.EXT) and EG 1
// (EG1/EXT). The VCO mixer, then the resonant 6 dB high pass and the resonant 12 dB low pass in series, each with its own
// MG/T.EXT and EG2/EXT amounts (the filters' cvamt is 1), then the VCA on EG 2. EG 1: DELAY (a Pulse holds the gate off at
// the start, Math subtracts it), ATTACK, RELEASE (an ADSR at full sustain). EG 2: HOLD (a Pulse that keeps the gate up),
// ATTACK, DECAY, SUSTAIN, RELEASE. The MG: FREQUENCY, WAVEFORM. The patch panel's own sections, as its jacks (the
// assembly's outputs and inputs, to patch in the browser): the sample and hold (white noise in, clocked by the MG's
// rectangle), the noise generator's white and pink outputs, the MVCA (EG 1 normalled to its
// control, its signal input open), EG 1 and EG 2's reverse outputs, the control wheel (Main's mod wheel) and the momentary
// switch (Main's FX button), KBD CV and trigger, the MG's triangle and rectangle, and INITIAL GAIN into the VCA. The ESP
// (external signal processor) is a Follower: its SIGNAL IN is the assembly's `esp signal in` plus the SIGNAL IN row's choice
// of an internal signal (the FM-1 has no audio input, #274), its ESP ROUTE row patches one of its outputs (below), its rows SIGNAL LEVEL, LOW CUT FREQ, HIGH CUT FREQ, CV ADJUST and
// THRESHOLD LEVEL, its jacks the amplifier and band-pass outs, F-V CV OUT, ENV OUT and TRIG OUT. The jacks its manual patches
// them into are inputs too: VCO 1+2 CV IN (added to the keyboard's pitch), TRIGGER IN (a Logic or with the keyboard's gate,
// into both EGs) and INITIAL GAIN (the VCA); VCO 2 CV IN is not (VCO 2's pitch input is VCO 1+2's). Nothing is patched, so they do not change the sound; their outputs meet at
// the VCO mixer's unused third input, at 0, so they run on the FM-1 too (it leaves out a module nothing audible reads).
asm('Sallen 20', 'Voices', (b) => {
  const pins = (id: number, p1: string[], p2: string[], att: [number, number]): void => {
    const m = b.module(id);
    m.map = { ...m.map!, p1, p2 };
    m.att = att;
  };
  // (first: TRIG>EGS closes a loop through EG 1, VCO 1 and the ESP, and the loop's one block of delay goes on the cable
  // from the module processing reaches first, patch.ts processingOrder: this one, so the keyboard's path keeps no delay)
  const trigTo = b.add('logic', 7, 6, { thresh: 0.5 });
  const part = b.add('alloc', 0, 3, { voices: 1, priority: 2 });
  const gl = b.add('glide', 0, 0, { time: 0.001 });
  const s1 = b.add('select', 1, 0, { count: 4, pos: 3, v1: -2, v2: -1, v3: 0, v4: 1 }); // 32' 16' 8' 4'
  const s2 = b.add('select', 1, 1, { count: 4, pos: 2, v1: -1, v2: 0, v3: 1, v4: 2 }); // 16' 8' 4' 2'
  // VCO 1: triangle, saw, pulse (wave 1 + 3v), noise; VCO 2: saw, square (wave 2 + 3v), narrow pulse (g3 pulls the width to
  // 0.1), ring modulator
  const w1 = b.add('select', 2, 0, { count: 4, pos: 2, v1: 0, v2: 0.333, v3: 0.667, v4: 0.667 });
  const w2 = b.add('select', 2, 1, { count: 4, pos: 2, v1: 0, v2: 0.333, v3: 0.333, v4: 0.333 });
  const o1 = b.add('osc', 3, 0, { wave: 1, level: 1, pw: 0.5, analog: 1 });
  pins(o1, ['wave'], [], [1, 1]);
  const o2 = b.add('osc', 3, 1, { wave: 2, level: 1, pw: 0.5, coarse: 7, analog: 1 });
  pins(o2, ['wave'], ['pw'], [1, -0.444]);
  const nz = b.add('noise', 3, 2, { level: 1, color: 0 });
  const v1 = b.add('xfade', 4, 0, { mix: 0 });
  const ring = b.add('vca', 4, 2, { gain: 1 });
  const v2 = b.add('xfade', 4, 1, { mix: 0 });
  const mix = b.add('mixer', 5, 0, { l1: 0.5, l2: 0, l3: 0, l4: 0 });
  // osc: both MS-20 filters self-oscillate at full PEAK (Stinchcombe); drive: their diodes clip inside the resonance loop (#670)
  const hpf = b.add('filter', 6, 0, { cutoff: 60, res: 0.2, cvamt: 1, osc: 1, drive: 3 });
  const lpf = b.add('filter', 7, 0, { cutoff: 1600, res: 0.45, cvamt: 1, osc: 1, drive: 3 });
  const vca = b.add('vca', 8, 0, { gain: 0.75 });
  const delay = b.add('pulse', 1, 3, { time: 0.001 });
  const eg1Gate = b.add('math', 2, 3, { ka: 1, kb: 1, off: 0 });
  const eg1 = b.add('adsr', 3, 3, { a: 0.001, d: 0.001, s: 1, r: 0.3 });
  const hold = b.add('pulse', 4, 3, { time: 0.001 });
  const eg2 = b.add('adsr', 5, 3, { a: 0.005, d: 0.4, s: 0.45, r: 0.3 });
  const mg = b.add('lfo', 6, 3, { wave: 1, rate: 5, depth: 1 });
  const mgShape = b.add('macro', 7, 3, { value: 0.5 });
  b.wire(mgShape, 'out', mg, 'shape');
  const amt = (col: number, row: number, gain = 0): number => b.add('scale', col, row, { gain, offset: 0 });
  const egPitch = amt(3, 4);
  const mgPitch = amt(6, 4);
  const mgHp = amt(6, 1);
  const egHp = amt(5, 1, 0);
  const mgLp = amt(7, 1);
  const egLp = amt(7, 2, 2.5);
  b.wire(part, 'pitch', gl, 'in');
  for (const [o, s, w] of [[o1, s1, w1], [o2, s2, w2]]) {
    for (const src of [gl, s, egPitch, mgPitch]) b.wire(src, 'out', o, 'pitch');
    b.wire(w, 'out', o, 'p1');
  }
  b.wire(w2, 'g3', o2, 'p2');
  b.wire(o1, 'out', v1, 'a');
  b.wire(nz, 'out', v1, 'b');
  b.wire(w1, 'g4', v1, 'pos');
  b.wire(o1, 'out', ring, 'in');
  b.wire(o2, 'out', ring, 'cv');
  b.wire(o2, 'out', v2, 'a');
  b.wire(ring, 'out', v2, 'b');
  b.wire(w2, 'g4', v2, 'pos');
  b.wire(v1, 'out', mix, 'in1');
  b.wire(v2, 'out', mix, 'in2');
  b.wire(mix, 'out', hpf, 'in');
  b.wire(hpf, 'hp6', lpf, 'in'); // the MS-20's high pass is 6 dB per octave, resonant (Stinchcombe's MS-20 filter study)
  b.wire(lpf, 'lp12', vca, 'in');
  // the keyboard's gate or TRIGGER IN (the assembly input) triggers both EGs
  const trig = b.add('logic', 0, 4, { thresh: 0.5 });
  b.wire(part, 'gate', trig, 'a');
  b.wire(trig, 'or', delay, 'trig');
  b.wire(trig, 'or', eg1Gate, 'a');
  b.wire(delay, 'out', eg1Gate, 'b');
  b.wire(eg1Gate, 'sub', eg1, 'gate');
  b.wire(trig, 'or', hold, 'trig');
  b.wire(trig, 'or', eg2, 'gate');
  b.wire(hold, 'out', eg2, 'gate');
  b.wire(eg2, 'env', vca, 'cv');
  b.wire(eg1, 'env', egPitch, 'in');
  b.wire(mg, 'out', mgPitch, 'in');
  for (const [a, src, f] of [[mgHp, mg, hpf], [egHp, eg2, hpf], [mgLp, mg, lpf], [egLp, eg2, lpf]]) {
    b.wire(src, src === mg ? 'out' : 'env', a, 'in');
    b.wire(a, 'out', f, 'cv');
  }
  // the patch panel
  const sh = b.add('sh', 8, 3, { mode: 0 });
  const pink = b.add('noise', 0, 5, { level: 1, color: 0.6 });
  const mvca = b.add('vca', 1, 5, { gain: 1 });
  const eg1Rev = amt(2, 5, -1);
  const eg2Rev = amt(3, 5, -1);
  const wheel = amt(4, 5, 1);
  const sw = amt(5, 5, 1);
  const initGain = b.add('const', 6, 5, { value: 0 });
  const esp = b.add('esp', 7, 5, { level: 1, lowcut: 40, highcut: 2000, cvadj: 0, thresh: 0.1 });
  b.wire(nz, 'out', sh, 'in');
  b.wire(mg, 'pulse', sh, 'clock');
  b.wire(eg1, 'env', mvca, 'cv');
  b.wire(eg1, 'env', eg1Rev, 'in');
  b.wire(eg2, 'env', eg2Rev, 'in');
  b.wire(initGain, 'out', vca, 'cv');
  // The ESP on the FM-1 (no audio input there): SIGNAL IN picks what it hears (OFF, VCO 1 as its WAVEFORM switch makes
  // it, the white noise, the MG's triangle), summed with the browser's `esp signal in`. ESP ROUTE patches one of its
  // outputs as the manual does: F-V CV into VCO 2 CV IN (not VCO 1+2: VCO 1 would then follow itself), ENV into INITIAL
  // GAIN, TRIG into TRIGGER IN. Gates of the route's Selector open a VCA (or a Logic and) per route; OFF and OFF play as
  // before (the routes add 0).
  const espIn = b.add('select', 7, 4, { count: 4, pos: 1 });
  b.wire(v1, 'out', espIn, 'in2');
  b.wire(nz, 'out', espIn, 'in3');
  b.wire(mg, 'out', espIn, 'in4');
  b.wire(espIn, 'out', esp, 'in');
  const espRoute = b.add('select', 8, 4, { count: 4, pos: 1 });
  const fvTo = b.add('vca', 8, 5, { gain: 1 });
  const envTo = b.add('vca', 8, 6, { gain: 1 });
  b.wire(esp, 'pitch', fvTo, 'in');
  b.wire(espRoute, 'g2', fvTo, 'cv');
  b.wire(fvTo, 'out', o2, 'pitch');
  b.wire(esp, 'env', envTo, 'in');
  b.wire(espRoute, 'g3', envTo, 'cv');
  b.wire(envTo, 'out', vca, 'cv');
  b.wire(esp, 'trig', trigTo, 'a');
  b.wire(espRoute, 'g4', trigTo, 'b');
  b.wire(trigTo, 'and', trig, 'b');
  for (const [m, port] of [[mg, 'pulse'], [sh, 'out'], [pink, 'out'], [mvca, 'out'], [eg1Rev, 'out'], [eg2Rev, 'out'], [wheel, 'out'], [sw, 'out'], [esp, 'amp']] as const) b.wire(m, port, mix, 'in3');
  b.input('keys', part, 'keys');
  b.input('mvca in', mvca, 'in');
  b.input('wheel', wheel, 'in');
  b.input('switch', sw, 'in');
  b.input('esp signal in', esp, 'in');
  b.input('vco 1+2 cv in', o1, 'pitch', [o2, 'pitch']);
  b.input('trigger in', trig, 'b');
  b.input('initial gain', vca, 'cv');
  b.output('out', vca, 'out');
  b.output('s&h out', sh, 'out');
  b.output('white noise', nz, 'out');
  b.output('pink noise', pink, 'out');
  b.output('mvca out', mvca, 'out');
  b.output('eg1 normal', eg1, 'env');
  b.output('eg1 reverse', eg1Rev, 'out');
  b.output('eg2 normal', eg2, 'env');
  b.output('eg2 reverse', eg2Rev, 'out');
  b.output('mg triangle', mg, 'out');
  b.output('mg rectangle', mg, 'pulse');
  b.output('wheel out', wheel, 'out');
  b.output('switch out', sw, 'out');
  b.output('kbd cv', part, 'pitch');
  b.output('kbd trig', part, 'gate');
  b.output('esp amp out', esp, 'amp');
  b.output('esp bpf out', esp, 'bp');
  b.output('f-v cv out', esp, 'pitch');
  b.output('env out', esp, 'env');
  b.output('trig out', esp, 'trig');
  b.param('portamento', gl, 'time', { head: 'vco' });
  b.param('master tune', egPitch, 'offset');
  b.param('vco 1 scale', s1, 'pos');
  b.param('vco 1 wave', w1, 'pos');
  b.param('vco 1 pw', o1, 'pw');
  b.param('vco 2 scale', s2, 'pos', { group: true });
  b.param('vco 2 wave', w2, 'pos');
  b.param('vco 2 pitch', o2, 'coarse');
  b.param('vco 2 fine', o2, 'fine');
  b.param('mg/t.ext', mgPitch, 'gain', { head: 'freq mod' });
  b.param('eg1/ext', egPitch, 'gain');
  b.param('vco 1 level', mix, 'l1', { head: 'vco mixer' });
  b.param('vco 2 level', mix, 'l2');
  b.param('cutoff', hpf, 'cutoff', { col: true, head: 'highpass' });
  b.param('peak', hpf, 'res');
  b.param('mg/t.ext', mgHp, 'gain');
  b.param('eg2/ext', egHp, 'gain');
  b.param('cutoff', lpf, 'cutoff', { head: 'lowpass' });
  b.param('peak', lpf, 'res');
  b.param('mg/t.ext', mgLp, 'gain');
  b.param('eg2/ext', egLp, 'gain');
  b.param('eg 1', eg1, 'view', { col: true, head: 'eg 1' });
  b.param('delay', delay, 'time');
  b.param('attack', eg1, 'a');
  b.param('release', eg1, 'r');
  b.param('eg 2', eg2, 'view', { head: 'eg 2' });
  b.param('hold', hold, 'time');
  b.param('attack', eg2, 'a');
  b.param('decay', eg2, 'd');
  b.param('sustain', eg2, 's');
  b.param('release', eg2, 'r');
  b.param('frequency', mg, 'rate', { head: 'mg' });
  b.param('waveform', mgShape, 'value');
  b.param('initial gain', initGain, 'value', { head: 'patch panel' });
  b.param('signal in', espIn, 'pos', { head: 'esp' });
  b.param('signal level', esp, 'level');
  b.param('low cut', esp, 'lowcut');
  b.param('high cut', esp, 'highcut');
  b.param('cv adjust', esp, 'cvadj');
  b.param('threshold', esp, 'thresh');
  b.param('esp route', espRoute, 'pos');
  b.param('volume', vca, 'gain', { head: 'output' }); // the MS-20's VOLUME, the level row (#448): set by gen-presets for loudness
});
namePositions('Sallen 20', {
  'vco 1 scale': ["32'", "16'", "8'", "4'"], 'vco 2 scale': ["16'", "8'", "4'", "2'"],
  'vco 1 wave': ['TRIANGLE', 'SAW', 'PULSE', 'NOISE'], 'vco 2 wave': ['SAW', 'SQUARE', 'NARROW', 'RING'],
  'signal in': ['OFF', 'VCO 1', 'NOISE', 'MG'], 'esp route': ['OFF', 'F-V>VCO 2', 'ENV>GAIN', 'TRIG>EGS'],
});

// Expander S, an eight-voice polysynth of state-variable expander modules (after Oberheim's SEM and its Four and Eight
// Voice): the keys go into the Voice allocator, which plays eight voice cards. A card: two oscillators (saw or pulse) into the
// 12 dB state-variable filter whose `mode` sweeps low pass, notch (halfway: low pass plus high pass) and high pass,
// envelope 1 into the cutoff (through a parameter input, so per block: the filter stays cheap), envelope 2 on the level, and the card's own place in the stereo field (`width`: each
// voice panned by its index, as the Four Voice's pan pots). Once: an LFO into the oscillators' fine tune (`vibrato`).
// The SEM's controls its FM-1 version had cut (#658), as the SEM's reference manual names them (Expander S XL has them per
// SEM): each VCO's MODULATION as two rows, `fm` (its frequency) and `pwm` (its pulse width), from its source switch `src`
// (ENV: VCO 1 the amp envelope, VCO 2 the filter envelope, as on the SEM; or the LFO); VCO 2's `sync` to VCO 1; the
// filter's `bp` switch (the band-pass output in place of the low pass .. high pass mode) and the VCF MODULATION source
// `vcf src` (the filter envelope or the LFO, by `env 1 amt`); `vca on` (the VCA held open: a drone). The Four Voice's
// keyboard: `portamento` (its time; 0.001 off), `octave` (-2 .. +2) and master `tune` (semitones), and the Voicing's
// `assign` mode (rotate = CONT, lowest, reuse = REASSIGN, reset = R/C). The SEM's ADS envelopes: each ADSR at `ads`, its
// decay also its release, and no release row (D-745). Not here: the keyboard split (two Voicings, each half its own voices).
asm('Expander S', 'Voices', (b) => {
  const lfo = b.add('lfo', 0, 0, { wave: 1, rate: 5, depth: 1 });
  const vib = b.add('scale', 0, 1, { gain: 0, offset: 0 });
  const part = b.add('alloc', 0, 2, { voices: 8 });
  const o1 = b.add('osc', 1, 0, { wave: 2, level: 0.5, analog: 1 }, { p1: 'fine' });
  const o2 = b.add('osc', 1, 1, { wave: 3, level: 0.4, pw: 0.4, fine: 5, analog: 1 }, { p1: 'fine' });
  const flt = b.add('filter', 2, 0, { cutoff: 1100, res: 0.35, drive: 1 }, { p1: 'cutoff' }); // drive: the SEM's state-variable filter saturates gently (#670)
  const amt = b.add('scale', 2, 2, { gain: 0.25, offset: 0 });
  const mode = b.add('xfade', 3, 0, { mix: 0 });
  const env1 = b.add('adsr', 2, 1, { a: 0.01, d: 0.6, s: 0.4, r: 0.6, ads: 1 });
  const env2 = b.add('adsr', 3, 1, { a: 0.01, d: 0.6, s: 0.8, r: 0.6, ads: 1 });
  const vca = b.add('vca', 4, 0, { gain: 0.6 });
  const width = b.add('scale', 4, 1, { gain: 0.4, offset: 0 });
  const pan = b.add('pan', 5, 0, { pan: 0 });
  const scope = b.add('scope', 6, 0, { time: 16 });
  // (1.11, #658) the SEM's modulation, sync, band pass, drone; the keyboard's portamento, octave, tune
  const offOn = (col: number, row: number, pos: number, p: Record<string, number> = {}): number => b.add('select', col, row, { count: 2, pos, ...p });
  const src1 = offOn(7, 0, 1), src2 = offOn(7, 1, 1);         // ENV, LFO
  const fm1 = b.add('scale', 8, 0, { gain: 0, offset: 0 }), pwm1 = b.add('scale', 9, 0, { gain: 0, offset: 0 });
  const fm2 = b.add('scale', 8, 1, { gain: 0, offset: 0 }), pwm2 = b.add('scale', 9, 1, { gain: 0, offset: 0 });
  const sync = offOn(7, 2, 1);                                  // OFF, ON
  const bp = offOn(8, 2, 1);                                    // OFF, ON: the mode, or the band pass
  const vcfSrc = offOn(9, 2, 1);                                // ENV, LFO
  const vcaOn = offOn(7, 3, 1, { v2: 1 });                      // OFF: the amp envelope; ON: held open
  const porta = b.add('glide', 8, 3, { time: 0.001 });
  const octave = b.add('select', 9, 3, { count: 5, pos: 3, v1: -2, v2: -1, v3: 0, v4: 1, v5: 2 });
  const tune = b.add('const', 10, 3, { value: 0 });             // master tune, semitones
  const tuneOct = b.add('scale', 10, 2, { gain: 1 / 12, offset: 0 }, { p1: 'offset', att: [1 / 8, 1] }); // (+ octave on p1: offset's range is 8)
  b.module(o1).map!.p2 = ['pw'];
  b.module(o2).map!.p2 = ['pw'];
  b.nest('voice', 1, 3, [o1, o2, flt, amt, mode, env1, env2, vca, width, pan, src1, src2, fm1, pwm1, fm2, pwm2, sync, bp, vcfSrc, vcaOn, porta], {
    flaws: [{ detune: 3, drift: 25, bright: 1, env: 3, level: 100 }, { detune: -4, drift: 30, bright: -1, env: -4, level: 96 }, { detune: 2, drift: 20, bright: 0, env: 5, level: 100 }, { detune: -2, drift: 25, bright: 2, env: -3, level: 97 }],
  });
  b.wire(part, 'pitch', porta, 'in');
  b.wire(tune, 'out', tuneOct, 'in');
  b.wire(octave, 'out', tuneOct, 'p1');
  b.wire(tuneOct, 'out', porta, 'in');
  b.wire(porta, 'out', o1, 'pitch');
  b.wire(porta, 'out', o2, 'pitch');
  b.wire(part, 'gate', env1, 'gate');
  b.wire(part, 'gate', env2, 'gate');
  b.wire(part, 'index', width, 'in');
  b.wire(o1, 'out', flt, 'in');
  b.wire(o2, 'out', flt, 'in');
  b.wire(env1, 'env', vcfSrc, 'in1');
  b.wire(lfo, 'out', vcfSrc, 'in2');
  b.wire(vcfSrc, 'out', amt, 'in');
  b.wire(amt, 'out', flt, 'p1');
  b.wire(flt, 'lp12', mode, 'a');
  b.wire(flt, 'hp', mode, 'b');
  b.wire(mode, 'out', bp, 'in1');
  b.wire(flt, 'bp', bp, 'in2');
  b.wire(bp, 'out', vca, 'in');
  b.wire(env2, 'env', vcaOn, 'in1');
  b.wire(vcaOn, 'out', vca, 'cv');
  // each VCO's modulation: its source into its frequency (octaves) and its pulse width; VCO 2 synced to VCO 1
  b.wire(env2, 'env', src1, 'in1');
  b.wire(env1, 'env', src2, 'in1');
  b.wire(lfo, 'out', src1, 'in2');
  b.wire(lfo, 'out', src2, 'in2');
  for (const [s, f, w, o] of [[src1, fm1, pwm1, o1], [src2, fm2, pwm2, o2]] as const) {
    b.wire(s, 'out', f, 'in');
    b.wire(s, 'out', w, 'in');
    b.wire(f, 'out', o, 'pitch');
    b.wire(w, 'out', o, 'p2');
  }
  b.wire(o1, 'out', sync, 'in2');
  b.wire(sync, 'out', o2, 'sync');
  b.wire(vca, 'out', pan, 'in');
  b.wire(width, 'out', pan, 'pos');
  b.wire(lfo, 'out', vib, 'in');
  b.wire(vib, 'out', o1, 'p1');
  b.wire(vib, 'out', o2, 'p1');
  b.wire(vca, 'out', scope, 'a');
  b.input('keys', part, 'keys');
  b.nestInput('pitch', porta, 'in');
  b.nestInput('lfo', src1, 'in2', [src2, 'in2'], [vcfSrc, 'in2']);
  b.nestInput('gate', env1, 'gate', [env2, 'gate']);
  b.nestInput('index', width, 'in');
  b.nestInput('vibrato', o1, 'p1', [o2, 'p1']);
  b.output('l', pan, 'l');
  b.output('r', pan, 'r');
  b.nestOutput('out', vca, 'out');
  b.param('voices', part, 'voices', { head: 'voice' });
  b.param('unison', part, 'unison');
  b.param('assign', part, 'assign');
  b.param('width', width, 'gain');
  b.param('portamento', porta, 'time');
  b.param('octave', octave, 'pos');
  b.param('tune', tune, 'value');
  b.param('vco 1 wave', o1, 'wave', { head: 'oscillators' });
  b.param('vco 1 pw', o1, 'pw');
  b.param('vco 1 fm', fm1, 'gain');
  b.param('vco 1 pwm', pwm1, 'gain');
  b.param('vco 1 src', src1, 'pos');
  b.param('vco 2 wave', o2, 'wave', { group: true });
  b.param('vco 2 pw', o2, 'pw');
  b.param('vco 2 freq', o2, 'coarse');
  b.param('vco 2 fine', o2, 'fine');
  b.param('vco 2 fm', fm2, 'gain');
  b.param('vco 2 pwm', pwm2, 'gain');
  b.param('vco 2 src', src2, 'pos');
  b.param('sync', sync, 'pos');
  b.param('vco 1', o1, 'level', { group: true });
  b.param('vco 2', o2, 'level');
  b.param('cutoff', flt, 'cutoff', { col: true, head: 'filter' });
  b.param('resonance', flt, 'res');
  b.param('mode', mode, 'mix');
  b.param('bp', bp, 'pos');
  b.param('env 1 amt', amt, 'gain');
  b.param('vcf src', vcfSrc, 'pos');
  b.param('env 1', env1, 'view', { head: 'envelopes' });
  for (const q of ['a', 'd', 's']) b.param(q, env1, q);
  b.param('env 2', env2, 'view', { col: true });
  for (const q of ['a', 'd', 's']) b.param(q, env2, q);
  b.param('lfo rate', lfo, 'rate', { head: 'lfo' });
  b.param('vibrato', vib, 'gain');
  b.param('vca on', vcaOn, 'pos', { head: 'output' });
  b.param('level', vca, 'gain'); // the level row (#448): each voice's VCA, set by gen-presets for loudness
  b.param('out', scope, 'view');
});

namePositions('Expander S', {
  'vco 1 src': ['ENV', 'LFO'], 'vco 2 src': ['ENV', 'LFO'], 'vcf src': ['ENV', 'LFO'], sync: ['OFF', 'ON'], bp: ['OFF', 'ON'], 'vca on': ['OFF', 'ON'],
  octave: ['-2 OCT', '-1 OCT', '0', '+1 OCT', '+2 OCT'],
});

// Algo Four, a four-operator FM polysynth after the Yamaha DX100 (its Owner's Manual: chapter IV "The Voice Parameters"):
// the keys go into the Voice allocator, which plays six voice cards of the DX100's eight voices (#658, D-1200). A card: four
// operators (an oscillator, an envelope and a VCA each) and the DX100's eight algorithms, as Algo Four XL builds them: the
// `algorithm` row is a Selector whose value table puts its position on its out, which moves each voice's four route
// Selectors to the same position, one in front of the phase input of each of operators 1, 2 and 3 and one for what is
// heard. Input k of each takes what algorithm k sends there, cables summed (the table at ALGO_PATHS). An operator's pitch
// is the note plus its `ratio`, a Ratio module (the DX100's 64 frequency ratios and its seven DETUNE positions, -3..+3),
// once for all voices since it is the same for each. `level` is its OUT LEVEL (for a modulator: how far it moves the
// phase of the operators it feeds), each modulated operator's `index` how far its phase follows its modulators, and
// `feedback` operator 4's own feedback (above 0 it runs oversampled like a modulated operator: the CPU estimate rises
// with it). The modulators' envelopes are ADSRs (half the cost of the carriers' level / rate envelopes). An operator runs
// its oversampled phase-modulation path only while its index is above 0: operator 2's `index` row is set in the presets
// that use algorithms 1, 2, 3 and 6, the ones that modulate operator 2 (at 0 those algorithms leave operator 2 plain).
// `volume` (the DX100's VOLUME slider) is the level of all voices summed. POLY / MONO is one switch, `poly/mono` (#681): a
// Selector whose MONO gate turns the Voicing's unison on by a cable, with a unison stack of one voice: MONO plays one
// voice, the last key held.
/** the DX100's algorithms as paths: from operator, into operator (0: heard), the algorithms (1..8) that have it.
 * Operator 1 is heard in every algorithm. The same table as Algo Four XL's (scripts/xl/algo-four.ts PATHS). */
const ALGO_PATHS: [number, number, number[]][] = [
  [2, 1, [1, 2, 3, 4, 5]],
  [3, 1, [4]],
  [4, 1, [3, 6]],
  [3, 2, [1, 2, 3]],
  [4, 2, [2, 6]],
  [4, 3, [1, 4, 5, 6, 7]],
  [2, 0, [6, 7, 8]],
  [3, 0, [5, 6, 7, 8]],
  [4, 0, [8]],
];
/** Algo Four's `velocity` row at Init (#1397): how far the carriers' level follows the key's velocity, 0..1 */
const ALGO_VELOCITY = 0.5;

asm('Algo Four', 'Voices', (b) => {
  const part = b.add('alloc', 0, 2, { voices: 8, stack: 1 });
  const op: number[] = [];
  const env: number[] = [];
  const vca: number[] = [];
  const ratio: number[] = [];
  // operator: oscillator, envelope, VCA gain, the Ratio's position (RATIOS: 4 = 1.00, 8 = 2.00, 42 = 14.00)
  const setup: [Record<string, number>, Record<string, number>, number, number][] = [
    [{ wave: 0, level: 1, pm: 2.2 }, { l1: 1, r1: 0.002, l2: 0.6, r2: 1.2, l3: 0.35, r3: 1, l4: 0, r4: 0.5 }, 0.5, 4],
    [{ wave: 0, level: 1 }, { l1: 1, r1: 0.002, l2: 0.4, r2: 0.6, l3: 0.2, r3: 2, l4: 0, r4: 0.4 }, 0.8, 8],
    [{ wave: 0, level: 1, pm: 1.5 }, { l1: 1, r1: 0.002, l2: 0.5, r2: 0.25, l3: 0, r3: 0.6, l4: 0, r4: 0.3 }, 0.35, 4],
    [{ wave: 0, level: 1 }, { l1: 1, r1: 0.001, l2: 0.2, r2: 0.12, l3: 0, r3: 0.3, l4: 0, r4: 0.2 }, 0.6, 42],
  ];
  setup.forEach(([o, e, g, r], i) => {
    op.push(b.add('osc', 1 + i, 0, o));
    env.push(i % 2 === 0 ? b.add('env', 1 + i, 1, e) : b.add('adsr', 1 + i, 1, { a: e.r1, d: e.r2, s: e.l3, r: e.r4 }));
    vca.push(b.add('vca', 1 + i, 2, { gain: g }));
    ratio.push(b.add('ratio', 1 + i, -1, { ratio: r, detune: 3 }));
  });
  // the algorithm (1..8): its value table puts the position on its out as 0..1, which moves each voice's route Selectors
  // (their own position 1) to the same position
  const algo = b.add('select', 0, -1, { count: 8, pos: 5, ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map((k) => [`v${k}`, (k - 1) / 7])) });
  // in front of the phase input of operators 1, 2 and 3: input k what algorithm k sends there (cables summed); and for
  // operators 2, 3 and 4 a heard switch, input k the operator when algorithm k hears it (operator 1 is always heard)
  const into = [0, 1, 2].map((i) => b.add('select', 1 + i, 3, { count: 8, pos: 1 }));
  const heard = [1, 2, 3].map((i) => b.add('select', 1 + i, 4, { count: 8, pos: 1 }));
  const volume = b.add('mixer', 6, 1, { l1: 0.7, l2: 0, l3: 0, l4: 0 });
  const scope = b.add('scope', 7, 0, { time: 16 });
  const polyMono = b.add('select', 0, 3, { count: 2, pos: 1 }); // POLY, MONO
  // key velocity on the carriers (#1397): what a voice hears passes a VCA at 1 + velocity x (vel - 1) (the Offset's -1
  // summed with the key's velocity into an Attenuverter), so the modulators keep their depth and only the carriers' level
  // follows the key; at 0 every key plays at full level, at 1 the level is the key's velocity
  const velOne = b.add('const', 5, 3, { value: -1 });
  const velAmt = b.add('scale', 5, 2, { gain: ALGO_VELOCITY, offset: 1 });
  const velVca = b.add('vca', 5, 1, { gain: 1 });
  b.wire(polyMono, 'g2', part, 'unison');
  b.nest('voice', 1, 3, [...op, ...env, ...vca, ...into, ...heard, velAmt, velVca], { flaws: Array.from({ length: 8 }, () => ({ detune: 0, drift: 0, bright: 0, env: 0, level: 100 })) });
  for (let i = 0; i < 4; i++) {
    b.wire(part, 'pitch', op[i], 'pitch');
    b.wire(ratio[i], 'pitch', op[i], 'pitch');
    b.wire(part, 'gate', env[i], 'gate');
    b.wire(op[i], 'out', vca[i], 'in');
    b.wire(env[i], 'env', vca[i], 'cv');
  }
  for (const s of [...into, ...heard]) b.wire(algo, 'out', s, 'pos');
  for (let k = 1; k <= 8; k++)
    for (const [from, to, algos] of ALGO_PATHS) if (algos.includes(k)) b.wire(vca[from - 1], 'out', to ? into[to - 1] : heard[from - 2], `in${k}`);
  for (let i = 0; i < 3; i++) b.wire(into[i], 'out', op[i], 'pm');
  // what is heard, through the velocity VCA, summed over the voices into the volume
  b.wire(vca[0], 'out', velVca, 'in');
  for (const h of heard) b.wire(h, 'out', velVca, 'in');
  b.wire(part, 'vel', velAmt, 'in');
  b.wire(velOne, 'out', velAmt, 'in');
  b.wire(velAmt, 'out', velVca, 'cv');
  b.wire(velVca, 'out', volume, 'in1');
  b.wire(volume, 'out', scope, 'a');
  b.input('keys', part, 'keys');
  b.nestInput('pitch', op[0], 'pitch', [op[1], 'pitch'], [op[2], 'pitch'], [op[3], 'pitch']);
  b.nestInput('gate', env[0], 'gate', [env[1], 'gate'], [env[2], 'gate'], [env[3], 'gate']);
  for (let i = 0; i < 4; i++) b.nestInput(`ratio ${i + 1}`, op[i], 'pitch');
  b.nestInput('algorithm', into[0], 'pos', [into[1], 'pos'], [into[2], 'pos'], ...heard.map((h): [number, string] => [h, 'pos']));
  b.nestInput('vel', velAmt, 'in');
  b.nestOutput('op 1', vca[0], 'out');
  heard.forEach((h, i) => b.nestOutput(`op ${i + 2}`, h, 'out'));
  b.nestOutput('out', velVca, 'out');   // (what the voice plays, after its velocity VCA)
  b.output('out', volume, 'out');
  b.param('voices', part, 'voices', { head: 'voice' });
  b.param('poly/mono', polyMono, 'pos');
  b.param('algorithm', algo, 'pos');
  b.param('feedback', op[3], 'fb');
  b.param('volume', volume, 'l1');
  b.param('velocity', velAmt, 'gain'); // the DX100's KEY VELOCITY sensitivity, for the carriers only (#1397)
  for (let i = 0; i < 4; i++) {
    const n = i + 1;
    b.param(`ratio ${n}`, ratio[i], 'ratio', { col: true, head: `operator ${n}` });
    b.param(`detune ${n}`, ratio[i], 'detune');
    b.param(`level ${n}`, vca[i], 'gain');
    if (i < 3) b.param(`index ${n}`, op[i], 'pm');
    b.param(`env ${n}`, env[i], 'view');
    for (const q of i % 2 === 0 ? ['r1', 'l2', 'r2', 'l3', 'r4'] : ['a', 'd', 's', 'r']) b.param(`${q} ${n}`, env[i], q, { inner: `op${n} ${q}` });
  }
  b.param('out', scope, 'view');
});
namePositions('Algo Four', { 'poly/mono': ['POLY', 'MONO'] });

// Canvas, after Buchla's Music Easel (the 208 Stored Program Sound Source and the 218 keyboard), one voice, its card the
// Easel's panel section by section (Allen Strange, "Programming and Metaprogramming in the Electro-Organism: An Operating
// Directive for the Music Easel", Buchla, 2nd edition 2013 for the 208e / 218e, "identical to the original 1973 version" but
// for minor changes). It was Canvas XL's design until it fitted the FM-1 (D-348; the owner, 2026-11-07: "Canvas XL replaces
// Canvas in its factory slot → Yes"), so there is no XL beside it.
// Every connection outside the patch field is the panel's own: the keyboard (through the portamento) into both oscillators
// by their keyboard switches; the trigger select switches choosing keyboard, pulser or sequencer triggers; the modulation
// switch; gate 2's source; the output mix.
// - The patch field: each control input takes one banana cord from one of the control outputs, through its processing
//   control. Each input is a Selector (`... in`): main, pressure, sequencer, envelope, pulser (its ramp), random, mod cv
//   (the modulation oscillator), or PATCH (a cord into the assembly input). The inputs: pitch (with the polarity switch),
//   frequency (the modulation oscillator's, by `freq proc`), index, timbre, level 1, level 2, period (`period proc`: a
//   voltage shortens the period, as the manual says), portamento (`porta proc`: a voltage shortens the glide) and the
//   inverter's input (the inverter: 1 minus its input, the manual's 10 V minus it). PATCH with no cord is unpatched. It
//   starts patched as the Easel's classic patch: the sequencer into the pitch, the envelope into the index and both gate
//   levels, the random voltage into the timbre.
// - All control outputs are assembly ports, including four independently sampled random voltages, the inverter and the
//   preset voltage. Patch any output into any field input, then select PATCH on that input's row.
// - Keyboard: `portamento` (a linear slew). The 218's arpeggiator is the patch's Arpeggiator (its own page, ARP). The
//   preset voltage source (`plate`: which of the four touch plates is held, the plates being hardware; `preset 1..4` its
//   pots, 0..1) is added to MAIN by `add to main` (1 octaves: the FM-1's octave buttons, 2 preset, 3 none); pressure
//   (Main's aftertouch) is a patch-field source.
// - Pulser: `trigger` (keyboard, self, sequencer), `mode` (triggered, off, once: the spring-loaded position that fires it
//   by hand is the FX button), `period`. Its trigger comes at the end of the period: an Env L/R rises over the period (one
//   shot) and a Logic reads its end. Self mode retriggers it from its own end (128 samples later: the engines run in
//   blocks). It starts once a key has woken the voice (the engines leave a voice no key has played idle), then keeps itself
//   running. Its ramp: the period's rise turned upside down, 0 between cycles.
// - Sequential voltage source: `trigger` (keyboard, pulser, off), `stages` (3, 4 or 5 stages), `voltage 1..5` (0..1),
//   `pulse 1..5` (the pulse sequence: a stage's trigger is sent unless its row is at -1). Two Sequencers on one clock: the
//   voltages, and the pulses (a step at -1 is a rest: no gate). `stages` sets both lengths through their pins.
// - Envelope generator: `trigger` (keyboard, pulser, sequencer), `mode` (sustained, transient, off), `attack`, `sustain`,
//   `decay`. An Env L/R: it rises over the attack (linear), holds for the sustain, then: sustained, it holds while the
//   trigger does; transient (one shot), it decays at once. Its decay is exponential (the Easel's is linear).
// - Random voltage: `trigger` (keyboard, pulser, sequencer): noise sampled by the trigger.
// - Modulation oscillator: `keyboard` (on, off), `range` (- high, + hi, low), `frequency` (a 0..1 dial over each range as
//   the panel marks it: + hi 55 to 1760 Hz, - high the same reversed (1760 Hz at 0), low 0.22 to 55 Hz, the Easel's starts
//   at 0.17; the Oscillator four octaves down, the low range a further four by its Selector value), `fine tune` (half an
//   octave, 0.5 in tune), `waveshape` (triangle, saw or square; the Oscillator's sine is not the Easel's), `modulation`
//   (bal. ext: needs the preamp, silent here; f.m. osc; a.m. osc), `index`. Frequency modulation is phase modulation;
//   amplitude modulation multiplies the complex oscillator by 1 + index x mod osc.
// - Complex oscillator: `keyboard`, `polarity` (-, +: the sign of the pitch processing), `pitch` (semitones), `fine tune`
//   (half an octave, as the mod osc's), `timbre wave` (the timbre switch: triangle, saw or square), `timbre mix` (the
//   timbre pot: sine to that wave), `timbre` (the timbre offset: the wave folder's drive). One phase for both waves: two
//   Oscillators on one pitch.
// - Dual lopass gate: per gate `mode` (lopass, combination, vca), `level` and its processing; gate 2's `source` (preamp:
//   needs audio input, silent here; mod osc; gate 1). Each gate: a slew (the vactrol: opening in 10 ms, closing in 350 ms,
//   #669) into a 12 dB low pass (a Ladder's) whose cutoff follows the level (20 Hz closed, 15 kHz open) and a VCA: lopass
//   leaves the VCA open, vca the filter.
// - Output: `chan a` (gate 1), `chan b` (gate 2, 180 degrees out of phase), `reverb` (our reverb, mono).
// - The switches are rows of named choices, as the panel names them (a Selector's positions, #358).
// Not here, and why:
// - Needing a module, or a new ability of one, in both engines: the preamp and envelope detector, the modulation switch's
//   bal. ext and gate 2's preamp source (audio input, #351 "Audio input", #274); the envelope generator's linear decay
//   (Env L/R falls exponentially, #689).
// - Rows that read as numbers where the panel has switches: the pulse sequence (`pulse 1..5`: -1 off, anything else on; a
//   Sequencer's step at -1 is a rest, and #358 names a Selector's positions only) and the two wave switches (`waveshape`,
//   `timbre wave`: the Oscillator's waves, whose sine the Easel's switches have not got).
// - Unsure: whether the 208's left and right outputs split the channels; here both carry the mix.
// - Hardware and storage: the touch plates themselves, the monitor and master volume, the trim pots, the program card
//   and the local / remote / both CONTROL switch (the editor keeps the patches).
/** Canvas's switches' position names, by module (set after the build: two rows share a label) */
const CANVAS_NAMES = new Map<number, string[]>();
asm('Canvas', 'Voices', (b) => {
  // ---- keyboard: MAIN = the keys through the portamento (a voltage on its pin shortens the glide: porta proc)
  const part = b.add('alloc', 0, 0, { voices: 1 });
  const porta = b.add('glide', 1, 0, { time: 0.001, curve: 1 }, { p1: 'time', att: [-1, 1] });
  b.wire(part, 'pitch', porta, 'in');
  // ---- pulser (a voltage on its pin shortens the period: period proc)
  const pTrig = b.add('select', 2, 0, { count: 3, pos: 2 });
  const pMode = b.add('select', 2, 1, { count: 3, pos: 1 });
  const pEnv = b.add('env', 3, 0, { l1: 1, r1: 0.33, l2: 0, r2: 0.001, l3: 0, r3: 0.001, l4: 0, r4: 0.001, shot: 1 }, { p1: 'r1', att: [-1, 1] });
  const pEnd = b.add('logic', 3, 1, { thresh: 0.05 });
  b.wire(part, 'gate', pTrig, 'in1');
  b.wire(pEnd, 'not', pTrig, 'in2');
  b.wire(pTrig, 'out', pMode, 'in1');
  b.wire(pMode, 'out', pEnv, 'gate');
  b.wire(pEnv, 'env', pEnd, 'a');
  b.wire(pEnv, 'env', pEnd, 'b');
  // ---- sequential voltage source
  const sTrig = b.add('select', 5, 0, { count: 3, pos: 3 });
  const stages = b.add('select', 5, 1, { count: 3, pos: 3, v1: 0.3, v2: 0.443, v3: 0.586 });
  const seq = b.add('seq', 6, 0, { s1: 0, s2: 0.2, s3: 0.4, s4: 0.6, s5: 0.8, len: 1 }, { p1: 'len' });
  const seqP = b.add('seq', 6, 1, { s1: 0, s2: 0, s3: 0, s4: 0, s5: 0, len: 1 }, { p1: 'len' });
  b.wire(part, 'gate', sTrig, 'in1');
  b.wire(pEnd, 'not', sTrig, 'in2');
  for (const s of [seq, seqP]) {
    b.wire(sTrig, 'out', s, 'clock');
    b.wire(stages, 'out', s, 'p1');
  }
  // ---- envelope generator (the mode's gate 2 sets the one-shot pin: transient); its decay falls linearly, as the
  // Easel's does (#689: `curve` lin)
  const eTrig = b.add('select', 7, 0, { count: 3, pos: 1 });
  const eMode = b.add('select', 7, 1, { count: 3, pos: 2 });
  const env = b.add('env', 8, 0, { l1: 1, r1: 0.003, l2: 1, r2: 0.02, l3: 1, r3: 0.001, l4: 0, r4: 0.6, shot: 0, curve: 1 }, { p1: 'shot' });
  b.wire(part, 'gate', eTrig, 'in1');
  b.wire(pEnd, 'not', eTrig, 'in2');
  b.wire(seqP, 'gate', eTrig, 'in3');
  b.wire(eTrig, 'out', eMode, 'in1');
  b.wire(eTrig, 'out', eMode, 'in2');
  b.wire(eMode, 'out', env, 'gate');
  b.wire(eMode, 'g2', env, 'p1');
  // ---- random voltage
  const rTrig = b.add('select', 9, 0, { count: 3, pos: 2 });
  const nz = b.add('noise', 9, 1, { level: 1 });
  const rnd = b.add('sh', 10, 0, { mode: 0 });
  b.wire(part, 'gate', rTrig, 'in1');
  b.wire(pEnd, 'not', rTrig, 'in2');
  b.wire(seqP, 'gate', rTrig, 'in3');
  b.wire(nz, 'out', rnd, 'in');
  b.wire(rTrig, 'out', rnd, 'clock');
  // ---- modulation oscillator (four octaves down: the range's dial adds to it), and the modulation switch (gate 3: a.m.,
  // which moves the a.m. selector to its index)
  const mKbd = b.add('select', 11, 0, { count: 2, pos: 1 });
  const mRange = b.add('select', 11, 1, { count: 3, pos: 2, v1: 4, v2: 4, v3: -4 });
  const mosc = b.add('osc', 12, 0, { wave: 1, level: 1, coarse: -48, fine: 0, analog: 1 });
  const idx = b.add('scale', 12, 1, { gain: 1, offset: 0 }, { p1: 'gain', att: [0.25, 1] });
  const modSel = b.add('select', 13, 0, { count: 3, pos: 2 });
  const amDepth = b.add('math', 13, 1, { ka: 1, kb: 1, off: 0 });
  b.wire(porta, 'out', mKbd, 'in1');
  b.wire(mKbd, 'out', mosc, 'pitch');
  b.wire(mRange, 'out', mosc, 'pitch');
  b.wire(mosc, 'out', idx, 'in');
  b.wire(idx, 'out', modSel, 'in2');
  b.wire(idx, 'out', amDepth, 'a');
  b.wire(modSel, 'g3', amDepth, 'b');
  // ---- complex oscillator: the sine and the timbre switch's wave on one pitch, the timbre pot between them, the folder
  const cKbd = b.add('select', 14, 0, { count: 2, pos: 1 });
  const pPol = b.add('select', 14, 1, { count: 2, pos: 2, v1: -1, v2: 1 });
  const pProc = b.add('vca', 14, 2, { gain: 0 });
  const posc = b.add('osc', 15, 0, { wave: 0, level: 1, pm: 1.2 });
  const tw = b.add('osc', 15, 1, { wave: 2, level: 1, pm: 1.2, analog: 1 });
  const tMix = b.add('xfade', 16, 0, { mix: 0 });
  const fold = b.add('shape', 16, 1, { drive: 2.2, mode: 2, level: 1, stages: 2, sym: 0.1 }, { p1: 'drive' });
  const tProc = b.add('scale', 16, 2, { gain: 0, offset: 0 });
  const iProc = b.add('scale', 12, 2, { gain: 0, offset: 0 });
  const am = b.add('vca', 17, 0, { gain: 1 });
  b.wire(porta, 'out', cKbd, 'in1');
  b.wire(pPol, 'out', pProc, 'cv');
  for (const o of [posc, tw]) {
    b.wire(cKbd, 'out', o, 'pitch');
    b.wire(pProc, 'out', o, 'pitch');
    b.wire(modSel, 'out', o, 'pm');
  }
  b.wire(posc, 'out', tMix, 'a');
  b.wire(tw, 'out', tMix, 'b');
  b.wire(tMix, 'out', fold, 'in');
  b.wire(tProc, 'out', fold, 'p1');
  b.wire(iProc, 'out', idx, 'p1');
  b.wire(fold, 'out', am, 'in');
  b.wire(amDepth, 'mul', am, 'cv');
  // ---- dual lopass gate: per gate the level (offset + processing of its patch-field input) through the vactrol slew into
  // a low pass (20 Hz x 2^(9.6 x level)) and a VCA; the mode switch opens one or the other (lopass: the VCA open; vca: the
  // filter)
  const gate = (col: number, ...inputs: [number, string][]) => {
    const lvl = b.add('scale', col, 2, { gain: 0.75, offset: 0 });
    const vac = b.add('glide', col, 3, { time: 0.01, curve: 0, fall: 0.35 });
    const cut = b.add('scale', col + 1, 3, { gain: 2.4, offset: 0 });
    const fSel = b.add('select', col + 1, 2, { count: 3, pos: 2, v3: 4 });
    const aSel = b.add('math', col + 2, 2, { ka: 1, kb: 1, off: 0 });
    const lpg = b.add('ladder', col + 2, 0, { cutoff: 20, res: 0.1, cvamt: 4 });
    const vca = b.add('vca', col + 3, 0, { gain: 1 });
    b.wire(lvl, 'out', vac, 'in');
    b.wire(vac, 'out', cut, 'in');
    b.wire(cut, 'out', fSel, 'in1');
    b.wire(cut, 'out', fSel, 'in2');
    b.wire(fSel, 'out', lpg, 'cv');
    b.wire(vac, 'out', aSel, 'a');
    b.wire(fSel, 'g1', aSel, 'b');
    b.wire(aSel, 'max', vca, 'cv');
    for (const [m, port] of inputs) b.wire(m, port, lpg, 'in');
    b.wire(lpg, 'lp12', vca, 'in');
    return { lvl, fSel, vca };
  };
  const g1 = gate(18, [fold, 'out'], [am, 'out']);
  const src2 = b.add('select', 22, 4, { count: 3, pos: 3 });
  b.wire(mosc, 'out', src2, 'in2');
  b.wire(g1.vca, 'out', src2, 'in3');
  const g2 = gate(22, [src2, 'out']);
  b.module(g2.lvl).params.offset = 0;
  // ---- output: chan A, chan B (inverted: the gates are 180 degrees apart), the reverb
  const mix = b.add('math', 26, 0, { ka: 0.9, kb: 0, off: 0 });
  const rev = b.add('reverb', 27, 0, { size: 0.5, damp: 0.4, mix: 0.15, pre: 0, mod: 0.3 });
  const scope = b.add('scope', 28, 0, { time: 16 });
  b.wire(g1.vca, 'out', mix, 'a');
  b.wire(g2.vca, 'out', mix, 'b');
  b.wire(mix, 'sub', rev, 'in');
  b.wire(rev, 'out', scope, 'a');
  b.input('keys', part, 'keys');
  b.output('out', rev, 'out');
  // ---- keyboard: the preset voltages added to MAIN; pressure (Main's aftertouch) as a source
  const preset = b.add('select', 0, 5, { count: 4, pos: 1, v1: 0, v2: 0.25, v3: 0.5, v4: 1 });
  const addMain = b.add('select', 1, 5, { count: 3, pos: 3 });
  b.wire(preset, 'out', addMain, 'in2');
  b.wire(addMain, 'out', porta, 'in');
  const pressure = b.add('scale', 2, 5, { gain: 1, offset: 0 });
  b.input('pressure', pressure, 'in');
  // ---- the pulser's once: the FX button; its ramp (the period's rise turned upside down, 0 between cycles)
  b.input('once', pMode, 'in3');
  const pRamp = b.add('math', 3, 5, { ka: -1, kb: 1, off: 1 });
  b.wire(pEnv, 'env', pRamp, 'a');
  b.wire(pEnd, 'or', pRamp, 'b');
  // ---- the modulation oscillator's frequency dial over each range: per range a Math (a = b = the dial), off + (ka + kb) x
  // dial, plus the Selector's value and the Oscillator's -4: - high 1760..55 Hz, + hi 55..1760 Hz, low 0.22..55 Hz
  const dial = b.add('macro', 4, 5, { value: 0.5667 });   // (+ hi, 7 semitones above the keys)
  ([[-4, 2.75, -1], [4, -2.25, 1], [4, -2.25, 4]] as const).forEach(([ka, off, kb], i) => {
    const m = b.add('math', 5 + i, 5, { ka, kb, off });
    b.wire(dial, 'out', m, 'a');
    b.wire(dial, 'out', m, 'b');
    b.wire(m, 'add', mRange, `in${i + 1}`);
  });
  // ---- fine tune, half an octave, on both oscillators
  const fine = (col: number, oscs: number[]): number => {
    const knob = b.add('macro', col, 7, { value: 0.5 });
    const span = b.add('scale', col, 8, { gain: 0.5, offset: -0.25 });
    b.wire(knob, 'out', span, 'in');
    for (const o of oscs) b.wire(span, 'out', o, 'pitch');
    return knob;
  };
  const mFine = fine(8, [mosc]);
  const cFine = fine(9, [posc, tw]);   // (the timbre wave on the same pitch)
  // ---- the patch field: the sources, the inverter, then one Selector per input
  const inv = b.add('scale', 10, 5, { gain: -1, offset: 1 });
  const sources: [number, string][] = [[porta, 'out'], [pressure, 'out'], [seq, 'out'], [env, 'env'], [pRamp, 'mul'], [rnd, 'out'], [mosc, 'out']];
  const randoms: [number, string][] = [];
  for (let i = 0; i < 3; i++) {
    const sample = b.add('random', 15 + i, 5);
    b.wire(rTrig, 'out', sample, 'clock');
    randoms.push([sample, 'held']);
  }
  ['main', 'pressure', 'sequencer', 'envelope', 'pulser', 'random 1', 'mod cv'].forEach((label, i) => b.output(label, ...sources[i]));
  randoms.forEach(([m, port], i) => b.output(`random ${i + 2}`, m, port));
  b.output('inverter', inv, 'out');
  b.output('preset', preset, 'out');
  const jack = (row: number, pos: number, to: [number, string][]): number => {
    const s = b.add('select', row, 6, { count: 8, pos });
    sources.forEach(([m, port], i) => b.wire(m, port, s, `in${i + 1}`));
    for (const [m, port] of to) b.wire(s, 'out', m, port);
    return s;
  };
  // (each input set as the Easel's classic patch: the sequencer into the pitch, the envelope into the index and both gate
  // levels, the random voltage into the timbre)
  const pitchIn = jack(0, 3, [[pProc, 'in']]);
  const fProc = b.add('scale', 11, 5, { gain: 0, offset: 0 });
  b.wire(fProc, 'out', mosc, 'pitch');
  const freqIn = jack(1, 7, [[fProc, 'in']]);
  const indexIn = jack(2, 4, [[iProc, 'in']]);
  const timbreIn = jack(3, 6, [[tProc, 'in']]);
  const level1In = jack(4, 4, [[g1.lvl, 'in']]);
  const level2In = jack(5, 4, [[g2.lvl, 'in']]);
  // period and portamento: a voltage shortens them (pins on the times: a full-swing source at processing 1 moves the time
  // over its whole range)
  const perProc = b.add('scale', 12, 5, { gain: 0, offset: 0 });
  b.wire(perProc, 'out', pEnv, 'p1');
  const periodIn = jack(6, 1, [[perProc, 'in']]);
  const portaProc = b.add('scale', 13, 5, { gain: 0, offset: 0 });
  b.wire(portaProc, 'out', porta, 'p1');
  const portaIn = jack(7, 2, [[portaProc, 'in']]);
  const invIn = b.add('select', 14, 5, { count: 8, pos: 4 });
  sources.forEach(([m, port], i) => b.wire(m, port, invIn, `in${i + 1}`));
  b.wire(invIn, 'out', inv, 'in');
  const field: [string, number][] = [['pitch in', pitchIn], ['freq in', freqIn], ['index in', indexIn], ['timbre in', timbreIn], ['level 1 in', level1In], ['level 2 in', level2In], ['period in', periodIn], ['porta in', portaIn], ['inverter in', invIn]];
  // (the eighth choice takes a real cord, so every output, all four randoms and the preset voltage too, reaches every input)
  for (const [label, s] of field) b.input(label, s, 'in8');
  // ---- the card: the Easel's panel, left to right as the 208 lays it out, the 218 keyboard, then the patch field
  b.param('trigger', sTrig, 'pos', { head: 'sequencer' });
  b.param('stages', stages, 'pos');
  for (const n of [1, 2, 3, 4, 5]) b.param(`voltage ${n}`, seq, `s${n}`);
  for (const n of [1, 2, 3, 4, 5]) b.param(`pulse ${n}`, seqP, `s${n}`);
  b.param('envelope', env, 'view', { col: true, head: 'envelope' });
  b.param('trigger', eTrig, 'pos');
  b.param('mode', eMode, 'pos');
  b.param('attack', env, 'r1');
  b.param('sustain', env, 'r2');
  b.param('decay', env, 'r4');
  b.param('trigger', pTrig, 'pos', { head: 'pulser' });
  b.param('mode', pMode, 'pos');
  b.param('period', pEnv, 'r1');
  b.param('period proc', perProc, 'gain');
  b.param('trigger', rTrig, 'pos', { head: 'random' });
  b.param('keyboard', mKbd, 'pos', { col: true, head: 'mod osc' });
  b.param('range', mRange, 'pos');
  b.param('frequency', dial, 'value');
  b.param('fine tune', mFine, 'value');
  b.param('waveshape', mosc, 'wave', { group: true });
  b.param('modulation', modSel, 'pos');
  b.param('freq proc', fProc, 'gain');
  b.param('index', idx, 'gain');
  b.param('index proc', iProc, 'gain');
  b.param('keyboard', cKbd, 'pos', { col: true, head: 'complex osc' });
  b.param('polarity', pPol, 'pos');
  b.param('pitch', posc, 'coarse');
  b.param('fine tune', cFine, 'value');
  b.param('pitch proc', pProc, 'gain', { group: true });
  b.param('timbre wave', tw, 'wave');
  b.param('timbre mix', tMix, 'mix');
  b.param('timbre', fold, 'drive');
  b.param('timbre proc', tProc, 'gain');
  b.param('mode 1', g1.fSel, 'pos', { col: true, head: 'lopass gate' });
  b.param('level 1', g1.lvl, 'offset');
  b.param('level 1 proc', g1.lvl, 'gain');
  b.param('source 2', src2, 'pos', { group: true });
  b.param('mode 2', g2.fSel, 'pos');
  b.param('level 2', g2.lvl, 'offset');
  b.param('level 2 proc', g2.lvl, 'gain');
  b.param('chan a', mix, 'ka', { head: 'output' });
  b.param('chan b', mix, 'kb');
  b.param('reverb', rev, 'mix');
  b.param('portamento', porta, 'time', { col: true, head: 'keyboard' });
  b.param('porta proc', portaProc, 'gain');
  b.param('add to main', addMain, 'pos');
  b.param('plate', preset, 'pos');
  for (const n of [1, 2, 3, 4]) b.param(`preset ${n}`, preset, `v${n}`);
  field.forEach(([label, s], i) => b.param(label, s, 'pos', i === 0 ? { col: true, head: 'patch field' } : {}));
  b.param('out', scope, 'view');
  // ---- the switches as the panel names their positions
  const SOURCES = ['main', 'pressure', 'sequencer', 'envelope', 'pulser', 'random 1', 'mod cv', 'patch'];
  ([
    [sTrig, ['keyboard', 'pulser', 'off']], [stages, ['3', '4', '5']], [eTrig, ['keyboard', 'pulser', 'sequencer']],
    [eMode, ['sustained', 'transient', 'off']], [pTrig, ['keyboard', 'self', 'sequencer']], [pMode, ['triggered', 'off', 'once']],
    [rTrig, ['keyboard', 'pulser', 'sequencer']], [mKbd, ['on', 'off']], [mRange, ['- high', '+ hi', 'low']],
    [modSel, ['bal. ext', 'f.m. osc', 'a.m. osc']], [cKbd, ['on', 'off']], [pPol, ['-', '+']], [g1.fSel, ['lopass', 'combination', 'vca']],
    [g2.fSel, ['lopass', 'combination', 'vca']], [src2, ['preamp', 'mod osc', 'gate 1']], [addMain, ['octaves', 'preset', 'none']],
    [preset, ['1', '2', '3', '4']], ...field.map(([, s]): [number, string[]] => [s, SOURCES]),
  ] as [number, string[]][]).forEach(([m, names]) => CANVAS_NAMES.set(m, names));
});
for (const r of defs.find((d) => d.name === 'Canvas')!.params) if (r.param === 'pos' && CANVAS_NAMES.has(r.module)) r.names = CANVAS_NAMES.get(r.module);

// Wanderer, the ARP Odyssey (Rev 3, the 24 dB filter) whole. It was Wanderer XL until the smaller patch records (#736)
// made it fit the FM-1; it took Wanderer's factory slot (D-348). Sources: ARP's ODYSSEY Owner's Manual (second edition,
// 1976: the panel chapters and the specifications) and Korg's ARP ODYSSEY reissue Owner's Manual (the panel, control by
// control; its DRIVE switch and VCF TYPE switch are the reissue's, not the original's).
// - Duophonic as the original: the lowest key held plays VCO 1, the highest VCO 2 (one key plays both; with no key held
//   both keep the last), one VCF, one HPF, one VCA, one ADSR and one AR. Two one-voice Voicings (priority low / high),
//   with legato on. The held gate minus the one-sample key-press pulse retriggers on every press, never on release.
// - Each VCO has its saw and its pulse at once (two Oscillators on one pitch): the audio mixer's switch picks one; the
//   pulse (with its width) feeds the ring modulator, the S/H mixer (VCO 2) and the sync; the S/H mixer's VCO 1 switch
//   picks VCO 1's saw or pulse on its own. Coarse (octaves, continuous as the original's slider) and fine (a Selector's
//   value) are in the pitch, so they move both oscillators. VCO 1's AUDIO KYBD ON / LF KYBD OFF: the keyboard, or 6
//   octaves down with the keys off (coarse then spans 0.26 to 65 Hz; the original 0.2 to 20 Hz).
// - FM: per VCO two depths, each after its source switch (VCO 1: LFO sine / LFO square, S/H / ADSR; VCO 2: LFO sine /
//   S/H mixer, S/H / ADSR). PWM: a source switch (LFO / ADSR) and a depth into the pulse width (once per block). SYNC: VCO
//   1's pulse into VCO 2's sync inputs.
// - The ring modulator is digital as the original's: the two pulses XORed, at a VCO's level. NOISE / RING MOD share one
//   slider and a switch. The noise generator's WHITE / PINK switch.
// - LFO: the sine; its square a comparator (0 / 1), which also clocks the S/H and the repeat.
// - Sample and hold: the S/H mixer (VCO 1 saw / square level, noise / VCO 2 square level), the trigger (LFO / keyboard),
//   OUTPUT LAG.
// - VCF: frequency, resonance and three modulation sliders, each after its switch (KYBD CV / S/H mixer, S/H / LFO sine,
//   ADSR / AR). HPF cutoff. VCA: AR / ADSR, its level and GAIN.
// - AR (attack, release) and ADSR, each triggered by the keyboard gate or the LFO repeat; KYBD REPEAT / AUTO REPEAT.
// - Portamento (linear, time per octave, both VCOs). The PPC's vibrato pad: Main's mod wheel brings in the LFO sine on
//   both VCOs. Its bend pads: Main's bend (+-2 semitones). The transpose: the FM-1's OCT buttons.
// Not here, and why:
// - The external audio input into the mixer: a module the engines do not have (issue #351, audio input).
// - Hardware: the pedal jack (VCO 2 FM and the VCF in place of the S/H mixer), the portamento footswitch, the CV, gate
//   and trigger jacks.
asm('Wanderer', 'Voices', (b) => {
  // ---- the keys: lowest -> VCO 1, highest -> VCO 2; portamento; the PPC's vibrato
  const lo = b.add('alloc', 0, 0, { voices: 1, priority: 1, legato: 2 });
  const hi = b.add('alloc', 0, 1, { voices: 1, priority: 2, legato: 2 });
  const gate = b.add('math', 0, 2); // held gate minus one-sample key press: retrigger only on presses
  const porta = b.add('macro', 0, 3, { value: 0 });
  const g1 = b.add('glide', 1, 0, { time: 0.001, curve: 1 }, { p1: 'time' });
  const g2 = b.add('glide', 1, 1, { time: 0.001, curve: 1 }, { p1: 'time' });
  const vib = b.add('vca', 1, 3, { gain: 0.05 });
  // ---- LFO (sine); a Logic on it: not = the square (0 / 1), and = the square while a key is held (KYBD REPEAT)
  const lfo = b.add('lfo', 0, 4, { wave: 0, rate: 6, depth: 1 });
  const sq = b.add('logic', 1, 4, { thresh: 0.05 });
  // ---- VCO 1
  const lf = b.add('select', 2, 0, { count: 2, pos: 1, v2: -6 });
  const fine1 = b.add('select', 2, 0.5, { count: 2, pos: 1, v1: 0 });
  const fa1 = b.add('select', 2, 1, { count: 2, pos: 1 });
  const fb1 = b.add('select', 2, 2, { count: 2, pos: 1 });
  const fm1 = b.add('math', 2, 3, { ka: 0, kb: 0, off: 0 });
  const pws1 = b.add('select', 2, 4, { count: 2, pos: 1 });
  const pwm1 = b.add('scale', 2, 5, { gain: 0, offset: 0 });
  const o1s = b.add('osc', 3, 0, { wave: 2, level: 1, analog: 1 });
  const o1p = b.add('osc', 3, 1, { wave: 3, level: 1, pw: 0.5, analog: 1 }, { p1: 'pw' });
  // ---- VCO 2
  const fine2 = b.add('select', 4, 0, { count: 2, pos: 1, v1: 0.0033 });
  const fa2 = b.add('select', 4, 1, { count: 2, pos: 1 });
  const fb2 = b.add('select', 4, 2, { count: 2, pos: 1 });
  const fm2 = b.add('math', 4, 3, { ka: 0, kb: 0, off: 1 });
  const pws2 = b.add('select', 4, 4, { count: 2, pos: 1 });
  const pwm2 = b.add('scale', 4, 5, { gain: 0, offset: 0 });
  const sync = b.add('select', 3, 2, { count: 2, pos: 1 });
  const o2s = b.add('osc', 5, 0, { wave: 2, level: 1, analog: 1 });
  const o2p = b.add('osc', 5, 1, { wave: 3, level: 1, pw: 0.35, analog: 1 }, { p1: 'pw' });
  // ---- noise (WHITE / PINK: a Selector's value into its color) and the sample and hold
  const nz = b.add('noise', 3, 3, { level: 1, color: 0 }, { p1: 'color' });
  const pink = b.add('select', 3, 3.5, { count: 2, pos: 1, v1: 0, v2: 1 });
  const sh1 = b.add('select', 3, 4, { count: 2, pos: 1 });
  const sh2 = b.add('select', 3, 5, { count: 2, pos: 1 });
  const shMix = b.add('math', 3, 6, { ka: 0, kb: 1, off: 0 });
  const shTrig = b.add('select', 4, 6, { count: 2, pos: 1 });
  const sh = b.add('sh', 5, 6, { mode: 0 });
  const lag = b.add('glide', 6, 6, { time: 0.001, curve: 0 });
  // ---- audio mixer
  const ring = b.add('logic', 6, 2);
  const ringLvl = b.add('scale', 6, 2.5, { gain: 2, offset: -1 });
  const w1 = b.add('select', 6, 0, { count: 2, pos: 1 });
  const w2 = b.add('select', 6, 1, { count: 2, pos: 2 });
  const nr = b.add('select', 6, 3, { count: 2, pos: 1 });
  const mix = b.add('mixer', 7, 0, { l1: 0.45, l2: 0.35, l3: 0, l4: 0 });
  // ---- VCF, HPF, VCA
  const m1 = b.add('select', 7, 2, { count: 2, pos: 1 });
  const m2 = b.add('select', 7, 3, { count: 2, pos: 1 });
  const m3 = b.add('select', 7, 4, { count: 2, pos: 1 });
  const fmix = b.add('mixer', 8, 2, { l1: 0.25, l2: 0, l3: 0.6, l4: 0 });
  const flt = b.add('ladder', 8, 0, { cutoff: 900, res: 0.4, cvamt: 4, track: 0, stsat: 1 }); // stsat: the ARP 4075 (#672)
  const hpf = b.add('filter', 9, 0, { cutoff: 40, res: 0 });
  const vcaSel = b.add('select', 9, 2, { count: 2, pos: 1 });
  const vcaAmt = b.add('scale', 9, 3, { gain: 1, offset: 0 });
  const vca = b.add('vca', 10, 0, { gain: 1 });
  // ---- envelopes and their triggers
  const adsr = b.add('adsr', 8, 4, { a: 0.005, d: 0.4, s: 0.4, r: 0.3 });
  const ar = b.add('adsr', 8, 5, { a: 0.004, d: 0.1, s: 1, r: 0.25 });
  const rep = b.add('select', 6, 4, { count: 2, pos: 1 });
  const adsrT = b.add('select', 7, 5, { count: 2, pos: 1 });
  const arT = b.add('select', 7, 6, { count: 2, pos: 1 });
  const scope = b.add('scope', 11, 0, { time: 16 });

  // keys, gate, portamento, vibrato, the LFO's square
  b.wire(lo, 'gate', gate, 'a');
  b.wire(lo, 'trig', gate, 'b');
  b.wire(lo, 'pitch', g1, 'in');
  b.wire(hi, 'pitch', g2, 'in');
  b.wire(porta, 'out', g1, 'p1');
  b.wire(porta, 'out', g2, 'p1');
  b.wire(lfo, 'out', vib, 'in');
  b.wire(lfo, 'out', sq, 'a');
  b.wire(gate, 'sub', sq, 'b');
  // VCO 1 pitch: the keys (or LF), fine, coarse and FM, vibrato
  b.wire(g1, 'out', lf, 'in1');
  b.wire(lf, 'out', fine1, 'in1');
  b.wire(lfo, 'out', fa1, 'in1');
  b.wire(sq, 'not', fa1, 'in2');
  b.wire(lag, 'out', fb1, 'in1');
  b.wire(adsr, 'env', fb1, 'in2');
  b.wire(fa1, 'out', fm1, 'a');
  b.wire(fb1, 'out', fm1, 'b');
  for (const o of [o1s, o1p]) {
    b.wire(fine1, 'out', o, 'pitch');
    b.wire(fm1, 'add', o, 'pitch');
    b.wire(vib, 'out', o, 'pitch');
  }
  b.wire(lfo, 'out', pws1, 'in1');
  b.wire(adsr, 'env', pws1, 'in2');
  b.wire(pws1, 'out', pwm1, 'in');
  b.wire(pwm1, 'out', o1p, 'p1');
  // VCO 2 pitch, sync
  b.wire(g2, 'out', fine2, 'in1');
  b.wire(lfo, 'out', fa2, 'in1');
  b.wire(shMix, 'add', fa2, 'in2');
  b.wire(lag, 'out', fb2, 'in1');
  b.wire(adsr, 'env', fb2, 'in2');
  b.wire(fa2, 'out', fm2, 'a');
  b.wire(fb2, 'out', fm2, 'b');
  for (const o of [o2s, o2p]) {
    b.wire(fine2, 'out', o, 'pitch');
    b.wire(fm2, 'add', o, 'pitch');
    b.wire(vib, 'out', o, 'pitch');
    b.wire(sync, 'out', o, 'sync');
  }
  b.wire(lfo, 'out', pws2, 'in1');
  b.wire(adsr, 'env', pws2, 'in2');
  b.wire(pws2, 'out', pwm2, 'in');
  b.wire(pwm2, 'out', o2p, 'p1');
  b.wire(o1p, 'out', sync, 'in2');
  // noise, sample and hold
  b.wire(pink, 'out', nz, 'p1');
  b.wire(o1s, 'out', sh1, 'in1');
  b.wire(o1p, 'out', sh1, 'in2');
  b.wire(nz, 'out', sh2, 'in1');
  b.wire(o2p, 'out', sh2, 'in2');
  b.wire(sh1, 'out', shMix, 'a');
  b.wire(sh2, 'out', shMix, 'b');
  b.wire(shMix, 'add', sh, 'in');
  b.wire(sq, 'not', shTrig, 'in1');
  b.wire(gate, 'sub', shTrig, 'in2');
  b.wire(shTrig, 'out', sh, 'clock');
  b.wire(sh, 'out', lag, 'in');
  // audio mixer
  b.wire(o1s, 'out', w1, 'in1');
  b.wire(o1p, 'out', w1, 'in2');
  b.wire(o2s, 'out', w2, 'in1');
  b.wire(o2p, 'out', w2, 'in2');
  b.wire(o1p, 'out', ring, 'a');
  b.wire(o2p, 'out', ring, 'b');
  b.wire(ring, 'xor', ringLvl, 'in');
  b.wire(nz, 'out', nr, 'in1');
  b.wire(ringLvl, 'out', nr, 'in2');
  b.wire(w1, 'out', mix, 'in1');
  b.wire(w2, 'out', mix, 'in2');
  b.wire(nr, 'out', mix, 'in3');
  // VCF, HPF, VCA
  b.wire(mix, 'out', flt, 'in');
  b.wire(g1, 'out', m1, 'in1');
  b.wire(shMix, 'add', m1, 'in2');
  b.wire(lag, 'out', m2, 'in1');
  b.wire(lfo, 'out', m2, 'in2');
  b.wire(adsr, 'env', m3, 'in1');
  b.wire(ar, 'env', m3, 'in2');
  b.wire(m1, 'out', fmix, 'in1');
  b.wire(m2, 'out', fmix, 'in2');
  b.wire(m3, 'out', fmix, 'in3');
  b.wire(fmix, 'out', flt, 'cv');
  b.wire(flt, 'lp24', hpf, 'in');
  b.wire(hpf, 'hp', vca, 'in');
  b.wire(ar, 'env', vcaSel, 'in1');
  b.wire(adsr, 'env', vcaSel, 'in2');
  b.wire(vcaSel, 'out', vcaAmt, 'in');
  b.wire(vcaAmt, 'out', vca, 'cv');
  b.wire(vca, 'out', scope, 'a');
  // envelope triggers: the keyboard gate, or the LFO repeat (KYBD REPEAT: while a key is held; AUTO REPEAT: always)
  b.wire(sq, 'and', rep, 'in1');
  b.wire(sq, 'not', rep, 'in2');
  for (const t of [adsrT, arT]) {
    b.wire(gate, 'sub', t, 'in1');
    b.wire(rep, 'out', t, 'in2');
  }
  b.wire(adsrT, 'out', adsr, 'gate');
  b.wire(arT, 'out', ar, 'gate');

  b.input('keys', lo, 'keys', [hi, 'keys']);
  b.input('wheel', vib, 'cv');
  b.output('out', vca, 'out');
  // the card, after the panel: VCO 1, VCO 2, LFO and S/H, the mixer, VCF / HPF / VCA, the envelopes
  b.param('kybd', lf, 'pos', { head: 'vco 1' });
  b.param('coarse', fm1, 'off');
  b.param('fine', fine1, 'v1');
  b.param('fm 1', fm1, 'ka');
  b.param('fm 1 src', fa1, 'pos');
  b.param('fm 2', fm1, 'kb');
  b.param('fm 2 src', fb1, 'pos');
  b.param('pulse width', o1p, 'pw');
  b.param('pwm', pwm1, 'gain');
  b.param('pwm src', pws1, 'pos');
  b.param('coarse', fm2, 'off', { col: true, head: 'vco 2' });
  b.param('fine', fine2, 'v1');
  b.param('sync', sync, 'pos');
  b.param('fm 1', fm2, 'ka');
  b.param('fm 1 src', fa2, 'pos');
  b.param('fm 2', fm2, 'kb');
  b.param('fm 2 src', fb2, 'pos');
  b.param('pulse width', o2p, 'pw');
  b.param('pwm', pwm2, 'gain');
  b.param('pwm src', pws2, 'pos');
  b.param('lfo freq', lfo, 'rate', { col: true, head: 'lfo · s/h' });
  b.param('s/h 1', shMix, 'ka');
  b.param('s/h 1 src', sh1, 'pos');
  b.param('s/h 2', shMix, 'kb');
  b.param('s/h 2 src', sh2, 'pos');
  b.param('s/h trig', shTrig, 'pos');
  b.param('output lag', lag, 'time');
  b.param('portamento', porta, 'value');
  b.param('vco 1', mix, 'l1', { col: true, head: 'mixer' });
  b.param('vco 1 wave', w1, 'pos');
  b.param('vco 2', mix, 'l2');
  b.param('vco 2 wave', w2, 'pos');
  b.param('noise/ring', mix, 'l3');
  b.param('n/r src', nr, 'pos');
  b.param('noise', pink, 'pos');
  b.param('vcf freq', flt, 'cutoff', { col: true, head: 'filters · vca' });
  b.param('resonance', flt, 'res');
  b.param('mod 1', fmix, 'l1');
  b.param('mod 1 src', m1, 'pos');
  b.param('mod 2', fmix, 'l2');
  b.param('mod 2 src', m2, 'pos');
  b.param('mod 3', fmix, 'l3');
  b.param('mod 3 src', m3, 'pos');
  b.param('hpf', hpf, 'cutoff');
  b.param('vca eg', vcaSel, 'pos');
  b.param('vca level', vcaAmt, 'gain');
  b.param('gain', vcaAmt, 'offset');
  b.param('ar', ar, 'view', { col: true, head: 'envelopes' });
  b.param('attack', ar, 'a');
  b.param('release', ar, 'r');
  b.param('ar trig', arT, 'pos');
  b.param('adsr', adsr, 'view');
  for (const q of ['a', 'd', 's', 'r']) b.param(q, adsr, q);
  b.param('adsr trig', adsrT, 'pos');
  b.param('repeat', rep, 'pos');
  b.param('out', scope, 'view');
});

/** the Odyssey's switch positions (#358), on the rows of that label (the nth of them) */
const WANDERER_SWITCHES: [string, number, string[]][] = [
  ['kybd', 0, ['audio', 'lf']], ['sync', 0, ['off', 'on']], ['fm 1 src', 0, ['sine', 'square']], ['fm 2 src', 0, ['s/h', 'adsr']],
  ['pwm src', 0, ['lfo', 'adsr']], ['fm 1 src', 1, ['sine', 's/h mix']], ['fm 2 src', 1, ['s/h', 'adsr']], ['pwm src', 1, ['lfo', 'adsr']],
  ['s/h 1 src', 0, ['saw', 'square']], ['s/h 2 src', 0, ['noise', 'vco 2']], ['s/h trig', 0, ['lfo', 'kybd']],
  ['vco 1 wave', 0, ['saw', 'square']], ['vco 2 wave', 0, ['saw', 'square']], ['n/r src', 0, ['noise', 'ring']], ['noise', 0, ['white', 'pink']],
  ['mod 1 src', 0, ['kybd', 's/h mix']], ['mod 2 src', 0, ['s/h', 'lfo']], ['mod 3 src', 0, ['adsr', 'ar']], ['vca eg', 0, ['ar', 'adsr']],
  ['ar trig', 0, ['kybd', 'lfo']], ['adsr trig', 0, ['kybd', 'lfo']], ['repeat', 0, ['kybd', 'auto']],
];
{
  const d = defs.find((x) => x.name === 'Wanderer')!;
  for (const [label, nth, names] of WANDERER_SWITCHES) {
    const r = d.params.filter((q) => q.label === label)[nth];
    if (!r) throw new Error(`Wanderer: no row ${label}`);
    r.names = names;
  }
}

// Briefcase 3, after the EMS VCS3 (VCS3 Users Manual, EMS London: the specification, the matrix board, each device's
// controls, the output amplifiers, the joystick) played from a keyboard, one voice; its card the VCS3's panel. The whole
// 16 x 16 pin matrix is the factory patch's, beside this assembly (D-1052): 16 Matrix tiles (scripts/vcs3-board.ts). Every
// source is an output here, named by its row (1 osc 1 sine, 2 osc 1 ramp, 3 osc 2 square, 4 osc 2 triangle, 5 osc 3
// square, 6 osc 3 triangle, 7 noise, 8 input 1, 10 filter, 11 trapezoid, 12 env signal, 13 ring mod, 14 reverb, 15 stick
// x, 16 stick y; row 9, input amplifier 2, needs audio input: it has none), and every input an input named by its column
// (A meter, B output 1, C output 2, D envelope, E ring A, F ring B, G reverb, H filter, I, J, K osc 1, 2, 3 freq, N filter
// freq, O, P out 1, 2 level; L, the decay, and M, the reverb mix, are their rows' parameter inputs). Alone, with no pins,
// it is silent: no device reaches the next but through the pins.
// - The keyboard reaches the matrix as the VCS3 has it: through input amplifier 1 (row 8: the keys' pitch times its level,
//   0.25 by default, so pins I8 and J8 at 1 track the keys an octave per octave). Its gate fires the envelope shaper (the
//   ATTACK button).
// - The oscillators' frequency dials over the VCS3's range: an Offset (-4..4 for the dial's 0..10, 1.5 octaves a
//   division, dial 6 middle C for oscillators 1 and 2 and 7.8 Hz for oscillator 3) through 1.875 octaves a unit: 0.5 Hz to
//   16.7 kHz, and 0.015 to 500 Hz. Columns I, J, K move their oscillators by 4, 4 and 5 octaves for a source at full swing
//   (the manual: 0.32 and 0.26 V per octave against sources of about 1.5 V: 4.7 and 5.8).
// - Column N moves the filter 4 octaves for a source at full swing (the Ladder's most; the manual's 0.2 V per octave would
//   be 7.5). Column L moves the decay time by 0.28 of its range (about 3.7 octaves: 0.4 V per octave), column M the reverb
//   mix by 0.375 (-2 V none, +2 V all). Columns O and P lower the output levels as a source rises (the manual: the
//   trapezoid's attack fades the output amplifier, while on a frequency it glides up).
// - The analog shape on every oscillator but the sine (#673). Oscillator 2 and 3's shape is the square's width; it does
//   not turn their triangle into a ramp (a triangle with a symmetry control is missing). Oscillator 1's shape (the sine
//   bent either way) is missing too.
// - The envelope shaper: an Env L/R that rises for `attack`, holds for `on` and then while the key is held, then falls for
//   `decay` (the manual's manual mode, with the keys as the ATTACK button; its decay reaches 10 s of the VCS3's 15). Its
//   automatic repeat (`off`) is missing: Env L/R does not loop. `signal` is the level of the shaped signal (row 12),
//   `trapezoid` the level of the trapezoid (row 11), which rests at minus its level and rises to plus it while on.
// - The filter: a diode Ladder (#671; 24 dB per octave, the VCS3's is 18), `response` its resonance (it oscillates near
//   the top).
// - Each output amplifier: its level (the knob plus column O or P) on a VCA, stopping at silence (a control below it no
//   longer comes back inverted); its filter cuts treble to the left of its centre and bass to the right, flat in the middle
//   (`filter 1`, `filter 2`: 0.5 is flat); its pan (`pan 1`, `pan 2`; the manual's advice, 1 left and 2 right, is the
//   default). The scope is the meter (column A).
// - The joystick: `x` and `y` are its position, through its two range knobs (`range x`, `range y`) on rows 15 and 16.
// Not here: input amplifier 2 (audio input), the meter's needle and range switch, the speaker switches and the jacks.
// The modules and cables come in Briefcase 3 XL's order, which the pin board's sample-for-sample render keeps
// (scripts/vcs3-board.ts).
asm('Briefcase 3', 'Voices', (b) => {
  const part = b.add('alloc', 0, 3, { voices: 1 });
  // ---- the oscillators: each output its own Oscillator on its column's pitch (one phase: the same pitch, the same start)
  const o1s = b.add('osc', 1, 0, { wave: 0, level: 0.6 });
  const o1r = b.add('osc', 1, 1, { wave: 2, level: 0.5, analog: 1 });
  const o2s = b.add('osc', 1, 2, { wave: 3, level: 0.35, pw: 0.5, analog: 1 });
  const o2t = b.add('osc', 1, 3, { wave: 1, level: 0, analog: 1 });
  const o3s = b.add('osc', 1, 4, { wave: 3, level: 0, pw: 0.5, coarse: -48, analog: 1 });
  const o3t = b.add('osc', 1, 5, { wave: 1, level: 1, coarse: -48, analog: 1 });
  // (columns I, J, K: their pins' sum, scaled)
  const fI = b.add('scale', 0, 0, { gain: 4, offset: 0 });
  const fJ = b.add('scale', 0, 1, { gain: 4, offset: 0 });
  const fK = b.add('scale', 0, 2, { gain: 5, offset: 0 });
  for (const [f, oscs] of [[fI, [o1s, o1r]], [fJ, [o2s, o2t]], [fK, [o3s, o3t]]] as const) for (const o of oscs) b.wire(f, 'out', o, 'pitch');
  const nz = b.add('noise', 2, 2, { level: 0, color: 0 });
  const in1 = b.add('scale', 0, 4, { gain: 0.25, offset: 0 });
  b.wire(part, 'pitch', in1, 'in');
  const ring = b.add('vca', 2, 1, { gain: 0.3 });
  const flt = b.add('ladder', 2, 0, { cutoff: 2140, res: 0.55, cvamt: 4, track: 0, diode: 1 });
  const fLvl = b.add('mixer', 3, 0, { l1: 1, l2: 0, l3: 0, l4: 0 });
  b.wire(flt, 'lp24', fLvl, 'in1');
  // ---- the envelope shaper: decay is column L's (a pin on r4)
  const env = b.add('env', 3, 1, { l1: 1, r1: 0.02, l2: 1, r2: 0.6, l3: 1, r3: 0.001, l4: 0, r4: 1.4 }, { p1: 'r4', att: [0.28, 1] });
  b.wire(part, 'gate', env, 'gate');
  const sig = b.add('vca', 3, 2, { gain: 1.8 });
  b.wire(env, 'env', sig, 'cv');
  const trap = b.add('scale', 4, 1, { gain: 2, offset: -1 });
  b.wire(env, 'env', trap, 'in');
  const trapL = b.add('mixer', 4, 2, { l1: 1, l2: 0, l3: 0, l4: 0 });
  b.wire(trap, 'out', trapL, 'in1');
  // ---- the reverb: mix is column M's (a pin)
  const rev = b.add('reverb', 5, 0, { size: 0.45, damp: 0.25, mix: 0.25, pre: 0, mod: 0.6 }, { p1: 'mix', att: [0.375, 1] });
  const revL = b.add('mixer', 5, 1, { l1: 1, l2: 0, l3: 0, l4: 0 });
  b.wire(rev, 'out', revL, 'in1');
  // ---- the joystick
  const jx = b.add('const', 4, 3, { value: 0 });
  const jy = b.add('const', 4, 4, { value: 0 });
  // ---- the output amplifiers: the level knob plus its column (inverted), a VCA, the output filter
  const amp = (k: number) => {
    const lvl = b.add('scale', 6, k, { gain: -1, offset: 0.7 });
    const vca = b.add('vca', 7, k, { gain: 1 });
    const tone = b.add('filter', 8, k, { cutoff: 16000, res: 0, cvamt: 4, morph: 0 });
    b.wire(vca, 'out', tone, 'in');
    return { lvl, vca, tone };
  };
  const out1 = amp(0), out2 = amp(1);
  const scope = b.add('scope', 9, 0, { time: 16 });
  // ---- the joystick's ranges: rows 15 and 16 are the stick through them
  const range = (stick: number, row: number): number => {
    const r = b.add('scale', 5, row, { gain: 1, offset: 0 });
    b.wire(stick, 'out', r, 'in');
    return r;
  };
  const rangeX = range(jx, 3), rangeY = range(jy, 4);
  // ---- the dials: an Offset through 1.875 octaves a unit into both of the oscillator's outputs (the defaults: oscillator
  // 1 at middle C, 2 at 0.59 octaves above it, 3 at 1 Hz: -4 octaves at -48 semitones)
  const dial = (f: number, oscs: number[], v: number, off: number): number => {
    const d = b.add('const', -2, f - fI, { value: v });
    const s = b.add('scale', -1, f - fI, { gain: 1.875, offset: off });
    b.wire(d, 'out', s, 'in');
    for (const o of oscs) b.wire(s, 'out', o, 'pitch');
    return d;
  };
  const d1 = dial(fI, [o1s, o1r], 0.8, -1.5);
  const d2 = dial(fJ, [o2s, o2t], (0.59 + 1.5) / 1.875, -1.5);
  const d3 = dial(fK, [o3s, o3t], (-4 + 2.56) / 1.875, -2.56);
  // ---- each output's level stops at silence, its filter cuts treble or bass around a flat centre, then its pan
  const finish = (o: { lvl: number; vca: number; tone: number }, row: number, pan: number) => {
    const floor = b.add('math', 6, row + 2, { ka: 1, kb: 1, off: 0 });
    b.wire(o.lvl, 'out', floor, 'a');
    b.wire(floor, 'max', o.vca, 'cv');
    const knob = b.add('macro', 8, row + 0.5, { value: 0.5 });
    const split = b.add('math', 9, row + 2, { ka: 2, kb: 1, off: -1 });
    b.wire(knob, 'out', split, 'a');
    b.wire(split, 'min', o.tone, 'cv');
    const hp = b.add('filter', 8, row + 2, { cutoff: 20, res: 0, cvamt: 4, morph: 0 });
    b.wire(o.tone, 'lp12', hp, 'in');
    b.wire(split, 'max', hp, 'cv');
    const p = b.add('pan', 7, row + 2, { pan });
    b.wire(hp, 'hp', p, 'in');
    return { knob, p };
  };
  const a1 = finish(out1, 0, -1), a2 = finish(out2, 1, 1);
  const sumL = b.add('mixer', 10, -1, { l1: 1, l2: 1, l3: 0, l4: 0 });
  const sumR = b.add('mixer', 11, -1, { l1: 1, l2: 1, l3: 0, l4: 0 });
  b.wire(a1.p, 'l', sumL, 'in1');
  b.wire(a2.p, 'l', sumL, 'in2');
  b.wire(a1.p, 'r', sumR, 'in1');
  b.wire(a2.p, 'r', sumR, 'in2');
  b.input('keys', part, 'keys');
  b.output('l', sumL, 'out');
  b.output('r', sumR, 'out');
  // ---- the pin board's rows and columns
  const rows: [number, number, string][] = [
    [1, o1s, 'out'], [2, o1r, 'out'], [3, o2s, 'out'], [4, o2t, 'out'], [5, o3s, 'out'], [6, o3t, 'out'], [7, nz, 'out'], [8, in1, 'out'],
    [10, fLvl, 'out'], [11, trapL, 'out'], [12, sig, 'out'], [13, ring, 'out'], [14, revL, 'out'], [15, rangeX, 'out'], [16, rangeY, 'out'],
  ];
  for (const [n, m, port] of rows) b.output(rowLabel(n), m, port);
  const columns: [string, number, string][] = [
    ['A', scope, 'a'], ['B', out1.vca, 'in'], ['C', out2.vca, 'in'], ['D', sig, 'in'], ['E', ring, 'in'], ['F', ring, 'cv'], ['G', rev, 'in'],
    ['H', flt, 'in'], ['I', fI, 'in'], ['J', fJ, 'in'], ['K', fK, 'in'], ['N', flt, 'cv'], ['O', out1.lvl, 'in'], ['P', out2.lvl, 'in'],
  ];
  for (const [c, m, port] of columns) b.input(columnLabel(c), m, port);
  // ---- the card: the panel
  b.param('frequency', d1, 'value', { head: 'osc 1' });
  b.param('sine', o1s, 'level');
  b.param('ramp', o1r, 'level');
  b.param('frequency', d2, 'value', { head: 'osc 2' });
  b.param('shape', o2s, 'pw');
  b.param('square', o2s, 'level');
  b.param('triangle', o2t, 'level');
  b.param('frequency', d3, 'value', { head: 'osc 3' });
  b.param('shape', o3s, 'pw');
  b.param('square', o3s, 'level');
  b.param('triangle', o3t, 'level');
  b.param('colour', nz, 'color', { col: true, head: 'noise' });
  b.param('level', nz, 'level');
  b.param('input 1', in1, 'gain');
  b.param('ring mod', ring, 'gain');
  b.param('frequency', flt, 'cutoff', { head: 'filter' });
  b.param('response', flt, 'res');
  b.param('level', fLvl, 'l1');
  b.param('envelope', env, 'view', { col: true, head: 'env' });
  b.param('attack', env, 'r1');
  b.param('on', env, 'r2');
  b.param('decay', env, 'r4');
  b.param('signal', sig, 'gain');
  b.param('trapezoid', trapL, 'l1');
  b.param('mix', rev, 'mix', { head: 'reverb' });
  b.param('level', revL, 'l1');
  b.param('filter 1', a1.knob, 'value', { col: true, head: 'output' });
  b.param('level 1', out1.lvl, 'offset');
  b.param('filter 2', a2.knob, 'value');
  b.param('level 2', out2.lvl, 'offset');
  b.param('pan 1', a1.p, 'pan');
  b.param('pan 2', a2.p, 'pan');
  b.param('x', jx, 'value', { head: 'joystick' });
  b.param('y', jy, 'value');
  b.param('range x', rangeX, 'gain');
  b.param('range y', rangeY, 'gain');
  b.param('meter', scope, 'view');
});

// Io 4, a four-voice polysynth after the Roland Jupiter-4, from its owner's manual ("JP-4 OWNER'S MANUAL '82 AUG.": the
// panel drawings, the functions of the components and the specifications). The card is the JP-4's panel, one row per
// slider, knob or switch, under its section names; a switch is a Selector row whose positions carry the panel's legends
// (the specifications' names: 16' 8' 4', 50% .. 10%, NORM / WIDE, LFO / OFF / BEND, NORMAL / 1 OCT DOWN, OFF / ON).
// A voice (four, as the JP-4's four modules): the VCO (WAVE FORM: 1 OFF, 2 SAW, 3 SQUARE, 4 PULSE; RANGE 1 16', 2 8',
// 3 4'; SUB, a square one octave down, 1 off, 2 on; MOD, the LFO into the pitch), the pulse width (PW 1..4 = 50, 40, 20,
// 10 %; PW MODE 1 MANUAL: that width, 2 MOD: the LFO swings the width from 50 % down to it), NOISE (1 off, 2 on) into the
// resonant 24 dB low pass (a ladder: LPF CUTOFF, RES; KYBD FOLLOW 1..4 = 10, 40, 70, 100 %; MOD, the LFO; ENV MOD and
// POLARITY 1 normal, 2 inverted, of the VCF's own ADSR), then the VCA with its own ADSR and LEVEL. The manual's
// specifications list two envelope generators, "for the VCF, VCA", and its panel drawing shows an A D S R set in each
// section. Once for all voices: the LFO (WAVE FORM 1 sine, 2 square, 3 saw, 4 reverse saw; RATE on the LFO's wide range,
// 0.0008 to 55 Hz, where the JP-4's specifications give 0.1 to 80 Hz: the LFO goes no higher), the non-resonant HPF
// (after the voices: one cutoff for all, so the same filter), the ensemble (our chorus, 1 off, 2 on).
// The modifier section: TRIGGER (RATE clocks the noise sample & hold into the cutoffs, VCF MOD its depth, and the
// arpeggio: the `arp clock` output, which the factory patch plugs into its Arpeggiator); DELAY / BEND (DELAY TIME, the
// LFO's fade-in after a key from no key held; LFO BEND offsets the LFO rate, NORM / WIDE its reach, 1 normal 1 octave,
// 2 wide 4 octaves: the manual gives no figures); the lever: the FM-1's pitch bend is the lever's BEND, its mod wheel the
// lever's LFO depth, LFO MOD (the depth at full wheel) and BEND SENS (the reach: VCO 1 octave, VCF 2 octaves, VCA about
// one unit of gain), with the three switches 1 LFO, 2 OFF, 3 BEND for VCO, VCF and VCA (the part's own 2-semitone bend is
// taken back out of the keys); PORTAMENTO (time; switch 1 off, 2 on: a slew per voice, each voice gliding from its own last
// note); TRANSPOSE (1 normal, 2 one octave down); TUNING (+-50 cents: 0.04 octave). The KEY ASSIGNMENT MODE is one
// switch, `key assign` (#681): a Selector whose value moves the Voicing's unison and whose second position's gate moves
// its assign, by cables: POLY I (assign rotate), POLY II (assign lowest), UNISON I (unison on: all four voices on the
// lowest key held), UNISON II (unison share: four voices on one key, two each on two keys, one each on three or four).
// HOLD (1 off, 2 on): a voice whose key is let go keeps its gate while its VCA envelope still sounds.
// EXT CLOCK, the VCF CONT, EXP and DAMPER pedals, the memories and VOLUME
// (the patch's level) are hardware or storage. The LFO's rate reaches 55 Hz (the JP-4's 80 Hz).
import { BEND_OCT } from '../src/modules';
/** Io 4 and Vernon 100 have many small modules: lay them all out on the grid in the order they were added, eight a row */
const gridAll = (b: B): void => {
  for (let id = 1; ; id++) {
    let m: ModuleInst;
    try {
      m = b.module(id);
    } catch {
      return;
    }
    m.x = ((id - 1) % 8) * GX;
    m.y = Math.floor((id - 1) / 8) * GY;
  }
};
asm('Io 4', 'Voices', (b) => {
  // ---- the keys
  const part = b.add('alloc', 1, 4, { voices: 4, assign: 0, priority: 1, unison: 0 });
  const held = b.add('alloc', 0, 4, { voices: 1, legato: 2 }); // high while any key is held: the LFO delay's gate
  const transSel = b.add('select', 0, 5, { count: 2, pos: 1, v1: 0, v2: -1 });
  const keyOffs = b.add('math', 0.5, 5, { ka: -BEND_OCT, kb: 1, off: 0 }); // the bend taken back out, plus the transpose
  b.wire(transSel, 'out', keyOffs, 'b');
  const portaSel = b.add('select', 0, 6, { count: 2, pos: 1, v1: -1, v2: 0 }); // 1 off: the slew's time at its 1 ms floor
  const holdSel = b.add('select', 0, 6.5, { count: 2, pos: 1, v1: -4, v2: 0.4999 });
  // ---- the LFO: wave (the reverse saw is the saw times -1), rate and its bend, the delay
  // RATE: the fast range, the rate row x 2, 0.04 .. 80 Hz (the JP-4's top is 80 Hz; the card and the FM-1 show the rate it runs at)
  const lfo = b.add('lfo', 0, 0, { wave: 0, range: 2, rate: 2.25, depth: 1 }, { p1: 'rate', p2: 'wave' });
  const lfoWave = b.add('select', 0, 0.5, { count: 4, pos: 1, v1: 0, v2: 0.75, v3: 0.5, v4: 0.5 }); // x 4: wave 0 3 2 2
  b.wire(lfoWave, 'out', lfo, 'p2');
  const lfoSig = b.add('math', 0.5, 0.5, { ka: -2, kb: 1, off: 1 }); // (1 - 2 x rev saw) x the LFO
  b.wire(lfoWave, 'g4', lfoSig, 'a');
  b.wire(lfo, 'out', lfoSig, 'b');
  const bendSel = b.add('select', 0, 1, { count: 2, pos: 1, v1: 1 / Math.log2(40 / 0.02), v2: 4 / Math.log2(40 / 0.02) }); // octaves of the rate's span
  const lfoBend = b.add('scale', 0.5, 1, { gain: 0, offset: 0 }); // LFO BEND: -1 .. 1 the reach down or up
  b.wire(bendSel, 'out', lfoBend, 'in');
  b.wire(lfoBend, 'out', lfo, 'p1');
  const delayEnv = b.add('adsr', 0, 1.5, { a: 0.001, d: 0.001, s: 1, r: 8 });
  b.wire(held, 'gate', delayEnv, 'gate');
  const delayed = b.add('vca', 0.5, 1.5, { gain: 1 });
  b.wire(lfoSig, 'mul', delayed, 'in');
  b.wire(delayEnv, 'env', delayed, 'cv');
  const vib = b.add('scale', 0, 2, { gain: 0, offset: 0 });
  b.wire(delayed, 'out', vib, 'in');
  const lflt = b.add('scale', 0.5, 2, { gain: 0, offset: 0 });
  b.wire(delayed, 'out', lflt, 'in');
  // ---- the VCO's switches, once for all voices
  const waveSel = b.add('select', 1, 0, { count: 4, pos: 4, v1: 0, v2: 1, v3: 1, v4: 1 }); // the oscillator's level: 0 on OFF
  const pwStep = b.add('select', 1, 0.5, { count: 4, pos: 2, v1: 0, v2: 0.1 / 0.9, v3: 0.3 / 0.9, v4: 0.4 / 0.9 });
  const pwMode = b.add('select', 1, 1, { count: 2, pos: 2, v1: 1, v2: 0 }); // MANUAL: 1, MOD: the LFO
  b.wire(delayed, 'out', pwMode, 'in2');
  const pwDepth = b.add('math', 1.5, 1, { ka: 0.5, kb: 1, off: 0.5 }); // the step's width below 50 %, x 1 or x (1 + LFO) / 2
  b.wire(pwMode, 'out', pwDepth, 'a');
  b.wire(pwStep, 'out', pwDepth, 'b');
  const waveKind = b.add('select', 1.5, 0, { count: 2, pos: 1, v1: 0, v2: 1 / 3 }); // SQUARE or PULSE: x 3 into the wave, saw 2 -> square 3
  b.wire(waveSel, 'g3', waveKind, 'pos');
  b.wire(waveSel, 'g4', waveKind, 'pos');
  const pulseOn = b.add('select', 1, 1.5, { count: 2, pos: 1 }); // the width only on PULSE (its gate moves this to 2)
  b.wire(waveSel, 'g4', pulseOn, 'pos');
  b.wire(pwDepth, 'mul', pulseOn, 'in2');
  const subSel = b.add('select', 1, 2, { count: 2, pos: 1, v1: 0, v2: 1 });
  const rangeSel = b.add('select', 1, 2.5, { count: 3, pos: 2, v1: -1, v2: 0, v3: 1 });
  const vcoMod = b.add('scale', 1.5, 2.5, { gain: 1, offset: 0 }); // RANGE, MOD, the lever; `offset` is TUNING
  b.wire(rangeSel, 'out', vcoMod, 'in');
  b.wire(vib, 'out', vcoMod, 'in');
  const nz = b.add('noise', 1, 3, { level: 0.5 });
  const noiseSel = b.add('select', 1.5, 3, { count: 2, pos: 1 });
  b.wire(nz, 'out', noiseSel, 'in2');
  // ---- the VCF's switches
  const kybdSel = b.add('select', 1, 3.5, { count: 4, pos: 4, v1: 0.1 / 8, v2: 0.4 / 8, v3: 0.7 / 8, v4: 1 / 8 }); // x 8: the gain's span
  const polSel = b.add('select', 1.5, 3.5, { count: 2, pos: 1, v1: 0, v2: -2 / 8 });
  // ---- the trigger: a square clock, the noise sampled on it into the cutoffs
  const trig = b.add('lfo', 2, 4, { wave: 3, rate: 6, depth: 1 });
  const trigSh = b.add('sh', 2.5, 4, { mode: 0 });
  b.wire(nz, 'out', trigSh, 'in');
  b.wire(trig, 'out', trigSh, 'clock');
  const trigAmt = b.add('scale', 3, 4, { gain: 0, offset: 0 });
  b.wire(trigSh, 'out', trigAmt, 'in');
  const fsum = b.add('scale', 3.5, 4, { gain: 2, offset: 0 }); // the cutoffs' shared modulation, 2 octaves a unit
  b.wire(lflt, 'out', fsum, 'in');
  b.wire(trigAmt, 'out', fsum, 'in');
  // ---- the lever: its LFO (the mod wheel's depth) or its BEND, for VCO, VCF and VCA
  const leverLfo = b.add('vca', 2, 5, { gain: 0.1 });
  b.wire(lfoSig, 'mul', leverLfo, 'in');
  const bendSens = b.add('scale', 2.5, 5, { gain: 2 / 12, offset: 0 });
  const lever = [0, 1, 2].map((k) => {
    const s = b.add('select', 3 + k * 0.5, 5, { count: 3, pos: k === 0 ? 3 : 2 });
    b.wire(leverLfo, 'out', s, 'in1');
    b.wire(bendSens, 'out', s, 'in3');
    return s;
  });
  const [leverVco, leverVcf, leverVca] = lever;
  b.wire(leverVco, 'out', vcoMod, 'in');
  b.wire(leverVcf, 'out', fsum, 'in');
  // ---- a voice
  const glide = b.add('glide', 2, 0, { time: 0.15, curve: 0 }, { p1: 'time' });
  const osc = b.add('osc', 3, 0, { wave: 2, level: 0.6, pw: 0.5, analog: 1 }, { p1: 'wave', p2: 'pw', att: [1, -1] });
  const sub = b.add('osc', 3, 0.5, { wave: 3, level: 0, coarse: -12 }, { p1: 'level', att: [0.5, 1] });
  const waveVca = b.add('vca', 3.5, 0, { gain: 1 });
  const flt = b.add('ladder', 4, 0, { cutoff: 1800, res: 0.25, cvamt: 2, track: 0, stsat: 1 }, { p2: 'cutoff', att: [1, 1 / Math.log2(800)] }); // p2: 1 octave a unit; stsat: the IR3109 saturates in every stage (#672)
  const envF = b.add('adsr', 4, 1, { a: 0.02, d: 0.6, s: 0.55, r: 0.6 });
  const polarity = b.add('scale', 4.5, 1, { gain: 1, offset: 0 }, { p1: 'gain' });
  const kybd = b.add('scale', 4.5, 0.5, { gain: 0, offset: 0 }, { p1: 'gain' });
  const envA = b.add('adsr', 5, 1, { a: 0.02, d: 0.6, s: 0.8, r: 0.6 });
  const vca = b.add('vca', 5, 0, { gain: 1 });
  const hold = b.add('logic', 5.5, 1, { thresh: 0.5 });
  b.nest('voice', 2, 2, [glide, osc, sub, waveVca, flt, envF, polarity, kybd, envA, vca, hold], {
    flaws: [{ detune: 3, drift: 25, bright: 1, env: 2, level: 100 }, { detune: -4, drift: 30, bright: -1, env: -3, level: 98 }, { detune: 2, drift: 20, bright: 0, env: 4, level: 100 }, { detune: -2, drift: 28, bright: 2, env: -2, level: 97 }],
  });
  b.wire(part, 'pitch', glide, 'in');
  b.wire(keyOffs, 'add', glide, 'in');
  b.wire(portaSel, 'out', glide, 'p1');
  for (const o of [osc, sub]) {
    b.wire(glide, 'out', o, 'pitch');
    b.wire(vcoMod, 'out', o, 'pitch');
  }
  b.wire(waveKind, 'out', osc, 'p1');
  b.wire(pulseOn, 'out', osc, 'p2');
  b.wire(subSel, 'out', sub, 'p1');
  b.wire(osc, 'out', waveVca, 'in');
  b.wire(waveSel, 'out', waveVca, 'cv');
  b.wire(waveVca, 'out', flt, 'in');
  b.wire(sub, 'out', flt, 'in');
  b.wire(noiseSel, 'out', flt, 'in');
  b.wire(envF, 'env', polarity, 'in');
  b.wire(polSel, 'out', polarity, 'p1');
  b.wire(polarity, 'out', flt, 'cv');
  b.wire(glide, 'out', kybd, 'in');
  b.wire(kybdSel, 'out', kybd, 'p1');
  b.wire(kybd, 'out', flt, 'p2');
  b.wire(fsum, 'out', flt, 'p2');
  b.wire(part, 'gate', hold, 'a');
  b.wire(holdSel, 'out', hold, 'b');
  b.wire(envA, 'env', hold, 'b');
  b.wire(hold, 'or', envF, 'gate');
  b.wire(hold, 'or', envA, 'gate');
  b.wire(flt, 'lp24', vca, 'in');
  b.wire(envA, 'env', vca, 'cv');
  // ---- once: the HPF, the ensemble
  const hpf = b.add('filter', 6, 0, { cutoff: 40, res: 0 });
  const ens = b.add('chorus', 7, 0, { rate: 0.6, depth: 0.5, mix: 0 }, { p1: 'mix' });
  const ensSel = b.add('select', 7, 1, { count: 2, pos: 2, v1: 0, v2: 0.45 });
  b.wire(ensSel, 'out', ens, 'p1');
  const scope = b.add('scope', 8, 0, { time: 16 });
  const leverGain = b.add('scale', 5.5, 3, { gain: 0.5, offset: 1 }); // 1 + the lever's VCA (about one unit of gain at full)
  b.wire(leverVca, 'out', leverGain, 'in');
  const allVca = b.add('vca', 5.5, 2.5, { gain: 1 });
  b.wire(vca, 'out', allVca, 'in');
  b.wire(leverGain, 'out', allVca, 'cv');
  // the KEY ASSIGNMENT switch: its value into the Voicing's unison (0 0 1 2), its POLY II gate into assign (lowest)
  const keyAssign = b.add('select', 0, 7, { count: 4, pos: 1, v1: 0, v2: 0, v3: 1, v4: 2 });
  b.wire(keyAssign, 'out', part, 'unison');
  b.wire(keyAssign, 'g2', part, 'assign');
  b.wire(allVca, 'out', hpf, 'in');
  b.wire(hpf, 'hp', ens, 'in');
  b.wire(hpf, 'hp', scope, 'a');
  b.input('keys', part, 'keys', [held, 'keys']);
  b.input('bend', keyOffs, 'a', [bendSens, 'in']);
  b.input('wheel', leverLfo, 'cv');
  b.nestInput('pitch', glide, 'in');
  b.nestInput('gate', hold, 'a');
  b.output('l', ens, 'l');
  b.output('r', ens, 'r');
  b.output('arp clock', trig, 'out');
  b.nestOutput('out', vca, 'out');
  // ---- the card: the JP-4's panel
  b.param('range', rangeSel, 'pos', { head: 'vco' });
  b.param('sub', subSel, 'pos');
  b.param('mod', vib, 'gain');
  b.param('pw mode', pwMode, 'pos');
  b.param('pw', pwStep, 'pos');
  b.param('wave form', waveSel, 'pos');
  b.param('noise', noiseSel, 'pos');
  b.param('hpf cutoff', hpf, 'cutoff', { col: true, head: 'vcf' });
  b.param('lpf cutoff', flt, 'cutoff');
  b.param('res', flt, 'res');
  b.param('kybd follow', kybdSel, 'pos');
  b.param('mod', lflt, 'gain');
  b.param('env mod', flt, 'cvamt');
  b.param('polarity', polSel, 'pos');
  b.param('vcf env', envF, 'view', { group: true });
  for (const q of ['a', 'd', 's', 'r']) b.param(q, envF, q);
  b.param('vca env', envA, 'view', { col: true, head: 'vca' });
  for (const q of ['a', 'd', 's', 'r']) b.param(q, envA, q);
  b.param('level', vca, 'gain');
  b.param('wave form', lfoWave, 'pos', { head: 'lfo' });
  b.param('rate', lfo, 'rate');
  b.param('rate', trig, 'rate', { col: true, head: 'trigger' });
  b.param('vcf mod', trigAmt, 'gain');
  b.param('delay time', delayEnv, 'a', { head: 'delay/bend' });
  b.param('lfo bend', lfoBend, 'gain');
  b.param('norm/wide', bendSel, 'pos');
  b.param('bend sens', bendSens, 'gain', { head: 'lever' });
  b.param('lfo mod', leverLfo, 'gain');
  b.param('vco', leverVco, 'pos');
  b.param('vcf', leverVcf, 'pos');
  b.param('vca', leverVca, 'pos');
  b.param('portamento', glide, 'time', { col: true, head: 'porta' });
  b.param('switch', portaSel, 'pos');
  b.param('transpose', transSel, 'pos', { head: 'keys' });
  b.param('tuning', vcoMod, 'offset');
  b.param('key assign', keyAssign, 'pos');
  b.param('hold', holdSel, 'pos');
  b.param('ensemble', ensSel, 'pos');
  b.param('out', scope, 'view');
  gridAll(b);
});
{
  // the panel's legends, row by row in card order (two rows are called WAVE FORM: the VCO's, then the LFO's), and the
  // OFF / ON switches (sub, noise, portamento, hold, ensemble), named since the smaller records (#736) left the bytes
  const LEVER = ['LFO', 'OFF', 'BEND'];
  const names: [string, string[]][] = [
    ['range', ["16'", "8'", "4'"]], ['pw mode', ['MANUAL', 'MOD']], ['pw', ['50%', '40%', '20%', '10%']],
    ['wave form', ['OFF', 'SAW', 'SQUARE', 'PULSE']], ['kybd follow', ['10%', '40%', '70%', '100%']],
    ['polarity', ['NORM', 'INV']], ['wave form', ['SINE', 'SQUARE', 'SAW', 'REV SAW']], ['norm/wide', ['NORM', 'WIDE']],
    ['vco', LEVER], ['vcf', LEVER], ['vca', LEVER], ['transpose', ['NORMAL', '-1 OCT']],
    ['key assign', ['POLY I', 'POLY II', 'UNISON I', 'UNISON II']],
  ];
  const d = defs.find((x) => x.name === 'Io 4')!;
  let at = 0;
  for (const [label, n] of names) {
    at = d.params.findIndex((r, i) => i >= at && r.label === label && r.param === 'pos');
    if (at < 0) throw new Error(`Io 4: no switch row ${label}`);
    d.params[at++].names = n;
  }
  for (const label of ['sub', 'noise', 'switch', 'hold', 'ensemble']) {
    const r = d.params.filter((q) => q.label === label && q.param === 'pos' && d.modules[q.module - 1].type === 'select');
    if (r.length !== 1) throw new Error(`Io 4: ${r.length} OFF / ON switch rows ${label}`);
    r[0].names = ['OFF', 'ON'];
  }
}

// Vernon 100, a duophonic synth after the EML ElectroComp 100 (made in Vernon, Connecticut). After the panel, not a
// manual: no manual for the 100 was found. The panel (a 100's photos and a redrawn 100 panel) gives the controls; the
// EML 101's owner's and service manuals give how the controls the two share behave. The card is the 100's panel, one
// row per knob or switch under its section names; a switch is a Selector row (1, 2, .. in the panel's order) until
// Selectors name their positions (#358).
// The keyboard sends two pitches and one gate: KB1 the lowest key held, KB2 the highest (one key: both), the gate high
// while any key is (one-voice Voice allocators, low and high priority; a key added under a held one does not retrigger).
// KEYBOARD CONTROL: KEYS/OCT COARSE (fully down 12 keys an octave, up to about 60) and FINE scale both pitches;
// PORTAMENTO glides both (slews; its knob reaches 5 s).
// OSCILLATOR 1 (pitch source or control: HI / LO, 1 HI audio, 2 LO a hundred times slower): COLOR 1 falling ramp,
// 2 ramp, 3 triangle, 4 square, 5 narrow pulse; TUNE; CONTROL MODE 1 OSC 4 / EXT, 2 ENV 1, 3 KB (KB1), CONTROL SENS the
// depth of the first two. OSCILLATORS 2, 3, 4 (Wavetables on the EML COLOR bank: triangle, sloped square, square, saw,
// then double saw an octave up; OCTAVE; TUNE): 2 plays KB1, CONTROL MODE 1 KB1, 2 KB1 + MIX; 3 plays KB2, 1 KB2, 2 KB2 + MIX, 3 MIX;
// 4 1 OSC 3 (oscillator 3's control), 2 MAN (its OCTAVE and TUNE alone), 3 MIX; its OCTAVE 1 LO (sub-audio), -1, 0, +1.
// MIX is the OSCILLATOR MIXER: two centre-zero knobs, OSC 1 <- 0 -> ENV 1 and OSC 4 / EXT <- 0 -> ENV 2 (one octave at
// full). The FILTER INPUT MIXER: OSC 2, OSC 3, OSC 4 / EXT, and the noise knob WHITE <- 0 -> PINK. The FILTER: 12 dB
// state variable, CUT OCTAVE 1 -1, 2 0, 3 +1; TUNE (the cutoff); RESONANCE; MODE 1 LP, 2 BP, 3 HP, 4 BR. FILTER
// CONTROL: OSC 1 <- 0 -> ENV 1 and OSC 4 / EXT <- 0 -> ENV 2 (four octaves at full), and the key it follows, 1 KB1,
// 2 KB2 (one octave per octave). ENVELOPES 1 and 2: ATTACK, DECAY, SUSTAIN; the SUSTAIN switch (1 ON, 2 OFF; one for
// both): on, a released key's envelope falls at its decay time, off at once. The AMPLITUDE SHAPER: its envelope, 1 ENV 1,
// 2 ENV 2. The OUTPUT MIXER: AMP SHAPER and OSC 3 / EXT (oscillator 3 around the filter and the shaper).
// A centre-zero knob is a Math (`off`, -1 .. 1): its min and max, times the two sources. Its OSC side reaches the
// destination with that oscillator's polarity; the panel does not say which way the original's does.
// Unsure (no 100 manual): whether the filter MODE sweeps between its legends (LP at both ends of the knob suggests it)
// or switches (here it switches); the COLOR knob's transition positions (its wave order follows the 101 owner's manual,
// pp. 9-10, and the service notes identify the endpoint as double saw); the ranges of TUNE,
// the mixers' depths and the envelopes; whether a key added under a held one retriggers the gate.
// Not here: the PREAMP (an external input: the FM-1 has no audio in for a patch, #351), the jacks and multiples
// (patching: the editor's own cables). The FM-1's pitch bend still bends both keys (2 semitones), as on every patch.
asm('Vernon 100', 'Voices', (b) => {
  // ---- the keyboard: KB1 (lowest), KB2 (highest), the gate; keys / octave; portamento
  const kb1 = b.add('alloc', 0, 0, { voices: 1, priority: 1, legato: 2 });
  const kb2 = b.add('alloc', 0, 0.5, { voices: 1, priority: 2, legato: 2 });
  const keysOct = b.add('math', 0.5, 0, { ka: 0.97, kb: 0.97, off: 0 }); // min = KB1, max = KB2, scaled
  const m = b.module(keysOct);
  m.map = { ...m.map!, p1: ['ka', 'kb'], p2: ['ka', 'kb'] };
  m.att = [-0.1, 0.0075]; // COARSE: x 1 .. x 0.2 (12 .. 60 keys an octave); FINE: +-3 % around its middle
  b.wire(kb1, 'pitch', keysOct, 'a');
  b.wire(kb2, 'pitch', keysOct, 'b');
  const coarse = b.add('macro', 0, 1, { value: 0 });
  const fine = b.add('macro', 0.5, 1, { value: 0.5 });
  b.wire(coarse, 'out', keysOct, 'p1');
  b.wire(fine, 'out', keysOct, 'p2');
  const porta = b.add('macro', 0, 1.5, { value: 0 });
  const [g1, g2] = [0, 1].map((k) => {
    const g = b.add('glide', 1, k * 0.5, { time: 0.001, curve: 0 }, { p1: 'time' });
    b.wire(porta, 'out', g, 'p1');
    b.wire(keysOct, k ? 'max' : 'min', g, 'in');
    return g;
  });
  // ---- the envelopes on the one gate; decay (a Macro: decay and, with the sustain switch on, release)
  const susSel = b.add('select', 0, 3, { count: 2, pos: 1 });
  const envs = [0, 1].map((k) => {
    const e = b.add('adsr', 1 + k, 3, { a: k ? 0.005 : 0.01, d: 0.001, s: k ? 0.8 : 0.35, r: 0.001 }, { p1: 'd', p2: 'r', att: [1, Math.log2(5000) / Math.log2(8000)] });
    b.wire(kb1, 'gate', e, 'gate');
    const dec = b.add('macro', 1 + k, 3.5, { value: Math.log(k ? 300 : 500) / Math.log(5000) });
    b.wire(dec, 'out', e, 'p1');
    const rel = b.add('math', 1.5 + k, 3.5, { ka: 1, kb: 1, off: 0 }); // the decay while the switch is on, else 0
    b.wire(dec, 'out', rel, 'a');
    b.wire(susSel, 'g1', rel, 'b');
    b.wire(rel, 'mul', e, 'p2');
    return { e, dec };
  });
  const [env1, env2] = envs.map((x) => x.e);
  // ---- a centre-zero knob: `off` in -1 .. 1, the left source times its min (negated), the right one times its max
  const centre = (col: number, row: number, left: [number, string], right: [number, string], k: number, depth: number): { knob: number; outs: number[] } => {
    const knob = b.add('math', col, row, { ka: 1, kb: 1, off: k });
    const l = b.add('math', col + 0.5, row, { ka: depth, kb: -1, off: 0 });
    b.wire(left[0], left[1], l, 'a');
    b.wire(knob, 'min', l, 'b');
    const r = b.add('math', col + 0.5, row + 0.5, { ka: depth, kb: 1, off: 0 });
    b.wire(right[0], right[1], r, 'a');
    b.wire(knob, 'max', r, 'b');
    return { knob, outs: [l, r] };
  };
  // ---- oscillator 1: its colour (wave on p1: x 3; the narrow pulse's width on p2; the falling ramp the ramp times -1)
  const o1 = b.add('osc', 3, 0, { wave: 0, level: 1, pw: 0.5, analog: 1 }, { p1: 'wave', p2: 'pw', att: [1, -0.4 / 0.9] });
  const color1 = b.add('select', 3, 0.5, { count: 5, pos: 3, v1: 2 / 3, v2: 2 / 3, v3: 1 / 3, v4: 1, v5: 1 });
  b.wire(color1, 'out', o1, 'p1');
  b.wire(color1, 'g5', o1, 'p2');
  const o1sig = b.add('math', 3.5, 0, { ka: -2, kb: 1, off: 1 });
  b.wire(color1, 'g1', o1sig, 'a');
  b.wire(o1, 'out', o1sig, 'b');
  const hilo = b.add('select', 3, 1, { count: 2, pos: 2, v1: -2, v2: -2 - Math.log2(100) });
  b.wire(hilo, 'out', o1, 'pitch');
  const ctl1 = b.add('select', 3, 1.5, { count: 3, pos: 2 });
  const sens1 = b.add('scale', 3.5, 1.5, { gain: 0, offset: 2.9 }); // CONTROL SENS; `offset` is TUNE
  b.wire(ctl1, 'out', sens1, 'in');
  b.wire(sens1, 'out', o1, 'pitch');
  const kb1o1 = b.add('math', 3.5, 1, { ka: 1, kb: 1, off: 0 }); // KB1 in the KB position
  b.wire(ctl1, 'g3', kb1o1, 'a');
  b.wire(g1, 'out', kb1o1, 'b');
  b.wire(kb1o1, 'mul', o1, 'pitch');
  // ---- oscillators 2, 3, 4
  const wt = (col: number, pos: number): number => b.add('wavetable', col, 0, { bank: 4, pos, level: 1 });
  const [w2, w3, w4] = [wt(5, 0.45), wt(6, 0.45), wt(7, 0.3)];
  b.wire(w4, 'out', ctl1, 'in1');
  b.wire(env1, 'env', ctl1, 'in2');
  // the oscillator mixer (MIX)
  const om1 = centre(4, 2, [o1sig, 'mul'], [env1, 'env'], 0, 1);
  const om2 = centre(4, 3, [w4, 'out'], [env2, 'env'], 0, 1);
  const mix = b.add('scale', 5, 2.5, { gain: 1, offset: 0 });
  for (const o of [...om1.outs, ...om2.outs]) b.wire(o, 'mul', mix, 'in');
  const osc = (w: number, col: number, count: number, ins: [number, string][][], octs: number[], octPos: number): { ctl: number; oct: number; tune: number } => {
    const ctl = b.add('select', col, 1, { count, pos: 1 });
    ins.forEach((srcs, j) => srcs.forEach(([mm, port]) => b.wire(mm, port, ctl, `in${j + 1}`)));
    const oct = b.add('select', col, 1.5, { count: octs.length, pos: octPos, ...Object.fromEntries(octs.map((v, j) => [`v${j + 1}`, v])) });
    const tune = b.add('const', col, 2, { value: 0 });
    for (const s of [ctl, oct, tune]) b.wire(s, 'out', w, 'pitch');
    return { ctl, oct, tune };
  };
  const os2 = osc(w2, 5, 2, [[[g1, 'out']], [[g1, 'out'], [mix, 'out']]], [-1, 0, 1], 2);
  const os3 = osc(w3, 6, 3, [[[g2, 'out']], [[g2, 'out'], [mix, 'out']], [[mix, 'out']]], [-1, 0, 1], 2);
  const os4 = osc(w4, 7, 3, [[], [], [[mix, 'out']]], [-7, -1, 0, 1], 3);
  b.wire(os3.ctl, 'out', os4.ctl, 'in1');
  b.module(os4.ctl).params.pos = 2;
  // ---- noise (WHITE <- 0 -> PINK: the level its distance from 0, pink to the right)
  const nz = b.add('noise', 4, 4, { level: 0, color: 0 }, { p1: 'level', p2: 'color' });
  const nKnob = b.add('math', 4.5, 4, { ka: 1, kb: 1, off: 0 });
  b.wire(nKnob, 'abs', nz, 'p1');
  b.wire(nKnob, 'cmp', nz, 'p2');
  // ---- the filter input mixer, the filter, its mode, its control
  const inMix = b.add('mixer', 8, 0, { l1: 0.7, l2: 0.7, l3: 0, l4: 1 });
  b.wire(w2, 'out', inMix, 'in1');
  b.wire(w3, 'out', inMix, 'in2');
  b.wire(w4, 'out', inMix, 'in3');
  b.wire(nz, 'out', inMix, 'in4');
  const flt = b.add('filter', 9, 0, { cutoff: 1100, res: 0.35, cvamt: 1, track: 0, drive: 1 }); // drive: the ElectroComp's state-variable filter saturates gently (#670)
  b.wire(inMix, 'out', flt, 'in');
  const mode = b.add('select', 10, 0, { count: 4, pos: 1, fade: 5 });
  for (const [j, port] of ['lp12', 'bp', 'hp', 'notch'].entries()) b.wire(flt, port, mode, `in${j + 1}`);
  const cutOct = b.add('select', 9, 1, { count: 3, pos: 2, v1: -1, v2: 0, v3: 1 });
  b.wire(cutOct, 'out', flt, 'cv');
  const fc1 = centre(8, 2, [o1sig, 'mul'], [env1, 'env'], 0.55, 4);
  const fc2 = centre(8, 3, [w4, 'out'], [env2, 'env'], 0, 4);
  for (const o of [...fc1.outs, ...fc2.outs]) b.wire(o, 'mul', flt, 'cv');
  const kbSel = b.add('select', 9, 1.5, { count: 2, pos: 2 });
  b.wire(g1, 'out', kbSel, 'in1');
  b.wire(g2, 'out', kbSel, 'in2');
  b.wire(kbSel, 'out', flt, 'cv');
  // ---- the amplitude shaper, the output mixer
  const ampSel = b.add('select', 10, 1, { count: 2, pos: 2 });
  b.wire(env1, 'env', ampSel, 'in1');
  b.wire(env2, 'env', ampSel, 'in2');
  const vca = b.add('vca', 11, 0, { gain: 1 });
  b.wire(mode, 'out', vca, 'in');
  b.wire(ampSel, 'out', vca, 'cv');
  const outMix = b.add('mixer', 12, 0, { l1: 0.8, l2: 0, l3: 0, l4: 0 });
  b.wire(vca, 'out', outMix, 'in1');
  b.wire(w3, 'out', outMix, 'in2');
  const scope = b.add('scope', 13, 0, { time: 16 });
  b.wire(outMix, 'out', scope, 'a');
  b.input('keys', kb1, 'keys', [kb2, 'keys']);
  b.output('out', outMix, 'out');
  // ---- the card: the 100's panel
  b.param('color', color1, 'pos', { head: 'oscillator 1' });
  b.param('tune', sens1, 'offset');
  b.param('hi/lo', hilo, 'pos');
  b.param('control sens', sens1, 'gain');
  b.param('control mode', ctl1, 'pos');
  b.param('osc 1/env 1', om1.knob, 'off', { head: 'osc mixer' });
  b.param('osc 4/env 2', om2.knob, 'off');
  b.param('kb/oct crs', coarse, 'value', { head: 'keyboard' });
  b.param('kb/oct fine', fine, 'value');
  b.param('portamento', porta, 'value');
  const oscRows = (n: number, o: { ctl: number; oct: number; tune: number }, w: number): void => {
    b.param('control mode', o.ctl, 'pos', { col: n === 2, head: `oscillator ${n}` });
    b.param('octave', o.oct, 'pos');
    b.param('tune', o.tune, 'value');
    b.param('color', w, 'pos');
  };
  oscRows(2, os2, w2);
  oscRows(3, os3, w3);
  oscRows(4, os4, w4);
  b.param('osc 2', inMix, 'l1', { col: true, head: 'filter input' });
  b.param('osc 3', inMix, 'l2');
  b.param('osc 4/ext', inMix, 'l3');
  b.param('white/pink', nKnob, 'off');
  b.param('cut octave', cutOct, 'pos', { head: 'filter' });
  b.param('tune', flt, 'cutoff');
  b.param('resonance', flt, 'res');
  b.param('mode', mode, 'pos');
  b.param('osc 1/env 1', fc1.knob, 'off', { head: 'filter control' });
  b.param('osc 4/env 2', fc2.knob, 'off');
  b.param('kb1/kb2', kbSel, 'pos');
  b.param('env 1', env1, 'view', { col: true, head: 'envelope 1' });
  b.param('attack', env1, 'a');
  b.param('decay', envs[0].dec, 'value');
  b.param('sustain', env1, 's');
  b.param('env 2', env2, 'view', { head: 'envelope 2' });
  b.param('attack', env2, 'a');
  b.param('decay', envs[1].dec, 'value');
  b.param('sustain', env2, 's');
  b.param('sus on/off', susSel, 'pos');
  b.param('env 1/env 2', ampSel, 'pos', { head: 'amp shaper' });
  b.param('amp shaper', outMix, 'l1', { head: 'output mixer' });
  b.param('osc 3/ext', outMix, 'l2');
  b.param('out', scope, 'view');
  gridAll(b);
});
{
  // the switches' positions by the panel's legends, row by row in card order (the oscillators' CONTROL MODE and OCTAVE
  // rows in turn: 1, 2, 3, 4), named since the smaller records (#736) left the bytes
  const OCT = ['-1', '0', '+1'];
  const names: [string, string[]][] = [
    ['color', ['FALL RAMP', 'RAMP', 'TRIANGLE', 'SQUARE', 'PULSE']], ['hi/lo', ['HI', 'LO']], ['control mode', ['OSC 4/EXT', 'ENV 1', 'KB']],
    ['control mode', ['KB1', 'KB1+MIX']], ['octave', OCT], ['control mode', ['KB2', 'KB2+MIX', 'MIX']], ['octave', OCT],
    ['control mode', ['OSC 3', 'MAN', 'MIX']], ['octave', ['LO', ...OCT]], ['cut octave', OCT], ['mode', ['LP', 'BP', 'HP', 'BR']],
    ['kb1/kb2', ['KB1', 'KB2']], ['sus on/off', ['ON', 'OFF']], ['env 1/env 2', ['ENV 1', 'ENV 2']],
  ];
  const d = defs.find((x) => x.name === 'Vernon 100')!;
  let at = 0;
  for (const [label, n] of names) {
    at = d.params.findIndex((r, i) => i >= at && r.label === label && r.param === 'pos');
    if (at < 0) throw new Error(`Vernon 100: no switch row ${label}`);
    const m = d.modules[d.params[at].module - 1];
    if (m.type !== 'select' || m.params.count !== n.length) throw new Error(`Vernon 100: ${label} has ${m.params.count} positions, not ${n.length}`);
    d.params[at++].names = n;
  }
  const left = d.params.filter((r) => r.param === 'pos' && d.modules[r.module - 1].type === 'select' && !r.names);
  if (left.length) throw new Error(`Vernon 100: switches without names: ${left.map((r) => r.label).join(', ')}`);
}

/** the touch plates' Drum map: the eight rows on the white keys F3..F4, repeated over the keybed (PLATE_KEYS) */
const plates = (b: B): number => b.add('drummap', 0, 0, { ...Object.fromEntries(PLATE_KEYS[1].map((n, r) => [`n${r + 1}`, n])), repeat: 1 });

// 8 Lire, after the SOMA Laboratory Lyra-8 (its user manual v2.1, 2020, as 8 Lire XL follows it; #182, #658): eight
// voices, no keyboard. A Drum map turns the keys into eight gates, one per touch plate (F3..F4 as the drum kits' rows,
// repeated over the keybed in blocks of eight white keys, a black key playing the white key's below: PLATE_KEYS); each
// voice keeps its own tuning and plays a triangle through a VCA on its own envelope (attack / release for the FAST / SLOW
// switch). Voices come in pairs (1-2, 3-4, 5-6, 7-8): a pair shares a waveshaper (SHARP), its FM source switch (`source`:
// FM, OFF, LFO) and its modulation depth (MOD, into both voices' pitch); groups (1-4, 5-8) share HOLD (a Macro, 0..1, into
// its voices' VCAs, so they drone with nothing held). The FM a pair takes is another pair's two voices: 1-2 from 3-4 and
// 3-4 from 1-2, 5-6 from 7-8 and 7-8 from 5-6; with the structure switch (`34>56 78>12`) on, 1-2 from 7-8 and 5-6 from
// 3-4, one loop through all eight. LFO is the Hyper LFO, or with TOTAL FB on the output. The Hyper LFO: two triangles,
// LINK putting FREQ A on FREQ B's rate (a tenth of its travel, as 8 Lire XL), their squares AND (multiplied) or OR (added)
// into the pairs' LFO; the delay's TRIANGLE / SQUARE is the triangles' sum or the AND. The MOD DELAY: two lines (TIME 1,
// TIME 2), each moved by MOD 1 / MOD 2 from the LFO or its own level (SELF / LFO: one row, both lines), feeding each other
// through a soft clip by FB (the Lyra's one FB, its cross feedback), MIX of the dry voices and the lines. The DISTORTION:
// DRIVE, MIX of clean and driven, VOL. Cables that close a loop (FM between pairs, TOTAL FB, the lines' cross feedback)
// run one block late. FAST (the release), PITCH per group, VIBRATO (a sine LFO per voice) and the pressure plates (#851:
// velocity plus aftertouch open each envelope, as 8 Lire XL) come last. Left out on the FM-1 (8 Lire XL has them): FAST's
// effect on HOLD, the crosstalk, the rear jacks.
/** 8 Lire's rows that set both delay lines (their line 2 modules, set by the builder) and its switches' position names */
const lireAlso = { how: 0, cross: 0 };
const LIRE_NAMES: Record<string, string[]> = {
  source: ['FM', 'OFF', 'LFO'], '34>56 78>12': ['OFF', 'ON'], 'total fb': ['OFF', 'ON'], 'and / or': ['AND', 'OR'], link: ['OFF', 'ON'],
  'self / lfo': ['LFO', 'SELF'], 'tri / square': ['TRIANGLE', 'SQUARE'], fast: ['OFF', 'FAST'], vibrato: ['OFF', 'ON'],
};
asm('8 Lire', 'Voices', (b) => {
  const map = plates(b);
  b.module(map).names = Array.from({ length: 8 }, (_, r) => `VOICE ${r + 1}`);   // (the rows are the voices, not drums)
  const offOn = (col: number, row: number, p: Record<string, number> = {}): number => b.add('select', col, row, { count: 2, pos: 1, ...p });
  // the Hyper LFO
  const lfoA = b.add('lfo', 0, 1, { wave: 1, rate: 0.7, depth: 1 });
  const lfoB = b.add('lfo', 0, 2, { wave: 1, rate: 1.9, depth: 1 }, { p1: 'rate', att: [0.1, 1] });
  const link = offOn(0, 1.5);
  const logic = b.add('logic', 0, 3, { thresh: 0.05 });
  const sum = b.add('mixer', 0, 4, { l1: 0.5, l2: 0.5, l3: 0, l4: 0 });
  const hyper = offOn(0, 5);                                      // AND, OR
  const triSum = b.add('mixer', 0, 6, { l1: 0.5, l2: 0.5, l3: 0, l4: 0 });
  const dlyLfo = offOn(0, 7);                                     // TRIANGLE, SQUARE
  const lfoCv = offOn(0, 8);                                      // TOTAL FB: OFF (the Hyper LFO), ON (the output)
  const structure = offOn(0, 9, { v1: 0, v2: 1 });               // 34>56 78>12: OFF, ON
  // (the delay lines, then the pairs' FM, before the voices: the cable loops then take their block of delay on the
  // modulation cables, not on a voice's audio, which would start a block late with a step when a patch loads with HOLD
  // up, #515)
  const lines = [330, 470].map((time, k) => {
    const d = b.add('delay', 11, 2 * k, { time, fb: 0, mix: 1 }, { p1: 'time' });
    const cross = b.add('scale', 12, 2 * k, { gain: 0.45, offset: 0 });
    const clip = b.add('shape', 12, 2 * k + 1, { drive: 1, mode: 0, level: 1 });
    const self = b.add('math', 13, 2 * k, { ka: 1, kb: 0, off: 0 });
    const how = offOn(13, 2 * k + 1);                             // LFO, SELF
    const depth = b.add('scale', 14, 2 * k, { gain: 0, offset: 0 });
    return { d, cross, clip, self, how, depth };
  });
  const fmFrom = [[1, 3], [0], [3, 1], [2]]; // 1-2 <- 3-4 (on: 7-8), 3-4 <- 1-2, 5-6 <- 7-8 (on: 3-4), 7-8 <- 5-6
  const fmPick = fmFrom.map((from, p) => (from.length === 2 ? b.add('xfade', 2 + 2 * p, 5, { mix: 0 }) : 0));
  const source = [0, 1, 2, 3].map((p) => b.add('select', 2 + 2 * p, 6, { count: 3, pos: 1 })); // FM, OFF, LFO
  const mod = [0, 1, 2, 3].map((p) => b.add('scale', 2 + 2 * p, 3, { gain: 0, offset: 0 }));
  //               coarse  fine attack release
  const tunes: [number, number, number, number][] = [
    [-22, 0, 0.02, 1.2], [-22, 7, 0.02, 1.2], [-15, 0, 0.6, 2.5], [-15, -6, 0.6, 2.5],
    [-10, 0, 0.01, 0.6], [-3, 4, 0.01, 0.6], [0, 0, 0.9, 3], [4, -3, 0.9, 3],
  ];
  const voices = tunes.map(([coarse, fine, a, r], i) => {
    const osc = b.add('osc', 1 + i, 0, { wave: 1, coarse, fine, level: 0.5 });
    const env = b.add('adsr', 1 + i, 1, { a, d: 0.2, s: 1, r });
    const vca = b.add('vca', 1 + i, 2, { gain: 1 });
    b.wire(osc, 'out', vca, 'in');
    b.wire(env, 'env', vca, 'cv');
    b.wire(map, `g${i + 1}`, env, 'gate');
    return { osc, env, vca };
  });
  const sharp = [0, 1, 2, 3].map((p) => b.add('shape', 1 + 2 * p, 3.5, { drive: 2, mode: 0, level: 0.7 }));
  const hold = [0, 1].map((q) => b.add('macro', 2 + 4 * q, 4, { value: 0 })); // (a Macro: 0..1, so an FM-1 click is 0.01)
  // HOLD reaches the VCAs through a Slew limiter (30 ms): a patch or preset loaded with HOLD up fades its drone in instead of
  // starting it with a step, a click (#515)
  const holdIn = hold.map((h, q) => {
    const g = b.add('glide', 3 + 4 * q, 4, { time: 0.03, curve: 0 });
    b.wire(h, 'out', g, 'in');
    return g;
  });
  const mix = b.add('mixer', 9, 0, { l1: 0.7, l2: 0.7, l3: 0.7, l4: 0.7 });
  const wet = b.add('mixer', 15, 0, { l1: 0.7, l2: 0.7, l3: 0, l4: 0 });
  const dlyMix = b.add('xfade', 15, 1, { mix: 0.35 });
  const drive = b.add('shape', 16, 0, { drive: 1.5, mode: 0, level: 1 });
  const distMix = b.add('xfade', 16, 1, { mix: 1 });
  const vol = b.add('mixer', 17, 0, { l1: 0.7, l2: 0, l3: 0, l4: 0 }); // VOL (a Mixer: its out is audio, an engine's output)
  const scope = b.add('scope', 17, 1, { time: 16 });
  // the voices: SHARP per pair, MOD into both voices' pitch, HOLD per group
  voices.forEach((v, i) => {
    const p = i >> 1;
    b.wire(v.vca, 'out', sharp[p], 'in');
    b.wire(mod[p], 'out', v.osc, 'pitch');
    b.wire(holdIn[i >> 2], 'out', v.vca, 'cv');
  });
  sharp.forEach((s, p) => b.wire(s, 'out', mix, `in${p + 1}`));
  // a pair's FM: another pair's sharp (its two voices), the source switch, MOD
  fmFrom.forEach((from, p) => {
    if (from.length === 2) {
      b.wire(sharp[from[0]], 'out', fmPick[p], 'a');
      b.wire(sharp[from[1]], 'out', fmPick[p], 'b');
      b.wire(structure, 'out', fmPick[p], 'pos');
      b.wire(fmPick[p], 'out', source[p], 'in1');
    } else b.wire(sharp[from[0]], 'out', source[p], 'in1');
    b.wire(lfoCv, 'out', source[p], 'in3');
    b.wire(source[p], 'out', mod[p], 'in');
  });
  // the Hyper LFO
  b.wire(lfoA, 'out', link, 'in2');
  b.wire(link, 'out', lfoB, 'p1');
  b.wire(lfoA, 'out', logic, 'a');
  b.wire(lfoB, 'out', logic, 'b');
  b.wire(logic, 'and', sum, 'in1');
  b.wire(logic, 'or', sum, 'in2');
  b.wire(logic, 'and', hyper, 'in1');
  b.wire(sum, 'out', hyper, 'in2');
  b.wire(lfoA, 'out', triSum, 'in1');
  b.wire(lfoB, 'out', triSum, 'in2');
  b.wire(triSum, 'out', dlyLfo, 'in1');
  b.wire(logic, 'and', dlyLfo, 'in2');
  b.wire(hyper, 'out', lfoCv, 'in1');
  b.wire(vol, 'out', lfoCv, 'in2'); // TOTAL FB
  // the MOD DELAY: each line fed the voices and the other line (FB, through a soft clip), its time moved by MOD n from
  // the LFO or its own level
  lines.forEach((l, k) => {
    b.wire(mix, 'out', l.d, 'in');
    b.wire(l.d, 'out', l.cross, 'in');
    b.wire(l.cross, 'out', l.clip, 'in');
    b.wire(l.clip, 'out', lines[1 - k].d, 'in');
    b.wire(l.d, 'out', l.self, 'a');
    b.wire(dlyLfo, 'out', l.how, 'in1');
    b.wire(l.self, 'abs', l.how, 'in2');
    b.wire(l.how, 'out', l.depth, 'in');
    b.wire(l.depth, 'out', l.d, 'p1');
    b.wire(l.d, 'out', wet, `in${k + 1}`);
  });
  b.wire(mix, 'out', dlyMix, 'a');
  b.wire(wet, 'out', dlyMix, 'b');
  // the DISTORTION
  b.wire(dlyMix, 'out', drive, 'in');
  b.wire(dlyMix, 'out', distMix, 'a');
  b.wire(drive, 'out', distMix, 'b');
  b.wire(distMix, 'out', vol, 'in1');
  b.wire(vol, 'out', scope, 'a');
  voices.forEach((v, i) => b.nest(`voice ${i + 1}`, 1 + i, 0, [v.osc, v.env, v.vca]));
  voices.forEach((v) => {
    b.nestInput('gate', v.env, 'gate');
    b.nestInput('mod', v.osc, 'pitch');
    b.nestInput('hold', v.vca, 'cv');
    b.nestOutput('out', v.vca, 'out');
  });
  b.input('keys', map, 'keys');
  b.output('out', vol, 'out');
  // (1.11, #658, added after the modules above so their numbers stay) the Lyra-8's FAST per pair (down: the release short,
  // 0.35 of its range, as 8 Lire XL), PITCH per group (octaves into its four voices) and VIBRATO (each voice its own sine
  // LFO, at eight rates, its depth a quarter tone when VIBRATO is on)
  const fast = [0, 1, 2, 3].map((p) => offOn(1 + 2 * p, 8, { v1: 0, v2: 1 }));   // OFF (slow), FAST
  const pitch = [0, 1].map((q) => b.add('const', 2 + 4 * q, 8.5, { value: 0 }));
  const vibrato = offOn(0, 10, { v1: 0, v2: 1 });
  const VIB_RATES = [5.1, 5.6, 4.7, 6.1, 5.3, 4.9, 5.8, 6.4];
  voices.forEach((v, i) => {
    const env = b.module(v.env);
    env.map!.p2 = ['r'];
    env.att = [env.att?.[0] ?? 1, -0.35];
    b.wire(fast[i >> 1], 'out', v.env, 'p2');
    b.wire(pitch[i >> 2], 'out', v.osc, 'pitch');
    const vlfo = b.add('lfo', 1 + i, 9, { wave: 0, rate: VIB_RATES[i], depth: 0 }, { p1: 'depth', att: [0.02, 1] });
    b.wire(vibrato, 'out', vlfo, 'p1');
    b.wire(vlfo, 'out', v.osc, 'pitch');
  });
  // (#851, added after the modules above so their numbers stay) the pressure plates, as 8 Lire XL builds them: how hard a
  // plate is touched (its velocity, which the Drum map holds from the touch on, plus the pressure: Main's aftertouch, from
  // an outside MIDI keyboard) sets how far its envelope opens and how fast. A pair's plates open less with FAST down
  // (0.7). TOUCH is a Macro inside the assembly, not on the card (the Lyra has no such knob): 0.5; 0 opens every touch fully
  const touch = b.add('macro', 0, 11, { value: 0.5 });
  const minusOne = b.add('const', 0, 12, { value: -1 });
  const sens = fast.map((f, p) => {
    const s = b.add('scale', 1 + 2 * p, 10, { gain: -0.3, offset: 1 });
    b.wire(f, 'out', s, 'in');
    return s;
  });
  const opens = voices.map((v, i) => {
    // how far the plate opens the envelope: (1 - TOUCH + TOUCH x (velocity + pressure)) x the pair's sensitivity
    const open = b.add('math', 1 + i, 11, { ka: 0, kb: 1, off: 1 }, { p1: 'ka', p2: 'off' });
    b.module(open).range = { p1: { ka: [0.5, 0.5 + 1 / 8] }, p2: { off: [0.5 + 1 / 8, 0.5] } }; // 0 .. 1, 1 .. 0
    b.wire(map, `v${i + 1}`, open, 'a');
    b.wire(touch, 'out', open, 'p1');
    b.wire(touch, 'out', open, 'p2');
    b.wire(sens[i >> 1], 'out', open, 'b');
    // the envelope times the opening into the VCA, in place of the envelope alone
    const level = b.add('math', 1 + i, 12, { ka: 1, kb: 1, off: 0 });
    b.unwire(v.env, 'env', v.vca, 'cv');
    b.wire(open, 'mul', level, 'a');
    b.wire(v.env, 'env', level, 'b');
    b.wire(level, 'mul', v.vca, 'cv');
    // a plate opened less also opens more slowly: attack + 0.3 x (1 - opening) of its range
    b.wire(open, 'mul', v.env, 'p1');
    b.wire(minusOne, 'out', v.env, 'p1');
    const env = b.module(v.env);
    env.map!.p1 = ['a'];
    env.att = [-0.3, env.att![1]];
    b.nestOutput('env', v.env, 'env'); // (the envelope now leaves its voice's card, for the opening's Math)
    return open;
  });
  b.input('pressure', opens[0], 'a', ...opens.slice(1).map((o) => [o, 'a'] as [number, string]));
  // the card: the Lyra-8's controls, named as its panel names them
  for (const [q, name] of [[0, '1-4'], [1, '5-8']] as const) {
    b.param('hold', hold[q], 'value', { col: q === 0 ? undefined : true, head: name });
    for (const p of [2 * q, 2 * q + 1]) b.param(`source ${2 * p + 1}-${2 * p + 2}`, source[p], 'pos');
    for (const p of [2 * q, 2 * q + 1]) b.param(`mod ${2 * p + 1}-${2 * p + 2}`, mod[p], 'gain', p === 2 * q ? { group: true } : {});
    for (const p of [2 * q, 2 * q + 1]) b.param(`sharp ${2 * p + 1}-${2 * p + 2}`, sharp[p], 'drive');
    for (const p of [2 * q, 2 * q + 1]) b.param(`fast ${2 * p + 1}-${2 * p + 2}`, fast[p], 'pos', p === 2 * q ? { group: true } : {});
    b.param('pitch', pitch[q], 'value');
  }
  b.param('34>56 78>12', structure, 'pos', { head: 'all voices' });
  b.param('total fb', lfoCv, 'pos');
  b.param('vibrato', vibrato, 'pos');
  b.param('freq a', lfoA, 'rate', { col: true, head: 'hyper lfo' });
  b.param('freq b', lfoB, 'rate');
  b.param('and / or', hyper, 'pos');
  b.param('link', link, 'pos');
  b.param('time 1', lines[0].d, 'time', { head: 'mod delay' });
  b.param('time 2', lines[1].d, 'time');
  b.param('mod 1', lines[0].depth, 'gain');
  b.param('mod 2', lines[1].depth, 'gain');
  b.param('self / lfo', lines[0].how, 'pos', { group: true });
  b.param('tri / square', dlyLfo, 'pos');
  b.param('fb', lines[0].cross, 'gain');
  b.param('mix', dlyMix, 'mix');
  b.param('drive', drive, 'drive', { head: 'distortion' });
  b.param('mix', distMix, 'mix');
  b.param('vol', vol, 'l1');
  voices.forEach((v, i) => {
    b.param('tune', v.osc, 'coarse', { head: `voice ${i + 1}`, ...(i % 4 === 0 ? { col: true } : {}) });
    b.param('fine', v.osc, 'fine');
    b.param('attack', v.env, 'a');
    b.param('release', v.env, 'r');
  });
  b.param('out', scope, 'view', { col: true });
  lireAlso.how = lines[1].how;
  lireAlso.cross = lines[1].cross;
});
// one SELF / LFO and one FB for both lines: the row moves line 2's too (#357, a row's `also`); OFF / ON and the like named
{
  const d = defs.find((x) => x.name === '8 Lire')!;
  for (const r of d.params) {
    if (r.label === 'self / lfo') r.also = [{ module: lireAlso.how, param: 'pos' }];
    if (r.label === 'fb') r.also = [{ module: lireAlso.cross, param: 'gain' }];
    const names = LIRE_NAMES[r.label.replace(/ \d-\d$/, '')];
    if (names && d.modules[r.module - 1].type === 'select') r.names = names;
  }
}

// Elvira 2, after the neutral labs Elmyra 2 (its manual v2.4): four voices, each a wavetable oscillator (PG's four pages
// = `bank`, WAVE = `pos`, TUNE) through its MOD program (here the SRR one, a Bitcrusher's rate: clean at the left) into a
// VCA on its own envelope (the ENV knob's attack and release as two rows) plus DRONE (a Macro, 0..1, into the VCA: the
// envelope held at the top). The keys play the voices as touchpads: the Drum map's rows 1-4 and 5-8 are voices 1-4 (the
// white keys from F3, repeated over the keybed as 8 Lire's). The lighter set of #858 (Elvira 2 XL, web/scripts/xl, is the
// reference for each part):
//  - the sequencer: each voice has eight steps (`seq 1..4`: a Sequencer added to TUNE, in octaves, as the original adds
//    its recorded TUNE settings), its length, clock divider (a Clock divider on Main's 24 ppqn clock: 6 = a step per
//    sixteenth) and order. Main's clock runs only while the transport runs, so the steps play with PLAY; the transport's
//    start (Main's `run`) puts every sequence back on step 1 and every divider on its first pulse. The original records
//    up to 128 TUNE settings and has no gates either: a sequence moves the pitch of a voice that is held or droning;
//  - the mix is saturated, then the main filter: CUTOFF and RESO (Macros, 0..1: the original's knobs have no scale) and
//    `filter`, its type: the ladder low pass (a Ladder), the ladder band and high pass (two state variable stages each),
//    state variable low, band and high pass, then `other` for the rest: a high pass on RESO and a low pass on CUTOFF in
//    series and in parallel, base-width (RESO the base, CUTOFF the width above it) and its notch, and the comb (RESO the
//    damping, CUTOFF the time). The original's second comb, tuned to voice 1's TUNE, is not here: a row cannot turn both
//    a voice's TUNE and the comb's tuning (their ranges differ). `routing`: default (filter into the delay) or reversed
//    (delay into the filter);
//  - the delay: TIME to 1.6 s (its line holds 1,600 ms), FDBK, MIX; `reverb` on plays a Reverb (SIZE, DAMP) in place of
//    the delay, MIX setting both. The lo-fi reverb setting is not here;
//  - OUCH: BITE (a folding Waveshaper) into CHOKE (a low pass, open at the right), the modifier ports as FEEDBACK (a loop
//    from CHOKE back into BITE, one block late: it rings as a comb) and DIODE (the fold's asymmetry); VOL after it;
//  - the LFOs reach audio rate: FREQ (a Macro, 0..1) is 0.02 Hz to about 1 kHz on an Oscillator. With `sync` each runs
//    on the FM-1's tempo instead, FREQ picking one, two or three cycles a beat (an LFO on TEMPO, its division pinned).
//    LFO 1 is the sine, into the cutoff; LFO 2 has a wave choice (the Oscillator's) and `lfo 2 mode` S&H (noise held at
//    each cycle), into BITE at audio rate (a VCA before the fold). Synced, LFO 2's Oscillator stands still and an LFO's
//    ramp turns its phase through one cycle per beat division, so its wave is the same either way.
// No CHRM: TUNE is in semitones.
const LFO_OCT = 15.6;
/** an LFO's FREQ (0..1) for a rate in Hz: 0.02 Hz at 0, LFO_OCT octaves more at 1 */
const lfoFreq = (hz: number): number => Math.round((Math.log2(hz / 0.02) / LFO_OCT) * 100) / 100;
/** the rows of Elvira 2 that set more than one parameter (set after it is built) */
const elviraRows = { routing: [0, 0], mix: 0, lfo2Sync: 0 };
asm('Elvira 2', 'Voices', (b) => {
  const map = plates(b);
  b.module(map).names = [1, 2, 3, 4, 1, 2, 3, 4].map((v, r) => `VOICE ${v}${r < 4 ? '' : 'B'}`);   // (rows 5-8 play voices 1-4 again)
  /** pin p1 / p2 of `id` turns `param`, a Macro's 0..1 landing between the positions `range` */
  const pin = (id: number, p: 'p1' | 'p2', param: string, range: [number, number]): void => {
    const m = b.module(id);
    m.map![p] = [param];
    m.range = { ...m.range, [p]: { ...m.range?.[p], [param]: range } };
  };
  // ---- the LFOs: FREQ through two Attenuverters (0.02 Hz at 0: C4 - 13.68 octaves; LFO_OCT octaves to 1) onto an
  // Oscillator; synced, an LFO on TEMPO with its division pinned to FREQ (1/4, 1/8, 1/8T from left to right)
  const lfoPitch = (col: number, from: number, osc: number): void => {
    const s1 = b.add('scale', col, 2, { gain: 4, offset: -2.5 });
    const s2 = b.add('scale', col, 3, { gain: LFO_OCT / 4, offset: -3.93 });
    b.wire(from, 'out', s1, 'in');
    b.wire(s1, 'out', s2, 'in');
    b.wire(s2, 'out', osc, 'pitch');
  };
  const tempoLfo = (col: number, freq: number, wave: number): number => {
    const l = b.add('lfo', col, 5, { wave, depth: 1, sync: 1, bpm: LFO_TEMPO });
    pin(l, 'p1', 'div', [0.6, 0.2]);
    b.wire(freq, 'out', l, 'p1');
    return l;
  };
  const freq1 = b.add('macro', 0, 1, { value: lfoFreq(0.2) });
  const osc1 = b.add('osc', 0, 4, { wave: 0, level: 1 });
  lfoPitch(0, freq1, osc1);
  const tempo1 = tempoLfo(0, freq1, 0);
  const sync1 = b.add('select', 0, 6, { count: 2, pos: 1, fade: 5 });
  b.wire(osc1, 'out', sync1, 'in1');
  b.wire(tempo1, 'out', sync1, 'in2');
  // LFO 2: synced, its pitch Selector takes FREQ away (its 2nd position: -4, about 0 Hz) and its phase Selector passes
  // the LFO's saw (-1..1) into the Oscillator's phase at pi radians: one cycle of the wave per beat division
  const freq2 = b.add('macro', 9, 1, { value: lfoFreq(3) });
  const pitch2 = b.add('select', 9, 0, { count: 2, pos: 1, fade: 0, v2: -4 });
  const osc2 = b.add('osc', 9, 4, { wave: 2, level: 1, pm: 3.14 });
  b.wire(freq2, 'out', pitch2, 'in1');
  lfoPitch(9, pitch2, osc2);
  const tempo2 = tempoLfo(9, freq2, 2);
  const phase2 = b.add('select', 9, 6, { count: 2, pos: 1, fade: 0 });
  b.wire(tempo2, 'out', phase2, 'in2');
  b.wire(phase2, 'out', osc2, 'pm');
  const noise = b.add('noise', 9, 7, { level: 1, color: 0 });
  const held = b.add('sh', 9, 8, { mode: 0 });
  b.wire(noise, 'out', held, 'in');
  b.wire(osc2, 'out', held, 'clock');
  const mode2 = b.add('select', 9, 9, { count: 2, pos: 1, fade: 0 });
  b.wire(osc2, 'out', mode2, 'in1');
  b.wire(held, 'out', mode2, 'in2');
  const toCutoff = b.add('scale', 0, 7, { gain: 0, offset: 0 });
  const toBite = b.add('scale', 0, 8, { gain: 0, offset: 1 }); // (1 + LFO 2 x the amount: BITE's VCA)
  b.wire(sync1, 'out', toCutoff, 'in');
  b.wire(mode2, 'out', toBite, 'in');
  // ---- the voices and their sequences
  //               bank pos  coarse attack release
  const set: [number, number, number, number, number][] = [
    [0, 0.2, -15, 0.05, 0.8], [1, 0.4, -8, 0.05, 0.8], [2, 0.3, -3, 0.3, 1.5], [3, 0.6, 0, 0.3, 1.5],
  ];
  const restart = b.add('math', 10, 0, { ka: -1, kb: 0, off: 1 }); // (1 - run: high while stopped, so a start counts from 1)
  const voices = set.map(([bank, pos, coarse, a, r], i) => {
    const wt = b.add('wavetable', 1 + i, 0, { bank, pos, coarse, level: 0.8 });
    const srr = b.add('crush', 1 + i, 1, { bits: 16, rate: 1 });
    const env = b.add('adsr', 1 + i, 2, { a, d: 0.2, s: 1, r });
    const drone = b.add('macro', 1 + i, 3, { value: 0 }); // (a Macro: 0..1, so an FM-1 click is 0.01)
    const vca = b.add('vca', 1 + i, 4, { gain: 1 });
    const seq = b.add('seq', 1 + i, 6, { len: 8, gate: 0 });
    const div = b.add('clkdiv', 1 + i, 7, { div: 6 });
    b.wire(wt, 'out', srr, 'in');
    b.wire(srr, 'out', vca, 'in');
    b.wire(env, 'env', vca, 'cv');
    b.wire(drone, 'out', vca, 'cv');
    for (const row of [i + 1, i + 5]) b.wire(map, `g${row}`, env, 'gate'); // (either row of the voice holds the gate up)
    b.wire(div, 'out', seq, 'clock');
    b.wire(seq, 'out', wt, 'pitch');
    b.wire(restart, 'add', div, 'reset');
    return { wt, srr, env, drone, vca, seq, div };
  });
  const mix = b.add('mixer', 5, 0, { l1: 0.7, l2: 0.7, l3: 0.7, l4: 0.7 });
  const sat = b.add('shape', 5, 1, { drive: 2, mode: 0, level: 0.8 });
  voices.forEach((v, i) => b.wire(v.vca, 'out', mix, `in${i + 1}`));
  b.wire(mix, 'out', sat, 'in');
  // ---- the main filter: CUTOFF and RESO pinned into each type, LFO 1 into each cutoff (3 octaves a unit)
  const cutoff = b.add('macro', 6, 0, { value: 0.72 });
  const reso = b.add('macro', 6, 1, { value: 0.25 });
  const fin = b.add('select', 6, 2, { count: 2, pos: 1, fade: 5 }); // (the mix, or the delay when reversed)
  b.wire(sat, 'out', fin, 'in1');
  const resonant = (row: number, type: 'ladder' | 'filter', res: number, from: number, port: string, withReso: boolean): number => {
    const f = b.add(type, 6, row, { cutoff: 2500, res, cvamt: 3 });
    b.wire(from, port, f, 'in');
    pin(f, 'p1', 'cutoff', [0, 1]);
    b.wire(cutoff, 'out', f, 'p1');
    if (withReso) {
      pin(f, 'p2', 'res', [0, 1]);
      b.wire(reso, 'out', f, 'p2');
    }
    b.wire(toCutoff, 'out', f, 'cv');
    return f;
  };
  const ladder = resonant(3, 'ladder', 0.25, fin, 'out', true);
  const svf = resonant(4, 'filter', 0.25, fin, 'out', true);
  const bp4 = resonant(5, 'filter', 0.1, svf, 'bp', false); // (the second stages: the four-pole band and high pass)
  const hp4 = resonant(6, 'filter', 0.1, svf, 'hp', false);
  const hpR = b.add('filter', 7, 0, { cutoff: 100, res: 0 }); // (the high pass on RESO)
  b.wire(fin, 'out', hpR, 'in');
  pin(hpR, 'p1', 'cutoff', [0, 1]);
  b.wire(reso, 'out', hpR, 'p1');
  const lpC = resonant(7, 'filter', 0, fin, 'out', false); // (the low pass on CUTOFF)
  const series = resonant(8, 'filter', 0, hpR, 'hp', false);
  const parallel = b.add('mixer', 7, 1, { l1: 1, l2: 1, l3: 0, l4: 0 });
  b.wire(lpC, 'lp12', parallel, 'in1');
  b.wire(hpR, 'hp', parallel, 'in2');
  const widthOf = b.add('scale', 7, 2, { gain: 0.6, offset: 0 });
  b.wire(cutoff, 'out', widthOf, 'in');
  const width = b.add('filter', 7, 3, { cutoff: 2500, res: 0, cvamt: 3 }); // (base-width: the low pass at RESO + 0.6 CUTOFF)
  b.wire(hpR, 'hp', width, 'in');
  pin(width, 'p1', 'cutoff', [0, 1]);
  b.wire(reso, 'out', width, 'p1');
  b.wire(widthOf, 'out', width, 'p1');
  b.wire(toCutoff, 'out', width, 'cv');
  const notch = b.add('math', 7, 4, {});
  b.wire(fin, 'out', notch, 'a');
  b.wire(width, 'lp12', notch, 'b');
  const comb = b.add('comb', 7, 5, { coarse: 0, fb: 0.85, damp: 0.2, mix: 1 });
  b.wire(fin, 'out', comb, 'in');
  pin(comb, 'p1', 'damp', [0, 1]);
  b.wire(reso, 'out', comb, 'p1');
  const combPitch = b.add('scale', 7, 6, { gain: 5.7, offset: -2.7 }); // (CUTOFF: the comb's time, 40 Hz .. 2 kHz)
  b.wire(cutoff, 'out', combPitch, 'in');
  b.wire(toCutoff, 'out', combPitch, 'in');
  b.wire(combPitch, 'out', comb, 'pitch');
  const other = b.add('select', 8, 1, { count: 5, pos: 1, fade: 5 });
  ([[series, 'lp12'], [parallel, 'out'], [width, 'lp12'], [notch, 'sub'], [comb, 'out']] as const).forEach(([m, port], k) => b.wire(m, port, other, `in${k + 1}`));
  const type = b.add('select', 8, 0, { count: 7, pos: 1, fade: 5 });
  ([[ladder, 'lp24'], [bp4, 'bp'], [hp4, 'hp'], [svf, 'lp12'], [svf, 'bp'], [svf, 'hp'], [other, 'out']] as const).forEach(([m, port], k) => b.wire(m, port, type, `in${k + 1}`));
  // ---- the delay and the reverb (in place of the delay), then the routing's last switch
  const din = b.add('select', 8, 2, { count: 2, pos: 1, fade: 5 }); // (the filter, or the mix when reversed)
  b.wire(type, 'out', din, 'in1');
  b.wire(sat, 'out', din, 'in2');
  const dly = b.add('delay', 8, 3, { time: 400, fb: 0.4, mix: 0.3, length: 1600 });
  const rv = b.add('reverb', 8, 4, { size: 0.5, damp: 0.4, mix: 0.3 });
  b.wire(din, 'out', dly, 'in');
  b.wire(din, 'out', rv, 'in');
  const fx = b.add('select', 8, 5, { count: 2, pos: 1, fade: 5 });
  b.wire(dly, 'out', fx, 'in1');
  b.wire(rv, 'out', fx, 'in2');
  b.wire(fx, 'out', fin, 'in2');
  const post = b.add('select', 8, 6, { count: 2, pos: 1, fade: 5 }); // (the delay, or the filter when reversed)
  b.wire(fx, 'out', post, 'in1');
  b.wire(type, 'out', post, 'in2');
  // ---- OUCH: the delay and the loop (FEEDBACK) into BITE's VCA (LFO 2 at audio rate), the fold, CHOKE; VOL
  const ouchIn = b.add('mixer', 10, 1, { l1: 1, l2: 0, l3: 0, l4: 0 });
  const biteIn = b.add('vca', 10, 2, { gain: 1 });
  const bite = b.add('shape', 10, 3, { drive: 1, mode: 2, level: 1, sym: 0 });
  const choke = b.add('filter', 10, 4, { cutoff: 16000, res: 0 });
  const vol = b.add('mixer', 10, 5, { l1: 0.8, l2: 0, l3: 0, l4: 0 });
  const scope = b.add('scope', 11, 0, { time: 16 });
  b.wire(post, 'out', ouchIn, 'in1');
  b.wire(choke, 'lp12', ouchIn, 'in2');
  b.wire(ouchIn, 'out', biteIn, 'in');
  b.wire(toBite, 'out', biteIn, 'cv');
  b.wire(biteIn, 'out', bite, 'in');
  b.wire(bite, 'out', choke, 'in');
  b.wire(choke, 'lp12', vol, 'in1');
  b.wire(vol, 'out', scope, 'a');
  voices.forEach((v, i) => b.nest(`voice ${i + 1}`, 1 + i, 0, [v.wt, v.srr, v.env, v.drone, v.vca]));
  voices.forEach((v) => {
    b.nestInput('gate', v.env, 'gate');
    b.nestInput('tune', v.wt, 'pitch');
    b.nestOutput('out', v.vca, 'out');
  });
  voices.forEach((v, i) => b.nest(`seq ${i + 1}`, 1 + i, 1, [v.seq, v.div]));
  voices.forEach((v) => b.nestOutput('pitch', v.seq, 'out'));
  b.input('keys', map, 'keys');
  b.input('clock', voices[0].div, 'clock', ...voices.slice(1).map((v): [number, string] => [v.div, 'clock']));
  b.input('run', restart, 'a', ...voices.map((v): [number, string] => [v.seq, 'reset']));
  b.output('out', vol, 'out');
  voices.forEach((v, i) => {
    b.param('tune', v.wt, 'coarse', { head: `voice ${i + 1}`, ...(i % 2 === 0 ? { col: true } : {}) });
    b.param('fine', v.wt, 'fine');
    b.param('wave', v.wt, 'pos');
    b.param('page', v.wt, 'bank');
    b.param('mod', v.srr, 'rate', { group: true });
    b.param('attack', v.env, 'a');
    b.param('release', v.env, 'r');
    b.param('drone', v.drone, 'value');
  });
  voices.forEach((v, i) => {
    for (let s = 1; s <= 8; s++) b.param(`step ${s}`, v.seq, `s${s}`, s === 1 ? { head: `seq ${i + 1}`, ...(i % 2 === 0 ? { col: true } : {}) } : s === 5 ? { group: true } : {});
    b.param('length', v.seq, 'len', { group: true });
    b.param('clock div', v.div, 'div');
    b.param('order', v.seq, 'dir');
  });
  b.param('cutoff', cutoff, 'value', { col: true, head: 'filter' });
  b.param('reso', reso, 'value');
  b.param('filter', type, 'pos');
  b.param('other', other, 'pos');
  b.param('routing', fin, 'pos', { group: true });
  b.param('time', dly, 'time', { head: 'delay' });
  b.param('fdbk', dly, 'fb');
  b.param('mix', dly, 'mix');
  b.param('reverb', fx, 'pos', { group: true });
  b.param('size', rv, 'size');
  b.param('damp', rv, 'damp');
  b.param('bite', bite, 'drive', { col: true, head: 'ouch' });
  b.param('choke', choke, 'cutoff');
  b.param('vol', vol, 'l1');
  b.param('feedback', ouchIn, 'l2', { group: true });
  b.param('diode', bite, 'sym');
  b.param('lfo 1 freq', freq1, 'value', { col: true, head: 'lfos' });
  b.param('lfo 1 sync', sync1, 'pos');
  b.param('lfo 1 → cutoff', toCutoff, 'gain');
  b.param('lfo 2 freq', freq2, 'value', { group: true });
  b.param('lfo 2 wav', osc2, 'wave');
  b.param('lfo 2 mode', mode2, 'pos');
  b.param('lfo 2 sync', pitch2, 'pos');
  b.param('lfo 2 → bite', toBite, 'gain', { group: true });
  b.param('out', scope, 'view', { col: true });
  elviraRows.routing = [din, post];
  elviraRows.mix = rv;
  elviraRows.lfo2Sync = phase2;
});
// Elvira 2's switches: their positions named; one `routing` row moves its three Selectors, `lfo 2 sync` both of LFO 2's,
// the delay's `mix` the reverb's too (#357, a row's `also`)
{
  const d = defs.find((x) => x.name === 'Elvira 2')!;
  const NAMES: Record<string, string[]> = {
    filter: ['ladder lp', 'ladder bp', 'ladder hp', 'sv lp', 'sv bp', 'sv hp', 'other'],
    other: ['hp/lp series', 'hp/lp par', 'base-width', 'bw notch', 'comb'],
    routing: ['default', 'reversed'], reverb: ['off', 'on'], 'lfo 1 sync': ['free', 'sync'], 'lfo 2 sync': ['free', 'sync'],
    'lfo 2 mode': ['wave', 'S&H'],
  };
  for (const r of d.params) {
    if (NAMES[r.label]) r.names = NAMES[r.label];
    if (r.label === 'routing') r.also = elviraRows.routing.map((module) => ({ module, param: 'pos' }));
    if (r.label === 'lfo 2 sync') r.also = [{ module: elviraRows.lfo2Sync, param: 'pos' }];
    if (r.label === 'mix') r.also = [{ module: elviraRows.mix, param: 'mix' }];
  }
}

// Scrounge, after the neutral labs Scrooge (its manual v1.1): five voices that live on their control voltage. On the
// original each sequencer step is a voltage curve (POKE its height, TILT its slope, GATE its length) that both powers a
// voice's starved CMOS circuit and sets its pitch and timbre; here a Drum map row plays a one-shot curve (an Env L/R:
// tilt = the rise, gate = the fall) whose height is the POKE, and the curve, through the voice's SLEW (a Slew limiter)
// and MELT (a Bitcrusher on the curve), summed with one of the two modulation tracks, drives the voice's level, pitch
// and tone all at once. Voices: 1 a boomy sine with a pitch drop (kick), 2 a high square through a Bitcrusher (hats to
// drones), 3 noise through a band pass (snare), 4 a triangle bent by a square (growls, chirps), 5 a saw into a ladder
// (squelchy bass); each with the two unlabelled knobs of the original, its volume slider and three switches (Selectors):
// A-B (A, A+B, B; the original's middle feeds neither main output but the voice's own jack, which the FM-1 has not, so
// here it feeds both), X-Y (X, OFF, Y: which modulation track the curve takes) and the curve's shape (TILT: it falls
// over the gate; FLAT: the original's flat gate, held at the POKE for the gate, then off). Rows 6 and 7 are MOD X and
// MOD Y: their own curves through a slew limiter. The mix saturates; CHOP (a square LFO opening and closing both
// outputs, the CTL ALL gesture on all five voices) and MELT (both outputs' sample rate, by a pin) after it; one VOL sets
// both outputs. Mod wheel = the MOD X input. Row 8 (EXT) stays free.
// The POKE: voice 1's is its Drum map row's velocity. Rows 2..7 take theirs from a track's velocity on the curve's p1
// pin (the FM-1's Scrounge has one Steps track per row, D-1056); with nothing there a curve's base, the default step
// velocity, is its height. Each p1 pin sets its levels through a macro range (0..1), so the pin replaces the base; the
// shape Selector adds -1 (TILT: the curve falls to 0) or 0 (FLAT: it stays at the POKE) to the second level.
/** (the right saturator, which the out section's vol row moves too) */
const scroungeR = { id: 0 };
asm('Scrounge', 'Drums', (b) => {
  const map = b.add('drummap', 0, 0, Object.fromEntries(PLATE_KEYS[1].map((n, r) => [`n${r + 1}`, n])));
  b.module(map).names = ['VOICE 1', 'VOICE 2', 'VOICE 3', 'VOICE 4', 'VOICE 5', 'MOD X', 'MOD Y', 'EXT'];
  const POKE = 100 / 127;
  const curveOf = (col: number, row: number, gate: number, levels: string[]) => {
    const env = b.add('env', col, row, { l1: POKE, r1: 0.001, l2: levels.includes('l2') ? POKE : 0, r2: gate, l3: 0, r3: 0.001, l4: 0, r4: 0.001 }, { p1: 'l1' });
    const m = b.module(env);
    m.map!.p1 = levels;
    m.range = { p1: Object.fromEntries(levels.map((l) => [l, [0, 1]])) };
    return env;
  };
  const modX = curveOf(0, 1, 0.4, ['l1']);
  const modY = curveOf(0, 2, 0.2, ['l1']);
  const slewX = b.add('glide', 0, 3, { time: 0.05 });
  const slewY = b.add('glide', 0, 4, { time: 0.2 });
  for (const [r, env, slew] of [[6, modX, slewX], [7, modY, slewY]] as const) {
    b.wire(map, `g${r}`, env, 'gate');
    b.wire(env, 'env', slew, 'in');
  }
  const L = b.add('shape', 7, 0, { drive: 1.5, mode: 0, level: 0.8 });
  const R = b.add('shape', 7, 1, { drive: 1.5, mode: 0, level: 0.8 });
  type V = { env: number; curve: number; vca: number; pan: number; ab: number; xy: number; tilt: number; slew: number; melt: number; members: number[]; k1: [number, string, string]; k2: [number, string, string] };
  /** xy: the X-Y switch's position (1 X, 2 OFF, 3 Y) */
  const voice = (i: number, gate: number, xy: number, build: (col: number, curve: number, vca: number) => Pick<V, 'members' | 'k1' | 'k2'>): V => {
    const col = 1 + i;
    const env = curveOf(col, 0, gate, ['l1', 'l2']);
    const tilt = b.add('select', col, 7, { count: 2, pos: 1, v1: -1, v2: 0 });
    b.module(env).map!.p2 = ['l2'];
    const slew = b.add('glide', col, 8, { time: 0.001 });
    const melt = b.add('crush', col, 9, { bits: 16, rate: 1 });
    const curve = b.add('mixer', col, 1, { l1: 1, l2: 1, l3: 0, l4: 0 });
    // X-Y: the Selector passes MOD X (in1), nothing (in2: its value 0) or MOD Y (in3) into the curve's second input
    const xs = b.add('select', col, 10, { count: 3, pos: xy, v1: 0, v2: 0, v3: 0 });
    const vca = b.add('vca', col, 5, { gain: 0.8 });
    // A-B: the Selector's -1 / 0 / 1 on the Pan's position by its p1 pin (half depth: the whole way across)
    const pan = b.add('pan', col, 6, { pan: 0 }, { p1: 'pan', att: [0.5, 1] });
    const ab = b.add('select', col, 11, { count: 3, pos: 2, v1: -1, v2: 0, v3: 1 });
    b.wire(map, `g${i + 1}`, env, 'gate');
    if (i === 0) b.wire(map, 'v1', env, 'p1');
    b.wire(tilt, 'out', env, 'p2');
    b.wire(env, 'env', slew, 'in');
    b.wire(slew, 'out', melt, 'in');
    b.wire(melt, 'out', curve, 'in1');
    b.wire(slewX, 'out', xs, 'in1');
    b.wire(slewY, 'out', xs, 'in3');
    b.wire(xs, 'out', curve, 'in2');
    b.wire(curve, 'out', vca, 'cv');
    b.wire(vca, 'out', pan, 'in');
    b.wire(ab, 'out', pan, 'p1');
    b.wire(pan, 'l', L, 'in');
    b.wire(pan, 'r', R, 'in');
    const v = build(col, curve, vca);
    return { env, curve, vca, pan, ab, xy: xs, tilt, slew, melt, ...v, members: [env, tilt, slew, melt, curve, xs, ...v.members, vca, pan, ab] };
  };
  const voices: V[] = [
    // 1: boom (a sine whose pitch rides the curve: the voltage drops, so does the pitch)
    voice(0, 0.35, 2, (col, curve, vca) => {
      const osc = b.add('osc', col, 2, { wave: 0, coarse: -31, level: 1 });
      const boom = b.add('scale', col, 3, { gain: 1.5, offset: 0 });
      b.wire(curve, 'out', boom, 'in');
      b.wire(boom, 'out', osc, 'pitch');
      b.wire(osc, 'out', vca, 'in');
      return { members: [osc, boom], k1: [osc, 'coarse', 'pitch'], k2: [boom, 'gain', 'boom'] };
    }),
    // 2: a high square, starved: the curve bends it and the Bitcrusher folds it into metal (a drone at low pitch)
    voice(1, 0.06, 2, (col, curve, vca) => {
      const osc = b.add('osc', col, 2, { wave: 3, coarse: 30, pw: 0.3, level: 0.7 });
      const bend = b.add('scale', col, 3, { gain: 1, offset: 0 });
      const crush = b.add('crush', col, 4, { bits: 16, rate: 6 });
      b.wire(curve, 'out', bend, 'in');
      b.wire(bend, 'out', osc, 'pitch');
      b.wire(osc, 'out', crush, 'in');
      b.wire(crush, 'out', vca, 'in');
      return { members: [osc, bend, crush], k1: [osc, 'coarse', 'pitch'], k2: [crush, 'rate', 'grit'] };
    }),
    // 3: noise through a band pass the curve opens (a snare's crack, a hiss)
    voice(2, 0.15, 2, (col, curve, vca) => {
      const nz = b.add('noise', col, 2, { level: 1 });
      const bp = b.add('filter', col, 3, { cutoff: 1800, res: 0.5, cvamt: 2 });
      b.wire(nz, 'out', bp, 'in');
      b.wire(curve, 'out', bp, 'cv');
      b.wire(bp, 'bp', vca, 'in');
      return { members: [nz, bp], k1: [bp, 'cutoff', 'tone'], k2: [bp, 'res', 'ring'] };
    }),
    // 4: a triangle whose phase a square bends (growl), both pitched up hard by the curve (chirp)
    voice(3, 0.12, 3, (col, curve, vca) => {
      const sq = b.add('osc', col, 2, { wave: 3, coarse: -5, level: 1 });
      const tri = b.add('osc', col, 3, { wave: 1, coarse: 7, pm: 2, level: 0.9 });
      const chirp = b.add('scale', col, 4, { gain: 2.5, offset: 0 });
      b.wire(curve, 'out', chirp, 'in');
      b.wire(chirp, 'out', tri, 'pitch');
      b.wire(chirp, 'out', sq, 'pitch');
      b.wire(sq, 'out', tri, 'pm');
      b.wire(tri, 'out', vca, 'in');
      return { members: [sq, tri, chirp], k1: [tri, 'coarse', 'pitch'], k2: [tri, 'pm', 'growl'] };
    }),
    // 5: a saw into a ladder whose cutoff follows the curve (squelch)
    voice(4, 0.25, 1, (col, curve, vca) => {
      const osc = b.add('osc', col, 2, { wave: 2, coarse: -24, level: 0.9 });
      const lad = b.add('ladder', col, 3, { cutoff: 180, res: 0.7, cvamt: 4, drive: 2 });
      b.wire(osc, 'out', lad, 'in');
      b.wire(curve, 'out', lad, 'cv');
      b.wire(lad, 'lp24', vca, 'in');
      return { members: [osc, lad], k1: [osc, 'coarse', 'pitch'], k2: [lad, 'res', 'squelch'] };
    }),
  ];
  // CHOP: a square LFO (rate, depth) made unipolar (max(0, lfo)) and turned into a gain of 1 or 1 - depth, on both outputs
  const chop = b.add('lfo', 8, 0, { wave: 3, rate: 8, depth: 0 });
  const half = b.add('math', 8, 1, { ka: 0, kb: 1, off: 0 });
  const gain = b.add('math', 8, 2, { ka: 0, kb: 1, off: 1 });
  const vcaL = b.add('vca', 9, 0, { gain: 1 });
  const vcaR = b.add('vca', 9, 1, { gain: 1 });
  const melt = b.add('macro', 8, 3, { value: 0 });
  const meltL = b.add('crush', 10, 0, { bits: 16, rate: 1 }, { p1: 'rate' });
  const meltR = b.add('crush', 10, 1, { bits: 16, rate: 1 }, { p1: 'rate' });
  const scope = b.add('scope', 11, 0, { time: 16 });
  b.wire(chop, 'out', half, 'b');
  b.wire(half, 'max', gain, 'b');
  b.wire(gain, 'sub', vcaL, 'cv');
  b.wire(gain, 'sub', vcaR, 'cv');
  b.wire(L, 'out', vcaL, 'in');
  b.wire(R, 'out', vcaR, 'in');
  b.wire(vcaL, 'out', meltL, 'in');
  b.wire(vcaR, 'out', meltR, 'in');
  b.wire(melt, 'out', meltL, 'p1');
  b.wire(melt, 'out', meltR, 'p1');
  b.wire(meltL, 'out', scope, 'a');
  b.wire(meltR, 'out', scope, 'b');
  voices.forEach((v, i) => b.nest(`voice ${i + 1}`, 1 + i, 0, v.members));
  voices.forEach((v) => {
    b.nestInput('gate', v.env, 'gate');
    b.nestInput('poke', v.env, 'p1');
    b.nestInput('mod', v.xy, 'in1', [v.xy, 'in3']);
    b.nestOutput('a', v.pan, 'l');
    b.nestOutput('b', v.pan, 'r');
  });
  b.input('keys', map, 'keys');
  b.input('wheel', slewX, 'in');
  b.output('l', meltL, 'out');
  b.output('r', meltR, 'out');
  voices.forEach((v, i) => {
    b.param(v.k1[2], v.k1[0], v.k1[1], { head: `voice ${i + 1}`, ...(i % 2 === 0 ? { col: true } : {}) });
    b.param(v.k2[2], v.k2[0], v.k2[1]);
    b.param('tilt', v.env, 'r1');
    b.param('gate', v.env, 'r2');
    b.param('shape', v.tilt, 'pos');
    b.param('slew', v.slew, 'time');
    b.param('melt', v.melt, 'rate');
    b.param('vol', v.vca, 'gain');
    b.param('a-b', v.ab, 'pos');
    b.param('x-y', v.xy, 'pos');
  });
  b.param('x gate', modX, 'r2', { head: 'mod' });
  b.param('x slew', slewX, 'time');
  b.param('y gate', modY, 'r2');
  b.param('y slew', slewY, 'time');
  b.param('chop', chop, 'rate', { col: true, head: 'ctl all' });
  b.param('chop depth', chop, 'depth');
  b.param('melt', melt, 'value');
  b.param('vol', L, 'level', { head: 'out' });
  b.param('out', scope, 'view');
  scroungeR.id = R;
});
// the out section's vol is both saturators' level (a row's `also`); the switches' positions named as on the Scrooge
{
  const d = defs.find((x) => x.name === 'Scrounge')!;
  const names: Record<string, string[]> = { shape: ['TILT', 'FLAT'], 'a-b': ['A', 'A+B', 'B'], 'x-y': ['X', 'OFF', 'Y'] };
  for (const list of [d.params, ...(d.assemblies ?? []).map((n) => n.params)])
    for (const r of list) {
      if (r.label === 'vol' && d.modules[r.module - 1].type === 'shape') r.also = [{ module: scroungeR.id, param: 'level' }];
      if (names[r.label]) r.names = names[r.label];
    }
}

// Meridian 8, after the Landscape NOON (its manual, landscape.fm/s/Noon-Manual-baw6.pdf, and the instrument's page,
// landscape.fm/noon): eight passive circuits powered by their gates, no supply of their own. Since D-1054 the FM-1 plays
// the whole design Meridian 8 XL had (scripts/xl/meridian-8.ts says how each part reads the manual); its card is the NOON's
// controls, one row each, named as the manual's "Sliders", "Volume controls", "Link buttons", "Mod buttons", "Mute
// buttons" and "CV mute buttons" name them: per channel `main`, `secondary`, `volume`, MOD (`mod`: up, down), mute (mute,
// on) and CV mute (`cv mute`: mute, on); the nine LINK buttons (off, on); `main volume`. Two kinds of row the NOON has no
// control for (#861, from the owner's listening pass, #413): per channel `decay` and `release`, its power envelope's
// decay and release times, and `drive`, both output saturators' drive (a row's `also`). At their Init values the patch
// plays as without them.
//  - A Drum map row is a channel's gate (the white keys from F3); its power is an ADSR on the gate, scaled by the gate's
//    voltage (the key's velocity at half weight: a Math), after the mute button. The power is the VCA's cv and also
//    pushes the circuit's pitch or filter, so a hit swoops and a dying gate starves the sound.
//  - Channels: 1 DOT (a saw through a Multimode the power sweeps per sample; MOD the filter pinged), 2 DUAL (a sine pinged
//    up by the power; MOD through a resonant band pass), 3 SYS (a resonator struck at the gate; MOD phased), 4 PLAST
//    (noise through a comb the power stretches; MOD crushed), 5 CYMPATH (a three-voice cluster of narrow squares crumbled
//    by a Bitcrusher, its main slider also its loudness: voltage starving; MOD uncrushed), 6 CYRINX (a chirping
//    triangle; MOD folded), 7 LARYNX (a saw through a formant filter; MOD folded), 8 BACID (a saw into a 24 dB Multimode,
//    then the slam drive; MOD its band pass).
//  - LINK as voltage sharing: the seven buttons between neighbours share both ways; `8>1` and `1>8` wrap around one way
//    each. Each is a VCA the button opens, 0 or 1 (Meridian 8 XL: an Attenuverter whose gain the button sets).
//  - The touch plates: the keyboard's aftertouch (the input `touch`) is a finger across every channel's plates and the
//    left-side plates at once. The touched channels' power goes onto one bus, the gates onto the left-side plates; the
//    bus comes back into every channel through the skin, a slow random wobble (moisture).
//  - The passive mix: odd channels to `l`, even to `r`, each bleeding 5 % into the other side, each side through a
//    saturator whose drive is the drive row and whose level is the main volume.
// The patch points (D-1054, amended 2026-11-29), the card's jacks: they come after every other module, so a sound of the
// earlier patch is brought up to this one (D-1227), and with nothing cabled in the patch plays what it played without them.
//  - `gate 1`..`gate 8`: any voltage there powers its channel directly, after its mute button, beside the keys' power,
//    and reaches the left-side plates (a held gate, an offset or an LFO: the manual's drone). No module: the jack feeds
//    the mute button's input. A struck circuit needs an edge, so `gate 3` also strikes SYS.
//  - `odd cv` and `even cv`: each a Mixer of its own CV and 5 % of the other's (the passive design's crosstalk), into its
//    channels through their CV mute buttons and onto the left-side plates. CV alone powers a channel.
//  - `audio`: through a drive and a VCA the DOT/DUAL link button opens, into DUAL's band pass and the up side of its MOD
//    button (the manual's "AUDIO INPUT": "External audio will mainly feed into the DUAL channel"). The drive comes before
//    the VCA, the XL's after: the same for a button that is 0 or 1, and the drive idles with nothing cabled in.
//  - `1`..`8`: each channel's own output (no module: a jack on its VCA). The manual's internal processing is a cable from
//    one of them into `audio`. The NOON takes a plugged channel out of the main outputs; the engines cannot tell a jack
//    has a cable, so here it stays in.
// What the XL has that is not here, because it changes nothing the FM-1 plays: the fixed Macros the XL left at one value
// (the gate's voltage, the odd / even voltages, the mono plug), a separate skin amount per channel (one touch amount for
// all, as the XL's were all at 1) and the per-channel touch VCAs, summed into one (x·a + y·a = (x + y)·a). The FM-1
// version plays what the XL plays, but for the summing order (about -100 dB).
/** (the right saturator, which the drive and main volume rows move too) */
const meridianR = { id: 0 };
asm('Meridian 8', 'Drums', (b) => {
  const map = b.add('drummap', 0, 0, Object.fromEntries(PLATE_KEYS[1].map((n, r) => [`n${r + 1}`, n])));
  b.module(map).names = ['DOT', 'DUAL', 'SYS', 'PLAST', 'CYMPATH', 'CYRINX', 'LARYNX', 'BACID'];
  const OFF_ON = { count: 2, v1: 0, v2: 1 };
  // the passive mix's bleed between the two sides
  const bleed = b.add('macro', 0, 3, { value: 0.05 });
  // the left-side plates: the gates summed, pressed by the touch
  const leftSrc = b.add('scale', 0, 9, { gain: 0.5, offset: 0 });
  const leftV = b.add('vca', 0, 9.5, { gain: 1 });
  b.wire(leftSrc, 'out', leftV, 'in');
  // the DOT/DUAL link button
  const dotDual = b.add('select', 1, 6, OFF_ON);
  // the main mix: odd left, even right, bleeding into each other; the main volume is the saturators' level
  const bl = b.add('vca', 9, 1, { gain: 1 });
  const br = b.add('vca', 9, 1.5, { gain: 1 });
  const L = b.add('shape', 10, 0, { drive: 1.5, mode: 0, level: 0.8 });
  const R = b.add('shape', 10, 1, { drive: 1.5, mode: 0, level: 0.8 });
  b.wire(bleed, 'out', bl, 'cv');
  b.wire(bleed, 'out', br, 'cv');
  b.wire(bl, 'out', L, 'in');
  b.wire(br, 'out', R, 'in');
  // the touch plates: the touched channels' power onto the bus (one VCA on their sum), the bus with the skin's wobble and
  // the left-side plates back into every channel
  const tOut = b.add('vca', 0, 7.5, { gain: 1 });
  const tIn = b.add('vca', 0, 10, { gain: 1 });
  // (the skin's Random is seeded by its place in the patch: twelfth here, after Main, the 13th module, as in Meridian 8
  // XL, so the wobble is the XL's)
  const skin = b.add('random', 0, 6.5, { mode: 1, rate: 7 });
  if (skin !== 12) throw new Error('Meridian 8: the skin Random moved from its place (its seed)');
  const wobble = b.add('scale', 0, 7, { gain: 0.5, offset: 1 });
  const busV = b.add('vca', 0, 8, { gain: 1 });
  b.wire(skin, 'out', wobble, 'in');
  b.wire(tOut, 'out', busV, 'in');
  b.wire(wobble, 'out', busV, 'cv');
  b.wire(busV, 'out', tIn, 'in');
  b.wire(leftV, 'out', tIn, 'in');
  const scope = b.add('scope', 12, 0, { time: 16 });
  b.wire(L, 'out', scope, 'a');
  b.wire(R, 'out', scope, 'b');

  type Ch = { name: string; col: number; env: number; vca: number; mod: number; mute: number; pw: number; node: number; members: number[]; s1: [number, string]; s2: [number, string] };
  /** the circuit: its modules, where the power goes in, its two sliders, the MOD button's two inputs (`a` up, `b` down)
   * and a module between the button and the VCA */
  type Circuit = { members: number[]; power: [number, string][]; s1: [number, string]; s2: [number, string]; a: [number, string]; b: [number, string]; post?: number };
  // (the modules in Meridian 8 XL's order, which the two-core schedule follows: each channel, the links, the link buttons)
  const channel = (i: number, name: string, adsr: Record<string, number>, f: (col: number, node: number) => Circuit): Ch => {
    const col = 1 + i;
    const env = b.add('adsr', col, 0, adsr);
    const gv = b.add('math', col, 0.25, { ka: 0.5, kb: 1, off: 0.5 }); // the gate's voltage: (velocity x 0.5 + 0.5) x envelope
    const mute = b.add('select', col, 0.4, { count: 2, pos: 2 }); // the mute button (mute, on), after the gate
    const pw = b.add('scale', col, 0.5, { gain: 1, offset: 0 }); // the channel's own power: what it shares
    const node = b.add('scale', col, 0.75, { gain: 1, offset: 0 }); // what reaches the circuit: its power, links, touch
    const vca = b.add('vca', col, 4, { gain: 0.8 });
    const mod = b.add('select', col, 3.5, { count: 2 }); // the MOD button: the circuit's two modes
    b.wire(map, `g${i + 1}`, env, 'gate');
    b.wire(map, `v${i + 1}`, gv, 'a');
    b.wire(env, 'env', gv, 'b');
    b.wire(gv, 'mul', mute, 'in2');
    b.wire(mute, 'out', pw, 'in');
    b.wire(map, `g${i + 1}`, leftSrc, 'in');
    b.wire(pw, 'out', node, 'in');
    b.wire(pw, 'out', tOut, 'in');
    b.wire(tIn, 'out', node, 'in');
    const c = f(col, node);
    b.wire(c.a[0], c.a[1], mod, 'in1');
    b.wire(c.b[0], c.b[1], mod, 'in2');
    if (c.post) {
      b.wire(mod, 'out', c.post, 'in');
      b.wire(c.post, 'out', vca, 'in');
    } else b.wire(mod, 'out', vca, 'in');
    for (const [m, port] of [[vca, 'cv'] as [number, string], ...c.power]) b.wire(node, 'out', m, port);
    b.wire(vca, 'out', i % 2 === 0 ? L : R, 'in');
    b.wire(vca, 'out', i % 2 === 0 ? br : bl, 'in');
    return { name, col, env, vca, mod, mute, pw, node, members: [env, mute, pw, node, ...c.members, mod, ...(c.post ? [c.post] : []), vca], s1: c.s1, s2: c.s2 };
  };
  // (DUAL's band pass and SYS's strike, which the audio input and gate 3 reach)
  let dual = { bp: 0, col: 0 };
  let sysStrike = 0;
  const chs: Ch[] = [
    channel(0, 'dot', { a: 0.002, d: 0.08, s: 0.6, r: 0.15 }, (col) => {
      const osc = b.add('osc', col, 1, { wave: 2, coarse: -17, level: 0.8 });
      const lp = b.add('filter', col, 2, { cutoff: 600, res: 0.4, cvamt: 3 });
      b.wire(osc, 'out', lp, 'in');
      return { members: [osc, lp], power: [[osc, 'pitch'], [lp, 'cv']], s1: [osc, 'coarse'], s2: [lp, 'cutoff'], a: [lp, 'lp12'], b: [lp, 'bp'] };
    }),
    channel(1, 'dual', { a: 0.001, d: 0.25, s: 0.3, r: 0.3 }, (col, node) => {
      const osc = b.add('osc', col, 1, { wave: 0, coarse: -24, level: 1 });
      const ping = b.add('scale', col, 2, { gain: 1.5, offset: 0 });
      const bp = b.add('filter', col, 2.5, { cutoff: 400, res: 0.9, cvamt: 3 });
      b.wire(node, 'out', ping, 'in');
      b.wire(ping, 'out', osc, 'pitch');
      b.wire(osc, 'out', bp, 'in');
      dual = { bp, col };
      return { members: [osc, ping, bp], power: [[bp, 'cv']], s1: [osc, 'coarse'], s2: [ping, 'gain'], a: [osc, 'out'], b: [bp, 'bp'] };
    }),
    channel(2, 'sys', { a: 0.001, d: 0.1, s: 0.5, r: 0.2 }, (col) => {
      const strike = b.add('pulse', col, 1, { time: 0.002 });
      const hit = b.add('scale', col, 1.5, { gain: 0.03, offset: 0 });
      const res = b.add('modal', col, 2, { coarse: -10, decay: 0.4, struct: 0.3, bright: 0.6, damp: 0.4 });
      const ph = b.add('phaser', col, 2.5, { rate: 3, depth: 0.9, center: 900, fb: 0.7, mix: 1 });
      b.wire(map, 'g3', strike, 'trig');
      sysStrike = strike;
      b.wire(strike, 'out', hit, 'in');
      b.wire(hit, 'out', res, 'in');
      b.wire(res, 'out', ph, 'in');
      return { members: [strike, hit, res, ph], power: [[res, 'pitch']], s1: [res, 'coarse'], s2: [res, 'struct'], a: [res, 'out'], b: [ph, 'out'] };
    }),
    channel(3, 'plast', { a: 0.003, d: 0.12, s: 0.4, r: 0.25 }, (col) => {
      const nz = b.add('noise', col, 1, { level: 0.6, color: 0.3 });
      const cb = b.add('comb', col, 2, { coarse: 5, fb: 0.85, damp: 0.3, mix: 1 });
      const st = b.add('crush', col, 2.5, { bits: 5, rate: 6 });
      b.wire(nz, 'out', cb, 'in');
      b.wire(cb, 'out', st, 'in');
      return { members: [nz, cb, st], power: [[cb, 'pitch']], s1: [cb, 'coarse'], s2: [cb, 'fb'], a: [cb, 'out'], b: [st, 'out'] };
    }),
    // (the main slider is a Macro on the cluster's coarse tune, -10 .. +40 semitones, and on its loudness: the pin at 50 / 96
    // of the coarse tune's 96 semitones, from -10. Meridian 8 XL's macro range does the same; a pin's depth reaches the FM-1
    // exactly, where a macro range's ends are rounded to 1/255 of the range)
    channel(4, 'cympath', { a: 0.001, d: 0.15, s: 0.2, r: 0.35 }, (col) => {
      const osc = b.add('osc', col, 1, { wave: 3, coarse: -10, pw: 0.35, level: 0.6, unison: 3, detune: 100, blend: 0.5 }, { p1: 'coarse', att: [50 / 96, 1] });
      const slider = b.add('macro', col, 0.9, { value: 0.72 }); // (26 semitones)
      const starve = b.add('scale', col, 1.25, { gain: 1, offset: 0.28 });
      const sv = b.add('vca', col, 1.5, { gain: 1 });
      const crush = b.add('crush', col, 2, { bits: 16, rate: 3 });
      b.wire(slider, 'out', osc, 'p1');
      b.wire(slider, 'out', starve, 'in');
      b.wire(osc, 'out', sv, 'in');
      b.wire(starve, 'out', sv, 'cv');
      b.wire(sv, 'out', crush, 'in');
      return { members: [osc, slider, starve, sv, crush], power: [[osc, 'pitch']], s1: [slider, 'value'], s2: [crush, 'rate'], a: [crush, 'out'], b: [sv, 'out'] };
    }),
    channel(5, 'cyrinx', { a: 0.005, d: 0.06, s: 0.5, r: 0.12 }, (col, node) => {
      const osc = b.add('osc', col, 1, { wave: 1, coarse: 12, level: 0.9 });
      const chirp = b.add('scale', col, 2, { gain: 2, offset: 0 });
      const fold = b.add('shape', col, 2.5, { drive: 4, mode: 2, level: 0.7 });
      b.wire(node, 'out', chirp, 'in');
      b.wire(chirp, 'out', osc, 'pitch');
      b.wire(osc, 'out', fold, 'in');
      return { members: [osc, chirp, fold], power: [], s1: [osc, 'coarse'], s2: [chirp, 'gain'], a: [osc, 'out'], b: [fold, 'out'] };
    }),
    channel(6, 'larynx', { a: 0.01, d: 0.2, s: 0.6, r: 0.3 }, (col) => {
      const osc = b.add('osc', col, 1, { wave: 2, coarse: -12, level: 0.8 });
      const vow = b.add('vowel', col, 2, { vowel: 0.5, res: 0.7, level: 1 });
      const sq = b.add('shape', col, 2.5, { drive: 6, mode: 2, level: 0.6 });
      b.wire(osc, 'out', vow, 'in');
      b.wire(vow, 'out', sq, 'in');
      return { members: [osc, vow, sq], power: [[osc, 'pitch'], [vow, 'vowel']], s1: [osc, 'coarse'], s2: [vow, 'vowel'], a: [vow, 'out'], b: [sq, 'out'] };
    }),
    channel(7, 'bacid', { a: 0.001, d: 0.18, s: 0.4, r: 0.2 }, (col) => {
      const osc = b.add('osc', col, 1, { wave: 2, coarse: -29, level: 0.9 });
      const lp = b.add('filter', col, 2, { cutoff: 150, res: 0.75, cvamt: 4 });
      const slam = b.add('shape', col, 3, { drive: 2, mode: 0, level: 0.8 });
      b.wire(osc, 'out', lp, 'in');
      return { members: [osc, lp], power: [[lp, 'cv']], s1: [osc, 'coarse'], s2: [lp, 'res'], a: [lp, 'lp24'], b: [lp, 'bp'], post: slam };
    }),
  ];
  // the links: each a VCA from the channels' own power into their circuits, opened by its button (0 or 1)
  const link = (k: number, from: Ch[], to: Ch[]): number => {
    const v = b.add('vca', 1 + k, 6.5, { gain: 1 });
    for (const c of from) b.wire(c.pw, 'out', v, 'in');
    for (const c of to) b.wire(v, 'out', c.node, 'in');
    return v;
  };
  const links = [...Array.from({ length: 7 }, (_, i) => link(i, [chs[i], chs[i + 1]], [chs[i], chs[i + 1]])), link(7, [chs[7]], [chs[0]]), link(8, [chs[0]], [chs[7]])];
  const buttons = [dotDual, ...Array.from({ length: 8 }, (_, i) => b.add('select', 2 + i, 6.75, OFF_ON))];
  buttons.forEach((sw, i) => b.wire(sw, 'out', links[i], 'cv'));
  // the patch points (the comment above): the odd and even CV inputs, the CV mute buttons
  const oddCv = b.add('mixer', 0, 1, { l1: 1, l2: 0.05, l3: 0, l4: 0 });
  const evenCv = b.add('mixer', 0, 2, { l1: 1, l2: 0.05, l3: 0, l4: 0 });
  b.wire(oddCv, 'out', leftSrc, 'in');
  b.wire(evenCv, 'out', leftSrc, 'in');
  const cvMutes = chs.map((c, i) => {
    const m = b.add('select', c.col, 0.6, { count: 2, pos: 2 });
    b.wire(i % 2 === 0 ? oddCv : evenCv, 'out', m, 'in2');
    b.wire(m, 'out', c.pw, 'in');
    return m;
  });
  // the audio input
  const drive = b.add('shape', dual.col, 3, { drive: 3, mode: 0, level: 0.8 });
  const ainV = b.add('vca', 0, 11, { gain: 1 });
  b.wire(drive, 'out', ainV, 'in');
  b.wire(dotDual, 'out', ainV, 'cv');
  b.wire(ainV, 'out', dual.bp, 'in');
  b.wire(ainV, 'out', chs[1].mod, 'in1');
  chs.forEach((c, i) => {
    b.nest(`${i + 1} ${c.name}`, c.col, 0, [...c.members, cvMutes[i], ...(i === 1 ? [drive] : [])]);
    b.nestInput('power', c.node, 'in');
    b.nestOutput('out', c.vca, 'out');
  });
  b.input('keys', map, 'keys');
  // (the jacks in Meridian 8 XL's order)
  chs.forEach((c, i) => b.input(`gate ${i + 1}`, c.mute, 'in2', [leftSrc, 'in'], ...(i === 2 ? [[sysStrike, 'trig'] as [number, string]] : [])));
  b.input('odd cv', oddCv, 'in1', [evenCv, 'in2']);
  b.input('even cv', evenCv, 'in1', [oddCv, 'in2']);
  b.input('touch', leftV, 'cv', [tOut, 'cv'], [tIn, 'cv']);
  b.input('audio', drive, 'in');
  b.output('l', L, 'out');
  b.output('r', R, 'out');
  chs.forEach((c, i) => b.output(`${i + 1}`, c.vca, 'out'));
  chs.forEach((c, i) => {
    b.param('main', c.s1[0], c.s1[1], { head: `${i + 1} ${c.name}`, ...(i % 3 === 0 ? { col: true } : {}) });
    b.param('secondary', c.s2[0], c.s2[1]);
    b.param('decay', c.env, 'd');
    b.param('release', c.env, 'r');
    b.param('volume', c.vca, 'gain');
    b.param('mod', c.mod, 'pos');
    b.param('mute', c.mute, 'pos');
    b.param('cv mute', cvMutes[i], 'pos');
  });
  buttons.forEach((sw, i) => b.param(i < 7 ? `${i + 1}-${i + 2}` : i === 7 ? '8>1' : '1>8', sw, 'pos', i === 0 ? { col: true, head: 'link' } : {}));
  b.param('drive', L, 'drive', { head: 'out' });
  b.param('main volume', L, 'level');
  b.param('out', scope, 'view');
  meridianR.id = R;
});
// the drive and the main volume are both saturators' drive and level (a row's `also`); the buttons' positions named as in
// Meridian 8 XL
{
  const d = defs.find((x) => x.name === 'Meridian 8')!;
  const names: Record<string, string[]> = { mod: ['up', 'down'], mute: ['mute', 'on'], 'cv mute': ['mute', 'on'] };
  for (const list of [d.params, ...(d.assemblies ?? []).map((n) => n.params)])
    for (const r of list) {
      if (r.label === 'main volume') r.also = [{ module: meridianR.id, param: 'level' }];
      if (r.label === 'drive') r.also = [{ module: meridianR.id, param: 'drive' }];
      const n = names[r.label] ?? (/^(\d-\d|\d>\d)$/.test(r.label) ? ['off', 'on'] : undefined);
      if (n) r.names = n;
    }
}

// Perun 4, after the Erica Synths PERKONS HD-01 (the manual's voice tables and Sound On Sound's review): four drum voices
// with the same eight controls each: TUNE, DECAY, PARAM 1 / 2 (one algorithm per voice here: 1 the FOLD DRUM, a sine with
// a pitch drop (param 1) through a wavefolder (param 2); 2 the WAVETABLE DRUM (wave, table); 3 the RESONANT SNARE, a sine
// body crossfaded with noise (noise, tone = the noise's color); 4 the NOISE HAT, noise crossfaded with a pulse stack of
// two squares (the mix, the second square's pitch); phase modulation, tried for 2 and 4, cost 8 points), then the filter without
// resonance (CUTOFF, MODE from low pass to high pass), the overdrive (DRIVE), the FX send and the LEVEL. A Drum map row per
// voice (the white keys from F3); its velocity is the hit's height (a pin on the envelope's l1): the sequencer's accent.
// The sends feed the BBD-style delay (TIME, FEEDBACK; its LFO bends the time), the delay returns into the mix, the mix into
// the master compressor (COMP = threshold, MASTER = make-up gain). The global LFO reaches only the delay time (into the
// four tunings it read 8 points more: an oscillator with a moving pitch costs more).
asm('Perun 4', 'Drums', (b) => {
  const map = b.add('drummap', 0, 0, Object.fromEntries(PLATE_KEYS[1].map((n, r) => [`n${r + 1}`, n])));
  b.module(map).names = ['VOICE 1', 'VOICE 2', 'VOICE 3', 'VOICE 4', 'ROW 5', 'ROW 6', 'ROW 7', 'ROW 8'];
  const lfo = b.add('lfo', 0, 1, { wave: 0, rate: 0.3, depth: 1 });
  const toTime = b.add('scale', 0, 2, { gain: 0.02, offset: 0 });
  const mix = b.add('mixer', 5, 0, { l1: 0.9, l2: 0.7, l3: 0.7, l4: 0.5 });
  const send = b.add('mixer', 5, 1, { l1: 0, l2: 0.2, l3: 0.3, l4: 0.15 });
  const dly = b.add('delay', 6, 1, { time: 300, fb: 0.35, mix: 1 }, { p1: 'time' });
  const comp = b.add('dyn', 6, 0, { thresh: -14, ratio: 3, attack: 0.005, release: 0.15, gain: 3 });
  const scope = b.add('scope', 7, 0, { time: 16 });
  b.wire(lfo, 'out', toTime, 'in');
  b.wire(toTime, 'out', dly, 'p1');
  b.wire(send, 'out', dly, 'in');
  b.wire(mix, 'out', comp, 'in');
  b.wire(dly, 'out', comp, 'in');
  b.wire(comp, 'out', scope, 'a');
  type V = { env: number; vca: number; flt: number; drive: number; tune: [number, string]; p1: [number, string]; p2: [number, string]; members: number[] };
  const voice = (i: number, decay: number, cutoff: number, morph: number, build: (col: number, env: number, vca: number) => Omit<V, 'env' | 'vca' | 'flt' | 'drive' | 'members'> & { members: number[] }): V => {
    const col = 1 + i;
    const env = b.add('env', col, 0, { l1: 0, r1: 0.001, l2: 0, r2: decay, l3: 0, r3: 0.001, l4: 0, r4: 0.001 }, { p1: 'l1' });
    const vca = b.add('vca', col, 4, { gain: 1 });
    const flt = b.add('filter', col, 5, { cutoff, res: 0, morph });
    const drive = b.add('shape', col, 6, { drive: 1.5, mode: 0, level: 0.8 });
    b.wire(map, `g${i + 1}`, env, 'gate');
    b.wire(map, `v${i + 1}`, env, 'p1');
    b.wire(env, 'env', vca, 'cv');
    b.wire(vca, 'out', flt, 'in');
    b.wire(flt, 'mix', drive, 'in');
    b.wire(drive, 'out', mix, `in${i + 1}`);
    b.wire(drive, 'out', send, `in${i + 1}`);
    const v = build(col, env, vca);
    return { env, vca, flt, drive, ...v, members: [env, ...v.members, vca, flt, drive] };
  };
  const voices: V[] = [
    // 1 FOLD DRUM: a sine, its own fast pitch envelope (param 1 = the drop), a wavefolder (param 2)
    voice(0, 0.45, 9000, 0, (col, env, vca) => {
      const osc = b.add('osc', col, 1, { wave: 0, coarse: -27, level: 1 });
      const penv = b.add('env', col, 2, { l1: 1, r1: 0.001, l2: 0, r2: 0.05, l3: 0, r3: 0.001, l4: 0, r4: 0.001 });
      const drop = b.add('scale', col, 3, { gain: 2, offset: 0 });
      const fold = b.add('shape', col, 3.5, { drive: 1.2, mode: 2, level: 0.9 });
      b.wire(map, 'g1', penv, 'gate');
      b.wire(penv, 'env', drop, 'in');
      b.wire(drop, 'out', osc, 'pitch');
      b.wire(osc, 'out', fold, 'in');
      b.wire(fold, 'out', vca, 'in');
      return { members: [osc, penv, drop, fold], tune: [osc, 'coarse'], p1: [drop, 'gain'], p2: [fold, 'drive'] };
    }),
    // 2 WAVETABLE DRUM: a wavetable oscillator with a little pitch drop (param 1 = the wave, param 2 = the table)
    voice(1, 0.3, 7000, 0, (col, env, vca) => {
      const wt = b.add('wavetable', col, 1, { bank: 1, pos: 0.3, coarse: -12, level: 1 });
      const drop = b.add('scale', col, 3, { gain: 0.4, offset: 0 });
      b.wire(env, 'env', drop, 'in');
      b.wire(drop, 'out', wt, 'pitch');
      b.wire(wt, 'out', vca, 'in');
      return { members: [wt, drop], tune: [wt, 'coarse'], p1: [wt, 'pos'], p2: [wt, 'bank'] };
    }),
    // 3 RESONANT SNARE: a sine body and noise, crossfaded (param 1), the noise's color (param 2)
    voice(2, 0.18, 250, 1, (col, env, vca) => {
      const body = b.add('osc', col, 1, { wave: 0, coarse: -8, level: 0.9 });
      const nz = b.add('noise', col, 2, { level: 1, color: 0 });
      const xf = b.add('xfade', col, 3, { mix: 0.6 });
      b.wire(body, 'out', xf, 'a');
      b.wire(nz, 'out', xf, 'b');
      b.wire(xf, 'out', vca, 'in');
      return { members: [body, nz, xf], tune: [body, 'coarse'], p1: [xf, 'mix'], p2: [nz, 'color'] };
    }),
    // 4 NOISE HAT: noise crossfaded with a pulse stack, two squares (param 1 = the mix, param 2 = the second square's pitch)
    voice(3, 0.06, 6000, 1, (col, env, vca) => {
      const sq = b.add('osc', col, 1, { wave: 3, coarse: 31, pw: 0.3, level: 0.6 });
      const sq2 = b.add('osc', col, 2, { wave: 3, coarse: 37, fine: 40, pw: 0.4, level: 0.6 });
      const nz = b.add('noise', col, 2.5, { level: 1, color: 0 });
      const xf = b.add('xfade', col, 3, { mix: 0.5 });
      b.wire(sq, 'out', xf, 'a');
      b.wire(sq2, 'out', xf, 'a');
      b.wire(nz, 'out', xf, 'b');
      b.wire(xf, 'out', vca, 'in');
      return { members: [sq, sq2, nz, xf], tune: [sq, 'coarse'], p1: [xf, 'mix'], p2: [sq2, 'coarse'] };
    }),
  ];
  voices.forEach((v, i) => b.nest(`voice ${i + 1}`, 1 + i, 0, v.members));
  voices.forEach((v) => {
    b.nestInput('gate', v.env, 'gate');
    b.nestInput('accent', v.env, 'p1');
    b.nestOutput('out', v.drive, 'out');
  });
  b.input('keys', map, 'keys');
  b.output('out', comp, 'out');
  voices.forEach((v, i) => {
    b.param('tune', v.tune[0], v.tune[1], { head: `voice ${i + 1}`, col: true });
    b.param('decay', v.env, 'r2');
    b.param('param 1', v.p1[0], v.p1[1]);
    b.param('param 2', v.p2[0], v.p2[1]);
    b.param('cutoff', v.flt, 'cutoff');
    b.param('mode', v.flt, 'morph');
    b.param('drive', v.drive, 'drive');
    b.param('send', send, `l${i + 1}`);
    b.param('level', mix, `l${i + 1}`);
  });
  b.param('time', dly, 'time', { col: true, head: 'delay' });
  b.param('feedback', dly, 'fb');
  b.param('lfo → time', toTime, 'gain');
  b.param('lfo rate', lfo, 'rate', { head: 'lfo' });
  b.param('lfo wave', lfo, 'wave');
  b.param('comp', comp, 'thresh', { head: 'master' });
  b.param('master', comp, 'gain');
  b.param('out', scope, 'view', { col: true });
});

// Spokes 6, after the Elektron Model:Cycles (its user manual's track parameters, the reviews' account of the machines):
// six tracks of FM voices, one machine each, with the original's six synthesis controls on every track: PITCH (an
// offset in octaves on every oscillator of the voice), DECAY (the amp envelope), COLOR, SHAPE, SWEEP and CONTOUR, which
// do a different thing per machine (Elektron does not publish the engines; these follow what the manual and the reviews
// say each one does), then VOLUME and the DELAY and REVERB sends. 1 KICK: a sine carrier phase-modulated by a sine
// (color = the index, shape = the modulator's interval), a pitch envelope (sweep = its depth, contour = its time).
// 2 SNARE: a phase-modulated body (color = the inharmonic index) and a noise burst (shape = the noise level, contour =
// its decay), the amp envelope sweeping the pitch (sweep). 3 METAL: a square phase-modulated by a sine at an inharmonic
// interval (color = the interval, contour = the index) through a high pass (shape = the cutoff) the envelope opens
// (sweep). 4 PERC: an FM pair whose index has its own envelope (color = the index, shape = the ratio, contour = the
// index's decay: ringing to damped), sweep = the pitch drop. A Drum map row each (the white keys from F3); the velocity
// is the hit's height (a pin on the amp envelope's l1): a Steps accent is the original's PUNCH. 5 TONE: a two-operator
// FM voice on its own keys (color = the ratio, shape = the index, sweep = noise into the carrier's phase for grit,
// contour = the index's decay). 6 CHORD: three saws on its own keys (shape = the chord's middle note in semitones, 3
// minor, 4 major, 5 sus4; color = the top note, 7 a fifth, 10 a minor seventh), a low pass (sweep), the attack
// (contour). The sends feed one delay (time, feedback) and one reverb (size, tone); both return into the mix, which
// goes through the master saturator (dist, the original's VOLUME + DIST past 60) to the output.
asm('Spokes 6', 'Drums', (b) => {
  const map = b.add('drummap', 0, 0, Object.fromEntries(PLATE_KEYS[1].map((n, r) => [`n${r + 1}`, n])));
  b.module(map).names = ['KICK', 'SNARE', 'METAL', 'PERC', 'ROW 5', 'ROW 6', 'ROW 7', 'ROW 8'];
  const mixA = b.add('mixer', 7, 0, { l1: 0.9, l2: 0.85, l3: 0.9, l4: 0.6 });
  const mixB = b.add('mixer', 7, 1, { l1: 0.35, l2: 0.7, l3: 1, l4: 1 });
  const dsA = b.add('mixer', 7, 2, { l1: 0, l2: 0.15, l3: 0.1, l4: 0.3 });
  const dsB = b.add('mixer', 7, 3, { l1: 0.25, l2: 0.2, l3: 1, l4: 0 });
  const dly = b.add('delay', 8, 2, { time: 375, fb: 0.4, mix: 1 });
  const master = b.add('shape', 8, 0, { drive: 1, mode: 0, level: 0.8 });
  const scope = b.add('scope', 9, 0, { time: 16 });
  b.wire(mixA, 'out', mixB, 'in3');
  b.wire(dsA, 'out', dsB, 'in3');
  b.wire(dsB, 'out', dly, 'in');
  b.wire(dly, 'out', mixB, 'in4');
  b.wire(mixB, 'out', master, 'in');
  b.wire(master, 'out', scope, 'a');
  type Row = [number, string];
  type T = { name: string; members: number[]; pitchIn?: number; out: number[]; gate: [number, string][]; rows: Record<'pitch' | 'decay' | 'color' | 'shape' | 'sweep' | 'contour', Row>; mix: [number, string]; ds: [number, string] };
  const tracks: T[] = [];
  /** a track's voice into its mixer, delay send and reverb send inputs (tracks 1..4 on the A mixers, 5 and 6 on the B) */
  const track = (i: number, name: string, make: (col: number) => Omit<T, 'name' | 'mix' | 'ds'>): void => {
    const t = make(1 + i);
    const [mix, ds] = i < 4 ? [mixA, dsA] : [mixB, dsB];
    const n = i < 4 ? i + 1 : i - 3;
    for (const o of t.out) for (const m of [mix, ds]) b.wire(o, 'out', m, `in${n}`);
    tracks.push({ name, ...t, mix: [mix, `l${n}`], ds: [ds, `l${n}`] });
  };
  /** a drum track's amp envelope: a Drum map row's gate, its velocity the height (pin p1 on l1) */
  const ampEnv = (col: number, r: number, decay: number): number => {
    const env = b.add('env', col, 0, { l1: 0, r1: 0.001, l2: 0, r2: decay, l3: 0, r3: 0.001, l4: 0, r4: 0.001 }, { p1: 'l1' });
    b.wire(map, `g${r}`, env, 'gate');
    b.wire(map, `v${r}`, env, 'p1');
    return env;
  };
  // 1 KICK
  track(0, 'kick', (col) => {
    const env = ampEnv(col, 1, 0.45);
    const penv = b.add('adsr', col, 1, { a: 0.001, d: 0.05, s: 0, r: 0.08 });
    const sweep = b.add('scale', col, 2, { gain: 2.5, offset: -2.25 });
    const car = b.add('osc', col, 3, { wave: 0, coarse: 0, pm: 0.4, level: 1 });
    const op = b.add('osc', col, 3.5, { wave: 0, coarse: 12, level: 1 });
    const vca = b.add('vca', col, 4, { gain: 1 });
    b.wire(map, 'g1', penv, 'gate');
    b.wire(penv, 'env', sweep, 'in');
    b.wire(sweep, 'out', car, 'pitch');
    b.wire(sweep, 'out', op, 'pitch');
    b.wire(op, 'out', car, 'pm');
    b.wire(car, 'out', vca, 'in');
    b.wire(env, 'env', vca, 'cv');
    return { members: [env, penv, sweep, car, op, vca], out: [vca], gate: [[env, 'gate'], [penv, 'gate']], rows: { pitch: [sweep, 'offset'], decay: [env, 'r2'], color: [car, 'pm'], shape: [op, 'coarse'], sweep: [sweep, 'gain'], contour: [penv, 'd'] } };
  });
  // 2 SNARE
  track(1, 'snare', (col) => {
    const env = ampEnv(col, 2, 0.16);
    const sweep = b.add('scale', col, 1, { gain: 0.5, offset: -0.75 });
    const body = b.add('osc', col, 2, { wave: 0, coarse: 0, level: 0.8 });
    const vca = b.add('vca', col, 3, { gain: 1 });
    const nz = b.add('noise', col, 3.5, { level: 0.8, color: 0.3 });
    const nenv = b.add('adsr', col, 4, { a: 0.001, d: 0.12, s: 0, r: 0.15 });
    const nvca = b.add('vca', col, 4.5, { gain: 1 });
    b.wire(env, 'env', sweep, 'in');
    b.wire(sweep, 'out', body, 'pitch');
    b.wire(body, 'out', vca, 'in');
    b.wire(env, 'env', vca, 'cv');
    b.wire(map, 'g2', nenv, 'gate');
    b.wire(nz, 'out', nvca, 'in');
    b.wire(nenv, 'env', nvca, 'cv');
    return { members: [env, sweep, body, vca, nz, nenv, nvca], out: [vca, nvca], gate: [[env, 'gate'], [nenv, 'gate']], rows: { pitch: [sweep, 'offset'], decay: [env, 'r2'], color: [nz, 'color'], shape: [nz, 'level'], sweep: [sweep, 'gain'], contour: [nenv, 'd'] } };
  });
  // 3 METAL
  track(2, 'metal', (col) => {
    const env = ampEnv(col, 3, 0.12);
    const sq1 = b.add('osc', col, 2, { wave: 3, coarse: 30, pw: 0.5, level: 0.8 });
    const sq2 = b.add('osc', col, 2.5, { wave: 3, coarse: 37, fine: 35, pw: 0.4, level: 0.8 });
    const open = b.add('scale', col, 3, { gain: 1, offset: 0 });
    const hp = b.add('filter', col, 3.5, { cutoff: 2500, res: 0.1, cvamt: 2 });
    const vca = b.add('vca', col, 4, { gain: 1 });
    b.wire(env, 'env', open, 'in');
    b.wire(open, 'out', hp, 'cv');
    b.wire(sq1, 'out', hp, 'in');
    b.wire(sq2, 'out', hp, 'in');
    b.wire(hp, 'hp', vca, 'in');
    b.wire(env, 'env', vca, 'cv');
    return { members: [env, sq1, sq2, open, hp, vca], out: [vca], gate: [[env, 'gate']], rows: { pitch: [sq1, 'coarse'], decay: [env, 'r2'], color: [sq2, 'coarse'], shape: [hp, 'cutoff'], sweep: [open, 'gain'], contour: [hp, 'res'] } };
  });
  // 4 PERC
  track(3, 'perc', (col) => {
    const env = ampEnv(col, 4, 0.25);
    const sweep = b.add('scale', col, 1, { gain: 0.3, offset: -0.5 });
    const ienv = b.add('adsr', col, 1.5, { a: 0.001, d: 0.08, s: 0, r: 0.1 });
    const car = b.add('osc', col, 2, { wave: 0, coarse: 0, pm: 2.5, level: 1 });
    const op = b.add('osc', col, 2.5, { wave: 0, coarse: 19, level: 1 });
    const ivca = b.add('vca', col, 3, { gain: 1 });
    const vca = b.add('vca', col, 4, { gain: 1 });
    b.wire(map, 'g4', ienv, 'gate');
    b.wire(env, 'env', sweep, 'in');
    b.wire(sweep, 'out', car, 'pitch');
    b.wire(sweep, 'out', op, 'pitch');
    b.wire(op, 'out', ivca, 'in');
    b.wire(ienv, 'env', ivca, 'cv');
    b.wire(ivca, 'out', car, 'pm');
    b.wire(car, 'out', vca, 'in');
    b.wire(env, 'env', vca, 'cv');
    return { members: [env, sweep, ienv, car, op, ivca, vca], out: [vca], gate: [[env, 'gate'], [ienv, 'gate']], rows: { pitch: [sweep, 'offset'], decay: [env, 'r2'], color: [car, 'pm'], shape: [op, 'coarse'], sweep: [sweep, 'gain'], contour: [ienv, 'd'] } };
  });
  // 5 TONE: its own pitch and gate (a Steps track's)
  track(4, 'tone', (col) => {
    const pitch = b.add('scale', col, 0, { gain: 1, offset: 0 });
    const env = b.add('adsr', col, 1, { a: 0.002, d: 0.5, s: 0, r: 0.3 });
    const ienv = b.add('adsr', col, 1.5, { a: 0.001, d: 0.3, s: 0, r: 0.3 });
    const op = b.add('osc', col, 2, { wave: 0, coarse: 12, level: 1 });
    const nz = b.add('noise', col, 2.5, { level: 0, color: 0 });
    const ivca = b.add('vca', col, 3, { gain: 1 });
    const car = b.add('osc', col, 3.5, { wave: 0, coarse: 0, pm: 1.5, level: 1 });
    const vca = b.add('vca', col, 4, { gain: 1 });
    b.wire(pitch, 'out', op, 'pitch');
    b.wire(pitch, 'out', car, 'pitch');
    b.wire(op, 'out', ivca, 'in');
    b.wire(nz, 'out', ivca, 'in');
    b.wire(ienv, 'env', ivca, 'cv');
    b.wire(ivca, 'out', car, 'pm');
    b.wire(car, 'out', vca, 'in');
    b.wire(env, 'env', vca, 'cv');
    return { pitchIn: pitch, members: [pitch, env, ienv, op, nz, ivca, car, vca], out: [vca], gate: [[env, 'gate'], [ienv, 'gate']], rows: { pitch: [pitch, 'offset'], decay: [env, 'd'], color: [op, 'coarse'], shape: [car, 'pm'], sweep: [nz, 'level'], contour: [ienv, 'd'] } };
  });
  // 6 CHORD: its own pitch and gate (a Steps track's), a stacked saw and the chord's middle note
  track(5, 'chord', (col) => {
    const pitch = b.add('scale', col, 0, { gain: 1, offset: 0 });
    const env = b.add('adsr', col, 1, { a: 0.005, d: 0.8, s: 0, r: 0.4 });
    const o1 = b.add('osc', col, 2, { wave: 2, coarse: 0, stack: 2, level: 0.5 });
    const o2 = b.add('osc', col, 2.5, { wave: 2, coarse: 3, fine: 4, level: 0.3 });
    const lp = b.add('filter', col, 3, { cutoff: 2000, res: 0.2 });
    const vca = b.add('vca', col, 4, { gain: 1 });
    for (const o of [o1, o2]) {
      b.wire(pitch, 'out', o, 'pitch');
      b.wire(o, 'out', lp, 'in');
    }
    b.wire(lp, 'lp24', vca, 'in');
    b.wire(env, 'env', vca, 'cv');
    return { pitchIn: pitch, members: [pitch, env, o1, o2, lp, vca], out: [vca], gate: [[env, 'gate']], rows: { pitch: [pitch, 'offset'], decay: [env, 'd'], color: [o1, 'stack'], shape: [o2, 'coarse'], sweep: [lp, 'cutoff'], contour: [env, 'a'] } };
  });
  tracks.forEach((t, i) => b.nest(`${i + 1} ${t.name}`, 1 + i, 0, t.members));
  tracks.forEach((t, i) => {
    // (the tone and chord tracks' pitch and gate are the engine's own inputs: they show on their cards as those)
    if (i < 4) {
      b.nestInput('gate', ...t.gate[0], ...t.gate.slice(1));
      b.nestInput('accent', t.gate[0][0], 'p1');
    }
    b.nestOutput('out', t.out[0], 'out');
  });
  b.input('keys', map, 'keys');
  b.input('tone pitch', tracks[4].pitchIn!, 'in');
  b.input('tone gate', ...tracks[4].gate[0], ...tracks[4].gate.slice(1));
  b.input('chord pitch', tracks[5].pitchIn!, 'in');
  b.input('chord gate', ...tracks[5].gate[0], ...tracks[5].gate.slice(1));
  b.output('out', master, 'out');
  tracks.forEach((t, i) => {
    const r = t.rows;
    b.param('pitch', ...r.pitch, { head: `${i + 1} ${t.name}`, ...(i % 2 === 0 ? { col: true } : {}) });
    b.param('decay', ...r.decay);
    b.param('color', ...r.color);
    b.param('shape', ...r.shape);
    b.param('sweep', ...r.sweep);
    b.param('contour', ...r.contour);
    b.param('volume', ...t.mix);
    b.param('delay', ...t.ds);
  });
  b.param('time', dly, 'time', { col: true, head: 'delay' });
  b.param('feedback', dly, 'fb');
  b.param('dist', master, 'drive', { head: 'master' });
  b.param('master', master, 'level');
  b.param('out', scope, 'view', { col: true });
});

// Verona Drum 1, after the Vermona DRM1 MKIV (#613; its user manual, "Sound Generation" and "The instrument channels",
// pages 10 to 18; "MIDI Functions", pages 19 and 20). All eight instrument channels, each with every knob of its panel and
// its own signal flow (scripts/verona-voices.ts): KICK, DRUM 1, DRUM 2, MULTI, SNARE, HI HAT 1, HI HAT 2, CLAP, and each
// channel's PAN and VOLUME; MASTER controls both output amplifiers. Each channel has its own noise source; NOISE COLOR is
// on the clap, as on the original. The Drum map's eight rows are the eight TRIG buttons in the panel's order, on the white
// keys from F3; a hi-hat's row plays it open or closed by its TRIG switch (the original's TRIG button mode). A second Drum
// map plays both hi-hats closed whatever TRIG says, as the original's second MIDI note per hi-hat (rows HH 1 CL and HH 2
// CL, on G4 and A4); both maps take the same keys, so one PATTERN track plays all ten rows. A row's velocity is the
// channel's level, as the DRM1's MIDI velocity. Built in the 1.15 order first (kick, drum 1, multi, snare, hi hat 1, clap),
// then DRUM 2 and HI HAT 2, so a user preset of the six-channel card keeps each channel's values (preset-maps.ts).
asm('Verona Drum 1', 'Drums', (b) => {
  const map = b.add('drummap', 0, 0, Object.fromEntries(PLATE_KEYS[1].map((n, r) => [`n${r + 1}`, n])));
  b.module(map).names = ['KICK', 'DRUM 1', 'DRUM 2', 'MULTI', 'SNARE', 'HI HAT 1', 'HI HAT 2', 'CLAP'];
  const master = b.add('macro', 10, 0, { value: 0.7 });   // (MASTER is the level row, #448)
  // (every Noise starts from the same seed, so one white noise for the kick, the snare and the hi-hats plays what one each
  // would, bit for bit; the clap has its own for its NOISE COLOR)
  const noise = sharedNoise(b, 0, 2);
  /** heading, column, its voice, its pan */
  const built: [string, number, Voice, number][] = [
    ['kick', 1, kick(b, 1, noise), 0],
    ['drum 1', 2, drum(b, 2, { hz: DRUM1_HZ, fm: DRUM1_FM, coarse: -17, decay: 0.35 }), -0.35],
    ['multi', 4, multi(b, 4), 0.25],
    ['snare', 5, snare(b, 5, noise), 0],
    ['hi hat 1', 6, hihat(b, 6, noise, { trig: 1 }), -0.2],
    ['clap', 8, clap(b, 8, ownNoise, { color: true }), 0.1],
    ['drum 2', 3, drum(b, 3, { hz: DRUM2_HZ, fm: DRUM2_FM, coarse: -7, decay: 0.25 }), 0.35],
    ['hi hat 2', 7, hihat(b, 7, noise, { trig: 1, pitch: 27 }), 0.3],
  ];
  const channels = [...built].sort((x, y) => x[1] - y[1]);   // (the panel's order: the Drum map's rows, the card)
  const outL = b.add('vca', 10, 1, { gain: 1 });
  const outR = b.add('vca', 10, 2, { gain: 1 });
  b.wire(master, 'out', outL, 'cv');
  b.wire(master, 'out', outR, 'cv');
  const pans = channels.map(([, col, , pan]) => b.add('pan', col, 6, { pan }));
  channels.forEach(([name, col, v], i) => {
    const r = i + 1;
    for (const [m, port] of v.gate) b.wire(map, `g${r}`, m, port);
    b.wire(map, `v${r}`, v.vel[0], v.vel[1]);
    b.wire(v.out[0], v.out[1], pans[i], 'in');
    b.wire(pans[i], 'l', outL, 'in');
    b.wire(pans[i], 'r', outR, 'in');
    b.nest(name, col, 0, [...v.members, pans[i]]);
  });
  // the closed hi-hats' rows, whatever the channels' TRIG says
  const closed = b.add('drummap', 0, 1, { n1: 67, n2: 69, n3: 0, n4: 0, n5: 0, n6: 0, n7: 0, n8: 0 });
  b.module(closed).names = ['HH 1 CL', 'HH 2 CL', '-', '-', '-', '-', '-', '-'];
  channels.filter(([, , v]) => v.closed).forEach(([, , v], k) => {
    for (const [m, port] of v.closed!) b.wire(closed, `g${k + 1}`, m, port);
    b.wire(closed, `v${k + 1}`, v.closedVel![0], v.closedVel![1]);
  });
  channels.forEach(([, , v]) => {
    const [first, ...also] = v.gate;
    b.nestInput('gate', first[0], first[1], ...also);
    if (v.closed) {
      const [c0, ...cAlso] = v.closed;
      b.nestInput('closed', c0[0], c0[1], ...cAlso);
    }
    b.nestInput('velocity', v.vel[0], v.vel[1]);
    b.nestOutput('out', v.out[0], v.out[1]);
  });
  b.input('keys', map, 'keys', [closed, 'keys']);
  b.output('l', outL, 'out');
  b.output('r', outR, 'out');
  channels.forEach(([name, , v], i) => {
    v.rows.forEach(([label, m, param], k) => b.param(label, m, param, k === 0 ? { head: name, ...(i === 3 || i === 5 || i === 7 ? { col: true } : {}) } : {}));
    b.param('pan', pans[i], 'pan');
    b.param('volume', v.out[0], 'gain');
  });
  b.param('master', master, 'value', { head: 'master' });
});
namePositions('Verona Drum 1', { trig: TRIG_NAMES });

// Shush 101, after the Roland SH-101 (its service notes, Nov. 1982: page 1 the specifications, page 2 the block diagram,
// page 5 the bender board, page 7 the main circuit; its owner's manual, pages 29 and 31; issues #869, #976): one voice,
// legato, the panel left to right. The switches are Selectors:
//  - MODULATOR: the LFO's triangle (`out`) and square (`pulse`, the same cycle); RANDOM is the noise sampled at each cycle
//    (the CPU's random voltage, clocked by the LFO). WAVEFORM picks triangle, square, random or noise; the selected wave
//    feeds VCO MOD and VCF MOD. The square is also the `arp clock` output: the factory patch's Arpeggiator steps on it, as
//    the SH-101's arpeggiator steps on the LFO's clock. MOD SYNC (#956) is the LFO's `sync`: TEMPO runs it on the FM-1's
//    clock (its `bpm` at TEMPO: the global or the patch's tempo, or MIDI clock, transport running or not), one cycle per
//    DIVISION, so the arpeggiator follows the tempo as the SH-101's follows its external clock; FREE runs it at RATE.
//  - RANGE 16' .. 2' adds octaves to the VCO's pitch (not to KYBD, which reads the key's pitch after the portamento).
//  - The SUB OSC is a second oscillator on the VCO's pitch, phase locked to it. SUB MODE (1 OCT DOWN square, 2 OCT DOWN
//    square, 2 OCT DOWN 25 % pulse) moves its coarse tune through pin 1 (x 96 st x 0.125: -1 = 12 st lower) and, at the
//    third position, its pulse width through pin 2 (x 0.9 x -0.2778: 0.5 -> 0.25).
//  - PWM source ENV / MAN / LFO (the LFO's triangle made 0..1), times the PW slider, narrows the pulse from 50 % (0) toward
//    5 % (1) through the oscillator's pin (x 0.9 x -0.5).
//  - PORTAMENTO (0..5 s) ON / OFF / AUTO moves the Slew limiter's time through its pin: ON 0 (the time as set), OFF -1
//    (the shortest), AUTO the key's legato gate - 1 (it glides only on legato notes).
//  - ENV TRIGGER: GATE+TRIG restarts the envelope on every new key, legato too (the key's gate with its one-sample trig
//    taken out through a Logic xor); GATE only on a new phrase; LFO on the LFO's square while a key is held. It sets the
//    note priority too, as the SH-101's does (owner's manual p. 29; service notes p. 3, KEYBOARD READ): GATE+TRIG plays
//    the last key held, GATE and LFO the lowest. Its second and third positions' gates go into the Voicing's priority
//    input (#976, format 61), whose own setting is last.
//  - VCA: the envelope or the key's gate.
// The ADSR's `long` setting is on, so decay and release reach the specification's 10 s. The ladder's cvamt is 1: ENV,
// MOD, KYBD (0..100 % of the key's pitch), the bender and the lever's LFO each reach the cutoff through their own amount,
// in octaves. BENDER: Main's bend into `bend`. The key's pitch carries Main's 2 semitones of bend in every patch; here a
// fixed -2 semitones of the same bend goes in before the portamento and cancels them, so the bend reaches the VCO only
// through BEND VCO, 0 .. 1 octave as the SH-101's VCO Bend Sens (owner's manual p. 31: max. 1200 cents), and not the key
// pitch KYBD reads (the SH-101 adds its bend at the VCO, service notes p. 5). LFO MOD: Main's mod into `wheel` opens the
// LFO's triangle into the VCO and the VCF at one depth in octaves. The SH-101 feeds its one ~LFO MOD wire to the VCO
// through 150k into a 100k summer (0.667 octave a volt, at 1 V an octave) and to the VCF through 220k into a 33k summer
// whose key follow comes in through 150k at 100 % (0.682 octave a volt): the same depth within 2.3 % (service notes pp.
// 5 and 7: R2, R3, R184, R192, R193), so one depth matches it. TUNE moves the
// three oscillators' fine tune (one row, `also`). Left out (the FM-1 has its own): the arpeggiator and the sequencer (the
// patch's Arpeggiator and PATTERN track), TRANSPOSE (the OCT buttons), the external clock (MOD SYNC's TEMPO is the FM-1's
// clock instead) and the CV / gate jacks.
asm('Shush 101', 'Voices', (b) => {
  const part = b.add('alloc', 0, 2, { voices: 1, legato: 2, priority: 0 });
  const porta = b.add('glide', 1, 2, { time: 0.15 }, { p1: 'time', att: [1, 1] });
  const portaMode = b.add('select', 1, 3, { count: 3, pos: 2, v1: 0, v2: -1, v3: -1, fade: 0 });
  b.wire(part, 'pitch', porta, 'in');
  b.wire(part, 'legato', portaMode, 'in3');
  b.wire(portaMode, 'out', porta, 'p1');
  const range = b.add('select', 2, 3, { count: 4, pos: 2, v1: -1, v2: 0, v3: 1, v4: 2, fade: 0 });
  // the VCO's pitch: one sum (an Attenuverter at gain 1) of the glided key, RANGE, VCO MOD, the lever's LFO and the bender
  const vcoPitch = b.add('scale', 2, 2, { gain: 1, offset: 0 });
  b.wire(porta, 'out', vcoPitch, 'in');
  b.wire(range, 'out', vcoPitch, 'in');
  const pulse = b.add('osc', 3, 0, { wave: 3, pw: 0.5, level: 1, analog: 1 }, { p1: 'pw', att: [-0.5, 1] });
  const saw = b.add('osc', 3, 1, { wave: 2, level: 1, analog: 1 });
  const sub = b.add('osc', 3, 2, { wave: 3, pw: 0.5, coarse: -12, level: 1, analog: 1 }, { p1: 'coarse', p2: 'pw', att: [0.125, -0.2778] });
  const subMode = b.add('select', 2, 4, { count: 3, pos: 1, v1: 0, v2: -1, v3: -1, fade: 0 });
  b.wire(subMode, 'out', sub, 'p1');
  b.wire(subMode, 'g3', sub, 'p2');
  for (const o of [pulse, saw, sub]) b.wire(vcoPitch, 'out', o, 'pitch');
  const noise = b.add('noise', 3, 3, { level: 1, color: 0 });
  const lfo = b.add('lfo', 0, 0, { wave: 1, rate: 3, depth: 1, sync: 1, div: 1, bpm: LFO_TEMPO });
  const random = b.add('sh', 0, 1, { mode: 0 });
  b.wire(noise, 'out', random, 'in');
  b.wire(lfo, 'pulse', random, 'clock');
  const lfoWave = b.add('select', 1, 0, { count: 4, pos: 1, fade: 0 });
  b.wire(lfo, 'out', lfoWave, 'in1');
  b.wire(lfo, 'pulse', lfoWave, 'in2');
  b.wire(random, 'out', lfoWave, 'in3');
  b.wire(noise, 'out', lfoWave, 'in4');
  const vcoMod = b.add('scale', 2, 0, { gain: 0, offset: 0 });
  b.wire(lfoWave, 'out', vcoMod, 'in');
  b.wire(vcoMod, 'out', vcoPitch, 'in');
  const env = b.add('adsr', 5, 2, { a: 0.003, d: 0.25, s: 0.4, r: 0.1, long: 1 });
  const lfoUni = b.add('scale', 1, 1, { gain: 0.5, offset: 0.5 });
  b.wire(lfo, 'out', lfoUni, 'in');
  const pwmSrc = b.add('select', 2, 1, { count: 3, pos: 2, v1: 0, v2: 1, v3: 0, fade: 0 });
  b.wire(env, 'env', pwmSrc, 'in1');
  b.wire(lfoUni, 'out', pwmSrc, 'in3');
  const pwm = b.add('scale', 3, 4, { gain: 0, offset: 0 });
  b.wire(pwmSrc, 'out', pwm, 'in');
  b.wire(pwm, 'out', pulse, 'p1');
  const mixer = b.add('mixer', 4, 1, { l1: 0, l2: 0.6, l3: 0.35, l4: 0 });
  b.wire(pulse, 'out', mixer, 'in1');
  b.wire(saw, 'out', mixer, 'in2');
  b.wire(sub, 'out', mixer, 'in3');
  b.wire(noise, 'out', mixer, 'in4');
  const vcf = b.add('ladder', 5, 0, { cutoff: 500, res: 0.35, cvamt: 1, drive: 1, track: 0, diode: 0 });
  b.wire(mixer, 'out', vcf, 'in');
  const vcfEnv = b.add('scale', 5, 1, { gain: 3, offset: 0 });
  b.wire(env, 'env', vcfEnv, 'in');
  b.wire(vcfEnv, 'out', vcf, 'cv');
  const vcfMod = b.add('scale', 4, 0, { gain: 0, offset: 0 });
  b.wire(lfoWave, 'out', vcfMod, 'in');
  b.wire(vcfMod, 'out', vcf, 'cv');
  const kybd = b.add('scale', 4, 2, { gain: 0.5, offset: 0 });
  b.wire(porta, 'out', kybd, 'in');
  b.wire(kybd, 'out', vcf, 'cv');
  const gateTrig = b.add('logic', 4, 3, { thresh: 0.5 });
  b.wire(part, 'gate', gateTrig, 'a');
  b.wire(part, 'trig', gateTrig, 'b');
  const lfoTrig = b.add('logic', 4, 4, { thresh: 0.5 });
  b.wire(part, 'gate', lfoTrig, 'a');
  b.wire(lfo, 'pulse', lfoTrig, 'b');
  const trigMode = b.add('select', 5, 3, { count: 3, pos: 1, fade: 0 });
  b.wire(gateTrig, 'xor', trigMode, 'in1');
  b.wire(part, 'gate', trigMode, 'in2');
  b.wire(lfoTrig, 'and', trigMode, 'in3');
  b.wire(trigMode, 'out', env, 'gate');
  const vcaMode = b.add('select', 6, 1, { count: 2, pos: 1, fade: 0 });
  b.wire(env, 'env', vcaMode, 'in1');
  b.wire(part, 'gate', vcaMode, 'in2');
  const vca = b.add('vca', 6, 0, { gain: 1 });
  b.wire(vcf, 'lp24', vca, 'in');
  b.wire(vcaMode, 'out', vca, 'cv');
  // BEND VCO: a Mixer's level, 0 .. 1 octave; the Attenuverter takes Main's 2 semitones back out of the key's pitch
  const bendVco = b.add('mixer', 0, 3, { l1: 1 / 6, l2: 0, l3: 0, l4: 0 });
  const bendVcf = b.add('scale', 0, 4, { gain: 0, offset: 0 });
  const bendCancel = b.add('scale', 0, 5, { gain: -1 / 6, offset: 0 });
  b.wire(bendVco, 'out', vcoPitch, 'in');
  b.wire(bendVcf, 'out', vcf, 'cv');
  b.wire(bendCancel, 'out', porta, 'in');
  b.wire(trigMode, 'g2', part, 'priority');
  b.wire(trigMode, 'g3', part, 'priority');
  const lfoMod = b.add('vca', 1, 4, { gain: 0.1 });
  b.wire(lfo, 'out', lfoMod, 'in');
  b.wire(lfoMod, 'out', vcoPitch, 'in');
  b.wire(lfoMod, 'out', vcf, 'cv');
  b.input('keys', part, 'keys');
  b.input('bend', bendVco, 'in1', [bendVcf, 'in'], [bendCancel, 'in']);
  b.input('wheel', lfoMod, 'cv');
  b.output('out', vca, 'out');
  b.output('arp clock', lfo, 'pulse');
  b.param('rate', lfo, 'rate', { head: 'modulator' });
  b.param('waveform', lfoWave, 'pos');
  b.param('mod sync', lfo, 'sync');
  b.param('division', lfo, 'div');
  b.param('vco mod', vcoMod, 'gain', { col: true, head: 'vco' });
  b.param('range', range, 'pos');
  b.param('pw', pwm, 'gain');
  b.param('pwm source', pwmSrc, 'pos');
  b.param('tune', saw, 'fine');
  b.param('pulse', mixer, 'l1', { col: true, head: 'source mixer' });
  b.param('saw', mixer, 'l2');
  b.param('sub osc', mixer, 'l3');
  b.param('sub mode', subMode, 'pos');
  b.param('noise', mixer, 'l4');
  b.param('freq', vcf, 'cutoff', { col: true, head: 'vcf' });
  b.param('res', vcf, 'res');
  b.param('env', vcfEnv, 'gain');
  b.param('mod', vcfMod, 'gain');
  b.param('kybd', kybd, 'gain');
  b.param('vca', vcaMode, 'pos', { col: true, head: 'env' });
  b.param('trigger', trigMode, 'pos');
  b.param('attack', env, 'a');
  b.param('decay', env, 'd');
  b.param('sustain', env, 's');
  b.param('release', env, 'r');
  b.param('portamento', porta, 'time', { col: true, head: 'controller' });
  b.param('porta mode', portaMode, 'pos');
  b.param('bend vco', bendVco, 'l1');
  b.param('bend vcf', bendVcf, 'gain');
  b.param('lfo mod', lfoMod, 'gain');
  b.param('volume', vca, 'gain'); // the SH-101's VOLUME, the level row (#448): set by the loudness step
});
// TUNE moves the three oscillators' fine tune (#357, a row's `also`); the switches' positions named as the panel
{
  const d = defs.find((x) => x.name === 'Shush 101')!;
  const tune = d.params.find((r) => r.label === 'tune')!;
  tune.also = d.modules.filter((m) => m.type === 'osc' && m.id !== tune.module).map((m) => ({ module: m.id, param: 'fine' }));
  namePositions('Shush 101', {
    waveform: ['TRIANGLE', 'SQUARE', 'RANDOM', 'NOISE'], range: ["16'", "8'", "4'", "2'"], 'pwm source': ['ENV', 'MAN', 'LFO'],
    'sub mode': ['1 OCT DOWN', '2 OCT DOWN', '2 OCT PULSE'], vca: ['ENV', 'GATE'], trigger: ['GATE+TRIG', 'GATE', 'LFO'],
    'porta mode': ['ON', 'OFF', 'AUTO'],
  });
}

// an LFO through a Scale: vibrato (into a pitch input), tremolo (into a VCA's cv with an offset), a filter sweep
asm('vibrato', 'Utilities', (b) => {
  const lfo = b.add('lfo', 0, 0, { wave: 0, rate: 5, depth: 1 });
  const sc = b.add('scale', 1, 0, { gain: 0.03, offset: 0 });
  b.wire(lfo, 'out', sc, 'in');
  b.input('reset', lfo, 'reset');
  b.output('out', sc, 'out');
  b.param('rate', lfo, 'rate');
  b.param('depth', sc, 'gain');
  b.param('offset', sc, 'offset');
  b.param('wave', lfo, 'wave');
});

// a random melody: clocked sample & hold on noise, quantized; a pulse makes the gate
asm('random melody', 'Utilities', (b) => {
  const clk = b.add('lfo', 0, 0, { wave: 3, rate: 6, depth: 1 });
  const nz = b.add('noise', 1, 0, { level: 0.6 });
  const sh = b.add('sh', 2, 0, { mode: 0 });
  const qn = b.add('quant', 3, 0, { scale: 4, root: 0 });
  const pl = b.add('pulse', 1, 1, { time: 0.08 });
  b.wire(nz, 'out', sh, 'in');
  b.wire(clk, 'out', sh, 'clock');
  b.wire(sh, 'out', qn, 'in');
  b.wire(clk, 'out', pl, 'trig');
  b.input('reset', clk, 'reset');
  b.output('pitch', qn, 'out');
  b.output('gate', pl, 'out');
  b.param('tempo', clk, 'rate');
  b.param('range', nz, 'level');
  b.param('scale', qn, 'scale');
  b.param('root', qn, 'root');
  b.param('gate length', pl, 'time');
});

// a clock with divisions
asm('clock', 'Utilities', (b) => {
  const clk = b.add('lfo', 0, 0, { wave: 3, rate: 4, depth: 1 });
  const dv = b.add('clkdiv', 1, 0, { div: 3 });
  b.wire(clk, 'out', dv, 'clock');
  b.input('reset', clk, 'reset', [dv, 'reset']);
  b.output('clock', clk, 'out');
  b.output('/2', dv, 'd2');
  b.output('/4', dv, 'd4');
  b.output('/8', dv, 'd8');
  b.output('/div', dv, 'out');
  b.param('rate', clk, 'rate');
  b.param('div', dv, 'div');
});

// ---- granular

// a cloud: whatever comes in, scattered into a dense pitch-true cloud; `freeze` is the instrument: play a chord, freeze it,
// play over the cloud (put a Reverb after it)
asm('cloud', 'Textures', (b) => {
  const gr = b.add('grain', 0, 0, { position: 0.3, size: 0.15, density: 25, pitch: 0, spray: 0.6, freeze: 0, mix: 1 });
  b.input('in', gr, 'in');
  b.input('trig', gr, 'trig');
  b.output('out', gr, 'out');
  b.param('freeze', gr, 'freeze');
  b.param('position', gr, 'position');
  b.param('pitch', gr, 'pitch');
  b.param('spray', gr, 'spray');
  b.param('size', gr, 'size');
  b.param('density', gr, 'density');
  b.param('mix', gr, 'mix');
});

// shimmer: the reverb's tail is fed back through a granular pitch shift an octave up (one Reverb and one Granular: the
// patch cannot hold another of either)
asm('shimmer', 'Textures', (b) => {
  const mix = b.add('mixer', 0, 0, { l1: 1, l2: 0.4, l3: 0, l4: 0 });
  const rv = b.add('reverb', 1, 0, { size: 0.8, damp: 0.3, mix: 0.5, pre: 10, mod: 0.4 });
  const gr = b.add('grain', 2, 0, { position: 0.05, size: 0.25, density: 12, pitch: 12, spray: 0, freeze: 0, mix: 1 });
  b.wire(mix, 'out', rv, 'in');
  b.wire(rv, 'out', gr, 'in');
  b.wire(gr, 'out', mix, 'in2');
  b.input('in', mix, 'in1');
  b.output('out', rv, 'out');
  b.param('shimmer', mix, 'l2');
  b.param('decay', rv, 'size');
  b.param('interval', gr, 'pitch');
  b.param('damp', rv, 'damp');
  b.param('mix', rv, 'mix');
});

// stutter: grains fired by an internal clock (divided), the read position jumping with a slow square; density 0 = only the
// clock fires grains
asm('stutter', 'Effects', (b) => {
  const clk = b.add('lfo', 0, 0, { wave: 3, rate: 8, depth: 1 });
  const dv = b.add('clkdiv', 1, 0, { div: 2 });
  const pos = b.add('lfo', 0, 1, { wave: 3, rate: 0.7, depth: 1 });
  const sc = b.add('scale', 1, 1, { gain: 0.2, offset: 0 });
  const gr = b.add('grain', 2, 0, { position: 0.3, size: 0.12, density: 0, pitch: 0, spray: 0, freeze: 0, mix: 1 }, { p1: 'position', att: [1, 1] });
  b.wire(clk, 'out', dv, 'clock');
  b.wire(dv, 'out', gr, 'trig');
  b.wire(pos, 'out', sc, 'in');
  b.wire(sc, 'out', gr, 'p1');
  b.input('in', gr, 'in');
  b.input('reset', clk, 'reset', [dv, 'reset']);
  b.output('out', gr, 'out');
  b.param('rate', clk, 'rate');
  b.param('div', dv, 'div');
  b.param('size', gr, 'size');
  b.param('pitch', gr, 'pitch');
  b.param('jump', sc, 'gain');
  b.param('freeze', gr, 'freeze');
});

// time smear: a feedback delay into grains an octave down whose read position drifts with a slow triangle, crossfaded with
// the dry signal (holds the patch's Delay and Granular)
asm('time smear', 'Textures', (b) => {
  const dly = b.add('delay', 0, 0, { time: 400, fb: 0.5, mix: 1 });
  const lfo = b.add('lfo', 0, 1, { wave: 1, rate: 0.1, depth: 1 });
  const sc = b.add('scale', 1, 1, { gain: 0.3, offset: 0 });
  const gr = b.add('grain', 1, 0, { position: 0.5, size: 0.3, density: 8, pitch: -12, spray: 0.2, freeze: 0, mix: 1 }, { p1: 'position', att: [1, 1] });
  const xf = b.add('xfade', 2, 0, { mix: 0.5 });
  b.wire(dly, 'out', gr, 'in');
  b.wire(lfo, 'out', sc, 'in');
  b.wire(sc, 'out', gr, 'p1');
  b.wire(gr, 'out', xf, 'b');
  b.input('in', dly, 'in', [xf, 'a']);
  b.output('out', xf, 'out');
  b.param('smear', xf, 'mix');
  b.param('time', dly, 'time');
  b.param('feedback', dly, 'fb');
  b.param('pitch', gr, 'pitch');
  b.param('drift', lfo, 'rate');
});

// a slicer: a step sequencer picks the read position of the last second of audio, its gate fires the grain: a sample
// slicer on whatever was played into it
asm('slicer', 'Effects', (b) => {
  const clk = b.add('lfo', 0, 0, { wave: 3, rate: 8, depth: 1 });
  const sq = b.add('seq', 1, 0, { s1: -0.8, s2: 0.2, s3: -0.4, s4: 0.8, s5: 0, s6: -0.6, s7: 0.5, s8: -0.2, len: 8, dir: 0 });
  const gr = b.add('grain', 2, 0, { position: 0.5, size: 0.2, density: 0, pitch: 0, spray: 0, freeze: 0, mix: 1 }, { p1: 'position', att: [0.5, 1] });
  b.wire(clk, 'out', sq, 'clock');
  b.wire(sq, 'out', gr, 'p1');
  b.wire(sq, 'gate', gr, 'trig');
  b.input('in', gr, 'in');
  b.input('reset', sq, 'reset', [clk, 'reset']);
  b.output('out', gr, 'out');
  b.param('tempo', clk, 'rate');
  b.param('length', sq, 'len');
  b.param('direction', sq, 'dir');
  b.param('size', gr, 'size');
  b.param('pitch', gr, 'pitch');
  b.param('freeze', gr, 'freeze');
  for (const q of ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8']) b.param(q, sq, q);
});

// a reverse pad: long grains read from `age` seconds back, under a slow attack: a "played from the past" smear (turn age up for the oldest audio)
asm('reverse pad', 'Textures', (b) => {
  const gr = b.add('grain', 0, 0, { position: 0.2, size: 0.15, density: 12, pitch: 0, spray: 0, freeze: 0, mix: 1 });
  const env = b.add('adsr', 0, 1, { a: 0.5, d: 0.5, s: 1, r: 1.5 });
  const vca = b.add('vca', 1, 0);
  b.wire(gr, 'out', vca, 'in');
  b.wire(env, 'env', vca, 'cv');
  b.input('in', gr, 'in');
  b.input('gate', env, 'gate');
  b.output('out', vca, 'out');
  b.param('attack', env, 'a');
  b.param('release', env, 'r');
  b.param('age', gr, 'position');
  b.param('size', gr, 'size');
  b.param('pitch', gr, 'pitch');
});

// ---- modal

// a glass bell: a 3 ms strike into a bar-like modal body, a little frequency shift for the shimmer; velocity opens `bright`
asm('glass bell', 'Voices', (b) => {
  const pl = b.add('pulse', 0, 0, { time: 0.003 });
  const hit = b.add('scale', 0, 1, { gain: 0.04, offset: 0 });
  const md = b.add('modal', 1, 0, { coarse: 0, decay: 4, struct: 1, bright: 0.7, damp: 0.2 }, { p1: 'bright', att: [0.4, 1] });
  const fs = b.add('shift', 2, 0, { shift: 3, cvamt: 100, mix: 0.3 });
  b.wire(pl, 'out', hit, 'in');
  b.wire(hit, 'out', md, 'in');
  b.wire(md, 'out', fs, 'in');
  b.input('gate', pl, 'trig');
  b.input('pitch', md, 'pitch');
  b.input('vel', md, 'p1');
  b.output('out', fs, 'up');
  b.param('decay', md, 'decay');
  b.param('bright', md, 'bright');
  b.param('shimmer', fs, 'shift');
  b.param('shimmer mix', fs, 'mix');
  b.param('hit', hit, 'gain');
});

// gamelan: two bar-like modal bodies a fifth apart, the second a little sharp (beating), both hit by one noise burst
asm('gamelan', 'Voices', (b) => {
  const nz = b.add('noise', 0, 0, { level: 1 });
  const env = b.add('env', 1, 0, { l1: 1, r1: 0.001, l2: 0, r2: 0.015, l3: 0, r3: 0.01, l4: 0, r4: 0.01 });
  const vca = b.add('vca', 2, 0, { gain: 0.05 });
  const m1 = b.add('modal', 0, 1, { coarse: 0, decay: 2.5, struct: 1, bright: 0.5, damp: 0.3 });
  const det = b.add('scale', 1, 1, { gain: 1, offset: 0.015 });
  const m2 = b.add('modal', 2, 1, { coarse: 7, decay: 2, struct: 1, bright: 0.4, damp: 0.3 });
  const mix = b.add('mixer', 3, 0, { l1: 0.7, l2: 0.5, l3: 0, l4: 0 });
  b.wire(nz, 'out', vca, 'in');
  b.wire(env, 'env', vca, 'cv');
  b.wire(vca, 'out', m1, 'in');
  b.wire(vca, 'out', m2, 'in');
  b.wire(det, 'out', m2, 'pitch');
  b.wire(m1, 'out', mix, 'in1');
  b.wire(m2, 'out', mix, 'in2');
  b.input('gate', env, 'gate');
  b.input('pitch', m1, 'pitch', [det, 'in']);
  b.output('out', mix, 'out');
  b.param('decay', m1, 'decay');
  b.param('detune', det, 'offset');
  b.param('interval', m2, 'coarse');
  b.param('balance', mix, 'l2');
  b.param('hit', vca, 'gain');
});

// a kalimba: a plucked modal tine with a tuned comb for the body
asm('kalimba', 'Voices', (b) => {
  const pl = b.add('pulse', 0, 0, { time: 0.002 });
  const hit = b.add('scale', 0, 1, { gain: 0.015, offset: 0 });
  const md = b.add('modal', 1, 0, { coarse: 0, decay: 0.8, struct: 0.3, bright: 0.5, damp: 0.7 });
  const cb = b.add('comb', 2, 0, { coarse: -12, fb: 0.4, damp: 0.6, mix: 0.4 });
  b.wire(pl, 'out', hit, 'in');
  b.wire(hit, 'out', md, 'in');
  b.wire(md, 'out', cb, 'in');
  b.input('gate', pl, 'trig');
  b.input('pitch', md, 'pitch', [cb, 'pitch']);
  b.output('out', cb, 'out');
  b.param('decay', md, 'decay');
  b.param('body', cb, 'mix');
  b.param('bright', md, 'bright');
  b.param('hit', hit, 'gain');
});

// marimba / vibes: a harmonic modal bar with a resonator tube (a darker modal an octave below) by `tube`, and a tremolo
// `motor` for the vibes
asm('marimba', 'Voices', (b) => {
  const pl = b.add('pulse', 0, 0, { time: 0.002 });
  const hit = b.add('scale', 0, 1, { gain: 0.02, offset: 0 });
  const bar = b.add('modal', 1, 0, { coarse: 0, decay: 0.4, struct: 0, bright: 0.6, damp: 0.4 });
  const tube = b.add('modal', 1, 1, { coarse: -12, decay: 0.7, struct: 0, bright: 0.2, damp: 0.9 });
  const xf = b.add('xfade', 2, 0, { mix: 0.3 });
  const lfo = b.add('lfo', 2, 1, { wave: 0, rate: 5, depth: 1 });
  const sc = b.add('scale', 3, 1, { gain: 0, offset: 1 });
  const vca = b.add('vca', 3, 0);
  b.wire(pl, 'out', hit, 'in');
  b.wire(hit, 'out', bar, 'in');
  b.wire(hit, 'out', tube, 'in');
  b.wire(bar, 'out', xf, 'a');
  b.wire(tube, 'out', xf, 'b');
  b.wire(xf, 'out', vca, 'in');
  b.wire(lfo, 'out', sc, 'in');
  b.wire(sc, 'out', vca, 'cv');
  b.input('gate', pl, 'trig');
  b.input('pitch', bar, 'pitch', [tube, 'pitch']);
  b.output('out', vca, 'out');
  b.param('decay', bar, 'decay');
  b.param('tube', xf, 'mix');
  b.param('motor', sc, 'gain');
  b.param('motor rate', lfo, 'rate');
  b.param('bright', bar, 'bright');
  b.param('hit', hit, 'gain');
});

// bowed glass: noise through a tracking ladder into a modal body, the noise under a slow envelope (the bow pressure), a
// compressor keeps the sustain even
asm('bowed glass', 'Voices', (b) => {
  const nz = b.add('noise', 0, 0, { level: 1 });
  const env = b.add('adsr', 0, 1, { a: 0.4, d: 0.3, s: 0.8, r: 0.6 });
  const vca = b.add('vca', 1, 0, { gain: 0.5 });
  const ld = b.add('ladder', 2, 0, { cutoff: 1500, res: 0.6, drive: 1, track: 1 });
  const md = b.add('modal', 1, 1, { coarse: 0, decay: 1, struct: 0.5, bright: 0.5, damp: 0.3 });
  const dyn = b.add('dyn', 2, 1, { thresh: -24, ratio: 6, attack: 0.01, release: 0.2, gain: 6 });
  b.wire(nz, 'out', vca, 'in');
  b.wire(env, 'env', vca, 'cv');
  b.wire(vca, 'out', ld, 'in');
  b.wire(ld, 'lp24', md, 'in');
  b.wire(md, 'out', dyn, 'in');
  b.input('gate', env, 'gate');
  b.input('pitch', md, 'pitch');
  b.output('out', dyn, 'out');
  b.param('pressure', vca, 'gain');
  b.param('attack', env, 'a');
  b.param('brightness', ld, 'cutoff');
  b.param('decay', md, 'decay');
  b.param('release', env, 'r');
});

// rain: a fast random clock samples noise into a pentatonic pitch and strikes a modal body with a 2 ms burst
asm('rain', 'Textures', (b) => {
  const clk = b.add('lfo', 0, 0, { wave: 3, rate: 9, depth: 1 });
  const nz = b.add('noise', 1, 0, { level: 0.8 });
  const sh = b.add('sh', 2, 0, { mode: 0 });
  const qn = b.add('quant', 3, 0, { scale: 3, root: 0 });
  const pl = b.add('pulse', 0, 1, { time: 0.002 });
  const hit = b.add('scale', 2, 1, { gain: 0.03, offset: 0 });
  const md = b.add('modal', 1, 1, { coarse: 12, decay: 0.6, struct: 0.8, bright: 0.6, damp: 0.3 });
  b.wire(nz, 'out', sh, 'in');
  b.wire(clk, 'out', sh, 'clock');
  b.wire(sh, 'out', qn, 'in');
  b.wire(qn, 'out', md, 'pitch');
  b.wire(clk, 'out', pl, 'trig');
  b.wire(pl, 'out', hit, 'in');
  b.wire(hit, 'out', md, 'in');
  b.input('reset', clk, 'reset');
  b.output('out', md, 'out');
  b.param('density', clk, 'rate');
  b.param('range', nz, 'level');
  b.param('scale', qn, 'scale');
  b.param('decay', md, 'decay');
  b.param('tune', md, 'coarse');
  b.param('hit', hit, 'gain');
});

// a resonator bank (effect): three modal bodies on the root, the fifth and the octave in parallel
asm('resonator bank', 'Textures', (b) => {
  const m1 = b.add('modal', 0, 0, { coarse: 0, decay: 1.5, struct: 0, bright: 0.5, damp: 0.4 });
  const m2 = b.add('modal', 0, 1, { coarse: 7, decay: 1.5, struct: 0, bright: 0.5, damp: 0.4 });
  const m3 = b.add('modal', 0, 2, { coarse: 12, decay: 1.5, struct: 0, bright: 0.5, damp: 0.4 });
  const mix = b.add('mixer', 1, 0, { l1: 0.05, l2: 0.04, l3: 0.03, l4: 0 });
  b.wire(m1, 'out', mix, 'in1');
  b.wire(m2, 'out', mix, 'in2');
  b.wire(m3, 'out', mix, 'in3');
  b.input('in', m1, 'in', [m2, 'in'], [m3, 'in']);
  b.input('pitch', m1, 'pitch', [m2, 'pitch'], [m3, 'pitch']);
  b.output('out', mix, 'out');
  b.param('decay', m1, 'decay');
  b.param('decay 5th', m2, 'decay');
  b.param('decay oct', m3, 'decay');
  b.param('struct', m1, 'struct');
  b.param('bright', m1, 'bright');
  b.param('level', mix, 'l1');
});

// ---- comb, shifter, compressor

// a bowed string: noise through a ladder into a high-feedback comb at the pitch; an ADSR on the noise, a glide on the pitch
asm('bowed string', 'Voices', (b) => {
  const gl = b.add('glide', 0, 0, { time: 0.08 });
  const nz = b.add('noise', 1, 0, { level: 1 });
  const env = b.add('adsr', 2, 0, { a: 0.15, d: 0.3, s: 0.8, r: 0.3 });
  const vca = b.add('vca', 0, 1, { gain: 0.4 });
  const ld = b.add('ladder', 1, 1, { cutoff: 2500, res: 0.3, drive: 1 });
  const cb = b.add('comb', 2, 1, { coarse: 0, fb: 0.95, damp: 0.3, mix: 1 });
  b.wire(gl, 'out', cb, 'pitch');
  b.wire(nz, 'out', vca, 'in');
  b.wire(env, 'env', vca, 'cv');
  b.wire(vca, 'out', ld, 'in');
  b.wire(ld, 'lp24', cb, 'in');
  b.input('pitch', gl, 'in');
  b.input('gate', env, 'gate');
  b.output('out', cb, 'out');
  b.param('pressure', vca, 'gain');
  b.param('brightness', ld, 'cutoff');
  b.param('damp', cb, 'damp');
  b.param('glide', gl, 'time');
  b.param('attack', env, 'a');
});

// barber pole: a slow frequency shift up and down, crossfaded by a slow LFO: an endless rise (or fall)
asm('barber pole', 'Effects', (b) => {
  const fs = b.add('shift', 0, 0, { shift: 0.3, cvamt: 100, mix: 1 });
  const lfo = b.add('lfo', 0, 1, { wave: 1, rate: 0.08, depth: 1 });
  const sc = b.add('scale', 1, 1, { gain: 0.5, offset: 0.5 });
  const xf = b.add('xfade', 1, 0, { mix: 0.5 });
  b.wire(fs, 'up', xf, 'a');
  b.wire(fs, 'down', xf, 'b');
  b.wire(lfo, 'out', sc, 'in');
  b.wire(sc, 'out', xf, 'pos');
  b.input('in', fs, 'in');
  b.output('out', xf, 'out');
  b.param('speed', fs, 'shift');
  b.param('sweep', lfo, 'rate');
  b.param('depth', sc, 'gain');
});

// sidechain pump: a compressor ducked by an internal clock's pulse
asm('sidechain pump', 'Effects', (b) => {
  const clk = b.add('lfo', 0, 0, { wave: 3, rate: 2, depth: 1 });
  const pl = b.add('pulse', 1, 0, { time: 0.03 });
  const dyn = b.add('dyn', 2, 0, { thresh: -30, ratio: 12, attack: 0.002, release: 0.18, gain: 0 });
  b.wire(clk, 'out', pl, 'trig');
  b.wire(pl, 'out', dyn, 'side');
  b.input('in', dyn, 'in');
  b.input('reset', clk, 'reset');
  b.output('out', dyn, 'out');
  b.output('env', dyn, 'env');
  b.param('amount', dyn, 'thresh');
  b.param('release', dyn, 'release');
  b.param('rate', clk, 'rate');
});

// a talking filter: the input's envelope opens the vowel (the louder, the more open)
asm('talking filter', 'Effects', (b) => {
  const dyn = b.add('dyn', 0, 0, { thresh: 0, ratio: 1, attack: 0.005, release: 0.08, gain: 0 });
  const sc = b.add('scale', 1, 0, { gain: 4, offset: 0 });
  const vow = b.add('vowel', 2, 0, { vowel: 0, res: 0.6, level: 0.8 });
  b.wire(dyn, 'env', sc, 'in');
  b.wire(sc, 'out', vow, 'vowel');
  b.input('in', dyn, 'in', [vow, 'in']);
  b.output('out', vow, 'out');
  b.param('depth', sc, 'gain');
  b.param('res', vow, 'res');
  b.param('release', dyn, 'release');
  b.param('start', vow, 'vowel');
});

// an auto pan
asm('auto pan', 'Effects', (b) => {
  const lfo = b.add('lfo', 0, 0, { wave: 1, rate: 0.5, depth: 1 });
  const pan = b.add('pan', 1, 0, { pan: 0 });
  b.wire(lfo, 'out', pan, 'pos');
  b.input('in', pan, 'in');
  b.output('l', pan, 'l');
  b.output('r', pan, 'r');
  b.param('rate', lfo, 'rate');
  b.param('width', lfo, 'depth');
  b.param('centre', pan, 'pan');
});

// split filters (#1324): parallel processing of L and R. A Stereo utility splits the stereo input (a mono one reaches both
// sides), each side runs through its own filter, a low pass on the left and a band pass on the right, and a second Stereo
// utility joins them again, with width, balance and a short delay on the right (the Haas effect)
asm('split filters', 'Effects', (b) => {
  const split = b.add('stutil', 0, 0);
  const fl = b.add('filter', 1, 0, { cutoff: 700, res: 0.3 });
  const fr = b.add('filter', 1, 1, { cutoff: 2400, res: 0.5 });
  const join = b.add('stutil', 2, 0, { dr: 8 });
  b.wire(split, 'l', fl, 'in');
  b.wire(split, 'r', fr, 'in');
  b.wire(fl, 'lp12', join, 'l');
  b.wire(fr, 'bp', join, 'r');
  b.input('in', split, 'in');
  b.output('out', join, 'out');
  b.param('left cutoff', fl, 'cutoff');
  b.param('left res', fl, 'res');
  b.param('right cutoff', fr, 'cutoff');
  b.param('right res', fr, 'res');
  b.param('width', join, 'width');
  b.param('balance', join, 'bal');
  b.param('right delay', join, 'dr');
});

// ---- effects built from the Follower, the Comparator, the Compressor and the Waveshaper (#661)

// an envelope filter (auto-wah): the Follower's envelope of the input opens a resonant low pass, so playing harder opens it.
// `sensitivity` is the Follower's input level (how far a given level sweeps), `range` the octaves the envelope can add,
// `level` the output's (an Attenuverter: the resonance's peak is loud). `mode` (a Selector) picks the Multimode filter's
// output: 24 or 12 dB low pass, band pass (the classic wah) or high pass, crossfaded over 5 ms against clicks. `sweep` (a
// Selector of the envelope and the envelope turned over by an Attenuverter) moves the cutoff up or down as you play
// harder: a down sweep starts at the cutoff and closes from there.
asm('envelope filter', 'Effects', (b) => {
  const fol = b.add('esp', 0, 1, { level: 2 });
  const inv = b.add('scale', 1, 1, { gain: -1, offset: 0 });
  const dir = b.add('select', 2, 1, { count: 2, pos: 1, fade: 0 });
  const flt = b.add('filter', 0, 0, { cutoff: 250, res: 0.7, cvamt: 3 });
  const mode = b.add('select', 1, 0, { count: 4, pos: 2, fade: 5 });
  const lvl = b.add('scale', 2, 0, { gain: 0.6, offset: 0 });
  b.wire(fol, 'env', dir, 'in1');
  b.wire(fol, 'env', inv, 'in');
  b.wire(inv, 'out', dir, 'in2');
  b.wire(dir, 'out', flt, 'cv');
  ['lp24', 'lp12', 'bp', 'hp'].forEach((out, k) => b.wire(flt, out, mode, `in${k + 1}`));
  b.wire(mode, 'out', lvl, 'in');
  b.input('in', flt, 'in', [fol, 'in']);
  b.output('out', lvl, 'out');
  b.param('sensitivity', fol, 'level');
  b.param('cutoff', flt, 'cutoff');
  b.param('range', flt, 'cvamt');
  b.param('res', flt, 'res');
  b.param('mode', mode, 'pos');
  b.param('sweep', dir, 'pos');
  b.param('level', lvl, 'gain');
});
namePositions('envelope filter', { mode: ['LP24', 'LP12', 'BP', 'HP'], sweep: ['UP', 'DOWN'] });

// a ducking delay: the Compressor, keyed by the dry signal, turns the echoes down while you play; they come up in the
// gaps. `duck` is its ratio (1: no ducking), `threshold` the level that starts it, `release` how fast the echoes come back.
asm('ducking delay', 'Effects', (b) => {
  const dly = b.add('delay', 0, 0, { time: 375, fb: 0.45, mix: 1 });
  const dyn = b.add('dyn', 1, 0, { thresh: -36, ratio: 20, attack: 0.005, release: 0.3, gain: 0 });
  const xf = b.add('xfade', 2, 0, { mix: 0.4 });
  b.wire(dly, 'out', dyn, 'in');
  b.wire(dyn, 'out', xf, 'b');
  b.input('in', dly, 'in', [dyn, 'side'], [xf, 'a']);
  b.output('out', xf, 'out');
  b.param('time', dly, 'time');
  b.param('feedback', dly, 'fb');
  b.param('mix', xf, 'mix');
  b.param('duck', dyn, 'ratio');
  b.param('threshold', dyn, 'thresh');
  b.param('release', dyn, 'release');
});

// a gated reverb (the 80s snare): a big reverb, all wet, through a VCA. The Follower's envelope of the dry signal past the
// Comparator's threshold opens the gate; it stays open while the input is loud and at least `hold` after each hit (Pulse,
// or-ed by Logic), then shuts in `close` (the ADSR's release).
asm('gated reverb', 'Effects', (b) => {
  const rv = b.add('reverb', 0, 0, { size: 0.85, damp: 0.3, mix: 1, mod: 0.2 });
  const vca = b.add('vca', 1, 0, { gain: 0.7 });
  const xf = b.add('xfade', 2, 0, { mix: 0.5 });
  const fol = b.add('esp', 0, 1, { level: 1 });
  const cmp = b.add('comp', 1, 1, { thresh: 0.1, hyst: 0.02 });
  const pl = b.add('pulse', 2, 1, { time: 0.25 });
  const lg = b.add('logic', 3, 1);
  const env = b.add('adsr', 4, 1, { a: 0.001, d: 0.1, s: 1, r: 0.03 });
  b.wire(fol, 'env', cmp, 'a');
  b.wire(cmp, 'trig', pl, 'trig');
  b.wire(cmp, 'gt', lg, 'a');
  b.wire(pl, 'out', lg, 'b');
  b.wire(lg, 'or', env, 'gate');
  b.wire(env, 'env', vca, 'cv');
  b.wire(rv, 'out', vca, 'in');
  b.wire(vca, 'out', xf, 'b');
  b.input('in', rv, 'in', [fol, 'in'], [xf, 'a']);
  b.output('out', xf, 'out');
  b.param('threshold', cmp, 'thresh');
  b.param('hold', pl, 'time');
  b.param('close', env, 'r');
  b.param('size', rv, 'size');
  b.param('damp', rv, 'damp');
  b.param('mix', xf, 'mix');
});

// overdrive / fuzz: the Compressor first (sustain: more ratio, more even drive), a high pass that keeps the lows out of the
// drive, the Waveshaper, then a low pass for the tone. `shape` soft is an overdrive, hard a fuzz, fold a folder.
asm('overdrive', 'Effects', (b) => {
  const dyn = b.add('dyn', 0, 0, { thresh: -24, ratio: 4, attack: 0.005, release: 0.15, gain: 6 });
  const pre = b.add('filter', 1, 0, { cutoff: 120, res: 0 });
  const sh = b.add('shape', 2, 0, { drive: 6, mode: 0, level: 0.5, sym: 0.1 });
  const post = b.add('filter', 3, 0, { cutoff: 3000, res: 0 });
  b.wire(dyn, 'out', pre, 'in');
  b.wire(pre, 'hp', sh, 'in');
  b.wire(sh, 'out', post, 'in');
  b.input('in', dyn, 'in');
  b.output('out', post, 'lp12');
  b.param('drive', sh, 'drive');
  b.param('tone', post, 'cutoff');
  b.param('shape', sh, 'mode');
  b.param('sustain', dyn, 'ratio');
  b.param('low cut', pre, 'cutoff');
  b.param('level', sh, 'level');
});

// an octave fuzz: the Follower's band pass of the input past the Comparator is a square at the played pitch; the Clock
// divider halves it (a quarter-duty pulse an octave down), the Attenuverter centres it on 0 and a VCA puts the input's
// envelope back on it. Mixed with the input through a hard Waveshaper, then a low pass for the tone. `tracking` is the band
// pass's top: lower it when the octave warbles on a bright sound.
asm('octave fuzz', 'Effects', (b) => {
  const sh = b.add('shape', 0, 0, { drive: 12, mode: 1, level: 0.5 });
  const mix = b.add('mixer', 1, 0, { l1: 0.45, l2: 0.45, l3: 0, l4: 0 });
  const tone = b.add('filter', 2, 0, { cutoff: 2500, res: 0 });
  const fol = b.add('esp', 0, 1, { level: 1, lowcut: 60, highcut: 600 });
  const cmp = b.add('comp', 1, 1, { thresh: 0, hyst: 0.01 });
  const dv = b.add('clkdiv', 2, 1, { div: 2 });
  const sc = b.add('scale', 3, 1, { gain: 2, offset: -0.5 });
  const vca = b.add('vca', 3, 0);
  b.wire(fol, 'bp', cmp, 'a');
  b.wire(cmp, 'gt', dv, 'clock');
  b.wire(dv, 'out', sc, 'in');
  b.wire(sc, 'out', vca, 'in');
  b.wire(fol, 'env', vca, 'cv');
  b.wire(sh, 'out', mix, 'in1');
  b.wire(vca, 'out', mix, 'in2');
  b.wire(mix, 'out', tone, 'in');
  b.input('in', sh, 'in', [fol, 'in']);
  b.output('out', tone, 'lp12');
  b.param('drive', sh, 'drive');
  b.param('fuzz', mix, 'l1');
  b.param('octave', mix, 'l2');
  b.param('tone', tone, 'cutoff');
  b.param('tracking', fol, 'highcut');
});

// a three-band EQ (#1107): a low shelf, a bell and a high shelf in a row, flat until a gain moves. Each band is an EQ
// module: on its own card a band's shape can become a high pass, a low pass or a notch, and another EQ added in the row
// is another band.
asm('EQ', 'Effects', (b) => {
  const lo = b.add('eq', 0, 0, { shape: 0, freq: 120, gain: 0, q: 0.707 });
  const mid = b.add('eq', 1, 0, { shape: 1, freq: 1000, gain: 0, q: 1 });
  const hi = b.add('eq', 2, 0, { shape: 2, freq: 8000, gain: 0, q: 0.707 });
  b.wire(lo, 'out', mid, 'in');
  b.wire(mid, 'out', hi, 'in');
  b.input('in', lo, 'in');
  b.output('out', hi, 'out');
  b.param('gain', lo, 'gain', { head: 'low', inner: 'low gain' });
  b.param('freq', lo, 'freq', { inner: 'low freq' });
  b.param('gain', mid, 'gain', { col: true, head: 'mid', inner: 'mid gain' });
  b.param('freq', mid, 'freq', { inner: 'mid freq' });
  b.param('q', mid, 'q', { inner: 'mid q' });
  b.param('gain', hi, 'gain', { col: true, head: 'high', inner: 'high gain' });
  b.param('freq', hi, 'freq', { inner: 'high freq' });
});

// an exposed pin is offered as the sliders it routes to (the editor has no p1 / p2 jacks): the same migration as on load
for (const d of defs) {
  const moduleOf = (id: number): ModuleInst | undefined => d.modules.find((m) => m.id === id);
  d.inputs = pinsToParams(d.inputs, d.params, moduleOf);
  for (const n of d.assemblies ?? []) n.inputs = pinsToParams(n.inputs, n.params, moduleOf);
}
// the engines' level rows at Init (#448): presets/cards/levels.json, which gen-presets' loudness step writes (each engine's
// Init at about -18 LUFS for one key, its Output and its presets' level rows set with it: scripts/factory-build.ts)
const LEVELS_FILE = new URL('../presets/cards/levels.json', import.meta.url);
const LEVELS = (existsSync(LEVELS_FILE) ? JSON.parse(readFileSync(LEVELS_FILE, 'utf8')) : {}) as Record<string, Record<string, number>>;
for (const [name, rows] of Object.entries(LEVELS)) {
  const d = defs.find((x) => x.name === name);
  if (!d) throw new Error(`presets/cards/levels.json: no factory assembly ${name}`);
  for (const [key, v] of Object.entries(rows)) {
    const r = cardRows(d).find((x) => x.key === key);
    if (!r) throw new Error(`presets/cards/levels.json: ${name} has no row ${key}`);
    const ref = d.params[r.i];
    for (const t of [ref, ...(ref.also ?? [])]) d.modules.find((m) => m.id === t.module)!.params[t.param] = v;   // (a row's `also` moves with it)
  }
}
// the one-line description of each engine (the Engines shelf, engines.ts) on the "Start with an engine" tiles, the
// assembly browser, Commands and the patch card. The owner's wording (2026-10-21): an engine that emulates an
// instrument is "<that instrument> type shit", verbatim; the others say plainly what they are.
const BLURBS: Record<string, string> = {
  'Oracle V': 'Prophet-5 type shit',
  'Monolith D': 'Minimoog Model D type shit',
  'Silver Box': 'TB-303 type shit',
  [`Hera ${HERA_VOICES}`]: 'Juno-106 type shit',
  'Sallen 20': 'MS-20 type shit',
  'Expander S': 'Oberheim SEM type shit',
  'Algo Four': 'DX100 type shit',
  Canvas: 'Music Easel type shit',
  Wanderer: 'ARP Odyssey type shit',
  'Briefcase 3': 'EMS VCS3 type shit',
  'Io 4': 'Jupiter-4 type shit',
  'Vernon 100': 'ElectroComp 100 type shit',
  '8 Lire': 'Lyra-8 type shit',
  'Elvira 2': 'Elmyra 2 type shit',
  Scrounge: 'Scrooge type shit',
  'Meridian 8': 'NOON type shit',
  'Perun 4': 'Perkons HD-01 type shit',
  'Spokes 6': 'Model:Cycles type shit',
  'Cassia 1': 'CZ-1 type shit',
  'Verona Drum 1': 'DRM1 MKIV type shit',
  'Shush 101': 'Roland SH-101 after its block diagram: VCO with sub and noise, 24 dB VCF, one ADSR, LFO, portamento, bender.',
  'drift poly': 'Two oscillators per voice, four voices that drift a little out of tune',
  'basic poly': 'The plainest polysynth: a saw, a low pass and an envelope per voice',
  'mono lead': 'One voice through a ladder filter, gliding between legato notes',
  'supersaw stack': 'Detuned saws stacked and spread across the stereo field, for pads and leads',
  'drum kit': 'One drum per key: kick, snare, clap, hats, tom, rim and cowbell',
};
for (const [name] of Object.entries(BLURBS)) if (!defs.some((d) => d.name === name)) throw new Error(`a blurb for ${name}, which is not a factory assembly`);
for (const [i, d] of defs.entries()) {
  if (defIsEngine(d) && !BLURBS[d.name]) throw new Error(`the engine ${d.name} has no blurb`);
  const { format, version, name, category, ...rest } = d;
  if (BLURBS[d.name]) defs[i] = { format, version, name, category, blurb: BLURBS[d.name], ...rest };
}
for (const d of defs) writeFileSync(new URL(`${d.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`, OUT), JSON.stringify(d, null, 2) + '\n');
console.log(`wrote ${defs.length} assemblies: ${defs.map((d) => d.name).join(', ')}`);
{ // a factory engine whose structure changed: its earlier structure stays in the lineage, so the presets stored for it move
  // (#627, D-865, scripts/lineage-lib.ts)
  const r = updateLineage();
  if (r.changed.length) console.log(`preset lineage: recorded ${r.changed.join(', ')}`);
  for (const p of r.problems) console.error(p.message);
}
