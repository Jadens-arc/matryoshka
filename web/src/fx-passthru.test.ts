// SPDX-License-Identifier: GPL-3.0-only
// An effect switched off passes its input (D-1344), but only through its members' through inputs: passThroughProblem says
// why one would go silent instead, fixPassThrough swaps the Maths for Attenuverters or adds the Mixer that makes it pass
// (D-1443).
import { readFileSync } from 'fs';
import { describe, expect, it } from 'vitest';
import { assembliesOf, bypassAssembly, insertAssembly, makeAssembly, validateAssemblyDef, type AssemblyInst } from './assembly';
import { Engine } from './engine';
import { addDrawer, catalogEffectDef, EFFECT_CATALOG, effectModes, effectsOf, fixPassThrough, insertEffect, legacyEffectDef, passThroughAction, passThroughProblem, removeEffect } from './fx-drawer';
import { DEFS } from './modules';
import { addModule, connect, newPatch, validatePatch, type Endpoint, type Patch } from './patch';
import type { ChainMode } from './assembly';

/** Main, an Output and an instrument (an oscillator into a filter, `stereo`: into a Pan) cabled to the Output */
function synth(stereo = false): { p: Patch; inst: AssemblyInst } {
  const p = newPatch(DEFS);
  const out = p.modules.find((m) => m.type === 'output')!.id;
  const osc = addModule(p, DEFS.osc, 300, 300);
  const filter = addModule(p, DEFS.filter, 600, 300);
  connect(p, DEFS, { module: osc.id, port: 'out' }, { module: filter.id, port: 'in' });
  const members = [osc.id, filter.id];
  if (stereo) {
    const pan = addModule(p, DEFS.pan, 900, 300);
    pan.params.pos = 0.3;
    connect(p, DEFS, { module: filter.id, port: 'lp24' }, { module: pan.id, port: 'in' });
    connect(p, DEFS, { module: pan.id, port: 'l' }, { module: out, port: 'l' });
    connect(p, DEFS, { module: pan.id, port: 'r' }, { module: out, port: 'r' });
    members.push(pan.id);
  } else {
    connect(p, DEFS, { module: filter.id, port: 'lp24' }, { module: out, port: 'l' });
    connect(p, DEFS, { module: filter.id, port: 'lp24' }, { module: out, port: 'r' });
  }
  return { p, inst: makeAssembly(p, members, 'Synth') };
}

const end = (module: number, port: string): Endpoint => ({ module, port });
const wire = (p: Patch, a: Endpoint, b: Endpoint): void => { expect(connect(p, DEFS, a, b)).toBe(true); };

/** an assembly of `ids` with the given jacks, nothing cabled to it */
function group(p: Patch, ids: number[], name: string, ins: Endpoint[][], outs: Endpoint[]): AssemblyInst {
  const a = makeAssembly(p, ids, name);
  a.inputs = ins.map((list, k) => ({ ...list[0], label: ins.length > 1 ? (k ? 'in R' : 'in L') : 'in', ...(list.length > 1 ? { also: list.slice(1) } : {}) }));
  a.outputs = outs.map((e, k) => ({ ...e, label: outs.length > 1 ? (k ? 'out R' : 'out L') : 'out' }));
  return a;
}

/** an Otter-like effect: its input into a low and a high band, a Math summing them, the sum its output */
function otter(p: Patch): AssemblyInst {
  const lo = addModule(p, DEFS.filter, 0, 900), hi = addModule(p, DEFS.filter, 300, 900), sum = addModule(p, DEFS.math, 600, 900);
  lo.params.cutoff = 400;
  hi.params.cutoff = 3000;
  wire(p, end(lo.id, 'lp24'), end(sum.id, 'a'));
  wire(p, end(hi.id, 'hp'), end(sum.id, 'b'));
  return group(p, [lo.id, hi.id, sum.id], 'Otter', [[end(lo.id, 'in'), end(hi.id, 'in')]], [end(sum.id, 'add')]);
}

/** a stereo Otter: two inputs, two bands each summed, two outputs */
function stereoOtter(p: Patch): AssemblyInst {
  const ids: number[] = [], ins: Endpoint[][] = [], outs: Endpoint[] = [];
  for (const y of [900, 1200]) {
    const lo = addModule(p, DEFS.filter, 0, y), hi = addModule(p, DEFS.filter, 300, y), sum = addModule(p, DEFS.math, 600, y);
    hi.params.cutoff = 3000;
    wire(p, end(lo.id, 'lp24'), end(sum.id, 'a'));
    wire(p, end(hi.id, 'hp'), end(sum.id, 'b'));
    ids.push(lo.id, hi.id, sum.id);
    ins.push([end(lo.id, 'in'), end(hi.id, 'in')]);
    outs.push(end(sum.id, 'add'));
  }
  return group(p, ids, 'Stereo Otter', ins, outs);
}

const render = (p: Patch, frames = 8192): [Float32Array, Float32Array] => {
  const e = new Engine(48000);
  e.load(p);
  const l = new Float32Array(frames), r = new Float32Array(frames);
  e.render(l, r);
  return [l, r];
};
const loud = (x: Float32Array): number => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

describe('passThroughProblem', () => {
  it('a Math at the output has no through input', () => {
    const { p } = synth();
    expect(passThroughProblem(p, otter(p))).toBe('the Math has no through input');
  });

  it('a Mixer the sound reaches on in2 does not pass it', () => {
    const { p } = synth();
    const f = addModule(p, DEFS.filter, 0, 900), mx = addModule(p, DEFS.mixer, 300, 900);
    wire(p, end(f.id, 'lp24'), end(mx.id, 'in2'));
    expect(passThroughProblem(p, group(p, [f.id, mx.id], 'M', [[end(f.id, 'in')]], [end(mx.id, 'out')]))).toBe('the sound reaches the Mixer 4 on in2, not in1');
  });

  it('a Matrix is silent when bypassed', () => {
    const { p } = synth();
    const mt = addModule(p, DEFS.matrix, 300, 900);
    expect(passThroughProblem(p, group(p, [mt.id], 'X', [[end(mt.id, 'in1')]], [end(mt.id, 'out1')]))).toBe('the Matrix has no through input');
    const f = addModule(p, DEFS.filter, 0, 1200), m2 = addModule(p, DEFS.matrix, 300, 1200);
    wire(p, end(m2.id, 'out1'), end(f.id, 'in'));
    expect(passThroughProblem(p, group(p, [f.id, m2.id], 'Y', [[end(m2.id, 'in2')]], [end(f.id, 'lp24')]))).toBe('the Matrix has no through input');
  });

  it('an output that never connects to the input', () => {
    const { p } = synth();
    const f = addModule(p, DEFS.filter, 0, 900), g = addModule(p, DEFS.filter, 300, 900);
    expect(passThroughProblem(p, group(p, [f.id, g.id], 'Z', [[end(f.id, 'in')]], [end(g.id, 'lp24')]))).toBe('the output never connects to the input');
  });

  it('a straight chain passes', () => {
    const { p } = synth();
    const f = addModule(p, DEFS.filter, 0, 900), d = addModule(p, DEFS.delay, 300, 900);
    wire(p, end(f.id, 'lp24'), end(d.id, 'in'));
    expect(passThroughProblem(p, group(p, [f.id, d.id], 'S', [[end(f.id, 'in')]], [end(d.id, 'out')]))).toBeNull();
  });

  it('flags no factory effect, in any form or mode it can take', () => {
    const flagged: string[] = [];
    const check = (name: string, put: (p: Patch, d: AssemblyInst) => AssemblyInst): void => {
      const { p, inst } = synth(true);
      const e = put(p, addDrawer(p, inst.id));
      const why = passThroughProblem(p, e);
      if (why) flagged.push(`${name}: ${why}`);
    };
    for (const entry of EFFECT_CATALOG) {
      check(entry.name, (p, d) => insertEffect(p, d, { def: catalogEffectDef(entry) }));
      check(`${entry.name} (wet)`, (p, d) => insertEffect(p, d, { def: catalogEffectDef(entry, { wet: 'helpers' }) }));
      check(`${entry.name} (1.26)`, (p, d) => insertEffect(p, d, { def: catalogEffectDef(entry, { legacy: true }) }));
    }
    for (const kind of ['drive', 'chorus', 'delay', 'reverb'] as const) check(`legacy ${kind}`, (p, d) => insertEffect(p, d, { def: legacyEffectDef(kind) }));
    expect(flagged).toEqual([]);
  });
});

describe('fixPassThrough: the pass-through Mixer', () => {
  /** the custom effect in the instrument's drawer in `mode`, rendered on, fixed and on, fixed and off, and without it */
  function compare(make: (p: Patch) => AssemblyInst, mode: ChainMode | undefined, stereo = false) {
    const { p, inst } = synth(stereo);
    const d = addDrawer(p, inst.id);
    const e = insertEffect(p, d, { assembly: make(p).id }, undefined, mode);
    expect(passThroughProblem(p, e)).not.toBeNull();
    const before = render(p);
    const fixed = structuredClone(p);
    const fe = assembliesOf(fixed).find((a) => a.id === e.id)!;
    const n = fixed.modules.length;
    expect(passThroughAction(fixed, fe)).toBe('Add a pass-through mixer');
    fixPassThrough(fixed, fe);
    expect(passThroughProblem(fixed, fe)).toBeNull();
    const added = fixed.modules.slice(n);
    expect(added.every((m) => m.type === 'mixer' && fe.modules.includes(m.id))).toBe(true);
    expect(effectsOf(fixed, assembliesOf(fixed).find((a) => a.id === d.id)!)).toEqual([fe]);
    /** a copy of `q` with the effect switched off, rendered */
    const offRender = (q: Patch): [Float32Array, Float32Array] => {
      const c = structuredClone(q);
      bypassAssembly(c, assembliesOf(c).find((a) => a.id === e.id)!, true);
      return render(c);
    };
    const dry = structuredClone(p);
    removeEffect(dry, e.id);
    return { before, on: render(fixed), off: offRender(fixed), dry: render(dry), added, unfixedOff: offRender(p) };
  }

  for (const [label, make, mode, stereo, mixers] of [
    ['an L/R pair (a Math has no stereo mode: two copies)', otter, 'pair', false, 2],
    ['an L/R pair of a stereo instrument', otter, 'pair', true, 2],
    ['a stereo module pair (one stereo Mixer)', (p: Patch) => {
      const f = addModule(p, DEFS.filter, 0, 900), x = addModule(p, DEFS.xfade, 300, 900);
      x.params.mix = 1;
      wire(p, end(f.id, 'lp24'), end(x.id, 'b'));
      return group(p, [f.id, x.id], 'Fade', [[end(f.id, 'in')]], [end(x.id, 'out')]);
    }, 'pair', true, 1],
    ['a wet effect', otter, 'wet', true, 2],
    ['a stereo pair with the correction', (p: Patch) => {
      const a = otter(p);
      const pan = addModule(p, DEFS.pan, 900, 900);
      wire(p, end(a.outputs[0].module, 'add'), end(pan.id, 'in'));
      a.modules.push(pan.id);
      a.outputs = [{ module: pan.id, port: 'l', label: 'L' }, { module: pan.id, port: 'r', label: 'R' }];
      return a;
    }, 'stereo', true, 2],
    ['a stereo effect as it is', stereoOtter, 'stereo', true, 2],
  ] as const) {
    it(`${label}: on it sounds the same, off it passes the dry`, () => {
      const r = compare(make, mode, stereo);
      expect(r.added).toHaveLength(mixers);
      if (mixers === 1) expect(r.added[0].stereo).toBe(true);
      expect(loud(r.unfixedOff[0])).toBe(0); // (the problem: silent when off)
      expect(r.on).toEqual(r.before);
      expect(loud(r.dry[0])).toBeGreaterThan(0.01);
      expect(r.off).toEqual(r.dry);
    });
  }

  it('fixes an assembly on the canvas, its cables moving to the Mixer', () => {
    const { p } = synth();
    const a = otter(p);
    const src = addModule(p, DEFS.osc, 0, 0), out = p.modules.find((m) => m.type === 'output')!.id;
    for (const t of [a.inputs[0], ...a.inputs[0].also!]) wire(p, end(src.id, 'out'), t);
    wire(p, end(a.outputs[0].module, 'add'), end(out, 'l'));
    fixPassThrough(p, a);
    expect(passThroughProblem(p, a)).toBeNull();
    const mx = p.modules.find((m) => m.type === 'mixer')!;
    expect(a.outputs[0]).toMatchObject({ module: mx.id, port: 'out' });
    expect(p.cables.some((c) => c.from.module === mx.id && c.to.module === out)).toBe(true);
    expect(p.cables.some((c) => c.from.module === src.id && c.to.module === mx.id && c.to.port === 'in1')).toBe(true);
    expect(() => fixPassThrough(p, a)).toThrow(/already passes/);
  });
});

describe('fixPassThrough: Maths swapped for Attenuverters', () => {
  /** the owner's OTT as he built it (2026-11-29): a Math `a` its input, three bands, a Math its output */
  const ott = validateAssemblyDef(JSON.parse(readFileSync(new URL('./test-fixtures/OTT-original.assembly.json', import.meta.url), 'utf8')), DEFS);

  it('the OTT goes into a drawer as it is (a control input counts, D-1436); Math 1 and Math 16 are swapped; on the same, off the dry', () => {
    const { p, inst } = synth();
    const n = p.modules.length;
    const a = insertAssembly(p, DEFS, structuredClone(ott), 0, 900);
    const local = (id: number): number => p.modules[n + ott.modules.findIndex((m) => m.id === id)].id;
    expect(effectModes(p, a)).toEqual(['pair', 'wet']);
    const d = addDrawer(p, inst.id);
    const e = insertEffect(p, d, { assembly: a.id });
    expect(passThroughProblem(p, e)).toBe('the Math has no through input');
    expect(passThroughAction(p, e)).toBe('Swap the Maths for Attenuverters');
    const before = render(p);
    const off = (q: Patch): [Float32Array, Float32Array] => {
      const c = structuredClone(q);
      bypassAssembly(c, assembliesOf(c).find((x) => x.id === e.id)!, true);
      return render(c);
    };
    expect(loud(off(p)[0])).toBe(0);
    const maths = (q: Patch): number[] => q.modules.filter((m) => m.type === 'math').map((m) => m.id);
    const was = maths(p), types = p.modules.length;
    fixPassThrough(p, e);
    expect(p.modules).toHaveLength(types);
    const swapped = was.filter((id) => !maths(p).includes(id));
    // Math 1 and Math 16, in both copies of the L/R pair (a Math has no stereo mode)
    expect(swapped).toHaveLength(4);
    for (const id of [local(1), local(16)]) expect(swapped).toContain(id);
    for (const id of swapped) expect(p.modules.find((m) => m.id === id)).toMatchObject({ type: 'scale', params: { gain: 1, offset: 0 } });
    // the promoted knobs follow (Math 1's and Math 16's ka are their Attenuverters' gain)
    const src = assembliesOf(p).find((x) => x.name === 'OTT')!;
    for (const id of [local(1), local(16)]) expect(src.params.some((r) => r.module === id && r.param === 'gain')).toBe(true);
    expect(src.params.some((r) => r.param === 'ka' && [local(1), local(16)].includes(r.module))).toBe(false);
    expect(passThroughProblem(p, e)).toBeNull();
    expect(render(p)).toEqual(before);
    const dry = structuredClone(p);
    removeEffect(dry, e.id);
    expect(loud(render(dry)[0])).toBeGreaterThan(0.01);
    expect(off(p)).toEqual(render(dry));
    // the swapped patch is a valid patch: saved and opened again it plays the same
    const again = validatePatch(JSON.parse(JSON.stringify(p)), DEFS);
    expect(swapped.map((id) => again.modules.find((m) => m.id === id)?.type)).toEqual(swapped.map(() => 'scale'));
    expect(render(again)).toEqual(before);
  });

  it('a Math whose b has a cable is not swapped: the Mixer instead', () => {
    const { p } = synth();
    expect(passThroughAction(p, otter(p))).toBe('Add a pass-through mixer');
  });
});
