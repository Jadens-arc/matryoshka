// SPDX-License-Identifier: GPL-3.0-only
// A sound of today's factory engines taken as its factory patch when that patch added devices around the engines since
// (#1563, D-1248, preset-fit.ts aroundEngines through bringToSlot): Community's archived originals of today's engines
// against today's factory patches.
import { beforeEach, describe, expect, it } from 'vitest';
import { drawers, effectsOf } from './assembly';
import { archivedOriginals } from './community-factory';
import { setFactoryPresets } from './device-presets';
import { addModule, type Patch } from './patch';
import { DEFS } from './modules';
import { encodePatch } from './patchbin';
import { bringToSlot, patchStructure, presetFit } from './preset-fit';
import { FM1_PRESETS } from './presets';
import { PRESET_VALUES_V2_MAX } from './protocol';

const mem = new Map<string, string>();
beforeEach(() => {
  mem.clear();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
  setFactoryPresets([]);
});

const encode = (p: Patch): Uint8Array => encodePatch(p);
/** Community's archived original `title` and today's factory patch of its name */
function pair(title: string): { sound: Patch; slot: Patch } {
  const o = archivedOriginals().find((x) => x.title === title)!;
  return { sound: o.patch(), slot: FM1_PRESETS[o.base]() };
}
const SAME = ['Monolith D v1.13', 'Sallen 20 v1.13', 'Wanderer v1.13', 'Io 4 v1.13', 'Vernon 100 v1.13', 'Cassia 1 v1.13', 'Canvas v1.13'];
const EARLIER = ['Oracle V v1.13', 'Expander S v1.13', 'Algo Four v1.13', 'Briefcase 3 v1.13'];

describe('a sound of today\'s engines on its factory patch with devices added around them (#1563)', () => {
  it.each(SAME)('%s: the factory patch, every effect it lacks off, an added Harmonizer off and an added track empty, reached by presets', (title) => {
    const { sound, slot } = pair(title);
    const r = bringToSlot(sound, slot, encode)!;
    expect(r?.around).toBeDefined();
    expect(patchStructure(r.patch)).toBe(patchStructure(slot));
    const added = new Set(r.patch.modules.filter((m) => !sound.modules.some((x) => x.id === m.id)).map((m) => m.id));
    for (const m of r.patch.modules.filter((x) => added.has(x.id))) {
      if (m.type === 'harm') expect(m.bypass).toBe(true);
      if (m.type === 'steps') expect([m.notes?.length ?? 0, m.patterns?.length ?? 0]).toEqual([0, 0]);
    }
    for (const d of drawers(r.patch)) for (const e of effectsOf(r.patch, d)) expect([e.name, !!e.bypass]).toEqual([e.name, true]);
    // (a 1.34 FM-1's 351 values: Cassia 1's drawer preset, with its Duck since D-1682 and its Drive's dc row, holds 187)
    const fit = presetFit(r.patch, slot, title, encode, [], [], { maxValues: PRESET_VALUES_V2_MAX });
    expect('why' in fit ? fit.why : '').toBe('');
  });

  it.each(EARLIER)('%s, an earlier engine than the factory one, is not taken', (title) => {
    const { sound, slot } = pair(title);
    expect(bringToSlot(sound, slot, encode)).toBeNull();
  });

  it('says what it adds and what the factory patch still does otherwise', () => {
    const say = (title: string) => { const { sound, slot } = pair(title); const r = bringToSlot(sound, slot, encode)!; return { off: r.off, around: r.around, differs: r.differs }; };
    expect(say('Monolith D v1.13')).toEqual({ off: ['Drive', 'Chorus', 'Delay', 'Reverb'], around: ['Harmonizer off'], differs: undefined });
    expect(say('Io 4 v1.13')).toEqual({ off: ['Drive', 'Delay', 'Reverb'], around: ['Harmonizer off', 'track PATTERN empty'], differs: undefined });
    expect(say('Sallen 20 v1.13')).toEqual({ off: ['Drive', 'Chorus', 'Delay', 'Reverb'], around: [], differs: ['SWITCH on EDIT (was FX)'] });
    expect(say('Canvas v1.13')).toEqual({ off: ['Delay'], around: ['track PATTERN empty'], differs: ['Canvas › Env L/R curve 0.00 → 1.00', 'PULSER on EDIT (was FX)'] });
  });

  it('a slot whose Harmonizer is on: taken with it off, and presets cannot reach that, said', () => {
    const { sound, slot } = pair('Monolith D v1.13');
    slot.modules.find((m) => m.type === 'harm')!.bypass = false;
    const r = bringToSlot(sound, slot, encode)!;
    const fit = presetFit(r.patch, slot, 'Monolith D v1.13', encode);
    expect('why' in fit ? fit.why : '').toMatch(/Harmonizer/);
  });

  it('a slot with another module added besides them is not taken', () => {
    const { sound, slot } = pair('Monolith D v1.13');
    addModule(slot, DEFS.lfo, 0, 0);
    expect(bringToSlot(sound, slot, encode)).toBeNull();
  });
});
