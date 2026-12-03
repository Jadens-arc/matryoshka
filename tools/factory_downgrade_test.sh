#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
# Mixed versions: a released firmware's factory region reader (factory.c, its firmware tier and host flash, from the git
# tag) against today's region image: firmware/test/factory_downgrade_test.c, built inside a copy of that release's
# firmware/ tree with today's factory_region.h and presets.h put in.
#   tools/factory_downgrade_test.sh [tag]      (default v1.34.0; needs the tag: CI checks out with fetch-depth 0)
set -e
cd "$(dirname "$0")/.."
REF=${1:-v1.34.0}
OLD=build/fw-old
rm -rf "$OLD"
mkdir -p "$OLD"
git archive "$REF" firmware/src firmware/test firmware/loader | tar -x -C "$OLD"
cp firmware/test/factory_region.h "$OLD/firmware/test/factory_region.h"
grep -v '#include "lz_unpack.h"' firmware/src/presets.h > "$OLD/firmware/src/presets_now.h"   # (factory.c includes it)
cp firmware/test/factory_downgrade_test.c "$OLD/firmware/test/"
${CC:-cc} -O2 -Wall -Wextra -Wno-unused-function -o build/factory_downgrade_test "$OLD/firmware/test/factory_downgrade_test.c"
build/factory_downgrade_test
