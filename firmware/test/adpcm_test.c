/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 Jadens-arc */
/* The firmware's ADPCM decoder (firmware/src/adpcm.h) against the editor's (web/src/adpcm.ts, D-1611): for each signal
 * in adpcm_cases.h (written by npm run export-defs), the values decoded from the editor's bytes hash as the editor's
 * did, the state after the last value matches, and decoding from each mark's state gives the editor's tail.
 * tools/adpcm_test.sh. */
#include <stdint.h>
#include <stdio.h>
#include "../src/adpcm.h"
#include "adpcm_cases.h"

static int fails;
#define CHECK(c, ...) do { if (!(c)) { fails++; printf("FAIL  "); printf(__VA_ARGS__); printf("\n"); } } while (0)

static uint32_t fnv_add(uint32_t h, int32_t v)
{
    h = (h ^ (uint32_t)(v & 255)) * 0x01000193u;
    return (h ^ (uint32_t)((v >> 8) & 255)) * 0x01000193u;
}

/* frames values decoded from frame `first` of b, from state st; their FNV-1a (adpcm-vectors.ts fnv16) */
static uint32_t decode_hash(const uint8_t *b, uint32_t first, uint32_t frames, adpcm_t *st)
{
    uint32_t h = 0x811c9dc5u, i;
    for (i = 0; i < frames; i++)
        h = fnv_add(h, adpcm_next(st, adpcm_code(b, first + i)));
    return h;
}

int main(void)
{
    uint32_t c, m, n = 0;
    for (c = 0; c < ADPCM_NCASES; c++) {
        const adpcm_case_t *k = &adpcm_cases[c];
        adpcm_t st = {0, 0};
        uint32_t h = decode_hash(k->bytes, 0, k->frames, &st);
        CHECK(h == k->hash, "%s: the whole decode hashes 0x%08x, the editor's 0x%08x", k->name, h, k->hash);
        CHECK(st.pred == k->end.pred && st.step == k->end.step, "%s: the state after the last value (%d, %d), the editor's (%d, %d)",
              k->name, (int)st.pred, (int)st.step, (int)k->end.pred, (int)k->end.step);
        for (m = 0; m < k->nmarks; m++) {
            adpcm_t from = {k->marks[m].at.pred, k->marks[m].at.step};
            h = decode_hash(k->bytes, k->marks[m].frame, k->frames - k->marks[m].frame, &from);
            CHECK(h == k->marks[m].tail_hash, "%s: from frame %u the decode hashes 0x%08x, the editor's 0x%08x", k->name,
                  k->marks[m].frame, h, k->marks[m].tail_hash);
            n++;
        }
        printf("  ok  %s (%u frames)\n", k->name, k->frames);
    }
    printf("adpcm: %u signals, %u marks, %d failed\n", ADPCM_NCASES, n, fails);
    return fails != 0;
}
