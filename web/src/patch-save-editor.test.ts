// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
// The sidebar's Save in the editor (D-1660): a factory patch as the editor opens it is the factory patch Save compares
// with, and Editor.savePresetsOver saves each engine over the preset named, one undo step. Save as new instrument
// (D-1664): a card's instrument forked under a chosen name, its presets copied when ticked.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { capturePreset, presetsOf, userPresets } from './device-presets';
import { Editor, type EditorEvents } from './editor';
import './factory-presets';
import { instrument, instrumentOf } from './instrument';
import { askNameAndCheck } from './name-prompt';
import { planSave, saveBase } from './patch-save';
import { FM1_PRESETS } from './presets';
import { presetEngines } from './snapshot-presets';
import { rowOrder } from './structure';

vi.hoisted(() => {
  const g = globalThis as unknown as Record<string, unknown>;
  g.ResizeObserver ??= class { observe(): void {} unobserve(): void {} disconnect(): void {} };
  if (!(document as unknown as { fonts?: unknown }).fonts) Object.defineProperty(document, 'fonts', { value: { addEventListener() {}, ready: Promise.resolve() } });
  const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.checkVisibility ??= () => true;
  proto.scrollTo ??= () => {};
});

let forked: { name: string; copied: number; undo: () => void }[] = [];
beforeEach(() => {
  localStorage.clear();
  forked = [];
});

function open(name: string): Editor {
  document.body.innerHTML = '<div id="canvas"><div id="canvas-space"><div id="patch-world"><svg id="cables"></svg><div id="modules"></div><svg id="cable-glow"></svg><svg id="patch-preview"></svg></div></div></div>';
  const ev: EditorEvents = {
    onStructure() {}, onParam() {}, onAtt() {}, onBypass() {}, onRange() {}, onTrack() {}, onTransport() {},
    onLayout() {}, onError() {}, onSaveAssembly() {}, onForked: (name, copied, undo) => void forked.push({ name, copied, undo }),
  };
  return new Editor(document.getElementById('canvas')!, FM1_PRESETS[name](), ev);
}

describe('Save as new instrument (owner 2026-12-02, Q21, D-1664)', () => {
  it('asks for the name with "Copy presets too?" ticked', async () => {
    const answer = askNameAndCheck({ title: 'Save as new instrument', initial: 'Oracle V', check: { label: 'Copy presets too?', checked: true } });
    const form = document.querySelector<HTMLFormElement>('form.name-prompt')!;
    const tick = form.querySelector<HTMLInputElement>('.name-prompt-check input')!;
    expect(tick.checked).toBe(true);
    expect(form.querySelector('.name-prompt-check')!.textContent).toBe('Copy presets too?');
    form.querySelector<HTMLInputElement>('.name-prompt-input')!.value = 'Glass Oracle';
    tick.checked = false;
    form.requestSubmit();
    expect(await answer).toEqual({ name: 'Glass Oracle', checked: false });
  });

  it('a new identity under the chosen name, the card labelled so, the presets copied as its own; Undo takes it all back', () => {
    const editor = open('Oracle V');
    const a = presetEngines(editor.patch)[0];
    const before = instrumentOf(editor.patch, a);
    const listed = presetsOf(editor.patch, a).length;
    expect(editor.fork(a.id, 'Glass Oracle', true)).toBe(true);
    const now = editor.patch.assemblies!.find((x) => x.id === a.id)!;
    const id = instrumentOf(editor.patch, now);
    expect(id).not.toBe(before);
    expect(instrument(id)).toMatchObject({ name: 'Glass Oracle', forkOf: { id: before } });
    expect(now.label).toBe('Glass Oracle');
    expect(forked.map((f) => [f.name, f.copied])).toEqual([['Glass Oracle', listed]]);
    expect(userPresets().filter((p) => p.instrument === id)).toHaveLength(listed);
    forked[0].undo();
    expect(userPresets().filter((p) => p.instrument === id)).toEqual([]);
    const back = editor.patch.assemblies!.find((x) => x.id === a.id)!;
    expect(instrumentOf(editor.patch, back)).toBe(before);
    expect(back.label).toBe(a.label);
  });

  it('unticked: no presets copied', () => {
    const editor = open('Oracle V');
    const a = presetEngines(editor.patch)[0];
    editor.fork(a.id, 'Bare Oracle', false);
    expect(forked[0].copied).toBe(0);
    expect(userPresets()).toEqual([]);
  });
});

describe('the sidebar Save in the editor (D-1660)', () => {
  it.each(Object.keys(FM1_PRESETS))('%s as opened: nothing to save', (name) => {
    const editor = open(name);
    const base = saveBase(editor.patch, '', [])!;
    expect(base.mine).toBe(false);
    expect(planSave(editor.patch, base.patch)).toMatchObject({ devices: [], playing: [], patch: '', tempo: null });
  });

  it('savePresetsOver saves the 909 Kit over its Init in one undo step, and Save then finds nothing', () => {
    const editor = open('909 Kit');
    const a = presetEngines(editor.patch)[0];
    const r = rowOrder(editor.patch, a)[0];
    const m = editor.patch.modules.find((x) => x.id === r.module)!;
    editor.setParam(r.module, r.param, m.params[r.param] + 0.01);
    const base = saveBase(editor.patch, '', [])!.patch;
    const plan = planSave(editor.patch, base);
    expect(plan.devices.map((d) => d.loaded)).toEqual(['Init']);
    const out = editor.savePresetsOver(plan.devices.map((d) => ({ id: d.id, name: d.loaded! })));
    expect(out!.saved.map((s) => [s.put.name, s.loaded, !!s.factory])).toEqual([['Init', 'Init', true]]);
    expect(userPresets().map((x) => x.values)).toEqual([capturePreset(editor.patch, presetEngines(editor.patch)[0], '').values]);
    expect(planSave(editor.patch, base)).toMatchObject({ devices: [], playing: [], patch: '' });
  });
});
