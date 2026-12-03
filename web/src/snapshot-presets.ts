// SPDX-License-Identifier: GPL-3.0-only
// Save preset's engines (D-1426): the candidate heard is stored as a preset of one of its engines, an instrument with its FX
// drawer (D-1403) as Store preset captures one; the Output drawer belongs to the patch and is never one. And the name
// Add to palette gives a sound (D-1233): a sound that is exactly presets is added under their names with no question; an
// edited one is asked for a name, the preset it was loaded from filled in.
import { assembliesOf, parentOf, type AssemblyInst } from './assembly';
import { capturePreset, currentValues, heldPreset, presetsOf, rememberedPreset, type Preset } from './device-presets';
import { drawerScope } from './fx-preset';
import type { Patch } from './patch';
import { q16 } from './preset-fit';
import { structureOf } from './structure';

/** the assemblies of `p` Save preset offers: the top-level ones with presets (those with a preset chip), never a drawer (an
 *  instrument's FX drawer goes with its instrument; the Output drawer belongs to the patch) */
export const presetEngines = (p: Patch): AssemblyInst[] => assembliesOf(p).filter((a) => !a.drawer && !parentOf(p, a.id) && presetsOf(p, a).length > 0);

/** every engine of `p` holds a preset's values (Save preset reads "Saved") */
export const presetsSaved = (p: Patch): boolean => presetEngines(p).every((a) => !!heldPreset(p, a));

/** the name Add to palette gives a sound: `name` with no question (`uses`: the presets it is, each engine's), or a name to
 *  ask for, `initial` filled in */
export type SoundName = { ask: false; name: string; uses: string[] } | { ask: true; initial: string };

/**
 * How Add to palette (and a drop on a palette's chip) names sound `p` (owner 2026-11-30, D-1233). Each engine holding a
 * preset's values, one this browser has (heldPreset) or one of `onFm1` (the FM-1's own, compared as it keeps values),
 * makes the sound exactly presets: no question, the name is theirs. An engine edited since makes it ask, filled in as
 * naming N4 names it: the preset that engine was loaded from (choosing it saves over it), else the patch's name, never a
 * candidate's letter (owner 2026-12-02, N4/N5). With no engine it asks with `fallback` (the patch's name and the
 * candidate's, D-1240: the patch it stores).
 */
export function soundName(p: Patch, fallback: string, onFm1: readonly Preset[] = []): SoundName {
  const engines = presetEngines(p);
  if (!engines.length) return { ask: true, initial: fallback };
  const uses: string[] = [];
  for (const a of engines) {
    const now = [capturePreset(p, a, '')];
    if (drawerScope(p, a)) now.push({ structure: structureOf(p, a), name: '', values: currentValues(p, a) });
    const there = onFm1.find((x) => now.some((n) => n.structure === x.structure && n.values.length === x.values.length && n.values.every((v, i) => q16(v) === q16(x.values[i]))));
    const held = heldPreset(p, a)?.name ?? there?.name;
    if (!held) return { ask: true, initial: rememberedPreset(p, a)?.name ?? a.preset ?? (p.name.trim() || fallback) };
    uses.push(held);
  }
  return { ask: false, name: [...new Set(uses)].join(' '), uses };
}

/**
 * The name a sound that is exactly presets (soundName's `ask: false`) goes into the FM-1's palette under, with no
 * question: its patch's (`fallback` for one without a name), never a candidate's letter (owner 2026-12-02, N4: "else the
 * patch's name"; the 1.33.1 checklist found an entry "ALGO FOUR V1.13 D"). The entry names its presets anyway (D-1457:
 * "OLD HARP | ALGO FOUR V1.13"), and this names the patch a slot stores for it when the FM-1 has none (D-1240).
 */
export const fm1EntryName = (p: Patch, fallback: string): string => p.name.trim() || fallback;
