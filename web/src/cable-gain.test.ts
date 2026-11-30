// SPDX-License-Identifier: GPL-3.0-only
// #1475: a cable's own gain and offset (format 73, the side section's SIDE_GAIN / SIDE_OFFSET bits). The engines' sound is
// tools/golden.sh (the cable-gain kits); here the format, the binary round trip, the budget and the presets' view.
import { describe, expect, it } from 'vitest';
import { CPU, cpuEstimate } from './cpu';
import { parseBinary } from './bin-parse';
import { DEFS } from './modules';
import { addModule, cableScaleText, cableValue, connect, newPatch, validatePatch, type Patch } from './patch';
import { readFromFm1 } from './patch-reader';
import { deviceBudget, encodePatch, FORMAT_1_31, FORMAT_1_33, SIDE_GAIN, SIDE_OFFSET } from './patchbin';
import { unheldChanges, unheldSettings } from './preset-fit';

/** an LFO into an oscillator's pitch and the oscillator into the Output: the LFO cable is the one scaled */
function rig(): { p: Patch; lfo: number; osc: number } {
  const p = newPatch(DEFS);
  const lfo = addModule(p, DEFS.lfo, 0, 0), osc = addModule(p, DEFS.osc, 200, 0), out = p.modules.find((m) => m.type === 'output')!;
  connect(p, DEFS, { module: lfo.id, port: 'out' }, { module: osc.id, port: 'pitch' });
  connect(p, DEFS, { module: osc.id, port: 'out' }, { module: out.id, port: 'l' });
  return { p, lfo: lfo.id, osc: osc.id };
}
const lfoCable = (p: Patch, lfo: number) => p.cables.find((c) => c.from.module === lfo)!;

describe('cable gain and offset (#1475)', () => {
  it('a patch without them keeps its lower format byte for byte; one with them is written in format 73', () => {
    const { p, lfo } = rig();
    const plain = encodePatch(validatePatch(JSON.parse(JSON.stringify(p)), DEFS), true);
    expect(plain[1]).toBeLessThanOrEqual(FORMAT_1_31);
    const c = lfoCable(p, lfo);
    c.gain = 1;
    c.offset = 0;
    expect(encodePatch(validatePatch(JSON.parse(JSON.stringify(p)), DEFS), true)).toEqual(plain);   // (defaults: no change)
    c.gain = 0.5;
    c.offset = 2;
    const scaled = encodePatch(p, true);
    expect(scaled[1]).toBe(FORMAT_1_33);
    expect(scaled.length - plain.length).toBeLessThanOrEqual(1 + 10);   // (the side section's count byte at most, then 10 bytes)
  });

  it('round-trips through the binary byte for byte, each value in Q16.16', () => {
    const { p, lfo } = rig();
    Object.assign(lfoCable(p, lfo), { gain: -0.25, offset: 1.5 });
    const bin = encodePatch(p, true);
    const parsed = parseBinary(bin)!;
    const c = parsed.cables.find((x) => x.gain !== undefined)!;
    expect([c.gain, c.offset, c.side]).toEqual([-0.25, 1.5, undefined]);
    const back = readFromFm1(bin, { name: 'x' })!;
    expect(back.patch.cables.filter((x) => x.gain !== undefined || x.offset !== undefined)).toHaveLength(1);
    expect(parseBinary(encodePatch(back.patch, true))!.cables).toEqual(parsed.cables);   // (whole binaries: tools/golden.sh's kits)
    // (gain only, offset only: 6 bytes each, bit 2 or bit 3)
    Object.assign(lfoCable(p, lfo), { gain: 2, offset: undefined });
    const g = encodePatch(validatePatch(JSON.parse(JSON.stringify(p)), DEFS), true);
    expect(parseBinary(g)!.cables.find((x) => x.gain !== undefined)?.offset).toBeUndefined();
    expect(SIDE_GAIN | SIDE_OFFSET).toBe(12);
  });

  it('validatePatch holds them to ±64 in Q16.16 steps, drops the defaults and drops them on a keys cable', () => {
    const { p, lfo } = rig();
    Object.assign(lfoCable(p, lfo), { gain: 1000, offset: 0.1 });
    const v = validatePatch(JSON.parse(JSON.stringify(p)), DEFS);
    const c = lfoCable(v, lfo);
    expect(c.gain).toBe(64);
    expect(c.offset).toBe(cableValue(0.1));
    expect(c.offset! * 65536).toBe(Math.round(c.offset! * 65536));
    const keys = v.cables.find((x) => x.from.port === 'keys');
    if (keys) {
      Object.assign(keys, { gain: 2 });
      expect(validatePatch(JSON.parse(JSON.stringify(v)), DEFS).cables.find((x) => x.from.port === 'keys')?.gain).toBeUndefined();
    }
    expect(cableScaleText({ ...c, gain: 0.5, offset: 2 })).toBe('×0.5 +2');
    expect(cableScaleText({ ...c, gain: -1, offset: undefined })).toBe('×−1');
    expect(cableScaleText({ ...c, gain: undefined, offset: -0.25 })).toBe('−0.25');
  });

  it('the budget counts a scaled input as a sum, and the scaled tables (12 bytes a cable, 4 a word)', () => {
    const { p, lfo } = rig();
    const before = deviceBudget(p);
    lfoCable(p, lfo).gain = 0.5;
    const after = deviceBudget(p);
    expect(after.lines.scaledBytes).toBe(12 + 4 * 2);   // (one cable; one sum: its offset and one source's gain)
    expect(after.buffers).toBe(before.buffers + 1);      // (the oscillator's pitch now sums its one source)
  });

  it('no preset holds them: two patches that differ only in a cable gain name it', () => {
    const { p, lfo } = rig();
    const q = structuredClone(p);
    lfoCable(q, lfo).gain = 0.5;
    expect(unheldSettings(p, q)).toMatch(/^settings no device preset holds: cable gains/);
    expect(unheldChanges(p, q)).toEqual([expect.stringMatching(/×1 → ×0\.5$/)]);
  });

  it('the CPU estimate counts each scaled cable’s multiply: N scaled cables cost about N times the scaled sum more', () => {
    const n = 6;
    const make = (gain?: number): Patch => {
      const p = newPatch(DEFS, 'cpu scaled');
      for (let k = 0; k < n; k++) {
        const lfo = addModule(p, DEFS.lfo, 20, 100 * k), vca = addModule(p, DEFS.vca, 340, 100 * k);
        connect(p, DEFS, { module: lfo.id, port: 'out' }, { module: vca.id, port: 'cv' });
        if (gain !== undefined) p.cables[p.cables.length - 1].gain = gain;
        connect(p, DEFS, { module: vca.id, port: 'out' }, { module: p.modules[1].id, port: 'l' });   // (heard: counted)
      }
      return p;
    };
    const per = CPU.sum.scaled.port + CPU.sum.scaled.source;
    expect(per).toBeGreaterThan(CPU.sum.source);
    expect(cpuEstimate(make(0.5)).cycles - cpuEstimate(make()).cycles).toBeCloseTo(n * per, -1);
  });
});
