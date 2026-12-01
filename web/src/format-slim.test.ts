// SPDX-License-Identifier: GPL-3.0-only
// D-1025, D-1026 (format 64's shorter layout, patchbin.ts SLIM): the panel labels by their length, the cables grouped by the
// module they go into, only the Drum map row names off their default. The encoder writes it only for a patch with an EQ
// or one that fits the FM-1's bytes in no older form; the budget counts the smallest form.
import { describe, expect, it } from 'vitest';
import { DEFS } from './modules';
import { addModule, connect, emptyPatch, type Patch } from './patch';
import { cablesGrouped, COUNTED, DEVICE, drumNamed, encodePatch, FLAG_CABLES3, FLAG_NAMES, FORMAT_1_27, FORMAT_1_33, FORMAT_RACK, GROUP_REC, layout, panelBytes, PANEL_BYTES, SLIM } from './patchbin';
import { assemblyById, rackOf } from './assembly';
import { DUCK_NAME } from './factory-duck';
import { deviceView } from './poly';
import { FM1_PRESETS } from './presets';

/** Main's keys into a Drum map, an LFO into the Output (`labels`: Main's panel labels) */
function kit(labels: Record<string, string> = {}): Patch {
  const p = emptyPatch();
  const main = addModule(p, DEFS.fm1, 0, 0), map = addModule(p, DEFS.drummap, 0, 0);
  const lfo = addModule(p, DEFS.lfo, 0, 0), out = addModule(p, DEFS.output, 0, 0);
  main.panel = { labels };
  connect(p, DEFS, { module: main.id, port: 'keys' }, { module: map.id, port: 'keys' });
  connect(p, DEFS, { module: lfo.id, port: 'out' }, { module: out.id, port: 'l' });
  connect(p, DEFS, { module: lfo.id, port: 'out' }, { module: out.id, port: 'r' });
  return p;
}

describe("format 64's shorter layout (D-1025)", () => {
  it('writes the panel labels by their length: the masks, a byte of the labels it holds, each a length and its characters', () => {
    const p = kit({ lfo: 'wobble' });
    const b = encodePatch(p, false, SLIM);
    const { patch: dev, groups } = deviceView(p, true);
    const at = 8 + GROUP_REC * groups.length + (groups.length ? dev.modules.length : 0);
    expect(b[1]).toBe(SLIM);
    expect(b[at + 4]).toBe(1 << 3);   // (PANEL_LABEL_KEYS: fx, scl, env, lfo, ...)
    expect(b[at + 5]).toBe(6);
    expect(String.fromCharCode(...b.slice(at + 6, at + 12))).toBe('WOBBLE');
    expect(panelBytes(dev, SLIM)).toBe(5 + 1 + 6);
    expect(panelBytes(dev, COUNTED)).toBe(PANEL_BYTES);
    expect(b.length).toBe(layout(p, undefined, SLIM).size);
  });

  it('writes only the Drum map row names off their default, the others are the default on the FM-1', () => {
    const p = kit();
    const map = p.modules.find((m) => m.type === 'drummap')!;
    const plain = encodePatch(p, false, SLIM);
    map.names = ['', 'SD'];
    expect(drumNamed(map, 0)).toBe(false);
    expect(drumNamed(map, 1)).toBe(true);
    const named = encodePatch(p, false, SLIM);
    expect((named[6] | named[7] << 8) & FLAG_NAMES).toBeTruthy();
    expect(named.length - plain.length).toBe(1 + 2);   // (row 2's length and its two characters)
    expect(encodePatch(p, false, COUNTED).length - named.length).toBeGreaterThan(8 * 8);
  });

  it('groups the cables by the module they go into when every port index is under 16, else 4 bytes a cable', () => {
    const p = kit();
    const { patch: dev } = deviceView(p, true);
    expect(cablesGrouped(dev, SLIM)).toBe(true);
    expect(cablesGrouped(dev, COUNTED)).toBe(false);
    const b = encodePatch(p, false, SLIM);
    expect(b[7] & (FLAG_CABLES3 >> 8)).toBeTruthy();
    const main = p.modules.find((m) => m.type === 'fm1')!, mix = addModule(p, DEFS.mixer, 0, 0);
    connect(p, DEFS, { module: main.id, port: 'sustain' }, { module: mix.id, port: 'in1' });
    connect(p, DEFS, { module: mix.id, port: 'out' }, { module: p.modules.find((m) => m.type === 'output')!.id, port: 'l' });
    const w = encodePatch(p, false, SLIM);
    expect(w[7] & (FLAG_CABLES3 >> 8)).toBe(0);
    expect(w.length).toBe(layout(p, undefined, SLIM).size);
  });

  it('keeps every factory patch without an FX rack in its older format unless no older form fits, and counts the smallest form', () => {
    const slim: string[] = [];
    for (const [name, make] of Object.entries(FM1_PRESETS)) {
      const p = make();
      const l = layout(p);
      // a patch with an FX rack (its converted FX drawers, #1214) is written at format 66, which has the shorter layout too:
      // no older form holds the rack (FX drawer contracts §4: "a patch is written at 66 only when it has a rack")
      const rack = rackOf(p);
      // (a kit's SC OUT, a Note Out, and an instrument's DUCK, a Compressor at SIDE = MIDI, are format 73, D-1246, which has
      // the shorter layout too)
      if (p.modules.some((m) => m.type === 'nout') || rack.effects.some((e) => assemblyById(p, e.asm)?.label === DUCK_NAME)) {
        expect(l.v, name).toBe(FORMAT_1_33);
        expect(l.need, name).toBe(l.base.bytes);
        continue;
      }
      if (rack.effects.length || rack.drawers.length) {
        // (73 for the 909 Kit only: its DRUMS card's FLAM row turns the Steps `flam`, appended in format 73, D-1550; its
        // drawer's stereo Drive and the Reverb's r alone would need 67, D-1055)
        expect(l.v, name).toBe(name === '909 Kit' ? FORMAT_1_33 : FORMAT_RACK);
        expect(l.need, name).toBe(l.base.bytes);
        continue;
      }
      // (more than 128 modules: format 67, which has the shorter layout too. Meridian 8 only, with the NOON's patch points,
      // D-1054; no other factory patch uses a 1.27 thing)
      if (deviceView(p, true).patch.modules.length > 128) {
        expect([name, l.v]).toEqual(['Meridian 8', FORMAT_1_27]);
        expect(l.need, name).toBe(l.base.bytes);
        continue;
      }
      if (l.base.bytes > DEVICE.bytes && l.counted > DEVICE.bytes) {
        expect(l.v, name).toBe(SLIM);
        slim.push(name);
      } else expect(l.v, name).toBeLessThan(SLIM);
      expect(l.need, name).toBe(Math.min(l.base.bytes, l.counted, l.slim));
      expect(l.slim, name).toBeLessThan(l.base.bytes);
    }
    // (the 909 Kit, the one patch that needed it for its VELOCITY row, D-1055, has its FX drawer and its FLAM row, so
    // format 73, which has the shorter layout too. Another one is a choice to make on purpose)
    expect(slim).toEqual([]);
    // (the room the shorter layout gives the 909 Kit holds its VELOCITY row and its FX drawer, D-1055)
    expect(DEVICE.bytes - layout(FM1_PRESETS['909 Kit']()).need).toBeGreaterThan(50);
  });

  it('writes format 64 for a patch that fits the FM-1 in no older form', () => {
    // (8 Lire: a factory patch without an FX rack; Canvas, used before, has its converted FX drawer and is written at 66)
    const p = FM1_PRESETS['8 Lire']();
    expect(rackOf(p).effects).toEqual([]);
    const out = p.modules.find((m) => m.type === 'output')!;
    while (layout(p).base.bytes <= DEVICE.bytes)
      connect(p, DEFS, { module: addModule(p, DEFS.const, 0, 0).id, port: 'out' }, { module: out.id, port: 'l' });
    const l = layout(p);
    expect(l.counted).toBeGreaterThan(DEVICE.bytes);
    expect(l.v).toBe(SLIM);
    expect(l.need).toBeLessThanOrEqual(DEVICE.bytes);
    expect(encodePatch(p)[1]).toBe(SLIM);
  });
});
