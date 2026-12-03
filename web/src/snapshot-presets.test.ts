// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
// Save preset on the candidate heard (D-1426, owner 2026-11-24, D9): one item per engine of the patch heard (presetEngines),
// an instrument with its FX drawer and never the Output drawer; the Store dialog stores the values heard, edits included,
// as one undo step of that candidate. No other candidate gives presets (D-993 is superseded).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FACTORY } from './assemblies';
import { assembliesOf, insertAssembly, parentOf, type AssemblyInst } from './assembly';
import { capturePreset, currentValues, replacedPresets, setFactoryPresets, userPresets } from './device-presets';
import { buildSelectedFactoryBank } from './factory-bank';
import { drawerScope } from './fx-preset';
import { drawerPresetInfo } from './fx-preset-format';
import { Editor, type EditorEvents } from './editor';
import { DEFS } from './modules';
import { newPatch, validatePatch, type Patch } from './patch';
import { fm1EntryName, presetEngines, presetsSaved, soundName } from './snapshot-presets';
import type { SavedPreset } from './preset-sync';
import { rowOrder, structureOf } from './structure';

vi.hoisted(() => {
  const g = globalThis as unknown as Record<string, unknown>;
  g.ResizeObserver ??= class { observe(): void {} unobserve(): void {} disconnect(): void {} };
  if (!(document as unknown as { fonts?: unknown }).fonts) Object.defineProperty(document, 'fonts', { value: { addEventListener() {}, ready: Promise.resolve() } });
  const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.checkVisibility ??= () => true;
  proto.scrollTo ??= () => {};
  const dialog = (globalThis as unknown as { HTMLDialogElement?: { prototype: Record<string, unknown> } }).HTMLDialogElement?.prototype;
  if (dialog) dialog.showModal ??= function (this: HTMLElement) { this.setAttribute('open', ''); };
});

const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** a patch on an editor: one Oracle V that has an Init preset, or `start` and its engine `engine` */
function rig(start?: { patch: Patch; engine: number }): { editor: Editor; a: AssemblyInst } {
  const p = start?.patch ?? newPatch(DEFS);
  const a = start ? p.assemblies!.find((x) => x.id === start.engine)! : insertAssembly(p, DEFS, FACTORY.find((d) => d.name === 'Oracle V')!, 0, 0);
  if (!start) setFactoryPresets([{ structure: structureOf(p, a), name: 'Init', values: currentValues(p, a), factory: true }]);
  document.body.innerHTML = '<div id="canvas"><div id="canvas-space"><div id="patch-world"><svg id="cables"></svg><div id="modules"></div><svg id="cable-glow"></svg><svg id="patch-preview"></svg></div></div></div>';
  const ev: EditorEvents = {
    onStructure() {}, onParam() {}, onAtt() {}, onBypass() {}, onRange() {}, onTrack() {}, onTransport() {},
    onLayout() {}, onError() {}, onSaveAssembly() {}, onPresetsSaved: (s) => void told.push(s),
  };
  const editor = new Editor(document.getElementById('canvas')!, copy(p), ev);
  return { editor, a: editor.patch.assemblies!.find((x) => x.id === a.id)! };
}

/** a version of the editor's patch with the engine's card rows moved by `by` (each within its range) */
function version(editor: Editor, a: AssemblyInst, by: number): Patch {
  const v = copy(editor.patch);
  for (const r of a.params) {
    const m = v.modules.find((x) => x.id === r.module)!;
    const pd = DEFS[m.type].params.find((d) => d.name === r.param);
    if (pd) m.params[r.param] = Math.min(pd.max, Math.max(pd.min, (m.params[r.param] ?? 0) + by * (pd.max - pd.min)));
  }
  return v;
}

const valuesOf = (p: Patch, id: number): number[] => currentValues(p, p.assemblies!.find((x) => x.id === id)!);

/** what the editor told main.ts it saved (onPresetsSaved), each save's presets */
let told: SavedPreset[][] = [];

/** Save preset as… on engine `id` of the patch heard, the Save dialog answered with `name` */
function savePreset(editor: Editor, id: number, name: string): void {
  editor.savePresetAs(id);
  const dlg = document.querySelector<HTMLDialogElement>('dialog.preset-store')!;
  dlg.querySelector('input')!.value = name;
  dlg.returnValue = 'store';
  dlg.dispatchEvent(new Event('close'));
}

/** engine `a`'s first card row moved by `by` in the editor (an edit) */
function nudge(editor: Editor, a: AssemblyInst, by = 0.01): void {
  const r = rowOrder(editor.patch, a)[0];
  const m = editor.patch.modules.find((x) => x.id === r.module)!;
  editor.setParam(r.module, r.param, m.params[r.param] + by);
}

beforeEach(() => {
  localStorage.clear();
  told = [];
});

describe('Save preset on the candidate heard (D-1426)', () => {
  it('offers one item per top-level engine with presets', () => {
    const { editor, a } = rig();
    expect(presetEngines(editor.patch).map((x) => x.id)).toEqual([a.id]);
  });

  it('never offers a drawer: the Output drawer belongs to the patch, an FX drawer goes with its instrument', () => {
    const patch = validatePatch(copy(buildSelectedFactoryBank().find((e) => e.name === 'Monolith D')!.patch), DEFS);
    const tops = assembliesOf(patch).filter((a) => !parentOf(patch, a.id));
    setFactoryPresets(tops.map((a) => ({ structure: structureOf(patch, a), name: 'Init', values: currentValues(patch, a), factory: true })));
    const engine = patch.assemblies!.find((x) => drawerScope(patch, x))!;
    expect(presetEngines(patch).map((x) => x.id)).toContain(engine.id);
    expect(presetEngines(patch).filter((x) => x.drawer)).toEqual([]);
  });

  it('stores the values of the candidate heard, its edits included, as one undo step of that candidate', () => {
    const { editor, a } = rig();
    const b = editor.snaps.take(version(editor, a, 0.1));
    editor.showSnapshot(b.letter);
    const heard = version(editor, a, 0.05);
    for (const r of editor.patch.assemblies!.find((x) => x.id === a.id)!.params) editor.setParam(r.module, r.param, heard.modules.find((m) => m.id === r.module)!.params[r.param]);
    savePreset(editor, a.id, 'Heard');
    expect(userPresets().find((x) => x.name === 'Heard')!.values).toEqual(valuesOf(editor.patch, a.id));
    expect(valuesOf(editor.patch, a.id)).not.toEqual(valuesOf(JSON.parse(b.original) as Patch, a.id));
    // (the store is a step of B: A's undo knows nothing of it)
    editor.showSnapshot('A');
    editor.undo();
    expect(userPresets().some((x) => x.name === 'Heard')).toBe(true);
  });

  it('an instrument goes with its FX drawer', () => {
    const patch = validatePatch(copy(buildSelectedFactoryBank().find((e) => e.name === 'Monolith D')!.patch), DEFS);
    const engine = patch.assemblies!.find((x) => drawerScope(patch, x))!.id;
    const { editor, a } = rig({ patch, engine });
    savePreset(editor, a.id, 'Wet');
    const preset = userPresets().find((x) => x.name === 'Wet')!;
    expect(drawerPresetInfo(preset)).toBeTruthy();
    expect(preset.values).toEqual(capturePreset(editor.patch, a, 'Wet').values);
  });

  it('a patch without an FX drawer stores card values only', () => {
    const { editor, a } = rig();
    expect(drawerScope(editor.patch, a)).toBeNull();
    savePreset(editor, a.id, 'Dry');
    const preset = userPresets().find((x) => x.name === 'Dry')!;
    expect(drawerPresetInfo(preset)).toBeFalsy();
    expect(preset.values).toHaveLength(rowOrder(editor.patch, a).length);
    expect(editor.tweaked(editor.snaps.shown)).toBe(false);   // (the card names the preset now; the sound is as made)
  });
});

describe('Save preset: Save over, Save as…, Saved (owner 2026-11-30, D-1232, D-1229)', () => {
  it('reads "Saved" while every engine plays a preset; Save does nothing then', () => {
    const { editor } = rig();
    expect(presetsSaved(editor.patch)).toBe(true);   // (a fresh engine holds its Init)
    expect(editor.savePresets(presetEngines(editor.patch).map((x) => x.id))).toBe(false);
    expect(told).toEqual([]);
  });

  it('Save writes over the preset the engine was loaded from, no question, and tells main what it replaced', () => {
    const { editor, a } = rig();
    savePreset(editor, a.id, 'Pad');
    nudge(editor, a);
    expect(presetsSaved(editor.patch)).toBe(false);
    expect(document.querySelector('dialog.preset-store')).toBeNull();
    expect(editor.savePresets([a.id])).toBe(true);
    expect(document.querySelector('dialog.preset-store')).toBeNull();   // (no question)
    expect(userPresets().filter((x) => x.name === 'Pad').map((x) => x.values)).toEqual([valuesOf(editor.patch, a.id)]);
    expect(told[1].map((s) => [s.put.name, s.loaded, s.replaced.length])).toEqual([['Pad', 'Pad', 1]]);
    expect(replacedPresets().map((r) => r.preset.name)).toEqual(['Pad']);
    expect(presetsSaved(editor.patch)).toBe(true);
  });

  it('Save on a factory preset makes a user preset of its name in its place, never "<name> 2"', () => {
    const { editor, a } = rig();
    nudge(editor, a);
    editor.patch.assemblies!.find((x) => x.id === a.id)!.preset = 'Init';
    editor.savePresets([a.id]);
    expect(userPresets().map((x) => x.name)).toEqual(['Init']);
    expect(told[0][0].factory?.name).toBe('Init');
  });

  it('Save as… starts from the preset it was loaded from; that name replaces it, and the button says so', () => {
    const { editor, a } = rig();
    savePreset(editor, a.id, 'Pad');
    nudge(editor, a);
    editor.savePresetAs(a.id);
    const dlg = document.querySelector<HTMLDialogElement>('dialog.preset-store')!;
    const input = dlg.querySelector('input')!;
    expect(input.value).toBe('Pad');
    expect(dlg.querySelector<HTMLButtonElement>('button.primary')!.textContent).toBe('Replace "Pad"');
    input.value = 'Lead';
    input.dispatchEvent(new Event('input'));
    expect(dlg.querySelector<HTMLButtonElement>('button.primary')!.textContent).toBe('Save');
    dlg.returnValue = 'store';
    dlg.dispatchEvent(new Event('close'));
    expect(userPresets().map((x) => x.name).sort()).toEqual(['Lead', 'Pad']);
  });

  it('Add to palette\'s name (D-1233): exactly presets, no question and their names; edited, the preset it was loaded from', () => {
    const { editor, a } = rig();
    expect(soundName(editor.patch, 'Untitled B')).toEqual({ ask: false, name: 'Init', uses: ['Init'] });
    savePreset(editor, a.id, 'Pad');
    expect(soundName(editor.patch, 'Untitled B')).toEqual({ ask: false, name: 'Pad', uses: ['Pad'] });
    nudge(editor, a);
    expect(soundName(editor.patch, 'Untitled B')).toEqual({ ask: true, initial: 'Pad' });
    // (exactly a preset only the FM-1 has: no question either)
    const theirs = { ...capturePreset(editor.patch, a, 'THEIRS'), name: 'THEIRS' };
    expect(soundName(editor.patch, 'Untitled B', [theirs])).toEqual({ ask: false, name: 'THEIRS', uses: ['THEIRS'] });
    // (the edited engines take presets of the name given: Pad, over Pad)
    expect(editor.savePresetsNamed([a.id], 'Pad')!.saved.map((s) => s.put.name)).toEqual(['Pad']);
    expect(soundName(editor.patch, 'x')).toEqual({ ask: false, name: 'Pad', uses: ['Pad'] });
    expect(told).toHaveLength(1);   // (savePresetsNamed leaves the telling to its caller)
  });

  it('Add to palette\'s name for an edited engine no preset was loaded on: the patch\'s name, never the candidate\'s letter (N4)', () => {
    const { editor, a } = rig();
    editor.patch.name = 'Night Drive';
    nudge(editor, a);
    expect(a.preset).toBeUndefined();
    expect(soundName(editor.patch, 'Night Drive B')).toEqual({ ask: true, initial: 'Night Drive' });
    // (no engine with presets: the patch it stores keeps the candidate's letter, D-1240)
    const plain = newPatch(DEFS);
    plain.name = 'Night Drive';
    expect(soundName(plain, 'Night Drive B')).toEqual({ ask: true, initial: 'Night Drive B' });
  });

  it('the FM-1 palette entry of a sound that is exactly presets: the patch\'s name, never a candidate\'s letter (N4; the 1.33.1 checklist\'s "ALGO FOUR V1.13 D")', () => {
    const { editor, a } = rig();
    editor.patch.name = 'Algo Four v1.13';
    savePreset(editor, a.id, 'Old Harp');
    expect(soundName(editor.patch, 'Algo Four v1.13 D')).toMatchObject({ ask: false, name: 'Old Harp' });
    expect(fm1EntryName(editor.patch, 'Algo Four v1.13 D')).toBe('Algo Four v1.13');
    editor.patch.name = ' ';
    expect(fm1EntryName(editor.patch, 'Untitled')).toBe('Untitled');
  });

  it('askPresetName (the floppy Save on a Mutate result, N5, N6): the loaded preset\'s name filled in, a name in use reads Replace, stores nothing itself', async () => {
    const { editor, a } = rig();
    savePreset(editor, a.id, 'Pad');
    nudge(editor, a);
    const asked = editor.askPresetName(a, { grown: true });
    const dlg = document.querySelector<HTMLDialogElement>('dialog.preset-store')!;
    const input = dlg.querySelector('input')!;
    expect(input.value).toBe('Pad');
    expect(dlg.querySelector<HTMLButtonElement>('button.primary')!.textContent).toBe('Replace');
    expect(dlg.querySelector('.preset-store-note')!.textContent).toMatch(/^Replaces Pad\./);
    input.value = 'Pad 2';
    input.dispatchEvent(new Event('input'));
    expect(dlg.querySelector<HTMLButtonElement>('button.primary')!.textContent).toBe('Save');
    dlg.returnValue = 'store';
    dlg.dispatchEvent(new Event('close'));
    expect(await asked).toBe('Pad 2');
    expect(userPresets().map((x) => x.name)).toEqual(['Pad']);
  });
});
