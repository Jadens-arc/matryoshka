// SPDX-License-Identifier: GPL-3.0-only
// A preset's load under Live (#1545, D-1697, preset-live.ts): rows and the drawer's effect switches go as one PRESET_LIVE,
// anything else structural as the whole patch.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFS } from './modules';
import { validatePatch, type Patch } from './patch';
import { encodePatch } from './patchbin';
import { presetLivePlan } from './preset-live';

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
