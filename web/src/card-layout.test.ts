// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
// Where a card puts its jacks (D-556), for any number of them: the side edges fill first, one jack per row, and only the
// rest go to the strip along the bottom, which wraps inside the card; a card is at least as wide as its header (D-1500); at
// the sliders level an unwired jack is hidden before the strip wraps, the cards reflow once at the switch and the cables
// follow the jacks that moved (D-1448). (jsdom lays nothing out: the browser sweep in the pull request checks the drawn
// result; here the structure, the style rules' selectors and the editor's reflow are checked.)
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exposePort, makeAssembly, promote } from './assembly';
import { Editor, type EditorEvents } from './editor';
import { DEFS } from './modules';
import { addModule, connect, newPatch, type Patch } from './patch';

vi.hoisted(() => {
  const g = globalThis as unknown as Record<string, unknown>;
  g.ResizeObserver ??= class { observe(): void {} unobserve(): void {} disconnect(): void {} };
  if (!(document as unknown as { fonts?: unknown }).fonts) Object.defineProperty(document, 'fonts', { value: { addEventListener() {}, ready: Promise.resolve() } });
  const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.checkVisibility ??= () => true;
  proto.scrollTo ??= () => {};
});

let frames: FrameRequestCallback[] = [];
beforeEach(() => {
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f));
});
const flush = (): void => { for (const f of frames.splice(0)) f(0); };

/** a patch with a collapsed assembly of `jacks` Scales, each one's input exposed (an input jack each), `rows` of their gains
 *  on its card, and the first `wired` inputs fed from an LFO outside it */
function asmPatch(jacks: number, rows: number, wired = 0): Patch {
  const p = newPatch(DEFS);
  const scales = Array.from({ length: Math.max(1, jacks) }, (_, i) => addModule(p, DEFS.scale, 400, 40 + i * 10));
  const lfo = addModule(p, DEFS.lfo, 40, 40);
  const a = makeAssembly(p, scales.map((m) => m.id), 'asm');
  a.inputs = [];
  a.outputs = [];
  for (const m of scales.slice(0, jacks)) exposePort(a, 'in', m.id, 'in', undefined, p);
  for (const m of scales.slice(0, rows)) promote(a, m.id, 'gain', p);
  for (const m of scales.slice(0, wired)) connect(p, DEFS, { module: lfo.id, port: DEFS.lfo.outputs[0].name }, { module: m.id, port: 'in' });
  return p;
}

const EVENTS: EditorEvents = { onStructure() {}, onParam() {}, onAtt() {}, onBypass() {}, onRange() {}, onTrack() {}, onTransport() {}, onLayout() {}, onError() {}, onSaveAssembly() {} };
function open(p: Patch): Editor {
  document.body.innerHTML = '<div id="canvas"><div id="canvas-space"><div id="patch-world"><svg id="cables"></svg><div id="modules"></div><svg id="cable-glow"></svg><svg id="patch-preview"></svg></div></div></div>';
  const editor = new Editor(document.getElementById('canvas')!, p, EVENTS);
  editor.rebuild();
  flush();
  return editor;
}
const asmCard = (): HTMLElement => document.querySelector<HTMLElement>('#modules > .module.assembly')!;
const sideJacks = (card: HTMLElement): number => card.querySelectorAll(':scope > .mbody .el > .port').length;
const footJacks = (card: HTMLElement): number => card.querySelectorAll(':scope > .mbody > .mfoot .port.bottom').length;

describe('the side edges fill first, one jack per row; the rest go to the bottom strip (D-556)', () => {
  it.each([
    // [jacks, rows on the card, on the left edge, in the strip]
    [0, 0, 0, 0],
    [4, 0, 4, 0],     // (rows for jacks only, up to four)
    [9, 0, 4, 5],
    [9, 6, 6, 3],     // (a row each before any goes to the strip)
    [9, 9, 9, 0],
    [40, 6, 6, 34],
    [40, 12, 12, 28],
  ])('%i jacks, %i rows: %i on the side, %i in the strip', (jacks, rows, side, foot) => {
    open(asmPatch(jacks, rows));
    const card = asmCard();
    expect(sideJacks(card)).toBe(side);
    expect(footJacks(card)).toBe(foot);
    expect(!!card.querySelector('.mfoot')).toBe(foot > 0);
    // every jack is shown, and those in the strip take their cables downwards
    for (const d of card.querySelectorAll<HTMLElement>('.mfoot .dot')) expect(d.dataset.edge).toBe('bottom');
  });

  it('a Selector card keeps its eight inputs and outputs on its sides: it has the rows for them', () => {
    const p = newPatch(DEFS);
    addModule(p, DEFS.select, 300, 20);
    open(p);
    const card = [...document.querySelectorAll<HTMLElement>('#modules > .module')].find((c) => c.querySelector('[data-param="v8"]'))!;
    expect(card.querySelectorAll('.el > .port').length).toBe(9);   // (pos with in1..in8)
    expect(card.querySelectorAll('.er > .port').length).toBe(9);   // (out with g1..g8)
    expect(card.querySelector('.mfoot')).toBeNull();
  });
});

/** the rules of style.css whose selector contains `part` */
// (jsdom's URL is not the one node:fs takes: the file's path from its own URL string)
const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'style.css'), 'utf8');
const rules = (part: string): { selector: string; body: string }[] =>
  [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] })).filter((r) => r.selector.includes(part));

describe('the bottom strip wraps and a card fits its header (style.css)', () => {
  it('the strip wraps onto more lines inside the card, each jack under its label in the flow', () => {
    const foot = rules('.mfoot').filter((r) => /^\.mfoot( > div)?$/.test(r.selector));
    expect(foot.every((r) => /flex-wrap:\s*wrap/.test(r.body))).toBe(true);
    expect(foot.length).toBe(2);
    expect(rules('.mfoot').some((r) => /height:\s*\d/.test(r.body) || /position:\s*absolute/.test(r.body))).toBe(false);
  });

  it('a card is at least as wide as its header needs, 236 px at the least, and at most 300 px otherwise', () => {
    const card = rules('.module').find((r) => r.selector === '.module' && /max-content/.test(r.body))!.body;
    expect(card).toMatch(/min-width:\s*min-content/);
    expect(card).toMatch(/max-width:\s*300px/);
    expect(rules('.module::after').find((r) => r.selector === '.module::after')!.body).toMatch(/width:\s*var\(--card-min,\s*234px\)/);
  });
});

describe('the sliders level hides unwired jacks before the strip wraps (D-1448)', () => {
  /** the elements the sliders level's hiding rules pick, as the canvas has the class */
  const hidden = (): Element[] => {
    document.getElementById('canvas')!.classList.add('lod-sliders');
    const sel = rules('#canvas.lod-sliders').filter((r) => /display:\s*none/.test(r.body) && /\.(port|erow|mfoot)/.test(r.selector)).map((r) => r.selector);
    expect(sel.length).toBe(3);
    return sel.flatMap((s) => [...document.querySelectorAll(s)]);
  };

  it('hides each unwired jack, the rows that only held jacks and a strip with none wired; keeps every wired jack', () => {
    open(asmPatch(40, 6, 8));
    const card = asmCard();
    const gone = new Set(hidden());
    const ports = [...card.querySelectorAll<HTMLElement>('.port')];
    const wired = ports.filter((x) => x.querySelector('.dot.connected'));
    expect(wired.length).toBe(8);
    // (a hidden row or strip hides what is in it)
    const shown = (el: Element): boolean => ![...gone].some((g) => g === el || g.contains(el));
    expect(ports.filter(shown)).toEqual(wired);
    // the rows with a parameter stay
    expect(card.querySelectorAll('.param.bar').length).toBe(6);
    for (const r of card.querySelectorAll('.param.bar')) expect(shown(r)).toBe(true);
  });

  it('at full detail every jack shows', () => {
    open(asmPatch(40, 6, 8));
    expect(rules('.port').filter((r) => /display:\s*none/.test(r.body) && !r.selector.includes('lod-sliders')).flatMap((r) => [...document.querySelectorAll(r.selector)])
      .filter((el) => el.closest('.module.assembly'))).toEqual([]);
  });

  it('the cards reflow once at the switch: the cables follow the jacks that moved', () => {
    const editor = open(asmPatch(40, 6, 8));
    editor.setZoom(0.8);
    const dot = asmCard().querySelector<HTMLElement>('.mfoot .dot.connected')!;
    let x = 100;
    vi.spyOn(dot, 'getBoundingClientRect').mockImplementation(() => ({ left: x, top: 300, width: 14, height: 14, right: x + 14, bottom: 314, x, y: 300, toJSON() {} }) as DOMRect);
    const path = (): string => [...document.querySelectorAll('#cables path.cable')].map((p) => p.getAttribute('d')).join(' ');
    editor.setZoom(0.7);
    const before = path();
    // the jack moves (the strip lost its unwired jacks); a zoom within the level leaves the cables in place
    x = 40;
    editor.setZoom(0.6);
    expect(path()).toBe(before);
    // the zoom across 40 % (8 % past it) moves them to the jack
    editor.setZoom(0.36);
    expect(path()).not.toBe(before);
  });
});
