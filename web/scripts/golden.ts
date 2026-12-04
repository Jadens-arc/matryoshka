// SPDX-License-Identifier: GPL-3.0-only
// Golden vectors for the firmware engine: for each test patch, the binary patch (.m1p), the note events (.ev) and the
// reference output of web/src/engine.ts (.f32, float32 stereo interleaved) at the FM-1's rate (DEVICE_SR, 44118 Hz), written to build/golden/.
// GOLDEN_ONLY=NAME renders one named vector for targeted development checks.
// Run from web/:  npx vite-node scripts/golden.ts   (tools/golden.sh does this and runs the C comparison)
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { Engine } from '../src/engine';
import { withRowMute } from '../src/row-mutes';
import { COUNTED, deviceBudget, encodePatch, FLAG_INPUTS, FLAG_LINKS, FORMAT_1_27, FORMAT_1_31, FORMAT_1_33, FORMAT_LINKS, MEMBER_WIDE, PANEL_BYTES, recordSize, SLIM, toQ16 } from '../src/patchbin';
import { cpuEstimate } from '../src/cpu';
import { DEFS, DEVICE_SR } from '../src/modules';
import { attFrame, chunkFrames, commitFrame, paramFrame, sandboxFrame, slotEraseFrame, slotFrame, slotInfoFrame } from '../src/protocol';
import { make, FM1_PRESETS, PRESETS, type Build } from '../src/presets';
import { relocatedPatches } from '../src/community-factory';
import { oracleMorph } from '../src/test-morph';
import { addModule, connect, defaultParams, emptyPatch, fixMatrix, newPatch, paramUnit, setMorphTarget, SOURCES, stepByte, type Patch, type PolyCfg } from '../src/patch';
import { COND_FILL, COND_FIRST, COND_NEI, COND_NOT, COND_PRE, condAB, migrateSteps, overdub, STEPS_MAX, wordsNotes, type StepNote } from '../src/track';
import { devicesOf } from '../src/pages';
import { presetsOf } from '../src/device-presets';
import { factoryPresets } from '../src/factory-presets';
import { presetPattern, seedPresetPattern } from '../src/preset-patterns';
import { allModules, exposePort, insertAssembly, makeAssembly, rowTargets } from '../src/assembly';
import { FACTORY } from '../src/assemblies';
import { wireEngine } from '../src/engines';
import { withParts } from '../src/test-poly';
import { acid, cardRows } from '../src/test-patches';
import { withFxBus } from '../src/factory-bank';
import { fxBusOf } from '../src/fx-legacy';
import { clearAllPatterns } from '../src/pattern-ops';
import { addDrawer, catalogEffectDef, convertLegacyBus, EFFECT_CATALOG, insertEffect, type EffectSource } from '../src/fx-drawer';
import { setKind, setSwitches, setTarget } from '../src/buttons';
import PANEL_BANK from '../factory/bank.json';
import PANEL_EXAMPLES from '../factory/examples.json';
import { validatePatch } from '../src/patch';
import { packedListC } from './factory-lz';
import { writeFxPanelFixtures } from './panel-fixtures';
import { DX7_INIT_VOICE, voiceHex } from '../src/dx7-voice';
import { bankFrames, WT_BUILTIN } from '../src/wt-custom';
import { packSample, setStoredSample, type SampleSpec } from '../src/adpcm';

const SR = DEVICE_SR;
const OUT = new URL('../../build/golden/', import.meta.url);
mkdirSync(OUT, { recursive: true });

/** [frame, kind, note (a button for bon / boff; a module index for arm, -1 none, rec, thon and thoff), MIDI channel of a note
 * (absent: 1; rec: 1 on, 0 off; cc: controller value 0..127; thon / thoff: the note played into that track's keys in, at
 * velocity 100 / let go: engine.ts thru, engine.c eng_steps_thru, #368)]; take: the notes recorded so far go into their
 * tracks (the editor's overdub, the panel's); kon / koff: a note the Harmonizers take as a root whatever it is (the FM-1's
 * keys: engine.ts noteOn root, engine.c eng_harm_zone); cbon / cboff: chord button `note` (engine.ts chordButton, #598);
 * von: a note on channel 1 at velocity `ch` (1..127); at: channel aftertouch, `note` 0..127 (engine.ts aftertouch,
 * engine.c ENG_CTL_AT, #851); MPE (#1404, engine.ts mpe, engine.c eng_mpe): mpe: the lower zone's `note` member channels
 * (0 off), mrange: the member bend range in semitones, mbend / mpress / mtimbre: member channel `note`'s bend (-8192..8191)
 * / pressure / timbre (0..127) `ch`; polyat: key `note`'s poly aftertouch `ch` 0..127 (engine.ts polyAftertouch, engine.c
 * eng_poly_at, D-453); vlev: the velocity to level, `note` % (D-1460); quant: QUANTIZE, `note` REC_QUANT_* (D-843,
 * engine.ts recQuantize, engine.c eng_rec_quantize); side: a MIDI message for the Compressors set to SIDE = MIDI, `note`
 * (channel - 1) x 256 + message (CC n, or 128 + a note's Note On), `ch` its value (engine.ts sideMidi, engine.c
 * eng_side_midi, D-1273); a preset load (#1545, engine.ts presetBegin .. presetEnd, engine.c eng_preset_*): pbeg, pmem
 * (a module of its instrument, `note` its index), ppar (`note` module index x 256 + parameter index, `ch` the Q16 value),
 * pend */
type Ev = [number, 'on' | 'off' | 'von' | 'at' | 'kon' | 'koff' | 'cbon' | 'cboff' | 'run' | 'stop' | 'once' | 'cin' | 'bon' | 'boff' | 'ext' | 'int' | 'tick' | 'arm' | 'arms' | 'armx' | 'rec' | 'take' | 'cc' | 'pat' | 'song' | 'thon' | 'thoff' | 'fill' | 'meter' | 'mpe' | 'mrange' | 'mbend' | 'mpress' | 'mtimbre' | 'polyat' | 'vlev' | 'quant' | 'side' | 'rmon' | 'rmoff' | 'pbeg' | 'pmem' | 'ppar' | 'pend', number, number?];
const EVENTS: Ev[] = [
  [0, 'on', 60],
  [128 * 40, 'on', 67],
  [128 * 80, 'off', 67],
  [128 * 120, 'off', 60],
];
/** a chord, two more notes than voices (stealing), staggered releases: for the polyphonic patches */
const POLY_EVENTS: Ev[] = [
  [0, 'on', 60],
  [0, 'on', 64],
  [128 * 10, 'on', 67],
  [128 * 30, 'on', 72],
  [128 * 45, 'on', 55],
  [128 * 60, 'on', 59],
  [128 * 70, 'off', 64],
  [128 * 80, 'on', 76],
  [128 * 100, 'off', 72],
  [128 * 100, 'off', 67],
  [128 * 110, 'off', 55],
  [128 * 120, 'off', 59],
  [128 * 120, 'off', 76],
  [128 * 130, 'off', 60],
];
const END_DEFAULT = 128 * 180;

// The stored samples the Sampler kits play (D-1612): the same pieces go to the reference engine (setStoredSample) and, in
// samples.smp beside the kits, to the C engine (host_test load_samples, eng_sample_set). 1: a decaying tone over three
// pieces with its loop and release on (root A3); 2: a short noisy hit in one piece, nothing on (root C4); 3: a loop that
// ends at its last frame with the release off (root C4); 4: the tone at half rate, over two pieces, its loop and release
// on (root A3, D-1623).
const GOLDEN_SAMPLES: SampleSpec[] = (() => {
  let x = 7;
  const rnd = (): number => ((x = (Math.imul(x, 1664525) + 1013904223) >>> 0) >>> 16) - 32768;
  const tone = Int16Array.from({ length: 20000 }, (_, i) => Math.round(Math.exp(-i / 9000) * (16000 * Math.sin((2 * Math.PI * 220 * i) / 22059) + 5000 * Math.sin((2 * Math.PI * 661 * i) / 22059))));
  const hit = Int16Array.from({ length: 3000 }, (_, i) => Math.round(Math.exp(-i / 500) * rnd() * 0.7));
  const pad = Int16Array.from({ length: 9000 }, (_, i) => Math.round(9000 * Math.sin((2 * Math.PI * 130.8 * i) / 22059) + rnd() / 16));
  const halfTone = Int16Array.from({ length: 10000 }, (_, i) => Math.round(Math.exp(-i / 4500) * (16000 * Math.sin((2 * Math.PI * 220 * i) / 11029.5) + 5000 * Math.sin((2 * Math.PI * 661 * i) / 11029.5))));
  return [
    { num: 1, name: 'GOLDEN TONE', pcm: tone, root: 57, start: 0, loopStart: 6017, loopEnd: 9033, release: 15001, loop: true, releaseOn: true },
    { num: 2, name: 'GOLDEN HIT', pcm: hit, root: 60, start: 40, loopStart: 100, loopEnd: 200, release: 0, loop: false, releaseOn: false },
    { num: 3, name: 'GOLDEN PAD', pcm: pad, root: 60, start: 0, loopStart: 4500, loopEnd: 9000, release: 0, loop: true, releaseOn: false },
    { num: 4, name: 'GOLDEN HALF', pcm: halfTone, root: 57, start: 0, loopStart: 3009, loopEnd: 4517, release: 7500, loop: true, releaseOn: true, half: true },
  ];
})();
{
  const smp: number[] = [];
  for (const spec of GOLDEN_SAMPLES) {
    const pieces = packSample(spec);
    if (!setStoredSample(spec.num, pieces)) throw new Error(`golden sample ${spec.num} makes no whole sample`);
    smp.push(spec.num, pieces.length);
    for (const pc of pieces) smp.push(pc.length & 255, pc.length >> 8, ...pc);
  }
  writeFileSync(new URL('samples.smp', OUT), new Uint8Array(smp));
}

const tests: Record<string, Patch> = {};
const events: Record<string, Ev[]> = {};
/** a kit's length in frames, when not END */
const ends: Record<string, number> = {};
/** a kit's binary, when not encodePatch of its patch */
const bins: Record<string, Uint8Array> = {};
// The ratio table participates in plain, unison/sync and phase-modulated oscillator paths.
for (const ratio of [0, 1, 4, 11, 42, 63]) for (const mode of ['plain', 'unison', 'fm']) {
  const name = `osc-ratio-${ratio}-${mode}`;
  tests[name] = make(name, (add, wire) => {
    const main = add('fm1', 0, 0), out = add('output', 0, 0, { level: 0.5 });
    const tuning = add('ratio', 0, 0, { ratio, detune: ratio % 7 });
    const osc = add('osc', 0, 0, { wave: 0, coarse: -12, fine: 0,
      unison: mode === 'unison' ? 3 : 1, detune: 9, pm: mode === 'fm' ? 1 : 0 });
    wire(tuning, 'pitch', osc, 'pitch');
    wire(main, 'pitch', osc, 'pitch'); wire(osc, 'out', out, 'l');
    if (mode !== 'plain') {
      const source = add('osc', 0, 0, { coarse: -24, level: 0.3 });
      wire(main, 'pitch', source, 'pitch'); wire(source, 'out', osc, mode === 'fm' ? 'pm' : 'sync');
    }
  });
}
tests['osc-ratio-live'] = make('osc-ratio-live', (add, wire) => {
  const main = add('fm1', 0, 0), out = add('output', 0, 0), osc = add('osc', 0, 0, { wave: 0, coarse: -24 });
  const tuning = add('ratio', 0, 0, { ratio: 0, detune: 0 }, { map: { p1: ['ratio', 'detune'] } });
  wire(main, 'mod', tuning, 'p1'); wire(tuning, 'pitch', osc, 'pitch');
  wire(main, 'pitch', osc, 'pitch'); wire(osc, 'out', out, 'l');
});
events['osc-ratio-live'] = [[0, 'on', 60], [128 * 30, 'cc', 1, 64], [128 * 80, 'cc', 1, 127], [128 * 120, 'cc', 1, 0]];
// Original rate-envelope extremes, pedal hold/retrigger, and key-rate scaling at low and high notes.
for (const [suffix, params] of Object.entries({
  hold: { ar: 31, d1r: 24, d1l: 10, d2r: 0, rr: 8, krs: 0 },
  decay: { ar: 14, d1r: 16, d1l: 12, d2r: 14, rr: 0, krs: 3 },
  stopped: { ar: 0, d1r: 0, d1l: 15, d2r: 0, rr: 15, krs: 3 },
  fast: { ar: 31, d1r: 31, d1l: 0, d2r: 31, rr: 15, krs: 0 },
})) {
  const name = `rateenv-${suffix}`;
  tests[name] = make(name, (add, wire) => {
    const main = add('fm1', 0, 0), env = add('rateenv', 0, 0, params), out = add('output', 0, 0, { level: 1 });
    wire(main, 'gate', env, 'gate'); wire(main, 'pitch', env, 'pitch'); wire(main, 'sustain', env, 'hold');
    wire(env, 'env', out, 'l');
  });
  events[name] = [[0, 'cc', 64, 127], [128 * 5, 'on', 36], [128 * 40, 'off', 36],
    [128 * 65, 'on', 84], [128 * 90, 'off', 84], [128 * 110, 'cc', 64, 0],
    [128 * 115, 'cc', 64, 127], [128 * 140, 'on', 60]];
}
// Pedal hold preserves the original gate's rising edges, including attacks during a sustained note.
for (const sustain of [0, 0.3, 1]) {
  const name = `adsr-hold-${sustain}`;
  tests[name] = make(name, (add, wire) => {
    const main = add('fm1', 0, 0), env = add('adsr', 0, 0, { a: .02, d: .05, s: sustain, r: .1 });
    const out = add('output', 0, 0, { level: 1 });
    wire(main, 'gate', env, 'gate'); wire(main, 'sustain', env, 'hold');
    wire(env, 'env', out, 'l');
  });
  events[name] = [[0, 'cc', 64, 64], [128 * 5, 'on', 60], [128 * 40, 'off', 60],
    [128 * 70, 'on', 60], [128 * 90, 'off', 60], [128 * 110, 'cc', 64, 63],
    [128 * 115, 'cc', 64, 127]];
}
tests['key-press-duo'] = make('key-press-duo', (add, wire) => {
  const main = add('fm1', 0, 0), out = add('output', 0, 0, { level: 1 });
  for (const [priority, port] of [[1, 'l'], [2, 'r']] as const) {
    const alloc = add('alloc', 0, 0, { voices: 1, priority, legato: 2 });
    wire(main, 'keys', alloc, 'keys');
    wire(alloc, 'trig', out, port);
  }
});
events['key-press-duo'] = [[0, 'on', 60], [128, 'on', 72], [256, 'on', 67], [512, 'off', 72], [640, 'off', 60], [768, 'off', 67]];
// Signed 16-bit audio XOR: single-output fast path and the general multiple-output path.
for (const [a, b] of [[.5, .25], [-.5, .5], [-2, 2]]) for (const multi of [false, true]) {
  const name = `math-xor-${a}-${b}-${multi}`;
  tests[name] = make(name, (add, wire) => {
    const left = add('const', 0, 0, { value: a }), right = add('const', 0, 0, { value: b });
    const op = add('math', 0, 0), out = add('output', 0, 0, { level: 1 });
    wire(left, 'out', op, 'a'); wire(right, 'out', op, 'b');
    wire(op, 'xor', out, 'l');
    if (multi) wire(op, 'abs', out, 'r');
  });
}
tests['math-xor-audio'] = make('math-xor-audio', (add, wire) => {
  const source = add('osc', 0, 0, { freq: 110, wave: 0 });
  const mask = add('const', 0, 0, { value: .625 });
  const op = add('math', 0, 0), out = add('output', 0, 0, { level: 1 });
  wire(source, 'out', op, 'a'); wire(mask, 'out', op, 'b');
  wire(op, 'xor', out, 'l');
});
for (const shape of [0, .25, .5, .75, 1]) for (const back of [0, 1]) {
  const name = `lfo-shape-${shape}-${back}`;
  tests[name] = make(name, (add, wire) => {
    const lfo = add('lfo', 0, 0, { wave: 1, rate: 7, depth: .5, dir: back });
    const source = add('const', 0, 0, { value: shape }), out = add('output', 0, 0, { level: 1 });
    wire(source, 'out', lfo, 'shape');
    wire(lfo, 'out', out, 'l');
    wire(lfo, 'pulse', out, 'r');
  });
}
// Keep the excluded original FM-1 patches in audio/count-record coverage after their Community move;
// XLs remain opt-in below rather than making every browser-sized patch a firmware fixture.
const audioPresets = {
  ...Object.fromEntries(Object.entries(relocatedPatches).filter(([name]) => !name.endsWith(' XL'))),
  ...PRESETS,
};
for (const [n, p] of Object.entries(audioPresets)) tests[n] = p();
// D-1004: Oracle V with a morph B side on its filter and envelopes (every module has a B side, as the editor makes one;
// format 51 writes only the B values off A): played half way
tests['oracle-morph'] = oracleMorph();
// #862: Oracle V's LFO at its top, 500 Hz (an Oscillator 13.5 octaves under C4 at the bottom, 500 Hz at the top), by its
// initial amount into frequency A at audio rate
tests['oracle-lfo-500'] = (() => {
  const p = PRESETS['Oracle V']();
  const rows = p.assemblies!.find((a) => a.label === 'Oracle V')!.params;
  for (const [label, v] of [['lfo freq', 4], ['lfo amount', 1]] as const) {
    const r = rows.find((x) => x.label === label)!;
    p.modules.find((m) => m.id === r.module)!.params[r.param] = v;
  }
  return p;
})();
// #862: Oracle V's pedal (Main's sustain, MIDI CC 64) and A-440. REL with the Release switch OFF: a key let go with the
// pedal up releases fast, with it down at the release row's time, and lifting it mid-release shortens the rest. HOLD: the
// pedal holds both envelopes' gates after the key is let go. A-440 ON: the tone with no key held, then a key beside it.
const oracleRows = (rows: [string, number][]): Patch => {
  const p = PRESETS['Oracle V']();
  const card = p.assemblies!.find((a) => a.label === 'Oracle V')!.params;
  for (const [label, v] of rows) {
    const r = card.find((x) => x.label === label)!;
    p.modules.find((m) => m.id === r.module)!.params[r.param] = v;
  }
  return p;
};
tests['oracle-pedal-rel'] = oracleRows([['release', 1], ['pedal', 1]]);
events['oracle-pedal-rel'] = [[0, 'on', 60], [128 * 30, 'off', 60], [128 * 50, 'cc', 64, 64], [128 * 55, 'on', 64], [128 * 80, 'off', 64],
  [128 * 95, 'cc', 64, 63], [128 * 110, 'on', 67], [128 * 115, 'cc', 64, 127], [128 * 130, 'off', 67]];
ends['oracle-pedal-rel'] = 128 * 200;
tests['oracle-pedal-hold'] = oracleRows([['release', 2], ['pedal', 2]]);
events['oracle-pedal-hold'] = [[0, 'cc', 64, 127], [128 * 5, 'on', 60], [128 * 40, 'off', 60], [128 * 60, 'on', 64], [128 * 70, 'off', 64],
  [128 * 90, 'cc', 64, 0], [128 * 120, 'on', 67], [128 * 140, 'off', 67]];
ends['oracle-pedal-hold'] = 128 * 200;
tests['oracle-a440'] = oracleRows([['a-440', 2]]);
events['oracle-a440'] = [[128 * 40, 'on', 57], [128 * 80, 'off', 57]];
ends['oracle-a440'] = 128 * 120;
// #649: an XL the FM-1's one memory arena holds (Hera 6 XL: 151 module copies, past the 128 of the fixed pools before it;
// Wanderer XL fitted too and took Wanderer's factory slot, D-348)
for (const n of ['Hera 6 XL']) tests[n] = relocatedPatches[n]();
events['Wanderer'] = [[0, 'on', 60], [128 * 20, 'on', 72], [128 * 40, 'on', 67], [128 * 60, 'off', 72], [128 * 80, 'off', 60], [128 * 100, 'off', 67]];
// Mono Lead: its notes one after another. A note over a held one lengthens its glide to 166 ms (the allocator's legato output on
// the Glide's time), and a gliding pitch leaves a small phase offset between the engines (within a cent, nothing at rest),
// which its unison saw's edges magnify past the kit tolerance (as legato-glide says, which covers that glide on a sine)
events['Mono Lead'] = [[0, 'on', 60], [128 * 40, 'off', 60], [128 * 45, 'on', 67], [128 * 85, 'off', 67], [128 * 90, 'on', 55], [128 * 120, 'off', 55]];
tests['lfo-shape-sync'] = make('lfo-shape-sync', (add, wire) => {
  const main = add('fm1', 0, 0);
  const shape = add('const', 0, 0, { value: .37 });
  const lfo = add('lfo', 0, 0, { wave: 3, sync: 1, div: 7, phase: 90, depth: .5 });
  const out = add('output', 0, 0, { level: 1 });
  wire(main, 'clock', lfo, 'clk');
  wire(main, 'fx', lfo, 'reset');
  wire(shape, 'out', lfo, 'shape');
  wire(lfo, 'out', out, 'l');
  wire(lfo, 'pulse', out, 'r');
});
events['lfo-shape-sync'] = [[0, 'run', 0], [128 * 80, 'bon', 0], [128 * 82, 'boff', 0]];
// Sallen 20's ESP routes on the FM-1 (SIGNAL IN, ESP ROUTE): VCO 1 -> F-V into VCO 2 and ENV into the VCA, the MG ->
// TRIG into both EGs (a loop through EG 1 and VCO 1: its block of delay must fall where the editor's order puts it)
for (const [route, src] of [[2, 2], [3, 2], [4, 4]] as const) {
  const name = `sallen-esp-${route}`;
  const p = relocatedPatches['Sallen 20']();
  const card = p.assemblies!.find((a) => a.params.some((r) => r.label === 'esp route'))!;
  for (const [label, v] of [['signal in', src], ['esp route', route], ['threshold', 0.2]] as const) {
    const row = card.params.find((r) => r.label === label)!;
    p.modules.find((m) => m.id === row.module)!.params[row.param] = v;
  }
  tests[name] = p;
  events[name] = [[128 * 60, 'on', 57], [128 * 120, 'off', 57]];
}
for (let pos = 1; pos <= 6; pos++) {
  const name = `monolith-wave-${pos}`;
  const p = relocatedPatches['Monolith D']();
  const card = p.assemblies!.find((a) => a.params.some((r) => r.label === 'osc 1 wave'))!;
  for (const row of card.params.filter((r) => /^osc [123] wave$/.test(r.label)))
    p.modules.find((m) => m.id === row.module)!.params[row.param] = pos;
  tests[name] = p;
  events[name] = [[0, 'on', 60], [128 * 10, 'cc', 1, 16], [128 * 50, 'cc', 1, 0], [128 * 80, 'off', 60]];
}
// Cassia 1's wave rows (#430): Selectors into the PD Osc's wave (p1) and wave2 (pm, routed): every position on both lines'
// rows, line 2 by its own rows (4: 1+2') or line 1's (3: 1+1', the line select's gate 3 moving the Crossfaders), and the
// line 2 modulation off, ring and noise
for (let k = 1; k <= 8; k++) {
  const name = `cassia-wave-${k}`;
  const p = relocatedPatches['Cassia 1']();
  const card = p.assemblies!.find((a) => a.params.some((r) => r.label === 'wave 2'))!;
  const set = (label: string, head: number, v: number): void => {
    const row = card.params.filter((r) => r.label === label)[head];
    p.modules.find((m) => m.id === row.module)!.params[row.param] = v;
  };
  set('wave', 0, k);
  set('wave 2', 0, (k % 8) + 1);
  set('wave', 1, ((k + 2) % 8) + 1);
  set('wave 2', 1, ((k + 5) % 8) + 1);
  set('line', 0, k === 8 ? 3 : 4);
  set('mod', 0, (k % 3) + 1);
  tests[name] = p;
  events[name] = [[0, 'on', 48 + k], [128 * 30, 'on', 60 + k], [128 * 90, 'off', 48 + k], [128 * 110, 'off', 60 + k]];
}
// Shush 101's switches (#869, D-1057): every position of WAVEFORM, PWM source, SUB MODE, ENV TRIGGER, VCA and PORTA MODE,
// with legato notes (AUTO glides and GATE+TRIG retriggers only on them) and the lever's LFO MOD pushed
for (const [k, rows] of ([
  [['waveform', 3], ['trigger', 3], ['pwm source', 3], ['pw', 0.6], ['pulse', 0.6], ['sub mode', 3], ['mod', 1.5], ['rate', 6]],
  [['waveform', 2], ['vco mod', 0.1], ['trigger', 2], ['porta mode', 3], ['portamento', 0.1], ['vca', 2], ['sub mode', 2], ['pwm source', 1], ['pw', 0.8], ['noise', 0.3]],
  [['waveform', 4], ['mod', 0.5], ['porta mode', 1], ['trigger', 1], ['sub mode', 1], ['pulse', 0.4], ['pw', 0.3], ['bend vco', 0.5], ['bend vcf', 1]],
] as [string, number][][]).entries()) {
  const name = `shush-switches-${k + 1}`;
  const p = FM1_PRESETS['Shush 101']();
  const card = p.assemblies!.find((a) => a.params.some((r) => r.label === 'sub mode'))!;
  for (const [label, v] of rows) {
    const row = card.params.find((r) => r.label === label)!;
    p.modules.find((m) => m.id === row.module)!.params[row.param] = v;
  }
  tests[name] = p;
  events[name] = [[0, 'on', 48], [128 * 30, 'on', 55], [128 * 50, 'cc', 1, 90], [128 * 70, 'off', 48], [128 * 90, 'off', 55], [128 * 100, 'on', 60], [128 * 120, 'off', 60]];
}
// 8 Lire's Hyper LFO into the delay time (#484): square steps move the time by hundreds of ms; the read position glides
// there. Both groups held (drones with no key), both delay lines moved by the AND square (TRI / SQUARE on SQUARE, #658),
// and a key's release under the glide. (A time moved continuously, by the triangle or SELF, drifts apart between the
// engines past the tolerance: #758)
for (const [k, [andOr, depth]] of [[2, 1.5], [1, 0.6]].entries()) {
  const name = `lire-hyper-delay-${k + 1}`;
  const p = FM1_PRESETS['8 Lire']();
  const card = p.assemblies!.find((a) => a.params.some((r) => r.label === 'mod 1'))!;
  const set = (label: string, v: number): void => {
    for (const row of card.params.filter((r) => r.label === label))
      for (const t of [{ module: row.module, param: row.param }, ...(row.also ?? [])]) p.modules.find((m) => m.id === t.module)!.params[t.param] = v;
  };
  for (const [label, v] of [['hold', 1], ['freq a', 5], ['freq b', 7.3], ['and / or', andOr], ['mod 1', depth], ['mod 2', depth], ['time 1', 250],
    ['time 2', 360], ['fb', 0.7], ['mix', 0.5], ['self / lfo', 1], ['tri / square', 2]] as const) set(label, v);
  tests[name] = p;
  events[name] = [[128 * 40, 'on', 53], [128 * 200, 'off', 53]];
  ends[name] = 128 * 500;
}
// 8 Lire's FAST, PITCH and VIBRATO (#658): FAST on one pair (its release short), group 5-8 an octave up, the voices'
// vibrato LFOs on, keys on a voice of each group, released under the vibrato
{
  const name = 'lire-fast-pitch-vibrato';
  const p = FM1_PRESETS['8 Lire']();
  const card = p.assemblies!.find((a) => a.params.some((r) => r.label === 'vibrato'))!;
  const set = (label: string, v: number, k = 0): void => {
    const row = card.params.filter((r) => r.label === label)[k];
    p.modules.find((m) => m.id === row.module)!.params[row.param] = v;
  };
  set('fast 1-2', 2);
  set('pitch', 1, 1);
  set('vibrato', 2);
  tests[name] = p;
  events[name] = [[128 * 10, 'on', 53], [128 * 10, 'on', 60], [128 * 150, 'off', 53], [128 * 150, 'off', 60]];
  ends[name] = 128 * 300;
}
// 8 Lire's pressure plates (#851): a light touch on voice 1 (velocity 30) and a hard one on voice 3 (127, its pair on
// FAST: the plate opens 0.7 as far), then the pressure (aftertouch) rising and falling under both before release
{
  const name = 'lire-plates';
  const p = FM1_PRESETS['8 Lire']();
  const card = p.assemblies!.find((a) => a.params.some((r) => r.label === 'vibrato'))!;
  const row = card.params.find((r) => r.label === 'fast 3-4')!;
  p.modules.find((m) => m.id === row.module)!.params[row.param] = 2;
  tests[name] = p;
  events[name] = [[128 * 10, 'von', 53, 30], [128 * 10, 'von', 57, 127], [128 * 60, 'at', 40], [128 * 90, 'at', 127],
    [128 * 120, 'at', 0], [128 * 150, 'off', 53], [128 * 150, 'off', 57]];
  ends[name] = 128 * 300;
}
// Scrounge's keys (D-1056 amended): four rows with nothing armed, then with VOICE 1 armed (the engine's Drum map alone: rows
// 3, 5 and 6 take their POKE from it through their S&H and Selector), then VOICE 3 armed (its row alone), then none again
{
  const name = 'scrounge-armed';
  const p = FM1_PRESETS.Scrounge();
  // (the Scope last: the binary leaves it out, so a track's index here is its index there, which `arm` names in both)
  p.modules.push(...p.modules.splice(p.modules.findIndex((m) => m.type === 'scope'), 1));
  const at = (track: string): number => p.modules.findIndex((m) => m.type === 'steps' && m.name === track);
  // (VOICE 1, 3, 5 and MOD X, the rows the arming moves; scrounge-keys below plays all twelve keys with nothing armed)
  const keys = [53, 57, 60, 62];
  const ev: Ev[] = [];
  let t = 0;
  for (const arm of [-1, at('VOICE 1'), at('VOICE 3'), -1]) {
    ev.push([t, 'arm', arm]);
    for (const n of keys) {
      ev.push([t, 'on', n], [t + 128 * 20, 'off', n]);
      t += 128 * 40;
    }
  }
  tests[name] = p;
  events[name] = ev;
  ends[name] = t;
}
// Scrounge's twelve keys with nothing armed (#1519), one at a time, each left to ring out. VOICE 2, VOICE 4 and MOD Y
// (keys 55, 59 and 64) drifted apart (rel. rms 0.19 to 0.46) while the C engine read a macro range's top end (255) one
// Q16 step short of 1: the voices' envelopes peaked a sample early, and their pitch envelopes ran 0.2 % low
{
  const name = 'scrounge-keys';
  const p = FM1_PRESETS.Scrounge();
  p.modules.push(...p.modules.splice(p.modules.findIndex((m) => m.type === 'scope'), 1));
  const ev: Ev[] = [];
  let t = 0;
  for (let n = 53; n <= 64; n++) {
    ev.push([t, 'on', n], [t + 128 * 20, 'off', n]);
    t += 128 * 40;
  }
  tests[name] = p;
  events[name] = ev;
  ends[name] = t;
}
// Elvira 2's lighter set (#858): each filter type (the second Selector's five behind `other`), the routing reversed, the
// reverb in place of the delay, OUCH's feedback and diode, the LFOs at audio rate, synced (LFO 2's phase turned by an LFO
// on TEMPO), LFO 2's S&H, and the voices' sequences on the transport (voice 1 droning; run, stop, run again)
const elviraKit = (name: string, rows: [string, number, string?][], ev: Ev[], end = 128 * 160): void => {
  const p = FM1_PRESETS['Elvira 2']();
  const card = p.assemblies!.find((a) => a.params.some((r) => r.label === 'lfo 2 mode'))!;
  for (const [label, v, head] of rows) {
    let h = '';
    const row = card.params.find((r) => {
      h = r.head ?? h;
      return r.label === label && (!head || h === head);
    })!;
    for (const t of [{ module: row.module, param: row.param }, ...(row.also ?? [])]) p.modules.find((m) => m.id === t.module)!.params[t.param] = v;
  }
  tests[name] = p;
  events[name] = ev;
  ends[name] = end;
};
const elviraKeys: Ev[] = [[0, 'on', 53], [128 * 20, 'on', 57], [128 * 90, 'off', 53], [128 * 100, 'off', 57]];
for (let k = 2; k <= 7; k++) elviraKit(`elvira-filter-${k}`, [['filter', k], ['reso', 0.6], ['lfo 1 → cutoff', 0.5], ['lfo 1 freq', 0.5]], elviraKeys);
for (let k = 1; k <= 5; k++) elviraKit(`elvira-other-${k}`, [['filter', 7], ['other', k], ['reso', 0.4], ['cutoff', 0.55]], elviraKeys);
elviraKit('elvira-routing-reverb', [['routing', 2], ['reverb', 2], ['size', 0.7], ['mix', 0.5], ['time', 1300], ['filter', 5]], elviraKeys, 128 * 300);
// (OUCH's loop and an audio-rate wave into the fold are kept gentle: a loop hot enough to run chaotic, or a square's edges
// folded hard, drift apart between the float and the Q16 engine past the tolerance, as #758's moving delay time does)
elviraKit('elvira-ouch', [['feedback', 0.4], ['diode', 0.5], ['bite', 2], ['choke', 3000], ['time', 1600], ['fdbk', 0.6]], elviraKeys, 128 * 300);
elviraKit('elvira-lfo-audio', [['lfo 2 freq', 0.85], ['lfo 2 wav', 0], ['lfo 2 → bite', 0.8], ['bite', 3], ['lfo 1 freq', 0.75], ['lfo 1 → cutoff', 0.4]], elviraKeys);
elviraKit('elvira-lfo-sync', [['lfo 2 sync', 2], ['lfo 2 wav', 0], ['lfo 2 → bite', 1], ['bite', 4], ['lfo 1 sync', 2], ['lfo 1 → cutoff', 0.6],
  ['lfo 2 freq', 0.7], ['lfo 1 freq', 0.1]], [[0, 'run', 0], ...elviraKeys], 128 * 200);
elviraKit('elvira-lfo-sh', [['lfo 2 mode', 2], ['lfo 2 freq', 0.5], ['lfo 2 → bite', 1], ['bite', 4]], elviraKeys);
elviraKit('elvira-seq', [['drone', 1, 'voice 1'], ['step 2', 0.25, 'seq 1'], ['step 3', -0.5, 'seq 1'], ['step 5', 0.58, 'seq 1'], ['length', 5, 'seq 1'],
  ['clock div', 3, 'seq 1'], ['order', 2, 'seq 1'], ['step 2', 0.42, 'seq 2'], ['clock div', 2, 'seq 2']],
  [[128 * 5, 'run', 0], [128 * 30, 'on', 55], [128 * 150, 'stop', 0], [128 * 170, 'off', 55], [128 * 190, 'run', 0]], 128 * 300);
for (const [cc, port] of [[2, 'breath'], [64, 'sustain'], [65, 'foot']] as const) {
  const name = `main-${port}`;
  tests[name] = make(name, (add, wire) => {
    const main = add('fm1', 0, 0), out = add('output', 0, 0, { level: 1 });
    wire(main, port, out, 'l');
  });
  events[name] = [[128, 'cc', cc, 63], [128 * 4, 'cc', cc, 127], [128 * 8, 'cc', cc, 0]];
  ends[name] = 128 * 12;
}
tests['acid'] = acid(); // also the protocol test's upload (golden.sh hands acid.m1p to proto_test)
// one card row for two filters' cutoff and resonance, a Selector's named positions (#357, #358): the page rows' extras in
// the device pages section (the engine plays it as any patch; panel_test.c turns its rows)
tests['card-rows'] = cardRows();

/**
 * A kit built the way patches were before poly assemblies (`voices`, the Main module's legato / priority / unit and its
 * spread / legato / jump / tol / drift outputs, the oscillator's drift), then loaded as the editor loads such a patch
 * (poly.ts migrateVoicing): a poly assembly with a Part module, Random modules. The conversion is part of what is checked.
 */
const makeOld = (name: string, b: Build, voices: number): Patch => {
  const p = emptyPatch(name);
  b(
    (type, x, y, params = {}, opts = {}) => {
      const m = addModule(p, DEFS[type], x, y);
      Object.assign(m.params, params);
      if (opts.map) Object.assign(m.map!, opts.map);
      if (opts.att) m.att = opts.att;
      return m.id;
    },
    (a, ap, b, bp) => void p.cables.push({ from: { module: a, port: ap }, to: { module: b, port: bp } }),
  );
  return withParts(p, voices);
};
const kit = (name: string, b: Build, voices = 1): void => {
  tests[name] = voices > 1 ? makeOld(name, b, voices) : make(name, b);
  if (voices > 1) events[name] = POLY_EVENTS;
};
/** the modules `ids` as a poly assembly with these settings (the rest of the patch plays the shared keyboard) */
// (the kits add a 'part' module where the allocator goes: it becomes a Voice allocator with these settings, Main's keys in,
// as an old patch's Part does on load; the binary the firmware gets has the Part back in its place, poly.ts deviceView)
const polyAsm = (p: Patch, ids: number[], cfg: Partial<PolyCfg>): void => {
  const alloc = p.modules.find((m) => ids.includes(m.id) && m.type === 'part')!;
  alloc.type = 'alloc';
  alloc.params = { ...defaultParams(DEFS.alloc), voices: cfg.parts ?? 4, assign: cfg.assign ?? 0, legato: cfg.legato ?? 0, priority: cfg.priority ?? 0, unison: cfg.unisonShare ? 2 : cfg.unison ? 1 : 0, stack: cfg.unisonParts ?? 0, steal: cfg.steal === false ? 0 : 1, channel: cfg.channel ?? 0, low: cfg.low ?? 0, high: cfg.high ?? 127 };
  fixMatrix(alloc, DEFS.alloc);
  const main = p.modules.find((m) => m.type === 'fm1')!;
  p.cables.push({ from: { module: main.id, port: 'keys' }, to: { module: alloc.id, port: 'keys' } });
  makeAssembly(p, ids, `poly ${ids.join(' ')}`).poly = cfg.flaws ? { flaws: cfg.flaws } : {};
};
// The Oscillator's analog shape (#673): every wave at analog 1 and the saw at 0.4, plain (left) and through a VCA (right);
// unison with sync; the FM path (pm, feedback); a high saw (E7, the band-limiting); four parts, each its own tolerances
for (const [wave, analog] of [[1, 1], [2, 1], [2, 0.4], [3, 1], [4, 1], [5, 1]]) {
  kit(`osc-analog-${wave}-${analog}`, (add, wire) => {
    const kb = add('fm1', 0, 0), out = add('output', 0, 0, { level: 0.5 });
    const o = add('osc', 0, 0, { wave, analog, pw: 0.3, level: 0.8 });
    const env = add('adsr', 0, 0, { a: 0.005, d: 0.3, s: 0.5, r: 0.3 }), vca = add('vca', 0, 0);
    wire(kb, 'pitch', o, 'pitch'); wire(o, 'out', out, 'l');
    wire(kb, 'gate', env, 'gate'); wire(o, 'out', vca, 'in'); wire(env, 'env', vca, 'cv'); wire(vca, 'out', out, 'r');
  });
}
kit('osc-analog-unison-sync', (add, wire) => {
  const kb = add('fm1', 0, 0), out = add('output', 0, 0, { level: 0.5 });
  const o = add('osc', 0, 0, { wave: 2, analog: 1, unison: 3, detune: 15, coarse: 7, level: 0.8 });
  const m = add('osc', 0, 0, { wave: 3, analog: 0.7, level: 1 });
  wire(kb, 'pitch', o, 'pitch'); wire(kb, 'pitch', m, 'pitch'); wire(m, 'out', o, 'sync');
  wire(o, 'out', out, 'l'); wire(m, 'out', out, 'r');
});
kit('osc-analog-fm', (add, wire) => {
  const kb = add('fm1', 0, 0), out = add('output', 0, 0, { level: 0.5 });
  const mod = add('osc', 0, 0, { wave: 0, coarse: 12, level: 0.3 });
  const o = add('osc', 0, 0, { wave: 2, analog: 1, pm: 1, level: 0.8 });
  const f = add('osc', 0, 0, { wave: 4, analog: 1, fb: 0.2, level: 0.8 });
  for (const x of [mod, o, f]) wire(kb, 'pitch', x, 'pitch');
  wire(mod, 'out', o, 'pm'); wire(o, 'out', out, 'l'); wire(f, 'out', out, 'r');
});
kit('osc-analog-high', (add, wire) => {
  const kb = add('fm1', 0, 0), out = add('output', 0, 0, { level: 0.5 });
  const o = add('osc', 0, 0, { wave: 2, analog: 1, level: 0.8 }), q = add('osc', 0, 0, { wave: 4, analog: 1, level: 0.8 });
  wire(kb, 'pitch', o, 'pitch'); wire(kb, 'pitch', q, 'pitch'); wire(o, 'out', out, 'l'); wire(q, 'out', out, 'r');
});
events['osc-analog-high'] = [[0, 'on', 100], [128 * 60, 'on', 88], [128 * 120, 'off', 88]];
// the top of the range: 0.19 to 0.45 of a turn a sample (C8 and above, coarse +24), where the dip's span wraps
kit('osc-analog-top', (add, wire) => {
  const kb = add('fm1', 0, 0), out = add('output', 0, 0, { level: 0.5 });
  const o = add('osc', 0, 0, { wave: 2, analog: 1, coarse: 24, level: 0.8 }), q = add('osc', 0, 0, { wave: 5, analog: 1, coarse: 12, level: 0.8 });
  wire(kb, 'pitch', o, 'pitch'); wire(kb, 'pitch', q, 'pitch'); wire(o, 'out', out, 'l'); wire(q, 'out', out, 'r');
});
events['osc-analog-top'] = [[0, 'on', 96], [128 * 40, 'on', 108], [128 * 80, 'on', 120], [128 * 120, 'off', 120]];
kit('osc-analog-parts', (add, wire) => {
  const kb = add('fm1', 0, 0), out = add('output', 0, 0, { level: 0.3 });
  const o = add('osc', 0, 0, { wave: 2, analog: 1, level: 0.6 }), q = add('osc', 0, 0, { wave: 3, analog: 1, pw: 0.5, level: 0.4 });
  const t = add('osc', 0, 0, { wave: 1, analog: 1, coarse: -12, level: 0.5 });
  const env = add('adsr', 0, 0, { a: 0.005, d: 0.3, s: 0.6, r: 0.2 }), vca = add('vca', 0, 0);
  const mix = add('mixer', 0, 0, { l1: 0.5, l2: 0.5, l3: 0.5 });
  for (const x of [o, q, t]) wire(kb, 'pitch', x, 'pitch');
  wire(o, 'out', mix, 'in1'); wire(q, 'out', mix, 'in2'); wire(t, 'out', mix, 'in3');
  wire(mix, 'out', vca, 'in'); wire(kb, 'gate', env, 'gate'); wire(env, 'env', vca, 'cv'); wire(vca, 'out', out, 'l');
}, 4);
// the start phase (#691, format 58): a gate's rising edge on sync restarts the cycle at 90 degrees, the sine at its peak;
// plain and unison (left, right), then the FM path and the analog shape (osc-phase-fm)
kit('osc-phase', (add, wire) => {
  const kb = add('fm1', 0, 0), out = add('output', 0, 0, { level: 0.5 });
  const o = add('osc', 0, 0, { wave: 0, phase: 90, level: 0.8 });
  const u = add('osc', 0, 0, { wave: 2, unison: 3, detune: 15, phase: 90, level: 0.8 });
  for (const x of [o, u]) { wire(kb, 'pitch', x, 'pitch'); wire(kb, 'gate', x, 'sync'); }
  wire(o, 'out', out, 'l'); wire(u, 'out', out, 'r');
});
kit('osc-phase-fm', (add, wire) => {
  const kb = add('fm1', 0, 0), out = add('output', 0, 0, { level: 0.5 });
  const mod = add('osc', 0, 0, { wave: 0, coarse: 12, phase: 90, level: 0.3 });
  const o = add('osc', 0, 0, { wave: 0, pm: 1, phase: 90, level: 0.8 });
  const a = add('osc', 0, 0, { wave: 2, analog: 1, phase: 90, level: 0.8 });
  for (const x of [mod, o, a]) { wire(kb, 'pitch', x, 'pitch'); wire(kb, 'gate', x, 'sync'); }
  wire(mod, 'out', o, 'pm'); wire(o, 'out', out, 'l'); wire(a, 'out', out, 'r');
});
for (const k of ['osc-phase', 'osc-phase-fm']) events[k] = [[0, 'on', 60], [128 * 30, 'off', 60], [128 * 40, 'on', 64], [128 * 70, 'off', 64], [128 * 80, 'on', 67], [128 * 120, 'off', 67]];
kit('random-held', (add, wire) => {
  const clock = add('lfo', 0, 0, { wave: 3, rate: 13, depth: 1 });
  const out = add('output', 0, 0);
  for (const port of ['l', 'r']) {
    const r = add('random', 0, 0);
    wire(clock, 'out', r, 'clock');
    wire(r, 'held', out, port);
  }
});
// the device compile pass (D-361, #801): the C engine plays the binary without the dead modules, this engine plays all of
// them. The LFO before the oscillator stays (the oscillator's analog tolerances and the Random module's seed come from
// their indices); the noise, the filter and the second Random after them go
kit('dead-modules', (add, wire) => {
  const kb = add('fm1', 0, 0), out = add('output', 0, 0, { level: 0.5 });
  add('lfo', 0, 0, { rate: 3 });
  const o = add('osc', 0, 0, { wave: 2, analog: 1, level: 0.8 });
  const env = add('adsr', 0, 0, { a: 0.005, d: 0.3, s: 0.5, r: 0.3 }), vca = add('vca', 0, 0);
  const clk = add('lfo', 0, 0, { wave: 3, rate: 13, depth: 1 }), rnd = add('random', 0, 0);
  const noise = add('noise', 0, 0), flt = add('filter', 0, 0);
  const lost = add('random', 0, 0);
  wire(kb, 'pitch', o, 'pitch'); wire(kb, 'gate', env, 'gate'); wire(o, 'out', vca, 'in'); wire(env, 'env', vca, 'cv');
  wire(vca, 'out', out, 'l'); wire(clk, 'out', rnd, 'clock'); wire(rnd, 'held', out, 'r');
  wire(noise, 'out', flt, 'in'); wire(clk, 'out', lost, 'clock');
});
// a saw hard left and a sine an octave up hard right (the 1.10 early check's T110 MONO L R): each side its own signal
kit('stereo-sides', (add, wire) => {
  const kb = add('fm1', 0, 0), out = add('output', 0, 0, { level: 0.5 });
  const saw = add('osc', 0, 0, { wave: 2, level: 0.8 }), sine = add('osc', 0, 0, { wave: 0, coarse: 12, level: 0.8 });
  const env = add('adsr', 0, 0, { a: 0.005, d: 0.3, s: 1, r: 0.3 });
  const vl = add('vca', 0, 0), vr = add('vca', 0, 0);
  wire(kb, 'pitch', saw, 'pitch'); wire(kb, 'pitch', sine, 'pitch'); wire(kb, 'gate', env, 'gate');
  wire(saw, 'out', vl, 'in'); wire(sine, 'out', vr, 'in'); wire(env, 'env', vl, 'cv'); wire(env, 'env', vr, 'cv');
  wire(vl, 'out', out, 'l'); wire(vr, 'out', out, 'r');
});
kit('waves', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const mix = add('mixer', 0, 0, { l1: 0.25, l2: 0.25, l3: 0.25, l4: 0.25 });
  const out = add('output', 0, 0);
  [0, 1, 2, 3].forEach((w, i) => {
    const o = add('osc', 0, 0, { wave: w, pw: 0.3, coarse: i * 3 - 12, fine: i * 7, level: 0.9 });
    wire(kb, 'pitch', o, 'pitch');
    wire(o, 'out', mix, `in${i + 1}`);
  });
  wire(mix, 'out', out, 'l');
});
kit('lfo-sh', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const sh = add('lfo', 0, 0, { wave: 4, rate: 9, depth: 0.8 });
  const tri = add('lfo', 0, 0, { wave: 1, rate: 2.5, depth: 0.6 });
  const osc = add('osc', 0, 0, { wave: 3, pw: 0.5, level: 0.8 }, { map: { p1: ['level'], p2: ['pw'] } });
  const sc = add('scale', 0, 0, { gain: 0.5, offset: 0.1 });
  const out = add('output', 0, 0);
  wire(kb, 'pitch', osc, 'pitch');
  wire(sh, 'out', osc, 'p2');
  wire(tri, 'out', sc, 'in');
  wire(sc, 'out', osc, 'p1');
  wire(osc, 'out', out, 'l');
});
const lfoKit = (name: string, slave: Record<string, number>, wireIn: (wire: (a: number, ap: string, b: number, bp: string) => void, clk: number, rst: number, lfo: number) => void): void =>
  kit(name, (add, wire) => {
    const kb = add('fm1', 0, 0);
    const clk = add('lfo', 0, 0, { wave: 3, rate: 50, depth: 1 });
    const rst = add('lfo', 0, 0, { wave: 3, rate: 1.7, depth: 1 });
    const lfo = add('lfo', 0, 0, { wave: 2, depth: 0.8, ...slave });
    const osc = add('osc', 0, 0, { wave: 3, pw: 0.5, level: 0.8 }, { map: { p1: ['level'], p2: ['pw'] } });
    const out = add('output', 0, 0);
    wire(kb, 'pitch', osc, 'pitch');
    wireIn(wire, clk, rst, lfo);
    wire(lfo, 'out', osc, 'p1');
    wire(osc, 'out', out, 'l');
  });
lfoKit('lfo-clk', { sync: 1, div: 2 }, (wire, clk, _r, lfo) => wire(clk, 'out', lfo, 'clk'));
lfoKit('lfo-clk-sh', { sync: 1, div: 4, wave: 4 }, (wire, clk, _r, lfo) => wire(clk, 'out', lfo, 'clk'));
lfoKit('lfo-bpm', { sync: 1, div: 6, bpm: 140 }, () => undefined);
lfoKit('lfo-reset', { rate: 5 }, (wire, _c, rst, lfo) => wire(rst, 'out', lfo, 'reset'));
// #351: the start phase, backward, the rate ranges and the synced speeds (cycles that end between clock ticks)
lfoKit('lfo-clk-x8', { sync: 1, div: 0, mult: 6, phase: 90 }, (wire, clk, _r, lfo) => wire(clk, 'out', lfo, 'clk'));
lfoKit('lfo-clk-x2-dotted', { sync: 1, div: 3, mult: 4, wave: 0, dir: 1, phase: 30 }, (wire, clk, _r, lfo) => wire(clk, 'out', lfo, 'clk'));
lfoKit('lfo-clk-div4', { sync: 1, div: 2, mult: 1, wave: 1, phase: 45 }, (wire, clk, _r, lfo) => wire(clk, 'out', lfo, 'clk'));
lfoKit('lfo-clk-x8-sh', { sync: 1, div: 1, mult: 6, wave: 4 }, (wire, clk, _r, lfo) => wire(clk, 'out', lfo, 'clk'));
lfoKit('lfo-bpm-x4', { sync: 1, div: 6, bpm: 140, mult: 5, wave: 3, dir: 1 }, () => undefined);
lfoKit('lfo-reset-phase', { rate: 5, wave: 0, phase: 90, dir: 1 }, (wire, _c, rst, lfo) => wire(rst, 'out', lfo, 'reset'));
lfoKit('lfo-fast-back', { rate: 20, range: 2, dir: 1, phase: 120 }, () => undefined);
lfoKit('lfo-slow', { rate: 30, range: 1, wave: 0, phase: 90 }, () => undefined);
// #956: `bpm` at TEMPO runs a synced LFO on the engine's clock (the transport stopped), its clk input left unread
lfoKit('lfo-tempo', { sync: 1, div: 1, bpm: 39, wave: 3 }, () => undefined);
lfoKit('lfo-tempo-clk', { sync: 1, div: 3, mult: 4, bpm: 39, wave: 4 }, (wire, clk, _r, lfo) => wire(clk, 'out', lfo, 'clk'));
kit('lfo-tempo-97', (add, wire) => {
  add('fm1', 0, 0, { tempo: 97 });
  const lfo = add('lfo', 0, 0, { wave: 1, sync: 1, div: 2, bpm: 39, depth: 0.8 });
  const out = add('output', 0, 0);
  wire(lfo, 'out', out, 'l');
  wire(lfo, 'pulse', out, 'r');
});
// The slow endpoint is amplified after removing its DC offset, so a stalled phase cannot pass as a flat wave.
for (const [wide, back, shape] of [[.0008, 0, -1], [55, 0, -1], [55, 1, .3], [80, 0, -1]]) {
  const name = `lfo-wide-${wide}-${back}`;
  tests[name] = make(name, (add, wire) => {
    const lfo = add('lfo', 0, 0, { wave: 2, range: 3, wide, dir: back });
    const out = add('output', 0, 0, { level: 1 });
    if (shape >= 0) {
      const source = add('const', 0, 0, { value: shape });
      wire(source, 'out', lfo, 'shape');
      wire(lfo, 'pulse', out, 'r');
    }
    let source = lfo;
    for (let i = 0; wide < .001 && i < 4; i++) {
      const gain = add('scale', 0, 0, { gain: 4, offset: i === 0 ? 4 : 0 });
      wire(source, 'out', gain, 'in'); source = gain;
    }
    wire(source, 'out', out, 'l');
  });
}
lfoKit('lfo-wide-sync', { range: 3, wide: 55, sync: 1, div: 6 }, (wire, clk, _r, lfo) => wire(clk, 'out', lfo, 'clk'));
lfoKit('lfo-wide-reset', { range: 3, wide: 8, wave: 0, phase: 90 }, (wire, _c, rst, lfo) => wire(rst, 'out', lfo, 'reset'));
// #518: the random wave (free with the wave picked once a block, synced to the clock, restarted by reset, backward)
lfoKit('lfo-random', { wave: 5, rate: 7 }, () => undefined);
lfoKit('lfo-random-clk', { sync: 1, div: 4, wave: 5 }, (wire, clk, _r, lfo) => wire(clk, 'out', lfo, 'clk'));
lfoKit('lfo-random-reset', { rate: 3, wave: 5, dir: 1 }, (wire, _c, rst, lfo) => wire(rst, 'out', lfo, 'reset'));
// the Shift register (#438): a locked 5-step loop read by its dac (an oscillator's pitch) and gate, a random one (flip 0.5,
// a 3-bit dac) restarted by the keyboard's gate, and one shifting in a slow square (in patched, a Rungler-like stream)
kit('shreg-loop', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const clk = add('lfo', 0, 0, { wave: 3, rate: 11, depth: 1 });
  const sr = add('shreg', 0, 0, { len: 5, flip: 0, bits: 8 });
  const osc = add('osc', 0, 0, { wave: 0, level: 0.6 });
  const out = add('output', 0, 0, { level: 0.8 });
  wire(clk, 'out', sr, 'clock');
  wire(kb, 'pitch', osc, 'pitch');
  wire(sr, 'dac', osc, 'pitch');
  wire(osc, 'out', out, 'l');
  wire(sr, 'gate', out, 'r');
});
kit('shreg-flip', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const clk = add('lfo', 0, 0, { wave: 3, rate: 17, depth: 1 });
  const sr = add('shreg', 0, 0, { len: 8, flip: 0.5, bits: 3 });
  const mix = add('mixer', 0, 0, { l1: 0.5, l2: 0.25, l3: 0.25, l4: 0 });
  const out = add('output', 0, 0, { level: 0.8 });
  wire(clk, 'out', sr, 'clock');
  wire(kb, 'gate', sr, 'reset');
  wire(sr, 'dac', out, 'l');
  wire(sr, 's1', mix, 'in1');
  wire(sr, 's4', mix, 'in2');
  wire(sr, 's8', mix, 'in3');
  wire(mix, 'out', out, 'r');
});
kit('shreg-data', (add, wire) => {
  const clk = add('lfo', 0, 0, { wave: 3, rate: 23, depth: 1 });
  const data = add('lfo', 0, 0, { wave: 3, rate: 3.7, depth: 1 });
  const rst = add('lfo', 0, 0, { wave: 3, rate: 0.9, depth: 1 });
  const flip = add('lfo', 0, 0, { wave: 1, rate: 1.3, depth: 1 });
  const sr = add('shreg', 0, 0, { len: 3, flip: 0.2, bits: 6 }, { map: { p1: ['flip', 'bits'] } });
  const out = add('output', 0, 0, { level: 0.8 });
  wire(clk, 'out', sr, 'clock');
  wire(data, 'out', sr, 'in');
  wire(rst, 'out', sr, 'reset');
  wire(flip, 'out', sr, 'p1');
  wire(sr, 'dac', out, 'l');
  wire(sr, 's6', out, 'r');
});
// the Comparator (#438): a sine against a slow triangle with hysteresis (gt, trig), and a saw against a threshold moved
// through p1 (lt)
kit('comp-hyst', (add, wire) => {
  const a = add('lfo', 0, 0, { wave: 0, rate: 7, depth: 1 });
  const b = add('lfo', 0, 0, { wave: 1, rate: 0.6, depth: 0.5 });
  const cmp = add('comp', 0, 0, { thresh: 0.1, hyst: 0.15 });
  const mix = add('mixer', 0, 0, { l1: 0.5, l2: 0.5, l3: 0, l4: 0 });
  const out = add('output', 0, 0, { level: 0.8 });
  wire(a, 'out', cmp, 'a');
  wire(b, 'out', cmp, 'b');
  wire(cmp, 'gt', out, 'l');
  wire(cmp, 'trig', mix, 'in1');
  wire(cmp, 'lt', mix, 'in2');
  wire(mix, 'out', out, 'r');
});
kit('comp-thresh', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const saw = add('lfo', 0, 0, { wave: 2, rate: 5, depth: 1 });
  const mod = add('lfo', 0, 0, { wave: 0, rate: 0.8, depth: 1 });
  const cmp = add('comp', 0, 0, { thresh: -0.2, hyst: 0 }, { map: { p1: ['thresh'] } });
  const osc = add('osc', 0, 0, { wave: 2, level: 0.7 });
  const vca = add('vca', 0, 0);
  const out = add('output', 0, 0, { level: 0.8 });
  wire(saw, 'out', cmp, 'a');
  wire(mod, 'out', cmp, 'p1');
  wire(kb, 'pitch', osc, 'pitch');
  wire(osc, 'out', vca, 'in');
  wire(cmp, 'lt', vca, 'cv');
  wire(vca, 'out', out, 'l');
  wire(cmp, 'gt', out, 'r');
});
// Low pass gate (#1018, ported from KITTEN RACK's kr-lpg kits): struck by a square LFO in combo, opened by a slow
// triangle in lp; vca struck at 9 Hz; resonance in combo struck and in lp swept by cv (the peak rings as it closes)
kit('lpg-strike', (add, wire) => {
  const clock = add('lfo', 0, 0, { wave: 3, rate: 6, depth: 1 }), slow = add('lfo', 0, 0, { wave: 1, rate: 1.3, depth: 1 });
  const osc = add('osc', 0, 0, { wave: 2, coarse: -12, level: 0.8 });
  const a = add('lpg', 0, 0, { mode: 0, decay: 0.3 }), b = add('lpg', 0, 0, { mode: 1, decay: 0.8, offset: 0.1 });
  const out = add('output', 0, 0);
  wire(clock, 'out', a, 'strike'); wire(osc, 'out', a, 'in'); wire(osc, 'out', b, 'in'); wire(slow, 'out', b, 'cv');
  wire(a, 'out', out, 'l'); wire(b, 'out', out, 'r');
});
kit('lpg-vca', (add, wire) => {
  const clock = add('lfo', 0, 0, { wave: 3, rate: 9, depth: 1 }), osc = add('osc', 0, 0, { wave: 0, level: 0.8 });
  const a = add('lpg', 0, 0, { mode: 2, decay: 0.15, level: 1.5 }), out = add('output', 0, 0);
  wire(clock, 'out', a, 'strike'); wire(osc, 'out', a, 'in'); wire(a, 'out', out, 'l');
});
kit('lpg-res', (add, wire) => {
  const clock = add('lfo', 0, 0, { wave: 3, rate: 4, depth: 1 }), slow = add('lfo', 0, 0, { wave: 0, rate: 0.7, depth: 1 });
  const osc = add('osc', 0, 0, { wave: 2, coarse: -12, level: 0.8 });
  const a = add('lpg', 0, 0, { mode: 0, decay: 0.6, res: 1 }), b = add('lpg', 0, 0, { mode: 1, decay: 0.5, res: 0.6 }, { map: { p1: ['offset'] } });
  const out = add('output', 0, 0);
  wire(clock, 'out', a, 'strike'); wire(osc, 'out', a, 'in'); wire(osc, 'out', b, 'in'); wire(slow, 'out', b, 'cv'); wire(slow, 'out', b, 'p1');
  wire(a, 'out', out, 'l'); wire(b, 'out', out, 'r');
});
for (const k of ['lpg-strike', 'lpg-vca', 'lpg-res']) ends[k] = 128 * 600;
// Euclid (#1018, ported from KITTEN RACK's euclid): on a square LFO's edges, reset by a slower one, one Euclid's hits and
// rotation moved through p1, accents; then on the engine's clock (no cable in clock) at three rates, through a stop and a
// start, a reset from another Euclid's rests, and MIDI clock (ticks several to a block)
kit('euclid-clock', (add, wire) => {
  const clock = add('lfo', 0, 0, { wave: 3, rate: 8, depth: 1 }), rst = add('lfo', 0, 0, { wave: 3, rate: 0.37, depth: 1 });
  const slow = add('lfo', 0, 0, { wave: 1, rate: 0.6, depth: 1 });
  const a = add('euclid', 0, 0, { steps: 8, hits: 3, rotate: 2, accent: 1 });
  const b = add('euclid', 0, 0, { steps: 13, hits: 5, accent: 2 }, { map: { p1: ['hits', 'rotate'] } });
  const env = add('adsr', 0, 0, { a: 0.001, d: 0.08, s: 0, r: 0.03 }), osc = add('osc', 0, 0, { wave: 1, level: 0.7 }), vca = add('vca', 0, 0);
  const mix = add('mixer', 0, 0, { l1: 0.6, l2: 0.3, l3: 0.9, l4: 0.5 }), out = add('output', 0, 0, { level: 0.7 });
  wire(clock, 'out', a, 'clock'); wire(clock, 'out', b, 'clock'); wire(rst, 'out', a, 'reset'); wire(slow, 'out', b, 'p1');
  wire(a, 'trig', env, 'gate'); wire(osc, 'out', vca, 'in'); wire(env, 'env', vca, 'cv'); wire(vca, 'out', out, 'l');
  wire(b, 'trig', mix, 'in1'); wire(b, 'off', mix, 'in2'); wire(b, 'accent', mix, 'in3'); wire(a, 'accent', mix, 'in4'); wire(mix, 'out', out, 'r');
});
ends['euclid-clock'] = 128 * 900;
kit('euclid-tempo', (add, wire) => {
  add('fm1', 0, 0, { tempo: 140 });
  const a = add('euclid', 0, 0, { steps: 16, hits: 7, accent: 3, rate: 4 }), b = add('euclid', 0, 0, { steps: 5, hits: 2, rate: 3 });
  const c = add('euclid', 0, 0, { steps: 4, hits: 4, rotate: 1, accent: 2, rate: 0 });
  const ml = add('mixer', 0, 0, { l1: 0.6, l2: 0.3, l3: 0.4, l4: 0 }), mr = add('mixer', 0, 0, { l1: 0.5, l2: 0.4, l3: 0.3, l4: 0.2 });
  const out = add('output', 0, 0, { level: 0.7 });
  wire(b, 'off', a, 'reset');
  wire(a, 'trig', ml, 'in1'); wire(a, 'off', ml, 'in2'); wire(a, 'accent', ml, 'in3'); wire(ml, 'out', out, 'l');
  wire(b, 'trig', mr, 'in1'); wire(c, 'trig', mr, 'in2'); wire(c, 'accent', mr, 'in3'); wire(c, 'off', mr, 'in4'); wire(mr, 'out', out, 'r');
});
{
  const ev: Ev[] = [[128 * 5, 'run', 0], [128 * 300, 'stop', 0], [128 * 340, 'run', 0], [128 * 500, 'ext', 0]];
  for (let t = 0; t < 150; t++) ev.push([128 * 500 + 900 * t - (t % 10 === 4 ? 900 : 0), 'tick', 0]); // (every tenth with the one before: two in a block)
  ev.push([128 * 500 + 900 * 150 + 200, 'int', 0]);
  events['euclid-tempo'] = ev;
  ends['euclid-tempo'] = 128 * 500 + 900 * 150 + 128 * 100;
}
// EQ (#1107): three bands in a row on noise (low shelf boost, bell cut, high shelf boost); the extremes in a row (a low
// shelf cut at 10 Hz, a high shelf boost and a narrow bell boost at the top of the band); a saw through a resonant low
// pass, and through a high pass at 10 Hz, a notch and a high pass high up; then freq and gain swept through the pins
// over the whole range, and the shape and q switched and moved through them (the coefficients' ramps)
kit('eq-shelves', (add, wire) => {
  const nz = add('noise', 0, 0, { level: 0.3 });
  const a = add('eq', 0, 0, { shape: 0, freq: 120, gain: 12, q: 0.707 }), b = add('eq', 0, 0, { shape: 1, freq: 2500, gain: -9, q: 3 });
  const c = add('eq', 0, 0, { shape: 2, freq: 8000, gain: 6, q: 0.707 });
  const d = add('eq', 0, 0, { shape: 0, freq: 10, gain: -15, q: 0.3 }), e = add('eq', 0, 0, { shape: 2, freq: 22000, gain: 18, q: 1 });
  const f = add('eq', 0, 0, { shape: 1, freq: 21000, gain: 18, q: 10 });
  const out = add('output', 0, 0, { level: 0.5 });
  wire(nz, 'out', a, 'in'); wire(a, 'out', b, 'in'); wire(b, 'out', c, 'in'); wire(c, 'out', out, 'l');
  wire(nz, 'out', d, 'in'); wire(d, 'out', e, 'in'); wire(e, 'out', f, 'in'); wire(f, 'out', out, 'r');
});
kit('eq-filters', (add, wire) => {
  const osc = add('osc', 0, 0, { wave: 2, coarse: -12, level: 0.8 });
  const a = add('eq', 0, 0, { shape: 3, freq: 3000, q: 6 }), b = add('eq', 0, 0, { shape: 3, freq: 10, q: 10 });
  const c = add('eq', 0, 0, { shape: 4, freq: 10, q: 10 }), d = add('eq', 0, 0, { shape: 5, freq: 1000, q: 0.5 });
  const e = add('eq', 0, 0, { shape: 4, freq: 20000, q: 0.707 });
  const mix = add('mixer', 0, 0, { l1: 0.6, l2: 0.6, l3: 0, l4: 0 }), out = add('output', 0, 0, { level: 0.5 });
  wire(osc, 'out', a, 'in'); wire(osc, 'out', b, 'in'); wire(a, 'out', mix, 'in1'); wire(b, 'out', mix, 'in2'); wire(mix, 'out', out, 'l');
  wire(osc, 'out', c, 'in'); wire(c, 'out', d, 'in'); wire(d, 'out', e, 'in'); wire(e, 'out', out, 'r');
});
kit('eq-sweep', (add, wire) => {
  const nz = add('noise', 0, 0, { level: 0.3 });
  const slow = add('lfo', 0, 0, { wave: 0, rate: 0.4, depth: 1 }), tri = add('lfo', 0, 0, { wave: 1, rate: 1.1, depth: 1 });
  const sq = add('lfo', 0, 0, { wave: 3, rate: 2, depth: 1 });
  const a = add('eq', 0, 0, { shape: 1, freq: 500, gain: 6, q: 4 }, { map: { p1: ['freq'], p2: ['gain'] } });
  const b = add('eq', 0, 0, { shape: 2, freq: 3000, gain: 12, q: 0.707 }, { map: { p1: ['shape'], p2: ['q', 'freq'] } });
  const out = add('output', 0, 0, { level: 0.5 });
  wire(nz, 'out', a, 'in'); wire(slow, 'out', a, 'p1'); wire(tri, 'out', a, 'p2'); wire(a, 'out', out, 'l');
  wire(nz, 'out', b, 'in'); wire(sq, 'out', b, 'p1'); wire(tri, 'out', b, 'p2'); wire(b, 'out', out, 'r');
});
for (const k of ['eq-shelves', 'eq-filters', 'eq-sweep']) ends[k] = 128 * 600;
// Note Out (D-1271): it sounds nothing in either engine (the FM-1 sends MIDI, tools/note_out_test.sh checks that). Two of
// them, one with vel and its channel and note moved through the pins, beside a keyed voice whose gate one of them shares:
// the patch (format 73) plays the same in both engines, the Note Outs taking nothing from the sound
kit('note-out', (add, wire) => {
  const kb = add('fm1', 0, 0), out = add('output', 0, 0, { level: 0.5 });
  const o = add('osc', 0, 0, { wave: 2, level: 0.8 }), env = add('adsr', 0, 0, { a: 0.005, d: 0.2, s: 0.5, r: 0.2 }), vca = add('vca', 0, 0);
  const sq = add('lfo', 0, 0, { wave: 3, rate: 9, depth: 1 }), tri = add('lfo', 0, 0, { wave: 1, rate: 1.3, depth: 1 });
  const a = add('nout', 0, 0), b = add('nout', 0, 0, { send: 0, channel: 10, note: 42 }, { map: { p1: ['note'], p2: ['channel'] } });
  wire(kb, 'pitch', o, 'pitch'); wire(kb, 'gate', env, 'gate'); wire(o, 'out', vca, 'in'); wire(env, 'env', vca, 'cv');
  wire(vca, 'out', out, 'l'); wire(kb, 'gate', a, 'gate'); wire(sq, 'out', b, 'gate'); wire(tri, 'out', b, 'vel');
  wire(tri, 'out', b, 'p1'); wire(sq, 'out', b, 'p2'); wire(sq, 'out', out, 'r');
});
// Speak (#1553): the klatt voice's synth (saw and noise through the nasal crossfade and three formant filters into l; the
// frication band pass, the unfiltered noise, busy and word into r) played by a Speak. speak-phrase: a sentence in words
// with every vowel kind, nasals, a liquid, a fricative and stops, the gate let go early (the phrase plays to its end);
// speak-cons-1 / -2: the other consonants at rate 1.5 and inton 8, phrase 1 and 2 of one module's data, each triggered
// twice; speak-hold: "hello" with the gate held past its end (the last vowel holds), let go, triggered again while it
// releases, its rate moved by an LFO through p1; speak-words: mode word, a word a gate, one held, past the last word
const speakKit = (name: string, phrase: string | undefined, params: Record<string, number>, ev: Ev[], end: number, pin = false): void => {
  kit(name, (add, wire) => {
    const kb = add('fm1', 0, 0), out = add('output', 0, 0, { level: 0.5 });
    const sp = add('speak', 0, 0, params, pin ? { map: { p1: ['rate'], p2: [] } } : {});
    const m = add('math', 0, 0), o = add('osc', 0, 0, { wave: 2, coarse: -12, level: 1 }), nz = add('noise', 0, 0, { level: 1 });
    const [av, ah, af, ab] = [0, 1, 2, 3].map(() => add('vca', 0, 0));
    const mx = add('mixer', 0, 0, { l1: 0.25, l2: 0.25, l3: 0, l4: 0 }), xf = add('xfade', 0, 0, { mix: 0 });
    const np = add('filter', 0, 0, { cutoff: 270, res: 0.7 }), nzr = add('filter', 0, 0, { cutoff: 450, res: 0.5 });
    const f = [0.85, 0.9, 0.9].map((res) => add('filter', 0, 0, { cutoff: 1000, cvamt: 1, res }));
    const ffr = add('filter', 0, 0, { cutoff: 1000, cvamt: 1, res: 0.75 }), mo = add('mixer', 0, 0, { l1: 0.3, l2: 0.15, l3: 0.05, l4: 0.05 });
    wire(kb, 'gate', sp, 'gate'); wire(kb, 'pitch', m, 'a'); wire(sp, 'pitch', m, 'b'); wire(m, 'add', o, 'pitch');
    wire(o, 'out', av, 'in');
    for (const v of [ah, af, ab]) wire(nz, 'out', v, 'in');
    wire(sp, 'av', av, 'cv'); wire(sp, 'ah', ah, 'cv'); wire(sp, 'af', af, 'cv'); wire(sp, 'ab', ab, 'cv');
    wire(av, 'out', mx, 'in1'); wire(ah, 'out', mx, 'in2'); wire(mx, 'out', xf, 'a'); wire(mx, 'out', np, 'in');
    wire(np, 'lp12', nzr, 'in'); wire(nzr, 'notch', xf, 'b'); wire(sp, 'an', xf, 'pos'); wire(xf, 'out', f[0], 'in');
    f.forEach((x, k) => wire(sp, `f${k + 1}`, x, 'cv'));
    wire(f[0], 'lp12', f[1], 'in'); wire(f[1], 'lp12', f[2], 'in'); wire(f[2], 'lp12', out, 'l');
    wire(af, 'out', ffr, 'in'); wire(sp, 'ff', ffr, 'cv'); wire(ffr, 'bp', mo, 'in1'); wire(ab, 'out', mo, 'in2');
    wire(sp, 'busy', mo, 'in3'); wire(sp, 'word', mo, 'in4'); wire(mo, 'out', out, 'r');
    if (pin) wire(add('lfo', 0, 0, { wave: 1, rate: 0.7, depth: 1 }), 'out', sp, 'p1');
  });
  events[name] = ev;
  ends[name] = end;
  if (phrase) for (const m of tests[name].modules) if (m.type === 'speak') m.phrase = phrase;
};
speakKit('speak-phrase', '{M AY1} {N EY1 M} {IH0 Z} {M AE1 T R IY0 OW1 SH K AH0} .', {}, [[0, 'on', 48], [128 * 40, 'off', 48]], 128 * 800);
const SPEAK_CONS = 'TH IH1 NG K , B IY1 G . CH AH1 JH D ER1 V | P UH1 SH F AO1 R W ER1 D , Y UW1 Z AW1 T DH OY1 ZH';
for (const k of [1, 2])
  speakKit(`speak-cons-${k}`, SPEAK_CONS, { phrase: k, rate: 1.5, inton: 8 }, [[0, 'on', 48], [128 * 30, 'off', 48], [128 * 450, 'on', 50], [128 * 470, 'off', 50]], 128 * 750);
speakKit('speak-hold', undefined, {}, [[0, 'on', 48], [128 * 500, 'off', 48], [128 * 505, 'on', 52], [128 * 600, 'off', 52]], 128 * 800, true);
speakKit('speak-words', '{S IY1} {Y UW1} , {L EY1 T ER0} | {N OW1}', { mode: 1 }, [[0, 'on', 48], [128 * 10, 'off', 48], [128 * 100, 'on', 50],
  [128 * 110, 'off', 50], [128 * 200, 'on', 52], [128 * 330, 'off', 52], [128 * 360, 'on', 53], [128 * 370, 'off', 53]], 128 * 500);
// The Sampler (D-1612): integers in both engines, so with Main's pitch and gate (the same Q16 steps in both) they give the
// same samples. The keys play the looped tone (left: its loop while held, the release point when let go) and the hit a
// fifth up (right); the second note moves the pitch while the gate is held
kit('sampler-keys', (add, wire) => {
  const kb = add('fm1', 0, 0), out = add('output', 0, 0, { level: 1 });
  const a = add('sampler', 0, 0, { sample: 1, level: 1 }), b = add('sampler', 0, 0, { sample: 2, tune: 7, level: 0.7 });
  wire(kb, 'pitch', a, 'pitch'); wire(kb, 'gate', a, 'gate'); wire(kb, 'pitch', b, 'pitch'); wire(kb, 'gate', b, 'gate');
  wire(a, 'out', out, 'l'); wire(b, 'out', out, 'r');
});
// tune and level through the pins from LFOs (the rate moving within a note, every SAMPLER_SPAN samples), a fast square
// LFO retriggering the hit, and the pad's loop that ends at its last frame, played six octaves up: held to the fastest rate
kit('sampler-mod', (add, wire) => {
  const kb = add('fm1', 0, 0), out = add('output', 0, 0, { level: 1 });
  const vib = add('lfo', 0, 0, { wave: 0, rate: 5.5, depth: 1 }), sq = add('lfo', 0, 0, { wave: 3, rate: 7, depth: 1 });
  const a = add('sampler', 0, 0, { sample: 1, level: 0.9 }, { map: { p1: ['tune'], p2: ['level'] } });
  const b = add('sampler', 0, 0, { sample: 2, level: 0.8 }), c = add('sampler', 0, 0, { sample: 3, tune: 24, level: 0.5 });
  const hi = add('const', 0, 0, { value: 4 });
  wire(kb, 'pitch', a, 'pitch'); wire(kb, 'gate', a, 'gate'); wire(vib, 'out', a, 'p1'); wire(sq, 'out', a, 'p2');
  wire(sq, 'out', b, 'gate'); wire(hi, 'out', c, 'pitch'); wire(kb, 'gate', c, 'gate');
  wire(a, 'out', out, 'l'); wire(b, 'out', out, 'r'); wire(c, 'out', out, 'r');
});
// the pad's loop with the release off: it keeps looping after the gate falls, until a new gate starts it again
kit('sampler-hold', (add, wire) => {
  const kb = add('fm1', 0, 0), out = add('output', 0, 0, { level: 1 }), a = add('sampler', 0, 0, { sample: 3, level: 1 });
  wire(kb, 'pitch', a, 'pitch'); wire(kb, 'gate', a, 'gate'); wire(a, 'out', out, 'l');
});
events['sampler-hold'] = [[0, 'on', 72], [128 * 20, 'off', 72], [128 * 120, 'on', 48], [128 * 130, 'off', 48]];
ends['sampler-hold'] = 128 * 300;
// four voices of the looped tone, the chord and stealing of POLY_EVENTS
kit('sampler-poly', (add, wire) => {
  const kb = add('fm1', 0, 0), out = add('output', 0, 0, { level: 0.5 });
  const a = add('sampler', 0, 0, { sample: 1, level: 1 });
  wire(kb, 'pitch', a, 'pitch'); wire(kb, 'gate', a, 'gate'); wire(a, 'out', out, 'l');
}, 4);
// the half-rate tone (D-1623): played from the keys at its pitch (left), and six octaves up through tune and a high pitch,
// held to its fastest rate, half the usual sample's (right)
kit('sampler-half', (add, wire) => {
  const kb = add('fm1', 0, 0), out = add('output', 0, 0, { level: 1 }), hi = add('const', 0, 0, { value: 4 });
  const a = add('sampler', 0, 0, { sample: 4, level: 1 }), b = add('sampler', 0, 0, { sample: 4, tune: 24, level: 0.6 });
  wire(kb, 'pitch', a, 'pitch'); wire(kb, 'gate', a, 'gate'); wire(hi, 'out', b, 'pitch'); wire(kb, 'gate', b, 'gate');
  wire(a, 'out', out, 'l'); wire(b, 'out', out, 'r');
});
// modulation scaling (#526): the Range module (a curve, unclamped past its input range; clamped and inverted), its curve
// moved through p1; a depth past 1 (up to 2) on both pins; a bipolar macro range next to a plain one
kit('range-curve', (add, wire) => {
  const a = add('lfo', 0, 0, { wave: 0, rate: 3, depth: 1 });
  const b = add('lfo', 0, 0, { wave: 1, rate: 2.2, depth: 1 });
  const r1 = add('range', 0, 0, { inlo: -0.5, inhi: 0.5, outlo: -0.4, outhi: 0.6, curve: 0.7, clamp: 0 });
  const r2 = add('range', 0, 0, { inlo: -0.8, inhi: 0.6, outlo: 0.7, outhi: -0.9, curve: -0.6, clamp: 1 });
  const out = add('output', 0, 0, { level: 0.6 });
  wire(a, 'out', r1, 'in');
  wire(b, 'out', r2, 'in');
  wire(r1, 'out', out, 'l');
  wire(r2, 'out', out, 'r');
});
kit('range-pitch', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const lfo = add('lfo', 0, 0, { wave: 1, rate: 1.5, depth: 1 });
  const mod = add('lfo', 0, 0, { wave: 0, rate: 0.7, depth: 1 });
  const r = add('range', 0, 0, { inlo: -1, inhi: 1, outlo: -0.25, outhi: 1, curve: 0.3, clamp: 0 }, { map: { p1: ['curve'] } });
  const sum = add('mixer', 0, 0, { l1: 1, l2: 1, l3: 0, l4: 0 });
  const osc = add('osc', 0, 0, { wave: 2, level: 0.6 });
  const vca = add('vca', 0, 0);
  const env = add('adsr', 0, 0, { a: 0.005, d: 0.2, s: 0.7, r: 0.2 });
  const out = add('output', 0, 0, { level: 0.8 });
  wire(lfo, 'out', r, 'in');
  wire(mod, 'out', r, 'p1');
  wire(kb, 'pitch', sum, 'in1');
  wire(r, 'out', sum, 'in2');
  wire(sum, 'out', osc, 'pitch');
  wire(kb, 'gate', env, 'gate');
  wire(osc, 'out', vca, 'in');
  wire(env, 'env', vca, 'cv');
  wire(vca, 'out', out, 'l');
  wire(r, 'out', out, 'r');
});
kit('depth-2', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const lfo = add('lfo', 0, 0, { wave: 0, rate: 2, depth: 0.8 });
  const env = add('adsr', 0, 0, { a: 0.01, d: 0.3, s: 0.3, r: 0.2 });
  const osc = add('osc', 0, 0, { wave: 3, pw: 0.5, level: 0.6 }, { map: { p1: ['pw'] }, att: [-1.75, 1] });
  const flt = add('filter', 0, 0, { cutoff: 300, res: 0.3 }, { map: { p1: ['cutoff'], p2: ['res'] }, att: [1.9, 0.4] });
  const vca = add('vca', 0, 0);
  const out = add('output', 0, 0, { level: 0.8 });
  wire(kb, 'pitch', osc, 'pitch');
  wire(kb, 'gate', env, 'gate');
  wire(lfo, 'out', osc, 'p1');
  wire(env, 'env', flt, 'p1');
  wire(lfo, 'out', flt, 'p2');
  wire(osc, 'out', flt, 'in');
  wire(flt, 'lp24', vca, 'in');
  wire(env, 'env', vca, 'cv');
  wire(vca, 'out', out, 'l');
});
kit('range-bipolar', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const lfo = add('lfo', 0, 0, { wave: 0, rate: 1.3, depth: 1 });
  const env = add('adsr', 0, 0, { a: 0.3, d: 0.4, s: 0.5, r: 0.3 });
  const osc = add('osc', 0, 0, { wave: 2, level: 0.6 });
  const flt = add('filter', 0, 0, { cutoff: 1000, res: 0.4 }, { map: { p1: ['cutoff'], p2: ['res'] }, att: [1, 1.5] });
  const vca = add('vca', 0, 0);
  const out = add('output', 0, 0, { level: 0.8 });
  wire(kb, 'pitch', osc, 'pitch');
  wire(kb, 'gate', env, 'gate');
  wire(lfo, 'out', flt, 'p1');
  wire(env, 'env', flt, 'p2');
  wire(osc, 'out', flt, 'in');
  wire(flt, 'lp24', vca, 'in');
  wire(env, 'env', vca, 'cv');
  wire(vca, 'out', out, 'l');
});
{
  const m = tests['range-bipolar'].modules.find((x) => x.type === 'filter')!;
  m.range = { p1: { cutoff: [0.2, 0.75, 1] }, p2: { res: [0.1, 0.6] } };
}
// the Matrix (#525): two oscillators and a noise into four outputs, pins of both signs, an empty input and an output read
// twice; a pin moved by an LFO through p1; the matrix routing control voltage (an LFO and an envelope into a pitch and a
// cutoff)
kit('matrix-audio', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const a = add('osc', 0, 0, { wave: 2, level: 0.6 });
  const b = add('osc', 0, 0, { wave: 0, level: 0.7, coarse: 7 });
  const nz = add('noise', 0, 0, { level: 0.3 });
  const lfo = add('lfo', 0, 0, { wave: 1, rate: 1.7, depth: 1 });
  const m = add('matrix', 0, 0, { i1o1: 0.5, i2o1: -0.75, i3o1: 0.2, i1o2: -0.3, i2o2: 0.6, i4o2: 1, i3o3: 1, i1o4: 0.125, i2o4: 0.25, i3o4: -0.5 }, { map: { p1: ['i2o2', 'i1o4'] }, att: [0.8, 0] });
  const mix = add('mixer', 0, 0, { l1: 0.5, l2: 0.5, l3: 0.4, l4: 0 });
  const out = add('output', 0, 0, { level: 0.7 });
  wire(kb, 'pitch', a, 'pitch');
  wire(kb, 'pitch', b, 'pitch');
  wire(a, 'out', m, 'in1');
  wire(b, 'out', m, 'in2');
  wire(nz, 'out', m, 'in3');
  wire(lfo, 'out', m, 'p1');
  wire(m, 'out1', out, 'l');
  wire(m, 'out2', mix, 'in1');
  wire(m, 'out3', mix, 'in2');
  wire(m, 'out4', mix, 'in3');
  wire(m, 'out2', mix, 'in4');
  wire(mix, 'out', out, 'r');
});
kit('matrix-cv', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const lfo = add('lfo', 0, 0, { wave: 0, rate: 4, depth: 1 });
  const env = add('adsr', 0, 0, { a: 0.02, d: 0.3, s: 0.4, r: 0.2 });
  const m = add('matrix', 0, 0, { i1o1: 1, i2o1: 0.1, i3o2: 1, i2o2: 0.5, i1o3: -1 });
  const sum = add('mixer', 0, 0, { l1: 1, l2: 0.25, l3: 0, l4: 0 });
  const osc = add('osc', 0, 0, { wave: 2, level: 0.6 });
  const flt = add('filter', 0, 0, { cutoff: 600, res: 0.5 }, { map: { p1: ['cutoff'] }, att: [0.6, 0] });
  const vca = add('vca', 0, 0);
  const out = add('output', 0, 0, { level: 0.8 });
  wire(kb, 'gate', env, 'gate');
  wire(kb, 'pitch', m, 'in1');
  wire(lfo, 'out', m, 'in2');
  wire(env, 'env', m, 'in3');
  wire(m, 'out1', sum, 'in1');
  wire(m, 'out2', flt, 'p1');
  wire(m, 'out3', sum, 'in2');
  wire(sum, 'out', osc, 'pitch');
  wire(osc, 'out', flt, 'in');
  wire(flt, 'lp24', vca, 'in');
  wire(env, 'env', vca, 'cv');
  wire(vca, 'out', out, 'l');
});
kit('noise-svf', (add, wire) => {
  const nz = add('noise', 0, 0, { level: 0.6 });
  const flt = add('filter', 0, 0, { cutoff: 900, res: 0.7 });
  const mix = add('mixer', 0, 0, { l1: 0.5, l2: 0.5, l3: 0.5 });
  const out = add('output', 0, 0, { level: 0.8 });
  wire(nz, 'out', flt, 'in');
  wire(flt, 'lp12', mix, 'in1');
  wire(flt, 'bp', mix, 'in2');
  wire(flt, 'hp', mix, 'in3');
  wire(mix, 'out', out, 'l');
});
kit('filter-notch', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const osc = add('osc', 0, 0, { wave: 2, level: 0.7 });
  const lfo = add('lfo', 0, 0, { wave: 0, rate: 0.7, depth: 1 });
  const flt = add('filter', 0, 0, { cutoff: 900, res: 0.6, cvamt: 2 });
  const mix = add('mixer', 0, 0, { l1: 0.4, l2: 0.3, l3: 0.3 });
  const out = add('output', 0, 0, { level: 0.8 });
  wire(kb, 'pitch', osc, 'pitch');
  wire(osc, 'out', flt, 'in');
  wire(lfo, 'out', flt, 'cv');
  wire(flt, 'notch', mix, 'in1');
  wire(flt, 'peak', mix, 'in2');
  wire(flt, 'ap', mix, 'in3');
  wire(mix, 'out', out, 'l');
});
// the hp6 output (the MS-20 filter's resonant 6 dB high pass) alone, swept by an LFO, at high and low resonance
for (const res of [0.2, 0.95]) {
  kit(`filter-hp6-${res}`, (add, wire) => {
    const kb = add('fm1', 0, 0);
    const osc = add('osc', 0, 0, { wave: 2, level: res > 0.5 ? 0.08 : 0.5 }); // (the resonance peak below the clamp)
    const lfo = add('lfo', 0, 0, { wave: 0, rate: 0.9, depth: 1 });
    const flt = add('filter', 0, 0, { cutoff: 400, res, cvamt: 2 });
    const out = add('output', 0, 0, { level: 0.5 });
    wire(kb, 'pitch', osc, 'pitch');
    wire(osc, 'out', flt, 'in');
    wire(lfo, 'out', flt, 'cv');
    wire(flt, 'hp6', out, 'l');
  });
}
// the filter's self-oscillation (osc on): alone at full resonance (it starts from rest and rings at the cutoff), and a
// saw through it near the top with the cutoff swept
kit('filter-osc-self', (add, wire) => {
  add('fm1', 0, 0);
  const flt = add('filter', 0, 0, { cutoff: 220, res: 1, osc: 1 });
  const out = add('output', 0, 0, { level: 0.5 });
  wire(flt, 'lp12', out, 'l');
});
kit('filter-osc-driven', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const osc = add('osc', 0, 0, { wave: 2, level: 0.3 });
  const lfo = add('lfo', 0, 0, { wave: 0, rate: 0.9, depth: 1 });
  const flt = add('filter', 0, 0, { cutoff: 600, res: 0.97, cvamt: 1, osc: 1 });
  const out = add('output', 0, 0, { level: 0.5 });
  wire(kb, 'pitch', osc, 'pitch');
  wire(osc, 'out', flt, 'in');
  wire(lfo, 'out', flt, 'cv');
  wire(flt, 'hp6', out, 'l');
});
kit('filter-morph', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const osc = add('osc', 0, 0, { wave: 2, level: 0.8 });
  const lfo = add('lfo', 0, 0, { wave: 1, rate: 1.5, depth: 0.5 });
  const sc = add('scale', 0, 0, { gain: 0.5, offset: 0.5 });
  const flt = add('filter', 0, 0, { cutoff: 700, res: 0.5, track: 1, morph: 0.1 });
  const mix = add('mixer', 0, 0, { l1: 0.5, l2: 0.5 });
  const out = add('output', 0, 0);
  wire(kb, 'pitch', osc, 'pitch');
  wire(osc, 'out', flt, 'in');
  wire(lfo, 'out', sc, 'in');
  wire(sc, 'out', flt, 'morph');
  wire(flt, 'mix', mix, 'in1');
  wire(flt, 'lp24', mix, 'in2');
  wire(mix, 'out', out, 'l');
});
kit('unison', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const osc = add('osc', 0, 0, { wave: 2, level: 0.8, unison: 5, detune: 25 });
  const osc2 = add('osc', 0, 0, { wave: 1, level: 0.5, unison: 2, detune: 60, coarse: -12 });
  const mix = add('mixer', 0, 0, { l1: 0.6, l2: 0.4 });
  const out = add('output', 0, 0);
  wire(kb, 'pitch', osc, 'pitch');
  wire(kb, 'pitch', osc2, 'pitch');
  wire(osc, 'out', mix, 'in1');
  wire(osc2, 'out', mix, 'in2');
  wire(mix, 'out', out, 'l');
});
// voicing (issue #22): unison with blend and stack
kit('unison-stack', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const osc = add('osc', 0, 0, { wave: 2, level: 0.8, unison: 5, detune: 30, blend: 0.2, stack: 3 });
  const osc2 = add('osc', 0, 0, { wave: 3, level: 0.5, unison: 1, detune: 12, stack: 4, blend: 0.9 });
  const osc3 = add('osc', 0, 0, { wave: 1, level: 0.5, unison: 4, detune: 40, blend: 0 });
  const mix = add('mixer', 0, 0, { l1: 0.4, l2: 0.3, l3: 0.3 });
  const out = add('output', 0, 0);
  for (const o of [osc, osc2, osc3]) wire(kb, 'pitch', o, 'pitch');
  wire(osc, 'out', mix, 'in1');
  wire(osc2, 'out', mix, 'in2');
  wire(osc3, 'out', mix, 'in3');
  wire(mix, 'out', out, 'l');
});
// The Slew limiter's fall time (#669): a gate rises at `time`, falls at `fall`, exp and lin, and a pitch gliding down slower
// than up into a sine (left); fall 0 (right: the same as `time`)
for (const curve of [0, 1]) for (const fall of [0, 0.35, 0.002]) {
  const name = `glide-fall-${curve ? 'lin' : 'exp'}-${fall}`;
  tests[name] = make(name, (add, wire) => {
    const main = add('fm1', 0, 0), out = add('output', 0, 0, { level: 1 });
    const g = add('glide', 0, 0, { time: 0.01, curve, fall });
    const p = add('glide', 0, 0, { time: 0.02, curve, fall: fall ? fall / 3 : 0 });
    const o = add('osc', 0, 0, { wave: 0, level: 0.5 });
    wire(main, 'gate', g, 'in'); wire(g, 'out', out, 'l');
    wire(main, 'pitch', p, 'in'); wire(p, 'out', o, 'pitch'); wire(o, 'out', out, 'r');
  });
  events[name] = [[0, 'on', 72], [128 * 20, 'off', 72], [128 * 50, 'on', 48], [128 * 60, 'on', 60], [128 * 70, 'off', 60], [128 * 140, 'off', 48]];
}
// mono, high priority, legato off (envelopes restart on every change of key): one glide timed by the legato output through a
// macro range (legato-only portamento), one linear glide timed by |jump| (scaled)
tests['legato-glide'] = makeOld('legato-glide', (add, wire) => {
  const kb = add('fm1', 0, 0, { legato: 1, priority: 2 });
  const g1 = add('glide', 0, 0, { time: 0.001 }, { map: { p1: ['time'] } });
  const g2 = add('glide', 0, 0, { time: 0.02, curve: 1 }, { map: { p1: ['time'] } });
  const m = add('math', 0, 0, { ka: 2 });
  // sine and triangle: a gliding pitch leaves a small phase offset between the engines, which saw / square edges magnify
  const o1 = add('osc', 0, 0, { wave: 0, level: 0.6 });
  const o2 = add('osc', 0, 0, { wave: 1, level: 0.4, coarse: -12 });
  const env = add('adsr', 0, 0, { a: 0.01, d: 0.1, s: 0.4, r: 0.1 });
  const vca = add('vca', 0, 0);
  const mix = add('mixer', 0, 0, { l1: 0.5, l2: 0.5 });
  const out = add('output', 0, 0);
  wire(kb, 'pitch', g1, 'in');
  wire(kb, 'pitch', g2, 'in');
  wire(kb, 'legato', g1, 'p1');
  wire(kb, 'jump', m, 'a');
  wire(m, 'abs', g2, 'p1');
  wire(g1, 'out', o1, 'pitch');
  wire(g2, 'out', o2, 'pitch');
  wire(o1, 'out', mix, 'in1');
  wire(o2, 'out', mix, 'in2');
  wire(mix, 'out', vca, 'in');
  wire(kb, 'gate', env, 'gate');
  wire(env, 'env', vca, 'cv');
  wire(vca, 'out', out, 'l');
}, 1);
tests['legato-glide'].modules[1].range = { p1: { time: [0, 0.6] } }; // 166 ms
events['legato-glide'] = [
  [0, 'on', 60],
  [128 * 30, 'on', 67],
  [128 * 50, 'on', 55], // high priority: 67 stays
  [128 * 70, 'off', 67], // back to 60 (the highest still held)
  [128 * 95, 'off', 60],
  [128 * 105, 'off', 55],
  [128 * 120, 'on', 72], // detached
  [128 * 150, 'off', 72],
];
// analog drift: drifting unison copies, the Main tol on the filter and its drift walk on a second oscillator, three
// notes (each with its own tolerance and walk), a unit (dropped since the flaws replaced it)
kit('drift', (add, wire) => {
  const kb = add('fm1', 0, 0, { unit: 7 });
  const o1 = add('osc', 0, 0, { wave: 2, level: 0.6, unison: 3, detune: 8, drift: 30 });
  const o2 = add('osc', 0, 0, { wave: 3, level: 0.4, drift: 12 }, { map: { p1: ['fine'] }, att: [0.5, 1] });
  const fm = add('osc', 0, 0, { wave: 0, level: 0.5, drift: 40, fb: 0.3 });
  const flt = add('filter', 0, 0, { cutoff: 1200, res: 0.3 }, { map: { p1: ['cutoff'] }, att: [0.2, 1] });
  const env = add('adsr', 0, 0, { a: 0.005, d: 0.2, s: 0.5, r: 0.1 });
  const vca = add('vca', 0, 0);
  const mix = add('mixer', 0, 0, { l1: 0.4, l2: 0.3, l3: 0.3 });
  const out = add('output', 0, 0);
  for (const o of [o1, o2, fm]) wire(kb, 'pitch', o, 'pitch');
  wire(kb, 'drift', o2, 'p1');
  wire(kb, 'tol', flt, 'p1');
  wire(o1, 'out', mix, 'in1');
  wire(o2, 'out', mix, 'in2');
  wire(fm, 'out', mix, 'in3');
  wire(mix, 'out', flt, 'in');
  wire(flt, 'lp12', vca, 'in');
  wire(kb, 'gate', env, 'gate');
  wire(env, 'env', vca, 'cv');
  wire(vca, 'out', out, 'l');
}, 3);
// long enough for the walks to pick new targets (every 256 blocks)
ends.drift = 128 * 700;
events.drift = [
  [0, 'on', 48],
  [0, 'on', 55],
  [128 * 20, 'on', 64],
  [128 * 300, 'off', 55],
  [128 * 320, 'on', 62],
  [128 * 650, 'off', 48],
  [128 * 650, 'off', 62],
  [128 * 650, 'off', 64],
];
// poly assemblies layered: three groups get every note. A: three parts, rotate, the oldest note taken over; its Part's
// index detunes, a shared LFO (one copy, every part) moves the pulse width, a shared filter reads the sum of its parts.
// B: two parts, reuse, low priority, legato on, FM from the sum of A's parts, its legato output opens the level. C: one
// part, high priority, legato off, its jump sets the glide time. The shared delay hears all three.
const layers: number[][] = [];
kit('poly-layers', (add, wire) => {
  add('fm1', 0, 0);
  const lfo = add('lfo', 0, 0, { wave: 1, rate: 3, depth: 0.3 });
  const pa = add('part', 0, 0);
  const oa = add('osc', 0, 0, { wave: 3, level: 0.3 }, { map: { p1: ['fine'], p2: ['pw'] }, att: [0.3, 1] });
  const ea = add('adsr', 0, 0, { a: 0.005, d: 0.2, s: 0.5, r: 0.1 });
  const va = add('vca', 0, 0);
  const pb = add('part', 0, 0);
  const ob = add('osc', 0, 0, { wave: 0, coarse: 12, level: 0.3, pm: 0.4 });
  const eb = add('adsr', 0, 0, { a: 0.04, d: 0.1, s: 0.2, r: 0.15 }); // a restart (legato not on) is loud
  const vb = add('vca', 0, 0, { gain: 0.5 }, { map: { p1: ['gain'] }, att: [0.5, 1] });
  const pc = add('part', 0, 0);
  const gc = add('glide', 0, 0, { time: 0.01 }, { map: { p1: ['time'] }, att: [0.3, 1] });
  const oc = add('osc', 0, 0, { wave: 1, coarse: -12, level: 0.4 });
  const ec = add('adsr', 0, 0, { a: 0.005, d: 0.1, s: 0.6, r: 0.1 });
  const vc = add('vca', 0, 0);
  const flt = add('filter', 0, 0, { cutoff: 1500, res: 0.4 });
  const mix = add('mixer', 0, 0, { l1: 0.5, l2: 0.5, l3: 0.5 });
  const dly = add('delay', 0, 0, { time: 120, fb: 0.3, mix: 0.3 });
  const out = add('output', 0, 0, { level: 0.6 });
  wire(pa, 'pitch', oa, 'pitch');
  wire(pa, 'index', oa, 'p1');
  wire(lfo, 'out', oa, 'p2');
  wire(pa, 'gate', ea, 'gate');
  wire(oa, 'out', va, 'in');
  wire(ea, 'env', va, 'cv');
  wire(va, 'out', flt, 'in');
  wire(flt, 'lp12', mix, 'in1');
  wire(pb, 'pitch', ob, 'pitch');
  wire(oa, 'out', ob, 'pm');
  wire(pb, 'gate', eb, 'gate');
  wire(pb, 'legato', vb, 'p1');
  wire(ob, 'out', vb, 'in');
  wire(eb, 'env', vb, 'cv');
  wire(vb, 'out', mix, 'in2');
  wire(pc, 'pitch', gc, 'in');
  wire(pc, 'jump', gc, 'p1');
  wire(gc, 'out', oc, 'pitch');
  wire(pc, 'gate', ec, 'gate');
  wire(oc, 'out', vc, 'in');
  wire(ec, 'env', vc, 'cv');
  wire(vc, 'out', mix, 'in3');
  wire(mix, 'out', dly, 'in');
  wire(dly, 'out', out, 'l');
  wire(dly, 'r', out, 'r');
  layers.push([pa, oa, ea, va], [pb, ob, eb, vb], [pc, gc, oc, ec, vc]);
});
polyAsm(tests['poly-layers'], layers[0], { parts: 3, assign: 0, priority: 0 });
polyAsm(tests['poly-layers'], layers[1], { parts: 2, assign: 2, priority: 1, legato: 2 });
polyAsm(tests['poly-layers'], layers[2], { parts: 1, priority: 2, legato: 1 });
// single notes first (rotate moves on, lowest stays on part 0, reuse returns to a key's part), then a chord past every
// group's part count (take-over by priority), staggered releases
events['poly-layers'] = [
  [0, 'on', 60],
  [128 * 8, 'off', 60],
  [128 * 16, 'on', 62],
  [128 * 24, 'off', 62],
  [128 * 32, 'on', 60],
  [128 * 40, 'on', 64],
  [128 * 48, 'on', 67],
  [128 * 56, 'on', 69],
  [128 * 64, 'on', 55],
  [128 * 72, 'off', 64],
  [128 * 80, 'on', 72],
  [128 * 96, 'off', 60],
  [128 * 100, 'off', 67],
  [128 * 104, 'off', 69],
  [128 * 108, 'off', 55],
  [128 * 112, 'off', 72],
];
// Shared unison: hear the selected pitches and the number of held voices.
for (const priority of [0, 1, 2]) {
  const name = `unison-share-${priority}`;
  let ids: number[] = [];
  kit(name, (add, wire) => {
    add('fm1', 0, 0);
    const part = add('part', 0, 0), pitch = add('vca', 0, 0), out = add('output', 0, 0, { level: .1 });
    wire(part, 'pitch', pitch, 'in'); wire(part, 'gate', pitch, 'cv'); wire(pitch, 'out', out, 'l');
    wire(part, 'gate', out, 'r'); ids = [part, pitch];
  });
  polyAsm(tests[name], ids, { parts: 4, unison: true, unisonShare: true, priority });
  const keys = [72, 60, 64, 67, 55, 50];
  events[name] = keys.map((key, i) => [i * 128, 'on', key] as Ev);
  events[name].push(...[50, 55, 60, 64, 67, 72].map((key, i) => [(i + 6) * 128, 'off', key] as Ev));
  // All 128 keys exercise the former C held-list limit and returning to notes that remain down.
  for (let key = 0; key < 128; key++) events[name].push([(key + 12) * 128, 'on', key]);
  for (let key = 0; key < 128; key++) events[name].push([(key + 140) * 128, 'off', key]);
  ends[name] = 269 * 128;
}
// A separate unison count limits held voices without changing the allocated poly pool.
for (const stack of [0, 1, 2, 4, 8]) for (const priority of [0, 1, 2]) {
  const name = `unison-count-${stack}-${priority}`;
  let ids: number[] = [];
  kit(name, (add, wire) => {
    add('fm1', 0, 0);
    const part = add('part', 0, 0), pitch = add('vca', 0, 0), mode = add('vca', 0, 0);
    const out = add('output', 0, 0, { level: .2 });
    wire(part, 'pitch', pitch, 'in'); wire(part, 'gate', pitch, 'cv'); wire(pitch, 'out', out, 'l');
    wire(part, 'unison', mode, 'in'); wire(part, 'gate', mode, 'cv'); wire(mode, 'out', out, 'r');
    ids = [part, pitch, mode];
  });
  polyAsm(tests[name], ids, { parts: 4, unison: true, unisonParts: stack, priority });
  events[name] = [[0, 'on', 60], [128, 'on', 67], [256, 'on', 55], [384, 'off', 67],
    [512, 'off', 55], [640, 'off', 60], [768, 'on', 72], [896, 'off', 72]];
  ends[name] = 1024;
}
// A key assign switch on a cable (#681): a Selector, moved by the mod wheel, sets the Voicing's unison by its value and
// its assign by its second position's gate, as Io 4's KEY ASSIGNMENT does (POLY I, POLY II, UNISON I, UNISON II). Keys
// held across each change: into unison the parts take the notes they play, out of it they keep them.
{
  const name = 'voicing-cable-key-assign';
  let ids: number[] = [];
  kit(name, (add, wire) => {
    const main = add('fm1', 0, 0);
    const sel = add('select', 0, 0, { count: 4, pos: 1, v1: 0, v2: 0, v3: 1, v4: 2 });
    wire(main, 'mod', sel, 'pos');
    const part = add('part', 0, 0), pitch = add('vca', 0, 0), mode = add('vca', 0, 0);
    const out = add('output', 0, 0, { level: .2 });
    wire(sel, 'out', part, 'unison'); wire(sel, 'g2', part, 'assign');
    wire(part, 'pitch', pitch, 'in'); wire(part, 'gate', pitch, 'cv'); wire(pitch, 'out', out, 'l');
    wire(part, 'unison', mode, 'in'); wire(part, 'index', mode, 'cv'); wire(mode, 'out', out, 'r');
    ids = [part, pitch, mode];
  });
  polyAsm(tests[name], ids, { parts: 4 });
  events[name] = [[0, 'on', 60], [0, 'on', 64], [128 * 10, 'on', 67], [128 * 20, 'cc', 1, 85], [128 * 30, 'off', 67],
    [128 * 40, 'cc', 1, 127], [128 * 50, 'on', 72], [128 * 60, 'cc', 1, 42], [128 * 70, 'off', 60], [128 * 70, 'on', 55],
    [128 * 80, 'off', 64], [128 * 80, 'off', 72], [128 * 80, 'on', 48], [128 * 90, 'cc', 1, 0], [128 * 100, 'on', 50],
    [128 * 100, 'on', 52], [128 * 101, 'on', 53], [128 * 110, 'cc', 1, 85], [128 * 120, 'off', 48], [128 * 120, 'off', 50],
    [128 * 120, 'off', 52], [128 * 120, 'off', 53], [128 * 120, 'off', 55]];
  ends[name] = 128 * 140;
}
// POLY / MONO on a cable (#681, Algo Four): unison with a stack of one, switched by a Selector's gate; each assign mode by
// a Selector's value (reset included); and a one-voice Voicing whose cable gives it a group of its own
for (const [name, cfg] of [['voicing-cable-mono', { parts: 3, unisonParts: 1, legato: 1 }], ['voicing-cable-assign', { parts: 3, priority: 1 }], ['voicing-cable-one', { parts: 1 }]] as const) {
  let ids: number[] = [];
  kit(name, (add, wire) => {
    const main = add('fm1', 0, 0);
    const sel = add('select', 0, 0, { count: 4, pos: 1, v1: 0, v2: 1, v3: 2, v4: 3 });
    wire(main, 'mod', sel, 'pos');
    const part = add('part', 0, 0), pitch = add('vca', 0, 0), mode = add('vca', 0, 0);
    const out = add('output', 0, 0, { level: .2 });
    if (name === 'voicing-cable-assign') wire(sel, 'out', part, 'assign');
    else wire(sel, 'g2', part, 'unison');
    wire(part, 'pitch', pitch, 'in'); wire(part, 'gate', pitch, 'cv'); wire(pitch, 'out', out, 'l');
    wire(part, 'unison', mode, 'in'); wire(part, 'trig', mode, 'cv'); wire(mode, 'out', out, 'r');
    ids = [part, pitch, mode];
  });
  polyAsm(tests[name], ids, cfg);
  events[name] = [[0, 'on', 60], [128 * 5, 'on', 64], [128 * 10, 'cc', 1, 42], [128 * 15, 'on', 67], [128 * 20, 'off', 60],
    [128 * 25, 'off', 67], [128 * 30, 'cc', 1, 85], [128 * 32, 'on', 60], [128 * 34, 'off', 60], [128 * 36, 'on', 62],
    [128 * 38, 'on', 65], [128 * 40, 'cc', 1, 127], [128 * 42, 'off', 62], [128 * 44, 'off', 65], [128 * 44, 'on', 62],
    [128 * 46, 'on', 69], [128 * 48, 'off', 69], [128 * 50, 'on', 71], [128 * 52, 'cc', 1, 0], [128 * 54, 'on', 72],
    [128 * 60, 'off', 62], [128 * 60, 'off', 64], [128 * 60, 'off', 71], [128 * 60, 'off', 72]];
  ends[name] = 128 * 70;
}
// Note priority on a cable (#976, format 61): a three-way Selector moved by the mod wheel, its second and third gates into
// a one-voice Part's priority (last, then lowest at both, as the SH-101's ENV TRIGGER: GATE+TRIG, GATE, LFO); and a
// two-voice Part whose priority value moves from last through low to high (which held note a full voicing takes over).
for (const [name, cfg] of [['voicing-cable-priority', { parts: 1, legato: 2 }], ['voicing-cable-priority-poly', { parts: 2 }]] as const) {
  let ids: number[] = [];
  kit(name, (add, wire) => {
    const main = add('fm1', 0, 0);
    const sel = add('select', 0, 0, { count: 3, pos: 1, v1: 0, v2: 1, v3: 2 });
    wire(main, 'mod', sel, 'pos');
    const part = add('part', 0, 0), pitch = add('vca', 0, 0), trig = add('vca', 0, 0);
    const out = add('output', 0, 0, { level: .2 });
    if (cfg.parts === 1) { wire(sel, 'g2', part, 'priority'); wire(sel, 'g3', part, 'priority'); }
    else wire(sel, 'out', part, 'priority');
    wire(part, 'pitch', pitch, 'in'); wire(part, 'gate', pitch, 'cv'); wire(pitch, 'out', out, 'l');
    wire(part, 'legato', trig, 'in'); wire(part, 'trig', trig, 'cv'); wire(trig, 'out', out, 'r');
    ids = [part, pitch, trig];
  });
  polyAsm(tests[name], ids, cfg);
  events[name] = [[0, 'on', 60], [128 * 5, 'on', 67], [128 * 8, 'on', 64], [128 * 10, 'off', 64], [128 * 12, 'off', 67],
    [128 * 14, 'off', 60], [128 * 16, 'cc', 1, 64], [128 * 18, 'on', 60], [128 * 20, 'on', 67], [128 * 22, 'on', 55],
    [128 * 24, 'off', 55], [128 * 26, 'off', 60], [128 * 28, 'off', 67], [128 * 30, 'cc', 1, 127], [128 * 32, 'on', 64],
    [128 * 34, 'on', 57], [128 * 36, 'on', 72], [128 * 38, 'off', 57], [128 * 40, 'off', 64], [128 * 40, 'off', 72]];
  ends[name] = 128 * 46;
}
// Extreme-note flags are observable per voice: multiply by that voice's pitch before summing.
for (const unison of [false, true]) for (const steal of [false, true]) {
  const name = `voice-extremes-${unison}-${steal}`;
  let ids: number[] = [];
  kit(name, (add, wire) => {
    add('fm1', 0, 0);
    const part = add('part', 0, 0), low = add('vca', 0, 0), high = add('vca', 0, 0);
    const out = add('output', 0, 0, { level: .2 });
    wire(part, 'pitch', low, 'in'); wire(part, 'low', low, 'cv'); wire(low, 'out', out, 'l');
    wire(part, 'pitch', high, 'in'); wire(part, 'high', high, 'cv'); wire(high, 'out', out, 'r');
    ids = [part, low, high];
  });
  polyAsm(tests[name], ids, { parts: 3, unison, steal });
  events[name] = [[0, 'on', 67], [128, 'on', 60], [256, 'on', 64], [384, 'on', 72], [512, 'off', 60],
    [640, 'off', 67], [768, 'off', 72], [896, 'off', 64], [1280, 'on', 55], [1408, 'off', 55]];
  ends[name] = 1536;
}
// Allocation is observable without oscillators: held voice indices left, their pitches right.
for (const assign of [0, 1, 2, 3]) for (const priority of [0, 1, 2]) for (const steal of assign === 3 ? [false, true] : [false]) {
  const name = `alloc-modes-${assign}-${priority}-${steal}`;
  let ids: number[] = [];
  kit(name, (add, wire) => {
    add('fm1', 0, 0);
    const part = add('part', 0, 0), left = add('vca', 0, 0), right = add('vca', 0, 0);
    const out = add('output', 0, 0, { level: 1 });
    wire(part, 'index', left, 'in'); wire(part, 'gate', left, 'cv'); wire(left, 'out', out, 'l');
    wire(part, 'pitch', right, 'in'); wire(part, 'gate', right, 'cv'); wire(right, 'out', out, 'r');
    ids = [part, left, right];
  });
  polyAsm(tests[name], ids, { parts: 3, assign, priority, steal });
  events[name] = [
    [0, 'on', 60], [128, 'on', 61], [256, 'on', 62], [384, 'on', 63],
    [512, 'off', 61], [640, 'off', 62], [768, 'off', 63],
    [896, 'on', 64], [1024, 'off', 64], [1152, 'on', 65],
    [1280, 'off', 60], [1408, 'off', 65], [1536, 'on', 67], [1664, 'off', 67],
    [1792, 'on', 69], [1920, 'off', 69],
  ];
  ends[name] = 2048;
}
// four parts, lowest free, every part with its own flaws: a fixed Random (tolerance) on each part's cutoff, a walking one (drift, its rate swept
// by a shared LFO) on its pitch, the Part's index on the pan; a walking Random outside (the shared keyboard's)
// on every part's resonance
const randomParts: number[] = [];
kit('part-random', (add, wire) => {
  add('fm1', 0, 0);
  const pt = add('part', 0, 0);
  const rf = add('random', 0, 0, { mode: 0 });
  const rw = add('random', 0, 0, { mode: 1, rate: 4 }, { map: { p1: ['rate'] }, att: [0.5, 1] });
  const rs = add('random', 0, 0, { mode: 1, rate: 2 });
  const lfo = add('lfo', 0, 0, { wave: 1, rate: 0.5, depth: 1 });
  const osc = add('osc', 0, 0, { wave: 2, level: 0.5 }, { map: { p1: ['fine'] }, att: [0.3, 1] });
  const flt = add('filter', 0, 0, { cutoff: 1200, res: 0.3 }, { map: { p1: ['cutoff'], p2: ['res'] }, att: [0.3, 0.2] });
  const env = add('adsr', 0, 0, { a: 0.005, d: 0.2, s: 0.6, r: 0.1 });
  const vca = add('vca', 0, 0);
  const pan = add('pan', 0, 0);
  const out = add('output', 0, 0, { level: 0.6 });
  wire(pt, 'pitch', osc, 'pitch');
  wire(lfo, 'out', rw, 'p1');
  wire(rw, 'out', osc, 'p1');
  wire(rf, 'out', flt, 'p1');
  wire(rs, 'out', flt, 'p2');
  wire(osc, 'out', flt, 'in');
  wire(flt, 'lp12', vca, 'in');
  wire(pt, 'gate', env, 'gate');
  wire(env, 'env', vca, 'cv');
  wire(vca, 'out', pan, 'in');
  wire(pt, 'index', pan, 'pos');
  wire(pan, 'l', out, 'l');
  wire(pan, 'r', out, 'r');
  randomParts.push(pt, rf, rw, osc, flt, env, vca, pan);
});
polyAsm(tests['part-random'], randomParts, {
  parts: 4, assign: 1,
  flaws: [{ detune: 12, drift: 60, bright: -5, env: 30, level: 90 }, { detune: -20, drift: 100, bright: 7, env: -40, level: 100 }, { detune: 0, drift: 0, bright: 0, env: 0, level: 70 }],
});
events['part-random'] = POLY_EVENTS;
ends['part-random'] = 128 * 400;
// the part flaws alone, every kind at its ends: detune and drift on the Part's pitch, bright on a filter and a ladder,
// env on an ADSR and an envelope, level on the VCA; four parts, a chord
const flawParts: number[] = [];
kit('part-flaws', (add, wire) => {
  add('fm1', 0, 0);
  const pt = add('part', 0, 0);
  const osc = add('osc', 0, 0, { wave: 2, level: 0.5 });
  const flt = add('filter', 0, 0, { cutoff: 900, res: 0.3 });
  const lad = add('ladder', 0, 0, { cutoff: 2500, res: 0.2 });
  const env = add('adsr', 0, 0, { a: 0.01, d: 0.15, s: 0.5, r: 0.08 });
  const lr = add('env', 0, 0, { r1: 0.02, r2: 0.1, r3: 0.3, r4: 0.05 });
  const vca = add('vca', 0, 0);
  const vca2 = add('vca', 0, 0);
  const out = add('output', 0, 0, { level: 0.6 });
  wire(pt, 'pitch', osc, 'pitch');
  wire(osc, 'out', flt, 'in');
  wire(flt, 'lp12', lad, 'in');
  wire(lad, 'lp24', vca, 'in');
  wire(pt, 'gate', env, 'gate');
  wire(pt, 'gate', lr, 'gate');
  wire(env, 'env', vca, 'cv');
  wire(vca, 'out', vca2, 'in');
  wire(lr, 'env', vca2, 'cv');
  wire(vca2, 'out', out, 'l');
  flawParts.push(pt, osc, flt, lad, env, lr, vca, vca2);
});
polyAsm(tests['part-flaws'], flawParts, {
  parts: 4,
  flaws: [
    { detune: 50, drift: 100, bright: 24, env: 50, level: 100 },
    { detune: -50, drift: 0, bright: -24, env: -50, level: 50 },
    { detune: 7, drift: 40, bright: 3, env: 10, level: 0 },
  ],
});
events['part-flaws'] = POLY_EVENTS;
// the global velocity to level (D-1460, the 'vlev' events: the amount in %). A poly group: each part scaled by its own
// velocity where it leaves the group (the VCA's audio; the envelope's control output, read outside too, is not scaled);
// off, then 100 %, then 40 %
const velPolyParts: number[] = [];
kit('vel-level-poly', (add, wire) => {
  add('fm1', 0, 0);
  const pt = add('part', 0, 0);
  const osc = add('osc', 0, 0, { wave: 2, level: 0.6 });
  const env = add('adsr', 0, 0, { a: 0.01, d: 0.2, s: 0.6, r: 0.1 });
  const vca = add('vca', 0, 0);
  const out = add('output', 0, 0, { level: 0.6 });
  wire(pt, 'pitch', osc, 'pitch');
  wire(pt, 'gate', env, 'gate');
  wire(osc, 'out', vca, 'in');
  wire(env, 'env', vca, 'cv');
  wire(vca, 'out', out, 'l');
  wire(env, 'env', out, 'r');
  velPolyParts.push(pt, osc, env, vca);
});
polyAsm(tests['vel-level-poly'], velPolyParts, { parts: 4 });
events['vel-level-poly'] = [
  [0, 'von', 60, 30], [128 * 5, 'von', 64, 127], [128 * 10, 'von', 67, 80], [128 * 30, 'off', 60], [128 * 30, 'off', 64], [128 * 30, 'off', 67],
  [128 * 40, 'vlev', 100], [128 * 45, 'von', 60, 30], [128 * 50, 'von', 64, 127], [128 * 55, 'von', 67, 80], [128 * 60, 'von', 72, 1],
  [128 * 90, 'vlev', 40], [128 * 120, 'off', 60], [128 * 120, 'off', 64], [128 * 120, 'off', 67], [128 * 120, 'off', 72],
  [128 * 140, 'von', 55, 50], [128 * 170, 'off', 55],
];
ends['vel-level-poly'] = 128 * 200;
// a mono-only patch (its group only the Part): the Output scaled by the velocity of the note started last, ramped across
// each block; legato notes at other velocities, then off again (the gain ramps back to 1)
const velMonoParts: number[] = [];
kit('vel-level-mono', (add, wire) => {
  add('fm1', 0, 0);
  const pt = add('part', 0, 0);
  const osc = add('osc', 0, 0, { wave: 2, level: 0.6 });
  const env = add('adsr', 0, 0, { a: 0.01, d: 0.2, s: 0.6, r: 0.1 });
  const vca = add('vca', 0, 0);
  const out = add('output', 0, 0, { level: 0.6 });
  wire(pt, 'pitch', osc, 'pitch');
  wire(pt, 'gate', env, 'gate');
  wire(osc, 'out', vca, 'in');
  wire(env, 'env', vca, 'cv');
  wire(vca, 'out', out, 'l');
  velMonoParts.push(pt);
});
polyAsm(tests['vel-level-mono'], velMonoParts, { parts: 1, legato: 1 });
events['vel-level-mono'] = [
  [0, 'vlev', 100], [128 * 5, 'von', 60, 40], [128 * 30, 'von', 64, 120], [128 * 50, 'von', 67, 10], [128 * 70, 'off', 67],
  [128 * 75, 'off', 64], [128 * 90, 'vlev', 55], [128 * 100, 'off', 60], [128 * 110, 'von', 62, 70], [128 * 130, 'vlev', 0],
  [128 * 150, 'off', 62],
];
ends['vel-level-mono'] = 128 * 180;
// more than 16 outputs leaving the poly group (17 oscillators, each its own): the setting leaves the patch as it is, in
// both engines
const velManyParts: number[] = [];
kit('vel-level-many', (add, wire) => {
  add('fm1', 0, 0);
  const pt = add('part', 0, 0);
  const out = add('output', 0, 0, { level: 0.5 }), sum = add('mixer', 0, 0, { l1: 1, l2: 1, l3: 1, l4: 1 });
  const mixers = Array.from({ length: 5 }, () => add('mixer', 0, 0, { l1: 0.25, l2: 0.25, l3: 0.25, l4: 0.25 }));
  velManyParts.push(pt);
  for (let i = 0; i < 17; i++) {
    const o = add('osc', 0, 0, { wave: 2, level: 0.2, coarse: i });
    wire(pt, 'pitch', o, 'pitch');
    wire(o, 'out', mixers[i >> 2], `in${(i & 3) + 1}`);
    velManyParts.push(o);
  }
  mixers.forEach((m, i) => wire(m, 'out', i < 4 ? sum : out, i < 4 ? `in${i + 1}` : 'r'));
  wire(sum, 'out', out, 'l');
});
polyAsm(tests['vel-level-many'], velManyParts, { parts: 2 });
events['vel-level-many'] = [[0, 'vlev', 100], [128 * 5, 'von', 60, 20], [128 * 10, 'von', 67, 90], [128 * 40, 'off', 60], [128 * 40, 'off', 67]];
ends['vel-level-many'] = 128 * 60;
// unison: four voices on the one note the priority picks (high), legato off so every change of key restarts the envelopes
// of all four; the voices are told apart by their detune flaws and by the index into the pulse width
const unisonParts: number[] = [];
kit('alloc-unison', (add, wire) => {
  add('fm1', 0, 0);
  const pt = add('part', 0, 0);
  const osc = add('osc', 0, 0, { wave: 3, level: 0.2 }, { map: { p1: ['pw'] }, att: [0.3, 1] });
  const env = add('adsr', 0, 0, { a: 0.02, d: 0.1, s: 0.5, r: 0.08 });
  const vca = add('vca', 0, 0);
  const out = add('output', 0, 0, { level: 0.6 });
  wire(pt, 'pitch', osc, 'pitch');
  wire(pt, 'index', osc, 'p1');
  wire(pt, 'gate', env, 'gate');
  wire(osc, 'out', vca, 'in');
  wire(env, 'env', vca, 'cv');
  wire(vca, 'out', out, 'l');
  unisonParts.push(pt, osc, env, vca);
});
polyAsm(tests['alloc-unison'], unisonParts, {
  parts: 4, unison: true, priority: 2, legato: 1,
  flaws: [{ detune: 12, drift: 0, bright: 0, env: 0, level: 100 }, { detune: -9, drift: 0, bright: 0, env: 0, level: 100 }, { detune: 4, drift: 30, bright: 0, env: 0, level: 100 }],
});
events['alloc-unison'] = POLY_EVENTS;
// MPE (#1404): Main's pitch follows the sounding note's member channel and its at stays channel aftertouch (the note's own
// pressure never reaches it), a released note keeps its channel's values, the master's bend and aftertouch reach every
// note, RPN 0's range, a note on the master channel has no member bend, then MPE off again: the member channels' values
// change nothing
kit('mpe-mono', (add, wire) => {
  const kb = add('fm1', 0, 0), out = add('output', 0, 0, { level: 0.5 });
  const o = add('osc', 0, 0, { wave: 2, level: 0.8 }), vca = add('vca', 0, 0);
  const env = add('adsr', 0, 0, { a: 0.005, d: 0.1, s: 0.8, r: 0.2 });
  wire(kb, 'pitch', o, 'pitch'); wire(o, 'out', out, 'l');
  wire(kb, 'gate', env, 'gate'); wire(o, 'out', vca, 'in'); wire(kb, 'at', vca, 'cv'); wire(env, 'env', vca, 'cv'); wire(vca, 'out', out, 'r');
});
events['mpe-mono'] = [
  [0, 'mpe', 15], [0, 'mbend', 2, 1024], [0, 'on', 60, 2], [128 * 10, 'mbend', 2, 2048], [128 * 12, 'mpress', 2, 60],
  [128 * 20, 'mbend', 3, -3000], [128 * 20, 'mpress', 3, 100], [128 * 20, 'on', 64, 3], [128 * 30, 'mbend', 3, -4096],
  [128 * 34, 'at', 80], [128 * 40, 'off', 64, 3], [128 * 46, 'at', 0], [128 * 50, 'off', 60, 2], [128 * 52, 'mbend', 2, -8192],
  [128 * 60, 'mrange', 12], [128 * 60, 'mbend', 4, 8191], [128 * 61, 'on', 67, 4], [128 * 70, 'on', 55, 1], [128 * 80, 'off', 55, 1],
  [128 * 85, 'off', 67, 4], [128 * 100, 'mpe', 0], [128 * 100, 'mbend', 2, 4000], [128 * 101, 'on', 62, 2], [128 * 120, 'off', 62, 2],
];
// MPE poly: each part follows its own member channel; the same note on two channels plays two parts; more notes than parts
// (the oldest taken over); a note-off lets go of its channel's part only; a released part keeps its channel's bend
const mpeParts: number[] = [];
kit('mpe-poly', (add, wire) => {
  add('fm1', 0, 0);
  const pt = add('part', 0, 0);
  const osc = add('osc', 0, 0, { wave: 2, level: 0.3 });
  const env = add('adsr', 0, 0, { a: 0.01, d: 0.1, s: 0.6, r: 0.15 });
  const vca = add('vca', 0, 0);
  const out = add('output', 0, 0, { level: 0.6 });
  wire(pt, 'pitch', osc, 'pitch'); wire(pt, 'gate', env, 'gate');
  wire(osc, 'out', vca, 'in'); wire(env, 'env', vca, 'cv'); wire(vca, 'out', out, 'l');
  mpeParts.push(pt, osc, env, vca);
});
polyAsm(tests['mpe-poly'], mpeParts, { parts: 4 });
events['mpe-poly'] = [
  [0, 'mpe', 15], [0, 'on', 60, 2], [0, 'on', 60, 3], [128 * 5, 'mbend', 2, 1500], [128 * 5, 'mbend', 3, -1500],
  [128 * 10, 'on', 64, 4], [128 * 10, 'on', 67, 5], [128 * 20, 'mbend', 4, 700], [128 * 25, 'on', 71, 6], [128 * 30, 'mbend', 6, -700],
  [128 * 40, 'off', 60, 3], [128 * 45, 'mbend', 3, 6000], [128 * 50, 'off', 64, 4], [128 * 52, 'mbend', 4, -6000], [128 * 60, 'on', 72, 7],
  [128 * 70, 'off', 67, 5], [128 * 80, 'off', 71, 6], [128 * 90, 'off', 60, 2], [128 * 100, 'off', 72, 7],
];
// the Voicing's bend / pressure / timbre outputs (format 72, #1404): each part's pressure opens its VCA, its timbre opens its
// filter, its bend moves its filter's morph; a released part keeps its channel's values; then MPE off: the outputs carry
// channel aftertouch (pressure), the wheel (bend, at rest) and CC 74's rest (timbre)
const exprParts: number[] = [];
kit('mpe-expr', (add, wire) => {
  add('fm1', 0, 0);
  const pt = add('part', 0, 0);
  const osc = add('osc', 0, 0, { wave: 3, level: 0.4 });
  const flt = add('filter', 0, 0, { cutoff: 400, res: 0.3 });
  const vca = add('vca', 0, 0);
  const out = add('output', 0, 0, { level: 0.6 });
  wire(pt, 'pitch', osc, 'pitch'); wire(pt, 'bend', flt, 'morph');
  wire(osc, 'out', flt, 'in'); wire(pt, 'timbre', flt, 'cv'); wire(flt, 'lp12', vca, 'in');
  wire(pt, 'pressure', vca, 'cv'); wire(vca, 'out', out, 'l');
  exprParts.push(pt, osc, flt, vca);
});
polyAsm(tests['mpe-expr'], exprParts, { parts: 4 });
events['mpe-expr'] = [
  [0, 'mpe', 15], [0, 'mpress', 2, 40], [0, 'mtimbre', 2, 20], [0, 'on', 60, 2], [128 * 5, 'mpress', 3, 100], [128 * 5, 'on', 67, 3],
  [128 * 10, 'mtimbre', 2, 110], [128 * 15, 'mbend', 3, 4000], [128 * 20, 'mpress', 2, 127], [128 * 25, 'off', 67, 3],
  [128 * 27, 'mpress', 3, 0], [128 * 27, 'mtimbre', 3, 127], [128 * 35, 'off', 60, 2], [128 * 50, 'mpe', 0],
  [128 * 52, 'at', 90], [128 * 52, 'on', 64, 1], [128 * 60, 'at', 30], [128 * 70, 'off', 64, 1],
];
// poly aftertouch (D-453): each part's pressure output is the higher of its key's poly aftertouch and channel aftertouch;
// a released part follows its key's, a new press starts at 0; with MPE a member note takes the higher of its channel's
// pressure and the master's channel aftertouch and never a key's poly aftertouch, a note on the master channel takes its
// key's
const polyAtParts: number[] = [];
kit('poly-at', (add, wire) => {
  add('fm1', 0, 0);
  const pt = add('part', 0, 0);
  const osc = add('osc', 0, 0, { wave: 2, level: 0.4 });
  const vca = add('vca', 0, 0);
  const out = add('output', 0, 0, { level: 0.6 });
  wire(pt, 'pitch', osc, 'pitch'); wire(osc, 'out', vca, 'in'); wire(pt, 'pressure', vca, 'cv'); wire(vca, 'out', out, 'l');
  polyAtParts.push(pt, osc, vca);
});
polyAsm(tests['poly-at'], polyAtParts, { parts: 4 });
events['poly-at'] = [
  [0, 'on', 60, 1], [0, 'on', 64, 1], [128 * 4, 'polyat', 60, 100], [128 * 8, 'polyat', 64, 40], [128 * 12, 'at', 70],
  [128 * 16, 'polyat', 60, 20], [128 * 20, 'at', 0], [128 * 24, 'off', 60, 1], [128 * 26, 'polyat', 60, 90], [128 * 30, 'on', 60, 1],
  [128 * 36, 'off', 60, 1], [128 * 36, 'off', 64, 1], [128 * 45, 'mpe', 15], [128 * 46, 'mpress', 2, 30], [128 * 46, 'on', 62, 2],
  [128 * 46, 'on', 67, 1], [128 * 50, 'polyat', 67, 110], [128 * 50, 'polyat', 62, 127], [128 * 55, 'at', 60], [128 * 60, 'mpress', 2, 100],
  [128 * 66, 'off', 62, 2], [128 * 66, 'off', 67, 1], [128 * 70, 'at', 0], [128 * 75, 'mpe', 0],
];
// a paraphonic group (#125): three oscillator parts and no envelope of their own, summed into one filter and VCA that run
// once; each part reaches them at a third (engine.ts paraMix, engine.c para_w), the Part's gate at full
const paraParts: number[] = [];
kit('paraphonic', (add, wire) => {
  add('fm1', 0, 0);
  const pt = add('part', 0, 0);
  const osc = add('osc', 0, 0, { wave: 2, level: 0.6 });
  const flt = add('filter', 0, 0, { cutoff: 1800, res: 0.3 });
  const env = add('adsr', 0, 0, { a: 0.01, d: 0.2, s: 0.6, r: 0.1 });
  const vca = add('vca', 0, 0);
  const out = add('output', 0, 0, { level: 0.7 });
  wire(pt, 'pitch', osc, 'pitch');
  wire(pt, 'gate', env, 'gate');
  wire(osc, 'out', flt, 'in');
  wire(flt, 'lp12', vca, 'in');
  wire(env, 'env', vca, 'cv');
  wire(vca, 'out', out, 'l');
  paraParts.push(pt, osc);
});
polyAsm(tests['paraphonic'], paraParts, { parts: 3 });
events['paraphonic'] = POLY_EVENTS;
// key ranges and channels (allocator channel / low / high): A takes the keys below C4 on any channel (two parts), B the
// keys from C4 up on channel 2 only (two parts), C channel 3 only (one part). Notes on channel 1 above C4 and on channel 4
// above C4 sound nowhere; an off on the wrong channel does not end B's note.
const splits: number[][] = [];
kit('alloc-split', (add, wire) => {
  add('fm1', 0, 0);
  const mix = add('mixer', 0, 0, { l1: 0.5, l2: 0.5, l3: 0.5 });
  const out = add('output', 0, 0, { level: 0.6 });
  [[1, 0], [0, 12], [3, 7]].forEach(([wave, coarse], i) => {
    const pt = add('part', 0, 0);
    const osc = add('osc', 0, 0, { wave, coarse, level: 0.3 });
    const env = add('adsr', 0, 0, { a: 0.005, d: 0.1, s: 0.6, r: 0.08 });
    const vca = add('vca', 0, 0);
    wire(pt, 'pitch', osc, 'pitch');
    wire(pt, 'gate', env, 'gate');
    wire(osc, 'out', vca, 'in');
    wire(env, 'env', vca, 'cv');
    wire(vca, 'out', mix, `in${i + 1}`);
    splits.push([pt, osc, env, vca]);
  });
  wire(mix, 'out', out, 'l');
});
polyAsm(tests['alloc-split'], splits[0], { parts: 2, high: 59 });
polyAsm(tests['alloc-split'], splits[1], { parts: 2, channel: 2, low: 60 });
polyAsm(tests['alloc-split'], splits[2], { parts: 1, channel: 3 });
events['alloc-split'] = [
  [0, 'on', 48, 1],
  [128 * 10, 'on', 64, 1],
  [128 * 20, 'on', 67, 2],
  [128 * 30, 'on', 55, 2],
  [128 * 40, 'on', 72, 3],
  [128 * 50, 'on', 74, 4],
  [128 * 60, 'off', 67, 1],
  [128 * 70, 'off', 48, 1],
  [128 * 80, 'off', 72, 3],
  [128 * 90, 'off', 67, 2],
  [128 * 90, 'off', 55, 2],
  [128 * 90, 'off', 64, 1],
  [128 * 90, 'off', 74, 4],
];
ends['part-flaws'] = 128 * 400;
kit('dyn', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const osc = add('osc', 0, 0, { wave: 2, level: 0.9 });
  const adsr = add('adsr', 0, 0, { a: 0.005, d: 0.2, s: 0.3, r: 0.1 });
  const vca = add('vca', 0, 0);
  const dyn = add('dyn', 0, 0, { thresh: -18, ratio: 8, attack: 0.003, release: 0.08, gain: 6 });
  const osc2 = add('osc', 0, 0, { wave: 0, level: 0.5, coarse: 12 });
  const vca2 = add('vca', 0, 0);
  const mix = add('mixer', 0, 0, { l1: 0.6, l2: 0.4 });
  const out = add('output', 0, 0);
  wire(kb, 'pitch', osc, 'pitch');
  wire(kb, 'pitch', osc2, 'pitch');
  wire(kb, 'gate', adsr, 'gate');
  wire(osc, 'out', vca, 'in');
  wire(adsr, 'env', vca, 'cv');
  wire(vca, 'out', dyn, 'in');
  wire(dyn, 'out', mix, 'in1');
  wire(osc2, 'out', vca2, 'in');
  wire(dyn, 'env', vca2, 'cv');
  wire(vca2, 'out', mix, 'in2');
  wire(mix, 'out', out, 'l');
});
// SIDE = MIDI (D-1273): a steady saw through a Compressor set to MIDI on CC 119, channel 16 (thresh -20 dB, ratio 8, attack
// 3 ms, release 0.25 s, hold 0.1 s: the factory DUCK), an LFO in its side input that it leaves unread; CC 119 at 127 ducks
// it, at 64 less, again while it holds; a CC 119 on channel 15, a CC 118 and a value 0 do nothing. On the right a second
// one listens for note C1 on channel 5 with a 0.03 s hold: its Note On ducks it, CC 36 does not. Both env outputs mixed in.
const SIDE_KEY = (ch: number, msg: number): number => (ch - 1) * 256 + msg;
kit('dyn-side-midi', (add, wire) => {
  const o = add('osc', 0, 0, { wave: 2, level: 0.8 }), lfo = add('lfo', 0, 0, { rate: 3 });
  const d1 = add('dyn', 0, 0, { thresh: -20, ratio: 8, attack: 0.003, release: 0.25, sidesrc: 1, sidech: 16, sidemsg: 119, hold: 0.1 });
  const d2 = add('dyn', 0, 0, { thresh: -20, ratio: 8, attack: 0.003, release: 0.1, sidesrc: 1, sidech: 5, sidemsg: 128 + 36, hold: 0.03 });
  const ml = add('mixer', 0, 0, { l1: 1, l2: 0.2 }), mr = add('mixer', 0, 0, { l1: 1, l2: 0.2 });
  const out = add('output', 0, 0, { level: 0.6 });
  wire(o, 'out', d1, 'in'); wire(lfo, 'out', d1, 'side'); wire(o, 'out', d2, 'in');
  wire(d1, 'out', ml, 'in1'); wire(d1, 'env', ml, 'in2'); wire(d2, 'out', mr, 'in1'); wire(d2, 'env', mr, 'in2');
  wire(ml, 'out', out, 'l'); wire(mr, 'out', out, 'r');
});
events['dyn-side-midi'] = [
  [128 * 10, 'side', SIDE_KEY(16, 119), 127], [128 * 25, 'side', SIDE_KEY(5, 128 + 36), 100], [128 * 50, 'side', SIDE_KEY(16, 119), 64],
  [128 * 58, 'side', SIDE_KEY(16, 119), 127], [128 * 90, 'side', SIDE_KEY(15, 119), 127], [128 * 95, 'side', SIDE_KEY(16, 118), 127],
  [128 * 100, 'side', SIDE_KEY(16, 119), 0], [128 * 105, 'side', SIDE_KEY(5, 36), 127], [128 * 130, 'side', SIDE_KEY(5, 128 + 36), 40],
  [128 * 130, 'side', SIDE_KEY(16, 119), 100],
];
// SIDE = MIDI with an MPE zone (D-1273, D-1369): mpe-poly's parts through a Compressor set to MIDI on CC 119, channel 16 (a
// member channel), while the zone plays on channels 2..7 and a note plays on channel 16 too: the CCs duck the sound and
// change no note, the note on channel 16 still plays its part
const mpeSideParts: number[] = [];
kit('mpe-side', (add, wire) => {
  add('fm1', 0, 0);
  const pt = add('part', 0, 0);
  const osc = add('osc', 0, 0, { wave: 2, level: 0.3 });
  const env = add('adsr', 0, 0, { a: 0.01, d: 0.1, s: 0.6, r: 0.15 });
  const vca = add('vca', 0, 0);
  const d = add('dyn', 0, 0, { thresh: -20, ratio: 8, attack: 0.003, release: 0.25, sidesrc: 1 });
  const out = add('output', 0, 0, { level: 0.6 });
  wire(pt, 'pitch', osc, 'pitch'); wire(pt, 'gate', env, 'gate');
  wire(osc, 'out', vca, 'in'); wire(env, 'env', vca, 'cv'); wire(vca, 'out', d, 'in'); wire(d, 'out', out, 'l');
  mpeSideParts.push(pt, osc, env, vca);
});
polyAsm(tests['mpe-side'], mpeSideParts, { parts: 4 });
events['mpe-side'] = [
  [0, 'mpe', 15], [0, 'on', 60, 2], [0, 'on', 64, 3], [128 * 10, 'side', SIDE_KEY(16, 119), 127], [128 * 12, 'mbend', 2, 1500],
  [128 * 20, 'on', 67, 16], [128 * 30, 'side', SIDE_KEY(16, 119), 127], [128 * 40, 'mpress', 16, 90], [128 * 45, 'side', SIDE_KEY(16, 119), 0],
  [128 * 60, 'off', 64, 3], [128 * 70, 'side', SIDE_KEY(16, 119), 110], [128 * 90, 'off', 60, 2], [128 * 100, 'off', 67, 16],
];
// the Limiter (#1019): a played saw driven 18 dB into a -3 dB ceiling with lookahead (left), its gain reduction on a
// second VCA (right)
kit('limit', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const osc = add('osc', 0, 0, { wave: 2, level: 0.9 });
  const adsr = add('adsr', 0, 0, { a: 0.002, d: 0.2, s: 0.4, r: 0.1 });
  const vca = add('vca', 0, 0);
  const lim = add('limit', 0, 0, { ceiling: -3, release: 0.05, gain: 18 });
  const osc2 = add('osc', 0, 0, { wave: 0, level: 0.5, coarse: 12 });
  const vca2 = add('vca', 0, 0);
  const out = add('output', 0, 0);
  wire(kb, 'pitch', osc, 'pitch');
  wire(kb, 'pitch', osc2, 'pitch');
  wire(kb, 'gate', adsr, 'gate');
  wire(osc, 'out', vca, 'in');
  wire(adsr, 'env', vca, 'cv');
  wire(vca, 'out', lim, 'in');
  wire(lim, 'out', out, 'l');
  wire(osc2, 'out', vca2, 'in');
  wire(lim, 'gr', vca2, 'cv');
  wire(vca2, 'out', out, 'r');
});
// a feedback loop with the Limiter in it, without lookahead: its output back into the mixer that feeds it, louder than
// it came, the ceiling swept by an LFO on p1 (left: out, right: gr)
kit('limit-loop', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const osc = add('osc', 0, 0, { wave: 1, level: 0.6 });
  const mix = add('mixer', 0, 0, { l1: 0.5, l2: 1.8 });
  const lfo = add('lfo', 0, 0, { rate: 3 });
  const lim = add('limit', 0, 0, { ceiling: -6, release: 0.2, gain: 6, ahead: 0 }, { map: { p1: ['ceiling'] } });
  const out = add('output', 0, 0);
  wire(kb, 'pitch', osc, 'pitch');
  wire(osc, 'out', mix, 'in1');
  wire(mix, 'out', lim, 'in');
  wire(lim, 'out', mix, 'in2');
  wire(lfo, 'out', lim, 'p1');
  wire(lim, 'out', out, 'l');
  wire(lim, 'gr', out, 'r');
});
// the Limiter per voice in a poly assembly (three parts, a lookahead line each)
kit('limit-poly', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const osc = add('osc', 0, 0, { wave: 2, level: 0.9 });
  const adsr = add('adsr', 0, 0, { a: 0.001, d: 0.3, s: 0.6, r: 0.2 });
  const vca = add('vca', 0, 0);
  const lim = add('limit', 0, 0, { ceiling: -9, release: 0.1, gain: 12 });
  const out = add('output', 0, 0);
  wire(kb, 'pitch', osc, 'pitch');
  wire(kb, 'gate', adsr, 'gate');
  wire(osc, 'out', vca, 'in');
  wire(adsr, 'env', vca, 'cv');
  wire(vca, 'out', lim, 'in');
  wire(lim, 'out', out, 'l');
}, 3);
// the Follower (the MS-20's ESP): its pitch and envelope outputs on a played saw (left: pitch in octaves, right: env)
kit('esp-pitch', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const osc = add('osc', 0, 0, { wave: 2, level: 0.5 });
  const adsr = add('adsr', 0, 0, { a: 0.01, d: 0.2, s: 0.5, r: 0.1 });
  const vca = add('vca', 0, 0);
  const esp = add('esp', 0, 0, { level: 1.5, lowcut: 60, highcut: 1500, thresh: 0.2 });
  const out = add('output', 0, 0, { level: 0.5 });
  wire(kb, 'pitch', osc, 'pitch');
  wire(kb, 'gate', adsr, 'gate');
  wire(osc, 'out', vca, 'in');
  wire(adsr, 'env', vca, 'cv');
  wire(vca, 'out', esp, 'in');
  wire(esp, 'pitch', out, 'l');
  wire(esp, 'env', out, 'r');
});
// the manual's patch (F-V CV OUT to a VCO, TRIG OUT to an envelope, ENV OUT to the VCA) with cv adjust a fifth up, and the
// band-passed signal mixed in
kit('esp-follow', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const src = add('osc', 0, 0, { wave: 0, level: 0.6, coarse: -12 });
  const esp = add('esp', 0, 0, { level: 1, lowcut: 40, highcut: 800, cvadj: 7, thresh: 0.15 });
  const osc = add('osc', 0, 0, { wave: 2, level: 0.5 });
  const adsr = add('adsr', 0, 0, { a: 0.005, d: 0.1, s: 0.6, r: 0.2 });
  const vca = add('vca', 0, 0);
  const vca2 = add('vca', 0, 0);
  const mix = add('mixer', 0, 0, { l1: 0.6, l2: 0.3 });
  const out = add('output', 0, 0);
  const gate = add('adsr', 0, 0, { a: 0.001, d: 0.001, s: 1, r: 0.05 });
  const amp = add('vca', 0, 0);
  wire(kb, 'pitch', src, 'pitch');
  wire(kb, 'gate', gate, 'gate');
  wire(src, 'out', amp, 'in');
  wire(gate, 'env', amp, 'cv');
  wire(amp, 'out', esp, 'in');
  wire(esp, 'pitch', osc, 'pitch');
  wire(esp, 'trig', adsr, 'gate');
  wire(osc, 'out', vca, 'in');
  wire(adsr, 'env', vca, 'cv');
  wire(vca, 'out', vca2, 'in');
  wire(esp, 'env', vca2, 'cv');
  wire(vca2, 'out', mix, 'in1');
  wire(esp, 'bp', mix, 'in2');
  wire(mix, 'out', out, 'l');
});
kit('math-logic', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const lfo1 = add('lfo', 0, 0, { wave: 3, rate: 3, depth: 1 });
  const lfo2 = add('lfo', 0, 0, { wave: 3, rate: 5, depth: 1 });
  const lfo3 = add('lfo', 0, 0, { wave: 1, rate: 0.7, depth: 1 });
  const lg = add('logic', 0, 0);
  const mt = add('math', 0, 0, { ka: 0.5, kb: 0.3, off: 0.1 });
  const osc = add('osc', 0, 0, { wave: 2, level: 0.7 });
  const adsr = add('adsr', 0, 0, { a: 0.002, d: 0.08, s: 0.2, r: 0.05 });
  const vca = add('vca', 0, 0);
  const vca2 = add('vca', 0, 0);
  const out = add('output', 0, 0);
  wire(kb, 'pitch', osc, 'pitch');
  wire(lfo1, 'out', lg, 'a');
  wire(lfo2, 'out', lg, 'b');
  wire(lg, 'xor', adsr, 'gate');
  wire(osc, 'out', vca, 'in');
  wire(adsr, 'env', vca, 'cv');
  wire(lfo3, 'out', mt, 'a');
  wire(lfo1, 'out', mt, 'b');
  wire(mt, 'max', vca2, 'cv');
  wire(vca, 'out', vca2, 'in');
  wire(vca2, 'out', out, 'l');
  wire(mt, 'abs', osc, 'pitch');
});
kit('grain', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const osc = add('osc', 0, 0, { wave: 2, level: 0.7 });
  const adsr = add('adsr', 0, 0, { a: 0.01, d: 0.3, s: 0.5, r: 0.2 });
  const vca = add('vca', 0, 0);
  const lfo = add('lfo', 0, 0, { wave: 3, rate: 6, depth: 1 });
  // size 0.0625 is exact in Q16 and keeps len x rate clear of an integer at 44118 Hz (0.06 put span on the edge: the C
  // engine's exp2 rate is a hair lower than 2^(7/12), so the grains started one sample apart)
  const gr = add('grain', 0, 0, { position: 0.25, size: 0.0625, density: 15, pitch: 7, spray: 0.3, mix: 0.7 });
  const out = add('output', 0, 0);
  wire(kb, 'pitch', osc, 'pitch');
  wire(kb, 'gate', adsr, 'gate');
  wire(osc, 'out', vca, 'in');
  wire(adsr, 'env', vca, 'cv');
  wire(vca, 'out', gr, 'in');
  wire(lfo, 'out', gr, 'trig');
  wire(gr, 'out', out, 'l');
});
// Granular played from the keyboard: the pitch input in octaves on top of the slider (one octave up, so a high key
// reaches the +4 octave clamp), a recorded saw re-pitched by every note
kit('grain-pitch', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const osc = add('osc', 0, 0, { wave: 2, level: 0.7 });
  const gr = add('grain', 0, 0, { position: 0.25, size: 0.0625, density: 25, pitch: 12, spray: 0, mix: 1 });
  const out = add('output', 0, 0);
  wire(osc, 'out', gr, 'in');
  wire(kb, 'pitch', gr, 'pitch');
  wire(gr, 'out', out, 'l');
});
kit('comb', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const osc = add('osc', 0, 0, { wave: 2, level: 0.5 });
  const cb = add('comb', 0, 0, { fb: -0.85, damp: 0.3, mix: 0.8, coarse: 7 });
  const out = add('output', 0, 0);
  wire(kb, 'pitch', osc, 'pitch');
  wire(kb, 'pitch', cb, 'pitch');
  wire(osc, 'out', cb, 'in');
  wire(cb, 'out', out, 'l');
});
// the phase distortion oscillator: each bend at a fixed dcw, a second waveform on the odd cycles (a bend with a
// resonance), one note three octaves up where the band limit holds the dcw back
const pdMix = (oscs: Record<string, number>[], extra?: (add: Parameters<Build>[0], wire: Parameters<Build>[1], kb: number, ids: number[]) => void): Build =>
  (add, wire) => {
    const kb = add('fm1', 0, 0);
    const mix = add('mixer', 0, 0, { l1: 0.25, l2: 0.25, l3: 0.25, l4: 0.25 });
    const out = add('output', 0, 0);
    const ids = oscs.map((p, i) => {
      const o = add('pd', 0, 0, { level: 0.9, ...p });
      wire(kb, 'pitch', o, 'pitch');
      wire(o, 'out', mix, `in${i + 1}`);
      return o;
    });
    extra?.(add, wire, kb, ids);
    wire(mix, 'out', out, 'l');
  };
kit('pd-bends', pdMix([{ wave: 0, dcw: 1 }, { wave: 1, dcw: 0.7, coarse: -12 }, { wave: 2, dcw: 0.5 }, { wave: 3, dcw: 0.9, coarse: 12 }]));
kit('pd-alt', pdMix([{ wave: 4, dcw: 0.8 }, { wave: 0, wave2: 3, dcw: 0.6 }, { wave: 1, wave2: 6, dcw: 0.7, range: 2 }, { wave: 2, dcw: 1, coarse: 36 }]));
// the resonance windows with the dcw from an envelope (its input; the parameter 0), sync from a slower oscillator, phase
// modulation from a sine
kit('pd-reso', pdMix([{ wave: 5, dcw: 0, range: 3 }, { wave: 6, dcw: 0, range: 4 }, { wave: 7, dcw: 0.2, range: 2.5, coarse: 12 }, { wave: 0, dcw: 0.4, pm: 1.5 }], (add, wire, kb, ids) => {
  const env = add('adsr', 0, 0, { a: 0.2, d: 0.6, s: 0.4, r: 0.3 });
  wire(kb, 'gate', env, 'gate');
  for (const o of ids.slice(0, 3)) wire(env, 'env', o, 'dcw');
  const sy = add('osc', 0, 0, { wave: 3, coarse: -19, level: 1 });
  wire(kb, 'pitch', sy, 'pitch');
  wire(sy, 'out', ids[1], 'sync');
  const mod = add('osc', 0, 0, { wave: 0, coarse: 7, level: 1 });
  wire(kb, 'pitch', mod, 'pitch');
  wire(mod, 'out', ids[3], 'pm');
}));
kit('modal', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const pl = add('pulse', 0, 0, { time: 0.002 });
  const nz = add('noise', 0, 0, { level: 0.8 });
  const vca = add('vca', 0, 0);
  const md = add('modal', 0, 0, { decay: 1.2, struct: 0.4, bright: 0.6, damp: 0.4 });
  const out = add('output', 0, 0);
  wire(kb, 'gate', pl, 'trig');
  wire(nz, 'out', vca, 'in');
  wire(pl, 'out', vca, 'cv');
  wire(vca, 'out', md, 'in');
  wire(kb, 'pitch', md, 'pitch');
  wire(md, 'out', out, 'l');
});
// rates and modal settings that move every block (LFOs into p1 / p2): the firmware works their divisions out only when
// they change (#289), so this kit checks it notices each change
kit('moving-rates', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const l1 = add('lfo', 0, 0, { wave: 1, rate: 3.1, depth: 0.9 });
  const l2 = add('lfo', 0, 0, { wave: 4, rate: 7, depth: 0.7 });
  const ad = add('adsr', 0, 0, { a: 0.02, d: 0.15, s: 0.5, r: 0.2 }, { map: { p1: ['a', 'r'], p2: ['d'] } });
  const en = add('env', 0, 0, {}, { map: { p1: ['r1', 'r3'], p2: ['r2', 'r4'] } });
  const nz = add('noise', 0, 0, { level: 0.3 });
  const md = add('modal', 0, 0, { decay: 0.8, struct: 0.3, bright: 0.5, damp: 0.3 }, { map: { p1: ['decay'], p2: ['bright', 'damp'] } });
  const o = add('osc', 0, 0, { wave: 3, pw: 0.4, level: 0.7 });
  const va = add('vca', 0, 0);
  const vb = add('vca', 0, 0);
  const mix = add('mixer', 0, 0, { l1: 0.4, l2: 0.4, l3: 0.4 });
  const out = add('output', 0, 0);
  [ad, en, md].forEach((m) => { wire(l1, 'out', m, 'p1'); wire(l2, 'out', m, 'p2'); });
  wire(kb, 'gate', ad, 'gate');
  wire(kb, 'gate', en, 'gate');
  wire(kb, 'pitch', o, 'pitch');
  wire(o, 'out', va, 'in');
  wire(ad, 'env', va, 'cv');
  wire(o, 'out', vb, 'in');
  wire(en, 'env', vb, 'cv');
  wire(nz, 'out', md, 'in');   // a steady input, so the gains (bright) count all the time
  wire(kb, 'pitch', md, 'pitch');
  wire(va, 'out', mix, 'in1');
  wire(vb, 'out', mix, 'in2');
  wire(md, 'out', mix, 'in3');
  wire(mix, 'out', out, 'l');
});
// #840: a ring with no input falls to exactly zero on the FM-1, as in the editor. A fixed-point two-pole recursion with
// rounded products holds its modes ringing for ever (66 dB down, steady), and a decay rate in Q16 octaves rings 2.5 s for
// 3 s and 5 s for 7.4 s. The gamelan assembly as the report plays it (a new patch, pitch, gate and output wired, one
// note), and a low ring at the longest decay with no damping, each rendered past the end of its ring.
{
  const p = newPatch(DEFS, 'gamelan tail');
  const main = p.modules.find((m) => m.type === 'fm1')!, out = p.modules.find((m) => m.type === 'output')!;
  const a = insertAssembly(p, DEFS, FACTORY.find((d) => d.name === 'gamelan')!, 300, 300);
  for (const i of a.inputs) {
    const from = (['pitch', 'gate'] as const).find((k) => i.port === k || i.label === k);
    if (from) connect(p, DEFS, { module: main.id, port: from }, { module: i.module, port: i.port });
  }
  for (const o of a.outputs) connect(p, DEFS, { module: o.module, port: o.port }, { module: out.id, port: 'l' });
  tests['gamelan-tail'] = p;
  events['gamelan-tail'] = [[0, 'on', 60], [128 * 172, 'off', 60]];
  ends['gamelan-tail'] = 128 * 1400;
}
// every other factory assembly with a Resonator (the float kernel of D-1112, #979), each in a new patch with Main's pitch
// and gate on the inputs of those names (the resonator bank's `in` struck by the gate), two notes, then its tail. The drum
// kit plays in the 808 Kit's kits; the glass bell is left out, its frequency shifter's output being 5.5 % off the
// reference with either Resonator
for (const name of ['bowed glass', 'kalimba', 'marimba', 'rain', 'resonator bank', 'rim', 'tabla', 'tom']) {
  const key = `modal-${name.replace(/ /g, '-')}`;
  const p = newPatch(DEFS, key);
  const main = p.modules.find((m) => m.type === 'fm1')!, out = p.modules.find((m) => m.type === 'output')!;
  const a = insertAssembly(p, DEFS, FACTORY.find((d) => d.name === name)!, 300, 300);
  for (const i of a.inputs) {
    const from = i.port === 'in' ? 'gate' : (['pitch', 'gate'] as const).find((k) => i.port === k || i.label === k);
    if (from && !connect(p, DEFS, { module: main.id, port: from }, { module: i.module, port: i.port })) throw new Error(`${key}: ${from}`);
  }
  for (const o of a.outputs) connect(p, DEFS, { module: o.module, port: o.port }, { module: out.id, port: 'l' });
  tests[key] = p;
  events[key] = [[0, 'on', 60], [128 * 60, 'off', 60], [128 * 200, 'on', 67], [128 * 260, 'off', 67]];
  ends[key] = 128 * 700;
}
kit('modal-long', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const pl = add('pulse', 0, 0, { time: 0.002 });
  const hit = add('scale', 0, 0, { gain: 0.015, offset: 0 });
  const md = add('modal', 0, 0, { coarse: -12, decay: 5, struct: 0, bright: 0.2, damp: 0 });
  const out = add('output', 0, 0);
  wire(kb, 'gate', pl, 'trig');
  wire(pl, 'out', hit, 'in');
  wire(hit, 'out', md, 'in');
  wire(kb, 'pitch', md, 'pitch');
  wire(md, 'out', out, 'l');
});
events['modal-long'] = [[0, 'on', 48], [128 * 40, 'off', 48]];
ends['modal-long'] = 128 * 3000;
// the eight-step envelope: a sustain mid-way (the release jumps past it, rising and falling steps after it), sus off (the
// steps run through the gate), sus = end; its rates moved by LFOs (the firmware caches one step's rates)
kit('env8', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const l1 = add('lfo', 0, 0, { wave: 1, rate: 2.3, depth: 0.8 });
  const steps = { l1: 1, r1: 0.004, l2: 0.3, r2: 0.05, l3: 0.7, r3: 0.08, l4: 0.5, r4: 0.03, l5: 0.9, r5: 0.06, l6: 0.2, r6: 0.1, l7: 0.6, r7: 0.02, l8: 0, r8: 0.15 };
  const ea = add('env8', 0, 0, { ...steps, sus: 3, end: 8 }, { map: { p1: ['r2', 'r5', 'l4'] } });
  const l2 = add('lfo', 0, 0, { wave: 3, rate: 1.7, depth: 1 });
  const eb = add('env8', 0, 0, { ...steps, sus: 1, end: 6 }, { map: { p2: ['sus', 'end'] }, att: [1, 0.25] }); // sus and end moved (u32 masks)
  const ec = add('env8', 0, 0, { ...steps, sus: 5, end: 5 });
  const mix = add('mixer', 0, 0, { l1: 0.4, l2: 0.4, l3: 0.4 });
  const out = add('output', 0, 0);
  wire(l1, 'out', ea, 'p1');
  wire(l2, 'out', eb, 'p2');
  [ea, eb, ec].forEach((e, i) => {
    const o = add('osc', 0, 0, { wave: i + 1, coarse: i * 7 - 7, level: 0.7 });
    const v = add('vca', 0, 0);
    wire(kb, 'pitch', o, 'pitch');
    wire(kb, 'gate', e, 'gate');
    wire(o, 'out', v, 'in');
    wire(e, 'env', v, 'cv');
    wire(v, 'out', mix, `in${i + 1}`);
  });
  wire(mix, 'out', out, 'l');
});
// the gate also routed to ec's end (a u32 route mask): held, all eight steps; let go, the end is 5
tests['env8'].modules.filter((m) => m.type === 'env8')[2].inputMap = { gate: ['end'] };
// in a poly assembly, with the env flaw: released parts go idle once their steps have run
const env8Parts: number[] = [];
kit('env8-poly', (add, wire) => {
  add('fm1', 0, 0);
  const pt = add('part', 0, 0);
  const o = add('osc', 0, 0, { wave: 2, level: 0.5 });
  const e = add('env8', 0, 0, { l1: 1, r1: 0.003, l2: 0.4, r2: 0.08, l3: 0.6, r3: 0.05, l4: 0.1, r4: 0.06, l5: 0.3, r5: 0.04, l6: 0, r6: 0.1, sus: 3, end: 6 });
  const v = add('vca', 0, 0);
  const out = add('output', 0, 0, { level: 0.6 });
  wire(pt, 'pitch', o, 'pitch');
  wire(pt, 'gate', e, 'gate');
  wire(o, 'out', v, 'in');
  wire(e, 'env', v, 'cv');
  wire(v, 'out', out, 'l');
  env8Parts.push(pt, o, e, v);
});
polyAsm(tests['env8-poly'], env8Parts, { parts: 4, flaws: [{ detune: 0, drift: 0, bright: 0, env: 40, level: 100 }, { detune: 0, drift: 0, bright: 0, env: -30, level: 100 }] });
events['env8-poly'] = POLY_EVENTS;
// idle parts' checks staggered (#434): two poly groups of eight parts, one note held through several IDLE_CHECK periods
// (the rest idle since the load), a second note released into idle; firmware/test/idle_test.c also checks that no two
// idle parts run their check in one block
const idleParts: number[][] = [[], []];
kit('idle-stagger', (add, wire) => {
  add('fm1', 0, 0);
  const out = add('output', 0, 0, { level: 0.3 });
  for (const ids of idleParts) {
    const pt = add('part', 0, 0);
    const o = add('osc', 0, 0, { wave: 2, level: 0.5 });
    const e = add('adsr', 0, 0, { a: 0.005, d: 0.1, s: 0.6, r: 0.05 });
    const v = add('vca', 0, 0);
    wire(pt, 'pitch', o, 'pitch');
    wire(pt, 'gate', e, 'gate');
    wire(o, 'out', v, 'in');
    wire(e, 'env', v, 'cv');
    wire(v, 'out', out, 'l');
    ids.push(pt, o, e, v);
  }
});
for (const ids of idleParts) polyAsm(tests['idle-stagger'], ids, { parts: 8 });
events['idle-stagger'] = [[0, 'on', 60], [128 * 40, 'on', 64], [128 * 48, 'off', 64], [128 * 200, 'off', 60]];
ends['idle-stagger'] = 128 * 240;
const rateEnvParts: number[] = [];
kit('rateenv-poly', (add, wire) => {
  const main = add('fm1', 0, 0), pt = add('part', 0, 0), env = add('rateenv', 0, 0, { ar: 24, d1r: 24, d1l: 12, d2r: 0, rr: 15, krs: 2 });
  const out = add('output', 0, 0, { level: 0.2 });
  wire(pt, 'gate', env, 'gate'); wire(pt, 'pitch', env, 'pitch'); wire(main, 'sustain', env, 'hold');
  wire(env, 'env', out, 'l'); rateEnvParts.push(pt, env);
});
polyAsm(tests['rateenv-poly'], rateEnvParts, { parts: 4 });
events['rateenv-poly'] = POLY_EVENTS;
kit('rateenv-live', (add, wire) => {
  const main = add('fm1', 0, 0), env = add('rateenv', 0, 0, { ar: 0, d1r: 0, d1l: 0, d2r: 0, rr: 0, krs: 0 },
    { map: { p1: ['ar', 'd1r', 'd1l', 'd2r', 'rr', 'krs'] } });
  const out = add('output', 0, 0, { level: 1 });
  wire(main, 'gate', env, 'gate'); wire(main, 'pitch', env, 'pitch'); wire(main, 'mod', env, 'p1');
  wire(env, 'env', out, 'l');
});
events['rateenv-live'] = [[0, 'on', 60], [128 * 20, 'cc', 1, 64], [128 * 50, 'cc', 1, 127],
  [128 * 70, 'cc', 1, 0], [128 * 100, 'cc', 1, 96], [128 * 110, 'off', 60]];
kit('shift', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const osc = add('osc', 0, 0, { wave: 2, level: 0.6 });
  const lfo = add('lfo', 0, 0, { wave: 1, rate: 0.5, depth: 1 });
  const sh = add('shift', 0, 0, { shift: 80, cvamt: 200, mix: 0.9 });
  const out = add('output', 0, 0);
  wire(kb, 'pitch', osc, 'pitch');
  wire(osc, 'out', sh, 'in');
  wire(lfo, 'out', sh, 'cv');
  wire(sh, 'up', out, 'l');
  wire(sh, 'down', out, 'r');
});
// the Freq shifter's pm input (#1337, format 70): shift-pm, a wavetable as the carrier of a 2:1 sine modulator at 0 Hz (up
// phase modulated forward, down backward), its index swept by an LFO on p1; shift-pm-moving, a saw shifted by 30 Hz with
// cv while a sine phase modulates it too, mix 0.8
kit('shift-pm', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const wt = add('wavetable', 0, 0, { bank: 2, pos: 0.4, level: 0.7 });
  const mod = add('osc', 0, 0, { wave: 0, coarse: 12, level: 0.8 });
  const lfo = add('lfo', 0, 0, { wave: 1, rate: 0.6, depth: 1 });
  const sh = add('shift', 0, 0, { shift: 0, mix: 1, pm: 2 }, { map: { p1: ['pm'] }, att: [0.5, 1] });
  const out = add('output', 0, 0);
  wire(kb, 'pitch', wt, 'pitch');
  wire(kb, 'pitch', mod, 'pitch');
  wire(wt, 'out', sh, 'in');
  wire(mod, 'out', sh, 'pm');
  wire(lfo, 'out', sh, 'p1');
  wire(sh, 'up', out, 'l');
  wire(sh, 'down', out, 'r');
});
kit('shift-pm-moving', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const osc = add('osc', 0, 0, { wave: 2, level: 0.6 });
  const mod = add('osc', 0, 0, { wave: 0, coarse: -5, level: 1 });
  const lfo = add('lfo', 0, 0, { wave: 1, rate: 0.5, depth: 1 });
  const sh = add('shift', 0, 0, { shift: 30, cvamt: 60, mix: 0.8, pm: 5.5 });
  const out = add('output', 0, 0);
  wire(kb, 'pitch', osc, 'pitch');
  wire(kb, 'pitch', mod, 'pitch');
  wire(osc, 'out', sh, 'in');
  wire(lfo, 'out', sh, 'cv');
  wire(mod, 'out', sh, 'pm');
  wire(sh, 'up', out, 'l');
  wire(sh, 'down', out, 'r');
});
// The DX7 (#1338, format 71): a voice of its own (packed bytes, ModuleInst.voice) played by Main's pitch, gate and vel.
// dx7-voice: algorithm 5, three ratio pairs, the modulators decaying, the LFO's vibrato on the mod wheel row; dx7-alg4-fb
// and dx7-alg6-fb: the DX7's own feedback loops (operator 4 or 5 back to 6) at feedback 7; dx7-opin: a saw replaces
// operator 2's sine (algorithm 1, so it modulates operator 1); dx7-poly: four copies in a Voicing
const dx7Voice = (alg: number, fb: number, ops: [number, number, number][]): string => {
  const b = DX7_INIT_VOICE.slice();
  ops.forEach(([level, coarse, r2], k) => {   // (operator k + 1; the packed voice lists operator 6 first)
    const d = (5 - k) * 17;
    b[d + 1] = r2;
    b[d + 6] = level ? 70 : 99;
    b[d + 14] = level;
    b[d + 15] = coarse << 1;
  });
  b[110] = alg - 1;
  b[111] = fb | (1 << 3);
  b[112] = 40;
  b[114] = 20;
  return voiceHex(b);
};
const dx7Kit = (name: string, voice: string, extra?: (add: Parameters<Build>[0], wire: Parameters<Build>[1], dx: number, kb: number) => void, params: Record<string, number> = {}, voices = 1): void => {
  kit(name, (add, wire) => {
    const kb = add('fm1', 0, 0), out = add('output', 0, 0, { level: 0.5 });
    const dx = add('dx7', 0, 0, params);
    wire(kb, 'pitch', dx, 'pitch'); wire(kb, 'gate', dx, 'gate'); wire(kb, 'vel', dx, 'vel');
    wire(dx, 'out', out, 'l'); wire(dx, 'out', out, 'r');
    extra?.(add, wire, dx, kb);
  }, voices);
  for (const m of tests[name].modules) if (m.type === 'dx7') m.voice = voice;
};
dx7Kit('dx7-voice', dx7Voice(5, 3, [[99, 1, 60], [80, 1, 40], [99, 1, 60], [70, 3, 35], [95, 2, 55], [75, 7, 30]]), undefined, { mod: 0.7, range: 60 });
dx7Kit('dx7-alg4-fb', dx7Voice(4, 7, [[99, 1, 50], [85, 2, 40], [70, 1, 45], [90, 1, 40], [80, 3, 35], [85, 1, 30]]));
dx7Kit('dx7-alg6-fb', dx7Voice(6, 7, [[99, 1, 50], [85, 2, 40], [70, 1, 45], [90, 1, 40], [80, 3, 35], [85, 1, 30]]), undefined, { tune: 30 });
dx7Kit('dx7-opin', dx7Voice(1, 0, [[99, 1, 50], [90, 1, 40], [0, 1, 99], [0, 1, 99], [0, 1, 99], [0, 1, 99]]), (add, wire, dx, kb) => {
  const saw = add('osc', 0, 0, { wave: 2, level: 0.8 });
  wire(kb, 'pitch', saw, 'pitch');
  wire(saw, 'out', dx, 'op2');
});
dx7Kit('dx7-poly', dx7Voice(5, 3, [[99, 1, 60], [80, 1, 40], [99, 1, 60], [70, 3, 35], [95, 2, 55], [75, 7, 30]]), undefined, {}, 4);
kit('bypass', (add, wire) => {
  // a bypassed filter (in -> every output), pan (in -> l, r) and LFO (silent, so the level stays at its base)
  const kb = add('fm1', 0, 0);
  const osc = add('osc', 0, 0, { wave: 2, level: 0.7 }, { map: { p1: ['level'] } });
  const lfo = add('lfo', 0, 0, { wave: 1, rate: 3, depth: 1 });
  const flt = add('filter', 0, 0, { cutoff: 120, res: 0.5 });
  const lad = add('ladder', 0, 0, { cutoff: 900, res: 0.3, drive: 2 });
  const pan = add('pan', 0, 0, { pan: 0.8 });
  const out = add('output', 0, 0);
  wire(kb, 'pitch', osc, 'pitch');
  wire(lfo, 'out', osc, 'p1');
  wire(osc, 'out', flt, 'in');
  wire(flt, 'lp24', lad, 'in');
  wire(flt, 'hp', pan, 'pos');
  wire(lad, 'lp24', pan, 'in');
  wire(pan, 'l', out, 'l');
  wire(pan, 'r', out, 'r');
});
for (const m of tests.bypass.modules) if (['filter', 'pan', 'lfo'].includes(m.type)) m.bypass = true;
kit('ladder', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const osc = add('osc', 0, 0, { wave: 2, level: 0.8 });
  const lfo = add('lfo', 0, 0, { wave: 1, rate: 2, depth: 0.6 });
  const lad = add('ladder', 0, 0, { cutoff: 500, res: 0.85, drive: 3, cvamt: 2, track: 1 });
  const mix = add('mixer', 0, 0, { l1: 0.5, l2: 0.3 });
  const out = add('output', 0, 0);
  wire(kb, 'pitch', osc, 'pitch');
  wire(osc, 'out', lad, 'in');
  wire(lfo, 'out', lad, 'cv');
  wire(lad, 'lp24', mix, 'in1');
  wire(lad, 'lp12', mix, 'in2');
  wire(mix, 'out', out, 'l');
});
// #670 the Multimode filter's drive: a saw swept through it at mid and high resonance, quiet and loud, every output; the
// drive with osc on (Sallen 20's filters); its extremes (drive 8, and a drive with res 0, which plays as off)
for (const [name, level, res, drive, osc] of [['filter-drive', 0.8, 0.82, 3, 0], ['filter-drive-quiet', 0.05, 0.82, 3, 0], ['filter-drive-max', 1, 0.6, 8, 0],
  ['filter-drive-osc', 0.5, 0.97, 3, 1], ['filter-drive-nores', 0.8, 0, 8, 0]] as const) {
  kit(name, (add, wire) => {
    const kb = add('fm1', 0, 0);
    const osc = add('osc', 0, 0, { wave: 2, level });
    const lfo = add('lfo', 0, 0, { wave: 0, rate: 0.9, depth: 1 });
    const flt = add('filter', 0, 0, { cutoff: 500, res, cvamt: 2, osc, drive, morph: 0.3 });
    const mix = add('mixer', 0, 0, { l1: 0.4, l2: 0.3, l3: 0.3, l4: 0.2 });
    const out = add('output', 0, 0, { level: 0.5 });
    wire(kb, 'pitch', osc, 'pitch');
    wire(osc, 'out', flt, 'in');
    wire(lfo, 'out', flt, 'cv');
    wire(flt, 'lp12', mix, 'in1');
    wire(flt, 'mix', mix, 'in2');
    wire(flt, 'hp6', mix, 'in3');
    wire(flt, 'peak', mix, 'in4');
    wire(mix, 'out', out, 'l');
  });
}
// #671 the Ladder's diode mode: a saw through it swept by an LFO at no, mid and high resonance; the audio-rate cutoff
// input; driven hard; and at full resonance with a short click into it (the edge of self-oscillation: it rings)
for (const res of [0, 0.5, 0.9]) {
  kit(`ladder-diode-${res}`, (add, wire) => {
    const kb = add('fm1', 0, 0);
    const osc = add('osc', 0, 0, { wave: 2, level: 0.8 });
    const lfo = add('lfo', 0, 0, { wave: 1, rate: 2, depth: 0.6 });
    const lad = add('ladder', 0, 0, { cutoff: 700, res, drive: 1, cvamt: 2, track: 1, diode: 1 });
    const mix = add('mixer', 0, 0, { l1: 1, l2: 0.6 });
    const out = add('output', 0, 0);
    wire(kb, 'pitch', osc, 'pitch');
    wire(osc, 'out', lad, 'in');
    wire(lfo, 'out', lad, 'cv');
    wire(lad, 'lp24', mix, 'in1');
    wire(lad, 'lp12', mix, 'in2');
    wire(mix, 'out', out, 'l');
  });
}
kit('ladder-diode-drive', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const osc = add('osc', 0, 0, { wave: 3, level: 1 });
  const lad = add('ladder', 0, 0, { cutoff: 3000, res: 0.7, drive: 8, cvamt: 1, diode: 1 });
  const out = add('output', 0, 0);
  wire(kb, 'pitch', osc, 'pitch');
  wire(osc, 'out', lad, 'in');
  wire(lad, 'lp24', out, 'l');
});
kit('ladder-diode-fm', (add, wire) => {
  const input = add('osc', 0, 0, { wave: 2, level: 0.4 });
  const fm = add('osc', 0, 0, { wave: 0, coarse: 17, level: 0.6 });
  const cv = add('const', 0, 0, { value: 0.15 });
  const lad = add('ladder', 0, 0, { cutoff: 800, cvamt: 3, res: 0.5, diode: 1 });
  const out = add('output', 0, 0, { level: 1 });
  wire(input, 'out', lad, 'in');
  wire(fm, 'out', lad, 'fm');
  wire(cv, 'out', lad, 'cv');
  wire(lad, 'lp24', out, 'l');
  wire(lad, 'lp12', out, 'r');
});
kit('ladder-diode-self', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const env = add('adsr', 0, 0, { a: 0.001, d: 0.004, s: 0, r: 0.004 });
  const lad = add('ladder', 0, 0, { cutoff: 440, res: 1, drive: 1, diode: 1 });
  const out = add('output', 0, 0, { level: 1 });
  wire(kb, 'gate', env, 'gate');
  wire(env, 'env', lad, 'in');
  wire(lad, 'lp24', out, 'l');
  wire(lad, 'lp12', out, 'r');
});
// #672 the Ladder's saturator at every stage: pushed (drive 3.5, emphasis 0.55, Monolith D's A/B) and at its extremes
for (const [name, drive, res] of [['ladder-stsat', 3.5, 0.55], ['ladder-stsat-max', 8, 1], ['ladder-stsat-clean', 1, 0.2]] as const) {
  kit(name, (add, wire) => {
    const kb = add('fm1', 0, 0);
    const osc = add('osc', 0, 0, { wave: 2, level: 0.8 });
    const lfo = add('lfo', 0, 0, { wave: 1, rate: 2, depth: 0.6 });
    const lad = add('ladder', 0, 0, { cutoff: 600, res, drive, cvamt: 2, track: 1, stsat: 1 });
    const mix = add('mixer', 0, 0, { l1: 0.5, l2: 0.3 });
    const out = add('output', 0, 0);
    wire(kb, 'pitch', osc, 'pitch');
    wire(osc, 'out', lad, 'in');
    wire(lfo, 'out', lad, 'cv');
    wire(lad, 'lp24', mix, 'in1');
    wire(lad, 'lp12', mix, 'in2');
    wire(mix, 'out', out, 'l');
  });
}
kit('ladder-stsat-fm', (add, wire) => {
  const input = add('osc', 0, 0, { wave: 2, level: 0.9 });
  const fm = add('osc', 0, 0, { wave: 0, coarse: 17, level: 0.6 });
  const lad = add('ladder', 0, 0, { cutoff: 800, cvamt: 3, res: 0.6, drive: 4, stsat: 1 });
  const out = add('output', 0, 0, { level: 1 });
  wire(input, 'out', lad, 'in');
  wire(fm, 'out', lad, 'fm');
  wire(lad, 'lp24', out, 'l');
});
kit('ladder-audio-fm', (add, wire) => {
  const input = add('osc', 0, 0, { wave: 2, level: .4 });
  const fm = add('osc', 0, 0, { wave: 0, coarse: 17, level: .6 });
  const cv = add('const', 0, 0, { value: .15 });
  const filter = add('ladder', 0, 0, { cutoff: 800, cvamt: 3, res: .3 });
  const out = add('output', 0, 0, { level: 1 });
  wire(input, 'out', filter, 'in');
  wire(fm, 'out', filter, 'fm');
  wire(cv, 'out', filter, 'cv');
  wire(filter, 'lp24', out, 'l');
  wire(filter, 'lp12', out, 'r');
});
kit('fm1-panel', (add, wire) => {
  const pn = add('fm1', 0, 0);
  const m3 = add('macro', 0, 0, { value: 0.4 }); // (Main's knobs were outputs once: Macro modules play their part)
  const m1 = add('macro', 0, 0, { value: 0.2 });
  const osc = add('osc', 0, 0, { wave: 2 }, { map: { p1: ['level'], p2: ['fine'] } });
  const out = add('output', 0, 0);
  wire(pn, 'pitch', osc, 'pitch');
  wire(m3, 'out', osc, 'p1');
  wire(m1, 'out', osc, 'p2');
  wire(osc, 'out', out, 'l');
});
kit('delay-fb', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const osc = add('osc', 0, 0, { wave: 1, level: 0.5 });
  const env = add('adsr', 0, 0, { a: 0.002, d: 0.05, s: 0, r: 0.05 });
  const vca = add('vca', 0, 0);
  const dly = add('delay', 0, 0, { time: 100, fb: 0.6, mix: 0.5 });
  const out = add('output', 0, 0);
  wire(kb, 'pitch', osc, 'pitch');
  wire(kb, 'gate', env, 'gate');
  wire(osc, 'out', vca, 'in');
  wire(env, 'env', vca, 'cv');
  wire(vca, 'out', dly, 'in');
  wire(dly, 'out', out, 'l');
  wire(dly, 'out', out, 'r');
});
const delayKit = (name: string, params: Record<string, number>): void =>
  kit(name, (add, wire) => {
    const kb = add('fm1', 0, 0);
    const osc = add('osc', 0, 0, { wave: 1, level: 0.5 });
    const env = add('adsr', 0, 0, { a: 0.002, d: 0.05, s: 0, r: 0.05 });
    const vca = add('vca', 0, 0);
    const dly = add('delay', 0, 0, { fb: 0.6, mix: 0.5, ...params });
    const out = add('output', 0, 0);
    wire(kb, 'pitch', osc, 'pitch');
    wire(kb, 'gate', env, 'gate');
    wire(osc, 'out', vca, 'in');
    wire(env, 'env', vca, 'cv');
    wire(vca, 'out', dly, 'in');
    wire(dly, 'out', out, 'l');
    wire(dly, 'r', out, 'r');
  });
delayKit('delay-pingpong', { time: 120, pingpong: 1 });
delayKit('delay-sync', { sync: 1, div: 5, bpm: 133 });
delayKit('delay-sync-pingpong', { sync: 1, div: 6, bpm: 90, pingpong: 1 });
// the FM-1's 700 ms line (#273): echoes past the old 521 ms, free, synced (a half note at 120 bpm, cut to the line) and
// ping-pong (half the line)
delayKit('delay-long', { time: 650 });
delayKit('delay-long-sync', { sync: 1, time: 416 });
delayKit('delay-long-pingpong', { time: 700, pingpong: 1 });
// the length row (D-375): a 1.6 s line plays a time past 700 ms (ping-pong: half each side, so 1.5 s reads 800 ms of each
// half's line); a short line cuts a longer time, free and synced; the longest line
delayKit('delay-1600', { time: 1550, fb: 0.5, length: 1600 });
delayKit('delay-1600-pingpong', { time: 1500, pingpong: 1, length: 1600 });
delayKit('delay-length-short', { time: 500, length: 120 });
delayKit('delay-length-short-sync', { sync: 1, time: 416, length: 300 });
delayKit('delay-length-short-pingpong', { time: 90, pingpong: 1, length: 150 });
delayKit('delay-length-1900', { time: 1890, fb: 0.5, length: 1900 });
for (const n of ['delay-long', 'delay-long-sync', 'delay-long-pingpong', 'delay-1600', 'delay-1600-pingpong', 'delay-length-1900']) ends[n] = 128 * 1400;
// the rate row (#659): 22k and 11k hold two and four times the length (a time past the length), ping-pong, synced, the
// swell, the longest (15.1 s), a time that glides (a square LFO on its pin) and a rate that changes while it plays (the
// echoes play on at the new speed, then glide back to the time), with ping-pong, with Tape, between all three rates; a
// loud saw and noise at 22k and 11k (the low pass in front of the line)
delayKit('delay-rate-22k', { time: 1300, fb: 0.5, length: 700, rate: 1 });
delayKit('delay-rate-11k', { time: 2700, fb: 0.5, length: 700, rate: 2 });
delayKit('delay-rate-22k-pingpong', { time: 450, pingpong: 1, length: 500, rate: 1 });
delayKit('delay-rate-11k-sync', { sync: 1, time: 416, length: 300, rate: 2 });
delayKit('delay-rate-11k-swell', { time: 330, fb: 0.8, swell: 1, length: 200, rate: 2 });
delayKit('delay-rate-max', { time: 15070, fb: 0.3, length: 3770, rate: 2 });   // (3770 ms: the longest this kit's arena holds)
for (const n of ['delay-rate-22k', 'delay-rate-11k', 'delay-rate-22k-pingpong']) ends[n] = 128 * 1400;
ends['delay-rate-max'] = 128 * 5300;
const delayModKit = (name: string, params: Record<string, number>, param: string, lfoRate: number, depth: number): void =>
  kit(name, (add, wire) => {
    const kb = add('fm1', 0, 0);
    const osc = add('osc', 0, 0, { wave: 1, level: 0.5 });
    const env = add('adsr', 0, 0, { a: 0.002, d: 0.05, s: 0, r: 0.05 });
    const vca = add('vca', 0, 0);
    const lfo = add('lfo', 0, 0, { wave: 3, rate: lfoRate, depth });
    const dly = add('delay', 0, 0, { fb: 0.6, mix: 0.5, ...params }, { map: { p1: [param] } });
    const out = add('output', 0, 0);
    wire(kb, 'pitch', osc, 'pitch');
    wire(kb, 'gate', env, 'gate');
    wire(osc, 'out', vca, 'in');
    wire(env, 'env', vca, 'cv');
    wire(vca, 'out', dly, 'in');
    wire(lfo, 'out', dly, 'p1');
    wire(dly, 'out', out, 'l');
    wire(dly, 'r', out, 'r');
  });
delayModKit('delay-rate-glide', { time: 400, length: 700, rate: 1 }, 'time', 2.3, 0.3);
delayModKit('delay-rate-glide-pingpong', { time: 300, length: 700, rate: 2, pingpong: 1 }, 'time', 1.7, 0.25);
delayModKit('delay-rate-switch', { time: 180, length: 400, rate: 0 }, 'rate', 1.3, 0.5);
delayModKit('delay-rate-switch-pingpong', { time: 150, length: 500, rate: 0, pingpong: 1 }, 'rate', 1.1, 0.5);
delayModKit('delay-rate-switch-11k', { time: 230, length: 300, rate: 1, fb: 0.7 }, 'rate', 0.9, 1);
delayModKit('delay-rate-switch-tape', { time: 170, length: 400, rate: 0, tape: 1, heads: 3 }, 'rate', 1.2, 0.5);
for (const n of ['delay-rate-glide', 'delay-rate-glide-pingpong', 'delay-rate-switch', 'delay-rate-switch-pingpong', 'delay-rate-switch-11k', 'delay-rate-switch-tape']) ends[n] = 128 * 700;
// the longest length at 44k (#649: what one Delay can take of the arena); a saw and noise at full level into 22k and 11k
delayKit('delay-length-max', { time: 3760, fb: 0.4, length: 3770 });
ends['delay-length-max'] = 128 * 1500;
const delayLoudKit = (name: string, params: Record<string, number>): void =>
  kit(name, (add, wire) => {
    const kb = add('fm1', 0, 0);
    const osc = add('osc', 0, 0, { wave: 1, level: 1 });
    const noise = add('noise', 0, 0, { level: 0.6 });
    const mix = add('mixer', 0, 0, { l1: 1, l2: 1 });
    const dly = add('delay', 0, 0, { fb: 0.5, mix: 1, ...params });
    const out = add('output', 0, 0);
    wire(kb, 'pitch', osc, 'pitch');
    wire(osc, 'out', mix, 'in1');
    wire(noise, 'out', mix, 'in2');
    wire(mix, 'out', dly, 'in');
    wire(dly, 'out', out, 'l');
    wire(dly, 'r', out, 'r');
  });
delayLoudKit('delay-rate-loud-22k', { time: 300, length: 300, rate: 1 });
delayLoudKit('delay-rate-loud-11k', { time: 500, length: 200, rate: 2, pingpong: 1 });
// Tape (#660): the loop's filters and saturation, wow and flutter (none, some, the most), ping-pong, swell, a lower rate,
// every HEADS choice (heads past the line clamp to it), Tape switched on and off while it plays (a pin), the wow moved
delayKit('delay-tape', { time: 220, fb: 0.7, tape: 1, wow: 0.3 });
delayKit('delay-tape-nowow', { time: 180, fb: 0.6, tape: 1, wow: 0 });
delayKit('delay-tape-wow1', { time: 260, fb: 0.6, tape: 1, wow: 1 });
delayKit('delay-tape-pingpong', { time: 150, fb: 0.7, tape: 1, pingpong: 1, heads: 3 });
delayKit('delay-tape-swell', { time: 90, fb: 0.9, tape: 1, swell: 1, heads: 6 });
delayKit('delay-tape-22k', { time: 900, fb: 0.6, tape: 1, rate: 1, heads: 4, length: 700 });
delayKit('delay-tape-11k-pingpong', { time: 700, fb: 0.6, tape: 1, rate: 2, pingpong: 1, heads: 5, length: 700 });
delayKit('delay-tape-heads-2', { time: 120, fb: 0.5, tape: 1, heads: 1 });
delayKit('delay-tape-heads-3', { time: 110, fb: 0.5, tape: 1, heads: 2 });
delayKit('delay-tape-heads-12', { time: 130, fb: 0.6, tape: 1, heads: 3 });
delayKit('delay-tape-heads-13', { time: 100, fb: 0.6, tape: 1, heads: 4 });
delayKit('delay-tape-heads-23', { time: 90, fb: 0.6, tape: 1, heads: 5 });
delayKit('delay-tape-heads-123', { time: 100, fb: 0.8, tape: 1, heads: 6 });
delayKit('delay-tape-heads-clamp', { time: 400, fb: 0.5, tape: 1, heads: 6, length: 600 });
for (const n of ['delay-tape-22k', 'delay-tape-11k-pingpong', 'delay-tape-heads-clamp']) ends[n] = 128 * 900;
delayModKit('delay-tape-switch', { time: 160, length: 500, tape: 0, wow: 0.5 }, 'tape', 1.1, 0.5);
delayModKit('delay-tape-switch-22k', { time: 300, length: 500, tape: 0, rate: 1, heads: 3 }, 'tape', 0.9, 0.5);
delayModKit('delay-tape-switch-pingpong', { time: 140, length: 400, tape: 0, pingpong: 1 }, 'tape', 1.3, 0.5);
delayModKit('delay-tape-glide', { time: 300, length: 700, tape: 1, heads: 3 }, 'time', 2.1, 0.2);
delayModKit('delay-tape-wowmod', { time: 200, length: 500, tape: 1, wow: 0.2 }, 'wow', 3.3, 0.4);
for (const n of ['delay-tape-switch', 'delay-tape-switch-22k', 'delay-tape-switch-pingpong', 'delay-tape-glide', 'delay-tape-wowmod']) ends[n] = 128 * 700;
// several Delays in one patch (the effect memory, D-375): three of different lengths in a chain, the last ping-pong
kit('delays-three', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const osc = add('osc', 0, 0, { wave: 1, level: 0.5 });
  const env = add('adsr', 0, 0, { a: 0.002, d: 0.05, s: 0, r: 0.05 });
  const vca = add('vca', 0, 0);
  const d1 = add('delay', 0, 0, { time: 90, fb: 0.5, mix: 0.5, length: 100 });
  const d2 = add('delay', 0, 0, { time: 310, fb: 0.4, mix: 0.4, length: 1200 });
  const d3 = add('delay', 0, 0, { time: 170, fb: 0.5, mix: 0.5, pingpong: 1, length: 400 });
  const out = add('output', 0, 0);
  wire(kb, 'pitch', osc, 'pitch');
  wire(kb, 'gate', env, 'gate');
  wire(osc, 'out', vca, 'in');
  wire(env, 'env', vca, 'cv');
  wire(vca, 'out', d1, 'in');
  wire(d1, 'out', d2, 'in');
  wire(d2, 'out', d3, 'in');
  wire(d3, 'out', out, 'l');
  wire(d3, 'r', out, 'r');
});
ends['delays-three'] = 128 * 900;
// #351: the extra note lengths (1/32; 1/2T, longer than the ping-pong half, is cut to it) and the swelling feedback
delayKit('delay-sync-note', { sync: 1, note: 1 });
delayKit('delay-sync-note-pingpong', { sync: 1, note: 2, pingpong: 1 });
delayKit('delay-swell', { time: 60, fb: 0.8, swell: 1 });
delayKit('delay-swell-pingpong', { time: 45, fb: 0.95, swell: 1, pingpong: 1 });
kit('feedback-pm', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const osc = add('osc', 0, 0, { wave: 0, pm: 2 });
  const vca = add('vca', 0, 0, { gain: 0.7 });
  const env = add('adsr', 0, 0, { a: 0.01, d: 0.2, s: 0.6, r: 0.2 });
  const out = add('output', 0, 0);
  wire(kb, 'pitch', osc, 'pitch');
  wire(kb, 'gate', env, 'gate');
  wire(osc, 'out', vca, 'in');
  wire(env, 'env', vca, 'cv');
  wire(vca, 'out', osc, 'pm');
  wire(vca, 'out', out, 'l');
});
kit('osc-feedback', (add, wire) => {
  // operator feedback on a sine (saw-like), a square with feedback, both through the envelope
  const kb = add('fm1', 0, 0);
  const a = add('osc', 0, 0, { wave: 0, fb: 0.5 });
  const b = add('osc', 0, 0, { wave: 3, fb: 0.3, coarse: -12, level: 0.4 });
  const vca = add('vca', 0, 0, { gain: 0.6 });
  const env = add('adsr', 0, 0, { a: 0.005, d: 0.3, s: 0.5, r: 0.2 });
  const mix = add('mixer', 0, 0);
  const out = add('output', 0, 0);
  wire(kb, 'pitch', a, 'pitch');
  wire(kb, 'pitch', b, 'pitch');
  wire(kb, 'gate', env, 'gate');
  wire(a, 'out', mix, 'in1');
  wire(b, 'out', mix, 'in2');
  wire(mix, 'out', vca, 'in');
  wire(env, 'env', vca, 'cv');
  wire(vca, 'out', out, 'l');
});
for (const wave of [4, 5]) for (const mode of ['plain', 'unison', 'sync', 'fm', 'feedback']) {
  kit(`osc-wave-${wave}-${mode}`, (add, wire) => {
    const carrier = add('osc', 0, 0, { wave, level: .3, coarse: -12, unison: mode === 'unison' ? 3 : 1,
      detune: 8, pm: mode === 'fm' ? .5 : 0, fb: mode === 'feedback' ? .1 : 0 });
    if (mode === 'sync' || mode === 'fm') {
      const mod = add('osc', 0, 0, { wave: mode === 'sync' ? 3 : 0, coarse: -19, level: .8 });
      wire(mod, 'out', carrier, mode === 'sync' ? 'sync' : 'pm');
    }
    const out = add('output', 0, 0, { level: 1 });
    wire(carrier, 'out', out, 'l');
  });
}
kit('fm-2op', (add, wire) => {
  // two operators: modulator (ratio 2, its own envelope, velocity on the index) into the carrier's pm, carrier feedback 0.2
  const kb = add('fm1', 0, 0);
  const mod = add('osc', 0, 0, { wave: 0, coarse: 12, level: 1 });
  const car = add('osc', 0, 0, { wave: 0, pm: 3, fb: 0.2 });
  const menv = add('adsr', 0, 0, { a: 0.002, d: 0.25, s: 0.2, r: 0.2 });
  const aenv = add('adsr', 0, 0, { a: 0.002, d: 0.8, s: 0.4, r: 0.3 });
  const mvca = add('vca', 0, 0, { gain: 0.4 }, { map: { p1: ['gain'] }, att: [1, 1] });
  const avca = add('vca', 0, 0, { gain: 0.7 });
  const out = add('output', 0, 0);
  wire(kb, 'pitch', mod, 'pitch');
  wire(kb, 'pitch', car, 'pitch');
  wire(kb, 'gate', menv, 'gate');
  wire(kb, 'gate', aenv, 'gate');
  wire(kb, 'vel', mvca, 'p1');
  wire(mod, 'out', mvca, 'in');
  wire(menv, 'env', mvca, 'cv');
  wire(mvca, 'out', car, 'pm');
  wire(car, 'out', avca, 'in');
  wire(aenv, 'env', avca, 'cv');
  wire(avca, 'out', out, 'l');
  wire(avca, 'out', out, 'r');
});
// #518: three modulators into one carrier's pm, pm2 and pm3 (pm3 past the old top of 8 rad), an envelope on the index
// input; a sine carrier (the firmware's sine operator path) and a square one with feedback (its general path)
for (const [name, wave, fb] of [['fm-3pm-index', 0, 0], ['fm-3pm-index-fb', 3, 0.3]] as const)
  kit(name, (add, wire) => {
    const kb = add('fm1', 0, 0);
    const car = add('osc', 0, 0, { wave, fb, pm: 1.5, pm2: 3, pm3: 12, level: 0.8 });
    const env = add('adsr', 0, 0, { a: 0.003, d: 0.3, s: 0.3, r: 0.2 });
    const out = add('output', 0, 0);
    [['pm', 7, 0.5], ['pm2', 12, 0.4], ['pm3', -5, 0.3]].forEach(([port, coarse, level]) => {
      const m = add('osc', 0, 0, { wave: 0, coarse: coarse as number, level: level as number });
      wire(kb, 'pitch', m, 'pitch');
      wire(m, 'out', car, port as string);
    });
    wire(kb, 'pitch', car, 'pitch');
    wire(kb, 'gate', env, 'gate');
    wire(env, 'env', car, 'index');
    wire(car, 'out', out, 'l');
  });
// a carrier with its own name (#518): a device of kind 2 in the device pages section, which eng_load skips like any device
tests['fm-3pm-index'].modules.find((m) => m.type === 'osc' && m.params.pm3 === 12)!.name = 'saw carrier';
kit('fm-pm2-only', (add, wire) => {
  // pm2 alone (no index input): the summed path with one modulator; pm left unpatched
  const kb = add('fm1', 0, 0);
  const mod = add('osc', 0, 0, { wave: 0, coarse: 12, level: 0.9 });
  const car = add('osc', 0, 0, { wave: 2, pm2: 2.5 });
  const out = add('output', 0, 0);
  wire(kb, 'pitch', mod, 'pitch');
  wire(kb, 'pitch', car, 'pitch');
  wire(mod, 'out', car, 'pm2');
  wire(car, 'out', out, 'l');
});
kit('sync-glide-shape', (add, wire) => {
  // key-synced oscillator, a glide on its pitch, a synced LFO on the filter, the result through the shaper in each mode
  const kb = add('fm1', 0, 0);
  const gl = add('glide', 0, 0, { time: 0.08 });
  const osc = add('osc', 0, 0, { wave: 2 });
  const lfo = add('lfo', 0, 0, { wave: 1, rate: 3, depth: 0.5 });
  const flt = add('filter', 0, 0, { cutoff: 900, res: 0.4, cvamt: 2 });
  const env = add('adsr', 0, 0, { a: 0.005, d: 0.3, s: 0.6, r: 0.2 });
  const vca = add('vca', 0, 0, { gain: 0.9 });
  const soft = add('shape', 0, 0, { drive: 4, mode: 0, level: 0.4 });
  const hard = add('shape', 0, 0, { drive: 3, mode: 1, level: 0.3 });
  const fold = add('shape', 0, 0, { drive: 6, mode: 2, level: 0.3 });
  const mix = add('mixer', 0, 0);
  const out = add('output', 0, 0);
  wire(kb, 'pitch', gl, 'in');
  wire(gl, 'out', osc, 'pitch');
  wire(kb, 'gate', osc, 'sync');
  wire(kb, 'gate', lfo, 'reset');
  wire(kb, 'gate', env, 'gate');
  wire(osc, 'out', flt, 'in');
  wire(lfo, 'out', flt, 'cv');
  wire(flt, 'lp12', vca, 'in');
  wire(env, 'env', vca, 'cv');
  wire(vca, 'out', soft, 'in');
  wire(vca, 'out', hard, 'in');
  wire(vca, 'out', fold, 'in');
  wire(soft, 'out', mix, 'in1');
  wire(hard, 'out', mix, 'in2');
  wire(fold, 'out', mix, 'in3');
  wire(mix, 'out', out, 'l');
});
kit(
  'spread',
  (add, wire) => {
    // three voices: spread detunes the oscillators (p1 -> fine) and sets each voice's level (p1 -> gain)
    const kb = add('fm1', 0, 0);
    const osc = add('osc', 0, 0, { wave: 2 }, { map: { p1: ['fine'] }, att: [0.2, 1] });
    const env = add('adsr', 0, 0, { a: 0.005, d: 0.3, s: 0.6, r: 0.2 });
    const vca = add('vca', 0, 0, { gain: 0.4 }, { map: { p1: ['gain'] }, att: [0.3, 1] });
    const out = add('output', 0, 0);
    wire(kb, 'pitch', osc, 'pitch');
    wire(kb, 'spread', osc, 'p1');
    wire(kb, 'spread', vca, 'p1');
    wire(kb, 'gate', env, 'gate');
    wire(osc, 'out', vca, 'in');
    wire(env, 'env', vca, 'cv');
    wire(vca, 'out', out, 'l');
  },
  3,
);
kit('summed-inputs', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const a = add('osc', 0, 0, { wave: 2, coarse: -12, level: 0.4 });
  const b = add('osc', 0, 0, { wave: 3, coarse: 7, level: 0.4 });
  const k = add('const', 0, 0, { value: 0.25 });
  const vca = add('vca', 0, 0);
  const out = add('output', 0, 0);
  wire(kb, 'pitch', a, 'pitch');
  wire(kb, 'pitch', b, 'pitch');
  wire(a, 'out', vca, 'in');
  wire(b, 'out', vca, 'in');
  wire(k, 'out', vca, 'cv');
  wire(vca, 'out', out, 'l');
});

kit('matrix-att', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const lfo = add('lfo', 0, 0, { wave: 0, rate: 3, depth: 1 });
  const k = add('const', 0, 0, { value: 0.5 });
  const osc = add('osc', 0, 0, { wave: 0, level: 0.6 }, { map: { p1: ['level'], p2: ['level'] }, att: [-0.5, 0.3] });
  const flt = add('filter', 0, 0, { cutoff: 800, res: 0.3 }, { map: { p1: ['cutoff', 'res'], p2: ['cvamt'] }, att: [0.3, -1] });
  const out = add('output', 0, 0);
  wire(kb, 'pitch', osc, 'pitch');
  wire(lfo, 'out', osc, 'p1');
  wire(k, 'out', osc, 'p2');
  wire(lfo, 'out', flt, 'p1');
  wire(k, 'out', flt, 'p2');
  wire(osc, 'out', flt, 'in');
  wire(flt, 'lp12', out, 'l');
});

kit('reverb', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const osc = add('osc', 0, 0, { wave: 0, level: 0.8 });
  const env = add('adsr', 0, 0, { a: 0.002, d: 0.05, s: 0, r: 0.05 });
  const vca = add('vca', 0, 0);
  const rv = add('reverb', 0, 0, { size: 0.8, damp: 0.3, mix: 0.6 });
  const out = add('output', 0, 0);
  wire(kb, 'pitch', osc, 'pitch');
  wire(kb, 'gate', env, 'gate');
  wire(osc, 'out', vca, 'in');
  wire(env, 'env', vca, 'cv');
  wire(vca, 'out', rv, 'in');
  wire(rv, 'out', out, 'l');
});
// #351: the reverb frozen once the note has gone in (a slow envelope on p1 turns freeze on)
kit('reverb-freeze', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const osc = add('osc', 0, 0, { wave: 2, level: 0.8 });
  const env = add('adsr', 0, 0, { a: 0.002, d: 0.05, s: 0, r: 0.05 });
  const slow = add('adsr', 0, 0, { a: 0.15, d: 0.1, s: 1, r: 0.05 });
  const vca = add('vca', 0, 0);
  const rv = add('reverb', 0, 0, { size: 0.5, damp: 0.5, mix: 0.7 }, { map: { p1: ['freeze'] } });
  const out = add('output', 0, 0);
  wire(kb, 'pitch', osc, 'pitch');
  wire(kb, 'gate', env, 'gate');
  wire(kb, 'gate', slow, 'gate');
  wire(osc, 'out', vca, 'in');
  wire(env, 'env', vca, 'cv');
  wire(vca, 'out', rv, 'in');
  wire(slow, 'env', rv, 'p1');
  wire(rv, 'out', out, 'l');
});
// #351: Pulse's inf switched on and off by a slow square on p1; the ADSR's long times, its decay also moved by an LFO
kit('pulse-inf', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const trig = add('lfo', 0, 0, { wave: 3, rate: 9, depth: 1 });
  const sw = add('lfo', 0, 0, { wave: 3, rate: 2.3, depth: 1 });
  const pl = add('pulse', 0, 0, { time: 0.02 }, { map: { p1: ['inf'] } });
  const osc = add('osc', 0, 0, { wave: 1, level: 0.7 });
  const vca = add('vca', 0, 0);
  const out = add('output', 0, 0);
  wire(kb, 'pitch', osc, 'pitch');
  wire(trig, 'out', pl, 'trig');
  wire(sw, 'out', pl, 'p1');
  wire(osc, 'out', vca, 'in');
  wire(pl, 'out', vca, 'cv');
  wire(vca, 'out', out, 'l');
});
kit('adsr-long', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const osc = add('osc', 0, 0, { wave: 2, level: 0.6 });
  const lfo = add('lfo', 0, 0, { wave: 1, rate: 3, depth: 0.5 });
  const env = add('adsr', 0, 0, { a: 0.01, d: 0.06, s: 0.3, r: 0.07, long: 1 }, { map: { p1: ['d'] } });
  const vca = add('vca', 0, 0);
  const out = add('output', 0, 0);
  wire(kb, 'pitch', osc, 'pitch');
  wire(kb, 'gate', env, 'gate');
  wire(lfo, 'out', env, 'p1');
  wire(osc, 'out', vca, 'in');
  wire(env, 'env', vca, 'cv');
  wire(vca, 'out', out, 'l');
});
// the SEM's ADS (D-745, format 57): the release falls at the decay's time; `r` (here far off it) is unused
kit('adsr-ads', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const osc = add('osc', 0, 0, { wave: 2, level: 0.6 });
  const env = add('adsr', 0, 0, { a: 0.01, d: 0.12, s: 0.4, r: 2, ads: 1 });
  const vca = add('vca', 0, 0);
  const out = add('output', 0, 0);
  wire(kb, 'pitch', osc, 'pitch');
  wire(kb, 'gate', env, 'gate');
  wire(osc, 'out', vca, 'in');
  wire(env, 'env', vca, 'cv');
  wire(vca, 'out', out, 'l');
});

// polyphony: osc -> filter (its own envelope on cv) -> vca (second envelope) per voice, one delay and the output shared
kit(
  'poly-pluck',
  (add, wire) => {
    const kb = add('fm1', 0, 0);
    const osc = add('osc', 0, 0, { wave: 2, level: 0.5 });
    const fenv = add('adsr', 0, 0, { a: 0.002, d: 0.15, s: 0.1, r: 0.1 });
    const flt = add('filter', 0, 0, { cutoff: 300, res: 0.4, cvamt: 3 });
    const aenv = add('adsr', 0, 0, { a: 0.003, d: 0.4, s: 0.3, r: 0.2 });
    const vca = add('vca', 0, 0);
    const dly = add('delay', 0, 0, { time: 120, fb: 0.4, mix: 0.3 });
    const out = add('output', 0, 0, { level: 0.6 });
    wire(kb, 'pitch', osc, 'pitch');
    wire(kb, 'gate', fenv, 'gate');
    wire(kb, 'gate', aenv, 'gate');
    wire(osc, 'out', flt, 'in');
    wire(fenv, 'env', flt, 'cv');
    wire(flt, 'lp24', vca, 'in');
    wire(aenv, 'env', vca, 'cv');
    wire(vca, 'out', dly, 'in');
    wire(dly, 'out', out, 'l');
    wire(vca, 'out', out, 'r');
  },
  4,
);
// polyphony with shared sources: one LFO (into every voice's filter p1) and one noise (through a per-voice VCA, velocity on
// its p1), a per-voice mixer with two cables into one input, the reverb and output shared; key tracking on the filter
kit(
  'poly-shared',
  (add, wire) => {
    const kb = add('fm1', 0, 0);
    const osc = add('osc', 0, 0, { wave: 3, pw: 0.3, level: 0.4 });
    const sub = add('osc', 0, 0, { wave: 1, coarse: -12, level: 0.3 });
    const lfo = add('lfo', 0, 0, { wave: 0, rate: 2, depth: 0.4 });
    const flt = add('filter', 0, 0, { cutoff: 600, res: 0.3, track: 1 }, { map: { p1: ['cutoff'] }, att: [0.5, 1] });
    const env = add('adsr', 0, 0, { a: 0.005, d: 0.2, s: 0.5, r: 0.15 });
    const nz = add('noise', 0, 0, { level: 0.3 });
    const nvca = add('vca', 0, 0, { gain: 0.5 }, { map: { p1: ['gain'] } });
    const mix = add('mixer', 0, 0, { l1: 0.7, l2: 0.5 });
    const vca = add('vca', 0, 0);
    const rv = add('reverb', 0, 0, { size: 0.6, damp: 0.4, mix: 0.3 });
    const out = add('output', 0, 0, { level: 0.7 });
    wire(kb, 'pitch', osc, 'pitch');
    wire(kb, 'pitch', sub, 'pitch');
    wire(kb, 'gate', env, 'gate');
    wire(lfo, 'out', flt, 'p1');
    wire(osc, 'out', flt, 'in');
    wire(sub, 'out', flt, 'in');
    wire(nz, 'out', nvca, 'in');
    wire(env, 'env', nvca, 'cv');
    wire(kb, 'vel', nvca, 'p1');
    wire(flt, 'lp12', mix, 'in1');
    wire(nvca, 'out', mix, 'in2');
    wire(mix, 'out', vca, 'in');
    wire(env, 'env', vca, 'cv');
    wire(vca, 'out', rv, 'in');
    wire(rv, 'out', out, 'l');
    wire(rv, 'out', out, 'r');
  },
  3,
);
// a feedback cable inside a voice (the VCA back into the oscillator's phase) and a shared delay fed back into every voice's mixer
kit(
  'poly-feedback',
  (add, wire) => {
    const kb = add('fm1', 0, 0);
    const osc = add('osc', 0, 0, { wave: 0, pm: 1.5, level: 0.6 });
    const env = add('adsr', 0, 0, { a: 0.01, d: 0.3, s: 0.4, r: 0.2 });
    const vca = add('vca', 0, 0, { gain: 0.6 });
    const mix = add('mixer', 0, 0, { l1: 0.8, l2: 0.3 });
    const dly = add('delay', 0, 0, { time: 90, fb: 0.3, mix: 1 });
    const out = add('output', 0, 0, { level: 0.5 });
    wire(kb, 'pitch', osc, 'pitch');
    wire(kb, 'gate', env, 'gate');
    wire(osc, 'out', vca, 'in');
    wire(env, 'env', vca, 'cv');
    wire(vca, 'out', osc, 'pm');
    wire(vca, 'out', mix, 'in1');
    wire(dly, 'out', mix, 'in2');
    wire(mix, 'out', dly, 'in');
    wire(mix, 'out', out, 'l');
  },
  2,
);

// the level / rate envelope on the amplitude and (through a Scale) on the pitch of an FM pair
kit('env-lr', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const mod = add('osc', 0, 0, { wave: 0, coarse: 12, level: 0.8 });
  const car = add('osc', 0, 0, { wave: 0, pm: 2.5 });
  const ea = add('env', 0, 0, { l1: 1, r1: 0.005, l2: 0.3, r2: 0.15, l3: 0.5, r3: 0.4, l4: 0, r4: 0.3 });
  const ep = add('env', 0, 0, { l1: 1, r1: 0.002, l2: 0, r2: 0.08, l3: 0.2, r3: 0.5, l4: 0.6, r4: 0.2 });
  const sc = add('scale', 0, 0, { gain: 0.5, offset: -0.25 });
  const va = add('vca', 0, 0);
  const out = add('output', 0, 0, { level: 0.8 });
  wire(kb, 'pitch', mod, 'pitch');
  wire(kb, 'pitch', car, 'pitch');
  wire(ep, 'env', sc, 'in');
  wire(sc, 'out', car, 'pitch');
  wire(kb, 'gate', ea, 'gate');
  wire(kb, 'gate', ep, 'gate');
  wire(mod, 'out', car, 'pm');
  wire(car, 'out', va, 'in');
  wire(ea, 'env', va, 'cv');
  wire(va, 'out', out, 'l');
});
// the same with `curve` lin (#689, format 56): every falling segment is linear, at the rising rate
kit('env-lr-lin', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const mod = add('osc', 0, 0, { wave: 0, coarse: 12, level: 0.8 });
  const car = add('osc', 0, 0, { wave: 0, pm: 2.5 });
  const ea = add('env', 0, 0, { l1: 1, r1: 0.005, l2: 0.3, r2: 0.15, l3: 0.5, r3: 0.4, l4: 0, r4: 0.3, curve: 1 });
  const ep = add('env', 0, 0, { l1: 1, r1: 0.002, l2: 0, r2: 0.08, l3: 0.2, r3: 0.5, l4: 0.6, r4: 0.2, curve: 1 });
  const sc = add('scale', 0, 0, { gain: 0.5, offset: -0.25 });
  const va = add('vca', 0, 0);
  const out = add('output', 0, 0, { level: 0.8 });
  wire(kb, 'pitch', mod, 'pitch');
  wire(kb, 'pitch', car, 'pitch');
  wire(ep, 'env', sc, 'in');
  wire(sc, 'out', car, 'pitch');
  wire(kb, 'gate', ea, 'gate');
  wire(kb, 'gate', ep, 'gate');
  wire(mod, 'out', car, 'pm');
  wire(car, 'out', va, 'in');
  wire(ea, 'env', va, 'cv');
  wire(va, 'out', out, 'l');
});
// two plucked strings per voice (noise and pulse bursts, damp and decay apart), plus one rung by an oscillator
kit(
  'string',
  (add, wire) => {
    const kb = add('fm1', 0, 0);
    const s1 = add('string', 0, 0, { decay: 1.5, damp: 0.3, burst: 0, level: 0.6 });
    const s2 = add('string', 0, 0, { decay: 0.4, damp: 0.7, burst: 1, coarse: 12, level: 0.5 });
    const o = add('osc', 0, 0, { wave: 3, pw: 0.1, coarse: -24, level: 0.03 });
    const s3 = add('string', 0, 0, { decay: 2, damp: 0.1, coarse: 7, level: 0.3 });
    const mix = add('mixer', 0, 0, { l1: 0.6, l2: 0.6, l3: 0.4 });
    const out = add('output', 0, 0, { level: 0.6 });
    wire(kb, 'pitch', s1, 'pitch');
    wire(kb, 'pitch', s2, 'pitch');
    wire(kb, 'pitch', s3, 'pitch');
    wire(kb, 'pitch', o, 'pitch');
    wire(kb, 'gate', s1, 'gate');
    wire(kb, 'gate', s2, 'gate');
    wire(o, 'out', s3, 'exc');
    wire(s1, 'out', mix, 'in1');
    wire(s2, 'out', mix, 'in2');
    wire(s3, 'out', mix, 'in3');
    wire(mix, 'out', out, 'l');
  },
  2,
);
// the original four banks, the position swept by an LFO through p1, one of them phase modulated and synced
// a fast deep vibrato (20 Hz, +-half an octave) on every oscillator path whose increment follows the pitch in spans of
// INC_SPAN samples (#461): the plain saw, unison squares, a phase-modulated sine, a sine with feedback, a wavetable, a phase
// distortion bend and resonance, and the pitch jumping (a square LFO) mid-block
const vibKit = (name: string, oscs: [string, Record<string, number>][], wave = 0): void =>
  kit(name, (add, wire) => {
    const kb = add('fm1', 0, 0);
    const lfo = add('lfo', 0, 0, { wave, rate: 20, depth: 0.5 });
    const mix = add('mixer', 0, 0, { l1: 0.25, l2: 0.25, l3: 0.25, l4: 0.25 });
    const out = add('output', 0, 0);
    const mod = add('osc', 0, 0, { wave: 0, coarse: 7, level: 1 });
    wire(kb, 'pitch', mod, 'pitch');
    oscs.forEach(([type, p], i) => {
      const o = add(type, 0, 0, { level: 0.9, ...p });
      wire(kb, 'pitch', o, 'pitch');
      wire(lfo, 'out', o, 'pitch');
      if ((p.pm ?? 0) > 0) wire(mod, 'out', o, 'pm');
      wire(o, 'out', mix, `in${i + 1}`);
    });
    wire(mix, 'out', out, 'l');
  });
vibKit('vibrato-osc', [['osc', { wave: 2 }], ['osc', { wave: 3, unison: 3, detune: 20, coarse: -12 }], ['osc', { wave: 0, pm: 1.5 }], ['osc', { wave: 0, fb: 0.4, coarse: 12 }]]);
vibKit('vibrato-wt-pd', [['wavetable', { bank: 1, pos: 0.3 }], ['pd', { wave: 1, dcw: 0.7 }], ['pd', { wave: 5, dcw: 0.3, range: 3, coarse: -12 }], ['osc', { wave: 0, coarse: 12 }]]);
vibKit('vibrato-steps', [['osc', { wave: 2 }], ['osc', { wave: 3, unison: 2, detune: 10 }], ['osc', { wave: 0, pm: 1 }], ['pd', { wave: 0, dcw: 0.8 }]], 3);
kit('wavetable', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const lfo = add('lfo', 0, 0, { wave: 1, rate: 0.7, depth: 1 });
  const mix = add('mixer', 0, 0, { l1: 0.3, l2: 0.3, l3: 0.3, l4: 0.3 });
  const out = add('output', 0, 0);
  const mod = add('osc', 0, 0, { wave: 0, coarse: 7, level: 0.5 });
  wire(kb, 'pitch', mod, 'pitch');
  [0, 1, 2, 3].forEach((b, i) => {
    const w = add('wavetable', 0, 0, { bank: b, pos: 0.5, coarse: i === 3 ? 12 : i * -12, fine: i * 5, pm: i === 1 ? 1.5 : 0, level: 0.7 }, { map: { p1: ['pos'] }, att: [0.5, 1] });
    wire(kb, 'pitch', w, 'pitch');
    wire(lfo, 'out', w, 'p1');
    if (i === 1) wire(mod, 'out', w, 'pm');
    if (i === 2) wire(kb, 'gate', w, 'sync');
    wire(w, 'out', mix, `in${i + 1}`);
  });
  wire(mix, 'out', out, 'l');
});
// EML COLOR in the base and upper mip ranges, plus the octave-up double-saw endpoint.
for (const mode of ['sweep', 'high', 'double-saw'] as const) {
  kit(`wavetable-eml-${mode}`, (add, wire) => {
    const kb = add('fm1', 0, 0);
    const w = add('wavetable', 0, 0, { bank: 4, pos: mode === 'double-saw' ? 1 : 0.5, coarse: mode === 'high' ? 24 : -12, level: 0.7 }, { map: { p1: ['pos'] }, att: [0.5, 1] });
    const out = add('output', 0, 0);
    wire(kb, 'pitch', w, 'pitch');
    if (mode !== 'double-saw') {
      const sweep = add('lfo', 0, 0, { wave: 1, rate: 0.7, depth: 1 });
      wire(sweep, 'out', w, 'p1');
    }
    wire(w, 'out', out, 'l');
  });
}
// The patch's own wavetables (#1473). wavetable-same-*: the four original banks as above (pos swept, phase modulated,
// synced, an octave up), played by banks 0..3 and by custom 1..4 that list each bank's eight frames in order; the two
// render sample for sample alike (here, and tools/golden.sh for the C engine). wavetable-custom: a reordered six-frame
// table across banks swept by pos; a table whose frames are shifted apart (two phases while pos is between them, synced);
// a one-frame table an octave up (its higher mip levels); a custom bank the patch has not set (the first bank)
const wtSame = (custom: boolean): Build => (add, wire) => {
  const kb = add('fm1', 0, 0);
  const lfo = add('lfo', 0, 0, { wave: 1, rate: 0.7, depth: 1 });
  const mix = add('mixer', 0, 0, { l1: 0.3, l2: 0.3, l3: 0.3, l4: 0.3 });
  const out = add('output', 0, 0);
  const mod = add('osc', 0, 0, { wave: 0, coarse: 7, level: 0.5 });
  wire(kb, 'pitch', mod, 'pitch');
  [0, 1, 2, 3].forEach((b, i) => {
    const w = add('wavetable', 0, 0, { bank: custom ? WT_BUILTIN + b : b, pos: 0.5, coarse: i === 3 ? 12 : i * -12, fine: i * 5, pm: i === 1 ? 1.5 : 0, level: 0.7 }, { map: { p1: ['pos'] }, att: [0.5, 1] });
    wire(kb, 'pitch', w, 'pitch');
    wire(lfo, 'out', w, 'p1');
    if (i === 1) wire(mod, 'out', w, 'pm');
    if (i === 2) wire(kb, 'gate', w, 'sync');
    wire(w, 'out', mix, `in${i + 1}`);
  });
  wire(mix, 'out', out, 'l');
};
kit('wavetable-same-builtin', wtSame(false));
kit('wavetable-same-custom', wtSame(true));
tests['wavetable-same-custom'].wavetables = [0, 1, 2, 3].map((b) => ({ frames: bankFrames(b) }));
kit('wavetable-custom', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const lfo = add('lfo', 0, 0, { wave: 1, rate: 1.3, depth: 1 });
  const mix = add('mixer', 0, 0, { l1: 0.3, l2: 0.3, l3: 0.3, l4: 0.3 });
  const out = add('output', 0, 0);
  [{ bank: WT_BUILTIN, coarse: 0 }, { bank: WT_BUILTIN + 1, coarse: -12 }, { bank: WT_BUILTIN + 2, coarse: 12 }, { bank: WT_BUILTIN + 3, coarse: 0 }].forEach((p, i) => {
    const w = add('wavetable', 0, 0, { ...p, pos: 0.4, level: 0.7 }, { map: { p1: ['pos'] }, att: [0.5, 1] });
    wire(kb, 'pitch', w, 'pitch');
    if (i < 2) wire(lfo, 'out', w, 'p1');
    if (i === 1) wire(kb, 'gate', w, 'sync');
    wire(w, 'out', mix, `in${i + 1}`);
  });
  wire(mix, 'out', out, 'l');
});
tests['wavetable-custom'].wavetables = [
  { frames: [17, 3, 30, 9, 36, 22] },
  { frames: [0, 8, 16, 24, 33], pitch: [0, 7, -5, 12, 0] },
  { frames: [39] },
];
// the shifted table on a four-voice poly pad: every copy reads the patch's tables
kit('wavetable-custom-poly', (add, wire) => {
  const part = add('fm1', 0, 0);
  const w = add('wavetable', 0, 0, { bank: WT_BUILTIN, pos: 0.6, level: 0.5 });
  const env = add('adsr', 0, 0, { a: 0.01, d: 0.2, s: 0.6, r: 0.2 }), vca = add('vca', 0, 0);
  const out = add('output', 0, 0);
  wire(part, 'pitch', w, 'pitch'); wire(part, 'gate', env, 'gate');
  wire(w, 'out', vca, 'in'); wire(env, 'env', vca, 'cv'); wire(vca, 'out', out, 'l');
}, 4);
tests['wavetable-custom-poly'].wavetables = [{ frames: [2, 10, 18, 26], pitch: [0, 12, 19, 24] }];
// a shared chorus on a two-voice saw pad, l and r to the output
kit(
  'chorus',
  (add, wire) => {
    const kb = add('fm1', 0, 0);
    const o = add('osc', 0, 0, { wave: 2, level: 0.5 });
    const env = add('adsr', 0, 0, { a: 0.02, d: 0.3, s: 0.7, r: 0.3 });
    const vca = add('vca', 0, 0);
    const ch = add('chorus', 0, 0, { rate: 0.8, depth: 0.7, mix: 0.6 });
    const out = add('output', 0, 0, { level: 0.7 });
    wire(kb, 'pitch', o, 'pitch');
    wire(kb, 'gate', env, 'gate');
    wire(o, 'out', vca, 'in');
    wire(env, 'env', vca, 'cv');
    wire(vca, 'out', ch, 'in');
    wire(ch, 'l', out, 'l');
    wire(ch, 'r', out, 'r');
  },
  2,
);

// two reverbs and two choruses in one patch (the effect memory places their lines, D-375): in parallel, each on its side
kit('reverbs-two', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const osc = add('osc', 0, 0, { wave: 0, level: 0.8 });
  const env = add('adsr', 0, 0, { a: 0.002, d: 0.05, s: 0, r: 0.05 });
  const vca = add('vca', 0, 0);
  const r1 = add('reverb', 0, 0, { size: 0.8, damp: 0.3, mix: 0.6 });
  const r2 = add('reverb', 0, 0, { size: 0.4, damp: 0.6, mix: 0.5 });
  const out = add('output', 0, 0);
  wire(kb, 'pitch', osc, 'pitch');
  wire(kb, 'gate', env, 'gate');
  wire(osc, 'out', vca, 'in');
  wire(env, 'env', vca, 'cv');
  wire(vca, 'out', r1, 'in');
  wire(vca, 'out', r2, 'in');
  wire(r1, 'out', out, 'l');
  wire(r2, 'out', out, 'r');
});
kit(
  'choruses-two',
  (add, wire) => {
    const kb = add('fm1', 0, 0);
    const o = add('osc', 0, 0, { wave: 2, level: 0.5 });
    const env = add('adsr', 0, 0, { a: 0.02, d: 0.3, s: 0.7, r: 0.3 });
    const vca = add('vca', 0, 0);
    const c1 = add('chorus', 0, 0, { rate: 0.8, depth: 0.7, mix: 0.6 });
    const c2 = add('chorus', 0, 0, { rate: 0.3, depth: 0.4, mix: 0.5 });
    const out = add('output', 0, 0, { level: 0.7 });
    wire(kb, 'pitch', o, 'pitch');
    wire(kb, 'gate', env, 'gate');
    wire(o, 'out', vca, 'in');
    wire(env, 'env', vca, 'cv');
    wire(vca, 'out', c1, 'in');
    wire(c1, 'l', c2, 'in');
    wire(c2, 'l', out, 'l');
    wire(c2, 'r', out, 'r');
  },
  2,
);

// the most lines a patch had before the effect memory (D-375): 8 string lines (four strings, two voices), a 700 ms
// Delay, a Granular, a reverb and a chorus, in a chain: the FM-1 places all of them in its two line areas
kit(
  'lines-full',
  (add, wire) => {
    const kb = add('fm1', 0, 0);
    const ss = [0, 5, 7, 12].map((coarse, i) => add('string', 0, 0, { decay: 1 + i * 0.3, damp: 0.3, coarse, level: 0.4 }));
    const mix = add('mixer', 0, 0, { l1: 0.5, l2: 0.5, l3: 0.5, l4: 0.5 });
    const ch = add('chorus', 0, 0, { rate: 0.6, depth: 0.5, mix: 0.4 });
    const dly = add('delay', 0, 0, { time: 180, fb: 0.4, mix: 0.4 });
    const gr = add('grain', 0, 0, { position: 0.25, size: 0.0625, density: 15, pitch: 7, spray: 0.3, mix: 0.3 });
    const rv = add('reverb', 0, 0, { size: 0.6, damp: 0.4, mix: 0.3 });
    const out = add('output', 0, 0, { level: 0.6 });
    ss.forEach((x, i) => {
      wire(kb, 'pitch', x, 'pitch');
      wire(kb, 'gate', x, 'gate');
      wire(x, 'out', mix, `in${i + 1}`);
    });
    wire(mix, 'out', ch, 'in');
    wire(ch, 'l', dly, 'in');
    wire(dly, 'out', gr, 'in');
    wire(gr, 'out', rv, 'in');
    wire(rv, 'out', out, 'l');
  },
  2,
);
// a clocked sequence: square LFO -> clock divider -> pendulum sequencer -> quantizer -> oscillator; the sequencer's gate
// through a pulse into the envelope; the divider's d4 syncs the oscillator
kit('seq-clock', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const clk = add('lfo', 0, 0, { wave: 3, rate: 12, depth: 1 });
  const dv = add('clkdiv', 0, 0, { div: 2 });
  const sq = add('seq', 0, 0, { s1: 0, s2: 0.25, s3: 0.58, s4: -1, s5: 0.33, s6: 1, s7: 0.75, s8: 0.1, len: 7, dir: 2 });
  const qn = add('quant', 0, 0, { scale: 2, root: 9 });
  const pl = add('pulse', 0, 0, { time: 0.03 });
  const env = add('adsr', 0, 0, { a: 0.002, d: 0.08, s: 0.3, r: 0.05 });
  const osc = add('osc', 0, 0, { wave: 2, level: 0.7 });
  const vca = add('vca', 0, 0);
  const out = add('output', 0, 0, { level: 0.8 });
  wire(clk, 'out', dv, 'clock');
  wire(kb, 'gate', dv, 'reset');
  wire(dv, 'out', sq, 'clock');
  wire(kb, 'gate', sq, 'reset');
  wire(sq, 'out', qn, 'in');
  wire(qn, 'out', osc, 'pitch');
  wire(kb, 'pitch', osc, 'pitch');
  wire(sq, 'gate', pl, 'trig');
  wire(pl, 'out', env, 'gate');
  wire(dv, 'd4', osc, 'sync');
  wire(osc, 'out', vca, 'in');
  wire(env, 'env', vca, 'cv');
  wire(vca, 'out', out, 'l');
});
// a random melody: noise sampled by a clock, quantized to a pentatonic, a tracked S&H on the filter; a random sequencer
// on the second voice's pulse width
kit(
  'sh-random',
  (add, wire) => {
    const kb = add('fm1', 0, 0);
    const clk = add('lfo', 0, 0, { wave: 3, rate: 7, depth: 1 });
    const nz = add('noise', 0, 0, { level: 1 });
    const sh = add('sh', 0, 0, { mode: 0 });
    const qn = add('quant', 0, 0, { scale: 4, root: 2 });
    const tri = add('lfo', 0, 0, { wave: 1, rate: 0.3, depth: 1 });
    const th = add('sh', 0, 0, { mode: 1 });
    const sq = add('seq', 0, 0, { s1: -0.5, s2: 0.2, s3: 0.4, s4: -0.2, len: 4, dir: 3 });
    const osc = add('osc', 0, 0, { wave: 3, pw: 0.5, level: 0.6 }, { map: { p1: ['pw'] }, att: [0.4, 1] });
    const flt = add('filter', 0, 0, { cutoff: 600, res: 0.4, cvamt: 2 });
    const env = add('adsr', 0, 0, { a: 0.005, d: 0.15, s: 0.2, r: 0.1 });
    const vca = add('vca', 0, 0);
    const out = add('output', 0, 0, { level: 0.7 });
    wire(nz, 'out', sh, 'in');
    wire(clk, 'out', sh, 'clock');
    wire(sh, 'out', qn, 'in');
    wire(qn, 'out', osc, 'pitch');
    wire(kb, 'pitch', osc, 'pitch');
    wire(tri, 'out', th, 'in');
    wire(clk, 'out', th, 'clock');
    wire(th, 'out', flt, 'cv');
    wire(clk, 'out', sq, 'clock');
    wire(sq, 'out', osc, 'p1');
    wire(osc, 'out', flt, 'in');
    wire(flt, 'lp24', vca, 'in');
    wire(clk, 'out', env, 'gate');
    wire(env, 'env', vca, 'cv');
    wire(vca, 'out', out, 'l');
  },
  2,
);

// pan by the panel's spread (three voices) and a crossfade of two oscillators swept by an LFO
kit(
  'pan-xfade',
  (add, wire) => {
    const kb = add('fm1', 0, 0);
    const o1 = add('osc', 0, 0, { wave: 2, level: 0.3 });
    const o2 = add('osc', 0, 0, { wave: 1, coarse: 7, level: 0.3 });
    const o3 = add('osc', 0, 0, { wave: 3, coarse: -12, pw: 0.3, level: 0.3 });
    const pn = add('pan', 0, 0, { pan: 0.1 });
    const lfo = add('lfo', 0, 0, { wave: 1, rate: 1.3, depth: 0.5 });
    const xf = add('xfade', 0, 0, { mix: 0.5 });
    const out = add('output', 0, 0, { level: 0.4 });
    wire(kb, 'pitch', o1, 'pitch');
    wire(kb, 'pitch', o2, 'pitch');
    wire(kb, 'pitch', o3, 'pitch');
    wire(kb, 'spread', pn, 'pos');
    wire(o1, 'out', pn, 'in');
    wire(o2, 'out', xf, 'a');
    wire(o3, 'out', xf, 'b');
    wire(lfo, 'out', xf, 'pos');
    wire(pn, 'l', out, 'l');
    wire(pn, 'r', out, 'r');
    wire(xf, 'out', out, 'l');
    wire(xf, 'out', out, 'r');
  },
  3,
);
// Selectors (#351): a = four inputs (three oscillators and a value) stepped by an LFO on its pos input, with a crossfade
// that a fast triangle on b's pos changes mid-way; b = a value table (no inputs) moved by p1 (an LFO) that transposes an
// oscillator, its gates opening VCAs; c = the poly copy (three voices), instant switching
kit(
  'select',
  (add, wire) => {
    const kb = add('fm1', 0, 0);
    const o1 = add('osc', 0, 0, { wave: 2, level: 0.3 });
    const o2 = add('osc', 0, 0, { wave: 1, coarse: 7, level: 0.3 });
    const o3 = add('osc', 0, 0, { wave: 3, coarse: -12, pw: 0.3, level: 0.3 });
    const step = add('lfo', 0, 0, { wave: 2, rate: 3.1, depth: 1 });
    const a = add('select', 0, 0, { pos: 1, count: 4, fade: 4, v4: 0.2 });
    const tri = add('lfo', 0, 0, { wave: 1, rate: 0.9, depth: 0.8 });
    const b = add('select', 0, 0, { pos: 1, count: 3, fade: 0, v1: 0, v2: 7 / 12, v3: 1 }, { map: { p1: ['pos'] } });
    const tone = add('osc', 0, 0, { wave: 0, level: 0.4 });
    const va = add('vca', 0, 0, { gain: 1 });
    const vb = add('vca', 0, 0, { gain: 1 });
    const c = add('select', 0, 0, { pos: 2, count: 8, fade: 30 });
    const out = add('output', 0, 0, { level: 0.4 });
    for (const o of [o1, o2, o3, tone]) wire(kb, 'pitch', o, 'pitch');
    wire(o1, 'out', a, 'in1');
    wire(o2, 'out', a, 'in2');
    wire(o3, 'out', a, 'in3');
    wire(step, 'out', a, 'pos');
    wire(tri, 'out', b, 'p1');
    wire(b, 'out', tone, 'pitch');
    wire(tone, 'out', va, 'in');
    wire(o1, 'out', vb, 'in');
    wire(b, 'g2', va, 'cv');
    wire(b, 'g3', va, 'cv');
    wire(b, 'g1', vb, 'cv');
    wire(o2, 'out', c, 'in1');
    wire(o3, 'out', c, 'in3');
    wire(tri, 'out', c, 'pos');
    wire(a, 'out', out, 'l');
    wire(va, 'out', out, 'r');
    wire(vb, 'out', out, 'r');
    wire(c, 'out', out, 'r');
  },
  3,
);
// a saw through the vowel filter swept A -> U by an LFO, then the phaser
kit('vowel-phaser', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const osc = add('osc', 0, 0, { wave: 2, level: 0.6 });
  const lfo = add('lfo', 0, 0, { wave: 1, rate: 0.7, depth: 1 });
  const sc = add('scale', 0, 0, { gain: 2, offset: 2 });
  const vw = add('vowel', 0, 0, { vowel: 0, res: 0.6, level: 0.9 });
  const ph = add('phaser', 0, 0, { rate: 1.1, depth: 0.8, center: 600, fb: 0.5, mix: 0.5 });
  const out = add('output', 0, 0, { level: 0.8 });
  wire(kb, 'pitch', osc, 'pitch');
  wire(osc, 'out', vw, 'in');
  wire(lfo, 'out', sc, 'in');
  wire(sc, 'out', vw, 'vowel');
  wire(vw, 'out', ph, 'in');
  wire(ph, 'out', out, 'l');
  wire(ph, 'out', out, 'r');
});
// coloured noise through the digitizer
kit('os-shape-crush', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const osc = add('osc', 0, 0, { wave: 2, level: 0.8, coarse: 12 });
  const sh = add('shape', 0, 0, { mode: 1, drive: 6, level: 0.6, os: 1 });
  const cr = add('crush', 0, 0, { bits: 5, rate: 3, os: 1 });
  const out = add('output', 0, 0, { level: 0.8 });
  wire(kb, 'pitch', osc, 'pitch');
  wire(osc, 'out', sh, 'in');
  wire(sh, 'out', cr, 'in');
  wire(cr, 'out', out, 'l');
});
kit('wavefold', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const osc = add('osc', 0, 0, { wave: 0, level: 0.9 });
  const lfo = add('lfo', 0, 0, { wave: 0, rate: 0.7, depth: 1 });
  const sh = add('shape', 0, 0, { mode: 2, drive: 3, level: 0.5, os: 1, sym: 0.3, stages: 3 }, { map: { p1: ['drive'] }, att: [0.5, 1] });
  const out = add('output', 0, 0, { level: 0.8 });
  wire(kb, 'pitch', osc, 'pitch');
  wire(osc, 'out', sh, 'in');
  wire(lfo, 'out', sh, 'p1');
  wire(sh, 'out', out, 'l');
});
kit('seq-glide', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const clk = add('lfo', 0, 0, { wave: 3, rate: 8, depth: 1 });
  const sq = add('seq', 0, 0, { s1: 0, s2: 0.5, s3: -1, s4: 0.25, s5: 1, s6: 0.4, s7: -0.5, s8: 0, len: 8, glide: 0.35, gate: 0.6 });
  const env = add('adsr', 0, 0, { a: 0.005, d: 0.1, s: 0.5, r: 0.08 });
  const osc = add('osc', 0, 0, { wave: 3, level: 0.7 });
  const vca = add('vca', 0, 0);
  const out = add('output', 0, 0, { level: 0.8 });
  wire(clk, 'out', sq, 'clock');
  wire(kb, 'gate', sq, 'reset');
  wire(sq, 'out', osc, 'pitch');
  wire(kb, 'pitch', osc, 'pitch');
  wire(sq, 'gate', env, 'gate');
  wire(osc, 'out', vca, 'in');
  wire(env, 'env', vca, 'cv');
  wire(vca, 'out', out, 'l');
});
// morphing: the same subtractive voice twice, the B side brighter and square, an LFO on the Main's morph input
const morphVoice = (b: boolean): Build => (add, wire) => {
  const kb = add('fm1', 0, 0, { morph: 0.3 });
  const lfo = add('lfo', 0, 0, { wave: 1, rate: 0.6, depth: 0.5 });
  const sc = add('scale', 0, 0, { gain: 1, offset: 0.2 });
  const osc = add('osc', 0, 0, { wave: b ? 3 : 2, pw: b ? 0.3 : 0.5, level: 0.7, coarse: b ? -12 : 0 });
  const env = add('adsr', 0, 0, { a: b ? 0.2 : 0.005, d: 0.2, s: b ? 0.9 : 0.4, r: b ? 0.5 : 0.1 });
  const flt = add('filter', 0, 0, { cutoff: b ? 6000 : 250, res: b ? 0.1 : 0.7 });
  const vca = add('vca', 0, 0);
  const dly = add('delay', 0, 0, { time: b ? 375 : 120, fb: b ? 0.6 : 0.2, mix: b ? 0.5 : 0.1 });
  const out = add('output', 0, 0, { level: 0.8 });
  wire(lfo, 'out', sc, 'in');
  wire(sc, 'out', kb, 'morph');
  wire(kb, 'pitch', osc, 'pitch');
  wire(kb, 'gate', env, 'gate');
  wire(osc, 'out', flt, 'in');
  wire(flt, 'lp24', vca, 'in');
  wire(env, 'env', vca, 'cv');
  wire(vca, 'out', dly, 'in');
  wire(dly, 'out', out, 'l');
};
kit('morph', morphVoice(false));
// macro ranges: one triangle LFO into the filter's p1 (cutoff between 150 Hz and 6 kHz in octaves) and the ADSR's p1
// (decay between 0.6 s and 30 ms, the ends swapped), a Macro into the oscillator's p2 (pulse width 0.2..0.5)
kit('macro', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const k2 = add('macro', 0, 0, { value: 0.7 });
  const lfo = add('lfo', 0, 0, { wave: 1, rate: 0.5, depth: 1 });
  const sc = add('scale', 0, 0, { gain: 0.5, offset: 0.5 });
  const osc = add('osc', 0, 0, { wave: 3, level: 0.7 }, { map: { p2: ['pw'] } });
  const env = add('adsr', 0, 0, { a: 0.005, d: 0.2, s: 0.3, r: 0.1 }, { map: { p1: ['d'] } });
  const flt = add('filter', 0, 0, { cutoff: 1200, res: 0.6 }, { map: { p1: ['cutoff'] } });
  const vca = add('vca', 0, 0);
  const out = add('output', 0, 0, { level: 0.8 });
  wire(lfo, 'out', sc, 'in');
  wire(sc, 'out', flt, 'p1');
  wire(sc, 'out', env, 'p1');
  wire(k2, 'out', osc, 'p2');
  wire(kb, 'pitch', osc, 'pitch');
  wire(kb, 'gate', env, 'gate');
  wire(osc, 'out', flt, 'in');
  wire(flt, 'lp24', vca, 'in');
  wire(env, 'env', vca, 'cv');
  wire(vca, 'out', out, 'l');
});
{   // (by type: indices put them on the wrong modules after the Scale went in, dee51fcc, so the kit carried no range)
  const m = (type: string) => tests.macro.modules.find((x) => x.type === type)!;
  const unit = (type: string, name: string, v: number): number => paramUnit(DEFS[type].params.find((q) => q.name === name)!, v);
  m('filter').range = { p1: { cutoff: [unit('filter', 'cutoff', 150), unit('filter', 'cutoff', 6000)] } };
  m('adsr').range = { p1: { d: [unit('adsr', 'd', 0.6), unit('adsr', 'd', 0.03)] } };
  m('osc').range = { p2: { pw: [unit('osc', 'pw', 0.2), unit('osc', 'pw', 0.5)] } };
}
// MIDI learn (#1067): the macro kit with three mappings after its macro ranges: CC 1 on the filter's cutoff, pitch bend on
// the ADSR's sustain over 0.2..0.8, CC 74 on the oscillator's level turned round. It plays as the macro kit (the mappings
// are the FM-1's MIDI path's, midi_learn.c); proto_test --maps reads and edits its mapping section
{
  const p = structuredClone(tests.macro), id = (type: string): number => p.modules.find((m) => m.type === type)!.id;
  p.name = 'midi-learn';
  p.midiLearn = [{ src: 1, module: id('filter'), param: 'cutoff' }, { src: 'bend', module: id('adsr'), param: 's', lo: 0.2, hi: 0.8 }, { src: 74, module: id('osc'), param: 'level', lo: 1, hi: 0 }];
  tests['midi-learn'] = p;
}
setMorphTarget(tests.morph, make('morph-b', morphVoice(true)), DEFS);
// #355: only the VCA has a B side. The other modules must not take a trip through morph's unit conversion.
kit('morph-unassigned', (add, wire) => {
  const main = add('fm1', 0, 0, { morph: 0.6 });
  const offset = add('const', 0, 0, { value: -0.05 });
  const osc = add('osc', 0, 0, { coarse: 7, wave: 0 });
  const vca = add('vca', 0, 0, { gain: 0.2 });
  const out = add('output', 0, 0);
  wire(main, 'pitch', osc, 'pitch');
  wire(offset, 'out', osc, 'pitch');
  wire(osc, 'out', vca, 'in');
  wire(main, 'gate', vca, 'cv');
  wire(vca, 'out', out, 'l');
});
{
  const vca = tests['morph-unassigned'].modules.find((m) => m.type === 'vca')!;
  vca.paramsB = { ...vca.params, gain: 0.8 };
}
// D-1000: format 51 writes a module's attenuverters and p1 / p2 masks only where they are off their template (a presence
// byte and those items): one off att1 and p2, one off att2 only, one off p1 only, one at the template
kit('matrix-presence', (add, wire) => {
  const main = add('fm1', 0, 0);
  const lfo = add('lfo', 0, 0, { rate: 3, depth: 1 });
  const ramp = add('lfo', 0, 0, { wave: 1, rate: 0.7, depth: 1 });
  const osc = add('osc', 0, 0, { wave: 1, level: 0.8 });
  const filter = add('filter', 0, 0, { cutoff: 900, res: 0.4 });
  const vca = add('vca', 0, 0, { gain: 0.7 });
  const out = add('output', 0, 0, { level: 0.9 });
  wire(main, 'pitch', osc, 'pitch');
  wire(osc, 'out', filter, 'in');
  wire(filter, 'lp24', vca, 'in');
  wire(vca, 'out', out, 'l');
  wire(main, 'gate', vca, 'cv');
  wire(lfo, 'out', osc, 'p1');
  wire(ramp, 'out', osc, 'p2');
  wire(lfo, 'out', filter, 'p2');
  wire(ramp, 'out', vca, 'p1');
});
{
  const [osc, filter, vca] = ['osc', 'filter', 'vca'].map((t) => tests['matrix-presence'].modules.find((m) => m.type === t)!);
  osc.att = [0.25, -1];
  osc.map!.p2 = ['pw', 'fine'];
  filter.att = [1, -0.4];
  vca.map!.p1 = [];
}
// D-1002: a cable from an output past the 16th (Main's sustain) keeps every cable of the patch at 4 bytes in format 51
kit('cables-wide', (add, wire) => {
  const main = add('fm1', 0, 0);
  const osc = add('osc', 0, 0, { wave: 2, level: 0.8 });
  const offset = add('const', 0, 0, { value: 0.6 });
  const mix = add('mixer', 0, 0);
  const vca = add('vca', 0, 0, { gain: 0.5 });
  const out = add('output', 0, 0, { level: 0.9 });
  wire(main, 'pitch', osc, 'pitch');
  wire(osc, 'out', vca, 'in');
  wire(main, 'sustain', mix, 'in1');
  wire(offset, 'out', mix, 'in2');
  wire(mix, 'out', vca, 'cv');
  wire(vca, 'out', out, 'l');
});
kit('crush-color', (add, wire) => {
  const nz = add('noise', 0, 0, { level: 0.6, color: 0.6 });
  const cr = add('crush', 0, 0, { bits: 6, rate: 5 });
  const out = add('output', 0, 0, { level: 0.8 });
  wire(nz, 'out', cr, 'in');
  wire(cr, 'out', out, 'l');
});

// Every dedicated input link at once (they are built in: a cable into cv always moves cutoff, and so on).
kit('fixed-links', (add, wire) => {
  const main = add('fm1', 0, 0, { morph: 0 });
  const osc = add('osc', 0, 0, { wave: 2, level: 1 });
  const cv = add('const', 0, 0, { value: .3 });
  const filter = add('filter', 0, 0, { cutoff: 1200, morph: .2 });
  const ladder = add('ladder', 0, 0, { cutoff: 1600, res: .1 });
  const pan = add('pan', 0, 0, { pan: -.2 });
  const xfade = add('xfade', 0, 0, { mix: .3 });
  const shift = add('shift', 0, 0, { shift: 50, cvamt: 100 });
  const vowel = add('vowel', 0, 0, { vowel: 1 });
  const amp = add('vca', 0, 0, { gain: .8 });
  const out = add('output', 0, 0, { level: 1 }); // the chain is quiet: keep the reference above the Q16 floor
  wire(main, 'pitch', osc, 'pitch');
  wire(osc, 'out', filter, 'in'); wire(filter, 'mix', ladder, 'in');
  wire(ladder, 'lp12', pan, 'in'); wire(pan, 'l', xfade, 'a'); wire(pan, 'r', xfade, 'b');
  wire(xfade, 'out', shift, 'in'); wire(shift, 'up', vowel, 'in'); wire(vowel, 'out', amp, 'in'); wire(amp, 'out', out, 'l');
  for (const [id, port] of [[main, 'morph'], [filter, 'cv'], [filter, 'morph'], [ladder, 'cv'], [pan, 'pos'], [xfade, 'pos'], [shift, 'cv'], [vowel, 'vowel'], [amp, 'cv']] as const)
    wire(cv, 'out', id, port);
});
{
  const p = tests['fixed-links'];
  const filter = p.modules.find((m) => m.type === 'filter')!;
  filter.paramsB = { ...filter.params, cutoff: 4000 };
  filter.range = { p1: { cutoff: [.2, .8] } }; // exercises all optional sections together
}

// A physical input fans out on top of its built-in link, alongside morph and macro ranges.
{
  const p = structuredClone(tests['fixed-links']);
  tests['side-input-fanout'] = p;
  const source = p.modules.find((m) => m.type === 'const')!; source.params.value = .015625;
  const amp = p.modules.find((m) => m.type === 'vca')!;
  const second = { ...structuredClone(source), id: Math.max(...p.modules.map((m) => m.id)) + 1 };
  p.modules.push(second);
  p.cables.push({ from: { module: second.id, port: 'out' }, to: { module: p.modules.find((m) => m.type === 'filter')!.id, port: 'cv' } });
  // the tiny source would close the VCA (an unplugged or near-zero cv is silence): hold it open with its own constant
  const open = { ...structuredClone(source), id: second.id + 1, params: { value: 1 } };
  p.modules.push(open);
  p.cables = p.cables.filter((c) => !(c.to.module === amp.id && c.to.port === 'cv'));
  p.cables.push({ from: { module: open.id, port: 'out' }, to: { module: amp.id, port: 'cv' } });
  for (const m of p.modules) {
    if (m.type === 'filter') m.inputMap = { cv: ['res', 'cvamt'], in: ['track'] };
    if (m.type === 'ladder') m.inputMap = { cv: ['res', 'drive'] };
    if (m.type === 'vca') m.inputMap = { in: ['gain'] };
    if (m.type === 'output') m.inputMap = { l: ['level'] };
  }
}

const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');
// the Arpeggiator (#58): Main keys -> arpeggiator -> Voice allocator -> a plucky voice; the clock from the Main module's
// tempo (the transport is not needed), or one step per edge on clk; the run output and the clock output while the transport runs
const arpVoice = (name: string, arp: Record<string, number>, voices: number, tempo: number, clk = false): void => {
  tests[name] = make(name, (add, wire) => {
    const kb = add('fm1', 0, 0, { tempo });
    const a = add('arp', 200, 0, arp);
    const al = add('alloc', 400, 0, { voices });
    const o = add('osc', 600, 0, { wave: 2, level: 0.6 });
    const e = add('adsr', 600, 200, { a: 0.002, d: 0.08, s: 0.4, r: 0.05 });
    const v = add('vca', 800, 0);
    const out = add('output', 1000, 0, { level: 0.7 });
    wire(kb, 'keys', a, 'keys');
    wire(a, 'keys', al, 'keys');
    wire(al, 'pitch', o, 'pitch');
    wire(al, 'gate', e, 'gate');
    wire(al, 'vel', v, 'p1');
    wire(o, 'out', v, 'in');
    wire(e, 'env', v, 'cv');
    wire(v, 'out', out, 'l');
    if (clk) {
      const l = add('lfo', 200, 200, { wave: 3, rate: 7 });
      wire(l, 'out', a, 'clk');
    }
  });
};
arpVoice('arp-updown-poly', { mode: 2, rate: 4, octaves: 2, gate: 0.6 }, 4, 132);
events['arp-updown-poly'] = [[0, 'on', 60], [0, 'on', 64], [128 * 3, 'on', 67], [128 * 150, 'off', 64], [128 * 200, 'off', 60], [128 * 200, 'off', 67]];
ends['arp-updown-poly'] = 128 * 260;
arpVoice('arp-random-latch', { mode: 3, rate: 5, octaves: 3, gate: 1, latch: 1 }, 1, 97);
events['arp-random-latch'] = [[0, 'on', 62], [128 * 2, 'on', 69], [128 * 20, 'off', 62], [128 * 21, 'off', 69], [128 * 160, 'on', 57], [128 * 200, 'off', 57]];
ends['arp-random-latch'] = 128 * 300;
arpVoice('arp-clk-played', { mode: 4, rate: 0, octaves: 1, gate: 0.3 }, 2, 120, true);
events['arp-clk-played'] = [[0, 'on', 67], [128 * 5, 'on', 60], [128 * 9, 'on', 63], [128 * 180, 'off', 67], [128 * 180, 'off', 60], [128 * 180, 'off', 63]];
ends['arp-clk-played'] = 128 * 240;
for (const mode of ['fixed', 'moving', 'paused', 'clock'] as const) {
  const name = `arp-rate-${mode}`;
  arpVoice(name, { gate: .5 }, 2, 103, mode === 'clock');
  const p = tests[name], arp = p.modules.find((m) => m.type === 'arp')!;
  const cv = addModule(p, DEFS[mode === 'moving' ? 'lfo' : 'const'], 0, 0);
  if (mode === 'moving') Object.assign(cv.params, { wave: 1, rate: 1.5, depth: 4 });
  else cv.params.value = mode === 'fixed' ? 3.25 : 0;
  p.cables.push({ from: { module: cv.id, port: 'out' }, to: { module: arp.id, port: 'rate' } });
  events[name] = [[0, 'on', 60], [0, 'on', 64], [0, 'on', 67]];
  ends[name] = 128 * 600;
  if (mode === 'clock') {
    // Exact clock edges and gate/trigger outputs isolate scheduling from oscillator pitch-grid drift.
    const main = p.modules.find((m) => m.type === 'fm1')!;
    const alloc = p.modules.find((m) => m.type === 'alloc')!;
    const out = p.modules.find((m) => m.type === 'output')!;
    alloc.params.voices = 1;
    out.params.level = 1;
    p.cables = p.cables.filter((c) => c.to.module !== out.id && !(c.to.module === arp.id && c.to.port === 'clk'));
    p.cables.push(
      { from: { module: main.id, port: 'fx' }, to: { module: arp.id, port: 'clk' } },
      { from: { module: alloc.id, port: 'trig' }, to: { module: out.id, port: 'l' } },
      { from: { module: alloc.id, port: 'gate' }, to: { module: out.id, port: 'r' } },
    );
    for (let block = 30; block < 600; block += 30)
      events[name].push([128 * block, 'bon', 0], [128 * (block + 2), 'boff', 0]);
    const control = structuredClone(p);
    control.cables = control.cables.filter((c) => !(c.to.module === arp.id && c.to.port === 'rate'));
    tests['arp-rate-clock-control'] = control;
    events['arp-rate-clock-control'] = events[name];
    ends['arp-rate-clock-control'] = ends[name];
  }
}
// the bar rates (#1010) and swing (#1012). Up-down over two octaves, a pass in half a bar, the transport running: the first
// key lands inside a pass (it plays that pass alone: the chord a pass plays is the one held as it began), the next keys
// join at the next pass, a fourth key two passes later; the transport stops and the passes go on where they are
arpVoice('arp-fit-run', { mode: 2, rate: 7, octaves: 2, gate: 0.5 }, 1, 240);
events['arp-fit-run'] = [[128 * 5, 'run', 0], [128 * 40, 'on', 60], [128 * 41, 'on', 64], [128 * 42, 'on', 67], [128 * 400, 'on', 72],
  [128 * 600, 'stop', 0], [128 * 800, 'off', 60], [128 * 800, 'off', 64], [128 * 800, 'off', 67], [128 * 800, 'off', 72]];
ends['arp-fit-run'] = 128 * 900;
// five notes in a bar of 7/8 (84 ticks: 16.8 a step), stopped (from the first key), swung 66 %; then two notes
arpVoice('arp-fit-78-swing', { mode: 0, rate: 8, octaves: 1, gate: 0.7, swing: 66 }, 1, 150);
events['arp-fit-78-swing'] = [[0, 'meter', 5], ...[60, 62, 64, 65, 67].map((k): Ev => [128 * 10, 'on', k]), ...[60, 62, 64, 65, 67].map((k): Ev => [128 * 700, 'off', k]),
  [128 * 760, 'on', 55], [128 * 761, 'on', 59], [128 * 900, 'off', 55], [128 * 900, 'off', 59]];
ends['arp-fit-78-swing'] = 128 * 1000;
// swing on a clock rate: every second 1/16 late by 40 % of a step
arpVoice('arp-swing-tick', { mode: 0, rate: 4, octaves: 2, gate: 0.6, swing: 70 }, 2, 132);
events['arp-swing-tick'] = [[0, 'on', 60], [128 * 3, 'on', 63], [128 * 300, 'off', 60], [128 * 300, 'off', 63]];
ends['arp-swing-tick'] = 128 * 360;
// a bar rate under clk (a step an edge; the first step's length a pass's share), swung 75 %; and the bar rate on MIDI clock
// (a pass of 2 bars from the first key, the steps placed in a tick by the samples since it over a measured tick; its
// notes are long, so the allocator's gate and pitch are compared, not the oscillator's pitch-grid drift)
arpVoice('arp-fit-clk', { mode: 4, rate: 9, octaves: 1, gate: 0.5, swing: 75 }, 2, 120, true);
events['arp-fit-clk'] = [[0, 'on', 67], [128 * 5, 'on', 60], [128 * 9, 'on', 63], [128 * 180, 'off', 67], [128 * 180, 'off', 60], [128 * 180, 'off', 63]];
ends['arp-fit-clk'] = 128 * 240;
arpVoice('arp-fit-ext', { mode: 1, rate: 9, octaves: 1, gate: 0.4 }, 1, 120);
{
  const p = tests['arp-fit-ext'], alloc = p.modules.find((m) => m.type === 'alloc')!, out = p.modules.find((m) => m.type === 'output')!;
  p.cables = p.cables.filter((c) => c.to.module !== out.id);
  p.cables.push({ from: { module: alloc.id, port: 'gate' }, to: { module: out.id, port: 'l' } }, { from: { module: alloc.id, port: 'pitch' }, to: { module: out.id, port: 'r' } });
}
{
  const ev: Ev[] = [[0, 'ext', 0], [128 * 2, 'on', 62], [128 * 2, 'on', 65], [128 * 2, 'on', 69]];
  for (let t = 0; t < 400; t++) ev.push([128 * 4 + 700 * t - (t % 5 === 2 ? 300 : 0), 'tick', 0]);
  ev.push([128 * 4 + 700 * 400, 'off', 62], [128 * 4 + 700 * 400, 'off', 65], [128 * 4 + 700 * 400, 'off', 69]);
  events['arp-fit-ext'] = ev;
  ends['arp-fit-ext'] = 128 * 4 + 700 * 400 + 128 * 40;
}
// the Main module's clock (24 ppqn while the transport runs) through a divider into an envelope; run opens a second VCA
tests['main-clock-run'] = make('main-clock-run', (add, wire) => {
  const kb = add('fm1', 0, 0, { tempo: 150 });
  const d = add('clkdiv', 200, 0);
  const e = add('adsr', 400, 0, { a: 0.001, d: 0.05, s: 0, r: 0.02 });
  const o = add('osc', 400, 200, { wave: 1, level: 0.7 });
  const v = add('vca', 600, 0);
  const v2 = add('vca', 800, 0);
  const out = add('output', 1000, 0, { level: 0.7 });
  wire(kb, 'clock', d, 'clock');
  wire(d, 'd8', e, 'gate');
  wire(kb, 'pitch', o, 'pitch');
  wire(o, 'out', v, 'in');
  wire(e, 'env', v, 'cv');
  wire(v, 'out', v2, 'in');
  wire(kb, 'run', v2, 'cv');
  wire(v2, 'out', out, 'l');
});
events['main-clock-run'] = [[0, 'on', 57], [128 * 20, 'run', 0], [128 * 160, 'stop', 0], [128 * 200, 'run', 0], [128 * 250, 'off', 57]];
ends['main-clock-run'] = 128 * 280;

// the panel (#60): two Macros (K5 / K6 before the device pages) into an oscillator's level and fine tune, the FX button opens a VCA, the REC button (switched on
// in the patch: the binary's on mask) a second one
tests['panel-buttons'] = make('panel-buttons', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const k5 = add('macro', 0, 0, { value: 0.8 });
  const k6 = add('macro', 0, 0, { value: 0.3 });
  const o = add('osc', 200, 0, { wave: 2, level: 0.5 });
  const v = add('vca', 400, 0);
  const v2 = add('vca', 600, 0);
  const out = add('output', 800, 0, { level: 0.7 });
  wire(kb, 'pitch', o, 'pitch');
  wire(k5, 'out', v, 'p1');
  wire(k6, 'out', o, 'p1');
  wire(o, 'out', v, 'in');
  wire(kb, 'fx', v, 'cv');
  wire(v, 'out', v2, 'in');
  wire(kb, 'arp', v2, 'cv');
  wire(v2, 'out', out, 'l');
});
tests['panel-buttons'].modules[0].panel = { toggle: ['arp'], on: ['arp'], labels: { fx: 'GATE' } };
events['panel-buttons'] = [[0, 'on', 60], [128 * 20, 'bon', 0], [128 * 60, 'boff', 0], [128 * 80, 'bon', 0], [128 * 100, 'boff', 6], [128 * 140, 'bon', 6], [128 * 160, 'off', 60]];
ends['panel-buttons'] = 128 * 180;

// Toggle buttons (#116): FX bypasses a closed VCA while held (the oscillator gets through), ARP switches a folder that the
// patch was saved with bypassed (on: its target bypassed) back in and out
tests['button-toggle'] = make('button-toggle', (add, wire) => {
  const kb = add('fm1', 0, 0);
  const o = add('osc', 200, 0, { wave: 0, level: 0.5 });
  const f = add('shape', 400, 0, { drive: 8 });
  const v = add('vca', 600, 0);
  const out = add('output', 800, 0, { level: 0.7 });
  wire(kb, 'pitch', o, 'pitch');
  wire(o, 'out', f, 'in');
  wire(f, 'out', v, 'in');
  wire(v, 'out', out, 'l');
});
{
  const t = tests['button-toggle'];
  const [vca, fold] = [t.modules.find((m) => m.type === 'vca')!, t.modules.find((m) => m.type === 'shape')!];
  fold.bypass = true;
  t.modules[0].panel = { toggle: ['arp'], on: ['arp'], kinds: { fx: 'bypass', arp: 'bypass', scl: 'nothing' }, targets: { fx: { module: vca.id }, arp: { module: fold.id } } };
}
events['button-toggle'] = [[0, 'on', 60], [128 * 20, 'bon', 0], [128 * 60, 'boff', 0], [128 * 70, 'bon', 0], [128 * 80, 'boff', 6], [128 * 110, 'bon', 6], [128 * 130, 'boff', 0], [128 * 150, 'off', 60]];
ends['button-toggle'] = 128 * 170;


// Steps (#83): drum tracks on the transport. A kick on the quarters (accent on the first: full velocity opens more
// level), a hat at 1/16 over 12 steps with chances (the deterministic hash), swing and a short gate, and a third track at
// 1/8T; stop and run again restart them all at step 1. The patterns are written as before #133 (step bytes) and migrated.
const pattern = (on: number[], acc: number[] = [], chance: Record<number, number> = {}): StepNote[] | undefined =>
  migrateSteps(Array.from({ length: 64 }, (_, k) => stepByte({ on: on.includes(k), accent: acc.includes(k), chance: chance[k] ?? 100 })));
const drum = (add: Parameters<Build>[0], wire: Parameters<Build>[1], x: number, wave: number, pitch: number, decay: number): { st: number; v: number } => {
  const st = add('steps', x, 0, {});
  const e = add('adsr', x, 200, { a: 0.001, d: decay, s: 0, r: 0.01 });
  const o = add('osc', x, 400, { wave, level: 0.6, coarse: pitch });
  const v = add('vca', x, 600);
  const va = add('vca', x, 800);
  const c = add('const', x, 1000, { value: 0.4 });
  wire(st, 'trig', e, 'gate');
  wire(o, 'out', v, 'in');
  wire(e, 'env', v, 'cv');
  wire(v, 'out', va, 'in');
  wire(c, 'out', va, 'cv');
  wire(st, 'vel', va, 'cv');
  return { st, v: va };
};
tests['steps-kit'] = make('steps-kit', (add, wire) => {
  const kb = add('fm1', 0, 0, { tempo: 140 });
  const out = add('output', 2000, 0, { level: 0.6 });
  const mx = add('mixer', 1800, 0);
  const a = drum(add, wire, 200, 0, -12, 0.12);
  const b = drum(add, wire, 600, 3, 12, 0.03);
  const c = drum(add, wire, 1000, 1, 0, 0.06);
  wire(a.v, 'out', mx, 'in1');
  wire(b.v, 'out', mx, 'in2');
  wire(c.v, 'out', mx, 'in3');
  wire(mx, 'out', out, 'l');
});
{
  const st = tests['steps-kit'].modules.filter((m) => m.type === 'steps');
  st[0].name = 'KICK';
  st[0].notes = pattern([0, 4, 8, 12], [0]);
  Object.assign(st[1].params, { len: 12, rate: 4, swing: 66, gate: 0.1 });
  st[1].name = 'HAT';
  st[1].notes = pattern([0, 1, 2, 3, 5, 6, 7, 9, 10, 11], [2, 6], { 1: 50, 3: 25, 5: 75, 7: 5, 9: 50, 11: 90 });
  Object.assign(st[2].params, { len: 5, rate: 3, gate: 0.6 });
  st[2].notes = pattern([0, 2, 3], [3]);
}
events['steps-kit'] = [[128 * 5, 'run', 0], [128 * 380, 'stop', 0], [128 * 420, 'run', 0]];
ends['steps-kit'] = 128 * 560;

// step values (#93): a melody track (notes and velocities) into an oscillator and a VCA, transposed 3 semitones up by a
// Constant in its transpose input; a second track with notes only (default velocities) on an external clock
tests['steps-notes'] = make('steps-notes', (add, wire) => {
  add('fm1', 0, 0, { tempo: 150 });
  const out = add('output', 2000, 0, { level: 0.6 });
  const mx = add('mixer', 1800, 0);
  const tr = add('const', 100, 400, { value: 0.25 });
  const voice = (x: number, wave: number): { st: number; v: number } => {
    const st = add('steps', x, 0, { len: 8, rate: 4, gate: 0.5 });
    const o = add('osc', x + 100, 0, { wave });
    const env = add('adsr', x + 100, 200, { a: 0.002, d: 0.08, s: 0.4, r: 0.05 });
    const v1 = add('vca', x + 200, 0);
    const v2 = add('vca', x + 300, 0);
    wire(st, 'pitch', o, 'pitch');
    wire(st, 'trig', env, 'gate');
    wire(o, 'out', v1, 'in');
    wire(env, 'env', v1, 'cv');
    wire(v1, 'out', v2, 'in');
    wire(st, 'vel', v2, 'cv');
    return { st, v: v2 };
  };
  const a = voice(200, 1);
  const b = voice(700, 2);
  wire(tr, 'out', a.st, 'transpose');
  const clk = add('lfo', 600, 400, { wave: 3, rate: 5, depth: 1 });
  wire(clk, 'out', b.st, 'clk');
  wire(a.v, 'out', mx, 'in1');
  wire(b.v, 'out', mx, 'in2');
  wire(mx, 'out', out, 'l');
});
{
  const st = tests['steps-notes'].modules.filter((m) => m.type === 'steps');
  const bytes = (on: number[], acc: number[] = []): number[] => Array.from({ length: 64 }, (_, k) => stepByte({ on: on.includes(k), accent: acc.includes(k), chance: 100 }));
  st[0].notes = migrateSteps(bytes([0, 1, 2, 3, 4, 5, 6, 7], [4]), Array.from({ length: 64 }, (_, k) => [48, 55, 60, 63, 67, 70, 72, 41][k % 8]), Array.from({ length: 64 }, (_, k) => [127, 40, 90, 20, 110, 64, 1, 100][k % 8]));
  Object.assign(st[1].params, { len: 6 });
  st[1].notes = migrateSteps(bytes([0, 2, 3, 5]), Array.from({ length: 64 }, (_, k) => [36, 36, 43, 39, 36, 31][k % 6]));
}
events['steps-notes'] = [[128 * 5, 'run', 0]];
ends['steps-notes'] = 128 * 400;

// ties (#128), now longer notes (#133): the steps-notes voices with notes held through tied steps (migrated: a held note
// through two ties, a tie after an off step plays nothing, a tie on the first step is dropped), swing on; the second
// track on an external clock
tests['steps-tie'] = structuredClone(tests['steps-notes']);
tests['steps-tie'].name = 'steps-tie';
{
  const st = tests['steps-tie'].modules.filter((m) => m.type === 'steps');
  const T = 0x80;
  Object.assign(st[0].params, { swing: 62 });
  const lanes = (l: number[]): number[] => Array.from({ length: 64 }, (_, k) => l[k % l.length]);
  st[0].notes = migrateSteps(lanes([stepByte({ on: true, accent: true, chance: 100 }), T, T, 0, T, stepByte({ on: true, accent: false, chance: 100 }), 0, T]), lanes([48, 55, 60, 63, 67, 70, 72, 41]), lanes([127, 40, 90, 20, 110, 64, 1, 100]));
  st[1].notes = migrateSteps(lanes([stepByte({ on: true, accent: false, chance: 100 }), T, 0, stepByte({ on: true, accent: false, chance: 100 }), T, T]), lanes([36, 36, 43, 39, 36, 31]));
}
events['steps-tie'] = [[128 * 5, 'run', 0]];
ends['steps-tie'] = 128 * 400;

// a track stepped by a clock in clk (an LFO square) and sent back to step 1 by the key's gate (reset); a second track on
// MIDI clock: ticks every 900 samples (about 122 bpm), then the clock stops and the tempo takes over again
tests['steps-clk'] = make('steps-clk', (add, wire) => {
  const kb = add('fm1', 0, 0, { tempo: 100 });
  const l = add('lfo', 200, 0, { wave: 3, rate: 9, depth: 1 });
  const out = add('output', 2000, 0, { level: 0.6 });
  const mx = add('mixer', 1800, 0);
  const a = drum(add, wire, 400, 2, 0, 0.05);
  const b = drum(add, wire, 800, 0, 7, 0.08);
  wire(l, 'out', a.st, 'clk');
  wire(kb, 'gate', a.st, 'reset');
  wire(a.v, 'out', mx, 'in1');
  wire(b.v, 'out', mx, 'in2');
  wire(mx, 'out', out, 'l');
});
{
  const st = tests['steps-clk'].modules.filter((m) => m.type === 'steps');
  Object.assign(st[0].params, { len: 7, swing: 60, gate: 0.4 });
  st[0].notes = pattern([0, 1, 3, 4, 6], [4], { 3: 40 });
  Object.assign(st[1].params, { len: 16, rate: 5, swing: 75 });
  st[1].notes = pattern([0, 3, 5, 6, 9, 12, 14], [0, 9], { 5: 60, 14: 30 });
}

// the rates 1/2 and 1/64 and swing to 80 % (#351, past the range's max: ParamDef.top). A 1/64 track (every second step
// half a tick after a tick) at 80 % swing, a 1/2 track, a track morphed past max (rate 1/16 -> 1/64, a choice: B; swing
// 60 -> 80, linearly), and a track whose base is past max under its pins (rate 1/64 + p2, swing 78 - p1: clamped to the
// stretch, not pulled back to max); stop and run; then MIDI clock with every seventh tick early (the half tick's step
// comes with it). Modules without a B side stay untouched by the morph (format 36, #355).
tests['steps-rates'] = make('steps-rates', (add, wire) => {
  const kb = add('fm1', 0, 0, { tempo: 133, morph: 0.6 });
  const out = add('output', 2000, 0, { level: 0.6 });
  const mx = add('mixer', 1800, 0);
  const a = drum(add, wire, 200, 0, -12, 0.03);
  const b = drum(add, wire, 600, 3, 12, 0.2);
  const c = drum(add, wire, 1000, 1, 0, 0.04);
  const d = drum(add, wire, 1400, 0, -24, 0.02);
  const up = add('const', 1400, 1200, { value: 0.125 });
  const down = add('const', 1400, 1400, { value: -0.0625 });
  wire(up, 'out', d.st, 'p2');
  wire(down, 'out', d.st, 'p1');
  wire(a.v, 'out', mx, 'in1');
  wire(b.v, 'out', mx, 'in2');
  wire(c.v, 'out', mx, 'in3');
  wire(d.v, 'out', mx, 'in4');
  wire(mx, 'out', out, 'l');
  void kb;
});
{
  const st = tests['steps-rates'].modules.filter((m) => m.type === 'steps');
  Object.assign(st[0].params, { len: 16, rate: 8, swing: 80, gate: 0.5 });
  st[0].notes = pattern([0, 1, 2, 3, 5, 6, 7, 9, 10, 12, 13, 15], [0, 8]);
  Object.assign(st[1].params, { len: 4, rate: 7, gate: 0.3 });
  st[1].notes = pattern([0, 1, 3], [1]);
  Object.assign(st[2].params, { len: 8, rate: 4, swing: 60, gate: 0.4 });
  st[2].paramsB = { ...st[2].params, rate: 8, swing: 80 };
  st[2].notes = pattern([0, 1, 2, 3, 4, 5, 6, 7], [4]);
  Object.assign(st[3].params, { len: 12, rate: 8, swing: 78, gate: 0.6 });
  st[3].map = { ...st[3].map!, p1: ['swing'], p2: ['rate'] };
  st[3].notes = pattern([0, 1, 3, 4, 5, 7, 8, 9, 11], [3], { 5: 50 });
  const ev: Ev[] = [[128 * 4, 'run', 0], [128 * 300, 'stop', 0], [128 * 330, 'run', 0], [128 * 500, 'ext', 0]];
  for (let t = 0; t < 160; t++) ev.push([128 * 500 + 900 * t - (t % 7 === 3 ? 600 : 0), 'tick', 0]);
  ev.push([128 * 500 + 900 * 160 + 200, 'int', 0]);
  events['steps-rates'] = ev;
  ends['steps-rates'] = 128 * 500 + 900 * 160 + 128 * 100;
}

// keys out (#133): a Steps track of chords (notes of different lengths, one through the loop's end and cut there, a chance
// per note, a note past len that never plays) into a Voice allocator of three voices in a poly assembly (osc, envelope,
// VCA); transposed a fifth up by a Constant; four notes at once take a voice over
const n = (at: number, len: number, note: number, vel = 100, chance?: number): StepNote => ({ at, len, note, vel, ...(chance ? { chance } : {}) });
tests['steps-keys'] = make('steps-keys', (add, wire) => {
  add('fm1', 0, 0, { tempo: 160 });
  const st = add('steps', 200, 0, { len: 12, rate: 4, gate: 0.7, swing: 58 });
  const tr = add('const', 200, 300, { value: 7 / 12 });
  const al = add('alloc', 400, 0, { voices: 3 });
  const o = add('osc', 600, 0, { wave: 1, level: 0.5 });
  const e = add('adsr', 600, 200, { a: 0.003, d: 0.1, s: 0.5, r: 0.04 });
  const v = add('vca', 800, 0);
  const out = add('output', 1000, 0, { level: 0.6 });
  wire(tr, 'out', st, 'transpose');
  wire(st, 'keys', al, 'keys');
  wire(al, 'pitch', o, 'pitch');
  wire(al, 'gate', e, 'gate');
  wire(al, 'vel', v, 'p1');
  wire(o, 'out', v, 'in');
  wire(e, 'env', v, 'cv');
  wire(v, 'out', out, 'l');
  // right: trig and the voices' velocities (summed out of the group; a part holding its velocity never goes idle, so the
  // engines' idle judgment, which can differ by a block on a release tail, plays no part here)
  const mr = add('mixer', 1000, 200, { l1: 0.3, l2: 0.3 });
  wire(st, 'trig', mr, 'in1');
  wire(al, 'vel', mr, 'in2');
  wire(mr, 'out', out, 'r');
});
{
  const p = tests['steps-keys'];
  const ids = p.modules.filter((m) => ['alloc', 'osc', 'adsr', 'vca'].includes(m.type)).map((m) => m.id);
  makeAssembly(p, ids, 'chord voices').poly = {};
  p.modules.find((m) => m.type === 'steps')!.notes = [n(0, 4, 48), n(0, 1, 55, 70), n(0, 2, 60, 127), n(2, 1, 67, 90, 50), n(4, 2, 50), n(4, 2, 57), n(4, 2, 62), n(4, 1, 65, 40),
    n(7, 1, 64, 110, 25), n(8, 3, 45), n(9, 1, 72, 60), n(10, 6, 52, 100), n(13, 1, 70)];
}
events['steps-keys'] = [[128 * 5, 'run', 0], [128 * 500, 'stop', 0]];
ends['steps-keys'] = 128 * 560;

// keys out into one voice, legato auto: notes one after another retrigger the envelope (the off and the next on land in
// the same block: the part restarts), overlapping ones glide on without a new attack; a muted gap
tests['steps-legato'] = make('steps-legato', (add, wire) => {
  add('fm1', 0, 0, { tempo: 128 });
  const st = add('steps', 200, 0, { len: 8, rate: 5, gate: 1 });
  const al = add('alloc', 400, 0, { voices: 1, legato: 0 });
  const o = add('osc', 600, 0, { wave: 2, level: 0.5 });
  const e = add('adsr', 600, 200, { a: 0.01, d: 0.05, s: 0.3, r: 0.02 });
  const v = add('vca', 800, 0);
  const out = add('output', 1000, 0, { level: 0.6 });
  wire(st, 'keys', al, 'keys');
  wire(al, 'pitch', o, 'pitch');
  wire(al, 'gate', e, 'gate');
  wire(o, 'out', v, 'in');
  wire(e, 'env', v, 'cv');
  wire(v, 'out', out, 'l');
});
tests['steps-legato'].modules.find((m) => m.type === 'steps')!.notes = [n(0, 1, 60), n(1, 1, 62), n(2, 2, 64), n(3, 2, 67), n(5, 1, 60), n(6, 2, 55)];
events['steps-legato'] = [[128 * 5, 'run', 0]];
ends['steps-legato'] = 128 * 400;
{
  const ev: Ev[] = [[128 * 3, 'run', 0], [128 * 40, 'on', 60], [128 * 41, 'off', 60], [128 * 150, 'on', 62], [128 * 180, 'off', 62], [128 * 200, 'ext', 0]];
  for (let t = 0; t < 200; t++) ev.push([128 * 200 + 900 * t + (t % 3) * 37, 'tick', 0]);
  ev.push([128 * 200 + 900 * 200 + 200, 'int', 0]);
  events['steps-clk'] = ev;
  ends['steps-clk'] = 128 * 200 + 900 * 200 + 128 * 120;
}

// Drum map (#137): a Steps track into one map (a row's gate while its note sounds, restarted by the same note at once
// and by a note over a held one; velocities), Main's keys into another (a key held, let go and hit again in one block)
tests['drummap'] = make('drummap', (add, wire) => {
  const main = add('fm1', 0, 0, { tempo: 150 });
  const st = add('steps', 200, 0, { len: 8, rate: 4, gate: 0.5 });
  const dm = add('drummap', 400, 0);
  const dk = add('drummap', 400, 400, { n1: 60, n2: 62 });
  const ml = add('mixer', 600, 0, { l1: 0.3, l2: 0.3, l3: 0.2, l4: 0.2 });
  const mr = add('mixer', 600, 400, { l1: 0.3, l2: 0.3, l3: 0.3, l4: 0 });
  const out = add('output', 800, 0, { level: 1 });
  wire(st, 'keys', dm, 'keys');
  wire(main, 'keys', dk, 'keys');
  wire(dm, 'g1', ml, 'in1');
  wire(dm, 'v1', ml, 'in2');
  wire(dm, 'g2', ml, 'in3');
  wire(dm, 'g4', ml, 'in4');
  wire(dk, 'g1', mr, 'in1');
  wire(dk, 'v1', mr, 'in2');
  wire(dk, 'g2', mr, 'in3');
  wire(ml, 'out', out, 'l');
  wire(mr, 'out', out, 'r');
});
tests['drummap'].modules.find((m) => m.type === 'steps')!.notes = [n(0, 2, 36), n(1, 1, 36, 90), n(2, 1, 38, 127), n(3, 2, 36, 50), n(4, 1, 42, 60), n(5, 3, 42), n(6, 1, 38, 20)];
events['drummap'] = [[128 * 4, 'run', 0], [128 * 30, 'on', 60], [128 * 60, 'on', 62], [128 * 90, 'off', 60], [128 * 90 + 40, 'on', 60],
  [128 * 120, 'off', 62], [128 * 140, 'off', 60], [128 * 300, 'stop', 0]];
ends['drummap'] = 128 * 360;

// A drum track's black keys on the FM-1's SEQ page (#368): a note played into the track's keys in (thru) sounds through it
// into its Drum map, the row up while held; recording live, it lands on the nearest step lasting the whole steps held. The
// track plays the recorded notes on the next pass; stopped, a held note keeps its row up, nothing recorded.
tests['drum-thru'] = make('drum-thru', (add, wire) => {
  add('fm1', 0, 0, { tempo: 150 });
  const st = add('steps', 200, 0, { len: 8, rate: 4, gate: 0.5 });
  const dm = add('drummap', 400, 0);
  const ml = add('mixer', 600, 0, { l1: 0.4, l2: 0.3, l3: 0.3 });
  const out = add('output', 800, 0, { level: 1 });
  wire(st, 'keys', dm, 'keys');
  wire(dm, 'g1', ml, 'in1');
  wire(dm, 'v1', ml, 'in2');
  wire(dm, 'g2', ml, 'in3');
  wire(ml, 'out', out, 'l');
  wire(dm, 'g3', out, 'r');
});
{
  const st = tests['drum-thru'].modules.findIndex((m) => m.type === 'steps');
  events['drum-thru'] = [[128 * 4, 'run', 0], [128 * 6, 'rec', st, 1], [128 * 20, 'thon', st, 36], [128 * 120, 'thoff', st, 36],
    [128 * 140, 'thon', st, 38], [128 * 150, 'thoff', st, 38], [128 * 160, 'take', 0], [128 * 170, 'rec', st, 0],
    [128 * 400, 'stop', 0], [128 * 420, 'thon', st, 39], [128 * 480, 'thoff', st, 39], [128 * 500, 'take', 0]];
  ends['drum-thru'] = 128 * 540;
}

// A drum track's row mutes (#1510, D-1551): rmon / rmoff mute and unmute the row of a note (`ch`) on the track (module
// index `note`; engine.ts setRowMutes, engine.c eng_steps_row_mute). A muted row's notes start nothing, its trig
// conditions judged as ever (the PRE hat after a muted chance hat follows it unmuted again); ratchets, a flam and micro
// timing early and late queue hits that a mute drops. Kick, snare and closed hat (rows 1, 2, 4) into the left channel at
// three levels, the track's trig into the right: a note that starts shows on the sample
tests['steps-row-mutes'] = make('steps-row-mutes', (add, wire) => {
  add('fm1', 0, 0, { tempo: 150 });
  const st = add('steps', 200, 0, { len: 8, rate: 4, gate: 0.5, swing: 60 });
  const dm = add('drummap', 400, 0);
  const ml = add('mixer', 600, 0, { l1: 0.5, l2: 0.3, l3: 0.15 });
  const out = add('output', 800, 0, { level: 1 });
  wire(st, 'keys', dm, 'keys');
  wire(dm, 'g1', ml, 'in1');
  wire(dm, 'g2', ml, 'in2');
  wire(dm, 'g4', ml, 'in3');
  wire(ml, 'out', out, 'l');
  wire(st, 'trig', out, 'r');
});
{
  const p = tests['steps-row-mutes'];
  p.modules.find((m) => m.type === 'steps')!.notes = [n(0, 1, 36), { ...n(4, 1, 36), ratchet: 3 }, { ...n(2, 1, 38), micro: 6 },
    { ...n(6, 1, 38), micro: -8 }, n(1, 1, 42), { ...n(3, 1, 42), flam: true }, n(5, 1, 42, 80, 50), { ...n(7, 1, 42), cond: COND_PRE }];
  const st = p.modules.findIndex((m) => m.type === 'steps');
  events['steps-row-mutes'] = [[128 * 4, 'run', 0], [128 * 100, 'rmon', st, 38], [128 * 200, 'rmon', st, 42], [128 * 300, 'rmoff', st, 38],
    [128 * 380, 'rmon', st, 36], [128 * 451, 'rmoff', st, 42], [128 * 452, 'rmoff', st, 36], [128 * 520, 'rmon', st, 42],
    [128 * 600, 'stop', 0], [128 * 620, 'run', 0], [128 * 700, 'rmoff', st, 42], [128 * 705, 'rmon', st, 37]];
  ends['steps-row-mutes'] = 128 * 800;
}

// QUANTIZE (D-843): the same drum track swung (62 %), recording a live take with QUANTIZE OFF, then 50 %. Each played
// note goes on the step whose swung start is nearer and keeps its distance from it (half of it at 50 %) as micro timing,
// the swing's delay taken out. The snare lands over a note with a ratchet and micro timing: it keeps the ratchet and takes
// its own timing. The next passes play the take back with that timing.
tests['drum-thru-unquant'] = make('drum-thru-unquant', (add, wire) => {
  add('fm1', 0, 0, { tempo: 150 });
  const st = add('steps', 200, 0, { len: 8, rate: 4, gate: 0.5, swing: 62 });
  const dm = add('drummap', 400, 0);
  const ml = add('mixer', 600, 0, { l1: 0.4, l2: 0.3, l3: 0.3 });
  const out = add('output', 800, 0, { level: 1 });
  wire(st, 'keys', dm, 'keys');
  wire(dm, 'g1', ml, 'in1');
  wire(dm, 'v1', ml, 'in2');
  wire(dm, 'g2', ml, 'in3');
  wire(ml, 'out', out, 'l');
  wire(dm, 'g3', out, 'r');
});
{
  const p = tests['drum-thru-unquant'], st = p.modules.findIndex((m) => m.type === 'steps');
  p.modules[st].notes = [{ at: 1, len: 1, note: 38, vel: 100, ratchet: 2, micro: 6 }];
  events['drum-thru-unquant'] = [[128 * 2, 'quant', 2], [128 * 4, 'run', 0], [128 * 6, 'rec', st, 1], [128 * 20, 'thon', st, 36],
    [128 * 30, 'thoff', st, 36], [128 * 50, 'thon', st, 38], [128 * 58, 'thoff', st, 38], [128 * 85, 'thon', st, 39],
    [128 * 90, 'thoff', st, 39], [128 * 100, 'quant', 1], [128 * 112, 'thon', st, 36], [128 * 118, 'thoff', st, 36],
    [128 * 160, 'take', 0], [128 * 170, 'rec', st, 0], [128 * 600, 'stop', 0]];
  ends['drum-thru-unquant'] = 128 * 640;
}

// Dilla mode's feel (D-844, D-845): a drum track swung 58 % with every note 2/24 early (feel), its Drum map's snare row
// 6/24 late and closed hat 3/24 early (off2, off4), one note with its own micro timing on top, and a little humanize
// (3/24 either way), hashed from the seed, the time round the pattern, the step and the note: the C engine must land
// every hit where the reference does, pass after pass (early hits queued at the step before, late ones after the step)
tests['steps-feel'] = make('steps-feel', (add, wire) => {
  add('fm1', 0, 0, { tempo: 96 });
  const st = add('steps', 200, 0, { len: 8, rate: 4, gate: 0.4, swing: 58, feel: -2, human: 3 });
  const dm = add('drummap', 400, 0, { off2: 6, off4: -3 });
  const ml = add('mixer', 600, 0, { l1: 0.4, l2: 0.3, l3: 0.3 });
  const out = add('output', 800, 0, { level: 1 });
  wire(st, 'keys', dm, 'keys');
  wire(dm, 'g1', ml, 'in1');
  wire(dm, 'g2', ml, 'in2');
  wire(dm, 'g4', ml, 'in3');
  wire(ml, 'out', out, 'l');
  wire(dm, 'v2', out, 'r');
});
tests['steps-feel'].modules.find((m) => m.type === 'steps')!.notes = [
  { at: 0, len: 1, note: 36, vel: 120 }, { at: 0, len: 1, note: 42, vel: 70 }, { at: 1, len: 1, note: 42, vel: 60 },
  { at: 2, len: 1, note: 38, vel: 110 }, { at: 2, len: 1, note: 42, vel: 70, micro: -5 }, { at: 3, len: 1, note: 42, vel: 60, ratchet: 2 },
  { at: 4, len: 1, note: 36, vel: 100 }, { at: 5, len: 1, note: 36, vel: 90, micro: 7 }, { at: 6, len: 1, note: 38, vel: 120 },
  { at: 7, len: 1, note: 42, vel: 50 },
];
events['steps-feel'] = [[128 * 4, 'run', 0], [128 * 900, 'stop', 0]];
ends['steps-feel'] = 128 * 960;

// The row offsets through a bypassed Arpeggiator (8 Lire's track > arp > Drum map, D-844): the snare row 8/24 late and
// the closed hat 4/24 early, as when the track plays the map directly
tests['steps-feel-arp'] = make('steps-feel-arp', (add, wire) => {
  add('fm1', 0, 0, { tempo: 110 });
  const st = add('steps', 200, 0, { len: 4, rate: 4, gate: 0.4 });
  const a = add('arp', 300, 0, { mode: 0, rate: 4, gate: 0.5 });
  const dm = add('drummap', 400, 0, { off2: 8, off4: -4 });
  const ml = add('mixer', 600, 0, { l1: 0.4, l2: 0.3, l3: 0.3 });
  const out = add('output', 800, 0, { level: 1 });
  wire(st, 'keys', a, 'keys');
  wire(a, 'keys', dm, 'keys');
  wire(dm, 'g1', ml, 'in1');
  wire(dm, 'g2', ml, 'in2');
  wire(dm, 'g4', ml, 'in3');
  wire(ml, 'out', out, 'l');
});
tests['steps-feel-arp'].modules.find((m) => m.type === 'arp')!.bypass = true;
tests['steps-feel-arp'].modules.find((m) => m.type === 'steps')!.notes = [
  { at: 0, len: 1, note: 36, vel: 120 }, { at: 1, len: 1, note: 42, vel: 70 }, { at: 2, len: 1, note: 38, vel: 110 },
  { at: 3, len: 1, note: 42, vel: 60 },
];
events['steps-feel-arp'] = [[128 * 4, 'run', 0], [128 * 500, 'stop', 0]];
ends['steps-feel-arp'] = 128 * 540;

// Humanize on a melodic track (no Drum map: no row offsets), the most (23/24), so hits move a lot, early and late, chords
// too: the hits to come share the slots (STEPS_HITS) as a dense humanize does
tests['steps-human'] = make('steps-human', (add, wire) => {
  add('fm1', 0, 0, { tempo: 132 });
  const st = add('steps', 200, 0, { len: 4, rate: 4, gate: 0.5, human: 23 });
  const vc = add('osc', 400, 0, { wave: 0 });
  const out = add('output', 600, 0, { level: 0.5 });
  wire(st, 'pitch', vc, 'pitch');
  wire(vc, 'out', out, 'l');
  wire(st, 'trig', out, 'r');
});
tests['steps-human'].modules.find((m) => m.type === 'steps')!.notes = [
  { at: 0, len: 1, note: 60, vel: 100 }, { at: 0, len: 1, note: 64, vel: 100 }, { at: 0, len: 1, note: 67, vel: 100 },
  { at: 1, len: 1, note: 62, vel: 90 }, { at: 2, len: 2, note: 65, vel: 80 }, { at: 2, len: 1, note: 69, vel: 80, ratchet: 3 },
  { at: 3, len: 1, note: 72, vel: 70 },
];
events['steps-human'] = [[128 * 2, 'run', 0], [128 * 700, 'stop', 0]];
ends['steps-human'] = 128 * 760;

// Drum map repeat (#184): Main's keys into two maps that repeat their rows. The left one's rows are on the white keys
// F3..F4 (blocks of eight white keys, a black key plays the white key's row below it): G4 and F3 both play row 1 (the
// second held key neither restarts it nor lets it fall when the first goes), F#4 row 8, F2 row 2, F#5 row 7. The right
// one keeps the General MIDI rows (not all white: blocks of 21 semitones): A3 and D#5 both play the kick, F2 nothing.
tests['drummap-repeat'] = make('drummap-repeat', (add, wire) => {
  const main = add('fm1', 0, 0, {});
  const dw = add('drummap', 200, 0, { n1: 53, n2: 55, n3: 57, n4: 59, n5: 60, n6: 62, n7: 64, n8: 65, repeat: 1 });
  const dg = add('drummap', 200, 400, { repeat: 1 });
  const ml = add('mixer', 400, 0, { l1: 0.3, l2: 0.2, l3: 0.2, l4: 0.15 });
  const ml2 = add('mixer', 400, 200, { l1: 0.1, l2: 0, l3: 0, l4: 0 });
  const mr = add('mixer', 400, 400, { l1: 0.3, l2: 0.3, l3: 0.2, l4: 0 });
  const out = add('output', 600, 0, { level: 1 });
  wire(main, 'keys', dw, 'keys');
  wire(main, 'keys', dg, 'keys');
  wire(dw, 'g1', ml, 'in1');
  wire(dw, 'v1', ml, 'in2');
  wire(dw, 'g8', ml, 'in3');
  wire(dw, 'g2', ml2, 'in2');
  wire(dw, 'g7', ml2, 'in1');
  wire(ml2, 'out', ml, 'in4');
  wire(dg, 'g1', mr, 'in1');
  wire(dg, 'v1', mr, 'in2');
  wire(dg, 'g6', mr, 'in3');
  wire(ml, 'out', out, 'l');
  wire(mr, 'out', out, 'r');
});
events['drummap-repeat'] = [[128 * 10, 'on', 67], [128 * 30, 'on', 53], [128 * 50, 'off', 67], [128 * 70, 'off', 53],
  [128 * 80, 'on', 67], [128 * 80 + 60, 'off', 67], [128 * 82, 'on', 79], [128 * 90, 'on', 66], [128 * 110, 'off', 66],
  [128 * 130, 'on', 41], [128 * 150, 'on', 57], [128 * 160, 'on', 78], [128 * 170, 'off', 57], [128 * 190, 'off', 78],
  [128 * 200, 'off', 41], [128 * 210, 'off', 79]];
ends['drummap-repeat'] = 128 * 240;

// an Arpeggiator on ARP, saved bypassed (the factory patches' arpeggiator): bypassed it hands Main's keys straight to the
// Voicing (a chord sounds as played); ARP (index 6) switches it on (the straight notes let go, it arpeggiates the keys
// still held) and off again (its note lets go, a key pressed after plays straight)
tests['arp-bypass'] = make('arp-bypass', (add, wire) => {
  const kb = add('fm1', 0, 0, { tempo: 140 });
  const a = add('arp', 200, 0, { mode: 0, rate: 4, octaves: 2, gate: 0.5 });
  const al = add('alloc', 400, 0, { voices: 3 });
  const o = add('osc', 600, 0, { wave: 2, level: 0.5 });
  const e = add('adsr', 600, 200, { a: 0.002, d: 0.08, s: 0.5, r: 0.04 });
  const v = add('vca', 800, 0);
  const out = add('output', 1000, 0, { level: 0.6 });
  wire(kb, 'keys', a, 'keys');
  wire(a, 'keys', al, 'keys');
  wire(al, 'pitch', o, 'pitch');
  wire(al, 'gate', e, 'gate');
  wire(o, 'out', v, 'in');
  wire(e, 'env', v, 'cv');
  wire(v, 'out', out, 'l');
});
{
  const t = tests['arp-bypass'];
  const ids = t.modules.filter((m) => ['alloc', 'osc', 'adsr', 'vca'].includes(m.type)).map((m) => m.id);
  makeAssembly(t, ids, 'voice').poly = {};
  const arp = t.modules.find((m) => m.type === 'arp')!;
  arp.bypass = true;
  t.modules[0].panel = { toggle: ['arp'], kinds: { arp: 'bypass' }, targets: { arp: { module: arp.id } } };
}
events['arp-bypass'] = [[0, 'on', 60], [128 * 2, 'on', 64], [128 * 40, 'boff', 6], [128 * 140, 'bon', 6], [128 * 150, 'on', 67], [128 * 170, 'off', 60],
  [128 * 175, 'off', 64], [128 * 190, 'off', 67]];
ends['arp-bypass'] = 128 * 230;

// a Steps track through an Arpeggiator (the factory patches' PATTERN): Main's keys into the track (they pass through it
// unarmed), its keys into the arpeggiator, the arpeggiator's into a Voicing and into a Drum map. Bypassed: the track's notes
// and the keys play straight; ARP on: both arpeggiated (the voice and the map's rows)
tests['steps-arp'] = make('steps-arp', (add, wire) => {
  const kb = add('fm1', 0, 0, { tempo: 150 });
  const st = add('steps', 200, 0, { len: 8, rate: 3, gate: 0.9 });
  const a = add('arp', 400, 0, { mode: 2, rate: 5, octaves: 1, gate: 0.6 });
  const al = add('alloc', 600, 0, { voices: 2 });
  const o = add('osc', 800, 0, { wave: 1, level: 0.5 });
  const e = add('adsr', 800, 200, { a: 0.002, d: 0.06, s: 0.5, r: 0.03 });
  const v = add('vca', 1000, 0);
  const dm = add('drummap', 600, 400, { n1: 60, n2: 64, n3: 67 });
  const mr = add('mixer', 1000, 400, { l1: 0.3, l2: 0.3, l3: 0.3, l4: 0.3 });
  const out = add('output', 1200, 0, { level: 0.6 });
  wire(kb, 'keys', st, 'keys');
  wire(st, 'keys', a, 'keys');
  wire(a, 'keys', al, 'keys');
  wire(a, 'keys', dm, 'keys');
  wire(al, 'pitch', o, 'pitch');
  wire(al, 'gate', e, 'gate');
  wire(o, 'out', v, 'in');
  wire(e, 'env', v, 'cv');
  wire(v, 'out', out, 'l');
  wire(dm, 'g1', mr, 'in1');
  wire(dm, 'g2', mr, 'in2');
  wire(dm, 'g3', mr, 'in3');
  wire(dm, 'v1', mr, 'in4');
  wire(mr, 'out', out, 'r');
});
{
  const t = tests['steps-arp'];
  const ids = t.modules.filter((m) => ['alloc', 'osc', 'adsr', 'vca'].includes(m.type)).map((m) => m.id);
  makeAssembly(t, ids, 'voice').poly = {};
  const arp = t.modules.find((m) => m.type === 'arp')!;
  arp.bypass = true;
  t.modules[0].panel = { toggle: ['arp'], kinds: { arp: 'bypass' }, targets: { arp: { module: arp.id } } };
  t.modules.find((m) => m.type === 'steps')!.notes = [n(0, 4, 60), n(0, 4, 64, 90), n(4, 2, 67, 120), n(6, 1, 60, 70)];
}
events['steps-arp'] = [[128 * 3, 'run', 0], [128 * 60, 'on', 72], [128 * 90, 'off', 72], [128 * 120, 'boff', 6], [128 * 200, 'on', 76], [128 * 240, 'off', 76],
  [128 * 300, 'bon', 6], [128 * 340, 'on', 67], [128 * 360, 'off', 67], [128 * 400, 'stop', 0]];
ends['steps-arp'] = 128 * 440;

// arming and recording from the keys (#134, #135, #139): a melody track (transposed a fourth up) into two voices on the
// left; the shared keyboard and a second track that a cable from Main's keys feeds (into one voice) on the right. Keys
// unarmed: the keyboard and the fed track; armed: through the melody track only (recording live: a short note, a chord, a
// note held two steps), taken into the track and heard on its next passes; disarmed with a key held: it goes quiet; a
// key again unarmed
tests['steps-arm'] = make('steps-arm', (add, wire) => {
  const main = add('fm1', 0, 0, { tempo: 150 });
  const st = add('steps', 200, 0, { len: 8, rate: 4, gate: 0.5 });
  const tr = add('const', 200, 300, { value: 5 / 12 });
  const al = add('alloc', 400, 0, { voices: 2 });
  const o = add('osc', 600, 0, { wave: 1, level: 0.5 });
  const e = add('adsr', 600, 200, { a: 0.003, d: 0.1, s: 0.6, r: 0.03 });
  const v = add('vca', 800, 0);
  const fed = add('steps', 200, 600, { len: 8, rate: 4 });
  const al2 = add('alloc', 400, 600, { voices: 1 });
  const o2 = add('osc', 600, 600, { wave: 2, level: 0.4 });
  const o3 = add('osc', 600, 800, { wave: 0, level: 0.3 });
  const mr = add('mixer', 800, 600, { l1: 0.5, l2: 0.5, l3: 0.3 });
  const out = add('output', 1000, 0, { level: 0.6 });
  wire(tr, 'out', st, 'transpose');
  wire(st, 'keys', al, 'keys');
  wire(al, 'pitch', o, 'pitch');
  wire(al, 'gate', e, 'gate');
  wire(o, 'out', v, 'in');
  wire(e, 'env', v, 'cv');
  wire(v, 'out', out, 'l');
  wire(main, 'keys', fed, 'keys');
  wire(fed, 'keys', al2, 'keys');
  wire(al2, 'pitch', o2, 'pitch');
  wire(main, 'pitch', o3, 'pitch');
  wire(o2, 'out', mr, 'in1');
  wire(o3, 'out', mr, 'in2');
  wire(main, 'gate', mr, 'in3');
  wire(mr, 'out', out, 'r');
});
{
  const p = tests['steps-arm'];
  const ids = p.modules.filter((m) => ['alloc', 'osc', 'adsr', 'vca'].includes(m.type) && m.x < 700 && m.y < 400).map((m) => m.id);
  makeAssembly(p, ids, 'arm voices').poly = {};
  p.modules.find((m) => m.type === 'steps')!.notes = [n(0, 1, 48), n(4, 2, 55)];
}
{
  const arm = tests['steps-arm'].modules.findIndex((m) => m.type === 'steps');
  events['steps-arm'] = [[128 * 4, 'run', 0], [128 * 20, 'on', 60], [128 * 40, 'off', 60],
    [128 * 50, 'arm', arm], [128 * 51, 'rec', arm, 1], [128 * 60, 'on', 64], [128 * 66, 'off', 64],
    [128 * 100, 'on', 67], [128 * 101, 'on', 71], [128 * 140, 'off', 71], [128 * 141, 'off', 67],
    [128 * 170, 'on', 62], [128 * 260, 'off', 62], [128 * 270, 'take', 0], [128 * 280, 'rec', arm, 0],
    [128 * 400, 'on', 69], [128 * 420, 'arm', -1], [128 * 440, 'on', 57], [128 * 460, 'off', 57], [128 * 470, 'off', 69], [128 * 520, 'stop', 0]];
  ends['steps-arm'] = 128 * 560;
}

// #384 (the owner's ruling of 2026-11-04): in a live take a note held round the loop back to where it started, or beyond,
// is recorded as a drone; one held less is a plain note. Then the take plays: the drone holds, the note retriggers
tests['steps-rec-drone'] = make('steps-rec-drone', (add, wire) => {
  add('fm1', 0, 0, { tempo: 240 });
  const st = add('steps', 200, 0, { len: 4, rate: 4, gate: 0.5 });
  const al = add('alloc', 400, 0, { voices: 2, legato: 0 });
  const o = add('osc', 600, 0, { wave: 2, level: 0.4 });
  const e = add('adsr', 600, 200, { a: 0.004, d: 0.05, s: 0.5, r: 0.03 });
  const v = add('vca', 800, 0);
  const out = add('output', 1000, 0, { level: 0.6 });
  wire(st, 'keys', al, 'keys');
  wire(al, 'pitch', o, 'pitch');
  wire(al, 'gate', e, 'gate');
  wire(o, 'out', v, 'in');
  wire(e, 'env', v, 'cv');
  wire(v, 'out', out, 'l');
  wire(st, 'trig', out, 'r');
});
{
  const st = tests['steps-rec-drone'].modules.findIndex((m) => m.type === 'steps');
  events['steps-rec-drone'] = [[128 * 4, 'run', 0], [128 * 10, 'arm', st], [128 * 11, 'rec', st, 1], [128 * 30, 'on', 60], [128 * 130, 'off', 60],
    [128 * 150, 'on', 67], [128 * 180, 'off', 67], [128 * 200, 'take', 0], [128 * 201, 'rec', st, 0], [128 * 202, 'arm', -1], [128 * 600, 'stop', 0]];
  ends['steps-rec-drone'] = 128 * 680;
}

tests['steps-direction-live'] = make('steps-direction-live', (add, wire) => {
  const main = add('fm1', 0, 0, { tempo: 240 });
  const st = add('steps', 0, 0, { len: 4, rate: 6, swing: 75 }, { map: { p1: ['dir'], p2: ['len'] } });
  const scale = add('scale', 0, 0, { gain: 0.05 });
  const out = add('output', 0, 0, { level: 1 });
  wire(main, 'mod', st, 'p1'); wire(main, 'breath', scale, 'in'); wire(scale, 'out', st, 'p2');
  wire(main, 'gate', st, 'reset'); wire(st, 'trig', out, 'l'); wire(st, 'vel', out, 'r');
});
tests['steps-direction-live'].modules.find(m => m.type === 'steps')!.notes = Array.from({ length: 7 }, (_, at) =>
  ({ at, len: at % 3 + 1, note: 60 + at, vel: 30 + at * 10 }));
events['steps-direction-live'] = [[0, 'run', 0], [128 * 40, 'cc', 1, 42], [128 * 80, 'cc', 1, 85],
  [128 * 120, 'cc', 1, 127], [128 * 150, 'cc', 2, 127], [128 * 180, 'on', 60], [128 * 181, 'off', 60],
  [128 * 220, 'cc', 2, 0], [128 * 260, 'cc', 1, 0]];
ends['steps-direction-live'] = 128 * 300;

// A shortened reverse pass cancels an out-of-range swung visit and releases old long notes.
for (const long of [false, true]) {
  const name = `steps-shorten-${long ? 'held' : 'swing'}`;
  tests[name] = make(name, (add, wire) => {
    const main = add('fm1', 0, 0, { tempo: 120 });
    const st = add('steps', 0, 0, { len: 2, dir: 1, swing: long ? 50 : 75 }, { map: { p1: ['len'] } });
    const scale = add('scale', 0, 0, { gain: (long ? 62 : 2) / 63 });
    const out = add('output', 0, 0, { level: 1 });
    wire(main, 'mod', scale, 'in'); wire(scale, 'out', st, 'p1');
    wire(st, 'trig', out, 'l'); wire(st, 'vel', out, 'r');
  });
  tests[name].modules.find(m => m.type === 'steps')!.notes = long
    ? [{ at: 63, len: 64, note: 63, vel: 100 }]
    : Array.from({ length: 4 }, (_, at) => ({ at, len: 1, note: 60 + at, vel: 30 + at * 20 }));
  events[name] = [[0, 'cc', 1, 127], [128, 'run', 0], [128 * (long ? 9 : 52), 'cc', 1, 0]];
  ends[name] = 128 * 220;
}

// Direction changes affect traversal, swing, note duration and live recording in both engines.
for (const dir of [1, 2, 3]) {
  for (const base of ['steps-notes', 'steps-clk', 'steps-arm']) {
    const name = `${base}-dir-${dir}`;
    tests[name] = structuredClone(tests[base]); tests[name].name = name;
    for (const m of tests[name].modules) if (m.type === 'steps') m.params.dir = dir;
    events[name] = structuredClone(events[base]); ends[name] = ends[base];
  }
}
for (const dir of [0, 1, 2, 3]) for (const len of [1, 2, 5, 64]) {
  const name = `steps-direction-${dir}-${len}`;
  tests[name] = make(name, (add, wire) => {
    add('fm1', 0, 0, { tempo: 240 });
    const st = add('steps', 0, 0, { dir, len, swing: 75, rate: 8, gate: 0.5 });
    const out = add('output', 0, 0, { level: 1 });
    wire(st, 'trig', out, 'l'); wire(st, 'vel', out, 'r');
  });
  tests[name].modules.find(m => m.type === 'steps')!.notes = Array.from({ length: len }, (_, at) =>
    ({ at, len: at === len - 1 ? 4 : 1, note: 48 + at, vel: 20 + at, chance: at % 2 ? 50 : 100 }));
  events[name] = [[0, 'run', 0], [128 * 300, 'stop', 0], [128 * 320, 'run', 0]];
  ends[name] = 128 * 600;
}

// patterns (format 48): two tracks of different lengths, each switching at the end of its own pass (a pattern chosen while
// running waits; stopped, it plays at once); a pattern with its own length, one with its own length and rate, long words
// (a chance, an odd velocity) and short ones; a pattern a track has not got plays its first, an empty one is silent; the
// same with the first track backwards and the second at random
for (const dirs of [[0, 0], [1, 3]]) {
  const name = dirs[0] ? 'steps-patterns-dir' : 'steps-patterns';
  tests[name] = make(name, (add, wire) => {
    add('fm1', 0, 0, { tempo: 240 });
    const out = add('output', 2000, 0, { level: 0.6 });
    const voice = (x: number, wave: number, p: Record<string, number>, port: string): void => {
      const st = add('steps', x, 0, p);
      const o = add('osc', x + 100, 0, { wave });
      const env = add('adsr', x + 100, 200, { a: 0.002, d: 0.05, s: 0.5, r: 0.03 });
      const v1 = add('vca', x + 200, 0);
      const v2 = add('vca', x + 300, 0);
      wire(st, 'pitch', o, 'pitch'); wire(st, 'trig', env, 'gate');
      wire(o, 'out', v1, 'in'); wire(env, 'env', v1, 'cv'); wire(v1, 'out', v2, 'in'); wire(st, 'vel', v2, 'cv');
      wire(v2, 'out', out, port);
    };
    voice(200, 1, { len: 8, rate: 6, gate: 0.5, dir: dirs[0] }, 'l');
    voice(700, 2, { len: 6, rate: 6, gate: 0.7, swing: 60, dir: dirs[1] }, 'r');
  });
  const [a, b] = tests[name].modules.filter((m) => m.type === 'steps');
  a.notes = [n(0, 1, 48), n(1, 1, 55, 127), n(2, 2, 60), n(4, 1, 63, 90), n(5, 1, 67), n(6, 2, 70, 40), n(7, 1, 72)];
  a.patterns = [
    { notes: [n(0, 2, 62, 127), n(2, 1, 65), n(3, 1, 67, 100, 50), n(4, 3, 70, 77)], len: 5 },
    { notes: [n(0, 1, 48, 127), n(1, 1, 50), n(3, 2, 53), n(5, 1, 55, 127), n(9, 1, 57), n(11, 4, 60)], len: 12, rate: 5 },
  ];
  b.notes = [n(0, 1, 36), n(2, 1, 43, 70), n(3, 1, 39), n(5, 1, 36, 127)];
  b.patterns = [{ notes: [n(0, 2, 41), n(2, 1, 41, 127), n(4, 1, 44)] }, null, {}];
  events[name] = [[128 * 5, 'run', 0], [128 * 40, 'pat', 1], [128 * 200, 'pat', 2], [128 * 420, 'pat', 3], [128 * 600, 'stop', 0],
    [128 * 620, 'pat', 1], [128 * 640, 'run', 0], [128 * 800, 'pat', 0]];
  ends[name] = 128 * 1000;
}
// stored pattern links (#901, format 59): steps-patterns with patterns 2 and 4 linked to stored patterns whose payloads
// are not the patch's (edited copies), so they stay in the patterns section and the links section follows the P-locks.
// The engines play the inline patterns: the C reader skips the links (without a store a reference loads nothing)
tests['steps-links'] = structuredClone(tests['steps-patterns']);
tests['steps-links'].name = 'steps-links';
tests['steps-links'].modules.find((m) => m.type === 'fm1')!.seq = { links: { 1: { id: 7, hash: 1 }, 3: { id: 0x1234, hash: 2 } } };
events['steps-links'] = events['steps-patterns'];
ends['steps-links'] = ends['steps-patterns'];
{
  const bin = encodePatch(tests['steps-links'], true);
  if (!((bin[6] | bin[7] << 8) & FLAG_LINKS) || bin[1] !== FORMAT_LINKS) throw new Error('steps-links: no links section');
}

// drones and ties across the loop point (#384, format 50): a track's keys into a two-voice allocator. A drone (tied round
// the loop onto its own step) holds through every pass and never starts again; a note tied across the loop point runs on
// into the next pass's first steps; a plain full-length note starts again each pass. Stop ends them, PLAY starts them
// again; a pattern without the drone ends it, back to pattern 1 it starts on its step. The same forwards, in ping-pong
// (the end of a pass cuts plain notes there, not tied ones) and at random
for (const dir of [0, 2, 3]) {
  const name = ['steps-drone', '', 'steps-drone-pp', 'steps-drone-rnd'][dir];
  tests[name] = make(name, (add, wire) => {
    add('fm1', 0, 0, { tempo: 200 });
    const st = add('steps', 200, 0, { len: 6, rate: 5, gate: 0.6, dir });
    const al = add('alloc', 400, 0, { voices: 2, legato: 0 });
    const o = add('osc', 600, 0, { wave: 2, level: 0.4 });
    const e = add('adsr', 600, 200, { a: 0.004, d: 0.06, s: 0.5, r: 0.03 });
    const v = add('vca', 800, 0);
    const out = add('output', 1000, 0, { level: 0.6 });
    wire(st, 'keys', al, 'keys');
    wire(al, 'pitch', o, 'pitch');
    wire(al, 'gate', e, 'gate');
    wire(o, 'out', v, 'in');
    wire(e, 'env', v, 'cv');
    wire(v, 'out', out, 'l');
    wire(st, 'trig', out, 'r');
  });
  const t = tests[name].modules.find((m) => m.type === 'steps')!;
  t.notes = [{ ...n(1, STEPS_MAX, 43), wrap: true }, { ...n(4, 4, 55, 90), wrap: true }, n(2, 1, 62, 127)];
  t.patterns = [{ notes: [n(0, 6, 48), n(3, 1, 67)] }];
  events[name] = [[128 * 5, 'run', 0], [128 * 260, 'stop', 0], [128 * 300, 'run', 0], [128 * 420, 'pat', 1], [128 * 600, 'pat', 0]];
  ends[name] = 128 * 900;
}

// a piano roll's chord tied round the loop in step record (D-807, D-819 as amended 2026-12-01): a melodic track's keys into a
// four-voice allocator, three drones on step 6 (the chord as step record writes it), a note tied across the loop point from
// step 7 into the next pass and a plain one-step note. The drones start once on step 6 and hold through every pass; stop
// ends them, PLAY starts them again on their step
tests['steps-roll-drone'] = make('steps-roll-drone', (add, wire) => {
  add('fm1', 0, 0, { tempo: 200 });
  const st = add('steps', 200, 0, { len: 8, rate: 5, gate: 0.6 });
  const al = add('alloc', 400, 0, { voices: 4, legato: 0 });
  const o = add('osc', 600, 0, { wave: 2, level: 0.3 });
  const e = add('adsr', 600, 200, { a: 0.004, d: 0.06, s: 0.5, r: 0.03 });
  const v = add('vca', 800, 0);
  const out = add('output', 1000, 0, { level: 0.6 });
  wire(st, 'keys', al, 'keys');
  wire(al, 'pitch', o, 'pitch');
  wire(al, 'gate', e, 'gate');
  wire(o, 'out', v, 'in');
  wire(e, 'env', v, 'cv');
  wire(v, 'out', out, 'l');
  wire(st, 'trig', out, 'r');
});
tests['steps-roll-drone'].modules.find((m) => m.type === 'steps')!.notes = [n(3, 1, 67, 127), ...[48, 52, 55].map((k) => ({ ...n(5, STEPS_MAX, k), wrap: true })),
  { ...n(6, 4, 60), wrap: true }];
events['steps-roll-drone'] = [[128 * 5, 'run', 0], [128 * 260, 'stop', 0], [128 * 300, 'run', 0]];
ends['steps-roll-drone'] = 128 * 600;

// trig conditions (#674, format 60): two tracks' keys into two-voice allocators. Track 1 has FILL / NOT FILL, A:B and NOT
// A:B, 1ST / NOT 1ST, a NEI on the first track (no track before it: never), a chance (50 %) and a PRE / NOT PRE pair on
// its step; its pattern 2 (long words in the patterns section) another 1ST, 3:4 and NOT 3:4 (its passes count again from
// the pattern change) and FILL. Track 2 reads track 1 (NEI, NOT NEI), has 4:4 and NOT 1:2, a chance and a PRE. FILL held
// and let go while it runs, the pattern changed and back, stop and run again (the passes and PRE start again)
{
  const C = { FILL: COND_FILL, PRE: COND_PRE, NEI: COND_NEI, FIRST: COND_FIRST, NOT: COND_NOT };
  const ab = condAB;
  const c = (x: StepNote, cond: number): StepNote => ({ ...x, cond });
  tests['steps-conds'] = make('steps-conds', (add, wire) => {
    add('fm1', 0, 0, { tempo: 200 });
    const out = add('output', 1600, 0, { level: 0.6 });
    for (const [i, port] of [[0, 'l'], [1, 'r']] as const) {
      const st = add('steps', 200, 300 * i, i ? { len: 6, rate: 5, gate: 0.5 } : { len: 8, rate: 5, gate: 0.6 });
      const al = add('alloc', 400, 300 * i, { voices: 2, legato: 0 });
      const o = add('osc', 600, 300 * i, { wave: 2, level: 0.4 });
      const e = add('adsr', 600, 300 * i + 150, { a: 0.003, d: 0.05, s: 0.4, r: 0.03 });
      const v = add('vca', 800, 300 * i);
      wire(st, 'keys', al, 'keys');
      wire(al, 'pitch', o, 'pitch');
      wire(al, 'gate', e, 'gate');
      wire(o, 'out', v, 'in');
      wire(e, 'env', v, 'cv');
      wire(v, 'out', out, port);
    }
  });
  const [a, b] = tests['steps-conds'].modules.filter((m) => m.type === 'steps');
  a.notes = [n(0, 1, 48), c(n(0, 1, 64), C.NEI), c(n(1, 1, 50), C.FILL), c(n(2, 1, 52), C.FILL | C.NOT), c(n(3, 1, 53), ab(1, 2)),
    c(n(4, 2, 55, 90), ab(2, 3) | C.NOT), c(n(5, 1, 57), C.FIRST), c(n(6, 1, 59, 127), C.FIRST | C.NOT), n(7, 1, 60, 100, 50),
    c(n(7, 1, 72), C.PRE), c(n(7, 1, 74), C.PRE | C.NOT)];
  a.patterns = [{ len: 4, notes: [c(n(0, 1, 48), C.FIRST), c(n(1, 1, 50), ab(3, 4)), c(n(2, 1, 52), ab(3, 4) | C.NOT), c(n(3, 1, 55), C.FILL)] }];
  b.notes = [c(n(0, 1, 36), C.NEI), c(n(2, 1, 38), C.NEI | C.NOT), c(n(3, 1, 40), ab(4, 4)), c(n(4, 1, 41), ab(1, 2) | C.NOT), n(5, 1, 43, 100, 30),
    c(n(5, 1, 47), C.PRE)];
  events['steps-conds'] = [[128 * 5, 'run', 0], [128 * 150, 'fill', 1], [128 * 260, 'fill', 0], [128 * 400, 'pat', 1], [128 * 600, 'pat', 0],
    [128 * 700, 'stop', 0], [128 * 720, 'run', 0]];
  ends['steps-conds'] = 128 * 1000;
  if (encodePatch(tests['steps-conds'], true)[1] !== 60) throw new Error('steps-conds: not format 60');
}

// Ratchets and micro timing (#675, #677, format 63): a swung melody track with ratchets (one with a trig condition, one on
// a chord, one on a note three steps long, one tied across the loop point), notes late and early (the pass's first step
// early from the pass before; an early note with a chance) and a pattern 2 the track changes to (no early note across that
// pass's end); a drum track on a clock in clk, ping-pong, its early notes queued ahead of the clock's edges; a chord
// track whose late notes take more hit slots than there are (STEPS_HITS: the rest are not played); stop and run again
{
  const t = (x: StepNote, ratchet: number, micro = 0): StepNote => ({ ...x, ...(ratchet > 1 ? { ratchet } : {}), ...(micro ? { micro } : {}) });
  tests['steps-ratchets'] = make('steps-ratchets', (add, wire) => {
    add('fm1', 0, 0, { tempo: 160 });
    const out = add('output', 1600, 0, { level: 0.5 });
    for (const [i, port] of [[0, 'l'], [1, 'r'], [2, 'l']] as const) {
      const st = add('steps', 200, 300 * i, [{ len: 8, rate: 4, gate: 0.5, swing: 62 }, { len: 6, gate: 0.4, dir: 2 }, { len: 4, rate: 3, gate: 0.3 }][i]);
      const al = add('alloc', 400, 300 * i, { voices: 4, legato: 0 });
      const o = add('osc', 600, 300 * i, { wave: 2, level: 0.3 });
      const e = add('adsr', 600, 300 * i + 150, { a: 0.002, d: 0.04, s: 0.4, r: 0.02 });
      const v = add('vca', 800, 300 * i);
      wire(st, 'keys', al, 'keys');
      wire(al, 'pitch', o, 'pitch');
      wire(al, 'gate', e, 'gate');
      wire(o, 'out', v, 'in');
      wire(e, 'env', v, 'cv');
      wire(v, 'out', out, port);
    }
    add('lfo', 1000, 600, { wave: 3, rate: 5, depth: 1 });
  });
  const p = tests['steps-ratchets'];
  const [a, b, c] = p.modules.filter((m) => m.type === 'steps');
  const lfo = p.modules.find((m) => m.type === 'lfo')!;
  p.cables.push({ from: { module: lfo.id, port: 'out' }, to: { module: b.id, port: 'clk' } });
  a.notes = [t(n(0, 1, 48), 2, -6), t(n(1, 1, 50), 5, 6), t(n(2, 1, 52), 1, -8), t(n(3, 1, 55), 3, -4), t(n(3, 1, 59, 90), 3, -4),
    { ...t(n(4, 1, 57), 4), cond: condAB(1, 2) }, t(n(5, 3, 60, 127), 2), t(n(6, 1, 62, 100, 50), 1, -12), { ...t(n(7, 3, 64), 3, 20), wrap: true }];
  a.patterns = [{ len: 4, notes: [t(n(0, 1, 47), 1, -10), t(n(1, 1, 49), 2, 3), t(n(3, 2, 53), 1, 23)] }];
  b.notes = [t(n(0, 1, 36), 4), t(n(1, 1, 38), 1, -9), n(2, 1, 42), t(n(3, 1, 42), 2, -20), t(n(4, 1, 39), 3, 11), t(n(5, 1, 36), 1, -1)];
  c.notes = Array.from({ length: 12 }, (_, k) => t(n(0, 1, 60 + k, 80), 2, 2)).concat([t(n(2, 1, 72), 1, -3)]);
  events['steps-ratchets'] = [[128 * 5, 'run', 0], [128 * 380, 'pat', 1], [128 * 560, 'pat', 0], [128 * 760, 'stop', 0], [128 * 800, 'run', 0]];
  ends['steps-ratchets'] = 128 * 1000;
  if (encodePatch(tests['steps-ratchets'], true)[1] !== 63) throw new Error('steps-ratchets: not format 63');
  // the same tracks' trig outputs straight out (the internally clocked melody track left, the chord track right): every
  // hit's start and end on the same sample in both engines, or the error is a whole step of the gate
  const g = structuredClone(p);
  g.name = 'steps-ratchets-trig';
  const outG = g.modules.find((m) => m.type === 'output')!;
  g.cables = g.cables.filter((x) => x.to.module !== outG.id);
  g.cables.push({ from: { module: a.id, port: 'trig' }, to: { module: outG.id, port: 'l' } }, { from: { module: c.id, port: 'trig' }, to: { module: outG.id, port: 'r' } });
  tests['steps-ratchets-trig'] = g;
  events['steps-ratchets-trig'] = events['steps-ratchets'];
  ends['steps-ratchets-trig'] = ends['steps-ratchets'];
}

// Flams (format 73): a swung melody track with flams (one late, one early, one on a chord, one with a trig condition, one
// tied across the loop point) at FLAM's shortest, and a pattern 2 with a drone that ignores its flam; a drum track at
// FLAM's longest on a fast clock in clk, whose steps are shorter than FLAM (the second hit at most a step on), ping-pong
// with an early flam; stop and run. The clock is a third track's trig at 1/64 (1,102 samples a step), not an LFO's square:
// the square's band-limited edge comes a hair apart in the two engines (float and u32 phase), and where it lands next to
// clk's threshold the step falls a sample apart, plain notes too
{
  const f = (x: StepNote, micro = 0): StepNote => ({ ...x, flam: true, ...(micro ? { micro } : {}) });
  tests['steps-flams'] = make('steps-flams', (add, wire) => {
    add('fm1', 0, 0, { tempo: 150 });
    const out = add('output', 1600, 0, { level: 0.5 });
    for (const [i, port] of [[0, 'l'], [1, 'r']] as const) {
      const st = add('steps', 200, 300 * i, [{ len: 8, rate: 4, gate: 0.5, swing: 66, flam: 0 }, { len: 6, gate: 0.6, dir: 2, flam: 7 }][i]);
      const al = add('alloc', 400, 300 * i, { voices: 4, legato: 0 });
      const o = add('osc', 600, 300 * i, { wave: 2, level: 0.3 });
      const e = add('adsr', 600, 300 * i + 150, { a: 0.001, d: 0.03, s: 0.3, r: 0.01 });
      const v = add('vca', 800, 300 * i);
      wire(st, 'keys', al, 'keys');
      wire(al, 'pitch', o, 'pitch');
      wire(al, 'gate', e, 'gate');
      wire(o, 'out', v, 'in');
      wire(e, 'env', v, 'cv');
      wire(v, 'out', out, port);
    }
    add('steps', 1000, 600, { len: 1, rate: 8, gate: 0.5 });
  });
  const p = tests['steps-flams'];
  const [a, b, clock] = p.modules.filter((m) => m.type === 'steps');
  clock.notes = [n(0, 1, 60)];
  p.cables.push({ from: { module: clock.id, port: 'trig' }, to: { module: b.id, port: 'clk' } });
  a.notes = [f(n(0, 1, 48)), f(n(1, 1, 50), 6), f(n(2, 1, 52), -8), f(n(3, 1, 55)), f(n(3, 1, 59, 90)), { ...f(n(4, 1, 57)), cond: condAB(1, 2) },
    f(n(5, 2, 60, 127)), { ...f(n(7, 3, 64), 5), wrap: true }];
  a.patterns = [{ len: 4, notes: [{ ...f(n(0, 64, 40)), wrap: true }, f(n(1, 1, 45), -4), n(2, 1, 52)] }];
  b.notes = [f(n(0, 1, 36)), n(1, 1, 38), f(n(2, 1, 42), -9), f(n(3, 1, 42)), f(n(4, 1, 39), 11)];
  events['steps-flams'] = [[128 * 5, 'run', 0], [128 * 380, 'pat', 1], [128 * 560, 'pat', 0], [128 * 760, 'stop', 0], [128 * 800, 'run', 0]];
  ends['steps-flams'] = 128 * 1000;
  if (encodePatch(tests['steps-flams'], true)[1] !== 73) throw new Error('steps-flams: not format 73');
  // the same tracks' trig outputs straight out: every hit's start and end on the same sample in both engines
  const g = structuredClone(p);
  g.name = 'steps-flams-trig';
  const outG = g.modules.find((m) => m.type === 'output')!;
  g.cables = g.cables.filter((x) => x.to.module !== outG.id);
  g.cables.push({ from: { module: a.id, port: 'trig' }, to: { module: outG.id, port: 'l' } }, { from: { module: b.id, port: 'trig' }, to: { module: outG.id, port: 'r' } });
  tests['steps-flams-trig'] = g;
  events['steps-flams-trig'] = events['steps-flams'];
  ends['steps-flams-trig'] = ends['steps-flams'];
}

// P-locks (#524, format 49): a melody track into an oscillator and a filter, its steps locking the filter's cutoff and
// resonance and the oscillator's wave (a choice) on some steps, every other step back at the normal values; pattern 2 with
// locks of its own, pattern 3 the track has not got (it plays pattern 1's notes and locks), stop (the locks let go) and
// run; a second track on a clock in clk locks the second voice's level and cutoff past its range (clamped)
tests['steps-locks'] = make('steps-locks', (add, wire) => {
  add('fm1', 0, 0, { tempo: 200 });
  const out = add('output', 2000, 0, { level: 0.6 });
  const voice = (x: number, wave: number, p: Record<string, number>, port: string): void => {
    const st = add('steps', x, 0, p);
    const o = add('osc', x + 100, 0, { wave });
    const f = add('filter', x + 150, 0, { cutoff: 800, res: 0.3 });
    const env = add('adsr', x + 100, 200, { a: 0.002, d: 0.06, s: 0.5, r: 0.03 });
    const v1 = add('vca', x + 200, 0);
    wire(st, 'pitch', o, 'pitch'); wire(st, 'trig', env, 'gate');
    wire(o, 'out', f, 'in'); wire(f, 'lp24', v1, 'in'); wire(env, 'env', v1, 'cv');
    wire(v1, 'out', out, port);
  };
  voice(200, 1, { len: 8, rate: 6, gate: 0.6 }, 'l');
  voice(700, 2, { len: 6, gate: 0.5 }, 'r');
  add('lfo', 600, 400, { wave: 3, rate: 6, depth: 1 });
});
{
  const p = tests['steps-locks'];
  const [a, b] = p.modules.filter((m) => m.type === 'steps');
  const [oa, ob] = p.modules.filter((m) => m.type === 'osc');
  const [fa, fb] = p.modules.filter((m) => m.type === 'filter');
  const lfo = p.modules.find((m) => m.type === 'lfo')!;
  p.cables.push({ from: { module: lfo.id, port: 'out' }, to: { module: b.id, port: 'clk' } });
  a.notes = [n(0, 1, 48), n(1, 1, 55, 127), n(2, 2, 60), n(4, 1, 63, 90), n(5, 1, 67), n(6, 1, 70, 40), n(7, 1, 72)];
  a.locks = [
    { at: 0, module: fa.id, param: 'cutoff', value: 3000 }, { at: 0, module: fa.id, param: 'res', value: 0.8 },
    { at: 2, module: fa.id, param: 'cutoff', value: 250 }, { at: 3, module: oa.id, param: 'wave', value: 2 },
    { at: 5, module: fa.id, param: 'cutoff', value: 6000 }, { at: 7, module: fa.id, param: 'res', value: 0.05 },
  ];
  a.patterns = [{ notes: [n(0, 2, 62, 127), n(2, 1, 65), n(3, 1, 67), n(4, 3, 70, 77)], len: 5,
    locks: [{ at: 1, module: fa.id, param: 'cutoff', value: 1800 }, { at: 3, module: oa.id, param: 'wave', value: 0 }] }];
  b.notes = [n(0, 1, 36), n(2, 1, 43, 70), n(3, 1, 39), n(5, 1, 36, 127)];
  b.locks = [{ at: 2, module: fb.id, param: 'cutoff', value: 99999 }, { at: 3, module: ob.id, param: 'level', value: 0.2 }, { at: 5, module: fb.id, param: 'res', value: 0.9 }];
  events['steps-locks'] = [[128 * 5, 'run', 0], [128 * 120, 'pat', 1], [128 * 300, 'pat', 2], [128 * 450, 'stop', 0], [128 * 480, 'pat', 0], [128 * 500, 'run', 0]];
  ends['steps-locks'] = 128 * 700;
}

// P-locks on a poly device (#524, #519 Q5): a track of chords into three voices (an oscillator, two filters in series, an
// envelope, a VCA); the device's cutoff row sets both filters (a row's further parameter, PageRow.also), so a lock on it
// moves both, in every voice; a lock on the envelope's decay (no page row: it still plays)
tests['steps-locks-poly'] = make('steps-locks-poly', (add, wire) => {
  add('fm1', 0, 0, { tempo: 150 });
  const st = add('steps', 200, 0, { len: 8, rate: 4, gate: 0.7 });
  const al = add('alloc', 400, 0, { voices: 3 });
  const o = add('osc', 600, 0, { wave: 1, level: 0.5 });
  const f1 = add('filter', 650, 0, { cutoff: 900, res: 0.4 });
  const f2 = add('filter', 700, 0, { cutoff: 900, res: 0.1 });
  const e = add('adsr', 600, 200, { a: 0.003, d: 0.1, s: 0.5, r: 0.04 });
  const v = add('vca', 800, 0);
  const out = add('output', 1000, 0, { level: 0.6 });
  wire(st, 'keys', al, 'keys');
  wire(al, 'pitch', o, 'pitch');
  wire(al, 'gate', e, 'gate');
  wire(o, 'out', f1, 'in'); wire(f1, 'lp24', f2, 'in'); wire(f2, 'lp12', v, 'in');
  wire(e, 'env', v, 'cv');
  wire(v, 'out', out, 'l');
});
{
  const p = tests['steps-locks-poly'];
  const ids = p.modules.filter((m) => ['alloc', 'osc', 'filter', 'adsr', 'vca'].includes(m.type)).map((m) => m.id);
  const [f1, f2] = p.modules.filter((m) => m.type === 'filter');
  const e = p.modules.find((m) => m.type === 'adsr')!;
  const asm = makeAssembly(p, ids, 'locked voices');
  asm.poly = {};
  asm.params = [{ module: f1.id, param: 'cutoff', label: 'cutoff', also: [{ module: f2.id, param: 'cutoff' }] }, { module: f1.id, param: 'res', label: 'res' }];
  const st = p.modules.find((m) => m.type === 'steps')!;
  st.notes = [n(0, 2, 48), n(0, 2, 55), n(0, 2, 60), n(2, 1, 67), n(3, 1, 50), n(3, 1, 57), n(4, 2, 62), n(6, 1, 65), n(6, 1, 69), n(7, 1, 72)];
  st.locks = [
    { at: 0, module: f1.id, param: 'cutoff', value: 4000 }, { at: 2, module: f1.id, param: 'cutoff', value: 300 },
    { at: 3, module: f1.id, param: 'res', value: 0.9 }, { at: 4, module: e.id, param: 'd', value: 0.4 },
    { at: 6, module: f1.id, param: 'cutoff', value: 9000 },
  ];
}
events['steps-locks-poly'] = [[128 * 5, 'run', 0], [128 * 500, 'stop', 0]];
ends['steps-locks-poly'] = 128 * 560;

// songs (format 48): a song's entries, a pass each (patterns with their shift, back to the first after the last), stop and
// PLAY start it again; another song chosen while running, then none (the selected pattern again, unshifted); a track that
// plays a Drum map is never shifted (its notes stay on their rows) and a pattern it has not got plays its first
tests['steps-song'] = make('steps-song', (add, wire) => {
  add('fm1', 0, 0, { tempo: 240 });
  const out = add('output', 2000, 0, { level: 0.6 });
  const st = add('steps', 200, 0, { len: 4, rate: 6, gate: 0.5 });
  const o = add('osc', 300, 0, { wave: 1 });
  const env = add('adsr', 300, 200, { a: 0.002, d: 0.05, s: 0.5, r: 0.03 });
  const v = add('vca', 400, 0);
  wire(st, 'pitch', o, 'pitch'); wire(st, 'trig', env, 'gate'); wire(o, 'out', v, 'in'); wire(env, 'env', v, 'cv');
  wire(v, 'out', out, 'l');
  const dt = add('steps', 200, 600, { len: 4, rate: 6, gate: 0.5 });
  const dm = add('drummap', 400, 600);
  const mx = add('mixer', 600, 600, { l1: 0.4, l2: 0.3, l3: 0.3 });
  wire(dt, 'keys', dm, 'keys'); wire(dm, 'g1', mx, 'in1'); wire(dm, 'g2', mx, 'in2'); wire(dm, 'v2', mx, 'in3');
  wire(mx, 'out', out, 'r');
});
{
  const p = tests['steps-song'];
  const [a, d] = p.modules.filter((m) => m.type === 'steps');
  a.notes = [n(0, 1, 60), n(1, 1, 64), n(2, 1, 67, 127), n(3, 1, 72)];
  a.patterns = [{ notes: [n(0, 2, 48, 127), n(2, 2, 55)] }, { notes: [n(0, 1, 72), n(1, 1, 71), n(2, 1, 69, 127)], len: 3 }];
  d.notes = [n(0, 1, 36), n(2, 1, 38)];
  d.patterns = [{ notes: [n(0, 1, 36), n(1, 1, 36), n(3, 1, 38, 127)] }];
  p.modules.find((m) => m.type === 'fm1')!.seq = { song: 1, songs: [[{ pat: 0, shift: 0 }, { pat: 1, shift: 5 }, { pat: 2, shift: -7 }, { pat: 1, shift: 12 }], [{ pat: 2, shift: 3 }, { pat: 0, shift: -12 }]] };
  events['steps-song'] = [[128 * 5, 'run', 0], [128 * 300, 'stop', 0], [128 * 330, 'run', 0], [128 * 500, 'song', 2], [128 * 700, 'song', 0],
    [128 * 760, 'pat', 1], [128 * 900, 'stop', 0]];
  ends['steps-song'] = 128 * 960;
}

// play once (#632): a bar counted in with a click on each beat (beat 1 higher), then each track plays its pattern once,
// the shorter ones looping on until the longest ends and the transport stops by itself (D-820); again, and PLAY in the
// count-in (it ends play once and the transport runs on), then a stop. A song: its entries once each. Loop: the shorter
// tracks' loops start again on the very tick the longest ends (8 and 4 steps of 1/16 against 16), and play nothing there
tests['play-once'] = structuredClone(tests['steps-kit']);
events['play-once'] = [[128 * 5, 'once', 0], [128 * 1300, 'once', 0], [128 * 1600, 'run', 0], [128 * 1800, 'stop', 0]];
ends['play-once'] = 128 * 1850;
tests['play-once-song'] = structuredClone(tests['steps-song']);
events['play-once-song'] = [[128 * 5, 'once', 0], [128 * 700, 'pat', 1], [128 * 720, 'song', 0], [128 * 740, 'once', 0]];
ends['play-once-song'] = 128 * 1300;
tests['play-once-loop'] = structuredClone(tests['steps-kit']);
{
  const st = tests['play-once-loop'].modules.filter((m) => m.type === 'steps');
  Object.assign(st[1].params, { len: 8, swing: 50 });
  Object.assign(st[2].params, { len: 4, rate: 4 });
  st[2].notes = pattern([0, 1, 2, 3], [0]);
}
events['play-once-loop'] = [[128 * 5, 'once', 0]];
ends['play-once-loop'] = 128 * 1400;
// REC's count-in click (D-803, the FM-1's REC with COUNT-IN on): from a stop, two bars of clicks from the transport's start
// (each bar's beat 1 higher); running, one bar from the next bar line; asked for and then REC off (0 bars) before the bar
// line: none; asked for and then stopped: none at the next start
tests['rec-count-in'] = structuredClone(tests['steps-kit']);
events['rec-count-in'] = [[128 * 5, 'run', 0], [128 * 5, 'cin', 2], [128 * 1300, 'cin', 1], [128 * 2500, 'cin', 1], [128 * 2600, 'cin', 0],
  [128 * 2700, 'cin', 2], [128 * 2720, 'stop', 0], [128 * 2760, 'run', 0]];
ends['rec-count-in'] = 128 * 3000;
// the time signature (#1011): play once counts in a bar of 6/8 (two dotted-quarter clicks), REC two bars of 7/8 (seven
// eighth clicks a bar) and, running, one from the next bar line of 7/8; a bar of 5/4 for play once after
tests['play-once-68'] = structuredClone(tests['steps-kit']);
events['play-once-68'] = [[0, 'meter', 4], [128 * 5, 'once', 0], [128 * 900, 'stop', 0], [128 * 920, 'meter', 3], [128 * 930, 'once', 0]];
ends['play-once-68'] = 128 * 1500;
tests['rec-count-in-78'] = structuredClone(tests['steps-kit']);
events['rec-count-in-78'] = [[0, 'meter', 5], [128 * 5, 'run', 0], [128 * 5, 'cin', 2], [128 * 1300, 'cin', 1]];
ends['rec-count-in-78'] = 128 * 2000;

// arming as a set (#191): two Voicing modules on Main's keys (A's gate left, B's right) and a Drum map on them (its first
// row's gate added right); armed: only the armed ones hear Main, several at once; none: the cables again
tests['arm-set'] = make('arm-set', (add, wire) => {
  const main = add('fm1', 0, 0);
  const a = add('alloc', 200, 0, { voices: 2 });
  const b = add('alloc', 200, 300, { voices: 2 });
  const dm = add('drummap', 200, 600);
  const mr = add('mixer', 400, 300, { l1: 0.5, l2: 0.5 });
  const out = add('output', 600, 0, { level: 0.6 });
  wire(main, 'keys', a, 'keys');
  wire(main, 'keys', b, 'keys');
  wire(main, 'keys', dm, 'keys');
  wire(a, 'gate', out, 'l');
  wire(b, 'gate', mr, 'in1');
  wire(dm, 'g1', mr, 'in2');
  wire(mr, 'out', out, 'r');
});
{
  const idx = (t: string, k = 0): number => tests['arm-set'].modules.map((m, i) => (m.type === t ? i : -1)).filter((i) => i >= 0)[k];
  const bit = (...i: number[]): number => i.reduce((m, k) => m + 2 ** k, 0);
  events['arm-set'] = [[128 * 4, 'on', 60], [128 * 20, 'off', 60], [128 * 30, 'arms', bit(idx('alloc', 1))], [128 * 40, 'on', 62], [128 * 60, 'off', 62],
    [128 * 70, 'arms', bit(idx('alloc', 0), idx('drummap'))], [128 * 80, 'on', 36], [128 * 100, 'off', 36], [128 * 110, 'arms', bit(idx('alloc', 0), idx('alloc', 1))],
    [128 * 120, 'on', 64], [128 * 140, 'arms', 0], [128 * 150, 'off', 64], [128 * 160, 'on', 36], [128 * 180, 'off', 36]];
  ends['arm-set'] = 128 * 200;
}

// a Voicing on its own MIDI channel while a track is armed (D-1367; the SEQ page arms the track it shows, D-545): A, on
// Main's keys, channel 5 and C1 only (a sidechain's Voicing, its gate left), keeps taking channel 5's C1 while the track
// (into B, its gate right) is armed; the device's channel goes through the armed track to B, and A's channel stays A's
tests['arm-own-channel'] = make('arm-own-channel', (add, wire) => {
  const main = add('fm1', 0, 0);
  const st = add('steps', 0, 300);
  const a = add('alloc', 200, 0, { voices: 1, channel: 5, low: 36, high: 36 });
  const b = add('alloc', 200, 300, { voices: 2 });
  const out = add('output', 600, 0, { level: 0.6 });
  wire(main, 'keys', a, 'keys');
  wire(st, 'keys', b, 'keys');
  wire(a, 'gate', out, 'l');
  wire(b, 'gate', out, 'r');
});
{
  const st = tests['arm-own-channel'].modules.findIndex((m) => m.type === 'steps');
  events['arm-own-channel'] = [[128 * 4, 'on', 36, 5], [128 * 10, 'off', 36, 5], [128 * 20, 'arm', st], [128 * 30, 'on', 36, 5], [128 * 40, 'off', 36, 5],
    [128 * 50, 'on', 60, 1], [128 * 60, 'off', 60, 1], [128 * 70, 'on', 36, 1], [128 * 80, 'off', 36, 1], [128 * 90, 'on', 36, 5], [128 * 95, 'arm', -1],
    [128 * 100, 'off', 36, 5], [128 * 110, 'on', 36, 5], [128 * 120, 'off', 36, 5]];
  ends['arm-own-channel'] = 128 * 140;
}

// a chord held while a track is armed (#1518, D-1554; the SEQ page arms the track it shows, D-545): A on Main's keys (its
// gate left), the track into B (its gate right). 60 and 64 held, the track armed: A keeps both until they are let go, 67
// pressed meanwhile goes to A too; once the last is let go the arm takes, and 62 goes through the track to B. Then the
// track held through disarming: 62 keeps sounding on B until let go, and 65 after it plays A
tests['arm-held'] = make('arm-held', (add, wire) => {
  const main = add('fm1', 0, 0);
  const st = add('steps', 0, 300);
  const a = add('alloc', 200, 0, { voices: 4 });
  const b = add('alloc', 200, 300, { voices: 2 });
  const out = add('output', 600, 0, { level: 0.6 });
  wire(main, 'keys', a, 'keys');
  wire(st, 'keys', b, 'keys');
  wire(a, 'gate', out, 'l');
  wire(b, 'gate', out, 'r');
});
{
  const st = tests['arm-held'].modules.findIndex((m) => m.type === 'steps');
  events['arm-held'] = [[128 * 4, 'on', 60], [128 * 6, 'on', 64], [128 * 20, 'arm', st], [128 * 30, 'on', 67], [128 * 40, 'off', 60],
    [128 * 50, 'off', 64], [128 * 60, 'off', 67], [128 * 70, 'on', 62], [128 * 80, 'arm', -1], [128 * 90, 'off', 62], [128 * 100, 'on', 65],
    [128 * 110, 'off', 65]];
  ends['arm-held'] = 128 * 130;
}

// more than 64 modules (#721, the FM-1's cap 128): arm-set's devices with a chain of 64 mixers (the Drum map's row into the
// first, the last into the mix) before the Voicings, so they sit past index 63 and the Drum map before them; armed as sets
// that span the module set's words ('armx': two indices)
tests['arm-many'] = make('arm-many', (add, wire) => {
  const main = add('fm1', 0, 0);
  const dm = add('drummap', 200, 600);
  const chain: number[] = [];
  for (let k = 0; k < 64; k++) chain.push(add('mixer', 800 + 40 * (k % 8), 40 * Math.floor(k / 8), { l1: 1 }));
  for (let k = 1; k < 64; k++) wire(chain[k - 1], 'out', chain[k], 'in1');
  const a = add('alloc', 200, 0, { voices: 2 });
  const b = add('alloc', 200, 300, { voices: 2 });
  const mr = add('mixer', 400, 300, { l1: 0.5, l2: 0.5 });
  const out = add('output', 600, 0, { level: 0.6 });
  wire(main, 'keys', a, 'keys');
  wire(main, 'keys', b, 'keys');
  wire(main, 'keys', dm, 'keys');
  wire(a, 'gate', out, 'l');
  wire(b, 'gate', mr, 'in1');
  wire(dm, 'g1', chain[0], 'in1');
  wire(chain[63], 'out', mr, 'in2');
  wire(mr, 'out', out, 'r');
});
{
  const idx = (t: string, k = 0): number => tests['arm-many'].modules.map((m, i) => (m.type === t ? i : -1)).filter((i) => i >= 0)[k];
  const [a, b, dm] = [idx('alloc', 0), idx('alloc', 1), idx('drummap')];
  if (a < 64 || b < 64 || dm >= 32 || tests['arm-many'].modules.length <= 64) throw new Error('arm-many: the Voicings past 63, the Drum map in the first word');
  events['arm-many'] = [[128 * 4, 'on', 60], [128 * 20, 'off', 60], [128 * 30, 'armx', b, -1], [128 * 40, 'on', 62], [128 * 60, 'off', 62],
    [128 * 70, 'armx', a, dm], [128 * 80, 'on', 36], [128 * 100, 'off', 36], [128 * 110, 'armx', a, b],
    [128 * 120, 'on', 64], [128 * 140, 'armx', -1, -1], [128 * 150, 'off', 64], [128 * 160, 'on', 36], [128 * 180, 'off', 36]];
  ends['arm-many'] = 128 * 200;
}

// more than 128 modules (#1286, the FM-1's cap 254, format 67): arm-many with a chain of 230 mixers, one assembly (a
// device of 230 members: the member count's escape, MEMBER_WIDE), so the Voicings sit past index 223 (the eighth word of
// the module set); arm-wide-list has the assembly's members in reverse (the escape's list form), arm-wide one run
for (const [name, reverse] of [['arm-wide', false], ['arm-wide-list', true]] as const) {
  tests[name] = make(name, (add, wire) => {
    const main = add('fm1', 0, 0);
    const dm = add('drummap', 200, 600);
    const chain: number[] = [];
    for (let k = 0; k < 230; k++) chain.push(add('mixer', 800 + 40 * (k % 16), 40 * Math.floor(k / 16), { l1: 1 }));
    for (let k = 1; k < 230; k++) wire(chain[k - 1], 'out', chain[k], 'in1');
    const a = add('alloc', 200, 0, { voices: 2 });
    const b = add('alloc', 200, 300, { voices: 2 });
    const mr = add('mixer', 400, 300, { l1: 0.5, l2: 0.5 });
    const out = add('output', 600, 0, { level: 0.6 });
    wire(main, 'keys', a, 'keys');
    wire(main, 'keys', b, 'keys');
    wire(main, 'keys', dm, 'keys');
    wire(a, 'gate', out, 'l');
    wire(b, 'gate', mr, 'in1');
    wire(dm, 'g1', chain[0], 'in1');
    wire(chain[229], 'out', mr, 'in2');
    wire(mr, 'out', out, 'r');
  });
  const p = tests[name];
  const ids = p.modules.filter((m) => m.type === 'mixer' && m.x >= 800).map((m) => m.id);
  makeAssembly(p, reverse ? [...ids].reverse() : ids, 'chain').params.push({ module: ids[0], param: 'l1', label: 'level' });   // (a row: a device on the FM-1)
  const idx = (t: string, k = 0): number => p.modules.map((m, i) => (m.type === t ? i : -1)).filter((i) => i >= 0)[k];
  const [a, b, dm] = [idx('alloc', 0), idx('alloc', 1), idx('drummap')];
  if (a < 224 || b < 224 || dm >= 32) throw new Error(`${name}: the Voicings past 223, the Drum map in the first word`);
  const bin = encodePatch(p, true);
  const wide = bin.findIndex((x, i) => x === MEMBER_WIDE && bin[i + 1] === 230 && bin[i + 2] === (reverse ? 0 : 1));
  if (bin[1] !== FORMAT_1_27 || bin[2] !== p.modules.length || wide < 0) throw new Error(`${name}: not format 67 with a wide member count`);
  events[name] = [[128 * 4, 'on', 60], [128 * 20, 'off', 60], [128 * 30, 'armx', b, -1], [128 * 40, 'on', 62], [128 * 60, 'off', 62],
    [128 * 70, 'armx', a, dm], [128 * 80, 'on', 36], [128 * 100, 'off', 36], [128 * 110, 'armx', a, b],
    [128 * 120, 'on', 64], [128 * 140, 'armx', -1, -1], [128 * 150, 'off', 64], [128 * 160, 'on', 36], [128 * 180, 'off', 36]];
  ends[name] = 128 * 200;
}

// disabled fixed links (format 17's flag bit 2, never written since the links became permanent; the firmware still reads
// it): the binary carries the LFO -> filter cv cable with the filter's cv input masked off (the VCA's mask 0 keeps its cv),
// so the firmware must play the reference, which is the same patch without that cable
{
  const build = (masked: boolean): Patch =>
    make('disabled-inputs', (add, wire) => {
      const kb = add('fm1', 0, 0);
      const osc = add('osc', 0, 0, { wave: 2, level: 0.8 });
      const lfo = add('lfo', 0, 0, { wave: 0, rate: 3, depth: 1 });
      const flt = add('filter', 0, 0, { cutoff: 600, res: 0.5, cvamt: 2 });
      const vca = add('vca', 0, 0);
      const out = add('output', 0, 0, { level: 0.8 });
      wire(kb, 'pitch', osc, 'pitch');
      wire(osc, 'out', flt, 'in');
      if (masked) wire(lfo, 'out', flt, 'cv');
      wire(flt, 'lp24', vca, 'in');
      wire(kb, 'gate', vca, 'cv');
      wire(vca, 'out', out, 'l');
      wire(vca, 'out', out, 'r');
    });
  tests['disabled-inputs'] = build(false);
  const p = build(true);
  const enc = encodePatch(p, true);
  if (enc[3] !== 0 || enc[6] & 1) throw new Error('disabled-inputs: the mask section goes after the cables (no groups, no morph)');
  let at = 8 + PANEL_BYTES;
  for (const m of p.modules) at += recordSize(m.type, enc[1]);
  at += 4 * p.cables.length;
  const last = p.cables[p.cables.length - 1];
  const idx = (id: number): number => p.modules.findIndex((m) => m.id === id);
  if (enc[at - 4] !== idx(last.from.module) || enc[at - 2] !== idx(last.to.module)) throw new Error('disabled-inputs: the cables do not end where expected');
  const masks = p.modules.map((m) => (m.type === 'filter' ? 1 << DEFS.filter.inputs.findIndex((i) => i.name === 'cv') : 0));
  const bin = new Uint8Array(enc.length + masks.length);
  bin.set(enc.subarray(0, at));
  bin.set(masks, at);
  bin.set(enc.subarray(at), at + masks.length);
  bin[6] |= FLAG_INPUTS;
  bins['disabled-inputs'] = bin;
}

// the 808 Kit: every Drum map row by its key on the running pattern (each drum's velocity sets a VCA's gain through a macro
// range; the tom and rim strike through a VCA on it; the closed hihat cuts the open one through a sample and hold)
events['808 Kit'] = [[0, 'run', 0], ...[53, 55, 57, 59, 60, 62, 64, 65].flatMap((n, i): Ev[] => [[128 * (10 + 20 * i), 'on', n], [128 * (20 + 20 * i), 'off', n]])];
// the 909 Kit: the same keys and the black keys of 1.32's FLAM rows (54 56 63 66 68), which play their drum (rows 3 and
// 5..8 are lean voices whose VCA gain the row's velocity sets through a macro range)
events['909 Kit'] = [[0, 'run', 0], ...[53, 54, 55, 56, 57, 59, 60, 62, 63, 64, 65, 66, 68].flatMap((n, i): Ev[] => [[128 * (10 + 12 * i), 'on', n], [128 * (16 + 12 * i), 'off', n]])];

// The standalone panel runner needs only these encoded patches, not an audio-golden run.
// the Harmonizer (#598): Main's keys -> a Harmonizer -> a Voicing of six voices in a poly assembly (saw, envelope, VCA);
// the right side the voices' gates summed (how many notes sound). harm-side: the buttons as the keys under the split
// (F3..B3: 53 sus2, 54 maj, 55 sus4, 56 min, 57 7, 58 dim, 59 9), held; a root alone, D major, a 7 pressed while a root is
// held (the next root takes it), G7 and F7 sharing a note, the 7 alone (a major chord under it), C min add9, two roots on
// the same chord, the quality pressed last winning. harm-lock: Lock on, the split at C3 (buttons F2..B2), voicing -1: a
// press of maj + 7 latches both, a press of maj alone latches it, again unlatches it (the card's chord: min 7, voicing -1);
// the FM-1's root keys under the split (kon: a root whatever its note), its chord buttons (cbon), a key past the range;
// ARP's Toggle bypasses the Harmonizer (the keys go straight to the Voicing) and brings it back
const harmVoice = (name: string, harm: Record<string, number>): number => {
  let hid = -1;
  tests[name] = make(name, (add, wire) => {
    const kb = add('fm1', 0, 0);
    const h = add('harm', 200, 0, harm);
    hid = h;
    const al = add('alloc', 400, 0, { voices: 6 });
    const o = add('osc', 600, 0, { wave: 2, level: 0.35 });
    const e = add('adsr', 600, 200, { a: 0.003, d: 0.1, s: 0.6, r: 0.04 });
    const v = add('vca', 800, 0);
    const out = add('output', 1000, 0, { level: 0.6 });
    wire(kb, 'keys', h, 'keys');
    wire(h, 'keys', al, 'keys');
    wire(al, 'pitch', o, 'pitch');
    wire(al, 'gate', e, 'gate');
    wire(o, 'out', v, 'in');
    wire(e, 'env', v, 'cv');
    wire(v, 'out', out, 'l');
    const mr = add('mixer', 1000, 200, { l1: 0.1 });
    wire(al, 'gate', mr, 'in1');
    wire(mr, 'out', out, 'r');
  });
  const p = tests[name];
  const ids = p.modules.filter((m) => ['alloc', 'osc', 'adsr', 'vca'].includes(m.type)).map((m) => m.id);
  makeAssembly(p, ids, 'chord voices').poly = {};
  return hid;
};
// Cable-order harmony: live roots, recorded playback below the split, then releases.
for (const chain of [['harm', 'arp'], ['harm', 'steps'], ['steps', 'harm'], ['harm', 'steps', 'arp'], ['steps', 'harm', 'arp']]) {
  const name = `route-${chain.join('-')}`;
  harmVoice(name, { type: 1 });
  const p = tests[name], main = p.modules.find(m => m.type === 'fm1')!, h = p.modules.find(m => m.type === 'harm')!, al = p.modules.find(m => m.type === 'alloc')!;
  p.cables = p.cables.filter(c => c.from.port !== 'keys');
  const path = [main, ...chain.map(type => type === 'harm' ? h : addModule(p, DEFS[type], 0, 0)), al];
  for (let i = 0; i + 1 < path.length; i++) connect(p, DEFS, { module: path[i].id, port: 'keys' }, { module: path[i + 1].id, port: 'keys' });
  const track = p.modules.find(m => m.type === 'steps');
  if (track) track.notes = [{ at: 0, len: 1, note: 55, vel: 100 }, { at: 2, len: 1, note: 60, vel: 100 }];
  events[name] = [[0, 'on', 60], [128 * 50, 'off', 60], [128 * 60, 'on', 65], [128 * 100, 'off', 65]];
  ends[name] = 128 * 200;
}
{
  const name = 'route-root-snapshot';
  tests[name] = structuredClone(tests['route-steps-harm']);
  events[name] = [[0, 'cbon', 3], [0, 'kon', 60], [0, 'cboff', 3], [128 * 50, 'koff', 60]];
  ends[name] = 128 * 100;
}
{
  const name = 'route-branch-snapshot';
  const p = tests[name] = structuredClone(tests['route-steps-harm']);
  const steps = p.modules.find(m => m.type === 'steps')!, out = p.modules.find(m => m.type === 'output')!;
  const h = addModule(p, DEFS.harm, 0, 0); h.params.type = 2;
  const a = addModule(p, DEFS.alloc, 0, 0); a.params.voices = 6;
  const o = addModule(p, DEFS.osc, 0, 0); Object.assign(o.params, { wave:2,level:.35 });
  const e = addModule(p, DEFS.adsr, 0, 0); Object.assign(e.params, { a:.003,d:.1,s:.6,r:.04 });
  const v = addModule(p, DEFS.vca, 0, 0);
  p.cables = p.cables.filter(c => c.to.module !== out.id || c.to.port !== 'r');
  for (const [from, port, to, input] of [[steps.id,'keys',h.id,'keys'], [h.id,'keys',a.id,'keys'], [a.id,'pitch',o.id,'pitch'], [a.id,'gate',e.id,'gate'], [o.id,'out',v.id,'in'], [e.id,'env',v.id,'cv'], [v.id,'out',out.id,'r']] as const)
    connect(p, DEFS, {module:from,port}, {module:to,port:input});
  makeAssembly(p, [a.id,o.id,e.id,v.id], 'minor voices').poly = {};
  events[name] = [[0,'kon',60], [128*50,'koff',60]];
  ends[name] = 128*100;
}
// D-454 through the keys path: a Voicing on channel 1 (left) and one on channel 5 (right) behind Main's keys -> a Steps
// track (chan-steps, the plain key routing) and behind Main's keys -> Harmonizer -> Steps -> Arpeggiator (chan-chain, Hera
// 6's path, the chained routing). A key on channel 5 plays only the right one, a key on channel 1 only the left; the
// track's own notes play both
for (const chain of [['steps'], ['harm', 'steps', 'arp']]) {
  const name = chain.length > 1 ? 'chan-chain' : 'chan-steps';
  harmVoice(name, { type: 1 });
  const p = tests[name], main = p.modules.find(m => m.type === 'fm1')!, h = p.modules.find(m => m.type === 'harm')!;
  const al = p.modules.find(m => m.type === 'alloc')!, out = p.modules.find(m => m.type === 'output')!;
  p.cables = p.cables.filter(c => c.from.port !== 'keys' && (c.to.module !== out.id || c.to.port !== 'r'));
  if (!chain.includes('harm')) p.modules = p.modules.filter(m => m !== h);
  const path = [main, ...chain.map(type => type === 'harm' ? h : addModule(p, DEFS[type], 0, 0)), al];
  for (let i = 0; i + 1 < path.length; i++) connect(p, DEFS, { module: path[i].id, port: 'keys' }, { module: path[i + 1].id, port: 'keys' });
  al.params.channel = 1;
  const a = addModule(p, DEFS.alloc, 0, 0); Object.assign(a.params, { voices: 6, channel: 5 });
  const o = addModule(p, DEFS.osc, 0, 0); Object.assign(o.params, { wave: 1, level: 0.35 });
  const e = addModule(p, DEFS.adsr, 0, 0); Object.assign(e.params, { a: 0.003, d: 0.1, s: 0.6, r: 0.04 });
  const v = addModule(p, DEFS.vca, 0, 0);
  for (const [from, port, to, input] of [[path[path.length - 2].id, 'keys', a.id, 'keys'], [a.id, 'pitch', o.id, 'pitch'], [a.id, 'gate', e.id, 'gate'], [o.id, 'out', v.id, 'in'], [e.id, 'env', v.id, 'cv'], [v.id, 'out', out.id, 'r']] as const)
    connect(p, DEFS, { module: from, port }, { module: to, port: input });
  makeAssembly(p, [a.id, o.id, e.id, v.id], 'channel 5 voices').poly = {};
  p.modules.find(m => m.type === 'steps')!.notes = [{ at: 0, len: 1, note: 55, vel: 100 }, { at: 4, len: 1, note: 67, vel: 100 }];
  events[name] = [[0, 'run', 0], [128 * 30, 'on', 60, 5], [128 * 60, 'off', 60, 5], [128 * 90, 'on', 64, 1], [128 * 120, 'off', 64, 1], [128 * 300, 'stop', 0]];
  ends[name] = 128 * 340;
}
// MPE with the channel carried (D-454, #1404): chan-chain with its left Voicing on the device's channel and the zone on
// (members 2..16). Notes on member channels 2, 3 and 5 reach the left Voicing through the Harmonizer, the Steps track and
// the Arpeggiator as before, channel 2's bend on its note; the right Voicing (channel 5, inside the zone) takes channel 5's
// note too: an explicit channel inside the zone and the zone's Voicings both play it
{
  const name = 'chan-mpe';
  const p = tests[name] = structuredClone(tests['chan-chain']);
  p.modules.find(m => m.type === 'alloc' && m.params.channel === 1)!.params.channel = 0;
  events[name] = [[0, 'mpe', 15], [128 * 4, 'run', 0], [128 * 30, 'on', 60, 2], [128 * 40, 'mbend', 2, 3000], [128 * 60, 'off', 60, 2], [128 * 70, 'on', 64, 3],
    [128 * 100, 'off', 64, 3], [128 * 110, 'on', 67, 5], [128 * 250, 'off', 67, 5], [128 * 300, 'stop', 0], [128 * 310, 'mpe', 0]];
  ends[name] = 128 * 340;
}
{
  const name = 'route-dense-steps';
  const p = tests[name] = structuredClone(tests['route-steps-harm']);
  p.modules.find(m => m.type === 'harm')!.params.type = 0;
  const extra = [addModule(p, DEFS.steps, 0, 0), addModule(p, DEFS.steps, 0, 0)];
  p.modules = [...extra, ...p.modules.filter(m => !extra.includes(m))];
  for (const t of p.modules.filter(m => m.type === 'steps')) t.notes = Array.from({ length: 128 }, (_, note) => ({ at: 0, len: 1, note, vel: 100 }));
  events[name] = [[0, 'run', 0]];
  ends[name] = 128 * 200;
}
harmVoice('harm-side', {});
events['harm-side'] = [[0, 'on', 60], [128 * 20, 'off', 60],
  [128 * 30, 'on', 54], [128 * 35, 'on', 62], [128 * 60, 'on', 57], [128 * 80, 'off', 62], [128 * 85, 'on', 67], [128 * 90, 'on', 65],
  [128 * 120, 'off', 54], [128 * 125, 'off', 67], [128 * 130, 'on', 72], [128 * 150, 'off', 65], [128 * 155, 'off', 72], [128 * 160, 'off', 57],
  [128 * 170, 'on', 56], [128 * 172, 'on', 59], [128 * 175, 'on', 60], [128 * 180, 'on', 67], [128 * 210, 'off', 60], [128 * 215, 'off', 67],
  [128 * 220, 'on', 54], [128 * 225, 'on', 64], [128 * 240, 'off', 54], [128 * 241, 'off', 56], [128 * 242, 'off', 59], [128 * 250, 'off', 64],
  [128 * 255, 'on', 58], [128 * 256, 'on', 55], [128 * 258, 'on', 61], [128 * 280, 'off', 61], [128 * 281, 'off', 58], [128 * 282, 'off', 55]];
ends['harm-side'] = 128 * 300;
{
  const h = harmVoice('harm-lock', { lock: 1, split: 48, voicing: -1, type: 2, ext: 1 });
  tests['harm-lock'].modules[0].panel = { toggle: ['arp'], kinds: { arp: 'bypass' }, targets: { arp: { module: h } } };
}
events['harm-lock'] = [[0, 'on', 42], [128 * 2, 'on', 45], [128 * 4, 'off', 42], [128 * 5, 'off', 45], [128 * 10, 'on', 60], [128 * 40, 'off', 60],
  [128 * 45, 'on', 42], [128 * 46, 'off', 42], [128 * 50, 'on', 64], [128 * 75, 'off', 64], [128 * 80, 'on', 42], [128 * 81, 'off', 42],
  [128 * 85, 'on', 62], [128 * 110, 'off', 62], [128 * 115, 'kon', 43], [128 * 140, 'koff', 43], [128 * 145, 'cbon', 5], [128 * 146, 'cbon', 6],
  [128 * 147, 'cboff', 5], [128 * 148, 'cboff', 6], [128 * 150, 'on', 57], [128 * 175, 'off', 57], [128 * 178, 'on', 125], [128 * 190, 'off', 125],
  [128 * 195, 'on', 55], [128 * 200, 'bon', 6], [128 * 205, 'on', 43], [128 * 225, 'off', 43], [128 * 226, 'boff', 6], [128 * 230, 'on', 60],
  [128 * 255, 'off', 60], [128 * 258, 'off', 55]];
ends['harm-lock'] = 128 * 280;
for (const voicing of [-8, -4, 4, 8]) {
  const name = `harm-add9-inversion-${voicing}`;
  harmVoice(name, { type: 1, ext: 2, voicing });
  events[name] = [[0, 'on', 60], [128 * 30, 'off', 60], [128 * 60, 'on', 67], [128 * 90, 'off', 67]];
  ends[name] = 128 * 120;
}
// the inversion keys (#1311, format 68): `invkeys` on, voicing -1. From MIDI, min (56) + 7 (57) + G5 (79, the 3rd inversion)
// play C4's minor seventh as Bb C Eb G (the owner's example); F5 (77) then G5 held: the last pressed wins (3rd), G5 let go:
// F5's 1st again; nothing held: voicing -1. From the FM-1's keys: maj (cbon 1) and the 2nd inversion (cbon 8) over a root
// (kon), then voicing -1 after cboff 8. harm-inversion-off: the row off, G5 is a root
harmVoice('harm-inversion-keys', { invkeys: 1, voicing: -1 });
events['harm-inversion-keys'] = [[0, 'on', 56], [128 * 1, 'on', 57], [128 * 2, 'on', 79], [128 * 3, 'on', 60], [128 * 25, 'off', 60],
  [128 * 26, 'off', 79], [128 * 30, 'on', 77], [128 * 31, 'on', 79], [128 * 32, 'on', 62], [128 * 55, 'off', 62], [128 * 56, 'off', 79],
  [128 * 57, 'on', 64], [128 * 80, 'off', 64], [128 * 81, 'off', 77], [128 * 85, 'on', 65], [128 * 105, 'off', 65], [128 * 106, 'off', 57],
  [128 * 107, 'off', 56], [128 * 110, 'cbon', 1], [128 * 111, 'cbon', 8], [128 * 112, 'kon', 60], [128 * 135, 'koff', 60],
  [128 * 136, 'cboff', 8], [128 * 137, 'kon', 60], [128 * 160, 'koff', 60], [128 * 161, 'cboff', 1]];
ends['harm-inversion-keys'] = 128 * 190;
harmVoice('harm-inversion-off', { voicing: -1 });
events['harm-inversion-off'] = [[0, 'on', 54], [128 * 1, 'on', 79], [128 * 25, 'off', 79], [128 * 26, 'cbon', 9], [128 * 27, 'kon', 60],
  [128 * 50, 'koff', 60], [128 * 51, 'cboff', 9], [128 * 52, 'off', 54]];
ends['harm-inversion-off'] = 128 * 80;
// the inversion keys' latch (owner's 1.28.0 check S2): Lock on, type none. From MIDI, min (56) + 7 (57) + F5 (77) pressed
// together latch C4's minor seventh in the 1st inversion; F♯5 (78) alone replaces only the inversion (the 2nd, min + 7
// kept: before, the card's chord, C4 alone); F♯5 alone again lets it go (root position); min alone replaces min + 7. From
// the FM-1's keys: G5 (cbon 9) alone latches the 3rd inversion over the latched min; min alone again lets min go: C4 alone
harmVoice('harm-inversion-latch', { invkeys: 1, lock: 1 });
events['harm-inversion-latch'] = [[0, 'on', 56], [128 * 1, 'on', 57], [128 * 2, 'on', 77], [128 * 3, 'off', 77], [128 * 4, 'off', 57],
  [128 * 5, 'off', 56], [128 * 6, 'on', 60], [128 * 25, 'off', 60], [128 * 26, 'on', 78], [128 * 27, 'off', 78], [128 * 28, 'on', 60],
  [128 * 47, 'off', 60], [128 * 48, 'on', 78], [128 * 49, 'off', 78], [128 * 50, 'on', 60], [128 * 69, 'off', 60], [128 * 70, 'on', 56],
  [128 * 71, 'off', 56], [128 * 72, 'cbon', 9], [128 * 73, 'cboff', 9], [128 * 74, 'kon', 60], [128 * 93, 'koff', 60],
  [128 * 94, 'cbon', 3], [128 * 95, 'cboff', 3], [128 * 96, 'kon', 60], [128 * 115, 'koff', 60]];
ends['harm-inversion-latch'] = 128 * 140;
// RETRIG (#1329, format 69): harm-retrig-all (ALL) and harm-retrig-diff (DIFF), type maj, the inversion keys on. C4 at
// velocity 90 (the re-formed notes take it); min (cbon 3) while it is held: C minor at once; a second root E4 (E G B,
// sharing G); min let go: both back to major; 7 from MIDI (57) while held; the 2nd inversion from the FM-1's keys (cbon 8)
// and let go; then the roots let go. harm-retrig-arp-*: route-harm-arp with the Arpeggiator latched, as played: the chord
// buttons swap the notes it holds at once (DIFF swaps only the changed ones, the new last; ALL re-presses the chord)
for (const [mode, retrig] of [['all', 1], ['diff', 2]] as const) {
  const name = `harm-retrig-${mode}`;
  harmVoice(name, { type: 1, invkeys: 1, retrig });
  events[name] = [[0, 'von', 60, 90], [128 * 20, 'cbon', 3], [128 * 40, 'on', 64], [128 * 60, 'cboff', 3], [128 * 80, 'on', 57],
    [128 * 100, 'cbon', 8], [128 * 120, 'cboff', 8], [128 * 130, 'off', 57], [128 * 140, 'off', 64], [128 * 160, 'off', 60]];
  ends[name] = 128 * 200;
  const arp = `harm-retrig-arp-${mode}`;
  const p = tests[arp] = structuredClone(tests['route-harm-arp']);
  p.modules.find(m => m.type === 'harm')!.params.retrig = retrig;
  Object.assign(p.modules.find(m => m.type === 'arp')!.params, { latch: 1, mode: 4 });
  events[arp] = [[0, 'on', 60], [128 * 30, 'cbon', 3], [128 * 60, 'cboff', 3], [128 * 70, 'cbon', 4], [128 * 90, 'cboff', 4], [128 * 100, 'off', 60]];
  ends[arp] = 128 * 200;
}

if (process.argv.includes('--panel-fixtures')) {
  const out = new URL('../../build/panel-fixtures/', import.meta.url);
  mkdirSync(out, { recursive: true });
  // Panel regressions exercise the original graph/card shapes, not whichever audition ROM
  // export-defs last selected. Keep the real ROM's assembly presets and pattern tables.
  // The 808 Kit's own factory pattern provenance gives the section-splice regression a section after the Page-button
  // insertion point. Scrounge goes without its grooves, as it ships: with its POKE latches (D-1056 amended) they no longer
  // fit the 3,840 bytes.
  const panelPatches = [...PANEL_BANK, ...PANEL_EXAMPLES].map(({ name, patch }) => {
    const p = validatePatch(structuredClone(patch), DEFS);
    if (name === 'Scrounge') clearAllPatterns(p);
    return { name, binary: encodePatch(p, false, 0, 1) };
  });
  const panelHeader = ['/* SPDX-License-Identifier: GPL-3.0-only */',
    '/* Generated panel-only source graph fixtures; never replaces firmware/src/presets.h. */',
    '#pragma once', '#undef N_PRESETS', `#define N_PRESETS ${panelPatches.length}`,
    '#define PRESET_LIST PANEL_PRESET_LIST'];
  panelHeader.push(...packedListC('PANEL_PRESET', 'PANEL_PRESET_LIST', panelPatches), '');
  writeFileSync(new URL('panel_bank.h', out), panelHeader.join('\n'));
  for (const name of ['unison-count-0-0', 'steps-direction-1-64', 'steps-patterns', 'matrix-audio', 'harm-side', 'route-harm-steps', 'route-steps-harm', 'route-harm-arp', 'route-steps-harm-arp', 'route-harm-steps-arp', 'route-dense-steps', 'route-root-snapshot', 'route-branch-snapshot', 'dx7-voice'])
    writeFileSync(new URL(`${name}.m1p`, out), encodePatch(tests[name], true));
  {
    // a poly DX7 whose card shows its level: the card is a device, and the FM-1 adds the DX7's voice pages after it (#1338)
    const p = structuredClone(tests['dx7-poly']);
    const dx = p.modules.find((m) => m.type === 'dx7')!;
    p.assemblies!.find((a) => a.modules.includes(dx.id))!.params.push({ module: dx.id, param: 'level', label: 'level' });
    writeFileSync(new URL('dx7-poly.m1p', out), encodePatch(p, true));
  }
  // The FX drawer's fixtures (format 66; the master FX bus ones are frozen in firmware/test/legacy_fx_fixtures.h)
  writeFxPanelFixtures(out);
  {
    // more than 64 modules (#721): arm-many with the Drum map moved last (index 69, a device past 63) and its chain of
    // mixers as one assembly
    const p = structuredClone(tests['arm-many']);
    const dm = p.modules.findIndex((m) => m.type === 'drummap');
    p.modules.push(...p.modules.splice(dm, 1));
    makeAssembly(p, p.modules.filter((m) => m.type === 'mixer' && m.x >= 800).map((m) => m.id), 'chain');
    writeFileSync(new URL('arm-many.m1p', out), encodePatch(p, true));
  }
  {
    // SEL's nudges (D-249, #215): arm-set with no keys cable into the second Voicing or the Drum map. The Drum map keeps a
    // keys input that no cable reaches (NO KEYS REACH THIS DEVICE), next to the Mixer, which has none
    const p = structuredClone(tests['arm-set']);
    const unreached = new Set(p.modules.filter((m) => m.type === 'drummap' || (m.type === 'alloc' && m.y > 0)).map((m) => m.id));
    p.cables = p.cables.filter((c) => !(c.from.port === 'keys' && unreached.has(c.to.module)));
    writeFileSync(new URL('arm-unreached.m1p', out), encodePatch(p, true));
  }
  {
    // an engine no keys cable reaches (#215, D-905): Monolith D (mono: its Voicing leaves the device form) and basic poly (poly:
    // its group stays, so SEL arms it), on the Output's left and right, Main's keys cables gone. The device extras mark both
    const p = newPatch(DEFS);
    const output = p.modules.find((m) => m.type === 'output')!;
    for (const [name, y] of [['Monolith D', 0], ['basic poly', 900]] as const) {
      const a = insertAssembly(p, DEFS, FACTORY.find((d) => d.name === name)!, 300, y);
      wireEngine(p, a);
      if (y) connect(p, DEFS, { module: a.outputs[0].module, port: a.outputs[0].port }, { module: output.id, port: 'r' });
    }
    const main = p.modules.find((m) => m.type === 'fm1')!;
    p.cables = p.cables.filter((c) => !(c.from.module === main.id && c.from.port === 'keys'));
    writeFileSync(new URL('engine-unreached.m1p', out), encodePatch(p, true));
  }
  // the Freq shifter kit in a counted older format (51), its pm row left out: the FM-1's PM edit raises the copy to 70 (#1337)
  writeFileSync(new URL('shift-counted.m1p', out), encodePatch(tests.shift, true, COUNTED));
  {
    // a poly engine a Steps track drives through other cables, no keys cable reaching its Voicing (#633, D-295): basic
    // poly, Main's keys cable gone, a Steps track's pitch into its cutoff. Its group stays; the track byte keeps the track,
    // with the mark's bit
    const p = newPatch(DEFS);
    const a = insertAssembly(p, DEFS, FACTORY.find((d) => d.name === 'basic poly')!, 300, 0);
    wireEngine(p, a);
    const main = p.modules.find((m) => m.type === 'fm1')!;
    p.cables = p.cables.filter((c) => !(c.from.module === main.id && c.from.port === 'keys'));
    const t = addModule(p, DEFS.steps, 0, 0);
    const cut = a.inputs.find((r) => r.label === 'cutoff cv')!;
    if (!connect(p, DEFS, { module: t.id, port: 'pitch' }, { module: cut.module, port: cut.port })) throw new Error('engine-tracked: no cutoff cv');
    writeFileSync(new URL('engine-tracked.m1p', out), encodePatch(p, true));
  }
  for (const mode of ['control-only', 'direct-trig', 'ambiguous-gate']) {
    // (Verona Drum 1: its Drum maps inside its card and its PATTERN track outside, as the 808 Kit's were before DRUMS joined
    // its card, #1202 K2; pattern 1 the Init default and its origin, as preset-patterns.test.ts's fixture sets them)
    factoryPresets();   // (presetsOf reads them)
    const p = PRESETS['Verona Drum 1']();
    const card = devicesOf(p, DEFS).find((d) => d.asm !== undefined)!;
    const a = p.assemblies!.find((x) => x.id === card.asm)!;
    const track = p.modules.find((m) => m.id === card.track)!;
    const init = presetPattern(presetsOf(p, a)[0].structure, 'Init')!;
    a.preset = 'Init';
    track.notes = wordsNotes(init.notes);
    seedPresetPattern(p, a, init.id);
    // (the card reached only through the route under test: PATTERN's keys into its Drum maps go; the maps stay cabled, so
    // the card's structure and its pattern origin stay those of the factory)
    const maps = new Set(p.modules.filter((m) => m.type === 'drummap').map((m) => m.id));
    const gate = p.cables.find((c) => maps.has(c.from.module) && /^g[1-8]$/.test(c.from.port))!.to;
    p.cables = p.cables.filter((c) => !(c.from.module === track.id && maps.has(c.to.module)));
    const osc = p.modules.find((m) => m.type === 'osc')!;
    p.cables.push({ from: { module: track.id, port: mode === 'control-only' ? 'vel' : 'trig' },
      to: mode === 'control-only' ? { module: osc.id, port: 'pitch' } : gate });
    if (mode === 'ambiguous-gate') {
      const other = addModule(p, DEFS.steps, 0, 600);
      const another = p.modules.find((m) => m.type === 'env' && m.id !== gate.module)!;
      p.cables.push({ from: { module: other.id, port: 'trig' }, to: { module: another.id, port: 'gate' } });
    }
    // (pattern 1 alone, no linked patterns or songs: only pattern 1 is under test, and the ambiguous one's second track then
    // fits the FM-1's 3,840 bytes; a binary past them is one the FM-1 never runs, and m1_set_current refuses it, #1134)
    delete p.modules.find((m) => m.type === 'fm1')!.seq;
    delete track.patterns;
    if (!deviceBudget(p).fits) throw new Error(`pattern-${mode}: past the FM-1's limits`);
    writeFileSync(new URL(`pattern-${mode}.m1p`, out), encodePatch(p, true));
  }
  {
    // (a drum kit and ten LFOs, more top-level devices than ENV shows: <7PH, which keeps the lean 909 kit this fixture
    // was first built on; the factory 909 Kit has the FM-1's 128 modules since D-1055)
    const p = PRESETS['<7PH']();
    let target = p.modules.find((m) => m.type === 'osc')!;
    for (let i = 0; i < 10; i++) {
      const lfo = addModule(p, DEFS.lfo, 1500, i * 300);
      if (!connect(p, DEFS, { module: lfo.id, port: 'out' }, { module: target.id, port: 'p1' })) throw new Error('env-many routing');
      target = lfo;
    }
    if (!deviceBudget(p).fits) throw new Error('env-many: past the FM-1\'s limits');
    writeFileSync(new URL('env-many.m1p', out), encodePatch(p, true));
  }
  console.log('panel fixtures generated');
  process.exit(0);
}

// the effect assemblies of #661 (envelope filter, ducking delay, gated reverb, overdrive, octave fuzz) as factory-made: a
// played saw under an envelope into each, its out on both sides. The notes' gaps let the ducking delay's echoes and the
// gated reverb's gate move
for (const name of ['envelope filter', 'ducking delay', 'gated reverb', 'overdrive', 'octave fuzz']) {
  const key = `fx-${name.replace(/ /g, '-')}`;
  const p = emptyPatch(key);
  const kb = addModule(p, DEFS.fm1, 0, 0), out = addModule(p, DEFS.output, 0, 0);
  out.params.level = 0.8;
  const osc = addModule(p, DEFS.osc, 0, 0), env = addModule(p, DEFS.adsr, 0, 0), vca = addModule(p, DEFS.vca, 0, 0);
  Object.assign(osc.params, { wave: 2, level: 0.8, coarse: -12 });
  Object.assign(env.params, { a: 0.005, d: 0.2, s: 0.6, r: 0.1 });
  const w = (a: number, ap: string, b: number, bp: string): void => {
    if (!connect(p, DEFS, { module: a, port: ap }, { module: b, port: bp })) throw new Error(`${key}: ${ap} -> ${bp}`);
  };
  w(kb.id, 'pitch', osc.id, 'pitch'); w(kb.id, 'gate', env.id, 'gate');
  w(osc.id, 'out', vca.id, 'in'); w(env.id, 'env', vca.id, 'cv');
  const a = insertAssembly(p, DEFS, FACTORY.find((d) => d.name === name)!, 300, 0);
  const inp = a.inputs.find((r) => r.label === 'in')!;
  for (const t of [{ module: inp.module, port: inp.port }, ...(inp.also ?? [])]) w(vca.id, 'out', t.module, t.port);
  const o = a.outputs.find((r) => r.label === 'out')!;
  w(o.module, o.port, out.id, 'l'); w(o.module, o.port, out.id, 'r');
  tests[key] = p;
  events[key] = [[0, 'on', 48], [128 * 60, 'off', 48], [128 * 160, 'on', 55], [128 * 175, 'off', 55], [128 * 260, 'on', 43], [128 * 280, 'off', 43]];
  ends[key] = 128 * 400;
}

// The factory master FX bus made into an FX drawer (fx-drawer.ts convertLegacyBus), including its real return helpers
// and all eight effect kernels. LFO / EDIT toggle Delay / Reverb: cut new wet input while the note still sounds, resume
// on the same held note, then release and bypass again with echoes/reverb left to spill over the dry ramps.
// The spilled tails then fall silent and end (D-1100), and both effects come back ON for a new note.
{
  const key = 'fx-drawer-transitions';
  const p = withFxBus(make(key, (add, wire) => {
    const kb = add('fm1', 0, 0), out = add('output', 0, 0, { level: 0.7 });
    const left = add('osc', 0, 0, { wave: 0, level: 0.5 });
    const right = add('osc', 0, 0, { wave: 0, coarse: 7, level: 0.3 });
    const env = add('adsr', 0, 0, { a: 0.004, d: 0.04, s: 0.8, r: 0.025 });
    const vl = add('vca', 0, 0), vr = add('vca', 0, 0);
    wire(kb, 'pitch', left, 'pitch'); wire(kb, 'pitch', right, 'pitch');
    wire(kb, 'gate', env, 'gate');
    wire(left, 'out', vl, 'in'); wire(right, 'out', vr, 'in');
    wire(env, 'env', vl, 'cv'); wire(env, 'env', vr, 'cv');
    wire(vl, 'out', out, 'l'); wire(vr, 'out', out, 'r');
  }));
  const params = {
    drive: { drive: 2.2, mode: 0, level: 0.6, sym: 0.08, stages: 1, os: 0 },
    chorus: { rate: 0.7, depth: 0.45, mix: 0.35 },
    delay: { time: 64, fb: 0.4, mix: 0.4, sync: 0, pingpong: 1, length: 500, rate: 0, tape: 0, heads: 0, swell: 0 },
    reverb: { size: 0.45, damp: 0.55, mix: 1, pre: 8, mod: 0.2, freeze: 0 },
  };
  for (const stage of fxBusOf(p, DEFS)!.stages) {
    const assembly = p.assemblies!.find(a => a.id === stage.assembly)!;
    assembly.bypass = false;
    for (const id of stage.helpers) p.modules.find(m => m.id === id)!.bypass = false;
    for (const id of stage.targets) {
      const m = p.modules.find(m => m.id === id)!;
      m.bypass = false;
      Object.assign(m.params, params[stage.kind]);
    }
    if (stage.kind === 'reverb') {
      const mix = assembly.params.find(row => row.label.toLowerCase() === 'mix')!;
      for (const target of rowTargets(mix)) p.modules.find(m => m.id === target.module)!.params[target.param] = 0.35;
    }
    if (stage.kind === 'delay' || stage.kind === 'reverb') {
      const button = stage.kind === 'delay' ? 'lfo' : 'edit';
      setKind(p, button, 'bypass');
      setTarget(p, button, { asm: stage.assembly });
      setSwitches(p, button, true);
    }
  }
  tests[key] = convertLegacyBus(p);
  events[key] = [
    [0, 'on', 48],
    [128 * 96, 'bon', 3], [128 * 144, 'bon', 4],
    [128 * 192, 'boff', 3], [128 * 224, 'boff', 4],
    [128 * 256, 'off', 48],
    [128 * 304, 'on', 55], [128 * 368, 'off', 55],
    [128 * 384, 'bon', 3], [128 * 416, 'bon', 4],
    [128 * 1024, 'boff', 3], [128 * 1024, 'boff', 4],
    [128 * 1040, 'on', 60], [128 * 1100, 'off', 60],
  ];
  ends[key] = 128 * 1280;
}

// FX drawers (#1214): an instrument's drawer of an in-line pair (Phaser), a stereo effect (Chorus) and a wet one (Reverb),
// and the Output drawer's Delay. EDIT switches the Chorus, LFO the Output drawer's Delay: off while a note sounds (the
// Chorus ramps to dry, the Delay's echoes spill), on again, and off for good to let the echoes end (D-1100). In the 1.26
// forms (fx-drawer.ts WrapForm legacy: the Phaser an L/R pair, the Reverb with its helpers), format 66; fx-drawers-stereo
// has the 1.27 ones (#1141): a stereo Drive first, which EDIT switches (a stereo rack target's two copies ramp together),
// the stereo Phaser and the true-stereo Chorus meeting through side cables, and the stereo-dry Reverb (C7b), which LFO
// switches (off: each side's dry passes)
const legacyFx = (type: string): EffectSource => ({ def: catalogEffectDef(EFFECT_CATALOG.find((e) => 'type' in e.source && e.source.type === type)!, { legacy: true }) });
for (const [key, fx] of [['fx-drawers', legacyFx], ['fx-drawers-stereo', (type: string): EffectSource => ({ type })]] as const) {
  const p = make(key, (add, wire) => {
    const kb = add('fm1', 0, 0), out = add('output', 0, 0, { level: 0.7 });
    const left = add('osc', 0, 0, { wave: 1, level: 0.5 });
    const right = add('osc', 0, 0, { wave: 1, coarse: 7, level: 0.3 });
    const env = add('adsr', 0, 0, { a: 0.004, d: 0.06, s: 0.7, r: 0.04 });
    const vl = add('vca', 0, 0), vr = add('vca', 0, 0);
    wire(kb, 'pitch', left, 'pitch'); wire(kb, 'pitch', right, 'pitch');
    wire(kb, 'gate', env, 'gate');
    wire(left, 'out', vl, 'in'); wire(right, 'out', vr, 'in');
    wire(env, 'env', vl, 'cv'); wire(env, 'env', vr, 'cv');
    wire(vl, 'out', out, 'l'); wire(vr, 'out', out, 'r');
  });
  const voice = p.modules.filter((m) => m.type === 'osc' || m.type === 'adsr' || m.type === 'vca');
  const synth = makeAssembly(p, voice.map((m) => m.id), 'Synth');
  for (const m of voice.filter((m) => m.type === 'vca')) exposePort(synth, 'out', m.id, 'out');
  const drawer = addDrawer(p, synth.id);
  const stereo = key === 'fx-drawers-stereo';
  const drive = stereo ? insertEffect(p, drawer, fx('shape')) : undefined;
  // (its Drive as 1.27 made it, its DC filter off, #1469, and no dc row, #1513: the kit stays format 67)
  if (drive) drive.params = drive.params.filter((r) => r.param !== 'dc');
  for (const id of drive ? allModules(p, drive) : []) p.modules.find((m) => m.id === id)!.params.dc = 0;
  insertEffect(p, drawer, fx('phaser'));
  const chorus = insertEffect(p, drawer, fx('chorus'));
  const reverb = insertEffect(p, drawer, fx('reverb'));
  const delay = insertEffect(p, addDrawer(p, 'output'), fx('delay'));
  for (const id of allModules(p, delay)) {
    const m = p.modules.find((x) => x.id === id)!;
    if (m.type === 'delay') Object.assign(m.params, { time: 90, fb: 0.45, mix: 0.4 });
  }
  for (const [button, effect] of [['edit', drive ?? chorus], ['lfo', stereo ? reverb : delay]] as const) {
    setKind(p, button, 'bypass');
    setTarget(p, button, { asm: effect.id });
    setSwitches(p, button, true);
  }
  if (stereo) {
    const ms = allModules(p, drive!).map((id) => p.modules.find((m) => m.id === id)!);
    if (!ms.some((m) => m.type === 'shape' && m.stereo) || !p.cables.some((c) => c.side)) throw new Error(`${key}: no stereo Drive or no side cable`);
    if (encodePatch(p, true)[1] !== FORMAT_1_27) throw new Error(`${key}: not format 67`);
  } else if (encodePatch(p, true)[1] === FORMAT_1_27) throw new Error(`${key}: format 67, not the 1.26 forms`);
  tests[key] = p;
  events[key] = [
    [0, 'on', 48],
    [128 * 80, 'bon', 4], [128 * 120, 'bon', 3],
    [128 * 200, 'boff', 4], [128 * 240, 'boff', 3],
    [128 * 300, 'off', 48],
    [128 * 340, 'on', 55], [128 * 380, 'bon', 3], [128 * 400, 'off', 55],
    [128 * 1000, 'on', 52], [128 * 1060, 'off', 52],
  ];
  ends[key] = 128 * 1200;
}

// The Waveshaper's DC filter (`dc`, #1469), on in a Drive and an Overdrive added to a drawer: a note through the Output
// drawer's Drive at SYM 1.00 (level 1, full scale of DC without the filter), or its Overdrive (its own SYM 0.1: 0.075),
// then nothing for two seconds; and a Waveshaper with it on hearing a quiet note (about 100 Q16 steps) at a tiny SYM, then
// ten seconds of nothing (limit cycles). golden.sh checks that the C engine's last second is exactly silent.
for (const [key, name] of [['fx-drawer-dc-drive', 'Drive'], ['fx-drawer-dc-overdrive', 'Overdrive']] as const) {
  const p = make(key, (add, wire) => {
    const kb = add('fm1', 0, 0), out = add('output', 0, 0, { level: 1 });
    const osc = add('osc', 0, 0, { wave: 1, level: 0.5 }), env = add('adsr', 0, 0, { a: 0.004, d: 0.06, s: 0.7, r: 0.04 }), vca = add('vca', 0, 0);
    wire(kb, 'pitch', osc, 'pitch'); wire(kb, 'gate', env, 'gate');
    wire(osc, 'out', vca, 'in'); wire(env, 'env', vca, 'cv'); wire(vca, 'out', out, 'l');
  });
  const e = insertEffect(p, addDrawer(p, 'output'), EFFECT_CATALOG.find((x) => x.name === name)!.source);
  for (const id of allModules(p, e)) {
    const m = p.modules.find((x) => x.id === id)!;
    if (m.type === 'shape' && name === 'Drive') m.params.sym = 1;
  }
  if (!allModules(p, e).some((id) => p.modules.find((x) => x.id === id)!.params.dc === 1)) throw new Error(`${key}: the DC filter is off`);
  tests[key] = p;
  ends[key] = 128 * 1040;
}
tests['shape-dc-quiet'] = make('shape-dc-quiet', (add, wire) => {
  const kb = add('fm1', 0, 0), out = add('output', 0, 0, { level: 1 });
  const osc = add('osc', 0, 0, { wave: 1, level: 0.001 }), env = add('adsr', 0, 0, { a: 0.004, d: 0.06, s: 0.7, r: 0.04 }), vca = add('vca', 0, 0);
  const sh = add('shape', 0, 0, { drive: 1, level: 1, sym: 0.0005, dc: 1 });
  wire(kb, 'pitch', osc, 'pitch'); wire(kb, 'gate', env, 'gate');
  wire(osc, 'out', vca, 'in'); wire(env, 'env', vca, 'cv'); wire(vca, 'out', sh, 'in'); wire(sh, 'out', out, 'l');
});
ends['shape-dc-quiet'] = 128 * 3450;

// Stereo mode, jack pairs and side cables (#1141, design 127-phase2 §2, §2a), format 67 each. `build` gets `side` (a side
// cable) and `st` (a module in stereo mode) beside make's add and wire; `S` makes the stereo source most kits play: two
// oscillators joined by side cables into a stereo Mixer (L the saw, R a fifth up, square), through a stereo VCA on an ADSR
type StereoBuild = (add: Parameters<Build>[0], wire: Parameters<Build>[1], side: (a: number, ap: string, b: number, bp: string, s: 'l' | 'r') => void, st: (id: number) => void) => void;
function stereoKit(key: string, build: StereoBuild, mono = false): void {
  const sides: [number, string, number, string, 'l' | 'r'][] = [], sts: number[] = [];
  const p = make(key, (add, wire) => build(add, wire, (a, ap, b, bp, s) => sides.push([a, ap, b, bp, s]), (id) => sts.push(id)));
  for (const id of sts) p.modules.find((m) => m.id === id)!.stereo = true;
  for (const [a, ap, b, bp, s] of sides) if (!connect(p, DEFS, { module: a, port: ap }, { module: b, port: bp }, s)) throw new Error(`${key}: bad side cable`);
  if ((encodePatch(p, true)[1] === FORMAT_1_27) === mono) throw new Error(`${key}: ${mono ? '' : 'not '}format 67`);
  tests[key] = p;
}
const S = (add: Parameters<Build>[0], wire: Parameters<Build>[1], side: Parameters<StereoBuild>[2], st: (id: number) => void): { kb: number; env: number; s: number } => {
  const kb = add('fm1', 0, 0), env = add('adsr', 0, 0, { a: 0.005, d: 0.08, s: 0.6, r: 0.05 });
  const a = add('osc', 0, 0, { wave: 1, level: 0.5 }), b = add('osc', 0, 0, { wave: 2, coarse: 7, level: 0.4 });
  const mx = add('mixer', 0, 0), s = add('vca', 0, 0);
  wire(kb, 'pitch', a, 'pitch'); wire(kb, 'pitch', b, 'pitch'); wire(kb, 'gate', env, 'gate');
  side(a, 'out', mx, 'in1', 'l'); side(b, 'out', mx, 'in1', 'r');
  wire(mx, 'out', s, 'in'); wire(env, 'env', s, 'cv');
  st(mx); st(s);
  return { kb, env, s };
};
// a stereo Filter (key tracking: group 0's voice for both copies), Waveshaper and VCA chain into the Output's l alone (the
// jack pair: L left, R right), and the same chain as L / R pairs of mono modules: the two render sample for sample alike in
// both engines (checked below and by tools/golden.sh)
for (const pair of [false, true]) stereoKit(pair ? 'stereo-chain-pair' : 'stereo-chain', (add, wire, side, st) => {
  const kb = add('fm1', 0, 0), env = add('adsr', 0, 0, { a: 0.005, d: 0.08, s: 0.6, r: 0.05 }), out = add('output', 0, 0, { level: 0.8 });
  const a = add('osc', 0, 0, { wave: 1, level: 0.5 }), b = add('osc', 0, 0, { wave: 2, coarse: 7, level: 0.4 });
  wire(kb, 'pitch', a, 'pitch'); wire(kb, 'pitch', b, 'pitch'); wire(kb, 'gate', env, 'gate');
  const chain = (): number[] => {
    const mx = add('mixer', 0, 0), f = add('filter', 0, 0, { cutoff: 600, res: 0.4, cvamt: 0.5, track: 1 });
    const sh = add('shape', 0, 0, { drive: 2, sym: 0.1 }), v = add('vca', 0, 0);
    wire(mx, 'out', f, 'in'); wire(env, 'env', f, 'cv'); wire(f, 'lp24', sh, 'in'); wire(sh, 'out', v, 'in'); wire(env, 'env', v, 'cv');
    return [mx, f, sh, v];
  };
  if (pair) {
    const [ml, , , vl] = chain(), [mr, , , vr] = chain();
    wire(a, 'out', ml, 'in1'); wire(b, 'out', mr, 'in1');
    wire(vl, 'out', out, 'l'); wire(vr, 'out', out, 'r');
  } else {
    const c = chain();
    for (const id of c) st(id);
    side(a, 'out', c[0], 'in1', 'l'); side(b, 'out', c[0], 'in1', 'r');
    wire(c[3], 'out', out, 'l');
  }
}, pair);
// a stereo cable into mono jacks: (L + R) / 2 into a mono Filter, and into the Output's r (no jack pair there)
stereoKit('stereo-mono-jack', (add, wire, side, st) => {
  const { s } = S(add, wire, side, st), out = add('output', 0, 0, { level: 0.8 }), f = add('filter', 0, 0, { cutoff: 900 });
  wire(s, 'out', f, 'in'); wire(f, 'lp12', out, 'l'); wire(s, 'out', out, 'r');
});
// side cables: the stereo source split into two mono Filters (L into one, R into the other), each to one Output jack
stereoKit('stereo-split', (add, wire, side, st) => {
  const { s } = S(add, wire, side, st), out = add('output', 0, 0, { level: 0.8 });
  const fl = add('filter', 0, 0, { cutoff: 500 }), fr = add('filter', 0, 0, { cutoff: 2500 });
  side(s, 'out', fl, 'in', 'l'); side(s, 'out', fr, 'in', 'r');
  wire(fl, 'lp24', out, 'l'); wire(fr, 'lp24', out, 'r');
});
// a pair's left output (Pan l) into a stereo Filter carries the pair (Pan l, Pan r); into a mono VCA only its l
stereoKit('stereo-pair-left', (add, wire, side, st) => {
  const kb = add('fm1', 0, 0), env = add('adsr', 0, 0, { a: 0.005, d: 0.1, s: 0.7, r: 0.05 }), out = add('output', 0, 0, { level: 0.8 });
  const o = add('osc', 0, 0, { wave: 1, level: 0.6 }), lfo = add('lfo', 0, 0, { rate: 3 }), pan = add('pan', 0, 0);
  const f = add('filter', 0, 0, { cutoff: 1200, cvamt: 0.4 }), v = add('vca', 0, 0), x = add('xfade', 0, 0);
  wire(kb, 'pitch', o, 'pitch'); wire(kb, 'gate', env, 'gate'); wire(o, 'out', pan, 'in'); wire(lfo, 'out', pan, 'pos');
  wire(pan, 'l', f, 'in'); wire(env, 'env', f, 'cv'); st(f);
  wire(pan, 'l', v, 'in'); wire(env, 'env', v, 'cv');
  wire(f, 'lp12', x, 'a'); wire(v, 'out', x, 'b'); st(x);
  wire(x, 'out', out, 'l');
});
// each effect's `r` (Delay in 4, Reverb in 3 / out 1, Chorus in 3): a right signal by the jack pair (the stereo source into
// `in`, `r` empty), by a cable into `r`, and none (the right output as without the `r` jack)
for (const [type, params] of [['delay', { time: 80, fb: 0.45, mix: 0.5, pingpong: 1 }], ['delay', { time: 60, fb: 0.4, mix: 0.4, pingpong: 0 }],
  ['reverb', { size: 0.5, mix: 0.4, pre: 5 }], ['chorus', { rate: 0.8, depth: 0.6, mix: 0.5 }]] as const)
  for (const how of ['pair', 'cable', 'none'] as const) {
    const key = `stereo-${type}${type === 'delay' && !params.pingpong ? '-mono' : ''}-r-${how}`;
    stereoKit(key, (add, wire, side, st) => {
      const out = add('output', 0, 0, { level: 0.8 }), fx = add(type, 0, 0, params), [lo, ro] = DEFS[type].outputs.map((o) => o.name);
      if (how === 'pair') {
        const { s } = S(add, wire, side, st);
        wire(s, 'out', fx, 'in');
      } else {
        const kb = add('fm1', 0, 0), env = add('adsr', 0, 0, { a: 0.005, d: 0.08, s: 0.6, r: 0.05 });
        const a = add('osc', 0, 0, { wave: 1, level: 0.5 }), b = add('osc', 0, 0, { wave: 2, coarse: 7, level: 0.4 });
        const va = add('vca', 0, 0), vb = add('vca', 0, 0);
        wire(kb, 'pitch', a, 'pitch'); wire(kb, 'pitch', b, 'pitch'); wire(kb, 'gate', env, 'gate');
        wire(a, 'out', va, 'in'); wire(b, 'out', vb, 'in'); wire(env, 'env', va, 'cv'); wire(env, 'env', vb, 'cv');
        wire(va, 'out', fx, 'in');
        if (how === 'cable') wire(vb, 'out', fx, 'r');
      }
      wire(fx, lo, out, 'l'); wire(fx, ro, out, 'r');
    }, how === 'none' && type !== 'reverb');
  }
// stereo modules into the Output's l / r through side cables joined back (a stereo Phaser's L to l, R to r) beside a
// stereo Comb whose copies differ only by their side cables in: one input copy 0 hears, the other copy 1 (join)
stereoKit('stereo-join', (add, wire, side, st) => {
  const { kb, s } = S(add, wire, side, st), out = add('output', 0, 0, { level: 0.6 });
  const ph = add('phaser', 0, 0), cb = add('comb', 0, 0, { fb: 0.6, mix: 0.5 }), n = add('noise', 0, 0), mx = add('mixer', 0, 0);
  wire(s, 'out', ph, 'in'); st(ph);
  wire(kb, 'pitch', cb, 'pitch'); side(n, 'out', cb, 'in', 'l'); side(s, 'out', cb, 'in', 'r'); st(cb);
  wire(ph, 'out', mx, 'in1'); wire(cb, 'out', mx, 'in2'); st(mx);
  side(mx, 'out', out, 'l', 'l'); side(mx, 'out', out, 'r', 'r');
});

// Format 54 metadata cannot change the notes or audio. Unknown identities remain readable.
tests['factory-origin'] = structuredClone(tests['steps-kit']);
tests['factory-origin'].modules.find((m) => m.type === 'steps')!.factoryPatterns = { version: 1, ids: ['12345678'] };
events['factory-origin'] = events['steps-kit'];
ends['factory-origin'] = ends['steps-kit'];

// Cable gains and offsets (#1475, format 73): a scaled source summed with a plain one (an oscillator's pitch, a Mixer's
// input), one scaled source alone (a VCA's cv with an offset, its input), an offset alone into the Output (read after the
// render); a mono LFO scaled into every part of a poly assembly and the parts' sum scaled out of it; a stereo source
// scaled through the Output's jack pair and into a mono module ((L + R) / 2); scaled cables into a Voicing's unison and
// assign (read off the cables at the block's end, engine.c group_cables)
const scaleCable = (p: Patch, a: number, ap: string, b: number, bp: string, gain?: number, offset?: number): void => {
  const c = p.cables.find((x) => x.from.module === a && x.from.port === ap && x.to.module === b && x.to.port === bp);
  if (!c) throw new Error(`no cable ${a}.${ap} > ${b}.${bp}`);
  if (gain !== undefined) c.gain = gain;
  if (offset !== undefined) c.offset = offset;
};
{
  let scale = (p: Patch): void => void p;
  kit('cable-gain', (add, wire) => {
    const kb = add('fm1', 0, 0), out = add('output', 0, 0, { level: 0.5 }), lfo = add('lfo', 0, 0, { rate: 3 });
    const a = add('osc', 0, 0, { wave: 1, level: 0.8 }), b = add('osc', 0, 0, { wave: 2, coarse: 7, level: 0.6 });
    const env = add('adsr', 0, 0, { a: 0.01, d: 0.2, s: 0.5, r: 0.2 }), mx = add('mixer', 0, 0), v = add('vca', 0, 0), v2 = add('vca', 0, 0);
    wire(kb, 'pitch', a, 'pitch'); wire(kb, 'pitch', b, 'pitch'); wire(lfo, 'out', b, 'pitch'); wire(kb, 'gate', env, 'gate');
    wire(a, 'out', mx, 'in1'); wire(b, 'out', mx, 'in1'); wire(mx, 'out', v, 'in'); wire(env, 'env', v, 'cv'); wire(v, 'out', out, 'l');
    wire(a, 'out', v2, 'in'); wire(env, 'env', v2, 'cv'); wire(v2, 'out', out, 'r');
    scale = (p) => {
      scaleCable(p, lfo, 'out', b, 'pitch', 0.1); scaleCable(p, b, 'out', mx, 'in1', -0.7); scaleCable(p, env, 'env', v, 'cv', 0.6, 0.2);
      scaleCable(p, a, 'out', v2, 'in', 1.5); scaleCable(p, v2, 'out', out, 'r', undefined, 0.05);
    };
  });
  scale(tests['cable-gain']);
}
{
  const name = 'cable-gain-poly';
  let ids: number[] = [], scale = (p: Patch): void => void p;
  kit(name, (add, wire) => {
    add('fm1', 0, 0);
    const out = add('output', 0, 0, { level: 0.4 }), lfo = add('lfo', 0, 0, { rate: 5 });
    const part = add('part', 0, 0), o = add('osc', 0, 0, { wave: 1, level: 0.8 }), env = add('adsr', 0, 0, { a: 0.01, d: 0.2, s: 0.6, r: 0.1 }), v = add('vca', 0, 0);
    wire(part, 'pitch', o, 'pitch'); wire(lfo, 'out', o, 'pitch'); wire(part, 'gate', env, 'gate'); wire(o, 'out', v, 'in'); wire(env, 'env', v, 'cv');
    wire(v, 'out', out, 'l'); wire(v, 'out', out, 'r');
    ids = [part, o, env, v];
    scale = (p) => { scaleCable(p, lfo, 'out', o, 'pitch', 0.05, 0.02); scaleCable(p, v, 'out', out, 'l', 0.5); scaleCable(p, v, 'out', out, 'r', -0.8, 0.01); };
  });
  polyAsm(tests[name], ids, { parts: 4 });
  scale(tests[name]);
  events[name] = [[0, 'on', 60], [0, 'on', 64], [128 * 10, 'on', 67], [128 * 30, 'off', 60], [128 * 30, 'off', 64], [128 * 30, 'off', 67]];
  ends[name] = 128 * 50;
}
{
  let ids: number[] = [];
  stereoKit('cable-gain-stereo', (add, wire, side, st) => {
    const { s } = S(add, wire, side, st);
    const out = add('output', 0, 0, { level: 0.6 }), out2 = add('output', 0, 0, { level: 0.6 }), f = add('filter', 0, 0, { cutoff: 2000 });
    wire(s, 'out', out, 'l'); wire(s, 'out', f, 'in'); wire(f, 'lp24', out2, 'l');
    ids = [s, out, f];
  });
  const [s, out, f] = ids, p = tests['cable-gain-stereo'];
  scaleCable(p, s, 'out', out, 'l', 0.7, 0.01); scaleCable(p, s, 'out', f, 'in', 1.3);
}
{
  const name = 'cable-gain-voicing';
  let ids: number[] = [], scale = (p: Patch): void => void p;
  kit(name, (add, wire) => {
    const main = add('fm1', 0, 0);
    const sel = add('select', 0, 0, { count: 4, pos: 1, v1: 0, v2: 0, v3: 0.5, v4: 1 });
    wire(main, 'mod', sel, 'pos');
    const part = add('part', 0, 0), pitch = add('vca', 0, 0), mode = add('vca', 0, 0);
    const out = add('output', 0, 0, { level: .2 });
    wire(sel, 'out', part, 'unison'); wire(sel, 'g2', part, 'assign');
    wire(part, 'pitch', pitch, 'in'); wire(part, 'gate', pitch, 'cv'); wire(pitch, 'out', out, 'l');
    wire(part, 'unison', mode, 'in'); wire(part, 'index', mode, 'cv'); wire(mode, 'out', out, 'r');
    ids = [part, pitch, mode];
    scale = (p) => { scaleCable(p, sel, 'out', part, 'unison', 2); scaleCable(p, sel, 'g2', part, 'assign', -1, 1); };
  });
  polyAsm(tests[name], ids, { parts: 4 });
  scale(tests[name]);
  events[name] = events['voicing-cable-key-assign'];
  ends[name] = ends['voicing-cable-key-assign'];
}
for (const name of ['cable-gain', 'cable-gain-poly', 'cable-gain-stereo', 'cable-gain-voicing'])
  if (encodePatch(tests[name], true)[1] !== FORMAT_1_33) throw new Error(`${name}: not format 73`);

// the factory drum kits play on the transport: their kits start it with the notes
for (const [name, patch] of Object.entries(tests))
  if (!events[name] && patch.modules.some((m) => m.type === 'steps')) events[name] = [[0, 'run', 0], ...EVENTS];

// #667: counted records (format 51). Every FM-1 factory patch and the morph, macro range and input route kits again,
// written with counted records whatever their size: the C engine must give the parameters a record leaves out their
// defaults, on both morph sides
const counted = new Set<string>();
// D-1025: format 64's shorter layout (the panel labels by their length, the cables grouped by the module they go into, only
// the Drum map row names off their default). The same kits, and every kit with a Drum map or a panel label, again in it
// whatever their size: tools/golden.sh checks each renders and reads the same as its counted twin (proto_test --same)
const slim = new Set<string>();
const labelled = Object.keys(tests).filter((n) => tests[n].modules.some((m) => m.type === 'drummap' || Object.values(m.panel?.labels ?? {}).some(Boolean)));
for (const name of [...Object.keys(audioPresets), 'morph', 'morph-unassigned', 'fixed-links', 'side-input-fanout', 'oracle-morph', 'matrix-presence', 'cables-wide', ...labelled]) {
  if (!tests[name] || bins[name]) continue;
  for (const [twin, set] of [[`${name} counted`, counted], [`${name} slim`, slim]] as const) {
    if (tests[twin]) continue;
    tests[twin] = structuredClone(tests[name]);
    if (events[name]) events[twin] = events[name];
    if (ends[name]) ends[twin] = ends[name];
    set.add(twin);
  }
}

// The Stereo utility (#1324, format 72): split, merge, the stereo outlet, mid/side round trip, balance / width / swap /
// invert, the delays, bypass and a pair's left output into its stereo inlet. Named stereo-util-*: tools/golden.sh checks
// each on two lanes as on one. S is the stereo source of the stereo kits (#1141)
function utilKit(key: string, build: StereoBuild, bypass: number[] = []): void {
  const sides: [number, string, number, string, 'l' | 'r'][] = [], sts: number[] = [];
  const p = make(key, (add, wire) => build(add, wire, (a, ap, b, bp, s) => sides.push([a, ap, b, bp, s]), (id) => sts.push(id)));
  for (const id of sts) p.modules.find((m) => m.id === id)!.stereo = true;
  for (const id of bypass) p.modules.find((m) => m.id === id)!.bypass = true;
  for (const [a, ap, b, bp, s] of sides) if (!connect(p, DEFS, { module: a, port: ap }, { module: b, port: bp }, s)) throw new Error(`${key}: bad side cable`);
  if (encodePatch(p, true)[1] !== FORMAT_1_31) throw new Error(`${key}: not format 72`);
  tests[key] = p;
}
// split: the stereo source into `in`, its `l` and `r` into two mono Filters, one per Output jack
utilKit('stereo-util-split', (add, wire, side, st) => {
  const { s } = S(add, wire, side, st), u = add('stutil', 0, 0), out = add('output', 0, 0, { level: 0.8 });
  const fl = add('filter', 0, 0, { cutoff: 500 }), fr = add('filter', 0, 0, { cutoff: 2500 });
  wire(s, 'out', u, 'in'); wire(u, 'l', fl, 'in'); wire(u, 'r', fr, 'in'); wire(fl, 'lp24', out, 'l'); wire(fr, 'lp24', out, 'r');
});
// merge: two mono oscillators into `l` and `r`, the stereo outlet into the Output's l alone (L left, R right)
utilKit('stereo-util-merge', (add, wire) => {
  const kb = add('fm1', 0, 0), out = add('output', 0, 0, { level: 0.8 }), u = add('stutil', 0, 0);
  const a = add('osc', 0, 0, { wave: 2, level: 0.5 }), b = add('osc', 0, 0, { wave: 3, coarse: 7, level: 0.4 });
  wire(kb, 'pitch', a, 'pitch'); wire(kb, 'pitch', b, 'pitch'); wire(a, 'out', u, 'l'); wire(b, 'out', u, 'r'); wire(u, 'out', out, 'l');
});
// the inlets summed: the stereo source into `in`, a mono sine into `in` too (both sides), a saw into `r`; the stereo outlet
// into a stereo Filter (both sides) and into a mono VCA (its left), crossfaded in stereo into the Output
utilKit('stereo-util-sum', (add, wire, side, st) => {
  const { kb, env, s } = S(add, wire, side, st), u = add('stutil', 0, 0), out = add('output', 0, 0, { level: 0.6 });
  const sine = add('osc', 0, 0, { wave: 0, coarse: -12, level: 0.3 }), saw = add('osc', 0, 0, { wave: 2, coarse: 12, level: 0.2 });
  const f = add('filter', 0, 0, { cutoff: 1500, res: 0.3 }), v = add('vca', 0, 0), x = add('xfade', 0, 0, { mix: 0.3 });
  wire(kb, 'pitch', sine, 'pitch'); wire(kb, 'pitch', saw, 'pitch');
  wire(s, 'out', u, 'in'); wire(sine, 'out', u, 'in'); wire(saw, 'out', u, 'r');
  wire(u, 'out', f, 'in'); st(f); wire(u, 'out', v, 'in'); wire(env, 'env', v, 'cv');
  wire(f, 'lp12', x, 'a'); wire(v, 'out', x, 'b'); st(x); wire(x, 'out', out, 'l');
});
// mid/side round trip: encode then decode gives back the stereo source, its left within one Q16 step; a third, in encode,
// takes half the decoded left minus the source's left (a side cable) as its S: the same in both engines
utilKit('stereo-util-ms', (add, wire, side, st) => {
  const { s } = S(add, wire, side, st), out = add('output', 0, 0, { level: 0.8 });
  const enc = add('stutil', 0, 0, { mode: 1 }), dec = add('stutil', 0, 0, { mode: 2 }), diff = add('stutil', 0, 0, { mode: 1 });
  wire(s, 'out', enc, 'in'); wire(enc, 'out', dec, 'in'); wire(dec, 'out', out, 'l');
  wire(dec, 'l', diff, 'l'); side(s, 'out', diff, 'r', 'l'); wire(diff, 'r', out, 'r');
});
// balance swept by an LFO in M/S encode with width and swap, then decode with its own balance, width and an inverted right
utilKit('stereo-util-balance', (add, wire, side, st) => {
  const { s } = S(add, wire, side, st), out = add('output', 0, 0, { level: 0.6 }), lfo = add('lfo', 0, 0, { rate: 2.3, depth: 1 });
  const enc = add('stutil', 0, 0, { mode: 1, width: 1.5, swap: 1 }, { map: { p1: ['bal'] } });
  const dec = add('stutil', 0, 0, { mode: 2, bal: -0.3, width: 0.6, invert: 2 });
  const lr = add('stutil', 0, 0, { bal: 0.45, width: 1.7, invert: 1 });
  wire(lfo, 'out', enc, 'p1'); wire(s, 'out', enc, 'in'); wire(enc, 'out', dec, 'in'); wire(dec, 'out', lr, 'in'); wire(lr, 'out', out, 'l');
});
// the delays: a fixed one on the left (3.3 ms, fractional samples), one on the right moved by an LFO (5..25 ms, gliding)
utilKit('stereo-util-delay', (add, wire, side, st) => {
  const { s } = S(add, wire, side, st), out = add('output', 0, 0, { level: 0.8 }), lfo = add('lfo', 0, 0, { rate: 0.9, depth: 1 });
  const u = add('stutil', 0, 0, { dl: 3.3, dr: 15 }, { map: { p1: ['dr'] }, att: [0.25, 0] });
  wire(lfo, 'out', u, 'p1'); wire(s, 'out', u, 'in'); wire(u, 'out', out, 'l');
});
// the order (#1474, D-1268): swap, delay, invert, width, balance. A mono saw into `l` and `r`, one side inverted, width 0:
// silence on the left; the same saw into `in`, its right inverted and delayed 2.1 ms, width 0.4, balance -0.5: the right
utilKit('stereo-util-order', (add, wire) => {
  const kb = add('fm1', 0, 0), out = add('output', 0, 0, { level: 0.8 }), saw = add('osc', 0, 0, { wave: 2, level: 0.5 });
  const nul = add('stutil', 0, 0, { invert: 1, width: 0, bal: 0.3 }), u = add('stutil', 0, 0, { invert: 2, dr: 2.1, width: 0.4, bal: -0.5 });
  wire(kb, 'pitch', saw, 'pitch'); wire(saw, 'out', nul, 'l'); wire(saw, 'out', nul, 'r'); wire(saw, 'out', u, 'in');
  wire(nul, 'l', out, 'l'); wire(u, 'r', out, 'r');
});
// bypassed: its sides pass through (in + l on the left, r with `in`'s right on the right), whatever its settings
const bypassed: number[] = [];
utilKit('stereo-util-bypass', (add, wire, side, st) => {
  const { kb, s } = S(add, wire, side, st), out = add('output', 0, 0, { level: 0.6 });
  const u = add('stutil', 0, 0, { mode: 1, bal: 0.8, dl: 10, invert: 3 }), saw = add('osc', 0, 0, { wave: 2, coarse: 12, level: 0.2 });
  wire(kb, 'pitch', saw, 'pitch'); wire(s, 'out', u, 'in'); wire(saw, 'out', u, 'l'); wire(u, 'out', out, 'l');
  bypassed.push(u);
}, bypassed);
// a pair's left output into the stereo inlet carries the pair (Pan l and r), then decode puts it in the middle and the sides
utilKit('stereo-util-pan', (add, wire) => {
  const kb = add('fm1', 0, 0), out = add('output', 0, 0, { level: 0.8 }), lfo = add('lfo', 0, 0, { rate: 3 });
  const o = add('osc', 0, 0, { wave: 1, level: 0.6 }), pan = add('pan', 0, 0), u = add('stutil', 0, 0, { mode: 2, dr: 0.7 });
  wire(kb, 'pitch', o, 'pitch'); wire(o, 'out', pan, 'in'); wire(lfo, 'out', pan, 'pos'); wire(pan, 'l', u, 'in'); wire(u, 'out', out, 'l');
});
// exact (each mode): sources both engines give on the same Q16 steps (Main's gate and pitch, an Offset), so the Stereo
// utility's own arithmetic is all that differs: rel_rms 0 means it is sample for sample the same in both
for (const [mode, params] of [['lr', { bal: 0.45, width: 1.7, swap: 1, invert: 1, dl: 3.3, dr: 0.77 }], ['encode', { mode: 1, bal: -0.6, width: 0.35, invert: 2, dl: 12.34, dr: 44.9 }],
  ['decode', { mode: 2, bal: 0.2, width: 1.25, swap: 1, invert: 3, dl: 0.05, dr: 7.77 }]] as const) {
  const key = `stereo-util-exact-${mode}`;
  utilKit(key, (add, wire) => {
    const kb = add('fm1', 0, 0), dc = add('const', 0, 0, { value: 0.25 }), dr = add('const', 0, 0, { value: -0.15 }), u = add('stutil', 0, 0, params);
    const out = add('output', 0, 0, { level: 1 });   // (level 1: the Output passes the samples as they are)
    wire(dc, 'out', u, 'in'); wire(kb, 'pitch', u, 'l'); wire(dr, 'out', u, 'r'); wire(u, 'l', out, 'l'); wire(u, 'r', out, 'r');
  });
  events[key] = [[0, 'on', 60], [128 * 20, 'on', 64], [128 * 40, 'off', 64], [128 * 45, 'on', 55], [128 * 70, 'off', 55], [128 * 72, 'off', 60], [128 * 90, 'on', 52], [128 * 110, 'off', 52]];
  ends[key] = 128 * 130;
}

// Preset loads hide their seam (#1545, Q7): a held note while a preset loads. Continuous rows only: they glide over 29 ms,
// no dip; a stepped row (the wave) with them: the instrument's sound dips before the Delay it feeds (the echoes ring on);
// a Delay's time: it glides there itself; a load that changes nothing: the same samples as no load (checked below, and by
// tools/golden.sh on the C engine); a poly instrument dips each part where it leaves its group; no module named: what
// reaches the Output dips
const presetAt = (p: Patch, at: number, members: string[], rows: [string, string, number][]): Ev[] => {
  const ix = (t: string): number => p.modules.findIndex((m) => m.type === t);
  return [[at, 'pbeg', 0], ...members.map((t): Ev => [at, 'pmem', ix(t)]),
    ...rows.map(([t, n, v]): Ev => [at, 'ppar', ix(t) * 256 + DEFS[t].params.findIndex((q) => q.name === n), Math.round(v * 65536)]), [at, 'pend', 0]];
};
const presetKit = (name: string, dly: boolean, members: string[], rows: [string, string, number][], voices = 1): void => {
  kit(name, (add, wire) => {
    const kb = add('fm1', 0, 0), osc = add('osc', 0, 0, { wave: 2, level: 0.5 }), flt = add('filter', 0, 0, { cutoff: 400, res: 0.3 });
    const env = add('adsr', 0, 0, { a: 0.005, d: 0.05, s: 0.8, r: 0.1 }), vca = add('vca', 0, 0), out = add('output', 0, 0);
    wire(kb, 'pitch', osc, 'pitch'); wire(kb, 'gate', env, 'gate'); wire(osc, 'out', flt, 'in'); wire(flt, 'lp12', vca, 'in'); wire(env, 'env', vca, 'cv');
    if (dly) {
      const d = add('delay', 0, 0, { time: 120, fb: 0.5, mix: 0.4 });
      wire(vca, 'out', d, 'in'); wire(d, 'out', out, 'l'); wire(d, 'r', out, 'r');
    } else wire(vca, 'out', out, 'l');
  }, voices);
  events[name] = [[0, 'on', 57], ...(rows.length ? presetAt(tests[name], 128 * 40, members, rows) : []), [128 * 90, 'off', 57]];
  ends[name] = 128 * 130;
};
const PRESET_VOICE = ['osc', 'filter', 'adsr', 'vca'];
presetKit('preset-glide', true, PRESET_VOICE, [['filter', 'cutoff', 3000], ['osc', 'level', 0.25], ['filter', 'res', 0.6]]);
presetKit('preset-dip', true, PRESET_VOICE, [['filter', 'cutoff', 3000], ['osc', 'wave', 1]]);
presetKit('preset-dip-output', false, [], [['osc', 'wave', 0], ['osc', 'level', 0.3]]);
presetKit('preset-dip-poly', false, PRESET_VOICE, [['osc', 'wave', 1], ['filter', 'cutoff', 2000]], 2);
presetKit('preset-delay-time', true, PRESET_VOICE, [['delay', 'time', 300], ['delay', 'mix', 0.6]]);
presetKit('preset-same', true, PRESET_VOICE, [['filter', 'cutoff', 400], ['osc', 'wave', 2], ['osc', 'level', 0.5]]);
presetKit('preset-same-ref', true, PRESET_VOICE, []);
// the shapes on Q16-exact values (an Offset through a Mixer: both engines on the same steps): a glide alone (the Offset's
// value, 29 ms, no dip), and with a stepped row (an Oscillator's wave at level 0) the Mixer's output dipping as it glides
for (const [name, rows] of [['preset-shape-glide', [['const', 'value', 0.25]]], ['preset-shape-dip', [['const', 'value', 0.25], ['osc', 'wave', 1]]]] as const) {
  kit(name, (add, wire) => {
    const dc = add('const', 0, 0, { value: 0.5 }), o = add('osc', 0, 0, { level: 0 }), mix = add('mixer', 0, 0, { l1: 1, l2: 1 });
    const out = add('output', 0, 0, { level: 1 });
    wire(dc, 'out', mix, 'in1'); wire(o, 'out', mix, 'in2'); wire(mix, 'out', out, 'l');
  });
  events[name] = presetAt(tests[name], 128 * 10, ['const', 'osc', 'mixer'], rows.map((r): [string, string, number] => [...r]));
  ends[name] = 128 * 30;
}

// GOLDEN_PATCHES=FILE writes every kit's patch (and the layout its binary is forced to) as JSON and stops before rendering:
// the reader's round trip (scripts/reader-roundtrip.ts) takes the kits from there
if (process.env.GOLDEN_PATCHES) {
  writeFileSync(process.env.GOLDEN_PATCHES, JSON.stringify(Object.entries(tests).map(([name, patch]) => ({ name, patch, events: events[name] ?? null, end: ends[name] ?? null, force: counted.has(name) ? COUNTED : slim.has(name) ? SLIM : 0, custom: !!bins[name] }))));
  process.exit(0);
}
for (const [name, patch] of Object.entries(tests)) {
  if (process.env.GOLDEN_ONLY && name !== process.env.GOLDEN_ONLY) continue;
  const e = new Engine(SR);
  e.load(patch);
  const END = ends[name] ?? END_DEFAULT;
  const l = new Float32Array(END);
  const r = new Float32Array(END);
  let pos = 0;
  const seg = (to: number): void => {
    if (to > pos) {
      const a = new Float32Array(to - pos);
      const b = new Float32Array(to - pos);
      e.render(a, b);
      l.set(a, pos);
      r.set(b, pos);
      pos = to;
    }
  };
  const evs = events[name] ?? EVENTS;
  const notes = new Map(patch.modules.filter((m) => m.type === 'steps').map((m) => [m.id, m.notes]));
  for (const [fr, kind, note, ch] of evs) {
    seg(fr);
    if (kind === 'arm') e.arm(note < 0 ? null : patch.modules[note].id);
    else if (kind === 'arms') e.arm(patch.modules.flatMap((m, i) => (Math.floor(note / 2 ** i) % 2 ? [`m${m.id}`] : [])));   // (#191: a mask of module indices)
    else if (kind === 'armx') e.arm(patch.modules.flatMap((m, i) => (i === note || i === ch ? [`m${m.id}`] : [])));   // (#721, #1286: two indices, any of 0..253)
    else if (kind === 'rec') e.setRec(patch.modules[note].id, !!ch);
    else if (kind === 'thon' || kind === 'thoff') e.thru(patch.modules[note].id, ch ?? 60, kind === 'thon' ? 100 : 0);
    else if (kind === 'take')
      for (const r of e.takeRecorded()) {
        notes.set(r.id, overdub(notes.get(r.id), [r.note], r.timed));
        e.setTrack(r.id, notes.get(r.id));
      }
    else if (kind === 'cc') e.cc(note, ch ?? 0);
    else if (kind === 'pat') e.setPattern(note);
    else if (kind === 'song') e.setSong(note);
    else if (kind === 'on') e.noteOn(note, 1, ch ?? 1);
    else if (kind === 'von') e.noteOn(note, (ch ?? 127) / 127, 1);
    else if (kind === 'at') e.aftertouch(note / 127);
    else if (kind === 'mpe') e.mpe(note);
    else if (kind === 'mrange') e.mpeBendRange(note);
    else if (kind === 'mbend' || kind === 'mpress' || kind === 'mtimbre') e.mpeExpr(note, kind === 'mbend' ? 'bend' : kind === 'mpress' ? 'press' : 'timbre', ch ?? 0);
    else if (kind === 'polyat') e.polyAftertouch(note, ch ?? 0);
    else if (kind === 'off') e.noteOff(note, ch ?? 1);
    else if (kind === 'rmon' || kind === 'rmoff') {   // (#1510) a drum row's note muted / unmuted on the track
      const id = patch.modules[note].id;
      e.setRowMutes(id, withRowMute(e.stepsView().find((v) => v.id === id)?.rows, ch ?? 0, kind === 'rmon'));
    }
    else if (kind === 'kon') e.noteOn(note, 1, 1, true);
    else if (kind === 'koff') e.noteOff(note, 1, true);
    else if (kind === 'cbon' || kind === 'cboff') e.chordButton(note, kind === 'cbon');
    else if (kind === 'bon' || kind === 'boff') e.setButton(note, kind === 'bon');
    else if (kind === 'ext' || kind === 'int') e.clockExternal(kind === 'ext');
    else if (kind === 'tick') e.clockTick();
    else if (kind === 'once') e.playOnce();
    else if (kind === 'cin') e.countIn(note);
    else if (kind === 'meter') e.meter = note;
    else if (kind === 'vlev') e.velLevel = note / 100;   // (D-1460: the velocity to level, %)
    else if (kind === 'side') e.sideMidi((note >> 8) + 1, note & 255, ch ?? 0);   // (D-1273)
    else if (kind === 'quant') e.recQuantize = note;   // (D-843: QUANTIZE)
    else if (kind === 'fill') e.setFill(!!note);
    else if (kind === 'pbeg') e.presetBegin();
    else if (kind === 'pend') e.presetEnd();
    else if (kind === 'pmem') e.presetMember(patch.modules[note].id);
    else if (kind === 'ppar') {
      const m = patch.modules[note >> 8];
      e.presetParam(m.id, DEFS[m.type].params[note & 255].name, (ch ?? 0) / 65536);
    }
    else e.transport(kind === 'run');
  }
  seg(END);
  const st = new Float32Array(END * 2);
  for (let i = 0; i < END; i++) {
    st[2 * i] = l[i];
    st[2 * i + 1] = r[i];
  }
  const f = slug(name);
  const cpu = cpuEstimate(patch).use;
  if (cpu > 1) console.log(`${name}: estimated at ${Math.round(cpu * 100)} % of the FM-1's CPU (a correctness kit, not a real-time one)`);
  writeFileSync(new URL(`${f}.m1p`, OUT), bins[name] ?? encodePatch(patch, true, counted.has(name) ? COUNTED : slim.has(name) ? SLIM : 0));
  // the parameter values, signal buffers, module copies, modules and the order and Output tables' bytes the editor's budget
  // counts (patchbin.ts poolUse, linesOf), which eng_load must take exactly (host_test checks): the FM-1's memory is
  // counted from them (#649)
  if (!bins[name]) { const b = deviceBudget(patch); writeFileSync(new URL(`${f}.par`, OUT), `${b.params} ${b.buffers} ${b.instances} ${b.lines.nodes} ${b.lines.tablesBytes} ${b.lines.scaledBytes}\n`); }
  writeFileSync(new URL(`${f}.f32`, OUT), new Uint8Array(st.buffer));
  writeFileSync(new URL(`${f}.ev`, OUT), evs.map(([fr, k, n, ch]) => (k === 'ppar' ? `${fr} ppar ${n >> 8} ${n & 255} ${ch}` : k === 'pmem' ? `${fr} pmem ${n}` : k === 'on' ? `${fr} on ${n} 127 ${ch ?? 1}` : k === 'von' ? `${fr} on ${n} ${ch ?? 127} 1` : k === 'off' ? `${fr} off ${n} ${ch ?? 1}` : k === 'kon' ? `${fr} kon ${n} 127` : k === 'bon' || k === 'boff' || k === 'koff' || k === 'cbon' || k === 'cboff' || k === 'arm' || k === 'arms' || k === 'pat' || k === 'song' || k === 'cin' || k === 'fill' || k === 'meter' || k === 'at' || k === 'mpe' || k === 'mrange' || k === 'vlev' || k === 'quant' ? `${fr} ${k} ${n}` : k === 'rec' || k === 'cc' || k === 'thon' || k === 'thoff' || k === 'armx' || k === 'mbend' || k === 'mpress' || k === 'mtimbre' || k === 'polyat' || k === 'side' || k === 'rmon' || k === 'rmoff' ? `${fr} ${k} ${n} ${ch}` : `${fr} ${k}`)).join('\n') + `\n${END} end\n`);
}
// (#1141) a stereo chain renders as its pair of mono chains, sample for sample (tools/golden.sh checks the C engine)
if (!process.env.GOLDEN_ONLY && !readFileSync(new URL('stereo-chain.f32', OUT)).equals(readFileSync(new URL('stereo-chain-pair.f32', OUT))))
  throw new Error('stereo-chain renders differently from stereo-chain-pair');
// (#1545) a preset load that changes nothing renders as no load, sample for sample (tools/golden.sh checks the C engine)
if (!process.env.GOLDEN_ONLY && !readFileSync(new URL('preset-same.f32', OUT)).equals(readFileSync(new URL('preset-same-ref.f32', OUT))))
  throw new Error('preset-same renders differently from preset-same-ref');
// (#1473) custom tables that list each bank's frames in order render as the banks, sample for sample (tools/golden.sh
// checks the C engine)
if (!process.env.GOLDEN_ONLY && !readFileSync(new URL('wavetable-same-builtin.f32', OUT)).equals(readFileSync(new URL('wavetable-same-custom.f32', OUT))))
  throw new Error('wavetable-same-custom renders differently from wavetable-same-builtin');
// protocol test input: upload of the acid kit, then a cutoff change on its filter
{
  const p = acid();
  const bin = encodePatch(p);
  const mod = p.modules.findIndex((m) => m.type === 'filter');
  const par = DEFS.filter.params.findIndex((x) => x.name === 'cutoff');
  const val = toQ16(900);
  const attVal = toQ16(-0.5);
  const frames = [...chunkFrames(bin, 50), commitFrame(bin), paramFrame(mod, par, val), attFrame(mod, 0, attVal)];
  writeFileSync(new URL('proto.syx', OUT), Buffer.concat(frames));
  // preset bank: the patch into slot 5 as '303 ACID', an erase of slot 7 and an info request for slot 5, then a slot
  // command with a wrong CRC (must be refused)
  const bad = Uint8Array.from(bin);
  const slotFrames = [...chunkFrames(bin, 90), slotFrame(5, '303 ACID', bin), slotInfoFrame(5), slotEraseFrame(7), ...chunkFrames(bad, 90), slotFrame(6, 'BAD', bad, 0x1234)];
  writeFileSync(new URL('proto-slot.syx', OUT), Buffer.concat(slotFrames));
  writeFileSync(new URL('proto.args', OUT), `${mod} ${par} ${val} ${mod} 0 ${attVal}\n`);
}
// sandbox mode: a SANDBOX page as the editor sends it, with the fields after the rows (1.8, D-468; proto_test checks
// every field the firmware parses; a minus sign arrives as '-')
writeFileSync(new URL('proto-sandbox.syx', OUT), sandboxFrame({
  patch: 'SOL 29N XL', device: 'Sol filter', page: 'FILTER 1/2', index: 2, count: 5,
  rows: [{ label: 'Cutoff', value: '2.40', unit: 'kHz', pos: 150 / 255, steps: 0 }, { label: 'Res', value: '\u221212', unit: 'dB', pos: 1, steps: 0 },
    { label: 'Wave', value: 'SAW', unit: '', pos: 0, steps: 4 }, null],
  place: { devices: 5, device: 2, groups: 3, group: 1, pages: 2, page: 0 }, tempo: 300, unsaved: true, armed: 0x80000005,
}));
console.log(process.env.GOLDEN_ONLY ? `golden vector for ${process.env.GOLDEN_ONLY} in build/golden/` : `golden vectors for ${Object.keys(tests).length} patches in build/golden/`);
