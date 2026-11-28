// SPDX-License-Identifier: GPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** the selectors in `css` with a :has() before their last compound (before a combinator): Chrome then restyles the whole
 *  page after any change to it (D-1442) */
function hasBeforeCombinator(css: string): string[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const preludes = [...text.matchAll(/(?<=^|[{};])([^{};]*)\{/g)].map((m) => m[1].trim()).filter((p) => p && !p.startsWith('@'));
  // a prelude's selectors, split at its top-level commas
  const selectors = preludes.flatMap((p) => {
    const out: string[] = [];
    let depth = 0, from = 0;
    for (let i = 0; i < p.length; i++) {
      if (p[i] === '(') depth++;
      else if (p[i] === ')') depth--;
      else if (p[i] === ',' && depth === 0) { out.push(p.slice(from, i).trim()); from = i + 1; }
    }
    return [...out, p.slice(from).trim()];
  });
  return selectors.filter((s) => {
    // where the last compound starts: after the last combinator outside any parentheses
    let depth = 0, last = 0;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '(') depth++;
      else if (s[i] === ')') depth--;
      else if (depth === 0 && /[\s>+~]/.test(s[i])) last = i + 1;
    }
    const at = s.indexOf(':has(');
    return at >= 0 && at < last;
  });
}

describe('style sheets', () => {
  it('finds a :has() before a combinator, and passes one in the last compound', () => {
    expect(hasBeforeCombinator('body:has(.a:not([hidden])) .w { x: 1 }')).toEqual(['body:has(.a:not([hidden])) .w']);
    expect(hasBeforeCombinator('.p:has(> .d) > span { x: 1 }')).toHaveLength(1);
    expect(hasBeforeCombinator('@media (x) { .e, :is(.a, .b):has(.c) .d { x: 1 } }')).toEqual([':is(.a, .b):has(.c) .d']);
    expect(hasBeforeCombinator('.w:has(.a:not([hidden])) { x: 1 }')).toEqual([]);
    expect(hasBeforeCombinator('.s:is(:focus-visible, :has(:focus-visible)) { x: 1 }')).toEqual([]);
    expect(hasBeforeCombinator('.r:has(+ .r.w), .r.d { x: 1 }')).toEqual([]);
    expect(hasBeforeCombinator('.x :is(b, span.g:not(:has(b))) { x: 1 } /* a:has(b) c */')).toEqual([]);
  });

  it('use :has() only in a selector\u2019s last compound (D-1442)', () => {
    for (const file of readdirSync('src').filter((f) => f.endsWith('.css')))   // (vitest runs in web/)
      expect([file, hasBeforeCombinator(readFileSync(`src/${file}`, 'utf8'))]).toEqual([file, []]);
  });
});
