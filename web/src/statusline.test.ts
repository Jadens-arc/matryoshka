// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
// The status line's catch-up offer (statusline.ts offerStatus; owner 2026-12-02, Q14, Q19): most patches open with a
// track armed, whose words are pinned, and the offer showed only once they were gone (1.33.1 checklist, step 5). It now
// keeps a place of its own beside them, and hovering takes neither away.
import { beforeAll, describe, expect, it } from 'vitest';
import { initStatusline, offerStatus, pinStatus } from './statusline';

const line = (): HTMLElement => document.getElementById('statusline')!;
const text = (sel: string): string => line().querySelector(sel)!.textContent ?? '';
const offerShown = (): boolean => !line().querySelector<HTMLElement>('.sl-offer')!.hidden;

describe('the status line\'s catch-up offer', () => {
  beforeAll(() => {
    document.body.innerHTML = '<div id="statusline"><span class="sl-tag"></span><span class="sl-text"></span><span class="sl-offer" hidden></span></div><button id="knob" title="Cutoff: the filter\'s corner">x</button>';
    initStatusline(line());
  });

  it('shows beside the armed track\'s words, neither hiding the other, and stays while something is hovered', () => {
    let ran = 0;
    pinStatus({ tag: 'Armed: PATTERN', text: 'Main’s keys play PATTERN.' }, 'arm');
    offerStatus({ text: 'Uses an older Oracle V (v1.13)', more: { label: 'Update instrument', run: () => void ran++ } });
    expect(text('.sl-tag')).toBe('Armed: PATTERN');
    expect(text('.sl-text')).toBe('Main’s keys play PATTERN.');
    expect(offerShown()).toBe(true);
    expect(text('.sl-offer')).toBe('Uses an older Oracle V (v1.13) Update instrument');

    document.getElementById('knob')!.dispatchEvent(new Event('pointerover', { bubbles: true }));
    expect(text('.sl-tag')).toBe('Cutoff');
    expect(text('.sl-offer')).toMatch(/^Uses an older Oracle V/);
    line().querySelector<HTMLButtonElement>('.sl-offer .sl-more')!.click();
    expect(ran).toBe(1);

    document.body.dispatchEvent(new Event('pointerover', { bubbles: true }));
    expect(text('.sl-tag')).toBe('Armed: PATTERN');
  });

  it('with nothing pinned it stands for the idle hint; taken away, the hint is back', () => {
    pinStatus(null, 'arm');
    expect(text('.sl-text')).toBe('');
    expect(offerShown()).toBe(true);
    offerStatus(null);
    expect(offerShown()).toBe(false);
    expect(text('.sl-offer')).toBe('');
    expect(text('.sl-text')).toBe('Hover over anything to see what it does.');
  });
});
