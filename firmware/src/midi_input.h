/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 Leo Kuroshita (@kurogedelic), Hügelton Instruments
 * Modified for Modular-1 (morgulbrut) and Matryoshka (glvno). */
/* USB and TRS events from midi_queue.h, dispatched on the main thread. */
#include "clock_in.h"                          /* MIDI clock in: clock, Start / Continue / Stop, Song Position */

/* MPE (#1404, MENU > MIDI 2/4 > MPE EXP: cfg.mpe, OFF / AUTO / ON, AUTO as made). With a zone, the lower one: master
 * channel 1 takes the MIDI channel's job (the controls, channel aftertouch on Main's at, MIDI learn, the pad map, poly
 * aftertouch, program change), member channels 2 .. 1 + mpe_members play notes that follow their own channel's bend,
 * pressure and timbre (CC 74: midi_queue.h mpe_coalesce, then mpe_flush). RPN 6 (the MPE Configuration Message) on the
 * master channel sets the member count (0: no zone, the MIDI channel's job again until the next one), RPN 0 on a member
 * channel the member bend range (48 semitones as made). AUTO starts with no zone, so only a controller that sends RPN 6
 * makes one; ON starts with the whole lower zone (2-16), and RPN 6 still changes it. OFF: none of this runs, RPN 6 is not
 * read, and MIDI in works as without it. */
static uint8_t mpe_rpn[16][2];                 /* each channel's RPN chosen (CC 101, CC 100), 127 none (mpe_rpn_none) */
static uint8_t mpe_live = 0xFFu;               /* cfg.mpe as the drain last followed it (menu.c, the settings at boot, FACTORY
                                                * RESET); 0xFF none yet */
static int midi_main_ch(uint32_t chn) { return mpe_members ? chn == 1u : !cfg.ch || cfg.ch == chn; }
static void mpe_rpn_none(void)
{
    uint32_t c;
    for (c = 0; c < 16u; c++)
        mpe_rpn[c][0] = mpe_rpn[c][1] = 127u;
}
static void mpe_zone(uint32_t members)          /* the zone (cfg.mpe, RPN 6): every note lets go, the values rest */
{
    uint32_t c;
    mpe_members = 0;                            /* (the interrupts stop marking while it changes) */
    RING_PUBLISH();
    for (c = 0; c < 16u; c++)
        mq_mark[0][c] = mq_mark[1][c] = mq_mark[2][c] = 0;
    mpe_rpn_none();
    eng_mpe(members);
    RING_PUBLISH();
    mpe_members = mpe_zone_n = (uint8_t)(members > 15u ? 15u : members);
    if (page == PAGE_MENU && !ui_dirty)         /* the MPE row shows the zone (an RPN 6 changes it from outside the menu) */
        ui_dirty = 1;
}
/* CC 101 / 100 / 99 / 98 / 6 on channel chn with MPE at AUTO or ON: 1 when an RPN this zone takes used it (the data
 * entry). An NRPN chosen (CC 99, 98) unchooses the RPN, so its data entry passes on as without MPE. */
static int mpe_rpn_cc(uint32_t chn, uint32_t n, uint32_t v)
{
    uint8_t *r = mpe_rpn[chn - 1u];
    if (n == 98u || n == 99u) {
        r[0] = r[1] = 127u;
        return 0;
    }
    if (n != 6u) {
        r[n == 100u] = (uint8_t)v;
        return 0;
    }
    if (r[0] || (r[1] != 6u && r[1] != 0u))
        return 0;
    if (r[1] == 6u && chn == 1u)
        mpe_zone(v);
    else if (r[1] == 0u && mpe_members && chn >= 2u && chn <= 1u + mpe_members)
        eng_mpe_range(v);
    else
        return 0;
    return 1;
}
static void mpe_flush(void)                     /* the member channels' latest marked values into the engine */
{
    uint32_t c;
    if (!mq_any)
        return;
    mq_any = 0;
    RING_PUBLISH();
    for (c = 1; c < 16u; c++) {
        if (mq_mark[0][c]) {
            mq_mark[0][c] = 0;
            RING_PUBLISH();
            eng_mpe_expr(c + 1u, ENG_MPE_BEND, (int32_t)mq_bend[c] - 8192);
        }
        if (mq_mark[1][c]) {
            mq_mark[1][c] = 0;
            RING_PUBLISH();
            eng_mpe_expr(c + 1u, ENG_MPE_PRESS, (int32_t)mq_press[c]);
        }
        if (mq_mark[2][c]) {
            mq_mark[2][c] = 0;
            RING_PUBLISH();
            eng_mpe_expr(c + 1u, ENG_MPE_TIMBRE, (int32_t)mq_timbre[c]);
        }
    }
}
static void pat_flush(void)                     /* the keys' latest marked poly aftertouch into the engine (midi_queue.h) */
{
    uint32_t k;
    mq_pat_ch = mpe_members ? 1u : cfg.ch;      /* (the channel taken from now on: the MIDI channel, or the master's) */
    if (!mq_pat_any)
        return;
    mq_pat_any = 0;
    RING_PUBLISH();
    for (k = 0; k < 128u; k++)
        if (mq_pat_mark[k]) {
            mq_pat_mark[k] = 0;
            RING_PUBLISH();
            eng_poly_at(k, mq_pat[k]);
        }
}

/* Keep the input order: page controls and program changes may draw or rebuild the engine, so they and the events
 * behind them wait for the main loop. Notes, clock, bend, aftertouch, modulation and all-notes-off never draw.
 * The busy guard also covers a draw started by a normal drain (for example a MIDI page knob ending a title toast). */
static uint8_t midi_draining;
static void midi_drain_mode(int quick)
{
    uint32_t end = mi_w;
    if (midi_draining)
        return;
    midi_draining = 1;
    if (cfg.mpe != mpe_live) {                  /* MPE switched: ON the whole lower zone, AUTO and OFF none (AUTO: until RPN 6) */
        uint32_t z = cfg.mpe == MPE_ON ? 15u : 0u;
        mpe_live = cfg.mpe;
        mpe_rpn_none();
        if (z != mpe_members)
            mpe_zone(z);
    }
    while (mi_r != end) {
        uint32_t pkt = midi_in_q[mi_r % MQ], st = (pkt >> 8) & 0xF0u, n = (pkt >> 16) & 0x7Fu, v = pkt >> 24;
        uint32_t chn = ((pkt >> 8) & 15u) + 1u, at = midi_in_at[mi_r % MQ];
        if (quick && midi_main_ch(chn) &&
            (st == 0xC0u || (st == 0xB0u && ((n >= 16u && n <= 19u) ||
                                             (n >= 80u && n < 80u + ENG_PANEL_BUTTONS))) ||
             ((st == 0xB0u || st == 0xE0u) && map_has(st == 0xE0u ? ENG_MAP_BEND : n)) ||   /* (MIDI learn: as CC 16..19) */
             ((st == 0x90u || st == 0x80u) && map_has(ENG_MAP_NOTE + n))))   /* (a learned note: never played, D-496) */
            break;
        RING_PUBLISH();
        mi_r++;
        if (st == 0xB0u || st == 0x90u)         /* every CC and Note On, every channel, USB or TRS, MPE or not: also to the
                                                 * Compressors set to SIDE = MIDI (D-1273), which never take it from its job */
            eng_side_midi(chn, st == 0xB0u ? n : 128u + n, v);
        if (st == 0xF0u) {                      /* realtime and Song Position (MENU > CLOCK IN, CLOCK IN DELAY): clock_in.h */
            clk_in_take(pkt, (uint16_t)at);
        } else if ((st == 0x90u || st == 0x80u) && midi_main_ch(chn) &&
                   (pad_learn(n, st == 0x90u ? v : 0u, chn) || map_midi(ENG_MAP_NOTE + n, st == 0x90u ? v : 0u) ||
                    pad_midi(n, st == 0x90u ? v : 0u, chn))) {
            /* a learned note (#1067, midi_learn.c, on the MIDI channel): it moves its row, or a learn takes it, and plays
             * nothing; else a pad of the global pad map (pad_map.h) plays its drum row */
        } else if (st == 0x90u || st == 0x80u) {  /* notes on every channel: the engine judges them (a Voice allocator may take its own channel) */
            eng_midi_channel(cfg.ch);
            if (st == 0x90u && v)
                eng_note_on(n, (int32_t)(v * 65536u / 127u), chn);
            else
                eng_note_off(n, chn);
        } else if (cfg.mpe && st == 0xB0u && (n == 100u || n == 101u || n == 99u || n == 98u || n == 6u) && mpe_rpn_cc(chn, n, v)) {
            /* MPE (AUTO or ON): RPN 6 on the master channel set the zone, or RPN 0 on a member channel the member bend range */
        } else if (mpe_members && chn >= 2u && chn <= 1u + mpe_members) {
            /* MPE: a member channel's other messages have no job (its bend, pressure and CC 74: mpe_coalesce) */
        } else if (midi_main_ch(chn)) {  /* other channel messages on the MIDI channel (MENU > MIDI CHANNEL; 0 = all; MPE: the master) */
            if ((st == 0xB0u && map_midi(n, v)) || (st == 0xE0u && map_midi(ENG_MAP_BEND, v << 7 | n))) {
                /* a learned control (#1067, midi_learn.c): it moves its row, or a learn takes it, and does nothing else */
            } else if (st == 0xB0u && n == 123u) {
                eng_all_notes_off();
            } else if (st == 0xB0u && n == 1u) {        /* mod wheel: the Main module's mod output */
                eng_ctl(ENG_CTL_MOD, (int32_t)(v * 65536u / 127u));
            } else if (st == 0xB0u && (n == 2u || n == 64u || n == 65u)) { /* Main's breath, sustain and foot outputs */
                eng_ctl(n == 2u ? ENG_CTL_BREATH : n == 64u ? ENG_CTL_SUSTAIN : ENG_CTL_FOOT,
                        (int32_t)(v * 65536u / 127u));
            } else if (st == 0xB0u && n >= 16u && n <= 19u) {   /* CC 16..19: K1..K4, the rows of the device page in focus */
                uint32_t mod, par;
                int32_t val, r = pages_set_unit(n - 16u, (int32_t)(v * 65536u / 127u), &mod, &par, &val);
                if (r >= 0) {
                    if (r == 1) {
                        if (poly_row_set(mod, par & 0x7Fu, val))
                            continue;
                    } else {
                        eng_knob_param(n - 16u, mod, par, val);   /* (over 20 ms, as a knob's click: #405) */
                        m1_patch_param(mod, par, val);
                        pages_also(n - 16u, val);       /* (the parameters the row also sets, #357) */
                    }
                    m1_param_now(mod, par, r == 1 ? val << 16 : val);
                    if (!ui_dirty)
                        ui_dirty = 1;
                }
            } else if (st == 0xB0u && n == 22u) {      /* CC 22: the Main module's MORPH */
                int m = eng_find(T_FM1);
                if (m >= 0) {
                    eng_set_param((uint32_t)m, FM1_P_MORPH, (int32_t)(v * 65536u / 127u));
                    m1_patch_param((uint32_t)m, FM1_P_MORPH, (int32_t)(v * 65536u / 127u));
                }
            } else if (st == 0xB0u && n >= 80u && n < 80u + ENG_PANEL_BUTTONS) {   /* CC 80..86: the patch buttons pressed (64 and up) / let go */
                panel_button_set(n - 80u, v >= 64u);
            } else if (st == 0xE0u) {                   /* pitch bend: +-2 semitones on the pitch, and the bend output */
                eng_ctl(ENG_CTL_BEND, ((int32_t)(v << 7 | n) - 8192) << 3);
            } else if (st == 0xD0u) {                   /* channel aftertouch: the at output (MPE: the master channel's only) */
                eng_ctl(ENG_CTL_AT, (int32_t)(n * 65536u / 127u));
            } else if (st == 0xC0u && cfg.prog_chg && slot_used(n) && !editor_live()) {   /* program change n: bank slot n (an empty one, or the editor's Live: nothing) */
                pages_patch_ask();                     /* its name in the title toast, as PRESET (#170, #298) */
                preset_load(n);
            }
        }
    }
    midi_in_overflow = 0;
    if (mi_r == end) {                          /* (after the ring's events: a note-off keeps its note's last values) */
        mpe_flush();
        pat_flush();
    }
    clk_in_idle();
    if (!quick)
        map_poll();                             /* (the learned controls' last moves the editor has not heard yet) */
    midi_draining = 0;
}

static void midi_drain(void) { midi_drain_mode(0); }
/* Installed after boot. Also serves direct draws (octave messages, menus, headers), outside panel_draw. */
static void midi_yield(void)
{
    if (eng_run)
        midi_drain_mode(1);
}
