/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 Kerem Kilic, Ellic Studio (playback endpoint hardware)
 * Copyright (C) 2026 Leo Kuroshita (@kurogedelic), Hügelton Instruments */
/* USB full-speed device on USB0: a
 * class-compliant USB-MIDI interface. All SIE traffic happens in one place,
 * usb_poll(), called from the TIMER5 ISR at 2 kHz, so INDEX is never shared
 * and no USB IRQ is needed. MIDI in goes to a ring the audio ISR drains;
 * MIDI out (the panel keys) comes from a ring the audio ISR fills.
 * SysEx F0 22 24 35 7D F7 (the stock soft key, tools/fm1_softkey.py) asks
 * the main loop to enter UBOOT. VID 0x1209 / PID 0x0001 is the pid.codes
 * TEST id: fine for the bench, must be replaced before any release.
 * FELUCCA_CDC=1 adds a CDC-ACM serial function (IAD composite: EP2 notify,
 * EP3 bulk data) for the console in console.c; FELUCCA_USB_LAYOUT picks how
 * the composite presents itself, usb_cdc_switch / FELUCCA_CDC_DEFAULT=0 leave
 * the console out (descriptors, below).
 * FELUCCA_UAC=1 adds a USB audio input (UAC1, class compliant): the master
 * output as 16-bit stereo at 44.1 kHz on an isochronous asynchronous IN
 * endpoint (EP4), so a computer can record the FM-1 over the cable. audio.c
 * fills a ring (uac_render_start, uac_tap); uac_service sends one packet per
 * USB frame from the TIMER5 ISR, nested in the render too (main.c). The
 * update loader leaves both off: MIDI only.
 * FELUCCA_UAC_48K=1 (the default with FELUCCA_UAC) offers 48 kHz too: the host picks the rate with
 * SET_CUR (UAC1 sampling frequency control, two discrete rates in the one alt setting). The engines stay
 * at 44.1 kHz; at 48 kHz uac_tap resamples (polyphase FIR 160 / 147, uac_fir.h) into the ring. 44.1 kHz,
 * the rate until a host asks for another, sends the samples as before, bit for bit.
 * Matryoshka (2026-10-21) builds FELUCCA_UAC=1 with FELUCCA_UAC_48K=0 (uac_fir.h is not in this repo): one rate,
 * 44100, in the format descriptor; SET_CUR is acknowledged and changes nothing, GET_CUR / MIN / MAX say 44100.
 * The samples are this firmware's I2S words (24 bit in the low bits, audio.c): uac_tap takes them >> UAC_IN_SHIFT.
 * usb_uac_on = 0 (usb_uac_switch, update mode in main.c) presents the MIDI-only descriptors of a FELUCCA_UAC=0
 * build, byte for byte, so a problem with the audio function can never take the way back (firmware/test/usb_test.c
 * checks both). */
#ifndef FM1_USB_HAL_MOCK
#include "../hal/fm1_usb.h"   /* registers; relative, so the loader and the host tests find it too */
#endif
#ifndef FELUCCA_CDC
#define FELUCCA_CDC 0
#endif
#ifndef FELUCCA_UAC
#define FELUCCA_UAC 0
#endif
/* EP2 OUT and EP3 feedback share the optional console's endpoints. */
#ifndef FELUCCA_UAC_RETURN
#define FELUCCA_UAC_RETURN (FELUCCA_UAC && !FELUCCA_CDC)
#endif
#ifndef UR_DMA_MEM
#define UR_DMA_MEM
#endif
#if FELUCCA_UAC_RETURN
#include "usb_return.h"
static uint8_t ur_rx[180 + 4] UR_DMA_MEM __attribute__((aligned(4)));
static uint8_t ur_fb[4] UR_DMA_MEM __attribute__((aligned(4)));
static uint16_t ur_frame;
static uint8_t ur_paused;
#endif
#ifndef FELUCCA_UAC_48K
#define FELUCCA_UAC_48K 1
#endif
#ifndef UAC_IN_SHIFT
#define UAC_IN_SHIFT 0           /* uac_tap's input: Felucca's 16-bit range (Matryoshka: 8, 24-bit I2S words) */
#endif
#ifndef FELUCCA_UAC_MIDI_LAST
#define FELUCCA_UAC_MIDI_LAST 1  /* the MIDI streaming interface after the audio streaming one (descriptors, below) */
#endif
#ifndef FELUCCA_UAC_AS_FIRST
#define FELUCCA_UAC_AS_FIRST 1
#endif
/* #535: POWER is written with SoftConn alone (0x40), not with bit 5 too (0x60, 1.0 .. 1.8.2), which in the Mentor MUSB
 * register map is HSEnab (chirp for high speed at a reset). The descriptors are full-speed ones (bcdUSB 1.10). An iPad
 * (iPadOS 26, through a USB-A adapter) reset the FM-1 11,269 times in 49 s without one SETUP (the setup log); with
 * this value and a USB hub between them it works (2026-11-02); whether the value or the hub made the difference was not separated. Whether
 * this register follows the MUSB map is not known: POWER reads 0x70 after a reset with either value written (bits 4..6
 * set), while macOS reports the FM-1 at full speed with both (ioreg "Device Speed" 1). FELUCCA_USB_HS=1 is the old
 * value; the update loader keeps it (its binary stays as shipped). */
#ifndef FELUCCA_USB_HS
#ifdef FELUCCA_LOADER
#define FELUCCA_USB_HS 1
#else
#define FELUCCA_USB_HS 0
#endif
#endif
#define USB_POWER_ON (FELUCCA_USB_HS ? 0x60u : 0x40u)   /* SoftConn (bit 6), with HSEnab (bit 5) or without */
#if !FELUCCA_UAC
#undef FELUCCA_UAC_48K
#define FELUCCA_UAC_48K 0
#undef FELUCCA_UAC_AS_FIRST
#define FELUCCA_UAC_AS_FIRST 0
#undef FELUCCA_UAC_MIDI_LAST
#define FELUCCA_UAC_MIDI_LAST 0
#endif
#if FELUCCA_UAC_MIDI_LAST                 /* the collection follows the interfaces: the stream comes first anyway */
#undef FELUCCA_UAC_AS_FIRST
#define FELUCCA_UAC_AS_FIRST 0
#endif
enum { S_FADDR = 0, S_POWER = 1, S_INTRTX1 = 2, S_INTRTX2 = 3, S_INTRRX1 = 4, S_INTRRX2 = 5, S_INTRUSB = 6,
       S_INTRTX1E = 7, S_INTRTX2E = 8, S_INTRRX1E = 9, S_INTRRX2E = 10, S_INTRUSBE = 11, S_FRAME1 = 12,
       S_FRAME2 = 13, S_INDEX = 14,
       S_TXMAXP = 16, S_CSR0 = 17, S_TXCSR1 = 17, S_TXCSR2 = 18, S_RXMAXP = 19, S_RXCSR1 = 20, S_RXCSR2 = 21,
       S_COUNT0 = 22, S_RXCOUNT1 = 22, S_RXCOUNT2 = 23 };

static uint8_t ep0buf[64 + 4] __attribute__((aligned(4)));
static uint8_t ep1tx[64] __attribute__((aligned(4)));
static uint8_t ep1rx[64 + 4] __attribute__((aligned(4)));
#if FELUCCA_CDC
static uint8_t ep2tx[8] __attribute__((aligned(4)));
static uint8_t ep3tx[64] __attribute__((aligned(4)));
static uint8_t ep3rx[64 + 4] __attribute__((aligned(4)));
/* serial rings: in = host -> console (ISR writes), out = console -> host (ISR reads) */
#define CI_N 256u
#define CO_N 2048u
static uint8_t cdc_in[CI_N], cdc_out[CO_N];
static volatile uint32_t ci_w, ci_r, co_w, co_r;
static struct {
    uint8_t line[7];             /* line coding: just stored and echoed back */
    volatile uint8_t dtr;        /* host has the port open */
    uint8_t e0_rx;               /* SET_LINE_CODING data stage pending */
    uint8_t rx_pend;             /* EP3 OUT packet seen, not yet taken (the ring was full) */
    uint32_t rx_pkts, tx_pkts;
} cdc = {{0x00, 0xC2, 0x01, 0x00, 0, 0, 8}};   /* 115200 8N1 */
#endif

#if FELUCCA_UAC
/* USB audio input. The I2S clock is not locked to USB (about 44,117.6 Hz against the host's 44,100):
 * the endpoint is asynchronous, so each 1 ms packet carries what the ring holds, 44 or 45 frames
 * (the 44.1 pattern) and one more or one fewer while the ring's fill drifts out of its band.
 * The render writes HALF_FRAMES (128) frames every 2.9 ms; the fill measured when a render starts is
 * the low point of that saw tooth, and is kept in UA_LO..UA_HI. A frame waits in the ring for that fill
 * plus its place in the render: 80..256 frames, ~3.8 ms on average (256-frame halves and a 96..160
 * band: ~5.8 ms). Measured under load (65 % CPU): a 64..112 band started renders at
 * 48..119 with no glitch; one render was once seen 29 frames under the floor: a packet (46) must
 * still be in hand then. */
#define UA_N 512u                /* ring, frames (16-bit L | R << 16); a power of two */
/* Matryoshka: eng_render makes the whole half (128 frames) before uac_tap sees any of it, and a heavy patch takes up to
 * the 85 % of the half the overload guard allows (2.5 ms, 108 frames drained meanwhile; 100 %: 128 + 3 adjustments,
 * in packets of up to 46). So the fill at a render's start must cover a whole half and a packet, not Felucca's
 * 80..128 (its taps came block by block during the render): 160..208, ~5.7 ms of latency on average.
 * firmware/test/usb_test.c drives this with renders tapped up to 2.9 ms late. */
#define UA_PRIME 184u            /* silence ahead of the first rendered frame */
#define UA_LO 160u               /* a render may take the whole half: keep a half and a packet in hand */
#define UA_HI 208u
#define UAC_RATE 44100u
#if FELUCCA_UAC_48K
/* 48 kHz: the same times in 48 kHz frames (x 160 / 147); a render of HALF_FRAMES gives 139..140 frames */
#define UA_PRIME48 113u
#define UA_LO48 87u
#define UA_HI48 139u
#define UA_REND48 ((HALF_FRAMES * 160u + 146u) / 147u)
#define UA_MAXF 49u              /* frames in the largest packet: 48 + 1 */
_Static_assert(UA_HI48 + UA_REND48 + UA_MAXF < UA_N, "the ring holds the band, a render and a packet (48 kHz)");
#else
#define UA_MAXF 46u              /* frames in the largest packet */
#endif
#define UAC_MAXP (UA_MAXF * 4u)
_Static_assert(UA_HI + HALF_FRAMES + UA_MAXF < UA_N, "the ring holds the band, a render and a packet");
static uint32_t ua_ring[UA_N];
static volatile uint32_t ua_w, ua_r;
static uint32_t ep4tx[UA_MAXF] __attribute__((aligned(4)));
static struct {
    volatile uint8_t alt;        /* streaming interface setting: 1 = the host records */
    volatile uint8_t r48;        /* the host's rate (SET_CUR): 1 = 48 kHz, 0 = 44.1 (bus reset) */
    uint8_t ring48;              /* the rate the ring was primed for (the render's; a change re-primes) */
    volatile uint8_t go;         /* the ring is primed: the consumer reads it (0: silence packets) */
    volatile uint8_t flowing;    /* the host takes our packets (it may set alt 1 well before it reads) */
    uint8_t queued;              /* a packet was queued since the stream (re)started */
    uint8_t feed;                /* this render feeds the ring (sampled when it starts) */
    uint8_t wait;                /* polls the queued packet has waited */
    uint8_t e0_rx;               /* SET_CUR sampling frequency: data stage pending */
    volatile uint32_t fill_min;  /* ring fill when the last render started */
    uint32_t acc;                /* 44.1 frames per ms: 0.1 frame steps */
    uint32_t last;               /* the last frame sent, repeated on an underrun */
    uint32_t starts, pkts, frames;               /* frames in packets sent from the ring */
    uint32_t underruns, overruns, missed;        /* glitches: ring empty (repeat), ring full (drop), no packet ready */
    uint32_t stalls;                             /* the host stopped reading for > 20 ms (alt still 1) */
    uint32_t adj_up, adj_down;                   /* packets one frame longer / shorter than the pattern */
    uint32_t fill_lo, fill_hi;                   /* range of fill_min since the stream started */
    uint32_t rate_sets;                          /* SET_CUR sampling frequency requests */
} uac;
#if FELUCCA_UAC_48K
#include "uac_fir.h"
/* the resampler's input history: the last 32 frames, written twice so a window of UAC_FIR_N never wraps */
#define RS_H 32u
_Static_assert(RS_H >= UAC_FIR_N && (RS_H & (RS_H - 1u)) == 0, "the history holds a window");
static struct {
    int16_t l[2u * RS_H], r[2u * RS_H];   /* r right after l (the FIR loop reads both from one pointer) */
    uint32_t w;                  /* input frames written */
    uint32_t ph;                 /* the next output's phase, 0..159 (its newest input frame: the next written) */
#if FELUCCA_UAC_TONE
    uint32_t tone;
#endif
} rs;
#endif
#endif

static struct {
    uint8_t up, config, pend_addr, has_pend_addr, e0_tx, e0_zlp;
    const uint8_t *e0_src;
    uint16_t e0_left;
    uint32_t resets, setups, rx_pkts, tx_pkts, sof_seen, timeouts, no_sof;
    uint32_t suspends, max_gap, retries, frame_stalls;   /* diagnostics: suspend events, longest run of polls without SOF */
    uint16_t frame, frame_same;  /* last SOF frame number and how long it has not moved (x 10 ms) */
    uint8_t detached;            /* usb_detach() was called: no retry */
    volatile uint8_t suspended;  /* bus idle > 3 ms (unplugged or host asleep): the UI hides "USB" */
    uint8_t last_setup[8];
    uint8_t sysex[16];
    uint8_t sx_len, sx_on;
    uint8_t rx_pend;             /* EP1 OUT packet seen, not yet taken (the MIDI ring was too full) */
    uint8_t rx_offset;           /* bytes already dispatched from that packet; a pending SysEx pauses it */
    volatile uint8_t uboot_req;
    volatile uint8_t ota_req;    /* F0 22 24 35 7F F7: M-UPGRADE upgrade command (FELUCCA_OTA) */
} usb;

#if FELUCCA_OTA
/* M-UPGRADE/editor SysEx: one received frame at a time (7-bit bytes between F0 and F7). EP1 and the emulator pause
 * until the main loop releases it, keeping later messages in order. A TX ring sends SysEx packets before MIDI. */
static uint8_t sx_frame[848];                          /* (the longest a handler takes: an editor PRESET_PUT of 176 values, 833 bytes; modular.c checks) */
static uint32_t sx_pos;
static volatile uint32_t sx_frame_len;
static volatile uint8_t sx_ready, sx_collect, sx_busy;
#define SXQ 64u
static uint32_t sx_out_q[SXQ];
static volatile uint32_t so_w, so_r;
/* the host stopped reading: a send waited SX_WAIT_MS with no packet taken (the FM-1 on a computer where no app reads its MIDI).
 * Until a packet is taken again, a send that finds no room gives up at once, so the main loop (a step entered, a knob) never
 * waits on a host that is not listening; the editor syncs when it connects. 0: the host reads; else so_r + 1 at the stall */
static uint32_t sx_deaf;
#define SX_WAIT_MS 50u
/* #378: a message longer than the ring that gave up half-way left its packets without an F7; the next send puts one
 * first, so the host's parser never waits for the following message's F0 to end it */
static uint8_t sx_cut;
#endif

/* #486: the editor link's counters (DIAG page 118, main.c m1_diag): where a message to or from the host could be lost.
 * In: SysEx frames handed to the main loop, frames cut short (a status byte or another F0 before the F7), SysEx bytes with no
 * F0 before them (a packet lost mid-message), frames not taken (one arrived while the main loop held the last, or too long),
 * frames the editor's handler and the update protocol took; out: messages queued, sends refused with no host (not configured
 * / suspended), sends refused for want of room. */
static struct {
    uint32_t sx_frames, sx_broken, sx_orphan, sx_lost;
    uint32_t tx_msgs, tx_nohost, tx_noroom;
    uint32_t rx_events;
    uint32_t ed_frames, up_frames;              /* main.c host_poll: frames the editor's handler took, the update protocol took */
} lk;

static volatile uint32_t fm1_ms;                   /* also declared by core.h; parser-only host tests */

/* #535: the USB setup log (DIAG pages 40..107, main.c m1_diag; tools/m1_link.py usblog). Every control transfer the host
 * starts (its 8 SETUP bytes and what the firmware did with it) and the bus events (reset, suspend, resume, the address
 * taking effect, the SIE start / loss, the frame number freezing / moving) go into a ring of USB_LOG_N entries, from the
 * TIMER5 ISR (usb_poll) or from the main loop only while usb.up is 0 (usb_poll is idle then). Nothing is allocated, an
 * entry is 16 bytes, nothing is cleared on a disconnect: the log lives while the FM-1 stays powered, so it can be read
 * on another host than the one that failed. It only watches: the requests and their answers are the same with it.
 * The device build puts it in .lowram (USB_LOG_MEM, modular.c); the update loader has none (USB_LOG 0).
 * Normally the ring keeps the newest USB_LOG_N entries; usb_log_arm (DIAG page 106) starts a one-shot capture that
 * keeps the first USB_LOG_N entries from then on and drops the rest (counted): unplug, plug into the host under test,
 * come back, read. */
#ifndef USB_LOG
#ifdef FELUCCA_LOADER
#define USB_LOG 0
#else
#define USB_LOG 1
#endif
#endif
#if USB_LOG
#ifndef USB_LOG_MEM
#define USB_LOG_MEM
#endif
#ifndef USB_LOG_STATE_MEM
#define USB_LOG_STATE_MEM USB_LOG_MEM
#endif
#define USB_LOG_N 16u                        /* 2 entries per DIAG page; the playback ring shares this SRAM. */
enum { UL_SETUP = 1, UL_RESET, UL_SUSPEND, UL_RESUME, UL_ADDR, UL_SETUP_END, UL_STALL_SENT, UL_STATUS, UL_START, UL_DEAD,
       UL_FROZEN, UL_FRAME_RUN, UL_DETACH, UL_SWITCH };
/* a SETUP's outcome (low 3 bits of a), then what happened to the transfer after (flags) */
enum { UO_PENDING = 0, UO_ACK, UO_IN, UO_OUT, UO_STALL, UO_UNKNOWN };
#define UF_LAST 0x08u                        /* the last IN data packet was loaded (DataEnd) */
#define UF_DONE 0x10u                        /* an EP0 interrupt with nothing pending followed: the status stage completed */
#define UF_ABORT 0x20u                       /* SetupEnd: the host ended the transfer before the firmware did */
#define UF_ZLP 0x40u                         /* a zero-length data packet was sent */
#define UF_STALLED 0x80u                     /* the SIE reported the STALL handshake sent */
typedef struct {
    uint32_t t;                              /* fm1_ms */
    uint8_t kind, a;                         /* UL_*; SETUP: outcome | flags; others: see usb_log_add's callers */
    uint16_t n;                              /* SETUP: data bytes loaded (IN) or received (OUT); others: a repeat count */
    uint8_t s[8];                            /* SETUP: the 8 bytes; others: event data */
} usb_ev_t;
_Static_assert(sizeof(usb_ev_t) == 16u && (USB_LOG_N & (USB_LOG_N - 1u)) == 0, "16-byte entries, a power of two");
static usb_ev_t ul_ring[USB_LOG_N] USB_LOG_MEM;
static struct {
    uint32_t n;                              /* entries added since boot (stored or not) */
    uint32_t base;                           /* one-shot capture: the first entry's number */
    uint32_t cur;                            /* the current SETUP's entry number + 1 (0: none) */
    uint8_t oneshot;
    uint8_t addr;                            /* the address last written to FADDR */
    uint32_t unknown, stalls, stall_sent, stall_setup, setup_end, status, out_data, sie_timeouts;
} ul USB_LOG_STATE_MEM;
static usb_ev_t ul_spare USB_LOG_STATE_MEM;        /* where an entry goes when the one-shot capture is full */

static int ul_stored(uint32_t k)             /* entry k is in the ring */
{
    return ul.oneshot ? k - ul.base < USB_LOG_N : ul.n - k <= USB_LOG_N;
}

static usb_ev_t *usb_log_add(uint32_t kind, uint32_t a)
{
    uint32_t k = ul.n, i;
    usb_ev_t *e;
    if (kind != UL_SETUP && k && ul_stored(k - 1u)) {            /* the same bus event again: count it in the last one */
        e = &ul_ring[(k - 1u) & (USB_LOG_N - 1u)];
        if (e->kind == kind && e->a == (uint8_t)a && e->n != 0xFFFFu) {
            e->n++;
            e->s[4] = (uint8_t)fm1_ms;                           /* (s[4..7]: the last one's time) */
            e->s[5] = (uint8_t)(fm1_ms >> 8);
            e->s[6] = (uint8_t)(fm1_ms >> 16);
            e->s[7] = (uint8_t)(fm1_ms >> 24);
            return &ul_spare;
        }
    }
    ul.n = k + 1u;
    e = ul_stored(k) ? &ul_ring[k & (USB_LOG_N - 1u)] : &ul_spare;
    e->t = fm1_ms;
    e->kind = (uint8_t)kind;
    e->a = (uint8_t)a;
    e->n = 0;
    for (i = 0; i < 8u; i++)
        e->s[i] = 0;
    return e;
}

static usb_ev_t *ul_cur(void)                /* the current SETUP's entry (ul_spare: none, or not stored) */
{
    return ul.cur && ul_stored(ul.cur - 1u) ? &ul_ring[(ul.cur - 1u) & (USB_LOG_N - 1u)] : &ul_spare;
}

static void ul_outcome(uint32_t o)           /* the firmware's answer to the current SETUP (the first one counts) */
{
    usb_ev_t *e = ul_cur();
    if (!(e->a & 7u))
        e->a = (uint8_t)(e->a | o);
}

static void usb_log_arm(void)                /* main loop, interrupts off: a one-shot capture from the next entry */
{
    ul.base = ul.n;
    ul.cur = 0;
    ul.oneshot = 1;
}

static void usb_log_wrap(void)               /* main loop, interrupts off: the newest entries again (the default) */
{
    ul.cur = 0;
    ul.oneshot = 0;
}
static void ul_ev(uint32_t kind, uint32_t a, uint32_t s0, uint32_t s1, uint32_t s2)   /* a bus event */
{
    usb_ev_t *e = usb_log_add(kind, a);
    e->s[0] = (uint8_t)s0;
    e->s[1] = (uint8_t)s1;
    e->s[2] = (uint8_t)s2;
}
#define UL_EV(kind, a, s0, s1, s2) ul_ev(kind, a, s0, s1, s2)
#define UL_FLAG(f) (ul_cur()->a |= (uint8_t)(f))
#define UL_OUTCOME(o) ul_outcome(o)
#define UL_COUNT(c) (ul.c++)
#else
#define UL_EV(kind, a, s0, s1, s2) ((void)0)
#define UL_FLAG(f) ((void)0)
#define UL_OUTCOME(o) ((void)0)
#define UL_COUNT(c) ((void)0)
#endif

#include "midi_queue.h"
static uint32_t midi_out_q[MQ];
static volatile uint32_t mo_w, mo_r;

static void midi_out_event(uint32_t pkt)            /* from the audio ISR */
{
    if (usb.config && mo_w - mo_r < MQ) {
        midi_out_q[mo_w % MQ] = pkt;
        RING_PUBLISH();
        mo_w++;
    }
}

/* ------------------------------------------------------- descriptors --- */
/* Two functions: audio + MIDI (0 audio control, 1 audio streaming, 2 MIDI streaming with FELUCCA_UAC and
 * FELUCCA_UAC_MIDI_LAST, the default; 0 audio control, 1 MIDI streaming, 2 audio streaming with
 * FELUCCA_UAC_MIDI_LAST=0, 1.0 .. 1.8.2's order; 0 audio control, 1 MIDI streaming without FELUCCA_UAC)
 * and, with FELUCCA_CDC, the CDC-ACM console (communication + data). The endpoints never move:
 * EP1 MIDI, EP2 CDC notify, EP3 CDC data, EP4 audio.
 * bcdDevice: 3.00 MIDI, +0.10 the audio input (+0.20 since 1.1: 44.1 and 48 kHz, FELUCCA_UAC_48K), +0.08 the
 * audio streaming interface first in the AC collection (1.5.1, FELUCCA_UAC_AS_FIRST, #67), +0.80 MIDI the last
 * interface (1.8.3, FELUCCA_UAC_MIDI_LAST: 3.90, Felucca's number for the same layout), +0.01 CDC
 * (+0.02 per FELUCCA_USB_LAYOUT step, so a host never reuses what it learnt about another layout).
 * FELUCCA_USB_LAYOUT, how the CDC build presents itself (#67: macOS 13-15 attach Apple's CDC composite
 * driver to a misc / IAD device that has a CDC function, and their kernel audio driver then never
 * takes the audio interfaces; that is the console, not the interface order below, which matters to macOS
 * 13-15 and iPadOS without it):
 *   0  1.0: device class EF 02 01 (misc / IAD), audio + MIDI IF 0.., CDC last         (the default)
 *   1  CDC first: CDC IF 0-1, then audio + MIDI, both with IADs, EF 02 01
 *   2  as 0 with device class 00 00 01: outside AppleUSBCDC's device personalities
 *      (02 * *, EF 02 01, 00 00 00); the IADs stay for Windows / Linux (test build)
 *   3  as 0 with device class 00 00 00 (test build: does AppleUSBCDC's "Vendor" personality take it?)
 * usb_cdc_on (FELUCCA_CDC_DEFAULT at boot; usb_cdc_switch re-enumerates): 0 presents the device without
 * the console, byte for byte as a FELUCCA_CDC=0 build: device class 0, audio + MIDI, no IAD. */
#ifndef FELUCCA_USB_LAYOUT
#define FELUCCA_USB_LAYOUT 0
#endif
#ifndef FELUCCA_CDC_DEFAULT
#define FELUCCA_CDC_DEFAULT 1
#endif
#ifndef FELUCCA_USB_PID
#define FELUCCA_USB_PID 0x0001   /* the update loader is 0x0002 */
#endif
#if FELUCCA_USB_LAYOUT < 0 || FELUCCA_USB_LAYOUT > 3
#error "FELUCCA_USB_LAYOUT is 0..3"
#endif

#define D_CFG(len, nif) 9, 2, (len) & 0xFF, (len) >> 8, (nif), 1, 0, 0x80, 50
#define D_IAD(first, n, cls, sub, proto) 8, 0x0B, (first), (n), (cls), (sub), (proto), 0
#if FELUCCA_UAC_48K
#define D_FMT 14, 0x24, 2, 1, 2, 2, 16, 2, 0x44, 0xAC, 0x00, 0x80, 0xBB, 0x00,   /* 44100, 48000 */
#define FMT_LEN 14
#elif FELUCCA_UAC
#define D_FMT 11, 0x24, 2, 1, 2, 2, 16, 1, UAC_RATE & 0xFF, (UAC_RATE >> 8) & 0xFF, UAC_RATE >> 16,
#define FMT_LEN 11
#else
#define FMT_LEN 0
#endif
/* audio control for MIDI alone: the AC header lists the MIDI streaming interface only */
#define D_AC_MIDI(a) 9, 4, (a), 0, 0, 1, 1, 0, 0, 9, 0x24, 1, 0x00, 0x01, 9, 0, 1, (a) + 1,
#if FELUCCA_UAC
/* The interface order (FELUCCA_UAC_MIDI_LAST; Felucca #67, bisected by darosh on macOS 15.8.1, fm1-loom#7;
 * Felucca's BSP commit cd76d43): with the MIDI streaming interface as interface 1, between audio control and
 * audio streaming, macOS 13-15 and iPadOS (26, USB-C) show neither the audio input nor, on the iPad, the MIDI
 * port, whatever the AC collection lists or in which order. With the audio streaming interface right after
 * audio control and MIDI after it, both appear there; Felucca's build with it was confirmed on iPadOS, macOS 15,
 * Windows 11, Android and Linux. The collection lists the interfaces in their order and keeps MIDI: Linux's
 * snd-usb-audio makes a MIDI port only for a MIDI streaming interface in the collection (sound/usb/card.c,
 * snd_usb_create_streams). The class spec gives neither order a meaning.
 *   1  audio control, audio streaming, MIDI; the collection {1, 2}                (the default, since 1.8.3)
 *   0  audio control, MIDI, audio streaming (1.0 .. 1.8.2); the collection {2, 1} with FELUCCA_UAC_AS_FIRST
 *      (1.5.1 .. 1.8.2: meant to carry the kernel AppleUSBAudio's collection walk, AppleUSBAudio-273.4.1
 *      AUAConfigurationDictionary::parseConfigurationDescriptor, past MIDI; with MIDI as interface 1 it did not
 *      help on macOS 15), else {1, 2}.
 * The requests (SET_INTERFACE, GET_INTERFACE) use the numbers by name (UAC_AS_IF); the endpoints never move. */
#if FELUCCA_UAC_MIDI_LAST
#define IF_AS 1                                            /* from the audio function's first interface */
#define IF_MIDI (2 + FELUCCA_UAC_RETURN)
#else
#define IF_MIDI 1
#define IF_AS 2
#endif
#if FELUCCA_UAC_AS_FIRST || FELUCCA_UAC_MIDI_LAST
#define AC_COLL(a) (a) + IF_AS, (a) + IF_MIDI
#else
#define AC_COLL(a) (a) + IF_MIDI, (a) + IF_AS
#endif
/* bDelay of each AS general descriptor (UAC1 4.5.2, in frames = ms): the measured typical delay, rounded to
 * the nearest whole frame (D-1351; issue #870, measured on the test rig): recording (engine -> EP4 IN) about
 * 5.7 ms, the ring at 160..208 frames when a block starts and a 128-frame block tapped at once; playback
 * (EP2 OUT -> mix) about 5.4-5.8 ms, the 512-frame queue filled 3.9-7.8 ms. Both round to 6. */
#define UAC_DELAY_IN 6
#define UAC_DELAY_OUT 6
#if FELUCCA_UAC_RETURN
#define AC_HEAD(a) 11, 0x24, 1, 0, 1, 53, 0, 3, (a)+1, (a)+2, (a)+3,
#define AC_RETURN 12, 0x24, 2, 3, 1, 1, 0, 2, 3, 0, 0, 0, 9, 0x24, 3, 4, 1, 3, 0, 3, 0,
#define D_RETURN(a) \
    9, 4, (a)+2, 0, 0, 1, 2, 0, 0, \
    9, 4, (a)+2, 1, 2, 1, 2, 0, 0, \
    7, 0x24, 1, 3, UAC_DELAY_OUT, 1, 0, \
    11, 0x24, 2, 1, 2, 2, 16, 1, 0x44, 0xAC, 0, \
    9, 5, 0x02, 0x05, 180, 0, 1, 0, 0x83, \
    7, 0x25, 1, 1, 0, 0, 0, \
    9, 5, 0x83, 0x11, 3, 0, 1, 4, 0,
#else
#define AC_HEAD(a) 10, 0x24, 1, 0, 1, 31, 0, 2, AC_COLL(a),
#define AC_RETURN
#define D_RETURN(a)
#endif
#define D_AC(a)                                                                                      \
    9, 4, (a), 0, 0, 1, 1, 0, 0,                                                                     \
    AC_HEAD(a) AC_RETURN \
    12, 0x24, 2, 1, 0x03, 0x06, 0, 2, 0x03, 0x00, 0, 0,    /* input terminal 1: line, 2 ch (L R) */      \
    9, 0x24, 3, 2, 0x01, 0x01, 0, 1, 0,                    /* output terminal 2: USB streaming, from 1 */
#define D_AS(s)                                                                                      \
    9, 4, (s), 0, 0, 1, 2, 0, 0,                           /* audio streaming, alt 0: no bandwidth */    \
    9, 4, (s), 1, 1, 1, 2, 0, 0,                           /* alt 1: the stream */                      \
    7, 0x24, 1, 2, UAC_DELAY_IN, 0x01, 0x00,               /* AS general: terminal 2, delay, PCM */     \
    D_FMT                                                  /* type I: 2 ch, 16 bit, the rates */        \
    9, 5, 0x84, 0x05, UAC_MAXP & 0xFF, UAC_MAXP >> 8, 1, 0, 0,   /* EP4 IN isochronous async, 1 ms */   \
    7, 0x25, 1, 0x01, 0, 0, 0,                             /* CS endpoint: sampling frequency control */
#else
#define D_RETURN(a)
#define D_AC(a) D_AC_MIDI(a)
#define D_AS(s)
#define IF_MIDI 1
#define IF_AS 2
#endif
#define D_MIDI(m)                                                                                    \
    9, 4, (m), 0, 2, 1, 3, 0, 0,                                                                     \
    7, 0x24, 1, 0x00, 0x01, 0x41, 0x00,                                                              \
    6, 0x24, 2, 1, 1, 0,                                                                             \
    6, 0x24, 2, 2, 2, 0,                                                                             \
    9, 0x24, 3, 1, 3, 1, 2, 1, 0,                                                                    \
    9, 0x24, 3, 2, 4, 1, 1, 1, 0,                                                                    \
    9, 5, 0x01, 2, 64, 0, 0, 0, 0,                                                                   \
    5, 0x25, 1, 1, 1,                                                                                \
    9, 5, 0x81, 2, 64, 0, 0, 0, 0,                                                                   \
    5, 0x25, 1, 1, 3,
/* audio + MIDI from interface a, in the order FELUCCA_UAC_MIDI_LAST picks */
#if FELUCCA_UAC_MIDI_LAST
#define D_AUDIO(a) D_AC(a) D_AS((a) + IF_AS) D_RETURN(a) D_MIDI((a) + IF_MIDI)
#else
#define D_AUDIO(a) D_AC(a) D_MIDI((a) + IF_MIDI) D_AS((a) + IF_AS)
#endif
#define AUD_NIF (2 + FELUCCA_UAC + FELUCCA_UAC_RETURN)
#define AUD_LEN (92 + (63 + FMT_LEN) * FELUCCA_UAC + 83 * FELUCCA_UAC_RETURN)
#define D_CDC(c)                                                                                     \
    D_IAD((c), 2, 2, 2, 1),                                /* IAD: CDC ACM */                           \
    9, 4, (c), 0, 1, 2, 2, 1, 0,                           /* communication */                          \
    5, 0x24, 0x00, 0x10, 0x01,                             /* header 1.10 */                            \
    5, 0x24, 0x01, 0x00, (c) + 1,                          /* call management: the data IF */           \
    4, 0x24, 0x02, 0x02,                                   /* ACM: line coding + state */               \
    5, 0x24, 0x06, (c), (c) + 1,                           /* union */                                  \
    7, 5, 0x82, 3, 8, 0, 16,                               /* EP2 IN interrupt (never sent) */          \
    9, 4, (c) + 1, 0, 2, 0x0A, 0, 0, 0,                    /* data */                                   \
    7, 5, 0x03, 2, 64, 0, 0,                               /* EP3 OUT bulk */                           \
    7, 5, 0x83, 2, 64, 0, 0,                               /* EP3 IN bulk */
#define CDC_LEN 66                                         /* with its IAD */
#define BCD_LO(cdc)                                                                                  \
    (0x10 * (FELUCCA_UAC + FELUCCA_UAC_48K) + 0x08 * FELUCCA_UAC_AS_FIRST + 0x80 * FELUCCA_UAC_MIDI_LAST +        \
     ((cdc) ? 0x01 + 2 * FELUCCA_USB_LAYOUT : 0))
#define D_DEV_BASE(bcdusb, cls, sub, proto, lo, hi)                                                       \
    18, 1, (bcdusb) & 0xFF, (bcdusb) >> 8, (cls), (sub), (proto), 64, 0x09, 0x12, FELUCCA_USB_PID & 0xFF, \
    FELUCCA_USB_PID >> 8, (lo), (hi), 1, 2, 0, 1
#define D_DEV_BCD(bcdusb, cls, sub, proto, lo) D_DEV_BASE(bcdusb, cls, sub, proto, lo, 3)
#define D_DEV(bcdusb, cls, sub, proto, cdc) D_DEV_BASE(bcdusb, cls, sub, proto, FELUCCA_UAC_RETURN ? 0 : BCD_LO(cdc), FELUCCA_UAC_RETURN ? 4 : 3)

/* without the console (FELUCCA_CDC=0, or usb_cdc_on = 0): class 0, no IAD, as a plain USB-MIDI / audio device */
#define CFG_LEN_PLAIN (9 + AUD_LEN)
static const uint8_t DEV_DESC_PLAIN[18] = {D_DEV(0x0110, 0, 0, 0, 0)};
static const uint8_t CFG_DESC_PLAIN[] = {D_CFG(CFG_LEN_PLAIN, AUD_NIF), D_AUDIO(0)};
typedef char cfg_plain_len_ok[sizeof CFG_DESC_PLAIN == CFG_LEN_PLAIN ? 1 : -1];
#if FELUCCA_UAC
/* MIDI only (usb_uac_on = 0, update mode): a FELUCCA_UAC=0 build's plain descriptors, byte for byte */
#define CFG_LEN_MIDI (9 + 92)
static const uint8_t DEV_DESC_MIDI[18] = {D_DEV_BCD(0x0110, 0, 0, 0, 0)};
static const uint8_t CFG_DESC_MIDI[] = {D_CFG(CFG_LEN_MIDI, 2), D_AC_MIDI(0) D_MIDI(1)};
typedef char cfg_midi_len_ok[sizeof CFG_DESC_MIDI == CFG_LEN_MIDI ? 1 : -1];
static uint8_t usb_uac_on = 1;                             /* the audio function is presented (read by the TIMER5 ISR) */
#define UAC_ON usb_uac_on
#else
#define UAC_ON 0
#endif
#if FELUCCA_CDC
#define CFG_LEN (9 + 8 + AUD_LEN + CDC_LEN)
#define USB_NIF (AUD_NIF + 2)
#if FELUCCA_USB_LAYOUT == 1
#define AUD_IF_CDC 2u                                      /* the audio function's first interface */
#define CDC_IF_CDC 0u
#else
#define AUD_IF_CDC 0u
#define CDC_IF_CDC AUD_NIF
#endif
#if FELUCCA_USB_LAYOUT == 2
static const uint8_t DEV_DESC[18] = {D_DEV(0x0200, 0x00, 0x00, 0x01, 1)};
#elif FELUCCA_USB_LAYOUT == 3
static const uint8_t DEV_DESC[18] = {D_DEV(0x0200, 0x00, 0x00, 0x00, 1)};
#else
static const uint8_t DEV_DESC[18] = {D_DEV(0x0200, 0xEF, 0x02, 0x01, 1)};   /* misc / IAD */
#endif
static const uint8_t CFG_DESC[] = {
    D_CFG(CFG_LEN, USB_NIF),
#if FELUCCA_USB_LAYOUT == 1
    D_CDC(CDC_IF_CDC)
#endif
    D_IAD(AUD_IF_CDC, AUD_NIF, 1, 1, 0),                  /* IAD: audio + MIDI */
    D_AUDIO(AUD_IF_CDC)
#if FELUCCA_USB_LAYOUT != 1
    D_CDC(CDC_IF_CDC)
#endif
};
typedef char cfg_len_ok[sizeof CFG_DESC == CFG_LEN ? 1 : -1];
static uint8_t usb_cdc_on = FELUCCA_CDC_DEFAULT != 0;      /* the console is presented (read by the TIMER5 ISR) */
#define USB_CDC_ON usb_cdc_on
#define AUD_IF (usb_cdc_on ? AUD_IF_CDC : 0u)
#else
#define DEV_DESC DEV_DESC_PLAIN
#define CFG_DESC CFG_DESC_PLAIN
#define USB_CDC_ON 0
#define AUD_IF 0u
#endif
#define UAC_AS_IF (AUD_IF + IF_AS)                         /* the audio streaming interface */
static const uint8_t STR0[4] = {4, 3, 0x09, 0x04};
#ifdef FELUCCA_LOADER                                /* the update loader keeps Felucca's manufacturer: it stays byte for byte */
static const uint8_t STR1[] = {42, 3, 'H', 0, 0xFC, 0, 'g', 0, 'e', 0, 'l', 0, 't', 0, 'o', 0, 'n', 0, ' ', 0, 'I', 0,
                               'n', 0, 's', 0, 't', 0, 'r', 0, 'u', 0, 'm', 0, 'e', 0, 'n', 0, 't', 0, 's', 0};
#else
static const uint8_t STR1[] = {32, 3, 'b', 0, 'r', 0, 'i', 0, 'g', 0, 'h', 0, 'g', 0, 'h', 0, 't', 0, ' ', 0, 's', 0, 't', 0, 'u', 0, 'd', 0, 'i', 0, 'o', 0};   /* the manufacturer */
#endif
#ifdef FELUCCA_LOADER
static const uint8_t STR2[] = {30, 3, 'F', 0, 'e', 0, 'l', 0, 'u', 0, 'c', 0, 'c', 0, 'a', 0, ' ', 0, 'U', 0, 'p', 0,
                               'd', 0, 'a', 0, 't', 0, 'e', 0};
#else
static const uint8_t STR2[] = {22, 3, 'M', 0, 'a', 0, 't', 0, 'r', 0, 'y', 0, 'o', 0, 's', 0, 'h', 0, 'k', 0, 'a', 0};   /* the product: the MIDI port is named after it */
#endif

#if FELUCCA_DEVICE_IDENTITY
/* Only successfully committed names enter the next enumeration snapshot.
 * TIMER5 cannot see a half-copy from the main loop. Serial is read-only. */
static char di_usb_name[17], di_usb_saved_name[17];
#ifndef DI_LOCK
#define DI_LOCK() 0u
#define DI_UNLOCK(k) ((void)(k))
#endif
static void di_usb_commit(void)
{
    uint32_t key=DI_LOCK();
    for (uint32_t i=0;i<17;i++) di_usb_saved_name[i]=di_name[i];
    DI_UNLOCK(key);
}
static void di_usb_snapshot(void)
{
    for (uint32_t i=0;i<17;i++) di_usb_name[i]=di_usb_saved_name[i];
}
static uint8_t di_desc[84] UR_DMA_MEM;                     /* the longest string: a named serial, 41 characters */
static int di_usb_serial_ok(void)
{
    uint8_t any=0, all=255;
    for (uint32_t i=0;i<16;i++) { any |= di_serial[i]; all &= di_serial[i]; }
    return any && all != 255;
}
/* A named FM-1's USB serial is the flash ID, '-' and 8 hexadecimal digits of the name's FNV-1a hash (32 bit): CoreMIDI
 * keeps one device record per serial and never renames it, so a renamed FM-1 must come back as a new device for its new
 * name to show (D-931). The same name gives the same serial; an unnamed FM-1 keeps the bare flash ID. */
static uint32_t di_name_hash(void)
{
    uint32_t h=2166136261u;
    for (uint32_t i=0;i<16 && di_usb_name[i];i++) { h^=(uint8_t)di_usb_name[i]; h*=16777619u; }
    return h;
}
static uint16_t di_usb_string(uint32_t index)
{
    static const char prefix[]="Matryoshka";
    static const char hex[]="0123456789ABCDEF";
    uint32_t n=0;
    if (index==2) {
        for (uint32_t i=0;i<10;i++) { di_desc[2+2*n]=(uint8_t)prefix[i]; di_desc[3+2*n++]=0; }
        if (di_usb_name[0]) {
            di_desc[2+2*n]=' '; di_desc[3+2*n++]=0;
            for (uint32_t i=0;i<16 && di_usb_name[i];i++) { di_desc[2+2*n]=(uint8_t)di_usb_name[i]; di_desc[3+2*n++]=0; }
        }
    } else {
        for (uint32_t i=0;i<16;i++) {
            di_desc[2+2*n]=(uint8_t)hex[di_serial[i]>>4]; di_desc[3+2*n++]=0;
            di_desc[2+2*n]=(uint8_t)hex[di_serial[i]&15]; di_desc[3+2*n++]=0;
        }
        if (di_usb_name[0]) {
            uint32_t h=di_name_hash();
            di_desc[2+2*n]='-'; di_desc[3+2*n++]=0;
            for (uint32_t i=0;i<8;i++) { di_desc[2+2*n]=(uint8_t)hex[(h>>(28-4*i))&15]; di_desc[3+2*n++]=0; }
        }
    }
    di_desc[0]=(uint8_t)(2+2*n); di_desc[1]=3; return di_desc[0];
}
#endif

static int get_desc(uint32_t wvalue, const uint8_t **d, uint16_t *l)
{
#if FELUCCA_UAC
    if (!usb_uac_on && ((wvalue >> 8) == 1u || (wvalue >> 8) == 2u)) {   /* MIDI only (update mode) */
        *d = (wvalue >> 8) == 1u ? DEV_DESC_MIDI : CFG_DESC_MIDI;
        *l = (uint16_t)((wvalue >> 8) == 1u ? sizeof DEV_DESC_MIDI : sizeof CFG_DESC_MIDI);
        return 1;
    }
#endif
#if FELUCCA_DEVICE_IDENTITY
    if (UAC_ON && (wvalue >> 8)==1) {
        for (uint32_t i=0;i<18;i++) di_desc[i]=DEV_DESC_PLAIN[i];
        di_desc[16]=di_usb_serial_ok() ? 3 : 0;
        *d=di_desc; *l=18; return 1;
    }
    if (UAC_ON && ((wvalue==0x0302) || (wvalue==0x0303 && di_usb_serial_ok()))) {
        *l=di_usb_string(wvalue & 255); *d=di_desc; return 1;
    }
#endif
    switch (wvalue >> 8) {
    case 1:
        *d = USB_CDC_ON ? DEV_DESC : DEV_DESC_PLAIN;
        *l = 18;
        return 1;
    case 2:
        *d = USB_CDC_ON ? CFG_DESC : CFG_DESC_PLAIN;
        *l = (uint16_t)(USB_CDC_ON ? sizeof CFG_DESC : sizeof CFG_DESC_PLAIN);
        return 1;
    case 3:
        switch (wvalue & 0xFFu) {
        case 0:
            *d = STR0;
            *l = sizeof STR0;
            return 1;
        case 1:
            *d = STR1;
            *l = sizeof STR1;
            return 1;
        case 2:
            *d = STR2;
            *l = sizeof STR2;
            return 1;
        default:
            return 0;
        }
    default:
        return 0;
    }
}

/* ---------------------------------------------------------- the SIE --- */
static void sie_dead(uint32_t r)                        /* the SIE stopped answering: usb_poll stops (usb_retry starts it) */
{
    (void)r;
    if (usb.up)                                         /* (usb_start's own failures are logged by usb_start) */
        UL_EV(UL_DEAD, r, 0, 0, 0);
    usb.up = 0;
}

#ifndef FELUCCA_LOADER
/* #1339: an SIE that stops answering inside usb_poll (the cable pulled out: with no VBUS the SIE does not answer, see
 * usb_retry) costs that poll one timeout, 20000 polls of _done inside TIMER5's interrupt, and no more: the rest of
 * the poll touches no SIE register (sie_stuck), and SIE_STUCK_POLLS polls in a row with a timeout stop USB until
 * usb_retry starts it again. Before, each SIE access of every poll waited its own timeout, and only 50 in a row
 * stopped USB, never if some registers still answered: the key scan's glow pulse ends behind TIMER5 (#803) and
 * came late. The update loader keeps its own rule (its build is unchanged) */
#define SIE_STUCK_POLLS 3u
static uint8_t sie_in_poll, sie_stuck, sie_stuck_polls;
#define SIE_SKIP() (sie_stuck)
#define SIE_TIMED_OUT() (sie_stuck = sie_in_poll)
#else
#define SIE_SKIP() 0
#define SIE_TIMED_OUT() ((void)0)
#endif

static void sie_wr(uint32_t r, uint32_t v)
{
    uint32_t n = 20000;
    if (!fm1_usb_sie_on() || SIE_SKIP())
        return;
    fm1_usb_sie_wr_start(r, v);
    while (!fm1_usb_sie_done() && --n)
        ;
    if (n) {
        usb.timeouts = 0;                               /* consecutive failures only */
        return;
    }
    SIE_TIMED_OUT();
    UL_COUNT(sie_timeouts);
    if (++usb.timeouts > 50u)
        sie_dead(r);                                    /* SIE dead (no clock?): stop polling it */
}

static uint32_t sie_rd(uint32_t r)
{
    uint32_t n = 20000;
    if (!fm1_usb_sie_on() || SIE_SKIP())
        return 0;
    fm1_usb_sie_rd_start(r);
    while (!fm1_usb_sie_done())
        if (!--n) {
            SIE_TIMED_OUT();
            UL_COUNT(sie_timeouts);
            if (++usb.timeouts > 50u)
                sie_dead(r);
            return 0;
        }
    usb.timeouts = 0;
    return fm1_usb_sie_data();
}

#if FELUCCA_UAC
static void uac_ep4_reset(void)                         /* drop a queued packet; isochronous mode */
{
    sie_wr(S_INDEX, 4);
    sie_wr(S_TXCSR1, 0x48);                             /* ClrDataTog + FlushFIFO (SDK usb_g_ep_config) */
    sie_wr(S_TXCSR2, 0);
    sie_wr(S_TXCSR1, 0);
    sie_wr(S_TXCSR2, 0x40);                             /* ISO */
}

static void uac_stream(uint32_t alt)                    /* SET_INTERFACE, configuration, bus reset */
{
    uac.go = 0;                                         /* the next render primes the ring again */
    uac.flowing = 0;                                    /* ... once the host has taken a packet */
    uac.queued = 0;
    uac.wait = 0;
    RING_PUBLISH();
    uac.alt = (uint8_t)alt;
    uac.acc = 0;
    uac.last = 0;
    if (alt) {                                          /* (the fill range of the last stream stays readable) */
        uac.starts++;
        uac.fill_lo = 0xFFFFFFFFu;
        uac.fill_hi = 0;
    }
}

/* SET_CUR sampling frequency (any time: before or after SET_INTERFACE; a bus reset goes back to 44.1).
 * 48 kHz when built with it and asked for (the nearer of the two), else 44.1. A change restarts the
 * stream: silence packets until the next render primes the ring at the new rate. */
static void uac_rate_set(uint32_t hz)
{
    uint8_t r48 = FELUCCA_UAC_48K && hz >= (UAC_RATE + 48000u) / 2u;
    if (r48 == uac.r48)
        return;
    uac.go = 0;
    RING_PUBLISH();
    uac.r48 = r48;
    uac.acc = 0;
    uac.pkts = uac.frames = 0;                          /* the measured rate (console) starts again */
}
#endif

#if FELUCCA_UAC_RETURN
/* Endpoint setup/release follows Melodee usb_audio.c (Kerem Kilic,
 * GPL-3.0-only, 165d177a425944f3d30b0b669255a6ed0050c3a5).
 * RXMAXP=0xff matters on this controller: an exact size loses alternate
 * OUT packets. The extra four DMA bytes above are the hardware guard. */
static void ur_config(void)
{
    ur_start(0);
    fm1_usb_ep_rxbuf(2, ur_rx);
    sie_wr(S_INDEX, 2);
    sie_wr(S_RXMAXP, 0xff);
    sie_wr(S_RXCSR1, 0x90);
    sie_wr(S_RXCSR2, 0x40);
    fm1_usb_ep_txbuf(3, ur_fb);
    sie_wr(S_INDEX, 3);
    sie_wr(S_TXMAXP, 0xff);
    sie_wr(S_TXCSR1, 0x48);
    sie_wr(S_TXCSR2, 0x40);
    sie_wr(S_INTRRX1E, 0x06);
    fm1_usb_ep_enable((1u<<2) | (1u<<3));
    ur_frame = 0xffff;
}
static void ur_service(void)
{
    if (!usb.up || !usb.config || !UAC_ON) {
        if (ur_alt) ur_start(0);
        return;
    }
    if (usb.suspended) {
        if (!ur_paused) { ur_start(ur_alt); ur_paused=1; }
        return;
    }
    ur_paused=0;
    if (!ur_alt) return;
    uint32_t hi, lo, again;
    do {
        hi = sie_rd(S_FRAME2) & 7u;
        lo = sie_rd(S_FRAME1);
        again = sie_rd(S_FRAME2) & 7u;
    } while (hi != again && usb.up);
    uint16_t frame = (uint16_t)(lo | again<<8);
    if (frame != ur_frame) {
        ur_frame = frame;
        uint32_t feedback = ur_feedback();
        sie_wr(S_INDEX, 3);
        if (!(sie_rd(S_TXCSR1) & 1u)) {
            ur_fb[0] = (uint8_t)feedback; ur_fb[1] = (uint8_t)(feedback>>8); ur_fb[2] = (uint8_t)(feedback>>16);
            fm1_usb_ep_send(3, ur_fb, 3);
            sie_wr(S_TXCSR1, 1);
        }
    }
    sie_wr(S_INDEX, 2);
    uint32_t csr = sie_rd(S_RXCSR1);
    if (csr & 1u) {
        uint32_t n = sie_rd(S_RXCOUNT1) | sie_rd(S_RXCOUNT2)<<8;
        fm1_usb_rx_sync();
        if (!(csr & 0x0cu) && n <= 180u) ur_receive(ur_rx, n);
        sie_wr(S_RXCSR1, 0x10);
    }
}
static int uac_play_mix(int32_t *out, uint32_t n, uint32_t master)
{
    if (!usb.up || !usb.config || usb.suspended) {
        ur_r = ur_w; ur_playing = 0;
        return 0;
    }
#if FELUCCA_DEVICE_IDENTITY
    ur_level = di_level;
#endif
    ur_master = master;                     /* MASTER scales the return as it does the synth (D-930) */
    ur_mix(out, n);
    return ur_playing && ur_level && ur_master;
}
#endif

static void ep1_config(void)
{
    fm1_usb_ep_txbuf(1, ep1tx);
    fm1_usb_ep_rxbuf(1, ep1rx);
    sie_wr(S_INDEX, 1);
    sie_wr(S_TXMAXP, 0xFF);
    sie_wr(S_TXCSR1, 0x48);
    sie_wr(S_TXCSR2, 0);
    sie_wr(S_RXMAXP, 0xFF);
    sie_wr(S_RXCSR1, 0x90);
    sie_wr(S_RXCSR2, 0);
    sie_wr(S_INTRRX1E, 0x02);
    fm1_usb_ep_enable(1u << 1);
#if FELUCCA_CDC
    if (!usb_cdc_on)
        goto no_cdc;                                    /* presented without the console: EP2 / EP3 unused */
    fm1_usb_ep_txbuf(2, ep2tx);
    sie_wr(S_INDEX, 2);
    sie_wr(S_TXMAXP, 0xFF);
    sie_wr(S_TXCSR1, 0x48);
    sie_wr(S_TXCSR2, 0);
    fm1_usb_ep_txbuf(3, ep3tx);
    fm1_usb_ep_rxbuf(3, ep3rx);
    sie_wr(S_INDEX, 3);
    sie_wr(S_TXMAXP, 0xFF);
    sie_wr(S_TXCSR1, 0x48);
    sie_wr(S_TXCSR2, 0);
    sie_wr(S_RXMAXP, 0xFF);
    sie_wr(S_RXCSR1, 0x90);
    sie_wr(S_RXCSR2, 0);
    sie_wr(S_INTRRX1E, 0x0A);
    fm1_usb_ep_enable((1u << 2) | (1u << 3));
    cdc.rx_pend = 1;                                    /* look once: a packet may already wait */
no_cdc:;
#endif
#if FELUCCA_UAC
    uac_stream(0);
#if FELUCCA_UAC_RETURN
    ur_start(0);
#endif
    if (!usb_uac_on)
        return;                                         /* MIDI only: EP4 unused */
#if FELUCCA_UAC_RETURN
    ur_config();
#endif
    fm1_usb_ep4_txbuf(ep4tx);
    sie_wr(S_INDEX, 4);
    sie_wr(S_TXMAXP, 0xFF);
    uac_ep4_reset();
    fm1_usb_ep_enable(1u << 4);
#endif
}

static void e0_chunk(void)
{
    uint32_t n = usb.e0_left > 64u ? 64u : usb.e0_left, i;
    int last;
    for (i = 0; i < n; i++)
        ep0buf[i] = usb.e0_src[i];
    fm1_usb_ep0_send(ep0buf, n);
    usb.e0_src += n;
    usb.e0_left = (uint16_t)(usb.e0_left - n);
    last = usb.e0_left == 0 && !(n == 64u && usb.e0_zlp);
    if (usb.e0_left == 0 && n == 64u)
        usb.e0_zlp = 0;
#if USB_LOG
    {
        usb_ev_t *e = ul_cur();
        e->n = (uint16_t)(e->n + n);
        e->a = (uint8_t)(e->a | (n ? 0u : UF_ZLP) | (last ? UF_LAST : 0u));
    }
#endif
    sie_wr(S_INDEX, 0);
    sie_wr(S_CSR0, last ? 0x0A : 0x02);
    if (last)
        usb.e0_tx = 0;
}

static void e0_send(const uint8_t *p, uint16_t len, uint16_t wlen)
{
    if (len > wlen)
        len = wlen;
    usb.e0_src = p;
    usb.e0_left = len;
    usb.e0_zlp = (len < wlen) && (len % 64u == 0);
    usb.e0_tx = 1;
    UL_OUTCOME(UO_IN);
    sie_wr(S_INDEX, 0);
    sie_wr(S_CSR0, 0x40);
    e0_chunk();
}

static void ep0_service(void)
{
    static const uint8_t zero2[2];
    uint32_t csr, i;
    uint16_t wvalue, wlength;
    uint8_t *s = usb.last_setup;
    if (usb.has_pend_addr) {
        sie_wr(S_FADDR, usb.pend_addr);
        usb.has_pend_addr = 0;
#if USB_LOG
        ul.addr = usb.pend_addr;
        UL_EV(UL_ADDR, usb.pend_addr, sie_rd(S_POWER), 0, 0);   /* (POWER: the MUSB map's bit 4 is HSMode; not confirmed here) */
#endif
    }
    sie_wr(S_INDEX, 0);
    csr = sie_rd(S_CSR0);
    if (csr & 0x04u) {                                  /* SentStall */
#if USB_LOG
        ul.stall_sent++;
        UL_FLAG(UF_STALLED);
        if (csr & 0x01u) {                              /* a SETUP waits with it: this return leaves it unanswered */
            ul.stall_setup++;
            UL_EV(UL_STALL_SENT, csr, 0, 0, 0);
        }
#endif
        sie_wr(S_CSR0, 0);
        usb.e0_tx = 0;
#if FELUCCA_CDC
        cdc.e0_rx = 0;
#endif
#if FELUCCA_UAC
        uac.e0_rx = 0;
#endif
        return;
    }
    if (csr & 0x10u) {                                  /* SetupEnd: the host abandoned the transfer */
#if USB_LOG
        ul.setup_end++;
        UL_FLAG(UF_ABORT);
        UL_EV(UL_SETUP_END, csr, usb.e0_tx, usb.e0_left, usb.e0_left >> 8);
#endif
        sie_wr(S_CSR0, 0x80);
        usb.e0_tx = 0;
#if FELUCCA_CDC
        cdc.e0_rx = 0;                                  /* else the next SETUP is taken as line coding */
#endif
#if FELUCCA_UAC
        uac.e0_rx = 0;
#endif
    }
    if (usb.e0_tx) {
        if (!(csr & 0x02u))
            e0_chunk();
        return;
    }
    if (!(csr & 0x01u)) {
#if USB_LOG
        if (!(csr & 0x14u)) {                           /* nothing pending: the status stage of the last transfer is over */
            ul.status++;
            if (ul.cur)
                UL_FLAG(UF_DONE);
            else
                UL_EV(UL_STATUS, csr, 0, 0, 0);         /* an EP0 interrupt with no transfer to put it to (after a reset) */
        }
#endif
        return;
    }
    fm1_usb_rx_sync();
#if FELUCCA_CDC
    if (cdc.e0_rx) {                                    /* SET_LINE_CODING data stage */
        uint32_t n = sie_rd(S_COUNT0);
        for (i = 0; i < 7u && i < n; i++)
            cdc.line[i] = ep0buf[i];
        cdc.e0_rx = 0;
#if USB_LOG
        ul.out_data++;
        ul_cur()->n = (uint16_t)n;
#endif
        goto ack;
    }
#endif
#if FELUCCA_UAC
    if (uac.e0_rx) {                                    /* SET_CUR sampling frequency: 3 bytes, Hz */
        uint32_t n = sie_rd(S_COUNT0);
        uac.rate_sets++;
        if (n >= 3u)
            uac_rate_set(ep0buf[0] | (uint32_t)ep0buf[1] << 8 | (uint32_t)ep0buf[2] << 16);
        uac.e0_rx = 0;
#if USB_LOG
        ul.out_data++;
        ul_cur()->n = (uint16_t)n;
#endif
        goto ack;
    }
#endif
    for (i = 0; i < 8u; i++)
        s[i] = ep0buf[i];
    usb.setups++;
#if USB_LOG
    {
        usb_ev_t *e = usb_log_add(UL_SETUP, 0);
        for (i = 0; i < 8u; i++)
            e->s[i] = s[i];
        ul.cur = ul.n;
    }
#endif
    wvalue = (uint16_t)(s[2] | s[3] << 8);
    wlength = (uint16_t)(s[6] | s[7] << 8);
    switch ((uint32_t)s[0] << 8 | s[1]) {
    case 0x0005:                                        /* SET_ADDRESS */
        usb.pend_addr = s[2] & 0x7Fu;
        usb.has_pend_addr = 1;
        goto ack;
    case 0x8006: {                                      /* GET_DESCRIPTOR */
        const uint8_t *d;
        uint16_t l;
        if (get_desc(wvalue, &d, &l)) {
            if (!wlength)
                goto ack;
            e0_send(d, l, wlength);
            return;
        }
        goto stall;
    }
    case 0x0009:                                        /* SET_CONFIGURATION: 0 or 1 only */
        if (s[2] > 1u)
            goto stall;
        usb.config = s[2];
        if (usb.config == 1u)
            ep1_config();
        else
            sie_wr(S_INTRRX1E, 0);
#if FELUCCA_UAC
        if (usb.config != 1u) {
            uac_stream(0);
#if FELUCCA_UAC_RETURN
            ur_start(0);
#endif
        }
        uac_rate_set(UAC_RATE);                         /* a new configuration starts at 44.1 */
#endif
        goto ack;
    case 0x8008:
        e0_send(&usb.config, 1, wlength);
        return;
    case 0x8000:
    case 0x8100:
    case 0x8200:
        e0_send(zero2, 2, wlength);
        return;
    case 0x010B:                                        /* SET_INTERFACE: alt 0 (alt 1 for the audio stream) */
#if FELUCCA_UAC_RETURN
        if (UAC_ON && s[4] == AUD_IF+2 && wvalue <= 1u && usb.config) {
            ur_config(); ur_start(wvalue);
            goto ack;
        }
#endif
#if FELUCCA_UAC
        if (UAC_ON && s[4] == UAC_AS_IF && wvalue <= 1u && usb.config) {
            uac_ep4_reset();
            uac_stream(wvalue);
            goto ack;
        }
#endif
        if (wvalue == 0)
            goto ack;
        goto stall;
    case 0x810A:
#if FELUCCA_UAC_RETURN
        if (UAC_ON && s[4] == AUD_IF+2) {
            static uint8_t alt;
            alt = ur_alt; e0_send(&alt, 1, wlength); return;
        }
#endif
#if FELUCCA_UAC
        if (UAC_ON && s[4] == UAC_AS_IF) {
            static uint8_t alt;
            alt = uac.alt;
            e0_send(&alt, 1, wlength);
            return;
        }
#endif
        e0_send(zero2, 1, wlength);
        return;
    case 0x0201: {                                      /* CLEAR_FEATURE(ENDPOINT_HALT): data toggle reset */
        uint32_t ep = s[4] & 0x0Fu, last = USB_CDC_ON ? 3u : 1u;
#if FELUCCA_UAC
        if (UAC_ON && wvalue == 0 && s[4] == 0x84u)
            goto ack;                                   /* isochronous: no halt, no toggle */
#endif
        if (wvalue != 0 || ep > last)
            goto stall;                                 /* not an endpoint we have */
        if (ep) {                                       /* (EP0 has no halt to clear) */
            sie_wr(S_INDEX, ep);
            if (s[4] & 0x80u)
                sie_wr(S_TXCSR1, 0x40);
            else
                sie_wr(S_RXCSR1, 0x80);
        }
        goto ack;
    }
#if FELUCCA_CDC
    case 0x2120:                                        /* SET_LINE_CODING: 7 bytes follow */
        if (!usb_cdc_on)
            goto stall;
        if (wlength) {
            UL_OUTCOME(UO_OUT);
            cdc.e0_rx = 1;
            sie_wr(S_INDEX, 0);
            sie_wr(S_CSR0, 0x40);                       /* ServicedRxPktRdy, no DataEnd yet */
            return;
        }
        goto ack;
    case 0xA121:                                        /* GET_LINE_CODING */
        if (!usb_cdc_on)
            goto stall;
        e0_send(cdc.line, 7, wlength);
        return;
    case 0x2122:                                        /* SET_CONTROL_LINE_STATE */
        if (!usb_cdc_on)
            goto stall;
        cdc.dtr = s[2] & 1u;
        goto ack;
    case 0x2123:                                        /* SEND_BREAK */
        if (!usb_cdc_on)
            goto stall;
        goto ack;
#endif
#if FELUCCA_UAC
    case 0x2201:                                        /* SET_CUR, endpoint: sampling frequency */
        if (!UAC_ON || (s[4] != 0x84u && !(FELUCCA_UAC_RETURN && s[4] == 2u)) || s[3] != 1u)
            goto stall;
        if (wlength) {
            UL_OUTCOME(UO_OUT);
            uac.e0_rx = 1;
            sie_wr(S_INDEX, 0);
            sie_wr(S_CSR0, 0x40);                       /* the 3 bytes follow */
            return;
        }
        goto ack;
    case 0xA281:                                        /* GET_CUR / MIN / MAX: the rate / the range */
    case 0xA282:
    case 0xA283: {
        static const uint8_t RATE[3] = {UAC_RATE & 0xFF, (UAC_RATE >> 8) & 0xFF, UAC_RATE >> 16};
#if FELUCCA_UAC_48K
        static const uint8_t RATE48[3] = {48000u & 0xFF, (48000u >> 8) & 0xFF, 48000u >> 16};
#endif
        if (!UAC_ON || (s[4] != 0x84u && !(FELUCCA_UAC_RETURN && s[4] == 2u)) || s[3] != 1u)
            goto stall;
#if FELUCCA_UAC_48K
        if (s[1] == 0x83u || (s[1] == 0x81u && uac.r48)) {
            e0_send(RATE48, 3, wlength);
            return;
        }
#endif
        e0_send(RATE, 3, wlength);
        return;
    }
#endif
    default:
        UL_COUNT(unknown);
        UL_OUTCOME(UO_UNKNOWN);
        goto stall;
    }
ack:
    UL_OUTCOME(UO_ACK);
    sie_wr(S_INDEX, 0);
    sie_wr(S_CSR0, 0x48);
    return;
stall:
    UL_COUNT(stalls);
    UL_OUTCOME(UO_STALL);
    sie_wr(S_INDEX, 0);
    sie_wr(S_CSR0, 0x60);
}

/* SysEx assembly: only short commands matter here */
static void sysex_byte(uint8_t b)
{
    static const uint8_t UBOOT_KEY[6] = {0xF0, 0x22, 0x24, 0x35, 0x7D, 0xF7};
    if (b >= 0xF8u)
        return;                                        /* realtime may occur anywhere in SysEx */
    if ((b & 0x80u) && b != 0xF0u && b != 0xF7u) {
        lk.sx_broken += usb.sx_on;
        usb.sx_on = 0;
#if FELUCCA_OTA
        sx_collect = 0;
#endif
        return;                                        /* another status aborts the unfinished frame */
    }
    if (b == 0xF0) {
        lk.sx_broken += usb.sx_on;
#if FELUCCA_OTA
        lk.sx_lost += sx_ready;
#endif
        usb.sx_on = 1;
        usb.sx_len = 0;
#if FELUCCA_OTA
        sx_collect = !sx_ready;
        sx_pos = 0;
#endif
    }
    if (!usb.sx_on) {
        lk.sx_orphan++;
        return;
    }
#if FELUCCA_OTA
    if (sx_collect && b != 0xF0 && b != 0xF7) {
        if (sx_pos < sizeof sx_frame) {
            sx_frame[sx_pos++] = b;
        } else {
            sx_collect = 0;                             /* too long: not ours */
            lk.sx_lost++;
        }
    }
#endif
    if (usb.sx_len < sizeof usb.sysex)
        usb.sysex[usb.sx_len++] = b;
    if (b == 0xF7) {
        uint32_t i, ok = usb.sx_len == 6u;
        for (i = 0; ok && i < 6u; i++)
            ok = usb.sysex[i] == UBOOT_KEY[i];
        if (ok)
            usb.uboot_req = 1;
#if FELUCCA_OTA
        else if (usb.sx_len == 6u && usb.sysex[1] == 0x22 && usb.sysex[2] == 0x24 && usb.sysex[3] == 0x35 &&
                 usb.sysex[4] == 0x7F)
            usb.ota_req = 1;
        else if (sx_collect && sx_pos) {
            sx_frame_len = sx_pos;
            RING_PUBLISH();
            sx_ready = 1;                               /* main loop: ota_take() / ed_service() */
            lk.sx_frames++;
        }
        sx_collect = 0;
#endif
        usb.sx_on = 0;
    }
}

static void midi_in_event(uint32_t pkt)                 /* one USB-MIDI event packet */
{
    uint32_t cin = pkt & 15u, st = (pkt >> 8) & 0xFFu;
    lk.rx_events++;
    if (cin >= 4u && cin <= 7u) {
        uint32_t k, nb = cin == 4u || cin == 7u ? 3u : cin == 6u ? 2u : 1u;
        for (k = 0; k < nb; k++)
            sysex_byte((uint8_t)(pkt >> (8u * (k + 1u))));
        return;
    }
    if (cin == 0xFu && (st < 0x80u || st == 0xF0u || st == 0xF7u)) {
        sysex_byte((uint8_t)st);                       /* a single byte (CIN F, USB-MIDI 1.0 sec. 4): macOS sends a SysEx
                                                        * of more than 750 bytes after F0 in pieces of 750 (125 UMPs), the
                                                        * byte or two a piece leaves over its 3-byte events so; dropped, the
                                                        * frame came up short (any over 652 bytes decoded refused) */
        return;
    }
    if (st >= 0x80u && st < 0xF8u) {
        usb.sx_on = 0;                                 /* channel/system common also ends SysEx */
#if FELUCCA_OTA
        sx_collect = 0;
#endif
    }
    if (cin == 0xFu && (st == 0xF8u || st == 0xFAu || st == 0xFBu || st == 0xFCu)) {
        midi_enqueue(0xFu | st << 8, 1u);
        return;
    }
    if (cin == 3u && st == 0xF2u && !(pkt & 0x80800000u)) {   /* Song Position (clock_in.h: 0 then Continue plays from the top) */
        midi_enqueue(3u | (pkt & 0xFFFFFF00u), 1u);
        return;
    }
    if (cin >= 8u && cin <= 0xEu && (st >> 4) == cin && !((pkt >> 16) & 0x80u) &&
        ((cin == 0xCu || cin == 0xDu) || !(pkt & 0x80000000u))) {
        midi_enqueue(pkt, 1u);
    }
}

/* one EP1 OUT packet (<= 16 events) into the MIDI ring, or 0: fewer than 16 + 8 slots free, so the packet
 * stays (the host is NAKed) and is retried next poll; a burst never overflows the ring (that panics), and
 * 8 slots stay for TRS MIDI, which shares the ring and cannot wait (31250 baud: about 3 messages a half).
 * The update loader never drains the ring (it wants SysEx only): no back-pressure there. */
#define EP1_ROOM (16u + 8u)
static int ep1_take(const uint8_t *b, uint32_t n)
{
    uint32_t i;
#ifndef FELUCCA_LOADER
    if (MQ - (mi_w - mi_r) < EP1_ROOM)
        return 0;
#endif
    for (i = usb.rx_offset; i + 3u < n; i += 4u) {
#if FELUCCA_OTA
        if (sx_ready)
            return 0;                                   /* main loop owns the frame; this packet's remainder stays */
#endif
        midi_in_event((uint32_t)b[i] | (uint32_t)b[i + 1] << 8 | (uint32_t)b[i + 2] << 16 | (uint32_t)b[i + 3] << 24);
        usb.rx_offset = (uint8_t)(i + 4u);
    }
    usb.rx_offset = 0;
    return 1;
}

static void ep1_rx(void)                                /* leaves the packet (NAK) while the ring is too full */
{
    uint32_t csr, n;
    sie_wr(S_INDEX, 1);
    csr = sie_rd(S_RXCSR1) | (sie_rd(S_RXCSR2) << 8);
    if (!(csr & 1u)) {
        usb.rx_pend = 0;
        return;
    }
    n = sie_rd(S_RXCOUNT1) | (sie_rd(S_RXCOUNT2) << 8);
    if (n > 64u)
        n = 64u;
    fm1_usb_rx_sync();
    if (!ep1_take(ep1rx, n))
        return;                                         /* rx_pend stays: retried next poll */
    usb.rx_pend = 0;
    usb.rx_pkts++;
    csr = (csr & ~0x164u) | 0x10u;
    sie_wr(S_RXCSR1, csr & 0xFFu);
    sie_wr(S_RXCSR2, csr >> 8);
}

#if FELUCCA_OTA
/* ---- SysEx frames for the main loop (ota.c / editor.c hooks; felucca.c and the
 * update loader supply ota_now_ms / ota_idle) ---- */
static uint32_t ota_now_ms(void);
static void ota_idle(void);

/* room in the SysEx ring for `need` packets, waited for as the main loop allows: at most SX_WAIT_MS once, then not at
 * all until the host takes a packet (sx_deaf, #375). -1 = none within the rules; nothing was queued */
static int sx_room(uint32_t need, uint32_t t0)
{
    while (SXQ - (so_w - so_r) < need) {
        if (sx_deaf && sx_deaf == so_r + 1u)                /* still nothing taken since the stall: give up at once */
            return -1;
        sx_deaf = 0;
        if (!*(volatile uint8_t *)&usb.config || usb.suspended || ota_now_ms() - t0 > SX_WAIT_MS) {
            if (usb.config && !usb.suspended)
                sx_deaf = so_r + 1u;
            return -1;
        }
        ota_idle();
    }
    return 0;
}

static void sx_push(uint32_t pkt)
{
    sx_out_q[so_w % SXQ] = pkt;
    RING_PUBLISH();
    so_w++;
}

/* F0..F7 -> USB-MIDI SysEx packets. Refused at once with no host: not configured, or suspended (unplugged after it was
 * configured, or the host asleep: usb.config stays set then, and waiting for room would cost 200 ms per message).
 * #378: a message that fits the ring (at most SXQ packets: every editor message but TRACK_NOW with many notes and the
 * update protocol's long replies) is queued whole or not at all, so a refused send leaves no half message behind. A
 * longer one streams; if it is refused half-way, the F7 it owes goes out ahead of the next send (sx_cut) */
static int ota_wire_send(const uint8_t *p, uint32_t n)
{
    uint32_t i = 0, t0 = ota_now_ms(), npk = (n + 2u) / 3u;
    if (!*(volatile uint8_t *)&usb.config || usb.suspended) {
        lk.tx_nohost++;
        return -1;
    }
    sx_busy = 1;
    if (sx_cut) {
        if (sx_room(1u, t0)) {
            sx_busy = 0;
            lk.tx_noroom++;
            return -1;
        }
        sx_push(0x05u | 0xF7u << 8);                        /* CIN 5: a SysEx ending in one byte */
        sx_cut = 0;
    }
    if (sx_room(npk <= SXQ ? npk : 1u, t0)) {
        sx_busy = 0;
        lk.tx_noroom++;
        return -1;
    }
    while (i < n) {
        uint32_t k = n - i >= 3u ? 3u : n - i, pkt;
        uint32_t cin = k == 3u && i + 3u < n ? 4u : k == 3u ? 7u : 4u + k;   /* 4 continues; 5/6/7 end */
        pkt = cin | (uint32_t)p[i] << 8 | (k > 1u ? (uint32_t)p[i + 1] << 16 : 0u) |
              (k > 2u ? (uint32_t)p[i + 2] << 24 : 0u);
        if (npk > SXQ && sx_room(1u, t0)) {                 /* (a message that fits had its room checked whole) */
            sx_cut = i > 0u;                                /* packets of it went out: they end with the next send's F7 */
            sx_busy = 0;
            lk.tx_noroom++;
            return -1;
        }
        sx_push(pkt);
        i += k;
    }
    sx_busy = 0;
    lk.tx_msgs++;
    return 0;
}
static int ota_frame_get(const uint8_t **p, uint32_t *n)
{
    if (!sx_ready)
        return 0;
    RING_PUBLISH();                                     /* read the frame only after the flag */
    *p = sx_frame;
    *n = sx_frame_len;
    return 1;
}
static void ota_frame_done(void)
{
    RING_PUBLISH();                                     /* done with the frame before the ISR may refill it */
    sx_ready = 0;
}
#endif

static void ep1_tx(void)
{
    uint32_t csr, n = 0;
#if FELUCCA_OTA
    if (mo_w == mo_r && so_w == so_r)
        return;
#else
    if (mo_w == mo_r)
        return;
#endif
    sie_wr(S_INDEX, 1);
    csr = sie_rd(S_TXCSR1);
    if (csr & 0x01u)
        return;                                         /* previous packet still pending */
    if (csr & 0x80u)
        sie_wr(S_TXCSR1, csr & ~0x80u);
#if FELUCCA_OTA
    while (so_r != so_w && n < 64u) {                   /* SysEx first, never split by notes */
        uint32_t pkt = sx_out_q[so_r % SXQ];
        ep1tx[n] = (uint8_t)pkt;
        ep1tx[n + 1] = (uint8_t)(pkt >> 8);
        ep1tx[n + 2] = (uint8_t)(pkt >> 16);
        ep1tx[n + 3] = (uint8_t)(pkt >> 24);
        n += 4u;
        so_r++;
    }
    while (!sx_busy && so_r == so_w && mo_r != mo_w && n < 64u) {
#else
    while (mo_r != mo_w && n < 64u) {
#endif
        uint32_t pkt;
        RING_PUBLISH();                                 /* the audio ISR (producer) can preempt us: */
        pkt = midi_out_q[mo_r % MQ];                    /* slot read strictly between the index checks */
        ep1tx[n] = (uint8_t)pkt;
        ep1tx[n + 1] = (uint8_t)(pkt >> 8);
        ep1tx[n + 2] = (uint8_t)(pkt >> 16);
        ep1tx[n + 3] = (uint8_t)(pkt >> 24);
        n += 4u;
        RING_PUBLISH();
        mo_r++;
    }
    if (!n)
        return;
    fm1_usb_ep_send(1, ep1tx, n);
    sie_wr(S_TXCSR1, sie_rd(S_TXCSR1) | 0x01u);
    usb.tx_pkts++;
}

#if FELUCCA_CDC
static void ep3_rx(void)                                /* leaves the packet (NAK) while the ring is full */
{
    uint32_t csr, n, i;
    sie_wr(S_INDEX, 3);
    csr = sie_rd(S_RXCSR1) | (sie_rd(S_RXCSR2) << 8);
    if (!(csr & 1u)) {
        cdc.rx_pend = 0;
        return;
    }
    n = sie_rd(S_RXCOUNT1) | (sie_rd(S_RXCOUNT2) << 8);
    if (n > 64u)
        n = 64u;
    if (CI_N - (ci_w - ci_r) < n)
        return;                                         /* rx_pend stays: retried next poll */
    cdc.rx_pend = 0;
    fm1_usb_rx_sync();
    for (i = 0; i < n; i++)
        cdc_in[(ci_w + i) % CI_N] = ep3rx[i];
    RING_PUBLISH();
    ci_w += n;
    cdc.rx_pkts++;
    csr = (csr & ~0x164u) | 0x10u;
    sie_wr(S_RXCSR1, csr & 0xFFu);
    sie_wr(S_RXCSR2, csr >> 8);
}

static void ep3_tx(void)                                /* <= 63 bytes per packet: never needs a ZLP */
{
    uint32_t csr, n = 0;
    if (co_w == co_r)
        return;
    sie_wr(S_INDEX, 3);
    csr = sie_rd(S_TXCSR1);
    if (csr & 0x01u)
        return;
    if (csr & 0x80u)
        sie_wr(S_TXCSR1, csr & ~0x80u);
    while (co_r != co_w && n < 63u)
        ep3tx[n++] = cdc_out[co_r++ % CO_N];
    fm1_usb_ep_send(3, ep3tx, n);
    sie_wr(S_TXCSR1, sie_rd(S_TXCSR1) | 0x01u);
    cdc.tx_pkts++;
}
#endif

#if FELUCCA_UAC
/* ---- the audio input: audio.c produces (render start, then each block), TIMER5 consumes ---- */
static __attribute__((noinline)) void uac_render_start(void)   /* audio ISR, before a half buffer renders */
{
    uint32_t fill;
    uac.feed = uac.alt && usb.config && uac.flowing;
    if (!uac.feed) {
        uac.go = 0;                                     /* not read (yet / any more): prime when it is */
        return;
    }
    if (!uac.go || uac.ring48 != uac.r48) {             /* (re)start: silence ahead, then this render */
        uint32_t r = ua_r, i, prime = UA_PRIME;
        uac.go = 0;
#if FELUCCA_UAC_48K
        uac.ring48 = uac.r48;
        if (uac.ring48) {                               /* the resampler starts from silence */
            prime = UA_PRIME48;
            for (i = 0; i < 2u * RS_H; i++)
                rs.l[i] = rs.r[i] = 0;
            rs.w = rs.ph = 0;
        }
#endif
        for (i = 0; i < prime; i++)
            ua_ring[(r + i) & (UA_N - 1u)] = 0;
        RING_PUBLISH();
        ua_w = r + prime;
        uac.fill_min = prime;
        RING_PUBLISH();
        uac.go = 1;
        return;
    }
    fill = ua_w - ua_r;
    uac.fill_min = fill;
    if (fill < uac.fill_lo)
        uac.fill_lo = fill;
    if (fill > uac.fill_hi)
        uac.fill_hi = fill;
}

static inline int32_t uac_s16(int32_t v)
{
    return v > 32767 ? 32767 : v < -32768 ? -32768 : v;
}

#if FELUCCA_UAC_48K
/* 44.1 -> 48 kHz (x 160 / 147), one block: each input frame enters the history, then the 1 or 2 output
 * frames whose newest input it is: phase ph, the window of UAC_FIR_N frames ending at it, the taps of
 * phase ph (or of 159 - ph backwards: the prototype is symmetric), Q30 into 64-bit sums. */
static __attribute__((noinline)) void uac_tap48(const int32_t *out, uint32_t n)
{
    uint32_t w = ua_w, i, j, k = 0, h = rs.w, ph = rs.ph;
    if (UA_N - (w - ua_r) < n + n / 8u + 2u) {         /* nobody reads: drop the block (<= n * 160 / 147 + 1) */
        uac.overruns++;
        return;
    }
    for (i = 0; i < n; i++) {
        uint32_t s = h & (RS_H - 1u);
        int16_t l = (int16_t)uac_s16(out[2u * i] >> UAC_IN_SHIFT), r = (int16_t)uac_s16(out[2u * i + 1u] >> UAC_IN_SHIFT);
        rs.l[s] = rs.l[s + RS_H] = l;
        rs.r[s] = rs.r[s + RS_H] = r;
        h++;
        s = (h - UAC_FIR_N) & (RS_H - 1u);              /* the window: oldest .. this frame */
        do {
            const int16_t *x = &rs.l[s];                /* R: x[2 * RS_H] */
            int64_t al = 0, ar = 0;
            int32_t yl, yr;
            if (ph < UAC_FIR_L / 2u) {
                const int32_t *c = UAC_FIR[ph];
                for (j = UAC_FIR_N; j; j--, x++) {
                    int32_t t = *c++;
                    al += (int64_t)t * x[0];
                    ar += (int64_t)t * x[2u * RS_H];
                }
            } else {
                const int32_t *c = &UAC_FIR[UAC_FIR_L - 1u - ph][UAC_FIR_N - 1u];
                for (j = UAC_FIR_N; j; j--, x++) {
                    int32_t t = *c--;
                    al += (int64_t)t * x[0];
                    ar += (int64_t)t * x[2u * RS_H];
                }
            }
            yl = uac_s16((int32_t)((al + (1 << (UAC_FIR_Q - 1))) >> UAC_FIR_Q));
            yr = uac_s16((int32_t)((ar + (1 << (UAC_FIR_Q - 1))) >> UAC_FIR_Q));
#if FELUCCA_UAC_TONE
            {   /* bench: the triangles at 48 kHz (not resampled), one per output frame */
                uint32_t t = rs.tone, q = t < 50u ? t : 100u - t, q2 = t < 50u ? 50u - t : t - 50u;
                rs.tone = t == 99u ? 0u : t + 1u;
                yl = (int32_t)q * 1000 - 25000;
                yr = (int32_t)q2 * 1000 - 25000;
            }
#endif
            ua_ring[(w + k++) & (UA_N - 1u)] = (uint32_t)(uint16_t)yl | (uint32_t)(uint16_t)yr << 16;
            ph += UAC_FIR_M;
        } while (ph < UAC_FIR_L);
        ph -= UAC_FIR_L;
    }
    rs.w = h;
    rs.ph = ph;
    RING_PUBLISH();
    ua_w = w + k;
}
#endif

static __attribute__((noinline)) void uac_tap(const int32_t *out, uint32_t n)   /* audio ISR: one block (L R interleaved) */
{
    uint32_t w = ua_w, i;
    if (!uac.feed)
        return;
#if FELUCCA_UAC_48K
    if (uac.ring48) {
        uac_tap48(out, n);
        return;
    }
#endif
    if (UA_N - (w - ua_r) < n) {                        /* nobody reads: drop the block */
        uac.overruns++;
        return;
    }
#if FELUCCA_UAC_TONE
    {   /* bench: triangles of period 100 frames instead of the music (L, R in antiphase): every
         * recorded frame must follow the one before, so a lost or repeated frame shows exactly */
        static uint32_t ph;
        for (i = 0; i < n; i++, ph = ph == 99u ? 0u : ph + 1u) {
            uint32_t q = ph < 50u ? ph : 100u - ph, q2 = ph < 50u ? 50u - ph : ph - 50u;
            ua_ring[(w + i) & (UA_N - 1u)] = (uint32_t)(uint16_t)(int16_t)((int32_t)q * 1000 - 25000) |
                                             (uint32_t)(uint16_t)(int16_t)((int32_t)q2 * 1000 - 25000) << 16;
        }
        (void)out;
    }
#else
    for (i = 0; i < n; i++)
        ua_ring[(w + i) & (UA_N - 1u)] = (uint32_t)(uint16_t)uac_s16(out[2u * i] >> UAC_IN_SHIFT) |
                                         (uint32_t)(uint16_t)uac_s16(out[2u * i + 1u] >> UAC_IN_SHIFT) << 16;
#endif
    RING_PUBLISH();
    ua_w = w + n;
}

/* the next packet into d: 44 / 45 frames (+-1 to hold the ring's fill), from the ring or, until it is
 * primed, silence. An empty ring repeats the last frame. Returns the frame count. */
static uint32_t uac_packet(uint32_t *d)
{
    uint32_t n = 44u, r, fill, k, i, lo = UA_LO, hi = UA_HI;
#if FELUCCA_UAC_48K
    if (uac.r48) {                                      /* 48 frames a ms, no pattern */
        n = 48u;
        lo = UA_LO48;
        hi = UA_HI48;
    } else
#endif
    {
        uac.acc += UAC_RATE % 1000u;
        if (uac.acc >= 1000u) {
            uac.acc -= 1000u;
            n++;
        }
    }
    if (!uac.go || uac.ring48 != uac.r48) {             /* not primed (at this rate) yet */
        for (i = 0; i < n; i++)
            d[i] = 0;
        return n;
    }
    if (uac.fill_min > hi) {
        n++;
        uac.adj_up++;
    } else if (uac.fill_min < lo) {
        n--;
        uac.adj_down++;
    }
    r = ua_r;
    fill = ua_w - r;
    RING_PUBLISH();                                     /* the slots after the index */
    k = fill < n ? fill : n;
    for (i = 0; i < k; i++)
        d[i] = ua_ring[(r + i) & (UA_N - 1u)];
    if (k < n) {
        uint32_t last = k ? d[k - 1u] : uac.last;
        uac.underruns++;
        for (; i < n; i++)
            d[i] = last;
    }
    uac.last = d[n - 1u];
    RING_PUBLISH();
    ua_r = r + k;
    uac.pkts++;
    uac.frames += n;
    return n;
}

/* TIMER5, 2 kHz, also nested in the render: the host takes one packet per 1 ms frame; queue the
 * next one as soon as the last has gone (TxPktRdy clear). Not paced on SOF-pending (see usb_poll).
 * The ring is fed only while the host reads: it often selects alt 1 long before its first IN token,
 * and a recorder may stop reading without going back to alt 0 (a packet waiting > 20 ms). */
static void uac_service(void)
{
    uint32_t csr, n;
    if (!usb.up || !usb.config || !uac.alt)
        return;
    sie_wr(S_INDEX, 4);
    csr = sie_rd(S_TXCSR1);
    if (csr & 0x01u) {                                  /* still queued */
        if (uac.wait < 255u && ++uac.wait == 40u && uac.flowing) {
            uac.flowing = 0;
            uac.stalls++;
        }
        return;
    }
    if (uac.queued) {
        if (csr & 0x04u)
            uac.missed++;                               /* UnderRun: an IN token found nothing queued */
        uac.flowing = 1;
    }
    uac.queued = 1;
    uac.wait = 0;
    n = uac_packet(ep4tx);
    fm1_usb_ep4_send(ep4tx, n * 4u);
    sie_wr(S_TXCSR1, 0x01);                             /* TxPktRdy (and UnderRun cleared) */
}
#endif

#ifndef M1_EMU_MIDI
#define M1_EMU_MIDI 0
#endif
#if M1_EMU_MIDI && !defined(FELUCCA_LOADER)
/* The emulator's MIDI bridge (#290; a build with M1_EMU_MIDI=1, never installed): fm1-emu has no USB controller, so the
 * USB-MIDI event packets go through this mailbox in RAM instead of EP1. m1emu finds it by its two magic words, writes
 * packets from the host into in[] (then in_w), reads out[] (then advances out_r). Both indices count up; slots are
 * index % EMB_N. Everything else (the rings, SysEx, the OTA frames, the editor link) is the normal path. */
#define EMB_N 256u
static struct {
    uint32_t magic0, magic1;
    volatile uint32_t in_w, in_r, out_w, out_r;
    uint32_t in[EMB_N], out[EMB_N];
} m1_emu_mb __attribute__((used)) = {0x4D31454Du, 0x4D494449u, 0, 0, 0, 0, {0}, {0}};   /* "M1EM" "MIDI" */

static void emu_mb_put(uint32_t pkt)
{
    m1_emu_mb.out[m1_emu_mb.out_w % EMB_N] = pkt;
    RING_PUBLISH();
    m1_emu_mb.out_w++;
}

static void emu_midi_poll(void)
{
    usb.config = 1;                                     /* a host is there for as long as the emulator runs */
    usb.suspended = 0;
    while (m1_emu_mb.in_r != m1_emu_mb.in_w && MQ - (mi_w - mi_r) >= 8u) {   /* 8 slots stay for TRS MIDI (ep1_take) */
#if FELUCCA_OTA
        if (sx_ready)
            break;
#endif
        RING_PUBLISH();
        midi_in_event(m1_emu_mb.in[m1_emu_mb.in_r % EMB_N]);
        RING_PUBLISH();
        m1_emu_mb.in_r++;
    }
#if FELUCCA_OTA
    while (so_r != so_w && m1_emu_mb.out_w - m1_emu_mb.out_r < EMB_N) {   /* SysEx first, never split by notes */
        RING_PUBLISH();
        emu_mb_put(sx_out_q[so_r % SXQ]);
        so_r++;
    }
    while (!sx_busy && so_r == so_w && mo_r != mo_w && m1_emu_mb.out_w - m1_emu_mb.out_r < EMB_N) {
#else
    while (mo_r != mo_w && m1_emu_mb.out_w - m1_emu_mb.out_r < EMB_N) {
#endif
        RING_PUBLISH();
        emu_mb_put(midi_out_q[mo_r % MQ]);
        RING_PUBLISH();
        mo_r++;
    }
}
#endif

#if M1_EMU_MIDI && !defined(FELUCCA_LOADER)
static void usb_poll(void)                              /* TIMER5 ISR, 2 kHz: the mailbox instead of the SIE */
{
    (void)ep0_service;                                  /* the SIE path stays compiled, unused here */
    (void)ep1_rx;
    (void)ep1_tx;
#if FELUCCA_UAC
    (void)uac_service;
#endif
    emu_midi_poll();
}
#else
#ifdef FELUCCA_LOADER
#define usb_poll_sie usb_poll
#endif
static void usb_poll_sie(void)                          /* TIMER5 ISR, 2 kHz (the app's through usb_poll below) */
{
    uint32_t iu, it, ir;
    if (!usb.up)
        return;
    if (fm1_usb_sof_take()) {                           /* SOF pending: NOT a reliable "host is there" */
                                                        /* (it keeps firing with the cable out) */
        usb.sof_seen++;
        usb.no_sof = 0;
    } else if (++usb.no_sof > usb.max_gap) {
        usb.max_gap = usb.no_sof;
    }
    if (usb.config) {                                   /* the frame number only advances with a real host */
        static uint32_t tick;
        if (++tick >= 20u) {                            /* every 20 polls = 10 ms */
            uint16_t f;
            tick = 0;
            f = (uint16_t)(sie_rd(S_FRAME1) | (sie_rd(S_FRAME2) & 7u) << 8);
            if (f != usb.frame) {
#if USB_LOG
                if (usb.suspended)
                    UL_EV(UL_FRAME_RUN, 0, f, f >> 8, 0);
#endif
                usb.frame = f;
                usb.frame_same = 0;
                usb.suspended = 0;
            } else if (++usb.frame_same >= 10u && !usb.suspended) {   /* 100 ms frozen: unplugged / host asleep */
                usb.suspended = 1;
                usb.frame_stalls++;
                UL_EV(UL_FROZEN, 0, f, f >> 8, 0);
            }
        }
    }
    iu = sie_rd(S_INTRUSB);
#ifdef FELUCCA_LOADER
    it = sie_rd(S_INTRTX1) | sie_rd(S_INTRTX2) << 8;    /* the update loader reads both */
    ir = sie_rd(S_INTRRX1) | sie_rd(S_INTRRX2) << 8;
#else
    it = sie_rd(S_INTRTX1);                             /* EP0..7 only: skipping INTR*2 saves */
    ir = sie_rd(S_INTRRX1);                             /* 2 SIE round trips per poll */
#endif
    if (iu & 0x01u) {                                   /* suspend: the bus went idle */
        UL_EV(UL_SUSPEND, usb.config, 0, 0, 0);
        usb.suspends++;
        usb.suspended = 1;
    }
    if (iu & 0x02u) {                                   /* resume */
        UL_EV(UL_RESUME, usb.config, 0, 0, 0);
        usb.suspended = 0;
    }
    if (iu & 0x04u) {                                   /* bus reset */
#if USB_LOG
        UL_EV(UL_RESET, 0, sie_rd(S_POWER), usb.config, ul.addr);   /* POWER, the configuration and address it ends */
        ul.addr = 0;
        ul.cur = 0;
#endif
#if FELUCCA_DEVICE_IDENTITY
        di_usb_snapshot();
#endif
        usb.resets++;
        sie_wr(S_FADDR, 0);
        usb.config = 0;
        usb.suspended = 0;
        mo_r = mo_w;                                    /* nothing stale for the next host */
        usb.sx_on = 0;
#if FELUCCA_OTA
        so_r = so_w;
        sx_collect = 0;
#endif
        usb.e0_tx = 0;
        usb.has_pend_addr = 0;
        usb.rx_pend = 0;
        usb.rx_offset = 0;
#if FELUCCA_CDC
        cdc.dtr = 0;
        cdc.e0_rx = 0;
        cdc.rx_pend = 0;
#endif
#if FELUCCA_UAC
        uac.e0_rx = 0;
        uac_stream(0);
#if FELUCCA_UAC_RETURN
    ur_start(0);
#endif
        uac_rate_set(UAC_RATE);
#endif
        fm1_usb_ep0_buf(ep0buf);
        sie_wr(S_INTRUSBE, 0x07);
        sie_wr(S_INTRTX1E, 0x01);
        sie_wr(S_INTRRX1E, 0);
    }
    if (it & 0x01u)
        ep0_service();
    if (ir & 0x02u)
        usb.rx_pend = 1;
    if (usb.rx_pend)                                    /* not every poll: 3 SIE round trips each */
        ep1_rx();
    if (usb.config)
        ep1_tx();
#if FELUCCA_CDC
    if (usb.config && usb_cdc_on) {
        if (ir & 0x08u)
            cdc.rx_pend = 1;
        if (cdc.rx_pend)                                /* not every poll: 3 SIE round trips each */
            ep3_rx();
        if (cdc.dtr)
            ep3_tx();
    }
#endif
#if FELUCCA_UAC
    uac_service();
#if FELUCCA_UAC_RETURN
    ur_service();
#endif
#endif
}
#ifndef FELUCCA_LOADER
static void usb_poll(void)                              /* TIMER5 ISR, 2 kHz: at most one SIE timeout a poll (#1339, above) */
{
    sie_in_poll = 1;
    sie_stuck = 0;
    usb_poll_sie();
    sie_in_poll = 0;
    if (!sie_stuck)
        sie_stuck_polls = 0;
    else if (++sie_stuck_polls >= SIE_STUCK_POLLS) {
        sie_stuck_polls = 0;
        sie_dead(0xFFu);                                /* (usb_retry starts it again once a second) */
    }
    sie_stuck = 0;
}
#endif

#endif

static inline __attribute__((always_inline)) void usb_attach_start(void)   /* usb_start after the reset's wait (inline: the
                                                                            * update loader's usb_start stays as built) */
{
    fm1_usb_attach(ep0buf);
    sie_wr(S_POWER, USB_POWER_ON);                      /* full speed only unless FELUCCA_USB_HS */
    sie_wr(S_INTRUSBE, 0x07);                           /* suspend, resume, reset (polled) */
    sie_wr(S_INTRTX1E, 0x01);
    sie_wr(S_INTRTX2E, 0);
    sie_wr(S_INTRRX1E, 0);
    sie_wr(S_INTRRX2E, 0);
    fm1_usb_ep_enable(0x1Fu);
    UL_EV(UL_START, usb.timeouts < 3u, usb.timeouts, 0, 0);   /* (before usb.up: usb_poll is idle while it logs) */
    usb.up = usb.timeouts < 3u;                         /* a dead SIE leaves USB off */
}

#define USB_RESET_MS 25u
static void usb_start(void)                             /* boot (the app's retries: usb_retry, in two steps) */
{
    usb.timeouts = 0;
    fm1_usb_reset();                                    /* reset whatever the ROM left */
    fm1_delay_ms(USB_RESET_MS);
    usb_attach_start();
}

/* Powered on without a cable, the SIE does not answer and usb_start leaves
 * USB off: retry once a second from the main loop so a cable plugged in
 * later still enumerates. The app does it in two calls, the reset and, USB_RESET_MS later, the attach: the main loop
 * never waits the reset out (it did 25 ms every second, the cable out or on battery from power-on: the panel, MIDI
 * in, the screen stood still meanwhile; #1339) */
static void usb_retry(uint32_t now_ms)
{
    static uint32_t t;
#ifndef FELUCCA_LOADER
    static uint8_t resetting;
    if (resetting && !usb.up && !usb.detached) {
        if (now_ms - t >= USB_RESET_MS) {
            resetting = 0;
            usb_attach_start();
        }
        return;
    }
    resetting = 0;
#endif
    if (usb.up || usb.detached || now_ms - t < 1000u)
        return;
    t = now_ms;
    usb.retries++;
#ifndef FELUCCA_LOADER
    usb.timeouts = 0;
    fm1_usb_reset();
    resetting = 1;
#else
    usb_start();
#endif
}

static void usb_detach(void)
{
    usb.detached = 1;
    usb.up = 0;
    UL_EV(UL_DETACH, 0, 0, 0, 0);
    fm1_usb_off();
}

#if FELUCCA_CDC
/* Present the device with or without the serial console (main loop; at boot before usb_start, or later
 * from a setting). A change while attached drops off the bus; usb_retry attaches again within a second
 * with the other descriptors, and the host enumerates the device afresh. */
static __attribute__((unused)) void usb_cdc_switch(uint32_t on)
{
    on = on != 0;
    if (on == usb_cdc_on)
        return;
    if (usb.up) {
        usb.up = 0;                                     /* usb_poll (TIMER5) stops before the SIE goes */
        RING_PUBLISH();
        fm1_usb_off();
    }
    usb.config = 0;
    cdc.dtr = 0;                                        /* the console stops writing */
    cdc.rx_pend = 0;
    usb_cdc_on = (uint8_t)on;
    UL_EV(UL_SWITCH, on, 1, 0, 0);                      /* (usb.up is 0: usb_poll is idle) */
}
#endif

#if FELUCCA_UAC
/* Present the device with or without the audio function (main loop; before usb_start, or later: update mode). A change
 * while attached drops off the bus as usb_cdc_switch does; usb_retry attaches again within a second with the other
 * descriptors, and the host enumerates the device afresh. */
static void usb_uac_switch(uint32_t on)
{
    on = on != 0;
    if (on == usb_uac_on)
        return;
    if (usb.up) {
        usb.up = 0;                                     /* usb_poll (TIMER5) stops before the SIE goes */
        RING_PUBLISH();
        fm1_usb_off();
    }
    usb.config = 0;
    uac_stream(0);
#if FELUCCA_UAC_RETURN
    ur_start(0);
#endif
    usb_uac_on = (uint8_t)on;
    UL_EV(UL_SWITCH, on, 0, 0, 0);                      /* (usb.up is 0: usb_poll is idle) */
}
#endif
