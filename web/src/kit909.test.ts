// SPDX-License-Identifier: GPL-3.0-only
// The 909 Kit (factory/bank.json: the whole TR-909 since D-1055) against the archived 909 Kit XL (scripts/xl/909-kit.ts):
// the FM-1 version plays what the XL plays, with every voice, TOTAL ACCENT, SHUFFLE and SCALE, on one DRUMS track; its
// FLAM is the DRUMS track's flam (format 73), where the XL has FLAM rows.
import { describe, expect, it } from 'vitest';
import { Engine } from './engine';
import { readFileSync } from 'node:fs';
import { deviceBudget, encodePatch } from './patchbin';
import { cpuEstimate, CPU_VOICE_TOP } from './cpu';
import { factoryPresets } from './factory-presets';
import { PRESET_MIGRATIONS, migrateValues } from './preset-migrate';
import { rowOrder, structureOf } from './structure';
import { readLineage } from '../scripts/lineage-lib';
import { presetsHPatches } from '../scripts/factory-lz';
import { FM1_PRESETS } from './presets';
import { relocatedPatches } from './community-factory';
import { assembliesOf, fixAssemblies, rowTargets, type AssemblyInst } from './assembly';
import { applyPreset, currentValues } from './device-presets';
import { DEFS } from './modules';
import { devicesOf } from './pages';
import { parseBinary } from './bin-parse';
import { plainPatch } from './patch-reader';
import { validatePatch, type Patch } from './patch';
import { FLAM_MS } from './track';

/** the patch as the editor opens it */
const fixed = (p: Patch): Patch => {
  const q = validatePatch(structuredClone(p), DEFS);
  fixAssemblies(q, DEFS);
  return q;
};

const SR = 48000;
/** the Drum maps' keys: KICK .. HI TOM (F3..F4), MID TOM CRASH RIDE ACCENT (G4 A4 B4 C5) */
const BD = 53, SD = 55, CP = 57, CH = 59, OH = 60, LT = 62, RS = 64, HT = 65, MT = 67, CR = 69, RD = 71, AC = 72;
const VOICES = [BD, SD, CP, CH, OH, LT, RS, HT, MT, CR, RD];

const setRow = (p: Patch, head: string, label: string, v: number): void => {
  const card = assembliesOf(p).find((a) => a.name === '909 kit' || a.label === head)!;
  const i = card.params.findIndex((r) => r.head === head);
  const r = card.params.slice(Math.max(0, i)).find((x) => x.label === label)!;
  p.modules.find((m) => m.id === r.module)!.params[r.param] = v;
};

/** render `secs` after these key events ([seconds, note, velocity 0..1]), the left channel */
function play(p: Patch, events: [number, number, number][], secs: number): Float32Array {
  const e = new Engine(SR);
  e.load(p);
  const out = new Float32Array(Math.round(SR * secs));
  const BLOCK = 128;
  const r = new Float32Array(BLOCK);
  for (let at = 0; at < out.length; at += BLOCK) {
    for (const [t, n, v] of events) {
      const s = Math.round(t * SR);
      if (s >= at && s < at + BLOCK) e.noteOn(n, v);
      if (s + 480 >= at && s + 480 < at + BLOCK) e.noteOff(n);
    }
    const l = new Float32Array(Math.min(BLOCK, out.length - at));
    e.render(l, r.subarray(0, l.length));
    out.set(l, at);
  }
  return out;
}
const rms = (x: Float32Array, from: number, to: number): number => {
  let s = 0;
  const a = Math.round(from * SR), b = Math.round(to * SR);
  for (let i = a; i < b; i++) s += x[i] * x[i];
  return Math.sqrt(s / (b - a));
};
const peak = (x: Float32Array): number => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const differ = (a: Float32Array, b: Float32Array): number => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2;
  return Math.sqrt(s / a.length) / Math.max(rms(a, 0, a.length / SR), 1e-9);
};

describe('909 Kit (the FM-1 version: the whole TR-909, D-1055)', () => {
  const kit = (): Patch => FM1_PRESETS['909 Kit']();
  const xl = (): Patch => relocatedPatches['909 Kit XL']();

  it('fits the FM-1 within every limit and the CPU top', () => {
    const p = kit();
    expect(deviceBudget(p).fits).toBe(true);
    expect(cpuEstimate(p).use).toBeLessThanOrEqual(CPU_VOICE_TOP);
  });

  it('ships in presets.h as the patch encodes', () => {
    const bin = encodePatch(kit());
    const h = readFileSync(new URL('../../firmware/src/presets.h', import.meta.url), 'utf8');
    const shipped = presetsHPatches(h).map((x) => x.bytes);
    expect(shipped.some((b) => b.length === bin.length && b.every((x, i) => x === bin[i]))).toBe(true);
  });

  it('has one DRUMS track into its three Drum maps, FLAM on its flam, SHUFFLE and SCALE on its swing and rate, and no Arpeggiator', () => {
    const p = kit();
    const tracks = p.modules.filter((m) => m.type === 'steps');
    expect(tracks.map((m) => m.name)).toEqual(['DRUMS']);
    const maps = p.modules.filter((m) => m.type === 'drummap');
    expect(maps.map((m) => m.names?.[0])).toEqual(['KICK', 'MID TOM', 'KICK 2']);
    for (const m of maps) expect(p.cables.some((c) => c.from.module === tracks[0].id && c.from.port === 'keys' && c.to.module === m.id)).toBe(true);
    const card = assembliesOf(p).find((a) => a.name === '909 kit')!;
    const flam = card.params.find((r) => r.label === 'flam')!;
    // (no position names: a card row names only a Selector's positions, #358, and the editor's card check drops any
    // other; the row shows the eight intervals, 10 ms to 38 ms)
    expect([flam.module, flam.param, flam.names]).toEqual([tracks[0].id, 'flam', undefined]);
    expect(DEFS.steps.params.find((d) => d.name === 'flam')!.choices).toHaveLength(8);
    for (const [label, pin, param] of [['shuffle', 'p1', 'swing'], ['scale', 'p2', 'rate']] as const) {
      const row = card.params.find((r) => r.label === label)!;
      expect(row.names?.length, label).toBeGreaterThan(1);
      expect(p.cables.some((c) => c.from.module === row.module && c.to.module === tracks[0].id && c.to.port === pin), label).toBe(true);
      expect(tracks[0].map![pin]).toEqual([param]);
    }
    expect(p.modules.some((m) => m.type === 'arp')).toBe(false);
  });

  it('plays all eleven voices', () => {
    for (const key of VOICES) expect(peak(play(kit(), [[0, key, 0.79]], 0.4)), `key ${key}`).toBeGreaterThan(0.01);
  });

  it('sounds on every key the 909 Kit of 1.32.0 answered: 1.32\'s FLAM keys play their drum (D-1055)', () => {
    // the 909 Kit as 1.29.0 to 1.32.0 shipped it (src/test-fixtures, sha-256 f3c258fb…), its FLAM rows on 54 56 63 66 68
    const bin = new Uint8Array(readFileSync(new URL('./test-fixtures/909-kit-1.32.0.bin', import.meta.url)));
    const was = validatePatch(plainPatch(parseBinary(bin)!, '909 Kit').patch, DEFS);
    const answered = Array.from({ length: 128 }, (_, k) => k).filter((k) => peak(play(was, [[0, k, 0.79]], 0.3)) > 0.01);
    expect(answered).toEqual([...VOICES, BD + 1, SD + 1, LT + 1, HT + 1, MT + 1].sort((a, b) => a - b));
    for (const key of answered) expect(peak(play(kit(), [[0, key, 0.79]], 0.3)), `key ${key}`).toBeGreaterThan(0.01);
    // a plain hit of its drum, at the key's own velocity whatever the drum's own key played last (VELOCITY up): as the
    // drum's own key after the same loud hit
    for (const [key, drum] of [[BD + 1, BD], [SD + 1, SD], [LT + 1, LT], [HT + 1, HT], [MT + 1, MT]]) {
      const p = kit();
      setRow(p, 'velocity', 'velocity', 1);
      const own = play(p, [[0, drum, 1], [0.3, drum, 0.3]], 0.9), black = play(p, [[0, drum, 1], [0.3, key, 0.3]], 0.9);
      expect(differ(own, black), `key ${key}`).toBeLessThan(1e-6);
      expect(differ(own, play(p, [[0, drum, 1], [0.3, drum, 1]], 0.9)), `key ${key}`).toBeGreaterThan(0.01);
    }
  });

  it('plays what 909 Kit XL plays: every key plain and with ACCENT, and with TOTAL ACCENT', () => {
    const cases: [number, number, number][][] = VOICES.flatMap((k) => [[[0, k, 0.79]], [[0, k, 1]], [[0, k, 0.79], [0, AC, 0.79]]] as [number, number, number][][]);
    for (const ev of cases) expect(differ(play(xl(), ev, 0.5), play(kit(), ev, 0.5)), JSON.stringify(ev)).toBeLessThan(1e-6);
    const a = xl(), b = kit();
    for (const q of [a, b]) setRow(q, 'accent flam', 'total accent', 1);
    const ev: [number, number, number][] = [[0, SD, 0.79], [0, AC, 0.79]];
    expect(differ(play(a, ev, 0.5), play(b, ev, 0.5))).toBeLessThan(1e-6);
  });

  it('a flam on DRUMS plays its drum twice, FLAM apart (the XL\'s FLAM range, 10 to 38 ms), and FLAM on the card sets it', () => {
    /** DRUMS with one snare on its first step (a flam or not), running, the card's FLAM at `pos` (1..8) */
    const run = (flam: boolean, pos: number): Float32Array => {
      const p = kit();
      const row = assembliesOf(p).find((a) => a.name === '909 kit')!.params.find((r) => r.label === 'flam')!;
      p.modules.find((m) => m.id === row.module)!.params[row.param] = pos - 1;
      const drums = p.modules.find((m) => m.type === 'steps')!;
      expect(drums.params.flam).toBe(pos - 1);
      drums.notes = [{ at: 0, len: 1, note: SD, vel: 100, ...(flam ? { flam } : {}) }];
      drums.patterns = [];
      const e = new Engine(SR);
      e.load(p);
      e.transport(true);
      const out = new Float32Array(Math.round(SR * 0.12)), r = new Float32Array(128);
      for (let at = 0; at < out.length; at += 128) e.render(out.subarray(at, at + 128), r);
      return out;
    };
    for (const pos of [1, 4, 8]) {
      const one = run(false, pos), two = run(true, pos);
      const at = one.findIndex((v) => Math.abs(v) > 1e-4), second = two.findIndex((v, i) => Math.abs(v - one[i]) > 1e-4);
      expect(at, `FLAM ${pos}`).toBeGreaterThanOrEqual(0);
      // (the engines deliver a track's keys at the start of the next block: the second hit within a block of FLAM)
      expect(Math.abs(second - at - (FLAM_MS[pos - 1] * SR) / 1000), `FLAM ${pos}`).toBeLessThanOrEqual(128);
    }
  });

  it('the closed hat cuts the open one', () => {
    const open = play(kit(), [[0, OH, 0.79]], 0.8);
    const cut = play(kit(), [[0, OH, 0.79], [0.1, CH, 0.79]], 0.8);
    expect(rms(open, 0.25, 0.5)).toBeGreaterThan(1e-4);
    expect(rms(cut, 0.25, 0.5)).toBeLessThan(rms(open, 0.25, 0.5) / 20);
  });

  it('moves a preset of the lean card onto the TR-909 knobs it shared, its decay Macros and mix levels onto the voices; the rest at Init (D-1055)', () => {
    const p = kit();
    const a = assembliesOf(p).find((x) => x.name === '909 kit')!;
    const init = factoryPresets().find((x) => x.structure === structureOf(p, a) && x.name === 'Init')!;
    const migration = PRESET_MIGRATIONS['141e7773'];
    expect(migration.to).toBe(init.structure);
    const lineage = readLineage().engines['909 kit'];
    const before = lineage.find((x) => x.structure === '141e7773')!, now = lineage.at(-1)!;
    const old = before.rows.map((_, i) => (i + 1) / 100);
    const values = migrateValues(migration, old, init.values);
    const was = (target: string): number => old[before.rows.findIndex((r) => r[0] === target)];
    const at = (target: string): number => values[now.rows.findIndex((r) => r[0] === target)];
    const atInit = (target: string): number => init.values[now.rows.findIndex((r) => r[0] === target)];
    // (local ids from DRUMS on are one higher since DRUMS joined the card, #1202 K2, 22 lower since FLAM's modules went,
    // format 73, and from the card's first voice on six higher since the Drum map and Crossfaders of 1.32's FLAM keys came)
    for (const [to, from] of [['osc#35.coarse', 'osc#2.coarse'], ['mixer#43.l2', 'mixer#11.l2'], ['osc#49.coarse', 'osc#17.coarse'],
      ['mixer#52.l1', 'mixer#20.l1'], ['env#94.r3', 'env#34.r3']]) expect(at(to), to).toBe(was(from));
    // the kick's and the closed hat's decay: their r3 under the Macro (0.3 of the r3's logarithmic travel)
    expect(at('env#38.r3')).toBeCloseTo(was('env#5.r3') * 10000 ** (0.3 * was('macro#28.value')), 3);
    expect(at('env#89.r3')).toBeCloseTo(was('env#25.r3') * 10000 ** (0.3 * was('macro#30.value')), 3);
    // the kick's mix level as its LEVEL (through the lean card's drive: 0.64 of its decibels)
    expect(at('vca#44.gain')).toBeCloseTo(0.9 * (was('mixer#1.l1') / 0.24) ** 0.64, 2);
    for (const t of ['filter#46.cutoff', 'steps#8.len']) expect(at(t), t).toBe(atInit(t));
  });

  it('one hi-hat LEVEL sets the closed and the open hat, on the card, the FM-1 page and in a preset (#1124)', () => {
    const p = fixed(kit());
    const card = assembliesOf(p).find((a) => a.name === '909 kit')!;
    const hihat = assembliesOf(p).find((a) => a.label === 'hihat')!, open = assembliesOf(p).find((a) => a.label === 'open hat')!;
    const vcaOut = (a: AssemblyInst): number => a.outputs.find((r) => r.port === 'out' && p.modules.find((m) => m.id === r.module)?.type === 'vca')!.module;
    const both = [{ module: vcaOut(hihat), param: 'gain' }, { module: vcaOut(open), param: 'gain' }];
    for (const a of [hihat, card]) expect(rowTargets(a.params.find((r) => r.label === 'level' && (a === hihat || r.head === 'hihat'))!), a.label).toEqual(both);
    expect(open.params.map((r) => r.label)).toEqual(['oh decay']);
    const page = devicesOf(p, DEFS).find((d) => d.asm === card.id)!.pages.flatMap((pg) => pg.rows).find((r) => r.module === both[0].module)!;
    expect(page.also).toEqual([both[1]]);
    const rows = rowOrder(p, card), values = currentValues(p, card);
    values[rows.findIndex((r) => r.module === both[0].module && r.param === 'gain')] = 0.5;
    expect(applyPreset(p, card, { structure: structureOf(p, card), name: 'half', values })).toBe(true);
    for (const t of both) expect(p.modules.find((m) => m.id === t.module)!.params.gain).toBe(0.5);
    // the open hat at half its level: half as loud
    expect(rms(play(p, [[0, OH, 0.79]], 0.4), 0, 0.4) / rms(play(kit(), [[0, OH, 0.79]], 0.4), 0, 0.4)).toBeCloseTo(0.5, 3);
  });

  it('moves a preset of the card before the shared hi-hat LEVEL with every value, the closed hat\'s level on the shared row (#1124)', () => {
    const migration = PRESET_MIGRATIONS['c8210529'];
    const lineage = readLineage().engines['909 kit'];
    const before = lineage.find((x) => x.structure === 'c8210529')!, now = lineage.at(-1)!;
    expect(migration.to).toBe(now.structure);
    const old = before.rows.map((r, i) => (r[1] === 'flam' ? 5 : (i + 1) / 100));
    const values = migrateValues(migration, old, now.rows.map(() => 0));
    // (by card position: the local ids moved with VELOCITY's modules, D-1055, with DRUMS, #1202 K2, and with FLAM's modules,
    // format 73. The rows keep their order on the card but for SHUFFLE and SCALE, which moved to the pattern section with
    // LAST STEP, and FLAM, whose position 1..8 is the DRUMS track's flam 0..7; the grid, LAST STEP and VELOCITY, the rows
    // the old card had not, at Init)
    const moved = (label: string): boolean => label === 'shuffle' || label === 'scale';
    const inOrder = (rows: typeof now.rows): number[] => [...rows.keys()].filter((k) => !moved(rows[k][1]) && rows[k][1] !== 'flam' && !rows[k][0].startsWith('steps#')).sort((a, b) => rows[a][2] - rows[b][2]);
    const oldOrder = inOrder(before.rows), newOrder = inOrder(now.rows);
    for (const [k, [target, label]] of now.rows.entries()) {
      if (label === 'flam') {
        expect(values[k], target).toBe(4);
        continue;
      }
      const from = moved(label) ? before.rows.findIndex((r) => r[1] === label) : newOrder.indexOf(k) >= 0 ? oldOrder[newOrder.indexOf(k)] ?? -1 : -1;
      expect(values[k], target).toBe(from < 0 ? 0 : old[from]);
    }
  });

  it('moves a preset of the card with FLAM\'s modules onto the DRUMS track\'s flam, every other value at its row (format 73)', () => {
    const migration = PRESET_MIGRATIONS['2b510f49'];
    const lineage = readLineage().engines['909 kit'];
    const before = lineage.find((x) => x.structure === '2b510f49')!, now = lineage.at(-1)!;
    expect(migration.to).toBe(now.structure);
    for (const pos of [1, 8]) {
      const old = before.rows.map((r, i) => (r[1] === 'flam' ? pos : (i + 1) / 100));
      const values = migrateValues(migration, old, now.rows.map(() => 0));
      const inOrder = (rows: typeof now.rows): number[] => [...rows.keys()].filter((k) => rows[k][1] !== 'flam').sort((a, b) => rows[a][2] - rows[b][2]);
      const oldOrder = inOrder(before.rows), newOrder = inOrder(now.rows);
      for (const [k, [target, label]] of now.rows.entries())
        expect(values[k], target).toBe(label === 'flam' ? pos - 1 : old[oldOrder[newOrder.indexOf(k)]]);
    }
  });
});
