// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vitest';
import { popMenu, type MenuItem } from './menu';

const anchor = (): HTMLButtonElement => {
  const b = document.createElement('button');
  b.setAttribute('aria-label', 'Patch actions');
  document.body.append(b);
  return b;
};
const key = (k: string): void => {
  document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
};
const items = (): MenuItem[] => [
  { text: 'Share link', run: vi.fn() },
  { text: 'Save as .json', run: vi.fn() },
  { text: 'Delete', run: vi.fn(), danger: true, rule: true },
];
const menu = (): HTMLElement | null => document.querySelector('.ctx');

describe('the patch menu (popMenu, #152)', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('opens under its button as a menu, the first item focused', () => {
    const a = anchor();
    popMenu(items(), a);
    expect(menu()?.getAttribute('role')).toBe('menu');
    expect(menu()?.getAttribute('aria-label')).toBe('Patch actions');
    expect([...menu()!.querySelectorAll('[role=menuitem]')].map((b) => b.textContent)).toEqual(['Share link', 'Save as .json', 'Delete']);
    expect(menu()!.querySelector('.danger.rule')?.textContent).toBe('Delete');
    expect(document.activeElement?.textContent).toBe('Share link');
    expect(a.getAttribute('aria-expanded')).toBe('true');
  });

  it('the arrows, Home and End move the focus, round the ends', () => {
    popMenu(items(), anchor());
    key('ArrowDown');
    expect(document.activeElement?.textContent).toBe('Save as .json');
    key('ArrowUp');
    key('ArrowUp');
    expect(document.activeElement?.textContent).toBe('Delete');
    key('Home');
    expect(document.activeElement?.textContent).toBe('Share link');
    key('End');
    expect(document.activeElement?.textContent).toBe('Delete');
  });

  it('Escape closes it and puts the focus back on its button', () => {
    const a = anchor();
    popMenu(items(), a);
    key('Escape');
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(a);
    expect(a.getAttribute('aria-expanded')).toBe('false');
  });

  it('an item runs its action once and closes the menu', () => {
    const list = items();
    popMenu(list, anchor());
    (menu()!.querySelectorAll<HTMLButtonElement>('[role=menuitem]')[1]).click();
    expect(list[1].run).toHaveBeenCalledTimes(1);
    expect(list[0].run).not.toHaveBeenCalled();
    expect(menu()).toBeNull();
  });

  it('a second press on its button closes it; a press elsewhere closes it', async () => {
    const a = anchor();
    popMenu(items(), a);
    popMenu(items(), a);
    expect(menu()).toBeNull();
    popMenu(items(), a);
    await new Promise((r) => setTimeout(r));
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(menu()).toBeNull();
    expect(a.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('an item with a badge (an older-version preset\'s "older version · Update", D-1658, D-1659)', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });
  const buttons = (): string[] => [...menu()!.querySelectorAll('[role=menuitem]')].map((b) => b.textContent ?? '');

  it('shows the badge with its tag beside the item; the item still runs its own action', () => {
    const load = vi.fn(), update = vi.fn();
    popMenu([{ text: 'Velour Bass', run: load, badge: { tag: 'v1.13', text: 'older version · Update', title: 'made on v1.13', run: update } }], anchor());
    expect(buttons()).toEqual(['Velour Bass', 'v1.13 older version · Update']);
    expect(menu()!.querySelector('.ctx-badge')?.getAttribute('title')).toBe('made on v1.13');
    menu()!.querySelector<HTMLButtonElement>('[role=menuitem]')!.click();
    expect(load).toHaveBeenCalledTimes(1);
    expect(update).not.toHaveBeenCalled();
    expect(menu()).toBeNull();
  });

  it('the badge runs its action and closes the menu', () => {
    const load = vi.fn(), update = vi.fn();
    popMenu([{ text: 'Velour Bass', run: load, badge: { text: 'older version · Update', title: '', run: update } }], anchor());
    menu()!.querySelector<HTMLButtonElement>('.ctx-badge')!.click();
    expect(update).toHaveBeenCalledTimes(1);
    expect(load).not.toHaveBeenCalled();
    expect(menu()).toBeNull();
  });

  it('a badge that returns items puts them in its row\'s place, the menu open and the first of them focused; the arrows reach them', () => {
    const replace = vi.fn();
    popMenu([
      { text: 'Init', run: vi.fn() },
      { text: 'Velour Bass (v1.13)', run: vi.fn(), badge: { text: 'older version · Update', title: '', run: () => [{ text: 'Replace "Velour Bass"', run: replace }, { text: 'Keep both', run: vi.fn() }] } },
      { text: 'Save as…', run: vi.fn() },
    ], anchor());
    menu()!.querySelector<HTMLButtonElement>('.ctx-badge')!.click();
    expect(menu()).not.toBeNull();
    expect(buttons()).toEqual(['Init', 'Replace "Velour Bass"', 'Keep both', 'Save as…']);
    expect(document.activeElement?.textContent).toBe('Replace "Velour Bass"');
    key('ArrowDown');
    expect(document.activeElement?.textContent).toBe('Keep both');
    key('ArrowUp');
    (document.activeElement as HTMLButtonElement).click();
    expect(replace).toHaveBeenCalledTimes(1);
    expect(menu()).toBeNull();
  });
});
