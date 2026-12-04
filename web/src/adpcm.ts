// SPDX-License-Identifier: GPL-3.0-only
// Stored samples' audio and their pieces (docs/ledger/samples.md). The audio is 4-bit IMA ADPCM (D-1602): one value per
// nibble, two to a byte, the low nibble first. The encoder moves its state with the decoder's own steps, so the editor's
// decoder here and the firmware's (firmware/src/adpcm.h) give the same values from the same bytes; the vectors in
// firmware/test/adpcm_cases.h (scripts/adpcm-vectors.ts, written by export-defs) prove it on the host.
// packSample lays a sample out as the slot pieces the FM-1 stores (firmware/src/samplestore.c, D-1609).

/** the FM-1's audio rate (firmware/src/engine.h ENG_SR) */
export const ENG_SR = 44118;
/** a stored sample's rate: half the FM-1's (D-1602) */
export const SAMPLE_RATE = ENG_SR / 2;
/** stored samples on an FM-1, numbered 1 .. SAMPLE_MAX (D-1600) */
export const SAMPLE_MAX = 8;
/** a slot record's data at most (firmware/src/proto.c M1_PATCH_MAX) */
export const PIECE_MAX = 3840;
/** samplestore.c's smp_piece_t and smp_info_t */
export const PIECE_HDR = 16;
export const INFO_LEN = 48;
/** audio bytes in the first piece and in every other (D-1609) */
export const AUDIO0 = PIECE_MAX - PIECE_HDR - INFO_LEN;
export const AUDIO = PIECE_MAX - PIECE_HDR;
/** a record's name bytes (proto.c M1_NAME) */
export const NAME_LEN = 20;

const STEPS = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107,
  118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963,
  1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894,
  6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794,
  32767,
];
const INDEX = [-1, -1, -1, -1, 2, 4, 6, 8];

/** the decoder's state before a value: the last value and the step index (0 .. 88) */
export interface AdpcmState { pred: number; step: number }

/** the next value from 4-bit code c; st moves on (firmware/src/adpcm.h adpcm_next, step for step) */
export function adpcmNext(st: AdpcmState, c: number): number {
  const step = STEPS[st.step];
  let diff = step >> 3;
  if (c & 4) diff += step;
  if (c & 2) diff += step >> 1;
  if (c & 1) diff += step >> 2;
  const p = c & 8 ? st.pred - diff : st.pred + diff;
  st.pred = p < -32768 ? -32768 : p > 32767 ? 32767 : p;
  st.step = Math.min(88, Math.max(0, st.step + INDEX[c & 7]));
  return st.pred;
}

/** the code of value `frame` of `bytes`: the low nibble for an even frame, the high for an odd one */
export function adpcmCode(bytes: Uint8Array, frame: number): number {
  return frame & 1 ? bytes[frame >> 1] >> 4 : bytes[frame >> 1] & 15;
}

/** the code that brings st nearest to value v (the IMA encoder's choice) */
function codeFor(st: AdpcmState, v: number): number {
  const step = STEPS[st.step];
  let d = v - st.pred, c = 0;
  if (d < 0) { c = 8; d = -d; }
  let s = step;
  if (d >= s) { c |= 4; d -= s; }
  s >>= 1;
  if (d >= s) { c |= 2; d -= s; }
  s >>= 1;
  if (d >= s) c |= 1;
  return c;
}

/** `pcm` (whole numbers, -32768 .. 32767) encoded from the state `from` ({0, 0} by default): the bytes, and the state
 *  before each frame in `marks` (a mark at pcm.length: the state after the last) */
export function adpcmEncode(pcm: ArrayLike<number>, marks: number[] = [], from: AdpcmState = { pred: 0, step: 0 }):
  { bytes: Uint8Array; states: AdpcmState[] } {
  const bytes = new Uint8Array((pcm.length + 1) >> 1);
  const st = { ...from };
  const at = new Map<number, number[]>();
  marks.forEach((m, i) => {
    if (!Number.isInteger(m) || m < 0 || m > pcm.length) throw new RangeError(`mark ${m} is outside 0 .. ${pcm.length}`);
    at.set(m, [...(at.get(m) ?? []), i]);
  });
  const states: AdpcmState[] = new Array(marks.length);
  for (let i = 0; i <= pcm.length; i++) {
    for (const k of at.get(i) ?? []) states[k] = { ...st };
    if (i === pcm.length) break;
    const v = Math.max(-32768, Math.min(32767, Math.round(pcm[i])));
    const c = codeFor(st, v);
    adpcmNext(st, c);
    bytes[i >> 1] |= i & 1 ? c << 4 : c;
  }
  return { bytes, states };
}

/** `frames` values decoded from frame `first` of `bytes`, starting from the state before it */
export function adpcmDecode(bytes: Uint8Array, frames: number, first = 0, from: AdpcmState = { pred: 0, step: 0 }): Int16Array {
  const out = new Int16Array(frames);
  const st = { ...from };
  for (let i = 0; i < frames; i++) out[i] = adpcmNext(st, adpcmCode(bytes, first + i));
  return out;
}

/** a sample as the editor sends it: its audio at SAMPLE_RATE (half: at HALF_RATE) and its settings (D-1603). Points are
 *  frames. */
export interface SampleSpec {
  num: number;                 // 1 .. SAMPLE_MAX
  name: string;
  pcm: ArrayLike<number>;      // -32768 .. 32767
  root: number;                // the MIDI note it plays at its own speed
  start: number;
  loopStart: number;
  loopEnd: number;
  release: number;
  loop: boolean;
  releaseOn: boolean;
  half?: boolean;              // stored at HALF_RATE: twice the seconds a slot, about half the decoding (D-1623)
}

/** the slots a sample of `frames` values takes */
export function piecesFor(frames: number): number {
  const bytes = (frames + 1) >> 1;
  return bytes <= AUDIO0 ? 1 : 1 + Math.ceil((bytes - AUDIO0) / AUDIO);
}

/** what is wrong with the spec for the FM-1 (samplestore.c smp_info_of, smp_put), or null */
export function sampleProblem(s: SampleSpec, slots = 48): string | null {
  const n = s.pcm.length;
  const whole = (v: number) => Number.isInteger(v) && v >= 0;
  if (!Number.isInteger(s.num) || s.num < 1 || s.num > SAMPLE_MAX) return `the sample number must be 1 to ${SAMPLE_MAX}`;
  if (n < 1) return 'the sample is empty';
  if (piecesFor(n) > slots) return `the sample needs ${piecesFor(n)} slots; the FM-1 has ${slots}`;
  if (![s.start, s.loopStart, s.loopEnd, s.release].every(whole)) return 'the points must be whole frames';
  if (s.start >= n) return 'the start is past the end';
  if (s.loopStart < s.start) return 'the loop starts before the start';
  if (s.loopEnd <= s.loopStart) return 'the loop ends before it starts';
  if (s.loopEnd > n) return 'the loop ends past the end';
  if (s.release > n) return 'the release point is past the end';
  if (!Number.isInteger(s.root) || s.root < 0 || s.root > 127) return 'the root note must be 0 to 127';
  return null;
}

/** smp_info_t flags (samplestore.c SMP_LOOP, SMP_RELEASE, SMP_HALF); any other bit: a sample this firmware refuses */
const LOOP = 1, RELEASE = 2, HALF = 4, FLAGS = 7;
/** a half-rate sample's rate (D-1623): a quarter of the FM-1's */
export const HALF_RATE = SAMPLE_RATE / 2;

/** the name's bytes as the FM-1 stores them: NAME_LEN bytes, zero padded, printable ASCII */
export function nameBytes(name: string): Uint8Array {
  const b = new Uint8Array(NAME_LEN);
  [...name].slice(0, NAME_LEN).forEach((ch, i) => {
    const c = ch.charCodeAt(0);
    b[i] = c >= 32 && c < 127 ? c : 63;
  });
  return b;
}

/** the sample as the FM-1's slot pieces (D-1609): each piece's record data, in index order. The write ID stays 0: the
 *  FM-1 sets it (samplestore.c smp_put). Throws on a spec sampleProblem refuses. */
export function packSample(s: SampleSpec, slots = 48): Uint8Array[] {
  const bad = sampleProblem(s, slots);
  if (bad) throw new RangeError(bad);
  const frames = s.pcm.length, count = piecesFor(frames);
  const first: number[] = [];                                   // each piece's first frame (always even)
  for (let k = 0; k < count; k++) first.push(k === 0 ? 0 : 2 * (AUDIO0 + (k - 1) * AUDIO));
  const { bytes, states } = adpcmEncode(s.pcm, [...first, s.start, s.loopStart, s.release]);
  const total = bytes.length;
  const pieces: Uint8Array[] = [];
  for (let k = 0; k < count; k++) {
    const at = first[k] >> 1, cap = k === 0 ? AUDIO0 : AUDIO, nb = Math.min(cap, total - at);
    const head = PIECE_HDR + (k === 0 ? INFO_LEN : 0);
    const p = new Uint8Array(head + nb);
    const v = new DataView(p.buffer);
    p[0] = s.num; p[1] = k; p[2] = count;
    v.setInt16(4, states[k].pred, true); p[6] = states[k].step;
    v.setUint16(8, nb, true);
    if (k === 0) {
      const o = PIECE_HDR;
      v.setUint32(o, frames, true);
      v.setUint32(o + 4, s.start, true);
      v.setUint32(o + 8, s.loopStart, true);
      v.setUint32(o + 12, s.loopEnd, true);
      v.setUint32(o + 16, s.release, true);
      p[o + 20] = s.root;
      p[o + 21] = (s.loop ? LOOP : 0) | (s.releaseOn ? RELEASE : 0) | (s.half ? HALF : 0);
      [states[count], states[count + 1], states[count + 2]].forEach((st, i) => {
        v.setInt16(o + 24 + 4 * i, st.pred, true);
        p[o + 26 + 4 * i] = st.step;
      });
    }
    p.set(bytes.subarray(at, at + nb), head);
    pieces.push(p);
  }
  return pieces;
}

/** a stored sample as the engines play it (engine.c eng_sample_t): its settings, the decoder states at its points, and
 *  each piece's audio bytes (past the piece's headers) */
export interface StoredSample {
  frames: number;
  start: number;
  loopStart: number;
  loopEnd: number;
  release: number;
  root: number;
  loop: boolean;
  releaseOn: boolean;
  half: boolean;
  atStart: AdpcmState;
  atLoop: AdpcmState;
  atRelease: AdpcmState;
  audio: Uint8Array[];
}

/** the first frame of piece k (D-1609: the first piece holds AUDIO0 bytes, every other AUDIO) */
export const pieceFirst = (k: number): number => (k === 0 ? 0 : 2 * (AUDIO0 + (k - 1) * AUDIO));
/** the piece that holds frame f */
export const pieceOf = (f: number): number => (f < 2 * AUDIO0 ? 0 : 1 + Math.floor((f - 2 * AUDIO0) / (2 * AUDIO)));

/** the sample in `pieces` (each piece's record data, in index order), checked as engine.c eng_sample_set checks it; null
 *  when they do not make one whole sample */
export function readSample(pieces: Uint8Array[]): StoredSample | null {
  const n = pieces.length;
  if (n < 1 || n > 64) return null;
  const audio: Uint8Array[] = [];
  let bytes = 0;
  for (let k = 0; k < n; k++) {
    const p = pieces[k], head = PIECE_HDR + (k === 0 ? INFO_LEN : 0);
    if (p.length < head) return null;
    const v = new DataView(p.buffer, p.byteOffset, p.byteLength), nb = v.getUint16(8, true);
    if (p[1] !== k || p[2] !== n || p.length !== head + nb || (k < n - 1 && nb !== (k === 0 ? AUDIO0 : AUDIO))) return null;
    audio.push(p.subarray(head));
    bytes += nb;
  }
  const v = new DataView(pieces[0].buffer, pieces[0].byteOffset, pieces[0].byteLength), o = PIECE_HDR;
  const st = (at: number): AdpcmState => ({ pred: v.getInt16(o + at, true), step: pieces[0][o + at + 2] });
  const s: StoredSample = {
    frames: v.getUint32(o, true), start: v.getUint32(o + 4, true), loopStart: v.getUint32(o + 8, true),
    loopEnd: v.getUint32(o + 12, true), release: v.getUint32(o + 16, true), root: pieces[0][o + 20],
    loop: !!(pieces[0][o + 21] & LOOP), releaseOn: !!(pieces[0][o + 21] & RELEASE), half: !!(pieces[0][o + 21] & HALF),
    atStart: st(24), atLoop: st(28), atRelease: st(32), audio,
  };
  if (s.frames < 1 || s.frames > 2 * bytes || s.frames + 1 < 2 * bytes || s.start >= s.frames || s.loopStart < s.start
    || s.loopEnd <= s.loopStart || s.loopEnd > s.frames || s.release > s.frames || s.root > 127 || (pieces[0][o + 21] & ~FLAGS)
    || [s.atStart, s.atLoop, s.atRelease].some((x) => x.step > 88)) return null;
  return s;
}

/** the stored samples the editor's engines play, by number (1 .. SAMPLE_MAX; the FM-1 plays its own). The Samples page
 *  keeps them in step with the connected FM-1; golden.ts sets them for its kits. */
export const STORED_SAMPLES: (StoredSample | null)[] = new Array(SAMPLE_MAX + 1).fill(null);

/** sample `num` from its pieces (null: none); false when the pieces make no whole sample (then there is none) */
export function setStoredSample(num: number, pieces: Uint8Array[] | null): boolean {
  if (!Number.isInteger(num) || num < 1 || num > SAMPLE_MAX) return false;
  STORED_SAMPLES[num] = pieces ? readSample(pieces) : null;
  return !pieces || STORED_SAMPLES[num] !== null;
}
