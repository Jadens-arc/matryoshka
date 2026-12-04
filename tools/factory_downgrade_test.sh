#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
# Mixed versions: a released firmware's factory region reader (factory.c, its firmware tier and host flash, from the git
# tag) against today's region image and the layout 5 image kept for it: firmware/test/factory_downgrade_test.c, built
# inside a copy of that release's firmware/ tree with today's factory_region.h and the kept image's presets.h (v1.35.0's)
# put in.
#   tools/factory_downgrade_test.sh [tag ...]  (default v1.34.1 v1.35.0; needs the tags: CI checks out with fetch-depth 0)
set -e
cd "$(dirname "$0")/.."
OLD=build/fw-old
for REF in ${@:-v1.34.1 v1.35.0}; do
    rm -rf "$OLD"
    mkdir -p "$OLD"
    git archive "$REF" firmware/src firmware/test firmware/loader | tar -x -C "$OLD"
    cp firmware/test/factory_region.h "$OLD/firmware/test/factory_region.h"
    git show v1.35.0:firmware/src/presets.h | grep -v '#include "lz_unpack.h"' > "$OLD/firmware/src/presets_kept.h"   # (factory.c includes it)
    cp firmware/test/factory_downgrade_test.c "$OLD/firmware/test/"
    ${CC:-cc} -O2 -Wall -Wextra -Wno-unused-function -o build/factory_downgrade_test "$OLD/firmware/test/factory_downgrade_test.c"
    echo "$REF:"
    build/factory_downgrade_test
done
