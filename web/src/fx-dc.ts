// SPDX-License-Identifier: GPL-3.0-only
// The DC row of an FX drawer's Drive and Overdrive (docs/ledger/engine.md D-1125, amended for #1513): the card of a Drive or
// an Overdrive in a drawer has a `dc` row, last, that switches its Waveshapers' DC filter, tied across its copies as its
// `drive` row is. A Drive or an Overdrive added to a drawer gets it (fx-drawer.ts wrapEffect), as does a master FX bus's
// Drive converted to a drawer (fx-legacy.ts convertLegacyBus) and so every factory drawer Drive; the switch keeps its
// value, so nothing that plays changes. A card made before the row keeps its structure; its presets carry over to one
// with the row through the instrument identities (instrument.ts effect versions).
// (No import of modules.ts here: fx-legacy.ts, which validatePatch calls, uses it.)
import { rowTargets, type AssemblyDef, type AssemblyInst, type ParamRef } from './assembly';
import type { Patch } from './patch';

/** the Waveshaper's DC switch (modules.ts shape `dc`) and its row's label */
export const DC_PARAM = 'dc';

const isShape = (type: (id: number) => string | undefined, t: { module: number }): boolean => type(t.module) === 'shape';

/** a card and the cards nested in it, as a patch's assemblies and a definition's nested ones both are */
interface Card { params: ParamRef[]; children?: number[] }

/** `params` with the dc row added after the last row, setting the `dc` of every Waveshaper the `drive` row sets; null when
 *  the card has a dc row already or no Waveshaper `drive` row */
function withRow(params: readonly ParamRef[], type: (id: number) => string | undefined): ParamRef[] | null {
  if (params.some((r) => rowTargets(r).some((t) => t.param === DC_PARAM && isShape(type, t)))) return null;
  const drive = params.find((r) => r.param === 'drive' && isShape(type, r));
  if (!drive) return null;
  const [first, ...rest] = rowTargets(drive).filter((t) => t.param === 'drive' && isShape(type, t));
  return [...params, { module: first.module, param: DC_PARAM, label: DC_PARAM, ...(rest.length ? { also: rest.map((t) => ({ module: t.module, param: DC_PARAM })) } : {}) }];
}

/** give `card` its dc row, each card nested in it first (a row reaches a nested module only through its own card's row:
 *  the Overdrive's wrapper through the Overdrive); false when it has one or is no such card */
function addTo(card: Card, child: (id: number) => Card | undefined, type: (id: number) => string | undefined): boolean {
  for (const id of card.children ?? []) {
    const c = child(id);
    if (c) addTo(c, child, type);
  }
  const rows = withRow(card.params, type);
  if (!rows) return false;
  card.params = rows;
  return true;
}

/** give effect `a` of `p` (a Drive's or an Overdrive's card) its dc row; false when it has one or is no such card */
export const addDcRow = (p: Patch, a: AssemblyInst): boolean =>
  addTo(a, (id) => p.assemblies?.find((x) => x.id === id), (id) => p.modules.find((m) => m.id === id)?.type);

/** a copy of definition `def` (a Drive's or an Overdrive's card, as a preset's effect copy keeps it) with its dc row; null
 *  when it has one or is no such card */
export function defWithDcRow(def: AssemblyDef): AssemblyDef | null {
  const out = structuredClone(def);
  return addTo(out, (id) => out.assemblies?.find((x) => x.id === id), (id) => out.modules.find((m) => m.id === id)?.type) ? out : null;
}

/** a copy of definition `def` without its dc rows (the card as it was before the row, its nested cards too); null when it
 *  has none */
export function defWithoutDcRow(def: AssemblyDef): AssemblyDef | null {
  const type = (id: number): string | undefined => def.modules.find((m) => m.id === id)?.type;
  const dc = (r: ParamRef): boolean => r.param === DC_PARAM && isShape(type, r);
  if (!def.params.some(dc)) return null;
  const out = structuredClone(def);
  for (const card of [out, ...(out.assemblies ?? [])]) card.params = card.params.filter((r) => !dc(r));
  return out;
}

/** the value a definition's dc row stands at: its first Waveshaper's switch (0: off, as a Waveshaper is made) */
export function dcValueOf(def: AssemblyDef): number {
  const type = (id: number): string | undefined => def.modules.find((m) => m.id === id)?.type;
  const drive = def.params.find((r) => r.param === 'drive' && isShape(type, r));
  return (drive && def.modules.find((m) => m.id === drive.module)?.params[DC_PARAM]) ?? 0;
}
