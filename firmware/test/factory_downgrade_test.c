/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 glvno */
/* Mixed versions: an FM-1 still on a released firmware (1.34.x, 1.35.0) with today's factory region. Today's region is
 * layout 6 (D-1703: its patches coded with mc_unpack.h's coder), which those firmwares do not read: the released reader
 * must refuse it as newer and play its own firmware tier alone, never unpack a patch wrong. The editor offers that
 * firmware the layout 5 image it keeps for it (v1.35.0's v30, D-1020): the released reader takes it, its set, patches,
 * presets, patterns and released sets as v1.35.0's presets.h has them.
 *
 * tools/factory_downgrade_test.sh builds this inside a copy of the release's firmware/ tree (build/fw-old) with today's
 * factory_region.h and v1.35.0's presets.h (as src/presets_kept.h) put in, so every include below is the release's; it
 * runs from the repository's root, where the kept image is read. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include "../src/engine.h"

#define LDR_REC_LO 0x93000u                      /* (ldr_record.h's hooks, unused here) */
#define LDR_REC_HI 0xFC000u
#define LDR_DATA_LO 0x97000u
#define LDR_DATA_HI 0xE0000u
static uint8_t whole[0x1000];
static int ldr_fread(uint32_t off, void *p, uint32_t n) { memcpy(p, whole + (off & 0xFFFu), n); return 0; }
static int ldr_erase(uint32_t off) { memset(whole + (off & 0xFFFu), 0xFF, 0x1000u); return 0; }

#define HOST_FR_STANDALONE
#include "factory_host.h"
#include "../src/factory.c"
#include "../src/presets_kept.h"

#define KEPT_V30 "web/public/firmware/factory/matryoshka-factory-v30-c8ed42.bin"

static int fails;
static void check(const char *what, int ok)
{
    printf("%s %s\n", ok ? "  ok  " : "  FAIL", what);
    if (!ok)
        fails++;
}

/* the PRESET_LIST index of the name, -1 none */
static int bank_index(const char *name)
{
    uint32_t i;
    for (i = 0; i < N_PRESETS; i++)
        if (!strcmp(name, PRESET_LIST[i].name))
            return (int)i;
    return -1;
}

int main(void)
{
    static uint8_t buf[M1_PATCH_MAX], ref[M1_PATCH_MAX];
    static int32_t v[FC_VALUES];
    int32_t want[FP_MAX_VALUES];
    char name[M1_NAME + 1u], pn[FC_PNAME + 1u];
    uint32_t i, k, slot, n, bad = 0;
    uint64_t seen = 0;
    int b[FC_PATCHES];
    fc_pattern_t p;
    FILE *f;
    printf("factory region downgrade: a released reader (layouts up to %u) against today's image (layout %u) and the kept "
           "one (set %06x)\n", (unsigned)FC_LAYOUT, (unsigned)FACTORY_REGION_IMG[4], (unsigned)FACTORY_SET_ID);

    /* today's image: refused as newer, the release's own tier alone */
    host_fr_load();
    fc_scan();
    check("today's region is refused as newer: not read, the factory set the tier's alone", fc_state == FC_NEWER && !fc_region &&
          fc_set() == FC_TIER_SET && FACTORY_REGION_IMG[4] > FC_LAYOUT);
    for (bad = 0, i = 0; i < fc_npatches(); i++) {
        uint32_t len;
        name[M1_NAME] = 0;
        bad += fc_patch_region(i) || fc_patch_info(i, name, &len, 0) || fc_patch(i, buf, sizeof buf) != (int32_t)len;
    }
    check("  every patch it plays is its own firmware tier's, unpacked whole", !bad && fc_npatches() == ft.npatch && ft.npatch > 0);
    fc_writing = 1;                              /* (as after FACT_BEGIN) */
    check("  its install over the link is refused too: FACT_COMMIT of today's header says S_LOAD (a layout it does not read)",
          m1_fact_commit(FACTORY_REGION_IMG) == S_LOAD);
    fc_writing = 0;

    /* the layout 5 image kept for it */
    host_fr_blank();
    n = (f = fopen(KEPT_V30, "rb")) != 0 ? (uint32_t)fread(host_fr_flash, 1, HOST_FR_SIZE, f) : 0u;
    if (f)
        fclose(f);
    fc_scan();
    check("the kept layout 5 image (" KEPT_V30 "): valid, its layout and format read", n > FC_HDR && fc_state == FC_OK && fc_region);
    check("  its set is v1.35.0's", fc_set() == FACTORY_SET_ID);
    for (bad = 0, i = 0; i < fc_npatches(); i++) {
        name[M1_NAME] = 0;
        if (fc_patch_info(i, name, 0, &slot) || (b[i] = bank_index(name)) < 0 || slot != (uint32_t)b[i] || (seen >> b[i] & 1u)
            || fc_patch(i, buf, sizeof buf) != PRESET_LIST[b[i]].len
            || lz_unpack(PRESET_LIST[b[i]].lz, PRESET_LIST[b[i]].lz_len, ref, sizeof ref) != PRESET_LIST[b[i]].len
            || memcmp(buf, ref, PRESET_LIST[b[i]].len))
            bad++;
        else
            seen |= (uint64_t)1 << b[i];
    }
    check("  every factory patch once, in its own slot, unpacked to v1.35.0's bytes", !bad && fc_npatches() == N_PRESETS);
    for (bad = 0, k = 0; k < N_RELEASED_SETS; k++) {
        uint64_t has = 0, any, wanted = 0;
        for (i = 0; i < fc_npatches(); i++)
            wanted |= (uint64_t)(RELEASED_SETS[k].has >> b[i] & 1u) << i;
        bad += !fc_released(RELEASED_SETS[k].set, &has, &any) || has != wanted;
    }
    check("  the released sets v1.35.0's", !bad);
    for (bad = 0, k = 0; k < N_FPRESETS && k < fc_npresets(); k++)
        bad += fc_preset_structure(k) != FPRESET_LIST[k].structure || fc_preset_name(k, pn) != FPRESET_LIST[k].n
            || strncmp(pn, FPRESET_LIST[k].name, FC_PNAME) || !fc_preset_values(k, v, FC_VALUES)
            || !fp_values(k, want, FP_MAX_VALUES) || memcmp(v, want, 4u * FPRESET_LIST[k].n);
    check("  every factory preset: its structure, name and values v1.35.0's", !bad && fc_npresets() == N_FPRESETS);
    for (bad = 0, i = 0; i < N_PRESET_PATTERNS && i < fc_npatterns(); i++)
        bad += fc_pattern(i, &p) || p.identity != PRESET_PATTERNS[i].identity || p.structure != PRESET_PATTERNS[i].structure
            || strcmp(p.name, PRESET_PATTERNS[i].name) || p.n != PRESET_PATTERNS[i].n || p.len != PRESET_PATTERNS[i].len
            || memcmp(p.notes, PRESET_PATTERNS[i].notes, 4u * p.n);
    check("  every factory pattern v1.35.0's", !bad && fc_npatterns() == N_PRESET_PATTERNS);
    printf(fails ? "factory region downgrade: %d FAILED\n" : "factory region downgrade: all passed\n", fails);
    return fails ? 1 : 0;
}
