// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
// The name a sound shows (owner 2026-12-02, N1–N8): its engines' presets joined with " + ", the live asterisk compared
// exactly (D-1226) and cleared by turning a knob back, the fallbacks with no preset loaded, the palette chips' names and
// the playing chip's asterisk; Mutate, Generate and Randomize results marked, their Save always asking for a name, and
// "Replaces <name>" with Replace when the name is in use.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FACTORY } from './assemblies';
import { insertAssembly, type AssemblyInst } from './assembly';
import { applyPreset, capturePreset, currentValues, presetsOf, replacedPresets, setFactoryPresets, userPresets, type Preset } from './device-presets';
import { translate, versionsOf } from './instrument';
import { Editor, type EditorEvents } from './editor';
import { DEFS } from './modules';
import { newPatch, type Patch } from './patch';
import { chipLabel, chipMeta } from './palette-view';
import { differsFromSaved } from './saved';
import { chipName, chipStar, engineName, soundLabel } from './sound-names';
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
const never = (): boolean => false;

/** a patch with one Oracle V per name in `names` (default one), each with a factory preset Init of its values as made */
function patchOf(count = 1): { p: Patch; as: AssemblyInst[] } {
  const p = newPatch(DEFS);
  p.name = 'Night Bus';
  const as = Array.from({ length: count }, (_, i) => insertAssembly(p, DEFS, FACTORY.find((d) => d.name === 'Oracle V')!, 0, 300 * i));
  setFactoryPresets([{ structure: structureOf(p, as[0]), name: 'Init', values: currentValues(p, as[0]), factory: true }]);
  return { p, as };
}

/** engine `a`'s first card row moved by `by` (each within its range) */
function nudge(p: Patch, a: AssemblyInst, by: number): void {
  const r = rowOrder(p, a)[0];
  const m = p.modules.find((x) => x.id === r.module)!;
  m.params[r.param] += by;
}

/** the patch on an editor */
function rig(p: Patch): Editor {
  document.body.innerHTML = '<div id="canvas"><div id="canvas-space"><div id="patch-world"><svg id="cables"></svg><div id="modules"></div><svg id="cable-glow"></svg><svg id="patch-preview"></svg></div></div></div>';
  const ev: EditorEvents = {
    onStructure() {}, onParam() {}, onAtt() {}, onBypass() {}, onRange() {}, onTrack() {}, onTransport() {},
    onLayout() {}, onError() {}, onSaveAssembly() {},
  };
  return new Editor(document.getElementById('canvas')!, copy(p), ev);
}

beforeEach(() => {
  localStorage.clear();
});

describe('a sound\'s name (owner 2026-12-02, N1–N4)', () => {
  it('named after its engine\'s preset; the asterisk while a value differs, gone once the knob is back (exact, D-1226)', () => {
    const { p, as: [a] } = patchOf();
    const init = { structure: structureOf(p, a), name: 'Init', values: currentValues(p, a), factory: true } satisfies Preset;
    expect(applyPreset(p, a, init)).toBe(true);
    expect(soundLabel(p, never)).toEqual({ text: 'Init', star: false, presets: true });
    nudge(p, a, 0.01);
    expect(soundLabel(p, never)).toEqual({ text: 'Init*', star: true, presets: true });
    expect(engineName(p, a)).toEqual({ name: 'Init', star: true });
    nudge(p, a, -0.01);
    expect(soundLabel(p, never).text).toBe('Init');
  });

  it('several engines join with " + ", each with its own asterisk (the same text twice once)', () => {
    const { p, as: [a, b] } = patchOf(2);
    const pad = capturePreset(p, b, 'Pad');
    setFactoryPresets([{ structure: structureOf(p, a), name: 'Init', values: currentValues(p, a), factory: true }, { ...pad, factory: true }]);
    a.preset = 'Init';
    nudge(p, b, 0.02);
    const pad2 = capturePreset(p, b, 'Pad');
    setFactoryPresets([{ structure: structureOf(p, a), name: 'Init', values: currentValues(p, a), factory: true }, { ...pad2, factory: true }]);
    b.preset = 'Pad';
    expect(soundLabel(p, never).text).toBe('Init + Pad');
    nudge(p, b, 0.01);
    expect(soundLabel(p, never)).toMatchObject({ text: 'Init + Pad*', star: true });
    b.preset = 'Init';
    nudge(p, b, -0.03);
    expect(soundLabel(p, never).text).toBe('Init');
  });

  it('no preset loaded: a preset whose values match exactly; else none from that engine, and the patch\'s name (starred when it differs from the patch as saved)', () => {
    const { p, as: [a] } = patchOf();
    delete a.preset;
    expect(engineName(p, a)).toEqual({ name: 'Init', star: false });
    expect(soundLabel(p, never).text).toBe('Init');
    nudge(p, a, 0.01);
    expect(engineName(p, a)).toBeNull();
    expect(soundLabel(p, never)).toEqual({ text: 'Night Bus', star: false, presets: false });
    expect(soundLabel(p, () => true)).toEqual({ text: 'Night Bus*', star: true, presets: false });
    // (a preset that is no longer to be found: its name, starred)
    a.preset = 'Gone';
    expect(engineName(p, a)).toEqual({ name: 'Gone', star: true });
  });

  it('the patch as saved: Your patches\' copy of its name, else the factory patch; positions, the name and card preset names are no change', () => {
    const { p, as: [a] } = patchOf();
    expect(differsFromSaved(p, [], null)).toBe(true);
    const saved = [{ name: 'Night Bus', patch: copy(p), saved: 0 }];
    expect(differsFromSaved(p, saved)).toBe(false);
    const moved = copy(p);
    moved.assemblies![0].x += 40;
    moved.assemblies![0].preset = 'Init';
    expect(differsFromSaved(moved, saved)).toBe(false);
    expect(differsFromSaved(p, [], copy(p))).toBe(false);
    nudge(p, a, 0.01);
    expect(differsFromSaved(p, saved)).toBe(true);
  });

  it('a patch saved nowhere here (a Community patch) is as saved when it is as it opened: no asterisk on an unedited open (N4; the 1.33.1 checklist\'s "Monolith D v1.13*")', () => {
    const { p, as: [a] } = patchOf();
    const opened = copy(p);
    expect(differsFromSaved(p, [], null, opened)).toBe(false);
    // (one of another name is not its copy; Your patches' copy of its name comes first)
    expect(differsFromSaved(p, [], null, { ...opened, name: 'Elsewhere' })).toBe(true);
    nudge(p, a, 0.01);
    expect(differsFromSaved(p, [], null, opened)).toBe(true);
    expect(differsFromSaved(p, [{ name: 'Night Bus', patch: copy(p), saved: 0 }], null, opened)).toBe(false);
  });

  it('a preset made on another version of the instrument names it too, translated (D-1650)', () => {
    const { p, as: [a] } = patchOf();
    delete a.preset;
    nudge(p, a, 0.01);
    expect(soundLabel(p, never).text).toBe('Night Bus');
    // (Oracle V as it was in 1.13: a preset of its values on that version)
    const before = versionsOf('f:Oracle V').find((v) => v.tag === 'v1.13')!.structure;
    const old = translate(currentValues(p, a), structureOf(p, a), before, 'f:Oracle V')!;
    localStorage.setItem('matryoshka.presets', JSON.stringify([{ structure: before, name: 'Velour Bass', values: old.values, instrument: 'f:Oracle V' }]));
    const listed = presetsOf(p, a).find((x) => x.name === 'Velour Bass')!;
    expect(listed.older?.tag).toBe('v1.13');
    expect(applyPreset(p, a, listed)).toBe(true);
    delete a.preset;
    expect(soundLabel(p, never)).toEqual({ text: 'Velour Bass', star: false, presets: true });
  });
});

describe('palette chips (N1, N7)', () => {
  const chip = { pos: 0, state: 'ok' as const, name: 'NIGHT BUS', presets: ['Init', 'Pad'], pattern: 2, cur: true, next: false, copy: true };

  it('named after the presets it names, joined with " + "; its own name beside its pattern; else its own name', () => {
    expect(chipName('NIGHT BUS', ['Init', 'Pad', 'Pad'])).toBe('Init + Pad');
    expect(chipLabel(chip)).toBe('Init + Pad');
    expect(chipMeta(chip)).toBe('NIGHT BUS · P03');
    expect(chipLabel({ ...chip, presets: [] })).toBe('NIGHT BUS');
    expect(chipMeta({ ...chip, presets: [] })).toBe('P03');
    expect(chipLabel({ ...chip, star: true })).toBe('Init + Pad*');
  });

  it('the playing chip\'s live asterisk: the editor plays its sound and an engine differs from its preset', () => {
    const { p, as: [a] } = patchOf();
    a.preset = 'Init';
    expect(chipStar(p, ['Init'])).toBe(false);
    nudge(p, a, 0.01);
    expect(chipStar(p, ['Init'])).toBe(true);
    expect(chipStar(p, ['Pad'])).toBe(false);   // (another sound: not this chip's)
    expect(chipStar(p, [])).toBe(false);
  });
});

describe('Mutate, Generate and Randomize results (N5, N6)', () => {
  it('Mutate and Randomize mark the candidate heard; Generate marks what it makes; Duplicate keeps the mark', () => {
    const { p, as: [a] } = patchOf();
    const editor = rig(p);
    expect(editor.snaps.shown.grown).toBeUndefined();
    expect(editor.mutate('randomize', { modules: [], assemblies: [a.id] })).toBeGreaterThan(0);
    expect(editor.snaps.shown.grown).toBe('randomize');
    editor.mutate('mutate', { modules: [], assemblies: [a.id] });
    expect(editor.snaps.shown.grown).toBe('mutate');
    const made = editor.makeCandidates(2);
    expect(made.map((s) => s.grown)).toEqual(['mutate', 'mutate']);
    expect(editor.duplicate()!.grown).toBe('mutate');
  });

  it('Save preset on a result always asks, the preset\'s name filled in; a name in use says "Replaces <name>" and its button reads Replace; saving ends the mark', () => {
    const { p, as: [a] } = patchOf();
    const editor = rig(p);
    const e = editor.patch.assemblies!.find((x) => x.id === a.id)!;
    // (a user preset Pad, loaded)
    editor.savePresetAs(e.id);
    let dlg = document.querySelector<HTMLDialogElement>('dialog.preset-store')!;
    dlg.querySelector('input')!.value = 'Pad';
    dlg.returnValue = 'store';
    dlg.dispatchEvent(new Event('close'));
    expect(e.preset).toBe('Pad');
    editor.mutate('mutate', { modules: [], assemblies: [e.id] });
    expect(editor.savePresets([e.id])).toBe(true);
    dlg = document.querySelector<HTMLDialogElement>('dialog.preset-store')!;
    const input = dlg.querySelector('input')!;
    expect(input.value).toBe('Pad');
    expect(dlg.querySelector('button.primary')!.textContent).toBe('Replace');
    expect(dlg.querySelector('.preset-store-note')!.textContent).toMatch(/^Replaces Pad\./);
    input.value = 'Pad dark';
    input.dispatchEvent(new Event('input'));
    expect(dlg.querySelector('button.primary')!.textContent).toBe('Save');
    expect(dlg.querySelector('.preset-store-note')!.textContent).toBe('');
    dlg.returnValue = 'store';
    dlg.dispatchEvent(new Event('close'));
    expect(userPresets().map((x) => x.name).sort()).toEqual(['Pad', 'Pad dark']);
    expect(editor.snaps.shown.grown).toBeUndefined();
    expect(soundLabel(editor.patch, never).text).toBe('Pad dark');
  });

  it('saving under the name of a preset made on an older version says which: "Replace "Velour Bass (v1.13)"", and keeps it to restore (D-1654, D-1230)', () => {
    const { p, as: [a] } = patchOf();
    const before = versionsOf('f:Oracle V').find((v) => v.tag === 'v1.13')!.structure;
    const old = translate(currentValues(p, a), structureOf(p, a), before, 'f:Oracle V')!;
    localStorage.setItem('matryoshka.presets', JSON.stringify([{ structure: before, name: 'Velour Bass', values: old.values, instrument: 'f:Oracle V' }]));
    const editor = rig(p);
    editor.savePresetAs(a.id);
    const dlg = document.querySelector<HTMLDialogElement>('dialog.preset-store')!;
    const input = dlg.querySelector('input')!;
    input.value = 'Velour Bass';
    input.dispatchEvent(new Event('input'));
    expect(dlg.querySelector('button.primary')!.textContent).toBe('Replace "Velour Bass (v1.13)"');
    dlg.returnValue = 'store';
    dlg.dispatchEvent(new Event('close'));
    expect(userPresets().map((x) => [x.name, x.structure])).toEqual([['Velour Bass', structureOf(p, a)]]);
    expect(replacedPresets().map((r) => [r.preset.name, r.preset.structure])).toEqual([['Velour Bass', before]]);
  });

  it('the card\'s preset label: the live asterisk, and with no preset loaded a preset of its exact values (N7)', () => {
    const { p, as: [a] } = patchOf();
    delete a.preset;
    const editor = rig(p);
    const label = (): string => document.querySelector(`[data-asm="${a.id}"] .preset-name, .preset-name`)!.textContent!;
    expect(label()).toBe('Init');
    const e = editor.patch.assemblies!.find((x) => x.id === a.id)!;
    e.preset = 'Init';
    const r = rowOrder(editor.patch, e)[0];
    const m = editor.patch.modules.find((x) => x.id === r.module)!;
    editor.setParam(r.module, r.param, m.params[r.param] + 0.01);
    editor.rebuild();
    expect(label()).toBe('Init*');
  });
});
