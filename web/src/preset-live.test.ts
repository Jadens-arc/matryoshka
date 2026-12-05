// SPDX-License-Identifier: GPL-3.0-only
// A preset's load under Live (#1545, D-1697, preset-live.ts): rows and the drawer's effect switches go as one PRESET_LIVE,
// a drawer preset of another chain as the preset the FM-1 loads itself (D-1698), anything else structural as the whole
// patch.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyPreset, capturePreset } from './device-presets';
import { drawerScope } from './fx-preset';
import { removeEffect } from './fx-drawer';
import { DEFS } from './modules';
import { validatePatch, type Patch } from './patch';
import { encodePatch } from './patchbin';
import { drawerPickPlan, presetLivePlan } from './preset-live';

const SILVER = 1;   // (the instrument; its drawer holds Drive 25 26, Chorus 27 28 helper 23, Delay 29 30 helper 24, Reverb 31..)
const before = (): Patch => validatePatch(JSON.parse(readFileSync('presets/02-silver-box.json', 'utf8')), DEFS);
const mod = (p: Patch, id: number) => p.modules.find((m) => m.id === id)!;
const plan = (a: Patch, b: Patch) => presetLivePlan(a, b, SILVER, (x) => encodePatch(x, true));

describe('presetLivePlan', () => {
  it('rows only: a PRESET_LIVE of those rows, no switch', () => {
    const a = before(), b = structuredClone(a);
    mod(b, 12).params.cutoff = 900;
    mod(b, 4).params.wave = 0;
    expect(plan(a, b)).toEqual({ rows: [[4, 'wave', 0], [12, 'cutoff', 900]], switches: [] });
  });

  it('rows and the drawer’s effects switched: the switches after the rows, a helper’s flag sent nowhere', () => {
    const a = before(), b = structuredClone(a);
    mod(b, 12).params.cutoff = 900;
    for (const id of [27, 28]) delete mod(b, id).bypass;   // Chorus on
    mod(b, 23).bypass = true;                              // (its helper: keeps playing, as onBypass leaves it)
    delete mod(b, 25).bypass;                              // Drive's left side on
    expect(plan(a, b)).toEqual({ rows: [[12, 'cutoff', 900]], switches: [[25, false], [27, false], [28, false]] });
  });

  it('a switch outside the instrument’s drawer, a cable, or a Voice allocator’s row: the whole patch', () => {
    const a = before();
    const arp = structuredClone(a);
    delete mod(arp, 21).bypass;
    expect(plan(a, arp)).toBeNull();
    const cable = structuredClone(a);
    cable.cables.pop();
    expect(plan(a, cable)).toBeNull();
    const voices = structuredClone(a);
    mod(voices, 2).params.voices = 4;
    expect(plan(a, voices)).toBeNull();
  });

  it('an encoding that throws: the whole patch', () => {
    const a = before(), b = structuredClone(a);
    mod(b, 12).params.cutoff = 900;
    expect(presetLivePlan(a, b, SILVER, () => { throw new Error('over'); })).toBeNull();
  });
});

describe('drawerPickPlan (D-1698)', () => {
  const silver = (p: Patch) => p.assemblies!.find((a) => a.id === SILVER)!;
  const enc = (x: Patch) => encodePatch(x, true);
  /** Silver Box's preset `name` of its drawer without its Chorus (another chain), and the patch with it loaded */
  const shorter = (a: Patch, name = 'Lean') => {
    const lean = structuredClone(a);
    removeEffect(lean, drawerScope(lean, silver(lean))!.effects.find((e) => e.label === 'Chorus')!.id);
    const preset = capturePreset(lean, silver(lean), name);
    const b = structuredClone(a);
    expect(applyPreset(b, silver(b), preset, true)).toBe(true);
    return { preset, b };
  };

  it('another chain, loaded as the FM-1 loads its stored copy: the record goes under the base structure and the name', () => {
    const a = before(), { preset, b } = shorter(a, 'Lean And Mean Mix');
    expect(drawerPickPlan(a, b, SILVER, preset, enc)).toEqual({ preset, key: drawerScope(a, silver(a))!.base, name: 'Lean And Mean Mi' });
  });

  it('the same chain (PRESET_LIVE’s), a preset of no drawer, or an empty drawer before it: none', () => {
    const a = before(), same = structuredClone(a);
    const own = capturePreset(a, silver(a), 'Own');
    expect(applyPreset(same, silver(same), own, true)).toBe(true);
    expect(drawerPickPlan(a, same, SILVER, own, enc)).toBeNull();
    const { preset, b } = shorter(a);
    expect(drawerPickPlan(a, b, SILVER, { ...preset, values: preset.values.slice(0, -4) }, enc)).toBeNull();
    const empty = structuredClone(a);
    for (const e of drawerScope(empty, silver(empty))!.effects) removeEffect(empty, e.id);
    expect(drawerPickPlan(empty, b, SILVER, preset, enc)).toBeNull();
  });

  it('a load that changed more than the drawer, its rows and the name, or an encoding that throws: the whole patch', () => {
    const a = before(), { preset, b } = shorter(a);
    delete mod(b, 21).bypass;   // (the Arpeggiator, outside the instrument)
    expect(drawerPickPlan(a, b, SILVER, preset, enc)).toBeNull();
    const c = shorter(a);
    expect(drawerPickPlan(a, c.b, SILVER, c.preset, () => { throw new Error('over'); })).toBeNull();
  });
});
