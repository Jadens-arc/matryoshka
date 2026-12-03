// SPDX-License-Identifier: GPL-3.0-only
// The sidechain across FM-1s in the factory patches (D-1241): SC OUT on the 808 Kit, the 909 Kit, Verona Drum 1 and Scrounge (a Note Out
// sending CC 119 on channel 16 from the kick row, off, its ARP button a Toggle of it) and DUCK last in every melodic
// instrument's FX drawer (the Compressor at SIDE = MIDI, off). Off, each patch plays sample for sample as without them, in
// the browser engine and the FM-1 engine (engine.c as wasm); the factory drawer presets hold DUCK, a user's drawer preset
// from before it gains it (fx-preset.ts withFactoryDuck); each patch fits the FM-1. The FM-1's side: the emulator
// scenario factorySidechain, tools/engine_exact.sh's factory patches.
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildFm1EngineWasm } from '../scripts/fm1-wasm.mjs';
import { PRESET_VALUES } from '../scripts/factory-region';
import FX_AUDIT from '../factory/fx-audit.json';
import { assembliesOf, bypassAssembly, drawerOf, effectsOf, parentOf, type AssemblyInst } from './assembly';
import { litWhileEnabled, toggleEngaged, toggleTargets } from './buttons';
import { cpuEstimate, CPU_VOICE_TOP } from './cpu';
import { applyPreset, fixPreset } from './device-presets';
import { Engine } from './engine';
import { buildFactoryBank, buildSelectedFactoryBank, SC_OUT_KITS, selectedFactoryProfile, type FactoryMeasurementOptions } from './factory-bank';
import { DUCK_NAME, DUCK_PARAMS, duckPresetEffect } from './factory-duck';
import { factoryRackPresets } from './factory-presets';
import { Fm1Engine } from './fm1-engine';
import { Fm1Bridge } from './fm1-engine-host';
import { drawerScope, legacyEffects } from './fx-preset';
import { drawerPresetInfo, drawerPresetValues } from './fx-preset-format';
import type { Patch } from './patch';
import { DEVICE, deviceBudget, encodePatch, FORMAT_1_33 } from './patchbin';
import { drawerPresetStructure } from './structure';

const SR = 48000;
const BLOCK = 128;
const SLOW_MS = 600_000;
const MELODIC = FX_AUDIT.map((e) => e.name);
const KITS = Object.keys(SC_OUT_KITS);

let wasm: WebAssembly.Module;
beforeAll(() => {
  wasm = new WebAssembly.Module(readFileSync(buildFm1EngineWasm(join(tmpdir(), `factory-sidechain-${process.pid}.wasm`))));
}, 120_000);

/** the selected bank in full (with the kits' patterns), and the same bank built without SC OUT and DUCK */
const withSc = buildSelectedFactoryBank({ full: true });
const plain = ((): { name: string; patch: Patch }[] => {
  const options: Record<string, FactoryMeasurementOptions> = Object.fromEntries(Object.entries(selectedFactoryProfile).map(([name, { configurationId: _id, outputLevel: _level, ...o }]) => [name, o]));
  const bank = buildFactoryBank(options);
  for (const c of bank) {
    const level = withSc.find((x) => x.name === c.name)!.patch.modules.find((m) => m.type === 'output')!.params.level;
    c.patch.modules.find((m) => m.type === 'output')!.params.level = level;
  }
  return bank;
})();
const bankName = (source: string): string => selectedFactoryProfile[source]?.bankName ?? source;
const patchOf = (bank: { name: string; patch: Patch }[], source: string): Patch => structuredClone(bank.find((c) => c.name === bankName(source))!.patch);

/** `secs` of both channels, interleaved, from either engine: `notes` struck at the top (velocity 100) and let go after
 *  `hold` seconds, the transport running */
function render(p: Patch, fm1: boolean, notes: number[], secs: number, hold: number): Float32Array {
  let on: (n: number) => void, off: (n: number) => void, block: (l: Float32Array, r: Float32Array) => void;
  if (fm1) {
    const e = new Fm1Engine(wasm, SR);
    expect(e.apply(new Fm1Bridge().load(p))).toBe(0);
    on = (note) => e.hear({ t: 'on', note, vel: 100 });
    off = (note) => e.hear({ t: 'off', note });
    e.hear({ t: 'transport', on: true });
    block = (l, r) => e.render(l, r);
  } else {
    const e = new Engine(SR);
    e.load(p);
    on = (note) => e.noteOn(note, 100 / 127);
    off = (note) => e.noteOff(note);
    e.transport(true);
    block = (l, r) => e.render(l, r);
  }
  for (const n of notes) on(n);
  const n = Math.ceil((SR * secs) / BLOCK) * BLOCK, out = new Float32Array(n * 2), l = new Float32Array(BLOCK), r = new Float32Array(BLOCK);
  for (let at = 0; at < n; at += BLOCK) {
    if (at === Math.round((SR * hold) / BLOCK) * BLOCK) for (const k of notes) off(k);
    block(l, r);
    for (let i = 0; i < BLOCK; i++) {
      out[2 * (at + i)] = l[i];
      out[2 * (at + i) + 1] = r[i];
    }
  }
  return out;
}
const peakOf = (x: Float32Array): number => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const same = (a: Float32Array, b: Float32Array): boolean => a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
const scOut = (p: Patch) => p.modules.find((m) => m.type === 'nout')!;
const instrument = (p: Patch): AssemblyInst => assembliesOf(p).find((a) => !parentOf(p, a.id) && !!drawerOf(p, a.id))!;
const duckOf = (p: Patch): AssemblyInst => effectsOf(p, drawerOf(p, instrument(p).id)!).at(-1)!;
/** the white keys from F3: every drum machine's rows */
const DRUM_KEYS = [53, 55, 57, 59, 60, 62, 64, 65];

describe('SC OUT in the factory drum machines (D-1241)', () => {
  it.each(KITS)('%s: a Note Out "SC OUT" off, CC 119 on channel 16 from row 1 at F3; the ARP button its Toggle, lit only while it sends', (name) => {
    const p = patchOf(withSc, name), before = patchOf(plain, name);
    const out = scOut(p);
    expect(out).toMatchObject({ name: 'SC OUT', bypass: true });
    expect(out.params).toMatchObject({ send: 1, channel: 16, cc: 119 });
    const feeds = p.cables.filter((c) => c.to.module === out.id).map((c) => [p.modules.find((m) => m.id === c.from.module)!.params.n1, c.from.port, c.to.port]);
    expect(feeds).toEqual([[53, 'g1', 'gate'], [53, 'v1', 'vel']]);
    expect(toggleTargets(p, 'arp')).toEqual([out.id]);
    expect(toggleEngaged(p, 'arp')).toBe(true);   // (engaged = SC OUT bypassed: the LED is dark)
    expect(litWhileEnabled(p, 'arp')).toBe(true);
    expect(p.modules.find((m) => m.type === 'fm1')!.panel?.labels?.arp).toBe('SC OUT');
    // nothing else of the kit changes: every module, every cable, its patterns
    for (const m of before.modules.filter((x) => x.type !== 'fm1')) expect(p.modules.find((x) => x.id === m.id), `${m.type}#${m.id}`).toEqual({ ...m, x: expect.any(Number), y: expect.any(Number) });
    for (const c of before.cables) expect(p.cables, JSON.stringify(c)).toContainEqual(c);
    expect(p.cables.length).toBe(before.cables.length + 2);
    expect(encodePatch(p, true)[1]).toBe(FORMAT_1_33);
  });

  it.each(KITS.flatMap((name) => [false, true].map((fm1) => [name, fm1] as const)))('%s off plays sample for sample as without SC OUT (FM-1 engine: %s)', (name, fm1) => {
    const a = render(patchOf(withSc, name), fm1, DRUM_KEYS, 4, 0.5), b = render(patchOf(plain, name), fm1, DRUM_KEYS, 4, 0.5);
    expect(peakOf(a)).toBeGreaterThan(0.05);
    expect(same(a, b)).toBe(true);
  }, SLOW_MS);

  it.each(KITS)('%s fits the FM-1 as it ships, and with its patterns if it did before, SC OUT off and on', (name) => {
    // (the 909 Kit never fitted with the patterns of bank.json: 4,078 bytes before SC OUT; Scrounge no longer does with its
    // POKE latches, D-1056 amended: 3,925 bytes. Both ship without them, as every kit of UNSHIPPED_PATTERNS does)
    const withPatterns = deviceBudget(patchOf(plain, name)).over.length === 0;
    expect(withPatterns).toBe(name !== '909 Kit' && name !== 'Scrounge');
    const shipped = buildSelectedFactoryBank();
    const forms = [...(withPatterns ? [withSc] : []), shipped].flatMap((bank) => [patchOf(bank, name), patchOf(bank, name)]);
    for (let i = 1; i < forms.length; i += 2) scOut(forms[i]).bypass = false;
    for (const p of forms) {
      const b = deviceBudget(p);
      expect(b.over).toEqual([]);
      expect(encodePatch(p, true).length).toBeLessThanOrEqual(DEVICE.bytes);
      expect(p.modules.length).toBeLessThanOrEqual(DEVICE.modules);
      expect(p.cables.length).toBeLessThanOrEqual(DEVICE.cables);
      expect(cpuEstimate(p).use).toBeLessThanOrEqual(CPU_VOICE_TOP);
    }
  });
});

describe('DUCK in the melodic factory instruments\' FX drawers (D-1241)', () => {
  it.each(MELODIC)('%s: the Compressor "Duck" last in the drawer, off, at SIDE = MIDI on CC 119 channel 16; the instrument keeps its structure', (name) => {
    const p = patchOf(withSc, name), before = patchOf(plain, name);
    const e = duckOf(p);
    expect(e).toMatchObject({ label: DUCK_NAME, bypass: true, kept: [] });
    const mods = e.modules.map((id) => p.modules.find((m) => m.id === id)!);
    expect(mods.map((m) => [m.type, m.stereo, m.bypass])).toEqual([['dyn', true, true]]);
    expect(mods[0].params).toMatchObject({ ...DUCK_PARAMS, sidech: 16, sidemsg: 119, hold: 0.1 });
    expect(effectsOf(p, drawerOf(p, instrument(p).id)!).slice(0, -1).map((x) => x.label)).toEqual(effectsOf(before, drawerOf(before, instrument(before).id)!).map((x) => x.label));
    expect(drawerScope(p, instrument(p))!.base).toBe(drawerScope(before, instrument(before))!.base);
    expect(encodePatch(p, true)[1]).toBe(FORMAT_1_33);
  });

  it.each(MELODIC.flatMap((name) => [false, true].map((fm1) => [name, fm1] as const)))('%s off plays sample for sample as without DUCK (FM-1 engine: %s)', (name, fm1) => {
    const a = render(patchOf(withSc, name), fm1, [48, 60, 64, 67], 2, 1), b = render(patchOf(plain, name), fm1, [48, 60, 64, 67], 2, 1);
    expect(peakOf(a)).toBeGreaterThan(0.01);
    expect(same(a, b)).toBe(true);
  }, SLOW_MS);

  it.each(MELODIC)('%s with DUCK on ducks to CC 119 on channel 16', (name) => {
    const p = patchOf(withSc, name);
    bypassAssembly(p, duckOf(p), false);
    const e = new Engine(SR);
    e.load(p);
    for (const n of [48, 60, 64, 67]) e.noteOn(n, 100 / 127);
    const l = new Float32Array(BLOCK), r = new Float32Array(BLOCK);
    const level = (blocks: number): number => {
      let s = 0;
      for (let b = 0; b < blocks; b++) {
        e.render(l, r);
        s += l.reduce((x, v) => x + v * v, 0) + r.reduce((x, v) => x + v * v, 0);
      }
      return s;
    };
    level(300);
    const open = level(20);
    e.sideMidi(16, 119, 127);
    level(4);
    const ducked = level(20);
    expect(10 * Math.log10(ducked / open)).toBeLessThan(-6);
  });

  it.each(MELODIC)('%s fits the FM-1, DUCK off and on', (name) => {
    const off = patchOf(withSc, name), on = patchOf(withSc, name);
    bypassAssembly(on, duckOf(on), false);
    for (const p of [off, on]) {
      expect(deviceBudget(p).over).toEqual([]);
      expect(encodePatch(p, true).length).toBeLessThanOrEqual(DEVICE.bytes);
      expect(p.modules.length).toBeLessThanOrEqual(DEVICE.modules);
    }
  });

  it('every factory drawer preset holds DUCK off as made (Cassia 1\'s too, 187 values with its Drive\'s dc row: a factory preset holds up to 351, D-1682, #1513) and matches its factory patch\'s drawer, so it lists and loads there', () => {
    const shipped = buildSelectedFactoryBank();
    let n = 0;
    for (const c of shipped) {
      const a = assembliesOf(c.patch).find((x) => !parentOf(c.patch, x.id) && !!drawerOf(c.patch, x.id));
      const scope = a && drawerScope(c.patch, a);
      if (!a || !scope) continue;
      for (const x of factoryRackPresets().filter((y) => drawerPresetInfo(y)?.baseStructure === scope.base)) {
        expect(x.structure, `${c.name} ${x.name}`).toBe(scope.structure);
        expect(x.fx?.at(-1)?.name, `${c.name} ${x.name}`).toBe(DUCK_NAME);
        expect(x.values.length).toBeLessThanOrEqual(PRESET_VALUES);
        if (c.name === 'Cassia 1') expect(x.values.length, x.name).toBe(187);
        const p = structuredClone(c.patch), inst = assembliesOf(p).find((y) => y.id === a.id)!;
        expect(applyPreset(p, inst, x), `${c.name} ${x.name}`).toBe(true);
        expect(duckOf(p)).toMatchObject({ label: DUCK_NAME, bypass: true });
        n++;
      }
    }
    expect(n).toBeGreaterThan(100);
  });

  it('a drawer preset saved before DUCK (its stages only) gains DUCK, off as made; its own values stay', () => {
    const shipped = buildSelectedFactoryBank();
    const c = shipped.find((x) => x.name === 'Hera 6')!;
    const scope = drawerScope(c.patch, instrument(c.patch))!;
    const old = scope.effects.slice(0, -1);
    const stages = legacyEffects(['drive', 'delay', 'reverb']);
    expect(old.map((e) => e.label)).toEqual(['Drive', 'Delay', 'Reverb']);
    const rows = Array.from({ length: 40 }, (_, i) => i / 40);
    const fx = stages.map((s, i) => ({ on: i === 1, values: Array.from({ length: s.def.params.length }, () => 0.5) }));
    const values = drawerPresetValues(scope.base, rows.slice(0, 0), fx);
    const before = { structure: drawerPresetStructure(scope.base, stages.map((s) => s.structure)), name: 'Mine', values };
    const moved = fixPreset(before)!;
    expect(moved.structure).toBe(drawerPresetStructure(scope.base, [...stages.map((s) => s.structure), duckPresetEffect().effect.structure]));
    expect(moved.values).toEqual(drawerPresetValues(scope.base, [], [...fx, { on: false, values: duckPresetEffect().values }]));
    expect(fixPreset(moved)).toEqual(moved);
  });
});
