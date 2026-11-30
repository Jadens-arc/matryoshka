// SPDX-License-Identifier: GPL-3.0-only
// Live P-lock recording (#519 Q2): while REC records, a knob turned on a row of a device the armed Steps track drives
// locks that row on the step the track plays, instead of moving the row's normal value. The knob counts as moving for
// LIVE_LOCK_MS after its last change, and each step the playhead reaches meanwhile gets the same value, so a sweep locks
// every step it crosses. A step already locked on that row takes the new value; other rows and steps keep theirs. The
// normal value removes the step's lock. A lock that would not play (a full pattern, patch or row list: locks.ts
// lockPlan leaves those out) is refused, and nothing changes. The FM-1 does the same (seq_ui.c seq_lrec_turn); the
// editor's copy is Editor.liveLock.
import type { ModuleInst, Patch } from './patch';
import { LOCK_TARGETS_MAX, PATCH_LOCKS_MAX } from './locks';
import { LOCK_ROWS_MAX, LOCKS_MAX, PATTERNS_MAX, patternLocks, setLock, type StepLock } from './track';

/** how long a knob counts as moving after its last change (seq_ui.c LREC_MS) */
export const LIVE_LOCK_MS = 250;

/** the locks of pattern p (0-based) as the track plays them: its own, or pattern 1's when it has not got that pattern */
export function playedLocks(t: ModuleInst, p: number): StepLock[] | undefined {
  return p > 0 && !t.patterns?.[p - 1] ? t.locks : patternLocks(t, p);
}

/** why a new lock on (module, param) in pattern p of track t would not play, as the FM-1 says it; null when it fits */
export function lockRefusal(patch: Patch, t: ModuleInst, p: number, module: number, param: string): string | null {
  const own = playedLocks(t, p) ?? [];
  if (own.length >= LOCKS_MAX) return `No room for more P-locks: pattern ${p + 1} holds ${LOCKS_MAX}, the most a pattern can.`;
  const made = p > 0 && !t.patterns?.[p - 1] ? own.length : 0;   // (a pattern made from pattern 1 copies its locks)
  let total = made, targets = 0;
  const key = `${module}/${param}`;
  let mine = new Set<string>();
  for (const m of patch.modules) {
    if (m.type !== 'steps') continue;
    const rows = new Set<string>();
    for (let q = 0; q < PATTERNS_MAX; q++)
      for (const l of patternLocks(m, q) ?? []) {
        total++;
        rows.add(`${l.module}/${l.param}`);
      }
    targets += rows.size;
    if (m.id === t.id) mine = rows;
  }
  if (total >= PATCH_LOCKS_MAX) return `No room for more P-locks: the patch holds ${PATCH_LOCKS_MAX}, the most the FM-1 plays.`;
  if (!mine.has(key) && (mine.size >= LOCK_ROWS_MAX || targets >= LOCK_TARGETS_MAX))
    return `No room for more P-locks: the patch locks ${LOCK_TARGETS_MAX} rows, the most the FM-1 plays.`;
  return null;
}

export type LiveLock = { locks: StepLock[] | undefined } | { refused: string } | null;

/**
 * Step `at` of pattern p of track t with its lock on (module, param) set to `value`, or removed when `value` is null or
 * the row's normal value `normal`: the pattern's new locks; null when nothing changes; `refused` when a new lock would
 * not play (nothing changes then either)
 */
export function liveLock(patch: Patch, t: ModuleInst, p: number, at: number, module: number, param: string, value: number | null, normal: number): LiveLock {
  const was = playedLocks(t, p);
  const had = was?.find((l) => l.at === at && l.module === module && l.param === param);
  const off = value === null || Math.abs(value - normal) < 1e-9;
  if (off ? !had : had?.value === value) return null;
  if (!off && !had) {
    const why = lockRefusal(patch, t, p, module, param);
    if (why) return { refused: why };
  }
  return { locks: setLock(was, at, module, param, off ? null : value) };
}
