/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 Jadens-arc */
/* Stored samples (firmware/src/samplestore.c, D-1600 .. D-1606) and their records in the bank (slotstore.c: the magic
 * "M1SM", smp_mask, the claim) on the host, over a RAM flash that behaves like NOR: an erase sets a sector to 0xFF, a
 * program only clears bits. A program can be cut after n bytes and an erase refused (a power cut); the cut test cuts a
 * sample write at every byte it programs and at every erase, boots again and checks that the old sample or the new one
 * stands whole, that no piece of a cut write is left, and that every patch is intact. tools/samplestore_test.sh. */
#include <stdint.h>
#include <stdio.h>
#include <string.h>

#define M1_NAME 20u
#define M1_SLOTS 64u
#define M1_PATCH_MAX 3840u
#define ENG_POOL
static uint32_t bank_slots = M1_SLOTS;          /* (proto.c's) */
static uint8_t m1_up[M1_PATCH_MAX];             /* (proto.c's: the pattern store's scan keeps half its table there) */

#define FLASH_LO 0x97000u
#define FLASH_HI 0xE0000u
static uint8_t flash[FLASH_HI];
static long cut_after = -1;                     /* bytes the next programs may write before the "power" goes, -1 no cut */
static int cut_hit;

static void fm1_wdt_feed(void) {}
static int st_read(uint32_t off, void *dst, uint32_t n)
{
    if (off < FLASH_LO || off + n > FLASH_HI)
        return -8;
    memcpy(dst, flash + off, n);
    return 0;
}
static int st_erase(uint32_t off)
{
    if (cut_after == 0) {
        cut_hit = 1;
        return -9;
    }
    if (off < FLASH_LO || off + 0x1000u > FLASH_HI || (off & 0xFFFu))
        return -8;
    memset(flash + off, 0xFF, 0x1000u);
    return 0;
}
static int st_prog(uint32_t off, const void *src, uint32_t n)
{
    const uint8_t *s = src;
    uint32_t i;
    if (off < FLASH_LO || off + n > FLASH_HI)
        return -8;
    for (i = 0; i < n; i++) {
        if (cut_after == 0) {
            cut_hit = 1;
            return -9;
        }
        if (cut_after > 0)
            cut_after--;
        flash[off + i] &= s[i];
    }
    return 0;
}
static uint16_t m1_crc16(const uint8_t *p, uint32_t n)
{
    uint16_t c = 0xFFFFu;
    while (n--) {
        uint32_t b;
        c ^= (uint16_t)(*p++ << 8);
        for (b = 0; b < 8u; b++)
            c = (uint16_t)(c & 0x8000u ? ((uint32_t)c << 1) ^ 0x1021u : (uint32_t)c << 1);
    }
    return c;
}

/* (the store alone: no engine and no read window here; smp_reset's and smp_xip_piece's, declared so strict compilers
 * take them) */
static int eng_sample_set(uint32_t num, const uint8_t *const *pieces, const uint32_t *lens, uint32_t count)
{
    (void)num; (void)pieces; (void)lens; (void)count;
    return 0;
}
static uint8_t xip_none[1];
#define SMP_XIP(off) ((void)(off), (const uint8_t *)xip_none)
#include "../src/slotstore.c"
#include "../src/patstore.c"
#include "../src/samplestore.c"
#include "../src/adpcm.h"
#include "adpcm_cases.h"             /* the editor's packed sample (web/scripts/adpcm-vectors.ts) */

static int fails, checks;
#define CHECK(c, ...) do { checks++; if (!(c)) { if (fails++ < 40) { printf("FAIL  "); printf(__VA_ARGS__); printf("\n"); } } } while (0)

/* a power-on: the RAM state as after a reset, then the boot's order (main.c): sl_scan, pt_claim, pt_scan, smp_scan(1) */
static void boot(void)
{
    cut_after = -1;
    sl_next = 0;
    sl_layout(0);
    pt_on = 0;
    pt_scanned = 0;
    pt_seq = pt_nextid = 0;
    memset(pt_tail, 0, sizeof pt_tail);
    smp_w_num = 0;
    smp_next_uid = 1u;
    sl_scan();
    pt_claim();
    if (pt_on)
        pt_scan();
    smp_scan(1);
}

static void fresh(void)
{
    memset(flash, 0xFF, sizeof flash);
    boot();
}

static uint8_t byte_of(uint32_t seed, uint32_t i) { return (uint8_t)(seed * 131u + i * 7u + (i >> 5) * 3u + (seed >> 3)); }

/* ---- patches ---- */

static uint32_t patch_seed[M1_SLOTS];            /* the model: the patch each slot holds, 0: none */

static int patch_put(uint32_t s, uint32_t seed)
{
    static uint8_t b[M1_PATCH_MAX];
    char name[M1_NAME] = {0};
    uint32_t i, len = 200u + seed % 500u;
    for (i = 0; i < len; i++)
        b[i] = byte_of(seed, i);
    snprintf(name, sizeof name, "PATCH %u", seed);
    if (sl_write(s, name, b, len))
        return -1;
    patch_seed[s] = seed;
    return 0;
}

/* every patch in the model is in its slot, whole, and no other slot holds one */
static int patches_ok(void)
{
    static uint8_t b[M1_PATCH_MAX];
    uint32_t s, i, len;
    char name[M1_NAME + 1];
    for (s = 0; s < M1_SLOTS; s++) {
        if (!patch_seed[s]) {
            if (bank_mask >> s & 1u)
                return 0;
            continue;
        }
        if (!(bank_mask >> s & 1u) || sl_read(s, b, &len, name) || len != 200u + patch_seed[s] % 500u)
            return 0;
        for (i = 0; i < len; i++)
            if (b[i] != byte_of(patch_seed[s], i))
                return 0;
    }
    return 1;
}

/* the claim moved the patches at and above `slots` into empty slots below: the model follows them by their bytes */
static void patches_follow(uint32_t slots)
{
    static uint8_t b[M1_PATCH_MAX];
    uint32_t s, t, i, len, seed;
    char name[M1_NAME + 1];
    for (s = slots; s < M1_SLOTS; s++) {
        if (!(seed = patch_seed[s]))
            continue;
        patch_seed[s] = 0;
        for (t = 0; t < slots; t++) {
            if (patch_seed[t] || sl_read(t, b, &len, name) || len != 200u + seed % 500u)
                continue;
            for (i = 0; i < len && b[i] == byte_of(seed, i); i++)
                ;
            if (i == len) {
                patch_seed[t] = seed;
                break;
            }
        }
    }
}

/* ---- samples ---- */

/* a sample as the editor would send it: frames, the slots its pieces go to, a seed for its audio */
typedef struct {
    uint32_t num, frames, seed, nslots;
    uint32_t slot[16];
} sample_t;

static uint32_t piece_bytes(const sample_t *x, uint32_t k)
{
    uint32_t total = (x->frames + 1u) / 2u, before = 0, i, cap;
    for (i = 0; i < k; i++)
        before += i == 0u ? (uint32_t)SMP_AUDIO0 : (uint32_t)SMP_AUDIO;
    cap = k == 0u ? (uint32_t)SMP_AUDIO0 : (uint32_t)SMP_AUDIO;
    if (before >= total)
        return 0;
    return total - before < cap ? total - before : cap;
}

static uint32_t pieces_of(const sample_t *x)
{
    uint32_t k = 0;
    while (k == 0u || piece_bytes(x, k))
        k++;
    return k;
}

/* the audio byte at offset i of the whole sample */
static uint8_t audio_byte(const sample_t *x, uint32_t i) { return byte_of(x->seed + 7u, i); }

static uint32_t build_piece(const sample_t *x, uint32_t k, uint8_t *p)
{
    smp_piece_t h;
    smp_info_t inf;
    uint32_t n = pieces_of(x), nb = piece_bytes(x, k), off = 0, i, at = 0;
    memset(&h, 0, sizeof h);
    h.num = (uint8_t)x->num;
    h.index = (uint8_t)k;
    h.count = (uint8_t)n;
    h.at.pred = (int16_t)(k * 100u);
    h.at.step = (uint8_t)(k % 89u);
    h.nbytes = (uint16_t)nb;
    h.uid = 0xDEADBEEFu;                        /* (smp_put sets it) */
    memcpy(p, &h, sizeof h);
    off = sizeof h;
    if (k == 0u) {
        memset(&inf, 0, sizeof inf);
        inf.frames = x->frames;
        inf.start = 0;
        inf.loop_start = x->frames / 4u;
        inf.loop_end = x->frames / 2u;
        inf.release = x->frames * 3u / 4u;
        inf.root = 60;
        inf.flags = SMP_LOOP | SMP_RELEASE;
        inf.at_loop.step = 10;
        inf.at_release.step = 20;
        memcpy(p + off, &inf, sizeof inf);
        off += sizeof inf;
    }
    for (i = 0; i < k; i++)
        at += piece_bytes(x, i);
    for (i = 0; i < nb; i++)
        p[off + i] = audio_byte(x, at + i);
    return off + nb;
}

static int sample_put(const sample_t *x)
{
    static uint8_t p[M1_PATCH_MAX];
    uint32_t k, n = pieces_of(x), len;
    char name[M1_NAME] = {0};
    snprintf(name, sizeof name, "SAMPLE %u", x->seed);
    if (n > x->nslots || smp_begin(x->num, n))
        return -1;
    for (k = 0; k < n; k++) {
        len = build_piece(x, k, p);
        if (smp_put(x->slot[k], name, p, len)) {
            smp_end();
            return -1;
        }
    }
    return smp_end();
}

/* sample x stands whole: its settings, its name, and its audio read back piece by piece through the flash offsets
 * (as the read window would show them) */
static int sample_ok(const sample_t *x)
{
    smp_info_t inf;
    smp_piece_t h;
    char name[M1_NAME + 1], want[M1_NAME] = {0};
    uint32_t n = pieces_of(x), k, i, at = 0, cnt, a;
    snprintf(want, sizeof want, "SAMPLE %u", x->seed);
    if (!smp_have(x->num) || smp_get(x->num, &inf, name, &cnt) || cnt != n || strcmp(name, want)
        || inf.frames != x->frames || inf.loop_end != x->frames / 2u || inf.root != 60 || inf.flags != 3u)
        return 0;
    for (k = 0; k < n; k++) {
        a = smp_piece_addr(x->num, k);
        if (!a)
            return 0;
        memcpy(&h, flash + a, sizeof h);
        if (h.num != x->num || h.index != k || h.count != n || h.nbytes != piece_bytes(x, k) || h.at.step != k % 89u)
            return 0;
        a += sizeof h + (k == 0u ? sizeof(smp_info_t) : 0u);
        for (i = 0; i < h.nbytes; i++)
            if (flash[a + i] != audio_byte(x, at + i))
                return 0;
        at += h.nbytes;
    }
    return at == (x->frames + 1u) / 2u;
}

static uint32_t popc(uint64_t v)
{
    uint32_t n = 0;
    for (; v; v &= v - 1u)
        n++;
    return n;
}

/* ---- the tests ---- */

static void api_tests(void)
{
    static uint8_t p[M1_PATCH_MAX];
    sample_t a = {1, 20000u, 5u, 3u, {10, 20, 30}};
    sample_t b = {2, 3000u, 6u, 1u, {40}};
    sample_t a2 = {1, 9000u, 8u, 2u, {11, 21}};
    sample_t a3 = {1, 9000u, 9u, 2u, {11, 21}};
    uint64_t before;
    uint32_t len;

    memset(patch_seed, 0, sizeof patch_seed);
    fresh();
    CHECK(bank_slots == 48u && !smp_mask && !smp_have(1), "an empty bank: 48 slots, no samples");
    CHECK(pieces_of(&a) == 3u, "20,000 frames take 3 slots (got %u)", pieces_of(&a));
    CHECK(SMP_AUDIO0 == 3776u && SMP_AUDIO == 3824u, "audio bytes per piece: 3776 in the first, 3824 in the rest");
    CHECK(!patch_put(0, 11) && !patch_put(1, 12) && !patch_put(47, 13), "patches in slots 0, 1, 47");

    CHECK(!sample_put(&a), "sample 1 in slots 10, 20, 30");
    CHECK(sample_ok(&a) && patches_ok(), "sample 1 reads back whole; the patches are intact");
    CHECK(smp_mask == ((1ull << 10) | (1ull << 20) | (1ull << 30)) && popc(bank_mask) == 3u,
          "the pieces are in smp_mask, not bank_mask");
    CHECK(!sample_put(&b) && sample_ok(&b) && sample_ok(&a), "sample 2 in slot 40, sample 1 still whole");

    boot();
    CHECK(sample_ok(&a) && sample_ok(&b) && patches_ok() && popc(smp_mask) == 4u, "after a boot: both samples, the patches");

    /* refusals */
    CHECK(patch_put(20, 99) == -1 && sample_ok(&a), "a patch write over a piece is refused (D-1606)");
    patch_seed[20] = 0;
    CHECK(smp_begin(3, 1) == 0, "a write of sample 3 begins");
    len = build_piece(&(sample_t){3, 100u, 3u, 1u, {0}}, 0, p);
    CHECK(smp_put(0, "X", p, len) == -1, "a piece over a patch is refused");
    CHECK(smp_put(40, "X", p, len) == -1, "a piece over another sample's piece is refused");
    CHECK(smp_put(48, "X", p, len) == -1, "a piece past the bank's slots is refused");
    p[0] = 4;
    CHECK(smp_put(5, "X", p, len) == -1, "a piece of another number than the write's is refused");
    p[0] = 3;
    CHECK(smp_put(5, "X", p, len - 1u) == -1, "a piece whose length does not match its header is refused");
    CHECK(smp_put(5, "X", p, len) == 0 && smp_end() == 0 && smp_have(3), "sample 3 in slot 5");
    CHECK(smp_begin(0, 1) == -1 && smp_begin(9, 1) == -1 && smp_begin(1, 0) == -1, "numbers 1 .. 8, at least one piece");
    CHECK(smp_put(6, "X", p, len) == -1, "no piece without a write begun");
    CHECK(!smp_delete(3) && !smp_have(3) && !(smp_mask >> 5 & 1u) && patches_ok(), "sample 3 deleted");

    /* an incomplete write does not stand, and the old sample stays until a whole one replaces it */
    CHECK(smp_begin(1, 2) == 0, "a write of sample 1 in 2 pieces begins");
    len = build_piece(&a2, 0, p);
    CHECK(smp_put(11, "SAMPLE 8", p, len) == 0 && smp_end() == -1, "only one of its two pieces: it does not stand");
    CHECK(sample_ok(&a), "the old sample 1 still stands");
    boot();
    CHECK(sample_ok(&a) && !(smp_mask >> 11 & 1u) && patches_ok(), "the boot erases the stray piece, keeps sample 1");

    /* a whole replacement in other slots: the old pieces go */
    CHECK(!sample_put(&a2) && sample_ok(&a2) && sample_ok(&b), "sample 1 replaced, in slots 11, 21");
    CHECK(smp_mask == ((1ull << 11) | (1ull << 21) | (1ull << 40)), "the old pieces (10, 20, 30) are gone");
    /* a replacement in its own slots */
    CHECK(!sample_put(&a3) && sample_ok(&a3) && smp_mask == ((1ull << 11) | (1ull << 21) | (1ull << 40)),
          "sample 1 replaced in its own slots");
    boot();
    CHECK(sample_ok(&a3) && sample_ok(&b) && patches_ok(), "after a boot: the replacement and sample 2");

    /* a piece that a firmware without samples would see as an empty slot: a patch slot again only once deleted */
    before = bank_mask;
    CHECK(!smp_delete(1) && !smp_have(1) && bank_mask == before && smp_mask == (1ull << 40), "sample 1 deleted");
    CHECK(!patch_put(11, 21) && patches_ok(), "its slot takes a patch again");

    /* FACTORY RESET erases the samples with the patches */
    sl_clear_all();
    memset(patch_seed, 0, sizeof patch_seed);
    boot();
    CHECK(!smp_mask && !bank_mask && !smp_have(2), "FACTORY RESET: no samples, no patches");

    /* bad settings: a sample whose loop end is past its frames never stands */
    fresh();
    {
        sample_t c = {4, 1000u, 4u, 1u, {7}};
        smp_info_t *inf;
        CHECK(smp_begin(4, 1) == 0, "a write of sample 4");
        len = build_piece(&c, 0, p);
        inf = (smp_info_t *)(p + sizeof(smp_piece_t));
        inf->loop_end = 2000u;
        CHECK(smp_put(7, "BAD", p, len) == 0 && smp_end() == -1 && !smp_have(4), "a loop end past the frames: not whole");
        boot();
        CHECK(!smp_mask, "the boot erases it");
    }

    /* the flags (D-1623): a half-rate sample stands like any other; one with a flag this firmware does not know (as a later
     * firmware might write) never stands, and the boot erases it like a cut write, never a patch */
    fresh();
    {
        sample_t c = {4, 1000u, 4u, 1u, {7}};
        smp_info_t *inf;
        CHECK(smp_begin(4, 1) == 0, "a write of sample 4 at half rate");
        len = build_piece(&c, 0, p);
        inf = (smp_info_t *)(p + sizeof(smp_piece_t));
        inf->flags |= SMP_HALF;
        CHECK(smp_put(7, "HALF", p, len) == 0 && smp_end() == 0 && smp_have(4), "a half-rate sample stands");
        boot();
        CHECK(smp_have(4), "and stays after a boot");
        CHECK(!smp_delete(4) && !smp_mask, "and goes when deleted");
        CHECK(smp_begin(4, 1) == 0, "a write of sample 4 with an unknown flag");
        len = build_piece(&c, 0, p);
        inf = (smp_info_t *)(p + sizeof(smp_piece_t));
        inf->flags |= 8u;
        CHECK(!patch_put(8, 31), "a patch in slot 8");
        CHECK(smp_put(7, "LATER", p, len) == 0 && smp_end() == -1 && !smp_have(4), "an unknown flag (8): not whole");
        boot();
        CHECK(!smp_mask && patches_ok(), "the boot erases it; the patch stays");
    }
}

/* the claim moves a sample's pieces as pieces, and counts them as taken slots */
static void claim_tests(void)
{
    sample_t a = {1, 12000u, 3u, 2u, {50, 55}};
    uint32_t s;
    memset(patch_seed, 0, sizeof patch_seed);
    fresh();
    /* 49 patches: the bank takes the 60-slot layout */
    sl_layout(0);
    pt_on = 0;
    for (s = 0; s < 49u; s++)
        patch_put(s, 100u + s);
    boot();
    CHECK(bank_slots == 60u && patches_ok(), "49 patches: 60 slots");
    CHECK(!sample_put(&a) && sample_ok(&a), "sample 1 in slots 50 and 55");
    /* 47 patches and 2 pieces take 49 slots: still 60 */
    sl_erase(0);
    patch_seed[0] = 0;
    sl_erase(1);
    patch_seed[1] = 0;
    boot();
    CHECK(bank_slots == 60u && sample_ok(&a) && patches_ok(), "47 patches and 2 pieces: still 60 slots");
    /* 46 patches and 2 pieces fit 48: the pieces move below 48 and stay pieces */
    sl_erase(2);
    patch_seed[2] = 0;
    boot();
    CHECK(bank_slots == 48u && pt_on, "46 patches and 2 pieces: 48 slots");
    patches_follow(48u);
    CHECK(smp_have(1) && popc(smp_mask) == 2u && !(smp_mask >> 48), "the pieces moved below slot 48");
    CHECK(patches_ok(), "the patches are intact");
    {
        sample_t moved = a;
        moved.slot[0] = smp_piece_slot(1, 0);
        moved.slot[1] = smp_piece_slot(1, 1);
        CHECK(sample_ok(&moved), "sample 1 reads back whole after the move");
    }
}

/* a power cut at every byte and every erase of a sample write that replaces one in other slots, and of one in its own */
static void cut_tests(const char *what, const sample_t *old, const sample_t *neu)
{
    static uint8_t keep[FLASH_HI];
    uint32_t c, bad = 0, runs = 0, newer = 0;
    memset(patch_seed, 0, sizeof patch_seed);
    fresh();
    patch_put(0, 31);
    patch_put(3, 32);
    patch_put(44, 33);
    sample_put(old);
    memcpy(keep, flash, sizeof flash);
    for (c = 0;; c++) {
        int done;
        memcpy(flash, keep, sizeof flash);
        boot();
        cut_hit = 0;
        cut_after = (long)c;
        sample_put(neu);
        done = !cut_hit;
        cut_after = -1;
        boot();
        runs++;
        if (sample_ok(neu))
            newer++;
        else if (!(old->num == neu->num ? sample_ok(old) || !smp_have(old->num) : 0))
            bad++;
        if (!patches_ok())
            bad++;
        if (popc(smp_mask) != (smp_have(neu->num) ? smp_count(neu->num) : 0u))
            bad++;                                           /* a stray piece left */
        if (done)
            break;
    }
    CHECK(!bad, "%s: %u of %u cuts left a stray piece, a broken sample or a lost patch", what, bad, runs);
    CHECK(newer >= 1u && runs > 1000u, "%s: the cut runs reached the end (%u runs)", what, runs);
    printf("  %s: %u cuts\n", what, runs);
}

/* ---- the editor's pieces (D-1609, D-1611) ---- */

static uint32_t fnv_add(uint32_t h, int32_t v)
{
    h = (h ^ (uint32_t)(v & 255)) * 0x01000193u;
    return (h ^ (uint32_t)((v >> 8) & 255)) * 0x01000193u;
}

/* sample n decoded from frame f (state st before it) to its last frame, through its pieces as the flash holds them, as
 * the Sampler will read them; the FNV-1a of the values. *seams counts piece starts whose stored state differs from the
 * running one */
static uint32_t sample_hash_from(uint32_t n, uint32_t f, adpcm_t st, uint32_t frames, uint32_t *seams)
{
    uint32_t h = 0x811c9dc5u, k = 0, base = 0, a, nf, i;
    smp_piece_t p;
    for (;; k++) {
        if (!(a = smp_piece_addr(n, k)))
            return 0;
        memcpy(&p, flash + a, sizeof p);
        a += sizeof p + (k == 0u ? sizeof(smp_info_t) : 0u);
        nf = 2u * p.nbytes;
        if (base + nf > frames)
            nf = frames - base;
        if (f < base + nf)
            break;
        base += nf;
    }
    for (;;) {
        for (i = f - base; i < nf; i++)
            h = fnv_add(h, adpcm_next(&st, adpcm_code(flash + a, i)));
        base += nf;
        if (base >= frames)
            return h;
        f = base;
        if (!(a = smp_piece_addr(n, ++k)))
            return 0;
        memcpy(&p, flash + a, sizeof p);
        if (p.at.pred != st.pred || p.at.step != st.step)
            (*seams)++;
        a += sizeof p;
        nf = 2u * p.nbytes;
        if (base + nf > frames)
            nf = frames - base;
    }
}

static void editor_piece_tests(void)
{
    static uint8_t b[M1_PATCH_MAX];
    static const uint32_t slots[] = {9, 3, 30, 31};
    smp_info_t inf;
    char name[M1_NAME + 1];
    uint32_t k, cnt, seams = 0;
    int ok = 1;
    memset(patch_seed, 0, sizeof patch_seed);
    fresh();
    CHECK(ADPCM_NPIECES <= 4u, "the editor's vector sample fits the test's slots");
    CHECK(!smp_begin(ADPCM_SAMPLE_NUM, ADPCM_NPIECES), "a write of the editor's sample begins");
    for (k = 0; k < ADPCM_NPIECES; k++) {
        memcpy(b, adpcm_pieces[k], adpcm_piece_len[k]);
        ok &= !smp_put(slots[k], ADPCM_SAMPLE_NAME, b, adpcm_piece_len[k]);
    }
    CHECK(ok && !smp_end(), "the FM-1 takes the editor's %u pieces and the sample stands", ADPCM_NPIECES);
    boot();
    CHECK(!smp_get(ADPCM_SAMPLE_NUM, &inf, name, &cnt) && cnt == ADPCM_NPIECES && !strcmp(name, ADPCM_SAMPLE_NAME)
          && inf.frames == ADPCM_SAMPLE_FRAMES && inf.root == 60u && inf.flags == (SMP_LOOP | SMP_RELEASE),
          "after a boot: its settings, name and pieces as the editor packed them");
    {
        adpcm_t z = {0, 0}, lp = {inf.at_loop.pred, inf.at_loop.step}, rl = {inf.at_release.pred, inf.at_release.step};
        CHECK(sample_hash_from(ADPCM_SAMPLE_NUM, 0, z, inf.frames, &seams) == ADPCM_SAMPLE_HASH,
              "the whole sample, read piece by piece, decodes as the editor's decoder did");
        CHECK(sample_hash_from(ADPCM_SAMPLE_NUM, inf.loop_start, lp, inf.frames, &seams) == ADPCM_SAMPLE_LOOP_HASH,
              "from loop start (frame %u) with its stored state, the same values as the editor's", inf.loop_start);
        CHECK(sample_hash_from(ADPCM_SAMPLE_NUM, inf.release, rl, inf.frames, &seams) == ADPCM_SAMPLE_REL_HASH,
              "from the release point (frame %u) with its stored state, the same values", inf.release);
    }
    CHECK(!seams, "every piece's stored state is the decoder's state where the piece starts (%u seams differ)", seams);
}

int main(void)
{
    sample_t old = {1, 9000u, 1u, 2u, {10, 12}};
    sample_t other = {1, 9000u, 2u, 2u, {14, 16}};
    sample_t same = {1, 9000u, 3u, 2u, {10, 12}};
    api_tests();
    claim_tests();
    editor_piece_tests();
    cut_tests("a replacement in other slots", &old, &other);
    cut_tests("a replacement in its own slots", &old, &same);
    printf("samplestore: %d of %d checks failed\n", fails, checks);
    return fails != 0;
}
