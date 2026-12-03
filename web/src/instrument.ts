// SPDX-License-Identifier: GPL-3.0-only
// Instrument identity and versions (docs/ledger/vocabulary.md "Instrument identity", "Instrument version", "Version map";
// docs/ledger/patches-and-presets.md D-1650 to D-1657). A preset belongs to an instrument identity that outlives the
// instrument's versions, and to the version it was made on: its structure fingerprint (structure.ts, the FX drawer left
// out). On that version it loads exactly; on another it loads by translation (translate), walking the identity's lineage
// graph: the factory engines' released structures with their maps (preset-lineage.json, preset-migrations.json, D-865),
// the archived Community originals ("Monolith D v1.13", D-1247) as versions of their factory instrument, the drawer Drive's
// and Overdrive's cards before and with their dc row (D-1127, effectLineages), and the user's own structural edits, each
// recorded with an exact map (recordEdit). Without a path, rows are matched by name
// (row-match.ts) and values rescaled where a row's range changed; rows a preset does not know take their init value.
// Factory versions come with the app; the user's versions, forks and the identities of other structures are kept in
// localStorage `matryoshka.instruments`. The FM-1 knows none of it: it matches presets by exact structure.
import LINEAGE from './preset-lineage.json';
import { descendants, insertAssembly, parentOf, rowTargets, toDef, type AssemblyDef, type AssemblyInst } from './assembly';
import { archivedOriginals } from './community-factory';
import type { Preset } from './device-presets';
import { instIsEngine } from './engines';
import { dcEffectForms } from './fx-drawer';
import { DC_PARAM, dcValueOf, defWithDcRow } from './fx-dc';
import { drawerFooter, drawerPresetInfo } from './fx-preset-format';
import { DEFS } from './modules';
import { topOf, validInstrumentId, type ParamDef, type Patch } from './patch';
import { migrateValues, PRESET_MIGRATIONS, type MigrationOp } from './preset-migrate';
import { matchRows, nameCopy, type LineageRow, type NameRow } from './row-match';
import { defStructure, defStructureAndOrder, drawerPresetStructure, rowOrder, structureOf } from './structure';

/** `f:<engine>` a factory instrument (its key in preset-lineage.json); `s:<structure>` one first seen as that structure;
 *  `u:<random>` a fork ("Save as new instrument") */
export type InstrumentId = string;
/** an instrument's own structure fingerprint (8 hex digits) */
export type VersionId = string;

/** one card row of a version, in canonical row order: its target(s) as `type#id.param` (several joined by `+`), its
 *  label, its range, the value it takes when a preset does not know it, its place on the card */
export interface RowSpec { target: string; label: string; min: number; max: number; init: number; card: number }

export interface Version {
  structure: VersionId;
  /** its place in the identity's list, from 1 */
  n: number;
  /** what the editor shows: the release that first shipped it ("v1.13"); the user's own version of a factory instrument
   *  "edit <k>" (its k-th); another identity's `v<n>` */
  tag: string;
  kind: 'factory' | 'community' | 'user';
  /** the identity's newest version (a factory instrument's: today's factory structure) */
  current: boolean;
  /** its rows, when known */
  rows?: RowSpec[];
}

export interface Instrument {
  id: InstrumentId;
  name: string;
  kind: 'factory' | 'user';
  versions: Version[];
  forkOf?: { id: InstrumentId; version: VersionId };
}

/** a row a translation names: of the source (dropped) or of the target (defaulted, rescaled) */
export interface RowNote { row: number; label: string }

export interface Translation {
  values: number[];
  /** the source's rows no row of the target took */
  dropped: RowNote[];
  /** the target's rows that took their init value */
  defaulted: RowNote[];
  /** the target's rows whose value was rescaled or converted (a range or a meaning changed) */
  rescaled: RowNote[];
  how: 'same' | 'map' | 'names';
}

/** a structural edit recorded: the instrument, the version it was and the one it is now, the rows it dropped and added */
export interface EditRecord { instrument: InstrumentId; from: VersionId; to: VersionId; dropped: RowNote[]; added: RowNote[] }

/** a stored row: target, label, min, max, init, card place */
type StoredRow = [string, string, number, number, number, number];
interface StoredVersion {
  structure: VersionId;
  rows?: StoredRow[];
  /** the version it was made from by a structural edit, its row count and the exact map (one op per row of this one) */
  from?: VersionId;
  n?: number;
  map?: MigrationOp[];
  at: number;
}
/** an identity as localStorage keeps it: a user identity whole, a factory one only its user versions */
export interface InstrumentRecord { id: InstrumentId; name: string; forkOf?: { id: InstrumentId; version: VersionId }; versions: StoredVersion[] }

const STORE = 'matryoshka.instruments';
const HEX = /^[0-9a-f]{8}$/;

// ---- the factory lineage

interface LineageEntry { structure: string; since?: string; rows: LineageRow[] }
const ENGINES = (LINEAGE as unknown as { engines: Record<string, LineageEntry[]> }).engines;
let factoryIndex: Map<string, string> | undefined;
/** each factory structure's engine */
const factoryEngine = (structure: string): string | undefined => {
  if (!factoryIndex) {
    factoryIndex = new Map();
    for (const [engine, list] of Object.entries(ENGINES)) for (const e of list) factoryIndex.set(e.structure, engine);
  }
  return factoryIndex.get(structure);
};

/** a factory engine's Init values by structure: set by device-presets.ts (the factory presets) */
let factoryInit: (structure: string) => number[] | undefined = () => undefined;
export function setFactoryInit(f: (structure: string) => number[] | undefined): void {
  factoryInit = f;
  rowsMade.clear();
}

const paramDef = (target: string): ParamDef | undefined => {
  const m = /^([^#]+)#\d+\.([^+]+)/.exec(target);
  return m ? DEFS[m[1]]?.params.find((p) => p.name === m[2]) : undefined;
};

/** a lineage row as a row spec (its init: `init`'s, else the parameter's default) */
function specOf(r: LineageRow, init: number | undefined): RowSpec {
  const pd = paramDef(r[0]);
  return { target: r[0], label: r[1], min: pd?.min ?? 0, max: pd ? topOf(pd) : 1, init: init ?? pd?.default ?? 0, card: r[2] };
}

const rowsMade = new Map<string, RowSpec[]>();
/** a factory structure's rows from the lineage */
function lineageRows(e: LineageEntry): RowSpec[] {
  let out = rowsMade.get(e.structure);
  if (!out) {
    const init = factoryInit(e.structure);
    const ok = init?.length === e.rows.length ? init : undefined;
    rowsMade.set(e.structure, (out = e.rows.map((r, k) => specOf(r, ok?.[k]))));
  }
  return out;
}

/** the engine a name is (the lineage keys some in lower case: "drift poly") */
const engineNamed = (name: string): string | undefined => Object.keys(ENGINES).find((k) => k.toLowerCase() === name.trim().toLowerCase());

/** the rows of assembly `a` of `p`, in canonical order, its structure with them: each its parameter's whole range, as a
 *  factory version's lineage rows have it (a row's `top`, the FM-1-only voices cap, is applied as a preset loads, never
 *  here: a map between the two is exact) */
export function versionRows(p: Patch, a: AssemblyInst): { structure: VersionId; rows: RowSpec[] } {
  const { structure, order } = defStructureAndOrder(toDef(p, a, true));
  const rows = order.map((i): RowSpec => {
    const r = a.params[i];
    const m = p.modules.find((x) => x.id === r.module);
    const target = rowTargets(r).map((t) => `${p.modules.find((x) => x.id === t.module)?.type}#${t.module}.${t.param}`).join('+');
    const pd = m && DEFS[m.type]?.params.find((d) => d.name === r.param);
    return { target, label: r.label || r.param, min: pd?.min ?? 0, max: pd ? topOf(pd) : 1, init: m?.params[r.param] ?? pd?.default ?? 0, card: i };
  });
  return { structure, rows };
}

interface Archived { engine: string; structure: string; release: string; rows: RowSpec[] }
let archived: Archived[] | undefined;
/** the engines of the archived Community originals, each with the factory engine of its bare name */
function archivedVersions(): Archived[] {
  if (!archived) {
    archived = [];
    for (const o of archivedOriginals()) {
      const engine = engineNamed(o.base);
      if (!engine) continue;
      const p = o.patch();
      for (const a of p.assemblies ?? []) {
        if (a.drawer || parentOf(p, a.id) || !instIsEngine(p, a)) continue;
        archived.push({ engine, release: o.release, ...versionRows(p, a) });
      }
    }
  }
  return archived;
}

// ---- the store

let cache: { raw: string | null; list: InstrumentRecord[] } = { raw: null, list: [] };
/** bumped whenever the records read change (written here or by another tab) */
let generation = 0;

const fixRow = (r: unknown): StoredRow | null =>
  Array.isArray(r) && r.length === 6 && typeof r[0] === 'string' && typeof r[1] === 'string' && r.slice(2).every((v) => typeof v === 'number' && Number.isFinite(v)) ? (r as StoredRow) : null;
const nums = (x: unknown): boolean => Array.isArray(x) && x.every((v) => typeof v === 'number' && Number.isFinite(v));
/** a stored map's op: a row index or -1, a line or a table (preset-migrate.ts) with numbers where it reads them */
function fixOp(op: unknown): MigrationOp | null {
  if (typeof op === 'number') return Number.isInteger(op) && op >= -1 ? op : null;
  if (!op || typeof op !== 'object') return null;
  if ('x' in op) return typeof op.x === 'number' && 'mul' in op && nums(op.mul) && 'add' in op && nums(op.add) ? (op as MigrationOp) : null;
  return 'rows' in op && nums(op.rows) && 'lo' in op && nums(op.lo) && 'n' in op && nums(op.n) && 'v' in op && nums(op.v) ? (op as MigrationOp) : null;
}

function fixRecord(raw: unknown): InstrumentRecord | null {
  const o = raw as Partial<InstrumentRecord> | null;
  if (!o || !validInstrumentId(o.id) || !Array.isArray(o.versions)) return null;
  const versions = o.versions.flatMap((v): StoredVersion[] => {
    if (!v || typeof v.structure !== 'string' || !HEX.test(v.structure)) return [];
    const rows = Array.isArray(v.rows) ? v.rows.map(fixRow) : undefined;
    const map = Array.isArray(v.map) ? v.map.map(fixOp) : undefined;
    const out: StoredVersion = { structure: v.structure, at: typeof v.at === 'number' ? v.at : 0 };
    if (rows && rows.every(Boolean)) out.rows = rows as StoredRow[];
    if (typeof v.from === 'string' && HEX.test(v.from) && map && map.every((x) => x !== null) && typeof v.n === 'number') Object.assign(out, { from: v.from, n: v.n, map });
    return [out];
  });
  const forkOf = o.forkOf && validInstrumentId(o.forkOf.id) && HEX.test(String(o.forkOf.version)) ? { id: o.forkOf.id, version: o.forkOf.version } : undefined;
  return { id: o.id, name: typeof o.name === 'string' ? o.name.slice(0, 40) : '', ...(forkOf ? { forkOf } : {}), versions };
}

/** the stored identity records */
export function instrumentRecords(): InstrumentRecord[] {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(STORE);
  } catch {
    // storage blocked: none
  }
  if (raw !== cache.raw) {
    let list: InstrumentRecord[] = [];
    try {
      const o = JSON.parse(raw ?? '{}') as { instruments?: unknown };
      list = Array.isArray(o.instruments) ? o.instruments.map(fixRecord).filter((r): r is InstrumentRecord => !!r) : [];
    } catch {
      list = [];
    }
    cache = { raw, list };
    generation++;
  }
  return cache.list;
}

/** the records written; false when storage is full or blocked (they stay as they were) */
function writeRecords(list: InstrumentRecord[]): boolean {
  const raw = JSON.stringify({ v: 1, instruments: list });
  try {
    localStorage.setItem(STORE, raw);
    cache = { raw, list };
    generation++;
    return true;
  } catch {
    return false;
  }
}

/** the store has been written (the Q9 migration has run) */
export const instrumentsStored = (): boolean => {
  try {
    return localStorage.getItem(STORE) !== null;
  } catch {
    return false;
  }
};

/** the store written as it is (an empty one: the Q9 migration has run) */
export const touchInstruments = (): boolean => writeRecords([...instrumentRecords()]);

/** a number that changes whenever the identity records change (a cache of translations is good while it stays) */
export const instrumentsGeneration = (): number => {
  instrumentRecords();
  return generation;
};

const recordOf = (id: InstrumentId): InstrumentRecord | undefined => instrumentRecords().find((r) => r.id === id);
const storedSpecs = (rows: StoredRow[]): RowSpec[] => rows.map(([target, label, min, max, init, card]) => ({ target, label, min, max, init, card }));
const storedRows = (rows: RowSpec[]): StoredRow[] => rows.map((r) => [r.target, r.label, r.min, r.max, r.init, r.card]);

// ---- the factory effects' versions (#1513)

/** an FX drawer effect the factory changed: its identity (`s:` its first version's structure, the identity its presets
 *  already have, D-1655), its name, its versions (oldest first, each with its rows and the release it last shipped in) and
 *  the map between them */
interface EffectLineage { id: InstrumentId; name: string; versions: { structure: VersionId; rows: RowSpec[]; release: string }[]; edge: Edge }
let fxLineages: { byId: Map<InstrumentId, EffectLineage>; byStructure: Map<VersionId, EffectLineage> } | undefined;

/** a definition's structure and rows (versionRows), in a patch of its own */
function defRows(def: AssemblyDef): { structure: VersionId; rows: RowSpec[] } {
  const p: Patch = { version: 2, name: 'scratch', modules: [], cables: [] };
  return versionRows(p, insertAssembly(p, DEFS, structuredClone(def), 0, 0));
}

/** The drawer Drive and Overdrive, each form (fx-drawer.ts dcEffectForms): the card as 1.33 and before made it, then with
 *  the dc row (fx-dc.ts, D-1125 amended). The map copies every row; the dc row takes its init, the switch as the form
 *  makes it (on in the 1.27 form, off in the 1.26 one), so a preset made before the row loads with it (Q5). */
function effectLineages(): { byId: Map<InstrumentId, EffectLineage>; byStructure: Map<VersionId, EffectLineage> } {
  if (!fxLineages) {
    const byId = new Map<InstrumentId, EffectLineage>(), byStructure = new Map<VersionId, EffectLineage>();
    for (const f of dcEffectForms()) {
      const was = defRows(f.before), now = defRows(f.def);
      const e: EffectLineage = {
        id: `s:${was.structure}`, name: f.legacy ? `${f.name} (1.26 drawer)` : f.name,
        versions: [{ ...was, release: '1.33' }, { ...now, release: '1.34' }],
        edge: { from: was.structure, to: now.structure, ops: now.rows.map((r) => was.rows.findIndex((x) => x.target === r.target)), n: was.rows.length },
      };
      byId.set(e.id, e);
      for (const v of e.versions) byStructure.set(v.structure, e);
    }
    fxLineages = { byId, byStructure };
  }
  return fxLineages;
}
const effectLineageOf = (structure: VersionId): EffectLineage | undefined => effectLineages().byStructure.get(structure);

// ---- identities and versions

/** the identity of a structure (Q9): a factory version's factory instrument, an archived Community original's factory
 *  instrument, the identity a recorded version belongs to (the newest; a fork's first version is its original's), else
 *  `s:<structure>` */
export function identityOf(structure: VersionId): InstrumentId {
  const f = factoryEngine(structure) ?? archivedVersions().find((a) => a.structure === structure)?.engine;
  if (f) return `f:${f}`;
  const fx = effectLineageOf(structure);
  if (fx) return fx.id;
  let best: { id: InstrumentId; at: number } | undefined;
  for (const r of instrumentRecords()) {
    r.versions.forEach((v, i) => {
      if (v.structure !== structure || (r.forkOf && i === 0) || (best && best.at >= v.at)) return;
      best = { id: r.id, at: v.at };
    });
  }
  return best?.id ?? `s:${structure}`;
}

/** the identity of assembly `a` of `p`: the one it was given (a fork's, or one kept across edits), else its structure's */
export const instrumentOf = (p: Patch, a: AssemblyInst): InstrumentId => (validInstrumentId(a.instrument) ? a.instrument : identityOf(structureOf(p, a)));

/** an identity's versions, oldest first: a factory instrument's released structures (an archived original's carrying its
 *  release), then the user's own; another's as recorded (one of `s:` never recorded: its structure, rows unknown) */
export function versionsOf(id: InstrumentId): Version[] {
  const rec = recordOf(id);
  const out: Omit<Version, 'n' | 'tag' | 'current'>[] = [];
  const release = new Map<string, string>();
  let factoryCount = 0;
  const fx = effectLineages().byId.get(id);
  if (fx) {
    for (const v of fx.versions) release.set(v.structure, v.release);
    out.push(...fx.versions.map((v) => ({ structure: v.structure, kind: 'factory' as const, rows: v.rows })));
    factoryCount = out.length;
  } else if (id.startsWith('f:')) {
    const engine = id.slice(2);
    const list = ENGINES[engine] ?? [];
    const arch = archivedVersions().filter((a) => a.engine === engine);
    for (const a of arch) release.set(a.structure, a.release);
    list.forEach((e) => {
      if (e.since && !release.has(e.structure)) release.set(e.structure, e.since.split('.').slice(0, 2).join('.'));
    });
    // (an original not in the lineage: before today's)
    const extra = arch.filter((a) => !list.some((e) => e.structure === a.structure)).map((a) => ({ structure: a.structure, kind: 'community' as const, rows: a.rows }));
    out.push(...list.slice(0, -1).map((e) => ({ structure: e.structure, kind: 'factory' as const, rows: lineageRows(e) })), ...extra);
    if (list.length) out.push({ structure: list[list.length - 1].structure, kind: 'factory', rows: lineageRows(list[list.length - 1]) });
    factoryCount = out.length;
  } else if (id.startsWith('s:') && !rec) out.push({ structure: id.slice(2), kind: 'user' });
  for (const v of rec?.versions ?? []) {
    if (out.some((x) => x.structure === v.structure)) continue;
    out.push({ structure: v.structure, kind: 'user', ...(v.rows ? { rows: storedSpecs(v.rows) } : {}) });
  }
  // (a factory instrument's current version is today's factory one, whatever the user made of it since)
  const current = factoryCount ? factoryCount - 1 : out.length - 1;
  let edits = 0;
  return out.map((v, i) => {
    const r = release.get(v.structure);
    const tag = r ? `v${r}` : factoryCount && v.kind === 'user' ? `edit ${++edits}` : `v${i + 1}`;
    return { ...v, n: i + 1, tag, current: i === current };
  });
}

export const versionOf = (id: InstrumentId, structure: VersionId): Version | undefined => versionsOf(id).find((v) => v.structure === structure);
export const currentVersion = (id: InstrumentId): Version | undefined => versionsOf(id).find((v) => v.current);
/** a version of `id` that a later one replaced: a factory instrument's earlier factory or Community version, a user
 *  identity's version before its newest. The user's own versions of a factory instrument are branches of it, never older
 *  (their presets are right for the patch that has them); nor is a drawer Drive's or Overdrive's card from before its dc
 *  row (effectLineages, D-1127): the patch that has it keeps it, and its presets carry over where they are listed */
export const isOlder = (id: InstrumentId, structure: VersionId): boolean => {
  const v = versionOf(id, structure);
  return !!v && !v.current && !(v.kind === 'user' && id.startsWith('f:')) && !effectLineages().byId.has(id);
};

/** the version of identity `id` an FM-1 holds for a preset made on version `made` (D-1654, D-1231: "sending it to an FM-1
 *  sends the translation for that FM-1's version"): with `onDevice`, that device's structure on the FM-1's slot or patch
 *  in question; else, sending library-wide, the identity's current version for a preset made on an older one (firmware
 *  1.33.0 with factory v28 holds today's factory versions; a user identity's FM-1 has its newest), and `made` itself for
 *  any other (the current version, or the user's own version of a factory instrument, which only the patch that has it
 *  holds) */
export const fm1Version = (id: InstrumentId, made: VersionId, onDevice?: VersionId): VersionId =>
  onDevice ?? (isOlder(id, made) ? currentVersion(id)?.structure ?? made : made);

/** an identity with its name and versions; null for one that has none */
export function instrument(id: InstrumentId): Instrument | null {
  const versions = versionsOf(id);
  if (!versions.length) return null;
  const rec = recordOf(id);
  const name = id.startsWith('f:') ? id.slice(2) : rec?.name || effectLineages().byId.get(id)?.name || `Instrument ${id.slice(2, 10)}`;
  return { id, name, kind: id.startsWith('f:') ? 'factory' : 'user', versions, ...(rec?.forkOf ? { forkOf: rec.forkOf } : {}) };
}

// ---- translation

/** an edge of the lineage graph: the map from one version to another (one op per row of `to`; `n` rows in `from`) */
interface Edge { from: VersionId; to: VersionId; ops: MigrationOp[]; n: number }

function edgesOf(id: InstrumentId): Edge[] {
  const out: Edge[] = [];
  if (id.startsWith('f:')) {
    const engine = id.slice(2);
    for (const e of ENGINES[engine] ?? []) {
      const m = PRESET_MIGRATIONS[e.structure];
      if (m && m.engine === engine) out.push({ from: e.structure, to: m.to, ops: m.rows, n: m.n });
    }
  }
  for (const v of recordOf(id)?.versions ?? []) if (v.from && v.map && v.n !== undefined) out.push({ from: v.from, to: v.structure, ops: v.map, n: v.n });
  const fx = effectLineages().byId.get(id);
  if (fx) out.push(fx.edge);
  return out;
}

/** the edges from `from` to `to`, each with the way it is walked; null when none joins them */
function pathOf(id: InstrumentId, from: VersionId, to: VersionId): { e: Edge; back: boolean }[] | null {
  const edges = edgesOf(id);
  const prev = new Map<VersionId, { e: Edge; back: boolean; at: VersionId } | null>([[from, null]]);
  const queue = [from];
  while (queue.length) {
    const at = queue.shift()!;
    if (at === to) break;
    for (const e of edges) {
      const next = e.from === at ? e.to : e.to === at ? e.from : null;
      if (next === null || prev.has(next)) continue;
      prev.set(next, { e, back: e.to === at, at });
      queue.push(next);
    }
  }
  if (!prev.has(to)) return null;
  const out: { e: Edge; back: boolean }[] = [];
  for (let s = prev.get(to); s; s = prev.get(s.at)) out.unshift({ e: s.e, back: s.back });
  return out;
}

/** a map walked backwards: each earlier row takes the row that copied it (a converted or new row: its init) */
function inverse(e: Edge): MigrationOp[] {
  const out: MigrationOp[] = Array(e.n).fill(-1);
  e.ops.forEach((op, k) => {
    if (typeof op === 'number' && op >= 0 && op < e.n && out[op] === -1) out[op] = k;
  });
  return out;
}

/** `v` from row `a`'s range to row `b`'s (logarithmic where both are; a stepped row rounded) */
function rescale(v: number, a: RowSpec, b: RowSpec): number {
  const pa = paramDef(a.target), pb = paramDef(b.target);
  const log = !!pa?.log && !!pb?.log && a.min > 0 && b.min > 0;
  const span = (x: number, r: RowSpec): number => (log ? Math.log(x / r.min) / Math.log(r.max / r.min) : (x - r.min) / (r.max - r.min));
  const f = Math.min(1, Math.max(0, a.max > a.min ? span(v, a) : 0));
  const out = log ? b.min * (b.max / b.min) ** f : b.min + f * (b.max - b.min);
  return pb && (pb.choices || pb.toggle || (pb.step ?? 0) >= 1) ? Math.round(out) : out;
}

const sameRange = (a: RowSpec, b: RowSpec): boolean => a.min === b.min && a.max === b.max;
/** a row's first target without its module id: `type.param` */
const paramKey = (r: RowSpec): string => r.target.replace(/#\d+\./, '.').split('+')[0];

interface Walk { values: number[]; src: (Set<number> | null)[]; conv: boolean[] }

/** a row as the name matching weighs it (row-match.ts nameCopy) */
function nameRow(r: RowSpec): NameRow {
  const pd = paramDef(r.target);
  return { param: paramKey(r), min: r.min, max: r.max, stepped: !!pd && (!!pd.choices || !!pd.toggle || (pd.step ?? 0) >= 1) };
}

/** one step of a translation: `ops` over the values (rows `fromRows`) give the values of rows `toRows`. A row copied is
 *  rescaled when its range changed: by an exact map only where it is the same parameter (a map that joins two others
 *  means the value as it is, D-865); by names as nameCopy says (a stepped row only onto the same parameter and choices,
 *  else the newer row's init) */
function step(w: Walk, ops: MigrationOp[], fromRows: RowSpec[] | undefined, toRows: RowSpec[] | undefined, init: number[], byName = false): Walk {
  const values = migrateValues({ engine: '', to: '', n: w.values.length, rows: ops }, w.values, init);
  const src: (Set<number> | null)[] = [], conv: boolean[] = [];
  const known = (i: number): Set<number> | null => (i >= 0 && i < w.values.length ? w.src[i] : null);
  ops.forEach((op, k) => {
    if (typeof op === 'number') {
      const s = known(op);
      const a = fromRows?.[op], b = toRows?.[k];
      const how = !s || !a || !b ? 'copy' : byName ? nameCopy(nameRow(a), nameRow(b)) : !sameRange(a, b) && paramKey(a) === paramKey(b) ? 'rescale' : 'copy';
      if (how === 'default') {
        values[k] = init[k];
        src.push(null);
        conv.push(false);
        return;
      }
      src.push(s);
      conv.push(!!s && w.conv[op]);
      if (how === 'rescale') {
        values[k] = rescale(values[k], a!, b!);
        conv[k] = true;
      }
      return;
    }
    const read = 'at' in op ? [op.x, op.by, op.plus].filter((i): i is number => i !== undefined) : 'x' in op ? [op.x, ...(op.key !== undefined ? [op.key] : [])] : op.rows;
    const sets = read.map(known);
    src.push(sets.some((s) => !s) ? null : new Set(sets.flatMap((s) => [...s!])));
    conv.push(true);
  });
  return { values, src, conv };
}

/** a version's init values (its rows', else the factory Init's) */
const initOf = (v: Version | undefined, length: number): number[] =>
  v?.rows?.map((r) => r.init) ?? factoryInit(v?.structure ?? '') ?? Array(length).fill(0);

/** the matching of `from`'s rows to `to`'s by name: the lineage matcher, then a label that is one row's on each side */
function byNames(from: RowSpec[], to: RowSpec[]): number[] {
  const asRows = (rows: RowSpec[]): LineageRow[] => rows.map((r) => [r.target, r.label, r.card]);
  const out = matchRows(asRows(from), asRows(to));
  const used = new Set(out.filter((i) => i >= 0));
  const key = (r: RowSpec): string => r.label.trim().toLowerCase();
  const once = (rows: RowSpec[], keep: (i: number) => boolean): Map<string, number> => {
    const seen = new Map<string, number>();
    rows.forEach((r, i) => { if (keep(i)) seen.set(key(r), seen.has(key(r)) ? -1 : i); });
    return seen;
  };
  const left = once(from, (i) => !used.has(i));
  const wanting = once(to, (k) => out[k] < 0);
  for (const [label, k] of wanting) {
    const i = left.get(label);
    if (k >= 0 && i !== undefined && i >= 0) out[k] = i;
  }
  return out;
}

/**
 * A preset's values made on version `from` as values of version `to` of identity `id` (default: `from`'s identity), Q4
 * and Q5: along the identity's maps where they join the two (a factory map, the user's recorded edits; walked backwards
 * too), else by matching rows by name; a row whose range changed is rescaled; a row the preset does not know takes its
 * init value; the preset's rows the version lacks are dropped. Null when it cannot be translated (no map joins them and
 * the rows of one are not known, or the values are more than `from` has rows).
 */
export function translate(values: readonly number[], from: VersionId, to: VersionId, id: InstrumentId = identityOf(from)): Translation | null {
  if (from === to) return { values: [...values], dropped: [], defaulted: [], rescaled: [], how: 'same' };
  const vs = versionsOf(id);
  const vf = vs.find((v) => v.structure === from), vt = vs.find((v) => v.structure === to);
  if (vf?.rows && values.length > vf.rows.length) return null;
  let w: Walk = { values: [...values], src: values.map((_, i) => new Set([i])), conv: values.map(() => false) };
  const path = pathOf(id, from, to);
  let how: Translation['how'] = 'map';
  if (path) {
    let at = from;
    for (const { e, back } of path) {
      const next = back ? e.from : e.to;
      const a = vs.find((v) => v.structure === at), b = vs.find((v) => v.structure === next);
      const ops = back ? inverse(e) : e.ops;
      w = step(w, ops, a?.rows, b?.rows, initOf(b, ops.length));
      at = next;
    }
  } else {
    if (!vf?.rows || !vt?.rows) return null;
    w = step(w, byNames(vf.rows, vt.rows), vf.rows, vt.rows, initOf(vt, vt.rows.length), true);
    how = 'names';
  }
  const label = (rows: RowSpec[] | undefined, i: number): string => rows?.[i]?.label ?? `row ${i + 1}`;
  const reached = new Set(w.src.flatMap((s) => (s ? [...s] : [])));
  return {
    values: w.values,
    dropped: values.map((_, i) => i).filter((i) => !reached.has(i)).map((row) => ({ row, label: label(vf?.rows, row) })),
    defaulted: w.src.map((s, row) => (s ? null : { row, label: label(vt?.rows, row) })).filter((x): x is RowNote => !!x),
    rescaled: w.conv.map((c, row) => (c && w.src[row] ? { row, label: label(vt?.rows, row) } : null)).filter((x): x is RowNote => !!x),
    how,
  };
}

/** the version a preset was made on: its structure, an FX drawer preset's (FXD1) instrument structure */
export const presetVersion = (p: Pick<Preset, 'structure' | 'values'>): VersionId => drawerPresetInfo(p)?.baseStructure ?? p.structure;

/** a preset's identity: the one it was saved with, else its version's */
export const presetInstrument = (p: Pick<Preset, 'structure' | 'values' | 'instrument'>): InstrumentId => (validInstrumentId(p.instrument) ? p.instrument : identityOf(presetVersion(p)));

/** an FX drawer effect made on an older version of its factory effect (effectLineages: a Drive or an Overdrive from
 *  before the dc row, #1513) */
function olderEffect(structure: VersionId): EffectLineage | undefined {
  const e = effectLineageOf(structure);
  return e && e.versions[e.versions.length - 1].structure !== structure ? e : undefined;
}

/** FX drawer preset `preset` (FXD1) holds a copy (Preset.fx) of an effect made on an older version of its factory effect
 *  (olderEffect), other than those of structures `keep` (the drawer it loads into holds them as they are) */
export const olderEffects = (preset: Preset, keep: ReadonlySet<VersionId> = new Set()): boolean =>
  !!drawerPresetInfo(preset) && !!preset.fx?.some((f) => !keep.has(f.structure) && !!olderEffect(f.structure));

/** the release a preset's first older effect was made in ("v1.33"), when it has one (olderEffects) */
export function olderEffectsTag(preset: Preset): string | undefined {
  for (const f of preset.fx ?? []) {
    const e = olderEffect(f.structure);
    if (e) return `v${e.versions.find((v) => v.structure === f.structure)!.release}`;
  }
  return undefined;
}

/** FX drawer preset `preset` with each effect made on an older version of its factory effect (olderEffect, but those of
 *  structures `keep`) as its current version: the copy given the dc row (fx-dc.ts defWithDcRow) and its values
 *  translated (translate, along the effect's map), the dc row at the switch the copy has (as a card made before the row
 *  plays, D-1125); the instrument's rows and footer as they are. Null when it has none, or no copies to tell its effects */
function currentEffects(preset: Preset, keep: ReadonlySet<VersionId>): { preset: Preset; defaulted: RowNote[] } | null {
  const info = drawerPresetInfo(preset), fx = preset.fx;
  if (!info || !fx || fx.length !== info.count || !olderEffects(preset, keep)) return null;
  const n = preset.values.length;
  let at = n - 4 - fx.reduce((k, e) => k + 1 + e.def.params.length, 0);
  if (at < 0) return null;
  const values = preset.values.slice(0, at), defaulted: RowNote[] = [];
  const effects = fx.map((f) => {
    const own = preset.values.slice(at, at + 1 + f.def.params.length), start = at;
    at += own.length;
    const e = keep.has(f.structure) ? undefined : olderEffect(f.structure);
    const to = e?.versions[e.versions.length - 1].structure;
    const def = e && defWithDcRow(f.def);
    const t = def && to && defStructure(def) === to ? translate(own.slice(1), f.structure, to, e.id) : null;
    if (!t || !def || !to) {
      values.push(...own);
      return f;
    }
    const order = defStructureAndOrder(def).order;
    for (const d of t.defaulted) {
      if (def.params[order[d.row]]?.param === DC_PARAM) t.values[d.row] = dcValueOf(f.def);
      defaulted.push({ row: start + 1 + d.row, label: `${f.name} ${d.label}` });
    }
    values.push(own[0], ...t.values);
    return { ...f, structure: to, def };
  });
  values.push(...preset.values.slice(n - 4));
  return { preset: { ...preset, structure: drawerPresetStructure(info.baseStructure, effects.map((f) => f.structure)), values, fx: effects }, defaulted };
}

/**
 * Preset `preset` as one of version `to` (translate): an FX drawer preset's instrument rows translated, each of its effects
 * made on an older version of its factory effect as its current one (currentEffects, but those of structures `keep`), the
 * others as they are, its footer and structure those of `to` (null when its effects are not known: one from an FM-1). The
 * preset's other fields stay.
 */
export function translatePreset(preset: Preset, to: VersionId, id: InstrumentId = presetInstrument(preset), keep: ReadonlySet<VersionId> = new Set()): (Translation & { preset: Preset }) | null {
  const info = drawerPresetInfo(preset);
  if (!info) {
    const t = translate(preset.values, preset.structure, to, id);
    return t && { ...t, preset: { ...preset, structure: to, values: t.values } };
  }
  const fx = currentEffects(preset, keep);
  const src = fx?.preset ?? preset, defaulted = fx?.defaulted ?? [];
  if (info.baseStructure === to) return { values: [...src.values], dropped: [], defaulted, rescaled: [], how: fx ? 'map' : 'same', preset: src };
  if (!src.fx || src.fx.length !== info.count) return null;
  const n = src.values.length;
  const base = n - 4 - src.fx.reduce((k, e) => k + 1 + e.def.params.length, 0);
  if (base < 0) return null;
  const t = translate(src.values.slice(0, base), info.baseStructure, to, id);
  if (!t) return null;
  const values = [...t.values, ...src.values.slice(base, n - 4), ...drawerFooter(to, info.count)];
  return { ...t, defaulted: [...t.defaulted, ...defaulted], preset: { ...src, structure: drawerPresetStructure(to, src.fx.map((e) => e.structure)), values } };
}

// ---- recording

/** a version's rows recorded for identity `id` (no map): kept when it is not one of its factory versions and not known */
function learn(list: InstrumentRecord[], id: InstrumentId, name: string, structure: VersionId, rows: RowSpec[], at: number): InstrumentRecord {
  let rec = list.find((r) => r.id === id);
  if (!rec) list.push((rec = { id, name, versions: [] }));
  const known = versionOf(id, structure);
  const v = rec.versions.find((x) => x.structure === structure);
  if (v && !v.rows) v.rows = storedRows(rows);
  else if (!v && known?.kind !== 'factory' && known?.kind !== 'community') rec.versions.push({ structure, rows: storedRows(rows), at });
  return rec;
}

/** record the rows of assembly `a`'s version under its identity (or `id`), when not known already (Q9: an instrument
 *  first seen is versioned from then on) */
export function learnVersion(p: Patch, a: AssemblyInst, id: InstrumentId = instrumentOf(p, a)): void {
  const { structure, rows } = versionRows(p, a);
  const known = versionOf(id, structure);
  if (known?.rows && (known.kind !== 'user' || recordOf(id))) return;
  const list = instrumentRecords().map((r) => ({ ...r, versions: [...r.versions] }));
  learn(list, id, a.name, structure, rows, Date.now());
  writeRecords(list);
}

/** the instruments of a patch that keep presets: an assembly that is not an FX drawer, on the canvas or in a drawer */
const keepsPresets = (p: Patch, a: AssemblyInst): boolean => !a.drawer && (!parentOf(p, a.id) || !!parentOf(p, a.id)?.drawer);

/** what an edit could change of assembly `a`'s structure, cheaply: its modules' types, its rows' targets, its nesting and
 *  its modules' cables (equal: its structure did not change) */
function shapeOf(p: Patch, a: AssemblyInst): string {
  const asms = [a, ...descendants(p, a, true)];
  const mods = new Set(asms.flatMap((x) => x.modules));
  return JSON.stringify([
    [...mods].sort((x, y) => x - y).map((id) => `${id}:${p.modules.find((m) => m.id === id)?.type}`),
    asms.map((x) => [x.id, x.children ?? [], x.params.map((r) => rowTargets(r).map((t) => `${t.module}.${t.param}`).join('+'))]),
    p.cables.filter((c) => mods.has(c.from.module) && mods.has(c.to.module)).map((c) => `${c.from.module}.${c.from.port}>${c.to.module}.${c.to.port}`).sort(),
  ]);
}

/**
 * Assembly `asmId`'s structural edit from `before` to `after` (Q3, Q4): when its structure changed, the new structure is
 * recorded as a new version of its identity (the one `before` gives it), with the exact map: a row of the new version
 * takes the value of the row of the same module and parameter (renamed or moved rows too), a row added takes its init
 * value (the value it has now), a row removed is dropped. `after`'s assembly is given the identity (AssemblyInst.instrument),
 * so it sticks. Null when its structure did not change (or the assembly is in only one of the two).
 */
export function recordEdit(before: Patch, after: Patch, asmId: number): EditRecord | null {
  const a0 = before.assemblies?.find((x) => x.id === asmId), a1 = after.assemblies?.find((x) => x.id === asmId);
  if (!a0 || !a1 || a0.drawer || a1.drawer) return null;
  const was = versionRows(before, a0), now = versionRows(after, a1);
  if (was.structure === now.structure) return null;
  const id = instrumentOf(before, a0);
  // (onto one of its factory versions, as Update instrument swaps one in: no version of the user's to record)
  const known = versionOf(id, now.structure)?.kind;
  if (known === 'factory' || known === 'community') {
    a1.instrument = id;
    return null;
  }
  const old = rowOrder(before, a0), cur = rowOrder(after, a1);
  const map = cur.map((r) => old.findIndex((o) => o.module === r.module && o.param === r.param));
  const at = Date.now();
  const list = instrumentRecords().map((r) => ({ ...r, versions: [...r.versions] }));
  const rec = learn(list, id, a0.name, was.structure, was.rows, at);
  const v = rec.versions.find((x) => x.structure === now.structure);
  if (!edgesOf(id).some((e) => e.from === was.structure && e.to === now.structure)) {
    const entry: StoredVersion = { structure: now.structure, rows: storedRows(now.rows), from: was.structure, n: was.rows.length, map, at };
    if (v && !v.from) Object.assign(v, entry);
    else if (!v || v.from !== was.structure) rec.versions.push(entry);
  }
  writeRecords(list);
  a1.instrument = id;
  const used = new Set(map);
  return {
    instrument: id, from: was.structure, to: now.structure,
    dropped: was.rows.map((r, row) => ({ row, label: r.label })).filter((x) => !used.has(x.row)),
    added: map.map((i, row) => (i < 0 ? { row, label: now.rows[row].label } : null)).filter((x): x is RowNote => !!x),
  };
}

/** every structural edit of the instruments of a patch from `before` to `after` (the editor's undo step calls it) */
export function recordEdits(before: Patch, after: Patch): EditRecord[] {
  const out: EditRecord[] = [];
  for (const a of after.assemblies ?? []) {
    if (!keepsPresets(after, a)) continue;
    const b = before.assemblies?.find((x) => x.id === a.id);
    if (!b || shapeOf(before, b) === shapeOf(after, a)) continue;
    const r = recordEdit(before, after, a.id);
    if (r) out.push(r);
  }
  return out;
}

/** a new identity for a fork of version `version` of `id` named `name` (Q21): its first version is that one, with its
 *  rows. Its id */
export function forkRecord(id: InstrumentId, version: VersionId, name: string, rows?: RowSpec[]): InstrumentId {
  const fork = `u:${Date.now().toString(36)}${Math.floor(Math.random() * 36 ** 4).toString(36).padStart(4, '0')}`;
  const known = rows ?? versionOf(id, version)?.rows;
  writeRecords([...instrumentRecords(), { id: fork, name: name.trim().slice(0, 40), forkOf: { id, version }, versions: [{ structure: version, ...(known ? { rows: storedRows(known) } : {}), at: Date.now() }] }]);
  return fork;
}

/** take a fork's record out again (its Undo) */
export function forgetRecord(id: InstrumentId): void {
  writeRecords(instrumentRecords().filter((r) => r.id !== id));
}

/** the records of these identities (every one without `ids`), for a library file */
export const exportInstruments = (ids?: readonly InstrumentId[]): InstrumentRecord[] => instrumentRecords().filter((r) => !ids || ids.includes(r.id));

/** records from a library file merged into this browser's: an identity's versions it lacks are added. How many records
 *  were new or grew */
export function importInstruments(raw: unknown): number {
  if (!Array.isArray(raw)) return 0;
  const list = instrumentRecords().map((r) => ({ ...r, versions: [...r.versions] }));
  let n = 0;
  for (const x of raw.map(fixRecord)) {
    if (!x) continue;
    const have = list.find((r) => r.id === x.id);
    if (!have) { list.push(x); n++; continue; }
    const add = x.versions.filter((v) => !have.versions.some((h) => h.structure === v.structure && h.from === v.from));
    if (add.length) { have.versions.push(...add); n++; }
  }
  if (n) writeRecords(list);
  return n;
}
