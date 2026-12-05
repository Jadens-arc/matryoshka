// SPDX-License-Identifier: GPL-3.0-only
// A preset's load under Live (#1545, D-1697): whether it can reach the FM-1 as one PRESET_LIVE (its rows glide there and
// a stepped one dips the device's sound, D-1695) instead of the whole patch, and what goes inside it; and whether an FX
// drawer preset that changes the drawer's chain can be loaded by the FM-1 itself, which rebuilds the drawer (D-1698).
// main.ts presetLive and drawerPick send them.
import { allModules, chainHelpers, drawerOf, effectsOf } from './assembly';
import { applyPreset, type Preset } from './device-presets';
import { drawerPresetInfo } from './fx-preset-format';
import { drawerScope } from './fx-preset';
import { DEFS } from './modules';
import type { Patch } from './patch';
import { ALLOC } from './poly';
import { devicePresetName } from './protocol';

/** what a PRESET_LIVE carries: the rows ([module id, parameter, value]) and the effect switches ([module id, bypassed]),
 *  as the ⏻ switch sends them */
export interface PresetLivePlan { rows: [number, string, number][]; switches: [number, boolean][] }

/**
 * The load of a preset into instrument `asm` from `before` to `p` as a PRESET_LIVE, or null when it must go as the whole
 * patch: when it changed more than rows, the preset's name and the switches of the effects in the instrument's FX drawer
 * (`encode`, the binary the FM-1 holds, decides; it throwing: null). A Voice allocator's rows and a fixed row (the groups,
 * a line's size) change the patch's layout: null. An effect's helper keeps playing whatever its switch (onBypass), so its
 * flag goes nowhere.
 */
export function presetLivePlan(before: Patch, p: Patch, asm: number, encode: (p: Patch) => Uint8Array): PresetLivePlan | null {
  const test: Patch = { ...structuredClone(before), assemblies: structuredClone(p.assemblies) };
  const helpers = chainHelpers(p);
  const drawer = drawerOf(p, asm);
  const switchable = new Set(drawer ? effectsOf(p, drawer).flatMap((e) => allModules(p, e)) : []);
  const plan: PresetLivePlan = { rows: [], switches: [] };
  for (const m of p.modules) {
    const o = test.modules.find((x) => x.id === m.id);
    if (!o || o.type !== m.type) return null;
    for (const pd of DEFS[m.type].params) {
      const v = m.params[pd.name] ?? pd.default;
      if ((o.params[pd.name] ?? pd.default) === v) continue;
      if (m.type === ALLOC || pd.fixed) return null;
      plan.rows.push([m.id, pd.name, v]);
      o.params[pd.name] = v;
    }
    if (!!m.bypass === !!o.bypass) continue;
    if (!switchable.has(m.id)) return null;
    if (!helpers.has(m.id)) plan.switches.push([m.id, !!m.bypass]);
    if (m.bypass) o.bypass = true;
    else delete o.bypass;
  }
  let same: Uint8Array, now: Uint8Array;
  try { same = encode(test); now = encode(p); } catch { return null; }
  return same.length === now.length && same.every((b, i) => b === now[i]) ? plan : null;
}

/** what the FM-1 is sent for an FX drawer preset it loads itself (D-1698): the preset (its record, PRESET_PUT2 when the
 *  FM-1 has not got it), the record's key there (the instrument's base structure) and its name as the FM-1 keeps it */
export interface DrawerPickPlan { preset: Preset; key: string; name: string }

/**
 * The load of FX drawer preset `preset` into instrument `asm` from `before` to `p` as one the FM-1 does itself (PRESET_LOAD
 * of its stored copy: the drawer rebuilt there with the palette's fades, D-1685), or null when it goes another way. It does
 * when the preset holds another chain than the instrument's drawer had (the same chain: presetLivePlan) and loading the
 * preset as a stored one (no factory pattern, the drawer rebuilt as the FM-1 rebuilds it) into `before` gives `p` (`encode`,
 * the binary the FM-1 holds, decides; it throwing: null): the load changed nothing but the drawer's chain, the rows and
 * the preset's name. An empty drawer is no chain the FM-1 can rebuild from (D-1686): null.
 */
export function drawerPickPlan(before: Patch, p: Patch, asm: number, preset: Preset, encode: (p: Patch) => Uint8Array): DrawerPickPlan | null {
  const info = drawerPresetInfo(preset);
  const test = structuredClone(before);
  const a = (test.assemblies ?? []).find((x) => x.id === asm);
  const scope = a && drawerScope(test, a);
  if (!info || !a || !scope || !scope.effects.length || scope.structure === preset.structure) return null;
  const stored: Preset = { ...preset };
  delete stored.factory;
  delete stored.community;
  if (!applyPreset(test, a, stored, true)) return null;
  let want: Uint8Array, now: Uint8Array;
  try { want = encode(test); now = encode(p); } catch { return null; }
  if (want.length !== now.length || want.some((b, i) => b !== now[i])) return null;
  return { preset, key: info.baseStructure, name: devicePresetName(preset.name) };
}
