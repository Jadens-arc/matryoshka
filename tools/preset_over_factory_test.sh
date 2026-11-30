#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
# A user preset takes the place of the factory preset of its name and structure (D-1235; firmware/src/pages_ui.c dp_list,
# pb_preset, dp_store; INFO byte 25 bit 6): firmware/test/preset_over_factory_test.c.
set -eu
cd "$(dirname "$0")/.."
(cd web && npx vite-node scripts/golden.ts --panel-fixtures)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT HUP INT TERM
cc -O1 -w -o "$T/preset_over_factory_test" firmware/test/preset_over_factory_test.c firmware/test/preset_pattern_proto_bridge.c -lm
"$T/preset_over_factory_test"
