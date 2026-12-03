// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-3.0-only
// A drum track's row mute and solo in the piano roll (#1510, D-1551): each drum row's key has M and S, a press on them
// does not play the key, and showRows lights them and dims a muted row's key and notes from the track's row mutes.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFS } from './modules';
import { addModule, emptyPatch } from './patch';
import { PianoRoll, type RollOps } from './roll';
import { ROWS_NONE, soloRows, withRowMute } from './row-mutes';

beforeEach(() => { vi.stubGlobal('ResizeObserver', class { observe() {} }); });
afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });

const DRUMS = [{ name: 'KICK', note: 36 }, { name: 'SNARE', note: 38 }, { name: 'HAT', note: 42 }];
function roll(drums: RollOps['drums'] = () => DRUMS) {
  const st = addModule(emptyPatch('roll'), DEFS.steps, 0, 0);
  st.notes = [{ at: 0, len: 1, note: 36, vel: 100 }, { at: 4, len: 1, note: 38, vel: 100 }];
  const s = { rows: ROWS_NONE as readonly number[] };
  const play = vi.fn(), rowMute = vi.fn(), rowSolo = vi.fn();
  const r = new PianoRoll({
    track: () => st, label: () => 'track', plays: () => [], drums,
    rows: () => s.rows, rowMute, rowSolo,
    notes: (n) => { st.notes = n; }, begin: () => () => {}, len: () => {},
    play, arm: () => {}, armed: () => false, rec: () => {}, recording: () => false, close: () => {},
  });
  document.body.append(r.el);
  r.render();
  return { r, s, play, rowMute, rowSolo };
}
const key = (r: PianoRoll, note: number) => r.el.querySelector<HTMLElement>(`.roll-key[data-note="${note}"]`)!;
const btn = (r: PianoRoll, cls: string, note: number) => key(r, note).querySelector<HTMLButtonElement>(`.${cls}`)!;
const press = (b: HTMLElement) => {
  b.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
  b.dispatchEvent(new MouseEvent('click', { bubbles: true }));
};

it('draws M and S on each drum row, none on a keyboard', () => {
  const { r } = roll();
  expect(r.el.querySelectorAll('.roll-rmute')).toHaveLength(3);
  expect(r.el.querySelectorAll('.roll-rsolo')).toHaveLength(3);
  expect(btn(r, 'roll-rmute', 38).textContent).toBe('M');
  expect(btn(r, 'roll-rsolo', 38).title).toContain('solo this row');
  const { r: k } = roll(() => null);
  expect(k.el.querySelectorAll('.roll-rmute, .roll-rsolo')).toHaveLength(0);
});

it('M mutes / unmutes its row and S solos it, without playing the key', () => {
  const { r, s, play, rowMute, rowSolo } = roll();
  press(btn(r, 'roll-rmute', 38));
  expect(rowMute).toHaveBeenLastCalledWith(38, true);
  s.rows = withRowMute(ROWS_NONE, 38, true);
  press(btn(r, 'roll-rmute', 38));
  expect(rowMute).toHaveBeenLastCalledWith(38, false);
  press(btn(r, 'roll-rsolo', 42));
  expect(rowSolo).toHaveBeenCalledWith(42);
  expect(play).not.toHaveBeenCalled();
  key(r, 36).dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));   // (the key itself still plays)
  expect(play).toHaveBeenCalledWith(36, expect.any(Number));
});

it('showRows lights M / S and dims a muted row\'s key and notes', () => {
  const { r, s } = roll();
  const note = (n: number) => r.el.querySelector<HTMLElement>(`.roll-note[data-note="${n}"]`)!;
  s.rows = withRowMute(ROWS_NONE, 36, true);
  r.showRows();
  expect(key(r, 36).classList.contains('muted')).toBe(true);
  expect(note(36).classList.contains('muted')).toBe(true);
  expect(note(38).classList.contains('muted')).toBe(false);
  expect(btn(r, 'roll-rmute', 36).getAttribute('aria-pressed')).toBe('true');
  expect(btn(r, 'roll-rsolo', 38).classList.contains('on')).toBe(false);
  s.rows = soloRows(DRUMS.map((d) => d.note), 38);
  r.showRows();
  expect(btn(r, 'roll-rsolo', 38).classList.contains('on')).toBe(true);
  expect(btn(r, 'roll-rsolo', 38).getAttribute('aria-pressed')).toBe('true');
  expect(btn(r, 'roll-rsolo', 36).classList.contains('on')).toBe(false);
  expect(key(r, 38).classList.contains('muted')).toBe(false);
  expect([36, 42].map((n) => key(r, n).classList.contains('muted'))).toEqual([true, true]);
  expect(note(38).classList.contains('muted')).toBe(false);
  s.rows = ROWS_NONE;
  r.showRows();
  expect(r.el.querySelectorAll('.muted, .roll-rmute.on, .roll-rsolo.on')).toHaveLength(0);
});
