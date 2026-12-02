#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
# Stored samples (firmware/src/samplestore.c, D-1600 .. D-1606) and their records in the bank (slotstore.c) on the host
# over a simulated NOR flash, with a power cut at every byte of a sample write: firmware/test/samplestore_test.c.
set -e
cd "$(dirname "$0")/.."
mkdir -p build
${CC:-cc} -O2 -Wall -Wextra -Wno-unused-function -o build/samplestore_test firmware/test/samplestore_test.c
build/samplestore_test
