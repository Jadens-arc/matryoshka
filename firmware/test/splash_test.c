/* SPDX-License-Identifier: GPL-3.0-only */
/* The loading screen's logo (firmware/src/splash.c, factory.c fc_logo) on the host: the factory region's LOGO section
 * (tools/gen_splash.py, export-defs) decoded onto the framebuffer pixel for pixel equal to the art as 1.34 compiled it
 * in (splash_ref.h, run-length coded); MATRYOSHKA in its place with no region, a region without the section (header
 * bytes 60..61 zero), an older layout, a section version this firmware does not draw, and safe mode; heads out of range
 * draw nothing of their image. tools/splash_test.sh. */
#define UI_PREVIEW_LIB
#include "ui_preview.c"
#include "splash_ref.h"

static void m1_param_now(uint32_t mod, uint32_t par, int32_t v) { (void)mod; (void)par; (void)v; }
static void screen_back(void) {}
static uint32_t pal_preset(uint32_t pos, char *out) { (void)pos; out[0] = 0; return 0; }

static int fails;
static void check(int ok, const char *what)
{
    printf("%s %s\n", ok ? "ok  " : "FAIL", what);
    fails += !ok;
}

/* the reference image a, run-length decoded (as 1.34's splash.c did) against the framebuffer: its pixels that differ */
static uint32_t ref_diff(const splash_art_t *a)
{
    uint32_t x0 = (240u - a->w) / 2u, at = 0, run = 0, i, j, bad = 0;
    uint16_t c = 0;
    for (j = 0; j < a->h; j++)
        for (i = 0; i < a->w; i++) {
            if (!run) {
                uint8_t b = at < a->len ? a->rle[at++] : 0u;
                c = a->pal[b >> 4];
                run = (b & 15u) + 1u;
                if (run == 16u && at < a->len)
                    run += a->rle[at++];
            }
            bad += fb[(a->y + j) * 240u + x0 + i] != c;
            run--;
        }
    return bad;
}

/* the screen above the loading line: pixels of colour c, and of neither the background nor c */
static void above_line(uint16_t c, uint32_t *n_c, uint32_t *n_other)
{
    uint32_t i;
    *n_c = *n_other = 0;
    for (i = 0; i < SPLASH_LINE_Y * 240u; i++) {
        *n_c += fb[i] == c;
        *n_other += fb[i] != c && fb[i] != C_BG;
    }
}

static int text_only(int plain)                /* the screen drawn: MATRYOSHKA in the logo's place, nothing of it */
{
    uint32_t fg, other;
    memset(fb, 0, sizeof fb);
    splash_draw(plain);
    above_line(C_FG, &fg, &other);
    return fg > 500u && !other;
}

/* the region's header changed by f, its CRCs set again (the body's when body) and rescanned */
static void region_edit(void (*f)(uint8_t *h), int body)
{
    uint8_t *h = host_fr(FC_BASE, FC_SIZE);
    uint32_t len = fc_u32(h + 12), c;
    f(h);
    if (body) {
        c = ~fc_crc32(0xFFFFFFFFu, h + FC_HDR, len);
        h[16] = (uint8_t)c, h[17] = (uint8_t)(c >> 8), h[18] = (uint8_t)(c >> 16), h[19] = (uint8_t)(c >> 24);
    }
    c = m1_crc16(h + 4, 58u);
    h[62] = (uint8_t)c, h[63] = (uint8_t)(c >> 8);
    fc_scan();
}
static uint8_t *logo_at(uint8_t *h) { return h + FC_HDR + fc_u32(h + 12) - fc_u16(h + 60); }
static void no_logo(uint8_t *h) { h[60] = h[61] = 0; }
static void layout4(uint8_t *h) { h[4] = 4; }
static void version2(uint8_t *h) { logo_at(h)[0] = 2; }
static void wide(uint8_t *h) { logo_at(h)[2 + 1] = 241; }   /* the logo's head: w 241 */

int main(void)
{
    uint32_t off = 0, n, other, i, j, x0;
    host_fr_load();
    fc_scan();
    n = fc_logo(&off);
    check(n > 2u + 2u * SPLASH_HEAD && off + n == FC_HDR + fr.len, "today's region ends with the LOGO section");
    printf("     LOGO section %u B, decoder state %u B (stack)\n", n, (unsigned)sizeof(splash_dec_t));
    memset(fb, 0, sizeof fb);
    splash_draw(0);
    check(!ref_diff(&SPLASH_LOGO), "the logo decoded equals 1.34's art pixel for pixel");
    check(!ref_diff(&SPLASH_WORD), "the wordmark decoded equals 1.34's art pixel for pixel");
    for (other = 0, j = 0; j < SPLASH_LINE_Y; j++)              /* (the rest above the loading line: the background) */
        for (i = 0; i < 240u; i++) {
            const splash_art_t *a = j >= SPLASH_WORD.y && j < SPLASH_WORD.y + SPLASH_WORD.h ? &SPLASH_WORD :
                                    j >= SPLASH_LOGO.y && j < SPLASH_LOGO.y + SPLASH_LOGO.h ? &SPLASH_LOGO : 0;
            x0 = a ? (240u - a->w) / 2u : 240u;
            if (!a || i < x0 || i >= x0 + a->w)
                other += fb[j * 240u + i] != C_BG;
        }
    check(!other, "  and nothing else above the loading line (no MATRYOSHKA)");
    check(lcd_line_clobbers == 0, "  no line buffer written while the LCD reads it");
    check(text_only(1), "safe mode (plain): MATRYOSHKA, no logo");
    region_edit(no_logo, 0);
    check(!fc_logo(&off) && text_only(0), "a region without the section (bytes 60..61 zero): MATRYOSHKA");
    host_fr_load();
    region_edit(layout4, 0);
    check(fc_region && !fc_logo(&off) && text_only(0), "a layout 4 region (1.30 .. 1.33's): MATRYOSHKA");
    host_fr_load();
    region_edit(version2, 1);
    check(fc_region && fc_logo(&off) && text_only(0), "a section version this firmware does not draw: MATRYOSHKA");
    host_fr_load();
    region_edit(wide, 1);
    memset(fb, 0, sizeof fb);
    splash_draw(0);
    for (other = 0, i = 0; i < SPLASH_WORD.y * 240u; i++)       /* (the logo's rows: the background, no text either) */
        other += fb[i] != C_BG;
    check(fc_region && !ref_diff(&SPLASH_WORD) && !other, "a head out of range: nothing of its image, the next still drawn");
    host_fr_blank();
    fc_scan();
    check(!fc_region && text_only(0), "no region: MATRYOSHKA");
    host_fr_load();
    fc_scan();
    return fails ? 1 : 0;
}
