// SPDX-License-Identifier: GPL-3.0-only
// Saving a preset reaches a linked FM-1 too (owner 2026-11-30, D-1231): a save writes this browser's preset and, with an
// FM-1 linked, the FM-1's of that name, over what either held, with no question; Undo puts both back as they were, and
// each preset replaced stays restorable from Library › Presets (D-1230). Offline the preset is marked "not on the FM-1";
// nothing syncs by itself when an FM-1 connects: the editor says what differs and the user sends it. A user preset that
// takes a factory preset's place (D-1235) stays in this browser while the FM-1's firmware plays its factory preset by
// that name (no INFO byte 25 bit 6). An older-version preset rewritten by Update (D-1658) or Update all (D-1659) goes the
// same way as a save. A preset made on an older version of its instrument goes as its translation for the version the
// FM-1 holds, under its stored name (D-1654: device-presets.ts fm1Copy).
import { factoryShadowed, fm1Copy, fm1Refusal, forgetReplaced, markSent, rememberFm1Replaced, replaceUserPresets, restoreReplaced, sameName, updatePreset, updatePresets, type ListedPreset, type Preset, type PresetKey, type PresetUpdate, type StoredPreset } from './device-presets';
import { versionOf, type Translation, type VersionId } from './instrument';
import { PRESET_NEEDS_UPDATE, type DeviceLink } from './device';
import { devicePresetName } from './protocol';
import { q16 } from './preset-fit';

/** what syncing presets needs of the FM-1 link */
export type PresetLink = Pick<DeviceLink, 'connected' | 'hasPresets' | 'presetsOverFactory' | 'presetFits' | 'listPresets' | 'getPreset' | 'putPreset' | 'deletePreset'>;

/** a preset a save stored, with the name the assembly remembered before (Save over it: "Saved over X") */
export type SavedPreset = StoredPreset & { loaded?: string };

/** what a save or a send did: its status line, and its Undo (which says what it put back) */
export interface PresetChange { line: string; undo: () => Promise<string> }

/** the FM-1 linked can hold `p` as the editor plays it: the copy it gets (fm1Copy; `onDevice` as fm1Version's) is not a
 *  user preset in a factory preset's place on firmware that plays the factory one by that name */
export const fm1Takes = (p: Preset, d: Pick<PresetLink, 'presetsOverFactory'>, onDevice?: VersionId): boolean => d.presetsOverFactory || !factoryShadowed(fm1Copy(p, onDevice).send ?? p);

/** the FM-1 holds no preset of `p`'s, or with other values (compared in Q16, as it keeps them) */
const sameOnFm1 = (old: readonly number[] | null, p: Preset): boolean => !!old && old.length === p.values.length && old.every((v, i) => q16(v) === q16(p.values[i]));

/** put the FM-1 copy (fm1Copy) of each of `list` on the FM-1 over its preset of that name; each one replaced with other
 *  values goes onto the history from `since` (rememberFm1Replaced), and its undo onto `undo`; the stored preset is marked
 *  sent. Those sent, those updated, those it could not (why), and the copies it wrote (the history keeps them by these) */
async function putAll(list: readonly Preset[], d: PresetLink, since: number, undo: (() => Promise<unknown>)[]): Promise<{ sent: string[]; updated: string[]; lost: string[]; went: Preset[] }> {
  const out = { sent: [] as string[], updated: [] as string[], lost: [] as string[], went: [] as Preset[] };
  if (!list.length) return out;
  const on = await d.listPresets();
  const has = (structure: string, name: string): boolean => on.some((e) => e.structure === structure && sameName(devicePresetName(e.name), devicePresetName(name)));
  for (const { stored, send: p, why } of list.map((x) => fm1Copy(x))) {
    if (!p) { out.lost.push(`${stored.name} (${why})`); continue; }
    if (!d.presetFits(p.values.length, p)) { out.lost.push(`${p.name} (${PRESET_NEEDS_UPDATE.toLowerCase()})`); continue; }
    // (a fork's preset the FM-1 would file over its original's, B1)
    const refused = fm1Refusal(p, has);
    if (refused) { out.lost.push(refused); continue; }
    try {
      const there = has(p.structure, p.name);
      const old = there ? await d.getPreset(p.structure, p.name) : null;
      if (!sameOnFm1(old, p)) {
        await d.putPreset(p.structure, p.name, p.values, p);
        undo.push(old ? () => d.putPreset(p.structure, p.name, old, p) : () => d.deletePreset(p.structure, p.name));
        if (old) rememberFm1Replaced(p.structure, p.name, old, since);
        (old ? out.updated : out.sent).push(p.name);
        out.went.push(p);
      }
      markSent(stored.structure, stored.name, stored.instrument);
    } catch (e) {
      out.lost.push(`${p.name} (${(e as Error).message})`);
    }
  }
  return out;
}

/** the FM-1 writes taken back, newest first, while it is still linked; '' or why not */
async function takeBack(undo: readonly (() => Promise<unknown>)[], d: PresetLink): Promise<string> {
  if (!undo.length) return '';
  if (!d.connected) return '. The FM-1 is no longer linked: its presets stay as the save left them';
  try {
    for (const back of [...undo].reverse()) await back();
    return ', on the FM-1 too';
  } catch (e) {
    return `. Putting the FM-1's back failed (${(e as Error).message}): check Library › Presets`;
  }
}

const listed = (names: readonly string[]): string => names.join(', ');

/**
 * After a save stored `saved` in this browser (from `since`, Date.now() before it): each goes to the linked FM-1 too, over
 * its preset of that name (D-1231), or is left marked "not on the FM-1". The line says what was saved over or replaced
 * (owner: "replaced Pad"); Undo puts this browser's presets and the FM-1's back as they were and takes the history
 * entries the save made out again.
 */
export async function presetsSaved(saved: readonly SavedPreset[], d: PresetLink, since: number): Promise<PresetChange> {
  const undo: (() => Promise<unknown>)[] = [];
  const parts: string[] = [];
  for (const s of saved) {
    const n = s.put.name;
    const others = s.replaced.filter((x) => !sameName(x.name, s.loaded) || x.structure !== s.put.structure);
    parts.push(sameName(n, s.loaded) ? `Saved over preset ${n}` : `Saved preset ${n}`);
    if (others.length && !sameName(n, s.loaded)) parts[parts.length - 1] += `, replaced ${n}`;
    if (s.factory && !s.replaced.length) parts[parts.length - 1] += ` in place of the factory ${s.factory.name} (Restore factory is in its menu)`;
  }
  const { where, went } = await toFm1(saved.map((s) => s.put), d, since, undo);
  const line = `${parts.join('. ')}${where.length ? `; ${where.join('; ')}` : ''}`;
  return {
    line,
    undo: async () => {
      for (const s of [...saved].reverse()) replaceUserPresets([s.put, ...s.replaced], s.replaced);
      forgetReplaced([...saved.flatMap((s) => [s.put, ...s.replaced]), ...went], since);
      return `${listed(saved.map((s) => s.put.name))} back as before${await takeBack(undo, d)}`;
    },
  };
}

/** presets just stored in this browser (from `since`) sent on to the linked FM-1 over its presets of those names, or left
 *  marked "not on the FM-1" (D-1231); the FM-1 writes' undo onto `undo`. What the line says of the FM-1, and the FM-1
 *  copies written (putAll's `went`) */
async function toFm1(puts: readonly Preset[], d: PresetLink, since: number, undo: (() => Promise<unknown>)[]): Promise<{ where: string[]; went: Preset[] }> {
  const linked = d.connected && d.hasPresets;
  const kept: string[] = [], factoryKept: string[] = [];
  let fm1 = { sent: [] as string[], updated: [] as string[], lost: [] as string[], went: [] as Preset[] };
  if (linked) {
    const go = puts.filter((p) => fm1Takes(p, d));
    factoryKept.push(...puts.filter((p) => !go.includes(p)).map((p) => p.name));
    try {
      fm1 = await putAll(go, d, since, undo);
    } catch (e) {
      fm1.lost.push(...go.map((p) => `${p.name} (${(e as Error).message})`));
    }
  } else kept.push(...puts.map((p) => p.name));
  const where = [
    ...(fm1.sent.length || fm1.updated.length ? [`on the FM-1 too${fm1.updated.length ? ` (replaced its ${listed(fm1.updated)})` : ''}`] : []),
    ...(linked && puts.length && !fm1.sent.length && !fm1.updated.length && !fm1.lost.length && !factoryKept.length ? ['the FM-1 has it already'] : []),
    ...(kept.length ? [`not on the FM-1: no FM-1 linked (${listed(kept)} ${kept.length > 1 ? 'are' : 'is'} sent when you choose, Library › Presets)`] : []),
    ...(fm1.lost.length ? [`not on the FM-1: ${listed(fm1.lost)}`] : []),
    ...(factoryKept.length ? [`in this browser only: the FM-1 keeps its factory ${listed(factoryKept)} until its firmware lets a user preset take a factory preset's place`] : []),
  ];
  return { where, went: fm1.went };
}

/** the rows a translation could not carry as they were, said by kind: "not carried: Drive, Body · at the default: Tone ·
 *  rescaled: Cutoff"; '' when it carried every row */
export function notCarried(t: Pick<Translation, 'dropped' | 'defaulted' | 'rescaled'>): string {
  const kinds: [string, readonly { label: string }[]][] = [['not carried', t.dropped], ['at the default', t.defaulted], ['rescaled', t.rescaled]];
  return kinds.filter(([, rows]) => rows.length).map(([kind, rows]) => `${kind}: ${rows.map((r) => r.label).join(', ')}`).join(' · ');
}

/** an Update's one preset said: "Velour Bass from v1.13 to v1.33", the preset of its name it replaced, the rows it could
 *  not carry */
function updatedText(u: PresetUpdate, from: ListedPreset): string {
  const to = u.put.instrument ? versionOf(u.put.instrument, u.put.structure)?.tag : undefined;
  const rows = notCarried(u.translation);
  const over = u.replaced.find((x) => x.structure === u.put.structure);
  return `${u.put.name}${from.older ? ` from ${from.older.tag}` : ''}${to ? ` to ${to}` : ''}${over ? `, replaced ${over.name}` : ''}${rows ? `: ${rows}` : ''}`;
}

/**
 * Update on an older-version preset (Q8, Q20, D-1658): rewritten at once for the version it was listed for, no dialog,
 * then sent to a linked FM-1 as a save is (D-1231). The preset stored, and the send's line with an Undo that puts this
 * browser's presets and the FM-1's back. Null on a name clash without `clash` (a preset of its name on that version with
 * other values): the caller offers Replace "<name>" or Keep both (D-1659).
 */
export function updateOlder(listed: ListedPreset, d: PresetLink, clash?: 'replace' | 'keep'): { put: Preset; sent: Promise<PresetChange> } | null {
  const since = Date.now();
  const u = updatePreset(listed, clash ? { clash } : undefined);
  if (!u) return null;
  const undo: (() => Promise<unknown>)[] = [];
  const sent = toFm1([u.put], d, since, undo).then(({ where }) => ({
    line: `Updated preset ${updatedText(u, listed)}${where.length ? `; ${where.join('; ')}` : ''}`,
    undo: async () => {
      u.undo();
      return `${u.put.name} back as before${await takeBack(undo, d)}`;
    },
  }));
  return { put: u.put, sent };
}

/** what Update all did: its line and Undo, and the presets left to choose for (a preset of their name on that version) */
export interface PresetsUpdated extends PresetChange { clashes: ListedPreset[] }

/**
 * Library › Presets, "Update all older presets of <instrument>" (Q8, D-1659): every one of `list` rewritten for the
 * version it was listed for, one Undo, sent to a linked FM-1 as a save is (D-1231). The line names `what` (the
 * instrument), lists each preset's rows that could not be carried, those it could not update and those left with a name
 * clash to choose for on their rows (Q20).
 */
export async function updateAllOlder(list: readonly ListedPreset[], what: string, d: PresetLink): Promise<PresetsUpdated> {
  const since = Date.now();
  const r = updatePresets([...list]);
  const undo: (() => Promise<unknown>)[] = [];
  const { where } = await toFm1(r.done.map((u) => u.put), d, since, undo);
  const notes = r.done.flatMap((u) => { const rows = notCarried(u.translation); return rows ? [`${u.put.name} (${rows})`] : []; });
  const n = r.done.length;
  const line = [
    `Updated ${n} older preset${n === 1 ? '' : 's'} of ${what}${n && !notes.length ? ', every row carried' : ''}`,
    ...(notes.length ? [`rows that could not come across as they were: ${notes.join('; ')}`] : []),
    ...(r.failed.length ? [`could not be updated: ${listed(r.failed.map((p) => p.name))}`] : []),
    ...(r.clashes.length ? [`${r.clashes.length} share${r.clashes.length === 1 ? 's' : ''} a name with a preset of the current version (${listed(r.clashes.map((p) => p.name))}): choose Replace or Keep both on ${r.clashes.length === 1 ? 'its row' : 'their rows'}`] : []),
    ...(n ? where : []),
  ].join('; ');
  return {
    line,
    clashes: r.clashes,
    undo: async () => {
      r.undo();
      return `The ${n} preset${n === 1 ? '' : 's'} back as before${await takeBack(undo, d)}`;
    },
  };
}

/** Send `list` to the linked FM-1 over its presets of those names (Library › Presets → and Send all, and the offer when
 *  an FM-1 connects with presets saved while it was away), with Undo; a factory preset's stand-in its firmware cannot hold
 *  stays (fm1Takes) */
export async function sendToFm1(list: readonly Preset[], d: PresetLink): Promise<PresetChange> {
  const since = Date.now();
  const undo: (() => Promise<unknown>)[] = [];
  const go = list.filter((p) => fm1Takes(p, d));
  const held = list.filter((p) => !go.includes(p)).map((p) => p.name);
  const r = await putAll(go, d, since, undo);
  const unsent = go.filter((p) => p.unsent);
  const line = [
    `${r.sent.length + r.updated.length} preset${r.sent.length + r.updated.length === 1 ? '' : 's'} sent to the FM-1${r.updated.length ? ` (replaced its ${listed(r.updated)})` : ''}`,
    ...(r.lost.length ? [`not sent: ${listed(r.lost)}`] : []),
    ...(held.length ? [`kept in this browser: the FM-1 plays its factory ${listed(held)} by that name until its firmware is updated`] : []),
  ].join('; ');
  return {
    line,
    undo: async () => {
      for (const p of unsent) replaceUserPresets([p], [p]);
      forgetReplaced([...go, ...r.went], since);
      return `The FM-1's presets are back as before${await takeBack(undo, d)}`;
    },
  };
}

/** Library › Presets, Restore: history entry `i` back as the user preset of its name (the one it replaces goes onto the
 *  history), sent to a linked FM-1 too (D-1230, D-1231). Its line */
export async function restoreFromHistory(i: number, d: PresetLink): Promise<string> {
  const since = Date.now();
  const p = restoreReplaced(i);
  if (!p) return 'Nothing to restore: that preset is no longer in the list';
  if (!d.connected || !d.hasPresets) return `Preset ${p.name} restored in this browser; not on the FM-1: no FM-1 linked`;
  if (!fm1Takes(p, d)) return `Preset ${p.name} restored in this browser; the FM-1 keeps its factory ${p.name} until its firmware is updated`;
  const r = await putAll([p], d, since, []);
  return `Preset ${p.name} restored${r.lost.length ? `; not on the FM-1: ${listed(r.lost)}` : ', on the FM-1 too'}`;
}

/**
 * After Restore factory took user preset `was` out of this browser in favour of the factory `factory` (from `since`,
 * device-presets.ts restoreFactory, D-1229): the linked FM-1's copy of it, the user preset that took the factory one's
 * place there (D-1235), is deleted too, so the FM-1 plays its factory preset again; what it held goes onto the replaced
 * presets' history beside this browser's. Undo puts both back. The line and the Undo
 */
export async function factoryRestored(was: Preset, factory: Preset, d: PresetLink, since: number): Promise<PresetChange> {
  const undo: (() => Promise<unknown>)[] = [];
  const gone: PresetKey[] = [];
  let where = '';
  if (!d.connected || !d.hasPresets) where = '; the FM-1 is not linked: its copy stays until you restore it there';
  else if (fm1Takes(was, d)) {
    const copy = fm1Copy(was).send ?? was;
    try {
      const e = (await d.listPresets()).find((x) => x.structure === copy.structure && sameName(devicePresetName(x.name), devicePresetName(copy.name)));
      const old = e && await d.getPreset(e.structure, e.name);
      if (e && old) {
        await d.deletePreset(e.structure, e.name);
        undo.push(() => d.putPreset(e.structure, e.name, old));
        rememberFm1Replaced(e.structure, e.name, old, since);
        gone.push({ structure: e.structure, name: e.name, values: old });
        where = ', on the FM-1 too';
      }
    } catch (err) {
      where = `; the FM-1 keeps its copy: ${(err as Error).message}`;
    }
  }
  return {
    line: `Preset ${factory.name} is the factory one again${where} (your ${was.name} is under Replaced in Library › Presets)`,
    undo: async () => {
      replaceUserPresets([was], [was]);
      forgetReplaced([was, ...gone], since);
      return `Your preset ${was.name} takes the factory one's place again${await takeBack(undo, d)}`;
    },
  };
}
