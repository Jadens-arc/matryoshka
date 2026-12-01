// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-3.0-only
// The shift (D-848, track.ts rotateNotes / rotateLocks, pattern-ops.ts rotatePattern): a track's pattern, or one drum row
// of it, a step left or right, wrapping round its length, P-locks with the whole pattern. The FM-1's side is
// firmware/test/patlink_test.c (the same patches shifted byte for byte, scripts/pattern-vectors.ts) and panel_test.c (SEQ
// held + ALGO / SELECT). The piano roll's arrows wrap the same way; the card's ◂ ▸ and solo buttons (D-849).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFS } from './modules';
import { addModule, emptyPatch } from './patch';
import { rotatePattern } from './pattern-ops';
import { PianoRoll } from './roll';
import { stepGrid } from './step-grid';
import { rotateLocks, rotateNotes, STEPS_MAX, type StepNote } from './track';

const n = (at: number, len: number, note: number, more: Partial<StepNote> = {}): StepNote => ({ at, len, note, vel: 100, ...more });

describe('rotateNotes', () => {
  it('wraps a note off the end to the first step and back, keeping its attributes', () => {
    const ns = [n(0, 1, 36, { cond: 9 }), n(15, 1, 38, { ratchet: 3, micro: -4 })];
    expect(rotateNotes(ns, 16, 1)).toEqual([n(0, 1, 38, { ratchet: 3, micro: -4 }), n(1, 1, 36, { cond: 9 })]);
    expect(rotateNotes(rotateNotes(ns, 16, 1), 16, -1)).toEqual(ns);
  });
  it('ties a note now crossing the end across the loop point, and unties one that no longer does', () => {
    expect(rotateNotes([n(14, 2, 40)], 16, 1)).toEqual([n(15, 2, 40, { wrap: true })]);
    expect(rotateNotes([n(15, 2, 40, { wrap: true })], 16, 1)).toEqual([n(0, 2, 40)]);
  });
  it('keeps a cut note at the length it sounded for, a drone a drone, notes past the length where they are', () => {
    expect(rotateNotes([n(12, 8, 40)], 16, -1)).toEqual([n(11, 4, 40)]);
    expect(rotateNotes([n(3, STEPS_MAX, 41, { wrap: true })], 16, -4)).toEqual([n(15, STEPS_MAX, 41, { wrap: true })]);
    expect(rotateNotes([n(20, 1, 42)], 16, 1)).toEqual([n(20, 1, 42)]);
  });
  it('moves only the given key (a drum row)', () => {
    expect(rotateNotes([n(0, 1, 36), n(0, 1, 38)], 16, 1, 38)).toEqual([n(0, 1, 36), n(1, 1, 38)]);
  });
  it('locks wrap with the notes; those past the length stay', () => {
    const l = (at: number) => ({ at, module: 9, param: 'value', value: at });
    expect(rotateLocks([l(15), l(2), l(30)], 16, 1)).toEqual([l(30), { ...l(0), value: 15 }, { ...l(3), value: 2 }].sort((a, b) => a.at - b.at));
  });
});

describe('rotatePattern', () => {
  const rig = () => {
    const p = emptyPatch('ROT');
    addModule(p, DEFS.fm1, 0, 0);
    const st = addModule(p, DEFS.steps, 0, 0);
    st.params.len = 8;
    const k = addModule(p, DEFS.const, 0, 0).id;
    st.notes = [n(0, 1, 36), n(7, 1, 38)];
    st.locks = [{ at: 7, module: k, param: 'value', value: 0.5 }];
    return { p, st, k };
  };
  it('pattern 1: the notes and P-locks a step later', () => {
    const { p, st, k } = rig();
    expect(rotatePattern(p, 0, st.id, 1)).toEqual({ len: 8 });
    expect(st.notes).toEqual([n(0, 1, 38), n(1, 1, 36)]);
    expect(st.locks).toEqual([{ at: 0, module: k, param: 'value', value: 0.5 }]);
  });
  it('a drum row: its notes only, the P-locks on their steps', () => {
    const { p, st, k } = rig();
    rotatePattern(p, 0, st.id, -1, 36);
    expect(st.notes).toEqual([n(7, 1, 36), n(7, 1, 38)]);
    expect(st.locks).toEqual([{ at: 7, module: k, param: 'value', value: 0.5 }]);
  });
  it('a pattern the track has not got: made from its pattern 1 first, which stays (D-542)', () => {
    const { p, st } = rig();
    rotatePattern(p, 2, st.id, 1);
    expect(st.notes).toEqual([n(0, 1, 36), n(7, 1, 38)]);
    expect(st.patterns?.[1]?.notes).toEqual([n(0, 1, 38), n(1, 1, 36)]);
    expect(st.patterns?.[1]?.locks?.[0].at).toBe(0);
  });
});

describe('the editor', () => {
  beforeEach(() => { vi.stubGlobal('ResizeObserver', class { observe() {} }); vi.useFakeTimers(); });
  afterEach(() => { vi.runAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); document.body.innerHTML = ''; });
  const roll = (notes: StepNote[], rotate?: (d: number) => void) => {
    const st = addModule(emptyPatch('roll'), DEFS.steps, 0, 0);
    st.params.len = 16;
    st.notes = notes;
    const r = new PianoRoll({
      track: () => st, label: () => 'track', plays: () => [], drums: () => null,
      notes: (x) => { st.notes = x; }, begin: () => () => {}, len: () => {}, ...(rotate ? { rotate } : {}),
      play: () => {}, arm: () => {}, armed: () => false, rec: () => {}, recording: () => false, close: () => {},
    });
    document.body.append(r.el);
    return { r, st };
  };
  it('the roll: right on the last step wraps the selection to the first; every note selected shifts the pattern', () => {
    const turned: number[] = [];
    const { r, st } = roll([n(15, 1, 60), n(3, 1, 62)], (d) => turned.push(d));
    r.key('a', false, true);
    r.key('ArrowRight', false, false);
    expect(turned).toEqual([1]);
    const one = roll([n(15, 1, 60), n(3, 1, 62)]);
    one.r.key('a', false, true);
    one.r.key('ArrowRight', false, false);
    expect(one.st.notes).toEqual([n(0, 1, 60), n(4, 1, 62)]);
    expect(st.notes).toEqual([n(15, 1, 60), n(3, 1, 62)]);   // (left to the editor's rotate: the roll wrote nothing itself)
  });
  it("the card: solo and ◂ ▸ call the track's solo and shift; soloed lights solo", () => {
    const m = addModule(emptyPatch('card'), DEFS.steps, 0, 0);
    m.params.len = 16;
    const did: string[] = [];
    const g = stepGrid(m, 0, {
      notes: () => {}, begin: () => () => {}, name: () => {}, mute: () => {}, solo: () => did.push('solo'), rotate: (d) => did.push(`shift ${d}`),
      fill: () => {}, arm: () => {}, armed: () => false, rec: () => {}, recording: () => false, roll: () => {}, lockRows: () => [], locks: () => {},
    });
    document.body.append(g.el);
    g.el.querySelector<HTMLButtonElement>('.steps-solo')!.click();
    for (const b of g.el.querySelectorAll<HTMLButtonElement>('.steps-shift')) b.click();
    expect(did).toEqual(['solo', 'shift -1', 'shift 1']);
    g.show(-1, false, true);
    expect(g.el.querySelector('.steps-solo')!.classList.contains('on')).toBe(true);
  });
});
