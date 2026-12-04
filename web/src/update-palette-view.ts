// SPDX-License-Identifier: GPL-3.0-only
// Update palette on the FM-1 (owner 2026-12-02, Q15, issue #1540): the one confirmation that lists what it does to each
// entry. An entry made on older versions is updated (its presets translated and sent, or its own slot rewritten with
// today's instruments); an entry stored as a whole patch that now fits a slot as presets is folded onto that slot,
// its extra slot freed when nothing else needs it (Consolidate's step, D-1441). One row per entry, each ticked; a Fold
// anyway row (the entry then loses the settings no device preset holds, each listed, taking the base slot's: owner
// 2026-12-03, "conversions never lose settings", so never ticked for the user), a Widen row (the base slot is rewritten
// with the effects the entry adds, switched off) and a Replace row (a preset translated from an older FX drawer whose
// name a current preset of other values has, 1.34.1) start unticked. Enter or Update takes the ticked ones,
// Escape, Cancel or a press elsewhere takes none. A popover like every other (popover.ts, D-1423). The finding and the
// doing are palette.ts's; this file only asks.
import { closeFloat, openFloat } from './popover';

/** a fold Update palette offers: an entry stored as an extra slot that becomes presets on another slot (Consolidate) */
export interface ConsolidateStep {
  /** palette position 0..7 */
  pos: number;
  /** the extra slot the entry points at now (0-based slot) */
  from: { slot: number; name: string };
  /** the base slot it moves onto (0-based slot) */
  to: { slot: number; name: string };
  /** preset names the entry will name on `to` (new ones take the entry's name) */
  presets: string[];
  /** slot `from` is erased afterwards */
  free: boolean;
  /** why `from` is kept when !free: "palette 5 also uses it" / "it is in your bank list" */
  keep?: string;
  /** what the entry then plays from `to` instead of its own: "tempo", "patterns", "tempo and patterns" */
  plays?: string;
  /** Fold anyway (owner 2026-11-28): the settings no device preset holds that the entry takes from `to`, each as
   *  "Output level 1.00 → 0.39"; the row starts unticked */
  adopts?: string[];
  /** the effects in `to`'s FX drawers the entry's sound does not have: its preset switches them off, so it plays the
   *  same (a switched-off effect passes its input through); the row stays ticked */
  off?: string[];
  /** Widen (owner 2026-11-28, #1406): what rewriting `to` does, as palette.ts says it ("it adds a Drive, switched off, to
   *  slot 20 · VERONA DRUM 1; every sound on the slot plays the same; the slot no longer gets factory updates"); the row
   *  starts unticked */
  widen?: string;
  /** a later factory revision of the sound's engine on `to` (D-1227): what the sound takes from it at `to`'s values, as
   *  "Algo Four's new velocity row"; the row stays ticked */
  takes?: string[];
  /** the devices `to` adds around the sound's engine as the sound plays them there ("Harmonizer off", aroundEngines,
   *  #1563); the row stays ticked. What `to` plays otherwise outside every card is lost: Fold anyway's `adopts` */
  around?: string[];
  /** the instruments of the sound updated to today's versions first (Q14), as "Algo Four v1.13 → v1.33" */
  updates?: string[];
}

/** a row of the confirmation: its line, its notes, and Fold anyway, Widen or Replace (the row starts unticked: a preset
 *  translated from an older FX drawer whose name a current one of other values has, 1.34.1) */
export interface UpdateRow { line: string; notes: string[]; opt?: 'anyway' | 'widen' | 'replace' }

/** "a", "a and b", "a, b and c" */
const list = (xs: readonly string[]): string => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** the one line a step shows, e.g. "2 · HERA 6 PLUCKPAD → slot 23 · HERA 6 with preset Hera 6 pluckpad; slot 24 freed"
 *  (positions and slots shown 1-based, as on the FM-1); a kept slot is said by the step's own note in the dialog */
export function stepLine(s: ConsolidateStep): string {
  const presets = s.presets.length ? ` with preset${s.presets.length > 1 ? 's' : ''} ${list(s.presets)}` : '';
  return `${s.pos + 1} · ${s.from.name} → slot ${s.to.slot + 1} · ${s.to.name}${presets}${s.free ? `; slot ${s.from.slot + 1} freed` : ''}`;
}

/** a fold's row: its line, then what it takes, adds, updates, switches off, keeps and plays from the slot */
export function stepRow(s: ConsolidateStep): UpdateRow {
  const kept = s.free ? null : `slot ${s.from.slot + 1} kept${s.keep ? `: ${s.keep}` : ''}`;
  const anyway = s.adopts ? `Fold anyway drops what no preset holds, each taking slot ${s.to.slot + 1}'s: ${s.adopts.join('; ')}` : null;
  const off = s.off?.length ? `${list(s.off)} switched off (not in this sound)` : null;
  const widen = s.widen ? `Widen: ${s.widen}` : null;
  const takes = s.takes?.length ? `takes ${list(s.takes)} (a later factory revision of its engine)` : null;
  const around = s.around?.length ? `${list(s.around)} (not in this sound)` : null;
  const updates = s.updates?.length ? `updated ${list(s.updates)}` : null;
  const notes = [anyway, widen, updates, takes, off, around, kept, s.plays ? `plays slot ${s.to.slot + 1}'s ${s.plays}` : null].filter((n): n is string => !!n);
  return { line: stepLine(s), notes, ...(s.adopts ? { opt: 'anyway' as const } : s.widen ? { opt: 'widen' as const } : {}) };
}

/** one confirmation listing every row, each with a checkbox (ticked, a Fold anyway, Widen or Replace row's not), shown
 *  under `anchor` (the middle of the window without one); resolves the ticked rows' indices in their order, or null on
 *  Cancel/Escape. `title` and `text` replace Update palette's (the presets the connect banner updates, 1.34.1) */
export function askUpdatePalette(rows: readonly UpdateRow[], o: { anchor?: HTMLElement | null; title?: string; text?: string } = {}): Promise<number[] | null> {
  return new Promise((resolve) => {
    let answer: number[] | null = null;
    const title = o.title ?? 'Update the FM-1’s palette?';
    const form = document.createElement('form');
    form.className = 'consolidate';
    form.setAttribute('role', 'dialog');
    form.setAttribute('aria-label', title);
    const head = document.createElement('h3');
    head.className = 'consolidate-title';
    head.textContent = title;
    const text = document.createElement('p');
    text.className = 'consolidate-text';
    text.textContent = o.text ?? `Each entry below is brought onto today’s versions, or becomes a preset on the slot it now fits, its extra slot freed. Untick what to leave as it is. Undo puts everything back.${rows.some((r) => r.opt === 'anyway') ? ' A Fold anyway entry differs from that slot in settings no preset holds: ticked, it loses each one listed, taking the slot’s.' : ''}${rows.some((r) => r.opt === 'widen') ? ' A Widen entry has effects that slot lacks: ticked, the slot is rewritten with them switched off, as listed.' : ''}${rows.some((r) => r.opt === 'replace') ? ' A Replace entry’s preset has a name a current preset on the FM-1 has, with other values: ticked, the translation takes its place.' : ''}`;
    const ul = document.createElement('ul');
    ul.className = 'consolidate-steps';
    const boxes = rows.map((r) => {
      const li = document.createElement('li');
      const label = document.createElement('label');
      label.className = 'consolidate-step';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = !r.opt;
      const body = document.createElement('span');
      body.className = 'consolidate-body';
      const line = document.createElement('span');
      line.className = 'consolidate-line';
      line.textContent = r.line;
      body.append(line);
      for (const note of r.notes) {
        const n = document.createElement('span');
        n.className = 'consolidate-note';
        n.textContent = note;
        body.append(n);
      }
      label.append(box, body);
      li.append(label);
      ul.append(li);
      return box;
    });
    const actions = document.createElement('div');
    actions.className = 'consolidate-actions';
    const ok = document.createElement('button');
    ok.type = 'submit';
    ok.className = 'primary';
    ok.textContent = 'Update';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'Cancel';
    cancel.onclick = () => closeFloat(true, form);
    actions.append(cancel, ok);
    const ticked = (): number[] => rows.flatMap((_, i) => (boxes[i].checked ? [i] : []));
    const refresh = (): void => { ok.disabled = !ticked().length; };
    form.onchange = refresh;
    refresh();
    form.onsubmit = (e) => {
      e.preventDefault();
      if (ok.disabled) return;
      answer = ticked();
      closeFloat(true, form);
    };
    // Enter on a checkbox confirms too (a checkbox does not submit its form by itself); Enter on Cancel is Cancel's
    form.onkeydown = (e) => {
      if (e.key !== 'Enter' || e.target instanceof HTMLButtonElement) return;
      e.preventDefault();
      form.requestSubmit();
    };
    form.append(head, text, ul, actions);
    document.body.append(form);
    openFloat(form, { owner: form, anchor: o.anchor ?? null, back: o.anchor ?? undefined, onClose: () => resolve(answer) });
    const r = form.getBoundingClientRect();
    const a = o.anchor?.isConnected ? o.anchor.getBoundingClientRect() : null;
    const left = a ? a.right - r.width : (innerWidth - r.width) / 2;
    const top = a ? (a.bottom + 4 + r.height <= innerHeight - 8 ? a.bottom + 4 : a.top - 4 - r.height) : innerHeight / 4;
    Object.assign(form.style, { left: `${Math.max(8, Math.min(left, innerWidth - r.width - 8))}px`, top: `${Math.max(8, top)}px` });
    ok.focus();
  });
}
