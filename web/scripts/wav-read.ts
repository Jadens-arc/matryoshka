// SPDX-License-Identifier: GPL-3.0-only
// A PCM WAV file's channels as -1..1, for the scripts that make the bundled samples (bundle-grand-piano.ts,
// bundle-trumpet.ts) from their CC0 sources.

/** a PCM WAV's channels as -1..1 (16-, 24- or 32-bit integer), and its rate */
export function readWav(b: Buffer): { rate: number; channels: Float32Array[] } {
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') throw new Error('not a WAV file');
  let at = 12, fmt: { ch: number; rate: number; bits: number } | null = null;
  while (at + 8 <= b.length) {
    const id = b.toString('ascii', at, at + 4), len = b.readUInt32LE(at + 4), body = at + 8;
    if (id === 'fmt ') fmt = { ch: b.readUInt16LE(body + 2), rate: b.readUInt32LE(body + 4), bits: b.readUInt16LE(body + 14) };
    if (id === 'data' && fmt) {
      const bytes = fmt.bits / 8, n = Math.floor(len / (bytes * fmt.ch));
      const channels = Array.from({ length: fmt.ch }, () => new Float32Array(n));
      for (let i = 0; i < n; i++)
        for (let c = 0; c < fmt.ch; c++) {
          const o = body + (i * fmt.ch + c) * bytes;
          channels[c][i] = bytes === 2 ? b.readInt16LE(o) / 32768 : bytes === 3 ? b.readIntLE(o, 3) / 8388608 : b.readInt32LE(o) / 2147483648;
        }
      return { rate: fmt.rate, channels };
    }
    at = body + len + (len & 1);
  }
  throw new Error('no fmt and data chunks');
}
