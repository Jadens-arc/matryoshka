// SPDX-License-Identifier: GPL-3.0-only
// The effect definitions (1.34, Q17, fw-contract.md (b), (d)): the EFFECTS / EFFECT frames, DeviceLink's EFFECTS LIST once
// per connect and EFFECTS PUT of the drawer's effects the FM-1 has not got before PRESET_PUT2, against a stand-in FM-1; and
// DRAWER_NOW (Q1): the editor rebuilds its copy of the drawer as the FM-1 did.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssemblyInst } from './assembly';
import { DeviceLink, needsEffectsText, type DeviceEvent } from './device';
import { applyDrawerNow, currentValues, setFactoryPresets, storePreset, userPresets } from './device-presets';
import { effectDefinition, effectDefinitionInfo } from './effect-def';
import { buildSelectedFactoryBank } from './factory-bank';
import { allFactoryPresets } from './factory-presets';
import { catalogEffectDef, EFFECT_CATALOG, removeEffect } from './fx-drawer';
import { currentDrawerValues, drawerScope } from './fx-preset';
import { drawerFooter } from './fx-preset-format';
import { DEFS } from './modules';
import { validatePatch, type Patch } from './patch';
import { deviceSection } from './patchbin';
import { deviceView } from './poly';
import { decodePresetV2 } from './preset-v2';
import {
  bytesToWords, CMD, EFFECT, EFFECT_CHUNK, EFFECT_FULL, EFFECTS, effectsDelFrame, effectsGetFrame, effectsListFrame, effectsPutFrames, frame, parse,
  parseEffect, parseInfo, PRESET_PUT2,
} from './protocol';
import { defStructureAndOrder, drawerPresetStructure } from './structure';

const u16 = (v: number): number[] => [v & 0xff, (v >> 8) & 0xff];
const u32 = (v: number): number[] => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, v >>> 24];
const name16 = (s: string): number[] => Array.from({ length: 16 }, (_, i) => s.charCodeAt(i) || 0);
const hex = (s: string): number => parseInt(s, 16) >>> 0;

describe('EFFECTS / EFFECT frames', () => {
  it('builds LIST, PUT chunks in order, DEL and GET', () => {
    expect(parse(effectsListFrame())).toEqual({ cmd: EFFECTS, payload: [0] });
    const bytes = Uint8Array.from({ length: 600 }, (_, i) => i & 0xff);
    const chunks = effectsPutFrames('89abcdef', bytes).map((f) => parse(f)!);
    expect(chunks.map((c) => c.cmd)).toEqual([EFFECTS, EFFECTS, EFFECTS]);
    expect(chunks.map((c) => c.payload.slice(0, 9))).toEqual([0, 256, 512].map((off) => [1, 0xef, 0xcd, 0xab, 0x89, ...u16(600), ...u16(off)]));
    expect(chunks.map((c) => c.payload.length - 9)).toEqual([EFFECT_CHUNK, EFFECT_CHUNK, 88]);
    expect(chunks.flatMap((c) => c.payload.slice(9))).toEqual([...bytes]);
    expect(() => effectsPutFrames('89abcdef', new Uint8Array(0))).toThrow();
    expect(parse(effectsDelFrame('00000102', true))!.payload).toEqual([2, 2, 1, 0, 0, 1]);
    expect(parse(effectsDelFrame('00000102', false))!.payload).toEqual([2, 2, 1, 0, 0, 0]);
    expect(parse(effectsGetFrame('00000102', 512))!.payload).toEqual([3, 2, 1, 0, 0, 0, 2]);
  });

  it('parses LIST entries, GET answers and DRAWER_NOW', () => {
    expect(parseEffect([0, ...u16(2), ...u16(40), ...u32(0xdeadbeef), ...u16(0), ...u16(900), 1, ...name16('Drive')]))
      .toEqual({ op: 0, k: 2, count: 40, structure: 'deadbeef', id: 0, len: 900, builtIn: true, stored: false, name: 'Drive' });
    expect(parseEffect([0, ...u16(0), ...u16(1), ...u32(0x0000a001), ...u16(77), ...u16(300), 2, ...name16('My Fuzz')]))
      .toMatchObject({ structure: '0000a001', id: 77, builtIn: false, stored: true, name: 'My Fuzz' });
    expect(parseEffect([3, ...u32(0x0000a001), ...u16(300), ...u16(256), 9, 8, 7])).toEqual({ op: 3, structure: '0000a001', total: 300, offset: 256, bytes: [9, 8, 7] });
    expect(parseEffect([3, ...u32(0x0000a001), 0xff, 0xff, 0, 0])).toEqual({ op: 3, structure: '0000a001', total: null, offset: 0, bytes: [] });
    expect(parseEffect([4, 3, ...u32(0x1234abcd), ...name16('Warm')])).toEqual({ op: 4, device: 3, key: '1234abcd', name: 'Warm' });
    expect(parseEffect([0, 1, 2])).toBeNull();
    expect(parseEffect([9])).toBeNull();
  });
});

type Port = { id: string; name: string; manufacturer: string; state: string; onmidimessage: ((ev: { data: Uint8Array }) => void) | null; send: (d: Uint8Array) => void };

/** a 1.34 FM-1 with the effect store (INFO byte 26: PRESET_V2 | EFFECTS) holding `builtIn` compiled in; `status` the last
 *  PUT chunk's answer (0 stores it) */
function standIn(builtIn: string[], features26 = 1 | 8) {
  const stored = new Map<number, Uint8Array>(), presets = new Map<string, number[]>();
  const sent: { cmd: number; payload: number[] }[] = [];
  const fm1 = { status: 0 };
  let gather: number[] = [], put: number[] = [];
  const inp: Port = { id: 'i', name: 'FM-1', manufacturer: '', state: 'connected', onmidimessage: null, send: () => {} };
  const reply = (cmd: number, payload: number[]): void => void setTimeout(() => inp.onmidimessage?.({ data: frame(cmd, payload) }), 0);
  const info = [1, 128, 255, 3, 1, 128, 0, 31, 74, 1, 34, 0, 2, 0, 0, 48, 0, 0, 0, 0, 0, 0, 0, 0, 0, 8, features26];
  const out: Port = { id: 'o', name: 'FM-1', manufacturer: '', state: 'connected', onmidimessage: null, send: (d) => {
    const p = parse(d)!, x = p.payload;
    sent.push(p);
    if (p.cmd === CMD.hello) reply(CMD.info, info);
    else if (p.cmd === EFFECTS && x[0] === 0) {
      const all = [...builtIn.map((s) => [hex(s), 0, 1] as const), ...[...stored.keys()].map((s, i) => [s, i + 1, 2] as const)];
      all.forEach(([s, id, flags], k) => reply(EFFECT, [0, ...u16(k), ...u16(all.length), ...u32(s), ...u16(id), ...u16(100), flags, ...name16('fx')]));
    } else if (p.cmd === EFFECTS && x[0] === 1) {
      const structure = (x[1] | x[2] << 8 | x[3] << 16 | x[4] << 24) >>> 0, total = x[5] | x[6] << 8, off = x[7] | x[8] << 8;
      if (off !== gather.length) return reply(CMD.ack, [EFFECTS, 1, 1, 0]);
      gather.push(...x.slice(9));
      if (gather.length < total) return reply(CMD.ack, [EFFECTS, 1, 0, 0]);
      const bytes = Uint8Array.from(gather);
      gather = [];
      const ok = effectDefinitionInfo(bytes) && hex(effectDefinitionInfo(bytes)!.structure) === structure;
      if (ok && !fm1.status) stored.set(structure, bytes);
      reply(CMD.ack, [EFFECTS, 1, ok ? fm1.status : 1, 0]);
    } else if (p.cmd === PRESET_PUT2) {
      const k = x[20], count = x[21];
      if (!k) put = [];
      put.push(...x.slice(24));
      if (k === count - 1) presets.set(String.fromCharCode(...x.slice(4, 20).filter(Boolean)), bytesToWords(put));
      reply(CMD.ack, [PRESET_PUT2, k, 0, 0]);
    } else if (p.cmd === CMD.presetDel) reply(CMD.ack, [CMD.presetDel, 0, 8, 0]);
  } };
  return { inp, out, stored, presets, sent, fm1 };
}

async function linked(fm1: ReturnType<typeof standIn>): Promise<DeviceLink> {
  const g = globalThis as unknown as { window?: unknown; navigator: { requestMIDIAccess?: unknown } };
  g.window ??= globalThis;
  g.navigator.requestMIDIAccess = async () => ({ inputs: new Map([['i', fm1.inp]]), outputs: new Map([['o', fm1.out]]), onstatechange: null });
  const link = new DeviceLink();
  await link.connect();
  fm1.sent.length = 0;
  return link;
}

/** two Library effects as a drawer preset carries them (their own copies), the first one built into the FM-1 */
const [entryA, entryB] = EFFECT_CATALOG;
const fx = [entryA, entryB].map((e) => { const def = catalogEffectDef(e); return { name: e.name, structure: defStructureAndOrder(def).structure, def }; });
const base = '1234abcd';
const structure = drawerPresetStructure(base, fx.map((f) => f.structure));
const values = [0.25, 1, -3, ...fx.flatMap((f) => [1, ...f.def.params.map(() => 0.5)]), ...drawerFooter(base, 2)];
/** what went out: EFFECTS by op ('list' / 'put'), the rest by command */
const what = (fm1: ReturnType<typeof standIn>): (string | number)[] => fm1.sent.map((p) => (p.cmd === EFFECTS ? ['list', 'put'][p.payload[0]] : p.cmd));

describe('putPreset to an FM-1 with the effect store (FEATURE26_EFFECTS)', () => {
  it('lists the FM-1\'s effects once per connect and puts only the ones it has not got, before PRESET_PUT2', async () => {
    expect(effectDefinitionInfo(effectDefinition(fx[1].def, fx[1].name).bytes)!.structure).toBe(fx[1].structure);
    const fm1 = standIn([fx[0].structure]);
    const link = await linked(fm1);
    const said: string[] = [];
    link.onStatus = (s) => said.push(s);
    await link.putPreset(structure, 'Warm', values, { fx });
    const puts = Math.ceil(effectDefinition(fx[1].def, fx[1].name).bytes.length / EFFECT_CHUNK);
    expect(what(fm1)).toEqual(['list', ...Array(puts).fill('put'), PRESET_PUT2, CMD.presetDel]);
    expect([...fm1.stored.keys()]).toEqual([hex(fx[1].structure)]);
    expect(decodePresetV2(fm1.presets.get('Warm')!)!.drawer).toEqual(fx.map((f) => f.structure));
    expect(said).toEqual([]);
    // (the same connection: neither the list nor the definition again)
    fm1.sent.length = 0;
    await link.putPreset(structure, 'Warmer', values, { fx });
    expect(what(fm1)).toEqual([PRESET_PUT2, CMD.presetDel]);
    // (connected again: listed again, the stored one among its effects now)
    await link.connect();
    fm1.sent.length = 0;
    await link.putPreset(structure, 'Warm', values, { fx });
    expect(what(fm1)).toEqual(['list', PRESET_PUT2, CMD.presetDel]);
  });

  it('puts the preset all the same when the store has no room, and the status line says what it needs', async () => {
    const fm1 = standIn([]);
    fm1.fm1.status = EFFECT_FULL;
    const link = await linked(fm1);
    const said: string[] = [];
    link.onStatus = (s) => said.push(s);
    await link.putPreset(structure, 'Warm', values, { fx });
    expect(what(fm1).filter((c) => c === 'put').length).toBeGreaterThanOrEqual(2);
    expect(what(fm1).slice(-2)).toEqual([PRESET_PUT2, CMD.presetDel]);
    expect(fm1.presets.has('Warm')).toBe(true);
    expect(fm1.stored.size).toBe(0);
    expect(said).toEqual([needsEffectsText('Warm', [fx[0].name, fx[1].name])]);
    expect(said[0]).toContain(`needs ${fx[0].name} and ${fx[1].name} on the FM-1`);
  });

  it('sends no EFFECTS to a 1.34 FM-1 without the effect store, nor for a preset without a DRAWER section', async () => {
    const fm1 = standIn([], 1);
    const link = await linked(fm1);
    await link.putPreset(structure, 'Warm', values, { fx });
    expect(what(fm1)).toEqual([PRESET_PUT2, CMD.presetDel]);
    const fm2 = standIn([]);
    const link2 = await linked(fm2);
    await link2.putPreset('00c0ffee', 'Long', new Array(200).fill(1));
    expect(what(fm2)).toEqual([PRESET_PUT2, PRESET_PUT2]);
  });

  it('tells the editor of DRAWER_NOW', async () => {
    const fm1 = standIn([]);
    const link = await linked(fm1);
    const events: DeviceEvent[] = [];
    link.onEvent = (e) => events.push(e);
    fm1.inp.onmidimessage!({ data: frame(EFFECT, [4, 2, ...u32(0x1234abcd), ...name16('Warm')]) });
    expect(events).toEqual([{ kind: 'drawerNow', device: 2, key: '1234abcd', name: 'Warm' }]);
    expect(parseInfo(parse(frame(CMD.info, [1, 128, 255, 3, 1, 128, 0, 31, 74, 1, 34, 0, 2, 0, 0, 48, 0, 0, 0, 0, 0, 0, 0, 0, 0, 8, 9]))!)!.features26).toBe(9);
  });
});

describe('DRAWER_NOW in the editor (applyDrawerNow)', () => {
  const bank = buildSelectedFactoryBank();
  const instrument = (): { patch: Patch; a: AssemblyInst } => {
    const patch = validatePatch(JSON.parse(JSON.stringify(bank.find((entry) => entry.name === 'Monolith D')!.patch)), DEFS);
    return { patch, a: patch.assemblies!.find((x) => !!drawerScope(patch, x))! };
  };
  const deviceOf = (p: Patch, a: AssemblyInst): number => deviceSection(p, deviceView(p, true).patch).findIndex((d) => d.asm === a.id);

  beforeEach(() => {
    const memory = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => memory.set(key, value) });
    setFactoryPresets(allFactoryPresets());
  });

  it('rebuilds the drawer as the preset the FM-1 loaded has it, found by key and name', () => {
    const made = instrument();
    const scope = drawerScope(made.patch, made.a)!;
    const gone = scope.effects[0];
    removeEffect(made.patch, gone.id);
    storePreset(made.patch, made.a, 'Lean');
    const lean = userPresets().find((p) => p.name === 'Lean')!;
    expect(lean.fx).toHaveLength(scope.effects.length - 1);

    const { patch, a } = instrument();
    const device = deviceOf(patch, a);
    expect(device).toBeGreaterThanOrEqual(0);
    expect(drawerScope(patch, a)!.effects).toHaveLength(scope.effects.length);
    expect(applyDrawerNow(patch, device, scope.base, 'Other')).toBeNull();
    expect(applyDrawerNow(patch, device, 'ffffffff', 'Lean')).toBeNull();
    expect(applyDrawerNow(patch, device, scope.base, 'lean')).toBe(a);
    const now = drawerScope(patch, a)!;
    expect(now.structure).toBe(lean.structure);
    expect(now.effects.map((e) => e.label)).toEqual(drawerScope(made.patch, made.a)!.effects.map((e) => e.label));
    expect(a.preset).toBe('Lean');
  });

  it('takes the FM-1\'s own record when the editor\'s lists have not got the preset', () => {
    const made = instrument();
    removeEffect(made.patch, drawerScope(made.patch, made.a)!.effects[0].id);
    storePreset(made.patch, made.a, 'Lean');
    const lean = userPresets().find((p) => p.name === 'Lean')!;
    localStorage.setItem('matryoshka.presets', '[]');
    const { patch, a } = instrument();
    const base = drawerScope(patch, a)!.base;
    expect(applyDrawerNow(patch, deviceOf(patch, a), base, 'Lean')).toBeNull();
    expect(applyDrawerNow(patch, deviceOf(patch, a), base, 'Lean', { structure: lean.structure, name: 'Lean', values: lean.values })).toBe(a);
    expect(drawerScope(patch, a)!.structure).toBe(lean.structure);
  });

  it('a 1.33 record of another chain: today\'s Drive, its rows moved over and the dc row off, as the FM-1 rebuilt it (D-1684)', () => {
    // (the owner's HERA 6 2: a v1 FXD1 record of the 1.33 Hera 6 drawer, 5966904f, its Drive without the dc row; here as the
    // FM-1 hands it over after its rebuild, on a Hera 6 whose drawer holds only its Drive)
    const Q = [15073, 655, 65536, 16384, -155538, 0, 65536, 30802, 262144, 0, 131072, 131072, 22282240, 0, 0, 13107, 65536, 65536,
      65536, 2621, 131072, 0, 65536, 16384, 0, 65536, 131072, 328, 21845, 38207, 39322, 5243, 65536, 74711, 65536, 0, 0, 65536, 7864,
      5898, 65536, 65536, 0, 16384000, 65536, 16384, 53084, 0, 0, 262144, 65536, 0, 197, 0, 6554, 524288, 16384, 1048576, 7798784,
      65536, -1310720, 772800512, 620625920, 262144, 1515126784];
    const patch = validatePatch(JSON.parse(JSON.stringify(bank.find((entry) => entry.name === 'Hera 6')!.patch)), DEFS);
    const a = patch.assemblies!.find((x) => !!drawerScope(patch, x))!;
    const factory = drawerScope(patch, a)!;
    expect(factory.structure).toBe('a83a1500');
    for (const e of factory.effects.slice(1)) removeEffect(patch, e.id);
    expect(drawerScope(patch, a)!.effectStructures).toEqual(['6140022f']);
    localStorage.setItem('matryoshka.presets', '[]');
    expect(applyDrawerNow(patch, deviceOf(patch, a), factory.base, 'HERA 6 2', { structure: '5966904f', name: 'HERA 6 2', values: Q.map((v) => v / 65536) })).toBe(a);
    const now = drawerScope(patch, a)!;
    expect(now.structure).toBe('a83a1500');
    expect(now.effectStructures).toEqual(factory.effectStructures);
    const want = [...Q.slice(0, 33), 0, ...Q.slice(33)];   // (the dc row after the Drive's on, at 32: off)
    expect(currentDrawerValues(patch, a, now, currentValues(patch, a)).map((v) => Math.round(v * 65536))).toEqual(want);
  });
});
