// SPDX-License-Identifier: GPL-3.0-only
// Library > Samples' points on the waveform (docs/ledger/samples.md D-1615), without the page: moving one keeps their
// order, snapping one to a zero crossing, nudging one from the keyboard, and the grab handles drawn for them and found
// under the pointer. Frames are the whole audio's (SampleEdit's); x and y are CSS pixels across the waveform.
import { snapZero, type SampleEdit } from './sample-edit';

/** the points the waveform places, in the order of its Place buttons */
export const MARKS = ['from', 'start', 'loopStart', 'loopEnd', 'release', 'to'] as const;
export type Mark = (typeof MARKS)[number];
export type MarkPoints = Pick<SampleEdit, Mark>;

export const MARK_TEXT: Record<Mark, string> = { from: 'Trim start', start: 'Start', loopStart: 'Loop start', loopEnd: 'Loop end', release: 'Release', to: 'Trim end' };
/** the points snapped to a zero crossing (the trims cut where they are) */
export const SNAPPED: ReadonlySet<Mark> = new Set(['start', 'loopStart', 'loopEnd', 'release']);

/** the points the waveform shows: the loop's only with the loop on, release only with the release on */
export const shownMarks = (e: Pick<SampleEdit, 'loop' | 'releaseOn'>): Mark[] =>
  MARKS.filter((m) => (m !== 'loopStart' && m !== 'loopEnd') || e.loop).filter((m) => m !== 'release' || e.releaseOn);

/** the chain the points keep, and the frames each keeps from the next: from <= start <= loopStart < loopEnd <= to */
const CHAIN = ['from', 'start', 'loopStart', 'loopEnd', 'to'] as const;
const GAP = [0, 0, 1, 0];
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/** the points of audio `n` frames long in order: 0 <= from < to <= n, the chain held between the trims, release within */
export function orderPoints(p: MarkPoints, n: number): MarkPoints {
  const c = CHAIN.map((m) => Math.round(p[m]));
  c[0] = clamp(c[0], 0, Math.max(0, n - 1));
  c[4] = clamp(c[4], c[0] + 1, Math.max(c[0] + 1, n));
  for (let j = 1; j < 4; j++) c[j] = Math.max(c[j], c[j - 1] + GAP[j - 1]);
  for (let j = 3; j >= 1; j--) c[j] = Math.min(c[j], c[j + 1] - GAP[j]);
  return { from: c[0], start: c[1], loopStart: c[2], loopEnd: c[3], to: c[4], release: clamp(Math.round(p.release), c[0], c[4]) };
}

/** `m` moved to `frame` (a new set of points; `p` as it was): the trims stop at each other and the edges, the others
 *  stop at the trims; a point moved past its neighbours in the chain pushes them along, so moving it back from the same
 *  `p` (as a drag does, from where it started) leaves them where they were */
export function moveMark(p: MarkPoints, n: number, m: Mark, frame: number): MarkPoints {
  const q = orderPoints(p, n), f = Math.round(frame);
  if (m === 'release') return { ...q, release: clamp(f, q.from, q.to) };
  const c = CHAIN.map((k) => q[k]), k = CHAIN.indexOf(m);
  const before = GAP.slice(0, k).reduce((a, g) => a + g, 0), after = GAP.slice(k).reduce((a, g) => a + g, 0);
  c[k] = k === 0 ? clamp(f, 0, c[4] - 1) : k === 4 ? clamp(f, c[0] + 1, n) : clamp(f, c[0] + before, c[4] - after);
  for (let j = Math.max(1, k + 1); j < 4; j++) c[j] = Math.max(c[j], c[j - 1] + GAP[j - 1]);
  for (let j = Math.min(3, k - 1); j >= 1; j--) c[j] = Math.min(c[j], c[j + 1] - GAP[j]);
  return { from: c[0], start: c[1], loopStart: c[2], loopEnd: c[3], to: c[4], release: clamp(q.release, c[0], c[4]) };
}

/** `frame` for point `m` with snapping on: a snapped point at the nearest upward zero crossing within `radius`, except at
 *  or past either edge, where it stays on the edge (so a point can always go to the first or the last frame) */
export function snapMark(pcm: ArrayLike<number>, m: Mark, frame: number, radius = 400): number {
  const f = Math.round(frame);
  if (!SNAPPED.has(m) || f <= 0 || f >= pcm.length) return clamp(f, 0, pcm.length);
  return snapZero(pcm, f, radius);
}

/** the frames snapping looks through: 400, or fewer when 400 frames span more than `px` pixels, so a snapped point never
 *  jumps far from the pointer on a short sound */
export const snapRadius = (framesPerPx: number, px = 8): number => Math.max(1, Math.min(400, Math.round(framesPerPx * px)));

/** the first upward zero crossing past `at` going `dir` (+1 later, -1 earlier), taken as snapZero takes one (the frame of
 *  the two nearer zero); null when there is none before the edge */
export function nextZero(pcm: ArrayLike<number>, at: number, dir: 1 | -1): number | null {
  for (let i = dir > 0 ? Math.max(1, at + 1) : Math.min(pcm.length - 1, at); i >= 1 && i < pcm.length; i += dir) {
    if (!(pcm[i - 1] < 0 && pcm[i] >= 0)) continue;
    const z = Math.abs(pcm[i - 1]) < Math.abs(pcm[i]) ? i - 1 : i;
    if (dir > 0 ? z > at : z < at) return z;
  }
  return null;
}

/** a key on the waveform: an arrow nudges the chosen point, Home and End send it as far as it goes */
export interface MarkKey { key: string; shiftKey: boolean; altKey: boolean }

/** what `k` does to point `m` (null: not a key for it). An arrow moves it one pixel's frames (Shift: ten pixels'), or
 *  with snapping on to the next upward zero crossing that way (Shift: the first past ten pixels); Alt moves it one frame,
 *  never snapped. Home and End take it to the start and the end of the audio, as far as its neighbours let it */
export function keyMove(p: MarkPoints, pcm: ArrayLike<number>, m: Mark, k: MarkKey, framesPerPx: number, snap: boolean): MarkPoints | null {
  const n = pcm.length;
  if (k.key === 'Home') return moveMark(p, n, m, 0);
  if (k.key === 'End') return moveMark(p, n, m, n);
  const dir = k.key === 'ArrowRight' ? 1 : k.key === 'ArrowLeft' ? -1 : 0;
  if (!dir) return null;
  const at = p[m], px = Math.max(1, framesPerPx) * (k.shiftKey ? 10 : 1);
  if (k.altKey) return moveMark(p, n, m, at + dir);
  if (!snap || !SNAPPED.has(m)) return moveMark(p, n, m, at + dir * Math.round(px));
  const z = nextZero(pcm, k.shiftKey ? at + dir * (Math.round(px) - 1) : at, dir);
  return moveMark(p, n, m, z ?? (dir > 0 ? n : 0));
}

// ------------------------------------------------------------------ the grab handles

/** a handle's tab: TAB_W wide, TAB_H high, in a lane along the top or the bottom of the waveform */
export const TAB_W = 22, TAB_H = 16;
/** each point's lane (top: 0 and 1 from the top, bottom: 0 and 1 from the bottom) and the side its tab hangs on (+1 to the
 *  right of its line, -1 to the left), so points that meet (a trim and the start at the first frame, loop end, release
 *  and the end trim at the last) still each have a tab of their own */
const LANE: Record<Mark, { top: boolean; lane: number; side: 1 | -1 }> = {
  start: { top: true, lane: 0, side: 1 },
  loopStart: { top: true, lane: 1, side: 1 },
  loopEnd: { top: true, lane: 1, side: -1 },
  from: { top: false, lane: 0, side: 1 },
  to: { top: false, lane: 0, side: -1 },
  release: { top: false, lane: 1, side: 1 },
};
export const TAB_LABEL: Record<Mark, string> = { from: '[', start: 'S', loopStart: 'LS', loopEnd: 'LE', release: 'R', to: ']' };

/** a point's line and tab on a waveform `width` by `height` */
export interface Handle { mark: Mark; x: number; tabX: number; tabY: number }

/** the handles of the `shown` points of audio `n` frames long. A tab that would hang past either edge hangs on the
 *  other side of its line, so a point on the first or the last frame keeps its whole tab on the waveform */
export function layoutHandles(p: MarkPoints, n: number, shown: readonly Mark[], width: number, height: number): Handle[] {
  return shown.map((mark) => {
    const x = n > 0 ? (clamp(p[mark], 0, n) / n) * width : 0, l = LANE[mark];
    let side = l.side;
    if (side > 0 && x + TAB_W > width) side = -1;
    if (side < 0 && x - TAB_W < 0) side = 1;
    return { mark, x, tabX: side > 0 ? x : x - TAB_W, tabY: l.top ? l.lane * TAB_H : height - (l.lane + 1) * TAB_H };
  });
}

/** the point under (x, y): the one whose tab or line is nearest, within `slop` pixels. Of points as near, `prefer` (the
 *  chosen point) if it is one of them, else the one whose tab is nearest up or down. null when none is that near */
export function hitMark(handles: readonly Handle[], x: number, y: number, slop: number, prefer?: Mark): Mark | null {
  let best: { mark: Mark; d: number; dy: number } | null = null;
  for (const h of handles) {
    const dx = x < h.tabX ? h.tabX - x : x > h.tabX + TAB_W ? x - (h.tabX + TAB_W) : 0;
    const dy = y < h.tabY ? h.tabY - y : y > h.tabY + TAB_H ? y - (h.tabY + TAB_H) : 0;
    const d = Math.min(Math.hypot(dx, dy), Math.abs(x - h.x));
    if (d > slop) continue;
    const better = !best || d < best.d - 0.5 || (Math.abs(d - best.d) <= 0.5 &&
      (h.mark === prefer ? best.mark !== prefer : best.mark !== prefer && dy < best.dy));
    if (better) best = { mark: h.mark, d, dy };
  }
  return best?.mark ?? null;
}
