// SPDX-License-Identifier: GPL-3.0-only
// The status line under the keyboard (design: status line): on the left what the pointer is over and what it does, as
// Ableton's info view; the FM-1 budget on the right (main.ts). The text comes from what is already there: an element's
// data-help (data-help-tag names it), else its title or an SVG <title> (a cable). "NAME: text" splits into tag and text.
// After it, the open patch's catch-up offer (Update instrument, Update FX drawer, Convert: offerStatus) keeps a place of
// its own, so neither hovering, an armed track nor a sandbox patch's words hide it, and it hides none of them.

const IDLE = 'Hover over anything to see what it does.';

let tagEl: HTMLElement | null = null;
let textEl: HTMLElement | null = null;
let offerEl: HTMLElement | null = null;
/** a message the app sets; `more`: a link after the text (it carries no title, so hovering it keeps the message up) */
interface Pinned { tag: string; text: string; more?: { label: string; run: () => void } }
/** messages set by the app (the armed track, a sandbox patch) by key; the first set shows while nothing is hovered */
const pinned = new Map<string, Pinned>();
/** the pinned message on show, so going back to it leaves its link in place */
let showing: Pinned | null = null;
/** the open patch's offer (offerStatus), shown in its own place whatever the rest shows */
let offer: Pinned | null = null;

/** `text` into `el`, with a link button `more` after it */
function fill(el: HTMLElement, text: string, more?: Pinned['more']): void {
  el.textContent = text;
  if (!more) return;
  const a = document.createElement('button');
  a.type = 'button';
  a.className = 'sl-more';
  a.textContent = more.label;
  a.onclick = more.run;
  el.append(' ', a);
}

function show(tag: string, text: string, idle = false, more?: Pinned['more']): void {
  if (!tagEl || !textEl) return;
  tagEl.textContent = tag;
  fill(textEl, text, more);
  textEl.classList.toggle('idle', idle);
  showing = null;
}

function rest(): void {
  const first = [...pinned.values()][0];
  if (first && first === showing) return;
  if (first) show(first.tag, first.text, false, first.more);
  // (the offer stands for the idle hint: nothing to point at while the line offers something)
  else show('', offer ? '' : IDLE, true);
  showing = first ?? null;
}

function showOffer(): void {
  if (!offerEl) return;
  offerEl.hidden = !offer;
  if (offer) fill(offerEl, offer.text, offer.more);
  else offerEl.replaceChildren();
}

/** the help an element carries, or null: data-help, a title, an SVG element's <title> child */
export function helpOf(el: Element): { tag: string; text: string } | null {
  const h = el.closest<HTMLElement>('[data-help]');
  if (h) return { tag: h.dataset.helpTag ?? '', text: h.dataset.help! };
  const svgTitle = el instanceof SVGElement ? el.querySelector(':scope > title')?.textContent : null;
  const titled = svgTitle ? null : el.closest<HTMLElement | SVGElement>('[title]');
  const raw = svgTitle ?? titled?.getAttribute('title');
  if (!raw) return null;
  if (svgTitle && el.matches('.cable, .cable-hit')) return { tag: 'Cable', text: raw };
  const m = /^([A-Z0-9][^:.]{0,23}): (.+)$/s.exec(raw);
  return m ? { tag: m[1], text: m[2] } : { tag: '', text: raw };
}

/** fill the status line from now on: `el` holds the tag, the text and the offer (the budget sits after them) */
export function initStatusline(el: HTMLElement): void {
  tagEl = el.querySelector('.sl-tag');
  textEl = el.querySelector('.sl-text');
  offerEl = el.querySelector('.sl-offer');
  showing = null;
  rest();
  showOffer();
  document.addEventListener('pointerover', (e) => {
    const h = e.target instanceof Element ? helpOf(e.target) : null;
    if (h) show(h.tag, h.text);
    else rest();
  });
  document.addEventListener('pointerleave', rest);
}

/** a message to show while nothing is hovered, under a key ('arm' before 'budget'); null takes it away */
export function pinStatus(msg: Pinned | null, key = 'budget'): void {
  if (msg) pinned.set(key, msg);
  else pinned.delete(key);
  const order = ['arm', 'budget'];
  const sorted = [...pinned].sort(([a], [b]) => order.indexOf(a) - order.indexOf(b));
  pinned.clear();
  for (const [k, v] of sorted) pinned.set(k, v);
  rest();
}

/** the open patch's catch-up offer (owner 2026-12-02, Q14, Q19: "uses an older <instrument> · Update instrument",
 *  "Can become … · Convert") in its own place after the text, beside whatever the line shows; null takes it away */
export function offerStatus(msg: Omit<Pinned, 'tag'> | null): void {
  offer = msg && { tag: '', ...msg };
  showOffer();
  if (!pinned.size) { showing = null; rest(); }
}
