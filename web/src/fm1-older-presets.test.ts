// SPDX-License-Identifier: GPL-3.0-only
// The FM-1's presets made on older versions (Q16, issue #1541): counted on connect for the pinned banner; Update writes
// each back translated for today's version, the original onto the Replaced history, with one Undo; a clash of names
// merges equal values and keeps both otherwise, the older one named with its version (Q20). Against the stand-in FM-1.
import { beforeEach, describe, expect, it } from 'vitest';
import { relocatedPatches } from './community-factory';
import { DeviceLink } from './device';
import { currentValues, replacedPresets, setFactoryPresets } from './device-presets';
import { fm1TaggedName, olderOnFm1, olderOnFm1Text, updateOlderOnFm1 } from './fm1-older-presets';
import { currentVersion, identityOf, translate } from './instrument';
import type { Patch } from './patch';
import { FM1_PRESETS } from './presets';
import { structureOf } from './structure';
import { PaletteFm1 } from './test-palette-fm1';

const mem = new Map<string, string>();
const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
beforeEach(() => {
  mem.clear();
  (globalThis as { localStorage?: unknown }).localStorage = storage;
  setFactoryPresets([]);
});

async function linked() {
  const fm1 = new PaletteFm1();
  const g = globalThis as unknown as { window?: unknown; navigator: { requestMIDIAccess?: unknown } };
  g.window ??= globalThis;
  g.navigator.requestMIDIAccess = async () => ({ inputs: new Map([[fm1.i.id, fm1.i]]), outputs: new Map([[fm1.o.id, fm1.o]]), onstatechange: null });
  const link = new DeviceLink();
  await link.connect();
  return { fm1, link };
}

const q16 = (values: readonly number[]): number[] => values.map((v) => Math.round(v * 65536));
const engine = (p: Patch) => p.assemblies!.find((a) => a.name === 'Algo Four' && !a.drawer)!;
/** the archived Algo Four original's engine: an older version of the factory Algo Four, its values moved */
function older(): { structure: string; values: number[] } {
  const p = relocatedPatches['Algo Four'](), a = engine(p);
  return { structure: structureOf(p, a), values: currentValues(p, a).map((v, i) => (i === 0 ? v * 0.9 : v)) };
}
const today = (): string => { const p = FM1_PRESETS['Algo Four'](); return structureOf(p, engine(p)); };

describe('the FM-1\'s presets made on older versions (owner 2026-12-02, Q16)', () => {
  it('counts the older ones, translated for today\'s version; today\'s and unknown ones are left out', async () => {
    const { fm1, link } = await linked();
    const o = older(), now = today(), fresh = currentValues(FM1_PRESETS['Algo Four'](), engine(FM1_PRESETS['Algo Four']()));
    fm1.presets.push({ structure: o.structure, name: 'Velour', q16: q16(o.values) }, { structure: now, name: 'Glass', q16: q16(fresh) });
    const list = await olderOnFm1(link);
    expect(list.map((x) => [x.original.name, x.update.structure, x.update.name])).toEqual([['Velour', now, 'Velour']]);
    const want = translate(list[0].original.values, o.structure, now, identityOf(now))!;
    list[0].update.values.forEach((v, i) => expect(v).toBeCloseTo(want.values[i], 6));
    expect(currentVersion(identityOf(o.structure))?.structure).toBe(now);
    expect(olderOnFm1Text(list.length)).toBe('1 preset on your FM-1 was made on older versions');
    expect(olderOnFm1Text(3)).toBe('3 presets on your FM-1 were made on older versions');
  });

  it('Update writes each back for today\'s version, takes the original off the FM-1 onto the Replaced history; Undo puts it back', async () => {
    const { fm1, link } = await linked();
    const o = older(), now = today();
    fm1.presets.push({ structure: o.structure, name: 'Velour', q16: q16(o.values) });
    const r = await updateOlderOnFm1(await olderOnFm1(link), link);
    await fm1.quiet();
    expect(r.updated).toBe(1);
    expect(r.line).toMatch(/^1 preset on the FM-1 updated to the current versions \(Velour\).*the originals are in Library › Presets › Replaced$/);
    expect(fm1.presets.map((x) => [x.structure, x.name])).toEqual([[now, 'Velour']]);
    expect(replacedPresets().map((x) => [x.preset.structure, x.preset.name, x.browser, q16(x.fm1!)])).toEqual([[o.structure, 'Velour', false, q16(o.values)]]);
    expect(await olderOnFm1(link)).toEqual([]);
    expect(await r.undo()).toBe('The FM-1\'s presets are back as they were made');
    await fm1.quiet();
    expect(fm1.presets.map((x) => [x.structure, x.name, x.q16])).toEqual([[o.structure, 'Velour', q16(o.values)]]);
    expect(replacedPresets()).toEqual([]);
  });

  it('a name today\'s version holds: equal values merge, other values keep both, the older named with its version (Q20)', async () => {
    const { fm1, link } = await linked();
    const o = older(), now = today();
    const [x] = await (async () => { fm1.presets.push({ structure: o.structure, name: 'Velour', q16: q16(o.values) }); return olderOnFm1(link); })();
    // (the same values there already: merged into it, the original gone)
    fm1.presets.push({ structure: now, name: 'Velour', q16: q16(x.update.values) });
    const merged = await updateOlderOnFm1([x], link);
    await fm1.quiet();
    expect(merged.line).toContain('merged with the current version\'s preset of the same name and values: Velour');
    expect(fm1.presets.map((p) => [p.structure, p.name])).toEqual([[now, 'Velour']]);
    // (other values there: both kept)
    await merged.undo();
    await fm1.quiet();
    fm1.presets = fm1.presets.map((p) => (p.structure === now ? { ...p, q16: q16(x.update.values.map((v) => v + 0.01)) } : p));
    const both = await updateOlderOnFm1([x], link);
    await fm1.quiet();
    const tagged = fm1TaggedName('Velour', x.tag);
    expect(tagged).toBe(`Velour (${x.tag})`);
    expect(both.line).toContain(`kept beside the current version's preset of that name: ${tagged}`);
    expect(fm1.presets.map((p) => [p.structure, p.name]).sort()).toEqual([[now, 'Velour'], [now, tagged]].sort());
  });

  it('a tagged name fits the FM-1\'s 16 characters, the tag kept whole', () => {
    expect(fm1TaggedName('Velour Bass Deluxe', 'v1.13')).toBe('Velour B (v1.13)');
    expect(fm1TaggedName('Pad', 'v2')).toBe('Pad (v2)');
  });
});
