// SPDX-License-Identifier: GPL-3.0-only
// The factory engines' structure lineage (#627, D-865): every structure a factory engine has had, with its card rows in
// canonical row order (src/preset-lineage.json), and from it the table that moves user presets of an earlier structure to
// today's (src/preset-migrations.json, src/preset-migrate.ts). Used by scripts/preset-lineage.ts (and gen-assemblies.ts,
// which records a changed structure as it writes the assemblies), export-defs.ts (the FM-1's copy in presets.h) and the
// tests.
//
// How rows are matched from one structure to the next (an automatic map): src/row-match.ts. The map is automatic only when
// every earlier row finds its row: today's rows that have none are new and take the engine's Init value. Otherwise
// preset-maps.ts says what happens: a hand-written map (which earlier rows feed which of today's, through a table where
// the meaning changed), or none (the presets of that structure stay as they are).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { rowTargets, validateAssemblyDef, type AssemblyDef } from '../src/assembly';
import { defIsEngine } from '../src/engines';
import { DEFS } from '../src/modules';
import { HAND_MAPS, type HandMap } from '../src/preset-maps';
import { kitCardDefs } from '../src/factory-presets';
import { cardSlug } from '../src/preset-cards';
import { migrateValues, type Migration, type MigrationOp } from '../src/preset-migrate';
import { matchRows, type LineageRow } from '../src/row-match';
import { defStructureAndOrder } from '../src/structure';

export interface LineageEntry {
  structure: string;
  /** the first release that shipped it (from the tags), when known */
  since?: string;
  rows: LineageRow[];
}
export interface Lineage {
  about: string;
  /** by engine name: its structures, oldest first, today's last */
  engines: Record<string, LineageEntry[]>;
}

export const LINEAGE_ABOUT = 'Every structure each factory engine has had, oldest first, today\'s last; each card row as [type#id.param, label, place on the card], in canonical row order. Written by web/scripts/preset-lineage.ts (and gen-assemblies). Do not edit: hand-written maps go in web/src/preset-maps.ts.';

const SRC = new URL('../src/', import.meta.url);
export const LINEAGE_FILE = new URL('preset-lineage.json', SRC);
export const MIGRATIONS_FILE = new URL('preset-migrations.json', SRC);

export const readLineage = (): Lineage => existsSync(LINEAGE_FILE) ? JSON.parse(readFileSync(LINEAGE_FILE, 'utf8')) as Lineage : { about: LINEAGE_ABOUT, engines: {} };

/** a definition's structure and card rows, in canonical order */
export function entryOf(def: AssemblyDef): LineageEntry {
  const { structure, order } = defStructureAndOrder(def);
  const typeOf = new Map(def.modules.map((m) => [m.id, m.type]));
  const rows = order.map((i): LineageRow => {
    const r = def.params[i];
    return [rowTargets(r).map((t) => `${typeOf.get(t.module)}#${t.module}.${t.param}`).join('+'), r.label, i];
  });
  return { structure, rows };
}

/** a factory effect with a preset card (#661) ships presets too: its structures are kept as an engine's */
const CARD_DIR = new URL('../presets/cards/', import.meta.url);
const hasCard = (def: AssemblyDef): boolean => existsSync(new URL(`${cardSlug(def.name)}.txt`, CARD_DIR));

/** the factory engines (and effects with a card) of the assembly files in a directory (today's: src/assemblies), by name */
export function factoryEngines(files: { name: string; text: string }[]): Map<string, AssemblyDef> {
  const out = new Map<string, AssemblyDef>();
  for (const f of files.filter((x) => x.name.endsWith('.json')).sort((a, b) => a.name.localeCompare(b.name))) {
    const def = validateAssemblyDef(JSON.parse(f.text), DEFS);
    if (defIsEngine(def) || hasCard(def)) out.set(def.name, def);
  }
  return out;
}
/** today's factory engines: the assembly files' (src/assemblies), then the 808 and 909 Kits' cards (their factory
 * patches', D-1053) */
export const todaysEngines = (): Map<string, AssemblyDef> => {
  const dir = new URL('assemblies/', SRC);
  const out = factoryEngines(readdirSync(dir).map((name) => ({ name, text: readFileSync(new URL(name, dir), 'utf8') })));
  for (const def of kitCardDefs()) out.set(def.name, def);
  return out;
};

/** a step from one structure to the next: for each of the newer's rows, how it gets its value from the older's */
type StepOp = { k: 'copy'; i: number } | { k: 'init' } | { k: 'table'; rows: number[]; lo: number[]; n: number[]; v: number[] }
  | { k: 'line'; x: number; key?: number; lo: number; mul: number[]; add: number[]; min: number; max: number }
  | { k: 'curve'; x: number; at: number[]; v: number[]; by?: number; plus?: number };
export interface Step { ops: StepOp[]; dropped: string[]; how: 'auto' | 'hand' | 'none'; why?: string }

/** the step from one structure to the next: a hand-written map if preset-maps.ts has one, else the automatic one when it
 * keeps every earlier row; null when neither (a structure change with no decision yet) */
export function stepOf(engine: string, older: LineageEntry, newer: LineageEntry, hands: HandMap[] = HAND_MAPS): Step | null {
  const hand = hands.find((h) => h.engine === engine && h.from === older.structure && h.to === newer.structure);
  if (hand && 'none' in hand) return { ops: [], dropped: [], how: 'none', why: hand.none };
  const auto = matchRows(older.rows, newer.rows);
  const ops: StepOp[] = auto.map((i) => (i >= 0 ? { k: 'copy', i } : { k: 'init' }));
  if (hand) {
    const oldAt = (t: string): number => {
      const i = older.rows.findIndex((r) => r[0] === t);
      if (i < 0) throw new Error(`preset-maps.ts: ${engine} ${older.structure} has no row ${t}`);
      return i;
    };
    for (const [t, how] of Object.entries(hand.rows)) {
      const k = newer.rows.findIndex((r) => r[0] === t);
      if (k < 0) throw new Error(`preset-maps.ts: ${engine} ${newer.structure} has no row ${t}`);
      if (how === 'init') ops[k] = { k: 'init' };
      else if ('from' in how) ops[k] = { k: 'copy', i: oldAt(how.from) };
      else if ('line' in how) {
        if (!how.mul.length || how.mul.length !== how.add.length || (how.key === undefined && how.mul.length !== 1)) throw new Error(`preset-maps.ts: ${engine} ${t}: a line's sizes`);
        const q = (v: number): number => Math.round(v * 65536);   // (Q16, as the FM-1 computes it)
        ops[k] = { k: 'line', x: oldAt(how.line), ...(how.key !== undefined ? { key: oldAt(how.key) } : {}), lo: how.lo ?? 0, mul: how.mul.map(q), add: how.add.map(q), min: q(how.min), max: q(how.max) };
      } else if ('curve' in how) {
        if (how.at.length < 2 || how.at.length !== how.v.length || how.at.some((a, i) => i > 0 && a < how.at[i - 1])) throw new Error(`preset-maps.ts: ${engine} ${t}: a curve's points`);
        ops[k] = { k: 'curve', x: oldAt(how.curve), at: how.at, v: how.v, ...(how.by !== undefined ? { by: oldAt(how.by) } : {}), ...(how.plus !== undefined ? { plus: oldAt(how.plus) } : {}) };
      } else if ('value' in how) ops[k] = { k: 'table', rows: [], lo: [], n: [], v: [how.value] };   // (a table of no rows: one value)
      else {
        const size = how.n.reduce((x, y) => x * y, 1);
        if (how.table.length !== how.lo.length || how.table.length !== how.n.length || how.v.length !== size || how.table.length > 2) throw new Error(`preset-maps.ts: ${engine} ${t}: a table's sizes`);
        ops[k] = { k: 'table', rows: how.table.map(oldAt), lo: how.lo, n: how.n, v: how.v };
      }
    }
  }
  const read = new Set<number>();
  for (const op of ops) {
    if (op.k === 'copy') read.add(op.i);
    else if (op.k === 'table') op.rows.forEach((i) => read.add(i));
    else if (op.k === 'line') [op.x, ...(op.key !== undefined ? [op.key] : [])].forEach((i) => read.add(i));
    else if (op.k === 'curve') [op.x, op.by, op.plus].forEach((i) => i !== undefined && read.add(i));
  }
  const dropped = older.rows.filter((_, i) => !read.has(i)).map((r) => `${r[0]} "${r[1]}"`);
  if (!hand && dropped.length) return null;
  return { ops, dropped, how: hand ? 'hand' : 'auto', why: hand && 'why' in hand ? hand.why : undefined };
}

/** a step after another: the earlier rows each of the last structure's rows reads (null: a table, a line or a curve over
 * a row the first step made in a way they cannot follow, which no map needs). A line, a table or a curve over rows that
 * took their Init take the newer Init (a row a structure added has no earlier value to move: Verona Drum 1's drum 2 FM
 * FREQ, #866). A line or a one-row table over a row the first step made through a curve: that curve, its values moved by
 * the line or looked up in the table */
function compose(first: StepOp[], then: StepOp[]): StepOp[] | null {
  const out: StepOp[] = [];
  const lineAt = (op: Extract<StepOp, { k: 'line' }>, v: number): number => Math.min(op.max, Math.max(op.min, Math.round(v * 65536) * op.mul[0] / 65536 + op.add[0])) / 65536;
  for (const op of then) {
    if (op.k === 'init') out.push(op);
    else if (op.k === 'copy') out.push(first[op.i]);
    else if (op.k === 'line' || op.k === 'curve') {
      // (a keyed line whose key the first step set to one value: that value's line, unkeyed)
      const k0 = op.k === 'line' && op.key !== undefined ? first[op.key] : undefined;
      const place = k0?.k === 'table' && !k0.rows.length && op.k === 'line' ? Math.min(op.mul.length - 1, Math.max(0, Math.round(k0.v[0]) - op.lo)) : -1;
      const o: StepOp = place >= 0 && op.k === 'line' ? { ...op, key: undefined, lo: 0, mul: [op.mul[place]], add: [op.add[place]] } : op;
      const x = first[o.x], key = o.k === 'line' && o.key !== undefined ? first[o.key] : undefined;
      const by = o.k === 'curve' && o.by !== undefined ? first[o.by] : undefined, plus = o.k === 'curve' && o.plus !== undefined ? first[o.plus] : undefined;
      // (a curve times or plus a row, before or after: only over rows kept as they were)
      const plain = !(x.k === 'curve' && (x.by !== undefined || x.plus !== undefined)) && !by && !plus;
      if (x.k === 'init' && plain && (o.k === 'curve' || o.key === undefined)) out.push(x);
      else if (plain && x.k === 'table' && !x.rows.length && o.k === 'line' && o.key === undefined) out.push({ ...x, v: [lineAt(o, x.v[0])] });
      else if (plain && x.k === 'table' && !x.rows.length && o.k === 'curve') out.push({ ...x, v: migrateValues({ engine: '', to: '', n: 1, rows: [{ x: 0, at: o.at, v: o.v }] }, x.v, [0]) });
      else if (plain && x.k === 'curve' && o.k === 'line' && o.key === undefined) out.push({ ...x, v: x.v.map((v) => lineAt(o, v)) });
      else if (x.k !== 'copy' || [key, by, plus].some((r) => r && r.k !== 'copy')) return null;
      else if (o.k === 'curve') out.push({ ...o, x: x.i, ...(by?.k === 'copy' ? { by: by.i } : {}), ...(plus?.k === 'copy' ? { plus: plus.i } : {}) });
      else out.push({ ...o, x: x.i, ...(key && key.k === 'copy' ? { key: key.i } : {}) });
    } else {
      const rows = op.rows.map((i) => first[i]);
      const one = rows.length === 1 ? rows[0] : undefined;
      const place = (v: number): number => op.v[Math.min(op.n[0] - 1, Math.max(0, Math.round(v) - op.lo[0]))];
      if (!rows.length) out.push(op);
      else if (rows.every((r) => r.k === 'init')) out.push({ k: 'init' });
      else if (one?.k === 'curve' && one.by === undefined && one.plus === undefined) out.push({ ...one, v: one.v.map(place) });
      else if (one?.k === 'table' && !one.rows.length) out.push({ ...one, v: [place(one.v[0])] });
      else if (rows.some((r) => r.k !== 'copy')) return null;
      else out.push({ ...op, rows: rows.map((r) => (r as { i: number }).i) });
    }
  }
  return out;
}

export interface Problem { engine: string; from: string; to: string; message: string }

/** the migrations of every earlier structure that moves, oldest first within each engine; and the structure changes no
 * map covers (each one fails the tests until preset-maps.ts has a map or a none for it) */
export function migrationsOf(lineage: Lineage, hands: HandMap[] = HAND_MAPS): { migrations: Record<string, Migration>; steps: { engine: string; from: string; to: string; step: Step }[]; problems: Problem[] } {
  const migrations: Record<string, Migration> = {};
  const steps: { engine: string; from: string; to: string; step: Step }[] = [];
  const problems: Problem[] = [];
  for (const [engine, list] of Object.entries(lineage.engines).sort(([a], [b]) => a.localeCompare(b))) {
    const st: (Step | null)[] = [];
    for (let i = 0; i + 1 < list.length; i++) {
      const s = stepOf(engine, list[i], list[i + 1], hands);
      st.push(s);
      if (s) steps.push({ engine, from: list[i].structure, to: list[i + 1].structure, step: s });
      else problems.push({ engine, from: list[i].structure, to: list[i + 1].structure, message: `${engine}: its structure ${list[i].structure} became ${list[i + 1].structure} and ${list[i].rows.length - matchRows(list[i].rows, list[i + 1].rows).filter((x) => x >= 0).length} of its rows have no row in the new one: write a map or a none in web/src/preset-maps.ts` });
    }
    const today = list[list.length - 1];
    for (let i = 0; i + 1 < list.length; i++) {
      let ops: StepOp[] | null = null;
      for (let j = i; j + 1 < list.length; j++) {
        const s = st[j];
        if (!s || s.how === 'none') { ops = null; break; }
        ops = ops ? compose(ops, s.ops) : s.ops;
        if (!ops) { problems.push({ engine, from: list[i].structure, to: today.structure, message: `${engine}: a table in the map from ${list[j].structure} reads a row that ${list[i].structure} does not keep as it was` }); break; }
      }
      if (!ops) continue;
      if (migrations[list[i].structure]) throw new Error(`the structure ${list[i].structure} is in two engines' lineage`);
      migrations[list[i].structure] = {
        engine, to: today.structure, n: list[i].rows.length,
        rows: ops.map((op): MigrationOp => (op.k === 'copy' ? op.i : op.k === 'init' ? -1 : op.k === 'line'
          ? { x: op.x, ...(op.key !== undefined ? { key: op.key, lo: op.lo } : {}), mul: op.mul, add: op.add, min: op.min, max: op.max }
          : op.k === 'curve' ? { x: op.x, at: op.at, v: op.v, ...(op.by !== undefined ? { by: op.by } : {}), ...(op.plus !== undefined ? { plus: op.plus } : {}) }
          : { rows: op.rows, lo: op.lo, n: op.n, v: op.v })),
      };
    }
  }
  return { migrations, steps, problems };
}

/** today's lineage: each factory engine's structure today added as its newest entry where it changed (an entry that no
 * release shipped, `released` false, is replaced rather than kept); an engine new today starts one */
export function recordToday(lineage: Lineage, engines: Map<string, AssemblyDef>, released: (structure: string) => boolean): { lineage: Lineage; changed: string[] } {
  const out: Lineage = { about: LINEAGE_ABOUT, engines: { ...lineage.engines } };
  const changed: string[] = [];
  for (const [name, def] of engines) {
    const now = entryOf(def);
    const list = [...(out.engines[name] ?? [])];
    const head = list[list.length - 1];
    if (head && head.structure === now.structure && JSON.stringify(head.rows) === JSON.stringify(now.rows)) continue;
    if (head && head.structure !== now.structure && !head.since && !released(head.structure)) list.pop();   // (never shipped)
    let since: string | undefined;
    if (list.length && list[list.length - 1].structure === now.structure) since = list.pop()!.since;   // (the same structure: its labels, ids or card places moved, or an unshipped change undone)
    list.push(since ? { ...now, since } : now);
    out.engines[name] = list;
    changed.push(name);
  }
  return { lineage: out, changed };
}

/** the lineage as its file holds it: one row a line */
export function lineageText(l: Lineage): string {
  const eng = Object.entries(l.engines).sort(([a], [b]) => a.localeCompare(b)).map(([name, list]) => `    ${JSON.stringify(name)}: [\n${list.map((e) => `      {"structure": ${JSON.stringify(e.structure)}, ${e.since ? `"since": ${JSON.stringify(e.since)}, ` : ''}"rows": [\n${e.rows.map((r) => `        ${JSON.stringify(r)}`).join(',\n')}\n      ]}`).join(',\n')}\n    ]`);
  return `{\n  "about": ${JSON.stringify(l.about)},\n  "engines": {\n${eng.join(',\n')}\n  }\n}\n`;
}
export const migrationsText = (m: Record<string, Migration>): string =>
  `{\n${Object.entries(m).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n')}\n}\n`;

const ROOT = new URL('../../', import.meta.url).pathname;
const git = (...a: string[]): string => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 << 20, stdio: ['ignore', 'pipe', 'ignore'] });

/** the first release whose firmware has factory presets for a structure (so user presets of it may exist), as "1.2.0";
 * undefined when none has; null without git or the tags (a checkout without them: nothing is known) */
export function firstRelease(): (structure: string) => string | undefined | null {
  let tags: string[] = [];
  try { tags = git('tag', '-l', 'v*').split('\n').filter((t) => /^v\d+\.\d+\.\d+$/.test(t)); } catch { return () => null; }
  if (!tags.length) return () => null;
  const key = (t: string): number[] => t.slice(1).split('.').map(Number);
  const seen = new Map<string, string | undefined>();
  return (s) => {
    if (!seen.has(s)) {
      let hits: string[] = [];
      try { hits = git('grep', '-l', '-F', `{0x${s}u, "`, ...tags, '--', 'firmware/src/presets.h').split('\n').filter(Boolean).map((l) => l.split(':')[0]); } catch { hits = []; }
      hits.sort((a, b) => { const x = key(a), y = key(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; });
      seen.set(s, hits[0]?.slice(1));
    }
    return seen.get(s);
  };
}

/** each entry some release shipped gets that first release as its `since` where it has none (its Version.tag in
 * instrument.ts) */
export function fillSince(lineage: Lineage, first: (structure: string) => string | undefined | null): Lineage {
  const engines = Object.fromEntries(Object.entries(lineage.engines).map(([name, list]) => [name, list.map((e) => {
    const since = e.since ?? first(e.structure) ?? undefined;
    return since ? { structure: e.structure, since, rows: e.rows } : e;
  })]));
  return { ...lineage, engines };
}

/** record today's structures in the lineage file and write the migrations (gen-assemblies, preset-lineage.ts) */
export function updateLineage(): { lineage: Lineage; changed: string[] } & ReturnType<typeof migrationsOf> {
  const first = firstRelease();
  const today = recordToday(readLineage(), todaysEngines(), (s) => first(s) !== undefined);
  const lineage = fillSince(today.lineage, first);
  writeFileSync(LINEAGE_FILE, lineageText(lineage));
  const m = migrationsOf(lineage);
  writeFileSync(MIGRATIONS_FILE, migrationsText(m.migrations));
  return { lineage, changed: today.changed, ...m };
}
