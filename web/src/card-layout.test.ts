// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
// Where a card puts its jacks (D-556), for any number of them: every jack overlaps an edge of the card; the inputs all go
// on the left edge (the card grows taller), the outputs on the right edge and then in one row on the bottom edge (the card
// grows wider); labels keep apart and a long one ends in "…" with the whole name as its tooltip. A card is at least as
// wide as its header (D-1500). At the sliders level an unwired jack is hidden, the cards reflow once at the switch and the
// cables follow the jacks that moved (D-1448). (jsdom lays nothing out: build/cardlayout/sweep.mjs checks the drawn result
// in Chrome; here the structure, the style rules and the editor's reflow are checked.)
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

/** a patch with a collapsed assembly of Scales: `ins` of their inputs and `outs` of their outputs exposed, `rows` of their
 *  gains on its card; the first `wired` outputs feed a VCA each outside it */
function asmPatch(ins: number, outs: number, rows: number, wired = 0): Patch {
  const p = newPatch(DEFS);
  const scales = Array.from({ length: Math.max(1, ins, outs, rows) }, (_, i) => addModule(p, DEFS.scale, 400, 40 + i * 10));
  const vcas = Array.from({ length: wired }, (_, i) => addModule(p, DEFS.vca, 900, 40 + i * 10));
  const a = makeAssembly(p, scales.map((m) => m.id), 'asm');
  a.inputs = [];
  a.outputs = [];
  for (const m of scales.slice(0, ins)) exposePort(a, 'in', m.id, 'in', undefined, p);
  for (const m of scales.slice(0, outs)) exposePort(a, 'out', m.id, 'out', undefined, p);
  for (const m of scales.slice(0, rows)) promote(a, m.id, 'gain', p);
  vcas.forEach((v, i) => connect(p, DEFS, { module: scales[i].id, port: 'out' }, { module: v.id, port: 'in' }));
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
const count = (card: HTMLElement, sel: string): number => card.querySelectorAll(`:scope > .mbody ${sel}`).length;

describe('every jack is on an edge: inputs on the left, outputs on the right and then the bottom (D-556)', () => {
  it.each([
    // [inputs, outputs, rows on the card, on the left edge, on the right edge, on the bottom edge]
    [0, 0, 0, 0, 0, 0],
    [4, 4, 0, 4, 4, 0],
    [9, 9, 0, 9, 9, 0],     // (the card grows taller: rows for jacks only until the left edge holds every input)
    [0, 9, 0, 0, 4, 5],     // (the right edge takes one output per row of the card, at least four)
    [0, 9, 6, 0, 6, 3],
    [40, 40, 6, 40, 40, 0],
    [4, 40, 6, 4, 6, 34],   // (the bottom edge takes the rest, in one row: the card grows wider)
    [0, 40, 12, 0, 12, 28],
  ])('%i inputs, %i outputs, %i rows: %i left, %i right, %i bottom', (ins, outs, rows, left, right, bottom) => {
    open(asmPatch(ins, outs, rows));
    const card = asmCard();
    expect(count(card, '.el > .port')).toBe(left);
    expect(count(card, '.er > .port')).toBe(right);
    expect(count(card, '.mfoot > .port.bottom')).toBe(bottom);
    // inputs only on the left, the bottom outputs only, and every jack in one of the three edge places
    expect(card.querySelectorAll('.el .dot[data-dir="out"], .er .dot[data-dir="in"], .mfoot .dot[data-dir="in"]').length).toBe(0);
    const dots = [...card.querySelectorAll<HTMLElement>(':scope > .mbody .port > .dot')];
    expect(dots.length).toBe(ins + outs);
    for (const d of dots) expect(d.closest('.el, .er, .mfoot')).not.toBeNull();
    // the bottom outputs take their cables downwards; every label has the whole name as its tooltip
    for (const d of card.querySelectorAll<HTMLElement>('.mfoot .dot')) expect(d.dataset.edge).toBe('bottom');
    for (const s of card.querySelectorAll<HTMLElement>('.port > span:not(.dot)')) expect(s.title).not.toBe('');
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

describe('jacks overlap the edge, labels keep apart, a card fits its header and its bottom row (style.css)', () => {
  const body = (sel: string): string => rules(sel).filter((r) => r.selector === sel).map((r) => r.body).join(';');
  it('each jack\'s centre is on its edge: 8 px out past the left and right edges, and over the bottom edge', () => {
    expect(body('.erow > .el')).toMatch(/margin-left:\s*-8px/);
    expect(body('.erow > .er')).toMatch(/margin-right:\s*-8px/);
    expect(body('.mfoot .port.bottom > .dot')).toMatch(/position:\s*absolute/);
    expect(body('.mfoot .port.bottom > .dot')).toMatch(/bottom:\s*-8px/);
  });

  it('the bottom row does not wrap and labels keep at least 6 px apart; a long side label ends in "…"', () => {
    expect(body('.mfoot')).not.toMatch(/flex-wrap:\s*wrap/);
    expect(Number(/(?:^|;)\s*gap:\s*(\d+)px/.exec(body('.mfoot'))![1])).toBeGreaterThanOrEqual(6);
    expect(Number(/column-gap:\s*(\d+)px/.exec(body('.erows'))![1])).toBeGreaterThanOrEqual(6);
    expect(body('.erow .port > span:not(.dot)')).toMatch(/text-overflow:\s*ellipsis/);
    // (the row counts in the card's narrowest width, so the card grows wider for it: only the other parts give way; a MIDI
    // badge under the rows keeps its text's width, D-1502)
    expect(rules('.module .mbody > :not(.erows, .mfoot, .midi-badge)').some((r) => /contain:\s*inline-size/.test(r.body))).toBe(true);
  });

  it('a card is at least as wide as its header and bottom row need, 236 px at the least, and at most 300 px otherwise', () => {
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

  it('hides each unwired jack, the rows that only held jacks and a bottom row with none wired; keeps every wired jack', () => {
    open(asmPatch(20, 40, 6, 8));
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
    open(asmPatch(20, 40, 6, 8));
    expect(rules('.port').filter((r) => /display:\s*none/.test(r.body) && !r.selector.includes('lod-sliders')).flatMap((r) => [...document.querySelectorAll(r.selector)])
      .filter((el) => el.closest('.module.assembly'))).toEqual([]);
  });

  it('the cards reflow once at the switch: the cables follow the jacks that moved', () => {
    const editor = open(asmPatch(20, 40, 6, 8));
    editor.setZoom(0.8);
    const dot = asmCard().querySelector<HTMLElement>('.dot.connected')!;
    let x = 100;
    vi.spyOn(dot, 'getBoundingClientRect').mockImplementation(() => ({ left: x, top: 300, width: 14, height: 14, right: x + 14, bottom: 314, x, y: 300, toJSON() {} }) as DOMRect);
    const path = (): string => [...document.querySelectorAll('#cables path.cable')].map((p) => p.getAttribute('d')).join(' ');
    editor.setZoom(0.7);
    const before = path();
    // the jack moves (unwired jacks hide at the sliders level); a zoom within the level leaves the cables in place
    x = 40;
    editor.setZoom(0.6);
    expect(path()).toBe(before);
    // the zoom across 40 % (8 % past it) moves them to the jack
    editor.setZoom(0.36);
    expect(path()).not.toBe(before);
  });
});
