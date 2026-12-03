// SPDX-License-Identifier: GPL-3.0-only
// Update palette (owner 2026-12-02, Q15, issue #1540): one action that brings a palette's entries onto today's versions.
// "N entries use older versions · Update palette". For a saved palette (this file): each sound's older instruments are
// updated (Q14, patch-update.ts updateInstrumentsIn: today's version, values carried) and the presets it carries
// translated for them (instrument.ts translatePreset); then a sound that is now a factory patch plus what presets hold
// is folded (Q19, convertible): it becomes that factory patch with presets, so Send to FM-1 points its entry at the
// factory slot instead of storing a patch. A sound that is neither is kept as a patch, said. One Undo puts every sound
// back. The FM-1's palette is updated by palette.ts (planUpdate, update), whose steps are Consolidate's (Fold anyway,
// Widen) with the same updates.
import type { Preset } from './device-presets';
import { presetVersion, translatePreset } from './instrument';
import { convertible, olderInstruments, updateInstrumentsIn, updateLine, type InstrumentUpdate } from './patch-update';
import { patchStructure, takeTempoAndPatterns } from './preset-fit';
import { soundOf, type PaletteSound } from './saved-palettes';

/** what Update palette does to one entry: `sound` what it holds afterwards (absent: left as it is), `says` the summary's
 *  words for it, `older` it uses an older version (the count the palette shows) */
export interface SoundUpdate { sound?: PaletteSound; says: string; older: boolean }

/** `presets` (a sound's) translated for the instruments `updated` swapped in: a preset made on a version one of them
 *  left (presetVersion) is rewritten for the version it took, keeping its name; the rest as they are */
export function translatedPresets(presets: readonly Preset[], updated: readonly InstrumentUpdate[]): Preset[] {
  return presets.map((p) => {
    const u = updated.find((x) => x.from === presetVersion(p));
    const t = u && translatePreset(p, u.to, u.instrument);
    return t ? { ...t.preset, name: p.name } : p;
  });
}

/**
 * Update palette for one saved sound: when it is a factory patch plus what presets hold (convertible, a later factory
 * revision of it or an older version of its instruments brought up first, `takes`, or devices its factory patch added
 * around its instruments since, `around`, #1563) and not that factory patch already, it is folded: that factory patch
 * with those presets (new ones named after the sound), keeping the sound's tempo and
 * patterns (they go with the palette entry). Else its older instruments are updated (olderInstruments,
 * updateInstrumentsIn) and the presets it carries translated for them. Otherwise it is left as it is, `says` saying so.
 */
export function updateSound(s: PaletteSound): SoundUpdate {
  const olderOnes = olderInstruments(s.patch), older = olderOnes.length > 0;
  const c = convertible(s.patch, s.name, undefined, { revisions: true });
  if (c && patchStructure(c.base) !== patchStructure(s.patch)) {
    const base = structuredClone(c.base), named = c.presets.map((x) => x.preset);
    takeTempoAndPatterns(base, s.patch);
    const names = named.map((p) => p.name);
    const notes = [
      ...(c.takes.length ? [`takes ${c.takes.join(', ')}`] : []),
      ...(c.off.length ? [`${c.off.join(', ')} switched off`] : []),
      ...(c.around.length ? [c.around.join(', ')] : []),
      ...(c.differs.length ? [`unlike this sound: ${c.differs.join(', ')}`] : []),
    ];
    const presetsSaid = names.length ? ` with preset${names.length > 1 ? 's' : ''} ${names.join(', ')}` : '';
    return {
      sound: soundOf(s.name, base, named), older,
      says: `folded: the factory ${c.factory}${presetsSaid}${notes.length ? ` (${notes.join('; ')})` : ''}`,
    };
  }
  const up = older ? updateInstrumentsIn(s.patch) : null;
  if (up) return { sound: soundOf(s.name, up.patch, translatedPresets(s.presets, up.updated)), older, says: `updated ${up.updated.map(updateLine).join('; ')}` };
  if (older) return { older, says: `kept as it is: ${olderOnes.map((o) => `${o.label} (${o.fromTag})`).join(', ')} could not be updated` };
  // (a sound kept whole here still goes in on its factory slot when Send to FM-1 finds one it reaches by presets)
  return { older, says: c ? `up to date: the factory ${c.factory} with presets` : 'up to date' };
}

/** Update palette planned for a saved palette's sounds: each position's update (null: empty), how many use older versions
 *  and how many it would change */
export interface SavedUpdatePlan { updates: (SoundUpdate | null)[]; older: number; changes: number }

/** Update palette on a saved palette's sounds */
export function planSavedUpdate(sounds: readonly (PaletteSound | null)[]): SavedUpdatePlan {
  const updates = sounds.map((s) => (s ? updateSound(s) : null));
  return { updates, older: updates.filter((u) => u?.older).length, changes: updates.filter((u) => u?.sound).length };
}

/** "3 entries use older versions" (Q15's words), or for a palette with none that the update still folds, "2 entries can
 *  become presets"; null when Update palette would change nothing */
export function updateNote(older: number, changes: number): string | null {
  if (older) return `${older} entr${older === 1 ? 'y uses' : 'ies use'} older versions`;
  return changes ? `${changes} entr${changes === 1 ? 'y' : 'ies'} can become presets` : null;
}
