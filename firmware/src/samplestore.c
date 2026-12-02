/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 Jadens-arc */
/* Stored samples (docs/ledger/samples.md, D-1600 .. D-1606): at most SMP_MAX recordings kept on the FM-1 outside the
 * patches, shared by every patch. A sample takes whole slots of the bank: each slot it takes holds one piece as a bank
 * record with the magic "M1SM" (slotstore.c SL_MAGIC_SMP, smp_mask) under that slot's id. The pieces of one sample need
 * not be in neighbouring slots: each says its sample's number, its index and the sample's piece count.
 *
 * A piece's data (the record's data, from the sector's offset 256):
 *   smp_piece_t (16 bytes): number 1..SMP_MAX, index, count, the ADPCM decoder state for its first audio byte (each
 *     piece decodes on its own, D-1602), its audio bytes, and the write's uid (every piece of one write has the same);
 *   piece 0 only: smp_info_t (48 bytes): the sample's settings (D-1603) and the decoder state at start, loop start and
 *     release;
 *   the audio: 4-bit IMA ADPCM, two frames a byte, the low nibble first, at half the FM-1's rate.
 * The record's name is the sample's name, in every piece.
 *
 * Writing a sample (the link, later): smp_begin(number, count) gives the write a new uid; smp_put writes each piece into
 * the slot the editor chose (a slot holding a patch or another sample's piece is refused; a piece of the same sample is
 * replaced); smp_end checks that the new pieces make a whole sample and erases the old write's pieces. A cut part-way
 * leaves pieces that make no whole sample: the boot's smp_scan(1) erases them, and never touches a patch. Replacing a
 * sample in its own slots loses it on a cut (its old pieces are overwritten one by one).
 * smp_scan builds smp_tab (each sample's uid, count and whether it is whole) and the per-slot table. Needs slotstore.c
 * before it (sl_head, sl_put, sl_erase, sl_sector_addr, sl_buf, smp_mask, bank_mask, bank_slots). Host test:
 * tools/samplestore_test.sh. */

#define SMP_MAX 8u                       /* stored samples, numbered 1 .. SMP_MAX (D-1600) */
#define SMP_NONE 0xFFu

typedef struct {
    int16_t pred;                        /* the decoder's predictor */
    uint8_t step;                        /* its step index, 0 .. 88 */
    uint8_t rsv;
} smp_state_t;

typedef struct {
    uint8_t num, index, count;           /* the sample's number, this piece's index, the sample's pieces */
    uint8_t rsv0;
    smp_state_t at;                      /* the decoder state for this piece's first audio byte */
    uint16_t nbytes;                     /* this piece's audio bytes */
    uint16_t rsv1;
    uint32_t uid;                        /* the write's: the same in every piece of one write */
} smp_piece_t;
_Static_assert(sizeof(smp_piece_t) == 16u, "sample piece header");

#define SMP_LOOP 1u                      /* smp_info_t flags: the loop is on */
#define SMP_RELEASE 2u                   /* the release is on */
typedef struct {
    uint32_t frames;                     /* the sample's frames (two per audio byte; the last byte may hold one) */
    uint32_t start, loop_start, loop_end, release;   /* frames from the first */
    uint8_t root;                        /* the MIDI note it plays at its own speed */
    uint8_t flags;                       /* SMP_LOOP, SMP_RELEASE */
    uint8_t rsv0[2];
    smp_state_t at_start, at_loop, at_release;   /* the decoder state at start, loop start and release */
    uint32_t rsv1[3];
} smp_info_t;
_Static_assert(sizeof(smp_info_t) == 48u, "sample info");

#define SMP_AUDIO0 (M1_PATCH_MAX - sizeof(smp_piece_t) - sizeof(smp_info_t))   /* piece 0's audio bytes at most */
#define SMP_AUDIO (M1_PATCH_MAX - sizeof(smp_piece_t))                          /* any other piece's */

typedef struct {
    uint32_t uid;                        /* the whole write that stands (0: none) */
    uint8_t count;                       /* its pieces */
} smp_tab_t;

static smp_tab_t smp_tab[SMP_MAX + 1u];          /* by number; [0] unused */
static uint8_t smp_slot_num[M1_SLOTS];           /* each slot's piece: its sample's number, SMP_NONE: no piece */
static uint8_t smp_slot_idx[M1_SLOTS];           /* its index */
static uint32_t smp_slot_uid[M1_SLOTS] ENG_POOL; /* its write's uid */
static uint32_t smp_next_uid = 1u;               /* the uid the next write takes */
static uint8_t smp_w_num, smp_w_count;           /* the write in progress (smp_begin): its number and pieces, 0: none */
static uint32_t smp_w_uid;

/* slot s's piece header (its data's CRC checked; the data stay in sl_buf); 0 = a valid piece */
static int smp_piece_head(uint32_t s, smp_piece_t *p)
{
    sl_hdr_t h;
    uint32_t i, need;
    if (s >= M1_SLOTS || !(smp_mask >> s & 1u) || sl_head(s, &h, 1) || h.len < sizeof *p)
        return -1;
    for (i = 0; i < sizeof *p; i++)
        ((uint8_t *)p)[i] = sl_buf[i];
    need = (uint32_t)sizeof *p + (p->index == 0u ? (uint32_t)sizeof(smp_info_t) : 0u) + p->nbytes;
    if (p->num < 1u || p->num > SMP_MAX || !p->count || p->index >= p->count || p->at.step > 88u || need != h.len)
        return -1;
    return 0;
}

/* sample n's settings as piece 0 of the write `uid` holds them, checked against its frames; 0 = ok */
static int smp_info_of(uint32_t n, uint32_t uid, smp_info_t *inf, uint32_t *bytes)
{
    smp_piece_t p;
    uint32_t s, i, total = 0;
    int got = 0;
    for (s = 0; s < M1_SLOTS; s++) {
        if (smp_slot_num[s] != n || smp_slot_uid[s] != uid)
            continue;
        if (smp_piece_head(s, &p))
            return -1;
        total += p.nbytes;
        if (p.index == 0u) {
            for (i = 0; i < sizeof *inf; i++)
                ((uint8_t *)inf)[i] = sl_buf[sizeof p + i];
            got = 1;
        }
    }
    if (!got || inf->frames < 1u || inf->frames > 2u * total || inf->frames + 1u < 2u * total
        || inf->start >= inf->frames || inf->loop_start < inf->start || inf->loop_end <= inf->loop_start
        || inf->loop_end > inf->frames || inf->release > inf->frames || inf->root > 127u
        || inf->at_start.step > 88u || inf->at_loop.step > 88u || inf->at_release.step > 88u)
        return -1;
    if (bytes)
        *bytes = total;
    return 0;
}

/* write `uid` of sample n is whole: count pieces, each index once, every piece saying the same count, and its settings
 * valid */
static int smp_whole(uint32_t n, uint32_t uid, uint32_t *count)
{
    uint64_t seen = 0;
    uint32_t s, c = 0, k = 0;
    smp_piece_t p;
    smp_info_t inf;
    for (s = 0; s < M1_SLOTS; s++) {
        if (smp_slot_num[s] != n || smp_slot_uid[s] != uid || smp_piece_head(s, &p))
            continue;
        if (c && p.count != c)
            return 0;
        c = p.count;
        if (seen >> p.index & 1u)
            return 0;
        seen |= (uint64_t)1 << p.index;
        k++;
    }
    if (!c || k != c || smp_info_of(n, uid, &inf, 0))
        return 0;
    *count = c;
    return 1;
}

/* the table from the bank's pieces: for each number the newest whole write. gc != 0 (the boot, after pt_claim) also
 * erases every piece that belongs to no whole write that stands (a cut write, or an old one a cut left behind) */
static void smp_scan(int gc)
{
    smp_piece_t p;
    uint32_t s, n, c;
    for (n = 0; n <= SMP_MAX; n++)
        smp_tab[n].uid = smp_tab[n].count = 0;
    for (s = 0; s < M1_SLOTS; s++) {
        smp_slot_num[s] = SMP_NONE;
        smp_slot_uid[s] = 0;
        if (!(smp_mask >> s & 1u) || smp_piece_head(s, &p))
            continue;
        smp_slot_num[s] = p.num;
        smp_slot_idx[s] = p.index;
        smp_slot_uid[s] = p.uid;
        if (p.uid >= smp_next_uid)
            smp_next_uid = p.uid + 1u;
    }
    for (s = 0; s < M1_SLOTS; s++) {                    /* each write seen: the newest whole one of its number stands */
        n = smp_slot_num[s];
        if (n == SMP_NONE || smp_slot_uid[s] <= smp_tab[n].uid || !smp_whole(n, smp_slot_uid[s], &c))
            continue;
        smp_tab[n].uid = smp_slot_uid[s];
        smp_tab[n].count = (uint8_t)c;
    }
    if (!gc)
        return;
    for (s = 0; s < M1_SLOTS; s++) {
        fm1_wdt_feed();
        if (!(smp_mask >> s & 1u))
            continue;
        n = smp_slot_num[s];
        if (n == SMP_NONE || smp_slot_uid[s] != smp_tab[n].uid) {
            (void)sl_erase(s);
            smp_slot_num[s] = SMP_NONE;
        }
    }
}

/* sample n (1 .. SMP_MAX) is stored whole */
static int smp_have(uint32_t n) { return n >= 1u && n <= SMP_MAX && smp_tab[n].uid != 0u; }

/* the slot that holds piece k of sample n, SMP_NONE: none */
static uint32_t smp_piece_slot(uint32_t n, uint32_t k)
{
    uint32_t s;
    if (!smp_have(n))
        return SMP_NONE;
    for (s = 0; s < M1_SLOTS; s++)
        if (smp_slot_num[s] == n && smp_slot_uid[s] == smp_tab[n].uid && smp_slot_idx[s] == k)
            return s;
    return SMP_NONE;
}

/* the flash offset of piece k's data (its smp_piece_t; the read window reads it in place, D-1605); 0 = none */
static uint32_t smp_piece_addr(uint32_t n, uint32_t k)
{
    uint32_t s = smp_piece_slot(n, k);
    if (s == SMP_NONE || sl_sec[s] == SL_NONE)
        return 0;
    return sl_sector_addr(sl_sec[s]) + SL_PAYLOAD;
}

/* sample n's settings and name (M1_NAME + 1 bytes, may be 0), its pieces; 0 = ok */
static int smp_get(uint32_t n, smp_info_t *inf, char *name, uint32_t *count)
{
    sl_hdr_t h;
    uint32_t s = smp_piece_slot(n, 0u), i;
    if (s == SMP_NONE || smp_info_of(n, smp_tab[n].uid, inf, 0) || sl_head(s, &h, 0))
        return -1;
    if (name) {
        for (i = 0; i < M1_NAME; i++)
            name[i] = h.name[i];
        name[M1_NAME] = 0;
    }
    if (count)
        *count = smp_tab[n].count;
    return 0;
}

/* a write of sample n in count pieces begins; 0 = ok */
static int smp_begin(uint32_t n, uint32_t count)
{
    if (n < 1u || n > SMP_MAX || count < 1u || count > bank_slots)
        return -1;
    smp_w_num = (uint8_t)n;
    smp_w_count = (uint8_t)count;
    smp_w_uid = smp_next_uid++;
    return 0;
}

/* one piece of the write in progress into slot s: p (len bytes, not sl_buf) starts with its smp_piece_t, whose uid this
 * sets. Refused: no write begun, a slot past the bank's, a slot holding a patch or another sample's piece, a piece that
 * does not belong to the write. 0 = ok */
static int smp_put(uint32_t s, const char *name, uint8_t *p, uint32_t len)
{
    smp_piece_t h;
    uint32_t i, need;
    if (!smp_w_num || s >= bank_slots || (bank_mask >> s & 1u) || len < sizeof h)
        return -1;
    if ((smp_mask >> s & 1u) && smp_slot_num[s] != smp_w_num)
        return -1;
    for (i = 0; i < sizeof h; i++)
        ((uint8_t *)&h)[i] = p[i];
    need = (uint32_t)sizeof h + (h.index == 0u ? (uint32_t)sizeof(smp_info_t) : 0u) + h.nbytes;
    if (h.num != smp_w_num || h.count != smp_w_count || h.index >= h.count || h.at.step > 88u || need != len)
        return -1;
    h.uid = smp_w_uid;
    for (i = 0; i < sizeof h; i++)
        p[i] = ((const uint8_t *)&h)[i];
    if (sl_put(s, SL_MAGIC_SMP, name, p, len, 0, 0u))
        return -1;
    smp_slot_num[s] = h.num;
    smp_slot_idx[s] = h.index;
    smp_slot_uid[s] = h.uid;
    return 0;
}

/* the write in progress ends: when its pieces make a whole sample it stands and the older write's pieces go; 0 = it
 * stands. Otherwise its pieces stay until smp_delete or the next boot */
static int smp_end(void)
{
    uint32_t n = smp_w_num, uid = smp_w_uid, c, s;
    int rc = -1;
    smp_w_num = 0;
    if (!n)
        return -1;
    if (smp_whole(n, uid, &c)) {
        for (s = 0; s < M1_SLOTS; s++)
            if (smp_slot_num[s] == n && smp_slot_uid[s] != uid && !sl_erase(s))
                smp_slot_num[s] = SMP_NONE;
        rc = 0;
    }
    smp_scan(0);
    return rc;
}

/* sample n deleted: every piece of it, whole or not; its slots are empty patch slots again. 0 = ok */
static int smp_delete(uint32_t n)
{
    uint32_t s;
    int rc = 0;
    if (n < 1u || n > SMP_MAX)
        return -1;
    for (s = 0; s < M1_SLOTS; s++)
        if (smp_slot_num[s] == n && sl_erase(s))
            rc = -1;
    smp_scan(0);
    return rc;
}
