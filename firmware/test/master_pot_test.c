/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 michael glaviano */
/* Host test of the MASTER pot's reading (firmware/src/master_pot.h, #1466):
 *   - a pot at rest whose ADC flips between two neighbouring codes gives one value, so MASTER's gain does not flip with
 *     it (a DC part of the sound times a flipping gain was a crackle); one that wanders over three codes moves at most
 *     once (the hold settling on its middle), never back and forth;
 *   - every rest position, including the one measured on an FM-1 (codes 763 / 764), held for a minute of readings;
 *   - a turn is followed: within the hold once the pot stops, and both ends (0: MASTER silent, 1023) exactly.
 *   tools/master_pot_test.sh */
#include <stdio.h>
#include <stdlib.h>
#include "../src/master_pot.h"

static int fails;
#define CHECK(c, ...) do { if (!(c)) { fails++; printf("FAIL "); } else printf("ok   "); printf(__VA_ARGS__); printf("\n"); } while (0)

static uint32_t rng = 12345u;
static uint32_t rnd(void) { rng = rng * 1103515245u + 12345u; return rng >> 16; }

/* readings of a pot at rest at `code` that flip to code + 1 (span 2) or wander over code - 1 .. code + 1 (span 3), from
 * a pot turned there from `from`: the number of times the held value changed after the first 200 readings */
static uint32_t rest_changes(int32_t from, int32_t code, uint32_t span, uint32_t *held_out)
{
    master_pot_t p;
    uint32_t i, last = 0, changes = 0;
    mp_init(&p, from);
    for (i = 0; i < 64u; i++)                          /* the turn: the ADC goes there over 64 readings */
        mp_step(&p, from + (code - from) * (int32_t)(i + 1u) / 64);
    for (i = 0; i < 60000u; i++) {                     /* (a minute of main-loop passes at 1 kHz) */
        int32_t a = span == 2u ? code + (int32_t)(rnd() & 1u) : code - 1 + (int32_t)(rnd() % 3u);
        uint32_t h;
        a = a < 0 ? 0 : a > 1023 ? 1023 : a;
        h = mp_step(&p, a);
        if (i >= 200u && h != last)
            changes++;
        last = h;
    }
    *held_out = last;
    return changes;
}

int main(void)
{
    uint32_t held, worst2 = 0, worst3 = 0, far = 0, n = 0;
    int32_t code, from;
    CHECK(rest_changes(1023, 763, 2u, &held) == 0u && held + 1u >= 763u && held <= 763u + MP_HOLD,
          "the FM-1 measured (ADC flipping 763 / 764): MASTER held at %u, no change in a minute", held);
    for (code = 1; code < 1023; code += 7)              /* every rest position, turned to from below and from above */
        for (from = 0; from <= 1023; from += 1023) {
            uint32_t c2 = rest_changes(from, code, 2u, &held), c3;
            int32_t d = (int32_t)held - code;
            worst2 = c2 > worst2 ? c2 : worst2;
            far += d < -(MP_HOLD - 1) || d > MP_HOLD;
            c3 = rest_changes(from, code, 3u, &held);
            worst3 = c3 > worst3 ? c3 : worst3;
            n++;
        }
    CHECK(worst2 == 0u, "a pot at rest flipping between two codes: no change of MASTER in a minute, %u positions (worst %u)",
          n, worst2);
    CHECK(worst3 <= 1u, "a pot at rest wandering over three codes: at most one change in a minute, %u positions (worst %u)",
          n, worst3);
    CHECK(far == 0u, "a turn followed to within the hold once the pot stops (%u of %u positions not)", far, n);
    {
        master_pot_t p;
        uint32_t i, h = 0, up = 1, prev = 0;
        mp_init(&p, 512);
        for (i = 0; i < 400u; i++) {                   /* turned all the way down, then up */
            h = mp_step(&p, 0);
        }
        CHECK(h == 0u, "all the way down: MASTER 0 exactly (%u), silent", h);
        for (i = 0; i < 1024u; i++) {
            h = mp_step(&p, (int32_t)i);
            up &= h >= prev;
            prev = h;
        }
        for (i = 0; i < 400u; i++)
            h = mp_step(&p, 1023);
        CHECK(up && h == 1023u, "a slow turn up only rises, and all the way up gives 1023 exactly (%u)", h);
    }
    printf(fails ? "master pot test FAILED\n" : "master pot test passed\n");
    return fails != 0;
}
