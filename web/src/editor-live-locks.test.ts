// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
// Live P-lock recording in the editor (#519 Q2): while REC records and the armed track plays, a card's slider on a row of
// a device the track drives locks the step playing, the row's own value kept; each step the playhead reaches while it
// moves gets the value; a rested slider writes nothing more and goes back to the row's value; REC off moves the row.
import { afterEach, expect, it, vi } from 'vitest';
import { Editor, type EditorEvents } from './editor';
import { LIVE_LOCK_MS } from './live-locks';
import { FM1_PRESETS } from './presets';
import './factory-presets';

vi.hoisted(() => {
  globalThis.ResizeObserver ??= class { observe(): void {} unobserve(): void {} disconnect(): void {} };
  Object.defineProperty(document, 'fonts', { value: { addEventListener() {}, ready: Promise.resolve() } });
  HTMLElement.prototype.checkVisibility ??= () => true;
  HTMLElement.prototype.scrollTo ??= () => {};
});
afterEach(() => vi.useRealTimers());

it('a slider turned while REC records locks each step it plays over, not the row’s value', () => {
  vi.useFakeTimers();
  document.body.innerHTML = '<div id="canvas"><div id="canvas-space"><div id="patch-world"><svg id="cables"></svg><div id="modules"></div><svg id="cable-glow"></svg><svg id="patch-preview"></svg></div></div></div>';
  let uploads = 0;
  const params: string[] = [];
  const ev: EditorEvents = { onStructure() { uploads++; }, onParam(id, name) { params.push(`${id}/${name}`); }, onAtt() {}, onBypass() {}, onRange() {}, onTrack() {}, onTransport() {}, onLayout() {}, onError() {}, onSaveAssembly() {} };
  const editor = new Editor(document.getElementById('canvas')!, structuredClone(FM1_PRESETS['Meridian 8']()), ev);
  const track = () => editor.patch.modules.find((m) => m.type === 'steps')!;
  const id = track().id;
  const slider = (module: number, param: string) => document.querySelector<HTMLInputElement>(`[data-mod="${module}"][data-param="${param}"] input[type=range]`);
  const row = editor.lockRows(id).find((r) => !r.pd.choices && !r.pd.toggle && slider(r.module, r.param));
  expect(row).toBeDefined();
  const target = () => editor.patch.modules.find((m) => m.id === row!.module)!;
  const base = target().params[row!.param];
  const turn = (to: string): void => {
    const input = slider(row!.module, row!.param)!;
    input.value = to;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const at = (pos: number) => editor.showSteps([{ id, pos, mute: false }], { pattern: 0, song: 0, tracks: [{ id, pat: 0, queued: -1, entry: -1 }] });
  const lockAt = (k: number) => track().locks?.find((l) => l.at === k && l.module === row!.module && l.param === row!.param);

  editor.armTrack(id);
  editor.setRec(true);
  at(2);
  const input = slider(row!.module, row!.param)!;
  const far = String(Number(input.value) === Number(input.max) ? input.min : input.max);
  turn(far);
  expect(target().params[row!.param]).toBe(base);
  expect(params).toEqual([]);
  const v = lockAt(2)?.value;
  expect(v).toBeDefined();
  expect(v).not.toBe(base);
  expect(uploads).toBe(1);

  at(3);
  expect(lockAt(3)?.value).toBe(v);
  vi.advanceTimersByTime(LIVE_LOCK_MS + 10);
  at(4);
  expect(lockAt(4)).toBeUndefined();
  expect(slider(row!.module, row!.param)!.value).not.toBe(far);   // (the thumb back on the row's value)

  editor.setRec(false);
  turn(far);
  expect(target().params[row!.param]).not.toBe(base);
  expect(lockAt(5)).toBeUndefined();
});
