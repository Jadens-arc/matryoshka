/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 morgulbrut */
/* The settings menu, after ui.c, pages_ui.c and sandbox_ui.c, before main.c:
 *
 * MENU (GLO; GLO again or HOME closes it; #395; its controls: web/src/controls.ts, #553): the FM-1's settings in tabs (MIDI: MIDI CHANNEL, CLOCK IN, MIDI OUT, CLOCK OUT; its second page: TRANSPORT IN, TRANSPORT OUT, #596, CLOCK IN DELAY, #870; its third: MIDI learn's LEARN, MAPPING, CLEAR, midi_learn.c, #1067). ALGO steps the tabs: MIDI, PANEL and SYSTEM
 * are pages of settings on K1..K4 (SYSTEM: UPDATE MODE, FACTORY RESET, QUICK START, OUTPUT; its second page: EDITOR, 3.5MM OUT, USB RETURN), drawn as a device page (pages_ui.c menu_tab_page; the knobs go through panel.c as on
 * a device page); INFO lists readings (drawn here) and GUIDE is a text SELECT scrolls (the ideas, D-248). The values are applied at once
 * and saved with the state (SAVE: main.c save bits; SAVE in the menu closes it). UPDATE MODE and FACTORY RESET (SYSTEM)
 * take a hold: a turn to the right arms the row for MENU_ARM_MS, GLO held 2 s then does it (menu_fire, from panel.c), so
 * a nudge never starts them. SELECT scrolls the GUIDE tab and does nothing on the others; OCT- and OCT+ do nothing in the
 * menu; PRESET steps the patches, PLAY held + PRESET sets the tempo as everywhere (D-914), ENV opens the environment
 * (D-249).
 *
 * The state is plain bytes the main loop writes. */

#include "controls.h"                              /* the controls table (web/src/controls.ts, #553): the hint line */

#ifndef FELUCCA_VERSION
#define FELUCCA_VERSION "v?"
#endif
static void leds_avail(void);
static void leds_octave(void);
static void update_only(const char *why);
static void defaults_now(void);

/* ---- settings menu */

static const char *const ROW_NAME[MR_COUNT] = {"LEDS", "KNOB ACCEL", "COUNT-IN", "MIDI CHANNEL", "CLOCK IN", "MIDI OUT",
                                              "VERSION", "CPU", "CPU PEAK", "BANK SLOTS", "BATTERY", "UPDATE MODE", "FACTORY RESET",
                                              "QUICK START", "TEMPO", "CLOCK OUT", "OUTPUT", "PROCESSOR", "EDITOR", "3.5MM OUT", "USB RETURN", "NAME",
                                              "TIME SIG", "LOW", "MID", "HIGH", "MID FREQ", "TRANSPORT IN", "TRANSPORT OUT", "LEARN", "MAPPING",
                                              "CLEAR"};
#define INFO_N 7u
static const uint8_t INFO_ROWS[INFO_N] = {MR_VERSION, MR_CPU, MR_PEAK, MR_SLOTS, MR_BATT, MR_CORES, MR_DEVICE_NAME};   /* the INFO tab's list, top down */
#define MENU_ARM_MS 5000u                               /* an armed SYSTEM row waits this long for GLO's hold */

static uint32_t cpu_peak;                       /* the highest CPU % since boot */
static uint32_t diag_us_peak;                   /* the longest audio ISR in us since the DIAG CPU page was last read (main.c m1_diag) */
static uint32_t update_arm;                     /* UPDATE MODE / FACTORY RESET: fm1_ms | 1 of the turn that armed menu_armed */

static uint32_t info_pos(uint32_t row)          /* a reading's place in the INFO list, INFO_N when it is not one */
{
    uint32_t k = 0;
    while (k < INFO_N && INFO_ROWS[k] != row)
        k++;
    return k;
}

static void menu_value(uint32_t row, char *out)
{
    static const char *const ONOFF[2] = {"OFF", "ON"};
    char *p = out;
    switch (row) {
    case MR_LEDS: p = put(p, cfg.leds == 0 ? "OFF" : cfg.leds == 1 ? "DIM LOW" : "DIM HIGH"); break;
    case MR_ACCEL: p = put(p, ONOFF[cfg.accel]); break;
    case MR_CIN: p = put(p, cfg.count_in == 0 ? "OFF" : cfg.count_in == 1 ? "1 BAR" : "2 BARS"); break;
    case MR_METER: p = put(p, METER_NAME[gt_meter]); break;   /* the time signature (#1011) */
    case MR_TEMPO: {                             /* GLOBAL or PATCH, and the tempo now as the footer shows it (#582);
                                                  * under MIDI clock (the footer: MIDI) EXT in its place, as GLOBAL EXT
                                                  * (D-907: GLOBAL MIDI would not fit the row's 10 characters) */
        int m = eng_find(T_FM1);
        p = put(p, gt_patch ? "PATCH" : "GLOBAL");
        *p++ = ' ';
        if (eng_clock_is_external()) {
            p = put(p, "EXT");
        } else {
            fmt_int(p, m >= 0 ? (eng_get_param((uint32_t)m, FM1_P_TEMPO) + 32768) >> 16 : 120);
            p += str_len(p);
        }
        break;
    }
    case MR_CPU:
        fmt_int(p, (int32_t)cpu_pct);
        p += str_len(p);
        *p++ = '%';
        break;
    case MR_SLOTS: {                             /* the occupied slots of the bank */
        uint64_t b = bank_mask;
        uint32_t n = 0;
        for (; b; b &= b - 1u)
            n++;
        fmt_int(p, (int32_t)n);
        p += str_len(p);
        p = put(p, " OF 64");
        break;
    }
    case MR_CH: {
        uint32_t c = cfg.ch;
        if (!c) {
            p = put(p, "OMNI");
        } else {
            fmt_int(p, (int32_t)c);
            p += str_len(p);
        }
        break;
    }
    case MR_CLOCK: p = put(p, ONOFF[cfg.clock_in]); break;
    case MR_MOUT: p = put(p, ONOFF[cfg.midi_out]); break;
    case MR_CLKOUT: p = put(p, ONOFF[cfg.clock_out]); break;
    case MR_TIN: p = put(p, ONOFF[cfg.transport_in]); break;
    case MR_TOUT: p = put(p, ONOFF[cfg.transport_out]); break;
    case MR_CLK_DELAY:                           /* CLOCK IN DELAY (#870): 0 MS .. 200 MS */
        fmt_int(p, cfg.clock_delay);
        p += str_len(p);
        p = put(p, " MS");
        break;
    case MR_MPE:                                 /* MPE (#1404): OFF; AUTO alone while no zone (no RPN 6 yet, or RPN 6 = 0);
                                                  * else AUTO or ON and the zone now, its member channels (2-16, CH 2), or NONE
                                                  * (ON: RPN 6 cleared it). The row's label, MPE EXP, is short enough that the
                                                  * widest (AUTO 2-16) leaves it whole */
        if (cfg.mpe == MPE_OFF) {
            p = put(p, "OFF");
            break;
        }
        if (cfg.mpe == MPE_AUTO && !mpe_zone_n) {
            p = put(p, "AUTO");
            break;
        }
        p = put(p, cfg.mpe == MPE_ON ? "ON " : "AUTO ");
        if (!mpe_zone_n) {
            p = put(p, "NONE");
        } else {
            p = put(p, mpe_zone_n == 1u ? "CH 2" : "2-");
            if (mpe_zone_n > 1u) {
                fmt_int(p, 1 + (int32_t)mpe_zone_n);
                p += str_len(p);
            }
        }
        break;
    case MR_VEL_LEVEL:                           /* VEL TO LEVEL (D-1460): OFF, 5% .. 100% */
        if (!cfg.vel_level) {
            p = put(p, ONOFF[0]);
            break;
        }
        fmt_int(p, cfg.vel_level);
        p += str_len(p);
        *p++ = '%';
        break;
    case MR_QUANT: p = put(p, cfg.quantize == ENG_QUANT_OFF ? "OFF" : cfg.quantize == ENG_QUANT_HALF ? "50%" : "100%"); break;   /* (D-843) */
    case MR_QUICK: p = put(p, ONOFF[cfg.quick]); break;
    case MR_OUTPUT: p = put(p, out_mono == 2u ? "MONO L" : out_mono ? "MONO" : "STEREO"); break;
    case MR_EDITOR: p = put(p, cfg.editor_ignore ? "IGNORE" : "ALLOW"); break;
    case MR_OUT35: p = put(p, ONOFF[!out_off]); break;
    case MR_USB_RETURN: fmt_int(p, di_level); p += str_len(p); *p++='%'; break;
    case MR_EQ_LOW:                              /* the master EQ's gains (#1107): 0 DB, +1.5 DB, -12.0 DB */
    case MR_EQ_MID:
    case MR_EQ_HIGH: {
        int32_t g = (int8_t)(row == MR_EQ_LOW ? meq_low : row == MR_EQ_MID ? meq_mid : meq_high), a = g < 0 ? -g : g;
        if (g)
            *p++ = g < 0 ? '-' : '+';
        fmt_int(p, a / 2);
        p += str_len(p);
        if (g) {
            *p++ = '.';
            *p++ = a & 1 ? '5' : '0';
        }
        p = put(p, " DB");
        break;
    }
    case MR_EQ_FREQ: {                           /* 100 HZ .. 890 HZ, 1.0 KHZ .. 8.1 KHZ */
        int32_t hz = (int32_t)(meq_hz(meq_freq) + 0.5f);
        if (hz < 1000) {
            fmt_int(p, hz);
            p += str_len(p);
            p = put(p, " HZ");
        } else {
            hz = (hz + 50) / 100;
            fmt_int(p, hz / 10);
            p += str_len(p);
            *p++ = '.';
            *p++ = (char)('0' + hz % 10);
            p = put(p, " KHZ");
        }
        break;
    }
    case MR_DEVICE_NAME: p=put(p, di_name[0] ? di_name : "Matryoshka"); break;
    case MR_VERSION: p = put(p, FELUCCA_VERSION); break;
    case MR_CORES: p = put(p, cores_up == 2 ? "2 CORES" : "1 CORE"); break;   /* (#271: main.c c1_poll) */
    case MR_BATT: {                              /* the smoothed reading (0..1023) and the bars it gives (ui.c ui_battery) */
        uint8_t s = batt_shown();
        if (s == BATT_NONE) {
            p = put(p, "-");
            break;
        }
        fmt_int(p, batt_raw());
        p += str_len(p);
        p = put(p, "  ");
        if (s == BATT_USB) {
            p = put(p, "USB");
        } else {
            *p++ = (char)('0' + s);
            p = put(p, "/3");
        }
        break;
    }
    case MR_PEAK:
        fmt_int(p, (int32_t)cpu_peak);
        p += str_len(p);
        *p++ = '%';
        break;
    case MR_LEARN: case MR_MAPS: case MR_MAP_CLEAR:
    case MR_PADS_ON: case MR_PAD_ROW: case MR_PAD_CLEAR: map_value(row, out); return;   /* (MIDI learn, the pad map: midi_learn.c) */
    default: p = put(p, menu_armed == row ? "HOLD GLO" : "TURN >"); break;   /* (UPDATE MODE, FACTORY RESET, CLEAR ALL) */
    }
    *p = 0;
}

#define MENU_Y 68u                                      /* the INFO list: the first row's top, the rows' pitch */
#define MENU_PITCH 21u
#define MENU_ROW_H 20u
#define MENU_TXT 1u                                     /* a row's text below its top */

/* a reading's value alone, over the old one, on the INFO tab (text_bc paints its field's background with each
 * scanline: no blink) */
static void menu_value_draw(uint32_t row)
{
    char val[24];
    uint32_t k = info_pos(row), y = MENU_Y + k * MENU_PITCH;
    if (k >= INFO_N || page != PAGE_MENU || menu_tab != MT_INFO)
        return;
    menu_value(row, val);
    text_bc(&FONT_M, row == MR_DEVICE_NAME ? 65 : 150, y + MENU_TXT, val, C_FG, C_BG, row == MR_DEVICE_NAME ? 163 : 78, TA_RIGHT);
}

static void menu_row_draw(uint32_t row)         /* an INFO row: the name and its value (nothing is selected there) */
{
    uint32_t y = MENU_Y + info_pos(row) * MENU_PITCH;
    lcd_fill(6, y, 228, MENU_ROW_H, C_BG);
    text_bc(&FONT_M, 14, y + MENU_TXT, ROW_NAME[row], C_DIM, C_BG, 136, TA_LEFT);
    menu_value_draw(row);
}

/* the GUIDE tab (D-248): the GUIDE's lines of the factory region's HELP section (D-1466; factory.c fc_help, its strings
 * from CTL_NLINES on; web/src/fm1-guide.ts says their rules: at most MAN_COLS characters after a style marker), MAN_VIS
 * from man_top, SELECT scrolls. Without the section the GUIDE is HELP_NONE, which the controls sheet shows too
 * (help_ui.c): its first character is a style marker as well */
#define MAN_COLS 35u
static const char *const HELP_NONE[3] = {"#HELP NEEDS THE FACTORY CONTENT", " INSTALL IT FROM THE EDITOR:", " CONNECT TO MATRYOSHKA.LOL"};
#define HELP_NONE_N ((uint32_t)(sizeof HELP_NONE / sizeof HELP_NONE[0]))
#define MAN_Y 70u
#define MAN_VIS 10u
#define MAN_PITCH 14u
static uint32_t man_top;

static uint32_t man_n(void)                         /* the GUIDE's lines */
{
    uint32_t n = fc_help_guide(fc_help());
    return n ? n : HELP_NONE_N;
}

static void manual_draw(void)
{
    uint32_t at = fc_help(), n = fc_help_guide(at), i, h = MAN_VIS * MAN_PITCH, thumb, ty;
    char b[MAN_VIS][MAN_COLS + 5u];                 /* the visible lines, each block read once (fc_help_str) */
    int ok = at && fc_help_str(at, CTL_NLINES + man_top, MAN_VIS, b[0], sizeof b[0]) >= 0;
    if (!n)
        n = HELP_NONE_N;
    for (i = 0; i < MAN_VIS; i++) {
        uint32_t k = man_top + i, y = MAN_Y + i * MAN_PITCH, c = 0, nm = 0, w;
        uint16_t col = C_FG;
        const char *s = k >= n ? "" : !at ? HELP_NONE[k] : ok ? b[i] : "";
        if (s[0] == '#')
            col = C_ACC;
        else if (s[0] == '~')
            col = C_DIM;
        else if (s[0] == ' ' && s[1] != ' ')         /* "NAME: text": the name (up to a colon in the first 18) in the accent colour */
            while (s[1u + c] && c < 18u && s[1u + c] != ':')
                c++;
        if (s[0] == ' ' && s[1] != ' ' && s[1u + c] == ':')
            nm = c + 1u;
        if (!s[0]) {
            lcd_fill(10, y, 220, MAN_PITCH, C_BG);
            continue;
        }
        w = nm ? text_bcn(&FONT_S, 10, y, s + 1, (int32_t)nm, C_ACC, C_BG, 0, TA_LEFT) : 0u;
        text_bc(&FONT_S, 10u + w, y, s + 1 + nm, col, C_BG, 218u - w, TA_LEFT);
    }
    thumb = h * MAN_VIS / n;                        /* the scroll bar at the right */
    thumb = thumb < 8u ? 8u : thumb > h ? h : thumb;
    ty = n > MAN_VIS ? (h - thumb) * man_top / (n - MAN_VIS) : 0u;
    lcd_fill(232, MAN_Y, 3, h, C_TRACK);
    lcd_fill(232, MAN_Y + ty, 3, thumb, C_ACC);
}

static void manual_scroll(int32_t s)
{
    int32_t t = (int32_t)man_top + s, max = (int32_t)man_n() - (int32_t)MAN_VIS;
    t = t > max ? max : t;
    t = t < 0 ? 0 : t;
    if ((uint32_t)t != man_top) {
        man_top = (uint32_t)t;
        ui_dirty = 1;
    }
}

/* the INFO and GUIDE tabs (view_draw; a settings tab is drawn as a device page, pages_ui.c pages_draw): the tab chips
 * under the top bar, the open one in seafoam, the title, then the list or the text */
static void menu_draw(int full)
{
    static uint8_t shown = 255;
    uint32_t t, r, y = MENU_Y + INFO_N * MENU_PITCH, x = 6;   /* (y: below the last row) */
    if (full || shown != menu_tab) {                /* (a new tab: the page is cleared, the hint changes) */
        lcd_fill(0, BAR_H, 240, 240u - BAR_H, C_BG);
        text_bc(&FONT_S, 8, 222, menu_tab == MT_GUIDE ? HINT_MENU_GUIDE : HINT_MENU_INFO, C_HINT, C_BG, 226, TA_LEFT);   /* (controls.h) */
        shown = menu_tab;
    }
    for (t = 0; t < MT_COUNT; t++) {     /* the tabs: chips, the open one in seafoam (as a device's pages; six fit in 240) */
        uint32_t w = text_w(&FONT_S, MENU_TAB_NAME[t], -1) + 10u;
        text_bc(&FONT_S, x, 24, MENU_TAB_NAME[t], t == menu_tab ? C_BG : C_DIM, t == menu_tab ? 0x7E38u : C_TRACK, w, TA_CENTER);
        x += w + 2u;
    }
    text_bc(&FONT_L, 8, 42, menu_tab == MT_GUIDE ? "Guide" : "Info", C_ACC, C_BG, 200, TA_LEFT);
    if (menu_tab == MT_GUIDE) {
        manual_draw();
        return;
    }
    for (r = 0; r < INFO_N; r++)
        menu_row_draw(INFO_ROWS[r]);
    if (y < 218u)
        lcd_fill(0, y, 240, 218u - y, C_BG);
}

static void menu_open(void)             /* GLO (panel.c): the menu on MIDI, nothing armed (#395) */
{
    menu_tab = MT_MIDI;
    menu_page2 = 0;
    menu_armed = MR_COUNT;
    update_arm = 0;
}

/* GLO held 2 s in the menu (panel.c panel_edges): the SYSTEM row a turn armed, while its MENU_ARM_MS last. 1 = taken */
static int menu_fire(void)
{
    uint32_t row = menu_armed;
    if (row == MR_COUNT || fm1_ms - (update_arm & ~1u) > MENU_ARM_MS)
        return 0;
    menu_armed = MR_COUNT;
    update_arm = 0;
    ui_dirty = 1;
    if (test_input_recent()) {                      /* the device test mode (#291): a script never wipes or leaves the FM-1 */
        ui_msg(MSG_TEST_REFUSED, 2000);
        return 1;
    }
    if (row == MR_UPDATE)
        update_only("FROM THE MENU");
    else if (row == MR_PADS_CLEAR)
        pad_clear_now();
    else
        defaults_now();
    return 1;
}

static void setting_step(uint32_t row, int32_t s)       /* a setting's next / previous value (the menu's and GLO's rows) */
{
    int up = s > 0;
    int32_t d = s > 0 ? 1 : -1;
    switch (row) {
    case MR_LEDS: {
        int32_t v = (int32_t)cfg.leds + d;
        cfg.leds = (uint8_t)(v < 0 ? 0 : v > 2 ? 2 : v);
        leds_avail();
        break;
    }
    case MR_ACCEL: cfg.accel = (uint8_t)up; break;
    case MR_CIN: {                                      /* REC's count-in (#414): OFF, 1 BAR, 2 BARS */
        int32_t v = (int32_t)cfg.count_in + d;
        cfg.count_in = (uint8_t)(v < 0 ? 0 : v > 2 ? 2 : v);
        break;
    }
    case MR_CH: {
        int32_t v = (int32_t)cfg.ch + d;
        cfg.ch = (uint8_t)(v < 0 ? 0 : v > 16 ? 16 : v);
        break;
    }
    case MR_CLOCK: cfg.clock_in = (uint8_t)up; break;
    case MR_MOUT: cfg.midi_out = (uint8_t)up; break;
    case MR_CLKOUT: cfg.clock_out = (uint8_t)up; break;  /* MIDI clock out (#473; without MIDI OUT too, #596) */
    case MR_TIN: cfg.transport_in = (uint8_t)up; break;  /* MIDI Start / Continue / Stop / Song Position in (#596) */
    case MR_TOUT: cfg.transport_out = (uint8_t)up; break;   /* PLAY's Start / Continue / Stop / Song Position out (#596) */
    case MR_CLK_DELAY: {                                /* CLOCK IN DELAY (#870, clock_in.h): a millisecond a click */
        int32_t v = (int32_t)cfg.clock_delay + s;
        cfg.clock_delay = (uint8_t)(v < 0 ? 0 : v > (int32_t)CIN_DELAY_MAX ? (int32_t)CIN_DELAY_MAX : v);
        break;
    }
    case MR_MPE: {                                      /* MPE (#1404, experimental): OFF / AUTO / ON, midi_input.h takes the zone at its next drain */
        int32_t v = (int32_t)cfg.mpe + d;
        cfg.mpe = (uint8_t)(v < MPE_OFF ? MPE_OFF : v > MPE_ON ? MPE_ON : v);
        break;
    }
    case MR_VEL_LEVEL: {                                /* VEL TO LEVEL (D-1460): VEL_LEVEL_STEP % a click, to the engine now */
        int32_t v = (int32_t)cfg.vel_level + s * (int32_t)VEL_LEVEL_STEP;
        cfg.vel_level = (uint8_t)(v < 0 ? 0 : v > 100 ? 100 : v);
        vel_level_apply();
        break;
    }
    case MR_QUANT: {                                    /* QUANTIZE (D-843): 100% / 50% / OFF, to the engine now */
        int32_t v = (int32_t)cfg.quantize + d;
        cfg.quantize = (uint8_t)(v < ENG_QUANT_FULL ? ENG_QUANT_FULL : v > ENG_QUANT_OFF ? ENG_QUANT_OFF : v);
        quantize_apply();
        break;
    }
    case MR_QUICK: cfg.quick = (uint8_t)up; break;  /* the quick start after power-on (D-240, D-247) */
    case MR_OUTPUT: {                                   /* STEREO, MONO (the sum on both sides), MONO L (on the left only), #612 */
        int32_t v = (int32_t)out_mono + d;
        out_mono = (uint8_t)(v < 0 ? 0 : v > 2 ? 2 : v);
        break;
    }
    case MR_EDITOR:                                     /* ALLOW, IGNORE (#702): a linked editor hears it at once (INFO's
                                                         * flags) and lets go; the firmware itself refuses nothing */
        if ((uint32_t)up != cfg.editor_ignore) {
            cfg.editor_ignore = (uint8_t)up;
            editor_info_due = 1;                        /* (main.c editor_poll: INFO, once the editor said HELLO) */
        }
        break;
    case MR_USB_RETURN: { int32_t v=(int32_t)di_level+d; di_level=(uint8_t)(v<0 ? 0 : v>100 ? 100 : v); break; }
    case MR_OUT35: out_off = (uint8_t)!up; break;      /* ON, OFF (#631, D-925): the speaker and the jack; USB audio plays on */
    case MR_TEMPO:                                      /* GLOBAL, PATCH (D-907): kept 5 s later, without SAVE */
        if ((uint32_t)up != gt_patch) {
            gt_set((uint32_t)up, 0u, fm1_ms);
            m1_tempo_now();
        }
        break;
    case MR_METER: {                                    /* TIME SIG (#1011): one meter a click, no wrap; kept 5 s later, without SAVE */
        int32_t v = (int32_t)gt_meter + d;
        v = v < 0 ? 0 : v > (int32_t)METER_N - 1 ? (int32_t)METER_N - 1 : v;
        if ((uint32_t)v != gt_meter) {
            gt_set_meter((uint32_t)v, fm1_ms);
            m1_tempo_now();
        }
        break;
    }
    case MR_EQ_LOW:                                     /* the master EQ (#1107): half a decibel a click; kept 5 s later, */
    case MR_EQ_MID:                                     /* without SAVE, as TEMPO (tempo_glo.h gt_changed) */
    case MR_EQ_HIGH: {
        volatile uint8_t *g = row == MR_EQ_LOW ? &meq_low : row == MR_EQ_MID ? &meq_mid : &meq_high;
        uint8_t v = meq_gain_of((int8_t)*g + s);
        if (v != *g) {
            *g = v;
            gt_changed(fm1_ms);
        }
        break;
    }
    case MR_EQ_FREQ: {                                  /* MID FREQ: a sixth of an octave a click */
        int32_t v = (int32_t)meq_freq + s;
        v = v < 0 ? 0 : v > (int32_t)MEQ_FREQS - 1 ? (int32_t)MEQ_FREQS - 1 : v;
        if ((uint32_t)v != meq_freq) {
            meq_freq = (uint8_t)v;
            gt_changed(fm1_ms);
        }
        break;
    }
    case MR_UPDATE:
    case MR_DEFAULTS:
    case MR_PADS_CLEAR:                             /* a turn right arms the row for GLO's hold (menu_fire), left disarms it */
        menu_armed = MR_COUNT;
        update_arm = 0;
        if (!up)
            break;
        if (test_input_recent()) {                  /* the device test mode (#291): a script never wipes or leaves the FM-1 */
            ui_msg(MSG_TEST_REFUSED, 2000);
            break;
        }
        menu_armed = (uint8_t)row;
        update_arm = fm1_ms | 1u;
        ui_msg(row == MR_UPDATE ? MSG_HOLD_UPDATE : row == MR_PADS_CLEAR ? MSG_HOLD_PADS : MSG_HOLD_RESET, MENU_ARM_MS);   /* (26 characters) */
        break;
    case MR_LEARN:
    case MR_MAPS:
    case MR_MAP_CLEAR:                              /* MIDI learn (midi_learn.c, #1067): LEARN turned right starts learn mode (D-939) */
    case MR_PADS_ON:
    case MR_PAD_ROW:
    case MR_PAD_CLEAR:                              /* the pad map (midi_learn.c, #1067) */
        map_step(row, s);
        break;
    default: break;
    }
    ui_dirty = 1;
}

static void menu_tab_go(int32_t s)                      /* ALGO: the next / previous tab, drawn whole (another layout); MIDI
                                                        * takes three steps, its pages 1/3..3/3 (#596, #1067), PANEL and
                                                        * SYSTEM two, 1/2 and 2/2 (#702, #1011) */
{
    if (s > 0 ? menu_page2 + 1u < menu_pages(menu_tab) : menu_page2 > 0u) {
        menu_page2 = (uint8_t)(s > 0 ? menu_page2 + 1u : menu_page2 - 1u);
    } else {
        menu_tab = (uint8_t)((menu_tab + (s > 0 ? 1u : MT_COUNT - 1u)) % MT_COUNT);
        menu_page2 = (uint8_t)(s < 0 ? menu_pages(menu_tab) - 1u : 0u);
    }
    menu_armed = MR_COUNT;
    update_arm = 0;
    ui_dirty = 2;
    if (!menu_page())                               /* a text tab after a settings tab: the top bar over the coral header's
                                                     * rows (a settings tab paints its own header with the page) */
        header_draw();
}

/* the encoders while the menu is open (panel.c panel_encoders): ALGO the tab, SELECT scrolls the guide; a settings
 * tab's K1..K4 go on in panel.c as a device page's (pages_turn) */
static void menu_knobs(const int32_t *st)
{
    if (st[1])
        menu_tab_go(st[1]);
    if (st[0] && menu_tab == MT_GUIDE)
        manual_scroll(st[0]);
}

/* the CPU load (INFO's CPU and CPU PEAK rows): the peak ISR time of the last half second, in % of the 128 frame half
 * buffer (2.9 ms). On an idle INFO tab only the two values are redrawn, not the page (#146). */
static void cpu_poll(void)
{
    static uint32_t t0;
    uint32_t pct, peak = cpu_peak;
    int shown;
    if (fm1_ms - t0 < 500u)
        return;
    t0 = fm1_ms;
    pct = eng_us_max * 100u / 2902u;
    if (eng_us_max > diag_us_peak)
        diag_us_peak = eng_us_max;
    eng_us_max = 0;
    if (pct > 999u)
        pct = 999u;
    if (pct > cpu_peak)
        cpu_peak = pct;
    shown = page == PAGE_MENU && menu_tab == MT_INFO && !ui_dirty;   /* (a pending redraw shows them anyway) */
    if (pct != cpu_pct) {
        cpu_pct = pct;
        if (shown)
            menu_value_draw(MR_CPU);
    }
    if (cpu_peak != peak && shown)
        menu_value_draw(MR_PEAK);
}

/* the battery on screen (ui.c ui_battery set it): by the loop's drawing (panel_draw), never by a key. LOW BATTERY in the
 * bar once, the cell in the top bar when its level changed, MENU > INFO > BATTERY's value when the reading changed */
static void batt_draw(void)
{
    static int32_t raw_shown = -1;
    static uint8_t lvl_shown = BATT_NONE - 1u;
    if (booting)
        return;
    if (batt_low_due) {
        batt_low_due = 0;
        ui_msg(MSG_LOW_BATTERY, 3000);
    }
    batt_mark_sync();
    if (batt_raw() != raw_shown || batt_shown() != lvl_shown) {
        raw_shown = batt_raw();
        lvl_shown = batt_shown();
        if (page == PAGE_MENU && menu_tab == MT_INFO && !ui_dirty)   /* (a pending redraw shows it anyway) */
            menu_value_draw(MR_BATT);
    }
}
