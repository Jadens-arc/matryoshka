// SPDX-License-Identifier: GPL-3.0-only
// A small menu: the PATCH panel's ⋯, the mobile bar's Patch ⋯ (#152), and every card's ⋯ and right-click menu. The cards'
// .ctx look, fixed to the window in the top layer, under the rule every menu and popover follows (popover.ts openFloat):
// one at a time, a press anywhere else, Escape or Tab closes it.

import { closeFloat, floatOpen, openFloat } from './popover';

/** `hover`: called with true while the item is pointed at or (after the first move) has the focus, false when that ends
 *  or the menu closes: a preview of what it does (an instrument's preset, D-1403). `badge`: a second button at the end of
 *  the item's row, with its own action (an older-version preset's "older version · Update", D-1658); when it returns
 *  items, they take the row's place and the menu stays open (a choice the action needs first) */
export type MenuItem = { text: string; run: () => void; key?: string; danger?: boolean; rule?: boolean; hover?: (on: boolean) => void; badge?: MenuBadge };
export type MenuBadge = { text: string; tag?: string; title: string; run: () => MenuItem[] | void };

/** open `items` under `anchor` (above it when there is no room below), or at a point of the window (`at`: a right-click's;
 *  `end`: the menu's right edge there). A second call for the same anchor closes it. The first item takes the focus; the
 *  arrows, Home and End move it; Escape closes and gives the focus back to `anchor`. */
export function popMenu(items: MenuItem[], anchor: HTMLElement | null, at?: { x: number; y: number; end?: boolean }): void {
  const again = !!anchor && floatOpen(anchor);
  closeFloat();
  if (again) return;
  const menu = document.createElement('div');
  menu.className = 'ctx ctx-fixed';
  menu.setAttribute('role', 'menu');
  const label = anchor?.getAttribute('aria-label');
  if (label) menu.setAttribute('aria-label', label);
  // the item being previewed (MenuItem.hover): one at a time, none once the menu closes
  let hovered: MenuItem | null = null, keyed = false;
  const point = (it: MenuItem | null): void => {
    if (it === hovered) return;
    hovered?.hover?.(false);
    hovered = it;
    it?.hover?.(true);
  };
  const button = (cls: string, it: MenuItem, run: () => void): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.tabIndex = -1;
    b.className = cls;
    b.addEventListener('pointerenter', () => point(it.hover ? it : null));
    b.addEventListener('focus', () => { if (keyed) point(it.hover ? it : null); });
    b.onclick = (e) => {
      e.stopPropagation();
      run();
    };
    return b;
  };
  const make = (it: MenuItem): HTMLElement => {
    const b = button((it.danger ? 'danger' : '') + (it.rule && !it.badge ? ' rule' : ''), it, () => {
      closeFloat();
      it.run();
    });
    const text = document.createElement('span');
    text.textContent = it.text;
    b.append(text);
    if (it.key) {
      const k = document.createElement('kbd');
      k.textContent = it.key;
      b.append(k);
    }
    const badge = it.badge;
    if (!badge) return b;
    const row = document.createElement('div');
    row.className = `ctx-row${it.rule ? ' rule' : ''}`;
    const g = button('ctx-badge', it, () => {
      const next = badge.run();
      if (!next?.length) return void closeFloat();
      const made = next.map(make);
      row.replaceWith(...made);
      (made[0].matches('button') ? made[0] : made[0].querySelector('button'))?.focus();
    });
    g.title = badge.title;
    if (badge.tag) {
      const t = document.createElement('span');
      t.className = 'ctx-badge-tag';
      t.textContent = badge.tag;
      g.append(t, ' ');
    }
    g.append(badge.text);
    row.append(b, g);
    return row;
  };
  menu.append(...items.map(make));
  menu.onkeydown = (e) => {
    // (the buttons as they are now: a badge's choice replaces its row)
    const list = [...menu.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]')];
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    const n = list.length;
    const to = e.key === 'ArrowDown' ? (i + 1) % n : e.key === 'ArrowUp' ? (i - 1 + n) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1;
    if (to >= 0) {
      e.preventDefault();
      list[to].focus();
    } else if (e.key === 'Tab') closeFloat();
  };
  menu.addEventListener('pointerleave', () => point(null));
  // (inside a modal dialog, such as Add effect, the menu goes into it: the page under a modal takes no clicks)
  (anchor?.closest('dialog[open]') ?? document.body).append(menu);
  openFloat(menu, { owner: anchor ?? menu, anchor, onClose: () => { point(null); anchor?.setAttribute('aria-expanded', 'false'); } });
  const r = menu.getBoundingClientRect();
  const left = at ? (at.end ? at.x - r.width : at.x) : anchor!.getBoundingClientRect().left;
  // under its button (or the point), else above it, on the side with more room; scrolling when taller than that room, so it
  // never covers its button
  const a = anchor && (!at || at.end) ? anchor.getBoundingClientRect() : { top: at!.y, bottom: at!.y - 4 };
  const below = innerHeight - 8 - (a.bottom + 4), above = a.top - 4 - 8;
  const down = r.height <= below || below >= above;
  const room = down ? below : above;
  if (r.height > room) menu.style.maxHeight = `${room}px`;
  const top = down ? a.bottom + 4 : a.top - 4 - Math.min(r.height, room);
  Object.assign(menu.style, { left: `${Math.max(8, Math.min(left, innerWidth - r.width - 8))}px`, top: `${Math.max(8, top)}px` });
  anchor?.setAttribute('aria-expanded', 'true');
  menu.querySelector<HTMLButtonElement>('button[role="menuitem"]')?.focus();
  keyed = true;   // (the first item's focus on opening previews nothing; the arrows' do)
}
