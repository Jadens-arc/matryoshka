// SPDX-License-Identifier: GPL-3.0-only
// The factory patches' coder from layout 6 on (factory-region.ts; firmware/src/mc_unpack.h decodes it and describes the
// format): a match model and an order-0 byte tree over the boot logo's binary range coder (tools/gen_splash.py,
// firmware/src/splash.c). mcPack codes, mcUnpack is the same decoder as mc_unpack.h, mcCheckInPlace proves the FM-1
// decodes one in place.

export const MC_FLAGS = 8;                  // the match flag's probabilities, by how long the match has held (0..7)
export const MC_NP = MC_FLAGS + 255;        // and the byte tree's 255 nodes
export const MC_HASH = 512;                 // the last two bytes' hash: the position after where they were last

/** the hash of the two bytes a, b (mc_unpack.h MC_HASH_OF) */
const hash = (a: number, b: number): number => Math.imul(a << 8 | b, 0x9e3779b1) >>> 23;

/** the model both sides walk over out[0..len): each bit as (probability index, the encoder's bit) through `bit`, which
 *  returns the bit (the encoder its own, the decoder the one it decoded); `put` before each byte is written */
function walk(out: Uint8Array, len: number, bit: (i: number, b: number) => number, put?: (o: number) => void): void {
  const at = new Uint16Array(MC_HASH);
  let mp = 0, ml = 0;
  for (let o = 0; o < len; o++) {
    let b = -1;
    if (mp) {
      if (!bit(ml < MC_FLAGS - 1 ? ml : MC_FLAGS - 1, out[o] !== out[mp] ? 1 : 0)) { b = out[mp++]; ml++; } else mp = ml = 0;
    }
    if (b < 0) {
      let node = 1;
      while (node < 256) node = node * 2 + bit(MC_FLAGS - 1 + node, out[o] >> (Math.clz32(node) - 24) & 1);
      b = node - 256;
    }
    put?.(o);
    out[o] = b;
    if (o) {
      const h = hash(out[o - 1], b), q = at[h];
      if (!mp && q && out[q - 1] === b && out[q - 2] === out[o - 1]) { mp = q; ml = 0; }
      at[h] = o + 1;
    }
  }
}

/** an adaptive probability (splash.c splash_bit): p << 4 | its shift, the shift rising from 1 to 4 */
function update(p: Uint16Array, i: number, bit: number): void {
  const v = p[i], n = v & 15;
  const q = bit ? (v >> 4) - ((v >> 4) >> n) : (v >> 4) + ((4096 - (v >> 4)) >> n);
  p[i] = q << 4 | (n < 4 ? n + 1 : 4);
}

/** bytes coded for mc_unpack.h (their length is kept beside them) */
export function mcPack(src: Uint8Array): Uint8Array {
  if (src.length > 0xffff) throw new Error('mcPack: over 64 KB');
  const p = new Uint16Array(MC_NP).fill(0x8001), out: number[] = [];
  let low = 0, range = 0xffffffff, cache = 0, csize = 1;   // (LZMA's range encoder: low's 33rd bit is the carry)
  const shift = (): void => {
    if (low < 0xff000000 || low >= 0x100000000) {
      const carry = low >= 0x100000000 ? 1 : 0;
      let t = cache;
      do { out.push((t + carry) & 255); t = 255; } while (--csize);
      cache = Math.floor(low / 0x1000000) & 255;
    }
    csize++;
    low = (low % 0x1000000) * 256;
  };
  walk(Uint8Array.from(src), src.length, (i, b) => {
    const bound = (range >>> 12) * (p[i] >> 4);
    if (b) { low += bound; range -= bound; } else range = bound;
    update(p, i, b);
    while (range < 0x1000000) { range = (range * 256) >>> 0; shift(); }
    return b;
  });
  for (let k = 0; k < 5; k++) shift();
  if (out[0] !== 0) throw new Error('mcPack: the range coder\'s first byte is not 0');
  return Uint8Array.from(out.slice(1));
}

/** len bytes decoded into dst[0..len): the input z, or with `from` >= 0 dst[from..from + z.length) (decoding in place:
 *  throws when a byte lands on input not yet read); throws when the decoder reads past the input (mc_unpack.h's -1) */
function decode(z: Uint8Array, len: number, dst: Uint8Array, from: number): void {
  const p = new Uint16Array(MC_NP).fill(0x8001);
  let at = 0, range = 0xffffffff, code = 0;
  const next = (): number => {
    if (at >= z.length) throw new Error('coded patch cut short');
    return from < 0 ? z[at++] : dst[from + at++];
  };
  for (let k = 0; k < 4; k++) code = (code * 256 + next()) >>> 0;
  walk(dst, len, (i) => {
    const bound = (range >>> 12) * (p[i] >> 4), b = code >= bound ? 1 : 0;
    if (b) { code -= bound; range -= bound; } else range = bound;
    update(p, i, b);
    while (range < 0x1000000) { range = (range * 256) >>> 0; code = (code * 256 + next()) >>> 0; }
    return b;
  }, from < 0 ? undefined : (o) => {
    if (o >= from + at && o < from + z.length) throw new Error(`decoding in place overruns at ${o}`);
  });
}

/** what mcPack coded, back (len: the original's length) */
export function mcUnpack(z: Uint8Array, len: number): Uint8Array {
  const out = new Uint8Array(len);
  decode(z, len, out, -1);
  return out;
}

/** throws unless z decodes to `want` in place in a buffer of cap bytes with the coded bytes at its end, as factory.c
 *  fc_patch does: no byte written before the decoder has read the input byte it lands on */
export function mcCheckInPlace(z: Uint8Array, want: Uint8Array, cap: number): void {
  if (z.length > cap || want.length > cap) throw new Error(`coded ${z.length} / ${want.length} bytes, over ${cap}`);
  const buf = new Uint8Array(cap);
  buf.set(z, cap - z.length);
  decode(z, want.length, buf, cap - z.length);
  for (let i = 0; i < want.length; i++) if (buf[i] !== want[i]) throw new Error(`decoding in place differs at byte ${i}`);
}
