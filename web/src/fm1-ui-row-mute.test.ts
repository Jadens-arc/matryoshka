// SPDX-License-Identifier: GPL-3.0-only
// The emulated panel and a drum track's row mutes (#1510): its row_mute import (after each mute on its SEQ page) reaches
// the page with the track's mute and its words, and rowMutes (the FM-1's MUTE_NOW rows) goes into fm1w_row_mutes, when
// the wasm has it. A fake instance stands for the wasm here (fm1-ui.test.ts drives the real one).
import { afterEach, expect, it, vi } from 'vitest';
import { Fm1Ui } from './fm1-ui';

afterEach(() => { vi.restoreAllMocks(); });

async function ui(exports: Record<string, unknown>, ev: Parameters<typeof Fm1Ui.create>[1]) {
  let env: Record<string, (...a: number[]) => void> = {};
  vi.spyOn(WebAssembly, 'instantiate').mockImplementation((async (_b: unknown, imports: { fm1: typeof env }) => {
    env = imports.fm1;
    return { instance: { exports: { memory: new WebAssembly.Memory({ initial: 1 }), ...exports } } };
  }) as unknown as typeof WebAssembly.instantiate);
  const u = await Fm1Ui.create(new Uint8Array(), ev);
  return { u, env };
}

it('row_mute after a mute: the page hears the track, its mute and the words (as u32)', async () => {
  const got: [number, boolean, number[]][] = [];
  const { env } = await ui({}, { rowMutes: (m, on, rows) => got.push([m, on, rows]) });
  env.mute(3, 1);
  env.row_mute(3, 1 << 4, 0, -1, 0);
  env.mute(5, 0);
  env.row_mute(5, 0, 0, 0, 0);
  expect(got).toEqual([[3, true, [16, 0, 0xffffffff, 0]], [5, false, [0, 0, 0, 0]]]);
});

it('rowMutes: into fm1w_row_mutes, nothing from a wasm without it', async () => {
  const fn = vi.fn();
  const { u } = await ui({ fm1w_row_mutes: fn }, {});
  u.rowMutes(2, [1, 2, 0x80000000, 4]);
  expect(fn).toHaveBeenCalledWith(2, 1, 2, 0x80000000, 4);
  const { u: old } = await ui({}, {});
  expect(() => old.rowMutes(2, [1, 0, 0, 0])).not.toThrow();
});
