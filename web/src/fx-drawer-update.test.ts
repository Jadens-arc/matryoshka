// SPDX-License-Identifier: GPL-3.0-only
// Update FX drawer (1.35.1, D-1238; owner 2026-12-04): a patch whose instrument is today's but whose FX drawer is that
// instrument's factory drawer as an older release built it gets today's factory drawer: each Drive and Overdrive gains
// its dc row (off), the effects the factory added since go in (DUCK, off), and every effect it held keeps its modules, id
// and every setting (D-1236); nothing else in the patch changes. Presets saved under the older drawer still play: the
// FM-1 from 1.34.1 loads them onto today's drawer (D-1684), so an older FM-1 is refused.
// - the owner's FM-1 of 30 Nov (build/owner-fm1-2026-11-30, his read-only backup: 1.32-era slots, his edited HERA 6 and
//   EXPANDER S with their Output level and Harmonizer), where it is on this machine;
// - every factory instrument with an older drawer form, made in that form (DUCK out, the dc rows out), each effect on and
//   its settings moved: the update keeps them, and the FM-1 (engine.c as WebAssembly, the binary the editor sends) and the
//   browser engine play the updated patch sample for sample as the older one (DUCK and the dc rows are off, D-1241).
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildFm1EngineWasm } from '../scripts/fm1-wasm.mjs';
import { assemblyById, bypassAssembly, chainHelpers, descendants, deviceModules, tiedTo, type AssemblyInst } from './assembly';
import { readFm1Bin } from './bank';
import { catchUpOffer } from './catch-up';
import { addUserPreset, applyPreset, presetChoices } from './device-presets';
import { Engine } from './engine';
import './factory-presets';
import { Fm1Engine } from './fm1-engine';
import { Fm1Bridge } from './fm1-engine-host';
import { factoryOlderDrawers } from './fm1-older-presets';
import { DC_PARAM } from './fx-dc';
import { removeEffect } from './fx-drawer';
import { defSettings, drawerScope, effectSettings, setEffectEnabled } from './fx-preset';
import { DEFS } from './modules';
import { drawerRecordFor, olderDrawers, todayDrawer, type OlderDrawer } from './older-drawer';
import { topOf, type Patch } from './patch';
import { DEVICE, encodePatch } from './patchbin';
import { drawerUpdateLine, drawerUpdateRefusal, olderFxDrawers, updateAllSavedDrawers, updateFxDrawer, updateFxDrawersIn, type DrawerUpdate } from './patch-update';
import { FM1_PRESETS } from './presets';
import { decodePaletteEntry } from './protocol';
import { savedPatches, savePatch } from './saved';
import { rowOrder } from './structure';

const OWNER = '/Users/mg/projects/music/fm1/modular-1/build/owner-fm1-2026-11-30';
const here = existsSync(`${OWNER}/manifest.json`);

const mem = new Map<string, string>();
const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
beforeEach(() => {
  mem.clear();
  (globalThis as { localStorage?: unknown }).localStorage = storage;
});

const hex = (n: number): string => (n >>> 0).toString(16).padStart(8, '0');
const text = (x: unknown): string => JSON.stringify(x);
const isShapeDc = (p: Patch, t: { module: number; param: string }): boolean => t.param === DC_PARAM && p.modules.find((m) => m.id === t.module)?.type === 'shape';

/** factory patch `p`'s instrument `asm` with its drawer as older form `form` held it: DUCK out (1.32), each dc effect's
 *  dc rows out, its nested cards' too (1.33) */
function olderForm(p: Patch, asm: number, form: OlderDrawer): Patch {
  const s = drawerScope(p, assemblyById(p, asm)!)!;
  for (const i of form.dc) for (const card of [s.effects[i], ...descendants(p, s.effects[i])]) card.params = card.params.filter((r) => !isShapeDc(p, r));
  if (form.duck) removeEffect(p, s.effects[s.effects.length - 1].id);
  return p;
}

/** every parameter outside the card rows of each module of instrument `asm`'s drawer effects moved to `at` of its range
 *  (settings no preset holds: the update must keep them; fm1-drawer-rebuild.test.ts moves them so); the Waveshapers' dc
 *  switch stays off */
function moveSettings(p: Patch, asm: number, at: number): void {
  for (const e of drawerScope(p, assemblyById(p, asm)!)!.effects) {
    const rows = new Set(rowOrder(p, e).flatMap((r) => tiedTo(p, r.module, r.param)).map((t) => `${t.module}/${t.param}`));
    for (const id of deviceModules(p, e)) {
      const m = p.modules.find((x) => x.id === id)!;
      for (const pd of DEFS[m.type].params)
        if (!rows.has(`${id}/${pd.name}`) && !pd.fixed && pd.name !== DC_PARAM && topOf(pd) > pd.min) m.params[pd.name] = Math.round((pd.min + (topOf(pd) - pd.min) * at) * 65536) / 65536;
    }
  }
}

/**
 * Where updated patch `after` changes anything of `before` but the drawer additions of `u` (null: nowhere): every module
 * of `before` as it was (every parameter and switch); every card as it was, but the drawer (its effects: the added ones
 * after the rest), each dc effect and its nested cards (one row more, last: the dc of its Waveshapers, off) and the added
 * effects (off, their modules new, at today's factory settings); every other key as it was; the cables as they were, but
 * the chain's last ones, which now run through the added effects.
 */
function changed(before: Patch, after: Patch, u: DrawerUpdate): string | null {
  const ids = new Set(before.modules.map((m) => m.id));
  for (const m of before.modules) {
    const now = after.modules.find((x) => x.id === m.id);
    if (text(now) !== text(m)) return `module ${m.id} (${m.type}): ${text(m)} → ${text(now)}`;
  }
  const today = factoryOlderDrawers().get(drawerScope(before, assemblyById(before, u.asm)!)!.structure)!;
  const scope = drawerScope(after, assemblyById(after, u.asm)!)!;
  if (scope.structure !== today.key) return `the drawer is ${scope.structure}, today's factory drawer ${today.key}`;
  const added = scope.effects.filter((e) => !before.assemblies!.some((x) => x.id === e.id));
  if (text(added.map((e) => e.label)) !== text(u.added)) return `added ${text(added.map((e) => e.label))}, said ${text(u.added)}`;
  const newCards = new Set(added.flatMap((e) => [e.id, ...descendants(after, e).map((d) => d.id)]));
  const newMods = new Set(added.flatMap((e) => deviceModules(after, e)));
  if (after.modules.some((m) => !ids.has(m.id) && !newMods.has(m.id))) return 'a new module outside the added effects';
  for (const e of added) {
    if (!e.bypass || deviceModules(after, e).some((id) => !after.modules.find((m) => m.id === id)!.bypass)) return `${e.label} is on`;
    if (text(effectSettings(after, e).map((m) => m.values)) !== text(defSettings(today.fx[scope.effects.indexOf(e)].def!).map((m) => m.values))) return `${e.label}: not the factory's settings`;
  }
  const dcCards = new Set(scope.effects.filter((e) => u.dc.includes(e.label || e.name)).flatMap((e) => [e.id, ...descendants(after, e).map((d) => d.id)]));
  for (const c of after.assemblies!) {
    if (newCards.has(c.id)) continue;
    const was = before.assemblies!.find((x) => x.id === c.id);
    if (!was) return `card ${c.id} new`;
    if (c.id === scope.drawer.id) {
      if (text({ ...c, children: c.children?.filter((x) => !newCards.has(x)) }) !== text(was)) return 'the drawer card';
    } else if (dcCards.has(c.id) && c.params.length === was.params.length + 1) {
      const dc = c.params[c.params.length - 1];
      if (![dc, ...(dc.also ?? [])].every((t) => isShapeDc(after, t) && after.modules.find((m) => m.id === t.module)!.params[DC_PARAM] === 0)) return `${c.label}: its dc row is not off`;
      if (text({ ...c, params: c.params.slice(0, -1) }) !== text(was)) return `${c.label}: more than the dc row`;
    } else if (text(c) !== text(was)) return `card ${c.id} (${c.label})`;
  }
  if (before.assemblies!.some((x) => !after.assemblies!.some((c) => c.id === x.id))) return 'a card went';
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)]) as Set<keyof Patch>)
    if (!['modules', 'assemblies', 'cables'].includes(k) && text(before[k]) !== text(after[k])) return `${k}`;
  const was = new Set(before.cables.map(text)), now = new Set(after.cables.map(text));
  for (const c of after.cables) if (!was.has(text(c)) && !newMods.has(c.from.module) && !newMods.has(c.to.module)) return `cable ${text(c)} new`;
  for (const c of before.cables) if (!now.has(text(c)) && !after.cables.some((x) => newMods.has(x.from.module) && x.to.module === c.to.module && x.to.port === c.to.port)) return `cable ${text(c)} gone`;
  return null;
}

const SR = 48000;
const BLOCK = 128;

/** factory Hera 6 with its drawer as 1.32 built it */
function hera(): { p: Patch; asm: number } {
  const p = FM1_PRESETS['Hera 6']();
  const a = p.assemblies!.find((x) => drawerScope(p, x))!;
  const d = todayDrawer(p, a)!;
  return { p: olderForm(p, a.id, olderDrawers(d.base, d.effects).find((f) => f.duck)!), asm: a.id };
}

describe('Update FX drawer: which drawers, the line, the refusal, the Library', () => {
  it("finds a 1.32 factory drawer, and none on today's factory patches", () => {
    expect(olderFxDrawers(hera().p).map((o) => [o.label, o.release])).toEqual([['Hera 6', '1.32']]);
    for (const make of Object.values(FM1_PRESETS)) expect(olderFxDrawers(make())).toEqual([]);
  });
  it('the status line offers it (after Update instrument, before Convert); done, it is gone', () => {
    const { p, asm } = hera();
    expect(catchUpOffer(p)).toEqual({ text: 'Uses an older FX drawer: Hera 6 (1.32)', label: 'Update FX drawer', kind: 'drawer' });
    const u = updateFxDrawer(p, asm)!;
    expect(drawerUpdateLine(u)).toBe("Hera 6's FX drawer 1.32 → today's: Duck added, off; Drive's dc row added, off; every setting kept");
    expect(catchUpOffer(p)?.kind).not.toBe('drawer');
    expect(updateFxDrawer(p, asm)).toBeNull();
  });
  it('updateFxDrawersIn leaves its patch as it was', () => {
    const { p } = hera(), before = text(p);
    expect(updateFxDrawersIn(p)?.updated).toHaveLength(1);
    expect(text(p)).toBe(before);
  });
  it('a drawer that is off stays off; switched on, each effect is as it was and Duck off', () => {
    const { p, asm } = hera();
    const a = assemblyById(p, asm)!, s = drawerScope(p, a)!;
    setEffectEnabled(p, s.effects[0], true);   // (the factory has them off: the user switched Drive and Reverb on)
    setEffectEnabled(p, s.effects[2], true);
    bypassAssembly(p, s.drawer, true);
    expect(updateFxDrawer(p, asm)?.added).toEqual(['Duck']);
    const d = drawerScope(p, a)!, helpers = chainHelpers(p);
    const off = (e: AssemblyInst): boolean[] => deviceModules(p, e).filter((id) => !helpers.has(id)).map((id) => !!p.modules.find((m) => m.id === id)!.bypass);
    expect(d.drawer.bypass).toBe(true);
    expect(d.effects.flatMap(off).every(Boolean)).toBe(true);
    bypassAssembly(p, d.drawer, false);
    expect(d.effects.map((e) => [e.label, !!e.bypass, off(e).every(Boolean), off(e).some(Boolean)])).toEqual([
      ['Drive', false, false, false], ['Delay', true, true, true], ['Reverb', false, false, false], ['Duck', true, true, true]]);
  });
  it("refuses for a linked FM-1 older than 1.34.1, which would not play the older drawer's presets on the new one", () => {
    expect(drawerUpdateRefusal({ major: 1, minor: 32, patch: 0 })).toBe('Update the FM-1 first: it runs Matryoshka 1.32.0, and only 1.34.1 or later plays the presets saved with an older FX drawer on the updated one');
    expect(drawerUpdateRefusal({ major: 1, minor: 34, patch: 0 })).toMatch(/^Update the FM-1 first: it runs Matryoshka 1\.34\.0,/);
    for (const ok of [{ major: 1, minor: 34, patch: 1 }, { major: 1, minor: 35, patch: 0 }, { major: 2, minor: 0, patch: 0 }, 'dev' as const, null]) expect(drawerUpdateRefusal(ok)).toBeNull();
  });
  it('Update FX drawers in all patches: every saved patch with one, dates kept, one Undo', () => {
    savePatch({ ...hera().p, name: 'Old pad' });
    savePatch({ ...FM1_PRESETS['Hera 6'](), name: 'New pad' });
    const dates = savedPatches().map((e) => [e.name, e.saved]);
    const r = updateAllSavedDrawers()!;
    expect(r.done.map((d) => d.name)).toEqual(['Old pad']);
    expect(savedPatches().map((e) => [e.name, e.saved])).toEqual(dates);
    expect(olderFxDrawers(savedPatches().find((e) => e.name === 'Old pad')!.patch)).toEqual([]);
    expect(updateAllSavedDrawers()).toBeNull();
    r.undo();
    expect(olderFxDrawers(savedPatches().find((e) => e.name === 'Old pad')!.patch)).toHaveLength(1);
  });
});

describe.skipIf(!here)("the owner's FM-1 of 30 Nov: its 1.32-era slots updated, every setting kept, its presets still resolve", () => {
  const man = here ? (JSON.parse(readFileSync(`${OWNER}/manifest.json`, 'utf8')) as { slots: { slot: number; used: boolean; name: string; file: string }[]; presets: { structure: number; name: string; values: number[] }[]; palette: { entries: { pos: number; bytes: number[] }[] } }) : null;
  const read = async (slot: number): Promise<Patch> =>
    (await readFm1Bin({ getPattern: async () => null }, new Uint8Array(readFileSync(`${OWNER}/${man!.slots[slot - 1].file}`)), man!.slots[slot - 1].name))!.patch;
  // (Shush 101's 1.32 drawer: its factory drawer has no factory presets, so the FM-1 does not translate presets of its
  // 1.32 form (D-1684): no update. 909 KIT: an instrument this editor does not know as today's; the drum kits but the
  // 808 have no drawer)
  const UPDATED = ['MONOLITH D', 'ORACLE V', 'SILVER BOX', 'HERA 6', 'SALLEN 20', 'EXPANDER S', 'ALGO FOUR', 'CANVAS', 'WANDERER', 'BRIEFCASE 3', 'IO 4', 'VERNON 100', '808 KIT', 'CASSIA 1', 'GROWL'];
  it('each slot with an older factory drawer gains Duck (off) and the dc rows (off); nothing else changes', async () => {
    const done: string[] = [], why: string[] = [];
    for (const s of man!.slots.filter((x) => x.used)) {
      const p = await read(s.slot);
      const r = updateFxDrawersIn(p);
      if (!r) continue;
      done.push(s.name);
      for (const u of r.updated) {
        const c = changed(p, r.patch, u);
        if (c) why.push(`${s.name}: ${c}`);
        expect(u.added).toEqual(u.release === '1.32' ? ['Duck'] : []);
      }
      expect(olderFxDrawers(r.patch)).toEqual([]);
      expect(() => encodePatch(r.patch)).not.toThrow();
    }
    expect(why).toEqual([]);
    expect(done).toEqual(UPDATED);
  });
  it("his edited HERA 6 and EXPANDER S keep their Output level and Harmonizer", async () => {
    for (const slot of [4, 6]) {
      const p = await read(slot), u = updateFxDrawersIn(p)!.patch;
      const keep = p.modules.filter((m) => m.type === 'output' || m.type === 'harmonizer');
      expect(keep.length).toBeGreaterThan(0);
      for (const m of keep) expect(u.modules.find((x) => x.id === m.id)).toEqual(m);
    }
  });
  it('every preset he saved under a slot\'s older drawer lists for the updated slot and loads with no rebuild; each palette entry\'s preset is one of them', async () => {
    const lost: string[] = [];
    let checked = 0, entries = 0;
    for (const s of man!.slots.filter((x) => x.used && UPDATED.includes(x.name))) {
      const p = await read(s.slot);
      const r = updateFxDrawersIn(p)!;
      for (const o of olderFxDrawers(p)) {
        const a = assemblyById(r.patch, o.asm)!, d = todayDrawer(r.patch, a)!;
        const ids = drawerScope(r.patch, a)!.effects.map((e) => e.id);
        const mine = man!.presets.filter((x) => hex(x.structure) === o.form.key && x.values.length);
        mem.clear();
        for (const x of mine) addUserPreset(hex(x.structure), x.name, x.values.map((v) => v / 65536));
        const listed = presetChoices(r.patch, a).list.filter((x) => !x.factory);
        for (const x of mine) {
          checked++;
          const moved = drawerRecordFor({ structure: hex(x.structure), name: x.name, values: x.values.map((v) => v / 65536) }, d);
          const pick = listed.find((l) => l.name.toLowerCase() === x.name.toLowerCase());
          const q = structuredClone(r.patch), qa = assemblyById(q, o.asm)!;
          if (!moved) lost.push(`${s.name}: ${x.name} does not translate`);
          else if (!pick || pick.structure !== d.key) lost.push(`${s.name}: ${x.name} not listed for today's drawer`);
          else if (!applyPreset(q, qa, pick, true) || text(drawerScope(q, qa)!.effects.map((e) => e.id)) !== text(ids)) lost.push(`${s.name}: ${x.name} rebuilds the drawer`);
        }
        for (const e of man!.palette.entries.map((x) => decodePaletteEntry(x.bytes)))
          for (const dv of e && e.slot === s.slot - 1 ? e.devices : []) {
            if (!dv.name || hex(dv.pstructure) !== o.form.key) continue;
            entries++;
            if (!mine.some((x) => x.name === dv.name)) lost.push(`${s.name}: palette entry's ${dv.name} is no preset of it`);
          }
      }
    }
    expect(lost).toEqual([]);
    expect(checked).toBeGreaterThan(0);
    expect(entries).toBeGreaterThan(0);
  });
});

/** `secs` of both channels, interleaved, of patch `p` in the FM-1's engine (engine.c as WebAssembly, the binary the FM-1
 *  gets: Fm1Bridge) or the browser's: `notes` struck at the top (velocity 100), let go after `hold` seconds, the transport
 *  running (factory-sidechain.test.ts' render) */
function render(wasm: WebAssembly.Module, p: Patch, fm1: boolean, notes: number[], secs: number, hold: number): Float32Array {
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

describe('every factory instrument with an older drawer form: updated, every setting kept, it plays sample for sample as before (the FM-1 engine as WebAssembly, the browser engine)', () => {
  let wasm: WebAssembly.Module;
  beforeAll(() => {
    wasm = new WebAssembly.Module(readFileSync(buildFm1EngineWasm(join(tmpdir(), `fx-drawer-update-${process.pid}.wasm`))));
  }, 120_000);
  const cases = Object.entries(FM1_PRESETS).flatMap(([name, make]) => {
    const p = make();
    return (p.assemblies ?? []).flatMap((a) => {
      const d = todayDrawer(p, a);
      return d ? olderDrawers(d.base, d.effects).map((form) => ({ name, make, asm: a.id, label: a.label || a.name, form })) : [];
    });
  });
  it('the 16 factory instruments with a drawer have an older form, the melodic ones a 1.32 one', () => {
    expect(new Set(cases.map((c) => c.label)).size).toBe(16);
    expect(cases.filter((c) => c.form.duck).length).toBeGreaterThanOrEqual(13);
  });
  for (const c of cases) {
    it(`${c.name}: its ${c.form.duck ? '1.32' : '1.33'} drawer, every effect on, its settings moved`, () => {
      const before = olderForm(c.make(), c.asm, c.form);
      for (const e of drawerScope(before, assemblyById(before, c.asm)!)!.effects) setEffectEnabled(before, e, true);
      moveSettings(before, c.asm, 0.37);
      expect(drawerScope(before, assemblyById(before, c.asm)!)!.structure).toBe(c.form.key);
      const after = structuredClone(before);
      const u = updateFxDrawer(after, c.asm)!;
      expect(u).not.toBeNull();
      expect(changed(before, after, u)).toBeNull();
      expect(encodePatch(after).length).toBeLessThanOrEqual(DEVICE.bytes);
      const notes = before.modules.some((m) => m.type === 'drummap') ? [53, 55, 57, 59, 60, 62, 64, 65] : [48, 60, 64, 67];
      for (const fm1 of [true, false]) {
        const a = render(wasm, after, fm1, notes, 2, 1), b = render(wasm, before, fm1, notes, 2, 1);
        expect(a.reduce((m, v) => Math.max(m, Math.abs(v)), 0), fm1 ? 'FM-1 engine' : 'browser engine').toBeGreaterThan(0.01);
        expect(a.length === b.length && a.every((v, i) => Object.is(v, b[i])), fm1 ? 'FM-1 engine' : 'browser engine').toBe(true);
      }
    }, 600_000);
  }
});
