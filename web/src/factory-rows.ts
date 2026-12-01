// SPDX-License-Identifier: GPL-3.0-only
// Every row of every factory patch, heard (factory-rows.test.ts): each Drum map row Main's keys reach, played with nothing
// armed and with each Steps track armed that plays it (the SEQ page arms the track it shows), and each track's patterns
// alone. The levels of v1.32.0 (factory-rows-1.32.json) come from the same measurement run on v1.32.0's engine and patches
// (scripts/factory-rows-ref.ts), so the test's bar is "every row audible, at 1.32's level or better".
import type { Patch } from './patch';

/** what plays notes into a patch: the engines' common surface (engine.ts Engine, and v1.32.0's) */
export interface RowEngine {
  load(p: Patch): void;
  arm(devices: string[] | null): void;
  transport(on: boolean): void;
  setPattern(k: number): void;
  noteOn(note: number, velocity?: number, ch?: number): void;
  noteOff(note: number, ch?: number): void;
  render(l: Float32Array, r: Float32Array): void;
}

export const ROW_SR = 48000;
/** a hit's velocity and how long a key is held, then let go, seconds */
const VEL = 100 / 127, HOLD = 0.25, TAIL = 0.25;
/** how long a pattern plays, seconds (a 16-step pattern at 120 BPM) */
const PASS = 2;

/** the keys Main's keys play through each Steps track they reach: the notes of the rows (a gate cabled) of the Drum maps
 *  the track plays, else C4; first `track` null: nothing armed, every such note (C4 on a patch with none) */
export function keyRows(p: Patch): { track: string | null; id: number | null; notes: number[] }[] {
  const main = p.modules.find((m) => m.type === 'fm1');
  const fed = (from: number, port: string, to: number): boolean => p.cables.some((c) => c.from.module === from && c.from.port === port && c.to.module === to && c.to.port === 'keys');
  const rows = (src: number, port: string): number[] =>
    p.modules.filter((m) => m.type === 'drummap' && fed(src, port, m.id)).flatMap((m) =>
      Array.from({ length: 8 }, (_, r) => r).filter((r) => p.cables.some((c) => c.from.module === m.id && c.from.port === `g${r + 1}`)).map((r) => m.params[`n${r + 1}`]));
  const tracks = main ? p.modules.filter((m) => m.type === 'steps' && fed(main.id, 'keys', m.id) && p.cables.some((c) => c.from.module === m.id && c.from.port === 'keys')) : [];
  const out = tracks.map((t) => {
    const notes = rows(t.id, 'keys');
    return { track: t.name ?? `steps ${t.id}`, id: t.id, notes: notes.length ? [...new Set(notes)] : [60] };
  });
  const all = [...new Set([...(main ? rows(main.id, 'keys') : []), ...out.flatMap((t) => t.notes)])].sort((a, b) => a - b);
  return [{ track: null, id: null, notes: all.length ? all : [60] }, ...out];
}

const peakOf = (l: Float32Array, r: Float32Array): number => {
  let m = 0;
  for (let i = 0; i < l.length; i++) m = Math.max(m, Math.abs(l[i]), Math.abs(r[i]));
  return m;
};

/** each note's peak while held, with the track `id` armed (null: nothing armed), transport stopped */
export function keyPeaks(make: () => RowEngine, p: Patch, id: number | null, notes: readonly number[]): number[] {
  const e = make();
  e.load(p);
  e.arm(id === null ? null : [`m${id}`]);
  return notes.map((n) => {
    const l = new Float32Array(Math.round(ROW_SR * HOLD)), r = new Float32Array(l.length);
    e.noteOn(n, VEL, 1);
    e.render(l, r);
    e.noteOff(n, 1);
    const l2 = new Float32Array(Math.round(ROW_SR * TAIL)), r2 = new Float32Array(l2.length);
    e.render(l2, r2);
    return peakOf(l, r);
  });
}

/** the patterns of each Steps track that plays something (a keys cable out), each played alone (the other tracks'
 *  notes cleared) for a pass from the transport's start: its peak by pattern number (1-based) */
export function patternPeaks(make: () => RowEngine, p: Patch): { track: string; pattern: number; peak: number }[] {
  const tracks = p.modules.filter((m) => m.type === 'steps' && p.cables.some((c) => c.from.module === m.id && c.from.port === 'keys'));
  return tracks.flatMap((t) => {
    const has = [!!t.notes?.length, ...(t.patterns ?? []).map((x) => !!x?.notes?.length)];
    return has.flatMap((on, k) => {
      if (!on) return [];
      const q: Patch = structuredClone(p);
      for (const m of q.modules) if (m.type === 'steps' && m.id !== t.id) { m.notes = []; delete m.patterns; }
      const e = make();
      e.load(q);
      e.setPattern(k);
      e.transport(true);
      const l = new Float32Array(ROW_SR * PASS), r = new Float32Array(l.length);
      e.render(l, r);
      return [{ track: t.name ?? `steps ${t.id}`, pattern: k + 1, peak: peakOf(l, r) }];
    });
  });
}
