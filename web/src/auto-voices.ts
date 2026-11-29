// SPDX-License-Identifier: GPL-3.0-only
// Voices outside assemblies (owner 2026-11-29, D-1270): a Voicing cabled into plain modules on the canvas makes the
// modules it drives into voices. Polyphony is a poly assembly (poly.ts, D-414); this makes one for the user. The modules
// that become per voice are the voice chain: every top-level module the Voicing's outputs reach, following the cables
// downstream. It stops before the Output, before an effect that plays the mix (a Reverb, a Delay, a Chorus, a drawer's
// effects), and before anything already in an assembly. A module that only modulates the chain from outside (a free LFO)
// is never reached, so it stays shared. The editor groups the chain when a cable from a Voicing lands (editor.ts
// voicesAfterCable) and offers it when a patch opens with a Voicing feeding plain modules (main.ts loadNamed).
import { addMember, assemblyOf, deviceModules, makeAssembly, parentOf, type AssemblyInst } from './assembly';
import { effectKind } from './fx-drawer';
import { ALLOC, MAX_POLY, polyGroups, setPoly } from './poly';
import { connect, EDITOR_ONLY, polyCfg, SHARED_TYPES, type ModuleDef, type ModuleInst, type Patch } from './patch';

/** the name a made group takes (its frame reads "voices ×N": the name and the voice count badge) */
export const VOICES_NAME = 'voices';

/** effect module types that shape one voice's sound: a polysynth has one per voice, so the chain goes through them */
const VOICE_SHAPERS = new Set(['filter', 'ladder', 'vowel', 'shape', 'comb', 'modal']);
/** other module types the chain stops before: tools that work on the mix */
const MIX_TOOLS = new Set(['stutil']);

/** the chain stops before a module of this type: the Main module, a Voicing, the Output, the note helpers and the shared
 *  effects (SHARED_TYPES), editor-only modules, and the Library's audio effects except the voice shapers */
function stopsAt(type: string): boolean {
  if (type === 'fm1' || type === ALLOC || SHARED_TYPES.has(type) || EDITOR_ONLY.has(type) || MIX_TOOLS.has(type)) return true;
  return !VOICE_SHAPERS.has(type) && effectKind(type) !== null;
}

/** every top-level module a Voicing reaches downstream from `from` (default: its own outputs' far ends), without the stops
 *  (stopsAt, a module in an assembly) */
function reach(p: Patch, voicing: number, from?: readonly number[]): Set<number> {
  const byId = new Map(p.modules.map((m) => [m.id, m]));
  const out = new Map<number, number[]>();
  for (const c of p.cables) {
    const list = out.get(c.from.module);
    if (list) list.push(c.to.module);
    else out.set(c.from.module, [c.to.module]);
  }
  const seen = new Set<number>();
  const todo: number[] = [];
  const visit = (ids: readonly number[]): void => {
    for (const id of ids) {
      const m = byId.get(id);
      if (!m || seen.has(id) || id === voicing || stopsAt(m.type) || assemblyOf(p, id)) continue;
      seen.add(id);
      todo.push(id);
    }
  };
  visit(from ?? out.get(voicing) ?? []);
  while (todo.length) visit(out.get(todo.pop()!) ?? []);
  return seen;
}

export interface VoiceChain {
  /** the modules that become per voice, in module order */
  modules: number[];
  /** modules the Voicing reaches that stay out, each with the reason */
  left: { module: number; why: string }[];
}

/** what a Voicing makes per voice (the top of this file); `from`: only the part downstream of these modules (the ones a new
 *  cable from it lands on). A module another Voicing reaches too is left out: which one would play it is not clear */
export function voiceChain(p: Patch, voicing: ModuleInst, from?: readonly number[]): VoiceChain {
  const mine = reach(p, voicing.id, from);
  const left: VoiceChain['left'] = [];
  for (const other of p.modules) {
    if (other.type !== ALLOC || other.id === voicing.id || !mine.size) continue;
    for (const id of reach(p, other.id)) {
      if (!mine.delete(id)) continue;
      left.push({ module: id, why: `${other.name ? `"${other.name}"` : 'another Voicing'} plays it too: drag it into the voices frame you want` });
    }
  }
  return { modules: p.modules.filter((m) => mine.has(m.id)).map((m) => m.id), left };
}

export type VoicesResult =
  | { kind: 'made' | 'joined'; asm: AssemblyInst; modules: number[]; left: VoiceChain['left'] }
  | { kind: 'limit'; modules: number[] };

/**
 * Make a Voicing's chain (voiceChain, `from`) per voice. It joins the open voices frame that Voicing drives, else becomes
 * a new poly assembly (named VOICES_NAME, open, its modules where they are). Main's pitch / gate / vel cables into the
 * frame come from the Voicing instead, and Main's keys go into a Voicing nothing plays yet. Null: nothing to make per
 * voice (a Voicing with one voice plays one: it makes nothing). A new group past the FM-1's MAX_POLY changes nothing
 * ('limit').
 */
export function makeVoices(p: Patch, defs: Record<string, ModuleDef>, voicing: ModuleInst, from?: readonly number[]): VoicesResult | null {
  if (polyCfg(voicing).parts <= 1) return null;
  const chain = voiceChain(p, voicing, from);
  if (!chain.modules.length) return null;
  // (the open top-level voices frame this Voicing drives already: the chain joins it)
  let asm = polyGroups(p).find((g) => g.alloc.id === voicing.id && g.asm.open && !parentOf(p, g.asm.id))?.asm;
  const kind = asm ? 'joined' : 'made';
  if (asm) for (const id of chain.modules) addMember(p, asm, id);
  else {
    if (polyGroups(p).length >= MAX_POLY) return { kind: 'limit', modules: chain.modules };
    asm = makeAssembly(p, chain.modules, VOICES_NAME);
    asm.open = true;
  }
  const main = p.modules.find((m) => m.type === 'fm1');
  if (main) {
    const inside = new Set(deviceModules(p, asm));
    for (const c of p.cables)
      if (c.from.module === main.id && ['pitch', 'gate', 'vel'].includes(c.from.port) && inside.has(c.to.module)) c.from = { module: voicing.id, port: c.from.port };
    const seen = new Set<string>();
    p.cables = p.cables.filter((c) => {
      const k = `${c.from.module}:${c.from.port}>${c.to.module}:${c.to.port}`;
      return !seen.has(k) && !!seen.add(k);
    });
    if (!p.cables.some((c) => c.to.module === voicing.id && c.to.port === 'keys')) connect(p, defs, { module: main.id, port: 'keys' }, { module: voicing.id, port: 'keys' });
  }
  if (kind === 'made') setPoly(p, defs, asm, true);   // (the Voicing's cables into it already make it the allocator: setPoly adds none)
  return { kind, asm, modules: chain.modules, left: chain.left };
}

/** the Voicings of a patch with more than one voice whose chains are not per voice yet, with those chains (the offer when a
 *  patch opens) */
export function voicesOffers(p: Patch): { voicing: ModuleInst; modules: number[] }[] {
  return p.modules.filter((m) => m.type === ALLOC && polyCfg(m).parts > 1).map((voicing) => ({ voicing, modules: voiceChain(p, voicing).modules })).filter((o) => o.modules.length);
}
