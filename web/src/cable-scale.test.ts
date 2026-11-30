// SPDX-License-Identifier: GPL-3.0-only
// A cable's gain and offset in the editor (#1475): the typed value, the label by the input jack, the tooltip, the menu.
import { describe, expect, it } from 'vitest';
import { cableLabel, cableScaleItems, cableTitle, parseScale, scaleEntryText } from './cable-scale';
import type { Cable } from './patch';

const cable = (scale: Partial<Pick<Cable, 'gain' | 'offset'>> = {}): Cable => ({ from: { module: 1, port: 'out' }, to: { module: 2, port: 'in' }, ...scale });
const noop = (): void => {};

describe('cable gain and offset in the editor (#1475)', () => {
  it('reads a typed value: signs, a minus sign, a leading ×, a decimal comma; nothing else', () => {
    expect(parseScale('0.5')).toBe(0.5);
    expect(parseScale(' -1 ')).toBe(-1);
    expect(parseScale('−0.25')).toBe(-0.25);
    expect(parseScale('×2')).toBe(2);
    expect(parseScale('x 0.5')).toBe(0.5);
    expect(parseScale('+2')).toBe(2);
    expect(parseScale('1,5')).toBe(1.5);
    expect(parseScale('.5')).toBe(0.5);
    expect(parseScale('1e-2')).toBe(0.01);
    for (const bad of ['', 'abc', '1/2', '--1', '0.5.2', 'Infinity']) expect(parseScale(bad)).toBeNull();
  });

  it('starts the entry field at the value held, plainly', () => {
    expect(scaleEntryText(1)).toBe('1');
    expect(scaleEntryText(-0.5)).toBe('-0.5');
    expect(scaleEntryText(1 / 3)).toBe('0.33333');
  });

  it('labels a scaled cable by its input jack, in one label with its L / R / L+R mark', () => {
    expect(cableLabel(null, cable())).toBeNull();
    expect(cableLabel({ text: 'L', jack: false }, cable())).toEqual({ text: 'L', jack: false });
    expect(cableLabel(null, cable({ gain: 0.5, offset: 2 }))).toEqual({ text: '×0.5 +2', jack: true });
    expect(cableLabel({ text: 'L+R', jack: true }, cable({ gain: -1 }))).toEqual({ text: 'L+R ×−1', jack: true });
    expect(cableLabel({ text: 'R', jack: false }, cable({ offset: -0.25 }))).toEqual({ text: 'R −0.25', jack: true });
  });

  it('names the gain and offset in the tooltip when set, and the right-click where the menu is', () => {
    expect(cableTitle('A → B', cable(), false)).toBe('A → B');
    expect(cableTitle('A → B', cable(), true)).toBe('A → B\nRight-click to set its gain and offset');
    expect(cableTitle('A → B', cable({ gain: -0.5 }), true)).toBe('A → B\nGain ×−0.5, offset +0\nRight-click to set its gain and offset');
    expect(cableTitle('A → B', cable({ offset: 2 }), false)).toBe('A → B\nGain ×1, offset +2');
  });

  it('offers gain, offset, a reset only while scaled, and disconnect', () => {
    const run = { gain: noop, offset: noop, reset: noop, disconnect: noop };
    expect(cableScaleItems(cable(), run).map((i) => i.text)).toEqual(['Gain ×1…', 'Offset +0…', 'Disconnect']);
    const items = cableScaleItems(cable({ gain: 0.5, offset: -2 }), run);
    expect(items.map((i) => i.text)).toEqual(['Gain ×0.5…', 'Offset −2…', 'Reset gain and offset', 'Disconnect']);
    expect(items.at(-1)).toMatchObject({ danger: true, rule: true });
  });
});
