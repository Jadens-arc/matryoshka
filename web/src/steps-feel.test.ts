// SPDX-License-Identifier: GPL-3.0-only
// Dilla mode (D-843, D-844, D-845): a live take kept off the grid, the track's feel, a Drum map row's offset and the
// humanize, in the reference engine and the binary.
import { describe, expect, it } from 'vitest';
import { Engine } from './engine';
import { DEFS, REC_QUANT_HALF, REC_QUANT_OFF } from './modules';
import { addModule, connect, emptyPatch, type Patch } from './patch';
import { encodePatch, formatOf, FORMAT_1_31, layout, moduleRecordSize, storedParams } from './patchbin';
import { PRESETS } from './presets';
import { overdub, type StepNote } from './track';

const SR = 48000;   // (120 bpm, 1/16: 6000 samples a step)
const n = (at: number, note = 60, extra: Partial<StepNote> = {}): StepNote => ({ at, len: 1, note, vel: 100, ...extra });

/** a track (its parameters, its notes) into a Drum map (its parameters), through an Arpeggiator when `arp` says so,
 *  bypassed or on; the track's trig into the output's left: where each hit starts */
function rig(params: Record<string, number>, notes: StepNote[], map: Record<string, number> = {}, arp?: 'bypassed' | 'on'): { p: Patch; e: Engine } {
  const p = emptyPatch('feel');
  addModule(p, DEFS.fm1, 0, 0);
  const st = addModule(p, DEFS.steps, 0, 0), dm = addModule(p, DEFS.drummap, 0, 0), out = addModule(p, DEFS.output, 0, 0);
  Object.assign(st.params, { len: 4, gate: 0.25 }, params);
  Object.assign(dm.params, map);
  st.notes = notes;
  out.params.level = 1;
  if (arp) {
    const a = addModule(p, DEFS.arp, 0, 0);
    a.bypass = arp === 'bypassed';
    connect(p, DEFS, { module: st.id, port: 'keys' }, { module: a.id, port: 'keys' });
    connect(p, DEFS, { module: a.id, port: 'keys' }, { module: dm.id, port: 'keys' });
  } else connect(p, DEFS, { module: st.id, port: 'keys' }, { module: dm.id, port: 'keys' });
  connect(p, DEFS, { module: st.id, port: 'trig' }, { module: out.id, port: 'l' });
  const e = new Engine(SR);
  e.load(p);
  e.transport(true);
  return { p, e };
}
const starts = (e: Engine, frames: number): number[] => {
  const l = new Float32Array(frames), r = new Float32Array(frames);
  for (let at = 0; at < frames; at += 128) e.render(l.subarray(at, at + 128), r.subarray(at, at + 128));
  return [...l.keys()].filter((i) => l[i] > 0.5 && (i === 0 || l[i - 1] <= 0.5));
};

describe('feel and humanize (D-844, D-845)', () => {
  it("the track's feel plays every note as its own micro timing would, early ones from the step before", () => {
    const notes = [n(0), n(1), n(2), n(3)];
    const byFeel = starts(rig({ feel: -5 }, notes).e, 48000);
    const byMicro = starts(rig({}, notes.map((x) => ({ ...x, micro: -5 }))).e, 48000);
    expect(byFeel).toEqual(byMicro);
    expect(byFeel).not.toEqual(starts(rig({}, notes).e, 48000));
  });
  it("a Drum map row's offset moves only that row's notes, after the note's own micro timing", () => {
    const notes = [n(0, 36), n(2, 38, { micro: 2 })];
    const late = starts(rig({}, notes, { off2: 6 }).e, 24000);
    expect(late).toEqual(starts(rig({}, [n(0, 36), n(2, 38, { micro: 8 })]).e, 24000));
  });
  it("through a bypassed Arpeggiator (8 Lire's) the row's offset moves the row as when cabled directly; through one that is on, not", () => {
    const notes = [n(0, 36), n(2, 38)];
    const direct = starts(rig({}, notes, { off2: 6 }).e, 24000);
    expect(direct).not.toEqual(starts(rig({}, notes).e, 24000));
    expect(starts(rig({}, notes, { off2: 6 }, 'bypassed').e, 24000)).toEqual(direct);
    expect(starts(rig({}, notes, { off2: 6 }, 'on').e, 24000)).toEqual(starts(rig({}, notes).e, 24000));
  });
  it('humanize moves hits, the same on every play, and a pass differs from the next', () => {
    const notes = [n(0), n(1), n(2), n(3)];
    const a = starts(rig({ human: 8 }, notes).e, 96000), b = starts(rig({ human: 8 }, notes).e, 96000);
    expect(a).toEqual(b);
    expect(a).not.toEqual(starts(rig({}, notes).e, 96000));
    const pass = (k: number): number[] => a.filter((x) => x >= k * 24000 - 6000 && x < (k + 1) * 24000 - 6000).map((x) => x - k * 24000);
    expect(pass(1)).not.toEqual(pass(2));
  });
  it('every hit stays within 23/24 of its step', () => {
    const got = starts(rig({ human: 23, feel: 23 }, [n(1)]).e, 48000);
    for (const x of got) expect(((x % 24000) + 24000) % 24000).toBeLessThan(6000 + 6000);
  });
  it('the parameters are format 73, and a patch without them keeps its format', () => {
    expect(formatOf(rig({ human: 2 }, [n(0)]).p)).toBe(73);
    expect(formatOf(rig({}, [n(0)], { off3: -4 }).p)).toBe(73);
    expect(formatOf(rig({}, [n(0)]).p)).toBeLessThan(73);
    expect(encodePatch(rig({ feel: 3 }, [n(0)]).p)[1]).toBe(73);
  });
  it("at their defaults they cost no bytes in a format-73 patch, even on a plain track's device (D-1049)", () => {
    // Scrounge's 8 tracks are plain devices; a scaled cable raises it to format 73 without touching its module records
    const scaled = (feel: Record<string, number> = {}): Patch => {
      const p = PRESETS.Scrounge();
      p.cables[0].gain = 0.5;
      Object.assign(p.modules.find((m) => m.type === 'steps')!.params, feel);
      return p;
    };
    const records = (p: Patch, v: number): number => {
      const l = layout(p);
      return l.p.modules.reduce((s, m) => s + moduleRecordSize(m, v, false, l.keep.get(m.id)), 0);
    };
    const p = scaled(), l = layout(p);
    expect(l.v).toBe(73);
    const tracks = l.p.modules.filter((m) => m.type === 'steps');
    expect(tracks).toHaveLength(8);
    for (const m of tracks) expect(storedParams(m, l.v, false, l.keep.get(m.id)).map((q) => q.name)).toEqual(['len', 'rate', 'swing', 'gate', 'dir']);
    expect(records(p, 73)).toBe(records(p, FORMAT_1_31));   // (the module records as format 72 writes them: no feel, no human)
    // set, each costs its 4 bytes and those of the parameters before it
    const base = encodePatch(p).length;
    expect(encodePatch(scaled({ feel: 3 })).length).toBe(base + 4);
    expect(encodePatch(scaled({ human: 2 })).length).toBe(base + 8);
  });
});

describe('QUANTIZE (D-843)', () => {
  it('OFF keeps a played note off the grid as micro timing, 50 % half of it; overdub keeps the old ratchet', () => {
    const take = (q: number): StepNote[] => {
      const { p, e } = rig({ len: 8 }, []);
      const id = p.modules.find((m) => m.type === 'steps')!.id;
      e.recQuantize = q;
      e.setRec(id, true);
      starts(e, 6000 + 1536);            // (a quarter of step 1 gone)
      e.thru(id, 60, 100);
      starts(e, 1536);
      e.thru(id, 60, 0);
      starts(e, 1536);
      return e.takeRecorded().map((x) => x.note);
    };
    const off = take(REC_QUANT_OFF)[0], half = take(REC_QUANT_HALF)[0];
    expect(off.at).toBe(1);
    expect(off.micro).toBeGreaterThan(4);
    expect(half.micro).toBe(Math.round(off.micro! / 2));
    expect(overdub([n(1, 60, { ratchet: 3, micro: -4 })], [off], true)).toEqual([{ ...off, ratchet: 3 }]);
    expect(overdub([n(1, 60, { ratchet: 3, micro: -4 })], [n(1)])).toEqual([n(1, 60, { ratchet: 3, micro: -4 })]);
  });
});
