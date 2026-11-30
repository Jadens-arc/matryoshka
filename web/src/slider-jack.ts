// SPDX-License-Identifier: GPL-3.0-only
/** how much slower a Shift-drag moves a slider */
const FINE = 0.1;

/** a card bar's thumb (style.css .param.bar > .slider-jack --jack-size), the value's padding at the bar's right end and the
 *  room the value keeps from the thumb when it stands beside it, px */
const THUMB = 14;
const VALUE_PAD = 6;
const VALUE_GAP = 3;

/** whether a bar `barW` px wide, its thumb `at` of the way along, has the thumb's right edge on its value (`valueW` px of
 *  text at the right end): then the value stands just left of the thumb instead (the row's `top` class) */
export const valueBesideThumb = (at: number, barW: number, valueW: number): boolean =>
  at * (barW - THUMB) + THUMB + VALUE_GAP > barW - VALUE_PAD - valueW;

/** A native, keyboard-accessible range control with a moving jack over its thumb. */
export function sliderJack(input: HTMLInputElement, onPatch: (e: PointerEvent, jack: HTMLElement) => void): {
  element: HTMLElement; jack: HTMLElement; update(): void;
  /** marks the base value on the track while the thumb shows the modulated value; null hides the tick */
  setBase(unit: number | null): void;
  /** a thin grey tick where the value was when the candidate was made (D11: the candidate is tweaked); null hides it */
  setMade(unit: number | null): void;
  /** ticks under the track where the FM-1 knobs put the parameter at rest, each in its knob's colour (CSS `--k1`..) */
  setKnobTicks(ticks: { knob: string; unit: number }[]): void;
} {
  const element = document.createElement('span');
  element.className = 'slider-jack';
  const jack = document.createElement('span');
  jack.className = 'dot control slider-port';
  jack.setAttribute('aria-hidden', 'true');
  const base = document.createElement('span');
  base.className = 'slider-base';
  base.setAttribute('aria-hidden', 'true');
  const made = document.createElement('span');
  made.className = 'slider-made';
  made.setAttribute('aria-hidden', 'true');
  input.classList.add('jack-range');
  const update = (): void => {
    const unit = (Number(input.value) - Number(input.min)) / (Number(input.max) - Number(input.min));
    element.style.setProperty('--position', String(Math.max(0, Math.min(1, unit))));
  };
  const setBase = (unit: number | null): void => {
    base.hidden = unit === null;
    if (unit !== null) element.style.setProperty('--base', String(Math.max(0, Math.min(1, unit))));
  };
  setBase(null);
  const setMade = (unit: number | null): void => {
    made.hidden = unit === null;
    if (unit !== null) element.style.setProperty('--made', String(Math.max(0, Math.min(1, unit))));
  };
  setMade(null);
  const knobTicks: HTMLElement[] = [];
  const setKnobTicks = (ticks: { knob: string; unit: number }[]): void => {
    while (knobTicks.length > ticks.length) knobTicks.pop()!.remove();
    ticks.forEach((t, i) => {
      let el = knobTicks[i];
      if (!el) {
        el = document.createElement('span');
        el.className = 'slider-knob';
        el.setAttribute('aria-hidden', 'true');
        element.insertBefore(el, input);
        knobTicks.push(el);
      }
      el.style.setProperty('--at', String(Math.max(0, Math.min(1, t.unit))));
      el.style.color = `var(--${t.knob})`;
      el.title = `${t.knob.toUpperCase()} rests it here`;
    });
  };
  input.addEventListener('input', update);
  input.addEventListener('pointerdown', (e) => {
    if (!e.altKey) return;
    onPatch(e, jack);
  });
  // Drags set the value from the pointer's travel, a whole track for the whole range, a tenth of that with Shift (pressed
  // or let go mid-drag without a jump: the value moves by each step of the pointer, not from where the drag began). The
  // input gets the pointerdown first (its handlers start the edit and capture the pointer). While Shift is held the input
  // carries data-fine, so its handler can move by a tenth of a step too (a card's bar, #538).
  const drag = (e: PointerEvent, from: number): void => {
    const min = Number(input.min), max = Number(input.max);
    const travel = Math.max(1, input.getBoundingClientRect().width - jack.getBoundingClientRect().width);
    let x = e.clientX, v = from;
    input.dispatchEvent(new PointerEvent('pointerdown', e));
    const fine = (on: boolean): void => {
      if (on) input.dataset.fine = '1';
      else delete input.dataset.fine;
    };
    fine(e.shiftKey);
    const set = (): void => {
      const before = input.value;
      input.value = String(v);
      if (input.value !== before) { input.dispatchEvent(new Event('input', { bubbles: true })); update(); }
    };
    set();
    const move = (m: PointerEvent): void => {
      if (m.pointerId !== e.pointerId) return;
      v = Math.min(max, Math.max(min, v + ((m.clientX - x) / travel) * (max - min) * (m.shiftKey ? FINE : 1)));
      x = m.clientX;
      fine(m.shiftKey);
      set();
    };
    const end = (u: PointerEvent): void => {
      if (u.pointerId !== e.pointerId) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      fine(false);
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };
  // The jack sits over the thumb and above the card's interior cables, so the thumb wins over a cable crossing it (and a
  // cable wins over the bare track). While a cable is being patched, or with Alt, it patches; otherwise it drags.
  jack.addEventListener('pointerdown', (e) => {
    if (e.altKey || jack.closest('.patching')) { onPatch(e, jack); return; }
    if (e.button !== 0 || input.disabled) return;
    e.preventDefault();
    e.stopPropagation();
    drag(e, Number(input.value));
  });
  // A press on the bare track puts the thumb there (as the native control would), then drags the same way.
  input.addEventListener('pointerdown', (e) => {
    if (!e.isTrusted || e.altKey || e.button !== 0 || input.disabled || input.closest('.patching')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const r = input.getBoundingClientRect(), half = jack.getBoundingClientRect().width / 2;
    const unit = Math.min(1, Math.max(0, (e.clientX - r.left - half) / Math.max(1, r.width - 2 * half)));
    input.focus({ preventScroll: true });
    drag(e, Number(input.min) + unit * (Number(input.max) - Number(input.min)));
  });
  element.append(made, base, input, jack);
  update();
  return { element, jack, update, setBase, setMade, setKnobTicks };
}
