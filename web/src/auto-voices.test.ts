// SPDX-License-Identifier: GPL-3.0-only
// Voices outside assemblies (D-1270): which modules a Voicing makes per voice (the chain rule), what making them does
// (one poly assembly, extended by later cables, the FM-1's group limit), the offer when a patch opens, and that a mono
// patch then plays a chord in the reference engine.
import { describe, expect, it } from 'vitest';
import { assemblyOf, makeAssembly } from './assembly';
import { makeVoices, voiceChain, voicesOffers, VOICES_NAME } from './auto-voices';
import { Engine } from './engine';
import { addDrawer, insertEffect, EFFECT_CATALOG } from './fx-drawer';
import { DEFS } from './modules';
import { addModule, connect, newPatch, type ModuleInst, type Patch } from './patch';
import { MAX_POLY, polyGroups, setPoly } from './poly';
import { PRESETS } from './presets';

const wire = (p: Patch, a: ModuleInst, ap: string, b: ModuleInst, bp: string): void => {
  if (!connect(p, DEFS, { module: a.id, port: ap }, { module: b.id, port: bp })) throw new Error(`${a.type}.${ap} > ${b.type}.${bp}`);
};

/** the browser check's mono patch: VCO > VCF > VCA > Reverb > Output, an ADSR on the VCA, a free LFO on the cutoff, Main
 *  playing it; and a Voicing with nothing cabled from it yet */
function mono() {
  const p = newPatch(DEFS);
  const main = p.modules.find((m) => m.type === 'fm1')!;
  const out = p.modules.find((m) => m.type === 'output')!;
  const add = (t: string, x: number, y: number): ModuleInst => addModule(p, DEFS[t], x, y);
  const vco = add('osc', 300, 200), vcf = add('filter', 600, 200), vca = add('vca', 900, 200), env = add('adsr', 600, 500);
  const verb = add('reverb', 1200, 200), lfo = add('lfo', 300, 500), voicing = add('alloc', 0, 400);
  wire(p, main, 'pitch', vco, 'pitch');
  wire(p, main, 'gate', env, 'gate');
  wire(p, vco, 'out', vcf, 'in');
  wire(p, vcf, 'lp24', vca, 'in');
  wire(p, env, 'env', vca, 'cv');
  wire(p, vca, 'out', verb, 'in');
  wire(p, verb, 'out', out, 'l');
  wire(p, lfo, 'out', vcf, 'cv');
  return { p, main, out, vco, vcf, vca, env, verb, lfo, voicing };
}
const ids = (...ms: ModuleInst[]): number[] => ms.map((m) => m.id).sort((a, b) => a - b);

describe('the voice chain', () => {
  it('follows the cables down from the Voicing and stops before the Reverb and the Output; a free LFO stays shared', () => {
    const { p, vco, vcf, vca, env, voicing } = mono();
    wire(p, voicing, 'pitch', vco, 'pitch');
    wire(p, voicing, 'gate', env, 'gate');
    expect(voiceChain(p, voicing)).toEqual({ modules: ids(vco, vcf, vca, env), left: [] });
    // from one cable's end only: the ADSR is not downstream of the oscillator
    expect(voiceChain(p, voicing, [vco.id]).modules).toEqual(ids(vco, vcf, vca));
  });

  it('stops before a drawer effect, a Library mix effect and a module in an assembly; goes through a voice shaper', () => {
    const { p, vco, vcf, vca, voicing } = mono();
    wire(p, voicing, 'pitch', vco, 'pitch');
    const phaser = addModule(p, DEFS.phaser, 0, 0);
    wire(p, vcf, 'lp24', phaser, 'in');
    const drive = addModule(p, DEFS.shape, 0, 0);   // a Waveshaper shapes one voice: per voice like the filter
    wire(p, vco, 'out', drive, 'in');
    const d = addDrawer(p, 'output');
    insertEffect(p, d, EFFECT_CATALOG.find((e) => 'type' in e.source && e.source.type === 'delay')!.source);
    const inDrawer = p.modules.filter((m) => assemblyOf(p, m.id));
    const echo = inDrawer.find((m) => m.type === 'delay')!;
    wire(p, vca, 'out', echo, 'in');
    const chain = voiceChain(p, voicing).modules;
    expect(chain).toEqual(ids(vco, vcf, vca, drive));
    expect(chain.some((id) => inDrawer.some((m) => m.id === id))).toBe(false);
    // the filter in an assembly: the chain stops before it
    makeAssembly(p, [vcf.id], 'tone');
    expect(voiceChain(p, voicing).modules).toEqual(ids(vco, drive));
  });

  it('leaves out, with the reason, a module two Voicings reach', () => {
    const { p, vco, vcf, vca, voicing } = mono();
    const other = addModule(p, DEFS.alloc, 0, 700);
    other.name = 'Pad keys';
    const vco2 = addModule(p, DEFS.osc, 0, 900);
    wire(p, voicing, 'pitch', vco, 'pitch');
    wire(p, other, 'pitch', vco2, 'pitch');
    wire(p, vco2, 'out', vcf, 'in');
    const chain = voiceChain(p, voicing);
    expect(chain.modules).toEqual(ids(vco));
    expect(chain.left.map((l) => l.module).sort((a, b) => a - b)).toEqual(ids(vcf, vca));
    expect(chain.left[0].why).toMatch(/^"Pad keys" plays it too/);
  });
});

describe('making the voices', () => {
  it('groups the chain into one open poly assembly the Voicing drives, where the modules are, Main\'s cables moved to it', () => {
    const { p, main, vco, vcf, vca, env, verb, lfo, voicing } = mono();
    const at = new Map(p.modules.map((m) => [m.id, [m.x, m.y]]));
    wire(p, voicing, 'pitch', vco, 'pitch');
    const r = makeVoices(p, DEFS, voicing, [vco.id])!;
    if (r.kind !== 'made') throw new Error(r.kind);
    expect(r.asm).toMatchObject({ name: VOICES_NAME, label: VOICES_NAME, open: true });
    expect(r.asm.modules.sort((a, b) => a - b)).toEqual(ids(vco, vcf, vca));
    expect(polyGroups(p)).toHaveLength(1);
    expect(polyGroups(p)[0].alloc.id).toBe(voicing.id);
    expect(p.modules.filter((m) => m.type === 'alloc')).toHaveLength(1);   // setPoly added no second Voicing
    for (const m of p.modules) if (m.id !== voicing.id) expect([m.x, m.y]).toEqual(at.get(m.id));
    // Main's pitch into the oscillator is the Voicing's now (one cable, not two summed); Main's keys play the Voicing
    expect(p.cables.filter((c) => c.to.module === vco.id && c.to.port === 'pitch').map((c) => c.from)).toEqual([{ module: voicing.id, port: 'pitch' }]);
    expect(p.cables.some((c) => c.from.module === main.id && c.from.port === 'keys' && c.to.module === voicing.id)).toBe(true);
    expect([env, verb, lfo].map((m) => assemblyOf(p, m.id))).toEqual([undefined, undefined, undefined]);
  });

  it('a later cable from the same Voicing extends the group', () => {
    const { p, main, vco, vcf, vca, env, voicing } = mono();
    wire(p, voicing, 'pitch', vco, 'pitch');
    const first = makeVoices(p, DEFS, voicing, [vco.id])!;
    wire(p, voicing, 'gate', env, 'gate');
    const next = makeVoices(p, DEFS, voicing, [env.id])!;
    expect(next.kind).toBe('joined');
    if (next.kind === 'limit' || first.kind === 'limit') throw new Error('limit');
    expect(next.asm.id).toBe(first.asm.id);
    expect(next.asm.modules.sort((a, b) => a - b)).toEqual(ids(vco, vcf, vca, env));
    expect(p.cables.some((c) => c.from.module === main.id && c.from.port === 'gate')).toBe(false);
  });

  it('past the FM-1\'s poly groups it groups nothing', () => {
    const { p, vco, voicing } = mono();
    for (let i = 0; i < MAX_POLY; i++) {
      const osc = addModule(p, DEFS.osc, 2000, i * 300);
      setPoly(p, DEFS, makeAssembly(p, [osc.id], `voice ${i}`), true);
    }
    expect(polyGroups(p)).toHaveLength(MAX_POLY);
    wire(p, voicing, 'pitch', vco, 'pitch');
    const before = JSON.stringify(p);
    expect(makeVoices(p, DEFS, voicing, [vco.id])).toEqual({ kind: 'limit', modules: voiceChain(p, voicing, [vco.id]).modules });
    expect(JSON.stringify(p)).toBe(before);
  });
});

describe('the offer when a patch opens', () => {
  it('names the chains of a Voicing that feeds plain modules and changes nothing', () => {
    const { p, vco, vcf, vca, env, voicing } = mono();
    wire(p, voicing, 'pitch', vco, 'pitch');
    wire(p, voicing, 'gate', env, 'gate');
    const before = JSON.stringify(p);
    expect(voicesOffers(p).map((o) => [o.voicing.id, o.modules])).toEqual([[voicing.id, ids(vco, vcf, vca, env)]]);
    expect(JSON.stringify(p)).toBe(before);
  });

  it('no factory patch or example gets one (Init\'s Voicing has one voice: nothing to make per voice)', () => {
    const offered = Object.entries(PRESETS).filter(([, make]) => voicesOffers(make()).length).map(([name]) => name);
    expect(offered).toEqual([]);
    const init = PRESETS.Init();
    const voicing = init.modules.find((m) => m.type === 'alloc')!;
    expect(voiceChain(init, voicing).modules.length).toBeGreaterThan(0);
    expect(makeVoices(init, DEFS, voicing)).toBeNull();
    voicing.params.voices = 4;
    expect(voicesOffers(init)).toHaveLength(1);
  });
});

/** the level of `hz` in `x` (Goertzel), relative to the signal's own level */
function level(x: Float32Array, hz: number, rate: number): number {
  const k = 2 * Math.cos((2 * Math.PI * hz) / rate);
  let s1 = 0, s2 = 0, e = 0;
  for (const v of x) {
    const s = v + k * s1 - s2;
    s2 = s1;
    s1 = s;
    e += v * v;
  }
  return Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - k * s1 * s2)) / Math.sqrt(e * x.length || 1);
}

describe('a mono patch made polyphonic plays a chord', () => {
  it('two oscillators, a Voicing at 4 voices: 4 keys give 4 pitches', () => {
    const p = newPatch(DEFS);
    const main = p.modules.find((m) => m.type === 'fm1')!;
    const out = p.modules.find((m) => m.type === 'output')!;
    const o1 = addModule(p, DEFS.osc, 300, 100), o2 = addModule(p, DEFS.osc, 300, 400);
    const mix = addModule(p, DEFS.mixer, 600, 200), vca = addModule(p, DEFS.vca, 900, 200), env = addModule(p, DEFS.adsr, 600, 500);
    o2.params.fine = 3;   // (a slight detune, as a two-oscillator patch has)
    Object.assign(env.params, { a: 0.001, s: 1 });
    for (const o of [o1, o2]) wire(p, main, 'pitch', o, 'pitch');
    wire(p, o1, 'out', mix, 'in1');
    wire(p, o2, 'out', mix, 'in2');
    wire(p, mix, 'out', vca, 'in');
    wire(p, main, 'gate', env, 'gate');
    wire(p, env, 'env', vca, 'cv');
    wire(p, vca, 'out', out, 'l');
    const notes = [48, 55, 60, 64];
    const play = (): Float32Array => {
      const e = new Engine(44100);
      e.load(p);
      for (const n of notes) e.noteOn(n);
      const l = new Float32Array(128), r = new Float32Array(128);
      for (let i = 0; i < 40; i++) e.render(l, r);   // (past the attack)
      const all = new Float32Array(128 * 64);
      for (let i = 0; i < 64; i++) (e.render(l, r), all.set(l, i * 128));
      return all;
    };
    const hz = (n: number): number => 440 * 2 ** ((n - 69) / 12);
    const heard = (x: Float32Array): number[] => notes.filter((n) => level(x, hz(n), 44100) > 0.05);
    expect(heard(play())).toEqual([64]);   // mono: the last key
    const voicing = addModule(p, DEFS.alloc, 0, 300);
    voicing.params.voices = 4;
    for (const [port, to] of [['pitch', o1], ['pitch', o2], ['gate', env]] as const) {
      wire(p, voicing, port, to, port);
      makeVoices(p, DEFS, voicing, [to.id]);
    }
    expect(polyGroups(p)).toHaveLength(1);
    expect(polyGroups(p)[0].modules).toEqual(new Set(ids(o1, o2, mix, vca, env)));
    expect(heard(play())).toEqual(notes);
  });
});
