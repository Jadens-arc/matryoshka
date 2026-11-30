// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
// A slider row whose thumb's right edge reaches its value has the value stand just left of the thumb: the row is marked
// `top` (style.css moves the value). The editor measures the bar and the value: the wider the value, the sooner it moves.
// Choices and switches have no thumb and stay as they are.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Editor, type EditorEvents } from './editor';
import { DEFS } from './modules';
import { addModule, newPatch } from './patch';
import { valueBesideThumb } from './slider-jack';

vi.hoisted(() => {
  const g = globalThis as unknown as Record<string, unknown>;
  g.ResizeObserver ??= class { observe(): void {} unobserve(): void {} disconnect(): void {} };
  if (!(document as unknown as { fonts?: unknown }).fonts) Object.defineProperty(document, 'fonts', { value: { addEventListener() {}, ready: Promise.resolve() } });
  const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.checkVisibility ??= () => true;
  proto.scrollTo ??= () => {};
});

afterEach(() => vi.restoreAllMocks());

/** an editor on a patch with one Scale (gain: -4..4) and one Output, its bars 200 px wide and each value `valueW` px of text
 *  (jsdom lays nothing out); the bar of a row */
function rig(gain: number, valueW = 30): (type: string, param: string) => HTMLElement {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) { return this.classList.contains('bar') ? 200 : 0; });
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) { return this.tagName === 'OUTPUT' ? valueW : 0; });
  document.body.innerHTML = '<div id="canvas"><div id="canvas-space"><div id="patch-world"><svg id="cables"></svg><div id="modules"></div><svg id="cable-glow"></svg><svg id="patch-preview"></svg></div></div></div>';
  const p = newPatch(DEFS);
  addModule(p, DEFS.scale, 300, 20).params.gain = gain;
  const ev: EditorEvents = { onStructure() {}, onParam() {}, onAtt() {}, onBypass() {}, onRange() {}, onTrack() {}, onTransport() {}, onLayout() {}, onError() {}, onSaveAssembly() {} };
  const editor = new Editor(document.getElementById('canvas')!, p, ev);
  editor.rebuild();
  // (the measuring pass that follows a rebuild, once the cards are laid out)
  (editor as unknown as { placeValues(): void }).placeValues();
  return (type, param) => {
    const id = editor.patch.modules.find((m) => m.type === type)!.id;
    return document.querySelector<HTMLElement>(`.param.bar[data-mod="${id}"][data-param="${param}"]`)!;
  };
}

describe('a slider row keeps its value clear of the thumb', () => {
  it('moves the value once the thumb\'s right edge reaches it, measured', () => {
    // a 200 px bar with 30 px of value: the thumb's right edge (14 px thumb, 3 px of room) meets the value's left edge (6 px
    // padding) past 147 / 186 = 79 % of the way
    expect(valueBesideThumb(0.78, 200, 30)).toBe(false);
    expect(valueBesideThumb(0.80, 200, 30)).toBe(true);
    // a narrower value moves later, a wider bar too
    expect(valueBesideThumb(0.80, 200, 10)).toBe(false);
    expect(valueBesideThumb(0.80, 400, 30)).toBe(false);
  });

  it('marks the row whose thumb has reached its value, and only that row', () => {
    expect(rig(4)('scale', 'gain').classList.contains('top')).toBe(true);
    // 87.5 %: between 80 and 90 % the thumb covered the value before
    const high = rig(3)('scale', 'gain');
    expect(high.classList.contains('top')).toBe(true);
    expect(Number(high.style.getPropertyValue('--at-top'))).toBeCloseTo(0.875);
    expect(rig(2)('scale', 'gain').classList.contains('top')).toBe(false);     // (75 %)
    // the same 87.5 % with a 4 px value: the thumb has not reached it
    expect(rig(3, 4)('scale', 'gain').classList.contains('top')).toBe(false);
    const bar = rig(0);
    expect(bar('scale', 'gain').classList.contains('top')).toBe(false);
    expect(bar('scale', 'offset').classList.contains('top')).toBe(false);
  });
});
