// SPDX-License-Identifier: GPL-3.0-only
// The name a sound goes into a palette under (owner 2026-11-24: "saving to palette from the web editor, either by dragging
// chip or selecting a menu item, should prompt you to give it a name"): a small popover by what the add came from, its
// field filled with the automatic name and selected. Enter or Add takes the name, Escape, Cancel or a press elsewhere
// cancels the add. One popover at a time, as every menu (popover.ts). The editor's cable menu asks for a cable's gain or
// offset in it too (#1475).
import { closeFloat, openFloat } from './popover';

/** ask for a name: `initial` filled in and selected, `title` above it (what the name is for), shown under `anchor`, else at
 *  `at` (a point of the window: a right-click's), else in the middle of the window. The name typed, trimmed; null when
 *  cancelled or left empty */
export function askName(o: PromptOptions): Promise<string | null> {
  return new Promise((resolve) => openPrompt(o, (a) => resolve(a?.name ?? null)));
}

/** askName with a tick box under the field (`check`: its label and whether it starts ticked): the name and the tick, or
 *  null when cancelled or left empty */
export function askNameAndCheck(o: PromptOptions & { check?: { label: string; checked: boolean } }): Promise<{ name: string; checked: boolean } | null> {
  return new Promise((resolve) => openPrompt(o, resolve));
}

type PromptOptions = { title: string; initial: string; anchor?: HTMLElement | null; at?: { x: number; y: number }; ok?: string };

/** the prompt itself; `done` is called once, with the answer when it closes */
function openPrompt(o: PromptOptions & { check?: { label: string; checked: boolean } }, done: (a: { name: string; checked: boolean } | null) => void): void {
  let answer: { name: string; checked: boolean } | null = null;
  const form = document.createElement('form');
  form.className = 'name-prompt';
  form.setAttribute('role', 'dialog');
  form.setAttribute('aria-label', o.title);
  const label = document.createElement('label');
  label.className = 'name-prompt-title';
  label.textContent = o.title;
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'name-prompt-input';
  input.value = o.initial;
  input.spellcheck = false;
  input.autocomplete = 'off';
  input.setAttribute('aria-label', o.title);
  label.append(input);
  const actions = document.createElement('div');
  actions.className = 'name-prompt-actions';
  const ok = document.createElement('button');
  ok.type = 'submit';
  ok.className = 'primary';
  ok.textContent = o.ok ?? 'Add';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = 'Cancel';
  cancel.onclick = () => closeFloat(true, form);
  actions.append(ok, cancel);
  form.append(label);
  const tick = document.createElement('input');
  if (o.check) {
    const row = document.createElement('label');
    row.className = 'name-prompt-check';
    tick.type = 'checkbox';
    tick.checked = o.check.checked;
    row.append(tick, o.check.label);
    form.append(row);
  }
  form.append(actions);
  form.onsubmit = (e) => {
    e.preventDefault();
    const name = input.value.trim();
    answer = name ? { name, checked: tick.checked } : null;
    closeFloat(true, form);
  };
  document.body.append(form);
  openFloat(form, { owner: form, anchor: o.anchor ?? null, back: o.anchor ?? undefined, onClose: () => done(answer) });
  const r = form.getBoundingClientRect();
  const a = o.anchor?.isConnected ? o.anchor.getBoundingClientRect() : o.at ? { left: o.at.x, top: o.at.y, bottom: o.at.y } : null;
  const left = a ? a.left : (innerWidth - r.width) / 2;
  const top = a ? (a.bottom + 4 + r.height <= innerHeight - 8 ? a.bottom + 4 : a.top - 4 - r.height) : innerHeight / 3;
  Object.assign(form.style, { left: `${Math.max(8, Math.min(left, innerWidth - r.width - 8))}px`, top: `${Math.max(8, top)}px` });
  input.focus();
  input.select();
}
