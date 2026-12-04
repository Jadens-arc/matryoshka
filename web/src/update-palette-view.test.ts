// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-3.0-only
// Update palette on the FM-1 (Q15): the one confirmation that lists every entry's change (update-palette-view.ts); its
// folds are Consolidate's steps (D-1441), Fold anyway and Widen rows unticked as before.
import { afterEach, describe, expect, it } from 'vitest';
import { askUpdatePalette, type ConsolidateStep, stepLine, stepRow } from './update-palette-view';
import { closeFloat } from './popover';

/** the fold steps asked as rows; the ticked steps back */
const askConsolidate = async (steps: ConsolidateStep[]): Promise<ConsolidateStep[] | null> => {
  const got = await askUpdatePalette(steps.map(stepRow));
  return got && got.map((i) => steps[i]);
};

const hera: ConsolidateStep = { pos: 1, from: { slot: 23, name: 'HERA 6 PLUCKPAD' }, to: { slot: 22, name: 'HERA 6' }, presets: ['Hera 6 pluckpad'], free: true };
const kept: ConsolidateStep = {
  pos: 4, from: { slot: 30, name: 'MONOLITH DARK' }, to: { slot: 29, name: 'MONOLITH' }, presets: ['Dark', 'Dark drums'], free: false,
  keep: 'palette 6 also uses it', plays: 'tempo',
};
/** a Fold anyway step (owner 2026-11-28: "fold anyway (b)"): the entry takes the base slot's settings no preset holds */
const padding: ConsolidateStep = {
  pos: 4, from: { slot: 21, name: 'PADDING' }, to: { slot: 3, name: 'HERA 6' }, presets: ['PADDING'], free: true,
  adopts: ['Output level 1.00 → 0.39', 'FX button unassigned → gate'],
};

const form = (): HTMLFormElement => document.querySelector<HTMLFormElement>('form.consolidate')!;
const boxes = (): HTMLInputElement[] => [...form().querySelectorAll<HTMLInputElement>('input[type=checkbox]')];
const ok = (): HTMLButtonElement => form().querySelector<HTMLButtonElement>('button.primary')!;
const key = (t: EventTarget, k: string): void => { t.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); };
const tick = (b: HTMLInputElement, on: boolean): void => {
  b.checked = on;
  b.dispatchEvent(new Event('change', { bubbles: true }));
};

describe('stepLine', () => {
  it('position and slots 1-based, the preset named, the freed slot said', () => {
    expect(stepLine(hera)).toBe('2 · HERA 6 PLUCKPAD → slot 23 · HERA 6 with preset Hera 6 pluckpad; slot 24 freed');
  });
  it('several presets listed; a kept slot is left to its note', () => {
    expect(stepLine(kept)).toBe('5 · MONOLITH DARK → slot 30 · MONOLITH with presets Dark and Dark drums');
    expect(stepLine({ ...kept, presets: ['A', 'B', 'C'] })).toBe('5 · MONOLITH DARK → slot 30 · MONOLITH with presets A, B and C');
    expect(stepLine({ ...hera, presets: [] })).toBe('2 · HERA 6 PLUCKPAD → slot 23 · HERA 6; slot 24 freed');
  });
});

describe('askUpdatePalette', () => {
  afterEach(() => {
    closeFloat();
    document.body.innerHTML = '';
  });

  it('one row per step, all ticked, with the kept and plays notes; Update takes them all', async () => {
    const got = askConsolidate([hera, kept]);
    expect(form().getAttribute('popover')).toBe('manual');   // (a popover like every other, D-1423)
    expect(boxes().map((b) => b.checked)).toEqual([true, true]);
    const rows = [...form().querySelectorAll('.consolidate-step')];
    expect(rows[0].querySelector('.consolidate-line')!.textContent).toBe(stepLine(hera));
    expect(rows[0].querySelectorAll('.consolidate-note')).toHaveLength(0);
    expect([...rows[1].querySelectorAll('.consolidate-note')].map((n) => n.textContent)).toEqual(['slot 31 kept: palette 6 also uses it', "plays slot 30's tempo"]);
    ok().click();
    expect(await got).toEqual([hera, kept]);
    expect(document.querySelector('form.consolidate')).toBeNull();
  });

  it('an unticked step is left out; with none ticked Update is disabled', async () => {
    const got = askConsolidate([hera, kept]);
    tick(boxes()[0], false);
    expect(ok().disabled).toBe(false);
    tick(boxes()[1], false);
    expect(ok().disabled).toBe(true);
    key(boxes()[1], 'Enter');
    expect(form(), 'Enter does nothing with none ticked').not.toBeNull();
    tick(boxes()[1], true);
    key(boxes()[1], 'Enter');
    expect(await got).toEqual([kept]);
  });

  it('a Fold anyway row starts unticked and lists every setting it takes from the slot; ticked, it is taken', async () => {
    const got = askConsolidate([hera, padding]);
    expect(boxes().map((b) => b.checked)).toEqual([true, false]);
    expect(form().querySelector('.consolidate-text')!.textContent).toContain('A Fold anyway entry differs from that slot in settings no preset holds');
    const row = form().querySelectorAll('.consolidate-step')[1];
    expect(row.querySelector('.consolidate-line')!.textContent).toBe('5 · PADDING → slot 4 · HERA 6 with preset PADDING; slot 22 freed');
    expect([...row.querySelectorAll('.consolidate-note')].map((n) => n.textContent)).toEqual(["Fold anyway drops what no preset holds, each taking slot 4's: Output level 1.00 → 0.39; FX button unassigned → gate"]);
    tick(boxes()[1], true);
    ok().click();
    expect(await got).toEqual([hera, padding]);
  });

  it('with only Fold anyway rows nothing is ticked and Update is disabled until one is', async () => {
    const got = askConsolidate([padding]);
    expect(ok().disabled).toBe(true);
    tick(boxes()[0], true);
    expect(ok().disabled).toBe(false);
    ok().click();
    expect(await got).toEqual([padding]);
  });

  it('a step whose base has effects the sound lacks stays ticked and says they are switched off', async () => {
    const gauze: ConsolidateStep = { ...hera, from: { slot: 22, name: 'GAUZE' }, presets: ['GAUZE'], off: ['Drive'] };
    const got = askConsolidate([gauze, { ...gauze, pos: 2, off: ['Drive', 'Chorus'] }]);
    expect(boxes().map((b) => b.checked)).toEqual([true, true]);
    expect([...form().querySelectorAll('.consolidate-note')].map((n) => n.textContent)).toEqual(['Drive switched off (not in this sound)', 'Drive and Chorus switched off (not in this sound)']);
    ok().click();
    expect(await got).toHaveLength(2);
  });

  it('a Widen row starts unticked and says what rewriting the slot does; ticked, it is taken (owner 2026-11-28, #1406)', async () => {
    const workhorse: ConsolidateStep = {
      pos: 6, from: { slot: 23, name: 'WORKHORSE' }, to: { slot: 19, name: 'VERONA DRUM 1' }, presets: ['WORKHORSE'], free: true,
      widen: 'it adds a Drive, switched off, to slot 20 · VERONA DRUM 1; every sound on the slot plays the same; the slot no longer gets factory updates',
    };
    const got = askConsolidate([hera, workhorse]);
    expect(boxes().map((b) => b.checked)).toEqual([true, false]);
    expect(form().querySelector('.consolidate-text')!.textContent).toContain('A Widen entry has effects that slot lacks: ticked, the slot is rewritten with them switched off, as listed.');
    expect([...form().querySelectorAll('.consolidate-step')[1].querySelectorAll('.consolidate-note')].map((n) => n.textContent)).toEqual(['Widen: it adds a Drive, switched off, to slot 20 · VERONA DRUM 1; every sound on the slot plays the same; the slot no longer gets factory updates']);
    tick(boxes()[1], true);
    ok().click();
    expect(await got).toEqual([hera, workhorse]);
  });

  it('Escape and Cancel answer null', async () => {
    const a = askConsolidate([hera]);
    key(document.body, 'Escape');
    expect(await a).toBeNull();
    const b = askConsolidate([hera]);
    form().querySelector<HTMLButtonElement>('button:not(.primary)')!.click();
    expect(await b).toBeNull();
  });

  it('an update row is ticked and lists what it does; a fold says the instruments it updated first', async () => {
    const got = askUpdatePalette([
      { line: '3 · MY PAD: slot 12 rewritten with today’s Algo Four', notes: ['updated Algo Four v1.13 → v1.33 (not carried: Fold)'] },
      stepRow({ ...hera, updates: ['Hera 4 v1.20 → v1.33'] }),
    ]);
    expect(boxes().map((b) => b.checked)).toEqual([true, true]);
    expect(form().querySelector('h3')!.textContent).toBe('Update the FM-1’s palette?');
    expect([...form().querySelectorAll('.consolidate-note')].map((n) => n.textContent)).toEqual(['updated Algo Four v1.13 → v1.33 (not carried: Fold)', 'updated Hera 4 v1.20 → v1.33']);
    expect(ok().textContent).toBe('Update');
    ok().click();
    expect(await got).toEqual([0, 1]);
  });
});
