#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
# The stored samples' link commands (firmware/src/smp_link.c, D-1614) and the engine's table of them on the host, with the
# editor's packed pieces (firmware/test/adpcm_cases.h): firmware/test/sample_link_test.c.
set -e
cd "$(dirname "$0")/.."
mkdir -p build
${CC:-cc} -O1 -Wall -Wextra -Wno-unused-function -Wno-unused-parameter -Wno-maybe-uninitialized -Wno-missing-field-initializers -o build/sample_link_test firmware/test/sample_link_test.c -lm -lpthread
build/sample_link_test
