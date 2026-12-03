// SPDX-License-Identifier: GPL-3.0-only
// Preset loads hide their seam (#1545, Q7; engine.ts presetBegin .. presetEnd, engine.c eng_preset_*): the shapes the
// golden kits preset-shape-* check against the C engine, and the rules around them.
import { describe, expect, it } from 'vitest';
import { BLOCK, Engine, GL_BLOCKS, GL_DIP_BLOCKS } from './engine';
import { DEFS, DEVICE_SR } from './modules';
import { addModule, connect, emptyPatch, presetStepped } from './patch';

/** an Offset through a Mixer into the Output (level 1), and an Oscillator at level 0 into the Mixer: its wave a stepped row */
function rig() {
  const p = emptyPatch();
  const dc = addModule(p, DEFS.const, 0, 0), osc = addModule(p, DEFS.osc, 0, 160), mix = addModule(p, DEFS.mixer, 200, 0), out = addModule(p, DEFS.output, 400, 0);
  dc.params.value = 0.5;
  osc.params.level = 0;
  mix.params.l1 = 1;
  mix.params.l2 = 1;
  out.params.level = 1;
  connect(p, DEFS, { module: dc.id, port: 'out' }, { module: mix.id, port: 'in1' });
  connect(p, DEFS, { module: osc.id, port: 'out' }, { module: mix.id, port: 'in2' });
  connect(p, DEFS, { module: mix.id, port: 'out' }, { module: out.id, port: 'l' });
  const e = new Engine(DEVICE_SR);
  e.load(p);
  return { e, p, dc: dc.id, osc: osc.id, mix: mix.id };
}
const blocks = (e: Engine, n: number): Float32Array => {
  const l = new Float32Array(n * BLOCK), r = new Float32Array(n * BLOCK);
  e.render(l, r);
  return l;
};
const load = (e: Engine, members: number[], rows: [number, string, number][]): void => {
  e.presetBegin();
  for (const id of members) e.presetMember(id);
  for (const [id, name, v] of rows) e.presetParam(id, name, v);
  e.presetEnd();
};

describe('preset loads (#1545)', () => {
  it('a continuous row glides old to new over GL_BLOCKS blocks, a step a block, with no dip', () => {
    const { e, dc, osc, mix } = rig();
    blocks(e, 4);
    load(e, [dc, osc, mix], [[dc, 'value', 0.25]]);
    const out = blocks(e, GL_BLOCKS + 2);
    for (let k = 0; k < GL_BLOCKS + 2; k++) {
      const want = k < GL_BLOCKS - 1 ? 0.5 - (0.25 * (k + 1)) / GL_BLOCKS : 0.25;
      for (let i = 0; i < BLOCK; i++) expect(out[k * BLOCK + i]).toBeCloseTo(want, 6);
    }
  });

  it('a stepped row switches at the bottom of a dip of the instrument\'s audio: down and up over GL_DIP_BLOCKS blocks each', () => {
    const { e, dc, osc, mix } = rig();
    blocks(e, 4);
    load(e, [dc, osc, mix], [[osc, 'wave', 1]]);
    const out = blocks(e, 2 * GL_DIP_BLOCKS + 2), n = GL_DIP_BLOCKS * BLOCK;
    for (let i = 0; i < out.length; i++) {
      const g = i < n ? 1 - (i + 1) / n : i < 2 * n ? (i + 1 - n) / n : 1;
      expect(out[i]).toBeCloseTo(0.5 * g, 5);
    }
  });

  it('a load that changes nothing leaves every sample as it was', () => {
    const a = rig(), b = rig();
    blocks(a.e, 4);
    blocks(b.e, 4);
    load(a.e, [a.dc, a.osc, a.mix], [[a.dc, 'value', 0.5], [a.osc, 'wave', 0]]);
    expect(blocks(a.e, 20)).toEqual(blocks(b.e, 20));
  });

  it('a load naming no module dips what reaches the Output', () => {
    const { e, osc } = rig();
    blocks(e, 4);
    load(e, [], [[osc, 'wave', 1]]);
    const out = blocks(e, GL_DIP_BLOCKS);
    expect(out[out.length - 1]).toBeCloseTo(0, 6);
  });

  it('the editor\'s reload of a preset glides the rows of the modules that keep running', () => {
    const { e, p, dc, osc, mix } = rig();
    blocks(e, 4);
    const next = structuredClone(p);
    next.modules.find((m) => m.id === dc)!.params.value = 0.25;
    e.load(next, false, false, [dc, osc, mix]);
    expect(blocks(e, 1)[0]).toBeCloseTo(0.5 - 0.25 / GL_BLOCKS, 6);
  });

  it('stepped rows are the choices and the unitless rows of whole steps', () => {
    const pd = (t: string, n: string) => DEFS[t].params.find((q) => q.name === n)!;
    expect(presetStepped(pd('osc', 'wave'))).toBe(true);
    expect(presetStepped(pd('osc', 'unison'))).toBe(true);
    expect(presetStepped(pd('osc', 'coarse'))).toBe(false);
    expect(presetStepped(pd('filter', 'cutoff'))).toBe(false);
    expect(presetStepped(pd('osc', 'level'))).toBe(false);
  });
});
