// SPDX-License-Identifier: GPL-3.0-only
// The stored samples over the link (docs/ledger/samples.md D-1614; firmware/src/smp_link.c the other end). A piece goes up
// as the patch upload does (CHUNK into the FM-1's upload buffer), then SMP_PUT stores it in a slot; the first piece begins
// the write and the last ends it. SMP_INFO lists a sample, SMP_GET reads a piece back, SMP_DEL deletes a sample.
//   08 SMP_PUT   num u8, index u8, count u8, slot u8, name[20]            -> ACK (seq: index, aux: num)
//   09 SMP_DEL   num u8                                                  -> ACK (seq: num)
//   0A SMP_INFO  num u8                                                  -> SMP
//   0B SMP_GET   num u8, index u8, offset u16                            -> SMP_DATA
//   6D SMP       num, whole, count, root, flags, name[20], frames, start, loop start, loop end, release (u32), slots[count]
//   6E SMP_DATA  num, index, offset u16, total u16, up to 256 bytes of the piece's record data (total 0: none)
import { NAME_LEN, nameBytes, SAMPLE_MAX } from './adpcm';
import { chunkFrames, frame, type Parsed } from './protocol';

export const SMP = { put: 0x08, del: 0x09, info: 0x0a, get: 0x0b, reply: 0x6d, data: 0x6e } as const;
/** INFO byte 26 bit 7 (Info.features26, feature bit 47): the FM-1 keeps stored samples and takes these commands (D-1614) */
export const FEATURE26_SAMPLES = 128;
/** SMP_DATA's record bytes at most */
export const SMP_DATA_MAX = 256;
const INFO_LEN = 45;

export const smpPutFrame = (num: number, index: number, count: number, slot: number, name: string): Uint8Array =>
  frame(SMP.put, [num, index, count, slot, ...nameBytes(name)]);
export const smpDelFrame = (num: number): Uint8Array => frame(SMP.del, [num]);
export const smpInfoFrame = (num: number): Uint8Array => frame(SMP.info, [num]);
export const smpGetFrame = (num: number, index: number, offset: number): Uint8Array => frame(SMP.get, [num, index, offset & 255, offset >> 8]);

/** a stored sample as SMP_INFO tells it (whole false: the number holds none) */
export interface SampleInfo {
  num: number;
  whole: boolean;
  name: string;
  root: number;
  loop: boolean;
  releaseOn: boolean;
  /** stored at half the usual rate (D-1623) */
  half: boolean;
  frames: number;
  start: number;
  loopStart: number;
  loopEnd: number;
  release: number;
  /** the slot of each piece, in index order */
  slots: number[];
}

const u32 = (p: number[], at: number): number => (p[at] | (p[at + 1] << 8) | (p[at + 2] << 16) | (p[at + 3] << 24)) >>> 0;

export function parseSmpInfo(payload: number[]): SampleInfo | null {
  if (payload.length < INFO_LEN) return null;
  const count = payload[1] ? payload[2] : 0;
  if (payload.length < INFO_LEN + count) return null;
  const nameEnd = payload.slice(5, 5 + NAME_LEN).indexOf(0);
  return {
    num: payload[0], whole: !!payload[1], root: payload[3], loop: !!(payload[4] & 1), releaseOn: !!(payload[4] & 2), half: !!(payload[4] & 4),
    name: String.fromCharCode(...payload.slice(5, 5 + (nameEnd < 0 ? NAME_LEN : nameEnd))),
    frames: u32(payload, 25), start: u32(payload, 29), loopStart: u32(payload, 33), loopEnd: u32(payload, 37), release: u32(payload, 41),
    slots: payload.slice(INFO_LEN, INFO_LEN + count),
  };
}

export function parseSmpData(payload: number[]): { num: number; index: number; offset: number; total: number; bytes: number[] } | null {
  if (payload.length < 6) return null;
  return { num: payload[0], index: payload[1], offset: payload[2] | (payload[3] << 8), total: payload[4] | (payload[5] << 8), bytes: payload.slice(6) };
}

/** what the link offers these operations: a request answered by a matching frame, and a frame answered by an ACK of
 *  `cmd` (`seq`), which throws on a status other than ok (device.ts DeviceLink) */
export interface SampleTransport {
  request(frame: Uint8Array, match: (p: Parsed | null) => boolean, timeout?: number, most?: number): Promise<Parsed>;
  ack(frame: Uint8Array, cmd: number, seq: number | undefined, timeout?: number, most?: number): Promise<void>;
}

/** the CHUNK command's number (protocol.ts CMD.chunk) */
const CHUNK = 0x10;
const FLASH_TIMEOUT = 2500;

/** the FM-1's stored samples, 1..SAMPLE_MAX */
export async function listSamples(t: SampleTransport): Promise<SampleInfo[]> {
  const out: SampleInfo[] = [];
  for (let n = 1; n <= SAMPLE_MAX; n++) {
    const p = await t.request(smpInfoFrame(n), (x) => x?.cmd === SMP.reply && x.payload[0] === n);
    const s = parseSmpInfo(p.payload);
    if (!s) throw new Error('the FM-1 answered SMP_INFO with too few bytes');
    out.push(s);
  }
  return out;
}

/** sample `num` from its pieces (adpcm.ts packSample) into `slots` (one a piece, in index order). The FM-1 stops playing
 *  it while it is written; a refusal (a slot holding a patch or another sample: "still in use") throws */
export async function sendSample(t: SampleTransport, num: number, name: string, pieces: Uint8Array[], slots: number[]): Promise<void> {
  if (!Number.isInteger(num) || num < 1 || num > SAMPLE_MAX) throw new RangeError(`the sample number must be 1 to ${SAMPLE_MAX}`);
  if (slots.length !== pieces.length) throw new RangeError(`the sample takes ${pieces.length} slots; ${slots.length} were chosen`);
  if (new Set(slots).size !== slots.length) throw new RangeError('each piece needs a slot of its own');
  for (let k = 0; k < pieces.length; k++) {
    const frames = chunkFrames(pieces[k]);
    for (let i = 0; i < frames.length; i++) await t.ack(frames[i], CHUNK, i & 0x7f);
    // (never sent twice: a repeated first piece would begin the write again)
    await t.ack(smpPutFrame(num, k, pieces.length, slots[k], name), SMP.put, k, FLASH_TIMEOUT * (k === pieces.length - 1 ? 1 + pieces.length : 1), 1);
  }
}

/** sample `num`'s pieces read back from the FM-1 (`count` of them, SampleInfo.slots.length): each byte as sent but the
 *  write ID in bytes 12..15, which packSample leaves 0 and the FM-1 stamps (D-1609). Nothing here reads it, so no
 *  comparison of pieces may count it: a copy read back is the sample sent (readSample gives the same) */
export async function readSamplePieces(t: SampleTransport, num: number, count: number): Promise<Uint8Array[]> {
  const pieces: Uint8Array[] = [];
  for (let k = 0; k < count; k++) {
    let bytes: number[] = [], total = 1;
    while (bytes.length < total) {
      const off = bytes.length;
      const p = await t.request(smpGetFrame(num, k, off), (x) => x?.cmd === SMP.data && x.payload[0] === num && x.payload[1] === k && (x.payload[2] | (x.payload[3] << 8)) === off);
      const d = parseSmpData(p.payload);
      if (!d || !d.total || !d.bytes.length) throw new Error(`the FM-1 has no piece ${k} of sample ${num}`);
      total = d.total;
      bytes = bytes.concat(d.bytes);
    }
    pieces.push(Uint8Array.from(bytes));
  }
  return pieces;
}

/** sample `num` deleted on the FM-1: its slots are empty patch slots again */
export async function deleteSample(t: SampleTransport, num: number): Promise<void> {
  await t.ack(smpDelFrame(num), SMP.del, num, FLASH_TIMEOUT * 4, 1);
}
