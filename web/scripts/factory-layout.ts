// SPDX-License-Identifier: GPL-3.0-only
// The factory patches' and examples' canvas as Tidy lays it out (D-1446, D-1458): a headless editor on a running dev server
// opens each, presses Tidy (the cards' real sizes and jacks are the browser's) and factory/layout.json gets where each
// top-level card went (src/factory-layout.ts applies it). The layout is the patch's FM-1 page order too, so run it after a
// factory patch or an example changes (factory-layout.test.ts says when), then the factory steps (CLAUDE.md):
//   npm run dev -- --port 5391        (another terminal; never the owner's 5173)
//   npx vite-node scripts/factory-layout.ts http://127.0.0.1:5391/
// Tidy starts from the order the cards are in, so each patch starts from the layout.json it replaces. Then the script opens
// each patch again from the layout it wrote, at a zoom where the canvas hides the cards (10 %), and presses Tidy: it fails
// unless every card stays put. So a second run writes the same file, and a patch nobody changed keeps its page order.
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { layoutCards, type FactoryLayout } from '../src/factory-layout';
import type { Patch } from '../src/patch';
import { PRESETS } from '../src/presets';

const url = process.argv[2];
if (!url) throw new Error('usage: npx vite-node scripts/factory-layout.ts <dev server url>');
type Hooks = { open: (name: string) => boolean; patchJson: () => string; zoom: (z: number) => void };
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
page.on('pageerror', (e) => console.log('page error', e.message));
const load = async (): Promise<void> => {
  await page.goto(url);
  await page.waitForFunction(() => !!(window as unknown as { __m1test?: Hooks }).__m1test, null, { timeout: 60000 });
};
/** where the patch on the canvas has its top-level cards */
const placed = async (): Promise<FactoryLayout> => {
  const p = JSON.parse(await page.evaluate(() => (window as unknown as { __m1test: Hooks }).__m1test.patchJson())) as Patch;
  const cards = layoutCards(p);
  const l: FactoryLayout = { m: {}, a: {} };
  for (const id of cards.m) { const m = p.modules.find((x) => x.id === id)!; l.m[id] = [m.x, m.y]; }
  for (const id of cards.a) { const a = p.assemblies!.find((x) => x.id === id)!; l.a[id] = [a.x, a.y]; }
  return l;
};
const open = async (name: string): Promise<void> => {
  if (!(await page.evaluate((n) => (window as unknown as { __m1test: Hooks }).__m1test.open(n), name))) throw new Error(`${name}: the editor does not list it`);
  await page.waitForTimeout(800);
};
const tidy = async (): Promise<FactoryLayout> => {
  await page.click('#tidy-btn');
  await page.waitForTimeout(400);
  return placed();
};
const same = (a: FactoryLayout, b: FactoryLayout): boolean => JSON.stringify(a) === JSON.stringify(b);

await load();
const layout: Record<string, FactoryLayout> = {};
for (const name of Object.keys(PRESETS)) {
  await open(name);
  layout[name] = await tidy();
  console.log(`${name}: ${Object.keys(layout[name].m).length} cards, ${Object.keys(layout[name].a).length} assemblies`);
}
writeFileSync(new URL('../factory/layout.json', import.meta.url), `${JSON.stringify(layout, null, 1)}\n`);

// the check: the patches open from the file just written (the dev server may take a moment to serve it), and a Tidy at 10 %
// moves nothing
const first = Object.keys(PRESETS)[0];
for (let tries = 0; ; tries++) {
  await load();
  await open(first);
  if (same(await placed(), layout[first])) break;
  if (tries === 10) throw new Error('the dev server does not serve the factory/layout.json just written');
  await page.waitForTimeout(500);
}
const moved: string[] = [];
for (const name of Object.keys(PRESETS)) {
  await open(name);
  await page.evaluate(() => (window as unknown as { __m1test: Hooks }).__m1test.zoom(0.1));
  if (!same(await tidy(), layout[name])) moved.push(name);
}
await browser.close();
if (moved.length) throw new Error(`Tidy moves cards in the layout it just wrote (the result depends on the zoom or on where the cards start): ${moved.join(', ')}`);
console.log('checked: a Tidy at 10 % keeps every card where the layout has it');
