// SPDX-License-Identifier: GPL-3.0-only
import { describe, expect, it } from 'vitest';
import { armable, armableDevices, armDrawing, armedFromMask, armedWith, armMask, armView, keepArmed, mutedCables, noKeysReach, virtualCables } from './arm';
import { assembliesOf } from './assembly';
import { devicesOf } from './pages';
import { deviceView } from './poly';
import { PRESETS } from './presets';
import { relocatedPatches } from './community-factory';
import { FACTORY } from './assemblies';
import { insertAssembly } from './assembly';
import { newPatch } from './patch';
import { defIsEngine, wireEngine } from './engines';
import { Engine } from './engine';
import { DEFS } from './modules';
import { addModule, connect, emptyPatch, type ModuleInst, type Patch } from './patch';

const SR = 48000;

/** Main, a Voicing module A (its gate on the left) and a Drum map B (its first row's gate on the right; an unkeyed Voicing
 * would leave the patch, and the Output mono), Main's keys cabled into A only; the keys played are B's first row (36) */
function rig(): { p: Patch; main: ModuleInst; a: ModuleInst; b: ModuleInst; out: ModuleInst } {
  const p = emptyPatch('arm');
  const main = addModule(p, DEFS.fm1, 0, 0);
  main.params.tempo = 120;
  const out = addModule(p, DEFS.output, 0, 0);
  out.params.level = 1;
  const a = addModule(p, DEFS.alloc, 0, 0);
  const b = addModule(p, DEFS.drummap, 0, 0);
  connect(p, DEFS, { module: main.id, port: 'keys' }, { module: a.id, port: 'keys' });
  connect(p, DEFS, { module: a.id, port: 'gate' }, { module: out.id, port: 'l' });
  connect(p, DEFS, { module: b.id, port: 'g1' }, { module: out.id, port: 'r' });
  return { p, main, a, b, out };
}

/** the left and right outputs at the end of a block, after a block for the keys to land */
function at(e: Engine): [number, number] {
  const l = new Float32Array(384), r = new Float32Array(384);
  e.render(l, r);
  return [l[383], r[383]];
}

describe('arming as a set (#190)', () => {
  it('anything with a keys input can be armed; Main and plain modules cannot', () => {
    const { p, main, a, out } = rig();
    expect(armable(p, `m${a.id}`)).toBe(true);
    expect(armable(p, `m${main.id}`)).toBe(false);
    expect(armable(p, `m${out.id}`)).toBe(false);
    expect(armableDevices(p).length).toBe(2);
    expect(keepArmed(p, [`m${a.id}`, `m${out.id}`, 'm999'])).toEqual([`m${a.id}`]);
  });

  it('none armed: the cables decide (the same patch)', () => {
    const { p } = rig();
    expect(armView(p, [])).toBe(p);
    const e = new Engine(SR);
    e.load(p);
    e.noteOn(36, 1);
    expect(at(e)).toEqual([1, 0]);
  });

  it('armed: only armed devices hear Main, cable or not; several at once', () => {
    const { p, a, b } = rig();
    expect(virtualCables(p, [`m${b.id}`]).map((c) => c.to.module)).toEqual([b.id]);
    expect(mutedCables(p, [`m${b.id}`]).map((c) => c.to.module)).toEqual([a.id]);
    expect(mutedCables(p, [`m${a.id}`, `m${b.id}`])).toEqual([]);
    const e = new Engine(SR);
    e.load(p);
    e.arm([`m${b.id}`]);
    e.noteOn(36, 1);
    expect(at(e)).toEqual([0, 1]); // B hears the key, A (cabled) does not
    e.noteOff(36);
    at(e);
    e.arm([`m${a.id}`, `m${b.id}`]);
    e.noteOn(36, 1);
    expect(at(e)).toEqual([1, 1]); // a layer
    e.arm([]);
    expect(at(e)).toEqual([1, 1]); // the held key keeps sounding through the change (#1518, D-1554)
    e.noteOn(38, 1);
    expect(at(e)).toEqual([1, 1]); // a key pressed meanwhile goes the old way too
    e.noteOff(36);
    e.noteOff(38);
    expect(at(e)).toEqual([0, 0]); // let go: quiet, and the arm takes
    e.noteOn(36, 1);
    expect(at(e)).toEqual([1, 0]); // the cables again
  });

  it("a Voicing on its own MIDI channel hears that channel whatever is armed (D-1367: a sidechain's Voicing while the SEQ page arms a track)", () => {
    const { p, a, b } = rig();
    a.params.channel = 5;
    expect(mutedCables(p, [`m${b.id}`])).toEqual([]); // Main's keys cable into A stays
    const e = new Engine(SR);
    e.load(p);
    e.arm([`m${b.id}`]);
    e.noteOn(36, 1, 5);
    expect(at(e)).toEqual([1, 1]); // A takes channel 5, B (armed, on the device's channel: all) the key too
    e.noteOff(36, 5);
    at(e);
    e.noteOn(36, 1, 1);
    expect(at(e)).toEqual([0, 1]); // channel 1 is not A's: the arm decides, B alone
  });

  it('arming reroutes only Main: a Steps track keeps its cable into what it drives', () => {
    const { p, a, b } = rig();
    const st = addModule(p, DEFS.steps, 0, 0);
    p.cables = p.cables.filter(c => !(c.to.module === a.id && c.to.port === 'keys'));
    expect(connect(p, DEFS, { module: st.id, port: 'keys' }, { module: a.id, port: 'keys' })).toBe(true);
    const v = armView(p, [`m${b.id}`]);
    expect(v.cables.some((c) => c.from.module === st.id && c.to.module === a.id)).toBe(true);
    expect(v.cables.some((c) => c.to.module === a.id && c.from.module !== st.id)).toBe(false); // Main's cable into A muted
  });

  it('goes to the FM-1 as a mask of the armed devices\' modules, and comes back from one (#191)', () => {
    const p = newPatch(DEFS);
    const a = insertAssembly(p, DEFS, FACTORY.find((d) => d.name === 'Hera 4')!, 0, 0);
    const b = insertAssembly(p, DEFS, FACTORY.find((d) => d.name === 'Oracle V')!, 0, 900);
    wireEngine(p, a);
    wireEngine(p, b);
    const out = p.modules.find((m) => m.type === 'output')!;
    connect(p, DEFS, { module: b.outputs[0].module, port: b.outputs[0].port }, { module: out.id, port: 'r' }); // (both reach the Output: the FM-1 drops what does not)
    const words = armMask(p, [`a${b.id}`]);
    expect(words.some((w) => w)).toBeTruthy();
    expect(armedFromMask(p, words)).toEqual([`a${b.id}`]);
    const both = armMask(p, [`a${a.id}`, `a${b.id}`]);
    expect(armedFromMask(p, both).sort()).toEqual([`a${a.id}`, `a${b.id}`].sort());
    expect(armMask(p, [])).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  });
});

describe('an instrument armed through its key sources (#395)', () => {
  const sourceOf = (p: Patch, type: string): number => p.modules.find((m) => m.type === type)!.id;

  it('every factory instrument fed by a track or an Arpeggiator arms them with it; an Arpeggiator alone is not armed', () => {
    for (const [name, make] of Object.entries(PRESETS)) {
      const p = make();
      const arp = p.modules.find((m) => m.type === 'arp');
      if (arp) expect(armable(p, `m${arp.id}`), name).toBe(false);
      for (const a of assembliesOf(p)) {
        const fed = p.cables.some((c) => a.modules.includes(c.to.module) && c.from.port === 'keys' && !a.modules.includes(c.from.module));
        if (!fed) continue;
        expect(armable(p, `a${a.id}`), `${name}: ${a.label}`).toBe(true);
        const on = armedWith(p, [`a${a.id}`]);
        if (arp) expect(on, name).toContain(`m${arp.id}`);
        // nothing the keys reach the instrument through is muted, and only a keys input nothing cables into gets Main's
        expect(mutedCables(p, [`a${a.id}`]).filter((c) => on.includes(`m${c.to.module}`)), name).toEqual([]);
        for (const v of virtualCables(p, [`a${a.id}`]))
          expect(p.cables.some((c) => c.to.module === v.to.module && c.to.port === v.to.port), name).toBe(false);
        expect(armedFromMask(p, armMask(p, [`a${a.id}`])), name).toEqual([`a${a.id}`]);
      }
    }
  });

  it("Oracle V armed: Main's keys reach it through its track and the bypassed Arpeggiator, and the mask names both", () => {
    const p = relocatedPatches['Oracle V']();
    const a = assembliesOf(p).find((x) => x.label === 'Oracle V')!;
    const steps = sourceOf(p, 'steps'), arp = sourceOf(p, 'arp');
    expect(armedWith(p, [`a${a.id}`]).sort()).toEqual([`a${a.id}`, `m${arp}`, `m${steps}`].sort());
    const view = armView(p, [`a${a.id}`]);
    expect(view.cables.some((c) => c.from.port === 'keys' && c.to.module === steps)).toBe(true);
    const [lo, hi] = armMask(p, [`a${a.id}`]);
    const [slo, shi] = armMask(p, [`m${steps}`]);
    expect([lo & slo, hi & shi]).toEqual([slo, shi]);
  });
});

describe('what the editor draws for the arm (#418): everything the arm routes, nothing else', () => {
  const ends = (c: { from: { module: number; port: string }; to: { module: number; port: string } }): string => `${c.from.module}:${c.from.port}>${c.to.module}:${c.to.port}`;
  const heraChain = (): { p: Patch; a: string; steps: number; arp: number; cables: string[] } => {
    const p = relocatedPatches['Hera 4']();
    const a = `a${assembliesOf(p).find((x) => x.label === 'Hera 4')!.id}`;
    const main = p.modules.find((m) => m.type === 'fm1')!.id;
    const steps = p.modules.find((m) => m.type === 'steps')!.id, arp = p.modules.find((m) => m.type === 'arp')!.id;
    // the factory chain: Main's keys into the track, the track's into the Arpeggiator, its into the instrument
    const chain = p.cables.filter((c) => (c.from.module === main && c.from.port === 'keys') || (c.from.module === steps && c.from.port === 'keys') || (c.from.module === arp && c.from.port === 'keys'));
    expect([...new Set(chain.map((c) => c.from.module))].sort()).toEqual([main, steps, arp].sort());   // (the Arpeggiator's keys reach the voices' Voicing and the LFO delay's)
    return { p, a, steps, arp, cables: chain.map(ends).sort() };
  };

  it('a factory instrument armed at the instrument: no virtual cable, the whole chain live, the track and the Arpeggiator armed with it', () => {
    const { p, a, steps, arp, cables } = heraChain();
    const d = armDrawing(p, [a]);
    expect(d.virtual).toEqual([]);
    expect(d.muted).toEqual([]);
    expect(d.live.map(ends).sort()).toEqual(cables);
    expect(d.with.sort()).toEqual([`m${arp}`, `m${steps}`].sort());
  });

  it('armed at the track: the chain is live on from the track too, nothing is armed with it', () => {
    const { p, steps, cables } = heraChain();
    const d = armDrawing(p, [`m${steps}`]);
    expect(d.virtual).toEqual([]);
    expect(d.live.map(ends).sort()).toEqual(cables);
    expect(d.with).toEqual([]);
  });

  it("from the FM-1's masks: SEL on the instrument's page names its key sources and draws the instrument armed; the SEQ page names the track alone", () => {
    const { p, a, steps, arp, cables } = heraChain();
    const index = new Map(deviceView(p, true).patch.modules.map((m, i) => [m.id, i]));
    // (the mask's words: modules 0..31, 32..63, ..)
    const bit = (...ids: number[]): number[] => { const w = [0, 0, 0, 0]; for (const id of ids) { const i = index.get(id)!; w[i >> 5] = (w[i >> 5] | (1 << (i & 31))) >>> 0; } return w; };
    // engine.c eng_arms: an instrument fed by an Arpeggiator arms as the Arpeggiator and the track it plays, not its own modules
    const sel = armedFromMask(p, bit(steps, arp));
    expect(sel).toEqual([a]);
    expect(armDrawing(p, sel)).toEqual(armDrawing(p, [a]));
    // the SEQ page (D-545) arms the track it shows
    const seq = armedFromMask(p, bit(steps));
    expect(seq).toEqual([`m${steps}`]);
    expect(armDrawing(p, seq).live.map(ends).sort()).toEqual(cables);
    // and the editor's own mask comes back as what was armed
    expect(armedFromMask(p, armMask(p, [a]))).toEqual([a]);
  });

  it('a device no cable feeds gets a virtual cable into its keys jack, and the cable into the other device is muted', () => {
    const { p, main, a, b } = rig();
    const d = armDrawing(p, [`m${b.id}`]);
    expect(d.virtual.map(ends)).toEqual([`${main.id}:keys>${b.id}:keys`]);
    expect(d.muted.map(ends)).toEqual([`${main.id}:keys>${a.id}:keys`]);
    expect(d.live).toEqual([]);
    expect(d.with).toEqual([]);
    // the cabled device armed: its cable is live, nothing virtual
    const e = armDrawing(p, [`m${a.id}`]);
    expect(e.virtual).toEqual([]);
    expect(e.live.map(ends)).toEqual([`${main.id}:keys>${a.id}:keys`]);
  });

  it('nothing armed: nothing drawn', () => {
    expect(armDrawing(rig().p, [])).toEqual({ virtual: [], live: [], muted: [], with: [] });
  });
});

describe('an engine no keys cable reaches is not armed (D-905, D-818)', () => {
  const ENGINES = FACTORY.filter((d) => defIsEngine(d));
  /** the engine's modules in the device form, as the mask SEL on its page would arm without the mark (engine.c eng_arms) */
  const ownMask = (p: Patch, ids: number[]): number[] => {
    const w = [0, 0, 0, 0];
    deviceView(p, true).patch.modules.forEach((m, i) => { if (ids.includes(m.id)) w[i >> 5] |= 1 << (i & 31); });
    return w.map((x) => x >>> 0);
  };

  it('every factory engine, poly and mono: armable with Main\'s keys cabled in, not without', () => {
    expect(ENGINES.length).toBeGreaterThan(5);
    let poly = 0;
    for (const def of ENGINES) {
      const p = newPatch(DEFS);
      const a = insertAssembly(p, DEFS, def, 0, 0);
      wireEngine(p, a);
      const key = `a${a.id}`;
      expect(armable(p, key), def.name).toBe(true);
      expect(noKeysReach(p, key), def.name).toBe(false);
      const main = p.modules.find((m) => m.type === 'fm1')!;
      p.cables = p.cables.filter((c) => !(c.from.module === main.id && c.from.port === 'keys'));
      if (a.poly) poly++;
      expect(noKeysReach(p, key), def.name).toBe(true);
      expect(armable(p, key), def.name).toBe(false);
      expect(armableDevices(p), def.name).not.toContain(key);
      expect(keepArmed(p, [key]), def.name).toEqual([]);
      expect(virtualCables(p, [key]), def.name).toEqual([]);
      expect(armView(p, [key]), def.name).toBe(p);
      // (a mask naming its modules, as older firmware sends for a poly engine, arms nothing in the editor either)
      expect(armedFromMask(p, ownMask(p, a.modules)), def.name).toEqual([]);
    }
    expect(poly, 'a poly engine among them').toBeGreaterThan(0);
  });

  it('Basic Poly with the keys cable into its Voicing removed (the 1.9.0 device check T12): no arm, no virtual cable, silent', () => {
    const p = PRESETS['Basic Poly']();
    const alloc = p.modules.find((m) => m.type === 'alloc')!;
    p.cables = p.cables.filter((c) => !(c.to.module === alloc.id && c.to.port === 'keys'));
    const a = assembliesOf(p).find((x) => x.modules.includes(alloc.id) || x.poly)!;
    const key = `a${a.id}`;
    expect(noKeysReach(p, key)).toBe(true);
    expect(armable(p, key)).toBe(false);
    expect(armedFromMask(p, ownMask(p, a.modules))).toEqual([]);
    expect(armDrawing(p, [key]).virtual).toEqual([]);
  });

  it('an engine a Steps track drives through other cables, no keys cable reaching it (#633, D-295): still not armed', () => {
    const p = newPatch(DEFS);
    const def = ENGINES.find((d) => !!d.poly) ?? ENGINES[0];
    const a = insertAssembly(p, DEFS, def, 0, 0);
    wireEngine(p, a);
    const main = p.modules.find((m) => m.type === 'fm1')!;
    p.cables = p.cables.filter((c) => !(c.from.module === main.id && c.from.port === 'keys'));
    const t = addModule(p, DEFS.steps, 0, 0);
    expect(noKeysReach(p, `a${a.id}`)).toBe(true);
    // the track's trig or pitch into any input on the card that takes it
    const into = a.inputs.some((r) => ['trig', 'pitch'].some((o) => connect(p, DEFS, { module: t.id, port: o }, { module: r.module, port: r.port })));
    expect(into, def.name).toBe(true);
    expect(devicesOf(p, DEFS).find((d) => d.asm === a.id)?.track, 'the track drives it').toBe(t.id);
    expect(noKeysReach(p, `a${a.id}`)).toBe(true);
    expect(armable(p, `a${a.id}`)).toBe(false);
    expect(armableDevices(p)).not.toContain(`a${a.id}`);
    expect(armedFromMask(p, ownMask(p, a.modules))).toEqual([]);
    // (Main's keys into the track and the track's keys into the engine: reached, armed with the track)
    const main2 = p.modules.find((m) => m.type === 'fm1')!;
    connect(p, DEFS, { module: main2.id, port: 'keys' }, { module: t.id, port: 'keys' });
    const keysIn = a.inputs.find((r) => DEFS[p.modules.find((m) => m.id === r.module)!.type].inputs.find((x) => x.name === r.port)?.kind === 'keys')!;
    connect(p, DEFS, { module: t.id, port: 'keys' }, { module: keysIn.module, port: keysIn.port });
    expect(noKeysReach(p, `a${a.id}`)).toBe(false);
    expect(armable(p, `a${a.id}`)).toBe(true);
  });
});

describe('more than 64 modules (#721, #1286: the FM-1 takes 254)', () => {
  // Main's keys into a Drum map placed after n mixers in a chain to the Output: its index is past n - 1
  const many = (n: number): { p: Patch; dm: number } => {
    const p = newPatch(DEFS);
    const out = p.modules.find((m) => m.type === 'output')!;
    const main = p.modules.find((m) => m.type === 'fm1')!;
    let prev = -1;
    for (let k = 0; k < n; k++) {
      const m = addModule(p, DEFS.mixer, 800, 40 * k);
      if (prev >= 0) connect(p, DEFS, { module: prev, port: 'out' }, { module: m.id, port: 'in1' });
      prev = m.id;
    }
    connect(p, DEFS, { module: prev, port: 'out' }, { module: out.id, port: 'l' });
    const dm = addModule(p, DEFS.drummap, 200, 600);
    connect(p, DEFS, { module: main.id, port: 'keys' }, { module: dm.id, port: 'keys' });
    connect(p, DEFS, { module: dm.id, port: 'g1' }, { module: out.id, port: 'r' });
    return { p, dm: dm.id };
  };

  it('a module past index 63 goes into the mask\'s third word and comes back', () => {
    const { p, dm } = many(70);
    const i = deviceView(p, true).patch.modules.findIndex((m) => m.id === dm);
    expect(i).toBeGreaterThan(63);
    const words = armMask(p, [`m${dm}`]);
    expect(words).toHaveLength(8);
    expect(words[i >> 5]).toBe((1 << (i & 31)) >>> 0);
    expect(words.filter((w, k) => k !== i >> 5 && w)).toEqual([]);
    expect(armedFromMask(p, words)).toEqual([`m${dm}`]);
    expect(armedFromMask(p, words.slice(0, 2))).toEqual([]);   // (two words, as older firmware sends: modules 0..63)
  });

  it('a module past index 223 goes into the mask\'s eighth word and comes back; four words (1.26 firmware) do not reach it', () => {
    const { p, dm } = many(240);
    const i = deviceView(p, true).patch.modules.findIndex((m) => m.id === dm);
    expect(i).toBeGreaterThan(223);
    const words = armMask(p, [`m${dm}`]);
    expect(words[7]).toBe((1 << (i & 31)) >>> 0);
    expect(armedFromMask(p, words)).toEqual([`m${dm}`]);
    expect(armedFromMask(p, words.slice(0, 4))).toEqual([]);
  });
});
