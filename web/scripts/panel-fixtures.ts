// SPDX-License-Identifier: GPL-3.0-only
// The FX drawer's panel fixtures (1.26.3, #1214), written by `golden.ts --panel-fixtures` into build/panel-fixtures/:
// format-66 patches with FX drawers for firmware/test/panel_test.c (fx_suite, controls_test.h, fx_preset_panel_test.h
// fxd_preset_suite) and firmware/test/pal_preset_test.c. The format-55..65 master FX bus patches the FM-1 still reads are
// frozen in firmware/test/legacy_fx_fixtures.h (no encoder writes them any more).
import { writeFileSync } from 'node:fs';
import { encodePatch } from '../src/patchbin';
import { DEFS } from '../src/modules';
import { addModule, connect, newPatch, type Endpoint, type Patch } from '../src/patch';
import { insertAssembly, type AssemblyInst } from '../src/assembly';
import { FACTORY } from '../src/assemblies';
import { wireEngine } from '../src/engines';
import { setKind, setSwitches, setTarget } from '../src/buttons';
import { addDrawer, EFFECT_CATALOG, insertEffect, takeOut } from '../src/fx-drawer';
import { FM1_PRESETS } from '../src/presets';

/** a factory instrument, its keys from Main (its audio into the Output when nothing feeds it yet) */
function instrument(p: Patch, name: string, x: number): AssemblyInst {
  const a = insertAssembly(p, DEFS, FACTORY.find((d) => d.name === name)!, x, 0);
  wireEngine(p, a);
  return a;
}

/** the drawer fixtures' effects, one of each way an effect sits in the stereo chain: an L/R pair, a stereo stage, a wet one */
const EFFECTS = ['shape', 'delay', 'reverb'];

export function writeFxPanelFixtures(out: URL): void {
  const write = (name: string, p: Patch): void => writeFileSync(new URL(`${name}.m1p`, out), encodePatch(p, true));
  {
    // fx-drawer: Monolith D with three effects in its drawer; LFO a Toggle on the drawer (its on/off on the FM-1)
    const p = newPatch(DEFS);
    const a = instrument(p, 'Monolith D', 300);
    const drawer = addDrawer(p, a.id);
    for (const type of EFFECTS) insertEffect(p, drawer, { type });
    setKind(p, 'lfo', 'bypass');
    setTarget(p, 'lfo', { asm: drawer.id });
    setSwitches(p, 'lfo', true);
    write('fx-drawer', p);
  }
  {
    // fx-layers: Silver Box (no drawer) into the Output's l, Monolith D with a drawer of one effect into its r (both heard,
    // so the encoder keeps both), and an Output drawer
    const p = newPatch(DEFS);
    instrument(p, 'Silver Box', 300);
    const b = instrument(p, 'Monolith D', 900), out = p.modules.find((m) => m.type === 'output')!;
    p.cables = p.cables.filter((c) => !(c.to.module === out.id && c.to.port === 'r'));
    connect(p, DEFS, { module: b.outputs[0].module, port: b.outputs[0].port }, { module: out.id, port: 'r' });
    insertEffect(p, addDrawer(p, b.id), { type: 'shape' });
    insertEffect(p, addDrawer(p, 'output'), { type: 'chorus' });
    write('fx-layers', p);
  }
  {
    // fx-empty: Monolith D with an empty drawer, no Output drawer
    const p = newPatch(DEFS);
    addDrawer(p, instrument(p, 'Monolith D', 300).id);
    write('fx-empty', p);
  }
  {
    // fx-none: no rack, FX set to Nothing; fx-own: no rack, FX a Toggle on the instrument (its own job)
    const p = newPatch(DEFS);
    const a = instrument(p, 'Silver Box', 300);
    setKind(p, 'fx', 'nothing');
    write('fx-none', p);
    setKind(p, 'fx', 'bypass');
    setTarget(p, 'fx', { asm: a.id });
    setSwitches(p, 'fx', true);
    write('fx-own', p);
  }
  {
    // fx-canvas (#1312, D-947): Monolith D through effects on the canvas into the Output, each its own device: a Delay
    // module, a Reverb card dragged out of the instrument's drawer (a rack effect on the canvas), the factory Overdrive
    // (effect modules only, no chain: the rack lists it not) and Auto pan (an LFO among its modules)
    const p = newPatch(DEFS);
    const a = instrument(p, 'Monolith D', 300), out = p.modules.find((m) => m.type === 'output')!;
    p.cables = p.cables.filter((c) => c.to.module !== out.id);
    const delay = addModule(p, DEFS.delay, 900, 0);
    const card = insertEffect(p, addDrawer(p, a.id), { type: 'reverb' });
    takeOut(p, card.id, 1500, 0);
    const factory = (name: string, x: number): AssemblyInst => {
      const e = EFFECT_CATALOG.find((c) => c.name === name)!;
      if (!('def' in e.source)) throw new Error(`fx-canvas: ${name} is no factory assembly`);
      return insertAssembly(p, DEFS, structuredClone(e.source.def), x, 0);
    };
    const drive = factory('Overdrive', 2100), pan = factory('Auto pan', 2700);
    const end = (r: Endpoint): Endpoint => ({ module: r.module, port: r.port });
    connect(p, DEFS, end(a.outputs[0]), { module: delay.id, port: DEFS.delay.inputs[0].name });
    for (const i of card.inputs) connect(p, DEFS, { module: delay.id, port: DEFS.delay.outputs[0].name }, end(i));
    connect(p, DEFS, end(card.outputs[0]), end(drive.inputs[0]));
    connect(p, DEFS, end(drive.outputs[0]), end(pan.inputs[0]));
    connect(p, DEFS, end(pan.outputs[0]), { module: out.id, port: 'l' });
    connect(p, DEFS, end(pan.outputs[1]), { module: out.id, port: 'r' });
    write('fx-canvas', p);
  }
  // sc-out-kit: the shipped 808 Kit, its SC OUT a Note Out that ARP toggles (D-1241, D-1243; #1511's SIDECHAIN OUT ON / OFF)
  write('sc-out-kit', FM1_PRESETS['808 Kit']());
}
