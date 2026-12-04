// SPDX-License-Identifier: GPL-3.0-only
// The module library: definitions (shared with the editor) and DSP implementations.

import { fixedDoes } from './controls';
import { ARP_MODES, ARP_RATE_CHOICES, ARP_RATES } from './arpeggiator';
import { HARM_EXT, HARM_RETRIG, HARM_SUS, HARM_TYPES, HARM_VOICING } from './harmonizer';
import { DRUM_ROWS, NOTE_NAMES, STEP_NOTE, STEP_VEL, STEPS_MAX, TRACK_NAME_MAX, type ModuleDef, type ParamDef, type PortDef } from './patch';
import { COND_FILL, COND_FIRST, COND_NEI, COND_NOT, COND_PRE, FLAM_DEFAULT, FLAM_MS, flamSamples, isDrone, MICRO_MAX, MICRO_STEPS, STEPS_RATE_HT, STEPS_RATE_PIN_MAX, STEPS_RATES, SWING_MAX, SWING_PIN_MAX, type SongEntry, type StepLock, type StepNote } from './track';
import WT from './wavetables.json';
import { shiftOf, WT_BUILTIN, WT_CUSTOM_MAX, WT_CUSTOM_NAMES, type WaveTable } from './wt-custom';
import { rateEnvelopeInit, rateEnvelopeProcess } from './rate-envelope';
import { rowMuted } from './row-mutes';
import { formatValue } from './labels';
import { DSP_TABLES, DX7_VOICE, dx7New, dx7Quiet, dx7Run, dx7SetVoice, type Dx7, type Dx7Io } from './dx7';
import { adpcmCode, adpcmNext, ENG_SR as SAMPLE_ENG_SR, pieceFirst, pieceOf, SAMPLE_MAX, STORED_SAMPLES, type AdpcmState, type StoredSample } from './adpcm';
import { DX7_INIT_VOICE } from './dx7-voice';
import { SPEAK_BYTES, SPEAK_PHRASES, SPEAK_TRACKS, speakBlock, speakInit, type SpeakState } from './speak';

export interface Voice {
  /** octaves relative to middle C (MIDI 60) */
  pitch: number;
  gate: number;
  velocity: number;
  /** A key press reached this allocator in the current block; independent of pitch selection. */
  keyTrig: boolean;
  /** this held voice is at the lowest/highest note currently assigned in its group */
  low: boolean;
  high: boolean;
  /** the allocator is in unison mode, independent of held keys */
  unison: boolean;
  /** a clock tick (24 per quarter note) falls in this block while the transport runs */
  clock: boolean;
  /** the transport runs (PLAY, MIDI Start / Stop): the Main module's run output */
  run: boolean;
  /** the clock's ticks in this block: the sample they fall on while the transport runs (-1: none; MIDI clock ticks all
   * fall on sample 0), the same whether or not it runs (`tickAt`: the clock always runs, D-358), how many, and the samples
   * per tick (from the tempo, or measured from MIDI clock) */
  tick: number;
  tickAt: number;
  ticks: number;
  /** 1 when this block's first tick is a start's tick 0 on MIDI clock, which steps Steps and Euclid nothing on (#870) */
  tickSkip?: number;
  /** the clock ticks into the song this block's start lands on (a MIDI Song Position, #596): Steps tracks take their
   * steps up to there without a sound (stepsFf); 0 or absent: from the top */
  ff?: number;
  tickLen: number;
  /** the FM-1's patch buttons held / switched on (bit i = PANEL_BUTTONS[i]): the Main module's button outputs */
  buttons: number;
  /** the performance controls, the same for every voice: pitch bend -1..1, mod wheel 0..1, channel aftertouch 0..1 */
  bend: number;
  mod: number;
  at: number;
  /** MPE (#1404, engine.ts mpe): the member bend on this part's note, octaves; absent or 0 without MPE. The Part's and Main's
   * pitch add it (Main's `at` stays channel aftertouch) */
  mpeBend?: number;
  /** the Part's `bend` (-1..1), `pressure` and `timbre` (0..1) outputs (engine.ts): with MPE, a member channel's note
   * follows its channel's pitch bend and CC 74, and the higher of its channel's pressure and channel aftertouch; any other
   * note the pitch bend, the higher of channel aftertouch and its key's poly aftertouch, and CC 74's rest (64 / 127).
   * Absent: those rest values */
  noteBend?: number;
  notePress?: number;
  noteTimbre?: number;
  /** MIDI CC 2, 64 and 65 as independent 0..1 patch controls */
  breath: number;
  sustain: number;
  foot: number;
  /** the part's number in its poly assembly (0 first) and how many parts it has (1 for the shared keyboard) */
  index: number;
  parts: number;
  /** 1 while the note began over a held one (a legato transition), 0 after a fresh start; kept until the next note */
  legato: number;
  /** the last pitch step of this voice in octaves, signed, kept until the next note */
  jump: number;
  /** the part's pitch flaw in octaves (its detune plus its drift's wander, PolyCfg.flaws): the Part module adds it; 0 outside */
  flaw: number;
  /** the engine's samples since the patch loaded, at this block's start (engine.c E.frames): the DX7's LFO phase, which every
   * copy shares as the DX7's one LFO */
  frames?: number;
}

/** the pitch bend range: +-2 semitones on the Main module's pitch output */
export const BEND_OCT = 2 / 12;

/** the FM-1's audio rate (its I2S clock, M-VAVE fm1_open FM1_AUDIO_HARDWARE_RATE; ENG_SR in engine.h). The engine runs at
 * any rate; the delay and reverb lines are fixed sample counts at this rate (as the firmware's) and scale with the rate. */
export const DEVICE_SR = 44118;

export interface Ctx {
  sr: number;
  n: number;
  inp: Record<string, Float32Array>;
  out: Record<string, Float32Array>;
  connected: Record<string, boolean>;
  /** the outputs something reads (a cable from it, a scope probe or a watch); a module may leave the others unwritten, as
   * engine.c does with an output on dummy_out. Absent: every output is read. */
  used?: Record<string, boolean>;
  p: Record<string, number>;
  voice: Voice;
  /** Display-only values after dedicated CV processing; never fed back into DSP parameters. */
  display?: Record<string, number>;
}

export interface ModuleImpl<S = any> {
  def: ModuleDef;
  init(sr: number): S;
  /** give a new instance its own random seed (engine.ts instSeed: module index and voice), for drift */
  seed?(st: S, seed: number): void;
  process(c: Ctx, st: S): void;
}

const audio = (name: string): PortDef => ({ name, kind: 'audio' });
const control = (name: string): PortDef => ({ name, kind: 'control' });
const gate = (name: string): PortDef => ({ name, kind: 'gate' });
/** the keyboard's held keys (Main -> Voice allocator): no signal a module reads, the allocator takes its notes through it */
const keys = (name: string): PortDef => ({ name, kind: 'keys' });
const param = (name: string, min: number, max: number, def: number, extra: Partial<ParamDef> = {}): ParamDef => ({
  name,
  min,
  max,
  default: def,
  ...extra,
});

/** where a filter's cutoff rests with a steady cv: cvamt octaves per unit (the editor clamps it to the range) */
const cutoffRest = (p: Record<string, number>, cv: number): number => (p.cutoff ?? 1000) * Math.pow(2, cv * (p.cvamt ?? 1));

const WAVES = ['sine', 'triangle', 'saw', 'square'];
const OSC_WAVES = [...WAVES, 'sharktooth', 'reverse saw'];
const C4 = 261.6255653;

/** the oscillators work out their phase increment exactly every INC_SPAN samples, a straight line in between (#461) */
export const INC_SPAN = 8;
const RAMPS: Float64Array[] = [];

/**
 * An oscillator's phase increment (cycles per sample, at most 0.45) at each sample of a block, in scratch buffer `k` (#461):
 * exact at every INC_SPAN-th sample, a straight line in between, so a moving pitch (vibrato) costs one power of two per
 * INC_SPAN samples. A span's line runs from the increment at its first sample toward the one at the next span's first
 * sample (the block's last sample for the last span). A pitch that does not move gives the exact increment throughout.
 * engine.c inc_ramp does the same. off: octaves added to the pitch.
 */
function incRamp(k: number, pitch: ArrayLike<number>, n: number, off: number, sr: number): Float64Array {
  let out = RAMPS[k];
  if (!out || out.length < n) out = RAMPS[k] = new Float64Array(Math.max(n, 128));
  const at = (p: number): number => Math.min((C4 * Math.pow(2, p + off)) / sr, 0.45);
  for (let i = 0; i < n; i += INC_SPAN) {
    const e = Math.min(i + INC_SPAN, n - 1);
    const a = at(pitch[i]);
    const d = pitch[e] === pitch[i] ? 0 : (at(pitch[e]) - a) / INC_SPAN;
    for (let j = 0, m = Math.min(INC_SPAN, n - i); j < m; j++) out[i + j] = a + d * j;
  }
  return out;
}

function polyBlep(t: number, dt: number): number {
  if (t < dt) {
    t /= dt;
    return t + t - t * t - 1;
  }
  if (t > 1 - dt) {
    t = (t - 1) / dt;
    return t * t + t + t + 1;
  }
  return 0;
}

const waveIdeal = (kind: number, phase: number, dt: number, pw: number): number => wave(kind, phase, dt, pw);
function wave(kind: number, phase: number, dt: number, pw = 0.5): number {
  switch (kind) {
    case 0:
      return Math.sin(2 * Math.PI * phase);
    case 1:
      return 4 * Math.abs(phase - Math.floor(phase + 0.5)) - 1;
    case 2:
      return 2 * phase - 1 - polyBlep(phase, dt);
    case 4: // ideal triangle/saw hybrid: both odd and even harmonics, softer than the saw alone
      return (wave(1, phase, dt) + wave(2, phase, dt)) / 2;
    case 5:
      return -wave(2, phase, dt);
    default: {
      let v = phase < pw ? 1 : -1;
      v += polyBlep(phase, dt);
      v -= polyBlep((phase + 1 - pw) % 1, dt);
      return v;
    }
  }
}

/**
 * The Oscillator's analog wave shape (#673, format 51): `analog` 0..1 scales the flaws of an analog VCO, 0 (the default) the
 * ideal waves above. Saw: the ramp charges like a capacitor from a slightly soft current source,
 * r = (1 - e^(-c phase)) / (1 - e^(-c)) with c = ANALOG_CURVE x analog, its mean taken out (AC coupled); at the reset the
 * wave dips ANALOG_DIP below its bottom for ANALOG_DIP_S. Band-limited: polyBLEP on both steps of the reset and the dip,
 * polyBLAMP on the ramp's corner at the reset (its slope changes by 2c). Triangle: the peak moves off centre (naive, as the
 * ideal triangle). Square: the pulse width moves. Sharktooth and reverse saw: from the curved saw (and the skewed triangle).
 * Sine: unchanged. Each part has its own fixed tolerances (its instance seed, engine.ts instSeed): the curve and the dip
 * +-ANALOG_TOL of theirs, the triangle's peak up to ANALOG_SKEW of a cycle, the pulse width up to ANALOG_PWO. engine.c
 * osc_ana the same in fixed point (the curve from a table, SAWC_T).
 */
export const ANALOG_CURVE = 0.35;
export const ANALOG_DIP = 0.12;
export const ANALOG_DIP_S = 25e-6;
export const ANALOG_TOL = 0.3;
export const ANALOG_SKEW = 0.03;
export const ANALOG_PWO = 0.015;
/** a part's four tolerances (curve, dip, triangle peak, pulse width), -1..1 from its instance seed (engine.c init_state) */
export const analogTol = (seed: number): number[] => [1, 2, 3, 4].map((j) => q15(hash32((seed ^ Math.imul(j, 0x85ebca6b)) >>> 0)) / 32768);
interface AnalogShape {
  /** the curve, its normalisation 1 / (1 - e^-c), the mean of 2 r - 1 */
  c: number;
  e: number;
  mean: number;
  /** the dip (of the full swing 2), the dip's length in samples, the triangle's peak (phase), the pulse width's offset */
  h: number;
  w: number;
  peak: number;
  pwo: number;
}
function analogShape(amt: number, tol: number[], sr: number): AnalogShape {
  const c = Math.max(1e-4, ANALOG_CURVE * amt * (1 + ANALOG_TOL * tol[0]));
  const e = 1 / (1 - Math.exp(-c));
  return { c, e, mean: 2 * (e - 1 / c) - 1, h: ANALOG_DIP * amt * (1 + ANALOG_TOL * tol[1]), w: ANALOG_DIP_S * sr,
    peak: 0.5 + ANALOG_SKEW * amt * tol[2], pwo: ANALOG_PWO * amt * tol[3] };
}
/** poly-BLAMP residual: the corner of a ramp whose slope changes by 1 per cycle at phase 0, scaled by dt */
function polyBlamp(t: number, dt: number): number {
  if (t < dt) {
    const x = 1 - t / dt;
    return (x * x * x) / 6;
  }
  if (t > 1 - dt) {
    const x = 1 - (1 - t) / dt;
    return (x * x * x) / 6;
  }
  return 0;
}
function analogSaw(phase: number, dt: number, a: AnalogShape): number {
  let v = 2 * (1 - Math.exp(-a.c * phase)) * a.e - 1 - a.mean;
  v -= (1 + a.h / 2) * polyBlep(phase, dt);
  v += 2 * a.c * dt * polyBlamp(phase, dt);
  const w = Math.min(0.25, a.w * dt); // the dip's length in phase
  if (phase < w) v -= a.h;
  v += (a.h / 2) * polyBlep((phase - w + 1) % 1, dt);
  return v;
}
function analogTri(phase: number, a: AnalogShape): number {
  const p = a.peak;
  return phase < p ? -1 + (2 * phase) / p : 1 - (2 * (phase - p)) / (1 - p);
}
/** the analog wave (kind as wave()) */
function waveAnalog(kind: number, phase: number, dt: number, pw: number, a: AnalogShape): number {
  switch (kind) {
    case 0:
      return Math.sin(2 * Math.PI * phase);
    case 1:
      return analogTri(phase, a);
    case 2:
      return analogSaw(phase, dt, a);
    case 4:
      return (analogTri(phase, a) + analogSaw(phase, dt, a)) / 2;
    case 5:
      return -analogSaw(phase, dt, a);
    default:
      return wave(3, phase, dt, Math.min(0.95, Math.max(0.05, pw + a.pwo)));
  }
}

/**
 * The FM-1 front panel as a module, the patch's only input: the voice that the 27 note keys and MIDI play
 * (pitch/gate/velocity; MIDI is handled by the firmware / the browser host, not by a module) and encoders 1-4 as 0..1 values. In the browser the panel is the module's own sliders; on the
 * device the encoders feed the same outputs.
 */
/**
 * The Random module's values, integer arithmetic so the firmware matches bit for bit (Q15 values -1..1).
 * hash32: a fixed random value of a key (lowbias32). A walk: every `hold` blocks it picks a new random target, each block
 * it moves 2 / hold of the way there (hold 256 at the default rate: a new target about every 0.7 s).
 */
export function hash32(x: number): number {
  x >>>= 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}
/** a hash as Q15 -1..1 */
export const q15 = (h: number): number => (h >>> 16) - 32768;
export interface Walk {
  seed: number;
  count: number;
  y: number;
  t: number;
}
const lcg = (s: number): number => (Math.imul(s, 1664525) + 1013904223) >>> 0;
export function walkInit(seed: number): Walk {
  const w: Walk = { seed: lcg(seed >>> 0), count: 0, y: 0, t: 0 };
  w.t = w.y = q15(w.seed);
  return w;
}
/** one block of a walk that retargets every `hold` blocks (1..65535) */
export function walkStep(w: Walk, hold: number): void {
  if (--w.count <= 0) {
    w.count = hold;
    w.seed = lcg(w.seed);
    w.t = q15(w.seed);
  }
  w.y += ((w.t - w.y) * Math.min(32768, Math.floor(65536 / hold))) >> 15;
}
/** blocks between a walk's targets at `rate` Hz (128-frame blocks; the firmware computes it the same way) */
export const walkHold = (sr: number, rate: number): number => Math.max(1, Math.min(65535, Math.round(sr / (128 * Math.max(0.01, rate)))));
/** the seed of a module instance: module index in the patch, part */
export const instSeed = (mod: number, v: number): number => Math.imul(mod * 8 + v + 1, 0x9e3779b9) >>> 0;
/** a Random module's fixed value (Q15) from its instance seed */
export const randomFixed = (seed: number): number => q15(hash32(seed >>> 0));
/** the seed of part v's drift walk in poly group g (engine.c group_seed) */
export const driftSeed = (g: number, v: number): number => Math.imul(0x51ed + g * 16 + v, 0x9e3779b9) >>> 0;
/** a part's pitch flaw, Q16 octaves: detune (cents) plus the drift walk (Q15) scaled by drift % (engine.c the same) */
export const flawQ16 = (detune: number, drift: number, walkY: number): number =>
  Math.trunc((detune * 65536) / 1200) + Math.trunc((walkY * drift * 1092) / 3276800); // 1092 = DRIFT_CENTS (20) / 1200 in Q16

export const LEGATO_MODES = ['auto', 'off', 'on'];
export const PRIORITIES = ['last', 'low', 'high'];
/** how a poly assembly hands notes to its parts (engine.ts allocate): the next part in turn, the lowest-numbered free
 * part, or a free part whose last note was the key (else the one free the longest) */
export const ASSIGN_MODES = ['rotate', 'lowest', 'reuse', 'reset'];
/**
 * A Voicing's `assign` or `unison` with a signal on its input of that name (#681): the input moves the setting by whole
 * choices, one a unit, rounded to the nearest (a gate steps it once; a Selector's values pick a choice), within the
 * setting's choices (assign 0..3, unison 0 off, 1 on, 2 share). Both engines read the input's first sample once a block,
 * after the block, so the next block's keys are handed out that way (engine.ts voicingCables, engine.c group_cables).
 */
export const voicingSetting = (base: number, cv: number, top: number): number => Math.min(top, Math.max(0, Math.round(base) + Math.floor(cv + 0.5)));

/** the FM-1 panel's buttons a patch owns (#57 decision 4), gate outputs of the Main module; the device keeps PRESET, PLAY,
 * SAVE, HOME and OCT- / OCT+. The knobs K1..K4 are no signals: they edit the rows of the device page in focus (pages.ts),
 * and the SELECT / ALGO encoders pick the device and the page. */
export const PANEL_BUTTONS = ['fx', 'scl', 'env', 'lfo', 'edit', 'glo', 'arp'];
/** a panel button's name on screen: SEL for `scl` (Felucca's table spells it SCL; the button reads SEL), else the id in capitals */
export const buttonLabel = (b: string): string => (b === 'scl' ? 'SEL' : b.toUpperCase());
/** what a fixed button does, for the dock and the button editor: its rows of the FM-1's controls table (controls.ts, #553) */
export const FIXED_DOES: Record<string, string> = { glo: fixedDoes('GLO'), scl: fixedDoes('SEL'), env: fixedDoes('ENV') };   // SEQ and REC: the device's step page (#83)
/** the Main module's tempo range (bpm) */
export const TEMPO_MIN = 20;
export const TEMPO_MAX = 300;

const fm1: ModuleImpl<null> = {
  def: {
    type: 'fm1',
    label: 'Main',
    // the one input: the morph position added to the `morph` parameter (block mean, one block late), so an LFO or a
    // sequencer can morph the patch; the engine reads it, not this module (engine.ts morphPosition)
    inputs: [control('morph')],
    // pitch / gate / vel: the shared keyboard (one note: the last held, legato); keys: the held keys for Voice allocators
    // (the keyboard's ribbon cable to a polysynth's CPU); clock: 24 ppqn while the transport runs; run: high while it runs
    outputs: [control('pitch'), gate('gate'), control('vel'), gate('clock'), control('bend'), control('mod'), control('at'), keys('keys'), gate('run'), ...PANEL_BUTTONS.map(gate), control('breath'), control('sustain'), control('foot')],
    params: [
      param('morph', 0, 1, 0, { step: 0.01, input: 'morph', rest: (p, cv) => (p.morph ?? 0) + cv }),
      // the patch's tempo: the engine's clock (24 ppqn) runs from it unless MIDI clock comes in; arpeggiators and the clock output follow it
      param('tempo', TEMPO_MIN, TEMPO_MAX, 120, { step: 1, unit: 'bpm' }),
    ],
  },
  init: () => null,
  process(c) {
    const p = c.voice.pitch + c.voice.bend * BEND_OCT; // the bend is already in the pitch (+-2 st)
    c.out.pitch.fill(c.voice.mpeBend ? p + c.voice.mpeBend : p, 0, c.n); // (MPE: and the sounding note's own bend, #1404)
    c.out.gate.fill(c.voice.gate, 0, c.n);
    c.out.vel.fill(c.voice.velocity, 0, c.n);
    c.out.bend.fill(c.voice.bend, 0, c.n); // the raw wheel, for other uses
    c.out.mod.fill(c.voice.mod, 0, c.n);
    c.out.at.fill(c.voice.at, 0, c.n);
    c.out.breath.fill(c.voice.breath, 0, c.n);
    c.out.sustain.fill(c.voice.sustain, 0, c.n);
    c.out.foot.fill(c.voice.foot, 0, c.n);
    c.out.keys.fill(c.voice.gate, 0, c.n); // 1 while a key is down (a scope shows it; the allocators take the keys themselves)
    // clock: 24 ppqn (the tempo, or MIDI clock) while the transport runs, a pulse of half a block per block that saw a tick
    const hi = c.voice.clock ? Math.ceil(c.n / 2) : 0;
    c.out.clock.fill(1, 0, hi);
    c.out.clock.fill(0, hi, c.n);
    c.out.run.fill(c.voice.run ? 1 : 0, 0, c.n);
    PANEL_BUTTONS.forEach((b, i) => c.out[b].fill((c.voice.buttons >> i) & 1, 0, c.n));
  },
};

/** operator feedback: fb = 1 moves the phase by pi radians per unit of the two-sample average of the raw wave (the DX7's level 7) */
const FB_RAD = Math.PI;
/** the 2x decimator of the FM oscillator: a polyphase half-band of four first-order allpass sections (two per path), Q16 like the
 *  firmware: flat to 0.22 fs_os (19.4 kHz), 41 dB down above 0.28 fs_os (24.7 kHz, what folds onto 19.4 kHz) */
const HB = [5376, 17567, 35764, 55599].map((q) => q / 65536);

interface OscState {
  phase: number;
  /** the previous sync sample: a rising edge (through 0.5) restarts the phase */
  s1: number;
  /** the last two raw wave values (feedback) and the previous pm sample (interpolation), only in FM mode */
  y1: number;
  y2: number;
  pm1: number;
  /** the decimator: the odd sub-sample waiting for the next frame and x1 / y1 of the four allpass sections */
  xb: number;
  ap: number[];
  /** the phases of unison voices 2..5 (voice 1 is `phase`), plain path only */
  ph: number[];
  /** the summed phase modulation of a block (oscPm), radians */
  pmc: Float32Array;
  /** this part's analog tolerances (analogTol) */
  tol: number[];
}

/** unison voice j of n: its detune in octaves, spread symmetrically from -detune to +detune cents */
const unisonOct = (j: number, n: number, detune: number): number => (n > 1 ? (detune * ((2 * j) / (n - 1) - 1)) / 1200 : 0);

/** the stack choices: the intervals (semitones) the copies cycle through, copy j at STACKS[k][j % length] */
export const STACK_NAMES = ['off', '+oct', '+5th', '+oct+5th', '-oct'];
export const STACKS = [[0], [0, 12], [0, 7], [0, 12, 19], [0, -12]];
export const OSC_COPIES = 5;


/**
 * the copy weights for unison with blend (b): the centre copy (the two middle ones for an even count) gets 1 - b, the
 * others b, normalised to a sum of 1; with one or two copies all are equal. b = 0.5 is the plain average.
 */
export function blendWeights(n: number, b: number): number[] {
  if (n <= 2) return Array(n).fill(1 / n);
  const centre = (j: number): boolean => (n % 2 ? j === (n - 1) / 2 : j === n / 2 - 1 || j === n / 2);
  const w = Array.from({ length: n }, (_, j) => (centre(j) ? 1 - b : b));
  const sum = w.reduce((a, x) => a + x, 0);
  return w.map((x) => x / sum);
}

/** one first-order allpass section of the decimator: y = a (x - y1) + x1 */
function allpass(s: number[], k: number, a: number, x: number): number {
  const y = a * (x - s[k + 1]) + s[k];
  s[k] = x;
  s[k + 1] = y;
  return y;
}

/** a phase modulation index: radians of phase per unit of the modulator's signal. An oscillator's signal swings by its
 * `level`, so the phase swings by level x pm radians. The card, a typed value and the FM-1's knobs reach PM_TOP; the
 * parameter inputs, macro ranges and the morph move over 0..8, as before the stretch (#518) */
export const PM_TOP = 16;
const PM_INDEX: Partial<ParamDef> = { step: 0.01, unit: 'rad', top: PM_TOP, grew: { since: 49, from: 8 } };

/**
 * The oscillator's phase modulation as one signal and its index (#518). With only `pm` patched (or nothing): its signal
 * and the `pm` index, as before. With `pm2`, `pm3` or `index` patched: the sum pm x in + pm2 x in2 + pm3 x in3 in
 * radians, times the `index` input when that is patched, with index 1 (engine.c m_osc the same). Index 0: no phase
 * modulation, the oscillator's plain path.
 */
function oscPm(c: Ctx, s: OscState): { pm: Float32Array; idx: number } {
  const i1 = c.connected.pm ? (c.p.pm ?? 0) : 0;
  if (!c.connected.pm2 && !c.connected.pm3 && !c.connected.index) return { pm: c.inp.pm, idx: i1 };
  const i2 = c.connected.pm2 ? (c.p.pm2 ?? 0) : 0, i3 = c.connected.pm3 ? (c.p.pm3 ?? 0) : 0;
  if (i1 <= 0 && i2 <= 0 && i3 <= 0) return { pm: c.inp.pm, idx: 0 };
  if (s.pmc.length < c.n) s.pmc = new Float32Array(c.n);
  const { pm, pm2, pm3, index } = c.inp, out = s.pmc, gain = c.connected.index;
  for (let i = 0; i < c.n; i++) {
    const r = i1 * pm[i] + i2 * pm2[i] + i3 * pm3[i];
    out[i] = gain ? r * index[i] : r;
  }
  return { pm: out, idx: 1 };
}

const osc: ModuleImpl<OscState> = {
  def: {
    type: 'osc',
    label: 'Oscillator',
    inputs: [control('pitch'), audio('pm'), gate('sync')],
    outputs: [audio('out')],
    params: [
      param('wave', 0, 3, 0, { step: 1, choices: OSC_WAVES, top: 5 }),
      param('pw', 0.05, 0.95, 0.5, { step: 0.01 }),
      param('coarse', -48, 48, 0, { step: 1, unit: 'st', pitch: 'semitones' }),
      param('fine', -100, 100, 0, { step: 1, unit: 'ct', pitch: 'cents' }),
      param('pm', 0, 8, 0, PM_INDEX),
      param('level', 0, 1, 0.8, { step: 0.01 }),
      param('fb', 0, 1, 0, { step: 0.01 }),
      param('unison', 1, 5, 1, { step: 1 }),
      param('detune', 0, 100, 10, { step: 1, unit: 'ct' }),
      param('blend', 0, 1, 0.5, { step: 0.01 }),
      param('stack', 0, 4, 0, { step: 1, choices: STACK_NAMES }),
      param('pm2', 0, 8, 0, { ...PM_INDEX, since: 49 }),
      param('pm3', 0, 8, 0, { ...PM_INDEX, since: 49 }),
      param('analog', 0, 1, 0, { step: 0.01, since: 51 }),
      param('phase', 0, 360, 0, { step: 1, unit: 'deg', since: 58 }),
    ],
  },
  init: () => ({ phase: 0, s1: 0, y1: 0, y2: 0, pm1: 0, xb: 0, ap: [0, 0, 0, 0, 0, 0, 0, 0], ph: [0, 0, 0, 0], pmc: new Float32Array(0), tol: [0, 0, 0, 0] }),
  seed(s, seed) {
    s.tol = analogTol(seed);
  },
  process(c, s) {
    const amt = Math.min(1, c.p.analog ?? 0);
    // the analog shape (#673): its waves in place of wave(); in FM mode at the doubled rate (the dip as long in time)
    const an = amt > 0 ? analogShape(amt, s.tol, c.sr) : undefined;
    const anFm = an && { ...an, w: an.w * 2 };
    const wave = an ? (k: number, ph: number, dt: number, pw: number): number => waveAnalog(k, ph, dt, pw, an) : waveIdeal;
    const waveFm = anFm ? (k: number, ph: number, dt: number, pw: number): number => waveAnalog(k, ph, dt, pw, anFm) : waveIdeal;
    const { pitch, sync } = c.inp;
    const pw = Math.min(0.95, Math.max(0.05, c.p.pw ?? 0.5));
    const base = (c.p.coarse ?? 0) / 12 + (c.p.fine ?? 0) / 1200;
    const kind = Math.round(c.p.wave ?? 0);
    const { pm, idx } = oscPm(c, s);
    const fb = c.p.fb ?? 0;
    const lvl = c.p.level ?? 1;
    const out = c.out.out;
    // where a sync edge restarts every copy's phase (#691): `phase` degrees into the cycle, 0 its start (as the LFO's)
    const ph0 = (c.p.phase ?? 0) / 360;
    if (idx <= 0 && fb <= 0) {
      // the plain oscillator: one wave per frame; unison: n detuned copies (phases s.phase, s.ph[0..n-2]) weighted by blend;
      // stack: the copies cycle through its intervals (at least one copy per interval)
      const stk = STACKS[Math.max(0, Math.min(STACKS.length - 1, Math.round(c.p.stack ?? 0)))];
      const nu = Math.min(OSC_COPIES, Math.max(stk.length, Math.max(1, Math.min(5, Math.round(c.p.unison ?? 1)))));
      const det = c.p.detune ?? 0;
      const off = Array.from({ length: nu }, (_, j) => unisonOct(j, nu, det) + stk[j % stk.length] / 12);
      const wt = blendWeights(nu, Math.min(1, Math.max(0, c.p.blend ?? 0.5)));
      const dts = off.map((o, j) => incRamp(j, pitch, c.n, base + o, c.sr));
      for (let i = 0; i < c.n; i++) {
        const rst = sync[i] >= 0.5 && s.s1 < 0.5;
        s.s1 = sync[i];
        if (nu === 1) {
          const dt = dts[0][i];
          if (rst) s.phase = ph0;
          s.phase += dt;
          if (s.phase >= 1) s.phase -= 1;
          out[i] = wave(kind, s.phase, dt, pw) * lvl;
          continue;
        }
        const dt0 = dts[0][i];
        if (rst) s.phase = ph0;
        s.phase += dt0;
        if (s.phase >= 1) s.phase -= 1;
        let y = wave(kind, s.phase, dt0, pw) * wt[0];
        for (let j = 1; j < nu; j++) {
          const dtj = dts[j][i];
          if (rst) s.ph[j - 1] = ph0;
          s.ph[j - 1] += dtj;
          if (s.ph[j - 1] >= 1) s.ph[j - 1] -= 1;
          y += wave(kind, s.ph[j - 1], dtj, pw) * wt[j];
        }
        out[i] = y * lvl;
      }
      s.y1 = s.y2 = s.pm1 = s.xb = 0;
      s.ap.fill(0);
      return;
    }
    // FM mode (phase modulation or feedback): two waves per frame, pm interpolated between frames, then the half-band
    // decimator, so sidebands up to the old sample rate are filtered out instead of folding back
    const K = 1 / (2 * Math.PI);
    const dts = incRamp(0, pitch, c.n, base, c.sr);
    for (let i = 0; i < c.n; i++) {
      const dt = dts[i] / 2;
      if (sync[i] >= 0.5 && s.s1 < 0.5) s.phase = ph0;
      s.s1 = sync[i];
      const pmNow = idx > 0 ? pm[i] : 0;
      const pmMid = (s.pm1 + pmNow) / 2;
      s.pm1 = pmNow;
      let ya = 0;
      for (let sub = 0; sub < 2; sub++) {
        s.phase += dt;
        if (s.phase >= 1) s.phase -= 1;
        let ph = s.phase + (idx * (sub ? pmNow : pmMid) + fb * FB_RAD * (s.y1 + s.y2) * 0.5) * K;
        ph -= Math.floor(ph);
        const y = waveFm(kind, ph, dt, pw);
        s.y2 = s.y1;
        s.y1 = y;
        if (sub) {
          // path 0 takes the even sub-sample, path 1 the odd one of the previous frame (the z^-1 of the half-band)
          const p0 = allpass(s.ap, 4, HB[2], allpass(s.ap, 0, HB[0], ya));
          const p1 = allpass(s.ap, 6, HB[3], allpass(s.ap, 2, HB[1], s.xb));
          s.xb = y;
          out[i] = (p0 + p1) * 0.5 * lvl;
        } else ya = y;
      }
    }
  },
};

/** Note lengths of the synced delay, shortest first (the time knob steps through them): name and length in quarter notes = num / den. */
export const DELAY_DIVS: { name: string; num: number; den: number }[] = [
  { name: '1/16T', num: 1, den: 6 },
  { name: '1/16', num: 1, den: 4 },
  { name: '1/8T', num: 1, den: 3 },
  { name: '1/16.', num: 3, den: 8 },
  { name: '1/8', num: 1, den: 2 },
  { name: '1/8.', num: 3, den: 4 },
  { name: '1/4', num: 1, den: 1 },
  { name: '3/8', num: 3, den: 2 },
  { name: '1/2', num: 2, den: 1 },
  { name: '5/8', num: 5, den: 2 },
  { name: '1/1', num: 4, den: 1 },
];
/** the clock input is the Main module's clock: 24 pulses per quarter note */
export const DELAY_CLK_PPQN = 24;

/** the delay's time knob, ms: modulation and macro ranges span DELAY_TIME_MIN..DELAY_TIME_MAX (the FM-1's range before
 * the length row); its base reaches DELAY_REACH_MAX (ParamDef.browserMax: on the A side the FM-1 plays it too, a morph
 * B side past DELAY_TIME_MAX is the browser's, patchbin.ts browserOnly). The time plays up to the Delay's length times its
 * rate's k (half of it with ping-pong): delayReach */
export const DELAY_TIME_MIN = 1;
export const DELAY_TIME_MAX = 700;
/** synced, the time knob's note lengths stay spread over DELAY_TIME_MIN..DELAY_SYNC_TOP ms (the FM-1's range before #273), so a
 * stored synced delay keeps its note length; a time past it picks the longest (export-defs: defs.h DELAY_SYNC_TOP) */
export const DELAY_SYNC_TOP = 520;
/** the Delay's `length` row (format 50, D-375): the most time its line holds, ms. Ping-pong splits the line into its two
 * sides, so each reaches half the length. A Delay of an older patch reads DELAY_LENGTH_DEFAULT, the line every Delay had
 * before the row. The FM-1 sizes the line when the patch loads (engine.c dly_samples): no input, macro range, morph,
 * P-lock or knob moves the length while the patch plays (ParamDef.fixed) */
export const DELAY_LENGTH_MIN = 10;
/** the longest length: what one Delay's line can take of the FM-1's memory arena (#649) in a patch of a Main, the Delay and
 * an Output: 3.8 s, a line of 335,420 bytes of the arena's 338,740 (patchbin.ts ARENA). Every other module, line and voice
 * takes from the same arena, and the editor's length row stops at what is left (delayRoom). A length past
 * DELAY_LENGTH_GREW needs format 51 (1.10's longest was 1.9 s). */
export const DELAY_LENGTH_MAX = 3800;
export const DELAY_LENGTH_GREW = 1900;
export const DELAY_LENGTH_DEFAULT = 700;
/** the longest time a Delay plays, ms: the longest length at the lowest rate (#659: RATE 11k holds four times its length) */
export const DELAY_REACH_MAX = DELAY_LENGTH_MAX * 4;
/** a length's line, samples at DEVICE_SR: its samples rounded up to an even count (ping-pong halves it) and 60 more, so a
 * time of the whole length still fits (700 ms: 30944, the line every Delay had before the length row; engine.c
 * dly_samples) */
export const delayLine = (ms: number): number => {
  const l = Math.min(DELAY_LENGTH_MAX, Math.max(DELAY_LENGTH_MIN, Math.round(ms)));
  return 2 * Math.floor((l * DEVICE_SR + 1999) / 2000) + 60;
};

/** which note length the time knob selects when the delay is synced: its range split into DELAY_DIVS.length steps */
export function delayDivIndex(time: number, tmin: number, tmax: number): number {
  return Math.max(0, Math.min(DELAY_DIVS.length - 1, Math.round(((time - tmin) / (tmax - tmin)) * (DELAY_DIVS.length - 1))));
}

/** the LFO's waves: random (#518, format 49) is a smooth random, a new target each cycle reached along an S-curve */
export const LFO_WAVES = [...WAVES, 'S&H', 'random'];
/** the LFO's random wave (LFO_WAVES) */
export const LFO_RANDOM = 5;
/** the S-curve the random wave takes from one value to the next over a cycle: 3x^2 - 2x^3, flat at both ends (engine.c
 * lfo_smooth, on the phase's top 16 bits) */
export const lfoSmooth = (x: number): number => x * x * (3 - 2 * x);

/** the extra note lengths of the synced delay (its `note` row; 0 `time`: the time knob picks from DELAY_DIVS), in quarter
 * notes = num / den. Appended to, never reordered (a patch stores the index). */
export const DELAY_NOTES: { name: string; num: number; den: number }[] = [
  { name: 'time', num: 0, den: 1 },
  { name: '1/32', num: 1, den: 8 },
  { name: '1/2T', num: 4, den: 3 },
  { name: '1/2.', num: 3, den: 1 },
  { name: '1/1T', num: 8, den: 3 },
  { name: '1/1.', num: 6, den: 1 },
];
/** the delay's `swell`: the feedback times 198 / 95 (0.95 becomes 1.98, the Model:Cycles' most), the loop through delayClip */
export const DELAY_SWELL_NUM = 198;
export const DELAY_SWELL_DEN = 95;
/** the soft clip in the swelling delay's loop: x - 4/27 x^3, flat at +-1 from |x| = 1.5 (engine.c dly_soft the same) */
export const delayClip = (x: number): number => (x >= 1.5 ? 1 : x <= -1.5 ? -1 : x - (4 / 27) * x * x * x);

/** the Delay's `rate` (#659, format 51): the rate its line holds the sound at, the FM-1's own (44.1 kHz) and a half and a
 * quarter of it. The same line then holds two or four times as much time, and keeps frequencies up to a half or a quarter
 * as high. Appended to, never reordered (a patch stores the index). */
export const DELAY_RATES = ['44k', '22k', '11k'];
/** the samples a line sample stands for at rate step r (DELAY_RATES): 1, 2, 4 */
export const delayRateK = (r: number): number => 1 << Math.max(0, Math.min(DELAY_RATES.length - 1, Math.round(r)));
/** the samples at a line's end that hold its filters' state at a lower rate or with Tape on (engine.c the same words: the
 * rate's low pass in words 0..7, Tape's in 8..14): the line is that much shorter there */
export const DELAY_TAIL = 48;
/** the low pass in front of a lower rate's line: 4-pole Butterworth (two sections of these Q), its corner 0.4 of the line's
 * rate (8.8 kHz at 22k, 4.4 kHz at 11k), in Hz at DEVICE_SR so the browser filters alike */
export const DELAY_AA_Q = [0.5411961, 1.3065630];
export const DELAY_AA_CORNER = 0.4;
/** a section's coefficients at sample rate sr for rate step k (2 or 4): b0 (b1 = 2 b0, b2 = b0), a1, a2 */
export const delayAaCoefs = (sr: number, k: number): number[][] =>
  DELAY_AA_Q.map((q) => {
    const kk = Math.tan((Math.PI * DELAY_AA_CORNER * DEVICE_SR) / (k * sr)), n = 1 / (1 + kk / q + kk * kk);
    return [kk * kk * n, 2 * (kk * kk - 1) * n, (1 - kk / q + kk * kk) * n];
  });

/** Tape (#660): the gentle low pass and high pass in the feedback loop (one pole each, Hz), so each repeat loses some
 * highs and lows; the loop runs through delayClip */
export const DELAY_TAPE_LP = 4000;
export const DELAY_TAPE_HP = 80;
/** a one-pole's coefficient for a corner of `hz` at a line written every k samples at sample rate sr */
export const delayTapePole = (hz: number, sr: number, k: number): number => 1 - Math.exp((-2 * Math.PI * hz * k) / sr);
/** Tape's wow and flutter: two sines in the read position, their rates (Hz) and their depths at the `wow` row's top (ms
 * either way of the time) */
export const DELAY_WOW_HZ = 0.6;
export const DELAY_FLUTTER_HZ = 6.7;
export const DELAY_WOW_MS = 1;
export const DELAY_FLUTTER_MS = 0.1;
/** an accumulator's increment for `hz`, u32 turns a sample (engine.c the same, from defs.h at DEVICE_SR) */
export const turnInc = (hz: number, sr: number): number => Math.round((hz * 2 ** 32) / sr);
/** a depth in ms as 1/256 samples at sr */
export const delayDepth8 = (ms: number, sr: number): number => Math.round((ms / 1000) * sr * 256);
/** Tape's playback heads (#660): at 1x, 2x and 3x the time; the HEADS row picks these (bit j: head j + 1). Appended to,
 * never reordered. The heads sound together at 1 / n each, into the output and the feedback. */
export const DELAY_HEADS = ['1', '2', '3', '1+2', '1+3', '2+3', '1+2+3'];
export const DELAY_HEAD_MASK = [1, 2, 4, 3, 5, 6, 7];
/** 1 / n of the heads sounding, Q16 (engine.c the same table) */
export const DELAY_HEAD_GAIN = [0, 65536, 32768, 21845];

/** the top of the LFO's wide range, Hz (55 before #518) */
export const LFO_WIDE_MAX = 80;
/** the free LFO's rate ranges: the `rate` row times LFO_RANGE_K (slow 0.0008..1.6 Hz, fast 0.04..80 Hz) */
export const LFO_RANGES = ['norm', 'slow', 'fast', 'wide'];
export const LFO_RANGE_K = [1, 1 / 25, 2, 1];
/** the free rate as the LFO runs it: the `rate` row times its range's factor (slow / 25, fast x 2; the card and the FM-1's
 * page show this, pages_ui.c stretched), the knob keeps the row's own range */
const lfoRateText = (v: number, p: Record<string, number>): string => {
  const r = Math.round(p.range ?? 0);
  const f = formatValue(v * (r === 1 || r === 2 ? LFO_RANGE_K[r] : 1), 'Hz', false);
  return `${f.num} ${f.unit}`;
};
/** the synced LFO's speed against its note length: ÷8 makes a cycle 8 times as long, x8 an eighth as long (a 1/16 triplet
 * x8 is half a clock tick). The length is multiplied by num / den. Appended to, never reordered. */
export const LFO_MULTS: { name: string; num: number; den: number }[] = [
  { name: '/8', num: 8, den: 1 },
  { name: '/4', num: 4, den: 1 },
  { name: '/2', num: 2, den: 1 },
  { name: 'x1', num: 1, den: 1 },
  { name: 'x2', num: 1, den: 2 },
  { name: 'x4', num: 1, den: 4 },
  { name: 'x8', num: 1, den: 8 },
];
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
/**
 * #806: the LFO, the ADSR's and the envelopes' falling segments and the exp glide work out their curve on the last
 * sample of every CTL samples of the block and draw a line to it (engine.c ENG_CTL). A gate edge inside the stretch, or a
 * moving glide input, runs it per sample.
 */
export const CTL = 16;
/** out[at .. at + j - 1]: a line from w0 (the last stretch's value) to w1, the last sample exactly w1 */
function ctlRamp(out: Float32Array, at: number, w0: number, w1: number, j: number): void {
  for (let m = 0; m < j; m++) out[at + m] = w0 + ((w1 - w0) * (m + 1)) / j;
}
/** 1 - (1 - k)^CTL: CTL steps of v += k (t - v) as one */
const ctlRate = (k: number): number => 1 - Math.pow(1 - k, CTL);
/**
 * A synced LFO's cycle against the 24 ppqn clock (engine.c m_lfo the same): per8 = 8 x the clock ticks per cycle (a whole
 * number for every length and speed); snap = the ticks between restarts, where a whole number of cycles ends on a tick;
 * cycles = the cycles per snap; num / den = the length in quarter notes. A length of whole ticks snaps every cycle
 * (cycles 1), as before the speeds came.
 */
export function lfoSyncCycle(div: number, mult: number): { per8: number; snap: number; cycles: number; num: number; den: number } {
  const d = DELAY_DIVS[Math.max(0, Math.min(DELAY_DIVS.length - 1, div))];
  const m = LFO_MULTS[Math.max(0, Math.min(LFO_MULTS.length - 1, mult))];
  const per8 = (192 * d.num * m.num) / (d.den * m.den);
  const g = gcd(per8, 8);
  return { per8, snap: per8 / g, cycles: 8 / g, num: d.num * m.num, den: d.den * m.den };
}
/** the LFO's `bpm` at its bottom, one under the 40 it had (shown TEMPO, #956; the one widening of an existing range against
 * D-429, ruled in D-1108: a `top` stretch must stay under 32 wide): a synced LFO runs on the engine's clock, not its clk
 * input or a bpm of its own (export-defs: defs.h LFO_TEMPO) */
export const LFO_TEMPO = 39;

interface LfoState {
  phase: number;
  seed: number;
  held: number;
  clkHi: boolean;
  rstHi: boolean;
  /** clk edges counted since the last snap (synced) */
  ticks: number;
  /** cycles ended since the last snap to the clock (synced, while the clock runs) */
  wraps: number;
  /** samples since the last clk edge, and the smoothed distance between edges (0 = none seen yet) */
  since: number;
  interval: number;
  /** the random wave: where its S-curve starts (its value when the cycle began) and its value at the last stretch's end */
  from: number;
  last: number;
  /** the output at the last stretch's end (#806), set (wok) at the first block from the wave where it starts */
  wl: number;
  wok: boolean;
}

/** A triangle's rise occupies `duty` of its cycle; at the ends it becomes a falling or rising saw. */
function lfoWave(kind: number, phase: number, dt: number, duty: number): number {
  if (kind !== 1 || duty === .5) return wave(kind, phase, dt, duty);
  if (duty === 0) return -wave(2, phase, dt);
  if (duty === 1) return wave(2, phase, dt);
  return phase < duty ? 2 * phase / duty - 1 : 1 - 2 * (phase - duty) / (1 - duty);
}

/**
 * LFO. `rate` in Hz times the `range` (slow / 25, fast x2), or `wide` from 0.0008 to LFO_WIDE_MAX (80) Hz in wide range. With `sync`, one cycle per note length `div` (as the delay)
 * at the `mult` speed (÷8 .. x8). The clk input is a 24 ppqn clock (the Main module's clock output): the cycle snaps to every
 * n-th edge (n = 24 x the note length in quarter notes; for a length that ends between ticks, to the first tick a whole
 * number of cycles ends on) and runs at the measured clock speed in between. Without a clock (none for half a second) it
 * runs at `bpm`. At `bpm` LFO_TEMPO (shown TEMPO) a synced LFO takes the engine's clock instead of its clk input: the
 * FM-1's tempo (global or the patch's) or MIDI clock, whether or not the transport runs (#956). A rising edge at reset
 * restarts the cycle. S&H draws a new value at every cycle start; random draws one
 * too and glides to it from where it is along an S-curve (lfoSmooth) over the cycle, so a reset or a snap never jumps it
 * (`phase` does not move S&H or random: their cycle starts are where the new values come). `phase` moves where
 * a cycle starts on the wave (90 degrees: a sine starts at its peak); `dir` back runs the wave backward (a saw falls).
 */
const lfo: ModuleImpl<LfoState> = {
  def: {
    type: 'lfo',
    label: 'LFO',
    inputs: [gate('clk'), gate('reset')],
    outputs: [control('out')],
    params: [
      param('wave', 0, 4, 0, { step: 1, choices: LFO_WAVES, top: LFO_RANDOM, grew: { since: 49, from: 4 } }),
      param('rate', 0.02, 40, 4, { unit: 'Hz', step: 0.01, log: true, altText: { when: 'range', text: lfoRateText } }),
      param('depth', 0, 1, 1, { step: 0.01 }),
      param('sync', 0, 1, 0, { step: 1, choices: ['free', 'tempo'], toggle: true }),
      param('div', 0, DELAY_DIVS.length - 1, 6, { step: 1, choices: DELAY_DIVS.map((d) => d.name) }),
      param('bpm', LFO_TEMPO, 300, 120, { step: 1, altText: { when: 'sync', text: (v) => (Math.round(v) <= LFO_TEMPO ? 'TEMPO' : String(Math.round(v))) } }),
      param('phase', 0, 360, 0, { step: 1, unit: 'deg', since: 35 }),
      param('range', 0, 2, 0, { step: 1, choices: LFO_RANGES, top: 3, since: 35 }),
      param('dir', 0, 1, 0, { step: 1, choices: ['fwd', 'back'], toggle: true, since: 35 }),
      param('mult', 0, LFO_MULTS.length - 1, 3, { step: 1, choices: LFO_MULTS.map((m) => m.name), since: 35 }),
      param('wide', 0.0008, LFO_WIDE_MAX, 4, { unit: 'Hz', step: 0.0001, log: true, since: 40, grew: { since: 49, from: 55 } }),
    ],
  },
  init: (sr) => ({ phase: 0, seed: 0x2545f491, held: 0, clkHi: false, rstHi: false, ticks: 0, wraps: 0, since: sr, interval: 0, from: 0, last: 0, wl: 0, wok: false }),
  process(c, s) {
    const kind = Math.round(c.p.wave ?? 0);
    // backward: the wave read at off - phase, which for these waves is -w(phase - off) (the triangle is the same both ways)
    const back = (c.p.dir ?? 0) >= 0.5;
    let duty = .5;
    if (c.connected.shape) {
      let sum = 0;
      for (let i = 0; i < c.n; i++) sum += c.inp.shape[i];
      duty = Math.max(0, Math.min(1, Math.trunc(sum * 65536 / c.n) / 65536));
    }
    if (back) duty = 1 - duty;
    const depth = (c.p.depth ?? 1) * (back && kind !== 1 ? -1 : 1);
    const off = ((c.p.phase ?? 0) / 360) * (back ? -1 : 1);
    const sync = (c.p.sync ?? 0) >= 0.5;
    // at TEMPO the engine's clock is the clk input: its ticks (counted whether or not the transport runs), at its tick length
    const tempo = sync && Math.round(c.p.bpm ?? 120) <= LFO_TEMPO;
    const cyc = lfoSyncCycle(Math.round(c.p.div ?? 6), Math.round(c.p.mult ?? 3));
    const perCycle = cyc.per8 / 8; // clock ticks per cycle
    const dtBpm = ((c.p.bpm ?? 120) * cyc.den) / (60 * cyc.num * c.sr);
    const range = Math.max(0, Math.min(LFO_RANGES.length - 1, Math.round(c.p.range ?? 0)));
    const dtFree = (range === 3 ? (c.p.wide ?? 4) : (c.p.rate ?? 1) * LFO_RANGE_K[range]) / c.sr;
    const newCycle = (): void => {
      // sample & hold: new random value (-1..1) at every cycle start; the random wave starts its S-curve where it is
      s.from = s.last;
      s.seed = (Math.imul(s.seed, 1664525) + 1013904223) >>> 0;
      s.held = s.seed / 0x80000000 - 1;
    };
    if (!s.wok) {
      // the first block: the ramp starts where the wave does (engine.c m_lfo)
      s.wok = true;
      const ph = off ? s.phase + off - Math.floor(s.phase + off) : s.phase;
      s.wl = (kind === LFO_RANDOM ? s.last : lfoWave(kind, ph, 0, duty)) * depth; // (no poly-BLEP)
    }
    for (let i = 0; i < c.n; i++) {
      const clk = tempo ? i === c.voice.tickAt : c.inp.clk[i] >= 0.5;
      const rst = c.inp.reset[i] >= 0.5;
      if (s.since < c.sr) s.since++;
      if (clk && !s.clkHi) {
        if (s.since >= c.sr / 2) s.interval = 0;
        else s.interval = s.interval > 0 ? s.interval + (s.since - s.interval) / 8 : s.since;
        s.since = 0;
        if (sync && (s.ticks += tempo ? c.voice.ticks : 1) >= cyc.snap) {
          s.ticks = tempo ? s.ticks % cyc.snap : 0; // (MIDI clock ticks can come several to a sample)
          s.wraps = 0;
          s.phase = 0;
          newCycle();
        }
      }
      s.clkHi = clk;
      if (rst && !s.rstHi) {
        s.phase = 0;
        s.ticks = 0;
        s.wraps = 0;
        newCycle();
      }
      s.rstHi = rst;
      const live = sync && (tempo || (s.interval > 0 && s.since < c.sr / 2));
      const dt = !sync ? dtFree : live ? 1 / (perCycle * (tempo ? c.voice.tickLen : s.interval)) : dtBpm;
      s.phase += dt;
      if (s.phase >= 1) {
        if (live && s.wraps + 1 >= cyc.cycles) s.phase = 1 - 1e-6; // wait for the clock's next snap
        else {
          s.phase -= 1;
          if (live) s.wraps++;
          newCycle();
        }
      }
      const ph = off ? s.phase + off - Math.floor(s.phase + off) : s.phase;
      if (kind === 3 || kind === 4) {
        // the square and S&H step: per sample, so a clock or gate taken from them keeps its edges (engine.c LFO_STEPS)
        c.out.out[i] = s.wl = (kind === 4 ? s.held : lfoWave(kind, ph, dt, duty)) * depth;
      } else if ((i & (CTL - 1)) === CTL - 1 || i + 1 === c.n) {
        // #806: a smooth wave at a stretch's end, its poly-BLEP spanning the stretch, and a line to it (engine.c m_lfo)
        const j = (i & (CTL - 1)) + 1;
        let w: number;
        if (kind === LFO_RANDOM) w = s.last = s.from + (s.held - s.from) * lfoSmooth(s.phase);
        else w = lfoWave(kind, ph, dt * j, duty);
        w *= depth;
        ctlRamp(c.out.out, i + 1 - j, s.wl, w, j);
        s.wl = w;
      }
      c.out.pulse[i] = wave(3, ph, dt, duty) * (c.p.depth ?? 1) * (back ? -1 : 1);
    }
  },
};

const noise: ModuleImpl<{ seed: number; y: number }> = {
  def: { type: 'noise', label: 'Noise', inputs: [], outputs: [audio('out')], params: [param('level', 0, 1, 0.5, { step: 0.01 }), param('color', 0, 1, 0, { step: 0.01 })] },
  init: () => ({ seed: 0x1234567, y: 0 }),
  process(c, s) {
    const lvl = c.p.level ?? 1;
    const k = Math.pow(2, -5 * (c.p.color ?? 0));
    for (let i = 0; i < c.n; i++) {
      s.seed = (Math.imul(s.seed, 1664525) + 1013904223) >>> 0;
      s.y += k * ((s.seed / 0x80000000) - 1 - s.y);
      c.out.out[i] = s.y * lvl;
    }
  },
};

const constant: ModuleImpl<null> = {
  def: { type: 'const', label: 'Offset', inputs: [], outputs: [control('out')], params: [param('value', -4, 4, 0, { step: 0.01 })] },
  init: () => null,
  process(c) {
    c.out.out.fill(c.p.value ?? 0, 0, c.n);
  },
};

/** a performance value for a device page (what Main's knobs K1..K4 were before they became edit bindings): its one row is
 * turned like any other, its output carries it to pins and inputs */
const macro: ModuleImpl<null> = {
  def: { type: 'macro', label: 'Macro', inputs: [], outputs: [control('out')], params: [param('value', 0, 1, 0.5, { step: 0.01 })] },
  init: () => null,
  process(c) {
    c.out.out.fill(c.p.value ?? 0, 0, c.n);
  },
};

const scale: ModuleImpl<null> = {
  def: {
    type: 'scale',
    label: 'Attenuverter',
    inputs: [control('in')],
    outputs: [control('out')],
    params: [param('gain', -4, 4, 1, { step: 0.01 }), param('offset', -4, 4, 0, { step: 0.01 })],
  },
  init: () => null,
  process(c) {
    for (let i = 0; i < c.n; i++) c.out.out[i] = c.inp.in[i] * (c.p.gain ?? 1) + (c.p.offset ?? 0);
  },
};

/** the ADSR's `long`: decay and release times this (decay up to 12 s, release up to 19.2 s; the Juno-106's reach 12 s) */
export const ADSR_LONG = 2.4;
/** a decay or release time as `long` plays it, for the card ("12 s") */
const longTime = (v: number): string => {
  const t = v * ADSR_LONG;
  return t < 1 ? `${Math.round(t * 1000)} ms` : `${t < 10 ? t.toFixed(2) : t.toFixed(1)} s`;
};

interface AdsrState {
  stage: 0 | 1 | 2 | 3 | 4; // idle, attack, decay, sustain, release
  v: number;
  prev: number;
}

const adsr: ModuleImpl<AdsrState> = {
  def: {
    type: 'adsr',
    label: 'ADSR',
    inputs: [gate('gate')],
    outputs: [control('env')],
    params: [
      param('a', 0.001, 5, 0.01, { unit: 's', step: 0.001, log: true }),
      param('d', 0.001, 5, 0.2, { unit: 's', step: 0.001, log: true, altText: { when: 'long', text: longTime } }),
      param('s', 0, 1, 0.6, { step: 0.01 }),
      param('r', 0.001, 8, 0.3, { unit: 's', step: 0.001, log: true, altText: { when: 'long', text: longTime } }),
      param('long', 0, 1, 0, { step: 1, choices: ['off', 'on'], toggle: true, since: 35 }),
      // ADS (the Oberheim SEM's envelopes, D-745): the release falls at the decay's time, `r` unused (format 57)
      param('ads', 0, 1, 0, { step: 1, choices: ['off', 'on'], toggle: true, since: 57 }),
    ],
    views: [param('view', 0, 0, 0, { screen: true })],
  },
  init: () => ({ stage: 0, v: 0, prev: 0 }),
  process(c, s) {
    const rate = (t: number) => 1 - Math.exp(-4.6 / Math.max(t * c.sr, 1)); // reaches ~99% in t seconds
    const k = (c.p.long ?? 0) >= 0.5 ? ADSR_LONG : 1;
    const ad = rate((c.p.d ?? 0.2) * k);
    const ar = (c.p.ads ?? 0) >= 0.5 ? ad : rate((c.p.r ?? 0.3) * k);
    const aInc = 1 / Math.max((c.p.a ?? 0.01) * c.sr, 1);
    const sus = c.p.s ?? 0.6;
    const adK = ctlRate(ad), arK = ctlRate(ar);
    const gate = c.inp.gate, hold = c.inp.hold;
    for (let i = 0; i < c.n; i++) {
      const g = gate[i] > 0.5 ? 1 : 0;
      if (g && !s.prev) s.stage = 1;
      // Hold defers release without hiding the gate's next rising edge. It cannot start an idle envelope
      // or freeze a release already in progress.
      else if (!g && s.stage !== 0 && s.stage !== 4 && (hold?.[i] ?? 0) <= 0.5) s.stage = 4;
      s.prev = g;
      // #806: a decay or release stretch at once (engine.c m_adsr), when no edge comes inside it and the stage goes on
      // past its end
      if ((s.stage === 2 || s.stage === 4) && (i & (CTL - 1)) === 0 && i + CTL <= c.n) {
        let j = 1;
        if (s.stage === 2) while (j < CTL && (gate[i + j] > 0.5 ? 1 : 0) === g && (g || (hold?.[i + j] ?? 0) > 0.5)) j++;
        else while (j < CTL && (gate[i + j] > 0.5 ? 1 : 0) === g) j++;
        if (j === CTL) {
          const v1 = s.stage === 2 ? s.v + (sus - s.v) * adK : s.v - s.v * arK;
          if (s.stage === 2 ? Math.abs(v1 - sus) >= 1e-4 : v1 >= 1e-4) {
            ctlRamp(c.out.env, i, s.v, v1, CTL);
            s.v = v1;
            i += CTL - 1;
            continue;
          }
        }
      }
      switch (s.stage) {
        case 1:
          s.v += aInc;
          if (s.v >= 1) {
            s.v = 1;
            s.stage = 2;
          }
          break;
        case 2:
          s.v += (sus - s.v) * ad;
          if (Math.abs(s.v - sus) < 1e-4) s.stage = 3;
          break;
        case 3:
          s.v = sus;
          break;
        case 4:
          s.v -= s.v * ar;
          if (s.v < 1e-4) {
            s.v = 0;
            s.stage = 0;
          }
          break;
      }
      c.out.env[i] = s.v;
    }
  },
};

const vca: ModuleImpl<null> = {
  def: {
    type: 'vca',
    label: 'VCA',
    stereo: true,
    inputs: [audio('in'), control('cv')],
    outputs: [audio('out')],
    params: [param('gain', 0, 2, 1, { step: 0.01, input: 'cv', rest: (p, cv) => cv * (p.gain ?? 1) })],
  },
  init: () => null,
  // an unplugged cv is silence (the buffer is zero): a VCA with no control is closed, as on a modular
  process(c) {
    let cv = 0;
    for (let i = 0; i < c.n; i++) {
      cv = c.inp.cv[i];
      c.out.out[i] = c.inp.in[i] * cv * (c.p.gain ?? 1);
    }
    if (c.display) c.display.gain = cv * (c.p.gain ?? 1);
  },
};

/** the Multimode filter's self-oscillation (its `osc` parameter, on): from this `res` up, the damping falls by FILTER_OSC_K
 * per unit of res past it (below 0 from about res 0.95, where the oscillation starts) and grows with FILTER_OSC_GAIN per
 * unit past it times the band-pass state squared (held to +-FILTER_OSC_CLIP): about 0.5 peak on lp12 at res 1, at any cutoff.
 * A filter at rest starts from a band-pass state of FILTER_OSC_SEED. engine.c reads these from defs.h. */
export const FILTER_OSC_FROM = 0.85;
export const FILTER_OSC_K = 1.19;
export const FILTER_OSC_GAIN = 5.6;
export const FILTER_OSC_CLIP = 2;
export const FILTER_OSC_SEED = 1 / 1024;
/** the Multimode filter's drive (#670, its `drive` parameter above 0): the resonance feedback r bp (r = 1.98 res) passes
 * the Ladder's soft clip sat(v) = v - v^3 / 6.75 (+-1 from |v| = 1.5) at drive times the signal's level, read from the
 * band-pass state as the self-oscillation reads it. What the clip takes off the feedback comes back as damping: the
 * damping k grows by r (1 - sat(a) / a), a = drive r |bp| held to FILTER_DRIVE_TOP (r a^2 / 6.75 below the knee, no
 * division there). The outputs stay at the input's scale, so a quiet signal plays as with drive off and a loud one has
 * its resonance squashed. engine.c reads these from defs.h. */
export const FILTER_DRIVE_KNEE = 1.5;
export const FILTER_DRIVE_TOP = 64;
/** the damping the drive adds for a = drive r |bp| (already held to FILTER_DRIVE_TOP), per unit of r: 1 - sat(a) / a */
export const filterDriveLoss = (a: number): number => (a >= FILTER_DRIVE_KNEE ? 1 - 1 / a : (a * a) / 6.75);

/** state variable filter, two stages: stage 1 (12 dB) gives lp12 / bp / hp (and hp6, a resonant 6 dB high pass, appended), stage 2 takes lp12 and adds the other 12 dB (lp24) */
const filter: ModuleImpl<{ ic1: number; ic2: number; jc1: number; jc2: number }> = {
  def: {
    type: 'filter',
    label: 'Multimode filter',
    stereo: true,
    inputs: [audio('in'), control('cv'), control('morph')],
    outputs: [audio('lp24'), audio('lp12'), audio('bp'), audio('hp'), audio('mix'), audio('notch'), audio('peak'), audio('ap')],
    params: [
      param('cutoff', 20, 16000, 1200, { unit: 'Hz', step: 1, log: true, bend: true, input: 'cv', rest: cutoffRest }),
      param('res', 0, 1, 0.2, { step: 0.01 }),
      param('cvamt', 0, 4, 1, { unit: 'oct', step: 0.01 }),
      param('track', 0, 1, 0, { step: 1, choices: ['off', 'on'], toggle: true }),
      param('morph', 0, 1, 0, { step: 0.01, input: 'morph', rest: (p, cv) => (p.morph ?? 0) + cv }),
      param('osc', 0, 1, 0, { step: 1, choices: ['off', 'on'], toggle: true, since: 47 }),
      // #670: the drive into a soft clip inside the resonance loop; 0 = off (a linear filter, as before 1.11)
      param('drive', 0, 8, 0, { step: 0.01, since: 51 }),
    ],
  },
  init: () => ({ ic1: 0, ic2: 0, jc1: 0, jc2: 0 }),
  process(c, s) {
    const res = c.p.res ?? 0;
    // self-oscillation (osc on, res past FILTER_OSC_FROM): the damping k goes below 0 near the top (the loop gains),
    // and grows with the band pass's square (k + gam b^2, b the stage 1 band-pass state held to +-FILTER_OSC_CLIP): a
    // bounded sine-like oscillation at the cutoff whose level does not depend on the cutoff (a Van der Pol oscillator).
    // From silence a small kick starts it. Below FILTER_OSC_FROM, or off, the filter is unchanged.
    const over = (c.p.osc ?? 0) >= 0.5 ? Math.max(0, res - FILTER_OSC_FROM) : 0;
    const k0 = 2 - 1.98 * res - FILTER_OSC_K * over, gam = FILTER_OSC_GAIN * over;
    let k = k0;
    if (over > 0 && s.ic1 === 0 && s.ic2 === 0) s.ic1 = FILTER_OSC_SEED;
    // drive (#670): a = drive r |bp|, the clip's level; a filter without resonance (r = 0) has nothing to clip
    const r = 1.98 * res, dr = (c.p.drive ?? 0) * r;
    const drv = dr > 0;
    const k2 = Math.SQRT2; // stage 2 is damped (Q 0.7): the resonance peak comes from stage 1 alone
    const tr = (c.p.track ?? 0) >= 0.5 ? c.voice.pitch : 0; // keyboard tracking: the cutoff follows the played pitch 1 octave per octave (C4 = the cutoff as set)
    let fc = c.p.cutoff ?? 1000, m = c.p.morph ?? 0;
    let g = 0;
    for (let i = 0; i < c.n; i++) {
      // #787: the cutoff (and its coefficients) follows the cv every 4th sample of the block, as engine.c filter_run
      if ((i & 3) === 0) {
        fc = Math.min((c.p.cutoff ?? 1000) * Math.pow(2, c.inp.cv[i] * (c.p.cvamt ?? 1) + tr), c.sr * 0.45);
        g = Math.tan((Math.PI * fc) / c.sr);
      }
      if (over > 0) {
        const b = Math.min(FILTER_OSC_CLIP, Math.max(-FILTER_OSC_CLIP, s.ic1));
        k = k0 + gam * b * b;
      }
      if (drv) k = (over > 0 ? k : k0) + r * filterDriveLoss(Math.min(FILTER_DRIVE_TOP, dr * Math.abs(s.ic1)));
      const a1 = 1 / (1 + g * (g + k));
      const a2 = g * a1;
      const a3 = g * a2;
      const v0 = c.inp.in[i];
      const v3 = v0 - s.ic2;
      const v1 = a1 * s.ic1 + a2 * v3;
      const v2 = s.ic2 + a2 * s.ic1 + a3 * v3;
      s.ic1 = 2 * v1 - s.ic1;
      s.ic2 = 2 * v2 - s.ic2;
      const kv1 = k * v1;
      const hp = v0 - kv1 - v2;
      const b1 = 1 / (1 + g * (g + k2));
      const b2 = g * b1;
      const b3 = g * b2;
      const w3 = v2 - s.jc2;
      const w1 = b1 * s.jc1 + b2 * w3;
      const w2 = s.jc2 + b2 * s.jc1 + b3 * w3;
      s.jc1 = 2 * w1 - s.jc1;
      s.jc2 = 2 * w2 - s.jc2;
      m = Math.min(1, Math.max(0, (c.p.morph ?? 0) + c.inp.morph[i]));
      c.out.lp12[i] = v2;
      c.out.bp[i] = v1;
      c.out.hp[i] = hp;
      c.out.lp24[i] = w2;
      c.out.mix[i] = w2 + (hp - w2) * m; // morph 0 = 24 dB low pass, 1 = high pass
      c.out.notch[i] = v0 - kv1; // = lp12 + hp: a null at the cutoff
      c.out.peak[i] = v2 - hp; // = lp12 - hp: a resonant bump at the cutoff over a flat response
      c.out.ap[i] = v0 - 2 * kv1; // = notch - k bp: flat magnitude, the phase turns through 360 degrees around the cutoff
      // hp + 2 bp: the high pass of the MS-20 filter (s^2 + 2s over the same resonant denominator; Stinchcombe, "A Study of
      // the Korg MS10 & MS20 Filters", section 7): 6 dB per octave below the cutoff, the resonance peak at it, flat above
      c.out.hp6[i] = hp + 2 * v1;
    }
    if (c.display) {
      c.display.cutoff = fc;
      c.display.morph = m;
    }
  },
};

/**
 * Ladder filter (four one-pole stages in a feedback loop, the Moog shape) with drive. Zero-delay feedback: the loop is
 * solved linearly (y4 = (G^4 x + S) / (1 + k G^4) with the stage states S), then the loop input u = sat(drive x - k y4)
 * runs through the four stages, so the saturator sits in the loop (self-oscillation at res 1 limits itself). sat is
 * v - v^3 / 6.75 up to |v| = 1.5 and +-1 beyond (slope 1 at 0, peak 1). The coefficients (G = g / (1 + g),
 * g = tan(pi fc / sr)) are computed once per block from the block mean of the cv input, cvamt and key tracking: cheaper
 * than the SVF's per-sample update, which the Filter module keeps for audio-rate cutoff modulation. Outputs: lp24 (stage
 * 4) and lp12 (stage 2). No resonance compensation: the passband drops with res as on the original.
 */
const ladder: ModuleImpl<{ s: Float64Array }> = {
  def: {
    type: 'ladder',
    label: 'Ladder',
    stereo: true,
    inputs: [audio('in'), control('cv')],
    outputs: [audio('lp24'), audio('lp12')],
    params: [
      param('cutoff', 20, 16000, 1200, { unit: 'Hz', step: 1, log: true, bend: true, input: 'cv', rest: cutoffRest }),
      param('res', 0, 1, 0.2, { step: 0.01 }),
      param('drive', 1, 8, 1, { step: 0.01, log: true }),
      param('cvamt', 0, 4, 1, { unit: 'oct', step: 0.01 }),
      param('track', 0, 1, 0, { step: 1, choices: ['off', 'on'], toggle: true }),
      // #671: the diode ladder (diodeLadder); off = the Moog ladder, as before 1.11
      param('diode', 0, 1, 0, { step: 1, choices: ['off', 'on'], toggle: true, since: 51 }),
      // #672: the soft clip at the input of stages 2, 3 and 4 too, not only at the loop's input; off = as before 1.11
      param('stsat', 0, 1, 0, { step: 1, choices: ['off', 'on'], toggle: true, since: 51 }),
    ],
  },
  init: () => ({ s: new Float64Array(4) }),
  process(c, st) {
    if ((c.p.diode ?? 0) >= 0.5) return diodeLadder(c, st.s);
    const s = st.s;
    const stsat = (c.p.stsat ?? 0) >= 0.5;
    const audio = !!c.connected.fm;
    let cvm = 0;
    for (let i = 0; i < c.n; i++) cvm += c.inp.cv[i];
    cvm /= c.n;
    const tr = (c.p.track ?? 0) >= 0.5 ? c.voice.pitch : 0;
    const k = 4 * (c.p.res ?? 0);
    const drive = c.p.drive ?? 1;
    let G = 0, G2 = 0, G3 = 0, G4 = 0, hG = 0, F = 0;
    for (let i = 0; i < c.n; i++) {
      if (i === 0 || (audio && c.inp.fm[i] !== c.inp.fm[i - 1])) {
        const cv = cvm + (audio ? c.inp.fm[i] : 0);
        const fc = Math.min((c.p.cutoff ?? 1000) * Math.pow(2, cv * (c.p.cvamt ?? 1) + tr), c.sr * .45);
        if (c.display) c.display.cutoff = fc;
        const g = Math.tan((Math.PI * fc) / c.sr);
        G = g / (1 + g);
        G2 = G * G; G3 = G2 * G; G4 = G3 * G; hG = 1 - G;
        F = 1 / (1 + k * G4);
      }
      const x = c.inp.in[i];
      const S = (G3 * s[0] + G2 * s[1] + G * s[2] + s[3]) * hG;
      const y4 = (G4 * x + S) * F;
      let u = drive * x - k * y4;
      u = u >= 1.5 ? 1 : u <= -1.5 ? -1 : u - (u * u * u) / 6.75;
      let y2 = 0;
      for (let j = 0; j < 4; j++) {
        if (stsat && j > 0) u = u >= 1.5 ? 1 : u <= -1.5 ? -1 : u - (u * u * u) / 6.75;
        const v = G * (u - s[j]);
        u = v + s[j];
        s[j] = u + v;
        if (j === 1) y2 = u;
      }
      c.out.lp24[i] = u;
      c.out.lp12[i] = y2;
    }
  },
};

/** the diode ladder's loop: the frequency (in units of the stage frequency w) where its phase reaches -180 degrees, and
 * the loop gain that self-oscillates there (1 / |H| at that frequency). engine.c reads them from defs.h. */
export const DIODE_W180 = 1.1952534;
export const DIODE_KCRIT = 18.388;

/**
 * The Ladder's diode mode (#671, `diode` on): the linearised diode ladder of the Roland TB-303 and the EMS VCS3, four
 * coupled stages with a capacitor between neighbouring nodes: y' = w (-M y + e1 u), M tri-diagonal [2 -1; -1 2 -1;
 * -1 2 -1; -1 1] (characteristic polynomial s^4 + 7 s^3 + 15 s^2 + 10 s + 1: unequal poles, about 14 dB per octave around
 * the cutoff, 18 an octave higher, 24 far above). Its phase reaches -180 degrees at w DIODE_W180, where the loop gain
 * DIODE_KCRIT self-oscillates: k = DIODE_KCRIT res, so res 1 is the edge, as 4 res is in the Moog mode. `cutoff` is the
 * resonance frequency, as in the Moog mode. Trapezoidal (zero-delay) integration: each sample solves (I + g M) y = z +
 * g e1 u, g = tan(pi fc / sr) / DIODE_W180 (fc held to 0.3 sr), by the tri-diagonal (Thomas) elimination whose factors
 * come once per block (and at each change of the audio-rate input fm, as in the Moog mode): pivots c0..c3, their
 * reciprocals iu, the multipliers m_i = g iu_(i-1). The loop is solved linearly (y4 = p3 + b3 u, p3 the states' share, b3
 * the loop input's), then the loop input u = sat((drive x - k p3) / (1 + k b3)) runs through the stages. No high pass in
 * the feedback: the loop's passband falls by 1 / (1 + k) with res, the diode ladder's bass loss, deeper than the Moog
 * mode's 1 / (1 + 4 res). The outputs make up the difference (DIODE_MAKEUP, after the loop, so the saturation is as
 * heard): their passband sits where the Moog mode's does at the same res, so the switch keeps a patch's level. Outputs:
 * lp24 (stage 4) and lp12 (stage 2). The four states are the Moog mode's (`s`). `stsat` does not apply here.
 */
export const diodeMakeup = (res: number): number => (1 + DIODE_KCRIT * res) / (1 + 4 * res);
interface DiodeCoef { g: number; m1: number; m2: number; m3: number; iu0: number; iu1: number; iu2: number; iu3: number; b3: number }
function diodeCoef(fc: number, sr: number): DiodeCoef {
  const g = Math.tan((Math.PI * Math.min(fc, sr * 0.3)) / sr) / DIODE_W180;
  const iu0 = 1 / (1 + 2 * g), m1 = g * iu0;
  const iu1 = 1 / (1 + 2 * g - g * m1), m2 = g * iu1;
  const iu2 = 1 / (1 + 2 * g - g * m2), m3 = g * iu2;
  const iu3 = 1 / (1 + g - g * m3);
  return { g, m1, m2, m3, iu0, iu1, iu2, iu3, b3: g * m1 * m2 * m3 * iu3 };
}
function diodeLadder(c: Ctx, z: Float64Array): void {
  const audio = !!c.connected.fm;
  let cvm = 0;
  for (let i = 0; i < c.n; i++) cvm += c.inp.cv[i];
  cvm /= c.n;
  const tr = (c.p.track ?? 0) >= 0.5 ? c.voice.pitch : 0;
  const k = DIODE_KCRIT * (c.p.res ?? 0), drive = c.p.drive ?? 1, mk = diodeMakeup(c.p.res ?? 0);
  let d: DiodeCoef = diodeCoef(1000, c.sr), F = 0;
  for (let i = 0; i < c.n; i++) {
    if (i === 0 || (audio && c.inp.fm[i] !== c.inp.fm[i - 1])) {
      const cv = cvm + (audio ? c.inp.fm[i] : 0);
      const fc = Math.min((c.p.cutoff ?? 1000) * Math.pow(2, cv * (c.p.cvamt ?? 1) + tr), c.sr * 0.45);
      if (c.display) c.display.cutoff = fc;
      d = diodeCoef(fc, c.sr);
      F = 1 / (1 + k * d.b3);
    }
    const p3 = (z[3] + d.m3 * (z[2] + d.m2 * (z[1] + d.m1 * z[0]))) * d.iu3;
    let u = (drive * c.inp.in[i] - k * p3) * F;
    u = u >= 1.5 ? 1 : u <= -1.5 ? -1 : u - (u * u * u) / 6.75;
    const e0 = z[0] + d.g * u, e1 = z[1] + d.m1 * e0, e2 = z[2] + d.m2 * e1, e3 = z[3] + d.m3 * e2;
    const y3 = e3 * d.iu3, y2 = (e2 + d.g * y3) * d.iu2, y1 = (e1 + d.g * y2) * d.iu1, y0 = (e0 + d.g * y1) * d.iu0;
    z[0] = 2 * y0 - z[0];
    z[1] = 2 * y1 - z[1];
    z[2] = 2 * y2 - z[2];
    z[3] = 2 * y3 - z[3];
    c.out.lp24[i] = y3 * mk;
    c.out.lp12[i] = y1 * mk;
  }
}

/** 20 log10(x) = DB_PER_OCT log2(x) */
const DB_PER_OCT = 6.0205999;

/** The Compressor's MIDI side (D-1273): what `sidemsg` names, 0..127 CC 0..127, 128..255 the notes C-1..G9; the channel,
 * message and hold a new Compressor listens for: CC 119 on channel 16 for 0.1 s, the factory sidechain's (D-1368) */
export const SIDE_MSGS = [...Array.from({ length: 128 }, (_, n) => `CC ${n}`), ...NOTE_NAMES.map((n) => `note ${n}`)];
export const SIDE_CHANNEL = 16;
export const SIDE_CC = 119;
export const SIDE_HOLD = 0.1;
/** the side messages that reached the engine since its last render, each (channel - 1) << 16 | message << 8 | value
 * (engine.ts sideMidi): set for a render's first block only, so every Compressor of the render hears them once */
export const DYN_SIDE: { ev: readonly number[] } = { ev: [] };

interface DynState { env: number; hold: number; lvl: number; side: Float32Array | null }
/**
 * Envelope follower and compressor. The detector is a peak follower of |side| (or of |in| when side is not connected): one
 * pole that reaches 99 % in `attack` on the way up and in `release` on the way down (the ADSR's rate formula). `env` outputs
 * it (0..1, a control). Above `thresh` (dB) the signal is compressed by `ratio`: gain = (thresh / env)^(1 - 1/ratio), in the
 * log domain, then `gain` dB of makeup. Below the threshold only the makeup applies.
 * With `sidesrc` at MIDI (format 73, D-1273) the detector hears MIDI instead of the side input: a message `sidemsg` (CC n,
 * or note n's Note On) on channel `sidech` with a value above 0 holds the detector's input at value / 127 for `hold`
 * seconds from the start of the next render, again from each one; a value of 0 or a Note Off does nothing. The side
 * input is left unread meanwhile (a cable into it stays).
 */
const dyn: ModuleImpl<DynState> = {
  def: {
    type: 'dyn',
    label: 'Compressor',
    stereo: true,
    inputs: [audio('in'), audio('side')],
    outputs: [audio('out'), control('env')],
    params: [
      param('thresh', -40, 0, -12, { unit: 'dB', step: 0.5 }),
      param('ratio', 1, 20, 4, { step: 0.1 }),
      param('attack', 0.001, 0.2, 0.01, { unit: 's', step: 0.001, log: true }),
      param('release', 0.01, 1, 0.1, { unit: 's', step: 0.01, log: true }),
      param('gain', 0, 24, 0, { unit: 'dB', step: 0.5 }),
      param('sidesrc', 0, 1, 0, { step: 1, choices: ['input', 'MIDI'], since: 73 }),
      param('sidech', 1, 16, SIDE_CHANNEL, { step: 1, since: 73 }),
      param('sidemsg', 0, 255, SIDE_CC, { step: 1, choices: SIDE_MSGS, since: 73 }),
      param('hold', 0.01, 1, SIDE_HOLD, { unit: 's', step: 0.01, log: true, since: 73 }),
    ],
  },
  init: () => ({ env: 0, hold: 0, lvl: 0, side: null }),
  process(c, s) {
    const ka = 1 - Math.exp(-4.6 / Math.max((c.p.attack ?? 0.01) * c.sr, 1));
    const kr = 1 - Math.exp(-4.6 / Math.max((c.p.release ?? 0.1) * c.sr, 1));
    const det = Math.round(c.p.sidesrc ?? 0) === 1 ? dynMidi(c, s) : c.connected.side ? c.inp.side : c.inp.in;
    const thrLog = (c.p.thresh ?? -12) / DB_PER_OCT;
    const thr = Math.pow(2, thrLog);
    const slope = 1 - 1 / Math.max(1, c.p.ratio ?? 4);
    const makeupLog = (c.p.gain ?? 0) / DB_PER_OCT;
    const makeup = Math.pow(2, makeupLog);
    for (let i = 0; i < c.n; i++) {
      const a = Math.abs(det[i]);
      s.env += (a > s.env ? ka : kr) * (a - s.env);
      const g = s.env > thr ? Math.pow(2, makeupLog - slope * (Math.log2(s.env) - thrLog)) : makeup;
      c.out.out[i] = c.inp.in[i] * g;
      c.out.env[i] = s.env;
    }
  },
};
/** the Compressor's detector input from MIDI (sidesrc MIDI, engine.c dyn_midi): a matching message of DYN_SIDE starts the
 * hold at value / 127 (the FM-1's Q16 step, value x 65536 / 127 rounded down) for `hold` seconds in whole samples */
function dynMidi(c: Ctx, s: DynState): Float32Array {
  const key = ((Math.min(16, Math.max(1, Math.round(c.p.sidech ?? SIDE_CHANNEL))) - 1) << 8) | Math.min(255, Math.max(0, Math.round(c.p.sidemsg ?? SIDE_CC)));
  for (const e of DYN_SIDE.ev)
    if (e >>> 8 === key && (e & 0x7f) > 0) {
      s.hold = Math.round((c.p.hold ?? SIDE_HOLD) * c.sr);
      s.lvl = Math.floor(((e & 0x7f) * 65536) / 127) / 65536;
    }
  if (!s.side || s.side.length < c.n) s.side = new Float32Array(Math.max(128, c.n));
  const d = s.side;
  for (let i = 0; i < c.n; i++) {
    d[i] = s.hold > 0 ? s.lvl : 0;
    if (s.hold > 0) s.hold--;
  }
  return d;
}

/** the Limiter's lookahead (#1019): its line holds this many samples (1.45 ms at the FM-1's rate), in chunks of
 * LIMIT_CHUNK whose loudest samples it keeps */
export const LIMIT_AHEAD = 64;
export const LIMIT_CHUNK = 16;
/** the Limiter's attack with lookahead: a one-pole that reaches 99.9 % of its step in LIMIT_AHEAD samples (engine.c LIMIT_KA) */
export const LIMIT_KA = 1 - Math.exp(-Math.log(1000) / LIMIT_AHEAD);

interface LimitState { line: Float32Array; w: number; cm: number; c: Float64Array; pm: number; g: number }

/**
 * Limiter (#1019): a peak limiter that keeps `out` within `ceiling` (dB below full scale). `gain` (dB) drives the input
 * first. With `ahead` on, the sound is delayed by LIMIT_AHEAD samples and the gain is worked out from the loudest sample
 * of a window that covers them (the line's chunks' peaks and the chunk being filled: up to LIMIT_CHUNK more), so the gain
 * has come down before a peak leaves the line: a one-pole that reaches 99.9 % of its step in the lookahead. With `ahead`
 * off, nothing is delayed and the gain drops at once to what the sample needs. The gain comes back up by `release` (99 %
 * in that time, the ADSR's rate formula). Last, a hard clip at the ceiling, so no sample ever passes it. `gr` outputs the
 * gain reduction, 1 − the gain (0 while nothing is limited).
 */
const limit: ModuleImpl<LimitState> = {
  def: {
    type: 'limit',
    label: 'Limiter',
    stereo: true,
    since: 62,
    inputs: [audio('in')],
    outputs: [audio('out'), control('gr')],
    params: [
      param('ceiling', -30, 0, -1, { unit: 'dB', step: 0.1 }),
      param('release', 0.01, 2, 0.1, { unit: 's', step: 0.01, log: true }),
      param('gain', 0, 24, 0, { unit: 'dB', step: 0.5 }),
      param('ahead', 0, 1, 1, { step: 1, choices: ['off', 'on'], toggle: true }),
    ],
  },
  init: () => ({ line: new Float32Array(LIMIT_AHEAD), w: 0, cm: 0, c: new Float64Array(LIMIT_AHEAD / LIMIT_CHUNK), pm: 0, g: 1 }),
  process(c, s) {
    const ceil = Math.pow(2, (c.p.ceiling ?? -1) / DB_PER_OCT);
    const drive = Math.pow(2, (c.p.gain ?? 0) / DB_PER_OCT);
    const kr = 1 - Math.exp(-4.6 / Math.max((c.p.release ?? 0.1) * c.sr, 1));
    const x = c.inp.in, o = c.out.out, gr = c.out.gr;
    let g = s.g;
    if ((c.p.ahead ?? 1) >= 0.5) {
      const line = s.line, ck = s.c;
      let w = s.w, cm = s.cm, pm = s.pm;
      for (let i = 0; i < c.n; i++) {
        const v = x[i] * drive, a = Math.abs(v);
        const y = line[w];
        line[w] = v;
        if (a > cm) cm = a;
        const m = cm > pm ? cm : pm;
        const t = m > ceil ? ceil / m : 1;
        g += (t < g ? LIMIT_KA : kr) * (t - g);
        o[i] = Math.max(-ceil, Math.min(ceil, y * g));
        gr[i] = 1 - g;
        if ((++w & (LIMIT_CHUNK - 1)) === 0) {        // a chunk filled: its peak replaces the one its samples overwrote
          ck[(w - 1) / LIMIT_CHUNK | 0] = cm;
          cm = 0;
          w &= LIMIT_AHEAD - 1;
          pm = Math.max(ck[0], ck[1], ck[2], ck[3]);
        }
      }
      s.w = w; s.cm = cm; s.pm = pm;
    } else {
      for (let i = 0; i < c.n; i++) {
        const v = x[i] * drive, a = Math.abs(v);
        const t = a > ceil ? ceil / a : 1;
        g = t < g ? t : g + kr * (t - g);
        o[i] = Math.max(-ceil, Math.min(ceil, v * g));
        gr[i] = 1 - g;
      }
    }
    s.g = g;
  },
};

// Euclid (#1018): ported from KITTEN RACK (https://github.com/BlackKittenDevices/kitten-rack, a GPL-3.0 fork of
// Matryoshka; its modules.ts euclid and engine.c m_euclid), with an accent and the engine's clock added.
/** Euclid's longest pattern, in steps */
export const EUCLID_STEPS_MAX = 32;
/** Euclid's rates on the engine's clock (nothing in `clock`) and their clock ticks a step (24 a quarter note): the
 *  Arpeggiator's tempo rates, its own list so that list can grow without moving these (engine.c EUCLID_RATE_TICKS) */
export const EUCLID_RATES = ['1/4', '1/4T', '1/8', '1/8T', '1/16', '1/16T', '1/32'];
export const EUCLID_RATE_TICKS = [24, 16, 12, 8, 6, 4, 3];
/** 0: a rest, 1: a hit, 2: an accented hit */
export function euclidStep(x: number, steps: number, hits: number, accent: number): number {
  if ((x * hits) % steps >= hits) return 0;
  return (Math.floor((x * hits) / steps) * accent) % hits < accent ? 2 : 1; // (the hit's index among the hits: floor(x hits / steps))
}
interface EuclidState { pos: number; hit: number; c1: number; r1: number; run: boolean; count: number; left: number }
/**
 * Euclid (#1018, ported from KITTEN RACK's euclid): `hits` spread as evenly as they go over `steps` (Bjorklund's
 * Euclidean rhythms: 3 over 8 is the tresillo x..x..x.), the pattern turned earlier by `rotate` steps. Step x (from the
 * pattern's start, rotate added) is a hit when x × hits mod steps < hits. `accent` spreads that many accents over the hits
 * the same way (hit k of the hits is accented when k × accent mod hits < accent), so the first hit is always one of them.
 * Each step: `trig` on a hit, `off` on a rest, `accent` on an accented hit. With a cable in `clock`, each rising edge is a
 * step and the outputs are up as long as the clock is, as in KITTEN RACK. With nothing in it, the module follows the
 * engine's clock while the transport runs, as Steps does: the first step when PLAY starts, then one each `rate` (its
 * EUCLID_RATE_TICKS of the 24 ppqn clock) on the sample its tick falls on, the outputs up for half a step. A rising edge
 * at `reset`: the next step is the first. engine.c m_euclid the same on integers.
 */
const euclid: ModuleImpl<EuclidState> = {
  def: {
    type: 'euclid',
    label: 'Euclid',
    since: 63,
    inputs: [gate('clock'), gate('reset')],
    outputs: [gate('trig'), gate('off'), gate('accent')],
    params: [
      param('steps', 1, EUCLID_STEPS_MAX, 8, { step: 1 }),
      param('hits', 0, EUCLID_STEPS_MAX, 3, { step: 1 }),
      param('rotate', 0, EUCLID_STEPS_MAX - 1, 0, { step: 1 }),
      param('accent', 0, EUCLID_STEPS_MAX, 0, { step: 1 }),
      param('rate', 0, EUCLID_RATES.length - 1, 4, { step: 1, choices: EUCLID_RATES }),
    ],
  },
  init: () => ({ pos: -1, hit: 0, c1: 0, r1: 0, run: false, count: 0, left: 0 }),
  process(c, s) {
    const steps = Math.min(EUCLID_STEPS_MAX, Math.max(1, Math.round(c.p.steps ?? 8)));
    const hits = Math.min(steps, Math.max(0, Math.round(c.p.hits ?? 3)));
    const rot = Math.min(EUCLID_STEPS_MAX - 1, Math.max(0, Math.round(c.p.rotate ?? 0)));
    const acc = Math.min(hits, Math.max(0, Math.round(c.p.accent ?? 0)));
    const rt = EUCLID_RATE_TICKS[Math.min(EUCLID_RATES.length - 1, Math.max(0, Math.round(c.p.rate ?? 4)))];
    const v = c.voice, ext = !!c.connected.clock, width = Math.max(1, (rt * v.tickLen) >> 1);
    const { clock, reset } = c.inp, { trig, off, accent } = c.out;
    for (let i = 0; i < c.n; i++) {
      if (reset[i] >= 0.5 && s.r1 < 0.5) s.pos = -1;
      s.r1 = reset[i];
      let adv = 0;
      if (ext) {
        if (clock[i] >= 0.5 && s.c1 < 0.5) adv = 1;
        s.c1 = clock[i];
      } else {
        if (i === 0 && v.run && !s.run) { // (PLAY: the first step now)
          s.count = 0;
          s.pos = -1;
          adv = 1;
        }
        if (i === v.tick) // (-1 while stopped; MIDI clock's ticks can come several to a sample)
          for (let t = v.tickSkip ?? 0; t < v.ticks; t++)
            if (++s.count >= rt) {
              s.count = 0;
              adv++;
            }
      }
      if (adv) {
        s.pos = (s.pos + adv) % steps;
        s.hit = euclidStep((s.pos + rot) % steps, steps, hits, acc);
        s.left = width;
      }
      let hi: boolean;
      if (ext) hi = clock[i] >= 0.5;
      else {
        hi = s.left > 0;
        if (hi) s.left--;
      }
      trig[i] = hi && s.hit ? 1 : 0;
      off[i] = hi && !s.hit ? 1 : 0;
      accent[i] = hi && s.hit === 2 ? 1 : 0;
    }
    s.run = v.run;
  },
};

// EQ (#1107): one band of a parametric equalizer, its curve matched to the analog one up to the top of the band.
/** the EQ's shapes, in the order of its `shape` choices */
export const EQ_SHAPES = ['low shelf', 'bell', 'high shelf', 'low pass', 'high pass', 'notch'];
/** the highest frequency the EQ works at, a fraction of the sample rate: its `freq` reaches 22 kHz, under that at the
 *  FM-1's 44,118 Hz; a slower rate holds it here */
export const EQ_TOP = 0.499;
/** the EQ's states and output are held to ±this, as the Multimode filter's (engine.c EQ_LIM) */
export const EQ_LIM = 1024;
/** a shelf's q is held to this: above it a shelf rings more than it shapes, and no second-order filter follows the
 *  analog curve's bump and dip near the top of the band */
export const EQ_SHELF_Q = 2;
/** a shelf's third matched level is where its zeros are, at most this (radians a sample: 0.7 pi, 15.4 kHz at the FM-1's
 *  rate); higher, the level there says little about the zeros */
export const EQ_SHELF_TOP = 0.7 * Math.PI;
/** the poles of a two-pole filter at wp (radians a sample) with damping z, mapped exactly (z = e^(s T), impulse
 *  invariance), as the trapezoidal state variable filter's cutoff g and damping k that have them (engine.c eq_poles) */
function eqPoles(wp: number, z: number): [number, number] {
  if (z < 1) {
    const e = Math.expm1(-z * wp), r = 1 + e, omr2 = -e * (1 + r);                // r = e^(-z wp), omr2 = 1 - r^2
    const th = wp * Math.sqrt(1 - z * z), s = Math.sin(th), h = Math.sin(th / 2);
    const nn = Math.sqrt(omr2 * omr2 + 4 * r * r * s * s);
    return [nn / ((1 + r) * (1 + r) - 4 * r * h * h), (2 * omr2) / nn];
  }
  const sq = Math.sqrt(z * z - 1), e1 = Math.expm1(-wp / (z + sq)), e2 = Math.expm1(-wp * (z + sq));   // (z - sq = 1 / (z + sq))
  const w1 = -e1 / (2 + e1), w2 = -e2 / (2 + e2), g = Math.sqrt(w1 * w2);
  return [g, (w1 + w2) / g];
}
/**
 * The EQ's filter for a shape (EQ_SHAPES index), freq (Hz), gain (dB), q at the sample rate sr: [g, k, mh, mb, ml], a
 * trapezoidal state variable filter (cutoff g, damping k) whose output is mh × its high pass + mb × its band pass + ml ×
 * its low pass. The analog curves are the Audio EQ Cookbook's (Robert Bristow-Johnson): a shelf's freq is the middle of
 * its slope (half the gain), a bell's its peak. A plain bilinear filter squeezes such a curve toward the top of the band
 * (cramping: a bell at 15 kHz comes out narrow, a high shelf falls short). Here the poles are the analog filter's,
 * mapped exactly (eqPoles), and the zeros are chosen so the curve's level equals the analog curve's at three places
 * (after Martin Vicanek, Matched Second Order Digital Filters, 2016): a bell at 0 Hz, at its peak and the peak's slope
 * (flat there); a shelf at 0 Hz, at the top of the band (Nyquist) and at its zeros' frequency (at most EQ_SHELF_TOP); a
 * low pass at 0 Hz and at freq with no zero at the top; a high pass at freq with both zeros at 0 Hz; a notch has both
 * zeros exactly at freq. A low shelf cut and a high shelf boost are the inverse of a boost and of a cut (their poles
 * would lie past the top of the band): worked out that way and turned over. Only the coefficients differ from a plain
 * filter, so the matching costs nothing a sample. engine.c eq_design the same in single-precision float.
 */
export function eqDesign(shape: number, freq: number, gain: number, q: number, sr: number): number[] {
  const w0 = (2 * Math.PI * Math.min(freq, EQ_TOP * sr)) / sr, shelf = shape === 0 || shape === 2;
  const inv = (shape === 0 && gain < 0) || (shape === 2 && gain > 0), qs = shelf ? Math.min(q, EQ_SHELF_Q) : q;
  const a = Math.pow(10, (inv ? -gain : gain) / 40), sa = Math.sqrt(a), a2 = a * a;
  let [g, k] = eqPoles(shape === 0 ? w0 / sa : shape === 2 ? w0 * sa : w0, shape === 1 ? 1 / (2 * a * q) : 1 / (2 * qs));
  const x = Math.tan(w0 / 2) / g, X = x * x, d0 = (1 - X) * (1 - X) + k * k * X;   // (|the poles' part|^2 at freq: d0)
  let mh: number, mb: number, ml: number;
  if (shape === 1) {                       // bell: 1 at 0 Hz, the gain (a2) and flat at freq
    const G2 = a2 * a2;                    // (the gain squared)
    ml = 1;
    mh = Math.sqrt(G2 + (1 - G2) / (X * X));
    mb = Math.sqrt(Math.max(0, G2 * (k * k - 2 * (1 - X)) + 2 * mh * (1 - mh * X)));
  } else if (shape === 3) {                // low pass: 1 at 0 Hz, q at freq, no zero at Nyquist
    ml = 1;
    mh = Math.sqrt(Math.max(0, (q * q * d0 - 1 - g * g * X) / (X * X + X / (g * g))));
    mb = g + mh / g;
  } else if (shape === 4) {                // high pass: both zeros at 0 Hz, q at freq
    ml = mb = 0;
    mh = (q * Math.sqrt(d0)) / X;
  } else if (shape === 5) {                // notch: both zeros at freq, 1 at 0 Hz
    ml = 1;
    mb = 0;
    mh = 1 / X;
  } else {                                 // shelves: the analog levels at 0 Hz, at Nyquist and where the zeros are
    const level = (W: number): number => {   // (|the analog curve|^2 at W x freq)
      const W2 = W * W, bw = (a * W2) / (qs * qs);
      return shape === 0 ? ((a2 - a * W2) ** 2 + a2 * bw) / ((1 - a * W2) ** 2 + bw) : ((a - a2 * W2) ** 2 + a2 * bw) / ((a - W2) ** 2 + bw);
    };
    const wm = Math.min(shape === 0 ? w0 * sa : w0 / sa, EQ_SHELF_TOP), xm = Math.tan(wm / 2) / g, Xm = xm * xm;
    ml = shape === 0 ? a2 : 1;
    mh = Math.sqrt(level(Math.PI / w0));
    mb = Math.sqrt(Math.max(0, (level(wm / w0) * ((1 - Xm) ** 2 + k * k * Xm) - (ml - mh * Xm) ** 2) / Xm));
  }
  if (inv) {                               // turned over: the zeros become the poles
    const s = Math.sqrt(ml / mh);
    [g, k, mh, mb, ml] = [g * s, mb / Math.sqrt(ml * mh), 1 / mh, (k * s) / ml, 1 / ml];
  }
  return [g, k, mh, mb, ml];
}
/** the EQ's six numbers a sample uses, from eqDesign: the state variable filter's a1, a2, a3 and the output's weights of
 *  the input, the band pass and the low pass */
export function eqCoefs([g, k, mh, mb, ml]: number[]): number[] {
  const a1 = 1 / (1 + g * (g + k));
  return [a1, g * a1, g * g * a1, mh, mb - k * mh, ml - mh];
}
interface EqState { s1: number; s2: number; c: Float64Array; d: Float64Array; t: number[]; key: number[] }
/**
 * EQ (#1107): one band of a parametric equalizer, in -> out. `freq` 10 Hz .. 22 kHz; `gain` ±18 dB for a shelf or a
 * bell; `q` 0.1 .. 10 (a bell's width, a filter's resonance, 0.707 flat, a shelf's knee up to EQ_SHELF_Q); `shape` low
 * shelf, bell, high shelf, low pass, high pass or notch. freq and gain come first, so the parameter inputs move them
 * (defaultMap) and the FM-1's first knobs turn them. Several in a row make a multiband EQ (the factory assembly `EQ`).
 * Its curve is matched to the analog one up to the top of the band (eqDesign), worked out only when a setting changes;
 * then the six numbers go from the old to the new ones in straight lines over the block, so turning a knob or
 * modulating a setting neither clicks nor zippers. engine.c m_eq the same in single-precision float.
 */
const eq: ModuleImpl<EqState> = {
  def: {
    type: 'eq',
    label: 'EQ',
    stereo: true,
    since: 64,
    inputs: [audio('in')],
    outputs: [audio('out')],
    params: [
      param('freq', 10, 22000, 1000, { unit: 'Hz', step: 0.1, log: true }),
      param('gain', -18, 18, 0, { unit: 'dB', step: 0.1 }),
      param('q', 0.1, 10, 0.707, { step: 0.001, log: true }),
      param('shape', 0, EQ_SHAPES.length - 1, 1, { step: 1, choices: EQ_SHAPES }),
    ],
  },
  init: () => ({ s1: 0, s2: 0, c: new Float64Array(6), d: new Float64Array(6), t: [], key: [] }),
  process(c, s) {
    const shape = Math.min(EQ_SHAPES.length - 1, Math.max(0, Math.round(c.p.shape ?? 1)));
    const freq = c.p.freq ?? 1000, gain = c.p.gain ?? 0, q = c.p.q ?? 0.707, n = c.n, k = s.key;
    const cf = s.c, d = s.d;
    let ramp = false;
    if (k[0] !== shape || k[1] !== freq || k[2] !== gain || k[3] !== q || k[4] !== c.sr) {
      const first = !k.length;
      s.key = [shape, freq, gain, q, c.sr];
      s.t = eqCoefs(eqDesign(shape, freq, gain, q, c.sr));
      if (first) cf.set(s.t);
      else {
        for (let j = 0; j < 6; j++) d[j] = (s.t[j] - cf[j]) / n;
        ramp = true;
      }
    }
    const x = c.inp.in, o = c.out.out;
    let s1 = s.s1, s2 = s.s2, [a1, a2, a3, c0, c1, c2] = cf;
    for (let i = 0; i < n; i++) {
      if (ramp) {
        a1 += d[0]; a2 += d[1]; a3 += d[2]; c0 += d[3]; c1 += d[4]; c2 += d[5];
      }
      const v0 = x[i], v3 = v0 - s2, v1 = a1 * s1 + a2 * v3, v2 = s2 + a2 * s1 + a3 * v3;
      s1 = Math.max(-EQ_LIM, Math.min(EQ_LIM, 2 * v1 - s1));
      s2 = Math.max(-EQ_LIM, Math.min(EQ_LIM, 2 * v2 - s2));
      o[i] = Math.max(-EQ_LIM, Math.min(EQ_LIM, c0 * v0 + c1 * v1 + c2 * v2));
    }
    if (ramp) cf.set(s.t);
    s.s1 = s1;
    s.s2 = s2;
  },
};

/** Note Out's note (0..127) when a patch leaves it alone: C1 (a kick's note). Its channel as made is SIDE_CHANNEL (16) and
 * its `send` CC, so as made it sends SIDE_CC on 16 (D-1368: MPE-safe; a note on 16 never takes a pad voice either) */
export const NOTE_OUT_NOTE = 36;
/** Note Out's velocity with nothing in `vel`; with `send` at CC, the value its rise sends with nothing in `vel` */
export const NOTE_OUT_VEL = 100;
export const NOTE_OUT_CC_VALUE = 127;
/**
 * Note Out: sends a MIDI note or control change from a gate, on the FM-1 only (for a sidechain across FM-1s: a host
 * forwards it to another FM-1, whose Compressor at SIDE = MIDI ducks on it). As made `send` is CC: CC `cc` on `channel`
 * (D-1368). At note, a rising `gate` (at 0.5, as every gate input) sends Note On `note` on
 * `channel` over USB, its velocity `vel` x 127 at that sample (1..127; nothing in vel: NOTE_OUT_VEL); a falling one sends
 * its Note Off. A note already on is turned off first; a patch change, a bypass or the transport stopping turns off what
 * it left on. At CC (as made) it sends control change `cc` instead: the rise its value from vel the same way
 * (nothing in vel: NOTE_OUT_CC_VALUE), the fall value 0, and what turns a note off sends value 0. engine.c m_nout reports
 * each message with its sample (eng_note_out), clock_out.h sends it when that sample sounds; MENU > MIDI OUT does not
 * apply (that is the panel's controls). It has no outputs. The browser's engines send no MIDI: here it does nothing. It
 * runs once (SHARED_TYPES): a gate from a poly voice reaches it summed.
 */
const nout: ModuleImpl<null> = {
  def: {
    type: 'nout',
    label: 'Note Out',
    since: 73,
    inputs: [gate('gate'), control('vel')],
    outputs: [],
    params: [
      param('channel', 1, 16, SIDE_CHANNEL, { step: 1 }),
      param('note', 0, 127, NOTE_OUT_NOTE, { step: 1, choices: NOTE_NAMES }),
      param('send', 0, 1, 1, { step: 1, choices: ['note', 'CC'] }),
      param('cc', 0, 127, SIDE_CC, { step: 1 }),
    ],
  },
  init: () => null,
  process() {
    /* the FM-1 only (engine.c m_nout) */
  },
};

/** Quantize one audio sample to a signed 16-bit word for bitwise operations. */
const xorWord = (x: number): number => Math.max(-32768, Math.min(32767, Math.floor(x * 32768)));

/** Arithmetic on a' = a·ka + off, b' = b·kb, including bitwise XOR of their signed 16-bit samples. */
const math: ModuleImpl<null> = {
  def: {
    type: 'math',
    label: 'Math',
    inputs: [control('a'), control('b')],
    outputs: [control('add'), control('sub'), control('mul'), control('min'), control('max'), control('abs'), gate('cmp'), audio('xor')],
    params: [param('ka', -4, 4, 1, { step: 0.01 }), param('kb', -4, 4, 1, { step: 0.01 }), param('off', -4, 4, 0, { step: 0.01 })],
  },
  init: () => null,
  process(c) {
    const ka = c.p.ka ?? 1, kb = c.p.kb ?? 1, off = c.p.off ?? 0;
    const o = c.out;
    for (let i = 0; i < c.n; i++) {
      const a = c.inp.a[i] * ka + off, b = c.inp.b[i] * kb;
      o.add[i] = a + b;
      o.sub[i] = a - b;
      o.mul[i] = a * b;
      o.min[i] = Math.min(a, b);
      o.max[i] = Math.max(a, b);
      o.abs[i] = Math.abs(a);
      o.cmp[i] = a > b ? 1 : 0;
      o.xor[i] = (xorWord(a) ^ xorWord(b)) / 32768;
    }
  },
};

/** gates from two inputs (high at or above `thresh`): and, or, xor, not (of a) */
const logic: ModuleImpl<null> = {
  def: {
    type: 'logic',
    label: 'Logic',
    inputs: [gate('a'), gate('b')],
    outputs: [gate('and'), gate('or'), gate('xor'), gate('not')],
    params: [param('thresh', 0.05, 0.95, 0.5, { step: 0.01 })],
  },
  init: () => null,
  process(c) {
    const t = c.p.thresh ?? 0.5;
    const o = c.out;
    for (let i = 0; i < c.n; i++) {
      const a = c.inp.a[i] >= t, b = c.inp.b[i] >= t;
      o.and[i] = a && b ? 1 : 0;
      o.or[i] = a || b ? 1 : 0;
      o.xor[i] = a !== b ? 1 : 0;
      o.not[i] = a ? 0 : 1;
    }
  },
};

/** the granular module's buffer: one second, and up to this many grains at once */
export const GRAIN_SECONDS = 1;
export const GRAIN_MAX = 8;
/** the grains' pitch (input plus slider) is clamped to this many octaves either way */
export const GRAIN_OCT = 4;
/** spray scatters a grain's start by up to this many seconds */
const GRAIN_SPRAY_S = 0.25;

interface Grain {
  /** start sample in the buffer, samples played so far, samples to play, read rate (samples per sample) */
  start: number;
  t: number;
  len: number;
  rate: number;
  left: number;
}
interface GrainState {
  buf: Float32Array;
  w: number;
  /** the spawn accumulator (grains per sample), the random seed, the previous trig sample */
  acc: number;
  seed: number;
  prev: number;
  g: Grain[];
}

/**
 * Granular: records its input into a one second buffer (freeze stops the recording) and plays up to GRAIN_MAX grains from
 * it. `density` grains per second start on their own (0 = none), a rising edge on `trig` starts one too. A grain reads
 * `size` seconds of the buffer, `position` back from the newest audio (0 = the newest, 1 = the oldest) plus a random
 * `spray` (up to 0.25 s), at the rate 2^(pitch in + pitch / 12) (the input in octaves like every pitch signal, C4 = 0 =
 * the recording's own pitch; the sum clamped to +-GRAIN_OCT octaves), under a Hann window, linearly interpolated; the
 * grains are summed (not normalised: density x size is the average overlap). out = in (1 - mix) + grains mix. Shared like the delay: one
 * instance per patch, one line on the FM-1.
 */
const grain: ModuleImpl<GrainState> = {
  def: {
    type: 'grain',
    label: 'Granular',
    inputs: [audio('in'), gate('trig')],
    outputs: [audio('out')],
    params: [
      param('position', 0, 1, 0.3, { step: 0.01 }),
      param('size', 0.01, 0.5, 0.08, { unit: 's', step: 0.001, log: true }),
      param('density', 0, 100, 20, { unit: 'Hz', step: 0.5 }),
      param('pitch', -24, 24, 0, { unit: 'st', step: 1, pitch: 'semitones' }),
      param('spray', 0, 1, 0.2, { step: 0.01 }),
      param('freeze', 0, 1, 0, { step: 1, choices: ['off', 'on'], toggle: true }),
      param('mix', 0, 1, 0.5, { step: 0.01 }),
    ],
  },
  init: (sr) => ({
    buf: new Float32Array(Math.round(sr * GRAIN_SECONDS)),
    w: 0,
    acc: 0,
    seed: 0x7f4a7c15,
    prev: 0,
    g: Array.from({ length: GRAIN_MAX }, () => ({ start: 0, t: 0, len: 0, rate: 1, left: 0 })),
  }),
  process(c, s) {
    const LEN = s.buf.length;
    const dinc = Math.floor(((c.p.density ?? 0) / c.sr) * 16777216) / 16777216; // grains per sample, in steps of 2^-24 like the firmware, so both spawn on the same samples
    // as engine.c: the input's first sample (Q16) plus the slider, not snapped to whole semitones (a pin or the morph glides)
    const oct = Math.round(c.inp.pitch[0] * 65536) / 65536 + Math.trunc(((c.p.pitch ?? 0) * 65536) / 12) / 65536;
    const rate = Math.pow(2, Math.max(-GRAIN_OCT, Math.min(GRAIN_OCT, oct)));
    let len = Math.max(1, Math.round((c.p.size ?? 0.08) * c.sr));
    let span = Math.floor(len * rate) + 1;
    if (span > LEN - 2) {
      len = Math.floor((LEN - 2) / rate);
      span = Math.floor(len * rate) + 1;
    }
    const avail = LEN - 1 - span;
    const position = c.p.position ?? 0;
    const sprayS = Math.floor((c.p.spray ?? 0) * Math.floor(GRAIN_SPRAY_S * c.sr)); // whole samples first, as the firmware's ENG_SR / 4
    const freeze = (c.p.freeze ?? 0) >= 0.5;
    const mix = c.p.mix ?? 0.5;
    const dry = 1 - mix;
    const spawn = (): void => {
      let g: Grain | undefined;
      for (const k of s.g) if (k.left === 0) { g = k; break; }
      s.seed = (Math.imul(s.seed, 1664525) + 1013904223) >>> 0;
      if (!g) return;
      const rnd = (s.seed >>> 8) / 16777216;
      let off = Math.floor(position * avail) + Math.floor(rnd * sprayS);
      if (off > avail) off = avail;
      const back = span + off;
      g.start = s.w >= back ? s.w - back : s.w + LEN - back;
      g.t = 0;
      g.len = len;
      g.rate = rate;
      g.left = len;
    };
    for (let i = 0; i < c.n; i++) {
      const x = c.inp.in[i];
      const tr = c.inp.trig[i];
      s.acc += dinc;
      if (s.acc >= 1) {
        s.acc -= 1;
        spawn();
      }
      if (tr >= 0.5 && s.prev < 0.5) spawn();
      s.prev = tr;
      let sum = 0;
      for (const g of s.g) {
        if (g.left === 0) continue;
        const rp = g.t * g.rate;
        let i0 = g.start + Math.floor(rp);
        if (i0 >= LEN) i0 -= LEN;
        const i1 = i0 + 1 === LEN ? 0 : i0 + 1;
        const fr = rp - Math.floor(rp);
        const v = s.buf[i0] + (s.buf[i1] - s.buf[i0]) * fr;
        const sn = Math.sin((Math.PI * g.t) / g.len);
        sum += v * sn * sn;
        g.t++;
        g.left--;
      }
      if (!freeze) {
        s.buf[s.w] = x;
        if (++s.w === LEN) s.w = 0;
      }
      c.out.out[i] = x * dry + sum * mix;
    }
  },
};

/**
 * Comb filter: a delay line of one period (pitch + coarse, like the string) with signed feedback and a one-pole damping
 * in the loop: y = in + fb lp(y[n - period]), clamped to +-2; out = in (1 - mix) + y mix. Positive feedback peaks at the
 * harmonics of the pitch, negative at the odd ones. Lowest note 40 Hz (the string's line length).
 */
const comb: ModuleImpl<{ buf: Float32Array; w: number; lp: number }> = {
  def: {
    type: 'comb',
    label: 'Comb filter',
    stereo: true,
    inputs: [audio('in'), control('pitch')],
    outputs: [audio('out')],
    params: [
      param('coarse', -24, 24, 0, { step: 1, unit: 'st', pitch: 'semitones' }),
      param('fb', -0.98, 0.98, 0.7, { step: 0.01 }),
      param('damp', 0, 1, 0.2, { step: 0.01 }),
      param('mix', 0, 1, 1, { step: 0.01 }),
    ],
  },
  init: (sr) => ({ buf: new Float32Array(Math.ceil(sr / STR_LOW) + 1), w: 0, lp: 0 }),
  process(c, s) {
    const len = s.buf.length;
    const f = C4 * Math.pow(2, c.inp.pitch[0] + (c.p.coarse ?? 0) / 12);
    const period = Math.min(len - 2, Math.max(2, c.sr / f));
    const cl = 1 - 0.9 * (c.p.damp ?? 0.2);
    const d = Math.max(1, period - (1 - cl) / cl);
    const di = Math.floor(d);
    const fr = d - di;
    const fb = c.p.fb ?? 0;
    const mix = c.p.mix ?? 1;
    for (let i = 0; i < c.n; i++) {
      const x = c.inp.in[i];
      const r0 = s.buf[(s.w - di + len) % len];
      const r1 = s.buf[(s.w - di - 1 + len) % len];
      s.lp += (r0 + (r1 - r0) * fr - s.lp) * cl;
      const y = Math.max(-2, Math.min(2, x + s.lp * fb));
      s.buf[s.w] = y;
      s.w = (s.w + 1) % len;
      c.out.out[i] = x * (1 - mix) + y * mix;
    }
  },
};

/** the modal resonator's partials: harmonic ratios and the ratios of a free bar, `struct` morphs between them */
const MODAL_N = 6;
const MODAL_BAR = [1, 2.756, 5.404, 8.933, 13.34, 18.64];

/**
 * Modal resonator: six resonators with poles r e^(+-j th) (impulse response a r^n sin((n + 1) th): the ring of an impulse
 * has the input's amplitude) at the ratios of the harmonics (struct 0) to a free bar (struct 1) of the pitch; `decay` is
 * the fundamental's time to -60 dB, partial i decays in decay / (1 + 2 damp i); the amplitudes a fall as
 * (0.3 + 0.7 bright)^i and are normalised to a sum of 1. Partials above 0.45 sr are left out. Each mode is a pair of
 * states (u, v) turned by th and shrunk by r every sample: u += (a / r) x; (u, v) <- r (u cos th - v sin th,
 * u sin th + v cos th); out = v (D-1109). A pitch change keeps a ring's level, and in the FM-1's engine (single-precision
 * float, D-1112) a ring ends at exactly zero (a two-pole recursion y = g x + c1 y1 - c2 y2 with rounded fixed-point
 * products holds a quiet ring for ever, #840).
 * The input and the states are held to +-8: excite it with short bursts (a pulse, a plucked string, a gated noise); a
 * steady input builds up to the clamp.
 */
const modal: ModuleImpl<{ u: Float64Array; v: Float64Array }> = {
  def: {
    type: 'modal',
    label: 'Resonator',
    stereo: true,
    inputs: [audio('in'), control('pitch')],
    outputs: [audio('out')],
    params: [
      param('coarse', -24, 24, 0, { step: 1, unit: 'st', pitch: 'semitones' }),
      param('decay', 0.05, 5, 1, { unit: 's', step: 0.01, log: true }),
      param('struct', 0, 1, 0, { step: 0.01 }),
      param('bright', 0, 1, 0.5, { step: 0.01 }),
      param('damp', 0, 1, 0.3, { step: 0.01 }),
    ],
  },
  init: () => ({ u: new Float64Array(MODAL_N), v: new Float64Array(MODAL_N) }),
  process(c, s) {
    const f0 = C4 * Math.pow(2, c.inp.pitch[0] + (c.p.coarse ?? 0) / 12);
    const st = c.p.struct ?? 0, damp = c.p.damp ?? 0.3, decay = c.p.decay ?? 1;
    const bw = 0.3 + 0.7 * (c.p.bright ?? 0.5);
    const b = new Float64Array(MODAL_N), rc = new Float64Array(MODAL_N), rs = new Float64Array(MODAL_N);
    let sum = 0, a = 1;
    const amp = new Float64Array(MODAL_N);
    for (let i = 0; i < MODAL_N; i++) {
      amp[i] = a;
      sum += a;
      a *= bw;
    }
    for (let i = 0; i < MODAL_N; i++) {
      const f = f0 * (i + 1 + st * (MODAL_BAR[i] - (i + 1)));
      if (f >= c.sr * 0.45) continue;
      const th = (2 * Math.PI * f) / c.sr;
      const r = Math.pow(2, -LOG2_1000 / ((decay / (1 + 2 * damp * i)) * c.sr));
      b[i] = r > 0 ? Math.min(1, amp[i] / sum / r) : 0;   // (below 0.73 at every setting)
      rc[i] = r * Math.cos(th);
      rs[i] = r * Math.sin(th);
    }
    for (let n = 0; n < c.n; n++) {
      const x = Math.max(-8, Math.min(8, c.inp.in[n]));
      let y = 0;
      for (let i = 0; i < MODAL_N; i++) {
        const u = s.u[i] + b[i] * x, v = s.v[i];
        s.u[i] = Math.max(-8, Math.min(8, rc[i] * u - rs[i] * v));
        s.v[i] = Math.max(-8, Math.min(8, rs[i] * u + rc[i] * v));
        y += s.v[i];
      }
      c.out.out[n] = y;
    }
  },
};

/** the Hilbert pair: two chains of four second-order allpasses y = a^2 (x + y2) - x2 whose outputs are 90 degrees apart
 *  (Olli Niemitalo's coefficients); chain A's output is delayed by one sample */
const HILBERT_A = [0.6923878, 0.9360654322959, 0.988229522686, 0.9987488452737];
const HILBERT_B = [0.4021921162426, 0.856171088242, 0.9722909545651, 0.9952884791278];

/** one chain, each section in the form w = x + a^2 w2, y = a^2 w - w2 (two states per section: s holds w1, w2) */
function hilbert(s: Float64Array, a: number[], x: number): number {
  for (let k = 0; k < 4; k++) {
    const o = 2 * k;
    const w = x + a[k] * a[k] * s[o + 1];
    x = a[k] * a[k] * w - s[o + 1];
    s[o + 1] = s[o];
    s[o] = w;
  }
  return x;
}

/**
 * Frequency shifter (single sideband): the Hilbert pair gives I (chain A, one sample late) and Q (chain B), a quadrature
 * oscillator at `shift` + cv x cvamt Hz (per block, from the block mean of cv) moves the whole spectrum: up = I cos + Q sin,
 * down = I cos - Q sin (with this Hilbert pair's sign convention); each output is in (1 - mix) + shifted mix. A negative
 * shift swaps the two. The `pm` input (format 70, #1337) adds pm x in radians to the oscillator's phase every sample, as the
 * Oscillator's `pm` does: with `shift` 0 Hz, up is the input phase modulated by + pm x in and down by - pm x in, every
 * partial with the same index (any signal as a phase modulation carrier).
 */
const shift: ModuleImpl<{ a: Float64Array; b: Float64Array; ia: number; phase: number }> = {
  def: {
    type: 'shift',
    label: 'Freq shifter',
    stereo: true,
    inputs: [audio('in'), control('cv')],
    outputs: [audio('up'), audio('down')],
    params: [
      param('shift', -1000, 1000, 100, { unit: 'Hz', step: 0.5, input: 'cv', rest: (p, cv) => (p.shift ?? 0) + cv * (p.cvamt ?? 0), pitch: 'held' }),
      param('cvamt', 0, 1000, 100, { unit: 'Hz', step: 1, pitch: 'held' }),
      param('mix', 0, 1, 1, { step: 0.01 }),
      param('pm', 0, 8, 0, { ...PM_INDEX, since: 70 }),
    ],
  },
  init: () => ({ a: new Float64Array(8), b: new Float64Array(8), ia: 0, phase: 0 }),
  process(c, s) {
    let cvm = 0;
    for (let i = 0; i < c.n; i++) cvm += c.inp.cv[i];
    cvm /= c.n;
    const hz = (c.p.shift ?? 0) + cvm * (c.p.cvamt ?? 0);
    if (c.display) c.display.shift = hz;
    const inc = hz / c.sr;
    const mix = c.p.mix ?? 1;
    const dry = 1 - mix;
    const idx = c.connected.pm ? (c.p.pm ?? 0) : 0;
    const pm = c.inp.pm;
    const K = 1 / (2 * Math.PI);
    for (let i = 0; i < c.n; i++) {
      const x = c.inp.in[i];
      const ya = hilbert(s.a, HILBERT_A, x);
      const I = s.ia;
      s.ia = ya;
      const Q = hilbert(s.b, HILBERT_B, x);
      let ph = s.phase;
      if (idx) {
        ph += idx * pm[i] * K;
        ph -= Math.floor(ph);
      }
      const co = Math.cos(2 * Math.PI * ph), si = Math.sin(2 * Math.PI * ph);
      s.phase += inc;
      s.phase -= Math.floor(s.phase);
      c.out.up[i] = x * dry + (I * co + Q * si) * mix;
      c.out.down[i] = x * dry + (I * co - Q * si) * mix;
    }
  },
};

const mixer: ModuleImpl<null> = {
  def: {
    type: 'mixer',
    label: 'Mixer 4',
    stereo: true,
    inputs: [audio('in1'), audio('in2'), audio('in3'), audio('in4')],
    thru: 'in1',
    outputs: [audio('out')],
    params: [1, 2, 3, 4].map((n) => param(`l${n}`, 0, 1, 0.7, { step: 0.01 })),
  },
  init: () => null,
  process(c) {
    for (let i = 0; i < c.n; i++) {
      c.out.out[i] =
        c.inp.in1[i] * (c.p.l1 ?? 0) + c.inp.in2[i] * (c.p.l2 ?? 0) + c.inp.in3[i] * (c.p.l3 ?? 0) + c.inp.in4[i] * (c.p.l4 ?? 0);
    }
  },
};

interface DelayState {
  buf: Float32Array;
  w: number;
  /** the read position's distance behind w: samples x 65536, an integer (0 = not yet set), and its glide (delayGlide) */
  cur: number;
  rate: number;
  /** clock tempo: sample counter, the last 24 pulse times, pulses seen, previous level, samples per quarter note */
  t: number;
  ring: Float64Array;
  seen: number;
  prev: boolean;
  beat: number;
  /** a lower rate (#659): the step's k the line holds (0: none yet), the sample within a line sample, the low pass's state
   * (two sections: x1 x2 y1 y2) */
  rk: number;
  ph: number;
  lp: Float64Array;
  /** Tape (#660): on (the last block's), the loop filters' states (A side, B side: low pass, high pass's low pass), the
   * wow and flutter phases (u32 turns) and the read offset they gave last (1/256 samples) */
  tp: boolean;
  tl: Float64Array;
  wph: number;
  fph: number;
  m: number;
  /** after a new rate (delayChange): the samples its echoes still play at the new speed before the read point glides to
   * the time (engine.c keeps it in rate, past DLY_HOLD) */
  hold: number;
}

/** the glide: the rate heads for 1 / 2^DELAY_GLIDE_SHIFT of the distance a sample (1024 samples, 23 ms), at most
 * DELAY_GLIDE_MAX (half a sample a sample), and changes by at most DELAY_GLIDE_ACC a sample (256 samples to full rate) */
const DELAY_GLIDE_SHIFT = 10;
const DELAY_GLIDE_MAX = 32768;
const DELAY_GLIDE_ACC = 128;

/**
 * The delay while its time moves (#484): the read position's distance behind the write head (s.cur, samples x 65536, in
 * integers as the FM-1's Q16) moves toward the time's (tq) at a rate (s.rate, the same units a sample) that heads for
 * 1 / 2^DELAY_GLIDE_SHIFT of the distance, at most half a sample a sample (the echo plays between an octave down and a
 * fifth up while it moves, never backwards), the rate itself changing by at most DELAY_GLIDE_ACC a sample (the pitch bends
 * in: no kink in the wave). It lands once less than 1/64 sample away at a rate under DELAY_GLIDE_ACC. The line is read
 * between its two samples (linear). A jump in the time (a square LFO, a turned knob) so bends the echo's pitch instead of
 * cutting it (a click). The plain, swelling and ping-pong loops in one.
 */
function delayGlide(c: Ctx, s: DelayState, tq: number, fb: number, mix: number, pp: boolean, clip: (x: number) => number): void {
  const buf = s.buf, half = Math.floor(buf.length / 2), len = pp ? half : buf.length, hi = (len - 1) * 65536;
  const o = c.out.out, r = c.out.r;
  const clampi = (v: number, lo: number, top: number): number => (v < lo ? lo : v > top ? top : v);
  if (s.w >= len) s.w = 0;
  for (let i = 0; i < c.n; i++) {
    const diff = tq - s.cur;
    s.rate += clampi(clampi(Math.floor(diff / (1 << DELAY_GLIDE_SHIFT)), -DELAY_GLIDE_MAX, DELAY_GLIDE_MAX) - s.rate, -DELAY_GLIDE_ACC, DELAY_GLIDE_ACC);
    if (diff > -(1 << DELAY_GLIDE_SHIFT) && diff < 1 << DELAY_GLIDE_SHIFT && s.rate > -DELAY_GLIDE_ACC && s.rate < DELAY_GLIDE_ACC) {
      s.cur = tq;
      s.rate = 0;
    } else s.cur = clampi(s.cur + s.rate, 65536, hi);   // (past the target only when it turned while moving: kept within the line)
    let rpos = s.w * 65536 - s.cur;
    if (rpos < 0) rpos += len * 65536;
    const i0 = Math.floor(rpos / 65536), i1 = i0 + 1 === len ? 0 : i0 + 1, f = (rpos - i0 * 65536) / 65536;
    const ea = buf[i0] + (buf[i1] - buf[i0]) * f;
    const x = c.inp.in[i];
    if (pp) {
      const eb = buf[half + i0] + (buf[half + i1] - buf[half + i0]) * f;
      buf[half + s.w] = clip(ea * fb);
      buf[s.w] = clip(x + eb * fb);
      o[i] = x * (1 - mix) + ea * mix;
      r[i] = x * (1 - mix) + eb * mix;
    } else {
      buf[s.w] = clip(x + ea * fb);
      o[i] = x * (1 - mix) + ea * mix;
      r[i] = o[i];
    }
    s.w = (s.w + 1) % len;
  }
}

/**
 * The Delay at a lower rate (#659: RATE 22k or 11k, k = 2 or 4 samples a line sample). The input goes through a 4-pole low
 * pass (delayAaCoefs) and every k-th sample of it, with the feedback, is written to the line (`len` line samples, the
 * filter's state in the DELAY_TAIL samples after them, as on the FM-1). Every sample reads the line between two of its
 * samples (linear), at the time's distance behind the write head in samples (s.cur, x 65536), so the time keeps its
 * sample resolution and the echo is smooth between line samples. The time glides as delayGlide's does, sample by sample.
 * Plain, swelling and ping-pong in one loop.
 */
function delaySlow(c: Ctx, s: DelayState, tq: number, fb: number, mix: number, pp: boolean, clip: (x: number) => number, k: number, len: number): void {
  const buf = s.buf, half = Math.floor(len / 2), n = pp ? half : len, top = (n - 1) * k * 65536;
  const o = c.out.out, r = c.out.r, lp = s.lp;
  const [[b0, a1, a2], [c0, d1, d2]] = delayAaCoefs(c.sr, k);
  const clampi = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
  if (s.w >= n) s.w = 0;
  for (let i = 0; i < c.n; i++) {
    if (s.cur !== tq || s.rate) {
      const diff = tq - s.cur;
      s.rate += clampi(clampi(Math.floor(diff / (1 << DELAY_GLIDE_SHIFT)), -DELAY_GLIDE_MAX, DELAY_GLIDE_MAX) - s.rate, -DELAY_GLIDE_ACC, DELAY_GLIDE_ACC);
      if (diff > -(1 << DELAY_GLIDE_SHIFT) && diff < 1 << DELAY_GLIDE_SHIFT && s.rate > -DELAY_GLIDE_ACC && s.rate < DELAY_GLIDE_ACC) {
        s.cur = tq;
        s.rate = 0;
      } else s.cur = clampi(s.cur + s.rate, k * 65536, top);
    }
    // the line sample s.w is written at the block's last sample (s.ph = k - 1): it stands for that sample's time
    let pos = s.w * 65536 + Math.floor(((s.ph - k + 1) * 65536 - s.cur) / k);
    if (pos < 0) pos += n * 65536;
    const i0 = Math.floor(pos / 65536), i1 = i0 + 1 === n ? 0 : i0 + 1, f = (pos - i0 * 65536) / 65536;
    const ea = buf[i0] + (buf[i1] - buf[i0]) * f;
    const x = c.inp.in[i];
    // the low pass in front of the line: two sections (direct form I), every sample
    const xs = Math.max(-4, Math.min(4, x)); // (the line holds +-4)
    const u = b0 * (xs + 2 * lp[0] + lp[1]) - a1 * lp[2] - a2 * lp[3];
    lp[1] = lp[0]; lp[0] = xs; lp[3] = lp[2]; lp[2] = u;
    const y = c0 * (u + 2 * lp[4] + lp[5]) - d1 * lp[6] - d2 * lp[7];
    lp[5] = lp[4]; lp[4] = u; lp[7] = lp[6]; lp[6] = y;
    if (pp) {
      const eb = buf[half + i0] + (buf[half + i1] - buf[half + i0]) * f;
      if (s.ph === k - 1) {
        buf[half + s.w] = clip(ea * fb);
        buf[s.w] = clip(y + eb * fb);
      }
      o[i] = x * (1 - mix) + ea * mix;
      r[i] = x * (1 - mix) + eb * mix;
    } else {
      if (s.ph === k - 1) buf[s.w] = clip(y + ea * fb);
      o[i] = x * (1 - mix) + ea * mix;
      r[i] = o[i];
    }
    if (++s.ph === k) {
      s.ph = 0;
      s.w = s.w + 1 === n ? 0 : s.w + 1;
    }
  }
}

/**
 * The Delay with Tape on (#660), at any rate (k = 1, 2, 4): the heads (bit j of `mask`: head j + 1 at j + 1 times the
 * time, clamped to the line) read the line between two of its samples at their distance plus the wow and flutter offset
 * (two sines, `wow` their depth, worked out per block and ramped across it), and sound together at 1 / n each. The
 * feedback goes through a one-pole low pass and high pass (DELAY_TAPE_LP / HP) and, with the input (through the rate's
 * low pass at a lower rate), through delayClip into the line. Distances in 1/256 samples. Plain and ping-pong, swell too.
 */
function delayTape(c: Ctx, s: DelayState, tq: number, fb: number, mix: number, pp: boolean, k: number, len: number, wow: number, mask: number): void {
  const buf = s.buf, half = Math.floor(len / 2), nl = pp ? half : len, top = (nl - 1) * k * 65536, lo8 = k * 256, hi8 = (nl - 1) * k * 256;
  const o = c.out.out, r = c.out.r, lp = s.lp, tl = s.tl;
  const [[b0, a1, a2], [c0, d1, d2]] = k > 1 ? delayAaCoefs(c.sr, k) : [[0, 0, 0], [0, 0, 0]];
  const pl = delayTapePole(DELAY_TAPE_LP, c.sr, k), ph_ = delayTapePole(DELAY_TAPE_HP, c.sr, k);
  const clampi = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
  const heads = [1, 2, 3].filter((j) => mask & (1 << (j - 1)));
  const g = DELAY_HEAD_GAIN[heads.length] / 65536;
  // the wow and flutter offset at the block's end, ramped from the last one in whole steps (as the FM-1)
  s.wph = (s.wph + turnInc(DELAY_WOW_HZ, c.sr) * c.n) % 2 ** 32;
  s.fph = (s.fph + turnInc(DELAY_FLUTTER_HZ, c.sr) * c.n) % 2 ** 32;
  const sinq = (ph: number): number => Math.round(Math.sin((2 * Math.PI * ph) / 2 ** 32) * 65536);
  const wq = Math.round(Math.max(0, Math.min(1, wow)) * 65536);
  const m1 = Math.floor((Math.floor((delayDepth8(DELAY_WOW_MS, c.sr) * sinq(s.wph) + delayDepth8(DELAY_FLUTTER_MS, c.sr) * sinq(s.fph)) / 65536) * wq) / 65536);
  const m0 = s.m, step = Math.trunc((m1 - m0) / c.n);
  const read = (side: number, d8: number): number => {
    const rd = Math.floor((clampi(d8, lo8, hi8) + k - 1) / k);
    let pos = s.w * 256 + (s.ph - k + 1) * (256 / k) - rd;
    if (pos < 0) pos += nl * 256;
    const i0 = Math.floor(pos / 256), i1 = i0 + 1 === nl ? 0 : i0 + 1, f = (pos - i0 * 256) / 256;
    return buf[side + i0] + (buf[side + i1] - buf[side + i0]) * f;
  };
  for (let i = 0; i < c.n; i++) {
    if (s.cur !== tq || s.rate) {
      const diff = tq - s.cur;
      s.rate += clampi(clampi(Math.floor(diff / (1 << DELAY_GLIDE_SHIFT)), -DELAY_GLIDE_MAX, DELAY_GLIDE_MAX) - s.rate, -DELAY_GLIDE_ACC, DELAY_GLIDE_ACC);
      if (diff > -(1 << DELAY_GLIDE_SHIFT) && diff < 1 << DELAY_GLIDE_SHIFT && s.rate > -DELAY_GLIDE_ACC && s.rate < DELAY_GLIDE_ACC) {
        s.cur = tq;
        s.rate = 0;
      } else s.cur = clampi(s.cur + s.rate, k * 65536, top);
    }
    const cur8 = Math.floor(s.cur / 256), m = m0 + step * (i + 1);
    let ea = 0, eb = 0;
    for (const j of heads) {
      ea += read(0, j * cur8 + m);
      if (pp) eb += read(half, j * cur8 + m);
    }
    ea *= g;
    eb *= g;
    const x = c.inp.in[i];
    let y = x;
    if (k > 1) {
      const xs = Math.max(-4, Math.min(4, x)); // (the line holds +-4)
      const u = b0 * (xs + 2 * lp[0] + lp[1]) - a1 * lp[2] - a2 * lp[3];
      lp[1] = lp[0]; lp[0] = xs; lp[3] = lp[2]; lp[2] = u;
      y = c0 * (u + 2 * lp[4] + lp[5]) - d1 * lp[6] - d2 * lp[7];
      lp[5] = lp[4]; lp[4] = u; lp[7] = lp[6]; lp[6] = y;
    }
    if (s.ph === k - 1) {
      // the loop: low pass, then high pass (the low pass's output less a slower low pass of it), per side
      const loop = (e: number, at: number): number => {
        const v = Math.max(-32, Math.min(32, e * fb));
        tl[at] += pl * (v - tl[at]);
        tl[at + 1] += ph_ * (tl[at] - tl[at + 1]);
        return tl[at] - tl[at + 1];
      };
      if (pp) {
        buf[half + s.w] = delayClip(loop(ea, 2));
        buf[s.w] = delayClip(y + loop(eb, 0));
      } else buf[s.w] = delayClip(y + loop(ea, 0));
      s.ph = 0;
      s.w = s.w + 1 === nl ? 0 : s.w + 1;
    } else s.ph++;
    o[i] = x * (1 - mix) + ea * mix;
    r[i] = pp ? x * (1 - mix) + eb * mix : o[i];
  }
  s.m = m0 + step * c.n;
}

/** (a + b) / 2 over n samples (#1141: the Delay's line input with a right signal; engine.c m_delay into the lane's dummy
 * output), in one scratch block the callers share */
let monoBuf = new Float32Array(128);
function monoOf(a: Float32Array, b: Float32Array, n: number): Float32Array {
  if (monoBuf.length < n) monoBuf = new Float32Array(n);
  for (let i = 0; i < n; i++) monoBuf[i] = (a[i] + b[i]) / 2;
  return monoBuf;
}

/** a ring of lo samples at b[base..] (w its next write) as a ring of ln (delayChange): every sample keeps its distance
 * behind the write head; a shorter ring drops its oldest samples, a longer one gets silence older than all of them. The
 * new w (engine.c dly_ring) */
function delayRing(b: Float32Array, base: number, lo: number, ln: number, w: number): number {
  if (ln < lo) {
    if (w > ln) {
      b.copyWithin(base, base + w - ln, base + w);
      return 0;
    }
    b.copyWithin(base + w, base + w + lo - ln, base + lo);
    return w === ln ? 0 : w;
  }
  if (ln > lo) {
    b.copyWithin(base + w + ln - lo, base + w, base + lo);
    b.fill(0, base + w, base + w + ln - lo);
  }
  return w;
}

/**
 * A new rate or Tape on / off (#659, #660; engine.c dly_change): the line keeps what it holds. When the line gives its last
 * DELAY_TAIL samples to the filters' state (a lower rate or Tape) or takes them back, its ring (each ping-pong side its
 * half) drops its oldest samples or gets that much silence older than them, so every echo keeps its place (delayRing), and
 * the new state starts from silence. A lower rate's low pass coming from 44k starts settled on the input x0 (no step into
 * the line). A new rate is a tape changing speed: the read point stays on the same line sample while the line moves past
 * it at the new rate, so the echoes in it play on pitched by the ratio of the rates (down an octave from 44k to 22k), and
 * the read point stands (s.hold) until they have played, k / k_old times the time (s.cur, in samples, becomes k / k_old
 * times as many). Then it glides to the time as for a turned time knob.
 */
function delayChange(s: DelayState, k: number, tape: boolean, pp: boolean, x0: number): void {
  const buf = s.buf, len = buf.length, ko = s.rk;
  const lo = ko > 1 || s.tp ? len - DELAY_TAIL : len, ln = k > 1 || tape ? len - DELAY_TAIL : len;
  if (lo !== ln) {
    let w = s.w;
    if (!pp) w = delayRing(buf, 0, lo, ln, w < lo ? w : 0);
    else {
      const ho = lo / 2, hn = ln / 2;
      if (w >= ho) w = 0;
      if (hn < ho) {
        // A shorter first (it reads up to ho), then B shorter, then B down to hn
        const wa = delayRing(buf, 0, ho, hn, w);
        delayRing(buf, ho, ho, hn, w);
        buf.copyWithin(hn, ho, ho + hn);
        w = wa;
      } else {
        // B up to hn first, then B longer, then A longer (it writes up to hn)
        buf.copyWithin(hn, ho, 2 * ho);
        delayRing(buf, hn, ho, hn, w);
        w = delayRing(buf, 0, ho, hn, w);
      }
    }
    s.w = w;
  }
  if (ln < lo) {
    s.lp.fill(0);
    s.tl.fill(0);
    s.wph = s.fph = s.m = 0;
  } else if (tape && !s.tp) {
    s.tl.fill(0);
    s.wph = s.fph = s.m = 0;
  }
  if (ko === k) return;
  if (ko === 1) s.lp.fill(Math.max(-4, Math.min(4, x0)));
  // the read point w - (k - 1 - ph + cur) / k line samples stays, with ph 0 from here
  const cur = Math.floor((((ko - 1 - s.ph) * 65536 + s.cur) * k) / ko) - (k - 1) * 65536;
  s.cur = Math.max(k * 65536, cur);
  s.ph = 0;
  // the line samples behind the read point are the old rate's: they play at the new speed until the read point reaches
  // where the change was, k - 1 + cur samples (counted in whole blocks); then the glide starts
  s.rate = 0;
  s.hold = Math.floor(s.cur / 65536) + k - 1;
}

/**
 * Delay. free: `time` in ms; sync: `time` picks a note length (DELAY_DIVS) at the tempo of the `clk` input (the Main module's
 * clock; 120 bpm until 24 pulses have come in). The tempo is the time of the last 24 pulses, smoothed. Its line holds
 * `length` (delayLine; set when the patch loads, ParamDef.fixed): the time, free or synced, plays up to it. Ping-pong
 * splits the line in two halves (A, B): the input enters A, A's echo goes to B, B's back to A, so the echoes alternate
 * out (left) and r (right), each with feedback `fb`; the dry/wet `mix` applies to both. Each half is half the line, so
 * with ping-pong the time plays up to half the length. Without ping-pong r is the same as out. Both engines size the line
 * alike, so a patch plays the same in the browser and on the FM-1 (whose budget holds the lines: patchbin.ts lineBudget).
 * `note` (synced): one of DELAY_NOTES in place of the time knob's length. `swell`: the feedback x 198 / 95 (0.95 reads
 * 1.98) and the loop through a soft clip (delayClip), so a feedback past 1 swells to about full level and holds there.
 * A new time (a turned knob, a cable into `time`) is not a jump: the read position glides there (delayGlide, #484).
 * `rate` (#659): 44k keeps every sample; 22k and 11k low-pass the input and keep every 2nd or 4th sample, so the same line
 * holds two or four times its length (delaySlow; the length row shows that time). A new rate keeps the echoes, pitched as
 * a tape changing speed (delayChange). A cable into `r` (or a stereo cable into `in`, engine.ts feeds) is a right signal
 * (#1141): the line hears (in + r) / 2, and out and r each mix their own side's dry with today's law.
 */
const delay: ModuleImpl<DelayState> = {
  def: {
    type: 'delay',
    label: 'Delay',
    inputs: [audio('in'), gate('clk')],
    outputs: [audio('out'), audio('r')],
    params: [
      param('time', DELAY_TIME_MIN, DELAY_TIME_MAX, 250, { unit: 'ms', step: 1, browserMax: DELAY_REACH_MAX, grew: { since: 50, from: DELAY_TIME_MAX }, altText: { when: 'sync', text: (v) => DELAY_DIVS[delayDivIndex(v, DELAY_TIME_MIN, DELAY_SYNC_TOP)].name } }),
      param('fb', 0, 0.95, 0.4, { step: 0.01, altText: { when: 'swell', text: (v) => ((v * DELAY_SWELL_NUM) / DELAY_SWELL_DEN).toFixed(2) } }),
      param('mix', 0, 1, 0.3, { step: 0.01 }),
      param('sync', 0, 1, 0, { step: 1, choices: ['free', 'sync'], toggle: true }),
      param('pingpong', 0, 1, 0, { step: 1, choices: ['off', 'on'], toggle: true }),
      param('note', 0, DELAY_NOTES.length - 1, 0, { step: 1, choices: DELAY_NOTES.map((d) => d.name), since: 35 }),
      param('swell', 0, 1, 0, { step: 1, choices: ['off', 'on'], toggle: true, since: 35 }),
      param('length', DELAY_LENGTH_MIN, DELAY_LENGTH_MAX, DELAY_LENGTH_DEFAULT, { unit: 'ms', step: 10, since: 50, grew: { since: 51, from: DELAY_LENGTH_GREW }, fixed: true, altText: { when: 'rate', text: (v, p) => `${Math.round(v) * delayRateK(p.rate ?? 0)} ms` } }),
      param('rate', 0, DELAY_RATES.length - 1, 0, { step: 1, choices: DELAY_RATES, since: 51 }),
      param('tape', 0, 1, 0, { step: 1, choices: ['off', 'on'], toggle: true, since: 51 }),
      param('wow', 0, 1, 0.3, { step: 0.01, since: 51 }),
      param('heads', 0, DELAY_HEADS.length - 1, 0, { step: 1, choices: DELAY_HEADS, since: 51 }),
    ],
  },
  init: (sr) => ({ buf: new Float32Array(0), w: 0, cur: 0, rate: 0, t: 0, ring: new Float64Array(DELAY_CLK_PPQN), seen: 0, prev: false, beat: Math.round(sr / 2), rk: 0, ph: 0, lp: new Float64Array(8), tp: false, tl: new Float64Array(4), wph: 0, fph: 0, m: 0, hold: 0 }),
  process(c, s) {
    if (c.connected.r) {   // a right signal (#1141): the line hears (in + r) / 2, each side's dry is its own input
      const inL = c.inp.in, inR = c.inp.r, m = monoOf(inL, inR, c.n), dry = 1 - (c.p.mix ?? 0);
      delay.process({ ...c, inp: { ...c.inp, in: m }, connected: { ...c.connected, r: false } }, s);
      for (let i = 0; i < c.n; i++) {
        const dm = m[i] * dry;
        c.out.out[i] += inL[i] * dry - dm;
        c.out.r[i] += inR[i] * dry - dm;
      }
      return;
    }
    // the line its length holds (at this sample rate); a new length (an edit) starts an empty line, as the FM-1's load does
    const want = Math.round((c.sr * delayLine(c.p.length ?? DELAY_LENGTH_DEFAULT)) / DEVICE_SR);
    if (s.buf.length !== want) {
      s.buf = new Float32Array(want);
      s.w = s.cur = s.rate = s.rk = s.ph = s.wph = s.fph = s.m = s.hold = 0;
      s.tp = false;
      s.lp.fill(0);
      s.tl.fill(0);
    }
    // the rate (#659) and Tape (#660): a new one keeps the echoes (delayChange: a new rate is a tape changing speed)
    const k = delayRateK(c.p.rate ?? 0);
    const tape = (c.p.tape ?? 0) >= 0.5;
    const pp = (c.p.pingpong ?? 0) >= 0.5;
    if (s.rk !== k || s.tp !== tape) {
      if (s.rk) delayChange(s, k, tape, pp, c.inp.in[0]);
      s.rk = k;
      s.tp = tape;
    }
    const len = k > 1 || tape ? s.buf.length - DELAY_TAIL : s.buf.length;
    const half = Math.floor(len / 2);
    if (c.connected.clk) {
      for (let i = 0; i < c.n; i++) {
        s.t++;
        const hi = c.inp.clk[i] >= 0.5;
        if (hi && !s.prev) {
          const k = s.seen % DELAY_CLK_PPQN;
          if (s.seen >= DELAY_CLK_PPQN) {
            const m = s.t - s.ring[k];
            if (m >= c.sr * 0.2 && m <= c.sr * 1.5) s.beat = s.seen === DELAY_CLK_PPQN ? m : s.beat + Math.trunc((m - s.beat) / 4);
          }
          s.ring[k] = s.t;
          s.seen++;
        }
        s.prev = hi;
      }
    }
    let samples: number;
    if ((c.p.sync ?? 0) >= 0.5) {
      const note = Math.max(0, Math.min(DELAY_NOTES.length - 1, Math.round(c.p.note ?? 0)));
      const div = note ? DELAY_NOTES[note] : DELAY_DIVS[delayDivIndex(c.p.time ?? 250, DELAY_TIME_MIN, DELAY_SYNC_TOP)];
      samples = Math.round((div.num * s.beat) / div.den);
    } else samples = Math.round(((c.p.time ?? 250) / 1000) * c.sr);
    const swell = (c.p.swell ?? 0) >= 0.5;
    const fb = ((c.p.fb ?? 0) * (swell ? DELAY_SWELL_NUM : 1)) / (swell ? DELAY_SWELL_DEN : 1);
    // swell: the loop through a soft clip (it holds a feedback past 1 at about full level instead of running away)
    const clip = swell || tape ? delayClip : (x: number): number => x;
    const mix = c.p.mix ?? 0;
    const o = c.out.out;
    const r = c.out.r;
    // the read position glides to a new time (delayGlide), then the plain loops below read at whole samples
    const top = ((pp ? half : len) - 1) * k;
    const d = Math.max(k, Math.min(top, samples));
    if (s.cur === 0 || s.cur > top * 65536) s.cur = s.cur === 0 ? d * 65536 : top * 65536;
    // after a new rate the read point stands while the old rate's echoes play (s.hold, whole blocks), then glides
    const held = s.hold > 0, tq = held ? s.cur : d * 65536;
    s.hold = s.hold > c.n ? s.hold - c.n : 0;
    if (tape) {
      if (s.w >= (pp ? half : len)) s.w = 0;
      delayTape(c, s, tq, fb, mix, pp, k, len, c.p.wow ?? 0, DELAY_HEAD_MASK[Math.max(0, Math.min(DELAY_HEADS.length - 1, Math.round(c.p.heads ?? 0)))]);
      return;
    }
    if (k > 1) {
      delaySlow(c, s, tq, fb, mix, pp, clip, k, len);
      return;
    }
    if (held || s.cur !== tq || s.rate) {
      delayGlide(c, s, tq, fb, mix, pp, clip);
      return;
    }
    if (!pp) {
      for (let i = 0; i < c.n; i++) {
        const e = s.buf[(s.w - d + len) % len];
        s.buf[s.w] = clip(c.inp.in[i] + e * fb);
        s.w = (s.w + 1) % len;
        o[i] = c.inp.in[i] * (1 - mix) + e * mix;
        r[i] = o[i];
      }
      return;
    }
    if (s.w >= half) s.w = 0;
    for (let i = 0; i < c.n; i++) {
      const rp = (s.w - d + half) % half;
      const ea = s.buf[rp];
      const eb = s.buf[half + rp];
      s.buf[half + s.w] = clip(ea * fb);
      s.buf[s.w] = clip(c.inp.in[i] + eb * fb);
      s.w = (s.w + 1) % half;
      const dry = c.inp.in[i] * (1 - mix);
      o[i] = dry + ea * mix;
      r[i] = dry + eb * mix;
    }
  },
};

/**
 * Reverb: an eight-line feedback delay network (FDN) with a Householder feedback matrix, a one-pole damping filter and a
 * decay gain in every line, two input diffusion allpasses, a pre-delay and a slow modulation of two of the lines (a
 * chorus of the tail that breaks up the metallic ring of fixed lines). Line lengths at DEVICE_SR (primes, 7.5..25 ms):
 * RV_LINE; the per-line gain g = 10^(-3 L / (T sr)) makes every line decay 60 dB in T = 0.2 x 2^(5 size) seconds
 * (0.2 .. 6.4 s). Input: x -> pre-delay -> two allpasses (g 0.5) -> x RV_GIN into every line; the feedback is
 * f_i = t_i - (sum of t) / 4 (Householder, lossless) with t_i = damped and decayed line output; wet = (sum of the raw
 * line outputs) x RV_GOUT. `freeze` holds the tail: every g is 1, no damping, and the input stops entering the lines (the
 * dry signal still passes). Lines 0 and 1 are read with a fractional delay that swings by mod x RV_MOD samples at
 * RV_MOD_HZ (sine, linear interpolation). Mono, shared per patch like the delay; the firmware keeps the same lines as
 * int16 (Q13) in one 16 KB block per instance. The lines hear the input one block late (D-1103): RV_LATE samples, through
 * a ring, with the settings of the block before; the dry signal and `mix` are on time. The FM-1 then runs the lines on
 * whichever core is free while the patch plays the block (engine.c reverb_kernel). A right signal (#1141, an `r` cable or
 * a stereo cable into `in`): the lines hear (in + r) / 2, out = in (1 - mix) + wet, r = r (1 - mix) + wet; without it the
 * `r` output is `out`.
 */
export const RV_LINE = [331, 439, 547, 661, 773, 881, 991, 1117];
export const RV_DIFF = [223, 347];
/** the pre-delay line: 40 ms at DEVICE_SR (the `pre` parameter's range) */
export const RV_PRE = 1764;
export const RV_PRE_MS = 40;
const RV_GIN = 0.125;
const RV_GOUT = 0.5;
const RV_MOD = 6;
const RV_MOD_HZ = [0.5, 0.83];
/** the lines' lateness: one FM-1 block (engine.h ENG_BLOCK) at DEVICE_SR */
export const RV_LATE = 128;
interface ReverbState {
  pre: Float32Array;
  pi: number;
  ap: Float32Array[];
  ai: number[];
  line: Float32Array[];
  li: number[];
  lp: number[];
  /** the two modulation LFOs, in turns */
  ph: number[];
  /** the last RV_LATE inputs (scaled to the rate) and the next place in it */
  ring: Float32Array;
  hw: number;
  /** the settings of the block before: size, damp, pre, mod, freeze (null before the first block) */
  kp: number[] | null;
}

const reverb: ModuleImpl<ReverbState> = {
  def: {
    type: 'reverb',
    label: 'Reverb',
    inputs: [audio('in')],
    outputs: [audio('out')],
    params: [
      param('size', 0, 1, 0.5, { step: 0.01 }),
      param('damp', 0, 1, 0.4, { step: 0.01 }),
      param('mix', 0, 1, 0.3, { step: 0.01 }),
      param('pre', 0, RV_PRE_MS, 0, { unit: 'ms', step: 0.5 }),
      param('mod', 0, 1, 0.3, { step: 0.01 }),
      param('freeze', 0, 1, 0, { step: 1, choices: ['off', 'on'], toggle: true, since: 35 }),
    ],
  },
  init: (sr) => {
    const len = (n: number): number => Math.max(4, Math.round((n * sr) / DEVICE_SR));
    return {
      pre: new Float32Array(len(RV_PRE)),
      pi: 0,
      ap: RV_DIFF.map((n) => new Float32Array(len(n))),
      ai: [0, 0],
      line: RV_LINE.map((n) => new Float32Array(len(n))),
      li: RV_LINE.map(() => 0),
      lp: RV_LINE.map(() => 0),
      ph: [0, 0],
      ring: new Float32Array(len(RV_LATE)),
      hw: 0,
      kp: null,
    };
  },
  process(c, s) {
    // the lines run on the settings of the block before (D-1103); the first block's input is silence in the ring
    const [size, damp, pre, mod, freeze] = s.kp ?? [c.p.size ?? 0.5, c.p.damp ?? 0.4, c.p.pre ?? 0, c.p.mod ?? 0, c.p.freeze ?? 0];
    // freeze: an infinite decay (every line's gain 1, no damping) and nothing new into the lines; the tail holds
    const frz = freeze >= 0.5;
    const T = 0.2 * Math.pow(2, 5 * size);
    const g = s.line.map((b) => (frz ? 1 : Math.pow(2, (-9.965784 * b.length) / (T * c.sr)))); // 10^(-3 L / (T sr))
    const d = frz ? 0 : damp * 0.8;
    const gin = frz ? 0 : RV_GIN;
    const mix = c.p.mix ?? 0.3;
    const dpre = Math.min(s.pre.length - 1, Math.round((pre / 1000) * c.sr));
    const depth = mod * RV_MOD;
    const inc = RV_MOD_HZ.map((f) => f / c.sr);
    const t = new Array<number>(8);
    // a right signal (#1141): the lines hear (in + r) / 2, `out` and `r` each their own dry and the same (mono) wet
    const inR = c.connected.r ? c.inp.r : null;
    for (let i = 0; i < c.n; i++) {
      const xl = c.inp.in[i], x = inR ? (xl + inR[i]) / 2 : xl;
      // the input one block late into the lines
      const late = s.ring[s.hw];
      s.ring[s.hw] = x;
      if (++s.hw === s.ring.length) s.hw = 0;
      // pre-delay
      let u = late;
      if (dpre > 0) {
        const rp = s.pi - dpre + s.pre.length;
        u = s.pre[rp % s.pre.length];
      }
      s.pre[s.pi] = late;
      if (++s.pi === s.pre.length) s.pi = 0;
      // input diffusion
      for (let k = 0; k < 2; k++) {
        const buf = s.ap[k];
        const bo = buf[s.ai[k]];
        const y = bo - u;
        buf[s.ai[k]] = u + bo * 0.5;
        if (++s.ai[k] === buf.length) s.ai[k] = 0;
        u = y;
      }
      u *= gin;
      // the lines: read (lines 0 and 1 at a modulated fractional delay), damp, decay, mix, write
      let wet = 0, sum = 0;
      for (let k = 0; k < 8; k++) {
        const buf = s.line[k];
        const w = s.li[k];
        let o: number;
        if (k < 2 && depth > 0) {
          const dl = buf.length - 2 - depth * (0.5 + 0.5 * Math.sin(2 * Math.PI * s.ph[k]));
          const di = Math.floor(dl);
          const fr = dl - di;
          const a = buf[(w - di + buf.length) % buf.length];
          const b = buf[(w - di - 1 + buf.length) % buf.length];
          o = a + (b - a) * fr;
        } else o = buf[w];
        wet += o;
        s.lp[k] = o * (1 - d) + s.lp[k] * d;
        t[k] = s.lp[k] * g[k];
        sum += t[k];
      }
      sum *= 0.25;
      for (let k = 0; k < 8; k++) {
        const buf = s.line[k];
        buf[s.li[k]] = u + t[k] - sum;
        if (++s.li[k] === buf.length) s.li[k] = 0;
      }
      for (let k = 0; k < 2; k++) {
        s.ph[k] += inc[k];
        if (s.ph[k] >= 1) s.ph[k] -= 1;
      }
      const wv = wet * RV_GOUT * mix;
      c.out.out[i] = xl * (1 - mix) + wv;
      c.out.r[i] = inR ? inR[i] * (1 - mix) + wv : c.out.out[i];
    }
    const kp = s.kp ?? (s.kp = [0, 0, 0, 0, 0]);
    kp[0] = c.p.size ?? 0.5;
    kp[1] = c.p.damp ?? 0.4;
    kp[2] = c.p.pre ?? 0;
    kp[3] = c.p.mod ?? 0;
    kp[4] = c.p.freeze ?? 0;
  },
};

const output: ModuleImpl<null> = {
  def: {
    type: 'output',
    label: 'Output',
    inputs: [{ ...audio('l'), label: 'l (mono)' }, audio('r')],
    outputs: [],
    params: [param('level', 0, 1, 0.15, { step: 0.01 })], // low by default: a new patch's first, unshaped note should not be loud
  },
  init: () => null,
  process() {
    /* read by the engine */
  },
};

export const GLIDE_CURVES = ['exp', 'lin'];

/**
 * portamento, or a slew on any control. exp: a one-pole glide that reaches 99 % of a step in `time`, whatever its size;
 * lin: a constant rate of one unit (an octave of pitch) per `time`, so a bigger step takes longer. `fall` (#669, format
 * 51): a falling input moves at its own time, a rising one at `time` (a vactrol opens quickly and closes slowly); 0, the
 * default, falls at `time` too
 */
const glide: ModuleImpl<{ y: number }> = {
  def: {
    type: 'glide',
    label: 'Slew limiter',
    inputs: [control('in')],
    outputs: [control('out')],
    params: [
      param('time', 0.001, 5, 0.1, { unit: 's', step: 0.001, log: true }),
      param('curve', 0, 1, 0, { step: 1, choices: GLIDE_CURVES }),
      param('fall', 0, 5, 0, { unit: 's', step: 0.001, since: 51 }),
    ],
  },
  init: () => ({ y: 0 }),
  process(c, s) {
    const fall = c.p.fall ?? 0;
    if (Math.round(c.p.curve ?? 0) === 1) {
      const step = 1 / Math.max((c.p.time ?? 0.1) * c.sr, 1);
      const down = fall > 0 ? 1 / Math.max(fall * c.sr, 1) : step;
      for (let i = 0; i < c.n; i++) {
        const d = c.inp.in[i] - s.y;
        s.y += d > step ? step : d < -down ? -down : d;
        c.out.out[i] = s.y;
      }
      return;
    }
    const k = 1 - Math.exp(-4.6 / Math.max((c.p.time ?? 0.1) * c.sr, 1));
    const kd = fall > 0 ? 1 - Math.exp(-4.6 / Math.max(fall * c.sr, 1)) : k;
    const kq = ctlRate(k), kdq = ctlRate(kd);
    const inp = c.inp.in, out = c.out.out;
    for (let i = 0; i < c.n; ) {
      // #806: a stretch whose input holds goes at once, a line to where CTL steps take it (engine.c m_glide); a moving
      // input runs per sample
      if ((i & (CTL - 1)) === 0 && i + CTL <= c.n) {
        const x = inp[i];
        let j = 1;
        while (j < CTL && inp[i + j] === x) j++;
        if (j === CTL) {
          const d = x - s.y;
          const y1 = s.y + (d >= 0 ? kq : kdq) * d;
          ctlRamp(out, i, s.y, y1, CTL);
          s.y = y1;
          i += CTL;
          continue;
        }
      }
      const d = inp[i] - s.y;
      s.y += (d >= 0 ? k : kd) * d;
      out[i] = s.y;
      i++;
    }
  },
};

const SHAPES = ['soft', 'hard', 'fold'];
const OS_CHOICES = ['off', 'on'];

/**
 * 2x oversampling around a nonlinearity (the `os` toggle of the shaper and the digitizer): the input is interpolated to two
 * sub-samples by the FM oscillator's polyphase half-band used as an interpolator (even sub-sample = path 0, odd = path 1),
 * f runs on each, and the same half-band decimates the pair back (path 1 takes the odd sub-sample of the previous frame,
 * as in the oscillator). The harmonics the nonlinearity adds between 22 and 44 kHz are filtered out instead of folding
 * back. s.ap: 8 allpass states of the interpolator then 8 of the decimator, s.xb: the odd sub-sample waiting.
 */
interface OsState {
  xb: number;
  ap: number[];
}
const osInit = (): OsState => ({ xb: 0, ap: new Array(16).fill(0) });
function os2(s: OsState, x: number, f: (v: number) => number): number {
  const u0 = allpass(s.ap, 4, HB[2], allpass(s.ap, 0, HB[0], x));
  const u1 = allpass(s.ap, 6, HB[3], allpass(s.ap, 2, HB[1], x));
  const y0 = f(u0);
  const y1 = f(u1);
  const p0 = allpass(s.ap, 12, HB[2], allpass(s.ap, 8, HB[0], y0));
  const p1 = allpass(s.ap, 14, HB[3], allpass(s.ap, 10, HB[1], s.xb));
  s.xb = y1;
  return (p0 + p1) * 0.5;
}

/** the shaper's curve for the driven sample x: a cubic soft clip, a hard clip or a triangle fold, the peak at 1 */
function shapeCurve(x: number, mode: number): number {
  if (mode === 1) return Math.max(-1, Math.min(1, x));
  if (mode === 2) {
    const t = (((x + 1) % 4) + 4) % 4; // a triangle of period 4: back and forth between -1 and 1
    return t < 2 ? t - 1 : 3 - t;
  }
  return Math.abs(x) >= 1 ? Math.sign(x) : 1.5 * x - 0.5 * x * x * x; // cubic: smooth up to the knee at 1
}

/** the shaper's whole transfer: `sym` offsets the driven sample, then the curve runs `stages` times with a gain of 2 between them */
function shapeChain(x: number, mode: number, sym: number, stages: number): number {
  let y = shapeCurve(x + sym, mode);
  for (let k = 1; k < stages; k++) y = shapeCurve(y * 2, mode);
  return y;
}

/** the corner of the Waveshaper's DC filter (`dc`, #1469), Hz */
export const SHAPE_DC_HZ = 5;
/** the DC filter's input is held to ±this (its output stays within twice it: engine.c keeps its state in Q28 in 32 bits) */
export const SHAPE_DC_LIM = 2;
/** the DC filter's pole: y = x - x1 + (1 - a) y, a = 1 - e^(-2 pi SHAPE_DC_HZ / sr), rounded to Q32 as engine.c has it
 *  (defs.h SHAPE_DC_A_Q32 at the FM-1's rate) */
export const shapeDcA = (sr: number): number => Math.round(-Math.expm1((-2 * Math.PI * SHAPE_DC_HZ) / sr) * 2 ** 32) / 2 ** 32;

interface ShapeState extends OsState {
  /** the DC filter: its previous input, its output */
  dx: number;
  dy: number;
}

/**
 * A waveshaper: drive into a cubic soft clip, a hard clip or a triangle fold; the peak stays at 1; `os` runs it 2x oversampled.
 * `sym` adds an offset before the curve (asymmetry: even harmonics, and a DC part), `stages` cascades the curve 1..4 times
 * with a gain of 2 between stages: a fold folds its folds (a denser wavefolder), a clip saturates like cascaded gain stages.
 * `dc` on (#1469, format 73; on in a Drive or an Overdrive added to an FX drawer, fx-drawer.ts) runs the output through a
 * one-pole high pass at SHAPE_DC_HZ, y = x - x1 + (1 - a) y, which removes that DC part (off: a control signal keeps its
 * offset). engine.c m_shape runs it in fixed point, a constant input ending at exactly zero.
 */
const shape: ModuleImpl<ShapeState> = {
  def: {
    type: 'shape',
    label: 'Waveshaper',
    stereo: true,
    inputs: [audio('in')],
    outputs: [audio('out')],
    params: [
      param('drive', 1, 32, 2, { step: 0.01, log: true }),
      param('mode', 0, 2, 0, { step: 1, choices: SHAPES }),
      param('level', 0, 1, 0.7, { step: 0.01 }),
      param('os', 0, 1, 0, { step: 1, choices: OS_CHOICES, toggle: true }),
      param('sym', -1, 1, 0, { step: 0.01 }),
      param('stages', 1, 4, 1, { step: 1 }),
      param('dc', 0, 1, 0, { step: 1, choices: ['off', 'on'], toggle: true, since: 73 }),
    ],
  },
  init: () => ({ ...osInit(), dx: 0, dy: 0 }),
  process(c, s) {
    const drive = c.p.drive ?? 1;
    const mode = Math.round(c.p.mode ?? 0);
    const lvl = c.p.level ?? 1;
    const os = (c.p.os ?? 0) >= 0.5;
    const sym = c.p.sym ?? 0;
    const stages = Math.max(1, Math.min(4, Math.round(c.p.stages ?? 1)));
    const f = (v: number): number => shapeChain(v, mode, sym, stages);
    const out = c.out.out;
    for (let i = 0; i < c.n; i++) {
      const x = c.inp.in[i] * drive;
      out[i] = (os ? os2(s, x, f) : f(x)) * lvl;
    }
    if ((c.p.dc ?? 0) < 0.5) return;
    const a = shapeDcA(c.sr);
    let { dx, dy } = s;
    for (let i = 0; i < c.n; i++) {
      const x = Math.max(-SHAPE_DC_LIM, Math.min(SHAPE_DC_LIM, out[i]));
      dy += x - dx - a * dy;
      dx = x;
      out[i] = dy;
    }
    s.dx = dx;
    s.dy = dy;
  },
};

/**
 * A level / rate envelope (the DX7 shape): on a gate it runs through three segments to l1, l2, l3 (each in its time r),
 * holds l3 while the gate stays up, and on release goes to l4 in r4 and stays there. A rising segment is linear at the
 * rate that would cover 0..1 in r (the ADSR's attack); a falling one approaches its level exponentially, 99 % in r (the
 * ADSR's decay) and ends after r (the last 1 % is stepped). `curve` lin (#689, format 56): a falling segment is linear
 * too, at the rising one's rate (a fall from 1 to 0 takes r), as the Buchla Music Easel's envelope decays. A segment that
 * starts at its level is skipped. Stage: 0 idle at l4, 1..3 the segments, 4 holding l3, 5 the release. `shot` (one-shot,
 * for drums played by short trigs): the gate only starts it, the three segments run through whatever the gate does, then
 * the release follows at once.
 */
interface EnvState {
  stage: 0 | 1 | 2 | 3 | 4 | 5;
  v: number;
  prev: number;
  /** samples spent in the current segment */
  t: number;
}

const env: ModuleImpl<EnvState> = {
  def: {
    type: 'env',
    label: 'Env L/R',
    inputs: [gate('gate')],
    outputs: [control('env')],
    params: [
      param('l1', 0, 1, 1, { step: 0.01 }),
      param('r1', 0.001, 10, 0.01, { unit: 's', step: 0.001, log: true }),
      param('l2', 0, 1, 0.6, { step: 0.01 }),
      param('r2', 0.001, 10, 0.3, { unit: 's', step: 0.001, log: true }),
      param('l3', 0, 1, 0.6, { step: 0.01 }),
      param('r3', 0.001, 10, 1, { unit: 's', step: 0.001, log: true }),
      param('l4', 0, 1, 0, { step: 0.01 }),
      param('r4', 0.001, 10, 0.5, { unit: 's', step: 0.001, log: true }),
      param('shot', 0, 1, 0, { step: 1, toggle: true }),
      param('curve', 0, 1, 0, { step: 1, choices: GLIDE_CURVES, since: 56 }),
    ],
    views: [param('view', 0, 0, 0, { screen: true })],
  },
  init: () => ({ stage: 0, v: 0, prev: 0, t: 0 }),
  process(c, s) {
    const lv = [0, c.p.l1 ?? 1, c.p.l2 ?? 0.6, c.p.l3 ?? 0.6, c.p.l3 ?? 0.6, c.p.l4 ?? 0];
    const tm = [0, c.p.r1 ?? 0.01, c.p.r2 ?? 0.3, c.p.r3 ?? 1, 0, c.p.r4 ?? 0.5];
    const len = tm.map((t) => Math.max(Math.round(t * c.sr), 1));
    const inc = len.map((l) => 1 / l);
    const k = len.map((l) => 1 - Math.exp(-4.6 / l));
    const kq = k.map(ctlRate);
    const gate = c.inp.gate;
    const shot = (c.p.shot ?? 0) >= 0.5;
    const lin = Math.round(c.p.curve ?? 0) === 1;
    for (let i = 0; i < c.n; i++) {
      const g = c.inp.gate[i] > 0.5 ? 1 : 0;
      if (g && !s.prev) {
        s.stage = 1;
        s.t = 0;
      } else if (!g && s.prev && !shot) {
        s.stage = 5;
        s.t = 0;
      }
      s.prev = g;
      // #806: a falling stretch at once (engine.c m_env), when no edge comes inside it and the segment goes on past it
      const st0 = s.stage;
      if (!lin && st0 !== 0 && st0 !== 4 && s.v >= lv[st0] && (i & (CTL - 1)) === 0 && i + CTL <= c.n && s.t + CTL < len[st0]) {
        let j = 1;
        while (j < CTL && (gate[i + j] > 0.5 ? 1 : 0) === g) j++;
        if (j === CTL) {
          const v1 = s.v + (lv[st0] - s.v) * kq[st0];
          ctlRamp(c.out.env, i, s.v, v1, CTL);
          s.v = v1;
          s.t += CTL;
          i += CTL - 1;
          continue;
        }
      }
      // a segment: linear up, exponential (or linear) down; done -> the next stage (the hold stages track their level)
      for (let guard = 0; guard < 4; guard++) {
        const st = s.stage;
        if (st === 0 || st === 4) {
          s.v = lv[st === 0 ? 5 : 3];
          break;
        }
        const t = lv[st];
        s.t++;
        if (s.v < t) {
          s.v += inc[st];
          if (s.v < t) break;
        } else if (lin ? s.v - inc[st] > t : s.t < len[st]) {
          s.v = lin ? s.v - inc[st] : s.v + (t - s.v) * k[st];
          break;
        }
        s.v = t;
        s.stage = st === 5 ? 0 : st === 3 && shot ? 5 : ((st + 1) as EnvState['stage']);
        s.t = 0;
      }
      c.out.env[i] = s.v;
    }
  },
};

/**
 * A plucked string (Karplus-Strong): a delay line of one period with a one-pole damping filter in its loop. A rising gate
 * fires a burst of one period (noise, or a square cycle) into the loop; whatever comes in at `exc` is added too, so an
 * oscillator click or a noise hit plucks it, and a steady signal makes it a tuned resonator. `decay` is the time to -60 dB
 * (per block, from the block's first pitch), `damp` the loop lowpass (0 = bright), whose delay the tuning compensates.
 * The period is set once per block: lowest note 40 Hz (period 1/40 s). The loop is held to +-2 (a steady exciter is
 * amplified by 1 / (1 - g)).
 */
const STR_LOW = 40;
const LOG2_1000 = Math.log2(1000);
interface StringState {
  buf: Float32Array;
  w: number;
  lp: number;
  s1: number;
  seed: number;
  /** burst samples left and the burst's length */
  burst: number;
  blen: number;
}

const string: ModuleImpl<StringState> = {
  def: {
    type: 'string',
    label: 'String',
    inputs: [control('pitch'), gate('gate'), audio('exc')],
    outputs: [audio('out')],
    params: [
      param('decay', 0.05, 10, 2, { unit: 's', step: 0.01, log: true }),
      param('damp', 0, 1, 0.3, { step: 0.01 }),
      param('burst', 0, 1, 0, { step: 1, choices: ['noise', 'pulse'] }),
      param('coarse', -24, 24, 0, { step: 1, unit: 'st', pitch: 'semitones' }),
      param('level', 0, 1, 0.8, { step: 0.01 }),
    ],
  },
  init: (sr) => ({ buf: new Float32Array(Math.ceil(sr / STR_LOW) + 1), w: 0, lp: 0, s1: 0, seed: 0x3779b97f, burst: 0, blen: 1 }),
  process(c, s) {
    const len = s.buf.length;
    const f = C4 * Math.pow(2, c.inp.pitch[0] + (c.p.coarse ?? 0) / 12);
    const period = Math.min(len - 2, Math.max(2, c.sr / f));
    const cl = 1 - 0.9 * (c.p.damp ?? 0.3);
    const dl = (1 - cl) / cl; // the one-pole's delay at low frequencies, taken off the line
    const d = Math.max(1, period - dl);
    const di = Math.floor(d);
    const fr = d - di;
    const g = Math.pow(2, (-LOG2_1000 * period) / ((c.p.decay ?? 2) * c.sr));
    const kind = Math.round(c.p.burst ?? 0);
    const lvl = c.p.level ?? 1;
    const bl = Math.round(period);
    for (let i = 0; i < c.n; i++) {
      const gate = c.inp.gate[i];
      if (gate >= 0.5 && s.s1 < 0.5) {
        s.burst = bl;
        s.blen = bl;
      }
      s.s1 = gate;
      let x = c.inp.exc[i];
      if (s.burst > 0) {
        if (kind === 0) {
          s.seed = (Math.imul(s.seed, 1664525) + 1013904223) >>> 0;
          x += s.seed / 0x80000000 - 1;
        } else x += s.blen - s.burst < s.blen >> 1 ? 1 : -1;
        s.burst--;
      }
      const r0 = s.buf[(s.w - di + len) % len];
      const r1 = s.buf[(s.w - di - 1 + len) % len];
      const r = r0 + (r1 - r0) * fr;
      s.lp += (r - s.lp) * cl;
      const y = Math.max(-2, Math.min(2, x + s.lp * g)); // a steady exciter would otherwise grow by 1 / (1 - g)
      s.buf[s.w] = y;
      s.w = (s.w + 1) % len;
      c.out.out[i] = y * lvl;
    }
  },
};

/**
 * The wavetables (tools/gen_wavetables.py): banks of eight frames, each frame its first 32 harmonics, at three mip
 * levels (32, 16, 8 harmonics, one cycle in 256, 128, 64 samples) so the high notes do not alias. Built once from the
 * levels and coefficients in wavetables.json; the firmware has the same tables as int16 in wt_tables.h.
 */
const WT_MIPS = WT.mips as [number, number][];
const WT_BANKS: string[] = WT.banks;
/** the wavetables' frames at each mip level (0: 32 harmonics, 256 samples and a guard sample), frame f = bank × 8 + its
 *  place (the card's custom table editor draws mip 0) */
export const WT_T: Float32Array[][] = WT_MIPS.map(([nh, n]) =>
  (WT.frames as number[][][]).map((f) => {
    const t = new Float32Array(n + 1);
    for (let i = 0; i < n; i++) {
      let y = 0;
      for (let k = 1; k <= nh; k++) y += f[k - 1][0] * Math.cos((2 * Math.PI * k * i) / n) + f[k - 1][1] * Math.sin((2 * Math.PI * k * i) / n);
      t[i] = y;
    }
    t[n] = t[0];
    return t;
  }),
);

/** ph: the phases of the table's even and odd frames (wt-custom.ts: a pair of frames shifted apart each runs its own; equal
 *  otherwise); tabs: the patch's custom tables (Patch.wavetables, engine.ts load) */
interface WtState {
  ph: [number, number];
  s1: number;
  tabs: readonly WaveTable[];
}

/**
 * The Wavetable (engine.c m_wavetable): two neighbouring frames read with linear interpolation and crossfaded by pos. A
 * built-in bank has eight frames; a custom bank (#1473) reads the patch's table of that number, pos across its frames,
 * each the built-in frame it points at with its own pitch shift; a table the patch has not set plays the first bank. When
 * the pair of frames pos is between have the same shift, one phase reads both, as for a built-in bank; when they differ,
 * each runs its own phase at its own pitch (the table's even frames one, its odd frames the other, so the frame pos moves
 * onto keeps its phase), and the mip level is the higher one's.
 */
const wavetable: ModuleImpl<WtState> = {
  def: {
    type: 'wavetable',
    label: 'Wavetable',
    inputs: [control('pitch'), audio('pm'), gate('sync')],
    outputs: [audio('out')],
    params: [
      param('bank', 0, 3, 0, { step: 1, choices: [...WT_BANKS, ...WT_CUSTOM_NAMES], top: WT_BUILTIN + WT_CUSTOM_MAX - 1 }),
      param('pos', 0, 1, 0, { step: 0.01 }),
      param('coarse', -48, 48, 0, { step: 1, unit: 'st', pitch: 'semitones' }),
      param('fine', -100, 100, 0, { step: 1, unit: 'ct', pitch: 'cents' }),
      param('pm', 0, 8, 0, PM_INDEX),
      param('level', 0, 1, 0.8, { step: 0.01 }),
    ],
  },
  init: () => ({ ph: [0, 0], s1: 0, tabs: [] }),
  process(c, s) {
    const { pitch, pm, sync } = c.inp;
    const coarse = c.p.coarse ?? 0, fine = (c.p.fine ?? 0) / 1200;
    let bank = Math.max(0, Math.min(WT_BUILTIN + WT_CUSTOM_MAX - 1, Math.round(c.p.bank ?? 0)));
    const tab = bank >= WT_BUILTIN && s.tabs[bank - WT_BUILTIN]?.frames.length ? s.tabs[bank - WT_BUILTIN] : null;
    if (bank >= WT_BUILTIN && !tab) bank = 0;
    const top = tab ? tab.frames.length - 1 : 7;
    const posf = Math.min(top, Math.max(0, (c.p.pos ?? 0) * top));
    const f0 = Math.floor(posf);
    const f1 = Math.min(top, f0 + 1);
    const fm = posf - f0;
    const oa = tab ? shiftOf(tab, f0) : 0, ob = tab ? shiftOf(tab, f1) : 0;
    const base = (coarse + oa) / 12 + fine, baseB = (coarse + ob) / 12 + fine;
    const idx = c.connected.pm ? (c.p.pm ?? 0) : 0;
    const lvl = c.p.level ?? 1;
    const K = 1 / (2 * Math.PI);
    // the mip level from the block's first pitch (the higher frame's): 32 harmonics below sr / 64, 16 below sr / 32, else 8
    const dt0 = (C4 * Math.pow(2, pitch[0] + (ob > oa ? baseB : base))) / c.sr;
    const mip = dt0 < 1 / 64 ? 0 : dt0 < 1 / 32 ? 1 : 2;
    const ta = WT_T[mip][tab ? tab.frames[f0] : bank * 8 + f0];
    const tb = WT_T[mip][tab ? tab.frames[f1] : bank * 8 + f1];
    const len = WT_MIPS[mip][1];
    const read = (t: Float32Array, p: number): number => {
      const x = p * len;
      const xi = Math.floor(x);
      return t[xi] + (t[xi + 1] - t[xi]) * (x - xi);
    };
    const dts = incRamp(0, pitch, c.n, base, c.sr);
    if (oa === ob) {
      let phase = s.ph[f0 & 1];
      for (let i = 0; i < c.n; i++) {
        const dt = dts[i];
        if (sync[i] >= 0.5 && s.s1 < 0.5) phase = 0;
        s.s1 = sync[i];
        phase += dt;
        if (phase >= 1) phase -= 1;
        let ph = phase + idx * pm[i] * K;
        ph -= Math.floor(ph);
        const x = ph * len;
        const xi = Math.floor(x);
        const xf = x - xi;
        const ya = ta[xi] + (ta[xi + 1] - ta[xi]) * xf;
        const yb = tb[xi] + (tb[xi + 1] - tb[xi]) * xf;
        c.out.out[i] = (ya + (yb - ya) * fm) * lvl;
      }
      s.ph[0] = s.ph[1] = phase;
      return;
    }
    const dtb = incRamp(1, pitch, c.n, baseB, c.sr);
    let pa = s.ph[f0 & 1], pb = s.ph[f1 & 1];
    for (let i = 0; i < c.n; i++) {
      if (sync[i] >= 0.5 && s.s1 < 0.5) pa = pb = 0;
      s.s1 = sync[i];
      pa += dts[i];
      if (pa >= 1) pa -= 1;
      pb += dtb[i];
      if (pb >= 1) pb -= 1;
      const off = idx * pm[i] * K;
      let qa = pa + off, qb = pb + off;
      qa -= Math.floor(qa);
      qb -= Math.floor(qb);
      const ya = read(ta, qa), yb = read(tb, qb);
      c.out.out[i] = (ya + (yb - ya) * fm) * lvl;
    }
    s.ph[f0 & 1] = pa;
    s.ph[f1 & 1] = pb;
  },
};
/** a Wavetable copy's custom tables: the patch's (engine.ts load, every copy of every Wavetable) */
export const wtTables = (st: unknown, tabs: readonly WaveTable[] | undefined): void => {
  (st as WtState).tabs = tabs ?? [];
};

/**
 * A stereo chorus: one delay line, two taps swept in quadrature by a sine at `rate` around 12 ms by up to 8 ms (`depth`),
 * read with linear interpolation. Shared like the delay (one per patch on the FM-1); its l / r go to the output. A right
 * signal (#1141) makes the line hear (in + r) / 2, with in's dry into l and r's into r.
 */
const CH_BASE = 0.012;
const CH_SWING = 0.008;
interface ChorusState {
  buf: Float32Array;
  w: number;
  phase: number;
}

const chorus: ModuleImpl<ChorusState> = {
  def: {
    type: 'chorus',
    label: 'Chorus',
    inputs: [audio('in')],
    outputs: [audio('l'), audio('r')],
    params: [param('rate', 0.05, 5, 0.6, { unit: 'Hz', step: 0.01, log: true }), param('depth', 0, 1, 0.5, { step: 0.01 }), param('mix', 0, 1, 0.5, { step: 0.01 })],
  },
  init: (sr) => ({ buf: new Float32Array(Math.ceil(sr * 0.021)), w: 0, phase: 0 }),
  process(c, s) {
    const len = s.buf.length;
    const dphi = (c.p.rate ?? 0.6) / c.sr;
    const base = CH_BASE * c.sr;
    const swing = CH_SWING * c.sr * (c.p.depth ?? 0.5);
    const mix = c.p.mix ?? 0.5;
    const dry = 1 - mix;
    const tap = (d: number): number => {
      const di = Math.floor(d);
      const fr = d - di;
      const a = s.buf[(s.w - di + len) % len];
      const b = s.buf[(s.w - di - 1 + len) % len];
      return a + (b - a) * fr;
    };
    const inR = c.connected.r ? c.inp.r : c.inp.in;   // a right signal (#1141): the line hears (in + r) / 2, r its own dry
    for (let i = 0; i < c.n; i++) {
      const xl = c.inp.in[i], xr = inR[i], x = c.connected.r ? (xl + xr) / 2 : xl;
      s.buf[s.w] = x;
      const dl = base + swing * Math.sin(2 * Math.PI * s.phase);
      const dr = base + swing * Math.sin(2 * Math.PI * (s.phase + 0.25));
      c.out.l[i] = xl * dry + tap(dl) * mix;
      c.out.r[i] = xr * dry + tap(dr) * mix;
      s.w = (s.w + 1) % len;
      s.phase += dphi;
      if (s.phase >= 1) s.phase -= 1;
    }
  },
};

/**
 * An eight-step control sequencer. A rising edge on `clock` moves to the next step (`len` steps, `dir`: forward, backward,
 * pendulum without repeating the ends, random); `reset` goes back to step 1. `out` is the current step's value all the
 * time (turning the step's knob is heard at once); `gate` follows the clock while the step is not a rest. A step turned
 * fully down (-1) is a rest.
 */
const SEQ_DIRS = ['fwd', 'back', 'pendulum', 'random'];
interface SeqState {
  pos: number;
  down: number;
  c1: number;
  r1: number;
  seed: number;
  /** the glide one-pole on out */
  y: number;
  /** samples between the last two clock edges (0 until two were seen) and since the last one */
  period: number;
  since: number;
  /** samples the gate stays up (gate length > 0) */
  gleft: number;
}

const seq: ModuleImpl<SeqState> = {
  def: {
    type: 'seq',
    label: 'Sequencer',
    inputs: [gate('clock'), gate('reset')],
    outputs: [control('out'), gate('gate')],
    params: [
      ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => param(`s${n}`, -1, 1, 0, { step: 0.01 })),
      param('len', 1, 8, 8, { step: 1 }),
      param('dir', 0, 3, 0, { step: 1, choices: SEQ_DIRS }),
      param('glide', 0, 1, 0, { step: 0.01 }),
      param('gate', 0, 1, 0, { step: 0.01 }),
    ],
  },
  init: () => ({ pos: 0, down: 0, c1: 0, r1: 0, seed: 0x9e3779b9, y: 0, period: 0, since: -1, gleft: 0 }),
  process(c, s) {
    const steps = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => c.p[`s${n}`] ?? 0);
    const len = Math.min(8, Math.max(1, Math.round(c.p.len ?? 8)));
    const dir = Math.round(c.p.dir ?? 0);
    // glide and gate length are fractions of the clock period, measured between the last two edges: nothing until two
    // edges were seen. glide: a one-pole on out that reaches 99 % in glide x period (0 = out is the step itself).
    // gate: the gate output stays up for gate x period after the edge (1 = legato, the steps tie); 0 = it follows the clock
    const gl = c.p.glide ?? 0;
    const glen = c.p.gate ?? 0;
    const k = gl > 0 && s.period > 0 ? 1 - Math.exp(-4.6 / Math.max(gl * s.period, 1)) : 0;
    const { clock, reset } = c.inp;
    for (let i = 0; i < c.n; i++) {
      const rst = reset[i] >= 0.5 && s.r1 < 0.5;
      const clk = clock[i] >= 0.5 && s.c1 < 0.5;
      s.r1 = reset[i];
      s.c1 = clock[i];
      if (s.since >= 0 && s.since < 8388608) s.since++; // -1 until the first edge
      if (clk) {
        if (s.since > 0) s.period = s.since;
        s.since = 0;
      }
      if (rst) {
        s.pos = 0;
        s.down = 0;
      } else if (clk) {
        if (s.pos >= len) s.pos = len - 1;
        if (dir === 1) s.pos = (s.pos + len - 1) % len;
        else if (dir === 2) {
          if (!s.down) {
            if (s.pos + 1 < len) s.pos++;
            else {
              s.pos = Math.max(len - 2, 0);
              s.down = 1;
            }
          } else if (s.pos > 0) s.pos--;
          else {
            s.pos = Math.min(1, len - 1);
            s.down = 0;
          }
        } else if (dir === 3) {
          s.seed = (Math.imul(s.seed, 1664525) + 1013904223) >>> 0;
          s.pos = (s.seed >>> 16) % len;
        } else s.pos = (s.pos + 1) % len;
      }
      const v = steps[Math.min(s.pos, len - 1)];
      if (k > 0) {
        s.y += k * (v - s.y);
        c.out.out[i] = s.y;
      } else c.out.out[i] = s.y = v;
      if (glen > 0 && s.period > 0) {
        if (clk) s.gleft = v > -1 ? Math.round(glen * s.period) : 0;
        c.out.gate[i] = s.gleft > 0 ? 1 : 0;
        if (s.gleft > 0) s.gleft--;
      } else c.out.gate[i] = clock[i] >= 0.5 && v > -1 ? 1 : 0;
    }
  },
};

/** a clock divider: `out` passes every `div`-th clock pulse (its width is the clock's), `d2` `d4` `d8` every 2nd, 4th, 8th; `reset` restarts the count so the next pulse is a downbeat */
const clkdiv: ModuleImpl<{ count: number; c1: number; r1: number }> = {
  def: {
    type: 'clkdiv',
    label: 'Clock divider',
    inputs: [gate('clock'), gate('reset')],
    outputs: [gate('out'), gate('d2'), gate('d4'), gate('d8')],
    params: [param('div', 1, 16, 3, { step: 1 })],
  },
  init: () => ({ count: -1, c1: 0, r1: 0 }),
  process(c, s) {
    const div = Math.min(16, Math.max(1, Math.round(c.p.div ?? 3)));
    const { clock, reset } = c.inp;
    for (let i = 0; i < c.n; i++) {
      if (reset[i] >= 0.5 && s.r1 < 0.5) s.count = -1;
      else if (clock[i] >= 0.5 && s.c1 < 0.5) s.count = (s.count + 1) % (16 * div);
      s.r1 = reset[i];
      s.c1 = clock[i];
      const hi = clock[i] >= 0.5 && s.count >= 0;
      c.out.out[i] = hi && s.count % div === 0 ? 1 : 0;
      c.out.d2[i] = hi && s.count % 2 === 0 ? 1 : 0;
      c.out.d4[i] = hi && s.count % 4 === 0 ? 1 : 0;
      c.out.d8[i] = hi && s.count % 8 === 0 ? 1 : 0;
    }
  },
};

/** sample & hold: `out` takes `in` on a rising edge of `clock` (hold), or follows it while the clock is up (track) */
const sh: ModuleImpl<{ v: number; c1: number }> = {
  def: {
    type: 'sh',
    label: 'S&H',
    inputs: [control('in'), gate('clock')],
    outputs: [control('out')],
    params: [param('mode', 0, 1, 0, { step: 1, choices: ['hold', 'track'] })],
  },
  init: () => ({ v: 0, c1: 0 }),
  process(c, s) {
    const track = Math.round(c.p.mode ?? 0) === 1;
    const { clock } = c.inp;
    for (let i = 0; i < c.n; i++) {
      const up = clock[i] >= 0.5;
      if (track ? up : up && s.c1 < 0.5) s.v = c.inp.in[i];
      s.c1 = clock[i];
      c.out.out[i] = s.v;
    }
  },
};

/** the scales of the quantizer as semitones above the root */
const SCALES: { name: string; st: number[] }[] = [
  { name: 'chromatic', st: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
  { name: 'major', st: [0, 2, 4, 5, 7, 9, 11] },
  { name: 'minor', st: [0, 2, 3, 5, 7, 8, 10] },
  { name: 'pent maj', st: [0, 2, 4, 7, 9] },
  { name: 'pent min', st: [0, 3, 5, 7, 10] },
  { name: 'dorian', st: [0, 2, 3, 5, 7, 9, 10] },
  { name: 'mixolydian', st: [0, 2, 4, 5, 7, 9, 10] },
  { name: 'blues', st: [0, 3, 5, 6, 7, 10] },
  { name: 'whole', st: [0, 2, 4, 6, 8, 10] },
  { name: 'fifths', st: [0, 7] },
  { name: 'octaves', st: [0] },
];
const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const SCALE_TABLE = SCALES;

/** a pitch quantizer: the nearest note of `scale` on `root` (pitch in octaves, C4 = 0; ties go down) */
const quant: ModuleImpl<null> = {
  def: {
    type: 'quant',
    label: 'Quantizer',
    inputs: [control('in')],
    outputs: [control('out')],
    params: [param('scale', 0, SCALES.length - 1, 1, { step: 1, choices: SCALES.map((x) => x.name) }), param('root', 0, 11, 0, { step: 1, choices: NOTES })],
  },
  init: () => null,
  process(c) {
    const sc = SCALES[Math.min(SCALES.length - 1, Math.max(0, Math.round(c.p.scale ?? 0)))].st;
    const root = Math.round(c.p.root ?? 0);
    for (let i = 0; i < c.n; i++) {
      const semis = c.inp.in[i] * 12 - root;
      const oct = Math.floor(semis / 12);
      const w = semis - 12 * oct;
      let best = sc[0];
      let bd = Math.abs(w - best);
      for (let k = 1; k <= sc.length; k++) {
        const d = k < sc.length ? sc[k] : sc[0] + 12;
        const dd = Math.abs(w - d);
        if (dd < bd) {
          bd = dd;
          best = d;
        }
      }
      c.out.out[i] = (12 * oct + best + root) / 12;
    }
  },
};

/** a trigger to a gate of a set length: a rising edge on `trig` raises `out` for `time` (a new edge restarts it). `inf`:
 * the window does not end (the Model:Cycles' INF retrig length); switched off, it ends `time` later. */
const pulse: ModuleImpl<{ rem: number; t1: number }> = {
  def: {
    type: 'pulse',
    label: 'Pulse',
    inputs: [gate('trig')],
    outputs: [gate('out')],
    params: [param('time', 0.001, 2, 0.1, { unit: 's', step: 0.001, log: true }), param('inf', 0, 1, 0, { step: 1, choices: ['off', 'on'], toggle: true, since: 35 })],
  },
  init: () => ({ rem: 0, t1: 0 }),
  process(c, s) {
    const len = Math.max(1, Math.round((c.p.time ?? 0.1) * c.sr));
    const inf = (c.p.inf ?? 0) >= 0.5;
    const { trig } = c.inp;
    for (let i = 0; i < c.n; i++) {
      if (trig[i] >= 0.5 && s.t1 < 0.5) s.rem = len;
      s.t1 = trig[i];
      c.out.out[i] = s.rem > 0 ? 1 : 0;
      if (s.rem > 0 && !inf) s.rem--;
    }
  },
};


/** equal-power pan: l = cos, r = sin of (position + 1) pi / 4; the `pos` input adds to the parameter (the panel's spread, an LFO) */
const pan: ModuleImpl<null> = {
  def: {
    type: 'pan',
    label: 'Pan',
    inputs: [audio('in'), control('pos')],
    outputs: [audio('l'), audio('r')],
    params: [param('pan', -1, 1, 0, { step: 0.01, input: 'pos', rest: (p, cv) => (p.pan ?? 0) + cv })],
  },
  init: () => null,
  process(c) {
    const base = c.p.pan ?? 0;
    let p = base;
    for (let i = 0; i < c.n; i++) {
      p = Math.min(1, Math.max(-1, base + c.inp.pos[i]));
      const a = ((p + 1) * Math.PI) / 4;
      c.out.l[i] = c.inp.in[i] * Math.cos(a);
      c.out.r[i] = c.inp.in[i] * Math.sin(a);
    }
    if (c.display) c.display.pan = p;
  },
};

/** linear crossfade a -> b by mix + pos */
const xfade: ModuleImpl<null> = {
  def: {
    type: 'xfade',
    label: 'Crossfader',
    stereo: true,
    inputs: [audio('a'), audio('b'), control('pos')],
    thru: 'a',
    outputs: [audio('out')],
    params: [param('mix', 0, 1, 0.5, { step: 0.01, input: 'pos', rest: (p, cv) => (p.mix ?? 0.5) + cv })],
  },
  init: () => null,
  process(c) {
    const base = c.p.mix ?? 0.5;
    let m = base;
    for (let i = 0; i < c.n; i++) {
      m = Math.min(1, Math.max(0, base + c.inp.pos[i]));
      c.out.out[i] = c.inp.a[i] * (1 - m) + c.inp.b[i] * m;
    }
    if (c.display) c.display.mix = m;
  },
};

/** the formants (Hz) of A E I O U and their gains: three parallel band passes, the position morphs between neighbours */
const FORMANTS = [
  [730, 1090, 2440],
  [530, 1840, 2480],
  [390, 1990, 2550],
  [570, 840, 2410],
  [440, 1020, 2240],
];
const FORMANT_GAIN = [1, 0.5, 0.25];

interface VowelState {
  ic1: number[];
  ic2: number[];
}

/** a vowel filter: three SVF band passes (normalized band, peak 1) at the formants of the vowel `vowel` + input, once per block */
const vowel: ModuleImpl<VowelState> = {
  def: {
    type: 'vowel',
    label: 'Formant filter',
    stereo: true,
    inputs: [audio('in'), control('vowel')],
    outputs: [audio('out')],
    params: [param('vowel', 0, 4, 0, { step: 0.01, input: 'vowel', rest: (p, cv) => (p.vowel ?? 0) + cv }), param('res', 0, 1, 0.5, { step: 0.01 }), param('level', 0, 1, 0.7, { step: 0.01 })],
  },
  init: () => ({ ic1: [0, 0, 0], ic2: [0, 0, 0] }),
  process(c, s) {
    const v = Math.min(4, Math.max(0, (c.p.vowel ?? 0) + c.inp.vowel[0]));
    if (c.display) c.display.vowel = v;
    const vi = Math.min(3, Math.floor(v));
    const t = v - vi;
    const k = 1 / (2 + 18 * (c.p.res ?? 0.5));
    const lvl = c.p.level ?? 0.7;
    const a1: number[] = [];
    const a2: number[] = [];
    const a3: number[] = [];
    for (let f = 0; f < 3; f++) {
      const hz = FORMANTS[vi][f] + (FORMANTS[vi + 1][f] - FORMANTS[vi][f]) * t;
      const g = Math.tan((Math.PI * Math.min(hz, c.sr * 0.45)) / c.sr);
      a1[f] = 1 / (1 + g * (g + k));
      a2[f] = g * a1[f];
      a3[f] = g * a2[f];
    }
    for (let i = 0; i < c.n; i++) {
      const v0 = c.inp.in[i];
      let sum = 0;
      for (let f = 0; f < 3; f++) {
        const v3 = v0 - s.ic2[f];
        const v1 = a1[f] * s.ic1[f] + a2[f] * v3;
        const v2 = s.ic2[f] + a2[f] * s.ic1[f] + a3[f] * v3;
        s.ic1[f] = 2 * v1 - s.ic1[f];
        s.ic2[f] = 2 * v2 - s.ic2[f];
        sum += FORMANT_GAIN[f] * k * v1;
      }
      c.out.out[i] = sum * lvl;
    }
  },
};

interface PhaserState {
  /** the sweep LFO's phase, 0..1 */
  ph: number;
  /** the state w of each of the four allpass stages */
  ap: number[];
  /** the last output of stage 4 (feedback) */
  fbv: number;
}

/**
 * a four-stage phaser: one allpass coefficient for all stages from a triangle sweep of +-2 depth octaves around center, set
 * once per block. Each stage is a one-multiplier (wave digital) section, v = a (x - w), y = v + w, w <- v + x: the allpass
 * (a + z^-1) / (1 + a z^-1) with one state, which the C engine needs for a ring with no input to end at exactly zero
 * (engine.c m_phaser, D-1109); both engines use it so they move alike while the sweep changes a
 */
const phaser: ModuleImpl<PhaserState> = {
  def: {
    type: 'phaser',
    label: 'Phaser',
    stereo: true,
    inputs: [audio('in')],
    outputs: [audio('out')],
    params: [
      param('rate', 0.02, 10, 0.5, { unit: 'Hz', step: 0.01, log: true }),
      param('depth', 0, 1, 0.7, { step: 0.01 }),
      param('center', 100, 4000, 800, { unit: 'Hz', step: 1, log: true }),
      param('fb', 0, 0.9, 0.3, { step: 0.01 }),
      param('mix', 0, 1, 0.5, { step: 0.01 }),
    ],
  },
  init: () => ({ ph: 0, ap: [0, 0, 0, 0], fbv: 0 }),
  process(c, s) {
    const rate = c.p.rate ?? 0.5;
    const tri = wave(1, s.ph, 0);
    const f = Math.min(c.sr * 0.45, Math.max(20, (c.p.center ?? 800) * Math.pow(2, 2 * (c.p.depth ?? 0) * tri)));
    const g = Math.tan((Math.PI * f) / c.sr);
    const a = (g - 1) / (g + 1);
    const fb = c.p.fb ?? 0;
    const mix = c.p.mix ?? 0.5;
    for (let i = 0; i < c.n; i++) {
      const x0 = c.inp.in[i];
      let x = Math.min(8, Math.max(-8, x0 + fb * s.fbv));
      for (let k = 0; k < 4; k++) {
        const w = s.ap[k], v = a * (x - w);
        s.ap[k] = v + x;
        x = v + w;
      }
      s.fbv = x;
      c.out.out[i] = x0 * (1 - mix) + x * mix;
    }
    s.ph += (c.n * rate) / c.sr;
    s.ph -= Math.floor(s.ph);
  },
};

/** bit depth and sample rate reduction: 2^bits levels over -1..1, every taken sample held for `rate` samples */
/** bit depth and sample rate reduction; `os` runs it 2x oversampled (the rate counts input samples either way) */
const crush: ModuleImpl<{ held: number; cnt: number } & OsState> = {
  def: {
    type: 'crush',
    label: 'Bitcrusher',
    stereo: true,
    inputs: [audio('in')],
    outputs: [audio('out')],
    params: [param('bits', 1, 16, 8, { step: 1 }), param('rate', 1, 64, 1, { step: 1 }), param('os', 0, 1, 0, { step: 1, choices: OS_CHOICES, toggle: true })],
  },
  init: () => ({ held: 0, cnt: 0, ...osInit() }),
  process(c, s) {
    const bits = Math.round(c.p.bits ?? 8);
    const os = (c.p.os ?? 0) >= 0.5;
    const rate = Math.round(c.p.rate ?? 1) * (os ? 2 : 1);
    const q = Math.pow(2, bits - 1);
    const f = (v: number): number => {
      if (s.cnt <= 0) {
        s.held = Math.floor(v * q + 0.5) / q;
        s.cnt = rate;
      }
      s.cnt--;
      return s.held;
    };
    for (let i = 0; i < c.n; i++) c.out.out[i] = os ? os2(s, c.inp.in[i], f) : f(c.inp.in[i]);
  },
};

/** the Voicing's (and its Part's) outputs appended in format 72 (#1404): each note's bend -1..1, pressure and timbre 0..1,
 * its MPE member channel's pitch bend, channel pressure and CC 74 (Voice noteBend); a patch that cables one is written in
 * format 72 (PortDef.since, cabledSince) */
const NOTE_EXPR: PortDef[] = [{ ...control('bend'), since: 72 }, { ...control('pressure'), since: 72 }, { ...control('timbre'), since: 72 }];

/**
 * The engine's form of a Voice allocator (poly.ts deviceView puts one in every poly group, as the FM-1 runs it; patches
 * do not hold it any more: old ones get an allocator instead). A poly assembly's own keyboard: the note its part plays (pitch with the bend and the part's detune / drift flaw, gate, velocity), the part's place among
 * the parts (index -1 first .. 1 last, 0 with one part), whether the note began over a held one (legato) and its pitch
 * step from the previous note in octaves (jump; the first from C4). Outside a poly assembly it is the shared keyboard.
 * Its `assign`, `unison` and `priority` inputs are its Voicing's (the engine reads them for the group: engine.ts voicingCables).
 */
const part: ModuleImpl<null> = {
  def: {
    type: 'part',
    label: 'Part',
    inputs: [control('assign'), control('unison'), control('priority')],
    outputs: [control('pitch'), gate('gate'), control('vel'), control('index'), gate('legato'), control('jump'), gate('trig'), gate('low'), gate('high'), gate('unison'), ...NOTE_EXPR],
    params: [],
  },
  init: () => null,
  process(c) {
    const v = c.voice;
    const p = v.pitch + v.bend * BEND_OCT + v.flaw;
    c.out.pitch.fill(v.mpeBend ? p + v.mpeBend : p, 0, c.n);
    c.out.gate.fill(v.gate, 0, c.n);
    c.out.vel.fill(v.velocity, 0, c.n);
    c.out.index.fill(v.parts > 1 ? (2 * v.index - (v.parts - 1)) / (v.parts - 1) : 0, 0, c.n);
    c.out.legato.fill(v.legato, 0, c.n);
    c.out.jump.fill(v.jump, 0, c.n);
    c.out.trig.fill(0, 0, c.n);
    if (v.keyTrig) c.out.trig[0] = 1;
    c.out.low.fill(v.low ? 1 : 0, 0, c.n);
    c.out.high.fill(v.high ? 1 : 0, 0, c.n);
    c.out.unison.fill(v.unison ? 1 : 0, 0, c.n);
    // MPE (#1404): the note's own bend, pressure and timbre (Voice noteBend ...), filled only when cabled
    if (c.used?.bend !== false) c.out.bend.fill(v.noteBend ?? v.bend, 0, c.n);
    if (c.used?.pressure !== false) c.out.pressure.fill(v.notePress ?? v.at, 0, c.n);
    if (c.used?.timbre !== false) c.out.timbre.fill(v.noteTimbre ?? 64 / 127, 0, c.n);
  },
};

export const RANDOM_MODES = ['fixed', 'walk'];
interface RandomState {
  seed: number;
  walk: Walk;
  heldSeed: number;
  held: number;
  clock: number;
}
/**
 * A random value per copy, -1..1: `fixed` never changes (an analog part's tolerance), `walk` wanders slowly, a new target
 * every 1 / rate seconds (drift). `held` draws a new independent value on each rising `clock` edge. Each copy has its
 * own stream: the seed mixes the module's place in the patch and its part. The clocked stream does not alter `out`.
 */
const random: ModuleImpl<RandomState> = {
  def: {
    type: 'random',
    label: 'Random',
    inputs: [],
    outputs: [control('out'), control('held')],
    params: [param('mode', 0, 1, 0, { step: 1, choices: RANDOM_MODES }), param('rate', 0.05, 20, 1.5, { unit: 'Hz', step: 0.01, log: true })],
  },
  init: () => ({ seed: 0, walk: walkInit(0), heldSeed: 0, held: 0, clock: 0 }),
  seed(s, seed) {
    s.seed = seed;
    s.walk = walkInit(seed ^ 0x2545f491);
    s.heldSeed = hash32(seed ^ 0xa511e9b3);
  },
  process(c, s) {
    walkStep(s.walk, walkHold(c.sr, c.p.rate ?? 1.5)); // every block, so the wander does not depend on the mode
    const q = Math.round(c.p.mode ?? 0) ? s.walk.y : randomFixed(s.seed);
    c.out.out.fill(q / 32768, 0, c.n);
    if (c.used?.held === false) return;
    for (let i = 0; i < c.n; i++) {
      const clock = c.inp.clock[i];
      if (clock >= 0.5 && s.clock < 0.5) {
        s.heldSeed = lcg(s.heldSeed);
        s.held = q15(s.heldSeed) / 32768;
      }
      s.clock = clock;
      c.out.held[i] = s.held;
    }
  },
};

export const UNISON_MODES = ['off', 'on'];
export const UNISON_ASSIGN = [...UNISON_MODES, 'share'];
/** a Voice allocator's MIDI channel: `all` = the device's channel (MENU > MIDI CHANNEL on the FM-1, every channel in the browser) */
export const KEY_CHANNELS = ['all', ...Array.from({ length: 16 }, (_, i) => `${i + 1}`)];
/**
 * Voice allocator: a polysynth's CPU. It takes the keys held on its `keys` input (Main's keys) and hands them to `voices`
 * voices (assign, priority, legato as poly.ts describes; unison: up to stack voices play the note the priority picks, with zero selecting all). Each
 * output is per voice: into a poly assembly voice i reaches copy i (the voice cards), into a module that runs once the
 * voices sum. The poly assemblies it feeds run once per voice. The engines run it in its Part form (poly.ts deviceView).
 * channel / low / high: it takes only the keys of that MIDI channel (all = the device's) between those notes (a split or
 * a layer per channel); an Arpeggiator's notes are judged by the range only. The `assign`, `unison` and `priority` inputs
 * move those settings by a cable (voicingSetting, #681: one Selector row can be a polysynth's whole key assign switch; the
 * priority input: a switch that sets the note priority with another setting, as the SH-101's ENV TRIGGER does).
 */
const alloc: ModuleImpl<null> = {
  def: {
    type: 'alloc',
    label: 'Voicing',
    inputs: [keys('keys'), control('assign'), control('unison'), control('priority')],
    outputs: [control('pitch'), gate('gate'), control('vel'), control('index'), gate('legato'), control('jump'), gate('trig'), gate('low'), gate('high'), gate('unison'), ...NOTE_EXPR],
    params: [
      param('voices', 1, 16, 4, { step: 1 }),
      param('assign', 0, 2, 0, { step: 1, choices: ASSIGN_MODES, top: 3, input: 'assign', rest: (p, cv) => voicingSetting(p.assign ?? 0, cv, 3) }),
      param('legato', 0, 2, 0, { step: 1, choices: LEGATO_MODES }),
      param('priority', 0, 2, 0, { step: 1, choices: PRIORITIES, input: 'priority', rest: (p, cv) => voicingSetting(p.priority ?? 0, cv, 2) }),
      param('unison', 0, 1, 0, { step: 1, choices: UNISON_ASSIGN, top: 2, input: 'unison', rest: (p, cv) => voicingSetting(p.unison ?? 0, cv, 2) }),
      param('channel', 0, 16, 0, { step: 1, choices: KEY_CHANNELS }),
      param('low', 0, 127, 0, { step: 1, choices: NOTE_NAMES }),
      param('high', 0, 127, 127, { step: 1, choices: NOTE_NAMES }),
      param('steal', 0, 1, 1, { step: 1, choices: UNISON_MODES, toggle: true, since: 37 }),
      param('stack', 0, 16, 0, { step: 1, choices: ['all', ...Array.from({ length: 16 }, (_, i) => `${i + 1}`)], since: 38 }),
    ],
  },
  init: () => null,
  process: (c) => part.process(c, null),
};

/**
 * Arpeggiator: keys in, keys out (between the Main module and a Voice allocator). It plays the held keys one at a time
 * (arpeggiator.ts: mode, octaves, tempo rate or continuous Hz input, clock-edge override, gate length, latch, swing). The
 * bar rates (#1010: a pass of the pattern fills 1/2, 1, 2 or 4 bars of the global time signature) are a stretch of the
 * rate (ParamDef.top) appended in format 63, and `swing` (#1012, as Steps': 50 % straight, 80 % the most, past 75 % a
 * stretch) too: pins, macro ranges and the morph span what they did before. It runs once (SHARED_TYPES); the engine runs
 * its notes, not process(): the keys output only shows the gate of the note it plays.
 */
const arp: ModuleImpl<null> = {
  def: {
    type: 'arp',
    label: 'Arpeggiator',
    inputs: [keys('keys'), gate('clk'), control('rate')],
    outputs: [keys('keys')],
    params: [
      param('mode', 0, ARP_MODES.length - 1, 0, { step: 1, choices: ARP_MODES }),
      param('rate', 0, ARP_RATES.length - 1, 4, { step: 1, choices: ARP_RATE_CHOICES, top: ARP_RATE_CHOICES.length - 1, grew: { since: 63, from: ARP_RATES.length - 1 } }),
      param('octaves', 1, 4, 1, { step: 1 }),
      param('gate', 0.1, 1, 0.5, { step: 0.01 }),
      param('latch', 0, 1, 0, { step: 1, choices: ['off', 'on'], toggle: true }),
      param('swing', 50, SWING_PIN_MAX, 50, { step: 1, unit: '%', top: SWING_MAX, since: 63 }),
    ],
  },
  init: () => null,
  process(c) {
    c.out.keys.fill(c.voice.gate, 0, c.n);
  },
};

/** a note a Steps track is sounding: the key it sent (its note + the transpose), steps still to go after the one it is
 * on, samples until it ends (TRACK_POLY at most; engine.c trk_snd); `thru`: a key played into the armed track (#134,
 * the note played), sounding until it is let go */
export interface StepsSound { key: number; left: number; cnt: number; thru?: number; dr?: number }
/** StepsSound.dr (engine.c snd_t dr, #384): bit 7 a note tied across the loop point (the end of a pass does not cut it),
 * bits 0..6 a drone's step + 1 (it ties back onto that step and never starts again while its note is in the pattern) */
export const SND_WRAP = 0x80;
/** how many notes a Steps track sounds at once (a further note ends the oldest) */
export const TRACK_POLY = 8;
/** the global time signature (#1011): its meters, in the order the FM-1's GLO > PANEL > TIME SIG and the editor list them;
 * `bar`: a bar in clock ticks (24 a quarter note: the tempo counts quarter notes in every meter, as MIDI clock does);
 * `beat`: a count-in click's ticks (a quarter in x/4, a dotted quarter in 6/8, 9/8 and 12/8, an eighth in 7/8).
 * METER_DEFAULT (4/4) is what plays when no time signature was set (older settings, older firmware). */
export const METERS: readonly { name: string; bar: number; beat: number }[] = [
  { name: '2/4', bar: 48, beat: 24 }, { name: '3/4', bar: 72, beat: 24 }, { name: '4/4', bar: 96, beat: 24 },
  { name: '5/4', bar: 120, beat: 24 }, { name: '6/8', bar: 72, beat: 36 }, { name: '7/8', bar: 84, beat: 12 },
  { name: '9/8', bar: 108, beat: 36 }, { name: '12/8', bar: 144, beat: 36 },
];
export const METER_DEFAULT = 2;
/** a meter index as both engines take it: 0..METERS.length - 1, anything else 4/4 */
export const meterOf = (m: number | null | undefined): number => (typeof m === 'number' && Number.isInteger(m) && m >= 0 && m < METERS.length ? m : METER_DEFAULT);
/** play once (#632, Engine.playOnce; engine.c eng_play_once): one bar of the meter is counted in, with a click on each of
 * its beats: a square wave that falls to nothing in CLICK_MS, at CLICK_LEVEL (Q16 of full scale), CLICK_HZ on the other
 * beats and CLICK_ACCENT_HZ on beat 1 */
export const CLICK_MS = 25;
export const CLICK_LEVEL_Q16 = 16384;
export const CLICK_HZ = 1000;
export const CLICK_ACCENT_HZ = 2000;
/** the click's sample k of len (half: samples a half period), as engine.c click_sample: exact in both engines */
export function clickSample(k: number, len: number, half: number): number {
  const a = Math.trunc((CLICK_LEVEL_Q16 * (len - k)) / len);
  return (Math.floor(k / half) & 1 ? -a : a) / 65536;
}

/** a track's pattern as the engine holds it (track.ts Pattern; pattern 1 has no length or rate of its own) */
export interface StepsPattern { notes: StepNote[]; len?: number; rate?: number; locks?: StepLock[] }
/** the patch's song state the engine shares with its tracks (Main's `seq`): the song playing (0 none) and the songs */
export interface StepsSong { song: number; songs: SongEntry[][] }
/** what the engine shares with its tracks: for trig conditions (#674, D-830) FILL held (Engine.setFill) and the tracks'
 * states in module order (a NEI condition reads the track before its own, StepsState.trk); for ratchets and micro timing
 * (#675, #677) the hits to come, STEPS_HITS slots for every track together (engine.c steps_hits); QUANTIZE for a live
 * take (D-843, Engine.recQuantize: REC_QUANT_*) */
export interface StepsConds { fill: boolean; tracks: StepsState[]; hits: (StepsHit | null)[]; quant: number }
/** QUANTIZE (D-843; engine.h ENG_QUANT_*): a live take's notes snap to their step (100 %, as made), keep half their
 * distance from it (50 %) or all of it (OFF) as micro timing */
export const REC_QUANT_FULL = 0, REC_QUANT_HALF = 1, REC_QUANT_OFF = 2;
/** a note being recorded stops counting the samples it is held here (engine.c RIN_T_MAX: a note held 6 minutes) */
const RIN_T_MAX = 1 << 24;
/** a note's hits to come (a ratchet's further hits, a flam's second, a note played late or early by its micro timing): its
 * track, its note (before a song entry's shift) and velocity, the steps it lasts after the one it starts on (as
 * StepsSound.left: the last hit's; every step that starts before the hit counts it down), hits still to play, samples
 * between hits (0: one hit, which lasts the gate of a step; else each lasts the gate of this, but a flam's, which last
 * as a note does), samples to the next, tied across the loop point, a flam, and the step it plays early for before
 * that step starts (-1: none; cleared at its first hit) */
export interface StepsHit { trk: number; note: number; vel: number; left: number; hits: number; every: number; cnt: number; wrap: boolean; flam: boolean; early: number }
/** the hits to come all tracks of a patch hold at once (engine.c STEPS_HITS): a note that finds no free slot plays only
 * the hit that falls on its step's start */
export const STEPS_HITS = 32;

/** the Steps module's state: its patterns (ModuleInst.notes, .patterns, loaded by the engine), the notes of the one it
 * plays, and where it plays */
export interface StepsState {
  notes: StepNote[];
  /** pattern k + 1 at k (null: the track has none of that number, which plays its pattern 1) */
  pats: (StepsPattern | null)[];
  /** the pattern playing (0-based; one the track has not got plays pattern 1), the one to play from the end of this pass
   * (-1 none; with the transport stopped it plays from the next block), the song entry playing (-1: the next pass plays
   * the first), the entry's shift (semitones; never on a track that plays a Drum map: `drum`) */
  pat: number;
  queued: number;
  songPos: number;
  shift: number;
  drum: boolean;
  /** the parameters of the Drum maps the track plays directly or through a bypassed Arpeggiator (Engine.feelRows): their
   * rows' feel offsets (off1..off8, D-844) */
  rows: Readonly<Record<string, number>>[];
  song: StepsSong;
  /** what the pitch / vel outputs hold: the last note that started (before the first: STEP_NOTE / STEP_VEL), pitch in
   * octaves from C4 */
  pitch: number;
  vel: number;
  seed: number;
  /** muted (the device's SEQ page, the editor's card; never saved): no new notes */
  mute: boolean;
  /** the drum rows muted (#1510, D-1551; never saved), as their notes: bit n & 31 of rmute[n >> 5], note n starts nothing
   *  (row-mutes.ts; engine.c stp.rmute) */
  rmute: number[];
  /** play once (#632, Engine.playOnce): 0 not, 1 its passes played (it loops on until the last track's end), n >= 2:
   * n - 1 pass ends to go (the start counts as one; stepsTurn counts) */
  once: number;
  /** play once (D-820, the engine sets it each block): the sample of this block on which the last track still playing its
   * passes ends them (-1 not in this block); from there a track whose passes are played plays no note more */
  onceAt: number;
  /** the transport as the last block saw it, the clk / reset inputs' last samples */
  run: boolean;
  c1: number;
  r1: number;
  /** half ticks since the last step (its own clock; -1 after a step half a tick past one), the step playing (-1: the next
   * step is the first), times round the pattern */
  count: number;
  pos: number;
  /** ordinal visit within the current traversal, independent of the step chosen */
  visit: number;
  loop: number;
  /** trig conditions (#674): the passes of the pattern since the track started (the transport's start, a reset edge) or
   * last changed pattern (0: the first), what the last condition it judged gave (PRE; a NEI on the track after it reads
   * it), its place among the patch's tracks (module order) and what the engine shares (FILL, the other tracks) */
  pass: number;
  pre: boolean;
  trk: number;
  conds: StepsConds;
  /** micro timing (#677): the step whose early notes (negative micro timing) were judged and queued at the step before
   * it, so its own start skips them (-1: none) */
  early: number;
  /** a step half a tick after a tick (1/64): samples to go (0: none) */
  half: number;
  /** a swung step waiting: samples to go (0: none) and which step */
  pend: number;
  pstep: number;
  /** the notes sounding; one low trig sample before a note that starts while one sounds */
  snd: StepsSound[];
  gap: boolean;
  /** clk mode: samples since the last edge and between the last two (-1 / 0 before) */
  since: number;
  period: number;
  /** keys out: the notes started (key | 0x80, velocity 1..127 | its key's MIDI channel (1..16, 0 none: one of its own) << 8)
   * and ended (key, 0) this block, in order; the engine hands them to the poly groups the track plays at the start of the
   * next block */
  ev: number[];
  coalesce: boolean;
  evSnapshot: (ReadonlyMap<number, number> | undefined)[];
  /** keys in while the track is armed (#134; editor only, the engine's noteOn / noteOff put them here): played notes
   * (note | 0x80, velocity 1..127 | the key's MIDI channel << 8) and let go (note, 0), passed through at the start of the
   * next block */
  thru: number[];
  thruSnapshot: (ReadonlyMap<number, number> | undefined)[];
  /** live recording (#135; editor only, Engine.setRec): the played notes become notes of the track while it runs */
  rec: boolean;
  /** samples since the last step began and a step's length then (where a played note lands: the nearest step) */
  ago: number;
  sl: number;
  /** the notes being recorded: the step they landed on, samples since that step's start (negative: before it), velocity,
   * and the micro timing QUANTIZE keeps (undefined: snapped, D-843) */
  rin: { note: number; at: number; t: number; vel: number; loop: number; micro?: number }[];
  /** recorded notes (lengths in whole steps, at least one) and the time round the pattern they were played on, for the
   * editor to take (Engine.takeRecorded); timed: QUANTIZE kept its micro timing (the note's `micro`, absent 0), which
   * replaces the timing of a note it lays over (track.ts overdub) */
  took: { note: StepNote; loop: number; timed?: boolean }[];
}

/** does note j of step k (in stored order) play on time `loop` round the pattern (firmware: steps_plays); note 0 hashes as
 * the step did before #133, so a migrated pattern plays the same */
export function notePlays(seed: number, loop: number, k: number, j: number, chance = 100): boolean {
  const code = Math.min(19, Math.max(0, Math.round((100 - chance) / 5)));
  return !code || hash32((seed ^ Math.imul(loop, 0x9e3779b9) ^ Math.imul(k + 1, 0x85ebca6b) ^ Math.imul(j, 0xc2b2ae35)) >>> 0) % 100 < 100 - 5 * code;
}
/** does a note with trig condition `c` (track.ts COND_*) play now on track s, on its pass `pass` (a note queued early for
 * the next pass's first step: the next one); every condition but PRE and NEI leaves what it gave for them (engine.c
 * steps_cond, the same) */
export function condPlays(s: StepsState, c: number, pass = s.pass): boolean {
  const b = (c >> 3) & 7, a = c & 7, not = !!(c & COND_NOT);
  if (!b && (a === COND_PRE || a === COND_NEI)) return not !== (a === COND_PRE ? s.pre : !!s.conds.tracks[s.trk - 1]?.pre);
  const r = not !== (b ? pass % (b + 1) === a : a === COND_FILL ? s.conds.fill : a === COND_FIRST && pass === 0);
  s.pre = r;
  return r;
}

/** the pattern a track plays (pats[pat], else its pattern 1) */
export const stepsPattern = (s: StepsState): StepsPattern => s.pats[s.pat] ?? s.pats[0] ?? { notes: [] };
/** pattern p plays now: its notes are the track's */
export function stepsGo(s: StepsState, p: number): void {
  s.pat = p;
  s.notes = stepsPattern(s).notes;
}
/** the end of a pass (engine.c steps_turn): in a song, the next entry's pattern and shift (after the last, the first
 * again); else a queued pattern */
function stepsTurn(s: StepsState): void {
  if (s.once > 1) s.once--; // (play once, #632: at 1 its passes are played; it loops on until the last track ends, D-820)
  const song = s.song.song > 0 ? s.song.songs[s.song.song - 1] : undefined;
  if (song?.length) {
    s.songPos = s.songPos + 1 >= song.length ? 0 : s.songPos + 1;
    const e = song[s.songPos];
    stepsGo(s, e.pat);
    s.shift = s.drum ? 0 : e.shift;
    s.queued = -1;
    return;
  }
  s.shift = 0;
  if (s.queued >= 0) stepsGo(s, s.queued);
  s.queued = -1;
}

const stepCycle = (len: number, dir: number): number => dir === 2 && len > 1 ? 2 * (len - 1) : len;

/** play once (D-820; engine.c steps_turn_at, the same): the sample of this block on which a Steps track's pass ends
 * (stepsTurn), -1 none; from where it stands before the block (s, its parameters p), its clock's steps counted as process
 * will count them (the start, a step half a tick on, the block's ticks: run, tick, ticks and skip, tickSkip, as Voice has
 * them); a reset edge is not foreseen */
export function stepsTurnAt(s: StepsState, p: Readonly<Record<string, number>>, run: boolean, tick: number, ticks: number, n: number, skip = 0): number {
  if (!run) return -1;
  if (!s.run) return 0; // (the start: its first step, a pass's start, on sample 0)
  const x = s.pat > 0 ? s.pats[s.pat] : null;
  const len = Math.min(STEPS_MAX, Math.max(1, x?.len ?? Math.round(p.len ?? 16)));
  const ht = STEPS_RATE_HT[Math.min(STEPS_RATE_HT.length - 1, Math.max(0, x?.rate ?? Math.round(p.rate ?? 4)))];
  const dir = Math.max(0, Math.min(3, Math.round(p.dir ?? 0)));
  let need = s.pos < 0 ? 1 : stepCycle(len, dir) - s.visit, count = s.count, half = s.half; // (steps to the pass's end)
  if (half > 0 && half - 1 < n && (tick < 0 || half - 1 <= tick)) {
    if (--need === 0) return half - 1;
    half = 0;
  }
  if (tick >= 0) {
    if (half > 0 && --need === 0) return tick;
    for (let t = skip; t < ticks; t++)
      if ((count += 2) >= ht) {
        count = 0;
        if (--need === 0) return tick;
      }
  }
  return -1;
}

/** the step a traversal's visit lands on, on its time `loop` round the pattern (engine.c steps_pos_at) */
const stepPos = (s: StepsState, len: number, dir: number, visit: number, loop: number): number =>
  dir === 3 ? hash32((s.seed ^ Math.imul(loop, 0x9e3779b9) ^ Math.imul(visit + 1, 0x85ebca6b)) >>> 0) % len
    : dir === 1 ? len - 1 - visit : dir === 2 && visit >= len ? 2 * (len - 1) - visit : visit;

/** Preview the next visited step without consuming it, also used by live recording. */
function nextStep(s: StepsState, len: number, dir: number): { visit: number; pos: number; loop: number } {
  const visit = s.pos < 0 || s.visit + 1 >= stepCycle(len, dir) ? 0 : s.visit + 1;
  const loop = (s.loop + (visit === 0 ? 1 : 0)) >>> 0;
  return { visit, pos: stepPos(s, len, dir, visit, loop), loop };
}

/** where a note played now into a running track lands (a live take: D-507, D-843; engine.c steps_rec_at, the same): its
 * step and that step's time round the pattern, t the samples from the step's start on the grid (negative: before it) and
 * the micro timing QUANTIZE keeps (undefined: snapped). Snapped (as made), the step is the one playing, or the next once
 * half of this one has passed. Otherwise it is the one whose swung start is nearer (swing: the track's, Q16 past 50 %),
 * and the note keeps all (OFF) or half (50 %) of its distance from that start, in 24ths of a step, at most 23 either way */
function recAt(s: StepsState, len: number, dir: number, swing: number): { at: number; loop: number; t: number; micro?: number } {
  const y = nextStep(s, len, dir), sl = s.sl, ago = s.ago;
  if (s.conds.quant === REC_QUANT_FULL || sl <= 0) {
    const next = sl > 0 && ago * 2 >= sl;
    return next ? { at: y.pos, loop: y.loop, t: ago - sl } : { at: s.pos, loop: s.loop, t: ago };
  }
  const sw = (visit: number): number => (visit & 1 && swing > 0 ? Math.floor((swing * sl) / (50 * 65536)) : 0);
  const d0 = sw(s.visit), d1 = sw(y.visit), next = ago * 2 >= d0 + sl + d1, t = next ? ago - sl : ago, h = Math.floor(sl / 2);
  const x = (t - (next ? d1 : d0)) * (s.conds.quant === REC_QUANT_HALF ? MICRO_STEPS / 2 : MICRO_STEPS);
  const micro = Math.max(-MICRO_MAX, Math.min(MICRO_MAX, Math.trunc((x >= 0 ? x + h : x - h) / sl)));
  return { at: next ? y.pos : s.pos, loop: next ? y.loop : s.loop, t, micro };
}

/** the length and the half ticks a step of the pattern a track plays: its own, else the track's parameters p */
function stepsShape(s: StepsState, p: Readonly<Record<string, number>>): { len: number; ht: number } {
  const x = s.pat > 0 ? s.pats[s.pat] : null;
  return {
    len: Math.min(STEPS_MAX, Math.max(1, x?.len ?? Math.round(p.len ?? 16))),
    ht: STEPS_RATE_HT[Math.min(STEPS_RATE_HT.length - 1, Math.max(0, x?.rate ?? Math.round(p.rate ?? 4)))],
  };
}

/**
 * Song Position (#596; engine.c steps_ff, the same): the transport's start lands `ticks` clock ticks into the song. The
 * track (just set to start: no step yet) takes every step before that tick without a sound, as process takes them from
 * the top: the start's first step, each pass's end with a song's next entry or a queued pattern, its times round the
 * pattern and its passes. The steps within a pass go at once; once its passes repeat (in a song: its whole song, from its
 * second time through), as many repeats as fit go at once. A step comes a step's half ticks after the one before; after
 * a step half a tick on (1/64) a rate of whole ticks waits for the tick after, as process counts. Its half ticks then
 * stand where that tick leaves them (a step half a tick on: `half` samples, tickLen / 2, plus the one the start's sample
 * counts down). Returns the steps the start takes on its first sample: 1 when a step falls on that tick, else 0.
 */
export function stepsFf(s: StepsState, p: Readonly<Record<string, number>>, ticks: number, tickLen: number): number {
  const dir = Math.max(0, Math.min(3, Math.round(p.dir ?? 0))), end = 2 * ticks; // (in half ticks)
  const song = s.song.song > 0 && !!s.song.songs[s.song.song - 1]?.length;
  let { len, ht } = stepsShape(s, p);
  let h = 0, last = 0, seen = 0, aH = 0, aLoop = 0, aPass = 0;
  while (h < end) { // a step falls on half tick h, before the landing
    const r = stepCycle(len, dir) - 1 - s.visit;
    if (s.pos >= 0 && r > 0) { // the steps left before the pass's end
      const m = Math.min(r, Math.floor((end - h - 1) / ht) + 1);
      s.visit += m;
      s.pos = stepPos(s, len, dir, s.visit, s.loop);
      last = h + (m - 1) * ht;
      h = last + ht;
      continue;
    }
    const was = s.pat, fresh = s.pos < 0, loop = (s.loop + 1) >>> 0; // the pass's end, or the start's first step (process's step there)
    stepsTurn(s);
    ({ len, ht } = stepsShape(s, p));
    s.pass = fresh || s.pat !== was ? 0 : s.pass + 1;
    if (fresh) s.pre = false;
    s.pos = stepPos(s, len, dir, 0, loop); // (the next pass from its first step, #1132)
    s.visit = 0;
    s.loop = loop;
    last = h;
    h += ht + (!(ht & 1) && last & 1 ? 1 : 0);
    if (!song || s.songPos === 0) { // a repeat begins: its second and third beginnings measure it
      if (++seen === 2) (aH = last), (aLoop = s.loop), (aPass = s.pass);
      else if (seen === 3) {
        const per = last - aH, k = Math.floor((end - last - 1) / per);
        last += k * per;
        h += k * per;
        s.loop = (s.loop + k * ((s.loop - aLoop) >>> 0)) >>> 0;
        s.pass += k * (s.pass - aPass);
        s.pos = stepPos(s, len, dir, s.visit, s.loop);
      }
    }
  }
  s.count = 0;
  s.half = 0;
  if (h === end) return 1;
  s.count = end - last;
  if (ht & 1 && s.count + 1 === ht) (s.half = Math.max(1, tickLen >> 1) + 1), (s.count = -1);
  return 0;
}

/** a MIDI note as the pitch output gives it: octaves from C4, Q16 rounded half away from zero (as engine.c) */
const stepPitch = (note: number): number => (Math.sign(note - STEP_NOTE) * Math.round((Math.abs(note - STEP_NOTE) * 65536) / 12)) / 65536;

/**
 * Steps: a track of notes (#83, #133). Each note (ModuleInst.notes, track.ts) starts on a step, lasts a number of steps
 * and has a velocity and a chance; a step can hold several (a chord). `len` plays the first steps; a note is cut at the
 * end of its traversal. `dir` selects forward, backward, ping-pong without repeated endpoints, or seeded random.
 * Swing counts visits in time order; live recording previews the same next visit as playback. With nothing in clk it follows the engine's clock while the transport runs: the first step when
 * PLAY starts, then one step per `rate` (STEPS_RATES: half ticks of the 24 ppqn clock, STEPS_RATE_HT), each on the sample
 * its tick falls on; 1/64 is a tick and a half, so every second step lands half a tick (tickLen / 2 samples, rounded down)
 * after a tick. A rising edge in clk is a step instead. reset: the next step is the first. `swing` (50 % straight, 80 % the
 * most) delays every second step by (swing - 50) / 50 of a step. Rates 1/2 and 1/64 and swing past 75 % are a stretch of
 * the range (ParamDef.top): pins, macro ranges and the morph span what they did before (#351). A note sounds for `gate` of its last step (a longer note holds through the
 * steps before it: two steps at most from the last, so a stopped clock lets it end). A note with a flam (format 73) plays
 * twice, on its time and `flam` (FLAM_MS: 10 to 38 ms, at most a step) later, both at its velocity.
 * keys out: every note on / off, transposed, like Main's keys (the instrument's allocator decides the voices; the engine
 * delivers them at the start of the next block). The mono outputs: trig is up while any note sounds (one low sample when
 * a note starts while one sounds), pitch (octaves from C4, plus transpose) and vel (velocity / 127) hold the last note
 * that started. The name travels in its binary record (`data`), the notes in the notes section (patchbin.ts flag bit 4);
 * it runs once (SHARED_TYPES).
 * keys in (#134, after the pins): while the track is armed (the editor's ARM; Engine.arm) the keys played go in and
 * straight through, as the track's own notes: transposed, into keys out and the mono outputs, held until let go (muted
 * too). A cable from Main's keys into it does the same while no track is armed (#138: Main's keys play the track's
 * instrument, the track adds its notes). Other cables into it play no part. The FM-1 does neither (#139).
 */
const steps: ModuleImpl<StepsState> = {
  def: {
    type: 'steps',
    label: 'Steps',
    inputs: [gate('clk'), gate('reset'), control('transpose')],
    outputs: [gate('trig'), control('pitch'), control('vel'), keys('keys')],
    views: [param('grid', 0, 0, 0, { screen: true })],
    params: [
      param('len', 1, STEPS_MAX, 16, { step: 1 }),
      param('rate', 0, STEPS_RATE_PIN_MAX, 4, { step: 1, choices: STEPS_RATES, top: STEPS_RATES.length - 1 }),
      param('swing', 50, SWING_PIN_MAX, 50, { step: 1, unit: '%', top: SWING_MAX }),
      param('gate', 0.01, 1, 0.25, { step: 0.01 }),
      param('dir', 0, 3, 0, { step: 1, choices: ['fwd', 'back', 'ping-pong', 'random'], since: 44 }),
      // Dilla mode (D-844, D-845): every note later (+) or earlier (-) by this many 24ths of a step; each hit moved at
      // random by up to this many, the same on every play of the same pass
      param('feel', -MICRO_MAX, MICRO_MAX, 0, { step: 1, since: 73 }),
      param('human', 0, MICRO_MAX, 0, { step: 1, since: 73 }),
      param('flam', 0, FLAM_MS.length - 1, FLAM_DEFAULT, { step: 1, choices: FLAM_MS.map((ms) => `${ms} ms`), since: 73 }),
    ],
    data: TRACK_NAME_MAX,
  },
  init: () => ({ notes: [], pats: [{ notes: [] }], pat: 0, queued: -1, songPos: -1, shift: 0, drum: false, rows: [], song: { song: 0, songs: [] }, pitch: 0, vel: STEP_VEL / 127, seed: 0, mute: false, rmute: [0, 0, 0, 0], once: 0, onceAt: -1, run: false, c1: 0, r1: 0, count: 0, pos: -1, visit: 0, loop: 0, pass: 0, pre: false, trk: 0, conds: { fill: false, tracks: [], hits: [], quant: REC_QUANT_FULL }, early: -1, half: 0, pend: 0, pstep: 0, snd: [], gap: false, since: -1, period: 0, ev: [], coalesce: false, evSnapshot: [], thru: [], thruSnapshot: [], rec: false, ago: 0, sl: 0, rin: [], took: [] }),
  seed(s, seed) {
    s.seed = seed;
  },
  process(c, s) {
    const q16 = (v: number | undefined): number => Math.round((v ?? 0) * 65536);
    const v = c.voice;
    if (s.queued >= 0 && !v.run) { // stopped: a chosen pattern plays at once
      stepsGo(s, s.queued);
      s.queued = -1;
    }
    // the pattern's own length and rate, else the track's (a pattern switch at the end of a pass changes them)
    let len = 0, ht = 0, step = 0;
    const shape = (): void => {
      ({ len, ht } = stepsShape(s, c.p));
      step = Math.floor((ht * v.tickLen) / 2); // a step's samples at the clock's rate
    };
    shape();
    const dir = Math.max(0, Math.min(3, Math.round(c.p.dir ?? 0)));
    const swing = q16(c.p.swing ?? 50) - 50 * 65536;
    const gate = q16(c.p.gate ?? 0.25);
    const ext = !!c.connected.clk;
    const { clk, reset, transpose } = c.inp;
    const emit = (key: number, vel: number, snapshot?: ReadonlyMap<number, number>): void => {
      if (s.coalesce && !(key & 128)) for (let j = s.ev.length - 2; j >= 0; j -= 2) {
        if ((s.ev[j] & 127) !== key) continue;
        if (s.ev[j] & 128) { s.ev.splice(j, 2); s.evSnapshot.splice(j / 2, 1); return; }
        break;
      }
      s.ev.push(key, vel); s.evSnapshot.push(snapshot);
    };
    const end = (j: number): void => {
      emit(s.snd[j].key, 0);
      s.snd.splice(j, 1);
    };
    // a step's samples as a note's length counts them (fire, the hits to come)
    const slNow = (): number => (ext && s.period > 0 ? s.period : ext ? 6 * v.tickLen : step);
    // a note's samples from here: through to the next step while more follow (two steps at most), else the gate of a step
    // (of a ratchet's hit: of the samples between its hits)
    const hold = (left: number, sl: number, every = 0): number => (left > 0 ? 2 * sl : Math.max(1, Math.floor((gate * (every || sl)) / 65536)));
    const semisAt = (i: number): number => Math.floor((q16(transpose[i]) * 12 + 32768) / 65536);
    // a note starts sounding on key `key` (a note on the same key ends first, the oldest when TRACK_POLY sound)
    const start = (key: number, vel: number, left: number, cnt: number, dr?: number): void => {
      const same = s.snd.findIndex((x) => x.key === key);
      if (same >= 0) end(same);
      if (s.snd.length >= TRACK_POLY) end(0);
      s.snd.push({ key, left, cnt, ...(dr ? { dr } : {}) });
      emit(key | 0x80, vel);
    };
    // the hits to come (#675, #677): one more hit of slot h's note now, on sample i; muted, the note's hits go
    const pool = s.conds.hits;
    const hit = (h: number, i: number): void => {
      const e = pool[h]!;
      if (s.mute || rowMuted(s.rmute, e.note)) {   // (a drum row muted, #1510: its note's hits go too)
        pool[h] = null;
        return;
      }
      const note = Math.max(0, Math.min(127, e.note + s.shift)), last = e.hits === 1, left = last ? e.left : 0;
      const was = s.snd.some((x) => x.cnt > 0);
      start(Math.max(0, Math.min(127, note + semisAt(i))), e.vel, left, hold(left, slNow(), e.flam ? 0 : e.every), last && e.wrap ? SND_WRAP : 0);
      s.pitch = stepPitch(note);
      s.vel = e.vel / 127;
      s.gap = was;
      e.early = -1;
      if (--e.hits > 0) e.cnt = e.every;
      else pool[h] = null;
    };
    // a note's hits queued in the first free slot, the first `cnt` samples from now (none free: they are not played)
    const queue = (n: StepNote, cnt: number, every: number, hits: number, left: number, early: number): void => {
      const h = pool.indexOf(null);
      if (h >= 0) pool[h] = { trk: s.trk, note: n.note, vel: n.vel, left, hits, every, cnt, wrap: !!n.wrap, flam: !!n.flam, early };
    };
    // a note's hits and the samples between them (step length sl): a ratchet's (#675) a step's 1 / ratchet apart, a flam's
    // two the track's FLAM apart (at most a step); a drone plays once
    const flamS = flamSamples(c.p.flam ?? FLAM_DEFAULT, c.sr);
    const hitsOfNote = (n: StepNote, sl: number): { r: number; every: number } => {
      if (isDrone(n)) return { r: 1, every: 0 };
      if (n.flam) return { r: 2, every: Math.max(1, Math.min(flamS, sl)) };
      const r = n.ratchet ?? 1;
      return { r, every: r > 1 ? Math.max(1, Math.floor(sl / r)) : 0 };
    };
    // a note's chance or trig condition judged (j: its place among its step's notes; loop, pass: the step's)
    const judge = (n: StepNote, k: number, j: number, loop: number, pass: number): boolean => {
      if (n.cond) return condPlays(s, n.cond, pass);
      if (Math.min(19, Math.max(0, Math.round((100 - (n.chance ?? 100)) / 5)))) return (s.pre = notePlays(s.seed, loop, k, j, n.chance));
      return true;
    };
    // a note's micro timing as it plays (D-844, D-845; engine.c steps_feel, the same): its own, the track's feel, its Drum
    // map row's offset (the first map the track plays directly or through a bypassed Arpeggiator, with a row on its note)
    // and the humanize, hashed from the seed, the time round the pattern, the step and the note, so the same pass plays
    // the same; at most 23 either way
    const feel = Math.round(c.p.feel ?? 0), human = Math.round(c.p.human ?? 0);
    const microOf = (n: StepNote, k: number, loop: number): number => {
      let m = (n.micro ?? 0) + feel;
      for (const p of s.rows) {
        const r = DRUM_MAP_DEFAULT.findIndex((d, i) => Math.max(0, Math.min(127, Math.round(p[`n${i + 1}`] ?? d.note))) === n.note);
        if (r >= 0) {
          m += Math.round(p[`off${r + 1}`] ?? 0);
          break;
        }
      }
      if (human > 0)
        m += (hash32((s.seed ^ Math.imul(loop, 0x9e3779b9) ^ Math.imul(k + 1, 0x85ebca6b) ^ Math.imul(n.note + 1, 0xc2b2ae35) ^ 0x68756d61) >>> 0) % (2 * human + 1)) - human;
      return Math.max(-MICRO_MAX, Math.min(MICRO_MAX, m));
    };
    // a swung step's delay: every second visit (engine.c, the same)
    const swingOf = (visit: number): number => {
      const sw = ext ? s.period : step;
      return visit & 1 && swing > 0 && sw > 0 ? Math.floor((swing * sw) / (50 * 65536)) : 0;
    };
    const fire = (k: number, i: number): void => {
      const sl = slNow();
      const semis = semisAt(i);
      const keyOf = (n: StepNote): number => Math.max(0, Math.min(127, Math.max(0, Math.min(127, n.note + s.shift)) + semis));
      // a drone holds while its note is still a drone of the pattern playing, at the key it sounds (#384); else its gate tail
      const lives = (x: StepsSound): boolean => s.notes.some((n) => n.at === ((x.dr ?? 0) & 0x7f) - 1 && isDrone(n) && keyOf(n) === x.key);
      for (const x of s.snd)
        if (x.left > 0 && x.cnt > 0 && !s.mute) {
          if (!((x.dr ?? 0) & 0x7f)) x.cnt = hold(--x.left, sl);
          else if (lives(x)) x.cnt = hold(1, sl);
          else x.cnt = hold(x.left = 0, sl);
        }
      for (const e of pool) if (e?.trk === s.trk && e.left > 0 && !s.mute) e.left--; // (the hits to come count the step too)
      const early = s.early;
      s.early = -1;
      if (s.mute || (s.once === 1 && s.onceAt >= 0 && i >= s.onceAt)) return; // (play once: its passes played, it loops on until the last track's end, then no note more: D-820)
      // notes queued early for a step: this one's first hit now, if the clock came early; another step's go (a reset)
      for (let h = 0; h < pool.length; h++) {
        const e = pool[h];
        if (e?.trk !== s.trk || e.early < 0) continue;
        if (e.early === k) hit(h, i);
        else pool[h] = null;
      }
      const was = s.snd.some((x) => x.cnt > 0);
      let j = 0, any = false;
      for (const n of s.notes) {
        if (n.at !== k) continue;
        const drone = isDrone(n), m = drone ? 0 : microOf(n, k, s.loop);
        if (early === k && m < 0) { // (judged and queued at the step before: #677)
          j++;
          continue;
        }
        const plays = judge(n, k, j++, s.loop, s.pass);
        if (plays && !rowMuted(s.rmute, n.note)) {   // (judged as ever; a note of a drum row muted starts nothing, #1510)
          const note = Math.max(0, Math.min(127, n.note + s.shift)); // (a song entry's shift)
          const key = Math.max(0, Math.min(127, note + semis));
          if (drone && s.snd.some((x) => x.dr === (SND_WRAP | (k + 1)) && x.key === key && x.cnt > 0)) continue; // (tied onto itself)
          // a note tied across the loop point counts its length on into the next pass; a drone holds (#384)
          const left = drone ? 1 : n.wrap ? n.len - 1 : Math.min(n.len, Math.max(1, stepCycle(len, dir) - s.visit)) - 1;
          // a ratchet's hits (#675) a step's 1 / ratchet apart, each the gate of that long, the last one its length; a flam's
          // two its track's FLAM apart, each as long as a note; micro timing (#677) late: all of them later (early:
          // on the step, unless queued at the step before)
          const { r, every } = hitsOfNote(n, sl);
          const off = m > 0 ? Math.trunc((m * sl) / MICRO_STEPS) : 0;
          if (off > 0) {
            queue(n, off, every, r, left, -1);
            continue;
          }
          start(key, n.vel, r > 1 ? 0 : left, hold(r > 1 ? 0 : left, sl, n.flam ? 0 : every), n.wrap && r === 1 ? (drone ? SND_WRAP | (k + 1) : SND_WRAP) : 0);
          if (r > 1) queue(n, every, every, r - 1, left, -1);
          s.pitch = stepPitch(note);
          s.vel = n.vel / 127;
          any = true;
        }
      }
      if (any) s.gap = was;
      // micro timing early (#677): the next step's early notes are judged now and queued to play before it starts, within
      // the pass, or into the next pass when it plays this pattern again (no song, nothing queued, not play once)
      const y = nextStep(s, len, dir);
      if (y.visit === 0 && (s.song.songs[s.song.song - 1]?.length || s.queued >= 0 || s.once)) return;
      const pass = y.visit === 0 ? s.pass + 1 : s.pass, ahead = sl - swingOf(s.visit) + swingOf(y.visit);
      let jj = 0;
      for (const n of s.notes) {
        if (n.at !== y.pos) continue;
        const m = isDrone(n) ? 0 : microOf(n, y.pos, y.loop);
        if (m >= 0 || !judge(n, y.pos, jj, y.loop, pass)) {
          jj++;
          continue;
        }
        jj++;
        const left = n.wrap ? n.len - 1 : Math.min(n.len, Math.max(1, stepCycle(len, dir) - y.visit)) - 1;
        const { r, every } = hitsOfNote(n, sl);
        queue(n, Math.max(1, ahead + Math.trunc((m * sl) / MICRO_STEPS)), every, r, left > 0 ? left + 1 : 0, y.pos);
      }
      s.early = y.pos;
    };
    if (!ext && !v.run && s.run) { // stopped: the hits to come go
      for (let h = 0; h < pool.length; h++) if (pool[h]?.trk === s.trk) pool[h] = null;
      s.early = -1;
    }
    const live = s.rec && s.pos >= 0 && s.sl > 0 && (ext || v.run);
    if (s.thru.length) {
      // the armed track's keys in: each into keys out (transposed as the track's notes) and the mono outputs; recording
      // live, a note lands on the nearest step (recAt) and lasts the whole steps it was held (at least one)
      const semis = Math.floor((q16(transpose[0]) * 12 + 32768) / 65536);
      for (let e = 0; e < s.thru.length; e += 2) {
        const note = s.thru[e] & 0x7f, vel = s.thru[e + 1] & 0x7f;
        const at = s.snd.findIndex((x) => x.thru === note);
        if (at >= 0) end(at);
        const r = s.rin.findIndex((x) => x.note === note);
        if (r >= 0) {
          const x = s.rin.splice(r, 1)[0];
          // held round the loop back to where it started, or beyond: a drone (#384, D-819), which has no micro timing
          const held = Math.max(1, Math.round(x.t / s.sl)), drone = held >= stepCycle(len, dir);
          const n: StepNote = drone ? { at: x.at, len: STEPS_MAX, note, vel: x.vel, wrap: true } : { at: x.at, len: Math.min(STEPS_MAX, held), note, vel: x.vel, ...(x.micro ? { micro: x.micro } : {}) };
          s.took.push({ note: n, loop: x.loop, ...(!drone && x.micro !== undefined ? { timed: true } : {}) });
        }
        if (!(s.thru[e] & 0x80)) continue;
        if (live) s.rin.push({ ...recAt(s, len, dir, swing), note, vel });
        const was = s.snd.some((x) => x.cnt > 0);
        const key = Math.max(0, Math.min(127, note + semis));
        const same = s.snd.findIndex((x) => x.key === key);
        if (same >= 0) end(same);
        if (s.snd.length >= TRACK_POLY) end(0);
        s.snd.push({ key, left: 0, cnt: 1, thru: note });
        emit(key | 0x80, s.thru[e + 1], s.thruSnapshot[e / 2]); // (with the key's channel: Engine.trackKeys)
        s.pitch = stepPitch(note);
        s.vel = vel / 127;
        s.gap = was;
      }
      s.thru.length = 0;
      s.thruSnapshot.length = 0;
    }
    for (let i = 0; i < c.n; i++) {
      let adv = 0;
      if (reset[i] >= 0.5 && s.r1 < 0.5) s.pos = -1;
      s.r1 = reset[i];
      if (ext) {
        if (s.since >= 0 && s.since < 8388608) s.since++;
        if (clk[i] >= 0.5 && s.c1 < 0.5) {
          if (s.since > 0) s.period = s.since;
          s.since = 0;
          adv++;
        }
        s.c1 = clk[i];
      } else {
        if (i === 0 && v.run && !s.run) {
          s.count = 0;
          s.half = 0;
          s.pos = -1;
          s.songPos = -1; // (a song starts again from its first entry)
          if (v.ff) { // (a Song Position: the steps up to it without a sound, #596)
            adv += stepsFf(s, c.p, v.ff, v.tickLen);
            shape();
          } else adv++;
        }
        if (s.half > 0 && v.run && --s.half === 0) adv++;
        if (v.run && i === v.tick) {
          if (s.half > 0) { // (the clock came early: the step half a tick on is now)
            s.half = 0;
            adv++;
          }
          for (let t = v.tickSkip ?? 0; t < v.ticks; t++)
            if ((s.count += 2) >= ht) {
              s.count = 0;
              adv++;
            }
          if (ht & 1 && s.count + 1 === ht) { // the next step falls half a tick from now (1/64)
            s.half = Math.max(1, v.tickLen >> 1);
            s.count = -1;
          }
        }
      }
      for (let h = 0; h < pool.length; h++) { // the hits to come (#675, #677), in slot order
        const e = pool[h];
        if (e?.trk === s.trk && --e.cnt === 0) hit(h, i);
      }
      if (s.pend > 0 && --s.pend === 0 && (dir === 0 || s.pstep < len)) fire(s.pstep, i);
      s.ago++;
      for (; adv > 0; adv--) {
        const next = nextStep(s, len, dir);
        if (next.visit === 0) { // the end of a pass: a song's next entry, a queued pattern
          const was = s.pat, fresh = s.pos < 0;
          stepsTurn(s);
          shape();
          next.pos = stepPos(s, len, dir, 0, next.loop); // (the next pass from its first step, #1132)
          s.pass = fresh || s.pat !== was ? 0 : s.pass + 1; // (trig conditions: its passes of the pattern, #674)
          if (fresh) s.pre = false;
        }
        // In the new play modes a live length edit can end the pass before an old note's countdown does: such a note ends
        // after this sample, so a note starting now still gets its low trig sample. A note whose countdown ran out keeps
        // its gate tail. Forward keeps its older behaviour (D-538).
        if (next.visit === 0 && dir !== 0)
          for (const x of s.snd)
            if (x.thru === undefined && !x.dr && x.left > 0 && x.cnt > 0) { x.left = 0; x.cnt = 1; }
        s.pos = next.pos; s.visit = next.visit; s.loop = next.loop;
        const sl = ext ? s.period : step;
        s.ago = 0;
        s.sl = sl;
        const d = s.visit & 1 && swing > 0 && sl > 0 ? Math.floor((swing * sl) / (50 * 65536)) : 0;
        if (d > 0) {
          s.pend = d;
          s.pstep = s.pos;
        } else fire(s.pos, i);
      }
      const up = !s.gap && s.snd.some((x) => x.cnt > 0) ? 1 : 0;
      c.out.trig[i] = up;
      c.out.keys[i] = up;
      c.out.pitch[i] = s.pitch + transpose[i];
      c.out.vel[i] = s.vel;
      if (s.gap) s.gap = false;
      else
        for (let j = s.snd.length - 1; j >= 0; j--)
          if (s.snd[j].cnt > 0 && s.snd[j].thru === undefined && --s.snd[j].cnt === 0) end(j);
    }
    for (const x of s.rin) if (x.t < RIN_T_MAX) x.t += c.n;
    s.run = v.run;
  },
};

/** a Drum map's rows (#137) and their defaults: General MIDI drum notes (36 kick, 38 snare, 39 clap, 42 closed hat, 46 open
 * hat, 45 low tom, 37 rim, 56 cowbell; NOTE_NAMES calls 36 C2) and the names the roll shows */
export { DRUM_ROWS };
export const DRUM_MAP_DEFAULT: readonly { name: string; note: number }[] = [
  { name: 'KICK', note: 36 }, { name: 'SNARE', note: 38 }, { name: 'CLAP', note: 39 }, { name: 'CL HAT', note: 42 },
  { name: 'OP HAT', note: 46 }, { name: 'LOW TOM', note: 45 }, { name: 'RIM', note: 37 }, { name: 'COWBELL', note: 56 },
];

/** a Drum map's row r (0..7) as the editor names it: its own name, else the default */
export const drumRowName = (names: readonly string[] | undefined, r: number): string => names?.[r] || DRUM_MAP_DEFAULT[r]?.name || `ROW ${r + 1}`;

/** a Drum map as it runs: each row's gate (0 / 1) and velocity (0..1), the rows whose gate restarts this block (a low first
 * sample), and the notes the engine delivered (key | 0x80, velocity 1..127 / key, 0), taken at the start of the block */
export interface DrumMapState { gate: number[]; vel: number[]; gap: number; ev: number[]; held: number[] }

/** a Drum map lets go of every row at once (all notes off, its keys' source switched): the keys it held too */
export function dropRows(s: DrumMapState): void {
  s.gate.fill(0);
  s.held.fill(0);
}

/** a white key's place among the white keys of its octave, a black key's the white key's below it (#184) */
const WHITE_AT = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
/** the white keys of an octave, bit n = semitone n (C D E F G A B) */
const WHITE_KEYS = 0xab5;
/**
 * The rows a key plays on a Drum map with `repeat` on (#184; engine.c dm_rows the same), bit r = row r: the rows' keys,
 * lowest to highest, are a block that repeats up and down the keybed, so every key plays a row. When every row is on a
 * white key the block is counted in white keys and a black key plays the row of the white key below it (rows on F3..F4
 * repeat every eight white keys: the next block starts on G4); otherwise it is counted in semitones, and keys that fall on
 * no row in the block stay silent.
 */
export function drumRowsOf(notes: readonly number[], key: number): number {
  const white = notes.every((n) => (WHITE_KEYS >> n % 12) & 1);
  const place = (k: number): number => (white ? Math.floor(k / 12) * 7 + WHITE_AT[k % 12] : k);
  const at = notes.map(place), lo = Math.min(...at), period = Math.max(...at) - lo + 1;
  const x = (((place(key) - lo) % period) + period) % period;
  let rows = 0;
  at.forEach((a, r) => { if (a - lo === x) rows |= 1 << r; });
  return rows;
}

/**
 * Drum map (#137): keys in, eight rows out. A row's note (n1..n8, General MIDI drums by default) held in the keys raises
 * its gate (g1..g8) while it is down and sets its velocity output (v1..v8, velocity / 127, kept after); a row hit again
 * while its gate is up (or let go and hit again in one block) gets one low sample first, so the drum restarts. The keys come as an allocator's do (Main's, or a
 * Steps track's keys out: the engines deliver the notes at the start of the next block; poly.ts keysInto); its record's
 * data byte says from where (0 none, 1 Main's keys, 2 + the module index of the Steps module). Row names (ModuleInst.names)
 * are the editor's (the roll's rows); it runs once. With `repeat` on (#184) the rows' keys repeat over the keybed
 * (drumRowsOf), so every key plays a row; a row that another key still holds up neither restarts nor takes the new
 * velocity, and its gate falls when the last of its keys is let go.
 */
const drummap: ModuleImpl<DrumMapState> = {
  def: {
    type: 'drummap',
    label: 'Drum map',
    inputs: [keys('keys')],
    outputs: Array.from({ length: DRUM_ROWS }, (_, r) => [gate(`g${r + 1}`), control(`v${r + 1}`)]).flat(),
    params: [
      ...DRUM_MAP_DEFAULT.map((d, r) => param(`n${r + 1}`, 0, 127, d.note, { step: 1, choices: NOTE_NAMES })),
      // the rows repeat over the keybed, so every key plays one (#184; off: only the rows' own keys)
      param('repeat', 0, 1, 0, { step: 1, choices: ['off', 'on'], toggle: true, since: 35 }),
      // each row's feel (D-844): the notes of the Steps track that plays the map directly, on that row's note, later (+) or
      // earlier (-) by this many 24ths of a step (the late snare)
      ...DRUM_MAP_DEFAULT.map((_, r) => param(`off${r + 1}`, -MICRO_MAX, MICRO_MAX, 0, { step: 1, since: 73 })),
    ],
    data: 1,
  },
  init: () => ({ gate: Array(DRUM_ROWS).fill(0), vel: Array(DRUM_ROWS).fill(0), gap: 0, ev: [], held: Array(128).fill(0) }),
  process(c, s) {
    let fell = 0; // (a row let go and hit again in one block restarts too)
    const notes = DRUM_MAP_DEFAULT.map((d, r) => Math.max(0, Math.min(127, Math.round(c.p[`n${r + 1}`] ?? d.note))));
    const repeat = Math.round(c.p.repeat ?? 0) >= 1;
    for (let e = 0; e < s.ev.length; e += 2) {
      const key = s.ev[e] & 0x7f, on = s.ev[e] & 0x80;
      const rows = repeat ? drumRowsOf(notes, key) : 0;
      // (repeat: the rows another key still holds up, which this key neither restarts nor lets fall)
      let other = 0;
      if (repeat) {
        s.held[key] = on ? 1 : 0;
        for (let k = 0; k < 128; k++) if (s.held[k] && k !== key) other |= drumRowsOf(notes, k);
      }
      for (let r = 0; r < DRUM_ROWS; r++) {
        if (repeat ? !((rows >> r) & 1) : Math.round(c.p[`n${r + 1}`] ?? DRUM_MAP_DEFAULT[r].note) !== key) continue;
        if ((other >> r) & 1) continue;
        if (!on) {
          if (s.gate[r]) fell |= 1 << r;
          s.gate[r] = 0;
        } else {
          if (s.gate[r] || (fell >> r) & 1) s.gap |= 1 << r;
          s.gate[r] = 1;
          s.vel[r] = s.ev[e + 1] / 127;
        }
      }
    }
    s.ev.length = 0;
    for (let r = 0; r < DRUM_ROWS; r++) {
      const g = c.out[`g${r + 1}`], v = c.out[`v${r + 1}`];
      g.fill(s.gate[r], 0, c.n);
      if ((s.gap >> r) & 1) g[0] = 0;
      v.fill(s.vel[r], 0, c.n);
    }
    s.gap = 0;
  },
};

/** the phase distortion oscillator's waveforms, after the Casio CZ: five bends of a sine's phase, then the three resonance
 * windows (falling ramp, triangle, trapezoid) */
export const PD_WAVES = ['saw', 'square', 'pulse', 'dbl sine', 'saw-pulse', 'reso 1', 'reso 2', 'reso 3'];
/** the first resonance waveform in PD_WAVES */
export const PD_RESO = 5;
/** the five bends at full DCW, as the bent phase minus the ramp u (cycles): from u = x on, b + slope (u - x). The bend is
 * continuous (so is the wave); slope -1 holds the sine where it is. Saw: half the sine in 7/8 of the cycle, the rest in 1/8;
 * square: the sine held at its peak and trough; pulse: the whole sine in the first 1/8, then held; double sine: each half
 * of the cycle bent as the saw; saw-pulse: the saw's bend in the first half, then held. (engine.c PD_X, PD_B, PD_K) */
export const PD_SEGS: [number, number, number][][] = [
  [[0, 0, -3 / 7], [0.875, -0.375, 3]],
  [[0, 0, 1], [0.125, 0.125, -1], [0.375, -0.125, 1], [0.625, 0.125, -1], [0.875, -0.125, 1]],
  [[0, 0, 7], [0.125, 0.875, -1]],
  [[0, 0, -3 / 7], [0.4375, -0.1875, 3], [0.5, 0, -3 / 7], [0.9375, -0.1875, 3]],
  [[0, 0, 1 / 7], [0.4375, 0.0625, 7], [0.5, 0.5, -1]],
];
/** each bend's steepest slope: at full DCW the bent phase runs up to 1 + this many times as fast as the note */
export const PD_STEEP = [3, 1, 7, 3, 7];
/** the band limit: the fastest part of the bent wave (and the resonance sine) stays below this fraction of the sample rate */
export const PD_FMAX = 0.25;
/** the resonance range's top, octaves */
export const PD_RANGE_MAX = 5;

interface PdState {
  phase: number;
  /** the resonance sine's phase, restarted every cycle */
  r: number;
  /** the cycle is an odd one (the second waveform's) */
  odd: number;
  s1: number;
}

/**
 * Phase distortion oscillator, after the Casio CZ. It reads a sine with its phase bent: `dcw` (the parameter plus the
 * input, 0..1) scales the bend, 0 is a sine and 1 the full shape (PD_SEGS). The resonance waveforms are a sine restarted
 * every cycle, raised by dcw x `range` octaves, faded by a window (reso 1 a falling ramp, 2 a triangle, 3 a trapezoid).
 * `wave2` plays a second waveform on every other cycle, as the CZ's line does (so the pattern repeats every two cycles:
 * an octave down when the two differ). The band limit: dcw is held back as the note rises so the bent sine never runs
 * faster than PD_FMAX of the sample rate, and the resonance stops rising there; worked out once a block from the block's
 * first pitch. pm: phase modulation in radians (x `pm`), as the oscillator's plain path (no oversampling). sync: a rising
 * edge restarts the cycle (and the first waveform).
 */
const pd: ModuleImpl<PdState> = {
  def: {
    type: 'pd',
    label: 'PD Osc',
    inputs: [control('pitch'), control('dcw'), audio('pm'), gate('sync')],
    outputs: [audio('out')],
    params: [
      param('wave', 0, PD_WAVES.length - 1, 0, { step: 1, choices: PD_WAVES }),
      param('wave2', 0, PD_WAVES.length, 0, { step: 1, choices: ['off', ...PD_WAVES] }),
      param('dcw', 0, 1, 0.5, { step: 0.01, input: 'dcw', rest: (p, cv) => (p.dcw ?? 0.5) + cv }),
      param('range', 0, PD_RANGE_MAX, 3, { step: 0.01, unit: 'oct' }),
      param('coarse', -48, 48, 0, { step: 1, unit: 'st', pitch: 'semitones' }),
      param('fine', -100, 100, 0, { step: 1, unit: 'ct', pitch: 'cents' }),
      param('pm', 0, 8, 0, PM_INDEX),
      param('level', 0, 1, 0.8, { step: 0.01 }),
    ],
  },
  init: () => ({ phase: 0, r: 0, odd: 0, s1: 0 }),
  process(c, s) {
    const { pitch, dcw, pm, sync } = c.inp;
    const out = c.out.out;
    const base = (c.p.coarse ?? 0) / 12 + (c.p.fine ?? 0) / 1200;
    const w1 = Math.min(PD_WAVES.length - 1, Math.max(0, Math.round(c.p.wave ?? 0)));
    const w2p = Math.min(PD_WAVES.length, Math.max(0, Math.round(c.p.wave2 ?? 0)));
    const alt = w2p > 0 ? 1 : 0;
    const w2 = alt ? w2p - 1 : w1;
    const d0 = c.p.dcw ?? 0.5;
    const range = Math.min(PD_RANGE_MAX, Math.max(0, c.p.range ?? 3));
    const idx = c.connected.pm ? (c.p.pm ?? 0) : 0;
    const lvl = c.p.level ?? 1;
    const K = 1 / (2 * Math.PI);
    // the band limit from the block's first pitch: room = how many times the note fits below PD_FMAX; a bend's dcw at most
    // (room - 1) / steepness, a resonance's rise at most log2(room) octaves
    const room = PD_FMAX / Math.min((C4 * Math.pow(2, pitch[0] + base)) / c.sr, 0.45);
    const cap = (w: number): number => (w < PD_RESO ? Math.min(1, Math.max(0, (room - 1) / PD_STEEP[w])) : 0);
    const cap1 = cap(w1), cap2 = cap(w2);
    // the resonance's ratio 2^(dcw x range): worked out at the block's first and last sample, a straight line between
    const lim = Math.max(0, Math.log2(room));
    const ratioAt = (i: number): number => Math.pow(2, Math.min(Math.min(1, Math.max(0, d0 + dcw[i])) * range, lim));
    const m0 = ratioAt(0), dm = c.n ? (ratioAt(c.n - 1) - m0) / c.n : 0;
    const dts = incRamp(0, pitch, c.n, base, c.sr);
    for (let i = 0; i < c.n; i++) {
      const dt = dts[i];
      // a new cycle (or a sync) restarts the resonance sine at the phase the ramp has reached, times its ratio
      let fresh = false;
      if (sync[i] >= 0.5 && s.s1 < 0.5) {
        s.phase = s.odd = 0;
        fresh = true;
      }
      s.s1 = sync[i];
      s.phase += dt;
      if (s.phase >= 1) {
        s.phase -= 1;
        s.odd ^= 1;
        fresh = true;
      }
      const second = s.odd & alt;
      const w = second ? w2 : w1;
      const d = Math.min(1, Math.max(0, d0 + dcw[i]));
      const pmo = idx ? idx * pm[i] * K : 0;
      const u = s.phase;
      let y: number;
      if (w < PD_RESO) {
        const seg = PD_SEGS[w];
        let j = seg.length - 1;
        while (u < seg[j][0]) j--;
        const [x, b, k] = seg[j];
        y = Math.sin(2 * Math.PI * (u + Math.min(d, second ? cap2 : cap1) * (b + k * (u - x)) + pmo));
      } else {
        const ratio = m0 + dm * i;
        s.r = fresh ? u * ratio : s.r + Math.min(dt * ratio, 0.45);
        s.r -= Math.floor(s.r);
        const win = w === PD_RESO ? 1 - u : w === PD_RESO + 1 ? 1 - Math.abs(2 * u - 1) : Math.min(4 * u, 2 - 2 * u, 1);
        y = win * Math.sin(2 * Math.PI * (s.r + pmo));
      }
      out[i] = y * lvl;
    }
  },
};

/** the Selector's positions: inputs in1..in8, gates g1..g8, values v1..v8 */
export const SELECT_N = 8;
/** the position a Selector plays (1..count): `pos` plus the `pos` input, which spans the positions in use (0..1 = 1..count),
 * rounded to the nearest (the firmware: round_q16) */
export const selectPos = (pos: number, count: number, cv: number): number => {
  const n = Math.min(SELECT_N, Math.max(2, Math.round(count)));
  return Math.min(n, Math.max(1, Math.floor(pos + cv * (n - 1) + 0.5)));
};
/** the positions a Selector uses (2..SELECT_N, its `count`) */
export const selectCount = (params: Record<string, number>): number => Math.min(SELECT_N, Math.max(2, Math.round(params.count ?? SELECT_N)));
/**
 * The range a row of this module's parameter offers (#358): a Selector's position spans the positions in use, 1..count,
 * so the card, the knobs and a typed value never pick one that plays nothing (the FM-1: pages_ui.c row_top); a free
 * Delay's time spans 1 ms to what its line holds (delayReach). Any other parameter: its own definition.
 */
export function rowRange(type: string, params: Record<string, number>, pd: ParamDef): ParamDef {
  if (type === 'delay' && pd.name === 'time' && (params.sync ?? 0) < 0.5) {
    const reach = delayReach(params);
    return { ...pd, max: Math.min(pd.max, reach), top: reach > pd.max ? reach : undefined, browserMax: undefined };
  }
  if (type !== 'select' || pd.name !== 'pos') return pd;
  return { ...pd, max: selectCount(params), top: undefined, browserMax: undefined };
}
/** the longest free time a Delay plays, whole ms: its length times its rate's k (#659: twice at 22k, four times at 11k),
 * half of it with ping-pong (each side has half the line; the FM-1: pages_ui.c row_top) */
export const delayReach = (params: Record<string, number>): number => {
  const l = Math.min(DELAY_LENGTH_MAX, Math.max(DELAY_LENGTH_MIN, Math.round(params.length ?? DELAY_LENGTH_DEFAULT))) * delayRateK(params.rate ?? 0);
  return Math.max(DELAY_TIME_MIN, (params.pingpong ?? 0) >= 0.5 ? Math.floor(l / 2) : l);
};
/** what a Selector's crossfade moves its weights by each sample (Q16, as the firmware: an integer increment, so both engines
 * fade alike); 65536 or more: it switches at once */
export const selectFadeInc = (fade: number, sr: number): number => {
  const samples = Math.floor((Math.round(fade * 65536) * Math.floor((sr * 65536) / 1000)) / 2 ** 32);
  return samples > 0 ? Math.floor(65536 / samples) : 65536;
};
/** a Selector as it runs: each input's weight (Q16 integers; one of them 65536 when settled), the position chosen (0-based,
 * -1 before the first block) and whether a crossfade is under way */
export interface SelectState { w: number[]; k: number; fading: boolean }
/** the Selector's port and parameter names by position (built once: no string is made per block) */
const SEL_IN = Array.from({ length: SELECT_N }, (_, j) => `in${j + 1}`);
const SEL_V = Array.from({ length: SELECT_N }, (_, j) => `v${j + 1}`);
const SEL_G = Array.from({ length: SELECT_N }, (_, j) => `g${j + 1}`);

/**
 * Selector (#351): a stepped switch. `pos` (1..8, with the `pos` input: 0..1 spans 1..count) chooses one of the inputs
 * in1..in8; `out` is that input plus its value (v1..v8: with nothing patched in, the Selector is a table of values), and
 * the gate of that position (g1..g8) is high, the others low, so one choice can switch several things at once. The
 * position is read once per block (the `pos` input's first sample). `fade` (ms) crossfades from the inputs playing to the
 * chosen one when the position changes, against clicks; 0 switches at once.
 */
const select: ModuleImpl<SelectState> = {
  def: {
    type: 'select',
    label: 'Selector',
    inputs: [control('pos'), ...Array.from({ length: SELECT_N }, (_, k) => audio(`in${k + 1}`))],
    thru: 'in1',
    outputs: [audio('out'), ...Array.from({ length: SELECT_N }, (_, k) => gate(`g${k + 1}`))],
    params: [
      param('pos', 1, SELECT_N, 1, { step: 1, input: 'pos', rest: (p, cv) => selectPos(p.pos ?? 1, p.count ?? SELECT_N, cv) }),
      param('count', 2, SELECT_N, SELECT_N, { step: 1 }),
      param('fade', 0, 100, 0, { step: 0.1, unit: 'ms' }),
      ...Array.from({ length: SELECT_N }, (_, k) => param(`v${k + 1}`, -4, 4, 0, { step: 0.001 })),
    ],
  },
  init: () => ({ w: Array(SELECT_N).fill(0), k: -1, fading: false }),
  process(c, s) {
    const k = selectPos(c.p.pos ?? 1, c.p.count ?? SELECT_N, c.inp.pos[0]) - 1;
    const inc = selectFadeInc(c.p.fade ?? 0, c.sr);
    if (s.k < 0 || (k !== s.k && inc >= 65536)) {
      s.w.fill(0);
      s.w[k] = 65536;
      s.fading = false;
    } else if (k !== s.k) s.fading = true;
    s.k = k;
    const out = c.out.out;
    if (!s.fading) {
      const x = c.inp[SEL_IN[k]], v = c.p[SEL_V[k]] ?? 0;
      for (let i = 0; i < c.n; i++) out[i] = x[i] + v;
    } else {
      const xs = SEL_IN.map((name) => c.inp[name]);
      const vs = SEL_V.map((name) => c.p[name] ?? 0);
      for (let i = 0; i < c.n; i++) {
        let y = 0;
        for (let j = 0; j < SELECT_N; j++) {
          const t = j === k ? 65536 : 0, w = s.w[j];
          if (w === t && w === 0) continue;
          s.w[j] = w < t ? Math.min(t, w + inc) : Math.max(t, w - inc);
          y += (xs[j][i] + vs[j]) * (s.w[j] / 65536);
        }
        out[i] = y;
      }
      s.fading = s.w.some((w, j) => w !== (j === k ? 65536 : 0));
    }
    for (let j = 0; j < SELECT_N; j++) if (!c.used || c.used[SEL_G[j]]) c.out[SEL_G[j]].fill(j === k ? 1 : 0, 0, c.n);
    if (c.display) c.display.pos = k + 1;
  },
};

/** a Scope's view: the waveform, the spectrum, or a scrolling spectrogram (#940; appended: a stored mode keeps its view) */
export const SCOPE_MODES = ['time', 'spectrum', 'spectrogram'];
/** a Scope's vertical scale (#518): `auto` fits the traces and labels the scale it chose, the others are fixed */
export const SCOPE_SCALES = ['auto', '±1', '±4'];
/** the shortest / longest window of a Scope (ms) */
export const SCOPE_TIME_MIN = 1;
export const SCOPE_TIME_MAX = 2000;
/**
 * Scope: an editor-only display. It draws what is cabled into `a` and `b` (as a probe sees it: a per-voice audio signal
 * summed over the voices, a control signal from the newest held voice); `view` is its screen, which goes on an assembly
 * card like a parameter; `voices` draws each voice of such a signal as its own thin trace instead. It has no outputs; the engines and the FM-1 never see it (poly.ts deviceView drops it, it has
 * no type index: patchbin.ts TYPE_ORDER).
 */
const scope: ModuleImpl<null> = {
  def: {
    type: 'scope',
    label: 'Scope',
    inputs: [audio('a'), audio('b')],
    outputs: [],
    views: [param('view', 0, 0, 0, { screen: true })],
    params: [
      param('time', SCOPE_TIME_MIN, SCOPE_TIME_MAX, 16, { unit: 'ms', log: true, onScreen: true }),
      param('mode', 0, SCOPE_MODES.length - 1, 0, { step: 1, choices: SCOPE_MODES, onScreen: true }),
      // each voice of a per-voice source as its own trace (#54), set from the toolbar's Voices button
      param('voices', 0, 1, 0, { step: 1, choices: ['sum', 'each'], toggle: true, onScreen: true }),
      // the vertical scale (#518), set from the toolbar's scale button; editor only like the rest (D-416)
      param('scale', 0, SCOPE_SCALES.length - 1, 0, { step: 1, choices: SCOPE_SCALES, onScreen: true }),
    ],
  },
  init: () => null,
  process: () => {},
};

/**
 * The eight-step envelope (the Casio CZ's DCO / DCW / DCA envelopes): step k runs to level lk in time rk, by the Env L/R's
 * segment rules (rising linear, falling 99 % in rk then stepped, a finished step goes on to the next in the same sample).
 * A gate starts step 1. `end` is the last step: after it the envelope rests at its level (normally 0). `sus` is the step
 * whose level holds while the gate stays up; the gate's fall jumps to the step after it, which runs to the end (sus = end:
 * the gate's fall ends it where it is). Sus off, or past the end: the gate only starts it, every step runs through (the
 * CZ without a sustain point; Env L/R's one-shot). Stage: 0 resting at the end's level, 1..8 the steps, 9 (ENV8_HOLD) holding.
 * With 18 parameters its masks in the binary are u32 (patchbin.ts maskBytes), so pins can move sus and end too.
 */
export const ENV8_STEPS = 8;
/** the envelopes: a poly part goes idle only once all of its envelopes have finished (stage 0; engine.ts partQuiet) */
export const ENVELOPE_TYPES = new Set(['adsr', 'env', 'env8', 'rateenv']);
export const ENV8_HOLD = 9;
/** the step the sustain holds (0 none): sus, when it is not past the end */
export const env8Sus = (sus: number, end: number): number => (sus >= 1 && sus <= end ? sus : 0);
/** the last step, 1..8 */
export const env8End = (end: number): number => Math.max(1, Math.min(ENV8_STEPS, Math.round(end)));

interface Env8State {
  stage: number;
  v: number;
  prev: number;
  /** samples spent in the current step */
  t: number;
}

const env8: ModuleImpl<Env8State> = {
  def: {
    type: 'env8',
    label: 'Env 8',
    inputs: [gate('gate')],
    outputs: [control('env')],
    params: [
      ...Array.from({ length: ENV8_STEPS }, (_, i) => {
        // the defaults: an ADSR (1 at once, 0.6 in 0.3 s held, 0 in 0.5 s), the steps after it at 0
        const [l, r] = [[1, 0.01], [0.6, 0.3], [0, 0.5]][i] ?? [0, 0.2];
        return [param(`l${i + 1}`, 0, 1, l, { step: 0.01 }), param(`r${i + 1}`, 0.001, 10, r, { unit: 's', step: 0.001, log: true })];
      }).flat(),
      param('sus', 0, ENV8_STEPS, 2, { step: 1, choices: ['off', ...Array.from({ length: ENV8_STEPS }, (_, i) => String(i + 1))] }),
      param('end', 1, ENV8_STEPS, 3, { step: 1 }),
    ],
    views: [param('view', 0, 0, 0, { screen: true })],
  },
  init: () => ({ stage: 0, v: 0, prev: 0, t: 0 }),
  process(c, s) {
    const lv = [0];
    const len = [1];
    for (let k = 1; k <= ENV8_STEPS; k++) {
      lv.push(c.p[`l${k}`] ?? 0);
      len.push(Math.max(Math.round((c.p[`r${k}`] ?? 0.2) * c.sr), 1));
    }
    const inc = len.map((l) => 1 / l);
    const kk = len.map((l) => 1 - Math.exp(-4.6 / l));
    const kq = kk.map(ctlRate);
    const gate = c.inp.gate;
    const end = env8End(c.p.end ?? 3);
    const hs = env8Sus(Math.round(c.p.sus ?? 2), end);
    for (let i = 0; i < c.n; i++) {
      const g = c.inp.gate[i] > 0.5 ? 1 : 0;
      if (g && !s.prev) {
        s.stage = 1;
        s.t = 0;
      } else if (!g && s.prev && hs && (s.stage === ENV8_HOLD || (s.stage >= 1 && s.stage <= hs))) {
        s.stage = hs < end ? hs + 1 : 0;
        s.t = 0;
      }
      s.prev = g;
      // #806: a falling stretch at once, as env (engine.c m_env8)
      const st0 = s.stage;
      if (st0 >= 1 && st0 <= end && s.v >= lv[st0] && (i & (CTL - 1)) === 0 && i + CTL <= c.n && s.t + CTL < len[st0]) {
        let j = 1;
        while (j < CTL && (gate[i + j] > 0.5 ? 1 : 0) === g) j++;
        if (j === CTL) {
          const v1 = s.v + (lv[st0] - s.v) * kq[st0];
          ctlRamp(c.out.env, i, s.v, v1, CTL);
          s.v = v1;
          s.t += CTL;
          i += CTL - 1;
          continue;
        }
      }
      for (let guard = 0; guard < 10; guard++) {
        const st = s.stage;
        if (st === 0) {
          s.v = lv[end];
          break;
        }
        if (st === ENV8_HOLD) {
          if (hs) {
            s.v = lv[hs];
            break;
          }
          s.stage = 0; // the sustain was switched off while holding: rest
          continue;
        }
        if (st > end) {
          s.stage = 0; // the end was moved before this step
          continue;
        }
        const t = lv[st];
        s.t++;
        if (s.v < t) {
          s.v += inc[st];
          if (s.v < t) break;
        } else if (s.t < len[st]) {
          s.v += (t - s.v) * kk[st];
          break;
        }
        s.v = t;
        s.stage = st === hs && g ? ENV8_HOLD : st === end ? 0 : st + 1;
        s.t = 0;
      }
      c.out.env[i] = s.v;
    }
  },
};

const rateenv: ModuleImpl<ReturnType<typeof rateEnvelopeInit>> = {
  def: {
    type: 'rateenv', label: 'Rate Env',
    inputs: [gate('gate'), control('pitch'), gate('hold')], outputs: [control('env')],
    params: [
      param('ar', 0, 31, 31, { step: 1 }),
      param('d1r', 0, 31, 12, { step: 1 }),
      param('d1l', 0, 15, 10, { step: 1 }),
      param('d2r', 0, 31, 0, { step: 1 }),
      param('rr', 0, 15, 8, { step: 1 }),
      param('krs', 0, 3, 0, { step: 1 }),
    ],
  },
  init: rateEnvelopeInit,
  process: rateEnvelopeProcess,
};

/** DX100 owner manual p.34: the displayed ratio table, used as rounded multipliers rather than a chip model.
 * Output is a pitch offset in octaves, added by a cable to any oscillator pitch input. */
export const RATIOS = [
  0.50, 0.71, 0.78, 0.87, 1.00, 1.41, 1.57, 1.73,
  2.00, 2.82, 3.00, 3.14, 3.46, 4.00, 4.24, 4.71,
  5.00, 5.19, 5.65, 6.00, 6.28, 6.92, 7.00, 7.07,
  7.85, 8.00, 8.48, 8.65, 9.00, 9.42, 9.89, 10.00,
  10.38, 10.99, 11.00, 11.30, 12.00, 12.11, 12.56, 12.72,
  13.00, 13.84, 14.00, 14.10, 14.13, 15.00, 15.55, 15.57,
  15.70, 16.96, 17.27, 17.30, 18.37, 18.84, 19.03, 19.78,
  20.41, 20.76, 21.20, 21.98, 22.49, 23.55, 24.22, 25.95,
];
/** Quantized octave offsets shared by both engines. */
export const RATIO_OCT = RATIOS.map(r => Math.round(Math.log2(r) * 65536) / 65536);
export const ratioIndex = (value = 4): number => Math.max(0, Math.min(RATIOS.length - 1, Math.round(value)));

/** Seven detune positions, linearly spaced over the manual's ±2.6 cents. */
export const RATIO_DETUNE_OCT = Array.from({ length: 7 }, (_, i) => Math.round((i - 3) * 2.6 / 3 / 1200 * 65536) / 65536);
const ratio: ModuleImpl<null> = {
  def: {
    type: 'ratio', label: 'Ratio', inputs: [], outputs: [control('pitch')],
    params: [
      param('ratio', 0, 63, 4, { step: 1, choices: RATIOS.map(r => r.toFixed(2)), pitch: 'ratio' }),
      param('detune', 0, 6, 3, { step: 1, choices: ['-3', '-2', '-1', '0', '+1', '+2', '+3'], pitch: 'cents' }),
    ],
  },
  init: () => null,
  process(c) {
    const detune = Math.max(0, Math.min(6, Math.round(c.p.detune ?? 3)));
    c.out.pitch.fill(RATIO_OCT[ratioIndex(c.p.ratio)] + RATIO_DETUNE_OCT[detune], 0, c.n);
  },
};

/** The Follower's fixed envelope times (99 % of a step, the ADSR's rate formula), its pitch detector's limits and smoothing. */
export const ESP_ATTACK = 0.003;
export const ESP_RELEASE = 0.08;
/** the band-passed signal's peak must reach this (about -48 dB) before a crossing counts: silence gives no pitch */
export const ESP_FLOOR = 1 / 256;
/** the longest period measured, in samples (about 10.8 Hz at 44118 Hz); a longer gap starts the measurement again */
export const ESP_MAX_PERIOD = 4096;
/** the shortest period accepted, in samples */
export const ESP_MIN_PERIOD = 2;
/** amp is held to +-ESP_CLIP (room for the C engine's Q24 band-pass states) */
export const ESP_CLIP = 16;
/** the peak hold falls by 1 / 2^9 of itself per sample (about 12 ms); the pitch output glides 1 / 2^6 of the way per sample */
export const ESP_PEAK_SHIFT = 9;
export const ESP_GLIDE_SHIFT = 6;
const C4_HZ = 261.6255653;

interface EspState {
  /** envelope follower (of amp), the low cut's one-pole, the high cut's one-pole, the band-passed peak hold */
  env: number; lc: number; hc: number; pk: number;
  /** the trigger, the detector armed (the band-passed signal went below -hysteresis), a previous crossing to measure from */
  trig: boolean; arm: boolean; valid: boolean;
  /** samples since the last crossing, its fraction of a sample back, the previous band-passed sample */
  cnt: number; frac: number; prev: number;
  /** the measured pitch (octaves from C4), the glided output */
  t: number; y: number;
}
const espRest = (): Omit<EspState, 't' | 'y'> => ({ env: 0, lc: 0, hc: 0, pk: 0, trig: false, arm: false, valid: false, cnt: 0, frac: 0, prev: 0 });

/**
 * Follower, after the Korg MS-20's External Signal Processor (its owner's manual, 1978: "External Signal Processor (ESP)",
 * "Using the External Signal Processor"). `in` x `level` is `amp` (the preamp out). An envelope follower on |amp| (attack
 * ESP_ATTACK, release ESP_RELEASE) gives `env`; `trig` rises when env passes `thresh` and falls below 3/4 of it. A band pass,
 * a one-pole high pass at `lowcut` then a one-pole low pass at `highcut` (6 dB per octave each side), gives `bp`. The pitch
 * to voltage converter measures bp's period between rising crossings of +h after it went below -h (h = a quarter of bp's
 * peak hold), each crossing placed between its two samples by linear interpolation, and outputs log2(f / C4) in octaves, as
 * every pitch signal here, plus `cvadj` semitones, through a short glide. It holds the last pitch while bp's peak is below
 * ESP_FLOOR or the period is out of range. With nothing patched to `in` it rests (outputs 0, the pitch held). Both engines do
 * the same (engine.c m_esp).
 */
const esp: ModuleImpl<EspState> = {
  def: {
    type: 'esp',
    label: 'Follower',
    inputs: [audio('in')],
    outputs: [audio('amp'), audio('bp'), control('pitch'), control('env'), gate('trig')],
    params: [
      param('level', 0, 4, 1, { step: 0.01 }),
      param('lowcut', 20, 5000, 40, { unit: 'Hz', step: 1, log: true }),
      param('highcut', 50, 10000, 2000, { unit: 'Hz', step: 1, log: true }),
      param('cvadj', -12, 12, 0, { unit: 'st', step: 0.01, pitch: 'semitones' }),
      param('thresh', 0, 1, 0.1, { step: 0.01 }),
    ],
  },
  init: () => ({ ...espRest(), t: 0, y: 0 }),
  process(c, s) {
    const o = c.out, n = c.n;
    const adj = (c.p.cvadj ?? 0) / 12;
    if (!c.connected.in) {
      Object.assign(s, espRest());
      o.amp.fill(0, 0, n); o.bp.fill(0, 0, n); o.env.fill(0, 0, n); o.trig.fill(0, 0, n);
      o.pitch.fill(s.y + adj, 0, n);
      return;
    }
    const level = c.p.level ?? 1, th = c.p.thresh ?? 0.1, off = th * 0.75;
    const ka = 1 - Math.exp(-4.6 / Math.max(ESP_ATTACK * c.sr, 1)), kr = 1 - Math.exp(-4.6 / Math.max(ESP_RELEASE * c.sr, 1));
    const kl = 1 - Math.exp((-2 * Math.PI * (c.p.lowcut ?? 40)) / c.sr), kh = 1 - Math.exp((-2 * Math.PI * (c.p.highcut ?? 2000)) / c.sr);
    const base = Math.log2(c.sr / C4_HZ);
    for (let i = 0; i < n; i++) {
      const x = Math.max(-ESP_CLIP, Math.min(ESP_CLIP, c.inp.in[i] * level));
      o.amp[i] = x;
      const a = Math.abs(x);
      s.env += (a > s.env ? ka : kr) * (a - s.env);
      if (s.trig ? s.env < off : s.env > th) s.trig = !s.trig;
      s.lc += kl * (x - s.lc);
      s.hc += kh * (x - s.lc - s.hc);
      const b = s.hc, ab = Math.abs(b);
      s.pk = ab > s.pk ? ab : s.pk - s.pk / (1 << ESP_PEAK_SHIFT);
      const h = s.pk / 4;
      if (++s.cnt > ESP_MAX_PERIOD) (s.cnt = ESP_MAX_PERIOD), (s.valid = false);
      if (s.pk >= ESP_FLOOR) {
        if (b < -h) s.arm = true;
        else if (s.arm && b >= h) {
          const f = b > s.prev ? Math.min(1, (b - h) / (b - s.prev)) : 0;
          const per = s.cnt - f + s.frac;
          if (s.valid && per >= ESP_MIN_PERIOD) s.t = base - Math.log2(per);
          s.arm = false, s.valid = true, s.cnt = 0, s.frac = f;
        }
      }
      s.prev = b;
      s.y += (s.t - s.y) / (1 << ESP_GLIDE_SHIFT);
      o.bp[i] = b;
      o.pitch[i] = s.y + adj;
      o.env[i] = s.env;
      o.trig[i] = s.trig ? 1 : 0;
    }
  },
};

/** the Shift register's stages (#438) */
export const SHREG_STAGES = 8;
/** the seeds of a Shift register's starting pattern and of its flip stream, mixed with its instance seed (engine.c) */
export const SHREG_PAT_SEED = 0x5bd1e995, SHREG_FLIP_SEED = 0x27d4eb2f;
/** a pattern of all zeros would loop silence: a seed that gives one starts from this instead */
export const SHREG_PAT_ZERO = 0xa5;
interface ShregState {
  /** the stages, s1 in bit 7 .. s8 in bit 0; the pattern a reset restores; the flip stream and where a reset restarts it */
  reg: number; pat: number; rnd: number; rnd0: number;
  /** the clock and reset were high at the previous sample */
  c1: boolean; r1: boolean;
}
/** the dac output: the first `bits` stages as a binary number (s1 the highest bit), 0..1 in Q16, rounded (engine.c the same) */
export const shregDac = (reg: number, bits: number): number => {
  const d = (1 << bits) - 1;
  return Math.floor(((reg >>> (SHREG_STAGES - bits)) * 65536 + (d >> 1)) / d);
};
/**
 * Shift register (#438), after the Turing Machine and the Rungler: eight stages s1..s8 (each 0 or 1). On a rising `clock`
 * edge (through 0.5) every stage takes the one before it and s1 takes a new bit: `in` (high at 0.5 or above) when it is
 * patched, else stage `len` comes round again, so the pattern loops every `len` clocks. Each new bit flips with chance
 * `flip` (0: the loop is locked, 0.5: random, 1: inverted every time round, a loop of 2 x len). `dac` reads the first
 * `bits` stages as a binary number (s1 the highest bit), 0..1; `gate` is high while the clock is and s1 holds a 1. It
 * starts from a pattern drawn from its instance seed (never all zeros); a rising `reset` brings that pattern back and
 * restarts the flip stream, so the same sequence follows (a reset wins over a clock on the same sample). Both engines run
 * the same integer stream (engine.c m_shreg).
 */
const shreg: ModuleImpl<ShregState> = {
  def: {
    type: 'shreg',
    label: 'Shift register',
    since: 49,
    inputs: [gate('clock'), gate('in'), gate('reset')],
    outputs: [...Array.from({ length: SHREG_STAGES }, (_, i) => gate(`s${i + 1}`)), control('dac'), gate('gate')],
    params: [
      param('len', 1, SHREG_STAGES, SHREG_STAGES, { step: 1 }),
      param('flip', 0, 1, 0, { step: 0.01 }),
      param('bits', 1, SHREG_STAGES, SHREG_STAGES, { step: 1 }),
    ],
  },
  init: () => ({ reg: SHREG_PAT_ZERO, pat: SHREG_PAT_ZERO, rnd: 0, rnd0: 0, c1: false, r1: false }),
  seed(s, seed) {
    s.pat = s.reg = hash32(seed ^ SHREG_PAT_SEED) >>> 24 || SHREG_PAT_ZERO;
    s.rnd = s.rnd0 = hash32(seed ^ SHREG_FLIP_SEED);
  },
  process(c, s) {
    const len = Math.min(SHREG_STAGES, Math.max(1, Math.round(c.p.len ?? SHREG_STAGES)));
    const bits = Math.min(SHREG_STAGES, Math.max(1, Math.round(c.p.bits ?? SHREG_STAGES)));
    const flip = Math.round((c.p.flip ?? 0) * 65536);
    const data = c.connected.in;
    const { clock, reset } = c.inp, o = c.out;
    let dac = shregDac(s.reg, bits) / 65536;
    for (let i = 0; i < c.n; i++) {
      const k = clock[i] >= 0.5, r = reset[i] >= 0.5;
      if (r && !s.r1) {
        s.reg = s.pat;
        s.rnd = s.rnd0;
        dac = shregDac(s.reg, bits) / 65536;
      } else if (k && !s.c1) {
        const src = data ? (c.inp.in[i] >= 0.5 ? 1 : 0) : (s.reg >>> (SHREG_STAGES - len)) & 1;
        s.rnd = lcg(s.rnd);
        s.reg = (s.reg >>> 1) | ((src ^ ((s.rnd >>> 16) < flip ? 1 : 0)) << 7);
        dac = shregDac(s.reg, bits) / 65536;
      }
      s.c1 = k;
      s.r1 = r;
      for (let j = 0; j < SHREG_STAGES; j++) o[`s${j + 1}`][i] = (s.reg >>> (7 - j)) & 1;
      o.dac[i] = dac;
      o.gate[i] = k && s.reg & 0x80 ? 1 : 0;
    }
  },
};

/**
 * Comparator (#438): `gt` is high while a is above b + `thresh` (b reads 0 with nothing patched, so thresh alone is the
 * level), `lt` while it is below; `trig` is high for the one sample `gt` rises on. With `hyst` (hysteresis) a must pass
 * b + thresh by more than hyst to go high and fall below it by more than hyst to go low, so a noisy or slow signal
 * switches once per crossing. At exactly the level it keeps its state. Both engines the same (engine.c m_comp).
 */
const comp: ModuleImpl<{ hi: boolean }> = {
  def: {
    type: 'comp',
    label: 'Comparator',
    since: 49,
    inputs: [control('a'), control('b')],
    outputs: [gate('gt'), gate('lt'), gate('trig')],
    params: [param('thresh', -1, 1, 0, { step: 0.01 }), param('hyst', 0, 0.5, 0, { step: 0.01 })],
  },
  init: () => ({ hi: false }),
  process(c, s) {
    const t = c.p.thresh ?? 0, h = c.p.hyst ?? 0;
    const { a, b } = c.inp, o = c.out;
    for (let i = 0; i < c.n; i++) {
      const d = a[i] - b[i] - t;
      const was = s.hi;
      if (was ? d < -h : d > h) s.hi = !was;
      o.gt[i] = s.hi ? 1 : 0;
      o.lt[i] = s.hi ? 0 : 1;
      o.trig[i] = s.hi && !was ? 1 : 0;
    }
  },
};

/** the Range module's ends reach ±this (#526) */
export const RANGE_LIMIT = 8;
/** with clamp off, how far past its input range the Range module follows a signal: t (0 at in low, 1 at in high) stays
 * within ±this, so the output stays a finite number in both engines however near in low and in high are */
export const RANGE_T_MAX = 64;
/**
 * The Range module's curve (#526): t + c·t·(t − 1) for t in 0..1 (c = 1: t², exponential; c = −1: 2t − t², logarithmic;
 * 0: straight), and outside 0..1 a straight line on with the slope at that end (1 − c below, 1 + c above), so an unclamped
 * signal never folds back. engine.c range_curve the same in Q16.
 */
export const rangeCurve = (t: number, c: number): number => (t < 0 ? t * (1 - c) : t > 1 ? 1 + (t - 1) * (1 + c) : t + c * t * (t - 1));
/**
 * Range (#526, after Max's [scale]): `in` from in low..in high to out low..out high, along a curve (−1 logarithmic,
 * 0 straight, +1 exponential: rangeCurve). Either pair may run downwards (an inverted map). With clamp on the output stays
 * between out low and out high; with it off a signal past the input range carries on past the output range (within
 * RANGE_T_MAX input ranges). In low = in high gives out low. engine.c m_range the same in Q16.
 */
const range: ModuleImpl<Record<string, never>> = {
  def: {
    type: 'range',
    label: 'Range',
    since: 49,
    inputs: [control('in')],
    outputs: [control('out')],
    params: [
      param('inlo', -RANGE_LIMIT, RANGE_LIMIT, -1, { step: 0.01 }),
      param('inhi', -RANGE_LIMIT, RANGE_LIMIT, 1, { step: 0.01 }),
      param('outlo', -RANGE_LIMIT, RANGE_LIMIT, 0, { step: 0.01 }),
      param('outhi', -RANGE_LIMIT, RANGE_LIMIT, 1, { step: 0.01 }),
      param('curve', -1, 1, 0, { step: 0.01 }),
      param('clamp', 0, 1, 0, { step: 1, choices: ['off', 'on'], toggle: true }),
    ],
  },
  init: () => ({}),
  process(c) {
    const lo = c.p.inlo ?? -1, span = (c.p.inhi ?? 1) - lo;
    const olo = c.p.outlo ?? 0, oSpan = (c.p.outhi ?? 1) - olo;
    const k = Math.min(1, Math.max(-1, c.p.curve ?? 0));
    const clamp = (c.p.clamp ?? 0) >= 0.5;
    const x = c.inp.in, o = c.out.out;
    for (let i = 0; i < c.n; i++) {
      let t = span ? (x[i] - lo) / span : 0;
      t = clamp ? Math.min(1, Math.max(0, t)) : Math.min(RANGE_T_MAX, Math.max(-RANGE_T_MAX, t));
      o[i] = olo + rangeCurve(t, k) * oSpan;
    }
  },
};

/** the Matrix module's inputs and outputs (#525): MATRIX_N x MATRIX_N pins */
export const MATRIX_N = 4;
/** a Matrix pin's parameter: from input `i` to output `o` (1-based) */
export const matrixPin = (i: number, o: number): string => `i${i}o${o}`;
/**
 * Matrix (#525, the pin matrix of #438): four inputs, four outputs, and a pin between each input and each output, an amount
 * from −1 to 1 (0: not connected). out o = the sum of in i x pin (i, o). Its parameters go output by output (out 1's four
 * pins, in 1..in 4, then out 2's), so each of its FM-1 device pages is one output's column: ALGO picks the column, K1..K4
 * turn its four pins, and the page draws the whole grid (pages_ui.c). A pin moves at block rate, as a Mixer's level does.
 * engine.c m_matrix the same in Q16.
 */
const matrix: ModuleImpl<null> = {
  def: {
    type: 'matrix',
    label: 'Matrix',
    since: 49,
    inputs: Array.from({ length: MATRIX_N }, (_, i) => audio(`in${i + 1}`)),
    outputs: Array.from({ length: MATRIX_N }, (_, o) => audio(`out${o + 1}`)),
    params: Array.from({ length: MATRIX_N * MATRIX_N }, (_, k) => param(matrixPin((k % MATRIX_N) + 1, Math.floor(k / MATRIX_N) + 1), -1, 1, 0, { step: 0.01 })),
  },
  init: () => null,
  process(c) {
    for (let o = 1; o <= MATRIX_N; o++) {
      if (c.used && !c.used[`out${o}`]) continue;
      const out = c.out[`out${o}`];
      const src: Float32Array[] = [], amt: number[] = [];
      for (let i = 1; i <= MATRIX_N; i++) {
        const a = c.p[matrixPin(i, o)] ?? 0;
        if (a && c.connected[`in${i}`]) {
          src.push(c.inp[`in${i}`]);
          amt.push(a);
        }
      }
      for (let s = 0; s < c.n; s++) {
        let v = 0;
        for (let k = 0; k < src.length; k++) v += src[k][s] * amt[k];
        out[s] = v;
      }
    }
  },
};

/**
 * Harmonizer (#598): keys in, keys out (between the Main module and a Voicing, as the Arpeggiator sits). One key plays a
 * whole chord on that root (harmonizer.ts, after the Telepathic Instruments Orchid; the Side layout after CoralFlower's):
 * the seven keys under `split` are chord buttons (maj min dim on the black ones, sus2 sus4 7 9 on the white ones; held
 * together they combine), every other key a root. With no button in effect the card's chord plays (type, sus, ext; all
 * none: the root alone). `lock` latches the buttons pressed together; `voicing` moves the chord through its inversions;
 * `retrig` ALL / DIFF re-forms the held chords when what is set changes (format 69).
 * It runs once (SHARED_TYPES); the engine runs its notes, not process(): the keys output shows nothing.
 */
const harm: ModuleImpl<null> = {
  def: {
    type: 'harm',
    label: 'Harmonizer',
    since: 52,
    inputs: [keys('keys')],
    outputs: [keys('keys')],
    params: [
      param('type', 0, HARM_TYPES.length - 1, 0, { step: 1, choices: HARM_TYPES }),
      param('sus', 0, HARM_SUS.length - 1, 0, { step: 1, choices: HARM_SUS }),
      param('ext', 0, HARM_EXT.length - 1, 0, { step: 1, choices: HARM_EXT }),
      param('voicing', -HARM_VOICING, HARM_VOICING, 0, { step: 1 }),
      param('lock', 0, 1, 0, { step: 1, choices: ['off', 'on'], toggle: true }),
      param('split', 0, 127, 60, { step: 1, choices: NOTE_NAMES }),
      param('invkeys', 0, 1, 0, { step: 1, choices: ['off', 'on'], toggle: true, since: 68 }),
      param('retrig', 0, HARM_RETRIG.length - 1, 0, { step: 1, choices: HARM_RETRIG, since: 69 }),
    ],
  },
  init: () => null,
  process(c) {
    c.out.keys.fill(0, 0, c.n);
  },
};

// Low pass gate (#1018): ported from KITTEN RACK (https://github.com/BlackKittenDevices/kitten-rack, a GPL-3.0 fork of
// Matryoshka; its modules.ts lpg and engine.c m_lpg), with a resonance row added.
export const LPG_MODES = ['combo', 'lp', 'vca'];
/** the vactrol's attack, s (131 / 65536: what the firmware's Q16 constant holds, LPG_ATTACK_Q16) */
export const LPG_ATTACK = 131 / 65536;
/** the resonance's feedback at res 1 while the gate is closed; it falls as (1 - vactrol²)² while the gate opens, so the
 *  filter stays stable however high its cutoff goes (at most about half the feedback that would make it ring on) */
export const LPG_RES_K = 24;
/** the filter's input and inner signal are held to ±this (the firmware's Q24 states) */
export const LPG_CLIP = 32;
interface LpgState { vac: number; y1: number; y2: number; t1: number }
/**
 * Low pass gate (#1018, after the Buchla 292; ported from KITTEN RACK's lpg): a vactrol (a lamp and a light-dependent
 * resistor: a fast attack, a release that slows down as it closes) opens a two-pole low pass and, in combo, a VCA
 * together. cv + offset sets how far it opens; a rising strike opens it all at once, and it closes in `decay` (a ping, the
 * wooden "bonk"). lp: the filter only, vca: the gain only. `res` feeds the filter's output back against its input (the
 * level kept: the input is raised by as much), a peak that rings while the gate is nearly closed and fades as it opens;
 * 0, the default, is KITTEN RACK's sound exactly. engine.c m_lpg the same in fixed point (vactrol Q30, filter Q24).
 */
const lpg: ModuleImpl<LpgState> = {
  def: {
    type: 'lpg',
    label: 'Low pass gate',
    stereo: true,
    since: 62,
    inputs: [audio('in'), control('cv'), gate('strike')],
    outputs: [audio('out')],
    params: [
      param('mode', 0, 2, 0, { step: 1, choices: LPG_MODES }),
      param('decay', 0.02, 3, 0.4, { unit: 's', step: 0.01, log: true }),
      param('offset', 0, 1, 0, { step: 0.01 }),
      param('level', 0, 2, 1, { step: 0.01 }),
      param('res', 0, 1, 0, { step: 0.01 }),
    ],
  },
  init: () => ({ vac: 0, y1: 0, y2: 0, t1: 0 }),
  process(c, s) {
    const ka = 1 - Math.exp(-4.6 / Math.max(LPG_ATTACK * c.sr, 1)), kd = 1 - Math.exp(-4.6 / Math.max((c.p.decay ?? 0.4) * c.sr, 1));
    const mode = Math.round(c.p.mode ?? 0), off = c.p.offset ?? 0, lvl = c.p.level ?? 1, kr = LPG_RES_K * (c.p.res ?? 0);
    const { in: inp, cv, strike } = c.inp, out = c.out.out;
    for (let i = 0; i < c.n; i++) {
      const st = strike[i];
      if (st >= 0.5 && s.t1 < 0.5) s.vac = 1;
      s.t1 = st;
      const tgt = Math.min(1, Math.max(0, cv[i] + off));
      if (tgt > s.vac) s.vac += (tgt - s.vac) * ka;
      else s.vac += (tgt - s.vac) * kd * (0.25 + 0.75 * s.vac);
      const x = Math.min(LPG_CLIP, Math.max(-LPG_CLIP, inp[i]));
      let y: number;
      if (mode === 2) y = x * s.vac;
      else {
        const v2 = s.vac * s.vac, g = 0.002 + 0.9 * v2;
        let u = x;
        if (kr > 0) {
          const w = 1 - v2;
          u = Math.min(LPG_CLIP, Math.max(-LPG_CLIP, x + kr * w * w * (x - s.y2)));
        }
        s.y1 += g * (u - s.y1);
        s.y2 += g * (s.y1 - s.y2);
        y = mode === 1 ? s.y2 : s.y2 * s.vac;
      }
      out[i] = y * lvl;
    }
  },
};

/** the DX7's modulation wheel assign (its function's MOD WHEEL ASSIGN): dx7.h reads choice + 1 as bits pitch, amp, EG bias */
export const DX7_DESTS = ['pitch', 'amp', 'pitch+amp', 'EG bias', 'pitch+EG', 'amp+EG', 'all'];
/** the DX7's operator inputs: a cable into opN replaces operator N's sine with the signal (dx7.h dx7_k_ext) */
export const DX7_OPS = ['op1', 'op2', 'op3', 'op4', 'op5', 'op6'] as const;
const DX7_BLOCK = 128;   // (engine.ts BLOCK: the most samples a call has)
/** pk: the packed voice it plays (dx7Voice applies a new one only when it differs: an edit elsewhere reloads the patch) */
interface Dx7State { s: Dx7; pk: Uint8Array; io: Dx7Io; q: Int32Array[]; out: Int32Array }
const q16 = (from: Float32Array, to: Int32Array, n: number): Int32Array => {
  for (let i = 0; i < n; i++) to[i] = Math.max(-0x80000000, Math.min(0x7fffffff, Math.round(from[i] * 65536)));
  return to;
};
/**
 * DX7 (#1338): one DX7 voice, exact (dx7.ts, msfa ported; engine.c m_dx7 runs the same code in C). Its voice is the
 * DX7's own 128-byte packed voice (ModuleInst.voice, the record's data), not parameters; the engine gives each copy its
 * voice at load (engine.ts load). Polyphony is a Voicing's: one copy per part. pitch, gate and vel start and steer the
 * note (bend and glide come in through pitch); a cable into opN replaces that operator's sine with the signal.
 */
const dx7: ModuleImpl<Dx7State> = {
  def: {
    type: 'dx7',
    label: 'DX7',
    since: 71,
    data: DX7_VOICE,
    inputs: [control('pitch'), gate('gate'), control('vel'), ...DX7_OPS.map(audio)],
    outputs: [audio('out')],
    params: [
      param('level', 0, 1, 1, { step: 0.01 }),
      param('tune', -100, 100, 0, { unit: 'ct', step: 1 }),
      param('mod', 0, 1, 0, { step: 0.01 }),
      param('range', 0, 99, 50, { step: 1 }),
      param('dest', 0, DX7_DESTS.length - 1, 0, { step: 1, choices: DX7_DESTS }),
      param('ops', 0, 63, 63, { step: 1 }),
    ],
  },
  init: (sr) => ({
    s: dx7New(sr, DX7_INIT_VOICE),
    pk: DX7_INIT_VOICE.slice(),
    io: { pitch: null, gate: null, vel: null, x: [null, null, null, null, null, null], level: 0, tune: 0, mod: 0, range: 0, dest: 0, ops: 0, t: 0 },
    q: Array.from({ length: 9 }, () => new Int32Array(DX7_BLOCK)),
    out: new Int32Array(DX7_BLOCK),
  }),
  process(c, st) {
    const io = st.io, n = c.n, q = st.q, at = (name: string, k: number): Int32Array | null => (c.connected[name] ? q16(c.inp[name], q[k], n) : null);
    io.pitch = q16(c.inp.pitch, q[0], n);
    io.gate = q16(c.inp.gate, q[1], n);
    io.vel = at('vel', 2);
    DX7_OPS.forEach((name, k) => (io.x[k] = at(name, 3 + k)));
    io.level = Math.round(c.p.level * 65536);
    io.tune = Math.round(c.p.tune * 65536);
    io.mod = Math.round(c.p.mod * 65536);
    io.range = Math.round(c.p.range * 65536);
    io.dest = Math.round(c.p.dest * 65536);
    io.ops = Math.round(c.p.ops * 65536);
    io.t = c.voice.frames ?? 0;
    dx7Run(st.s, io, st.out, n);
    const o = c.out.out;
    for (let i = 0; i < n; i++) o[i] = st.out[i] / 65536;
  },
};
/** the voice a copy plays (engine.ts load: the module's ModuleInst.voice); a sounding note takes a changed one as Dexed's
 * live edit does (dx7.ts dx7SetVoice) */
export function dx7Voice(state: unknown, packed: Uint8Array): void {
  const st = state as Dx7State;
  if (packed.every((b, i) => b === st.pk[i])) return;
  st.pk.set(packed);
  dx7SetVoice(st.s, packed);
}
/** for the idle-part rule (engine.ts partQuiet, engine.c part_quiet): its gate is low and its carriers have finished */
export const dx7Done = (state: unknown): boolean => dx7Quiet((state as Dx7State).s);

/** the Stereo utility's modes (#1324): its two sides as they come, mid/side encode, mid/side decode */
export const STU_MODES = ['L/R', 'encode', 'decode'];
/** which of its sides it inverts, after the modes (bit 0 the left, bit 1 the right) */
export const STU_INVERT = ['off', 'L', 'R', 'L+R'];
/** the longest delay of a side, ms. Each side's line holds what the module's saved delays need, no more: a power of two of
 * samples over the longer of `dl` and `dr` (and the sample the interpolation reads past it), none when both are 0
 * (stuLineLen; engine.c stu_len sizes it so when the patch loads). Both lines, int32, are one line of 8 x that many bytes */
export const STU_DELAY_MAX = 45;
/** samples per side of a Stereo utility's lines for these saved delays (ms) at rate `sr`, 0 for none */
export function stuLineLen(dl: number, dr: number, sr: number): number {
  const q = Math.floor((Math.max(0, Math.min(STU_DELAY_MAX * 65536, q16s(Math.max(dl, dr)))) * sr) / 1000);
  return q ? 2 ** Math.ceil(Math.log2((q >> 16) + 2)) : 0;
}
interface StuState { l: Int32Array; r: Int32Array; w: number }
/** a value in Q16 as engine.c holds it (signals and effective parameters), and engine.c's mul16 */
const q16s = (x: number): number => Math.max(-0x80000000, Math.min(0x7fffffff, Math.round(x * 65536)));
const mul16s = (a: number, b: number): number => Math.floor((a * b) / 65536);
/**
 * Stereo utility (#1324): split, merge, mid/side, balance, width, swap, invert and a short delay per side, in Q16 integers
 * as engine.c m_stutil computes them (so both engines give the same samples). Its left side is `in`'s left (or a mono
 * cable into `in`) plus `l`; its right side is `in`'s right (or the mono cable) plus `r`: feeds.ts sends both into the `r`
 * input buffer (a cable into `in` feeds `r` too), so the right side is the `r` input alone. Out: `out` (a stereo outlet, its
 * right side the `r` output: modules.ts RIGHT_OUT), `l` and `r`.
 *
 * In order (D-1268, #1474): swap exchanges the sides, then each side's delay (linear interpolation between two samples,
 * held to its line), then invert, then width, then balance. L/R: width scales the side part, (L - R), around the mid; balance
 * lowers one side. encode: M = (L + R) / 2, S = (L - R) / 2 (rounded down), then width on S, then balance on M and S.
 * decode: width on S, balance on M and S, then L = M + S, R = M - S: encode then decode gives back L and R, the left one
 * step of Q16 lower where L + R is odd.
 */
const stutil: ModuleImpl<StuState> = {
  def: {
    type: 'stutil',
    label: 'Stereo util',
    since: 72,
    inputs: [audio('in'), audio('l'), audio('r')],
    outputs: [audio('out'), audio('l'), audio('r')],
    params: [
      param('mode', 0, STU_MODES.length - 1, 0, { step: 1, choices: STU_MODES }),
      param('bal', -1, 1, 0, { step: 0.01 }),
      param('width', 0, 2, 1, { step: 0.01 }),
      param('swap', 0, 1, 0, { step: 1, choices: ['off', 'on'], toggle: true }),
      param('dl', 0, STU_DELAY_MAX, 0, { unit: 'ms', step: 0.01, altText: { when: 'unit', text: (v) => `${((v * DEVICE_SR) / 1000).toFixed(1)} smp` } }),
      param('dr', 0, STU_DELAY_MAX, 0, { unit: 'ms', step: 0.01, altText: { when: 'unit', text: (v) => `${((v * DEVICE_SR) / 1000).toFixed(1)} smp` } }),
      param('invert', 0, STU_INVERT.length - 1, 0, { step: 1, choices: STU_INVERT }),
      param('unit', 0, 1, 0, { step: 1, choices: ['ms', 'smp'], toggle: true }),
    ],
  },
  init: () => ({ l: new Int32Array(0), r: new Int32Array(0), w: 0 }),
  process(c, s) {
    const n = c.n, p = c.p, inA = c.inp.in, inL = c.inp.l, inR = c.inp.r, o = c.out;
    const mode = (q16s(p.mode ?? 0) + 32768) >> 16, swap = q16s(p.swap ?? 0) >= 32768, inv = (q16s(p.invert ?? 0) + 32768) >> 16;
    const b = Math.max(-65536, Math.min(65536, q16s(p.bal ?? 0))), w = Math.max(0, Math.min(131072, q16s(p.width ?? 1)));
    const gx = b > 0 ? 65536 - b : 65536, gy = b < 0 ? 65536 + b : 65536;
    const delay = (ms: number): number => Math.floor((Math.max(0, Math.min(STU_DELAY_MAX * 65536, q16s(ms))) * c.sr) / 1000);
    const len = s.l.length, top = len ? ((len - 2) << 16) | 0xffff : 0;   // (the longest delay its line holds)
    const dL = Math.min(top, delay(p.dl ?? 0)), dR = Math.min(top, delay(p.dr ?? 0)), mask = len - 1, lineL = s.l, lineR = s.r;
    const read = (line: Int32Array, at: number, d: number): number => {
      const y0 = line[(at - (d >> 16)) & mask];
      return y0 + mul16s(line[(at - (d >> 16) - 1) & mask] - y0, d & 0xffff);
    };
    let at = s.w;
    for (let i = 0; i < n; i++) {
      let a = q16s(inA[i]) + q16s(inL[i]), z = q16s(inR[i]), x: number, y: number;
      if (swap) [a, z] = [z, a];
      if (len) {
        lineL[at] = a;
        lineR[at] = z;
        a = read(lineL, at, dL);
        z = read(lineR, at, dR);
        at = (at + 1) & mask;
      }
      if (inv & 1) a = -a;
      if (inv & 2) z = -z;
      if (mode === 1) {
        x = mul16s((a + z) >> 1, gx);
        y = mul16s(mul16s((a - z) >> 1, w), gy);
      } else if (mode === 2) {
        const m = mul16s(a, gx), sd = mul16s(mul16s(z, w), gy);
        x = m + sd;
        y = m - sd;
      } else {
        x = a;
        y = z;
        if (w !== 65536) {
          const m = x + y, sd = mul16s(x - y, w);
          x = (m + sd) >> 1;
          y = (m - sd) >> 1;
        }
        x = mul16s(x, gx);
        y = mul16s(y, gy);
      }
      o.out[i] = o.l[i] = x / 65536;
      o.r[i] = y / 65536;
    }
    s.w = at;
  },
};
/** a Stereo utility's lines for its saved delays (engine.ts, at load and when a delay row changes; the FM-1 sizes them as
 *  the patch loads, and the editor sends the patch again when the size changes): a new size starts empty lines */
export function stutilSize(state: unknown, params: Record<string, number>, sr: number): void {
  const s = state as StuState, len = stuLineLen(params.dl ?? 0, params.dr ?? 0, sr);
  if (len === s.l.length) return;
  s.l = new Int32Array(len);
  s.r = new Int32Array(len);
  s.w = 0;
}
/** a bypassed Stereo utility passes its sides through (engine.c m_bypass): left = in + l (its `out` and `l`), right = r */
export function stutilThru(inp: Record<string, Float32Array>, out: Record<string, Float32Array>, n: number): void {
  for (let i = 0; i < n; i++) {
    const x = (q16s(inp.in[i]) + q16s(inp.l[i])) / 65536, y = q16s(inp.r[i]) / 65536;
    if (out.out) out.out[i] = x;
    if (out.l) out.l[i] = x;
    if (out.r) out.r[i] = y;
  }
}

/** Speak (#1553, D-1275): its phoneme string (the record's data, ModuleInst.phrase) played on a gate as a formant
 * synthesizer's control tracks (speak.ts) */
const speak: ModuleImpl<SpeakState> = {
  def: {
    type: 'speak',
    label: 'Speak',
    since: 74,
    data: SPEAK_BYTES,
    inputs: [gate('gate')],
    outputs: [...SPEAK_TRACKS.map(control), gate('busy'), gate('word')],
    params: [
      param('phrase', 1, SPEAK_PHRASES, 1, { step: 1 }),
      param('rate', 0.25, 4, 1, { step: 0.01, log: true }),
      param('inton', 0, 12, 4, { unit: 'st', step: 0.1 }),
      param('mode', 0, 1, 0, { step: 1, choices: ['phrase', 'word'] }),
    ],
    // the words field and the phoneme box (speak-view.ts): editor only, an assembly card can show it like a row
    views: [param('words', 0, 0, 0, { screen: true })],
  },
  init: () => speakInit(),
  process(c, st) {
    speakBlock(st, c.inp.gate, c.n, c.sr, c.p.phrase ?? 1, c.p.rate ?? 1, c.p.inton ?? 4, c.p.mode ?? 0, c.out);
  },
};

/** firmware/src/engine.c exp2_q16: 2^(e / 65536) as a whole number, from the table of 2^(i/256) in Q28 (0 below 2^0,
 *  0x7fffffff past 2^31); e an int32 */
export function exp2q16(e: number): number {
  const T = DSP_TABLES.EXP2_T, n = e >> 16, fr = e & 0xffff, i = fr >> 8, r = fr & 255;
  const m = T[i] + Math.floor(((T[i + 1] - T[i]) * r) / 256);   // Q28
  if (n < 0) return 0;
  if (n > 31) return 0x7fffffff;
  return Math.min(0x7fffffff, n >= 28 ? m * 2 ** (n - 28) : Math.floor(m / 2 ** (28 - n)));
}

/** the Sampler's rate is worked out again every SAMPLER_SPAN samples (from the pitch at that sample), and held between */
export const SAMPLER_SPAN = 8;
/** the fastest it reads its sample: 2 stored frames a sample (Q16), two octaves above the root (D-1622: decoding is its
 * cost, which grows with the speed; cpu.ts charges a patched pitch at this); a half-rate sample: half of it, the same two
 * octaves (D-1623) */
export const SAMPLER_INC_MAX = 2 << 16;

interface SamplerState {
  on: boolean;          // playing
  rel: boolean;         // the gate fell with the release on: no more looping
  leave: boolean;       // and it fell inside the loop: at loop end, on from the release point (D-1618)
  g1: boolean;          // the gate at the last sample
  f: number;            // the frame it is at
  frac: number;         // and how far past it, Q16
  nx: number;           // the next frame to decode
  s0: number;           // the values of frames f and f + 1
  s1: number;
  dec: AdpcmState;      // the decoder's state before frame nx
  inc: number;          // frames a sample, Q16
  smp: StoredSample | null;   // the sample it is playing (its gate rose with it)
  num: number;          // its number: when STORED_SAMPLES[num] is another one (replaced or deleted), the voice stops (D-1613)
  lsv: number;          // the values of frames loopStart and release: what follows loop end's last frame (D-1621)
  rlv: number;
}

/** the next frame into s1 (s0 takes the last); past the sample's end s1 holds (a loop that ends at the last frame reads
 *  frame loopEnd, which is not there) */
function samplerDecode(s: SamplerState, x: StoredSample): void {
  s.s0 = s.s1;
  if (s.nx < x.frames) {
    const k = pieceOf(s.nx);
    s.s1 = adpcmNext(s.dec, adpcmCode(x.audio[k], s.nx - pieceFirst(k)));
  }
  s.nx++;
}

/** the value of frame `f` decoded from the state `at` before it (engine.c smp_value); 0 past the end */
function samplerValue(x: StoredSample, f: number, at: AdpcmState): number {
  if (f >= x.frames) return 0;
  const k = pieceOf(f);
  return adpcmNext({ ...at }, adpcmCode(x.audio[k], f - pieceFirst(k)));
}

/** s0, s1: the values of frames `to` and to + 1, decoding from frame `from` with the decoder state `at` (from <= to) */
function samplerSeek(s: SamplerState, x: StoredSample, from: number, at: AdpcmState, to: number): void {
  s.nx = from;
  s.dec = { ...at };
  s.s1 = 0;
  while (s.nx < to + 2) samplerDecode(s, x);
}

/**
 * Sampler (docs/ledger/samples.md D-1603, D-1604, D-1612): plays stored sample `sample` (1..8; 0 none) from the FM-1's
 * store (the editor's copy: adpcm.ts STORED_SAMPLES). A rising `gate` plays from the sample's start; with its loop on, it
 * goes back to loop start each time it reaches loop end while the gate is held; the gate falling with its release on jumps
 * to the release point (unless already past it) and plays to the end, but inside the loop, with the release point at or
 * past loop end, it plays on to loop end first (D-1618); with the release off and the loop on it keeps
 * looping. `pitch` (octaves, 0 = C4) plays it at its own speed at its root note; `tune` moves it -24..24 semitones. Linear
 * interpolation between stored values. Integers throughout, as engine.c m_sampler, so both engines give the same samples:
 * the rate is 2^(octaves + 15) frames a sample in Q16 (the sample's own rate is half the FM-1's; a half-rate sample's a
 * quarter, so 2^(octaves + 14), D-1623), worked out when the gate rises and every SAMPLER_SPAN samples, at most
 * SAMPLER_INC_MAX (half of it for a half-rate sample).
 */
const sampler: ModuleImpl<SamplerState> = {
  def: {
    type: 'sampler',
    label: 'Sampler',
    since: 75,
    inputs: [control('pitch'), gate('gate')],
    outputs: [audio('out')],
    params: [
      param('sample', 0, SAMPLE_MAX, 1, { step: 1, choices: ['none', ...Array.from({ length: SAMPLE_MAX }, (_, i) => `${i + 1}`)] }),
      param('tune', -24, 24, 0, { unit: 'st', step: 0.01 }),
      param('level', 0, 1, 0.8, { step: 0.01 }),
    ],
  },
  init: () => ({ on: false, rel: false, leave: false, g1: false, f: 0, frac: 0, nx: 0, s0: 0, s1: 0, dec: { pred: 0, step: 0 }, inc: 0, smp: null, num: 0, lsv: 0, rlv: 0 }),
  process(c, s) {
    const n = c.n, pitch = c.inp.pitch, gt = c.inp.gate, o = c.out.out;
    const num = (q16s(c.p.sample ?? 1) + 32768) >> 16, lvl = Math.max(0, Math.min(65536, q16s(c.p.level ?? 0.8)));
    const tune = Math.max(-24 * 65536, Math.min(24 * 65536, q16s(c.p.tune ?? 0)));
    const cur = num >= 1 && num <= SAMPLE_MAX ? STORED_SAMPLES[num] : null;
    const scale = c.sr === SAMPLE_ENG_SR ? 1 : SAMPLE_ENG_SR / c.sr;   // (the browser's rate; the FM-1's: exact)
    if (s.on && STORED_SAMPLES[s.num] !== s.smp) s.on = false;   // (its sample was replaced or deleted while it played)
    for (let i = 0; i < n; i++) {
      const g = q16s(gt[i]) >= 32768;
      let fresh = false;
      if (g && !s.g1) {
        fresh = true;   // (its rate now, not at the span's next start)
        s.smp = cur;
        if (cur) s.num = num;
        s.on = !!cur && cur.start + 1 < cur.frames;
        s.rel = false;
        s.leave = false;
        s.frac = 0;
        if (s.on && cur) {
          s.lsv = samplerValue(cur, cur.loopStart, cur.atLoop);
          s.rlv = samplerValue(cur, cur.release, cur.atRelease);
          s.f = cur.start;
          samplerSeek(s, cur, cur.start, cur.atStart, cur.start);
        }
      } else if (!g && s.g1 && s.on && s.smp?.releaseOn) {
        const x = s.smp, inLoop = x.loop && !s.rel && s.f >= x.loopStart && s.f < x.loopEnd;
        s.rel = true;
        // (inside the loop, with the release point at or past loop end: on to loop end, then from the release point, so
        // the sound is not cut mid-cycle; at loop end itself that is no jump at all, D-1618)
        if (inLoop && x.release >= x.loopEnd) s.leave = x.release > x.loopEnd;
        else if (s.f < x.release) {
          if (x.release + 1 < x.frames) {
            s.f = x.release;
            samplerSeek(s, x, x.release, x.atRelease, x.release);
          } else s.on = false;
        }
      }
      s.g1 = g;
      const x = s.smp;
      if (!s.on || !x) {
        o[i] = 0;
        continue;
      }
      if (i % SAMPLER_SPAN === 0 || fresh) {
        const half = x.half ? 1 : 0, top = SAMPLER_INC_MAX >> half;
        const e = q16s(pitch[i]) + Math.trunc((tune - ((x.root - 60) << 16)) / 12) + ((15 - half) << 16);
        const inc = Math.min(top, exp2q16(Math.max(-0x80000000, Math.min(0x7fffffff, e))));
        s.inc = scale === 1 ? inc : Math.min(top, Math.round(inc * scale));
      }
      // (the frame after loop end's last is loop start's, or the release point's when it leaves there: D-1621)
      const s1 = s.f + 1 !== x.loopEnd ? s.s1 : x.loop && !s.rel ? s.lsv : s.leave ? s.rlv : s.s1;
      const v = s.s0 + Math.floor(((s1 - s.s0) * s.frac) / 65536);
      o[i] = Math.floor((v * lvl) / 32768) / 65536;
      s.frac += s.inc;
      s.f += s.frac >>> 16;
      s.frac &= 0xffff;
      const wrap = x.loop && !s.rel && s.f >= x.loopEnd, out = s.leave && s.f >= x.loopEnd;
      if (wrap) s.f = x.loopStart + ((s.f - x.loopEnd) % (x.loopEnd - x.loopStart));
      if (out) {
        s.leave = false;
        s.f = x.release + (s.f - x.loopEnd);
      }
      if (s.f + 1 >= x.frames && !(x.loop && !s.rel)) {   // (the end; a loop wraps before it)
        s.on = false;
        continue;
      }
      if (wrap) samplerSeek(s, x, x.loopStart, x.atLoop, s.f);
      else if (out) samplerSeek(s, x, x.release, x.atRelease, s.f);
      else while (s.nx < s.f + 2) samplerDecode(s, x);
    }
  },
};

const ALL = [fm1, osc, lfo, noise, constant, scale, adsr, vca, filter, mixer, delay, reverb, output, glide, shape, env, string, wavetable, chorus, seq, clkdiv, sh, quant, pulse, pan, xfade, vowel, phaser, crush, ladder, dyn, math, logic, grain, comb, modal, shift, part, random, alloc, scope, arp, steps, macro, drummap, pd, env8, select, rateenv, ratio, esp, shreg, comp, range, matrix, harm, lpg, limit, euclid, eq, dx7, stutil, nout, speak, sampler];

/**
 * Every module except the FM-1 panel (the input) and the output has two parameter inputs, p1 and p2, each with an
 * attenuverter (-1..1), and a matrix that says which parameters p1 and p2 control. A parameter's
 * effective value is its base + (block mean of p1 x att1 + block mean of p2 x att2, for the inputs that control it) x
 * (max - min), clamped.
 */
export const PIN_EXEMPT = new Set(['fm1', 'output', 'alloc', 'scope', 'arp', 'drummap', 'harm']);
export const PIN_NAMES = ['p1', 'p2'] as const;
for (const m of ALL)
  if (!PIN_EXEMPT.has(m.def.type) && m.def.params.length) {
    m.def.paramInputs = true;
    m.def.inputs.push({ name: 'p1', kind: 'control', pin: 1 }, { name: 'p2', kind: 'control', pin: 2 });
  }

// ports added after the pins (port indices are append-only): the Steps module's keys in (#134)
steps.def.inputs.push(keys('keys'));
random.def.inputs.push(gate('clock'));
ladder.def.inputs.push(control('fm'));
// the oscillator's second and third phase modulation inputs and its audio-rate index (#518, format 49)
osc.def.inputs.push(audio('pm2'), audio('pm3'), control('index'));
lfo.def.inputs.push(control('shape'));
lfo.def.outputs.push(control('pulse'));
adsr.def.inputs.push(gate('hold'));
filter.def.outputs.push(audio('hp6'));
// Granular's pitch input in octaves, as the Comb filter's (the slider in semitones could not track a keyboard)
grain.def.inputs.push(control('pitch'));
// the Reverb's right-side jacks (#1141, format 67): its `r` input pairs with `in`, its `r` output with `out`
reverb.def.inputs.push(audio('r'));
reverb.def.outputs.push(audio('r'));
// the Delay's and the Chorus's right input (#1141, format 67): it pairs with `in`
delay.def.inputs.push(audio('r'));
chorus.def.inputs.push(audio('r'));
// the Freq shifter's phase modulation input (#1337, format 70): any signal as a phase modulation carrier
shift.def.inputs.push({ ...audio('pm'), since: 70 });

/**
 * Jack pairs (#1141): per type, the right jack of the pair whose left jack is the type's first input (RIGHT_IN) or first
 * output (RIGHT_OUT). A stereo cable into the left input while the right one has no cable feeds L to the left and R to the
 * right; a cable from the left output into a stereo module carries the pair (engine.ts feeds; engine.c cab_feed, from
 * defs.h DEF_RIN / DEF_ROUT). Keep in step with export-defs.ts. The Stereo utility's pairs (#1324) are its stereo jacks:
 * `in` with `r`, `out` with `r` (feeds.ts has their own rules).
 */
export const RIGHT_IN: Readonly<Record<string, string>> = { output: 'r', delay: 'r', reverb: 'r', chorus: 'r', stutil: 'r' };
export const RIGHT_OUT: Readonly<Record<string, string>> = { pan: 'r', delay: 'r', reverb: 'r', chorus: 'r', stutil: 'r' };

export const IMPLS: Record<string, ModuleImpl> = Object.fromEntries(ALL.map((m) => [m.def.type, m as ModuleImpl]));

export const DEFS: Record<string, ModuleDef> = Object.fromEntries(Object.values(IMPLS).map((m) => [m.def.type, m.def]));
