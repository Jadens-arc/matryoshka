// SPDX-License-Identifier: GPL-3.0-only
// The reference levels of factory-rows.test.ts: src/factory-rows.ts's measurement run on another checkout's engine and
// factory patches (W, its web/ directory; default this one), written as JSON to stdout.
//   W=/path/to/v1.32.0-worktree/web npx vite-node scripts/factory-rows-ref.ts > src/factory-rows-1.32.json
import { keyPeaks, keyRows, patternPeaks, ROW_SR, type RowEngine } from '../src/factory-rows';

const W = process.env.W ?? new URL('..', import.meta.url).pathname;   // (chosen at run time: dynamic imports below)
const { Engine } = await import(`${W}/src/engine`);
const { FM1_PRESETS, factoryWithPatterns } = await import(`${W}/src/presets`);
const make = (): RowEngine => new Engine(ROW_SR);
const round = (x: number): number => Math.round(x * 1e4) / 1e4;
const keys: Record<string, Record<string, Record<number, number>>> = {};
const patterns: Record<string, Record<string, Record<number, number>>> = {};
for (const name of Object.keys(FM1_PRESETS)) {
  const p = FM1_PRESETS[name]();
  for (const { track, id, notes } of keyRows(p)) {
    const peaks = keyPeaks(make, p, id, notes);
    (keys[name] ??= {})[track ?? '-'] = Object.fromEntries(notes.map((n, k) => [n, round(peaks[k])]));
  }
  for (const { track, pattern, peak } of patternPeaks(make, factoryWithPatterns(name))) ((patterns[name] ??= {})[track] ??= {})[pattern] = round(peak);
}
process.stdout.write(JSON.stringify({ keys, patterns }, null, 1) + '\n');
