// SPDX-License-Identifier: GPL-3.0-only
// The preset record v2's payload words (preset-v2.ts) and their frames (protocol.ts PRESET_PUT2 / PRESET_GET2 /
// PRESET_DATA2, PRESET's extra bytes, INFO byte 26; D-1683, build/design/v134/fw-contract.md (a), (d)).
import { describe, expect, it } from 'vitest';
import { decodePresetV2, encodePresetV2, SECTION_DRAWER, SECTION_SETTINGS } from './preset-v2';
import { bytesToWords, CMD, FEATURE26_PRESET_V2, FEATURE26_SCREEN_NAMES, frame, parse, parseInfo, parsePresetData2, parsePresetEntry, PRESET2_CHUNK, PRESET_DATA2, PRESET_FLAG_DRAWER, PRESET_FLAG_V2, PRESET_GET2, PRESET_PUT2, PRESET_VALUES_V2_MAX, presetGet2Frame, presetPut2Frames, presetQ16 } from './protocol';

const name16 = (s: string): number[] => Array.from({ length: 16 }, (_, i) => s.charCodeAt(i) || 0);

describe('preset record v2 payload words', () => {
  it('round-trips values, a drawer, a pattern and a song', () => {
    const p = {
      values: [0, 1, -1, 0.5, 123.25, -32768],
      drawer: ['97d6e60c', '0000002a'],
      pattern: { id: 7, hash: 0xdeadbeef, index: 63 },
      song: { index: 3, entries: [{ pattern: 0, shift: -12, id: 7 }, { pattern: 5, shift: 127, id: 0 }] },
    };
    const words = encodePresetV2(p);
    expect(words[0]).toBe(6 | 3 << 16 | 2 << 24);
    expect(words.slice(1, 7)).toEqual(p.values.map(presetQ16));
    expect(words[7]).toBe(SECTION_DRAWER | 3 << 16);
    expect(words.length).toBe(1 + 6 + 4 + 4 + 4);
    expect(words.every((w) => w === (w | 0))).toBe(true);
    expect(decodePresetV2(words)).toEqual(p);
    expect(decodePresetV2(encodePresetV2({ values: [2] }))).toEqual({ values: [2] });
  });

  it('holds 351 values and 352 words at most', () => {
    expect(PRESET_VALUES_V2_MAX).toBe(351);
    expect(encodePresetV2({ values: new Array(351).fill(1) }).length).toBe(352);
    expect(() => encodePresetV2({ values: new Array(352).fill(1) })).toThrow(/351/);
    expect(() => encodePresetV2({ values: new Array(350).fill(1), drawer: [] })).toThrow(/352/);
    expect(() => encodePresetV2({ values: [], drawer: new Array(33).fill('00000001') })).toThrow(/32/);
    expect(() => encodePresetV2({ values: [], pattern: { id: 1, hash: 0, index: 64 } })).toThrow();
  });

  it('skips a section of a type it does not know; refuses a bad descriptor or a short / long payload', () => {
    const words = encodePresetV2({ values: [1, 2], drawer: ['0000abcd'] });
    const unknown = [...words.slice(0, 3), 9 | 2 << 16, 11, 12, ...words.slice(3)];
    unknown[0] = 2 | 2 << 16 | 2 << 24;
    expect(decodePresetV2(unknown)).toEqual({ values: [1, 2], drawer: ['0000abcd'] });
    expect(decodePresetV2([1 | 1 << 24, 0])).toBeNull();   // (layout 1)
    expect(decodePresetV2([...words, 0])).toBeNull();
    expect(decodePresetV2(words.slice(0, -1))).toBeNull();
    expect(decodePresetV2([352 | 2 << 24, ...new Array(351).fill(0)])).toBeNull();
    expect(decodePresetV2([])).toBeNull();
  });

  it('carries a SETTINGS section (D-1237): a block per DRAWER effect, each module\'s parameters and bypass; none when it had no room', () => {
    const settings = [[{ values: [0.5, -2], bypass: false }, { values: [1], bypass: true }], null, [{ values: [], bypass: false }]];
    const p = { values: [1], drawer: ['0000000a', '0000000b', '0000000c'], settings };
    const words = encodePresetV2(p);
    // (descriptor, value, DRAWER head + 4, SETTINGS head; effect 1: head, module word + 2, module word + 1; effect 2: head 0;
    // effect 3: head, module word)
    expect(words.slice(7)).toEqual([SECTION_SETTINGS | 9 << 16, 5 | 2 << 16, 2, presetQ16(0.5), presetQ16(-2), 1 | 1 << 16, presetQ16(1), 0, 1 | 1 << 16, 0]);
    expect(decodePresetV2(words)).toEqual(p);
    expect(() => encodePresetV2({ ...p, settings: settings.slice(1) })).toThrow(/each effect/);
    const bad = [...words];
    bad[8] = 9 | 2 << 16;   // (a block running past its section)
    expect(decodePresetV2(bad)).toBeNull();
  });
});

describe('PRESET_PUT2 / PRESET_GET2 / PRESET_DATA2 frames', () => {
  it('chunks a payload at 700 bytes: structure, name, k, K, total bytes, then the bytes', () => {
    const words = encodePresetV2({ values: new Array(200).fill(0).map((_, i) => i / 4) });
    const frames = presetPut2Frames('12345678', 'Glass Bell', words).map((f) => parse(f)!);
    expect(frames.length).toBe(2);
    expect(frames.every((f) => f.cmd === PRESET_PUT2)).toBe(true);
    const total = 4 * words.length;
    frames.forEach((f, k) => {
      expect(f.payload.slice(0, 20)).toEqual([0x78, 0x56, 0x34, 0x12, ...name16('Glass Bell')]);
      expect(f.payload.slice(20, 24)).toEqual([k, 2, total & 0xff, total >> 8]);
    });
    expect(PRESET2_CHUNK).toBe(700);
    expect(frames[0].payload.length - 24).toBe(PRESET2_CHUNK);
    expect(frames[1].payload.length - 24).toBe(total - PRESET2_CHUNK);
    expect(bytesToWords([...frames[0].payload.slice(24), ...frames[1].payload.slice(24)])).toEqual(words);
    expect(presetPut2Frames('12345678', 'X', encodePresetV2({ values: new Array(174).fill(0) })).length).toBe(1);   // (175 words: 700 bytes)
    expect(presetPut2Frames('12345678', 'X', encodePresetV2({ values: new Array(175).fill(0) })).length).toBe(2);
    const full = presetPut2Frames('12345678', 'X', encodePresetV2({ values: new Array(351).fill(0) })).map((f) => parse(f)!.payload);
    expect(full.map((x) => [x[20], x[21], x[22] | x[23] << 8, x.length - 24])).toEqual([[0, 3, 1408, 700], [1, 3, 1408, 700], [2, 3, 1408, 8]]);
    expect(() => presetPut2Frames('12345678', 'X', new Array(353).fill(0))).toThrow();
  });

  it('asks for chunk k, and reads a PRESET_DATA2 (and its none)', () => {
    expect(parse(presetGet2Frame('0000abcd', 'Pad', 1))).toEqual({ cmd: PRESET_GET2, payload: [0xcd, 0xab, 0, 0, ...name16('Pad'), 1] });
    const d = parsePresetData2({ cmd: PRESET_DATA2, payload: [0xcd, 0xab, 0, 0, ...name16('Pad'), 0, 1, 8, 0, 1, 0, 0, 2, 5, 0, 0, 0] })!;
    expect(d).toEqual({ structure: '0000abcd', name: 'Pad', k: 0, count: 1, total: 8, bytes: [1, 0, 0, 2, 5, 0, 0, 0] });
    expect(bytesToWords(d.bytes)).toEqual([0x02000001, 5]);
    expect(parsePresetData2({ cmd: PRESET_DATA2, payload: [0xcd, 0xab, 0, 0, ...name16('Pad'), 0, 0, 0xff, 0xff] })!.total).toBeNull();
    expect(parsePresetData2(parse(frame(CMD.presetData, new Array(30).fill(0)))!)).toBeNull();
  });

  it('reads PRESET\'s two extra bytes when there (count high byte, flags), and INFO byte 26', () => {
    const head = [2, 5, 0xcd, 0xab, 0, 0, ...name16('Pad'), 0x5f];
    expect(parsePresetEntry({ cmd: CMD.preset, payload: head })).toEqual({ index: 2, count: 5, structure: '0000abcd', name: 'Pad', n: 0x5f });
    expect(parsePresetEntry({ cmd: CMD.preset, payload: [...head, 1, PRESET_FLAG_V2 | PRESET_FLAG_DRAWER] }))
      .toEqual({ index: 2, count: 5, structure: '0000abcd', name: 'Pad', n: 0x15f, flags: 3 });
    const info = new Array(27).fill(0);
    info[26] = FEATURE26_PRESET_V2 | FEATURE26_SCREEN_NAMES;
    expect(parseInfo({ cmd: CMD.info, payload: info })!.features26).toBe(65);
    expect(parseInfo({ cmd: CMD.info, payload: info.slice(0, 26) })!.features26).toBe(0);
  });
});
