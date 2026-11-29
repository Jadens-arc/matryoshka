# The CPU estimate refitted on the 1.31 candidate's own build, test rig, 2026-11-29

The CPU estimate ([D-365](../ledger/engine.md#D-365)) was fitted on 2026-11-28 to the rig's surveys of main at `d8054921` ([that record](2026-11-28-rig-survey.md)). The same surveys on #1434 (the factory key path Main → Harmonizer → Steps → Arp, on today's main) read up to 2.6 points over the estimate less its 1-point margin ([D-1123](../ledger/engine.md#D-1123)), so the estimate no longer read the rig plus that point: the 1.14 bank's Scrounge 40.3 % against 38.7 %, Expander S at four voices 52.2 % against 51.0 %. This record surveys that build, the one 1.31 will ship, and refits the estimate's factors on it.

## Why the same patches read higher: code placement

Most of the rise is not added work. A bisect from `d8054921` to today's main on the same patch bytes (the rig and the emulator's instruction count, 30 installs) found one real regression, the VEL TO LEVEL check that ran for every module copy (fixed in #1435, [D-1460](../ledger/engine.md#D-1460)). The rest follows where the linker puts the code in flash: every build lays it out differently, and the instruction cache then costs a patch more or less. A build of `d8054921` with 1.5 KB of dead code added, the same instructions run, read up to 1.5 points higher on single patches (+0.59 on average). So between two builds the same patch can move by about 1.5 points with no change to what it computes. The fit below is on the shipping build's own layout.

## Build and method

- **Firmware:** #1434 rebased on main at `bdae1314` (with #1435), commit `540cf761b`, CI run 46240542445 (`matryoshka.fwsc` sha256 `4a10d810…`). It was installed on the rig (USB 0x01140000, its mark and serial checked) with `tools/fm1_install.py --rig`, with that commit's factory region (version 26, set 016bfb), after the boot check (`emu:boot`, [D-123](../ledger/releases.md#D-123)) passed on the same bytes: 49 checks, 0 failed.
- **Load** (`tools/rig_cpu_survey.py DIR`): 0, 1, 4 and 8 held keys, 2 seconds each, transport stopped and running. Worst steady is the largest lower median of a phase's samples after the first, as a share of the 2,901 µs half-block. Nothing dropped: no voice shed, no overload and no late half in any phase.
- **The four sets, as on 2026-11-28:** the 22 patches of the 1.14 bank (`web/src/cpu-survey-factory-1.14.json`); its poly patches at more voices (Oracle V and Cassia 1 at 5, Algo Four at 8, Expander S at 6, Hera 3 at 5 and 6); #1434's 21 factory patches with every stage of the master FX bus on; its six poly factory patches at several voice counts, as shipped and with every stage on.
- **The refit:** `web/scripts/cpu-rig-fit.ts` on the new files, frozen in `web/scripts/cpu-costs.ts` `RIG`; then `npm run cpu-costs` and `npm run export-defs`. The scale (195.8 cycles/µs, 270 µs a block) stays frozen.

## What changed since 2026-11-28

Worst steady %, the median rise over stopped and running: the 1.14 bank, the same patch bytes, +1.05 points (from −3.4, the 909 Kit running, to +3.8, Cassia 1 running); its poly patches at more voices +0.9; the factory bank with every stage on +1.0; the poly patches +1.1 (the most, Expander S at four voices, +3.4). The patches #1434 changed move only their key path, so this is the firmware, mostly its layout.

## The refit

- **Engine factors:** Monolith D 0.75 → 0.85, Scrounge 0.75 → 0.83, Shush 101 1.04 → 1.10, Wanderer 1.04 → 1.11, Silver Box 0.95 → 1.00, Sallen 20 0.96 → 1.00, 909 Kit 0.74 → 0.68, Vernon 100 0.59 → 0.64, Oracle V 0.64 → 0.60, the rest within 0.04. The factors now run from 0.42 to 1.11.
- **Own time a block (`blockUs`):** Algo Four 80 → 192 µs, Cassia 1 183 → 320, Expander S 218 → 277, Hera 255 → 337, Io 4 433 → 478, Oracle V 163 → 284. The voice factors fell a little (Algo Four 0.52 → 0.49, Oracle V 0.64 → 0.60): the rig's rise from one voice to the next is unchanged, its floor is higher.
- **The FX bus factor:** 0.57 → 0.53 (rise residual 46 µs rms over 21 pairs).
- **Result:** every target reads at least the rig plus the margin's point. The 1.14 bank reads 1.1 to 4.4 points over the rig (Hera 3), the factory bank with every stage on 1.1 to 11.8 (808 Kit, as before), the poly patches 1.0 to 4.7 (Io 4 at three voices with every stage on). `web/src/cpu.test.ts` holds the estimate to the new files with its tolerances and margin unchanged (the rig plus 1 point, to 6 points over it for the 1.14 bank and 4 for the poly patches). It no longer takes Algo Four from the 2026-11-28 velocity survey: this survey plays the patch with its velocity row.
- **Over 100 %:** no factory patch and no Library example, as shipped or with every stage on. The highest is the 808 Kit with every stage on, 88.9 % (88.8 % before); then Expander S with every stage on, 86.8 %, and Algo Four with every stage on, 82.8 %. None reads 95 % or more.

## The refit's own firmware

The commit changes two numbers the firmware's scheduler reads (`DEF_TCOST` in `firmware/src/defs.h`: one module type 52 → 51, a bypassed module 19 → 18). They come from `npm run cpu-costs`, which #1435's change to `engine.c` needed; the refit itself does not move them. The commit's firmware (CI run 46243552037, `matryoshka.fwsc` sha256 `4c5091c5…`) differs from the surveyed one in two bytes: the table entry and one instruction's immediate of the same width. Every section and every symbol sits at the same address with the same size, so the code layout is the surveyed one.

The 11 closest and highest targets were measured again on those bytes (boot check 49 of 49 first, the same install). They read within the rig's session-to-session spread, −1.3 to +0.7 points, except Scrounge with every stage on, +4.1 stopped and +2.8 running: the survey session read it 3.4 points under 2026-11-28, and this one is back at that level. Three read 0.1 to 0.2 points over the first session, at the estimate's exact edge (Algo Four at six voices, Hera 6 at five, Monolith D, all with every stage on). So the fit takes the most of both sessions (`cpu-survey-2026-11-29-rig-final-recheck*.json`), and every target reads at least that plus the margin's point. The table: rig stopped / running; the last column is the estimate less the final build's worst plus 1 point.

| Patch | Rig survey build | Rig final build | Estimate after | Over rig+1 |
|---|---|---|---|---|
| 808 Kit fx | 75.0 / 77.1 | 75.2 / 77.0 | 88.9 | +10.8 |
| Algo Four v6 fx | 67.0 / 69.2 | 66.8 / 69.4 | 70.4 | +0.0 |
| Algo Four v8 fx | 79.1 / 81.3 | 79.8 / 81.3 | 82.8 | +0.5 |
| Cassia 1 v5 fx | 77.3 / 78.3 | 76.3 / 77.0 | 80.1 | +2.0 |
| Expander S fx | 82.5 / 83.7 | 82.3 / 83.9 | 86.8 | +1.9 |
| Expander S v8 fx | 82.6 / 83.5 | 82.5 / 83.4 | 86.8 | +2.4 |
| Hera 6 v5 fx | 70.0 / 71.6 | 70.3 / 71.8 | 72.8 | +0.0 |
| Monolith D fx | 40.2 / 42.5 | 40.2 / 42.6 | 43.7 | +0.1 |
| Oracle V v5 fx | 78.5 / 79.5 | 78.2 / 79.7 | 80.8 | +0.1 |
| Scrounge | 65.7 / 68.5 | 69.8 / 71.3 | 75.8 | +3.5 |
| Scrounge 114 | 33.6 / 40.3 | 33.4 / 39.6 | 41.4 | +0.8 |

## The patches on the rig

Rig: stopped / running. Estimate before: the branch's table after the rebase (the 2026-11-28 fit); "(under)" where it read under the rig plus the margin's point. Estimate after: the refit.

### The 1.14 bank (as it shipped)

| Patch | Rig 11-28 | Rig 11-29 | Estimate before | Estimate after |
|---|---|---|---|---|
| 8 Lire | 34.6 / 36.6 | 35.9 / 37.4 | 38.3 (under) | 39.7 |
| 808 Kit | 46.0 / 51.7 | 47.4 / 52.4 | 53.1 (under) | 53.6 |
| 909 Kit | 22.9 / 30.4 | 24.0 / 27.0 | 31.6 | 30.2 |
| Algo Four | 40.3 / 41.6 | 40.7 / 43.6 | 44.9 | 47.1 |
| Briefcase 3 | 39.7 / 41.3 | 40.0 / 41.3 | 42.6 | 42.9 |
| Canvas | 45.1 / 46.2 | 46.1 / 47.4 | 48.3 (under) | 49.6 |
| Cassia 1 | 57.2 / 57.6 | 58.8 / 61.4 | 60.2 (under) | 62.6 |
| Elvira 2 | 25.9 / 28.5 | 26.0 / 28.3 | 29.8 | 29.8 |
| Expander S | 43.0 / 43.8 | 43.2 / 45.2 | 46.0 (under) | 48.1 |
| Hera 3 | 46.9 / 48.4 | 47.2 / 50.2 | 52.9 | 54.6 |
| Io 4 | 48.9 / 50.9 | 50.4 / 52.4 | 53.4 | 55.5 |
| Meridian 8 | 30.9 / 36.9 | 32.1 / 37.7 | 37.9 (under) | 38.9 |
| Monolith D | 31.2 / 33.2 | 33.5 / 35.0 | 34.6 (under) | 36.5 |
| Oracle V | 55.7 / 57.2 | 56.6 / 58.5 | 60.9 | 62.5 |
| Perun 4 | 31.9 / 37.3 | 32.4 / 36.5 | 38.5 | 37.9 |
| Sallen 20 | 42.4 / 44.3 | 43.5 / 45.4 | 45.7 (under) | 46.7 |
| Scrounge | 32.7 / 37.6 | 33.6 / 40.3 | 38.7 (under) | 41.4 |
| Silver Box | 25.2 / 27.6 | 26.0 / 27.9 | 28.7 (under) | 29.0 |
| Spokes 6 | 38.7 / 45.1 | 38.5 / 43.8 | 46.3 | 45.1 |
| Vernon 100 | 35.1 / 37.3 | 36.2 / 38.9 | 39.1 (under) | 40.9 |
| Verona Drum 1 | 41.0 / 44.7 | 40.3 / 43.0 | 46.0 | 44.4 |
| Wanderer | 38.3 / 41.2 | 40.6 / 43.1 | 42.6 (under) | 44.2 |

### The 1.14 bank's poly patches at more voices

| Patch | Rig 11-28 | Rig 11-29 | Estimate before | Estimate after |
|---|---|---|---|---|
| Algo Four 8 | 64.2 / 66.6 | 64.5 / 67.1 | 70.0 | 70.7 |
| Cassia 1 5 | 64.2 / 67.0 | 65.3 / 67.2 | 69.7 | 71.6 |
| Expander S 6 | 60.9 / 61.6 | 61.9 / 63.7 | 63.8 (under) | 66.2 |
| Hera 3 5 | 59.6 / 61.3 | 60.5 / 61.5 | 64.7 | 65.9 |
| Hera 3 6 | 65.0 / 66.3 | 66.0 / 67.8 | 70.4 | 71.4 |
| Oracle V 5 | 64.2 / 67.9 | 65.1 / 67.8 | 70.5 | 71.5 |

### Today's factory bank, every stage on

| Patch | Rig 11-28 | Rig 11-29 | Estimate before | Estimate after |
|---|---|---|---|---|
| 8 Lire | 43.7 / 47.6 | 45.5 / 49.1 | 48.6 (under) | 50.6 |
| 808 Kit fx | 73.3 / 76.5 | 75.0 / 77.1 | 88.8 | 88.9 |
| 909 Kit fx | 74.3 / 76.0 | 75.8 / 76.8 | 83.7 | 78.0 |
| Algo Four fx | 77.8 / 78.6 | 79.2 / 81.2 | 82.9 | 82.8 |
| Briefcase 3 fx | 52.8 / 54.0 | 53.2 / 55.2 | 56.5 | 56.6 |
| Canvas fx | 46.5 / 47.5 | 48.3 / 48.9 | 48.9 (under) | 50.1 |
| Cassia 1 fx | 75.7 / 76.5 | 76.2 / 78.8 | 78.8 (under) | 80.1 |
| Elvira 2 | 74.2 / 77.1 | 74.4 / 77.1 | 78.9 | 78.9 |
| Expander S fx | 81.4 / 83.4 | 82.5 / 83.7 | 85.0 | 86.8 |
| Hera 6 fx | 73.6 / 75.5 | 74.1 / 75.5 | 77.7 | 78.1 |
| Io 4 fx | 57.8 / 59.7 | 59.6 / 59.4 | 61.6 | 62.9 |
| Meridian 8 | 50.3 / 54.9 | 51.3 / 55.6 | 58.7 | 60.5 |
| Monolith D fx | 39.0 / 40.9 | 40.2 / 42.5 | 41.9 (under) | 43.7 |
| Oracle V fx | 78.1 / 79.5 | 78.7 / 79.7 | 80.6 (under) | 80.8 |
| Sallen 20 fx | 51.5 / 53.1 | 53.3 / 54.7 | 55.2 (under) | 55.9 |
| Scrounge | 69.1 / 70.6 | 65.7 / 68.5 | 72.1 | 75.8 |
| Shush 101 fx | 43.1 / 45.2 | 44.1 / 45.6 | 46.1 (under) | 46.8 |
| Silver Box fx | 33.6 / 34.4 | 33.4 / 34.8 | 36.4 | 36.5 |
| Vernon 100 fx | 45.7 / 47.5 | 46.6 / 49.0 | 48.8 (under) | 50.3 |
| Verona Drum 1 | 54.4 / 56.3 | 55.7 / 57.2 | 65.4 | 62.8 |
| Wanderer fx | 49.8 / 52.5 | 52.0 / 53.1 | 53.3 (under) | 54.7 |

### The poly factory patches by voices

| Patch | Rig 11-28 | Rig 11-29 | Estimate before | Estimate after |
|---|---|---|---|---|
| Algo Four v4 | 41.7 / 43.4 | 42.8 / 46.3 | 47.1 (under) | 49.1 |
| Algo Four v4 fx | 51.5 / 52.7 | 52.4 / 54.3 | 56.8 | 58.1 |
| Algo Four v6 | 53.6 / 56.2 | 55.0 / 56.9 | 60.1 | 61.4 |
| Algo Four v6 fx | 65.6 / 67.5 | 67.0 / 69.2 | 69.8 (under) | 70.4 |
| Algo Four v8 | 65.6 / 67.3 | 67.9 / 69.5 | 73.2 | 73.7 |
| Algo Four v8 fx | 77.8 / 78.8 | 79.1 / 81.3 | 82.9 | 82.8 |
| Cassia 1 v3 | 50.5 / 52.3 | 51.9 / 53.7 | 54.0 (under) | 56.8 |
| Cassia 1 v3 fx | 57.4 / 59.4 | 58.5 / 59.3 | 61.0 | 63.2 |
| Cassia 1 v4 | 58.9 / 60.6 | 60.5 / 62.6 | 61.9 (under) | 64.3 |
| Cassia 1 v4 fx | 66.8 / 67.1 | 68.1 / 69.9 | 69.1 (under) | 70.9 |
| Cassia 1 v5 | 68.5 / 69.4 | 69.6 / 71.8 | 71.4 (under) | 73.2 |
| Cassia 1 v5 fx | 75.5 / 77.2 | 77.3 / 78.3 | 78.8 (under) | 80.1 |
| Expander S v3 | 42.3 / 43.9 | 43.5 / 45.1 | 45.8 (under) | 47.9 |
| Expander S v3 fx | 51.6 / 53.1 | 51.7 / 52.6 | 54.8 | 56.1 |
| Expander S v4 | 48.8 / 50.0 | 52.2 / 52.1 | 51.0 (under) | 53.2 |
| Expander S v4 fx | 56.3 / 57.6 | 56.4 / 58.3 | 60.0 | 61.4 |
| Expander S v5 | 56.0 / 56.5 | 55.9 / 57.5 | 58.7 | 61.0 |
| Expander S v5 fx | 64.3 / 65.4 | 64.7 / 66.5 | 67.2 (under) | 68.7 |
| Expander S v6 | 61.2 / 62.4 | 61.7 / 63.6 | 63.6 (under) | 66.0 |
| Expander S v6 fx | 70.0 / 70.7 | 70.4 / 71.0 | 72.3 | 73.9 |
| Expander S v7 | 68.0 / 68.6 | 68.9 / 71.0 | 71.0 (under) | 73.5 |
| Expander S v7 fx | 76.3 / 78.5 | 76.5 / 79.0 | 79.3 (under) | 81.0 |
| Expander S v8 | 73.4 / 75.2 | 75.1 / 76.4 | 76.2 (under) | 78.8 |
| Expander S v8 fx | 81.9 / 83.2 | 82.6 / 83.5 | 85.0 | 86.8 |
| Hera 6 v4 | 57.7 / 58.6 | 58.7 / 59.6 | 61.2 | 62.5 |
| Hera 6 v4 fx | 63.7 / 64.8 | 64.0 / 64.8 | 65.7 (under) | 66.6 |
| Hera 6 v5 | 63.9 / 65.2 | 65.5 / 65.9 | 67.5 | 68.6 |
| Hera 6 v5 fx | 68.8 / 70.0 | 70.0 / 71.6 | 72.0 (under) | 72.8 |
| Hera 6 v6 | 70.0 / 71.2 | 70.0 / 71.5 | 73.3 | 74.1 |
| Hera 6 v6 fx | 73.9 / 75.5 | 73.5 / 74.8 | 77.7 | 78.1 |
| Io 4 v2 | 43.7 / 45.8 | 44.8 / 47.4 | 46.6 (under) | 48.4 |
| Io 4 v2 fx | 47.9 / 48.8 | 49.1 / 49.9 | 53.5 | 54.6 |
| Io 4 v3 | 48.1 / 49.2 | 48.6 / 50.0 | 51.4 | 53.3 |
| Io 4 v3 fx | 51.9 / 53.5 | 52.9 / 54.8 | 58.3 | 59.5 |
| Io 4 v4 | 50.5 / 52.0 | 52.1 / 53.3 | 54.7 | 56.6 |
| Io 4 v4 fx | 58.5 / 59.4 | 58.9 / 61.2 | 61.6 (under) | 62.9 |
| Oracle V v3 | 53.5 / 54.4 | 54.5 / 56.2 | 55.9 (under) | 57.8 |
| Oracle V v3 fx | 60.6 / 62.1 | 61.8 / 63.2 | 62.9 (under) | 64.3 |
| Oracle V v4 | 61.8 / 63.3 | 62.3 / 64.6 | 64.3 (under) | 65.6 |
| Oracle V v4 fx | 67.6 / 70.0 | 70.1 / 70.0 | 71.4 | 72.2 |
| Oracle V v5 | 68.7 / 71.7 | 70.0 / 72.6 | 73.5 (under) | 74.3 |
| Oracle V v5 fx | 77.6 / 78.7 | 78.5 / 79.5 | 80.6 | 80.8 |


## Raw data

- 1.14 bank: [stopped](cpu-survey-2026-11-29-rig-bank114.json), [running](cpu-survey-2026-11-29-rig-bank114-run.json); its poly patches at more voices: [stopped](cpu-survey-2026-11-29-rig-voices114.json), [running](cpu-survey-2026-11-29-rig-voices114-run.json).
- Today's factory bank, every stage on: [stopped](cpu-survey-2026-11-29-rig-factoryfx.json), [running](cpu-survey-2026-11-29-rig-factoryfx-run.json).
- Poly patches at several counts, as shipped and every stage on: [stopped](cpu-survey-2026-11-29-rig-poly.json), [running](cpu-survey-2026-11-29-rig-poly-run.json).
- The closest and highest again on the refit's own firmware: [stopped](cpu-survey-2026-11-29-rig-final-recheck.json), [running](cpu-survey-2026-11-29-rig-final-recheck-run.json).
