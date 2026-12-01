// SPDX-License-Identifier: GPL-3.0-only
// The MIDI sidechain's engine half (D-1273, D-1368, D-1369): the Compressor's SIDE rows and what they hear, Note Out's send
// as CC rows, the formats they need, and the editor's MIDI routing with an MPE zone. The FM-1's side: tools/golden.sh
// (dyn-side-midi, mpe-side), tools/note_out_test.sh (the CCs and their timing), the emulator scenario sidechain-cc.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Engine } from './engine';
import { DEFS, NOTE_OUT_CC_VALUE, SIDE_CC, SIDE_CHANNEL, SIDE_HOLD, SIDE_MSGS } from './modules';
import { addModule, connect, newPatch, NOTE_NAMES, validatePatch, type Patch } from './patch';
import { encodePatch, FORMAT_1_33, formatOf, WRITE_FLOOR } from './patchbin';
import { midiLink } from './midi-badge';
import { MUTATE_SKIP_ROWS } from './mutate';
import type { HostMsg } from './worklet';

const SR = 44118;

/** a steady 0.5 into a Compressor (the factory DUCK's settings) into the Output, an LFO in its side input */
function duck(params: Record<string, number> = {}): Patch {
  const p = newPatch(DEFS);
  const c = addModule(p, DEFS.const, 0, 0), lfo = addModule(p, DEFS.lfo, 0, 0), d = addModule(p, DEFS.dyn, 0, 0);
  const out = p.modules.find((m) => m.type === 'output')!;
  c.params.value = 0.5;
  out.params.level = 1;
  Object.assign(d.params, { thresh: -20, ratio: 8, attack: 0.003, release: 0.25, ...params });
  connect(p, DEFS, { module: c.id, port: 'out' }, { module: d.id, port: 'in' });
  connect(p, DEFS, { module: lfo.id, port: 'out' }, { module: d.id, port: 'side' });
  connect(p, DEFS, { module: d.id, port: 'out' }, { module: out.id, port: 'l' });
  return p;
}
/** the left output's level over `blocks` blocks of 128, the last block's mean */
function level(e: Engine, blocks: number): number {
  const l = new Float32Array(128), r = new Float32Array(128);
  for (let b = 0; b < blocks; b++) e.render(l, r);
  return l.reduce((s, v) => s + Math.abs(v), 0) / l.length;
}
const db = (a: number, b: number): number => 20 * Math.log10(a / b);

describe('the Compressor\'s SIDE rows (D-1273)', () => {
  it('appends sidesrc (input / MIDI), sidech 16, sidemsg CC 119 (256 names: CC 0..127, then the notes) and hold 0.1 s, in format 73', () => {
    expect(DEFS.dyn.params.slice(5).map((q) => [q.name, q.min, q.max, q.default, q.since])).toEqual([
      ['sidesrc', 0, 1, 0, 73], ['sidech', 1, 16, 16, 73], ['sidemsg', 0, 255, 119, 73], ['hold', 0.01, 1, 0.1, 73]]);
    expect([SIDE_CHANNEL, SIDE_CC, SIDE_HOLD]).toEqual([16, 119, 0.1]);
    expect(DEFS.dyn.params[5].choices).toEqual(['input', 'MIDI']);
    expect(SIDE_MSGS.length).toBe(256);
    expect([SIDE_MSGS[0], SIDE_MSGS[119], SIDE_MSGS[128 + 36]]).toEqual(['CC 0', 'CC 119', `note ${NOTE_NAMES[36]}`]);
  });

  it('a Compressor left at SIDE = input keeps its patch\'s format; SIDE = MIDI writes format 73 and survives validatePatch', () => {
    expect(formatOf(duck())).toBe(WRITE_FLOOR);
    const p = duck({ sidesrc: 1 });
    expect(formatOf(p)).toBe(FORMAT_1_33);
    expect(encodePatch(p)[1]).toBe(FORMAT_1_33);
    const back = validatePatch(JSON.parse(JSON.stringify(p)), DEFS);
    expect(back.modules.find((m) => m.type === 'dyn')?.params).toMatchObject({ sidesrc: 1, sidech: 16, sidemsg: 119, hold: 0.1 });
  });

  it('SIDE = MIDI: CC 119 on channel 16 ducks it for the hold, then it comes back; the side cable is left unread', () => {
    const e = new Engine(SR);
    e.load(duck({ sidesrc: 1 }));
    const rest = level(e, 40);
    e.sideMidi(16, 119, 127);
    const ducked = level(e, 10);
    expect(db(ducked, rest)).toBeLessThan(-15);
    const back = level(e, 300);
    expect(Math.abs(db(back, rest))).toBeLessThan(0.1);
    // with SIDE = input the LFO in side drives it instead: a different level from the MIDI one at rest
    const i = new Engine(SR);
    i.load(duck());
    expect(Math.abs(db(level(i, 40), rest))).toBeGreaterThan(1);
  });

  it('hears only its channel and message, a value above 0, a note\'s Note On when set to one, and several Compressors at once', () => {
    const run = (params: Record<string, number>, ev: [number, number, number][]): number => {
      const e = new Engine(SR);
      e.load(duck({ sidesrc: 1, ...params }));
      const rest = level(e, 40);
      for (const [ch, msg, v] of ev) e.sideMidi(ch, msg, v);
      return db(level(e, 10), rest);
    };
    expect(run({}, [[15, 119, 127]])).toBeCloseTo(0, 3);
    expect(run({}, [[16, 118, 127]])).toBeCloseTo(0, 3);
    expect(run({}, [[16, 119, 0]])).toBeCloseTo(0, 3);
    expect(run({ sidech: 5, sidemsg: 128 + 36 }, [[5, 36, 127]])).toBeCloseTo(0, 3);
    expect(run({ sidech: 5, sidemsg: 128 + 36 }, [[5, 128 + 36, 127]])).toBeLessThan(-15);
    // a softer value ducks less
    expect(run({}, [[16, 119, 30]])).toBeGreaterThan(run({}, [[16, 119, 127]]));
  });
});

describe('Note Out\'s send as CC rows (D-1368)', () => {
  it('appends send (note / CC) and cc 119; a rise sends 127 with nothing in vel', () => {
    expect(DEFS.nout.params.slice(2).map((q) => [q.name, q.min, q.max, q.default])).toEqual([['send', 0, 1, 1], ['cc', 0, 127, 119]]);
    expect(DEFS.nout.params[2].choices).toEqual(['note', 'CC']);
    expect(NOTE_OUT_CC_VALUE).toBe(127);
  });
});

describe('the canvas badges (D-1502) and Mutate', () => {
  it('a Note Out and a Compressor at SIDE = MIDI show the same message and channel; SIDE = input shows none', () => {
    expect(midiLink({ type: 'nout', params: { send: 1, channel: 16, cc: 119 } })?.text).toBe('MIDI ⇢ CC119 ch16');
    expect(midiLink({ type: 'nout', params: {} })?.text).toBe('MIDI ⇢ CC119 ch16');
    expect(midiLink({ type: 'nout', params: { send: 0, channel: 5, note: 36 } })?.text).toBe(`MIDI ⇢ ${NOTE_NAMES[36]} ch5`);
    expect(midiLink({ type: 'dyn', params: { sidesrc: 1, sidech: 16, sidemsg: 119 } })?.text).toBe('⇢ MIDI CC119 ch16');
    expect(midiLink({ type: 'dyn', params: { sidesrc: 1, sidech: 5, sidemsg: 128 + 36 } })?.text).toBe(`⇢ MIDI ${NOTE_NAMES[36]} ch5`);
    expect(midiLink({ type: 'dyn', params: { sidesrc: 0 } })).toBeNull();
    expect(midiLink({ type: 'dyn', params: { sidesrc: 1 } })?.title).toMatch(/^Ducks on CC 119 from MIDI channel 16/);
    expect(midiLink({ type: 'nout', params: { send: 1, channel: 16, cc: 119 } })?.title).toMatch(/Compressor with SIDE = MIDI on channel 16, CC 119/);
  });
  it('Mutate and Randomize leave the SIDE rows alone', () => {
    expect(MUTATE_SKIP_ROWS.dyn).toEqual(['sidesrc', 'sidech', 'sidemsg', 'hold']);
  });
});

describe('the editor\'s MIDI in reaches SIDE = MIDI before MPE takes it (D-1369)', () => {
  interface Processor {
    port: { onmessage: (event: { data: HostMsg }) => void; postMessage: ReturnType<typeof vi.fn> };
    process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean;
  }
  let Processor: new () => Processor;
  beforeAll(async () => {
    vi.stubGlobal('sampleRate', SR);
    vi.stubGlobal('AudioWorkletProcessor', class { port = { postMessage: vi.fn(), onmessage: null }; });
    vi.stubGlobal('registerProcessor', (_name: string, ctor: new () => Processor) => { Processor = ctor; });
    await import('./worklet');   // (after the stubs: the worklet registers its processor as it loads, as worklet.test.ts)
  });
  afterAll(() => vi.unstubAllGlobals());
  const out = (w: Processor, blocks: number): number => {
    const ch = [new Float32Array(128), new Float32Array(128)];
    for (let i = 0; i < blocks; i++) w.process([], [ch]);
    return ch[0].reduce((s, v) => s + Math.abs(v), 0) / 128;
  };

  it('with MPE on, CC 119 on member channel 16 still ducks the Compressor', () => {
    const w = new Processor();
    w.port.onmessage({ data: { t: 'mpe', mode: 'on' } });
    w.port.onmessage({ data: { t: 'patch', patch: duck({ sidesrc: 1 }), revision: 1 } });
    const rest = out(w, 40);
    w.port.onmessage({ data: { t: 'cc', n: 119, v: 127, ch: 16 } });
    expect(db(out(w, 10), rest)).toBeLessThan(-15);
  });
});
