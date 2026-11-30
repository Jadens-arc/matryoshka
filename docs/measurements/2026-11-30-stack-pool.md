# 4 KiB of the main stack to the pool, test rig and emulator, 2026-11-30

Pull request #1484 moves 4 KiB of the main stack into the pool, after the stack diet ([record](2026-11-30-stack.md), [D-373](../ledger/engine.md#D-373), [D-1124](../ledger/engine.md#D-1124)). The owner approved the move on 2026-11-29: "12: yes, but the measurement should not block 1.32, just happen in parallel". This record measures the pull request's CI build (run 46520113001, `matryoshka.bin` sha256 `a3ba4ad4…`).

## The build

| | Before (#1480, run 46510117268) | After (#1484, run 46520113001) |
|---|---:|---:|
| Main stack | 20,224 B | **16,128 B** |
| Supervisor stack | 7,936 B | 7,936 B |
| Core 1 stacks | 3,584 + 512 B | 3,584 + 512 B |
| Pool used | 408,948 B | 408,948 B |
| Pool size | 417,920 B | **422,016 B** |
| Pool free | 8,972 B (780 above the 8 KiB gate) | **13,068 B (4,876 above)** |
| RAM `.data` + `.bss` | 20,148 of 24,448 B | 20,148 of 24,448 B |
| Deepest chain | 5,536 B (3.65×) | 5,536 B (2.91×) |

The patch memory (`ENG_ARENA`, 344,884 B) is unchanged, so the editor's budget is unchanged. The 4 KiB is free pool, which two-sector slots need (issue #1450).

## Test rig

The test rig (USB 0x01140000, its serial checked) held 1.32.0 (package `ff1de2ca…`) with factory region version 27. It was backed up and `emu:boot` passed on the CI bytes. The build was then installed without the factory step. Afterwards 1.32.0 was put back and checked byte for byte: the factory region, the slots, slot 20, the presets and the palette (`build/rig-state-2026-11-28.txt`).

The load is the same worst-case load as the stack diet's record, two rounds, with the same script.

| Reading | Main stack | Supervisor | Core 1 |
|---|---:|---:|---:|
| After boot | 3,324 of 16,128 B | 2,644 B | 1,556 B |
| After round 1 (its slot reads) | 4,352 B | 3,244 B | 2,156 B |
| After round 2's panel phase, and at the end | **4,956 B** | 3,244 B | 2,156 B |

The code on the main stack is the same as #1480's, so the gap between 4,956 B here and #1480's 6,100 B is the load varying between runs, mostly in the panel phase. The worst reading on this code stays 6,100 B. The main stack is 2.64 times that and 3.25 times this run's reading. The pool showed 13,068 B free on the rig. Both cores ran with no failed self-test.

## Emulator

`emu:boot` on the CI bytes with the bridge build (`M1_EMU_MIDI=1`): PASS, 49 checks.

One full `npm run emu:scenarios` on the bridge build: 659 of 659 checks over 4 shards. That count includes the new canary, one check per shard (`main stack: held at most half its size since boot (DIAG 124)`). The firmware's own paint read at most 4,360 of 16,128 B on the main stack and 3,240 B on the supervisor stack, the same as #1480's 4,360 and 3,240. The emulator's paint agrees: the main stack (0x01C76100..0x01C7A000) stayed untouched from 0x01C78EF8 down.
