#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
# An FX drawer preset keyed to an older form of its drawer loads as today's (D-1684; firmware/src/pages_ui.c ds_fxd_key,
# ds_check, dp_list, dp_preset_of, dp_save), against the editor's translation: firmware/test/drawer_older_test.c.
set -eu
cd "$(dirname "$0")/.."
(cd web && npx vite-node scripts/golden.ts --panel-fixtures)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT HUP INT TERM
cc -O1 -w -o "$T/drawer_older_test" firmware/test/drawer_older_test.c firmware/test/preset_pattern_proto_bridge.c -lm
"$T/drawer_older_test"
