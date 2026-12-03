/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 glvno */
/* Mixed versions (build/design/v135/plan.md): an FM-1 still on 1.34.0 with today's factory region. 1.35's region (v30,
 * layout 5) adds the built-in effects (header bytes 30 and 52, where layouts 1..4 kept the empty migrations, D-1687):
 * 1.34.0's reader must take the region as it takes its own v29 one and ignore what it does not know. 1.34.0's firmware
 * tier, factory.c and host flash with today's image: the region valid, the merged patches, the presets, the patterns and
 * the released sets as today's presets.h has them, and the set today's FACTORY_SET_ID.
 *
 * tools/factory_downgrade_test.sh builds this inside a copy of v1.34.0's firmware/ tree (build/fw-old) with today's
 * factory_region.h and presets.h (as src/presets_now.h) put in, so every include below is 1.34.0's. */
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
#include "../src/presets_now.h"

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
    uint32_t i, k, slot, bad = 0;
    uint64_t seen = 0;
    int b[FC_PATCHES];
    fc_pattern_t p;
    printf("factory region downgrade: 1.34.0's reader against today's image (layout %u, set %06x)\n",
           (unsigned)FACTORY_REGION_IMG[4], (unsigned)FACTORY_SET_ID);
    host_fr_load();
    fc_scan();
    check("1.34.0 takes today's region: valid, its layout and format read", fc_state == FC_OK && fc_region);
    check("  its set is today's (a 1.34.0 bank brought to it adds no names: the content is the same)", fc_set() == FACTORY_SET_ID);
    for (i = 0; i < fc_npatches(); i++) {
        name[M1_NAME] = 0;
        if (fc_patch_info(i, name, 0, &slot) || (b[i] = bank_index(name)) < 0 || slot != (uint32_t)b[i] || (seen >> b[i] & 1u)
            || fc_patch(i, buf, sizeof buf) != PRESET_LIST[b[i]].len
            || lz_unpack(PRESET_LIST[b[i]].lz, PRESET_LIST[b[i]].lz_len, ref, sizeof ref) != PRESET_LIST[b[i]].len
            || memcmp(buf, ref, PRESET_LIST[b[i]].len))
            bad++;
        else
            seen |= (uint64_t)1 << b[i];
    }
    check("  every factory patch once, in its own slot, unpacked to today's bytes", !bad && fc_npatches() == N_PRESETS);
    for (bad = 0, k = 0; k < N_RELEASED_SETS; k++) {
        uint64_t has = 0, any, wanted = 0;
        for (i = 0; i < fc_npatches(); i++)
            wanted |= (uint64_t)(RELEASED_SETS[k].has >> b[i] & 1u) << i;
        bad += !fc_released(RELEASED_SETS[k].set, &has, &any) || has != wanted;
    }
    check("  the released sets today's", !bad);
    for (bad = 0, k = 0; k < N_FPRESETS && k < fc_npresets(); k++)
        bad += fc_preset_structure(k) != FPRESET_LIST[k].structure || fc_preset_name(k, pn) != FPRESET_LIST[k].n
            || strncmp(pn, FPRESET_LIST[k].name, FC_PNAME) || !fc_preset_values(k, v, FC_VALUES)
            || !fp_values(k, want, FP_MAX_VALUES) || memcmp(v, want, 4u * FPRESET_LIST[k].n);
    check("  every factory preset: its structure, name and values today's", !bad && fc_npresets() == N_FPRESETS);
    for (bad = 0, i = 0; i < N_PRESET_PATTERNS && i < fc_npatterns(); i++)
        bad += fc_pattern(i, &p) || p.identity != PRESET_PATTERNS[i].identity || p.structure != PRESET_PATTERNS[i].structure
            || strcmp(p.name, PRESET_PATTERNS[i].name) || p.n != PRESET_PATTERNS[i].n || p.len != PRESET_PATTERNS[i].len
            || memcmp(p.notes, PRESET_PATTERNS[i].notes, 4u * p.n);
    check("  every factory pattern today's", !bad && fc_npatterns() == N_PRESET_PATTERNS);
    printf(fails ? "factory region downgrade: %d FAILED\n" : "factory region downgrade: all passed\n", fails);
    return fails ? 1 : 0;
}
