// SPDX-License-Identifier: GPL-3.0-only
// The stored samples over the link (src/sample-link.ts, D-1614) against a fake FM-1 that answers as firmware/src/smp_link.c
// does (the C side's own test: tools/sample_link_test.sh): the frames' bytes, sending pieces through CHUNK and SMP_PUT,
// listing, reading back and deleting.
import { describe, expect, it } from 'vitest';
import { packSample, readSample, SAMPLE_RATE } from './adpcm';
import { CMD, parse, type Parsed } from './protocol';
import { deleteSample, listSamples, parseSmpInfo, readSamplePieces, sendSample, SMP, smpGetFrame, smpInfoFrame, smpPutFrame, type SampleTransport } from './sample-link';

const pcm = Int16Array.from({ length: 9000 }, (_, i) => Math.round(8000 * Math.sin((2 * Math.PI * 220 * i) / SAMPLE_RATE)));
const spec = { num: 2, name: 'SINE A3', pcm, root: 57, start: 0, loopStart: 1000, loopEnd: 5000, release: 7000, loop: true, releaseOn: true };

/** a fake FM-1: an upload buffer, pieces by slot, a patch in slot 0, every frame it was sent. As samplestore.c smp_put does,
 *  it stamps each write's ID (1, 2, ..) into bytes 12..15 of every piece it stores (D-1609) */
function fake() {
  let up: number[] = [];
  const slots = new Map<number, { num: number; index: number; data: Uint8Array; name: string }>();
  const sent: Parsed[] = [];
  let begun = 0, uid = 0;
  const u32 = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, v >>> 24];
  const answer = (f: Uint8Array): Parsed => {
    const p = parse(f)!;
    sent.push(p);
    const d = p.payload;
    const ack = (cmd: number, seq: number, status: number, aux = 0): Parsed => ({ cmd: CMD.ack, payload: [cmd, seq, status, aux] });
    if (p.cmd === CMD.chunk) {
      const off = d[1] | (d[2] << 8);
      if (off === 0) up = [];
      up = up.concat(d.slice(5));
      return ack(CMD.chunk, d[0], 0);
    }
    if (p.cmd === SMP.put) {
      const [num, index, , slot] = d;
      if (slot === 0) return ack(SMP.put, index, 9, num);   // (a patch there: still in use)
      if (index === 0) { begun = num; uid++; }
      if (begun !== num) return ack(SMP.put, index, 1, num);
      const data = Uint8Array.from(up);
      new DataView(data.buffer).setUint32(12, uid, true);
      slots.set(slot, { num, index, data, name: String.fromCharCode(...d.slice(4).filter((c) => c)) });
      return ack(SMP.put, index, 0, num);
    }
    if (p.cmd === SMP.del) {
      for (const [s, x] of slots) if (x.num === d[0]) slots.delete(s);
      return ack(SMP.del, d[0], 0);
    }
    if (p.cmd === SMP.info) {
      const mine = [...slots].filter(([, x]) => x.num === d[0]).sort((a, b) => a[1].index - b[1].index);
      const out = [d[0], mine.length ? 1 : 0, mine.length, 57, 3, ...Array.from({ length: 20 }, (_, i) => (mine[0]?.[1].name.charCodeAt(i) || 0)),
        ...u32(9000), ...u32(0), ...u32(1000), ...u32(5000), ...u32(7000), ...mine.map(([s]) => s)];
      return { cmd: SMP.reply, payload: out };
    }
    if (p.cmd === SMP.get) {
      const piece = [...slots.values()].find((x) => x.num === d[0] && x.index === d[1]);
      const off = d[2] | (d[3] << 8);
      const bytes = piece ? Array.from(piece.data.subarray(off, off + 256)) : [];
      return { cmd: SMP.data, payload: [d[0], d[1], d[2], d[3], (piece?.data.length ?? 0) & 255, (piece?.data.length ?? 0) >> 8, ...bytes] };
    }
    throw new Error(`unexpected command ${p.cmd}`);
  };
  const t: SampleTransport = {
    request: async (f, match) => {
      const r = answer(f);
      if (!match(r)) throw new Error('no answer from the FM-1');
      return r;
    },
    ack: async (f, cmd, seq) => {
      const r = answer(f);
      if (r.cmd !== CMD.ack || r.payload[0] !== cmd || (seq !== undefined && r.payload[1] !== seq)) throw new Error('no answer from the FM-1');
      if (r.payload[2]) throw new Error(`FM-1: status ${r.payload[2]}`);
    },
  };
  return { t, slots, sent };
}

describe('stored samples over the link (D-1614)', () => {
  it('lays out its frames as smp_link.c reads them', () => {
    expect(parse(smpPutFrame(2, 1, 3, 40, 'AB'))!.payload).toEqual([2, 1, 3, 40, 65, 66, ...new Array(18).fill(0)]);
    expect(parse(smpPutFrame(2, 1, 3, 40, 'AB'))!.cmd).toBe(0x08);
    expect(parse(smpInfoFrame(5))!).toEqual({ cmd: 0x0a, payload: [5] });
    expect(parse(smpGetFrame(5, 2, 768))!).toEqual({ cmd: 0x0b, payload: [5, 2, 0, 3] });
  });

  it('reads SMP: the settings, the name and the slots', () => {
    const p = [3, 1, 2, 57, 3, ...[65, 66, 0], ...new Array(17).fill(0), 40, 35, 0, 0, 0, 0, 0, 0, 232, 3, 0, 0, 136, 19, 0, 0, 88, 27, 0, 0, 12, 13];
    expect(parseSmpInfo(p)).toEqual({ num: 3, whole: true, name: 'AB', root: 57, loop: true, releaseOn: true, half: false, frames: 9000, start: 0,
      loopStart: 1000, loopEnd: 5000, release: 7000, slots: [12, 13] });
    expect(parseSmpInfo(p.slice(0, 46))).toBeNull();   // (says 2 slots, carries 1)
    expect(parseSmpInfo([...p.slice(0, 4), 7, ...p.slice(5)])).toMatchObject({ loop: true, releaseOn: true, half: true });   // (D-1623)
  });

  it('sends each piece as CHUNKs then SMP_PUT into its slot, and reads it back the same but for the write ID', async () => {
    const f = fake(), pieces = packSample(spec);
    expect(pieces.length).toBe(2);
    await sendSample(f.t, 2, spec.name, pieces, [10, 30]);
    expect(f.sent.map((p) => p.cmd).filter((c) => c !== CMD.chunk)).toEqual([SMP.put, SMP.put]);
    expect(f.sent.filter((p) => p.cmd === CMD.chunk).length).toBeGreaterThanOrEqual(pieces.length * 2);
    const stamped = (p: Uint8Array, id: number): Uint8Array => { const q = p.slice(); new DataView(q.buffer).setUint32(12, id, true); return q; };
    expect(pieces.every((p) => p[12] === 0 && p[13] === 0 && p[14] === 0 && p[15] === 0)).toBe(true);   // (the FM-1 sets it)
    expect(f.slots.get(10)!.data).toEqual(stamped(pieces[0], 1));
    expect(f.slots.get(30)!.data).toEqual(stamped(pieces[1], 1));
    const list = await listSamples(f.t);
    expect(list.length).toBe(8);
    expect(list[1]).toMatchObject({ num: 2, whole: true, name: 'SINE A3', slots: [10, 30] });
    expect(list.filter((s) => s.whole).length).toBe(1);
    // SMP_GET gives every byte back as sent but the write ID (bytes 12..15, the same in every piece of the write, D-1609),
    // which the editor never reads: the copy read back plays as the one sent (adpcm.ts readSample)
    const back = await readSamplePieces(f.t, 2, 2);
    expect(back).toEqual(pieces.map((p) => stamped(p, 1)));
    expect(readSample(back)).toEqual(readSample(pieces));
    await sendSample(f.t, 2, spec.name, pieces, [10, 30]);   // (sent again: a new write, a new ID)
    expect(await readSamplePieces(f.t, 2, 2)).toEqual(pieces.map((p) => stamped(p, 2)));
  });

  it('refuses before sending what the FM-1 would refuse, and passes on its refusals', async () => {
    const f = fake(), pieces = packSample(spec);
    await expect(sendSample(f.t, 9, 'X', pieces, [1, 2])).rejects.toThrow(/1 to 8/);
    await expect(sendSample(f.t, 2, 'X', pieces, [1])).rejects.toThrow(/takes 2 slots/);
    await expect(sendSample(f.t, 2, 'X', pieces, [4, 4])).rejects.toThrow(/its own/);
    expect(f.sent.length).toBe(0);
    await expect(sendSample(f.t, 2, 'X', pieces, [0, 1])).rejects.toThrow(/status 9/);
  });

  it('deletes a sample', async () => {
    const f = fake();
    await sendSample(f.t, 2, spec.name, packSample(spec), [10, 30]);
    await deleteSample(f.t, 2);
    expect(f.slots.size).toBe(0);
    expect((await listSamples(f.t))[1].whole).toBe(false);
    await expect(readSamplePieces(f.t, 2, 1)).rejects.toThrow(/no piece 0/);
  });
});
