// SPDX-License-Identifier: GPL-3.0-only
// Meridian 8 on the FM-1, the whole Landscape NOON (D-1054, scripts/gen-assemblies.ts): the card is the NOON's controls
// with the CV mutes, plus each channel's decay and release and both saturators' drive (#861); the jacks are the NOON's
// patch points, each doing what its manual says, and with nothing cabled in the patch plays what it played without them,
// sample for sample; it fits the FM-1, it plays what Meridian 8 XL plays at Init (the touch plates' wobble too: its Random
// sits where the XL's does), a user preset of the 1.15 card moves onto the same channels and a sound of the 1.31 patch
// goes in on the slot (D-1227).
import { describe, expect, it } from 'vitest';
import { Engine } from './engine';
import { addModule, connect, type Patch } from './patch';
import { DEFS } from './modules';
import { targetsOf } from './assembly';
import { upgradeToSlot } from './preset-fit';
import { deviceBudget } from './patchbin';
import { CPU_VOICE_TOP } from './cpu';
import { deviceView } from './poly';
import { factoryPresets } from './factory-presets';
import { PRESET_MIGRATIONS, migrateValues } from './preset-migrate';
import { structureOf } from './structure';
import { readLineage } from '../scripts/lineage-lib';
import { FM1_PRESETS } from './presets';
import { relocatedPatches } from './community-factory';
import { presetPattern } from './preset-patterns';

const SR = 44118;
const CHANNELS = ['1 dot', '2 dual', '3 sys', '4 plast', '5 cympath', '6 cyrinx', '7 larynx', '8 bacid'];
const fm1 = (): Patch => FM1_PRESETS['Meridian 8']();
const engine = (p: Patch) => p.assemblies!.find((a) => a.name === 'Meridian 8')!;

/** the 1.31 patch, before the jacks (D-1054 amended 2026-11-29): without the modules after the Arpeggiator, their cables,
 *  their rows (the CV mutes) and the jacks it did not have */
function released(p: Patch): Patch {
  const q = structuredClone(p);
  const arp = q.modules.findIndex((m) => m.type === 'arp');
  const gone = new Set(q.modules.slice(arp + 1).map((m) => m.id));
  q.modules = q.modules.filter((m) => !gone.has(m.id));
  q.cables = q.cables.filter((c) => !gone.has(c.from.module) && !gone.has(c.to.module));
  for (const a of q.assemblies!) {
    a.modules = a.modules.filter((id) => !gone.has(id));
    a.params = a.params.filter((r) => !gone.has(r.module));
    a.inputs = a.inputs.filter((r) => !/^(gate \d|odd cv|even cv|audio)$/.test(r.label));
    a.outputs = a.outputs.filter((r) => !/^\d$/.test(r.label));
  }
  return q;
}

/** Meridian 8 with the right side to the Output's right (the factory patch centres both), its pattern stopped, with
 *  `plug` cabled in and rows set: a second of each side's energy */
function sides(plug: (p: Patch) => void): [number, number] {
  const p = fm1();
  const out = p.modules.find((m) => m.type === 'output')!;
  const r = engine(p).outputs.find((x) => x.label === 'r')!;
  for (const c of p.cables) if (c.to.module === out.id && c.from.module === r.module) c.to.port = 'r';
  plug(p);
  const e = new Engine(SR);
  e.load(p);
  const l = new Float32Array(SR), rr = new Float32Array(SR);
  e.render(l, rr);
  return [l.reduce((s, x) => s + x * x, 0), rr.reduce((s, x) => s + x * x, 0)];
}
/** a held voltage `v` (a Macro) into the jack `label` */
const hold = (label: string, v = 1) => (p: Patch): void => {
  const m = addModule(p, DEFS.macro, 0, 0);
  m.params.value = v;
  for (const t of targetsOf(engine(p).inputs.find((r) => r.label === label)!)) connect(p, DEFS, { module: m.id, port: 'out' }, t);
};
/** card row `label` (the `n`th of that label) at `v` */
const row = (label: string, v: number, n = 0) => (p: Patch): void => {
  const r = engine(p).params.filter((x) => x.label === label)[n];
  p.modules.find((m) => m.id === r.module)!.params[r.param] = v;
};
const all = (...fs: ((p: Patch) => void)[]) => (p: Patch): void => fs.forEach((f) => f(p));

/** the pattern for 4 s, then 2 s with aftertouch (the touch plates), then each row hit alone: left and right */
function render(p: Patch): Float32Array[] {
  const e = new Engine(SR);
  e.load(p);
  const parts: Float32Array[][] = [];
  const run = (s: number): void => {
    const l = new Float32Array(Math.round(SR * s)), r = new Float32Array(l.length);
    e.render(l, r);
    parts.push([l, r]);
  };
  e.transport(true);
  run(4);
  e.aftertouch(0.7);
  run(2);
  e.aftertouch(0);
  e.transport(false);
  run(0.5);
  for (const k of [53, 55, 57, 59, 60, 62, 64, 65]) {
    e.noteOn(k, 100);
    run(0.05);
    e.noteOff(k);
    run(0.3);
  }
  return [0, 1].map((ch) => {
    const out = new Float32Array(parts.reduce((n, x) => n + x[ch].length, 0));
    let o = 0;
    for (const x of parts) (out.set(x[ch], o), (o += x[ch].length));
    return out;
  });
}

describe('Meridian 8, the whole NOON (D-1054)', () => {
  it('fits the FM-1 with the NOON\'s 58 controls, 16 decay and release rows, a drive and the NOON\'s jacks', () => {
    const b = deviceBudget(fm1());
    expect(b.fits).toBe(true);
    expect(b.cpu.use).toBeLessThanOrEqual(CPU_VOICE_TOP);
    const rows = engine(fm1()).params;
    const heads = new Map<string, string[]>();
    let head = '';
    for (const r of rows) {
      if (r.head) head = r.head;
      heads.set(head, [...(heads.get(head) ?? []), r.label!]);
    }
    expect([...heads.keys()]).toEqual([...CHANNELS, 'link', 'out']);
    for (const c of CHANNELS) expect(heads.get(c), c).toEqual(['main', 'secondary', 'decay', 'release', 'volume', 'mod', 'mute', 'cv mute']);
    expect(rows.filter((r) => r.label === 'cv mute').map((r) => r.names)).toEqual(CHANNELS.map(() => ['mute', 'on']));
    const e = engine(fm1());
    expect(e.inputs.map((r) => r.label)).toEqual(['keys', ...CHANNELS.map((_, i) => `gate ${i + 1}`), 'odd cv', 'even cv', 'touch', 'audio']);
    expect(e.outputs.map((r) => r.label)).toEqual(['l', 'r', ...CHANNELS.map((_, i) => `${i + 1}`)]);
    // (each channel's output is its own VCA, the one its volume row turns)
    const volumes = rows.filter((r) => r.label === 'volume').map((r) => r.module);
    expect(e.outputs.slice(2).map((r) => r.module)).toEqual(volumes);
    expect(heads.get('link')).toEqual(['1-2', '2-3', '3-4', '4-5', '5-6', '6-7', '7-8', '8>1', '1>8']);
    expect(heads.get('out')).toEqual(['drive', 'main volume', 'out']);
    // (the drive moves both saturators, as the main volume does)
    const drive = rows.find((r) => r.label === 'drive')!;
    expect(drive.also).toHaveLength(1);
    expect(drive.also![0].param).toBe('drive');
  });

  it('its PATTERN track carries its Init preset pattern\'s origin (D-1009), so the demo patterns can replace it', () => {
    const p = fm1();
    const track = p.modules.find((m) => m.type === 'steps' && m.name === 'PATTERN')!;
    expect(track.factoryPatterns?.ids[0]).toBe(presetPattern(structureOf(p, engine(p)), 'Init')!.id);
  });

  it('keeps the skin\'s Random at the XL\'s place, which seeds it, and plays what Meridian 8 XL plays', () => {
    const p = fm1();
    const xl = relocatedPatches['Meridian 8 XL']();
    const at = (q: Patch): number => deviceView(q, false).patch.modules.findIndex((m) => m.type === 'random');
    expect(at(p)).toBe(at(xl));
    // the XL centred as the factory patch is (both sides into the Output's l), at its Output and main volume
    const out = xl.modules.find((m) => m.type === 'output')!;
    for (const c of xl.cables) if (c.to.module === out.id && c.to.port === 'r') c.to.port = 'l';
    out.params.level = p.modules.find((m) => m.type === 'output')!.params.level;
    const row = (q: Patch) => engine(q).params.find((r) => r.label === 'main volume')!;
    const value = (q: Patch, r: { module: number; param: string }) => q.modules.find((m) => m.id === r.module)!.params;
    value(xl, row(xl))[row(xl).param] = value(p, row(p))[row(p).param];
    const [a, b] = [render(xl), render(p)];
    let d = 0, s = 0;
    for (let ch = 0; ch < 2; ch++) for (let i = 0; i < a[ch].length; i++) (d += (a[ch][i] - b[ch][i]) ** 2), (s += a[ch][i] ** 2);
    expect(s).toBeGreaterThan(1);
    expect(10 * Math.log10(d / s)).toBeLessThan(-90);   // (the summing order: about -101 dB)
  });

  it('moves a preset of the 1.15 card onto the same channels: CYMPATH\'s pitch onto its slider, a link above 0 on', () => {
    const p = fm1();
    const init = factoryPresets().find((x) => x.structure === structureOf(p, engine(p)) && x.name === 'Init')!;
    const migration = PRESET_MIGRATIONS.dfc4cd9c;
    expect(migration.to).toBe(init.structure);
    const lineage = readLineage().engines['Meridian 8'];
    const before = lineage.find((x) => x.structure === 'dfc4cd9c')!;
    const now = lineage.find((x) => x.structure === init.structure)!;
    const old = before.rows.map((_, i) => (i + 1) / 100);
    const set = (id: string, v: number): void => void (old[before.rows.findIndex((r) => r[0] === id)] = v);
    set('osc#27.coarse', 30);   // CYMPATH's pitch, 30 semitones
    set('scale#43.gain', 2);    // 3-4
    set('scale#41.gain', -1.5); // 1-2 below 0 (it ducked): off
    const values = migrateValues(migration, old, init.values);
    const want = (id: string): number => values[now.rows.findIndex((r) => r[0] === id)];
    const was = (id: string): number => old[before.rows.findIndex((r) => r[0] === id)];
    expect(want('osc#23.coarse')).toBe(was('osc#10.coarse'));       // dot / main
    expect(want('filter#24.cutoff')).toBe(was('ladder#11.cutoff')); // dot / secondary
    expect(want('vca#93.gain')).toBe(was('vca#38.gain'));           // bacid / volume
    expect(want('macro#64.value')).toBeCloseTo(0.8, 3);             // cympath / main: (30 + 10) / 50
    expect(want('select#108.pos')).toBe(2);                        // 3-4 on
    expect(want('select#5.pos')).toBe(1);                          // 1-2 off
    expect(want('shape#8.level+shape#9.level')).toBe(was('macro#6.value'));   // main volume
  });

  it('with nothing cabled into its jacks, it plays the 1.31 patch sample for sample', () => {
    const p = fm1();
    expect(structureOf(released(p), engine(released(p)))).toBe('9b2ac7ea');   // (the 1.31 structure)
    const [a, b] = [render(released(p)), render(p)];
    expect(a[0].some((x) => x !== 0)).toBe(true);
    expect([b[0], b[1]]).toEqual([a[0], a[1]]);
  });

  // (the manual, landscape.fm/s/Noon-Manual-baw6.pdf: "INPUTS", "CV MUTE BUTTONS", "MUTE BUTTONS", "AUDIO INPUT", "DRONE")
  it('a voltage into a gate jack powers its channel directly, after its mute button (a drone); gate 3 also strikes SYS', () => {
    expect(sides(() => {})).toEqual([0, 0]);
    const [l] = sides(hold('gate 1'));
    expect(l).toBeGreaterThan(1);
    expect(sides(all(hold('gate 1'), row('mute', 1, 0)))[0]).toBeLessThan(l * 1e-6);
    // (a resonator rings only when struck: the jack's edge strikes it)
    const [sys] = sides(hold('gate 3'));
    const [unstruck] = sides(all(hold('gate 3'), (p) => {
      const strike = engine(p).inputs.find((x) => x.label === 'gate 3')!.also!.find((t) => t.port === 'trig')!;
      const macro = p.modules[p.modules.length - 1].id;
      p.cables = p.cables.filter((c) => !(c.from.module === macro && c.to.module === strike.module));
    }));
    expect(sys).toBeGreaterThan(0.01);
    expect(unstruck).toBeLessThan(sys * 1e-3);
  });

  it('the odd CV powers the odd channels and the even CV the even ones, each through its CV mute button, with 5 % of the other', () => {
    const [l, r] = sides(hold('odd cv'));
    expect(l).toBeGreaterThan(20 * r);
    const [l2, r2] = sides(hold('even cv'));
    expect(r2).toBeGreaterThan(20 * l2);
    // (the odd channels' CV mute buttons up: only the even channels' 5 % is left)
    expect(sides(all(hold('odd cv'), ...[0, 2, 4, 6].map((n) => row('cv mute', 1, n))))[0]).toBeLessThan(l * 0.05);
    // (CV goes around the mute buttons, as the manual has it: "not from the other 8 channel inputs")
    expect(sides(all(hold('odd cv'), ...[0, 2, 4, 6].map((n) => row('mute', 1, n))))[0]).toBeGreaterThan(l * 0.5);
  });

  it('the audio jack feeds DUAL when the DOT/DUAL link button is on and DUAL is powered', () => {
    const tone = (p: Patch): void => {
      const o = addModule(p, DEFS.osc, 0, 0);
      for (const t of targetsOf(engine(p).inputs.find((r) => r.label === 'audio')!)) connect(p, DEFS, { module: o.id, port: 'out' }, t);
    };
    const [, dual] = sides(hold('gate 2', 0.3));
    const [, fed] = sides(all(hold('gate 2', 0.3), tone, row('1-2', 2)));
    expect(sides(all(hold('gate 2', 0.3), tone))[1]).toBe(dual);   // (the button off: a mute for the audio)
    expect(Math.abs(fed - dual)).toBeGreaterThan(dual * 0.1);
    expect(sides(all(tone, row('1-2', 2)))).toEqual([0, 0]);       // (DUAL unpowered: nothing passes)
  });

  it('a sound of the 1.31 patch goes in on the slot: it keeps its values and takes the CV mute rows (D-1227)', () => {
    const slot = fm1(), sound = released(fm1());
    expect(PRESET_MIGRATIONS[structureOf(sound, engine(sound))].to).toBe(structureOf(slot, engine(slot)));
    const main = engine(sound).params.find((r) => r.label === 'main')!;
    sound.modules.find((m) => m.id === main.module)!.params[main.param] = -5;
    const up = upgradeToSlot(sound, slot)!;
    expect(up.takes).toEqual(['Meridian 8\'s new cv mute rows']);
    expect(up.patch.modules.find((m) => m.id === main.module)!.params[main.param]).toBe(-5);
  });
});
