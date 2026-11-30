/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 michael glaviano */
/* The MASTER pot's reading (main.c master_poll): the ADC (0..1023) smoothed, then held until it moves past the ADC's
 * jitter. A pot at rest can sit where the ADC flips between two codes many times a second (one FM-1 was measured flipping
 * 763 / 764 at 47 or more changes a second, DIAG page 143): without the hold, MASTER's gain flipped with it, and a DC part of the
 * output (a Drive's SYM, #1466) became a crackle. The hold moves only once the smoothed reading is MP_HOLD codes or more
 * away from the held one; the ends (0 and 1023) are always reached, so MASTER all the way down stays silent.
 * firmware/test/master_pot_test.c checks it. */
#pragma once
#include <stdint.h>

#define MP_HOLD 3                       /* codes: the smallest move taken (the ADC's jitter is one or two) */
typedef struct {
    int32_t knob;                       /* the smoothed reading, codes x 16 */
    uint32_t held;                      /* what MASTER plays, 0..1023 */
} master_pot_t;

/* the first reading after the boot: taken as it is */
static void mp_init(master_pot_t *p, int32_t adc)
{
    p->knob = adc * 16;
    p->held = (uint32_t)adc;
}

/* one reading (0..1023): the held value */
static uint32_t mp_step(master_pot_t *p, int32_t adc)
{
    int32_t t;
    p->knob += (adc * 16 - p->knob) / 8;
    t = (p->knob + 8) / 16;
    if (t - (int32_t)p->held >= MP_HOLD || (int32_t)p->held - t >= MP_HOLD || ((t == 0 || t == 1023) && (uint32_t)t != p->held))
        p->held = (uint32_t)t;
    return p->held;
}
