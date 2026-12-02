// SPDX-License-Identifier: GPL-3.0-only
// A candidate's Save… (owner 2026-11-24, D-1426): what Add to palette decides (preset-fit.ts presetFit) decides here too.
// A candidate that differs from the patch it is a version of only in values device presets carry is saved as device
// presets, reusing one with the same values; one the same as that patch saves nothing; anything else, a tempo or pattern
// change included (no preset holds one; unlike Add to palette, which plays the slot's), takes a new patch in Your
// patches, with the reason a preset could not hold it.
import { assemblyById } from './assembly';
import { addPresetOf, markSent, type Preset, type StoredPreset } from './device-presets';
import type { Patch } from './patch';
import { patchPattern, presetFit, samePatch } from './preset-fit';

/** what Save… did: presets saved (`made`: the ones it stored, for a linked FM-1 and Undo), nothing (the same as its
 *  patch), or a patch is needed (`why`: one line) */
export type CandidateSave =
  | { kind: 'presets'; line: string; made: StoredPreset[] }
  | { kind: 'same'; line: string }
  | { kind: 'patch'; why: string };

/**
 * Save `sound` (candidate `name`: its name, else "<Patch> <letter>") against `base`, the patch it is a version of (its
 * set's patch as opened): each device whose values differ takes a preset of them (presetFit: one this browser has, one of
 * `onFm1`, else a new user preset named `name`, which replaces one of that name, D-1229), kept in this browser. `encode`:
 * the binary the comparison uses; `overFactory`: the linked FM-1 lets a user preset take a factory one's place.
 */
export function saveCandidate(sound: Patch, base: Patch, name: string, encode: (p: Patch) => Uint8Array, onFm1: readonly Preset[] = [], overFactory = false): CandidateSave {
  const patch = base.name.trim() || 'Untitled';
  // (Save… compares with the patch the candidate is a version of, its name included, D-1426; Add to palette's reason
  // speaks of the FM-1's slots)
  if (!samePatch(sound, base)) return { kind: 'patch', why: `its modules, cables or name differ from ${patch}` };
  const fit = presetFit(sound, base, name, encode, onFm1, [], { overFactory });
  if ('why' in fit) return { kind: 'patch', why: fit.why };
  // (a preset holds no tempo, patterns, songs or selected pattern: Save… keeps them in a patch)
  if (fit.plays || patchPattern(sound) !== patchPattern(base)) return { kind: 'patch', why: 'tempo/pattern changes need a patch' };
  if (!fit.picks.length) return { kind: 'same', line: `${name} is the same as ${patch}: nothing saved` };
  const made: StoredPreset[] = [];
  const said = fit.picks.map((pick) => {
    const a = assemblyById(sound, pick.asm)!;
    const on = a.label || a.name;
    if (pick.from === 'factory') return `${on} is ${pick.preset.community ? '' : 'factory '}preset ${pick.preset.name}`;
    if (pick.from === 'browser') return `${on} is preset ${pick.preset.name}, already saved`;
    const stored = addPresetOf(sound, a, pick.preset);
    const { put } = stored;
    if (pick.from === 'fm1') {
      markSent(put.structure, put.name);
      return `${on} is preset ${put.name} of the FM-1, now kept in this browser too`;
    }
    made.push(stored);
    return `Saved preset ${put.name} on ${on}${stored.replaced.length ? `, replaced ${put.name}` : ''}`;
  });
  return { kind: 'presets', line: said.join('; '), made };
}
