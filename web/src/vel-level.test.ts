// SPDX-License-Identifier: GPL-3.0-only
// The global velocity to level (D-1460, Engine.velLevel; engine.c vl_*): off it changes nothing, on it scales a poly patch's
// parts where they leave their group and a mono-only patch's Output, never a patch without a Voicing. The CPU estimate
// counts the connected FM-1's setting and reserves it when not known (D-1461).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeAssembly } from './assembly';
import { CPU, cpuEstimate, cpuSettings, velLevelCounted, velLevelUse } from './cpu';
import { DeviceLink } from './device';
import { fakeAccess, fakeFm1, type FakeFm1 } from './test-fm1s';
import { Engine } from './engine';
import './factory-presets';
import { PRESETS, make } from './presets';
import type { Patch } from './patch';
import { addAlloc } from './test-poly';

/** `blocks` blocks: a chord at velocity `vel` (0..1) held for the first two thirds (300: 200), then let go; `amount`:
 * velLevel set before the load, or left as made (undefined) */
function render(p: Patch, vel: number, amount?: number, blocks = 300): Float32Array {
  const e = new Engine(48000);
  if (amount !== undefined) e.velLevel = amount;
  e.load(p);
  const off = Math.round((blocks * 2) / 3);
  const out = new Float32Array(blocks * 128 * 2), l = new Float32Array(128), r = new Float32Array(128);
  for (let b = 0; b < blocks; b++) {
    if (b === 2) for (const k of [60, 64, 67, 71]) e.noteOn(k, vel);
    if (b === off) for (const k of [60, 64, 67, 71]) e.noteOff(k);
    e.render(l, r);
    out.set(l, b * 256);
    out.set(r, b * 256 + 128);
  }
  return out;
}
const rms = (a: Float32Array): number => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / a.length);
const mode = (p: Patch): number => {
  const e = new Engine(48000);
  e.load(p);
  return (e as unknown as { velMode: number }).velMode;
};

describe('velocity to level (D-1460)', () => {
  // (120 blocks: the note on, 200 ms held, the note off and 100 ms of the release; one case per patch, each with its own
  // time limit: all of them in one took 94 s of a 60 s limit under coverage in CI, #1449)
  describe('at 0 every factory patch renders sample for sample as with the setting never set', () => {
    it.each(Object.keys(PRESETS))('%s', (name) => expect(render(PRESETS[name](), 0.3, 0, 120)).toEqual(render(PRESETS[name](), 0.3, undefined, 120)));
  });

  it('a note at velocity 127 plays as it does with the setting off, at 100 %', () => {
    for (const name of ['Oracle V', 'Algo Four', 'Silver Box', 'Monolith D']) expect(render(PRESETS[name](), 1, 1), name).toEqual(render(PRESETS[name](), 1));
  });

  it('on, a poly patch (Oracle V, Algo Four) and a mono-only one (Silver Box) get quieter with the velocity', () => {
    expect([mode(PRESETS['Oracle V']()), mode(PRESETS['Algo Four']()), mode(PRESETS['Silver Box']())]).toEqual([1, 1, 2]);
    for (const name of ['Oracle V', 'Algo Four', 'Silver Box']) {
      const off = rms(render(PRESETS[name](), 0.3)), full = rms(render(PRESETS[name](), 0.3, 1)), half = rms(render(PRESETS[name](), 0.3, 0.5));
      expect(full / off, name).toBeGreaterThan(0.1);
      expect(full / off, name).toBeLessThan(0.5);
      expect(half, name).toBeGreaterThan(full);
      expect(half, name).toBeLessThan(off);
    }
  });

  it('a patch without a Voicing (the 808 Kit, Verona Drum 1) plays as it is', () => {
    for (const name of ['808 Kit', 'Verona Drum 1']) {
      expect(mode(PRESETS[name]()), name).toBe(0);
      expect(render(PRESETS[name](), 0.3, 1), name).toEqual(render(PRESETS[name](), 0.3));
    }
  });

  it('a poly patch with more than 16 outputs leaving its group plays as it is', () => {
    const many = (n: number): Patch => {
      const oscs: number[] = [];
      const p = make('many', (add, wire) => {
        add('fm1', 0, 0);
        const out = add('output', 0, 0, { level: 0.5 }), sum = add('mixer', 0, 0, { l1: 1, l2: 1, l3: 1, l4: 1 });
        const mixers = Array.from({ length: Math.ceil(n / 4) }, () => add('mixer', 0, 0, { l1: 0.25, l2: 0.25, l3: 0.25, l4: 0.25 }));
        for (let i = 0; i < n; i++) {
          oscs.push(add('osc', 0, 0, { wave: 2, level: 0.2, coarse: i }));
          wire(oscs[i], 'out', mixers[i >> 2], `in${(i & 3) + 1}`);
        }
        mixers.forEach((m, i) => wire(m, 'out', i < 4 ? sum : out, i < 4 ? `in${i + 1}` : 'r'));
        wire(sum, 'out', out, 'l');
      });
      const alloc = addAlloc(p, { parts: 2 });   // (the oscillators alone in the poly group: each its own output leaving it)
      for (const o of oscs) p.cables.push({ from: { module: alloc.id, port: 'pitch' }, to: { module: o, port: 'pitch' } });
      makeAssembly(p, [alloc.id, ...oscs], 'poly').poly = {};
      return p;
    };
    expect(mode(many(16))).toBe(1);
    expect(rms(render(many(16), 0.3, 1))).toBeLessThan(rms(render(many(16), 0.3)));
    expect(mode(many(17))).toBe(0);
    expect(render(many(17), 0.3, 1)).toEqual(render(many(17), 0.3));
  });

  it('the CPU estimate counts it while on, at least what the rig measured (docs/measurements/2026-11-28-rig-vel-level.md)', () => {
    const vl = CPU.velLevel!, use = (name: string, voices?: number): number => {
      const p = PRESETS[name]();
      if (voices) for (const m of p.modules) if (m.type === 'alloc') m.params.voices = voices;
      return velLevelUse(p) * CPU.blockUs;
    };
    // every factory patch: a cost exactly where the engine scales (poly or mono-only), none where it does not
    for (const [name, mk] of Object.entries(PRESETS)) expect(velLevelUse(mk()) > 0, name).toBe(mode(mk()) !== 0);
    // the fit reads at least the rig's worst of each measured patch: Algo Four at 8 voices as measured (before #1427 its 4
    // operators left the group: 32 vl_parts) +4.9 points, Oracle V at 5 (5 vl_parts) +1.2 stopped
    expect(vl.fixedUs + 32 * vl.partUs).toBeGreaterThanOrEqual(0.049 * CPU.blockUs);
    expect(vl.fixedUs + 5 * vl.partUs).toBeGreaterThanOrEqual(0.012 * CPU.blockUs);
    expect(use('Algo Four', 8)).toBe(vl.fixedUs + 8 * vl.partUs);   // (since #1427 one VCA leaves the group, 8 parts)
    expect(use('Oracle V', 5)).toBe(vl.fixedUs + 5 * vl.partUs);
    const p = PRESETS['Algo Four'](), off = cpuEstimate(p);
    expect(off.velLevelUs).toBe(0);   // (off as made: a patch alone, as the surveys measured it)
    cpuSettings.velLevel = 100;
    try {
      expect(cpuEstimate(p).use).toBeCloseTo(off.use + velLevelUse(p), 9);
      expect(cpuEstimate(p).velLevelUs).toBeCloseTo(velLevelUse(p) * CPU.blockUs, 9);
    } finally {
      cpuSettings.velLevel = 0;
    }
  });
});

describe("the CPU estimate takes the connected FM-1's VEL TO LEVEL (D-1461)", () => {
  const g = globalThis as unknown as { navigator: { requestMIDIAccess?: unknown } };
  let saved: unknown;
  beforeEach(() => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
    vi.stubGlobal('window', globalThis);
    saved = g.navigator.requestMIDIAccess;
  });
  afterEach(() => {
    g.navigator.requestMIDIAccess = saved;
    vi.unstubAllGlobals();
    cpuSettings.velLevel = 0;
  });
  /** what main.ts readFm1Vel gives the estimate with this FM-1 connected (null: none): its VEL TO LEVEL, else null */
  const reported = async (fm1: FakeFm1 | null): Promise<number | null> => {
    if (!fm1) return null;
    g.navigator.requestMIDIAccess = async () => fakeAccess(fm1);
    const link = new DeviceLink();
    await link.connect({});
    return link.deviceVelLevel();
  };
  it('counts it while the FM-1 reports it on, leaves it out while off, and reserves it with no FM-1 or older firmware', async () => {
    const p = PRESETS['Algo Four']();
    for (const m of p.modules) if (m.type === 'alloc') m.params.voices = 8;
    const alone = cpuEstimate(p).use, cost = velLevelUse(p);
    expect(cost).toBeGreaterThan(0.015);
    const cases: [string, FakeFm1 | null, number | null, number][] = [
      ['FM-1 at 35 %', fakeFm1('a', { velLevel: 35 }), 35, cost],
      ['FM-1 at 100 %', fakeFm1('b', { velLevel: 100 }), 100, cost],   // (the cost is the same at any amount)
      ['FM-1 off', fakeFm1('c', { velLevel: 0 }), 0, 0],
      ['firmware from before the longer read', fakeFm1('d'), null, cost],
      ['firmware without DEVICE_SETTINGS', fakeFm1('e', { features: 128 }), null, cost],
      ['no FM-1', null, null, cost],
    ];
    for (const [what, fm1, says, adds] of cases) {
      const v = await reported(fm1);
      expect(v, what).toBe(says);
      cpuSettings.velLevel = v;
      expect(velLevelCounted(), what).toBe(adds > 0);
      expect(cpuEstimate(p).use, what).toBeCloseTo(alone + adds, 9);
    }
  });
  it('a patch it does not scale (the 808 Kit) costs nothing, reserved or not', () => {
    const p = PRESETS['808 Kit']();
    const alone = cpuEstimate(p).use;
    cpuSettings.velLevel = null;
    expect(cpuEstimate(p).use).toBe(alone);
    expect(cpuEstimate(p).velLevelUs).toBe(0);
  });
});
