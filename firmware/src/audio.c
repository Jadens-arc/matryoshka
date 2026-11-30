/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 Leo Kuroshita (@kurogedelic), Hügelton Instruments
 * Modified for Modular-1 (morgulbrut) and Matryoshka (glvno). */
/* I2S output (ALNK0 -> external codec) and the audio ISR, which renders the patch engine. Registers: hal/fm1_audio.h */
#define HALF_FRAMES 128u          /* I2S half buffer: 2.9 ms at 44.118 kHz */
#define HALF_WORDS (HALF_FRAMES * 2u)
#define FS 44118u                 /* the I2S rate (ENG_SR) */

static int32_t abuf[2u * HALF_WORDS] __attribute__((aligned(4)));
#ifndef UNROLL4                  /* (engine.c's, #1072; a host test without the engine: plain loops) */
#define UNROLL4
#endif

/* the patch engine (engine.c) renders one half buffer per ISR call. eng_run = 0: silence (a patch is being loaded) */
static volatile uint8_t eng_run;
static volatile uint32_t master_q12 = 2048;        /* the MASTER pot, 0..4088 (Q12), square law */
static volatile int32_t patch_gain = 65536;        /* the mixer page's level of the patch, Q16 (0 = muted; menu.c) */
static volatile uint8_t snd_muted;                 /* sandbox mode (sandbox_ui.c): the browser plays; the FM-1's patch runs on, unheard */
static volatile uint8_t out_mono;                  /* GLO > SYSTEM > OUTPUT (#612, D-919): 0 STEREO; 1 MONO, (L + R) / 2 on
                                                    * both sides of the analog output; 2 MONO L, the sum on the left side
                                                    * (the tip) and the right silent, so a mono (TS) plug has nothing to
                                                    * short. USB audio stays stereo. Saved with the settings (main.c) */
static volatile uint8_t out_off;                   /* GLO > SYSTEM > 3.5MM OUT (#631, D-925): 1 OFF, the speaker and the
                                                    * headphone jack silent while USB audio plays on at MASTER's level; 0 ON,
                                                    * as before. Saved with the settings (main.c); HOME + OCT- + OCT+ held
                                                    * 2 s turns it over too (panel.c out_combo) */
/* the device test mode's fixed USB level (#1170): 1 while a script asked for it (DIAG page 100, main.c m1_diag), USB
 * audio at MASTER's default level whatever the knob, the level TEST_PEAK reads at; the analog output still follows the
 * knob. Taken only in the device test mode (ui.c test_input_recent); off with DIAG page 101, when the test mode ends
 * (usb_fixed_poll) and at a restart (.bss). Normal use never sets it: USB audio follows MASTER (D-927) */
static volatile uint8_t usb_fixed;
#define USB_FIXED_Q12 2048u                        /* MASTER's default (master_q12's start, test_peak.h's level) */
/* DIAG page 100 (on) or 101 (off); `test_on`: the device test mode is on (refused, 100 turns it off too). out: the
 * setting now, the test mode */
static uint32_t usb_fixed_diag(uint32_t page, int test_on, uint8_t *out)
{
    usb_fixed = (uint8_t)(page == 100u && test_on);
    out[0] = usb_fixed;
    out[1] = (uint8_t)(test_on != 0);
    return 2;
}
/* main loop: off once the device test mode has ended */
static void usb_fixed_poll(int test_on)
{
    if (!test_on)
        usb_fixed = 0;
}
/* the device test mode's meter (TEST_PEAK, #291): before the MASTER pot (as at its default, so a script does not depend
 * on where the knob is), after mute */
#include "test_peak.h"
#include "blk_time.h"                              /* the block's time, measured (#802, #803: DIAG pages 132..139) */
static volatile uint32_t eng_us_last, eng_us_max, eng_halves;
/* fm1_ms of the last half the patch was heard in (a sample of either side past SND_FLOOR, before MASTER): a flash write
 * the FM-1 makes by itself waits for SND_REST_MS of silence (tempo_glo.h gt_quiet, #651), since it stops the sound */
#define SND_FLOOR 32                                /* Q16: -66 dB */
static volatile uint32_t snd_heard_ms;
static volatile uint8_t st_busy;                   /* a store write runs (storage_hw.c st_op, #656): its steps can hold a half
                                                    * back, which the overload guard must not take for the patch's load */
static int32_t eng_l[HALF_FRAMES], eng_r[HALF_FRAMES];
/* MASTER's gain (with the patch level) the analog output and USB audio had at the last half's end: a change glides from it
 * sample by sample over the next half (mix_half), so turning the knob is no step on a DC part of the sound (#1466) */
static int32_t mix_m;
/* the engine's half to the I2S words (Q16 +-1.0 -> 24 bit in the low bits, -6 dBFS ceiling) at MASTER's gain, from m0 at
 * the half's start to m1 at its last sample; nonzero when the half is heard (past SND_FLOOR). Out of line, in the flash:
 * only a half whose gain changed, the master EQ's and the click's come here, and the audio interrupt's code in RAM
 * (build.py FAST_TEXT) has no room to spare */
static __attribute__((noinline)) uint32_t mix_half(int32_t *o, int32_t m0, int32_t m1)
{
    uint32_t i, loud = 0;
    for (i = 0; i < HALF_FRAMES; i++) {
        int32_t m = m0 + (m1 - m0) * (int32_t)(i + 1u) / (int32_t)HALF_FRAMES;
        o[2u * i] = ((eng_l[i] * m) >> 12) << 6;
        o[2u * i + 1u] = ((eng_r[i] * m) >> 12) << 6;
        loud |= (uint32_t)(eng_l[i] + SND_FLOOR) > 2u * SND_FLOOR || (uint32_t)(eng_r[i] + SND_FLOOR) > 2u * SND_FLOOR;
    }
    return loud;
}
#include "master_eq.h"                             /* GLO > EQ (#1107): on the analog output, after USB audio took the half */

/* the analog half (o, after USB audio took it) again from the equalized engine half, at MASTER's level (m0 to m1, as
 * mix_half); left as it is while every band is at 0 dB, unless USB audio took it at the test mode's fixed level (`fixed`,
 * usb_fixed). Out of line: the audio interrupt runs from RAM (build.py FAST_TEXT), this from the flash */
static __attribute__((noinline)) void meq_analog(int32_t *o, int fixed, int32_t m0, int32_t m1)
{
    if (!meq_run(eng_l, eng_r, HALF_FRAMES) && !fixed)
        return;
    mix_half(o, m0, m1);
}
#if FELUCCA_UAC
/* USB audio out (usb.c, included after this file): the ring's fill is sampled as a half starts, then the half's I2S words
 * (24 bit in the low bits; silence while the engine is stopped) go to the ring, >> 8 to 16 bit */
static void uac_render_start(void);
static void uac_tap(const int32_t *out, uint32_t n);
#if FELUCCA_UAC_RETURN
static int uac_play_mix(int32_t *out, uint32_t n, uint32_t master);   /* master: MASTER scales the return heard (D-930) */
#endif
#endif
static void clk_out_block(uint32_t t0, int rendered);   /* MIDI clock out (clock_out.h, #473): the render's ticks, timed */

/* Overload guard (after Felucca's shed_check; the decision in ovl_guard.h, issue #458): a render that takes longer than
 * the half it fills is heard (the hardware plays the half before it is written, or the ISR misses a half), and far over
 * it the ISR comes back at once, the main loop starves (no watchdog feed, no USB host: no OTA) and the watchdog resets.
 * So a part of a poly group is dropped (eng_shed) when the mean ISR time (the render plus the key scan and USB nested in
 * it) stays over 90 % of a half, or when a half comes out late a second time within 2 s; one more while it lasts. When no group
 * has more than one part the engine is muted (eng_overload, OVERLOAD on the LCD) until a patch is loaded again
 * (eng_resume). */
#include "ovl_guard.h"
#define OVL_HALF_TICKS ((HALF_FRAMES * 1000000u / FS) * FM1_TICKS_PER_US)
#define OVL_TICKS (OVL_HALF_TICKS / 100u * 85u)   /* "hot": over 85 % of a half (DIAG page 119 only) */
static volatile uint8_t eng_overload;            /* muted after an overload: until the next patch load */
static volatile uint32_t eng_shed_count;         /* parts dropped since the last patch load (the LCD says so) */
static ovl_guard_t ovl_g;
static uint8_t shed_req;
/* the guard's view, for DIAG page 119 (main.c m1_diag): halves over 85 %, halves the hardware began playing before their
 * render ended (late), the longest run of halves over 85 %, the longest gap between two ISR entries and the shortest
 * ISR (us) since the last read of that page, and the guard's mean (us) */
static volatile uint32_t ovl_hot, ovl_late, ovl_run_max, ovl_gap_max, ovl_us_min = 0xFFFFFFFFu;
static uint32_t ovl_run, ovl_t_prev;

/* after a patch load (or a flash write that had the audio off): play again, unless the overload muted it */
static void eng_resume(void) { eng_run = (uint8_t)!eng_overload; }
/* a new patch: the overload is forgotten */
static void eng_overload_clear(void)
{
    eng_overload = 0;
    eng_shed_count = 0;
    ovl_guard_reset(&ovl_g);
    shed_req = 0;
}
#include "pal_fade.h"                            /* the palette's fade and stop on the bar line (#1196) */

void fm1_alnk0_irq(void)                       /* via isr_alnk0 (hal/fm1_isr.S) */
{
    uint32_t t_in = fm1_ticks();                /* (blk_time.h: the marks bt_m, read only) */
    uint8_t p = fm1_audio_pending();
    fm1_audio_ack_aux(p);
    if (p & FM1_AUDIO_HALF) {
        uint32_t half = fm1_audio_free_half(), i, t0 = fm1_ticks(), all, late, run;
        int32_t *o = &abuf[half * HALF_WORDS];
        uint8_t fx = usb_fixed;                     /* (read once: the main loop may clear it during the half) */
        int32_t m1 = (int32_t)((master_q12 * (uint32_t)patch_gain) >> 16), m0 = mix_m;   /* (MASTER's gain over the half:
                                                                                         * m0 to m1, mix_half; patch_gain
                                                                                         * <= 1.0, so 32 bits hold it) */
        mix_m = m1;
        if (snd_muted)
            m0 = m1 = 0;
        bt_in_audio = 1;
        bt_m[BT_M_IN] = t_in;
        bt_m[BT_M_T0] = t0;
#if FELUCCA_UAC
        uac_render_start();
#endif
        if (shed_req && eng_run) {
            shed_req = 0;
            if (eng_shed()) {
                eng_shed_count++;
            } else {
                eng_run = 0;
                eng_overload = 1;
            }
        }
        bt_m[BT_M_REND0] = bt_eng[0] = bt_eng[1] = bt_eng[2] = fm1_ticks();   /* (no patch: the engine marks none) */
        run = eng_run;                              /* (this half's: the palette's fade may stop the engine after its
                                                     * render, and the half still goes out whole, its clock ticks too) */
        if (run) {
            uint32_t loud = 0;
            eng_render(eng_l, eng_r, HALF_FRAMES);
            bt_m[BT_M_REND1] = fm1_ticks();
            if (pal_fade_st)                            /* (a switch's few halves: pal_fade.h, in the flash) */
                pal_fade_half(eng_l, eng_r, HALF_FRAMES);
            /* (the test mode's fixed USB level, fx: USB audio takes the half at it; the analog half is made again below.
             * mr: MASTER at its default, the level of fx and of the test meter) */
            int32_t mr = snd_muted ? 0 : (int32_t)((USB_FIXED_Q12 * (uint32_t)patch_gain) >> 16);
            if (fx || m0 == m1) {
                int32_t m = fx ? mr : m1;
                UNROLL4                                 /* (engine.c, #803) */
                for (i = 0; i < HALF_FRAMES; i++) {     /* Q16 (+-1.0) * MASTER -> 24 bit in the low bits, -6 dBFS ceiling */
                    o[2u * i] = ((eng_l[i] * m) >> 12) << 6;
                    o[2u * i + 1u] = ((eng_r[i] * m) >> 12) << 6;
                    loud |= (uint32_t)(eng_l[i] + SND_FLOOR) > 2u * SND_FLOOR || (uint32_t)(eng_r[i] + SND_FLOOR) > 2u * SND_FLOOR;
                }
            } else                                      /* MASTER or the patch level moved: the gain glides */
                loud = mix_half(o, m0, m1);
            if (loud)
                snd_heard_ms = fm1_ms;
            if (tp_on)                                  /* (only once a script asked: no cost otherwise) */
                tp_block(eng_l, eng_r, HALF_FRAMES, mr);
        } else {
            for (i = 0; i < HALF_WORDS; i++)
                o[i] = 0;
        }
        bt_m[BT_M_MIX1] = fm1_ticks();
        clk_out_block(t0, (int)run);
        bt_m[BT_M_CLK1] = fm1_ticks();
#if FELUCCA_UAC
        uac_tap(o, HALF_FRAMES);
#endif
        if (run && (meq_low | meq_mid | meq_high | meq_fade | fx))
            meq_analog(o, fx, m0, m1);              /* the master EQ (master_eq.h), or USB audio at the test mode's fixed
                                                     * level: the analog half again at MASTER's; flat and not fixed, no call */
        bt_m[BT_M_TAP1] = fm1_ticks();
        {
            int clk = run && eng_click_mix(eng_l, eng_r, HALF_FRAMES);   /* a count-in's click (play once's, REC's):
                                                                              * the analog output only, not USB audio (D-820) */
            if (clk)
                snd_heard_ms = fm1_ms;
            if (clk && !out_off)                        /* the click: the analog output again, at MASTER's level (3.5MM OUT
                                                         * OFF: silenced below anyway) */
                mix_half(o, m0, m1);
        }
#if FELUCCA_UAC_RETURN
        if (uac_play_mix(o, HALF_FRAMES, master_q12) && !out_off) snd_heard_ms = fm1_ms;
#endif
        if (out_mono)                                   /* (after USB audio took the half in stereo; never louder than a side) */
            for (i = 0; i < HALF_FRAMES; i++) {         /* MONO: the sum on both sides; MONO L: on the left (tip), the right silent */
                int32_t s = (o[2u * i] + o[2u * i + 1u]) >> 1;
                o[2u * i] = s;
                o[2u * i + 1u] = out_mono == 2u ? 0 : s;
            }
        if (out_off)                                    /* 3.5MM OUT OFF (#631): nothing from the speaker or the jack. Last, so
                                                         * whatever the analog output alone gets is silenced too; USB audio took
                                                         * the half above */
            for (i = 0; i < HALF_WORDS; i++)
                o[i] = 0;
        fm1_audio_ack_half();
        bt_m[BT_M_ACK1] = fm1_ticks();
        all = bt_m[BT_M_ACK1] - t0;                     /* includes the key scan and USB poll nested in the ISR */
        late = fm1_audio_free_half() != half;           /* the hardware already plays the half just written */
        ovl_late += late;
        if (all > OVL_TICKS) {
            ovl_hot++;
            if (++ovl_run > ovl_run_max)
                ovl_run_max = ovl_run;
        } else {
            ovl_run = 0;
        }
        if ((t0 - ovl_t_prev) / FM1_TICKS_PER_US > ovl_gap_max && eng_halves)
            ovl_gap_max = (t0 - ovl_t_prev) / FM1_TICKS_PER_US;
        ovl_t_prev = t0;
        if (all / FM1_TICKS_PER_US < ovl_us_min)
            ovl_us_min = all / FM1_TICKS_PER_US;
        if (run && !st_busy && ovl_guard_step(&ovl_g, all, OVL_HALF_TICKS, late))
            shed_req = 1;
        eng_us_last = all / FM1_TICKS_PER_US;
        if (eng_us_last > eng_us_max)
            eng_us_max = eng_us_last;
        eng_halves++;
        bt_block((int)run);
    }
}
extern void isr_alnk0(void);

static void audio_init(void)                   /* codec and ALNK0 bring-up (fm1_audio.h) */
{
    uint32_t i;
    for (i = 0; i < 2u * HALF_WORDS; i++)
        abuf[i] = 0;
    fm1_audio_init(abuf, HALF_WORDS, isr_alnk0, 3);
}
