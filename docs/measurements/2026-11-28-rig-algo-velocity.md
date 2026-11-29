# Velocity for 1.31 on the test rig: Algo Four, Oracle V and Cassia 1, 2026-11-28

Issue #1397, [D-1063](../ledger/fidelity.md#D-1063). Algo Four gets a `velocity` row: a VCA on each voice's heard sum, and an Attenuverter per voice. Oracle V gets its velocity switches on and Cassia 1 its DCW velocity. This record measures what they cost on the test rig and compares that with the CPU estimate, refitted the same day ([the refit](2026-11-28-rig-survey.md)).

## Build and method

- **Firmware:** this branch's CI run 46202640398 (the velocity factory patches, factory region version 26, set 5cf9f2). `emu:boot` passed on the same bytes (49 checks, 0 failed). Then `tools/fm1_install.py --rig` put it on the rig (USB 0x01140000, mark and serial checked). `firmware/src/engine.c` is the same as main's.
- **Load** (`tools/rig_cpu_survey.py DIR`): 0, 1, 4 and 8 held keys at velocity 100, 2 seconds each, transport stopped and running. The patches come in two versions: the branch's ("after") and main's ("before", `0e37abcf`). Both ran in the same session, as shipped and with every stage of the master FX bus on, at the poly survey's voice counts. Worst steady is the largest lower median of a phase's samples after the first, as a share of the 2,902 µs half-block. Nothing dropped in any phase.

## Algo Four

Worst steady %, stopped / running; the estimate on the refitted table.

| Voices | Rig before | Rig after | Rise on the rig | Estimate before | Estimate after | Rise in the estimate |
|---|---|---|---|---|---|---|
| 4 | 41.1 / 45.5 | 43.1 / 44.5 | +2.0 / −1.0 | 45.2 | 46.3 | +1.1 |
| 4, every stage on | 51.4 / 54.2 | 52.6 / 53.8 | +1.2 / −0.4 | 55.0 | 56.0 | +1.0 |
| 6 | 54.1 / 55.3 | 54.7 / 56.5 | +0.6 / +1.2 | 57.8 | 59.3 | +1.5 |
| 6, every stage on | 65.2 / 66.7 | 66.7 / 68.3 | +1.5 / +1.6 | 67.5 | 69.0 | +1.5 |
| 8 | 65.3 / 66.6 | 67.4 / 69.1 | +2.1 / +2.5 | 70.3 | 72.3 | +2.0 |
| 8, every stage on | 77.4 / 78.6 | 79.0 / 81.6 | +1.6 / +3.0 | 80.1 | 82.1 | +2.0 |

At eight voices the row costs about 2 to 3 points on the rig, and the estimate adds 2.0. After the change the estimate still reads at least the rig at every count: from 0.5 points over its worst (eight voices with every stage on, 82.1 % against 81.6 %) to 3.2 (eight voices, 72.3 % against 69.1 %).

## Oracle V and Cassia 1

Their estimates do not change (Oracle V) or change by up to 0.5 point (Cassia 1). On the rig the two versions differ within the session's noise: Oracle V −1.8 to +0.9 points, Cassia 1 −1.1 to +2.1 (the most: four voices with every stage on, stopped).

| Patch | Rig before | Rig after | Estimate before | Estimate after |
|---|---|---|---|---|
| Oracle V, 3 | 52.9 / 55.3 | 53.3 / 55.8 | 55.1 | 55.1 |
| Oracle V, 3, every stage on | 60.8 / 63.0 | 60.8 / 62.1 | 62.1 | 62.1 |
| Oracle V, 4 | 62.1 / 63.8 | 62.1 / 63.8 | 63.4 | 63.4 |
| Oracle V, 4, every stage on | 67.6 / 70.0 | 68.0 / 69.4 | 70.6 | 70.6 |
| Oracle V, 5 | 68.9 / 72.8 | 68.5 / 71.0 | 72.7 | 72.7 |
| Oracle V, 5, every stage on | 77.6 / 79.7 | 78.0 / 80.6 | 79.8 | 79.8 |
| Cassia 1, 3 | 49.9 / 51.2 | 50.4 / 51.6 | 52.9 | 53.2 |
| Cassia 1, 3, every stage on | 57.3 / 58.7 | 57.4 / 59.6 | 59.9 | 60.1 |
| Cassia 1, 4 | 58.8 / 60.7 | 59.3 / 61.4 | 60.6 | 61.1 |
| Cassia 1, 4, every stage on | 66.8 / 67.4 | 68.9 / 68.2 | 67.8 | 68.2 |
| Cassia 1, 5 | 70.1 / 70.7 | 69.0 / 71.0 | 70.1 | 70.6 |
| Cassia 1, 5, every stage on | 75.4 / 76.2 | 76.1 / 76.5 | 77.5 | 78.0 |

## Noise between sessions

This session read some unchanged patches up to 1 point higher than the refit's session on main the same day. Main's own Oracle V at five voices, running, read 72.8 % here and 71.7 % there; Cassia 1 at four voices with every stage on 68.9 % against 67.1 %. So `web/src/cpu.test.ts` takes only Algo Four's figures from this survey, the one patch whose cost changed. Oracle V and Cassia 1 stay on the refit's survey.

## Raw data

- The branch's patches: [stopped](cpu-survey-2026-11-28-rig-velocity.json), [running](cpu-survey-2026-11-28-rig-velocity-run.json).
- Main's patches, the same session: [stopped](cpu-survey-2026-11-28-rig-velocity-main.json), [running](cpu-survey-2026-11-28-rig-velocity-main-run.json).
