// SPDX-License-Identifier: GPL-3.0-only
// The factory region's link frames (#915, D-490), the shipped region image (web/public/firmware/matryoshka-factory.bin) and
// the firmware tier (firmware/src/factory_tier.h FC_TIER): together every factory patch once, the tier exactly
// web/src/factory-tiers.ts FIRMWARE_TIER, every factory preset and drum pattern in the region.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FACT, FACT_SIZE, factCommitFrame, factReadFrame, factWriteFrame, parse, parseFactoryInfo, frame } from './protocol';
import { pickSet, type FactorySet } from './factory-content';
import { buildRegion, contentVersion, copyFingerprint, crc32, KIND_REGION, KIND_TIER, LAYOUT, looksLikeRecord, readCopies, readHeader, readPatches, REGION_SIZE, restCrc, STRUCT_PRESETS, type ReleasedCopy } from '../scripts/factory-region';
import { lzUnpack, presetsHPatches } from '../scripts/factory-lz';
import { FIRMWARE_TIER, FIRMWARE_TIER_OVERRIDES } from './factory-tiers';
import { FM1_PRESETS } from './presets';
import { factoryPresets, factoryRackPresets } from './factory-presets';
import patterns from './preset-patterns.json';

const image = new Uint8Array(readFileSync(new URL('../public/firmware/matryoshka-factory.bin', import.meta.url)));
const tierH = readFileSync(new URL('../../firmware/src/factory_tier.h', import.meta.url), 'utf8');
const tierBody = tierH.slice(tierH.indexOf('FC_TIER['));
const tier = Uint8Array.from(tierBody.slice(tierBody.indexOf('{') + 1, tierBody.indexOf('}')).split(',').map(Number));
const up = (s: string): string => s.toUpperCase();

describe('factory region link frames (#915)', () => {
  it('FACT_WRITE carries the sector, the offset and the page', () => {
    const p = parse(factWriteFrame(7, 0x300, [1, 2, 3]))!;
    expect(p.cmd).toBe(FACT.write);
    expect(p.payload).toEqual([7, 0x00, 0x03, 1, 2, 3]);
  });
  it('FACT_READ carries a 32-bit offset and a count', () => {
    expect(parse(factReadFrame(0x12345, 100))!.payload).toEqual([0x45, 0x23, 0x01, 0x00, 100]);
  });
  it('FACT_COMMIT carries the image header', () => {
    expect(parse(factCommitFrame(image))!.payload).toEqual(Array.from(image.subarray(0, 64)));
  });
  it('FACT_INFO is read as the firmware writes it', () => {
    const b = [1, 1, 1, 59, 2, 0, 0x13, 0x02, 0xed, 0, 0x10, 0x27, 0, 0, 10, 0, 2, 0, 0x20, 1, 0, 60, 11, 0, 10, 20];
    expect(parseFactoryInfo(parse(frame(FACT.infoReply, b))!)).toEqual({
      state: 1, reads: 1, layout: 1, format: 59, version: 2, set: 0xed0213, len: 10000, patches: 10, writing: false, tierOnly: true,
      size: FACT_SIZE, plays: 60, tierVersion: 11, tierPatches: 10, merged: 20,
    });
  });
  it('FACT_INFO from 1.36 on: the HELP section the firmware reads and whether the region has it (D-1466)', () => {
    const b = [1, 6, 6, 74, 30, 0, 0x42, 0xed, 0xc8, 0, 0x10, 0x27, 0, 0, 12, 0, 0, 0, 0x20, 1, 0, 74, 30, 0, 9, 21, 0x78, 0x56, 0x34, 0x12, 1];
    expect(parseFactoryInfo(parse(frame(FACT.infoReply, b))!)).toMatchObject({ version: 30, set: 0xc8ed42, merged: 21, helpSig: 0x12345678, helpOk: true });
    expect(parseFactoryInfo(parse(frame(FACT.infoReply, b.slice(0, 26)))!)!.helpSig).toBeUndefined();
  });
  it('FACT_INFO from a firmware without the tier fields is not read', () => {
    expect(parseFactoryInfo(parse(frame(FACT.infoReply, new Array(21).fill(0)))!)).toBeNull();
  });
});

describe('the factory region image and the firmware tier', () => {
  it('the region image fits the region, its header and CRC-32 check, no sector looks like an update record', () => {
    const h = readHeader(image)!;
    expect(h.layout).toBe(LAYOUT);
    expect(LAYOUT).toBe(6);   // (layout 5 whose patches are coded with factory-coder.ts, D-1703; 5: presets keep their count's high bits in entry byte 14, up to 351 values, D-1682; 4: no demo sets, #1202 G8; 3: kit cards that hold DRUMS, #1202 K2)
    expect(h.kind).toBe(KIND_REGION);
    expect(image.length).toBeLessThanOrEqual(REGION_SIZE);
    expect(h.len + 64).toBe(image.length);
    expect(crc32(image.subarray(64))).toBe(h.crc);
    for (let s = 0xf00; s + 80 <= image.length; s += 0x1000) expect(looksLikeRecord(image.subarray(s, s + 80))).toBe(false);
  });
  it('the firmware tier is an image of the same layout, of the same factory set and version', () => {
    const t = readHeader(tier)!, r = readHeader(image)!;
    expect(t.kind).toBe(KIND_TIER);
    expect(crc32(tier.subarray(64))).toBe(t.crc);
    expect([t.layout, t.set, t.version]).toEqual([r.layout, r.set, r.version]);
  });
  it('offers each released firmware the newest image made for its kits: 1.25 (layout 2) the frozen 1.25 image, 1.24.x layout 1, 1.26.0–1.26.2 (layout 4, format 65) the frozen 1.26 image, 1.26.3–1.29.x (format 66..70) the frozen v24 image, 1.30–1.32 (format 71, 72) the frozen v27 image, 1.33 (layout 4, format 73) the frozen v28 image, 1.34–1.35 (layout 5) the frozen v30 image, today\'s firmware (layout 6) today\'s (D-1020, D-1246, D-1682, D-1703, #1202 K2, G8)', () => {
    const sets = (JSON.parse(readFileSync(new URL('../public/firmware/factory-sets.json', import.meta.url), 'utf8')) as { sets: FactorySet[] }).sets;
    const offered = (reads: number, plays = 73): FactorySet | null => pickSet(sets, { state: 1, reads, plays, layout: 0, format: 0, version: 0, set: 0, len: 0, patches: 0,
      writing: false, tierOnly: false, size: 0, tierVersion: 0, tierPatches: 0, merged: 0 });
    expect(offered(6)?.file).toBe('matryoshka-factory.bin');
    // today's patches are coded for layout 6 (D-1703): 1.34.x and 1.35.0 (layout 5) keep v30 c8ed42, v1.35.0's image byte
    // for byte (D-1020)
    expect(offered(5)?.file).toBe('factory/matryoshka-factory-v30-c8ed42.bin');
    const v30 = readFileSync(new URL('../public/firmware/factory/matryoshka-factory-v30-c8ed42.bin', import.meta.url));
    expect(createHash('sha256').update(v30).digest('hex')).toBe('3132193f255c925995ebb25644eb2d398ff7011a27b151993b0c4791814291aa');
    expect(readHeader(image)!.format).toBe(73);
    // today's Cassia 1 presets hold DUCK, 187 values (D-1682; the Drive's dc row, #1513): layout 5, so 1.33.x (layout 4) keeps v28 21729e, v1.33.0's
    // image byte for byte (D-1020)
    expect(offered(4)?.file).toBe('factory/matryoshka-factory-v28-21729e.bin');
    const v28 = readFileSync(new URL('../public/firmware/factory/matryoshka-factory-v28-21729e.bin', import.meta.url));
    expect(createHash('sha256').update(v28).digest('hex')).toBe('c31151b2ed30aad96a1bed8c146ed310a9d53f37e8e3118d6aafc12b02abe61d');
    // today's patches with SC OUT or DUCK are format 73 (1.33, D-1246): 1.30.0 .. 1.32.x (plays 71, 72) keep v27 b749a2,
    // v1.32.0's image byte for byte (D-1020, amended 2026-11-20: the last factory content that firmware can play)
    for (const plays of [71, 72]) expect(offered(4, plays)?.file).toBe('factory/matryoshka-factory-v27-b749a2.bin');
    const v27 = readFileSync(new URL('../public/firmware/factory/matryoshka-factory-v27-b749a2.bin', import.meta.url));
    expect(createHash('sha256').update(v27).digest('hex')).toBe('e679ad1ea96c86c8e77c623c22b9b2a9bfe22759b611f6abcede257330cff6fa');
    expect(offered(4, 71)?.set).toBe('b749a2');
    // today's image names format 71: its device order (the Tidy layout, D-1458) opens the Harmonizer-first patches on
    // their instrument only on firmware 1.30, so 1.26.3 (plays 66) .. 1.29.x (plays 70) keep v24 df0852, v1.29.0's image
    // byte for byte (D-1020, amended 2026-11-27)
    for (const plays of [66, 67, 68, 69, 70]) expect(offered(4, plays)?.file).toBe('factory/matryoshka-factory-v24-df0852.bin');
    const v24 = readFileSync(new URL('../public/firmware/factory/matryoshka-factory-v24-df0852.bin', import.meta.url));
    expect(createHash('sha256').update(v24).digest('hex')).toBe('714c8ef3b62192378e519280fe1ced358cc2485cb0093b06d279bc8e90e7762c');
    expect(offered(4, 70)?.set).toBe('df0852');
    // v24's patches are format 66 (the factory patches' FX drawers, the rack section): firmware that plays at most 65 keeps
    // the last factory content it can play, frozen (D-1020, amended 2026-11-20)
    expect(offered(4, 65)?.file).toBe('factory/matryoshka-factory-v21-f81fee.bin');
    expect(offered(4, 65)?.set).toBe('f81fee');
    expect(offered(3)?.file).not.toBe('matryoshka-factory.bin');   // (a layout 3 reader, a 1.26 build before G8: never today's layout 4)
    expect(offered(2)?.file).toBe('factory/matryoshka-factory-v20-665d4c.bin');
    expect(offered(2)?.set).toBe('665d4c');
    expect(offered(1)?.file).toBe('factory/matryoshka-factory-v19-1072eb.bin');
  });
  it('the tier holds FIRMWARE_TIER, the region every other factory patch: each factory patch once, in its own slot', () => {
    const bank = Object.keys(FM1_PRESETS).map(up);
    const inTier = readPatches(tier), inRegion = readPatches(image);
    expect(inTier.map((p) => p.name).sort()).toEqual(FIRMWARE_TIER.map(up).sort());
    expect([...inTier, ...inRegion].map((p) => p.name).sort()).toEqual([...bank, ...FIRMWARE_TIER_OVERRIDES.map(up)].sort());
    for (const p of [...inTier, ...inRegion]) expect(bank[p.slot]).toBe(p.name);
    // (layout 6, D-1703: each record carries the CRC-32 of what a factory slot keeps of its patch, which a load compares;
    // fm1_save_test checks the firmware's fs_rest_crc of each decoded patch against it)
    const bytes = Object.fromEntries(presetsHPatches(readFileSync(new URL('../../firmware/src/presets.h', import.meta.url), 'utf8')).map((p) => [p.name, p.bytes]));
    for (const p of [...inTier, ...inRegion]) expect(p.rest, p.name).toBe(restCrc(bytes[p.name]));
  });
  it('each firmware-tier override outranks the built-in copy of the newest released firmware (its revision is higher)', () => {
    // (today's set is left out: it is the overrides' own content, recorded once a content-only release shipped it; a firmware
    // released with it compiles the overrides into the tier and empties the list, D-1020)
    const sets = (JSON.parse(readFileSync(new URL('../scripts/released-factory.json', import.meta.url), 'utf8')) as { sets: { set: string; tags: string[] }[] }).sets;
    const today = readHeader(image)!.set;
    const released = Math.max(...sets.filter((s) => parseInt(s.set, 16) !== today).map((s) => contentVersion(parseInt(s.set, 16), sets)));
    const inRegion = readPatches(image);
    for (const name of FIRMWARE_TIER_OVERRIDES) expect(inRegion.find((p) => p.name === up(name))?.revision).toBeGreaterThan(released);
  });
  it('each image lists the released copies of its own patches, every one unlike today\'s bytes of that patch', () => {
    const rel = (JSON.parse(readFileSync(new URL('../scripts/released-factory.json', import.meta.url), 'utf8')) as { sets: { copies?: ReleasedCopy[] }[] }).sets.flatMap((s) => s.copies ?? []);
    const bank = Object.fromEntries(presetsHPatches(readFileSync(new URL('../../firmware/src/presets.h', import.meta.url), 'utf8')).map((p) => [p.name, p.bytes]));
    for (const img of [tier, image]) {
      const names = readPatches(img).map((p) => p.name), copies = readCopies(img);
      expect(readHeader(img)!.copies).toBe(copies.length);
      for (const c of copies) {
        const now = copyFingerprint(bank[names[c.patch]]);
        expect(rel.some((r) => r.name === names[c.patch] && r.len === c.len && parseInt(r.fnv, 16) === c.fnv && parseInt(r.crc, 16) === c.crc)).toBe(true);
        expect([c.len, c.fnv, c.crc]).not.toEqual([now.len, parseInt(now.fnv, 16), parseInt(now.crc, 16)]);
      }
      for (const name of names) {
        const now = copyFingerprint(bank[name]);
        const want = new Set(rel.filter((r) => r.name === name && !(r.len === now.len && r.fnv === now.fnv && r.crc === now.crc)).map((r) => `${r.len}/${r.fnv}/${r.crc}`));
        expect(copies.filter((c) => names[c.patch] === name).length, name).toBe(want.size);
      }
    }
  });
  it('every factory preset and drum pattern is in the region, none in the tier; neither carries preset migrations (D-865, from 1.29); the region\'s bytes 30..31 count its built-in effects (layout 5, D-1687)', () => {
    const t = readHeader(tier)!, r = readHeader(image)!;
    expect(r.presets).toBe(factoryPresets().length + factoryRackPresets().length);
    expect(r.patterns).toBe(patterns.length);
    expect([t.presets, t.patterns]).toEqual([0, 0]);
    expect(new DataView(tier.buffer).getUint16(30, true)).toBe(0);
    const h = new DataView(image.buffer, image.byteOffset), n = h.getUint16(30, true), at = h.getUint32(52, true);
    expect(n).toBeGreaterThan(0);
    for (let k = 0; k < n; k++) {   // (12 bytes each: structure, offset, packed length, length; an EFD1 record of it)
      const e = at + 12 * k, off = h.getUint32(e + 4, true), rec = lzUnpack(image.subarray(off, off + h.getUint16(e + 8, true)), h.getUint16(e + 10, true));
      const rv = new DataView(rec.buffer, rec.byteOffset);
      expect([rec.length, rv.getUint32(0, true), rv.getUint32(4, true)]).toEqual([h.getUint16(e + 10, true), 0x31444645, h.getUint32(e, true)]);
    }
  });
  it('refuses content over the region, and a patch the FM-1 could not decode in place', () => {
    let x = 0x2545f491;
    const noise = (): number => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return x & 0xff; };
    const region = (patches: { name: string; binary: Uint8Array; slot: number }[]): Uint8Array =>
      buildRegion({ kind: KIND_REGION, set: 1, version: 1, patches, presets: [], patterns: [], released: [], copies: [] });
    // (6 bits of noise a byte: each patch codes to about 2,900 bytes, 40 of them over the region)
    const big = Array.from({ length: 40 }, (_, i) => ({ name: `P${i}`, binary: Uint8Array.from({ length: 3800 }, () => noise() & 0x3f), slot: i }));
    expect(() => region(big)).toThrow(/the region 73728/);
    // (8 bits of noise: the coded bytes outgrow the FM-1's buffer)
    expect(() => region([{ name: 'NOISE', binary: Uint8Array.from({ length: 3800 }, noise), slot: 0 }])).toThrow(/over 3840/);
    // (a binary the editor does not read: no CRC of what a factory slot keeps of it, firmware/src/fm1_save.h fs_rest_crc)
    expect(() => region([{ name: 'JUNK', binary: Uint8Array.of(0xa1, 0, 0, 0), slot: 0 }])).toThrow(/restCrc/);
  });
  it('one structure has at most the factory presets the firmware lists (factory.c FC_STRUCT_PRESETS, pages_ui.c pr_list)', () => {
    const c = readFileSync(new URL('../../firmware/src/factory.c', import.meta.url), 'utf8');
    expect(Number(/#define FC_STRUCT_PRESETS (\d+)u/.exec(c)?.[1])).toBe(STRUCT_PRESETS);
    const per = new Map<string, number>();
    for (const p of [...factoryPresets(), ...factoryRackPresets()]) per.set(p.structure, (per.get(p.structure) ?? 0) + 1);
    expect(Math.max(...per.values())).toBeLessThanOrEqual(STRUCT_PRESETS);
    const over = Array.from({ length: STRUCT_PRESETS + 1 }, (_, i) => ({ structure: '0000abcd', name: `P${i}`, values: [i] }));
    expect(() => buildRegion({ kind: KIND_REGION, set: 1, version: 1, patches: [], presets: over, patterns: [], released: [], copies: [] })).toThrow();
  });
});
