// SPDX-License-Identifier: GPL-3.0-only
// Library > Presets (#218): two columns. "In this browser" lists the user's presets (device-presets.ts; the factory ones
// ship with the app and are not listed), each with → (to the FM-1), Rename and Delete (at once, with Undo; one in a factory
// preset's place has Restore factory instead, D-1229), one saved while no FM-1 was linked marked "not on the FM-1"
// (D-1231), and under them the last presets saves replaced, each with Restore (D-1230). "FM-1" lists the FM-1's own
// presets (#195: its store, separate from the editor's), read on connect and on entering the section, each with ← (into
// this browser) and Delete (on the FM-1, asks first). → and Send all write over the FM-1's preset of that name at once,
// with Undo. Nothing syncs by itself when an FM-1 connects: the user chooses (D-1231). A preset made on an older version
// of its instrument carries "older version · Update" (D-1658), and each instrument with some has "Update all older
// presets of <instrument>" (D-1659); a name clash offers Replace "<name>" or Keep both on the preset's row (Q20).
import { PRESET_NEEDS_UPDATE, type DeviceLink } from './device';
import { FACTORY } from './assemblies';
import { addUserPreset, deletePreset, factoryDrawerPresets, factoryShadowed, fm1Copy, forgetReplaced, importPresets, olderPresets, presetsOfStructure, PRESETS_FORMAT, renamePreset, REPLACED_MAX, replacedPresets, replaceUserPresets, restoreFactory, sameName, shortPresetText, userPresets, type ListedPreset, type Preset } from './device-presets';
import { instrument, presetInstrument } from './instrument';
import { devicePresetName, type DevicePresetEntry } from './protocol';
import { defStructure, structureOf } from './structure';
import { showUndo } from './toast';
import { fm1Takes, restoreFromHistory, sendToFm1, updateAllOlder, updateOlder, type PresetChange } from './preset-sync';
import type { LibrarySection } from './bank';
import { drawerPresetInfo } from './fx-preset-format';
import { FM1_PRESETS } from './presets';
import { assemblyById, type AssemblyInst } from './assembly';
import { devicesOf } from './pages';
import { DEFS } from './modules';
import type { Patch } from './patch';

let engineNames: Map<string, string> | undefined;

/** a patch's instruments: its assembly devices that are not effects (an FX drawer's effects are devices of their own) */
export const factoryInstruments = (p: Patch): AssemblyInst[] =>
  devicesOf(p, DEFS).flatMap((d) => { const a = d.asm === undefined ? undefined : assemblyById(p, d.asm); return a && !a.chain ? [a] : []; });

/** which factory instrument a structure is, by name; '' when it is the user's own. A factory patch's instrument goes by the
 *  patch's name, as the bank shows it (its library engine may differ: the Hera 6 patch's is the library's Hera 4 at six
 *  voices, one structure, D-873); then each factory assembly by its own. A preset of an instrument with its FX drawer
 *  (its values end in the FXD1 footer, or it is a factory one) is "<name> with FX". */
export function engineOf(structure: string, values?: readonly number[]): string {
  if (!engineNames) {
    const names = new Map<string, string>();
    const add = (base: string, name: string): void => void (names.has(base) || names.set(base, name));
    for (const [name, make] of Object.entries(FM1_PRESETS)) {
      const p = make(), instruments = factoryInstruments(p);
      if (instruments.length === 1) add(structureOf(p, instruments[0]), name);
    }
    for (const def of FACTORY) add(defStructure(def), def.name);
    for (const def of FACTORY) for (const pr of factoryDrawerPresets(defStructure(def))) {
      const fx = drawerPresetInfo(pr), base = fx && names.get(fx.baseStructure);
      if (base && !names.has(pr.structure)) names.set(pr.structure, `${base} with FX`);
    }
    engineNames = names;
  }
  const fx = values && drawerPresetInfo({ values });
  if (fx) {
    const base = engineNames.get(fx.baseStructure);
    return base ? `${base} with FX` : '';
  }
  return engineNames.get(structure) ?? '';
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  const { class: cls, ...rest } = props as Record<string, unknown>;
  if (cls) e.className = String(cls);
  Object.assign(e, rest);
  e.append(...kids);
  return e;
}

export interface PresetsEvents {
  /** the user's presets changed (the cards' preset chips redraw) */
  changed(): void;
}

/** Library > Presets, built into `root` */
export function buildPresetsSection(root: HTMLElement, device: DeviceLink, ev: PresetsEvents): LibrarySection {
  /** the FM-1's presets as last read; null: not read since it connected */
  let onFm1: DevicePresetEntry[] | null = null;
  let busy = false;
  const mineEl = el('div', { class: 'bank-list' });
  const mineCount = el('span', { class: 'muted' });
  const fm1El = el('div', { class: 'bank-list' });
  const stateEl = el('span', { class: 'lib-state' });
  const status = el('p', { class: 'muted lib-status' });
  const replacedHead = el('h3', { class: 'lib-sub', textContent: `Replaced (the last ${REPLACED_MAX})`, title: 'Presets that saves wrote over: Restore puts one back as it was' });
  const replacedEl = el('div', { class: 'bank-list' });
  const sendAll = el('button', { class: 'primary', textContent: 'Send all to FM-1', title: 'Send every preset in this browser to the FM-1, over its presets of those names (you can undo it)' });
  const readBtn = el('button', { textContent: 'Read again', title: 'Read the FM-1’s presets again' });
  /** "Update all older presets of <instrument>", one per instrument with presets made on its older versions (D-1659) */
  const olderBar = el('div', { class: 'toolbar' });
  /** the older-version presets whose Update met a preset of their name on the version (Q20): their rows offer the choice */
  const clashed = new Set<string>();
  const key = (p: Preset): string => `${p.structure}\u0000${p.name}`;
  const instrumentName = (l: ListedPreset): string => instrument(presetInstrument(l.older!.original))?.name ?? 'your assembly';

  const ready = (): boolean => device.connected && device.hasPresets && !busy && !!onFm1;
  /** the FM-1's preset of `p`: of its FM-1 copy (fm1Copy: one made on an older version, as its translation) */
  const onDevice = (p: Preset): DevicePresetEntry | undefined => {
    const c = fm1Copy(p).send ?? p;
    return onFm1?.find((e) => e.structure === c.structure && sameName(e.name, devicePresetName(c.name)));
  };
  /** the instrument a preset is of: its factory patch's name, else its instrument identity's (a preset of an older version
   *  of Hera 4 is Hera 4's, D-1658), else "your assembly" */
  const label = (structure: string, values: readonly number[] = []): string => {
    const id = presetInstrument({ structure, values: [...values] });
    return engineOf(structure, values) || (id.startsWith('s:') ? '' : instrument(id)?.name ?? '') || 'your assembly';
  };
  /** a mark on one of the FM-1's presets with fewer values than its engine has rows (stored before 1.8.2, D-858) */
  const short = (e: DevicePresetEntry): HTMLElement[] => {
    const rows = presetsOfStructure(e.structure).find((x) => x.factory)?.values.length ?? 0;
    return e.n < rows ? [el('span', { class: 'muted', textContent: `${e.n} of ${rows} rows`, title: shortPresetText(engineOf(e.structure) || 'this engine', rows - e.n, rows) })] : [];
  };

  const run = async (what: string, fn: () => Promise<void>): Promise<void> => {
    if (busy) return;
    busy = true;
    refresh();
    try {
      await fn();
    } catch (e) {
      status.textContent = `${what} failed: ${(e as Error).message}`;
    } finally {
      busy = false;
      refresh();
    }
  };
  const readDevice = (): Promise<void> => run('Reading the FM-1', async () => {
    if (!device.hasPresets) return;
    onFm1 = await device.listPresets();
    status.textContent = '';
  });
  /** a preset as it was, back in this browser (Undo) */
  const putBack = (p: Preset): void => {
    importPresets({ format: PRESETS_FORMAT, presets: [p] });
    ev.changed();
    refresh();
  };

  /** a change that reached the FM-1 too (preset-sync.ts), in the status line with Undo (D-1231) */
  const tell = (what: string, change: () => Promise<PresetChange>): void => void run(what, async () => {
    const r = await change();
    if (device.connected && device.hasPresets) onFm1 = await device.listPresets();
    status.textContent = r.line;
    ev.changed();
    showUndo(r.line, () => void r.undo().then(async (t) => {
      status.textContent = t;
      onFm1 = device.connected && device.hasPresets ? await device.listPresets().catch(() => onFm1) : onFm1;
      ev.changed();
      refresh();
    }));
  });
  /** send `list` to the FM-1 over its presets of those names, at once, with Undo (D-1231) */
  const send = (list: Preset[]): void => tell('Sending', () => sendToFm1(list, device));
  /** an older-version preset's Update (D-1658): at once, with Undo; a name clash leaves its row offering the choice */
  const update = (l: ListedPreset, clash?: 'replace' | 'keep'): void => {
    const k = key(l.older!.original);
    const r = updateOlder(l, device, clash);
    if (!r) {
      clashed.add(k);
      return refresh();
    }
    clashed.delete(k);
    tell('Updating', () => r.sent);
  };
  /** the badge of an older-version preset's row, or the choice its Update needs (Q20) */
  const olderMark = (l: ListedPreset): HTMLElement[] => {
    const o = l.older!;
    if (!clashed.has(key(o.original))) {
      return [el('button', { class: 'lib-older', disabled: busy, onclick: () => update(l),
        title: `Made on ${instrumentName(l)} ${o.tag}: it loads translated and may sound different. Update rewrites it for the current version at once (you can undo it)` },
      el('b', { textContent: o.tag }), ' older version · Update')];
    }
    return [
      el('button', { class: 'lib-older', textContent: `Replace "${o.original.name}"`, disabled: busy, title: `Update it over the current version's "${o.original.name}" (that one goes under Replaced; you can undo it)`, onclick: () => update(l, 'replace') }),
      el('button', { class: 'lib-older', textContent: 'Keep both', disabled: busy, title: `Keep both: this one is stored as "${o.original.name} (${o.tag})"`, onclick: () => update(l, 'keep') }),
    ];
  };
  /** "x min ago" */
  const ago = (at: number): string => {
    const m = Math.round((Date.now() - at) / 60000);
    return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
  };
  const refresh = (): void => {
    const by = (a: Preset, b: Preset): number => label(a.structure, a.values).localeCompare(label(b.structure, b.values)) || a.name.localeCompare(b.name, undefined, { numeric: true });
    const mine = userPresets().sort(by);
    const older = olderPresets();
    const olderOf = new Map(older.map((l) => [key(l.older!.original), l]));
    const groups = new Map<string, ListedPreset[]>();
    for (const l of older) {
      const id = presetInstrument(l.older!.original);
      groups.set(id, [...groups.get(id) ?? [], l]);
    }
    olderBar.hidden = !groups.size;
    olderBar.replaceChildren(...[...groups.values()].map((list) => {
      const name = instrumentName(list[0]);
      return el('button', { textContent: `Update all older presets of ${name}`, disabled: busy,
        title: `Rewrite ${list.length === 1 ? 'the preset' : `the ${list.length} presets`} made on older versions of ${name} for its current version, at once (one Undo); the status line lists the rows that could not be carried`,
        onclick: () => tell('Updating', async () => {
          const r = await updateAllOlder(list, name, device);
          for (const c of r.clashes) clashed.add(key(c.older!.original));
          return r;
        }) });
    }));
    mineCount.textContent = `${mine.length} preset${mine.length === 1 ? '' : 's'}`;
    mineEl.replaceChildren(...(mine.length ? mine.map((p) => {
      const factory = factoryShadowed(p);
      const away = p.unsent || (ready() && !onDevice(p));
      const old = olderOf.get(key(p));
      return el('div', { class: 'bank-row' },
        el('span', { class: 'grow', textContent: p.name }),
        ...(old ? olderMark(old) : []),
        ...(factory ? [el('span', { class: 'muted', textContent: 'in place of the factory one', title: `This preset takes the factory "${factory.name}"'s place in the lists. Restore factory brings the factory one back.` })] : []),
        ...(away ? [el('span', { class: 'lib-away', textContent: 'not on the FM-1', title: fm1Takes(p, device) || !device.connected ? 'Saved here only: → sends it to the FM-1' : 'This FM-1 plays its factory preset of that name: update its firmware to send it' })] : []),
        el('span', { class: 'muted', textContent: label(p.structure, p.values) }),
        el('button', { textContent: 'Rename', title: `rename "${p.name}"`, onclick: () => {
          const to = window.prompt(`Rename the preset "${p.name}" to:`, p.name)?.trim();
          if (!to || to === p.name) return;
          status.textContent = renamePreset(p.structure, p.name, to, p.instrument) ? `"${p.name}" is now "${to}"` : `"${to}" is taken for this ${label(p.structure, p.values)}`;
          ev.changed();
          refresh();
        } }),
        factory
          ? el('button', { class: 'delete', textContent: 'Restore factory', title: `the factory "${factory.name}" back in its place (yours goes under Replaced; you can undo it)`, onclick: () => {
            const since = Date.now();
            if (!restoreFactory(p)) return;
            ev.changed();
            refresh();
            showUndo(`The factory ${factory.name} is back in its place`, () => {
              replaceUserPresets([p], [p]);
              forgetReplaced([p], since);
              ev.changed();
              refresh();
            });
          } })
          : el('button', { class: 'delete', textContent: 'Delete', title: `delete "${p.name}" from this browser (you can undo it; the FM-1's copy stays)`, onclick: () => {
            if (!deletePreset(p.structure, p.name, p.instrument)) return;
            ev.changed();
            refresh();
            showUndo(`Preset "${p.name}" deleted`, () => putBack(p));
          } }),
        el('button', { class: 'lib-move', textContent: '→', ariaLabel: `send "${p.name}" to the FM-1`, disabled: !ready(),
          title: !device.connected ? 'Connect an FM-1 first' : !device.hasPresets ? 'This firmware keeps no presets: update it' : onDevice(p) ? 'Send it to the FM-1, over the FM-1’s preset of that name (you can undo it)' : 'Send it to the FM-1',
          onclick: () => {
            if (!device.presetFits(p.values.length, p)) {
              status.textContent = PRESET_NEEDS_UPDATE;
              return;
            }
            send([p]);
          } }),
      );
    }) : [el('p', { class: 'muted', textContent: 'None yet. Save one with Save preset, or from an assembly card’s preset chip (factory presets come with the app and are not listed).' })]));
    const gone = replacedPresets();
    replacedHead.hidden = replacedEl.hidden = !gone.length;
    replacedEl.replaceChildren(...gone.map((r, i) => el('div', { class: 'bank-row' },
      el('span', { class: 'grow', textContent: r.preset.name }),
      el('span', { class: 'muted', textContent: `${label(r.preset.structure, r.preset.values)} · replaced ${ago(r.at)}${!r.browser ? ' on the FM-1' : ''}` }),
      el('button', { textContent: 'Restore', title: `"${r.preset.name}" as it was, back in this browser (and on a linked FM-1); the one of that name now goes into this list`, disabled: busy, onclick: () => void run('Restoring', async () => {
        status.textContent = await restoreFromHistory(i, device);
        if (device.connected && device.hasPresets) onFm1 = await device.listPresets();
        ev.changed();
      }) }),
    )));

    stateEl.textContent = !device.connected ? 'Not connected' : !device.hasPresets ? 'Keeps no presets' : !onFm1 ? 'Connected · reading…' : `On the FM-1 · ${onFm1.length} preset${onFm1.length === 1 ? '' : 's'}`;
    stateEl.className = `lib-state${ready() || (busy && onFm1) ? ' live' : ''}`;
    sendAll.disabled = !ready() || !mine.length;
    readBtn.hidden = !device.connected;
    readBtn.disabled = busy || !device.hasPresets;
    const kept = (e: DevicePresetEntry): Preset | undefined => mine.find((x) => x.structure === e.structure && sameName(devicePresetName(x.name), e.name));
    fm1El.replaceChildren(...(device.connected && onFm1 && onFm1.length ? onFm1.map((e) => el('div', { class: 'bank-row' },
      el('span', { class: 'grow', textContent: e.name }),
      ...short(e),
      el('span', { class: 'muted', textContent: label(e.structure) }),
      el('button', { class: 'delete', textContent: 'Delete', title: 'delete it on the FM-1 (asks first; a device set to it keeps its sound)', disabled: !ready(), onclick: () => {
        const copy = !!kept(e);
        if (!window.confirm(`Delete the preset "${e.name}" on the FM-1? ${copy ? 'Your copy in this browser stays.' : 'This browser has no copy (← keeps one), so it is gone for good.'} A device set to it keeps its sound but no longer names it.`)) return;
        void run('Delete preset', async () => {
          await device.deletePreset(e.structure, e.name);
          onFm1 = (onFm1 ?? []).filter((x) => x !== e);
          status.textContent = `"${e.name}" deleted on the FM-1: a device set to it keeps its sound, with no preset named`;
        });
      } }),
      el('button', { class: 'lib-move', textContent: '←', ariaLabel: `copy "${e.name}" into this browser`, disabled: !ready(),
        title: kept(e) ? 'Copy it into this browser, replacing your preset of that name (you can undo it)' : 'Copy it into this browser', onclick: () => void run('Copying', async () => {
          const v = await device.getPreset(e.structure, e.name);
          if (!v) throw new Error('the FM-1 has no such preset any more');
          const before = kept(e);
          const as = addUserPreset(e.structure, e.name, v);
          ev.changed();
          status.textContent = as ? `"${as}" is in your presets` : `"${e.name}" is a factory preset's name: not copied`;
          if (as && before) showUndo(`Preset "${before.name}" replaced`, () => putBack(before));
        }) }),
    )) : [el('p', { class: 'muted', textContent: !device.connected ? 'Connect an FM-1 to see its presets (ENV held + SAVE stores one there).' : !device.hasPresets ? 'This firmware keeps no presets: update it.' : onFm1 ? 'None yet. ENV held + SAVE on the FM-1 stores one.' : 'Reading…' })]));
  };

  sendAll.onclick = () => send(userPresets());
  readBtn.onclick = () => void readDevice();

  root.append(
    el('div', { class: 'lib-cols' },
      el('section', { class: 'card lib-col', ariaLabel: 'In this browser' },
        el('h2', {}, el('span', { class: 'mtag src', textContent: 'MINE' }), 'In this browser', mineCount),
        el('p', { class: 'muted', textContent: 'Your saved sounds. A preset of an instrument with an FX drawer holds the drawer too: its effects in order, their controls and whether each is on. The FM-1 offers one only where the instrument and its drawer match.' }),
        olderBar,
        mineEl,
        replacedHead,
        replacedEl,
      ),
      el('section', { class: 'card lib-col', ariaLabel: 'FM-1' },
        el('h2', {}, el('span', { class: 'mtag util', textContent: 'FM-1' }), 'FM-1', stateEl),
        el('p', { class: 'muted', textContent: 'The FM-1 keeps its own presets. Save preset writes both while an FM-1 is linked; otherwise move them with → and ←: nothing syncs by itself when it connects (under Live a preset stored on the FM-1 comes over).' }),
        el('div', { class: 'toolbar' }, sendAll, readBtn),
        fm1El,
        status,
      ),
    ),
  );
  refresh();
  return {
    refresh,
    enter() {
      refresh();
      if (device.connected) void readDevice();
    },
    deviceChanged(shown) {
      onFm1 = null;
      refresh();
      if (shown && device.connected) void readDevice();
    },
  };
}
