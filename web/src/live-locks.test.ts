// SPDX-License-Identifier: GPL-3.0-only
// Live P-lock recording (#519 Q2, live-locks.ts): a sweep's writes, the normal value and the erase, a pattern the track
// has not got, and the caps that refuse a lock without changing anything. The FM-1's copy: panel_test (controls_test.h
// rec-lock, rec-erase; plock_test.h).
import { describe, expect, it } from 'vitest';
import { DEFS } from './modules';
import { addModule, emptyPatch, type ModuleInst, type Patch } from './patch';
import { liveLock, lockRefusal, playedLocks, type LiveLock } from './live-locks';
import { LOCK_TARGETS_MAX, PATCH_LOCKS_MAX } from './locks';
import { LOCKS_MAX, type StepLock } from './track';

function rig(): { p: Patch; st: ModuleInst; k: ModuleInst } {
  const p = emptyPatch('live locks');
  addModule(p, DEFS.fm1, 0, 0);
  const st = addModule(p, DEFS.steps, 0, 0);
  const k = addModule(p, DEFS.const, 0, 0);
  k.params.value = 0.5;
  return { p, st, k };
}
const write = (p: Patch, st: ModuleInst, pat: number, at: number, module: number, value: number | null, normal = 0.5): LiveLock => {
  const r = liveLock(p, st, pat, at, module, 'value', value, normal);
  if (r && 'locks' in r) {
    if (pat === 0) st.locks = r.locks;
    else {
      st.patterns ??= [];
      st.patterns[pat - 1] = { ...(st.patterns[pat - 1] ?? {}), locks: r.locks };
    }
  }
  return r;
};

describe('live P-lock recording (#519 Q2)', () => {
  it('a sweep locks each step it reaches; the same step again takes the new value', () => {
    const { p, st, k } = rig();
    write(p, st, 0, 0, k.id, 0.6);
    write(p, st, 0, 1, k.id, 0.7);
    write(p, st, 0, 1, k.id, 0.8);
    expect(st.locks).toEqual([{ at: 0, module: k.id, param: 'value', value: 0.6 }, { at: 1, module: k.id, param: 'value', value: 0.8 }]);
  });
  it('overdubs: other rows and steps keep their locks', () => {
    const { p, st, k } = rig();
    st.locks = [{ at: 3, module: k.id, param: 'value', value: 0.1 }, { at: 1, module: st.id, param: 'gate', value: 0.2 }];
    write(p, st, 0, 1, k.id, 0.9);
    expect(st.locks).toHaveLength(3);
    expect(st.locks).toContainEqual({ at: 3, module: k.id, param: 'value', value: 0.1 });
    expect(st.locks).toContainEqual({ at: 1, module: st.id, param: 'gate', value: 0.2 });
  });
  it('the normal value and the erase remove the step’s lock; nothing to remove changes nothing', () => {
    const { p, st, k } = rig();
    st.locks = [{ at: 2, module: k.id, param: 'value', value: 0.1 }, { at: 4, module: k.id, param: 'value', value: 0.1 }];
    write(p, st, 0, 2, k.id, 0.5);
    expect(st.locks).toEqual([{ at: 4, module: k.id, param: 'value', value: 0.1 }]);
    write(p, st, 0, 4, k.id, null);
    expect(st.locks).toBeUndefined();
    expect(liveLock(p, st, 0, 5, k.id, 'value', null, 0.5)).toBeNull();
    expect(liveLock(p, st, 0, 5, k.id, 'value', 0.5, 0.5)).toBeNull();
  });
  it('a pattern the track has not got starts from pattern 1’s locks, as it plays them', () => {
    const { p, st, k } = rig();
    st.locks = [{ at: 0, module: k.id, param: 'value', value: 0.2 }];
    expect(playedLocks(st, 2)).toEqual(st.locks);
    const r = liveLock(p, st, 2, 1, k.id, 'value', 0.3, 0.5);
    expect(r && 'locks' in r && r.locks).toEqual([{ at: 0, module: k.id, param: 'value', value: 0.2 }, { at: 1, module: k.id, param: 'value', value: 0.3 }]);
  });
  it('a full pattern refuses a new lock and changes nothing; a lock already there still takes a value', () => {
    const { p, st, k } = rig();
    st.locks = Array.from({ length: LOCKS_MAX }, (_, at): StepLock => ({ at, module: k.id, param: 'value', value: 0.1 }));
    st.params.len = 64;
    const before = JSON.stringify(st.locks);
    const r = liveLock(p, st, 0, 0, st.id, 'gate', 0.9, 0.5);
    expect(r && 'refused' in r && r.refused).toMatch(/pattern 1 holds 64/);
    expect(JSON.stringify(st.locks)).toBe(before);
    const ok = liveLock(p, st, 0, 5, k.id, 'value', 0.9, 0.5);
    expect(ok && 'locks' in ok && ok.locks?.find((l) => l.at === 5)?.value).toBe(0.9);
  });
  it('a full patch (256 locks) refuses, and so do 32 locked rows', () => {
    const { p, st, k } = rig();
    st.patterns = Array.from({ length: PATCH_LOCKS_MAX / LOCKS_MAX }, () => ({ locks: Array.from({ length: LOCKS_MAX }, (_, at): StepLock => ({ at, module: k.id, param: 'value', value: 0.1 })) }));
    expect(lockRefusal(p, st, 6, k.id, 'value')).toMatch(/patch holds 256/);
    const { p: q, st: t } = rig();
    const many = Array.from({ length: LOCK_TARGETS_MAX }, () => addModule(q, DEFS.const, 0, 0));
    t.locks = many.map((m): StepLock => ({ at: 0, module: m.id, param: 'value', value: 0.1 }));
    const k2 = addModule(q, DEFS.const, 0, 0);
    expect(lockRefusal(q, t, 0, k2.id, 'value')).toMatch(/32 rows/);
    expect(lockRefusal(q, t, 0, many[0].id, 'value')).toBeNull();
  });
});
