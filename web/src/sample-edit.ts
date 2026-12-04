// SPDX-License-Identifier: GPL-3.0-only
// Library > Samples' workings (docs/ledger/samples.md D-1607, D-1615), without the page: an audio file's channels mixed to
// mono and resampled to the stored rate (SAMPLE_RATE, half the FM-1's), whole numbers for the encoder, points snapped to
// a zero crossing, a trimmed sample laid out as a SampleSpec, free slots for its pieces on the FM-1, and the copies this
// browser keeps (the editor's engine plays them: adpcm.ts STORED_SAMPLES).
import { adpcmDecode, HALF_RATE, packSample, pieceFirst, piecesFor, readSample, SAMPLE_MAX, SAMPLE_RATE, type SampleSpec } from './adpcm';

/** the channels of a decoded audio file (an AudioBuffer has them) */
export interface Channels {
  numberOfChannels: number;
  sampleRate: number;
  length: number;
  getChannelData(c: number): Float32Array;
}

/** the channels' mean, one value a frame */
export function mixdown(b: Channels): Float32Array {
  const out = new Float32Array(b.length);
  for (let c = 0; c < b.numberOfChannels; c++) {
    const d = b.getChannelData(c);
    for (let i = 0; i < b.length; i++) out[i] += d[i] / b.numberOfChannels;
  }
  return out;
}

/** half the taps of the resampler's windowed sinc */
export const RESAMPLE_TAPS = 16;

/** x at rate `from` at rate `to`: a windowed sinc (Blackman, RESAMPLE_TAPS a side) whose cutoff sits at 0.45 of the lower
 *  rate, so going down to the stored rate leaves no aliasing above it worth hearing; the same rate returns a copy */
export function resample(x: Float32Array, from: number, to = SAMPLE_RATE): Float32Array {
  if (from === to) return x.slice();
  const n = Math.max(1, Math.round((x.length * to) / from)), out = new Float32Array(n), step = from / to;
  const cut = (0.45 * Math.min(from, to)) / from * 2;   // the cutoff, a fraction of x's Nyquist rate
  const W = RESAMPLE_TAPS * Math.max(1, step);           // the window's half width in x's frames
  for (let i = 0; i < n; i++) {
    const t = i * step, c = Math.floor(t);
    let s = 0, w = 0;
    for (let k = c - Math.ceil(W) + 1; k <= c + Math.ceil(W); k++) {
      if (k < 0 || k >= x.length) continue;
      const d = t - k;
      if (Math.abs(d) >= W) continue;
      const a = Math.PI * cut * d, sinc = d === 0 ? 1 : Math.sin(a) / a;
      const win = 0.42 + 0.5 * Math.cos((Math.PI * d) / W) + 0.08 * Math.cos((2 * Math.PI * d) / W);
      s += x[k] * sinc * win;
      w += sinc * win;
    }
    out[i] = w ? s / w : 0;
  }
  return out;
}

/** -1..1 as whole numbers for the encoder; `normalize`: its peak brought to -1 dB full scale first */
export function toPcm16(x: Float32Array, normalize = false): Int16Array {
  let peak = 0;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  const g = normalize && peak > 0 ? 0.891 / peak : 1;
  return Int16Array.from(x, (v) => Math.max(-32768, Math.min(32767, Math.round(v * g * 32767))));
}

/** the frame nearest `at` (within `radius`) where the sound crosses zero going up, the frame of the two nearest zero;
 *  `at` itself when there is none */
export function snapZero(pcm: ArrayLike<number>, at: number, radius = 400): number {
  let best = -1;
  for (let d = 0; d <= radius && best < 0; d++)
    for (const i of d ? [at - d, at + d] : [at]) {
      if (i < 1 || i >= pcm.length) continue;
      if (pcm[i - 1] < 0 && pcm[i] >= 0) {
        best = Math.abs(pcm[i - 1]) < Math.abs(pcm[i]) ? i - 1 : i;
        break;
      }
    }
  return best < 0 ? at : best;
}

/** what the page sets: the audio (at SAMPLE_RATE), the part of it kept (from, to: frames of `pcm`, to exclusive), and the
 *  points within the whole audio's frames; half: store it at HALF_RATE (off as made, D-1623) */
export interface SampleEdit {
  num: number;
  name: string;
  pcm: Int16Array;
  from: number;
  to: number;
  start: number;
  loopStart: number;
  loopEnd: number;
  release: number;
  root: number;
  loop: boolean;
  releaseOn: boolean;
  half?: boolean;
}

/** the kept part as a SampleSpec: the points made relative to its start and held inside it. A half-rate edit is resampled
 *  to HALF_RATE and its points halved (D-1623) */
export function specOf(e: SampleEdit): SampleSpec {
  const from = Math.max(0, Math.min(e.pcm.length - 1, Math.round(e.from))), to = Math.max(from + 1, Math.min(e.pcm.length, Math.round(e.to)));
  const k = e.half ? 2 : 1, kept = e.pcm.subarray(from, to);
  const pcm = k === 1 ? kept : Int16Array.from(resample(Float32Array.from(kept), SAMPLE_RATE, HALF_RATE), (v) => Math.max(-32768, Math.min(32767, Math.round(v))));
  const n = pcm.length, at = (v: number, hi: number): number => Math.max(0, Math.min(hi, Math.round((Math.round(v) - from) / k)));
  const start = at(e.start, n - 1), loopStart = Math.max(start, at(e.loopStart, n - 1)), loopEnd = Math.max(loopStart + 1, at(e.loopEnd, n));
  return { num: e.num, name: e.name, pcm, root: e.root, start, loopStart, loopEnd: Math.min(n, loopEnd),
    release: at(e.release, n), loop: e.loop, releaseOn: e.releaseOn, ...(e.half ? { half: true } : {}) };
}

/** what a sample of `frames` stored values costs: its slots on the FM-1, its seconds, its stored bytes */
export function costOf(frames: number, half = false): { slots: number; seconds: number; bytes: number } {
  return { slots: piecesFor(frames), seconds: frames / (half ? HALF_RATE : SAMPLE_RATE), bytes: (frames + 1) >> 1 };
}

/** `need` slots that hold nothing (`used`: those that hold a patch or a piece of another sample), from the top of the
 *  bank down, so patches keep the low numbers; null when there are not enough */
export function freeSlots(used: ReadonlySet<number>, slots: number, need: number): number[] | null {
  const out: number[] = [];
  for (let s = slots - 1; s >= 0 && out.length < need; s--) if (!used.has(s)) out.push(s);
  return out.length === need ? out.reverse() : null;
}

/** slots as typed (people count from 1: "46, 47, 48") to 0-based slots; null when one is not a slot */
export function parseSlots(text: string, slots: number): number[] | null {
  const parts = text.split(/[\s,]+/).filter(Boolean);
  const out = parts.map((p) => Number(p) - 1);
  return parts.length && out.every((s) => Number.isInteger(s) && s >= 0 && s < slots) ? out : null;
}

// ------------------------------------------------------------------ the copies this browser keeps

/** a sample this browser keeps under its number: its name and pieces (what the FM-1 stores, D-1609) */
export interface LocalSample { num: number; name: string; pieces: Uint8Array[] }

const KEY = 'matryoshka.samples';

const b64 = (b: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** the samples as text for storage: pieces in base64 */
export const serializeSamples = (list: LocalSample[]): string =>
  JSON.stringify(list.map((s) => ({ num: s.num, name: s.name, pieces: s.pieces.map(b64) })));

/** the samples from storage text: only numbers 1..8 whose pieces make a whole sample (adpcm.ts readSample) */
export function parseSamples(text: string | null): LocalSample[] {
  try {
    const raw = JSON.parse(text ?? '[]') as { num: number; name: string; pieces: string[] }[];
    return raw.map((r) => ({ num: r.num, name: String(r.name ?? ''), pieces: r.pieces.map(unb64) }))
      .filter((s) => Number.isInteger(s.num) && s.num >= 1 && s.num <= SAMPLE_MAX && readSample(s.pieces));
  } catch {
    return [];
  }
}

/** this browser's samples (none when storage is blocked or holds nothing whole) */
export function loadLocalSamples(): LocalSample[] {
  try {
    return parseSamples(localStorage.getItem(KEY));
  } catch {
    return [];
  }
}

/** this browser's samples kept; false when storage refused them (full or blocked) */
export function saveLocalSamples(list: LocalSample[]): boolean {
  try {
    localStorage.setItem(KEY, serializeSamples(list));
    return true;
  } catch {
    return false;
  }
}

/** the edit packed as the FM-1 stores it, with its spec */
export function packEdit(e: SampleEdit, slots = 48): { spec: SampleSpec; pieces: Uint8Array[] } {
  const spec = specOf(e);
  return { spec, pieces: packSample(spec, slots) };
}

/** a stored sample's pieces back to an edit: its audio decoded (as the engines play it) and its settings; null when they
 *  make no whole sample. A half-rate sample comes back at SAMPLE_RATE, its points doubled (D-1623). Encoding it again
 *  loses a little more (each pass through the encoder rounds again) */
export function editOf(num: number, name: string, pieces: Uint8Array[]): SampleEdit | null {
  const s = readSample(pieces);
  if (!s) return null;
  let pcm = new Int16Array(s.frames);
  s.audio.forEach((audio, k) => {
    const first = pieceFirst(k), v = new DataView(pieces[k].buffer, pieces[k].byteOffset);
    const n = Math.min(2 * audio.length, s.frames - first);
    pcm.set(adpcmDecode(audio, n, 0, { pred: v.getInt16(4, true), step: pieces[k][6] }), first);
  });
  const k = s.half ? 2 : 1;
  if (s.half) pcm = Int16Array.from(resample(Float32Array.from(pcm), HALF_RATE, SAMPLE_RATE), (x) => Math.max(-32768, Math.min(32767, Math.round(x))));
  return { num, name, pcm, from: 0, to: pcm.length, start: k * s.start, loopStart: k * s.loopStart, loopEnd: k * s.loopEnd,
    release: k * s.release, root: s.root, loop: s.loop, releaseOn: s.releaseOn, ...(s.half ? { half: true } : {}) };
}

/** 16-bit mono PCM as a WAV file */
export function wavFile(pcm: Int16Array, rate: number): Uint8Array {
  const out = new Uint8Array(44 + 2 * pcm.length), v = new DataView(out.buffer);
  const tag = (at: number, s: string): void => [...s].forEach((ch, i) => (out[at + i] = ch.charCodeAt(0)));
  tag(0, 'RIFF'); v.setUint32(4, 36 + 2 * pcm.length, true); tag(8, 'WAVE'); tag(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); tag(36, 'data'); v.setUint32(40, 2 * pcm.length, true);
  pcm.forEach((s, i) => v.setInt16(44 + 2 * i, s, true));
  return out;
}

/** a 16-bit mono WAV file's samples and rate (the bundled samples: wavFile's); null when it is another kind */
export function readWav16(bytes: Uint8Array): { pcm: Int16Array; rate: number } | null {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), tag = (at: number): string => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (bytes.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
  let at = 12, rate = 0, ok = false;
  while (at + 8 <= bytes.length) {
    const id = tag(at), len = v.getUint32(at + 4, true), body = at + 8;
    if (id === 'fmt ') {
      rate = v.getUint32(body + 4, true);
      ok = v.getUint16(body, true) === 1 && v.getUint16(body + 2, true) === 1 && v.getUint16(body + 14, true) === 16;
    }
    if (id === 'data' && ok) {
      const n = Math.min(len, bytes.length - body) >> 1, pcm = new Int16Array(n);
      for (let i = 0; i < n; i++) pcm[i] = v.getInt16(body + 2 * i, true);
      return { pcm, rate };
    }
    at = body + len + (len & 1);
  }
  return null;
}
