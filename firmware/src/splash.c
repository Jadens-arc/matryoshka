/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 morgulbrut */
/* The loading screen (main.c fm1_main / boot_step): the Matryoshka logo and wordmark, what is being loaded, a bar, the
 * version and how safe mode is reached. The logo and wordmark are the factory region's LOGO section (factory.c fc_logo;
 * tools/gen_splash.py writes it and describes its coder); without it (no valid region, an older one, safe mode after a
 * failed boot) MATRYOSHKA in the 5x7 font takes their place (D-206, D-1465). Also drawn by the host preview
 * (firmware/test/ui_preview.c, page 9) and checked by tools/splash_test.sh. Needs lcd_fill, text5x7, fc_logo / fc_rd /
 * fc_u16, the C_* colours (ui.c) and lcd_line, which serves as the row buffer. */

#define SPLASH_TEXT_Y 90u                       /* MATRYOSHKA, 3x, without the logo */
#define SPLASH_LINE_Y 204u                      /* the LOADING line */
#define SPLASH_BAR_Y 215u
#define SPLASH_BAR_X 12u
#define SPLASH_BAR_W 216u
#define SPLASH_VER_Y 226u
/* under the bar, right of the version, dim (#582): how safe mode is reached, for next time. (The longer hint with update
 * mode, SAVE: SAFE  OCT-+OCT+: UPDATE, does not fit beside the version: 36 characters a line) */
#define SPLASH_HINT "HOLD SAVE: SAFE MODE"
#define SPLASH_LOGO_V 1u                        /* the LOGO section's version this firmware draws */
#define SPLASH_NP (64u + 64u + 256u)            /* the coder's probabilities */
#define SPLASH_HEAD 38u                         /* an image's head: y, w, h, spare, u16 length, 16 colours */

typedef struct {                                /* the decoder: on the boot's stack (about 1.3 KB), before anything else runs */
    uint32_t off, end, range, code;             /* the coded bytes left: region offsets off .. end */
    uint16_t p[SPLASH_NP];                      /* each probability << 4 | its shift */
    uint8_t row[2][240u + 3u];                  /* the last two rows' colour indexes, pixel x at x + 2 (zeros around) */
} splash_dec_t;

static uint32_t splash_byte(splash_dec_t *d)   /* the next coded byte (0 past the end) */
{
    uint8_t b = 0;
    if (d->off < d->end)
        (void)fc_rd(1, d->off, &b, 1u);
    d->off++;
    return b;
}

static uint32_t splash_bit(splash_dec_t *d, uint32_t i)   /* a bit with probability i (LZMA's range decoder) */
{
    uint32_t v = d->p[i], p = v >> 4, n = v & 15u, bound = (d->range >> 12) * p, b = d->code >= bound;
    if (b) {
        d->code -= bound;
        d->range -= bound;
        p -= p >> n;
    } else {
        d->range = bound;
        p += (4096u - p) >> n;
    }
    d->p[i] = (uint16_t)(p << 4 | (n < 4u ? n + 1u : 4u));
    while (d->range < 1u << 24) {
        d->range <<= 8;
        d->code = d->code << 8 | splash_byte(d);
    }
    return b;
}

/* one image (h: its head; d->off at its coded bytes), centred, row by row into lcd_line (big endian, as the LCD takes
 * it) */
static void splash_image(splash_dec_t *d, const uint8_t *h)
{
    uint32_t w = h[1] <= 240u ? h[1] : 0u, rows = h[0] + h[2] <= 240u ? h[2] : 0u, x, y, i, c, l, a, v;
    d->end = d->off + fc_u16(h + 4);
    d->range = 0xFFFFFFFFu;
    for (i = 0; i < 4u; i++)
        d->code = d->code << 8 | splash_byte(d);
    for (i = 0; i < SPLASH_NP; i++)
        d->p[i] = 0x8001u;                      /* probability 1/2, shift 1 */
    for (i = 0; i < sizeof d->row; i++)
        (&d->row[0][0])[i] = 0;
    for (y = 0; y < rows; y++) {
        uint8_t *cur = d->row[y & 1u], *up = d->row[~y & 1u];   /* (cur still holds row y - 2 from x on) */
        for (x = 0; x < w; x++) {
            l = cur[x + 1u];
            a = up[x + 2u];
            c = (uint32_t)(l == a) | (uint32_t)(l == up[x + 1u]) << 1 | (uint32_t)(a == up[x + 3u]) << 2 |
                (uint32_t)(a == up[x + 1u]) << 3 | (uint32_t)(l == cur[x]) << 4 | (uint32_t)(a == cur[x + 2u]) << 5;
            if (!splash_bit(d, c))
                v = l;
            else if (a != l && !splash_bit(d, 64u + c))
                v = a;
            else {
                for (v = 1; v < 16u;)
                    v = v * 2u + splash_bit(d, 128u + 16u * a + v);
                v -= 16u;
            }
            cur[x + 2u] = (uint8_t)v;
            lcd_line[x] = (uint16_t)(h[6u + 2u * v] | h[7u + 2u * v] << 8);
        }
        lcd_line_send((240u - w) / 2u, h[0] + y, w);
    }
    d->off = d->end;
}

/* the factory region's logo and wordmark: 1 drawn, 0 none there (or a version this firmware does not draw). Not inlined:
 * the decoder's 1.3 KB is on the stack only while it draws, not in fm1_main's frame under the main loop (#1452) */
static __attribute__((noinline)) int splash_logo(void)
{
    splash_dec_t d;
    uint8_t h[SPLASH_HEAD];
    uint32_t n;
    if (!fc_logo(&d.off) || fc_rd(1, d.off, h, 2u) || h[0] != SPLASH_LOGO_V)
        return 0;
    d.off += 2u;
    for (n = h[1]; n-- && !fc_rd(1, d.off, h, SPLASH_HEAD);) {
        d.off += SPLASH_HEAD;
        splash_image(&d, h);
    }
    return 1;
}

/* plain: the text in the logo's place without reading the region (main.c: safe mode after a failed boot) */
static void splash_draw(int plain)
{
    lcd_fill(0, 0, 240, 240, C_BG);
    if (plain || !splash_logo())
        text5x7((240u - 18u * 10u) / 2u, SPLASH_TEXT_Y, "MATRYOSHKA", 3, C_FG, C_BG);
    text5x7(SPLASH_BAR_X, SPLASH_VER_Y, FELUCCA_VERSION, 1, C_DIM, C_BG);
    text5x7(SPLASH_BAR_X + SPLASH_BAR_W - 6u * (sizeof SPLASH_HINT - 1u), SPLASH_VER_Y, SPLASH_HINT, 1, C_HINT, C_BG);
}

static void splash_line(const char *s)          /* s: at most 36 characters, padded by the caller */
{
    text5x7(SPLASH_BAR_X, SPLASH_LINE_Y, s, 1, C_FG, C_BG);
}

static void splash_bar(uint32_t w)              /* w: 0..SPLASH_BAR_W px done */
{
    if (w > SPLASH_BAR_W)
        w = SPLASH_BAR_W;
    lcd_fill(SPLASH_BAR_X, SPLASH_BAR_Y, w, 6, C_ACC);
    lcd_fill(SPLASH_BAR_X + w, SPLASH_BAR_Y, SPLASH_BAR_W - w, 6, 0x2104u);
}
