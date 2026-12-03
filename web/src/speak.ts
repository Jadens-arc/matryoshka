// SPDX-License-Identifier: GPL-3.0-only
// Speak (#1553, D-1275): a phoneme string, stored as the module's data, played as the control tracks of a Klatt-style
// formant synthesizer (Dennis Klatt's cascade / parallel design, MITalk, DECtalk; the klatt voice assembly is the synth).
//
// The data: SPEAK_BYTES bytes, one per phoneme: bits 0..5 its number (1 + its index in PHONEMES), bit 6 (SPEAK_STRESS) a
// stressed vowel, bit 7 (SPEAK_WORD) the first phoneme of a word; SPEAK_SEP ends a phrase and starts the next (the
// `phrase` row picks one); 0 ends the data. The text form (ModuleInst.phrase) is ARPAbet as the CMU Pronouncing
// Dictionary writes it, a word in curly braces: `{HH AH0 L OW1} {W ER1 L D}`, a vowel's digit its stress (0 unstressed,
// 1 or 2 stressed; none: stressed), `,` a short pause, `.` a sentence end (a long pause, the pitch falls into it), `|`
// the next phrase. Only a word's start is kept: a word runs to the next word, a pause or the phrase's end, where the text
// form puts its closing brace. Braces are optional.
//
// Playing (speakBlock, engine.c m_speak does the same in single-precision float): in mode `phrase` a gate's rise starts
// the phrase; in mode `word` it says the next word (a word runs to the next word's start, a pause or the phrase's end;
// after the last word the first comes again, and another phrase picked starts at its first). Each phoneme becomes one to
// three segments (a stop: its closure, its burst, its aspiration), each a target for every track and a length. A track
// moves from where it was to its target in a transition time (formants TF, pitch TP, levels TA), then holds it, or
// glides on to a second target over the rest of the segment (a diphthong's formants, the pitch of a sentence's last
// vowel). Its value is worked out at each block's end and the outputs ramp to it across the block. At the end (of the
// phrase, or of the word) the levels fall to 0 in REL ms, unless the gate is still up and the last phoneme is voiced (a
// vowel, a nasal, a liquid): that one holds until the gate falls.
//
// Outputs: f1 f2 f3 ff, frequencies as octaves from 1 kHz (into a Multimode filter at cutoff 1000 Hz, cvamt 1); pitch,
// octaves added to the played pitch (accents of +inton semitones on stressed vowels, a fall on a sentence's last vowel,
// a decline of DECL octaves a second since the last pause); av ah af ab an, the levels 0..1 of voicing, aspiration,
// frication through the band pass, frication with no filter and the nasal path; busy, high while it speaks; word, high
// from each word's first sample to the end of that block (a trigger: also at the start of a phrase).

export const SPEAK_BYTES = 64;
export const SPEAK_SEP = 63;
export const SPEAK_STRESS = 64;
export const SPEAK_WORD = 128;
/** how many phrases the `phrase` row can pick */
export const SPEAK_PHRASES = 8;
/** bytes of a Speak copy's line on the FM-1: its phrase and its state (engine.c speak_t) */
export const SPEAK_LINE = 260;

/** phoneme kinds (engine.c SPK_K_*) */
export const K = { vowel: 0, diphthong: 1, glide: 2, nasal: 3, fricative: 4, stop: 5, affricate: 6, aspirate: 7, pause: 8 } as const;

export interface Phoneme {
  name: string;
  kind: number;
  /** F1 F2 F3, Hz (a consonant's: where the formants go during it) */
  f: [number, number, number];
  /** a diphthong's second target, Hz */
  g?: [number, number, number];
  /** the frequency of the frication band pass, Hz (0: none) */
  ff: number;
  av: number;
  ah: number;
  af: number;
  ab: number;
  an: number;
  /** inherent duration, ms (a stop's: closure and burst) */
  ms: number;
}

const ph = (name: string, kind: number, f: [number, number, number], ms: number, o: Partial<Phoneme> = {}): Phoneme => ({ name, kind, f, ff: 0, av: 0, ah: 0, af: 0, ab: 0, an: 0, ms, ...o });
const { vowel: V, diphthong: D, glide: L, nasal: N, fricative: F, stop: S, affricate: A, aspirate: H, pause: P } = K;
/**
 * The phonemes, after Klatt's targets (J. Acoust. Soc. Am. 67, 1980, table III) and inherent durations (1979), adult
 * male. A phoneme's number in the data is its index + 1. Append only: stored phrases keep their numbers.
 */
export const PHONEMES: Phoneme[] = [
  ph('AA', V, [700, 1220, 2600], 240, { av: 1 }),
  ph('AE', V, [620, 1660, 2430], 230, { av: 1 }),
  ph('AH', V, [620, 1220, 2550], 140, { av: 1 }),
  ph('AO', V, [600, 990, 2570], 240, { av: 1 }),
  ph('AW', D, [640, 1230, 2550], 260, { g: [420, 940, 2350], av: 1 }),
  ph('AY', D, [660, 1200, 2550], 250, { g: [400, 1880, 2500], av: 1 }),
  ph('EH', V, [530, 1680, 2500], 150, { av: 1 }),
  ph('ER', V, [470, 1270, 1540], 180, { av: 1 }),
  ph('EY', D, [480, 1720, 2520], 190, { g: [330, 2200, 2900], av: 1 }),
  ph('IH', V, [400, 1800, 2670], 135, { av: 1 }),
  ph('IY', V, [310, 2200, 2960], 155, { av: 1 }),
  ph('OW', D, [540, 1100, 2300], 220, { g: [450, 900, 2300], av: 1 }),
  ph('OY', D, [550, 960, 2400], 280, { g: [360, 1820, 2450], av: 1 }),
  ph('UH', V, [450, 1100, 2350], 160, { av: 1 }),
  ph('UW', V, [350, 1250, 2200], 210, { av: 1 }),
  ph('B', S, [200, 1100, 2150], 85, { av: 0.2, ab: 0.5 }),
  ph('CH', A, [350, 1800, 2820], 70, { ff: 2600, af: 0.8 }),
  ph('D', S, [200, 1600, 2600], 75, { av: 0.2, ff: 4000, af: 0.5 }),
  ph('DH', F, [270, 1290, 2540], 50, { av: 0.5, ab: 0.3 }),
  ph('F', F, [340, 1100, 2080], 100, { ab: 0.6 }),
  ph('G', S, [200, 1990, 2850], 80, { av: 0.2, ff: 2200, af: 0.5 }),
  ph('HH', H, [500, 1500, 2500], 80, { ah: 0.6 }),
  ph('JH', A, [260, 1800, 2820], 70, { av: 0.4, ff: 2600, af: 0.6 }),
  ph('K', S, [300, 1990, 2850], 80, { ff: 2200, af: 0.7 }),
  ph('L', L, [310, 1050, 2880], 70, { av: 0.8 }),
  ph('M', N, [480, 1270, 2130], 70, { av: 0.8, an: 1 }),
  ph('N', N, [480, 1340, 2470], 60, { av: 0.8, an: 1 }),
  ph('NG', N, [480, 2000, 2900], 95, { av: 0.8, an: 1 }),
  ph('P', S, [400, 1100, 2150], 85, { ab: 0.7 }),
  ph('R', L, [310, 1060, 1380], 80, { av: 0.8 }),
  ph('S', F, [320, 1390, 2530], 105, { ff: 5500, af: 0.8 }),
  ph('SH', F, [300, 1840, 2750], 105, { ff: 2600, af: 0.9 }),
  ph('T', S, [400, 1600, 2600], 75, { ff: 4500, af: 0.7 }),
  ph('TH', F, [320, 1290, 2540], 90, { ab: 0.4 }),
  ph('V', F, [220, 1100, 2080], 60, { av: 0.6, ab: 0.3 }),
  ph('W', L, [290, 610, 2150], 80, { av: 0.8 }),
  ph('Y', L, [260, 2070, 3020], 80, { av: 0.8 }),
  ph('Z', F, [240, 1390, 2530], 75, { av: 0.5, ff: 5500, af: 0.5 }),
  ph('ZH', F, [300, 1840, 2750], 70, { av: 0.5, ff: 2600, af: 0.5 }),
  ph(',', P, [500, 1500, 2500], 150),
  ph('.', P, [500, 1500, 2500], 300),
];
/** the number of the sentence end `.` (its pause ends a sentence: the pitch falls into it, a vowel before it is the last) */
export const SPEAK_STOP = PHONEMES.findIndex((p) => p.name === '.') + 1;

/** the timing, ms: transitions of the formants and the band pass, of the pitch, of the levels; a stop's burst and
 * aspiration, its shortest closure; an affricate's closure; the fall of the levels at the end */
export const SPEAK_MS = { tf: 45, tp: 70, ta: 12, burst: 10, asp: 40, closure: 30, aclosure: 40, rel: 60 };
/** an unstressed vowel's length factor and the share of the way its formants move toward the neutral vowel (SCHWA) */
export const SPEAK_UNSTRESSED = 0.6;
export const SPEAK_REDUCE = 0.3;
export const SPEAK_SCHWA: [number, number, number] = [500, 1500, 2500];
/** a sentence's last vowel is this much longer; the pitch falls to -SPEAK_FALL x inton over it */
export const SPEAK_FINAL = 1.4;
export const SPEAK_FALL = 0.8;
/** the pitch declines this many octaves a second since the last pause */
export const SPEAK_DECL = 0.1;
/** an aspirated stop's aspiration level */
export const SPEAK_ASP = 0.5;

/** the tracks, in the order of the outputs (engine.c SPK_T_*) */
export const SPEAK_TRACKS = ['f1', 'f2', 'f3', 'ff', 'pitch', 'av', 'ah', 'af', 'ab', 'an'] as const;
const T_FF = 3, T_PITCH = 4, T_AV = 5, NT = 10;
const oct = (hz: number): number => Math.log2(hz / 1000);
const reduce = (f: number[]): number[] => f.map((x, j) => x + (SPEAK_SCHWA[j] - x) * SPEAK_REDUCE);
/** the steps of an octave in the formant tables (engine.c keeps them as int16, octave x SPEAK_OCT_Q; 1/8192 octave is
 * 0.008 % in Hz) */
export const SPEAK_OCT_Q = 8192;
const octq = (hz: number): number => Math.round(oct(hz) * SPEAK_OCT_Q) / SPEAK_OCT_Q;
/** the vowels and diphthongs come first, phonemes 0 .. SPEAK_NV - 1 (the only ones with a second target or a reduced form) */
export const SPEAK_NV = PHONEMES.findIndex((p) => p.kind > K.diphthong);
/** each phoneme's formant targets as the outputs carry them, octaves from 1 kHz in steps of 1/SPEAK_OCT_Q (export-defs
 * writes them for engine.c): its own (OCT); for a vowel, a diphthong's second (GOCT, else its own), and both moved toward
 * the neutral vowel (OCTU, GOCTU), for an unstressed one; its band pass's frequency (FFOCT; 0 when it has none: FF is 0 Hz) */
export const SPEAK_OCT = PHONEMES.map((p) => p.f.map(octq));
const VOWELS = PHONEMES.slice(0, SPEAK_NV);
export const SPEAK_GOCT = VOWELS.map((p) => (p.g ?? p.f).map(octq));
export const SPEAK_OCTU = VOWELS.map((p) => reduce(p.f).map(octq));
export const SPEAK_GOCTU = VOWELS.map((p) => reduce(p.g ?? p.f).map(octq));
export const SPEAK_FFOCT = PHONEMES.map((p) => (p.ff ? oct(p.ff) : 0));
/** where a track rests before anything plays: the neutral vowel, the band pass at 4 kHz, nothing sounding */
export const SPEAK_REST = [...SPEAK_SCHWA.map(oct), 2, 0, 0, 0, 0, 0, 0];

// ---- the text form

const BY_NAME = new Map(PHONEMES.map((p, i) => [p.name, i + 1]));
const isVowelKind = (kind: number): boolean => kind === V || kind === D;

/** the text form as data: the bytes, or the first token it cannot read / the point where it no longer fits */
export function speakBytes(text: string | undefined): { bytes: Uint8Array; error?: string } {
  const bytes = new Uint8Array(SPEAK_BYTES);
  const tokens = (text ?? SPEAK_DEFAULT).toUpperCase().match(/[A-Z]+[0-2]?|[,.|{}]|\S/g) ?? [];
  let n = 0, word = false;
  for (const tok of tokens) {
    let b: number;
    if (tok === '{') { word = true; continue; }
    if (tok === '}') continue;
    if (tok === '|') b = SPEAK_SEP;
    else {
      const digit = /[0-2]$/.test(tok) ? Number(tok.slice(-1)) : -1;
      const id = BY_NAME.get(digit >= 0 ? tok.slice(0, -1) : tok);
      if (!id || (digit >= 0 && !isVowelKind(PHONEMES[id - 1].kind))) return { bytes, error: `unknown phoneme "${tok}"` };
      b = id | (isVowelKind(PHONEMES[id - 1].kind) && digit !== 0 ? SPEAK_STRESS : 0);
      if (word && PHONEMES[id - 1].kind !== P) {
        b |= SPEAK_WORD;
        word = false;
      }
    }
    if (n >= SPEAK_BYTES) return { bytes, error: `longer than ${SPEAK_BYTES} phonemes` };
    bytes[n++] = b;
  }
  return { bytes };
}

/** data as its text form (a vowel with its stress digit, 0 or 1; a word in braces) */
export function speakText(bytes: Iterable<number>): string {
  const out: string[] = [];
  let open = false;
  const close = (): void => {
    if (open) out[out.length - 1] += '}';
    open = false;
  };
  for (const b of bytes) {
    if (!b) break;
    if (b === SPEAK_SEP) { close(); out.push('|'); continue; }
    const p = PHONEMES[(b & 63) - 1];
    if (!p) continue;
    if (p.kind === P || b & SPEAK_WORD) close();
    const name = isVowelKind(p.kind) ? `${p.name}${b & SPEAK_STRESS ? 1 : 0}` : p.name;
    out.push(b & SPEAK_WORD ? `{${name}` : name);
    if (b & SPEAK_WORD) open = true;
  }
  close();
  return out.join(' ');
}

/** the phrase a new Speak module says: "hello" */
export const SPEAK_DEFAULT = 'HH AH0 L OW1';

// ---- playing

interface Seg {
  len: number;
  tf: number;
  tp: number;
  ta: number;
  a: number[];
  b: number[];
  /** bit k: track k holds where it was */
  hold: number;
}
export interface SpeakState {
  data: Uint8Array;
  /** the data byte of the phoneme playing, its segment (0..2), samples into that segment */
  pos: number;
  sub: number;
  t: number;
  /** samples since the phrase started or the last pause (the pitch's decline) */
  td: number;
  /** 0 idle, 1 playing, 2 holding the last phoneme, 3 releasing */
  mode: number;
  gate: boolean;
  /** mode `word`: the data byte the next word starts at, and the phrase it belongs to (0: none yet, or mode `phrase`) */
  cur: number;
  phr: number;
  seg: Seg;
  /** each track's value where the segment started, and the outputs' values at the last block's end */
  from: number[];
  prev: number[];
}

export function speakInit(): SpeakState {
  const data = speakBytes(SPEAK_DEFAULT).bytes;
  return { data, pos: 0, sub: 0, t: 0, td: 0, mode: 0, gate: false, cur: 0, phr: 0, seg: { len: 1, tf: 1, tp: 1, ta: 1, a: [...SPEAK_REST], b: [...SPEAK_REST], hold: 0 }, from: [...SPEAK_REST], prev: [...SPEAK_REST] };
}

/** the phoneme (its index in PHONEMES) of data byte j, -1 past the phrase's end */
const at = (d: Uint8Array, j: number): number => (j < SPEAK_BYTES && d[j] && d[j] !== SPEAK_SEP && (d[j] & 63) <= PHONEMES.length ? (d[j] & 63) - 1 : -1);

/** the data byte where phrase k (1-based) starts; phrase 1 when there are fewer */
function phraseStart(d: Uint8Array, k: number): number {
  for (let j = 0, seen = 1; j < SPEAK_BYTES && d[j]; j++) {
    if (seen === k) return j;
    if (d[j] === SPEAK_SEP) {
      seen++;
      if (seen === k) return j + 1;
    }
  }
  return 0;
}

/**
 * The segment of phoneme st.pos's part st.sub into st.seg; false when it has no such part. `k`: samples a millisecond
 * (the rate taken in), `inton`: the accent, octaves.
 */
function plan(st: SpeakState, k: number, inton: number): boolean {
  const d = st.data, i = at(d, st.pos), n = at(d, st.pos + 1), p = PHONEMES[i], next = n >= 0 ? PHONEMES[n] : null, s = st.seg, sub = st.sub;
  const ms = (x: number): number => Math.max(1, Math.round(x * k));
  s.tf = ms(SPEAK_MS.tf);
  s.tp = ms(SPEAK_MS.tp);
  s.ta = ms(SPEAK_MS.ta);
  s.hold = 1 << T_FF | 1 << T_PITCH;   // (the band pass and the pitch hold unless this segment sets them)
  const set = (j: number, v: number, w = v): void => {
    s.a[j] = v;
    s.b[j] = w;
    s.hold &= ~(1 << j);
  };
  const formants = (f: number[], g = f): void => { for (let j = 0; j < 3; j++) set(j, f[j], g[j]); };
  const levels = (av: number, ah: number, af: number, ab: number, an: number): void => { [av, ah, af, ab, an].forEach((v, j) => set(T_AV + j, v)); };
  const stressed = (d[st.pos] & SPEAK_STRESS) !== 0;
  switch (p.kind) {
    case V: case D: {
      if (sub) return false;
      let last = true;   // (no vowel after it before a sentence end or the phrase's end)
      for (let j = st.pos + 1; last; j++) {
        const q = at(d, j);
        if (q < 0 || q === SPEAK_STOP - 1) break;
        if (isVowelKind(PHONEMES[q].kind)) last = false;
      }
      if (stressed) formants(SPEAK_OCT[i], SPEAK_GOCT[i]);
      else formants(SPEAK_OCTU[i], SPEAK_GOCTU[i]);
      levels(p.av, 0, 0, 0, 0);
      const accent = stressed ? inton : 0;
      set(T_PITCH, accent, last ? -SPEAK_FALL * inton : accent);
      s.len = ms(p.ms * (stressed ? 1 : SPEAK_UNSTRESSED) * (last ? SPEAK_FINAL : 1));
      return true;
    }
    case L: case N: case F:
      if (sub) return false;
      formants(SPEAK_OCT[i]);
      if (p.ff) set(T_FF, SPEAK_FFOCT[i]);
      levels(p.av, 0, p.af, p.ab, p.an);
      s.len = ms(p.ms);
      return true;
    case H:
      if (sub) return false;
      if (next && next.kind !== P) formants(SPEAK_OCT[n]);
      else s.hold |= 7;
      levels(0, p.ah, 0, 0, 0);
      s.len = ms(p.ms);
      return true;
    case P:
      if (sub) return false;
      s.hold |= 7;
      set(T_PITCH, 0);
      levels(0, 0, 0, 0, 0);
      s.len = ms(p.ms);
      st.td = 0;
      return true;
    case S:
      if (sub === 0) {   // closure: the formants to the place's locus, only the voice bar of b d g
        formants(SPEAK_OCT[i]);
        levels(p.av, 0, 0, 0, 0);
        s.len = ms(Math.max(SPEAK_MS.closure, p.ms - SPEAK_MS.burst));
      } else if (sub === 1) {   // burst
        s.hold |= 7;
        if (p.ff) set(T_FF, SPEAK_FFOCT[i]);
        levels(p.av, 0, p.af, p.ab, 0);
        s.ta = ms(2);
        s.len = ms(SPEAK_MS.burst);
      } else if (sub === 2 && !p.av && next && next.kind <= N) {   // a voiceless stop before a voiced sound: aspiration
        formants(SPEAK_OCT[n]);
        levels(0, SPEAK_ASP, 0, 0, 0);
        s.len = ms(SPEAK_MS.asp);
      } else return false;
      return true;
    case A:
      if (sub === 0) {
        formants(SPEAK_OCT[i]);
        levels(p.av, 0, 0, 0, 0);
        s.len = ms(SPEAK_MS.aclosure);
      } else if (sub === 1) {
        formants(SPEAK_OCT[i]);
        set(T_FF, SPEAK_FFOCT[i]);
        levels(p.av, 0, p.af, 0, 0);
        s.len = ms(p.ms);
      } else return false;
      return true;
  }
  return false;
}

/** track j's value t samples into the segment */
function value(st: SpeakState, j: number, t: number): number {
  const s = st.seg, from = st.from[j];
  if (s.hold >> j & 1) return from;
  const T = j >= T_AV ? s.ta : j === T_PITCH ? s.tp : s.tf, a = s.a[j], b = s.b[j];
  if (t < T) return from + (a - from) * (t / T);
  if (b !== a && s.len > T) return a + (b - a) * ((t - T) / (s.len - T));
  return a;
}

function release(st: SpeakState, sr: number): void {
  const s = st.seg;
  st.mode = 3;
  s.hold = (1 << T_AV) - 1;
  for (let j = T_AV; j < NT; j++) s.a[j] = s.b[j] = 0;
  s.len = s.ta = Math.max(1, Math.round(SPEAK_MS.rel * sr / 1000));
  st.t = 0;
}

/** the end of what a gate said (the phrase, or in mode `word` the word): the last phoneme holds or the levels fall */
function end(st: SpeakState, sr: number): void {
  const last = at(st.data, st.pos - 1);
  if (st.gate && last >= 0 && PHONEMES[last].kind <= N) st.mode = 2;
  else release(st, sr);
}

/** the first data byte from j on that is not a pause */
function skipPauses(d: Uint8Array, j: number): number {
  while (at(d, j) >= 0 && PHONEMES[at(d, j)].kind === P) j++;
  return j;
}

/** the segment just ended: the next one, the next phoneme, or the end (of the phrase, or in mode `word` of the word);
 *  true when a word starts with it */
function advance(st: SpeakState, k: number, inton: number, sr: number, words: boolean): boolean {
  for (let j = 0; j < NT; j++) st.from[j] = value(st, j, st.seg.len);
  st.t = 0;
  if (st.mode === 3) { st.mode = 0; return false; }
  st.sub++;
  let word = false;
  while (!plan(st, k, inton)) {
    st.pos++;
    st.sub = 0;
    const i = at(st.data, st.pos);
    if (words && (i < 0 || PHONEMES[i].kind === P || st.data[st.pos] & SPEAK_WORD)) {
      st.cur = skipPauses(st.data, st.pos);
      if (at(st.data, st.cur) < 0) st.cur = skipPauses(st.data, phraseStart(st.data, st.phr));
      end(st, sr);
      return false;
    }
    if (i < 0) { end(st, sr); return false; }
    word = (st.data[st.pos] & SPEAK_WORD) !== 0;
  }
  return word;
}

/** one block: `gate` the gate input, the rows (`phrase` 1..8, `rate`, `intonSt` the accent in semitones, `mode` 0
 * phrase / 1 word), `out` the outputs by name (SPEAK_TRACKS, busy and word; an absent one is not written) */
export function speakBlock(st: SpeakState, gate: Float32Array, n: number, sr: number, phrase: number, rate: number, intonSt: number, mode: number, out: Record<string, Float32Array | undefined>): void {
  const k = sr / (1000 * Math.max(0.25, rate)), inton = intonSt / 12, words = mode >= 0.5, ph = Math.round(phrase);
  let rise = false, wordAt = -1;
  for (let i = 0; i < n; i++) {
    const g = gate[i] >= 0.5;
    if (g && !st.gate) rise = true;
    st.gate = g;
  }
  if (rise) {
    for (let j = 0; j < NT; j++) st.from[j] = st.mode === 1 || st.mode === 3 ? value(st, j, st.t) : st.from[j];
    if (!words) {
      st.pos = phraseStart(st.data, ph);
      st.phr = 0;
    } else {
      if (st.phr !== ph || at(st.data, st.cur) < 0) st.cur = skipPauses(st.data, phraseStart(st.data, ph));
      st.phr = ph;
      st.pos = st.cur;
    }
    st.sub = 0;
    st.t = 0;
    st.td = 0;
    st.mode = 1;
    if (at(st.data, st.pos) < 0 || !plan(st, k, inton)) release(st, sr);
    else wordAt = 0;
  }
  if (st.mode === 2 && !st.gate) release(st, sr);
  let left = n;
  while (left > 0 && (st.mode === 1 || st.mode === 3)) {
    const rem = st.seg.len - st.t;
    if (rem > left) {
      st.t += left;
      st.td += left;
      left = 0;
    } else {
      left -= rem;
      st.td += rem;
      st.t = st.seg.len;
      if (advance(st, k, inton, sr, words) && wordAt < 0) wordAt = n - left;
    }
  }
  const busy = st.mode === 1 ? 1 : 0;
  for (let j = 0; j < NT; j++) {
    let v = st.mode === 1 || st.mode === 3 ? value(st, j, st.t) : st.from[j];
    if (j === T_PITCH) v -= SPEAK_DECL * st.td / sr;
    const v0 = st.prev[j], o = out[SPEAK_TRACKS[j]];
    if (o) for (let i = 0; i < n; i++) o[i] = v0 + (v - v0) * ((i + 1) / n);
    st.prev[j] = v;
  }
  out.busy?.fill(busy, 0, n);
  if (out.word) {
    out.word.fill(0, 0, n);
    if (wordAt >= 0) out.word.fill(1, wordAt, n);
  }
}
