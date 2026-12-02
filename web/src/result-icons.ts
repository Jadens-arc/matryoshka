// SPDX-License-Identifier: GPL-3.0-only
// The icons beside the name of a Mutate, Generate or Randomize result (owner 2026-12-02, N5, N8): Font Awesome Free solid
// `seedling` for Mutate and Generate, solid `dice-three` for Randomize. Inline SVG, one text line high, in the text's
// colour; never an emoji. Font Awesome Free 6.7.2 by @fontawesome, https://fontawesome.com, icons under CC BY 4.0
// (https://fontawesome.com/license/free); credited on the About card.

/** what made a result: Mutate or Generate ('mutate', Generate being several Mutates, D-987), or Randomize */
export type Grown = 'mutate' | 'randomize';

const ICONS: Record<Grown, { viewBox: string; d: string; title: string }> = {
  mutate: {
    viewBox: '0 0 512 512',
    d: 'M512 32c0 113.6-84.6 207.5-194.2 222c-7.1-53.4-30.6-101.6-65.3-139.3C290.8 46.3 364 0 448 0l32 0c17.7 0 32 14.3 32 32zM0 96C0 78.3 14.3 64 32 64l32 0c123.7 0 224 100.3 224 224l0 32 0 160c0 17.7-14.3 32-32 32s-32-14.3-32-32l0-160C100.3 320 0 219.7 0 96z',
    title: 'Grown by Mutate or Generate: saving it asks for a name',
  },
  randomize: {
    viewBox: '0 0 448 512',
    d: 'M64 32C28.7 32 0 60.7 0 96L0 416c0 35.3 28.7 64 64 64l320 0c35.3 0 64-28.7 64-64l0-320c0-35.3-28.7-64-64-64L64 32zm64 96a32 32 0 1 1 0 64 32 32 0 1 1 0-64zm64 128a32 32 0 1 1 64 0 32 32 0 1 1 -64 0zm128 64a32 32 0 1 1 0 64 32 32 0 1 1 0-64z',
    title: 'Made by Randomize: saving it asks for a name',
  },
};

const SVG = 'http://www.w3.org/2000/svg';

/** the icon of `kind`, sized to the text around it (CSS `.result-icon`), with its meaning as hover text */
export function resultIcon(kind: Grown): SVGSVGElement {
  const i = ICONS[kind];
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', i.viewBox);
  svg.setAttribute('class', `result-icon ${kind}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', kind === 'randomize' ? 'randomized' : 'mutated');
  svg.dataset.grown = kind;
  const title = document.createElementNS(SVG, 'title');
  title.textContent = i.title;
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', i.d);
  svg.append(title, path);
  return svg;
}
