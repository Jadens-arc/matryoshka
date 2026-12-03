// SPDX-License-Identifier: GPL-3.0-only
// Preserved former factory instruments. Community owns their catalogue entries; assembly presets can
// still be discovered synchronously by structure when opening old shares or saved patches.
import CATALOGUE from '../community/factory.json';
import { DEFS } from './modules';
import { validatePatch, type Patch } from './patch';

const files = import.meta.glob<unknown>('../community/factory/*.json', { eager: true, import: 'default' });
const makers = Object.entries(files).map(([path, raw]) => {
  let checked: Patch | undefined;
  return { file: path.replace(/^.*\//, ''), name: (raw as Patch).name, make: (): Patch => structuredClone(checked ??= validatePatch(structuredClone(raw), DEFS)) };
});
export const relocatedPatches: Record<string, () => Patch> = Object.fromEntries(makers.map((m) => [m.name, m.make]));

/** an archived factory original (D-1247): its Community title ("Monolith D v1.13"), the factory patch it was (the title
 *  without its release), that release ("1.13") and its patch */
export interface ArchivedOriginal { title: string; base: string; release: string; patch: () => Patch }

/** the archived factory originals: the Community catalogue's titles that end in the release they last shipped in (the
 *  XLs are not originals) */
export const archivedOriginals = (): ArchivedOriginal[] => (CATALOGUE as { title: string; file: string }[]).flatMap((e) => {
  const m = / v(\d+\.\d+)$/.exec(e.title);
  const made = makers.find((x) => x.file === e.file);
  return m && made ? [{ title: e.title, base: e.title.slice(0, m.index), release: m[1], patch: made.make }] : [];
});

/** the factory patch name `name` is of: an archived original's base for its Community title ("Monolith D v1.13" is
 *  "Monolith D", #1532), else `name` itself */
export const archivedBase = (name: string): string => archivedOriginals().find((o) => o.title === name)?.base ?? name;
