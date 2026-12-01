// SPDX-License-Identifier: GPL-3.0-only
// The Wavetable card's table view (#1473). On a built-in bank: its eight frames drawn, and "Edit as custom" copies them
// into the patch's first free custom table and picks it. On a custom bank: the table's frames drawn in order (the one pos
// is at lit as it plays), a click picks a frame to move (◀ ▶, or drag it), shift (semitones) or remove (×); + opens the
// 40 built-in frames, bank by bank, and a click adds one after the picked frame; Fill copies a bank's eight frames. Every
// edit is one undoable change of Patch.wavetables (WtHost.setTables); the patch keeps the tables, the FM-1 plays them.
import WT from './wavetables.json';
import { paramHint } from './labels';
import { WT_T } from './modules';
import type { ModuleInst } from './patch';
import { bankFrames, fixWavetables, shiftOf, WT_BUILTIN, WT_CUSTOM_MAX, WT_SHIFT_MAX, WT_TABLE_MAX, wtFrameName, type WaveTable } from './wt-custom';

export interface WtHost {
  /** the patch's custom tables */
  tables(): readonly WaveTable[] | undefined;
  /** the patch's tables become `t` (and module `bank.id`'s bank row `bank.bank`): one undoable change */
  setTables(t: WaveTable[] | undefined, bank?: { id: number; bank: number }): void;
  say(msg: string): void;
  /** draw the canvas again (the card's view changed size) */
  redraw(): void;
}

// ------------------------------------------------------------------ the edits (pure: the tables in, new tables out)

/** a copy of the tables with table t there (unset ones before it) */
function copy(tables: readonly WaveTable[] | undefined, t: number): WaveTable[] {
  const out = Array.from({ length: Math.max(tables?.length ?? 0, t + 1) }, (_, k) => tables?.[k] ?? { frames: [] });
  return out.map((x) => ({ frames: [...x.frames], pitch: x.frames.map((_, i) => shiftOf(x, i)) }));
}
/** table t with `frame` inserted at place `at` (its end when past it); unchanged when the table is full */
export function addFrame(tables: readonly WaveTable[] | undefined, t: number, at: number, frame: number): WaveTable[] | undefined {
  const out = copy(tables, t);
  if (out[t].frames.length >= WT_TABLE_MAX) return fixWavetables(tables);
  const i = Math.max(0, Math.min(out[t].frames.length, at));
  out[t].frames.splice(i, 0, frame);
  out[t].pitch!.splice(i, 0, 0);
  return fixWavetables(out);
}
/** table t's frame i moved to place j, its shift with it */
export function moveFrame(tables: readonly WaveTable[] | undefined, t: number, i: number, j: number): WaveTable[] | undefined {
  const out = copy(tables, t), x = out[t];
  if (i < 0 || i >= x.frames.length) return fixWavetables(tables);
  const k = Math.max(0, Math.min(x.frames.length - 1, j));
  const [f] = x.frames.splice(i, 1), [s] = x.pitch!.splice(i, 1);
  x.frames.splice(k, 0, f);
  x.pitch!.splice(k, 0, s);
  return fixWavetables(out);
}
/** table t without its frame i */
export function removeFrame(tables: readonly WaveTable[] | undefined, t: number, i: number): WaveTable[] | undefined {
  const out = copy(tables, t);
  out[t].frames.splice(i, 1);
  out[t].pitch!.splice(i, 1);
  return fixWavetables(out);
}
/** table t's frame i shifted `semis` semitones (clamped to ±WT_SHIFT_MAX) */
export function shiftFrame(tables: readonly WaveTable[] | undefined, t: number, i: number, semis: number): WaveTable[] | undefined {
  const out = copy(tables, t);
  if (i >= 0 && i < out[t].frames.length) out[t].pitch![i] = Math.max(-WT_SHIFT_MAX, Math.min(WT_SHIFT_MAX, Math.round(semis)));
  return fixWavetables(out);
}
/** table t set to `frames` (no shifts); empty: the table is not set */
export function setFrames(tables: readonly WaveTable[] | undefined, t: number, frames: number[]): WaveTable[] | undefined {
  const out = copy(tables, t);
  out[t] = { frames: frames.slice(0, WT_TABLE_MAX), pitch: [] };
  return fixWavetables(out);
}
/** the first custom table the patch has not set (0-based), -1 when all are */
export const freeTable = (tables: readonly WaveTable[] | undefined): number => {
  for (let t = 0; t < WT_CUSTOM_MAX; t++) if (!tables?.[t]?.frames.length) return t;
  return -1;
};

// ------------------------------------------------------------------ drawing

const SVG = 'http://www.w3.org/2000/svg';
/** frame f's cycle (its 32-harmonic level) as an SVG path across a w × h box, its peak at the box's edges */
export function framePath(f: number, w: number, h: number): string {
  const t = WT_T[0][f], n = t.length - 1, step = n / 32;
  let peak = 1e-9;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(t[i]));
  const pts: string[] = [];
  for (let k = 0; k <= 32; k++) {
    const y = t[Math.min(n, Math.round(k * step))] / peak;
    pts.push(`${((k / 32) * w).toFixed(1)},${(h / 2 - (y * (h - 2)) / 2).toFixed(1)}`);
  }
  return `M${pts.join('L')}`;
}
function wave(f: number, w = 26, h = 16): SVGSVGElement {
  const s = document.createElementNS(SVG, 'svg');
  s.setAttribute('viewBox', `0 0 ${w} ${h}`);
  s.setAttribute('width', String(w));
  s.setAttribute('height', String(h));
  s.setAttribute('class', 'wt-wave');
  const mid = document.createElementNS(SVG, 'line');
  mid.setAttribute('x1', '0'); mid.setAttribute('x2', String(w)); mid.setAttribute('y1', String(h / 2)); mid.setAttribute('y2', String(h / 2));
  mid.setAttribute('class', 'wt-mid');
  const p = document.createElementNS(SVG, 'path');
  p.setAttribute('d', framePath(f, w, h));
  s.append(mid, p);
  return s;
}

const hint = (key: string): string => paramHint('wavetable', `table.${key}`) ?? '';
const BANKS: string[] = WT.banks;

interface ViewState {
  /** the picked frame of the table shown (-1 none) */
  sel: number;
  /** the built-in frames are open to add one */
  pick: boolean;
}

export class WtCard {
  private states = new Map<number, ViewState>();
  private redrawTimer = 0;

  constructor(private host: WtHost) {}

  private state(id: number): ViewState {
    let s = this.states.get(id);
    if (!s) this.states.set(id, (s = { sel: -1, pick: false }));
    return s;
  }

  /** the view for Wavetable module `m`'s card, made again at every rebuild; `update` follows its bank and position (the
   *  engine's live values; a move between a built-in bank and a custom one draws the canvas again) */
  element(m: ModuleInst): { el: HTMLElement; update: (values: Record<string, number> | null) => boolean } {
    const s = this.state(m.id);
    const bankNow = (): number => Math.max(0, Math.min(WT_BUILTIN + WT_CUSTOM_MAX - 1, Math.round(m.params.bank ?? 0)));
    const shown = bankNow();
    const root = document.createElement('div');
    root.className = 'wt';
    for (const ev of ['pointerdown', 'dblclick', 'wheel'] as const) root.addEventListener(ev, (e) => { if (e.target !== root) e.stopPropagation(); }, { passive: true });
    root.addEventListener('keydown', (e) => { if (e.key !== 'Escape' && !((e.metaKey || e.ctrlKey) && /^[zy]$/i.test(e.key))) e.stopPropagation(); });
    const button = (text: string, title: string, run: () => void, cls = ''): HTMLButtonElement => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = text;
      b.title = title;
      if (cls) b.className = cls;
      b.addEventListener('click', (e) => { e.stopPropagation(); run(); });
      return b;
    };
    const div = (cls: string, ...kids: (Node | string)[]): HTMLElement => {
      const e = document.createElement('div');
      e.className = cls;
      e.append(...kids);
      return e;
    };
    let cells: HTMLElement[] = [];
    const lit = (pos: number): void => {
      const n = cells.length;
      const x = Math.min(n - 1, Math.max(0, pos * (n - 1)));
      cells.forEach((c, i) => c.classList.toggle('at', n > 0 && (i === Math.floor(x) || (i === Math.ceil(x) && x % 1 > 0.02))));
    };

    if (shown < WT_BUILTIN) {
      const frames = bankFrames(shown);
      const strip = div('wt-strip', ...frames.map((f) => {
        const c = div('wt-cell', wave(f));
        c.title = wtFrameName(f);
        return c;
      }));
      cells = [...strip.children] as HTMLElement[];
      const make = button('Edit as custom', hint('custom'), () => {
        const t = freeTable(this.host.tables());
        if (t < 0) return this.host.say('All four custom tables are set: pick one in the bank row, or clear one first');
        this.host.setTables(setFrames(this.host.tables(), t, frames), { id: m.id, bank: WT_BUILTIN + t });
        this.host.say(`custom ${t + 1}: ${BANKS[shown]}'s eight frames, in order`);
      });
      root.append(div('wt-head', div('wt-title', `${BANKS[shown]} frames`), make), strip);
    } else {
      const t = shown - WT_BUILTIN;
      const tables = this.host.tables(), table = tables?.[t];
      const frames = table?.frames ?? [];
      if (s.sel >= frames.length) s.sel = frames.length - 1;
      const set = (next: WaveTable[] | undefined): void => this.host.setTables(next);
      const fill = document.createElement('select');
      fill.title = hint('fill');
      fill.append(new Option('Fill…', ''), ...BANKS.map((b, i) => new Option(b, String(i))));
      fill.addEventListener('change', () => {
        if (fill.value === '') return;
        s.sel = -1;
        set(setFrames(this.host.tables(), t, bankFrames(Number(fill.value))));
      });
      const title = div('wt-title', `custom ${t + 1}`, document.createElement('small'));
      (title.lastChild as HTMLElement).textContent = frames.length ? ` · ${frames.length} frame${frames.length > 1 ? 's' : ''}` : ' · not set: plays analog';
      const head = div('wt-head', title, fill);
      if (frames.length) head.append(button('Clear', hint('clear'), () => { s.sel = -1; set(setFrames(this.host.tables(), t, [])); }));
      const strip = div('wt-strip wt-edit');
      let dragFrom = -1;
      frames.forEach((f, i) => {
        const sh = shiftOf(table!, i);
        const c = button('', `${i + 1}: ${wtFrameName(f)}${sh ? `, ${sh > 0 ? '+' : ''}${sh} st` : ''}. Click to pick, drag to move`, () => {
          s.sel = s.sel === i ? -1 : i;
          this.host.redraw();
        }, 'wt-cell' + (i === s.sel ? ' sel' : ''));
        c.setAttribute('aria-label', c.title);   /* (the shift's text would otherwise be its whole name) */
        c.append(wave(f));
        if (sh) c.append(div('wt-shift', `${sh > 0 ? '+' : ''}${sh}`));
        c.draggable = true;
        c.addEventListener('dragstart', (e) => { dragFrom = i; e.dataTransfer?.setData('text/plain', String(i)); });
        c.addEventListener('dragover', (e) => { if (dragFrom >= 0) { e.preventDefault(); c.classList.add('over'); } });
        c.addEventListener('dragleave', () => c.classList.remove('over'));
        c.addEventListener('drop', (e) => {
          e.preventDefault();
          e.stopPropagation();
          c.classList.remove('over');
          if (dragFrom < 0 || dragFrom === i) return;
          s.sel = i;
          set(moveFrame(this.host.tables(), t, dragFrom, i));
        });
        strip.append(c);
      });
      cells = [...strip.children] as HTMLElement[];
      if (frames.length < WT_TABLE_MAX) strip.append(button('+', hint('add'), () => { s.pick = !s.pick; this.host.redraw(); }, 'wt-cell wt-add' + (s.pick ? ' on' : '')));
      root.append(head, strip);
      if (s.sel >= 0) {
        const i = s.sel;
        const shift = document.createElement('input');
        shift.type = 'number';
        shift.min = String(-WT_SHIFT_MAX);
        shift.max = String(WT_SHIFT_MAX);
        shift.step = '1';
        shift.value = String(shiftOf(table!, i));
        shift.title = hint('shift');
        shift.setAttribute('aria-label', `frame ${i + 1}'s pitch shift, semitones`);
        shift.addEventListener('change', () => {
          const v = Math.round(Number(shift.value));
          if (shift.value.trim() === '' || !Number.isFinite(v)) { shift.value = String(shiftOf(table!, i)); return; }
          set(shiftFrame(this.host.tables(), t, i, v));
        });
        const lab = document.createElement('label');
        lab.className = 'wt-f';
        lab.append(`${i + 1}: ${wtFrameName(frames[i])}`, shift, 'st');
        root.append(div('wt-tools', lab,
          button('◀', 'Move this frame one place earlier', () => { if (i > 0) { s.sel = i - 1; set(moveFrame(this.host.tables(), t, i, i - 1)); } }),
          button('▶', 'Move this frame one place later', () => { if (i < frames.length - 1) { s.sel = i + 1; set(moveFrame(this.host.tables(), t, i, i + 1)); } }),
          button('×', 'Remove this frame from the table', () => { s.sel = Math.min(i, frames.length - 2); set(removeFrame(this.host.tables(), t, i)); })));
      }
      if (s.pick && frames.length < WT_TABLE_MAX) {
        const rows = BANKS.map((b, k) => div('wt-row', div('wt-bank', b), ...bankFrames(k).map((f) => {
          const c = button('', `Add ${wtFrameName(f)}${s.sel >= 0 ? ` after frame ${s.sel + 1}` : ' at the end'}`, () => {
            const at = s.sel >= 0 ? s.sel + 1 : frames.length;
            s.sel = at;
            set(addFrame(this.host.tables(), t, at, f));
          }, 'wt-cell');
          c.append(wave(f, 22, 14));
          return c;
        })));
        root.append(div('wt-pick', ...rows));
      }
    }
    lit(m.params.pos ?? 0);
    const update = (values: Record<string, number> | null): boolean => {
      if (bankNow() !== shown) {
        clearTimeout(this.redrawTimer);
        this.redrawTimer = window.setTimeout(() => this.host.redraw(), 120);
        return false;
      }
      lit(values?.pos ?? m.params.pos ?? 0);
      return false;
    };
    return { el: root, update };
  }
}
