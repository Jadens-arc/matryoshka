/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 Leo Kuroshita (@kurogedelic), Hügelton Instruments
 * Modified for Modular-1 (morgulbrut) and Matryoshka (glvno). */
/* Boot and main loop, reduced from Felucca's: WDT, boot-loop guard, fatal vectors, then LCD, input (TIMER5
 * IRQ, 10 kHz), audio (ALNK0 IRQ), USB. Kept so the device can always be re-flashed: the OTA command, answered from a
 * second before any patch loads; the boot-loop guard (one failed boot -> safe mode with the fallback patch, two -> update
 * mode); OCT- + OCT+ held at power-on and MENU > UPDATE MODE -> update mode (USB + OTA only); the audio overload guard
 * (audio.c) keeps the main loop alive. The chip's mask-ROM mode only by its explicit SysEx (chip_boot). */
extern uint32_t _data_start[], _data_end[], _data_load[], _bss_start[], _bss_end[];
extern uint32_t _pool_start[], _pool_end[], _rt_start[], _rt_end[], _rt_load[], _c1_start[], _c1_end[], _c1_load[];
extern uint32_t _ft_start[], _ft_end[], _ft_load[];


/* Diagnostics for the device bring-up (#140), read with tools/m1_link.py diag: what the last run left behind. When the main
 * loop has not passed for DIAG_STALL_MS, TIMER5 samples where the CPU was (the interrupted pc and its rets) every
 * DIAG_EVERY_MS until the watchdog resets the chip. The record and the crash record (fm1_irq.h) survive the reset in
 * .noinit; the boot copies both and the reset cause into diag_prev and starts a new record. */
#define DIAG_MAGIC 0x44494147u                  /* "DIAG" */
#define DIAG_STALL_MS 1500u
#define DIAG_EVERY_MS 250u
#define DIAG_SAMPLES 24u
typedef struct { uint32_t magic, stall_ms, n, pc[DIAG_SAMPLES], rets[DIAG_SAMPLES]; } diag_t;
diag_t diag __attribute__((section(".noinit")));        /* (not static: see fm1_crash) */
static volatile uint32_t diag_alive, diag_armed;      /* fm1_ms of the main loop's last pass; set once the loop runs */
static struct { uint32_t p3, src, wdt; diag_t stall; fm1_crash_t crash; } diag_prev;   /* (m1_link.py diag reads it as u32s) */

/* #273: the SRAM below the RAM region (app.ld .lowram: the reverb and chorus lines) and the two stacks. The boot proves
 * .lowram word by word (two patterns, then zero) and paints both stacks with STACK_PAINT (on the stack it runs on, only
 * below its own frame); DIAG page 124 (tools/m1_link.py mem) reports the proof and how deep each stack has gone since boot.
 * The emulator reads the same paint (tools/emu/src/machine.rs PAINT). */
extern uint32_t _lr_start[], _lr_end[], _lr_limit[];
extern char _ustack_top[];
#define STACK_PAINT 0x5AC3A55Cu
#define LOWRAM_PAT 0xA5A55A5Au
static uint8_t lowram_state;                    /* 1: every word of .lowram took and gave back both patterns; 2: one did not */

static void lowram_prove(void)
{
    volatile uint32_t *d;
    uint32_t bad = 0;
    for (d = _lr_start; d < _lr_end; d++)
        *d = (uint32_t)(uintptr_t)d ^ LOWRAM_PAT;
    for (d = _lr_start; d < _lr_end; d++) {
        bad |= *d ^ ((uint32_t)(uintptr_t)d ^ LOWRAM_PAT);
        *d = ~((uint32_t)(uintptr_t)d ^ LOWRAM_PAT);
    }
    for (d = _lr_start; d < _lr_end; d++) {
        bad |= *d ^ ~((uint32_t)(uintptr_t)d ^ LOWRAM_PAT);
        *d = 0;
    }
    lowram_state = bad ? 2u : 1u;
}

static void stack_paint(char *lo, char *top)
{
    volatile uint32_t here = 0, *d, *end = (uint32_t *)top;
    if ((char *)&here >= lo && (char *)&here < top)
        end = (uint32_t *)&here - 64;           /* the stack this runs on: this frame and 256 B under it stay */
    for (d = (uint32_t *)lo; d < end; d++)
        *d = STACK_PAINT;
}

static uint32_t stack_deepest(char *lo, char *top)     /* the most bytes the stack has held since boot */
{
    const volatile uint32_t *d = (const uint32_t *)lo;
    while ((char *)d < top && *d == STACK_PAINT)
        d++;
    return (uint32_t)(top - (char *)d);
}

/* #271: the second core (hal/fm1_cpu1.h, X0X's). Started at power-on before the audio and the timers, the only start that
 * works on the device (X0X's, Melodee's and Felucca's finding), and after the boot guard's update-mode check: not in update
 * mode, not after a failed boot, not when barred (fm1_c1_bar in .noinit: one core until power-off), not when the stock
 * supply setup failed (hal/fm1_power.h, #735: Melodee's rule). It renders the odd
 * parts of each poly segment (engine.c render_split, from the audio interrupt). Every C1_TEST_MS the main loop also
 * hands it the self-test (c1_sum: SIN_T read from the flash, the seed from the mailbox, the
 * answer written to RAM) and checks the answer against its own. A wrong answer, a job it refuses (a misread check
 * word) or one not back in 8 ms holds it for good and bars it: one core until power-off (Melodee's fallback, the owner's
 * ruling of 2026-11-04). Update mode and the chip's boot mode hold it first; fm1_reboot and fm1_enter_update hold it too
 * (fm1_sys.h). DIAG page 114 (tools/m1_link.py cores) reports it, page 113 arms one wrong check word (the fallback's
 * test); MENU > INFO > PROCESSOR says 2 CORES or 1 CORE (ui.c cores_up). */
#define C1_TEST_MS 100u
static uint32_t c1_test_ms = C1_TEST_MS;        /* DIAG 108 (a stress test, until 109 or a restart): every 1 ms, and the
                                                 * hand-off's race window widened to 100 us (fm1_c1_race_ticks) */
#define C1_WRONG 4u                             /* fm1_c1_gave_up: its answer was wrong (1 refused a job, 2 late, 3 barred) */
enum { C1_TRIED, C1_SKIP_UPDATE, C1_SKIP_FAILED, C1_SKIP_POWER };
static volatile uint32_t c1_out;                /* the self-test's answer, written by core 1 */
static uint32_t c1_pass, c1_fail, c1_wait_max, c1_last;
static uint32_t c1_bad_xor, c1_bad_seed, c1_bad_out;   /* the wrong answer of the last failed self-test (DIAG page 115) */
static uint8_t c1_skip, c1_inject;

static uint32_t c1_sum(uint32_t seed)           /* both cores run this: 256 words of SIN_T (from the flash) into a hash */
{
    uint32_t i, h = seed ^ 0x811C9DC5u, at = seed & 768u;
    for (i = 0; i < 256u; i++)
        h = (h ^ (uint32_t)SIN_T[at + i]) * 0x01000193u;
    return h;
}

static void c1_job(uint32_t seed)               /* (runs on core 1) */
{
    c1_out = c1_sum(seed);
}

static void c1_test(int irqs)                   /* irqs: the interrupts are on (the main loop; not at boot) */
{
    uint32_t seed, want, t0, dt, k = 0;
    int rc, w;
    if (!fm1_c1_on)
        return;
    seed = fm1_ticks();
    want = c1_sum(seed);
    c1_out = ~want;
    t0 = fm1_ticks();
    /* the hand-off with the interrupts off: the audio interrupt hands core 1 its lane jobs too (modular.c eng_lane_run).
     * Coming between this job's words and its number, it saw nothing outstanding, handed its own job over under the
     * same number, and this test's job never ran: a wrong answer, and core 1 given up for nothing (the rig, 2026-11-06).
     * Once the number is out, the interrupt waits for this job first (fm1_cpu1_busy), so the wait below keeps them on. */
    if (irqs)
        k = fm1__lock();
    rc = c1_inject ? fm1_cpu1_run_mischecked(c1_job, seed) : fm1_cpu1_run(c1_job, seed);
    if (irqs)
        fm1__unlock(k);
    c1_inject = 0;
    w = rc ? fm1_cpu1_wait() : 0;
    dt = fm1_ticks() - t0;
    if (!rc)
        return;
    if (w != 0) {                               /* refused or late: held and barred (fm1_cpu1_wait) */
        c1_fail++;
        return;
    }
    if (c1_out != want) {
        c1_bad_xor = c1_out ^ want;             /* (~0: the answer was never written, the job never ran) */
        c1_bad_seed = seed;
        c1_bad_out = c1_out;
        fm1_cpu1_hold();
        fm1_cpu1_bar();
        fm1_c1_gave_up = C1_WRONG;
        c1_fail++;
        return;
    }
    c1_pass++;
    if (dt > c1_wait_max)
        c1_wait_max = dt;
}

static void c1_boot(int update)                 /* fm1_main, before the audio and the timers */
{
    int locked;
    if (update || bootguard.failed) {
        c1_skip = update ? C1_SKIP_UPDATE : C1_SKIP_FAILED;
        return;
    }
    if (fm1_power_state != FM1_POWER_OK) {      /* the supply setup failed: one core, the registers as it left them (#735) */
        c1_skip = C1_SKIP_POWER;
        return;
    }
    locked = fm1_guard_top_locked();            /* (not yet at boot: left so) */
    if (locked)
        fm1_guard_unlock_top();                 /* its entry word is in the protected top of RAM */
    fm1_guard_pc_open();                        /* it starts in the chip's ROM */
    (void)fm1_cpu1_start();
    fm1_guard_enable(FM1_GUARD_PC);
    if (locked)
        fm1_guard_lock_top();
    c1_test(0);
    cores_up = fm1_c1_on ? 2u : 1u;
}

static void c1_poll(void)                       /* the main loop */
{
    uint8_t up;
    if (fm1_ms - c1_last >= c1_test_ms) {
        c1_last = fm1_ms;
        c1_test(1);
    }
    up = fm1_c1_on ? 2u : 1u;
    if (up != cores_up) {
        cores_up = up;
        menu_value_draw(MR_CORES);
    }
}

/* #729: TIMER5's longest wait between two entries (TIMER4 ticks) since DIAG page 130 was read, and the fm1_ms it ended
 * at. TIMER5 nests in the audio interrupt, so only the interrupts off (or its own long run) hold it back, and with it
 * the 2 kHz USB service that queues each USB audio packet */
static volatile uint32_t t5_gap_max, t5_gap_at;
#include "usb_poll_clock.h"
static volatile uint32_t usb_at;                /* TIMER5 owns it except the IRQ-off flash-step request */
static void usb_poll_after_flash(void)
{
    usb_poll_request(&usb_at, fm1_ticks());
}
/* TIMER5's parts (DIAG page 177, m1_link.py t5): the interrupts, the LED and key scan's ticks, the 2 kHz USB / MIDI polls
 * and their ticks, the split pulses' ends in TIMER2 and their ticks (#803), since the page was last read. In NOINIT (the
 * page clears them; the first read is not meaningful) */
static uint32_t __attribute__((section(".noinit"))) t5p_n, t5p_scan, t5p_un, t5p_usb, t5p_bn, t5p_b;
void fm1_timer5_irq(uint32_t *f)                /* f: the saved r0..r3, reti, rets, psr (fm1_isr.S) */
{
    static uint32_t last, acc, next;
    uint32_t t0 = fm1_ticks(), t1;
    fm1_timer5_ack();
    fm1_input_tick();
    t1 = fm1_ticks() - t0;
    t5p_n++;
    t5p_scan += t1;
    if (t0 - last > t5_gap_max) {
        t5_gap_max = t0 - last;
        t5_gap_at = fm1_ms;
    }
    acc += t0 - last;                           /* milliseconds from the 24 MHz TIMER4 */
    last = t0;
    while (acc >= 1000u * FM1_TICKS_PER_US) {
        acc -= 1000u * FM1_TICKS_PER_US;
        fm1_ms++;
    }
    if (diag_armed && fm1_ms - diag_alive > DIAG_STALL_MS && (int32_t)(fm1_ms - next) >= 0 && diag.n < DIAG_SAMPLES) {
        if (!diag.n)
            diag.stall_ms = diag_alive;
        diag.pc[diag.n] = f[4];
        diag.rets[diag.n] = f[5];
        diag.n++;
        next = fm1_ms + DIAG_EVERY_MS;
    }
    if (usb_poll_due(&usb_at, t0)) {
        t1 = fm1_ticks();
        clk_out_poll(t0);                       /* MIDI clock out: the ticks due now to the USB ring (clock_out.h) */
        usb_poll();                             /* 2 kHz: all USB SIE traffic lives here */
        uart_midi_poll();                       /* the TRS jack's DMA ring (128 bytes = 41 ms) */
        t5p_un++;
        t5p_usb += fm1_ticks() - t1;
    }
    bt_t5(t0);                                  /* (blk_time.h: its time, read only) */
}
extern void isr_timer5(void);
void fm1_timer2_irq(void)                       /* a split dim pulse's end (fm1_input.h, #803): the same priority as TIMER5 */
{
    uint32_t t0 = fm1_ticks();
    fm1_timer2_stop();
    fm1_input_tick_end();
    t5p_bn++;
    t5p_b += fm1_ticks() - t0;
}
extern void isr_timer2(void);

static void hexs(char *b, uint32_t v)
{
    uint32_t i;
    for (i = 0; i < 8u; i++)
        b[i] = "0123456789ABCDEF"[(v >> (28u - 4u * i)) & 15u];
    b[8] = 0;
}

static void fm1_fault(const fm1_crash_t *c)
{
    char b[12];
    uint32_t t0;
    if (fm1_c1_on)
        fm1_cpu1_bar();                         /* a crash beside the second core: one core until power-off (X0X's, #271) */
    fm1_audio_stop();
    lcd_service = lcd_yield = 0;                  /* a fault screen must not resume input or engine work */
    lcd_wake_now();
    lcd_fill(0, 0, 240, 240, 0xF800u);
    text5x7(8, 8, "CRASH", 3, C_FG, 0xF800u);
    hexs(b, c->vec);
    text5x7(10, 50, b, 2, C_FG, 0xF800u);
    hexs(b, c->pc);
    text5x7(10, 70, b, 2, C_FG, 0xF800u);
    hexs(b, c->emu);
    text5x7(10, 90, b, 2, C_FG, 0xF800u);
    t0 = fm1_ticks();
    while ((uint32_t)(fm1_ticks() - t0) < 4000u * 1000u * FM1_TICKS_PER_US)
        ;
    fm1_reboot();
}

/* proto.c hooks */
static int m1_flash_ok(void) { return flash_ok; }
static int m1_editor_ignore(void) { return cfg.editor_ignore; }   /* proto.c INFO: GLO > SYSTEM > EDITOR at IGNORE (#702) */
static int m1_midi_out(void) { return cfg.midi_out; }   /* proto.c INFO: MENU > MIDI OUT (sandbox mode needs it) */
static void m1_send(const uint8_t *f, uint32_t n) { (void)ota_wire_send(f, n); }
static void pal_cancel(void);                   /* palette.c (#1196): a waiting switch dropped, no entry playing */
static void pal_bank_changed(void);             /* palette.c: the bank changed, the entries' MISSING states again */
static uint32_t pal_diag(uint8_t *out);         /* palette.c: DIAG page 202, the last switch */
static uint8_t cur_from_editor;                 /* the running patch came from the editor (COMMIT, Live): in no slot; a
                                                 * palette hold-save stores it into a free slot first (palette.c pal_save) */
/* a patch into the engine, the audio stopped (eng_run 0) and left stopped: m1_apply's, and the palette's switch, whose
 * audio interrupt stopped the engine at the bar and fades the new patch in (palette.c pal_switch_poll) */
static int m1_engine_load(const uint8_t *patch, uint32_t len)
{
    int rc;
    eng_run = 0;                                /* the ISR renders silence while the patch is replaced */
    __asm__ volatile("" ::: "memory");          /* (volatile alone does not keep the engine's writes after it: #78) */
    rc = eng_load(patch, len);
    load_err = -rc;
    eng_us_max = 0;
    eng_overload_clear();                       /* a new patch: an overload is forgotten */
    __asm__ volatile("" ::: "memory");
    return rc;
}
static int m1_apply(const uint8_t *patch, uint32_t len)
{
    int rc;
    pal_cancel();                               /* (bank_buf may be the caller's; a palette switch waits no more) */
    rc = m1_engine_load(patch, len);
    eng_run = 1;                                /* a voice that did not load renders silence by itself */
    sel = 0;
    patch_label = "FROM EDITOR";
    cur_from_editor = 1;
    leds_avail();                               /* the patch buttons it uses */
    ui_full = 1;                                /* not drawn here: the pages come from m1_cur, which the caller sets after this
                                                 * (m1_set_current); drawn now, the old patch's rows met the new engine (#140) */
    return rc;
}
static uint32_t batt_us;                        /* the last battery read's time, us (batt_poll) */
/* the DIAG command (proto.c): page 0 the reset cause and the crash record, pages 1.. the stall record, 32 bytes a page;
 * page 127 the CPU now: % of the half buffer, the longest audio ISR (us) since the last read of this page (then reset),
 * the half buffer's budget (us), the overload mute, the halves rendered, the battery read's time (us, batt_poll) and its
 * smoothed reading (0..1023, 0 = none yet), then voices shed since the last patch load;
 * pages 125, 126 the USB audio stream (usb.c uac, FELUCCA_UAC; m1_link.py uac), 8 words each:
 *   125: flags (bit 0 presented, 1 alt 1 set by the host, 2 the host reads, 3 primed, 4 configured), streams started,
 *        packets, frames in them, SET_CUR requests, bus resets, last fill_min, USB frame number
 *   126: underruns, overruns, missed IN tokens, stalls, adj_up, adj_down, fill_lo (min of fill_min since the stream
 *        started, 0xFFFFFFFF: none yet), fill_hi
 * pages 40..103 the USB setup log's ring (usb.c ul_ring, #535; m1_link.py usblog), two 16-byte entries a page, entry k
 * in slot k % USB_LOG_N; page 104 its state (entries added, the one-shot capture's first entry, the mode | USB_LOG_N << 8 |
 * the entry size << 24, fm1_ms now, bus resets, suspends, SETUPs, configured | suspended << 1 | up << 2 | the address
 * << 8 | SIE restarts << 16), page 105 its counters (unknown requests, stalls answered, STALL handshakes sent, of those
 * with a SETUP waiting, SetupEnd, status stages completed, OUT data stages, SIE timeouts); reading page 106 starts a
 * one-shot capture (the next USB_LOG_N entries are kept), page 107 goes back to the newest entries; both answer as 104;
 * page 116 MIDI clock out (clock_out.h, #473): ticks sent, ticks dropped, bytes waiting, USB MIDI ring fill, CLOCK OUT,
 * TRANSPORT OUT (#596; MIDI OUT before), clock in drives, the transport runs;
 * page 119 the overload guard (audio.c, #458): halves rendered, halves over 85 %, late halves (the hardware played them
 * before their render ended), then since the last read of this page the longest run of halves over 85 %, the longest
 * gap between two audio ISRs (us) and the shortest ISR (us), then parts shed since the last patch load and the guard's
 * mean ISR time (us);
 * page 131 the CPU clock and the rails, read only (#735, hal/fm1_clock.h): PLL2_CON1, CLK_CON2, the rail registers
 * (CON9 | CON6 << 8 | CON5 << 16 | CON0 << 24), TIMER4 ticks for 16384 and 49152 dependent adds, then the stock supply
 * setup at boot (hal/fm1_power.h fm1_power_report: 0 not run (update mode), 1 set and checked, 2 failed | the step it
 * stopped at << 8 | P33 timeouts << 16) and the rail registers as the boot loader left them (fm1_power_before) ;
 * pages 132..139 what an audio block's time is made of (#802, #803; blk_time.h; m1_link.py blocktime), read only. Page
 * 132 takes the window since its last read (and starts the next); 133..138 report that window, 139 measures the
 * interrupts' entry and exit:
 *   132: halves counted, halves with the engine stopped, the window (ms), jobs the second core took, the awake parts of
 *        the segments handed over on core 0's lane and on core 1's, hand-offs not taken, flags (bit 0 two cores, 1 the
 *        split off, 2 USB audio feeding, 3 the window full, bits 8..15 the most jobs in one block, 16..31 waits that
 *        gave the second core up)
 *   133..137: four spans each (blk_time.h BT_ENTRY .. BT_C1_IDLE, in that order), each the mean per half and the most
 *        in one half, in ns
 *   138: a job's hand-off (core 0 starting it to the second core starting it), mean and most, ns; TIMER5's interrupt
 *        (its C body), mean and most, ns; its interrupts nested in the audio ISR and outside it; the second core's job,
 *        mean and most, ns
 *   139: (core 0 reads TIMER4 back to back for 5 ms, the interrupts on: the main loop stops that long) the reads, the
 *        shortest step between two (ns), the steps longer than 1 us with no audio ISR in them (TIMER5's interrupts),
 *        their total (ns), TIMER5's C bodies over the same time (ns) and their count, the audio ISRs that fell in it, the
 *        longest of those steps (ns);
 * pages 144..176 each module's time a half buffer (#802; modular.c mt_sum; m1_link.py modtime), read only:
 *   144: starts a window (clears the sums) when none runs, else ends it; answers the halves counted, the patch's
 *        modules, 1 while a window runs
 *   145..176: four modules each (page 145 modules 0..3): the mean time a half of its copies on core 0's lane and on
 *        core 1's, ns, over the last window;
 * page 177 TIMER5's parts since its last read (#803; m1_link.py t5), read only, then cleared: its interrupts, the LED and
 * key scan's ticks (TIMER4), the USB / MIDI polls and their ticks, the split pulses' ends' ticks (TIMER2's interrupts),
 * the dim pulses (fm1_in_stat dim_n, since boot) and their total width (ticks, since boot), the split pulses' ends */
static void settings_store(void);
static bt_acc_t bt_last BT_POOL;                        /* the window DIAG page 132 took (pages 133..138 report it) */
static uint32_t bt_t5_in_n0 BT_POOL, bt_t5_out_n0 BT_POOL;      /* TIMER5's counts when the running window began */

static uint32_t bt_ns(uint32_t sum, uint32_t n)        /* ticks (24 MHz) in total over n, in ns each */
{
    return n ? (uint32_t)((uint64_t)sum * 125u / (3u * (uint64_t)n)) : 0u;
}

static void bt_take(void)                       /* DIAG 132: the running window into bt_last, and a new one */
{
    uint32_t in, out, i, k = fm1__lock();
    bt_last = bt;
    in = bt_t5_in_n;
    out = bt_t5_out_n;
    for (i = 0; i < sizeof bt / 4u; i++)
        ((uint32_t *)&bt)[i] = 0;
    fm1__unlock(k);
    bt_last.t5_in = in - bt_t5_in_n0;
    bt_last.t5_out = out - bt_t5_out_n0;
    bt_t5_in_n0 = in;
    bt_t5_out_n0 = out;
    bt.ms0 = fm1_ms;
}

static void bt_spin(uint32_t *v)                /* DIAG 139: TIMER4 back to back for 5 ms, the interrupts on */
{
    uint32_t t0 = fm1_ticks(), prev = t0, t, d, h = eng_halves, b0 = bt_t5_out_ticks, n0 = bt_t5_out_n, b1, n1;
    uint32_t reads = 0, dmin = 0xFFFFFFFFu, nint = 0, sint = 0, dmax = 0, naud = 0;
    do {
        t = fm1_ticks();
        d = t - prev;
        prev = t;
        reads++;
        if (d > FM1_TICKS_PER_US) {
            if (eng_halves != h) {              /* the audio ISR (and what nested in it): not counted */
                h = eng_halves;
                naud++;
            } else {
                nint++;
                sint += d;
                if (d > dmax)
                    dmax = d;
            }
        } else if (d < dmin)
            dmin = d;
    } while (t - t0 < 5000u * FM1_TICKS_PER_US);
    b1 = bt_t5_out_ticks;
    n1 = bt_t5_out_n;
    v[0] = reads;
    v[1] = bt_ns(dmin, 1u);
    v[2] = nint;
    v[3] = bt_ns(sint, 1u);
    v[4] = bt_ns(b1 - b0, 1u);
    v[5] = n1 - n0;
    v[6] = naud;
    v[7] = bt_ns(dmax, 1u);
}

static uint32_t cin_log_diag(uint32_t page, uint8_t *out);   /* clock_in.h: the MIDI clock-in log (#870) */
typedef char ld_n[sizeof ld_t / sizeof ld_t[0] == LM_N ? 1 : -1];   /* (modular.c's marks: one per engine.c LM_*) */
static __attribute__((noinline)) uint32_t m1_diag(uint32_t page, uint8_t *out)   /* (not inlined: off m1_handle's frame, #1452) */
{
    const uint8_t *b = (const uint8_t *)&diag_prev;
    uint32_t i, off = page * 32u, n = sizeof diag_prev > off ? sizeof diag_prev - off : 0u;
    if (page == 200u || page == 201u) {         /* #1196: the palette switch's fades off (200: the hard cut, for measuring)
                                                 * or on (201), taken only in the device test mode (audio.c pal_fade.h);
                                                 * out: the fades off now, the test mode */
        pal_fade_off = (uint8_t)(page == 200u && test_input_recent());
        out[0] = pal_fade_off;
        out[1] = (uint8_t)(test_input_recent() != 0);
        return 2;
    }
    if (page == 202u)                           /* #1196: the last palette switch (palette.c pal_diag) */
        return pal_diag(out);
    if (page == 203u) {                         /* #1552: the last patch load's phases (engine.c LM_*, modular.c ld_t), us
                                                 * each as u16 (tools/m1_link.py loadtime) */
        for (i = 0; i + 1u < LM_N; i++) {
            uint32_t us = (ld_t[i + 1u] - ld_t[i]) / FM1_TICKS_PER_US;
            us = us > 65535u ? 65535u : us;
            out[2u * i] = (uint8_t)us;
            out[2u * i + 1u] = (uint8_t)(us >> 8);
        }
        return 2u * (LM_N - 1u);
    }
    if (page == 100u || page == 101u)           /* #1170: USB audio at a fixed level (100) or at MASTER's (101), taken only
                                                 * in the device test mode (audio.c usb_fixed) */
        return usb_fixed_diag(page, test_input_recent(), out);
    if (page >= 145u && page <= 147u)           /* #870: the MIDI clock-in log (clock_in.h, tools/m1_link.py midilog) */
        return cin_log_diag(page, out);
#if M1_BENCH
    if (page >= BENCH_PAGE && page <= BENCH_PAGE + BENCH_K)   /* #950: the CPU benchmark (bench.c bench_diag) */
        return bench_diag(page, out);
#endif
#if FELUCCA_UAC
    if (page == 125u || page == 126u) {
        uint32_t v[8];
        if (page == 125u) {
            v[0] = (uint32_t)usb_uac_on | (uint32_t)(uac.alt != 0) << 1 | (uint32_t)uac.flowing << 2 |
                   (uint32_t)uac.go << 3 | (uint32_t)(usb.config != 0) << 4;
            v[1] = uac.starts;
            v[2] = uac.pkts;
            v[3] = uac.frames;
            v[4] = uac.rate_sets;
            v[5] = usb.resets;
            v[6] = uac.fill_min;
            v[7] = usb.frame;
        } else {
            v[0] = uac.underruns;
            v[1] = uac.overruns;
            v[2] = uac.missed;
            v[3] = uac.stalls;
            v[4] = uac.adj_up;
            v[5] = uac.adj_down;
            v[6] = uac.fill_lo;
            v[7] = uac.fill_hi;
        }
        for (i = 0; i < sizeof v; i++)
            out[i] = (uint8_t)(v[i / 4u] >> (8u * (i % 4u)));
        return sizeof v;
    }
#endif
#if USB_LOG
    if (page >= 40u && page < 40u + USB_LOG_N / 2u) {    /* #535: the USB setup log's ring, two 16-byte entries a page */
        const uint8_t *e = (const uint8_t *)&ul_ring[2u * (page - 40u)];
        for (i = 0; i < 32u; i++)
            out[i] = e[i];
        return 32u;
    }
    if (page >= 104u && page <= 107u) {         /* #535: the USB setup log's state (106 arms a one-shot capture, 107 wraps) */
        uint32_t v[8];
        if (page == 106u || page == 107u) {
            fm1_irq_off();
            if (page == 106u)
                usb_log_arm();
            else
                usb_log_wrap();
            fm1_irq_on();
        }
        if (page == 105u) {
            v[0] = ul.unknown;
            v[1] = ul.stalls;
            v[2] = ul.stall_sent;
            v[3] = ul.stall_setup;
            v[4] = ul.setup_end;
            v[5] = ul.status;
            v[6] = ul.out_data;
            v[7] = ul.sie_timeouts;
        } else {
            v[0] = ul.n;
            v[1] = ul.base;
            v[2] = (uint32_t)ul.oneshot | USB_LOG_N << 8 | (uint32_t)sizeof(usb_ev_t) << 24;
            v[3] = fm1_ms;
            v[4] = usb.resets;
            v[5] = usb.suspends;
            v[6] = usb.setups;
            v[7] = (uint32_t)(usb.config != 0) | (uint32_t)usb.suspended << 1 | (uint32_t)usb.up << 2 |
                   (uint32_t)ul.addr << 8 | (uint32_t)usb.retries << 16;
        }
        for (i = 0; i < sizeof v; i++)
            out[i] = (uint8_t)(v[i / 4u] >> (8u * (i % 4u)));
        return sizeof v;
    }
#endif
    if (page == 116u) {                         /* #473: MIDI clock out (clock_out.h), since boot: ticks sent, ticks dropped
                                                 * (the host stopped reading), the bytes waiting for their time, the MIDI
                                                 * packets waiting in the USB ring, CLOCK OUT, TRANSPORT OUT (#596), MIDI
                                                 * clock in drives */
        uint32_t v[8];
        v[0] = co_sent;
        v[1] = co_dropped;
        v[2] = co_w - co_r;
        v[3] = mo_w - mo_r;
        v[4] = cfg.clock_out;
        v[5] = cfg.transport_out;
        v[6] = (uint32_t)eng_clock_is_external();
        v[7] = (uint32_t)eng_transport_running();
        for (i = 0; i < sizeof v; i++)
            out[i] = (uint8_t)(v[i / 4u] >> (8u * (i % 4u)));
        return sizeof v;
    }
    if (page == 117u || page == 118u) {         /* #486: the editor link's counters (usb.c lk), since boot */
        uint32_t v[8];
        if (page == 118u) {                     /* in */
            v[0] = usb.rx_pkts;
            v[1] = lk.rx_events;
            v[2] = lk.sx_frames;
            v[3] = lk.sx_broken;
            v[4] = lk.sx_orphan;
            v[5] = lk.sx_lost;
            v[6] = lk.ed_frames;
            v[7] = lk.up_frames;
        } else {                                /* out, and the bus */
            v[0] = lk.tx_msgs;
            v[1] = lk.tx_nohost;
            v[2] = lk.tx_noroom;
            v[3] = usb.tx_pkts;
            v[4] = usb.resets;
            v[5] = usb.suspends;
            v[6] = usb.frame_stalls;
            v[7] = (uint32_t)usb.suspended | (uint32_t)(usb.config != 0) << 1 | (so_w - so_r) << 8;
        }
        for (i = 0; i < sizeof v; i++)
            out[i] = (uint8_t)(v[i / 4u] >> (8u * (i % 4u)));
        return sizeof v;
    }
    if (page == 108u || page == 109u) {         /* #271: the self-test stress on (108) / off (109); reads as 114 */
        c1_test_ms = page == 108u ? 1u : C1_TEST_MS;
        fm1_c1_race_ticks = page == 108u ? 100u * FM1_TICKS_PER_US : 0u;
        page = 114u;
    }
    if (page == 115u) {                         /* #271: the last failed self-test: its answer XOR the right one (all ones:
                                                 * never written), the seed, the answer */
        uint32_t v[3];
        v[0] = c1_bad_xor;
        v[1] = c1_bad_seed;
        v[2] = c1_bad_out;
        for (i = 0; i < sizeof v; i++)
            out[i] = (uint8_t)(v[i / 4u] >> (8u * (i % 4u)));
        return sizeof v;
    }
    if (page >= 110u && page <= 114u) {         /* #271: the second core (113 first arms one wrong check word: the fallback;
                                                 * 110 / 111 turn the render's split off / on, 112 reads) */
        uint32_t v[8];
        if (page == 113u)
            c1_inject = 1;
        if (page == 110u || page == 111u)
            lanes_off = page == 110u;
        v[0] = (uint32_t)fm1_c1_on | (uint32_t)fm1_c1_gave_up << 8 |
               (uint32_t)(fm1_c1_bar.magic == FM1_C1_BAR_MAGIC && fm1_c1_bar.barred == 1u) << 16 | (uint32_t)c1_skip << 24 |
               (uint32_t)lanes_off << 31;
        v[1] = fm1_c1_trace;
        v[2] = c1_pass;
        v[3] = c1_fail;
        v[4] = fm1_c1_mb.bad;
        v[5] = fm1_cpu1_stack_used();
        v[6] = c1_wait_max / FM1_TICKS_PER_US;
        v[7] = fm1_c1_mb.done;
        c1_wait_max = 0;
        for (i = 0; i < sizeof v; i++)
            out[i] = (uint8_t)(v[i / 4u] >> (8u * (i % 4u)));
        return sizeof v;
    }
    if (page == 124u) {                         /* #273: .lowram and the stacks */
        uint32_t v[8];
        v[0] = lowram_state;
        v[1] = (uint32_t)((uintptr_t)_lr_end - (uintptr_t)_lr_start);
        v[2] = (uint32_t)((uintptr_t)_lr_limit - (uintptr_t)_lr_end);
        v[3] = (uint32_t)(_ustack_top - _ustack_lo);
        v[4] = stack_deepest(_ustack_lo, _ustack_top);
        v[5] = (uint32_t)(_sstack_top - _sstack_lo);
        v[6] = stack_deepest(_sstack_lo, _sstack_top);
        v[7] = (uint32_t)((uintptr_t)_c1_ustack - (uintptr_t)_pool_end);   /* the pool left free (up to core 1's stacks, #271) */
        for (i = 0; i < sizeof v; i++)
            out[i] = (uint8_t)(v[i / 4u] >> (8u * (i % 4u)));
        return sizeof v;
    }
    if (page >= 120u && page <= 123u)                    /* the draw times (ui.c ui_time_diag) */
        return ui_time_diag(page, out);
    if (page == 119u) {                         /* the overload guard's view (audio.c), the run, gap and min since the last read */
        uint32_t v[8];
        v[0] = eng_halves;
        v[1] = ovl_hot;
        v[2] = ovl_late;
        v[3] = ovl_run_max;
        v[4] = ovl_gap_max;
        v[5] = ovl_us_min;
        v[6] = eng_shed_count;
        v[7] = ovl_guard_mean(&ovl_g) / FM1_TICKS_PER_US;
        ovl_run_max = 0;
        ovl_gap_max = 0;
        ovl_us_min = 0xFFFFFFFFu;
        for (i = 0; i < sizeof v; i++)
            out[i] = (uint8_t)(v[i / 4u] >> (8u * (i % 4u)));
        return sizeof v;
    }
    if (page == 128u || page == 129u) {         /* #656: the store's flash writes (storage_hw.c st_stat: erases, programs, the
                                                 * longest stretch with the interrupts off, the longest erase and program, the
                                                 * steps the interrupts ran in, writes without steps, suspends not taken; us);
                                                 * 129 first writes the settings record (a test: it does not wait for silence
                                                 * as D-921's does) */
        uint32_t v[8];
        if (page == 129u)
            settings_store();
        v[0] = st_stat.erases;
        v[1] = st_stat.progs;
        v[2] = st_stat.off_max;
        v[3] = st_stat.erase_max;
        v[4] = st_stat.prog_max;
        v[5] = st_stat.steps;
        v[6] = st_stat.unserved;
        v[7] = st_stat.sus_fail;
        for (i = 0; i < sizeof v; i++)
            out[i] = (uint8_t)(v[i / 4u] >> (8u * (i % 4u)));
        return sizeof v;
    }
    if (page == 131u) {                         /* #735: the clock and the rails, read only (hal/fm1_clock.h fm1_clock_probe) */
        uint32_t v[8];
        fm1_clock_probe(v);
        v[6] = fm1_power_report();
        v[7] = fm1_power_before;
        for (i = 0; i < sizeof v; i++)
            out[i] = (uint8_t)(v[i / 4u] >> (8u * (i % 4u)));
        return sizeof v;
    }
    if (page == 130u) {                         /* #729: what held the interrupts off since this page was last read (zeroed
                                                 * by the read): TIMER5's longest wait between two entries (us) and the
                                                 * fm1_ms it ended at; the store's longest read window and write step with
                                                 * the interrupts off (us, storage_hw.c st_off) and the fm1_ms each ended
                                                 * at; the fm1_ms the last store write ended; fm1_ms now */
        uint32_t v[8];
        fm1_irq_off();
        v[0] = t5_gap_max / FM1_TICKS_PER_US;
        v[1] = t5_gap_at;
        v[2] = st_off.rd_max / FM1_TICKS_PER_US;
        v[3] = st_off.rd_at;
        v[4] = st_off.step_max / FM1_TICKS_PER_US;
        v[5] = st_off.step_at;
        v[6] = st_off.wr_end;
        v[7] = fm1_ms;
        t5_gap_max = 0;
        st_off.rd_max = st_off.step_max = 0;
        fm1_irq_on();
        for (i = 0; i < sizeof v; i++)
            out[i] = (uint8_t)(v[i / 4u] >> (8u * (i % 4u)));
        return sizeof v;
    }
    if (page == 177u) {                         /* #803: TIMER5's parts */
        uint32_t v[8];
        fm1_irq_off();
        v[0] = t5p_n;
        v[1] = t5p_scan;
        v[2] = t5p_un;
        v[3] = t5p_usb;
        v[4] = t5p_b;
        v[5] = fm1_in_stat.dim_n;
        v[6] = fm1_in_stat.dim_sum;
        v[7] = t5p_bn;
        t5p_n = t5p_scan = t5p_un = t5p_usb = t5p_bn = t5p_b = 0;
        fm1_irq_on();
        for (i = 0; i < sizeof v; i++)
            out[i] = (uint8_t)(v[i / 4u] >> (8u * (i % 4u)));
        return sizeof v;
    }
    if (page >= 144u && page <= 176u) {         /* #802: each module's time a half (modular.c mt_sum) */
        uint32_t v[8], k;
        if (page == 144u) {
            if (!mt_on) {
                for (k = 0; k < MT_MODULES; k++)
                    mt_sum[0][k] = mt_sum[1][k] = 0;
                mt_blocks = 0;
            }
            mt_on = (uint8_t)!mt_on;
            v[0] = mt_blocks;
            v[1] = E.nmod;
            v[2] = mt_on;
            v[3] = v[4] = v[5] = v[6] = v[7] = 0;
        } else
            for (k = 0; k < 4u; k++) {
                uint32_t q = 4u * (page - 145u) + k;
                v[2u * k] = mt_on ? 0u : bt_ns(mt_sum[0][q], mt_blocks);
                v[2u * k + 1u] = mt_on ? 0u : bt_ns(mt_sum[1][q], mt_blocks);
            }
        for (i = 0; i < sizeof v; i++)
            out[i] = (uint8_t)(v[i / 4u] >> (8u * (i % 4u)));
        return sizeof v;
    }
    if (page >= 132u && page <= 139u) {         /* #802, #803: the block's time (blk_time.h) */
        uint32_t v[8], k;
        const bt_acc_t *w = &bt_last;
        if (page == 132u) {
            uint32_t ms = fm1_ms;
            bt_take();
            v[0] = w->blocks;
            v[1] = w->stopped;
            v[2] = ms - w->ms0;
            v[3] = w->jobs;
            v[4] = w->parts[0];
            v[5] = w->parts[1];
            v[6] = w->refused;
            v[7] = (uint32_t)fm1_c1_on | (uint32_t)lanes_off << 1 | (uint32_t)(w->blocks >= BT_BLOCKS_MAX) << 3 |
                   (w->jobs_max > 255u ? 255u : w->jobs_max) << 8 | (w->gave_up > 65535u ? 65535u : w->gave_up) << 16;
#if FELUCCA_UAC
            v[7] |= (uint32_t)uac.feed << 2;
#endif
        } else if (page <= 137u) {
            for (k = 0; k < 4u; k++) {
                uint32_t q = 4u * (page - 133u) + k;
                v[2u * k] = q < BT_N ? bt_ns(w->sum[q], w->blocks) : 0u;
                v[2u * k + 1u] = q < BT_N ? bt_ns(w->max[q], 1u) : 0u;
            }
        } else if (page == 138u) {
            v[0] = bt_ns(w->lat_sum, w->jobs);
            v[1] = bt_ns(w->lat_max, 1u);
            v[2] = bt_ns(w->sum[BT_T5_IN] + w->sum[BT_T5_OUT], w->t5_in + w->t5_out);
            v[3] = bt_ns(w->t5_max, 1u);
            v[4] = w->t5_in;
            v[5] = w->t5_out;
            v[6] = bt_ns(w->sum[BT_C1_BUSY], w->jobs);
            v[7] = bt_ns(w->job_max, 1u);
        } else
            bt_spin(v);
        for (i = 0; i < sizeof v; i++)
            out[i] = (uint8_t)(v[i / 4u] >> (8u * (i % 4u)));
        return sizeof v;
    }
#if FELUCCA_UAC_RETURN
    if (page == 143u) {                       /* USB return: stream flags, positions, losses, fill servo, level (bits 0..7)
                                               * and the MASTER the last mix applied (bits 8.., Q12, D-930), epoch */
        uint32_t v[8], key=fm1__lock();
        v[0]=(uint32_t)ur_alt | (uint32_t)ur_playing<<8;
        v[1]=ur_w; v[2]=ur_r; v[3]=ur_underruns; v[4]=ur_overruns;
        v[5]=(uint32_t)ur_fill_q8; v[6]=di_level | ur_master<<8; v[7]=ur_epoch;
        fm1__unlock(key);
        for (i=0;i<sizeof v;i++) out[i]=(uint8_t)(v[i/4]>>(8*(i%4)));
        return sizeof v;
    }
#endif
    if (page == 127u) {
        uint32_t v[8];
        v[0] = cpu_pct;
        v[1] = diag_us_peak > eng_us_max ? diag_us_peak : eng_us_max;
        v[2] = 2902u;
        v[3] = eng_overload;
        v[4] = eng_halves;
        v[5] = batt_us;
        v[6] = (uint32_t)batt_raw();
        v[7] = eng_shed_count;
        diag_us_peak = 0;
        for (i = 0; i < sizeof v; i++)
            out[i] = (uint8_t)(v[i / 4u] >> (8u * (i % 4u)));
        return sizeof v;
    }
    n = n > 32u ? 32u : n;
    for (i = 0; i < n; i++)
        out[i] = b[off + i];
    return n;
}
/* the editor's TRANSPORT command (PLAY) */
static void m1_transport(int run)
{
    eng_transport(run);
    leds_play();
    ui_dirty = ui_dirty ? ui_dirty : 1;
}

/* The bank (slotstore.c) is the only patch list: 60 slots (64 while the pattern store is off: bank_slots, slotstore.c
 * pt_claim), filled with the factory patches (presets.h) on the first boot and by FACTORY RESET. PRESET steps through the
 * occupied slots, MIDI program change n loads slot n, SAVE writes the running patch (edits included) back into its slot
 * and the panel settings into the settings record, which the next boot reads (the slot it opens, the octave, the menu,
 * the mixer). cur_preset is the slot the running patch came from. */
static uint32_t popcount64(uint64_t v)
{
    uint32_t n = 0;
    for (; v; v &= v - 1u)
        n++;
    return n;
}
static int slot_used(uint32_t s) { return s < bank_slots && (bank_mask >> s & 1u); }
/* slot s holds neither a patch nor a stored sample's piece (D-1601) */
static int slot_free(uint32_t s) { return s < bank_slots && !((bank_mask | smp_mask) >> s & 1u); }

/* the settings record: version, slot, octave + 8, LED mode, knob accel (bit 0; bit 1: the quick start off, D-247: a record
 * from before reads as on, and an older firmware reads the accel as before; bits 2..3: OUTPUT, #612: 0 STEREO, 1 MONO, 2
 * MONO L, a record from before reads as STEREO; bit 4: EDITOR, #702: 0 ALLOW, 1 IGNORE, a record from before reads as
 * ALLOW; bits 5..7 unused: a development build wrote USB LEVEL there, #600, never released, and they are not read), the
 * global tempo's low byte (byte 5,
 * D-907; was CPU in the bar), clock in (bit 0; bit 1: CLOCK OUT off, #473, read alike; bit 2: 3.5MM OUT off, #631, a
 * record from before reads as ON; bit 3: TRANSPORT OUT off, bit 4: TRANSPORT IN off, #596, read alike), TEMPO, the time
 * signature (bits 2..5, #1011) and the tempo's bit 8 (byte 7,
 * tempo_glo.h; was program change),
 * MIDI channel, MIDI out, the bank's format, the selected module, REC's count-in (byte 12, #414: a record without
 * it, SET_MIN bytes, reads as OFF), the last processed factory set (bytes 13..15, #441: a
 * record without them reads as unknown). The version stays 1, so an older firmware reads the longer record too; it
 * must stay at most 16 bytes: firmware up to 1.6 reads it into a buffer of 12 + 4 bytes without a bound */
#define SET_VERSION 1u
#define SET_MIN 12u
#define SET_LEN 16u
/* Last processed patch format (settings byte 10) and factory set (bytes 13..15).
 * A change adds the factory names new to the bank, gives an untouched released factory copy today's patch (bank_upgrade.h)
 * and migrates user assembly presets; it never rewrites a slot a user changed. */
static uint8_t bank_fmt;
static uint32_t bank_set;
static void settings_pack(uint8_t *d)
{
    d[0] = SET_VERSION;
    d[1] = (uint8_t)cur_preset;
    d[2] = (uint8_t)(octave + 8);
    d[3] = cfg.leds;
    d[4] = (uint8_t)(cfg.accel | (cfg.quick ? 0u : 2u) | (uint8_t)(out_mono << 2) | (cfg.editor_ignore ? 16u : 0u));   /* (bits 2..3: OUTPUT, #612; bit 4: EDITOR, #702) */
    d[6] = (uint8_t)(co_set_byte(cfg.clock_in, cfg.clock_out, cfg.transport_in, cfg.transport_out) | (out_off ? 4u : 0u));
                                                /* (bits 1, 3, 4: CLOCK OUT, TRANSPORT OUT, TRANSPORT IN off, #473, #596:
                                                 * clock_out.h; bit 2: 3.5MM OUT off, #631) */
    gt_pack(d);                                 /* bytes 5 and 7: the global tempo and TEMPO (D-907) */
    d[8] = cfg.ch;
    d[9] = cfg.midi_out;                        /* (was the mixer's level before #60: values over 1 read as on) */
    d[10] = bank_fmt;
    d[11] = (uint8_t)sel;
    d[12] = cfg.count_in;
    d[13] = (uint8_t)bank_set;
    d[14] = (uint8_t)(bank_set >> 8);
    d[15] = (uint8_t)(bank_set >> 16);
}
static int settings_unpack(const uint8_t *d, uint32_t len, uint32_t *slot, uint32_t *module)
{
    if (len < SET_MIN || d[0] != SET_VERSION)
        return -1;
    *slot = d[1];
    octave = clampi((int32_t)d[2] - 8, -3, 3);
    cfg.leds = d[3] > 2u ? 2u : d[3];
    cfg.accel = d[4] & 1u;
    cfg.quick = !(d[4] & 2u);
    out_mono = (uint8_t)(d[4] >> 2 & 3u);       /* (a record from before reads as STEREO) */
    if (out_mono > 2u)
        out_mono = 0;
    cfg.editor_ignore = (uint8_t)(d[4] >> 4 & 1u);  /* (a record from before reads as ALLOW) */
    cfg.clock_in = d[6] & 1u;
    cfg.clock_out = co_set_clock_out(d[6]);     /* (a record from before reads as ON) */
    cfg.transport_out = co_set_transport_out(d[6]);   /* (#596: a record from before reads as ON) */
    cfg.transport_in = co_set_transport_in(d[6]);
    out_off = (uint8_t)(d[6] >> 2 & 1u);        /* (a record from before reads as ON) */
    gt_unpack(d, len);                          /* bytes 5 and 7 (CPU in the bar and program change before): the global tempo */
    cfg.ch = d[8] > 16u ? 0u : d[8];
    cfg.midi_out = d[9] == 0u ? 0u : 1u;
    bank_fmt = d[10];
    *module = d[11];
    cfg.count_in = len > 12u ? (d[12] > 2u ? 2u : d[12]) : 0u;
    bank_set = len > 15u ? (uint32_t)d[13] | (uint32_t)d[14] << 8 | (uint32_t)d[15] << 16 : 0u;
    return 0;
}

#include "settings_ext.h"                       /* the settings record's extension: the master EQ (#1107) */

/* a store write: the sound goes on (storage_hw.c st_op runs the flash's erases and programs in steps the audio
 * interrupt renders between, #656). The settings record takes its extension along */
static int store_write(uint32_t id, const char *name, const uint8_t *p, uint32_t len)
{
    uint8_t ext[SET_EXT_LEN];
    if (!flash_ok)
        return -1;
    if (id != SL_SETTINGS)
        return sl_write(id, name, p, len);
    settings_ext_pack(ext);
    return sl_write_ext(id, name, p, len, ext, SET_EXT_LEN);
}

/* the settings record alone, now (panel.c: HOME + SAVE on the quick start turns it off for good, D-247; the global
 * tempo 5 s after its last change, D-907) */
static void settings_store(void)
{
    uint8_t set[SET_LEN];
    settings_pack(set);
    (void)store_write(SL_SETTINGS, 0, set, SET_LEN);
}

/* MASTER_EQ (proto.c, #1107): empty reads; LOW, MID, HIGH (half decibels, two's complement, +-MEQ_GAIN_MAX) and MID FREQ
 * (an index under MEQ_FREQS) set the master EQ at once, kept 5 s later without SAVE as from the menu (tempo_glo.h
 * gt_changed). Reply: status (0 ok, 1 out of range or a wrong length: nothing set), then the four as they are */
static int m1_master_eq(const uint8_t *p, uint32_t n, uint8_t *out)
{
    out[0] = 0;
    if (n) {
        int32_t a = (int8_t)p[0], b = (int8_t)p[1], c = (int8_t)p[2];
        if (n != MEQ_BYTES || a < -MEQ_GAIN_MAX || a > MEQ_GAIN_MAX || b < -MEQ_GAIN_MAX || b > MEQ_GAIN_MAX || c < -MEQ_GAIN_MAX
            || c > MEQ_GAIN_MAX || p[3] >= MEQ_FREQS) {
            out[0] = 1;
        } else {
            meq_unpack(p);
            gt_changed(fm1_ms);
            if (!ui_dirty)
                ui_dirty = 1;
        }
    }
    meq_pack(out + 1);
    return 1 + (int)MEQ_BYTES;
}

static uint8_t patches_up;                      /* patch_boot has run (host_poll may reload the current patch) */

/* (boot_safe, safe mode, is factory.c's: the help text is not read in it, D-1466) */
#include "device_settings.c"

/* Read only the settings header before USB attaches. No bank migration,
 * writes or erases here; update mode skips this path altogether. */
static void device_identity_boot(void)
{
    sl_hdr_t h; uint32_t seq=0;
    uint8_t data[16];
    for (uint32_t i=0;i<16;i++) di_serial[i]=fl_uid[i];
    if (flash_ok) for (uint32_t i=0;i<SL_NSEC;i++) {
        uint32_t a=sl_sector_addr(i);
        if (!st_read(a,&h,sizeof h) && h.magic==SL_MAGIC && h.id==SL_SETTINGS && h.seq>=seq && di_record_valid((const uint8_t *)h.name) &&
            h.len>=SET_MIN && h.len<=SET_LEN && !st_read(a+SL_PAYLOAD,data,h.len) && m1_crc16(data,h.len)==h.crc) {
            seq=h.seq;
            /* A newer legacy record clears older metadata, too. */
            for (uint32_t k=0;k<17;k++) di_name[k]=0;
            di_level=50;
            (void)di_unpack((const uint8_t *)h.name);
        }
    }
    di_usb_commit();
    di_usb_snapshot();
}

/* TEMPO from the editor (proto.c, D-907): meter the time signature's index (#1011), METER_N from an editor without it */
static void m1_tempo(uint32_t patch, uint32_t bpm, uint32_t meter)
{
    gt_set(patch, bpm, fm1_ms);
    if (meter < METER_N)
        gt_set_meter(meter, fm1_ms);
    if (!ui_dirty)
        ui_dirty = 1;
}

static char label_buf[M1_NAME + 1];              /* the running patch's name (its slot's) */

/* SAVE, the editor's STORE: the running patch into its slot, its patterns 2..64 into the pattern store first (patlink.c
 * pl_commit, #1202), then the entries no patch links any more go (pl_gc). 0 saved; 1 saved with some pattern left in the
 * patch (the store full: STORE_FULL), 2 saved as it was before the patterns went (the patch could not take the links:
 * PATCH FULL); -1 / -2 not saved */
static int m1_store(const uint8_t *patch, uint32_t len)
{
    uint8_t set[SET_LEN];
    char name[M1_NAME + 1];
    uint32_t i;
    const char *src = label_buf[0] ? label_buf : patch_label ? patch_label : "PATCH";
    int rc;
    (void)patch;
    (void)len;
    if (!flash_ok || !m1_cur_len || cur_preset >= M1_SLOTS)
        return -1;
    for (i = 0; i <= M1_NAME; i++)               /* the slot keeps its name; a patch from the editor or the fallback brings its own */
        name[i] = 0;
    for (i = 0; i < M1_NAME && src[i]; i++)
        name[i] = src[i];
    rc = pl_commit(name, cur_preset);
    if (store_write(cur_preset, name, m1_cur, m1_cur_len))
        return -2;
    pl_gc();
    settings_pack(set);
    if (store_write(SL_SETTINGS, 0, set, SET_LEN))
        return -2;
    gt_due = 0;                                  /* (the global tempo is in it) */
    for (i = 0; i < M1_NAME; i++)
        label_buf[i] = name[i];
    label_buf[M1_NAME] = 0;
    patch_label = label_buf;
    m1_edited = 0;
    cur_from_editor = 0;                         /* (in a slot now) */
    m1_slot_now(cur_preset, label_buf);
    pal_bank_changed();                          /* (the palette's entries of this slot: its length, its name) */
    return rc == -2 ? 1 : rc == -3 ? 2 : 0;
}

/* proto.c (#1199): an edit the patch had no room for was refused */
static void m1_patch_full(void) { ui_msg("PATCH FULL", 1500); }
/* patlink.c: the running patch's name, which its stored patterns are named after */
static const char *m1_patch_name(void) { return label_buf[0] ? label_buf : patch_label ? patch_label : "PATCH"; }

static void fallback_boot(void);

/* a slot's patch as read (preset_load), a factory patch unpacked (factory_write); between them a preset load's glides
 * (#1545: m1_glide_area, engine.c eng_preset_begin) or a rebuilt FX drawer's patch waiting for its switch (drw_buf) */
static uint8_t bank_buf[M1_PATCH_MAX] __attribute__((aligned(4))) ENG_POOL;
_Static_assert(ENG_GLIDE_BYTES <= M1_PATCH_MAX, "a preset load's glides fit in bank_buf");
static void drw_unwait(void);
/* bank_buf for a use of its own: a preset load gliding in it ends first, its rows at their new values (#1545), and a
 * rebuilt drawer waiting in it for its switch is dropped, the patch playing on as it was (drw_unwait) */
static void bank_claim(void)
{
    eng_preset_snap();
    drw_unwait();
}

#include "fm1_save.h"                               /* SAVE keeps changed devices as presets (Q13, Q12); a factory slot's presets */

/* slot n into the engine; an empty slot or one that does not load (or past M1_PATCH_MAX: m1_set_current, #1134): the
 * fallback patch. A factory slot (fm1_save.h fs_factory) plays the user presets that took the place of the factory presets
 * its devices name (fs_shadows, D-1693: what SAVE kept there), their saved patterns too (dp_pointers_apply); that is the
 * slot as it loads, no edit. 0 = the slot's patch runs */
static int preset_load(uint32_t n)
{
    uint32_t len = 0, shadow = 0, k;
    char slot_name[M1_NAME + 1];
    m1_slot_back();                             /* (a mode 1 SLOT_GET's borrow ends first: a program change meanwhile) */
    bank_claim();
    if (slot_used(n) && !sl_read(n, bank_buf, &len, slot_name))
        shadow = fs_slot_presets(bank_buf, &len, slot_name, sl_buf);
    if (!slot_used(n) || !len || m1_apply(bank_buf, len) || m1_set_current(bank_buf, len)) {
        fallback_boot();
        cur_preset = n < bank_slots ? n : 0u;
        return -1;
    }
    cur_preset = n;
    cur_from_editor = 0;
    put(label_buf, slot_name)[0] = 0;
    patch_label = label_buf;
    if (shadow) {
        pages_ensure();
        for (k = 0; k < 32u; k++)
            if ((shadow >> k & 1u) && pages_dev_of(k) < pg_ndev)
                dp_pointers_apply(pages_dev_of(k));
        m1_edited = 0;
    }
    screen_patch();                             /* (while PRESET's last name shows: in place, #170) */
    if (patches_up) {
        m1_slot_now(n, label_buf);                  /* the editor follows the slot (#65) */
        m1_arms_now(mset_none());                   /* (a patch loads wired: #191) */
    }
    return 0;
}

#include "live.c"                                   /* the editor's Live: PRESET and program change wait (#185); sandbox mode */
#include "palette.c"                                /* the palette (#1196): switch at the bar line, save to a position */

/* ---- the FX drawer rebuild's switch (Q1b, #1544, drawer.c): bank_buf holds the rebuilt patch with the preset's values;
 * it becomes the running patch as a palette switch does (pal_fade.h: 10 ms out ending on the bar line while the transport
 * runs, at once (5 ms) while it is stopped, 2.9 ms in), but in place: m1_cur takes it as an edit (the slot, the label and
 * the page focus stay, m1_edited), its links' patterns again from the store, then drw_commit names the device's preset.
 * A rebuild is a preset load that uses the palette's fades, not the glide (#1545): it owns bank_buf from drw_buf to its
 * switch, a preset load's glides there end first (bank_claim), and none starts while it waits (m1_glide_area). Every
 * other claimer of bank_buf drops it first (bank_claim: drw_unwait); SAVE and a mode 1 SLOT_GET leave bank_buf to it, as
 * to a waiting palette switch */
static uint32_t drw_len ENG_POOL;                   /* a rebuilt patch of drw_len bytes waits in bank_buf, 0 none */
static uint8_t *drw_buf(uint32_t *cap)
{
    bank_claim();                                   /* (a preset load's glides end, an earlier rebuild waits no more) */
    pal_cancel();                                   /* (a palette switch waiting in bank_buf is called off) */
    *cap = M1_PATCH_MAX;
    return bank_buf;
}
static void drw_switch(uint32_t len)
{
    int32_t bar = eng_run ? eng_next_bar(PAL_LEAD_SAMPLES) : -1;
    drw_len = len;
    if (eng_run || pal_fade_st)
        pal_fade_arm(bar);                          /* (armed already: the earlier bar line stays) */
}
/* the waiting rebuild dropped: the old patch comes back up (it was never unloaded) unless a palette switch has the fade */
static void drw_unwait(void)
{
    if (!drw_len)
        return;
    drw_len = 0;
    if (pal_next == PAL_NONE)
        pal_fade_cancel();
}
/* the main loop, beside pal_switch_poll: the engine stopped on the bar (or at once): the rebuilt patch loads */
static void drw_poll(void)
{
    uint64_t priv = pl_priv;
    uint32_t len = drw_len;
    int rc, faded;
    if (!len)
        return;
    if (pal_next != PAL_NONE) {                     /* (a palette switch asked for since: it has bank_buf) */
        drw_len = 0;
        return;
    }
    if (!pal_fade_stopped() && (eng_run || pal_fade_st))
        return;
    drw_len = 0;
    faded = pal_fade_stopped();
    rc = m1_engine_load(bank_buf, len);
    if (rc)
        (void)m1_engine_load(m1_cur, m1_cur_len);   /* (never: the old patch plays on) */
    if (faded)
        pal_fade_resume();
    else
        eng_resume();
    if (rc) {
        ui_msg(MSG_DRAWER_KEPT, 1500);
        return;
    }
    memcpy(m1_cur, bank_buf, len);
    m1_cur_len = len;
    m1_pat_load();                                  /* (the engine loaded the binary again: its linked patterns from the store) */
    pl_priv = priv;
    m1_edited = 1;
    drw_commit();
    ui_full = 1;
}

/* ---- EFFECTS (proto.c, feature bit 43): the built-in effects (the factory region's, factory.c fc_effect), then the effect
 * store's (patstore.c EFX1) */
static uint32_t fx_put_got ENG_POOL;                /* EFFECTS PUT: the bytes gathered in m1_up so far */
static uint32_t m1_fx_count(void)
{
    uint32_t nb = fc_neffects(), n = nb, s;
    pt_hdr_t h;
    while (!pt_fx_at(n - nb, &s, &h))
        n++;
    return n;
}
static uint32_t m1_fx_entry(uint32_t k, uint8_t *out)
{
    uint32_t s, i, id = 0, len, end = 0, nb = fc_neffects();
    const char *name;
    pt_hdr_t h;
    if (k < nb) {
        if (fc_effect_at(k, &s, &len) || fc_effect(s, drw_rec, DRW_REC_MAX) < 30)
            return 0;
        name = (const char *)drw_rec + 12;              /* (the record's name, 16 bytes) */
    } else if (!pt_fx_at(k - nb, &s, &h)) {
        id = h.id;
        len = h.len;
        name = h.name;
    } else
        return 0;
    out[0] = (uint8_t)s, out[1] = (uint8_t)(s >> 8), out[2] = (uint8_t)(s >> 16), out[3] = (uint8_t)(s >> 24);
    out[4] = (uint8_t)id, out[5] = (uint8_t)(id >> 8), out[6] = (uint8_t)len, out[7] = (uint8_t)(len >> 8);
    out[8] = k < nb ? 1u : 2u;
    for (i = 0; i < 16u; i++) {                    /* (a name of 16 has no terminator) */
        end |= !name[i];
        out[9u + i] = end ? 0u : (uint8_t)name[i];
    }
    return 25u;
}
static uint32_t m1_fx_put(uint32_t structure, uint32_t total, uint32_t off, const uint8_t *p, uint32_t n)
{
    drw_def_t f;
    char name[17];
    uint32_t i, id;
    int rc;
    if (!pt_on)
        return S_NONE;
    if (off != (off ? fx_put_got : 0u) || total < 30u || total > PT_MAX || off + n > total || n > 256u) {
        fx_put_got = 0;
        return S_RANGE;
    }
    for (i = 0; i < n; i++)
        m1_up[off + i] = p[i];
    fx_put_got = off + n;
    m1_up_got = m1_up_total = 0;                    /* (m1_up holds the definition now, not a patch's chunks) */
    if (fx_put_got < total)
        return S_OK;
    fx_put_got = 0;
    if (drw_parse(m1_up, total, structure, &f))
        return S_RANGE;
    if (drw_builtin(structure))
        return S_OK;                                /* (built in: nothing to keep) */
    for (i = 0; i < 16u; i++)
        name[i] = (char)m1_up[12u + i];
    name[16] = 0;
    rc = pt_fx_put(name, m1_up, total, &id);
    return rc == 0 ? S_OK : rc == -2 ? S_FULL : rc == -3 ? S_RANGE : S_FLASH;
}
static uint32_t m1_fx_del(uint32_t structure, uint32_t force)
{
    int rc;
    if (!pt_on)
        return S_NONE;
    if (!force && drw_fx_used(structure))
        return S_USED;
    rc = pt_fx_del(structure);
    return rc == 0 ? S_OK : rc == -4 ? S_MISSING : S_FLASH;
}
static const uint8_t *m1_fx_get(uint32_t structure, uint32_t *len)
{
    int32_t n = fc_effect(structure, drw_rec, DRW_REC_MAX);
    if (n < 0 && (n = pt_fx_get(structure, drw_rec, DRW_REC_MAX)) < 0)
        return 0;
    *len = (uint32_t)n;
    return drw_rec;
}

static void preset_step(int32_t d)                  /* the PRESET knob: the next / previous occupied slot */
{
    uint32_t s = cur_preset, i;
    if (!bank_mask)
        return;
    if (live_holds_preset())
        return;
    for (i = 0; i < bank_slots; i++) {
        s = (s + (d > 0 ? 1u : bank_slots - 1u)) % bank_slots;
        if (slot_used(s))
            break;
    }
    (void)preset_load(s);
}

/* proto.c hooks: the bank */
/* the preset store for the editor link (proto.c, #195) */
static uint32_t m1_presets(uint32_t k, uint32_t *structure, char *name, uint32_t *n)
{
    static uint8_t list[PS_SLOTS];
    uint32_t cnt = ps_list(0, list, PS_SLOTS);
    if (k < cnt && structure && name && n)
        (void)ps_read(list[k], structure, name, n);
    return cnt;
}
_Static_assert(M1_P2_WORDS == PS_MAXW, "PRESET_PUT2 carries a whole v2 record");
/* the record m1_presets read last: bit 0 v2, bit 1 its DRAWER section, bit 2 PATTERN, bit 3 SONG (PRESET's flags byte) */
static uint32_t m1_preset_flags(void)
{
    const int32_t *b;
    uint32_t w;
    if (!ps_body(&b))
        return 0;
    return 1u | (ps_section(PS_SEC_DRAWER, &w) ? 2u : 0u) | (ps_section(PS_SEC_PATTERN, &w) ? 4u : 0u)
         | (ps_section(PS_SEC_SONG, &w) ? 8u : 0u);
}
/* PRESET_GET (v1): a v2 record is none (a v1 frame cannot carry its sections, fw-contract.md (d)) */
static int m1_preset_get(uint32_t structure, const char *name, int32_t *vals, uint32_t *n)
{
    char nm[PS_NAME + 1u];
    const int32_t *b;
    uint32_t st, i;
    int s = ps_find(structure, name);
    if (s < 0 || ps_read((uint32_t)s, &st, nm, n) || ps_body(&b))
        return -1;
    for (i = 0; i < *n; i++)
        vals[i] = ps_vals()[i];
    return 0;
}
/* PRESET_GET2: the record as a v2 payload (*body in ps_vbuf): a v1 record's values behind a descriptor of no sections */
static int m1_preset_get2(uint32_t structure, const char *name, const int32_t **body, uint32_t *nw)
{
    char nm[PS_NAME + 1u];
    uint32_t st, n, i;
    int s = ps_find(structure, name);
    if (s < 0 || ps_read((uint32_t)s, &st, nm, &n))
        return -1;
    if (!(*nw = ps_body(body))) {                   /* (v1: at most PS_V1_MAXV values, room behind them) */
        for (i = n; i > 0u; i--)
            ps_vbuf[i] = ps_vbuf[i - 1u];
        ps_vbuf[0] = (int32_t)(n | PS_LAYOUT2 << 24);
        *body = ps_vbuf;
        *nw = n + 1u;
        ps_rv = 0;                                  /* (ps_vbuf no longer holds the record as read) */
    }
    return 0;
}
static int m1_preset_put(uint32_t structure, const char *name, const int32_t *vals, uint32_t n)
{
    int rc;
    if (!flash_ok)
        return -1;
    rc = ps_put(structure, name, vals, n);
    return rc;
}
static int m1_preset_put2(uint32_t structure, const char *name, const int32_t *body, uint32_t nw)
{
    if (!flash_ok)
        return -1;
    return ps_put2(structure, name, body, nw);
}
static int m1_preset_del(uint32_t structure, const char *name)
{
    int rc;
    if (!flash_ok)
        return -1;
    dp_remember_names();                         /* infer saved display-only names before either namespace disappears */
    rc = ps_del(structure, name);
    if (!rc) {
        dp_deleted(structure, name);             /* (a device set to it drops the name: pages_ui.c) */
        drw_fx_gc();                             /* (an effect definition only it named goes, D-1687) */
    }
    return rc;
}

/* the editor's SLOT and SLOT_ERASE; then the stored patterns no patch links any more go (patlink.c pl_gc, #1202: p, in
 * m1_up, is written by then) */
static int m1_slot_write(uint32_t slot, const char *name, const uint8_t *p, uint32_t len)
{
    int rc;
    if (slot < M1_SLOTS && (smp_mask >> slot & 1u))
        return -2;                               /* (a sample's piece: SLOT answers S_USED, D-1601) */
    rc = store_write(slot, name, p, len);
    if (!rc)
        pl_gc();
    pal_bank_changed();
    return rc;
}
static int m1_slot_erase(uint32_t slot)
{
    int rc;
    if (!flash_ok)
        return -1;
    if (slot < M1_SLOTS && (smp_mask >> slot & 1u))
        return -1;                               /* (a sample's piece: the sample is deleted whole, D-1606) */
    rc = sl_erase(slot);
    if (!rc)
        pl_gc();
    pal_bank_changed();
    return rc;
}
static __attribute__((noinline)) int m1_slot_info(uint32_t slot, char *name, uint32_t *len)   /* (not inlined: #1452) */
{
    sl_hdr_t h;
    uint32_t i, piece = slot < bank_slots && (smp_mask >> slot & 1u);
    if (!flash_ok || !(slot_used(slot) || piece) || sl_head(slot, &h, 0))
        return 0;
    *len = h.len;
    for (i = 0; i < M1_NAME; i++)
        name[i] = h.name[i];
    return piece ? 2 : 1;                        /* (2: a stored sample's piece, its sample's name: D-1601) */
}

#include "slot_get.h"                               /* SLOT_GET: a slot's binary for the editor's backup (#1202 P2) */
/* pages_ui.c dp_load: bank_buf for a preset load's glides (#1545, engine.c eng_preset_begin) while it keeps nothing (no
 * palette switch or rebuilt FX drawer waits in it, no SLOT_GET borrow); every other use takes it back first (bank_claim) */
static void *m1_glide_area(void) { return pal_next == PAL_NONE && !drw_len && !slot_bk ? bank_buf : 0; }

/* The loading screen (splash.c): the logo, then what is being loaded and a bar, from the first LCD write until the patches
 * are up */
#define SPLASH_MS 5000u                         /* the loading screen stays up at least this long */
static const char BOOT_READY[] = "READY";
static uint32_t t_splash;                       /* fm1_ms when it came up */
static const char *boot_what;                   /* what boot_step last printed */

/* what is being loaded now; the bar is the time left of SPLASH_MS (the steps are quicker than that) */
static void boot_step(const char *what)
{
    static uint32_t drawn = ~0u;
    char line[32], *p;
    uint32_t el = fm1_ms - t_splash, w = el >= SPLASH_MS ? SPLASH_BAR_W : el * SPLASH_BAR_W / SPLASH_MS;
    if (!booting)
        return;
    if (what != boot_what) {
        boot_what = what;
        p = put(line, what == BOOT_READY ? "" : "LOADING ");
        p = put(p, what);
        pad(p, line, 26);
        splash_line(line);
    }
    if (w != drawn) {
        drawn = w;
        splash_bar(w);
    }
}

static const char *boot_msg;                    /* shown in the bar once the pages are up */
static uint32_t boot_msg_ms;
static const char *boot_msg_then;               /* ... then this one (ui.c msg_then) */

/* factory patch i (factory.c: the firmware tier and the factory region merged; unpacked in place) into slot s, unpacked into
 * bank_buf (preset_load's, which reads it again next) */
static void factory_write(uint32_t s, uint32_t i)
{
    char name[M1_NAME];
    int32_t len;
    fm1_wdt_feed();
    bank_claim();
    if (!fc_patch_info(i, name, 0, 0) && (len = fc_patch(i, bank_buf, sizeof bank_buf)) > 0)
        (void)store_write(s, name, bank_buf, (uint32_t)len);
}

/* the factory patches (factory.c) into their slots, then the settings record (slot 0): the first boot, FACTORY RESET. The
 * bank keeps the factory set it was brought to: the region's, else FC_TIER_SET (a later factory region adds the rest) */
static void factory_bank(void)
{
    uint8_t set[SET_LEN];
    char name[M1_NAME];
    uint32_t i, slot, first = M1_SLOTS;
    boot_step("FACTORY BANK");
    for (i = 0; i < fc_npatches(); i++)
        if (!fc_patch_info(i, name, 0, &slot) && slot < bank_slots) {
            factory_write(slot, i);
            first = slot < first ? slot : first;
        }
    cur_preset = first < bank_slots ? first : 0u;
    sel = 0;
    bank_fmt = ENG_PATCH_VERSION;
    bank_set = fc_set();
    settings_pack(set);
    (void)store_write(SL_SETTINGS, 0, set, SET_LEN);
}

#include "bank_new.h"
/* new factory content for this bank (the set it was brought to, `set`): each factory patch the set did not have into its
 * own slot if empty, else the first empty one, never over a used slot (bank_new.h, #630). Before bank_set moves on; a
 * power cut before the settings record: the next boot finds the placed ones by name. What the bar says once into msg
 * (bn_msg); 0 when nothing was new */
static int bank_add(uint32_t set, char *msg)
{
    static bn_plan_t plan;
    char name[M1_NAME];
    uint64_t named = 0;
    uint32_t s, i, k;
    sl_hdr_t h;
    for (s = 0; s < bank_slots; s++) {
        if (!slot_used(s) || sl_head(s, &h, 0))
            continue;
        for (i = 0; i < fc_npatches(); i++) {
            if (fc_patch_info(i, name, 0, 0))
                continue;
            for (k = 0; k < M1_NAME && name[k] && h.name[k] == name[k]; k++)
                ;
            if (k == M1_NAME || (!name[k] && !h.name[k]))
                named |= (uint64_t)1 << i;
        }
    }
    bn_plan(set, bank_mask | smp_mask, named, bank_slots, &plan);   /* (a sample's slots are taken: D-1601) */
    for (i = 0; i < fc_npatches(); i++)
        if (plan.slot[i] != BN_NONE)
            factory_write(plan.slot[i], i);
    return bn_msg(&plan, msg);
}

#include "bank_upgrade.h"
/* new factory content: each slot that still holds a released copy of a factory patch under its name gets today's patch of
 * that name, in place (bank_upgrade.h, D-887 amended 2026-11-19); the slots rewritten (bit s) */
static uint64_t bank_upgrade(void)
{
    boot_step("FACTORY PATCHES");
    bank_claim();
    return bu_run(bank_buf, sizeof bank_buf);
}

/* the bank brought to the factory region's content (the first boot after an update that changed the factory content or
 * the format, or a new factory region, #915): the untouched factory slots, the patches new to it,
 * then the settings record (cur_preset and sel as they are). What the bar says, 0 nothing; *then what it says next, when
 * there is more (it is left as it is otherwise); *up the slots given today's patch. Without the factory region nothing
 * changes: a later boot with it does this */
static const char *factory_sync(const char **then, uint64_t *up)
{
    static char new_msg[BN_BAR + 1u];
    static const char UPDATED[] = "FACTORY PATCHES UPDATED";
    uint32_t was = bank_set;
    int added;
    *up = 0;
    if (!fc_region || (bank_fmt >= ENG_PATCH_VERSION && bank_set == fc_set()))
        return 0;
    /* (user presets of an earlier engine structure stay as they are from 1.29: the editor moves them, D-865) */
    *up = bank_upgrade();                       /* (an untouched released factory copy: today's patch) */
    added = bank_add(was, new_msg);             /* (a factory patch new to this bank, #630) */
    bank_fmt = ENG_PATCH_VERSION;
    bank_set = fc_set();
    settings_store();
    if (added && *up)
        *then = UPDATED;
    return added ? new_msg : *up ? UPDATED : 0;
}

/* the main loop, after a FACT_COMMIT (factory.c fc_sync_due): the bank brought to the new content. The running patch's
 * slot given today's patch loads it, unless the running patch has edits not saved or the editor's Live holds it */
static void factory_installed(void)
{
    const char *msg, *then = 0;
    uint64_t up;
    fc_sync_due = 0;
    if (!flash_ok || boot_safe)
        return;
    msg = factory_sync(&then, &up);
    if ((up >> cur_preset & 1u) && !m1_edited && !editor_live())
        (void)preset_load(cur_preset);
    leds_avail();
    pal_bank_changed();                          /* (the slots rewritten or placed: the palette's entries again) */
    ui_full = 1;                                /* (a device's preset list reads the new content) */
    ui_msg(msg ? msg : "FACTORY SOUNDS INSTALLED", 3000);
    if (then) {
        msg_then = then;
        msg_then_ms = 3000;
    }
}

/* safe mode: SAVE held while the loading screen is up, or the previous boot did not get through (bootguard): nothing is
 * read from the flash (the bank stays: a normal boot opens it again) */

_Static_assert(sizeof FALLBACK_PATCH <= M1_PATCH_MAX, "m1_set_current takes the fallback patch (#1134)");
/* safe mode's patch, and the last resort when a slot does not load: the fallback compiled into the firmware
 * (factory_tier.h FALLBACK_PATCH, web/src/fallback.ts) */
static void fallback_boot(void)
{
    boot_step("PATCH");
    if (m1_apply(FALLBACK_PATCH, sizeof FALLBACK_PATCH) == 0)
        (void)m1_set_current(FALLBACK_PATCH, sizeof FALLBACK_PATCH);   /* (it fits: the assert above) */
    cur_preset = 0;
    cur_from_editor = 0;
    patch_label = FALLBACK_NAME;
    screen_idle();
}

/* boot, with the bank as it is (#1202): each slot whose binary holds patterns 2..64
 * gets them into the pattern store as user entries, as SAVE does (patlink.c pl_commit: loaded, its patterns stored and
 * linked, the slot written again), so the patterns two patches linked or held alike stay shared. Then the entries no slot
 * links go (pl_gc: a cut after a SAVE, or edits never saved). An entry is written before its slot: a cut between them
 * leaves the slot as it was, and the next boot does it again, finding that entry by its bytes. The store full: what it
 * cannot take stays in its binary, and every boot tries again. What the bar says, 0 nothing (*then:
 * what it says next) */
static const char *bank_patterns(const char **then)
{
    char name[M1_NAME + 1];
    uint32_t s, len, moved = 0, full = 0;
    bank_claim();
    if (!pt_on)
        return 0;
    for (s = 0; s < bank_slots; s++) {
        if (!slot_used(s) || sl_read(s, bank_buf, &len, name) || !pl_slot_due(bank_buf, len))
            continue;
        if (!moved && !full)
            boot_step("PATTERNS");
        fm1_wdt_feed();
        if (m1_apply(bank_buf, len) || m1_set_current(bank_buf, len))
            continue;
        full |= pl_commit(name, s) != 0;
        if (m1_edited && !store_write(s, name, m1_cur, m1_cur_len))
            moved = 1;
    }
    pl_gc();
    drw_fx_gc();                                 /* (the effect store: definitions no preset names, D-1687) */
    if (full) {
        *then = "SOME STAYED IN THEIR PATCHES";
        return "PATTERN STORE FULL:";
    }
    return moved ? "PATTERNS MOVED TO THE STORE" : 0;
}

static void patch_boot(void)                    /* the slot the settings record names (the first boot: the factory bank first) */
{
    static uint8_t set[SET_LEN + 4u];
    uint32_t len = 0, slot = 0, module = 0;
    gt_apply();                                  /* (GLOBAL at the boot patch's tempo, until the settings record says otherwise) */
    if (boot_safe || !flash_ok) {
        fallback_boot();
        if (boot_safe) {
            boot_msg = "SAFE MODE: RESTART TO EXIT";   /* (#582: what to do next; 26 characters, as a nudge, D-249) */
            boot_msg_ms = 4000;
        }
        return;
    }
    boot_step("BANK");
    sl_scan();
    pt_claim();                                  /* (the pattern store's sectors, before any factory patch is placed: #901) */
    if (pt_on)
        pt_scan();                               /* (before anything else uses m1_up and sl_buf, its table) */
    smp_scan(1);                                 /* the stored samples; the pieces of a cut write go (D-1601) */
    smp_to_engine();                             /* (and to the Sampler, D-1612) */
    fa_scan();                                   /* (the font area, once the claim says whose its bank-range sectors are, #602) */
    boot_step("FACTORY");
    fc_ready();                                  /* (the firmware tier, and the factory region when valid, #915: the loading
                                                  * screen scanned them for its logo; FACT_BEGIN / FACT_COMMIT since rescan) */
    if (!bank_mask && sl_sec[SL_SETTINGS] == SL_NONE) {          /* an empty store: the first boot (or after a reset) */
        factory_bank();
        slot = cur_preset;
        boot_msg = "FACTORY BANK WRITTEN";
        boot_msg_ms = 2000;
    } else if (sl_read(SL_SETTINGS, set, &len, 0) == 0 && settings_unpack(set, len, &slot, &module) == 0) {
        const char *msg;
        uint64_t up;
        cur_preset = slot;
        sel = module;
        settings_ext_load();                     /* (the master EQ, before factory_sync may write the record again) */
        vel_level_apply();                       /* (VEL TO LEVEL to the engine, D-1460) */
        quantize_apply();                        /* (QUANTIZE to the engine, D-843) */
        if ((msg = factory_sync(&boot_msg_then, &up)) != 0) {   /* (the slots it rewrote load from the bank next) */
            boot_msg = msg;
            boot_msg_ms = 4000;
        }
        if ((msg = bank_patterns(&boot_msg_then)) != 0) {   /* (#1202: after the factory slots it may rewrite) */
            boot_msg = msg;
            boot_msg_ms = 4000;
        }
        leds_avail();
        leds_octave();
    }
    if (bank_slots > SL_L48.slots) {             /* (#1202: more patches than 48 slots hold keep the smaller store) */
        boot_msg = "MORE THAN 48 PATCHES:";
        boot_msg_ms = 4000;
        boot_msg_then = "FREE SLOTS FOR MORE PATTERNS";
    }
    if (!fc_region) {                            /* (no factory region: the firmware tier alone plays, #915) */
        boot_msg = "FACTORY SOUNDS MISSING:";
        boot_msg_ms = 3000;
        boot_msg_then = "CONNECT TO MATRYOSHKA.LOL";
    }
    if (!font_ok) {                              /* (the font area lacks this firmware's font: FONT_S's letters at every size, #602) */
        boot_msg = "SCREEN FONT MISSING:";
        boot_msg_ms = 3000;
        boot_msg_then = "CONNECT TO MATRYOSHKA.LOL";
    }
    if (!slot_used(slot)) {                       /* the slot is gone: the first occupied one */
        for (slot = 0; slot < bank_slots && !slot_used(slot); slot++)
            ;
    }
    boot_step("PATCH");
    if (preset_load(slot) == 0)
        sel = module < (uint32_t)eng_nmodules() ? module : 0u;
    else if (bank_mask) {
        boot_msg = "SLOT DID NOT LOAD";
        boot_msg_ms = 3000;
    }
}

/* MENU > FACTORY RESET: the bank erased and the factory patches written again (the firmware tier's and the factory
 * region's when valid, #915), the settings, mixer and transport as made */
static void defaults_now(void)
{
    eng_all_notes_off();
    eng_transport(0);
    cfg_defaults();
    for (uint32_t i=0;i<17;i++) di_name[i]=0;
    di_level=50;
    octave = 0;
    gt_patch = 0;                                /* TEMPO: GLOBAL, at the tempo of the patch loaded next */
    gt_bpm = 0;
    gt_meter = METER_DEFAULT;                    /* TIME SIG: 4/4 (#1011) */
    gt_apply();
    if (flash_ok) {
        ui_msg("WRITING THE FACTORY BANK", 10000);
        eng_run = 0;
        smp_reset();                             /* (no stored sample is left, and the Sampler plays none: D-1606) */
        sl_clear_all();
        pt_clear_all();                          /* (the pattern store's sectors erased and formatted) */
        pal_clear_all();                         /* (the palette empty, #1196) */
        eng_resume();
        factory_bank();
    }
    (void)preset_load(cur_preset);
    leds_avail();
    leds_octave();
    leds_play();
    ui_msg("FACTORY RESET", 1500);
    pal_changed();
}

/* each pass of the main loop: a global tempo moved here goes to the editor, and to the settings record once it has
 * rested 5 s, the transport is stopped and nothing was heard for 2 s (a flash write stops the sound for a moment, #651) */
static void tempo_poll(void)
{
    uint32_t heard = snd_heard_ms;                   /* (read before the clock: the audio interrupt only moves it forward,
                                                      * to the clock it reads, so heard <= now; gt_quiet is signed too) */
    uint32_t now = fm1_ms;
    uint32_t r = gt_poll(now, gt_quiet(now, eng_transport_running(), heard));
    if (r & 1u)
        m1_tempo_now();
    if ((r & 2u) && flash_ok && !boot_safe)
        settings_store();
}

/* a poly group's setting from a device page (pages_ui.c poly rows): voices, assign, legato, priority, unison, into the
 * group record of the running patch; the voices and unison are read at load: the engine loads the patch again */
#include "poly_edit.h"
/* Keep the audio interrupt out of eng_load, including the retry after a rejected edit. */
static int poly_reload(const uint8_t *bin, uint32_t len)
{
    int rc;
    eng_run = 0;
    __asm__ volatile("" ::: "memory");
    rc = eng_load(bin, len);
    if (!rc)
        eng_overload_clear();
    __asm__ volatile("" ::: "memory");
    eng_run = (uint8_t)(rc == 0);
    return rc;
}
static int poly_row_set(uint32_t mod, uint32_t field, int32_t v)
{
    uint64_t priv = pl_priv;
    int rc = poly_patch_set(m1_cur, m1_cur_len, mod, field, v, poly_reload);
    m1_pat_load();                               /* (the engine loaded the binary again: its linked patterns from the
                                                  * store again, #1202; the entries only it links stay its own) */
    pl_priv = priv;
    if (rc) {
        ui_msg("NO ROOM", 1500);
        ui_dirty = 2;
        return -1;
    }
    m1_edited = 1;
    return 0;
}

#include "midi_input.h"

/* MASTER pot (ADC 0..1023, square law): read before the audio starts, then smoothed and held per main-loop pass
 * (master_pot.h: the ADC's jitter does not reach the gain, #1466) */
#include "master_pot.h"
static master_pot_t master_pot = {512 * 16, 512};
static void master_poll(void)
{
    int32_t a = fm1_adc_read(FM1_ADC_MASTER);
    if (a >= 0) {
        uint32_t k = mp_step(&master_pot, a);
        master_q12 = (k * k) >> 8;
        panel_master(k);
    }
    usb_fixed_poll(test_input_recent());        /* (#1170: the test mode's fixed USB level ends with the test mode) */
}

/* The battery (#240; ui.c ui_battery keeps the level): SARADC ch 3, the divider on PB1, every 2 s. The conversion is
 * polled, so the main loop waits for it: one dropped after MASTER's (the sample capacitor still holds ch 4), the mean of
 * four, then one of MASTER dropped so the next master_poll reads ch 4 settled; batt_us is the time all six took (DIAG page
 * 127, m1_link.py cpu). PB1 stays an analog input (fm1_adc_init: held low 8 s it would reset the chip). */
static void batt_poll(void)
{
    static uint32_t t0;
    uint32_t i, n = 0, c0;
    int32_t a, sum = 0;
    if (t0 && fm1_ms - t0 < 2000u)
        return;
    t0 = fm1_ms | 1u;
    c0 = fm1_ticks();
    (void)fm1_adc_read(FM1_ADC_BATT);
    for (i = 0; i < 4u; i++)
        if ((a = fm1_adc_read(FM1_ADC_BATT)) >= 0) {
            sum += a;
            n++;
        }
    (void)fm1_adc_read(FM1_ADC_MASTER);
    batt_us = (fm1_ticks() - c0) / FM1_TICKS_PER_US;
    ui_battery(n ? (sum + (int32_t)n / 2) / (int32_t)n : -1, usb.config && !usb.suspended);   /* USB: a host powers it */
}

static void master_boot(void)
{
    uint32_t i;
    (void)fm1_adc_read(FM1_ADC_MASTER);                 /* the first conversion after the pin setup: dropped */
    for (i = 0; i < 3u; i++) {
        int32_t a = fm1_adc_read(FM1_ADC_MASTER);
        if (a >= 0) {
            mp_init(&master_pot, a);
            master_q12 = ((uint32_t)a * (uint32_t)a) >> 8;
            return;
        }
    }
}

/* a draw of the device page gives way when an encoder has a step waiting (pages_ui.c pages_staged, #298): SELECT, ALGO,
 * K1..K4, PRESET. Only looks (knobs_poll takes them) */
static int encs_waiting(void)
{
    uint32_t e;
    for (e = 0; e < 7u; e++)
        if (fm1_enc_waiting(e))
            return 1;
    return 0;
}

/* the HAL's inputs into the panel core (panel.c) */
static void knobs_poll(void)
{
    int32_t st[7];
    uint32_t k, any = 0;
    for (k = 0; k < 7u; k++)
        any |= (uint32_t)(st[k] = fm1_enc_take(k));
    if (any)
        m1_slot_back();                         /* (a mode 1 SLOT_GET's borrow ends before a control acts) */
    panel_held = fm1_in.buttons;
    panel_encoders(st);
}

/* the keys (#230): every edge the scan latched, in order (a press and its release within one pass both play), then the
 * keys as they are now (only differs if the queue was full: an edge dropped). keys_yield: the same from inside a redraw
 * (panel_draw's yield), only the edges, and only those that draw nothing (panel_key quick); the rest waits for keys_poll */
static void keys_poll(void)
{
    if (fm1_input_key_peek() >= 0)
        m1_slot_back();
    panel_held = fm1_in.buttons;
    panel_key_queue(fm1_input_key_peek, fm1_input_key_pop, 0);
    panel_keys(fm1_in.notes);
}
static void keys_yield(void)
{
    if (fm1_input_key_peek() < 0)
        return;
    m1_slot_back();
    panel_held = fm1_in.buttons;
    panel_key_queue(fm1_input_key_peek, fm1_input_key_pop, 1);
}

/* the panel's reports to the editor (#549, feature bit 18). KEYS_NOW: every key edge panel_key took, with the buttons held
 * then, while MENU > MIDI OUT is on (the panel's own MIDI goes out then; the editor's copy of the panel logic reads
 * both). Queued (a key edge from inside a redraw sends nothing there) and sent by the loop, in order; a full queue
 * drops an edge, and the next one's keys held bring the editor's copy back in line */
#define KQ 16u
static uint32_t kq_key[KQ], kq_keys[KQ];
static uint16_t kq_held[KQ];
static uint8_t kq_w, kq_r;
static void m1_keys_now(uint32_t n, int down)
{
    if (!m1_heard || !cfg.midi_out || (uint8_t)(kq_w - kq_r) >= KQ)
        return;
    kq_key[kq_w % KQ] = n | (down ? 0x80u : 0u);
    kq_keys[kq_w % KQ] = keys_now;
    kq_held[kq_w % KQ] = (uint16_t)(panel_held & 0x3FFFu);
    kq_w++;
}
static void keys_report(void)
{
    for (; kq_r != kq_w; kq_r++)
        m1_keys_report(kq_key[kq_r % KQ] & 31u, (kq_key[kq_r % KQ] & 0x80u) != 0, kq_keys[kq_r % KQ], kq_held[kq_r % KQ]);
}
/* GLO > SYSTEM > EDITOR changed (#702): an editor that said HELLO hears it in an INFO nobody asked for, and at IGNORE lets go */
static void editor_poll(void)
{
    if (!editor_info_due)
        return;
    editor_info_due = 0;
    if (m1_heard)
        m1_info();
}

/* GUIDE_NOW: the panel's state (help_ui.c guide_state) after HELLO and whenever it changed, its conditions asked again
 * only then (they read the preset store), so a pass with nothing new costs a compare */
static void guide_poll(void)
{
    static uint8_t last[GUIDE_BYTES];
    static uint32_t last_sig;
    uint8_t g[GUIDE_BYTES];
    uint32_t i, sig;
    if (!m1_heard)
        return;
    guide_state(g, 0);
    sig = help_state_sig();
    if (!guide_changed(g, last) && sig == last_sig && !m1_guide_due)
        return;
    m1_guide_due = 0;
    last_sig = sig;
    guide_state(g, 1);
    for (i = 0; i < GUIDE_BYTES; i++)
        last[i] = g[i];
    m1_guide_now(g, GUIDE_BYTES);
}

static void buttons_poll(void)
{
    uint32_t rel, p = fm1_input_edges(&rel);
    if (p | rel)
        m1_slot_back();
    panel_held = fm1_in.buttons;
    panel_edges(p, rel);
}

/* USB MIDI out (MENU > MIDI OUT): every panel control (panel.c BTN_CC / ENC_CC, docs/ARCHITECTURE.md "MIDI out map"), on the MIDI
 * channel (omni: channel 1). Only what the panel does goes out, never what came in. */
static void midi_send(uint32_t status, uint32_t d1, uint32_t d2)
{
    uint32_t st = status | (cfg.ch ? cfg.ch - 1u : 0u);
    if (!cfg.midi_out)
        return;
    midi_out_event((st >> 4) | st << 8 | (d1 & 127u) << 16 | (d2 & 127u) << 24);
}
/* PLAY's Start (0xFA), Continue (0xFB, after Song Position `spp`) or Stop (0xFC): with the engine's edge, ahead of its tick 0
 * (clock_out.h; MIDI 2/3 > TRANSPORT OUT is read as it goes out, #596) */
static void midi_send_play(uint32_t b, uint32_t spp) { clk_out_play(b, spp); }

/* PLAY: red while the transport is stopped, green while it runs. The green LED sits at matrix column 8, row bit 1,
 * where there is no key (found on the hardware by Felucca); the red one is PLAY's own. */
/* the patch buttons (the Main module's outputs fx .. rec, engine.h ENG_PANEL_BUTTONS): their matrix ids, M-VAVE's order */
static void led_breath_key(uint32_t id, int on)     /* a button's LED breathes (the HAL's one shared speed, fm1_br_step) */
{
    uint32_t p, r;
    for (p = 0; p < FM1_NCOL; p++)
        for (r = 1; r < 5u; r++)
            if (FM1_KEYMAP[r][p] == (int8_t)id) {
                if (on)
                    fm1_led_breath[p] |= (uint8_t)(1u << r);
                else
                    fm1_led_breath[p] &= (uint8_t)~(1u << r);
            }
}

static void leds_play(void)
{
    int run = eng_transport_running();
    fm1_led_key(BTN_PLAY, !run);                    /* stopped: PLAY's red LED; running: the green one breathes */
    fm1_led[8] &= (uint8_t)~2u;
    if (run)
        fm1_led_breath[8] |= 2u;
    else
        fm1_led_breath[8] &= (uint8_t)~2u;
}

/* a patch button's LED: lit while it is held or switched on */
static void leds_panel(void)
{
    uint32_t b, mask = panel_lights();
    for (b = 0; b < ENG_PANEL_BUTTONS; b++)
        fm1_led_key(PANEL_BTN_ID[b], (int)(mask >> b & 1u) || (b == BTN_GLO_IDX && page == PAGE_MENU) || (b == BTN_ENV_IDX && page == PAGE_ENV));   /* (GLO, ENV: lit on their pages) */
}

/* OCT- / OCT+ light up while the octave is shifted */
static void leds_octave(void)
{
    uint32_t m = (uint32_t)(octave < 0 ? -octave : octave);
    led_breath_key(0, octave < 0);                  /* the further from 0 the faster: 1 slow, 2 medium, 3 fast */
    led_breath_key(1, octave > 0);
    fm1_br_step = m >= 3u ? 4u : m == 2u ? 2u : 1u;   /* (the PLAY breath runs at the same speed) */
}

/* SAVE: the current state (the patch with its edited parameters, the octave, the selected module and preset) to flash.
 * The running patch of a slot keeps its changed devices as presets first (fm1_save.h fs_save, Q13 / Q12, D-1692): on a
 * factory slot that is all, unless something no preset holds changed; the slot is written then, and always on the user's
 * own. A patch from the editor (in no slot yet) goes into its slot as before */
static void save_state(void)
{
    static const char *const SAVED[] = { "SAVED", "SAVED: PATTERN STORE FULL", "SAVED: PATCH FULL" };
    char msg[40], name[M1_NAME + 1];
    uint32_t len = 0;
    int rc;
    if (!flash_ok || !m1_cur_len) {
        ui_msg("NO FLASH", 1500);
        return;
    }
    ui_msg("SAVING", 5000);
    msg[0] = 0;
    if (!cur_from_editor && pal_next == PAL_NONE && !drw_len && cur_preset < bank_slots && slot_used(cur_preset)) {   /* (bank_buf: a waiting switch's) */
        bank_claim();                               /* (a preset load's glides in bank_buf end first, #1545) */
        if (!sl_read(cur_preset, bank_buf, &len, name)
            && !fs_save(bank_buf, len, M1_PATCH_MAX, fs_factory(bank_buf, len, name, sl_buf, M1_PATCH_MAX, 1), msg)) {
            pl_gc();                                /* (the entries a replaced preset pointed at) */
            settings_store();                       /* (the octave, the selected module and preset, the global tempo) */
            gt_due = 0;
            m1_edited = 0;                          /* (the presets hold it now: the slot as it loads, fs_shadows) */
            dn_rebase();                            /* (what the next SAVE compares with) */
            ui_msg(msg, 2000);
            ui_dirty = 2;
            return;
        }
    }
    rc = m1_store(m1_cur, m1_cur_len);
    if (rc >= 0)
        dn_rebase();
    ui_msg(rc < 0 ? "ERROR" : rc == 0 && msg[0] ? msg : SAVED[rc], rc > 0 || str_len(msg) > 5u ? 3000 : 1500);   /* (SAVED alone: as ever) */
}

static void led_glow(uint32_t id, int on)           /* the HAL's dim glow (~1/30 of lit) for a button's LED */
{
    uint32_t p, r;
    for (p = 0; p < FM1_NCOL; p++)
        for (r = 1; r < 5u; r++)
            if (FM1_KEYMAP[r][p] == (int8_t)id) {
                if (on)
                    fm1_led_dim[p] |= (uint8_t)(1u << r);
                else
                    fm1_led_dim[p] &= (uint8_t)~(1u << r);
            }
}

static void leds_avail(void)                        /* HOME and the patch buttons the patch uses glow dimly; MENU > LEDS */
{
    int on = cfg.leds != 0;
    uint32_t b, used = panel_used();
    fm1_led_dim_level(cfg.leds == 2u ? 2u : 0u);  /* DIM LOW is the old glow (~1/30), DIM HIGH a brighter one (~1/12) */
    led_glow(BTN_HOME, on);
    for (b = 0; b < ENG_PANEL_BUTTONS; b++)
        led_glow(PANEL_BTN_ID[b], on && (used >> b & 1u));
    leds_panel();
}

/* proto.c: the editor shows another device page (FOCUS) */
static void m1_focus(uint32_t dev, uint32_t pg)
{
    if (pages_focus(dev, pg) && page == 0)
        ui_dirty = 2;
}
static void m1_ui_changed(void) { ui_dirty = 2; }    /* proto.c: the editor bypassed a module: title and picture */
static void m1_font_changed(void) { ui_full = 1; }   /* font_area.c: an install began or committed: the whole screen anew */
/* ARMS from the editor (proto.c, #191): its armed set becomes the FM-1's, so the panel's keys and the editor's notes play
 * the same devices; REC records into it from now on (seq_rec_sync). Not reported back (no ARMS_NOW) */
static __attribute__((noinline)) void m1_arms(eng_mset_t mask)   /* (not inlined: off m1_handle's frame, #1452) */
{
    if (mset_eq(mask, eng_arm_mask_get()))
        return;
    eng_arm_mask(mask);
    seq_rec_sync();
    ui_dirty = ui_dirty ? ui_dirty : 1;
}
static void m1_ui_rows(void) { ui_dirty = ui_dirty ? ui_dirty : 1; }   /* proto.c: the editor moved a parameter (Live) */

/* The device test mode (#291): a script on the Mac drives the panel over the editor link and reads the screen and the
 * output level, as `m1emu serve` does the emulator's. A key goes into the HAL's scan as a closed contact (fm1_input.h
 * fm1_virt_btn / fm1_virt_note), an encoder's clicks into its steps, so both take the panel's own paths (debounce, the
 * MIDI out, the pages). For TEST_HOLD_MS after one, the panel refuses UPDATE MODE and FACTORY RESET (menu.c). */
static int m1_test_key(uint32_t id, int down)
{
    if (id >= FM1_NKEY)
        return -1;
    if (id < 14u)
        fm1_virt_btn = down ? fm1_virt_btn | 1u << id : fm1_virt_btn & ~(1u << id);
    else
        fm1_virt_note = down ? fm1_virt_note | 1u << (id - 14u) : fm1_virt_note & ~(1u << (id - 14u));
    test_input_ms = fm1_ms ? fm1_ms : 1u;
    return 0;
}
static int m1_test_turn(uint32_t enc, int32_t clicks)
{
    uint32_t k;
    if (enc >= FM1_NENC)
        return -1;
    k = fm1__lock();
    fm1_virt_enc[enc] = (int16_t)(fm1_virt_enc[enc] + clicks);
    fm1__unlock(k);
    test_input_ms = fm1_ms ? fm1_ms : 1u;
    return 0;
}
/* k 0xFF: the head (texts, the page, flags: bit 0 sandbox mode, bit 1 the boot screen, then Main's patch buttons as their
 * jacks stand, u16: eng_buttons_get, #368), else text k (x, y, w, h, n, text) */
static uint32_t m1_test_screen(uint32_t k, uint8_t *out)
{
    static uint8_t idx[SCR_N];
    static uint32_t n;
    uint32_t i;
    const scr_text_t *t;
    if (k == 0xFFu) {
        n = scr_list(idx);
        out[0] = (uint8_t)n;
        out[1] = page;
        out[2] = (uint8_t)((sb_on ? 1u : 0u) | (booting ? 2u : 0u));
        out[3] = (uint8_t)eng_buttons_get();
        out[4] = (uint8_t)(eng_buttons_get() >> 8);
        return 5;
    }
    if (k >= n)
        return 0;
    t = &scr_text[idx[k]];
    out[0] = t->x;
    out[1] = t->y;
    out[2] = t->w;
    out[3] = t->h;
    for (i = 0; i < SCR_CH && t->s[i]; i++)
        out[5u + i] = (uint8_t)t->s[i];
    out[4] = (uint8_t)i;
    return 5u + i;
}
static uint32_t m1_test_peak(void)
{
    uint32_t p = tp_take();                         /* (test_peak.h: no half lost between two reads, #385) */
    return (p > 0xFFFFu ? 0xFFFFu : p) | (eng_run ? 1u << 16 : 0u) | (snd_muted ? 1u << 17 : 0u) | (master_q12 < 64u ? 1u << 18 : 0u) |
           (usb_fixed ? 1u << 19 : 0u);
}

/* The chip's mask-ROM download mode (USB "WL80UBOOT", 4C4A:8057): only the explicit SysEx F0 22 24 35 7D F7 gets here. No
 * tool of this project (nor M-VAVE's web updater) talks to that mode: jl-uboot-tool / FM-1 Transporter do. A power cycle
 * should start the firmware again (not verified). */
static void chip_boot(void)
{
    fm1_cpu1_hold();                            /* (#271) */
    fm1_audio_stop();
    lcd_fill(0, 0, 240, 240, C_BG);
    text5x7(12, 100, "CHIP BOOT MODE", 2, C_ACC, C_BG);
    text5x7(12, 130, "(USB) POWER OFF TO LEAVE", 1, C_DIM, C_BG);
    fm1_delay_ms(20);
    usb_detach();
    fm1_delay_ms(30);
    bootguard.pending = 0;
    fm1_enter_uboot();
}


/* Update mode: USB and the firmware update (M-UPGRADE) only, no engine and nothing read from the flash, until the power
 * goes off. Reached when two boots in a row failed (the boot guard), with OCT- + OCT+ held at power-on, or from MENU >
 * SYSTEM > UPDATE MODE, so the Flash page of the editor (or tools/fm1_install.py) can always install a firmware. */
static void update_screen(const char *why)
{
    lcd_fill(0, 0, 240, 240, C_BG);
    lcd_fill(12, 40, 216, 3, C_ACC);
    text5x7(12, 52, "UPDATE MODE", 3, C_FG, C_BG);
    lcd_fill(12, 80, 216, 3, C_ACC);
    text5x7(12, 100, "CONNECT USB AND OPEN THE", 1, C_FG, C_BG);
    text5x7(12, 114, "FLASH PAGE OF THE EDITOR", 1, C_FG, C_BG);
    text5x7(12, 128, "TO INSTALL A FIRMWARE.", 1, C_FG, C_BG);
    text5x7(12, 156, why, 1, C_ACC, C_BG);
    if (!flash_ok)
        text5x7(12, 170, "NO FLASH ID: NO UPDATES", 1, C_RED, C_BG);
    text5x7(12, 210, "POWER OFF TO LEAVE", 1, C_DIM, C_BG);
}

static void update_only(const char *why)
{
    fm1_cpu1_hold();                            /* update mode is one core (#271) */
    cores_up = 1;
    eng_run = 0;
    booting = 0;
    bootguard.pending = 0;                      /* this boot did not fail: a watchdog reset from here starts normally */
    midi_in_quiet();                            /* nothing drains MIDI in here: it must not hold the SysEx back (#177) */
#if FELUCCA_UAC
    usb_uac_switch(0);                          /* MIDI only (from the menu: off the bus, back within a second via usb_retry) */
#endif
    update_screen(why);
    for (;;) {
        const uint8_t *fp;
        uint32_t fn;
        fm1_wdt_feed();
        usb_retry(fm1_ms);
        if (ota_frame_get(&fp, &fn) && fn >= 3u && fp[0] == 0x7Du && fp[1] == 0x4Du && fp[2] == 0x31u)
            ota_frame_done();                   /* the editor's SysEx: not in this mode */
        ota_service();                          /* M-UPGRADE handshake */
        if (usb.ota_req) {                      /* M-UPGRADE upgrade command */
            usb.ota_req = 0;
            if (flash_ok)
                ota_session();                  /* returns only if nothing was committed */
            update_screen(why);
        }
        if (usb.uboot_req)
            chip_boot();
    }
}

#include "host_frame.h"
/* USB host requests: the editor's SysEx (proto.c) before the update protocol's, the M-UPGRADE handshake and upgrade, the
 * chip boot SysEx. Run by the main loop, while the loading screen waits and for a second before the patches load, so a
 * host is answered from the start (and a patch that crashes the boot cannot keep a flasher out). */
static void host_poll(void)
{
    switch (host_frame()) {                         /* the editor's SysEx (proto.c), else the M-UPGRADE handshake (#486) */
    case HF_EDITOR:
        lk.ed_frames++;
        break;
    case HF_UPDATE:
        lk.up_frames++;
        break;
    }
    if (usb.ota_req) {                              /* M-UPGRADE upgrade command */
        usb.ota_req = 0;
        eng_run = 0;
        midi_in_quiet();                            /* the session does not drain MIDI in: TRS / USB events must not */
        if (flash_ok)                               /* fill the ring and hold the SysEx back (usb.c ep1_take, #177) */
            ota_session();                          /* returns only if nothing was committed */
        midi_in_resume();
        if (patches_up) {                           /* (before patch_boot: it loads them next) */
            if (m1_apply(m1_cur, m1_cur_len) || m1_set_current(m1_cur, m1_cur_len))
                preset_load(cur_preset);
        }
    }
    if (usb.uboot_req)                              /* SysEx F0 22 24 35 7D F7 from the host */
        chip_boot();
}

static void fm1_main(int update)                    /* update: the boot guard saw two failed boots */
{
    st_jedec = FL_FAR(fl_jedec_ram)();
    flash_ok = FL_JEDEC_OK(st_jedec);                   /* a known 1 MiB part (fm1_flash_id.h), else no store, no OTA staging */
    if (flash_ok)
        ota_boot_cleanup();                             /* staging area left by an update */
    lcd_init();
    splash_draw(update || bootguard.failed);            /* the loading screen: until the patches are up, and at least SPLASH_MS (its
                                                         * logo from the factory region, not after a failed boot: safe mode) */
    t_splash = fm1_ms;
    boot_step("INPUT");
    fm1_input_init();
    fm1_adc_init();
    master_boot();
    boot_step("CORES");
    c1_boot(update);                                    /* the second core (#271): before the audio and the timers */
    boot_step("AUDIO");
    audio_init();
    boot_step("MIDI");
    uart_midi_init();                                   /* before TIMER5: PORTH read-modify-write */
    fm1_timer2_init(isr_timer2, 4);                     /* (before TIMER5: the scan's split pulses end in it) */
    fm1_timer5_start(isr_timer5, 4);
    fm1_guard_lock_top();
    fm1_irq_enable_all();
    st_serve = st_jedec == ST_STEP_JEDEC;               /* store writes run in steps the interrupts get between (#656), on
                                                         * the chip whose suspend is known (#739: others write as before) */
    fm1_delay_ms(30);                                   /* the key scan has run: OCT- + OCT+ can be read */
#if FELUCCA_UAC
    if (update || (fm1_in.buttons & 3u) == 3u)          /* update mode: decided before the first attach, so the */
        usb_uac_switch(0);                              /* host only ever sees the MIDI-only device (usb.c) */
#endif
    if (UAC_ON) device_identity_boot();
    boot_step("USB");
    usb_start();                                        /* (usb_poll in TIMER5 waits for usb.up, as with usb_retry) */
    if (update)
        update_only("TWO BOOTS IN A ROW FAILED");
    if ((fm1_in.buttons & 3u) == 3u)                    /* OCT- + OCT+ held at power-on */
        update_only("OCT- + OCT+ HELD AT POWER-ON");
    fl_plain_window_init();                             /* the flash's data area reads plain through the read window, where
                                                         * patch_boot's fa_scan checks the font area (#602) */
    boot_step("HOST");
    {                                                   /* a second for a flasher before any patch loads (#70) */
        uint32_t t0 = fm1_ms;
        while (fm1_ms - t0 < 1000u) {
            fm1_wdt_feed();
            usb_retry(fm1_ms);
            host_poll();
        }
    }
    boot_step("STATE");
    boot_safe = (uint8_t)((fm1_in.buttons >> BTN_SAVE & 1u) || bootguard.failed >= 1u);   /* SAVE held, or the last boot failed */
    patch_boot();
    pal_boot();                                         /* (the palette's record and its entries' states, #1196) */
    patches_up = 1;
    if (!flash_ok) {                                    /* a flash chip the firmware does not know: say so (#72) */
        boot_msg = "NO FLASH ID: NO UPDATES";
        boot_msg_ms = 8000;
    }
    while (fm1_ms - t_splash < SPLASH_MS) {             /* the screen stays up; the bar fills with the time; MIDI and the host */
        fm1_wdt_feed();                                 /* are served meanwhile (notes play, the editor and flasher get answers) */
        usb_retry(fm1_ms);
        midi_drain();
        host_poll();
        boot_step(BOOT_READY);
    }
    {   /* presses made while the loading screen was up are not commands: SAVE held for safe mode must not save the fallback
         * over the stored state. Dropped before the first page is drawn (#248): a press that starts once the page shows
         * waits in the HAL for the loop's first pass, so none is lost to the draw (about 120 ms on the device) */
        uint32_t rel;
        (void)fm1_input_edges(&rel);
        while (fm1_input_key_peek() >= 0)               /* (and the keys: the first pass plays those held now) */
            fm1_input_key_pop();
    }
    booting = 0;
    lcd_fill(0, 0, 240, 240, C_BG);
    batt_drawn = BATT_NONE;                             /* (the footer's battery too) */
    if (cfg.quick && !boot_safe)                        /* the quick start over the first page (D-247; not in safe mode) */
        help_open(HELP_QUICK);
    screen_idle();                                      /* the top bar and the page (under the quick start: dim around it) */
    if (boot_msg && help_on) {                          /* a boot message waits for the card to go */
        help_msg = boot_msg;
        help_msg_ms = boot_msg_ms;
    } else if (boot_msg)
        ui_msg(boot_msg, boot_msg_ms);
    msg_then = boot_msg_then;                           /* (FACTORY SOUNDS MISSING: then where to get them, #915) */
    msg_then_ms = 5000;
    leds_play();
    leds_avail();
    lcd_service = midi_yield;
    panel_yield = keys_yield;
    pages_waiting = encs_waiting;
    diag_alive = fm1_ms;
    diag_armed = 1;
    for (;;) {
        fm1_wdt_feed();
        diag_alive = fm1_ms;
        usb_retry(fm1_ms);
        if (fm1_ms > 30000u && bootguard.pending) {     /* a crash or hang in the first 30 s counts */
            bootguard.pending = 0;
            bootguard.failed = 0;
        }
        panel_status();
        pal_switch_poll();                              /* (a palette switch whose bar line came: the load, #1196) */
        drw_poll();                                     /* (a drawer rebuild whose bar line came: its switch, #1544) */
        midi_drain();
        keys_poll();
        keys_report();
        buttons_poll();
        slot_bk_poll();                                 /* (a mode 1 SLOT_GET cut off: the running patch back) */
        knobs_poll();
        batt_poll();
        master_poll();
        seq_poll();
        if (!pal_draw_held())                           /* (a palette switch's stop is near: the loop comes round at once) */
            panel_draw();
        keys_report();                                  /* (the edges taken during the redraw: keys_yield) */
        guide_poll();
        editor_poll();
        cpu_poll();
        c1_poll();
        host_poll();
        tempo_poll();
        if (fc_sync_due)                                /* a factory region came in over the link (#915) */
            factory_installed();
    }
}

void fm1_cstart(void)
{
    uint32_t *s, *d, p3, src, wdt;
    int update = 0;
    fm1_cpu1_halt();                            /* a second core left running by the reset would read the RAM cleared
                                                 * below (X0X's, after Jangada, fm1-x0x#10; #271) */
    fm1_time_init();
    fm1_reset_reason();
    p3 = fm1_boot.p3_rst;
    src = fm1_boot.rst_src;
    wdt = fm1_boot.wdt_con;
    fm1_wdt_arm(0x0D);
    if (bootguard.magic != BOOTGUARD_MAGIC) {
        bootguard.magic = BOOTGUARD_MAGIC;
        bootguard.failed = 0;
        bootguard.pending = 0;
    }
    if (bootguard.pending)
        bootguard.failed++;
    bootguard.pending = 1;
    if (bootguard.failed >= 2u) {                /* two in a row: update mode (USB + OTA only), not the chip's boot ROM */
        bootguard.failed = 0;
        bootguard.pending = 0;
        update = 1;
    }
    fm1_irq_init();
    for (d = _bss_start; d < _bss_end; d++)
        *d = 0;
    for (d = _pool_start; d < _pool_end; d++)
        *d = 0;
    lowram_prove();
    stack_paint(_ustack_lo, _ustack_top);
    stack_paint(_sstack_lo, _sstack_top);
    for (s = _data_load, d = _data_start; d < _data_end; s++, d++)
        *d = *s;
    for (s = _rt_load, d = _rt_start; d < _rt_end; s++, d++)
        *d = *s;                                /* flash driver code that must run from RAM */
    for (s = _c1_load, d = _c1_start; d < _c1_end; s++, d++)
        *d = *s;                                /* the second core's waiting loop (fm1_cpu1.h, #271) */
    for (s = _ft_load, d = _ft_start; d < _ft_end; s++, d++)
        *d = *s;                                /* hot engine code (build.py FAST_TEXT, app.ld .fast_text): before any render */
    fm1_mailbox_clear();
    if (!update)                                /* the stock V15 supply setup (#735, Melodee's): interrupts off, the second
                                                 * core held, the RAM set up, before the peripherals. Update mode keeps the
                                                 * boot loader's levels: it is the way back if the setup were what failed */
        fm1_power_boot();
    diag_prev.p3 = p3;                          /* (diag_prev is in .bss: after the clear above) */
    diag_prev.src = src;
    diag_prev.wdt = wdt;
    if (diag.magic == DIAG_MAGIC)
        diag_prev.stall = diag;
    if (fm1_crash.magic == FM1_CRASH_MAGIC)
        diag_prev.crash = fm1_crash;
    fm1_crash.magic = 0;                        /* read once: the next report is a new crash */
    diag.magic = DIAG_MAGIC;
    diag.n = 0;
    fm1_guard_enable(FM1_GUARD_STACK | FM1_GUARD_WRITE | FM1_GUARD_BUS | FM1_GUARD_PC);
    fm1_boot.p3_rst = (uint8_t)p3;
    fm1_boot.rst_src = src;
    fm1_boot.wdt_con = (uint8_t)wdt;
    fm1_main(update);
    for (;;)
        ;
}
