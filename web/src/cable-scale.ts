// SPDX-License-Identifier: GPL-3.0-only
// The editor's side of a cable's gain and offset (#1475, patch.ts Cable.gain): what its right-click menu offers, what the
// label by its input jack and its tooltip say, and how a typed value is read. The editor (drawCables, cableMenu) does the
// drawing and the one undo step.
import { cableScaled, cableScaleText, type Cable } from './patch';
import type { MenuItem } from './menu';

/** a gain or offset in a menu item or tooltip: at most three decimals, a minus sign for a negative one, else `plus` */
const signed = (v: number, plus = ''): string => `${v < 0 ? '−' : plus}${Math.abs(+v.toFixed(3))}`;

/** a gain or offset as its entry field starts: the value the cable holds, up to 5 decimals (1/65536 steps), ASCII minus */
export const scaleEntryText = (v: number): string => String(+v.toFixed(5));

/** a typed gain or offset: "0.5", "-1", "−1" (a minus sign), "×0.5", "x2", "+2", "1,5" (a decimal comma); null when it is
 *  not a number. Not held to the range here (cableValue does that) */
export function parseScale(text: string): number | null {
  const t = text.trim().replace(/^[×x*]\s*/i, '').replace(/[−–]/g, '-').replace(',', '.');
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t)) return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

/** what a cable says along it (#1141, #1475): its L / R / L+R mark, and by its input jack its gain and offset when scaled,
 *  the two in one label ("L+R ×0.5") so they never overlap; null when it says nothing */
export function cableLabel(mark: { text: string; jack: boolean } | null, c: Cable): { text: string; jack: boolean } | null {
  const scale = cableScaleText(c);
  if (!scale) return mark;
  return { text: mark ? `${mark.text} ${scale}` : scale, jack: true };
}

/** a cable's tooltip: `base`, then on lines of their own its gain and offset when set and (`menu`: it has the menu) how to
 *  set them */
export function cableTitle(base: string, c: Cable, menu: boolean): string {
  const scale = cableScaled(c) ? `\nGain ×${signed(c.gain ?? 1)}, offset ${signed(c.offset ?? 0, '+')}` : '';
  return `${base}${scale}${menu ? '\nRight-click to set its gain and offset' : ''}`;
}

/** a cable's right-click menu: its gain and its offset (each opens an entry field), back to ×1 +0 while it is scaled, and
 *  disconnect */
export function cableScaleItems(c: Cable, run: { gain: () => void; offset: () => void; reset: () => void; disconnect: () => void }): MenuItem[] {
  return [
    { text: `Gain ×${signed(c.gain ?? 1)}…`, run: run.gain },
    { text: `Offset ${signed(c.offset ?? 0, '+')}…`, run: run.offset },
    ...(cableScaled(c) ? [{ text: 'Reset gain and offset', run: run.reset }] : []),
    { text: 'Disconnect', danger: true, rule: true, run: run.disconnect },
  ];
}
