#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
# SAVE on the FM-1 keeps changed devices as presets (Q13, Q12; D-1691 .. D-1693: firmware/src/fm1_save.h, pages_ui.c
# dp_save) and the FM-1's names with the live asterisk (N7, D-1694): firmware/test/fm1_save_test.c.
set -eu
cd "$(dirname "$0")/.."
(cd web && npx vite-node scripts/golden.ts --panel-fixtures)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT HUP INT TERM
cc -O1 -w -o "$T/fm1_save_test" firmware/test/fm1_save_test.c firmware/test/preset_pattern_proto_bridge.c -lm
"$T/fm1_save_test"
