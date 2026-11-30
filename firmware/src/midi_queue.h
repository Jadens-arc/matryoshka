/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 Leo Kuroshita (@kurogedelic), Hügelton Instruments
 * Modified for Matryoshka (glvno). */
/* MIDI rings: 4-byte USB-MIDI event packets */
#define MQ 64u
static uint32_t midi_in_q[MQ];
static uint16_t midi_in_at[MQ];                       /* when it came: TIMER4 / 1024 (42.7 us, wraps every 2.8 s), CLOCK IN
                                                       * DELAY's start (clock_in.h CIN_T) */
static uint8_t midi_in_source[MQ];                    /* 1 USB, 2 TRS */
static volatile uint32_t mi_w, mi_r;
static volatile uint8_t midi_in_overflow;               /* audio ISR discards a broken stream and releases notes */
/* An update session or update mode (main.c, midi_in_quiet): nobody drains the ring there, so USB and TRS MIDI events
 * are dropped as they come. Else 41 queued events (MIDI clock from a controller on the TRS jack fills that in under a
 * second) leave ep1_take refusing every EP1 OUT packet: the host is NAKed and the installer's SysEx never arrives (#177). */
static volatile uint8_t midi_in_mute;

#ifndef FELUCCA_LOADER
/* MPE (#1404, midi_input.h): the lower zone's member channels now (0: MPE off, or no zone), and the latest bend, pressure
 * and timbre (CC 74) each member channel sent. An expression controller sends them in dense streams on up to 15 channels;
 * they never take a ring slot (a full ring drops messages, and a dropped note-off hangs a note): each message overwrites
 * its channel's value and marks it, and the drain hands the marked values to the engine after the ring's events
 * (midi_input.h mpe_flush). The producer writes the value before its mark; the drain clears a mark before it reads the
 * value, so a value that lands meanwhile is marked again and never lost. */
static volatile uint8_t mpe_members;
static volatile uint16_t mq_bend[16];
static volatile uint8_t mq_press[16], mq_timbre[16];
static volatile uint8_t mq_mark[3][16];                 /* [ENG_MPE_BEND / PRESS / TIMBRE][channel - 1] */
static volatile uint8_t mq_any;                         /* some mark is set */
static int mpe_coalesce(uint32_t pkt)
{
    uint32_t st = (pkt >> 8) & 0xF0u, c = (pkt >> 8) & 15u, d1 = (pkt >> 16) & 0x7Fu, d2 = (pkt >> 24) & 0x7Fu, k;
    if (c < 1u || c > mpe_members)
        return 0;
    if (st == 0xE0u) {
        mq_bend[c] = (uint16_t)(d2 << 7 | d1);
        k = 0;
    } else if (st == 0xD0u) {
        mq_press[c] = (uint8_t)d1;
        k = 1;
    } else if (st == 0xB0u && d1 == 74u) {
        mq_timbre[c] = (uint8_t)d2;
        k = 2;
    } else
        return 0;
    RING_PUBLISH();
    mq_mark[k][c] = 1;
    mq_any = 1;
    return 1;
}
/* Poly aftertouch (0xA0, D-453): each key's pressure, for the part playing that key. A keyboard sends it in a stream as
 * dense as member expression, so it never takes a ring slot either: each message overwrites its key's value and marks it,
 * and the drain hands the marked values to the engine after the ring's events (midi_input.h pat_flush), with the same
 * order of writes. Only the device's channel's is taken (mq_pat_ch, set by the drain: the MIDI channel, 0 every one; with
 * an MPE zone the master channel, 1); any other channel's is dropped. */
static volatile uint8_t mq_pat_ch;
static volatile uint8_t mq_pat[128], mq_pat_mark[128];
static volatile uint8_t mq_pat_any;                     /* some key's mark is set */
static int pat_coalesce(uint32_t pkt)
{
    uint32_t c = ((pkt >> 8) & 15u) + 1u, k = (pkt >> 16) & 0x7Fu;
    if (mq_pat_ch && c != mq_pat_ch)
        return 1;                                       /* taken, and dropped */
    mq_pat[k] = (uint8_t)((pkt >> 24) & 0x7Fu);
    RING_PUBLISH();
    mq_pat_mark[k] = 1;
    mq_pat_any = 1;
    return 1;
}
#endif

static int midi_enqueue(uint32_t pkt, uint32_t source)
{
    uint32_t at = mi_w % MQ;
    if (midi_in_mute)
        return 1;                                       /* taken, and dropped */
#ifndef FELUCCA_LOADER
    if (mpe_members && mpe_coalesce(pkt))
        return 1;
    if (((pkt >> 8) & 0xF0u) == 0xA0u)
        return pat_coalesce(pkt);
#endif
    if (midi_in_overflow)
        return 0;
    if (mi_w - mi_r >= MQ) {
        midi_in_overflow = 1;
        return 0;
    }
    midi_in_q[at] = pkt;
    midi_in_at[at] = (uint16_t)(fm1_ticks() >> 10);
    midi_in_source[at] = (uint8_t)source;
    RING_PUBLISH();
    mi_w++;
    return 1;
}

/* main loop (the ring's consumer): drop MIDI in from now on, and what is queued; midi_in_resume() takes it again */
static __attribute__((unused)) void midi_in_quiet(void)
{
    midi_in_mute = 1;
    RING_PUBLISH();
    mi_r = mi_w;
    midi_in_overflow = 0;
}
static __attribute__((unused)) void midi_in_resume(void)
{
    RING_PUBLISH();
    midi_in_mute = 0;
}

