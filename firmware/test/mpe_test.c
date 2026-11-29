/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 michael glaviano */
/* MPE in (#1404) on the host: the real MIDI ring (midi_queue.h, with its coalescing), the TRS parser (midi_uart.c), the
 * drain (midi_input.h), the engine and the panel. MPE off: member channels, RPN 6 and CC 74 do what they did. On: the
 * lower zone, RPN 6 and RPN 0, note and channel matched by the allocator, Main following the sounding note, a part keeping
 * its channel's values at its release, and a dense expression stream that never fills the ring nor hangs a note.
 *   tools/mpe_test.sh */
#define main panel_suite_main
#include "panel_test.c"
#undef main
#define RING_PUBLISH() __asm__ volatile("" ::: "memory")
#include "../src/midi_queue.h"
#include "../src/midi_uart.c"
static uint8_t eng_run = 1;
static int slot_used(uint32_t s) { return s < 64u && (bank_mask >> s & 1u); }
static int preset_load(uint32_t n) { return load_at(n); }
#include "../src/midi_input.h"

static void usb(uint32_t st, uint32_t d1, uint32_t d2) { midi_enqueue((st >> 4) | st << 8 | d1 << 16 | d2 << 24, 1); }
static void trs(uint32_t st, uint32_t d1, uint32_t d2)
{
    um_byte(st);
    um_byte(d1);
    if ((st & 0xE0u) != 0xC0u)
        um_byte(d2);
}
static void rpn(uint32_t ch, uint32_t lsb, uint32_t v)       /* RPN lsb (MSB 0) = v on MIDI channel ch (1..16) */
{
    usb(0xAFu + ch, 101, 0);
    usb(0xAFu + ch, 100, lsb);
    usb(0xAFu + ch, 6, v);
}
/* the member bend on the sounding part of Main's keys and its pressure (m_fm1 adds the one to its pitch and takes the
 * higher of the other and the global aftertouch for its at; the golden kits mpe-* hear the outputs) */
static int32_t main_bend(void) { return mpe_pitch(&E.pv[0]); }
static uint32_t main_press(void) { return mpe_press_of(&E.pv[0]); }
int main(void)
{
    uint32_t i, ch, last16 = 0, ok = 1;
    check("factory patch loads", load_at(0) == 0);
    cfg.ch = 0;
    cfg.mpe = 0;
    midi_drain();

    /* MPE off: a member channel's bend is the global bend, RPN 6 does nothing, CC 74 has no job */
    usb(0xE1u, 0, 96);
    rpn(1, 6, 3);
    usb(0xB2u, 74, 100);
    midi_drain();
    check("MPE off: a bend on channel 2 is the global bend", E.ctl[ENG_CTL_BEND] == ((96 << 7) - 8192) << 3);
    check("MPE off: RPN 6 sets no zone", !E.mpe && !mpe_members && !mpe_zone_n);
    check("MPE off: the bend took a ring slot, as before", mi_r == mi_w);
    usb(0x91u, 60, 100);
    midi_drain();
    check("MPE off: a note on channel 2 plays with no member channel", E.grp[0].nheld == 1 && E.pv[0].on && !E.pv[0].ch);
    usb(0x81u, 60, 0);
    midi_drain();
    eng_ctl(ENG_CTL_BEND, 0);

    /* on: the whole lower zone */
    cfg.mpe = 1;
    midi_drain();
    check("MPE on: the lower zone, members 2-16", E.mpe == 15 && mpe_members == 15 && mpe_zone_n == 15 && E.mpe_range == 48);
    usb(0x91u, 60, 100);                            /* a note on member channel 2 */
    usb(0xE1u, 0, 0x50);                            /* its bend: 0x50 << 7 = 10240, +2048 of 8192 */
    check("a member's bend takes no ring slot", mi_w - mi_r == 1u && mq_any);
    midi_drain();
    check("the note plays on its member channel", E.pv[0].on && E.pv[0].ch == 2 && E.mpe_bend[1] == 2048);
    check("Main's pitch follows the note's bend (48 semitones)", main_bend() == 2048 * 48 * 2 / 3);
    check("the global bend stays", E.ctl[ENG_CTL_BEND] == 0);
    usb(0xD1u, 90, 0);
    midi_drain();
    check("Main's at follows the note's pressure", main_press() == 90u);
    usb(0xE0u, 0, 0x60);                            /* the master's bend: global, +-2 */
    midi_drain();
    check("the master channel's bend is the global bend", E.ctl[ENG_CTL_BEND] == ((0x60 << 7) - 8192) << 3);
    eng_ctl(ENG_CTL_BEND, 0);
    usb(0xB1u, 1, 127);                             /* CC 1 on a member channel: no job */
    midi_drain();
    check("a member channel's mod wheel has no job", E.ctl[ENG_CTL_MOD] == 0);
    usb(0x81u, 60, 0);
    usb(0xE1u, 0, 0x20);                            /* the channel's next bend, after the release */
    midi_drain();
    check("a released part keeps its channel's bend at the release",
          !E.pv[0].on && E.pv[0].mbend == 2048 && E.mpe_bend[1] == (0x20 << 7) - 8192 && main_bend() == 2048 * 48 * 2 / 3);

    /* RPN 0 on a member: the member bend range; RPN 6: the zone */
    rpn(2, 0, 12);
    midi_drain();
    check("RPN 0 on a member channel sets the member bend range", E.mpe_range == 12);
    rpn(1, 6, 3);
    midi_drain();
    check("RPN 6 on the master channel sets the zone (and the range back to 48)", E.mpe == 3 && mpe_members == 3 && mpe_zone_n == 3 && E.mpe_range == 48);
    usb(0x94u, 64, 100);                            /* channel 5: outside a zone of 3 */
    midi_drain();
    check("a note outside the zone does not play", !E.grp[0].nheld);
    usb(0xE4u, 0, 0x70);
    check("a bend outside the zone takes a ring slot", mi_w - mi_r == 1u);
    midi_drain();
    check("and has no job", E.ctl[ENG_CTL_BEND] == 0 && E.mpe_bend[4] == 0);
    rpn(1, 6, 0);
    midi_drain();
    check("RPN 6 with no members: no zone", !E.mpe && !mpe_members && cfg.mpe);
    usb(0x94u, 64, 100);
    midi_drain();
    check("without a zone the MIDI channel plays again", E.grp[0].nheld == 1 && !E.pv[0].ch);
    rpn(1, 6, 15);
    midi_drain();
    check("RPN 6 sets the zone again", E.mpe == 15 && !E.grp[0].nheld);

    /* a dense stream over TRS: never in the ring, never a hung note */
    for (i = 0; i < 4000u; i++) {
        ch = 1u + i % 15u;
        if (i % 500u == 0u)
            trs(0x90u + ch, 48u + i / 500u, 100);
        trs(0xE0u + ch, i & 127u, (i >> 3) & 127u);
        trs(0xD0u + ch, i & 127u, 0);
        trs(0xB0u + ch, 74, (i >> 1) & 127u);
        if (i % 500u == 250u)
            trs(0x80u + 1u + (i - 250u) % 15u, 48u + i / 500u, 0);
        ok &= mi_w - mi_r <= 16u && !midi_in_overflow;
        if (ch == 15u)
            last16 = i;
    }
    check("a dense expression stream with no drain never fills the ring", ok && mi_w - mi_r == 16u);
    midi_drain();
    check("and every note it held is let go", !E.grp[0].nheld && !E.pv[0].on);
    check("the latest values reached the engine", E.mpe_timbre[15] == ((last16 >> 1) & 127u) && E.mpe_press[15] == (last16 & 127u)
          && E.mpe_bend[15] == (int32_t)((((last16 >> 3) & 127u) << 7 | (last16 & 127u))) - 8192);

    /* poly, through a Steps track that plays the keys (Oracle V: keys -> Steps -> Voicing): each part takes its key's channel */
    check("Oracle V loads, its parts fed by a Steps track", load("ORACLE V") == 0 && E.ngrp >= 1 && grp_src(1) != 0u && E.grp[1].parts > 2);
    cfg.mpe = 1;
    midi_drain();
    {
        const grp_t *g = &E.grp[1];
        int32_t l[2 * ENG_BLOCK], r[2 * ENG_BLOCK];
        uint32_t on2 = 0, on3 = 0;
        usb(0x91u, 60, 100);
        usb(0x92u, 64, 100);
        usb(0xE2u, 0, 0x30);
        midi_drain();
        eng_render(l, r, 2u * ENG_BLOCK);           /* (the track takes the keys in one block, hands them on at the next) */
        for (i = 0; i < g->parts; i++) {
            const pv_t *x = &E.pv[g->pv0 + i];
            on2 += x->on && x->note == 60 && x->ch == 2;
            on3 += x->on && x->note == 64 && x->ch == 3 && mpe_pitch(x) == (0x30 * 128 - 8192) * 48 * 2 / 3;
        }
        check("each part takes its key's member channel and follows its bend", on2 == 1 && on3 == 1);
        usb(0x81u, 60, 0);
        midi_drain();
        eng_render(l, r, 2u * ENG_BLOCK);
        on2 = on3 = 0;
        for (i = 0; i < g->parts; i++) {
            const pv_t *x = &E.pv[g->pv0 + i];
            on2 += x->on && x->ch == 2;
            on3 += x->on && x->note == 64 && x->ch == 3;
        }
        check("a note-off lets go of its key's part only", !on2 && on3 == 1);
        usb(0x82u, 64, 0);
        midi_drain();
        eng_render(l, r, 2u * ENG_BLOCK);
        on3 = 0;
        for (i = 0; i < g->parts; i++)
            on3 += E.pv[g->pv0 + i].on;
        check("and of the other at its own note-off", !on3);
    }
    cfg.mpe = 0;
    midi_drain();
    check("MPE off again: no zone, every part's channel cleared", !E.mpe && !mpe_members && !E.pv[0].ch);
    return failed ? 1 : 0;
}
