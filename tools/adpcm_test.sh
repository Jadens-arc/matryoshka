#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
# The firmware's ADPCM decoder (firmware/src/adpcm.h) against the editor's vectors (firmware/test/adpcm_cases.h, written
# by cd web && npm run export-defs from web/scripts/adpcm-vectors.ts): firmware/test/adpcm_test.c.
set -e
cd "$(dirname "$0")/.."
mkdir -p build
${CC:-cc} -O2 -Wall -Wextra -o build/adpcm_test firmware/test/adpcm_test.c
build/adpcm_test
