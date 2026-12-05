// SPDX-License-Identifier: GPL-3.0-only
// A drawer preset of another chain loaded by the FM-1 (its PRESET turn and the editor's Live pick, PRESET_LOAD, D-1698:
// run here as the FM-1's UI in WebAssembly, pages_ui.c m1_preset_load: dp_load, drawer.c's rebuild) and by the editor
// (applyPreset, rebuildDrawer) gives the same patch, module for module (D-1236), so the editor's DRAWER_NOW copy and its
// live edits after it address the modules they mean. Every factory instrument with a drawer, each variant of its first
// two factory drawer presets that keeps the first k of their effects, every one but the first, all in reverse, and all of
// them onto a drawer that lacks some; each is picked as the editor picks one under Live (preset-live.ts drawerPickPlan
// must send it as PRESET_LOAD, with its key and name). Every setting survives (D-1236, D-1237): each drawer effect's
// parameters outside its rows are moved first, an effect that stays keeps every one of them, one the rebuild adds takes
// the preset's SETTINGS (moved otherwise), on both sides.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { deviceModules, tiedTo, type AssemblyInst } from './assembly';
import { parseBinary, type BinPatch } from './bin-parse';
import { applyPreset, presetsOf, type Preset } from './device-presets';
import './factory-presets';
import { Fm1Ui } from './fm1-ui';
import { removeEffect } from './fx-drawer';
import { drawerScope, effectSettings, resolveEffects } from './fx-preset';
import { drawerPresetInfo, drawerPresetValues, splitDrawerValues } from './fx-preset-format';
import { DEFS } from './modules';
import { topOf, type Patch } from './patch';
import { binaryPage, encodePatch } from './patchbin';
import { encodePresetV2, type EffectSettings } from './preset-v2';
import { drawerPickPlan } from './preset-live';
import { PRESETS } from './presets';
import { drawerPresetStructure, rowOrder } from './structure';
import { buildFm1Wasm } from '../scripts/fm1-wasm.mjs';

const ROOT = resolve(__dirname, '../..');
const WASM = resolve(ROOT, 'web/public/fm1-ui.wasm');
const SRC = ['firmware/wasm/fm1_ui.c', 'firmware/test/host_ui.h', 'firmware/src/pages_ui.c', 'firmware/src/drawer.c', 'firmware/src/presetstore.c', 'firmware/src/engine.c', 'firmware/src/presets.h', 'firmware/src/factory.c'];

let bytes: Uint8Array<ArrayBuffer>;
beforeAll(() => {
  const stale = !existsSync(WASM) || SRC.some((f) => statSync(resolve(ROOT, f)).mtimeMs > statSync(WASM).mtimeMs);
  if (stale) buildFm1Wasm(WASM);
  bytes = new Uint8Array(readFileSync(WASM));
}, 120_000);

/** effect e's parameters its rows set (each row and what it also sets), as `module/param` */
const rowSet = (p: Patch, e: AssemblyInst): Set<string> => new Set(rowOrder(p, e).flatMap((r) => tiedTo(p, r.module, r.param)).map((t) => `${t.module}/${t.param}`));

/** every parameter outside its rows of each effect in instrument `asm`'s drawer moved to `at` of its range (Q16 exact; a
 *  parameter the patch sets only as it loads, a Delay's length, stays) */
function moveSettings(p: Patch, asm: number, at: number): void {
  for (const e of drawerScope(p, p.assemblies!.find((x) => x.id === asm)!)!.effects) {
    const rows = rowSet(p, e);
    for (const id of deviceModules(p, e)) {
      const m = p.modules.find((x) => x.id === id)!;
      for (const pd of DEFS[m.type].params)
        if (!rows.has(`${id}/${pd.name}`) && !pd.fixed && topOf(pd) > pd.min) m.params[pd.name] = Math.round((pd.min + (topOf(pd) - pd.min) * at) * 65536) / 65536;
    }
  }
}

/** the user preset `as` made of factory drawer preset `pr` of instrument `asm` in `p` with its effects at `which`, in that
 *  order (its first k: main.ts __m1test.drawerPresetOnFm1's variant), its DRAWER section's structures, and each effect's
 *  SETTINGS block from `from` (that instrument's drawer, its settings moved: the factory chain, effect for effect); null:
 *  `which` names an effect it has not got */
function variant(p: Patch, asm: number, pr: Preset, which: readonly number[], as: string, from: Patch): { preset: Preset; drawer: string[] } | null {
  const a = p.assemblies!.find((x) => x.id === asm)!;
  const scope = drawerScope(p, a), own = drawerScope(from, from.assemblies!.find((x) => x.id === asm)!)!;
  const effects = scope && drawerPresetInfo(pr) ? resolveEffects(p, a, pr, scope) : null;
  if (!scope || !effects || typeof effects === 'string' || which.some((i) => i >= effects.length)) return null;
  const split = splitDrawerValues(pr.values, pr.values.length - 4 - effects.reduce((n, e) => n + 1 + e.rows, 0), effects.map((e) => e.rows));
  if (!split) return null;
  const kept = which.map((i) => effects[i]), drawer = kept.map((e) => e.structure);
  const values = drawerPresetValues(scope.base, split.rows, which.map((i) => split.effects[i]));
  const settings = which.map((i) => (own.effectStructures[i] === effects[i].structure ? effectSettings(from, own.effects[i]) : null));
  return { preset: { structure: drawerPresetStructure(scope.base, drawer), name: as, values, fx: kept.map((e) => ({ name: e.name, structure: e.structure, def: e.def })), settings }, drawer };
}

/** where the editor's loaded patch `ed` lets a setting go (null: nowhere): each effect of instrument `asm`'s drawer that
 *  stayed (its id `before`'s) has every parameter outside its rows as before, each it added (preset effect k) has its
 *  SETTINGS block's (the bypass bits: differs, against the FM-1's) */
function lost(before: Patch, ed: Patch, asm: number, settings: readonly (EffectSettings | null)[]): string | null {
  const q = (v: number): number => Math.round(v * 65536);
  const scope = drawerScope(ed, ed.assemblies!.find((x) => x.id === asm)!)!;
  for (const [k, e] of scope.effects.entries()) {
    const was = before.assemblies!.find((x) => x.id === e.id);
    const want = was ? effectSettings(before, was) : settings[k];
    if (!want) return `${e.label}: no SETTINGS block`;
    const rows = rowSet(ed, e), now = effectSettings(ed, e), ids = deviceModules(ed, e);
    for (const [i, m] of now.entries())
      for (const [j, v] of m.values.entries()) {
        const pd = DEFS[ed.modules.find((x) => x.id === ids[i])!.type].params[j];
        if (!rows.has(`${ids[i]}/${pd.name}`) && q(v) !== q(want[i].values[j])) return `${e.label}${was ? ' (kept)' : ' (added)'}: ${pd.name} ${v}, was ${want[i].values[j]}`;
      }
  }
  return null;
}

/** where the FM-1's rebuilt binary `a` reads otherwise than the editor's `b` (null: nowhere). Not compared: the format
 *  byte (the FM-1 keeps the format of the patch it rebuilt, the editor writes the lowest that holds it, D-1041), the
 *  parameters a later format appends to a record (at their defaults) and the cables' order (the FM-1 writes the rebuilt
 *  patch's cables ungrouped, drawer.c) */
function differs(a: BinPatch, b: BinPatch): string | null {
  const text = (x: unknown): string => JSON.stringify(x, (_k, v: unknown) => (v instanceof Map ? [...v] : v));
  if (a.modules.length !== b.modules.length) return `${a.modules.length} modules, the editor's ${b.modules.length}`;
  for (let i = 0; i < a.modules.length; i++) {
    const n = Math.min(a.modules[i].params.length, b.modules[i].params.length);
    if (text({ ...a.modules[i], params: a.modules[i].params.slice(0, n) }) !== text({ ...b.modules[i], params: b.modules[i].params.slice(0, n) }))
      return `module ${i}: ${text(a.modules[i])}, the editor's ${text(b.modules[i])}`;
  }
  if (text(a.cables.map(text).sort()) !== text(b.cables.map(text).sort())) return 'the cables';
  for (const k of Object.keys(b) as (keyof BinPatch)[]) {
    if (['version', 'modules', 'cables', 'cableForm'].includes(k) || text(a[k]) === text(b[k])) continue;
    const x = a[k], y = b[k], at = Array.isArray(x) && Array.isArray(y) ? x.findIndex((e, i) => text(e) !== text(y[i])) : -1;
    return at >= 0 ? `${k} ${at}: ${text((x as unknown[])[at])}, the editor's ${text((y as unknown[])[at])}` : `${k}: ${text(x)}, the editor's ${text(y)}`;
  }
  return null;
}

describe('a drawer preset of another chain loaded by the FM-1 (PRESET, PRESET_LOAD) and by the editor, every setting kept (D-1236, D-1237, D-1698)', () => {
  for (const [patchName, make] of Object.entries(PRESETS)) {
    const probe = make();
    const drawered = (probe.assemblies ?? []).filter((a) => drawerScope(probe, a)?.effects.length);
    for (const inst of drawered) {
      it(`${patchName}: ${inst.label}: each variant's pick goes as PRESET_LOAD and leaves the FM-1 the editor's patch, every setting kept`, async () => {
        const factory = presetsOf(probe, inst).filter((x) => x.factory && (drawerPresetInfo(x)?.count ?? 0) >= 2);
        const diffs: string[] = [];
        let picked = 0, added = 0;
        const from = make();
        moveSettings(from, inst.id, 0.61);
        for (const pr of factory.slice(0, 2)) {
          const n = drawerPresetInfo(pr)!.count, all = [...Array(n).keys()];
          // its first k effects, every one but the first (Duck last, D-1244), every one in the reverse order; all of them
          // onto the drawer without its first, its last, every other one (the rebuild adds those). Not every one but the
          // last: that is the drawer's 1.26.3 to 1.32 form (no DUCK last), which the FM-1 loads onto today's drawer
          // without a rebuild (D-1684)
          const cases = [...all.slice(1, n - 1).map((k) => all.slice(0, k)), all.slice(1), [...all].reverse()].map((which) => ({ which, gone: [] as number[] }))
            .concat([[0], [n - 1], all.filter((i) => i % 2)].map((gone) => ({ which: all, gone })));
          for (const { which, gone } of cases) {
            const before = make(), tag = `${pr.name} / ${which.join('')}${gone.length ? ` onto a drawer without ${gone.join('')}` : ''}`;
            moveSettings(before, inst.id, 0.37);
            const fx = drawerScope(before, before.assemblies!.find((x) => x.id === inst.id)!)!.effects;
            for (const i of gone) if (fx[i]) removeEffect(before, fx[i].id);
            const v = variant(before, inst.id, pr, which, `ZZ ${which.join('')}`, from);   // (12 characters at most: the binary's own)
            if (!v) continue;
            const ed = structuredClone(before);
            const a = ed.assemblies!.find((x) => x.id === inst.id)!;
            if (!applyPreset(ed, a, v.preset, true)) { diffs.push(`${tag}: the editor did not load it`); continue; }
            const plan = drawerPickPlan(before, ed, inst.id, v.preset, (x) => encodePatch(x));
            if (!plan) { diffs.push(`${tag}: not planned as a drawer pick`); continue; }
            if (plan.key !== drawerPresetInfo(v.preset)!.baseStructure || plan.name !== v.preset.name) { diffs.push(`${tag}: picked as ${plan.key} "${plan.name}"`); continue; }
            const ui = await Fm1Ui.create(bytes);
            expect(ui.load(encodePatch(before), patchName.toUpperCase())).toBe(0);
            const r = ui.presetLoad(binaryPage(before, `a${inst.id}`, 0)![0], plan.key, plan.name, encodePresetV2({ values: v.preset.values, drawer: v.drawer, settings: v.preset.settings }))!;
            const want = parseBinary(encodePatch(ed))!, got = parseBinary(r.bin);
            picked++;
            added += drawerScope(ed, a)!.effects.filter((e) => !before.assemblies!.some((x) => x.id === e.id)).length;
            const why = r.put !== 0 || r.status !== 0 ? `stored ${r.put}, PRESET_LOAD status ${r.status}` : got ? differs(got, want) ?? lost(before, ed, inst.id, v.preset.settings!) : 'the FM-1\'s binary does not read';
            if (why) diffs.push(`${tag}: ${why}`);
          }
        }
        expect(diffs).toEqual([]);
        if (factory.length) expect(picked).toBeGreaterThan(0);
        if (factory.length) expect(added).toBeGreaterThan(0);
      }, 240_000);
    }
  }
});
