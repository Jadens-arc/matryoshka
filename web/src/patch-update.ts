// SPDX-License-Identifier: GPL-3.0-only
// Catching up old patches (1.33.1, owner 2026-12-02; docs/ledger/patches-and-presets.md D-1665..D-1669, D-1238). Three
// steps, never automatic, each pure here (the editor, Library › Your patches and Update palette do them, with Undo):
// - Update instrument (Q14): a patch whose instrument is an older version of a factory instrument (instrument.ts:
//   isOlder) gets today's factory instrument in its place: the same card place, label, cables to and from its ports
//   (matched by port name), FX drawer, switch and preset name, with its card values carried by translation (Q4/Q5:
//   rows today's version lacks are dropped, new ones take their default). What could not be carried is listed.
// - Update FX drawer (1.35.1, D-1238): a patch whose instrument is today's but whose FX drawer is that instrument's
//   factory drawer as an older release built it (older-drawer.ts olderDrawers, the form firmware 1.34.1 translates
//   presets of: 1.32, before DUCK; 1.33, a Drive or Overdrive before its dc row) gets today's factory drawer: each such
//   Drive and Overdrive gains its dc row in place (fx-dc.ts addDcRow, the switch as it was: off), the effects the
//   factory added since go in (fx-preset.ts rebuildDrawer, D-1236: every effect that stays keeps its modules, id and
//   every setting), off as the factory has them. Nothing else in the patch changes.
// - Convert (Q19): a patch that is exactly a factory patch plus what presets hold (in 1.33.1 card values and FX drawers,
//   whose effects the factory patch's drawer holds in that order, the others then switched off: preset-fit.ts
//   bringToSlot) becomes that factory patch with presets: each device whose values differ takes a preset of them (one
//   this browser has, else a new one under a name). A tempo, pattern or song change needs presets that carry them
//   (firmware 1.34): such a patch is no Convert.
import { allModules, assemblyById, assembliesOf, bypassAssembly, deviceModules, drawerOf, insertAssembly, parentOf, targetsOf, type AssemblyDef, type AssemblyInst, type PortRef } from './assembly';
import { FACTORY } from './assemblies';
import { kitCardDefs } from './factory-presets';
import { addPresetOf, applyPreset, currentValues, forgetReplaced, replaceUserPresets, type Preset, type StoredPreset } from './device-presets';
import { factoryOlderDrawers } from './fm1-older-presets';
import { runsBefore, versionText, type FirmwareVersion, type Running } from './fm1-version';
import { addDcRow } from './fx-dc';
import { drawerScope, rebuildDrawer, setEffectEnabled } from './fx-preset';
import { currentVersion, instrument, instrumentOf, isOlder, translate, versionOf, type InstrumentId, type RowNote, type VersionId } from './instrument';
import { DEFS } from './modules';
import { removeModule, type Patch } from './patch';
import { olderDrawers, type OlderDrawer, type TodayDrawer } from './older-drawer';
import { encodePatch } from './patchbin';
import { bringToSlot, patchPattern, presetFit, slotPlays, type Brought, type PresetFit } from './preset-fit';
import { FM1_PRESETS } from './presets';
import { defStructure, structureOf, withoutDrawers } from './structure';
import { replaceSaved, rewriteSaved, savedPatches, unreplaceSaved, type SavedPatch } from './saved';

/** one instrument Update instrument swapped: its card (`asm`, the same id after), its identity and name, the versions
 *  (fingerprints and as the UI shows them), and the rows the translation could not carry as they were (labels):
 *  dropped (today's version lacks them), at their default (the old one lacked them), rescaled (their range changed); and
 *  the cables to ports today's version lacks, which are gone */
export interface InstrumentUpdate {
  asm: number;
  instrument: InstrumentId;
  name: string;
  from: VersionId;
  to: VersionId;
  fromTag: string;
  toTag: string;
  dropped: string[];
  defaulted: string[];
  rescaled: string[];
  cables: string[];
}

/** an instrument of `p` that is an older version of a factory instrument */
export interface OlderInstrument { asm: number; label: string; instrument: InstrumentId; name: string; from: VersionId; to: VersionId; fromTag: string; toTag: string }

/** today's definition of each factory instrument structure (the Library's engines and the kits' cards), by fingerprint */
let defs: Map<string, AssemblyDef> | null = null;
function currentDef(structure: VersionId): AssemblyDef | undefined {
  defs ??= new Map([...FACTORY, ...kitCardDefs()].map((d) => [defStructure(withoutDrawers(d)), d]));
  return defs.get(structure);
}

/** the instruments of `p` (its top-level cards, an FX drawer's effects aside) that are an older version of a factory
 *  instrument whose today's version this editor has */
export function olderInstruments(p: Patch): OlderInstrument[] {
  return assembliesOf(p).flatMap((a) => {
    if (a.drawer || a.chain || parentOf(p, a.id)) return [];
    const id = instrumentOf(p, a);
    if (!id.startsWith('f:')) return [];
    const from = structureOf(p, a), cur = currentVersion(id);
    if (!cur || !isOlder(id, from) || !currentDef(cur.structure)) return [];
    return [{ asm: a.id, label: a.label || a.name, instrument: id, name: instrument(id)?.name ?? a.name, from, to: cur.structure, fromTag: versionOf(id, from)?.tag ?? '', toTag: cur.tag }];
  });
}

const labels = (list: readonly RowNote[]): string[] => [...new Set(list.map((r) => r.label))];

/** the port of `list` that carries inner endpoint (module, port): its index and name */
function portOf(list: readonly PortRef[], module: number, port: string): { index: number; label: string } | null {
  const index = list.findIndex((r) => targetsOf(r).some((t) => t.module === module && t.port === port));
  return index < 0 ? null : { index, label: list[index].label };
}

/** the port of `list` that stands for an old one: the one of its name, else the one at its place when that one's name is
 *  not another old port's */
function samePort(list: readonly PortRef[], old: { index: number; label: string }, oldList: readonly PortRef[]): PortRef | undefined {
  return list.find((r) => r.label === old.label) ?? (list[old.index] && !oldList.some((r) => r.label === list[old.index].label) ? list[old.index] : undefined);
}

/**
 * Update instrument (Q14) on card `asmId` of `p`, in place: today's factory version takes its place (see the top of this
 * file). Null when the card is no older version of a factory instrument, or its values do not translate; `p` is then as
 * it was.
 */
export function updateInstrument(p: Patch, asmId: number): InstrumentUpdate | null {
  const older = olderInstruments(p).find((o) => o.asm === asmId);
  const a = assemblyById(p, asmId);
  const def = older && currentDef(older.to);
  if (!older || !a || !def) return null;
  const t = translate(currentValues(p, a), older.from, older.to, older.instrument);
  if (!t) return null;
  const drawer = drawerOf(p, a.id);
  const kept = new Set(drawer ? allModules(p, drawer) : []);
  const mine = new Set(allModules(p, a).filter((m) => !kept.has(m)));
  const typeOf = (id: number): string | undefined => p.modules.find((m) => m.id === id)?.type;
  // (what refers to its modules from outside: the cables to its ports, MIDI learn by row name, Main's Toggle buttons)
  const outside = p.cables.filter((c) => mine.has(c.from.module) !== mine.has(c.to.module));
  const rowLabel = (module: number, param: string): string | undefined => a.params.find((r) => (r.module === module && r.param === param) || r.also?.some((x) => x.module === module && x.param === param))?.label;
  const oldMods = deviceModules(p, a).filter((m) => mine.has(m)).map((id) => ({ id, type: typeOf(id) }));
  const was = { ...a, inputs: a.inputs, outputs: a.outputs };
  const index = assembliesOf(p).indexOf(a);
  const gone = new Set(assembliesOf(p).filter((x) => x.id === a.id || (x.id !== drawer?.id && [...mine].some((m) => x.modules.includes(m)))).map((x) => x.id));
  for (const m of mine) removeModule(p, m);
  p.assemblies = assembliesOf(p).filter((x) => !gone.has(x.id));
  const n = insertAssembly(p, DEFS, withoutDrawers(def), a.x, a.y);
  // (the same card: its id, so Main's buttons, pages and the editor's selections still name it; its place among the cards)
  p.assemblies = assembliesOf(p).filter((x) => x !== n);
  p.assemblies.splice(Math.min(index, p.assemblies.length), 0, n);
  n.id = was.id;
  n.label = was.label;
  n.instrument = older.instrument;
  if (was.mutateLockAll) n.mutateLockAll = true;
  if (was.poly && n.poly && was.poly.flaws) n.poly = { ...n.poly, flaws: was.poly.flaws };
  if (drawer) {
    n.children = [...(n.children ?? []), drawer.id];
    if (drawer.drawer?.taps) {
      const tap = (x: { module: number; port: string }): { module: number; port: string } => {
        const at = portOf(was.outputs, x.module, x.port);
        const to = at && samePort(n.outputs, at, was.outputs);
        return to ? { module: to.module, port: to.port } : { module: n.outputs[0].module, port: n.outputs[0].port };
      };
      drawer.drawer.taps = [tap(drawer.drawer.taps[0]), tap(drawer.drawer.taps[1])];
    }
  }
  const lost: string[] = [];
  for (const c of outside) {
    const inner = mine.has(c.from.module) ? 'from' : 'to';
    const end = c[inner];
    const oldList = inner === 'from' ? was.outputs : was.inputs, newList = inner === 'from' ? n.outputs : n.inputs;
    const at = portOf(oldList, end.module, end.port);
    const to = at && samePort(newList, at, oldList);
    if (!to) {
      lost.push(at?.label ?? end.port);
      continue;
    }
    const moved = { ...c, [inner]: { module: to.module, port: to.port } };
    if (!p.cables.some((x) => x.from.module === moved.from.module && x.from.port === moved.from.port && x.to.module === moved.to.module && x.to.port === moved.to.port)) p.cables.push(moved);
  }
  applyPreset(p, n, { structure: older.to, name: '', values: t.values });
  if (was.preset) n.preset = was.preset;
  else delete n.preset;
  // (MIDI learn on a row: the row of that name; Main's Toggle on a module inside: the module of its type at its place)
  if (p.midiLearn) {
    p.midiLearn = p.midiLearn.flatMap((b) => {
      if (!mine.has(b.module)) return [b];
      const label = rowLabel(b.module, b.param);
      const r = label === undefined ? undefined : n.params.find((x) => x.label === label);
      return r ? [{ ...b, module: r.module, param: r.param }] : [];
    });
    if (!p.midiLearn.length) delete p.midiLearn;
  }
  const newMods = deviceModules(p, n).map((id) => ({ id, type: typeOf(id) }));
  const pair = (id: number): number | undefined => {
    const k = oldMods.findIndex((m) => m.id === id);
    const type = oldMods[k]?.type;
    const nth = oldMods.slice(0, k).filter((m) => m.type === type).length;
    return newMods.filter((m) => m.type === type)[nth]?.id;
  };
  for (const m of p.modules) {
    const targets = m.panel?.targets;
    if (!targets) continue;
    for (const [b, x] of Object.entries(targets)) {
      if (!('module' in x) || !mine.has(x.module)) continue;
      const to = pair(x.module);
      if (to === undefined) delete targets[b];
      else targets[b] = { module: to };
    }
  }
  if (was.bypass) bypassAssembly(p, n, true);
  return {
    asm: n.id, instrument: older.instrument, name: older.name, from: older.from, to: older.to, fromTag: older.fromTag, toTag: older.toTag,
    dropped: labels(t.dropped), defaulted: labels(t.defaulted), rescaled: labels(t.rescaled), cables: [...new Set(lost)],
  };
}

/** Update instrument on every older factory instrument of `p` (olderInstruments): a copy, with what each update did;
 *  null when `p` has none (or none translates) */
export function updateInstrumentsIn(p: Patch): { patch: Patch; updated: InstrumentUpdate[] } | null {
  const out = structuredClone(p);
  const updated = olderInstruments(out).flatMap((o) => updateInstrument(out, o.asm) ?? []);
  return updated.length ? { patch: out, updated } : null;
}

/** what an update did, in a sentence: "Algo Four v1.13 → v1.33: not carried: tune, fine; at their default: velocity" */
export function updateLine(u: InstrumentUpdate): string {
  const notes = [
    ...(u.dropped.length ? [`not carried: ${u.dropped.join(', ')}`] : []),
    ...(u.defaulted.length ? [`at their default: ${u.defaulted.join(', ')}`] : []),
    ...(u.rescaled.length ? [`rescaled (may sound different): ${u.rescaled.join(', ')}`] : []),
    ...(u.cables.length ? [`cables gone (no such port now): ${u.cables.join(', ')}`] : []),
  ];
  return `${u.name} ${u.fromTag} → ${u.toTag}${notes.length ? `: ${notes.join('; ')}` : ', every row carried'}`;
}

/** an instrument of `p` (a top-level card, today's version) whose FX drawer is its factory drawer as an older release built
 *  it (D-1238): its card and label, the release ("1.32": before DUCK; "1.33": a Drive or Overdrive before its dc row),
 *  today's factory drawer and the older form it is (older-drawer.ts) */
export interface OlderFxDrawer { asm: number; label: string; release: string; today: TodayDrawer; form: OlderDrawer }

/** the instruments of `p` whose FX drawer is an older form of today's factory drawer for them: one the FM-1 from 1.34.1
 *  loads the presets of onto today's drawer (fm1-older-presets.ts factoryOlderDrawers), so updating it loses none */
export function olderFxDrawers(p: Patch): OlderFxDrawer[] {
  return assembliesOf(p).flatMap((a) => {
    const scope = drawerScope(p, a);
    const today = scope && factoryOlderDrawers().get(scope.structure);
    const form = today && olderDrawers(today.base, today.effects).find((f) => f.key === scope.structure);
    return form ? [{ asm: a.id, label: a.label || a.name, release: form.duck ? '1.32' : '1.33', today, form }] : [];
  });
}

/** what Update FX drawer did to one instrument: its card and label, the release its drawer was from, the effects that
 *  gained the dc row and the effects added (their labels), all off */
export interface DrawerUpdate { asm: number; label: string; release: string; dc: string[]; added: string[] }

/** Update FX drawer on `older` in `p`, in place: what it did, or null when the drawer did not become today's factory drawer
 *  with every effect it held kept (`p` may then be part done: updateFxDrawer tries a copy first) */
function drawerUpdate(p: Patch, older: OlderFxDrawer): DrawerUpdate | null {
  const a = assemblyById(p, older.asm);
  const scope = a && drawerScope(p, a);
  if (!a || !scope) return null;
  // (a drawer that is off stays off, each effect coming back as it was and the new ones off: fx-preset.ts applyDrawerValues)
  const off = !!scope.drawer.bypass;
  if (off) bypassAssembly(p, scope.drawer, false);
  const dc = older.form.dc.map((i) => scope.effects[i]).filter((e) => addDcRow(p, e)).map((e) => e.label || e.name);
  const now = drawerScope(p, a)!;
  const had = new Set(now.effects.map((e) => e.id));
  const fx = rebuildDrawer(p, now, older.today.fx.map((f) => ({ structure: f.structure, rows: f.def!.params.length, name: f.name, def: f.def! })));
  const added: AssemblyInst[] = [];
  fx.forEach((e, k) => {
    if (had.has(e.id)) return;
    e.label = older.today.fx[k].name;
    setEffectEnabled(p, e, false);
    added.push(e);
  });
  if (off) bypassAssembly(p, now.drawer, true);
  const kept = fx.filter((e) => had.has(e.id)).length === had.size;
  return kept && drawerScope(p, a)?.structure === older.today.key
    ? { asm: a.id, label: older.label, release: older.release, dc, added: added.map((e) => e.label || e.name) }
    : null;
}

/**
 * Update FX drawer (D-1238) on card `asmId` of `p`, in place: its drawer becomes today's factory drawer for it (see the
 * top of this file). Null when its drawer is no older form of one, or would not become it keeping every effect; `p` is
 * then as it was.
 */
export function updateFxDrawer(p: Patch, asmId: number): DrawerUpdate | null {
  const older = olderFxDrawers(p).find((o) => o.asm === asmId);
  if (!older || !drawerUpdate(structuredClone(p), older)) return null;
  return drawerUpdate(p, older);
}

/** Update FX drawer on every instrument of `p` with an older factory drawer (olderFxDrawers): a copy, with what each update
 *  did; null when `p` has none */
export function updateFxDrawersIn(p: Patch): { patch: Patch; updated: DrawerUpdate[] } | null {
  const out = structuredClone(p);
  const updated = olderFxDrawers(out).flatMap((o) => updateFxDrawer(out, o.asm) ?? []);
  return updated.length ? { patch: out, updated } : null;
}

/** what a drawer update did, in a sentence: "Hera 6's FX drawer 1.32 → today's: Duck added, off; Drive's dc row added, off;
 *  every setting kept" */
export function drawerUpdateLine(u: DrawerUpdate): string {
  const notes = [
    ...(u.added.length ? [`${u.added.join(', ')} added, off`] : []),
    ...u.dc.map((e) => `${e}'s dc row added, off`),
  ];
  return `${u.label}'s FX drawer ${u.release} → today's: ${[...notes, 'every setting kept'].join('; ')}`;
}

/** the first Matryoshka that plays a drawer preset made for an older form of a drawer on today's form of it (D-1684) */
const OLDER_DRAWER_PRESETS: FirmwareVersion = { major: 1, minor: 34, patch: 1 };

/** why Update FX drawer is refused while linked to an FM-1 that runs `running`: one older than 1.34.1 would no longer play
 *  the presets saved with the older drawer on the updated one. Null: it may go ahead (also a dev build, or none linked) */
export function drawerUpdateRefusal(running: Running): string | null {
  if (!running || running === 'dev' || !runsBefore(running, OLDER_DRAWER_PRESETS)) return null;
  return `Update the FM-1 first: it runs Matryoshka ${versionText(running)}, and only ${versionText(OLDER_DRAWER_PRESETS)} or later plays the presets saved with an older FX drawer on the updated one`;
}

/** a preset Convert names for a device (`asm`, its card's id in `base`): one this browser has (`fresh` false: a factory
 *  preset or the user's, with exactly its values), or a new one (`fresh`), under the name Convert was given */
export interface ConvertPreset { asm: number; preset: Preset; fresh: boolean }

/** a patch Convert (Q19) makes into factory patch `factory` with `presets`: `base` is that factory patch with the
 *  presets loaded, which plays as the patch did; `off`: its drawer effects the patch lacked, switched off; `takes`: with
 *  `revisions`, what the factory revisions it was brought up to gave it (preset-fit.ts upgradeToSlot); `around`: with
 *  `revisions`, the devices the factory patch added around its instruments as it plays them (preset-fit.ts aroundEngines,
 *  #1563) */
export interface Convertible { factory: string; base: Patch; presets: ConvertPreset[]; off: string[]; takes: string[]; around: string[] }

/** `p`'s instruments as Convert compares them first: its top-level cards' structures (FX drawers aside: a drawer's
 *  effects differ between a patch and its factory patch Convert may still take), in no order; `revisions`: an older
 *  version of a factory instrument counted as today's */
function instrumentsKey(p: Patch, revisions = false): string {
  return assembliesOf(p).filter((a) => !a.drawer && !a.chain && !parentOf(p, a.id)).map((a) => {
    const s = structureOf(p, a), id = revisions ? instrumentOf(p, a) : '';
    return revisions && id.startsWith('f:') && isOlder(id, s) ? currentVersion(id)?.structure ?? s : s;
  }).sort().join(' ');
}
/** each factory patch's instrumentsKey, worked out once */
const factoryKeys = new Map<string, string>();
function factoryKey(name: string, make: () => Patch): string {
  let k = factoryKeys.get(name);
  if (k === undefined) factoryKeys.set(name, (k = instrumentsKey(make())));
  return k;
}

/**
 * Whether `p` is exactly a factory patch plus what presets hold (Q19, see the top of this file), and how: the first
 * factory patch it is a version of. `name`: the name a new preset takes (default: the patch's; the caller asks for one).
 * Null when it is none, when presets would change nothing (it is that factory patch), or when it differs in tempo,
 * patterns or songs (presets hold those from firmware 1.34). `encode`: the binary the comparison uses. `o.revisions`
 * (Update palette, D-1669): a patch that needs a later factory revision of an instrument first counts too, brought up to
 * it (`takes` says what it gained), and so does one whose factory patch added devices around its instruments since
 * (`around`: Community's "Monolith D v1.13", #1563; then with no preset of its own when the factory patch's presets hold
 * it), unless the factory patch then plays anything otherwise outside every card (a setting, a moved button): that would
 * be lost, and a conversion never loses a setting (owner 2026-12-03); per patch Convert leaves both to Update instrument
 * and Update palette.
 */
export function convertible(p: Patch, name = p.name, encode: (q: Patch) => Uint8Array = (q) => encodePatch(q, true), o: { revisions?: boolean } = {}): Convertible | null {
  const key = instrumentsKey(p, o.revisions);
  for (const [factory, make] of Object.entries(FM1_PRESETS)) {
    if (factoryKey(factory, make) !== key) continue;
    const slot = make();
    let brought: Brought | null;
    try {
      brought = bringToSlot(p, slot, encode);
    } catch {
      continue;
    }
    // (a later factory revision or devices added around its instruments are Update palette's to bring, unless o.revisions)
    const sound = brought && (o.revisions || (!brought.takes?.length && !brought.around)) ? brought.patch : p;
    let fit: PresetFit | { why: string };
    try {
      fit = presetFit(sound, slot, name.trim() || factory, encode, [], [], { overFactory: true });
    } catch {
      continue;
    }
    if ('why' in fit || slotPlays(sound, slot) || patchPattern(sound) !== patchPattern(slot)) continue;
    const presets = fit.picks.filter((x) => x.from === 'browser' || x.from === 'factory' || x.from === 'new').map((x) => ({ asm: x.asm, preset: x.preset, fresh: x.from === 'new' }));
    const kept = sound === p ? null : brought;
    // (a factory patch that plays anything otherwise outside every card would lose that setting: never a Convert, owner
    // 2026-12-03, "conversions never lose settings")
    if (kept?.differs?.length || (!presets.length && !kept?.around)) continue;
    const base = structuredClone(slot);
    for (const x of presets) {
      const a = assemblyById(base, x.asm);
      if (!a || !applyPreset(base, a, x.preset, true)) return null;
    }
    return { factory, base, presets, off: brought?.off ?? [], takes: kept?.takes ?? [], around: kept?.around ?? [] };
  }
  return null;
}

/** the offer a convertible patch shows: `Can become 808 Kit + preset "Dusty"` */
export function convertText(c: Convertible): string {
  const names = [...new Set(c.presets.map((x) => x.preset.name))];
  return `Can become ${c.factory} + preset${names.length > 1 ? 's' : ''} ${names.map((n) => `"${n}"`).join(', ')}`;
}

/** every saved patch `each` updates (a copy and what it did, null nothing) rewritten where it is (its date kept): each
 *  patch updated with what was done, and one undo; null when none was */
function updateSaved<T>(each: (p: Patch) => { patch: Patch; updated: T[] } | null): { done: { name: string; updated: T[] }[]; undo: () => void } | null {
  const done: { name: string; updated: T[] }[] = [];
  const entries: SavedPatch[] = [];
  for (const e of savedPatches()) {
    const r = each(e.patch);
    if (!r) continue;
    done.push({ name: e.name, updated: r.updated });
    entries.push({ ...e, patch: r.patch });
  }
  if (!entries.length) return null;
  const was = rewriteSaved(entries);
  if (!was) return null;
  return { done, undo: () => void rewriteSaved(was) };
}

/** Update instruments in all patches (Q14): every saved patch with an older factory instrument updated where it is
 *  (its date kept). Each patch updated with what each update did, and one undo; null when none has one */
export const updateAllSaved = (): { done: { name: string; updated: InstrumentUpdate[] }[]; undo: () => void } | null => updateSaved(updateInstrumentsIn);

/** Update FX drawers in all patches (D-1238): every saved patch with an older factory FX drawer updated where it is (its
 *  date kept), with one undo; null when none has one */
export const updateAllSavedDrawers = (): { done: { name: string; updated: DrawerUpdate[] }[]; undo: () => void } | null => updateSaved(updateFxDrawersIn);

/** the summary of Update instruments in all patches: "Updated 2 patches: Pad (Algo Four v1.13 → v1.33, every row
 *  carried); Lead (…)" */
export const updateAllLine = (done: readonly { name: string; updated: readonly InstrumentUpdate[] }[]): string =>
  `Updated ${done.length} patch${done.length > 1 ? 'es' : ''}: ${done.map((d) => `${d.name} (${d.updated.map(updateLine).join('; ')})`).join('; ')}`;

/** the summary of Update FX drawers in all patches, which changes this browser's patches only: "Updated the FX drawers of
 *  2 patches in this browser: Pad (Hera 6's FX drawer 1.32 → today's: …); Lead (…). The FM-1's slots are left as they
 *  are: …" (bank.ts updateFm1Drawers does those) */
export const updateAllDrawersLine = (done: readonly { name: string; updated: readonly DrawerUpdate[] }[]): string =>
  `Updated the FX drawers of ${done.length} patch${done.length > 1 ? 'es' : ''} in this browser: ${done.map((d) => `${d.name} (${d.updated.map(drawerUpdateLine).join('; ')})`).join('; ')}. The FM-1's slots are left as they are: Update FX drawers on the FM-1, beside Send bank to FM-1, updates them`;

/** what Convert did in this browser (convertKeep): its line, the presets it stored (a linked FM-1 is sent them, D-1231),
 *  and its undo */
export interface ConvertKept { line: string; stored: StoredPreset[]; undo: () => void }

/**
 * Convert's part in this browser (Q19): each new preset of `c` stored as a user preset (under its name, replacing one of
 * that name, D-1229; marked unsent), and the saved patch `from` (its name in Your patches; '' none) taken out onto the
 * replaced history (D-1667). The palettes and a linked FM-1 are the caller's.
 */
export function convertKeep(c: Convertible, from: string): ConvertKept {
  const since = Date.now();
  const stored = c.presets.filter((x) => x.fresh).map((x) => addPresetOf(c.base, assemblyById(c.base, x.asm)!, x.preset));
  const names = [...new Set(c.presets.map((x) => x.preset.name))];
  const why = `became the ${c.factory} with preset${names.length > 1 ? 's' : ''} ${names.join(', ')}`;
  const gone = from ? replaceSaved(from, why) : null;
  const line = `${from ? `"${from}" ` : 'This patch '}${why}${stored.length ? ` (saved preset${stored.length > 1 ? 's' : ''} ${stored.map((s) => s.put.name).join(', ')})` : ''}${gone ? `; "${from}" is in Library › Your patches › Replaced` : ''}`;
  return {
    line,
    stored,
    undo: () => {
      if (gone) unreplaceSaved(gone);
      replaceUserPresets(stored.map((s) => s.put), stored.flatMap((s) => s.replaced));
      forgetReplaced(stored.flatMap((s) => s.replaced), since);
    },
  };
}
