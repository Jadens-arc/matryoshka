/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 morgulbrut */
/* Renders the device's LCD (firmware/src/ui.c) on the host into a PPM image, to look at the layout without a device.
 *   ui_preview OUT.ppm PRESET_INDEX [SELECTED_MODULE or DEVICE:PAGE [OCTAVE [PAGE [STEP [MENU_TAB [GUIDE_LINE [POLY]]]]]]]
 * Environment: PATCHTOAST=1 PRESET's toast (the factory bank's slot; BANK=n: a bank of n filled slots instead, the patch
 * in slot SLOT, default the preset index), SANDBOX=1 sandbox mode before the editor's first page (the card), SANDBOX=2
 * with a page of the editor's (MIDIOUT=0: MENU > MIDI OUT off; SAVED=1 no unsaved edits, ARMED=1 a device armed), SANDBOX=3
 * an older editor's page, BATT=0..3 or 4 (USB) the battery's level, HELP=quick the quick
 * start or HELP=sheet the controls sheet over the page (HELP_TAB=1 its EVERYWHERE tab, HELP_TOP=n scrolled n rows); on the SEQ page
 * STEPS_LEN=n the track's length, HELD=k step k held, ARM=1 the track armed (#450); PAGE 11 the SONG page; MSG=text a message in the bar;
 * ENVPAGE=1 the environment page; EXTCLK=1 MIDI clock sets the tempo; PATCHFILE=path plays that patch binary instead of the preset (PRESET_INDEX still names a slot)
 * tools/ui_preview.sh converts the image to PNG. With UI_PREVIEW_LIB defined it is only the host's stand-ins and the UI
 * (host_ui.h; panel_test.c includes it so). */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#define memset m_memset                     /* libc.c defines the freestanding versions */
#define memcpy m_memcpy
#define memcmp m_memcmp
#include "../src/libc.c"
#undef memset
#undef memcpy
#undef memcmp

#include "host_ui.h"

#ifndef UI_PREVIEW_LIB
static void m1_param_now(uint32_t mod, uint32_t par, int32_t v) { (void)mod; (void)par; (void)v; }   /* (host_ui.h: a harness's) */
static void screen_back(void) {}                   /* (panel.c's: midi_learn.c leaves the menu as a learn starts) */
static uint32_t pal_preset(uint32_t pos, char *out) { (void)pos; out[0] = 0; return 0; }   /* (no palette here: ui.c's NEXT bar) */
int main(int argc, char **argv)
{
    uint32_t i, p;
    FILE *f;
    if (argc < 3)
        return 2;
    p = (uint32_t)atoi(argv[2]);
    if (p >= N_PRESETS) {
        fprintf(stderr, "no such preset\n");
        return 1;
    }
    {   /* a copy of the preset; with argv[9] (parts, 1..8) all its modules go into one poly group of that many parts */
        uint8_t *bin = pv_bin;
        uint32_t len = PRESET_LIST[p].len;
        if (lz_unpack(PRESET_LIST[p].lz, PRESET_LIST[p].lz_len, bin, sizeof pv_bin) != (int32_t)len) {
            fprintf(stderr, "preset %u does not unpack\n", p);
            return 1;
        }
        if (argc > 9 && !bin[3] && len + ENG_GROUP_REC + bin[2] <= sizeof pv_bin) {
            uint32_t extra = ENG_GROUP_REC + bin[2];
            memmove(bin + 8 + extra, bin + 8, len - 8u);
            memset(bin + 8, 0, extra);
            bin[3] = 1;
            bin[8] = (uint8_t)atoi(argv[9]);
            for (i = 0; i < ENG_MAX_PARTS; i++)
                bin[8 + 4 + 5 * i + 4] = 100;      /* each part's level */
            for (i = 0; i < bin[2]; i++)
                bin[8 + ENG_GROUP_REC + i] = 1;  /* eng_load keeps delay, reverb, chorus, granular and output out */
            len += extra;
        }
        if (getenv("PATCHFILE")) {                          /* a patch binary from a file instead (a golden kit, a panel fixture) */
            FILE *pf = fopen(getenv("PATCHFILE"), "rb");
            if (!pf) {
                fprintf(stderr, "no such file\n");
                return 1;
            }
            len = (uint32_t)fread(bin, 1, sizeof pv_bin, pf);
            fclose(pf);
        }
        pv_len = len;
        if (eng_load(bin, len)) {
            fprintf(stderr, "eng_load failed\n");
            return 1;
        }
    }
    {   /* one block, so the modules have computed their effective parameters */
        static int32_t l[128], r[128];
        eng_render(l, r, 128);
    }
    sel = argc > 3 ? (uint32_t)atoi(argv[3]) : 0u;
    if (argc > 3 && strchr(argv[3], ':'))                   /* the device page: DEVICE:PAGE */
        pages_focus((uint32_t)atoi(argv[3]), (uint32_t)atoi(strchr(argv[3], ':') + 1));
    if (getenv("PATCHTOAST")) {                             /* PRESET's toast (#170) */
        uint32_t n = getenv("BANK") ? (uint32_t)atoi(getenv("BANK")) : N_PRESETS;
        pages_ensure();                                     /* (a fresh patch would end it) */
        bank_mask = n >= 64u ? ~(uint64_t)0 : ((uint64_t)1 << n) - 1u;
        cur_preset = getenv("SLOT") ? (uint32_t)atoi(getenv("SLOT")) - 1u : p;
        fm1_ms = 1;
        toast_start();
    }
    if (getenv("BATT")) {                                   /* the battery's level (4: USB) */
        int b = atoi(getenv("BATT"));
        batt_usb = b == 4;
        batt_lvl = (uint8_t)(b >= 0 && b <= 3 ? b : 3);
    }
    octave = argc > 4 ? atoi(argv[4]) : 0;
    page = argc > 5 ? (uint8_t)atoi(argv[5]) : 0u;          /* 5: menu, 8: SEQ (SELECTED_MODULE = the track) */
    if (argc > 6)                                           /* the transport running */
        eng_transport(atoi(argv[6]) != 0);
    if (page == PAGE_SEQ) {                                 /* the SEQ page: the track, a muted one, the playhead some steps in */
        static int32_t l[128], r[128];
        seq_trk = (uint8_t)sel;
        if (eng_steps_count() > 2)
            eng_steps_mute((uint32_t)eng_steps_module(2), 1);
        for (i = 0; i < 300u; i++)
            eng_render(l, r, 128);
        seq_rec = argc > 7 && atoi(argv[7]) != 0;
        if (getenv("STEPS_LEN") && eng_steps_module(seq_trk) >= 0)
            eng_set_param((uint32_t)eng_steps_module(seq_trk), STEPS_P_LEN, atoi(getenv("STEPS_LEN")) << 16);
        if (getenv("ARM"))                                  /* ARM=1: the track armed, as opening the page arms it (#395) */
            seq_arm_shown(0);
        if (getenv("HELD"))
            seq_held = (int8_t)atoi(getenv("HELD"));
        if (getenv("STEPREC") && eng_steps_module(seq_trk) >= 0) {   /* STEPREC=n: step record on step n (#532), the view on
                                                     * its 16 steps */
            sr_on = 1;
            sr_trk = seq_trk;
            sr_gen = eng_generation();
            sr_k = (uint8_t)(atoi(getenv("STEPREC")) - 1);
            seq_pg = (uint8_t)(sr_k / 16u);
        }
    }
    if (page == PAGE_SONG)                                  /* the SONG page (#375) */
        song_prep();
    booting = 0;
    if (argc > 7) {                                         /* page 5: the menu's tab (3 = EQ, 5 = GUIDE) */
        int t = atoi(argv[7]);
        menu_tab = (uint8_t)(t < 0 ? 0 : t >= MT_COUNT ? MT_COUNT - 1 : t);
        if (t >= 12 && t <= 14) {                           /* 12: SYSTEM's second page (#702), 13: PANEL's (#1011; VELLEVEL=% sets
                                                             * VEL TO LEVEL, D-1460), 14: MIDI's (#596; CLKDELAY=ms sets CLOCK IN
                                                             * DELAY, #870; MPE=n: MPE ON with n member channels, MPEMODE=0/1/2
                                                             * OFF / AUTO / ON instead, #1404) */
            menu_tab = t == 12 ? MT_SYSTEM : t == 13 ? MT_PANEL : MT_MIDI;
            menu_page2 = 1;
            if (getenv("CLKDELAY"))
                cfg.clock_delay = (uint8_t)atoi(getenv("CLKDELAY"));
            if (getenv("MPE")) {
                cfg.mpe = MPE_ON;
                mpe_zone_n = (uint8_t)atoi(getenv("MPE"));
            }
            if (getenv("MPEMODE"))
                cfg.mpe = (uint8_t)atoi(getenv("MPEMODE"));
            if (getenv("VELLEVEL"))
                cfg.vel_level = (uint8_t)atoi(getenv("VELLEVEL"));
        }
    }
    if (argc > 8) {                                         /* .. and the first line of the manual */
        int t = atoi(argv[8]), max = (int)man_n() - (int)MAN_VIS;
        man_top = (uint32_t)(t < 0 ? 0 : t > max ? max : t);
    }
    patch_label = PRESET_LIST[p].name;
    if (getenv("MIDIOUT"))
        cfg.midi_out = (uint8_t)atoi(getenv("MIDIOUT"));
    if (getenv("EXTCLK"))                                   /* MIDI clock sets the tempo (the menu's TEMPO row: GLOBAL EXT) */
        eng_clock_external(1);
    if (getenv("OUT35"))                                    /* OUT35=0: GLO > SYSTEM > 3.5MM OUT OFF, its mark in the footer (#631) */
        out_off = (uint8_t)!atoi(getenv("OUT35"));
    if (getenv("SANDBOX")) {                                /* sandbox mode: the card, or (2) a page of the editor's, (3) an
                                                             * older editor's (no device, group or tempo fields) */
        sandbox_live(1, 5000);
        if (atoi(getenv("SANDBOX")) >= 2) {
            static sb_page_t s;
            static const char *const LAB[3] = {"Cutoff", "Resonance", "Wave"}, *const VAL[3] = {"2.40", "0.62", "SAW"};
            static const uint8_t POS[3] = {150, 158, 0};
            uint32_t k;
            s.rows = 7;
            s.index = 2;
            s.count = 5;
            strcpy(s.patch, "Sol 29N XL");
            strcpy(s.dev, "Sol filter");
            strcpy(s.page, "FILTER 1/2");
            for (k = 0; k < 3u; k++) {
                strcpy(s.label[k], LAB[k]);
                strcpy(s.value[k], VAL[k]);
                s.pos[k] = POS[k];
                s.steps[k] = k == 2u ? 4u : 0u;
            }
            strcpy(s.unit[0], "kHz");
            if (atoi(getenv("SANDBOX")) == 3)
                sb_guess(&s);
            else {                                          /* the third of five devices, its second group of three, the
                                                             * group's first page of two; 128 bpm, edited, nothing armed */
                s.ext = 1;
                s.ndev = 5;
                s.dev_at = 2;
                s.ngroup = 3;
                s.group_at = 1;
                s.npage = 2;
                s.page_at = 0;
                s.tempo = 128;
                s.flags = getenv("SAVED") ? 0u : SB_UNSAVED;
                s.armed = getenv("ARMED") ? 1u : 0u;
            }
            m1_sandbox(&s);
        }
    }
    if (getenv("ENVPAGE"))                                  /* ENVPAGE=1: the environment page (ENV) */
        page = PAGE_ENV;
    if (page == 9u && !getenv("ENVPAGE")) {                 /* the loading screen, the bar 60 % in (PLAIN=1: without the logo) */
        splash_draw(getenv("PLAIN") != 0);
        splash_line("LOADING PATCH");
        splash_bar(SPLASH_BAR_W * 3u / 5u);
    } else
        screen_idle();
    if (getenv("MSG"))                                      /* a message in the bar, over the page (#450: its 26 characters) */
        ui_msg(getenv("MSG"), 1000);
    if (getenv("HELP")) {                                   /* a card over the page (help_ui.c): the quick start, or the sheet on
                                                             * HELP_TAB (1: EVERYWHERE) from row HELP_TOP */
        help_open(!strcmp(getenv("HELP"), "quick") ? HELP_QUICK : HELP_SHEET);
        help_tab = (uint8_t)(getenv("HELP_TAB") ? atoi(getenv("HELP_TAB")) : 0);
        help_top = (uint8_t)(getenv("HELP_TOP") ? atoi(getenv("HELP_TOP")) : 0);
        help_draw();
        screen_idle();                                      /* (the page again: the dim frame around the card) */
    }
    f = fopen(argv[1], "wb");
    fprintf(f, "P6\n240 240\n255\n");
    for (i = 0; i < 240u * 240u; i++) {
        uint16_t c = fb[i];
        fputc(((c >> 11) & 31u) * 255u / 31u, f);
        fputc(((c >> 5) & 63u) * 255u / 63u, f);
        fputc((c & 31u) * 255u / 31u, f);
    }
    fclose(f);
    return 0;
}
#endif
