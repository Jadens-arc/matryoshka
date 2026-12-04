// SPDX-License-Identifier: GPL-3.0-only
// FX drawer presets keyed to a drawer as an older release built it (1.34.1, build/design/v1341/translation.md; the cause:
// build/drawerloss/report.md). A v1 FXD1 record is keyed by its drawer's hash, so a change to an effect's structure
// orphans it: 1.34.0 gave every drawer Drive and Overdrive the dc row (#1513, D-1127), and 1.33.0 appended DUCK to every
// factory drawer (D-1241). The FM-1 found such a record and refused it (pages_ui.c ds_check), and the palette entry played
// the bare patch. Firmware 1.34.1 accepts the older keys and translates on load; the editor finds those records on
// connect and in Update palette and writes each translated as a current record, the palette entries pointed at it.
// Both follow the one contract, and this file is the editor's side of it (its vectors: older-drawer.test.ts):
//  - dc rule, any drawer: each effect of today's drawer whose structure is a dc form (fx-drawer.ts dcEffectForms) was
//    keyed in its form from before the row; its values map along the effect's lineage (instrument.ts translate) and the
//    dc row takes 0 (a record from the FM-1 has no copies; every factory drawer Drive has it off, D-1127);
//  - DUCK rule: only when today's drawer is a factory drawer with factory drawer presets (fx-preset.ts
//    factoryPresetDrawer) ending in DUCK: the older key also lacks that last effect; its on/off 0 and DUCK's values as
//    made go in before the footer, the count one more.
import { toDef, type AssemblyInst } from './assembly';
import type { Preset, PresetEffect } from './device-presets';
import { DC_PARAM } from './fx-dc';
import { dcEffectForms } from './fx-drawer';
import { drawerScope, factoryPresetDrawer, resolveEffects } from './fx-preset';
import { drawerFooter, drawerPresetInfo } from './fx-preset-format';
import { duckPresetEffect } from './factory-duck';
import { identityOf, translate } from './instrument';
import type { Patch } from './patch';
import { defStructure, defStructureAndOrder, drawerPresetStructure } from './structure';

/** an effect of a drawer as a record sees it: its structure and how many card rows it has */
export interface DrawerEffect { structure: string; rows: number }

/** one older form of a drawer: its key, its effects then, the indices of today's effects keyed in their form from before
 *  the dc row, and whether it lacked today's last effect, DUCK */
export interface OlderDrawer { key: string; effects: DrawerEffect[]; dc: number[]; duck: boolean }

let dcPairs: Map<string, { before: string; rows: number; dcRow: number }> | undefined;
/** each dc form's structure today → its structure before the row, its row count then, and the dc row's index today */
function dcForms(): Map<string, { before: string; rows: number; dcRow: number }> {
  if (!dcPairs) {
    dcPairs = new Map();
    for (const f of dcEffectForms()) {
      const { order } = defStructureAndOrder(f.def);
      dcPairs.set(defStructure(f.def), { before: defStructure(f.before), rows: f.before.params.length, dcRow: order.findIndex((i) => f.def.params[i].param === DC_PARAM) });
    }
  }
  return dcPairs;
}

/** the older forms of the drawer of instrument `base` holding `effects` today (in chain order), newest first: with each dc
 *  form from before the row (1.33), and for a factory drawer ending in DUCK also without it (1.32 and before); none when
 *  the drawer has no such form */
export function olderDrawers(base: string, effects: readonly DrawerEffect[]): OlderDrawer[] {
  const forms = dcForms(), duck = duckPresetEffect().effect.structure;
  const dc = effects.flatMap((e, i) => (forms.has(e.structure) ? [i] : []));
  const was = effects.map((e) => { const f = forms.get(e.structure); return f ? { structure: f.before, rows: f.rows } : e; });
  const out: OlderDrawer[] = [];
  if (dc.length) out.push({ key: drawerPresetStructure(base, was.map((e) => e.structure)), effects: was, dc, duck: false });
  const today = drawerPresetStructure(base, effects.map((e) => e.structure));
  if (effects.length && effects[effects.length - 1].structure === duck && factoryPresetDrawer(today)) {
    const less = was.slice(0, -1);
    out.push({ key: drawerPresetStructure(base, less.map((e) => e.structure)), effects: less, dc, duck: true });
  }
  return out;
}

/**
 * Record `values` (an FXD1 record's, as the editor holds values) keyed `key`, translated for the drawer of instrument
 * `base` holding `effects` today: its values in today's layout, or null when `key` is no older form of that drawer
 * (olderDrawers) or the values are not a record of it (their footer or length).
 */
export function drawerRecordUpdate(key: string, values: readonly number[], base: string, effects: readonly DrawerEffect[]): number[] | null {
  const form = olderDrawers(base, effects).find((f) => f.key === key);
  return form ? formUpdate(form, values, base, effects) : null;
}

/** record `values` of older form `form` translated for the drawer of `base` holding `effects` today (drawerRecordUpdate);
 *  null when the values are not a record of that form */
function formUpdate(form: OlderDrawer, values: readonly number[], base: string, effects: readonly DrawerEffect[]): number[] | null {
  const info = drawerPresetInfo({ values });
  if (!info || info.baseStructure !== base || info.count !== form.effects.length) return null;
  const n = values.length, own = n - 4 - form.effects.reduce((k, e) => k + 1 + e.rows, 0);
  if (own < 0) return null;
  const out = values.slice(0, own), forms = dcForms();
  let at = own;
  for (const [i, e] of form.effects.entries()) {
    const rows = values.slice(at + 1, at + 1 + e.rows), now = effects[i].structure;
    out.push(values[at]);
    at += 1 + e.rows;
    if (!form.dc.includes(i)) {
      out.push(...rows);
      continue;
    }
    const t = translate(rows, e.structure, now, identityOf(e.structure)), dcRow = forms.get(now)!.dcRow;
    if (!t || t.values.length !== effects[i].rows || t.defaulted.some((d) => d.row !== dcRow)) return null;
    t.values[dcRow] = 0;
    out.push(...t.values);
  }
  if (form.duck) out.push(0, ...duckPresetEffect().values);
  out.push(...drawerFooter(base, effects.length));
  return out;
}

/** an instrument's FX drawer as a slot holds it today: the instrument's structure, the drawer's FXD1 key, its effects (in
 *  chain order) and their copies, which a current record of it names (device.ts putPreset: its v2 DRAWER section) */
export interface TodayDrawer { base: string; key: string; effects: DrawerEffect[]; fx: PresetEffect[] }

/** top-level assembly `a` of `p`'s FX drawer as TodayDrawer; null when it has none */
export function todayDrawer(p: Patch, a: AssemblyInst): TodayDrawer | null {
  const s = drawerScope(p, a);
  if (!s) return null;
  return {
    base: s.base, key: s.structure,
    effects: s.effects.map((e, i) => ({ structure: s.effectStructures[i], rows: e.params.length })),
    fx: s.effects.map((e, i) => ({ name: e.label || e.name, structure: s.effectStructures[i], def: toDef(p, e) })),
  };
}

/** record `r` (keyed by its structure) as a current record of drawer `d`: under d's key, its own name, its values
 *  translated (drawerRecordUpdate), with d's effect copies; null when `r` is keyed to no older form of `d` */
export function drawerRecordFor(r: Pick<Preset, 'structure' | 'name' | 'values'>, d: TodayDrawer): Preset | null {
  const values = drawerRecordUpdate(r.structure, r.values, d.base, d.effects);
  return values && { structure: d.key, name: r.name, values, fx: d.fx };
}

/** the release whose drawer `key` is, for its row: "1.32" (before DUCK) or "1.33" (a Drive before the dc row) */
export const olderDrawerRelease = (key: string, d: TodayDrawer): string => (olderDrawers(d.base, d.effects).find((f) => f.key === key)?.duck ? '1.32' : '1.33');

/**
 * Record `r` of top-level assembly `a` that the FM-1 loaded rebuilding the drawer (DRAWER_NOW, D-1690) as the FM-1 1.35
 * rebuilt it: when its drawer holds an effect in its form from before the dc row, that effect in today's form, its rows
 * mapped and the dc row 0, with copies of today's effects (firmware pages_ui.c dp_drawer_older, D-1684: translated first,
 * then rebuilt), so the editor's copy gets the drawer the FM-1 now plays; else `r` as it is.
 */
export function rebuiltRecord(p: Patch, a: AssemblyInst, r: Preset): Preset {
  const scope = drawerScope(p, a), effects = scope && resolveEffects(p, a, r, scope);
  if (!scope || !effects || typeof effects === 'string') return r;
  const forms = dcEffectForms();
  const today = effects.map((e) => {
    const f = forms.find((x) => defStructure(x.before) === e.structure);
    return f ? { name: e.name, structure: defStructure(f.def), rows: f.def.params.length, def: f.def } : e;
  });
  const dc = today.flatMap((e, i) => (e.structure !== effects[i].structure ? [i] : []));
  if (!dc.length) return r;
  const values = formUpdate({ key: r.structure, effects, dc, duck: false }, r.values, scope.base, today);
  return values ? { structure: drawerPresetStructure(scope.base, today.map((e) => e.structure)), name: r.name, values, fx: today.map((e) => ({ name: e.name, structure: e.structure, def: e.def })) } : r;
}
