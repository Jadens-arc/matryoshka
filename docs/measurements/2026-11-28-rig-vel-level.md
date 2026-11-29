# Velocity to level on the test rig (2026-11-28, #1419, D-1460)

What GLO › PANEL 2/2 › VEL TO LEVEL at 100 % costs against OFF. Test rig at USB 0x01140000 (serial 415035443333360f…), the same
session for each build. Order: OFF, 100 %, OFF, 100 % (set through the test-mode panel, the global settings saved), each a
`tools/rig_cpu_survey.py` pass stopped and one with `--run`. Patches: Algo Four at 8 voices and Oracle V at 5, each as
shipped and with every master FX stage on (`fx`). Figures: the steady peak (the median of each phase's samples after the
first, the highest phase), % of the 2902 us block.

Builds (both passed `emu:boot` before they went on the rig):
- b1: CI run 46208626627 (head 8262fbd72), `vl_part` in the flash.
- b2: CI run 46210665857 (head 10907b2fd), `vl_part` from SRAM (`tools/build.py` FAST_TEXT, in batt_mark_sync's room).

## Stopped

| patch | b1 OFF | b1 100 % | b1 OFF | b1 100 % | b2 OFF | b2 100 % | b2 OFF | b2 100 % |
|---|---|---|---|---|---|---|---|---|
| Algo Four v8 fx | 77.7 | 82.0 | 78.0 | 81.7 | 77.3 | 82.2 | 78.2 | 82.0 |
| Algo Four v8 | 66.6 | 70.9 | 66.9 | 70.5 | 67.2 | 70.4 | 66.5 | 70.7 |
| Oracle V v5 fx | 79.4 | 80.6 | 79.8 | 80.1 | 80.1 | 80.6 | 80.8 | 80.5 |
| Oracle V v5 | 72.1 | 73.0 | 72.6 | 73.2 | 72.8 | 73.1 | 72.2 | 73.3 |

## Running

| patch | b1 OFF | b1 100 % | b1 OFF | b1 100 % | b2 OFF | b2 100 % | b2 OFF | b2 100 % |
|---|---|---|---|---|---|---|---|---|
| Algo Four v8 fx | 80.1 | 83.0 | 79.7 | 83.0 | 78.7 | 82.6 | 79.2 | 82.4 |
| Algo Four v8 | 68.4 | 71.7 | 68.4 | 71.8 | 68.1 | 71.8 | 68.1 | 71.5 |
| Oracle V v5 fx | 81.3 | 81.5 | 81.6 | 82.5 | 81.2 | 81.6 | 81.2 | 83.5 |
| Oracle V v5 | 72.7 | 74.9 | 73.5 | 76.5 | 73.6 | 75.4 | 74.1 | 76.7 |

## Reading

- Algo Four 8 voices: +3.2 to +4.9 points stopped, +2.9 to +3.8 running. It has 4 group modules whose outputs leave the
  group (a VCA and three Selectors, all into one Mixer outside it), so 32 `vl_part` calls of 128 samples a block.
- Oracle V 5 voices: −0.3 to +1.2 points stopped (1 module, 5 calls). Running without the FX it read +1.3 to +3.0, with
  the FX (the same voices and more) −0.1 to +2.3: within the running passes' spread.
- b2 costs what b1 does: the time is the scaling itself (`vl_part`'s loop: a load, a 64-bit multiply, a shift and a store
  per sample, about 1 us per 32 samples), not its code's fetches. b2 is reverted.
- The editor's estimate (`web/src/cpu.ts` `velLevelUse`, `cpu-costs.json` `velLevel`): 17 us for a patch it scales plus
  4 us per call: Algo Four v8 145 us (5.0 points, worst measured 4.9), Oracle V v5 37 us (1.3 points, worst stopped 1.2).

Data: `cpu-survey-2026-11-28-rig-vel-level-{b1,b2}-{off1,on1,off2,on2}[-run].json`.
