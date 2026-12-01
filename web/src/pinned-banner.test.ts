// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
// The banner pinned at the top (D-1503): the factory sounds' offer stays until Update or Not now, whatever toasts come
// and however long it waits, and its action leaves it up for the install's progress and result.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PinnedBanner } from './pinned-banner';
import { showAction, showToast } from './toast';

const buttons = (b: PinnedBanner) => [...b.el.querySelectorAll('button')].filter((x) => !x.hidden).map((x) => x.textContent);
const press = (b: PinnedBanner, label: string) => [...b.el.querySelectorAll('button')].find((x) => !x.hidden && x.textContent === label)!.click();

describe('the pinned banner (D-1503)', () => {
  afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ''; });

  it('no toast replaces it and no timer takes it down', () => {
    vi.useFakeTimers();
    const b = new PinnedBanner();
    b.offer('Newer factory sounds (27 → 28)', 'Update', () => {});
    showAction('3 presets saved here are not on the FM-1', 'Send', () => {}, 20000);
    showToast('patch on the FM-1');
    vi.advanceTimersByTime(10 * 60_000);
    expect(b.shown).toBe(true);
    expect(b.text).toBe('Newer factory sounds (27 → 28)');
    expect(buttons(b)).toEqual(['Update', 'Not now']);
    expect(document.querySelector('.toast')).toBeNull();   // (the toasts came and went)
  });

  it('Not now takes it down and runs nothing', () => {
    const run = vi.fn();
    const b = new PinnedBanner();
    b.offer('Newer factory sounds (27 → 28)', 'Update', run);
    press(b, 'Not now');
    expect(b.shown).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });

  it('Update runs once and leaves it up for the progress, then the result with Close', () => {
    const b = new PinnedBanner();
    const run = vi.fn(() => b.say('Installing the factory sounds: 40 %', false));
    b.offer('Newer factory sounds (27 → 28)', 'Update', run);
    press(b, 'Update');
    expect(run).toHaveBeenCalledTimes(1);
    expect(b.shown).toBe(true);
    expect(buttons(b)).toEqual([]);   // (nothing to press while it installs)
    b.say('Factory sounds installed (version 28)', true);
    expect(buttons(b)).toEqual(['Close']);
    press(b, 'Close');
    expect(b.shown).toBe(false);
    expect(run).toHaveBeenCalledTimes(1);
  });
});
