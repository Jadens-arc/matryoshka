// SPDX-License-Identifier: GPL-3.0-only
// The FM-1's user presets made on older versions of their instruments (owner 2026-12-02, Q16, issue #1541). Firmware
// 1.33.0 keys a preset by the exact structure it was made on, so a preset saved on an older version stays on the FM-1 but
// no slot of today's version recalls it. When an FM-1 connects, the editor reads its preset store and counts them; the
// pinned banner (D-1503) offers "N presets on your FM-1 were made on older versions · Update". Update translates each
// for its instrument's current version (instrument.ts translatePreset) and writes the new body back (PRESET_PUT); the
// original leaves the FM-1 and goes onto the Replaced history (D-1230), from where Library › Presets restores it. A
// translated preset whose name the current version has already: the same values merge into it; other values keep both,
// the translated one named with the version it was made on ("Velour Bass (v1.13)", Q20; never "2"). One Undo.
import { rememberFm1Replaced, forgetReplaced, sameName, type Preset } from './device-presets';
import { currentVersion, identityOf, isOlder, presetVersion, translatePreset, versionOf } from './instrument';
import type { PresetChange, PresetLink } from './preset-sync';
import { q16 } from './preset-fit';
import { devicePresetName, PRESET_NAME_BYTES } from './protocol';

/** a preset on the FM-1 made on an older version: as the FM-1 holds it, its translation for the current version, the
 *  older version's tag ("v1.13"), and the rows of the original the current version has no place for */
export interface OlderOnFm1 { original: Preset; update: Preset; tag: string; dropped: string[] }

/** the same values as the FM-1 keeps them (Q16) */
const sameValues = (a: readonly number[] | null, b: readonly number[]): boolean => !!a && a.length === b.length && a.every((v, i) => q16(v) === q16(b[i]));

/** `name` with its version, as Q20 keeps both: "Velour Bass (v1.13)", the name shortened so the tag stays within the
 *  FM-1's PRESET_NAME_BYTES characters (device-presets.ts taggedName keeps the editor's longer names) */
export function fm1TaggedName(name: string, tag: string): string {
  const suffix = ` (${tag})`;
  return `${devicePresetName(name).slice(0, Math.max(1, PRESET_NAME_BYTES - suffix.length)).trim()}${suffix}`;
}

/**
 * The user presets the FM-1 holds that were made on an older version of their instrument, each with its translation
 * for the current version. Only a preset whose structure is no known instrument version (an FX drawer preset, whose
 * version is its footer's base structure) or is an older one is read (PRESET_GET); one that does not translate (no
 * path, no row matched) is left out. [] for an FM-1 without a preset store.
 */
export async function olderOnFm1(d: Pick<PresetLink, 'hasPresets' | 'listPresets' | 'getPreset'>): Promise<OlderOnFm1[]> {
  if (!d.hasPresets) return [];
  const out: OlderOnFm1[] = [];
  for (const e of await d.listPresets()) {
    const known = identityOf(e.structure);
    // (a structure that is a version and the current one needs no read; any other may be a drawer preset's)
    if (versionOf(known, e.structure) && !isOlder(known, e.structure)) continue;
    const values = await d.getPreset(e.structure, e.name);
    if (!values) continue;
    const original: Preset = { structure: e.structure, name: e.name, values };
    const version = presetVersion(original), id = identityOf(version);
    const now = currentVersion(id);
    if (!now || !isOlder(id, version)) continue;
    const t = translatePreset(original, now.structure, id);
    if (!t) continue;
    out.push({ original, update: { ...t.preset, name: e.name, instrument: id }, tag: versionOf(id, version)?.tag ?? 'older', dropped: t.dropped.map((r) => r.label) });
  }
  return out;
}

/** "N presets on your FM-1 were made on older versions" (Q16's banner, the owner's words) */
export const olderOnFm1Text = (n: number): string => `${n} preset${n === 1 ? '' : 's'} on your FM-1 ${n === 1 ? 'was' : 'were'} made on older versions`;

/**
 * Update (Q16): each of `list` written back for its instrument's current version, the original deleted from the FM-1 and
 * kept on the Replaced history (one batch from `since`). A name the current version holds already with the same values
 * merges; with other values the translation takes its tagged name (fm1TaggedName). One that does not fit the FM-1 or fails
 * is left as it was, said. Undo puts every original back and takes the translations out again.
 */
export async function updateOlderOnFm1(list: readonly OlderOnFm1[], d: PresetLink): Promise<PresetChange & { updated: number }> {
  const since = Date.now();
  const undo: (() => Promise<unknown>)[] = [];
  const done: string[] = [], merged: string[] = [], both: string[] = [], lost: string[] = [], dropped: string[] = [];
  const on = list.length ? await d.listPresets() : [];
  const holds = (p: Preset): boolean => on.some((e) => e.structure === p.structure && sameName(devicePresetName(e.name), devicePresetName(p.name)));
  for (const o of list) {
    let put = o.update;
    try {
      let there = holds(put) ? await d.getPreset(put.structure, put.name) : null;
      const same = sameValues(there, put.values);
      if (there && !same) {
        put = { ...put, name: fm1TaggedName(put.name, o.tag) };
        there = holds(put) ? await d.getPreset(put.structure, put.name) : null;
      }
      if (!same && !d.presetFits(put.values.length, put)) {
        lost.push(`${o.original.name} (it does not fit this FM-1's preset store)`);
        continue;
      }
      if (!same && !sameValues(there, put.values)) {
        await d.putPreset(put.structure, put.name, put.values, put);
        const old = there, at = put;
        undo.push(old ? () => d.putPreset(at.structure, at.name, old, at) : () => d.deletePreset(at.structure, at.name));
        on.push({ index: 0, count: 0, structure: put.structure, name: put.name, n: put.values.length });
      }
      await d.deletePreset(o.original.structure, o.original.name);
      const orig = o.original;
      undo.push(() => d.putPreset(orig.structure, orig.name, orig.values, orig));
      rememberFm1Replaced(orig.structure, orig.name, orig.values, since);
      (same ? merged : put.name !== o.update.name ? both : done).push(same ? o.original.name : put.name);
      if (o.dropped.length) dropped.push(`${put.name}: ${o.dropped.join(', ')}`);
    } catch (e) {
      lost.push(`${o.original.name} (${(e as Error).message})`);
    }
  }
  const updated = done.length + merged.length + both.length;
  const line = [
    `${updated} preset${updated === 1 ? '' : 's'} on the FM-1 updated to the current versions${done.length ? ` (${done.join(', ')})` : ''}`,
    ...(merged.length ? [`merged with the current version's preset of the same name and values: ${merged.join(', ')}`] : []),
    ...(both.length ? [`kept beside the current version's preset of that name: ${both.join(', ')}`] : []),
    ...(dropped.length ? [`rows the current version has no place for, not carried: ${dropped.join('; ')}`] : []),
    ...(lost.length ? [`left as they were: ${lost.join(', ')}`] : []),
    ...(updated ? ['the originals are in Library › Presets › Replaced'] : []),
  ].join('; ');
  return {
    line,
    updated,
    undo: async () => {
      forgetReplaced(list.map((o) => o.original), since);
      if (!undo.length) return 'Nothing to undo on the FM-1';
      if (!d.connected) return 'The FM-1 is no longer linked: its presets stay updated';
      try {
        for (const back of [...undo].reverse()) await back();
        return 'The FM-1\'s presets are back as they were made';
      } catch (e) {
        return `Putting the FM-1's presets back failed (${(e as Error).message}): check Library › Presets`;
      }
    },
  };
}
