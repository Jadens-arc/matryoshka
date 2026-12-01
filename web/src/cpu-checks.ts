// SPDX-License-Identifier: GPL-3.0-only
// The whole patches the CPU model is checked on: scripts/cpu-costs.ts counts them on the emulator (cpu-costs.json `checks`),
// cpu.test.ts holds the model to those counts. Each with the notes held while counting.
import { FACTORY } from './assemblies';
import { insertAssembly } from './assembly';
import { DEFS } from './modules';
import { connect, newPatch, type Patch } from './patch';
import { deviceBudget } from './patchbin';
import { factoryWithPatterns, FM1_PRESETS } from './presets';
import { deviceView } from './poly';
import { withParts } from './test-poly';
import { acid } from './test-patches';
import './device-shown';   // (what the FM-1 shows, for the device compile pass)

/** the emulator event that starts the transport (tools/cpu/prof.c, kind 4, note 1) */
const TRANSPORT_ON = (4 << 16) | 1;
/** what a count plays before its notes: a patch with a Steps track or a Euclid counts with the transport running, the worst
 * case the estimate stands for (a stopped track costs far less, #877; issue #878; a Euclid on the engine's clock only
 * steps while it runs, #1018) */
export const startEvents = (p: Patch): number[] => (p.modules.some((m) => m.type === 'steps' || m.type === 'euclid') ? [TRANSPORT_ON] : []);

export function cpuChecks(note: number): { name: string; patch: Patch; notes: number[] }[] {
  const chord = [note - 12, note - 5, note, note + 4];
  // one note per voice of the patch's largest poly group: a voice with no note goes idle (engine.c part_quiet), and the
  // estimate is the worst case, every voice playing
  const voices = (p: Patch): number[] => {
    const n = Math.max(1, ...deviceView(p, true).groups.map((g) => g.cfg.parts));
    return Array.from({ length: n }, (_, i) => note + [0, 4, 7, 11, 14, 17, 21, 24][i % 8] - (i >= 8 ? 12 : 0));
  };
  // Candidate banks may contain patches that cannot be loaded. As for assemblies below, keep CPU-over-budget checks
  // but omit structural or memory failures that the counter cannot execute. A factory patch counts with the patterns it
  // shipped with up to 1.24.1 (factory-bank.ts UNSHIPPED_PATTERNS): its pattern 1 playing. Past the FM-1's 3,840 bytes
  // the counter still loads it (tools/cpu/prof.c takes 8,192): the 909 Kit with its FX drawer, SC OUT and those patterns
  const out = Object.keys(FM1_PRESETS).flatMap((name) => {
    const patch = factoryWithPatterns(name);
    return deviceBudget(patch).over.every((i) => i.key === 'cpu' || i.key === 'bytes') ? [{ name, patch, notes: voices(patch) }] : [];
  });
  out.push({ name: 'Acid, 4 parts', patch: withParts(acid(), 4), notes: chord });
  const morph = acid();
  for (const m of morph.modules) if (m.type !== 'fm1') m.paramsB = { ...m.params };
  out.push({ name: 'Acid, morph', patch: morph, notes: [note] });
  for (const def of FACTORY) {                     // those the FM-1 can load (a CPU estimate over 100 % is checked too)
    const patch = newPatch(DEFS, def.name);
    const a = insertAssembly(patch, DEFS, def, 300, 0);
    const sink = patch.modules.find((m) => m.type === 'output')!;
    for (const o of a.outputs) connect(patch, DEFS, { module: o.module, port: o.port }, { module: sink.id, port: 'l' });   // heard, so the FM-1 runs it (device-compile.ts drops what is not)
    // played: the keys into a Voice allocator, the Main pitch / gate / velocity into inputs of those names
    const main = patch.modules[0].id;
    for (const i of a.inputs) {
      const from = i.port === 'keys' ? 'keys' : (['pitch', 'gate', 'vel'] as const).find((k) => i.port === k || i.label === k);
      if (from) connect(patch, DEFS, { module: main, port: from }, { module: i.module, port: i.port });
    }
    if (deviceBudget(patch).over.every((i) => i.key === 'cpu')) out.push({ name: `assembly ${def.name}`, patch, notes: voices(patch).length > 1 ? voices(patch) : chord });
  }
  return out;
}

/** modules whose cost depends on what they are fed (grains alive, a compressor or a limiter working): the table holds their worst case */
export const BUSY_TYPES = new Set(['grain', 'dyn', 'limit']);

/** Checks whose data-dependent work the table conservatively charges at its worst case:
 * busy modules, repeated-value quantizers, or filters whose moving Q16 cutoff may hold across samples. */
export function looseModel(p: Patch): boolean {
  if (p.modules.some((m) => BUSY_TYPES.has(m.type))) return true;
  // an envelope or a glide into an oscillator's pitch (a drum's sweep, portamento): the model charges every sample as
  // moving, it settles sooner
  const byId = new Map(p.modules.map((m) => [m.id, m]));
  // a Math module heard only through outputs other than its first (the master FX's mid / side): the table's output dims
  // charge that output's pass on top of the first's, which the engine then skips
  const firstMath = DEFS.math.outputs[0].name;
  if (p.modules.some((m) => m.type === 'math' && p.cables.some((c) => c.from.module === m.id) && !p.cables.some((c) => c.from.module === m.id && c.from.port === firstMath))) return true;
  // A connected quantizer is charged for different input every sample. Held Q16 values reuse the exact result;
  // the observed repetition rate is not inferable from a cable (Sample & Hold can hold or run at audio rate).
  if (p.cables.some((c) => c.to.port === 'in' && byId.get(c.to.module)?.type === 'quant')) return true;
  const fromEnv = (id: number, seen = new Set<number>()): boolean => {
    if (seen.has(id)) return false;
    seen.add(id);
    if (['adsr', 'env', 'env8', 'glide'].includes(byId.get(id)?.type ?? '')) return true;
    return p.cables.some((c) => c.to.module === id && fromEnv(c.from.module, seen));
  };
  if (p.cables.some((c) => c.to.port === 'pitch' && fromEnv(c.from.module))) return true;
  // an LFO whose rate a knob or another signal sets: the model charges it at its fastest (a pitch it moves every sample)
  if (p.modules.some((m) => m.type === 'lfo' && Math.round(m.params.wave ?? 0) !== 4 && p.cables.some((c) => c.to.module === m.id))) return true;
  // a filter's cutoff an LFO or a Follower's envelope moves, directly or through other modules (the envelope filter, #661:
  // unfed in the check, so it stands still; its envelope reaches the cutoff through the sweep row's Selector)
  const fromMover = (id: number, seen = new Set<number>()): boolean => {
    if (seen.has(id)) return false;
    seen.add(id);
    if (['lfo', 'esp'].includes(byId.get(id)?.type ?? '')) return true;
    return p.cables.some((c) => c.to.module === id && fromMover(c.from.module, seen));
  };
  return p.cables.some((c) => c.to.port === 'cv' && byId.get(c.to.module)?.type === 'filter' && fromMover(c.from.module));
}
