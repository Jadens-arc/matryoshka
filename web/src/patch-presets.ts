// SPDX-License-Identifier: GPL-3.0-only
// Explicit transfer of saved presets matching this patch's assemblies (#829). A preset made on another version of a
// device's instrument goes as its translation for the device's version, under its stored name (D-1654, D-1231).
import { PRESET_NEEDS_UPDATE, type DeviceLink } from './device';
import { fm1Copy, fm1Refusal, markSent, presetChoices, userPresets, type Fm1Copy, type Preset } from './device-presets';
import { presetVersion } from './instrument';
import { DEFS } from './modules';
import { assemblyPages } from './pages';
import type { Patch } from './patch';
import { devicePresetName } from './protocol';
import { structureOf } from './structure';
import { drawerScope } from './fx-preset';

/** Assemblies with card pages, including nested ones (an FX drawer's effects too); repeated copies share one preset list.
 *  An instrument with a drawer sends its instrument-only presets and those of it with this drawer's chain (the FM-1
 *  lists only those). The user's presets of each device's instrument made on its other versions come as its card lists
 *  them (translated for the device's version, ListedPreset `older`), once each */
export function patchPresets(patch: Patch): Preset[] {
  const paged = (patch.assemblies ?? []).filter((a) => assemblyPages(patch, a, DEFS).length > 0);
  const structures = new Set(paged.flatMap(a => {
    const scope = drawerScope(patch, a);
    return scope ? [scope.base, scope.structure] : [structureOf(patch, a)];
  }));
  const older = new Map<string, Preset>();
  for (const a of paged) {
    for (const x of presetChoices(patch, a).list) {
      if (x.older && !x.older.original.factory && structures.has(x.structure)) older.set(`${x.structure}/${x.older.original.structure}/${x.older.original.name}`, x);
    }
  }
  return [...userPresets().filter((p) => structures.has(p.structure)), ...older.values()];
}

type PresetPeer = Pick<DeviceLink, 'connected' | 'hasPresets' | 'presetFits' | 'listPresets' | 'putPreset'>;
const key = (p: { structure: string; name: string }): string => `${p.structure}/${devicePresetName(p.name).toLowerCase()}`;

/** Snapshot the selection before awaiting the FM-1. Preflight names, sizes and replacements before any write. Each
 *  preset goes as its FM-1 copy (fm1Copy: one listed for a device's version, translated there), unless the FM-1 would
 *  file it over another's (fm1Refusal), and is marked sent */
export async function sendPatchPresets(patch: Patch, device: PresetPeer, confirm: (message: string) => boolean): Promise<string> {
  if (!device.connected) throw new Error('Connect the FM-1 first');
  if (!device.hasPresets) throw new Error('Update the FM-1 to transfer presets');
  // (every one is of a device of this patch: its own version is the device's)
  const copies = patchPresets(patch).map((p) => fm1Copy(p, presetVersion(p)));
  if (!copies.length) return 'This patch’s devices have no saved user presets to send. Factory presets are already on the FM-1.';
  const seen = new Set<string>();
  for (const { send: p } of copies) {
    if (!p) continue;
    if (!device.presetFits(p.values.length, p)) throw new Error(`${p.name}: ${PRESET_NEEDS_UPDATE}`);
    if (!devicePresetName(p.name)) throw new Error(`“${p.name}” has no characters the FM-1 can store. Rename it in Library > Presets before sending.`);
    if (seen.has(key(p))) throw new Error(`Two presets become “${devicePresetName(p.name)}” on the FM-1. Rename one in Library > Presets before sending.`);
    seen.add(key(p));
  }
  const have = new Set((await device.listPresets()).map(key));
  const why = (c: Fm1Copy): string | null => (c.send ? fm1Refusal(c.send, (structure, name) => have.has(key({ structure, name }))) : c.why ?? null);
  const kept = copies.flatMap((c) => { const w = why(c); return w ? [`${c.stored.name} (${w})`] : []; });
  const presets = copies.filter((c): c is Fm1Copy & { send: Preset } => !!c.send && !why(c));
  const not = kept.length ? ` Not sent: ${kept.join(', ')}.` : '';
  if (!presets.length) return `No presets sent.${not}`;
  const replaced = presets.filter((c) => have.has(key(c.send)));
  if (replaced.length && !confirm(`Replace ${replaced.length} preset${replaced.length === 1 ? '' : 's'} on the FM-1 (${replaced.map((c) => c.send.name).join(', ')}) with this browser’s saved presets?`)) return 'No presets sent.';
  let sent = 0;
  try {
    for (const { send: p, stored } of presets) {
      await device.putPreset(p.structure, p.name, p.values, p);
      markSent(stored.structure, stored.name, stored.instrument);
      sent++;
    }
  } catch (e) {
    throw new Error(`${sent} of ${presets.length} presets sent. ${(e as Error).message}. Open Library > Presets to check the FM-1’s copies.`);
  }
  return `${sent} preset${sent === 1 ? '' : 's'} sent to the FM-1’s preset store. PRESET selects presets for matching device pages. Nested assemblies have no separate device page in this patch.${not}`;
}

export function bindPatchPresetTransfer(button: HTMLButtonElement, patch: () => Patch, device: PresetPeer, status: (message: string) => void, deviceChanged: () => void): void {
  button.onclick = async () => {
    button.disabled = true;
    status('Sending this patch’s saved presets…');
    try {
      status(await sendPatchPresets(patch(), device, (message) => window.confirm(message)));
    } catch (e) {
      status((e as Error).message);
    } finally {
      button.disabled = !device.connected;
      deviceChanged();
    }
  };
}
