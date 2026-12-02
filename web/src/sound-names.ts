// SPDX-License-Identifier: GPL-3.0-only
// The name a sound shows (owner 2026-12-02, N1–N4, N7): in the Sound design sidebar's candidates, on a device card's preset
// label and on the FM-1 palette's chips. A sound is named after its engines' presets, several joined with " + ". An
// asterisk follows a preset's name while the engine's values differ from that preset's, compared exactly as a palette
// entry's preset names are (D-1226), so turning a knob back clears it. An engine with no preset loaded takes the name of a
// preset whose values it holds exactly, or gives none. A sound none of whose engines has a name is named after its patch,
// with an asterisk while the patch differs from the patch as saved. Mutate, Generate and Randomize results carry an icon
// beside that name (result-icons.ts).
import type { AssemblyInst } from './assembly';
import { agreesWithPreset, presetsOf, rememberedPreset, sameName, type Preset } from './device-presets';
import type { Patch } from './patch';
import { presetEngines } from './snapshot-presets';

/**
 * The presets device `a` of `p` may be named after and compared with. Today: its own instrument version's presets
 * (`presetsOf`). This is the seam the instrument identity work plugs into (decisions Q2, Q4): presets made on another
 * version of the same instrument, translated to this version, with their own names.
 */
export type NamingPresets = (p: Patch, a: AssemblyInst) => Preset[];

let namingPresets: NamingPresets = presetsOf;

/** set the presets names are made from (the instrument identity work; tests); none: back to the version's own */
export function setNamingPresets(f: NamingPresets | null): void {
  namingPresets = f ?? presetsOf;
}

/** one engine's part of a name: the preset's name, and whether the engine's values differ from it (the asterisk) */
export interface NamePart { name: string; star: boolean }

/**
 * Engine `a`'s name (N2–N4): the preset it loaded, starred while its values are not exactly that preset's (a preset no
 * longer to be found, or one only an FM-1 has, is starred); with none loaded, a preset whose values it holds exactly
 * (loaded or not); else none (null): a device without a preset adds nothing to a name and no asterisk.
 */
export function engineName(p: Patch, a: AssemblyInst): NamePart | null {
  const list = namingPresets(p, a);
  if (a.preset) {
    const pr = rememberedPreset(p, a, list);
    return { name: pr?.name ?? a.preset, star: !pr || !agreesWithPreset(p, a, pr) };
  }
  const held = list.find((pr) => agreesWithPreset(p, a, pr));
  return held ? { name: held.name, star: false } : null;
}

/** a part as it reads: the name and its asterisk */
export const partText = (n: NamePart): string => `${n.name}${n.star ? '*' : ''}`;

/** the name a sound shows: its text, whether any part is starred, and whether it comes from presets (else its patch) */
export interface SoundLabel { text: string; star: boolean; presets: boolean }

/**
 * Sound `p`'s name (N1, N4): its engines' names (engineName), in card order, each with its asterisk, joined with " + "
 * (the same text twice once). None: the patch's name, starred when `differs(p)` says the patch differs from the patch as
 * saved (asked only then).
 */
export function soundLabel(p: Patch, differs: (p: Patch) => boolean): SoundLabel {
  const parts = presetEngines(p).flatMap((a) => engineName(p, a) ?? []);
  if (parts.length) return { text: [...new Set(parts.map(partText))].join(' + '), star: parts.some((n) => n.star), presets: true };
  const star = differs(p);
  return { text: `${p.name.trim() || 'Untitled'}${star ? '*' : ''}`, star, presets: false };
}

/** a palette chip's name (N1, N7): the presets its entry names, joined with " + " (the same name twice once), else its
 *  patch's name */
export const chipName = (name: string, presets: readonly string[]): string => (presets.length ? [...new Set(presets)].join(' + ') : name);

/** the playing palette chip's live asterisk (N7): `p`, the sound the editor plays, has an engine loaded from each of the
 *  chip's presets (it is the chip's sound), and one of them differs from its preset (engineName). A chip with no presets
 *  never has one */
export function chipStar(p: Patch, presets: readonly string[]): boolean {
  if (!presets.length) return false;
  const engines = presetEngines(p);
  const named = presets.map((n) => engines.find((a) => sameName(a.preset, n)));
  return named.every((a) => !!a) && named.some((a) => !!engineName(p, a!)?.star);
}
