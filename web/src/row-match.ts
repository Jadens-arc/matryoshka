// SPDX-License-Identifier: GPL-3.0-only
// Matching the card rows of two versions of an instrument by name (#627, D-865; docs/ledger/patches-and-presets.md
// D-1652): a module is known by its type and its card rows (each row's parameter and label). Modules alike in that are
// paired in card order (the order the card shows them: voice 1 with voice 1; where one version has more of a kind, the one
// of the same id first); a module left over is paired with the one of the same type and id (its rows were renamed). A row
// then maps to the row of the paired module with the same parameter. scripts/lineage-lib.ts makes the factory engines'
// automatic maps with it; instrument.ts falls back on it where no exact map joins two versions, and carries each value
// of such a match by `nameCopy`.

/** a card row: its target(s) as type#id.param (joined by + for a row that sets several), its label, its place on the card */
export type LineageRow = [target: string, label: string, card: number];

/** a row as `nameCopy` weighs it: its parameter (`type.param`), its range, and whether it is stepped (a choice, a switch
 * or a whole-number parameter) */
export interface NameRow { param: string; min: number; max: number; stepped: boolean }
/**
 * How a value carries along a match by name (D-1652): as it is where the two rows have the same range; a stepped row only
 * to the same parameter with the same choices (a position means nothing on another parameter's choices: a semitone tune
 * on an octave Selector, a wave on another wave list), else the newer row's default; a continuous row rescaled to the
 * other range, but defaulted across unipolar and bipolar ranges of different parameters (no amount 0 becoming -4).
 */
export function nameCopy(a: NameRow, b: NameRow): 'copy' | 'rescale' | 'default' {
  const same = a.min === b.min && a.max === b.max;
  if (a.stepped || b.stepped) return same && a.param === b.param ? 'copy' : 'default';
  if (same) return 'copy';
  return a.param !== b.param && (a.min < 0) !== (b.min < 0) ? 'default' : 'rescale';
}

const parseTarget = (t: string): { type: string; id: number; param: string } => {
  const m = /^([^#]+)#(\d+)\.(.+)$/.exec(t);
  if (!m) throw new Error(`a row target "${t}"`);
  return { type: m[1], id: Number(m[2]), param: m[3] };
};
/** a row's module (its first target's) and the parameters it sets, without module ids */
const rowParts = (r: LineageRow): { mod: string; type: string; id: number; params: string } => {
  const ts = r[0].split('+').map(parseTarget);
  return { mod: `${ts[0].type}#${ts[0].id}`, type: ts[0].type, id: ts[0].id, params: ts.map((t) => t.param).join('+') };
};

/** the automatic row matching: for each newer row, the older row it is (-1 none) */
export function matchRows(older: LineageRow[], newer: LineageRow[]): number[] {
  interface Mod { key: string; type: string; id: number; sig: string; card: number }
  const mods = (rows: LineageRow[]): Mod[] => {
    const by = new Map<string, { type: string; id: number; parts: string[]; card: number }>();
    for (const r of rows) {
      const p = rowParts(r);
      const m = by.get(p.mod) ?? { type: p.type, id: p.id, parts: [], card: Infinity };
      m.parts.push(`${p.params}:${r[1]}`);
      m.card = Math.min(m.card, r[2]);
      by.set(p.mod, m);
    }
    return [...by.entries()].map(([key, m]) => ({ key, type: m.type, id: m.id, sig: `${m.type}|${m.parts.sort().join('|')}`, card: m.card })).sort((a, b) => a.card - b.card);
  };
  const a = mods(older), b = mods(newer);
  const pair = new Map<string, string>();   // newer module -> older module
  const usedA = new Set<string>();
  // modules alike in type and card rows, in card order; where one structure has more of a kind than the other (a row
  // renamed into another's name), the one of the same id first
  const count = (l: Mod[], sig: string): number => l.filter((x) => x.sig === sig).length;
  for (const m of b) {
    if (count(a, m.sig) === count(b, m.sig)) continue;
    const o = a.find((x) => !usedA.has(x.key) && x.sig === m.sig && x.key === m.key);
    if (o) { pair.set(m.key, o.key); usedA.add(o.key); }
  }
  for (const m of b) {
    if (pair.has(m.key)) continue;
    const o = a.find((x) => !usedA.has(x.key) && x.sig === m.sig);
    if (o) { pair.set(m.key, o.key); usedA.add(o.key); }
  }
  // a module left over: the one of the same type and id (renamed rows)
  for (const m of b) {
    if (pair.has(m.key)) continue;
    const o = a.find((x) => !usedA.has(x.key) && x.key === m.key);
    if (o) { pair.set(m.key, o.key); usedA.add(o.key); }
  }
  const used = new Set<number>();
  return newer.map((r) => {
    const p = rowParts(r);
    const om = pair.get(p.mod);
    if (!om) return -1;
    const j = older.findIndex((x, k) => !used.has(k) && rowParts(x).mod === om && rowParts(x).params === p.params);
    if (j >= 0) used.add(j);
    return j;
  });
}
