# The CPU estimate refitted on 1.32.0's release firmware, test rig, 2026-11-30

From 1.32 the estimate ([D-365](../ledger/engine.md#D-365)) reads 2.5 points above the model, and the model is refitted only when a release's spot check reads a heavy patch above the model ([D-1123](../ledger/engine.md#D-1123), amended 2026-11-29). 1.32.0's spot check on its release firmware read two above it: Oracle V at five voices with every FX stage on, 80.0 % against the model's 79.8 %, and Cassia 1 as shipped, 73.6 % against 72.2 % (`cpu-survey-2026-11-30-rig-spot132*.json`). Both stayed under the estimate the editor shows (82.3 % and 74.7 %). This record surveys that firmware in full and refits the model on it. The owner, 2026-11-30, on unfreezing 1.32 for an editor fix with the refit included: "otherwise yes unfreeze and refreeze".

## Build and method

- **Firmware:** 1.32.0's release firmware, main at `99253c9b`, release run 46340749105 (`FM-1_7013200`, `matryoshka-1.32.0.fwsc` sha256 `5d085fcb…`), with factory content version 27 (set b749a2). The rig (USB 0x01140000, its mark checked) already ran it from the release qualification, after the boot check on those bytes; nothing was installed. `m1_link --rig info` read firmware 1.32.0 before the survey and after it.
- **Load** (`tools/rig_cpu_survey.py DIR`): 0, 1, 4 and 8 held keys, 2 seconds each, transport stopped and running. Worst steady is the largest lower median of a phase's samples after the first, as a share of the 2,901 µs half-block. Nothing dropped: no voice shed, no overload and no late half in any phase.
- **The four sets, as on 2026-11-29 ([that record](2026-11-29-rig-survey.md)):** the 22 patches of the 1.14 bank (`web/src/cpu-survey-factory-1.14.json`); its poly patches at more voices (Oracle V and Cassia 1 at 5, Algo Four at 8, Expander S at 6, Hera 3 at 5 and 6); today's 21 factory patches (version 27, with Meridian 8's new patch points) with every stage of the master FX bus on; the six poly factory patches at several voice counts, as shipped and with every stage on.
- **The refit:** `web/scripts/cpu-rig-fit.ts` on the new files and the spot check's (the most of the two sessions counts, as the 1.31 refit did with its recheck), frozen in `web/scripts/cpu-costs.ts` `RIG`; then `npm run cpu-costs` and `npm run export-defs`. The scale (195.8 cycles/µs, 270 µs a block) stays frozen. The fit script now keeps a factory patch as shipped and the same patch with every stage on as separate targets when both are read (they had merged, so the spot check's Cassia 1 as shipped was counted against the patch with every stage on).
- **The firmware is unchanged:** `DEF_TCOST` in `firmware/src/defs.h` does not move. `export-defs` writes the same `defs.h` and the same factory files, so 1.32.0's firmware and its qualification stand.

## What changed since 2026-11-29

Worst steady %, the median rise over stopped and running, against the 1.31 candidate's survey: the 1.14 bank, the same patch bytes, +0.6 points (from −3.4, Scrounge running, to +3.0, Algo Four stopped); its poly patches at more voices +1.1; the factory bank with every stage on +0.7 (to +5.0, Scrounge stopped; the 1.31 record saw the same patch swing 4 points between sessions); the poly patches +0.8 (to +2.6, Expander S at seven voices with every stage on). As in 1.31, this is mostly where the code sits in flash.

## The refit

- **Engine factors:** Monolith D 0.85 → 0.92, Elvira 2 0.83 → 0.89, Scrounge 0.83 → 0.78, Oracle V 0.60 → 0.57, Cassia 1 0.50 → 0.53, Io 4 0.42 → 0.39, the rest within 0.03. They run from 0.39 to 1.12.
- **Own time a block (`blockUs`):** Algo Four 192 → 179 µs, Cassia 1 320 → 279, Expander S 277 → 306, Hera 337 → 330, Io 4 478 → 484, Oracle V 284 → 364.
- **The FX bus factor:** 0.53 → 0.54 (rise residual 40 µs rms over 21 pairs).
- **Result:** the model reads at least the rig on every target, so the estimate reads at least the rig plus the 2.5-point margin. The 1.14 bank reads 0.0 to 4.1 points over the rig plus the margin (Hera 3), its poly patches at more voices 1.8 to 4.3, the factory bank with every stage on 0.1 to 9.8 (808 Kit), the poly patches 0.0 to 4.0. The spot check's six read at least it too: Oracle V v5 fx 83.2 % (rig 80.6 % in the survey, 80.0 % in the spot check), Cassia 1 as shipped 76.1 % (72.2 %, 73.6 %). `web/src/cpu.test.ts` holds the estimate to the new files, tolerances and margin unchanged.
- **Highest estimates:** the 808 Kit with every stage on 89.0 % (90.4 % before), Expander S with every stage on 88.7 %, Elvira 2 as shipped 85.1 % (80.4 % before: its factor follows the 1.14 bank's Elvira 2, which read 1.1 points over the old model), Algo Four with every stage on 85.1 %. None reads 95 % or more; no factory patch or Library example reads over 100 %, as shipped or with every stage on.

## The patches on the rig

Rig: stopped / running. Estimate before: main's table (the 2026-11-29 fit, with the 2.5-point margin); "(under)" where it read under the rig plus the margin. Estimate after: the refit.

### The 1.14 bank (as it shipped)

| Patch | Rig 11-29 | Rig 1.32 | Estimate before | Estimate after |
|---|---|---|---|---|
| 8 Lire | 35.9 / 37.4 | 37.5 / 38.7 | 41.2 | 41.2 |
| 808 Kit | 47.4 / 52.4 | 47.9 / 51.5 | 55.1 | 54.2 |
| 909 Kit | 24.0 / 27.0 | 24.9 / 27.7 | 31.7 | 31.9 |
| Algo Four | 40.7 / 43.6 | 43.7 / 44.7 | 48.6 | 48.7 |
| Briefcase 3 | 40.0 / 41.3 | 40.0 / 40.8 | 44.4 | 43.6 |
| Canvas | 46.1 / 47.4 | 46.7 / 47.5 | 51.1 | 52.5 |
| Cassia 1 | 58.8 / 61.4 | 60.7 / 60.7 | 64.2 | 64.9 |
| Elvira 2 | 26.0 / 28.3 | 27.5 / 29.9 | 31.3 (under) | 32.5 |
| Expander S | 43.2 / 45.2 | 45.9 / 45.4 | 49.6 | 50.3 |
| Hera 3 | 47.2 / 50.2 | 49.2 / 49.8 | 56.1 | 56.4 |
| Io 4 | 50.4 / 52.4 | 51.7 / 52.2 | 57.0 | 55.5 |
| Meridian 8 | 32.1 / 37.7 | 33.7 / 38.2 | 40.4 (under) | 40.7 |
| Monolith D | 33.5 / 35.0 | 33.5 / 35.4 | 38.0 | 39.6 |
| Oracle V | 56.6 / 58.5 | 58.5 / 59.2 | 64.0 | 64.9 |
| Perun 4 | 32.4 / 36.5 | 33.8 / 37.0 | 39.4 (under) | 39.7 |
| Sallen 20 | 43.5 / 45.4 | 44.1 / 46.0 | 48.2 (under) | 48.5 |
| Scrounge | 33.6 / 40.3 | 34.1 / 36.9 | 42.9 | 41.2 |
| Silver Box | 26.0 / 27.9 | 26.9 / 28.2 | 30.5 (under) | 30.8 |
| Spokes 6 | 38.5 / 43.8 | 40.3 / 42.6 | 46.6 | 45.3 |
| Vernon 100 | 36.2 / 38.9 | 37.2 / 38.8 | 42.4 | 41.6 |
| Verona Drum 1 | 40.3 / 43.0 | 42.0 / 43.0 | 45.9 | 45.9 |
| Wanderer | 40.6 / 43.1 | 41.9 / 43.2 | 45.7 | 45.7 |

### The 1.14 bank's poly patches at more voices

| Patch | Rig 11-29 | Rig 1.32 | Estimate before | Estimate after |
|---|---|---|---|---|
| Algo Four 8 | 64.5 / 67.1 | 66.3 / 66.8 | 72.2 | 72.8 |
| Cassia 1 5 | 65.3 / 67.2 | 68.6 / 69.5 | 73.1 | 74.4 |
| Expander S 6 | 61.9 / 63.7 | 63.7 / 63.8 | 67.7 | 68.1 |
| Hera 3 5 | 60.5 / 61.5 | 61.2 / 62.0 | 67.4 | 68.0 |
| Hera 3 6 | 66.0 / 67.8 | 67.5 / 67.6 | 72.9 | 73.6 |
| Oracle V 5 | 65.1 / 67.8 | 66.7 / 66.7 | 73.0 | 73.5 |

### The factory bank, every FX stage on

| Patch | Rig 11-29 | Rig 1.32 | Estimate before | Estimate after |
|---|---|---|---|---|
| 8 Lire | 45.5 / 49.1 | 46.4 / 47.0 | 52.1 | 52.1 |
| 808 Kit fx | 75.0 / 77.1 | 75.9 / 76.7 | 90.4 | 89.0 |
| 909 Kit fx | 75.8 / 76.8 | 76.4 / 77.1 | 79.5 (under) | 80.5 |
| Algo Four fx | 79.2 / 81.2 | 81.0 / 82.4 | 84.3 (under) | 85.1 |
| Briefcase 3 fx | 53.2 / 55.2 | 53.1 / 54.6 | 58.1 | 57.2 |
| Canvas fx | 48.3 / 48.9 | 48.6 / 50.4 | 51.6 (under) | 53.0 |
| Cassia 1 fx | 76.2 / 78.8 | 78.3 / 77.7 | 81.6 | 83.0 |
| Elvira 2 | 74.4 / 77.1 | 75.8 / 77.1 | 80.4 | 85.1 |
| Expander S fx | 82.5 / 83.7 | 84.5 / 83.4 | 88.3 | 88.7 |
| Hera 6 fx | 74.1 / 75.5 | 75.6 / 76.1 | 79.6 | 80.4 |
| Io 4 fx | 59.6 / 59.4 | 59.4 / 60.0 | 64.4 | 63.2 |
| Meridian 8 | 51.3 / 55.6 | 53.3 / 56.7 | 64.4 | 65.0 |
| Monolith D fx | 40.2 / 42.5 | 41.8 / 44.4 | 45.2 (under) | 47.1 |
| Oracle V fx | 78.7 / 79.7 | 80.2 / 80.0 | 82.3 (under) | 83.2 |
| Sallen 20 fx | 53.3 / 54.7 | 53.9 / 54.1 | 57.4 | 57.9 |
| Scrounge | 65.7 / 68.5 | 70.7 / 72.2 | 77.3 | 75.0 |
| Shush 101 fx | 44.1 / 45.6 | 44.6 / 46.2 | 48.2 (under) | 48.8 |
| Silver Box fx | 33.4 / 34.8 | 34.5 / 35.0 | 38.0 | 38.4 |
| Vernon 100 fx | 46.6 / 49.0 | 47.5 / 48.4 | 51.8 | 51.1 |
| Verona Drum 1 | 55.7 / 57.2 | 57.4 / 57.9 | 64.3 | 64.3 |
| Wanderer fx | 52.0 / 53.1 | 52.9 / 53.2 | 56.2 | 56.4 |

### The poly factory patches by voices (as shipped, and "fx" with every stage on)

| Patch | Rig 11-29 | Rig 1.32 | Estimate before | Estimate after |
|---|---|---|---|---|
| Algo Four v4 | 42.8 / 46.3 | 44.0 / 44.7 | 50.6 | 50.8 |
| Algo Four v4 fx | 52.4 / 54.3 | 53.4 / 54.4 | 59.6 | 59.9 |
| Algo Four v6 | 55.0 / 56.9 | 56.8 / 56.7 | 62.9 | 63.3 |
| Algo Four v6 fx | 67.0 / 69.2 | 67.4 / 68.3 | 71.9 | 72.5 |
| Algo Four v8 | 67.9 / 69.5 | 69.2 / 70.3 | 75.2 | 75.8 |
| Algo Four v8 fx | 79.1 / 81.3 | 81.0 / 82.6 | 84.3 (under) | 85.1 |
| Cassia 1 v3 | 51.9 / 53.7 | 53.4 / 54.0 | 58.3 | 58.7 |
| Cassia 1 v3 fx | 58.5 / 59.3 | 60.0 / 60.4 | 64.7 | 65.2 |
| Cassia 1 v4 | 60.5 / 62.6 | 62.8 / 63.9 | 65.8 (under) | 66.6 |
| Cassia 1 v4 fx | 68.1 / 69.9 | 69.8 / 69.9 | 72.4 (under) | 73.3 |
| Cassia 1 v5 | 69.6 / 71.8 | 70.9 / 72.2 | 74.7 | 76.1 |
| Cassia 1 v5 fx | 77.3 / 78.3 | 77.9 / 78.5 | 81.6 | 83.0 |
| Expander S v3 | 43.5 / 45.1 | 45.2 / 45.6 | 49.4 | 50.1 |
| Expander S v3 fx | 51.7 / 52.6 | 52.8 / 53.8 | 57.6 | 58.6 |
| Expander S v4 | 52.2 / 52.1 | 51.8 / 52.8 | 54.7 (under) | 55.3 |
| Expander S v4 fx | 56.4 / 58.3 | 58.5 / 58.7 | 62.9 | 63.8 |
| Expander S v5 | 55.9 / 57.5 | 57.3 / 58.0 | 62.5 | 63.0 |
| Expander S v5 fx | 64.7 / 66.5 | 66.0 / 66.7 | 70.2 | 70.9 |
| Expander S v6 | 61.7 / 63.6 | 64.2 / 63.8 | 67.5 | 67.9 |
| Expander S v6 fx | 70.4 / 71.0 | 72.3 / 71.9 | 75.4 | 76.0 |
| Expander S v7 | 68.9 / 71.0 | 70.1 / 70.4 | 75.0 | 75.3 |
| Expander S v7 fx | 76.5 / 79.0 | 79.1 / 79.1 | 82.5 | 83.0 |
| Expander S v8 | 75.1 / 76.4 | 75.7 / 77.0 | 80.3 | 80.5 |
| Expander S v8 fx | 82.6 / 83.5 | 83.5 / 83.4 | 88.3 | 88.7 |
| Hera 6 v4 | 58.7 / 59.6 | 58.9 / 60.6 | 64.0 | 64.5 |
| Hera 6 v4 fx | 64.0 / 64.8 | 64.3 / 66.1 | 68.1 (under) | 68.7 |
| Hera 6 v5 | 65.5 / 65.9 | 65.7 / 66.3 | 70.1 | 70.7 |
| Hera 6 v5 fx | 70.0 / 71.6 | 70.7 / 72.2 | 74.3 (under) | 75.0 |
| Hera 6 v6 | 70.0 / 71.5 | 71.4 / 72.4 | 75.6 | 76.3 |
| Hera 6 v6 fx | 73.5 / 74.8 | 75.4 / 76.4 | 79.6 | 80.4 |
| Io 4 v2 | 44.8 / 47.4 | 45.0 / 45.4 | 49.9 | 49.0 |
| Io 4 v2 fx | 49.1 / 49.9 | 50.0 / 52.0 | 56.1 | 55.5 |
| Io 4 v3 | 48.6 / 50.0 | 49.2 / 50.0 | 54.8 | 53.6 |
| Io 4 v3 fx | 52.9 / 54.8 | 53.5 / 54.8 | 61.0 | 60.0 |
| Io 4 v4 | 52.1 / 53.3 | 52.8 / 52.8 | 58.1 | 56.7 |
| Io 4 v4 fx | 58.9 / 61.2 | 59.7 / 60.7 | 64.4 | 63.2 |
| Oracle V v3 | 54.5 / 56.2 | 55.7 / 57.8 | 59.3 (under) | 60.6 |
| Oracle V v3 fx | 61.8 / 63.2 | 62.6 / 63.2 | 65.8 | 67.4 |
| Oracle V v4 | 62.3 / 64.6 | 64.5 / 65.1 | 67.1 (under) | 68.0 |
| Oracle V v4 fx | 70.1 / 70.0 | 71.2 / 71.2 | 73.7 | 75.0 |
| Oracle V v5 | 70.0 / 72.6 | 72.6 / 72.7 | 75.8 | 76.3 |
| Oracle V v5 fx | 78.5 / 79.5 | 80.1 / 80.6 | 82.3 (under) | 83.2 |

