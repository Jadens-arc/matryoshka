// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
// A cable's right-click menu on the canvas (#1475): it sets the patch cable's gain and offset in one undoable structural
// edit, the cable then says them by its input jack and in its tooltip; a keys cable has no such menu.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Editor, type EditorEvents } from './editor';
import { DEFS } from './modules';
import { addModule, connect, newPatch, type Patch } from './patch';

vi.hoisted(() => {
  const g = globalThis as unknown as Record<string, unknown>;
  g.ResizeObserver ??= class { observe(): void {} unobserve(): void {} disconnect(): void {} };
  if (!document.fonts) Object.defineProperty(document, 'fonts', { value: { addEventListener() {}, ready: Promise.resolve() } });
  const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.checkVisibility ??= () => true;
  proto.scrollTo ??= () => {};
});

let editor: Editor;
function editorOn(p: Patch, ev: Partial<EditorEvents> = {}): Editor {
  document.body.innerHTML = '<div id="canvas"><div id="canvas-space"><div id="patch-world"><svg id="cables"></svg><div id="modules"></div><svg id="cable-glow"></svg><svg id="patch-preview"></svg></div></div></div>';
  const events: EditorEvents = {
    onStructure() {}, onParam() {}, onAtt() {}, onBypass() {}, onRange() {}, onTrack() {}, onTransport() {},
    onLayout() {}, onError() {}, onSaveAssembly() {}, ...ev,
  };
  editor = new Editor(document.getElementById('canvas')!, p, events);
  editor.drawCables();   // (a rebuild draws the cables a frame later)
  return editor;
}

/** an oscillator into a VCA; a Steps track's keys into an arpeggiator */
function rig(): { p: Patch; vca: number; arp: number } {
  const p = newPatch(DEFS, 'Scaled');
  const osc = addModule(p, DEFS.osc, 20, 300), vca = addModule(p, DEFS.vca, 340, 300);
  const steps = addModule(p, DEFS.steps, 20, 900), arp = addModule(p, DEFS.arp, 340, 900);
  connect(p, DEFS, { module: osc.id, port: 'out' }, { module: vca.id, port: 'in' });
  connect(p, DEFS, { module: steps.id, port: 'keys' }, { module: arp.id, port: 'keys' });
  return { p, vca: vca.id, arp: arp.id };
}

/** the drawn cable whose tooltip names this module */
const cableInto = (name: RegExp): SVGPathElement => [...document.querySelectorAll<SVGPathElement>('#cables path.cable')].find((x) => name.test(x.getAttribute('aria-label') ?? ''))!;
const rightClick = (el: Element): MouseEvent => {
  const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 40, clientY: 40 });
  el.dispatchEvent(e);
  return e;
};
const menuItems = (): HTMLButtonElement[] => [...document.querySelectorAll<HTMLButtonElement>('.ctx button')];
const pick = (text: RegExp): void => menuItems().find((b) => text.test(b.textContent ?? ''))!.click();
/** type into the open entry field, press Set, and draw the cables again */
async function enter(text: string): Promise<void> {
  const form = document.querySelector<HTMLFormElement>('form.name-prompt')!;
  form.querySelector('input')!.value = text;
  form.dispatchEvent(new Event('submit', { cancelable: true }));
  await Promise.resolve();
  editor.drawCables();
}
const marks = (): string[] => [...document.querySelectorAll('.cable-mark')].map((t) => t.textContent ?? '');

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('a cable’s gain and offset on the canvas (#1475)', () => {
  it('right-click: Gain… sets the patch cable’s gain as one structural, undoable edit, shown by the jack and in the tooltip', async () => {
    const { p, vca } = rig();
    let loads = 0;
    const e = editorOn(p, { onStructure: () => loads++ });
    const into = (): SVGPathElement => cableInto(/VCA/);
    expect(into().querySelector('title')!.textContent).toMatch(/Right-click to set its gain and offset/);
    expect(rightClick(into()).defaultPrevented).toBe(true);
    expect(menuItems().map((b) => b.textContent)).toEqual(['Gain ×1…', 'Offset +0…', 'Disconnect']);
    pick(/^Gain/);
    expect(document.querySelector<HTMLInputElement>('form.name-prompt input')!.value).toBe('1');
    await enter('−0.5');
    const c = (): Patch['cables'][number] => e.patch.cables.find((x) => x.to.module === vca)!;
    expect(c().gain).toBe(-0.5);
    expect(loads).toBe(1);
    expect(marks()).toEqual(['×−0.5']);
    expect(into().querySelector('title')!.textContent).toMatch(/Gain ×−0.5, offset \+0/);

    rightClick(into());
    pick(/^Offset/);
    await enter('2');
    expect(c()).toMatchObject({ gain: -0.5, offset: 2 });
    expect(marks()).toEqual(['×−0.5 +2']);

    e.undo();
    expect(c().offset).toBeUndefined();
    expect(c().gain).toBe(-0.5);
    e.redo();
    e.drawCables();
    rightClick(into());
    pick(/^Reset/);
    e.drawCables();
    expect(c().gain).toBeUndefined();
    expect(c().offset).toBeUndefined();
    expect(marks()).toEqual([]);
  });

  it('a value back at ×1 is dropped, one out of range is held to ±64, a non-number changes nothing', async () => {
    const { p, vca } = rig();
    const log: string[] = [];
    const e = editorOn(p, { onError: (m) => log.push(m) });
    const c = (): Patch['cables'][number] => e.patch.cables.find((x) => x.to.module === vca)!;
    rightClick(cableInto(/VCA/));
    pick(/^Gain/);
    await enter('100');
    expect(c().gain).toBe(64);
    rightClick(cableInto(/VCA/));
    pick(/^Gain/);
    await enter('1');
    expect('gain' in c()).toBe(false);
    rightClick(cableInto(/VCA/));
    pick(/^Offset/);
    await enter('lots');
    expect('offset' in c()).toBe(false);
    expect(log.at(-1)).toMatch(/not a number/);
  });

  it('a keys cable has no gain or offset menu (its right-click is the canvas’s)', () => {
    const { p } = rig();
    editorOn(p);
    const keys = cableInto(/Arp/i);
    expect(keys.querySelector('title')!.textContent).not.toMatch(/Right-click/);
    rightClick(keys);
    expect(menuItems().map((b) => b.textContent)).toEqual(['Add comment']);
  });
});
