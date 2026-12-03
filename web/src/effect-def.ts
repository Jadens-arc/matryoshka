// SPDX-License-Identifier: GPL-3.0-only
// Effect definitions for the FM-1 (Q17, #1546): what the FM-1 needs to put an effect into an instrument's FX drawer when a
// drawer preset names an effect the drawer does not hold (Q1, #1544, firmware/src/drawer.c). One definition record,
// EFD1, per effect structure (structure.ts, the number FXD1 hashes and a v2 preset's DRAWER section lists):
//
//   u32 'EFD1' (0x31444645)  u32 structure  u8 format (the body's patch format)  u8 flags (bit 0: the 1.27 stereo-dry
//   form, bit 1: a legacy 1.26 form)  u8 ntargets  u8 nports  char name[16] (the Library's name, zero padded)
//   nports x { u8 jack (0 in L, 1 in R, 2 out L, 3 out R), u8 module, u8 port }   (the chain's endpoints, fx-drawer.ts
//                            chainIns / chainOuts: a jack can be several endpoints, a jack's `also`)
//   u8 targets[ntargets]     (the modules its on/off switches: rack-plan.ts, helpers left out; [] ordinary bypass)
//   u16 len, len bytes       (the body: a patch binary, patchbin.ts, of the effect alone in a new patch's Output drawer)
//
// Every module index is the body's. The body's device extras name the effect's members (its modules) and its device
// page; the FM-1 takes those, the cables between them and their side entries, and leaves the rest of the body (the
// Output and the chain cables to it). The firmware compiles the Library's factory effects in (fx_builtin.h,
// scripts/export-defs.ts); the editor sends the user's own (protocol.ts effectsPutFrames) before a preset that needs them.
import { allModules, type AssemblyDef, type AssemblyInst } from './assembly';
import { addDrawer, chainIns, chainOuts, insertEffect } from './fx-drawer';
import { DEFS } from './modules';
import { addModule, emptyPatch, type Patch } from './patch';
import { encodePatch, layout } from './patchbin';
import { rackPlan } from './rack-plan';
import { structureOf } from './structure';

export const EFD1_MAGIC = 0x31444645;
export const EFD1_NAME = 16;
/** an EFD1 record's longest (the effect store's payload, patstore.c PT_MAX) */
export const EFD1_MAX = 2048;
export const EFD1_FLAG_STEREO_DRY = 1;
export const EFD1_FLAG_LEGACY = 2;

export interface EffectDefinition {
  /** the effect's structure, as 8 hex digits (structure.ts) */
  structure: string;
  name: string;
  /** the EFD1 record */
  bytes: Uint8Array;
}

/** the effect `def` alone in a patch of only an Output (no Main: the body keeps no panel), in its Output drawer, as the
 *  body is made from */
function bodyPatch(def: AssemblyDef): { p: Patch; e: AssemblyInst } {
  const p = emptyPatch('effect');
  addModule(p, DEFS.output, 0, 0);
  const d = addDrawer(p, 'output');
  const e = insertEffect(p, d, { def: structuredClone(def) });
  return { p, e };
}

/** the EFD1 record of effect `def` under `name` (the Library's), flags EFD1_FLAG_*; throws when it cannot be one (a
 *  module the body leaves out, a record past EFD1_MAX) */
export function effectDefinition(def: AssemblyDef, name: string, flags = 0): EffectDefinition {
  const { p, e } = bodyPatch(def);
  const body = encodePatch(p, true, 0, 1);
  const index = new Map(layout(p).p.modules.map((m, i) => [m.id, i]));
  const at = (id: number): number => {
    const i = index.get(id);
    if (i === undefined || i > 255) throw new Error(`${name}: module ${id} is not in the body`);
    return i;
  };
  for (const id of allModules(p, e)) at(id);
  const ports: number[] = [];
  const typeOf = (id: number): string => p.modules.find((m) => m.id === id)!.type;
  for (const ch of [0, 1] as const) {
    for (const t of chainIns(e, ch)) ports.push(ch, at(t.module), DEFS[typeOf(t.module)].inputs.findIndex((q) => q.name === t.port));
    for (const t of chainOuts(e, ch)) ports.push(2 + ch, at(t.module), DEFS[typeOf(t.module)].outputs.findIndex((q) => q.name === t.port));
  }
  if (ports.some((v) => v < 0)) throw new Error(`${name}: a chain port the module has not got`);
  const targets = (rackPlan(p)?.effects.find((x) => x.asm === e.id)?.targets ?? []).map(at);
  const structure = structureOf(p, e);
  const nm = new TextEncoder().encode(name.slice(0, EFD1_NAME));
  const n = 28 + ports.length + targets.length + 2 + body.length;
  if (n > EFD1_MAX) throw new Error(`${name}: its definition is ${n} bytes, more than ${EFD1_MAX}`);
  const out = new Uint8Array(n);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, EFD1_MAGIC, true);
  dv.setUint32(4, parseInt(structure, 16) >>> 0, true);
  out[8] = body[1];
  out[9] = flags;
  out[10] = targets.length;
  out[11] = ports.length / 3;
  out.set(nm, 12);
  let w = 28;
  out.set(ports, w);
  w += ports.length;
  out.set(targets, w);
  w += targets.length;
  dv.setUint16(w, body.length, true);
  out.set(body, w + 2);
  return { structure, name, bytes: out };
}

/** an EFD1 record's structure (8 hex digits) and name, null when it is not one */
export function effectDefinitionInfo(bytes: Uint8Array): { structure: string; name: string; format: number } | null {
  if (bytes.length < 30) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== EFD1_MAGIC) return null;
  const at = 28 + 3 * bytes[11] + bytes[10];
  if (at + 2 > bytes.length || at + 2 + dv.getUint16(at, true) !== bytes.length) return null;
  const nm = bytes.subarray(12, 28);
  const end = nm.indexOf(0);
  return {
    structure: dv.getUint32(4, true).toString(16).padStart(8, '0'),
    name: new TextDecoder().decode(end < 0 ? nm : nm.subarray(0, end)),
    format: bytes[8],
  };
}
