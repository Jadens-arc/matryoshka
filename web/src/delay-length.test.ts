// SPDX-License-Identifier: GPL-3.0-only
// The Delay's length row and the FM-1's effect memory (docs/ledger/engine.md D-375): each Delay's line holds its length (700 ms
// for a Delay from before the row), its time plays up to it in both engines, and the lines of every line-type module share
// the FM-1's two line areas. A patch whose lines do not fit is over the FM-1 budget: a sandbox patch.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFS, delayLine, delayReach, DELAY_LENGTH_DEFAULT, DELAY_LENGTH_MAX, DELAY_SYNC_TOP, DELAY_TIME_MAX, DEVICE_SR, rowRange } from './modules';
import { addModule, connect, emptyPatch, modulate, morphValue, topOf, validatePatch, type Patch } from './patch';
import { ARENA, NODE_BYTES, TABLE_BYTES_128, browserOnly, delayBytes, delayRoom, deviceBudget, encodePatch, formatOf, LINE_LOW, lineBudget, linePlace, LINES, linesAdvice } from './patchbin';
/** the line area the FM-1 had in its pool before the arena (#649): a 700 ms delay line, 8 string lines and a granular line */
const OLD_POOL = 167980;
import { Engine } from './engine';

const SR = 44100;
const timePd = DEFS.delay.params.find((q) => q.name === 'time')!;
const lengthPd = DEFS.delay.params.find((q) => q.name === 'length')!;
/** a numeric `#define NAME 123u` from a firmware source, so a reformatted line does not fail the test */
const cNum = (file: string, name: string): number => {
  const m = new RegExp(`#define ${name} (\\d+)u?\\b`).exec(readFileSync(new URL(`../../firmware/src/${file}`, import.meta.url), 'utf8'));
  if (!m) throw new Error(`no numeric #define ${name} in ${file}`);
  return Number(m[1]);
};
const lineBytes = (n: number): number => (n + 3) & ~3;

/** a constant 1 into a Delay (mix 1, no feedback) into the Output: silent until the echo arrives */
function delayPatch(params: Record<string, number>): Patch {
  const p = emptyPatch('Long');
  addModule(p, DEFS.fm1, 0, 0);
  const one = addModule(p, DEFS.const, 0, 0);
  one.params.value = 1;
  const dly = addModule(p, DEFS.delay, 0, 0);
  Object.assign(dly.params, { fb: 0, mix: 1, ...params });
  const out = addModule(p, DEFS.output, 0, 0);
  out.params.level = 0.7;
  connect(p, DEFS, { module: one.id, port: 'out' }, { module: dly.id, port: 'in' });
  connect(p, DEFS, { module: dly.id, port: 'out' }, { module: out.id, port: 'l' });
  connect(p, DEFS, { module: dly.id, port: 'r' }, { module: out.id, port: 'r' });
  return p;
}

/** the first sample the echo is heard on, left and right */
function echoAt(params: Record<string, number>, secs = 2.5): { l: number; r: number } {
  const e = new Engine(SR);
  e.load(delayPatch(params));
  const l = new Float32Array(Math.round(SR * secs));
  const r = new Float32Array(l.length);
  e.render(l, r);
  return { l: l.findIndex((v) => v > 0.3), r: r.findIndex((v) => v > 0.3) };
}

/** a length's line in samples at SR */
const line = (ms: number): number => Math.round((SR * delayLine(ms)) / DEVICE_SR);
/** the synced delay's beat with no clock: 120 bpm */
const BEAT = Math.round(SR / 2);

/** a patch with these line-type modules (each wired from Main's gate into the Output, so the FM-1 runs it) */
function linesPatch(mods: [string, Record<string, number>?][]): Patch {
  const p = emptyPatch('Lines');
  const kb = addModule(p, DEFS.fm1, 0, 0);
  const out = addModule(p, DEFS.output, 0, 0);
  for (const [type, params] of mods) {
    const m = addModule(p, DEFS[type], 0, 0);
    Object.assign(m.params, params ?? {});
    const into = DEFS[type].inputs.find((q) => q.kind === 'audio')!.name;
    connect(p, DEFS, { module: kb.id, port: 'gate' }, { module: m.id, port: into });
    connect(p, DEFS, { module: m.id, port: DEFS[type].outputs[0].name }, { module: out.id, port: 'l' });
  }
  return p;
}

describe('the Delay\'s length row', () => {
  it('is a row of format 50 set when the patch loads; an older Delay reads 700 ms, the line it had', () => {
    expect(lengthPd).toMatchObject({ min: 10, max: DELAY_LENGTH_MAX, default: DELAY_LENGTH_DEFAULT, since: 50, fixed: true, unit: 'ms' });
    expect(DELAY_LENGTH_DEFAULT).toBe(700);
    expect(DEFS.delay.params.indexOf(lengthPd)).toBe(7);   // (the rate row, #659, and Tape's rows, #660, after it)
    expect(delayLine(700)).toBe(30944);   // engine.c DELAY_LEN, every Delay's line before the row
    for (const ms of [10, 11, 120, 333, 700, 1001, 1900]) {
      expect(delayLine(ms) % 2).toBe(0);
      expect(delayLine(ms) - 1).toBeGreaterThanOrEqual(Math.round((ms / 1000) * DEVICE_SR));   // the whole length fits
    }
    // the firmware sizes a 700 ms line the same way
    expect(cNum('engine.c', 'DELAY_LEN')).toBe(delayLine(700));
    // a Delay of the default length stays in the older format; any other length, or a time past 700 ms, is format 50
    expect(formatOf(delayPatch({ time: 500 }))).toBeLessThan(50);
    expect(formatOf(delayPatch({ time: 500, length: 900 }))).toBe(50);
    expect(formatOf(delayPatch({ time: 900, length: 900 }))).toBe(50);
  });

  it('plays a time within 700 ms with the default length as before: free, synced (cut to the line) and ping-pong (half)', () => {
    expect(echoAt({ time: 500 }).l).toBe(Math.round(0.5 * SR));
    expect(echoAt({ time: 700 }).l).toBe(Math.round(0.7 * SR));
    expect(DELAY_SYNC_TOP).toBe(520);
    expect(echoAt({ time: 250, sync: 1 }).l).toBe(Math.round((3 * BEAT) / 4));
    expect(echoAt({ time: 1 + (6 / 10) * (DELAY_SYNC_TOP - 1), sync: 1 }).l).toBe(BEAT);
    expect(echoAt({ time: 1 + (7 / 10) * (DELAY_SYNC_TOP - 1), sync: 1 }).l).toBe(line(700) - 1);
    expect(echoAt({ time: DELAY_TIME_MAX, pingpong: 1 }).l).toBe(Math.floor(line(700) / 2) - 1);
  });

  it('plays up to its length: a longer line reaches further, a shorter one cuts the time', () => {
    expect(echoAt({ time: 1200, length: 1600 }).l).toBe(Math.round(1.2 * SR));
    expect(echoAt({ time: 1900, length: 1900 }, 2.5).l).toBe(Math.round(1.9 * SR));
    expect(echoAt({ time: 1200 }).l).toBe(line(700) - 1);                    // (700 ms: the time is cut to it)
    expect(echoAt({ time: 500, length: 120 }).l).toBe(line(120) - 1);
    expect(echoAt({ time: 1200, sync: 1, length: 300 }).l).toBe(line(300) - 1);
    expect(echoAt({ time: 800, pingpong: 1, length: 1600 }).l).toBe(Math.round(0.8 * SR));   // ping-pong: half the line each side
    // the time row spans what the line plays (the FM-1: pages_ui.c row_top); synced it keeps its note lengths
    expect(delayReach({ length: 1600 })).toBe(1600);
    expect(delayReach({ length: 1600, pingpong: 1 })).toBe(800);
    expect(topOf(rowRange('delay', { length: 1600 }, timePd))).toBe(1600);
    expect(rowRange('delay', { length: 300 }, timePd).max).toBe(300);
    expect(rowRange('delay', { length: 300, sync: 1 }, timePd)).toBe(timePd);
  });

  it('modulation and morph past 700 ms stay in the stretch; within the range they are as before', () => {
    expect(topOf(timePd)).toBe(DELAY_LENGTH_MAX * 4);   // (the longest length at the lowest rate, #659)
    expect(modulate(timePd, 300, 1)).toBe(DELAY_TIME_MAX);
    expect(modulate(timePd, 300, -1)).toBe(1);
    expect(modulate(timePd, 1200, 0)).toBe(1200);
    expect(modulate(timePd, 1600, 1)).toBe(1600 + DELAY_TIME_MAX - 1);   // (within the stretch: the longest time at the lowest rate, #659)
    expect(modulate(timePd, DELAY_LENGTH_MAX * 4 - 300, 1)).toBe(DELAY_LENGTH_MAX * 4);
    expect(morphValue(timePd, 300, 1200, 0.5)).toBe(750);
  });

  it('a time past 700 ms plays on the FM-1; only a morph B side past it is the browser\'s', () => {
    for (const time of [701, 1200, 1900]) {
      const p = delayPatch({ time, length: time });
      expect(browserOnly(p)).toEqual([]);
      expect(deviceBudget(p).fits).toBe(true);
      expect(() => encodePatch(p)).not.toThrow();
    }
    const q = delayPatch({ time: 400 });
    q.modules.find((m) => m.type === 'delay')!.paramsB = { time: 1100 };
    expect(browserOnly(q)).toEqual(['Delay over 700 ms on the morph B side: browser only']);
    expect(deviceBudget(q).fits).toBe(false);
  });

  it('a Delay saved before the row gets the length it played with', () => {
    const old = (params: Record<string, number>, paramsB?: Record<string, number>): number => {
      const p = delayPatch(params);
      const m = p.modules.find((x) => x.type === 'delay')!;
      delete m.params.length;
      if (paramsB) m.paramsB = paramsB;
      return validatePatch(JSON.parse(JSON.stringify(p)), DEFS).modules.find((x) => x.type === 'delay')!.params.length;
    };
    expect(old({ time: 500 })).toBe(700);
    expect(old({ time: 700, pingpong: 1 })).toBe(700);
    expect(old({ time: 1234 })).toBe(1240);
    expect(old({ time: 1000, pingpong: 1 })).toBe(1600);   // (the browser's 1.6 s line: 800 ms each side)
    expect(old({ time: 300 }, { time: 900 })).toBe(900);
  });
});

describe('the FM-1\'s memory (the lines: D-375; one arena, #649)', () => {
  it('has the firmware\'s two line areas and line sizes (engine.c)', () => {
    expect(LINES.string).toBe(lineBytes(2 * cNum('engine.c', 'STR_LEN')));
    expect(LINES.grain).toBeGreaterThanOrEqual(lineBytes(2 * cNum('engine.c', 'GRAIN_LEN')));
    expect(LINES.reverb).toBe(lineBytes(2 * cNum('engine.c', 'RV_LEN') + 4 * cNum('engine.h', 'ENG_BLOCK')));   // (RV_MEM: its ring, D-1103)
    expect(LINES.chorus).toBe(lineBytes(2 * cNum('engine.c', 'CH_LEN')));
    expect(delayBytes(700) + 8 * LINES.string + LINES.grain).toBe(OLD_POOL);
    expect(LINE_LOW).toBe(26196);
    expect(ARENA).toBe(OLD_POOL + 255 * 512 + 129 * 264 + 1536 * 4 + 64 * NODE_BYTES + TABLE_BYTES_128);
    expect(cNum('engine.c', 'ENG_NODE_BYTES')).toBe(NODE_BYTES);
    expect(cNum('engine.c', 'ENG_TABLE_BYTES_128')).toBe(TABLE_BYTES_128);
    expect(TABLE_BYTES_128).toBe(256);
    expect(LINES).toEqual({ string: 2208, grain: 88428, reverb: 16660, chorus: 1856, limit: 256, dx7: 1328, speak: 256 });
    expect(delayBytes(700)).toBe(61888);
    // the longest length is what one Delay's line can take of the arena beside a Main and an Output (#649): 10 ms more
    // would not fit even there
    expect(delayBytes(DELAY_LENGTH_MAX)).toBeLessThanOrEqual(ARENA);
    const one = linesPatch([['delay']]);
    const b = lineBudget(one);
    expect(DELAY_LENGTH_MAX).toBe(3800);
    expect(delayBytes(DELAY_LENGTH_MAX) + b.copiesBytes + b.buffersBytes + b.paramsBytes + b.nodesBytes + b.tablesBytes).toBeLessThanOrEqual(ARENA);
    const lengthBytes = (ms: number): number => 2 * (2 * Math.floor((ms * DEVICE_SR + 1999) / 2000) + 60);   // (delayBytes stops at the longest)
    expect(lengthBytes(DELAY_LENGTH_MAX)).toBe(delayBytes(DELAY_LENGTH_MAX));
    // (measured against the arena without the 64 modules' share it took over in #721 and the tables' of 1.27: the longest
    // length was set there)
    expect(lengthBytes(DELAY_LENGTH_MAX + 20) + b.copiesBytes + b.buffersBytes + b.paramsBytes).toBeGreaterThan(ARENA - 64 * NODE_BYTES - TABLE_BYTES_128);
  });

  it('holds every patch the FM-1 played before (a 700 ms Delay, 8 strings, a Granular, a reverb, a chorus, any subset)', () => {
    for (let d = 0; d <= 1; d++) for (let s = 0; s <= 8; s++) for (let g = 0; g <= 1; g++) for (let r = 0; r <= 1; r++) for (let c = 0; c <= 1; c++) {
      const sizes = [...Array(d).fill(delayBytes(700)), ...Array(s).fill(LINES.string), ...Array(g).fill(LINES.grain), ...Array(r).fill(LINES.reverb), ...Array(c).fill(LINES.chorus)];
      expect(linePlace(sizes, OLD_POOL), `${d} ${s} ${g} ${r} ${c}`).not.toBeNull();   // (what the arena leaves a patch within the old pools)
    }
  });

  it('places the largest first, each into the area with the least room that holds it', () => {
    expect(linePlace([LINES.grain, delayBytes(700), LINES.reverb, LINES.chorus], OLD_POOL)).toEqual([1, 1, 1, 0]);
    expect(linePlace([LINES.reverb, LINES.reverb], OLD_POOL)).toEqual([0, 1]);
    expect(linePlace([OLD_POOL + 4], OLD_POOL)).toBeNull();
    // within the total but not in the two areas: a 1.75 s Delay fills most of the pool's, two reverbs do not fit the low one
    expect(delayBytes(1750) + 2 * LINES.reverb).toBeLessThan(LINE_LOW + OLD_POOL);
    expect(linePlace([delayBytes(1750), LINES.reverb, LINES.reverb], OLD_POOL)).toBeNull();
  });

  it('any number of Delays, reverbs and choruses while their lines fit; over it the patch is a sandbox patch, and says why', () => {
    const three = linesPatch([['delay', { length: 500 }], ['delay', { length: 300 }], ['delay', { length: 900 }], ['reverb'], ['reverb'], ['chorus'], ['chorus']]);
    const b = deviceBudget(three);
    expect(b.lines.fits).toBe(true);
    expect(b.fits).toBe(true);
    expect(b.lines.lines).toBe(delayBytes(500) + delayBytes(300) + delayBytes(900) + 2 * LINES.reverb + 2 * LINES.chorus);
    expect(b.lines.used).toBe(b.lines.lines + b.lines.copiesBytes + b.lines.buffersBytes + b.lines.paramsBytes + b.lines.nodesBytes + b.lines.tablesBytes);
    expect(b.lines.nodesBytes).toBe(three.modules.length * NODE_BYTES);
    expect(b.lines.tablesBytes).toBe((three.modules.length + 1 + 3) & ~3);   // (a byte per module and per Output module)
    expect(b.items.find((i) => i.key === 'memory')).toMatchObject({ label: 'memory', max: ARENA + LINE_LOW });
    expect(() => encodePatch(three)).not.toThrow();
    const full = linesPatch([['delay', { length: 1900 }], ['delay', { length: 1900 }], ['delay', { length: 1900 }], ['grain']]);
    const f = deviceBudget(full);
    expect(f.lines.fits).toBe(false);
    expect(f.fits).toBe(false);
    expect(f.over.map((i) => i.key)).toEqual(['memory']);
    expect(linesAdvice(full)).toMatch(/^Memory full: .*Granular/);
    expect(() => encodePatch(full)).toThrow(/over the FM-1 budget/);
  });

  it('a Delay\'s length stops at what the memory has left besides the other lines (the editor\'s length row)', () => {
    const p = linesPatch([['grain'], ['grain'], ['delay', { length: 1500 }], ['delay', { length: 200 }], ['reverb']]);
    const id = p.modules.find((m) => m.type === 'delay' && m.params.length === 200)!.id;
    const room = delayRoom(p, id);
    expect(room % 10).toBe(0);
    expect(room).toBeGreaterThan(0);
    expect(room).toBeLessThan(DELAY_LENGTH_MAX);
    p.modules.find((m) => m.id === id)!.params.length = room;
    expect(lineBudget(p).fits).toBe(true);
    p.modules.find((m) => m.id === id)!.params.length = room + 10;
    expect(lineBudget(p).fits).toBe(false);
    const one = linesPatch([['delay']]);
    expect(delayRoom(one, one.modules.find((m) => m.type === 'delay')!.id)).toBe(DELAY_LENGTH_MAX);
  });

  it('a length past 1.9 s (1.10\'s longest) is format 51; up to it the patch keeps its older format', () => {
    const p = linesPatch([['delay', { length: 1900 }]]);
    expect(formatOf(p)).toBeLessThan(51);
    p.modules.find((m) => m.type === 'delay')!.params.length = 1910;
    expect(formatOf(p)).toBe(51);
    expect(DEFS.delay.params.find((q) => q.name === 'length')!.grew).toEqual({ since: 51, from: 1900 });
  });
});

describe('the FM-1\'s module limit (#721: 128, D-256; #1286: 254)', () => {
  it('a patch of more than 64 modules fits the module count, its modules take the memory, and it is written in format 51', async () => {
    const { DEVICE, FORMAT_1_11 } = await import('./patchbin');
    const { MAX_MODULES, MODULES_1_10, MODULES_1_26 } = await import('./patch');
    expect(DEVICE.modules).toBe(254);
    expect(MAX_MODULES).toBe(254);
    expect(MODULES_1_10).toBe(64);
    expect(MODULES_1_26).toBe(128);
    expect(cNum('engine.h', 'ENG_MAX_MODULES')).toBe(MAX_MODULES);
    const p = linesPatch([]);
    const out = p.modules.find((m) => m.type === 'output')!;
    const chain = Array.from({ length: 70 }, (_, k) => addModule(p, DEFS.mixer, 800, 40 * k).id);
    chain.forEach((id, k) => p.cables.push({ from: { module: id, port: 'out' }, to: k + 1 < chain.length ? { module: chain[k + 1], port: 'in1' } : { module: out.id, port: 'l' } }));
    const b = deviceBudget(p);
    expect(b.items.find((i) => i.key === 'modules')).toMatchObject({ max: 254 });
    expect(b.over.map((i) => i.key)).not.toContain('modules');
    expect(b.lines.nodes).toBeGreaterThan(64);
    expect(b.lines.nodesBytes).toBe(b.lines.nodes * NODE_BYTES);
    expect(b.lines.tablesBytes).toBe((b.lines.nodes + 1 + 3) & ~3);
    expect(b.lines.tablesBytes).toBeLessThanOrEqual(TABLE_BYTES_128);   // (what the fixed tables held: no less room than before)
    expect(formatOf(p)).toBe(FORMAT_1_11);
    expect(encodePatch(p)[2]).toBe(b.lines.nodes);
  });

  it('more than 128 modules is format 67 (FORMAT_1_27); 128 keeps the older format', async () => {
    const { FORMAT_1_27, VERSION } = await import('./patchbin');
    expect(VERSION).toBeGreaterThanOrEqual(FORMAT_1_27);
    expect(cNum('engine.h', 'ENG_PATCH_VERSION')).toBe(VERSION);
    const chained = (n: number) => {
      const p = linesPatch([]);
      const out = p.modules.find((m) => m.type === 'output')!;
      const chain = Array.from({ length: n }, (_, k) => addModule(p, DEFS.mixer, 800, 40 * k).id);
      chain.forEach((id, k) => p.cables.push({ from: { module: id, port: 'out' }, to: k + 1 < chain.length ? { module: chain[k + 1], port: 'in1' } : { module: out.id, port: 'l' } }));
      return p;
    };
    const base = deviceBudget(chained(1)).lines.nodes - 1;   // (the device form's modules besides the chain)
    const at128 = chained(128 - base), past = chained(200);
    expect(deviceBudget(at128).lines.nodes).toBe(128);
    expect(formatOf(at128)).toBeLessThan(FORMAT_1_27);
    const b = deviceBudget(past);
    expect(b.over.map((i) => i.key)).not.toContain('modules');
    expect(b.lines.tablesBytes).toBe((b.lines.nodes + 1 + 3) & ~3);
    const bin = encodePatch(past, true);
    expect(bin[1]).toBe(FORMAT_1_27);
    expect(bin[2]).toBe(b.lines.nodes);
  });

  it('a device of 128 members (128 modules, no Main, no Output) is format 67: its member count takes MEMBER_WIDE', async () => {
    const { FORMAT_1_27, MEMBER_WIDE } = await import('./patchbin');
    const { makeAssembly } = await import('./assembly');
    const p = emptyPatch('wide');   // (Steps tracks: kept with no cable, device-compile.ts KEPT; Main and Output join no assembly)
    const tracks = Array.from({ length: 128 }, (_, k) => addModule(p, DEFS.steps, 800, 40 * k).id);
    makeAssembly(p, tracks, 'all').params.push({ module: tracks[0], param: 'len', label: 'length' });
    expect(deviceBudget(p).lines.nodes).toBe(128);
    expect(formatOf(p)).toBe(FORMAT_1_27);
    const bin = encodePatch(p, true);
    expect(bin[1]).toBe(FORMAT_1_27);
    expect(bin.some((x, i) => x === MEMBER_WIDE && bin[i + 1] === 128)).toBe(true);
  });
});
