// SPDX-License-Identifier: GPL-3.0-only
// How user presets carry to today's structure when a factory engine's structure changes (#627,
// docs/ledger/patches-and-presets.md D-865). preset-migrations.json (written by scripts/preset-lineage.ts from
// preset-lineage.json and preset-maps.ts) says, for each earlier structure of a factory engine, how its values become the
// values of today's structure: one entry for each of today's rows, in canonical row order. The editor keeps each preset as
// it was made and translates it as it loads (instrument.ts, D-1654), along these maps; the FM-1 moved them too up to
// firmware 1.28 and keeps them as they are from 1.29 (D-865).
import MIGRATIONS from './preset-migrations.json';

/** how one of today's rows gets its value: a number is the earlier preset's row of that index (kept as it was); -1 the
 * engine's Init value (a new row, or one the earlier preset lacks); a table reads one or two earlier rows as whole numbers
 * (rounded, then held inside lo .. lo + n - 1) and gives the value at that place (a Selector's position, say); a line and
 * a curve read one earlier row as a number */
export type MigrationOp = number | MigrationTable | MigrationLine | MigrationCurve;
export interface MigrationTable {
  /** the earlier rows read (one or two; none: one value, whatever the earlier preset) */
  rows: number[];
  /** each row's lowest whole number */
  lo: number[];
  /** how many whole numbers each row has in the table */
  n: number[];
  /** the values, the first row's place times the second's count plus the second's place */
  v: number[];
}
/** a line: one earlier row x times mul plus add, held inside min .. max, in Q16 (65536 is 1) and computed in Q16, as the
 * FM-1 up to 1.28 did, so both gave the same value. `key`: an earlier row read as a whole number picks the line
 * (place key - lo, held inside the lines) */
export interface MigrationLine {
  x: number;
  key?: number;
  lo?: number;
  mul: number[];
  add: number[];
  min: number;
  max: number;
}
/** a curve: one earlier row x through the points (at[i], v[i]), straight between them and held at the ends (`at`
 * ascending), times the earlier row `by` and plus the earlier row `plus` where it has them. It follows what no line can: a
 * time in seconds to the place of a 0..1 knob over a logarithmic range, a continuous value to the Selector position
 * nearest it (two points close together make a step), an amount that only played as far as another row let it (a
 * modulation index times its source's level), two rows that become one (a pulse width and its modulation on one knob).
 * Editor only: the FM-1 never moved presets with one (it stopped moving them at 1.29) */
export interface MigrationCurve {
  x: number;
  at: number[];
  v: number[];
  by?: number;
  plus?: number;
}
export interface Migration {
  /** the factory engine */
  engine: string;
  /** today's structure */
  to: string;
  /** how many rows the earlier structure has */
  n: number;
  /** today's rows */
  rows: MigrationOp[];
}

/** every earlier structure that moves, by fingerprint, oldest first within each engine */
export const PRESET_MIGRATIONS = MIGRATIONS as unknown as Record<string, Migration>;

/** the values of today's rows from an earlier preset's values (a shorter preset: its missing rows count as new) */
export function migrateValues(m: Migration, values: number[], init: number[]): number[] {
  const at = (i: number): number | undefined => (i >= 0 && i < values.length ? values[i] : undefined);
  return m.rows.map((op, k) => {
    if (typeof op === 'number') return at(op) ?? init[k];
    if ('at' in op) {
      const x = at(op.x), by = op.by === undefined ? 1 : at(op.by), plus = op.plus === undefined ? 0 : at(op.plus);
      if (x === undefined || by === undefined || plus === undefined) return init[k];
      const j = op.at.findIndex((a) => a >= x);
      const f = j <= 0 ? 0 : (x - op.at[j - 1]) / (op.at[j] - op.at[j - 1]);
      const v = j < 0 ? op.v[op.v.length - 1] : j === 0 ? op.v[0] : op.v[j - 1] + f * (op.v[j] - op.v[j - 1]);
      return v * by + plus;
    }
    if ('x' in op) {
      const x = at(op.x);
      const key = op.key === undefined ? 0 : at(op.key);
      if (x === undefined || key === undefined) return init[k];
      const i = op.key === undefined ? 0 : Math.min(op.mul.length - 1, Math.max(0, Math.round(key) - (op.lo ?? 0)));
      const q = Math.floor((Math.round(x * 65536) * op.mul[i]) / 65536) + op.add[i];
      return Math.min(op.max, Math.max(op.min, q)) / 65536;
    }
    let idx = 0;
    for (let j = 0; j < op.rows.length; j++) {
      const v = at(op.rows[j]);
      if (v === undefined) return init[k];
      idx = idx * op.n[j] + Math.min(op.n[j] - 1, Math.max(0, Math.round(v) - op.lo[j]));
    }
    return op.v[idx];
  });
}
