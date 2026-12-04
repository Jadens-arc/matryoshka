import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MC_FLAGS, MC_HASH, mcCheckInPlace, mcPack, mcUnpack } from '../scripts/factory-coder';
import { lzPack, presetsHPatches } from '../scripts/factory-lz';
import { crc16, patchRec, UNPACK_CAP } from '../scripts/factory-region';

// The factory patches' coder from the factory region's layout 6 on (D-1703): scripts/factory-coder.ts codes them,
// firmware/src/mc_unpack.h decodes them on the FM-1, in place. Both decoders must give back exactly what was coded, the
// images' patches must be today's bytes, and the C decoder must stay inside its buffers on any input.
const factory = presetsHPatches(readFileSync(new URL('../../firmware/src/presets.h', import.meta.url), 'utf8'));
const tierSrc = readFileSync(new URL('../../firmware/src/factory_tier.h', import.meta.url), 'utf8');
const tier = Uint8Array.from(/FC_TIER\[\d+\] = \{([^}]*)\}/.exec(tierSrc)![1].split(',').map(Number));
const region = new Uint8Array(readFileSync(new URL('../public/firmware/matryoshka-factory.bin', import.meta.url)));
const seeded = (n: number, seed: number): Uint8Array => Uint8Array.from({ length: n }, () => (seed = Math.imul(seed, 1103515245) + 12345 >>> 0) >>> 24);
const edges: [string, Uint8Array][] = [
  ['empty', new Uint8Array(0)],
  ['one byte', Uint8Array.of(7)],
  ['a run of zeros', new Uint8Array(3840).fill(0)],
  ['noise', seeded(3000, 1)],
  ['a match running to the end', Uint8Array.from([...seeded(40, 2), ...seeded(40, 2)])],
  ['short repeats', Uint8Array.from({ length: 600 }, (_, i) => i % 3 ? i & 255 : 0)],
];

/** an image's patch records: name, coded bytes (CRC-16 checked), length */
function records(img: Uint8Array): { name: string; z: Uint8Array; len: number }[] {
  const h = new DataView(img.buffer, img.byteOffset, img.length), dir = h.getUint32(32, true);
  return Array.from({ length: h.getUint16(20, true) }, (_, i) => {
    const e = dir + patchRec(img[4]) * i, at = h.getUint32(e + 20, true), z = img.subarray(at, at + h.getUint16(e + 24, true));
    expect(crc16(z)).toBe(h.getUint16(e + 28, true));
    return { name: String.fromCharCode(...img.subarray(e, e + 20)).replace(/\0+$/, ''), z, len: h.getUint16(e + 26, true) };
  });
}

describe('factory patches coded (layout 6)', () => {
  it('the TypeScript decoder gives back every factory patch and the edge cases, also in place in the FM-1\'s buffer', () => {
    expect(factory.length).toBeGreaterThan(0);
    for (const [name, bytes] of [...factory.map((p): [string, Uint8Array] => [p.name, p.bytes]), ...edges]) {
      const z = mcPack(bytes);
      expect(mcUnpack(z, bytes.length), name).toEqual(bytes);
      if (name !== 'noise') mcCheckInPlace(z, bytes, UNPACK_CAP);
    }
    expect(() => mcUnpack(mcPack(factory[0].bytes).subarray(0, 100), factory[0].bytes.length)).toThrow();
  });

  it('the firmware tier and the region hold every factory patch coded, as presets.h has it', () => {
    const bank = new Map(factory.map((p) => [p.name, p.bytes]));
    const all = [...records(tier), ...records(region)];
    expect(all.length).toBe(factory.length);
    for (const r of all) {
      expect(mcUnpack(r.z, r.len), r.name).toEqual(bank.get(r.name));
      mcCheckInPlace(r.z, bank.get(r.name)!, UNPACK_CAP);
    }
  });

  it('the coded patches are about a quarter smaller than LZ', () => {
    const lz = factory.reduce((n, p) => n + lzPack(p.bytes).length, 0);
    const mc = factory.reduce((n, p) => n + mcPack(p.bytes).length, 0);
    expect(mc).toBeLessThan(lz * 0.8);
  });

  it('the C decoder (mc_unpack.h, its constants these) decodes every image patch in place to presets.h\'s bytes, and stays in its buffers', () => {
    const h = readFileSync(new URL('../../firmware/src/mc_unpack.h', import.meta.url), 'utf8');
    expect(Number(/#define MC_FLAGS (\d+)u/.exec(h)?.[1])).toBe(MC_FLAGS);
    expect(Number(/#define MC_HASH (\d+)u/.exec(h)?.[1])).toBe(MC_HASH);
    const images = [...records(tier), ...records(region)];
    const cases = [...images.map((r) => ({ z: r.z, len: r.len })), ...edges.map(([, bytes]) => ({ z: mcPack(bytes), len: bytes.length }))];
    const source = `
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "mc_unpack.h"
${cases.map((c, i) => `static const uint8_t C_${i}[${Math.max(1, c.z.length)}] = {${c.z.length ? Array.from(c.z).join(',') : '0'}};`).join('\n')}
static const struct { const uint8_t *z; uint32_t n, len; } CASES[] = {
${cases.map((c, i) => `  {C_${i}, ${c.z.length}, ${c.len}},`).join('\n')}
};
/* decoded from a copy of exactly n bytes into exactly len bytes (heap: the sanitizer catches a step outside either) */
static int decode(const uint8_t *z, uint32_t n, uint32_t len, uint8_t **out)
{
    static mc_scratch_t s;
    uint8_t *src = malloc(n ? n : 1), *dst = malloc(len ? len : 1);
    int r;
    memcpy(src, z, n);
    r = mc_unpack(src, n, dst, len, &s);
    free(src);
    if (out) *out = dst; else free(dst);
    return r;
}
int main(void)
{
    static mc_scratch_t s;
    static uint8_t buf[${UNPACK_CAP}];
    uint32_t i, k, o;
    for (i = 0; i < sizeof CASES / sizeof CASES[0]; i++) {
        const uint8_t *z = CASES[i].z;
        uint32_t n = CASES[i].n, len = CASES[i].len;
        uint8_t *dst;
        if (decode(z, n, len, &dst)) { printf("FAIL\\n"); return 1; }
        for (o = 0; o < len; o++) printf("%02x", dst[o]);
        printf(" ");
        free(dst);
        if (i < ${images.length}u) {                                  /* an image's patch in place, as factory.c fc_patch */
            memcpy(buf + sizeof buf - n, z, n);
            printf("%d", mc_unpack(buf + sizeof buf - n, n, buf, len, &s) == 0 && !(decode(z, n, len, &dst) || memcmp(dst, buf, len)));
            free(dst);
        } else
            printf("1");
        printf("\\n");
        for (k = 0; k < n; k += k < 16u || k + 16u >= n ? 1u : 97u)  /* cut short: refused, never outside */
            if (decode(z, k, len, 0) != -1 && k + 4u < n) { printf("FAIL cut %u\\n", (unsigned)k); return 1; }
        for (k = 0; k < n && k < 32u; k++) {                         /* a flipped byte: any result, never outside */
            uint8_t *bad = malloc(n);
            memcpy(bad, z, n);
            bad[k] ^= 0xFFu;
            (void)decode(bad, n, len, 0);
            free(bad);
        }
    }
    return 0;
}
`;
    const dir = mkdtempSync(join(tmpdir(), 'fm1-mc-'));
    let lines: string[];
    try {
      const binary = join(dir, 'mc-test');
      execFileSync(process.env.CC ?? 'cc', ['-std=c99', '-Wall', '-Wextra', '-Werror', '-Wno-unused-function', '-g', '-fsanitize=address,undefined', '-fno-sanitize-recover=all',
        '-I', new URL('../../firmware/src', import.meta.url).pathname, '-x', 'c', '-', '-o', binary], { input: source, stdio: ['pipe', 'pipe', 'pipe'] });
      lines = execFileSync(binary, { encoding: 'utf8', maxBuffer: 64 << 20 }).trim().split('\n');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    const unhex = (s: string): Uint8Array => Uint8Array.from(s.match(/../g) ?? [], (x) => parseInt(x, 16));
    const bank = new Map(factory.map((p) => [p.name, p.bytes]));
    const want = [...images.map((r) => bank.get(r.name)!), ...edges.map(([, bytes]) => bytes)];
    expect(lines.map((l) => unhex(l.split(' ')[0]))).toEqual(want);
    expect(lines.map((l) => l.split(' ')[1])).toEqual(want.map(() => '1'));
  });
});
