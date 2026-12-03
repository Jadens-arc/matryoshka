#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
# The loading screen's logo (firmware/src/splash.c) on the host: firmware/test/splash_test.c (the factory region's LOGO
# section decoded equals the art 1.34 compiled in, pixel for pixel; MATRYOSHKA without it).
#   tools/splash_test.sh
set -e
cd "$(dirname "$0")/.."
mkdir -p build
${CC:-cc} -O1 -Wall -Wno-unused-function -Wno-unused-result -Wno-macro-redefined -o build/splash_test firmware/test/splash_test.c
build/splash_test
