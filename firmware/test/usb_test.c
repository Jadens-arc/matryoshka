/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 morgulbrut */
/* Host test of usb.c's USB audio (FELUCCA_UAC) with a stand-in for the SIE (hal/fm1_usb.h):
 *   - the configuration descriptors, walked: every bLength, wTotalLength, the interface numbering and alt settings,
 *     endpoint counts, IADs, the audio control / MIDI streaming headers' lengths and collections, the 44.1-only format;
 *   - EP0 requests with the audio function presented and without it (update mode: SET_INTERFACE / SET_CUR / GET_CUR on
 *     the audio interface stall, as on a MIDI-only device);
 *   - the ring and packet logic over 60 s of drift both ways: renders of 128 frames at the I2S rate (44118 Hz and
 *     others), each tapped up to 2.6 ms after it started, one packet per 1 ms USB frame at 44100: every frame arrives
 *     exactly once, in order, no underrun / overrun, the fill stays in its band;
 *   - SysEx in on EP1 while the MIDI ring is full of TRS clock (#177): refused (NAK) while the ring holds back, taken
 *     once midi_in_quiet (an update session, update mode) drops MIDI in;
 *   - SysEx out to a host that stops reading (#375): ota_wire_send waits at most 50 ms once, then gives up at once until
 *     the host takes a packet; a host that reads never loses a message;
 *   - a refused send leaves no half message (#378): a message that fits the ring goes whole or not at all, a longer one
 *     that is cut off gets its F7 ahead of the next send.
 *   usb_test            (all of the above; built by tools/usb_test.sh in several configurations)
 *   usb_test dump       (the MIDI-only device + configuration descriptors as hex: the script compares them with a
 *                        FELUCCA_UAC=0 build's, which must be the same bytes) */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* ---- the SIE stand-in (fm1_usb.h's functions) ---- */
#define FM1_USB_HAL_MOCK 1
static uint32_t sie_index, sie_rd_reg, sie_rd_val;
static uint32_t csr0_in;                 /* what a read of CSR0 (index 0) returns */
static uint32_t count0_in;               /* COUNT0 */
static uint32_t rxcsr2, rxcount2, feedback_sent;
static uint32_t sim_ep4_tokens;         /* emulate host IN tokens in the flash-yield deadline test */
static uint32_t txcsr1_ep4;              /* TXCSR1 of EP4: bit 0 = a packet is still queued */
static uint32_t rxcsr1_ep1, rxcount_ep1; /* EP1 OUT: bit 0 = a packet waits (RxPktRdy), its length */
static int csr0_last = -1;               /* the last value written to CSR0 */
static uint32_t intrusb_in, intrtx1_in;  /* INTRUSB (bus events) and INTRTX1 (bit 0: EP0) for usb_poll */
static uint32_t faddr_last;              /* the last value written to FADDR */
static int power_last = -1;              /* the last value written to POWER */
static uint8_t ep0_sent[512];
static uint32_t ep0_sent_n;
static uint32_t ep4_sent[64];
static uint32_t ep4_sent_n;              /* bytes */
static uint32_t sim_regs(uint32_t r)
{
    if (r == 6u) {                       /* (read clears) */
        uint32_t v = intrusb_in;
        intrusb_in = 0;
        return v;
    }
    if (r == 2u) {
        uint32_t v = intrtx1_in;
        intrtx1_in = 0;
        return v;
    }
    if (r == 17u && sie_index == 0u)
        return csr0_in;
    if (r == 22u && sie_index == 0u)
        return count0_in;
    if (r == 20u && sie_index == 2u) return rxcsr2;
    if (r == 22u && sie_index == 2u) return rxcount2;
    if (r == 17u && sie_index == 4u)
        return txcsr1_ep4;
    if (r == 20u && sie_index == 1u)
        return rxcsr1_ep1;
    if (r == 22u && sie_index == 1u)
        return rxcount_ep1;
    return 0;
}
static void fm1_usb_reset(void) {}
static void fm1_usb_attach(void *p) { (void)p; }
static void fm1_usb_off(void) {}
static uint32_t fm1_usb_sie_on(void) { return 1; }
/* #1339: the SIE registers that stop answering (bit r), as with the cable out; sie_spins: the _done polls that found
 * nothing (the time the firmware waits); sie_reg: the register the last access started on */
static uint32_t sie_mute, sie_spins, sie_reg, delay_ms_total;
static FILE *trace;                      /* usb_test trace: every SIE write and EP0 packet */
static void fm1_usb_sie_wr_start(uint32_t r, uint32_t v)
{
    sie_reg = r;
    if (trace)
        fprintf(trace, "W %2u %02X\n", r, v & 0xFFu);
    if (r == 14u)
        sie_index = v;
    if (r == 0u)
        faddr_last = v;
    if (r == 1u)
        power_last = (int)v;
    if (r == 20u && sie_index == 2u) rxcsr2 = 0;
    if (r == 17u && sie_index == 4u && sim_ep4_tokens) txcsr1_ep4 = v;
    if (r == 17u && sie_index == 0u)
        csr0_last = (int)v;
    if (r == 20u && sie_index == 1u)
        rxcsr1_ep1 = 0;                  /* ep1_rx releases the packet */
}
static void fm1_usb_sie_rd_start(uint32_t r) { sie_reg = sie_rd_reg = r; sie_rd_val = sim_regs(r); }
static uint32_t fm1_usb_sie_done(void)
{
    if (sie_mute >> sie_reg & 1u) {
        sie_spins++;
        return 0;
    }
    return 0x8000u;
}
static uint32_t fm1_usb_sie_data(void) { return sie_rd_val & 0xFFu; }
static void fm1_usb_ep0_buf(void *p) { (void)p; }
static void fm1_usb_ep_txbuf(uint32_t ep, void *p) { (void)ep; (void)p; }
static void fm1_usb_ep_rxbuf(uint32_t ep, void *p) { (void)ep; (void)p; }
static void fm1_usb_ep0_send(void *p, uint32_t n)
{
    if (trace) {
        uint32_t i;
        fprintf(trace, "D %2u", n);
        for (i = 0; i < n; i++)
            fprintf(trace, " %02X", ((uint8_t *)p)[i]);
        fprintf(trace, "\n");
    }
    if (ep0_sent_n + n <= sizeof ep0_sent)
        memcpy(ep0_sent + ep0_sent_n, p, n);
    ep0_sent_n += n;
}
static void fm1_usb_ep_send(uint32_t ep, void *p, uint32_t n) {
    if (ep==3 && n==3) { uint8_t *b=p; feedback_sent=b[0] | (uint32_t)b[1]<<8 | (uint32_t)b[2]<<16; }
}
static void fm1_usb_ep4_txbuf(void *p) { (void)p; }
static void fm1_usb_ep4_send(void *p, uint32_t n)
{
    memcpy(ep4_sent, p, n);
    ep4_sent_n = n;
}
static void fm1_usb_rx_sync(void) {}
static void fm1_usb_ep_enable(uint32_t m) { (void)m; }
static uint32_t fm1_usb_sof_take(void) { return 1; }
static void fm1_delay_ms(uint32_t ms) { delay_ms_total += ms; }

#define RING_PUBLISH() __asm__ volatile("" ::: "memory")
#define HALF_FRAMES 128u
static uint32_t fm1_ticks(void) { return 0; }  /* (midi_queue.h's arrival stamp, CLOCK IN DELAY's: unused here) */
#ifndef FELUCCA_OTA
#define FELUCCA_OTA 0
#endif
#if FELUCCA_DEVICE_IDENTITY
#include "../src/device_identity.h"
#endif
#include "../src/usb.c"
#define FM1_TICKS_PER_US 24u
#include "../src/usb_poll_clock.h"
#if FELUCCA_OTA
/* a send that waits for room calls ota_idle in a loop while the TIMER5 ISR moves the clock and, with a host that reads,
 * ep1_tx hands queued packets to it: here each call is one millisecond, the host taking a packet every host_every ms */
static uint32_t host_every;                                     /* 0: the host takes nothing (no app reads the FM-1) */
static void ep1_tx(void);
static uint32_t ota_now_ms(void) { return fm1_ms; }
static void ota_idle(void)
{
    fm1_ms++;
    if (host_every && fm1_ms % host_every == 0u)
        ep1_tx();
}
#include "../src/midi_uart.c"   /* the TRS jack's parser, fed through its DMA ring (uart_midi_take) */
#endif

#if FELUCCA_UAC && !FELUCCA_UAC_48K
static int fails;
#define CHECK(c, ...)                                                                                                \
    do {                                                                                                             \
        if (!(c)) {                                                                                                  \
            printf("FAIL %s:%d: ", __FILE__, __LINE__);                                                              \
            printf(__VA_ARGS__);                                                                                     \
            printf("\n");                                                                                            \
            fails++;                                                                                                 \
        }                                                                                                            \
    } while (0)

/* ------------------------------------------------------------------ descriptors --- */
static uint32_t le16(const uint8_t *p) { return p[0] | (uint32_t)p[1] << 8; }

/* walk one configuration descriptor; uac: the audio streaming interface must be there */
static void walk_config(const char *what, const uint8_t *c, uint32_t len, int uac, int cdc)
{
    uint32_t duplex = uac && FELUCCA_UAC_RETURN;
    uint32_t off, nif = c[4], seen_if = 0, i;
    int cur_if = -1, cur_alt = -1, cur_cls = -1, cur_sub = -1, eps_want = 0, eps_got = 0;
    uint32_t ep_addrs = 0, iads = 0, rates = 0, as_seen = 0;
    int alts[16];
    uint32_t ac_off = 0, ac_cs_sum = 0, ac_total = 0, ms_off = 0, ms_sum = 0, ms_total = 0;
    uint8_t ac_coll[8], ac_ncoll = 0;
    int sub_of[16], ep_if[32];                                  /* each interface's subclass, each endpoint's interface */
    for (i = 0; i < 16u; i++)
        alts[i] = sub_of[i] = -1;
    for (i = 0; i < 32u; i++)
        ep_if[i] = -1;
    CHECK(len >= 9u && c[0] == 9u && c[1] == 2u, "%s: configuration header", what);
    CHECK(le16(c + 2) == len, "%s: wTotalLength %u, sent %u", what, le16(c + 2), len);
    for (off = 0; off < len;) {
        const uint8_t *d = c + off;
        uint32_t bl = d[0];
        CHECK(bl >= 2u && off + bl <= len, "%s: descriptor at %u: bLength %u runs past the end", what, off, bl);
        if (bl < 2u || off + bl > len)
            return;
        switch (d[1]) {
        case 4:                                                 /* interface */
            CHECK(bl == 9u, "%s: interface bLength %u", what, bl);
            CHECK(eps_got == eps_want, "%s: IF %d alt %d: %d endpoints, bNumEndpoints %d", what, cur_if, cur_alt,
                  eps_got, eps_want);
            if (ms_off) {
                CHECK(ms_sum == ms_total, "%s: MIDI streaming wTotalLength %u, descriptors %u", what, ms_total, ms_sum);
                ms_off = 0;
            }
            cur_if = d[2];
            cur_alt = d[3];
            eps_want = d[4];
            eps_got = 0;
            cur_cls = d[5];
            cur_sub = d[6];
            CHECK(cur_if < 16, "%s: interface %d", what, cur_if);
            if (cur_if < 16) {
                CHECK(cur_alt == alts[cur_if] + 1, "%s: IF %d alt %d follows alt %d", what, cur_if, cur_alt,
                      alts[cur_if]);
                alts[cur_if] = cur_alt;
                if (cur_cls == 1)
                    sub_of[cur_if] = cur_sub;
                if (cur_alt == 0) {
                    CHECK((uint32_t)cur_if == seen_if, "%s: interface %d out of order (expected %u)", what, cur_if,
                          seen_if);
                    seen_if++;
                }
            }
            if (cur_cls == 1 && cur_sub == 2 && cur_alt == 1)
                as_seen++;
            if (cur_cls == 1 && cur_sub == 3) {
                ms_off = off;
                ms_sum = 0;
            }
            break;
        case 5:                                                 /* endpoint */
            eps_got++;
            {
                uint32_t bit = 1u << ((d[2] & 0x0Fu) + (d[2] & 0x80u ? 16u : 0u));
                CHECK(!(ep_addrs & bit) || (d[2] == 0x84u && cur_alt == 1), "%s: endpoint %02X twice", what, d[2]);
                ep_addrs |= bit;
                ep_if[(d[2] & 0x0Fu) + (d[2] & 0x80u ? 16u : 0u)] = cur_if;
            }
            if (d[2] == 0x84u) {
                CHECK(uac, "%s: EP 0x84 without the audio function", what);
                CHECK(bl == 9u && d[3] == 0x05u, "%s: EP4 isochronous async (bLength %u attr %02X)", what, bl, d[3]);
                CHECK(le16(d + 4) >= 46u * 4u && le16(d + 4) <= 1023u, "%s: EP4 wMaxPacketSize %u", what, le16(d + 4));
                CHECK(d[6] == 1u, "%s: EP4 bInterval %u", what, d[6]);
            }
            if (duplex && d[2]==2) {
                CHECK(bl==9 && d[3]==5 && le16(d+4)==180 && d[6]==1 && d[8]==0x83, "playback: async stereo endpoint with feedback reference");
            }
            if (duplex && d[2]==0x83) {
                CHECK(bl==9 && d[3]==0x11 && le16(d+4)==3 && d[6]==1 && d[7]==4, "feedback: full-speed three-byte 10.14 endpoint");
            }
            if (ms_off)
                ms_sum += bl;
            break;
        case 0x25:                                              /* class-specific endpoint */
            if (ms_off)
                ms_sum += bl;
            break;
        case 0x0B:                                              /* IAD */
            iads++;
            CHECK(bl == 8u, "%s: IAD bLength %u", what, bl);
            CHECK(d[2] == seen_if, "%s: IAD first interface %u, next interface %u", what, d[2], seen_if);
            CHECK((uint32_t)d[2] + d[3] <= nif, "%s: IAD %u + %u past %u interfaces", what, d[2], d[3], nif);
            break;
        case 0x24:                                              /* class-specific interface */
            if (cur_cls == 1 && cur_sub == 1) {                 /* audio control */
                if (d[2] == 1u) {
                    ac_off = off;
                    ac_total = le16(d + 5);
                    ac_cs_sum = 0;
                    ac_ncoll = d[7];
                    CHECK(bl == 8u + ac_ncoll, "%s: AC header bLength %u for %u interfaces", what, bl, ac_ncoll);
                    for (i = 0; i < ac_ncoll && i < sizeof ac_coll; i++)
                        ac_coll[i] = d[8 + i];
                }
                if (ac_off)
                    ac_cs_sum += bl;
            } else if (cur_cls == 1 && cur_sub == 3) {          /* MIDI streaming */
                if (d[2] == 1u)
                    ms_total = le16(d + 5);
                ms_sum += bl;
            } else if (cur_cls == 1 && cur_sub == 2 && d[2] == 2u) {   /* AS format type I */
                CHECK(d[3] == 1u && d[4] == 2u && d[5] == 2u && d[6] == 16u, "%s: format: PCM 2 ch 16 bit", what);
                CHECK(d[7] == 1u && bl == 11u, "%s: format: %u rates (one expected: 44.1 only)", what, d[7]);
                CHECK((d[8] | d[9] << 8 | d[10] << 16) == 44100, "%s: rate %u", what, d[8] | d[9] << 8 | d[10] << 16);
                rates++;
            } else if (cur_cls == 1 && cur_sub == 2 && d[2] == 1u) {   /* AS general */
                CHECK(d[3] == (duplex && cur_if == 2 ? 3u : 2u), "%s: AS general links terminal %u (the USB streaming output is 2)", what, d[3]);
                CHECK(d[4] == 6u, "%s: AS general delay %u ms (6, the measured delay, D-1351)", what, d[4]);
            }
            break;
        default:
            break;
        }
        off += bl;
    }
    CHECK(off == len, "%s: descriptors end at %u of %u", what, off, len);
    CHECK(eps_got == eps_want, "%s: last interface: %d endpoints, bNumEndpoints %d", what, eps_got, eps_want);
    if (ms_off)
        CHECK(ms_sum == ms_total, "%s: MIDI streaming wTotalLength %u, descriptors %u", what, ms_total, ms_sum);
    CHECK(seen_if == nif, "%s: bNumInterfaces %u, interfaces %u", what, nif, seen_if);
    CHECK(ac_off != 0 || c[9 + (c[10] == 0x0B ? 8 : 0) + 1] == 4, "%s: no audio control", what);
    CHECK(ac_total == ac_cs_sum, "%s: AC header wTotalLength %u, class descriptors %u", what, ac_total, ac_cs_sum);
    CHECK(ac_ncoll == (uac ? 2u + duplex : 1u), "%s: AC collection has %u interfaces", what, ac_ncoll);
    {
        /* the audio function from its audio control interface a: with the audio input a, a + 1 audio streaming,
         * a + 2 MIDI streaming (MIDI last: macOS 13-15 and iPadOS show no audio, on the iPad no MIDI, while MIDI is
         * a + 1), the collection {a + 1, a + 2} (MIDI in it: Linux makes MIDI ports only for those); MIDI only:
         * a, a + 1 MIDI streaming, the collection {a + 1}. EP1 belongs to MIDI streaming, EP4 to audio streaming. */
        int a = -1;
        for (i = 0; i < 16u; i++)
            if (sub_of[i] == 1) {
                a = (int)i;
                break;
            }
        CHECK(a >= 0 && a + (uac ? 2 : 1) < 16, "%s: an audio control interface", what);
        if (a >= 0 && a + 2 < 16) {
            int ms = a + (uac ? 2 + (int)duplex : 1);
            if (uac) {
                CHECK(sub_of[a + 1] == 2 && sub_of[ms] == 3 && (!duplex || sub_of[a+2] == 2),
                      "%s: interfaces %d.. audio control, audio streaming, MIDI streaming (subclasses 1 %d %d)", what, a,
                      sub_of[a + 1], sub_of[a + 2]);
                CHECK(ac_ncoll == 2u + duplex && ac_coll[0] == a + 1 && ac_coll[1] == a + 2 && (!duplex || ac_coll[2] == a+3),
                      "%s: the AC collection {%d, %d}, not {%u, %u}", what, a + 1, a + 2, ac_coll[0], ac_coll[1]);
                CHECK(ep_if[4 + 16] == a + 1, "%s: EP 0x84 in interface %d, not %d", what, ep_if[4 + 16], a + 1);
            } else {
                CHECK(sub_of[a + 1] == 3, "%s: interface %d MIDI streaming (subclass %d)", what, a + 1, sub_of[a + 1]);
                CHECK(ac_ncoll == 1u && ac_coll[0] == a + 1, "%s: the AC collection {%d}", what, a + 1);
            }
            CHECK(ep_if[1] == ms && ep_if[1 + 16] == ms, "%s: EP 0x01 / 0x81 in interfaces %d %d, not %d", what,
                  ep_if[1], ep_if[1 + 16], ms);
        }
    }
    CHECK(as_seen == (uac ? 1u + duplex : 0u), "%s: %u audio streaming alt 1 settings", what, as_seen);
    CHECK(rates == (uac ? 1u + duplex : 0u), "%s: %u format descriptors", what, rates);
    CHECK(iads == (cdc ? 2u : 0u), "%s: %u IADs", what, iads);
}

static int setup(uint8_t bm, uint8_t req, uint16_t val, uint16_t idx, uint16_t len);
static void test_return_driver(void)
{
#if FELUCCA_UAC_RETURN
    int32_t out[256]={0};
    usb.up=usb.config=usb_uac_on=1; usb.suspended=0;
    CHECK(setup(1,11,1,2,0)==0x48 && ur_alt==1, "playback alternate setting starts independently");
    CHECK(setup(0x81,10,0,2,1)==0x0a && ep0_sent[0]==1, "GET_INTERFACE reports playback alt");
    uac_play_mix(out,128,4096);
    for (unsigned packet=0;packet<8;packet++) {
        for(unsigned i=0;i<180;i+=4) { ur_rx[i]=1; ur_rx[i+1]=0; ur_rx[i+2]=2; ur_rx[i+3]=0; }
        rxcsr2=1; rxcount2=180; ur_service();
        CHECK(rxcsr2==0, "USB playback DMA packet released");
    }
    CHECK(feedback_sent >= UR_NOMINAL-8192 && feedback_sent <= UR_NOMINAL+8192, "10.14 feedback packet sent");
    uac_play_mix(out,128,4096);
    CHECK(out[0]==128 && out[1]==256, "USB playback reaches stereo analog mix at default 50 percent");
    uint32_t before=ur_w;
    rxcsr2=5; rxcount2=180; ur_service();
    CHECK(ur_w==before && !rxcsr2, "USB receive error discarded and released");
    usb.suspended=1; ur_service();
    memset(out,0,sizeof out); uac_play_mix(out,128,4096);
    CHECK(out[0]==0 && ur_alt==1, "suspend silences playback while retaining alternate setting");
    usb.suspended=0; ur_service(); uac_play_mix(out,128,4096);
    CHECK(!ur_playing, "resume reprimes without stale audio");
    CHECK(setup(1,11,0,2,0)==0x48 && !ur_alt, "playback stop");
    CHECK(setup(1,11,2,2,0)==0x60, "invalid playback alternate setting stalls");
#endif
#if FELUCCA_DEVICE_IDENTITY
    const uint8_t *d; uint16_t n;
    strcpy(di_name,"STAGE"); di_usb_commit(); di_usb_snapshot();
    strcpy(di_name,"DESK"); di_usb_commit();
    CHECK(!strcmp(di_usb_name,"STAGE"), "saving name does not alter attached descriptors");
    di_usb_snapshot();
    CHECK(!strcmp(di_usb_name,"DESK"), "new enumeration applies committed name");
    strcpy(di_name,"STAGE"); di_usb_commit(); di_usb_snapshot();
    for(unsigned i=0;i<16;i++) di_serial[i]=(uint8_t)(i+1);
    usb_uac_on=1;
    CHECK(get_desc(0x100,&d,&n) && d[16]==3, "application reports physical serial descriptor");
    CHECK(get_desc(0x302,&d,&n) && n==34 && d[24]=='S' && d[32]=='E', "named product retains Matryoshka prefix");
    CHECK(get_desc(0x303,&d,&n) && n==84 && d[2]=='0' && d[4]=='1' && d[64]=='0' && d[66]=='-' && d[67]==0,
          "named: the 128-bit serial as UTF16 hex, then '-'");
    CHECK(!memcmp(d+68,"F\0" "0\0" "C\0" "3\0" "D\0" "6\0" "C\0" "D",15), "named: 8 hex digits of FNV-1a(\"STAGE\")");
    memset(di_name,0,sizeof di_name); di_usb_commit(); di_usb_snapshot();
    CHECK(get_desc(0x303,&d,&n) && n==66 && d[2]=='0' && d[4]=='1' && d[64]=='0', "unnamed: the bare 128-bit serial");
    CHECK(get_desc(0x302,&d,&n) && n==22, "unnamed product: Matryoshka");
    strcpy(di_name,"STAGE"); di_usb_commit(); di_usb_snapshot();
    usb_uac_on=0;
    CHECK(get_desc(0x100,&d,&n) && d[16]==0, "update mode remains serial-free");
    CHECK(get_desc(0x302,&d,&n) && n==22, "update-mode product stays fixed");
    usb_uac_on=1; memset(di_name,0,sizeof di_name); di_usb_commit(); di_usb_snapshot(); memset(di_serial,0,sizeof di_serial);
#endif
}

static void test_descriptors(void)
{
    const uint8_t *d;
    uint16_t l;
    usb_uac_on = 1;
    CHECK(get_desc(0x0100, &d, &l) && l == 18u && d[0] == 18u && d[1] == 1u, "device descriptor");
    CHECK(d[12] == (FELUCCA_UAC_RETURN ? 0 : BCD_LO(USB_CDC_ON)) && d[13] == (FELUCCA_UAC_RETURN ? 4 : 3), "bcdDevice %02X%02X", d[13], d[12]);
    CHECK(d[12] == (FELUCCA_UAC_RETURN ? 0 : USB_CDC_ON ? 0x91u + 2u * FELUCCA_USB_LAYOUT : 0x90u), "bcdDevice 3.90 (+CDC): %02X", d[12]);
    CHECK(get_desc(0x0200, &d, &l), "configuration descriptor");
    walk_config("audio + MIDI", d, l, 1, USB_CDC_ON);
#if FELUCCA_CDC
    usb_cdc_on = 0;
    CHECK(get_desc(0x0200, &d, &l), "configuration descriptor");
    walk_config("audio + MIDI, no console", d, l, 1, 0);
    usb_cdc_on = 1;
#endif
    usb_uac_on = 0;
    CHECK(get_desc(0x0100, &d, &l) && l == 18u && d[12] == 0u && d[13] == 3u && d[4] == 0u, "MIDI-only device");
    CHECK(get_desc(0x0200, &d, &l) && l == 101u, "MIDI-only configuration %u", l);
    walk_config("MIDI only", d, l, 0, 0);
    usb_uac_on = 1;
}

/* ------------------------------------------------------------------ EP0 --- */
/* one SETUP through ep0_service; returns the CSR0 written last (0x48 ack, 0x60 stall, 0x0A / 0x02 data sent,
 * 0x40 waiting for a data stage) */
static int setup(uint8_t rt, uint8_t rq, uint16_t val, uint16_t idx, uint16_t len)
{
    uint8_t s[8] = {rt, rq, (uint8_t)val, (uint8_t)(val >> 8), (uint8_t)idx, (uint8_t)(idx >> 8), (uint8_t)len,
                    (uint8_t)(len >> 8)};
    memcpy(ep0buf, s, 8);
    csr0_in = 0x01;
    csr0_last = -1;
    ep0_sent_n = 0;
    ep0_service();
    return csr0_last;
}

static int data_stage(const uint8_t *p, uint32_t n)
{
    memcpy(ep0buf, p, n);
    csr0_in = 0x01;
    count0_in = n;
    csr0_last = -1;
    ep0_service();
    return csr0_last;
}

/* #535: full speed only: usb_start writes POWER with SoftConn and without HSEnab (bit 5), unless FELUCCA_USB_HS */
static void test_power(void)
{
    power_last = -1;
    usb_start();
    CHECK(power_last == (FELUCCA_USB_HS ? 0x60 : 0x40), "usb_start: POWER %02X (full speed only: 40)", power_last);
    CHECK(!(power_last & 0x20) || FELUCCA_USB_HS, "usb_start: no HSEnab");
    usb.up = 0;
}

static void test_ep0(void)
{
    static const uint8_t R48[3] = {0x80, 0xBB, 0x00};
    int r;
    usb.up = 1;
    usb_uac_on = 1;
    CHECK(setup(0x00, 9, 1, 0, 0) == 0x48 && usb.config == 1u, "SET_CONFIGURATION 1");
    CHECK(setup(0x01, 11, 1, UAC_AS_IF, 0) == 0x48 && uac.alt == 1u, "SET_INTERFACE AS alt 1");
    CHECK(setup(0x81, 10, 0, UAC_AS_IF, 1) == 0x0A && ep0_sent_n == 1u && ep0_sent[0] == 1u, "GET_INTERFACE AS");
    r = setup(0x22, 1, 0x0100, 0x84, 3);
    CHECK(r == 0x40, "SET_CUR rate: data stage expected (%d)", r);
    CHECK(data_stage(R48, 3) == 0x48, "SET_CUR 48000: acknowledged");
    CHECK(setup(0xA2, 0x81, 0x0100, 0x84, 3) == 0x0A && ep0_sent_n == 3u &&
              (ep0_sent[0] | ep0_sent[1] << 8 | ep0_sent[2] << 16) == 44100,
          "GET_CUR after SET_CUR 48000: still 44100");
    CHECK(setup(0xA2, 0x83, 0x0100, 0x84, 3) == 0x0A && (ep0_sent[0] | ep0_sent[1] << 8 | ep0_sent[2] << 16) == 44100,
          "GET_MAX: 44100");
    CHECK(setup(0x02, 1, 0, 0x84, 0) == 0x48, "CLEAR_FEATURE EP 0x84");
    CHECK(setup(0x01, 11, 0, UAC_AS_IF, 0) == 0x48 && uac.alt == 0u, "SET_INTERFACE AS alt 0");
    CHECK(setup(0x80, 6, 0x0200, 0, 255) == 0x02 && ep0_sent_n == 64u, "GET_DESCRIPTOR config: the first 64 bytes");
    usb.e0_tx = 0;                                              /* (the rest is not asked for here) */

    usb_uac_switch(0);                                          /* update mode */
    CHECK(usb.up == 0u && usb.config == 0u, "usb_uac_switch(0) detaches");
    usb.up = 1;
    CHECK(setup(0x00, 9, 1, 0, 0) == 0x48, "MIDI only: SET_CONFIGURATION 1");
    CHECK(setup(0x01, 11, 1, 2, 0) == 0x60 && uac.alt == 0u, "MIDI only: SET_INTERFACE 2 alt 1 stalls");
    CHECK(setup(0x01, 11, 1, 1, 0) == 0x60 && uac.alt == 0u, "MIDI only: SET_INTERFACE 1 (MIDI) alt 1 stalls");
    CHECK(setup(0x22, 1, 0x0100, 0x84, 3) == 0x60, "MIDI only: SET_CUR stalls");
    CHECK(setup(0xA2, 0x81, 0x0100, 0x84, 3) == 0x60, "MIDI only: GET_CUR stalls");
    CHECK(setup(0x02, 1, 0, 0x84, 0) == 0x60, "MIDI only: CLEAR_FEATURE EP 0x84 stalls");
    CHECK(setup(0x01, 11, 0, 1, 0) == 0x48, "MIDI only: SET_INTERFACE 1 alt 0");
    r = setup(0x80, 6, 0x0200, 0, 255);
    CHECK(r == 0x02 && ep0_sent_n == 64u, "MIDI only: GET_DESCRIPTOR config, first 64 bytes (%d %u)", r, ep0_sent_n);
    usb.e0_tx = 0;
    uac_service();
    CHECK(ep4_sent_n == 0u, "MIDI only: no audio packets");
    usb_uac_switch(1);
    usb.up = 0;
    usb.config = 0;
}

/* #1339: the SIE stops answering while USB is up (the cable pulled out: with no VBUS it does not answer). usb_poll runs
 * in TIMER5's interrupt, which the key scan's glow pulse ends wait behind (#803): a poll may wait out one timeout
 * (20000 polls of _done), and USB stops after SIE_STUCK_POLLS such polls, also when some registers still answer.
 * usb_retry then never waits in the main loop, and USB comes back once the SIE answers */
static void test_sie_stops(void)
{
    uint32_t i, s;
    usb.up = usb.config = 1;
    usb.suspended = 0;
    usb.detached = 0;
    usb.timeouts = 0;
    sie_mute = ~0u;                                             /* every register silent */
    sie_spins = 0;
    usb_poll();
    CHECK(sie_spins <= 20000u && usb.up, "SIE silent: one poll waits out one timeout at most (%u polls of _done)", sie_spins);
    for (i = 1; i < SIE_STUCK_POLLS; i++)
        usb_poll();
    CHECK(!usb.up && sie_spins <= SIE_STUCK_POLLS * 20000u, "SIE silent: USB stops after %u polls (%u polls of _done in all)",
          SIE_STUCK_POLLS, sie_spins);
    s = sie_spins;
    for (i = 0; i < 100u; i++)
        usb_poll();
    CHECK(sie_spins == s, "stopped: the polls touch no SIE register");

    usb.up = usb.config = 1;                                    /* only INTRUSB silent: the other reads answer, so no 50
                                                                 * failures in a row ever came */
    sie_mute = 1u << S_INTRUSB;
    usb.timeouts = 0;
    sie_spins = 0;
    for (i = 0; i < 200u && usb.up; i++)
        usb_poll();
    CHECK(!usb.up && i == SIE_STUCK_POLLS && sie_spins <= SIE_STUCK_POLLS * 20000u,
          "INTRUSB silent, the rest answering: USB stops after %u polls (%u), %u polls of _done", SIE_STUCK_POLLS, i, sie_spins);

    sie_mute = ~0u;                                             /* usb_retry with the SIE still silent */
    delay_ms_total = 0;
    usb_retry(1000000u);
    CHECK(!usb.up && delay_ms_total == 0u, "usb_retry: the reset, no wait in the main loop (%u ms)", delay_ms_total);
    usb_retry(1000000u + USB_RESET_MS - 1u);
    usb_retry(1000000u + USB_RESET_MS);
    CHECK(!usb.up && delay_ms_total == 0u, "usb_retry: the attach %u ms later; the SIE silent: USB stays off", USB_RESET_MS);
    usb_retry(1000000u + 999u);
    CHECK(!usb.up, "usb_retry: once a second");
    sie_mute = 0;                                               /* the cable back */
    usb_retry(1001000u);
    usb_retry(1001000u + USB_RESET_MS);
    CHECK(usb.up && delay_ms_total == 0u, "the SIE answering again: USB is up from the next retry");
    sie_spins = 0;
    usb_poll();
    CHECK(usb.up && !sie_spins, "and polls as before");
    usb.up = usb.config = 0;
}

/* ------------------------------------------------------------------ the USB setup log, #535 --- */
static void ep0_irq(uint32_t csr)                               /* an EP0 interrupt through usb_poll, CSR0 reading csr */
{
    csr0_in = csr;
    intrtx1_in = 1;
    usb_poll();
}
static void bus(uint32_t iu)                                    /* INTRUSB bits through usb_poll */
{
    intrusb_in = iu;
    usb_poll();
}
/* an enumeration with every kind of answer (data, short, several packets, status, STALL, unknown, SetupEnd, OUT data,
 * resets, suspend): `usb_test trace` prints the SIE writes and EP0 packets it causes, and tools/usb_test.sh compares a
 * build with the log and one without (USB_LOG=0), which must be the same: the log only watches */
static void enum_script(void)
{
    static const uint8_t R[3] = {0x44, 0xAC, 0x00};
    uint32_t i;
    usb_uac_on = 1;
    usb.up = 1;
    usb.config = 0;
    bus(0x04);
    setup(0x80, 6, 0x0100, 0, 64);
    ep0_irq(0);
    bus(0x04);
    setup(0x00, 5, 7, 0, 0);
    ep0_irq(0);
    setup(0x80, 6, 0x0100, 0, 18);
    ep0_irq(0);
    setup(0x80, 6, 0x0200, 0, 9);
    ep0_irq(0);
    setup(0x80, 6, 0x0200, 0, 255);
    for (i = 0; i < 8u && usb.e0_tx; i++)
        ep0_irq(0);
    ep0_irq(0);
    setup(0x80, 6, 0x0600, 0, 10);
    ep0_irq(0x04);
    setup(0x80, 6, 0x0F00, 0, 5);
    ep0_irq(0x05);
    setup(0xC0, 0x33, 0, 0, 2);
    setup(0x80, 6, 0x0300, 0, 255);
    setup(0x80, 6, 0x0302, 0x0409, 255);
    setup(0x80, 6, 0x0303, 0x0409, 255);
    setup(0x80, 0, 0, 0, 2);
    setup(0x00, 9, 1, 0, 0);
    setup(0x01, 11, 0, 2, 0);
    setup(0x01, 11, 1, 1, 0);
    setup(0x22, 1, 0x0100, 0x84, 3);
    data_stage(R, 3);
    setup(0xA2, 0x81, 0x0100, 0x84, 3);
    setup(0x80, 6, 0x0200, 0, 255);
    ep0_irq(0x10);
    bus(0x01);
    bus(0x02);
    bus(0x04);
    usb.e0_tx = 0;
    usb.up = 0;
    usb.config = 0;
}

#if USB_LOG
static usb_ev_t *ev(uint32_t k) { return &ul_ring[k & (USB_LOG_N - 1u)]; }
static int is_setup(const usb_ev_t *e, uint8_t rt, uint8_t rq, uint16_t val, uint16_t len)
{
    return e->kind == UL_SETUP && e->s[0] == rt && e->s[1] == rq && (e->s[2] | e->s[3] << 8) == val &&
           (e->s[6] | e->s[7] << 8) == len;
}

static void test_usb_log(void)
{
    uint32_t k0, k, i, n0;
    usb_uac_on = 1;
    usb.up = 1;
    usb.config = 0;
    ul.oneshot = 0;
    fm1_ms = 1000;
    k0 = ul.n;
    bus(0x04);                                                  /* bus reset */
    CHECK(ul.n == k0 + 1u && ev(k0)->kind == UL_RESET && ev(k0)->t == 1000u, "log: a bus reset");
    fm1_ms = 1012;
    /* GET_DESCRIPTOR(DEVICE) for 64 at address 0: 18 bytes, one short packet, then the status stage */
    CHECK(setup(0x80, 6, 0x0100, 0, 64) == 0x0A, "log: device descriptor sent");
    k = k0 + 1u;
    CHECK(is_setup(ev(k), 0x80, 6, 0x0100, 64) && ev(k)->t == 1012u, "log: the SETUP's bytes and time");
    CHECK((ev(k)->a & 7u) == UO_IN && ev(k)->n == 18u && (ev(k)->a & UF_LAST), "log: IN 18 bytes, last (a %02X n %u)",
          ev(k)->a, ev(k)->n);
    ep0_irq(0);
    CHECK(ev(k)->a & UF_DONE, "log: its status stage");
    /* SET_ADDRESS 5: the address takes effect at the next EP0 interrupt (the status stage's) */
    CHECK(setup(0x00, 5, 5, 0, 0) == 0x48 && (ev(k + 1u)->a & 7u) == UO_ACK, "log: SET_ADDRESS acknowledged");
    ep0_irq(0);
    CHECK(faddr_last == 5u && ev(k + 2u)->kind == UL_ADDR && ev(k + 2u)->a == 5u && ul.addr == 5u, "log: address 5 set");
    CHECK(ev(k + 1u)->a & UF_DONE, "log: SET_ADDRESS's status stage");
    /* the configuration descriptor asked with 255 (175 bytes: 64 + 64 + 47; with the console 241: 64 * 3 + 49) */
    {
        const uint8_t *d;
        uint16_t l;
        get_desc(0x0200, &d, &l);
        CHECK(setup(0x80, 6, 0x0200, 0, 512) == 0x02, "log: configuration, first packet");
        for (i = 0; i < 8u && usb.e0_tx; i++)
            ep0_irq(0);
        k += 3u;
        CHECK(is_setup(ev(k), 0x80, 6, 0x0200, 512) && (ev(k)->a & 7u) == UO_IN && ev(k)->n == l && (ev(k)->a & UF_LAST) &&
                  !(ev(k)->a & UF_ZLP) && i == (l - 1u) / 64u,
              "log: configuration %u bytes in %u packets (n %u a %02X)", l, i + 1u, ev(k)->n, ev(k)->a);
    }
    ep0_irq(0);
    CHECK(ev(k)->a & UF_DONE, "log: configuration's status stage");
    /* DEVICE_QUALIFIER on a full-speed device: STALL, then the SIE says the handshake went */
    n0 = ul.stalls;
    CHECK(setup(0x80, 6, 0x0600, 0, 10) == 0x60, "DEVICE_QUALIFIER stalls");
    k++;
    CHECK((ev(k)->a & 7u) == UO_STALL && ul.stalls == n0 + 1u, "log: DEVICE_QUALIFIER stalled");
    ep0_irq(0x04);
    CHECK((ev(k)->a & UF_STALLED) && ul.n == k + 1u, "log: STALL handshake sent, no event of its own");
    /* a vendor request the firmware does not know */
    n0 = ul.unknown;
    CHECK(setup(0xC0, 0x33, 0, 0, 2) == 0x60, "a vendor request stalls");
    k++;
    CHECK((ev(k)->a & 7u) == UO_UNKNOWN && ul.unknown == n0 + 1u, "log: unknown request");
    /* its STALL handshake with the next SETUP already waiting: logged as its own event (the SETUP stays unanswered) */
    n0 = ul.stall_setup;
    ep0_irq(0x05);
    CHECK(ul.stall_setup == n0 + 1u && ev(k + 1u)->kind == UL_STALL_SENT && ev(k + 1u)->a == 0x05u,
          "log: STALL sent with a SETUP waiting");
    k += 2u;
    /* SET_CONFIGURATION 1, SET_CUR with its 3-byte data stage */
    CHECK(setup(0x00, 9, 1, 0, 0) == 0x48 && (ev(k)->a & 7u) == UO_ACK, "log: SET_CONFIGURATION");
    k++;
    n0 = ul.out_data;
    CHECK(setup(0x22, 1, 0x0100, 0x84, 3) == 0x40 && (ev(k)->a & 7u) == UO_OUT, "log: SET_CUR waits for its data");
    {
        static const uint8_t R[3] = {0x44, 0xAC, 0x00};
        CHECK(data_stage(R, 3) == 0x48 && ev(k)->n == 3u && ul.out_data == n0 + 1u && (ev(k)->a & 7u) == UO_OUT,
              "log: SET_CUR's 3 bytes");
    }
    k++;
    /* the host abandons a transfer (SetupEnd) */
    n0 = ul.setup_end;
    CHECK(setup(0x80, 6, 0x0200, 0, 512) == 0x02, "log: a configuration transfer starts");
    ep0_irq(0x10);
    CHECK((ev(k)->a & UF_ABORT) && ev(k)->n == 64u && ev(k + 1u)->kind == UL_SETUP_END && ul.setup_end == n0 + 1u &&
              usb.e0_tx == 0u,
          "log: SetupEnd");
    k += 2u;
    /* string descriptors: the language list, then the product with its language */
    CHECK(setup(0x80, 6, 0x0300, 0, 255) == 0x0A && ev(k)->n == 4u, "log: string 0");
    CHECK(setup(0x80, 6, 0x0302, 0x0409, 255) == 0x0A && ev(k + 1u)->n == sizeof STR2 && ev(k + 1u)->s[4] == 0x09u &&
              ev(k + 1u)->s[5] == 0x04u,
          "log: string 2 in 0x0409");
    CHECK(setup(0x80, 6, 0x0303, 0x0409, 255) == 0x60 && (ev(k + 2u)->a & 7u) == UO_STALL, "log: string 3 stalls");
    k += 3u;
    /* the same bus event again counts in the last entry; another kind starts a new one */
    usb.config = 0;
    fm1_ms = 2000;
    bus(0x01);
    fm1_ms = 2005;
    bus(0x01);
    CHECK(ul.n == k + 1u && ev(k)->kind == UL_SUSPEND && ev(k)->n == 1u && ev(k)->t == 2000u &&
              (ev(k)->s[4] | ev(k)->s[5] << 8) == 2005u,
          "log: two suspends in one entry (n %u)", ev(k)->n);
    bus(0x02);
    CHECK(ul.n == k + 2u && ev(k + 1u)->kind == UL_RESUME, "log: resume");
    k += 2u;
    /* a reset ends the address and the transfer */
    bus(0x04);
    CHECK(ev(k)->kind == UL_RESET && ev(k)->s[2] == 5u && ul.addr == 0u && ul.cur == 0u, "log: reset after address 5");
    k++;
    /* the newest USB_LOG_N entries: older ones are overwritten */
    for (i = 0; i < USB_LOG_N + 3u; i++)
        setup(0x80, 0, 0, 0, 2);                                /* GET_STATUS */
    CHECK(ul.n == k + USB_LOG_N + 3u && !ul_stored(k) && ul_stored(ul.n - USB_LOG_N) && is_setup(ev(ul.n - 1u), 0x80, 0, 0, 2),
          "log: the ring keeps the newest");
    /* a one-shot capture keeps the first USB_LOG_N from the arming on and counts the rest */
    usb_log_arm();
    k = ul.n;
    bus(0x04);
    for (i = 0; i < USB_LOG_N + 9u; i++)
        setup(0x80, 6, (uint16_t)(0x0300 + (i & 1u)), 0, 255);
    CHECK(ul.n == k + USB_LOG_N + 10u && ul.base == k && ev(k)->kind == UL_RESET && ul_stored(k) &&
              ul_stored(k + USB_LOG_N - 1u) && !ul_stored(k + USB_LOG_N) && is_setup(ev(k + USB_LOG_N - 1u), 0x80, 6, 0x0300 + ((USB_LOG_N - 2u) & 1u), 255),
          "log: one-shot capture full, the rest counted");
    usb_log_wrap();
    CHECK(!ul.oneshot && ul_stored(ul.n - 1u), "log: back to the newest");
    usb.e0_tx = 0;
    usb.up = 0;
    usb.config = 0;
}
#endif

/* ------------------------------------------------------------------ MIDI in, #177 --- */
#if FELUCCA_OTA
/* #177: a controller on the TRS jack (Active Sensing, clock) while the installer talks SysEx over USB. The two parsers are
 * separate (usb.c sysex_byte / sx_frame, midi_uart.c um_byte); they share only the MIDI-in ring, which ep1_take checks
 * for room. In an update session or update mode nothing drains it, so without midi_in_quiet the ring fills and EP1 is
 * NAKed for good. */
static uint32_t trs_n;                                          /* TRS bytes fed so far (picks the next one; the DMA's cursor) */
static void trs_feed(uint32_t n)                                /* n bytes through the jack's DMA ring, as the ISR takes them */
{
    static const uint8_t TRS[] = {0xFE, 0xF8, 0x90, 0x3C, 0xF8, 0x40, 0xF0, 0x01, 0xFE, 0x02, 0xF7, 0xF8, 0xB0, 0x10,
                                  0x7F, 0xFE, 0xF8, 0x80, 0x3C, 0x00};   /* AS, clock, a note on / off, a CC, a SysEx */
    uint32_t i;
    if (!trs_n)
        um_ring_clear();                                        /* (uart_midi_init's, before the DMA starts) */
    for (i = 0; i < n; i++, trs_n++)
        um_ring[trs_n & (UM_RING - 1u)] = TRS[trs_n % sizeof TRS];
    uart_midi_take(n);
}

static void trs_second(void)                                    /* a second of a busy jack, 3000 bytes, the ISR's polls */
{
    uint32_t i;
    for (i = 0; i < 1000u; i++)
        trs_feed(3);
}

/* one EP1 OUT packet through ep1_rx; 1 = taken (else NAKed: it stays for the next poll) */
static int ep1_packet(const uint8_t *p, uint32_t n)
{
    memcpy(ep1rx, p, n);
    rxcsr1_ep1 = 1;
    rxcount_ep1 = n;
    usb.rx_pend = 1;
    ep1_rx();
    return rxcsr1_ep1 == 0u;
}

/* The editor sends LIVE, TRANSPORT and SANDBOX together. The pending frame belongs to the main loop; the rest of this
 * USB packet must wait, then resume without repeating the MIDI events before it. */
static void test_sysex_burst(void)
{
    const uint8_t burst[] = {
        0x09, 0x90, 60, 100,
        0x04, 0xF0, 0x7D, 0x4D, 0x07, 0x31, 0x2C, 0xF7,
        0x04, 0xF0, 0x7D, 0x4D, 0x07, 0x31, 0x25, 0xF7,
        0x04, 0xF0, 0x7D, 0x4D, 0x07, 0x31, 0x31, 0xF7,
        0x08, 0x80, 60, 0,
    };
    const uint8_t commands[] = {0x2C, 0x25, 0x31};
    const uint8_t *frame;
    uint32_t n, i;
    mi_r = mi_w = 0;
    midi_in_resume();
    CHECK(!ep1_packet(burst, sizeof burst), "SysEx burst: packet waits for its first frame to be handled");
    for (i = 0; i < sizeof commands; i++) {
        CHECK(ota_frame_get(&frame, &n) && n == 4u && frame[3] == commands[i], "SysEx burst: frame %u is delivered in order", i);
        CHECK(mi_w == 1u, "SysEx burst: leading note is delivered once, trailing note waits");
        ota_frame_done();
        ep1_rx();
    }
    CHECK(!ota_frame_get(&frame, &n), "SysEx burst: no duplicate frame");
    CHECK(rxcsr1_ep1 == 0u && mi_w == 2u, "SysEx burst: packet released after the trailing note");
    mi_r = mi_w;
}

/* msg (F0 .. F7) from the host as USB-MIDI events, 16 to an EP1 packet, a realtime event (FE / F8, CIN F) after every
 * rt_every of them; TRS bytes between the packets; drain: the main loop empties the ring at each poll. A NAKed packet
 * is offered again for up to 2000 polls (1 s). 1 = all taken. */
static int host_sysex(const uint8_t *msg, uint32_t len, uint32_t rt_every, int drain)
{
    uint8_t pk[64];
    uint32_t i = 0, n = 0, ev = 0, tries;
    while (i < len || n) {
        if (i < len && n < 64u) {
            uint32_t k = len - i >= 3u ? 3u : len - i, cin;
            if (rt_every && ev && ev % rt_every == 0u && (n == 0u || pk[n - 4u] != 0x0Fu)) {
                pk[n] = 0x0F;
                pk[n + 1u] = ev / rt_every % 2u ? 0xFE : 0xF8;
                pk[n + 2u] = pk[n + 3u] = 0;
                n += 4u;
                continue;
            }
            cin = k == 3u && i + 3u < len ? 4u : 4u + k;            /* 4 continues, 5 / 6 / 7 end */
            pk[n] = (uint8_t)cin;
            pk[n + 1u] = msg[i];
            pk[n + 2u] = k > 1u ? msg[i + 1u] : 0;
            pk[n + 3u] = k > 2u ? msg[i + 2u] : 0;
            n += 4u;
            i += k;
            ev++;
            continue;
        }
        for (tries = 0;; tries++) {
            trs_feed(2);                                        /* ~0.5 ms of a busy jack (31250 baud: 1.5 bytes / poll) */
            if (drain)
                mi_r = mi_w;
            if (ep1_packet(pk, n))
                break;
            if (tries == 2000u)
                return 0;
        }
        n = 0;
    }
    return 1;
}

/* the frame usb.c handed to the main loop is msg's body (between F0 and F7); released after */
static int frame_is(const uint8_t *msg, uint32_t len)
{
    const uint8_t *f;
    uint32_t n;
    int ok = ota_frame_get(&f, &n) && n == len - 2u && !memcmp(f, msg + 1, n);
    ota_frame_done();
    return ok;
}

static void test_midi_in_quiet(void)
{
    static const uint8_t HS[10] = {0xF0, 0x00, 0x32, 0x45, 0x00, 0x00, 0x00, 0x40, 0x7F, 0xF7};   /* the handshake */
    static const uint8_t UPGRADE[6] = {0xF0, 0x22, 0x24, 0x35, 0x7F, 0xF7};
    static uint8_t resp[605];                                   /* a 512-byte read answer's size on the wire */
    uint32_t i, w;
    resp[0] = 0xF0;
    for (i = 1; i + 1u < sizeof resp; i++)
        resp[i] = (uint8_t)((i * 37u + i / 7u) & 0x7Fu);
    resp[sizeof resp - 1u] = 0xF7;
    usb.up = 1;
    usb.config = 1;
    mi_r = mi_w = 0;
    usb.ota_req = 0;

    /* the running firmware between sessions (the main loop drains): TRS and USB realtime inside the SysEx change nothing */
    CHECK(host_sysex(HS, sizeof HS, 1, 1) && frame_is(HS, sizeof HS), "running: the handshake with realtime around it");
    CHECK(host_sysex(UPGRADE, sizeof UPGRADE, 1, 1) && usb.ota_req, "running: UPGRADE with realtime around it");
    usb.ota_req = 0;
    CHECK(host_sysex(resp, sizeof resp, 5, 1) && frame_is(resp, sizeof resp), "running: a 605-byte answer, TRS + realtime");
    CHECK(um.msgs > 0u && !midi_in_overflow, "running: the TRS messages were queued");

    /* the old session: nobody drains, so TRS fills the ring and EP1 is NAKed; it stays so after the jack goes quiet */
    trs_second();                                               /* the host's 2 s after UPGRADE, the device's request */
    CHECK(!host_sysex(resp, sizeof resp, 0, 0), "undrained: TRS clock makes EP1 NAK the answer (the stall of #177)");
    for (i = 0; i < 1000u; i++)
        if (ep1_packet(ep1rx, 64))
            break;
    CHECK(i == 1000u, "undrained: still NAKed with the jack quiet (deaf until power-off)");
    ota_frame_done();
    usb.sx_on = 0;                                              /* (the half-sent frame: the host starts a new one) */

    /* midi_in_quiet (an update session, update mode): nothing is queued, the SysEx always gets through */
    midi_in_quiet();
    CHECK(mi_r == mi_w && !midi_in_overflow, "midi_in_quiet empties the ring");
    w = mi_w;
    trs_second();
    CHECK(host_sysex(HS, sizeof HS, 1, 0) && frame_is(HS, sizeof HS), "quiet: the handshake with TRS + realtime, undrained");
    for (i = 0; i < 20u; i++) {                                 /* the reads of step 1, a second of a busy jack before each */
        trs_second();
        CHECK(host_sysex(resp, sizeof resp, 3, 0) && frame_is(resp, sizeof resp), "quiet: answer %u arrives whole", i);
    }
    CHECK(mi_w == w && !midi_in_overflow, "quiet: nothing was queued, no overflow");
    midi_in_resume();
    CHECK(midi_enqueue(0xFu | 0xF8u << 8, 1u) == 1 && mi_w == w + 1u, "resumed: MIDI in is queued again");
    mi_r = mi_w;
    usb.up = 0;
    usb.config = 0;
}

/* Song Position (#870, clock_in.h) reaches the MIDI ring from USB (CIN 3, cable 0 or another; data bytes below 0x80) and
 * from the TRS jack, where it keeps no running status */
static void test_song_position(void)
{
    static const uint8_t pk[] = {0x03, 0xF2, 0, 0, 0x0F, 0xFB, 0, 0, 0x13, 0xF2, 5, 1, 0x03, 0xF2, 0x80, 0};
    mi_r = mi_w = 0;
    midi_in_resume();
    CHECK(ep1_packet(pk, sizeof pk) && mi_w == 3u, "Song Position: two of USB's three queued (a data byte of 0x80 is not)");
    CHECK(midi_in_q[0] == (0x03u | 0xF2u << 8) && midi_in_q[1] == (0x0Fu | 0xFBu << 8)
          && midi_in_q[2] == (0x03u | 0xF2u << 8 | 5u << 16 | 1u << 24), "Song Position: USB's as sent, on cable 0, Continue after");
    mi_r = mi_w = 0;
    um_byte(0xF2); um_byte(3); um_byte(2); um_byte(9);
    CHECK(mi_w == 1u && midi_in_q[0] == (0x03u | 0xF2u << 8 | 3u << 16 | 2u << 24), "Song Position: TRS's queued, no running status after");
    mi_r = mi_w = 0;
}

/* A nanoPAD2 pad through a USB MIDI host box into the TRS jack: a press (Note On) and, a while later, its release (Note
 * Off, velocity 64), with nothing between them. The DMA's count (HRXCNT) once missed a byte that was in the ring; read by
 * the count, the reader then stayed a byte behind, so each press completed only with its release's first byte and the
 * pad sounded when let go (the owner's 1.23.0 device check, 2026-11-20). Read by content, a missed count changes nothing */
static void trs_dma(const uint8_t *b, uint32_t n, uint32_t count)   /* n bytes into the ring at the DMA's cursor, `count` told */
{
    uint32_t i;
    for (i = 0; i < n; i++, trs_n++)
        um_ring[trs_n & (UM_RING - 1u)] = b[i];
    uart_midi_take(count);
}
static void test_trs_missed_count(void)
{
    static const uint8_t press[] = {0x90, 53, 106}, release[] = {0x80, 53, 64};
    uint32_t k, plays = 0, lets_go = 0, quiet = 0;
    mi_r = mi_w = 0;
    midi_in_resume();
    midi_in_overflow = 0;
    um.st = um.got = um.sysex = 0;
    for (k = 0; k < 30u; k++) {                                 /* (180 bytes: round the ring and past its wrap) */
        trs_dma(press, sizeof press, k ? 3u : 2u);              /* the first press's count misses a byte */
        plays += mi_w - mi_r == 1u && midi_in_q[mi_r % MQ] == (0x09u | 0x90u << 8 | 53u << 16 | 106u << 24);
        mi_r = mi_w;
        trs_dma(release, sizeof release, 3);
        lets_go += mi_w - mi_r == 1u && midi_in_q[mi_r % MQ] == (0x08u | 0x80u << 8 | 53u << 16 | 64u << 24);
        mi_r = mi_w;
        trs_dma(press, 0, 0);                                   /* (a poll with nothing new) */
        quiet += mi_w == mi_r;
    }
    CHECK(plays == 30u, "TRS pad: every press plays when pressed, though the count missed a byte (%u of 30)", plays);
    CHECK(lets_go == 30u, "TRS pad: every release lets go when released (%u of 30)", lets_go);
    CHECK(quiet == 30u, "TRS pad: a poll with nothing new reads nothing (%u of 30)", quiet);
    mi_r = mi_w = 0;
}
#endif
#if FELUCCA_OTA
/* #375: the FM-1 on a computer where no app reads its MIDI. Every unasked message for the editor (TRACK_NOW after a step
 * entered on the SEQ page, PARAM_NOW after a knob) goes through ota_wire_send from the main loop; once the 64-packet
 * ring is full, a send that waited 200 ms each time stalled the panel (7.4 s of keys_poll for a run of steps). The main
 * loop may wait at most DEAF_WAIT_MAX once for a host that takes nothing, then not at all until the host takes a packet;
 * a host that reads, however slowly, never loses a message. */
#define DEAF_WAIT_MAX 50u                                       /* ms: one send's longest wait (the fix's SX_WAIT_MS) */
static uint32_t timed_send(int *rc)                             /* one 48-byte message (16 packets); the ms it took */
{
    uint8_t msg[48];
    uint32_t i, t0 = fm1_ms;
    msg[0] = 0xF0;
    for (i = 1; i + 1u < sizeof msg; i++)
        msg[i] = (uint8_t)(i & 0x7Fu);
    msg[sizeof msg - 1u] = 0xF7;
    *rc = ota_wire_send(msg, sizeof msg);
    return fm1_ms - t0;
}

static void test_deaf_host(void)
{
    uint32_t i, ms, worst, bad;
    int rc;
    usb.up = 1;
    usb.config = 1;
    usb.suspended = 0;
    so_w = so_r = 0;
    mo_w = mo_r = 0;
    fm1_ms = 1000;

    /* a host that reads (a packet of 16 events every 1 ms, then every 20 ms): 200 messages, none refused */
    host_every = 1;
    for (i = 0, worst = 0, bad = 0; i < 200u; i++) {
        ms = timed_send(&rc);
        bad += rc != 0;
        worst = ms > worst ? ms : worst;
    }
    CHECK(bad == 0u, "reading host: %u of 200 messages refused", bad);
    CHECK(worst <= 1u, "reading host: a send waited %u ms", worst);
    host_every = 20;
    for (i = 0, worst = 0, bad = 0; i < 200u; i++) {
        ms = timed_send(&rc);
        bad += rc != 0;
        worst = ms > worst ? ms : worst;
    }
    CHECK(bad == 0u, "slow host (a packet every 20 ms): %u of 200 messages refused", bad);
    CHECK(worst <= 20u, "slow host: a send waited %u ms", worst);
    while (so_r != so_w)
        ep1_tx();

    /* a host that takes nothing: four messages fill the ring at once; the fifth waits at most DEAF_WAIT_MAX and is
     * refused, the next 30 (a run of steps entered by hand) are refused without waiting */
    host_every = 0;
    for (i = 0; i < 4u; i++) {
        ms = timed_send(&rc);
        CHECK(rc == 0 && ms == 0u, "deaf host: message %u fits in the ring (rc %d, %u ms)", i, rc, ms);
    }
    ms = timed_send(&rc);
    CHECK(rc != 0, "deaf host: the ring full, a send is refused");
    CHECK(ms > 0u && ms <= DEAF_WAIT_MAX + 1u, "deaf host: the first refused send waited %u ms (want 1..%u)", ms,
          DEAF_WAIT_MAX + 1u);
    for (i = 0, worst = 0, bad = 0; i < 30u; i++) {
        ms = timed_send(&rc);
        bad += rc == 0;
        worst += ms;
    }
    CHECK(bad == 0u, "deaf host: %u of the next 30 sends were taken", bad);
    CHECK(worst == 0u, "deaf host: the next 30 sends waited %u ms in all (want 0: the main loop goes on)", worst);

    /* the host takes one USB packet (16 events): a message fits again; the one after finds the ring full and waits
     * again (the host may be reading now), then gives up at once as before */
    ep1_tx();
    ms = timed_send(&rc);
    CHECK(rc == 0 && ms == 0u, "host back: a message fits in the room it made (rc %d, %u ms)", rc, ms);
    ms = timed_send(&rc);
    CHECK(rc != 0 && ms > 0u && ms <= DEAF_WAIT_MAX + 1u, "host back: the next send waits again (rc %d, %u ms)", rc, ms);
    ms = timed_send(&rc);
    CHECK(rc != 0 && ms == 0u, "host back, then deaf again: refused at once (rc %d, %u ms)", rc, ms);

    /* the host reads again (the ISR hands it packets between the main loop's sends too): nothing is refused */
    host_every = 1;
    for (i = 0, bad = 0; i < 50u; i++) {
        ota_idle();                                             /* a millisecond of the main loop's other work */
        timed_send(&rc);
        bad += rc != 0;
    }
    CHECK(bad == 0u, "host reads again: %u of 50 messages refused", bad);
    host_every = 0;
    so_w = so_r = 0;
    usb.up = 0;
    usb.config = 0;
}

/* #378: a refused send never leaves part of a message in the ring. A message that fits (at most SXQ packets) is queued
 * whole or not at all; a longer one streams, and when it is cut off, the next send puts the F7 it owes first */
static void test_cut_sysex(void)
{
    uint8_t big[3u * (SXQ + 6u)];                               /* 70 packets: longer than the ring */
    uint32_t i, w, ms;
    int rc;
    usb.up = 1;
    usb.config = 1;
    usb.suspended = 0;
    so_w = so_r = 0;
    mo_w = mo_r = 0;
    sx_deaf = 0;
    sx_cut = 0;
    host_every = 0;
    fm1_ms = 2000;

    /* the ring full, the host took 8 packets: a 16-packet message is refused and leaves nothing (it used to leave 8) */
    for (i = 0; i < 4u; i++)
        timed_send(&rc);
    so_r += 8u;
    w = so_w;
    ms = timed_send(&rc);
    CHECK(rc != 0 && so_w == w, "whole or nothing: room for 8, a 16-packet message is refused, %u packets queued (want 0)", so_w - w);
    CHECK(ms > 0u && ms <= DEAF_WAIT_MAX + 1u, "whole or nothing: the refused send waited %u ms (want 1..%u)", ms, DEAF_WAIT_MAX + 1u);
    so_r += 8u;                                                 /* room for 16: it goes whole */
    w = so_w;
    ms = timed_send(&rc);
    CHECK(rc == 0 && so_w - w == 16u && (sx_out_q[(so_w - 1u) % SXQ] & 15u) == 7u,
          "whole or nothing: room for 16, the message goes whole and ends the SysEx (rc %d, +%u, CIN %u)", rc, so_w - w,
          sx_out_q[(so_w - 1u) % SXQ] & 15u);

    /* a message longer than the ring, the host taking nothing: it fills the ring and is cut off without its F7 */
    so_w = so_r = 0;
    sx_deaf = 0;
    big[0] = 0xF0;
    for (i = 1; i + 1u < sizeof big; i++)
        big[i] = (uint8_t)(i & 0x7Fu);
    big[sizeof big - 1u] = 0xF7;
    rc = ota_wire_send(big, sizeof big);
    CHECK(rc != 0 && so_w - so_r == SXQ && (sx_out_q[(so_w - 1u) % SXQ] & 15u) == 4u,
          "a long message cut off: the ring full of it, the last packet a continuation (rc %d, %u queued, CIN %u)", rc, so_w - so_r,
          sx_out_q[(so_w - 1u) % SXQ] & 15u);
    /* the host takes a packet (16 events): the next send puts the owed F7 first; its own 16 packets find room for 15 and
     * wait, then give up whole */
    ep1_tx();
    w = so_w;
    ms = timed_send(&rc);
    CHECK(rc != 0 && so_w == w + 1u && sx_out_q[w % SXQ] == (0x05u | 0xF7u << 8),
          "cut off: the owed F7 goes first as its own packet (rc %d, +%u, packet %08x)", rc, so_w - w, sx_out_q[w % SXQ]);
    CHECK(!sx_cut, "cut off: the F7 is owed once");
    ep1_tx();                                                   /* room for 31: the next message goes whole after the F7 */
    w = so_w;
    ms = timed_send(&rc);
    CHECK(rc == 0 && so_w - w == 16u && (sx_out_q[w % SXQ] & 0xFF0Fu) == 0xF004u,
          "cut off: room again, the next message goes whole, starting with F0 (rc %d, +%u, packet %08x)", rc, so_w - w, sx_out_q[w % SXQ]);
    /* a cut-off message whose first packet never went out owes nothing */
    while (so_r != so_w)
        ep1_tx();
    so_r = so_w;
    sx_deaf = 0;
    for (i = 0; i < 4u; i++)
        timed_send(&rc);                                        /* full again */
    rc = ota_wire_send(big, sizeof big);
    CHECK(rc != 0 && !sx_cut, "a long message refused before its first packet owes no F7 (rc %d, cut %u)", rc, sx_cut);

    /* the host reading: a long message streams through whole */
    so_w = so_r = 0;
    sx_deaf = 0;
    host_every = 1;
    rc = ota_wire_send(big, sizeof big);
    CHECK(rc == 0 && !sx_cut, "reading host: a 70-packet message goes through (rc %d, cut %u)", rc, sx_cut);
    while (so_r != so_w)
        ep1_tx();
    host_every = 0;
    so_w = so_r = 0;
    sx_deaf = 0;
    usb.up = 0;
    usb.config = 0;
}

/* msg (F0 .. F7) as macOS's USB-MIDI driver sends it to the FM-1 (the rig, 1.34, DIAG 118's event counts): the SysEx in
 * pieces of 750 bytes after the F0 (125 sysex7 UMPs; the first piece also carries the F0, the last the F7), each piece in
 * 3-byte events (CIN 4, the message's last 5 / 6 / 7), the byte a piece leaves over (751 % 3) a single-byte event (CIN F).
 * 16 events to an EP1 packet, the main loop draining. The events sent in *events; 1 = all taken. */
static int mac_sysex(const uint8_t *msg, uint32_t len, uint32_t *events)
{
    static uint32_t ev[512];
    uint8_t pk[64];
    uint32_t i = 0, ne = 0, e, n, k, tries;
    while (i < len) {
        uint32_t end = i + (i == 0u ? 751u : 750u);
        if (end + 1u >= len)
            end = len;                                          /* (the F7 goes with the last data UMP) */
        while (i < end) {
            k = end - i >= 3u ? 3u : end - i;
            if (k < 3u && end < len) {                          /* left over at a piece's end: one byte per event */
                ev[ne++] = 0x0Fu | (uint32_t)msg[i] << 8;
                i++;
                continue;
            }
            ev[ne] = (i + k == len ? 4u + k : 4u) | (uint32_t)msg[i] << 8;
            ev[ne] |= k > 1u ? (uint32_t)msg[i + 1u] << 16 : 0u;
            ev[ne] |= k > 2u ? (uint32_t)msg[i + 2u] << 24 : 0u;
            ne++;
            i += k;
        }
    }
    *events = ne;
    for (e = 0; e < ne; e += 16u) {
        for (n = 0; n < 16u && e + n < ne; n++)
            memcpy(pk + 4u * n, &ev[e + n], 4);                 /* (little-endian, as the target and the host are) */
        for (tries = 0;; tries++) {
            mi_r = mi_w;
            if (ep1_packet(pk, 4u * n))
                break;
            if (tries == 2000u)
                return 0;
        }
    }
    return 1;
}

/* a long editor frame from a Mac arrives whole. The rig's numbers (1.34 #1578): 752 wire bytes (F0 + 750 + F7, no piece
 * cut) taken; 753 sent as 252 events (251 + the CIN F byte), 835 (PRESET_PUT of 176 values) as 279; the CIN F byte was
 * dropped, the frame one byte short and refused (S_RANGE), so no PRESET_PUT2 chunk of 629..700 bytes nor PRESET_PUT of 158..176
 * values got in. The largest frame usb.c takes is sx_frame's 848 bytes between F0 and F7; one more is not taken (sx_lost). */
static void test_mac_sysex(void)
{
    static const uint32_t LEN[] = {752u, 753u, 834u, 835u, 850u};  /* 834: a 700-byte PRESET_PUT2 chunk; 850: sx_frame full */
    static const uint32_t EVENTS[] = {251u, 252u, 279u, 279u, 284u};
    static uint8_t msg[851];
    const uint8_t *f;
    uint32_t t, i, ne, n, ev0, lost0;
    usb.up = 1;
    usb.config = 1;
    mi_r = mi_w = 0;
    for (t = 0; t < sizeof LEN / sizeof LEN[0]; t++) {
        msg[0] = 0xF0;
        for (i = 1; i + 1u < LEN[t]; i++)
            msg[i] = (uint8_t)((i * 29u + t) & 0x7Fu);
        msg[LEN[t] - 1u] = 0xF7;
        ev0 = lk.rx_events;
        CHECK(mac_sysex(msg, LEN[t], &ne) && ne == EVENTS[t] && lk.rx_events - ev0 == ne,
              "Mac SysEx: %u wire bytes as %u events (want %u, the rig's count)", LEN[t], ne, EVENTS[t]);
        CHECK(frame_is(msg, LEN[t]), "Mac SysEx: the %u-byte frame arrives whole, the CIN F byte in it", LEN[t]);
    }
    msg[0] = 0xF0;
    for (i = 1; i + 1u < sizeof msg; i++)
        msg[i] = (uint8_t)(i & 0x7Fu);
    msg[sizeof msg - 1u] = 0xF7;
    lost0 = lk.sx_lost;
    CHECK(mac_sysex(msg, sizeof msg, &ne) && lk.sx_lost == lost0 + 1u && !ota_frame_get(&f, &n),
          "Mac SysEx: 849 bytes between F0 and F7, one more than sx_frame holds, are not taken");
    mi_r = mi_w = 0;
    usb.up = 0;
    usb.config = 0;
}
#endif

/* ------------------------------------------------------------------ the stream --- */
/* Capture can run out of queued packets even when every TIMER5 entry gap is
 * below 1 ms: its ordinary 500 us deadline can skip an entry between two
 * uneven flash pauses. Exercise the real service and controller UnderRun bit
 * at every host-frame phase, independently of the PCM ring (silent packets). */
static void test_capture_flash_yield(void)
{
    sim_ep4_tokens = 1;
    for (uint32_t request = 0; request < 2; request++) {
        uint32_t affected = 0, lost_total = 0, counted_total = 0, worst = 0;
        for (uint32_t phase = 0; phase < 1000; phase++) {
            memset(&uac, 0, sizeof uac);
            usb.up = usb.config = uac.alt = 1;
            txcsr1_ep4 = 0;
            uint32_t at = 0, now = 0, next_token = 1000 + phase, previous = 0, lost = 0;
            uac_service();
            for (uint32_t i = 0; i < 500; i++) {
                int flash = i >= 200 && i < 300;
                now += flash ? (i & 1u ? 580u : 470u) : 100u;
                while (next_token <= now) {
                    if (txcsr1_ep4 & 1u) txcsr1_ep4 &= ~1u;
                    else { txcsr1_ep4 |= 4u; lost++; }
                    next_token += 1000;
                }
                if (request && flash) usb_poll_request(&at, now * FM1_TICKS_PER_US);
                if (usb_poll_due(&at, now * FM1_TICKS_PER_US)) {
                    uint32_t gap = now - previous;
                    if (gap > worst) worst = gap;
                    previous = now;
                    uac_service();
                }
            }
            affected += lost != 0;
            lost_total += lost;
            counted_total += uac.missed;
        }
        printf("  flash yield request %u: %u/1000 phases miss, %u lost IN requests, %u counted, longest poll gap %u us\n",
               request, affected, lost_total, counted_total, worst);
        if (request)
            CHECK(!affected && !lost_total && !counted_total && worst <= 580u,
                  "each flash yield services capture before its next 1 ms IN request");
        else
            CHECK(affected && lost_total && counted_total && worst > 1000u,
                  "fixture reproduces capture starvation without flash-yield request");
    }
    sim_ep4_tokens = txcsr1_ep4 = ep4_sent_n = 0;
    memset(&uac, 0, sizeof uac);
    usb.up = usb.config = 0;
}

static uint32_t rng = 12345u;
static uint32_t rnd(uint32_t n)
{
    rng = rng * 1664525u + 1013904223u;
    return (rng >> 8) % n;
}

/* fs: the I2S rate; host: frames per second the host takes (44100 nominal); tap_max_us: the render's tap comes up to
 * this long after the half started */
static void stream(double fs, double secs, uint32_t tap_max_us)
{
    double t_half = HALF_FRAMES / fs, t_pkt = 0.001;
    double next_half = 0.0137, next_tap = 1e9, next_pkt = 0.001;
    uint32_t produced = 0, expect = 0, got = 0, zeros = 0, bad = 0, settle_lo = 0xFFFFFFFFu, settle_hi = 0;
    uint32_t adj0_up = 0, adj0_down = 0;
    int32_t out[2u * HALF_FRAMES];
    double t_end = secs, t_settle = 1.0;
    int settled = 0;
    memset(&uac, 0, sizeof uac);
    ua_w = ua_r = 0;
    usb.up = 1;
    usb.config = 1;
    usb_uac_on = 1;
    uac_ep4_reset();
    uac_stream(1);
    txcsr1_ep4 = 0;
    for (;;) {
        double t = next_half < next_tap ? next_half : next_tap;
        if (next_pkt < t)
            t = next_pkt;
        if (t > t_end)
            break;
        if (!settled && t >= t_settle) {
            settled = 1;
            adj0_up = uac.adj_up;
            adj0_down = uac.adj_down;
        }
        if (t == next_pkt) {                                    /* the host took the last packet: the next is queued */
            uint32_t i, n, primed = uac.go;                     /* (not primed: a silence packet, not from the ring) */
            ep4_sent_n = 0;
            uac_service();
            n = ep4_sent_n / 4u;
            CHECK(n >= 43u && n <= 46u, "packet of %u frames", n);
            for (i = 0; i < n; i++) {
                uint32_t v = ep4_sent[i], l = v & 0xFFFFu, r = v >> 16, f = l | r << 15;
                if (!v && !primed)
                    continue;
                if (!v) {
                    if (got)
                        bad++;                                  /* silence after the stream began: a gap */
                    else
                        zeros++;
                    continue;
                }
                if (f != expect + 1u && bad < 10u)
                    printf("  at %.3f s: frame %u after %u\n", t, f, expect);
                if (f != expect + 1u)
                    bad++;
                expect = f;
                got++;
            }
            next_pkt += t_pkt * (1.0 + rnd(5) * 1e-5 - 2e-5);   /* -20 .. +20 ppm on a ms */
            if (settled) {
                if (uac.fill_min < settle_lo)
                    settle_lo = uac.fill_min;
                if (uac.fill_min > settle_hi)
                    settle_hi = uac.fill_min;
            }
        } else if (t == next_half) {                            /* a half starts: the fill is sampled */
            uac_render_start();
            next_tap = t + (100 + rnd(tap_max_us - 100)) * 1e-6;
            next_half += t_half;
        } else {                                                /* ... the render ends: its frames go to the ring */
            uint32_t i;
            for (i = 0; i < HALF_FRAMES; i++) {
                uint32_t f = uac.feed ? ++produced : 0u;        /* frame numbers as L (15 bit) | R (15 bit), 24-bit words */
                out[2u * i] = (int32_t)((f & 0x7FFFu) << UAC_IN_SHIFT);
                out[2u * i + 1u] = (int32_t)(((f >> 15) & 0x7FFFu) << UAC_IN_SHIFT);
            }
            uac_tap(out, HALF_FRAMES);
            next_tap = 1e9;
        }
    }
    {
        int32_t net = (int32_t)(uac.adj_up - adj0_up) - (int32_t)(uac.adj_down - adj0_down);
        double want = (fs - 44100.0) * (secs - t_settle);
        uint32_t left = ua_w - ua_r;
        printf("  fs %.0f, tap <= %u us: %u frames, %u packets, adj +%u -%u (net %d, drift %.0f), fill %u..%u after 1 s, "
               "underruns %u overruns %u\n",
               fs, tap_max_us, got, uac.pkts, uac.adj_up, uac.adj_down, net, want, settle_lo, settle_hi,
               uac.underruns, uac.overruns);
        CHECK(bad == 0u, "fs %.0f: %u frames out of order / lost / repeated", fs, bad);
        CHECK(uac.underruns == 0u && uac.overruns == 0u, "fs %.0f: underruns %u overruns %u", fs, uac.underruns,
              uac.overruns);
        CHECK(expect + left == produced, "fs %.0f: last frame %u + %u in the ring != %u produced", fs, expect, left,
              produced);
        CHECK(zeros == UA_PRIME, "fs %.0f: %u silent frames from the ring ahead of the music (prime %u)", fs, zeros,
              UA_PRIME);
        CHECK(settle_lo >= 46u, "fs %.0f: the fill fell to %u (a packet must stay in hand)", fs, settle_lo);
        CHECK(settle_lo + 8u >= UA_LO && settle_hi <= UA_HI + 8u, "fs %.0f: fill %u..%u outside %u..%u", fs, settle_lo,
              settle_hi, UA_LO, UA_HI);
        CHECK(net > want - 60.0 && net < want + 60.0, "fs %.0f: net adjustments %d, drift %.0f frames", fs, net, want);
    }
    uac_stream(0);
}
#endif

int main(int argc, char **argv)
{
    if (argc > 1 && !strcmp(argv[1], "dump")) {                 /* the MIDI-only descriptors (or a UAC=0 build's) */
        const uint8_t *d;
        uint16_t l, i;
#if FELUCCA_UAC
        usb_uac_on = argc > 2 && !strcmp(argv[2], "audio");   /* dump audio: the descriptors the app presents */
#endif
        get_desc(0x0100, &d, &l);
        for (i = 0; i < l; i++)
            printf("%02X", d[i]);
        printf("\n");
        get_desc(0x0200, &d, &l);
        for (i = 0; i < l; i++)
            printf("%02X", d[i]);
        printf("\n");
        return 0;
    }
#if FELUCCA_UAC && !FELUCCA_UAC_48K
    if (argc > 1 && !strcmp(argv[1], "trace")) {                /* the enumeration's SIE writes and EP0 packets */
        trace = stdout;
        enum_script();
        return 0;
    }
#endif
#if !FELUCCA_UAC || FELUCCA_UAC_48K
    printf("usb_test needs FELUCCA_UAC=1 FELUCCA_UAC_48K=0\n");
    return 2;
#else
    test_descriptors();
    test_return_driver();
    test_capture_flash_yield();
    test_power();
    test_ep0();
    test_sie_stops();
#if USB_LOG
    test_usb_log();
#endif
#if FELUCCA_OTA
    test_midi_in_quiet();
    test_sysex_burst();
    test_song_position();
    test_trs_missed_count();
    test_deaf_host();
    test_cut_sysex();
    test_mac_sysex();
#endif
    stream(44118.0, 60.0, 2600u);                               /* the FM-1: 18 frames a second too many */
    stream(44082.0, 60.0, 2600u);                               /* the other way */
    stream(44100.0, 60.0, 2600u);
    stream(44160.0, 60.0, 2600u);                               /* 1360 ppm both ways: far beyond a crystal */
    stream(44040.0, 60.0, 2600u);
    stream(44118.0, 60.0, 300u);                                /* light renders: the tap right after the start */
    stream(44118.0, 60.0, 2900u);                               /* a render that takes the whole half */
    stream(44082.0, 60.0, 2900u);
    if (fails) {
        printf("usb_test: %d failures\n", fails);
        return 1;
    }
    printf("usb_test: ok\n");
    return 0;
#endif
}
