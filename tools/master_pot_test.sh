#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
# Host test of the MASTER pot's reading (firmware/src/master_pot.h, firmware/test/master_pot_test.c, #1466): the ADC's
# jitter at rest does not reach MASTER's gain, a turn is followed and both ends are reached.
#   tools/master_pot_test.sh
set -e
cd "$(dirname "$0")/.."
mkdir -p build
${CC:-cc} -O1 -Wall -Wextra -Wno-unused-function -o build/master_pot_test firmware/test/master_pot_test.c
build/master_pot_test
