// SPDX-License-Identifier: GPL-3.0-only
// Library > Samples' points on the waveform (src/sample-marks.ts, docs/ledger/samples.md D-1615).
import { describe, expect, it } from 'vitest';
import { snapZero } from './sample-edit';
import { hitMark, keyMove, layoutHandles, moveMark, nextZero, orderPoints, shownMarks, snapMark, snapRadius, TAB_H, TAB_W, type MarkPoints } from './sample-marks';

const N = 1000;
const P: MarkPoints = { from: 100, start: 200, loopStart: 400, loopEnd: 600, release: 700, to: 900 };
/** a square wave of period 40 frames: up through zero at 20, 60, 100, ... */
const square = Int16Array.from({ length: N }, (_, i) => (i % 40 < 20 ? -1000 : 1000));
const ordered = (p: MarkPoints, n = N): boolean =>
  0 <= p.from && p.from <= p.start && p.start <= p.loopStart && p.loopStart < p.loopEnd && p.loopEnd <= p.to && p.to <= n &&
  p.from < p.to && p.from <= p.release && p.release <= p.to;

describe('moving a point', () => {
  it('moves it and nothing else while it stays between its neighbours', () => {
    expect(moveMark(P, N, 'start', 250)).toEqual({ ...P, start: 250 });
    expect(moveMark(P, N, 'release', 300)).toEqual({ ...P, release: 300 });
    expect(moveMark(P, N, 'to', 950)).toEqual({ ...P, to: 950 });
  });

  it('takes the trims to the first and the last frame, and the others to the trims, but no further', () => {
    expect(moveMark(P, N, 'from', -50).from).toBe(0);
    expect(moveMark(P, N, 'to', N + 50).to).toBe(N);
    expect(moveMark(P, N, 'start', -50).start).toBe(P.from);
    expect(moveMark(P, N, 'loopEnd', N + 50).loopEnd).toBe(P.to);
    expect(moveMark(P, N, 'release', N + 50).release).toBe(P.to);
    expect(moveMark(P, N, 'release', -50).release).toBe(P.from);
  });

  it('stops the trims a frame short of each other, pushing what lies between', () => {
    const a = moveMark(P, N, 'from', 2000);
    expect(a).toEqual({ from: 899, start: 899, loopStart: 899, loopEnd: 900, release: 899, to: 900 });
    const b = moveMark(P, N, 'to', -10);
    expect(b).toEqual({ from: 100, start: 100, loopStart: 100, loopEnd: 101, release: 101, to: 101 });
    expect(ordered(a) && ordered(b)).toBe(true);
  });

  it('pushes the points it passes and keeps loop end a frame past loop start', () => {
    expect(moveMark(P, N, 'start', 650)).toEqual({ ...P, start: 650, loopStart: 650, loopEnd: 651 });
    expect(moveMark(P, N, 'loopEnd', 150)).toEqual({ ...P, start: 149, loopStart: 149, loopEnd: 150 });
    expect(moveMark(P, N, 'loopStart', 899)).toEqual({ ...P, loopStart: 899, loopEnd: 900 });
  });

  it('leaves the points it pushed where they were when a drag goes back (it moves from where the drag started)', () => {
    const there = moveMark(P, N, 'loopStart', 800);
    expect(there.loopEnd).toBe(801);
    expect(moveMark(P, N, 'loopStart', 450)).toEqual({ ...P, loopStart: 450 });
  });

  it('keeps the order whatever it is asked, on a sound of any length', () => {
    let seed = 7;
    const rnd = (k: number): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % k);
    for (let t = 0; t < 2000; t++) {
      const n = 2 + rnd(50), m = (['from', 'start', 'loopStart', 'loopEnd', 'release', 'to'] as const)[rnd(6)];
      const p = orderPoints({ from: rnd(n), start: rnd(n), loopStart: rnd(n), loopEnd: rnd(n + 1), release: rnd(n + 1), to: rnd(n + 1) }, n);
      expect(ordered(p, n)).toBe(true);
      expect(ordered(moveMark(p, n, m, rnd(n + 20) - 10), n)).toBe(true);
    }
  });
});

describe('snapping', () => {
  it('snaps start, loop and release to a zero crossing, the trims not', () => {
    expect(snapMark(square, 'loopStart', 57)).toBe(snapZero(square, 57));
    expect(snapMark(square, 'loopStart', 57) % 40).toBe(20);
    expect(snapMark(square, 'from', 57)).toBe(57);
  });

  it('leaves a point at or past the first or the last frame on that edge', () => {
    expect(snapMark(square, 'start', 0)).toBe(0);
    expect(snapMark(square, 'start', -30)).toBe(0);
    expect(snapMark(square, 'loopEnd', N)).toBe(N);
    expect(snapMark(square, 'release', N + 30)).toBe(N);
  });

  it('looks no further than a few pixels on a short sound', () => {
    expect(snapRadius(100)).toBe(400);
    expect(snapRadius(2)).toBe(16);
    expect(snapRadius(0.1)).toBe(1);
  });

  it('finds the next upward crossing either way, past the frame it starts from', () => {
    expect(nextZero(square, 20, 1)).toBe(60);
    expect(nextZero(square, 21, 1)).toBe(60);
    expect(nextZero(square, 60, -1)).toBe(20);
    expect(nextZero(square, 20, -1)).toBeNull();
    expect(nextZero(square, 980, 1)).toBeNull();
  });
});

describe('the keyboard', () => {
  const key = (k: string, shiftKey = false, altKey = false) => ({ key: k, shiftKey, altKey });

  it('nudges by a pixel’s frames, ten with Shift, one frame with Alt', () => {
    expect(keyMove(P, square, 'start', key('ArrowRight'), 3.4, false)?.start).toBe(203);
    expect(keyMove(P, square, 'start', key('ArrowLeft', true), 3.4, false)?.start).toBe(166);
    expect(keyMove(P, square, 'start', key('ArrowLeft', false, true), 3.4, true)?.start).toBe(199);
    expect(keyMove(P, square, 'from', key('ArrowRight'), 0.2, false)?.from).toBe(101);
  });

  it('with snapping on, goes to the next zero crossing (with Shift, the first past ten pixels)', () => {
    const p = { ...P, loopStart: 420 };
    expect(keyMove(p, square, 'loopStart', key('ArrowRight'), 1, true)?.loopStart).toBe(460);
    expect(keyMove(p, square, 'loopStart', key('ArrowLeft'), 1, true)?.loopStart).toBe(380);
    expect(keyMove(p, square, 'loopStart', key('ArrowRight', true), 5, true)?.loopStart).toBe(500);
    expect(keyMove(p, square, 'from', key('ArrowRight'), 1, true)?.from).toBe(101);
  });

  it('sends a point as far as it goes with Home and End, and ignores other keys', () => {
    expect(keyMove(P, square, 'from', key('Home'), 1, true)?.from).toBe(0);
    expect(keyMove(P, square, 'to', key('End'), 1, true)?.to).toBe(N);
    expect(keyMove(P, square, 'loopEnd', key('End'), 1, true)?.loopEnd).toBe(P.to);
    expect(keyMove(P, square, 'start', key('a'), 1, true)).toBeNull();
  });

  it('walks a point off a crossing-less end to the edge', () => {
    expect(keyMove({ ...P, to: N, release: 990 }, square, 'release', key('ArrowRight'), 1, true)?.release).toBe(N);
  });
});

describe('the handles', () => {
  const W = 500, H = 140;
  const all = shownMarks({ loop: true, releaseOn: true });

  it('shows the loop’s points with the loop on and release with the release on', () => {
    expect(shownMarks({ loop: false, releaseOn: false })).toEqual(['from', 'start', 'to']);
    expect(all).toEqual(['from', 'start', 'loopStart', 'loopEnd', 'release', 'to']);
  });

  it('keeps every tab on the waveform, points on the first and the last frame too', () => {
    const p = { from: 0, start: 0, loopStart: 0, loopEnd: N, release: N, to: N };
    for (const h of layoutHandles(p, N, all, W, H)) {
      expect(h.tabX).toBeGreaterThanOrEqual(0);
      expect(h.tabX + TAB_W).toBeLessThanOrEqual(W);
      expect(h.tabY).toBeGreaterThanOrEqual(0);
      expect(h.tabY + TAB_H).toBeLessThanOrEqual(H);
    }
  });

  it('finds each point by its tab even where they all meet at an edge', () => {
    const p = { from: 0, start: 0, loopStart: 0, loopEnd: N, release: N, to: N }, hs = layoutHandles(p, N, all, W, H);
    for (const h of hs) expect(hitMark(hs, h.tabX + TAB_W / 2, h.tabY + TAB_H / 2, 10)).toBe(h.mark);
  });

  it('finds a point by its line within the slop, the chosen one first where lines meet', () => {
    const hs = layoutHandles(P, N, all, W, H);
    expect(hitMark(hs, 0.2 * W + 7, H / 2, 10)).toBe('start');
    expect(hitMark(hs, 0.2 * W + 14, H / 2, 10)).toBeNull();
    expect(hitMark(hs, 0.2 * W + 14, H / 2, 18)).toBe('start');
    const edge = layoutHandles({ ...P, from: 0, start: 0 }, N, all, W, H);
    expect(hitMark(edge, 2, H / 2, 10, 'from')).toBe('from');
    expect(hitMark(edge, 2, H / 2, 10, 'start')).toBe('start');
    expect(hitMark(edge, 2, H - 4, 10)).toBe('from');
    expect(hitMark(edge, 2, 4, 10)).toBe('start');
  });

  it('finds a point on the last frame from inside the waveform', () => {
    const hs = layoutHandles({ ...P, to: N, release: N }, N, all, W, H);
    expect(hitMark(hs, W - 3, H / 2, 10, 'to')).toBe('to');
    expect(hitMark(hs, W - 3, H - TAB_H - 4, 10)).toBe('release');
  });
});
