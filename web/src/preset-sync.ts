// SPDX-License-Identifier: GPL-3.0-only
// Saving a preset reaches a linked FM-1 too (owner 2026-11-30, D-1231): a save writes this browser's preset and, with an
// FM-1 linked, the FM-1's of that name, over what either held, with no question; Undo puts both back as they were, and
// each preset replaced stays restorable from Library › Presets (D-1230). Offline the preset is marked "not on the FM-1";
// nothing syncs by itself when an FM-1 connects: the editor says what differs and the user sends it. A user preset that
// takes a factory preset's place (D-1235) stays in this browser while the FM-1's firmware plays its factory preset by
// that name (no INFO byte 25 bit 6).
import { factoryShadowed, fm1Refusal, forgetReplaced, markSent, rememberFm1Replaced, replaceUserPresets, restoreReplaced, sameName, type Preset, type StoredPreset } from './device-presets';
import { PRESET_NEEDS_UPDATE, type DeviceLink } from './device';
import { devicePresetName } from './protocol';
import { q16 } from './preset-fit';

/** what syncing presets needs of the FM-1 link */
export type PresetLink = Pick<DeviceLink, 'connected' | 'hasPresets' | 'presetsOverFactory' | 'presetFits' | 'listPresets' | 'getPreset' | 'putPreset' | 'deletePreset'>;

/** a preset a save stored, with the name the assembly remembered before (Save over it: "Saved over X") */
export type SavedPreset = StoredPreset & { loaded?: string };

/** what a save or a send did: its status line, and its Undo (which says what it put back) */
export interface PresetChange { line: string; undo: () => Promise<string> }

/** the FM-1 linked can hold `p` as the editor plays it: not a user preset in a factory preset's place on firmware that
 *  plays the factory one by that name */
export const fm1Takes = (p: Preset, d: Pick<PresetLink, 'presetsOverFactory'>): boolean => d.presetsOverFactory || !factoryShadowed(p);

/** the FM-1 holds no preset of `p`'s, or with other values (compared in Q16, as it keeps them) */
const sameOnFm1 = (old: readonly number[] | null, p: Preset): boolean => !!old && old.length === p.values.length && old.every((v, i) => q16(v) === q16(p.values[i]));

/** put each of `list` on the FM-1 over its preset of that name; each one replaced with other values goes onto the history
 *  from `since` (rememberFm1Replaced), and its undo onto `undo`. Those sent, those updated, those it could not (why) */
async function putAll(list: readonly Preset[], d: PresetLink, since: number, undo: (() => Promise<unknown>)[]): Promise<{ sent: string[]; updated: string[]; lost: string[] }> {
  const out = { sent: [] as string[], updated: [] as string[], lost: [] as string[] };
  if (!list.length) return out;
  const on = await d.listPresets();
  const has = (structure: string, name: string): boolean => on.some((e) => e.structure === structure && sameName(devicePresetName(e.name), devicePresetName(name)));
  for (const p of list) {
    if (!d.presetFits(p.values.length, p)) { out.lost.push(`${p.name} (${PRESET_NEEDS_UPDATE.toLowerCase()})`); continue; }
    // (a fork's preset the FM-1 would file over its original's, B1)
    const refused = fm1Refusal(p, has);
    if (refused) { out.lost.push(refused); continue; }
    try {
      const there = has(p.structure, p.name);
      const old = there ? await d.getPreset(p.structure, p.name) : null;
      if (!sameOnFm1(old, p)) {
        await d.putPreset(p.structure, p.name, p.values);
        undo.push(old ? () => d.putPreset(p.structure, p.name, old) : () => d.deletePreset(p.structure, p.name));
        if (old) rememberFm1Replaced(p.structure, p.name, old, since);
        (old ? out.updated : out.sent).push(p.name);
      }
      markSent(p.structure, p.name, p.instrument);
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
  const linked = d.connected && d.hasPresets;
  const undo: (() => Promise<unknown>)[] = [];
  const parts: string[] = [];
  const kept: string[] = [], factoryKept: string[] = [];
  let fm1 = { sent: [] as string[], updated: [] as string[], lost: [] as string[] };
  for (const s of saved) {
    const n = s.put.name;
    const others = s.replaced.filter((x) => !sameName(x.name, s.loaded) || x.structure !== s.put.structure);
    parts.push(sameName(n, s.loaded) ? `Saved over preset ${n}` : `Saved preset ${n}`);
    if (others.length && !sameName(n, s.loaded)) parts[parts.length - 1] += `, replaced ${n}`;
    if (s.factory && !s.replaced.length) parts[parts.length - 1] += ` in place of the factory ${s.factory.name} (Restore factory is in its menu)`;
  }
  if (linked) {
    const go = saved.filter((s) => fm1Takes(s.put, d));
    factoryKept.push(...saved.filter((s) => !go.includes(s)).map((s) => s.put.name));
    try {
      fm1 = await putAll(go.map((s) => s.put), d, since, undo);
    } catch (e) {
      fm1.lost.push(...go.map((s) => `${s.put.name} (${(e as Error).message})`));
    }
  } else kept.push(...saved.map((s) => s.put.name));
  const where = [
    ...(fm1.sent.length || fm1.updated.length ? [`on the FM-1 too${fm1.updated.length ? ` (replaced its ${listed(fm1.updated)})` : ''}`] : []),
    ...(linked && !fm1.sent.length && !fm1.updated.length && !fm1.lost.length && !factoryKept.length ? ['the FM-1 has it already'] : []),
    ...(kept.length ? [`not on the FM-1: no FM-1 linked (${listed(kept)} ${kept.length > 1 ? 'are' : 'is'} sent when you choose, Library › Presets)`] : []),
    ...(fm1.lost.length ? [`not on the FM-1: ${listed(fm1.lost)}`] : []),
    ...(factoryKept.length ? [`in this browser only: the FM-1 keeps its factory ${listed(factoryKept)} until its firmware lets a user preset take a factory preset's place`] : []),
  ];
  const line = `${parts.join('. ')}${where.length ? `; ${where.join('; ')}` : ''}`;
  return {
    line,
    undo: async () => {
      for (const s of [...saved].reverse()) replaceUserPresets([s.put, ...s.replaced], s.replaced);
      forgetReplaced(saved.flatMap((s) => [s.put, ...s.replaced]), since);
      return `${listed(saved.map((s) => s.put.name))} back as before${await takeBack(undo, d)}`;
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
      forgetReplaced(go, since);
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
