// SPDX-License-Identifier: GPL-3.0-only
// A preset's load under Live (#1545, D-1697): whether it can reach the FM-1 as one PRESET_LIVE (its rows glide there and
// a stepped one dips the device's sound, D-1695) instead of the whole patch, and what goes inside it. main.ts presetLive
// sends it.
import { allModules, chainHelpers, drawerOf, effectsOf } from './assembly';
import { DEFS } from './modules';
import type { Patch } from './patch';
import { ALLOC } from './poly';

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
