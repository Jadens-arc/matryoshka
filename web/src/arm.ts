// SPDX-License-Identifier: GPL-3.0-only
// Arming as a set (#190, docs/ledger/vocabulary.md "Arm"): any device with a keys input can be armed, several at once. While any device
// is armed only armed devices hear Main's keys, cable or not; while none is, the cables decide. Arming reroutes only Main:
// other key sources (Steps tracks, Arpeggiators) keep playing what they drive. A device whose keys come through key sources
// (a track, an Arpeggiator in front of an instrument) arms them with it (#395, armedWith); an Arpeggiator alone is not armed. The engine plays the arm as a patch
// transform (armView): Main's keys cables into unarmed devices go, Main's keys into each armed device's keys input come;
// a Voicing set to its own MIDI channel keeps Main's keys cable, so it hears that channel whatever is armed (D-1367).
// The editor draws exactly what the arm routes (armDrawing, #418, docs/ledger/editor.md D-641). Not saved, no undo.
// An engine no keys cable reaches is not armed, in the editor or on the FM-1 (noKeysReach, docs/ledger/steps.md D-818).
import { assembliesOf, assemblyById, deviceModules, parentOf, targetsOf, type AssemblyInst } from './assembly';
import { instIsEngine } from './engines';
import { DEFS } from './modules';
import { ARM_WORDS, polyCfg, type Cable, type ModuleDef, type Patch } from './patch';
import { deviceView, keyed, keysInto } from './poly';
import './device-shown';   // (what the FM-1 shows, for the device compile pass)

/** a device's key, as pages.ts names devices: `a<id>` an assembly, `m<id>` a module */
export type DeviceKey = string;

const kindIn = (p: Patch, defs: Record<string, ModuleDef>, module: number, port: string): string | undefined =>
  defs[p.modules.find((m) => m.id === module)?.type ?? '']?.inputs.find((x) => x.name === port)?.kind;

/** the outermost assembly holding a module, or none */
function outerOf(p: Patch, module: number): AssemblyInst | undefined {
  let a = assembliesOf(p).find((x) => x.modules.includes(module));
  for (let up = a && parentOf(p, a.id); up; up = parentOf(p, up.id)) a = up;
  return a;
}

/** the device a module belongs to: its outermost assembly, else itself */
export const deviceOfModule = (p: Patch, module: number): DeviceKey => {
  const a = outerOf(p, module);
  return a ? `a${a.id}` : `m${module}`;
};

/** where Main's keys go when the device is armed: the targets of its keys inputs (none: it cannot be armed) */
export function keysTargets(p: Patch, key: DeviceKey, defs: Record<string, ModuleDef> = DEFS): { module: number; port: string }[] {
  const id = Number(key.slice(1));
  if (key[0] === 'a') {
    const a = assemblyById(p, id);
    if (!a || parentOf(p, a.id)) return [];
    return a.inputs.filter((r) => kindIn(p, defs, r.module, r.port) === 'keys').flatMap(targetsOf);
  }
  const m = p.modules.find((x) => x.id === id);
  if (!m || m.type === 'fm1') return []; // (a module inside an assembly can be armed on its own, as a Steps track's card arms it)
  return (defs[m.type]?.inputs ?? []).filter((x) => x.kind === 'keys').map((x) => ({ module: id, port: x.name }));
}

/** an engine none of whose Voicings or Drum maps has a keys source (Main's keys or a Steps track, directly or through an
 * Arpeggiator: poly.ts keyed, keysInto). The device form leaves its Voicing out (poly.ts deviceView), so the FM-1 cannot
 * play it from the keys (#215) */
export function engineUnreached(p: Patch, a: AssemblyInst): boolean {
  if (!instIsEngine(p, a)) return false;
  const ids = new Set(deviceModules(p, a));   // (its FX drawer holds no Voicing or Drum map)
  return !p.modules.some((m) => ids.has(m.id) && ((m.type === 'alloc' && keyed(p, m)) || (m.type === 'drummap' && keysInto(p, m) !== null)));
}

/** a device that says NO KEYS REACH THIS DEVICE and is not armed (D-905, D-818): a top-level engine no keys cable reaches,
 * the device the editor marks in the patch it sends (patchbin.ts KEYS_UNREACHED, KEYS_UNREACHED_TRACK), also when a Steps
 * track drives it through other cables such as pitch and gate (#633). Arming it would route Main's keys into a Voicing the
 * FM-1 does not have, so the editor would play it and the FM-1 would not */
export function noKeysReach(p: Patch, key: DeviceKey): boolean {
  if (key[0] !== 'a') return false;
  const a = assemblyById(p, Number(key.slice(1)));
  return !!a && !parentOf(p, a.id) && engineUnreached(p, a);
}

/** the key sources that are never armed alone (#395): an Arpeggiator, a Harmonizer (#598); each is armed with what it plays */
const KEY_SOURCES = new Set(['arp', 'harm']);
/** a device that can be armed: it has a keys input, is not an Arpeggiator or a Harmonizer alone (KEY_SOURCES) and is not
 * an engine no keys cable reaches (noKeysReach) */
export const armable = (p: Patch, key: DeviceKey, defs: Record<string, ModuleDef> = DEFS): boolean =>
  !(key[0] === 'm' && KEY_SOURCES.has(p.modules.find((m) => m.id === Number(key.slice(1)))?.type ?? '')) && keysTargets(p, key, defs).length > 0 && !noKeysReach(p, key);

/** the key sources a keys input is fed through, back to Main (#395): the modules whose keys output cables into it, and theirs */
function feeders(p: Patch, t: { module: number; port: string }, defs: Record<string, ModuleDef>, out: Set<number>): void {
  for (const c of p.cables) {
    if (c.to.module !== t.module || c.to.port !== t.port || out.has(c.from.module)) continue;
    const m = p.modules.find((x) => x.id === c.from.module);
    if (!m || m.type === 'fm1' || defs[m.type]?.outputs.find((o) => o.name === c.from.port)?.kind !== 'keys') continue;
    out.add(m.id);
    for (const x of defs[m.type]?.inputs ?? []) if (x.kind === 'keys') feeders(p, { module: m.id, port: x.name }, defs, out);
  }
}

/** what arming these devices arms (#395): each armable one, and as modules the key sources its keys come through (the track
 * and the Arpeggiator in front of an instrument), so Main's keys reach it the way its cables take them */
export function armedWith(p: Patch, armed: Iterable<DeviceKey>, defs: Record<string, ModuleDef> = DEFS): DeviceKey[] {
  const list = keepArmed(p, armed, defs);
  const via = new Set<number>();
  for (const k of list) for (const t of keysTargets(p, k, defs)) feeders(p, t, defs, via);
  return [...new Set([...list, ...[...via].map((id) => `m${id}`)])];
}

/** every armable device of a patch, modules then assemblies */
export function armableDevices(p: Patch, defs: Record<string, ModuleDef> = DEFS): DeviceKey[] {
  const keys = [...p.modules.filter((m) => !outerOf(p, m.id)).map((m) => `m${m.id}`), ...assembliesOf(p).map((a) => `a${a.id}`)];
  return keys.filter((k) => armable(p, k, defs));
}

/** the armed set with the devices that are gone or cannot be armed any more left out */
export const keepArmed = (p: Patch, armed: Iterable<DeviceKey>, defs: Record<string, ModuleDef> = DEFS): DeviceKey[] =>
  [...new Set(armed)].filter((k) => armable(p, k, defs));

/** whether a cable carries Main's keys */
const fromMainKeys = (p: Patch, c: Cable): boolean => c.from.port === 'keys' && p.modules.find((m) => m.id === c.from.module)?.type === 'fm1';

/** a Voicing set to its own MIDI channel: it takes that channel's notes whatever is armed (D-1367, engine.c takes_main), so
 * the arm leaves Main's keys cable into it (another FM-1's Note Out playing a sidechain Voicing while a track is armed) */
const ownChannel = (p: Patch, module: number): boolean => {
  const m = p.modules.find((x) => x.id === module);
  return m?.type === 'alloc' && !!polyCfg(m).channel;
};

/** Main's keys cables the arm overrides (into devices not armed, but a Voicing on its own channel), while any device is
 * armed; none while none is */
export function mutedCables(p: Patch, armed: Iterable<DeviceKey>, defs: Record<string, ModuleDef> = DEFS): Cable[] {
  const on = new Set(armedWith(p, armed, defs));
  if (!on.size) return [];
  return p.cables.filter((c) => fromMainKeys(p, c) && !on.has(deviceOfModule(p, c.to.module)) && !on.has(`m${c.to.module}`) && !ownChannel(p, c.to.module));
}

/** the virtual cables the arm adds: Main's keys into each armed device's keys targets not cabled from Main already */
export function virtualCables(p: Patch, armed: Iterable<DeviceKey>, defs: Record<string, ModuleDef> = DEFS): Cable[] {
  const main = p.modules.find((m) => m.type === 'fm1');
  if (!main) return [];
  const out: Cable[] = [];
  for (const k of armedWith(p, armed, defs))
    for (const t of keysTargets(p, k, defs))
      // (a keys input another key source cables into keeps it: an input takes one source of keys)
      if (!p.cables.some((c) => c.to.module === t.module && c.to.port === t.port) && !out.some((c) => c.to.module === t.module && c.to.port === t.port))
        out.push({ from: { module: main.id, port: 'keys' }, to: { module: t.module, port: t.port } });
  return out;
}

/** what the editor draws for the arm (#418): nothing but what the arm routes, as cabling */
export interface ArmDrawing {
  /** the virtual cables, each into the jack it goes into (`virtualCables`) */
  virtual: Cable[];
  /** the cables Main's keys travel while the arm is on: Main's keys cables into armed devices, and on from every key
   * source they reach (a track, an Arpeggiator) through its keys outputs */
  live: Cable[];
  /** Main's keys cables the arm overrides (`mutedCables`) */
  muted: Cable[];
  /** the devices armed with the user's choice, not by it: the key sources in front of an armed device (`armedWith`
   * less the armed set) */
  with: DeviceKey[];
}

/** the editor's drawing of the arm (#418): every cable the arm routes Main's keys over, and nothing else */
export function armDrawing(p: Patch, armed: Iterable<DeviceKey>, defs: Record<string, ModuleDef> = DEFS): ArmDrawing {
  const list = keepArmed(p, armed, defs);
  if (!list.length) return { virtual: [], live: [], muted: [], with: [] };
  const on = new Set(armedWith(p, list, defs));
  const virtual = virtualCables(p, list, defs);
  const muted = new Set(mutedCables(p, list, defs));
  const live: Cable[] = [];
  const reached = new Set<number>();
  const queue: number[] = [];
  const reach = (c: Cable): void => {
    live.push(c);
    if (!reached.has(c.to.module)) { reached.add(c.to.module); queue.push(c.to.module); }
  };
  for (const c of p.cables) if (fromMainKeys(p, c) && !muted.has(c)) reach(c);
  for (const c of virtual) if (!reached.has(c.to.module)) { reached.add(c.to.module); queue.push(c.to.module); }
  // on from each key source the keys reach: what its keys outputs cable into carries Main's keys too
  for (let m = queue.shift(); m !== undefined; m = queue.shift()) {
    const type = p.modules.find((x) => x.id === m)?.type ?? '';
    if (type === 'fm1') continue;
    const outs = (defs[type]?.outputs ?? []).filter((o) => o.kind === 'keys').map((o) => o.name);
    if (outs.length) for (const c of p.cables) if (c.from.module === m && outs.includes(c.from.port)) reach(c);
  }
  return { virtual, live, muted: [...muted], with: [...on].filter((k) => !list.includes(k)) };
}

/** the patch as the engine plays it while these devices are armed: the same patch when none is */
export function armView(p: Patch, armed: Iterable<DeviceKey>, defs: Record<string, ModuleDef> = DEFS): Patch {
  const list = keepArmed(p, armed, defs);
  if (!list.length) return p;
  const muted = new Set(mutedCables(p, list, defs));
  return { ...p, cables: [...p.cables.filter((c) => !muted.has(c)), ...virtualCables(p, list, defs)] };
}

/** the armed devices as the FM-1 takes them (#191, engine.c eng_arm_mask): a mask of their modules' indices in the device
 * form, as ARM_WORDS 32-bit words (word k: modules 32k..32k+31; the FM-1's 254, #721, #1286) */
export function armMask(p: Patch, armed: Iterable<DeviceKey>, defs: Record<string, ModuleDef> = DEFS): number[] {
  const index = new Map(deviceView(p, true).patch.modules.map((m, i) => [m.id, i]));
  const words = new Array<number>(ARM_WORDS).fill(0);
  for (const k of armedWith(p, armed, defs)) {
    const id = Number(k.slice(1));
    const a = k[0] === 'a' ? assemblyById(p, id) : undefined;
    for (const m of a ? deviceModules(p, a) : [id]) {   // (an instrument's device: its drawer's effects are devices of their own, never armed)
      const i = index.get(m);
      if (i !== undefined && i < 32 * ARM_WORDS) words[i >> 5] |= 1 << (i & 31);
    }
  }
  return words.map((w) => w >>> 0);
}

/** the reverse: the devices whose modules a mask from the FM-1 names, less the ones armed only as another's key source.
 * An Arpeggiator (a Harmonizer the same) in the mask stands for the devices its keys play (#418): the FM-1 arms an instrument as its key sources
 * (engine.c eng_arms names the track and the Arpeggiator in front of it, not its own modules), so the instrument is what
 * was armed */
export function armedFromMask(p: Patch, words: readonly number[], defs: Record<string, ModuleDef> = DEFS): DeviceKey[] {
  const mods = deviceView(p, true).patch.modules;
  const keys = new Set<DeviceKey>();
  mods.forEach((m, i) => {
    const on = ((words[i >> 5] ?? 0) >>> (i & 31)) & 1;
    if (!on || !p.modules.some((x) => x.id === m.id)) return;
    keys.add(deviceOfModule(p, m.id));
    const type = p.modules.find((x) => x.id === m.id)?.type ?? '';
    if (KEY_SOURCES.has(type))
      for (const c of p.cables)
        if (c.from.module === m.id && defs[type]?.outputs.find((o) => o.name === c.from.port)?.kind === 'keys') keys.add(deviceOfModule(p, c.to.module));
  });
  const list = keepArmed(p, keys, defs);
  return list.filter((k) => !armedWith(p, list.filter((x) => x !== k), defs).includes(k));
}
