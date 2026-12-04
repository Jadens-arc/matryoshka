/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 morgulbrut */
/* The device's UI on a host: the stand-ins for the HAL, the LCD (a 240 x 240 RGB565 framebuffer `fb`) and the parts of
 * proto.c the UI reads, then the UI itself (ui.c, pages_ui.c, sandbox_ui.c, menu.c, seq_ui.c, splash.c) on the engine. No libc: the
 * includer brings libc.c (and stdint.h) first. Used by ui_preview.c, panel_test.c and the WebAssembly build
 * (firmware/wasm/fm1_ui.c). The running patch is pv_bin / pv_len (bump pv_gen when another one goes in). */
static uint16_t fb[240 * 240];
static uint8_t fb_dirty;                   /* the framebuffer changed since the host last looked */
#ifdef FB_WATCH
static uint8_t fb_changes[240 * 240];      /* panel_test.c: how often each pixel changed value since fb_watch_reset() */
#define FB_PUT(p, c) (fb_changes[p] += fb[p] != (c) && fb_changes[p] < 255u, fb[p] = (c))
#else
#define FB_PUT(p, c) (fb[p] = (c))
#endif
static uint32_t fm1_ms;
static uint32_t lcd_px, lcd_xfers;         /* the pixels sent to the LCD and the transfers (a window each) since zeroed: the cost of a draw */
static uint32_t fm1_ticks(void) { return 0; }
static uint32_t eng_us_last = 316, eng_us_max = 358;
static uint8_t eng_overload;               /* audio.c: the overload guard muted the patch */
static int32_t patch_gain;                 /* audio.c: the mixer level */
static volatile uint8_t snd_muted;         /* audio.c: sandbox mode muted the FM-1 */
static volatile uint8_t out_mono;          /* audio.c: GLO > SYSTEM > OUTPUT: 0 STEREO, 1 MONO, 2 MONO L (#612) */
static volatile uint8_t out_off;           /* audio.c: GLO > SYSTEM > 3.5MM OUT: 1 OFF, the speaker and the jack silent (#631) */
static uint8_t m1_edited;                  /* proto.c: the running patch was edited */
#define M1_SLOTS 64u
static uint32_t bank_slots = 60u;          /* proto.c / slotstore.c: the slots there are (the pattern store on) */
static uint64_t bank_mask = 0x3FFFu;     /* slotstore.c: the occupied slots (the preview: the factory patches) */
static uint8_t pv_bin[4096];               /* the previewed patch (proto.c's m1_cur) */
static uint32_t pv_len;
#define FELUCCA_VERSION "v1.35.0-DEV"
#define FM1_TICKS_PER_US 24u

/* lcd.c's two line buffers (#377) and their rule: on the device the DMA reads the one just sent until the next transfer
 * (or lcd_sync), and lcd_line is then the other one. Here a transfer from a line buffer keeps a copy, and the next
 * sync / transfer counts a change made to that buffer meanwhile in lcd_line_clobbers (panel_test.c wants none: a
 * renderer that kept lcd_line's pointer across a row's out would show up here) */
static uint16_t lcd_lines[2][240];
static uint16_t *lcd_line = lcd_lines[0];
static uint16_t lcd_line_sent[240];
static const uint16_t *lcd_line_lcd;               /* the buffer the transfer still reads (0: none) */
static uint32_t lcd_line_busy, lcd_line_clobbers;  /* its pixels the transfer still reads; writes into them */
static void lcd_line_done(void)
{
    uint32_t i;
    for (i = 0; lcd_line_lcd && i < lcd_line_busy; i++)
        if (lcd_line_lcd[i] != lcd_line_sent[i]) {
            lcd_line_clobbers++;
            break;
        }
    lcd_line_busy = 0;
    lcd_line_lcd = 0;
}
static void lcd_line_sending(const uint16_t *buf, uint32_t n)
{
    uint32_t i;
    lcd_line_lcd = buf;
    lcd_line_busy = n < 240u ? n : 240u;
    for (i = 0; i < lcd_line_busy; i++)
        lcd_line_sent[i] = buf[i];
}
static void lcd_line_flip(void) { lcd_line = lcd_line == lcd_lines[0] ? lcd_lines[1] : lcd_lines[0]; }
#include "../src/screen_text.h"           /* the texts on the screen, as text (#291): lcd.c's */
static void (*lcd_service)(void);
#ifdef FB_WATCH
static void (*lcd_test_transfer)(void); /* test arrival of input while a draw is in progress */
#endif
static void (*lcd_yield)(void);            /* lcd.c's: called before each transfer here (on the device while one runs) */
static void lcd_fill_raw(uint32_t x, uint32_t y, uint32_t w, uint32_t h, uint16_t c)
{
    uint32_t i, j;
#ifdef FB_WATCH
    if (lcd_test_transfer)
        lcd_test_transfer();
#endif
    if (lcd_service)
        lcd_service();
    if (lcd_yield)
        lcd_yield();
    lcd_line_done();
    if (w && h && x < 240u && y < 240u)
        scr_erase(x, y, x + w > 240u ? 240u - x : w, y + h > 240u ? 240u - y : h);
    if (w && h && x < 240u && y < 240u) {  /* lcd.c fills lcd_line with whole rows of the colour, sends from it, flips */
        uint32_t ww = x + w > 240u ? 240u - x : w, k = 240u / ww * ww;
        for (i = 0; i < k; i++)
            lcd_line[i] = (uint16_t)((c >> 8) | (c << 8));
        lcd_line_sending(lcd_line, k);
        lcd_line_flip();
    }
    lcd_px += w * h;
    lcd_xfers++;
    for (j = 0; j < h; j++)
        for (i = 0; i < w; i++)
            if (x + i < 240u && y + j < 240u)
                FB_PUT((y + j) * 240u + x + i, c);
    fb_dirty = 1;
}
static void lcd_blit(uint32_t x, uint32_t y, uint32_t w, uint32_t h, const uint16_t *px)
{
    uint32_t i, j;
#ifdef FB_WATCH
    if (lcd_test_transfer)
        lcd_test_transfer();
#endif
    if (lcd_service)
        lcd_service();
    if (lcd_yield)
        lcd_yield();
    lcd_line_done();
    if (px == lcd_lines[0] || px == lcd_lines[1])
        lcd_line_sending(px, w * h);
    lcd_px += w * h;
    lcd_xfers++;
    for (j = 0; j < h; j++)
        for (i = 0; i < w; i++)
            if (x + i < 240u && y + j < 240u) {
                uint16_t v = px[j * w + i];
                FB_PUT((y + j) * 240u + x + i, (uint16_t)((v >> 8) | (v << 8)));   /* the LCD takes big endian */
            }
    fb_dirty = 1;
}
static void lcd_sync(void) { lcd_line_done(); }
static void lcd_line_send(uint32_t x, uint32_t y, uint32_t w)   /* lcd.c's */
{
    lcd_blit(x, y, w, 1, lcd_line);
    lcd_line_flip();
}
static void lcd_line_out_raw(uint32_t x, uint32_t y, uint32_t w)   /* lcd.c's */
{
    uint32_t i;
    for (i = 0; i < w; i++)
        lcd_line[i] = (uint16_t)((lcd_line[i] >> 8) | (lcd_line[i] << 8));
    scr_line(x, y, w);
    lcd_line_send(x, y, w);
}
#include "../src/lcd_ovl.h"          /* lcd_fill, lcd_line_out: lcd.c's, under a card (help_ui.c) */

#include "../src/engine.c"
#include "../src/master_eq.h"         /* audio.c's: GLO > EQ's settings (#1107) */
#include "../src/presets.h"
#ifdef HOST_PANEL_FIXTURES
/* Stable graph fixtures for panel regressions; retain the actual ROM preset/pattern tables. */
#include "../../build/panel-fixtures/panel_bank.h"
#endif
#include "../src/palette.h"            /* the palette's index (#1196): ui.c's NEXT bar, pal_ui.c (panel_test, fm1_ui.c) */
#include "../src/tempo_glo.h"
#include "factory_host.h"
/* the preset store (presetstore.c, #194) over 7 sectors of RAM flash (all 0xFF until host_ps_init), the pattern store
 * (patstore.c, #901) over its 4 (until host_pt_init), and the factory region (factory_host.h, #915: today's image) */
static uint8_t host_ps_flash[7u * 0x1000u], host_pt_flash[4u * 0x1000u];
static void fm1_wdt_feed(void) {}
static uint8_t *host_flash(uint32_t off, uint32_t n)   /* the RAM behind flash bytes off .. off + n, 0 none */
{
    if (off >= 0x99000u && off + n <= 0x99000u + sizeof host_ps_flash)
        return host_ps_flash + off - 0x99000u;
    if (off >= 0xDC000u && off + n <= 0xDC000u + sizeof host_pt_flash)
        return host_pt_flash + off - 0xDC000u;
    return host_fr(off, n);
}
static int st_read(uint32_t off, void *dst, uint32_t n)
{
    uint32_t i;
    const uint8_t *f = host_flash(off, n);
    if (!f)
        return -8;
    for (i = 0; i < n; i++)
        ((uint8_t *)dst)[i] = f[i];
    return 0;
}
static int st_erase(uint32_t off)
{
    uint32_t i;
    uint8_t *f = host_flash(off, 0x1000u);
    if (!f)
        return -8;
    for (i = 0; i < 0x1000u; i++)
        f[i] = 0xFFu;
    return 0;
}
static int st_prog(uint32_t off, const void *src, uint32_t n)
{
    uint32_t i;
    uint8_t *f = host_flash(off, n);
    if (!f)
        return -8;
    for (i = 0; i < n; i++)
        f[i] &= ((const uint8_t *)src)[i];
    return 0;
}
static uint16_t m1_crc16(const uint8_t *p, uint32_t n)
{
    uint16_t c = 0xFFFFu;
    while (n--) {
        uint32_t b;
        c ^= (uint16_t)(*p++ << 8);
        for (b = 0; b < 8u; b++)
            c = (uint16_t)(c & 0x8000u ? (c << 1) ^ 0x1021u : c << 1);
    }
    return c;
}
/* the factory content (factory.c, #915) over the region above: proto.c's status codes, name length and flash flag */
enum { S_OK, S_RANGE, S_CRC, S_LOAD, S_FLASH, S_CMD, S_NONE, S_FULL, S_MISSING, S_USED };
#define M1_NAME 20u
static uint8_t flash_ok = 1;
#include "../src/factory.c"
#include "../src/presetstore.c"
static void host_ps_init(void)
{
    uint32_t i;
    for (i = 0; i < sizeof host_ps_flash; i++)
        host_ps_flash[i] = 0xFFu;
    ps_scan();
}
/* the pattern store (#901): the bank's scratch and the record header patstore.c and patlink.c read (no bank here: no slot
 * links a stored pattern), then the store, off until host_pt_init turns it on (erased and formatted) */
#define M1_PATCH_MAX 3840u                 /* (proto.c's) */
static uint8_t sl_buf[M1_PATCH_MAX] __attribute__((aligned(4)));   /* slotstore.c's (word aligned: dp_body, drawer.c drw_st) */
static uint8_t m1_up[M1_PATCH_MAX];        /* (proto.c's: the store's scan keeps half its table there) */
static uint32_t pt_nsec = 4u;              /* slotstore.c's: the store over its 4 sectors here (0xDC000 .. 0xDFFFF) */
typedef struct { uint32_t magic, id, seq, len, crc; char name[20]; uint32_t rsv[2]; } sl_hdr_t;
static int sl_head(uint32_t id, sl_hdr_t *h, int check) { (void)id; (void)h; (void)check; return -1; }
#include "../src/patstore.c"
static void host_pt_init(void)
{
    pt_on = 1;
    pt_clear_all();
}
static int m1_preset_name(uint32_t dev, const char *name)
{
#ifdef HOST_DEFAULT_PATTERN_IMPL
    return host_preset_name(pv_bin, &pv_len, dev, name);
#else
    (void)dev; (void)name; m1_edited = 1; return 0;
#endif
}
static uint32_t host_preset_stored;         /* presets stored on the panel (#194) */
static uint32_t host_preset_structure;
static void m1_preset_stored(uint32_t structure, const char *name) { host_preset_structure = structure; (void)name; host_preset_stored++; }
static uint32_t host_glide[ENG_GLIDE_BYTES / 4u];   /* main.c's bank_buf: a preset load's glides (#1545) */
static uint8_t host_glide_held;                      /* ... while a palette switch or a SLOT_GET borrow keeps it */
static void *m1_glide_area(void) { return host_glide_held ? 0 : host_glide; }
#include "../src/font5x7.c"
#include "../src/font_bc.c"
static const uint8_t *m1_panel(void) { uint32_t at = eng_panel_at(pv_bin, pv_len); return at ? pv_bin + at : 0; }
static int m1_panel_label(uint32_t i, char *out) { return eng_panel_label(pv_bin, pv_len, i, out) > 0; }
#define BATT_START 900                     /* the battery (ui.c): full, no USB host (fm1_open's simulator has 900 too) */
#include "../src/sandbox_msg.h"
#include "../src/pad_map.h"
#include "../src/ui.c"
static uint32_t m1_pattern_origin(uint32_t mod, uint32_t pattern)
{
    uint32_t at = eng_origin_record(pv_bin, pv_len, mod, pattern);
    return at ? (uint32_t)pv_bin[at + 2u] | (uint32_t)pv_bin[at + 3u] << 8 | (uint32_t)pv_bin[at + 4u] << 16 | (uint32_t)pv_bin[at + 5u] << 24 : 0;
}
#ifndef HOST_ORIGIN_HOOK
#define host_origin_notify(mod, pattern, identity) ((void)0)
#define host_pattern_notify(mod, pattern, words, n) ((void)0)
#endif
static void host_set_origin(uint32_t mod, uint32_t pattern, uint32_t identity)
{
    uint32_t at = eng_origin_record(pv_bin, pv_len, mod, pattern), k;
    if (at) for (k = 0; k < 4u; k++) pv_bin[at + 2u + k] = (uint8_t)(identity >> (8u * k));
    host_origin_notify(mod, pattern, identity);
}
static void m1_clear_origin(uint32_t mod, uint32_t pattern) { host_set_origin(mod, pattern, 0); }
static int m1_default_pattern(uint32_t mod, uint32_t pattern, const uint32_t *words, uint32_t n, uint32_t identity)
{
#ifdef HOST_DEFAULT_PATTERN_IMPL
    return host_default_pattern(pv_bin, &pv_len, mod, pattern, words, n, identity);
#else
    if (!eng_origin_record(pv_bin, pv_len, mod, pattern) || !eng_pattern_set_notes(mod, pattern, words, n)) return 0;
    host_pattern_notify(mod, pattern, words, n);
    host_set_origin(mod, pattern, identity);
    return 1;
#endif
} /* preview SAVE uses the editor's mirrored notes; real device persistence is covered through proto.c */
#include "../src/pages_ui.c"
#include "../src/sandbox_ui.c"
static const uint8_t *pages_src(uint32_t *len) { *len = pv_len; return pv_bin; }
static uint32_t host_pages_capacity = sizeof pv_bin;
static uint32_t pages_capacity(void) { return host_pages_capacity; }
static uint32_t pv_gen = 1;               /* another patch in pv_bin: +1 */
static uint32_t pages_gen(void) { return pv_gen; }
/* the FX drawer rebuild (drawer.c): the rebuilt patch made in host_drw_buf (M1_PATCH_MAX, main.c's bank_buf), its switch at
 * once (no audio here) as main.c drw_poll does it: the engine loads it, then drw_commit; counted */
static uint8_t host_drw_buf[3840];
static uint32_t host_drw_switches, host_drw_told, host_drw_told_dev, host_drw_told_key;
static uint8_t *drw_buf(uint32_t *cap) { *cap = sizeof host_drw_buf; return host_drw_buf; }
static void drw_switch(uint32_t len)
{
    memcpy(pv_bin, host_drw_buf, len);
    pv_len = len;
    host_drw_switches++;
    if (!eng_load(pv_bin, pv_len))
        pv_gen++;
    drw_commit();
}
static void m1_drawer_now(uint32_t dev, uint32_t key, const char *name)
{
    (void)name;
    host_drw_told++;
    host_drw_told_dev = dev;
    host_drw_told_key = key;
}
/* The LEDs, as the HAL keeps them (one byte per matrix column, a bit per row: lit, dim glow, the mid level, breathing),
 * over a host matrix where row r, column p is id (r - 1) * FM1_NCOL + p: so the firmware's own LED code (seq_ui.c's
 * step cells, main.c's glows) lands here and host_led_mask reads it back by id (0..13 buttons, 14..40 keys). */
#define FM1_NCOL 11u
static const int8_t FM1_KEYMAP[6][FM1_NCOL] = {
    {-1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1},
    {0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10},
    {11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21},
    {22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32},
    {33, 34, 35, 36, 37, 38, 39, 40, -1, -1, -1},
    {-1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1},
};
static uint8_t fm1_led[FM1_NCOL], fm1_led_dim[FM1_NCOL], fm1_led_mid[FM1_NCOL], fm1_led_breath[FM1_NCOL];
static void host_led_set(uint8_t *a, uint32_t id, int on)
{
    if (id > 43u)
        return;
    if (on)
        a[id % FM1_NCOL] |= (uint8_t)(1u << (id / FM1_NCOL + 1u));
    else
        a[id % FM1_NCOL] &= (uint8_t)~(1u << (id / FM1_NCOL + 1u));
}
/* ids first .. first + 31 of one LED array as bits */
static uint32_t host_led_mask(const uint8_t *a, uint32_t first)
{
    uint32_t m = 0, i;
    for (i = 0; i < 32u && first + i < 41u; i++)
        if (a[(first + i) % FM1_NCOL] >> ((first + i) / FM1_NCOL + 1u) & 1u)
            m |= 1u << i;
    return m;
}
static void fm1_led_key(uint32_t id, int on) { host_led_set(fm1_led, id, on); fb_dirty |= 2; }
#ifndef HOST_LED_HOOKS                      /* (the wasm build lights them as main.c does) */
static void leds_avail(void) {}
static uint32_t host_oct_leds;              /* the OCT LEDs set again (panel_test.c: a load's octave reset) */
static void leds_octave(void) { host_oct_leds++; }
#else
static void leds_avail(void);
static void leds_octave(void);
#endif
static int host_updates, host_defaults;    /* UPDATE MODE / FACTORY RESET reached (panel_test.c) */
static void update_only(const char *why) { (void)why; host_updates++; }
static void defaults_now(void) { host_defaults++; }
#ifndef HOST_TEMPO_HOOK                     /* (the wasm build tells the page) */
static uint32_t host_tempo_told;            /* proto.c's TEMPO_NOW sent (panel_test.c) */
static void m1_tempo_now(void) { host_tempo_told++; }
#endif
/* MIDI learn (midi_learn.c, #1067): proto.c's edits of the mappings, on the previewed binary; a move's PARAM_NOW is the
 * harness's (panel_test.c, fm1_sim.c, the wasm build, ui_preview.c) */
static void m1_param_now(uint32_t mod, uint32_t par, int32_t v);
static uint32_t host_pads_told;             /* proto.c's PADS_NOW sent (the global pad map, #1067) */
static void m1_pads_now(void) { host_pads_told++; }
static uint32_t host_map_told, host_map_na;  /* proto.c's MAP_NOW sent (panel_test.c), and the controls its tail named */
static uint8_t host_map_also[9];
static void m1_map_now(uint32_t src, const uint8_t *also, uint32_t na)
{
    uint32_t k;
    (void)src;
    host_map_told++;
    host_map_na = na;
    for (k = 0; k < na && k < 9u; k++)
        host_map_also[k] = also[k];
}
static int m1_patch_map(uint32_t src, uint32_t mod, uint32_t par, uint32_t lo, uint32_t hi, int on)
{
    return eng_map_edit(pv_bin, &pv_len, 3840u, src, mod, par, lo, hi, on);
}
#include "../src/midi_learn.c"
#include "../src/menu.c"
/* what seq_ui.c reaches in proto.c and the HAL, for the preview */
static struct { uint32_t buttons; } fm1_in;
static void m1_track_name(uint32_t mod, char *out)     /* (proto.c's, on the previewed binary) */
{
    uint32_t at = eng_records_at(pv_bin, pv_len), i;
    for (i = 0; i < mod; i++)
        at += eng_rec_size(pv_bin, at);
    at += eng_rec_size(pv_bin, at) - DEFS[T_STEPS].ndata;
    for (i = 0; i < TRACK_NAME_MAX && pv_bin[at + i]; i++)
        out[i] = (char)pv_bin[at + i];
    out[i] = 0;
}
/* a DX7's voice in the previewed binary (proto.c's m1_voice_at, #1338), 0 if module mod is no DX7 */
static uint8_t *m1_voice_at(uint32_t mod)
{
    uint32_t at = eng_records_at(pv_bin, pv_len), i;
    if (!at || eng_type(mod) != T_DX7)
        return 0;
    for (i = 0; i < mod; i++)
        at += eng_rec_size(pv_bin, at);
    at += eng_rec_size(pv_bin, at) - DX7_NDATA;
    return at + DX7_NDATA <= pv_len ? pv_bin + at : 0;
}
static uint32_t host_voice_told;                    /* (panel_test.c: VOICE_NOW sent) */
/* a voice row turned (pages_ui.c dx7_turn): the engine's copies play it; the wasm build tells the page (HOST_VOICE_HOOK) */
static void m1_voice_edited(uint32_t mod)
{
    const uint8_t *v = m1_voice_at(mod);
    if (!v)
        return;
    eng_set_voice(mod, v);
    host_voice_told++;
#ifdef HOST_VOICE_HOOK
    host_voice_notify(mod, v);
#endif
}
static void m1_patch_step(uint32_t mod, uint32_t k, uint32_t b) { eng_steps_set(mod, k, b); }
static void m1_patch_notes(uint32_t mod) { (void)mod; }
static void m1_patch_patterns(void) {}             /* (the preview keeps no patch: the engine has the patterns and songs) */
static int m1_drum_name(uint32_t map, uint32_t r, char *out) { return eng_drum_name(pv_bin, pv_len, map, r, out); }
#ifndef HOST_STEP_HOOKS                     /* (the wasm build tells the page instead) */
static uint32_t host_track_told;                    /* (panel_test.c: TRACK_NOW sent) */
static void m1_track_now(uint32_t mod) { (void)mod; host_track_told++; }
static void m1_mute_now(uint32_t mod, int on) { (void)mod; (void)on; }
static void m1_arms_now(eng_mset_t mask) { (void)mask; }
static uint32_t host_pattern_told, host_song_told;   /* (panel_test.c: PATTERN_NOW / SONG_NOW sent) */
static void m1_pattern_now(void) { host_pattern_told++; }
static void m1_song_now(uint32_t s) { (void)s; host_song_told++; }
static uint32_t host_locks_told;                     /* (panel_test.c: LOCKS_NOW sent) */
static void m1_locks_now(uint32_t mod, uint32_t pat) { (void)mod; (void)pat; host_locks_told++; }
#endif
#ifndef HOST_STEP_HOOKS                     /* (the wasm build tells the page instead) */
static uint32_t host_op_told, host_op_last[4];       /* (panel_test.c: PATTERN_OP sent, and its op, from, to, hash) */
static void m1_pattern_op_now(uint32_t op, uint32_t from, uint32_t to, uint32_t hash)
{
    host_op_told++;
    host_op_last[0] = op;
    host_op_last[1] = from;
    host_op_last[2] = to;
    host_op_last[3] = hash;
}
#endif
static int host_patterns_room = 1;                   /* (panel_test.c: 0, the binary has no room: a copy is refused) */
static int m1_patterns_fit(void) { return host_patterns_room; }   /* (the preview keeps no patch) */
static uint32_t m1_track_npar(uint32_t mod) { (void)mod; return 0; }   /* (a double of pattern 1, D-838: the preview keeps no patch) */
static int m1_track_fit(uint32_t mod, int npar) { (void)mod; (void)npar; return host_patterns_room; }
static void m1_origins_drop(void)                    /* (clear all, #1178: every origin of the previewed binary cleared) */
{
    uint32_t at = eng_origins_at(pv_bin, pv_len), end = at ? eng_origins_end(pv_bin, pv_len, at) : 0;
    if (at)
        for (at += 2u; at < end; at += 6u)
            host_set_origin(pv_bin[at], pv_bin[at + 1u], 0);
}
static int m1_patch_locks(void) { return 1; }      /* (the preview keeps no patch: the engine has the locks) */
/* the pattern store's glue (patlink.c, #901) on the previewed binary: what proto.c sends stood in (its status codes above) */
static int m1_steps_write(uint32_t s, uint64_t omit) { (void)s; (void)omit; return 1; }   /* (the preview keeps no patch) */
static int m1_steps_sec(uint32_t s) { (void)s; return 1; }
static int m1_can_wide(void) { return 0; }                /* (pattern 1 never goes to the store in the preview, #1292) */
static int32_t m1_steps_cost(uint32_t s, uint64_t omit) { (void)s; (void)omit; return 0; }
static const char *m1_patch_name(void) { return "PREVIEW"; }
static int m1_patch_links(const uint8_t *s, uint32_t n) { (void)s; (void)n; return 1; }   /* (no links in the preview) */
static uint32_t host_link_told;             /* (panel_test.c: PAT_LINK_NOW sent) */
static void m1_pat_link_now(uint32_t p, uint32_t id, uint32_t hash) { (void)p; (void)id; (void)hash; host_link_told++; }
static void m1_track_pattern_now(uint32_t mod, uint32_t pattern) { (void)pattern; m1_track_now(mod); }
#define m1_cur pv_bin
#define m1_cur_len pv_len
#include "../src/patlink.c"
#undef m1_cur
#undef m1_cur_len
#ifdef HOST_THRU_HOOK                       /* (the wasm build: what the SEQ page sounds through a track also goes to the page) */
static void host_steps_thru(uint32_t module, uint32_t note, uint32_t vel);
#define eng_steps_thru host_steps_thru
#endif
#include "../src/seq_ui.c"
#ifdef HOST_THRU_HOOK
#undef eng_steps_thru
#endif
#include "../src/splash.c"
#include "../src/help_ui.c"

