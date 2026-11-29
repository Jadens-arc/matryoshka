# The CPU estimate refitted on today's firmware, test rig, 2026-11-28

The CPU estimate ([D-365](../ledger/engine.md#D-365)) was last fitted to the rig's surveys of 2026-11-19, on the 1.21 build ([the 1.21 record](2026-11-19-rig-voices-121.md)). The same surveys on today's main read up to 2.4 points over the estimate: Hera 6 at four voices with every stage on 64.8 % against 62.4 %, Algo Four at six with every stage on 67.5 % against 65.2 %. The estimate must never read under the rig, so this record surveys today's firmware again and refits the estimate's factors on it.

## Build and method

- **Firmware:** main at `d8054921`, CI run 46203249314. It was installed on the rig (USB 0x01140000, its mark and serial checked) with `tools/fm1_install.py --rig`, with that checkout's factory region (version 25, set e86d04), after the boot check (`emu:boot`, [D-123](../ledger/releases.md#D-123)) passed on the same bytes: 49 checks, 0 failed.
- **Load** (`tools/rig_cpu_survey.py DIR`): 0, 1, 4 and 8 held keys, 2 seconds each, transport stopped and running. Worst steady is the largest lower median of a phase's samples after the first, as a share of the 2,902 µs half-block. Nothing dropped: no voice shed, no overload and no late half in any phase.
- **The four sets, as on 2026-11-19:** the 22 patches of the 1.14 bank (`web/src/cpu-survey-factory-1.14.json`); its poly patches at more voices (Oracle V and Cassia 1 at 5, Algo Four at 8, Expander S at 6, Hera 3 at 5 and 6); today's 21 factory patches with every stage of the master FX bus on; today's six poly factory patches at several voice counts, as shipped and with every stage on.
- **The refit:** `web/scripts/cpu-rig-fit.ts` on the new files, frozen in `web/scripts/cpu-costs.ts` `RIG`; then `npm run cpu-costs`. The scale (195.8 cycles/µs, 270 µs a block) stays frozen.

## What changed since 2026-11-19

Worst steady %, stopped / running. The median rise:

- **The 1.14 bank, the same patch bytes:** +0.35 points (the most: Silver Box, +1.6). The firmware itself costs a little more.
- **Today's poly patches:** +0.75 points. Hera 6 rose about 2 points at every voice count and Algo Four 1.5, though neither patch changed since 2026-11-19. Oracle V rose up to 3.6 points (at four voices); its patch did change: the Prophet-5 release pedal modes and A-440 (#1146).
- **Cause** [inference, not bisected]: 24 commits changed `firmware/src/engine.c` since the 1.21 build. Among them, the ones most likely to move a poly patch's time are the cap-sized tables moved out of the fixed regions for the module cap of 254 (#1287, #1291), the FX drawer's per-instrument chains (#1239) and stereo mode (#1141). A rise that differs from engine to engine (Hera 6 about 2 points, Cassia 1 and Expander S none) looks like memory placement and cache, not added work per module.

## The refit

- **Engine factors:** Oracle V 0.58 → 0.64, Silver Box 0.88 → 0.95, Algo Four 0.50 → 0.52, Hera 0.51 → 0.52, Scrounge 0.91 → 0.75, Verona Drum 1 0.85 → 0.80, Shush 101 1.08 → 1.04, the rest within 0.03. The factors now run from 0.41 to 1.04.
- **Own time a block (`blockUs`):** Algo Four 85 → 80 µs, Cassia 1 256 → 183, Expander S 249 → 218, Hera 221 → 255, Io 4 424 → 433, Oracle V 260 → 163.
- **The FX bus factor:** 0.53 → 0.57 (rise residual 38 µs rms over 21 pairs).
- **Result:** every target reads at least the rig. The 1.14 bank reads 0 to 3.5 points over it (Hera 3), today's bank with every stage on 0 to 11.3 (808 Kit, as before), the poly patches 0 to 4.0 (Io 4 at three voices with every stage on). `web/src/cpu.test.ts` holds the estimate to the new files with its tolerances unchanged (6 points over the 1.14 bank, 4 over the poly patches).
- **Over 100 %:** no factory patch and no Library example, as shipped or with every stage on. The highest is the 808 Kit with every stage on, 87.8 % (87.1 % before).

## The patches on the rig

Rig: stopped / running. Estimate before: main's table; "(under)" where it read under the rig's worst. Estimate after: the refit.

### The 1.14 bank (as it shipped)

| Patch | Rig 11-19 | Rig 11-28 | Estimate before | Estimate after |
|---|---|---|---|---|
| 8 Lire | 33.4 / 35.9 | 34.6 / 36.6 | 38.2 | 37.3 |
| 808 Kit | 44.7 / 52.0 | 46.0 / 51.7 | 52.1 | 52.1 |
| 909 Kit | 22.3 / 29.4 | 22.9 / 30.4 | 29.9 (under) | 30.6 |
| Algo Four | 38.7 / 41.3 | 40.3 / 41.6 | 42.9 | 43.9 |
| Briefcase 3 | 39.0 / 40.8 | 39.7 / 41.3 | 41.1 (under) | 41.6 |
| Canvas | 45.4 / 46.5 | 45.1 / 46.2 | 48.2 | 47.3 |
| Cassia 1 | 56.8 / 57.8 | 57.2 / 57.6 | 60.9 | 59.1 |
| Elvira 2 | 24.6 / 28.1 | 25.9 / 28.5 | 28.6 | 28.8 |
| Expander S | 42.2 / 43.9 | 43.0 / 43.8 | 46.4 | 44.9 |
| Hera 3 | 45.4 / 47.6 | 46.9 / 48.4 | 50.1 | 51.9 |
| Io 4 | 49.2 / 51.5 | 48.9 / 50.9 | 52.6 | 52.4 |
| Meridian 8 | 30.6 / 35.4 | 30.9 / 36.9 | 36.9 | 36.9 |
| Monolith D | 30.0 / 31.9 | 31.2 / 33.2 | 32.7 (under) | 33.6 |
| Oracle V | 56.0 / 58.3 | 55.7 / 57.2 | 59.4 | 59.8 |
| Perun 4 | 31.3 / 36.9 | 31.9 / 37.3 | 37.2 (under) | 37.5 |
| Sallen 20 | 41.7 / 43.9 | 42.4 / 44.3 | 44.4 | 44.6 |
| Scrounge | 31.8 / 37.6 | 32.7 / 37.6 | 43.0 | 37.7 |
| Silver Box | 24.3 / 26.0 | 25.2 / 27.6 | 26.6 (under) | 27.7 |
| Spokes 6 | 38.2 / 45.7 | 38.7 / 45.1 | 45.7 | 45.3 |
| Vernon 100 | 34.5 / 36.3 | 35.1 / 37.3 | 37.2 (under) | 38.1 |
| Verona Drum 1 | 39.8 / 46.8 | 41.0 / 44.7 | 47.0 | 44.9 |
| Wanderer | 38.4 / 41.3 | 38.3 / 41.2 | 41.9 | 41.6 |

### Today's factory bank, every stage on

(Expander S played four voices on 2026-11-19 and plays eight now.)

| Patch | Rig 11-19 | Rig 11-28 | Estimate before | Estimate after |
|---|---|---|---|---|
| 8 Lire | 42.8 / 48.5 | 43.7 / 47.6 | 48.9 | 47.6 |
| 808 Kit fx | — | 73.3 / 76.5 | 87.1 | 87.8 |
| 909 Kit fx | — | 74.3 / 76.0 | 79.7 | 82.7 |
| Algo Four fx | 75.7 / 77.3 | 77.8 / 78.6 | 77.3 (under) | 80.1 |
| Briefcase 3 fx | 50.9 / 53.1 | 52.8 / 54.0 | 54.6 | 55.5 |
| Canvas fx | 45.9 / 48.3 | 46.5 / 47.5 | 48.7 | 47.9 |
| Cassia 1 fx | 75.0 / 76.5 | 75.7 / 76.5 | 78.3 | 77.5 |
| Elvira 2 | 75.5 / 76.8 | 74.2 / 77.1 | 77.0 (under) | 77.8 |
| Expander S fx | 55.6 / 57.4 | 81.4 / 83.4 | 85.9 | 84.2 |
| Hera 6 fx | 71.5 / 72.6 | 73.6 / 75.5 | 74.2 (under) | 76.9 |
| Io 4 fx | 57.9 / 59.6 | 57.8 / 59.7 | 60.2 | 60.8 |
| Meridian 8 | 51.9 / 57.4 | 50.3 / 54.9 | 57.6 | 57.6 |
| Monolith D fx | 38.1 / 39.5 | 39.0 / 40.9 | 39.7 (under) | 41.1 |
| Oracle V fx | 74.8 / 76.4 | 78.1 / 79.5 | 77.7 (under) | 79.8 |
| Sallen 20 fx | 50.7 / 53.2 | 51.5 / 53.1 | 53.5 | 54.1 |
| Scrounge | 63.9 / 75.5 | 69.1 / 70.6 | 78.4 | 71.1 |
| Shush 101 fx | 43.2 / 45.3 | 43.1 / 45.2 | 45.5 | 45.3 |
| Silver Box fx | 32.8 / 33.9 | 33.6 / 34.4 | 34.0 (under) | 35.6 |
| Vernon 100 fx | 44.6 / 46.3 | 45.7 / 47.5 | 46.5 (under) | 48.0 |
| Verona Drum 1 | 52.7 / 61.1 | 54.4 / 56.3 | 67.6 | 64.3 |
| Wanderer fx | 51.2 / 52.4 | 49.8 / 52.5 | 52.4 (under) | 52.5 |

### The poly factory patches by voices

| Patch | Rig 11-19 | Rig 11-28 | Estimate before | Estimate after |
|---|---|---|---|---|
| Algo Four v4 fx | 50.3 / 52.3 | 51.5 / 52.7 | 53.2 | 55.0 |
| Algo Four v4 | 40.2 / 42.7 | 41.7 / 43.4 | 44.1 | 45.2 |
| Algo Four v6 fx | 63.6 / 64.9 | 65.6 / 67.5 | 65.2 (under) | 67.5 |
| Algo Four v6 | 52.2 / 53.6 | 53.6 / 56.2 | 56.2 | 57.7 |
| Algo Four v8 fx | 75.7 / 77.2 | 77.8 / 78.8 | 77.3 (under) | 80.1 |
| Algo Four v8 | 64.1 / 66.3 | 65.6 / 67.3 | 68.2 | 70.3 |
| Cassia 1 v3 fx | 56.9 / 59.2 | 57.4 / 59.4 | 61.0 | 59.8 |
| Cassia 1 v3 | 49.9 / 51.7 | 50.5 / 52.3 | 54.6 | 52.9 |
| Cassia 1 v4 fx | 67.6 / 68.8 | 66.8 / 67.1 | 68.8 | 67.8 |
| Cassia 1 v4 | 58.8 / 61.7 | 58.9 / 60.6 | 62.2 | 60.6 |
| Cassia 1 v5 fx | 75.1 / 76.3 | 75.5 / 77.2 | 78.3 | 77.5 |
| Cassia 1 v5 | 68.3 / 70.1 | 68.5 / 69.4 | 71.6 | 70.1 |
| Expander S v3 fx | 50.5 / 51.4 | 51.6 / 53.1 | 54.7 | 54.0 |
| Expander S v3 | 42.2 / 44.4 | 42.3 / 43.9 | 46.4 | 44.9 |
| Expander S v4 fx | 55.6 / 56.7 | 56.3 / 57.6 | 60.0 | 59.2 |
| Expander S v4 | 50.4 / 51.4 | 48.8 / 50.0 | 51.9 | 50.2 |
| Expander S v5 fx | 63.0 / 65.0 | 64.3 / 65.4 | 67.5 | 66.4 |
| Expander S v5 | 55.6 / 57.2 | 56.0 / 56.5 | 59.8 | 57.9 |
| Expander S v6 fx | 68.8 / 71.1 | 70.0 / 70.7 | 72.7 | 71.5 |
| Expander S v6 | 61.1 / 62.4 | 61.2 / 62.4 | 64.9 | 62.8 |
| Expander S v7 fx | 76.4 / 77.2 | 76.3 / 78.5 | 80.0 | 78.5 |
| Expander S v7 | 67.7 / 69.1 | 68.0 / 68.6 | 72.6 | 70.2 |
| Expander S v8 fx | 81.0 / 82.7 | 81.9 / 83.2 | 85.9 | 84.2 |
| Expander S v8 | 74.1 / 75.4 | 73.4 / 75.2 | 77.9 | 75.4 |
| Hera 6 v4 fx | 60.4 / 61.7 | 63.7 / 64.8 | 62.4 (under) | 64.8 |
| Hera 6 v4 | 55.6 / 56.7 | 57.7 / 58.6 | 58.3 (under) | 60.4 |
| Hera 6 v5 fx | 66.6 / 67.3 | 68.8 / 70.0 | 68.8 (under) | 71.2 |
| Hera 6 v5 | 61.0 / 63.8 | 63.9 / 65.2 | 64.5 (under) | 66.7 |
| Hera 6 v6 fx | 71.7 / 73.4 | 73.9 / 75.5 | 74.2 (under) | 76.9 |
| Hera 6 v6 | 67.6 / 69.4 | 70.0 / 71.2 | 70.1 (under) | 72.4 |
| Io 4 v2 fx | 48.0 / 49.9 | 47.9 / 48.8 | 51.9 | 52.7 |
| Io 4 v2 | 41.9 / 45.2 | 43.7 / 45.8 | 45.7 (under) | 45.8 |
| Io 4 v3 fx | 52.1 / 54.6 | 51.9 / 53.5 | 56.8 | 57.5 |
| Io 4 v3 | 47.3 / 49.6 | 48.1 / 49.2 | 50.6 | 50.6 |
| Io 4 v4 fx | 57.6 / 58.6 | 58.5 / 59.4 | 60.2 | 60.8 |
| Io 4 v4 | 51.0 / 53.1 | 50.5 / 52.0 | 54.0 | 53.9 |
| Oracle V v3 fx | 58.4 / 60.3 | 60.6 / 62.1 | 61.7 (under) | 62.1 |
| Oracle V v3 | 50.5 / 53.0 | 53.5 / 54.4 | 55.1 | 55.1 |
| Oracle V v4 fx | 65.4 / 67.6 | 67.6 / 70.0 | 69.4 (under) | 70.6 |
| Oracle V v4 | 57.6 / 59.7 | 61.8 / 63.3 | 62.7 (under) | 63.4 |
| Oracle V v5 fx | 74.4 / 76.0 | 77.6 / 78.7 | 77.7 (under) | 79.8 |
| Oracle V v5 | 67.1 / 70.0 | 68.7 / 71.7 | 71.1 (under) | 72.7 |

## Raw data

- 1.14 bank: [stopped](cpu-survey-2026-11-28-rig-main-bank114.json), [running](cpu-survey-2026-11-28-rig-main-bank114-run.json); its poly patches at more voices: [stopped](cpu-survey-2026-11-28-rig-main-voices114.json), [running](cpu-survey-2026-11-28-rig-main-voices114-run.json).
- Today's factory bank, every stage on: [stopped](cpu-survey-2026-11-28-rig-main-factoryfx.json), [running](cpu-survey-2026-11-28-rig-main-factoryfx-run.json).
- Poly patches at several counts, as shipped and every stage on: [stopped](cpu-survey-2026-11-28-rig-main-poly.json), [running](cpu-survey-2026-11-28-rig-main-poly-run.json).
