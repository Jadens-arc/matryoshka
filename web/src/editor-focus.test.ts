// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
// #496: a patch opened in the editor starts on its home device (D-217), whatever device the last patch had in focus. The
// editor sends its focus to the FM-1 after each upload, so a focus carried over (Main is m1 in every patch) moved the FM-1
// off the home page it opened the patch on.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Editor, type EditorEvents } from './editor';
import { currentValues, importPresets, PRESETS_FORMAT, presetsOf, setFactoryPresets, type Preset } from './device-presets';
import { allFactoryPresets } from './factory-presets';
import { DEFS } from './modules';
import { devicesOf, homeDevice } from './pages';
import { factoryWithPatterns, PRESETS } from './presets';
import { relocatedPatches } from './community-factory';
import { presetPattern } from './preset-patterns';

vi.hoisted(() => {
  const g = globalThis as unknown as Record<string, unknown>;
  g.ResizeObserver ??= class { observe(): void {} unobserve(): void {} disconnect(): void {} };
  if (!(document as unknown as { fonts?: unknown }).fonts) Object.defineProperty(document, 'fonts', { value: { addEventListener() {}, ready: Promise.resolve() } });
  const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.checkVisibility ??= () => true;
  proto.scrollTo ??= () => {};
});

function editorOn(name: string, make = PRESETS[name]): { editor: Editor; focused: string[] } {
  document.body.innerHTML = '<div id="canvas"><div id="canvas-space"><div id="patch-world"><svg id="cables"></svg><div id="modules"></div><svg id="cable-glow"></svg><svg id="patch-preview"></svg></div></div></div>';
  const focused: string[] = [];
  const ev: EditorEvents = {
    onStructure() {}, onParam() {}, onAtt() {}, onBypass() {}, onRange() {}, onTrack() {}, onTransport() {}, onLayout() {}, onError() {}, onSaveAssembly() {},
    onFocus(key, page) { focused.push(`${key}:${page}`); },
  };
  return { editor: new Editor(document.getElementById('canvas')!, make(), ev), focused };
}

const home = (name: string): string => { const d = devicesOf(PRESETS[name](), DEFS); return d[homeDevice(d)].key; };

describe('the focus when another patch opens (#496)', () => {
  it('a device of the last patch whose key the new one has too (Main): the new patch opens on its home device', () => {
    const { editor } = editorOn('Vernon 100', relocatedPatches['Vernon 100']);
    const main = editor.devices.find((d) => d.name === 'Main')!;
    editor.focusFrom({ device: main.key, page: 0 });   // (the FM-1 moved to Main: FOCUS_NOW)
    expect(editor.focus).toEqual({ device: main.key, page: 0 });
    editor.setPatch(PRESETS['Silver Box']());
    expect(editor.devices.some((d) => d.key === main.key)).toBe(true);   // (the key the old focus named is in this patch too)
    expect(editor.focus).toEqual({ device: home('Silver Box'), page: 0 });
    expect(editor.focus?.device).not.toBe(main.key);
  });

  it('any device of the last patch: the next opens on its home device, the same each time', () => {
    const { editor } = editorOn('Silver Box');
    for (const d of editor.devices) {
      editor.focusFrom({ device: d.key, page: 0 });
      editor.setPatch(PRESETS['Silver Box']());
      expect(editor.focus, `after ${d.name}`).toEqual({ device: home('Silver Box'), page: 0 });
    }
  });
});

describe('USER presets with a factory sound’s name', () => {
  let storage: [string, string][];
  let body: ChildNode[];
  let factory: Preset[];

  beforeEach(() => {
    storage = Object.entries(localStorage);
    body = [...document.body.childNodes];
    factory = allFactoryPresets();
    localStorage.clear();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    localStorage.clear();
    for (const [key, value] of storage) localStorage.setItem(key, value);
    setFactoryPresets(factory);
    document.body.replaceChildren(...body);
  });

  it.each(['menu', 'previous', 'next'] as const)('%s loads the USER values and preserves notes without factory origin', (action) => {
    // (the 808 Kit with the patterns it shipped with up to 1.24.1: pattern 1 the Init demo notes with their origin)
    const patch = factoryWithPatterns('808 Kit');
    const assembly = patch.assemblies!.find((a) => a.name === '808 kit')!;
    const sounds = presetsOf(patch, assembly);
    const init = sounds.find((p) => p.factory && p.name === 'Init')!;
    const electro = sounds.find((p) => p.factory && p.name === 'Electro Snap')!;
    // Init and factory Electro Snap; the USER Electro Snap shadows the factory one (owner 2026-11-30 Q9), so both
    // stepping directions from Init land on it.
    setFactoryPresets([init, electro]);
    const values = [...init.values];
    expect(values).not.toEqual(electro.values);
    expect(importPresets({ format: PRESETS_FORMAT, presets: [{ structure: electro.structure, name: electro.name, values }] })).toBe(1);
    const { editor } = editorOn('808 Kit', () => factoryWithPatterns('808 Kit'));
    const card = editor.patch.assemblies!.find((a) => a.name === '808 kit')!;
    const track = editor.patch.modules.find((m) => m.type === 'steps')!;
    const chipSelector = `[data-asm="${card.id}"] .preset-chip`;
    const choose = (name: string): void => {
      document.querySelector<HTMLButtonElement>(`${chipSelector} .preset-name`)!.click();
      const items = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
      // (the 808 Kit has an FX drawer: each row also says what loading does to it, " · no FX · instrument only, your
      // drawer stays" for these instrument-only presets; FX drawer spec §5, the menu row says what loading adds/removes)
      const label = (b: HTMLButtonElement): string | undefined => b.textContent?.replace(/^● /, '').replace(/ · .*$/, '');
      const labels = items.map(label);
      expect(labels).not.toContain('Electro Snap (factory)');
      expect(labels).toContain('Electro Snap');
      const item = items.find((b) => label(b) === name);
      expect(item, `preset menu entry ${name}`).toBeDefined();
      item!.click();
    };

    expect(track.factoryPatterns?.ids[0]).toBe(presetPattern(electro.structure, 'Init')!.id);
    const notes = structuredClone(track.notes);
    if (action === 'menu') {
      choose('Electro Snap');
    } else {
      document.querySelector<HTMLButtonElement>(`${chipSelector} [title="${action === 'previous' ? 'Previous' : 'Next'} preset"]`)!.click();
    }

    expect(card.preset).toBe('Electro Snap');
    expect(currentValues(editor.patch, card)).toEqual(values);
    expect(track.notes).toEqual(notes);
    expect(track.factoryPatterns).toBeUndefined();
  });

  it('the card\'s preset menu has Restore factory for the USER one in its place, which loads the factory values (D-1229)', () => {
    const patch = factoryWithPatterns('808 Kit');
    const assembly = patch.assemblies!.find((a) => a.name === '808 kit')!;
    const sounds = presetsOf(patch, assembly);
    const init = sounds.find((p) => p.factory && p.name === 'Init')!;
    const electro = sounds.find((p) => p.factory && p.name === 'Electro Snap')!;
    setFactoryPresets([init, electro]);
    importPresets({ format: PRESETS_FORMAT, presets: [{ structure: electro.structure, name: electro.name, values: [...init.values] }] });
    const { editor } = editorOn('808 Kit', () => factoryWithPatterns('808 Kit'));
    const card = editor.patch.assemblies!.find((a) => a.name === '808 kit')!;
    const menu = (): HTMLButtonElement[] => {
      document.querySelector<HTMLButtonElement>(`[data-asm="${card.id}"] .preset-chip .preset-name`)!.click();
      return [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    };
    menu().find((b) => b.textContent?.replace(/^● /, '').startsWith('Electro Snap'))!.click();
    const items = menu();
    expect(items.some((b) => b.textContent?.startsWith('Delete preset'))).toBe(false);
    items.find((b) => b.textContent === 'Restore factory "Electro Snap"')!.click();
    expect(currentValues(editor.patch, card)).toEqual(electro.values);
    expect(presetsOf(editor.patch, card).filter((p) => p.name === 'Electro Snap').map((p) => !!p.factory)).toEqual([true]);
    expect(JSON.parse(localStorage.getItem('matryoshka.presets.replaced')!)[0].preset.name).toBe('Electro Snap');
  });
});

describe('the preset menu of an archived Community instrument (owner 2026-12-02)', () => {
  const labels = (editor: Editor, name: string): string[] => {
    const card = editor.patch.assemblies!.find((a) => a.name === name)!;
    document.querySelector<HTMLButtonElement>(`[data-asm="${card.id}"] .preset-chip .preset-name`)!.click();
    const out = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].map((b) => b.textContent!.replace(/^● /, '').replace(/ · .*$/, ''));
    document.body.replaceChildren();
    return out;
  };

  it('lists an earlier engine’s presets, which share today’s names, without "(factory)"; today’s factory Oracle V keeps it', () => {
    const old = labels(editorOn('Oracle V v1.13', relocatedPatches['Oracle V']).editor, 'Oracle V');
    expect(old).toContain('Bright');
    expect(old.filter((l) => l.endsWith('(factory)'))).toEqual([]);
    expect(labels(editorOn('Oracle V').editor, 'Oracle V')).toContain('Init (factory)');
  });

  it('keeps "(factory)" where the archived instrument’s engine is today’s factory one (Monolith D: the factory set itself)', () => {
    expect(labels(editorOn('Monolith D v1.13', relocatedPatches['Monolith D']).editor, 'Monolith D')).toContain('Fat Bass (factory)');
  });
});
