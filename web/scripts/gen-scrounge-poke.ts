// SPDX-License-Identifier: GPL-3.0-only
// Run from web/: npx vite-node scripts/gen-scrounge-poke.ts
// Scrounge's POKE latches (factory/bank.json, D-1056 amended): rows 2 to 7 each fire their curve from two Drum maps, the
// engine's (fed by the VOICE 1 track) and the row's own (fed by the row's track), but took the curve's height only from
// the row's own map. So with keys reaching the VOICE 1 track alone (it armed, as the SEQ page arms the track it shows) or
// a note on VOICE 1's grid rows 2 to 7, those curves fired at the height their own track left, 0 before it played: only
// the kick sounded. Each row now takes its height from the map that fired it last: a S&H clocked by both maps' gates
// samples the row map's gate (1: the row map fired, 0: the engine's), and a Selector passes that map's velocity to the
// curve's p1. A row played by its own track only plays sample for sample as before (scrounge.test.ts).
import { readFileSync, writeFileSync } from 'node:fs';
import { DEFS } from '../src/modules';
import { addModule, connect, validatePatch, type Patch } from '../src/patch';

const file = new URL('../factory/bank.json', import.meta.url);
const bank = JSON.parse(readFileSync(file, 'utf8')) as { name: string; patch: Patch }[];
const entry = bank.find((e) => e.name === 'Scrounge');
if (!entry) throw new Error('factory/bank.json has no Scrounge');
const p = entry.patch;
if (p.modules.some((m) => m.type === 'sh')) throw new Error('Scrounge already has its POKE latches');
const engine = p.modules.find((m) => m.type === 'drummap' && m.params.n1 === 53)!;
const rowMaps = (p.assemblies ?? []).find((a) => a.name === 'row maps')!;
const card = (p.assemblies ?? []).find((a) => a.name === 'Scrounge')!;
const cable = (from: number, fp: string, to: number, tp: string): void => {
  if (!connect(p, DEFS, { module: from, port: fp }, { module: to, port: tp })) throw new Error(`Scrounge: no cable ${from}.${fp} -> ${to}.${tp}`);
};
for (let row = 2; row <= 7; row++) {
  const key = engine.params[`n${row}`];
  const map = p.modules.find((m) => m.type === 'drummap' && m.id !== engine.id && m.params.n1 === key)!;
  const into = p.cables.find((c) => c.from.module === map.id && c.from.port === 'v1')!;
  const curve = into.to.module;
  if (into.to.port !== 'p1' || !p.cables.some((c) => c.from.module === engine.id && c.from.port === `g${row}` && c.to.module === curve && c.to.port === 'gate'))
    throw new Error(`Scrounge row ${row}: not the D-1056 wiring`);
  const latch = addModule(p, DEFS.sh, map.x + 160, map.y);
  const pick = addModule(p, DEFS.select, map.x + 160, map.y + 120);
  Object.assign(pick.params, { count: 2, pos: 1 });
  p.cables = p.cables.filter((c) => c !== into);
  cable(engine.id, `g${row}`, latch.id, 'clock');
  cable(map.id, 'g1', latch.id, 'clock');
  cable(map.id, 'g1', latch.id, 'in');
  cable(latch.id, 'out', pick.id, 'pos');
  cable(engine.id, `v${row}`, pick.id, 'in1');
  cable(map.id, 'v1', pick.id, 'in2');
  cable(pick.id, 'out', curve, 'p1');
  rowMaps.modules.push(latch.id, pick.id);
  // (the engine map's row leaves the card and enters the row maps through a jack each: the card keeps its structure, so its
  // presets keep loading; both cards grow, and Tidy lays the patch out again, factory/layout.json)
  const voice = (engine.names?.[row - 1] ?? `row ${row}`).toLowerCase();
  card.outputs.push({ module: engine.id, port: `g${row}`, label: voice }, { module: engine.id, port: `v${row}`, label: `${voice} vel` });
  rowMaps.inputs.push({ module: latch.id, port: 'clock', label: voice }, { module: pick.id, port: 'in1', label: `${voice} vel` });
  const out = rowMaps.outputs.find((o) => o.module === map.id && o.port === 'v1')!;
  Object.assign(out, { module: pick.id, port: 'out', label: row === 2 ? 'poke' : `poke ${row - 1}` });
}
validatePatch(structuredClone(p), DEFS);   // (a check only: the file keeps its own parameters as written)
writeFileSync(file, JSON.stringify(bank, null, 1) + '\n');
console.log('Scrounge: rows 2 to 7 take their POKE from the Drum map that fired them last');
