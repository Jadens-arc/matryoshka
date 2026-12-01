// SPDX-License-Identifier: GPL-3.0-only
// #1473: a patch's own wavetables, lists of the built-in frames with a pitch shift each, played by the Wavetable's custom
// banks (format 73, flag bit 2). The C engine's side is tools/golden.sh (wavetable-same-*, wavetable-custom*).
import { describe, expect, it } from 'vitest';
import { Engine } from './engine';
import { DEFS } from './modules';
import { addModule, connect, newPatch, validatePatch, type Patch } from './patch';
import { encodePatch, FLAG_WAVETABLES, FORMAT_1_31, FORMAT_1_33, formatOf, lineBudget, WRITE_FLOOR } from './patchbin';
import { parseBinary } from './bin-parse';
import { readFromFm1 } from './patch-reader';
import { linksAt } from './bin-links';
import { bankFrames, fixWavetables, wavetableBytes, WT_BUILTIN, WT_CUSTOM_MAX, WT_FRAMES, WT_TABLE_MAX } from './wt-custom';

const SR = 44118;

/** Main's pitch into a Wavetable into the Output */
function rig(params: Record<string, number>): { p: Patch; id: number } {
  const p = newPatch(DEFS);
  const kb = p.modules.find((m) => m.type === 'fm1')!, out = p.modules.find((m) => m.type === 'output')!;
  const w = addModule(p, DEFS.wavetable, 200, 0);
  Object.assign(w.params, params);
  connect(p, DEFS, { module: kb.id, port: 'pitch' }, { module: w.id, port: 'pitch' });
  connect(p, DEFS, { module: w.id, port: 'out' }, { module: out.id, port: 'l' });
  return { p, id: w.id };
}

/** the left channel of `blocks` blocks with a note held */
function render(p: Patch, blocks = 60): Float32Array {
  const e = new Engine(SR);
  e.load(p);
  e.noteOn(64);
  const all = new Float32Array(128 * blocks), l = new Float32Array(128), r = new Float32Array(128);
  for (let b = 0; b < blocks; b++) {
    e.render(l, r);
    all.set(l, 128 * b);
  }
  return all;
}

describe('a patch\'s own wavetables (#1473)', () => {
  it('the bank row lists custom 1..4 after the five built-in banks; its modulation range stays 0..3', () => {
    const bank = DEFS.wavetable.params.find((q) => q.name === 'bank')!;
    expect(bank.choices).toEqual(['analog', 'organ', 'formant', 'digital', 'eml color', 'custom 1', 'custom 2', 'custom 3', 'custom 4']);
    expect([bank.min, bank.max, bank.top]).toEqual([0, 3, WT_BUILTIN + WT_CUSTOM_MAX - 1]);
    expect([WT_BUILTIN, WT_FRAMES]).toEqual([5, 40]);
  });

  it('validatePatch keeps at most four tables of at most 16 frames in range, whole shifts within +-48, no empty tail', () => {
    expect(fixWavetables(undefined)).toBeUndefined();
    expect(fixWavetables([{ frames: [] }])).toBeUndefined();
    expect(fixWavetables([{ frames: [1, 2.4, 99, -1, 'x'], pitch: [0, 60, 3] }])).toEqual([{ frames: [1, 2], pitch: [0, 48] }]);
    expect(fixWavetables([{ frames: [5], pitch: [0] }])).toEqual([{ frames: [5] }]);
    expect(fixWavetables([{ frames: [] }, { frames: [3] }, { frames: [] }])).toEqual([{ frames: [] }, { frames: [3] }]);
    expect(fixWavetables(Array.from({ length: 6 }, () => ({ frames: Array.from({ length: 20 }, (_, i) => i) })))!.map((t) => t.frames.length)).toEqual([WT_TABLE_MAX, WT_TABLE_MAX, WT_TABLE_MAX, WT_TABLE_MAX]);
    const { p } = rig({});
    p.wavetables = [{ frames: [3, 4], pitch: [0, 0] }];
    expect(validatePatch(JSON.parse(JSON.stringify(p)), DEFS).wavetables).toEqual([{ frames: [3, 4] }]);
  });

  it('a table costs 1 + its frames bytes, + its frames again with shifts; 8 frames: 9 or 17 bytes', () => {
    expect(wavetableBytes([{ frames: bankFrames(2) }])).toEqual([1, 8, ...bankFrames(2)]);
    expect(wavetableBytes([{ frames: [0, 9], pitch: [0, -12] }])).toEqual([1, 0x82, 0, 9, 0, 0xf4]);
    expect(wavetableBytes([{ frames: bankFrames(0) }]).length - 1).toBe(9);
    expect(wavetableBytes([{ frames: bankFrames(0), pitch: [0, 1, 2, 3, 4, 5, 6, 7] }]).length - 1).toBe(17);
  });

  it('format 73 only for a patch that has tables or picks a custom bank; the rest keep their lower format byte for byte', () => {
    const plain = rig({ bank: 2 }).p;
    expect(formatOf(plain)).toBe(WRITE_FLOOR);
    expect(encodePatch(plain)[6] & FLAG_WAVETABLES).toBe(0);
    const picks = rig({ bank: WT_BUILTIN + 1 }).p;
    expect(formatOf(picks)).toBe(FORMAT_1_33);
    expect(encodePatch(picks)[6] & FLAG_WAVETABLES).toBe(0);   // (no tables: the first bank plays)
    const has = rig({ bank: 1 }).p;
    has.wavetables = [{ frames: [7, 6, 5] }];
    expect(formatOf(has)).toBe(FORMAT_1_33);
    const bin = encodePatch(has);
    expect([bin[1], bin[6] & FLAG_WAVETABLES]).toEqual([FORMAT_1_33, FLAG_WAVETABLES]);
    expect(Buffer.from(bin).includes(Buffer.from([1, 3, 7, 6, 5]))).toBe(true);   // (u8 T, u8 head, its three frames)
    expect(FORMAT_1_33).toBe(FORMAT_1_31 + 1);
  });

  it('the binary carries them and reads back, and the links walker steps over them', () => {
    const { p } = rig({ bank: WT_BUILTIN + 1 });
    p.wavetables = [{ frames: [] }, { frames: [0, 8, 16, 24, 33], pitch: [0, 7, -5, 12, 0] }, { frames: [39] }];
    const bin = encodePatch(p);
    expect(parseBinary(bin)!.wavetables).toEqual(p.wavetables);
    const back = readFromFm1(bin, { name: 'x' })!;
    expect(back.patch.wavetables).toEqual(p.wavetables);
    expect(linksAt(bin)).toBe(0);
    const broken = bin.slice();
    broken[broken.indexOf(39, 8)] = WT_FRAMES;   // (a frame past the built-in ones: malformed)
    expect(parseBinary(broken)).toBeNull();
  });

  it('the FM-1\'s memory counts the tables\' copy (engine.c wt_load), rounded to whole words', () => {
    const { p } = rig({ bank: WT_BUILTIN });
    expect(lineBudget(p).wavesBytes).toBe(0);
    p.wavetables = [{ frames: [1, 2, 3] }];
    expect(lineBudget(p).wavesBytes).toBe(8);
  });

  it('a table that lists a bank\'s eight frames in order plays exactly as the bank, at any position', () => {
    for (const [bank, pos] of [[0, 0.3], [2, 0.77], [4, 1]]) {
      const a = rig({ bank, pos }).p;
      const b = rig({ bank: WT_BUILTIN + 2, pos }).p;
      b.wavetables = [{ frames: [] }, { frames: [] }, { frames: bankFrames(bank) }];
      expect(render(b)).toEqual(render(a));
    }
  });

  it('a custom bank the patch has not set plays the first bank; a reordered table plays the frames it points at', () => {
    expect(render(rig({ bank: WT_BUILTIN + 3, pos: 0.5 }).p)).toEqual(render(rig({ bank: 0, pos: 0.5 }).p));
    const one = rig({ bank: WT_BUILTIN, pos: 0.4 }).p;
    one.wavetables = [{ frames: [23] }];
    expect(render(one)).toEqual(render(rig({ bank: 2, pos: 1 }).p));
  });

  it('a frame\'s shift moves its pitch: a one-frame table up 12 semitones plays as coarse +12', () => {
    const up = rig({ bank: WT_BUILTIN, pos: 0 }).p;
    up.wavetables = [{ frames: [8], pitch: [12] }];
    const ref = rig({ bank: 1, pos: 0, coarse: 12 }).p;
    expect(render(up)).toEqual(render(ref));
  });

  it('a pair shifted apart plays both frames at their own pitch, and stays bounded', () => {
    const { p } = rig({ bank: WT_BUILTIN, pos: 0.5 });
    p.wavetables = [{ frames: [0, 8], pitch: [0, 7] }];
    const y = render(p);
    expect(y.some((v) => v !== 0)).toBe(true);
    expect(Math.max(...y.map(Math.abs))).toBeLessThan(1);
    const flat = rig({ bank: WT_BUILTIN, pos: 0.5 }).p;
    flat.wavetables = [{ frames: [0, 8] }];
    expect(render(flat)).not.toEqual(y);
  });
});
