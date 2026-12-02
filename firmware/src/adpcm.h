/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 Jadens-arc */
/* The decoder of stored samples' audio (docs/ledger/samples.md, D-1602, D-1611): 4-bit IMA ADPCM, one value per
 * nibble, two to a byte, the low nibble first. The editor's encoder (web/src/adpcm.ts) updates its state with these same
 * steps, so both engines decode the same values from the same bytes (firmware/test/adpcm_test.c checks the editor's
 * vectors, firmware/test/adpcm_cases.h). Plain integers, no tables but the two below: usable in engine.c, the host and
 * the wasm build. */
#ifndef ADPCM_H
#define ADPCM_H
#include <stdint.h>

typedef struct {
    int32_t pred;                        /* the last value, -32768 .. 32767 */
    int32_t step;                        /* the step index, 0 .. 88 */
} adpcm_t;

static const int16_t adpcm_steps[89] = {
    7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107,
    118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963,
    1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894,
    6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794,
    32767};
static const int8_t adpcm_index[8] = {-1, -1, -1, -1, 2, 4, 6, 8};

/* the next value from 4-bit code c (0 .. 15); st moves on */
static inline int32_t adpcm_next(adpcm_t *st, uint32_t c)
{
    int32_t step = adpcm_steps[st->step], diff = step >> 3, p;
    if (c & 4u)
        diff += step;
    if (c & 2u)
        diff += step >> 1;
    if (c & 1u)
        diff += step >> 2;
    p = c & 8u ? st->pred - diff : st->pred + diff;
    st->pred = p < -32768 ? -32768 : p > 32767 ? 32767 : p;
    st->step += adpcm_index[c & 7u];
    st->step = st->step < 0 ? 0 : st->step > 88 ? 88 : st->step;
    return st->pred;
}

/* the code of value `frame` (counted from the first byte of `b`): the low nibble for an even frame, the high for odd */
static inline uint32_t adpcm_code(const uint8_t *b, uint32_t frame)
{
    return frame & 1u ? (uint32_t)b[frame >> 1] >> 4 : (uint32_t)b[frame >> 1] & 15u;
}

#endif
