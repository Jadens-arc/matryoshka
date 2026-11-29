// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
// Voices outside assemblies in the editor (D-1270): a cable dragged from a Voicing onto a plain module makes the chain per
// voice in the same undo step, with a notice and Undo; a later cable extends the group; past the FM-1's poly groups the
// notice says why and nothing is grouped; Quick patch does the same; the open-time offer changes nothing until accepted.
import { describe, expect, it, vi } from 'vitest';
import { assemblyOf, makeAssembly } from './assembly';
import { Editor, type EditorEvents } from './editor';
import { DEFS } from './modules';
import { addModule, connect, newPatch, type ModuleInst, type Patch } from './patch';
import { MAX_POLY, polyGroups, setPoly } from './poly';
import { addableModules } from './catalog';
import { moduleKeywords } from './labels';
import { QuickPatch } from './quick-patch-view';

vi.hoisted(() => {
  const g = globalThis as unknown as Record<string, unknown>;
  g.ResizeObserver ??= class { observe(): void {} unobserve(): void {} disconnect(): void {} };
  if (!(document as unknown as { fonts?: unknown }).fonts) Object.defineProperty(document, 'fonts', { value: { addEventListener() {}, ready: Promise.resolve() } });
  const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.checkVisibility ??= () => true;
  proto.scrollTo ??= () => {};
  proto.scrollIntoView ??= () => {};
});

function setup(p: Patch): { editor: Editor; errors: string[] } {
  document.body.innerHTML = '<div id="canvas"><div id="canvas-space"><div id="patch-world"><svg id="cables"></svg><div id="modules"></div><svg id="cable-glow"></svg><svg id="patch-preview"></svg></div></div></div>';
  const errors: string[] = [];
  const ev: EditorEvents = {
    onStructure() {}, onParam() {}, onAtt() {}, onBypass() {}, onRange() {}, onTrack() {}, onTransport() {},
    onLayout() {}, onError(m) { errors.push(m); }, onSaveAssembly() {},
  };
  return { editor: new Editor(document.getElementById('canvas')!, p, ev), errors };
}

/** the mono patch of the browser check (auto-voices.test.ts mono): VCO > VCF > VCA > Reverb > Output, ADSR, a free LFO */
function mono() {
  const p = newPatch(DEFS);
  const main = p.modules.find((m) => m.type === 'fm1')!;
  const out = p.modules.find((m) => m.type === 'output')!;
  const add = (t: string, x: number, y: number): ModuleInst => addModule(p, DEFS[t], x, y);
  const vco = add('osc', 300, 200), vcf = add('filter', 600, 200), vca = add('vca', 900, 200), env = add('adsr', 600, 500);
  const verb = add('reverb', 1200, 200), lfo = add('lfo', 300, 500), voicing = add('alloc', 0, 400);
  const w = (a: ModuleInst, ap: string, b: ModuleInst, bp: string): boolean => connect(p, DEFS, { module: a.id, port: ap }, { module: b.id, port: bp });
  w(main, 'pitch', vco, 'pitch'); w(main, 'gate', env, 'gate'); w(vco, 'out', vcf, 'in'); w(vcf, 'lp24', vca, 'in');
  w(env, 'env', vca, 'cv'); w(vca, 'out', verb, 'in'); w(verb, 'out', out, 'l'); w(lfo, 'out', vcf, 'cv');
  return { p, vco, vcf, vca, env, verb, lfo, voicing };
}

const jack = (m: ModuleInst, port: string, dir: 'in' | 'out'): HTMLElement =>
  document.querySelector<HTMLElement>(`.dot[data-mod="${m.id}"][data-port="${port}"][data-dir="${dir}"]`)!;

/** drag a cable from an output jack and let go over an input jack (Editor.beginDrag) */
function drag(from: ModuleInst, port: string, to: ModuleInst, toPort: string): void {
  const start = jack(from, port, 'out'), end = jack(to, toPort, 'in');
  expect(start && end).toBeTruthy();
  start.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 1, clientY: 1 }));
  document.elementFromPoint = () => end;
  window.dispatchEvent(new MouseEvent('pointerup', { clientX: 2, clientY: 2 }));
}
const history = (e: Editor): number => (e as unknown as { history: unknown[] }).history.length;
const toast = (): string => document.querySelector('.toast span')?.textContent ?? '';
const undoButton = (): HTMLButtonElement | undefined => [...document.querySelectorAll<HTMLButtonElement>('.toast button')].find((b) => b.textContent === 'Undo');
const members = (p: Patch): number[] => polyGroups(p).flatMap((g) => [...g.modules]).sort((a, b) => a - b);
const ids = (...ms: ModuleInst[]): number[] => ms.map((m) => m.id).sort((a, b) => a - b);

describe('a cable from a Voicing onto plain modules', () => {
  it('makes the chain per voice in one undo step; Undo in the notice takes cable and frame back', () => {
    const { p, vco, vcf, vca, verb, lfo, voicing } = mono();
    const { editor } = setup(p);
    const steps = history(editor);
    drag(voicing, 'pitch', vco, 'pitch');
    const q = editor.patch;
    expect(history(editor)).toBe(steps + 1);
    expect(q.cables.some((c) => c.from.module === voicing.id && c.to.module === vco.id)).toBe(true);
    expect(members(q)).toEqual(ids(vco, vcf, vca));
    expect([verb, lfo].map((m) => assemblyOf(q, m.id))).toEqual([undefined, undefined]);
    expect(toast()).toMatch(/^Oscillator, Multimode filter, VCA play 4 voices now: the "voices" frame around them is a poly assembly/);
    expect(document.querySelector('.module.assembly.poly, .frame')).toBeTruthy();
    undoButton()!.click();
    expect(history(editor)).toBe(steps);
    expect(editor.patch.assemblies ?? []).toEqual([]);
    expect(editor.patch.cables.some((c) => c.from.module === voicing.id)).toBe(false);
  });

  it('a later cable from the same Voicing extends the group, again one step', () => {
    const { p, vco, vcf, vca, env, voicing } = mono();
    const { editor } = setup(p);
    drag(voicing, 'pitch', vco, 'pitch');
    const steps = history(editor);
    drag(voicing, 'gate', env, 'gate');
    expect(history(editor)).toBe(steps + 1);
    expect(polyGroups(editor.patch)).toHaveLength(1);
    expect(members(editor.patch)).toEqual(ids(vco, vcf, vca, env));
    expect(toast()).toBe('ADSR joined "voices": per voice too.');
  });

  it('past the FM-1\'s poly groups: the cable is made, nothing is grouped, the notice says why', () => {
    const { p, vco, voicing } = mono();
    for (let i = 0; i < MAX_POLY; i++) setPoly(p, DEFS, makeAssembly(p, [addModule(p, DEFS.osc, 2000, 300 * i).id], `v${i}`), true);
    const { editor } = setup(p);
    drag(voicing, 'pitch', vco, 'pitch');
    expect(editor.patch.cables.some((c) => c.from.module === voicing.id && c.to.module === vco.id)).toBe(true);
    expect(assemblyOf(editor.patch, vco.id)).toBeUndefined();
    expect(toast()).toBe(`Oscillator, Multimode filter, VCA stay one voice: the FM-1 plays at most ${MAX_POLY} poly groups, and this patch has ${MAX_POLY}.`);
    expect(undoButton()).toBeUndefined();
  });

  it('a cable from anything else changes nothing more', () => {
    const { p, vco, lfo } = mono();
    const { editor } = setup(p);
    drag(lfo, 'out', vco, 'pm');
    expect(editor.patch.assemblies ?? []).toEqual([]);
  });

  it('Quick patch\'s cable does the same, inside its chain\'s one step', () => {
    const { p, vco, vcf, vca, voicing } = mono();
    const { editor } = setup(p);
    const steps = history(editor);
    const quick = new QuickPatch({ editor, say: () => {}, catalog: () => ({ modules: addableModules(DEFS).map((m) => ({ type: m.type, name: m.name, keywords: moduleKeywords(m.type, m.def.label) })), assemblies: [], blueprints: [] }) });
    quick.show();
    const field = document.querySelector<HTMLInputElement>('.qp-field')!;
    field.value = 'voicing.pitch > oscillator.pitch';
    field.dispatchEvent(new Event('input'));
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(editor.patch.cables.some((c) => c.from.module === voicing.id && c.to.module === vco.id)).toBe(true);
    expect(members(editor.patch)).toEqual(ids(vco, vcf, vca));
    expect(history(editor)).toBe(steps + 1);
  });
});

describe('the offer when a patch opens', () => {
  it('only offers; accepting is one undo step', () => {
    const { p, vco, vcf, vca, env, voicing } = mono();
    connect(p, DEFS, { module: voicing.id, port: 'pitch' }, { module: vco.id, port: 'pitch' });
    connect(p, DEFS, { module: voicing.id, port: 'gate' }, { module: env.id, port: 'gate' });
    const { editor } = setup(p);
    const before = JSON.stringify(editor.patch);
    const offer = editor.voicesOffer()!;
    expect(offer.text).toMatch(/^Make these 4 modules polyphonic\?/);
    expect(JSON.stringify(editor.patch)).toBe(before);
    const steps = history(editor);
    offer.run();
    expect(history(editor)).toBe(steps + 1);
    expect(members(editor.patch)).toEqual(ids(vco, vcf, vca, env));
    expect(editor.voicesOffer()).toBeNull();
  });
});
