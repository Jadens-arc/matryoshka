#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
# MPE in (#1404) on the host: the MIDI ring with its coalescing, the TRS parser, the drain, the engine and the panel
# (firmware/test/mpe_test.c). MPE off changes nothing; on, the lower zone, RPN 6 / RPN 0, note and channel, a dense stream.
#   tools/mpe_test.sh
set -e
cd "$(dirname "$0")/.."
mkdir -p build
(cd web && npx vite-node scripts/golden.ts --panel-fixtures)
gcc -O1 -Wall -Wno-unused-function -Wno-unused-variable -Wno-macro-redefined -Wno-int-to-pointer-cast -o build/mpe_test firmware/test/mpe_test.c
build/mpe_test
