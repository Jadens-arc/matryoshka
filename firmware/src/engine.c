/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 morgulbrut */
/* Fixed-point patch engine, see engine.h. The reference is web/src/engine.ts / modules.ts; formulas are kept
 * line by line where possible. Polyphony as in engine.ts: a module in a poly group (a poly assembly of the editor) has one
 * instance (inst_t) per part of its group, everything else has one; an input reading another group's per-part output sums
 * its parts. Each group hands the notes to its parts with its own allocator, the rest plays the shared keyboard (one note).
 * Number formats: signals, parameters Q16.16; oscillator phase u32 (2^32 = 1 cycle);
 * filter coefficients Q24; envelope level and rates Q30; a recursive kernel may keep its states and do its arithmetic in
 * single-precision float inside its module (D-1112: the Resonator, the Multimode filter, the Ladder, the Formant filter, the EQ).
 * Build: -DENG_POOL=... places the big buffers (device:
 * the .pool section), ENG_LOWRAM the second line area, line_low (device: .lowram, below the RAM region, #273). Needs 64-bit multiply (hardware) and, at block rate and on waveform edges, 64/32 division. */
#include "engine.h"
#include "defs.h"
#include "dsp_tables.h"
#include "dx7.h"
#include "adpcm.h"                        /* the stored samples' decoder (the Sampler, D-1611) */
_Static_assert(sizeof(dx7_t) == 1328, "patchbin.ts LINES.dx7");
#include "wt_tables.h"
#include "rate_envelope.h"

/* a Sampler's place in its stored sample (m_sampler, modules.ts SamplerState): frame f and frac (Q16) past it, frames
 * f and f + 1 decoded (s0, s1), the decoder's state before frame nx, the piece frame nx is in (pk, its audio pa: it starts
 * at pbase and the next at pend), its rate (frames a sample, Q16); the sample's settings, copied when the gate rose (the
 * table keeps none, D-1620), with the values of frames loop start and release (lsv, rlv: what follows loop end, D-1621);
 * playing, the gate fell with the release on (no more looping), the gate's last sample, the sample it plays and the
 * table's generation of it then (another one: it was replaced or deleted, and the voice stops, D-1613) */
typedef struct {
    uint32_t f, frac, nx, inc, pbase, pend;
    uint32_t frames, loop_start, loop_end, release;
    int32_t s0, s1, lsv, rlv;
    const uint8_t *pa;
    adpcm_t dec, at_loop, at_release;
    uint8_t on, rel, g1, num, pk, leave, root, loop, rel_on, gen, half;   /* leave: the gate fell inside the loop: at loop end, on from the release point (D-1618); half: stored at half the usual rate (D-1623) */
} smp_voice_t;
_Static_assert(sizeof(smp_voice_t) <= 136u, "the Sampler's state fits inst_t's union (the Delay's 136 bytes)");

#if defined(__clang__)
#pragma STDC FP_CONTRACT OFF            /* float as the FM-1 computes it (tools/build.py -ffp-contract=off), on every host */
#endif

#ifndef ENG_POOL
#define ENG_POOL
#endif
#ifndef ENG_LOWRAM
#define ENG_LOWRAM
#endif
#ifndef ENG_NOINIT                      /* (modular.c: the RAM NOINIT region, not cleared at boot: what is there is set before use) */
#define ENG_NOINIT
#endif

/* The patch: modules, cables, summed inputs; below them the memory: one arena a load divides as the patch needs it
 * (#649, eng_arena: the module copies, the parameter values, the signal buffers and the lines). A patch that does not
 * fit does not load (-4 lines, -6 buffers, -7 instances, -8 parameter values): NO ROOM on the panel. The counts below are
 * sanity caps. Keep DEVICE and ARENA in web/src/patchbin.ts, the HELLO reply (proto.c) and the MEMORY lines of manual.c
 * in step. */
/* ENG_MAX_MODULES (engine.h): the module list, `order`, `outputs` are uint8 indices; the binary header byte 2 */
#define ENG_MAX_RANGES 48           /* macro ranges (patch.ts ModuleInst.range) */
#define ENG_MAX_CABLES 255           /* (the HELLO reply carries it in a byte) */
#define MAX_SUM 160                 /* summed inputs (an input of an instance with two or more sources) */
#define MAX_SRC 320                 /* their sources: a shared input reading a per-note output has one per note */
#define ENG_MAX_INST 254u           /* module instances (copies): a shared module has one, a per-note module one per note
                                     * (node_t inst0 is a byte, and copy 0 of the arena is the spare: inst_pool) */
#define ENG_NBUF 1023u              /* signal buffers of ENG_BLOCK samples (a connected output, a summed input) */
#define ENG_MAX_LINES 128u          /* lines (eng_load's lists of them are on the main loop's stack, load_scratch_t) */
#define SCH_KMAX 4u                 /* Reverb kernels with an item of their own (D-1103; a further one runs in m_reverb) */
#define SCH_KIX (ENG_MAX_INST + 1u) /* (the first kernel's place in the schedule's fin and at, after the copies') */
/* the lines of the Delays, reverbs, choruses, strings, combs and granulars: as many as the two line areas hold (line_place) */
#define GRAIN_LEN 44118u            /* GRAIN_SECONDS x ENG_SR */
#define GRAIN_MAX 8
#define GRAIN_OCT 4                 /* the grains' pitch (in + slider) is clamped to +-4 octaves (modules.ts GRAIN_OCT) */
#define GRAIN_SPRAY (ENG_SR / 4u)   /* spray scatters a grain's start by up to this many samples (0.25 s) */
#define RV_LEN 8074u                /* the eight FDN lines (5740), two input allpasses (570) and the 40 ms pre-delay (1764), int16 Q13 */
#define RV_MEM (RV_LEN + 2u * ENG_BLOCK)   /* and its ring of the last block's inputs (D-1103: int32 each), in int16 units */
#define DELAY_LEN 30944u            /* the line of a 700 ms length (dly_samples), every Delay's before the length row (D-375) */
#define DELAY_TIME_TOP (DELAY_REACH_MAX * ENG_ONE)   /* ms: what a Delay's time reaches past the knob's 700 (modules.ts browserMax: the longest length at the lowest rate), kept under modulation; its line limits it as it plays */
#define STR_LEN 1104u               /* ceil(ENG_SR / 40) + 1: the lowest string is 40 Hz, as the reference */
#define CH_LEN 927u                 /* ceil(ENG_SR * 0.021): 12 ms +- 8 ms of sweep */
#define MAX_HELD 128
#define ENG_MAX_ARPS 2               /* Arpeggiator modules of a patch (a third does not load) */
#define ENG_MAX_HARMS 2              /* Harmonizer modules of a patch (#598; a third does not load) */
#define HARM_ZONE 7                  /* the keys under a Harmonizer's split that are its chord buttons (harmonizer.ts HARM_ZONE) */
#define HARM_INV_KEYS 3              /* its inversion keys (`invkeys` on, #1311): buttons HARM_ZONE.. are the 1st..3rd inversion */
#define HARM_INV_AT 17               /* the first inversion key, over the split (F5 over C4; harmonizer.ts HARM_INV_AT) */
#define HARM_ALL (HARM_ZONE + HARM_INV_KEYS)
#define HARM_CHORD_BITS ((1u << HARM_ZONE) - 1u)                        /* the chord buttons of a button mask */
#define HARM_INV_BITS (((1u << HARM_ALL) - 1u) & ~HARM_CHORD_BITS)     /* its inversion keys */
#define HARM_ROOTS 10                /* roots a Harmonizer holds at once (a further one is not played) */
#define HARM_TONES 8                 /* notes of one chord at most (root, 2nd, 3rd, 4th, 5th, 7th, 9th) */
#define HARM_VOICING 8               /* the voicing's reach, inversions up or down */
#define ENG_MAX_TRACKS 16            /* Steps modules of a patch (their notes live in E.trk_note) */
#define ENG_MAX_NOTES 1536           /* the notes of all Steps tracks of a patch, every pattern (patchbin.ts DEVICE.notes) */
#define ENG_KEV (key_memory ? 256u : 64u)                   /* at most an old and new eight-note set for each of sixteen tracks */
#define ARP_HELD 16                  /* keys an arpeggiator holds (arpeggiator.ts ARP_HELD) */
#define ARP_LIST (ARP_HELD * 4u)     /* its notes over four octaves */
#define TEMPO_DEFAULT 120u           /* without a Main module */

#define INC_C4 25469723u            /* 261.6255653 Hz at ENG_SR, u32 phase per sample */
#define DT_MAX 1932735283u          /* 0.45 of a cycle per sample (the reference limits osc to 0.45, cutoff to 0.45 sr) */
#define TURN_PER_RAD 683565276u     /* 2^32 / 2 pi */

typedef int32_t esig_t;

/* the per-sample helpers are forced inline: -Os left mulq / mulr as calls, a sixth of a busy patch's cycles went to the
 * call and return (tools/cpu, npm run cpu-hot) */
#define HOT static inline __attribute__((always_inline))
/* a sample loop of the per-copy path unrolled 4 times (#1072): the same operations in the same order, so the same output;
 * on the FM-1 a taken branch costs about 7.5 cycles, a loop's whole body costs a few (tools/emu/timing.txt) */
#if defined(__clang__)
#define UNROLL4 _Pragma("clang loop unroll_count(4)")
#else
#define UNROLL4
#endif

HOT int32_t mulq(int32_t a, int32_t b, unsigned s) { return (int32_t)(((int64_t)a * b) >> s); }
HOT int32_t mul16(int32_t a, int32_t b) { return mulq(a, b, 16); }
/* rounded to nearest: no bias, which the filter's integrators would turn into a DC offset at low cutoffs */
HOT int32_t mulr(int32_t a, int32_t b, unsigned s) { return (int32_t)(((int64_t)a * b + ((int64_t)1 << (s - 1))) >> s); }
HOT int32_t clampi(int32_t v, int32_t lo, int32_t hi) { return v < lo ? lo : v > hi ? hi : v; }
/* x held to +-l (compares: fminf / fmaxf are library calls in wasm) */
HOT float clampf(float x, float l) { return x > l ? l : x < -l ? -l : x; }
/* 2^x without libm (control rate, D-1111), x held to -126 .. 127: the whole part into the exponent, 2^f of the
 * fraction by the series of e^(f ln 2) to the ninth power (within 1.1e-7) */
static inline float exp2_f(float x)
{
    union { float f; int32_t i; } s;
    int32_t w;
    float f;
    x = x < -126.0f ? -126.0f : x > 127.0f ? 127.0f : x;
    w = (int32_t)x;                                          /* (toward zero, then down: the floor) */
    if ((float)w > x)
        w--;
    f = (x - (float)w) * 0.69314718f;
    s.i = (w + 127) << 23;
    return s.f * (1.0f + f * (1.0f + f * (1.0f / 2.0f) * (1.0f + f * (1.0f / 3.0f) * (1.0f + f * (1.0f / 4.0f) * (1.0f + f * (1.0f / 5.0f)
           * (1.0f + f * (1.0f / 6.0f) * (1.0f + f * (1.0f / 7.0f) * (1.0f + f * (1.0f / 8.0f) * (1.0f + f * (1.0f / 9.0f))))))))));
}

/* x rounded to the nearest whole number (ties to even) for |x| < 2^22: the FPU's own rounding, one add (1.5 x 2^23
 * puts the sum's last mantissa bit at one) */
HOT int32_t round_f(float x)
{
    union { float f; int32_t i; } u;
    u.f = x + 12582912.0f;
    return u.i - 0x4B400000;
}

/* (x << 16) / ENG_SR truncated to 32 bits (a Q16 frequency in Hz -> u32 turns per sample) with two 32-bit divisions
 * instead of a 64-bit one: x = q sr + r, then q 2^16 + floor(r 2^16 / sr) (r < sr < 2^16), equal modulo 2^32 */
HOT uint32_t hz_turns(uint32_t x)
{
    uint32_t q = x / ENG_SR, r = x - q * ENG_SR;
    return (q << 16) + (r << 16) / ENG_SR;
}

/* sum / n as C divides (toward zero), without the 64-bit division (a library call on this core) for a whole block */
HOT int32_t block_mean(int64_t sum, uint32_t n)
{
    if (n == ENG_BLOCK)
        return (int32_t)(sum < 0 ? -((-sum) >> 7) : sum >> 7);
    return (int32_t)(sum / (int64_t)n);
}

/* #806: the LFO, the ADSR's and the envelopes' falling segments and the exp glide work out their curve on the last sample
 * of every ENG_CTL samples of the block and ramp in a line between (modules.ts CTL). A gate edge inside the stretch, or
 * a moving glide input, runs it per sample as before. */
#ifndef ENG_CTL_LOG2
#define ENG_CTL_LOG2 4u
#endif
#define ENG_CTL (1u << ENG_CTL_LOG2)
/* the helpers below are out of line: one call a stretch, and the loops that call them stay as small as before (inlined,
 * they slowed unrelated loops on the rig: docs/ARCHITECTURE.md "Modulation every 16 samples") */
#define CTL_FN static __attribute__((noinline))
/* the block's own work around the voices (#803, render_voice): a path it seldom takes, laid out away from the code every
 * block runs, which the FM-1 fetches through an instruction cache the voices empty every block. ENG_RARE: a function of
 * its own; ENG_RARELY(x): x is seldom true (the compiler moves the code it guards to the end of the function) */
#define ENG_RARE static __attribute__((noinline, cold))
/* ENG_SMALL: code built for size though the audio path reaches it (tools/size_fns.py builds that path for speed): a
 * module's control-rate planning, run once a segment, where flash matters more than its few cycles (clang's minsize) */
#if defined(__clang__)
#define ENG_SMALL __attribute__((minsize))
#else
#define ENG_SMALL
#endif
#if defined(__GNUC__)
#define ENG_RARELY(x) __builtin_expect(!!(x), 0)
#else
#define ENG_RARELY(x) (x)
#endif
/* 1 - (1 - k)^ENG_CTL for a rate k (Q30): ENG_CTL steps of v += k (t - v) as one */
CTL_FN int32_t ctl_rate(int32_t k)
{
    int32_t p = (1 << 30) - k;
    uint32_t j;
    for (j = 0; j < ENG_CTL_LOG2; j++)
        p = mulq(p, p, 30);
    return (1 << 30) - p;
}
/* whether gate[1 .. ENG_CTL - 1] all stay on the side g of the gate threshold (no edge inside the stretch) */
CTL_FN int ctl_keeps(const esig_t *gate, uint32_t g)
{
    uint32_t j;
    for (j = 1; j < ENG_CTL; j++)
        if ((uint32_t)(gate[j] > 32768) != g)
            return 0;
    return 1;
}
/* out[0 .. ENG_CTL - 1]: a Q30 level from v to v1 in even steps, >> 14 (the envelopes' output), the last exactly v1 */
CTL_FN void ctl_ramp30(esig_t *out, int32_t v, int32_t v1)
{
    int32_t st = (v1 - v) >> ENG_CTL_LOG2;
    uint32_t m;
    for (m = 0; m + 1u < ENG_CTL; m++) {
        v += st;
        out[m] = v >> 14;
    }
    out[ENG_CTL - 1u] = v1 >> 14;
}
/* out[0 .. j - 1]: from w0 (the last stretch's value) to w1 on the line, rounded (a pitch hears a step's bias), the last
 * exactly w1 (Q16; j <= ENG_CTL) */
CTL_FN void ctl_ramp16(esig_t *out, int32_t w0, int32_t w1, uint32_t j)
{
    const int32_t d = w1 - w0;
    uint32_t m;
    if (j == ENG_CTL)
        for (m = 0; m + 1u < ENG_CTL; m++)
            out[m] = w0 + ((d * (int32_t)(m + 1u) + (int32_t)(ENG_CTL / 2u)) >> ENG_CTL_LOG2);
    else
        for (m = 0; m + 1u < j; m++)
            out[m] = w0 + d * (int32_t)(m + 1u) / (int32_t)j;
    out[j - 1u] = w1;
}

/* ------------------------------------------------------------------ number helpers */

/* the Random module's values (modules.ts hash32, walkInit, walkStep, walkHold): integer, bit for bit the reference. A walk:
 * every `hold` blocks it picks a new random target (Q15), each block it moves 2 / hold of the way there. */
typedef struct { uint32_t seed; int32_t count, y, t; } walk_t;
static uint32_t hash32(uint32_t x)
{
    x = (x ^ (x >> 16)) * 0x7feb352du;
    x = (x ^ (x >> 15)) * 0x846ca68bu;
    return x ^ (x >> 16);
}
static inline int32_t q15(uint32_t h) { return (int32_t)(h >> 16) - 32768; }
static inline uint32_t lcg(uint32_t s) { return s * 1664525u + 1013904223u; }
static void walk_init(walk_t *w, uint32_t seed)
{
    w->seed = lcg(seed);
    w->count = 0;
    w->t = w->y = q15(w->seed);
}
static void walk_step(walk_t *w, uint32_t hold)          /* one block; hold 1..65535 */
{
    int32_t k = (int32_t)(65536u / hold);
    if (--w->count <= 0) {
        w->count = (int32_t)hold;
        w->seed = lcg(w->seed);
        w->t = q15(w->seed);
    }
    w->y += ((w->t - w->y) * (k > 32768 ? 32768 : k)) >> 15;
}
/* a part's drift in Q16 octaves (engine.ts render: y drift 1092 / 3276800, truncated). |y| <= 32768 and drift <= 255, so
 * y drift fits 32 bits; 1092 / 3276800 = 273 / 819200 gives the same quotient, in 32 bits while y drift 273 does */
static int32_t flaw_drift(int32_t y, uint32_t drift)
{
    int32_t p = y * (int32_t)drift;
    if (p >= -7866000 && p <= 7866000)
        return p * 273 / 819200;
    return (int32_t)(((int64_t)p * 1092) / 3276800);
}

/* blocks between a walk's targets at `rate` Hz (Q16): round(ENG_SR / (128 rate)), 1..65535 */
static uint32_t walk_hold(int32_t rate)
{
    uint64_t r = rate < 655 ? 655u : (uint64_t)rate, h = ((((uint64_t)ENG_SR << 17) / (128u * r)) + 1u) >> 1;
    return h < 1u ? 1u : h > 65535u ? 65535u : (uint32_t)h;
}

/* blocks between a part drift's targets: walk_hold(0.5 Hz) (engine.ts DRIFT_RATE) */
#define DRIFT_HOLD ((uint32_t)(((((uint64_t)ENG_SR << 17) / (128u * 32768u)) + 1u) >> 1))

/* base * 2^(x / 65536), saturating at 2^32 - 1. base: a phase increment, x: octaves Q16.16. The mantissa m (Q28, 1..2) is
 * interpolated in 32 bits (a step of EXP2_T is under 2^21, times r < 2^8). v = base m / 2^28 is shifted in 32 bits when it
 * fits them (base under about 2^31: every phase increment), the 64-bit shifts only otherwise: a modulated pitch works this
 * out every sample (#453). The same results as the 64-bit form (firmware/test/exact_test.c checks them). */
HOT uint32_t exp2_scale_in(uint32_t base, int32_t x)
{
    int32_t n = x >> 16;
    uint32_t i = ((uint32_t)x >> 8) & 255u, r = (uint32_t)x & 255u;
    uint32_t m = EXP2_T[i] + (((EXP2_T[i + 1u] - EXP2_T[i]) * r) >> 8);
    uint64_t p = (uint64_t)base * m;
    uint32_t hi = (uint32_t)(p >> 32), v;
    if (hi >> 28) {                                     /* v >= 2^32 */
        if (n >= 0)
            return 0xFFFFFFFFu;
        return -n >= 64 ? 0u : (uint32_t)((p >> 28) >> -n);
    }
    v = (hi << 4) | ((uint32_t)p >> 28);
    if (n >= 0) {
        if (n >= 32 || (n && v >> (32 - n)))
            return 0xFFFFFFFFu;
        return v << n;
    }
    return n <= -32 ? 0u : v >> -n;
}

static uint32_t exp2_scale(uint32_t base, int32_t x) { return exp2_scale_in(base, x); }

/* An oscillator's phase increment along a block (#461): exact at every INC_SPAN-th sample, a straight line in between, so
 * a moving pitch (vibrato) costs one exp2_scale per INC_SPAN samples instead of one per sample. A span's line runs from
 * the increment at its first sample toward the one at the next span's first sample (the block's last sample for the last
 * span). A pitch that does not move gives the exact increment at every sample. modules.ts incRamp does the same.
 * inc_start at the block's start, then inc_span for each span in turn, e the sample its line runs toward: the span's first
 * increment, r->d the step per sample. off: the octaves added to the pitch (Q16). INC_LOOP runs a loop over the block's
 * samples i with the increment in dt_. */
#define INC_SHIFT 3
#define INC_SPAN (1u << INC_SHIFT)
typedef struct {
    uint32_t b;                                         /* the increment at the last span's end */
    int32_t d, p;                                       /* the step per sample, the pitch at the last span's end */
} inc_ramp_t;

static inline uint32_t inc_at(int32_t x)
{
    uint32_t dt = exp2_scale(INC_C4, x);
    return dt > DT_MAX ? DT_MAX : dt;
}

static inline void inc_start(inc_ramp_t *r, const esig_t *pitch, int32_t off)
{
    r->p = pitch[0];
    r->b = inc_at(r->p + off);
}

static inline uint32_t inc_span(inc_ramp_t *r, const esig_t *pitch, int32_t off, uint32_t e)
{
    uint32_t a = r->b;
    if (pitch[e] != r->p) {
        r->p = pitch[e];
        r->b = inc_at(r->p + off);
        r->d = ((int32_t)r->b - (int32_t)a) >> INC_SHIFT;   /* (both at most DT_MAX < 2^31) */
    } else
        r->d = 0;
    return a;
}

#define INC_END(i) ((i) + INC_SPAN < n ? (i) + INC_SPAN : n)         /* the span's end */
#define INC_TO(e) ((e) < n ? (e) : n - 1u)                           /* the sample its line runs toward */
#define INC_LOOP(r, off)                                                                \
    for (i = 0, inc_start(&(r), pitch, (off)); i < n;)                                  \
        for (uint32_t e_ = INC_END(i), dt_ = inc_span(&(r), pitch, (off), INC_TO(e_)); i < e_; i++, dt_ += (uint32_t)(r).d)

/* sin(2 pi phase), phase u32 turns -> Q16 */
static int32_t sin_turn(uint32_t ph)
{
    uint32_t i = ph >> 22, fr = (ph >> 6) & 0xFFFFu;
    int32_t s0 = SIN_T[i], s1 = SIN_T[i + 1u];
    return (s0 + (int32_t)(((int64_t)(s1 - s0) * fr) >> 16)) >> 14;
}

static inline int32_t round_q16(int32_t v) { return (v + 32768) >> 16; }   /* Math.round for the integer params */

/* floor(t * 2^16 / dt) for t < dt, the poly-BLEP's position inside the step, without a 64-bit division per edge: the
 * reciprocal R = floor(2^48 / dt) is worked out once per increment (`rc` caches it: rc[0] the dt, rc[1] R), then
 * q = floor(t R / 2^32) is at most one short of the quotient (t R / 2^32 <= t 2^16 / dt < t R / 2^32 + 1) and one compare
 * fixes it. Increments up to 2^16 (under 0.7 Hz) take the 32-bit division, where t << 16 still fits (R would not). Exact. */
HOT uint32_t blep_pos(uint32_t t, uint32_t dt, uint32_t *rc)
{
    uint32_t q;
    if (dt <= 65536u)
        return (t << 16) / dt;
    if (rc[0] != dt) {
        rc[0] = dt;
        rc[1] = (uint32_t)((1ull << 48) / dt);
    }
    q = (uint32_t)(((uint64_t)t * rc[1]) >> 32);
    if ((uint64_t)(q + 1u) * dt <= (uint64_t)t << 16)
        q++;
    return q;
}

/* poly-BLEP residual, phase t and increment dt in u32 turns -> Q16 (rc: blep_pos's cache, one per phase) */
HOT int32_t poly_blep(uint32_t t, uint32_t dt, uint32_t *rc)
{
    if (dt == 0u)
        return 0;
    if (t < dt) {
        int32_t u = (int32_t)blep_pos(t, dt, rc);
        return 2 * u - (int32_t)(((int64_t)u * u) >> 16) - ENG_ONE;
    }
    if (t > 0u - dt) {
        int32_t u = (int32_t)blep_pos(0u - t, dt, rc);      /* -(t - 1) / dt */
        return (int32_t)(((int64_t)u * u) >> 16) - 2 * u + ENG_ONE;
    }
    return 0;
}

/* the waveforms of modules.ts wave(): 0 sine, 1 triangle, 2 saw, 3 square. phase and pw in u32 turns */
HOT int32_t wave_tri(uint32_t ph)
{
    int32_t s = (int32_t)ph;
    uint32_t a = s < 0 ? 0u - (uint32_t)s : (uint32_t)s;     /* |phase - round(phase)| in 2^32 */
    return (int32_t)(a >> 14) - ENG_ONE;
}
HOT int32_t wave_saw(uint32_t ph, uint32_t dt, uint32_t *rc) { return (int32_t)(ph >> 15) - ENG_ONE - poly_blep(ph, dt, rc); }
HOT int32_t wave_square(uint32_t ph, uint32_t dt, uint32_t pw, uint32_t *rc)
{
    int32_t v = ph < pw ? ENG_ONE : -ENG_ONE;
    v += poly_blep(ph, dt, rc);
    v -= poly_blep(ph - pw, dt, rc);                      /* the same increment: one cache serves both edges */
    return v;
}
HOT int32_t wave_shark(uint32_t ph, uint32_t dt, uint32_t *rc)
{
    return (wave_tri(ph) + wave_saw(ph, dt, rc)) >> 1;
}

/* rc: two words of blep_pos cache for this phase */
static int32_t wave(int32_t kind, uint32_t ph, uint32_t dt, uint32_t pw, uint32_t *rc)
{
    switch (kind) {
    case 0:
        return sin_turn(ph);
    case 1:
        return wave_tri(ph);
    case 2:
        return wave_saw(ph, dt, rc);
    case 4:
        return wave_shark(ph, dt, rc);
    case 5:
        return -wave_saw(ph, dt, rc);
    default:
        return wave_square(ph, dt, pw, rc);
    }
}


/* The Oscillator's analog shape (#673, modules.ts analogShape / waveAnalog) for one block: the saw's curve
 * r = p T(c p) / T(c) with T(x) = (1 - e^-x) / x from ANALOG_SAWC_T, 1 / T(c) and the mean of 2 r - 1 from their series
 * (c / 2 + c^2 / 12 - c^4 / 720, c / 6 - c^3 / 360: under 1e-6 off at c = 0.455); the reset's dip; the triangle's peak and
 * slopes; the pulse width. */
typedef struct {
    uint32_t cs;                 /* c in table steps per turn: x / (1 / 256) = c p 256, u32 of 128 table steps */
    uint32_t inv2;               /* 2 / T(c), Q30 (so mulhu(2 T, inv2) = T / T(c) in Q30) */
    int32_t c, off;              /* c Q16, 1 + the mean of 2 r - 1 (Q16) */
    int32_t h, hb;               /* the dip, 1 + h / 2 (the reset's step with the dip's first half), Q16 */
    uint32_t dwi, dwf, ek;       /* the dip's length in samples: dwi + dwf / 2^32; ek > 2 + that: the edge test's span */
    uint32_t pk, kup, kdn;       /* the triangle's peak (u32 turns), its rising and falling slopes (2^49 / turns) */
    uint32_t pw;                 /* the pulse width, u32 turns */
} ana_t;

#define Q30(x) ((int64_t)((x) * 1073741824.0 + 0.5))
/* the pulse width with its offset (#673), Q16 -> u32 turns */
static uint32_t ana_pw(int32_t amt, const int16_t *tol, int32_t pw_q)
{
    return (uint32_t)clampi(pw_q + ((mul16(ANALOG_PWO_Q16, amt) * tol[3]) >> 15), 3277, 62259) << 16;
}

/* dw: the dip's length in samples, Q16 (twice the plain path's at the FM path's doubled rate) */
static void ana_init(ana_t *a, int32_t amt, const int16_t *tol, uint32_t dw, int32_t pw_q)
{
    int32_t c = mul16(mul16(ANALOG_CURVE_Q16, amt), ENG_ONE + ((ANALOG_TOL_Q16 * tol[0]) >> 15)), sk;
    int32_t c30, c2, c3;
    if (c < 7)                                           /* (1e-4, as modules.ts) */
        c = 7;
    c30 = c << 14;                                       /* c <= 0.46: c^n in Q30 fit */
    c2 = mulq(c30, c30, 30);
    c3 = mulq(c2, c30, 30);
    a->c = c;
    a->cs = (uint32_t)c << 17;
    a->inv2 = (uint32_t)((1 << 30) + (c30 >> 1) + mulq(c2, (int32_t)Q30(1.0 / 12), 30) - mulq(mulq(c2, c2, 30), (int32_t)Q30(1.0 / 720), 30)) << 1;
    a->off = ENG_ONE + ((mulq(c30, (int32_t)Q30(1.0 / 6), 30) - mulq(c3, (int32_t)Q30(1.0 / 360), 30)) >> 14);
    a->h = mul16(mul16(ANALOG_DIP_Q16, amt), ENG_ONE + ((ANALOG_TOL_Q16 * tol[1]) >> 15));
    a->hb = ENG_ONE + (a->h >> 1);
    a->dwi = dw >> 16;
    a->dwf = dw << 16;
    a->ek = a->dwi + 3u;
    sk = (mul16(ANALOG_SKEW_Q16, amt) * tol[2]) >> 15;
    a->pk = 0x80000000u + (uint32_t)(sk * 65536);
    a->kup = (0xFFFFFFFFu / (a->pk >> 15)) << 2;           /* 2^49 / pk (to 1 / 2^16) */
    a->kdn = (0xFFFFFFFFu / ((0u - a->pk) >> 15)) << 2;
    a->pw = ana_pw(amt, tol, pw_q);
}
#undef Q30

static inline uint32_t mulhu(uint32_t a, uint32_t b) { return (uint32_t)(((uint64_t)a * b) >> 32); }

/* the curved saw: band-limited reset (polyBLEP, the dip's first half with it), corner (polyBLAMP) and dip's end (polyBLEP).
 * `a` by value: an inlined copy the compiler keeps in registers (a pointer's fields would be loaded again after each store
 * to the output, which may alias them) */
HOT int32_t ana_saw(uint32_t ph, uint32_t dt, const ana_t a, uint32_t *rc)
{
    uint32_t x = mulhu(ph, a.cs), i = x >> 25;
    int32_t t = ANALOG_SAWC_T[i] + (((ANALOG_SAWC_T[i + 1u] - ANALOG_SAWC_T[i]) * (int32_t)((x >> 16) & 511u)) >> 9);
    int32_t v = (int32_t)(mulhu(ph, mulhu((uint32_t)t << 1, a.inv2)) >> 13) - a.off;
    if (ph + dt < dt * a.ek || dt > 0x30000000u) {        /* -dt <= ph < (ek - 1) dt, more than the dip and its end:
                                                           * (ek dt wraps above a quarter of a turn a sample) */
        uint32_t w = dt * a.dwi + mulhu(dt, a.dwf);
        if (w > 0x40000000u)
            w = 0x40000000u;
        if (ph < dt || ph > 0u - dt) {                    /* the reset */
            int32_t u, b, y;
            if (ph < dt) {
                u = (int32_t)blep_pos(ph, dt, rc);
                b = 2 * u - (int32_t)(((int64_t)u * u) >> 16) - ENG_ONE;
            } else {
                u = (int32_t)blep_pos(0u - ph, dt, rc);
                b = (int32_t)(((int64_t)u * u) >> 16) - 2 * u + ENG_ONE;
            }
            y = ENG_ONE - u;
            y = mul16(mul16(y, y), y);                    /* x^3; the corner: 2 c dt x^3 / 6 */
            v += mul16((int32_t)(((int64_t)a.c * dt) >> 31), mul16(y, 10923)) - mul16(a.hb, b);
        }
        if (ph < w)                                       /* the dip, and its end */
            v -= a.h;
        v += mul16(a.h >> 1, poly_blep(ph - w, dt, rc));
    }
    return v;
}

HOT int32_t ana_tri(uint32_t ph, const ana_t a)
{
    return ph < a.pk ? (int32_t)(mulhu(ph, a.kup)) - ENG_ONE : ENG_ONE - (int32_t)(mulhu(ph - a.pk, a.kdn));
}

/* modules.ts waveAnalog: the kinds of wave() */
HOT int32_t ana_wave(int32_t kind, uint32_t ph, uint32_t dt, const ana_t a, uint32_t *rc)
{
    switch (kind) {
    case 0:
        return sin_turn(ph);
    case 1:
        return ana_tri(ph, a);
    case 2:
        return ana_saw(ph, dt, a, rc);
    case 4:
        return (ana_tri(ph, a) + ana_saw(ph, dt, a, rc)) >> 1;
    case 5:
        return -ana_saw(ph, dt, a, rc);
    default:
        return wave_square(ph, dt, a.pw, rc);
    }
}

/* log2 of a Q16 value (or of any positive integer: the offset cancels in ratios), Q16 */
static int32_t log2_q16(uint32_t x)
{
    uint32_t n, m, i, r;
    if (!x)
        return -(32 << 16);
    n = 31u - (uint32_t)__builtin_clz(x);
    m = (x << (31u - n)) & 0x7FFFFFFFu;                  /* the mantissa's fraction, 31 bits */
    i = m >> 23;
    r = (m >> 7) & 0xFFFFu;
    return (int32_t)(n << 16) + (int32_t)(LOG2_T[i] + (uint32_t)(((uint64_t)(LOG2_T[i + 1u] - LOG2_T[i]) * r) >> 16));
}

/* 2^(e / 65536) as an integer (a Q16 value), saturating */
static uint32_t exp2_q16(int32_t e)
{
    int32_t n = e >> 16;
    uint32_t fr = (uint32_t)e & 0xFFFFu, i = fr >> 8, r = fr & 255u;
    uint64_t m = EXP2_T[i] + (uint32_t)(((uint64_t)(EXP2_T[i + 1u] - EXP2_T[i]) * r) >> 8);   /* Q28 */
    if (n < 0)
        return 0;
    if (n > 31)
        return 0x7FFFFFFFu;
    m = (m << n) >> 28;
    return m > 0x7FFFFFFFu ? 0x7FFFFFFFu : (uint32_t)m;
}

static uint32_t isqrt32(uint32_t x)
{
    uint32_t r = 0, b = 1u << 30;
    while (b > x)
        b >>= 2;
    for (; b; b >>= 2) {
        if (x >= r + b) {
            x -= r + b;
            r = (r >> 1) + b;
        } else
            r >>= 1;
    }
    return r;
}

/* a parameter's position in its range as Q16 0..1: linear, or logarithmic for the cutoff (plog 2: bent, the position is
 * the square root of the octave fraction, so the low end gets more of the knob) */
static int32_t unit_of(const def_t *d, uint32_t j, int32_t v)
{
    int32_t lo = d->pmin[j], hi = d->pmax[j];
    v = clampi(v, lo, hi);
    if (d->plog && d->plog[j]) {
        int32_t l0 = log2_q16((uint32_t)lo);
        int32_t t = (int32_t)(((int64_t)(log2_q16((uint32_t)v) - l0) << 16) / (log2_q16((uint32_t)hi) - l0));
        return d->plog[j] != 2 ? t : t >= ENG_ONE ? ENG_ONE : (int32_t)isqrt32((uint32_t)t << 16);   /* (at the top t << 16 is 2^32: 0 in 32 bits, which read a cutoff at its maximum as at its minimum, #396) */
    }
    return (int32_t)(((int64_t)(v - lo) << 16) / (hi - lo));
}

static int32_t value_of(const def_t *d, uint32_t j, int32_t u)
{
    int32_t lo = d->pmin[j], hi = d->pmax[j];
    u = clampi(u, 0, ENG_ONE);
    if (d->plog && d->plog[j]) {
        int32_t l0 = log2_q16((uint32_t)lo), t = d->plog[j] == 2 ? (int32_t)(((int64_t)u * u) >> 16) : u;
        return clampi((int32_t)exp2_q16(l0 + (int32_t)(((int64_t)t * (log2_q16((uint32_t)hi) - l0)) >> 16)), lo, hi);
    }
    return lo + (int32_t)(((int64_t)u * (hi - lo)) >> 16);
}

/* ------------------------------------------------------------------ engine state */
/* a Speak copy's line (#1553, speak.ts SpeakState): its phrases (the record's data), the segment playing (each track's
 * target a, its glide's end b, the tracks that hold: bit k; its length and transition times, samples), each track's value
 * where the segment started and the outputs' at the last block's end, the phoneme's data byte and part, samples into the
 * segment and since the last pause, the mode (0 idle, 1 playing, 2 holding the last phoneme, 3 releasing), the gate */
typedef struct {
    uint8_t data[SPEAK_NDATA];
    float a[10], b[10], from[10], prev[10];
    uint32_t len, tf, tp, ta, hold, t, td;
    uint8_t pos, sub, mode, gate;
    uint8_t cur, phr;                /* mode `word`: the data byte the next word starts at, the phrase it is in (0 none) */
} speak_t;
_Static_assert(sizeof(speak_t) == SPK_LINE, "speak.ts SPEAK_LINE");
ENG_RARE void speak_init(speak_t *s, const uint8_t *data);

/* one running copy of a module: its buffers, effective parameters and DSP state. A shared module has one, a per-voice
 * module one per voice (engine.ts: Inst) */
typedef struct {
    uint8_t sum0, nsum;              /* its summed inputs in E.sum[] */
    int32_t *eff;                    /* its type's npar effective values, in par_pool (par_spare until it loads) */
    const esig_t *in[MAX_IN];
    esig_t *out[MAX_OUT];
    union {
        struct { uint32_t phase; int32_t s1, y1, y2, pm1, xb, ap[8]; uint32_t ph[4], rc[5][2]; int16_t tol[4]; } osc;   /* s1: last sync sample; FM mode: feedback history, pm interpolation, decimator; ph: unison voices 2..5 (plain path); rc: their blep_pos caches, kept across blocks; tol: the part's analog tolerances, Q15 (modules.ts analogTol) */
        struct { uint32_t seed; walk_t w; uint32_t held_seed; int32_t held, clock; } rnd;   /* seed: engine.ts instSeed */
        struct { uint32_t phase, seed; int32_t held; uint32_t since; int32_t interval; uint16_t ticks; uint8_t clk_hi, rst_hi, wraps, wok; int32_t from, last, wl; } lfo;   /* interval: clock edge distance in samples, Q8; wraps: cycles ended since the last snap; from, last: the random wave's start and its last value; wl: the output at the last stretch's end (#806), set (wok) at the first block from the wave where it starts */
        struct { int32_t y; } gld;         /* Q24 */
        struct { uint32_t seed; int32_t y; } noise;   /* y: the colour one-pole, Q24 */
        struct { float ic1[3], ic2[3]; } vow;         /* three band passes (float in steps of Q16, D-1112) */
        struct { uint32_t phase; int32_t ap[4], fbv; } phs;   /* the sweep LFO, the four allpasses' states and the feedback sample (Q20) */
        struct { int32_t held, cnt, xb, ap[16]; } crush;   /* xb, ap: the 2x oversampling (os_up / os_down) */
        struct { int32_t xb, ap[16], dx, dy; } shp;   /* dx, dy: the DC filter's previous input (Q16) and output (Q28) */
        struct { int32_t v, ka, kd, kr, ainc, ad, ar; uint8_t stage, prev, ok; } adsr;   /* k*: the A D R the rates (ainc, ad, ar) were
                                                                                       * worked out for, ok: which are (the divisions run only on a change) */
        struct { float ic1, ic2, jc1, jc2; } flt;     /* stage 1 and stage 2 integrators (float in steps of Q16, D-1112) */
        struct { float s[4]; } lad;                   /* the four one-pole states (float in steps of Q16, D-1112) */
        struct { int32_t env, lvl; uint32_t hold; } dyn;   /* the peak follower, Q24; SIDE = MIDI (D-1273, dyn_midi): the held level (Q16) and the samples it still holds */
        struct { esig_t *buf; int32_t g, cm, pm, c[LIMIT_AHEAD / LIMIT_CHUNK]; uint8_t w; } lim;   /* Limiter (#1019): its lookahead line, the gain (Q30), the peak of the chunk being filled and of the line's chunks (pm: the largest of c), the line's next place */
        struct { dx7_t *s; } dx7;     /* DX7 (#1338): its voice state, its line (dx7.h dx7_t, LINES.dx7) */
        struct { speak_t *s; } spk;   /* Speak (#1553): its phrases and state, its line (speak_t, LINES.speak) */
        struct { esig_t *buf; uint32_t w, len; } stu;     /* Stereo utility (#1324): its two delay lines (the left, then the right; len samples each, 0 for none: stu_len), their next place */
        struct { int32_t env, lc, hc, pk, prev, y; uint32_t cnt; int32_t frac, t; uint8_t trig, arm, valid; } esp;   /* Q24: the envelope, the band pass's one-poles, its peak hold, its previous sample, the glided pitch; samples since the last crossing, that crossing's fraction (Q16), the measured pitch (Q16 octaves) */
        struct { float u[6], v[6], r[6], b[6]; int32_t kdec, kdamp, kbr; uint8_t ok; } mod;   /* the modal resonators' state pairs (float in steps of Q16,
                                                    * D-1112), the modes' radii and input gains for kdec kdamp kbr (ok: worked out) */
        struct { int32_t a[8], b[8], ia; uint32_t phase; } fs;   /* the Hilbert chains (w1 w2 per section), chain A's delayed sample, the quadrature oscillator */
        struct { struct grain_line *ln; uint32_t w, acc, seed; uint8_t prev; } gr;   /* acc: grains per sample, Q24 */
        struct { int16_t *buf; int64_t cur; uint32_t len, w, t, seen, beat; int32_t rate; uint32_t ring[DELAY_CLK_PPQN]; uint8_t prev, rk, ph, tp; } dly;   /* len: its line's samples, from its length (dly_samples); cur 64 bits (a long line is more samples than Q16 holds in 32) */   /* t, ring, seen, beat: the clock tempo; cur, rate: the read position's distance behind w (samples Q16, 0 = not yet set) and its glide (dly_glide); rk, ph: a lower rate (#659, dly_slow): the rate step's k the line holds (0 none yet), the sample within a line sample; tp: Tape on (#660, dly_tape) */
        struct { int16_t *buf; uint16_t li[8], ai[2], pi, oct; float lp[8]; uint32_t ph[2]; float gain[8]; int32_t size, kp[6]; uint8_t gains_ok, frozen, hw, kdone; uint16_t still, hold; } rev;   /* FDN indices/phases; the damping states (float, steps of the lines); decay gains cached until effective size/freeze changes; D-1103: the settings of the block before (kp, the kernel's), the ring's next place (hw), the kernel already run this block (kdone); D-1109 (reverb_kernel's drain): the loudest wet sum since the last input, in bits above one step of the lines (oct), the samples since that input / 16 (still: 23 s, past the longest wait), the samples a tail takes to fall 6 dB (hold: at most 28,300). The 136 bytes the union has (the Delay's) */
        struct { int32_t v; uint32_t t; int32_t rk[4], inc[4], k[4]; uint32_t len[4]; uint8_t stage, prev, ok; } env;  /* Q30, like the ADSR; t: samples
                                                    * in the segment; rk, inc, k, len, ok: segments 1 2 3 and release, as m_adsr */
        rate_env_t rateenv;
        struct { int32_t v, rk, inc, k; uint32_t t, len; uint8_t stage, prev, cst; } env8;   /* Q30, as env; one step's rates
                                                    * cached (cst: its step, 0 none; rk: the rate they are for): worked out
                                                    * again when the step changes or its rate moves */
        struct { int16_t *buf; uint32_t w, seed; int32_t lp, s1, err, burst, blen, cnt; uint16_t peak, ppeak, zc; uint8_t ex, mode; int8_t zk; } str;   /* the String's and the Comb's line with its exponent and loop state (str_run) */
        struct { uint32_t ph[2]; int32_t s1; const uint8_t *tab; } wt;   /* ph: the phases of the table's even and odd frames (equal unless a custom table's pair is shifted apart, m_wavetable); tab: the patch's wavetables (wt_load, 0 none) */
        struct { uint32_t phase, r; int32_t s1; uint8_t odd; } pd;   /* r: the resonance sine's phase, restarted every cycle; odd: the second waveform's cycle */
        struct { int16_t *buf; uint32_t w, phase; } ch;
        struct { uint32_t seed; int32_t c1, r1, y, period, since, gleft; int8_t pos, down; } seq;
        /* Steps (modules.ts StepsState): half ticks since the step (-1: the step came half a tick after a tick), the step
         * (-1: the next is the first), times round the pattern, visit: ordinal within the traversal, half: samples to a step half a tick after a tick (1/64),
         * a swung step waiting (samples, which), clk mode's edge distance; slen / sst: the step's length and samples since
         * it began (live recording rounds to the nearest step); skip: a step recorded ahead, its notes not played again
         * when reached; hit: 1 / 2 (accented) = sound now (eng_steps_hit); pitch / vel: the outputs' held values (Q16, the
         * last note that started); the notes sounding are the track's (E.trk_snd); rmute: the drum rows muted (#1510,
         * D-1551), as their notes (bit n & 31 of rmute[n >> 5]: note n starts nothing; runtime, never saved, as mute) */
        struct { uint32_t seed, loop, pass; int32_t c1, r1, since, period, half, pend, slen, sst, pitch, vel; uint32_t rmute[4]; int16_t count; int8_t pos, pstep, skip; uint8_t run, gap, mute, hit, skipn, visit; } stp;   /* y: the glide one-pole, Q24; period / since: clock edge distance in samples (since -1 before the first edge); pass: trig conditions' passes of the pattern (#674, modules.ts StepsState.pass) */
        /* Drum map (modules.ts DrumMapState): its rows' velocities (Q16), the rows whose gate is up, the rows that restart
         * this block (a low first sample) */
        struct { int32_t vel[DRUMMAP_NOUT / 2]; uint32_t held[4]; uint8_t gate, gap, fell; } dm;   /* fell: let go since the last
                                                    * block; held: with repeat on (#184), the keys down (bit k & 31 of held[k >> 5]) */
        struct { int32_t count, c1, r1; } cdv;
        struct { int32_t c1, r1, left; int16_t count; int8_t pos; uint8_t hit, run; } euc;   /* Euclid: clock / reset's last samples, samples the outputs stay up (the engine's clock), ticks since the step, the step (-1: the next is the first), 0 rest / 1 hit / 2 accented hit, the transport as the last block saw it */
        struct { int32_t v, c1; } sh;
        struct { uint32_t rnd, rnd0; uint8_t reg, pat, c1, r1; } shr;   /* Shift register: the flip stream and where a reset restarts it; the stages (s1 in bit 7), the pattern a reset restores, clock / reset high at the previous sample */
        struct { uint8_t hi; } cmp;   /* Comparator: gt is high */
        struct { uint8_t hi; } nto;   /* Note Out: its gate is high (m_nout) */
        smp_voice_t smp;              /* Sampler (D-1612): where it plays its stored sample (m_sampler) */
        struct { float vac, y1, y2; int32_t t1; } lpg;   /* Low pass gate: the vactrol (0..1), the two one-poles (steps of Q16), strike at the previous sample */
        struct { float s1, s2, c[6]; int32_t key[4]; uint8_t ok; } eq;   /* EQ (#1107): the filter's two states (steps of Q16), its six numbers (eq_design), the shape, freq, gain and q they are for (ok: worked out) */
        struct { int32_t rem, t1; } pls;
        struct { int32_t w[SELECT_NOUT - 1]; int8_t k; uint8_t fading; } sel;   /* Selector: each input's weight (Q16), the position (-1: none yet) */
        struct { int32_t cvel[ARP_HELD]; uint32_t pend_pos, wait, late, steps, j, cycle, o_ticks, o_frac;
                 uint8_t cnote[ARP_HELD], ncyc, pend, fit, fit_run; } arp;   /* Arpeggiator (arp_block; here, so the engine's
                 * own RAM does not grow, #1010, #1012): swing's step waiting (pend: the step, wait: samples after its
                 * time) and how late the sounding note started; the bar rates: they ran in the last block (fit), aligned
                 * to the transport (fit_run), the pass's keys (cnote, cvel, ncyc) and steps, its next step, its number
                 * since the transport started, where a pass started while stopped (ticks, the clock's phase in the tick) */
    } s;
} inst_t;
/* note n of a drum row muted on the Steps instance (#1510, engine.h eng_steps_row_mute) */
#define STP_ROW_MUTED(it, n) ((it)->s.stp.rmute[(uint32_t)(n) >> 5] >> ((uint32_t)(n) & 31u) & 1u)

typedef struct {
    uint8_t type, disabled_inputs;
    uint16_t conn;                   /* bit i: input i has a cable (the Selector has 11 inputs) */
    uint8_t morph;                   /* this module has a B side; legacy binaries morph every module */
    uint8_t bypass;                  /* 1: process() is skipped, the outputs copy the through input (DEFS[].thru) or are silent */
    uint8_t inst0, ninst;            /* its instances in inst_pool[]: one per part of its poly group, else one */
    uint8_t grp;                     /* its poly group (E.grp[]): 0 = it runs once and plays the shared keyboard */
    uint8_t cvp;                     /* bit s: parameter input s (p1, p2) has a cable and parameters in the matrix (eng_load,
                                      * for apply_cv; in what was padding, so a node is no larger) */
    uint16_t side;                   /* bit i: input i has side routes (input_map[i] != 0; eng_load, for apply_cv) */
    uint32_t map[2];                 /* the matrix: bit j of map[s] = source s (p1, p2) controls parameter j */
    uint32_t input_map[MAX_IN];      /* additional side-input destinations, independent of fixed links */
    int32_t att[2];                  /* attenuverters of p1, p2: Q16, -2..2 (patch.ts DEPTH_MAX, #526) */
    int32_t *par;                    /* its type's npar values in par_pool, then, when E.has_b, the morph B side (PARB): npar unit
                                      * positions (0..65535 of the range, octaves for a log parameter); par_spare until it loads */
    uint32_t over;                   /* bit j: parameter j's B side is past pmax (a stretch, DEF_TOP): PARB(nd)[j] is B - pmin in 1/2048 */
    uint32_t ranged[2];              /* bit j: input p1 / p2 has a macro range on parameter j (the entry is in E.ranges) */
    uint8_t trk;                     /* a Steps module: its track (E.trk_first / trk_n / trk_snd) */
    uint8_t locked;                  /* a P-lock (#524) can set one of its parameters (apply_cv: lock_base) */
    uint8_t ksrc;                    /* a Drum map: where its keys come from (0 none, 1 the keys, 2 + a Steps module's or an
                                      * Arpeggiator's index); a Steps module: 1 = a cable from Main's keys into its keys in
                                      * (engine.ts fed); an Arpeggiator: 0 Main's keys, 2 + the Steps module cabled into its
                                      * keys in (engine.ts ArpRun.feed: it plays that track's notes) */
    uint8_t fxrun;                   /* an effect's target (fx_effect): 1 + its run (fx.run), 0 an ordinary module (in what
                                      * was the node's last padding byte, so a node is no larger) */
} node_t;
/* Only the rack's effects (format 66) or a validated master bus (55..65) opt into spillover. No node/instance arena
 * layout change: static, the bus's 4 x 8 runs.
 * gain: 1024 samples from dry to effect; fade: Q30, bounded by two seconds for a
 * frozen or self-sustaining tail. Each target of an effect advances its own identical ramp.
 * quiet: consecutive OFF samples whose natural tail stayed within IDLE_Q16 at mix qmix (m_fx ends it).
 * clr: FX_CLEAR_STEP chunks of an ended tail's line still to clear (fx_clear). */
#define FX_RAMP 1024u
#define FX_FULL (1u << 30)
#define FX_FADE_STEP ((FX_FULL + 2u * ENG_SR - 1u) / (2u * ENG_SR))
typedef struct { uint32_t fade, quiet; int32_t qmix; uint16_t gain; uint8_t tail, clr; } fx_run_t;
static struct {
    uint32_t on;                        /* bit e: effect e is on */
    uint8_t count, nrack, legacy;       /* the effects, the drawers; legacy: they are a format 55..65 bus's stages */
    uint8_t run_eff[ENG_FX_RUNS];       /* a run's effect */
    uint8_t run_mod[ENG_FX_RUNS];       /* a run's module: effect e's targets are n[e] from first[e] */
    uint8_t device[ENG_FX_EFFECTS], first[ENG_FX_EFFECTS], n[ENG_FX_EFFECTS];
    uint8_t page[ENG_FX_STAGE_COUNT];   /* legacy: each stage's first page */
    uint8_t rack[ENG_FX_DRAWERS][3];    /* a drawer's owner, first effect and effect count */
    fx_run_t run[ENG_FX_RUNS];
} fx;

/* a node's morph B side: right after its parameters (eng_load gives it twice its type's npar when the patch has one) */
#define PARB(nd) ((nd)->par + DEFS[(nd)->type].npar)

/* a macro range: input `pin` (0 p1, 1 p2) of module `mod` moves parameter `par` between lo and hi (0..255 of the range,
 * octaves for a log parameter, morph_unit space) instead of adding to its base; `bi` (format 49, #526: bit 7 of the pin
 * byte, patchbin.ts RANGE_BIPOLAR): the input's -1..1 spans the ends, not 0..1 */
typedef struct { uint8_t mod, pin, par, lo, hi, bi; } range_t;
#define RANGE_BIPOLAR 0x80u

typedef struct {
    esig_t *dst;
    uint16_t first, n;       /* sources in sum_src[]; n | SUM_SCL: a scaled sum (#1475, render_item) */
} sum_t;
/* a sum a scaled cable feeds (#1475, ENG_SCALED): its sources' gains and its offset are in E.sclw from E.sum_w[first]
 * (eng_load), not their weights */
#define SUM_SCL 0x8000u

/* a part: the note it plays (what the Part module, or the Main module for the shared keyboard, outputs) plus what the
 * allocator needs (engine.ts VoiceState). (A "voice" in the panel's words is a whole patch, eng_t.) */
typedef struct {
    int32_t pitch, gate, vel;
    int32_t jump;                    /* the last pitch step, octaves Q16 (the Part module's jump output) */
    uint8_t note, on, retrig;        /* note: the last key it played (255: none yet); on: a key holds it; retrig: taken over
                                        while sounding, this block's gate starts with one low sample */
    uint8_t key_trig;                /* a key press reached the allocator in this block */
    uint8_t legato;                  /* the note began over a held one (the Part module's legato output) */
    uint8_t ch;                      /* MPE (#1404, eng_mpe): the member channel (2..16) of its note, 0 none (MPE off, or another
                                      * channel); in the padding, as mpress, mtimbre and mbend: pv_t stays 56 bytes */
    uint8_t mpress, mtimbre;         /* MPE: its channel's pressure and timbre (0..127) at its release (mpe_latch) */
    uint32_t on_stamp, off_stamp;
    walk_t dw;                       /* the drift's random walk (modules.ts driftSeed), stepped every block */
    int32_t flaw;                    /* the pitch flaw, octaves Q16: detune + drift (modules.ts flawQ16); the Part module adds it */
    uint8_t idle, skip;              /* idle: released and silent, its modules are skipped (part_idle); skip: this block */
    int16_t mbend;                   /* MPE: its channel's bend (-8192..8191) at its release */
} pv_t;
_Static_assert(sizeof(pv_t) == 56, "pv_t: the MPE fields live in its padding (#1404)");

/* an allocator and its parts (engine.ts Group): grp[0] is the shared keyboard (one part, legato auto, last note), grp[1..]
 * the poly groups of the patch binary. One part: the held keys, the sounding one chosen among them. */
#define ENG_MAX_GROUPS POLY_MAX_GROUPS
#define ENG_NPV (1 + ENG_MAX_GROUPS * ENG_MAX_PARTS)
typedef struct {
    uint8_t parts, assign, legato, priority;   /* patch.ts PolyCfg */
    uint8_t no_steal;               /* format 37: refuse extra polyphonic notes instead of taking a held voice */
    uint32_t down[4];               /* all 128 held input keys, even if stolen or refused */
    uint8_t unison, stack;           /* unison mode and its voice count (0: all parts) */
    uint8_t assign0, unison0, priority0; /* assign, unison and priority as the record sets them; assign, unison and priority
                                      * are as they play: a cable into the Part's assign / unison / priority input moves
                                      * them (#681, group_cables; priority: format 61) */
    uint8_t mode;                    /* that Part's node, 0xFF: no such cable */
    int8_t pshift;                   /* the priority cable's whole choices (vsetting's rounding, held to +-2; in padding) */
    int32_t cv[2];                   /* what the assign and unison cables carried at the end of the last block (Q16) */
    int8_t detune[ENG_MAX_PARTS];    /* each part's flaws (patch.ts PartFlaw): cents, */
    uint8_t drift[ENG_MAX_PARTS];    /* % of +-20 cents of wander, */
    int8_t bright[ENG_MAX_PARTS];    /* semitones on the filter cutoffs, */
    int8_t env[ENG_MAX_PARTS];       /* % on the envelope times, */
    uint8_t level[ENG_MAX_PARTS];    /* % of the VCA gains */
    uint8_t rot;                     /* rotate: the part the next note tries first */
    uint8_t src;                     /* where its notes come from: 0 the keys, else 1 + the node index of an Arpeggiator */
    uint8_t ch, lo, hi;              /* the keys it takes: MIDI channel (0: the device's), lowest and highest (patch.ts takesKey) */
    uint8_t pv0;                     /* its first part in E.pv[] */
    uint8_t nheld;
    uint8_t held_note[MAX_HELD];
    int32_t held_vel[MAX_HELD];
} grp_t;

/* a note a Steps track sounds (modules.ts StepsSound): the key it sent, steps to go after the one it is on, samples left;
 * thru: a key played into the track (#134, #139: the note played + 1, 0 = one of its own), sounding until it is let go;
 * dr (modules.ts SND_WRAP, #384): bit 7 a note tied across the loop point (the end of a pass does not cut it), bits 0..6 a
 * drone's step + 1 */
#define SND_WRAP 0x80u
typedef struct { uint8_t key, left, thru, dr; int32_t cnt; } snd_t;
/* a locked row (#524): its track, its parameters (module, parameter; its own first), a lock on it now and its value */
typedef struct { uint8_t trk, n, on, mod[ENG_LOCK_PAIRS], par[ENG_LOCK_PAIRS]; int32_t v; } lrow_t;
/* a lock: its track, pattern, step, row (E.lt index) and value (Q16, the row's parameter's units) */
typedef struct { uint8_t trk, pat, at, row; int32_t v; } lock_t;

/* keys in (#139; engine.ts arm / thru): the keys played into a track (the armed one, or one a cable from Main's keys
 * feeds) wait in a ring the main loop fills and the audio side empties at the start of a block (eng_note_on runs
 * outside the interrupt): module index, the note (bit 7: on), velocity */
#define ENG_THRU (key_memory ? 128u : 32u)
static uint8_t thru_legacy[32][3];
static uint32_t steps_emit_snapshot;
static uint8_t chained_keys;
static volatile uint16_t thru_head, thru_tail;
static uint32_t thru_reserved;
/* where in the ring track t's thru_kill came (thru_head then, #748): the keys put in before it go quiet with the ones
 * sounding, the keys put in after it play (engine.ts thruOff: its note-offs join the track's keys in order). A key pressed
 * right after SEL armed its device, before the next block, was cut with the old set's keys */
static volatile uint16_t thru_kill_at[ENG_MAX_TRACKS];
/* live recording (#135, #139): the notes being recorded (track, note, the step they landed on, velocity, samples since
 * that step began, negative before it, and their micro timing + 32 when QUANTIZE keeps it, 0 snapped: D-843) and the
 * recorded ones for the main loop (eng_steps_take: module, with that micro code in bits 8..13, and note word) */
#define ENG_RIN (key_memory ? 128u : 16u)
typedef struct { uint8_t trk, note, at, vel; int32_t t : 26; uint32_t mc : 6; } rin_t;
#define RIN_T_MAX (1 << 24)                      /* (t stops counting there: a note held 6 minutes) */
#define ENG_TOOK (key_memory ? 256u : 32u)
static uint32_t took_legacy[32][2];
static volatile uint16_t took_head, took_tail;
static uint8_t rec_quant;                         /* QUANTIZE (D-843, eng_rec_quantize): ENG_QUANT_* */
static int32_t steps_rec_at(const inst_t *it, int32_t len, int32_t *micro, int32_t *t, int *next);

/* Chained routing pays for its own queues and gesture snapshots in the patch arena. Legacy patches retain their
 * fixed buffers and arena allowance. Keep this byte count in patchbin.ts KEY_ROUTING_BYTES. */
typedef struct {
    uint32_t down[ENG_MAX_TRACKS][4], took[256][2];
    rin_t rin[128];
    uint8_t thru[128][3], block[128][3], events[256][3];
    uint32_t thru_snapshot[128], block_snapshot[128], event_snapshot[256];
    eng_step_entry_t entry;
} key_memory_t;
typedef char key_memory_size_check[sizeof(key_memory_t) == 8040u ? 1 : -1];
static key_memory_t *key_memory;
static uint32_t load_generation;
uint32_t eng_generation(void) { return load_generation; }
#define thru_ring (key_memory ? key_memory->thru : thru_legacy)
#define took_ring (key_memory ? key_memory->took : took_legacy)
#define thru_down (key_memory->down)
eng_step_entry_t *eng_steps_entry_memory(void) { return key_memory ? &key_memory->entry : 0; }


/* a Steps note (track.ts noteWord): bits 0..5 the start step, 6..11 the length - 1, 12..18 the note, 19..25 the velocity,
 * 26..30 the chance code (100 - chance) / 5, or ENG_NOTE_COND: its condition word (velocity 0) follows it (#674); its
 * timing word (velocity 0, ENG_TIME_BIT: #675, #677) may follow it or its condition word */
#define NW_AT(w) ((w) & 63u)
#define NW_LEN(w) ((((w) >> 6) & 63u) + 1u)
#define NW_NOTE(w) (((w) >> 12) & 127u)
#define NW_VEL(w) (((w) >> 19) & 127u)
#define NW_CODE(w) (((w) >> 26) & 31u)
#define NW(at, len, note, vel, code) ((uint32_t)(at) | ((uint32_t)(len) - 1u) << 6 | (uint32_t)(note) << 12 | (uint32_t)(vel) << 19 | (uint32_t)(code) << 26)
#define NW_KEY 0x7F03Fu                           /* its start and note */
/* a slice's words as format 63 has them (track.ts noteWords): each condition word right after its note (chance code
 * ENG_NOTE_COND, the same start and note), and every such note followed by one; each timing word right after its note or
 * its note's condition word, with a ratchet (or a flam, format 73) and micro timing in range */
static int words_ok(const uint32_t *w, uint32_t n)
{
    uint32_t j;
    for (j = 0; j < n; j++) {
        uint32_t x = w[j];
        if (NW_VEL(x)) {
            if (NW_CODE(x) == ENG_NOTE_COND && (j + 1u >= n || NW_VEL(w[j + 1u]) || (w[j + 1u] & ENG_TIME_BIT) || ((w[j + 1u] ^ x) & NW_KEY)))
                return 0;
        } else if (!(x & ENG_TIME_BIT)) {
            if (!j || !NW_VEL(w[j - 1u]) || NW_CODE(w[j - 1u]) != ENG_NOTE_COND)
                return 0;
        } else if (!j || ENG_IS_TIME(w[j - 1u]) || ((w[j - 1u] ^ x) & NW_KEY) || (x & 0x60000000u) ||
                   (ENG_TIME_RATCHET(x) > RATCHET_MAX && ENG_TIME_RATCHET(x) != ENG_HITS_FLAM) ||
                   ENG_TIME_MICRO(x) < -MICRO_MAX || ENG_TIME_MICRO(x) > MICRO_MAX)
            return 0;
    }
    return 1;
}
/* ratchets, flams and micro timing (#675, #677; modules.ts StepsHit, the same): the hits to come of every track's notes in
 * STEPS_HITS slots (hits 0: free), and per track the step whose early notes were queued at the step before it (-1 none:
 * modules.ts StepsState.early). The slots are in the pool (ENG_POOL: 32 of them do not fit NOINIT beside .fast_text), the
 * rest in the NOINIT region (ENG_NOINIT, not cleared at boot): eng_load clears every slot's hits and count and each
 * track's early step before any track runs, and only a slot with hits is read. `wrap` holds HIT_WRAP (tied across the
 * loop point) and HIT_FLAM (a flam: each hit lasts as a note does, the gate of a step) */
typedef struct { int32_t cnt, every; uint8_t trk, note, vel, left, hits, wrap; int8_t early; } hit_t;
#define HIT_WRAP 1u
#define HIT_FLAM 2u
static hit_t steps_hits[STEPS_HITS] ENG_POOL;
static int8_t steps_early[ENG_MAX_TRACKS] ENG_NOINIT;
static uint8_t steps_nhits[ENG_MAX_TRACKS] ENG_NOINIT;   /* each track's slots in use: none, and no sample looks at them */

/* an Arpeggiator module as it runs (web/src/arpeggiator.ts, the same steps): its keys in press order, the step counter, the
 * note it plays, samples since the last step and between the last two, the clock tick of its next step, the random mode's
 * generator, the clk input's last state (swing's and the bar rates' state in its instance: inst_t s.arp) */
typedef struct { uint8_t note, down; int32_t vel; } arp_key_t;
typedef struct {
    uint8_t node, n, running, clk_hi;
    int16_t cur;
    arp_key_t held[ARP_HELD];
    uint32_t pos, since, interval, next, seed, rate_phase;
} arp_t;

/* a Harmonizer module as it runs (web/src/harmonizer.ts, the same steps, #598): the chord buttons down, Lock's press under
 * way, latched set and toggle, the buttons' press order (the quality pressed last wins), the roots held (oldest first)
 * with the notes each started and its velocity (RETRIG's re-formed notes take it), and per note how many held roots
 * sound it */
typedef struct {
    uint8_t node, toggle, nroots;
    uint16_t down, gesture, locked;              /* bit b: button b (the chord buttons, then the inversion keys) */
    uint8_t root[HARM_ROOTS], nnote[HARM_ROOTS], note[HARM_ROOTS][HARM_TONES];
    uint8_t count[128], button_key[128];          /* MIDI note -> press-time button + 1; zero is not a button */
    uint32_t stamp[HARM_ALL], clock;
    int32_t vel[HARM_ROOTS];
} harm_t;

typedef struct {
    uint8_t loaded, nmod, nsum, norder, nout, ngrp, ninst, format;   /* ngrp: the poly groups, E.grp[1..ngrp] */
    uint16_t nsrc;
    uint8_t from_m[ENG_MAX_CABLES], from_p[ENG_MAX_CABLES], to_m[ENG_MAX_CABLES], to_p[ENG_MAX_CABLES];
    uint16_t ncab, nbuf, nphys;      /* nbuf: logical values (sanity cap), nphys: allocated buffers (#824) */
    uint16_t nscab;                  /* the scaled cables (#1475, ENG_SCALED): nscab triples in scab */
    int32_t *scab;                   /* per scaled cable, in the binary's cable order: the cable, its gain, its offset (Q16.16;
                                      * eng_load, from the side section, in the arena's top) */
    int32_t *sclw;                   /* per scaled sum (SUM_SCL) from E.sum_w[first]: its offset (the scaled cables' offsets,
                                      * added), then per source its gain (Q16.16: its cable's gain x its weight; in the arena's top) */
    uint8_t *order, *outputs;        /* the modules in the order they run, the Output modules in that order: norder and nout
                                      * bytes in the arena's top (eng_load, ENG_TABLE_BYTES_128); par_spare's until a load */
    node_t *node;                    /* the modules, nmod of them in the arena's top (#721, arena_nodes); node_none until a load */
    sum_t sum[MAX_SUM];
    const esig_t *sum_src[MAX_SRC];
    uint16_t sum_w[MAX_SRC];                 /* 0: the source adds as it is, else its Q16 weight (para_w) */
    grp_t grp[1 + ENG_MAX_GROUPS];
    pv_t pv[ENG_NPV];
    uint32_t stamp;
    uint32_t clk_seen, clk_pulse;    /* MIDI clock ticks counted so far; the Main module's clock pulse length in this block */
    uint32_t ticks, tick_acc;        /* the clock: ticks so far, the tempo's remainder (1 / (60 ENG_SR) of a tick) */
    uint32_t run_ticks;              /* ticks when the transport last started (the tracks' bars count from there: eng_run_ticks) */
    int32_t tick_off, tick_n, tick_len;   /* this block's ticks while running: the sample they fall on (-1 none), how many, samples per tick */
    int32_t tick_at;                 /* the sample they fall on whether or not the transport runs (the clock always runs, D-358) */
    uint32_t ext_since, ext_len;     /* MIDI clock: samples since its last tick, samples per tick as measured (0: not yet) */
    uint8_t ntrk;
    uint16_t nnotes;                 /* the Steps tracks' notes (#133): track t's pattern p are trk_note[pat_first[t][p] ..
                                      * pat_end(t, p)), sorted by step, then note (track.ts); the slices lie in the order of
                                      * pat_layout: every track's pattern 0, then track by track its patterns 1.., so each
                                      * slice ends where the next begins (its count is not kept: up to TRACK_NOTES_MAX 256,
                                      * #1292) */
    uint16_t pat_first[ENG_MAX_TRACKS][ENG_PATTERNS];
    uint8_t pat_len[ENG_MAX_TRACKS][ENG_PATTERNS];    /* its own length, 0 the track's */
    uint8_t pat_rate[ENG_MAX_TRACKS][ENG_PATTERNS];   /* its own rate, 0xFF the track's */
    uint64_t pat_has[ENG_MAX_TRACKS];    /* bit p: the track has pattern p (bit 0 always); one it has not got plays pattern 0 */
    uint8_t trk_pat[ENG_MAX_TRACKS];     /* the pattern each track plays (TRK_P: the slice), the one it plays from the end */
    uint8_t trk_q[ENG_MAX_TRACKS];       /* of its pass (0xFF none; stopped: from its next block), the song entry it plays */
    int8_t trk_spos[ENG_MAX_TRACKS];     /* (-1: the next pass plays the first), the entry's shift (semitones; 0 on a track */
    int8_t trk_shift[ENG_MAX_TRACKS];    /* that plays a Drum map: trk_drum) */
    uint8_t trk_drum[ENG_MAX_TRACKS];
    uint8_t pat_sel, song;               /* the patch's pattern (0-based), the song playing (0 none, 1..ENG_SONGS) */
    uint8_t song_n[ENG_SONGS];           /* the songs: entries, each a pattern and a shift */
    uint8_t song_pat[ENG_SONGS][ENG_SONG_LEN];
    int8_t song_shift[ENG_SONGS][ENG_SONG_LEN];
    uint32_t trk_note[ENG_MAX_NOTES];
    snd_t trk_snd[ENG_MAX_TRACKS][TRACK_POLY];   /* the notes each track sounds, oldest first */
    uint8_t trk_nsnd[ENG_MAX_TRACKS];
    uint8_t trk_last[ENG_MAX_TRACKS];    /* the last note a track started (a hit from the panel plays it) */
    uint16_t nkev;                    /* keys out of the Steps tracks this block: node index, key (bit 7: on), velocity */
    uint8_t kev_legacy[64][3], (*kev)[3];
    uint8_t arm;                     /* the armed Steps module + 1 (#139; engine.ts arm), 0 none: the first armed track (REC's) */
    eng_mset_t armm;                 /* the armed modules (#191, eng_arm_mask): while any is (armany) only they hear Main's keys */
    uint8_t armany;
    uint32_t armg;                   /* bit g: poly group g hears Main's keys while a module is armed */
    uint32_t kdown[4];               /* Main's keys down on the device's channels (a note each, eng_note_on / eng_note_off) */
    eng_mset_t arm_pend;             /* the arm waiting for those keys to be let go (arm_wait, eng_arm_mask, #1518) */
    uint8_t arm_wait;
    uint16_t trk_rec;                /* bit t: track t records what is played through it (eng_steps_rec) */
    volatile uint16_t thru_kill;     /* bit t: track t lets go of the keys played through it (at its next block) */
    uint16_t nthru;                   /* keys in taken from the ring for this block (m_steps reads its own) */
    uint16_t blk_q0;                  /* the ring position of blk_thru[0] (for thru_kill_at) */
    uint8_t blk_legacy[32][3], (*blk_thru)[3];
    uint8_t nrin;
    rin_t rin_legacy[16], *rin;
    uint8_t running;                 /* the transport as this block saw it */
    uint8_t narp;
    arp_t arp[ENG_MAX_ARPS];
    uint8_t nharm;
    harm_t harm[ENG_MAX_HARMS];
    int32_t ctl[ENG_NCTL];           /* pitch bend, mod wheel, aftertouch (engine.h ENG_CTL_*), Q16 */
    int16_t mpe_bend[16];            /* MPE (#1404, eng_mpe_expr): each channel's bend (-8192..8191), pressure and timbre */
    uint8_t mpe_press[16], mpe_timbre[16];   /* (0..127), [channel - 1]; the master channel's stay at rest */
    uint8_t mpe, mpe_range;          /* MPE: the lower zone's member channels (0 off), their bend range in semitones */
    uint8_t mpe_key[64];             /* MPE: the member channel each held key came on (mpe_key_ch: a nibble a key, channel - 1,
                                      * 0 none), for the notes a Steps track plays through from the keys (steps_keys) */
    uint8_t poly_at[128];            /* each key's poly aftertouch (0..127, eng_poly_at; 0 again at its note-on): the pressure of
                                      * a part playing that key with no member channel (m_part) */
    uint8_t has_b;                   /* the patch carries a morph B set (PARB) */
    uint8_t nranges;
    range_t ranges[ENG_MAX_RANGES];
    uint8_t btn_kind[ENG_PANEL_BUTTONS];   /* the button kinds (ENG_BTN_*, flag bit 6; without it every one is a Gate) */
    uint8_t btn_first[ENG_PANEL_BUTTONS], btn_n[ENG_PANEL_BUTTONS];   /* a Toggle's modules: btn_list[first .. first + n) */
    uint8_t btn_list[ENG_BTN_TARGETS];
    uint16_t btn_sw;                 /* the buttons that switch (the panel's mask) */
    uint8_t main;                    /* the Main module, NO_MAIN without one */
    int32_t morph;                   /* the morph position of this block, Q16 0..1: the Main's MORPH parameter plus the mean of its morph input */
    uint8_t idle_blk;                /* blocks mod IDLE_CHECK (never reset): which idle parts run their check (part_quiet) */
    uint32_t frames;                 /* the samples since the patch loaded (engine.ts frames): the DX7's shared LFO phase */
    uint8_t nlt;                     /* the locked rows (#524, locks.ts lockPlan): each a track's, its parameters, whether a */
    lrow_t lt[ENG_LOCK_TARGETS];     /* lock sets them now and to what */
    uint16_t nlk;                    /* the locks, by track, then pattern (as the binary lists them) */
    lock_t lk[ENG_MAX_LOCKS];
    int16_t trk_lkey[ENG_MAX_TRACKS];   /* the pattern and step a track's locks were applied for (locks_step; -1 none, -2 again) */
    uint8_t trk_once[ENG_MAX_TRACKS];   /* play once (#632, modules.ts StepsState.once): 0 not, 1 its passes played (it
                                         * loops on until the last ends: steps_fire), n >= 2: n - 1 pass ends to go (the start counts as
                                         * one; steps_turn counts) */
    uint8_t trk_pre[ENG_MAX_TRACKS];    /* trig conditions (#674, modules.ts StepsState.pre): what the last condition each
                                         * track judged gave (PRE; NEI on the track after it) */
} eng_t;

/* the slice of the pattern track t plays (one it has not got: pattern 0), its first note and count */
#define TRK_P(t) ((E.pat_has[t] >> E.trk_pat[t] & 1u) ? (uint32_t)E.trk_pat[t] : 0u)
#define TRK_FIRST(t) E.pat_first[t][TRK_P(t)]
#define TRK_N(t) PAT_N(t, TRK_P(t))
#define PAT_N(t, p) (pat_end(t, p) - E.pat_first[t][p])

/* the engine. The clock ticks (24 ppqn) come from the arpeggiator or MIDI in (eng_clock_tick). */
static eng_t eng_one ENG_POOL;
#define E eng_one
#define NO_MAIN 0xFFu                    /* E.main without a Main module */
/* the patterns eng_patterns_record, eng_notes_record (bit 0, #1292) and eng_locks_record leave out (bit p;
 * eng_patterns_omit): the clean linked ones, whose content is the pattern store's (#901). A load clears it. Not in E: the
 * pool has no room */
static uint64_t pat_omit;
/* where track t's pattern p slice ends: the next slice's first in pat_layout's order, the pool's end after the last */
static inline uint32_t pat_end(uint32_t t, uint32_t p)
{
    if (p && p + 1u < ENG_PATTERNS)
        return E.pat_first[t][p + 1u];
    if (t + 1u < E.ntrk)
        return E.pat_first[t + 1u][p ? 1u : 0u];
    return p ? E.nnotes : E.pat_first[0][1];
}
/* the knobs' and the learned MIDI controls' pending ramps (#405, #1067, eng_knob_param): the module and parameter, blocks
 * left, the offset still to go, its step. ramp_any: some ramp is pending. The main loop sets it after a ramp's fields
 * (ramp_start); each block's ramp_tick sets it again from every slot's blocks left. The audio interrupt preempts the main
 * loop, never the other way round, so a start is never lost between them */
typedef struct { int32_t off, step; uint8_t mod, par, left; } ramp_t;   /* (12 bytes: a module index byte, a parameter byte,
                                                                          * ENG_RAMP_BLOCKS blocks at most) */
static ramp_t ramp[ENG_RAMPS];
static volatile uint8_t ramp_any;
static int32_t ramp_buf[2][MAX_PAR];       /* (one per lane, #271) */
static void toggles_sync(void);
static volatile uint32_t clk_ticks;   /* MIDI clock ticks (eng_clock_tick, the main loop) */
static volatile uint8_t clk_ext;      /* MIDI clock drives the clock */
static volatile uint8_t transport_on; /* the transport (eng_transport) */
/* MIDI Start (eng_transport_top, #870) and Continue after a Song Position (eng_transport_at, #596): the main loop notes the
 * MIDI ticks so far (top_clk) and counts top_gen up, the next block takes it (top_seen). The ticks that came before the
 * request are the old run's; the transport then starts on the next MIDI tick after it, waiting for one up to top_wait
 * samples more when no MIDI clock drives yet and the request asked for it (top_ask_wait; TOP_WAIT: a tick at 20 bpm and
 * some; without one it starts on the tempo). tick0: this block's start is on a MIDI tick, tick 0 (the host's first clock
 * after its Start), which steps nothing on; tick_skip: this block's first tick is that one (Steps and Euclid count from
 * the next). top_ask_at: the clock ticks into the song the start lands on (a Song Position's sixteenths x 6), top_ff the
 * same once a block took it, waiting for the start; ff_ticks: this block's start lands there (m_steps: steps_ff) */
#define TOP_WAIT (ENG_SR * 3u / 20u)
static volatile uint8_t top_gen, top_ask_wait;
static volatile uint32_t top_clk, top_ask_at;
static uint8_t top_seen, tick0, tick_skip;
static uint16_t top_wait;
static uint32_t top_ff, ff_ticks;
static volatile uint8_t fill_on;      /* FILL held (#674, eng_fill): notes with a FILL condition play */
/* play once (#632, eng_play_once; engine.ts playOnce, the same): the main loop's last word (once_cmd: 1 play once, 2 end
 * it) counts once_gen up and the next block takes it (once_seen); the engine's state (once_st: 0 not, 1 counting in, 2
 * playing), the transport while it plays (once_run: eng_transport_running adds it), the count-in's ticks, its first
 * block to come, the transport's edge in this render made by play once (eng_clock_out: 2 / -2); the click sounding:
 * its sample (-1 none) and half period */
static volatile uint8_t once_cmd, once_gen, once_st, once_run;
static uint8_t once_seen, once_first, once_edge;
static uint32_t once_cin;
/* play once: the sample of this block where the last Steps track still playing its passes ends them (steps_once_at; -1
 * not in this block). From there no track plays a note more: a shorter track loops until then (D-820) */
static int32_t once_end_at = -1;
/* REC's count-in click (D-803, eng_count_in): the main loop's request (the ticks then, the bars; 0 none) counts cin_gen
 * up and a block while the transport runs takes it (cin_seen); then the bar it starts on and the one it ends on, in
 * ticks from the transport's start (eng_run_ticks), as seq_ui.c seq_cin_poll counts them */
static volatile uint8_t cin_gen, cin_req_bars;
static volatile uint32_t cin_req_at;
static uint8_t cin_seen, cin_on;
static uint32_t cin_from, cin_end;
/* the click (both count-ins): its sample (-1 none) and half period as the block goes. It is not in eng_render's output:
 * eng_click_mix adds it to the analog output only (D-820), from where it stood as the render began (click_k0, click_h0)
 * and the clicks the render started (click_ev: the sample, the half period) */
#define CLICK_EV 4u
static int32_t click_k = -1, click_half = 1, click_k0 = -1, click_h0 = 1;
static uint32_t click_nev;
static struct { uint32_t at; int32_t half; } click_ev[CLICK_EV];
/* MIDI clock out (#473, eng_clock_out): the last eng_render's tempo ticks, their samples in it, the transport's edge in it */
#define CKO_MAX 4u
static struct { uint8_t n, run; int8_t edge; uint16_t off[CKO_MAX]; } cko;
/* Note Out (D-1366, eng_note_out): the notes the Note Out modules hold on, all of them (each one's module, MIDI channel
 * 0..15 and note; module NTO_LOST: its module is gone, the Note Off is due), and the messages of the last eng_render (each
 * one's sample in it and USB MIDI packet; their count is eng_nout_ev). It lives outside the patch's memory, so a patch
 * change still knows what to turn off. nto_load: eng_load counts it up, so the next render turns every held note off
 * without reading the modules (they may be half built) */
#define NTO_HELD 8u
#define NTO_LOST 0xFFu
static struct {
    uint8_t n;
    uint16_t blk;                       /* the block's first sample in the render (m_nout's samples are the block's) */
    uint8_t node[NTO_HELD], ch[NTO_HELD], note[NTO_HELD];
    uint16_t off[ENG_NOUT_EV];
    uint32_t pkt[ENG_NOUT_EV];
} nto;
uint8_t eng_nout_ev;
static volatile uint8_t nto_load;
static uint8_t nto_seen;
/* SIDE = MIDI (D-1273, eng_side_midi): the messages handed over since the last render, each (channel - 1) << 16 | message << 8
 * | value; the producer (the main loop's MIDI drain) writes an entry before it counts it in side_w, the render (side_take)
 * reads up to side_w and then moves side_r there, so a message that lands meanwhile waits for the next render */
static volatile uint32_t side_q[ENG_SIDE_EV];
static volatile uint8_t side_w, side_r;
void eng_side_midi(uint32_t ch, uint32_t msg, uint32_t v)
{
    uint8_t w = side_w;
    if (!v || v > 127u || ch < 1u || ch > 16u || msg > 255u || (uint8_t)(w - side_r) >= ENG_SIDE_EV)
        return;
    side_q[w % ENG_SIDE_EV] = (ch - 1u) << 16 | msg << 8 | v;
    side_w = (uint8_t)(w + 1u);
}
static volatile uint16_t tempo_glo;   /* the global tempo (eng_tempo_global): bpm, 0 none, ENG_TEMPO_ADOPT the next patch's */
static uint8_t tempo_moved;           /* eng_set_param or a load moved it (eng_tempo_moved) */
static int32_t tempo_own;             /* the running patch's own tempo (Q16) while the global one plays */
static void tempo_apply(void);
static volatile uint8_t meter = METER_DEFAULT;   /* the global time signature (eng_meter, #1011): an index into METER_BAR */
static volatile uint16_t panel_buttons; /* the patch buttons held / switched on (eng_buttons) */

/* the arena's module copies (inst_pool, at the start of eng_arena below): inst_pool[0] is the spare every node points at
 * until its own copies are taken (eff = par_spare, eng_get_param after a failed load); a load takes the rest in module
 * order (arena_inst) */
/* the part an instance renders (0 for a module that runs once), its group (E.grp[0], the shared keyboard, for a module that
 * runs once) and the part it plays: from the instance itself, so two cores can render two parts at once (#271) */
#define IT_V(nd, it) ((uint32_t)((it) - &inst_pool[(nd)->inst0]))
#define IT_G(nd) (&E.grp[(nd)->grp])
#define IT_PV(nd, it) (&E.pv[E.grp[(nd)->grp].pv0 + ((nd)->grp ? IT_V(nd, it) : 0u)])   /* (a stereo copy: group 0's one part) */
/* the lane a copy renders in (#271, #802): lane 1 runs on the second core while lane 0 runs on core 0. Each lane has its
 * own scratch (lock_buf, ramp_buf), its own dummy output and its own buffers (buf_take), so the two cores never share
 * them. Set when a patch loads (sched_build): the lanes of its two-core schedule, else the odd parts of a poly group. One
 * bit per copy (the pool and the RAM region have no room to spare) */
static uint8_t inst_lane[(ENG_MAX_INST + 8u) / 8u] ENG_NOINIT;
#define LANE_OF(ix) ((uint32_t)(inst_lane[(ix) >> 3] >> ((ix) & 7u)) & 1u)
#define IT_LANE(nd, it) ((void)(nd), LANE_OF((uint32_t)((it) - inst_pool)))
static void lane_set(uint32_t ix, uint32_t lane)
{
    inst_lane[ix >> 3] = (uint8_t)((inst_lane[ix >> 3] & ~(1u << (ix & 7u))) | lane << (ix & 7u));
}
/* #802: the patch's two-core schedule (sched_build). An item is one copy of a module (one part's, or the module's when it
 * runs once). Each lane renders its items in E.order's order; before an item it waits until the other lane has finished
 * the items it depends on, which come earlier in E.order (need: that many of the other lane's first items). */
typedef struct {
    uint8_t on;                         /* the patch renders on two lanes (else render_split) */
    uint16_t n[2];                      /* each lane's items: lane 0's first in it[], then lane 1's */
    uint16_t it[ENG_MAX_INST + 1u];     /* an item: its module (an index of E.node) << 3 | its part; SCH_PUB: an item of the
                                         * other lane waits for it (its lane publishes its progress after it) */
    uint8_t need[ENG_MAX_INST + 1u];    /* before it: how many of the other lane's first items must be done */
} sched_t;
#define SCH_PUB 0x8000u
typedef char sch_part_bits_check[ENG_MAX_PARTS <= 8 && ENG_MAX_MODULES <= 255u ? 1 : -1];   /* (it[]'s fields) */
static sched_t sch ENG_NOINIT;
/* a granular line: the recording (Q13 like the delay) and the grains reading it (start, read phase from it Q16, rate Q16,
 * window phase and increment (u32 turns, half a turn over the grain), samples left) */
typedef struct { uint32_t start, rp, rate, wph, winc, left; } grain_t;
typedef struct grain_line { int16_t buf[GRAIN_LEN]; grain_t g[GRAIN_MAX]; } grain_line_t;
/* The memory a patch takes (#649): one arena in the pool, divided when the patch loads. From its bottom, the spare copy
 * and the module copies (inst_t, ENG_INST_BYTES each on the FM-1), then the signal buffers (ENG_BUF_BYTES); from its top
 * the parameter values (4 bytes each: a node's, twice that with a morph B side, and each copy's effective ones); the lines
 * of the line-type modules go last, into what is left between them or into line_low. The arena is as big as the fixed
 * pools it replaces were (128 copies, 255 buffers, 1536 values, the line area of a 700 ms delay line, 8 string lines and
 * a granular line) and the spare copy, so every patch that loaded before still loads. The editor's budget models the same (web/src/patchbin.ts ARENA, memoryBudget). A build whose inst_t
 * is bigger (a 64-bit host) gets the difference for every copy it can take, so it loads what the FM-1 loads; the fit is
 * counted in the FM-1's bytes (arena_free). */
#define ENG_INST_BYTES 264u
#define ENG_BUF_BYTES (ENG_BLOCK * 4u)
#if defined(M1_FW_MAJOR) && !defined(__wasm__)              /* (the FM-1 build, tools/build.py: its compiler's size) */
typedef char eng_inst_bytes_check[sizeof(inst_t) == ENG_INST_BYTES ? 1 : -1];   /* (patchbin.ts INST_BYTES follows it) */
#endif
/* The lines of the line-type modules: the Delays (their length, dly_samples), the strings and combs (a line per copy),
 * the granulars, the reverbs, the choruses (D-375) and the Limiters' lookahead (a line per copy). They share two areas, divided when a patch loads (line_place):
 * what the arena has left, and line_low in .lowram (D-373), as big as the reverb and chorus lines were there and 8 KiB
 * more. The editor's budget models the same (web/src/patchbin.ts linePlace, memoryBudget): a patch fits when every line
 * does. A new line-type module only needs its bytes in line_bytes. */
#define LINE_BYTES(n) (((uint32_t)(n) + 3u) & ~3u)
#define LINE_ARENA (LINE_BYTES(2u * DELAY_LEN) + 8u * LINE_BYTES(2u * STR_LEN) + LINE_BYTES(sizeof(grain_line_t)))   /* 167,980 B */
#define LINE_LOW (LINE_BYTES(2u * RV_LEN) + LINE_BYTES(2u * CH_LEN) + 8192u)                                        /* 26,196 B */
/* the modules (node_t, ENG_NODE_BYTES each on the FM-1) come from the arena's top too (#721): it is bigger by the 64
 * nodes the fixed table held before, so a patch of up to 64 modules has at least the room it had */
#define ENG_NODE_BYTES 92u
#if defined(M1_FW_MAJOR) && !defined(__wasm__)
typedef char eng_node_bytes_check[sizeof(node_t) == ENG_NODE_BYTES ? 1 : -1];   /* (patchbin.ts NODE_BYTES follows it) */
#endif
/* the order the modules run in and the Output modules (E.order, E.outputs: a byte per module, ceil4(nmod + nout) in all)
 * come from the arena's top too: it is bigger by the bytes the two fixed tables of 128 held (2 x 128, as D-390's), so a
 * patch with nmod + nout <= 256 has at least the room it had (patchbin.ts TABLE_BYTES_128 follows it) */
#define ENG_TABLE_BYTES_128 256u
#ifndef ENG_ARENA_EXTRA
#define ENG_ARENA_EXTRA 0u                      /* (tools/buffer_budget.py's separate-buffer reference: -DENG_ARENA_EXTRA=65536u) */
#endif
#define ENG_ARENA (ENG_ARENA_EXTRA + LINE_ARENA + 255u * ENG_BUF_BYTES + 129u * ENG_INST_BYTES + 1536u * 4u + 64u * ENG_NODE_BYTES \
                   + ENG_TABLE_BYTES_128)   /* 344,884 B */
#define ENG_ARENA_HOST (ENG_ARENA + (ENG_MAX_INST + 1u) * (sizeof(inst_t) > ENG_INST_BYTES ? (uint32_t)sizeof(inst_t) - ENG_INST_BYTES : 0u) \
                        + (sizeof(node_t) > ENG_NODE_BYTES ? ENG_MAX_MODULES * ((uint32_t)sizeof(node_t) - ENG_NODE_BYTES) + 8u : 0u))
static uint32_t eng_arena[ENG_ARENA_HOST / 4u] ENG_POOL __attribute__((aligned(8)));
#define inst_pool ((inst_t *)eng_arena)           /* (the copies start the arena: a fixed address, as the old array's) */
static uint32_t ar_lo, ar_hi, ar_ninst, ar_nnode, ar_npad;   /* bytes taken from the bottom and from the top; copies taken (the
                                                              * spare too); nodes taken, and the bytes their alignment took */
static uint32_t line_low[LINE_LOW / 4u] ENG_LOWRAM;
static uint32_t arena_size = ENG_ARENA;     /* (a test may make it smaller, to reach a patch that does not fit) */
/* the arena's bytes still free, counted as on the FM-1 (a copy as ENG_INST_BYTES) */
static uint32_t arena_free(void)
{
    uint32_t used = ar_lo - ar_ninst * (uint32_t)sizeof(inst_t) + ar_ninst * ENG_INST_BYTES
                  + ar_hi - ar_nnode * (uint32_t)sizeof(node_t) - ar_npad + ar_nnode * ENG_NODE_BYTES;
    return used < arena_size ? arena_size - used : 0u;
}
/* `bytes` (a multiple of 4) at word-aligned p zeroed a word at a time (#1552: a byte loop took 4 stores a word: a
 * patch's lines alone took 3 ms of a load on the FM-1) */
static void zero_words(void *p, uint32_t bytes)
{
    uint32_t *w = (uint32_t *)p, i;
    for (i = 0; i < bytes / 4u; i++)
        w[i] = 0;
}
typedef char zero_words_fit[sizeof(inst_t) % 4u == 0 && sizeof(node_t) % 4u == 0 && __alignof__(node_t) % 4u == 0 ? 1 : -1];
/* n bytes from the bottom (a multiple of 4), 0 if they do not fit */
static void *arena_lo(uint32_t n)
{
    uint8_t *q = (uint8_t *)eng_arena + ar_lo;
    if (n > arena_free())
        return 0;
    ar_lo += n;
    return q;
}
/* `count` zeroed module copies in a row, their first index, -1 if they do not fit (or past ENG_MAX_INST) */
static int arena_inst(uint32_t count)
{
    uint32_t i0 = ar_ninst;
    if (ar_ninst + count > ENG_MAX_INST + 1u || (count && arena_free() < count * ENG_INST_BYTES))
        return -1;
    ar_lo += count * (uint32_t)sizeof(inst_t);
    ar_ninst += count;
    zero_words(&inst_pool[i0], count * (uint32_t)sizeof(inst_t));
    return (int)i0;
}
/* n zeroed nodes from the arena's top, before anything else is taken from there (eng_load); 0 if they do not fit */
static node_t *arena_nodes(uint32_t n)
{
    uintptr_t top = (uintptr_t)eng_arena + ENG_ARENA_HOST, q;
    if (ar_hi || n * ENG_NODE_BYTES > arena_free())
        return 0;
    q = (top - n * (uint32_t)sizeof(node_t)) & ~(uintptr_t)(__alignof__(node_t) - 1u);
    ar_npad = (uint32_t)(top - q) - n * (uint32_t)sizeof(node_t);   /* (0 on the FM-1: the arena's size is a multiple of 4) */
    ar_hi = (uint32_t)(top - q);
    ar_nnode = n;
    zero_words((void *)q, n * (uint32_t)sizeof(node_t));
    return (node_t *)q;
}
/* a Delay's line, samples, from its length (Q16 ms, rounded to whole ms, 10..1900): the length's samples rounded up to an
 * even count (ping-pong halves it) and 60 more, so a time of the whole length fits; 700 ms: DELAY_LEN (modules.ts
 * delayLine) */
static uint32_t dly_samples(int32_t length_q16)
{
    uint32_t ms = (uint32_t)clampi((length_q16 + 32768) >> 16, DELAY_LENGTH_MIN, DELAY_LENGTH_MAX);
    return 2u * ((ms * ENG_SR + 1999u) / 2000u) + 60u;
}
/* a Stereo utility's delay (Q16 ms) in Q16 samples (modules.ts stutil: the same integer steps) */
static int32_t stu_delay(int32_t ms)
{
    return (int32_t)(((int64_t)clampi(ms, 0, STU_DELAY_MAX << 16) * ENG_SR) / 1000);
}
/* the samples per side of a Stereo utility's delay lines for its saved delays (par, as the patch loads; modules.ts
 * stuLineLen): a power of two over the longer one and the sample the interpolation reads past it, 0 when both are 0 */
static uint32_t stu_len(const int32_t *par)
{
    int32_t q = stu_delay(par[STUTIL_P_DL] > par[STUTIL_P_DR] ? par[STUTIL_P_DL] : par[STUTIL_P_DR]);
    uint32_t n = 2u;
    if (!q)
        return 0;
    while (n < ((uint32_t)q >> 16) + 2u)
        n <<= 1;
    return n;
}
/* the bytes of one copy's line for a module of type t with parameters par (0: not a line-type module) */
static uint32_t line_bytes(uint32_t t, const int32_t *par)
{
    switch (t) {
    case T_DELAY: return LINE_BYTES(2u * dly_samples(par[DELAY_P_LENGTH]));
    case T_STRING: case T_COMB: return LINE_BYTES(2u * STR_LEN);   /* (the comb uses a string line, it->s.str) */
    case T_GRAIN: return LINE_BYTES(sizeof(grain_line_t));
    case T_REVERB: return LINE_BYTES(2u * RV_MEM);
    case T_CHORUS: return LINE_BYTES(2u * CH_LEN);
    case T_LIMIT: return LINE_BYTES(4u * LIMIT_AHEAD);
    case T_DX7: return LINE_BYTES(sizeof(dx7_t));   /* (its voice state, it->s.dx7.s) */
    case T_SPEAK: return LINE_BYTES(sizeof(speak_t));   /* (its phrases and state, it->s.spk.s) */
    case T_STUTIL: return LINE_BYTES(8u * stu_len(par));   /* (its two delay lines, int32, it->s.stu.buf; none without delays) */
    default: return 0;
    }
}
/* Where n lines of these sizes go (patchbin.ts linePlace): the largest first (of equal ones the first), each into the
 * area with the least room that holds it (line_low when both have the same); reg[i] its area (0 line_low, 1 what the
 * arena has left, from ar_lo), at[i] its byte offset there. 0 = every line placed, -1 one does not fit. */
static int line_place(const uint32_t *bytes, uint32_t n, uint8_t *reg, uint32_t *at)
{
    uint32_t used[2] = {0, 0}, i, k;
    for (i = 0; i < n; i++)
        reg[i] = 0xFFu;
    for (k = 0; k < n; k++) {
        uint32_t best = n, f0, f1;
        int ok0, ok1, r;
        for (i = 0; i < n; i++)
            if (reg[i] == 0xFFu && (best == n || bytes[i] > bytes[best]))
                best = i;
        f0 = LINE_LOW - used[0];
        f1 = arena_free() - used[1];
        ok0 = bytes[best] <= f0;
        ok1 = bytes[best] <= f1;
        if (!ok0 && !ok1)
            return -1;
        r = ok0 && (!ok1 || f0 <= f1) ? 0 : 1;
        reg[best] = (uint8_t)r;
        at[best] = used[r];
        used[r] += bytes[best];
    }
    return 0;
}
static void *line_at(uint8_t reg, uint32_t at, uint32_t bytes)   /* zeroed (every place and size a multiple of 4) */
{
    uint8_t *z = (uint8_t *)(reg ? (uint32_t *)((uint8_t *)eng_arena + ar_lo) : line_low) + at;
    zero_words(z, bytes);
    return z;
}
/* the parameter values (#351): each node gets its type's npar values (twice that with a morph B side), each instance its
 * type's npar effective values, taken from the arena's top at eng_load; a patch that does not fit does not load (-8).
 * Not MAX_PAR per node and instance: most types have far fewer (patchbin.ts, the editor's budget, counts the same). */
static uint32_t par_used;                   /* values taken (host_test checks the editor's count) */
static int32_t par_spare[2u * MAX_PAR];     /* what a node or instance points at before it is loaded (eng_get_param after a failed load) */
static node_t node_none ENG_POOL;           /* E.node before a load has taken the patch's (its nmod is 0 then; in the pool, not the RAM region) */

static int32_t *par_take(uint32_t n)        /* n zeroed values, 0 if they do not fit */
{
    int32_t *q;
    uint32_t i;
    if (4u * n > arena_free())
        return 0;
    ar_hi += 4u * n;
    par_used += n;
    q = (int32_t *)((uint8_t *)eng_arena + ENG_ARENA_HOST - ar_hi);
    for (i = 0; i < n; i++)
        q[i] = 0;
    return q;
}

static const esig_t zero_buf[ENG_BLOCK];
static esig_t dummy_out[ENG_BLOCK], dummy_out1[ENG_BLOCK];   /* every unconnected output (lane 1's, dummy_out1: #271) */
#define IS_DUMMY(p) ((p) == dummy_out || (p) == dummy_out1)


/* ------------------------------------------------------------------ patch loading */

/* #1552: the patch's cables into each module and out of it, in cable order: those into module m are cab_in[k] for k from
 * cab_in0[m] up to cab_in0[m + 1], those out of it the same in cab_out and cab_out0 (eng_load, once its cables are read).
 * The load's walks over the cables go through these instead of every cable for every module, copy and port (on the FM-1
 * that took most of a load). Only eng_load's walks read them (sched_build and bufs_place included): the index is on its
 * stack beside load_scratch_t, the pool keeping its headroom; cab_ix points at it while a load runs */
typedef struct {
    uint8_t in[ENG_MAX_CABLES], out[ENG_MAX_CABLES], in0[ENG_MAX_MODULES + 1u], out0[ENG_MAX_MODULES + 1u];
} cab_ix_t;
static cab_ix_t *cab_ix ENG_POOL;
#define cab_in (cab_ix->in)
#define cab_out (cab_ix->out)
#define cab_in0 (cab_ix->in0)
#define cab_out0 (cab_ix->out0)
typedef char cab_index_fits[ENG_MAX_CABLES <= 255u && ENG_MAX_MODULES + 1u <= 255u ? 1 : -1];   /* (a byte each) */
static void cab_index(void)
{
    uint32_t c, m;
    for (m = 0; m <= E.nmod; m++)
        cab_in0[m] = cab_out0[m] = 0;
    for (c = 0; c < E.ncab; c++) {               /* each module's count, after it */
        cab_in0[E.to_m[c] + 1u]++;
        cab_out0[E.from_m[c] + 1u]++;
    }
    for (m = 0; m < E.nmod; m++) {               /* each module's first */
        cab_in0[m + 1u] = (uint8_t)(cab_in0[m + 1u] + cab_in0[m]);
        cab_out0[m + 1u] = (uint8_t)(cab_out0[m + 1u] + cab_out0[m]);
    }
    for (c = 0; c < E.ncab; c++) {               /* each in place (then each module's entry is the next one's first) */
        cab_in[cab_in0[E.to_m[c]]++] = (uint8_t)c;
        cab_out[cab_out0[E.from_m[c]]++] = (uint8_t)c;
    }
    for (m = E.nmod; m > 0; m--) {
        cab_in0[m] = cab_in0[m - 1u];
        cab_out0[m] = cab_out0[m - 1u];
    }
    cab_in0[0] = cab_out0[0] = 0;
}

/* each module after its sources; a cable into a Part (assign, unison, priority: read after the block, group_cables)
 * orders nothing, so a switch the voice's own gates drive puts no block of delay into the voice (patch.ts processingOrder).
 * A walk from module id, depth first, in a loop rather than recursion (a chain of every module would take 36 bytes of the
 * main stack per module, #1452): node[d] is the module at depth d, next[d] where its search goes on in its cables in
 * cab_in (cables and modules fit a byte: ENG_MAX_CABLES, ENG_MAX_MODULES) */
static void visit(uint32_t id, uint8_t *st, uint8_t *node, uint8_t *next)
{
    uint32_t k, d = 0;
    node[0] = (uint8_t)id;
    next[0] = cab_in0[id];
    st[id] = 1;
    for (;;) {
        uint32_t m = node[d], end = E.node[m].type == T_PART ? 0u : cab_in0[m + 1u];
        for (k = next[d]; k < end; k++)
            if (st[E.from_m[cab_in[k]]] == 0)
                break;
        if (k < end) {                           /* a source not visited yet: it first */
            next[d++] = (uint8_t)(k + 1u);
            node[d] = E.from_m[cab_in[k]];
            next[d] = cab_in0[node[d]];
            st[node[d]] = 1;
            continue;
        }
        st[m] = 2;
        E.order[E.norder++] = (uint8_t)m;
        if (!d--)
            return;
    }
}

/* Signal buffers by lifetime (#800). A value (a connected output of one copy, or a summed input of one copy) lives from
 * its writer's place in E.order to its last reader's; a buffer whose value has ended takes a value written later, so a
 * patch needs far fewer buffers than values. The output is the same, bit for bit: every module writes each of its
 * connected outputs whole before anything reads them in that block. A value keeps its own buffer (BUF_FOREVER) when it is
 * read in the next block (a feedback cable; a cable out of its poly group: an idle part's outputs stay silent, part_quiet
 * reads them after the render) or outside the render (buf_late). The second core (#271, #802): the two lanes run at the
 * same time, so a buffer serves one lane only (inst_lane), and a value one lane writes and the other reads keeps its own
 * buffer for the block when the patch has a two-core schedule (sched_build: the lanes meet only where one waits for the
 * other), else lives to the end of the poly segment that reads it (the odd parts' lanes). Allocation rule 1 charges
 * only the physical buffers of the one-core allocation: a schedule takes more only while they and the lines fit
 * (eng_load). Comparison builds (rule 0) still reserve one buffer per value. */
#ifndef ENG_BUF_REUSE
#define ENG_BUF_REUSE 1
#endif
#define BUF_FOREVER 0x7FFFFFFF
typedef struct { esig_t *base; uint32_t n, values; int keep; } bufs_t;   /* the buffers (in a row from base), the values given one */
/* may this module's run be split across the cores by parts (the odd parts' lanes, before the parts are known: as many as
 * its copies)? */
static int buf_split(const node_t *nd) { return nd->grp && nd->ninst >= 2u && nd->type != T_STEPS; }
/* inputs read outside the module's turn: the Output's after the render, Main's morph and an Arpeggiator's before it, the
 * Part's assign, unison and priority after it (group_cables) */
static int buf_late(const node_t *nd) { return nd->type == T_OUTPUT || nd->type == T_FM1 || nd->type == T_ARP || nd->type == T_PART; }
/* Stereo mode and the jack pairs (#1141; feeds.ts, the same rules): a stereo module runs two copies in group 0, copy 0 L
 * and copy 1 R. A cable's side (patch.ts Cable.side: 1 L, 2 R, 0 none) is in bits 6..7 of E.to_p (eng_load, from the side
 * section), its input in bits 0..5 */
#define ST_NODE(nd) (!(nd)->grp && (nd)->ninst == 2u)
#define CAB_TP(c) (E.to_p[c] & 0x3Fu)
#define CAB_SIDE(c) ((uint32_t)E.to_p[c] >> 6)
#define FEED_ANY 0xFFu
static uint16_t para_w(uint32_t m, uint32_t p);
/* cable c leaves the left output of an output pair as a stereo cable (feeds.ts stereoOutlet): a Stereo utility's `out` into
 * anything, any pair's left output into a Stereo utility's `in` (#1324) */
static int cab_outlet(uint32_t c)
{
    uint32_t f = E.node[E.from_m[c]].type;
    return !E.from_p[c] && !CAB_SIDE(c) && DEF_ROUT(f) >= 0 && (f == T_STUTIL || E.node[E.to_m[c]].type == T_STUTIL);
}
/* cable c is a stereo cable (from a stereo module, or cab_outlet) into the left jack of an input pair whose right jack has no
 * cable: L into the left jack, R into the right one (feeds.ts pairSplit). A Stereo utility's `in` splits even with a cable in
 * its `r`, which then adds to the right side */
static int cab_split(uint32_t c)
{
    uint32_t t = E.to_m[c], d;
    int32_t r = DEF_RIN(E.node[t].type);
    if (r < 0 || E.to_p[c] || !(ST_NODE(&E.node[E.from_m[c]]) || cab_outlet(c)))   /* (to_p 0: input 0, no side) */
        return 0;
    if (E.node[t].type == T_STUTIL)
        return 1;
    for (d = 0; d < E.ncab; d++)
        if (E.to_m[d] == t && CAB_TP(d) == (uint32_t)r)
            return 0;
    return 1;
}
/* what a source that is no stereo module adds through cable c into copy v of its reader, from its output p: every part of
 * another group's at its paraphonic weight, else its own part or its one copy (feeds.ts mono) */
static uint32_t cab_mono(uint32_t c, uint32_t v, uint32_t p)
{
    const node_t *f = &E.node[E.from_m[c]];
    if (f->grp && f->grp != E.node[E.to_m[c]].grp)
        return ((1u << f->ninst) - 1u) | p << 8 | (uint32_t)para_w(E.from_m[c], E.from_p[c]) << 16;
    return 1u << (f->grp ? v : 0u) | p << 8;
}
/* what cable c adds into input j of copy v of its module (feeds.ts cableFeeds): bits 0..7 the source's copies, 8..12 their
 * output, 16..31 their Q16 weight (0: as they are: para_w, or 32768 for a stereo source into a mono jack, (L + R) / 2) */
static uint32_t cab_feed(uint32_t c, uint32_t j, uint32_t v)
{
    const node_t *f = &E.node[E.from_m[c]], *t = &E.node[E.to_m[c]];
    uint32_t side = CAB_SIDE(c), fp = E.from_p[c], st = ST_NODE(t), port = fp;
    int32_t ro = DEF_ROUT(f->type);
    if (CAB_TP(c) != j) {
        if ((int32_t)j != DEF_RIN(t->type))
            return 0u;
        if (cab_split(c))                            /* (a stereo outlet's R: its pair's right output) */
            return ST_NODE(f) ? 2u | fp << 8 : cab_mono(c, v, (uint32_t)ro);
        /* a mono cable, or one side, into a Stereo utility's `in` feeds its right side as well */
        return t->type == T_STUTIL && !CAB_TP(c) ? cab_feed(c, 0u, v) : 0u;
    }
    if (side && st && (side == 2u) != v)
        return 0;
    if (st && ro >= 0 && !fp && (side ? side == 2u : v == 1u))   /* a pair's left output into a stereo module: the pair */
        port = (uint32_t)ro;
    if (!ST_NODE(f))
        return cab_mono(c, v, port);
    if (side)
        return 1u << (side == 2u) | port << 8;
    if (st || cab_split(c))
        return 1u << (st ? v : 0u) | port << 8;
    return 3u | port << 8 | 32768u << 16;
}
/* the copies of cable c's reader that read copy s of output p of its source through it (FEED_ANY: any output), a mask
 * (feeds.ts cableReaders) */
static uint32_t cab_reads(uint32_t c, uint32_t p, uint32_t s)
{
    const node_t *t = &E.node[E.to_m[c]];
    int32_t rin = DEF_RIN(t->type);
    uint32_t w, k, x, r = 0;
    for (w = 0; w < t->ninst; w++)
        for (k = 0; k < 2u; k++) {
            if (k && (rin < 0 || (uint32_t)rin == CAB_TP(c)))
                break;
            x = cab_feed(c, k ? (uint32_t)rin : CAB_TP(c), w);
            if ((x >> s & 1u) && (p == FEED_ANY || (x >> 8 & 31u) == p))
                r |= 1u << w;
        }
    return r;
}
/* output p of module m is read: a cable from it, or it is a pair's right output whose left one feeds a stereo module or
 * splits into an input pair (cab_split; feeds.ts outputRead) */
static int out_read(uint32_t m, uint32_t p)
{
    uint32_t k, c;
    for (k = cab_out0[m]; k < cab_out0[m + 1u]; k++)   /* (the cables out of m: cab_index) */
        if (E.from_p[c = cab_out[k]] == p ||
            ((int32_t)p == DEF_ROUT(E.node[m].type) && !E.from_p[c] && (ST_NODE(&E.node[E.to_m[c]]) || cab_split(c))))
            return 1;
    return 0;
}
/* the pair's right output a stereo reader, or a split input pair, takes through cable c too (cab_feed; part_quiet checks
 * it), -1 none */
static int32_t cab_rport(uint32_t c)
{
    const node_t *f = &E.node[E.from_m[c]];
    return (ST_NODE(&E.node[E.to_m[c]]) && !E.from_p[c] && CAB_SIDE(c) != 1u) || (!ST_NODE(f) && cab_split(c)) ? DEF_ROUT(f->type) : -1;
}
/* cable c's gain and offset (#1475, E.scab; Q16.16 in *g and *o): 1 when it is scaled, else 0 (it adds its source as it is) */
static int cab_scale(uint32_t c, int32_t *g, int32_t *o)
{
    uint32_t i;
    for (i = 0; i < E.nscab; i++)
        if ((uint32_t)E.scab[3u * i] == c) {
            *g = E.scab[3u * i + 1u];
            *o = E.scab[3u * i + 2u];
            return 1;
        }
    return 0;
}
/* the words of the scaled sum copy v of module m makes of input j (#1475, E.sclw: its offset, then a gain per source), 0
 * when no scaled cable feeds it (feeds.ts scaledInto) */
static uint32_t scl_words(uint32_t m, uint32_t j, uint32_t v)
{
    const node_t *nd = &E.node[m];
    uint32_t k, c, q, n = 0, s = 0;
    int32_t g, o;
    if (!E.nscab || ((nd->disabled_inputs & (1u << j)) && !nd->input_map[j]))
        return 0;
    for (k = cab_in0[m]; k < cab_in0[m + 1u]; k++)   /* (the cables into m: cab_index) */
        if ((q = cab_feed(c = cab_in[k], j, v) & 0xFFu)) {
            s |= (uint32_t)cab_scale(c, &g, &o);
            for (; q; q &= q - 1u)
                n++;
        }
    return s ? 1u + n : 0u;
}
/* the most sources one copy of module m sums into input j (as eng_load wires them: cab_feed; feeds.ts sourcesInto); 2 at
 * least when a scaled cable feeds a copy's input, which then sums even one source (#1475, scl_words) */
static uint32_t buf_nsrc(uint32_t m, uint32_t j)
{
    const node_t *nd = &E.node[m];
    uint32_t k, v, q, n[2] = {0, 0};
    if ((nd->disabled_inputs & (1u << j)) && !nd->input_map[j])
        return 0;
    for (k = cab_in0[m]; k < cab_in0[m + 1u]; k++)   /* (the cables into m: cab_index) */
        for (v = 0; v < (ST_NODE(nd) ? 2u : 1u); v++)
            for (q = cab_feed(cab_in[k], j, v) & 0xFFu; q; q &= q - 1u)
                n[v]++;
    for (v = 0; E.nscab && v < (ST_NODE(nd) ? 2u : 1u); v++)
        if (n[v] < 2u && scl_words(m, j, v))
            n[v] = 2u;
    return n[0] > n[1] ? n[0] : n[1];
}
/* the last place output p of copy s of module m (written at place d, by lane `lane`) is read at; BUF_FOREVER (above) */
static int32_t buf_end(uint32_t m, uint32_t p, uint32_t s, int32_t d, uint32_t lane, const uint8_t *pos, const uint8_t *seg_end)
{
    const node_t *f = &E.node[m];
    int32_t end = d;
    uint32_t k, w, rd;
    for (k = cab_out0[m]; k < cab_out0[m + 1u]; k++) {   /* (the cables out of m: cab_index) */
        uint32_t c = cab_out[k], t = E.to_m[c], tp = CAB_TP(c);
        const node_t *r = &E.node[t];
        if (((r->disabled_inputs & (1u << tp)) && !r->input_map[tp]) || !(rd = cab_reads(c, p, s)))
            continue;                                /* (a disabled input reads zeros) */
        if ((int32_t)pos[t] <= d || (f->grp && r->grp != f->grp) || buf_late(r))
            return BUF_FOREVER;
        for (w = 0; w < r->ninst; w++) {             /* the copies of the reader that read copy s (cab_reads) */
            int32_t at = pos[t];
            if (!(rd >> w & 1u))
                continue;
            if (LANE_OF(r->inst0 + w) != lane) {     /* read by the other lane */
                if (sch.on)
                    return BUF_FOREVER;
                if (buf_split(r))
                    at = seg_end[at];
            }
            if (at > end)
                end = at;
        }
    }
    return end;
}
#ifdef ENG_POISON
/* (host tests, tools/engine_exact.sh: every value's buffer is overwritten with noise at each block's start and after its
 * last reader has run, so a read outside its life changes the output) */
static esig_t *poi_buf[ENG_NBUF];
static int32_t poi_end[ENG_NBUF];
static uint32_t poi_n, poi_seed = 1u;
static void poi_fill(esig_t *b)
{
    uint32_t i;
    for (i = 0; i < ENG_BLOCK; i++)
        b[i] = (esig_t)(poi_seed = poi_seed * 1664525u + 1013904223u);
}
static void poi_after(int32_t k)                     /* k = -1: the block's start, every value */
{
    uint32_t i;
    for (i = 0; i < poi_n; i++)
        if (poi_end[i] != BUF_FOREVER && (k < 0 || poi_end[i] == k))
            poi_fill(poi_buf[i]);
}
#endif
/* a buffer for a value written at place def and read up to place end, by lane `lane`; 0 when there is no room */
static esig_t *buf_take(bufs_t *bs, int32_t def, int32_t end, uint32_t lane)
{
    uint32_t b;
    esig_t *q = 0;
    if (bs->keep)
        end = BUF_FOREVER;
    if (++bs->values > ENG_NBUF)
        return 0;
    if (end != BUF_FOREVER)                          /* (a buffer's first two samples hold its value's end and lane until
                                                      * eng_load zeroes them) */
        for (b = 0; b < bs->n && !q; b++)
            if (bs->base[b * ENG_BLOCK + 1u] == (esig_t)lane && bs->base[b * ENG_BLOCK] < def)
                q = bs->base + b * ENG_BLOCK;
    if (!q) {
        if (!(q = (esig_t *)arena_lo(ENG_BUF_BYTES)))
            return 0;
        bs->n++;
    }
    q[0] = end;
    q[1] = (esig_t)lane;
#ifdef ENG_POISON
    poi_buf[poi_n] = q;
    poi_end[poi_n++] = end;
#endif
    return q;
}

static void init_state(const node_t *nd, inst_t *it, uint32_t mod, uint32_t v)
{
    switch (nd->type) {
    case T_OSC: {                        /* modules.ts analogTol with engine.ts instSeed(module index, part) */
        uint32_t seed = (mod * 8u + v + 1u) * 0x9e3779b9u, j;
        for (j = 0; j < 4; j++)
            it->s.osc.tol[j] = (int16_t)q15(hash32(seed ^ ((j + 1u) * 0x85ebca6bu)));
        break;
    }
    case T_RANDOM:                       /* modules.ts random.seed with engine.ts instSeed(module index, part) */
        it->s.rnd.seed = (mod * 8u + v + 1u) * 0x9e3779b9u;
        walk_init(&it->s.rnd.w, it->s.rnd.seed ^ 0x2545f491u);
        it->s.rnd.held_seed = hash32(it->s.rnd.seed ^ 0xa511e9b3u);
        break;
    case T_LFO:
        it->s.lfo.seed = 0x2545f491u;
        it->s.lfo.since = ENG_SR;
        break;
    case T_NOISE:
        it->s.noise.seed = 0x1234567u;
        break;
    case T_STRING:
        it->s.str.seed = 0x3779b97fu;
        it->s.str.blen = 1;
        break;
    case T_LIMIT:
        it->s.lim.g = 1 << 30;
        break;
    case T_STEPS:                        /* modules.ts steps.seed with engine.ts instSeed(module index, part) */
        it->s.stp.seed = (mod * 8u + v + 1u) * 0x9e3779b9u;
        it->s.stp.pos = it->s.stp.skip = -1;
        it->s.stp.since = -1;
        it->s.stp.vel = (int32_t)(((uint32_t)STEP_VEL << 16) / 127u);
        break;
    case T_SEQ:
        it->s.seq.seed = 0x9e3779b9u;
        it->s.seq.since = -1;
        break;
    case T_GRAIN:
        it->s.gr.seed = 0x7f4a7c15u;
        break;
    case T_CLKDIV:
        it->s.cdv.count = -1;
        break;
    case T_EUCLID:
        it->s.euc.pos = -1;
        break;
    case T_SHREG: {                      /* modules.ts shreg.seed with engine.ts instSeed(module index, part) */
        uint32_t seed = (mod * 8u + v + 1u) * 0x9e3779b9u;
        uint8_t pat = (uint8_t)(hash32(seed ^ SHREG_PAT_SEED) >> 24);
        it->s.shr.pat = it->s.shr.reg = pat ? pat : (uint8_t)SHREG_PAT_ZERO;
        it->s.shr.rnd = it->s.shr.rnd0 = hash32(seed ^ SHREG_FLIP_SEED);
        break;
    }
    case T_SELECT:
        it->s.sel.k = -1;
        break;
    default:
        break;
    }
}

/* the buffer of output p of module m as part v sees it (a module that runs once has one) */
static esig_t *buf_of(uint32_t m, uint32_t p, uint32_t v)
{
    const node_t *nd = &E.node[m];
    return inst_pool[nd->inst0 + (nd->ninst > 1 ? v : 0)].out[p];
}

/* A paraphonic group's mix (engine.ts paraMix, #125): output p of module m, a poly group's, summed into a module outside
 * the group weighs each part by 1 / parts (Q16) when it is audio and the group does not gate its parts (no cable from its
 * Part's gate or legato output to a module inside the group): such parts sound played or not. 0: added as it is. */
static uint16_t para_w(uint32_t m, uint32_t p)
{
    const node_t *f = &E.node[m];
    uint32_t c;
    if (f->ninst < 2 || !(DEFS[f->type].aout & (1u << p)))
        return 0;
    for (c = 0; c < E.ncab; c++) {
        const node_t *a = &E.node[E.from_m[c]];
        if (a->type == T_PART && a->grp == f->grp && E.node[E.to_m[c]].grp == f->grp && (E.from_p[c] == PART_O_GATE || E.from_p[c] == PART_O_LEGATO))
            return 0;
    }
    return (uint16_t)((65536u + f->ninst / 2u) / f->ninst);
}

/* The global velocity to level (D-1460; GLO > PANEL 2/2 > VEL TO LEVEL; engine.ts velLevel, the same rule): a setting of
 * the FM-1, never of a patch. Amount a (Q16, 0 off): a part's gain is g = 1 - a (1 - vel), its velocity's (pv_t vel, Q16),
 * on top of whatever the patch does with velocity. Built at load (vl_build):
 *   - a poly patch (a group with a module besides its Part): each part's sound is scaled where it leaves its group, on every
 *     audio output of a module of the group that a module outside the group reads (with a pair's right output read through
 *     the cable, cab_rport), right after that part of the module renders (item_after, in render_item's callers). More than VL_MAX such
 *     outputs: nothing is scaled;
 *   - a mono-only patch (every group is only its Part): the Output modules' sum by the gain of the part started last (the
 *     highest on_stamp; none yet: 1), ramped over each block from the last block's gain (out_block_vel);
 *   - no group: nothing.
 * At a = 0 none of it runs (the mono gain, once back at 1), so the output is the same, bit for bit, as without it. */
#define VL_MAX 16u
static volatile int32_t vl_set;          /* the amount as set (eng_vel_level), Q16 0..ENG_ONE */
static int32_t vl_pa;                    /* this block's amount for vl_part (render_voice): 0 unless a poly patch */
static int32_t vl_g = ENG_ONE;           /* mono-only: the Output's gain at the end of the last block */
static uint8_t vl_mode, vl_n;            /* 0 nothing, 1 poly (vl_n outputs: module vl_m, output vl_p), 2 mono-only */
static uint8_t vl_m[VL_MAX], vl_p[VL_MAX];
static uint8_t vl_mod[(ENG_MAX_MODULES + 7u) / 8u];  /* poly: the modules among vl_m, so item_after calls vl_part for those only */
#define VL_POLY 1u
#define VL_MONO 2u
void eng_vel_level(int32_t q16) { vl_set = clampi(q16, 0, ENG_ONE); }
int32_t eng_vel_level_get(void) { return vl_set; }
/* the patch just loaded: its mode and, poly, its outputs that leave their groups */
static void vl_build(void)
{
    uint32_t i, c, k, poly = 0;
    vl_mode = vl_n = 0;
    vl_g = ENG_ONE;
    for (i = 0; i < sizeof vl_mod; i++)
        vl_mod[i] = 0;
    for (i = 0; i < E.nmod; i++)
        if (E.node[i].grp) {
            vl_mode = VL_MONO;
            if (E.node[i].type != T_PART)
                poly = 1;
        }
    if (!poly)
        return;
    vl_mode = 0;
    for (c = 0; c < E.ncab; c++) {
        const uint32_t m = E.from_m[c];
        const node_t *f = &E.node[m];
        int32_t p = E.from_p[c], r = cab_rport(c);
        if (!f->grp || E.node[E.to_m[c]].grp == f->grp)
            continue;
        for (;; p = r, r = -1) {
            if (DEFS[f->type].aout & (1u << p)) {
                for (k = 0; k < vl_n && (vl_m[k] != m || vl_p[k] != (uint32_t)p); k++)
                    ;
                if (k == vl_n) {
                    if (vl_n == VL_MAX) {        /* (too many: the setting leaves this patch as it is) */
                        vl_n = 0;
                        return;
                    }
                    vl_m[vl_n] = (uint8_t)m;
                    vl_p[vl_n++] = (uint8_t)p;
                }
            }
            if (r < 0)
                break;
        }
    }
    for (k = 0; k < vl_n; k++)
        vl_mod[vl_m[k] >> 3] |= (uint8_t)(1u << (vl_m[k] & 7u));
    if (vl_n)
        vl_mode = VL_POLY;
}
/* part v of module m (a group's, one of vl_m) just rendered n frames: its outputs that leave the group, by its part's gain.
 * Not cold: with the setting on it runs for each such module and part every block (NOINIT has no room for it, FAST_TEXT) */
static __attribute__((noinline)) void vl_part(uint32_t m, uint32_t v, uint32_t n)
{
    const node_t *nd = &E.node[m];
    const int32_t g = ENG_ONE - mul16(vl_pa, ENG_ONE - E.pv[E.grp[nd->grp].pv0 + v].vel);
    uint32_t k, i;
    if (g >= ENG_ONE)
        return;
    for (k = 0; k < vl_n; k++)
        if (vl_m[k] == m) {
            esig_t *o = inst_pool[nd->inst0 + v].out[vl_p[k]];
            for (i = 0; i < n; i++)
                o[i] = mul16(o[i], g);
        }
}

/* Preset loads hide their seam (#1545, Q7; eng_preset_begin .. eng_preset_end, engine.ts presetBegin .. presetEnd, the same
 * rule). A row the load changes takes its new value at once (par[]: eng_get_param, the editor's mirror and a save see it);
 * what the modules use gets there so:
 *   - a continuous row glides from where it stood over GL_BLOCKS blocks (29 ms), a step a block, as a knob's ramp does
 *     (#405): its slot in the area's r, added in ramp_base;
 *   - a stepped row (gl_stepped: a choice, or a row of whole steps with no unit: a wave, a mode, a count) keeps its old
 *     value (the area's h, ramp_base) while the instrument's sound dips: down over GL_DIP_BLOCKS blocks (12 ms), the new
 *     value at the bottom, back up over as many. The dip scales the instrument's audio outputs that leave it (its modules,
 *     from eng_preset_member: what its FX drawer, the Output or another device reads), right after each part of such a
 *     module renders (item_after), so the drawer's Delay and Reverb hear the dip and their tails ring on. A load that
 *     names no module dips what reaches the Output modules;
 *   - a Delay's time, note and sync are set at once: the Delay glides its read point to a new time itself, tape-like
 *     (dly_glide, #484).
 * A continuous row past GL_SLOTS changing in one load switches under the dip; a stepped one past GL_HOLDS at once. A
 * load that changes nothing, and every patch with no load pending, plays bit for bit as before (tools/engine_exact.sh).
 * The main loop writes the slots while gl.lock is set; the audio interrupt releases the holds at the dip's bottom and
 * empties the slots only while it is clear (a load still writing holds the bottom a block longer).
 * The slots, the holds and the dip's outputs live in an area the caller lends (eng_preset_begin: on the FM-1 main.c's
 * bank_buf, idle between slot loads; the pool keeps only gl's counts): read only while a count or gl.on says so, and
 * eng_preset_snap hands it back, every glide and dip over, before its owner writes it again. */
#define GL_BLOCKS 10                     /* 10 x 128 frames = 29 ms at ENG_SR */
#define GL_DIP_BLOCKS 4                  /* 4 x 128 frames = 11.6 ms down, as long up */
#define GL_SLOTS 48u
#define GL_HOLDS 32u
#define GL_EXITS 16u
#define GL_LOCK_BLOCKS 70u               /* a load not ended within 70 blocks (203 ms, the editor's PRESET_LIVE end lost) ends */
#define GL_GAIN(p) (ENG_ONE / GL_DIP_BLOCKS * (GL_DIP_BLOCKS - (int32_t)(p)))
#define GL_BIT(b, m) ((b)[(m) >> 3] >> ((m) & 7u) & 1u)
typedef struct { int32_t old; uint8_t mod, par; } gl_hold_t;
typedef struct {
    ramp_t r[GL_SLOTS];                  /* the continuous rows' glides (gl.n in use) */
    gl_hold_t h[GL_HOLDS];               /* the stepped rows' old values until the dip's bottom (gl.nh in use) */
    uint8_t mem[(ENG_MAX_MODULES + 7u) / 8u];    /* the instrument's modules (eng_preset_member) */
    uint8_t xmod[(ENG_MAX_MODULES + 7u) / 8u];   /* the modules among xm, so item_after calls gl_dip for those only */
    uint8_t xm[GL_EXITS], xp[GL_EXITS];  /* the dip's outputs: module, output (gl.nx of them) */
} gl_area_t;
_Static_assert(sizeof(gl_area_t) == ENG_GLIDE_BYTES, "engine.h's ENG_GLIDE_BYTES is the glide area's size");
typedef struct {
    gl_area_t *a;                        /* the lent area (eng_preset_begin), 0 none */
    int32_t g0, g1;                      /* this block's dip: the gain at its start and at its end (Q16) */
    uint8_t n, nh, nx, lock, held, on, pos, lk;   /* held: this load changed a stepped row; on: the dip scales this block; lk: blocks the lock stood; pos: */
    int8_t dir;                          /* its depth in blocks (0 none .. GL_DIP_BLOCKS silent); dir 1 down, -1 up, 0 none */
} gl_t;
static gl_t gl ENG_POOL;
static void gl_reset(void)
{
    gl.n = gl.nh = gl.nx = gl.lock = gl.held = gl.on = gl.pos = 0;
    gl.dir = 0;
}
/* parameter j of def d switches under the dip (a choice, or whole steps with no unit; modules.ts presetStepped) */
static int gl_stepped(const def_t *d, uint32_t j)
{
    return (d->pchoice && d->pchoice[j]) || (d->pstep && d->pstep[j] >= ENG_ONE && !(d->pstep[j] & 0xFFFF) && d->punit && !d->punit[j][0]);
}
/* the dip's outputs: the instrument's audio outputs a module outside it reads (with a pair's right output read through the
 * cable), or with no module named those an Output module reads; added to the ones a dip under way scales (merge) */
static void gl_exits(int merge)
{
    gl_area_t *a = gl.a;
    uint32_t c, k, any = 0;
    for (k = 0; k < sizeof a->mem; k++)
        any |= a->mem[k];
    if (!merge) {
        gl.nx = 0;
        for (k = 0; k < sizeof a->xmod; k++)
            a->xmod[k] = 0;
    }
    for (c = 0; c < E.ncab; c++) {
        const uint32_t m = E.from_m[c], t = E.to_m[c];
        int32_t p = E.from_p[c], r = cab_rport(c);
        if (any ? !GL_BIT(a->mem, m) || GL_BIT(a->mem, t) : E.node[t].type != T_OUTPUT)
            continue;
        for (;; p = r, r = -1) {
            if (DEFS[E.node[m].type].aout & (1u << p)) {
                for (k = 0; k < gl.nx && (a->xm[k] != m || a->xp[k] != (uint32_t)p); k++)
                    ;
                if (k == gl.nx && k < GL_EXITS) {
                    a->xm[k] = (uint8_t)m;
                    a->xp[k] = (uint8_t)p;
                    gl.nx = (uint8_t)(k + 1u);
                    a->xmod[m >> 3] |= (uint8_t)(1u << (m & 7u));
                }
            }
            if (r < 0)
                break;
        }
    }
}
/* part v of module m (one of the area's xm) just rendered n frames: its outputs the dip scales, from gl.g0 to gl.g1 across
 * the block (sample i at g0 + (g1 - g0)(i + 1) / n) */
static __attribute__((noinline)) void gl_dip(uint32_t m, uint32_t v, uint32_t n)
{
    const node_t *nd = &E.node[m];
    const gl_area_t *a = gl.a;
    const int32_t g0 = gl.g0, d = (int32_t)(((gl.g1 - g0) * 256) / (int32_t)n);   /* (the step, Q24) */
    uint32_t k, i;
    for (k = 0; k < gl.nx; k++)
        if (a->xm[k] == m) {
            esig_t *o = inst_pool[nd->inst0 + v].out[a->xp[k]];
            for (i = 0; i < n; i++)
                o[i] = mul16(o[i], g0 + ((d * (int32_t)(i + 1u)) >> 8));
        }
}
/* after part v of module m rendered (render_mods, sch_item): the velocity to level's outputs that leave its group (D-1460,
 * vl_part) and a preset load's dip (#1545, gl_dip). item_post says either runs this block (set before render_sched), so
 * a block with neither pays one test a copy. In render_item's callers, not in render_item: there m, v and n would stay live
 * across the inlined module code, and every copy of every patch would pay for it */
static uint8_t item_post;
static __attribute__((noinline)) void item_post_part(uint32_t m, uint32_t v, uint32_t n)
{
    if (vl_pa && (vl_mod[m >> 3] >> (m & 7u) & 1u))
        vl_part(m, v, n);
    if (gl.on && GL_BIT(gl.a->xmod, m))
        gl_dip(m, v, n);
}
#define item_after(m, v, n) do { if (ENG_RARELY(item_post)) item_post_part(m, v, n); } while (0)

static inline int32_t rd32(const uint8_t *p)
{
    return (int32_t)((uint32_t)p[0] | (uint32_t)p[1] << 8 | (uint32_t)p[2] << 16 | (uint32_t)p[3] << 24);
}

/* Every walk over a patch binary's records goes through these: the layout depends on the binary's format (p[1], `ver`).
 * A parameter appended to a type in a later format (ParamDef.since, defs.h psince) is not in an older binary: such a
 * record holds the parameters of its own format, and the reader gives the rest their defaults. */
/* the parameters a record of this type holds in a binary of format `ver` (the first ones of the type: they are appended) */
static inline uint32_t eng_npar(const def_t *d, uint32_t ver)
{
    uint32_t n = d->npar;
    if (d->psince)
        while (n && d->psince[n - 1u] > ver)
            n--;
    return n;
}
/* bytes of a parameter mask of this type (the matrix, an input route): u16, u32 for a type with more than 16 parameters
 * in that format (patchbin.ts maskBytes) */
static inline uint32_t eng_mask_bytes(const def_t *d, uint32_t ver) { return eng_npar(d, ver) > 16u ? 4u : 2u; }
static inline uint32_t eng_rdmask(const uint8_t *p, uint32_t bytes) { return bytes == 4u ? (uint32_t)rd32(p) : ((uint32_t)p[0] | (uint32_t)p[1] << 8); }
/* the p1 (s 0) / p2 (s 1) mask a type with parameter inputs has at its template (patchbin.ts matrixTemplate, defaultMap):
 * its first / second parameter, unless that one was appended later */
static inline uint32_t eng_mask_template(const def_t *d, uint32_t s)
{
    return s < d->npar && (!d->psince || !d->psince[s]) ? 1u << s : 0u;
}
/* the bytes of the items a format 51 presence byte marks (ENG_PRES_*) */
static inline uint32_t eng_pres_bytes(const def_t *d, uint32_t ver, uint32_t pres)
{
    return ((pres & ENG_PRES_ATT1) ? 4u : 0u) + ((pres & ENG_PRES_ATT2) ? 4u : 0u)
        + (((pres & ENG_PRES_P1) ? 1u : 0u) + ((pres & ENG_PRES_P2) ? 1u : 0u)) * eng_mask_bytes(d, ver);
}
/* bytes a record of a format before ENG_COUNTED has beyond its type byte and parameters: the attenuverters and the six
 * masks (p1, p2, k1..k4), then its data */
static inline uint32_t eng_old_extra(const def_t *d, uint32_t ver) { return (d->cvbase >= 0 ? 8u + 6u * eng_mask_bytes(d, ver) : 0u) + d->ndata; }
/* bytes before a record's parameters: its type byte, and since ENG_COUNTED (#667) its parameter count */
static inline uint32_t eng_rec_head(uint32_t ver) { return ver >= ENG_COUNTED ? 2u : 1u; }
/* the parameters the record at p[at] holds (its type byte valid; since ENG_COUNTED p[at + 1] must be in the binary): its
 * count since ENG_COUNTED (the ones after it are at their defaults, patchbin.ts storedParams), else its format's
 * (eng_npar). A count past its format's is malformed: eng_rec_ok */
static inline uint32_t eng_rec_npar(const uint8_t *p, uint32_t at)
{
    return p[1] >= ENG_COUNTED ? p[at + 1u] & ENG_REC_COUNT : eng_npar(&DEFS[p[at] & 0x7Fu], p[1]);
}
/* where the attenuverters and masks of the record at p[at] start (a type with parameter inputs; format 51: its presence
 * byte, unless ENG_REC_TEMPLATE) */
static inline uint32_t eng_rec_block(const uint8_t *p, uint32_t at)
{
    return at + eng_rec_head(p[1]) + 4u * eng_rec_npar(p, at);
}
/* the record at p[at] (at < len) is whole enough to size: its type is known and, since ENG_COUNTED, its count byte (and a
 * presence byte it has) is in the binary, the count at most its format's, its flag bits ones its type can have */
static inline int eng_rec_ok(const uint8_t *p, uint32_t len, uint32_t at)
{
    const def_t *d;
    uint32_t c, b;
    if (at >= len || (p[at] & 0x7Fu) >= N_TYPES)
        return 0;
    if (p[1] < ENG_COUNTED)
        return 1;
    d = &DEFS[p[at] & 0x7Fu];
    if (at + 1u >= len)
        return 0;
    c = p[at + 1u];
    if ((c & ENG_REC_COUNT) > eng_npar(d, p[1]) || ((c & ENG_REC_STEREO) && (p[1] < ENG_SIDES || !DEF_STEREO(p[at] & 0x7Fu))) ||
        ((c & ENG_REC_TEMPLATE) && d->cvbase < 0))
        return 0;
    if (d->cvbase < 0 || (c & ENG_REC_TEMPLATE))
        return 1;
    b = eng_rec_block(p, at);
    return b < len && !(p[b] & ~ENG_PRES_ALL);
}
/* the size of the record at p[at] (eng_rec_ok), its type byte included */
static inline uint32_t eng_rec_size(const uint8_t *p, uint32_t at)
{
    const def_t *d = &DEFS[p[at] & 0x7Fu];
    uint32_t n = eng_rec_head(p[1]) + 4u * eng_rec_npar(p, at) + d->ndata;
    if (p[1] < ENG_COUNTED)
        return n + eng_old_extra(d, p[1]) - d->ndata;
    if (d->cvbase >= 0 && !(p[at + 1u] & ENG_REC_TEMPLATE))
        n += 1u + eng_pres_bytes(d, p[1], p[eng_rec_block(p, at)]);
    return n;
}
/* the cables are grouped by the module they go into (format ENG_SLIM with ENG_FLAG_CABLES3, patchbin.ts cablesGrouped):
 * ceil(modules / 2) bytes of counts (module i's in the low nibble of byte i >> 1 when i is even, else the high one), then
 * per module in module order the cables into it, u8 from module, u8 from output << 4 | to input */
static inline int eng_cables_grouped(const uint8_t *p) { return p[1] >= ENG_SLIM && (p[7] & ENG_FLAG_CABLES3); }
/* bytes of a cable that is not grouped: 3 with ENG_FLAG_CABLES3 before ENG_SLIM, else 4 */
static inline uint32_t eng_cable_bytes(const uint8_t *p) { return (p[7] & ENG_FLAG_CABLES3) && p[1] < ENG_SLIM ? 3u : 4u; }
/* the end of the cables that start at `at` (header bytes 4 and 5: their count), format 67's side section included
 * (#1141, patchbin.ts sideRecord: u8 n, n (u8 a cable's place, ascending and under the count, u8 its side 1 L / 2 R);
 * ENG_SCALED, #1475: the side 0..2 in bits 0..1 with ENG_SIDE_GAIN and ENG_SIDE_OFFSET, never an entry that says nothing,
 * each value 4 bytes after it), 0 if they are malformed or run past len */
static uint32_t eng_cables_to(const uint8_t *p, uint32_t len, uint32_t at)
{
    uint32_t ncab = (uint32_t)p[4] | (uint32_t)p[5] << 8, nb = (p[2] + 1u) / 2u, i, n = 0;
    if (!eng_cables_grouped(p))
        at += eng_cable_bytes(p) * ncab;
    else {
        if (at + nb > len || ((p[2] & 1u) && p[at + nb - 1u] >> 4))
            return 0;
        for (i = 0; i < p[2]; i++)
            n += p[at + (i >> 1)] >> (4u * (i & 1u)) & 15u;
        if (n != ncab)
            return 0;
        at += nb + 2u * ncab;
    }
    if (p[1] >= ENG_SIDES) {
        uint32_t last = 0, b, s, sc = p[1] >= ENG_SCALED;
        if (at >= len)
            return 0;
        for (i = 0, n = p[at++]; i < n; i++) {
            if (at + 2u > len)
                return 0;
            b = p[at + 1u];
            s = sc ? b & 3u : b;
            if (p[at] >= ncab || (i && p[at] <= last) || s > 2u || (sc ? (b & ~(3u | ENG_SIDE_GAIN | ENG_SIDE_OFFSET)) || !b : s < 1u))
                return 0;
            last = p[at];
            at += 2u + (sc && (b & ENG_SIDE_GAIN) ? 4u : 0u) + (sc && (b & ENG_SIDE_OFFSET) ? 4u : 0u);
        }
    }
    return at <= len ? at : 0;
}
/* the set bits among the first n bits at b (a format 51 B bitmap: how many B values follow it, or come before the n-th) */
static uint32_t eng_bits(const uint8_t *b, uint32_t n)
{
    uint32_t k, c = 0;
    for (k = 0; k < n; k++)
        c += b[k >> 3] >> (k & 7u) & 1u;
    return c;
}
/* a bitmap of n bits (ceil(n / 8) bytes) with a bit set past n: malformed */
static inline int eng_bits_past(const uint8_t *b, uint32_t n) { return (n & 7u) && (b[n >> 3] >> (n & 7u)); }

/* the type of module `mod` in a patch binary, -1 if the binary is malformed (a route's mask width depends on it) */
static int eng_type_at(const uint8_t *p, uint32_t len, uint32_t mod)
{
    uint32_t at = eng_records_at(p, len), i;
    if (!at || mod >= p[2])
        return -1;
    for (i = 0; i <= mod; i++) {
        if (!eng_rec_ok(p, len, at))
            return -1;
        if (i == mod)
            return p[at] & 0x7Fu;
        at += eng_rec_size(p, at);
    }
    return -1;
}
/* the end of the side-input routes section (flag bit 3) that starts at `at`: u8 count, then per route u8 module, u8 input
 * and its mask (eng_mask_bytes of the module's type); 0 if malformed */
static uint32_t eng_routes_end(const uint8_t *p, uint32_t len, uint32_t at)
{
    uint32_t n, i;
    if (at >= len)
        return 0;
    n = p[at++];
    for (i = 0; i < n; i++) {
        int t;
        if (at + 2u > len || (t = eng_type_at(p, len, p[at])) < 0)
            return 0;
        at += 2u + eng_mask_bytes(&DEFS[t], p[1]);
    }
    return at <= len ? at : 0;
}
/* the end of the module records and the parameters they hold in all (`npar`, for the morph B set's size), 0 if malformed */
static uint32_t eng_records_end(const uint8_t *p, uint32_t len, uint32_t *npar)
{
    uint32_t at = eng_records_at(p, len), i, n = 0;
    if (!at)
        return 0;
    for (i = 0; i < p[2]; i++) {
        if (!eng_rec_ok(p, len, at))
            return 0;
        n += eng_rec_npar(p, at);
        at += eng_rec_size(p, at);
    }
    if (npar)
        *npar = n;
    return at <= len ? at : 0;
}
/* Format 51's morph B set (flag bit 0, D-1004) from `at` (right after the cables): the module mask (ceil(modules / 8)
 * bytes, bit i: module i has a B side), then per module with one, in module order, a bitmap of the parameters its record
 * holds (ceil(n / 8) bytes, bit j: parameter j's B value follows; the others' B is their A) and those B values. With
 * `mod` < p[2]: the offset of that module's bitmap (0 when it has no B side); else the end of the set. 0 if malformed. */
static uint32_t eng_bset_walk(const uint8_t *p, uint32_t len, uint32_t at, uint32_t mod)
{
    uint32_t r = eng_records_at(p, len), mk = at, i, n, c;
    at += (p[2] + 7u) / 8u;
    if (!r || at > len)
        return 0;
    for (i = 0; i < p[2]; i++) {
        if (!eng_rec_ok(p, len, r))
            return 0;
        n = eng_rec_npar(p, r);
        r += eng_rec_size(p, r);
        if (!(p[mk + (i >> 3)] >> (i & 7u) & 1u)) {
            if (i == mod)
                return 0;
            continue;
        }
        if (i == mod)
            return at;
        if (at + (n + 7u) / 8u > len || eng_bits_past(p + at, n))
            return 0;
        c = eng_bits(p + at, n);
        at += (n + 7u) / 8u + 4u * c;
    }
    return at <= len ? at : 0;
}
/* where the sections after the cables start (the fixed links, flag bit 2, first): past the records, the cables and the
 * morph B set (flag bit 0: before ENG_COUNTED one value per parameter the records hold, eng_rec_npar, then the module mask
 * with flag bit 9; format 51: eng_bset_walk); 0 if malformed */
static uint32_t eng_cables_end(const uint8_t *p, uint32_t len)
{
    uint32_t npar, at = eng_records_end(p, len, &npar);
    if (!at || !(at = eng_cables_to(p, len, at)))
        return 0;
    if ((p[6] & 1u) && p[1] >= ENG_COUNTED)
        return eng_bset_walk(p, len, at, 0xFFu);
    at += (p[6] & 1u) ? 4u * npar : 0u;
    if (p[7] & ENG_FLAG_MORPH_MODULES)
        at += (p[2] + 7u) / 8u;
    return at <= len ? at : 0;
}

static void eng_put32(uint8_t *p, int32_t v)
{
    p[0] = (uint8_t)v;
    p[1] = (uint8_t)((uint32_t)v >> 8);
    p[2] = (uint8_t)((uint32_t)v >> 16);
    p[3] = (uint8_t)((uint32_t)v >> 24);
}
static void eng_putmask(uint8_t *p, uint32_t v, uint32_t bytes)
{
    p[0] = (uint8_t)v;
    p[1] = (uint8_t)(v >> 8);
    if (bytes == 4u) {
        p[2] = (uint8_t)(v >> 16);
        p[3] = (uint8_t)(v >> 24);
    }
}
static void eng_open_gap(uint8_t *p, uint32_t len, uint32_t at, uint32_t n)   /* bytes at..len move up by n */
{
    uint32_t k;
    for (k = len; k > at; k--)
        p[k - 1u + n] = p[k - 1u];
}
static void eng_close_gap(uint8_t *p, uint32_t len, uint32_t at, uint32_t n)  /* bytes at + n..len move down by n */
{
    uint32_t k;
    for (k = at; k + n < len; k++)
        p[k] = p[k + n];
}
static void eng_cut(uint8_t *p, uint32_t *len, uint32_t at, uint32_t n)
{
    eng_close_gap(p, *len, at, n);
    *len -= n;
}
static void eng_gap(uint8_t *p, uint32_t *len, uint32_t at, uint32_t n)
{
    eng_open_gap(p, *len, at, n);
    *len += n;
}

/* Rewrite a binary of an older format in place into a counted one (ENG_COUNTED, engine.h eng_upgrade). The edits go from
 * the binary's end to its start, so the offsets worked out first stay valid: the morph B set, then the records, last
 * to first. */
int eng_upgrade(uint8_t *p, uint32_t *len, uint32_t cap)
{
    uint32_t ver, at, b, e, i, j, n0, morph, ncab, grow, nmod, mb, mbytes;
    uint8_t keep[ENG_MAX_MODULES], pres[ENG_MAX_MODULES], mask[(ENG_MAX_MODULES + 7u) / 8u];
    uint16_t rec[ENG_MAX_MODULES], bat[ENG_MAX_MODULES];   /* each record and its B values, in the older layout */
    if (*len < 8u || p[0] != 0xA1u || p[1] >= ENG_COUNTED)
        return *len >= 8u && p[0] == 0xA1u ? 0 : -1;
    ver = p[1];
    nmod = p[2];
    morph = p[6] & 1u;
    ncab = (uint32_t)p[4] | (uint32_t)p[5] << 8;
    mbytes = (nmod + 7u) / 8u;
    if (nmod > ENG_MAX_MODULES || !(b = eng_records_end(p, *len, 0)) || b + 4u * ncab > *len)
        return -1;
    b += 4u * ncab;                              /* the morph B set (in the old layout) */
    at = eng_records_at(p, *len);
    e = b;
    grow = nmod;                                 /* (the count bytes) */
    for (i = 0; i < nmod; i++) {                 /* what each record keeps */
        const def_t *d = &DEFS[p[at] & 0x7Fu];
        if (eng_mask_bytes(d, ver) != eng_mask_bytes(d, ENG_UPGRADED))
            return -1;                           /* (a type whose masks widened: none so far) */
        n0 = eng_npar(d, ver);
        rec[i] = (uint16_t)at;
        bat[i] = (uint16_t)e;
        if (morph && e + 4u * n0 > *len)
            return -1;
        e += morph ? 4u * n0 : 0u;
        at += 1u + 4u * n0 + eng_old_extra(d, ver);
    }
    for (i = 0; i < mbytes; i++)                 /* which modules have a B side: the mask after the B values, else every one */
        mask[i] = 0xFFu;
    if (morph && (p[7] & ENG_FLAG_MORPH_MODULES)) {
        if (e + mbytes > *len)
            return -1;
        for (i = 0; i < mbytes; i++)
            mask[i] = p[e + i];
    }
    if (morph && !(p[7] & ENG_FLAG_MORPH_MODULES))
        grow += mbytes;
    for (i = 0; i < nmod; i++) {
        const def_t *d = &DEFS[p[rec[i]] & 0x7Fu];
        uint32_t n, bi = morph && (mask[i >> 3] >> (i & 7u) & 1u), blk;
        n = n0 = eng_npar(d, ver);
        while (n && rd32(p + rec[i] + 1u + 4u * (n - 1u)) == d->pdef[n - 1u] && (!bi || rd32(p + bat[i] + 4u * (n - 1u)) == d->pdef[n - 1u]))
            n--;
        keep[i] = (uint8_t)n;
        pres[i] = 0;
        if (d->cvbase >= 0) {
            mb = eng_mask_bytes(d, ver);
            blk = rec[i] + 1u + 4u * n0;
            pres[i] = (uint8_t)((rd32(p + blk) != ENG_ONE ? ENG_PRES_ATT1 : 0u) | (rd32(p + blk + 4u) != ENG_ONE ? ENG_PRES_ATT2 : 0u)
                | (eng_rdmask(p + blk + 8u, mb) != eng_mask_template(d, 0) ? ENG_PRES_P1 : 0u)
                | (eng_rdmask(p + blk + 8u + mb, mb) != eng_mask_template(d, 1) ? ENG_PRES_P2 : 0u));
            grow += pres[i] ? 1u : 0u;
        }
        if (bi)
            grow += (n + 7u) / 8u;
    }
    if (*len + grow > cap)                       /* (as if every byte it gains came before any it loses) */
        return -1;
    if (morph) {                                 /* the B set, last module first: only the values off A, after a bitmap */
        if (p[7] & ENG_FLAG_MORPH_MODULES)
            eng_cut(p, len, e, mbytes);          /* (the mask moves to the set's start) */
        for (i = nmod; i-- > 0;) {
            const def_t *d = &DEFS[p[rec[i]] & 0x7Fu];
            uint8_t bits[8] = {0, 0, 0, 0, 0, 0, 0, 0};
            n0 = eng_npar(d, ver);
            if (!(mask[i >> 3] >> (i & 7u) & 1u)) {
                eng_cut(p, len, bat[i], 4u * n0);
                continue;
            }
            for (j = n0; j-- > 0;) {
                if (j < keep[i] && rd32(p + bat[i] + 4u * j) != rd32(p + rec[i] + 1u + 4u * j))
                    bits[j >> 3] |= (uint8_t)(1u << (j & 7u));
                else
                    eng_cut(p, len, bat[i] + 4u * j, 4u);
            }
            eng_gap(p, len, bat[i], (keep[i] + 7u) / 8u);
            for (j = 0; j < (keep[i] + 7u) / 8u; j++)
                p[bat[i] + j] = bits[j];
        }
        eng_gap(p, len, b, mbytes);
        for (i = 0; i < mbytes; i++)
            p[b + i] = (uint8_t)(i + 1u < mbytes || !(nmod & 7u) ? mask[i] : mask[i] & ((1u << (nmod & 7u)) - 1u));
        p[7] |= ENG_FLAG_MORPH_MODULES;
    }
    for (i = nmod; i-- > 0;) {                   /* the records, last first */
        const def_t *d = &DEFS[p[rec[i]] & 0x7Fu];
        n0 = eng_npar(d, ver);
        at = rec[i] + 1u + 4u * n0;              /* (the attenuverters and masks) */
        if (d->cvbase >= 0) {
            mb = eng_mask_bytes(d, ver);
            eng_cut(p, len, at + 8u + 2u * mb, 4u * mb);   /* (the knob masks k1..k4) */
            if (!pres[i])
                eng_cut(p, len, at, 8u + 2u * mb);
            else {
                if (!(pres[i] & ENG_PRES_P2))
                    eng_cut(p, len, at + 8u + mb, mb);
                if (!(pres[i] & ENG_PRES_P1))
                    eng_cut(p, len, at + 8u, mb);
                if (!(pres[i] & ENG_PRES_ATT2))
                    eng_cut(p, len, at + 4u, 4u);
                if (!(pres[i] & ENG_PRES_ATT1))
                    eng_cut(p, len, at, 4u);
                eng_gap(p, len, at, 1u);
                p[at] = pres[i];
            }
        }
        eng_cut(p, len, rec[i] + 1u + 4u * keep[i], 4u * (n0 - keep[i]));
        eng_gap(p, len, rec[i] + 1u, 1u);
        p[rec[i] + 1u] = (uint8_t)(keep[i] | (d->cvbase >= 0 && !pres[i] ? ENG_REC_TEMPLATE : 0u));
    }
    p[1] = ENG_UPGRADED;                         /* (counted records; the panel, cables and row names as they were, D-299) */
    return 0;
}
/* where binary p's side section starts, or would start (right after the cables), read as format v; 0 if malformed */
static uint32_t eng_sides_at(uint8_t *p, uint32_t len, uint32_t v)
{
    uint32_t at, was = p[1];
    p[1] = (uint8_t)v;
    at = eng_records_end(p, len, 0);
    at = at ? eng_cables_to(p, len, at) : 0u;
    p[1] = (uint8_t)was;
    return at;
}
int eng_widen(uint8_t *p, uint32_t *len, uint32_t cap)
{
    uint32_t at;
    if (*len >= 8u && p[0] == 0xA1u && p[1] >= ENG_WIDE)
        return 0;
    if (*len < 8u || p[0] != 0xA1u || !eng_can_wide(p) || *len + 1u > cap
        || !(at = eng_sides_at(p, *len, p[1])) || at > *len)
        return -1;
    eng_gap(p, len, at, 1u);
    p[at] = 0;                                   /* (no side cable) */
    p[1] = ENG_WIDE;
    return 0;
}
void eng_narrow(uint8_t *p, uint32_t *len, uint32_t v)
{
    uint32_t at;
    if (*len < 8u || p[0] != 0xA1u || p[1] != ENG_WIDE || v >= ENG_WIDE || v < ENG_SLIM || !(at = eng_sides_at(p, *len, v))
        || at >= *len || p[at])
        return;                                  /* (a binary raised past ENG_WIDE holds that format's parameters: kept) */
    eng_cut(p, len, at, 1u);
    p[1] = (uint8_t)v;
}
/* the length of a text of at most n bytes, zero padded (a label or a row name before ENG_SLIM) */
static uint32_t eng_padded_len(const uint8_t *s, uint32_t n)
{
    uint32_t k = 0;
    while (k < n && s[k])
        k++;
    return k;
}
/* a Drum map row name of ENG_DRUM_NAME bytes, zero padded, is row r's default (DRUM_ROW_NAME) */
static int eng_name_default(const uint8_t *s, uint32_t r)
{
    const uint8_t *d = (const uint8_t *)DRUM_ROW_NAME[r];
    uint32_t k;
    for (k = 0; k < ENG_DRUM_NAME && (s[k] || d[k]); k++)
        if (s[k] != d[k])
            return 0;
    return 1;
}
static void eng_copy(uint8_t *d, const uint8_t *s, uint32_t n)
{
    while (n--)
        *d++ = *s++;
}
/* a counted binary of a format before ENG_SLIM rewritten in place in ENG_SLIM's layout (patchbin.ts SLIM, D-1025), as
 * the editor writes the same patch in it: the panel labels by their length; the 3-byte cables (ENG_FLAG_CABLES3) grouped
 * by the module they go into when that is smaller and no module takes more than 15 (cablesGrouped), else 4 bytes each
 * (the flag cleared); the Drum map row names only off their default (DRUM_ROW_NAME). The same values: it plays the same.
 * The sections after it are found by their sizes, and no format gate before ENG_SLIM refuses what an older one allowed.
 * 0 done, -1 malformed or too big for cap (left as it was) */
static int eng_slim(uint8_t *p, uint32_t *len, uint32_t cap)
{
    uint8_t buf[5u + ENG_PANEL_LABELS * (1u + ENG_PANEL_LABEL)], cnt[ENG_MAX_MODULES];
    uint32_t pan = eng_panel_at(p, *len), cab = eng_records_end(p, *len, 0), ncab = (uint32_t)p[4] | (uint32_t)p[5] << 8;
    uint32_t nb = (p[2] + 1u) / 2u, three = p[7] & ENG_FLAG_CABLES3, group = three && nb < 2u * ncab, nam = 0, nm = 0;
    uint32_t np = 5u, nn = 0, grow = 0, i, r, k, w;
    if (*len < 8u || p[1] < ENG_COUNTED || p[1] >= ENG_SLIM || !pan || !cab || !eng_cables_to(p, *len, cab))
        return -1;
    for (i = 0; i < ENG_PANEL_LABELS; i++)       /* (the sizes first: the labels, the cables, the names) */
        if ((w = eng_padded_len(p + pan + 4u + i * ENG_PANEL_LABEL, ENG_PANEL_LABEL)))
            np += 1u + w;
    for (i = 0; i < p[2]; i++)
        cnt[i] = 0;
    for (i = 0; three && i < ncab; i++)
        if (++cnt[p[cab + 3u * i + 1u]] > 15u)
            group = 0;
    if ((p[6] & 128u) && (!(nam = eng_section_at(p, *len, ENG_SEC_NAMES)) || !eng_names_end(p, *len, nam)))
        return -1;
    nm = nam ? p[nam] : 0u;
    for (i = 0; i < nm; i++)
        for (nn += 2u, r = 0; r < ENG_DRUM_ROWS; r++) {
            const uint8_t *s = p + nam + 2u + i * (1u + ENG_DRUM_ROWS * ENG_DRUM_NAME) + r * ENG_DRUM_NAME;
            if (!eng_name_default(s, r))
                nn += 1u + eng_padded_len(s, ENG_DRUM_NAME);
        }
    grow += np > ENG_PANEL_BYTES ? np - ENG_PANEL_BYTES : 0u;
    grow += three && !group ? ncab : group && nb > ncab ? nb - ncab : 0u;
    grow += nn > nm * (1u + ENG_DRUM_ROWS * ENG_DRUM_NAME) ? nn - nm * (1u + ENG_DRUM_ROWS * ENG_DRUM_NAME) : 0u;
    if (*len + grow > cap)
        return -1;
    for (i = nm; i-- > 0;) {                     /* the names, the last map first (the offsets before it stay) */
        uint32_t e = nam + 1u + i * (1u + ENG_DRUM_ROWS * ENG_DRUM_NAME);
        uint8_t ent[2u + ENG_DRUM_ROWS * (1u + ENG_DRUM_NAME)];
        ent[0] = p[e];
        ent[1] = 0;
        for (k = 2u, r = 0; r < ENG_DRUM_ROWS; r++) {
            const uint8_t *s = p + e + 1u + r * ENG_DRUM_NAME;
            if (eng_name_default(s, r))
                continue;
            w = eng_padded_len(s, ENG_DRUM_NAME);
            ent[1] |= (uint8_t)(1u << r);
            ent[k++] = (uint8_t)w;
            eng_copy(ent + k, s, w);
            k += w;
        }
        if (k < 1u + ENG_DRUM_ROWS * ENG_DRUM_NAME)
            eng_cut(p, len, e + k, 1u + ENG_DRUM_ROWS * ENG_DRUM_NAME - k);
        else
            eng_gap(p, len, e + 1u + ENG_DRUM_ROWS * ENG_DRUM_NAME, k - (1u + ENG_DRUM_ROWS * ENG_DRUM_NAME));
        eng_copy(p + e, ent, k);
    }
    if (group) {                                 /* the cables by the module they go into, in their order (a stable sort),
                                                  * then u8 from module, u8 the ports; the counts before them */
        for (i = 1; i < ncab; i++)
            for (k = i; k && p[cab + 3u * k - 2u] > p[cab + 3u * k + 1u]; k--)
                for (r = 0; r < 3u; r++) {
                    uint8_t t = p[cab + 3u * k - 3u + r];
                    p[cab + 3u * k - 3u + r] = p[cab + 3u * k + r];
                    p[cab + 3u * k + r] = t;
                }
        for (i = 0; i < ncab; i++) {
            uint8_t from = p[cab + 3u * i], ports = p[cab + 3u * i + 2u];
            p[cab + 2u * i] = from;
            p[cab + 2u * i + 1u] = ports;
        }
        eng_cut(p, len, cab + 2u * ncab, ncab);
        eng_gap(p, len, cab, nb);
        for (i = 0; i < nb; i++)
            p[cab + i] = 0;
        for (i = 0; i < p[2]; i++)
            p[cab + (i >> 1)] |= (uint8_t)(cnt[i] << (4u * (i & 1u)));
    } else if (three) {                          /* 4 bytes a cable: from module, its output, to module, its input */
        eng_gap(p, len, cab + 3u * ncab, ncab);
        for (i = ncab; i-- > 0;) {
            uint8_t from = p[cab + 3u * i], to = p[cab + 3u * i + 1u], ports = p[cab + 3u * i + 2u];
            p[cab + 4u * i] = from;
            p[cab + 4u * i + 1u] = ports >> 4;
            p[cab + 4u * i + 2u] = to;
            p[cab + 4u * i + 3u] = ports & 15u;
        }
        p[7] &= (uint8_t)~ENG_FLAG_CABLES3;
    }
    buf[0] = p[pan];                             /* the panel: its two masks, the labels it holds, each by its length */
    buf[1] = p[pan + 1u];
    buf[2] = p[pan + 2u];
    buf[3] = p[pan + 3u];
    buf[4] = 0;
    for (k = 5u, i = 0; i < ENG_PANEL_LABELS; i++)
        if ((w = eng_padded_len(p + pan + 4u + i * ENG_PANEL_LABEL, ENG_PANEL_LABEL))) {
            buf[4] |= (uint8_t)(1u << i);
            buf[k++] = (uint8_t)w;
            eng_copy(buf + k, p + pan + 4u + i * ENG_PANEL_LABEL, w);
            k += w;
        }
    if (k < ENG_PANEL_BYTES)
        eng_cut(p, len, pan + k, ENG_PANEL_BYTES - k);
    else
        eng_gap(p, len, pan + ENG_PANEL_BYTES, k - ENG_PANEL_BYTES);
    eng_copy(p + pan, buf, k);
    p[1] = ENG_SLIM;
    return 0;
}
/* a counted binary raised to format v for an FM-1 edit of a parameter appended in v (the Harmonizer's `invkeys`, format 68,
 * #1311): one before ENG_SLIM takes its layout first (eng_slim), then it is made ENG_WIDE (eng_widen); the formats after
 * ENG_WIDE only append parameters, so the format byte is then all that changes (no type's parameter masks change width
 * from ENG_COUNTED on: eng_mask_bytes). One with disabled-input masks (flag bit 2) is not raised to ENG_WTABS or later,
 * where that bit marks the patch's wavetables (#1473). 0 done, -1 not counted, an FX bus, masks across ENG_WTABS,
 * malformed or too big for cap (left as it was) */
static int eng_raise(uint8_t *p, uint32_t *len, uint32_t cap, uint32_t v)
{
    if (v > ENG_PATCH_VERSION || !eng_can_raise(p) || ((p[6] & 4u) && p[1] < ENG_WTABS && v >= ENG_WTABS)
        || (p[1] < ENG_WIDE && *len + 1u > cap)
        || (p[1] < ENG_SLIM && eng_slim(p, len, cap - 1u)) || eng_widen(p, len, cap))
        return -1;
    if (p[1] < v)
        p[1] = (uint8_t)v;
    return 0;
}

/* the offset of module `mod`'s record in a counted binary, 0 if malformed */
static uint32_t eng_rec_at(const uint8_t *p, uint32_t len, uint32_t mod)
{
    uint32_t at = eng_records_at(p, len), i;
    if (!at || mod >= p[2])
        return 0;
    for (i = 0; i < mod; i++) {
        if (!eng_rec_ok(p, len, at))
            return 0;
        at += eng_rec_size(p, at);
    }
    return eng_rec_ok(p, len, at) ? at : 0;
}
/* the offset of module `mod`'s B bitmap in a counted binary (eng_bset_walk), 0 when it has no B side or no B set; *bad
 * set when the binary is malformed */
static uint32_t eng_b_at(const uint8_t *p, uint32_t len, uint32_t mod, int *bad)
{
    uint32_t at;
    *bad = 0;
    if (!(p[6] & 1u))
        return 0;
    if (!(at = eng_records_end(p, len, 0)) || !(at = eng_cables_to(p, len, at)) || at + (p[2] + 7u) / 8u > len) {
        *bad = 1;
        return 0;
    }
    if (!(p[at + (mod >> 3)] >> (mod & 7u) & 1u))
        return 0;
    if (!(at = eng_bset_walk(p, len, at, mod)))
        *bad = 1;
    return at;
}

int eng_rec_grow(uint8_t *p, uint32_t *len, uint32_t cap, uint32_t mod, uint32_t npar)
{
    uint32_t at, bm, j, n, k, gb;
    int bad;
    const def_t *d;
    if (*len < 8u || p[0] != 0xA1u || p[1] < ENG_COUNTED || mod >= p[2] || !eng_records_end(p, *len, 0) || !(at = eng_rec_at(p, *len, mod)))
        return -1;
    d = &DEFS[p[at] & 0x7Fu];
    n = p[at + 1u] & ENG_REC_COUNT;
    if (npar > d->npar)
        return -1;
    k = npar > n ? npar - n : 0u;
    if (!k && npar <= eng_npar(d, p[1]))
        return 0;
    bm = k ? eng_b_at(p, *len, mod, &bad) : (bad = 0, 0u);
    gb = bm ? (npar + 7u) / 8u - (n + 7u) / 8u : 0u;   /* (its B bitmap's bytes: the new parameters' B is their A) */
    if (bad || *len + 4u * k + gb > cap)
        return -1;
    if (npar > eng_npar(d, p[1])) {              /* (the room for the record's growth kept: a raise is never undone) */
        if (!d->psince || eng_raise(p, len, cap - 4u * k - gb, d->psince[npar - 1u]) || !(at = eng_rec_at(p, *len, mod)))
            return -1;
        bm = k ? eng_b_at(p, *len, mod, &bad) : 0u;   /* (SLIM's panel moved the record, the side section the B set) */
        if (k && bad)
            return -1;
    }
    if (!k)
        return 0;
    if (gb) {                                    /* the B set first: it comes after the record */
        eng_gap(p, len, bm + (n + 7u) / 8u, gb);
        for (j = 0; j < gb; j++)
            p[bm + (n + 7u) / 8u + j] = 0;
    }
    eng_gap(p, len, at + 2u + 4u * n, 4u * k);
    for (j = n; j < npar; j++)
        eng_put32(p + at + 2u + 4u * j, d->pdef[j]);
    p[at + 1u] = (uint8_t)((p[at + 1u] & ~ENG_REC_COUNT) | npar);
    return 0;
}

int eng_b_keep(uint8_t *p, uint32_t *len, uint32_t cap, uint32_t mod, uint32_t par)
{
    uint32_t at, bm, n, v;
    int bad;
    if (*len < 8u || p[0] != 0xA1u || p[1] < ENG_COUNTED || !(p[6] & 1u))
        return *len >= 8u && p[0] == 0xA1u ? 0 : -1;
    if (mod >= p[2] || !(at = eng_rec_at(p, *len, mod)))
        return -1;
    n = p[at + 1u] & ENG_REC_COUNT;
    bm = eng_b_at(p, *len, mod, &bad);
    if (bad || (bm && par >= n))
        return -1;
    if (!bm || (p[bm + (par >> 3)] >> (par & 7u) & 1u))
        return 0;                                /* (no B side, or its B value is there) */
    if (*len + 4u > cap)
        return -1;
    v = bm + (n + 7u) / 8u + 4u * eng_bits(p + bm, par);   /* (after the B values of the parameters before it) */
    eng_gap(p, len, v, 4u);
    eng_put32(p + v, rd32(p + at + 2u + 4u * par));
    p[bm + (par >> 3)] |= (uint8_t)(1u << (par & 7u));
    return 0;
}

uint32_t eng_rec_matrix(uint8_t *p, uint32_t *len, uint32_t cap, uint32_t mod)
{
    uint32_t at, blk, pres, need, q, k, mb;
    const def_t *d;
    if (*len < 8u || p[0] != 0xA1u || p[1] < ENG_COUNTED || mod >= p[2] || !eng_records_end(p, *len, 0) || !(at = eng_rec_at(p, *len, mod)))
        return 0;
    d = &DEFS[p[at] & 0x7Fu];
    if (d->cvbase < 0)
        return 0;
    mb = eng_mask_bytes(d, p[1]);
    blk = eng_rec_block(p, at);
    pres = (p[at + 1u] & ENG_REC_TEMPLATE) ? 0u : p[blk];
    if (pres == ENG_PRES_ALL)
        return blk + 1u;
    need = ((p[at + 1u] & ENG_REC_TEMPLATE) ? 1u : 0u) + eng_pres_bytes(d, p[1], ENG_PRES_ALL & ~pres);
    if (*len + need > cap)
        return 0;
    if (p[at + 1u] & ENG_REC_TEMPLATE) {         /* (the presence byte goes in) */
        eng_gap(p, len, blk, 1u);
        p[at + 1u] &= (uint8_t)~ENG_REC_TEMPLATE;
    }
    p[blk] = ENG_PRES_ALL;
    for (q = blk + 1u, k = 0; k < 4u; k++) {     /* att1, att2, p1, p2: the missing ones at their template */
        uint32_t sz = k < 2u ? 4u : mb;
        if (!(pres & (1u << k))) {
            eng_gap(p, len, q, sz);
            if (k < 2u)
                eng_put32(p + q, ENG_ONE);
            else
                eng_putmask(p + q, eng_mask_template(d, k - 2u), mb);
        }
        q += sz;
    }
    return blk + 1u;
}

static int32_t morph_unit(const def_t *d, uint32_t j, int32_t v);

/* the shared keyboard and the poly groups as the binary describes them, all parts silent */
static void groups_reset(void)
{
    uint32_t g, v, j, pv0 = 0;
    for (g = 0; g <= E.ngrp; g++) {
        E.grp[g].rot = 0;
        E.grp[g].nheld = 0;
        E.grp[g].down[0] = E.grp[g].down[1] = E.grp[g].down[2] = E.grp[g].down[3] = 0;
        E.grp[g].pv0 = (uint8_t)pv0;
        pv0 += E.grp[g].parts;
    }
    for (v = 0; v < ENG_NPV; v++) {
        uint8_t *z = (uint8_t *)&E.pv[v];
        for (j = 0; j < sizeof E.pv[v]; j++)
            z[j] = 0;
        E.pv[v].note = 255u;
        E.pv[v].mtimbre = 64u;           /* (MPE's timbre at rest, eng_mpe) */
    }
    for (g = 1; g <= E.ngrp; g++)                /* the drift walks: modules.ts driftSeed(g, part) */
        for (v = 0; v < E.grp[g].parts; v++)
            walk_init(&E.pv[E.grp[g].pv0 + v].dw, (0x51edu + g * 16u + v) * 0x9e3779b9u);
}

/* the note slices' firsts in their order (E.nnotes): every track's pattern 0, then track by track its patterns 1.. (eng_load
 * reads them in that order and leaves each slice's count in its pat_first, which this turns into its first) */
static void pat_layout(void)
{
    uint32_t t, k, n = 0, c;
    for (t = 0; t < E.ntrk; t++) {
        c = E.pat_first[t][0];
        E.pat_first[t][0] = (uint16_t)n;
        n += c;
    }
    for (t = 0; t < E.ntrk; t++)
        for (k = 1; k < ENG_PATTERNS; k++) {
            c = E.pat_first[t][k];
            E.pat_first[t][k] = (uint16_t)n;
            n += c;
        }
}
/* the slices after track t's pattern p (pat_layout's order) moved by d notes (trk_put_at) */
static void pat_shift(uint32_t t, uint32_t p, uint32_t d)
{
    uint32_t u, k;
    for (u = t + 1u; !p && u < E.ntrk; u++)
        E.pat_first[u][0] = (uint16_t)(E.pat_first[u][0] + d);
    for (u = p ? t : 0u; u < E.ntrk; u++)
        for (k = u == t && p ? p + 1u : 1u; k < ENG_PATTERNS; k++)
            E.pat_first[u][k] = (uint16_t)(E.pat_first[u][k] + d);
}

static int aot_buffer_guard(const uint8_t *p, uint32_t len);
static void aot_bind(const uint8_t *p, uint32_t len, uint32_t lines);   /* aot.c (#808) */
/* eng_load's phases (#1552), timed on the device: a timestamp at its start and after each phase (modular.c ENG_LMARK,
 * DIAG page 203, tools/m1_link.py loadtime). Compiled out unless ENG_LMARK is defined. */
enum { LM_START, LM_RECORDS, LM_SECTIONS, LM_COPIES, LM_ORDER, LM_SCHED, LM_PLACE, LM_SUMS, LM_LINES, LM_TAIL, LM_AOT, LM_N };
#ifndef ENG_LMARK
#define ENG_LMARK(k) ((void)0)
#endif
/* eng_load's scratch on the main loop's stack (#1452): one area its phases take in turn, as none needs another's lists */
typedef union {
    struct {                                     /* reading the records: each module's poly group, the parameters its
                                                  * record holds; then the order's marks (visit) */
        uint8_t member[ENG_MAX_MODULES], held[ENG_MAX_MODULES], st[ENG_MAX_MODULES];
    } rd;
    struct {                                     /* the two-core schedule (sched_build, sch_build_t) */
        uint32_t fin[SCH_KIX + SCH_KMAX];
        uint8_t at[SCH_KIX + SCH_KMAX], pos[ENG_MAX_MODULES];
    } sch;
    struct {                                     /* the lines: their bytes, places and areas; bufs_place's pos and seg_end */
        uint32_t sz[ENG_MAX_LINES], off[ENG_MAX_LINES];
        uint8_t reg[ENG_MAX_LINES], pos[ENG_MAX_MODULES], seg_end[ENG_MAX_MODULES];
    } ln;
} load_scratch_t;
static void sched_build(load_scratch_t *s);                             /* the patch's two-core schedule (#802) */
static void sched_off(void);
uint32_t eng_origins_end(const uint8_t *p, uint32_t len, uint32_t at)
{
    uint32_t n, i, previous = 0;
    if (p[1] < 54u || at > len || len - at < 2u) return 0;
    n = (uint32_t)p[at] | (uint32_t)p[at + 1u] << 8;
    at += 2u;
    if (n > 16u * 64u || n > (len - at) / 6u) return 0;
    for (i = 0; i < n; i++, at += 6u) {
        uint32_t key = (uint32_t)p[at] * 64u + p[at + 1u];
        if (p[at] >= p[2] || p[at + 1u] >= 64u || (i && key <= previous)
            || eng_type_at(p, len, p[at]) != T_STEPS) return 0;
        previous = key;
    }
    return at;
}
/* the end of format 73's wavetables section from `at` (ENG_WTABS, #1473: the patch's own tables, patchbin.ts
 * wavetableRecord), 0 if malformed: a table count of 1..ENG_WT_TABLES, frame counts of 0..ENG_WT_LEN, frames under
 * WT_FRAMES, shifts within +-48 semitones. Out of line: inlined, it grew eng_section_at (FAST_TEXT) past NOINIT */
ENG_RARE uint32_t eng_wtab_end(const uint8_t *p, uint32_t len, uint32_t at)
{
    uint32_t t, n, k, h;
    if (at >= len || p[at] < 1u || p[at] > ENG_WT_TABLES)
        return 0;
    for (t = p[at++]; t; t--) {
        if (at >= len)
            return 0;
        h = p[at++];
        n = h & 31u;
        if (n > ENG_WT_LEN || (h & 0x60u) || ((h & ENG_WT_SHIFTED) && !n) || at + ((h & ENG_WT_SHIFTED) ? 2u : 1u) * n > len)
            return 0;
        for (k = 0; k < n; k++)
            if (p[at + k] >= WT_FRAMES || ((h & ENG_WT_SHIFTED) && ((int8_t)p[at + n + k] < -48 || (int8_t)p[at + n + k] > 48)))
                return 0;
        at += ((h & ENG_WT_SHIFTED) ? 2u : 1u) * n;
    }
    return at;
}
/* the sections eng_section_at walks, in their order: the header byte and bit that say a binary has one, and its end */
typedef uint32_t (*sec_end_t)(const uint8_t *p, uint32_t len, uint32_t at);
static const struct { uint8_t byte, bit; sec_end_t end; } SECTIONS[ENG_SEC_FX] = {
    { 6, 16u, eng_notes_end }, { 7, ENG_FLAG_PATTERNS, eng_patterns_end }, { 7, ENG_FLAG_LOCKS, eng_locks_end },
    { 7, ENG_FLAG_LINKS, eng_links_end }, { 6, 32u, eng_devices_end }, { 7, ENG_FLAG_EXTRAS, eng_extras_end },
    { 6, 64u, eng_buttons_end }, { 6, 128u, eng_names_end }, { 7, ENG_FLAG_ORIGINS, eng_origins_end } };
uint32_t eng_section_at(const uint8_t *p, uint32_t len, uint32_t sec)
{
    uint32_t at, k;
    if (len < 8u || !(at = eng_cables_end(p, len))) return 0;
    if ((p[6] & 4u) && !(at = p[1] >= ENG_WTABS ? eng_wtab_end(p, len, at) : at + p[2])) return 0;   /* (the disabled-input masks; format 73: the wavetables) */
    if ((p[6] & 8u) && !(at = eng_routes_end(p, len, at))) return 0;
    for (k = 0; k < sec; k++)
        if ((p[SECTIONS[k].byte] & SECTIONS[k].bit) && !(at = SECTIONS[k].end(p, len, at))) return 0;
    return at;
}
uint32_t eng_origins_at(const uint8_t *p, uint32_t len)
{
    uint32_t at;
    if (len < 8u || !(p[7] & ENG_FLAG_ORIGINS) || !(at = eng_section_at(p, len, ENG_SEC_ORIGINS))) return 0;
    return eng_origins_end(p, len, at) ? at : 0;
}
uint32_t eng_origin_record(const uint8_t *p, uint32_t len, uint32_t module, uint32_t pattern)
{
    uint32_t at = eng_origins_at(p, len), end;
    if (!at) return 0;
    end = eng_origins_end(p, len, at);
    for (at += 2u; at < end; at += 6u)
        if (p[at] == module && p[at + 1u] == pattern) return at;
    return 0;
}
uint32_t eng_links_at(const uint8_t *p, uint32_t len)
{
    uint32_t at = eng_section_at(p, len, ENG_SEC_LINKS);
    return at && at <= len && (!(p[7] & ENG_FLAG_LINKS) || eng_links_end(p, len, at)) ? at : 0;
}
const uint8_t *eng_skip_fx(const uint8_t *p, const uint8_t *end, uint16_t flags)
{
    eng_mset_t seen = mset_none();
    uint32_t s, k, count, previous = 0;
    if (!p || !end || p > end) return 0;
    if (!(flags & ENG_FLAG_FX_BUS)) return p;
    if (p == end || !(count = *p++) || count > ENG_FX_STAGE_COUNT) return 0;
    for (s = 0; s < count; s++) {
        uint32_t n, kind;
        if ((uint32_t)(end - p) < 4u) return 0;
        kind = p[0];
        if (kind >= ENG_FX_STAGE_COUNT || (s && kind <= previous)) return 0;
        previous = kind;
        n = p[3];
        p += 4u;
        if (!n || n > ENG_FX_TARGETS_MAX || (uint32_t)(end - p) < n) return 0;
        for (k = 0; k < n; k++) {
            uint32_t m = p[k];
            if (m >= ENG_MAX_MODULES || mset_has(seen, m)) return 0;
            seen = mset_or(seen, mset_one(m));
        }
        p += n;
    }
    return p;
}
/* past flag bit 14's section starting at `at` (at itself when the binary has none; 0: malformed): formats 55..65 the
 * master FX bus (eng_skip_fx), format 66 the FX rack (engine.h) */
uint32_t eng_rack_end(const uint8_t *p, uint32_t len, uint32_t at)
{
    eng_mset_t seen = mset_none();
    uint32_t e, k, ne, nd, runs = 0;
    const uint8_t *q, *end;
    if (len < 8u || at > len) return 0;
    if (!(p[7] & (ENG_FLAG_FX_BUS >> 8))) return at;
    if (p[1] < 66u) {
        q = eng_skip_fx(p + at, p + len, (uint16_t)((uint16_t)p[6] | (uint16_t)p[7] << 8));
        return q ? (uint32_t)(q - p) : 0u;
    }
    q = p + at;
    end = p + len;
    if (q == end || (ne = *q++) > ENG_FX_EFFECTS) return 0;
    for (e = 0; e < ne; e++) {
        uint32_t n;
        if ((uint32_t)(end - q) < 2u) return 0;
        n = q[1];
        q += 2u;
        if (n > ENG_FX_TARGETS_MAX || (runs += n) > ENG_FX_RUNS || (uint32_t)(end - q) < n) return 0;
        for (k = 0; k < n; k++) {
            uint32_t m = q[k];
            if (m >= ENG_MAX_MODULES || mset_has(seen, m)) return 0;
            seen = mset_or(seen, mset_one(m));
        }
        q += n;
    }
    if (q == end || (nd = *q++) > ENG_FX_DRAWERS || (!ne && !nd) || (uint32_t)(end - q) < 3u * nd) return 0;
    for (k = 0; k < nd; k++, q += 3u)
        if ((uint32_t)q[1] + q[2] > ne) return 0;
    return (uint32_t)(q - p);
}

uint32_t eng_maps_at(const uint8_t *p, uint32_t len)
{
    uint32_t at = len >= 8u ? eng_section_at(p, len, ENG_SEC_FX) : 0u;
    if (!at || at > len || !(at = eng_rack_end(p, len, at)))
        return 0;
    if (p[6] & 2u) {                             /* (the macro ranges: u8 count, five bytes each) */
        if (at >= len)
            return 0;
        at += 1u + 5u * p[at];
    }
    return at <= len ? at : 0;
}

uint32_t eng_maps(const uint8_t *p, uint32_t len, const uint8_t **e)
{
    uint32_t at = eng_maps_at(p, len);
    if (!at || at >= len || at + 1u + ENG_MAP_BYTES * p[at] != len)
        return 0;
    *e = p + at + 1u;
    return p[at];
}

int eng_maps_set(uint8_t *p, uint32_t *len, uint32_t cap, const uint8_t *e, uint32_t n)
{
    uint32_t at = eng_maps_at(p, *len), k;
    if (!at || n > ENG_MAPS_MAX || (n && at + 1u + ENG_MAP_BYTES * n > cap))
        return 0;
    if (!n) {
        *len = at;
        return 1;
    }
    for (k = 0; k < ENG_MAP_BYTES * n; k++)       /* (e is never inside p) */
        p[at + 1u + k] = e[k];
    p[at] = (uint8_t)n;
    *len = at + 1u + ENG_MAP_BYTES * n;
    return 1;
}

int eng_map_edit(uint8_t *p, uint32_t *len, uint32_t cap, uint32_t src, uint32_t mod, uint32_t par, uint32_t lo, uint32_t hi, int on)
{
    uint8_t keep[ENG_MAPS_MAX * ENG_MAP_BYTES];
    const uint8_t *e = 0;
    uint32_t at = eng_maps_at(p, *len), n, i, k, m = 0, dropped = 0;
    if (!at)
        return 0;
    n = eng_maps(p, *len, &e);
    if (!n && at != *len)                        /* (a section that does not end the binary) */
        return 0;
    for (i = 0; i < n; i++, e += ENG_MAP_BYTES) {
        if (e[0] == src || (on && e[1] == mod && e[2] == par)) {
            dropped++;
            continue;
        }
        if (m < ENG_MAPS_MAX)
            for (k = 0; k < ENG_MAP_BYTES; k++)
                keep[ENG_MAP_BYTES * m + k] = e[k];
        m++;
    }
    if (!on) {
        if (!dropped)
            return 0;
    } else {
        if (m >= ENG_MAPS_MAX)
            return 0;
        keep[ENG_MAP_BYTES * m] = (uint8_t)src;
        keep[ENG_MAP_BYTES * m + 1u] = (uint8_t)mod;
        keep[ENG_MAP_BYTES * m + 2u] = (uint8_t)par;
        keep[ENG_MAP_BYTES * m + 3u] = (uint8_t)lo;
        keep[ENG_MAP_BYTES * m + 4u] = (uint8_t)hi;
        m++;
    }
    return eng_maps_set(p, len, cap, keep, m);
}

/* The record cannot point at a made-up page. Check the assembly device, every target
 * appearing in its parameter rows (including tied extras), and the first such page. */
static int fx_page_valid(const uint8_t *p, uint32_t len, uint32_t at, const uint8_t *rec)
{
    uint32_t d, g, r, ndev, first = 256u, found = 0, np = 0, pages = 0;
    if (!at || at >= len || rec[1] >= 32u || rec[2] >= 32u || rec[1] >= (ndev = p[at++])) return 0;
    for (d = 0; d < ndev; d++) {
        uint32_t kind = p[at++];
        if (kind == 0u || kind == ENG_DEV_NAMED) {
            uint32_t m = p[at++];
            if (m >= E.nmod) return 0;
            pages += (DEFS[E.node[m].type].npar + 3u) / 4u;
            if (kind == ENG_DEV_NAMED) at += 1u + p[at];
            continue;
        }
        at += 1u + p[at];
        np = p[at++];
        if (d == rec[1] && (kind != 1u || rec[2] >= np || pages + rec[2] >= 160u)) return 0;
        for (g = 0; g < np; g++) {
            uint32_t nr;
            at += 1u + p[at];
            nr = p[at + 3u];
            if (d == rec[1] && !nr) return 0;
            if (nr) pages++;
            at += 4u;
            for (r = 0; r < nr; r++) {
                uint32_t mod = p[at], par = p[at + 1u], k, more;
                if (d == rec[1] && (mod >= E.nmod || (par & 0x80u) ||
                    (par & ~ENG_ROW_MORE) >= DEFS[E.node[mod].type].npar)) return 0;
                if (d == rec[1] && !(par & 0x80u))
                    for (k = 0; k < rec[3]; k++) if (mod == rec[4u + k]) {
                        if (first == 256u) first = g;
                        found |= 1u << k;
                    }
                at += 2u;
                at += 1u + p[at];
                if (!(par & ENG_ROW_MORE)) continue;
                if (par & 0x80u) { at++; continue; }
                more = p[at++];
                if (d == rec[1])
                    for (uint32_t a = 0; a < more; a++) {
                        uint32_t m = p[at + 2u * a], j = p[at + 2u * a + 1u];
                        if (m >= E.nmod || j >= DEFS[E.node[m].type].npar) return 0;
                        for (k = 0; k < rec[3]; k++) if (m == rec[4u + k]) {
                            if (first == 256u) first = g;
                            found |= 1u << k;
                        }
                    }
                at += 2u * more;
                more = p[at++];
                while (more--) at += 1u + p[at];
            }
        }
    }
    return first == rec[2] && found == (1u << rec[3]) - 1u;
}

/* effect e (fx.count of them so far) on device `device` with the n targets at q, from run `r`: they share one on/off,
 * on when any of them was saved playing; 0 when a target cannot run as an effect's (a poly copy, no through input) or,
 * in a bus (`type`), is not its stage's type. A stereo target's two copies share its run (m_fx) */
static int fx_effect(uint32_t e, uint32_t device, uint32_t n, const uint8_t *q, uint32_t r, uint32_t type)
{
    uint32_t k, on = 0;
    for (k = 0; k < n; k++) {
        uint32_t m = q[k];
        if (m >= E.nmod || (type && E.node[m].type != type) || E.node[m].grp || E.node[m].ninst > 2u
            || DEFS[E.node[m].type].thru < 0) return 0;
        on |= !E.node[m].bypass;
    }
    fx.device[e] = (uint8_t)device;
    fx.first[e] = (uint8_t)r;
    fx.n[e] = (uint8_t)n;
    if (on) fx.on |= 1u << e;
    for (k = 0; k < n; k++, r++) {
        uint32_t m = q[k];
        fx.run_mod[r] = (uint8_t)m;
        fx.run_eff[r] = (uint8_t)e;
        E.node[m].fxrun = (uint8_t)(1u + r);
        E.node[m].bypass = (uint8_t)!on;
        fx.run[r].gain = on ? FX_RAMP : 0u;
        fx.run[r].fade = FX_FULL;
        fx.run[r].tail = (uint8_t)on;
        fx.run[r].quiet = 0;
        fx.run[r].clr = 0;   /* eng_load zeroed every line */
    }
    return 1;
}

/* flag bit 14's section at `at`: the FX rack (format 66) or the master FX bus (55..65), its stages loaded as the effects
 * of one Output drawer; `devices`: where the device pages start */
static int fx_load(const uint8_t *p, uint32_t len, uint32_t at, uint32_t devices)
{
    static const uint8_t types[ENG_FX_STAGE_COUNT] = { T_SHAPE, T_CHORUS, T_DELAY, T_REVERB };
    uint32_t end = eng_rack_end(p, len, at), e, r, count, ndev;
    const uint8_t *q = p + at;
    if (!end) return 0;
    if (!(p[7] & (ENG_FLAG_FX_BUS >> 8))) return (int)at;
    count = *q++;
    if (p[1] < 66u) {
        uint32_t device = q[1];
        for (e = 0, r = 0; e < count; e++) {
            if (q[1] != device || !fx_page_valid(p, len, devices, q) || !fx_effect(e, device, q[3], q + 4u, r, types[q[0]]))
                return 0;
            fx.page[e] = q[2];
            r += q[3];
            q += 4u + q[3];
        }
        fx.legacy = 1;
        fx.nrack = 1;
        fx.rack[0][0] = ENG_RACK_OUTPUT; fx.rack[0][1] = 0; fx.rack[0][2] = (uint8_t)count;
        fx.count = (uint8_t)count;
        return (int)end;
    }
    if (!devices || devices >= len) return 0;
    ndev = p[devices];
    for (e = 0, r = 0; e < count; e++) {
        if (q[0] >= ndev || !fx_effect(e, q[0], q[1], q + 2u, r, 0)) return 0;
        r += q[1];
        q += 2u + q[1];
    }
    fx.nrack = *q++;
    for (r = 0; r < fx.nrack; r++, q += 3u) {
        if (q[0] != ENG_RACK_OUTPUT && q[0] >= ndev) return 0;
        fx.rack[r][0] = q[0]; fx.rack[r][1] = q[1]; fx.rack[r][2] = q[2];
    }
    fx.count = (uint8_t)count;
    return (int)end;
}

/* the dummy for the unconnected output ports, and a buffer for each value, the connected outputs and the summed inputs of
 * every copy, in the order they are written: a buffer whose value has ended takes the next (buf_take, #800). Each copy's
 * in its lane (inst_lane). pos and seg_end: scratch of ENG_MAX_MODULES. 0, or -6: they do not fit */
static int bufs_place(const uint8_t *p, uint32_t len, uint8_t *pos, uint8_t *seg_end)
{
    uint32_t i, j, k, v;
    bufs_t bs;
    for (i = 0; i < E.nmod; i++)
        for (k = 0; k < E.node[i].ninst; k++)
            for (j = 0; j < DEFS[E.node[i].type].nout; j++)
                inst_pool[E.node[i].inst0 + k].out[j] = LANE_OF(E.node[i].inst0 + k) ? dummy_out1 : dummy_out;
    bs.base = (esig_t *)((uint8_t *)eng_arena + ar_lo);
    bs.n = bs.values = 0;
    bs.keep = !ENG_BUF_REUSE || aot_buffer_guard(p, len);
#ifdef ENG_POISON
    poi_n = 0;
#endif
    for (k = 0; k < E.norder; k++)
        pos[E.order[k]] = (uint8_t)k;
    for (k = E.norder; k-- > 0;) {                   /* the last place of the run of split-able modules of one group that
                                                      * place k is in (a poly segment), k itself outside one */
        const node_t *nd = &E.node[E.order[k]], *nx = k + 1u < E.norder ? &E.node[E.order[k + 1u]] : 0;
        seg_end[k] = (uint8_t)(nx && buf_split(nd) && buf_split(nx) && nx->grp == nd->grp ? seg_end[k + 1u] : k);
    }
    for (k = 0; k < E.norder; k++) {
        uint32_t m = E.order[k];
        node_t *nd = &E.node[m];
        for (j = 0; j < DEFS[nd->type].nin; j++) {   /* its summed inputs (it->in holds the buffer until they are wired) */
            int sum = buf_nsrc(m, j) >= 2u;
            for (v = 0; v < nd->ninst; v++)
                if (!(inst_pool[nd->inst0 + v].in[j] = sum ? buf_take(&bs, (int32_t)k, buf_late(nd) ? BUF_FOREVER : (int32_t)k, LANE_OF(nd->inst0 + v)) : zero_buf))
                    return -6;
        }
        for (j = 0; j < DEFS[nd->type].nout; j++)    /* its outputs something reads (out_read) */
            for (v = 0, i = out_read(m, j) ? nd->ninst : 0u; v < i; v++)
                if (!(inst_pool[nd->inst0 + v].out[j] = buf_take(&bs, (int32_t)k, buf_end(m, j, v, (int32_t)k, LANE_OF(nd->inst0 + v), pos, seg_end), LANE_OF(nd->inst0 + v))))
                    return -6;
    }
    if (!ENG_BUFFER_ALLOCATION && bs.values > bs.n && !arena_lo((bs.values - bs.n) * ENG_BUF_BYTES))   /* conservative allocation rule */
        return -6;
    E.nbuf = (uint16_t)bs.values;
    E.nphys = (uint16_t)bs.n;
    for (i = 0; i < bs.n * ENG_BLOCK; i++)
        bs.base[i] = 0;
    return 0;
}

/* module i's data: the last `ndata` bytes of its record (a DX7's voice, a Speak's phrases; their records are always
 * counted: formats 71, 74) */
ENG_RARE const uint8_t *rec_data(const uint8_t *p, uint32_t len, uint32_t i, uint32_t ndata)
{
    uint32_t at = eng_records_at(p, len), j;
    for (j = 0; j < i; j++)
        at += eng_rec_size(p, at);
    return p + at + eng_rec_size(p, at) - ndata;
}
/* format 73's wavetables section at *at (#1473, eng_wtab_end): copied to the arena's top (patchbin.ts linesOf counts its
 * bytes, wavesBytes), where every copy of every Wavetable reads it (it->s.wt.tab; the copies are taken with the records,
 * and init_state leaves the pointer); *at past it. 0, -3 malformed, -8 the arena is full */
ENG_RARE int wt_load(const uint8_t *p, uint32_t len, uint32_t *at)
{
    uint32_t end = eng_wtab_end(p, len, *at), bytes = (end - *at + 3u) & ~3u, i, k;
    uint8_t *w;
    if (!end)
        return -3;
    if (bytes > arena_free())
        return -8;
    ar_hi += bytes;
    w = (uint8_t *)eng_arena + ENG_ARENA_HOST - ar_hi;
    for (i = 0; i < end - *at; i++)
        w[i] = p[*at + i];
    for (i = 0; i < E.nmod; i++)
        for (k = 0; E.node[i].type == T_WAVETABLE && k < E.node[i].ninst; k++)
            inst_pool[E.node[i].inst0 + k].s.wt.tab = w;
    *at = end;
    return 0;
}
int eng_load(const uint8_t *p, uint32_t len)
{
    uint32_t i, j, c, k, v, at, ncab, n0, nl, devices = 0;
    load_scratch_t s;                            /* (on the main loop's stack: not the RAM region's, which the interrupts need) */
    cab_ix_t cx;                                 /* the cable index (cab_index), for this load's walks only */
    uint8_t *const member = s.rd.member, *const held = s.rd.held, *const st = s.rd.st;   /* held: the parameters each record
                                                  * holds (member and held until the morph set, st until the order) */
    uint32_t *const line_sz = s.ln.sz, *const line_off = s.ln.off;   /* the lines: their bytes and places (after sched_build) */
    uint8_t *const line_reg = s.ln.reg;
    ENG_LMARK(LM_START);
    cab_ix = &cx;
    E.loaded = 0;
    E.frames = 0;
    fx.count = fx.nrack = fx.legacy = 0;
    fx.on = 0;
    load_generation++;
    nto_load++;                                  /* (the notes a Note Out left on: off in the next render) */
    key_memory = 0;
    E.kev = E.kev_legacy; E.blk_thru = E.blk_legacy; E.rin = E.rin_legacy;
    E.stamp = 0;
    for (i = 0; i < ENG_RAMPS; i++)              /* (a knob ramp of the patch before: gone) */
        ramp[i].left = 0;
    ramp_any = 0;
    gl_reset();                                  /* (a preset load's glides and dip of the patch before: gone) */
    E.clk_seen = clk_ticks;
    E.clk_pulse = 0;
    E.narp = 0;
    E.nharm = 0;
    E.ntrk = 0;
    for (i = 0; i < STEPS_HITS; i++)             /* (the last patch's hits to come: #675, #677) */
        steps_hits[i].hits = 0;
    for (i = 0; i < ENG_MAX_TRACKS; i++)
        steps_nhits[i] = 0;
    E.nnotes = 0;
    E.pat_sel = E.song = 0;
    for (i = 0; i < ENG_SONGS; i++)
        E.song_n[i] = 0;
    E.nkev = 0;
    E.arm = 0;
    E.armm = mset_none();                        /* (another patch disarms: #191) */
    E.armany = 0;
    E.armg = 0;
    E.kdown[0] = E.kdown[1] = E.kdown[2] = E.kdown[3] = 0;
    E.arm_wait = 0;
    E.trk_rec = E.thru_kill = 0;
    E.nthru = E.nrin = 0;
    thru_tail = thru_head;                       /* (keys still waiting were for the last patch) */
    took_tail = took_head;
    thru_reserved = 0;
    if (key_memory) for (uint32_t tr = 0; tr < ENG_MAX_TRACKS; tr++) for (uint32_t w = 0; w < 4u; w++) thru_down[tr][w] = 0;
    E.ngrp = 0;
    E.grp[0].parts = 1;                          /* the shared keyboard: one part, legato auto, last note */
    E.grp[0].assign = E.grp[0].legato = E.grp[0].priority = 0;
    E.grp[0].src = E.grp[0].ch = E.grp[0].lo = 0;
    E.grp[0].hi = 127u;
    E.grp[0].mode = 0xFFu;
    groups_reset();
    ar_lo = ar_hi = ar_ninst = ar_nnode = ar_npad = 0;   /* the arena: the old patch's memory is free again */
    par_used = 0;
    (void)arena_inst(1u);                        /* the spare (inst_pool[0]): every node's until it has its own */
    inst_pool[0].eff = par_spare;
    E.nmod = 0;                                  /* (no modules until this patch's are taken, below) */
    node_none.par = par_spare;
    node_none.ninst = 1;
    E.node = &node_none;
    E.norder = E.nout = 0;                       /* (no order or Output modules until this patch's are taken, below) */
    E.order = E.outputs = (uint8_t *)par_spare;
    if (len < 8u || p[0] != 0xA1 || (p[1] > ENG_PATCH_VERSION || p[1] < ENG_PATCH_COMPAT_VERSION))
        return -1;
    if (!eng_flags_ok(p))
        return -1;
    for (i = 0; i < ENG_PANEL_BUTTONS; i++)      /* (before eng_buttons below: no Toggle of the last patch acts on this one) */
        E.btn_kind[i] = (uint8_t)ENG_BTN_GATE, E.btn_n[i] = 0;
    ncab = (uint32_t)p[4] | (uint32_t)p[5] << 8;
    if (p[2] > ENG_MAX_MODULES || ncab > ENG_MAX_CABLES)
        return -2;
    if (p[2]) {                                  /* the modules, from the arena's top (#721): each the spare's until it loads */
        node_t *nd = arena_nodes(p[2]);
        if (!nd)
            return -7;
        E.node = nd;
        for (i = 0; i < p[2]; i++) {
            nd[i].par = par_spare;
            nd[i].ninst = 1;
        }
    }
    E.nmod = p[2];
    chained_keys = 0;
    if (p[3] > ENG_MAX_GROUPS)
        return -1;
    at = eng_records_at(p, len);                 /* the poly groups: their settings, then each module's group */
    if (!at)
        return -3;
    {                                             /* the panel: the switched-on buttons the patch was saved with */
        const uint8_t *q = p + eng_panel_at(p, len);
        uint32_t tog = (uint32_t)q[0] | (uint32_t)q[1] << 8, on = (uint32_t)q[2] | (uint32_t)q[3] << 8;
        eng_buttons(on & tog);
        E.btn_sw = (uint16_t)tog;
    }
    for (i = 0; i < p[3]; i++) {
        const uint8_t *q = p + 8u + ENG_GROUP_REC * i;
        grp_t *g = &E.grp[1u + i];
        if (!eng_group_valid(q, p[1]))
            return -3;
        g->parts = q[0] & 15u;
        g->stack = q[0] >> 4;
        g->assign = q[1];
        g->legato = q[2] & 0x3Fu;
        g->unison = q[2] & 0x80u ? (q[2] & 0x40u ? 2u : 1u) : 0u;
        g->assign0 = g->assign;
        g->unison0 = g->unison;
        g->mode = 0xFFu;
        g->cv[0] = g->cv[1] = 0;
        g->pshift = 0;
        g->priority = g->priority0 = q[3] & 0x7Fu;
        g->no_steal = q[3] >> 7;
        for (v = 0; v < ENG_MAX_PARTS; v++) {
            const uint8_t *f = q + 4u + 5u * v;
            int32_t det = (int8_t)f[0], bri = (int8_t)f[2], env = (int8_t)f[3];
            if (det < -POLY_FLAW_DETUNE || det > POLY_FLAW_DETUNE || f[1] > 100u || bri < -POLY_FLAW_BRIGHT || bri > POLY_FLAW_BRIGHT
                || env < -POLY_FLAW_ENV || env > POLY_FLAW_ENV || f[4] > 100u)
                return -3;
            g->detune[v] = (int8_t)det;
            g->drift[v] = f[1];
            g->bright[v] = (int8_t)bri;
            g->env[v] = (int8_t)env;
            g->level[v] = f[4];
        }
        g->src = q[4u + 5u * ENG_MAX_PARTS];     /* checked against the modules below */
        g->ch = q[5u + 5u * ENG_MAX_PARTS];
        g->lo = q[6u + 5u * ENG_MAX_PARTS];
        g->hi = q[7u + 5u * ENG_MAX_PARTS];
        if (g->ch > 16u || g->lo > 127u || g->hi > 127u)
            return -3;
    }
    for (i = 0; i < E.nmod; i++) {
        member[i] = p[3] ? p[8u + ENG_GROUP_REC * p[3] + i] : 0u;
        if (member[i] > p[3])
            return -3;
    }
    E.ngrp = p[3];
    groups_reset();
    E.ncab = (uint16_t)ncab;
    E.has_b = 0;
    E.nranges = 0;
    E.main = NO_MAIN;
    E.morph = 0;
    E.nbuf = 0;
    E.ninst = 0;
    for (i = 0; i < E.nmod; i++) {
        node_t *nd = &E.node[i];
        const def_t *d;
        uint32_t cnt;
        zero_words(nd, (uint32_t)sizeof *nd);
        nd->par = par_spare;
        if (!eng_rec_ok(p, len, at))
            return -3;
        nd->type = p[at] & 0x7Fu;
        nd->bypass = (uint8_t)(p[at] >> 7 && nd->type != T_FM1 && nd->type != T_OUTPUT);   /* bit 7: bypassed (never the panel or the output) */
        d = &DEFS[nd->type];
        n0 = eng_rec_npar(p, at);                /* (an older format's record: the parameters it had then; a counted one: its count) */
        cnt = p[1] >= ENG_COUNTED ? p[at + 1u] : 0u;   /* (format 51: its count byte, ENG_REC_TEMPLATE) */
        held[i] = (uint8_t)n0;
        if (at + eng_rec_size(p, at) > len)
            return -3;
        at += eng_rec_head(p[1]);
        nd->par = par_take((p[6] & 1u) ? 2u * d->npar : d->npar);   /* (with the morph B side, flag bit 0) */
        if (!nd->par) {
            nd->par = par_spare;
            return -8;
        }
        for (j = 0; j < d->npar; j++)
            if (j < n0) {
                nd->par[j] = rd32(p + at);
                at += 4;
            } else
                nd->par[j] = d->pdef[j];          /* added since the binary's format, or after a counted record's count */
        if (d->cvbase >= 0) {
            uint32_t mb = eng_mask_bytes(d, p[1]), pres = ENG_PRES_ALL;
            nd->att[0] = nd->att[1] = ENG_ONE;   /* (format 51: what the record leaves out is at its template) */
            nd->map[0] = eng_mask_template(d, 0);
            nd->map[1] = eng_mask_template(d, 1);
            if (p[1] >= ENG_COUNTED)
                pres = (cnt & ENG_REC_TEMPLATE) ? 0u : p[at++];
            if (pres & ENG_PRES_ATT1)
                nd->att[0] = rd32(p + at), at += 4;
            if (pres & ENG_PRES_ATT2)
                nd->att[1] = rd32(p + at), at += 4;
            if (pres & ENG_PRES_P1)
                nd->map[0] = eng_rdmask(p + at, mb), at += mb;
            if (pres & ENG_PRES_P2)
                nd->map[1] = eng_rdmask(p + at, mb), at += mb;
            if (p[1] < ENG_COUNTED)
                at += 4u * mb;                   /* (the knob masks k1..k4 of the older formats: nothing reads them) */
        }
        if (nd->type == T_STEPS) {               /* its name (the panel reads it from the binary); its notes come after the cables */
            if (E.ntrk >= ENG_MAX_TRACKS)
                return -2;
            nd->trk = E.ntrk++;
            for (j = 0; j < ENG_PATTERNS; j++) {
                E.pat_first[nd->trk][j] = 0;             /* (each slice's count until pat_layout) */
                E.pat_len[nd->trk][j] = 0;
                E.pat_rate[nd->trk][j] = 0xFFu;
            }
            E.pat_has[nd->trk] = 1u;
            E.trk_pat[nd->trk] = 0;
            E.trk_q[nd->trk] = 0xFFu;
            E.trk_spos[nd->trk] = -1;
            E.trk_shift[nd->trk] = 0;
            E.trk_nsnd[nd->trk] = 0;
            E.trk_last[nd->trk] = STEP_NOTE;
            E.trk_once[nd->trk] = 0;
            E.trk_pre[nd->trk] = 0;
            steps_early[nd->trk] = -1;
        }
        nd->ksrc = nd->type == T_DRUMMAP ? p[at] : 0u;   /* (checked once every module is read) */
        at += d->ndata;
        /* the memories of delay, reverb, chorus, granular and the output exist once, and what plays rather than sounds
         * (patch.ts SHARED_TYPES) */
        nd->grp = nd->type == T_DELAY || nd->type == T_REVERB || nd->type == T_CHORUS || nd->type == T_GRAIN || nd->type == T_OUTPUT || nd->type == T_ARP || nd->type == T_STEPS || nd->type == T_DRUMMAP || nd->type == T_HARM || nd->type == T_NOUT ? 0u : member[i];
        if ((cnt & ENG_REC_STEREO) && member[i])  /* (stereo mode only outside the poly groups, #1141; eng_rec_ok checked the rest) */
            return -3;
        {                                        /* its copies, from the arena's bottom (the spare until then): stereo mode's
                                                  * two (L, R), a poly group's parts, else one */
            uint32_t nc = (cnt & ENG_REC_STEREO) ? 2u : E.grp[nd->grp].parts;
            int i0 = arena_inst(nc);
            if (i0 < 0) {
                nd->ninst = 1;
                return -7;
            }
            for (k = 0; k < nc; k++)
                inst_pool[i0 + (int)k].eff = par_spare;
            nd->inst0 = (uint8_t)i0;
            nd->ninst = (uint8_t)nc;
            E.ninst = (uint8_t)(E.ninst + nd->ninst);
        }
        if (nd->type == T_FM1 && E.main == NO_MAIN)
            E.main = (uint8_t)i;
        if (nd->type == T_ARP) {                 /* an arpeggiator: its note logic runs before the modules (arp_block) */
            arp_t *a = &E.arp[E.narp];
            uint8_t *az = (uint8_t *)a;
            if (E.narp >= ENG_MAX_ARPS)
                return -2;
            for (j = 0; j < sizeof *a; j++)
                az[j] = 0;
            a->node = (uint8_t)i;
            a->cur = -1;
            a->seed = 0x2545F491u;
            E.narp++;
        }
        if (nd->type == T_HARM) {                /* a Harmonizer: its notes go out as the keys come (harm_key) */
            harm_t *h = &E.harm[E.nharm];
            uint8_t *hz = (uint8_t *)h;
            if (E.nharm >= ENG_MAX_HARMS)
                return -2;
            for (j = 0; j < sizeof *h; j++)
                hz[j] = 0;
            h->node = (uint8_t)i;
            E.nharm++;
        }
    }
    ENG_LMARK(LM_RECORDS);
    for (i = 1; i <= E.ngrp; i++)                /* a group's note source must be an arpeggiator, a Steps module or a Harmonizer of the patch */
        if (E.grp[i].src && (E.grp[i].src > E.nmod || (E.node[E.grp[i].src - 1u].type != T_ARP && E.node[E.grp[i].src - 1u].type != T_STEPS
                                                       && E.node[E.grp[i].src - 1u].type != T_HARM)))
            return -3;
    for (i = 0; i < E.nmod; i++)                 /* a Drum map's keys: the keys, or a Steps module or an Arpeggiator of the patch */
        if (E.node[i].ksrc >= 2u && (E.node[i].ksrc - 2u >= E.nmod || (E.node[E.node[i].ksrc - 2u].type != T_STEPS && E.node[E.node[i].ksrc - 2u].type != T_ARP)))
            return -3;
    const uint32_t cnt = at, grouped = (uint32_t)eng_cables_grouped(p);   /* (format 64: the counts first, eng_cables_to) */
    uint32_t g = 0, left = 0;
    if (!eng_cables_to(p, len, at))
        return -3;
    k = grouped ? 2u : eng_cable_bytes(p);
    if (grouped)
        at += (E.nmod + 1u) / 2u;
    for (c = 0; c < ncab; c++, at += k) {
        uint8_t fm = p[at], fp, tm, tp;
        if (k == 2u) {                           /* (grouped: the module they go into from the counts, the ports in one byte) */
            while (!left) {
                left = p[cnt + (g >> 1)] >> (4u * (g & 1u)) & 15u;
                g++;
            }
            left--;
            tm = (uint8_t)(g - 1u);
            fp = p[at + 1] >> 4;
            tp = p[at + 1] & 15u;
        } else if (k == 3u) {                    /* (ENG_FLAG_CABLES3: from module, to module, the ports in one byte) */
            tm = p[at + 1];
            fp = p[at + 2] >> 4;
            tp = p[at + 2] & 15u;
        } else {
            fp = p[at + 1];
            tm = p[at + 2];
            tp = p[at + 3];
        }
        if (fm >= E.nmod || tm >= E.nmod || fm == tm)
            return -5;
        if (fp >= DEFS[E.node[fm].type].nout || tp >= DEFS[E.node[tm].type].nin)
            return -5;
        E.from_m[c] = fm;
        E.from_p[c] = fp;
        E.to_m[c] = tm;
        E.to_p[c] = tp;
        E.node[tm].conn |= (uint16_t)(1u << tp);
        if ((E.node[fm].type == T_HARM && fp == HARM_O_KEYS &&
             ((E.node[tm].type == T_STEPS && tp == STEPS_I_KEYS) || (E.node[tm].type == T_ARP && tp == ARP_I_KEYS))) ||
            (E.node[fm].type == T_STEPS && fp == STEPS_O_KEYS && E.node[tm].type == T_HARM && tp == HARM_I_KEYS)) {
            if (p[1] < 53u) return -5;
            chained_keys = 1;
        }
        if (E.node[fm].type == T_ARP && fp == ARP_O_KEYS &&
            ((E.node[tm].type == T_STEPS && tp == STEPS_I_KEYS) || (E.node[tm].type == T_HARM && tp == HARM_I_KEYS))) return -5;
        if ((E.node[fm].type == T_FM1 && fp == FM1_O_KEYS) ||
            (E.node[fm].type == T_STEPS && fp == STEPS_O_KEYS) ||
            (E.node[fm].type == T_HARM && fp == HARM_O_KEYS)) {
            if ((E.node[tm].type == T_STEPS && tp == STEPS_I_KEYS) ||
                (E.node[tm].type == T_HARM && tp == HARM_I_KEYS) ||
                (E.node[tm].type == T_ARP && tp == ARP_I_KEYS))
            {
                if (E.node[tm].ksrc) return -5; /* one source per keys input */
                if ((E.node[fm].type == T_HARM && E.node[tm].type == T_HARM) ||
                    (E.node[fm].type == T_STEPS && E.node[tm].type == T_STEPS)) return -5;
                E.node[tm].ksrc = E.node[fm].type == T_FM1 ? 1u : (uint8_t)(2u + fm);
            }
        }
        if (E.node[tm].type == T_PART && E.node[tm].grp) {  /* a cable into a Part's assign, unison or priority input (#681) */
            if (tp == PART_I_PRIORITY && p[1] < 61u) return -5;
            E.grp[E.node[tm].grp].mode = tm;
        }
    }
    cab_index();
    E.nscab = 0;
    E.scab = E.sclw = 0;
    if (p[1] >= ENG_SIDES) {                     /* the side section (#1141; eng_cables_to checked it): each cable's side in
                                                  * bits 6..7 of its input (CAB_SIDE); ENG_SCALED (#1475): each scaled
                                                  * cable's gain and offset into E.scab, from the arena's top */
        uint32_t sc = p[1] >= ENG_SCALED, b, ns = 0, s0 = at;
        for (i = 0, n0 = p[at++]; i < n0; i++) {
            b = p[at + 1u];
            E.to_p[p[at]] = (uint8_t)(E.to_p[p[at]] | (sc ? b & 3u : b) << 6);
            ns += sc && (b & (ENG_SIDE_GAIN | ENG_SIDE_OFFSET));
            at += 2u + (sc && (b & ENG_SIDE_GAIN) ? 4u : 0u) + (sc && (b & ENG_SIDE_OFFSET) ? 4u : 0u);
        }
        if (ns) {
            if (12u * ns > arena_free()) return -8;
            ar_hi += 12u * ns;
            E.scab = (int32_t *)((uint8_t *)eng_arena + ENG_ARENA_HOST - ar_hi);
            for (i = 0, k = s0 + 1u; i < n0; i++) {
                int32_t *t = &E.scab[3u * E.nscab];
                b = p[k + 1u];
                if (b & (ENG_SIDE_GAIN | ENG_SIDE_OFFSET)) {
                    t[0] = p[k];
                    t[1] = (b & ENG_SIDE_GAIN) ? rd32(p + k + 2u) : ENG_ONE;
                    t[2] = (b & ENG_SIDE_OFFSET) ? rd32(p + k + ((b & ENG_SIDE_GAIN) ? 6u : 2u)) : 0;
                    E.nscab++;
                }
                k += 2u + ((b & ENG_SIDE_GAIN) ? 4u : 0u) + ((b & ENG_SIDE_OFFSET) ? 4u : 0u);
            }
        }
    }
    if (chained_keys && E.ntrk) {
        uint32_t bytes = (sizeof(key_memory_t) + 3u) & ~3u;
        if (bytes > arena_free()) return -8;
        ar_hi += bytes;
        key_memory = (key_memory_t *)((uint8_t *)eng_arena + ENG_ARENA_HOST - ar_hi);
        for (i = 0; i < bytes; i++) ((uint8_t *)key_memory)[i] = 0;
        E.kev = key_memory->events; E.blk_thru = key_memory->block; E.rin = key_memory->rin;
    }
    /* A bounded path has one of each processor; reject cycles before any note can recurse. */
    for (i = 0; i < E.nmod; i++) {
        uint32_t m = i, types = 0, depth;
        for (depth = 0; depth < 4u && m < E.nmod; depth++) {
            uint32_t bit = E.node[m].type == T_STEPS ? 1u : E.node[m].type == T_HARM ? 2u : E.node[m].type == T_ARP ? 4u : 0u;
            if (bit && (types & bit)) return -5;
            types |= bit;
            if (E.node[m].ksrc < 2u) break;
            m = E.node[m].ksrc - 2u;
        }
    }
    if (p[6] & 1u) {                             /* the morph B set: one Q16 value per parameter of every module, kept as unit positions */
        uint32_t mk = at;                        /* (format 51: the module mask first, then per module with a B side a bitmap and
                                                  * the B values it marks; the others' B is their A, D-1004) */
        if (p[1] >= ENG_COUNTED && (at += (E.nmod + 7u) / 8u) > len)
            return -3;
        for (i = 0; i < E.nmod; i++) {
            node_t *nd = &E.node[i];
            const def_t *d = &DEFS[nd->type];
            int32_t *pb = PARB(nd);
            uint32_t n0 = held[i];               /* (as many as its record holds; the rest at their defaults) */
            const uint8_t *bits = 0;
            if (p[1] >= ENG_COUNTED) {
                nd->morph = p[mk + (i >> 3)] >> (i & 7u) & 1u;
                if (nd->morph) {
                    bits = p + at;
                    if (at + (n0 + 7u) / 8u > len || eng_bits_past(bits, n0) || (at += (n0 + 7u) / 8u) + 4u * eng_bits(bits, n0) > len)
                        return -3;
                }
            } else if (at + 4u * n0 > len)
                return -3;
            else
                nd->morph = 1;
            nd->over = 0;
            for (j = 0; j < d->npar; j++) {
                int32_t b = j < n0 ? rd32(p + at) : d->pdef[j];
                if (p[1] >= ENG_COUNTED && !(bits && j < n0 && (bits[j >> 3] >> (j & 7u) & 1u)))
                    b = nd->par[j];              /* (its A value) */
                else if (j < n0)
                    at += 4;
                if (d->ptop && b > d->pmax[j]) {          /* past the range (a stretch, under 32 wide: export-defs): B - pmin in 1/2048 */
                    nd->over |= 1u << j;
                    pb[j] = (clampi(b, d->pmin[j], d->ptop[j]) - d->pmin[j]) >> 5;
                } else
                    pb[j] = clampi(morph_unit(d, j, b), 0, 65535);
            }
        }
        E.has_b = 1;
    }
    if ((p[7] & ENG_FLAG_MORPH_MODULES) && p[1] < ENG_COUNTED) {
        uint32_t bytes = (E.nmod + 7u) / 8u;
        if (at + bytes > len)
            return -3;
        for (i = 0; i < E.nmod; i++)
            E.node[i].morph = (p[at + (i >> 3)] >> (i & 7u)) & 1u;
        at += bytes;
    }
    if ((p[6] & 4u) && p[1] >= ENG_WTABS) {      /* format 73: the patch's own wavetables (#1473) */
        int rc = wt_load(p, len, &at);
        if (rc)
            return rc;
    } else if (p[6] & 4u) {                      /* fixed input links: one disabled-input mask per module */
        if (at + E.nmod > len)
            return -3;
        for (i = 0; i < E.nmod; i++) {
            node_t *nd = &E.node[i];
            uint8_t mask = p[at++];
            if (mask & ~DEFS[nd->type].fixed_inputs)
                return -3;
            nd->disabled_inputs = mask;
            nd->conn &= (uint16_t)~mask;
        }
    }
    if (p[6] & 8u) {                             /* additional side-input routes: module, input, parameter mask (u16, u32 past
                                                  * 16 parameters: eng_mask_bytes) */
        uint32_t count;
        if (at >= len) return -3;
        count = p[at++];
        for (i = 0; i < count; i++) {
            uint32_t mod, input, mask, mb;
            const def_t *d;
            if (at + 2u > len) return -3;
            mod = p[at];
            input = p[at + 1];
            if (mod >= E.nmod) return -3;
            d = &DEFS[E.node[mod].type];
            mb = eng_mask_bytes(d, p[1]);
            if (at + 2u + mb > len) return -3;
            mask = eng_rdmask(p + at + 2u, mb);
            at += 2u + mb;
            if (input >= d->nin || (d->cvbase >= 0 && input >= (uint32_t)d->cvbase) || !mask || (eng_npar(d, p[1]) < 32u && (mask >> eng_npar(d, p[1])))) return -3;
            E.node[mod].input_map[input] |= mask;
        }
    }
    if (p[6] & 16u) {                            /* the tracks' notes: u8 count, then per track u8 module, n (ENG_COUNT_ESC),
                                                  * n u32 notes */
        uint32_t count, last = 0, t, n, b, most = p[1] >= ENG_WIDE ? TRACK_NOTES_MAX : ENG_NOTES_1_26;
        if (at >= len) return -3;
        count = p[at++];
        for (i = 0; i < count; i++) {
            uint32_t mod;
            if (at + 3u > len) return -3;
            mod = p[at];
            n = eng_count_at(p, at + 1u, &b);
            at += 1u + b;
            if (mod >= E.nmod || E.node[mod].type != T_STEPS || !n || n > most || at + 4u * n > len) return -3;
            t = E.node[mod].trk;
            if ((i && t <= last) || E.nnotes + n > ENG_MAX_NOTES) return -3;   /* in track order, within the pool */
            last = t;
            for (j = 0; j < n; j++, at += 4u) {
                uint32_t w = (uint32_t)rd32(p + at);
                if ((p[1] < 44u && NW_AT(w) + NW_LEN(w) > TRACK_STEPS) || (!NW_VEL(w) && p[1] < (ENG_IS_TIME(w) ? 63u : 60u))) return -3;
                if (p[1] < 50u)                  /* (bit 31, a tie across the loop point, is format 50's) */
                    w &= ~ENG_NOTE_WRAP;
                E.trk_note[E.nnotes + j] = w;
            }
            if (!words_ok(&E.trk_note[E.nnotes], n)) return -3;
            E.pat_first[t][0] = (uint16_t)n;     /* (its count until pat_layout) */
            E.nnotes = (uint16_t)(E.nnotes + n);
        }
    }
    if (p[7] & ENG_FLAG_PATTERNS) {              /* the patterns and songs (format 48, patchbin.ts patternRecord) */
        uint32_t count, last = 0, t, n, np, k, ns, b, most = p[1] >= ENG_WIDE ? TRACK_NOTES_MAX : ENG_NOTES_1_26;
        if (at + 3u > len || p[at] >= ENG_PATTERNS || p[at + 1u] > ENG_SONGS) return -3;
        E.pat_sel = p[at];
        E.song = p[at + 1u];
        count = p[at + 2u];
        at += 3u;
        for (i = 0; i < count; i++) {
            uint32_t mod;
            if (at + 2u > len) return -3;
            mod = p[at];
            np = p[at + 1u];
            at += 2u;
            if (mod >= E.nmod || E.node[mod].type != T_STEPS || !np || np >= ENG_PATTERNS) return -3;
            t = E.node[mod].trk;
            if (i && t <= last) return -3;       /* in track order */
            last = t;
            for (k = 1; k <= np; k++) {
                uint32_t sh, ln, rt;
                if (at >= len) return -3;
                if (p[at] == 0xFFu) {
                    at++;
                    continue;
                }
                if (at + 3u > len) return -3;
                n = eng_count_at(p, at, &b);
                at += b;
                if (at + 2u > len) return -3;
                sh = p[at] >> 7;
                ln = p[at] & 0x7Fu;
                rt = p[at + 1u];
                at += 2u;
                if (n > most || ln > TRACK_STEPS || (rt != 0xFFu && rt > 8u) || at + (sh ? 2u : 4u) * n > len || E.nnotes + n > ENG_MAX_NOTES) return -3;
                for (j = 0; j < n; j++) {
                    uint32_t w;
                    if (sh) {
                        w = (uint32_t)p[at] | (uint32_t)p[at + 1u] << 8;
                        w = NW(w & 15u, ((w >> 4) & 15u) + 1u, (w >> 8) & 127u, (w & 0x8000u) ? ACCENT_VEL : STEP_VEL, 0u);
                        at += 2u;
                    } else {
                        w = (uint32_t)rd32(p + at);
                        at += 4u;
                        if (!NW_VEL(w) && p[1] < (ENG_IS_TIME(w) ? 63u : 60u)) return -3;
                        if (p[1] < 50u)
                            w &= ~ENG_NOTE_WRAP;
                    }
                    E.trk_note[E.nnotes + j] = w;
                }
                if (!words_ok(&E.trk_note[E.nnotes], n)) return -3;
                E.pat_first[t][k] = (uint16_t)n;  /* (its count until pat_layout) */
                E.pat_len[t][k] = (uint8_t)ln;
                E.pat_rate[t][k] = (uint8_t)rt;
                E.pat_has[t] |= (uint64_t)1u << k;
                E.nnotes = (uint16_t)(E.nnotes + n);
            }
        }
        if (at >= len) return -3;
        ns = p[at++];
        if (ns > ENG_SONGS) return -3;
        for (i = 0; i < ns; i++) {
            if (at >= len || p[at] > ENG_SONG_LEN || at + 1u + 2u * p[at] > len) return -3;
            E.song_n[i] = p[at++];
            for (k = 0; k < E.song_n[i]; k++, at += 2u) {
                if (p[at] >= ENG_PATTERNS || (int8_t)p[at + 1u] < -ENG_SHIFT_MAX || (int8_t)p[at + 1u] > ENG_SHIFT_MAX) return -3;
                E.song_pat[i][k] = p[at];
                E.song_shift[i][k] = (int8_t)p[at + 1u];
            }
        }
    }
    E.nlt = 0;
    E.nlk = 0;
    pat_omit = 0;
    for (i = 0; i < ENG_MAX_TRACKS; i++)
        E.trk_lkey[i] = -2;
    if (p[7] & ENG_FLAG_LOCKS) {                 /* the P-locks (format 49, #524, patchbin.ts lockRecord) */
        uint32_t count, t, nr, r, np, k, n, pat, row0;
        if (at >= len) return -3;
        count = p[at++];
        for (i = 0; i < count; i++) {
            uint32_t mod;
            if (at + 2u > len) return -3;
            mod = p[at];
            nr = p[at + 1u];
            at += 2u;
            if (mod >= E.nmod || E.node[mod].type != T_STEPS || !nr || E.nlt + nr > ENG_LOCK_TARGETS) return -3;
            t = E.node[mod].trk;
            row0 = E.nlt;
            for (r = 0; r < nr; r++) {
                lrow_t *x = &E.lt[E.nlt++];
                if (at >= len || !p[at] || p[at] > ENG_LOCK_PAIRS || at + 1u + 2u * p[at] > len) return -3;
                x->trk = (uint8_t)t;
                x->n = p[at];
                x->on = 0;
                x->v = 0;
                for (k = 0; k < x->n; k++) {
                    uint32_t m = p[at + 1u + 2u * k], j = p[at + 2u + 2u * k];
                    if (m >= E.nmod || j >= DEFS[E.node[m].type].npar || E.node[m].type == T_PART) return -3;
                    x->mod[k] = (uint8_t)m;
                    x->par[k] = (uint8_t)j;
                    E.node[m].locked = 1;
                }
                at += 1u + 2u * x->n;
            }
            if (at >= len) return -3;
            np = p[at++];
            for (k = 0; k < np; k++) {
                if (at + 2u > len) return -3;
                pat = p[at];
                n = p[at + 1u];
                at += 2u;
                if (pat >= ENG_PATTERNS || n > ENG_PAT_LOCKS || E.nlk + n > ENG_MAX_LOCKS || at + 6u * n > len) return -3;
                for (r = 0; r < n; r++, at += 6u) {
                    lock_t *l = &E.lk[E.nlk++];
                    if (p[at] >= TRACK_STEPS || p[at + 1u] >= nr) return -3;
                    l->trk = (uint8_t)t;
                    l->pat = (uint8_t)pat;
                    l->at = p[at];
                    l->row = (uint8_t)(row0 + p[at + 1u]);
                    l->v = rd32(p + at + 2u);
                }
            }
        }
    }
    if (p[7] & ENG_FLAG_LINKS) {                 /* the stored pattern links (format 59, #901; pattern 1 too since ENG_WIDE,
                                                  * #1292): checked, then left to patlink.c */
        uint32_t count, w = p[1] >= ENG_WIDE, id;
        int32_t last = w ? -1 : 0;
        if (at >= len || !(count = p[at]) || count > ENG_PATTERNS - 1u + w || at + 1u + 3u * count > len) return -3;
        for (i = 0, at++; i < count; i++, at += 3u) {
            id = (uint32_t)p[at + 1u] | (uint32_t)p[at + 2u] << 8;
            if ((int32_t)p[at] <= last || p[at] >= ENG_PATTERNS || !id || id > ENG_LINK_ID_MAX) return -3;
            last = p[at];
        }
    }
    pat_layout();                                /* (the slices in their order: every track's first, then the rest) */
    for (i = 0; i < E.ntrk; i++)                 /* every track plays the patch's pattern */
        E.trk_pat[i] = E.pat_sel;
    if (p[6] & 32u) {                            /* the device pages (the LCD's, proto.c / pages_ui.c): not the engine's */
        devices = at;
        uint32_t end = eng_devices_end(p, len, at);
        if (!end)
            return -3;
        at = end;
    }
    if (p[7] & ENG_FLAG_EXTRAS) {                /* the device extras (the environment's, pages_ui.c): not the engine's */
        uint32_t end = eng_extras_end(p, len, at);
        if (!end)
            return -3;
        at = end;
    }
    if (p[6] & 64u) {                            /* the button kinds, a Toggle's modules (#116) */
        uint32_t end = eng_buttons_end(p, len, at), used = 0, b;
        if (!end)
            return -3;
        for (b = 0; b < ENG_PANEL_BUTTONS; b++)
            E.btn_kind[b] = (uint8_t)(p[at + b] <= ENG_BTN_PAGE ? p[at + b] : ENG_BTN_NOTHING);
        at += ENG_PANEL_BUTTONS;
        for (b = 0; b < ENG_PANEL_BUTTONS; b++) {
            uint32_t n, k;
            if (E.btn_kind[b] == ENG_BTN_PAGE) {     /* a page list: the panel's (pages_ui.c pages_list) */
                at += 1u + 2u * p[at];
                continue;
            }
            if (E.btn_kind[b] != ENG_BTN_TOGGLE)
                continue;
            n = p[at++];
            if (used + n > ENG_BTN_TARGETS)
                return -3;
            E.btn_first[b] = (uint8_t)used;
            E.btn_n[b] = (uint8_t)n;
            for (k = 0; k < n; k++, at++) {
                if (p[at] >= E.nmod)
                    return -3;
                E.btn_list[used++] = p[at];
            }
        }
        for (b = 0; b < ENG_PANEL_BUTTONS; b++)  /* SEL, ENV, GLO are fixed on the FM-1 (#197, #199): an old patch's role for them goes */
            if (b == 1u || b == 2u || b == 5u) {
                E.btn_kind[b] = ENG_BTN_GATE;
                E.btn_n[b] = 0;
            }
        toggles_sync();
    }
    if (p[6] & 128u) {                           /* the Drum maps' row names (the SEQ page's, eng_drum_name): not the engine's */
        uint32_t end = eng_names_end(p, len, at);
        if (!end)
            return -3;
        at = end;
    }
    if ((p[7] & ENG_FLAG_ORIGINS) && !(at = eng_origins_end(p, len, at)))
        return -3;
    if (!(at = (uint32_t)fx_load(p, len, at, devices))) return -3;
    if (p[6] & 2u) {                             /* the macro ranges: u8 count, then module / pin (bit 7 bipolar) / parameter / lo / hi each */
        uint32_t nr;
        if (at >= len)
            return -3;
        nr = p[at++];
        if (at + 5u * nr > len)
            return -3;
        for (i = 0; i < nr; i++, at += 5) {
            uint32_t mod = p[at], pin = p[at + 1] & ~RANGE_BIPOLAR, par = p[at + 2];
            if (mod >= E.nmod || pin > 1u || par >= DEFS[E.node[mod].type].npar || !(E.node[mod].map[pin] >> par & 1u))
                continue;                        /* not a destination of that pin: ignored */
            if (E.nranges >= ENG_MAX_RANGES)
                return -3;
            E.ranges[E.nranges].mod = (uint8_t)mod;
            E.ranges[E.nranges].pin = (uint8_t)pin;
            E.ranges[E.nranges].par = (uint8_t)par;
            E.ranges[E.nranges].lo = p[at + 3];
            E.ranges[E.nranges].hi = p[at + 4];
            E.ranges[E.nranges].bi = (p[at + 1] & RANGE_BIPOLAR) != 0;
            E.nranges++;
            E.node[mod].ranged[pin] |= 1u << par;
        }
    }
    ENG_LMARK(LM_SECTIONS);
    /* the instances (their copies were taken with their records): state and effective values; and which of the node's
     * inputs apply_cv reads (cvp, side: the cables, the matrix and the side routes are all known by now) */
    for (i = 0; i < E.nmod; i++) {
        node_t *nd = &E.node[i];
        const def_t *d = &DEFS[nd->type];
        for (k = 0; k < 2u; k++)
            if (d->cvbase >= 0 && nd->map[k] && (nd->conn >> (d->cvbase + k) & 1u))
                nd->cvp |= (uint8_t)(1u << k);
        for (k = 0; k < d->nin; k++)
            if (nd->input_map[k])
                nd->side |= (uint16_t)(1u << k);
        for (k = 0; k < nd->ninst; k++) {
            inst_t *it = &inst_pool[nd->inst0 + k];
            it->eff = par_take(DEFS[nd->type].npar);
            if (!it->eff) {
                it->eff = par_spare;
                return -8;
            }
            init_state(nd, it, i, k);
        }
    }
    ENG_LMARK(LM_COPIES);
    {                                             /* the order and the Output modules' bytes, from the arena's top */
        uint32_t nout = 0, bytes;
        for (i = 0; i < E.nmod; i++)
            nout += E.node[i].type == T_OUTPUT;
        bytes = (E.nmod + nout + 3u) & ~3u;
        if (bytes > arena_free()) return -8;
        ar_hi += bytes;
        E.order = (uint8_t *)eng_arena + ENG_ARENA_HOST - ar_hi;
        E.outputs = E.order + E.nmod;
    }
    /* the order the modules run in: each after its sources (a feedback cable reads the block before) */
    for (i = 0; i < E.nmod; i++)
        st[i] = 0;
    E.norder = 0;
    for (i = 0; i < E.nmod; i++)
        if (st[i] == 0)
            visit(i, st, member, held);          /* (member and held: its walk's, not needed past the morph set) */
    /* the lines (placed last: line_place): counted here, their bytes listed once the schedule no longer needs the scratch */
    nl = 0;
    for (i = 0; i < E.nmod; i++)
        if (line_bytes(E.node[i].type, E.node[i].par) && (nl += E.node[i].ninst) > ENG_MAX_LINES)
            return -4;
    if (E.nscab) {                               /* the scaled sums' words (#1475, scl_words), from the arena's top before the
                                                  * buffers and lines are placed (patchbin.ts poolUse counts them) */
        uint32_t w = 0;
        for (i = 0; i < E.nmod; i++)
            for (k = 0; k < E.node[i].ninst; k++)
                for (j = 0; j < DEFS[E.node[i].type].nin; j++)
                    w += scl_words(i, j, k);
        if (4u * w > arena_free()) return -8;
        ar_hi += 4u * w;
        E.sclw = (int32_t *)((uint8_t *)eng_arena + ENG_ARENA_HOST - ar_hi);
    }
    ENG_LMARK(LM_ORDER);
    /* the lanes (#802) and the buffers: a two-core schedule's while they and the lines fit, else the one-core allocation's
     * (which the editor's budget counts) */
    sched_build(&s);
    ENG_LMARK(LM_SCHED);
    nl = 0;
    for (i = 0; i < E.nmod; i++) {
        uint32_t b = line_bytes(E.node[i].type, E.node[i].par);
        for (k = 0; b && k < E.node[i].ninst; k++)
            line_sz[nl++] = b;
    }
    {
        uint32_t lo = ar_lo;
        for (;; ar_lo = lo) {
            int rc = bufs_place(p, len, s.ln.pos, s.ln.seg_end);
            if (!sch.on) {
                if (rc)
                    return rc;
                break;
            }
            if (!rc && !line_place(line_sz, nl, line_reg, line_off))
                break;
            sched_off();
        }
    }
    ENG_LMARK(LM_PLACE);
    /* inputs of every instance: none -> zeros, one source -> that buffer itself, several -> a summing buffer. What each
     * copy reads: cab_feed (feeds.ts; engine.ts wire): its own part of an output of its group, the one buffer of a module
     * that runs once, every part (summed) of another group's output, a stereo source's side or both halves (#1141). An
     * input a scaled cable feeds is a scaled sum even of one source (#1475, SUM_SCL): its words in E.sclw from sw, the
     * scaled cables' offsets added, then per source its cable's gain times its weight */
    E.nsum = 0;
    E.nsrc = 0;
    uint32_t sw = 0;
    for (i = 0; i < E.nmod; i++) {
        node_t *nd = &E.node[i];
        for (k = 0; k < nd->ninst; k++) {
            inst_t *it = &inst_pool[nd->inst0 + k];
            it->sum0 = E.nsum;
            for (j = 0; j < DEFS[nd->type].nin; j++) {
                uint32_t n = 0, first = E.nsrc, w = scl_words(i, j, k);
                int32_t off = 0;
                const esig_t *one = 0;
                if ((nd->disabled_inputs & (1u << j)) && !nd->input_map[j]) {
                    it->in[j] = zero_buf;
                    continue;
                }
                for (v = cab_in0[i]; v < cab_in0[i + 1u]; v++) {   /* (the cables into module i: cab_index) */
                    uint32_t x, q;
                    int32_t g = ENG_ONE, o = 0;
                    int sc;
                    if (!((x = cab_feed(c = cab_in[v], j, k)) & 0xFFu))
                        continue;                        /* (no source of this copy's input j through it) */
                    sc = w && cab_scale(c, &g, &o);
                    if (j != CAB_TP(c))
                        nd->conn |= (uint16_t)(1u << j);    /* (the right jack of a split pair) */
                    off += o;
                    for (q = 0; q < 8u; q++)
                        if (x >> q & 1u) {
                            int32_t wt = (int32_t)(x >> 16);
                            if (E.nsrc >= MAX_SRC)
                                return -6;
                            E.sum_w[E.nsrc] = (uint16_t)wt;
                            one = E.sum_src[E.nsrc++] = inst_pool[E.node[E.from_m[c]].inst0 + q].out[x >> 8 & 31u];
                            if (w)
                                E.sclw[sw + 1u + n] = sc ? (wt ? mul16(g, wt) : g) : (wt ? wt : ENG_ONE);
                            n++;
                        }
                }
                if (n == 0) {
                    it->in[j] = zero_buf;
                } else if (n == 1 && !w) {
                    it->in[j] = one;
                    E.nsrc = (uint16_t)first;                /* not summed: the entry is not needed */
                } else {
                    esig_t *b = (esig_t *)it->in[j];     /* (its buffer, from above) */
                    if (E.nsum >= MAX_SUM)
                        return -6;
                    it->in[j] = b;
                    E.sum[E.nsum].dst = b;
                    E.sum[E.nsum].first = (uint16_t)first;
                    E.sum[E.nsum].n = (uint16_t)(n | (w ? SUM_SCL : 0u));
                    if (w) {
                        E.sum_w[first] = (uint16_t)sw;   /* (a scaled sum's words, not its first source's weight) */
                        E.sclw[sw] = off;
                        sw += w;
                    }
                    E.nsum++;
                }
            }
            it->nsum = (uint8_t)(E.nsum - it->sum0);
        }
    }
    ENG_LMARK(LM_SUMS);
    /* the lines of the line-type modules, last: into what the arena has left and line_low (line_place) */
    if (line_place(line_sz, nl, line_reg, line_off))
        return -4;
    nl = 0;
    for (i = 0; i < E.nmod; i++) {
        node_t *nd = &E.node[i];
        uint32_t b = line_bytes(nd->type, nd->par);
        const uint8_t *vd = nd->type == T_DX7 ? rec_data(p, len, i, DX7_NDATA) : nd->type == T_SPEAK ? rec_data(p, len, i, SPEAK_NDATA) : 0;   /* (each copy starts with the module's voice / phrases) */
        for (k = 0; b && k < nd->ninst; k++) {
            inst_t *it = &inst_pool[nd->inst0 + k];
            void *ln = line_at(line_reg[nl], line_off[nl], b);
            nl++;
            if (nd->type == T_REVERB)
                it->s.rev.buf = (int16_t *)ln;
            else if (nd->type == T_DELAY) {
                it->s.dly.buf = (int16_t *)ln;
                it->s.dly.len = dly_samples(nd->par[DELAY_P_LENGTH]);
                it->s.dly.beat = ENG_SR / 2u;             /* 120 bpm until a clock has come in */
            } else if (nd->type == T_STRING || nd->type == T_COMB)
                it->s.str.buf = (int16_t *)ln;
            else if (nd->type == T_CHORUS)
                it->s.ch.buf = (int16_t *)ln;
            else if (nd->type == T_GRAIN)
                it->s.gr.ln = (grain_line_t *)ln;
            else if (nd->type == T_LIMIT)
                it->s.lim.buf = (esig_t *)ln;
            else if (nd->type == T_DX7) {
                it->s.dx7.s = (dx7_t *)ln;
                dx7_init(it->s.dx7.s, vd);
            } else if (nd->type == T_SPEAK) {
                it->s.spk.s = (speak_t *)ln;
                speak_init(it->s.spk.s, vd);
            } else if (nd->type == T_STUTIL) {
                it->s.stu.buf = (esig_t *)ln;
                it->s.stu.w = 0;
                it->s.stu.len = stu_len(nd->par);
            }
        }
    }
    ENG_LMARK(LM_LINES);
    E.nout = 0;
    for (i = 0; i < E.norder; i++)
        if (E.node[E.order[i]].type == T_OUTPUT)
            E.outputs[E.nout++] = E.order[i];
    vl_build();                                  /* (the velocity to level's outputs, D-1460) */
    E.loaded = 1;
    E.format = p[1];
    for (i = 0; i < E.nmod; i++)                 /* a track that plays a Drum map is never shifted by a song (engine.ts) */
        if (E.node[i].type == T_STEPS)
            E.trk_drum[E.node[i].trk] = (uint8_t)(eng_steps_drummap(i) >= 0);
    tempo_own = E.main != NO_MAIN ? E.node[E.main].par[FM1_P_TEMPO] : (int32_t)(TEMPO_DEFAULT << 16);
    if (tempo_glo)                               /* the global tempo (D-907): the patch plays at it, its own value kept */
        tempo_apply();
    ENG_LMARK(LM_TAIL);
    for (k = 0, c = 0; k < nl; k++)              /* (#808: the compiled assemblies' state goes after the lines) */
        if (line_reg[k])
            c += line_sz[k];
    aot_bind(p, len, c);
    ENG_LMARK(LM_AOT);
    return 0;
}

/* the global tempo onto the running patch: Main's tempo shows it; ENG_TEMPO_ADOPT takes the patch's own first */
static void tempo_apply(void)
{
    if (tempo_glo == ENG_TEMPO_ADOPT) {
        tempo_glo = (uint16_t)clampi((tempo_own + 32768) >> 16, 20, 300);
        tempo_moved = 1;
    }
    if (tempo_glo && E.main != NO_MAIN)
        E.node[E.main].par[FM1_P_TEMPO] = (int32_t)((uint32_t)tempo_glo << 16);
}

void eng_tempo_global(uint32_t bpm)
{
    uint32_t was = tempo_glo;
    tempo_glo = (uint16_t)(bpm == 0u || bpm == ENG_TEMPO_ADOPT ? bpm : (uint32_t)clampi((int32_t)bpm, 20, 300));
    if (!E.loaded)
        return;
    if (!was && E.main != NO_MAIN)               /* from each patch its own: Main's tempo as it stands is the patch's */
        tempo_own = E.node[E.main].par[FM1_P_TEMPO];
    if (tempo_glo)
        tempo_apply();
    else if (was && E.main != NO_MAIN)           /* back to the patch's own */
        E.node[E.main].par[FM1_P_TEMPO] = tempo_own;
}
uint32_t eng_tempo_global_get(void) { return tempo_glo == ENG_TEMPO_ADOPT ? 0u : tempo_glo; }
int eng_tempo_moved(void)
{
    int m = tempo_moved;
    tempo_moved = 0;
    return m;
}
int eng_tempo_row(uint32_t module, uint32_t param)
{
    return tempo_glo && E.loaded && E.main != NO_MAIN && module == E.main && param == FM1_P_TEMPO;
}

int eng_parts(void) { return !E.loaded ? 0 : E.ngrp ? E.grp[1].parts : 1; }
int eng_groups(void) { return E.loaded ? E.ngrp : 0; }
uint32_t eng_format(void) { return E.loaded ? E.format : 0u; }

static void mono_update(grp_t *g);

/* a Voicing's assign, unison or priority with a cable into its input (modules.ts voicingSetting, #681): moved by whole
 * choices, one a unit (cv Q16, rounded to the nearest), within 0..top */
static int32_t vsetting(int32_t base, int32_t cv, int32_t top)
{
    int32_t v = base + (int32_t)(((int64_t)cv + 32768) >> 16);
    return v < 0 ? 0 : v > top ? top : v;
}

int eng_poly_get(uint32_t g, uint32_t field)
{
    const grp_t *x;
    if (!E.loaded || g >= E.ngrp || field >= ENG_NPOLY)
        return -1;
    x = &E.grp[1u + g];
    return field == ENG_POLY_PARTS ? x->parts : field == ENG_POLY_ASSIGN ? x->assign0 : field == ENG_POLY_LEGATO ? x->legato : field == ENG_POLY_PRIORITY ? x->priority0 : field == ENG_POLY_UNISON ? x->unison0 : field == ENG_POLY_STACK ? x->stack : !x->no_steal;
}

int eng_module_group(uint32_t module) { return E.loaded && module < E.nmod ? E.node[module].grp : 0; }
int eng_poly_unison(uint32_t g) { return E.loaded && g < E.ngrp ? E.grp[1u + g].unison : 0; }
int eng_poly_set(uint32_t g, uint32_t field, uint32_t v)
{
    grp_t *x;
    if (!E.loaded || g >= E.ngrp || field == ENG_POLY_PARTS || field == ENG_POLY_UNISON || field >= ENG_NPOLY
        || v > (field == ENG_POLY_STACK ? ENG_MAX_PARTS : field == ENG_POLY_ASSIGN ? 3u : field == ENG_POLY_STEAL ? 1u : 2u))
        return 0;
    x = &E.grp[1u + g];
    if (field == ENG_POLY_ASSIGN) {
        x->assign0 = (uint8_t)v;
        x->assign = (uint8_t)vsetting(v, x->cv[0], 3);   /* (with a cable: moved by what it carries) */
    } else if (field == ENG_POLY_LEGATO) x->legato = (uint8_t)v;
    else if (field == ENG_POLY_PRIORITY) {
        x->priority0 = (uint8_t)v;
        x->priority = (uint8_t)vsetting(v, (int32_t)x->pshift * ENG_ONE, 2);
    }
    else if (field == ENG_POLY_STACK) {
        uint32_t i;
        x->stack = (uint8_t)v;
        if (x->unison) mono_update(x);
        for (i = 0; i < x->parts; i++) E.pv[x->pv0 + i].idle = 0;
    } else x->no_steal = !v;
    return 1;
}

void eng_set_att(uint32_t module, uint32_t input, int32_t q16)
{
    if (module < E.nmod && input < 2u)
        E.node[module].att[input] = q16;
}

/* a switching Toggle is on while every module it bypasses is bypassed (a bypass from the editor moves it too); one that
 * acts while held is on while held */
static void toggles_sync(void)
{
    uint32_t b, k, mask = panel_buttons;
    for (b = 0; b < ENG_PANEL_BUTTONS; b++) {
        uint32_t on = E.btn_n[b] != 0u;
        if (E.btn_kind[b] != ENG_BTN_TOGGLE || !(E.btn_sw >> b & 1u))
            continue;
        for (k = 0; k < E.btn_n[b]; k++)
            on &= E.node[E.btn_list[E.btn_first[b] + k]].bypass;
        mask = on ? mask | 1u << b : mask & ~(1u << b);
    }
    panel_buttons = (uint16_t)mask;
}

static void arp_switched(uint32_t m);
static void harm_switched(uint32_t m);
uint32_t eng_fx_count(void) { return E.loaded ? fx.count : 0u; }
uint32_t eng_fx_kind(uint32_t e)
{
    uint32_t t = e < eng_fx_count() && fx.n[e] ? E.node[fx.run_mod[fx.first[e]]].type : 0u;
    return t == T_SHAPE ? ENG_FX_DRIVE : t == T_CHORUS ? ENG_FX_CHORUS : t == T_DELAY ? ENG_FX_DELAY
        : t == T_REVERB ? ENG_FX_REVERB : UINT32_MAX;
}
uint32_t eng_fx_device(uint32_t e) { return e < eng_fx_count() ? fx.device[e] : UINT32_MAX; }
uint32_t eng_fx_page(uint32_t e) { return e < eng_fx_count() ? (fx.legacy && e < ENG_FX_STAGE_COUNT ? fx.page[e] : 0u) : UINT32_MAX; }
uint32_t eng_fx_targets(uint32_t e, const uint8_t **targets)
{
    if (targets) *targets = e < eng_fx_count() ? &fx.run_mod[fx.first[e]] : 0;
    return e < eng_fx_count() ? fx.n[e] : 0u;
}
int eng_fx_on(uint32_t e) { return e < eng_fx_count() && (fx.on >> e & 1u); }
void eng_fx_set(uint32_t e, int on)
{
    uint32_t k, r;
    if (e >= eng_fx_count()) return;
    if (on) fx.on |= 1u << e;
    else fx.on &= ~(1u << e);
    for (k = 0, r = fx.first[e]; k < fx.n[e]; k++, r++) {
        E.node[fx.run_mod[r]].bypass = (uint8_t)!on;
        if (on) {
            fx.run[r].tail = 1;
            fx.run[r].quiet = 0;
        }
    }
    toggles_sync();
}
uint32_t eng_rack_count(void) { return E.loaded ? fx.nrack : 0u; }
uint32_t eng_rack_owner(uint32_t r) { return r < eng_rack_count() ? fx.rack[r][0] : UINT32_MAX; }
uint32_t eng_rack_first(uint32_t r) { return r < eng_rack_count() ? fx.rack[r][1] : UINT32_MAX; }
uint32_t eng_rack_len(uint32_t r) { return r < eng_rack_count() ? fx.rack[r][2] : 0u; }
void eng_set_bypass(uint32_t module, int on)
{
    if (module < E.nmod && E.node[module].fxrun) {
        eng_fx_set(fx.run_eff[E.node[module].fxrun - 1u], !on);
        return;
    }
    if (module < E.nmod && E.node[module].type != T_FM1 && E.node[module].type != T_OUTPUT) {
        uint8_t was = E.node[module].bypass;
        E.node[module].bypass = (uint8_t)(on != 0);
        if (E.node[module].type == T_ARP && was != E.node[module].bypass)
            arp_switched(module);
        if (E.node[module].type == T_HARM && was != E.node[module].bypass)
            harm_switched(module);
    }
    toggles_sync();
}

uint32_t eng_button_kind(uint32_t b) { return b < ENG_PANEL_BUTTONS ? E.btn_kind[b] : ENG_BTN_NOTHING; }
uint32_t eng_button_targets(uint32_t b, const uint8_t **list)
{
    if (b >= ENG_PANEL_BUTTONS || E.btn_kind[b] != ENG_BTN_TOGGLE)
        return 0;
    *list = E.btn_list + E.btn_first[b];
    return E.btn_n[b];
}

int eng_bypass(uint32_t module) { return module < E.nmod ? E.node[module].bypass : 0; }

int eng_ncables(void) { return E.loaded ? E.ncab : 0; }
void eng_cable(uint32_t i, uint32_t *from, uint32_t *from_port, uint32_t *to, uint32_t *to_port)
{
    if (i >= E.ncab)
        return;
    *from = E.from_m[i];
    *from_port = E.from_p[i];
    *to = E.to_m[i];
    *to_port = CAB_TP(i);
}

int eng_nmodules(void) { return E.loaded ? E.nmod : 0; }
int eng_type(uint32_t module) { return module < E.nmod ? E.node[module].type : -1; }
int32_t eng_att(uint32_t module, uint32_t input)
{
    return module < E.nmod && input < 2u ? E.node[module].att[input] : 0;
}

/* Main's tempo set while the tempo is global: the global tempo moves (D-907) */
static void tempo_follow(uint32_t module, uint32_t param, int32_t q16)
{
    if (eng_tempo_row(module, param)) {
        uint16_t b = (uint16_t)clampi((q16 + 32768) >> 16, 20, 300);
        tempo_moved |= b != tempo_glo;
        tempo_glo = b;
    }
}

void eng_set_param(uint32_t module, uint32_t param, int32_t q16)
{
    if (module < E.nmod && param < DEFS[E.node[module].type].npar && !DEF_FIXED(E.node[module].type, param)) {   /* (a row set
                                                     * when the patch loads, a Delay's length: only a load changes it) */
        E.node[module].par[param] = q16;
        tempo_follow(module, param, q16);
    }
}

/* the most parameter j of def d takes as its value: its stretch (DEF_TOP), the Delay's time up to the longest length */
static inline int32_t par_reach(const def_t *d, uint32_t j)
{
    return d == &DEFS[T_DELAY] && j == DELAY_P_TIME ? DELAY_TIME_TOP : DEF_TOP(d, j);
}

/* #1453: does the running patch have module `module` with a parameter `param` an edit sets (not a row only a load sets),
 * and is q16 a value it takes (pmin .. par_reach)? The modules trust their values: a Chorus's depth past 0..1 reads its
 * line out of bounds */
int eng_param_ok(uint32_t module, uint32_t param, int32_t q16)
{
    const def_t *d;
    if (module >= E.nmod || param >= DEFS[E.node[module].type].npar || DEF_FIXED(E.node[module].type, param))
        return 0;
    d = &DEFS[E.node[module].type];
    return q16 >= d->pmin[param] && q16 <= par_reach(d, param);
}

/* module m's DX7 voice changed (DX7_NDATA packed bytes, #1338: VOICE from the editor, a voice row turned on the FM-1):
 * every copy plays it from now on, a sounding note too (dx7.h dx7_set_voice, msfa's live edit), no reload */
void eng_set_voice(uint32_t m, const uint8_t *v)
{
    uint32_t k;
    if (m >= E.nmod || E.node[m].type != T_DX7 || !v)
        return;
    for (k = 0; k < E.node[m].ninst; k++)
        dx7_set_voice(inst_pool[E.node[m].inst0 + k].s.dx7.s, v);
}

/* Knob ramps (#405). On the FM-1 a knob's click reaches the module over ENG_RAMP_BLOCKS blocks (23 ms) instead of at once,
 * so a stepped level, offset, tuning or cutoff neither clicks nor zippers. The parameter itself (par[]) takes the new
 * value at once: eng_get_param, the editor's mirror, MIDI out and a save all see it. Only the base apply_cv derives the
 * effective value from lags: knob k's ramp holds the difference between where the module stood and the new value, and
 * render_voice shrinks it by one step a block to zero. A new click on the same row starts from where its ramp stands
 * (no jump back); a click on another row takes the knob's slot over. A learned MIDI control (#1067) ramps the same way in
 * a slot after the knobs'. With no ramp pending the engine is bit for bit what
 * it was without them (tools/engine_exact.sh). The browser engine does not ramp: its sliders are continuous. The main
 * loop starts a ramp while the audio interrupt renders: a start that lands inside apply_cv of that module can make one
 * block use the step as a jump, which is what every click did before. */
static void ramp_start(uint32_t k, int32_t m, int32_t j, int32_t from, int32_t to)
{
    ramp_t *r = &ramp[k];
    if (r->left && r->mod == m && r->par == j)
        from += r->off;
    r->left = 0;
    r->mod = (uint8_t)m;
    r->par = (uint8_t)j;
    r->off = from - to;
    r->step = r->off / ENG_RAMP_BLOCKS;
    r->left = ENG_RAMP_BLOCKS;
    ramp_any = 1;                                   /* (after the fields: a block between them sees the ramp or not at all) */
}
/* once a block: every pending ramp one step nearer to zero; a preset load's glides the same, and its dip one block on */
static void ramp_tick(void)
{
    uint32_t k, any = 0, glide = 0;
    for (k = 0; k < ENG_RAMPS; k++) {
        ramp_t *r = &ramp[k];
        if (!r->left)
            continue;
        if (--r->left)
            r->off -= r->step;
        else
            r->off = 0;
        any |= (uint32_t)r->left;
    }
    for (k = 0; k < gl.n; k++) {                    /* (#1545) */
        ramp_t *r = &gl.a->r[k];
        if (!r->left)
            continue;
        if (--r->left)
            r->off -= r->step;
        else
            r->off = 0;
        glide |= (uint32_t)r->left;
    }
    if (gl.lock && ++gl.lk >= GL_LOCK_BLOCKS) {     /* (a load whose end never came, a frame of the editor's lost: ended) */
        gl.lock = 0;
        if (gl.held && gl.dir <= 0)
            gl.dir = 1;
    }
    if (!glide && !gl.lock)
        gl.n = 0;
    gl.on = 0;
    if (gl.dir > 0 && gl.pos == GL_DIP_BLOCKS) {    /* the last block ended silent: the stepped rows switch here */
        if (gl.lock) {                              /* (a load still writing: the bottom holds a block longer) */
            gl.g0 = gl.g1 = 0;
            gl.on = 1;
        } else {
            gl.nh = 0;
            gl.dir = -1;
        }
    } else if (gl.dir < 0 && !gl.pos)
        gl.dir = 0;
    if (!gl.on && gl.dir) {
        gl.g0 = GL_GAIN(gl.pos);
        gl.pos = (uint8_t)(gl.pos + gl.dir);
        gl.g1 = GL_GAIN(gl.pos);
        gl.on = 1;
    }
    ramp_any = (uint8_t)(any || gl.n || gl.nh || gl.dir || gl.lock);
}
/* the base values with the P-locks on node nd (#524, engine.ts applyCv: a lock in place of the normal value): a copy of
 * par with each locked parameter at its lock, clamped to its range (to its top: a stretch), or par when none locks it */
static int32_t lock_buf[2][MAX_PAR];                  /* (one per lane, #271) */
HOT const int32_t *lock_base(const node_t *nd, const int32_t *par, uint32_t npar, uint32_t lane)
{
    const def_t *d = &DEFS[nd->type];
    uint32_t r, k, j, any = 0, m = (uint32_t)(nd - E.node);
    for (r = 0; r < E.nlt; r++) {
        const lrow_t *x = &E.lt[r];
        if (!x->on)
            continue;
        for (k = 0; k < x->n; k++) {
            if (x->mod[k] != m || x->par[k] >= npar)
                continue;
            if (!any) {
                for (j = 0; j < npar; j++)
                    lock_buf[lane][j] = par[j];
                any = 1;
            }
            lock_buf[lane][x->par[k]] = clampi(x->v, d->pmin[x->par[k]], DEF_TOP(d, x->par[k]));
        }
    }
    return any ? lock_buf[lane] : par;
}

/* track t's P-locks after its block (#524; engine.ts locksStep, the same rule): while it plays (the transport runs, or a
 * clock is in clk; not bypassed) and its playhead moved to another step or pattern, its locked rows go back to their normal
 * values and the locks of the step it is on (of the pattern it plays, TRK_P) set theirs. The modules after it in the
 * processing order play them from this block, the others from the next. */
static void locks_step(const node_t *nd, const inst_t *it)
{
    uint32_t t = nd->trk, r, i, p = TRK_P(t);
    int32_t key = !nd->bypass && it->s.stp.pos >= 0 && (E.running || ((nd->conn >> STEPS_I_CLK) & 1u)) ? (int32_t)(p * 64u) + it->s.stp.pos : -1;
    if (key == E.trk_lkey[t])
        return;
    E.trk_lkey[t] = (int16_t)key;
    for (r = 0; r < E.nlt; r++)
        if (E.lt[r].trk == t)
            E.lt[r].on = 0;
    if (key < 0)
        return;
    for (i = 0; i < E.nlk; i++) {
        const lock_t *l = &E.lk[i];
        if (l->trk == t && l->pat == p && l->at == (uint32_t)it->s.stp.pos) {
            E.lt[l->row].on = 1;
            E.lt[l->row].v = l->v;
        }
    }
}
int eng_locks_count(void) { return E.loaded ? E.nlk : 0; }

/* the base values apply_cv works from: the node's, or a copy with its pending ramps added (a preset load's glides too, and
 * the old values of the stepped rows it holds until its dip's bottom, #1545) */
HOT const int32_t *ramp_base(const node_t *nd, const int32_t *par, uint32_t npar, uint32_t lane)
{
    uint32_t k, j, any = 0;
    int32_t m = (int32_t)(nd - E.node);
#define RAMP_COPY() do { if (!any) { for (j = 0; j < npar; j++) ramp_buf[lane][j] = par[j]; any = 1; } } while (0)
    for (k = 0; k < ENG_RAMPS; k++)
        if (ramp[k].left && ramp[k].mod == m && (uint32_t)ramp[k].par < npar) {
            RAMP_COPY();
            ramp_buf[lane][ramp[k].par] += ramp[k].off;
        }
    for (k = 0; k < gl.n; k++) {
        const ramp_t *r = &gl.a->r[k];
        if (r->left && r->mod == m && (uint32_t)r->par < npar) {
            RAMP_COPY();
            ramp_buf[lane][r->par] += r->off;
        }
    }
    for (k = 0; k < gl.nh; k++) {
        const gl_hold_t *h = &gl.a->h[k];
        if (h->mod == m && (uint32_t)h->par < npar) {
            RAMP_COPY();
            ramp_buf[lane][h->par] = h->old;
        }
    }
#undef RAMP_COPY
    return any ? ramp_buf[lane] : par;
}

void eng_knob_param(uint32_t knob, uint32_t module, uint32_t param, int32_t q16)
{
    const def_t *d;
    int32_t was;
    if (module >= E.nmod || param >= DEFS[E.node[module].type].npar)
        return;
    d = &DEFS[E.node[module].type];
    was = E.node[module].par[param];
    E.node[module].par[param] = q16;                /* (as eng_set_param: the parameter at once) */
    tempo_follow(module, param, q16);
    if (knob < ENG_RAMPS && was != q16 && !(d->pchoice && d->pchoice[param]))
        ramp_start(knob, (int32_t)module, (int32_t)param, was, q16);
}

/* a preset load (#1545, Q7; the rule above gl_t): begin, name the instrument's modules, its rows, end. area: ENG_GLIDE_BYTES
 * bytes (4-aligned) the glides use until eng_preset_snap; 0, or another area than the glide under way has: that glide
 * ends first, and with none the rows take their values at once */
void eng_preset_begin(void *area)
{
    uint32_t k;
    if ((gl_area_t *)area != gl.a)
        eng_preset_snap();
    if (!area)
        return;
    gl.a = (gl_area_t *)area;
    for (k = 0; k < sizeof gl.a->mem; k++)
        gl.a->mem[k] = 0;
    gl.held = 0;
    gl.lk = 0;
    gl.lock = 1;
    ramp_any = 1;
}
void eng_preset_member(uint32_t m)
{
    if (gl.lock && m < E.nmod)
        gl.a->mem[m >> 3] |= (uint8_t)(1u << (m & 7u));
}
void eng_preset_param(uint32_t module, uint32_t param, int32_t q16)
{
    const def_t *d;
    int32_t was;
    uint32_t k, t;
    if (module >= E.nmod)
        return;
    t = E.node[module].type;
    d = &DEFS[t];
    if (param >= d->npar || DEF_FIXED(t, param) || (was = E.node[module].par[param]) == q16)
        return;
    if (!gl.lock || (t == T_DELAY && (param == DELAY_P_TIME || param == DELAY_P_NOTE || param == DELAY_P_SYNC))) {
        eng_set_param(module, param, q16);          /* (no load under way; a Delay's time: it glides there itself) */
        return;
    }
    if (!gl_stepped(d, param)) {
        for (k = 0; k < gl.n && (gl.a->r[k].mod != module || gl.a->r[k].par != param); k++)
            ;
        if (k < GL_SLOTS) {                         /* a glide from where it stands (its glide under way: from there) */
            ramp_t *r = &gl.a->r[k];
            int32_t from = was + (k < gl.n && r->left ? r->off : 0);
            r->left = 0;
            r->mod = (uint8_t)module;
            r->par = (uint8_t)param;
            r->off = from - q16;
            r->step = r->off / GL_BLOCKS;
            if (k == gl.n)
                gl.n = (uint8_t)(k + 1u);
            eng_set_param(module, param, q16);
            r->left = GL_BLOCKS;
            return;
        }
    }
    for (k = 0; k < gl.nh && (gl.a->h[k].mod != module || gl.a->h[k].par != param); k++)
        ;
    if (k == GL_HOLDS) {                            /* (no room: at once) */
        eng_set_param(module, param, q16);
        return;
    }
    if (k == gl.nh) {                               /* (held already: it keeps the value it had before) */
        gl_hold_t *h = &gl.a->h[k];
        h->old = was;
        h->mod = (uint8_t)module;
        h->par = (uint8_t)param;
        gl.nh = (uint8_t)(k + 1u);
    }
    gl.held = 1;
    eng_set_param(module, param, q16);
}
void eng_preset_end(void)
{
    if (gl.held) {
        gl_exits(gl.dir != 0);                      /* (a dip under way: its outputs and this load's) */
        if (gl.dir <= 0)
            gl.dir = 1;                             /* (on its way up: down again from where it is) */
    }
    gl.lock = 0;
}
/* every glide and dip of a load over at once, its rows at their new values (as a patch load leaves them), and the area
 * handed back: its owner may write it from here on. The main loop's (the audio interrupt renders between its statements,
 * never during them) */
void eng_preset_snap(void)
{
    gl_reset();
    gl.a = 0;
    __asm__ volatile("" ::: "memory");             /* (the area's next writes after these: #78) */
}

int eng_has_morph(void) { return E.loaded && E.has_b; }

static range_t *range_find(uint32_t module, uint32_t input, uint32_t param)
{
    uint32_t i;
    for (i = 0; i < E.nranges; i++)
        if (E.ranges[i].mod == module && E.ranges[i].pin == input && E.ranges[i].par == param)
            return &E.ranges[i];
    return 0;
}

int eng_range(uint32_t module, uint32_t input, uint32_t param, uint32_t *lo, uint32_t *hi)
{
    const range_t *r;
    if (module >= E.nmod || input > 1u || !(E.node[module].ranged[input] >> param & 1u))
        return 0;
    r = range_find(module, input, param);
    if (!r)
        return 0;
    *lo = r->lo;
    *hi = r->hi;
    return 1;
}

int eng_set_by(uint32_t module, uint32_t param)
{
    uint32_t s, c;
    const node_t *nd;
    if (module >= E.nmod || param >= 32u)
        return -1;
    nd = &E.node[module];
    for (s = 0; s < 2u; s++)
        if ((nd->cvp >> s & 1u) && (nd->map[s] >> param & 1u) && (nd->ranged[s] >> param & 1u) && range_find(module, s, param))
            for (c = 0; c < E.ncab; c++)
                if (E.to_m[c] == module && CAB_TP(c) == (uint32_t)DEFS[nd->type].cvbase + s)
                    return E.from_m[c];
    return -1;
}

int eng_set_range(uint32_t module, uint32_t input, uint32_t param, int on, uint32_t lo, uint32_t hi)
{
    int bi = (on & 2) != 0;                       /* (bit 1: bipolar, #526) */
    range_t *r;
    if (module >= E.nmod || input > 1u || param >= DEFS[E.node[module].type].npar)
        return 0;
    r = range_find(module, input, param);
    if (!on) {
        if (r) {
            *r = E.ranges[--E.nranges];
            E.node[module].ranged[input] &= ~(1u << param);
        }
        return 1;
    }
    if (!r) {
        if (E.nranges >= ENG_MAX_RANGES)
            return 0;
        r = &E.ranges[E.nranges++];
        r->mod = (uint8_t)module;
        r->pin = (uint8_t)input;
        r->par = (uint8_t)param;
    }
    r->lo = (uint8_t)(lo > 255u ? 255u : lo);
    r->hi = (uint8_t)(hi > 255u ? 255u : hi);
    r->bi = (uint8_t)bi;
    E.node[module].ranged[input] |= 1u << param;
    return 1;
}

/* the morph position of the coming block (engine.ts morphPosition): the Main module's MORPH parameter plus the block mean
 * of its morph input, which holds what the input summed in the previous block (one block late), clamped to 0..1 */
static int32_t morph_position(uint32_t n)
{
    const node_t *nd;
    int32_t t;
    if (E.main == NO_MAIN)
        return 0;
    nd = &E.node[E.main];
    t = nd->par[FM1_P_MORPH];
    if (nd->conn & (1u << FM1_I_MORPH)) {
        const esig_t *b = inst_pool[nd->inst0].in[FM1_I_MORPH];
        int64_t s = 0;
        uint32_t i;
        for (i = 0; i < n; i++)
            s += b[i];
        t += block_mean(s, n);
    }
    return clampi(t, 0, ENG_ONE);
}

/* the space the morph moves in: a parameter's position in its range as Q16 0..1, octaves for a log parameter but without
 * the knob bend of unit_of (the midpoint of 200 and 3200 Hz is 800 Hz), and back */
static int32_t morph_unit(const def_t *d, uint32_t j, int32_t v)
{
    int32_t lo = d->pmin[j], hi = d->pmax[j];
    v = clampi(v, lo, hi);
    if (d->plog && d->plog[j]) {
        int32_t l0 = log2_q16((uint32_t)lo);
        return (int32_t)(((int64_t)(log2_q16((uint32_t)v) - l0) << 16) / (log2_q16((uint32_t)hi) - l0));
    }
    return (int32_t)(((int64_t)(v - lo) << 16) / (hi - lo));
}

static int32_t morph_value(const def_t *d, uint32_t j, int32_t u)
{
    int32_t lo = d->pmin[j], hi = d->pmax[j];
    u = clampi(u, 0, ENG_ONE);
    if (d->plog && d->plog[j]) {
        int32_t l0 = log2_q16((uint32_t)lo);
        return clampi((int32_t)exp2_q16(l0 + (int32_t)(((int64_t)u * (log2_q16((uint32_t)hi) - l0)) >> 16)), lo, hi);
    }
    return lo + (int32_t)(((int64_t)u * (hi - lo)) >> 16);
}

/* a parameter at morph position t between its value and its B side (patch.ts morphValue): a choice or switch snaps at
 * 0.5, the rest moves in morph_unit space; with either side past pmax (a stretch: `over`, the B side (PARB) is B - pmin
 * in 1/2048) linearly between the values */
HOT int32_t morph_of(const def_t *d, uint32_t j, int32_t a, uint32_t ub, int32_t t, int over)
{
    int32_t ua;
    if (over || (d->ptop && a > d->pmax[j])) {
        int32_t b = over ? d->pmin[j] + (int32_t)(ub << 5) : morph_value(d, j, (int32_t)ub);
        if (d->pchoice && d->pchoice[j])
            return t < 32768 ? a : b;
        return a + (int32_t)(((int64_t)(b - a) * t) >> 16);
    }
    if (d->pchoice && d->pchoice[j])
        return t < 32768 ? a : morph_value(d, j, (int32_t)ub);
    ua = morph_unit(d, j, a);
    return morph_value(d, j, ua + (int32_t)(((int64_t)((int32_t)ub - ua) * t) >> 16));
}

/* for the knobs: a parameter moved by `clicks` steps of 1/100 of its range (octaves for the cutoff) */
int32_t eng_step_param(uint32_t module, uint32_t j, int32_t clicks, int32_t unit_per_click)
{
    const def_t *d;
    if (module >= E.nmod || j >= DEFS[E.node[module].type].npar)
        return 0;
    d = &DEFS[E.node[module].type];
    return value_of(d, j, unit_of(d, j, E.node[module].par[j]) + clicks * unit_per_click);
}

int32_t eng_step_value(uint32_t module, uint32_t j, int32_t v, int32_t clicks, int32_t unit_per_click)
{
    const def_t *d;
    if (module >= E.nmod || j >= DEFS[E.node[module].type].npar)
        return 0;
    d = &DEFS[E.node[module].type];
    return value_of(d, j, unit_of(d, j, v) + clicks * unit_per_click);
}

int eng_param_is_log(uint32_t module, uint32_t j)
{
    return module < E.nmod && j < DEFS[E.node[module].type].npar && DEFS[E.node[module].type].plog && DEFS[E.node[module].type].plog[j];
}

/* the value the module used in the last block: the base plus what the parameter inputs added */
int32_t eng_get_eff(uint32_t module, uint32_t param)
{
    return module < E.nmod && param < DEFS[E.node[module].type].npar ? inst_pool[E.node[module].inst0].eff[param] : 0;
}

int32_t eng_get_param(uint32_t module, uint32_t param)
{
    return module < E.nmod && param < DEFS[E.node[module].type].npar ? E.node[module].par[param] : 0;
}

int eng_find(uint32_t type)
{
    uint32_t i;
    if (!E.loaded)
        return -1;
    for (i = 0; i < E.nmod; i++)
        if (E.node[i].type == type)
            return (int)i;
    return -1;
}

/* ------------------------------------------------------------------ voices (engine.ts noteOn / noteOff) */

static int32_t note_pitch(uint32_t note)
{
    int32_t v = ((int32_t)note - 60) * 32768;      /* (note - 60) / 12 octaves = k * 65536 / 12 */
    return (v >= 0 ? v + 3 : v - 3) / 6;
}

/* MPE (#1404, engine.ts mpeBend / mpeLatch): a part's bend, pressure and timbre are its member channel's while its key is
 * held, and what its channel had at its release after that (a release tail does not jump when the controller gives the
 * channel to a new note). A part with no member channel (MPE off) keeps its rest values. */
static int32_t mpe_bend_of(const pv_t *x) { return x->on && x->ch ? E.mpe_bend[x->ch - 1u] : x->mbend; }
static uint32_t mpe_press_of(const pv_t *x) { return x->on && x->ch ? E.mpe_press[x->ch - 1u] : x->mpress; }
static void mpe_latch(pv_t *x)
{
    if (!x->ch)
        return;
    x->mbend = E.mpe_bend[x->ch - 1u];
    x->mpress = E.mpe_press[x->ch - 1u];
    x->mtimbre = E.mpe_timbre[x->ch - 1u];
}
/* the member bend on a part's pitch, octaves Q16: bend / 8192 x range / 12 (0 with MPE off) */
static int32_t mpe_pitch(const pv_t *x) { return E.mpe ? mpe_bend_of(x) * (int32_t)E.mpe_range * 2 / 3 : 0; }
/* the channel a note on MIDI channel ch gives its part: a member channel of the zone, else 0 */
static uint32_t mpe_ch(uint32_t ch) { return E.mpe && ch >= 2u && ch <= 1u + E.mpe ? ch : 0u; }
/* the held list of one part keeps a key's member channel in its velocity's top byte (a velocity needs 17 bits): 0 with MPE off */
#define HELD_VEL(w) ((w) & 0xFFFFFF)
#define HELD_CH(w) ((uint32_t)(w) >> 24)
/* group_off's channel for a note a Steps track hands on: the key's note on whichever channel (a track's keys are by note) */
#define MPE_ANY 0xFFu
/* the member channel a held key came on (0: none, or MPE off): a Steps track playing the keys through hands its note-on the
 * key's channel (steps_keys; engine.ts keyCh). eng_note_on / eng_note_off keep it */
static uint32_t mpe_key_ch(uint32_t note)
{
    uint32_t c = (E.mpe_key[note >> 1] >> (note & 1u ? 4u : 0u)) & 15u;
    return E.mpe && c ? c + 1u : 0u;
}
static void mpe_key_set(uint32_t note, uint32_t ch)    /* ch: a member channel, or 0 */
{
    uint32_t s = note & 1u ? 4u : 0u;
    E.mpe_key[note >> 1] = (uint8_t)((E.mpe_key[note >> 1] & ~(15u << s)) | (ch ? ch - 1u : 0u) << s);
}

/* a keys velocity (Q16, 17 bits at most) carries the MIDI channel of the key it comes from in its top byte (1..16; 0 none:
 * a note a Steps track plays from its pattern) through the Harmonizers, the Steps tracks' keys in and the Arpeggiators
 * (D-454; engine.ts the same): a Voicing on a channel of its own takes only the notes of its channel and those of none */
#define VEL_Q(v) ((int32_t)((uint32_t)(v) & 0xFFFFFFu))
#define VEL_CH(v) ((uint32_t)(v) >> 24)
#define VEL_WITH(v, ch) ((int32_t)((uint32_t)(v) | (uint32_t)(ch) << 24))
static int ch_takes(const grp_t *g, uint32_t ch) { return !ch || !g->ch || g->ch == ch; }

/* one part: the gate stays up while any key is down; the sounding key is the last, lowest or highest held (priority). A
 * change of key while the gate is up is a legato transition: the legato output goes high and, with legato off (1), the
 * envelopes restart (one low gate sample); auto (0) and on (2) keep them running. Unison: every part the same way, with the
 * same stamps. (engine.ts monoUpdate / monoPart) */
static void mono_part(const grp_t *g, pv_t *x, int k);

/* Select by priority, then put the selected notes in keyboard order. Only the small voice pool is sorted. */
static void shared_unison(grp_t *g)
{
    uint8_t keys[ENG_MAX_PARTS];
    uint32_t i, j, at, nk = 0, slots = g->stack && g->stack < g->parts ? g->stack : g->parts;
    uint32_t copies, s0 = E.stamp, s1 = s0;
    for (i = 0; i < g->nheld; i++) {
        for (at = 0; at < nk; at++) {
            uint32_t prev = keys[at];
            if (!g->priority || (g->priority == 1 ? g->held_note[i] < g->held_note[prev] : g->held_note[i] > g->held_note[prev])) break;
        }
        if (at >= slots) continue;
        if (nk < slots) nk++;
        for (j = nk - 1u; j > at; j--) keys[j] = keys[j - 1u];
        keys[at] = (uint8_t)i;
    }
    for (i = 1; i < nk; i++) {
        uint8_t k = keys[i];
        for (j = i; j && g->held_note[keys[j - 1u]] > g->held_note[k]; j--) keys[j] = keys[j - 1u];
        keys[j] = k;
    }
    copies = nk ? slots / nk : 0;
    for (i = 0; i < g->parts; i++) {
        E.stamp = s0;
        mono_part(g, &E.pv[g->pv0 + i], copies && i < copies * nk ? keys[i / copies] : -1);
        if (E.stamp > s1) s1 = E.stamp;
    }
    E.stamp = s1;
}

static void mono_update(grp_t *g)
{
    int k = -1;
    if (g->unison == 2u) { shared_unison(g); return; }
    uint32_t i, n = g->unison ? (g->stack && g->stack < g->parts ? g->stack : g->parts) : 1u, s0 = E.stamp, s1 = s0;
    if (g->nheld) {
        k = (int)g->nheld - 1;
        if (g->priority)
            for (i = 0; i < g->nheld; i++)
                if (g->priority == 1 ? g->held_note[i] < g->held_note[k] : g->held_note[i] > g->held_note[k])
                    k = (int)i;
    }
    for (i = 0; i < g->parts; i++) {
        E.stamp = s0;
        mono_part(g, &E.pv[g->pv0 + i], i < n ? k : -1);
        if (E.stamp > s1) s1 = E.stamp;
    }
    E.stamp = s1;
}

static void mono_part(const grp_t *g, pv_t *x, int k)
{
    if (k >= 0) {
        int32_t p = note_pitch(g->held_note[k]);
        if (!x->on || g->held_note[k] != x->note) {
            x->jump = p - x->pitch;
            x->legato = x->on;
            if (x->on && g->legato == 1)
                x->retrig = 1;
            x->on_stamp = ++E.stamp;
        }
        x->pitch = p;
        x->vel = HELD_VEL(g->held_vel[k]);
        x->ch = (uint8_t)HELD_CH(g->held_vel[k]);
        x->gate = ENG_ONE;
        x->note = g->held_note[k];
        x->on = 1;
    } else {
        if (x->on) {
            x->off_stamp = ++E.stamp;
            mpe_latch(x);
        }
        x->gate = 0;
        x->on = 0;
    }
}

/* a group's unison mode changes to u (engine.ts unisonSwitch). Into unison from off: the notes its parts play, oldest
 * first, become the held keys and the parts take them as unison does. Out of it: the parts keep their notes until their
 * keys are let go. Between on and share: the held keys again. One part: nothing changes. */
static void __attribute__((noinline)) unison_switch(grp_t *g, uint32_t u)
{
    uint32_t was = g->unison, i, j, n = 0;
    uint8_t ord[ENG_MAX_PARTS];
    g->unison = (uint8_t)u;
    if (g->parts == 1)
        return;
    if (!was) {
        for (i = 0; i < g->parts; i++) {         /* the sounding parts by their notes' age (equal ages: part order) */
            const pv_t *x = &E.pv[g->pv0 + i];
            if (!x->on)
                continue;
            for (j = n; j && E.pv[g->pv0 + ord[j - 1u]].on_stamp > x->on_stamp; j--)
                ord[j] = ord[j - 1u];
            ord[j] = (uint8_t)i;
            n++;
        }
        g->nheld = 0;
        for (i = 0; i < n; i++) {
            const pv_t *x = &E.pv[g->pv0 + ord[i]];
            for (j = 0; j < g->nheld && g->held_note[j] != x->note; j++)
                ;
            if (j < g->nheld)
                continue;
            g->held_note[g->nheld] = x->note;
            g->held_vel[g->nheld++] = x->vel | (int32_t)x->ch << 24;
        }
        mono_update(g);
    } else if (!u)
        g->nheld = 0;
    else
        mono_update(g);
}

/* the end of a block (engine.ts voicingCables, #681): what the cables into each group's Part's assign, unison and priority
 * inputs carry, their first sample (summed as the Part's input is; a scaled cable's times its gain plus its offset, #1475),
 * sets the group's assign, unison and priority for the next block's keys */
static void __attribute__((noinline)) group_cables(void)
{
    uint32_t k, c, v;
    for (k = 1; k <= E.ngrp; k++) {
        grp_t *g = &E.grp[k];
        int32_t cv[3] = {0, 0, 0}, u;
        if (g->mode == 0xFFu)
            continue;
        for (c = 0; c < E.ncab; c++) {
            uint32_t fm = E.from_m[c], fp = E.from_p[c], tp = E.to_p[c];
            const node_t *f = &E.node[fm];
            int32_t a = 0, gn, of;
            if (E.to_m[c] != g->mode || tp > PART_I_PRIORITY)
                continue;
            if (f->grp && f->grp != k) {
                int32_t w = para_w(fm, fp);
                for (v = 0; v < f->ninst; v++) {
                    int32_t x = buf_of(fm, fp, v)[0];
                    a += w ? mul16(x, w) : x;
                }
            } else
                a = buf_of(fm, fp, 0)[0];
            if (E.nscab && cab_scale(c, &gn, &of))
                a = mul16(a, gn) + of;
            cv[tp] += a;
        }
        g->cv[0] = cv[0];
        g->cv[1] = cv[1];
        g->pshift = (int8_t)vsetting(2, cv[2], 4) - 2;   /* (whole choices, -2..2: enough for a setting of 0..2) */
        g->assign = (uint8_t)vsetting(g->assign0, cv[0], 3);
        g->priority = (uint8_t)vsetting(g->priority0, (int32_t)g->pshift * ENG_ONE, 2);
        u = vsetting(g->unison0, cv[1], 2);
        if (u != (int32_t)g->unison)
            unison_switch(g, (uint32_t)u);
    }
}

/* The allocator in two forms (#1404): group_on / group_off as before MPE, for every note while MPE is off, and
 * group_on_mpe / group_off_mpe (out of line) that also match the key's member channel. One body each (always inline,
 * `mpe` a constant), so the form without MPE compiles to the code it was. ch: the key's member channel (mpe_ch); MPE_ANY:
 * the note on any channel */
#define ALLOC_T static inline __attribute__((always_inline))
ALLOC_T void held_drop_t(grp_t *g, uint32_t note, uint32_t ch, int mpe)
{
    uint32_t i, k = 0;
    for (i = 0; i < g->nheld; i++)
        if (g->held_note[i] != note || (mpe && ch != MPE_ANY && HELD_CH(g->held_vel[i]) != ch)) {
            g->held_note[k] = g->held_note[i];
            g->held_vel[k++] = g->held_vel[i];
        }
    g->nheld = (uint8_t)k;
}

ALLOC_T void group_off_t(grp_t *g, uint32_t note, uint32_t ch, int mpe)
{
    uint32_t i;
    g->down[note >> 5] &= ~(1u << (note & 31u));
    if (g->parts == 1 || g->unison) {
        held_drop_t(g, note, ch, mpe);
        mono_update(g);
        return;
    }
    for (i = 0; i < g->parts; i++) {
        pv_t *x = &E.pv[g->pv0 + i];
        if (x->on && x->note == note && (!mpe || x->ch == ch || ch == MPE_ANY)) {
            x->on = 0;
            x->gate = 0;
            x->off_stamp = ++E.stamp;
            if (mpe)
                mpe_latch(x);
        }
    }
}
static void group_off(grp_t *g, uint32_t note) { group_off_t(g, note, 0u, 0); }
static __attribute__((noinline)) void group_off_mpe(grp_t *g, uint32_t note, uint32_t ch) { group_off_t(g, note, ch, 1); }

/* a note for one group (engine.ts groupOn), on member channel ch (group_on_mpe; mpe_ch). Several parts: the key already down on a part keeps it; else a free part by
 * the assign mode (rotate: the next in turn; lowest: the lowest-numbered; reuse: a free part whose last note was the key,
 * else the one free the longest); with none free one is taken over by priority (last: the oldest note; low / high: the
 * highest / lowest note, only for a lower / higher key; otherwise the key does not sound). A taken-over part restarts its
 * envelopes unless legato is on. */
ALLOC_T void group_on_t(grp_t *g, uint32_t note, int32_t vel_q16, uint32_t ch, int mpe)
{
    pv_t *vs = &E.pv[g->pv0], *x;
    uint32_t n = g->parts, i;
    if (g->assign == 3u && !(g->down[0] | g->down[1] | g->down[2] | g->down[3])) g->rot = 0;
    g->down[note >> 5] |= 1u << (note & 31u);
    for (i = 0; i < n; i++) vs[i].key_trig = 1;
    int v = -1, nfree = 0;
    uint8_t over = 0;                            /* another key is down: this note overlaps it */
    if (n == 1 || g->unison) {                   /* the key again: to the top (no update in between) */
        held_drop_t(g, note, ch, mpe);
        if (g->nheld == MAX_HELD) {
            for (i = 1; i < MAX_HELD; i++) {
                g->held_note[i - 1] = g->held_note[i];
                g->held_vel[i - 1] = g->held_vel[i];
            }
            g->nheld--;
        }
        g->held_note[g->nheld] = (uint8_t)note;
        g->held_vel[g->nheld] = mpe ? vel_q16 | (int32_t)ch << 24 : vel_q16;
        g->nheld++;
        mono_update(g);
        return;
    }
    for (i = 0; i < n; i++) {
        if (vs[i].on && (vs[i].note != note || (mpe && vs[i].ch != ch)))
            over = 1;
        if (!vs[i].on)
            nfree++;
    }
    for (i = 0; i < n && v < 0; i++)
        if (vs[i].on && vs[i].note == note && (!mpe || vs[i].ch == ch))
            v = (int)i;
    if (v < 0 && nfree) {
        if (g->assign == 0 || g->assign == 3) {
            for (i = 0; i < n && v < 0; i++)
                if (!vs[(g->rot + i) % n].on)
                    v = (int)((g->rot + i) % n);
            g->rot = (uint8_t)(((uint32_t)v + 1u) % n);
        } else if (g->assign == 1) {
            for (i = 0; i < n && v < 0; i++)
                if (!vs[i].on)
                    v = (int)i;
        } else {
            for (i = 0; i < n && v < 0; i++)
                if (!vs[i].on && vs[i].note == note)
                    v = (int)i;
            if (v < 0)
                for (i = 0; i < n; i++)
                    if (!vs[i].on && (v < 0 || vs[i].off_stamp < vs[v].off_stamp))
                        v = (int)i;
        }
    } else if (v < 0) {
        if (g->no_steal) return;
        v = 0;
        for (i = 1; i < n; i++)
            if (g->priority == 1 ? vs[i].note > vs[v].note : g->priority == 2 ? vs[i].note < vs[v].note : vs[i].on_stamp < vs[v].on_stamp)
                v = (int)i;
        if ((g->priority == 1 && note > vs[v].note) || (g->priority == 2 && note < vs[v].note))
            return;
    }
    x = &vs[v];
    if (x->on && g->legato != 2)
        x->retrig = 1;
    x->legato = over;
    x->jump = note_pitch(note) - x->pitch;
    x->note = (uint8_t)note;
    x->pitch = note_pitch(note);
    x->vel = vel_q16;
    if (mpe)
        x->ch = (uint8_t)ch;
    x->gate = ENG_ONE;
    x->on = 1;
    x->on_stamp = ++E.stamp;
}
static void group_on(grp_t *g, uint32_t note, int32_t vel_q16) { group_on_t(g, note, vel_q16, 0u, 0); }
static __attribute__((noinline)) void group_on_mpe(grp_t *g, uint32_t note, int32_t vel_q16, uint32_t ch)
{
    group_on_t(g, note, vel_q16, ch, 1);
}

/* ------------------------------------------------------------------ arpeggiator (web/src/arpeggiator.ts) */

static int arp_latched(const arp_t *a) { return E.node[a->node].par[ARP_P_LATCH] >= 32768; }

/* A bypassed Arpeggiator hands the keys it hears straight on (engine.ts effSrc / passesMain): its groups and Drum maps
 * play them as its own source's (Main's keys, or the track cabled into it). arp_hears_main: it takes Main's keys now */
static uint32_t key_src(uint32_t s);
static int arp_hears_main(uint32_t m) { return ((E.node[m].ksrc < 2u && (E.node[m].ksrc || !chained_keys || E.armany)) || (E.node[m].ksrc >= 2u && key_src(E.node[m].ksrc - 1u) == 0u)) && (!E.armany || mset_has(E.armm, m)); }
static int arp_thru(uint32_t m) { return m < E.nmod && E.node[m].type == T_ARP && E.node[m].bypass; }
/* a Harmonizer hears Main's keys (engine.ts keyHarms): always while nothing is armed, else when armed; bypassed it hands
 * them straight on (harmPasses) */
static int harm_hears_main(uint32_t m) { return ((E.node[m].ksrc < 2u && (E.node[m].ksrc || !chained_keys || E.armany)) || (E.node[m].ksrc >= 2u && key_src(E.node[m].ksrc - 1u) == 0u)) && (!E.armany || mset_has(E.armm, m)); }
static int harm_thru(uint32_t m) { return m < E.nmod && E.node[m].type == T_HARM && E.node[m].bypass; }
/* where group g's notes come from now (grp_t src coding: 0 the keys, 1 + a node); 0xFF nothing */
static uint32_t key_src(uint32_t s)
{
    uint32_t i, a;
    for (i = 0; i < 3u && s && s <= E.nmod; i++) {
        a = s - 1u;
        if (!arp_thru(a) && !harm_thru(a)) break;
        if (E.node[a].ksrc >= 2u) s = E.node[a].ksrc - 1u;
        else return (E.node[a].ksrc || !chained_keys || E.armany) && (!E.armany || mset_has(E.armm, a)) ? 0u : 0xFFu;
    }
    return s;
}
static uint32_t grp_src(uint32_t g) { return key_src(E.grp[g].src); }
static uint32_t dm_src(const node_t *nd) { return nd->ksrc < 2u ? nd->ksrc : key_src(nd->ksrc - 1u) + 1u; }
static void processor_keys(uint32_t src, uint32_t note, int32_t vel, uint32_t snapshot);
static void thru_put(uint32_t module, uint32_t kv, uint32_t vel);
static void dm_keys(uint32_t src, uint32_t kv, uint32_t vel);

static void arp_key_drop(arp_t *a, uint32_t note)
{
    uint32_t i, k = 0;
    for (i = 0; i < a->n; i++)
        if (a->held[i].note != note)
            a->held[k++] = a->held[i];
    a->n = (uint8_t)k;
}

static void arp_note_on(arp_t *a, uint32_t note, int32_t vel)
{
    uint32_t i;
    int down = 0;
    for (i = 0; i < a->n; i++)
        down |= a->held[i].down;
    if (arp_latched(a) && !down)
        a->n = 0;                                /* a new chord after all keys were let go replaces the latched one */
    arp_key_drop(a, note);
    if (a->n >= ARP_HELD) {
        for (i = 1; i < a->n; i++)
            a->held[i - 1] = a->held[i];
        a->n--;
    }
    a->held[a->n].note = (uint8_t)note;
    a->held[a->n].vel = vel;
    a->held[a->n].down = 1;
    a->n++;
}

static void arp_note_off(arp_t *a, uint32_t note)
{
    uint32_t i;
    for (i = 0; i < a->n; i++)
        if (a->held[i].note == note)
            a->held[i].down = 0;
    if (!arp_latched(a))
        arp_key_drop(a, note);
}

/* the steps of one pass over keys k (the bar rates; arpeggiator.ts arpSteps): notes x octaves (those up to 127), up-down's
 * turnaround once */
static uint32_t arp_steps(const arp_t *a, const arp_key_t *k, uint32_t n)
{
    const node_t *nd = &E.node[a->node];
    int32_t mode = clampi((nd->par[ARP_P_MODE] + 32768) >> 16, 0, 4), oct = clampi((nd->par[ARP_P_OCTAVES] + 32768) >> 16, 1, 4);
    uint32_t i, o, len = 0;
    for (o = 0; o < (uint32_t)oct; o++)
        for (i = 0; i < n; i++)
            len += k[i].note + 12u * o <= 127u;
    return mode == 2 && len > 2u ? 2u * len - 2u : len ? len : 1u;
}

/* the note of step pos of keys k (arpeggiator.ts arpNote): the keys sorted (or as played), over the octaves, picked by the
 * mode */
static int arp_pick(arp_t *a, const arp_key_t *k, uint32_t n, int32_t *vel)
{
    const node_t *nd = &E.node[a->node];
    uint8_t base[ARP_HELD], note[ARP_LIST];
    int32_t bvel[ARP_HELD], nvel[ARP_LIST];
    int32_t mode = clampi((nd->par[ARP_P_MODE] + 32768) >> 16, 0, 4), oct = clampi((nd->par[ARP_P_OCTAVES] + 32768) >> 16, 1, 4);
    uint32_t i, j, o, len = 0, idx;
    for (i = 0; i < n; i++) {
        base[i] = k[i].note;
        bvel[i] = k[i].vel;
    }
    if (mode != 4)                               /* sorted by note (insertion sort: stable, as Array.sort) */
        for (i = 1; i < n; i++)
            for (j = i; j > 0 && base[j - 1] > base[j]; j--) {
                uint8_t t = base[j];
                int32_t tv = bvel[j];
                base[j] = base[j - 1];
                bvel[j] = bvel[j - 1];
                base[j - 1] = t;
                bvel[j - 1] = tv;
            }
    for (o = 0; o < (uint32_t)oct; o++)
        for (i = 0; i < n; i++)
            if (base[i] + 12u * o <= 127u) {
                note[len] = (uint8_t)(base[i] + 12u * o);
                nvel[len++] = bvel[i];
            }
    if (!len)
        return -1;
    if (mode == 1) {
        idx = len - 1u - a->pos % len;
    } else if (mode == 2 && len > 2u) {
        uint32_t cycle = 2u * len - 2u, k = a->pos % cycle;
        idx = k < len ? k : cycle - k;
    } else if (mode == 3) {
        a->seed = a->seed * 1664525u + 1013904223u;
        idx = (a->seed >> 16) % len;
    } else {
        idx = a->pos % len;
    }
    *vel = nvel[idx];
    return note[idx];
}

/* its note into the groups and Drum maps it plays (vel: with its key's channel, VEL_CH); a part it lands on restarts its
 * envelopes */
static void arp_emit_on(const arp_t *a, uint32_t note, int32_t vel)
{
    uint32_t g, v, ch = VEL_CH(vel);
    vel = VEL_Q(vel);
    dm_keys(2u + a->node, note | 0x80u, (uint32_t)clampi((int32_t)(((int64_t)vel * 127 + 32768) >> 16), 1, 127));
    for (g = 1; g <= E.ngrp; g++)
        if (E.grp[g].src == a->node + 1u && note >= E.grp[g].lo && note <= E.grp[g].hi && ch_takes(&E.grp[g], ch)) {   /* the range judges the arpeggiator's notes */
            E.mpe ? group_on_mpe(&E.grp[g], note, vel, 0u) : group_on(&E.grp[g], note, vel);
            for (v = 0; v < E.grp[g].parts; v++) {
                pv_t *x = &E.pv[E.grp[g].pv0 + v];
                if (x->on && x->note == note && x->on_stamp == E.stamp)
                    x->retrig = 1;
            }
        }
}

static void arp_emit_off(const arp_t *a, uint32_t note)
{
    uint32_t g;
    dm_keys(2u + a->node, note, 0u);
    for (g = 1; g <= E.ngrp; g++)
        if (E.grp[g].src == a->node + 1u)
            E.mpe ? group_off_mpe(&E.grp[g], note, 0u) : group_off(&E.grp[g], note);
}

/* ------------------------------------------------------------------ harmonizer (web/src/harmonizer.ts, #598) */

static uint8_t harm_raw;                         /* the keys come as roots whatever their note (the FM-1's keys: eng_harm_zone) */
static uint8_t proc_drop;                        /* processor_keys: a note off drops from an Arpeggiator (harm_retrig) */

static int32_t harm_par(const harm_t *h, uint32_t p, int32_t lo, int32_t hi) { return clampi(round_q16(E.node[h->node].par[p]), lo, hi); }
static int harm_locks(const harm_t *h) { return harm_par(h, HARM_P_LOCK, 0, 1) == 1; }
/* the kinds of button among bits: HARM_CHORD_BITS if a chord button, HARM_INV_BITS if an inversion key (harmonizer.ts
 * kinds: Lock latches the two apart) */
static uint32_t harm_kinds(uint32_t bits) { return (bits & HARM_CHORD_BITS ? HARM_CHORD_BITS : 0u) | (bits & HARM_INV_BITS ? HARM_INV_BITS : 0u); }
/* the buttons in effect: those held (Lock: of the press under way, and the latched ones of a kind it has none of), else
 * the latched ones (Lock on) */
static uint32_t harm_buttons(const harm_t *h)
{
    return harm_locks(h) ? (h->down ? h->gesture | (h->locked & ~harm_kinds(h->gesture)) : h->locked) : h->down;
}

/* a chord button or an inversion key pressed or let go (harmonizer.ts harmButton; an inversion key goes down only while
 * the INVKEYS row is on) */
static void harm_button(harm_t *h, uint32_t b, int down)
{
    uint16_t bit = (uint16_t)(1u << b);
    if (b >= HARM_ALL)
        return;
    if (down) {
        if ((h->down & bit) || (b >= HARM_ZONE && harm_par(h, HARM_P_INVKEYS, 0, 1) != 1))
            return;
        h->stamp[b] = ++h->clock;
        if (!h->down) {
            h->gesture = bit;
            h->toggle = (h->locked & harm_kinds(bit)) == bit;   /* (alone, the only latched button of its kind) */
        } else {
            h->gesture |= bit;
            h->toggle = 0;
        }
        h->down |= bit;
    } else {
        if (!(h->down & bit))
            return;
        h->down &= (uint16_t)~bit;
        if (!h->down && harm_locks(h))
            h->locked = (uint16_t)(h->toggle ? h->locked & ~h->gesture : h->gesture | (h->locked & ~harm_kinds(h->gesture)));
        if (!h->down) {
            h->gesture = 0;
            h->toggle = 0;
        }
    }
}

/* the chord as intervals over the root, low to high, before the voicing (harmonizer.ts harmIntervals): from the chord
 * buttons in effect (bit 0 sus2, 1 maj, 2 sus4, 3 min, 4 7, 5 dim, 6 9; the quality pressed last wins), else the card's.
 * Its count */
static uint32_t harm_intervals(const harm_t *h, int32_t *t)
{
    uint32_t bits = harm_buttons(h) & HARM_CHORD_BITS, n = 0, i, j, at = 0;
    int32_t type = 0, sus2, sus4, sev, nine, x;
    if (bits) {
        for (i = 0; i < 3u; i++)
            if ((bits >> (2u * i + 1u) & 1u) && h->stamp[2u * i + 1u] > at) {
                at = h->stamp[2u * i + 1u];
                type = (int32_t)i + 1;
            }
        sus2 = (int32_t)(bits & 1u);
        sus4 = (int32_t)(bits >> 2 & 1u);
        sev = (int32_t)(bits >> 4 & 1u);
        nine = (int32_t)(bits >> 6 & 1u);
    } else {
        int32_t su = harm_par(h, HARM_P_SUS, 0, 3), ex = harm_par(h, HARM_P_EXT, 0, 3);
        type = harm_par(h, HARM_P_TYPE, 0, 3);
        sus2 = su & 1;
        sus4 = su >> 1 & 1;
        sev = ex & 1;
        nine = ex >> 1 & 1;
    }
    t[n++] = 0;
    if (!type && !sus2 && !sus4 && !sev && !nine)
        return n;
    if (type == 2 || type == 3) {                /* the quality's third and fifth; without one a sus chord (no third), else */
        t[n++] = 3;                              /* a major one under the 7th / 9th */
        t[n++] = type == 3 ? 6 : 7;
    } else if (type == 1 || !(sus2 || sus4)) {
        t[n++] = 4;
        t[n++] = 7;
    } else {
        t[n++] = 7;
    }
    if (sus2)
        t[n++] = 2;
    if (sus4)
        t[n++] = 5;
    if (sev)
        t[n++] = 10;
    if (nine)
        t[n++] = 14;
    for (i = 1; i < n; i++)                      /* (insertion sort, low to high) */
        for (j = i; j > 0 && t[j - 1] > t[j]; j--) {
            x = t[j];
            t[j] = t[j - 1];
            t[j - 1] = x;
        }
    return n;
}

/* the inversion key in effect pressed last (1..3) while the INVKEYS row is on, 0 none (harmonizer.ts harmInversion) */
static int32_t harm_inversion(const harm_t *h)
{
    uint32_t bits = harm_par(h, HARM_P_INVKEYS, 0, 1) == 1 ? harm_buttons(h) : 0u, i, at = 0;
    int32_t v = 0;
    for (i = 0; i < HARM_INV_KEYS; i++)
        if ((bits >> (HARM_ZONE + i) & 1u) && h->stamp[HARM_ZONE + i] > at) {
            at = h->stamp[HARM_ZONE + i];
            v = (int32_t)i + 1;
        }
    return v;
}
/* the inversion in effect (harmonizer.ts harmVoicing): the inversion key's (harm_inversion), else `voicing` */
static int32_t harm_voicing(const harm_t *h)
{
    int32_t v = harm_inversion(h);
    return v ? v : harm_par(h, HARM_P_VOICING, -HARM_VOICING, HARM_VOICING);
}

static const uint8_t HARM_INTERVALS[9] = {0, 2, 3, 4, 5, 6, 7, 10, 14};
static uint32_t harm_snapshot(const harm_t *h)
{
    int32_t tones[HARM_TONES];
    uint32_t n = harm_intervals(h, tones), bits = 0x8000u | (uint32_t)(harm_voicing(h) + 8) << 9;
    for (uint32_t i = 0; i < n; i++) for (uint32_t j = 0; j < 9u; j++) if (tones[i] == HARM_INTERVALS[j]) bits |= 1u << j;
    return bits;
}

/* the notes root plays now, low to high, inside 0..127 (harmonizer.ts harmChord): the voicing's steps up take the lowest
 * note an octave up, its steps down the highest an octave down (a chord only, not the root alone). Their count */
static uint32_t harm_chord_snapshot(const harm_t *h, uint32_t root, uint8_t *out, uint32_t snapshot)
{
    int32_t t[HARM_TONES], v = harm_voicing(h), x;
    uint32_t n = harm_intervals(h, t), i, k = 0;
    if (snapshot) {
        n = 0;
        for (i = 0; i < 9u; i++) if (snapshot >> i & 1u) t[n++] = HARM_INTERVALS[i];
        v = (int32_t)(snapshot >> 9 & 31u) - 8;
    }
    for (; n > 1u && v > 0; v--) {
        x = t[0] + 12;
        for (i = 1; i < n && t[i] < x; i++)
            t[i - 1u] = t[i];
        t[i - 1u] = x;
    }
    for (; n > 1u && v < 0; v++) {
        x = t[n - 1u] - 12;
        for (i = n - 1u; i > 0 && t[i - 1u] > x; i--)
            t[i] = t[i - 1u];
        t[i] = x;
    }
    for (i = 1; i < n; i++)                      /* (low to high again: a 9th taken down lands over the root) */
        for (k = i; k > 0 && t[k - 1u] > t[k]; k--) {
            x = t[k];
            t[k] = t[k - 1u];
            t[k - 1u] = x;
        }
    k = 0;
    for (i = 0; i < n; i++)
        if ((x = (int32_t)root + t[i]) >= 0 && x <= 127)
            out[k++] = (uint8_t)x;
    return k;
}

static uint32_t harm_chord(const harm_t *h, uint32_t root, uint8_t *out) { return harm_chord_snapshot(h, root, out, 0); }

/* a note of its into the groups it plays (an arpeggiator's way: their key range judges it); again: RETRIG ALL starts a
 * note it just ended, so the part it lands on restarts its envelopes (as arp_emit_on's note does) */
static void harm_emit_on(const harm_t *h, uint32_t note, int32_t vel, int again)
{
    uint32_t g, v, ch = VEL_CH(vel);
    int32_t q = VEL_Q(vel);
    processor_keys(h->node, note, vel, 0);
    dm_keys(h->node + 2u, note | 128u, (uint32_t)(((int64_t)q * 127 + 32768) >> 16));
    for (g = 1; g <= E.ngrp; g++)
        if (grp_src(g) == h->node + 1u && note >= E.grp[g].lo && note <= E.grp[g].hi && ch_takes(&E.grp[g], ch)) {
            E.mpe ? group_on_mpe(&E.grp[g], note, q, 0u) : group_on(&E.grp[g], note, q);
            for (v = 0; again && v < E.grp[g].parts; v++) {
                pv_t *x = &E.pv[E.grp[g].pv0 + v];
                if (x->on && x->note == note && x->on_stamp == E.stamp)
                    x->retrig = 1;
            }
        }
}
static void harm_emit_off(const harm_t *h, uint32_t note)
{
    uint32_t g;
    processor_keys(h->node, note, 0, 0);
    dm_keys(h->node + 2u, note, 0);
    for (g = 1; g <= E.ngrp; g++)
        if (grp_src(g) == h->node + 1u)
            E.mpe ? group_off_mpe(&E.grp[g], note, 0u) : group_off(&E.grp[g], note);
}

/* a root let go: the notes no other held root sounds end */
static void harm_root_off(harm_t *h, uint32_t key)
{
    uint32_t i, j;
    for (i = 0; i < h->nroots && h->root[i] != key; i++)
        ;
    if (i >= h->nroots)
        return;
    for (j = 0; j < h->nnote[i]; j++)
        if (h->count[h->note[i][j]] && --h->count[h->note[i][j]] == 0u)
            harm_emit_off(h, h->note[i][j]);
    for (h->nroots--; i < h->nroots; i++) {
        h->root[i] = h->root[i + 1u];
        h->nnote[i] = h->nnote[i + 1u];
        h->vel[i] = h->vel[i + 1u];
        for (j = 0; j < HARM_TONES; j++)
            h->note[i][j] = h->note[i + 1u][j];
    }
}

static int harm_room(const harm_t *h, const uint8_t *notes, uint32_t n)
{
    uint32_t need = 0, m, j;
    for (m = 0; m < E.nmod; m++) if (E.node[m].type == T_STEPS && E.node[m].ksrc == h->node + 2u)
        for (j = 0; j < n; j++) if (!h->count[notes[j]]) {
            uint32_t held = (thru_down[E.node[m].trk][notes[j] >> 5] >> (notes[j] & 31u)) & 1u;
            need += held ? 1u : 2u;
        }
    return (uint16_t)(thru_head - thru_tail) + thru_reserved + need <= ENG_THRU;
}

/* a root pressed (at vel, which RETRIG's re-formed notes take too): its chord's notes no held root sounds yet start; one
 * already held plays again */
static void harm_root_on_snapshot(harm_t *h, uint32_t key, int32_t vel, uint32_t snapshot)
{
    uint32_t i, j;
    harm_root_off(h, key);
    if (h->nroots >= HARM_ROOTS)
        return;
    uint8_t notes[HARM_TONES];
    uint32_t n = harm_chord_snapshot(h, key, notes, snapshot);
    if (!harm_room(h, notes, n)) return;
    i = h->nroots++;
    h->root[i] = (uint8_t)key;
    h->nnote[i] = (uint8_t)n;
    h->vel[i] = vel;
    for (j = 0; j < n; j++) h->note[i][j] = notes[j];
    for (j = 0; j < h->nnote[i]; j++)
        if (h->count[h->note[i][j]]++ == 0u)
            harm_emit_on(h, h->note[i][j], vel, 0);
}

/* RETRIG (harmonizer.ts harmRetrig, the same steps): with the RETRIG row ALL or DIFF, when the chord a held root would get
 * now differs from the one it sounds for any of them, every held root takes its new chord. ALL ends every note they
 * sounded (oldest root first, in chord order), then starts every note of the new chords (oldest root first, at its
 * root's velocity; one that sounded before restarts its part's envelopes); DIFF ends only the notes no new chord has and
 * starts only those no old chord had. An Arpeggiator it feeds drops an ended note even when latched (proc_drop). Nothing
 * changes when harm_room refuses the notes that would start. Run at the start of every block, before the Arpeggiators */
static void harm_retrig(harm_t *h)
{
    int32_t mode = harm_par(h, HARM_P_RETRIG, 0, 2);
    uint8_t fresh[HARM_ROOTS][HARM_TONES], nf[HARM_ROOTS], starts[128], next[128];
    uint32_t was[4] = {0, 0, 0, 0}, seen[4] = {0, 0, 0, 0}, i, j, n, w, ns = 0, same = 1;
    if (!mode || !h->nroots)
        return;
    for (i = 0; i < h->nroots; i++) {
        nf[i] = (uint8_t)harm_chord(h, h->root[i], fresh[i]);
        same &= nf[i] == h->nnote[i];
        for (j = 0; same && j < nf[i]; j++)
            same &= fresh[i][j] == h->note[i][j];
    }
    if (same)
        return;
    for (n = 0; n < 128u; n++) {
        next[n] = 0;
        if (h->count[n])
            was[n >> 5] |= 1u << (n & 31u);
    }
    for (i = 0; i < h->nroots; i++)
        for (j = 0; j < nf[i]; j++) {
            n = fresh[i][j];
            next[n]++;
            if (!(seen[n >> 5] >> (n & 31u) & 1u)) {
                seen[n >> 5] |= 1u << (n & 31u);
                if (mode == 1 || !(was[n >> 5] >> (n & 31u) & 1u))
                    starts[ns++] = (uint8_t)n;
            }
        }
    if (!harm_room(h, starts, ns))
        return;
    proc_drop = 1;
    for (i = 0; i < h->nroots; i++)
        for (j = 0; j < h->nnote[i]; j++)
            if (h->count[n = h->note[i][j]] && (mode == 1 || !next[n])) {
                h->count[n] = 0;
                harm_emit_off(h, n);
            }
    proc_drop = 0;
    for (i = 0; i < h->nroots; i++)
        for (j = 0; j < h->nnote[i]; j++)
            h->count[h->note[i][j]] = 0;
    for (i = 0; i < h->nroots; i++) {
        h->nnote[i] = nf[i];
        for (j = 0; j < nf[i]; j++)
            h->note[i][j] = fresh[i][j];
        for (j = 0; j < nf[i]; j++) {
            n = fresh[i][j];
            w = was[n >> 5] >> (n & 31u) & 1u;
            if (h->count[n]++ == 0u && (mode == 1 || !w))
                harm_emit_on(h, n, h->vel[i], (int)w);
        }
    }
}

static void harm_root_on(harm_t *h, uint32_t key, int32_t vel) { harm_root_on_snapshot(h, key, vel, 0); }

/* the button note is to h (harmonizer.ts harmButtonOf): one of the seven under the split a chord button (0..6), with the
 * inversion keys on one of the three at split + HARM_INV_AT an inversion key (7..9); -1 a root */
static int32_t harm_button_of(const harm_t *h, uint32_t note)
{
    int32_t split = harm_par(h, HARM_P_SPLIT, 0, 127), b = (int32_t)note - (split - HARM_ZONE), i = (int32_t)note - (split + HARM_INV_AT);
    return b >= 0 && b < HARM_ZONE ? b : harm_par(h, HARM_P_INVKEYS, 0, 1) == 1 && i >= 0 && i < HARM_INV_KEYS ? HARM_ZONE + i : -1;
}

/* a key from Main: a button (harm_button_of; not from the FM-1's keys: harm_raw), else a root */
static void harm_key(harm_t *h, uint32_t note, int32_t vel, int down)
{
    int32_t b;
    uint32_t i, held;
    if (note >= 128u)
        return;
    if (!harm_raw && (held = h->button_key[note]) != 0u) {
        if (!down) {
            h->button_key[note] = 0;
            for (i = 0; i < 128u && h->button_key[i] != held; i++)
                ;
            if (i == 128u)
                harm_button(h, held - 1u, 0);
        }
        return;
    }
    if (!down) {
        harm_root_off(h, note);
        return;
    }
    b = harm_raw ? -1 : harm_button_of(h, note);
    if (b >= 0) {
        harm_root_off(h, note);
        h->button_key[note] = (uint8_t)(b + 1);
        harm_button(h, (uint32_t)b, 1);
    } else
        harm_root_on(h, note, vel);
}

/* The editor permits one of each processor in an acyclic path. Output pitches never become chord controls. vel: with the
 * key's channel (VEL_CH), which the processors' notes keep. proc_drop: a note off leaves an Arpeggiator's keys even when
 * latched (a Harmonizer's RETRIG, harm_retrig; engine.ts processorKeys) */
static void processor_keys(uint32_t src, uint32_t note, int32_t vel, uint32_t snapshot)
{
    uint32_t i, m, feed;
    for (i = 0; i < E.narp; i++) {
        m = E.arp[i].node;
        feed = E.node[m].ksrc;
        if (feed >= 2u && key_src(feed - 1u) == src + 1u) {
            if (vel) arp_note_on(&E.arp[i], note, vel);
            else if (proc_drop) arp_key_drop(&E.arp[i], note);
            else arp_note_off(&E.arp[i], note);
        }
    }
    for (i = 0; i < E.nharm; i++) {
        m = E.harm[i].node;
        feed = E.node[m].ksrc;
        if (!E.node[m].bypass && feed >= 2u && key_src(feed - 1u) == src + 1u) {
            if (vel) harm_root_on_snapshot(&E.harm[i], note, vel, (snapshot >> (16u * i)) & 0xFFFFu);
            else harm_root_off(&E.harm[i], note);
        }
    }
    for (m = 0; m < E.nmod; m++)
        if (E.node[m].type == T_STEPS && E.node[m].ksrc >= 2u && key_src(E.node[m].ksrc - 1u) == src + 1u)
            thru_put(m, note | (vel ? 0x80u : 0u), vel ? (uint32_t)clampi((int32_t)(((int64_t)VEL_Q(vel) * 127 + 32768) >> 16), 1, 127) | VEL_CH(vel) << 8 : 0u);
}

/* its groups let go of every note, its roots too (the buttons and the latch stay; engine.ts harmDrop) */
static void harm_drop(harm_t *h)
{
    uint32_t g, v;
    while (h->nroots) harm_root_off(h, h->root[0]);
    for (v = 0; v < 128u; v++)
        h->count[v] = 0;
    for (g = 1; g <= E.ngrp; g++) {
        if (E.grp[g].src != h->node + 1u)
            continue;
        E.grp[g].nheld = 0;
        E.grp[g].down[0] = E.grp[g].down[1] = E.grp[g].down[2] = E.grp[g].down[3] = 0;
        for (v = 0; v < E.grp[g].parts; v++) {
            E.pv[E.grp[g].pv0 + v].on = 0;
            E.pv[E.grp[g].pv0 + v].gate = 0;
            E.pv[E.grp[g].pv0 + v].retrig = 0;
            E.pv[E.grp[g].pv0 + v].key_trig = 0;
        }
    }
}
/* everything let go, the latch too (harmonizer.ts harmClear) */
static void harm_clear(harm_t *h)
{
    uint8_t node = h->node, *hz = (uint8_t *)h;
    uint32_t j;
    for (j = 0; j < sizeof *h; j++)
        hz[j] = 0;
    h->node = node;
}
static void harm_switched(uint32_t m)
{
    uint32_t k;
    for (k = 0; k < E.nharm; k++)
        if (E.harm[k].node == m)
            harm_drop(&E.harm[k]);
}

void eng_harm_zone(int on) { harm_raw = (uint8_t)!on; }

/* Whether a processor's single upstream path includes another module. Bounded on untrusted patches too. */
static int key_after(uint32_t node, uint32_t before)
{
    for (uint32_t i = 0; i < 3u && node < E.nmod; i++) {
        if (node == before) return 1;
        if (E.node[node].ksrc < 2u) break;
        node = E.node[node].ksrc - 2u;
    }
    return 0;
}
static int harm_reachable(uint32_t m)
{
    for (uint32_t i = 0; i < 3u && m < E.nmod; i++) {
        if (E.node[m].ksrc < 2u) return (E.node[m].ksrc || !chained_keys || E.armany) && (!E.armany || mset_has(E.armm, m));
        m = E.node[m].ksrc - 2u;
    }
    return 0;
}
int eng_steps_harm(uint32_t track)
{
    for (uint32_t i = 0; i < E.nharm; i++) {
        uint32_t h = E.harm[i].node;
        if (!E.node[h].bypass && (key_after(track, h) || key_after(h, track))) return (int)h;
    }
    return -1;
}
/* Capture before the track: downstream harmony stays a root, upstream harmony is printed as pitches. */
uint32_t eng_steps_input_notes(uint32_t track, uint32_t root, uint8_t *out)
{
    for (uint32_t i = 0; i < E.nharm; i++)
        if (!E.node[E.harm[i].node].bypass && key_after(track, E.harm[i].node))
            return harm_chord(&E.harm[i], root, out);
    out[0] = (uint8_t)root;
    return 1u;
}

void eng_steps_chord_button(uint32_t track, uint32_t b, int down)
{
    int m = eng_steps_harm(track);
    for (uint32_t i = 0; i < E.nharm; i++) if ((int)E.harm[i].node == m) harm_button(&E.harm[i], b, down);
}

void eng_chord_button(uint32_t b, int down)
{
    uint32_t k;
    if (!E.loaded)
        return;
    for (k = 0; k < E.nharm; k++)
        if (harm_reachable(E.harm[k].node) && !E.node[E.harm[k].node].bypass)
            harm_button(&E.harm[k], b, down);
}

/* the Harmonizer the keys reach (engine.h): one that hears Main's keys, is not bypassed and plays a group; -1 none */
int eng_keys_harm(void)
{
    uint32_t k, g;
    if (!E.loaded)
        return -1;
    for (k = 0; k < E.nharm; k++) {
        uint32_t m = E.harm[k].node;
        if (!harm_reachable(m) || E.node[m].bypass)
            continue;
        for (g = 1; g <= E.ngrp; g++)
            if (E.grp[g].src && key_after(E.grp[g].src - 1u, m))
                return (int)m;
    }
    return -1;
}

/* the chord harmonizer m plays now, by name (harmonizer.ts harmName: MIN7, MAJ ADD2, 7 SUS4..., "" the root alone). The 7
 * button's seventh is the minor one: beside maj it reads 7 (a dominant seventh), beside dim MIN7B5; 9 with 7 is a ninth
 * chord, without it ADD9; a 2nd or 4th beside a third is ADD2 / ADD4, without one SUS2 / SUS4; an inversion key in effect
 * ends it INV1..INV3 (the VOICING row does not show) */
static char *harm_put(char *q, const char *out, const char *w)
{
    if (q != out)
        *q++ = ' ';
    while (*w)
        *q++ = *w++;
    return q;
}
void eng_harm_name(uint32_t m, char *out)
{
    static const char *const Q[4] = {"", "MAJ", "MIN", "DIM"};
    int32_t t[HARM_TONES];
    uint32_t k, n, i, has = 0, q3;
    char *q = out, ext[8];
    *out = 0;
    for (k = 0; k < E.nharm && E.harm[k].node != m; k++)
        ;
    if (!E.loaded || k >= E.nharm || (n = harm_intervals(&E.harm[k], t)) < 2u)
        return;
    for (i = 0; i < n; i++)
        has |= 1u << t[i];
    q3 = (has >> 3 & 1u) && (has >> 6 & 1u) ? 3u : has >> 3 & 1u ? 2u : has >> 4 & 1u ? 1u : 0u;
    if (has >> 10 & 1u) {
        char *e = ext;
        if (q3 >= 2u) {
            *e++ = 'M';
            *e++ = 'I';
            *e++ = 'N';
        }
        *e++ = has >> 14 & 1u ? '9' : '7';
        if (q3 == 3u) {
            *e++ = 'B';
            *e++ = '5';
        }
        *e = 0;
        q = harm_put(q, out, ext);
    } else if (q3) {
        q = harm_put(q, out, Q[q3]);
    }
    if (has >> 2 & 1u)
        q = harm_put(q, out, q3 ? "ADD2" : "SUS2");
    if (has >> 5 & 1u)
        q = harm_put(q, out, q3 ? "ADD4" : "SUS4");
    if ((has >> 14 & 1u) && !(has >> 10 & 1u))
        q = harm_put(q, out, "ADD9");
    if ((i = (uint32_t)harm_inversion(&E.harm[k])) != 0u) {
        q = harm_put(q, out, "INV");
        *q++ = (char)('0' + i);
    }
    *q = 0;
}

/* a Drum map lets go of every row at once (engine.ts dropRows): the keys it held too */
static void dm_drop(inst_t *it)
{
    it->s.dm.gate = 0;
    it->s.dm.held[0] = it->s.dm.held[1] = it->s.dm.held[2] = it->s.dm.held[3] = 0;
}

/* the rows key k plays on a Drum map with repeat on (#184; modules.ts drumRowsOf), bit r = row r. at[]: the rows' places
 * (dm_places), lo / period: their block. A row's place is its white key's count when every row is on a white key (a
 * black key counts as the white key below it), else its note */
static const uint8_t WHITE_AT[12] = {0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6};
static int32_t dm_place(uint32_t k, int white) { return white ? (int32_t)(k / 12u * 7u + WHITE_AT[k % 12u]) : (int32_t)k; }
static uint32_t dm_rows(const int32_t *at, int32_t lo, int32_t period, uint32_t k, int white)
{
    uint32_t r, rows = 0;
    int32_t x = (dm_place(k, white) - lo) % period;
    if (x < 0)
        x += period;
    for (r = 0; r < DRUMMAP_NOUT / 2u; r++)
        if (at[r] - lo == x)
            rows |= 1u << r;
    return rows;
}

/* a note on (key | 0x80, velocity 1..127) or off (key, 0) into the Drum maps whose keys come from `src` (1 the keys, 2 + a
 * Steps module's index; engine.ts mapKeys): a row on that note raises its gate (restarting it if it is up or fell since
 * the last block) and takes the velocity, or lets it fall. With repeat on (#184) the rows' keys repeat over the keybed
 * (dm_rows), and a row another key still holds up is left as it is */
static void dm_keys(uint32_t src, uint32_t kv, uint32_t vel)
{
    uint32_t i, r, key = kv & 0x7Fu;
    for (i = 0; i < E.nmod; i++) {
        const node_t *nd = &E.node[i];
        inst_t *it;
        uint32_t rows = 0, other = 0;
        int rep;
        if (nd->type != T_DRUMMAP || dm_src(nd) != src || (src == 1u && nd->ksrc == 1u && E.armany && !mset_has(E.armm, i)))   /* (#191: armed ones only) */
            continue;
        it = &inst_pool[nd->inst0];
        rep = round_q16(nd->par[DRUMMAP_P_REPEAT]) >= 1;
        if (rep) {
            int32_t at[DRUMMAP_NOUT / 2u], lo = 127, hi = 0;
            uint32_t k, w, white = 1;
            for (r = 0; r < DRUMMAP_NOUT / 2u; r++)
                white &= 0xAB5u >> (uint32_t)clampi(round_q16(nd->par[r]), 0, 127) % 12u;   /* (C D E F G A B) */
            for (r = 0; r < DRUMMAP_NOUT / 2u; r++) {
                at[r] = dm_place((uint32_t)clampi(round_q16(nd->par[r]), 0, 127), (int)(white & 1u));
                lo = at[r] < lo ? at[r] : lo;
                hi = at[r] > hi ? at[r] : hi;
            }
            rows = dm_rows(at, lo, hi - lo + 1, key, (int)(white & 1u));
            if (kv & 0x80u)
                it->s.dm.held[key >> 5] |= 1u << (key & 31u);
            else
                it->s.dm.held[key >> 5] &= ~(1u << (key & 31u));
            for (w = 0; w < 4u; w++)
                for (k = 0; k < 32u; k++)
                    if ((it->s.dm.held[w] >> k & 1u) && 32u * w + k != key)
                        other |= dm_rows(at, lo, hi - lo + 1, 32u * w + k, (int)(white & 1u));
        }
        for (r = 0; r < DRUMMAP_NOUT / 2u; r++) {
            if (rep ? !(rows >> r & 1u) : (uint32_t)clampi(round_q16(nd->par[r]), 0, 127) != key)
                continue;
            if (other >> r & 1u)
                continue;
            if (!(kv & 0x80u)) {
                it->s.dm.fell |= (uint8_t)(it->s.dm.gate & (1u << r));
                it->s.dm.gate &= (uint8_t)~(1u << r);
            } else {
                if ((it->s.dm.gate | it->s.dm.fell) >> r & 1u)
                    it->s.dm.gap |= (uint8_t)(1u << r);
                it->s.dm.gate |= (uint8_t)(1u << r);
                it->s.dm.vel[r] = (int32_t)((vel << 16) / 127u);
            }
        }
    }
}

/* the notes the Steps tracks started and ended in the last block, into the groups they play, in order (engine.ts
 * trackKeys); a group's key range judges them, and a group on a channel of its own a played key's channel (steps_key). A
 * part that a track's note let go and one of its notes took again in the same delivery restarts its envelopes (its gate
 * had no low sample); a note over one still sounding is legato as the allocator says */
static void steps_keys(void)
{
    uint16_t freed[1 + ENG_MAX_GROUPS];
    uint32_t e, g, v, node = 0;
    for (e = 0; e < E.nkev; e++) {
        uint32_t t = E.kev[e][0] & 15u, key = E.kev[e][1] & 0x7Fu, vel = E.kev[e][2] & 0x7Fu;
        uint32_t ch = E.kev[e][2] & 0x80u ? ((uint32_t)E.kev[e][0] >> 4) + 1u : 0u;
        if (!e || t != (E.kev[e - 1u][0] & 15u)) {
            for (node = 0; node < E.nmod && (E.node[node].type != T_STEPS || E.node[node].trk != t); node++)
                ;
            for (g = 0; g <= E.ngrp; g++)
                freed[g] = 0;
        }
        dm_keys(2u + node, E.kev[e][1], vel);
        processor_keys(node, key, E.kev[e][1] & 0x80u ? VEL_WITH((vel << 16) / 127u, ch) : 0, (key_memory ? key_memory->event_snapshot[e] : 0u));
        for (g = 1; g <= E.ngrp; g++) {
            grp_t *gr = &E.grp[g];
            if (grp_src(g) != node + 1u)
                continue;
            if (!(E.kev[e][1] & 0x80u)) {
                uint32_t was = 0;
                for (v = 0; v < gr->parts; v++)
                    was |= (uint32_t)E.pv[gr->pv0 + v].on << v;
                E.mpe ? group_off_mpe(gr, key, MPE_ANY) : group_off(gr, key);
                for (v = 0; v < gr->parts; v++)
                    if ((was >> v & 1u) && !E.pv[gr->pv0 + v].on)
                        freed[g] |= (uint16_t)(1u << v);
            } else if (key >= gr->lo && key <= gr->hi && ch_takes(gr, ch)) {
                E.mpe ? group_on_mpe(gr, key, (int32_t)((vel << 16) / 127u), mpe_key_ch(key))
                      : group_on(gr, key, (int32_t)((vel << 16) / 127u));
                for (v = 0; v < gr->parts; v++) {
                    pv_t *x = &E.pv[gr->pv0 + v];
                    if (x->on && x->note == key && x->on_stamp == E.stamp && (freed[g] >> v & 1u))
                        x->retrig = 1;
                }
            }
        }
    }
    E.nkev = 0;
}

/* step k of the keys (n of them) starts now: its note goes to the groups and Drum maps; the note is as late after its time
 * as `since` says (swing) */
static void arp_fire(arp_t *a, inst_t *it, uint32_t k, const arp_key_t *keys, uint32_t n)
{
    int32_t vel = 0;
    int note;
    a->pos = k;
    note = arp_pick(a, keys, n, &vel);
    a->pos = k + 1u;
    it->s.arp.pend = 0;
    it->s.arp.late = a->since;
    if (note < 0)
        return;
    arp_emit_on(a, (uint32_t)note, vel);
    a->cur = (int16_t)note;
}

/* the pass's keys as arp_pick takes them, into k; their count */
static uint32_t arp_cyc(const inst_t *it, arp_key_t *k)
{
    uint32_t i;
    for (i = 0; i < it->s.arp.ncyc; i++) {
        k[i].note = it->s.arp.cnote[i];
        k[i].down = 1;
        k[i].vel = it->s.arp.cvel[i];
    }
    return it->s.arp.ncyc;
}

/* One block (arpeggiator.ts arpBlock): clk edges take precedence, then continuous rate in Hz, then the rate on the clock:
 * a clock rate's ticks, or a bar rate's share of a pass (#1010) on the clock's phase, its passes on the transport's bar
 * lines while it runs. Swing (#1012) starts every second step late. Inputs are read as the last block left them. Gate
 * length follows the continuous period, the last clock interval or the pass's share. */
static void arp_block(arp_t *a, uint32_t n, uint32_t bpm)
{
    static const uint8_t RATE_TICKS[7] = {24, 16, 12, 8, 6, 4, 3}, FIT_HALVES[4] = {1, 2, 4, 8};
    const node_t *nd = &E.node[a->node];
    inst_t *it = &inst_pool[nd->inst0];
    int32_t r = clampi((nd->par[ARP_P_RATE] + 32768) >> 16, 0, 10), fit_i = r - 7;
    uint32_t rate, cyc_ticks = 0, i, at = a->pos, sl;
    int clk = (nd->conn >> ARP_I_CLK) & 1u, edge = 0, step = 0, fit, started;
    int continuous = !clk && ((nd->conn >> ARP_I_RATE) & 1u), rate_edge = 0;
    int32_t swing = nd->par[ARP_P_SWING] - 50 * ENG_ONE;
    uint32_t period = 0;
    arp_key_t ck[ARP_HELD];
    if (!arp_latched(a)) {                       /* latch turned off: the keys let go meanwhile go */
        uint32_t k = 0;
        for (i = 0; i < a->n; i++)
            if (a->held[i].down)
                a->held[k++] = a->held[i];
        a->n = (uint8_t)k;
    }
    if (continuous) {
        int64_t sum = 0;
        int32_t hz;
        for (i = 0; i < n; i++) sum += it->in[ARP_I_RATE][i];
        hz = block_mean(sum, n);
        if (hz <= 0) {
            if (a->cur >= 0) arp_emit_off(a, (uint32_t)a->cur);
            a->cur = -1; a->running = 0; a->rate_phase = 0;
            return;
        }
        hz = clampi(hz, 1311, 80 * ENG_ONE);
        period = (uint32_t)(((uint64_t)ENG_SR << 16) / (uint32_t)hz);
        if (a->running) {
            uint32_t before = a->rate_phase;
            a->rate_phase += hz_turns((uint32_t)hz) * n;
            rate_edge = a->rate_phase < before;
        }
        a->interval = period;
    }
    if (clk) {
        const esig_t *c = it->in[ARP_I_CLK];
        for (i = 0; i < n; i++) {
            uint8_t hi = c[i] > 32768;
            if (hi && !a->clk_hi)
                edge = 1;
            a->clk_hi = hi;
        }
    }
    if (!a->n) {
        if (a->cur >= 0)
            arp_emit_off(a, (uint32_t)a->cur);
        a->cur = -1;
        a->running = 0;
        return;
    }
    fit = fit_i >= 0 && !clk && !continuous;
    if (fit_i >= 0)
        cyc_ticks = METER_BAR[meter] * FIT_HALVES[fit_i] / 2u;
    /* a clock rate's ticks; a bar rate's under clk or rate (the first step's length): a step of a pass of the keys now */
    rate = fit_i < 0 ? RATE_TICKS[r] : cyc_ticks / arp_steps(a, a->held, a->n);
    if (!rate)
        rate = 1;
    started = !a->running;                       /* (a key that starts it plays at once, swing or not) */
    if (fit) {
        const uint64_t whole = 60u * ENG_SR, C = (uint64_t)cyc_ticks * whole;
        uint64_t pos, due;
        uint64_t frac = E.tick_acc;              /* the part of the next tick gone by, of `whole`: the tempo's remainder, */
        int fresh = !a->running || !it->s.arp.fit;   /* or with MIDI clock the samples since its tick over a measured tick */
        if (clk_ext) {
            frac = E.ext_len ? (uint64_t)E.ext_since * whole / E.ext_len : 0u;
            if (frac > whole - 1u)
                frac = whole - 1u;
        }
        if (E.running) {                         /* the passes from the transport's start: on its bar lines */
            uint32_t t = E.ticks - E.run_ticks, k = t / cyc_ticks;
            pos = (uint64_t)(t - k * cyc_ticks) * whole + frac;
            if (k != it->s.arp.cycle || !it->s.arp.fit_run)
                fresh = 1;
            it->s.arp.cycle = k;
        } else {
            int64_t rel;
            if (fresh) {                         /* (stopped: from this key) */
                it->s.arp.o_ticks = E.ticks;
                it->s.arp.o_frac = (uint32_t)frac;
            } else if (it->s.arp.fit_run) {      /* (the transport stopped: the pass goes on where it is) */
                it->s.arp.o_ticks = E.run_ticks + it->s.arp.cycle * cyc_ticks;
                it->s.arp.o_frac = 0;
            }
            rel = (int64_t)((uint64_t)(E.ticks - it->s.arp.o_ticks) * whole) + (int64_t)frac - (int64_t)it->s.arp.o_frac;
            pos = rel > 0 ? (uint64_t)rel : 0u;
            while (pos >= C) {
                pos -= C;
                it->s.arp.o_ticks += cyc_ticks;
                fresh = 1;
            }
        }
        if (fresh) {                             /* a pass starts: its keys and steps */
            for (i = 0; i < a->n; i++) {
                it->s.arp.cnote[i] = a->held[i].note;
                it->s.arp.cvel[i] = a->held[i].vel;
            }
            it->s.arp.ncyc = a->n;
            it->s.arp.steps = arp_steps(a, a->held, a->n);
            it->s.arp.j = 0;
        }
        due = pos * it->s.arp.steps / C;         /* the step whose share of the pass has come */
        if (due > it->s.arp.steps - 1u)
            due = it->s.arp.steps - 1u;
        if (!a->running) {
            a->running = 1;
            a->since = 0;
            it->s.arp.pend = 0;
        }
        if (due >= it->s.arp.j) {
            step = 1;
            at = (uint32_t)due;
            it->s.arp.j = (uint32_t)due + 1u;
        }
        a->interval = (uint32_t)((uint64_t)cyc_ticks * (uint32_t)E.tick_len / it->s.arp.steps);
        it->s.arp.fit = 1;
        it->s.arp.fit_run = E.running;
    } else {
        it->s.arp.fit = 0;
        if (!a->running) {
            a->running = 1;
            step = 1;
            a->pos = 0;
            at = 0;
            a->next = E.ticks + rate;
            a->interval = continuous ? period : (uint32_t)((uint64_t)rate * 60u * ENG_SR / (24u * bpm));
            a->rate_phase = 0;
            a->since = 0;
            it->s.arp.pend = 0;
        } else if (clk ? edge : continuous ? rate_edge : (int32_t)(E.ticks - a->next) >= 0) {
            step = 1;
            if (!clk && !continuous) {
                a->next += rate;
                if ((int32_t)(E.ticks - a->next) >= 0)
                    a->next = E.ticks + rate;    /* fell behind (a tempo jump): from now */
            }
            if (!continuous && a->since > 0)
                a->interval = a->since;
        }
    }
    if (step) {
        uint32_t d = 0;
        a->since = 0;
        it->s.arp.late = 0;
        if (a->cur >= 0)
            arp_emit_off(a, (uint32_t)a->cur);
        a->cur = -1;
        /* the step's length the swing is a share of: the clock rate's, the pass's share, the clk or rate input's period */
        sl = fit || clk || continuous ? a->interval : rate * (uint32_t)E.tick_len;
        if (!started && (at & 1u) && swing > 0 && sl > 0u)
            d = (uint32_t)((int64_t)swing * sl / (50 * ENG_ONE));
        if (d > 0u) {
            it->s.arp.pend = 1;
            it->s.arp.pend_pos = at;
            it->s.arp.wait = d;
        } else if (fit) {
            arp_fire(a, it, at, ck, arp_cyc(it, ck));
        } else {
            arp_fire(a, it, at, a->held, a->n);
        }
    } else if (it->s.arp.pend && a->since >= it->s.arp.wait) {
        if (fit)
            arp_fire(a, it, it->s.arp.pend_pos, ck, arp_cyc(it, ck));
        else
            arp_fire(a, it, it->s.arp.pend_pos, a->held, a->n);
    } else if (a->cur >= 0 && a->since >= it->s.arp.late + (uint32_t)(((uint64_t)a->interval * (uint32_t)nd->par[ARP_P_GATE]) >> 16)) {
        arp_emit_off(a, (uint32_t)a->cur);
        a->cur = -1;
    }
    a->since += n;
}

static uint8_t dev_ch;               /* the device's MIDI channel, 0 = every channel (engine.ts Engine.channel) */

void eng_midi_channel(uint32_t ch) { dev_ch = (uint8_t)(ch <= 16u ? ch : 0u); }

/* the device hears MIDI channel ch (engine.ts listens): on its channel (0: every one) or, in MPE, on the zone's (#1404) */
static int dev_hears(uint32_t ch) { return E.mpe ? ch >= 1u && ch <= 1u + E.mpe : !dev_ch || dev_ch == ch; }

/* patch.ts takesKey: in the group's range, on its channel or, with none, on the device's */
static int takes_key(const grp_t *g, uint32_t note, uint32_t ch)
{
    if (note < g->lo || note > g->hi)
        return 0;
    return g->ch ? g->ch == ch : dev_hears(ch);
}

/* a key into a track's keys in (module index, note | 0x80 with velocity 1..127 | its channel (1..16, 0 none) << 8, or note
 * and 0), taken at the next block. A ring entry: the track | (channel - 1) << 4, the note word, the velocity | 0x80 when it
 * has a channel (steps_thru) */
static void thru_put(uint32_t module, uint32_t kv, uint32_t vel)
{
    uint16_t h = thru_head;
    uint32_t t = E.node[module].trk, ch = vel >> 8;
    if (!key_memory) {
        if ((uint16_t)(h - thru_tail) >= ENG_THRU) return;
    } else {
        uint32_t note = kv & 127u, bit = 1u << (note & 31u);
        uint32_t held = (thru_down[t][note >> 5] & bit) != 0u;
        if (kv & 128u) {
            if ((uint16_t)(h - thru_tail) + thru_reserved + (held ? 1u : 2u) > ENG_THRU) return;
            if (!held) { thru_down[t][note >> 5] |= bit; thru_reserved++; }
        } else {
            if (!held) return;
            thru_down[t][note >> 5] &= ~bit;
            thru_reserved--;
        }
    }
    thru_ring[h % ENG_THRU][0] = (uint8_t)(t | (ch ? ch - 1u : 0u) << 4);
    thru_ring[h % ENG_THRU][1] = (uint8_t)kv;
    thru_ring[h % ENG_THRU][2] = (uint8_t)((vel & 0x7Fu) | (ch ? 0x80u : 0u));
    if (key_memory) key_memory->thru_snapshot[h % ENG_THRU] = 0;
    if (key_memory && (kv & 128u)) for (uint32_t i = 0; i < E.nharm; i++)
        if (!E.node[E.harm[i].node].bypass && key_after(E.harm[i].node, module)) {
            key_memory->thru_snapshot[h % ENG_THRU] |= harm_snapshot(&E.harm[i]) << (16u * i);
        }
    thru_head = (uint16_t)(h + 1u);
}

/* the keys (engine.ts noteOn / noteOff, arm.ts armView): with modules armed (#191) only the armed listeners take them (a
 * track armed plays them through, cabled from Main or not); otherwise the groups that take them, the shared keyboard,
 * the Arpeggiators, the Drum maps and the tracks a cable from Main's keys feeds. A Voicing set to its own MIDI channel
 * takes that channel's notes whatever is armed (D-1367, arm.ts mutedCables): arming the SEQ page's track leaves a
 * sidechain Voicing playing the notes another FM-1's Note Out sends it */
#define ARMED(m) mset_has(E.armm, (m))
static int hears_grp(uint32_t g) { return !E.armany || (g && (E.armg >> g & 1u)); }
static int takes_main(uint32_t g) { return E.grp[g].src ? grp_src(g) == 0u : hears_grp(g) || E.grp[g].ch; }
static int hears_trk(uint32_t m) { return (E.node[m].ksrc < 2u || key_src(E.node[m].ksrc - 1u) == 0u) && (E.armany ? ARMED(m) : E.node[m].ksrc != 0u); }
/* module m hears Main's keys now, armed or by its cables (engine.h; the environment's WIRED, #582): a Steps track, an
 * Arpeggiator or a Drum map on the keys, a member of a group the keys play */
int eng_hears_keys(uint32_t m)
{
    const node_t *nd;
    if (!E.loaded || m >= E.nmod)
        return 0;
    nd = &E.node[m];
    switch (nd->type) {
    case T_STEPS: return hears_trk(m);
    case T_ARP: return arp_hears_main(m);
    case T_HARM: return harm_hears_main(m);
    case T_DRUMMAP: return nd->ksrc == 1u && (!E.armany || ARMED(m));
    default: return nd->grp && !E.grp[nd->grp].src && hears_grp(nd->grp);
    }
}
/* A live Main->Steps->Harmonizer control shapes the next root and is never recorded. */
static int steps_control(uint32_t track, uint32_t note, int down)
{
    uint32_t i;
    if (harm_raw) return 0;
    for (i = 0; i < E.nharm; i++) {
        harm_t *h = &E.harm[i];
        if (E.node[h->node].bypass || !key_after(h->node, track)) continue;
        if (h->button_key[note] || (down && harm_button_of(h, note) >= 0)) {
            harm_key(h, note, 0, down);
            return 1;
        }
    }
    return 0;
}

static void arm_apply(eng_mset_t mask);
/* kc: the key's channel the Harmonizers, the tracks and the Arpeggiators hand on with its notes (VEL_CH) */
void eng_note_on(uint32_t note, int32_t vel_q16, uint32_t ch)
{
    uint32_t g, v = (uint32_t)clampi((int32_t)(((int64_t)vel_q16 * 127 + 32768) >> 16), 1, 127), kc = ch <= 16u ? ch : 0u;
    if (note < 128u) {
        E.poly_at[note] = 0;                     /* (a new press starts with no poly aftertouch, eng_poly_at) */
        if (dev_hears(ch))
            E.kdown[note >> 5] |= 1u << (note & 31u);
    }
    if (E.mpe)
        mpe_key_set(note, mpe_ch(ch));
    for (g = 0; g <= E.ngrp; g++)
        if (takes_main(g) && takes_key(&E.grp[g], note, ch))
            E.mpe ? group_on_mpe(&E.grp[g], note, vel_q16, mpe_ch(ch)) : group_on(&E.grp[g], note, vel_q16);
    if (dev_hears(ch)) {
        for (g = 0; g < E.nharm; g++)            /* (the Harmonizers' chords at once, before the arpeggiators: engine.ts noteOn) */
            if (harm_hears_main(E.harm[g].node) && !E.node[E.harm[g].node].bypass)
                harm_key(&E.harm[g], note, VEL_WITH(vel_q16, kc), 1);
        for (g = 0; g < E.narp; g++)
            if (arp_hears_main(E.arp[g].node))
                arp_note_on(&E.arp[g], note, VEL_WITH(vel_q16, kc));
        dm_keys(1u, note | 0x80u, v);
        for (g = 0; g < E.nmod; g++)
            if (E.node[g].type == T_STEPS && hears_trk(g) && !steps_control(g, note, 1))
                thru_put(g, note | 0x80u, v | kc << 8);
    }
}

void eng_note_off(uint32_t note, uint32_t ch)
{
    uint32_t g;
    if (E.mpe && mpe_key_ch(note) == mpe_ch(ch))
        mpe_key_set(note, 0u);
    for (g = 0; g <= E.ngrp; g++)
        if (takes_main(g) && takes_key(&E.grp[g], note, ch))
            E.mpe ? group_off_mpe(&E.grp[g], note, mpe_ch(ch)) : group_off(&E.grp[g], note);
    if (dev_hears(ch)) {
        for (g = 0; g < E.nharm; g++)
            if (harm_hears_main(E.harm[g].node) && !E.node[E.harm[g].node].bypass)
                harm_key(&E.harm[g], note, 0, 0);
        for (g = 0; g < E.narp; g++)
            if (arp_hears_main(E.arp[g].node))
                arp_note_off(&E.arp[g], note);
        dm_keys(1u, note, 0u);
        for (g = 0; g < E.nmod; g++)
            if (E.node[g].type == T_STEPS && hears_trk(g) && !steps_control(g, note, 0))
                thru_put(g, note, 0u);
    }
    if (note < 128u && dev_hears(ch)) {
        E.kdown[note >> 5] &= ~(1u << (note & 31u));
        if (E.arm_wait && !(E.kdown[0] | E.kdown[1] | E.kdown[2] | E.kdown[3])) {
            E.arm_wait = 0;                      /* (the last key held through an arm let go: the arm takes now) */
            arm_apply(E.arm_pend);
        }
    }
}

/* the keys' own listeners let go of every key (engine.ts keysOff): the groups that play the keys, the shared keyboard,
 * the Arpeggiators, the Drum maps on the keys, the tracks Main's keys feed */
static void keys_off(void)
{
    uint32_t g, v;
    for (g = 0; g < E.narp; g++) {
        E.arp[g].n = 0;
        E.arp[g].cur = -1;
        E.arp[g].running = 0;
    }
    for (g = 0; g < E.nharm; g++) {              /* (the Harmonizers' groups, their buttons and latch too) */
        harm_drop(&E.harm[g]);
        harm_clear(&E.harm[g]);
    }
    for (g = 0; g <= E.ngrp; g++) {
        if (E.grp[g].src && grp_src(g) != 0u)
            continue;
        E.grp[g].nheld = 0;
        E.grp[g].down[0] = E.grp[g].down[1] = E.grp[g].down[2] = E.grp[g].down[3] = 0;
        for (v = 0; v < E.grp[g].parts; v++) {
            if (E.pv[E.grp[g].pv0 + v].on)
                mpe_latch(&E.pv[E.grp[g].pv0 + v]);
            E.pv[E.grp[g].pv0 + v].on = 0;
            E.pv[E.grp[g].pv0 + v].gate = 0;
            E.pv[E.grp[g].pv0 + v].retrig = 0;
            E.pv[E.grp[g].pv0 + v].key_trig = 0;
        }
    }
    for (g = 0; g < E.nmod; g++)
        if (E.node[g].type == T_DRUMMAP && dm_src(&E.node[g]) == 1u)
            dm_drop(&inst_pool[E.node[g].inst0]);
        else if (E.node[g].type == T_STEPS && (E.node[g].ksrc || ARMED(g))) {
            if (key_memory) for (uint32_t w = 0; w < 4u; w++) {
                uint32_t bits = thru_down[E.node[g].trk][w];
                while (bits) { bits &= bits - 1u; thru_reserved--; }
                thru_down[E.node[g].trk][w] = 0;
            }
            thru_kill_at[E.node[g].trk] = thru_head;   /* (the place first, then the bit: the interrupt reads them so) */
            E.thru_kill |= (uint16_t)(1u << E.node[g].trk);
        }
}

/* an Arpeggiator was switched (bypassed, or back; engine.ts arpSwitched): what it played lets go, its groups' parts and its
 * Drum maps' rows (the keys held stay with it: switched on it plays them) */
static void arp_switched(uint32_t m)
{
    uint32_t g, v;
    for (g = 0; g < E.narp; g++)
        if (E.arp[g].node == m) {
            E.arp[g].cur = -1;
            E.arp[g].running = 0;
        }
    for (g = 1; g <= E.ngrp; g++) {
        if (E.grp[g].src != m + 1u)
            continue;
        E.grp[g].nheld = 0;
        E.grp[g].down[0] = E.grp[g].down[1] = E.grp[g].down[2] = E.grp[g].down[3] = 0;
        for (v = 0; v < E.grp[g].parts; v++) {
            E.pv[E.grp[g].pv0 + v].on = 0;
            E.pv[E.grp[g].pv0 + v].gate = 0;
            E.pv[E.grp[g].pv0 + v].retrig = 0;
            E.pv[E.grp[g].pv0 + v].key_trig = 0;
        }
    }
    for (g = 0; g < E.nmod; g++)
        if (E.node[g].type == T_DRUMMAP && E.node[g].ksrc == 2u + m)
            dm_drop(&inst_pool[E.node[g].inst0]);
}

/* Arm a set of modules (#191, engine.h). The set takes once Main's keys held when it is asked are let go (#1518, D-1554:
 * a chord held while the SEQ page opens and arms its track keeps sounding until its keys are let go; keys pressed meanwhile
 * go the old way too); then the old set's listeners let go (keys_off). Not saved; another patch disarms. */
static void arm_apply(eng_mset_t mask)
{
    uint32_t m;
    if (mset_eq(mask, E.armm))
        return;
    keys_off();                                  /* (the old set's listeners let go, its tracks' notes played through too) */
    E.armm = mask;
    E.armany = (uint8_t)mset_any(mask);
    E.armg = 0;
    E.arm = 0;
    for (m = 0; m < E.nmod; m++) {
        if (!ARMED(m))
            continue;
        if (E.node[m].grp)
            E.armg |= 1u << E.node[m].grp;
        if (E.node[m].type == T_STEPS && !E.arm)
            E.arm = (uint8_t)(m + 1u);
    }
}
void eng_arm_mask(eng_mset_t mask)
{
    uint32_t m;
    if (!E.loaded)
        return;
    for (m = 0; m < ENG_MAX_MODULES; m++)        /* (only the patch's modules) */
        if (m >= E.nmod && mset_has(mask, m))
            mask = mset_flip(mask, m);
    E.arm_wait = 0;
    if (mset_eq(mask, E.armm))
        return;
    if (E.kdown[0] | E.kdown[1] | E.kdown[2] | E.kdown[3]) {
        E.arm_pend = mask;
        E.arm_wait = 1;
        return;
    }
    arm_apply(mask);
}
eng_mset_t eng_arm_mask_get(void) { return !E.loaded ? mset_none() : E.arm_wait ? E.arm_pend : E.armm; }

/* the one-track form (#139; engine.ts arm(number); -1 none) */
void eng_arm(int module)
{
    eng_arm_mask(module >= 0 && (uint32_t)module < E.nmod && E.node[module].type == T_STEPS ? eng_arms((uint32_t)module) : mset_none());
}

/* a key source n (an Arpeggiator or a Steps track) and the track an Arpeggiator plays, as a mask */
static eng_mset_t key_chain(uint32_t n)
{
    eng_mset_t b;
    if (n >= E.nmod)
        return mset_none();
    b = mset_none();
    for (uint32_t i = 0; i < 3u && n < E.nmod; i++) {
        b = mset_flip(b, n);
        if (E.node[n].ksrc < 2u) break;
        n = E.node[n].ksrc - 2u;
    }
    return b;
}

eng_mset_t eng_arms(uint32_t m)
{
    const node_t *nd;
    if (!E.loaded || m >= E.nmod)
        return mset_none();
    nd = &E.node[m];
    switch (nd->type) {
    case T_STEPS: return key_chain(m);
    case T_ARP: return key_chain(m);
    case T_HARM: return key_chain(m);
    case T_DRUMMAP: return nd->ksrc == 1u ? mset_one(m) : nd->ksrc >= 2u ? key_chain(nd->ksrc - 2u) : mset_none();
    default: return !nd->grp ? mset_none() : E.grp[nd->grp].src ? key_chain(E.grp[nd->grp].src - 1u) : mset_one(m);
    }
}
int eng_armed(void) { return E.loaded && E.arm ? (int)E.arm - 1 : -1; }   /* (the first armed track: REC records into it) */

/* the Drum maps the keys reach (engine.h eng_keys_drummap, eng_keys_rows; the panel's black keys play their rows): of what
 * hears Main's keys now (the armed set, else what is cabled to them) at least one Drum map, on the keys or behind a track
 * (through its Arpeggiator too), and nothing that plays them as notes: a group taking the keys, the shared keyboard with
 * Main's pitch / gate / velocity cabled, an Arpeggiator on Main's keys, a track into no Drum map. Every such map into
 * *maps; the first, -1 none */
static eng_mset_t steps_maps(uint32_t module);
static int keys_maps(eng_mset_t *maps)
{
    uint32_t m, g;
    int map = -1;
    if (!E.loaded)
        return -1;
    if (!E.armany && E.main != NO_MAIN) {
        esig_t *const *o = inst_pool[E.node[E.main].inst0].out;
        if (!IS_DUMMY(o[FM1_O_PITCH]) || !IS_DUMMY(o[FM1_O_GATE]) || !IS_DUMMY(o[FM1_O_VEL]))
            return -1;
    }
    for (g = 1; g <= E.ngrp; g++)
        if (!E.grp[g].src && hears_grp(g))
            return -1;
    for (g = 0; g < E.narp; g++)
        if (arp_hears_main(E.arp[g].node))   /* (one a track feeds hears the track: the track decides, below) */
            return -1;
    for (g = 0; g < E.nharm; g++)            /* (a Harmonizer plays the keys as notes) */
        if (harm_hears_main(E.harm[g].node))
            return -1;
    for (m = 0; m < E.nmod; m++) {
        int d = -1;
        if (E.node[m].type == T_DRUMMAP && E.node[m].ksrc == 1u && (!E.armany || ARMED(m))) {
            d = (int)m;
            *maps = mset_or(*maps, mset_one(m));
        } else if (E.node[m].type == T_STEPS && hears_trk(m)) {
            if ((d = eng_steps_drummap(m)) < 0)
                return -1;
            *maps = mset_or(*maps, steps_maps(m));
        }
        if (map < 0)
            map = d;
    }
    return map;
}
int eng_keys_drummap(void)
{
    eng_mset_t maps = mset_none();
    return keys_maps(&maps);
}

/* the rows of the Drum maps in `maps` as one list (D-520): the maps in module order, each map's rows in order; with two
 * maps or more, the rows whose note is 0 are left out (unless that leaves none). At most ENG_DRUM_LIST */
static uint32_t drum_list(eng_mset_t maps, uint8_t *map, uint8_t *row)
{
    uint32_t m, r, n = 0, count = 0, all;
    for (m = 0; m < E.nmod; m++)
        count += mset_has(maps, m) && E.node[m].type == T_DRUMMAP;
    for (all = count == 1u; all < 2u && !n; all++)
        for (m = 0; m < E.nmod; m++)
            if (mset_has(maps, m) && E.node[m].type == T_DRUMMAP)
                for (r = 0; r < ENG_DRUM_ROWS && n < ENG_DRUM_LIST; r++)
                    if (all || eng_drummap_note(m, r) > 0) {
                        map[n] = (uint8_t)m;
                        row[n++] = (uint8_t)r;
                    }
    return n;
}
uint32_t eng_keys_rows(uint8_t *map, uint8_t *row)
{
    eng_mset_t maps = mset_none();
    return keys_maps(&maps) < 0 ? 0u : drum_list(maps, map, row);
}

/* live recording on a track (#135, #139; engine.ts setRec): while it runs, the notes played through it land on the
 * nearest step and last the whole steps they were held (at least one); eng_steps_take hands them out. Off: the notes still
 * held are recorded when let go. */
void eng_steps_rec(uint32_t module, int on)
{
    if (!E.loaded || module >= E.nmod || E.node[module].type != T_STEPS)
        return;
    if (on)
        E.trk_rec |= (uint16_t)(1u << E.node[module].trk);
    else
        E.trk_rec &= (uint16_t)~(1u << E.node[module].trk);
}
void eng_steps_thru(uint32_t module, uint32_t note, uint32_t vel)
{
    if (!E.loaded || module >= E.nmod || E.node[module].type != T_STEPS || note > 127u)
        return;
    thru_put(module, vel ? note | 0x80u : note, vel ? (vel > 127u ? 127u : vel) : 0u);
}
/* a recorded note (module index, note word: one step at least, chance 100 %, and its micro timing as QUANTIZE kept it,
 * ENG_MICRO_KEEP snapped: D-843), 0 when none is waiting */
int eng_steps_took(uint32_t *module, uint32_t *word, int32_t *micro)
{
    uint16_t t = took_tail;
    uint32_t m;
    if (t == took_head)
        return 0;
    m = took_ring[t % ENG_TOOK][0];
    *module = m & 0xFFu;
    *micro = m >> 8 ? (int32_t)(m >> 8) - 32 : ENG_MICRO_KEEP;
    *word = took_ring[t % ENG_TOOK][1];
    took_tail = (uint16_t)(t + 1u);
    return 1;
}
int eng_steps_take(uint32_t *module, uint32_t *word)
{
    int32_t micro;
    return eng_steps_took(module, word, &micro);
}
void eng_rec_quantize(uint32_t q) { rec_quant = (uint8_t)(q < ENG_QUANT_N ? q : ENG_QUANT_FULL); }
uint32_t eng_rec_quantize_get(void) { return rec_quant; }

void eng_clock_tick(void)
{
    clk_ticks++;
}

void eng_clock_external(int on) { clk_ext = (uint8_t)(on != 0); }
/* the buttons held / switched on: a Toggle whose state changes bypasses its modules (or brings them back) */
void eng_buttons(uint32_t mask)
{
    uint32_t b, k, was = panel_buttons;
    panel_buttons = (uint16_t)(mask & ((1u << ENG_PANEL_BUTTONS) - 1u));
    for (b = 0; b < ENG_PANEL_BUTTONS; b++)
        if (E.btn_kind[b] == ENG_BTN_TOGGLE && ((was ^ panel_buttons) >> b & 1u))
            for (k = 0; k < E.btn_n[b]; k++) {
                uint32_t m = E.btn_list[E.btn_first[b] + k];
                if (E.node[m].fxrun) {
                    eng_fx_set(fx.run_eff[E.node[m].fxrun - 1u], !(mask >> b & 1u));
                    continue;
                }
                if (E.node[m].type != T_FM1 && E.node[m].type != T_OUTPUT) {
                    uint8_t was = E.node[m].bypass;
                    E.node[m].bypass = (uint8_t)(panel_buttons >> b & 1u);
                    if (E.node[m].type == T_ARP && was != E.node[m].bypass)
                        arp_switched(m);
                    if (E.node[m].type == T_HARM && was != E.node[m].bypass)
                        harm_switched(m);
                }
            }
    toggles_sync();
}
uint32_t eng_buttons_get(void) { return panel_buttons; }
uint32_t eng_buttons_lit(void)
{
    const uint32_t b = ENG_PANEL_BUTTONS - 1u;  /* ARP: lit while its Arpeggiators or Note Outs (a kit's SC OUT) play */
    uint32_t k, t, arps = E.loaded && E.btn_kind[b] == ENG_BTN_TOGGLE && E.btn_n[b];
    for (k = 0; arps && k < E.btn_n[b]; k++)
        arps = (t = E.node[E.btn_list[E.btn_first[b] + k]].type) == T_ARP || t == T_NOUT;
    return arps ? panel_buttons ^ (1u << b) : panel_buttons;
}
uint32_t eng_ticks(void) { return E.ticks; }
int32_t eng_run_ticks(void) { return E.running ? (int32_t)(E.ticks - E.run_ticks) : -1; }
int eng_clock_is_external(void) { return clk_ext; }
/* the clock's tempo in whole bpm, as render_voice ticks it: the global tempo, else the Main module's, else the default */
static uint32_t clock_bpm(void)
{
    return tempo_glo > ENG_TEMPO_ADOPT ? tempo_glo
         : E.main != NO_MAIN ? (uint32_t)clampi((E.node[E.main].par[FM1_P_TEMPO] + 32768) >> 16, 20, 300) : TEMPO_DEFAULT;
}
/* the palette's bar line (#1196, pal_fade.h): read between renders. Run tick t falls on the sample the render's clock
 * completes it on: on the internal clock the r-th tick ahead completes on sample ceil((r whole - tick_acc) / inc) - 1
 * of the next render; on MIDI clock a tick is taken on the first sample of the block after it came, estimated here
 * from the measured tick length (tick_len is ext_len once measured) less the samples since the last one */
uint32_t eng_samples_to(int32_t run_tick)
{
    int32_t r = run_tick - (int32_t)(E.ticks - E.run_ticks);
    if (!E.running || r <= 0)
        return 0;
    if (clk_ext) {
        int64_t s = (int64_t)r * E.tick_len - (int64_t)E.ext_since;
        return s > 0 ? (uint32_t)s : 0u;
    } else {
        uint64_t whole = 60u * ENG_SR, inc = clock_bpm() * 24u;
        return (uint32_t)(((uint64_t)r * whole - E.tick_acc + inc - 1u) / inc - 1u);
    }
}
int32_t eng_next_bar(uint32_t lead_samples)
{
    int32_t bar = METER_BAR[meter], rt = (int32_t)(E.ticks - E.run_ticks), b;
    if (!E.running)
        return -1;
    b = rt < 0 ? 0 : (rt / bar + 1) * bar;
    while (eng_samples_to(b) < lead_samples)
        b += bar;
    return b;
}
/* the marked run tick (eng_tick_mark, -1 none) and the sample of the last render it fell on (-1 none): render_voice
 * looks for it once a block only while one is marked */
static volatile int32_t tick_mark = -1;
static int32_t tick_fell = -1;
void eng_tick_mark(int32_t run_tick)
{
    tick_fell = -1;
    tick_mark = run_tick;
}
int32_t eng_tick_fell(int32_t run_tick) { return run_tick >= 0 && run_tick == tick_mark ? tick_fell : -1; }
/* (render_voice, a block's clock done while a tick is marked: the block at `off` of the render) */
static __attribute__((noinline)) void tick_mark_block(uint32_t off)
{
    int32_t rt = (int32_t)(E.ticks - E.run_ticks);
    if (!off)
        tick_fell = -1;
    if (E.tick_off >= 0 && rt >= tick_mark && rt - E.tick_n < tick_mark)
        tick_fell = (int32_t)off + E.tick_off;
}
uint32_t eng_clock_out(uint32_t *off, uint32_t max, int32_t *edge)
{
    uint32_t k, n = cko.n < max ? cko.n : max;
    for (k = 0; k < n; k++)
        off[k] = cko.off[k];
    *edge = cko.edge;
    return n;
}
/* the transport also ends play once where it is (on: it runs on as if PLAY had started it) */
void eng_transport(int on)
{
    transport_on = (uint8_t)(on != 0);
    if (once_st || (once_gen != once_seen && once_cmd == 1u)) {
        once_cmd = 2;
        once_gen++;
    }
    if (!on)                                     /* (a stop ends REC's count-in click, asked for or counting) */
        eng_count_in(0u, 0u);
}
/* MIDI Start (#870): the transport from the top, on the next MIDI tick (waiting up to 150 ms for one when no MIDI clock
 * drives yet). Running, it stops for a block first */
void eng_transport_top(void) { eng_transport_at(0u, 1); }
/* Song Position + Continue (#596), and PLAY from a SONG page entry: the transport from `ticks` clock ticks into the song,
 * each Steps track there as if it had played from the top without a sound (steps_ff); the start itself is MIDI Start's
 * (`wait`: up to 150 ms for a first MIDI tick when no MIDI clock drives yet; MIDI clock in off asks for none) */
void eng_transport_at(uint32_t ticks, int wait)
{
    eng_transport(1);
    top_ask_at = ticks;
    top_ask_wait = (uint8_t)(wait != 0);
    top_clk = clk_ticks;                         /* (before top_gen: the block that sees the Start sees this too) */
    top_gen++;
}
/* REC's count-in click (D-803; engine.ts countIn, the same): `bars` bars of clicks from the transport's start, or, running
 * already at `at` (eng_ticks then), from the next bar line; 0 bars: none (REC off) */
void eng_count_in(uint32_t at, uint32_t bars)
{
    cin_req_at = at;
    cin_req_bars = (uint8_t)bars;
    cin_gen++;
}
int eng_transport_running(void) { return transport_on || (once_run && once_gen == once_seen); }
void eng_play_once(void)
{
    transport_on = 0;
    once_cmd = 1;
    once_gen++;
}
int eng_once_state(void) { return once_gen != once_seen ? (once_cmd == 1u ? 1 : 0) : once_st; }
uint32_t eng_once_beat(void) { return once_gen != once_seen || once_st != 1u ? 0u : once_cin / METER_BEAT[meter]; }
void eng_meter(uint32_t m) { meter = (uint8_t)(m < METER_N ? m : METER_DEFAULT); }
uint32_t eng_meter_get(void) { return meter; }
uint32_t eng_bar_ticks(void) { return METER_BAR[meter]; }
uint32_t eng_beat_ticks(void) { return METER_BEAT[meter]; }
/* the click's sample k of len, half a period `half` samples (modules.ts clickSample: exact in both engines) */
static int32_t click_sample(int32_t k, int32_t len, int32_t half)
{
    int32_t a = (int32_t)((int64_t)CLICK_LEVEL_Q16 * (len - k) / len);
    return (k / half) & 1 ? -a : a;
}
/* the count-in's click of the last eng_render added to (left, right) of the same length, each side then held to full
 * scale: the analog output's (audio.c, after USB audio took the half without it, D-820); nonzero when any sounded */
int eng_click_mix(int32_t *left, int32_t *right, uint32_t total)
{
    const int32_t len = (int32_t)(ENG_SR * CLICK_MS / 1000u);
    int32_t k = click_k0, half = click_h0;
    uint32_t e = 0, i;
    int any = 0;
    if (k < 0 && !click_nev)
        return 0;
    for (i = 0; i < total; i++) {
        int32_t c;
        if (e < click_nev && click_ev[e].at == i) {
            k = 0;
            half = click_ev[e++].half;
        }
        if (k < 0)
            continue;
        c = click_sample(k, len, half);
        left[i] = clampi(left[i] + c, -ENG_ONE, ENG_ONE);
        right[i] = clampi(right[i] + c, -ENG_ONE, ENG_ONE);
        any = 1;
        if (++k >= len)
            k = -1;
    }
    return any;
}
static void once_end(void)
{
    uint32_t t;
    once_st = 0;
    once_run = 0;
    for (t = 0; t < ENG_MAX_TRACKS; t++)
        E.trk_once[t] = 0;
}

/* ------------------------------------------------------------------ Steps modules (the SEQ page) */
/* A traversal's visit number is independent of its chosen step: swing and note lengths follow time order. */
static int32_t steps_cycle(int32_t len, int32_t dir)
{
    return dir == 2 && len > 1 ? 2 * (len - 1) : len;
}
typedef struct { int32_t visit, pos; uint32_t loop; } step_visit_t;
/* the step a traversal's visit lands on, on its time `loop` round the pattern */
static int32_t steps_pos_at(const inst_t *it, int32_t len, int32_t dir, int32_t visit, uint32_t loop)
{
    return dir == 3 ? (int32_t)(hash32(it->s.stp.seed ^ (loop * 0x9e3779b9u) ^ ((uint32_t)(visit + 1) * 0x85ebca6bu)) % (uint32_t)len)
        : dir == 1 ? len - 1 - visit : dir == 2 && visit >= len ? 2 * (len - 1) - visit : visit;
}
/* Preview only: recording and playback must choose the same next step, including random mode. */
static step_visit_t steps_next(const inst_t *it, int32_t len, int32_t dir)
{
    step_visit_t next;
    next.visit = it->s.stp.pos < 0 || it->s.stp.visit + 1 >= steps_cycle(len, dir) ? 0 : it->s.stp.visit + 1;
    next.loop = it->s.stp.loop + (next.visit == 0 ? 1u : 0u);
    next.pos = steps_pos_at(it, len, dir, next.visit, next.loop);
    return next;
}

static inst_t *steps_inst(uint32_t module)
{
    return E.loaded && module < E.nmod && E.node[module].type == T_STEPS ? &inst_pool[E.node[module].inst0] : 0;
}
int eng_steps_count(void) { return E.loaded ? E.ntrk : 0; }
int eng_steps_module(uint32_t t)
{
    uint32_t i;
    for (i = 0; E.loaded && i < E.nmod; i++)
        if (E.node[i].type == T_STEPS && E.node[i].trk == t)
            return (int)i;
    return -1;
}
/* A track's notes (those of the pattern it plays) as a working copy and back (track.ts fixNotes): sorted by step, then note
 * (stable: of two notes on the same step and key the first stays), at most TRACK_NOTES_MAX, into the pool (the slices after
 * it move) */
static uint32_t trk_copy(uint32_t t, uint32_t *w)
{
    uint32_t i;
    for (i = 0; i < TRK_N(t); i++)
        w[i] = E.trk_note[TRK_FIRST(t) + i];
    return TRK_N(t);
}
/* pattern p of track t becomes these notes (the track gets that pattern if it had none); the slices after it move. A
 * condition word (#674) stays only right after its note, and a note keeps its mark (ENG_NOTE_COND) only with one: an edit
 * that takes a note away takes its condition, one that gives a note a chance takes the condition away. A timing word
 * (#675, #677) stays only after its note (or its note's condition word): a note that goes takes it along */
#define NW_SORT(w) (NW_AT(w) << 9 | NW_NOTE(w) << 2 | (NW_VEL(w) == 0u) << 1 | ENG_IS_TIME(w))
#define NW_MARKED(w) (NW_VEL(w) && NW_CODE(w) == ENG_NOTE_COND)
static int trk_put_at(uint32_t t, uint32_t p, uint32_t *w, uint32_t n)
{
    uint32_t i, j, k, old = PAT_N(t, p), first = E.pat_first[t][p];
    for (i = 1; i < n; i++)                       /* insertion sort by (step, note), its condition word, then its timing word, after it */
        for (j = i; j > 0 && NW_SORT(w[j - 1]) > NW_SORT(w[j]); j--) {
            uint32_t x = w[j];
            w[j] = w[j - 1];
            w[j - 1] = x;
        }
    for (i = k = 0; i < n; i++) {                 /* one note per step and key */
        uint32_t x = w[i];
        if (k && NW_SORT(x) == NW_SORT(w[k - 1]))
            continue;
        if (!NW_VEL(x) && !(x & ENG_TIME_BIT) && (!k || !NW_MARKED(w[k - 1]) || ((x ^ w[k - 1]) & NW_KEY)))
            continue;
        if (ENG_IS_TIME(x) && (!k || ((x ^ w[k - 1]) & NW_KEY)))
            continue;
        if (k && NW_MARKED(w[k - 1]) && (NW_VEL(x) || (x & ENG_TIME_BIT)))
            w[k - 1] &= ~(31u << 26);
        w[k++] = x;
    }
    if (k && NW_MARKED(w[k - 1]))
        w[k - 1] &= ~(31u << 26);
    n = k < TRACK_NOTES_MAX ? k : TRACK_NOTES_MAX;
    if (n < k)                                    /* (no room for all of a note's words: the note goes, as track.ts fixNotes) */
        while (n && !NW_VEL(w[n]))
            n--;
    if (p >= ENG_PATTERNS || (uint32_t)E.nnotes - old + n > ENG_MAX_NOTES)
        return 0;
    if (n > old)                                  /* the slices after it move up or down */
        for (i = E.nnotes; i-- > first + old;)
            E.trk_note[i + n - old] = E.trk_note[i];
    else if (n < old)
        for (i = first + old; i < E.nnotes; i++)
            E.trk_note[i - (old - n)] = E.trk_note[i];
    for (i = 0; i < n; i++)
        E.trk_note[first + i] = w[i];
    E.nnotes = (uint16_t)(E.nnotes - old + n);
    E.pat_has[t] |= (uint64_t)1u << p;
    pat_shift(t, p, n - old);
    return 1;
}
/* the notes of the pattern track t plays (an edit on the SEQ page): a pattern it had not got is made, from its pattern 0
 * (trk_copy read that) */
static int trk_put(uint32_t t, uint32_t *w, uint32_t n) { return trk_put_at(t, E.trk_pat[t], w, n); }

/* the step view (track.ts stepView, setStep, setStepValue): the SEQ page edits a track's notes as steps. A step is on
 * when notes start there (its accent, chance, note and velocity are its lowest note's), tied when a note started before
 * goes on through it. get: the step as a byte (bit 0 on, bit 1 accent = full velocity, bits 2..6 the chance code, bit 7
 * tie), -1 if `module` is not a Steps module */
static int steps_first(uint32_t t, uint32_t k)    /* the pool index of the first note on step k, -1 none */
{
    uint32_t i;
    for (i = 0; i < TRK_N(t); i++)
        if (NW_AT(E.trk_note[TRK_FIRST(t) + i]) == k)
            return (int)(TRK_FIRST(t) + i);
    return -1;
}
static int steps_tied(uint32_t t, uint32_t k, uint32_t len)   /* no note starts on k and one goes on through it */
{
    uint32_t i;
    if (steps_first(t, k) >= 0)
        return 0;
    for (i = 0; i < TRK_N(t); i++)
        if (eng_note_through(E.trk_note[TRK_FIRST(t) + i], k, len))
            return 1;
    return 0;
}
int eng_steps_get(uint32_t module, uint32_t k)
{
    uint32_t t, w;
    int f;
    if (!steps_inst(module) || k >= TRACK_STEPS)
        return -1;
    t = E.node[module].trk;
    if ((f = steps_first(t, k)) < 0)
        return steps_tied(t, k, (uint32_t)eng_steps_len(module)) ? 0x80 : 0;
    w = E.trk_note[f];
    return (int)(1u | (NW_VEL(w) == ACCENT_VEL ? 2u : 0u) | (NW_CODE(w) > 19u ? 0u : NW_CODE(w)) << 2);   /* (a condition: 100 %) */
}
/* step k set as a byte: tie = the notes sounding on the step before (the first step: on the last, across the loop point,
 * #384) go on through it, its own notes give way, a note tied onto its own start is a drone, a drone tied there again
 * one step (nothing sounding: no change; track.ts setStep); else a tied step is untied (the notes through it end before
 * it), on = a note there if it has none
 * (C4, the default velocity), its notes get the chance (a chance takes a trig condition away; 100 % keeps it) and the
 * accent (full velocity; the accent taken away: the default velocity); off = its notes go */
void eng_steps_set(uint32_t module, uint32_t k, uint32_t b)
{
    uint32_t w[TRACK_NOTES_MAX + 1u], n, i, m, t, code = (b >> 2) & 31u, mine = 0, len;
    if (!steps_inst(module) || k >= TRACK_STEPS)
        return;
    t = E.node[module].trk;
    n = trk_copy(t, w);
    len = (uint32_t)eng_steps_len(module);
    if (code > 19u)
        code = 19u;
    if (b & 0x80u) {
        uint32_t j = k ? k - 1u : len - 1u, any = 0, drone = 1;
        uint8_t prev[TRACK_NOTES_MAX + 1u];       /* note i sounds on j, the step before, and not through k */
        for (i = 0; i < n; i++)
            if ((prev[i] = (uint8_t)(NW_VEL(w[i]) && (NW_AT(w[i]) == j || eng_note_through(w[i], j, len)) && !eng_note_through(w[i], k, len)))) {
                any = 1;
                drone &= NW_AT(w[i]) == k && eng_note_drone(w[i]);
            }
        if (!any)
            return;
        for (i = m = 0; i < n; i++) {
            if (!prev[i]) {
                if (NW_AT(w[i]) != k || !NW_VEL(w[i]))   /* (a condition word stays with its note: trk_put) */
                    w[m++] = w[i];
                continue;
            }
            if (NW_AT(w[i]) == k)                /* (tied onto its own start: a drone, or one step again) */
                w[i] = drone ? (w[i] & ~(ENG_NOTE_WRAP | 63u << 6)) : (w[i] | ENG_NOTE_WRAP | 63u << 6);
            else if (k > NW_AT(w[i])) {
                if (NW_AT(w[i]) + NW_LEN(w[i]) < k + 1u)
                    w[i] = (w[i] & ~(63u << 6)) | (k - NW_AT(w[i])) << 6;   /* length k - at + 1 */
            } else
                w[i] = eng_note_end_on(w[i], k, len);
            w[m++] = w[i];
        }
        (void)trk_put(t, w, m);
        return;
    }
    if (steps_tied(t, k, len))
        for (i = 0; i < n; i++)
            if (eng_note_through(w[i], k, len))
                w[i] = eng_note_cut_before(w[i], k, len);
    for (i = m = 0; i < n; i++) {
        if (NW_AT(w[i]) == k && NW_VEL(w[i])) {
            uint32_t vel = NW_VEL(w[i]);
            if (!(b & 1u))
                continue;
            mine = 1;
            vel = (b & 2u) ? ACCENT_VEL : vel == ACCENT_VEL ? STEP_VEL : vel;
            w[i] = (w[i] & ~((127u << 19) | (31u << 26))) | vel << 19 | (code || NW_CODE(w[i]) != ENG_NOTE_COND ? code : ENG_NOTE_COND) << 26;
        }
        w[m++] = w[i];
    }
    if ((b & 1u) && !mine && m < TRACK_NOTES_MAX)
        w[m++] = NW(k, 1u, STEP_NOTE, (b & 2u) ? ACCENT_VEL : STEP_VEL, code);
    (void)trk_put(t, w, m);
}
/* a step's note / velocity: note | vel << 8 of its lowest note (an off step: STEP_NOTE / STEP_VEL), -1 if `module` is not a
 * Steps module */
int eng_steps_value(uint32_t module, uint32_t k)
{
    int f;
    if (!steps_inst(module) || k >= TRACK_STEPS)
        return -1;
    f = steps_first(E.node[module].trk, k);
    return f < 0 ? STEP_NOTE | STEP_VEL << 8 : (int)(NW_NOTE(E.trk_note[f]) | NW_VEL(E.trk_note[f]) << 8);
}
/* step k's notes move together so the lowest is `note` (a chord keeps its shape), all get `vel`; an empty step gets one */
void eng_steps_value_set(uint32_t module, uint32_t k, uint32_t note, uint32_t vel)
{
    uint32_t w[TRACK_NOTES_MAX + 1u], n, i, t;
    int f;
    int32_t d;
    if (!steps_inst(module) || k >= TRACK_STEPS)
        return;
    t = E.node[module].trk;
    note = note > 127u ? 127u : note;
    vel = vel < 1u ? 1u : vel > 127u ? 127u : vel;
    n = trk_copy(t, w);
    if ((f = steps_first(t, k)) < 0) {
        if (n < TRACK_NOTES_MAX)
            w[n++] = NW(k, 1u, note, vel, 0u);
    } else {
        d = (int32_t)note - (int32_t)NW_NOTE(E.trk_note[f]);
        for (i = 0; i < n; i++)
            if (NW_AT(w[i]) == k)                /* (a condition word follows its note's pitch, keeps its velocity 0) */
                w[i] = (w[i] & ~((127u << 12) | (NW_VEL(w[i]) ? 127u << 19 : 0u))) | (uint32_t)clampi((int32_t)NW_NOTE(w[i]) + d, 0, 127) << 12 | (NW_VEL(w[i]) ? vel << 19 : 0u);
    }
    (void)trk_put(t, w, n);
}
/* a track's notes (track.ts noteWords, sorted; a condition word after its note): how many words, *w where they are; -1 if
 * `module` is not a Steps module */
int eng_steps_notes(uint32_t module, const uint32_t **w)
{
    if (!steps_inst(module))
        return -1;
    *w = &E.trk_note[TRK_FIRST(E.node[module].trk)];
    return TRK_N(E.node[module].trk);
}
/* a track's notes replaced (the editor's TRACK): checked, sorted; 0 when they do not fit the pool */
int eng_steps_set_notes(uint32_t module, const uint32_t *notes, uint32_t n)
{
    return steps_inst(module) ? eng_pattern_set_notes(module, E.trk_pat[E.node[module].trk], notes, n) : 0;
}
/* as eng_steps_set_notes, sorting the caller's words in place: the caller's scratch, never the engine's own notes (no
 * copy of them on the main loop's stack, #1452) */
int eng_steps_put_notes(uint32_t module, uint32_t *w, uint32_t n)
{
    return steps_inst(module) ? eng_pattern_put_notes(module, E.trk_pat[E.node[module].trk], w, n) : 0;
}
/* ------------------------------------------------------------------ patterns and songs (format 48) */
void eng_pattern_set(uint32_t p)
{
    uint32_t t;
    if (!E.loaded || p >= ENG_PATTERNS)
        return;
    E.pat_sel = (uint8_t)p;
    for (t = 0; t < E.ntrk; t++)                  /* (m_steps: at the end of the pass, at once while stopped) */
        E.trk_q[t] = (uint8_t)p;
}
int eng_pattern(void) { return E.loaded ? E.pat_sel : -1; }
int eng_pattern_playing(uint32_t module) { return steps_inst(module) ? E.trk_pat[E.node[module].trk] : -1; }
int eng_pattern_queued(uint32_t module)
{
    return steps_inst(module) && E.trk_q[E.node[module].trk] != 0xFFu ? E.trk_q[E.node[module].trk] : -1;
}
int eng_pattern_has(uint32_t module, uint32_t p)
{
    return steps_inst(module) && p < ENG_PATTERNS && (E.pat_has[E.node[module].trk] >> p & 1u);
}
int eng_pattern_len(uint32_t module, uint32_t p) { return eng_pattern_has(module, p) ? E.pat_len[E.node[module].trk][p] : 0; }
int eng_pattern_rate(uint32_t module, uint32_t p)
{
    return eng_pattern_has(module, p) && E.pat_rate[E.node[module].trk][p] != 0xFFu ? E.pat_rate[E.node[module].trk][p] : -1;
}
/* the length of the pattern track t plays: its own, else the track's (modules.ts steps: shape) */
static int32_t steps_len(const inst_t *it, uint32_t t)
{
    uint32_t p = TRK_P(t);
    return p && E.pat_len[t][p] ? E.pat_len[t][p] : clampi(round_q16(it->eff[STEPS_P_LEN]), 1, TRACK_STEPS);
}
int eng_steps_len(uint32_t module)   /* (the SEQ page's: the track's length as set, not as modulated this block) */
{
    uint32_t t, p;
    if (!steps_inst(module))
        return -1;
    t = E.node[module].trk;
    p = TRK_P(t);
    return p && E.pat_len[t][p] ? E.pat_len[t][p] : clampi(round_q16(eng_get_param(module, STEPS_P_LEN)), 1, TRACK_STEPS);
}
int eng_pattern_notes(uint32_t module, uint32_t p, const uint32_t **w)
{
    uint32_t t;
    if (!steps_inst(module) || p >= ENG_PATTERNS)
        return -1;
    t = E.node[module].trk;
    *w = &E.trk_note[E.pat_first[t][p]];
    return (int)PAT_N(t, p);
}
/* (not inlined: its copy of the notes stays off its callers' frames, #1452) */
__attribute__((noinline)) int eng_pattern_set_notes(uint32_t module, uint32_t p, const uint32_t *notes, uint32_t n)
{
    uint32_t w[TRACK_NOTES_MAX], i;
    if (n > TRACK_NOTES_MAX)
        return 0;
    for (i = 0; i < n; i++)                       /* (velocity 0: a condition word, kept after its note: trk_put_at) */
        w[i] = notes[i];
    return eng_pattern_put_notes(module, p, w, n);
}
int eng_pattern_put_notes(uint32_t module, uint32_t p, uint32_t *w, uint32_t n)
{
    if (!steps_inst(module) || n > TRACK_NOTES_MAX || p >= ENG_PATTERNS)
        return 0;
    return trk_put_at(E.node[module].trk, p, w, n);
}
int eng_pattern_shape(uint32_t module, uint32_t p, uint32_t len, uint32_t rate)
{
    uint32_t t;
    if (!p || !eng_pattern_has(module, p) || len > TRACK_STEPS || (rate != 0xFFu && rate > 8u))
        return -1;
    t = E.node[module].trk;
    E.pat_len[t][p] = (uint8_t)len;
    E.pat_rate[t][p] = (uint8_t)rate;
    return 0;
}
void eng_pattern_drop(uint32_t module, uint32_t p)
{
    uint32_t t, none = 0;
    if (!p || !eng_pattern_has(module, p))
        return;
    t = E.node[module].trk;
    (void)trk_put_at(t, p, &none, 0);            /* (its notes go, the slices after it move down) */
    E.pat_has[t] &= ~((uint64_t)1u << p);
    E.pat_len[t][p] = 0;
    E.pat_rate[t][p] = 0xFFu;
    E.trk_lkey[t] = -2;
}
void eng_song_set(uint32_t n)
{
    uint32_t t;
    if (!E.loaded || n > ENG_SONGS)
        return;
    E.song = (uint8_t)n;
    for (t = 0; t < E.ntrk; t++) {                /* from the end of each pass: the first entry, or the patch's pattern */
        E.trk_spos[t] = -1;
        E.trk_q[t] = n ? 0xFFu : E.pat_sel;
    }
}
int eng_song(void) { return E.loaded ? E.song : 0; }
int eng_song_entry(uint32_t module) { return steps_inst(module) && E.song ? E.trk_spos[E.node[module].trk] : -1; }
int eng_song_len(uint32_t s) { return E.loaded && s < ENG_SONGS ? E.song_n[s] : 0; }
int eng_song_get(uint32_t s, uint32_t k)
{
    return E.loaded && s < ENG_SONGS && k < E.song_n[s] ? (int)(E.song_pat[s][k] | (uint32_t)(uint8_t)E.song_shift[s][k] << 8) : -1;
}
int eng_song_put(uint32_t s, uint32_t k, uint32_t pat, int32_t shift)
{
    if (!E.loaded || s >= ENG_SONGS || k > E.song_n[s] || k >= ENG_SONG_LEN || pat >= ENG_PATTERNS)
        return -1;
    E.song_pat[s][k] = (uint8_t)pat;
    E.song_shift[s][k] = (int8_t)clampi(shift, -ENG_SHIFT_MAX, ENG_SHIFT_MAX);
    if (k == E.song_n[s])
        E.song_n[s]++;
    return 0;
}
int eng_song_insert(uint32_t s, uint32_t k)
{
    uint32_t i;
    if (!E.loaded || s >= ENG_SONGS || k >= E.song_n[s] || E.song_n[s] >= ENG_SONG_LEN)
        return -1;
    for (i = E.song_n[s]; i > k; i--) {
        E.song_pat[s][i] = E.song_pat[s][i - 1u];
        E.song_shift[s][i] = E.song_shift[s][i - 1u];
    }
    E.song_n[s]++;
    return 0;
}
int eng_song_delete(uint32_t s, uint32_t k)
{
    uint32_t i;
    if (!E.loaded || s >= ENG_SONGS || k >= E.song_n[s])
        return -1;
    for (i = k; i + 1u < E.song_n[s]; i++) {
        E.song_pat[s][i] = E.song_pat[s][i + 1u];
        E.song_shift[s][i] = E.song_shift[s][i + 1u];
    }
    E.song_n[s]--;
    return 0;
}
void eng_patterns_omit(uint64_t mask) { pat_omit = mask; }
int eng_notes_short(const uint32_t *w, uint32_t n)
{
    uint32_t j, sh = 1;
    for (j = 0; j < n; j++)
        sh &= !(w[j] & ENG_NOTE_WRAP) && NW_AT(w[j]) < 16u && NW_LEN(w[j]) <= 16u && (NW_VEL(w[j]) == STEP_VEL || NW_VEL(w[j]) == ACCENT_VEL) && !NW_CODE(w[j]);
    return (int)sh;
}
/* pattern k of track t is written in short words */
static int pat_short(uint32_t t, uint32_t k) { return eng_notes_short(&E.trk_note[E.pat_first[t][k]], PAT_N(t, k)); }
/* a word count into a record (ENG_COUNT_ESC) */
#define PUT_COUNT(c) do { if ((c) >= ENG_COUNT_ESC) { PUT(ENG_COUNT_ESC); PUT((c) - ENG_COUNT_ESC); } else PUT(c); } while (0)
/* the patterns and songs section (patchbin.ts patternRecord: byte for byte what the editor writes for the same patterns),
 * the patterns in pat_omit left out as if the tracks had not got them */
int eng_patterns_record(uint8_t *out, uint32_t cap)
{
    uint32_t t, k, j, n = 0, ns = 0, nt = 0, np;
#define PUT(b) do { if (out && n < cap) out[n] = (uint8_t)(b); n++; } while (0)
#define HAS(t) (E.pat_has[t] & ~(pat_omit & ~(uint64_t)1u))
    if (!E.loaded)
        return 0;
    for (k = 0; k < ENG_SONGS; k++)
        if (E.song_n[k])
            ns = k + 1u;
    for (t = 0; t < E.ntrk; t++)
        nt += HAS(t) > 1u;
    if (!nt && !ns && !E.pat_sel && !E.song)
        return 0;
    PUT(E.pat_sel);
    PUT(E.song);
    PUT(nt);
    for (t = 0; t < E.ntrk; t++) {
        if (HAS(t) <= 1u)
            continue;
        for (np = ENG_PATTERNS - 1u; !(HAS(t) >> np & 1u); np--)
            ;
        PUT(eng_steps_module(t));
        PUT(np);
        for (k = 1; k <= np; k++) {
            uint32_t sh, first = E.pat_first[t][k], c = PAT_N(t, k);
            if (!(HAS(t) >> k & 1u)) {
                PUT(0xFFu);
                continue;
            }
            sh = (uint32_t)pat_short(t, k);
            PUT_COUNT(c);
            PUT(E.pat_len[t][k] | (sh ? 0x80u : 0u));
            PUT(E.pat_rate[t][k]);
            for (j = 0; j < c; j++) {
                uint32_t w = E.trk_note[first + j];
                if (sh) {
                    w = NW_AT(w) | (NW_LEN(w) - 1u) << 4 | NW_NOTE(w) << 8 | (NW_VEL(w) == ACCENT_VEL ? 0x8000u : 0u);
                    PUT(w);
                    PUT(w >> 8);
                } else {
                    PUT(w);
                    PUT(w >> 8);
                    PUT(w >> 16);
                    PUT(w >> 24);
                }
            }
        }
    }
    PUT(ns);
    for (k = 0; k < ns; k++) {
        PUT(E.song_n[k]);
        for (j = 0; j < E.song_n[k]; j++) {
            PUT(E.song_pat[k][j]);
            PUT((uint8_t)E.song_shift[k][j]);
        }
    }
#undef HAS
#undef PUT
    return n <= cap || !out ? (int)n : -1;
}
/* the notes section (patchbin.ts: byte for byte what the editor writes), every track's pattern 0 with notes; nothing while
 * pat_omit has pattern 0 (pattern 1 is a clean link, #1292) */
int eng_notes_record(uint8_t *out, uint32_t cap)
{
    uint32_t t, j, n = 0, nt = 0, c;
#define PUT(b) do { if (out && n < cap) out[n] = (uint8_t)(b); n++; } while (0)
    if (!E.loaded || (pat_omit & 1u))
        return 0;
    for (t = 0; t < E.ntrk; t++)
        nt += PAT_N(t, 0) > 0;
    if (!nt)
        return 0;
    PUT(nt);
    for (t = 0; t < E.ntrk; t++) {
        if (!(c = PAT_N(t, 0)))
            continue;
        PUT(eng_steps_module(t));
        PUT_COUNT(c);
        for (j = 0; j < c; j++) {
            uint32_t w = E.trk_note[E.pat_first[t][0] + j];
            PUT(w);
            PUT(w >> 8);
            PUT(w >> 16);
            PUT(w >> 24);
        }
    }
#undef PUT
    return n <= cap || !out ? (int)n : -1;
}
int eng_notes_wide(void)
{
    uint32_t t, k;
    for (t = 0; E.loaded && t < E.ntrk; t++)
        for (k = 0; k < ENG_PATTERNS; k++)
            if (((E.pat_has[t] | 1u) & ~pat_omit) >> k & 1u && PAT_N(t, k) > ENG_NOTES_1_26)
                return 1;
    return 0;
}

/* ---- P-locks edited on the FM-1 (#524, #519 Q2; seq_ui.c): a held step's locks on the rows of the track's device */

/* track t's locked row that sets parameter j of module m first (E.lt), ENG_LOCK_TARGETS none */
static uint32_t lock_row(uint32_t t, uint32_t m, uint32_t j)
{
    uint32_t r;
    for (r = 0; r < E.nlt; r++)
        if (E.lt[r].trk == t && E.lt[r].mod[0] == m && E.lt[r].par[0] == j)
            return r;
    return ENG_LOCK_TARGETS;
}
/* track t's lock on step k of pattern p on row r (E.lk), E.nlk none */
static uint32_t lock_at(uint32_t t, uint32_t p, uint32_t k, uint32_t r)
{
    uint32_t i;
    for (i = 0; i < E.nlk; i++)
        if (E.lk[i].trk == t && E.lk[i].pat == p && E.lk[i].at == k && E.lk[i].row == r)
            return i;
    return E.nlk;
}
/* a lock on module m's parameter j may be set: a plain parameter of a module of the patch (not a Part's settings) */
static int lock_ok(uint32_t m, uint32_t j) { return m < E.nmod && E.node[m].type != T_PART && j < DEFS[E.node[m].type].npar; }

int eng_lock_get(uint32_t module, uint32_t p, uint32_t k, uint32_t m, uint32_t j, int32_t *v)
{
    uint32_t t, r, i;
    if (!steps_inst(module) || !lock_ok(m, j))
        return 0;
    t = E.node[module].trk;
    if ((r = lock_row(t, m, j)) == ENG_LOCK_TARGETS || (i = lock_at(t, p, k, r)) == E.nlk)
        return 0;
    if (v)
        *v = E.lk[i].v;
    return 1;
}
int eng_locks_step(uint32_t module, uint32_t p, uint32_t k)
{
    uint32_t t, i, n = 0;
    if (!steps_inst(module))
        return 0;
    t = E.node[module].trk;
    for (i = 0; i < E.nlk; i++)
        n += E.lk[i].trk == t && E.lk[i].pat == p && E.lk[i].at == k;
    return (int)n;
}
/* lock i goes; when no lock is left on its row, the row goes and the rows after it move down */
static void lock_drop(uint32_t i)
{
    uint32_t r = E.lk[i].row;
    for (; i + 1u < E.nlk; i++)
        E.lk[i] = E.lk[i + 1u];
    E.nlk--;
    for (i = 0; i < E.nlk && E.lk[i].row != r; i++)
        ;
    if (i == E.nlk) {
        for (i = r; i + 1u < E.nlt; i++)
            E.lt[i] = E.lt[i + 1u];
        E.nlt--;
        for (i = 0; i < E.nlk; i++)
            if (E.lk[i].row > r)
                E.lk[i].row--;
    }
}
void eng_locks_clear(uint32_t p)
{
    uint32_t i;
    if (!E.loaded)
        return;
    for (i = E.nlk; i-- > 0;)
        if (E.lk[i].pat == p)
            lock_drop(i);
    for (i = 0; i < E.ntrk; i++)
        E.trk_lkey[i] = -2;
}
int eng_lock_set(uint32_t module, uint32_t p, uint32_t k, uint32_t m, uint32_t j, const uint8_t *also, int32_t v, int on)
{
    uint32_t t, r, i, n = 0;
    if (!steps_inst(module) || !lock_ok(m, j) || p >= ENG_PATTERNS || k >= TRACK_STEPS)
        return -1;
    t = E.node[module].trk;
    r = lock_row(t, m, j);
    i = r == ENG_LOCK_TARGETS ? E.nlk : lock_at(t, p, k, r);
    E.trk_lkey[t] = -2;                          /* (applied again after the track's next block) */
    if (!on) {
        if (i == E.nlk)
            return 0;
        lock_drop(i);
        return 0;
    }
    if (i < E.nlk) {
        E.lk[i].v = v;
        return 0;
    }
    for (i = 0; i < E.nlk; i++)
        n += E.lk[i].trk == t && E.lk[i].pat == p;
    if (n >= ENG_PAT_LOCKS || E.nlk >= ENG_MAX_LOCKS || (r == ENG_LOCK_TARGETS && E.nlt >= ENG_LOCK_TARGETS))
        return -1;
    if (r == ENG_LOCK_TARGETS) {                 /* a new row: its parameter, then the further ones its page row sets */
        lrow_t *x = &E.lt[r = E.nlt++];
        x->trk = (uint8_t)t;
        x->n = 1;
        x->on = 0;
        x->v = 0;
        x->mod[0] = (uint8_t)m;
        x->par[0] = (uint8_t)j;
        E.node[m].locked = 1;
        for (i = 0; also && i < also[0] && x->n < ENG_LOCK_PAIRS; i++) {
            uint32_t am = also[1u + 2u * i], aj = also[2u + 2u * i], q;
            if (!lock_ok(am, aj))
                continue;
            for (q = 0; q < x->n && !(x->mod[q] == am && x->par[q] == aj); q++)
                ;
            if (q < x->n)
                continue;
            x->mod[x->n] = (uint8_t)am;
            x->par[x->n++] = (uint8_t)aj;
            E.node[am].locked = 1;
        }
    }
    E.lk[E.nlk].trk = (uint8_t)t;
    E.lk[E.nlk].pat = (uint8_t)p;
    E.lk[E.nlk].at = (uint8_t)k;
    E.lk[E.nlk].row = (uint8_t)r;
    E.lk[E.nlk].v = v;
    E.nlk++;
    return 0;
}
int eng_locks_pattern(uint32_t module)
{
    uint32_t t, p, i, n;
    const uint32_t *w;
    if (!steps_inst(module))
        return -1;
    t = E.node[module].trk;
    p = E.trk_pat[t];
    if (E.pat_has[t] >> p & 1u)
        return (int)p;
    n = (uint32_t)eng_pattern_notes(module, 0, &w);   /* the pattern made from pattern 1: its notes, then its locks */
    {
        uint32_t copy[TRACK_NOTES_MAX];
        for (i = 0; i < n; i++)
            copy[i] = w[i];
        if (!trk_put_at(t, p, copy, n))
            return -1;
    }
    n = E.nlk;
    for (i = 0; i < n && E.nlk < ENG_MAX_LOCKS; i++)
        if (E.lk[i].trk == t && E.lk[i].pat == 0u) {
            E.lk[E.nlk] = E.lk[i];
            E.lk[E.nlk++].pat = (uint8_t)p;
        }
    E.trk_lkey[t] = -2;
    return (int)p;
}
/* pattern p's locks on steps 0..len-1 moved d steps round them (a track's shift, D-848: track.ts rotateLocks); those from
 * len on stay */
void eng_locks_shift(uint32_t module, uint32_t p, uint32_t len, int32_t d)
{
    uint32_t t, i;
    if (!steps_inst(module) || !len || len > TRACK_STEPS)
        return;
    t = E.node[module].trk;
    for (i = 0; i < E.nlk; i++)
        if (E.lk[i].trk == t && E.lk[i].pat == p && E.lk[i].at < len)
            E.lk[i].at = (uint8_t)((((int32_t)E.lk[i].at + d) % (int32_t)len + (int32_t)len) % (int32_t)len);
    E.trk_lkey[t] = -2;
}
int eng_locks_list(uint32_t module, uint32_t p, uint8_t *out, uint32_t cap)
{
    uint32_t t, i, n = 0;
    if (!steps_inst(module))
        return -1;
    t = E.node[module].trk;
    for (i = 0; i < E.nlk; i++) {
        const lock_t *l = &E.lk[i];
        if (l->trk != t || l->pat != p)
            continue;
        if (out && 7u * (n + 1u) <= cap) {
            uint8_t *o = out + 7u * n;
            o[0] = l->at;
            o[1] = E.lt[l->row].mod[0];
            o[2] = E.lt[l->row].par[0];
            o[3] = (uint8_t)l->v;
            o[4] = (uint8_t)((uint32_t)l->v >> 8);
            o[5] = (uint8_t)((uint32_t)l->v >> 16);
            o[6] = (uint8_t)((uint32_t)l->v >> 24);
        }
        n++;
    }
    return (int)n;
}
/* lock i is track t's and its pattern is not left out (pat_omit) */
static int lock_kept(uint32_t i, uint32_t t) { return E.lk[i].trk == t && !(pat_omit >> E.lk[i].pat & 1u); }
int eng_locks_record(uint8_t *out, uint32_t cap)
{
    uint32_t t, r, i, k, p, n = 0, nt = 0, at, nr, np;
    uint8_t idx[ENG_LOCK_TARGETS];
#define PUT(b) do { if (out && n < cap) out[n] = (uint8_t)(b); n++; } while (0)
    if (!E.loaded)
        return 0;
    for (t = 0; t < E.ntrk; t++) {
        for (i = 0; i < E.nlk && !lock_kept(i, t); i++)
            ;
        nt += i < E.nlk;
    }
    if (!nt)
        return 0;
    PUT(nt);
    for (t = 0; t < E.ntrk; t++) {
        for (i = 0; i < E.nlk && !lock_kept(i, t); i++)
            ;
        if (i == E.nlk)
            continue;
        PUT(eng_steps_module(t));
        at = n;
        PUT(0);                                  /* (the row count, below) */
        for (r = nr = 0; r < E.nlt; r++) {       /* the track's rows that hold a lock, in order */
            idx[r] = 0xFFu;
            if (E.lt[r].trk != t)
                continue;
            for (i = 0; i < E.nlk && !(E.lk[i].row == r && lock_kept(i, t)); i++)
                ;
            if (i == E.nlk)
                continue;
            idx[r] = (uint8_t)nr++;
            PUT(E.lt[r].n);
            for (k = 0; k < E.lt[r].n; k++) {
                PUT(E.lt[r].mod[k]);
                PUT(E.lt[r].par[k]);
            }
        }
        if (out && at < cap)
            out[at] = (uint8_t)nr;
        for (p = np = 0; p < ENG_PATTERNS; p++) {
            for (i = 0; i < E.nlk && !(E.lk[i].pat == p && lock_kept(i, t)); i++)
                ;
            np += i < E.nlk;
        }
        PUT(np);
        for (p = 0; p < ENG_PATTERNS; p++) {
            uint32_t c = 0;
            for (i = 0; i < E.nlk; i++)
                c += E.lk[i].pat == p && lock_kept(i, t);
            if (!c)
                continue;
            PUT(p);
            PUT(c);
            for (i = 0; i < E.nlk; i++) {
                const lock_t *l = &E.lk[i];
                if (l->trk != t || l->pat != p)
                    continue;
                PUT(l->at);
                PUT(idx[l->row]);
                PUT(l->v);
                PUT((uint32_t)l->v >> 8);
                PUT((uint32_t)l->v >> 16);
                PUT((uint32_t)l->v >> 24);
            }
        }
    }
#undef PUT
    return n <= cap || !out ? (int)n : -1;
}

int eng_steps_pos(uint32_t module)
{
    inst_t *it = steps_inst(module);
    return it && (E.running || ((E.node[module].conn >> STEPS_I_CLK) & 1u)) ? it->s.stp.pos : -1;
}
void eng_steps_mute(uint32_t module, int on)
{
    inst_t *it = steps_inst(module);
    if (it)
        it->s.stp.mute = (uint8_t)(on != 0);
}
int eng_steps_muted(uint32_t module)
{
    inst_t *it = steps_inst(module);
    return it ? it->s.stp.mute : 0;
}
void eng_steps_row_mutes(uint32_t module, const uint32_t rows[4])
{
    inst_t *it = steps_inst(module);
    uint32_t i;
    for (i = 0; it && i < 4u; i++)
        it->s.stp.rmute[i] = rows[i];
}
int eng_steps_row_mutes_get(uint32_t module, uint32_t rows[4])
{
    inst_t *it = steps_inst(module);
    uint32_t i, any = 0;
    for (i = 0; i < 4u; i++)
        any |= rows[i] = it ? it->s.stp.rmute[i] : 0u;
    return any != 0u;
}
void eng_steps_row_mute(uint32_t module, uint32_t note, int on)
{
    inst_t *it = steps_inst(module);
    if (!it || note > 127u)
        return;
    if (on)
        it->s.stp.rmute[note >> 5] |= 1u << (note & 31u);
    else
        it->s.stp.rmute[note >> 5] &= ~(1u << (note & 31u));
}
int eng_steps_row_muted(uint32_t module, uint32_t note)
{
    inst_t *it = steps_inst(module);
    return it && note <= 127u ? (int)(it->s.stp.rmute[note >> 5] >> (note & 31u) & 1u) : 0;
}
/* A hit from the panel (live recording, REC on): the track's last note sounds at once. While the track plays it also goes into the pattern
 * at the nearest step: the one playing, or the next when more than half of this one has passed (that step is then not
 * played again when it comes up, it has just sounded). Returns the step it went into, -1 when only heard. */
int eng_steps_hit(uint32_t module, int accent, int record)
{
    inst_t *it = steps_inst(module);
    int32_t k, len, m = ENG_MICRO_KEEP, at;
    int next = 0;
    if (!it)
        return -1;
    it->s.stp.hit = accent ? 2u : 1u;
    if (!record || eng_steps_pos(module) < 0)
        return -1;
    len = steps_len(it, E.node[module].trk);
    k = it->s.stp.pos < 0 ? 0 : steps_rec_at(it, len, &m, &at, &next);   /* (QUANTIZE: D-843) */
    if (next) {
        it->s.stp.skip = (int8_t)k;
        it->s.stp.skipn = 0;                     /* (the whole step) */
    }
    {                                            /* into the step: on (C4 if it had no note), accented when ENV is held */
        int b = eng_steps_get(module, (uint32_t)k), f;
        if (b & 0x80)
            return k;
        eng_steps_set(module, (uint32_t)k, (uint32_t)b | (accent ? 3u : 1u));
        if (m != ENG_MICRO_KEEP && (f = steps_first(E.node[module].trk, (uint32_t)k)) >= 0) {   /* (its note's micro timing) */
            uint32_t note = NW_NOTE(E.trk_note[f]), tw = eng_steps_time(module, (uint32_t)k, note);
            (void)eng_steps_time_set(module, (uint32_t)k, note, tw ? ENG_TIME_RATCHET(tw) : 1u, m);
        }
    }
    return k;
}

uint32_t eng_panel_bytes(const uint8_t *p, uint32_t len, uint32_t at)
{
    uint32_t n = 5u, i;
    if (p[1] < ENG_SLIM)
        return at + ENG_PANEL_BYTES <= len ? ENG_PANEL_BYTES : 0;
    if (at + n > len || (p[at + 4u] >> ENG_PANEL_LABELS))
        return 0;
    for (i = 0; i < ENG_PANEL_LABELS; i++)
        if (p[at + 4u] >> i & 1u) {
            if (at + n >= len || !p[at + n] || p[at + n] > ENG_PANEL_LABEL)
                return 0;
            n += 1u + p[at + n];
        }
    return at + n <= len ? n : 0;
}
uint32_t eng_panel_label(const uint8_t *p, uint32_t len, uint32_t i, char *out)
{
    uint32_t at = eng_panel_at(p, len), k, n = 0;
    const uint8_t *s;
    out[0] = 0;
    if (!at || i >= ENG_PANEL_LABELS)
        return 0;
    if (p[1] < ENG_SLIM) {
        s = p + at + 4u + i * ENG_PANEL_LABEL;
        while (n < ENG_PANEL_LABEL && s[n])
            n++;
    } else {
        if (!(p[at + 4u] >> i & 1u))
            return 0;
        for (s = p + at + 5u, k = 0; k < i; k++)    /* (the labels before it, each u8 length and its characters) */
            if (p[at + 4u] >> k & 1u)
                s += 1u + s[0];
        n = *s++;
    }
    for (k = 0; k < n; k++)
        out[k] = (char)s[k];
    out[n] = 0;
    return n;
}

/* bytes of one Drum map's entry in the row names section, from its module index at p[at] (engine.h eng_names_end), 0 if
 * it runs past len or is malformed */
static uint32_t names_entry(const uint8_t *p, uint32_t len, uint32_t at)
{
    uint32_t n = 2u, r;
    if (p[1] < ENG_SLIM)
        return at + 1u + ENG_DRUM_ROWS * ENG_DRUM_NAME <= len ? 1u + ENG_DRUM_ROWS * ENG_DRUM_NAME : 0;
    if (at + n > len)
        return 0;
    for (r = 0; r < ENG_DRUM_ROWS; r++)
        if (p[at + 1u] >> r & 1u) {
            if (at + n >= len || p[at + n] > ENG_DRUM_NAME)
                return 0;
            n += 1u + p[at + n];
        }
    return at + n <= len ? n : 0;
}
uint32_t eng_names_end(const uint8_t *p, uint32_t len, uint32_t at)
{
    uint32_t n, i, e;
    if (at >= len)
        return 0;
    n = p[at++];
    for (i = 0; i < n; i++, at += e)
        if (!(e = names_entry(p, len, at)))
            return 0;
    return at;
}
/* where the Drum maps' row names section of a patch binary starts (flag bit 7), 0 none or malformed */
static uint32_t names_at(const uint8_t *p, uint32_t len)
{
    uint32_t at;
    if (len < 8u || p[1] < 33u || !(p[6] & 128u) || !(at = eng_section_at(p, len, ENG_SEC_NAMES)))
        return 0;
    return eng_names_end(p, len, at) ? at : 0;
}
int eng_drum_name(const uint8_t *p, uint32_t len, uint32_t module, uint32_t r, char *out)
{
    uint32_t at = names_at(p, len), n, i, c, k, w = ENG_DRUM_NAME;
    const uint8_t *s;
    out[0] = 0;
    if (!at || r >= ENG_DRUM_ROWS)
        return 0;
    n = p[at++];
    for (i = 0; i < n && p[at] != module; i++)
        at += names_entry(p, len, at);
    if (i == n)
        return 0;
    if (p[1] < ENG_SLIM)
        s = p + at + 1u + r * ENG_DRUM_NAME;
    else if (!(p[at + 1u] >> r & 1u))            /* (format 64: a row it does not name has its default name) */
        s = (const uint8_t *)DRUM_ROW_NAME[r];
    else {
        for (s = p + at + 2u, k = 0; k < r; k++)
            if (p[at + 1u] >> k & 1u)
                s += 1u + s[0];
        w = *s++;
    }
    for (c = 0; c < w && s[c]; c++)
        out[c] = (char)s[c];
    out[c] = 0;
    return c > 0;
}
/* the Drum maps a track plays: from its keys out, directly or through the Arpeggiator it feeds */
static eng_mset_t steps_maps(uint32_t module)
{
    eng_mset_t s = mset_none();
    uint32_t i;
    if (!steps_inst(module))
        return s;
    for (i = 0; i < E.nmod; i++)
        if (E.node[i].type == T_DRUMMAP && (E.node[i].ksrc >= 2u && key_after(E.node[i].ksrc - 2u, module)))
            s = mset_or(s, mset_one(i));
    return s;
}
int eng_steps_drummap(uint32_t module)
{
    uint32_t i;
    if (!steps_inst(module))
        return -1;
    for (i = 0; i < E.nmod; i++)
        if (E.node[i].type == T_DRUMMAP && (E.node[i].ksrc >= 2u && key_after(E.node[i].ksrc - 2u, module)))
            return (int)i;                       /* (directly, or through the Arpeggiator the track plays) */
    return -1;
}
uint32_t eng_steps_rows(uint32_t module, uint8_t *map, uint8_t *row)
{
    return drum_list(steps_maps(module), map, row);
}
int eng_drummap_note(uint32_t map, uint32_t r)
{
    if (!E.loaded || map >= E.nmod || E.node[map].type != T_DRUMMAP || r >= ENG_DRUM_ROWS)
        return -1;
    return clampi(round_q16(E.node[map].par[r]), 0, 127);
}
int eng_drummap_repeat(uint32_t map)
{
    return E.loaded && map < E.nmod && E.node[map].type == T_DRUMMAP && round_q16(E.node[map].par[DRUMMAP_P_REPEAT]) >= 1;
}
uint32_t eng_steps_note(uint32_t module, uint32_t k, uint32_t note)
{
    uint32_t i, t;
    if (!steps_inst(module))
        return 0;
    t = E.node[module].trk;
    for (i = 0; i < TRK_N(t); i++) {
        uint32_t w = E.trk_note[TRK_FIRST(t) + i];
        if (NW_AT(w) == k && NW_NOTE(w) == note)
            return w;
    }
    return 0;
}
void eng_steps_toggle(uint32_t module, uint32_t k, uint32_t note, uint32_t vel)
{
    uint32_t w[TRACK_NOTES_MAX + 1u], n, i, m, t;
    if (!steps_inst(module) || k >= TRACK_STEPS || note > 127u)
        return;
    if (!eng_steps_note(module, k, note)) {
        eng_steps_overdub(module, NW(k, 1u, note, vel < 1u ? 1u : vel > 127u ? 127u : vel, 0u));
        return;
    }
    t = E.node[module].trk;
    n = trk_copy(t, w);
    for (i = m = 0; i < n; i++)
        if (NW_AT(w[i]) != k || NW_NOTE(w[i]) != note)
            w[m++] = w[i];
    (void)trk_put(t, w, m);
}
int eng_steps_hit_note(uint32_t module, uint32_t note, int accent, int record)
{
    inst_t *it = steps_inst(module);
    int32_t k, len, m = ENG_MICRO_KEEP, at;
    int next = 0;
    if (!it || note > 127u)
        return -1;
    E.trk_last[E.node[module].trk] = (uint8_t)note;  /* (the hit plays the track's last note: this one) */
    it->s.stp.hit = accent ? 2u : 1u;
    if (!record || eng_steps_pos(module) < 0)
        return -1;
    len = steps_len(it, E.node[module].trk);
    k = it->s.stp.pos < 0 ? 0 : steps_rec_at(it, len, &m, &at, &next);   /* (QUANTIZE: D-843) */
    if (next) {
        it->s.stp.skip = (int8_t)k;
        it->s.stp.skipn = (uint8_t)(note + 1u);
    }
    eng_steps_overdub_at(module, NW((uint32_t)k, 1u, note, accent ? ACCENT_VEL : STEP_VEL, 0u), m);
    return k;
}

/* cursor entry (#139; track.ts setChord): step k's notes replaced by `n` notes one step long at `vel` (its chance, its
 * trig condition, its ratchet and micro timing kept, a tie through it cut) */
void eng_steps_chord(uint32_t module, uint32_t k, const uint8_t *notes, uint32_t n, uint32_t vel)
{
    uint32_t w[TRACK_NOTES_MAX + 1u], m, i, t, c = 0, tw = 0;
    int b, f;
    if (!steps_inst(module) || k >= TRACK_STEPS)
        return;
    b = eng_steps_get(module, k);
    t = E.node[module].trk;
    if ((f = steps_first(t, k)) >= 0) {
        if (NW_MARKED(E.trk_note[f]))
            c = ENG_COND_OF(E.trk_note[f + 1]);
        tw = eng_steps_time(module, k, NW_NOTE(E.trk_note[f]));
    }
    eng_steps_set(module, k, 0u);
    m = trk_copy(t, w);
    vel = vel < 1u ? 1u : vel > 127u ? 127u : vel;
    for (i = 0; i < n && m < TRACK_NOTES_MAX; i++) {
        uint32_t x = NW(k, 1u, notes[i] & 127u, vel, c ? ENG_NOTE_COND : (b & 1) ? ((uint32_t)b >> 2) & 31u : 0u);
        w[m++] = x;
        if (c)
            w[m++] = ENG_COND_WORD(x, c);
        if (tw)
            w[m++] = (tw & ~NW_KEY) | (x & NW_KEY);
    }
    (void)trk_put(t, w, m);
}
/* a live-recorded note laid over the track (#135 overdub): it replaces a note on the same step and key, whose ratchet it
 * keeps, and its micro timing too unless the note brings its own (micro: ENG_MICRO_KEEP none; QUANTIZE, D-843) */
void eng_steps_overdub_at(uint32_t module, uint32_t word, int32_t micro)
{
    uint32_t w[TRACK_NOTES_MAX + 2u], n, i, m = 1u, t, r = 1u;
    int keep = micro == ENG_MICRO_KEEP;
    if (!steps_inst(module) || !NW_VEL(word))
        return;
    t = E.node[module].trk;
    n = trk_copy(t, w + 2);
    w[0] = word;                                  /* (a full track keeps its first notes by step: trk_put) */
    for (i = 0; !keep && i < n; i++)
        if (ENG_IS_TIME(w[2u + i]) && !((w[2u + i] ^ word) & NW_KEY))
            r = ENG_TIME_RATCHET(w[2u + i]);
    if (!keep && (r > 1u || micro))
        w[m++] = ENG_TIME_WORD(word, r, clampi(micro, -MICRO_MAX, MICRO_MAX));
    for (i = 0; i < n; i++) {                     /* (a note keeping its mark keeps its condition) */
        uint32_t x = w[2u + i];
        if (((x ^ word) & NW_KEY) || (ENG_IS_TIME(x) ? keep : !NW_VEL(x) && NW_MARKED(word)))
            w[m++] = x;
    }
    (void)trk_put(t, w, m);
}
void eng_steps_overdub(uint32_t module, uint32_t word) { eng_steps_overdub_at(module, word, ENG_MICRO_KEEP); }
/* trig conditions (#674, engine.h): FILL held, a note's condition and setting it */
void eng_fill(int on) { fill_on = (uint8_t)(on != 0); }
int eng_fill_on(void) { return fill_on; }
uint32_t eng_steps_cond(uint32_t module, uint32_t k, uint32_t note)
{
    uint32_t i, t;
    if (!steps_inst(module))
        return 0;
    t = E.node[module].trk;
    for (i = TRK_FIRST(t); i + 1u < (uint32_t)TRK_FIRST(t) + TRK_N(t); i++)
        if (NW_AT(E.trk_note[i]) == k && NW_NOTE(E.trk_note[i]) == note && NW_MARKED(E.trk_note[i]))
            return ENG_COND_OF(E.trk_note[i + 1u]);
    return 0;
}
int eng_steps_cond_set(uint32_t module, uint32_t k, uint32_t note, uint32_t cond)
{
    uint32_t w[TRACK_NOTES_MAX + 1u], n, i, m, t, x = eng_steps_note(module, k, note);
    if (!x)
        return -1;
    t = E.node[module].trk;
    n = trk_copy(t, w);
    if (cond && !NW_MARKED(x) && n >= TRACK_NOTES_MAX)   /* (no room for its condition word) */
        return -1;
    for (i = m = 0; i < n; i++)
        if (((w[i] ^ x) & NW_KEY) || ENG_IS_TIME(w[i]))   /* (its timing word stays) */
            w[m++] = w[i];
    w[m++] = (x & ~(31u << 26)) | (cond ? ENG_NOTE_COND << 26 : 0u);   /* (its chance goes: a condition or 100 %) */
    if (cond)
        w[m++] = ENG_COND_WORD(x, cond);
    return trk_put(t, w, m) ? 0 : -1;
}
/* ratchets and micro timing (#675, #677, engine.h): a note's timing word and setting it */
uint32_t eng_steps_time(uint32_t module, uint32_t k, uint32_t note)
{
    uint32_t i, t;
    if (!steps_inst(module))
        return 0;
    t = E.node[module].trk;
    for (i = TRK_FIRST(t); i < (uint32_t)TRK_FIRST(t) + TRK_N(t); i++)
        if (ENG_IS_TIME(E.trk_note[i]) && NW_AT(E.trk_note[i]) == k && NW_NOTE(E.trk_note[i]) == note)
            return E.trk_note[i];
    return 0;
}
int eng_steps_time_set(uint32_t module, uint32_t k, uint32_t note, uint32_t ratchet, int32_t micro)
{
    uint32_t w[TRACK_NOTES_MAX + 1u], n, i, m, t, x = eng_steps_note(module, k, note), has = eng_steps_time(module, k, note) != 0;
    int on = ratchet > 1u || micro;
    if (!x)
        return -1;
    t = E.node[module].trk;
    n = trk_copy(t, w);
    if (on && !has && n >= TRACK_NOTES_MAX)       /* (no room for its timing word) */
        return -1;
    for (i = m = 0; i < n; i++)
        if (!ENG_IS_TIME(w[i]) || ((w[i] ^ x) & NW_KEY))
            w[m++] = w[i];
    if (on)
        w[m++] = ENG_TIME_WORD(x, ratchet, micro);
    return trk_put(t, w, m) ? 0 : -1;
}

/* Overload (audio.c): one part fewer in the poly group that has the most (the part with the highest number:
 * its key is let go, its instances are no longer rendered and their outputs fall silent). 0 when no group has more than
 * one part left. The count comes back with the next eng_load. Called by the audio ISR before it renders. */
int eng_shed(void)
{
    uint32_t k, best = 0, o;
    grp_t *g;
    pv_t *x;
    if (!E.loaded)
        return 0;
    for (k = 1; k <= E.ngrp; k++)
        if (E.grp[k].parts > 1u && (!best || E.grp[k].parts > E.grp[best].parts))
            best = k;
    if (!best)
        return 0;
    g = &E.grp[best];
    g->parts--;
    x = &E.pv[g->pv0 + g->parts];
    x->on = 0;
    x->gate = 0;
    if (g->rot >= g->parts)
        g->rot = 0;
    for (k = 0; k < E.nmod; k++) {              /* its copies' outputs: silence (cables out of the group sum them) */
        const node_t *nd = &E.node[k];
        if (nd->grp == best && g->parts < nd->ninst)
            for (o = 0; o < MAX_OUT; o++) {
                esig_t *b = inst_pool[nd->inst0 + g->parts].out[o];
                uint32_t i;
                if (b)
                    for (i = 0; i < ENG_BLOCK; i++)
                        b[i] = 0;
            }
    }
    return 1;
}

void eng_all_notes_off(void)
{
    uint32_t i;
    E.kdown[0] = E.kdown[1] = E.kdown[2] = E.kdown[3] = 0;
    if (E.arm_wait) {                            /* (no key is held any more: a waiting arm takes) */
        E.arm_wait = 0;
        arm_apply(E.arm_pend);
    }
    for (i = 0; i < E.narp; i++) {
        E.arp[i].n = 0;
        E.arp[i].cur = -1;
        E.arp[i].running = 0;
    }
    for (i = 0; i < E.nharm; i++)
        harm_clear(&E.harm[i]);
    for (i = 0; i <= E.ngrp; i++) {
        E.grp[i].nheld = 0;
        E.grp[i].down[0] = E.grp[i].down[1] = E.grp[i].down[2] = E.grp[i].down[3] = 0;
    }
    for (i = 0; i < ENG_NPV; i++) {
        if (E.pv[i].on)
            mpe_latch(&E.pv[i]);
        E.pv[i].on = 0;
        E.pv[i].gate = 0;
        E.pv[i].retrig = 0;
        E.pv[i].key_trig = 0;
    }
    for (i = 0; i < E.nmod; i++)
        if (E.node[i].type == T_DRUMMAP)
            dm_drop(&inst_pool[E.node[i].inst0]);
    for (i = 0; i < ENG_MAX_TRACKS; i++)
        thru_kill_at[i] = thru_head;
    thru_reserved = 0;
    if (key_memory) for (uint32_t tr = 0; tr < ENG_MAX_TRACKS; tr++) for (uint32_t w = 0; w < 4u; w++) thru_down[tr][w] = 0;
    E.thru_kill = 0xFFFFu;                       /* the keys played through the tracks end too */
}

/* ------------------------------------------------------------------ modules */

#define EF(it, name) ((it)->eff[name])

/* a constant block into an output; nothing for an unconnected one (they all share dummy_out, which nobody reads) */
static void fill(esig_t *o, int32_t v, uint32_t n)
{
    uint32_t i = 0;
    if (IS_DUMMY(o))
        return;
    for (; i + 4u <= n; i += 4u) {
        o[i] = v;
        o[i + 1u] = v;
        o[i + 2u] = v;
        o[i + 3u] = v;
    }
    for (; i < n; i++)
        o[i] = v;
}

/* the Main module: the shared keyboard's note (pitch with the bend, gate, velocity), the knobs, the clock and the controls.
 * MPE (#1404): its pitch follows the sounding note's member channel too; its at stays the master channel's aftertouch
 * (midi_input.h: the only channel aftertouch the controls take with a zone) */
static void m_fm1(const node_t *nd, inst_t *it, uint32_t n)
{
    const pv_t *x = IT_PV(nd, it);
    fill(it->out[FM1_O_PITCH], x->pitch + mulq(E.ctl[ENG_CTL_BEND], 10923, 16), n);   /* + bend x 2 semitones */
    fill(it->out[FM1_O_BEND], E.ctl[ENG_CTL_BEND], n);
    fill(it->out[FM1_O_MOD], E.ctl[ENG_CTL_MOD], n);
    fill(it->out[FM1_O_AT], E.ctl[ENG_CTL_AT], n);
    if (ENG_RARELY(E.mpe))
        fill(it->out[FM1_O_PITCH], x->pitch + mulq(E.ctl[ENG_CTL_BEND], 10923, 16) + mpe_pitch(x), n);
    fill(it->out[FM1_O_BREATH], E.ctl[ENG_CTL_BREATH], n);
    fill(it->out[FM1_O_SUSTAIN], E.ctl[ENG_CTL_SUSTAIN], n);
    fill(it->out[FM1_O_FOOT], E.ctl[ENG_CTL_FOOT], n);
    fill(it->out[FM1_O_KEYS], x->gate, n);   /* the keys for Voice allocators (modules.ts): never patched in the binary, 1 while a key is down */
    fill(it->out[FM1_O_GATE], x->gate, n);
    fill(it->out[FM1_O_VEL], x->vel, n);
    if (x->retrig)
        it->out[FM1_O_GATE][0] = 0;              /* one low sample: the envelopes of a taken-over part see a new gate */
    {
        esig_t *ck = it->out[FM1_O_CLOCK];
        uint32_t i, p = E.clk_pulse < n ? E.clk_pulse : n;
        if (!IS_DUMMY(ck)) {
            for (i = 0; i < p; i++)
                ck[i] = ENG_ONE;
            for (; i < n; i++)
                ck[i] = 0;
        }
    }
    fill(it->out[FM1_O_RUN], E.running ? ENG_ONE : 0, n);
    {
        uint32_t b, mask = panel_buttons;
        for (b = 0; b < ENG_PANEL_BUTTONS; b++)
            fill(it->out[FM1_O_FX + b], (mask >> b & 1u) ? ENG_ONE : 0, n);
    }
}

/* the Arpeggiator: its notes are run by arp_block; the keys output shows the shared keyboard's gate (modules.ts arp) */
static void m_arp(const node_t *nd, inst_t *it, uint32_t n)
{
    fill(it->out[ARP_O_KEYS], IT_PV(nd, it)->gate, n);
}

/* the Part module (modules.ts part): its part's note (with its detune / drift flaw), the part's place among the parts (index -1 .. 1, 0 with one part),
 * legato (the note began over a held one) and jump (the pitch step in octaves) */
static void m_part(const node_t *nd, inst_t *it, uint32_t n)
{
    const pv_t *x = IT_PV(nd, it);
    const grp_t *g = IT_G(nd);
    int32_t np = g->parts;
    fill(it->out[PART_O_PITCH], x->pitch + mulq(E.ctl[ENG_CTL_BEND], 10923, 16) + x->flaw, n);
    if (ENG_RARELY(E.mpe))
        fill(it->out[PART_O_PITCH], x->pitch + mulq(E.ctl[ENG_CTL_BEND], 10923, 16) + x->flaw + mpe_pitch(x), n);
    fill(it->out[PART_O_GATE], x->gate, n);
    if (x->retrig)
        it->out[PART_O_GATE][0] = 0;
    fill(it->out[PART_O_VEL], x->vel, n);
    fill(it->out[PART_O_INDEX], np > 1 ? (2 * (int32_t)IT_V(nd, it) - (np - 1)) * 65536 / (np - 1) : 0, n);   /* |.| < 2^24: 32 bits */
    fill(it->out[PART_O_LEGATO], x->legato ? ENG_ONE : 0, n);
    fill(it->out[PART_O_JUMP], x->jump, n);
    if (!IS_DUMMY(it->out[PART_O_UNISON])) fill(it->out[PART_O_UNISON], g->unison ? ENG_ONE : 0, n);
    if (!IS_DUMMY(it->out[PART_O_BEND]) || !IS_DUMMY(it->out[PART_O_PRESSURE]) || !IS_DUMMY(it->out[PART_O_TIMBRE])) {
        /* the note's bend (-1..1), pressure and timbre (0..1), Q16 (modules.ts NOTE_EXPR, engine.ts noteBend): a member
         * channel's note its channel's pitch bend and CC 74, and the higher of its channel's pressure and the master's
         * (channel aftertouch); any other note the pitch bend, the higher of channel aftertouch and its key's poly
         * aftertouch, and CC 74's rest (64) */
        int own = E.mpe && x->ch;
        int32_t press = (int32_t)((own ? mpe_press_of(x) : x->note < 128u ? E.poly_at[x->note] : 0u) * 65536u / 127u);
        fill(it->out[PART_O_BEND], own ? mpe_bend_of(x) * 8 : E.ctl[ENG_CTL_BEND], n);
        fill(it->out[PART_O_PRESSURE], press > E.ctl[ENG_CTL_AT] ? press : E.ctl[ENG_CTL_AT], n);
        fill(it->out[PART_O_TIMBRE], (int32_t)((own ? (x->on ? E.mpe_timbre[x->ch - 1u] : x->mtimbre) : 64u) * 65536u / 127u), n);
    }
    if (!IS_DUMMY(it->out[PART_O_TRIG])) {
        fill(it->out[PART_O_TRIG], 0, n);
        if (x->key_trig) it->out[PART_O_TRIG][0] = ENG_ONE;
    }
    if (!IS_DUMMY(it->out[PART_O_LOW]) || !IS_DUMMY(it->out[PART_O_HIGH])) {
        uint32_t i;
        int low = x->on, high = x->on;
        for (i = 0; i < g->parts && (low || high); i++) {
            const pv_t *other = &E.pv[g->pv0 + i];
            if (!other->on) continue;
            if (other->note < x->note) low = 0;
            if (other->note > x->note) high = 0;
        }
        if (!IS_DUMMY(it->out[PART_O_LOW])) fill(it->out[PART_O_LOW], low ? ENG_ONE : 0, n);
        if (!IS_DUMMY(it->out[PART_O_HIGH])) fill(it->out[PART_O_HIGH], high ? ENG_ONE : 0, n);
    }
}

/* Random: fixed or a walk on out, an independent draw on each rising clock edge on held. Q15 -> Q16. */
static void m_random(const node_t *nd, inst_t *it, uint32_t n)
{
    int32_t q;
    uint32_t i;
    walk_step(&it->s.rnd.w, walk_hold(EF(it, RANDOM_P_RATE)));   /* every block, so the wander does not depend on the mode */
    q = round_q16(EF(it, RANDOM_P_MODE)) ? it->s.rnd.w.y : q15(hash32(it->s.rnd.seed));
    fill(it->out[RANDOM_O_OUT], 2 * q, n);
    if (IS_DUMMY(it->out[RANDOM_O_HELD]))
        return;
    for (i = 0; i < n; i++) {
        int32_t clock = it->in[RANDOM_I_CLOCK][i];
        if (clock >= 32768 && it->s.rnd.clock < 32768) {
            it->s.rnd.held_seed = lcg(it->s.rnd.held_seed);
            it->s.rnd.held = 2 * q15(it->s.rnd.held_seed);
        }
        it->s.rnd.clock = clock;
        it->out[RANDOM_O_HELD][i] = it->s.rnd.held;
    }
}

/* The FM oscillator (pm connected with pm > 0, or feedback) runs at twice the rate: two waves per frame, the pm input
 * interpolated between frames, then a polyphase half-band decimator of four first-order allpass sections (two per path),
 * flat to 19.4 kHz, 41 dB down above 24.7 kHz (what would fold onto the passband). The same Q16 coefficients as modules.ts.
 * Feedback: fb = 1 moves the phase by pi per unit of the two-sample average of the raw wave (the DX7's level 7). */
static const int32_t HB_A[4] = {5376, 17567, 35764, 55599};

static inline int32_t allpass16(int32_t *s, int32_t a, int32_t x)      /* y = a (x - y1) + x1; s[0] = x1, s[1] = y1 */
{
    int32_t y = mulr(a, x - s[1], 16) + s[0];
    s[0] = x;
    s[1] = y;
    return y;
}

/* the stack choices (modules.ts STACKS): the intervals the copies cycle through, octaves Q16 */
static const int32_t STACK_OCT[5][3] = {{0}, {0, 65536}, {0, 38229}, {0, 65536, 103765}, {0, -65536}};
static const uint8_t STACK_N[5] = {1, 2, 2, 3, 2};

/* The oscillator's phase modulation as one signal and its index (#518, modules.ts oscPm): with only pm patched (or
 * nothing), that input and the pm index, as before; with pm2, pm3 or index patched, pm x in + pm2 x in2 + pm3 x in3 in
 * radians, times the index input when it is patched, and index 1. *idx 0: no phase modulation.
 * Reuse this lane's discarded-output buffer: no input reads it, and each FM frame consumes its sum before writing output. */
HOT const esig_t *osc_pm(const node_t *nd, inst_t *it, uint32_t n, int32_t *idx)
{
    esig_t *pm_c = IT_LANE(nd, it) ? dummy_out1 : dummy_out;
    const esig_t *pm = it->in[OSC_I_PM], *pm2 = it->in[OSC_I_PM2], *pm3 = it->in[OSC_I_PM3], *ix = it->in[OSC_I_INDEX];
    int32_t i1 = nd->conn & (1u << OSC_I_PM) ? EF(it, OSC_P_PM) : 0, i2, i3;
    uint32_t i;
    *idx = i1;
    if (!(nd->conn & ((1u << OSC_I_PM2) | (1u << OSC_I_PM3) | (1u << OSC_I_INDEX))))
        return pm;
    i2 = nd->conn & (1u << OSC_I_PM2) ? EF(it, OSC_P_PM2) : 0;
    i3 = nd->conn & (1u << OSC_I_PM3) ? EF(it, OSC_P_PM3) : 0;
    if (i1 <= 0 && i2 <= 0 && i3 <= 0) {
        *idx = 0;
        return pm;
    }
    for (i = 0; i < n; i++)
        pm_c[i] = mul16(i1, pm[i]) + mul16(i2, pm2[i]) + mul16(i3, pm3[i]);
    if (nd->conn & (1u << OSC_I_INDEX))
        for (i = 0; i < n; i++)
            pm_c[i] = mul16(pm_c[i], ix[i]);
    *idx = ENG_ONE;
    return pm_c;
}

/* Where a rising edge on sync restarts every copy's phase (#691): the `phase` parameter, degrees Q16 -> u32 turns
 * (x 2^16 / 360, as m_lfo's); 0, the cycle's start. */
static inline uint32_t osc_ph0(const inst_t *it)
{
    return (uint32_t)(((uint64_t)(uint32_t)EF(it, OSC_P_PHASE) * 11930465u) >> 16);
}

/* The plain oscillator with the analog shape (#673): any copy count, the sync input, a loop per wave. */
static __attribute__((noinline)) void osc_ana(const node_t *nd, inst_t *it, uint32_t n, int32_t kind, int32_t base, int32_t lvl,
                                              int32_t nu, const int32_t *doct, const int32_t *wq, const ana_t *a)
{
    const esig_t *pitch = it->in[OSC_I_PITCH], *sync = it->in[OSC_I_SYNC];
    esig_t *out = it->out[OSC_O_OUT];
    uint32_t ph[5], dts[5], (*rc)[2] = it->s.osc.rc, i;
    inc_ramp_t rp[5];
    int32_t s1 = it->s.osc.s1, j, synced = (nd->conn & (1u << OSC_I_SYNC)) != 0;
    uint32_t ph0 = osc_ph0(it);
    ph[0] = it->s.osc.phase;
    for (j = 1; j < nu; j++)
        ph[j] = it->s.osc.ph[j - 1];
    const ana_t A = *a;
#define ANA_SAW(p, d, r) ana_saw(p, d, A, r)
#define ANA_TRI(p, d, r) ((void)(r), ana_tri(p, A))
#define ANA_SHARK(p, d, r) ((ana_tri(p, A) + ana_saw(p, d, A, r)) >> 1)
#define ANA_REV(p, d, r) (-ana_saw(p, d, A, r))
#define ANA_SQR(p, d, r) wave_square(p, d, A.pw, r)
#define ANA_SYNC                                                                        \
            if (synced) {                       /* a rising edge on sync restarts the phases */ \
                int rst = sync[i] >= 32768 && s1 < 32768;                               \
                s1 = sync[i];                                                           \
                if (rst)                                                                \
                    for (j = 0; j < nu; j++)                                            \
                        ph[j] = ph0;                                                    \
            }
#define ANA_ONE(W)                                                                      \
        {                                                                               \
            uint32_t p0 = ph[0], *r0 = rc[0];                                           \
            inc_ramp_t r1;                                                              \
            if (synced) {                                                               \
                INC_LOOP(r1, base + doct[0]) {                                          \
                    int rst = sync[i] >= 32768 && s1 < 32768;                           \
                    s1 = sync[i];                                                       \
                    if (rst)                                                            \
                        p0 = ph0;                                                       \
                    p0 += dt_;                                                          \
                    out[i] = mul16(W(p0, dt_, r0), lvl);                                \
                }                                                                       \
            } else {                                                                    \
                INC_LOOP(r1, base + doct[0]) {                                          \
                    p0 += dt_;                                                          \
                    out[i] = mul16(W(p0, dt_, r0), lvl);                                \
                }                                                                       \
            }                                                                           \
            ph[0] = p0;                                                                 \
        }
#define ANA_UNI(W)                                                                      \
        for (j = 0; j < nu; j++)                                                        \
            inc_start(rp + j, pitch, base + doct[j]);                                   \
        for (i = 0; i < n;) {                                                           \
            uint32_t e = INC_END(i);                                                    \
            for (j = 0; j < nu; j++)                                                    \
                dts[j] = inc_span(rp + j, pitch, base + doct[j], INC_TO(e));            \
            for (; i < e; i++) {                                                        \
                int32_t y = 0;                                                          \
                ANA_SYNC                                                                \
                for (j = 0; j < nu; j++) {                                              \
                    ph[j] += dts[j];                                                    \
                    y += mul16(W(ph[j], dts[j], rc[j]), wq[j]);                         \
                    dts[j] += (uint32_t)rp[j].d;                                        \
                }                                                                       \
                out[i] = mul16(y, lvl);                                                 \
            }                                                                           \
        }
    if (nu == 1) {
        switch (kind) {
        case 1: ANA_ONE(ANA_TRI) break;
        case 2: ANA_ONE(ANA_SAW) break;
        case 4: ANA_ONE(ANA_SHARK) break;
        case 5: ANA_ONE(ANA_REV) break;
        default: ANA_ONE(ANA_SQR) break;
        }
    } else {
        switch (kind) {
        case 1: ANA_UNI(ANA_TRI) break;
        case 4: ANA_UNI(ANA_SHARK) break;
        case 2: ANA_UNI(ANA_SAW) break;
        case 5: ANA_UNI(ANA_REV) break;
        default: ANA_UNI(ANA_SQR) break;
        }
    }
#undef ANA_SAW
#undef ANA_TRI
#undef ANA_SHARK
#undef ANA_REV
#undef ANA_SQR
#undef ANA_SYNC
#undef ANA_ONE
#undef ANA_UNI
    if (!synced)
        s1 = n ? sync[n - 1] : s1;                          /* (the unconnected sync input reads 0) */
    it->s.osc.phase = ph[0];
    for (j = 1; j < nu; j++)
        it->s.osc.ph[j - 1] = ph[j];
    it->s.osc.s1 = s1;
}

/* m_osc with the analog shape (#673): the same setup (copies, blend, stack; the FM path's interpolation and decimator),
 * then osc_ana, or the FM path with ana_wave. Apart from m_osc so that analog 0 runs m_osc's loops as they were. */
static void m_osc(const node_t *nd, inst_t *it, uint32_t n);
static __attribute__((noinline)) void m_osc_ana(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *pitch = it->in[OSC_I_PITCH], *pm, *sync = it->in[OSC_I_SYNC];
    esig_t *out = it->out[OSC_O_OUT];
    int32_t pw_q = clampi(EF(it, OSC_P_PW), 3277, 62259), amt = EF(it, OSC_P_ANALOG);
    int32_t base = EF(it, OSC_P_COARSE) / 12 + EF(it, OSC_P_FINE) / 1200;
    int32_t kind = round_q16(EF(it, OSC_P_WAVE)), lvl = EF(it, OSC_P_LEVEL), fb = EF(it, OSC_P_FB);
    int32_t idx, y1, y2, pm1, xb, *ap = it->s.osc.ap, s1, j;
    uint32_t phase, i, *frc = it->s.osc.rc[0];
    inc_ramp_t rpf;
    ana_t a;
    if (kind == 0) {                                                       /* the sine has no analog shape */
        m_osc(nd, it, n);
        return;
    }
    if (amt > ENG_ONE)
        amt = ENG_ONE;
    pm = osc_pm(nd, it, n, &idx);
    if (idx <= 0 && fb <= 0) {                                             /* the plain oscillator (m_osc's setup) */
        int32_t ks = clampi(round_q16(EF(it, OSC_P_STACK)), 0, 4), nst = STACK_N[ks];
        int32_t nu = clampi(round_q16(EF(it, OSC_P_UNISON)), 1, 5), det = EF(it, OSC_P_DETUNE), doct[5], wq[5];
        if (nu < nst)
            nu = nst;
        for (j = 0; j < nu; j++)
            doct[j] = (nu > 1 ? (int32_t)(((int64_t)det * (2 * j - (nu - 1))) / ((int64_t)(nu - 1) * 1200)) : 0)
                      + STACK_OCT[ks][j % nst];
        if (nu <= 2) {
            wq[0] = wq[1] = ENG_ONE / nu;
        } else {
            int32_t b = clampi(EF(it, OSC_P_BLEND), 0, ENG_ONE), w[5], sum = 0;
            for (j = 0; j < nu; j++) {
                int centre = nu & 1 ? j == (nu - 1) / 2 : (j == nu / 2 - 1 || j == nu / 2);
                w[j] = centre ? ENG_ONE - b : b;
                sum += w[j];
            }
            for (j = 0; j < nu; j++)
                wq[j] = (int32_t)(((int64_t)w[j] << 16) / sum);
        }
        ana_init(&a, amt, it->s.osc.tol, ANALOG_DIP_SAMPLES_Q16, pw_q);
        osc_ana(nd, it, n, kind, base, lvl, nu, doct, wq, &a);
        it->s.osc.y1 = it->s.osc.y2 = it->s.osc.pm1 = it->s.osc.xb = 0;
        for (i = 0; i < 8; i++)
            ap[i] = 0;
        return;
    }
    ana_init(&a, amt, it->s.osc.tol, 2u * ANALOG_DIP_SAMPLES_Q16, pw_q);   /* at the doubled rate: the dip twice the samples */
    phase = it->s.osc.phase;
    s1 = it->s.osc.s1;
    y1 = it->s.osc.y1;
    y2 = it->s.osc.y2;
    pm1 = it->s.osc.pm1;
    xb = it->s.osc.xb;
    /* No feedback or sync: choose the analog waveform once per block, retaining both FM sub-samples and decimator. */
    if (fb == 0 && !(nd->conn & (1u << OSC_I_SYNC))) {
#define ANA_FM(Y)                                                                       \
        INC_LOOP(rpf, base) {                                                           \
            uint32_t dt = dt_ >> 1, ph;                                                 \
            int32_t pm_now = pm[i], pm_mid = (pm1 + pm_now) >> 1, p0, p1;               \
            pm1 = pm_now;                                                              \
            phase += dt;                                                               \
            ph = phase + (uint32_t)(((int64_t)mul16(idx, pm_mid) * TURN_PER_RAD) >> 16); \
            y2 = (Y);                                                                  \
            phase += dt;                                                               \
            ph = phase + (uint32_t)(((int64_t)mul16(idx, pm_now) * TURN_PER_RAD) >> 16); \
            y1 = (Y);                                                                  \
            p0 = allpass16(ap + 4, HB_A[2], allpass16(ap, HB_A[0], y2));                 \
            p1 = allpass16(ap + 6, HB_A[3], allpass16(ap + 2, HB_A[1], xb));             \
            xb = y1;                                                                   \
            out[i] = mul16((p0 + p1) >> 1, lvl);                                        \
        }
        switch (kind) {
        case 1: ANA_FM(ana_tri(ph, a)) break;
        case 2: ANA_FM(ana_saw(ph, dt, a, frc)) break;
        case 4: ANA_FM((ana_tri(ph, a) + ana_saw(ph, dt, a, frc)) >> 1) break;
        case 5: ANA_FM(-ana_saw(ph, dt, a, frc)) break;
        default: ANA_FM(wave_square(ph, dt, a.pw, frc)) break;
        }
#undef ANA_FM
        s1 = n ? sync[n - 1] : s1;
        n = 0;
    }
    INC_LOOP(rpf, base) {                                                  /* m_osc's FM path, ana_wave for wave */
        uint32_t dt = dt_ >> 1, sub;
        int32_t pm_now = idx > 0 ? pm[i] : 0, pm_mid = (pm1 + pm_now) >> 1, ya = 0;
        if (sync[i] >= 32768 && s1 < 32768)
            phase = osc_ph0(it);
        s1 = sync[i];
        pm1 = pm_now;
        for (sub = 0; sub < 2; sub++) {
            uint32_t ph;
            int32_t y;
            phase += dt;
            ph = phase + (uint32_t)(((int64_t)mul16(idx, sub ? pm_now : pm_mid) * TURN_PER_RAD) >> 16)
                       + (uint32_t)((int64_t)mul16(fb, (y1 + y2) >> 1) << 15);
            y = ana_wave(kind, ph, dt, a, frc);
            y2 = y1;
            y1 = y;
            if (sub) {
                int32_t p0 = allpass16(ap + 4, HB_A[2], allpass16(ap, HB_A[0], ya));
                int32_t p1 = allpass16(ap + 6, HB_A[3], allpass16(ap + 2, HB_A[1], xb));
                xb = y;
                out[i] = mul16((p0 + p1) >> 1, lvl);
            } else
                ya = y;
        }
    }
    it->s.osc.phase = phase;
    it->s.osc.s1 = s1;
    it->s.osc.y1 = y1;
    it->s.osc.y2 = y2;
    it->s.osc.pm1 = pm1;
    it->s.osc.xb = xb;
}

static void m_osc(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *pitch = it->in[OSC_I_PITCH], *pm, *sync = it->in[OSC_I_SYNC];
    esig_t *out = it->out[OSC_O_OUT];
    int32_t pw_q = clampi(EF(it, OSC_P_PW), 3277, 62259);                  /* 0.05 .. 0.95 */
    uint32_t pw = (uint32_t)pw_q << 16, phase = it->s.osc.phase, i;
    int32_t base = EF(it, OSC_P_COARSE) / 12 + EF(it, OSC_P_FINE) / 1200;
    int32_t kind = round_q16(EF(it, OSC_P_WAVE)), lvl = EF(it, OSC_P_LEVEL), fb = EF(it, OSC_P_FB);
    int32_t idx;
    int32_t y1, y2, pm1, xb, *ap = it->s.osc.ap, s1 = it->s.osc.s1;
    uint32_t ph0 = osc_ph0(it);                                            /* where sync restarts the phases (#691) */
    uint32_t dt_fm = 0;
    inc_ramp_t rpf;
    pm = osc_pm(nd, it, n, &idx);
    if (idx <= 0 && fb <= 0) {                                             /* the plain oscillator: one wave per frame */
        int32_t ks = clampi(round_q16(EF(it, OSC_P_STACK)), 0, 4), nst = STACK_N[ks];
        int32_t nu = clampi(round_q16(EF(it, OSC_P_UNISON)), 1, 5), det = EF(it, OSC_P_DETUNE), doct[5], wq[5], j;
        uint32_t *ph = it->s.osc.ph;
        if (nu < nst)                                                      /* stack: at least one copy per interval */
            nu = nst;
        for (j = 0; j < nu; j++)                                           /* unison voice j: -detune .. +detune cents, in octaves, + its stack interval */
            doct[j] = (nu > 1 ? (int32_t)(((int64_t)det * (2 * j - (nu - 1))) / ((int64_t)(nu - 1) * 1200)) : 0)
                      + STACK_OCT[ks][j % nst];
        if (nu <= 2) {                                                     /* blend (modules.ts blendWeights): centre 1 - b, sides b, normalised */
            wq[0] = wq[1] = ENG_ONE / nu;
        } else {
            int32_t b = clampi(EF(it, OSC_P_BLEND), 0, ENG_ONE), w[5], sum = 0;
            for (j = 0; j < nu; j++) {
                int centre = nu & 1 ? j == (nu - 1) / 2 : (j == nu / 2 - 1 || j == nu / 2);
                w[j] = centre ? ENG_ONE - b : b;
                sum += w[j];
            }
            for (j = 0; j < nu; j++)
                wq[j] = (int32_t)(((int64_t)w[j] << 16) / sum);
        }
        uint32_t dts[5], (*rc)[2] = it->s.osc.rc;
        if (nu == 1) {                                                      /* one phase: the wave picked once a block */
            uint32_t *r = rc[0];
            int32_t d0 = base + doct[0];
            inc_ramp_t r1;
#define OSC_PLAIN(Y)                                                                    \
            INC_LOOP(r1, d0) {                                                          \
                uint32_t dt = dt_;                                                      \
                phase += dt;                                                            \
                out[i] = mul16((Y), lvl);                                               \
            }
#define OSC_SYNC(Y)                                                                     \
            INC_LOOP(r1, d0) {                                                          \
                uint32_t dt = dt_;                                                      \
                int rst = sync[i] >= 32768 && s1 < 32768;                               \
                s1 = sync[i];                                                           \
                if (rst)                                                                \
                    phase = ph0;                                                        \
                phase += dt;                                                            \
                out[i] = mul16((Y), lvl);                                               \
            }
            if (!(nd->conn & (1u << OSC_I_SYNC))) {
                switch (kind) {
                case 0: OSC_PLAIN(sin_turn(phase)) break;
                case 1: OSC_PLAIN(wave_tri(phase)) break;
                case 2: OSC_PLAIN(wave_saw(phase, dt, r)) break;
                case 4: OSC_PLAIN(wave_shark(phase, dt, r)) break;
                case 5: OSC_PLAIN(-wave_saw(phase, dt, r)) break;
                default: OSC_PLAIN(wave_square(phase, dt, pw, r)) break;
                }
                s1 = n ? sync[n - 1] : s1;                                  /* (the unconnected sync input reads 0) */
            } else {
                switch (kind) {
                case 0: OSC_SYNC(sin_turn(phase)) break;
                case 1: OSC_SYNC(wave_tri(phase)) break;
                case 2: OSC_SYNC(wave_saw(phase, dt, r)) break;
                case 4: OSC_SYNC(wave_shark(phase, dt, r)) break;
                case 5: OSC_SYNC(-wave_saw(phase, dt, r)) break;
                default: OSC_SYNC(wave_square(phase, dt, pw, r)) break;
                }
            }
#undef OSC_PLAIN
#undef OSC_SYNC
            n = 0;                                                          /* skips the general loop below */
        }
        if (n) {                                                            /* unison / stack: the wave picked once a block, phases in locals */
            uint32_t lph[4];
            inc_ramp_t rp[5];
            int32_t lastp, mv;
            for (j = 0; j < nu; j++)
                inc_start(rp + j, pitch, base + doct[j]);
            for (j = 0; j < 4; j++)
                lph[j] = ph[j];
#define OSC_SIN(p, d, r) sin_turn(p)
#define OSC_TRI(p, d, r) wave_tri(p)
#define OSC_SAW(p, d, r) wave_saw(p, d, r)
#define OSC_SQR(p, d, r) wave_square(p, d, pw, r)
#define OSC_SHARK(p, d, r) wave_shark(p, d, r)
#define OSC_REVERSE(p, d, r) (-wave_saw(p, d, r))
#define OSC_UNI(W)                                                                      \
            for (i = 0, lastp = pitch[0], mv = 1; i < n;) {                             \
                uint32_t e_ = INC_END(i);                                               \
                int32_t moved = pitch[INC_TO(e_)] != lastp;                             \
                if (mv | moved) {       /* each copy's span (as INC_LOOP); a still pitch keeps them */ \
                    for (j = 0; j < nu; j++)                                            \
                        dts[j] = inc_span(rp + j, pitch, base + doct[j], INC_TO(e_));   \
                    lastp = pitch[INC_TO(e_)];                                          \
                }                                                                       \
                mv = moved;                                                             \
              for (; i < e_; i++) {                                                     \
                int rst = sync[i] >= 32768 && s1 < 32768;   /* a rising edge on sync restarts the phases */ \
                int32_t y;                                                              \
                s1 = sync[i];                                                         \
                if (rst) {                                                              \
                    phase = ph0;                                                        \
                    for (j = 1; j < nu; j++)                                            \
                        lph[j - 1] = ph0;                                               \
                }                                                                       \
                phase += dts[0];                                                        \
                y = mul16(W(phase, dts[0], rc[0]), wq[0]);                              \
                for (j = 1; j < nu; j++) {                                              \
                    lph[j - 1] += dts[j];                                               \
                    y += mul16(W(lph[j - 1], dts[j], rc[j]), wq[j]);                    \
                }                                                                       \
                out[i] = mul16(y, lvl);                                                 \
                if (mv)                                     /* (a pitch that moves) */  \
                    for (j = 0; j < nu; j++)                                            \
                        dts[j] += (uint32_t)rp[j].d;                                    \
              }                                                                         \
            }
            switch (kind) {
            case 0: OSC_UNI(OSC_SIN) break;
            case 1: OSC_UNI(OSC_TRI) break;
            case 2: OSC_UNI(OSC_SAW) break;
            case 4: OSC_UNI(OSC_SHARK) break;
            case 5: OSC_UNI(OSC_REVERSE) break;
            default: OSC_UNI(OSC_SQR) break;
            }
#undef OSC_UNI
#undef OSC_SIN
#undef OSC_TRI
#undef OSC_SAW
#undef OSC_SQR
#undef OSC_SHARK
#undef OSC_REVERSE
            for (j = 0; j < 4; j++)
                ph[j] = lph[j];
        }
        it->s.osc.phase = phase;
        it->s.osc.s1 = s1;
        it->s.osc.y1 = it->s.osc.y2 = it->s.osc.pm1 = it->s.osc.xb = 0;
        for (i = 0; i < 8; i++)
            ap[i] = 0;
        return;
    }
    y1 = it->s.osc.y1;
    y2 = it->s.osc.y2;
    pm1 = it->s.osc.pm1;
    xb = it->s.osc.xb;
    /* The common FM operator is a sine with no feedback or sync. Its two sub-samples need no waveform dispatch,
     * feedback multiplies or sub-sample loop. Keep the same phase, interpolation and decimator state as the general path. */
    if (kind == 0 && fb == 0 && !(nd->conn & (1u << OSC_I_SYNC))) {
        INC_LOOP(rpf, base) {
            int32_t pm_now = pm[i], pm_mid = (pm1 + pm_now) >> 1, p0, p1;
            dt_fm = dt_ >> 1;
            pm1 = pm_now;
            phase += dt_fm;
            y2 = sin_turn(phase + (uint32_t)(((int64_t)mul16(idx, pm_mid) * TURN_PER_RAD) >> 16));
            phase += dt_fm;
            y1 = sin_turn(phase + (uint32_t)(((int64_t)mul16(idx, pm_now) * TURN_PER_RAD) >> 16));
            p0 = allpass16(ap + 4, HB_A[2], allpass16(ap, HB_A[0], y2));
            p1 = allpass16(ap + 6, HB_A[3], allpass16(ap + 2, HB_A[1], xb));
            xb = y1;
            out[i] = mul16((p0 + p1) >> 1, lvl);
        }
        s1 = n ? sync[n - 1] : s1;
        n = 0;
    }
    uint32_t *frc = it->s.osc.rc[0];                  /* blep_pos's cache, kept across blocks */
    INC_LOOP(rpf, base) {
        uint32_t dt = dt_ >> 1, sub;
        int32_t pm_now = idx > 0 ? pm[i] : 0, pm_mid = (pm1 + pm_now) >> 1, ya = 0;
        if (sync[i] >= 32768 && s1 < 32768)
            phase = ph0;
        s1 = sync[i];
        pm1 = pm_now;
        for (sub = 0; sub < 2; sub++) {
            uint32_t ph;
            int32_t y;
            phase += dt;
            ph = phase + (uint32_t)(((int64_t)mul16(idx, sub ? pm_now : pm_mid) * TURN_PER_RAD) >> 16)
                       + (uint32_t)((int64_t)mul16(fb, (y1 + y2) >> 1) << 15);   /* fb: Q16 of pi = half a turn */
            y = wave(kind, ph, dt, pw, frc);
            y2 = y1;
            y1 = y;
            if (sub) {        /* path 0 takes the even sub-sample, path 1 the odd one of the previous frame (the z^-1) */
                int32_t p0 = allpass16(ap + 4, HB_A[2], allpass16(ap, HB_A[0], ya));
                int32_t p1 = allpass16(ap + 6, HB_A[3], allpass16(ap + 2, HB_A[1], xb));
                xb = y;
                out[i] = mul16((p0 + p1) >> 1, lvl);
            } else
                ya = y;
        }
    }
    it->s.osc.phase = phase;
    it->s.osc.s1 = s1;
    it->s.osc.y1 = y1;
    it->s.osc.y2 = y2;
    it->s.osc.pm1 = pm1;
    it->s.osc.xb = xb;
}

static void lfo_cycle(inst_t *it)
{
    it->s.lfo.from = it->s.lfo.last;             /* the random wave glides on from where it is */
    it->s.lfo.seed = it->s.lfo.seed * 1664525u + 1013904223u;
    it->s.lfo.held = (int32_t)(it->s.lfo.seed >> 15) - ENG_ONE;
}

/* the random wave (LFO_RANDOM, #518): from its start to the new value along 3x^2 - 2x^3 over the cycle (modules.ts
 * lfoSmooth), x the phase's top 16 bits; it notes the value in `last` */
#define LFO_RANDOM 5
static inline int32_t lfo_smooth(inst_t *it, uint32_t phase)
{
    uint32_t x = phase >> 16, x2 = (uint32_t)(((uint64_t)x * x) >> 16);
    int32_t s = (int32_t)(((uint64_t)x2 * (196608u - 2u * x)) >> 16);
    return it->s.lfo.last = it->s.lfo.from + mul16(it->s.lfo.held - it->s.lfo.from, s);
}

/* the square and sample & hold waves step: they stay per sample, so a clock or gate taken from them keeps its edges
 * (#806 ramps only the smooth waves) */
#define LFO_STEPS(kind) ((kind) == 3 || (kind) == 4)
/* the free-running LFO (no sync, nothing in clk / reset): the wave picked once a block. A smooth wave is read at the end
 * of each stretch of ENG_CTL samples and ramped to (#806; the saw's poly-BLEP spans the stretch). A function of its own:
 * inside m_lfo the branch around it came out longer than 16 KB in the JieLi build, a form of `if ((R & #h) == #i) goto`
 * that fm1-emu (7ca5b96) does not decode yet (docs/ARCHITECTURE.md "Estimated CPU load"). off: the start phase, added
 * where the wave is read (u32 turns); depth comes negated for a backward wave. */
static void __attribute__((noinline)) lfo_free(inst_t *it, esig_t *out, uint32_t dt, int32_t kind, int32_t depth, uint32_t off, uint32_t n)
{
    uint32_t phase = it->s.lfo.phase, since = it->s.lfo.since + n, i, j, lrc[4] = {0};
    int32_t wl = it->s.lfo.wl, w;
    if (!it->s.lfo.wok) {                        /* the first block: the ramp starts where the wave does (no poly-BLEP) */
        it->s.lfo.wok = 1;
        wl = mul16(kind == 0 ? sin_turn(phase + off) : kind == 1 ? wave_tri(phase + off) : kind == 2 ? wave_saw(phase + off, 0, lrc) : it->s.lfo.last, depth);
    }
    if (LFO_STEPS(kind)) {                       /* (a loop for each, as before: a choice inside one slowed the square) */
#define LFO_STEP_LOOP(Y)                                                                \
        for (i = 0; i < n; i++) {                                                       \
            uint32_t prev = phase;                                                      \
            phase += dt;                                                                \
            if (phase < prev)                                                           \
                lfo_cycle(it);                                                          \
            out[i] = mul16((Y), depth);                                                 \
        }
        if (kind == 4)
            LFO_STEP_LOOP(it->s.lfo.held)
        else
            LFO_STEP_LOOP(wave_square(phase + off, dt, 0x80000000u, lrc))
#undef LFO_STEP_LOOP
        wl = n ? out[n - 1u] : wl;
    } else
        for (i = 0; i < n; i += j) {
            uint32_t prev = phase, dj;
            j = n - i < ENG_CTL ? n - i : ENG_CTL;
            dj = dt * j;
            phase += dj;
            if (phase < prev)
                lfo_cycle(it);
            w = kind == 0 ? sin_turn(phase + off) : kind == 1 ? wave_tri(phase + off) : kind == 2 ? wave_saw(phase + off, dj, lrc) : lfo_smooth(it, phase);
            w = mul16(w, depth);
            ctl_ramp16(out + i, wl, w, j);
            wl = w;
        }
    it->s.lfo.wl = wl;
    it->s.lfo.since = since < ENG_SR ? since : ENG_SR;   /* as m_lfo's loop counts it, the clock and reset inputs low */
    it->s.lfo.clk_hi = 0;
    it->s.lfo.rst_hi = 0;
    it->s.lfo.phase = phase;
}

/* free: rate in Hz times the range (slow / 25, fast x 2). sync: one cycle per note length (DELAY_DIV_NUM / DELAY_DIV_DEN,
 * as the delay) times the speed (LFO_MULT_NUM / LFO_MULT_DEN) that snaps to clk (24 ppqn) every `snap` ticks, where a
 * whole number (`cycles`) of cycles ends on a tick; it runs at the measured clock speed in between and at bpm when there
 * is no clock (modules.ts lfoSyncCycle). per8 = 8 x ticks per cycle, a whole number. phase: where a cycle starts on the
 * wave; dir back: the wave backward, read as -w(phase - off) (the triangle as it is). */
static int32_t lfo_wave(int32_t kind, uint32_t phase, uint32_t dt, uint32_t duty, uint32_t rise, uint32_t fall, uint32_t *rc)
{
    if (kind == 3 && (!duty || duty == 65536u))
        return duty ? ENG_ONE : -ENG_ONE;
    if (kind != 1 || duty == 32768u)
        return wave(kind, phase, dt, duty == 65536u ? 0xFFFFFFFFu : duty << 16, rc);
    if (!duty)
        return -wave_saw(phase, dt, rc);
    if (duty == 65536u)
        return wave_saw(phase, dt, rc);
    if (phase < duty << 16)
        return (int32_t)(((uint64_t)phase * rise) >> 31) - ENG_ONE;
    return ENG_ONE - (int32_t)(((uint64_t)(phase - (duty << 16)) * fall) >> 31);
}

static void m_lfo(const node_t *nd, inst_t *it, uint32_t n)
{
    esig_t *out = it->out[0];
    esig_t *pulse = it->out[LFO_O_PULSE];
    const esig_t *clk = it->in[LFO_I_CLK], *rst = it->in[LFO_I_RESET];
    uint32_t rate = (uint32_t)EF(it, LFO_P_RATE), dtfree, phase = it->s.lfo.phase, i, dt;
    int32_t kind = round_q16(EF(it, LFO_P_WAVE)), depth = EF(it, LFO_P_DEPTH);
    int sync = EF(it, LFO_P_SYNC) >= 32768, back = EF(it, LFO_P_DIR) >= 32768;
    int32_t div = clampi((EF(it, LFO_P_DIV) + 32768) >> 16, 0, DELAY_NDIV - 1), bpm = EF(it, LFO_P_BPM);
    int tempo = sync && round_q16(bpm) <= LFO_TEMPO;   /* TEMPO (#956): the engine's clock is the clk input, at its tick length */
    int32_t mi = clampi((EF(it, LFO_P_MULT) + 32768) >> 16, 0, LFO_NMULT - 1), range = clampi((EF(it, LFO_P_RANGE) + 32768) >> 16, 0, LFO_NRANGE - 1);
    uint32_t num = (uint32_t)DELAY_DIV_NUM[div] * LFO_MULT_NUM[mi], den = (uint32_t)DELAY_DIV_DEN[div] * LFO_MULT_DEN[mi];
    uint32_t per8 = 192u * num / den, g = per8 & 7u ? (per8 & 3u ? (per8 & 1u ? 1u : 2u) : 4u) : 8u;   /* g = gcd(per8, 8) */
    uint32_t snap = per8 / g, cycles = 8u / g, dtbpm = 0, lrc[4] = {0}, off = 0, dtlive = 0;
    int32_t ilive = 0;                           /* the clock interval dtlive is for (0: none yet; live needs one above 0) */
    uint32_t duty = 32768u;
    if (nd->conn & (1u << LFO_I_SHAPE)) {
        int64_t sum = 0;
        for (i = 0; i < n; i++) sum += it->in[LFO_I_SHAPE][i];
        duty = (uint32_t)clampi(block_mean(sum, n), 0, ENG_ONE);
    }
    if (EF(it, LFO_P_PHASE))                     /* degrees Q16 -> u32 turns (x 2^16 / 360) */
        off = (uint32_t)(((uint64_t)(uint32_t)EF(it, LFO_P_PHASE) * 11930465u) >> 16);
    if (back) {
        off = 0u - off;
        duty = 65536u - duty;
        if (kind != 1)
            depth = -depth;
    }
    /* Reciprocal slopes once per block, within two Q16 steps of the exact per-sample division. */
    uint32_t rise = duty && duty != 32768u ? 0xFFFFFFFFu / duty : 0;
    uint32_t fall = duty != 65536u && duty != 32768u ? 0xFFFFFFFFu / (65536u - duty) : 0;
    if (range == 3)
        rate = (uint32_t)EF(it, LFO_P_WIDE);
    dtfree = range == 1 ? (uint32_t)(((uint64_t)rate << 16) / (25u * ENG_SR)) : range == 2 ? hz_turns(rate) << 1 : hz_turns(rate);
    if (bpm < 65536)
        bpm = 65536;
    if (sync)                                    /* (a 64-bit division: only when it is used) */
        dtbpm = (uint32_t)(((uint64_t)(uint32_t)bpm * den << 16) / ((uint64_t)60u * num * ENG_SR));
    if (!sync && duty == 32768u && IS_DUMMY(pulse) && !(nd->conn & ((1u << LFO_I_CLK) | (1u << LFO_I_RESET)))) {
        lfo_free(it, out, dtfree, kind, depth, off, n);
        return;
    }
    if (!it->s.lfo.wok) {                        /* the first block: the ramp starts where the wave does (as lfo_free) */
        it->s.lfo.wok = 1;
        it->s.lfo.wl = mul16(kind == LFO_RANDOM ? it->s.lfo.last : lfo_wave(kind, phase + off, 0, duty, rise, fall, lrc), depth);
    }
    for (i = 0; i < n; i++) {
        uint32_t prev = phase;
        int32_t w;
        int c = tempo ? (int32_t)i == E.tick_at : clk[i] >= 32768, r = rst[i] >= 32768, live;
        if (it->s.lfo.since < ENG_SR)
            it->s.lfo.since++;
        if (c && !it->s.lfo.clk_hi) {
            int32_t d8 = (int32_t)(it->s.lfo.since << 8);
            if (it->s.lfo.since >= ENG_SR / 2)
                it->s.lfo.interval = 0;
            else
                it->s.lfo.interval = it->s.lfo.interval > 0 ? it->s.lfo.interval + (d8 - it->s.lfo.interval) / 8 : d8;
            it->s.lfo.since = 0;
            if (sync && (it->s.lfo.ticks = (uint16_t)(it->s.lfo.ticks + (tempo ? (uint32_t)E.tick_n : 1u))) >= snap) {
                it->s.lfo.ticks = tempo ? (uint16_t)(it->s.lfo.ticks % snap) : 0;   /* (MIDI clock ticks can come several to a sample) */
                it->s.lfo.wraps = 0;
                phase = prev = 0;
                lfo_cycle(it);
            }
        }
        it->s.lfo.clk_hi = (uint8_t)c;
        if (r && !it->s.lfo.rst_hi) {
            phase = prev = 0;
            it->s.lfo.ticks = 0;
            it->s.lfo.wraps = 0;
            lfo_cycle(it);
        }
        it->s.lfo.rst_hi = (uint8_t)r;
        live = sync && (tempo || (it->s.lfo.interval > 0 && it->s.lfo.since < ENG_SR / 2));
        if (tempo)
            it->s.lfo.interval = E.tick_len << 8;
        if (live && it->s.lfo.interval != ilive) {   /* (the 64-bit division only when the clock's interval moved) */
            ilive = it->s.lfo.interval;
            dtlive = (uint32_t)((1ull << 43) / ((uint64_t)per8 * (uint32_t)ilive));
        }
        dt = !sync ? dtfree : live ? dtlive : dtbpm;
        phase += dt;
        if (phase < prev) {
            if (live && it->s.lfo.wraps + 1u >= cycles)
                phase = 0xFFFFFFFFu;        /* wait for the clock's next snap */
            else {
                if (live)
                    it->s.lfo.wraps++;
                lfo_cycle(it);              /* a new cycle: sample & hold takes a new random value */
            }
        }
        if (LFO_STEPS(kind))
            out[i] = mul16(kind == 4 ? it->s.lfo.held : lfo_wave(kind, phase + off, dt, duty, rise, fall, lrc), depth);
        else if ((i & (ENG_CTL - 1u)) == ENG_CTL - 1u || i + 1u == n) {   /* a stretch's end (#806): the wave, the ramp to it */
            uint32_t j = (i & (ENG_CTL - 1u)) + 1u;
            w = kind == LFO_RANDOM ? lfo_smooth(it, phase) : lfo_wave(kind, phase + off, dt * j, duty, rise, fall, lrc);
            w = mul16(w, depth);
            ctl_ramp16(out + i + 1u - j, it->s.lfo.wl, w, j);
            it->s.lfo.wl = w;
        }
        if (!IS_DUMMY(pulse)) {
            int32_t pw = !duty ? -ENG_ONE : duty == 65536u ? ENG_ONE : wave_square(phase + off, dt, duty << 16, lrc + 2);
            pulse[i] = mul16(pw, back ? -EF(it, LFO_P_DEPTH) : EF(it, LFO_P_DEPTH));
        }
    }
    if (LFO_STEPS(kind) && n)
        it->s.lfo.wl = out[n - 1u];              /* (once: a store each sample slowed the loop on the rig) */
    it->s.lfo.phase = phase;
    (void)nd;
}

/* white noise through a one-pole with c = 2^(-5 color): color 0 is c = 1, the plain noise bit for bit. y is Q24. */
static void m_noise(const node_t *nd, inst_t *it, uint32_t n)
{
    esig_t *out = it->out[0];
    uint32_t seed = it->s.noise.seed, i;
    int32_t lvl = EF(it, NOISE_P_LEVEL), y = it->s.noise.y;
    int32_t k = (int32_t)exp2_q16((16 << 16) - 5 * EF(it, NOISE_P_COLOR));
    for (i = 0; i < n; i++) {
        seed = seed * 1664525u + 1013904223u;
        y += mulq(k, (((int32_t)(seed >> 15) - ENG_ONE) << 8) - y, 16);
        out[i] = mul16((y + 128) >> 8, lvl);
    }
    it->s.noise.seed = seed;
    it->s.noise.y = y;
}

static void m_ratio(const node_t *nd, inst_t *it, uint32_t n)
{
    (void)nd;
    int32_t ratio = clampi(round_q16(EF(it, RATIO_P_RATIO)), 0, 63);
    int32_t detune = clampi(round_q16(EF(it, RATIO_P_DETUNE)), 0, 6);
    fill(it->out[0], RATIO_OCT[ratio] + RATIO_DETUNE_OCT[detune], n);
}

static void m_const(const node_t *nd, inst_t *it, uint32_t n) { fill(it->out[0], EF(it, 0), n); }

static void m_scale(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *in = it->in[SCALE_I_IN];
    esig_t *out = it->out[0];
    int32_t g = EF(it, SCALE_P_GAIN), o = EF(it, SCALE_P_OFFSET);
    uint32_t i;
    if (!g || in == zero_buf) {
        fill(out, o, n);
    } else if (g == ENG_ONE) {
        UNROLL4
        for (i = 0; i < n; i++)
            out[i] = in[i] + o;
    } else {
        UNROLL4
        for (i = 0; i < n; i++)
            out[i] = mul16(in[i], g) + o;
    }
}

static int32_t env_rate(int32_t t_q16);
static int32_t env_rate_n(uint32_t n);

/* lin glide's step for a time (Q16 s): one unit per that time, Q24 per sample (control-rate float, D-1111: the division
 * only past one sample, never by zero) */
static int32_t glide_step(int32_t t)
{
    float den = (float)t * ((float)ENG_SR / 65536.0f);                     /* samples */
    return den > 1.0f ? (int32_t)(16777216.0f / den) : 1 << 24;
}

/* a one-pole glide: 99 % of a step in `time` (the envelope's rate curve, Q30 per sample). The state is Q24 (+-128):
 * in Q16 the step k * (in - y) would round to nothing while still 1 % short of the target, which a pitch can hear.
 * `fall` above 0 (#669): a falling input moves at that time instead (modules.ts glide). */
static void m_glide(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *in = it->in[GLIDE_I_IN];
    esig_t *out = it->out[0];
    int32_t k = env_rate(EF(it, GLIDE_P_TIME)), y = it->s.gld.y, fall = EF(it, GLIDE_P_FALL);
    uint32_t i;
    if (round_q16(EF(it, GLIDE_P_CURVE)) == 1) {   /* lin: one unit per `time`, Q24 per sample (modules.ts glide) */
        int32_t step = glide_step(EF(it, GLIDE_P_TIME)), down = fall > 0 ? glide_step(fall) : step;
        for (i = 0; i < n; i++) {
            int32_t d = (clampi(in[i], -(1 << 23), (1 << 23) - 1) << 8) - y;
            y += d > step ? step : d < -down ? -down : d;
            out[i] = (y + 128) >> 8;
        }
        it->s.gld.y = y;
        return;
    }
    /* exp, rising at `time`, falling at `fall` (or `time`). #806: a stretch whose input holds goes at once: a settled
     * glide (no step would move it) fills its level, as it would per sample; a moving one ramps to where ENG_CTL steps
     * take it. A moving input runs per sample. */
    int32_t kd = fall > 0 ? env_rate(fall) : k, kq = -1, kdq = -1;
    for (i = 0; i < n;) {
        int32_t d;
        if (!(i & (ENG_CTL - 1u)) && i + ENG_CTL <= n) {
            const esig_t x0 = in[i];
            uint32_t j = 1;
            while (j < ENG_CTL && in[i + j] == x0)
                j++;
            if (j == ENG_CTL) {
                d = (clampi(x0, -(1 << 23), (1 << 23) - 1) << 8) - y;
                if (!mulq(d >= 0 ? k : kd, d, 30)) {
                    const int32_t o = (y + 128) >> 8;
                    for (j = 0; j < ENG_CTL; j++)
                        out[i + j] = o;
                } else {
                    int32_t y1, st;
                    if (d >= 0 && kq < 0)
                        kq = ctl_rate(k);
                    if (d < 0 && kdq < 0)
                        kdq = ctl_rate(kd);
                    y1 = y + mulq(d >= 0 ? kq : kdq, d, 30);
                    st = (int32_t)(((int64_t)y1 - y) >> ENG_CTL_LOG2);
                    for (j = 0; j + 1u < ENG_CTL; j++) {
                        y += st;
                        out[i + j] = (y + 128) >> 8;
                    }
                    y = y1;
                    out[i + ENG_CTL - 1u] = (y + 128) >> 8;
                }
                i += ENG_CTL;
                continue;
            }
        }
        d = (clampi(in[i], -(1 << 23), (1 << 23) - 1) << 8) - y;
        y += mulq(d >= 0 ? k : kd, d, 30);
        out[i] = (y + 128) >> 8;
        i++;
    }
    it->s.gld.y = y;
}

/* waveshaper: drive, then a cubic soft clip (1.5 x - x^3 / 2 up to the knee at 1), a hard clip or a triangle fold */
/* 2x oversampling around a nonlinearity (modules.ts os2): the oscillator's half-band as an interpolator (os_up0 = the
 * even sub-sample, os_up1 = the odd one; ap[0..7]) and as the decimator (os_down; ap[8..15], *xb = the odd sub-sample of
 * the previous frame, as in m_osc) */
static inline int32_t os_up0(int32_t *ap, int32_t x) { return allpass16(ap + 4, HB_A[2], allpass16(ap, HB_A[0], x)); }
static inline int32_t os_up1(int32_t *ap, int32_t x) { return allpass16(ap + 6, HB_A[3], allpass16(ap + 2, HB_A[1], x)); }
static inline int32_t os_down(int32_t *ap, int32_t *xb, int32_t y0, int32_t y1)
{
    int32_t p0 = os_up0(ap, y0), p1 = os_up1(ap, *xb);
    *xb = y1;
    return (p0 + p1) >> 1;
}

/* the shaper's curve of a driven sample x (up to +-32): a cubic soft clip, a hard clip or a triangle fold, the peak at 1 */
static inline int32_t shape_curve(int32_t x, int32_t mode)
{
    int32_t y;
    if (mode == 1)
        y = clampi(x, -ENG_ONE, ENG_ONE);
    else if (mode == 2) {
        int32_t t = (x + ENG_ONE) & (4 * ENG_ONE - 1);                      /* 0 .. 4: a triangle of period 4 */
        y = t < 2 * ENG_ONE ? t - ENG_ONE : 3 * ENG_ONE - t;
    } else if (x >= ENG_ONE)
        y = ENG_ONE;
    else if (x <= -ENG_ONE)
        y = -ENG_ONE;
    else {
        int32_t x3 = mul16(mul16(x, x), x);
        y = x + (x >> 1) - (x3 >> 1);
    }
    return y;
}

/* the whole transfer: sym offsets the driven sample, then the curve runs stages (1..4) times with a gain of 2 between them */
static inline int32_t shape_chain(int32_t x, int32_t mode, int32_t sym, int32_t stages)
{
    int32_t y = shape_curve(x + sym, mode), k;
    for (k = 1; k < stages; k++)
        y = shape_curve(y << 1, mode);
    return y;
}

static void shape_run(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *in = it->in[SHAPE_I_IN];
    esig_t *out = it->out[0];
    int32_t drive = EF(it, SHAPE_P_DRIVE), mode = round_q16(EF(it, SHAPE_P_MODE)), lvl = EF(it, SHAPE_P_LEVEL);
    int32_t sym = EF(it, SHAPE_P_SYM), stages = clampi(round_q16(EF(it, SHAPE_P_STAGES)), 1, 4);
    int os = EF(it, SHAPE_P_OS) >= 32768, *ap = it->s.shp.ap;
    uint32_t i;
    /* Select the common native-rate transfers once per block; dormant oversampler state is untouched. */
    if (!os && mode == 2 && stages == 2) {
        for (i = 0; i < n; i++) {
            int32_t x = mul16(in[i], drive);
            int32_t y = shape_chain(x, 2, sym, 2);
            out[i] = mul16(y, lvl);
        }
        return;
    }
    if (!os && mode == 2 && stages == 1) {
        for (i = 0; i < n; i++) {
            int32_t x = mul16(in[i], drive);
            int32_t y = shape_curve(x + sym, 2);
            out[i] = mul16(y, lvl);
        }
        return;
    }
    if (!os && mode == 0 && stages == 1) {
        for (i = 0; i < n; i++) {
            int32_t x = mul16(in[i], drive);
            int32_t y = shape_curve(x + sym, 0);
            out[i] = mul16(y, lvl);
        }
        return;
    }
    for (i = 0; i < n; i++) {
        int32_t x = mul16(in[i], drive), y;
        if (os)
            y = os_down(ap + 8, &it->s.shp.xb, shape_chain(os_up0(ap, x), mode, sym, stages),
                        shape_chain(os_up1(ap, x), mode, sym, stages));
        else
            y = shape_chain(x, mode, sym, stages);
        out[i] = mul16(y, lvl);
    }
}

/* The Waveshaper's DC filter (dc, #1469; modules.ts shape): y = x - x1 + (1 - a) y, a one-pole high pass at 5 Hz. The
 * input (held to +-SHAPE_DC_LIM_Q16) is differenced exactly, so a constant input adds nothing; the output y is kept in
 * Q28 (its magnitude stays within twice the input's: 2^30 at most) and a y is taken off it rounded to nearest, so the
 * state has no bias and decays to within 2^31 / a of zero (0.17 of a Q16 step), where it stands still: the output, y
 * rounded to Q16, is then exactly 0. No limit cycle: with a constant input the state only shrinks or stands. */
#define SHAPE_DC_SHIFT 12
static void m_shape(const node_t *nd, inst_t *it, uint32_t n)
{
    esig_t *out = it->out[0];
    int32_t dx, dy;
    uint32_t i;
    shape_run(nd, it, n);
    if (EF(it, SHAPE_P_DC) < 32768)
        return;
    dx = it->s.shp.dx;
    dy = it->s.shp.dy;
    for (i = 0; i < n; i++) {
        int32_t x = clampi(out[i], -SHAPE_DC_LIM_Q16, SHAPE_DC_LIM_Q16);
        dy += (int32_t)((uint32_t)(x - dx) << SHAPE_DC_SHIFT) - mulr(dy, SHAPE_DC_A_Q32, 32);
        dx = x;
        out[i] = (dy + (1 << (SHAPE_DC_SHIFT - 1))) >> SHAPE_DC_SHIFT;
    }
    it->s.shp.dx = dx;
    it->s.shp.dy = dy;
}

/* 1 - exp(-4.6 / samples) in Q30, samples in Q8 (at least 1) */
static int32_t env_rate_q8(uint64_t tsr)
{
    uint64_t y;
    if (tsr < 256u)
        tsr = 256u;
    y = 1264438371942ull / tsr;                                       /* 4.6 in Q30 / samples */
    if (y < (1ull << 26)) {                                           /* series: y - y^2/2 + y^3/6 - y^4/24 */
        /* y < 2^26, so y2 < 2^22, y3 < 2^18, y4 < 2^14, all >= 0: 32-bit divisions, the same quotients as 64-bit ones */
        uint32_t y2 = (uint32_t)((y * y) >> 30), y3 = (uint32_t)(((uint64_t)y2 * y) >> 30), y4 = (uint32_t)(((uint64_t)y3 * y) >> 30);
        return (int32_t)((uint32_t)y - y2 / 2u + y3 / 6u - y4 / 24u);
    } else {                                                          /* exp(-y) = 2^(-y log2 e) */
        uint64_t z = (y * 1549082005ull) >> 30;                       /* Q30 */
        uint32_t n = (uint32_t)(z >> 30), f = (uint32_t)z & 0x3FFFFFFFu, i = f >> 22, r = (f >> 14) & 255u;
        uint32_t e31 = EXPN_T[i] - (uint32_t)(((uint64_t)(EXPN_T[i] - EXPN_T[i + 1u]) * r) >> 8);
        uint32_t e30 = n >= 31u ? 0u : e31 >> (n + 1u);
        return (int32_t)(1u << 30) - (int32_t)e30;
    }
}

/* 1 - exp(-4.6 / max(t * sr, 1)) in Q30, t in seconds Q16 */
static int32_t env_rate(int32_t t_q16) { return env_rate_q8(((uint64_t)(uint32_t)t_q16 * ENG_SR) >> 8); }
/* the same for a segment of n whole samples */
static int32_t env_rate_n(uint32_t n) { return env_rate_q8((uint64_t)n << 8); }

static void m_adsr(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *gate = it->in[ADSR_I_GATE], *hold = it->in[ADSR_I_HOLD];
    esig_t *out = it->out[0];
    int32_t pa = EF(it, ADSR_P_A), pd = EF(it, ADSR_P_D), pr = EF(it, ADSR_P_ADS) >= 32768 ? pd : EF(it, ADSR_P_R); /* ads: the
                                                                     * release at the decay's time (the SEM, D-745) */
    int32_t ainc, ad, ar, adk, ark, sus = EF(it, ADSR_P_S) << 14, v = it->s.adsr.v;
    if (EF(it, ADSR_P_LONG) >= 32768) {          /* long: decay and release x 2.4 (modules.ts ADSR_LONG) */
        pd = (int32_t)(((int64_t)pd * ADSR_LONG_Q16) >> 16);
        pr = (int32_t)(((int64_t)pr * ADSR_LONG_Q16) >> 16);
    }
    uint8_t stage = it->s.adsr.stage, prev = it->s.adsr.prev;
    uint32_t i;
    if (!(it->s.adsr.ok & 1u) || it->s.adsr.ka != pa) {
        uint64_t asr = ((uint64_t)(uint32_t)pa * ENG_SR) >> 8;
        if (asr < 256u)
            asr = 256u;
        it->s.adsr.ainc = (int32_t)((1ull << 38) / asr);
        it->s.adsr.ka = pa;
    }
    if (!(it->s.adsr.ok & 2u) || it->s.adsr.kd != pd) {
        it->s.adsr.ad = env_rate(pd);
        it->s.adsr.kd = pd;
    }
    if (!(it->s.adsr.ok & 4u) || it->s.adsr.kr != pr) {
        it->s.adsr.ar = env_rate(pr);
        it->s.adsr.kr = pr;
    }
    it->s.adsr.ok = 7u;
    ainc = it->s.adsr.ainc;
    ad = it->s.adsr.ad;
    ar = it->s.adsr.ar;
    adk = ark = -1;                              /* (their stretch rates: worked out when first used) */
    for (i = 0; i < n; i++) {
        uint8_t g = gate[i] > 32768 ? 1 : 0;
        if (g && !prev)
            stage = 1;
        /* Hold defers release but preserves gate edges for a reused voice's next attack. */
        else if (!g && stage && stage != 4 && hold[i] <= 32768)
            stage = 4;
        prev = g;
        /* Each stage runs on until it ends or the next sample's gate (or hold) would change it, without the per-sample
         * edge checks (#781). ADSR_KEEP(j): sample j changes nothing in an attack, decay or sustain. */
#define ADSR_KEEP(j) ((gate[j] > 32768) == g && (g || hold[j] > 32768))
        switch (stage) {
        case 0: {                                 /* resting: until the gate rises */
            const int32_t o = v >> 14;
            out[i] = o;
            while (i + 1u < n && (gate[i + 1u] > 32768) == g)
                out[++i] = o;
            break;
        }
        case 1:
            for (;;) {
                v += ainc;
                if (v >= (1 << 30)) {
                    v = 1 << 30;
                    stage = 2;
                    out[i] = v >> 14;
                    break;
                }
                out[i] = v >> 14;
                if (i + 1u >= n || !ADSR_KEEP(i + 1u))
                    break;
                i++;
            }
            break;
        case 2:
            for (;;) {
                int32_t d;
                if (!(i & (ENG_CTL - 1u)) && i + ENG_CTL <= n) {   /* #806: a stretch at once, when no edge comes inside
                                                                     * it and the decay goes on past its end */
                    if (ctl_keeps(gate + i, g) && (g || ctl_keeps(hold + i, 1u))) {
                        int32_t v1;
                        if (adk < 0)
                            adk = ctl_rate(ad);
                        v1 = v + mulq(sus - v, adk, 30);
                        d = sus - v1;
                        if ((d < 0 ? -d : d) >= 107374) {
                            ctl_ramp30(out + i, v, v1);
                            v = v1;
                            i += ENG_CTL - 1u;
                            if (i + 1u >= n || !ADSR_KEEP(i + 1u))
                                break;
                            i++;
                            continue;
                        }
                    }
                }
                v += mulq(sus - v, ad, 30);
                d = sus - v;
                out[i] = v >> 14;
                if ((d < 0 ? -d : d) < 107374) {
                    stage = 3;
                    break;
                }
                if (i + 1u >= n || !ADSR_KEEP(i + 1u))
                    break;
                i++;
            }
            break;
        case 3: {                                 /* sustaining */
            const int32_t o = sus >> 14;
            v = sus;
            out[i] = o;
            while (i + 1u < n && ADSR_KEEP(i + 1u))
                out[++i] = o;
            break;
        }
        case 4:                                   /* (at least one step: past about 11 s the product rounds to 0 above the end level) */
            for (;;) {
                int32_t dv;
                if (!(i & (ENG_CTL - 1u)) && i + ENG_CTL <= n) {   /* #806: as the decay; and at least a step a sample */
                    if (ctl_keeps(gate + i, g)) {
                        if (ark < 0)
                            ark = ctl_rate(ar);
                        dv = mulq(v, ark, 30);
                        if (dv >= (int32_t)ENG_CTL && v - dv >= 107374) {
                            ctl_ramp30(out + i, v, v - dv);
                            v -= dv;
                            i += ENG_CTL - 1u;
                            if (i + 1u >= n || (gate[i + 1u] > 32768) != g)
                                break;
                            i++;
                            continue;
                        }
                    }
                }
                dv = mulq(v, ar, 30);
                v -= dv > 0 ? dv : 1;
                if (v < 107374) {
                    v = 0;
                    stage = 0;
                    out[i] = 0;
                    break;
                }
                out[i] = v >> 14;
                if (i + 1u >= n || (gate[i + 1u] > 32768) != g)
                    break;
                i++;
            }
            break;
        }
#undef ADSR_KEEP
    }
    it->s.adsr.v = v;
    it->s.adsr.stage = stage;
    it->s.adsr.prev = prev;
}

/* Original rate controls, with native pedal hold and unbent key pitch for key-rate scaling. */
static void m_rateenv(const node_t *nd, inst_t *it, uint32_t n)
{
    rate_env_t *s = &it->s.rateenv;
    uint32_t ar = (uint32_t)((EF(it, RATEENV_P_AR) + 32768) >> 16) * 2u;
    uint32_t d1r = (uint32_t)((EF(it, RATEENV_P_D1R) + 32768) >> 16) * 2u;
    uint32_t d2r = (uint32_t)((EF(it, RATEENV_P_D2R) + 32768) >> 16) * 2u;
    uint32_t rr = (uint32_t)((EF(it, RATEENV_P_RR) + 32768) >> 16) * 4u + 2u;
    uint32_t scaling = (uint32_t)((EF(it, RATEENV_P_KRS) + 32768) >> 16);
    uint32_t level = 15u - (uint32_t)((EF(it, RATEENV_P_D1L) + 32768) >> 16);
    uint32_t target = (level == 15u ? 31u : level) * 32u, i;
    for (i = 0; i < n; i++) {
        int32_t note = (int32_t)(((int64_t)it->in[RATEENV_I_PITCH][i] * 12 + 60 * 65536 + 32768) >> 16);
        uint32_t key = (uint32_t)clampi(note < 13 ? 0 : (note - 13) / 3, 0, 31);
        rate_env_sample(s, ENG_SR * 192u, it->in[RATEENV_I_GATE][i] > 32768,
                        it->in[RATEENV_I_HOLD][i] > 32768, ar, d1r, target, d2r, rr, key >> (3u - scaling));
        it->out[0][i] = s->stage && s->att < 1023 ? (esig_t)((EXPN_T[(s->att & 63) * 4] >> 15) >> (s->att >> 6)) : 0;
    }
}

static void m_vca(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *in = it->in[VCA_I_IN], *cv = it->in[VCA_I_CV];
    esig_t *out = it->out[0];
    int32_t g = EF(it, VCA_P_GAIN);
    uint32_t i;
    (void)nd; /* an unplugged cv reads the zero buffer: a VCA with no control is closed */
    if (!g || in == zero_buf || cv == zero_buf) {
        fill(out, 0, n);
    } else if (g == ENG_ONE) {
        UNROLL4
        for (i = 0; i < n; i++)
            out[i] = mul16(in[i], cv[i]);
    } else {
        UNROLL4
        for (i = 0; i < n; i++)
            out[i] = mul16(mul16(in[i], cv[i]), g);
    }
}

/* #969 (D-1109): a ring with no input ends at exactly zero.
 * The Multimode filter, the Ladder and the Formant filter hold their states and compute in single-precision float
 * (D-1112), in steps of the Q16 signal. Float rounding neither holds a ring up nor cuts it short while it is above the
 * output's step; below it a ring would end in the subnormal range, held there by rounding to nearest. So at the end of a
 * block whose input is all zero, states that are all under RING_END are set to exactly zero. Their outputs are cut toward
 * zero to a whole step, as the Resonator's (m_modal). */
#define RING_END (1.0f / 256.0f)    /* a float state's end: 1/256 of the output's step, -144 dBFS */

/* is there a ring to end: are the ns float states all under RING_END, and not all zero already? */
static int ring_endf(const float *s, uint32_t ns)
{
    uint32_t i, any = 0;
    for (i = 0; i < ns; i++) {
        if (s[i] >= RING_END || s[i] <= -RING_END)
            return 0;
        any |= s[i] != 0.0f;
    }
    return (int)any;
}

/* is the block's input all zero? (asked only once the states are under RING_END: an audio input is non-zero at its first
 * sample nearly always, one compare; a silent one costs about 2 cycles a sample, in fours) */
static int ring_quiet(const esig_t *in, uint32_t n)
{
    uint32_t i;
    if (in == zero_buf)
        return 1;
    for (i = 0; i + 4u <= n; i += 4u)
        if (in[i] | in[i + 1u] | in[i + 2u] | in[i + 3u])
            return 0;
    for (; i < n; i++)
        if (in[i])
            return 0;
    return 1;
}

/* a stage's coefficients in float (D-1112) for the warped cutoff g and the damping k: a1 = 1 / (1 + g (g + k)), a2 = g a1,
 * a3 = g a2. 1 + g (g + k) is at least 1 - k^2 / 4: above 0.99 at the lowest k (-0.16, the self-oscillation at res 1),
 * so the division never meets 0 (D-1114) */
typedef struct {
    float a1, a2, a3;
} svf_f_t;

HOT void svf_stagef(svf_f_t *c, float g, float k)
{
    c->a1 = 1.0f / (1.0f + g * (g + k));
    c->a2 = g * c->a1;
    c->a3 = g * c->a2;
}

/* the warped cutoff g = tan(pi fc / sr) for a cutoff given as a phase increment (cutoff / sr in u32 turns) */
static int32_t svf_g(uint32_t rinc)
{
    uint32_t i, fr;
    int32_t t0, t1;
    if (rinc > DT_MAX)
        rinc = DT_MAX;
    i = rinc >> 22;
    fr = (rinc >> 6) & 0xFFFFu;
    t0 = TAN_T[i];
    t1 = TAN_T[i + 1u];
    return t0 + (int32_t)(((int64_t)(t1 - t0) * fr) >> 16);
}

#define FLT_K2 1.41421356f   /* stage 2's k: sqrt(2) (Q 0.7), the resonance comes from stage 1 only */

/* svf_g as a float */
static float svf_gf(uint32_t rinc) { return (float)svf_g(rinc) * (1.0f / 16777216.0f); }

/* Two stages: stage 1 (12 dB) gives lp12, bp, hp (and notch, peak, allpass, and hp6 = hp + 2 bp, a resonant 6 dB high
 * pass, from the same values, only when a cable leaves them); stage 2 filters lp12 again (lp24); mix fades lp24 -> hp by morph.
 * Single-precision float inside the module (D-1112): the states and the signals in steps of Q16 (the input's Q16 value),
 * the states held to +-1024 (FLT_LIM), the outputs cut toward zero to a whole step; the coefficients from the integer
 * cutoff (svf_g), worked out in float. Key tracking moves the cutoff by the voice pitch (octaves, C4 = as set), like the
 * host engine, once per block. */
#define FLT_LIM 67108864.0f   /* 1024 in steps of Q16 */

static int32_t filter_over(const inst_t *it)   /* how far res is past FILTER_OSC_FROM with osc on, Q16 (0: off) */
{
    int32_t res = EF(it, FILTER_P_RES);
    return EF(it, FILTER_P_OSC) >= 32768 && res > FILTER_OSC_FROM_Q16 ? res - FILTER_OSC_FROM_Q16 : 0;
}

/* the damping the drive adds (#670, modules.ts filterDriveLoss) for a = drive r |bp| (held to FILTER_DRIVE_TOP):
 * 1 - sat(a) / a, that is a^2 / 6.75 below the knee and 1 - 1 / a above it (a >= 1.5 there: no division by 0) */
HOT float filter_drive_loss(float a)
{
    if (a >= (float)FILTER_DRIVE_KNEE_Q20 * (1.0f / 1048576.0f))
        return 1.0f - 1.0f / a;
    return a * a * (1.0f / 6.75f);
}

/* osc, drv: constants at each call (m_filter), so the ordinary filter carries none of the self-oscillation's or the
 * drive's work. drv (#670, drive above 0 and res above 0): the damping grows by r (1 - sat(a) / a), a = drive r |bp|,
 * so stage 1 is solved per sample, as with osc. */
HOT void filter_run(const node_t *nd, inst_t *it, uint32_t n, int osc, int drv)
{
    const esig_t *in = it->in[FILTER_I_IN], *cv = it->in[FILTER_I_CV], *mo = it->in[FILTER_I_MORPH];
    /* self-oscillation (osc on, res past FILTER_OSC_FROM; modules.ts): the damping falls below 0 near the top and grows
     * with the band-pass state squared (held to +-FILTER_OSC_CLIP), so stage 1 is solved per sample there */
    float over = osc ? (float)filter_over(it) * (1.0f / 65536.0f) : 0.0f;
    float r = (float)EF(it, FILTER_P_RES) * (1.98f / 65536.0f);                              /* r = 1.98 res */
    float k = 2.0f - r - over * ((float)FILTER_OSC_K_Q24 * (1.0f / 16777216.0f));           /* the damping (2 - r - the fall) */
    float gam = over * ((float)FILTER_OSC_GAIN_Q24 * (1.0f / 16777216.0f)) * (1.0f / 4294967296.0f);   /* per step^2 */
    float dr = drv ? (float)EF(it, FILTER_P_DRIVE) * r * (1.0f / 4294967296.0f) : 0.0f;    /* drive r, per step */
    float ic1 = it->s.flt.ic1, ic2 = it->s.flt.ic2, jc1 = it->s.flt.jc1, jc2 = it->s.flt.jc2, gc = 0.0f, ke = k;
    float mf = (float)clampi(EF(it, FILTER_P_MORPH), 0, 65536) * (1.0f / 65536.0f);
    int32_t cvamt = EF(it, FILTER_P_CVAMT), morph = EF(it, FILTER_P_MORPH), lcv = 0;
    int32_t tr = EF(it, FILTER_P_TRACK) >= 32768 ? IT_PV(nd, it)->pitch : 0;
    uint32_t base = hz_turns((uint32_t)EF(it, FILTER_P_CUTOFF)), i;
    svf_f_t c, d;
    int fixed = !cvamt || !(nd->conn & (1u << FILTER_I_CV));   /* zero depth: changing CV cannot move the coefficients */
    int msig = nd->conn & (1u << FILTER_I_MORPH);
    int ext = !IS_DUMMY(it->out[FILTER_O_NOTCH]) || !IS_DUMMY(it->out[FILTER_O_PEAK]) ||
              !IS_DUMMY(it->out[FILTER_O_AP]) || !IS_DUMMY(it->out[FILTER_O_HP6]);
    int st2 = !IS_DUMMY(it->out[FILTER_O_LP24]) || !IS_DUMMY(it->out[FILTER_O_MIX]);
    uint32_t used = 0;
    for (i = 0; i < FILTER_NOUT; i++)
        if (!IS_DUMMY(it->out[i]))
            used |= 1u << i;
    int lp_only = used == (1u << FILTER_O_LP12);
    int hp6_only = used == (1u << FILTER_O_HP6);
    esig_t *single = lp_only ? it->out[FILTER_O_LP12] : it->out[FILTER_O_HP6];
    if (tr)
        base = exp2_scale(base, tr);
    if (osc && ic1 == 0.0f && ic2 == 0.0f)
        ic1 = (float)FILTER_OSC_SEED_Q20 * (1.0f / 16.0f);   /* a filter at rest: a small kick starts the oscillation */
    if (fixed) {
        gc = svf_gf(base);
        if (!osc && !drv)
            svf_stagef(&c, gc, k);
        if (st2)
            svf_stagef(&d, gc, FLT_K2);
    }
    /* Fixed linear MIX-only routing needs both stages, but no dummy-port stores or per-sample routing checks. */
    if (!osc && !drv && fixed && !msig && used == (1u << FILTER_O_MIX)) {
        esig_t *out = it->out[FILTER_O_MIX];
        for (i = 0; i < n; i++) {
            float v0 = (float)in[i], v3 = v0 - ic2;
            float v1 = c.a1 * ic1 + c.a2 * v3;
            float v2 = ic2 + c.a2 * ic1 + c.a3 * v3;
            float h, w3, w1, w2;
            ic1 = clampf(2.0f * v1 - ic1, FLT_LIM);
            ic2 = clampf(2.0f * v2 - ic2, FLT_LIM);
            h = v0 - k * v1 - v2;
            w3 = v2 - jc2;
            w1 = d.a1 * jc1 + d.a2 * w3;
            w2 = jc2 + d.a2 * jc1 + d.a3 * w3;
            jc1 = clampf(2.0f * w1 - jc1, FLT_LIM);
            jc2 = clampf(2.0f * w2 - jc2, FLT_LIM);
            out[i] = (int32_t)(w2 + (h - w2) * mf);
        }
    } else
        for (i = 0; i < n; i++) {
            float v0 = (float)in[i], v3, v1, v2, w3, w1, w2, h, kv1;
            /* the coefficients only when the cv moves (the same values again), at most every 4th sample of the block
             * (#787: the cutoff follows the cv in steps of 4 samples, modules.ts the same) */
            if (!fixed && (i & 3u) == 0 && (i == 0 || cv[i] != lcv)) {
                lcv = cv[i];
                gc = svf_gf(exp2_scale(base, mul16(lcv, cvamt)));
                if (!osc && !drv)                    /* (with osc or drive stage 1 is solved again below, every sample) */
                    svf_stagef(&c, gc, k);
                if (st2)
                    svf_stagef(&d, gc, FLT_K2);
            }
            if (osc) {                               /* the damping k + gam b^2 */
                float b = clampf(ic1, (float)FILTER_OSC_CLIP_Q20 * (1.0f / 16.0f));
                ke = k + gam * b * b;
            }
            if (drv) {                               /* plus r (1 - sat(a) / a), a = drive r |bp| */
                float a = dr * (ic1 < 0.0f ? -ic1 : ic1), top = (float)FILTER_DRIVE_TOP_Q20 * (1.0f / 1048576.0f);
                ke = (osc ? ke : k) + r * filter_drive_loss(a > top ? top : a);
            }
            if (osc || drv)
                svf_stagef(&c, gc, ke);
            v3 = v0 - ic2;
            v1 = c.a1 * ic1 + c.a2 * v3;
            v2 = ic2 + c.a2 * ic1 + c.a3 * v3;
            ic1 = clampf(2.0f * v1 - ic1, FLT_LIM);
            ic2 = clampf(2.0f * v2 - ic2, FLT_LIM);
            kv1 = h = 0.0f;
            if (!lp_only) {
                kv1 = v1 * (osc || drv ? ke : k);
                h = v0 - kv1 - v2;
            }
            /* One connected LP12 or HP6 output needs no stores to the unused ports. */
            if (lp_only)
                single[i] = (int32_t)v2;
            else if (hp6_only)
                single[i] = (int32_t)(h + 2.0f * v1);
            else {
                it->out[FILTER_O_LP12][i] = (int32_t)v2;
                it->out[FILTER_O_BP][i] = (int32_t)v1;
                it->out[FILTER_O_HP][i] = (int32_t)h;
            }
            if (st2) {
                w3 = v2 - jc2;
                w1 = d.a1 * jc1 + d.a2 * w3;
                w2 = jc2 + d.a2 * jc1 + d.a3 * w3;
                jc1 = clampf(2.0f * w1 - jc1, FLT_LIM);
                jc2 = clampf(2.0f * w2 - jc2, FLT_LIM);
                if (msig)
                    mf = (float)clampi(morph + mo[i], 0, 65536) * (1.0f / 65536.0f);
                it->out[FILTER_O_LP24][i] = (int32_t)w2;
                it->out[FILTER_O_MIX][i] = (int32_t)(w2 + (h - w2) * mf);
            }
            if (ext && !hp6_only) {                  /* notch = in - k bp, peak = lp12 - hp, allpass = in - 2 k bp, hp6 */
                it->out[FILTER_O_NOTCH][i] = (int32_t)(v0 - kv1);
                it->out[FILTER_O_PEAK][i] = (int32_t)(v2 - h);
                it->out[FILTER_O_AP][i] = (int32_t)(v0 - 2.0f * kv1);
                /* hp + 2 bp: the MS-20 filter's 6 dB high pass (modules.ts). */
                it->out[FILTER_O_HP6][i] = (int32_t)(h + 2.0f * v1);
            }
        }
    {
        /* D-1109: a ring under RING_END at the end of a silent block ends (with osc the ring is meant to go on) */
        float st[4] = {ic1, ic2, jc1, jc2};
        if (!osc && ring_endf(st, 4) && ring_quiet(in, n))
            ic1 = ic2 = jc1 = jc2 = 0.0f;
    }
    it->s.flt.ic1 = ic1;
    it->s.flt.ic2 = ic2;
    it->s.flt.jc1 = jc1;
    it->s.flt.jc2 = jc2;
}

static __attribute__((noinline)) void m_filter(const node_t *nd, inst_t *it, uint32_t n)
{
    int drv = EF(it, FILTER_P_DRIVE) > 0 && EF(it, FILTER_P_RES) > 0;   /* without resonance the drive has nothing to clip */
    if (filter_over(it)) {
        if (drv)
            filter_run(nd, it, n, 1, 1);
        else
            filter_run(nd, it, n, 1, 0);
    } else if (drv)
        filter_run(nd, it, n, 0, 1);
    else
        filter_run(nd, it, n, 0, 0);
}

/* Ladder filter with drive (modules.ts `ladder`): four TPT one-poles (G = g / (1 + g)) in a loop with k = 4 res.
 * The loop is solved linearly per sample (y4 = F (G^4 x + S), S the states' share, F = 1 / (1 + k G^4)), the loop input
 * u = sat(drive x - k y4) then runs through the stages; sat is v - v^3 / 6.75 up to |v| = 1.5, +-1 beyond. The
 * ordinary cutoff comes once per block from the mean of cv, cvamt and key tracking. With fm connected the coefficients
 * also follow each change in its samples. Single-precision float inside the module (D-1112): the states and the signals
 * in steps of Q16, the outputs cut toward zero to a whole step; the saturator bounds the states, so no clamps. The
 * divisions are by 1 + g and 1 + k G^4, both at least 1 (D-1114). */
#define LAD_ONE 65536.0f   /* 1 in steps of Q16 */

HOT float lad_sat(float u)   /* the saturator: v - v^3 / 6.75 up to |v| = 1.5, +-1 beyond (in steps of Q16) */
{
    if (u >= 1.5f * LAD_ONE)
        return LAD_ONE;
    if (u <= -1.5f * LAD_ONE)
        return -LAD_ONE;
    return u - u * u * u * (1.0f / (6.75f * LAD_ONE * LAD_ONE));
}

/* the end of a block: the states stored, and set to zero when they are all under RING_END after a silent input (D-1109) */
static void ladder_end(inst_t *it, const esig_t *in, uint32_t n, float s0, float s1, float s2, float s3)
{
    float *s = it->s.lad.s;
    s[0] = s0;
    s[1] = s1;
    s[2] = s2;
    s[3] = s3;
    if (ring_endf(s, 4) && ring_quiet(in, n))
        s[0] = s[1] = s[2] = s[3] = 0.0f;
}

/* stsat (#672): a constant at each call; the saturator at the input of stages 2, 3 and 4 too */
HOT void ladder_run(const node_t *nd, inst_t *it, uint32_t n, int audio, int stsat)
{
    const esig_t *in = it->in[LADDER_I_IN], *cv = it->in[LADDER_I_CV], *fm = it->in[LADDER_I_FM];
    esig_t *lp24 = it->out[LADDER_O_LP24], *lp12 = it->out[LADDER_O_LP12];
    float drive = (float)EF(it, LADDER_P_DRIVE) * (1.0f / 65536.0f), k = (float)EF(it, LADDER_P_RES) * (4.0f / 65536.0f);
    float G = 0.0f, G2 = 0.0f, G3 = 0.0f, G4 = 0.0f, hG = 0.0f, F = 0.0f;
    float s0 = it->s.lad.s[0], s1 = it->s.lad.s[1], s2 = it->s.lad.s[2], s3 = it->s.lad.s[3];   /* the four stages written out */
    int32_t cvamt = EF(it, LADDER_P_CVAMT), x = EF(it, LADDER_P_TRACK) >= 32768 ? IT_PV(nd, it)->pitch : 0;
    uint32_t base = hz_turns((uint32_t)EF(it, LADDER_P_CUTOFF)), i;
    if (nd->conn & (1u << LADDER_I_CV)) {
        int64_t sum = 0;
        for (i = 0; i < n; i++)
            sum += cv[i];
        x += mul16(block_mean(sum, n), cvamt);
    }
#define LADDER_COEFF(octave) do {                               \
        int32_t oct = (octave);                                \
        float g = svf_gf(oct ? exp2_scale(base, oct) : base);  \
        G = g / (1.0f + g);                                    \
        G2 = G * G;                                            \
        G3 = G2 * G;                                           \
        G4 = G3 * G;                                           \
        hG = 1.0f - G;                                         \
        F = 1.0f / (1.0f + k * G4);                            \
    } while (0)
    LADDER_COEFF(x + (audio && n ? mul16(fm[0], cvamt) : 0));
    for (i = 0; i < n; i++) {
        float xi = (float)in[i], S, y4, u, v, y2;
        if (audio && i && fm[i] != fm[i - 1])
            LADDER_COEFF(x + mul16(fm[i], cvamt));
        S = (G3 * s0 + G2 * s1 + G * s2 + s3) * hG;
        y4 = (G4 * xi + S) * F;
        u = lad_sat(drive * xi - k * y4);
        v = G * (u - s0); u = v + s0; s0 = u + v;
        if (stsat)
            u = lad_sat(u);
        v = G * (u - s1); u = v + s1; s1 = u + v;
        y2 = u;
        if (stsat)
            u = lad_sat(u);
        v = G * (u - s2); u = v + s2; s2 = u + v;
        if (stsat)
            u = lad_sat(u);
        v = G * (u - s3); u = v + s3; s3 = u + v;
        lp24[i] = (int32_t)u;
        lp12[i] = (int32_t)y2;
    }
#undef LADDER_COEFF
    ladder_end(it, in, n, s0, s1, s2, s3);
}

#define DIODE_RINC_MAX 1288490189u   /* 0.3 of a cycle per sample: the diode mode's cutoff is held under it */

/* The Ladder's diode mode (#671, modules.ts diodeLadder): the linearised diode ladder, four coupled stages
 * (I + g M) y = z + g e1 u with M tri-diagonal [2 -1; -1 2 -1; -1 2 -1; -1 1], g = tan(pi fc / sr) / DIODE_W180,
 * trapezoidal. The tri-diagonal elimination's factors (pivot reciprocals iu0..iu3, multipliers m1..m3) come once per
 * block, or at each change of fm when it is connected, as in the Moog mode; the loop is solved linearly (y4 = p3 + b3 u),
 * then u = sat((drive x - k p3) F), F = 1 / (1 + k b3), k = DIODE_KCRIT res. The outputs times the makeup
 * mk = (1 + k) / (1 + 4 res) (once per block): the Moog mode's passband. In float as the Moog mode, the same states;
 * every pivot is at least 1 (each multiplier is under 1), as are 1 + k b3 and 1 + 4 res (D-1114). */
HOT void diode_run(const node_t *nd, inst_t *it, uint32_t n, int audio)
{
    const esig_t *in = it->in[LADDER_I_IN], *cv = it->in[LADDER_I_CV], *fm = it->in[LADDER_I_FM];
    esig_t *lp24 = it->out[LADDER_O_LP24], *lp12 = it->out[LADDER_O_LP12];
    float res = (float)EF(it, LADDER_P_RES) * (1.0f / 65536.0f), drive = (float)EF(it, LADDER_P_DRIVE) * (1.0f / 65536.0f);
    float k = res * ((float)DIODE_KCRIT_Q24 * (1.0f / 16777216.0f)), mk = (1.0f + k) / (1.0f + 4.0f * res);
    float g = 0.0f, m1 = 0.0f, m2 = 0.0f, m3 = 0.0f, iu0 = 0.0f, iu1 = 0.0f, iu2 = 0.0f, iu3 = 0.0f, F = 0.0f;
    float s0 = it->s.lad.s[0], s1 = it->s.lad.s[1], s2 = it->s.lad.s[2], s3 = it->s.lad.s[3];
    int32_t cvamt = EF(it, LADDER_P_CVAMT), x = EF(it, LADDER_P_TRACK) >= 32768 ? IT_PV(nd, it)->pitch : 0;
    uint32_t base = hz_turns((uint32_t)EF(it, LADDER_P_CUTOFF)), i;
    if (nd->conn & (1u << LADDER_I_CV)) {
        int64_t sum = 0;
        for (i = 0; i < n; i++)
            sum += cv[i];
        x += mul16(block_mean(sum, n), cvamt);
    }
    for (i = 0; i < n; i++) {
        float xi = (float)in[i], p3, u, e0, e1, e2, e3, y0, y1, y2, y3;
        if (i == 0 || (audio && fm[i] != fm[i - 1])) {
            int32_t oct = x + (audio ? mul16(fm[i], cvamt) : 0);
            uint32_t r = oct ? exp2_scale(base, oct) : base;
            g = svf_gf(r > DIODE_RINC_MAX ? DIODE_RINC_MAX : r) * ((float)DIODE_IW180_Q24 * (1.0f / 16777216.0f));
            iu0 = 1.0f / (1.0f + 2.0f * g);
            m1 = g * iu0;
            iu1 = 1.0f / (1.0f + 2.0f * g - g * m1);
            m2 = g * iu1;
            iu2 = 1.0f / (1.0f + 2.0f * g - g * m2);
            m3 = g * iu2;
            iu3 = 1.0f / (1.0f + g - g * m3);
            F = 1.0f / (1.0f + k * (g * m1 * m2 * m3 * iu3));
        }
        p3 = (s3 + m3 * (s2 + m2 * (s1 + m1 * s0))) * iu3;
        u = lad_sat((drive * xi - k * p3) * F);
        e0 = s0 + g * u;
        e1 = s1 + m1 * e0;
        e2 = s2 + m2 * e1;
        e3 = s3 + m3 * e2;
        y3 = e3 * iu3;
        y2 = (e2 + g * y3) * iu2;
        y1 = (e1 + g * y2) * iu1;
        y0 = (e0 + g * y1) * iu0;
        s0 = 2.0f * y0 - s0;
        s1 = 2.0f * y1 - s1;
        s2 = 2.0f * y2 - s2;
        s3 = 2.0f * y3 - s3;
        lp24[i] = (int32_t)(y3 * mk);
        lp12[i] = (int32_t)(y1 * mk);
    }
    ladder_end(it, in, n, s0, s1, s2, s3);
}

static __attribute__((noinline)) void m_ladder(const node_t *nd, inst_t *it, uint32_t n)
{
    /* Constant arguments remove all audio-rate checks (and the stages' saturators) from the ordinary filter loop. */
    int audio = EF(it, LADDER_P_CVAMT) != 0 && (nd->conn & (1u << LADDER_I_FM)) != 0;
    if (EF(it, LADDER_P_DIODE) >= 32768)
        diode_run(nd, it, n, audio);
    else if (EF(it, LADDER_P_STSAT) >= 32768) {
        if (audio)
            ladder_run(nd, it, n, 1, 1);
        else
            ladder_run(nd, it, n, 0, 1);
    } else if (audio)
        ladder_run(nd, it, n, 1, 0);
    else
        ladder_run(nd, it, n, 0, 0);
}

#define DB_TO_LOG2 10885            /* 1 / 6.0206 in Q16: dB -> octaves (log2) */

/* SIDE = MIDI (D-1273; modules.ts dynMidi): the render's start hands the messages eng_side_midi queued to every Compressor
 * set to MIDI that is not bypassed; one on its channel `sidech` and message `sidemsg` starts its hold, at value / 127 (Q16)
 * for `hold` seconds. Out of line: it runs only in a render after a message came. */
static __attribute__((noinline)) void side_take(void)
{
    uint32_t ev[ENG_SIDE_EV], ne = 0, k, j, e;
    uint8_t w = side_w;
    while (side_r != w && ne < ENG_SIDE_EV) {
        ev[ne++] = side_q[side_r % ENG_SIDE_EV];
        side_r = (uint8_t)(side_r + 1u);
    }
    if (!E.loaded)
        return;
    for (k = 0; k < E.norder; k++) {
        const node_t *nd = &E.node[E.order[k]];
        if (nd->type != T_DYN || nd->bypass)
            continue;
        for (j = 0; j < nd->ninst; j++) {
            inst_t *it = &inst_pool[nd->inst0 + j];
            uint32_t key;
            if (EF(it, DYN_P_SIDESRC) < ENG_ONE / 2)
                continue;
            key = (uint32_t)(clampi(round_q16(EF(it, DYN_P_SIDECH)), 1, 16) - 1) << 8 | (uint32_t)clampi(round_q16(EF(it, DYN_P_SIDEMSG)), 0, 255);
            for (e = 0; e < ne; e++)
                if (ev[e] >> 8 == key) {
                    it->s.dyn.hold = (uint32_t)(((int64_t)EF(it, DYN_P_HOLD) * ENG_SR + 32768) >> 16);
                    it->s.dyn.lvl = (int32_t)((ev[e] & 0x7Fu) * 65536u / 127u);
                }
        }
    }
}
/* the detector's input with SIDE = MIDI: the held level while the hold lasts, else 0, written into the env output's buffer
 * (m_dyn reads each sample before it writes that sample's env there; an unread env is a dummy output, as writable) */
static __attribute__((noinline)) const esig_t *dyn_midi(inst_t *it, uint32_t n)
{
    esig_t *d = it->out[DYN_O_ENV];
    uint32_t i, h = it->s.dyn.hold;
    int32_t l = it->s.dyn.lvl;
    for (i = 0; i < n; i++) {
        d[i] = h ? l : 0;
        h -= h != 0u;
    }
    it->s.dyn.hold = h;
    return d;
}

/* Envelope follower and compressor (modules.ts `dyn`): a peak follower (Q24, attack / release rates Q30 as the glide) of
 * |side| (or |in|; SIDE = MIDI: dyn_midi), out = in x gain with gain = 2^(makeup - slope (log2 env - log2 thresh)) above
 * the threshold, the makeup alone below it; env output Q16. One log2_q16 + exp2_q16 per sample while above the threshold. */
static void m_dyn(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *in = it->in[DYN_I_IN], *det = ENG_RARELY(EF(it, DYN_P_SIDESRC) >= ENG_ONE / 2) ? dyn_midi(it, n)
                                                : nd->conn & (1u << DYN_I_SIDE) ? it->in[DYN_I_SIDE] : in;
    esig_t *out = it->out[DYN_O_OUT], *eo = it->out[DYN_O_ENV];
    int32_t ka = env_rate(EF(it, DYN_P_ATTACK)), kr = env_rate(EF(it, DYN_P_RELEASE)), env = it->s.dyn.env;
    int32_t thr_log = mul16(EF(it, DYN_P_THRESH), DB_TO_LOG2), makeup_log = mul16(EF(it, DYN_P_GAIN), DB_TO_LOG2);
    int32_t ratio = EF(it, DYN_P_RATIO) < ENG_ONE ? ENG_ONE : EF(it, DYN_P_RATIO);
    int32_t slope = ENG_ONE - (int32_t)((1ull << 32) / (uint32_t)ratio);                 /* 1 - 1 / ratio */
    int32_t thr24 = (int32_t)exp2_q16(thr_log + (24 << 16)), makeup = (int32_t)exp2_q16(makeup_log + (16 << 16));   /* (exp2_q16 gives a plain integer: + 16 octaves for Q16, + 24 for Q24) */
    uint32_t i;
    for (i = 0; i < n; i++) {
        int32_t a = det[i] < 0 ? -det[i] : det[i], g;
        a = (a > (1 << 23) - 1 ? (1 << 23) - 1 : a) << 8;
        env += mulq(a > env ? ka : kr, a - env, 30);
        if (env > thr24)
            g = (int32_t)exp2_q16((16 << 16) + makeup_log - mul16(slope, log2_q16((uint32_t)env) - (24 << 16) - thr_log));
        else
            g = makeup;
        out[i] = mul16(in[i], g);
        eo[i] = (env + 128) >> 8;
    }
    it->s.dyn.env = env;
}

/* Limiter (modules.ts limit, #1019): out = in x drive x the gain, held within +-ceiling by a last hard clip. With ahead on,
 * the input goes through a line of LIMIT_AHEAD samples and the gain's target is ceiling / the loudest sample of the line's
 * chunks and the chunk being filled, reached by a one-pole (LIMIT_KA) before that sample leaves the line; with ahead off,
 * the gain drops at once to ceiling / |sample|. Both come back up at the release (env_rate). The target is one 32-bit
 * division (Q15, rounded down: never louder) when the peak changes; gr = 1 - the gain, Q16. */
static void m_limit(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *in = it->in[LIMIT_I_IN];
    esig_t *out = it->out[LIMIT_O_OUT], *gro = it->out[LIMIT_O_GR];
    int32_t top = (int32_t)exp2_q16(mul16(EF(it, LIMIT_P_CEILING), DB_TO_LOG2) + (16 << 16)), drive = (int32_t)exp2_q16(mul16(EF(it, LIMIT_P_GAIN), DB_TO_LOG2) + (16 << 16));
    int32_t kr = env_rate(EF(it, LIMIT_P_RELEASE)), g = it->s.lim.g;
    uint32_t num = (uint32_t)top << 15, i;                   /* (the ceiling is at most 0 dB, 1.0: num at most 2^31) */
    (void)nd;
    if (EF(it, LIMIT_P_AHEAD) >= ENG_ONE / 2) {
        esig_t *line = it->s.lim.buf;
        int32_t cm = it->s.lim.cm, pm = it->s.lim.pm, mk = -1, t = 1 << 30;
        uint32_t w = it->s.lim.w;
        for (i = 0; i < n; i++) {
            int64_t v64 = ((int64_t)in[i] * drive) >> 16;
            int32_t v = v64 > 0x7FFFFFFF ? 0x7FFFFFFF : v64 < -0x7FFFFFFF ? -0x7FFFFFFF : (int32_t)v64, a = v < 0 ? -v : v, y = line[w], m, o;
            line[w] = v;
            if (a > cm)
                cm = a;
            m = cm > pm ? cm : pm;
            if (m != mk) {
                mk = m;
                t = m > top ? (int32_t)((num / (uint32_t)m) << 15) : 1 << 30;
            }
            g += mulq(t < g ? LIMIT_KA : kr, t - g, 30);
            o = (int32_t)(((int64_t)y * g) >> 30);
            out[i] = o > top ? top : o < -top ? -top : o;
            gro[i] = ((1 << 30) - g + 8192) >> 14;
            if (!(++w & (LIMIT_CHUNK - 1u))) {                /* a chunk filled: its peak replaces the one its samples overwrote */
                int32_t *c = it->s.lim.c;
                c[(w - 1u) / LIMIT_CHUNK] = cm;
                cm = 0;
                w &= LIMIT_AHEAD - 1u;
                pm = c[0] > c[1] ? c[0] : c[1];
                pm = c[2] > pm ? c[2] : pm;
                pm = c[3] > pm ? c[3] : pm;
            }
        }
        it->s.lim.cm = cm;
        it->s.lim.pm = pm;
        it->s.lim.w = (uint8_t)w;
    } else {
        for (i = 0; i < n; i++) {
            int64_t v64 = ((int64_t)in[i] * drive) >> 16;
            int32_t v = v64 > 0x7FFFFFFF ? 0x7FFFFFFF : v64 < -0x7FFFFFFF ? -0x7FFFFFFF : (int32_t)v64, a = v < 0 ? -v : v, t, o;
            t = a > top ? (int32_t)((num / (uint32_t)a) << 15) : 1 << 30;
            g = t < g ? t : g + mulq(kr, t - g, 30);
            o = (int32_t)(((int64_t)v * g) >> 30);
            out[i] = o > top ? top : o < -top ? -top : o;
            gro[i] = ((1 << 30) - g + 8192) >> 14;
        }
    }
    it->s.lim.g = g;
}

#define LOG2_C4_Q16 526343            /* log2(261.6255653 Hz): pitch 0 */
#define ESP_K_HZ 12282814ull          /* 4.6 / (2 pi) in Q24: a one-pole at f Hz is env_rate's curve over 4.6 / (2 pi f) s */

/* a one-pole's coefficient for a corner at hz (Q16 Hz): 1 - exp(-2 pi f / sr), Q30 */
static int32_t esp_k(int32_t hz)
{
    return env_rate_q8((ESP_K_HZ * ENG_SR) / (uint32_t)(hz < ENG_ONE ? ENG_ONE : hz));
}

/* Follower (modules.ts esp), after the Korg MS-20's External Signal Processor: amp = in x level; an envelope follower on
 * |amp| (env) with a trigger (up above thresh, down below 3/4 of it); a band pass, a one-pole high pass at lowcut then a
 * one-pole low pass at highcut (bp); a pitch to voltage converter: bp's period between rising crossings of +h after it went
 * below -h (h = a quarter of bp's peak hold), each crossing placed between its samples, as log2(f / C4) + cvadj, through a
 * short glide. One division per crossing (32-bit) and one log2_q16 per measured period. Nothing on `in`: it rests. */
static void m_esp(const node_t *nd, inst_t *it, uint32_t n)
{
    esig_t *amp = it->out[ESP_O_AMP], *bp = it->out[ESP_O_BP], *po = it->out[ESP_O_PITCH], *eo = it->out[ESP_O_ENV], *to = it->out[ESP_O_TRIG];
    int32_t adj = EF(it, ESP_P_CVADJ) / 12;                                    /* semitones -> octaves */
    int32_t env = it->s.esp.env, lc = it->s.esp.lc, hc = it->s.esp.hc, pk = it->s.esp.pk, prev = it->s.esp.prev;
    int32_t y = it->s.esp.y, frac = it->s.esp.frac, t = it->s.esp.t;
    uint32_t cnt = it->s.esp.cnt, i;
    uint8_t trig = it->s.esp.trig, arm = it->s.esp.arm, valid = it->s.esp.valid;
    if (!(nd->conn & (1u << ESP_I_IN))) {                                      /* at rest, the pitch held (modules.ts espRest) */
        it->s.esp.env = it->s.esp.lc = it->s.esp.hc = it->s.esp.pk = it->s.esp.prev = it->s.esp.frac = 0;
        it->s.esp.cnt = 0;
        it->s.esp.trig = it->s.esp.arm = it->s.esp.valid = 0;
        fill(amp, 0, n);
        fill(bp, 0, n);
        fill(eo, 0, n);
        fill(to, 0, n);
        fill(po, ((y + 128) >> 8) + adj, n);
        return;
    }
    {
        const esig_t *in = it->in[ESP_I_IN];
        int32_t level = EF(it, ESP_P_LEVEL), th = clampi(EF(it, ESP_P_THRESH), 0, ENG_ONE) << 8, off = th - (th >> 2);
        int32_t ka = env_rate(ESP_ATTACK_Q16), kr = env_rate(ESP_RELEASE_Q16);
        int32_t kl = esp_k(EF(it, ESP_P_LOWCUT)), kh = esp_k(EF(it, ESP_P_HIGHCUT));
        int32_t base = log2_q16(ENG_SR) + (16 << 16) - LOG2_C4_Q16;            /* log2(sr / C4) + 16: per is Q16 */
        for (i = 0; i < n; i++) {
            int32_t x = clampi(mul16(in[i], level), -ESP_CLIP_Q16, ESP_CLIP_Q16), a, b, ab, h;
            amp[i] = x;
            x <<= 8;                                                           /* Q24, +-2^28 */
            a = x < 0 ? -x : x;
            env += mulq(a > env ? ka : kr, a - env, 30);
            if (trig ? env < off : env > th)
                trig ^= 1u;
            lc += mulq(kl, x - lc, 30);
            hc += mulq(kh, x - lc - hc, 30);
            b = hc;
            ab = b < 0 ? -b : b;
            pk = ab > pk ? ab : pk - (pk >> ESP_PEAK_SHIFT);
            h = pk >> 2;
            if (++cnt > ESP_MAX_PERIOD) {
                cnt = ESP_MAX_PERIOD;
                valid = 0;
            }
            if (pk >= ESP_FLOOR_Q24) {
                if (b < -h)
                    arm = 1;
                else if (arm && b >= h) {
                    int32_t f = 0, per;
                    if (b > prev) {                                            /* (b - h) / (b - prev), Q16, at most 1 */
                        uint32_t num = (uint32_t)(b - h), den = (uint32_t)(b - prev);
                        if (num >= den)
                            f = ENG_ONE;
                        else {
                            while (den >= 1u << 15) {
                                num >>= 1;
                                den >>= 1;
                            }
                            f = (int32_t)((num << 16) / den);
                        }
                    }
                    per = (int32_t)(cnt << 16) - f + frac;
                    if (valid && per >= (ESP_MIN_PERIOD << 16))
                        t = base - log2_q16((uint32_t)per);
                    arm = 0;
                    valid = 1;
                    cnt = 0;
                    frac = f;
                }
            }
            prev = b;
            y += ((t << 8) - y) >> ESP_GLIDE_SHIFT;
            bp[i] = (b + 128) >> 8;
            po[i] = ((y + 128) >> 8) + adj;
            eo[i] = (env + 128) >> 8;
            to[i] = trig ? ENG_ONE : 0;
        }
    }
    it->s.esp.env = env;
    it->s.esp.lc = lc;
    it->s.esp.hc = hc;
    it->s.esp.pk = pk;
    it->s.esp.prev = prev;
    it->s.esp.y = y;
    it->s.esp.cnt = cnt;
    it->s.esp.frac = frac;
    it->s.esp.t = t;
    it->s.esp.trig = trig;
    it->s.esp.arm = arm;
    it->s.esp.valid = valid;
}

/* Most utility modules feed one output. Pick that operation once per block instead of calculating every unused one. */
static int only_output(const inst_t *it, uint32_t count)
{
    uint32_t i;
    int found = -1;
    for (i = 0; i < count; i++) if (!IS_DUMMY(it->out[i])) {
        if (found >= 0)
            return -1;
        found = (int)i;
    }
    return found;
}

HOT int32_t bit_xor(int32_t a, int32_t b)
{
    return (clampi(a >> 1, -32768, 32767) ^ clampi(b >> 1, -32768, 32767)) * 2;
}

static void m_math(const node_t *nd, inst_t *it, uint32_t n)      /* modules.ts `math`: a' = a ka + off, b' = b kb */
{
    const esig_t *ia = it->in[MATH_I_A], *ib = it->in[MATH_I_B];
    esig_t **o = it->out;
    int32_t ka = EF(it, MATH_P_KA), kb = EF(it, MATH_P_KB), off = EF(it, MATH_P_OFF);
    uint32_t i, k, used = 0;
    for (k = 0; k < MATH_NOUT; k++)
        if (!IS_DUMMY(o[k]))
            used += o[k] == ia || o[k] == ib ? 8u : 1u;   /* (an output fed back into an input: one pass, as below) */
    if (used <= 3u) {                            /* up to three outputs in use: a pass for each, the rest write nothing (#781) */
        for (k = 0; k < MATH_NOUT; k++) {
            esig_t *dst = o[k];
            if (IS_DUMMY(dst))
                continue;
#define MATH_ONE(Y) UNROLL4 for (i = 0; i < n; i++) { int32_t a = mul16(ia[i], ka) + off, b = mul16(ib[i], kb); (void)b; dst[i] = (Y); }
            switch (k) {
            case MATH_O_ADD: MATH_ONE(a + b) break;
            case MATH_O_SUB: MATH_ONE(a - b) break;
            case MATH_O_MUL: MATH_ONE(mul16(a, b)) break;
            case MATH_O_MIN: MATH_ONE(a < b ? a : b) break;
            case MATH_O_MAX: MATH_ONE(a > b ? a : b) break;
            case MATH_O_ABS: MATH_ONE(a < 0 ? -a : a) break;
            case MATH_O_CMP: MATH_ONE(a > b ? ENG_ONE : 0) break;
            case MATH_O_XOR: MATH_ONE(bit_xor(a, b)) break;
            }
#undef MATH_ONE
        }
        return;
    }
    for (i = 0; i < n; i++) {
        int32_t a = mul16(ia[i], ka) + off, b = mul16(ib[i], kb);
        o[MATH_O_ADD][i] = a + b;
        o[MATH_O_SUB][i] = a - b;
        o[MATH_O_MUL][i] = mul16(a, b);
        o[MATH_O_MIN][i] = a < b ? a : b;
        o[MATH_O_MAX][i] = a > b ? a : b;
        o[MATH_O_ABS][i] = a < 0 ? -a : a;
        o[MATH_O_CMP][i] = a > b ? ENG_ONE : 0;
        if (!IS_DUMMY(o[MATH_O_XOR]))
            o[MATH_O_XOR][i] = bit_xor(a, b);
    }
    (void)nd;
}

static void m_logic(const node_t *nd, inst_t *it, uint32_t n)     /* modules.ts `logic`: gates high at or above thresh */
{
    const esig_t *ia = it->in[LOGIC_I_A], *ib = it->in[LOGIC_I_B];
    esig_t **o = it->out;
    int32_t t = EF(it, LOGIC_P_THRESH);
    uint32_t i;
    int only = only_output(it, LOGIC_NOUT);
    if (only >= 0) {
        esig_t *dst = o[only];
#define LOGIC_ONE(Y) UNROLL4 for (i = 0; i < n; i++) { int a = ia[i] >= t, b = ib[i] >= t; (void)b; dst[i] = (Y) ? ENG_ONE : 0; }
        switch (only) {
        case LOGIC_O_AND: LOGIC_ONE(a && b) break;
        case LOGIC_O_OR: LOGIC_ONE(a || b) break;
        case LOGIC_O_XOR: LOGIC_ONE(a != b) break;
        case LOGIC_O_NOT: LOGIC_ONE(!a) break;
        }
#undef LOGIC_ONE
        return;
    }
    for (i = 0; i < n; i++) {
        int a = ia[i] >= t, b = ib[i] >= t;
        o[LOGIC_O_AND][i] = a && b ? ENG_ONE : 0;
        o[LOGIC_O_OR][i] = a || b ? ENG_ONE : 0;
        o[LOGIC_O_XOR][i] = a != b ? ENG_ONE : 0;
        o[LOGIC_O_NOT][i] = a ? 0 : ENG_ONE;
    }
    (void)nd;
}

/* the delay and granular lines hold Q13 (+-4.0) in int16: half the memory of Q16 in int32, 1.2e-4 resolution */
static inline int16_t dly_pack(int32_t v)
{
    int32_t q = (v + 4) >> 3;
    return (int16_t)clampi(q, -32768, 32767);
}
/* dly_pack for a line's own feedback (D-1109): cut toward zero, and a negative multiple of a step one step further, so
 * that after a multiply-high (MUL_E rounds down) a sample fed back through a gain below 1 always comes out smaller: with
 * nothing new coming in, the line falls to exactly zero. dly_pack, rounding to nearest, kept a sample of n steps for ever
 * once its gain took away less than half a step (n < 1 / (2 (1 - fb)): a quiet echo repeating at a fixed level). */
static inline int16_t dly_pack_fb(int32_t v)
{
    int32_t q = (v + ((v >> 31) & 8)) >> 3;
    return (int16_t)clampi(q, -32768, 32767);
}

/* Granular (modules.ts `grain`): records in into a 1 s line (Q13), plays up to GRAIN_MAX Hann-windowed grains from it.
 * A grain starts `density` times a second (Q24 accumulator) or on a rising edge of trig, at `position` of the span back
 * from the write head plus a random spray, and reads `size` seconds at 2^(pitch in + pitch / 12) (clamped to +-GRAIN_OCT
 * octaves), linearly interpolated. The window is sin^2 of half a turn over the grain (sin_turn). The line is int16 Q13 like the delay's. */
static void grain_spawn(inst_t *it, uint32_t len, uint32_t span, uint32_t rate, uint32_t avail, int32_t position, uint32_t sprayS)
{
    grain_line_t *ln = it->s.gr.ln;
    grain_t *g = 0;
    uint32_t k, rnd, off, back;
    for (k = 0; k < GRAIN_MAX; k++)
        if (ln->g[k].left == 0u) {
            g = &ln->g[k];
            break;
        }
    it->s.gr.seed = it->s.gr.seed * 1664525u + 1013904223u;
    if (!g)
        return;
    rnd = it->s.gr.seed >> 8;                                            /* Q24, 0 .. 1 */
    off = (uint32_t)mul16(position, (int32_t)avail) + (uint32_t)(((uint64_t)rnd * sprayS) >> 24);
    if (off > avail)
        off = avail;
    back = span + off;
    g->start = it->s.gr.w >= back ? it->s.gr.w - back : it->s.gr.w + GRAIN_LEN - back;
    g->rp = 0;
    g->rate = rate;
    g->wph = 0;
    g->winc = 0x80000000u / len;
    g->left = len;
}

static void m_grain(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *in = it->in[GRAIN_I_IN], *trig = it->in[GRAIN_I_TRIG];
    esig_t *out = it->out[0];
    grain_line_t *ln = it->s.gr.ln;
    int16_t *buf = ln->buf;
    uint32_t w = it->s.gr.w, acc = it->s.gr.acc, i, k;
    uint32_t dinc = (uint32_t)(((uint64_t)(uint32_t)EF(it, GRAIN_P_DENSITY) << 8) / ENG_SR);     /* grains per sample, Q24 */
    int32_t oct = clampi(it->in[GRAIN_I_PITCH][0] + EF(it, GRAIN_P_PITCH) / 12, -(GRAIN_OCT << 16), GRAIN_OCT << 16);
    uint32_t rate = exp2_q16(oct + (16 << 16));                         /* Q16 */
    uint32_t len = (uint32_t)(((int64_t)EF(it, GRAIN_P_SIZE) * ENG_SR + 32768) >> 16), span, avail;
    uint32_t sprayS = (uint32_t)mul16(EF(it, GRAIN_P_SPRAY), GRAIN_SPRAY);
    int32_t position = EF(it, GRAIN_P_POSITION), mix = EF(it, GRAIN_P_MIX), dry = ENG_ONE - mix;
    int freeze = EF(it, GRAIN_P_FREEZE) >= 32768, prev = it->s.gr.prev;
    if (len < 1u)
        len = 1u;
    span = (uint32_t)(((uint64_t)len * rate) >> 16) + 1u;
    if (span > GRAIN_LEN - 2u) {
        len = (uint32_t)(((uint64_t)(GRAIN_LEN - 2u) << 16) / rate);
        span = (uint32_t)(((uint64_t)len * rate) >> 16) + 1u;
    }
    avail = GRAIN_LEN - 1u - span;
    for (i = 0; i < n; i++) {
        int32_t x = in[i], sum = 0;
        int tr = trig[i] >= 32768;
        acc += dinc;
        it->s.gr.w = w;                                                  /* (a grain starts from the write head of this sample) */
        if (acc >= (1u << 24)) {
            acc -= 1u << 24;
            grain_spawn(it, len, span, rate, avail, position, sprayS);
        }
        if (tr && !prev)
            grain_spawn(it, len, span, rate, avail, position, sprayS);
        prev = tr;
        for (k = 0; k < GRAIN_MAX; k++) {
            grain_t *g = &ln->g[k];
            uint32_t i0, i1;
            int32_t s0, s1, v, sn;
            if (!g->left)
                continue;
            i0 = g->start + (g->rp >> 16);
            if (i0 >= GRAIN_LEN)
                i0 -= GRAIN_LEN;
            i1 = i0 + 1u == GRAIN_LEN ? 0u : i0 + 1u;
            s0 = (int32_t)buf[i0] * 8;
            s1 = (int32_t)buf[i1] * 8;
            v = s0 + mulq(s1 - s0, (int32_t)(g->rp & 0xFFFFu), 16);
            sn = sin_turn(g->wph);
            sum += mul16(v, mulq(sn, sn, 16));
            g->rp += g->rate;
            g->wph += g->winc;
            g->left--;
        }
        if (!freeze) {
            buf[w] = dly_pack(x);
            if (++w == GRAIN_LEN)
                w = 0;
        }
        out[i] = mul16(x, dry) + mul16(sum, mix);
    }
    it->s.gr.w = w;
    it->s.gr.acc = acc;
    it->s.gr.prev = (uint8_t)prev;
    (void)nd;
}

/* the Hilbert pair's a^2 in Q30 (modules.ts HILBERT_A / HILBERT_B) */
static const int32_t HILB_A2[4] = {514754545, 940817629, 1048585287, 1071056860};
static const int32_t HILB_B2[4] = {173707895, 787158236, 1015003234, 1063657107};

static inline int32_t hilbert16(int32_t *s, const int32_t *a2, int32_t x)      /* one chain: w = x + a^2 w2, y = a^2 w - w2; s = w1 w2 per section */
{
    uint32_t k;
    for (k = 0; k < 4u; k++) {
        int32_t *o = s + 2 * k;
        int32_t w = x + mulr(a2[k], o[1], 30);
        x = mulr(a2[k], w, 30) - o[1];
        o[1] = o[0];
        o[0] = w;
    }
    return x;
}

/* Frequency shifter (modules.ts shift): I = chain A one sample late, Q = chain B; up = I cos + Q sin, down = I cos - Q sin
 * at shift + cv x cvamt Hz (per block). Signals Q16, allpass coefficients Q30, the oscillator sin_turn. The pm input (format
 * 70, #1337) adds pm x in radians to the phase every sample, as the wavetable's pm does (no oversampling). */
static void m_shift(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *in = it->in[SHIFT_I_IN], *cv = it->in[SHIFT_I_CV], *pm = it->in[SHIFT_I_PM];
    esig_t *up = it->out[SHIFT_O_UP], *down = it->out[SHIFT_O_DOWN];
    int32_t hz = EF(it, SHIFT_P_SHIFT), mix = EF(it, SHIFT_P_MIX), dry = ENG_ONE - mix, ia = it->s.fs.ia;
    int32_t idx = nd->conn & (1u << SHIFT_I_PM) ? EF(it, SHIFT_P_PM) : 0;
    uint32_t phase = it->s.fs.phase, inc, i;
    if (nd->conn & (1u << SHIFT_I_CV)) {
        int64_t sum = 0;
        for (i = 0; i < n; i++)
            sum += cv[i];
        hz += mul16(block_mean(sum, n), EF(it, SHIFT_P_CVAMT));
    }
    inc = (uint32_t)(((int64_t)hz << 16) / (int32_t)ENG_SR);                 /* Hz Q16 -> turns per sample in u32 (negative wraps) */
    for (i = 0; i < n; i++) {                       /* (one loop, not one per case: the flash is the scarcer room, #1337) */
        int32_t x = in[i], I = ia, Q, co, si;
        uint32_t ph = phase;
        ia = hilbert16(it->s.fs.a, HILB_A2, x);
        Q = hilbert16(it->s.fs.b, HILB_B2, x);
        if (idx)
            ph += (uint32_t)(((int64_t)mul16(idx, pm[i]) * TURN_PER_RAD) >> 16);
        co = sin_turn(ph + 0x40000000u);
        si = sin_turn(ph);
        phase += inc;
        up[i] = mul16(x, dry) + mul16(mul16(I, co) + mul16(Q, si), mix);
        down[i] = mul16(x, dry) + mul16(mul16(I, co) - mul16(Q, si), mix);
    }
    it->s.fs.ia = ia;
    it->s.fs.phase = phase;
}

static void m_mixer(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *a = it->in[MIXER_I_IN1], *b = it->in[MIXER_I_IN2], *c = it->in[MIXER_I_IN3], *d = it->in[MIXER_I_IN4];
    esig_t *out = it->out[0];
    int32_t la = EF(it, MIXER_P_L1), lb = EF(it, MIXER_P_L2), lc = EF(it, MIXER_P_L3), ld = EF(it, MIXER_P_L4);
    const esig_t *x[4];
    int32_t l[4];
    uint32_t i, k = 0;
    /* only the inputs that add something: an unplugged one reads the zero buffer, a level of 0 adds 0 (#781) */
#define MIXER_TAKE(p, lv) if ((p) != zero_buf && (lv)) { x[k] = (p); l[k] = (lv); k++; }
    MIXER_TAKE(a, la)
    MIXER_TAKE(b, lb)
    MIXER_TAKE(c, lc)
    MIXER_TAKE(d, ld)
#undef MIXER_TAKE
    (void)nd;
    switch (k) {
    case 0:
        fill(out, 0, n);
        break;
    case 1:
        UNROLL4
        for (i = 0; i < n; i++)
            out[i] = mul16(x[0][i], l[0]);
        break;
    case 2: {
        const esig_t *x0 = x[0], *x1 = x[1];
        const int32_t l0 = l[0], l1 = l[1];
        UNROLL4
        for (i = 0; i < n; i++)
            out[i] = mul16(x0[i], l0) + mul16(x1[i], l1);
        break;
    }
    case 3: {
        const esig_t *x0 = x[0], *x1 = x[1], *x2 = x[2];
        const int32_t l0 = l[0], l1 = l[1], l2 = l[2];
        UNROLL4
        for (i = 0; i < n; i++)
            out[i] = mul16(x0[i], l0) + mul16(x1[i], l1) + mul16(x2[i], l2);
        break;
    }
    default:
        UNROLL4
        for (i = 0; i < n; i++)
            out[i] = mul16(a[i], la) + mul16(b[i], lb) + mul16(c[i], lc) + mul16(d[i], ld);
    }
}


/* the note length the time knob selects while the delay is synced: 1..DELAY_SYNC_TOP ms split into DELAY_NDIV steps, a time
 * past it the longest (modules.ts delayDivIndex; also used by the LCD) */
uint32_t delay_div(int32_t time_q16)
{
    int64_t lo = DEFS[T_DELAY].pmin[DELAY_P_TIME], range = (int64_t)DELAY_SYNC_TOP * 65536 - lo;
    int64_t i = (((int64_t)time_q16 - lo) * (DELAY_NDIV - 1) * 2 + range) / (range * 2);
    return (uint32_t)(i < 0 ? 0 : i > DELAY_NDIV - 1 ? DELAY_NDIV - 1 : i);
}

/* (a b) >> 32: one multiply-high. mul16(a, b) is mulh32(a << 8, b << 8) exactly while a and b fit 24 bits, and
 * mulh32(e << 13, g << 3) while e fits 19 bits (a line sample read between two: |e| <= 2^18) */
HOT int32_t mulh32(int32_t a, int32_t b) { return (int32_t)(((int64_t)a * b) >> 32); }
#define MUL_E(e, g) mulh32((e) * 8192, (g) * 8)   /* mul16(e, g), e a line read (|e| <= 2^18), |g| < 2^28 */

/* the swelling delay's soft clip (modules.ts delayClip): x - 4/27 x^3, flat at +-1 from |x| = 1.5. Under 1.5 (2^17 Q16)
 * the products are multiply-highs (mul16 exactly: x x >> 16 < 2^18, s x >> 16 < 221,182, whose 9709 times fits 32 bits) */
static inline int32_t dly_soft(int32_t x)
{
    int32_t s, t;
    if (x >= 98304)
        return ENG_ONE;
    if (x <= -98304)
        return -ENG_ONE;
    s = mulh32(x * 256, x * 256);
    t = mulh32(s * 256, x * 256);
    return x - ((t * 9709) >> 16);                       /* 4/27 Q16 */
}

/* the delay's glide (modules.ts delayGlide, #484): while the read position's distance behind the write head (cur, samples
 * Q16) is not the time's (tq), it moves at a rate (samples a sample, Q16) that heads for 1 / 2^DELAY_GLIDE_SHIFT of the
 * distance, at most DELAY_GLIDE_MAX (half a sample: the echo plays between an octave down and a fifth up while it moves,
 * never backwards); the rate itself changes by at most DELAY_GLIDE_ACC a sample (the pitch bends in, no kink in the wave).
 * It lands once less than 1/64 sample away at a rate under DELAY_GLIDE_ACC. The line is read between its two samples
 * (linear). The plain, swelling and ping-pong loops in one: it runs only while the time moves. */
#define DELAY_GLIDE_SHIFT 10             /* 1024 samples: 23 ms */
#define DELAY_GLIDE_MAX 32768            /* half a sample a sample, Q16 */
#define DELAY_GLIDE_ACC 128              /* the rate's change a sample: 0 to DELAY_GLIDE_MAX in 256 samples (6 ms) */
#define DLY_HOLD 0x40000000             /* rate past it: a new rate's hold, the samples left past it (dly_change) */
static void __attribute__((noinline)) dly_glide(inst_t *it, const esig_t *in, esig_t *out, esig_t *outr, uint32_t n, int64_t tq, int32_t fb, int32_t mix, int pp, int swell)
{
    int16_t *buf = it->s.dly.buf, *bb = buf + it->s.dly.len / 2u;
    uint32_t len = pp ? it->s.dly.len / 2u : it->s.dly.len, w = it->s.dly.w, i;
    int32_t dry = ENG_ONE - mix, rate = it->s.dly.rate;
    int64_t cur = it->s.dly.cur, hi = (int64_t)(len - 1u) << 16;  /* (64 bits: a 1.6 s line is more samples than Q16 holds in 32) */
    if (swell)
        fb = (int32_t)((int64_t)fb * DELAY_SWELL_NUM / DELAY_SWELL_DEN);
    if (w >= len)
        w = 0;
    for (i = 0; i < n; i++) {
        int64_t diff = tq - cur, rpos, c;
        int32_t fr, ea, x, step = (int32_t)(diff >> DELAY_GLIDE_SHIFT);
        uint32_t i0, i1;
        rate += clampi(clampi(step, -DELAY_GLIDE_MAX, DELAY_GLIDE_MAX) - rate, -DELAY_GLIDE_ACC, DELAY_GLIDE_ACC);
        if (diff > -(1 << DELAY_GLIDE_SHIFT) && diff < 1 << DELAY_GLIDE_SHIFT && rate > -DELAY_GLIDE_ACC && rate < DELAY_GLIDE_ACC) {
            cur = tq;
            rate = 0;
        } else {
            c = cur + rate;            /* (past the target only when it turned while moving: kept within the line) */
            cur = c < 65536 ? 65536 : c > hi ? hi : c;
        }
        rpos = ((int64_t)w << 16) - cur;
        if (rpos < 0)
            rpos += (int64_t)len << 16;
        i0 = (uint32_t)(rpos >> 16);
        i1 = i0 + 1u == len ? 0u : i0 + 1u;
        fr = (int32_t)(rpos & 0xffff) >> 1;           /* Q15: (b - a) x fr fits 32 bits */
        ea = (int32_t)buf[i0] * 8 + ((((int32_t)buf[i1] - buf[i0]) * fr) >> 12);
        if (pp) {
            int32_t eb = (int32_t)bb[i0] * 8 + ((((int32_t)bb[i1] - bb[i0]) * fr) >> 12), dr = mul16(in[i], dry);
            x = MUL_E(ea, fb);
            bb[w] = dly_pack_fb(swell ? dly_soft(x) : x);
            x = in[i] + MUL_E(eb, fb);
            buf[w] = dly_pack_fb(swell ? dly_soft(x) : x);
            out[i] = dr + MUL_E(ea, mix);
            outr[i] = dr + MUL_E(eb, mix);
        } else {
            x = in[i] + MUL_E(ea, fb);
            buf[w] = dly_pack_fb(swell ? dly_soft(x) : x);
            out[i] = mul16(in[i], dry) + MUL_E(ea, mix);
            outr[i] = out[i];
        }
        if (++w == len)
            w = 0;
    }
    it->s.dly.w = w;
    it->s.dly.cur = cur;
    it->s.dly.rate = rate;
}

/* a lower rate's low pass over a block (modules.ts delaySlow): two sections in direct form I in single-precision float
 * (D-1112), lp their state (x1 x2 u1 u2 v1 v2 y1 y2 in steps of Q16; the second section's input is the first's output, so
 * v1 v2 are always u1 u2 and only stored), c their coefficients (DELAY_AA). The input is clamped to +-4, what the line
 * holds. ys gets the filtered input (Q16, rounded) at each sample the line is written (ph = k - 1, counting from ph). A
 * pass of its own, so the line's loop keeps its registers. */
static void dly_aa(float *lp, const float *c, const esig_t *in, uint32_t n, uint32_t ph, uint32_t k, int32_t *ys)
{
    const float c0 = c[0], c1 = c[1], c2 = c[2], c3 = c[3], c4 = c[4], c5 = c[5];
    float x1 = lp[0], x2 = lp[1], u1 = lp[2], u2 = lp[3], y1 = lp[6], y2 = lp[7];
    uint32_t i;
    for (i = 0; i < n; i++) {
        float x = (float)clampi(in[i], -4 * ENG_ONE, 4 * ENG_ONE), u, y;
        u = c0 * (x + 2.0f * x1 + x2) - c1 * u1 - c2 * u2;
        y = c3 * (u + 2.0f * u1 + u2) - c4 * y1 - c5 * y2;
        x2 = x1; x1 = x; u2 = u1; u1 = u; y2 = y1; y1 = y;
        if (ph == k - 1u) {
            *ys++ = round_f(y);
            ph = 0;
        } else
            ph++;
    }
    lp[0] = x1; lp[1] = x2; lp[2] = lp[4] = u1; lp[3] = lp[5] = u2; lp[6] = y1; lp[7] = y2;
}

/* dly_pack of dly_soft: within +-1, so the clamp never acts (Tape's loop) */
#define DLY_PACK_SOFT(x) ((int16_t)((dly_soft(x) + 4) >> 3))

/* dly_slow's loop while the time stands (rdi, rdf: its distance in line samples, Q16, rounded up), for pp and swell known
 * at the call, so that each case keeps its state in registers */
HOT void slow_fast(const int pp, const int swell, int16_t *buf, uint32_t nl, uint32_t sh, uint32_t *wp, uint32_t *php,
                   int32_t rdi, int32_t rdf, const esig_t *in, const int32_t *yp, esig_t *out, esig_t *outr, uint32_t n,
                   int32_t fb, int32_t mix)
{
    int16_t *bb = buf + nl;
    const uint32_t k1 = (1u << sh) - 1u;
    const int32_t sub = (int32_t)(65536u >> sh), dry = ENG_ONE - mix;
    uint32_t w = *wp, ph = *php, i;
    for (i = 0; i < n; i++) {
        int32_t t = ((int32_t)ph - (int32_t)k1) * sub - rdf, i0 = (int32_t)w - rdi + (t >> 16), i1, fr, ea, eb = 0;
        if (i0 < 0)
            i0 += (int32_t)nl;
        i1 = i0 + 1 == (int32_t)nl ? 0 : i0 + 1;
        fr = (t & 0xffff) >> 1;                       /* Q15 */
        ea = (int32_t)buf[i0] * 8 + ((((int32_t)buf[i1] - buf[i0]) * fr) >> 12);
        if (pp)
            eb = (int32_t)bb[i0] * 8 + ((((int32_t)bb[i1] - bb[i0]) * fr) >> 12);
        if (ph == k1) {
            int32_t v;
            if (pp) {
                v = MUL_E(ea, fb);
                bb[w] = dly_pack_fb(swell ? dly_soft(v) : v);
                v = *yp++ + MUL_E(eb, fb);
            } else
                v = *yp++ + MUL_E(ea, fb);
            buf[w] = dly_pack_fb(swell ? dly_soft(v) : v);
            ph = 0;
            if (++w == nl)
                w = 0;
        } else
            ph++;
        {
            int32_t dr = mul16(in[i], dry);
            out[i] = dr + MUL_E(ea, mix);
            outr[i] = pp ? dr + MUL_E(eb, mix) : out[i];
        }
    }
    *wp = w;
    *php = ph;
}

/* the Delay at a lower rate (modules.ts delaySlow, #659: RATE 22k / 11k, k = 1 << sh samples a line sample): the input
 * through a 4-pole low pass (dly_aa, its state in the DELAY_TAIL samples after the line, which is `len` samples), every
 * k-th sample of it with the feedback written to the line; every sample reads the line between two of its samples
 * (linear) at the time's distance behind the write head (cur, samples Q16), so the time keeps its sample resolution. A
 * moving time glides as in dly_glide. Plain, swelling and ping-pong in one loop. */
static void __attribute__((noinline)) dly_slow(inst_t *it, const esig_t *in, esig_t *out, esig_t *outr, uint32_t n, int64_t tq, int32_t fb, int32_t mix, int pp, int swell, uint32_t sh, uint32_t len)
{
    const uint32_t k = 1u << sh, H = len / 2u, nl = pp ? H : len;
    const int32_t sub = (int32_t)(65536u >> sh);      /* a sample in line samples, Q16 */
    int16_t *buf = it->s.dly.buf, *bb = buf + H;
    int32_t ys[ENG_BLOCK / 2u], *yp = ys;           /* the filtered input at the line's writes (k >= 2: at most n / 2) */
    int moving = it->s.dly.cur != tq || it->s.dly.rate;   /* (a flag: the 64-bit compare every sample cost more) */
    uint32_t w = it->s.dly.w, ph = it->s.dly.ph, i;
    int32_t dry = ENG_ONE - mix, rate = it->s.dly.rate, rdi, rdf;
    int64_t cur = it->s.dly.cur, lo = (int64_t)k << 16, hi = ((int64_t)(nl - 1u) << sh) << 16, rd;
    dly_aa((float *)(void *)(buf + len), DELAY_AA[sh - 1u], in, n, ph, k, ys);   /* (len is even: 4-byte aligned) */
    if (swell)
        fb = (int32_t)((int64_t)fb * DELAY_SWELL_NUM / DELAY_SWELL_DEN);
    if (w >= nl)
        w = 0;
    rd = (cur + (int64_t)k - 1) >> sh;              /* the distance in line samples, rounded up (Q16) */
    rdi = (int32_t)(rd >> 16);
    rdf = (int32_t)(rd & 0xffff);
    if (!moving) {
        if (pp) {
            if (swell) slow_fast(1, 1, buf, nl, sh, &w, &ph, rdi, rdf, in, ys, out, outr, n, fb, mix);
            else slow_fast(1, 0, buf, nl, sh, &w, &ph, rdi, rdf, in, ys, out, outr, n, fb, mix);
        } else {
            if (swell) slow_fast(0, 1, buf, nl, sh, &w, &ph, rdi, rdf, in, ys, out, outr, n, fb, mix);
            else slow_fast(0, 0, buf, nl, sh, &w, &ph, rdi, rdf, in, ys, out, outr, n, fb, mix);
        }
        n = 0;
    }
    for (i = 0; i < n; i++) {
        int32_t fr, ea, eb = 0, t, i0, i1;
        if (moving) {
            int64_t diff = tq - cur, cc;
            int32_t step = (int32_t)(diff >> DELAY_GLIDE_SHIFT);
            rate += clampi(clampi(step, -DELAY_GLIDE_MAX, DELAY_GLIDE_MAX) - rate, -DELAY_GLIDE_ACC, DELAY_GLIDE_ACC);
            if (diff > -(1 << DELAY_GLIDE_SHIFT) && diff < 1 << DELAY_GLIDE_SHIFT && rate > -DELAY_GLIDE_ACC && rate < DELAY_GLIDE_ACC) {
                cur = tq;
                rate = 0;
                moving = 0;
            } else {
                cc = cur + rate;
                cur = cc < lo ? lo : cc > hi ? hi : cc;
            }
            rd = (cur + (int64_t)k - 1) >> sh;
            rdi = (int32_t)(rd >> 16);
            rdf = (int32_t)(rd & 0xffff);
        }
        /* line sample w is written at its last sample (ph = k - 1) and stands for that sample's time: the read is at
         * w + ((ph - k + 1) - cur) / k line samples (floor), split into a whole part and a fraction */
        t = ((int32_t)ph - (int32_t)k + 1) * sub - rdf;
        i0 = (int32_t)w - rdi + (t >> 16);
        if (i0 < 0)
            i0 += (int32_t)nl;
        i1 = i0 + 1 == (int32_t)nl ? 0 : i0 + 1;
        fr = (t & 0xffff) >> 1;                       /* Q15 */
        ea = (int32_t)buf[i0] * 8 + ((((int32_t)buf[i1] - buf[i0]) * fr) >> 12);
        if (pp)
            eb = (int32_t)bb[i0] * 8 + ((((int32_t)bb[i1] - bb[i0]) * fr) >> 12);
        if (ph == k - 1u) {
            int32_t v;
            if (pp) {
                v = MUL_E(ea, fb);
                bb[w] = dly_pack_fb(swell ? dly_soft(v) : v);
                v = *yp++ + MUL_E(eb, fb);
            } else
                v = *yp++ + MUL_E(ea, fb);
            buf[w] = dly_pack_fb(swell ? dly_soft(v) : v);
            ph = 0;
            if (++w == nl)
                w = 0;
        } else
            ph++;
        {
            int32_t dr = mul16(in[i], dry);
            out[i] = dr + MUL_E(ea, mix);
            outr[i] = pp ? dr + MUL_E(eb, mix) : out[i];
        }
    }
    it->s.dly.w = w;
    it->s.dly.ph = (uint8_t)ph;
    it->s.dly.cur = cur;
    it->s.dly.rate = rate;
}

/* Tape's loop (modules.ts delayTape): the echo e times fb (fbf, a float of Q16) through a one-pole low pass (*l) and a
 * high pass (the low pass's output less a slower low pass of it, *h), poles pl and ph; float states in steps of Q16
 * (D-1112), Q16 in and out (rounded) */
HOT int32_t tape_loop(float *l, float *h, int32_t e, float fbf, float pl, float ph)
{
    float v = clampf((float)e * fbf, (float)(32 * ENG_ONE));
    *l += (v - *l) * pl;
    *h += (*l - *h) * ph;
    return round_f(*l - *h);
}

/* the Delay with Tape on (modules.ts delayTape, #660), at any rate (k = 1 << sh): the heads (bit j of mask: head j + 1 at
 * j + 1 times the time, clamped to the line) read the line between two samples at their distance plus the wow and flutter
 * offset (two sines, worked out per block and ramped across it in whole steps), and sound together at 1 / n each. The
 * feedback runs through a one-pole low pass and high pass (DELAY_TAPE_LP / HP, float) and, with the input (through the
 * rate's low pass, dly_aa, at a lower rate), through dly_soft into the line. Distances in 1/256 samples (32 bits). The
 * state in the line's tail: the rate's low pass in words 0..7, Tape's loop filters (A low, A high, B low, B high; float
 * like the low pass's), the wow and flutter phases and the last offset in 8..14.
 * While the time stands and every head stays inside the line for the whole block (the usual case), each head's read point
 * moves by the same amount every sample: q, the distance of the write head's time ahead of the head's in 1/256 samples
 * (modulo the line), steps by 256 less the offset's step, and the read is at q / k. That is the same sample and fraction
 * the general loop works out (floor((W - d) / k) = W / k - ceil(d / k), W a multiple of k), without its multiply and clamp
 * per head. */

/* dly_tape's loop while the time stands and its heads stay inside the line (see there), for pp and nh known at the call,
 * so that each case keeps its state in registers: q the heads' points (1/256 samples, modulo M) and their steps, st the loop
 * filters (A low, A high, B low, B high), ys the input to write */
HOT void tape_fast(const int pp, const int nh, int16_t *buf, uint32_t nl, uint32_t sh, uint32_t *wp, uint32_t *php,
                   int32_t *q, int32_t M, int32_t g, const esig_t *in, const int32_t *yp, esig_t *out,
                   esig_t *outr, uint32_t n, int32_t fb, int32_t mix, float pl, float phq, float *st)
{
    int16_t *bb = buf + nl;
    const uint32_t k1 = (1u << sh) - 1u;
    const int32_t dry = ENG_ONE - mix;
    const float fbf = (float)fb * (1.0f / 65536.0f);
    uint32_t w = *wp, ph = *php, i;
    int32_t q0 = q[0], q1 = nh > 1 ? q[1] : 0, q2 = nh > 2 ? q[2] : 0;
    float lA = st[0], hA = st[1], lB = st[2], hB = st[3];
    const int32_t inc0 = q[3], inc1 = nh > 1 ? q[4] : 0, inc2 = nh > 2 ? q[5] : 0;
    for (i = 0; i < n; i++) {
        int32_t ea, eb = 0, pos, i0, i1, fr;
#define TAPE_HEAD(qj, incj, first)                                                                          \
        pos = (qj) >> sh;                                                                                   \
        i0 = pos >> 8;                                                                                      \
        i1 = i0 + 1 == (int32_t)nl ? 0 : i0 + 1;                                                            \
        fr = pos & 255;                                                                                     \
        ea = (first ? 0 : ea) + (int32_t)buf[i0] * 8 + ((((int32_t)buf[i1] - buf[i0]) * fr) >> 5);           \
        if (pp)                                                                                             \
            eb = (first ? 0 : eb) + (int32_t)bb[i0] * 8 + ((((int32_t)bb[i1] - bb[i0]) * fr) >> 5);         \
        qj += incj;                                                                                         \
        if (qj >= M)                                                                                        \
            qj -= M;
        TAPE_HEAD(q0, inc0, 1)
        if (nh > 1) {
            TAPE_HEAD(q1, inc1, 0)
        }
        if (nh > 2) {
            TAPE_HEAD(q2, inc2, 0)
        }
#undef TAPE_HEAD
        if (nh > 1) {
            ea = mul16(ea, g);
            if (pp)
                eb = mul16(eb, g);
        }
        if (ph == k1) {
            if (pp) {
                bb[w] = DLY_PACK_SOFT(tape_loop(&lB, &hB, ea, fbf, pl, phq));
                buf[w] = DLY_PACK_SOFT(*yp + tape_loop(&lA, &hA, eb, fbf, pl, phq));
            } else
                buf[w] = DLY_PACK_SOFT(*yp + tape_loop(&lA, &hA, ea, fbf, pl, phq));
            yp++;
            ph = 0;
            if (++w == nl)
                w = 0;
        } else
            ph++;
        {
            int32_t dr = mul16(in[i], dry);
            out[i] = dr + MUL_E(ea, mix);
            outr[i] = pp ? dr + MUL_E(eb, mix) : out[i];
        }
    }
    st[0] = lA; st[1] = hA; st[2] = lB; st[3] = hB;
    *wp = w;
    *php = ph;
}

static void __attribute__((noinline)) dly_tape(inst_t *it, const esig_t *in, esig_t *out, esig_t *outr, uint32_t n, int64_t tq, int32_t fb, int32_t mix, int pp, int swell, uint32_t sh, uint32_t len, int32_t wow, uint32_t mask)
{
    const uint32_t k = 1u << sh, H = len / 2u, nl = pp ? H : len;
    const int32_t sub = (int32_t)(256u >> sh), lo8 = (int32_t)k << 8, hi8 = (int32_t)(((nl - 1u) << sh) << 8);
    int16_t *buf = it->s.dly.buf, *bb = buf + H;
    int32_t *tl = (int32_t *)(void *)(buf + len);
    float *tf = (float *)(void *)tl;               /* (the filters' words: float) */
    const float pl = DELAY_TAPE_LP[sh], phq = DELAY_TAPE_HP[sh];
    int32_t hj[3], nh = 0, g;
    float lA = tf[8], hA = tf[9], lB = tf[10], hB = tf[11], fbf;
    int32_t ys[ENG_BLOCK / 2u], *yp = ys;           /* the input at the line's writes (through the rate's low pass) */
    int moving = it->s.dly.cur != tq || it->s.dly.rate;
    uint32_t w = it->s.dly.w, ph = it->s.dly.ph, i, wph, fph;
    int32_t dry = ENG_ONE - mix, rate = it->s.dly.rate, m0 = tl[14], m1, step, cur8;
    int64_t cur = it->s.dly.cur, lo = (int64_t)k << 16, hi = ((int64_t)(nl - 1u) << sh) << 16;
    if (sh)
        dly_aa(tf, DELAY_AA[sh - 1u], in, n, ph, k, ys);
    else
        yp = (int32_t *)in;                         /* (read only) */
    if (swell)
        fb = (int32_t)((int64_t)fb * DELAY_SWELL_NUM / DELAY_SWELL_DEN);
    fbf = (float)fb * (1.0f / 65536.0f);
    if (w >= nl)
        w = 0;
    wph = (uint32_t)tl[12] + DELAY_WOW_INC * n;
    fph = (uint32_t)tl[13] + DELAY_FLUTTER_INC * n;
    tl[12] = (int32_t)wph;
    tl[13] = (int32_t)fph;
    m1 = (int32_t)((((int64_t)DELAY_WOW_D8 * sin_turn(wph) + (int64_t)DELAY_FLUTTER_D8 * sin_turn(fph)) >> 16) * clampi(wow, 0, ENG_ONE) >> 16);
    step = (m1 - m0) / (int32_t)n;
    cur8 = (int32_t)(cur >> 8);
    for (i = 1; i <= 3u; i++)                       /* the heads that sound: their multiples of the time */
        if (mask & (1u << (i - 1u)))
            hj[nh++] = (int32_t)i;
    g = DELAY_HEAD_GAIN[nh];
    if (!moving && step > -256 && step < 256) {
        int32_t q[6], j;                            /* q[j]: head j's point, q[3 + j] its step */
        const int32_t M = (int32_t)((nl << sh) << 8);
        const int32_t W = ((int32_t)(w << sh) + (int32_t)ph - (int32_t)k + 1) << 8;   /* the write head's time, 1/256 samples */
        for (j = 0; j < nh; j++) {
            int32_t d0 = hj[j] * cur8 + m0 + step, d1 = hj[j] * cur8 + m0 + step * (int32_t)n;
            q[3 + j] = 256 - step;
            if (d0 > hi8 && d1 > hi8) {             /* past the line's end the whole block: it plays at the end */
                d0 = hi8;
                q[3 + j] = 256;
            } else if (d0 < lo8 && d1 < lo8) {
                d0 = lo8;
                q[3 + j] = 256;
            } else if (d0 < lo8 || d0 > hi8 || d1 < lo8 || d1 > hi8)
                break;
            q[j] = W - d0;
            if (q[j] < 0)
                q[j] += M;
        }
        if (j == nh) {
            float st[4] = {lA, hA, lB, hB};
            if (pp) {
                if (nh == 1) tape_fast(1, 1, buf, nl, sh, &w, &ph, q, M, g, in, yp, out, outr, n, fb, mix, pl, phq, st);
                else if (nh == 2) tape_fast(1, 2, buf, nl, sh, &w, &ph, q, M, g, in, yp, out, outr, n, fb, mix, pl, phq, st);
                else tape_fast(1, 3, buf, nl, sh, &w, &ph, q, M, g, in, yp, out, outr, n, fb, mix, pl, phq, st);
            } else {
                if (nh == 1) tape_fast(0, 1, buf, nl, sh, &w, &ph, q, M, g, in, yp, out, outr, n, fb, mix, pl, phq, st);
                else if (nh == 2) tape_fast(0, 2, buf, nl, sh, &w, &ph, q, M, g, in, yp, out, outr, n, fb, mix, pl, phq, st);
                else tape_fast(0, 3, buf, nl, sh, &w, &ph, q, M, g, in, yp, out, outr, n, fb, mix, pl, phq, st);
            }
            lA = st[0]; hA = st[1]; lB = st[2]; hB = st[3];
            goto done;
        }
    }
    for (i = 0; i < n; i++) {
        int32_t ea = 0, eb = 0, m = m0 + step * (int32_t)(i + 1u), base = ((int32_t)ph - (int32_t)k + 1) * sub, j;
        if (moving) {
            int64_t diff = tq - cur, cc;
            int32_t st = (int32_t)(diff >> DELAY_GLIDE_SHIFT);
            rate += clampi(clampi(st, -DELAY_GLIDE_MAX, DELAY_GLIDE_MAX) - rate, -DELAY_GLIDE_ACC, DELAY_GLIDE_ACC);
            if (diff > -(1 << DELAY_GLIDE_SHIFT) && diff < 1 << DELAY_GLIDE_SHIFT && rate > -DELAY_GLIDE_ACC && rate < DELAY_GLIDE_ACC) {
                cur = tq;
                rate = 0;
                moving = 0;
            } else {
                cc = cur + rate;
                cur = cc < lo ? lo : cc > hi ? hi : cc;
            }
            cur8 = (int32_t)(cur >> 8);
        }
        for (j = 0; j < nh; j++) {
            int32_t d8, pos, i0, i1, fr;
            d8 = clampi(hj[j] * cur8 + m, lo8, hi8);
            pos = (int32_t)(w << 8) + base - ((d8 + (int32_t)k - 1) >> sh);
            if (pos < 0)
                pos += (int32_t)(nl << 8);
            i0 = pos >> 8;
            i1 = i0 + 1 == (int32_t)nl ? 0 : i0 + 1;
            fr = pos & 255;
            ea += (int32_t)buf[i0] * 8 + ((((int32_t)buf[i1] - buf[i0]) * fr) >> 5);
            if (pp)
                eb += (int32_t)bb[i0] * 8 + ((((int32_t)bb[i1] - bb[i0]) * fr) >> 5);
        }
        if (nh > 1) {
            ea = mul16(ea, g);
            eb = mul16(eb, g);
        }
        if (ph == k - 1u) {
            if (pp) {
                bb[w] = DLY_PACK_SOFT((tape_loop(&lB, &hB, ea, fbf, pl, phq)));
                buf[w] = DLY_PACK_SOFT((*yp + tape_loop(&lA, &hA, eb, fbf, pl, phq)));
            } else
                buf[w] = DLY_PACK_SOFT((*yp + tape_loop(&lA, &hA, ea, fbf, pl, phq)));
            yp++;
            ph = 0;
            if (++w == nl)
                w = 0;
        } else
            ph++;
        {
            int32_t dr = mul16(in[i], dry);
            out[i] = dr + MUL_E(ea, mix);
            outr[i] = pp ? dr + MUL_E(eb, mix) : out[i];
        }
    }
done:
    tf[8] = lA; tf[9] = hA; tf[10] = lB; tf[11] = hB;
    tl[14] = m0 + step * (int32_t)n;
    it->s.dly.w = w;
    it->s.dly.ph = (uint8_t)ph;
    it->s.dly.cur = cur;
    it->s.dly.rate = rate;
}

/* a ring of lo samples at b (w its next write) as a ring of ln (dly_change): every sample keeps its distance behind the
 * write head; a shorter ring drops its oldest samples, a longer one gets silence older than all of them. The new w. */
static uint32_t dly_ring(int16_t *b, uint32_t lo, uint32_t ln, uint32_t w)
{
    uint32_t i;
    if (ln < lo) {
        if (w > ln) {                               /* the oldest are w..lo-1 and 0..w-ln-1: the rest moves down to 0 */
            for (i = 0; i < ln; i++)
                b[i] = b[i + w - ln];
            return 0;
        }
        for (i = w; i < ln; i++)                    /* the oldest are w..w+lo-ln-1 */
            b[i] = b[i + lo - ln];
        return w == ln ? 0 : w;
    }
    if (ln > lo) {
        for (i = lo; i-- > w;)
            b[i + ln - lo] = b[i];
        for (i = w; i < w + ln - lo; i++)
            b[i] = 0;
    }
    return w;
}

/* a new rate or Tape on / off (#659, #660; modules.ts delayChange): the line keeps what it holds. When the line gives its
 * last DELAY_TAIL samples to the filters' state (a lower rate or Tape) or takes them back, its ring (each ping-pong side
 * its half) drops its oldest samples or gets that much silence older than them, so every echo keeps its place (dly_ring),
 * and a new tail starts from silence. A lower rate's low pass coming from 44k starts settled on the input x0 (no step
 * into the line); Tape's state starts from silence. A new rate is a tape changing speed: the read point stays on the same
 * line sample, the line now moving past it at the new rate, so the echoes in it play on pitched by the ratio of the rates,
 * and the read point glides from there to the time (dly_glide: cur in samples, now k_new / k_old times as many). */
static void __attribute__((noinline)) dly_change(inst_t *it, uint32_t sh, int tape, int pp, int32_t x0)
{
    int16_t *buf = it->s.dly.buf;
    const uint32_t len = it->s.dly.len, ko = it->s.dly.rk, kn = 1u << sh;
    const uint32_t lo = ko > 1u || it->s.dly.tp ? len - DELAY_TAIL : len, ln = sh || tape ? len - DELAY_TAIL : len;
    int32_t *tl = (int32_t *)(void *)(buf + len - DELAY_TAIL);
    float *tf = (float *)(void *)tl;               /* (words 0..11, the filters' states: float) */
    uint32_t w = it->s.dly.w, w2, i;
    if (lo != ln) {
        if (!pp)
            w = dly_ring(buf, lo, ln, w < lo ? w : 0u);
        else {
            const uint32_t ho = lo / 2u, hn = ln / 2u;
            if (w >= ho)
                w = 0;
            if (hn < ho) {                         /* A shorter first (it reads up to ho), B shorter, B down to hn */
                w2 = dly_ring(buf, ho, hn, w);
                dly_ring(buf + ho, ho, hn, w);
                for (i = 0; i < hn; i++)
                    buf[hn + i] = buf[ho + i];
            } else {                               /* B up to hn first, B longer, A longer (it writes up to hn) */
                for (i = ho; i-- > 0;)
                    buf[hn + i] = buf[ho + i];
                dly_ring(buf + hn, ho, hn, w);
                w2 = dly_ring(buf, ho, hn, w);
            }
            w = w2;
        }
        it->s.dly.w = w;
    }
    if (ln < lo || (tape && !it->s.dly.tp)) {
        for (i = ln < lo ? 0u : 8u; i < 12u; i++)
            tf[i] = 0.0f;
        for (i = 12; i < DELAY_TAIL / 2u; i++)
            tl[i] = 0;
    }
    if (ko == kn)
        return;
    if (ko == 1u) {
        float x = (float)clampi(x0, -4 * ENG_ONE, 4 * ENG_ONE);   /* (dly_aa's states, settled on x0) */
        for (i = 0; i < 8u; i++)
            tf[i] = x;
    }
    {   /* the read point w - (k - 1 - ph + cur) / k line samples stays, with ph 0 from here */
        int64_t a = ((int64_t)(ko - 1u - it->s.dly.ph) << 16) + it->s.dly.cur, c;
        uint32_t so = ko == 4u ? 2u : ko == 2u ? 1u : 0u;
        c = ((a << sh) >> so) - ((int64_t)(kn - 1u) << 16);
        it->s.dly.cur = c < (int64_t)kn << 16 ? (int64_t)kn << 16 : c;
        it->s.dly.ph = 0;
        /* the line samples behind the read point are the old rate's: they play at the new speed until the read point
         * reaches where the change was, kn - 1 + cur samples (counted in whole blocks), then the glide starts */
        it->s.dly.rate = DLY_HOLD + (int32_t)((it->s.dly.cur >> 16) + kn - 1u);
    }
}

/* free or synced time (see modules.ts); ping-pong splits the buffer in two halves, A (input, left) and B (right), see
 * modules.ts. note: a synced length of its own (DELAY_NOTE_NUM / DEN) in place of the time knob's; swell: the feedback
 * x 198 / 95 and the loop through dly_soft (the loops below, apart, so the plain one stays as it was) */
static void dly_run(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *in = it->in[DELAY_I_IN];
    esig_t *out = it->out[DELAY_O_OUT], *outr = it->out[DELAY_O_R];
    int16_t *buf = it->s.dly.buf;
    uint32_t w, i, d;
    int32_t fb = EF(it, DELAY_P_FB), mix = EF(it, DELAY_P_MIX), dry = ENG_ONE - mix;
    int pp = EF(it, DELAY_P_PINGPONG) >= 32768, swell = EF(it, DELAY_P_SWELL) >= 32768;
    int32_t note = clampi((EF(it, DELAY_P_NOTE) + 32768) >> 16, 0, DELAY_NNOTE - 1);
    /* its rate (#659): step sh keeps every (1 << sh)-th sample (dly_slow); Tape (#660): dly_tape. Either takes the line's
     * last DELAY_TAIL samples for the filters' state; a new rate or Tape on / off keeps the echoes (dly_change) */
    const uint32_t sh = (uint32_t)clampi((EF(it, DELAY_P_RATE) + 32768) >> 16, 0, DELAY_NRATE - 1);
    const int tape = EF(it, DELAY_P_TAPE) >= 32768;
    /* its line (L samples, from its length; ping-pong two halves of H): the time, free or synced, plays up to it (times k) */
    const uint32_t L = sh || tape ? it->s.dly.len - DELAY_TAIL : it->s.dly.len, H = L / 2u;
    int64_t smp, top = ((pp ? (int64_t)H : (int64_t)L) - 1) << sh, tq;
    uint32_t hold = 0;
    if (it->s.dly.rk != 1u << sh || it->s.dly.tp != (uint8_t)tape) {
        if (it->s.dly.rk)
            dly_change(it, sh, tape, pp, in[0]);
        it->s.dly.rk = (uint8_t)(1u << sh);
        it->s.dly.tp = (uint8_t)tape;
    }
    if (it->s.dly.rate >= DLY_HOLD) {   /* a new rate's echoes still play at its speed (dly_change): the read point stands */
        hold = (uint32_t)(it->s.dly.rate - DLY_HOLD);
        it->s.dly.rate = 0;
    }
    w = it->s.dly.w;
    if (nd->conn & (1u << DELAY_I_CLK)) {   /* tempo: the time of the last 24 clock pulses, smoothed */
        const esig_t *clk = it->in[DELAY_I_CLK];
        for (i = 0; i < n; i++) {
            int hi = clk[i] >= 32768;
            it->s.dly.t++;
            if (hi && !it->s.dly.prev) {
                uint32_t k = it->s.dly.seen % DELAY_CLK_PPQN;
                if (it->s.dly.seen >= DELAY_CLK_PPQN) {
                    uint32_t m = it->s.dly.t - it->s.dly.ring[k];
                    if (m >= ENG_SR / 5u && m <= ENG_SR * 3u / 2u)
                        it->s.dly.beat = it->s.dly.seen == DELAY_CLK_PPQN ? m : (uint32_t)((int32_t)it->s.dly.beat + ((int32_t)m - (int32_t)it->s.dly.beat) / 4);
                }
                it->s.dly.ring[k] = it->s.dly.t;
                it->s.dly.seen++;
            }
            it->s.dly.prev = (uint8_t)hi;
        }
    }
    if (EF(it, DELAY_P_SYNC) >= 32768 && note > 0)
        smp = ((int64_t)DELAY_NOTE_NUM[note] * it->s.dly.beat * 2 + DELAY_NOTE_DEN[note]) / ((int64_t)DELAY_NOTE_DEN[note] * 2);
    else if (EF(it, DELAY_P_SYNC) >= 32768) {
        uint32_t div = delay_div(EF(it, DELAY_P_TIME));
        smp = ((int64_t)DELAY_DIV_NUM[div] * it->s.dly.beat * 2 + DELAY_DIV_DEN[div]) / ((int64_t)DELAY_DIV_DEN[div] * 2);
    } else
        smp = ((int64_t)EF(it, DELAY_P_TIME) * ENG_SR + (int64_t)500 * 65536) / (1000 * 65536);   /* round(t_ms / 1000 * sr) */
    d = (uint32_t)(smp < (1 << sh) ? (1 << sh) : smp > top ? top : smp);
    if (it->s.dly.cur == 0 || it->s.dly.cur > top << 16)
        it->s.dly.cur = it->s.dly.cur == 0 ? (int64_t)d << 16 : top << 16;
    tq = hold ? it->s.dly.cur : (int64_t)d << 16;
    if (tape) {
        it->s.dly.w = w;
        dly_tape(it, in, out, outr, n, tq, fb, mix, pp, swell, sh, L, EF(it, DELAY_P_WOW),
                 DELAY_HEAD_MASK[clampi((EF(it, DELAY_P_HEADS) + 32768) >> 16, 0, DELAY_NHEADS - 1)]);
        goto held;
    }
    if (sh) {
        it->s.dly.w = w;
        dly_slow(it, in, out, outr, n, tq, fb, mix, pp, swell, sh, L);
        goto held;
    }
    if (hold || it->s.dly.cur != tq || it->s.dly.rate) {     /* the time moved: glide there (#484), the plain loops below once it has arrived */
        dly_glide(it, in, out, outr, n, tq, fb, mix, pp, swell);
        goto held;
    }
    if (swell) {
        fb = (int32_t)((int64_t)fb * DELAY_SWELL_NUM / DELAY_SWELL_DEN);
        if (w >= (pp ? H : L))
            w = 0;
        for (i = 0; i < n; i++) {
            uint32_t len = pp ? H : L, rp = w >= d ? w - d : w + len - d;
            int32_t ea = (int32_t)buf[rp] * 8, dr = mul16(in[i], dry);
            if (pp) {
                int32_t eb = (int32_t)buf[H + rp] * 8;
                buf[H + w] = dly_pack_fb(dly_soft(MUL_E(ea, fb)));
                buf[w] = dly_pack_fb(dly_soft(in[i] + MUL_E(eb, fb)));
                out[i] = dr + MUL_E(ea, mix);
                outr[i] = dr + MUL_E(eb, mix);
            } else {
                buf[w] = dly_pack_fb(dly_soft(in[i] + MUL_E(ea, fb)));
                out[i] = dr + MUL_E(ea, mix);
                outr[i] = out[i];
            }
            if (++w == len)
                w = 0;
        }
    } else if (!pp) {
        for (i = 0; i < n; i++) {
            uint32_t rp = w >= d ? w - d : w + L - d;
            int32_t r = (int32_t)buf[rp] * 8;
            buf[w] = dly_pack_fb(in[i] + MUL_E(r, fb));
            if (++w == L)
                w = 0;
            out[i] = mul16(in[i], dry) + MUL_E(r, mix);
            outr[i] = out[i];
        }
    } else {
        int16_t *bb = buf + H;
        if (w >= H)
            w = 0;
        for (i = 0; i < n; i++) {
            uint32_t rp = w >= d ? w - d : w + H - d;
            int32_t ea = (int32_t)buf[rp] * 8, eb = (int32_t)bb[rp] * 8, dr = mul16(in[i], dry);
            bb[w] = dly_pack_fb(MUL_E(ea, fb));
            buf[w] = dly_pack_fb(in[i] + MUL_E(eb, fb));
            if (++w == H)
                w = 0;
            out[i] = dr + MUL_E(ea, mix);
            outr[i] = dr + MUL_E(eb, mix);
        }
    }
    it->s.dly.w = w;
held:
    if (hold)
        it->s.dly.rate = hold > n ? DLY_HOLD + (int32_t)(hold - n) : 0;
}
/* A right signal (#1141, a cable into `r` or a stereo cable into `in`) into a Delay or a Chorus (run: its kernel, `mix`
 * its mix): the line hears m = (in + r) / 2, put in the lane's dummy output as its input 0 (every path reads in[i]
 * before it writes an output's sample i), and each side's dry replaces m's in outputs 0 and 1 (the kernel's dry is
 * mul16(input, 1 - mix) everywhere) */
static void fx_lr(const node_t *nd, inst_t *it, uint32_t n, void (*run)(const node_t *, inst_t *, uint32_t), int32_t mix)
{
    const esig_t *l = it->in[0], *r = it->in[DEF_RIN(nd->type)];
    esig_t *m = IT_LANE(nd, it) ? dummy_out1 : dummy_out, *o0 = it->out[0], *o1 = it->out[1];
    int32_t dry = ENG_ONE - mix;
    uint32_t i;
    for (i = 0; i < n; i++)
        m[i] = (l[i] + r[i]) >> 1;
    it->in[0] = m;
    run(nd, it, n);
    it->in[0] = l;
    for (i = 0; i < n; i++) {
        int32_t dm = mul16((l[i] + r[i]) >> 1, dry);
        o0[i] += mul16(l[i], dry) - dm;
        o1[i] += mul16(r[i], dry) - dm;
    }
}
static void m_delay(const node_t *nd, inst_t *it, uint32_t n)
{
    if (nd->conn >> DELAY_I_R & 1u)
        fx_lr(nd, it, n, dly_run, EF(it, DELAY_P_MIX));
    else
        dly_run(nd, it, n);
}

/* ---- reverb: the same Freeverb-style network as modules.ts, int16 (Q13) delay memory, float inside (D-1112) */

/* Reverb (modules.ts `reverb`; freeze holds the tail): an eight-line FDN with a Householder feedback matrix (f_k = t_k - sum(t) / 4), a one-pole
 * damping filter and a decay gain in every line (g_k = 2^(-9.966 L_k / (T sr)): 60 dB in T = 0.2 x 2^(5 size) s), two
 * input diffusion allpasses (g 0.5), a pre-delay of up to 40 ms, and a sine modulation of the read position of lines 0
 * and 1 (mod x 6 samples at 0.5 / 0.83 Hz, linear interpolation). All lines int16 Q13 in one block (RV_LEN). The
 * damping states, the gains and every product are single-precision float, in steps of the lines.
 * D-1109: a tail with no input falls to exactly zero. Rounded to nearest, the int16 line writes hold a quiet tail at a
 * few steps of the lines for ever (about -85 dBFS at size 0.95, -82 with full damping: a write within half a step of
 * its old value keeps it). So the lines play rounded to nearest, as always, until nothing has entered for as long as the
 * loudest tail heard since takes to fall under one step of the lines (reverb_kernel); then they drain: every line write
 * and allpass write is cut toward zero, never up in magnitude. The matrix keeps the lines' energy, the gains below 1
 * take some away every sample, and a float product's rounding (a 2^-24 part of it, under 0.002 of a step) gives back
 * far less than a cut takes, so it reaches zero; the output is the lines' sum, so it is zero then too. A frozen tail
 * never drains. */
static const uint16_t RV_LINE[8] = {331, 439, 547, 661, 773, 881, 991, 1117};
static const uint16_t RV_DIFF[2] = {223, 347};
#define RV_PRE 1764u                 /* 40 ms */
#define RV_GIN (0.125f / 8.0f)       /* the input into every line: 0.125, Q16 steps to steps of the lines */
#define RV_MOD (6 << 16)             /* the modulation depth at mod 1: samples, Q16 */
static const uint32_t RV_MOD_INC[2] = {48696u, 80836u};   /* 0.5 and 0.83 Hz in u32 turns per sample */
#define RV_DB60 9.965784f            /* 3 / log10(2): the octaves of gain lost per T */

/* A slow sine stays in one table interval for many samples. Cache its endpoints, retaining sin_turn's exact interpolation. */
typedef struct { uint32_t index; int32_t first, delta; } slow_sine_t;
HOT int32_t slow_sine(uint32_t ph, slow_sine_t *c)
{
    uint32_t index = ph >> 22, fr = (ph >> 6) & 0xFFFFu;
    if (index != c->index) {
        c->index = index;
        c->first = SIN_T[index];
        c->delta = SIN_T[index + 1u] - c->first;
    }
    return (c->first + (int32_t)(((int64_t)c->delta * fr) >> 16)) >> 14;
}

/* Inline only the sample loop: the fully wet master bus folds away both final mix products, with one block dispatch.
 * Keep setup / gain-cache writes in m_reverb and preserve sample-order stores for aliased input and output.
 * Single-precision float inside (D-1112): the damping states, the products and the matrix in steps of the lines (one
 * step = 8 Q16 steps); the lines, the pre-delay and the allpasses stay int16 and integer. drain (a constant at each
 * call: two copies of the loop) cuts every line write and allpass write toward zero (D-1109), else they are rounded to
 * nearest. The output is the wet sum (fully wet) in Q16. Returns the OR of the wet sum's magnitudes (Q16, under 2^22;
 * not worked out while draining), with RV_HEARD set if an input sample reached RV_QUIET. (Running the lines one at a
 * time over the whole block measured slower on the test rig.) */
#define RV_HEARD 0x80000000u
#ifndef RV_QUIET
#define RV_QUIET 32                  /* -66 dBFS (Q16, a power of two): quieter, an input enters the lines (x 1/8) under
                                      * half a step. Not heard, so a tail that comes back through other modules (Shimmer's
                                      * Granular) still drains */
#endif
HOT uint32_t reverb_samples(inst_t *it, uint32_t n, const esig_t *in, esig_t *out, int16_t *const line[8],
                            int16_t *const ap[2], int16_t *pre, const float g[8],
                            float d, int32_t depth, uint32_t dpre, float gin, const int drain)
{
    uint32_t i, k, peak = 0, heard = 0;
    /* the indices and states in locals (the int16 line writes could alias them in it->s), the lines written out */
    uint32_t li[8], ai0 = it->s.rev.ai[0], ai1 = it->s.rev.ai[1], pi = it->s.rev.pi, ph0 = it->s.rev.ph[0], ph1 = it->s.rev.ph[1];
    float lp[8], t[8], od = 1.0f - d;
    slow_sine_t sine[2] = {{UINT32_MAX, 0, 0}, {UINT32_MAX, 0, 0}};
    for (k = 0; k < 8u; k++) {
        li[k] = it->s.rev.li[k];
        lp[k] = it->s.rev.lp[k];
    }
    for (i = 0; i < n; i++) {
        int32_t x = in[i], u = x, bo, y, q;
        float wet = 0.0f, sum = 0.0f, o, uf;
        heard |= (uint32_t)(x ^ (x >> 31));
        if (dpre) {
            uint32_t rp = pi + RV_PRE - dpre;
            if (rp >= RV_PRE)
                rp -= RV_PRE;
            u = (int32_t)pre[rp] * 8;
        }
        pre[pi] = dly_pack(x);
        if (++pi == RV_PRE)
            pi = 0;
        bo = (int32_t)ap[0][ai0] * 8;                                   /* input diffusion */
        y = bo - u;
        ap[0][ai0] = drain ? dly_pack_fb(u + (bo >> 1)) : dly_pack(u + (bo >> 1));
        if (++ai0 == 223u)
            ai0 = 0;
        u = y;
        bo = (int32_t)ap[1][ai1] * 8;
        y = bo - u;
        ap[1][ai1] = drain ? dly_pack_fb(u + (bo >> 1)) : dly_pack(u + (bo >> 1));
        if (++ai1 == 347u)
            ai1 = 0;
        u = y;
        uf = (float)u * gin;
#define RV_DAMP(k)                                                                      \
        wet += o;                                                                   \
        lp[k] = o * od + lp[k] * d;                                                 \
        t[k] = lp[k] * g[k];                                                        \
        sum += t[k];
#define RV_MODTAP(k, ph)                                                                \
        {                                                                          \
            const uint32_t L = RV_LINE[k], w = li[k];                               \
            int32_t sn = slow_sine(ph, &sine[k]);                                   \
            int32_t dl = (int32_t)((L - 2u) << 16) - mulq(depth, 32768 + (sn >> 1), 16);   /* the delay, samples Q16 */ \
            uint32_t di = (uint32_t)dl >> 16, fr = (uint32_t)dl & 0xFFFFu, ra = w + L - di, rb;   \
            float a;                                                                \
            if (ra >= L)                                                            \
                ra -= L;                                                            \
            rb = ra ? ra - 1u : L - 1u;                                             \
            a = (float)line[k][ra];                                                 \
            o = a + ((float)line[k][rb] - a) * ((float)fr * (1.0f / 65536.0f));     \
        }                                                                          \
        RV_DAMP(k)
#define RV_TAP(k)                                                                       \
        o = (float)line[k][li[k]];                                                  \
        RV_DAMP(k)
        if (depth > 0) {
            RV_MODTAP(0, ph0)
            RV_MODTAP(1, ph1)
        } else {
            /* (the fixed taps' reads when modulation is off) */
            RV_TAP(0) RV_TAP(1)
        }
        RV_TAP(2) RV_TAP(3) RV_TAP(4) RV_TAP(5) RV_TAP(6) RV_TAP(7)
#undef RV_TAP
#undef RV_MODTAP
#undef RV_DAMP
        /* the matrix's feedback t_k - sum / 4 plus the input; drain: cut toward zero (the conversion's own rounding) */
        sum = sum * 0.25f - uf;
        /* Constant indices, as in the taps above: keep line lengths and feedback values visible to the compiler. */
#define RV_WRITE(k)                                                                     \
        {                                                                          \
            uint32_t w = li[k];                                                     \
            float v = clampf(t[k] - sum, 32767.0f);                                 \
            line[k][w] = (int16_t)(drain ? (int32_t)v : round_f(v));                \
            if (++w == RV_LINE[k])                                                  \
                w = 0;                                                             \
            li[k] = w;                                                             \
        }
        RV_WRITE(0) RV_WRITE(1) RV_WRITE(2) RV_WRITE(3)
        RV_WRITE(4) RV_WRITE(5) RV_WRITE(6) RV_WRITE(7)
#undef RV_WRITE
        ph0 += RV_MOD_INC[0];
        ph1 += RV_MOD_INC[1];
        q = round_f(wet * 4.0f);                    /* Q16: the lines' sum x RV_GOUT (8 x 0.5) */
        out[i] = q;
        if (!drain)
            peak |= (uint32_t)(q ^ (q >> 31)) * 2u;
    }
    for (k = 0; k < 8u; k++) {
        it->s.rev.li[k] = (uint16_t)li[k];
        it->s.rev.lp[k] = lp[k];
    }
    it->s.rev.ai[0] = (uint16_t)ai0;
    it->s.rev.ai[1] = (uint16_t)ai1;
    it->s.rev.pi = (uint16_t)pi;
    it->s.rev.ph[0] = ph0;
    it->s.rev.ph[1] = ph1;
    return (heard >= RV_QUIET ? RV_HEARD : 0u) | peak;
}

/* D-1103: the Reverb's lines hear its input one block (ENG_BLOCK samples) late, with the settings it had in the block
 * before; its dry signal is on time. The last ENG_BLOCK inputs wait in a ring after the lines (RV_RING). reverb_kernel
 * turns this block's share of them into the wet signal, in place, before the module's turn: a two-core schedule runs it
 * as an item of its own with nothing to wait for (sched_build), else m_reverb runs it first. m_reverb then mixes the wet
 * with this block's dry input, keeps that input in the ring and its settings (kp) for the next block. */
#define RV_RING(it) ((int32_t *)((it)->s.rev.buf + RV_LEN))
/* the decay gains for the effective size and freeze, cached until either changes (reverb_kernel) */
/* (noinline: out of line as when it had two callers, so reverb_kernel, in NOINIT's fast code, stays its size) */
static __attribute__((noinline)) void reverb_gains(inst_t *it, int32_t size, int frz)
{
    uint32_t k;
    if (!it->s.rev.gains_ok || it->s.rev.size != size || it->s.rev.frozen != frz) {
        /* T sr: the samples a line takes to fall 60 dB, T = 0.2 x 2^(5 size) s, at least 0.2 s (D-1114: never zero) */
        float tsr = 0.2f * (float)ENG_SR * exp2_f((float)size * (5.0f / 65536.0f)), e = -RV_DB60 / tsr;
        for (k = 0; k < 8u; k++)
            it->s.rev.gain[k] = frz ? 1.0f : exp2_f(e * (float)RV_LINE[k]);
        it->s.rev.hold = (uint16_t)(tsr * 0.10034f);  /* samples to fall 6.02 dB: T x 0.1003 */
        it->s.rev.size = size;
        it->s.rev.frozen = (uint8_t)frz;
        it->s.rev.gains_ok = 1;
    }
}

static __attribute__((noinline)) void reverb_kernel(inst_t *it, uint32_t n)   /* (one copy for both callers) */
{
    int16_t *base = it->s.rev.buf, *line[8], *ap[2], *pre;
    const int32_t *kp = it->s.rev.kp;
    float d = (float)kp[REVERB_P_DAMP] * (0.8f / 65536.0f), g[8];   /* damp x 0.8 */
    int32_t depth = mul16(kp[REVERB_P_MOD], RV_MOD), size = kp[REVERB_P_SIZE], *ring = RV_RING(it);
    uint32_t dpre = (uint32_t)((mulq(kp[REVERB_P_PRE], ENG_SR, 16) + 500) / 1000), k, off = 0, a, hw = it->s.rev.hw, n0 = n, st = 0;
    int frz = kp[REVERB_P_FREEZE] >= 32768, drain;   /* freeze: every gain 1, no damping, nothing new into the lines */
    float gin = frz ? 0.0f : RV_GIN;
    if (frz)
        d = 0.0f;
    reverb_gains(it, size, frz);
    /* D-1109: drain once nothing has entered for as long as the loudest wet sum heard since (oct: its bits above one step
     * of the lines) takes to fall under one step, plus RV_LEN; until something enters again. Never while frozen. */
    drain = !frz && (uint32_t)it->s.rev.still * 16u >= (uint32_t)it->s.rev.hold * it->s.rev.oct + RV_LEN;
    if (dpre > RV_PRE - 1u)
        dpre = RV_PRE - 1u;
    for (k = 0; k < 8u; k++) {
        g[k] = it->s.rev.gain[k];
        line[k] = base + off;
        off += RV_LINE[k];
    }
    for (k = 0; k < 2u; k++) {
        ap[k] = base + off;
        off += RV_DIFF[k];
    }
    pre = base + off;
    while (n) {                                  /* (the ring's end, then its start: a block shorter than ENG_BLOCK) */
        a = ENG_BLOCK - hw < n ? ENG_BLOCK - hw : n;
        st |= drain ? reverb_samples(it, a, ring + hw, ring + hw, line, ap, pre, g, d, depth, dpre, gin, 1)
                    : reverb_samples(it, a, ring + hw, ring + hw, line, ap, pre, g, d, depth, dpre, gin, 0);
        n -= a;
        hw = hw + a == ENG_BLOCK ? 0u : hw + a;
    }
    {
        /* the wet sum's peak shared over its eight lines, in steps of the lines (Q16 / 8 / 8) */
        uint32_t pk = (st & ~RV_HEARD) >> 6, bits = pk ? 32u - (uint32_t)__builtin_clz(pk) : 0u;
        if (frz || (st & RV_HEARD)) {            /* (frozen: the held tail's level, for when it is let go) */
            it->s.rev.still = 0;
            it->s.rev.oct = (uint16_t)bits;
        } else if (!drain) {
            it->s.rev.still = (uint16_t)(it->s.rev.still + (n0 >> 4) < 0xFFFFu ? it->s.rev.still + (n0 >> 4) : 0xFFFFu);
            if (bits > it->s.rev.oct)
                it->s.rev.oct = (uint16_t)bits;
        }
    }
}
/* a right signal (#1141: a cable into `r`, or a stereo cable into `in`): the lines hear (in + r) / 2, `out` and `r` each
 * their own dry and the same (mono) wet; without one `r` is `out` */
static void m_reverb(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *in = it->in[REVERB_I_IN], *inr = it->in[REVERB_I_R];
    esig_t *out = it->out[0], *outr = it->out[REVERB_O_R];
    int32_t mix = EF(it, REVERB_P_MIX), dry = ENG_ONE - mix, *ring = RV_RING(it);
    uint32_t i, k, hw;
    if (!it->s.rev.kdone)
        reverb_kernel(it, n);
    it->s.rev.kdone = 0;
    hw = it->s.rev.hw;
    if (nd->conn >> REVERB_I_R & 1u)
        for (i = 0; i < n; i++) {
            int32_t w = mulr(ring[hw], mix, 16);
            ring[hw] = (in[i] + inr[i]) >> 1;
            out[i] = mulr(in[i], dry, 16) + w;
            outr[i] = mulr(inr[i], dry, 16) + w;
            hw = hw + 1u == ENG_BLOCK ? 0u : hw + 1u;
        }
    else {
        for (i = 0; i < n; i++) {
            int32_t w = ring[hw];
            ring[hw] = in[i];
            out[i] = mulr(in[i], dry, 16) + mulr(w, mix, 16);
            hw = hw + 1u == ENG_BLOCK ? 0u : hw + 1u;
        }
        if (!IS_DUMMY(outr))
            for (i = 0; i < n; i++)
                outr[i] = out[i];
    }
    it->s.rev.hw = (uint8_t)hw;
    for (k = 0; k < 6u; k++)
        it->s.rev.kp[k] = EF(it, k);
}

/* The level / rate envelope (modules.ts env): three segments to l1 l2 l3 in r1 r2 r3 on the gate, hold l3, release to l4
 * in r4. Rising: linear at the rate that covers 0..1 in r (the ADSR attack); falling: 99 % in r (the ADSR decay), then the
 * segment ends (the last 1 % is stepped), or with `curve` lin (#689, format 56) linear at the rising rate. Q30. */
static void m_env(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *gate = it->in[ENV_I_GATE];
    esig_t *out = it->out[0];
    int32_t lv[6], inc[6], k[6], v = it->s.env.v;
    uint32_t len[6], tt = it->s.env.t;
    uint8_t stage = it->s.env.stage, prev = it->s.env.prev;
    uint32_t i, st;
    int shot = EF(it, ENV_P_SHOT) >= 32768;   /* one-shot: the gate only starts it, the segments run through, then the release */
    int lin = EF(it, ENV_P_CURVE) >= 32768;   /* curve lin (#689): a falling segment is linear too, at the rising one's rate */
    static const uint8_t LP[6] = {ENV_P_L4, ENV_P_L1, ENV_P_L2, ENV_P_L3, ENV_P_L3, ENV_P_L4};
    static const uint8_t RP[6] = {0, ENV_P_R1, ENV_P_R2, ENV_P_R3, 0, ENV_P_R4};
    static const uint8_t SL[6] = {0, 0, 1, 2, 0, 3};   /* the segment's cache slot */
    for (st = 0; st < 6u; st++) {
        uint32_t sl = SL[st];
        int32_t r;
        lv[st] = EF(it, LP[st]) << 14;
        if (st == 0 || st == 4) {
            inc[st] = k[st] = 0;
            len[st] = 1;
            continue;
        }
        r = EF(it, RP[st]);
        if (!(it->s.env.ok >> sl & 1u) || it->s.env.rk[sl] != r) {   /* the divisions only when the rate changed */
            uint64_t tsr = ((uint64_t)(uint32_t)r * ENG_SR + 32768u) >> 16;   /* round(r * sr) samples */
            if (tsr < 1u)
                tsr = 1u;
            it->s.env.len[sl] = (uint32_t)tsr;
            it->s.env.inc[sl] = (int32_t)((1ull << 30) / tsr);
            it->s.env.k[sl] = env_rate_n((uint32_t)tsr);
            it->s.env.rk[sl] = r;
            it->s.env.ok |= (uint8_t)(1u << sl);
        }
        len[st] = it->s.env.len[sl];
        inc[st] = it->s.env.inc[sl];
        k[st] = it->s.env.k[sl];
    }
    for (i = 0; i < n; i++) {
        uint8_t g = gate[i] > 32768 ? 1 : 0;
        uint32_t guard;
        if (g && !prev) {
            stage = 1;
            tt = 0;
        } else if (!g && prev && !shot) {
            stage = 5;
            tt = 0;
        }
        prev = g;
        if (stage == 0 || stage == 4) {           /* resting or holding: one level until the gate changes (#781) */
            int32_t o;
            v = lv[stage];
            o = v >> 14;
            out[i] = o;
            while (i + 1u < n && (gate[i + 1u] > 32768) == g)
                out[++i] = o;
            continue;
        } else {                                  /* inside a segment: run it until the gate changes or the sample that
                                                   * ends it, which takes the steps below */
            const int32_t t = lv[stage], d = inc[stage], kk = k[stage];
            const uint32_t ln = len[stage];
            int32_t kq = -1;                      /* kk for a stretch (#806), when first used */
            int ran = 0;
            if (v < t)                            /* rising: the plain loop (a stretch check in it slowed it, #806) */
                while (v + d < t) {
                    tt++;
                    v += d;
                    out[i] = v >> 14;
                    if (i + 1u >= n || (gate[i + 1u] > 32768) != g) {
                        ran = 1;
                        break;
                    }
                    i++;
                }
            else if (lin)                         /* falling, linear: as rising (no stretch: a linear step costs as little) */
                while (v - d > t) {
                    tt++;
                    v -= d;
                    out[i] = v >> 14;
                    if (i + 1u >= n || (gate[i + 1u] > 32768) != g) {
                        ran = 1;
                        break;
                    }
                    i++;
                }
            else
                while (tt + 1u < ln) {
                    if (!(i & (ENG_CTL - 1u)) && i + ENG_CTL <= n && tt + ENG_CTL < ln) {
                        if (ctl_keeps(gate + i, g)) {   /* #806: a falling stretch at once, no edge inside it, the segment on past it */
                            int32_t v1;
                            if (kq < 0)
                                kq = ctl_rate(kk);
                            v1 = v + mulq(t - v, kq, 30);
                            ctl_ramp30(out + i, v, v1);
                            v = v1;
                            tt += ENG_CTL;
                            i += ENG_CTL - 1u;
                            if (i + 1u >= n || (gate[i + 1u] > 32768) != g) {
                                ran = 1;
                                break;
                            }
                            i++;
                            continue;
                        }
                    }
                    tt++;
                    v += mulq(t - v, kk, 30);
                    out[i] = v >> 14;
                    if (i + 1u >= n || (gate[i + 1u] > 32768) != g) {
                        ran = 1;
                        break;
                    }
                    i++;
                }
            if (ran)
                continue;
        }
        for (guard = 0; guard < 4u; guard++) {
            int32_t t;
            if (stage == 0 || stage == 4) {
                v = lv[stage];
                break;
            }
            t = lv[stage];
            tt++;
            if (v < t) {
                v += inc[stage];
                if (v < t)
                    break;
            } else if (lin ? v - inc[stage] > t : tt < len[stage]) {
                v = lin ? v - inc[stage] : v + mulq(t - v, k[stage], 30);
                break;
            }
            v = t;
            stage = stage == 5 ? 0 : stage == 3 && shot ? 5 : (uint8_t)(stage + 1);
            tt = 0;
        }
        out[i] = v >> 14;
    }
    it->s.env.t = tt;
    it->s.env.v = v;
    it->s.env.stage = stage;
    it->s.env.prev = prev;
}

/* The eight-step envelope (modules.ts env8): step k runs to lk in rk by m_env's segment rules; the gate starts step 1, the
 * sustain step's level holds while it stays up, its fall jumps to the step after the sustain (sus = end: rest), the end
 * step's level is where it rests. Sus off or past the end: every step runs through, the gate's fall does nothing. Stage
 * 0 resting, 1..8 the steps, ENV8_HOLD holding. Q30. */
#define ENV8_HOLD 9u
static void env8_rates(inst_t *it, uint32_t st)
{
    int32_t r = EF(it, ENV8_P_R1 + 2u * (st - 1u));
    uint64_t tsr = ((uint64_t)(uint32_t)r * ENG_SR + 32768u) >> 16;   /* round(r * sr) samples */
    if (tsr < 1u)
        tsr = 1u;
    it->s.env8.len = (uint32_t)tsr;
    it->s.env8.inc = (int32_t)((1ull << 30) / tsr);
    it->s.env8.k = env_rate_n((uint32_t)tsr);
    it->s.env8.rk = r;
    it->s.env8.cst = (uint8_t)st;
}
static void m_env8(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *gate = it->in[ENV8_I_GATE];
    esig_t *out = it->out[0];
    const int32_t *eff = it->eff;
    int32_t v = it->s.env8.v;
    uint32_t tt = it->s.env8.t, i;
    uint32_t end = (uint32_t)clampi((eff[ENV8_P_END] + 32768) >> 16, 1, 8);
    uint32_t hs = (uint32_t)clampi((eff[ENV8_P_SUS] + 32768) >> 16, 0, 8);
    uint8_t stage = it->s.env8.stage, prev = it->s.env8.prev;
    int32_t inc, k, lrest, lhold;
    uint32_t len, cst;
    (void)nd;
    if (hs > end)
        hs = 0;
    if (it->s.env8.cst && it->s.env8.rk != eff[ENV8_P_R1 + 2u * (it->s.env8.cst - 1u)])
        it->s.env8.cst = 0;                       /* the cached step's rate moved */
    /* the cached step's rates and the resting / holding levels in locals: out[] might alias it->s, so the compiler would
     * read them again every sample (#781) */
    cst = it->s.env8.cst;
    inc = it->s.env8.inc;
    k = it->s.env8.k;
    len = it->s.env8.len;
    lrest = eff[ENV8_P_L1 + 2u * (end - 1u)] << 14;
    lhold = hs ? eff[ENV8_P_L1 + 2u * (hs - 1u)] << 14 : 0;
    for (i = 0; i < n; i++) {
        uint8_t g = gate[i] > 32768 ? 1 : 0;
        uint32_t guard;
        if (g && !prev) {
            stage = 1;
            tt = 0;
        } else if (!g && prev && hs && (stage == ENV8_HOLD || (stage >= 1u && stage <= hs))) {
            stage = (uint8_t)(hs < end ? hs + 1u : 0u);
            tt = 0;
        }
        prev = g;
        if (stage == ENV8_HOLD && !hs)
            stage = 0;                            /* the sustain was switched off while holding: rest */
        if (stage == 0 || stage == ENV8_HOLD) {   /* resting or holding: one level until the gate changes */
            int32_t o;
            v = stage ? lhold : lrest;
            o = v >> 14;
            out[i] = o;
            while (i + 1u < n && (gate[i + 1u] > 32768) == g)
                out[++i] = o;
            continue;
        }
        if (stage <= end && stage == cst) {       /* inside a step with its rates cached: run it until the gate changes or
                                                   * the sample that ends it, which takes the steps below */
            const int32_t t = eff[ENV8_P_L1 + 2u * (stage - 1u)] << 14;
            int32_t kq = -1;                      /* k for a stretch (#806), when first used */
            int ran = 0;
            if (v < t)                            /* rising: the plain loop (as m_env) */
                while (v + inc < t) {
                    tt++;
                    v += inc;
                    out[i] = v >> 14;
                    if (i + 1u >= n || (gate[i + 1u] > 32768) != g) {
                        ran = 1;
                        break;
                    }
                    i++;
                }
            else
                while (tt + 1u < len) {
                    if (!(i & (ENG_CTL - 1u)) && i + ENG_CTL <= n && tt + ENG_CTL < len) {
                        if (ctl_keeps(gate + i, g)) {   /* #806: as m_env */
                            int32_t v1;
                            if (kq < 0)
                                kq = ctl_rate(k);
                            v1 = v + mulq(t - v, kq, 30);
                            ctl_ramp30(out + i, v, v1);
                            v = v1;
                            tt += ENG_CTL;
                            i += ENG_CTL - 1u;
                            if (i + 1u >= n || (gate[i + 1u] > 32768) != g) {
                                ran = 1;
                                break;
                            }
                            i++;
                            continue;
                        }
                    }
                    tt++;
                    v += mulq(t - v, k, 30);
                    out[i] = v >> 14;
                    if (i + 1u >= n || (gate[i + 1u] > 32768) != g) {
                        ran = 1;
                        break;
                    }
                    i++;
                }
            if (ran)
                continue;
        }
        for (guard = 0; guard < 10u; guard++) {
            int32_t t;
            uint32_t st = stage;
            if (st == 0) {
                v = lrest;
                break;
            }
            if (st == ENV8_HOLD) {
                if (hs) {
                    v = lhold;
                    break;
                }
                stage = 0;
                continue;
            }
            if (st > end) {
                stage = 0;                        /* the end was moved before this step */
                continue;
            }
            if (cst != st) {
                env8_rates(it, st);
                cst = st;
                inc = it->s.env8.inc;
                k = it->s.env8.k;
                len = it->s.env8.len;
            }
            t = eff[ENV8_P_L1 + 2u * (st - 1u)] << 14;
            tt++;
            if (v < t) {
                v += inc;
                if (v < t)
                    break;
            } else if (tt < len) {
                v += mulq(t - v, k, 30);
                break;
            }
            v = t;
            stage = (uint8_t)(st == hs && g ? ENV8_HOLD : st == end ? 0u : st + 1u);
            tt = 0;
        }
        out[i] = v >> 14;
    }
    it->s.env8.t = tt;
    it->s.env8.v = v;
    it->s.env8.stage = stage;
    it->s.env8.prev = prev;
}

#define LOG2_1000 9.9657843f                /* log2(1000): decay is the time to -60 dB */

/* The String's and the Comb filter's loop (modules.ts string, comb; it->s.str): a delay line of one period, read with
 * linear interpolation, through a one-pole damping lowpass, times the loop gain k (the String's decay, the Comb's
 * feedback), plus the input, held to +-2 and written back. The line is int16 with a shared exponent ex (0..STR_EXMAX):
 * a sample q stands for q 2^-(14 + ex). After every whole line written (STR_LEN samples) whose largest sample is under
 * 2^13 the exponent goes up to keep it under 2^14 (2^12 while an input feeds it), so as a ring falls its 15 bits cover
 * the ring's own level, down to steps of 2^-30; a write too large takes it back down. The samples written before a
 * change are read shifted until they are written over (str_unzone). No extra memory: the line stays
 * int16. The loop runs in Q30. The product lp k is cut toward zero and the one-pole never steps past its input, so
 * neither grows a sample. Written to the line at ex < STR_EXMAX, a sample is rounded to the nearest step and the
 * remainder carried into the next one (error feedback: no step is lost on average, so the decay follows the reference's
 * to the Q16 output's own floor); at STR_EXMAX it is kept whole, and the loop can only shrink: lp k cut toward zero is
 * at least one step smaller than the largest sample, so a ring with no input falls to exactly zero (D-1109; #969: a
 * Q13 line with rounded Q16 products held a quiet ring for ever, at -78 dBFS for a 10 s String). Error feedback can
 * hold a small pattern up (a remainder carried into the neighbouring sample); the stall guard catches it: when a whole
 * line's largest sample has not fallen and nothing came in, the next whole line is written cut toward zero instead.
 * Period, damping and k are set once per block from the block's first pitch. */
#define STR_EXMAX 16
#define STR_TOP 0x7FFE0000   /* +-2 in Q30 less two steps of the line at ex 0, so a carried remainder cannot overflow it */

static int32_t str_period(int32_t pitch)   /* Q16 samples, 2 .. STR_LEN - 2 */
{
    uint32_t dt = exp2_scale(INC_C4, pitch);
    uint64_t p = (1ull << 48) / (dt ? dt : 1u);
    return (int32_t)clampi(p > 0x7FFFFFFFu ? 0x7FFFFFFF : (int64_t)p, 2 << 16, (int32_t)(STR_LEN - 2u) << 16);
}

/* A sample of the line at another exponent: shifted up k bits, or down -k cut toward zero */
static inline int32_t str_conv(int32_t v, int32_t k)
{
    return k > 0 ? v * (1 << k) : v >= 0 ? v >> -k : -(-v >> -k);
}

/* A change of the line's exponent is spread over the next STR_LEN writes: the samples written before it (the old zone,
 * the cnt oldest from the write position w) are read shifted by zk bits (str_conv) until they are written over, so no
 * block pays for shifting the whole line. This shifts what is left of the old zone at once (a change while one is still
 * spreading). */
static void __attribute__((noinline)) str_unzone(int16_t *b, uint32_t w, uint32_t cnt, int32_t zk)
{
    while (cnt--) {
        b[w] = (int16_t)str_conv(b[w], zk);
        w = w + 1u == STR_LEN ? 0u : w + 1u;
    }
}

/* the one-pole's step when r - lp does not fit 32 bits (a swing of more than 2 within its memory) */
static int32_t __attribute__((noinline)) str_lp_far(int32_t r, int32_t lp, int32_t cl)
{
    int64_t m = ((int64_t)r - lp) * cl;
    return (int32_t)(lp + ((m + (m > 0 ? 0xFFFF : 0)) >> 16));
}

/* One block through the loop: x in, out = x dry + y wet (Q16). Period, damping and k once per block. */
static void __attribute__((noinline)) str_run(inst_t *it, const esig_t *x, esig_t *out, uint32_t n, int32_t per, int32_t damp, int32_t k,
                                              int32_t dry, int32_t wet)
{
    int16_t *b = it->s.str.buf;
    int32_t cl = ENG_ONE - mul16(damp, 58982);                            /* 1 - 0.9 damp */
    int32_t d = per - (int32_t)((float)(ENG_ONE - cl) * 65536.0f / (float)cl);   /* less the one-pole's low-frequency delay (cl >= 0.1) */
    int32_t lp = it->s.str.lp, err = it->s.str.err, ex = it->s.str.ex, peak = it->s.str.peak, cnt = it->s.str.cnt, v1;
    int32_t inp = it->s.str.mode & 2u, passive = it->s.str.mode & 1u, restart = 0, w4 = wet * 4, zk = it->s.str.zk, fr, s, rnd, cut, emask, sh;
    uint32_t c32 = cl >= ENG_ONE ? 0xFFFFFFFFu : (uint32_t)cl << 16, w = it->s.str.w, zc = it->s.str.zc, zold = 0, rp, di, f, i;   /* c32: cl, Q32 */
    if (d < ENG_ONE)
        d = ENG_ONE;
    di = (uint32_t)d >> 16;
    fr = d & 0xFFFF;
    s = 16 - ex;                                                          /* a line step, in Q30 steps: 2^s */
    f = (uint32_t)fr << s;                                                /* the fraction, so (v1 - v0) f >> 16 is Q30 */
    rnd = s && !passive ? 1 << (s - 1) : 0;                               /* writes to nearest with error feedback, */
    cut = rnd ? 0 : (1 << s) - 1;                                         /* or cut toward zero */
    emask = rnd ? -1 : 0;
    err &= emask;
    rp = w >= di ? w - di : w + STR_LEN - di;                             /* the read position, and the sample before it */
    v1 = b[rp ? rp - 1u : STR_LEN - 1u];
    if (zk) {                                                             /* the old zone: samples di or more writes older than */
        zold = di > zc ? di - zc : 0u;                                    /* the change, read shifted (str_unzone) */
        if (di + 1u > zc)
            v1 = str_conv(v1, zk);
    }
    for (i = 0; i < n; i++) {
        int32_t xi = x[i], v0 = b[rp], r, dist, y, a, q;
        int64_t m;
        if (i < zold)
            v0 = str_conv(v0, zk);
        /* Q30, between v0 and v1 (the terms alone can pass 32 bits at ex 0: summed modulo 2^32) */
        r = (int32_t)((uint32_t)v0 * (1u << s) + (uint32_t)(((int64_t)(v1 - v0) * f) >> 16));
        if (__builtin_sub_overflow(r, lp, &dist))
            lp = str_lp_far(r, lp, cl);
        else {                                                            /* a step of at least one toward r, never past it */
            int32_t h = (int32_t)(((int64_t)(dist < 0 ? dist : -dist) * c32) >> 32);
            lp += dist < 0 ? h : -h;
        }
        m = (int64_t)lp * k;
        y = (int32_t)((m + ((m >> 63) & 0xFFFF)) >> 16);                 /* lp k cut toward zero */
        if (xi) {                                                         /* (with no input |y| < |lp| < 2: no clamp) */
            m = (int64_t)y + ((int64_t)xi << 14);
            y = (int32_t)(m > STR_TOP ? STR_TOP : m < -STR_TOP ? -STR_TOP : m);
        }
        a = y + err;
        q = (a + rnd + ((a >> 31) & cut)) >> s;
        if ((uint32_t)(q + 32767) > 65534u) {                             /* too large for the line's exponent: */
            sh = 34 - (int32_t)__builtin_clz((uint32_t)(q < 0 ? -q : q) >> 15);   /* the line shifted down, 2 bits to spare */
            sh = sh < ex ? sh : ex;
            if (zk && zc + i < STR_LEN)                                   /* (a change still spreading: finished first) */
                str_unzone(b, w, STR_LEN - (zc + i), zk);
            zk = -sh;                                                     /* spread over the next STR_LEN writes */
            zc = -i;
            zold = i + di;
            v0 = str_conv(v0, zk);                                        /* (carried as the next sample's v1) */
            ex -= sh;
            s = 16 - ex;
            f = (uint32_t)fr << s;
            rnd = s ? 1 << (s - 1) : 0;
            cut = rnd ? 0 : (1 << s) - 1;
            emask = rnd ? -1 : 0;
            q = clampi((a + rnd + ((a >> 31) & cut)) >> s, -32767, 32767);
            passive = 0;
            restart = 1;                                                  /* a new window from here, the guard off */
            peak = 0;
            cnt = -(int32_t)i - 1;
        }
        err = (a - q * (1 << s)) & emask;
        b[w] = (int16_t)q;
        w = w + 1u == STR_LEN ? 0u : w + 1u;
        rp = rp + 1u == STR_LEN ? 0u : rp + 1u;
        v1 = v0;                                                          /* (rp's sample: the write went di ahead of it) */
        q = q < 0 ? -q : q;
        if (q > peak)
            peak = q;
        inp |= xi;
        m = (int64_t)y * w4;                                              /* y wet, Q16, rounded */
        out[i] = (dry ? mul16(xi, dry) : 0) + (int32_t)(m >> 32) + (int32_t)((uint32_t)m >> 31);
    }
    /* after every whole line written (STR_LEN samples) since the window began, the stall guard and the shift up: the
     * largest sample of that line is the largest the line holds */
    cnt += (int32_t)n;
    if (zk && (zc += n) >= STR_LEN)
        zk = 0;
    if (restart)
        it->s.str.ppeak = 0xFFFFu;
    else if (cnt >= (int32_t)STR_LEN) {
        passive = !inp && peak && peak >= it->s.str.ppeak;
        if (!peak)
            ex = STR_EXMAX;
        else {
            sh = (inp ? 12 : 14) - (32 - (int32_t)__builtin_clz((uint32_t)peak));   /* under 2^14, or 2^12 while fed: room to grow */
            sh = sh < STR_EXMAX - ex ? sh : STR_EXMAX - ex;
            if (sh > 0) {                                                 /* (spread over the next STR_LEN writes) */
                zk = sh;
                zc = 0;
                ex += sh;
                peak <<= sh;
            }
        }
        it->s.str.ppeak = (uint16_t)peak;
        peak = 0;
        inp = 0;
        cnt = 0;
    }
    it->s.str.w = w;
    it->s.str.lp = lp;
    it->s.str.err = err;
    it->s.str.cnt = cnt;
    it->s.str.peak = (uint16_t)peak;
    it->s.str.ex = (uint8_t)ex;
    it->s.str.zk = (uint8_t)zk;
    it->s.str.zc = (uint16_t)(zk ? zc : 0u);
    it->s.str.mode = (uint8_t)(passive | (inp ? 2u : 0u));
}

/* The plucked string (modules.ts string): the loop above with k = the loop gain for `decay`. A rising gate fires a
 * burst of one period. */
static void m_string(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *pitch = it->in[STRING_I_PITCH], *gate = it->in[STRING_I_GATE], *exc = it->in[STRING_I_EXC];
    esig_t *out = it->out[0];
    uint32_t seed = it->s.str.seed, i;
    int32_t per = str_period(pitch[0] + EF(it, STRING_P_COARSE) / 12), g, bl, kind = round_q16(EF(it, STRING_P_BURST));
    int32_t s1 = it->s.str.s1, burst = it->s.str.burst, blen = it->s.str.blen;
    float ds = (float)EF(it, STRING_P_DECAY) * ((float)ENG_SR / 65536.0f);   /* decay x sr: at least 2205 (0.05 s), held to 1 (D-1114) */
    g = (int32_t)(exp2_f(-LOG2_1000 * (float)per * (1.0f / 65536.0f) / (ds > 1.0f ? ds : 1.0f)) * 65536.0f);   /* Q16 */
    bl = (per + 32768) >> 16;
    for (i = 0; i < n; i++) {                                             /* the excitation, into out */
        int32_t x = exc[i];
        if (gate[i] >= 32768 && s1 < 32768) {
            burst = bl;
            blen = bl;
        }
        s1 = gate[i];
        if (burst > 0) {
            if (kind == 0) {
                seed = seed * 1664525u + 1013904223u;
                x += (int32_t)(seed >> 15) - ENG_ONE;
            } else
                x += blen - burst < (blen >> 1) ? ENG_ONE : -ENG_ONE;
            burst--;
        }
        out[i] = x;
    }
    str_run(it, out, out, n, per, EF(it, STRING_P_DAMP), g, 0, EF(it, STRING_P_LEVEL));
    it->s.str.seed = seed;
    it->s.str.s1 = s1;
    it->s.str.burst = burst;
    it->s.str.blen = blen;
}

/* The comb filter (modules.ts comb): the string's loop with k = fb (signed) and no burst; out = in (1 - mix) + y mix. */
static void m_comb(const node_t *nd, inst_t *it, uint32_t n)
{
    int32_t mix = EF(it, COMB_P_MIX);
    str_run(it, it->in[COMB_I_IN], it->out[0], n, str_period(it->in[COMB_I_PITCH][0] + EF(it, COMB_P_COARSE) / 12), EF(it, COMB_P_DAMP),
            EF(it, COMB_P_FB), ENG_ONE - mix, mix);
    (void)nd;
}

/* The modal resonator (modules.ts modal): six resonators with poles r e^(+-j th) and impulse response a r^n sin((n + 1) th),
 * each a pair of states (u, v) turned by th and shrunk by r every sample:
 *     u += b x;   (u, v) <- (rc u - rs v, rs u + rc v);   out = v
 * with rc = r cos(th), rs = r sin(th), b = a / r. Single-precision float inside the module (D-1112): r, a and b on a change
 * of decay, damp or bright; th, rc and rs once per block from the block's first pitch; the states in steps of the Q16
 * signal, so x is the input's Q16 value and out the sum of the v cut toward zero to a whole step (never louder than the
 * exact ring: rounded to the nearest, a ring under one step would go on as a toggling step until it fell under half a
 * step). Float rounding neither holds a ring up nor cuts it short while it is above the output's step (#840, D-1109);
 * below that it would end in the subnormal range, held there by rounding to nearest, so a mode whose u and v are both
 * under RING_END at the end of a block is set to exactly zero: with no input a ring ends at exactly zero, within 14 s of
 * the clamp at the longest decay (5 s). The input, u and v are held to +-8. */
#define MODAL_N 6
#define MODAL_LIM 524288.0f                 /* 8 in steps of Q16 */
static const float MODAL_BAR[MODAL_N] = {1.0f, 2.756f, 5.404f, 8.933f, 13.34f, 18.64f};   /* a free bar's partial ratios */

/* e^x for |x| < 0.04 (a Resonator's ln r and -ln r): its series to x^5, within 3e-12 */
HOT float modal_exp(float x)
{
    return 1.0f + x * (1.0f + x * (1.0f / 2.0f) * (1.0f + x * (1.0f / 3.0f) * (1.0f + x * (1.0f / 4.0f) * (1.0f + x * (1.0f / 5.0f)))));
}

static void m_modal(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *in = it->in[MODAL_I_IN], *pitch = it->in[MODAL_I_PITCH];
    esig_t *out = it->out[0];
    float *su = it->s.mod.u, *sv = it->s.mod.v, *r = it->s.mod.r, *bk = it->s.mod.b;
    int32_t damp = EF(it, MODAL_P_DAMP), decay = EF(it, MODAL_P_DECAY), br = EF(it, MODAL_P_BRIGHT);
    float st = (float)EF(it, MODAL_P_STRUCT) * (1.0f / 65536.0f), rc[MODAL_N], rs[MODAL_N], b[MODAL_N], dt0;
    uint32_t i, k;
    if (!it->s.mod.ok || it->s.mod.kdec != decay || it->s.mod.kdamp != damp || it->s.mod.kbr != br) {   /* on a change only */
        /* ln r = -ln 1000 / (decay_i sr), decay_i = decay / (1 + 2 damp i): decay is at least 0.05 s (D-1114: no division by
         * a value that can be zero), so ln r is at least -0.035 (damp 1, the sixth mode); b = a / r = a e^-ln r is below
         * 0.73 (a <= 0.7, r >= 0.96) */
        float k0 = -6.9077553f / ((float)decay * (1.0f / 65536.0f) * (float)ENG_SR), d2 = (float)damp * (2.0f / 65536.0f);
        float bw = 0.3f + 0.7f * ((float)br * (1.0f / 65536.0f)), sum = 0.0f, g = 1.0f;
        for (i = 0; i < MODAL_N; i++) {
            sum += g;
            g *= bw;
        }
        g = 1.0f / sum;                                                                      /* (sum >= 1) */
        for (i = 0; i < MODAL_N; i++) {
            float lr = k0 * (1.0f + d2 * (float)i);
            r[i] = modal_exp(lr);
            bk[i] = g * modal_exp(-lr);
            g *= bw;
        }
        it->s.mod.kdec = decay;
        it->s.mod.kdamp = damp;
        it->s.mod.kbr = br;
        it->s.mod.ok = 1u;
    }
    dt0 = (float)exp2_scale(INC_C4, pitch[0] + EF(it, MODAL_P_COARSE) / 12) * (3.14159265f / 4294967296.0f);   /* f0's th / 2 */
    for (i = 0; i < MODAL_N; i++) {
        float h = dt0 * ((float)(i + 1u) + st * (MODAL_BAR[i] - (float)(i + 1u))), h2 = h * h, s, c;   /* th / 2 */
        b[i] = rc[i] = rs[i] = 0.0f;
        if (h >= 0.45f * 3.14159265f)                                                        /* at or above 0.45 sr: left out */
            continue;
        /* sin and cos of th / 2 (below 1.42) by their series, to h^11 and h^12 (within 2e-8); cos th = 1 - 2 sin^2(th / 2) */
        s = h * (1.0f + h2 * (-1.0f / 6.0f + h2 * (1.0f / 120.0f + h2 * (-1.0f / 5040.0f + h2 * (1.0f / 362880.0f + h2 * (-1.0f / 39916800.0f))))));
        c = 1.0f + h2 * (-1.0f / 2.0f + h2 * (1.0f / 24.0f + h2 * (-1.0f / 720.0f + h2 * (1.0f / 40320.0f + h2 * (-1.0f / 3628800.0f + h2 * (1.0f / 479001600.0f))))));
        b[i] = bk[i];
        rc[i] = r[i] * (1.0f - 2.0f * s * s);
        rs[i] = r[i] * (2.0f * s * c);
    }
    {
        /* the states in locals, the six modes written out */
        float u[MODAL_N], v[MODAL_N];
        for (i = 0; i < MODAL_N; i++) {
            u[i] = su[i];
            v[i] = sv[i];
        }
        for (k = 0; k < n; k++) {
            float x = (float)clampi(in[k], -(8 << 16), 8 << 16), y = 0.0f, ui, nu, nv;
#define MODE(i)                                                                                             \
            ui = u[i] + b[i] * x;                                                                           \
            nu = rc[i] * ui - rs[i] * v[i];                                                                 \
            nv = rs[i] * ui + rc[i] * v[i];                                                                 \
            u[i] = clampf(nu, MODAL_LIM);                                                                   \
            v[i] = clampf(nv, MODAL_LIM);                                                                   \
            y += v[i];
            MODE(0) MODE(1) MODE(2) MODE(3) MODE(4) MODE(5)
#undef MODE
            out[k] = (int32_t)y;                                                            /* (cut toward zero; |y| <= 6 x 8 x 2^16) */
        }
        for (i = 0; i < MODAL_N; i++) {
            if (u[i] < RING_END && u[i] > -RING_END && v[i] < RING_END && v[i] > -RING_END)
                u[i] = v[i] = 0.0f;
            su[i] = u[i];
            sv[i] = v[i];
        }
    }
    (void)nd;
}

/* custom table t (0-based) of the wavetables section at w (wt_load's copy, 0 none, ENG_WTABS): its frames (head & 31 of
 * them, then with ENG_WT_SHIFTED their pitch shifts), its head byte in *h; 0 when the patch has not set it */
static const uint8_t *wt_custom(const uint8_t *w, uint32_t t, uint32_t *h)
{
    uint32_t k;
    if (!w || t >= w[0])
        return 0;
    for (w++, k = 0; k < t; k++)
        w += 1u + (*w & 31u) * ((*w & ENG_WT_SHIFTED) ? 2u : 1u);
    *h = *w;
    return *w & 31u ? w + 1 : 0;
}
/* The wavetable oscillator (modules.ts wavetable): two neighbouring frames read with linear interpolation and crossfaded
 * by pos; the mip level (32 / 16 / 8 harmonics, 256 / 128 / 64 samples per cycle) from the block's first pitch. Phase
 * modulation as the plain oscillator's (no oversampling). A built-in bank has eight frames; a custom bank (#1473) reads
 * the patch's table of that number (wt_custom), pos across its frames, each the built-in frame it points at with its own
 * pitch shift; a table the patch has not set plays the first bank. A pair of frames with the same shift reads one phase,
 * as a built-in bank does; a pair shifted apart runs a phase per frame at its own pitch (ph[0] the table's even frames',
 * ph[1] its odd ones', so the frame pos moves onto keeps its phase), the mip level the higher one's. */
static void m_wavetable(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *pitch = it->in[WAVETABLE_I_PITCH], *pm = it->in[WAVETABLE_I_PM], *sync = it->in[WAVETABLE_I_SYNC];
    esig_t *out = it->out[0];
    int32_t crs = EF(it, WAVETABLE_P_COARSE), fine = EF(it, WAVETABLE_P_FINE) / 1200;
    int32_t bank = clampi(round_q16(EF(it, WAVETABLE_P_BANK)), 0, WT_FRAMES / 8 + ENG_WT_TABLES - 1), lvl = EF(it, WAVETABLE_P_LEVEL);
    uint32_t h = 0, top = 7u, i;
    const uint8_t *tf = bank >= WT_FRAMES / 8 ? wt_custom(it->s.wt.tab, (uint32_t)bank - WT_FRAMES / 8, &h) : 0;
    int32_t posn, f0, f1, fm, oa = 0, ob = 0, base, based;
    if (tf)
        top = (h & 31u) - 1u;
    else if (bank >= WT_FRAMES / 8)
        bank = 0;
    posn = clampi(EF(it, WAVETABLE_P_POS), 0, ENG_ONE) * (int32_t)top;
    f0 = posn >> 16;
    f1 = f0 < (int32_t)top ? f0 + 1 : (int32_t)top;
    fm = posn & 0xFFFF;
    if (tf && (h & ENG_WT_SHIFTED)) {
        oa = (int8_t)tf[top + 1u + (uint32_t)f0];
        ob = (int8_t)tf[top + 1u + (uint32_t)f1];
    }
    base = (crs + oa * ENG_ONE) / 12 + fine;
    based = (crs + ob * ENG_ONE) / 12 + fine;
    int32_t idx = nd->conn & (1u << WAVETABLE_I_PM) ? EF(it, WAVETABLE_P_PM) : 0, s1 = it->s.wt.s1;
    uint32_t dt0 = exp2_scale(INC_C4, pitch[0] + (ob > oa ? based : base));
    uint32_t mip = dt0 < 67108864u ? 0u : dt0 < 134217728u ? 1u : 2u, lg = WT_LOG2N[mip], sh = 16u - lg;
    const uint32_t len = (1u << lg) + 1u;                                       /* (a cycle and its guard sample) */
    const int16_t *ta = WT_T + WT_OFF[mip] + (tf ? tf[f0] : (uint32_t)(bank * 8 + f0)) * len;
    const int16_t *tb = WT_T + WT_OFF[mip] + (tf ? tf[f1] : (uint32_t)(bank * 8 + f1)) * len;
    if (oa == ob) {
        uint32_t phase = it->s.wt.ph[f0 & 1];
        inc_ramp_t rp;
        INC_LOOP(rp, base) {
            uint32_t dt = dt_, ph, x, xi, xf;
            int32_t ya, yb;
            if (sync[i] >= 32768 && s1 < 32768)
                phase = 0;
            s1 = sync[i];
            phase += dt;
            ph = phase + (uint32_t)(((int64_t)mul16(idx, pm[i]) * TURN_PER_RAD) >> 16);
            x = ph >> sh;                                                       /* (the sample, 16 fraction bits) */
            xi = x >> 16;
            xf = x & 0xFFFFu;
            ya = ta[xi] * 2 + (int32_t)(((int64_t)(ta[xi + 1] - ta[xi]) * 2 * (int32_t)xf) >> 16);
            yb = tb[xi] * 2 + (int32_t)(((int64_t)(tb[xi + 1] - tb[xi]) * 2 * (int32_t)xf) >> 16);
            out[i] = mul16(ya + mul16(yb - ya, fm), lvl);
        }
        it->s.wt.ph[0] = it->s.wt.ph[1] = phase;
    } else {                                     /* (a pair shifted apart: each frame its own phase and increment) */
        uint32_t pa = it->s.wt.ph[f0 & 1], pb = it->s.wt.ph[f1 & 1];
        inc_ramp_t ra, rb;
        inc_start(&ra, pitch, base);
        inc_start(&rb, pitch, based);
        for (i = 0; i < n;) {
            uint32_t e = INC_END(i), da = inc_span(&ra, pitch, base, INC_TO(e)), db = inc_span(&rb, pitch, based, INC_TO(e));
            for (; i < e; i++, da += (uint32_t)ra.d, db += (uint32_t)rb.d) {
                uint32_t off, xa, xb;
                int32_t ya, yb;
                if (sync[i] >= 32768 && s1 < 32768)
                    pa = pb = 0;
                s1 = sync[i];
                pa += da;
                pb += db;
                off = (uint32_t)(((int64_t)mul16(idx, pm[i]) * TURN_PER_RAD) >> 16);
                xa = (pa + off) >> sh;
                xb = (pb + off) >> sh;
                ya = ta[xa >> 16] * 2 + (int32_t)(((int64_t)(ta[(xa >> 16) + 1] - ta[xa >> 16]) * 2 * (int32_t)(xa & 0xFFFFu)) >> 16);
                yb = tb[xb >> 16] * 2 + (int32_t)(((int64_t)(tb[(xb >> 16) + 1] - tb[xb >> 16]) * 2 * (int32_t)(xb & 0xFFFFu)) >> 16);
                out[i] = mul16(ya + mul16(yb - ya, fm), lvl);
            }
        }
        it->s.wt.ph[f0 & 1] = pa;
        it->s.wt.ph[f1 & 1] = pb;
    }
    it->s.wt.s1 = s1;
}

/* The phase distortion oscillator (modules.ts pd, after the Casio CZ): a sine read with its phase bent, dcw (Q16 0..1)
 * scaling the bend; the resonance waveforms a sine restarted every cycle, raised by dcw x range octaves, faded by a
 * window; wave2 on every other cycle. The bends at full DCW (modules.ts PD_SEGS: the bent phase minus the ramp u) are
 * straight between sixteenths of the cycle, so interval k = u >> 28 holds one line: PD_T its start (Q16 cycles), PD_S its
 * slope (Q16), b = PD_T + PD_S x (u & 2^28 - 1) / 2^32, no search. The band limit (PD_FMAX, a quarter of the rate) once a
 * block from the first pitch: room = 2^30 / increment, a bend's dcw at most (room - 1) / PD_STEEP, a resonance's rise at
 * most log2(room) octaves. */
#define PD_RESO 5
static const int32_t PD_T[PD_RESO][16] = {
    {0, -1755, -3511, -5266, -7022, -8777, -10533, -12288, -14043, -15799, -17554, -19310, -21065, -22821, -24576, -12288},
    {0, 4096, 8192, 4096, 0, -4096, -8192, -4096, 0, 4096, 8192, 4096, 0, -4096, -8192, -4096},
    {0, 28672, 57344, 53248, 49152, 45056, 40960, 36864, 32768, 28672, 24576, 20480, 16384, 12288, 8192, 4096},
    {0, -1755, -3511, -5266, -7022, -8777, -10533, -12288, 0, -1755, -3511, -5266, -7022, -8777, -10533, -12288},
    {0, 585, 1170, 1755, 2341, 2926, 3511, 4096, 32768, 28672, 24576, 20480, 16384, 12288, 8192, 4096}};
#define PD_A (-28087)                /* -3/7 */
#define PD_N (-65536)
static const int32_t PD_S[PD_RESO][16] = {
    {PD_A, PD_A, PD_A, PD_A, PD_A, PD_A, PD_A, PD_A, PD_A, PD_A, PD_A, PD_A, PD_A, PD_A, 196608, 196608},
    {65536, 65536, PD_N, PD_N, PD_N, PD_N, 65536, 65536, 65536, 65536, PD_N, PD_N, PD_N, PD_N, 65536, 65536},
    {458752, 458752, PD_N, PD_N, PD_N, PD_N, PD_N, PD_N, PD_N, PD_N, PD_N, PD_N, PD_N, PD_N, PD_N, PD_N},
    {PD_A, PD_A, PD_A, PD_A, PD_A, PD_A, PD_A, 196608, PD_A, PD_A, PD_A, PD_A, PD_A, PD_A, PD_A, 196608},
    {9362, 9362, 9362, 9362, 9362, 9362, 9362, 458752, PD_N, PD_N, PD_N, PD_N, PD_N, PD_N, PD_N, PD_N}};
#undef PD_A
#undef PD_N
static const int32_t PD_STEEP[PD_RESO] = {3, 1, 7, 3, 7};

/* the bent phase of a bend wave: dcw (already limited) x the bend, Q32 cycles modulo a cycle */
HOT uint32_t pd_bent(const int32_t *t, const int32_t *s, uint32_t ph, int32_t d)
{
    uint32_t k = ph >> 28;
    int32_t b = t[k] + mulq(s[k], (int32_t)(ph & 0x0FFFFFFFu), 32);
    return ph + (uint32_t)d * (uint32_t)b;
}

static void m_pd(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *pitch = it->in[PD_I_PITCH], *dcw = it->in[PD_I_DCW], *pm = it->in[PD_I_PM], *sync = it->in[PD_I_SYNC];
    esig_t *out = it->out[PD_O_OUT];
    int32_t base = EF(it, PD_P_COARSE) / 12 + EF(it, PD_P_FINE) / 1200, lvl = EF(it, PD_P_LEVEL);
    int32_t w1 = clampi(round_q16(EF(it, PD_P_WAVE)), 0, 7), w2 = clampi(round_q16(EF(it, PD_P_WAVE2)), 0, 8);
    int32_t alt = w2 > 0, d0 = EF(it, PD_P_DCW), range = clampi(EF(it, PD_P_RANGE), 0, 5 * ENG_ONE);
    int32_t idx = nd->conn & (1u << PD_I_PM) ? EF(it, PD_P_PM) : 0, s1 = it->s.pd.s1, room, oct, cap[2], k, m0 = 0, dm = 0;
    int32_t has_sync = (nd->conn >> PD_I_SYNC) & 1u, w = 0, c = 0;
    uint32_t phase = it->s.pd.phase, r = it->s.pd.r, odd = it->s.pd.odd, dt = 0, inc0, i;
    const int32_t *ts = PD_T[0], *ss = PD_S[0];
    inc_ramp_t rp;
    w2 = alt ? w2 - 1 : w1;
    inc0 = exp2_scale(INC_C4, pitch[0] + base);
    if (inc0 > DT_MAX)
        inc0 = DT_MAX;
    oct = (30 << 16) - log2_q16(inc0);                                     /* log2(room), Q16 */
    room = (int32_t)exp2_q16(oct + (16 << 16));                            /* room, Q16 */
    for (k = 0; k < 2; k++) {
        w = k ? w2 : w1;
        cap[k] = w < PD_RESO ? clampi((room - ENG_ONE) / PD_STEEP[w], 0, ENG_ONE) : 0;   /* (a resonance: the ratio below) */
    }
    if (w1 >= PD_RESO || w2 >= PD_RESO) {   /* resonance ratio endpoints are unused by two bend waves */
        int32_t lim = oct > 0 ? oct : 0, x0 = mul16(clampi(d0 + dcw[0], 0, ENG_ONE), range), x1 = n ? mul16(clampi(d0 + dcw[n - 1], 0, ENG_ONE), range) : x0;
        m0 = (int32_t)exp2_q16((x0 < lim ? x0 : lim) + (16 << 16));
        dm = n ? ((int32_t)exp2_q16((x1 < lim ? x1 : lim) + (16 << 16)) - m0) / (int32_t)n : 0;
    }
    if (!alt && !has_sync && !idx && w1 < PD_RESO) {                       /* one bend wave, nothing at sync or pm */
        c = cap[0];
        ts = PD_T[w1];
        ss = PD_S[w1];
        INC_LOOP(rp, base) {
            uint32_t old = phase;
            int32_t d = clampi(d0 + dcw[i], 0, c);
            phase += dt_;
            odd ^= phase < old;                                            /* (the cycles still counted: a wave2 set later) */
            out[i] = mul16(sin_turn(pd_bent(ts, ss, phase, d)), lvl);
        }
        n = 0;
        s1 = 0;
    }
    /* the waveform of this cycle (the second one on odd cycles): picked when a cycle starts */
#define PD_PICK()                                                                       \
    do {                                                                                \
        int32_t s_ = (int32_t)odd & alt;                                                \
        w = s_ ? w2 : w1;                                                               \
        c = cap[s_];                                                                    \
        if (w < PD_RESO) {                                                              \
            ts = PD_T[w];                                                               \
            ss = PD_S[w];                                                               \
        }                                                                               \
    } while (0)
    PD_PICK();
    if (alt && !has_sync && !idx && w1 < PD_RESO && w2 < PD_RESO) {
        INC_LOOP(rp, base) {
            uint32_t old = phase;
            int32_t d;
            phase += dt_;
            if (phase < old) {
                odd ^= 1u;
                PD_PICK();
            }
            d = clampi(d0 + dcw[i], 0, c);
            out[i] = mul16(sin_turn(pd_bent(ts, ss, phase, d)), lvl);
        }
        n = 0;
    }
    INC_LOOP(rp, base) {
        uint32_t old, pmo = 0, fresh = 0;   /* fresh: a new cycle (or a sync): the resonance sine restarts */
        int32_t d, y;
        dt = dt_;
        if (has_sync) {
            if (sync[i] >= 32768 && s1 < 32768) {
                phase = odd = 0;
                fresh = 1;
            }
            s1 = sync[i];
        }
        old = phase;
        phase += dt;
        if (phase < old) {                                                 /* a new cycle */
            odd ^= 1u;
            fresh = 1;
        }
        if (fresh)
            PD_PICK();
        d = clampi(d0 + dcw[i], 0, ENG_ONE);
        if (idx)
            pmo = (uint32_t)(((int64_t)mul16(idx, pm[i]) * TURN_PER_RAD) >> 16);
        if (w < PD_RESO) {
            y = sin_turn(pd_bent(ts, ss, phase, d < c ? d : c) + pmo);
        } else {
            int32_t win, u = (int32_t)(phase >> 16);
            uint32_t m = (uint32_t)(m0 + dm * (int32_t)i), rinc = (uint32_t)(((uint64_t)dt * m) >> 16);   /* the ratio, Q16 */
            if (rinc > DT_MAX)
                rinc = DT_MAX;
            r = fresh ? (uint32_t)(((uint64_t)phase * m) >> 16) : r + rinc;   /* restarted at the ramp's phase times the ratio */
            win = w == PD_RESO ? ENG_ONE - u : w == PD_RESO + 1 ? (u < 32768 ? 2 * u : 2 * (ENG_ONE - u))
                : (4 * u < 2 * (ENG_ONE - u) ? (4 * u < ENG_ONE ? 4 * u : ENG_ONE) : (2 * (ENG_ONE - u) < ENG_ONE ? 2 * (ENG_ONE - u) : ENG_ONE));
            y = mul16(sin_turn(r + pmo), win);
        }
        out[i] = mul16(y, lvl);
    }
#undef PD_PICK
    it->s.pd.phase = phase;
    it->s.pd.r = r;
    it->s.pd.odd = (uint8_t)odd;
    it->s.pd.s1 = has_sync ? s1 : 0;                                       /* (the unconnected sync input reads 0) */
}

#define CH_BASE_Q16 34695807u       /* 0.012 * ENG_SR samples, Q16 */
#define CH_SWING_Q16 23130538u      /* 0.008 * ENG_SR samples, Q16 */

/* The stereo chorus (modules.ts chorus): a Q13 line, two taps swept in quadrature by a sine around 12 ms by up to 8 ms. A
 * right signal (#1141): fx_lr */
static void ch_run(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *in = it->in[CHORUS_I_IN];
    esig_t *l = it->out[CHORUS_O_L], *r = it->out[CHORUS_O_R];
    int16_t *buf = it->s.ch.buf;
    uint32_t w = it->s.ch.w, phase = it->s.ch.phase, i;
    uint32_t dphi = hz_turns((uint32_t)EF(it, CHORUS_P_RATE));
    int32_t swing = mul16((int32_t)CH_SWING_Q16, EF(it, CHORUS_P_DEPTH)), mix = EF(it, CHORUS_P_MIX), dry = ENG_ONE - mix;
    slow_sine_t sine[2] = {{UINT32_MAX, 0, 0}, {UINT32_MAX, 0, 0}};
    for (i = 0; i < n; i++) {
        int32_t x = in[i], left, right, direct;
        buf[w] = dly_pack(x);
#define CH_TAP(result, k, ph) do {                                                        \
            uint32_t dd = CH_BASE_Q16 + (uint32_t)mul16(swing, slow_sine(ph, &sine[k]));    \
            uint32_t di = dd >> 16, p0 = w >= di ? w - di : w + CH_LEN - di;                \
            uint32_t p1 = p0 ? p0 - 1u : CH_LEN - 1u;                                      \
            int32_t a = (int32_t)buf[p0] * 8, b = (int32_t)buf[p1] * 8;                     \
            result = a + mulr(b - a, (int32_t)(dd & 0xFFFFu), 16);                          \
        } while (0)
        CH_TAP(left, 0, phase);
        CH_TAP(right, 1, phase + 0x40000000u);
#undef CH_TAP
        if (mix == ENG_ONE) {
            l[i] = left;
            r[i] = right;
        } else {
            direct = mul16(x, dry);
            l[i] = direct + mul16(left, mix);
            r[i] = direct + mul16(right, mix);
        }
        if (++w == CH_LEN)
            w = 0;
        phase += dphi;
    }
    it->s.ch.w = w;
    it->s.ch.phase = phase;
}
static void m_chorus(const node_t *nd, inst_t *it, uint32_t n)
{
    if (nd->conn >> CHORUS_I_R & 1u)
        fx_lr(nd, it, n, ch_run, EF(it, CHORUS_P_MIX));
    else
        ch_run(nd, it, n);
}

/* does note j of step k (in stored order, chance code `code`, not 0) play on time `loop` round the pattern (modules.ts
 * notePlays); note 0 hashes as the step did before #133 */
static int steps_plays(uint32_t seed, uint32_t loop, uint32_t k, uint32_t j, uint32_t code)
{
    if (code > 19u)
        code = 19u;
    return hash32(seed ^ (loop * 0x9e3779b9u) ^ ((k + 1u) * 0x85ebca6bu) ^ (j * 0xc2b2ae35u)) % 100u < 100u - 5u * code;
}
/* does a note with trig condition c (its condition word's byte, #674, engine.h) play now on track t, on its pass `pass`
 * (modules.ts condPlays, the same); every condition but PRE and NEI leaves what it gave for them */
static int steps_cond(uint32_t t, uint32_t c, uint32_t pass)
{
    uint32_t b = (c >> 3) & 7u, a = c & 7u, inv = (c >> 6) & 1u, r;
    if (!b && (a == 2u || a == 3u))               /* PRE, NEI (the track before; the first has none) */
        return (int)(inv ^ (a == 2u ? E.trk_pre[t] : t ? E.trk_pre[t - 1u] : 0u));
    r = inv ^ (uint32_t)(b ? pass % (b + 1u) == a : a == 1u ? fill_on != 0 : a == 4u && !pass);
    E.trk_pre[t] = (uint8_t)r;
    return (int)r;
}

/* keys out: a note on (key | 0x80, velocity | its key's channel (1..16, 0 none: one of the track's own) << 8) or off of the
 * Steps module `node`, handed to its groups at the start of the next block (steps_keys). An entry: the track | (channel -
 * 1) << 4, the note word, the velocity | 0x80 when it has a channel */
static void steps_key(uint32_t node, uint32_t key, uint32_t vel)
{
    uint32_t t = E.node[node].trk, ch = vel >> 8;
    /* Notes which start and end before delivery never sound. Cancel that pair, preserving prior offs and retriggers.
     * This bounds output to the old and final sounding sets (2 * TRACK_POLY per track). */
    if (key_memory && !(key & 128u)) for (uint32_t j = E.nkev; j > 0u; j--) {
        uint32_t k = j - 1u;
        if ((E.kev[k][0] & 15u) != t || (E.kev[k][1] & 127u) != key) continue;
        if (E.kev[k][1] & 128u) {
            for (; k + 1u < E.nkev; k++) {
                for (uint32_t b = 0; b < 3u; b++) E.kev[k][b] = E.kev[k + 1u][b];
                if (key_memory) key_memory->event_snapshot[k] = key_memory->event_snapshot[k + 1u];
            }
            E.nkev--; return;
        }
        break;
    }
    if (E.nkev >= ENG_KEV) return; /* unreachable under the sounding-set bound */
    E.kev[E.nkev][0] = (uint8_t)(t | (ch ? ch - 1u : 0u) << 4);
    E.kev[E.nkev][1] = (uint8_t)key;
    E.kev[E.nkev][2] = (uint8_t)((vel & 0x7Fu) | (ch ? 0x80u : 0u));
    if (key_memory) key_memory->event_snapshot[E.nkev] = key & 128u ? steps_emit_snapshot : 0;
    E.nkev++;
}

/* sounding note j of track t ends (its key off) */
static void steps_end(uint32_t t, uint32_t node, uint32_t j)
{
    snd_t *s = E.trk_snd[t];
    uint32_t i;
    steps_key(node, s[j].key, 0);
    for (i = j; i + 1u < E.trk_nsnd[t]; i++)
        s[i] = s[i + 1u];
    E.trk_nsnd[t]--;
}

/* a note starts on track t (a new sound; a note on the same key ends first, the oldest when TRACK_POLY sound) */
static void steps_start(uint32_t t, uint32_t node, uint32_t key, uint32_t vel, uint32_t left, int32_t cnt)
{
    uint32_t j;
    for (j = 0; j < E.trk_nsnd[t]; j++)
        if (E.trk_snd[t][j].key == key) {
            steps_end(t, node, j);
            break;
        }
    if (E.trk_nsnd[t] >= TRACK_POLY)
        steps_end(t, node, 0);
    j = E.trk_nsnd[t]++;
    E.trk_snd[t][j].key = (uint8_t)key;
    E.trk_snd[t][j].left = (uint8_t)left;
    E.trk_snd[t][j].thru = 0;
    E.trk_snd[t][j].dr = 0;
    E.trk_snd[t][j].cnt = cnt;
    steps_key(node, key | 0x80u, vel);
}

/* a note's samples from now (modules.ts steps hold): through to the next step while more steps follow (two steps at most,
 * so a stopped clock lets it end), else gate x the step length sl */
static int32_t steps_hold(uint32_t left, int32_t gate, int32_t sl)
{
    int32_t g;
    if (left)
        return 2 * sl;
    g = (int32_t)(((int64_t)gate * sl) >> 16);
    return g > 1 ? g : 1;
}

static int steps_sounding(uint32_t t)
{
    uint32_t j;
    for (j = 0; j < E.trk_nsnd[t]; j++)
        if (E.trk_snd[t][j].cnt > 0)
            return 1;
    return 0;
}

/* Thru notes are held until their key-up, never decremented by the per-sample gate timer. */
static int steps_countdown(uint32_t t)
{
    uint32_t j;
    for (j = 0; j < E.trk_nsnd[t]; j++)
        if (E.trk_snd[t][j].cnt > 0 && !E.trk_snd[t][j].thru)
            return 1;
    return 0;
}

/* a note as the pitch output gives it: octaves from C4, rounded to Q16 (modules.ts stepPitch) = (d +- 6) / 12 with d =
 * n * ENG_ONE, split as ENG_ONE = 12 * 5461 + 4 */
static int32_t steps_pitch(uint32_t note)
{
    int32_t n = (int32_t)note - STEP_NOTE;
    return n * 5461 + (n >= 0 ? 4 * n + 6 : 4 * n - 6) / 12;
}

/* a key played into track t let go (engine.ts / modules.ts steps, keys in): the note it sounds ends; recording, the note
 * goes into the track's took ring, its length the whole steps it was held (at least one, to the end of the steps) */
static void steps_thru_off(uint32_t t, uint32_t node, const inst_t *it, uint32_t note)
{
    uint32_t j;
    for (j = 0; j < E.trk_nsnd[t]; j++)
        if (E.trk_snd[t][j].thru == note + 1u) {
            steps_end(t, node, j);
            break;
        }
    for (j = 0; j < E.nrin; j++)
        if (E.rin[j].trk == t && E.rin[j].note == note) {
            rin_t x = E.rin[j];
            int32_t sl = it->s.stp.slen, len = x.t > 0 && sl > 0 ? (int32_t)((x.t + sl / 2) / sl) : 1;
            uint16_t h = took_head;
            /* held round the loop back to where it started, or beyond: a drone (#384, D-819; modules.ts) */
            int drone = len >= steps_cycle(steps_len(it, t), clampi(round_q16(EF(it, STEPS_P_DIR)), 0, 3));
            len = clampi(len, 1, TRACK_STEPS);
            for (; j + 1u < E.nrin; j++)
                E.rin[j] = E.rin[j + 1u];
            E.nrin--;
            if ((uint16_t)(h - took_tail) < ENG_TOOK) {
                took_ring[h % ENG_TOOK][0] = node | (drone ? 0u : (uint32_t)x.mc << 8);   /* (a drone has no micro timing) */
                took_ring[h % ENG_TOOK][1] = drone ? NW(x.at, TRACK_STEPS, note, x.vel, 0u) | ENG_NOTE_WRAP : NW(x.at, (uint32_t)len, note, x.vel, 0u);
                took_head = (uint16_t)(h + 1u);
            }
            break;
        }
}

/* the keys played into a Steps module this block (modules.ts steps, keys in), before its samples: each one straight
 * through, as the track's own note (transposed, into keys out and the mono outputs), held until let go (muted too);
 * recording live, a played note lands on the nearest step, its micro timing as QUANTIZE keeps it (steps_rec_at) */
static void steps_thru(const node_t *nd, inst_t *it, int32_t len, int ext, int32_t tr)
{
    uint32_t t = nd->trk, node = (uint32_t)(nd - E.node), e;
    int32_t semis = (int32_t)(((int64_t)tr * 12 + 32768) >> 16);
    int live = (E.trk_rec >> t & 1u) && it->s.stp.pos >= 0 && it->s.stp.slen > 0 && (ext || E.running);
    uint32_t kill = E.nthru + 1u;                /* (none) */
    if (E.thru_kill >> t & 1u) {                 /* the routing changed: at its place among this block's keys (#748); one
                                                  * before this block (a track that did not run then) at the start */
        int32_t at = (int16_t)(uint16_t)(thru_kill_at[t] - E.blk_q0);
        kill = at < 0 ? 0u : (uint32_t)at > E.nthru ? E.nthru : (uint32_t)at;
    }
    for (e = 0; e <= E.nthru; e++) {
        uint32_t note, vel;
        int was;
        if (e == kill) {                         /* the keys played through it so far go quiet */
            uint32_t j;
            E.thru_kill &= (uint16_t)~(1u << t);
            for (j = 0; j < E.trk_nsnd[t];)
                if (E.trk_snd[t][j].thru)
                    steps_thru_off(t, node, it, E.trk_snd[t][j].thru - 1u);
                else
                    j++;
        }
        if (e == E.nthru)
            break;
        note = E.blk_thru[e][1] & 0x7Fu;
        vel = E.blk_thru[e][2] & 0x7Fu;
        if ((E.blk_thru[e][0] & 15u) != t)
            continue;
        steps_thru_off(t, node, it, note);
        if (!(E.blk_thru[e][1] & 0x80u))
            continue;
        if (live && E.nrin < ENG_RIN) {
            int nx;
            int32_t m, at, target = steps_rec_at(it, len, &m, &at, &nx);
            rin_t *x = &E.rin[E.nrin++];
            x->trk = (uint8_t)t;
            x->note = (uint8_t)note;
            x->at = (uint8_t)target;
            x->vel = (uint8_t)vel;
            x->t = at;
            x->mc = m == ENG_MICRO_KEEP ? 0u : (uint32_t)(m + 32);
        }
        was = steps_sounding(t);
        steps_emit_snapshot = key_memory ? key_memory->block_snapshot[e] : 0;
        steps_start(t, node, (uint32_t)clampi((int32_t)note + semis, 0, 127),   /* (with the key's channel: steps_key) */
                    vel | (E.blk_thru[e][2] & 0x80u ? ((uint32_t)E.blk_thru[e][0] >> 4) + 1u : 0u) << 8, 0, 1);
        steps_emit_snapshot = 0;
        E.trk_snd[t][E.trk_nsnd[t] - 1u].thru = (uint8_t)(note + 1u);
        it->s.stp.pitch = steps_pitch(note);
        it->s.stp.vel = (int32_t)((vel << 16) / 127u);
        E.trk_last[t] = (uint8_t)note;
        it->s.stp.gap = (uint8_t)was;
    }
}

/* step k of a Steps module comes up: the notes sounding go on to their next step, then the notes starting on it sound
 * (unless their chance says no, it was recorded ahead (skip) or the track is muted); tr: the transpose input (Q16 octaves,
 * whole semitones for the keys) */
/* the key note word w sounds on track t (its note, a song entry's shift, the transpose's semitones) */
static uint32_t steps_key_of(uint32_t t, uint32_t w, int32_t semis)
{
    return (uint32_t)clampi(clampi((int32_t)NW_NOTE(w) + E.trk_shift[t], 0, 127) + semis, 0, 127);
}
/* a drone (#384) holds while its note is still a drone of the pattern playing, at the key it sounds (modules.ts lives) */
static int steps_drone_lives(uint32_t t, const snd_t *x, int32_t semis)
{
    uint32_t i, end = (uint32_t)TRK_FIRST(t) + TRK_N(t);
    for (i = TRK_FIRST(t); i < end && i < ENG_MAX_NOTES; i++) {
        uint32_t w = E.trk_note[i];
        if (NW_AT(w) + 1u == (x->dr & 0x7Fu) && eng_note_drone(w) && steps_key_of(t, w, semis) == x->key)
            return 1;
    }
    return 0;
}

/* note i's words end before the word this returns (its condition word, then its timing word, *tw: 0 none) */
static uint32_t steps_after(uint32_t i, uint32_t end, uint32_t *tw)
{
    uint32_t w = E.trk_note[i++];
    *tw = 0;
    if (NW_VEL(w) && NW_CODE(w) == ENG_NOTE_COND && i < end)
        i++;
    if (NW_VEL(w) && i < end && ENG_IS_TIME(E.trk_note[i]) && !((E.trk_note[i] ^ w) & NW_KEY))
        *tw = E.trk_note[i++];
    return i;
}
/* note i (word index) of track t, on step k as its j-th note, on time `loop` round the pattern and its pass `pass`: does
 * its chance or trig condition let it play (modules.ts judge) */
static int steps_judge(const inst_t *it, uint32_t t, uint32_t i, uint32_t k, uint32_t j, uint32_t loop, uint32_t pass)
{
    uint32_t w = E.trk_note[i];
    if (NW_CODE(w) == ENG_NOTE_COND)              /* (its condition word follows it: words_ok, trk_put_at) */
        return steps_cond(t, ENG_COND_OF(E.trk_note[i + 1u]), pass);
    if (NW_CODE(w))
        return E.trk_pre[t] = (uint8_t)steps_plays(it->s.stp.seed, loop, k, j, NW_CODE(w));
    return 1;
}
/* a swung step's delay: every second visit (m_steps, modules.ts swingOf) */
static int32_t steps_swing(uint32_t visit, int32_t swing, int32_t sw)
{
    return (visit & 1u) && swing > 0 && sw > 0 ? (int32_t)(((int64_t)swing * sw) / (50 * ENG_ONE)) : 0;
}
static uint32_t steps_ratchet(uint32_t tw) { return tw ? (ENG_TIME_RATCHET(tw) < RATCHET_MAX ? ENG_TIME_RATCHET(tw) : RATCHET_MAX) : 1u; }
static int32_t steps_micro(uint32_t tw) { return tw ? clampi(ENG_TIME_MICRO(tw), -MICRO_MAX, MICRO_MAX) : 0; }
/* where a note played now into a running track lands (a live take, the panel's recorded hits: D-507, D-843; modules.ts
 * recAt, the same): the step it goes on (*next: the one after the step playing), *t the samples from that step's start
 * on the grid (negative: before it) and *micro its micro timing, ENG_MICRO_KEEP when QUANTIZE snaps it. Snapped (as
 * made), the step is the one playing, or the next once half of this one has passed. Otherwise it is the one whose swung
 * start is nearer, and the note keeps all (OFF) or half (50 %) of its distance from that start, rounded to 24ths of a
 * step, at most 23 either way */
static int32_t steps_rec_at(const inst_t *it, int32_t len, int32_t *micro, int32_t *t, int *next)
{
    int32_t ago = it->s.stp.sst, sl = it->s.stp.slen, swing = EF(it, STEPS_P_SWING) - 50 * ENG_ONE, d0, d1;
    step_visit_t y = steps_next(it, len, clampi(round_q16(EF(it, STEPS_P_DIR)), 0, 3));
    int64_t x;
    *micro = ENG_MICRO_KEEP;
    if (rec_quant == ENG_QUANT_FULL || sl <= 0) {
        *next = sl > 0 && ago * 2 >= sl;
        *t = *next ? ago - sl : ago;
    } else {
        d0 = steps_swing(it->s.stp.visit, swing, sl);
        d1 = steps_swing((uint32_t)y.visit, swing, sl);
        *next = (int64_t)ago * 2 >= (int64_t)d0 + sl + d1;
        *t = *next ? ago - sl : ago;
        x = (int64_t)(*t - (*next ? d1 : d0)) * (rec_quant == ENG_QUANT_HALF ? MICRO_STEPS / 2 : MICRO_STEPS);
        *micro = clampi((int32_t)((x >= 0 ? x + sl / 2 : x - sl / 2) / sl), -MICRO_MAX, MICRO_MAX);
    }
    return *next ? y.pos : it->s.stp.pos;
}
/* note word w's micro timing as it plays on step k, on time `loop` round the pattern, on the track of the Steps module
 * `node` (D-844, D-845; modules.ts microOf, the same): its own (its timing word tw), the track's feel, its Drum map row's
 * offset (the first map in module order the track plays directly or through a bypassed Arpeggiator, dm_src, with a row on
 * its note) and the humanize, hashed from the seed, the time round the pattern, the step and the note, so the same pass
 * plays the same; at most 23 either way */
static int32_t steps_feel(const inst_t *it, uint32_t node, uint32_t w, uint32_t tw, uint32_t k, uint32_t loop)
{
    int32_t m = steps_micro(tw) + round_q16(EF(it, STEPS_P_FEEL)), h = round_q16(EF(it, STEPS_P_HUMAN));
    uint32_t i, r, note = NW_NOTE(w);
    if (E.trk_drum[E.node[node].trk])
        for (i = 0; i < E.nmod; i++) {
            const node_t *nd = &E.node[i];
            if (nd->type != T_DRUMMAP || dm_src(nd) != 2u + node)
                continue;
            for (r = 0; r < DRUMMAP_NOUT / 2u && (uint32_t)clampi(round_q16(nd->par[r]), 0, 127) != note; r++)
                ;
            if (r < DRUMMAP_NOUT / 2u) {
                m += round_q16(nd->par[DRUMMAP_P_OFF1 + r]);
                break;
            }
        }
    if (h > 0)
        m += (int32_t)(hash32(it->s.stp.seed ^ (loop * 0x9e3779b9u) ^ ((k + 1u) * 0x85ebca6bu) ^ ((note + 1u) * 0xc2b2ae35u) ^ 0x68756d61u) % (uint32_t)(2 * h + 1)) - h;
    return clampi(m, -MICRO_MAX, MICRO_MAX);
}
/* a note's hits (timing word tw, step length sl, the track's flam samples fl) and the samples between them (modules.ts
 * hitsOfNote): a ratchet's (#675) a step's 1 / ratchet apart, a flam's (format 73) two FLAM apart, at most a step */
static uint32_t steps_hits_of(uint32_t tw, int32_t sl, int32_t fl, int32_t *every)
{
    uint32_t r;
    if (tw && ENG_TIME_RATCHET(tw) == ENG_HITS_FLAM) {
        *every = fl < sl ? fl : sl;
        if (*every < 1)
            *every = 1;
        return 2u;
    }
    r = steps_ratchet(tw);
    *every = r > 1u ? (sl / (int32_t)r > 1 ? sl / (int32_t)r : 1) : 0;
    return r;
}
/* samples between a flam's two hits at the Steps flam parameter's position (track.ts flamSamples) */
static int32_t steps_flam(const inst_t *it)
{
    return (int32_t)(FLAM_MS[clampi(round_q16(EF(it, STEPS_P_FLAM)), 0, (int32_t)FLAM_N - 1)] * ENG_SR / 1000u);
}
/* note word w's hits queued in the first free slot, the first `cnt` samples from now (none free: they are not played); a
 * flam's (tw) hits each last as a note does (steps_hit) */
static void steps_queue(uint32_t t, uint32_t w, uint32_t tw, int32_t cnt, int32_t every, uint32_t hits, uint32_t left, int32_t early)
{
    uint32_t h;
    for (h = 0; h < STEPS_HITS; h++)
        if (!steps_hits[h].hits) {
            hit_t *e = &steps_hits[h];
            steps_nhits[t]++;
            e->cnt = cnt;
            e->every = every;
            e->trk = (uint8_t)t;
            e->note = (uint8_t)NW_NOTE(w);
            e->vel = (uint8_t)NW_VEL(w);
            e->left = (uint8_t)left;
            e->hits = (uint8_t)hits;
            e->wrap = (uint8_t)(((w & ENG_NOTE_WRAP) ? HIT_WRAP : 0u) | (tw && ENG_TIME_RATCHET(tw) == ENG_HITS_FLAM ? HIT_FLAM : 0u));
            e->early = (int8_t)early;
            return;
        }
}
/* one more hit of slot h's note on track t now (tr: the transpose input's sample); muted, the note's hits go */
static void steps_hit(inst_t *it, uint32_t t, uint32_t node, uint32_t h, int32_t gate, int32_t sl, int32_t tr)
{
    hit_t *e = &steps_hits[h];
    int32_t note;
    uint32_t left;
    int was;
    if (it->s.stp.mute || STP_ROW_MUTED(it, e->note)) {   /* (a drum row muted, #1510: its note's hits go too) */
        e->hits = 0;
        steps_nhits[t]--;
        return;
    }
    note = clampi((int32_t)e->note + E.trk_shift[t], 0, 127);
    left = e->hits == 1u ? e->left : 0u;
    was = steps_sounding(t);
    steps_start(t, node, (uint32_t)clampi(note + (int32_t)(((int64_t)tr * 12 + 32768) >> 16), 0, 127), e->vel, left,
                steps_hold(left, gate, left || !e->every || (e->wrap & HIT_FLAM) ? sl : e->every));
    if (e->hits == 1u && (e->wrap & HIT_WRAP))
        E.trk_snd[t][E.trk_nsnd[t] - 1u].dr = SND_WRAP;
    it->s.stp.pitch = steps_pitch((uint32_t)note);
    it->s.stp.vel = (int32_t)(((uint32_t)e->vel << 16) / 127u);
    E.trk_last[t] = e->note;
    it->s.stp.gap = (uint8_t)was;
    e->early = -1;
    if (--e->hits)
        e->cnt = e->every;
    else
        steps_nhits[t]--;
}

/* swing, sw: the track's swing (Q16 past 50 %) and the step length it is a share of */
static void steps_fire(const node_t *nd, inst_t *it, int32_t k, int32_t len, int32_t gate, int32_t sl, int32_t tr, int32_t at, int32_t swing, int32_t sw)
{
    uint32_t t = nd->trk, node = (uint32_t)(nd - E.node), i, nx, j = 0, end, h, tw;
    int32_t semis = (int32_t)(((int64_t)tr * 12 + 32768) >> 16), dir = clampi(round_q16(EF(it, STEPS_P_DIR)), 0, 3), early, fl = steps_flam(it);
    int was, any = 0;
    for (i = 0; i < E.trk_nsnd[t]; i++) {
        snd_t *x = &E.trk_snd[t][i];
        if (x->left > 0 && x->cnt > 0 && !it->s.stp.mute) {
            if (!(x->dr & 0x7Fu))
                x->left--;
            else if (!steps_drone_lives(t, x, semis))
                x->left = 0;
            x->cnt = steps_hold(x->left, gate, sl);
        }
    }
    for (h = 0; steps_nhits[t] && h < STEPS_HITS; h++)   /* (the hits to come count the step too) */
        if (steps_hits[h].hits && steps_hits[h].trk == t && steps_hits[h].left > 0 && !it->s.stp.mute)
            steps_hits[h].left--;
    early = steps_early[t];
    steps_early[t] = -1;
    if (it->s.stp.mute || (E.trk_once[t] == 1u && once_end_at >= 0 && at >= once_end_at))
        return;                                  /* (play once: its passes played, it loops on until the last track's end,
                                                  * then no note more: D-820) */
    for (h = 0; steps_nhits[t] && h < STEPS_HITS; h++)   /* notes queued early for a step: this one's first hit now, if the clock
                                                  * came early; another step's go (a reset) */
        if (steps_hits[h].hits && steps_hits[h].trk == t && steps_hits[h].early >= 0) {
            if (steps_hits[h].early == k)
                steps_hit(it, t, node, h, gate, sl, tr);
            else {
                steps_hits[h].hits = 0;
                steps_nhits[t]--;
            }
        }
    end = (uint32_t)TRK_FIRST(t) + TRK_N(t);
    if (end > ENG_MAX_NOTES)
        end = ENG_MAX_NOTES;
    if (it->s.stp.skip == k && !it->s.stp.skipn)
        it->s.stp.skip = -1;                     /* (a step recorded ahead: none of its notes, #135) */
    else {
        was = steps_sounding(t);
        for (i = TRK_FIRST(t); i < end; i = nx) {
            uint32_t w = E.trk_note[i], left, r;
            int32_t key, note, every, off, m;
            nx = steps_after(i, end, &tw);
            if (NW_AT(w) != (uint32_t)k || !NW_VEL(w))
                continue;
            if (it->s.stp.skip == k && it->s.stp.skipn == NW_NOTE(w) + 1u) {   /* (a drum hit recorded ahead: only its note) */
                j++;
                continue;
            }
            m = eng_note_drone(w) ? 0 : steps_feel(it, node, w, tw, (uint32_t)k, it->s.stp.loop);
            if (early == k && m < 0) {           /* (judged and queued at the step before: #677) */
                j++;
                continue;
            }
            if (!steps_judge(it, t, i, (uint32_t)k, j++, it->s.stp.loop, it->s.stp.pass) || STP_ROW_MUTED(it, NW_NOTE(w)))
                continue;                        /* (judged as ever; a note of a drum row muted starts nothing, #1510) */
            note = clampi((int32_t)NW_NOTE(w) + E.trk_shift[t], 0, 127);   /* (a song entry's shift) */
            key = clampi(note + semis, 0, 127);
            if (eng_note_drone(w)) {                 /* (a drone tied onto itself: it goes on, nothing starts) */
                uint32_t q;
                for (q = 0; q < E.trk_nsnd[t]; q++)
                    if (E.trk_snd[t][q].dr == (SND_WRAP | (uint32_t)(k + 1)) && E.trk_snd[t][q].key == (uint32_t)key && E.trk_snd[t][q].cnt > 0)
                        break;
                if (q < E.trk_nsnd[t])
                    continue;
                left = 1u;
                tw = 0;                              /* (a drone ignores its ratchet and micro timing) */
            } else if (w & ENG_NOTE_WRAP)            /* (tied across the loop point: its length counts on into the next pass) */
                left = NW_LEN(w) - 1u;
            else {
                uint32_t remaining = (uint32_t)clampi(steps_cycle(len, dir) - it->s.stp.visit, 1, 126);
                left = (NW_LEN(w) < remaining ? NW_LEN(w) : remaining) - 1u;
            }
            /* a ratchet's hits (#675) a step's 1 / ratchet apart, each the gate of that long, the last one its length; a
             * flam's two its track's FLAM apart, each as long as a note; micro timing (#677) late: all of them
             * later (early: on the step, unless queued at the step before) */
            r = steps_hits_of(tw, sl, fl, &every);
            off = m > 0 ? (int32_t)(((int64_t)m * sl) / MICRO_STEPS) : 0;
            if (off > 0) {
                steps_queue(t, w, tw, off, every, r, left, -1);
                continue;
            }
            steps_start(t, node, (uint32_t)key, NW_VEL(w), r > 1u ? 0u : left,
                        steps_hold(r > 1u ? 0u : left, gate, r > 1u && ENG_TIME_RATCHET(tw) != ENG_HITS_FLAM ? every : sl));
            if ((w & ENG_NOTE_WRAP) && r == 1u)
                E.trk_snd[t][E.trk_nsnd[t] - 1u].dr = (uint8_t)(eng_note_drone(w) ? SND_WRAP | (uint32_t)(k + 1) : SND_WRAP);
            if (r > 1u)
                steps_queue(t, w, tw, every, every, r - 1u, left, -1);
            it->s.stp.pitch = steps_pitch((uint32_t)note);
            it->s.stp.vel = (int32_t)((NW_VEL(w) << 16) / 127u);
            E.trk_last[t] = (uint8_t)NW_NOTE(w);
            any = 1;
        }
        if (it->s.stp.skip == k)
            it->s.stp.skip = -1;
        if (any)
            it->s.stp.gap = (uint8_t)was;
    }
    {                                            /* micro timing early (#677): the next step's early notes are judged now
                                                  * and queued to play before it starts, within the pass, or into the next
                                                  * pass when it plays this pattern again (no song, nothing queued, not
                                                  * play once) */
        step_visit_t y = steps_next(it, len, dir);
        uint32_t pass, jj = 0;
        int32_t ahead;
        if (y.visit == 0 && ((E.song && E.song_n[E.song - 1u]) || E.trk_q[t] != 0xFFu || E.trk_once[t]))
            return;
        pass = y.visit == 0 ? it->s.stp.pass + 1u : it->s.stp.pass;
        ahead = sl - steps_swing(it->s.stp.visit, swing, sw) + steps_swing((uint32_t)y.visit, swing, sw);
        for (i = TRK_FIRST(t); i < end; i = nx) {
            uint32_t w = E.trk_note[i], left, r;
            int32_t m, c, every;
            nx = steps_after(i, end, &tw);
            if (NW_AT(w) != (uint32_t)y.pos || !NW_VEL(w))
                continue;
            m = eng_note_drone(w) ? 0 : steps_feel(it, node, w, tw, (uint32_t)y.pos, y.loop);
            if (m >= 0 || !steps_judge(it, t, i, (uint32_t)y.pos, jj, y.loop, pass)) {
                jj++;
                continue;
            }
            jj++;
            if (w & ENG_NOTE_WRAP)
                left = NW_LEN(w) - 1u;
            else {
                uint32_t remaining = (uint32_t)clampi(steps_cycle(len, dir) - y.visit, 1, 126);
                left = (NW_LEN(w) < remaining ? NW_LEN(w) : remaining) - 1u;
            }
            r = steps_hits_of(tw, sl, fl, &every);
            c = ahead + (int32_t)(((int64_t)m * sl) / MICRO_STEPS);
            steps_queue(t, w, tw, c > 1 ? c : 1, every, r, left ? left + 1u : 0u, y.pos);
        }
        steps_early[t] = (int8_t)y.pos;
    }
}

/* the Steps module (modules.ts steps): one step per `rate` of the clock while the transport runs (the first when it starts;
 * 1/64 is a tick and a half, every second step half a tick after a tick), or per rising edge in clk; every second step
 * late by the swing; its notes sound for their length (gate x their last step); trig is up while any sounds, pitch / vel
 * hold the last that started, keys out every note on / off */
/* Drum map (modules.ts drummap): each row's gate while its note is held (one low first sample when it restarts) and its
 * velocity; the notes come in through dm_keys */
static void m_drummap(const node_t *nd, inst_t *it, uint32_t n)
{
    uint32_t r;
    (void)nd;
    for (r = 0; r < DRUMMAP_NOUT / 2u; r++) {
        esig_t *g = it->out[2u * r];
        fill(g, (it->s.dm.gate >> r & 1u) ? ENG_ONE : 0, n);
        if (!IS_DUMMY(g) && (it->s.dm.gap >> r & 1u))
            g[0] = 0;
        fill(it->out[2u * r + 1u], it->s.dm.vel[r], n);
    }
    it->s.dm.gap = it->s.dm.fell = 0;
}

/* the end of a pass of track t (modules.ts stepsTurn): in a song, the next entry's pattern and shift (after the last, the
 * first again); else a queued pattern */
static void steps_turn(uint32_t t)
{
    uint32_t s = E.song;
    if (E.trk_once[t] > 1u)                      /* (play once, #632: at 1 its passes are played, it loops on: steps_fire) */
        E.trk_once[t]--;
    if (s && E.song_n[s - 1u]) {
        int32_t k = E.trk_spos[t] + 1 >= (int32_t)E.song_n[s - 1u] ? 0 : E.trk_spos[t] + 1;
        E.trk_spos[t] = (int8_t)k;
        E.trk_pat[t] = E.song_pat[s - 1u][k];
        E.trk_shift[t] = E.trk_drum[t] ? 0 : E.song_shift[s - 1u][k];
        E.trk_q[t] = 0xFFu;
        return;
    }
    E.trk_shift[t] = 0;
    if (E.trk_q[t] != 0xFFu)
        E.trk_pat[t] = E.trk_q[t];
    E.trk_q[t] = 0xFFu;
}

static const uint8_t RATE_HT[9] = {48, 32, 24, 16, 12, 8, 6, 96, 3};   /* half ticks a step: track.ts STEPS_RATE_HT */
/* the half ticks a step of the pattern track t plays: its own rate, else the track's (modules.ts steps: shape) */
static int32_t steps_ht(const inst_t *it, uint32_t t)
{
    return RATE_HT[TRK_P(t) && E.pat_rate[t][TRK_P(t)] != 0xFFu ? E.pat_rate[t][TRK_P(t)] : clampi(round_q16(EF(it, STEPS_P_RATE)), 0, 8)];
}
/* Song Position (#596; modules.ts stepsFf, the same): this block's start lands ff_ticks clock ticks into the song. Track t
 * takes every step before that tick without a sound, as m_steps takes them from the top: the start's first step, each
 * pass's end with a song's next entry or a queued pattern, its times round the pattern and its passes. The steps within a
 * pass go at once; once its passes repeat (in a song: its whole song, from its second time through), as many repeats as
 * fit go at once, so a long position costs no more than a short one. A step comes a step's half ticks after the one
 * before; after a step half a tick on (1/64) a rate of whole ticks waits for the tick after, as m_steps counts. Its half
 * ticks then stand where that tick leaves them. Returns the steps the start takes on its first sample: 1 when a step falls
 * on that tick, else 0. Out of line (ENG_RARE): only a start at a Song Position takes it */
ENG_RARE int32_t steps_ff(inst_t *it, uint32_t t, int32_t dir, int32_t *len, int32_t *ht)
{
    uint32_t end = 2u * ff_ticks, h = 0, last = 0, seen = 0, a_h = 0, a_loop = 0, a_pass = 0;   /* (in half ticks) */
    int song = E.song && E.song_n[E.song - 1u];
    while (h < end) {                            /* a step falls on half tick h, before the landing */
        int32_t r = steps_cycle(*len, dir) - 1 - (int32_t)it->s.stp.visit;
        if (it->s.stp.pos >= 0 && r > 0) {       /* the steps left before the pass's end */
            uint32_t m = (end - h - 1u) / (uint32_t)*ht + 1u;
            if (m > (uint32_t)r)
                m = (uint32_t)r;
            it->s.stp.visit = (uint8_t)(it->s.stp.visit + m);
            it->s.stp.pos = (int8_t)steps_pos_at(it, *len, dir, it->s.stp.visit, it->s.stp.loop);
            last = h + (m - 1u) * (uint32_t)*ht;
            h = last + (uint32_t)*ht;
            continue;
        }
        {                                        /* the pass's end, or the start's first step (m_steps's step there) */
            uint32_t was = E.trk_pat[t];
            uint32_t loop = it->s.stp.loop + 1u;
            steps_turn(t);
            it->s.stp.pass = it->s.stp.pos < 0 || E.trk_pat[t] != was ? 0u : it->s.stp.pass + 1u;
            if (it->s.stp.pos < 0)
                E.trk_pre[t] = 0;
            *len = steps_len(it, t);
            *ht = steps_ht(it, t);
            it->s.stp.pos = (int8_t)steps_pos_at(it, *len, dir, 0, loop);   /* (the next pass from its first step, #1132) */
            it->s.stp.visit = 0;
            it->s.stp.loop = loop;
        }
        last = h;
        h += (uint32_t)*ht + (!(*ht & 1) && (last & 1u));
        if (!song || E.trk_spos[t] == 0) {       /* a repeat begins: its second and third beginnings measure it */
            if (++seen == 2u) {
                a_h = last;
                a_loop = it->s.stp.loop;
                a_pass = it->s.stp.pass;
            } else if (seen == 3u) {
                uint32_t per = last - a_h, k = (end - last - 1u) / per;
                last += k * per;
                h += k * per;
                it->s.stp.loop += k * (it->s.stp.loop - a_loop);
                it->s.stp.pass += k * (it->s.stp.pass - a_pass);
                it->s.stp.pos = (int8_t)steps_pos_at(it, *len, dir, it->s.stp.visit, it->s.stp.loop);
            }
        }
    }
    it->s.stp.count = 0;
    it->s.stp.half = 0;
    if (h == end)
        return 1;
    it->s.stp.count = (int16_t)(end - last);     /* (as the tick before would leave them; a step half a tick on, 1/64) */
    if ((*ht & 1) && it->s.stp.count + 1 == *ht) {
        it->s.stp.half = (E.tick_len >> 1 > 0 ? E.tick_len >> 1 : 1) + 1;   /* (+1: this sample counts it down once) */
        it->s.stp.count = -1;
    }
    return 0;
}
/* PLAY from a SONG page entry (#596): the clock ticks from song s's top to the start of its entry k on the Steps track
 * `module`, each entry before it one pass of that track from its first step (its pattern's own length and rate, else the
 * track's). A step comes a step's half ticks after the one before; an entry of whole ticks a step that starts half a tick
 * after a tick (after a step of 1/64) takes its second step on a tick, half a tick later (m_steps, steps_ff). The tick
 * holds the entry's first step, or comes half a tick before it */
int eng_song_ticks(uint32_t module, uint32_t s, uint32_t k)
{
    const inst_t *it = steps_inst(module);
    uint32_t t, j, h = 0;
    int32_t dir;
    if (!it || s >= ENG_SONGS || k > E.song_n[s])
        return -1;
    t = E.node[module].trk;
    dir = clampi(round_q16(EF(it, STEPS_P_DIR)), 0, 3);
    for (j = 0; j < k; j++) {
        uint32_t p = E.song_pat[s][j], q = (E.pat_has[t] >> p & 1u) ? p : 0u;
        int32_t len = q && E.pat_len[t][q] ? E.pat_len[t][q] : clampi(round_q16(EF(it, STEPS_P_LEN)), 1, TRACK_STEPS);
        int32_t rate = q && E.pat_rate[t][q] != 0xFFu ? E.pat_rate[t][q] : clampi(round_q16(EF(it, STEPS_P_RATE)), 0, 8);
        h += (uint32_t)(steps_cycle(len, dir) * RATE_HT[rate]) + (!(RATE_HT[rate] & 1u) && (h & 1u));
    }
    return (int32_t)(h / 2u);
}
/* An internally clocked track with no reset cable, from sample i of an n-sample block: the first sample m_steps's loop must
 * take one at a time, n if none. Those are a gap or a hit to show, the transport's start (sample 0), the block's tick, a
 * half step's or a swung step's countdown reaching 0, and a timed note's end. Every sample before it only counts down and
 * writes the same outputs (steps_skip). */
static uint32_t steps_quiet(const inst_t *it, uint32_t t, uint32_t i, uint32_t n, int timed)
{
    uint32_t e = n, j;
    if (it->s.stp.gap || (i == 0 && (it->s.stp.hit || (E.running && !it->s.stp.run))))
        return i;
    if (E.tick_off >= (int32_t)i && (uint32_t)E.tick_off < e)
        e = (uint32_t)E.tick_off;
    if (it->s.stp.half > 0 && E.running && i + (uint32_t)it->s.stp.half - 1u < e)
        e = i + (uint32_t)it->s.stp.half - 1u;
    if (it->s.stp.pend > 0 && i + (uint32_t)it->s.stp.pend - 1u < e)
        e = i + (uint32_t)it->s.stp.pend - 1u;
    if (timed)
        for (j = 0; j < E.trk_nsnd[t]; j++)
            if (E.trk_snd[t][j].cnt > 0 && !E.trk_snd[t][j].thru && i + (uint32_t)E.trk_snd[t][j].cnt - 1u < e)
                e = i + (uint32_t)E.trk_snd[t][j].cnt - 1u;
    for (j = 0; steps_nhits[t] && j < STEPS_HITS; j++)   /* (a ratchet's or micro timing's hit to come: #675, #677) */
        if (steps_hits[j].hits && steps_hits[j].trk == t && i + (uint32_t)steps_hits[j].cnt - 1u < e)
            e = i + (uint32_t)steps_hits[j].cnt - 1u;
    return e;
}
/* k quiet samples (steps_quiet) at once, bit for bit what m_steps's loop does with them */
static void steps_skip(inst_t *it, uint32_t t, int timed, esig_t *trig, esig_t *keys, esig_t *pitch, esig_t *vel,
                       const esig_t *tr, uint32_t k)
{
    uint32_t j;
    int32_t up = E.trk_nsnd[t] && steps_sounding(t) ? ENG_ONE : 0;
    it->s.stp.r1 = 0;
    if (it->s.stp.half > 0 && E.running)
        it->s.stp.half -= (int32_t)k;
    it->s.stp.sst = (int32_t)((uint32_t)it->s.stp.sst + k);
    if (it->s.stp.pend > 0)
        it->s.stp.pend -= (int32_t)k;
    if (timed)
        for (j = 0; j < E.trk_nsnd[t]; j++)
            if (E.trk_snd[t][j].cnt > 0 && !E.trk_snd[t][j].thru)
                E.trk_snd[t][j].cnt -= (int32_t)k;
    for (j = 0; steps_nhits[t] && j < STEPS_HITS; j++)
        if (steps_hits[j].hits && steps_hits[j].trk == t)
            steps_hits[j].cnt -= (int32_t)k;
    fill(trig, up, k);
    fill(keys, up, k);
    fill(vel, it->s.stp.vel, k);
    for (j = 0; j < k; j++)
        pitch[j] = it->s.stp.pitch + tr[j];
}
static void m_steps(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *clk = it->in[STEPS_I_CLK], *reset = it->in[STEPS_I_RESET], *tr = it->in[STEPS_I_TRANSPOSE];
    esig_t *trig = it->out[STEPS_O_TRIG], *keys = it->out[STEPS_O_KEYS], *pitch = it->out[STEPS_O_PITCH], *vel = it->out[STEPS_O_VEL];
    uint32_t t = nd->trk, node = (uint32_t)(nd - E.node);
    int32_t len, dir = clampi(round_q16(EF(it, STEPS_P_DIR)), 0, 3), ht, step;
    int32_t swing = EF(it, STEPS_P_SWING) - 50 * ENG_ONE, gate = EF(it, STEPS_P_GATE);
    int ext = (nd->conn >> STEPS_I_CLK) & 1u;
    int timed;
    uint32_t i;
    if (E.trk_q[t] != 0xFFu && !E.running) {     /* stopped: a chosen pattern plays at once */
        E.trk_pat[t] = E.trk_q[t];
        E.trk_q[t] = 0xFFu;
    }
    len = steps_len(it, t);                      /* the pattern's own length and rate, else the track's (modules.ts shape) */
    ht = RATE_HT[TRK_P(t) && E.pat_rate[t][TRK_P(t)] != 0xFFu ? E.pat_rate[t][TRK_P(t)] : clampi(round_q16(EF(it, STEPS_P_RATE)), 0, 8)];
    step = (ht * E.tick_len) >> 1;               /* a step's samples */
    if (E.nthru || E.thru_kill)
        steps_thru(nd, it, len, ext, tr[0]);
    timed = steps_countdown(t);
    if (!ext && !E.running && it->s.stp.run) {   /* stopped: the hits to come go (#675, #677) */
        for (i = 0; steps_nhits[t] && i < STEPS_HITS; i++)
            if (steps_hits[i].hits && steps_hits[i].trk == t) {
                steps_hits[i].hits = 0;
                steps_nhits[t]--;
            }
        steps_early[t] = -1;
    }
    /* Stopped, internally clocked, nothing sounding, no hit, no swung step pending, no reset cable: no sample of the loop
     * below can step, fire or end a note (no tick falls: E.tick_off is -1 while stopped), so it would only count sst, keep
     * r1 at 0, clear gap and write constant outputs. The same in one pass, bit-identical (an idle track cost Canvas ~145 us
     * a block on the FM-1 in its per-sample loop) */
    if (n && !ext && !E.running && (E.tick_off < 0 || (uint32_t)E.tick_off >= n) && !it->s.stp.hit && it->s.stp.pend <= 0 &&
        !E.trk_nsnd[t] && reset == zero_buf) {
        it->s.stp.r1 = 0;
        it->s.stp.sst = (int32_t)((uint32_t)it->s.stp.sst + n);
        it->s.stp.gap = 0;
        fill(trig, 0, n);
        fill(keys, 0, n);
        fill(vel, it->s.stp.vel, n);
        if (tr == zero_buf)
            fill(pitch, it->s.stp.pitch, n);
        else if (!IS_DUMMY(pitch))
            for (i = 0; i < n; i++)
                pitch[i] = it->s.stp.pitch + tr[i];
        goto stopped;
    }
    for (i = 0; i < n; i++) {
        int32_t adv = 0, sl;
        if (!ext && reset == zero_buf) {         /* samples where nothing steps, fires or ends: in one pass (#802) */
            uint32_t e = steps_quiet(it, t, i, n, timed);
            if (e > i) {
                steps_skip(it, t, timed, trig + i, keys + i, pitch + i, vel + i, tr + i, e - i);
                i = e - 1u;
                continue;
            }
        }
        if (reset[i] >= 32768 && it->s.stp.r1 < 32768)
            it->s.stp.pos = -1;
        it->s.stp.r1 = reset[i];
        if (ext) {
            if (it->s.stp.since >= 0 && it->s.stp.since < (1 << 23))
                it->s.stp.since++;
            if (clk[i] >= 32768 && it->s.stp.c1 < 32768) {
                if (it->s.stp.since > 0)
                    it->s.stp.period = it->s.stp.since;
                it->s.stp.since = 0;
                adv++;
            }
            it->s.stp.c1 = clk[i];
        } else {
            if (i == 0 && E.running && !it->s.stp.run) {
                it->s.stp.count = 0;
                it->s.stp.half = 0;
                it->s.stp.pos = -1;
                E.trk_spos[t] = -1;              /* (a song starts again from its first entry) */
                if (ENG_RARELY(ff_ticks)) {      /* (a Song Position: the steps up to it without a sound, #596) */
                    adv += steps_ff(it, t, dir, &len, &ht);
                    step = (ht * E.tick_len) >> 1;
                } else {
                    adv++;
                }
            }
            if (it->s.stp.half > 0 && E.running && --it->s.stp.half == 0)
                adv++;
            if ((int32_t)i == E.tick_off) {
                int32_t q;
                if (it->s.stp.half > 0) {        /* (the clock came early: the step half a tick on is now) */
                    it->s.stp.half = 0;
                    adv++;
                }
                for (q = tick_skip; q < E.tick_n; q++)
                    if ((it->s.stp.count += 2) >= ht) {
                        it->s.stp.count = 0;
                        adv++;
                    }
                if ((ht & 1) && it->s.stp.count + 1 == ht) {   /* the next step falls half a tick from now (1/64) */
                    it->s.stp.half = E.tick_len >> 1 > 0 ? E.tick_len >> 1 : 1;
                    it->s.stp.count = -1;
                }
            }
        }
        sl = ext && it->s.stp.period > 0 ? it->s.stp.period : ext ? 6 * E.tick_len : step;   /* the gate's step length */
        if (i == 0 && it->s.stp.hit) {           /* a hit from the panel (eng_steps_hit): the last note sounds now, whatever the pattern */
            int was = steps_sounding(t);
            steps_start(t, node, (uint32_t)clampi((int32_t)E.trk_last[t] + (int32_t)(((int64_t)tr[i] * 12 + 32768) >> 16), 0, 127), it->s.stp.hit == 2u ? ACCENT_VEL : STEP_VEL, 0, steps_hold(0, gate, sl));
            it->s.stp.gap = (uint8_t)was;
            it->s.stp.hit = 0;
            timed = 1;
        }
        it->s.stp.sst++;
        for (uint32_t h = 0; steps_nhits[t] && h < STEPS_HITS; h++)   /* the hits to come (#675, #677), in slot order */
            if (steps_hits[h].hits && steps_hits[h].trk == t && --steps_hits[h].cnt == 0) {
                steps_hit(it, t, node, h, gate, sl, tr[i]);
                timed |= steps_countdown(t);
            }
        if (it->s.stp.pend > 0 && --it->s.stp.pend == 0 && (dir == 0 || it->s.stp.pstep < len)) {
            steps_fire(nd, it, it->s.stp.pstep, len, gate, sl, tr[i], (int32_t)i, swing, ext ? it->s.stp.period : step);
            timed |= steps_countdown(t);
        }
        for (; adv > 0; adv--) {
            int32_t sw, d = 0;
            step_visit_t next = steps_next(it, len, dir);
            if (next.visit == 0) {               /* the end of a pass: a song's next entry, a queued pattern */
                uint32_t was = E.trk_pat[t];
                steps_turn(t);
                it->s.stp.pass = it->s.stp.pos < 0 || E.trk_pat[t] != was ? 0u : it->s.stp.pass + 1u;   /* (trig conditions, #674) */
                if (it->s.stp.pos < 0)
                    E.trk_pre[t] = 0;
                len = steps_len(it, t);
                ht = RATE_HT[TRK_P(t) && E.pat_rate[t][TRK_P(t)] != 0xFFu ? E.pat_rate[t][TRK_P(t)] : clampi(round_q16(EF(it, STEPS_P_RATE)), 0, 8)];
                step = (ht * E.tick_len) >> 1;
                sl = ext && it->s.stp.period > 0 ? it->s.stp.period : ext ? 6 * E.tick_len : step;
                next.pos = steps_pos_at(it, len, dir, 0, next.loop);   /* (the next pass from its first step, #1132) */
            }
            sw = ext ? it->s.stp.period : step;
            /* In the new play modes a live length edit may end the pass before an old note's countdown: such a
             * note ends after this sample, so a note starting now still gets its low trig sample. A note whose
             * countdown ran out keeps its gate tail. Forward keeps its older behaviour (D-538). */
            if (next.visit == 0 && dir != 0) {
                uint32_t j;
                for (j = 0; j < E.trk_nsnd[t]; j++) {
                    snd_t *x = &E.trk_snd[t][j];
                    if (!x->thru && !x->dr && x->left > 0 && x->cnt > 0) {
                        x->left = 0;
                        x->cnt = 1;
                    }
                }
            }
            it->s.stp.pos = (int8_t)next.pos;
            it->s.stp.visit = (uint8_t)next.visit;
            it->s.stp.loop = next.loop;
            it->s.stp.sst = 0;
            it->s.stp.slen = sw;
            if ((it->s.stp.visit & 1) && swing > 0 && sw > 0)
                d = (int32_t)(((int64_t)swing * sw) / (50 * ENG_ONE));
            if (d > 0) {
                it->s.stp.pend = d;
                it->s.stp.pstep = it->s.stp.pos;
            } else {
                steps_fire(nd, it, it->s.stp.pos, len, gate, sl, tr[i], (int32_t)i, swing, sw);
                timed |= steps_countdown(t);
            }
        }
        {
            int up = E.trk_nsnd[t] && !it->s.stp.gap && steps_sounding(t);
            trig[i] = keys[i] = up ? ENG_ONE : 0;
            pitch[i] = it->s.stp.pitch + tr[i];
            vel[i] = it->s.stp.vel;
            if (it->s.stp.gap)
                it->s.stp.gap = 0;
            else if (timed && E.trk_nsnd[t]) {
                int32_t j;
                for (j = (int32_t)E.trk_nsnd[t] - 1; j >= 0; j--)
                    if (E.trk_snd[t][j].cnt > 0 && !E.trk_snd[t][j].thru && --E.trk_snd[t][j].cnt == 0)
                        steps_end(t, node, (uint32_t)j);
            }
        }
    }
stopped:
    for (i = 0; i < E.nrin; i++)
        if (E.rin[i].trk == t && E.rin[i].t < RIN_T_MAX)
            E.rin[i].t += (int32_t)n;
    it->s.stp.run = E.running;
}

/* play once (D-820): the sample of this block on which the pass of the Steps track nd ends (steps_turn), -1 none; from
 * where it stands before the block, its clock's steps counted as m_steps will count them (the start, a step half a tick
 * on, the block's ticks); a reset edge is not foreseen (modules.ts stepsTurnAt, the same) */
static int32_t steps_turn_at(const node_t *nd, uint32_t n)
{
    const inst_t *it = &inst_pool[nd->inst0];
    uint32_t t = nd->trk;
    int32_t len = steps_len(it, t), dir = clampi(round_q16(EF(it, STEPS_P_DIR)), 0, 3), need, q;
    int32_t ht = RATE_HT[TRK_P(t) && E.pat_rate[t][TRK_P(t)] != 0xFFu ? E.pat_rate[t][TRK_P(t)] : clampi(round_q16(EF(it, STEPS_P_RATE)), 0, 8)];
    int32_t count = it->s.stp.count, half = it->s.stp.half;
    if (!E.running)
        return -1;
    if (!it->s.stp.run)                          /* (the start: its first step, a pass's start, on sample 0) */
        return 0;
    need = it->s.stp.pos < 0 ? 1 : steps_cycle(len, dir) - it->s.stp.visit;   /* steps to the pass's end */
    if (half > 0 && half - 1 < (int32_t)n && (E.tick_off < 0 || half - 1 <= E.tick_off)) {
        if (--need == 0)
            return half - 1;
        half = 0;
    }
    if (E.tick_off >= 0) {
        if (half > 0 && --need == 0)
            return E.tick_off;
        for (q = tick_skip; q < E.tick_n; q++)
            if ((count += 2) >= ht) {
                count = 0;
                if (--need == 0)
                    return E.tick_off;
            }
    }
    return -1;
}
/* play once (D-820): the sample of this block on which the last track still playing its passes ends them (every such
 * track on its last pass and ending it in this block, the latest of them), -1 none (engine.ts the same) */
static int32_t steps_once_at(uint32_t n)
{
    uint32_t k;
    int32_t end = -1;
    if (once_st != 2u)
        return -1;
    for (k = 0; k < E.norder; k++) {
        const node_t *nd = &E.node[E.order[k]];
        int32_t a;
        if (nd->type != T_STEPS || E.trk_once[nd->trk] < 2u)
            continue;
        a = E.trk_once[nd->trk] == 2u ? steps_turn_at(nd, n) : -1;
        if (a < 0)
            return -1;
        end = a > end ? a : end;
    }
    return end;
}

/* The step sequencer (modules.ts seq): out is the current step all the time, gate follows the clock unless the step is a
 * rest (fully down, -1). A rising clock edge advances (fwd, back, pendulum, random), a rising reset edge goes to step 1. */
static void m_seq(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *clock = it->in[SEQ_I_CLOCK], *reset = it->in[SEQ_I_RESET];
    esig_t *out = it->out[SEQ_O_OUT], *gate = it->out[SEQ_O_GATE];
    const int32_t *steps = it->eff + SEQ_P_S1;   /* (read per sample: the pointer kept in a register) */
    int32_t len = clampi(round_q16(EF(it, SEQ_P_LEN)), 1, 8), dir = round_q16(EF(it, SEQ_P_DIR));
    int32_t pos = it->s.seq.pos, down = it->s.seq.down, c1 = it->s.seq.c1, r1 = it->s.seq.r1;
    int32_t y = it->s.seq.y, period = it->s.seq.period, since = it->s.seq.since, gleft = it->s.seq.gleft;
    int32_t gl = EF(it, SEQ_P_GLIDE), glen = EF(it, SEQ_P_GATE), k = 0;
    uint32_t seed = it->s.seq.seed, i;
    /* glide and gate length are fractions of the clock period (the last two edges): a one-pole on out reaching 99 % in
     * glide x period; the gate stays up gate x period after the edge (1 = legato). 0: out is the step, the gate the clock */
    if (gl > 0 && period > 0)
        k = env_rate_q8((uint64_t)(uint32_t)mul16(gl, period << 8));
    for (i = 0; i < n; i++) {
        int rst = reset[i] >= 32768 && r1 < 32768, clk = clock[i] >= 32768 && c1 < 32768;
        int32_t v;
        r1 = reset[i];
        c1 = clock[i];
        if (since >= 0 && since < (1 << 23))
            since++;
        if (clk) {
            if (since > 0)
                period = since;
            since = 0;
        }
        if (rst) {
            pos = 0;
            down = 0;
        } else if (clk) {
            if (pos >= len)
                pos = len - 1;
            if (dir == 1)
                pos = (pos + len - 1) % len;
            else if (dir == 2) {
                if (!down) {
                    if (pos + 1 < len)
                        pos++;
                    else {
                        pos = len - 2 > 0 ? len - 2 : 0;
                        down = 1;
                    }
                } else if (pos > 0)
                    pos--;
                else {
                    pos = len - 1 < 1 ? len - 1 : 1;
                    down = 0;
                }
            } else if (dir == 3) {
                seed = seed * 1664525u + 1013904223u;
                pos = (int32_t)((seed >> 16) % (uint32_t)len);
            } else
                pos = (pos + 1) % len;
        }
        v = steps[pos < len ? pos : len - 1];
        if (k > 0) {
            y += mulq(k, (v << 8) - y, 30);
            out[i] = (y + 128) >> 8;
        } else
            out[i] = v, y = v << 8;
        if (glen > 0 && period > 0) {
            if (clk)
                gleft = v > -ENG_ONE ? (int32_t)(((int64_t)glen * period + 32768) >> 16) : 0;
            gate[i] = gleft > 0 ? ENG_ONE : 0;
            if (gleft > 0)
                gleft--;
        } else
            gate[i] = clock[i] >= 32768 && v > -ENG_ONE ? ENG_ONE : 0;
    }
    it->s.seq.pos = (int8_t)pos;
    it->s.seq.down = (int8_t)down;
    it->s.seq.c1 = c1;
    it->s.seq.r1 = r1;
    it->s.seq.seed = seed;
    it->s.seq.y = y;
    it->s.seq.period = period;
    it->s.seq.since = since;
    it->s.seq.gleft = gleft;
}

static void m_clkdiv(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *clock = it->in[CLKDIV_I_CLOCK], *reset = it->in[CLKDIV_I_RESET];
    int32_t div = clampi(round_q16(EF(it, CLKDIV_P_DIV)), 1, 16), count = it->s.cdv.count, c1 = it->s.cdv.c1, r1 = it->s.cdv.r1;
    uint32_t i;
    for (i = 0; i < n; i++) {
        int hi;
        if (reset[i] >= 32768 && r1 < 32768)
            count = -1;
        else if (clock[i] >= 32768 && c1 < 32768)
            count = (count + 1) % (16 * div);
        r1 = reset[i];
        c1 = clock[i];
        hi = clock[i] >= 32768 && count >= 0;
        it->out[CLKDIV_O_OUT][i] = hi && count % div == 0 ? ENG_ONE : 0;
        it->out[CLKDIV_O_D2][i] = hi && (count & 1) == 0 ? ENG_ONE : 0;
        it->out[CLKDIV_O_D4][i] = hi && (count & 3) == 0 ? ENG_ONE : 0;
        it->out[CLKDIV_O_D8][i] = hi && (count & 7) == 0 ? ENG_ONE : 0;
    }
    it->s.cdv.count = count;
    it->s.cdv.c1 = c1;
    it->s.cdv.r1 = r1;
}

/* Euclid (modules.ts euclid, #1018), ported from KITTEN RACK's m_euclid (https://github.com/BlackKittenDevices/kitten-rack,
 * a GPL-3.0 fork of Matryoshka), with an accent and the engine's clock added. Step x of the pattern: 0 a rest, 1 a hit,
 * 2 an accented hit (modules.ts euclidStep) */
static uint8_t euclid_step(int32_t x, int32_t steps, int32_t hits, int32_t acc)
{
    if ((x * hits) % steps >= hits)
        return 0;
    return (x * hits / steps * acc) % hits < acc ? 2u : 1u;   /* (the hit's index among the hits: x hits / steps) */
}
/* the outputs from sample `from` to `to`: up (on step `hit`: trig, off or accent) or all down */
static void euclid_out(esig_t *const *o, int up, uint8_t hit, uint32_t from, uint32_t to)
{
    fill(o[0] + from, up && hit ? ENG_ONE : 0, to - from);
    fill(o[1] + from, up && !hit ? ENG_ONE : 0, to - from);
    fill(o[2] + from, up && hit == 2u ? ENG_ONE : 0, to - from);
}
/* a cable in clock: a step on each rising edge, the outputs up while the clock is; none: the engine's clock while the
 * transport runs, the first step on its start, then one each EUCLID_RATE_TICKS, the outputs up for half a step. The
 * outputs go in spans that end where something can change: a tick, the clock or reset crossing 0.5 (exact) */
static void m_euclid(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *clock = it->in[EUCLID_I_CLOCK], *reset = it->in[EUCLID_I_RESET];
    esig_t *const o[3] = {it->out[EUCLID_O_TRIG], it->out[EUCLID_O_OFF], it->out[EUCLID_O_ACCENT]};
    int32_t steps = clampi(round_q16(EF(it, EUCLID_P_STEPS)), 1, EUCLID_STEPS_MAX);
    int32_t hits = clampi(round_q16(EF(it, EUCLID_P_HITS)), 0, steps);
    int32_t rot = clampi(round_q16(EF(it, EUCLID_P_ROTATE)), 0, EUCLID_STEPS_MAX - 1);
    int32_t acc = clampi(round_q16(EF(it, EUCLID_P_ACCENT)), 0, hits);
    int32_t rt = EUCLID_RATE_TICKS[clampi(round_q16(EF(it, EUCLID_P_RATE)), 0, (int32_t)sizeof EUCLID_RATE_TICKS - 1)];
    int32_t width = (rt * E.tick_len) >> 1, pos = it->s.euc.pos, c1 = it->s.euc.c1, r1 = it->s.euc.r1, left = it->s.euc.left;
    int32_t count = it->s.euc.count, tick = E.tick_off;
    int ext = (nd->conn >> EUCLID_I_CLOCK) & 1u, start = E.running && !it->s.euc.run;
    uint8_t hit = it->s.euc.hit;
    uint32_t i, e;
    if (width < 1)
        width = 1;
    for (i = 0; i < n; i = e) {
        int32_t adv = 0;
        int hi = ext && clock[i] >= 32768, rs = reset[i] >= 32768;
        if (rs && r1 < 32768)
            pos = -1;
        if (ext)
            adv = hi && c1 < 32768;
        else {
            if (i == 0 && start) {       /* (PLAY: the first step now) */
                count = 0;
                pos = -1;
                adv = 1;
            }
            if ((int32_t)i == tick) {    /* (-1 while stopped; MIDI clock's ticks can come several to a sample) */
                int32_t q;
                for (q = tick_skip; q < E.tick_n; q++)
                    if (++count >= rt) {
                        count = 0;
                        adv++;
                    }
            }
        }
        if (adv) {
            pos = (pos + adv) % steps;
            hit = euclid_step((pos + rot) % steps, steps, hits, acc);
            left = width;
        }
        e = !ext && tick > (int32_t)i ? (uint32_t)tick : n;
        if (ext && reset != zero_buf)
            for (e = i + 1; e < n && (clock[e] >= 32768) == hi && (reset[e] >= 32768) == rs; e++)
                ;
        else if (ext)
            for (e = i + 1; e < n && (clock[e] >= 32768) == hi; e++)
                ;
        else if (reset != zero_buf) {
            uint32_t end = e;
            for (e = i + 1; e < end && (reset[e] >= 32768) == rs; e++)
                ;
        }
        r1 = reset[e - 1];
        if (ext) {
            c1 = clock[e - 1];
            euclid_out(o, hi, hit, i, e);
        } else {
            uint32_t up = left <= 0 ? 0u : (uint32_t)left < e - i ? (uint32_t)left : e - i;
            euclid_out(o, 1, hit, i, i + up);
            euclid_out(o, 0, hit, i + up, e);
            left -= (int32_t)up;
        }
    }
    it->s.euc.pos = (int8_t)pos;
    it->s.euc.c1 = c1;
    it->s.euc.r1 = r1;
    it->s.euc.left = left;
    it->s.euc.count = (int16_t)count;
    it->s.euc.hit = hit;
    it->s.euc.run = E.running;
}

static void m_sh(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *in = it->in[SH_I_IN], *clock = it->in[SH_I_CLOCK];
    esig_t *out = it->out[0];
    int track = round_q16(EF(it, SH_P_MODE)) == 1;
    int32_t v = it->s.sh.v, c1 = it->s.sh.c1;
    uint32_t i;
    for (i = 0; i < n; i++) {
        int up = clock[i] >= 32768;
        if (track ? up : up && c1 < 32768)
            v = in[i];
        c1 = clock[i];
        out[i] = v;
    }
    it->s.sh.v = v;
    it->s.sh.c1 = c1;
}

/* the Shift register's dac: the first `bits` stages as a binary number (s1 the highest bit), 0..1 in Q16, rounded
 * (modules.ts shregDac) */
static int32_t shreg_dac(uint32_t reg, int32_t bits)
{
    uint32_t d = (1u << bits) - 1u;
    return (int32_t)(((reg >> (SHREG_STAGES - bits)) * 65536u + (d >> 1)) / d);
}

/* Shift register (modules.ts shreg, #438): on a rising clock every stage takes the one before it and s1 takes a new bit,
 * `in` when patched, else stage `len` comes round; the bit flips when the flip stream's next value is under `flip`. A
 * rising reset restores the starting pattern and restarts the stream (it wins over a clock on the same sample). The
 * stages, dac and gate are written only where something reads them; between edges the stages hold. */
static void m_shreg(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *clock = it->in[SHREG_I_CLOCK], *in = it->in[SHREG_I_IN], *reset = it->in[SHREG_I_RESET];
    esig_t *dac = it->out[SHREG_O_DAC], *go = it->out[SHREG_O_GATE];
    int32_t len = clampi(round_q16(EF(it, SHREG_P_LEN)), 1, SHREG_STAGES), bits = clampi(round_q16(EF(it, SHREG_P_BITS)), 1, SHREG_STAGES);
    uint32_t flip = (uint32_t)clampi(EF(it, SHREG_P_FLIP), 0, ENG_ONE), rnd = it->s.shr.rnd, reg = it->s.shr.reg, i, j, from = 0;
    int data = (nd->conn >> SHREG_I_IN) & 1, c1 = it->s.shr.c1, r1 = it->s.shr.r1;
    int32_t dv = shreg_dac(reg, bits);
    if (!(nd->conn & ((1u << SHREG_I_CLOCK) | (1u << SHREG_I_RESET)))) {   /* no edges can come: everything holds */
        for (j = 0; j < SHREG_STAGES; j++)
            if (!IS_DUMMY(it->out[SHREG_O_S1 + j]))
                fill(it->out[SHREG_O_S1 + j], (reg >> (7 - j)) & 1u ? ENG_ONE : 0, n);
        if (!IS_DUMMY(dac))
            fill(dac, dv, n);
        if (!IS_DUMMY(go))
            fill(go, 0, n);
        it->s.shr.c1 = it->s.shr.r1 = 0;
        return;
    }
    for (i = 0; i <= n; i++) {
        int k = 0, r = 0, edge = 0;
        if (i < n) {
            k = clock[i] >= 32768;
            r = reset[i] >= 32768;
            edge = (r && !r1) || (k && !c1);
        }
        if (edge || i == n) {                /* the stages and dac held over from..i-1 */
            for (j = 0; j < SHREG_STAGES; j++) {
                esig_t *o = it->out[SHREG_O_S1 + j];
                if (!IS_DUMMY(o))
                    fill(o + from, (reg >> (7 - j)) & 1u ? ENG_ONE : 0, i - from);
            }
            if (!IS_DUMMY(dac))
                fill(dac + from, dv, i - from);
            from = i;
            if (i == n)
                break;
            if (r && !r1) {
                reg = it->s.shr.pat;
                rnd = it->s.shr.rnd0;
            } else {
                uint32_t src = data ? in[i] >= 32768 : (reg >> (SHREG_STAGES - len)) & 1u;
                rnd = lcg(rnd);
                reg = (reg >> 1) | ((src ^ ((rnd >> 16) < flip)) << 7);
            }
            dv = shreg_dac(reg, bits);
        }
        c1 = k;
        r1 = r;
        if (!IS_DUMMY(go))
            go[i] = k && (reg & 0x80u) ? ENG_ONE : 0;
    }
    it->s.shr.rnd = rnd;
    it->s.shr.reg = (uint8_t)reg;
    it->s.shr.c1 = (uint8_t)c1;
    it->s.shr.r1 = (uint8_t)r1;
}

/* Comparator (modules.ts comp, #438): gt while a - b - thresh is above hyst, until it falls below -hyst; lt its inverse;
 * trig the sample gt rises on */
static void m_comp(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *a = it->in[COMP_I_A], *b = it->in[COMP_I_B];
    esig_t *gt = it->out[COMP_O_GT], *lt = it->out[COMP_O_LT], *tr = it->out[COMP_O_TRIG];
    int32_t t = EF(it, COMP_P_THRESH), h = EF(it, COMP_P_HYST);
    int hi = it->s.cmp.hi;
    uint32_t i;
    for (i = 0; i < n; i++) {
        int32_t d = a[i] - b[i] - t;
        int was = hi;
        if (was ? d < -h : d > h)
            hi = !was;
        gt[i] = hi ? ENG_ONE : 0;
        lt[i] = hi ? 0 : ENG_ONE;
        tr[i] = hi && !was ? ENG_ONE : 0;
    }
    it->s.cmp.hi = (uint8_t)hi;
    (void)nd;
}
/* the sample d (Q16 samples) before place `at` of a delay line of len samples (a power of two), between two samples linearly */
static int32_t stu_read(const esig_t *line, uint32_t len, uint32_t at, int32_t d)
{
    int32_t y0 = line[(at - ((uint32_t)d >> 16)) & (len - 1u)], y1 = line[(at - ((uint32_t)d >> 16) - 1u) & (len - 1u)];
    return y0 + (int32_t)((((int64_t)y1 - y0) * (d & 0xFFFF)) >> 16);
}
/* Stereo utility (modules.ts stutil, #1324, #1474): left side = in + l (the left of a stereo cable into `in`, or a mono one),
 * right side = r (cab_feed adds `in`'s right side, or its mono cable, to it). In order (D-1268): swap, each side's delay
 * (held to its lines, sized at load: stu_len), invert, then the mode with width before balance: L/R (width around the mid,
 * balance), M/S encode (M = (L + R) / 2, S = (L - R) / 2; width on S, balance), M/S decode (width on S, balance, L = M + S,
 * R = M - S: encode then decode gives back R exactly, L at most one step lower). A gain of ENG_ONE and a delay of 0 are
 * skipped (mul16(v, ENG_ONE) and stu_read(.., 0) give v: the same samples). Out of line: kept off the hot code (FAST_TEXT) */
#define STU_MUL(v, g) ((g) == ENG_ONE ? (v) : mul16((v), (g)))
static __attribute__((noinline)) void m_stutil(inst_t *it, uint32_t n)
{
    const esig_t *in = it->in[STUTIL_I_IN], *il = it->in[STUTIL_I_L], *ir = it->in[STUTIL_I_R];
    const uint32_t len = it->s.stu.len;
    esig_t *lb = it->s.stu.buf, *rb = lb + len, *oo = it->out[STUTIL_O_OUT], *ol = it->out[STUTIL_O_L], *orr = it->out[STUTIL_O_R];
    const int32_t mode = round_q16(EF(it, STUTIL_P_MODE)), inv = round_q16(EF(it, STUTIL_P_INVERT)), swap = EF(it, STUTIL_P_SWAP) >= 32768;
    const int32_t b = clampi(EF(it, STUTIL_P_BAL), -ENG_ONE, ENG_ONE), w = clampi(EF(it, STUTIL_P_WIDTH), 0, 2 * ENG_ONE);
    const int32_t gx = b > 0 ? ENG_ONE - b : ENG_ONE, gy = b < 0 ? ENG_ONE + b : ENG_ONE;
    const int32_t top = len ? (int32_t)(((len - 2u) << 16) | 0xFFFFu) : 0;   /* (the longest delay its lines hold) */
    const int32_t dl = clampi(stu_delay(EF(it, STUTIL_P_DL)), 0, top), dr = clampi(stu_delay(EF(it, STUTIL_P_DR)), 0, top);
    uint32_t at = it->s.stu.w, i;
    for (i = 0; i < n; i++) {
        int32_t a = in[i] + il[i], z = ir[i], x, y;
        if (swap) {
            x = a;
            a = z;
            z = x;
        }
        if (len) {
            lb[at] = a;
            rb[at] = z;
            if (dl)
                a = stu_read(lb, len, at, dl);
            if (dr)
                z = stu_read(rb, len, at, dr);
            at = (at + 1u) & (len - 1u);
        }
        if (inv & 1)
            a = -a;
        if (inv & 2)
            z = -z;
        if (mode == 1) {
            x = STU_MUL((a + z) >> 1, gx);
            y = STU_MUL(STU_MUL((a - z) >> 1, w), gy);
        } else if (mode == 2) {
            int32_t m = STU_MUL(a, gx), s = STU_MUL(STU_MUL(z, w), gy);
            x = m + s;
            y = m - s;
        } else {
            x = a;
            y = z;
            if (w != ENG_ONE) {
                int32_t m = x + y, s = mul16(x - y, w);
                x = (m + s) >> 1;
                y = (m - s) >> 1;
            }
            x = STU_MUL(x, gx);
            y = STU_MUL(y, gy);
        }
        oo[i] = ol[i] = x;
        orr[i] = y;
    }
    it->s.stu.w = at;
}
#undef STU_MUL

/* DX7 (modules.ts dx7, #1338): one DX7 voice, dx7.h run on this copy's state. vel and the operator inputs count only when
 * cabled (an operator's cable replaces its sine). Out of line: kept off the hot code (FAST_TEXT) */
static __attribute__((noinline)) void m_dx7(const node_t *nd, inst_t *it, uint32_t n)
{
    dx7_io_t io;
    uint32_t k;
    io.pitch = it->in[DX7_I_PITCH];
    io.gate = it->in[DX7_I_GATE];
    io.vel = (nd->conn >> DX7_I_VEL) & 1u ? it->in[DX7_I_VEL] : 0;
    for (k = 0; k < 6u; k++)
        io.x[k] = (nd->conn >> (DX7_I_OP1 + k)) & 1u ? it->in[DX7_I_OP1 + k] : 0;
    io.level = EF(it, DX7_P_LEVEL);
    io.tune = EF(it, DX7_P_TUNE);
    io.mod = EF(it, DX7_P_MOD);
    io.range = EF(it, DX7_P_RANGE);
    io.dest = EF(it, DX7_P_DEST);
    io.ops = EF(it, DX7_P_OPS);
    io.t = E.frames;
    dx7_run(it->s.dx7.s, &io, it->out[DX7_O_OUT], n);
}

/* Low pass gate (modules.ts lpg, #1018), ported from KITTEN RACK's m_lpg (https://github.com/BlackKittenDevices/kitten-rack,
 * a GPL-3.0 fork of Matryoshka): the vactrol opens two one-poles and, in combo, the gain. res (added here) feeds the
 * second one-pole back against the input, the input raised by as much, at LPG_RES_K x res x (1 - vac^2)^2, so it rings
 * while the gate is nearly closed and stays stable as it opens. vca runs no filter. Single-precision float inside
 * (D-1112): the vactrol 0..1, the one-poles in steps of Q16; the output is cut toward zero to a whole step. D-1109: one-poles
 * both under LPG_END at the end of a block are set to exactly zero, so a ring with no input ends at exactly zero. */
#define LPG_END (1.0f / 256.0f)             /* 1/256 of the output's step */
static void m_lpg(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *in = it->in[LPG_I_IN], *cv = it->in[LPG_I_CV], *st = it->in[LPG_I_STRIKE];
    esig_t *out = it->out[LPG_O_OUT];
    const float clip = (float)(LPG_CLIP_Q24 >> 8), q30 = 1.0f / 1073741824.0f, q16 = 1.0f / 65536.0f;
    float ka = (float)env_rate(LPG_ATTACK_Q16) * q30, kd = (float)env_rate(EF(it, LPG_P_DECAY)) * q30;
    float kr = (float)EF(it, LPG_P_RES) * ((float)LPG_RES_K_Q16 * q16 * q16), lvl = (float)EF(it, LPG_P_LEVEL) * q16;
    int32_t off = EF(it, LPG_P_OFFSET), t1 = it->s.lpg.t1;
    int mode = round_q16(EF(it, LPG_P_MODE));
    float vac = it->s.lpg.vac, y1 = it->s.lpg.y1, y2 = it->s.lpg.y2;
    uint32_t i;
    for (i = 0; i < n; i++) {
        float d, x, y;
        if (st[i] >= 32768 && t1 < 32768)
            vac = 1.0f;                                     /* strike: open at once */
        t1 = st[i];
        d = (float)clampi(cv[i] + off, 0, ENG_ONE) * q16 - vac;
        if (d > 0.0f)
            vac += d * ka;
        else                                                /* the release slows down as it closes: kd (0.25 + 0.75 vac) */
            vac += d * (kd * (0.25f + 0.75f * vac));
        x = clampf((float)in[i], clip);
        if (mode == 2)
            y = x * vac;
        else {
            float v2 = vac * vac, g = 0.002f + 0.9f * v2, u = x;
            if (kr > 0.0f) {
                float w = 1.0f - v2;
                u = clampf(x + kr * (w * w) * (x - y2), clip);
            }
            y1 += (u - y1) * g;
            y2 += (y1 - y2) * g;
            y = mode == 1 ? y2 : y2 * vac;
        }
        out[i] = (int32_t)(y * lvl);
    }
    if (y1 < LPG_END && y1 > -LPG_END && y2 < LPG_END && y2 > -LPG_END)
        y1 = y2 = 0.0f;
    it->s.lpg.vac = vac;
    it->s.lpg.y1 = y1;
    it->s.lpg.y2 = y2;
    it->s.lpg.t1 = t1;
    (void)nd;
}

/* EQ (modules.ts eq, #1107): one band of a parametric equalizer. A trapezoidal state variable filter in single-precision
 * float (D-1112), states in steps of Q16 held to +-EQ_LIM, the output cut toward zero to a whole step; its six numbers
 * (eq_design) are worked out in float only when a setting changes (D-1111), without libm, so the FM-1, the editor's wasm
 * engine and the host give the same bits. */
#include "eq_design.h"                     /* eq_design: the six numbers (shared with the master EQ, master_eq.h) */

/* the six numbers are worked out again only when shape, freq, gain or q changes; from the old ones to the new they go in
 * straight lines over the block (no click, no zipper). D-1109: states both under RING_END at the end of a silent block
 * are set to exactly zero. */
static void m_eq(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *in = it->in[EQ_I_IN];
    esig_t *out = it->out[EQ_O_OUT];
    int32_t key[4] = {round_q16(EF(it, EQ_P_SHAPE)), EF(it, EQ_P_FREQ), EF(it, EQ_P_GAIN), EF(it, EQ_P_Q)};
    float *c = it->s.eq.c, s1 = it->s.eq.s1, s2 = it->s.eq.s2, d[6];
    float a1 = c[0], a2 = c[1], a3 = c[2], c0 = c[3], c1 = c[4], c2 = c[5];
    int ramp = 0;
    uint32_t i, j;
    if (!it->s.eq.ok || key[0] != it->s.eq.key[0] || key[1] != it->s.eq.key[1] || key[2] != it->s.eq.key[2] || key[3] != it->s.eq.key[3]) {
        const float q16 = 1.0f / 65536.0f;
        float t[6];
        eq_design(key[0], (float)key[1] * q16, (float)key[2] * q16, (float)key[3] * q16, t);
        if (it->s.eq.ok) {
            float rn = 1.0f / (float)n;
            for (j = 0; j < 6u; j++)
                d[j] = (t[j] - c[j]) * rn;
            ramp = 1;
        } else {
            a1 = t[0];
            a2 = t[1];
            a3 = t[2];
            c0 = t[3];
            c1 = t[4];
            c2 = t[5];
        }
        for (j = 0; j < 6u; j++)
            c[j] = t[j];
        for (j = 0; j < 4u; j++)
            it->s.eq.key[j] = key[j];
        it->s.eq.ok = 1;
    }
    if (ramp)
        for (i = 0; i < n; i++) {
            float v0 = (float)in[i], v3, v1, v2;
            a1 += d[0];
            a2 += d[1];
            a3 += d[2];
            c0 += d[3];
            c1 += d[4];
            c2 += d[5];
            v3 = v0 - s2;
            v1 = a1 * s1 + a2 * v3;
            v2 = s2 + a2 * s1 + a3 * v3;
            s1 = clampf(2.0f * v1 - s1, EQ_LIM);
            s2 = clampf(2.0f * v2 - s2, EQ_LIM);
            out[i] = (int32_t)clampf(c0 * v0 + c1 * v1 + c2 * v2, EQ_LIM);
        }
    else
        for (i = 0; i < n; i++) {
            float v0 = (float)in[i], v3 = v0 - s2;
            float v1 = a1 * s1 + a2 * v3, v2 = s2 + a2 * s1 + a3 * v3;
            s1 = clampf(2.0f * v1 - s1, EQ_LIM);
            s2 = clampf(2.0f * v2 - s2, EQ_LIM);
            out[i] = (int32_t)clampf(c0 * v0 + c1 * v1 + c2 * v2, EQ_LIM);
        }
    {
        float st[2] = {s1, s2};
        if (ring_endf(st, 2) && ring_quiet(in, n))
            s1 = s2 = 0.0f;
    }
    it->s.eq.s1 = s1;
    it->s.eq.s2 = s2;
    (void)nd;
}

/* the Range module's curve on t (Q16; modules.ts rangeCurve): t + c t (t - 1) inside 0..1, straight on with the end's
 * slope outside it (1 - c below, 1 + c above) */
static int32_t range_curve(int32_t t, int32_t c)
{
    if (t < 0)
        return t - mul16(t, c);
    if (t > ENG_ONE)
        return ENG_ONE + mul16(t - ENG_ONE, ENG_ONE + c);
    return t + mul16(c, mul16(t, t - ENG_ONE));
}

/* Range (#526; modules.ts range): in from in low..in high to out low..out high along the curve; clamp holds t to 0..1,
 * else t stays within +-RANGE_T_MAX. 1 / (in high - in low) is worked out once a block (Q16), so a sample costs three
 * 64-bit multiplies, two fewer with the curve at 0. */
static void m_range(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *x = it->in[RANGE_I_IN];
    esig_t *o = it->out[RANGE_O_OUT];
    int32_t lo = EF(it, RANGE_P_INLO), span = EF(it, RANGE_P_INHI) - lo;
    int32_t olo = EF(it, RANGE_P_OUTLO), ospan = EF(it, RANGE_P_OUTHI) - olo;
    int32_t c = clampi(EF(it, RANGE_P_CURVE), -ENG_ONE, ENG_ONE);
    const int32_t clamp = EF(it, RANGE_P_CLAMP) >= ENG_ONE / 2;
    /* tlo 0 or -RANGE_T_MAX Q16 as a shift of clamp - 1 */
    const int32_t thi = clamp ? ENG_ONE : RANGE_T_MAX * ENG_ONE, tlo = (clamp - 1) * (RANGE_T_MAX * ENG_ONE);
    int64_t inv = span ? ((int64_t)1 << 32) / span : 0;
    uint32_t i;
    for (i = 0; i < n; i++) {
        int64_t t = ((int64_t)(x[i] - lo) * inv) >> 16;
        int32_t u = t < tlo ? tlo : t > thi ? thi : (int32_t)t;
        if (c)
            u = range_curve(u, c);
        o[i] = olo + (int32_t)(((int64_t)u * ospan) >> 16);
    }
    (void)nd;
}

/* Matrix (#525; modules.ts matrix): out o = the sum of in i x pin (i, o) (Q16, -1..1), the pins at block rate as a Mixer's
 * levels. Only outputs something reads are written, and of each only the inputs patched with a pin off 0 are read, so a
 * sparse matrix costs what its pins in use cost. */
#define MATRIX_N MATRIX_NOUT
static void m_matrix(const node_t *nd, inst_t *it, uint32_t n)
{
    uint32_t i, o, k, m;
    for (o = 0; o < MATRIX_N; o++) {
        esig_t *out = it->out[MATRIX_O_OUT1 + o];
        const esig_t *src[MATRIX_N];
        int32_t g[MATRIX_N];
        if (IS_DUMMY(out))
            continue;
        for (m = 0, k = 0; k < MATRIX_N; k++) {
            int32_t a = EF(it, MATRIX_P_I1O1 + o * MATRIX_N + k);
            if (a && (nd->conn >> (MATRIX_I_IN1 + k)) & 1u) {
                src[m] = it->in[MATRIX_I_IN1 + k];
                g[m++] = a;
            }
        }
        switch (m) {
        case 0:
            fill(out, 0, n);
            break;
        case 1:
            for (i = 0; i < n; i++)
                out[i] = mul16(src[0][i], g[0]);
            break;
        case 2:
            for (i = 0; i < n; i++)
                out[i] = mul16(src[0][i], g[0]) + mul16(src[1][i], g[1]);
            break;
        default:
            for (i = 0; i < n; i++) {
                int32_t v = mul16(src[0][i], g[0]) + mul16(src[1][i], g[1]) + mul16(src[2][i], g[2]);
                if (m > 3u)
                    v += mul16(src[3][i], g[3]);
                out[i] = v;
            }
            break;
        }
    }
}

/* the quantizer's scales (modules.ts SCALES), semitones above the root */
static const uint8_t SC_CHROM[] = {0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11}, SC_MAJ[] = {0, 2, 4, 5, 7, 9, 11}, SC_MIN[] = {0, 2, 3, 5, 7, 8, 10};
static const uint8_t SC_PMAJ[] = {0, 2, 4, 7, 9}, SC_PMIN[] = {0, 3, 5, 7, 10}, SC_DOR[] = {0, 2, 3, 5, 7, 9, 10}, SC_MIX[] = {0, 2, 4, 5, 7, 9, 10};
static const uint8_t SC_BLUES[] = {0, 3, 5, 6, 7, 10}, SC_WHOLE[] = {0, 2, 4, 6, 8, 10}, SC_FIFTH[] = {0, 7}, SC_OCT[] = {0};
static const struct { const uint8_t *st; uint8_t n; } SCALES[] = {
    {SC_CHROM, 12}, {SC_MAJ, 7}, {SC_MIN, 7}, {SC_PMAJ, 5}, {SC_PMIN, 5}, {SC_DOR, 7}, {SC_MIX, 7}, {SC_BLUES, 6}, {SC_WHOLE, 6}, {SC_FIFTH, 2}, {SC_OCT, 1},
};
#define N_SCALES ((int32_t)(sizeof SCALES / sizeof SCALES[0]))
#define OCT_Q16 (12 * ENG_ONE)

static void m_quant(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *in = it->in[QUANT_I_IN];
    esig_t *out = it->out[0];
    int32_t si = clampi(round_q16(EF(it, QUANT_P_SCALE)), 0, N_SCALES - 1), root = round_q16(EF(it, QUANT_P_ROOT));
    const uint8_t *sc = SCALES[si].st;
    uint32_t ns = SCALES[si].n, i, k;
    int32_t previous = 0, quantized = 0;
    for (i = 0; i < n; i++) {
        int32_t sample = in[i], semis, oct, w, best, bd;
        if (i && sample == previous) {
            out[i] = quantized;
            continue;
        }
        previous = sample;
        semis = clampi(sample, -(1 << 27), 1 << 27) * 12 - root * ENG_ONE;
        oct = semis >= 0 ? semis / OCT_Q16 : -((-semis + OCT_Q16 - 1) / OCT_Q16);     /* floor */
        w = semis - oct * OCT_Q16;
        best = sc[0] * ENG_ONE;
        bd = w - best < 0 ? best - w : w - best;
        for (k = 1; k <= ns; k++) {
            int32_t d = (k < ns ? sc[k] : sc[0] + 12) * ENG_ONE, dd = w - d < 0 ? d - w : w - d;
            if (dd < bd) {
                bd = dd;
                best = d;
            }
        }
        quantized = (oct * OCT_Q16 + best + root * ENG_ONE) / 12;
        out[i] = quantized;
    }
}

static void m_pulse(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *trig = it->in[PULSE_I_TRIG];
    esig_t *out = it->out[0];
    int32_t len = (int32_t)((((uint64_t)(uint32_t)EF(it, PULSE_P_TIME) * ENG_SR) + 32768u) >> 16), rem = it->s.pls.rem, t1 = it->s.pls.t1;
    uint32_t i;
    if (len < 1)
        len = 1;
    if (EF(it, PULSE_P_INF) >= 32768) {          /* inf: the window does not count down */
        for (i = 0; i < n; i++) {
            if (trig[i] >= 32768 && t1 < 32768)
                rem = len;
            t1 = trig[i];
            out[i] = rem > 0 ? ENG_ONE : 0;
        }
    } else
        for (i = 0; i < n; i++) {
            if (trig[i] >= 32768 && t1 < 32768)
                rem = len;
            t1 = trig[i];
            out[i] = rem > 0 ? ENG_ONE : 0;
            if (rem > 0)
                rem--;
        }
    it->s.pls.rem = rem;
    it->s.pls.t1 = t1;
}

/* equal-power pan: (p + 1) / 8 of a turn, r = sin, l = cos */
static void m_pan(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *in = it->in[PAN_I_IN], *pos = it->in[PAN_I_POS];
    esig_t *l = it->out[PAN_O_L], *r = it->out[PAN_O_R];
    int32_t base = EF(it, PAN_P_PAN);
    uint32_t i;
    /* With no position cable, the effective knob value is fixed for this block. */
    if (pos == zero_buf) {
        uint32_t turn = (uint32_t)(clampi(base, -ENG_ONE, ENG_ONE) + ENG_ONE) << 13;
        int32_t gl = sin_turn(turn + 0x40000000u), gr = sin_turn(turn);
        for (i = 0; i < n; i++) {
            l[i] = mul16(in[i], gl);
            r[i] = mul16(in[i], gr);
        }
        return;
    }
    for (i = 0; i < n; i++) {
        int32_t p = clampi(base + pos[i], -ENG_ONE, ENG_ONE);
        uint32_t turn = (uint32_t)(p + ENG_ONE) << 13;
        l[i] = mul16(in[i], sin_turn(turn + 0x40000000u));
        r[i] = mul16(in[i], sin_turn(turn));
    }
}

static void m_xfade(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *a = it->in[XFADE_I_A], *b = it->in[XFADE_I_B], *pos = it->in[XFADE_I_POS];
    esig_t *out = it->out[0];
    int32_t base = EF(it, XFADE_P_MIX);
    uint32_t i;
    UNROLL4
    for (i = 0; i < n; i++) {
        int32_t m = clampi(base + pos[i], 0, ENG_ONE);
        out[i] = mul16(a[i], ENG_ONE - m) + mul16(b[i], m);
    }
}

/* Selector (modules.ts select): `pos` plus the `pos` input (read once per block; 0..1 spans 1..count), rounded, chooses
 * one of in1..in8; out = that input + its value v1..v8, its gate high, the others low. `fade` (ms) moves every input's
 * weight towards 1 (chosen) or 0 by a fixed Q16 increment per sample (modules.ts selectFadeInc) */
#define SEL_N (SELECT_NOUT - 1)   /* its positions: the outputs less out */
static void m_select(inst_t *it, uint32_t n)
{
    esig_t *out = it->out[SELECT_O_OUT];
    int32_t cnt = clampi(round_q16(EF(it, SELECT_P_COUNT)), 2, SEL_N);
    int32_t pos = EF(it, SELECT_P_POS) + it->in[SELECT_I_POS][0] * (cnt - 1);
    int32_t k = clampi((pos + 32768) >> 16, 1, cnt) - 1;
    /* samples of the fade: fade (Q16 ms) x ENG_SR / 1000, as (ENG_SR << 16) / 1000 = 2891317 in Q16 */
    uint32_t fs = (uint32_t)(((int64_t)clampi(EF(it, SELECT_P_FADE), 0, 100 << 16) * 2891317) >> 32);
    int32_t inc = fs ? (int32_t)(65536u / fs) : ENG_ONE;
    uint32_t i, j;
    if (it->s.sel.k < 0 || (k != it->s.sel.k && inc >= ENG_ONE)) {
        for (j = 0; j < SEL_N; j++)
            it->s.sel.w[j] = 0;
        it->s.sel.w[k] = ENG_ONE;
        it->s.sel.fading = 0;
    } else if (k != it->s.sel.k) {
        it->s.sel.fading = 1;
    }
    it->s.sel.k = (int8_t)k;
    if (!it->s.sel.fading) {
        const esig_t *x = it->in[SELECT_I_IN1 + k];
        int32_t v = EF(it, SELECT_P_V1 + k);
        if (x == zero_buf)
            fill(out, v, n);
        else if (!IS_DUMMY(out)) {
            UNROLL4
            for (i = 0; i < n; i++)
                out[i] = x[i] + v;
        }
    } else {
        int32_t *w = it->s.sel.w;
        uint32_t busy = 0;
        for (i = 0; i < n; i++) {
            int32_t y = 0;
            for (j = 0; j < SEL_N; j++) {
                int32_t t = (int32_t)j == k ? ENG_ONE : 0, wj = w[j];
                if (wj == 0 && t == 0)
                    continue;
                wj = wj < t ? (wj + inc < t ? wj + inc : t) : (wj - inc > t ? wj - inc : t);
                w[j] = wj;
                y += mul16(it->in[SELECT_I_IN1 + j][i] + EF(it, SELECT_P_V1 + j), wj);
            }
            out[i] = y;
        }
        for (j = 0; j < SEL_N; j++)
            busy |= (uint32_t)(w[j] != ((int32_t)j == k ? ENG_ONE : 0));
        it->s.sel.fading = (uint8_t)busy;
    }
    for (j = 0; j < SEL_N; j++)                  /* the gates (fill: nothing for an unconnected one) */
        fill(it->out[SELECT_O_G1 + j], (int32_t)j == k ? ENG_ONE : 0, n);
}

/* the formants (Hz) of A E I O U; gains 1, 1/2, 1/4 */
static const int16_t FORMANT_HZ[5][3] = {{730, 1090, 2440}, {530, 1840, 2480}, {390, 1990, 2550}, {570, 840, 2410}, {440, 1020, 2240}};

/* three parallel SVF band passes (normalized band k v1, peak 1) at the formants of vowel + input, set once per block.
 * Single-precision float inside the module (D-1112), as the Multimode filter's stage 1: the states in steps of Q16, held
 * to +-1024, the output cut toward zero to a whole step; k = 1 / (2 + 18 res) divides by at least 2 (D-1114). */
static void m_vowel(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *vin = it->in[VOWEL_I_VOWEL], *in = it->in[VOWEL_I_IN];
    esig_t *out = it->out[0];
    int32_t v = clampi(EF(it, VOWEL_P_VOWEL) + vin[0], 0, 4 << 16), vi = v >> 16, t;
    float k = 1.0f / (2.0f + (float)EF(it, VOWEL_P_RES) * (18.0f / 65536.0f));
    float kl = k * (float)EF(it, VOWEL_P_LEVEL) * (1.0f / 65536.0f), w[3];
    float *s1 = it->s.vow.ic1, *s2 = it->s.vow.ic2;
    float p0 = s1[0], p1 = s1[1], p2 = s1[2], q0 = s2[0], q1 = s2[1], q2 = s2[2];   /* the states in registers */
    svf_f_t c[3];
    uint32_t i, f;
    (void)nd;
    if (vi > 3)
        vi = 3;
    t = v - (vi << 16);
    for (f = 0; f < 3u; f++) {
        int32_t hz = ((int32_t)FORMANT_HZ[vi][f] << 16) + (int32_t)((int64_t)(FORMANT_HZ[vi + 1][f] - FORMANT_HZ[vi][f]) * t);
        svf_stagef(&c[f], svf_gf(hz_turns((uint32_t)hz)), k);
        w[f] = kl;                                                          /* the gains 1, 1/2, 1/4 times k and the level */
        kl *= 0.5f;
    }
    for (i = 0; i < n; i++) {
        float v0 = (float)in[i], y = 0.0f, v1, v2, v3;
#define BAND(f, ic1, ic2)                                                   \
        v3 = v0 - ic2;                                                      \
        v1 = c[f].a1 * ic1 + c[f].a2 * v3;                                  \
        v2 = ic2 + c[f].a2 * ic1 + c[f].a3 * v3;                            \
        ic1 = clampf(2.0f * v1 - ic1, FLT_LIM);                             \
        ic2 = clampf(2.0f * v2 - ic2, FLT_LIM);                             \
        y += w[f] * v1;
        BAND(0, p0, q0) BAND(1, p1, q1) BAND(2, p2, q2)
#undef BAND
        out[i] = (int32_t)y;
    }
    {
        float st[6] = {p0, p1, p2, q0, q1, q2};
        if (ring_endf(st, 6) && ring_quiet(in, n))      /* D-1109 */
            p0 = p1 = p2 = q0 = q1 = q2 = 0.0f;
    }
    s1[0] = p0;
    s1[1] = p1;
    s1[2] = p2;
    s2[0] = q0;
    s2[1] = q1;
    s2[2] = q2;
}

#define INC_20HZ ((uint32_t)((20ull << 32) / ENG_SR))   /* 20 Hz as a phase increment */

/* four first-order allpasses in series with one coefficient a = (g - 1) / (g + 1), g = tan(pi f / sr), f = center *
 * 2^(2 depth tri) from a triangle sweep, once per block; feedback from stage 4 into stage 1. Each stage is a one-multiplier
 * (wave digital) section with one state w: v = a (x - w), y = v + w, w <- v + x, the allpass (a + z^-1) / (1 + a z^-1)
 * (modules.ts phaser). Values are Q20, a is Q31 (worked out in float once a block, D-1111). Each product (the feedback's
 * and v) is the high word, floored; the feedback, y and the new w are then each moved one step up when negative, so none
 * is larger in magnitude than its exact value (D-1109) and a ring with no input ends at exactly zero: a section keeps
 * (1 + a)(x^2 - y^2) = (1 - a)(w'^2 - w^2) and every stage has the same a, so with feedback under 1 the sum of the four
 * w^2 can't grow, whatever the sweep does; it stays put only while every value is exact and stage 4 puts out 0, which a
 * nonzero state can't keep up. (#969: the direct form, x1 / y1 states with floored products, held a quiet ring at a
 * steady level: floor(-a y1) keeps y1 = -k for k < 1 / (1 - |a|), about 24 steps at 300 Hz.) In float (D-1112) the
 * stages cost more on the FM-1 than these multiply-highs: each sample's two conversions outweigh what they save. */
static void m_phaser(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *in = it->in[PHASER_I_IN];
    esig_t *out = it->out[0];
    uint32_t dt = hz_turns((uint32_t)EF(it, PHASER_P_RATE)), phase = it->s.phs.phase, i, k;
    int32_t tri = wave_tri(phase), oct = mul16(2 * EF(it, PHASER_P_DEPTH), tri);
    uint32_t rinc = exp2_scale(hz_turns((uint32_t)EF(it, PHASER_P_CENTER)), oct);
    int32_t a, fb = clampi(EF(it, PHASER_P_FB), 0, ENG_ONE - 1) << 15, mix = EF(it, PHASER_P_MIX), dry = ENG_ONE - mix;
    int32_t fbv = it->s.phs.fbv, *ap = it->s.phs.ap;
    float g;
    if (rinc < INC_20HZ)
        rinc = INC_20HZ;
    g = (float)svf_g(rinc) * (1.0f / 16777216.0f);                                  /* tan(pi f / sr), f <= 0.45 sr */
    a = (int32_t)((g - 1.0f) / (g + 1.0f) * 2147483648.0f);                         /* (g + 1 > 1: |a| < 1) */
    for (i = 0; i < n; i++) {
        int32_t x0 = in[i], x = mulh32(fb, fbv * 2);
        x = clampi(clampi(x0, -(16 << 16), 16 << 16) * 16 + x + (int32_t)((uint32_t)x >> 31), -(8 << 20), 8 << 20);
        for (k = 0; k < 4u; k++) {
            int32_t w = ap[k], v = mulh32(a, (x - w) * 2), y = w + v;
            w = x + v;
            ap[k] = w + (int32_t)((uint32_t)w >> 31);
            x = y + (int32_t)((uint32_t)y >> 31);
        }
        fbv = x;
        out[i] = mul16(x0, dry) + mulq(x, mix, 20);
    }
    it->s.phs.fbv = fbv;
    it->s.phs.phase = phase + n * dt;
}

/* 2^bits levels over -1..1 (a step of 2^(17 - bits) in Q16), every taken sample held for `rate` samples */
/* bits / rate reduction; os: 2x oversampled (the rate counts input samples either way: the counter runs at 2 rate) */
static void m_crush(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *in = it->in[CRUSH_I_IN];
    esig_t *out = it->out[0];
    int32_t bits = clampi(round_q16(EF(it, CRUSH_P_BITS)), 1, 16), rate = clampi(round_q16(EF(it, CRUSH_P_RATE)), 1, 64);
    int32_t held = it->s.crush.held, cnt = it->s.crush.cnt, *ap = it->s.crush.ap;
    int os = EF(it, CRUSH_P_OS) >= 32768;
    unsigned sh = (unsigned)(17 - bits);
    uint32_t i;
    if (os)
        rate *= 2;
    for (i = 0; i < n; i++) {
        if (os) {
            int32_t u0 = os_up0(ap, in[i]), u1 = os_up1(ap, in[i]), y0, y1;
            if (cnt <= 0) {
                held = ((u0 + (1 << (sh - 1))) >> sh) << sh;
                cnt = rate;
            }
            cnt--;
            y0 = held;
            if (cnt <= 0) {
                held = ((u1 + (1 << (sh - 1))) >> sh) << sh;
                cnt = rate;
            }
            cnt--;
            y1 = held;
            out[i] = os_down(ap + 8, &it->s.crush.xb, y0, y1);
            continue;
        }
        if (cnt <= 0) {
            held = ((in[i] + (1 << (sh - 1))) >> sh) << sh;
            cnt = rate;
        }
        cnt--;
        out[i] = held;
    }
    it->s.crush.held = held;
    it->s.crush.cnt = cnt;
}

/* ------------------------------------------------------------------ rendering */

/* Block-rate parameter modulation (engine.ts applyCv): the mean of p1 / p2 over the block, times the attenuverter, is
 * added (times the range) to the parameters the matrix assigns that input to; clamped when something was added. */
/* Instances of one module run consecutively. A shared input buffer cannot change between them; a summed input or
 * per-part output has its own buffer. Reuse only the previous rendered instance's means, including after idle skips. */
/* (#1072: unrolled and out of line, in the RAM code: a taken branch costs about 7.5 cycles on the FM-1, so the loop at one
 * sample a pass spent more on its branch than on its sum; inlined, the unrolled loop would copy itself into every caller) */
static __attribute__((noinline)) int32_t signal_mean(const esig_t *src, uint32_t n)
{
    int64_t sum = 0;
    uint32_t i;
    UNROLL4
    for (i = 0; i < n; i++)
        sum += src[i];
    return block_mean(sum, n);
}

HOT void apply_cv(const node_t *nd, inst_t *it, uint32_t n, const inst_t *prev, int32_t *means)   /* (inlined: render_mods and aot.c aot_cv call it) */
{
    const def_t *d = &DEFS[nd->type];
    int32_t mean[2] = {0, 0}, extra[MAX_IN];   /* extra[s] is read only where input_map[s] set it (no memset per call) */
    uint32_t j, s, m, have = nd->cvp, side = nd->side, mapped = 0;   /* (#1072: which inputs to read, from eng_load) */
    const int32_t *par = nd->par, *parb = par + d->npar;   /* (the node's and the instance's slots, kept in registers; PARB) */
    int32_t *eff = it->eff;
    if (ramp_any)                                /* a knob's click or a learned control's move still on its way (#405, #1067) */
        par = ramp_base(nd, par, d->npar, IT_LANE(nd, it));
    if (nd->locked)                              /* P-locks (#524) */
        par = lock_base(nd, par, d->npar, IT_LANE(nd, it));
    /* Most modules have no parameter modulation. Copy their base values without visiting each parameter's routes. */
    if (!have && !side && !(nd->morph && E.morph > 0 && nd->type != T_FM1)) {
        UNROLL4
        for (j = 0; j < d->npar; j++)
            eff[j] = par[j];
        return;
    }
    for (s = 0; s < 2u; s++)
        if (have >> s & 1u) {                    /* p1 / p2 has a cable and parameters in the matrix */
            uint32_t pin = d->cvbase + s;
            const esig_t *cv = it->in[pin];
            if (!prev || cv != prev->in[pin])
                means[pin] = signal_mean(cv, n);
            mean[s] = mul16(means[pin], nd->att[s]);
            mapped |= nd->map[s];
        }
    for (m = side, s = 0; m; m >>= 1, s++) if (m & 1u) {
        if (!prev || it->in[s] != prev->in[s])
            means[s] = signal_mean(it->in[s], n);
        extra[s] = means[s];
        mapped |= nd->input_map[s];
    }
    for (j = 0; j < d->npar; j++) {
        int32_t v = nd->morph && E.morph > 0 && nd->type != T_FM1 ? morph_of(d, j, par[j], (uint32_t)parb[j], E.morph, nd->over >> j & 1u) : par[j];
        uint32_t touched = 0;
        int32_t mod = 0, rv = 0;
        const range_t *rg = 0;
        if (!(mapped >> j & 1u)) {
            eff[j] = v;
            continue;
        }
        for (s = 0; s < 2u; s++)
            if ((have >> s & 1u) && (nd->map[s] >> j & 1u)) {
                if (nd->ranged[s] >> j & 1u) {   /* a macro range: the input's value lands between its ends (replacing the base) */
                    const range_t *r = range_find((uint32_t)(nd - E.node), s, j);
                    if (r) {
                        rg = r;
                        rv += r->bi ? (mean[s] + ENG_ONE) >> 1 : mean[s];   /* (bipolar: -1..1 across the ends, #526) */
                        continue;
                    }
                }
                mod += mean[s];
                touched = 1;
            }
        for (m = side, s = 0; m; m >>= 1, s++) if ((m & 1u) && (nd->input_map[s] >> j & 1u)) {
            mod += extra[s];
            touched = 1;
        }
        if (rg) {
            /* 0..255 -> Q16 0..1: b * 257, and 255 (the top) exactly 1, as engine.ts reads it (#1519: 65535 put an
             * envelope's top a step short, so it peaked a sample early and Scrounge's voices drifted from engine.ts) */
            int32_t lo = (int32_t)rg->lo * 257 + (rg->lo == 255u), hi = (int32_t)rg->hi * 257 + (rg->hi == 255u);
            v = morph_value(d, j, lo + mul16(clampi(rv, 0, ENG_ONE), hi - lo));
        }
        if (!touched)
            eff[j] = v;
        else if (d->plog && d->plog[j])
            eff[j] = value_of(d, j, unit_of(d, j, v) + mod);            /* in octaves */
        else
            eff[j] = clampi(v + mul16(mod, d->pmax[j] - d->pmin[j]), d->pmin[j], v <= d->pmax[j] ? d->pmax[j] : par_reach(d, j));
                                                 /* (a base past pmax: a stretch; the Delay's time: up to the longest length) */
    }
}

/* a part's flaws on its copy's effective parameters (engine.ts applyFlaws): bright x 2^(st / 12) on the filter / ladder
 * cutoff, env x (100 + %) / 100 on the ADSR / envelope times, level x % / 100 on the VCA gain; clamped to the range */
static void flaw_scale(const def_t *d, inst_t *it, uint32_t j, int64_t k_q16)
{
    if (k_q16 != ENG_ONE)
        it->eff[j] = clampi((int32_t)(((int64_t)it->eff[j] * k_q16) >> 16), d->pmin[j], d->pmax[j]);
}
HOT void apply_flaws(const node_t *nd, inst_t *it, uint32_t v)   /* (v: the part, IT_V(nd, it)) */
{
    const def_t *d = &DEFS[nd->type];
    const grp_t *g = IT_G(nd);
    int32_t b = g->bright[v];
    /* the env and level factors, only for the types that take them. (|100 + env| < 256 and level < 256: in 32 bits these are
     * the same quotients as in 64, with no 64-bit division; #1072) */
#define FLAW_ENV ((int64_t)((100 + g->env[v]) * 65536 / 100))
    switch (nd->type) {
    case T_FILTER:
    case T_LADDER:
        if (b)
            flaw_scale(d, it, nd->type == T_FILTER ? FILTER_P_CUTOFF : LADDER_P_CUTOFF, (int64_t)exp2_q16(b * 65536 / 12 + (16 << 16)));
        break;
    case T_ADSR: {
        int64_t ke = FLAW_ENV;
        flaw_scale(d, it, ADSR_P_A, ke);
        flaw_scale(d, it, ADSR_P_D, ke);
        flaw_scale(d, it, ADSR_P_R, ke);
        break;
    }
    case T_ENV: {
        int64_t ke = FLAW_ENV;
        flaw_scale(d, it, ENV_P_R1, ke);
        flaw_scale(d, it, ENV_P_R2, ke);
        flaw_scale(d, it, ENV_P_R3, ke);
        flaw_scale(d, it, ENV_P_R4, ke);
        break;
    }
    case T_ENV8: {
        int64_t ke = FLAW_ENV;
        uint32_t s;
        for (s = 0; s < 8u; s++)
            flaw_scale(d, it, ENV8_P_R1 + 2u * s, ke);
        break;
    }
    case T_VCA:
        flaw_scale(d, it, VCA_P_GAIN, g->level[v] * 65536 / 100);
        break;
    default:
        break;
    }
#undef FLAW_ENV
}

/* a bypassed Stereo utility (#1324): its two sides through (modules.ts stutilThru), left = in + l on `out` and `l`, right =
 * its `r` input (which holds `in`'s right side too: cab_feed) on `r` */
static __attribute__((noinline)) void stu_thru(inst_t *it, uint32_t n)
{
    const esig_t *a = it->in[STUTIL_I_IN], *l = it->in[STUTIL_I_L], *r = it->in[STUTIL_I_R];
    uint32_t i;
    for (i = 0; i < n; i++) {
        it->out[STUTIL_O_OUT][i] = it->out[STUTIL_O_L][i] = a[i] + l[i];
        it->out[STUTIL_O_R][i] = r[i];
    }
}
/* Note Out (D-1271, D-1366; modules.ts nout): a rising gate sends Note On, a falling one its Note Off, each reported with its
 * sample (eng_note_out: clock_out.h sends it as that sample sounds). With `send` at CC (D-1368) the same as control change
 * `cc`: the rise its value, the fall and every turn-off value 0; the held list keeps it as channel | NTO_CC with the CC's
 * number as its note. The work is out of line, in the functions below: an edge is rare, and the audio ISR's code in SRAM
 * has no room for it (see clock_out.h co_transport). */
#define NTO_CC 0x10u
/* a message's channel (0..15, | NTO_CC for a control change) */
static uint32_t nto_chan(uint32_t pkt) { return (pkt >> 8 & 0x0Fu) | ((pkt & 0x0Fu) == 0x0Bu ? NTO_CC : 0u); }
/* the message that turns held channel ch's note (or CC) `note` off: Note Off, or the CC at value 0 */
static uint32_t nto_off_pkt(uint32_t ch, uint32_t note)
{
    return (ch & NTO_CC ? 0x0Bu | (0xB0u | (ch & 0x0Fu)) << 8 : 0x08u | (0x80u | ch) << 8) | note << 16;
}
/* the sample a message of channel ch's note `note` goes at: `at`, or later when this render already has a message of that
 * note later (the Note Outs run one after another over the whole block, so a later one can find an earlier one's message
 * after its own sample: a note's messages keep the order they were made in, the one state they were made from) */
static uint32_t nto_when(uint32_t ch, uint32_t note, uint32_t at)
{
    uint32_t k;
    for (k = 0; k < eng_nout_ev; k++)
        if (nto_chan(nto.pkt[k]) == ch && (nto.pkt[k] >> 16 & 0x7Fu) == note && nto.off[k] > at)
            at = nto.off[k];
    return at;
}
/* held note k's Note Off at sample `at` of the render: 1 sent (k is gone: the last one takes its place), 0 no room in
 * this render (k is marked lost, so the next render's nto_sweep sends it at its first sample) */
static __attribute__((noinline)) int nto_off(uint32_t k, uint32_t at)
{
    if (eng_nout_ev >= ENG_NOUT_EV) {
        nto.node[k] = NTO_LOST;
        return 0;
    }
    nto.off[eng_nout_ev] = (uint16_t)nto_when(nto.ch[k], nto.note[k], at);
    nto.pkt[eng_nout_ev++] = nto_off_pkt(nto.ch[k], nto.note[k]);
    nto.n--;
    nto.node[k] = nto.node[nto.n];
    nto.ch[k] = nto.ch[nto.n];
    nto.note[k] = nto.note[nto.n];
    return 1;
}
/* the held notes that `m` holds (m < NTO_LOST), or that sound channel ch's note `note` (m = NTO_LOST), off at sample `at`:
 * 0 when one of them had no room */
static int nto_off_match(uint32_t m, uint32_t ch, uint32_t note, uint32_t at)
{
    uint32_t k = 0;
    int ok = 1;
    while (k < nto.n)
        if (m < NTO_LOST ? nto.node[k] == m : nto.ch[k] == ch && nto.note[k] == note) {
            if (!nto_off(k, at)) {
                ok = 0;
                k++;
            }
        } else
            k++;
    return ok;
}
/* module nd's gate rose (hi) or fell at sample i of the block. A rise turns off what the module still holds and the same
 * note on the same channel, then sends Note On: while there is room for it in this render's first ENG_NOUT_ON messages
 * and in the held notes, so a Note Off always finds room. A fall turns off what the module holds. */
static __attribute__((noinline)) void nto_edge(const node_t *nd, inst_t *it, uint32_t i, uint32_t hi)
{
    uint32_t m = (uint32_t)(nd - E.node), at = nto.blk + i, ch, note, vel = NOUT_VEL_DEFAULT, cc;
    int ok = nto_off_match(m, 0, 0, at);
    if (!hi)
        return;
    cc = EF(it, NOUT_P_SEND) >= ENG_ONE / 2;
    ch = (uint32_t)clampi(round_q16(EF(it, NOUT_P_CHANNEL)), 1, 16) - 1u;
    note = (uint32_t)clampi(round_q16(EF(it, cc ? NOUT_P_CC : NOUT_P_NOTE)), 0, 127);
    if ((nd->conn >> NOUT_I_VEL) & 1u)
        vel = (uint32_t)clampi((int32_t)(((int64_t)it->in[NOUT_I_VEL][i] * 127 + 32768) >> 16), 1, 127);
    else if (cc)
        vel = NOUT_CC_VALUE_DEFAULT;
    if (cc)
        ch |= NTO_CC;
    ok &= nto_off_match(NTO_LOST, ch, note, at);
    if (!ok || eng_nout_ev >= ENG_NOUT_ON || nto.n >= NTO_HELD)
        return;
    nto.off[eng_nout_ev] = (uint16_t)nto_when(ch, note, at);
    nto.pkt[eng_nout_ev++] = (cc ? 0x0Bu | (0xB0u | (ch & 0x0Fu)) << 8 : 0x09u | (0x90u | ch) << 8) | note << 16 | vel << 24;
    nto.node[nto.n] = (uint8_t)m;
    nto.ch[nto.n] = (uint8_t)ch;
    nto.note[nto.n++] = (uint8_t)note;
}
/* ------------------------------------------------------------------ the stored samples (docs/ledger/samples.md) */

/* The stored samples the Sampler plays, by number (1 .. ENG_SMP_MAX): the platform hands each one to eng_sample_set.
 * Each piece is its record data as samplestore.c lays it out (D-1609). The table keeps only where piece 0 is, the piece
 * count and a generation (D-1620): a voice copies the settings from piece 0 when its gate rises, and finds piece k when it
 * gets there through ENG_SMP_PIECE(num, k) (the FM-1: samplestore.c smp_xip_piece, from the bank's slots through the
 * flash's read window, D-1605), or, without it (the host tests, the wasm build), from the pointers eng_sample_set keeps.
 * p0 0: none. */
#define ENG_SMP_MAX 8u
#define ENG_SMP_PIECES 64u
#define ENG_SMP_HDR 16u                          /* samplestore.c smp_piece_t */
#define ENG_SMP_INFO 48u                         /* smp_info_t, in the first piece */
#define ENG_SMP_AUDIO0 3776u                     /* the first piece's audio bytes at most (adpcm.ts AUDIO0) */
#define ENG_SMP_AUDIO 3824u                      /* every other piece's (AUDIO) */
#define SMP_SPAN 8u                              /* the rate is worked out every this many samples (modules.ts SAMPLER_SPAN) */
#define SMP_INC_MAX (2u << 16)                   /* the fastest: 2 frames a sample, two octaves above the root (SAMPLER_INC_MAX,
                                                  * D-1622: its decoding is the cost, and the CPU estimate charges this); a
                                                  * half-rate sample: half of it, the same two octaves (D-1623) */
typedef struct {
    const uint8_t *p0;                           /* piece 0's record data, 0: no sample */
    uint8_t n;                                   /* its pieces */
    uint8_t gen;                                 /* one more at every set or clear: a voice of an older one stops */
} eng_sample_t;
static eng_sample_t eng_smp[ENG_SMP_MAX] ENG_POOL;   /* [num - 1] */
#ifdef ENG_SMP_PIECE
#define ENG_SMP_PIECE_PLATFORM 1
#else
static const uint8_t *eng_smp_ptr[ENG_SMP_MAX][ENG_SMP_PIECES];   /* (not on the FM-1: there the store finds them) */
#define ENG_SMP_PIECE(num, k) ((k) < ENG_SMP_PIECES ? eng_smp_ptr[(num) - 1u][k] : (const uint8_t *)0)
#endif

static uint32_t smp_u16(const uint8_t *p) { return (uint32_t)p[0] | (uint32_t)p[1] << 8; }
static uint32_t smp_u32(const uint8_t *p) { return smp_u16(p) | smp_u16(p + 2) << 16; }
static adpcm_t smp_state(const uint8_t *p)
{
    adpcm_t a;
    a.pred = (int16_t)smp_u16(p);
    a.step = p[2];
    return a;
}

/* sample num from its pieces (pieces[0] and lens[0], piece 0's record data and length; the others, with ENG_SMP_PIECE
 * from the platform, else pieces[k] and lens[k]), checked as adpcm.ts readSample checks them; count 0 clears it. 0 = set
 * (or cleared); -1 = they make no whole sample (then there is none). The entry is cleared first and set last, with
 * compiler barriers between (as m1_engine_load's): a render between sees no sample, never half of one. */
int eng_sample_set(uint32_t num, const uint8_t *const *pieces, const uint32_t *lens, uint32_t count)
{
    eng_sample_t *s;
    const uint8_t *in;
    uint32_t k, bytes = 0, frames, start, ls, le, rel;
    if (num < 1u || num > ENG_SMP_MAX)
        return -1;
    s = &eng_smp[num - 1u];
    s->p0 = 0;
    s->gen++;
    __asm__ volatile("" ::: "memory");
    if (!count)
        return 0;
    if (count > ENG_SMP_PIECES || !pieces || !lens || !pieces[0])
        return -1;
    for (k = 0; k < count; k++) {
        const uint8_t *p;
        uint32_t head = ENG_SMP_HDR + (k ? 0u : ENG_SMP_INFO), nb;
#if defined(ENG_SMP_PIECE_PLATFORM)
        p = k ? ENG_SMP_PIECE(num, k) : pieces[0];
        if (!p || (!k && lens[0] < head))
            return -1;
        nb = smp_u16(p + 8);
        if (!k && lens[0] != head + nb)
            return -1;
#else
        p = pieces[k];
        if (!p || lens[k] < head)
            return -1;
        nb = smp_u16(p + 8);
        if (lens[k] != head + nb)
            return -1;
        eng_smp_ptr[num - 1u][k] = p;
#endif
        if (p[1] != k || p[2] != count || (k + 1u < count && nb != (k ? ENG_SMP_AUDIO : ENG_SMP_AUDIO0)))
            return -1;
        bytes += nb;
    }
    in = pieces[0] + ENG_SMP_HDR;
    frames = smp_u32(in);
    start = smp_u32(in + 4);
    ls = smp_u32(in + 8);
    le = smp_u32(in + 12);
    rel = smp_u32(in + 16);
    if (frames < 1u || frames > 2u * bytes || frames + 1u < 2u * bytes || start >= frames || ls < start || le <= ls
        || le > frames || rel > frames || in[20] > 127u || (in[21] & ~7u) || in[26] > 88u || in[30] > 88u || in[34] > 88u)
        return -1;
    s->n = (uint8_t)count;
    __asm__ volatile("" ::: "memory");
    s->p0 = pieces[0];                           /* (last: the sample is there from now) */
    return 0;
}

/* piece k's audio of the voice's sample, 0: gone */
static const uint8_t *smp_audio(const smp_voice_t *v, uint32_t k)
{
    const uint8_t *p = k ? ENG_SMP_PIECE(v->num, k) : eng_smp[v->num - 1u].p0;
    return p ? p + ENG_SMP_HDR + (k ? 0u : ENG_SMP_INFO) : 0;
}

/* the piece frame f is in (modules.ts pieceOf) and the frame it starts at (pieceFirst) */
static uint32_t smp_piece_of(uint32_t f) { return f < 2u * ENG_SMP_AUDIO0 ? 0u : 1u + (f - 2u * ENG_SMP_AUDIO0) / (2u * ENG_SMP_AUDIO); }
static uint32_t smp_piece_first(uint32_t k) { return k ? 2u * (ENG_SMP_AUDIO0 + (k - 1u) * ENG_SMP_AUDIO) : 0u; }

/* the piece frame `from` is in: v->pk, pbase, pend */
static void smp_piece_at(smp_voice_t *v, uint32_t from)
{
    v->pk = (uint8_t)smp_piece_of(from);
    v->pbase = smp_piece_first(v->pk);
    v->pend = smp_piece_first(v->pk + 1u);
}

/* the value of frame `at_f` decoded from the state `at` before it (modules.ts samplerValue); 0 past the end */
static int32_t smp_value(const smp_voice_t *v, uint32_t at_f, adpcm_t at)
{
    uint32_t k = smp_piece_of(at_f);
    const uint8_t *a = at_f < v->frames ? smp_audio(v, k) : 0;
    return a ? adpcm_next(&at, adpcm_code(a, at_f - smp_piece_first(k))) : 0;
}

/* the next frame into s1 (s0 takes the last); past the end s1 holds (modules.ts samplerDecode). A piece that is gone stops
 * the voice */
static inline void smp_dec(smp_voice_t *v)
{
    v->s0 = v->s1;
    if (v->nx < v->frames) {
        if (v->nx >= v->pend) {
            v->pk++;
            v->pbase = v->pend;
            v->pend += 2u * ENG_SMP_AUDIO;
            v->pa = smp_audio(v, v->pk);
        }
        if (v->pa)
            v->s1 = adpcm_next(&v->dec, adpcm_code(v->pa, v->nx - v->pbase));
        else
            v->on = 0;
    }
    v->nx++;
}

/* s0, s1: frames `to` and to + 1, decoding from frame `from` with the state `at` (modules.ts samplerSeek) */
static void smp_seek(smp_voice_t *v, uint32_t from, adpcm_t at, uint32_t to)
{
    smp_piece_at(v, from);
    v->pa = smp_audio(v, v->pk);
    v->nx = from;
    v->dec = at;
    v->s1 = 0;
    if (!v->pa)
        v->on = 0;
    while (v->on && v->nx < to + 2u)
        smp_dec(v);
}

/* a gate's rise: the voice takes sample num's settings (cur) and starts at its start frame */
ENG_RARE ENG_SMALL void smp_start(smp_voice_t *v, const eng_sample_t *cur, uint32_t num)
{
    const uint8_t *in = cur->p0 + ENG_SMP_HDR;
    uint32_t start = smp_u32(in + 4);
    v->num = (uint8_t)num;
    v->gen = cur->gen;
    v->frames = smp_u32(in);
    v->loop_start = smp_u32(in + 8);
    v->loop_end = smp_u32(in + 12);
    v->release = smp_u32(in + 16);
    v->root = in[20];
    v->loop = in[21] & 1u;
    v->rel_on = in[21] >> 1 & 1u;
    v->half = in[21] >> 2 & 1u;                  /* (stored at half the usual rate: an octave lower, D-1623) */
    v->at_loop = smp_state(in + 28);
    v->at_release = smp_state(in + 32);
    v->on = start + 1u < v->frames;
    if (v->on) {
        v->lsv = smp_value(v, v->loop_start, v->at_loop);
        v->rlv = smp_value(v, v->release, v->at_release);
        v->f = start;
        smp_seek(v, start, smp_state(in + 24), start);
    }
}

/* a gate's fall with the release point on */
ENG_RARE ENG_SMALL void smp_release(smp_voice_t *v)
{
    uint32_t in_loop = v->loop && !v->rel && v->f >= v->loop_start && v->f < v->loop_end;
    v->rel = 1;
    if (in_loop && v->release >= v->loop_end)   /* (on to loop end, then the release point: no cut mid-cycle) */
        v->leave = v->release > v->loop_end;
    else if (v->f < v->release) {
        if (v->release + 1u < v->frames) {
            v->f = v->release;
            smp_seek(v, v->release, v->at_release, v->release);
        } else
            v->on = 0;
    }
}

/* Sampler (D-1603, D-1604, D-1612): modules.ts sampler, step for step, so both engines give the same samples */
static void m_sampler(inst_t *it, uint32_t n)
{
    const esig_t *pitch = it->in[SAMPLER_I_PITCH], *gt = it->in[SAMPLER_I_GATE];
    esig_t *o = it->out[0];
    smp_voice_t *v = &it->s.smp;
    int32_t num = round_q16(EF(it, SAMPLER_P_SAMPLE)), lvl = clampi(EF(it, SAMPLER_P_LEVEL), 0, 65536);
    int32_t tune = clampi(EF(it, SAMPLER_P_TUNE), -24 * 65536, 24 * 65536);
    const eng_sample_t *cur = num >= 1 && num <= (int32_t)ENG_SMP_MAX && eng_smp[num - 1].p0 ? &eng_smp[num - 1] : 0;
    uint32_t i;
    if (v->on && (!eng_smp[v->num - 1u].p0 || eng_smp[v->num - 1u].gen != v->gen))
        v->on = 0;                               /* (its sample was replaced or deleted while it played: D-1613) */
    for (i = 0; i < n; i++) {
        uint32_t g = gt[i] >= 32768, fresh = 0;
        int32_t s, s1;
        if (g && !v->g1) {
            fresh = 1;                           /* (its rate now, not at the span's next start) */
            v->on = 0;
            v->rel = 0;
            v->leave = 0;
            v->frac = 0;
            if (cur)
                smp_start(v, cur, (uint32_t)num);
        } else if (!g && v->g1 && v->on && v->rel_on)
            smp_release(v);
        v->g1 = (uint8_t)g;
        if (!v->on) {
            o[i] = 0;
            continue;
        }
        if (i % SMP_SPAN == 0u || fresh) {
            int64_t e = (int64_t)pitch[i] + (tune - ((int32_t)v->root - 60) * 65536) / 12 + ((15 - (int32_t)v->half) << 16);
            uint32_t inc = exp2_q16((int32_t)(e < INT32_MIN ? INT32_MIN : e > INT32_MAX ? INT32_MAX : e)), top = SMP_INC_MAX >> v->half;
            v->inc = inc < top ? inc : top;
        }
        s1 = v->s1;                              /* (the frame after loop end's last is loop start's, or the release
                                                  * point's when it leaves there: D-1621) */
        if (v->f + 1u == v->loop_end) {
            if (v->loop && !v->rel)
                s1 = v->lsv;
            else if (v->leave)
                s1 = v->rlv;
        }
        s = v->s0 + (int32_t)(((int64_t)(s1 - v->s0) * v->frac) >> 16);
        o[i] = (esig_t)(((int64_t)s * lvl) >> 15);
        v->frac += v->inc;
        v->f += v->frac >> 16;
        v->frac &= 0xFFFFu;
        {
            uint32_t wrap = v->loop && !v->rel && v->f >= v->loop_end, out = v->leave && v->f >= v->loop_end;
            if (wrap)
                v->f = v->loop_start + (v->f - v->loop_end) % (v->loop_end - v->loop_start);
            if (out) {
                v->leave = 0;
                v->f = v->release + (v->f - v->loop_end);
            }
            if (v->f + 1u >= v->frames && !(v->loop && !v->rel)) {   /* (the end; a loop wraps before it) */
                v->on = 0;
                continue;
            }
            if (wrap)
                smp_seek(v, v->loop_start, v->at_loop, v->f);
            else if (out)
                smp_seek(v, v->release, v->at_release, v->f);
            else
                while (v->on && v->nx < v->f + 2u)
                    smp_dec(v);
        }
    }
}

static void m_nout(const node_t *nd, inst_t *it, uint32_t n)
{
    const esig_t *g = it->in[NOUT_I_GATE];
    uint32_t i, hi = it->s.nto.hi;
    for (i = 0; i < n; i++)
        if ((uint32_t)(g[i] >= 32768) != hi) {   /* (the gate inputs' level, as everywhere: 0.5) */
            hi ^= 1u;
            nto_edge(nd, it, i, hi);
        }
    it->s.nto.hi = (uint8_t)hi;
}

/* ------------------------------------------------------------------ Speak (#1553, D-1275)
 * speak.ts in single-precision float (control rate, D-352): a gate's rise plays the phrase the `phrase` row picks, each
 * phoneme as one to three segments of track targets; the outputs ramp across each block to the tracks' values at its end */
#define SPK_NT 10
#define SPK_T_FF 3
#define SPK_T_PITCH 4
#define SPK_T_AV 5

ENG_RARE void speak_init(speak_t *s, const uint8_t *data)
{
    uint32_t j;
    for (j = 0; j < SPEAK_NDATA; j++)
        s->data[j] = data[j];
    for (j = 0; j < SPK_NT; j++)
        s->a[j] = s->b[j] = s->from[j] = s->prev[j] = SPK_REST[j];
    s->len = s->tf = s->tp = s->ta = 1u;
    s->hold = s->t = s->td = 0;
    s->pos = s->sub = s->mode = s->gate = s->cur = s->phr = 0;
}
/* the phoneme index of data byte j, -1 past the phrase's end (speak.ts at) */
static int spk_at(const speak_t *s, uint32_t j)
{
    uint32_t b = j < SPEAK_NDATA ? s->data[j] : 0u;
    return b && b != SPK_SEP && (b & 63u) <= SPK_NPH ? (int)(b & 63u) - 1 : -1;
}
/* `ms` milliseconds as samples at k samples a millisecond, at least 1 (Math.max(1, Math.round)) */
static uint32_t spk_len(float ms, float k)
{
    float v = ms * k + 0.5f;
    return v < 1.0f ? 1u : (uint32_t)v;
}
/* the data byte where phrase k (1-based) starts; phrase 1 when there are fewer */
static uint32_t spk_phrase(const speak_t *s, int32_t k)
{
    uint32_t j;
    int32_t seen = 1;
    for (j = 0; j < SPEAK_NDATA && s->data[j]; j++) {
        if (seen == k)
            return j;
        if (s->data[j] == SPK_SEP && ++seen == k)
            return j + 1u;
    }
    return 0;
}
static void spk_set(speak_t *s, uint32_t j, float a, float b)
{
    s->a[j] = a;
    s->b[j] = b;
    s->hold &= ~(1u << j);
}
/* the formants to rows f and g of the int16 tables (octaves x SPK_OCT_Q, a power of two: the floats speak.ts has) */
static void spk_formants(speak_t *s, const int16_t *f, const int16_t *g)
{
    uint32_t j;
    for (j = 0; j < 3u; j++)
        spk_set(s, j, (float)f[j] * (1.0f / SPK_OCT_Q), (float)g[j] * (1.0f / SPK_OCT_Q));
}
static void spk_levels(speak_t *s, float av, float ah, float af, float ab, float an)
{
    spk_set(s, SPK_T_AV, av, av);
    spk_set(s, SPK_T_AV + 1u, ah, ah);
    spk_set(s, SPK_T_AV + 2u, af, af);
    spk_set(s, SPK_T_AV + 3u, ab, ab);
    spk_set(s, SPK_T_AV + 4u, an, an);
}
/* the segment of the phoneme at s->pos, part s->sub; 0 when it has no such part (speak.ts plan) */
static ENG_SMALL int spk_plan(speak_t *s, float k, float inton)
{
    int i = spk_at(s, s->pos), n = spk_at(s, s->pos + 1u);
    uint32_t sub = s->sub, stressed = (s->data[s->pos] & SPK_STRESS) != 0u;
    float lv[5];
    uint32_t j;
    if (i < 0)
        return 0;
    for (j = 0; j < 5u; j++)
        lv[j] = (float)SPK_LV[i][j] / 100.0f;   /* (percent: the division gives the float nearest av ah af ab an, as before) */
    s->tf = spk_len(SPK_MS_TF, k);
    s->tp = spk_len(SPK_MS_TP, k);
    s->ta = spk_len(SPK_MS_TA, k);
    s->hold = 1u << SPK_T_FF | 1u << SPK_T_PITCH;   /* (the band pass and the pitch hold unless this segment sets them) */
    switch (SPK_KIND[i]) {
    case SPK_K_VOWEL: case SPK_K_DIPHTHONG: {
        int last = 1;   /* (no vowel after it before a sentence end or the phrase's end) */
        float accent = stressed ? inton : 0.0f;
        if (sub)
            return 0;
        for (j = s->pos + 1u; last; j++) {
            int q = spk_at(s, j);
            if (q < 0 || q == SPK_STOP)
                break;
            if (SPK_KIND[q] <= SPK_K_DIPHTHONG)
                last = 0;
        }
        if (stressed)
            spk_formants(s, SPK_OCT[i], SPK_GOCT[i]);
        else
            spk_formants(s, SPK_OCTU[i], SPK_GOCTU[i]);
        spk_levels(s, lv[0], 0.0f, 0.0f, 0.0f, 0.0f);
        spk_set(s, SPK_T_PITCH, accent, last ? -SPK_FALL * inton : accent);
        s->len = spk_len((float)SPK_MSI[i] * (stressed ? 1.0f : SPK_UNSTRESSED) * (last ? SPK_FINAL : 1.0f), k);
        return 1;
    }
    case SPK_K_GLIDE: case SPK_K_NASAL: case SPK_K_FRICATIVE:
        if (sub)
            return 0;
        spk_formants(s, SPK_OCT[i], SPK_OCT[i]);
        if (SPK_HASFF[i])
            spk_set(s, SPK_T_FF, SPK_FFOCT[i], SPK_FFOCT[i]);
        spk_levels(s, lv[0], 0.0f, lv[2], lv[3], lv[4]);
        s->len = spk_len((float)SPK_MSI[i], k);
        return 1;
    case SPK_K_ASPIRATE:
        if (sub)
            return 0;
        if (n >= 0 && SPK_KIND[n] != SPK_K_PAUSE)
            spk_formants(s, SPK_OCT[n], SPK_OCT[n]);
        else
            s->hold |= 7u;
        spk_levels(s, 0.0f, lv[1], 0.0f, 0.0f, 0.0f);
        s->len = spk_len((float)SPK_MSI[i], k);
        return 1;
    case SPK_K_PAUSE:
        if (sub)
            return 0;
        s->hold |= 7u;
        spk_set(s, SPK_T_PITCH, 0.0f, 0.0f);
        spk_levels(s, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f);
        s->len = spk_len((float)SPK_MSI[i], k);
        s->td = 0;
        return 1;
    case SPK_K_STOP:
        if (sub == 0) {   /* closure: the formants to the place's locus, only the voice bar of b d g */
            float c = (float)SPK_MSI[i] - SPK_MS_BURST;
            spk_formants(s, SPK_OCT[i], SPK_OCT[i]);
            spk_levels(s, lv[0], 0.0f, 0.0f, 0.0f, 0.0f);
            s->len = spk_len(c > SPK_MS_CLOSURE ? c : SPK_MS_CLOSURE, k);
        } else if (sub == 1) {   /* burst */
            s->hold |= 7u;
            if (SPK_HASFF[i])
                spk_set(s, SPK_T_FF, SPK_FFOCT[i], SPK_FFOCT[i]);
            spk_levels(s, lv[0], 0.0f, lv[2], lv[3], 0.0f);
            s->ta = spk_len(2.0f, k);
            s->len = spk_len(SPK_MS_BURST, k);
        } else if (sub == 2 && lv[0] == 0.0f && n >= 0 && SPK_KIND[n] <= SPK_K_NASAL) {   /* a voiceless stop before a voiced sound: aspiration */
            spk_formants(s, SPK_OCT[n], SPK_OCT[n]);
            spk_levels(s, 0.0f, SPK_ASP, 0.0f, 0.0f, 0.0f);
            s->len = spk_len(SPK_MS_ASP, k);
        } else
            return 0;
        return 1;
    case SPK_K_AFFRICATE:
        if (sub == 0) {
            spk_formants(s, SPK_OCT[i], SPK_OCT[i]);
            spk_levels(s, lv[0], 0.0f, 0.0f, 0.0f, 0.0f);
            s->len = spk_len(SPK_MS_ACLOSURE, k);
        } else if (sub == 1) {
            spk_formants(s, SPK_OCT[i], SPK_OCT[i]);
            spk_set(s, SPK_T_FF, SPK_FFOCT[i], SPK_FFOCT[i]);
            spk_levels(s, lv[0], 0.0f, lv[2], 0.0f, 0.0f);
            s->len = spk_len((float)SPK_MSI[i], k);
        } else
            return 0;
        return 1;
    }
    return 0;
}
/* track j's value t samples into the segment */
static float spk_value(const speak_t *s, uint32_t j, uint32_t t)
{
    float from = s->from[j], a = s->a[j], b = s->b[j];
    uint32_t T = j >= SPK_T_AV ? s->ta : j == SPK_T_PITCH ? s->tp : s->tf;
    if ((s->hold >> j) & 1u)
        return from;
    if (t < T)
        return from + (a - from) * ((float)t / (float)T);
    if (b != a && s->len > T)
        return a + (b - a) * ((float)(t - T) / (float)(s->len - T));
    return a;
}
static void spk_release(speak_t *s)
{
    uint32_t j;
    s->mode = 3;
    s->hold = (1u << SPK_T_AV) - 1u;
    for (j = SPK_T_AV; j < SPK_NT; j++)
        s->a[j] = s->b[j] = 0.0f;
    s->len = s->ta = spk_len(SPK_MS_REL, (float)ENG_SR / 1000.0f);
    s->t = 0;
}
/* the end of what a gate said (the phrase, or in mode `word` the word): the last phoneme holds or the levels fall */
static void spk_end(speak_t *s)
{
    int last = spk_at(s, s->pos - 1u);
    if (s->gate && last >= 0 && SPK_KIND[last] <= SPK_K_NASAL)
        s->mode = 2;
    else
        spk_release(s);
}
/* the first data byte from j on that is not a pause */
static uint32_t spk_skip(const speak_t *s, uint32_t j)
{
    while (spk_at(s, j) >= 0 && SPK_KIND[spk_at(s, j)] == SPK_K_PAUSE)
        j++;
    return j;
}
/* the segment just ended: the next one, the next phoneme, or the end (of the phrase, or in mode `word` of the word);
 * 1 when a word starts with it (speak.ts advance) */
static int spk_advance(speak_t *s, float k, float inton, int words)
{
    uint32_t j;
    int word = 0;
    for (j = 0; j < SPK_NT; j++)
        s->from[j] = spk_value(s, j, s->len);
    s->t = 0;
    if (s->mode == 3) {
        s->mode = 0;
        return 0;
    }
    s->sub++;
    while (!spk_plan(s, k, inton)) {
        int i;
        s->pos++;
        s->sub = 0;
        i = spk_at(s, s->pos);
        if (words && (i < 0 || SPK_KIND[i] == SPK_K_PAUSE || (s->data[s->pos] & SPK_WORD))) {
            s->cur = (uint8_t)spk_skip(s, s->pos);
            if (spk_at(s, s->cur) < 0)
                s->cur = (uint8_t)spk_skip(s, spk_phrase(s, s->phr));
            spk_end(s);
            return 0;
        }
        if (i < 0) {
            spk_end(s);
            return 0;
        }
        word = (s->data[s->pos] & SPK_WORD) != 0;
    }
    return word;
}
static __attribute__((noinline)) ENG_SMALL void m_speak(const node_t *nd, inst_t *it, uint32_t n)
{
    speak_t *s = it->s.spk.s;
    const esig_t *g = it->in[SPEAK_I_GATE];
    float rate = (float)EF(it, SPEAK_P_RATE) * (1.0f / 65536.0f), inton = (float)EF(it, SPEAK_P_INTON) * (1.0f / (65536.0f * 12.0f));
    float k = (float)ENG_SR / (1000.0f * (rate > 0.25f ? rate : 0.25f));
    int words = EF(it, SPEAK_P_MODE) >= ENG_ONE / 2, word_at = -1;
    int32_t ph = round_q16(EF(it, SPEAK_P_PHRASE));
    uint32_t i, j, rise = 0, left = n;
    esig_t *wo = it->out[SPEAK_O_WORD];
    (void)nd;
    for (i = 0; i < n; i++) {
        uint32_t hi = g[i] >= 32768;   /* (the gate inputs' level, as everywhere: 0.5) */
        rise |= hi & !s->gate;
        s->gate = (uint8_t)hi;
    }
    if (rise) {
        if (s->mode == 1 || s->mode == 3)
            for (j = 0; j < SPK_NT; j++)
                s->from[j] = spk_value(s, j, s->t);
        if (!words) {
            s->pos = (uint8_t)spk_phrase(s, ph);
            s->phr = 0;
        } else {
            if (s->phr != ph || spk_at(s, s->cur) < 0)
                s->cur = (uint8_t)spk_skip(s, spk_phrase(s, ph));
            s->phr = (uint8_t)ph;
            s->pos = s->cur;
        }
        s->sub = 0;
        s->t = s->td = 0;
        s->mode = 1;
        if (spk_at(s, s->pos) < 0 || !spk_plan(s, k, inton))
            spk_release(s);
        else
            word_at = 0;
    }
    if (s->mode == 2 && !s->gate)
        spk_release(s);
    while (left && (s->mode == 1 || s->mode == 3)) {
        uint32_t rem = s->len - s->t;
        if (rem > left) {
            s->t += left;
            s->td += left;
            left = 0;
        } else {
            left -= rem;
            s->td += rem;
            s->t = s->len;
            if (spk_advance(s, k, inton, words) && word_at < 0)
                word_at = (int)(n - left);
        }
    }
    for (j = 0; j < SPK_NT; j++) {   /* (an unpatched output, dummy_out, is left alone: its value still moves on) */
        float v = s->mode == 1 || s->mode == 3 ? spk_value(s, j, s->t) : s->from[j], q, dq;
        esig_t *o = it->out[j];
        if (j == SPK_T_PITCH)
            v -= SPK_DECL * (float)s->td * (1.0f / (float)ENG_SR);
        q = s->prev[j] * 65536.0f;
        dq = (v * 65536.0f - q) / (float)n;
        if (!IS_DUMMY(o))
            for (i = 0; i < n; i++) {
                q += dq;
                o[i] = (esig_t)q;
            }
        s->prev[j] = v;
    }
    fill(it->out[SPEAK_O_BUSY], s->mode == 1 ? ENG_ONE : 0, n);
    if (!IS_DUMMY(wo))   /* word: high from a word's first sample to the block's end */
        for (i = 0; i < n; i++)
            wo[i] = word_at >= 0 && (int)i >= word_at ? ENG_ONE : 0;
}
/* the render's start, while a Note Out holds a note: after a patch change every held note goes off; else each one whose
 * module is gone, is no Note Out now or is bypassed, or was lost for room in the render before */
static __attribute__((noinline)) void nto_sweep(void)
{
    uint32_t k = 0, all = nto_load != nto_seen;
    nto_seen = nto_load;
    while (k < nto.n) {
        uint32_t m = nto.node[k];
        if ((all || m >= E.nmod || E.node[m].type != T_NOUT || E.node[m].bypass) && nto_off(k, 0))
            continue;
        k++;
    }
}
/* the transport stopped at sample `at` of the render: every held note off (a gate held high sends nothing more until it
 * falls and rises again) */
static __attribute__((noinline)) void nto_stop(uint32_t at)
{
    uint32_t k = 0;
    while (k < nto.n)
        if (!nto_off(k, at))
            k++;
}
uint32_t eng_note_out(uint32_t *off, uint32_t *pkt, uint32_t max)
{
    uint32_t k, j, n = eng_nout_ev < max ? eng_nout_ev : max;
    for (k = 0; k < n; k++) {                    /* (in the order of their samples; one sample's in the order made) */
        uint32_t o = nto.off[k], p = nto.pkt[k];
        for (j = k; j > 0 && off[j - 1u] > o; j--) {
            off[j] = off[j - 1u];
            pkt[j] = pkt[j - 1u];
        }
        off[j] = o;
        pkt[j] = p;
    }
    return n;
}
/* a bypassed module: every output carries the through input (the definition's `thru`, e.g. the filter's `in`), or silence
 * for a module without one (an oscillator or envelope is muted); with a right signal (#1141) output 1 carries the `r`
 * input; a Stereo utility its two sides (stu_thru). Its state is untouched, so it resumes where it stopped. */
static void m_bypass(const node_t *nd, inst_t *it, uint32_t n)
{
    const def_t *d = &DEFS[nd->type];
    const esig_t *src = d->thru >= 0 ? it->in[d->thru] : zero_buf;
    uint32_t j, i;
    int32_t rin;
    if (nd->type == T_STUTIL) {
        stu_thru(it, n);
        return;
    }
    for (j = 0; j < d->nout; j++) {
        esig_t *o = it->out[j];
        if (IS_DUMMY(o))
            continue;
        for (i = 0; i < n; i++)      /* (not UNROLL4, as signal_mean) */
            o[i] = src[i];
    }
    if (d->nout > 1u && (rin = DEF_RIN(nd->type)) >= 0 && (nd->conn >> rin & 1u) && !IS_DUMMY(it->out[1]))
        for (i = 0; i < n; i++)      /* (a pair's right output is output 1) */
            it->out[1][i] = it->in[rin][i];
}

/* (noinline: out of line as when it had two callers; inlined into its one caller, render_item, the audio path's code
 * would change shape) */
static __attribute__((noinline)) void process(const node_t *nd, inst_t *it, uint32_t n)
{
    switch (nd->type) {
    case T_FM1: m_fm1(nd, it, n); break;
    case T_PART: m_part(nd, it, n); break;
    case T_ARP: m_arp(nd, it, n); break;
    case T_HARM: fill(it->out[HARM_O_KEYS], 0, n); break;
    case T_RANDOM: m_random(nd, it, n); break;
    case T_OSC: if (EF(it, OSC_P_ANALOG) > 0) m_osc_ana(nd, it, n); else m_osc(nd, it, n); break;   /* (#673) */
    case T_LFO: m_lfo(nd, it, n); break;
    case T_NOISE: m_noise(nd, it, n); break;
    case T_CONST: m_const(nd, it, n); break;
    case T_MACRO: m_const(nd, it, n); break;   /* a Macro is a Constant with the knobs' range 0..1 */
    case T_SCALE: m_scale(nd, it, n); break;
    case T_ADSR: m_adsr(nd, it, n); break;
    case T_VCA: m_vca(nd, it, n); break;
    case T_FILTER: m_filter(nd, it, n); break;
    case T_MIXER: m_mixer(nd, it, n); break;
    case T_DELAY: m_delay(nd, it, n); break;
    case T_REVERB: m_reverb(nd, it, n); break;
    case T_GLIDE: m_glide(nd, it, n); break;
    case T_SHAPE: m_shape(nd, it, n); break;
    case T_ENV: m_env(nd, it, n); break;
    case T_ENV8: m_env8(nd, it, n); break;
    case T_RATEENV: m_rateenv(nd, it, n); break;
    case T_RATIO: m_ratio(nd, it, n); break;
    case T_STRING: m_string(nd, it, n); break;
    case T_WAVETABLE: m_wavetable(nd, it, n); break;
    case T_PD: m_pd(nd, it, n); break;
    case T_CHORUS: m_chorus(nd, it, n); break;
    case T_SEQ: m_seq(nd, it, n); break;
    case T_STEPS: m_steps(nd, it, n); break;
    case T_DRUMMAP: m_drummap(nd, it, n); break;
    case T_CLKDIV: m_clkdiv(nd, it, n); break;
    case T_SH: m_sh(nd, it, n); break;
    case T_SHREG: m_shreg(nd, it, n); break;
    case T_COMP: m_comp(nd, it, n); break;
    case T_RANGE: m_range(nd, it, n); break;
    case T_MATRIX: m_matrix(nd, it, n); break;
    case T_LPG: m_lpg(nd, it, n); break;
    case T_DX7: m_dx7(nd, it, n); break;
    case T_STUTIL: m_stutil(it, n); break;
    case T_QUANT: m_quant(nd, it, n); break;
    case T_PULSE: m_pulse(nd, it, n); break;
    case T_PAN: m_pan(nd, it, n); break;
    case T_XFADE: m_xfade(nd, it, n); break;
    case T_SELECT: m_select(it, n); break;
    case T_VOWEL: m_vowel(nd, it, n); break;
    case T_PHASER: m_phaser(nd, it, n); break;
    case T_LADDER: m_ladder(nd, it, n); break;
    case T_DYN: m_dyn(nd, it, n); break;
    case T_LIMIT: m_limit(nd, it, n); break;
    case T_EUCLID: m_euclid(nd, it, n); break;
    case T_EQ: m_eq(nd, it, n); break;
    case T_NOUT: m_nout(nd, it, n); break;
    case T_SPEAK: m_speak(nd, it, n); break;
    case T_SAMPLER: m_sampler(it, n); break;
    case T_ESP: m_esp(nd, it, n); break;
    case T_MATH: m_math(nd, it, n); break;
    case T_LOGIC: m_logic(nd, it, n); break;
    case T_GRAIN: m_grain(nd, it, n); break;
    case T_COMB: m_comb(nd, it, n); break;
    case T_MODAL: m_modal(nd, it, n); break;
    case T_SHIFT: m_shift(nd, it, n); break;
    case T_CRUSH: m_crush(nd, it, n); break;
    default: break;                      /* output: read by eng_render */
    }
}

/* A signal within +-IDLE_Q16 (Q16) counts as silent: idle parts (part_quiet) and a natural master FX tail (m_fx). */
#define IDLE_Q16 6
/* Discard only an exhausted tail, never a saved parameter. Keeping the physical line and its capacity avoids allocation
 * and prevents a frozen tail reappearing on ON. A tail's end only marks its line (fx_end: run->clr, the chunks of
 * FX_CLEAR_STEP samples still to clear); each OFF bypass block then clears one chunk and the last resets the state, so no
 * audio block pays for a whole line (a 700 ms Delay is 30944 samples). Before the kernel runs again (ON) the rest is
 * cleared at once. Nothing reads the line or the state in between, so the result is the immediate clear's. */
#define FX_CLEAR_STEP 2048u
static void fx_clear(const node_t *nd, inst_t *it, fx_run_t *run, int all)
{
    uint32_t i, from, to, len = nd->type == T_DELAY ? it->s.dly.len : RV_MEM;
    int16_t *buf = nd->type == T_DELAY ? it->s.dly.buf : it->s.rev.buf;
    do {
        from = (uint32_t)--run->clr * FX_CLEAR_STEP;
        to = from + FX_CLEAR_STEP < len ? from + FX_CLEAR_STEP : len;
        for (i = from; i < to; i++) buf[i] = 0;
    } while (all && run->clr);
    if (run->clr) return;
    if (nd->type == T_DELAY) {
        uint32_t len = it->s.dly.len, beat = it->s.dly.beat;
        for (i = 0; i < sizeof(it->s.dly); i++) ((uint8_t *)&it->s.dly)[i] = 0;
        it->s.dly.buf = buf; it->s.dly.len = len; it->s.dly.beat = beat;
    } else {
        for (i = 0; i < sizeof(it->s.rev); i++) ((uint8_t *)&it->s.rev)[i] = 0;
        it->s.rev.buf = buf;
    }
}
static void fx_end(const node_t *nd, const inst_t *it, fx_run_t *run)
{
    run->tail = 0;
    run->quiet = 0;
    run->clr = (uint8_t)(((nd->type == T_DELAY ? it->s.dly.len : RV_MEM) + FX_CLEAR_STEP - 1u) / FX_CLEAR_STEP);
}

static void m_fx(const node_t *nd, inst_t *it, uint32_t n, uint32_t target)
{
    const uint32_t e = fx.run_eff[target - 1u];
    const int on = (int)(fx.on >> e & 1u);
    fx_run_t *run = &fx.run[target - 1u];
    const def_t *d = &DEFS[nd->type];
    const int32_t rin = DEF_RIN(nd->type);
    const int fed_r = rin >= 0 && (nd->conn >> rin & 1u);
    const esig_t *dry = it->in[d->thru], *dry_r = fed_r ? it->in[rin] : dry;   /* (a right signal, #1141: output 1's dry) */
    uint32_t i, j, gain = run->gain, fade = run->fade;
    int tail = nd->type == T_DELAY || nd->type == T_REVERB;
    /* An effect's only Reverb without a right signal is an ordinary parallel wet branch: stereo dry is outside this
     * kernel. Never inject its collapsed input, including OFF and ramps. With one (C7b's stereo-dry drawer Reverb) it
     * carries each side's dry itself */
    int wet_only = nd->type == T_REVERB && fx.n[e] == 1u && !fed_r;
    int32_t mix = tail ? EF(it, nd->type == T_DELAY ? DELAY_P_MIX : REVERB_P_MIX) : 0, rate0 = 0;
    int64_t cur0 = 0;
    uint32_t mark0 = 0, loud = 0, span;
    if (nd->ninst == 2u) {               /* a stereo target (never a tail type): copy 1 ramps from where copy 0 started */
        if (IT_V(nd, it))
            gain = run->quiet;
        else
            run->quiet = gain;
    }
    if (run->clr && (on || run->tail))   /* the kernel runs again: finish a pending clear first */
        fx_clear(nd, it, run, 1);
    if (!on && (tail ? !run->tail : !gain)) {
        if (wet_only) {
            for (j = 0; j < d->nout; j++)
                if (!IS_DUMMY(it->out[j])) for (i = 0; i < n; i++) it->out[j][i] = 0;
        } else m_bypass(nd, it, n);
        if (run->clr) fx_clear(nd, it, run, 0);
        return;
    }
    if (!on && tail) {
        if (run->tail == 1u &&
            (nd->type == T_REVERB ? EF(it, REVERB_P_FREEZE) >= 32768 :
             EF(it, DELAY_P_SWELL) >= 32768 &&
             (int64_t)EF(it, DELAY_P_FB) * DELAY_SWELL_NUM >= (int64_t)ENG_ONE * DELAY_SWELL_DEN))
            run->tail = 2u;
        if (nd->type == T_DELAY) {   /* the read point and line format, which the quiet window below must see still */
            cur0 = it->s.dly.cur;
            rate0 = it->s.dly.rate;
            mark0 = it->s.dly.rk | (uint32_t)it->s.dly.tp << 8;
        }
        it->in[d->thru] = zero_buf;   /* OFF never admits another input sample to a delay/reverb line */
        if (fed_r)
            it->in[rin] = zero_buf;
    }
    process(nd, it, n);
    it->in[d->thru] = dry;
    if (fed_r)
        it->in[rin] = dry_r;
    if (on && gain == FX_RAMP && (!tail || fade == FX_FULL)) return;
    /* An OFF natural tail at rest (tail 1, wet gain held, a stereo pair's dry ramp done): gain and fade stay put, so the
     * loop below reduces exactly to these forms (mulq(x, FX_FULL, 30) == x; the direct dry is dry). Its tail ends once
     * every sample it added stayed within IDLE_Q16 for `span` consecutive samples at an unchanged mix, with the Delay's
     * read point standing and its line format unchanged: a Delay's whole line (its length times its rate step), the
     * Reverb's whole memory (RV_LEN). In that window, every Delay line sample is rewritten from a read heard as silent,
     * and a feedback below one never grows a sample (dly_pack_fb makes |fb x| smaller than |x|), so no echo above the
     * threshold remains. Then the forced tail's clear applies and later OFF blocks take the bypass above. */
    if (!on && tail && run->tail == 1u && (wet_only || !gain)) {
        for (j = 0; j < d->nout; j++) {
            esig_t *o = it->out[j];
            const esig_t *dr = j ? dry_r : dry;
            if (IS_DUMMY(o)) continue;
            if (wet_only) {
                if (fade != FX_FULL || gain != FX_RAMP)
                    for (i = 0; i < n; i++) o[i] = mulq(mulq(o[i], (int32_t)fade, 30), (int32_t)gain, 10);
                for (i = 0; i < n; i++) loud |= (uint32_t)o[i] + IDLE_Q16 > 2u * IDLE_Q16;
            } else if (fade == FX_FULL) {
                for (i = 0; i < n; i++) {
                    loud |= (uint32_t)o[i] + IDLE_Q16 > 2u * IDLE_Q16;
                    o[i] += dr[i];
                }
            } else {
                for (i = 0; i < n; i++) {
                    int32_t t = mulq(o[i], (int32_t)fade, 30);
                    loud |= (uint32_t)t + IDLE_Q16 > 2u * IDLE_Q16;
                    o[i] = dr[i] + t;
                }
            }
        }
        if (nd->type == T_DELAY && (rate0 || it->s.dly.rate || cur0 != it->s.dly.cur ||
                                    mark0 != (it->s.dly.rk | (uint32_t)it->s.dly.tp << 8)))
            loud = 1;
        run->quiet = loud || mix != run->qmix ? 0u : run->quiet + n;
        run->qmix = mix;
        span = nd->type == T_DELAY ? it->s.dly.len * it->s.dly.rk : RV_LEN;
        if (run->quiet >= span)
            fx_end(nd, it, run);
        return;
    }
    /* buf_take keeps every input alive through this module's turn (end < next writer).
     * Thus post-kernel dry reads need neither a scratch block nor a longer lifetime. */
    for (i = 0; i < n; i++) {
        if (on) {
            if (gain < FX_RAMP) gain++;
            if (fade < FX_FULL) fade = FX_FULL - fade < (FX_FULL / FX_RAMP) ? FX_FULL : fade + FX_FULL / FX_RAMP;
        } else {
            /* Keep a partly enabled wet tail at its existing level, not a jump to full. */
            if (gain && !wet_only) gain--;
            if (run->tail == 2u) fade = fade > FX_FADE_STEP ? fade - FX_FADE_STEP : 0u;
        }
        for (j = 0; j < d->nout; j++) {
            esig_t *o = it->out[j];
            const esig_t *dr = j ? dry_r : dry;
            if (IS_DUMMY(o)) continue;
            if (!tail) {
                o[i] = dr[i] + mulq(o[i] - dr[i], (int32_t)gain, 10);
            } else if (wet_only) {
                o[i] = mulq(o[i], (int32_t)fade, 30);
                o[i] = mulq(o[i], (int32_t)gain, 10);
            } else {
                int32_t kernel_dry = on ? (nd->type == T_REVERB ? mulr(dr[i], ENG_ONE - mix, 16) : mul16(dr[i], ENG_ONE - mix)) : 0;
                int32_t dry_gain = ENG_ONE - mulq(mix, (int32_t)gain, 10);
                int32_t direct = nd->type == T_REVERB ? mulr(dr[i], dry_gain, 16) : mul16(dr[i], dry_gain);
                o[i] = direct + mulq(o[i] - kernel_dry, (int32_t)fade, 30);
            }
        }
    }
    run->gain = (uint16_t)gain;
    run->fade = fade;
    if (tail && !on && !fade)
        fx_end(nd, it, run);
}


/* Profiling hooks for the CPU estimate (tools/cpu): stage 0 before a module's input sums, 1 before its parameter
 * inputs, 2 before it runs, 3 after; 4 at the start of a block, 5 at its end. Compiled out unless ENG_PROF is defined. */
#ifndef ENG_PROF
#define ENG_PROF(stage, node, part) ((void)0)
#endif
/* The device's time per copy (#802, modular.c, DIAG pages 144..160): a timestamp before a copy renders, and its span after,
 * added to its module's sum on its lane's row. Compiled out unless ENG_ITEM_END is defined. */
#ifndef ENG_ITEM_END
#define ENG_ITEM_BEGIN() 0u
#define ENG_ITEM_END(nd, it, t0) ((void)(t0))
#endif
/* The device's block timing (#802, #803; modular.c, blk_time.h): a timestamp before the voices (0), after them (1) and
 * before the Output modules' sum (2). Compiled out unless ENG_TMARK is defined. */
#ifndef ENG_TMARK
#define ENG_TMARK(at) ((void)0)
#endif

#define cur_g_parts(nd) ((uint32_t)E.grp[(nd)->grp].parts)

/* Idle parts (engine.ts partIdle, the same rule): a part of a poly group whose gate is low, whose envelopes (ADSR / level
 * envelope, eight-step envelope, at least one) have all finished, and whose outputs that leave the group stayed within IDLE_Q16 for a whole block
 * is idle: those outputs are set to 0 and its modules are skipped until a note reaches it, except every IDLE_CHECK-th block,
 * which runs it and checks again (a part that sounds without its envelopes, a knob opening a drone, comes back). The checks
 * are staggered (#434): part v of group k runs in the blocks where (idle_blk + (k - 1) ENG_MAX_PARTS + v) % IDLE_CHECK is 0,
 * so parts that went idle together (every part after a load) do not all run in one block. */
#define IDLE_CHECK 32u
static int part_quiet(uint32_t k, uint32_t v)
{
    uint32_t i, c, envs = 0;
    for (i = 0; i < E.nmod; i++) {
        const node_t *nd = &E.node[i];
        const inst_t *it;
        if (nd->grp != k || (nd->type != T_ADSR && nd->type != T_ENV && nd->type != T_ENV8 && nd->type != T_RATEENV && nd->type != T_DX7))
            continue;
        it = &inst_pool[nd->inst0 + v];
        if (nd->type == T_DX7 ? !dx7_quiet(it->s.dx7.s) : nd->type == T_ADSR ? it->s.adsr.stage != 0 : nd->type == T_ENV ? it->s.env.stage != 0 : nd->type == T_ENV8 ? it->s.env8.stage != 0 : it->s.rateenv.stage != 0)
            return 0;
        envs++;
    }
    if (!envs)
        return 0;
    for (c = 0; c < E.ncab; c++) {
        const node_t *f = &E.node[E.from_m[c]];
        int32_t p = E.from_p[c], r = cab_rport(c);
        if (f->grp != k || E.node[E.to_m[c]].grp == k)
            continue;
        for (;; p = r, r = -1) {
            const esig_t *o = inst_pool[f->inst0 + v].out[p];
            for (i = 0; i < ENG_BLOCK; i++)
                if (o[i] > IDLE_Q16 || o[i] < -IDLE_Q16)
                    return 0;
            if (r < 0)
                break;
        }
    }
    return 1;
}
static void part_silence(uint32_t k, uint32_t v)
{
    uint32_t c, i;
    for (c = 0; c < E.ncab; c++) {
        const node_t *f = &E.node[E.from_m[c]];
        int32_t p = E.from_p[c], r = cab_rport(c);
        if (f->grp != k || E.node[E.to_m[c]].grp == k)
            continue;
        for (;; p = r, r = -1) {
            esig_t *o = inst_pool[f->inst0 + v].out[p];
            for (i = 0; i < ENG_BLOCK; i++)
                o[i] = 0;
            if (r < 0)
                break;
        }
    }
}


/* no source of the sum is weighted */
static int sum_plain(const sum_t *sm)
{
    uint32_t q;
    for (q = 0; q < sm->n; q++)
        if (E.sum_w[sm->first + q])
            return 0;
    return 1;
}

/* part v of module m (its copy; v 0 for a module that runs once) for one block of n frames: its input sums, its parameter
 * inputs and its run. prev: the copy of the same module rendered just before it on this core, whose parameter inputs'
 * means are in `means` (apply_cv), else 0. (The callers know m and v: working them out from the pointers would cost a
 * division each, #1072.) (Not inlined: one copy for both render paths, as the flash has no room for two.) */
static __attribute__((noinline)) void render_item(uint32_t m, uint32_t v, uint32_t n, const inst_t *prev, int32_t *means)
{
    const node_t *nd = &E.node[m];
    inst_t *it = &inst_pool[nd->inst0 + v];
    uint32_t s, i, t0 = ENG_ITEM_BEGIN();
    ENG_PROF(0, m, v);
    for (s = it->sum0; s < (uint32_t)it->sum0 + it->nsum; s++) {   /* (every sum has two sources or more, or is scaled: eng_load) */
        const sum_t *sm = &E.sum[s];
        esig_t *dst = sm->dst;
        uint32_t q;
        if (sm->n & SUM_SCL) {                      /* a scaled cable feeds it (#1475): each source times its gain, plus
                                                     * the offsets (E.sclw) */
            const esig_t *const *p = &E.sum_src[sm->first];
            const int32_t *g = &E.sclw[E.sum_w[sm->first]];
            const esig_t *a = p[0];
            const int32_t o = g[0], ga = g[1];
            UNROLL4
            for (i = 0; i < n; i++)
                dst[i] = mul16(a[i], ga) + o;
            for (q = 1; q < (sm->n & ~SUM_SCL); q++) {
                const esig_t *src = p[q];
                const int32_t gq = g[1u + q];
                UNROLL4
                for (i = 0; i < n; i++)
                    dst[i] += mul16(src[i], gq);
            }
            continue;
        }
        if (sm->n >= 3u && sum_plain(sm)) {         /* unweighted (every sum of the factory patches): three or
                                                     * four sources a pass, dst read and written once a pass (#781) */
            const esig_t *const *p = &E.sum_src[sm->first];
            const esig_t *a = p[0], *b = p[1], *c = p[2];
            if (sm->n >= 4u) {
                const esig_t *d = p[3];
                UNROLL4
                for (i = 0; i < n; i++)
                    dst[i] = a[i] + b[i] + c[i] + d[i];
                q = 4;
            } else {
                UNROLL4
                for (i = 0; i < n; i++)
                    dst[i] = a[i] + b[i] + c[i];
                q = 3;
            }
            for (; q + 3u <= sm->n; q += 3u) {
                a = p[q], b = p[q + 1u], c = p[q + 2u];
                UNROLL4
                for (i = 0; i < n; i++)
                    dst[i] += a[i] + b[i] + c[i];
            }
            for (; q < sm->n; q++) {
                a = p[q];
                UNROLL4
                for (i = 0; i < n; i++)
                    dst[i] += a[i];
            }
            continue;
        }
        {                                           /* the first two sources in one pass, the rest added */
            const esig_t *a = E.sum_src[sm->first], *b = E.sum_src[sm->first + 1u];
            const int32_t wa = E.sum_w[sm->first], wb = E.sum_w[sm->first + 1u];
            if (!wa && !wb) {
                UNROLL4
                for (i = 0; i < n; i++)
                    dst[i] = a[i] + b[i];
            } else if (wa && wb) {
                UNROLL4
                for (i = 0; i < n; i++)
                    dst[i] = mul16(a[i], wa) + mul16(b[i], wb);
            } else
                for (i = 0; i < n; i++)
                    dst[i] = (wa ? mul16(a[i], wa) : a[i]) + (wb ? mul16(b[i], wb) : b[i]);
            q = 2;
        }
        for (; q < sm->n; q++) {
            const esig_t *src = E.sum_src[sm->first + q];
            const int32_t w = E.sum_w[sm->first + q];
            if (w) {
                UNROLL4
                for (i = 0; i < n; i++)
                    dst[i] += mul16(src[i], w);
            } else {
                UNROLL4
                for (i = 0; i < n; i++)
                    dst[i] += src[i];
            }
        }
    }
    ENG_PROF(1, m, v);
    apply_cv(nd, it, n, prev, means);
    if (nd->grp)
        apply_flaws(nd, it, v);
    ENG_PROF(2, m, v);
    if (nd->fxrun)
        m_fx(nd, it, n, nd->fxrun);
    else if (nd->bypass)
        m_bypass(nd, it, n);
    else if (nd->disabled_inputs & nd->side) {   /* a disabled input with side routes: its source, but silence for process
                                                  * (eng_load gave the other disabled inputs zero_buf already) */
        const esig_t *raw[MAX_IN];
        uint32_t input;
        for (input = 0; input < DEFS[nd->type].nin; input++) {
            raw[input] = it->in[input];
            if (nd->disabled_inputs & (1u << input)) it->in[input] = zero_buf;
        }
        process(nd, it, n);
        for (input = 0; input < DEFS[nd->type].nin; input++) it->in[input] = raw[input];
    } else
        process(nd, it, n);
    ENG_PROF(3, m, v);
    ENG_ITEM_END(nd, it, t0);
}

/* the modules E.order[k0..k1) for one block of n frames: every part v = first, first + step, .. of a module in a poly group,
 * once for a module that runs once (#271, compiled assemblies: step 2 renders one lane of a split segment, first 0 or 1;
 * step 1 renders all) */
static void render_mods(uint32_t k0, uint32_t k1, uint32_t n, uint32_t first, uint32_t step)
{
    uint32_t k, v;
    for (k = k0; k < k1; k++) {
        const node_t *nd = &E.node[E.order[k]];
        const inst_t *prev = 0;
        int32_t means[MAX_IN];
        uint32_t ninst = nd->grp && cur_g_parts(nd) < nd->ninst ? cur_g_parts(nd) : nd->ninst;   /* (fewer after an overload: eng_shed) */
        for (v = nd->grp ? first : 0; v < ninst; v += nd->grp ? step : 1) {   /* every part (of a lane) of a module in a
                                                                             * poly group, once for the rest */
            if (nd->grp && E.pv[E.grp[nd->grp].pv0 + v].skip)
                continue;
            render_item(E.order[k], v, n, prev, means);
            item_after(E.order[k], v, n);
            prev = &inst_pool[nd->inst0 + v];
        }
        if (nd->type == T_STEPS && E.nlt && first == 0u)   /* its P-locks for the step it is on (#524) */
            locks_step(nd, &inst_pool[nd->inst0]);
#ifdef ENG_POISON
        if (step == 1u)                                    /* (one core: the values whose last reader this was) */
            poi_after((int32_t)k);
#endif
    }
}

/* #802: the patch on two cores. When a patch loads, sched_build puts each item (a copy of a module: one part's, or the
 * module's when it runs once) in lane 0 (core 0) or lane 1 (the second core). In E.order, each item goes to the lane where
 * it would end first, counting its cost, the lane's items before it and the items it waits for (sch_deps); a wait across
 * the lanes costs SCH_SYNC. Each lane renders its items in E.order's order and waits only for items that come before, so
 * the lanes never wait for each other in a circle. Two plans (#1073): one at the CPU table's costs (DEF_TCOST), one at the
 * costs measured on the test rig (DEF_COST: an oscillator's times its voices, SCH_ITEM more each item). The rig's plan is
 * kept when, both counted at the rig's costs, it ends sooner than the table's by 1 / SCH_GAIN; where the two are closer,
 * the costs' own error decides which ends first, and the table's plan is the one the FM-1 played before. The patch keeps
 * the schedule when it ends sooner than one core would, by more than handing the job over costs (SCH_FORK).
 * The lanes render exactly as one core would. An item starts after every value it reads is complete, and nothing it writes
 * is read or overwritten by the other lane before that lane may: its scratch, dummy output and buffers are its lane's
 * (inst_lane, buf_take), and a value read across the lanes keeps its buffer for the block (buf_end). A Steps module stays in
 * lane 0 (the tracks share their key queues) and keeps its place in E.order against every other item: its locks_step sets
 * the P-lock values that the items after it read this block, and a P-lock may be recorded on any module while the patch
 * plays. The hooks are the device's (modular.c: the second core) or a test's (lanes_host.h); without them core 0 renders
 * the patch alone. */
#ifndef ENG_LANE_HOOKS
static int eng_lane_run(void (*fn)(uint32_t), uint32_t arg) { (void)fn; (void)arg; return 0; }   /* 1: it took the job */
static int eng_lane_wait(void) { return 0; }                    /* 0: done; else given up (core 0 renders the lane) */
#endif
#ifndef ENG_SCHED                        /* (-DENG_SCHED=0: no schedule, the poly segments' split as before #802) */
#if defined(ENG_LANE_HOOKS) && !ENG_AOT
#define ENG_SCHED 1
#else
#define ENG_SCHED 0
#endif
#endif
#if ENG_SCHED
#define SCH_SYNC 6u                     /* (DEF_COST units, 64 cycles: about 400 cycles) */
#define SCH_FORK 24u                    /* (about 1,500 cycles) */
#define SCH_RV_MIX 16u                  /* a Reverb's own turn once its kernel has an item: the mix (about 1,000 cycles) */
#define SCH_ITEM 4u                     /* the rig's plan: rendering an item beyond its module's own time (about 1 us) */
#define SCH_GAIN 25u                    /* the rig's plan is kept when it ends sooner by 1 / SCH_GAIN (4 %) */
typedef struct {                        /* (sched_build's, on the main loop's stack; its lists in eng_load's scratch) */
    uint32_t *fin;                      /* [SCH_KIX + SCH_KMAX] when each copy (then each kernel) would end, DEF_COST units */
    uint8_t *at;                        /* [SCH_KIX + SCH_KMAX] its place in its lane */
    uint8_t *pos;                       /* [ENG_MAX_MODULES] a module's place in E.order */
    uint8_t km[SCH_KMAX], kl[SCH_KMAX], nk;   /* the kernels: their Reverb, their lane; how many */
    uint8_t st[ENG_MAX_TRACKS], nst;     /* the Steps modules, in module order; how many (#1552: sch_deps) */
    const uint16_t *wl, *wat, *wn;      /* each copy's waits as sch_deps finds them (wl from wat[ix], wn[ix] of them), recorded
                                         * once in the arena's free bytes; wl 0: no room, found again each time */
} sch_build_t;
typedef struct {                        /* an item in `lane`: when it may start; the other lane's items it needs; with rec,
                                         * what it waits for, recorded instead (up to cap; nrec past cap: no room) */
    const sch_build_t *b;
    uint32_t lane, t, need;
    uint16_t *rec;
    uint32_t nrec, cap;
} sch_acc_t;
static void sch_dep(sch_acc_t *a, uint32_t d)          /* the item waits for copy d (or kernel d - SCH_KIX) */
{
    uint32_t t;
    if (a->rec) {
        if (a->nrec < a->cap)
            a->rec[a->nrec] = (uint16_t)d;
        a->nrec++;
        return;
    }
    t = a->b->fin[d];
    if ((d >= SCH_KIX ? a->b->kl[d - SCH_KIX] : LANE_OF(d)) != a->lane) {
        t += SCH_SYNC;
        if (a->b->at[d] + 1u > a->need)
            a->need = a->b->at[d] + 1u;
    }
    if (t > a->t)
        a->t = t;
}
/* the copies of cable c's source that copy v of its reader reads (cab_feed: every part of another group's, else its own
 * part or the one copy, a stereo source's sides; both jacks of a split pair) */
static void sch_copies(sch_acc_t *a, uint32_t c, uint32_t v)
{
    const node_t *s = &E.node[E.from_m[c]];
    int32_t rin = DEF_RIN(E.node[E.to_m[c]].type);
    uint32_t x = cab_feed(c, CAB_TP(c), v) | (rin >= 0 && (uint32_t)rin != CAB_TP(c) ? cab_feed(c, (uint32_t)rin, v) : 0u), w;
    for (w = 0; w < 8u; w++)
        if (x >> w & 1u)
            sch_dep(a, s->inst0 + w);
}
/* the copies of cable c's reader that read copy v of its source (buf_end's readers: cab_reads) */
static void sch_readers(sch_acc_t *a, uint32_t c, uint32_t v)
{
    const node_t *r = &E.node[E.to_m[c]];
    uint32_t w, rd = cab_reads(c, FEED_ANY, v);
    for (w = 0; w < r->ninst; w++)
        if (rd >> w & 1u)
            sch_dep(a, r->inst0 + w);
}
/* what copy v of module m waits for, all before it in E.order: the copies it reads; the readers of a feedback cable out of
 * it (they read its block before, which it may not overwrite before they have run); every Steps module before it, and
 * when it is one, every module before it (see above); copy 1 of a stereo FX rack target, copy 0 (m_fx: it ramps from
 * where copy 0 started) */
static void sch_deps(sch_acc_t *a, uint32_t m, uint32_t v)
{
    const node_t *nd = &E.node[m];
    const uint8_t *pos = a->b->pos;
    uint32_t i = cab_in0[m], ie = cab_in0[m + 1u], u = cab_out0[m], ue = cab_out0[m + 1u], o, w, k;
    while (i < ie || u < ue) {                   /* the cables into m and out of it (cab_index), in cable order */
        if (u >= ue || (i < ie && cab_in[i] < cab_out[u])) {
            uint32_t c = cab_in[i++];
            if (pos[E.from_m[c]] < pos[m])
                sch_copies(a, c, v);
        } else {
            uint32_t c = cab_out[u++];
            if (pos[E.to_m[c]] < pos[m])
                sch_readers(a, c, v);
        }
    }
    if (v && nd->fxrun)
        sch_dep(a, nd->inst0);
    if (nd->type == T_STEPS) {
        for (o = 0; o < E.nmod; o++)
            if (pos[o] < pos[m])
                for (w = 0; w < E.node[o].ninst; w++)
                    sch_dep(a, E.node[o].inst0 + w);
    } else
        for (k = 0; k < a->b->nst; k++)
            if (pos[o = a->b->st[k]] < pos[m])
                for (w = 0; w < E.node[o].ninst; w++)
                    sch_dep(a, E.node[o].inst0 + w);
    for (w = 0; w < a->b->nk; w++)               /* a Reverb waits for its kernel (D-1103) */
        if (a->b->km[w] == m)
            sch_dep(a, SCH_KIX + w);
}
/* what copy v of module m waits for (sch_deps), from the record when there is one */
static void sch_waits(sch_acc_t *a, uint32_t m, uint32_t v)
{
    uint32_t ix = E.node[m].inst0 + v, k;
    if (!a->b->wl) {
        sch_deps(a, m, v);
        return;
    }
    for (k = 0; k < a->b->wn[ix]; k++)
        sch_dep(a, a->b->wl[a->b->wat[ix] + k]);
}
/* the copies of an oscillator's wave it plays (m_osc: its unison or its stack's notes, the more; schedule.ts oscVoices) */
static uint32_t sch_voices(const node_t *nd)
{
    int32_t nu = clampi(round_q16(nd->par[OSC_P_UNISON]), 1, 5), nst = STACK_N[clampi(round_q16(nd->par[OSC_P_STACK]), 0, 4)];
    return (uint32_t)(nu > nst ? nu : nst);
}
/* a copy of module m in one plan: at the rig's costs (rig), else at the CPU table's */
static uint32_t sch_cost(const sch_build_t *b, uint32_t m, int rig)
{
    const node_t *nd = &E.node[m];
    uint32_t v, cost = nd->bypass ? (rig ? DEF_COST_BYPASS : DEF_TCOST_BYPASS) : (rig ? DEF_COST : DEF_TCOST)[nd->type];
    for (v = 0; v < b->nk; v++)                  /* (D-1104: bypassed when the patch loads) */
        if (b->km[v] == m && !nd->bypass)
            return SCH_RV_MIX + (rig ? SCH_ITEM : 0u);
    if (rig && !nd->bypass && nd->type == T_OSC)
        cost *= sch_voices(nd);
    return cost + (rig ? SCH_ITEM : 0u);
}
/* one plan (#1073): each item, the kernels first, where it would end first at the rig's costs (rig) or the table's; with
 * `keep`, in the lanes it has (when the block would end with them). Returns when the block would end; `total`: every
 * item's cost. Sets each item's lane, fin and place in its lane, and sch.n */
static uint32_t sch_plan(sch_build_t *b, int rig, int keep, uint32_t *total)
{
    uint32_t end[2] = {0, SCH_FORK}, k, v, l;
    sch.n[0] = sch.n[1] = 0;
    *total = 0;
    /* D-1103: each Reverb's kernel first, waiting for nothing (it reads the block before), where it would end first; none
     * of its cost while the Reverb is bypassed when the patch loads (an off master FX stage: D-1104) */
    for (k = 0; k < b->nk; k++) {
        uint32_t cost = (E.node[b->km[k]].bypass ? 0u : (rig ? DEF_COST : DEF_TCOST)[T_REVERB]) + (rig ? SCH_ITEM : 0u);
        uint32_t best = keep ? b->kl[k] : end[1] + cost < end[0] + cost ? 1u : 0u;
        b->kl[k] = (uint8_t)best;
        b->fin[SCH_KIX + k] = end[best] += cost;
        b->at[SCH_KIX + k] = (uint8_t)sch.n[best]++;
        *total += cost;
    }
    for (k = 0; k < E.norder; k++) {
        uint32_t m = E.order[k], cost = sch_cost(b, m, rig);
        const node_t *nd = &E.node[m];
        for (v = 0; v < nd->ninst; v++) {
            uint32_t ix = nd->inst0 + v, best = 0, fin = 0, first = 1;
            for (l = 0; l < (nd->type == T_STEPS || nd->type == T_NOUT ? 1u : 2u); l++) {
                sch_acc_t a = {b, l, end[l], 0};
                if (keep && l != LANE_OF(ix))
                    continue;
                sch_waits(&a, m, v);
                if (first || a.t + cost < fin) {
                    fin = a.t + cost;
                    best = l;
                    first = 0;
                }
            }
            lane_set(ix, best);
            b->fin[ix] = end[best] = fin;
            b->at[ix] = (uint8_t)sch.n[best]++;
            *total += cost;
        }
    }
    return end[0] > end[1] ? end[0] : end[1];
}
/* the table's plan while the rig's is made (#1073): its lanes and its kernels' */
static uint8_t sch_keep[(ENG_MAX_INST + 8u) / 8u + SCH_KMAX] ENG_NOINIT;
#endif
/* no schedule: the lanes of the poly segments' split (render_split), which the editor's budget counts (rule 1) */
static void sched_off(void)
{
    uint32_t i, k;
    sch.on = 0;
    for (i = 0; i < E.nmod; i++)
        for (k = 0; k < E.node[i].ninst; k++)
            lane_set(E.node[i].inst0 + k, buf_split(&E.node[i]) ? k & 1u : 0u);
}
static void sched_build(load_scratch_t *s)
{
#if ENG_SCHED
    sch_build_t b;
    uint32_t k, v, n0, copies = 0, end_t, total_t, end_r, total_r, t_at_rig = 0, lo = ar_lo;
    int on_t, on_r;
#else
    (void)s;
#endif
    sched_off();
#if ENG_SCHED
    b.fin = s->sch.fin;
    b.at = s->sch.at;
    b.pos = s->sch.pos;
    for (k = 0; k < E.norder; k++) {
        b.pos[E.order[k]] = (uint8_t)k;
        copies += E.node[E.order[k]].ninst;
    }
    b.nk = 0;
    for (k = 0; k < E.norder && b.nk < SCH_KMAX && copies + b.nk < ENG_MAX_INST + 1u; k++)
        if (E.node[E.order[k]].type == T_REVERB)
            b.km[b.nk++] = (uint8_t)E.order[k];
    for (k = b.nst = 0; k < E.nmod; k++)
        if (E.node[k].type == T_STEPS)
            b.st[b.nst++] = (uint8_t)k;
    b.wl = 0;
    {   /* each copy's waits, recorded once for every pass below, in the arena's free bytes (given back at the end: the
         * buffers and the lines are placed after this) */
        uint32_t room = arena_free() / 2u > 65535u ? 65535u : arena_free() / 2u, used = 0, m;
        uint16_t *w;
#ifdef ENG_SCH_NORECORD                         /* (host tests, tools/sched_record.sh: every pass finds the waits again) */
        room = 0;
#endif
        w = room > 2u * (ENG_MAX_INST + 1u) ? (uint16_t *)arena_lo(2u * room) : 0;
        if (w) {
            uint16_t *at = w, *n = w + ENG_MAX_INST + 1u, *list = n + ENG_MAX_INST + 1u;
            room -= 2u * (ENG_MAX_INST + 1u);
            for (k = 0; k < E.norder && used <= room; k++)
                for (m = E.order[k], v = 0; v < E.node[m].ninst; v++) {
                    sch_acc_t a = {&b, 0, 0, 0, list + used, 0, room > used ? room - used : 0u};
                    sch_deps(&a, m, v);
                    at[E.node[m].inst0 + v] = (uint16_t)used;
                    n[E.node[m].inst0 + v] = (uint16_t)a.nrec;
                    used += a.nrec;
                }
            if (used <= room) {
                b.wl = list;
                b.wat = at;
                b.wn = n;
            }
        }
    }
    end_t = sch_plan(&b, 0, 0, &total_t);
    on_t = sch.n[1] && end_t + SCH_FORK < total_t;
    if (on_t) {
        for (k = 0; k < sizeof inst_lane; k++)
            sch_keep[k] = inst_lane[k];
        for (k = 0; k < SCH_KMAX; k++)
            sch_keep[sizeof inst_lane + k] = b.kl[k];
        t_at_rig = sch_plan(&b, 1, 1, &total_r);
    }
    end_r = sch_plan(&b, 1, 0, &total_r);
    on_r = sch.n[1] && end_r + SCH_FORK < total_r;
    if (!on_t)
        t_at_rig = total_r;
    if (!(on_r && end_r * SCH_GAIN < t_at_rig * (SCH_GAIN - 1u))) {
        if (!on_t) {
            ar_lo = lo;
            sched_off();
            return;
        }
        for (k = 0; k < sizeof inst_lane; k++)
            inst_lane[k] = sch_keep[k];
        for (k = 0; k < SCH_KMAX; k++)
            b.kl[k] = sch_keep[sizeof inst_lane + k];
        sch_plan(&b, 0, 1, &total_t);
    }
    sch.on = 1;
    n0 = sch.n[0];
    for (k = 0; k < b.nk; k++) {                 /* the kernels: their Reverb's item with part 1 (sch_item), waiting for nothing */
        uint32_t slot = (b.kl[k] ? n0 : 0u) + b.at[SCH_KIX + k];
        sch.it[slot] = (uint16_t)(b.km[k] << 3 | 1u);
        sch.need[slot] = 0;
    }
    for (k = 0; k < E.norder; k++) {             /* each lane's items in E.order's order, with what they wait for */
        uint32_t m = E.order[k];
        const node_t *nd = &E.node[m];
        for (v = 0; v < nd->ninst; v++) {
            uint32_t ix = nd->inst0 + v, slot = (LANE_OF(ix) ? n0 : 0u) + b.at[ix];
            sch.it[slot] = (uint16_t)(m << 3 | v);
        }
    }
    for (k = 0; k < E.norder; k++) {             /* (after every item is in place: SCH_PUB marks an earlier one) */
        uint32_t m = E.order[k];
        const node_t *nd = &E.node[m];
        for (v = 0; v < nd->ninst; v++) {
            uint32_t ix = nd->inst0 + v, slot = (LANE_OF(ix) ? n0 : 0u) + b.at[ix];
            sch_acc_t a = {&b, LANE_OF(ix), 0, 0};
            sch_waits(&a, m, v);
            sch.need[slot] = (uint8_t)a.need;
            if (a.need)
                sch.it[(LANE_OF(ix) ? 0u : n0) + a.need - 1u] |= SCH_PUB;
        }
    }
    ar_lo = lo;
#endif
}

#if ENG_SCHED
#ifndef ENG_LANE_PUT                    /* a lane's progress, published to the other core and read from it (the device: csync) */
#define ENG_LANE_PUT(p, x) __atomic_store_n((p), (x), __ATOMIC_RELEASE)
#define ENG_LANE_GET(p) __atomic_load_n((p), __ATOMIC_ACQUIRE)
#endif
#ifndef ENG_LANE_NOW                    /* core 0's waits for lane 1 inside the job, timed (modular.c: DIAG page 132's) */
#define ENG_LANE_NOW() 0u
#define ENG_LANE_WAITED(t0) ((void)(t0))
#endif
#ifndef ENG_LANE_ITEM                   /* before each item of a lane (lanes_host.h: random delays) */
#define ENG_LANE_ITEM() ((void)0)
#endif
/* each lane's items done this block, on cache lines of their own: lane 1's after each item, lane 0's after the items lane
 * 1 waits for (SCH_PUB) */
static struct { volatile uint32_t done; uint32_t pad[15]; } sch_prog[2] ENG_NOINIT __attribute__((aligned(64)));
static uint8_t sch_gone;                 /* core 0 renders lane 1's items itself: the second core was given up this block */
typedef struct { const node_t *nd; const inst_t *it; int32_t means[MAX_IN]; } sch_ctx_t;   /* a core's last copy (prev) */
#define SCH_NODE(x) (&E.node[(x) >> 3 & 0xFFu])                       /* an item's module (sched_t it[]; its part: x & 7) */
/* D-1103: does m_reverb run this block, with nothing cleared before it? Not when the Reverb is bypassed or an off master
 * FX stage at rest (m_fx); not when a pending clear comes first (m_fx clears, then m_reverb runs the kernel itself) */
static int reverb_early(uint32_t m)
{
    uint32_t t = E.node[m].fxrun;
    if (t) {
        const fx_run_t *run = &fx.run[t - 1u];
        return ((fx.on >> fx.run_eff[t - 1u] & 1u) || run->tail) && !run->clr;
    }
    return !E.node[m].bypass;
}
/* item `slot` (a place in sch.it), unless its part is shed or idle this block; part 1 of a Reverb: its kernel */
static void sch_item(uint32_t slot, uint32_t n, sch_ctx_t *c)
{
    uint32_t x = sch.it[slot], m = x >> 3 & 0xFFu, v = x & 7u;   /* (SCH_NODE, SCH_INST) */
    const node_t *nd = &E.node[m];
    inst_t *it = &inst_pool[nd->inst0 + v];
    if (v && nd->type == T_REVERB) {
        it = &inst_pool[nd->inst0];
        if (reverb_early(m)) {
            uint32_t t0 = ENG_ITEM_BEGIN();
            reverb_kernel(it, n);
            it->s.rev.kdone = 1;
            ENG_ITEM_END(nd, it, t0);
        }
        return;
    }
    if (nd->grp && (v >= cur_g_parts(nd) || E.pv[E.grp[nd->grp].pv0 + v].skip))
        return;
    render_item(m, v, n, c->nd == nd ? c->it : 0, c->means);
    item_after(m, v, n);
    c->nd = nd;
    c->it = it;
    if (nd->type == T_STEPS && E.nlt)            /* its P-locks for the step it is on (#524) */
        locks_step(nd, it);
}
/* lane `l`'s items that run this block (not shed, not idle) */
static uint32_t sch_woke(uint32_t l)
{
    uint32_t i, k = 0, base = l ? sch.n[0] : 0u;
    for (i = base; i < base + sch.n[l]; i++) {
        const node_t *nd = SCH_NODE(sch.it[i]);
        uint32_t v = sch.it[i] & 7u;
        k += !nd->grp || (v < cur_g_parts(nd) && !E.pv[E.grp[nd->grp].pv0 + v].skip);
    }
    return k;
}
/* core 0, the second core given up: lane 1's items up to `to`, from where it stopped (the item it was in, again) */
static void sch_take(uint32_t to, uint32_t n)
{
    sch_ctx_t c = {0};
    uint32_t i;
    for (i = ENG_LANE_GET(&sch_prog[1].done); i < to; i++) {
        sch_item(sch.n[0] + i, n, &c);
        ENG_LANE_PUT(&sch_prog[1].done, i + 1u);
    }
}
/* lane l until the other lane has done `need` items; core 0 renders lane 1's itself once the second core is given up */
static uint32_t sch_wait(uint32_t l, uint32_t need, uint32_t n)
{
    uint32_t p, spins = 0, t0 = ENG_LANE_NOW();
    while ((p = ENG_LANE_GET(&sch_prog[!l].done)) < need)
        if (!l && (sch_gone || ((++spins & 31u) == 0u && eng_lane_poll() < 0))) {
            sch_gone = 1;
            sch_take(need, n);
            p = need;
            break;
        }
    if (!l)
        ENG_LANE_WAITED(t0);
    return p;
}
static void sch_lane(uint32_t l, uint32_t n)
{
    sch_ctx_t c = {0};
    uint32_t i, base = l ? sch.n[0] : 0u, seen = 0;
    for (i = 0; i < sch.n[l]; i++) {
        if (sch.need[base + i] > seen)
            seen = sch_wait(l, sch.need[base + i], n);
        ENG_LANE_ITEM();
        sch_item(base + i, n, &c);
        if (l || (sch.it[base + i] & SCH_PUB))
            ENG_LANE_PUT(&sch_prog[l].done, i + 1u);
    }
}
static void sch_job(uint32_t n)                  /* (on the second core) */
{
    sch_lane(1u, n);
}
#endif

/* No schedule (a patch whose schedule's buffers and lines do not fit, a build without one): the poly segments' split, the
 * one-core allocation's lanes (#271). A run of modules in one poly group with two or more parts (a segment of E.order) is
 * split in two lanes: the even parts on core 0, the odd parts on the second core at the same time; then core 0 goes on
 * with the next module. A part reads only its own part of its group, and modules that ran before the segment, so the
 * lanes share nothing but their inputs, and each lane renders exactly as one core would. A Steps module (it writes the
 * engine's track state) is never split. */
static struct { uint32_t k0, k1, n; } lane_job;
static void lane1_job(uint32_t arg)                 /* (on the second core) */
{
    (void)arg;
    render_mods(lane_job.k0, lane_job.k1, lane_job.n, 1u, 2u);
}

static int lane_splits(const node_t *nd)
{
    return nd->grp && cur_g_parts(nd) >= 2u && nd->ninst >= 2u && nd->type != T_STEPS;
}
/* does each lane of a segment of group `nd->grp` have a part that runs this block (not skipped as idle)? Else core 0
 * renders the segment alone: one lane awake (an idle part's check, a single note) gains nothing from the second core.
 * Handed to it anyway, Cassia 1's idle-check blocks took 3 to 4.6 ms in the emulator with two to four parts, against
 * 0.85 ms on one core: halves came out late and the overload guard shed three of its four voices right after a load,
 * with no key held (the 1.11 batch run). The lanes render exactly as one core would, so the sound is the same */
static int lanes_awake(const node_t *nd)
{
    const grp_t *g = &E.grp[nd->grp];
    uint32_t v, m = 0;
    for (v = 0; v < g->parts && m != 3u; v++)
        if (!E.pv[g->pv0 + v].skip)
            m |= 1u << (v & 1u);
    return m == 3u;
}

#include "aot.c"                                 /* factory assemblies compiled ahead of time (#808): AOT_OWNS, aot_bind */

static void render_split(uint32_t n)
{
    uint32_t k = 0, e;
    while (k < E.norder) {
        const node_t *nd = &E.node[E.order[k]];
        if (AOT_OWNS(k, n)) {                    /* a compiled assembly's member: its first renders them all */
            k++;
            continue;
        }
        if (!lane_splits(nd)) {
            render_mods(k, k + 1u, n, 0u, 1u);
            k++;
            continue;
        }
        for (e = k + 1u; e < E.norder && E.node[E.order[e]].grp == nd->grp && lane_splits(&E.node[E.order[e]]); e++)
            ;
        lane_job.k0 = k;
        lane_job.k1 = e;
        lane_job.n = n;
        if (lanes_awake(nd) && eng_lane_run(lane1_job, nd->grp)) {
            render_mods(k, e, n, 0u, 2u);
            if (eng_lane_wait() != 0)
                render_mods(k, e, n, 1u, 2u);           /* the second core was given up: lane 1 here */
        } else
            render_mods(k, e, n, 0u, 1u);
        k = e;
    }
}
/* the patch for one block of n frames: with a schedule, on both cores when lane 1 has an item to render this block (an
 * idle part's turn alone gains nothing from the second core) and the second core takes the job, else on core 0 in E.order;
 * without one, the poly segments' split */
static void render_sched(uint32_t n)
{
#if ENG_SCHED
    if (sch.on) {
        if (sch_woke(1u)) {
            ENG_LANE_PUT(&sch_prog[0].done, 0u);
            ENG_LANE_PUT(&sch_prog[1].done, 0u);
            sch_gone = 0;
            if (eng_lane_run(sch_job, n)) {
                sch_lane(0u, n);
                if (eng_lane_wait() != 0)        /* the second core was given up: the rest of lane 1 here */
                    sch_take(sch.n[1], n);
                return;
            }
        }
        render_mods(0, E.norder, n, 0u, 1u);
        return;
    }
#endif
    render_split(n);
}
/* #803: the block's own work around the voices. The FM-1 runs this code from the flash through its instruction cache, which
 * the voices fill with their own code every block, so most of its time is refills, one for each 64-byte line it runs
 * (tools/emu/timing.txt). Before the voices, each path a block seldom takes is marked ENG_RARELY, so the compiler lays it
 * out away from the work every block does, which then sits on fewer lines; it stays in render_voice, as before, because a
 * function of its own there would come first in the flash and move render_item and its neighbours, whose
 * instruction-cache sets change with their addresses (on the test rig the voices then took about 20 us longer). After
 * the voices, the Output modules' sum writes the block and clamps it in one pass (out_block), and the seldom paths are
 * functions of their own (ENG_RARE). The same operations in the same order as before, so the same output
 * (tools/engine_exact.sh). */
ENG_RARE void once_check(void)                   /* every track played its passes: the transport stops (next block) */
{
    uint32_t k;
    for (k = 0; k < E.ntrk && E.trk_once[k] < 2u; k++)
        ;
    if (k == E.ntrk) {
        once_end();
        once_edge = 1;
    }
}
/* the count-in's click: not in this output, eng_click_mix adds it to the analog one (D-820); here only where it stands */
ENG_RARE void click_block(int32_t click_at, int32_t accent, uint32_t n, uint32_t off)
{
    const int32_t len = (int32_t)(ENG_SR * CLICK_MS / 1000u);
    if (click_at >= 0) {
        click_half = (int32_t)(ENG_SR / (2u * (accent ? CLICK_ACCENT_HZ : CLICK_HZ)));
        click_half = click_half > 0 ? click_half : 1;
        click_k = (int32_t)n - click_at;
        if (click_nev < CLICK_EV) {
            click_ev[click_nev].at = off + (uint32_t)click_at;
            click_ev[click_nev++].half = click_half;
        }
    } else
        click_k += (int32_t)n;
    if (click_k >= len)
        click_k = -1;
}
/* clampi(v, -ENG_ONE, ENG_ONE) as a min then a max, which the FM-1's core does with its smin / smax instead of two
 * conditional moves (the same value: -ENG_ONE < ENG_ONE) */
HOT int32_t clamp_one(int32_t v)
{
    v = v < ENG_ONE ? v : ENG_ONE;
    return v > -ENG_ONE ? v : -ENG_ONE;
}
/* the Output modules' sum into one block of n frames, clamped: the first Output writes the block, the others add to it,
 * the last clamps it (one pass with one Output; the same sums and clamp as adding them all to zeros, then clamping) */
static __attribute__((noinline)) void out_block(int32_t *left, int32_t *right, uint32_t n)
{
    uint32_t k, i, last = E.nout - 1u;
    if (!E.nout) {
        for (i = 0; i < n; i++)
            left[i] = right[i] = 0;
        return;
    }
    for (k = 0; k <= last; k++) {
        const node_t *o = &E.node[E.outputs[k]];
        const inst_t *it = &inst_pool[o->inst0];
        int32_t lvl = it->eff[OUTPUT_P_LEVEL];
        const esig_t *l = it->in[OUTPUT_I_L], *r = (o->conn & (1u << OUTPUT_I_R)) ? it->in[OUTPUT_I_R] : it->in[OUTPUT_I_L];
        if (k == last && !k)
            for (i = 0; i < n; i++) {
                left[i] = clamp_one(mul16(l[i], lvl));
                right[i] = clamp_one(mul16(r[i], lvl));
            }
        else if (k == last)
            for (i = 0; i < n; i++) {
                left[i] = clamp_one(left[i] + mul16(l[i], lvl));
                right[i] = clamp_one(right[i] + mul16(r[i], lvl));
            }
        else if (!k)
            for (i = 0; i < n; i++) {
                left[i] = mul16(l[i], lvl);
                right[i] = mul16(r[i], lvl);
            }
        else
            for (i = 0; i < n; i++) {
                left[i] += mul16(l[i], lvl);
                right[i] += mul16(r[i], lvl);
            }
    }
}
/* out_block with the velocity to level of a mono-only patch (vl_build, D-1460): the Output modules' sum by the gain of the
 * part started last, ramped from the last block's (vl_g) to this block's across the block, then clamped */
ENG_RARE void out_block_vel(int32_t *left, int32_t *right, uint32_t n)
{
    uint32_t k, v, i, top = 0;
    int32_t g1 = ENG_ONE, d;
    for (k = 1; k <= E.ngrp; k++)
        for (v = 0; v < E.grp[k].parts; v++) {
            const pv_t *x = &E.pv[E.grp[k].pv0 + v];
            if (x->on_stamp > top) {
                top = x->on_stamp;
                g1 = ENG_ONE - mul16(vl_set, ENG_ONE - x->vel);
            }
        }
    d = ((g1 - vl_g) * 256) / (int32_t)n;       /* (the ramp's step, Q24) */
    for (i = 0; i < n; i++)
        left[i] = right[i] = 0;
    for (k = 0; k < E.nout; k++) {
        const node_t *o = &E.node[E.outputs[k]];
        const inst_t *it = &inst_pool[o->inst0];
        const int32_t lvl = it->eff[OUTPUT_P_LEVEL];
        const esig_t *l = it->in[OUTPUT_I_L], *r = (o->conn & (1u << OUTPUT_I_R)) ? it->in[OUTPUT_I_R] : it->in[OUTPUT_I_L];
        for (i = 0; i < n; i++) {
            const int32_t lv = mul16(lvl, (vl_g * 256 + d * (int32_t)(i + 1u)) >> 8);
            left[i] += mul16(l[i], lv);
            right[i] += mul16(r[i], lv);
        }
    }
    for (i = 0; i < n; i++) {
        left[i] = clamp_one(left[i]);
        right[i] = clamp_one(right[i]);
    }
    vl_g = g1;
}
static void render_voice(int32_t *left, int32_t *right, uint32_t total)   /* the patch, clamped */
{
    uint32_t off, i, k, v;
    cko.n = 0;
    cko.edge = 0;
    eng_nout_ev = 0;
    nto.blk = 0;
    if (ENG_RARELY(nto.n))                       /* (Note Out: what is left on and should not be) */
        nto_sweep();
    else
        nto_seen = nto_load;                     /* (a patch change with nothing held: nothing to turn off) */
    if (ENG_RARELY(side_w != side_r))            /* (SIDE = MIDI, D-1273: the messages since the last render) */
        side_take();
    click_k0 = click_k;                          /* (eng_click_mix: the click from here) */
    click_h0 = click_half;
    click_nev = 0;
    if (ENG_RARELY(once_gen != once_seen)) {     /* play once asked for or ended (#632): from this render */
        uint8_t c = once_cmd;
        once_seen = once_gen;
        once_end();
        if (c == 1u && E.loaded) {
            once_st = 1;
            once_cin = 0;
            once_first = 1;
            E.tick_acc = 0;
        }
    }
    if (ENG_RARELY(!E.loaded)) {
        for (i = 0; i < total; i++)
            left[i] = right[i] = 0;
        if (transport_on != cko.run) {           /* (no patch: no ticks, but Start / Stop still go out) */
            cko.run = transport_on;
            cko.edge = transport_on ? 1 : -1;
        }
        return;
    }
    for (off = 0; off < total; off += ENG_BLOCK) {
        uint32_t n = total - off < ENG_BLOCK ? total - off : ENG_BLOCK;
        int32_t click_at = -1, accent = 0;
        const uint32_t bar = METER_BAR[meter], beat = METER_BEAT[meter];   /* the global time signature's (#1011) */
        nto.blk = (uint16_t)off;
        ENG_PROF(4, 0, 0);
#ifdef ENG_POISON
        poi_after(-1);
#endif
        if (ENG_RARELY(once_st == 1u && once_cin >= bar)) {   /* play once's count-in is over: the transport starts, each */
            uint32_t s = E.song && E.song_n[E.song - 1u] ? E.song_n[E.song - 1u] : 1u;   /* track its passes (the clock */
            once_st = 2;                                                                       /* steps counts) */
            once_run = 1;
            once_edge = 1;
            for (k = 0; k < E.norder; k++) {
                const node_t *nd = &E.node[E.order[k]];
                if (nd->type == T_STEPS)
                    E.trk_once[nd->trk] = ((nd->conn >> STEPS_I_CLK) & 1u) ? 0u : (uint8_t)(s + 2u);
            }
        }
        if (ENG_RARELY(ramp_any))
            ramp_tick();
        E.morph = ENG_RARELY(E.has_b) ? morph_position(n) : 0;
        {   /* the clock: MIDI ticks while external, else the global tempo (D-907) or the Main module's (whole bpm x 24 ticks a
             * minute) */
            uint32_t bpm = clock_bpm(), seen = 0, t;
            uint8_t run = transport_on | once_run;
            uint32_t was = E.ticks;              /* (the ticks before this block's: REC's count-in) */
            int start;
            t = clk_ticks;
            tick_skip = 0;
            ff_ticks = 0;
            if (!run)
                top_wait = top_ff = 0;
            if (ENG_RARELY(top_gen != top_seen)) {   /* MIDI Start (eng_transport_top) or Continue after a Song */
                top_seen = top_gen;                  /* Position (eng_transport_at): on the next MIDI tick after it. */
                top_wait = top_ask_wait ? TOP_WAIT : 0u;   /* The ticks before it are the old run's, counted now; */
                top_ff = top_ask_at;                 /* running, a block stopped first, and the ticks after the */
                E.ticks += top_clk - E.clk_seen;     /* request wait for the start */
                E.clk_seen = top_clk;
                if (E.running) {
                    run = 0;
                    t = E.clk_seen;
                }
            }
            if (ENG_RARELY(run && !E.running && (clk_ext || top_wait))) {   /* the transport starts on a MIDI tick: tick 0 */
                if (clk_ext && t != E.clk_seen) {
                    tick0 = 1;
                    top_wait = 0;
                } else {                             /* none yet: on MIDI clock wait for it; after a MIDI Start with no */
                    top_wait = top_wait > n ? (uint16_t)(top_wait - n) : 0u;   /* clock, TOP_WAIT, then the tempo */
                    if (top_wait || clk_ext)
                        run = 0;
                }
            }
            start = run && !E.running;
            if (ENG_RARELY(start)) {
                E.tick_acc = 0;                  /* the transport starts: the tempo's ticks from here, and its run */
                E.run_ticks = E.ticks - top_ff;  /* ticks from the song's top (a Song Position: steps_ff) */
                ff_ticks = top_ff;
                top_ff = 0;
            }
            if (ENG_RARELY(run != cko.run)) {    /* MIDI clock out: the transport's edge, and tick 0 on a start's first sample */
                cko.run = run;
                cko.edge = (int8_t)((run ? 1 : -1) * (once_edge ? 2 : 1));
                if (run && !clk_ext && cko.n < CKO_MAX)
                    cko.off[cko.n++] = (uint16_t)off;
                if (!run && nto.n)               /* (Note Out: the notes it left on go off with the transport) */
                    nto_stop(off);
            }
            E.running = run;
            once_edge = 0;
            /* where this block's ticks fall (Steps modules start their steps there, engine.ts render): MIDI clock ticks on the
             * first sample, the tempo's on the sample that completes the tick; samples per tick (measured from MIDI clock) */
            E.tick_off = -1;
            E.tick_n = 0;
            E.tick_len = (int32_t)(60u * ENG_SR / (bpm * 24u));
            if (ENG_RARELY(clk_ext)) {
                seen = t != E.clk_seen;
                if (seen) {
                    E.tick_off = 0;
                    E.tick_n = (int32_t)(t - E.clk_seen);
                    if (E.ext_since > 0u)
                        E.ext_len = E.ext_since / (uint32_t)E.tick_n;
                    E.ext_since = 0;
                    if (tick0 && run) {          /* the first tick since a start is tick 0, the host's first after its
                                                  * Start: the steps start there, it steps nothing on (tick_skip) */
                        tick0 = 0;
                        tick_skip = 1;
                        E.run_ticks++;
                    }
                }
                if (E.ext_len > 0u)
                    E.tick_len = (int32_t)E.ext_len;
                E.ext_since = E.ext_since + n < (1u << 23) ? E.ext_since + n : 1u << 23;
                E.ticks += t - E.clk_seen;
            } else {
                uint32_t whole = 60u * ENG_SR, inc = bpm * 24u;
                E.ext_since = E.ext_len = 0;
                if (E.tick_acc + n * inc >= whole)
                    E.tick_off = (int32_t)((whole - E.tick_acc + inc - 1u) / inc) - 1;
                E.tick_acc += n * inc;
                while (E.tick_acc >= whole) {
                    E.tick_acc -= whole;
                    E.ticks++;
                    if (cko.n < CKO_MAX)         /* (MIDI clock out: one a block up to 300 bpm) */
                        cko.off[cko.n++] = (uint16_t)(off + (uint32_t)E.tick_off + (uint32_t)E.tick_n * (uint32_t)E.tick_len);
                    E.tick_n++;
                    seen = 1;
                }
            }
            if (ENG_RARELY(once_st == 1u)) {     /* play once's count-in (#632): beat 1's click on this block's first sample,
                                                  * then one on each beat of the bar */
                if (once_first) {
                    click_at = 0;
                    accent = 1;
                    once_first = 0;
                } else if (seen) {
                    uint32_t before = once_cin;
                    once_cin += (uint32_t)E.tick_n;
                    if (once_cin < bar && once_cin / beat > before / beat)
                        click_at = E.tick_off > 0 ? E.tick_off : 0;
                }
            }
            if (!run)                            /* REC's count-in (D-803, seq_ui.c seq_cin_poll counts the same bars): */
                cin_on = 0;                      /* a click on each beat from the bar it starts on (beat 1 higher) */
            else if (ENG_RARELY(cin_gen != cin_seen || cin_on)) {
                uint32_t r0 = was - E.run_ticks, r1 = E.ticks - E.run_ticks, r;
                if (cin_gen != cin_seen) {       /* (asked for: taken once the transport runs) */
                    int32_t at = (int32_t)(cin_req_at - E.run_ticks);
                    cin_seen = cin_gen;
                    cin_on = cin_req_bars != 0u;
                    cin_from = at > 0 ? ((uint32_t)at + bar - 1u) / bar * bar : 0u;
                    cin_end = cin_from + cin_req_bars * bar;
                }
                if (cin_on) {
                    if (start && cin_from == 0u) {   /* beat 1 on the start's first sample */
                        click_at = 0;
                        accent = 1;
                    }
                    for (r = r0 + 1u; r - r0 <= r1 - r0; r++)   /* each tick of this block */
                        if (r >= cin_from && r < cin_end && (r - cin_from) % beat == 0u) {
                            click_at = E.tick_off > 0 ? E.tick_off : 0;
                            accent = (r - cin_from) % bar == 0u;
                        }
                    if (r1 >= cin_end)
                        cin_on = 0;
                }
            }
            E.tick_at = E.tick_off;      /* (a TEMPO LFO's clock, #956: m_lfo) */
            if (!run)
                E.tick_off = -1;
            E.clk_seen = t;
            if (ENG_RARELY(tick_mark >= 0))      /* (a tick marked: where it falls, eng_tick_fell) */
                tick_mark_block(off);
            E.clk_pulse = seen && run ? (n + 1u) / 2u : 0u;   /* the Main clock: half a block per block that saw a tick while running */
            if (ENG_RARELY(E.nkev))
                steps_keys();
            for (k = 0; ENG_RARELY(E.nharm) && k < E.nharm; k++)   /* RETRIG: the held chords follow what is set now */
                if (!E.node[E.harm[k].node].bypass)            /* (engine.ts harmRetrigs, after the tracks' keys) */
                    harm_retrig(&E.harm[k]);
            {                                    /* the keys played into tracks since the last block (eng_note_on) */
                uint16_t q = thru_tail;
                E.blk_q0 = q;
                E.nthru = 0;
                if (ENG_RARELY(q != thru_head)) {
                    for (; q != thru_head && E.nthru < ENG_THRU; q++, E.nthru++) {
                        E.blk_thru[E.nthru][0] = thru_ring[q % ENG_THRU][0];
                        if (key_memory) key_memory->block_snapshot[E.nthru] = key_memory->thru_snapshot[q % ENG_THRU];
                        E.blk_thru[E.nthru][1] = thru_ring[q % ENG_THRU][1];
                        E.blk_thru[E.nthru][2] = thru_ring[q % ENG_THRU][2];
                    }
                    thru_tail = q;
                }
            }
            if (ENG_RARELY(E.narp))
                for (k = 0; k < E.narp; k++)
                    if (!E.node[E.arp[k].node].bypass) { /* bypassed: its keys already went straight through */
                        ENG_PROF(0, E.arp[k].node, 0);
                        arp_block(&E.arp[k], n, bpm);
                        ENG_PROF(3, E.arp[k].node, 0);     /* include note scheduling in this module's CPU cost */
                    }
        }
        once_end_at = ENG_RARELY(once_st == 2u) ? steps_once_at(n) : -1;   /* (play once: where a shorter track's looping
                                                                         * ends, D-820) */
        for (k = 1; k <= E.ngrp; k++) {                 /* each part: its pitch flaws, detune + drift (engine.ts render), */
            const grp_t *g = &E.grp[k];                 /* every block, so the wander does not depend on the amount; idle */
            for (v = 0; v < g->parts; v++) {            /* parts woken by a note, else run every IDLE_CHECK-th block, each */
                pv_t *x = &E.pv[g->pv0 + v];            /* part in its own block of the IDLE_CHECK (staggered, #434) */
                walk_step(&x->dw, DRIFT_HOLD);
                x->flaw = (int32_t)g->detune[v] * 65536 / 1200 + flaw_drift(x->dw.y, g->drift[v]);
                if (x->idle && (x->gate || x->retrig))
                    x->idle = 0;
                x->skip = x->idle && (E.idle_blk + (k - 1u) * ENG_MAX_PARTS + v) % IDLE_CHECK != 0u;
            }
        }
        E.idle_blk = (uint8_t)((E.idle_blk + 1u) % IDLE_CHECK);
        ENG_TMARK(0);
        vl_pa = vl_mode == VL_POLY ? vl_set : 0;   /* (the velocity to level's amount for this block's parts, D-1460) */
        item_post = (uint8_t)(vl_pa || gl.on);      /* (item_after: either scales outputs this block) */
        render_sched(n);
        E.frames += n;
        ENG_TMARK(1);
        if (n == ENG_BLOCK)
            for (k = 1; k <= E.ngrp; k++) {             /* a released part that has gone quiet goes idle (part_quiet) */
                const grp_t *g = &E.grp[k];
                for (v = 0; v < g->parts; v++) {
                    pv_t *x = &E.pv[g->pv0 + v];
                    if (x->skip)
                        continue;
                    if (!x->gate && !x->retrig && part_quiet(k, v)) {
                        x->idle = 1;
                        part_silence(k, v);
                    } else
                        x->idle = 0;
                }
            }
        for (k = 0; k < ENG_NPV; k++) {                 /* both triggers last one block */
            E.pv[k].retrig = 0;
            E.pv[k].key_trig = 0;
        }
        group_cables();                                 /* (#681: after the triggers, so a regroup's restart is the next block's) */
        ENG_TMARK(2);
        if (ENG_RARELY(vl_mode == VL_MONO && (vl_set || vl_g != ENG_ONE)))
            out_block_vel(left + off, right + off, n);   /* (a mono-only patch's velocity to level, D-1460) */
        else
            out_block(left + off, right + off, n);
        if (once_st == 2u)
            once_check();
        if (click_at >= 0 || click_k >= 0)
            click_block(click_at, accent, n, off);
        ENG_PROF(5, 0, 0);
    }
}

void eng_render(int32_t *left, int32_t *right, uint32_t total)
{
    render_voice(left, right, total);
}

void eng_ctl(uint32_t which, int32_t q16)
{
    if (which < ENG_NCTL)
        E.ctl[which] = clampi(q16, which == ENG_CTL_BEND ? -ENG_ONE : 0, ENG_ONE);
}

/* MPE (#1404, engine.h; engine.ts mpe): a zone change lets go of every note (their parts may change channels), and puts the
 * channels' values, the parts' kept values and the member bend range back at rest */
void eng_mpe(uint32_t members)
{
    uint32_t i;
    eng_all_notes_off();
    E.mpe = (uint8_t)(members > 15u ? 15u : members);
    E.mpe_range = 48u;
    for (i = 0; i < 16u; i++) {
        E.mpe_bend[i] = 0;
        E.mpe_press[i] = 0;
        E.mpe_timbre[i] = 64u;
    }
    for (i = 0; i < 64u; i++)
        E.mpe_key[i] = 0;
    for (i = 0; i < ENG_NPV; i++) {
        E.pv[i].ch = 0;
        E.pv[i].mbend = 0;
        E.pv[i].mpress = 0;
        E.pv[i].mtimbre = 64u;
    }
}

void eng_mpe_expr(uint32_t ch, uint32_t kind, int32_t v)
{
    if (ch < 2u || ch > 16u)
        return;
    if (kind == ENG_MPE_BEND)
        E.mpe_bend[ch - 1u] = (int16_t)clampi(v, -8192, 8191);
    else if (kind == ENG_MPE_PRESS)
        E.mpe_press[ch - 1u] = (uint8_t)clampi(v, 0, 127);
    else if (kind == ENG_MPE_TIMBRE)
        E.mpe_timbre[ch - 1u] = (uint8_t)clampi(v, 0, 127);
}

void eng_mpe_range(uint32_t semis) { E.mpe_range = (uint8_t)(semis > 96u ? 96u : semis); }

void eng_poly_at(uint32_t note, uint32_t v)
{
    if (note < 128u)
        E.poly_at[note] = (uint8_t)(v > 127u ? 127u : v);
}
