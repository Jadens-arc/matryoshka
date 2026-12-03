// SPDX-License-Identifier: GPL-3.0-only
// Hand-written maps for user presets when a factory engine was rebuilt (#627, D-865): which rows of an earlier structure
// feed which rows of the next one, where the automatic map (scripts/lineage-lib.ts: a row that is still there keeps its
// value, a new row takes the engine's Init value) does not cover the change. A structure change whose automatic map
// leaves an earlier row out needs an entry here: a map, or `none` (the presets of that structure stay as they are). The
// tests fail until it has one. Rows are named as in src/preset-lineage.json: type#id.param, in the structure they belong
// to. A row of the newer structure not named here is matched automatically, or takes the Init value.
import { RATIOS } from './modules';

/** how one row of the newer structure gets its value: from one earlier row as it is; from one or two earlier rows read as
 * whole numbers through a table (the value at place (a - lo[0]) * n[1] + (b - lo[1]), each held inside its n places);
 * from one earlier row through a line, x * mul + add, held inside min .. max (`key`: a second earlier row read as a whole
 * number picks the line, place key - lo held inside the lines; without it there is one line); from one earlier row
 * through a curve (straight between the points (at, v), held at the ends; `by`: times a second earlier row, `plus`:
 * plus one); one value whatever the earlier preset (where the rebuild's gain staging differs: the level that plays the
 * earlier presets as loud as they were); or the engine's Init value */
export type HandRow = 'init' | { from: string } | { table: string[]; lo: number[]; n: number[]; v: number[] }
  | { line: string; key?: string; lo?: number; mul: number[]; add: number[]; min: number; max: number }
  | { curve: string; at: number[]; v: number[]; by?: string; plus?: string } | { value: number };
export type HandMap =
  | { engine: string; from: string; to: string; why: string; rows: Record<string, HandRow> }
  | { engine: string; from: string; to: string; none: string };

/** Algo Four (#658): an oscillator's coarse (semitones, from -12: lower lands on 0.50) to the Ratio position nearest to it
 * (log distance), and its fine (cents, -4..4: beyond lands on the end) to the nearest DETUNE position (2.6 / 3 cents each) */
const COARSE_LO = -12;
const COARSE_TO_RATIO = Array.from({ length: 61 }, (_, k) => {
  const want = Math.log2(2 ** ((COARSE_LO + k) / 12));
  // 45 st is operator 4's Init, which had a fine of +70 cents with it: 14.00, as Init is now
  if (COARSE_LO + k === 45) return RATIOS.indexOf(14);
  return RATIOS.reduce((best, r, i) => (Math.abs(Math.log2(r) - want) < Math.abs(Math.log2(RATIOS[best]) - want) ? i : best), 0);
});
const FINE_TO_DETUNE = Array.from({ length: 9 }, (_, k) => Math.max(0, Math.min(6, Math.round((k - 4) / (2.6 / 3)) + 3)));
/** Oracle V's structure in 1.11 (#658) */
const ORACLE_1_11 = '6282b61f';
/** 8 Lire's structure in 1.11 (#658) */
const LIRE_1_11 = '0935c0fa';

/** the positions 1..8 of an eight-way Selector from a number 0..7 */
const ONE_UP = [1, 2, 3, 4, 5, 6, 7, 8];

/** a curve from one earlier row, read through `f` at `n` + 1 points evenly spaced from `lo` to `hi` (logarithmically when
 * both are above 0 and `log`) */
function curveOf(row: string, lo: number, hi: number, f: (x: number) => number, log = false, n = 32): { curve: string; at: number[]; v: number[] } {
  const at = Array.from({ length: n + 1 }, (_, i) => (log ? lo * (hi / lo) ** (i / n) : lo + ((hi - lo) * i) / n));
  return { curve: row, at, v: at.map(f) };
}
/** a time (or any value on a logarithmic range lo .. hi) to the place 0..1 of a knob that sweeps that range in equal
 * ratios (a Macro on a logarithmic parameter: the time it plays is the same) */
const toLogKnob = (row: string, lo: number, hi: number): HandRow => curveOf(row, lo, hi, (x) => Math.log(x / lo) / Math.log(hi / lo), true);
/** a continuous value to the Selector position whose value is nearest it: `values` the positions' values (any order),
 * `pos` their positions (the step half-way between neighbours) */
function toNearest(row: string, values: number[], pos: number[]): HandRow {
  const order = values.map((v, i) => [v, pos[i]]).sort((a, b) => a[0] - b[0]);
  const at: number[] = [], v: number[] = [];
  order.forEach(([x, p], i) => {
    if (i > 0) {
      const mid = (order[i - 1][0] + x) / 2;
      at.push(mid, mid + 1e-6);
      v.push(order[i - 1][1], p);
    }
  });
  return { curve: row, at, v };
}
/** a switch's position `off` where a continuous row is 0 (within 0.001), `on` where it is not */
const onWhenNonZero = (row: string, off: number, on: number): HandRow => ({ curve: row, at: [-1e-3, -1e-3 + 1e-6, 1e-3 - 1e-6, 1e-3], v: [on, off, off, on] });
/** the 909 Kit's lean mix level (Init `init0`) as a TR-909 voice's LEVEL (Init `init`): the lean card's mix ran into a
 * drive, which squeezed a level change to 0.64 of its decibels, and the TR-909's voices sum 0.9 dB louder (measured on
 * the released presets) */
const kitLevel = (row: string, init0: number, init: number): HandRow => curveOf(row, 0, 1, (l) => Math.min(2, 0.9 * init * (l / init0) ** 0.64));

/** rows of the newer structure that start at Init (where the automatic map would pair them with the wrong module) */
const inits = (rows: string[]): Record<string, HandRow> => Object.fromEntries(rows.map((r) => [r, 'init' as HandRow]));
/** middle C in Hz (an oscillator's pitch input at 0) */
const C4 = 261.6255653;
/** Vernon 100's 1.2 oscillator wave (sine, triangle, saw, square) to its place on the EML colour bank */
const VERNON_COLOR: HandRow = { table: ['osc#8.wave'], lo: [0], n: [4], v: [0, 0, 5 / 7, 0.45] };
/** Briefcase 3's 1.2 TONE (the output filter's morph) to the output filter knob it carries on to today */
const BRIEFCASE_TONE: HandRow = { curve: 'filter#13.morph', at: [0, 0.15, 0.5, 1], v: [0.073, 0.25, 0.5, 1] };
/** Monolith D's RANGE Selectors (LO, 32', 16', 8', 4', 2'): the semitones they add, and their positions */
const RANGE_ST = [-48, -24, -12, 0, 12, 24];
const RANGE_POS = [1, 2, 3, 4, 5, 6];
/** what a coarse tune (semitones) leaves over the RANGE position nearest it: the oscillator's FREQ (its own coarse tune) */
function rangeRest(row: string): HandRow {
  const at: number[] = [], v: number[] = [];
  RANGE_ST.forEach((o, i) => {
    const lo = i === 0 ? -48 : (RANGE_ST[i - 1] + o) / 2 + 1e-6, hi = i === RANGE_ST.length - 1 ? 48 : (o + RANGE_ST[i + 1]) / 2;
    at.push(lo, hi);
    v.push(lo - o, hi - o);
  });
  return { curve: row, at, v };
}

export const HAND_MAPS: HandMap[] = [
  {
    engine: 'Verona Drum 1', from: 'db9de761', to: '7bd94d43',
    why: 'issue #782: MASTER controls both stereo output amplifiers at the same value; PAN starts centered',
    rows: { 'macro#3.value': { from: 'mixer#3.l1' } },
  },
  // ---- the whole Scrooge (D-1056): each voice's A-B pan (-1..1) becomes the A-B switch's nearest position (A, A+B, B);
  // its X and Y amounts have no place on the X-Y switch (X, OFF, Y), which starts at Init; VOL A becomes the one VOL
  // (VOL B, which the factory presets always set with it, goes). The new SLEW, MELT and shape rows start at Init.
  {
    engine: 'Scrounge', from: 'ed682e82', to: '2253126c',
    why: 'D-1056: the whole Scrooge; A-B and X-Y are 3-way switches, one VOL',
    rows: {
      'select#16.pos': { line: 'pan#11.pan', mul: [1], add: [2], min: 1, max: 3 },
      'select#27.pos': { line: 'pan#17.pan', mul: [1], add: [2], min: 1, max: 3 },
      'select#39.pos': { line: 'pan#24.pan', mul: [1], add: [2], min: 1, max: 3 },
      'select#50.pos': { line: 'pan#30.pan', mul: [1], add: [2], min: 1, max: 3 },
      'select#62.pos': { line: 'pan#37.pan', mul: [1], add: [2], min: 1, max: 3 },
      'select#13.pos': 'init', 'select#24.pos': 'init', 'select#36.pos': 'init', 'select#47.pos': 'init', 'select#59.pos': 'init',
      'shape#6.level+shape#7.level': { from: 'shape#6.level' },
    },
  },
  // ---- the whole TR-808 (D-1053): every row of the eight-voice card keeps its value but the low tom's TUNING, which was
  // its body's coarse tune (semitones) and is now the TR-808's TUNING knob, a Macro over seven semitones either way of
  // the body's -12 (a tuning further out lands on the knob's end). The open hihat's DECAY is named, as the cymbal's
  // DECAY (an envelope's r3 too) would otherwise take it. The new voices, switches, ACCENT and PRE-SCALE start at Init.
  {
    engine: '808 kit', from: 'b3d5b969', to: '5609dff3',
    why: 'D-1053: the whole TR-808; the low tom\'s tuning on its ±7-semitone knob',
    rows: {
      'macro#13.value': { line: 'modal#42.coarse', mul: [1 / 14], add: [19 / 14], min: 0, max: 1 },
      'env#55.r3': { from: 'env#35.r3' }, 'env#103.r3': 'init',
    },
  },
  // ---- the whole TR-909 (D-1055): the lean card's rows that are still a knob of the TR-909 keep their values: the kick's
  // and snare's tune, the kick's attack, the snare's snappy, the open hat's decay. The kick's and the closed hat's decay
  // are their envelopes' r3 under the KICK DECAY and HAT DECAY Macros (0.3 of the r3's logarithmic travel), so each
  // becomes the time it played: r3 x 10000^(0.3 x macro). The three mix levels move each voice's own LEVEL in step (the
  // kick's, the snare's, and the toms', rim's, clap's, hats', crash's and ride's from HATS AND PERC: the level at Init
  // times the mix level over its Init); the one tom decay moves the three toms' in step. The lean card's inner voice rows
  // (gains, drive, the snare's tail and filters, rim, clap and cowbell decays) are no knob of the TR-909: they go. The
  // snare's TONE, TOTAL ACCENT, FLAM, SHUFFLE and SCALE start at Init.
  {
    engine: '909 kit', from: '141e7773', to: 'e15440d5',
    why: 'D-1055: the whole TR-909; the knobs the lean card shared with it keep their values, the mix levels the voices\' levels',
    rows: {
      'osc#43.coarse': { from: 'osc#2.coarse' }, 'mixer#52.l2': { from: 'mixer#11.l2' }, 'osc#58.coarse': { from: 'osc#17.coarse' },
      'mixer#61.l1': { from: 'mixer#20.l1' }, 'env#104.r3': { from: 'env#34.r3' },
      'env#46.r3': { ...curveOf('macro#28.value', 0, 1, (m) => 10000 ** (0.3 * m)), by: 'env#5.r3' },
      'env#99.r3': { ...curveOf('macro#30.value', 0, 1, (m) => 10000 ** (0.3 * m)), by: 'env#25.r3' },
      'vca#53.gain': kitLevel('mixer#1.l1', 0.24, 1),
      'vca#62.gain': kitLevel('mixer#1.l2', 0.22, 1),
      ...Object.fromEntries(([['vca#69', 0.5], ['vca#74', 0.5], ['vca#79', 0.5], ['vca#87', 0.35], ['vca#95', 1.2], ['vca#100', 1], ['vca#115', 0.7], ['vca#122', 1]] as const)
        .map(([m, init]) => [`${m}.gain`, kitLevel('mixer#1.l3', 0.16, init)])),
      ...Object.fromEntries(([['env#67', 0.35], ['env#72', 0.32], ['env#77', 0.28]] as const)
        .map(([m, init]) => [`${m}.r2`, { line: 'env#37.r2', mul: [init / 0.28], add: [0], min: 0.001, max: 10 }])),
      'filter#55.cutoff': 'init',
    },
  },
  // ---- the 909 Kit's one hi-hat LEVEL (#1124): the hihat LEVEL row also sets the open hat's level VCA, as the TR-909's
  // one HH LEVEL knob does. The row keeps the closed hat's value; every other row is still there.
  {
    engine: '909 kit', from: 'c8210529', to: '1c8069fc',
    why: '#1124: one LEVEL for both hi-hats; the closed hat\'s level is the shared one',
    rows: { 'vca#103.gain+vca#111.gain': { from: 'vca#103.gain' } },
  },
  // ---- the 909 Kit's FLAM as the DRUMS track's flam (format 73): the FLAM Selector's position 1..8 becomes the track's
  // flam position 0..7, the same interval; SHUFFLE, SCALE and the track's rows keep theirs, at their new places (the card's
  // local ids after the third Drum map and its five Crossfaders, which play 1.32's FLAM keys as plain hits)
  {
    engine: '909 kit', from: '2b510f49', to: '9c14ad1b',
    why: 'format 73: FLAM is the DRUMS track\'s flam, its eight positions as they were',
    rows: {
      'steps#8.flam': { line: 'select#11.pos', mul: [1], add: [-1], min: 0, max: 7 },
      'select#16.pos': { from: 'select#12.pos' }, 'select#17.pos': { from: 'select#13.pos' },
      'steps#8.grid': { from: 'steps#9.grid' }, 'steps#8.len': { from: 'steps#9.len' },
    },
  },
  // ---- the whole DRM1 MKIV (D-899): each row of the six-channel card goes to the same channel's row of the same label
  // (HI HAT is HI HAT 1); the duplicated drum and hat modules would otherwise pair with the wrong channel. The snare's NOISE
  // and REVERB were its envelopes' peaks with one VCA at 1 and are now their VCAs' gains: the same number. MULTI's PITCH 2
  // / 3 were the oscillators' coarse tune (semitones, PITCH's 19 its middle) and are now octaves below PITCH. DRUM 2, HI
  // HAT 2, the TRIG switches and NOISE COLOR start at Init.
  {
    engine: 'Verona Drum 1', from: '7bd94d43', to: 'ad27b323',
    why: 'D-899: the whole DRM1 MKIV; rows by channel and label',
    rows: {
      'env#8.r2': { from: 'env#8.r2' }, 'osc#4.coarse': { from: 'osc#4.coarse' }, 'scale#6.gain': { from: 'scale#6.gain' }, 'env#5.r2': { from: 'env#5.r2' },
      'shape#7.drive': { from: 'shape#7.drive' }, 'vca#11.gain': { from: 'vca#10.gain' }, 'env#12.l1': { from: 'env#11.l1' }, 'pan#96.pan': { from: 'pan#60.pan' },
      'vca#13.gain': { from: 'vca#12.gain' }, 'env#17.r2': { from: 'env#16.r2' }, 'osc#14.coarse': { from: 'osc#13.coarse' }, 'scale#18.gain': { from: 'scale#17.gain' },
      'env#21.l1': { from: 'env#20.l1' }, 'scale#16.gain': { from: 'scale#15.gain' }, 'osc#15.coarse': { from: 'osc#14.coarse' }, 'shape#19.drive': { from: 'shape#18.drive' },
      'pan#97.pan': { from: 'pan#61.pan' }, 'vca#22.gain': { from: 'vca#21.gain' }, 'env#23.r2': { from: 'env#22.r2' }, 'scale#24.offset': { from: 'scale#23.offset' },
      'scale#24.gain': { from: 'scale#23.gain' }, 'env#35.l1': { from: 'env#28.l1' }, 'filter#36.cutoff': { from: 'filter#29.cutoff' }, 'pan#99.pan': { from: 'pan#62.pan' },
      'vca#37.gain': { from: 'vca#30.gain' }, 'env#40.r2': { from: 'env#33.r2' }, 'vca#41.gain': { from: 'env#33.l1' }, 'env#38.r2': { from: 'env#31.r2' },
      'vca#39.gain': { from: 'env#31.l1' }, 'env#42.l1': { from: 'env#34.l1' }, 'filter#43.res': { from: 'filter#35.res' }, 'filter#43.cutoff': { from: 'filter#35.cutoff' },
      'pan#100.pan': { from: 'pan#63.pan' }, 'vca#44.gain': { from: 'vca#36.gain' }, 'env#48.r3': { from: 'env#40.r3' }, 'filter#51.cutoff': { from: 'filter#43.cutoff' },
      'scale#50.gain': { from: 'scale#42.gain' }, 'env#49.l1': { from: 'env#41.l1' }, 'filter#51.res': { from: 'filter#43.res' }, 'xfade#46.mix': { from: 'xfade#38.mix' },
      'osc#45.coarse': { from: 'osc#37.coarse' }, 'pan#101.pan': { from: 'pan#64.pan' }, 'vca#54.gain': { from: 'vca#46.gain' }, 'env#66.r2': { from: 'env#54.r2' },
      'vca#67.gain': { from: 'vca#55.gain' }, 'lfo#60.wide': { from: 'lfo#49.wide' }, 'vca#65.gain': { from: 'vca#53.gain' }, 'filter#68.res': { from: 'filter#56.res' },
      'filter#68.cutoff': { from: 'filter#56.cutoff' }, 'pan#103.pan': { from: 'pan#65.pan' }, 'vca#69.gain': { from: 'vca#57.gain' }, 'macro#2.value': { from: 'macro#3.value' },
      'const#28.value': { line: 'osc#26.coarse', mul: [1 / 12], add: [-19 / 12], min: -4, max: 4 },
      'const#32.value': { line: 'osc#27.coarse', mul: [1 / 12], add: [-19 / 12], min: -4, max: 4 },
      // DRUM 2, HI HAT 2, the TRIG switches and NOISE COLOR: Init (not a copy of the pair's old values)
      'env#73.r2': 'init', 'osc#70.coarse': 'init', 'scale#74.gain': 'init', 'env#77.l1': 'init', 'scale#72.gain': 'init', 'osc#71.coarse': 'init',
      'shape#75.drive': 'init', 'pan#98.pan': 'init', 'vca#78.gain': 'init', 'select#57.pos': 'init', 'env#82.r3': 'init', 'filter#85.cutoff': 'init',
      'scale#84.gain': 'init', 'env#83.l1': 'init', 'filter#85.res': 'init', 'xfade#80.mix': 'init', 'osc#79.coarse': 'init', 'select#91.pos': 'init',
      'pan#102.pan': 'init', 'vca#88.gain': 'init', 'noise#64.color': 'init',
    },
  },
  // ---- Verona Drum 1's knobs over the original's travel (#866): PITCH of the kick and the DRUMs is a Macro over the
  // panel's range, the kick's BEND its pitch envelope's peak and a DRUM's FM INT its modulator's level. Those rows start at
  // Init: moving the old values through lines would take the FM-1's migration tables to 3,537 bytes, past their budget. The
  // kick's ATTACK is now the spike's shape (its tail) at the peak Init had, so it starts at Init too (the click as it was).
  // The clap's NOISE is now the claps' only level (the level pulse beside the noise bursts is gone), at a higher Init, so
  // it starts at Init too. The rest go by channel and label: the inserted Macros move every later module, and the
  // automatic map would pair those with the channel before.
  {
    engine: 'Verona Drum 1', from: 'ad27b323', to: '81c25295',
    why: '#866: PITCH, the kick\'s BEND and ATTACK, FM INT and the clap\'s NOISE; rows by channel and label',
    rows: {
      'macro#7.value': 'init', 'env#5.l1': 'init', 'env#13.l2': 'init',
      'macro#20.value': 'init', 'scale#19.gain': { from: 'scale#18.gain' }, 'env#23.l1': { from: 'env#21.l1' },
      'osc#16.level': 'init', 'osc#16.coarse': { from: 'osc#15.coarse' },
      'macro#77.value': 'init', 'scale#76.gain': { from: 'scale#74.gain' }, 'env#80.l1': { from: 'env#77.l1' },
      'osc#73.level': 'init', 'osc#73.coarse': { from: 'osc#71.coarse' },
      'env#37.l1': { from: 'env#35.l1' }, 'env#44.l1': { from: 'env#42.l1' },
      'env#51.l1': { from: 'env#49.l1' }, 'scale#52.gain': { from: 'scale#50.gain' }, 'osc#47.coarse': { from: 'osc#45.coarse' },
      'env#86.l1': { from: 'env#83.l1' }, 'scale#87.gain': { from: 'scale#84.gain' }, 'osc#82.coarse': { from: 'osc#79.coarse' },
      'vca#67.gain': 'init',
    },
  },
  // ---- Verona Drum 1's FM FREQ over the original's travel (#866): it was the modulator's coarse tune (semitones) and is
  // now a Macro over 1.25 to 550 Hz (drum 1) or 785 Hz (drum 2), a straight line in octaves from 16.35 Hz
  // (scripts/verona-voices.ts fmTravel). The other rows go by channel and label: the inserted modules move every later
  // one, and the automatic map would pair some with the wrong channel.
  {
    engine: 'Verona Drum 1', from: '81c25295', to: '62778a73',
    why: '#866: FM FREQ over the knob\'s travel; rows by channel and label',
    rows: {
      'pan#105.pan': { from: 'pan#99.pan' }, 'env#26.l1': { from: 'env#23.l1' }, 'shape#24.drive': { from: 'shape#21.drive' }, 'pan#106.pan': { from: 'pan#100.pan' },
      'vca#27.gain': { from: 'vca#24.gain' }, 'env#78.r2': { from: 'env#75.r2' }, 'macro#80.value': { from: 'macro#77.value' }, 'scale#79.gain': { from: 'scale#76.gain' },
      'env#86.l1': { from: 'env#80.l1' }, 'osc#76.level': { from: 'osc#73.level' }, 'shape#84.drive': { from: 'shape#78.drive' }, 'pan#107.pan': { from: 'pan#101.pan' },
      'vca#87.gain': { from: 'vca#81.gain' }, 'env#28.r2': { from: 'env#25.r2' }, 'scale#29.offset': { from: 'scale#26.offset' }, 'scale#29.gain': { from: 'scale#26.gain' },
      'env#40.l1': { from: 'env#37.l1' }, 'const#33.value': { from: 'const#30.value' }, 'const#37.value': { from: 'const#34.value' }, 'filter#41.cutoff': { from: 'filter#38.cutoff' },
      'pan#108.pan': { from: 'pan#102.pan' }, 'vca#42.gain': { from: 'vca#39.gain' }, 'env#45.r2': { from: 'env#42.r2' }, 'vca#46.gain': { from: 'vca#43.gain' },
      'env#43.r2': { from: 'env#40.r2' }, 'vca#44.gain': { from: 'vca#41.gain' }, 'env#47.l1': { from: 'env#44.l1' }, 'filter#48.res': { from: 'filter#45.res' },
      'filter#48.cutoff': { from: 'filter#45.cutoff' }, 'pan#109.pan': { from: 'pan#103.pan' }, 'vca#49.gain': { from: 'vca#46.gain' }, 'env#53.r3': { from: 'env#50.r3' },
      'filter#56.cutoff': { from: 'filter#53.cutoff' }, 'scale#55.gain': { from: 'scale#52.gain' }, 'env#54.l1': { from: 'env#51.l1' }, 'filter#56.res': { from: 'filter#53.res' },
      'xfade#51.mix': { from: 'xfade#48.mix' }, 'osc#50.coarse': { from: 'osc#47.coarse' }, 'select#62.pos': { from: 'select#59.pos' }, 'pan#110.pan': { from: 'pan#104.pan' },
      'vca#59.gain': { from: 'vca#56.gain' }, 'env#91.r3': { from: 'env#85.r3' }, 'filter#94.cutoff': { from: 'filter#88.cutoff' }, 'scale#93.gain': { from: 'scale#87.gain' },
      'env#92.l1': { from: 'env#86.l1' }, 'filter#94.res': { from: 'filter#88.res' }, 'xfade#89.mix': { from: 'xfade#83.mix' }, 'osc#88.coarse': { from: 'osc#82.coarse' },
      'select#100.pos': { from: 'select#94.pos' }, 'pan#111.pan': { from: 'pan#105.pan' }, 'vca#97.gain': { from: 'vca#91.gain' }, 'env#71.r2': { from: 'env#68.r2' },
      'vca#72.gain': { from: 'vca#69.gain' }, 'lfo#65.wide': { from: 'lfo#62.wide' }, 'noise#69.color': { from: 'noise#66.color' }, 'vca#70.gain': { from: 'vca#67.gain' },
      'filter#73.res': { from: 'filter#70.res' }, 'filter#73.cutoff': { from: 'filter#70.cutoff' }, 'pan#112.pan': { from: 'pan#106.pan' }, 'vca#74.gain': { from: 'vca#71.gain' },
      // (FM FREQ: the coarse tune through fmTravel's line, inverted; the modulator 9 semitones over middle C lands on 0.96)
      'macro#23.value': { line: 'osc#16.coarse', mul: [0.00945685426], add: [0.874888312], min: 0, max: 1 },
      'macro#83.value': { line: 'osc#73.coarse', mul: [0.00890047805], add: [0.823611473], min: 0, max: 1 },
    },
  },
  // ---- the whole NOON (D-1054): each channel's pitch, second slider and volume go to its `main`, `secondary` and `volume`
  // (DOT's and BACID's Ladder cutoff and resonance are now their Multimode's, the same numbers). CYMPATH's pitch was its
  // oscillator's coarse tune and is now the main slider's Macro, -10 .. +40 semitones over 0 .. 1. A one-way LINK amount
  // above 0 turns its button on (8-1 is 8>1); at 0 or below (a ducking link) it stays off. `main` is `main volume`, the
  // same number. The odd and even CV rows have no row now (nor the CV mute buttons); MOD, mute and 1>8 start at Init.
  {
    engine: 'Meridian 8', from: 'dfc4cd9c', to: 'bef10cad',
    why: 'D-1054: the whole NOON; rows by channel',
    rows: {
      'osc#23.coarse': { from: 'osc#10.coarse' }, 'filter#24.cutoff': { from: 'ladder#11.cutoff' }, 'vca#21.gain': { from: 'vca#9.gain' },
      'osc#32.coarse': { from: 'osc#14.coarse' }, 'scale#33.gain': { from: 'scale#15.gain' }, 'vca#30.gain': { from: 'vca#13.gain' },
      'modal#44.coarse': { from: 'modal#20.coarse' }, 'modal#44.struct': { from: 'modal#20.struct' }, 'vca#40.gain': { from: 'vca#17.gain' },
      'comb#54.coarse': { from: 'comb#24.coarse' }, 'comb#54.fb': { from: 'comb#24.fb' }, 'vca#51.gain': { from: 'vca#22.gain' },
      'macro#64.value': { line: 'osc#27.coarse', mul: [1 / 50], add: [10 / 50], min: 0, max: 1 },
      'crush#67.rate': { from: 'crush#28.rate' }, 'vca#61.gain': { from: 'vca#26.gain' },
      'osc#75.coarse': { from: 'osc#31.coarse' }, 'scale#76.gain': { from: 'scale#32.gain' }, 'vca#73.gain': { from: 'vca#30.gain' },
      'osc#85.coarse': { from: 'osc#35.coarse' }, 'vowel#86.vowel': { from: 'vowel#36.vowel' }, 'vca#83.gain': { from: 'vca#34.gain' },
      'osc#95.coarse': { from: 'osc#39.coarse' }, 'filter#96.res': { from: 'ladder#40.res' }, 'vca#93.gain': { from: 'vca#38.gain' },
      'select#5.pos': { line: 'scale#41.gain', mul: [1000], add: [1], min: 1, max: 2 },
      'select#107.pos': { line: 'scale#42.gain', mul: [1000], add: [1], min: 1, max: 2 },
      'select#108.pos': { line: 'scale#43.gain', mul: [1000], add: [1], min: 1, max: 2 },
      'select#109.pos': { line: 'scale#44.gain', mul: [1000], add: [1], min: 1, max: 2 },
      'select#110.pos': { line: 'scale#45.gain', mul: [1000], add: [1], min: 1, max: 2 },
      'select#111.pos': { line: 'scale#46.gain', mul: [1000], add: [1], min: 1, max: 2 },
      'select#112.pos': { line: 'scale#47.gain', mul: [1000], add: [1], min: 1, max: 2 },
      'select#113.pos': { line: 'scale#48.gain', mul: [1000], add: [1], min: 1, max: 2 },
      'shape#8.level+shape#9.level': { from: 'macro#6.value' },
    },
  },
  // ---- 1.5.0 (#430's predecessors): the FM-1 instruments rebuilt at parity with their originals, other modules and rows
  // than their 1.2 .. 1.4 structures. Each row moves to the row that does its job now, in that row's units; a row with no
  // such place goes (said for each). Where the rebuild's gain staging differs, a level row plays the released presets
  // as loud as they were (measured on today's engine, build/translate-review's renders).
  //
  // Io 4 (the Jupiter-4): the one envelope drives both the VCF and the VCA envelopes; the filter, the HPF, the LFO's rate
  // and the modulation amounts keep their values (LFO → PITCH turns the VCO's modulation switch to LFO, LFO → FILTER the
  // VCF's, when there was any); PWM turns PW MODE to MOD where there was any; the pulse width lands on the nearest PW
  // position (50, 40, 20, 10 %); the wave on SAW (sine, triangle, saw) or PULSE (square, with that width); the LFO's wave
  // on SINE (sine, triangle, S&H, random), SAW or SQUARE; KYBD off / on on KYBD FOLLOW 10 % / 100 %; ENSEMBLE on where its
  // mix was above 0. LEVEL is 0.83 (Init 0.56). Gone: VOICES (no row), the ensemble's DEPTH and RATE (fixed now, at the
  // values every 1.2 preset had).
  {
    engine: 'Io 4', from: '6573011a', to: 'bcfb20df', why: '1.5.0: the Jupiter-4 rebuild; one envelope for both, switches for the modulation, the width and the waves',
    rows: {
      'scale#14.gain': { from: 'scale#2.gain' }, 'select#35.pos': onWhenNonZero('scale#2.gain', 3, 1),
      'scale#15.gain': { from: 'scale#4.gain' }, 'select#36.pos': onWhenNonZero('scale#4.gain', 2, 1),
      'filter#49.cutoff': { from: 'filter#10.cutoff' }, 'select#18.pos': onWhenNonZero('scale#3.gain', 1, 2),
      'ladder#42.cutoff': { from: 'ladder#7.cutoff' }, 'ladder#42.cvamt': { from: 'ladder#7.cvamt' }, 'ladder#42.res': { from: 'ladder#7.res' },
      'select#27.pos': { table: ['ladder#7.track'], lo: [0], n: [2], v: [1, 4] },
      'select#17.pos': toNearest('osc#6.pw', [0.5, 0.4, 0.2, 0.1], [1, 2, 3, 4]),
      'select#16.pos': { table: ['osc#6.wave'], lo: [0], n: [4], v: [2, 2, 2, 4] },
      ...Object.fromEntries(['adsr#43', 'adsr#46'].flatMap((m) => ['a', 'd', 'r', 's', 'view'].map((q) => [`${m}.${q}`, { from: `adsr#8.${q}` }]))),
      'lfo#7.rate': { from: 'lfo#1.rate' }, 'select#8.pos': { table: ['lfo#1.wave'], lo: [0], n: [6], v: [1, 1, 3, 2, 1, 1] },
      'select#51.pos': onWhenNonZero('chorus#11.mix', 1, 2),
      'scope#52.view': { from: 'scope#12.view' }, 'vca#47.gain': { value: 0.83 },
    },
  },
  // Sallen 20 (the MS-20): the filters, both envelopes, the MG and the modulation amounts keep their values on their
  // rows (an envelope amount in octaves is the EG2/EXT amount, the same number); VCO 1's coarse tune lands on the
  // nearest SCALE (32', 16', 8', 4'); VCO 1's wave on TRIANGLE (sine, triangle), SAW or PULSE (square); VCO 2's on SAW,
  // SQUARE, or RING where the ring level was up; the MG's wave on the WAVEFORM knob (triangle at its middle, saw at its
  // end). The mixer levels are 1.2 times what they were. Gone: DRIVE (no shaper after the filters now) and the scope.
  {
    engine: 'Sallen 20', from: '52587cb7', to: '2db4c1e1', why: '1.5.0: the MS-20 rebuild; scale and wave switches, the filters and envelopes on their rows',
    rows: {
      'adsr#20.a': { from: 'adsr#9.a' }, 'adsr#20.r': { from: 'adsr#9.r' },
      'select#4.pos': { table: ['osc#3.coarse'], lo: [-48], n: [97], v: Array.from({ length: 97 }, (_, k) => Math.min(4, Math.max(1, Math.round((k - 48) / 12) + 3))) },
      'select#6.pos': { table: ['osc#3.wave'], lo: [0], n: [4], v: [1, 1, 2, 3] },
      'mixer#14.l1': { line: 'osc#3.level', mul: [1.2], add: [0], min: 0, max: 1 }, 'osc#8.pw': { from: 'osc#3.pw' },
      'select#7.pos': { table: ['vca#5.gain', 'osc#4.wave'], lo: [0, 0], n: [2, 4], v: [1, 1, 1, 2, 4, 4, 4, 4] },
      'scale#25.gain': { from: 'scale#15.gain' },
      'filter#15.cutoff': { from: 'filter#6.cutoff' }, 'scale#28.gain': { from: 'filter#6.cvamt' }, 'filter#15.res': { from: 'filter#6.res' },
      'macro#24.value': { table: ['lfo#12.wave'], lo: [0], n: [6], v: [0.5, 0.5, 1, 0.5, 0.5, 0.5] },
      'filter#16.cutoff': { from: 'filter#7.cutoff' }, 'scale#30.gain': { from: 'filter#7.cvamt' }, 'filter#16.res': { from: 'filter#7.res' },
      'glide#3.time': { from: 'glide#2.time' }, 'lfo#23.rate': { from: 'lfo#12.rate' },
      'osc#9.coarse': { from: 'osc#4.coarse' }, 'osc#9.fine': { from: 'osc#4.fine' }, 'mixer#14.l2': { line: 'osc#4.level', mul: [1.2], add: [0], min: 0, max: 1 },
      'scale#26.gain': { from: 'scale#13.gain' }, 'scale#29.gain': { from: 'scale#14.gain' },
      ...Object.fromEntries(['a', 'd', 'r', 's', 'view'].map((q) => [`adsr#22.${q}`, { from: `adsr#10.${q}` }])),
    },
  },
  // Vernon 100 (the ElectroComp 101): one polyphonic oscillator, an LFO, a sample and hold and an SVF became four
  // oscillators on two keyboard voices. The one oscillator's wave is oscillators 2 and 3's colour on the EML colour bank
  // (triangle 0, square 3/7, saw 5/7: a sine lands on the triangle, the square on 0.45, where the 1.5 card put the 1.2
  // Init's square of width 0.45); the LFO is oscillator 1 at its low range with its triangle colour: LFO RATE is its tune
  // (octaves above C4 / 400), LFO → PITCH its share of the osc mixer (200 cents a unit, held at ±100 cents) with
  // oscillators 2 and 3 taking the mixer when it is on. NOISE is the noise generator's white side (1.4 x the level: the
  // oscillators sit at 0.7 on the filter input, the old one at 0.5). The filter's rows keep their values; ENV 1 → FILTER
  // (0..4 octaves) is the filter control's env 1 side (4 octaves a unit); MODE (the 24 dB low pass blended into the high
  // pass) is the nearest response on the four-way switch: low pass below 0.2, high pass above 0.8, notch (low pass plus
  // high pass, the blend's shape) between. The envelopes' A and S keep their values, D is the DECAY Macro's place
  // (0.001 .. 5 s in equal ratios). AMP SHAPER is 0.245 (Init 0.12). Gone: WIDTH (the colour bank has no pulse width),
  // LFO → WIDTH (nothing sweeps a colour), S&H → FILTER (no sample and hold), KBD TRACK (the filter always follows a
  // keyboard voice) and VOICES (two keyboard voices, fixed).
  {
    engine: 'Vernon 100', from: '00c036a8', to: '41211a52', why: '1.5.0: the ElectroComp 101 rebuild; the wave on the oscillators\' colour, the LFO as oscillator 1',
    rows: {
      'wavetable#23.pos': VERNON_COLOR, 'wavetable#24.pos': VERNON_COLOR,
      'scale#21.offset': curveOf('lfo#1.rate', 0.02, 40, (r) => Math.log2((r * 400) / C4), true),
      'math#26.off': { curve: 'scale#2.gain', at: [-0.5, 0, 0.5], v: [-1 / 12, 0, -1 / 12] },
      'select#33.pos': onWhenNonZero('scale#2.gain', 1, 2), 'select#36.pos': onWhenNonZero('scale#2.gain', 1, 2),
      'math#43.off': { line: 'noise#4.level', mul: [-1.4], add: [0], min: -1, max: 0 },
      'filter#45.cutoff': { from: 'filter#9.cutoff' }, 'filter#45.res': { from: 'filter#9.res' },
      'math#48.off': { line: 'filter#9.cvamt', mul: [0.25], add: [0], min: 0, max: 1 },
      'select#46.pos': { curve: 'filter#9.morph', at: [0.2, 0.2 + 1e-6, 0.8, 0.8 + 1e-6], v: [1, 4, 4, 3] },
      'adsr#10.a': { from: 'adsr#10.a' }, 'macro#11.value': toLogKnob('adsr#10.d', 0.001, 5), 'adsr#10.s': { from: 'adsr#10.s' },
      'adsr#10.view': { from: 'adsr#10.view' },
      'adsr#13.a': { from: 'adsr#11.a' }, 'macro#14.value': toLogKnob('adsr#11.d', 0.001, 5), 'adsr#13.s': { from: 'adsr#11.s' },
      'adsr#13.view': { from: 'adsr#11.view' },
      'scope#58.view': { from: 'scope#13.view' }, 'mixer#57.l1': { value: 0.245 },
    },
  },
  // Canvas (the Music Easel): the complex oscillator, its modulation oscillator, the wave folder and the lopass gate keep
  // their rows where the Easel has them. MOD RATIO and MOD FINE are the modulation oscillator's frequency and fine tune
  // (semitones above the keys: its + hi range), PITCH the complex oscillator's; FM INDEX was the carrier's phase
  // modulation (radians) and is the INDEX scale before the carrier's fixed 1.2: x / 1.2. The old modulator was a sine, so
  // the waveshape is sine. TIMBRE and RANDOM keep their values; PULSER RATE is the pulser's PERIOD, 1 / rate. GATE COLOR
  // (the gate's cutoff at rest, swept four octaves by the envelope) is LEVEL 1 PROC, the envelope's sweep of the gate:
  // 0.555 at 100 Hz, 1/11 a unit per octave below and 1/16 above (measured on the lopass gate); CHAN A is 1.95. The
  // envelope's ATTACK and DECAY are its attack and decay; SUSTAIN (a level) is its MODE: sustained at 0.5 and above,
  // transient below. Gone: VACTROL (no row), FOLDS and SYMMETRY (the Easel's folder has fixed stages and symmetry).
  {
    engine: 'Canvas', from: 'b708700b', to: '5ae3f8ec', why: '1.5.0: the Music Easel rebuild; the oscillators, folder, gate and envelope on their Easel rows',
    rows: {
      'osc#19.coarse': { from: 'osc#2.coarse' }, 'osc#19.fine': { from: 'osc#2.fine' }, 'select#18.pos': { value: 2 },
      'osc#19.wave': { value: 0 },
      'osc#26.coarse': { from: 'osc#3.coarse' },
      'scale#20.gain': { line: 'osc#3.pm', mul: [1 / 1.2], add: [0], min: 0, max: 4 },
      'shape#29.drive': { from: 'shape#4.drive' }, 'scale#30.gain': { from: 'scale#12.gain' },
      'env#5.r1': curveOf('lfo#9.rate', 0.02, 40, (r) => Math.min(10, Math.max(0.001, 1 / r - 0.003)), true),
      'scale#33.gain': {
        curve: 'filter#7.cutoff',
        at: [...Array.from({ length: 8 }, (_, i) => 20 * 5 ** (i / 8)), ...Array.from({ length: 25 }, (_, i) => 100 * 160 ** (i / 24))],
        v: [...Array.from({ length: 8 }, (_, i) => 0.555 + Math.log2(0.2 * 5 ** (i / 8)) / 11), ...Array.from({ length: 25 }, (_, i) => Math.min(4, 0.555 + Math.log2(160 ** (i / 24)) / 16))],
      },
      'math#48.ka': { value: 1.95 },
      'env#13.r1': { from: 'adsr#5.a' }, 'env#13.r4': { from: 'adsr#5.r' },
      'select#12.pos': { curve: 'adsr#5.s', at: [0.5 - 1e-6, 0.5], v: [2, 1] },
      'env#13.view': { from: 'adsr#5.view' }, 'scope#50.view': { from: 'scope#13.view' },
    },
  },
  // Wanderer (the Pro-One): the oscillators' levels are the mixer's VCO 1 / VCO 2, the noise level its NOISE/RING slot
  // (on NOISE) and also the S&H's noise level (as the old noise fed the sample and hold at its level); a VCO's wave, pw,
  // coarse and fine, the filters, both envelopes and the LFO rate keep their values. The Ladder's envelope amount
  // (0..4 oct) is MOD 3 (ADSR) over the Ladder's 4 octaves (amount / 4); S&H → FILTER (its gain times the old 2.4-octave
  // amount) is MOD 2 (S/H) over 4 octaves (gain x 0.6); KBD TRACK on is MOD 1 (KYBD) at 0.25, a full octave per octave,
  // off 0. VCA LEVEL is 1.65 (the old patch's VCA played at 1.3, no row). Gone: RING MOD (the one NOISE/RING slot plays
  // the noise) and VOICES (the rebuild is monophonic). The new switches, FM, PWM, portamento and lag start at Init.
  {
    engine: 'Wanderer', from: '1486a89e', to: '2700d0b6', why: '1.5.0: the Pro-One rebuild; filter amounts on the MOD bus, levels on the mixer',
    rows: {
      'scope#47.view': { from: 'scope#14.view' },
      'osc#15.wave': { from: 'osc#6.wave' }, 'osc#15.pw': { from: 'osc#6.pw' }, 'mixer#31.l1': { from: 'osc#6.level' },
      'osc#22.wave': { from: 'osc#7.wave' }, 'osc#22.coarse': { from: 'osc#7.coarse' }, 'osc#22.fine': { from: 'osc#7.fine' },
      'mixer#31.l2': { from: 'osc#7.level' },
      'mixer#31.l3': { from: 'noise#2.level' }, 'math#25.kb': { from: 'noise#2.level' },
      'ladder#36.cutoff': { from: 'ladder#9.cutoff' }, 'ladder#36.res': { from: 'ladder#9.res' },
      'mixer#35.l1': { table: ['ladder#9.track'], lo: [0], n: [2], v: [0, 0.25] },
      'mixer#35.l2': { line: 'scale#4.gain', mul: [0.6], add: [0], min: 0, max: 1 },
      'mixer#35.l3': { line: 'ladder#9.cvamt', mul: [0.25], add: [0], min: 0, max: 1 },
      'filter#37.cutoff': { from: 'filter#13.cutoff' },
      ...Object.fromEntries(['a', 'd', 's', 'r', 'view'].map((q) => [`adsr#41.${q}`, { from: `adsr#10.${q}` }])),
      'adsr#42.a': { from: 'adsr#11.a' }, 'adsr#42.r': { from: 'adsr#11.r' }, 'adsr#42.view': { from: 'adsr#11.view' },
      'scale#39.gain': { value: 1.65 },
      'lfo#8.rate': { from: 'lfo#1.rate' },
      ...inits(['osc#15.coarse', 'osc#15.fine', 'osc#22.pw', 'noise#23.color', 'math#25.ka', 'select#30.pos', 'select#24.pos',
        'select#26.pos', 'select#32.pos', 'select#33.pos', 'select#34.pos', 'select#38.pos', 'select#44.pos', 'select#45.pos',
        'select#46.pos', 'select#9.pos', 'select#10.pos', 'select#11.pos', 'select#13.pos', 'select#16.pos', 'select#17.pos',
        'select#19.pos', 'select#21.pos', 'math#12.ka', 'math#12.kb', 'math#18.ka', 'math#18.kb', 'scale#14.gain', 'scale#20.gain',
        'glide#28.time', 'macro#4.value', 'scale#39.offset']),
    },
  },
  // Briefcase 3 (the VCS3), its routings on fixed matrix pins (no rows): the oscillators' levels and shape, ring mod,
  // noise, resonance, spring and the trapezoid's attack and on time keep their values; the trapezoid's decay (its third
  // stage then) is its fourth stage now. TONE (a 24 dB low pass at 1500 Hz morphing into its high pass) is both output
  // filters' morph as the knob it carries on to today (flat at 0.5): 0 a low pass near 1500 Hz (0.073), 0.15 (every 1.2
  // preset) 0.25 where the spectrum matches (measured), 0.5 flat, 1 high pass. OSC 2 FREQ (semitones) is osc 2's
  // frequency (octaves), with the +6 cents every 1.2 preset had on its fine. The OSC 3 LFO is oscillator 3 at -4 octaves:
  // its rate becomes the frequency that plays it. The cutoff moves up by 2^1.25: the matrix's envelope pin swings it 1.25
  // octaves either way, where the old 2.5-octave amount swept up from it. The reverb's output level is 0.65. Gone: OSC 2
  // FINE (the frequency dial has no fine), ENV → FILTER, OSC 3 → FILTER and OSC 3 → OSC 1 (matrix pins, no rows: fixed at
  // the old Init amounts) and OSC 3 WAVE (its pins take the triangle only). The output levels, joystick, osc 3's levels
  // and the new rows start at Init.
  {
    engine: 'Briefcase 3', from: '06ea3383', to: 'cf5034d5', why: '1.5.0: the VCS3 rebuild; the oscillators\' frequencies in octaves, the cutoff at the envelope\'s middle',
    rows: {
      'filter#26.morph': BRIEFCASE_TONE, 'filter#29.morph': BRIEFCASE_TONE,
      'env#16.r1': { from: 'env#11.r1' }, 'env#16.r2': { from: 'env#11.r2' }, 'env#16.r4': { from: 'env#11.r3' },
      'env#16.view': { from: 'env#11.view' },
      'osc#2.level': { from: 'osc#2.level' }, 'osc#3.level': { from: 'osc#3.level' },
      'osc#4.level': { from: 'osc#4.level' }, 'osc#4.pw': { from: 'osc#4.pw' },
      'scale#9.offset': { curve: 'osc#4.coarse', at: [-48, 48], v: [(-48 + 0.06) / 12, (48 + 0.06) / 12] },
      'vca#13.gain': { from: 'vca#9.gain' }, 'noise#11.level': { from: 'noise#8.level' },
      'ladder#14.cutoff': { curve: 'ladder#10.cutoff', at: [20, 16000 / 2 ** 1.25], v: [20 * 2 ** 1.25, 16000] },
      'ladder#14.res': { from: 'ladder#10.res' },
      'reverb#20.mix': { from: 'reverb#14.mix' }, 'scope#30.view': { from: 'scope#15.view' },
      'mixer#21.l1': { value: 0.65 },
      'scale#10.offset': curveOf('lfo#5.rate', 0.02, 40, (x) => Math.log2((x * 16) / C4), true),
      ...inits(['scale#8.offset', 'scale#24.offset', 'scale#27.offset', 'noise#11.color', 'scale#12.gain', 'const#22.value',
        'const#23.value', 'osc#5.level', 'osc#6.level', 'osc#6.pw', 'osc#7.level', 'mixer#15.l1', 'mixer#19.l1', 'vca#17.gain']),
    },
  },
  // Silver Box (the TB-303): CUT OFF FREQ is the ladder's cutoff raised by the lift the old ACCENT gave every note
  // (velocity x accent x env mod into the cutoff, half an octave at the factory presets' 0.25 and 2.6; the new accent
  // fires only on accented notes). RESONANCE (a Macro onto the ladder's), ENV MOD (octaves, the old cvamt), ACCENT and
  // DECAY keep their numbers. The waveform goes to the nearest of SAW and SQUARE (sine and triangle, odd harmonics only, to
  // SQUARE). TUNING was the coarse tune (semitones, -12 the patch's own) and is a Macro over five semitones either way of
  // -12. Gone: AMP DECAY (the TB-303's VCA decay is fixed), SLIDE (fixed), DRIVE (no shaper after the VCA) and the
  // envelope and scope displays.
  {
    engine: 'Silver Box', from: 'e18a8dd2', to: '105fd470', why: '1.5.0: the TB-303 rebuild; the cutoff with the old accent\'s lift, the waveform on its nearest, the tuning on its ±5-semitone knob',
    rows: {
      'ladder#11.cutoff': { line: 'ladder#7.cutoff', mul: [2 ** ((100 / 127) * 0.25 * 2.6)], add: [0], min: 20, max: 16000 },
      'macro#10.value': { from: 'ladder#7.res' }, 'scale#7.gain': { from: 'ladder#7.cvamt' }, 'scale#8.gain': { from: 'scale#6.gain' },
      'adsr#5.d': { from: 'adsr#5.d' },
      'select#14.pos': { table: ['osc#4.wave'], lo: [0], n: [6], v: [2, 2, 1, 2, 1, 1] },
      'macro#15.value': { line: 'osc#4.coarse', mul: [0.1], add: [1.7], min: 0, max: 1 },
    },
  },
  // Monolith D (the Minimoog): an oscillator's coarse tune lands on the RANGE position nearest it (LO, 32' .. 2': -4, -2,
  // -1, 0, 1, 2 octaves) and, for oscillators 2 and 3, what is left over on its FREQ (oscillator 1 has none); FINE stays.
  // A waveform goes to the nearest WAVE position. The oscillator and noise levels are the MIXER's times 0.7 / 0.47
  // (today's VOLUME starts at 0.47 where the patch's VCA was 0.7). MOD MIX, CUTOFF and EMPHASIS stay; CONTOUR (the
  // ladder's cvamt) is the filter envelope's depth, the same octaves. OSC MOD and FILTER MOD were amounts and are
  // switches: ON where there was any. GLIDE keeps its time, GLIDE ON is on above the 1 ms floor; KBD TRACK off / on is KBD
  // CONTROL OFF / 1+2. Each contour's attack and sustain stay, its decay is the DECAY Macro's place (1 ms .. 5 s in equal
  // ratios); the loudness contour's release sets the one DECAY switch (on above 10 ms). Gone: the filter contour's
  // release (one DECAY switch for both, the loudness contour's decides), DRIVE (fixed at the 1.4 every preset had) and the
  // scope.
  {
    engine: 'Monolith D', from: '404a1620', to: '44089bcc', why: '1.5.0: the Minimoog rebuild; coarse tunes on the RANGE Selectors (the rest on FREQ), waves on the nearest WAVE, mod amounts as switches, decays on the DECAY knobs',
    rows: {
      'select#6.pos': toNearest('osc#3.coarse', RANGE_ST, RANGE_POS),
      'select#7.pos': toNearest('osc#4.coarse', RANGE_ST, RANGE_POS), 'osc#13.coarse': rangeRest('osc#4.coarse'), 'osc#13.fine': { from: 'osc#4.fine' },
      'select#8.pos': toNearest('osc#5.coarse', RANGE_ST, RANGE_POS), 'osc#14.coarse': rangeRest('osc#5.coarse'), 'osc#14.fine': { from: 'osc#5.fine' },
      'select#9.pos': { table: ['osc#3.wave'], lo: [0], n: [6], v: [1, 1, 3, 4, 2, 3] },
      'select#10.pos': { table: ['osc#4.wave'], lo: [0], n: [6], v: [1, 1, 3, 4, 2, 3] },
      'select#11.pos': { table: ['osc#5.wave'], lo: [0], n: [6], v: [1, 1, 3, 4, 1, 2] },
      ...Object.fromEntries(([['l1', 'osc#3.level'], ['l2', 'osc#4.level'], ['l3', 'osc#5.level'], ['l4', 'noise#6.level']] as const)
        .map(([l, row]) => [`mixer#17.${l}`, { line: row, mul: [0.7 / 0.47], add: [0], min: 0, max: 1 }])),
      'xfade#18.mix': { from: 'xfade#7.mix' },
      'select#20.pos': onWhenNonZero('scale#9.gain', 1, 2), 'select#21.pos': onWhenNonZero('scale#10.gain', 1, 2),
      'glide#2.time': { from: 'glide#2.time' }, 'select#3.pos': { curve: 'glide#2.time', at: [0.0015, 0.0015 + 1e-6], v: [1, 2] },
      'ladder#28.cutoff': { from: 'ladder#12.cutoff' }, 'ladder#28.res': { from: 'ladder#12.res' }, 'scale#27.gain': { from: 'ladder#12.cvamt' },
      'select#22.pos': { table: ['ladder#12.track'], lo: [0], n: [2], v: [1, 4] },
      'adsr#25.a': { from: 'adsr#11.a' }, 'adsr#25.s': { from: 'adsr#11.s' }, 'macro#26.value': toLogKnob('adsr#11.d', 0.001, 5),
      'adsr#25.view': { from: 'adsr#11.view' },
      'adsr#29.a': { from: 'adsr#13.a' }, 'adsr#29.s': { from: 'adsr#13.s' }, 'macro#30.value': toLogKnob('adsr#13.d', 0.001, 5),
      'adsr#29.view': { from: 'adsr#13.view' },
      'select#24.pos': { curve: 'adsr#13.r', at: [0.01, 0.01 + 1e-6], v: [1, 2] },
    },
  },

  // ---- 1.7.0, D-852: the hold and drone rows are Macros, not Consts. The number that reaches the voice at a row value is
  // the same, so the value carries over as it is.
  {
    engine: '8 Lire', from: 'd34140e9', to: '15c37cee', why: 'D-852: the hold rows became Macros (same value)',
    rows: { 'macro#41.value': { from: 'const#41.value' }, 'macro#42.value': { from: 'const#42.value' } },
  },
  {
    engine: 'Elvira 2', from: '90b55ac5', to: '2596beed', why: 'D-852: the drone rows became Macros (same value)',
    rows: {
      'macro#9.value': { from: 'const#9.value' }, 'macro#14.value': { from: 'const#14.value' },
      'macro#19.value': { from: 'const#19.value' }, 'macro#24.value': { from: 'const#24.value' },
    },
  },
  // ---- the lighter set (#858): RESO and the delay's MIX carry over; CUTOFF and the LFOs' FREQ are 0..1 Macros now (a log
  // scale no line can follow), so they start at Init; LFO 2's wave is the Oscillator's (S&H and random become its S&H
  // mode); its amount into BITE drives a VCA before the fold instead of the fold's drive (about 1.4 times the depth)
  {
    engine: 'Elvira 2', from: '2596beed', to: '7857b726', why: 'issue #858: twelve filter types, the reverb, audio-rate LFOs, the sequencer, OUCH feedback',
    rows: {
      'macro#51.value': 'init', 'macro#52.value': { from: 'ladder#28.res' },
      'delay#70.mix+reverb#71.mix': { from: 'delay#29.mix' },
      'shape#76.drive': { from: 'shape#30.drive' }, 'mixer#78.l1': { from: 'shape#30.level' },
      'macro#2.value': 'init', 'macro#8.value': 'init',
      'osc#10.wave': { table: ['lfo#3.wave'], lo: [0], n: [6], v: [0, 1, 2, 3, 3, 3] },
      'select#17.pos': { table: ['lfo#3.wave'], lo: [0], n: [6], v: [1, 1, 1, 1, 2, 2] },
      'scale#19.gain': { line: 'scale#5.gain', mul: [1.4], add: [0], min: -4, max: 4 },
    },
  },

  // ---- 1.7.0, issue #430 (D-706): Cassia 1's line controls follow the CZ-1's. A line's wave was a number 0..7 (saw ..
  // reso 3) and is now a Selector at that position + 1; wave 2 was 0..8 (off, saw .. reso 3) and is now a Selector of off
  // and seven waveforms (reso 3 is left out: it lands on reso 2). The line row (1, 2, 1+2') and the 1+1' switch are one
  // Selector: 1, 2, 1+1', 1+2'. The ring and noise switches (each 1 off, 2 on; noise after ring) are one mod row: 1 off,
  // 2 ring, 3 noise.
  {
    engine: 'Cassia 1', from: '62d178d5', to: '2b89b424', why: 'issue #430: the waves, line and modulation became Selectors',
    rows: {
      'select#10.pos': { table: ['const#10.value'], lo: [0], n: [8], v: ONE_UP },
      'select#13.pos': { table: ['const#13.value'], lo: [0], n: [8], v: ONE_UP },
      'select#11.pos': { table: ['const#11.value'], lo: [0], n: [8], v: ONE_UP },
      'select#14.pos': { table: ['const#14.value'], lo: [0], n: [8], v: ONE_UP },
      // line 1, 2, 1+2' (old) by 1+1' off, on: 1, 2, 1+1' (3), 1+2' (4)
      'select#9.pos': { table: ['select#43.pos', 'const#9.value'], lo: [1, 0], n: [3, 2], v: [1, 1, 2, 2, 4, 3] },
      // ring off, on by noise off, on: noise wins (it comes after the ring)
      'select#37.pos': { table: ['select#40.pos', 'select#42.pos'], lo: [1, 1], n: [2, 2], v: [1, 3, 2, 3] },
    },
  },

  // ---- 1.11, issue #681: Io 4's KEY ASSIGNMENT is one Selector (POLY I, POLY II, UNISON I, UNISON II) whose cables set
  // the Voicing's assign and unison, where it was the Voicing's assign row (rotate, lowest, reuse, reset) and unison row
  // (off, on, share). Unison on is UNISON I and share UNISON II, whatever the assign; with unison off, lowest is POLY II
  // and the other assign modes (rotate, and reuse and reset, which the JP-4 has not got) are POLY I.
  {
    engine: 'Io 4', from: 'bcfb20df', to: '908f8d0d', why: 'issue #681: the assign and unison rows became one key assign switch',
    rows: {
      'select#55.pos': { table: ['alloc#1.assign', 'alloc#1.unison'], lo: [0, 0], n: [4, 3], v: [1, 3, 4, 2, 3, 4, 1, 3, 4, 1, 3, 4] },
    },
  },

  // ---- 1.11, issue #658: Algo Four plays the DX100's eight algorithms with eight voices, an operator's pitch is a Ratio
  // (the DX100's 64 frequency ratios and seven DETUNE positions) where it was the oscillator's coarse (semitones) and fine
  // (cents), and one volume row after the voices takes the two stack mix rows' place. A coarse value lands on the ratio
  // nearest to it (below 0.50: 0.50; 45, Init's, on 14.00); a fine value on the DETUNE position nearest to it (0.87 cents a position; beyond
  // +-2.6 cents: +-3). The volume is stack 1→2 mix's value times 0.56: the eight-algorithm patch sums the carriers
  // louder, and at 0.56 the released presets play as loud as on 1.10 (within 1.1 dB; stack 3→4 mix, which one volume
  // cannot follow, goes). The index rows of operators 1 and 3 keep theirs.
  {
    engine: 'Algo Four', from: '666a5214', to: '2e17ed93', why: 'issue #658: algorithms, the DX100 ratio table, one volume row',
    rows: {
      'osc#2.pm': { from: 'osc#2.pm' },
      'osc#10.pm': { from: 'osc#8.pm' },
      'osc#14.fb': { from: 'osc#11.fb' },
      'mixer#25.l1': { line: 'mixer#14.l1', mul: [0.56], add: [0], min: 0, max: 1 },
      ...Object.fromEntries(([['ratio#5', 'osc#2'], ['ratio#9', 'osc#5'], ['ratio#13', 'osc#8'], ['ratio#17', 'osc#11']] as const).flatMap(([to, from]) => [
        [`${to}.ratio`, { table: [`${from}.coarse`], lo: [COARSE_LO], n: [COARSE_TO_RATIO.length], v: COARSE_TO_RATIO }],
        [`${to}.detune`, { table: [`${from}.fine`], lo: [-4], n: [9], v: FINE_TO_DETUNE }],
      ])),
    },
  },
  // ---- 1.31, D-1063: Algo Four's velocity row (the voice's level follows the key's velocity). A preset made before it
  // played every key at full level, so its velocity starts at 0: it plays as it did.
  {
    engine: 'Algo Four', from: '2e17ed93', to: '95af3fce', why: 'D-1063: the velocity row; earlier presets play every key at full level',
    rows: { 'scale#29.gain': { value: 0 } },
  },

  // ---- 1.11, issue #658: Oracle V gets the Prophet-5's functions its FM-1 version had cut. Oscillator A's wave became its
  // SAW and PULSE switches (square: pulse only; any other wave: saw only), B's its SAW, TRI and PULSE (sine and triangle:
  // tri; square: pulse; the others: saw), the LFO's wave its SAW, TRI and SQUARE (sine, triangle, S&H and random: tri). The
  // A, B and noise levels moved to the mixer, the envelope amount from the filter to its own row, the vibrato to Wheel-Mod's
  // freq A and freq B. Poly Mod's filter envelope amount keeps its value; its osc B amount (a phase-modulation index in
  // radians before, a frequency amount now) is half the index, as the factory's POLY-MOD BELL moved (3 to 1.5). The
  // Prophet-5 mixer and VCA play quieter: the volume is 1.4 times what it was, which plays the released presets as loud
  // as on 1.10 (within 1.5 dB, UNISON BASS aside: see the tests).
  {
    engine: 'Oracle V', from: '7a7a26f6', to: ORACLE_1_11, why: 'issue #658: the Prophet-5 functions the FM-1 version had cut',
    rows: {
      ...Object.fromEntries(['adsr#11', 'adsr#13'].flatMap((m) => ['a', 'd', 's', 'r', 'view'].map((q) => [`${m}.${q}`, { from: `${m}.${q}` }]))),
      ...Object.fromEntries(['alloc#5.voices', 'alloc#5.unison', 'glide#6.time', 'ladder#12.cutoff', 'ladder#12.res', 'ladder#12.track', 'lfo#1.rate',
        'osc#7.coarse', 'osc#7.fine', 'scale#10.gain', 'scale#9.gain', 'scale#3.gain', 'scope#15.view', 'scope#16.view', 'scope#17.view']
        .map((r) => [r, { from: r }])),
      'vca#14.gain': { line: 'vca#14.gain', mul: [1.4], add: [0], min: 0, max: 2 },
      'scale#32.gain': { curve: 'osc#8.pm', at: [0, 8], v: [0, 4], by: 'osc#7.level' },
      'mixer#31.l1': { from: 'osc#8.level' },
      'mixer#31.l2': { from: 'osc#7.level' },
      'mixer#31.l3': { from: 'noise#4.level' },
      'scale#20.offset': { from: 'osc#8.pw' },
      'scale#40.gain': { from: 'ladder#12.cvamt' },
      'scale#52.gain': { from: 'scale#3.gain' },
      // the wave switches (1 OFF, 2 ON) from the waves (osc: sine, triangle, saw, square, sharktooth, reverse saw; LFO: sine,
      // triangle, saw, square, S&H, random)
      'select#24.pos': { table: ['osc#8.wave'], lo: [0], n: [6], v: [2, 2, 2, 1, 2, 2] },
      'select#25.pos': { table: ['osc#8.wave'], lo: [0], n: [6], v: [1, 1, 1, 2, 1, 1] },
      'select#28.pos': { table: ['osc#7.wave'], lo: [0], n: [6], v: [1, 1, 2, 1, 2, 2] },
      'select#29.pos': { table: ['osc#7.wave'], lo: [0], n: [6], v: [2, 2, 1, 1, 1, 1] },
      'select#30.pos': { table: ['osc#7.wave'], lo: [0], n: [6], v: [1, 1, 1, 2, 1, 1] },
      'select#47.pos': { table: ['lfo#1.wave'], lo: [0], n: [6], v: [1, 1, 2, 1, 1, 1] },
      'select#48.pos': { table: ['lfo#1.wave'], lo: [0], n: [6], v: [2, 2, 1, 1, 2, 2] },
      'select#49.pos': { table: ['lfo#1.wave'], lo: [0], n: [6], v: [1, 1, 1, 2, 1, 1] },
    },
  },
  // ---- the LFO to 500 Hz (#862): the LFO rate in Hz (0.02..40) became `lfo freq` (-4..4 over 0.022..500 Hz, equal
  // ratios per step: the Const into the LFO oscillator's pitch). The rate lands where it plays the same Hz (the FM-1's
  // move table could not carry that curve; the editor's can). Every other row is still there.
  {
    engine: 'Oracle V', from: ORACLE_1_11, to: '2a53eef2', why: 'issue #862: the LFO reaches 500 Hz, its rate on a Const',
    rows: { 'const#64.value': curveOf('lfo#1.rate', 0.02, 40, (f) => Math.max(-4, (8 * Math.log(f / 0.022)) / Math.log(500 / 0.022) - 4), true) },
  },
  // ---- 1.11: Wanderer XL took Wanderer's slot (D-348): each VCO plays its saw and its pulse at once, the mixer's wave
  // switches pick one, and the rows moved to other modules. A row keeps its value where it is the same control; a VCO's
  // wave (sine, triangle, saw, square, sharktooth, reverse saw) becomes its switch (square: SQUARE, the others: SAW); the
  // noise colour (0 white, 1 pink) its WHITE / PINK switch. Coarse and fine (semitones and cents on the oscillators
  // before) are now octaves into both oscillators' pitch: coarse / 12 and fine / 1200, the same pitch.
  {
    engine: 'Wanderer', from: '2700d0b6', to: '9133c74f', why: 'Wanderer XL took the slot (D-348): two oscillators a VCO',
    rows: {
      'math#14.off': { line: 'osc#15.coarse', mul: [1 / 12], add: [0], min: -4, max: 4 },
      'select#11.v1': { line: 'osc#15.fine', mul: [1 / 1200], add: [0], min: -4, max: 4 },
      'math#22.off': { line: 'osc#22.coarse', mul: [1 / 12], add: [0], min: -4, max: 4 },
      'select#19.v1': { line: 'osc#22.fine', mul: [1 / 1200], add: [0], min: -4, max: 4 },
      'select#10.pos': { from: 'select#9.pos' }, 'math#14.ka': { from: 'math#12.ka' },
      'select#12.pos': { from: 'select#10.pos' }, 'math#14.kb': { from: 'math#12.kb' },
      'select#13.pos': { from: 'select#11.pos' }, 'osc#18.pw': { from: 'osc#15.pw' },
      'scale#16.gain': { from: 'scale#14.gain' }, 'select#15.pos': { from: 'select#13.pos' },
      'select#25.pos': { from: 'select#21.pos' }, 'math#22.ka': { from: 'math#18.ka' },
      'select#20.pos': { from: 'select#16.pos' }, 'math#22.kb': { from: 'math#18.kb' },
      'select#21.pos': { from: 'select#17.pos' }, 'osc#27.pw': { from: 'osc#22.pw' },
      'scale#24.gain': { from: 'scale#20.gain' }, 'select#23.pos': { from: 'select#19.pos' },
      'lfo#8.rate': { from: 'lfo#8.rate' }, 'math#32.ka': { from: 'math#25.ka' }, 'math#32.kb': { from: 'math#25.kb' },
      'select#31.pos': { from: 'select#24.pos' }, 'select#33.pos': { from: 'select#26.pos' },
      'glide#35.time': { from: 'glide#28.time' }, 'macro#4.value': { from: 'macro#4.value' },
      'mixer#41.l1': { from: 'mixer#31.l1' }, 'mixer#41.l2': { from: 'mixer#31.l2' },
      'mixer#41.l3': { from: 'mixer#31.l3' }, 'select#40.pos': { from: 'select#30.pos' },
      'ladder#46.cutoff': { from: 'ladder#36.cutoff' }, 'ladder#46.res': { from: 'ladder#36.res' },
      'mixer#45.l1': { from: 'mixer#35.l1' }, 'select#42.pos': { from: 'select#32.pos' },
      'mixer#45.l2': { from: 'mixer#35.l2' }, 'select#43.pos': { from: 'select#33.pos' },
      'mixer#45.l3': { from: 'mixer#35.l3' }, 'select#44.pos': { from: 'select#34.pos' },
      'filter#47.cutoff': { from: 'filter#37.cutoff' }, 'select#48.pos': { from: 'select#38.pos' },
      'scale#49.gain': { from: 'scale#39.gain' }, 'scale#49.offset': { from: 'scale#39.offset' },
      'adsr#52.view': { from: 'adsr#42.view' }, 'adsr#52.a': { from: 'adsr#42.a' }, 'adsr#52.r': { from: 'adsr#42.r' },
      'select#55.pos': { from: 'select#46.pos' }, 'adsr#51.view': { from: 'adsr#41.view' },
      'adsr#51.a': { from: 'adsr#41.a' }, 'adsr#51.d': { from: 'adsr#41.d' }, 'adsr#51.s': { from: 'adsr#41.s' },
      'adsr#51.r': { from: 'adsr#41.r' }, 'select#54.pos': { from: 'select#45.pos' },
      'select#53.pos': { from: 'select#44.pos' }, 'scope#56.view': { from: 'scope#47.view' },
      'select#38.pos': { table: ['osc#15.wave'], lo: [0], n: [6], v: [1, 1, 1, 2, 1, 1] },
      'select#39.pos': { table: ['osc#22.wave'], lo: [0], n: [6], v: [1, 1, 1, 2, 1, 1] },
      'select#29.pos': { table: ['noise#23.color'], lo: [0], n: [2], v: [1, 2] },
    },
  },

  // ---- 1.11: Hera 4 took Hera 6's slot with Hera 6 XL's Juno-106 panel at five voices (owner ruling 2026-11-07). The
  // Ladder became a Multimode filter (cutoff and resonance keep their values), the filter's envelope amount and key follow
  // moved to their own rows; the DCO's wave (sine, triangle, saw, square, sharktooth, reverse saw) became its PULSE and
  // SAW switches (square: pulse only; the others: saw only). The PWM slider is the LFO's depth (PWM mode LFO) where the
  // preset modulated the width, else the width itself (mode MAN: 0 is 50 %, 0.8 is 15 %, as the factory moved GLASS PAD).
  // The envelope's decay and release run 2.4 times longer on the ADSR's long range, so they are divided by 2.4. The HPF's
  // cutoff lands on the nearest of its positions 1 (flat, under 200 Hz), 2 and 3 (above 800 Hz); the chorus is off at mix
  // 0, I up to mix 0.55 and II above (its depth and rate are the Juno's fixed ones). Voices and the scope have no row.
  {
    engine: 'Hera 4', from: '7ec3be68', to: '24fe2e10', why: 'Hera 4 took the slot (owner ruling 2026-11-07): the Juno-106 panel',
    rows: {
      'filter#9.cutoff': { from: 'ladder#9.cutoff' }, 'filter#9.res': { from: 'ladder#9.res' }, 'scale#32.gain': { from: 'ladder#9.cvamt' },
      'scale#36.gain': { from: 'ladder#9.track' },
      'macro#45.value': { curve: 'osc#7.pw', at: [0.06, 0.5], v: [1, 0], plus: 'scale#3.gain' },
      'select#48.pos': onWhenNonZero('scale#3.gain', 2, 1),
      'select#29.pos': { table: ['osc#7.wave'], lo: [0], n: [6], v: [1, 1, 1, 2, 1, 1] },
      'select#31.pos': { table: ['osc#7.wave'], lo: [0], n: [6], v: [2, 2, 2, 1, 2, 2] },
      'adsr#10.d': { line: 'adsr#10.d', mul: [1 / 2.4], add: [0], min: 0.001, max: 5 },
      'adsr#10.r': { line: 'adsr#10.r', mul: [1 / 2.4], add: [0], min: 0.001, max: 8 },
      'select#53.pos': toNearest('filter#12.cutoff', [20, 120, 250], [2, 3, 4]),
      'vca#11.gain': { curve: 'ladder#9.res', at: [0, 0.1, 0.2, 0.35, 1], v: [1.15, 1.08, 0.85, 0.62, 0.3], by: 'vca#11.gain' },
      'select#55.pos+select#56.pos': { curve: 'chorus#13.mix', at: [1e-3, 1e-3 + 1e-6, 0.55, 0.55 + 1e-6], v: [1, 2, 2, 3] },
    },
  },

  // ---- 1.11, issue #658: 8 Lire follows the Lyra-8's manual (8 Lire XL's build): each pair's FM source switch (FM, OFF,
  // LFO) where each group had a bus of levels (the other group, the LFO, the delay's output), the structure switch, TOTAL
  // FB and LINK, two delay lines (TIME 1 / 2, MOD 1 / 2, SELF / LFO, TRIANGLE / SQUARE, FB, MIX), the distortion's MIX
  // and VOL. A pair's source is LFO when its group's bus took the LFO or the delay's output, else FM; TOTAL FB is on when
  // group 1-4 took the delay's output. The delay's time is TIME 1 and its LFO depth both MODs; its feedback is FB; VOL
  // takes the old output level; AND / OR from the old crossfade (0 AND, 1 OR).
  {
    engine: '8 Lire', from: '24f65535', to: LIRE_1_11, why: 'issue #658: the Lyra-8 manual\'s switches, two delay lines, distortion mix',
    rows: {
      ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => [
        [`osc#${34 + 3 * i}.coarse`, { from: `osc#${12 + 3 * i}.coarse` }], [`osc#${34 + 3 * i}.fine`, { from: `osc#${12 + 3 * i}.fine` }],
        [`adsr#${35 + 3 * i}.a`, { from: `adsr#${13 + 3 * i}.a` }], [`adsr#${35 + 3 * i}.r`, { from: `adsr#${13 + 3 * i}.r` }],
      ]).flat()),
      'macro#62.value': { from: 'macro#42.value' },
      'macro#63.value': { from: 'macro#43.value' },
      ...Object.fromEntries([0, 1, 2, 3].flatMap((p) => [[`scale#${30 + p}.gain`, { from: `scale#${8 + p}.gain` }], [`shape#${58 + p}.drive`, { from: `shape#${36 + p}.drive` }]])),
      ...Object.fromEntries([0, 1, 2, 3].map((p) => {
        const bus = p < 2 ? 'mixer#40' : 'mixer#41';
        return [`select#${26 + p}.pos`, { table: [`${bus}.l2`, `${bus}.l3`], lo: [0, 0], n: [2, 2], v: [1, 3, 3, 3] }];
      })),
      'select#10.pos': { table: ['mixer#40.l3'], lo: [0], n: [2], v: [1, 2] },
      'lfo#2.rate': { from: 'lfo#2.rate' },
      'lfo#3.rate': { from: 'lfo#3.rate' },
      'select#7.pos': { table: ['xfade#5.mix'], lo: [0], n: [2], v: [1, 2] },
      'delay#12.time': { from: 'delay#7.time' },
      'scale#13.gain+scale#19.gain': { from: 'delay#7.fb' },
      'xfade#68.mix': { from: 'delay#7.mix' },
      'scale#17.gain': { from: 'scale#6.gain' },
      'scale#23.gain': { from: 'scale#6.gain' },
      'shape#69.drive': { from: 'shape#47.drive' },
      'mixer#71.l1': { from: 'shape#47.level' },
      'scope#72.view': { from: 'scope#48.view' },
    },
  },
  // ---- 1.11, D-348: Canvas is Canvas XL's design (the owner, 2026-11-07: "Canvas XL replaces Canvas in its factory slot →
  // Yes"). The mod osc's frequency was the Oscillator's coarse (semitones above the keys; - high played as + hi, low five
  // octaves down) and is now a 0..1 dial over each range: + hi 5 x dial - 2.25 octaves, - high 2.75 - 5 x dial, low
  // 8 x dial - 10.25. The value lands where it plays the same pitch (held inside 0..1). Both fine tunes were the
  // Oscillators' fine (cents) and are now half an octave on a 0..1 knob, 0.5 in tune. The patch field's inputs start as the
  // fixed patch was wired, so every other row keeps its value.
  {
    engine: 'Canvas', from: '5ae3f8ec', to: '24a7a8f1', why: 'D-348: Canvas XL\'s frequency dial and half-octave fine tunes',
    rows: {
      'macro#55.value': { line: 'osc#19.coarse', key: 'select#18.pos', lo: 1, mul: [-1 / 60, 1 / 60, 1 / 96], add: [0.55, 0.45, 0.65625], min: 0, max: 1 },
      'macro#59.value': { line: 'osc#19.fine', mul: [1 / 600], add: [0.5], min: 0, max: 1 },
      'macro#61.value': { line: 'osc#26.fine', mul: [1 / 600], add: [0.5], min: 0, max: 1 },
    },
  },
  // ---- D-745 amended (2026-11-14): Expander S's envelopes are the SEM's ADS, the decay also the release, so the two
  // release rows went. Every other row keeps its value; the old releases have no row to go to.
  { engine: 'Expander S', from: '81f409f6', to: 'b3a433a3', why: 'D-745: the SEM\'s ADS envelopes: the release rows went', rows: {} },
  // ---- D-1052: Briefcase 3 is Briefcase 3 XL's design with its pins on Matrix tiles beside it. An oscillator's
  // frequency was its column's offset (octaves) and is now its dial, 1.875 octaves a unit from -1.5 (oscillator 3: -2.56):
  // the value lands where it plays the same pitch. Filter 1 and 2 were each output filter's morph (low pass to high pass)
  // and are now its knob (flat at 0.5, darker left, thinner right): the number carries over. Every other row keeps its
  // value; pan 1, pan 2, range x and range y start at Init. The pins were never in a preset.
  {
    engine: 'Briefcase 3', from: 'cf5034d5', to: 'b44a8aec', why: 'D-1052: the frequency dials and the output filter knobs',
    rows: {
      'const#33.value': { line: 'scale#8.offset', mul: [1 / 1.875], add: [1.5 / 1.875], min: -4, max: 4 },
      'const#35.value': { line: 'scale#9.offset', mul: [1 / 1.875], add: [1.5 / 1.875], min: -4, max: 4 },
      'const#37.value': { line: 'scale#10.offset', mul: [1 / 1.875], add: [2.56 / 1.875], min: -4, max: 4 },
      'macro#40.value': { from: 'filter#26.morph' }, 'macro#45.value': { from: 'filter#29.morph' },
    },
  },
  // ---- Shush 101's MOD SYNC (#956): a preset stored before the row came keeps its modulator on its RATE in Hz (FREE), so
  // it plays as it was stored; DIVISION starts at Init. BEND VCO (#976): its octaves were added to the 2 semitones the
  // key's pitch carried; now they are all the bend there is (0 .. 1 octave), so a stored value comes with 1/6 octave more.
  {
    engine: 'Shush 101', from: 'c5bee090', to: '2ad05152', why: '#956: MOD SYNC and DIVISION, stored presets stay FREE; #976: BEND VCO carries the whole bend',
    rows: {
      'lfo#11.sync': { line: 'lfo#11.rate', mul: [0], add: [0], min: 0, max: 1 },
      'mixer#29.l1': { line: 'scale#29.gain', mul: [1], add: [1 / 6], min: 0, max: 1 },
    },
  },
];
