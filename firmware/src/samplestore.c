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
 *   the audio: 4-bit IMA ADPCM, two frames a byte, the low nibble first, at half the FM-1's rate (SMP_HALF: a quarter,
 *     D-1623).
 * The record's name is the sample's name, in every piece.
 *
 * Writing a sample (the link, later): smp_begin(number, count) gives the write a new uid; smp_put writes each piece into
 * the slot the editor chose (a slot holding a patch or another sample's piece is refused; a piece of the same sample is
 * replaced); smp_end checks that the new pieces make a whole sample and erases the old write's pieces. A cut part-way
 * leaves pieces that make no whole sample: the boot's smp_scan(1) erases them, and never touches a patch. Replacing a
 * sample in its own slots loses it on a cut (its old pieces are overwritten one by one).
 * smp_scan builds the per-slot tables. Needs slotstore.c before it (sl_head, sl_put, sl_erase, sl_sector_addr, sl_sec,
 * sl_buf, st_read, smp_mask, bank_mask, bank_slots), engine.c (eng_sample_set) and SMP_XIP. Host test:
 * tools/samplestore_test.sh. */

#ifndef SMP_XIP
#define SMP_XIP(off) fm1_xip_ptr(off)            /* the flash's read window (D-1605) */
#endif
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
#define SMP_HALF 4u                      /* stored at half the usual rate, a quarter of the FM-1's (D-1623) */
#define SMP_FLAGS 7u                     /* the flags this firmware knows: a sample with any other is refused (D-1623) */
typedef struct {
    uint32_t frames;                     /* the sample's frames (two per audio byte; the last byte may hold one) */
    uint32_t start, loop_start, loop_end, release;   /* frames from the first */
    uint8_t root;                        /* the MIDI note it plays at its own speed */
    uint8_t flags;                       /* SMP_LOOP, SMP_RELEASE, SMP_HALF */
    uint8_t rsv0[2];
    smp_state_t at_start, at_loop, at_release;   /* the decoder state at start, loop start and release */
    uint32_t rsv1[3];
} smp_info_t;
_Static_assert(sizeof(smp_info_t) == 48u, "sample info");

#define SMP_AUDIO0 (M1_PATCH_MAX - sizeof(smp_piece_t) - sizeof(smp_info_t))   /* piece 0's audio bytes at most */
#define SMP_AUDIO (M1_PATCH_MAX - sizeof(smp_piece_t))                          /* any other piece's */

/* The store's tables (D-1620): which sample each slot's piece belongs to and its index, and which pieces belong to the
 * write that stands (smp_live). A piece's uid is read from flash when needed. The engine finds piece k through
 * smp_xip_piece, from the audio interrupt: every change here leaves the entries of other samples as they were, at every
 * step (no table is cleared and filled again). */
static uint8_t smp_slot_num[M1_SLOTS];           /* each slot's piece: its sample's number, SMP_NONE: no piece */
static uint8_t smp_slot_idx[M1_SLOTS] ENG_POOL;  /* its index */
static uint64_t smp_live;                        /* bit s: slot s holds a piece of the whole write that stands */
static uint32_t smp_next_uid = 1u;               /* the uid the next write takes */
static uint8_t smp_w_num, smp_w_count;           /* the write in progress (smp_begin): its number and pieces, 0: none */
static uint32_t smp_w_uid;

/* slot s's piece header as stored, unchecked (the scan checked the record); 0 = read */
static int smp_hdr(uint32_t s, smp_piece_t *p)
{
    if (s >= M1_SLOTS || sl_sec[s] == SL_NONE)
        return -1;
    return st_read(sl_sector_addr(sl_sec[s]) + SL_PAYLOAD, (uint8_t *)p, sizeof *p) ? -1 : 0;
}

/* slot s's piece's write (its uid), 0: none */
static uint32_t smp_uid(uint32_t s)
{
    smp_piece_t p;
    return smp_slot_num[s] == SMP_NONE || smp_hdr(s, &p) ? 0u : p.uid;
}

/* a piece header that fits a record of len bytes: a number, an index below the count, the decoder's step in range, the
 * audio bytes the record holds, and every piece but the last full */
static int smp_piece_ok(const smp_piece_t *p, uint32_t len)
{
    uint32_t need = (uint32_t)sizeof *p + (p->index == 0u ? (uint32_t)sizeof(smp_info_t) : 0u) + p->nbytes;
    return p->num < 1u || p->num > SMP_MAX || !p->count || p->index >= p->count || p->at.step > 88u || need != len
        || (p->index + 1u < p->count && p->nbytes != (p->index ? SMP_AUDIO : SMP_AUDIO0)) ? -1 : 0;
}

/* slot s's piece header (its data's CRC checked; the data stay in sl_buf); 0 = a valid piece. Every piece but the last
 * holds as much audio as a piece can (the engine finds a frame's piece by arithmetic) */
static int smp_piece_head(uint32_t s, smp_piece_t *p)
{
    sl_hdr_t h;
    uint32_t i;
    if (s >= M1_SLOTS || !(smp_mask >> s & 1u) || sl_head(s, &h, 1) || h.len < sizeof *p)
        return -1;
    for (i = 0; i < sizeof *p; i++)
        ((uint8_t *)p)[i] = sl_buf[i];
    return smp_piece_ok(p, h.len);
}

/* sample n's settings as piece 0 of the write `uid` holds them, checked against its frames; 0 = ok */
static int smp_info_of(uint32_t n, uint32_t uid, smp_info_t *inf, uint32_t *bytes)
{
    smp_piece_t p;
    uint32_t s, total = 0;
    int got = 0;
    for (s = 0; s < M1_SLOTS; s++) {
        if (smp_slot_num[s] != n || smp_hdr(s, &p) || p.uid != uid)
            continue;
        total += p.nbytes;
        if (p.index == 0u) {
            if (st_read(sl_sector_addr(sl_sec[s]) + SL_PAYLOAD + sizeof p, (uint8_t *)inf, sizeof *inf))
                return -1;
            got = 1;
        }
    }
    if (!got || inf->frames < 1u || inf->frames > 2u * total || inf->frames + 1u < 2u * total
        || inf->start >= inf->frames || inf->loop_start < inf->start || inf->loop_end <= inf->loop_start
        || inf->loop_end > inf->frames || inf->release > inf->frames || inf->root > 127u || (inf->flags & ~SMP_FLAGS)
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
        if (smp_slot_num[s] != n || smp_hdr(s, &p) || p.uid != uid)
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
    if (count)
        *count = c;
    return 1;
}

/* the tables from the bank's pieces: for each number the newest whole write stands. gc != 0 (the boot, after pt_claim)
 * also checks every piece's record and erases every piece that belongs to no whole write that stands (a cut write, or an
 * old one a cut left behind). Each slot's entry is written once, with its final value */
static void smp_scan(int gc)
{
    smp_piece_t p;
    uint32_t s, n, u, best[SMP_MAX + 1u];
    uint64_t live = 0;
    for (s = 0; s < M1_SLOTS; s++) {
        uint32_t num = SMP_NONE;
        if ((smp_mask >> s & 1u) && (gc ? !smp_piece_head(s, &p) : !smp_hdr(s, &p))) {
            num = p.num;
            smp_slot_idx[s] = p.index;
            if (p.uid >= smp_next_uid)
                smp_next_uid = p.uid + 1u;
        }
        smp_slot_num[s] = (uint8_t)num;
    }
    for (n = 0; n <= SMP_MAX; n++)
        best[n] = 0;
    for (s = 0; s < M1_SLOTS; s++) {                    /* each write seen: the newest whole one of its number stands */
        n = smp_slot_num[s];
        if (n != SMP_NONE && (u = smp_uid(s)) > best[n] && smp_whole(n, u, 0))
            best[n] = u;
    }
    for (s = 0; s < M1_SLOTS; s++)
        if ((n = smp_slot_num[s]) != SMP_NONE && best[n] && smp_uid(s) == best[n])
            live |= (uint64_t)1 << s;
    smp_live = live;
    if (!gc)
        return;
    for (s = 0; s < M1_SLOTS; s++) {
        fm1_wdt_feed();
        if ((smp_mask >> s & 1u) && !(live >> s & 1u)) {
            (void)sl_erase(s);
            smp_slot_num[s] = SMP_NONE;
        }
    }
}

/* FACTORY RESET (main.c defaults_now, before sl_clear_all erases every piece): no sample, no write in progress, and the
 * engine plays none (D-1606) */
static void smp_reset(void)
{
    uint32_t s;
    smp_live = 0;
    smp_w_num = 0;
    for (s = 0; s < M1_SLOTS; s++)
        smp_slot_num[s] = SMP_NONE;
    for (s = 1; s <= SMP_MAX; s++)
        (void)eng_sample_set(s, 0, 0, 0u);
}

/* the slot that holds piece k of sample n's write that stands, SMP_NONE: none */
static uint32_t smp_piece_slot(uint32_t n, uint32_t k)
{
    uint32_t s;
    for (s = 0; s < M1_SLOTS; s++)
        if ((smp_live >> s & 1u) && smp_slot_num[s] == n && smp_slot_idx[s] == k)
            return s;
    return SMP_NONE;
}

/* sample n (1 .. SMP_MAX) is stored whole */
static int smp_have(uint32_t n) { return n >= 1u && n <= SMP_MAX && smp_piece_slot(n, 0u) != SMP_NONE; }

/* the pieces of sample n's write that stands */
static uint32_t smp_count(uint32_t n)
{
    uint32_t s, c = 0;
    for (s = 0; s < M1_SLOTS; s++)
        if ((smp_live >> s & 1u) && smp_slot_num[s] == n)
            c++;
    return c;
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
    if (s == SMP_NONE || smp_info_of(n, smp_uid(s), inf, 0) || sl_head(s, &h, 0))
        return -1;
    if (name) {
        for (i = 0; i < M1_NAME; i++)
            name[i] = h.name[i];
        name[M1_NAME] = 0;
    }
    if (count)
        *count = smp_count(n);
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
 * does not belong to the write. A slot that held a piece of the write that stands holds none of it from here (the caller
 * stopped the engine reading it first). 0 = ok */
static int smp_put(uint32_t s, const char *name, uint8_t *p, uint32_t len)
{
    smp_piece_t h;
    uint32_t i;
    if (!smp_w_num || s >= bank_slots || (bank_mask >> s & 1u) || len < sizeof h)
        return -1;
    if ((smp_mask >> s & 1u) && smp_slot_num[s] != smp_w_num)
        return -1;
    for (i = 0; i < sizeof h; i++)
        ((uint8_t *)&h)[i] = p[i];
    if (h.num != smp_w_num || h.count != smp_w_count || smp_piece_ok(&h, len))
        return -1;
    h.uid = smp_w_uid;
    for (i = 0; i < sizeof h; i++)
        p[i] = ((const uint8_t *)&h)[i];
    smp_live &= ~((uint64_t)1 << s);
    if (sl_put(s, SL_MAGIC_SMP, name, p, len, 0, 0u))
        return -1;                               /* (the slot's old record is untouched: smp_scan gives it back) */
    smp_slot_idx[s] = h.index;
    smp_slot_num[s] = h.num;
    return 0;
}

/* the write in progress ends: when its pieces make a whole sample it stands and the older write's pieces go (the caller
 * stopped the engine reading them first); 0 = it stands. Otherwise its pieces stay until smp_delete or the next boot */
static int smp_end(void)
{
    uint32_t n = smp_w_num, uid = smp_w_uid, s;
    int rc = -1;
    smp_w_num = 0;
    if (!n)
        return -1;
    if (smp_whole(n, uid, 0)) {
        for (s = 0; s < M1_SLOTS; s++)
            if (smp_slot_num[s] == n && smp_uid(s) != uid) {
                smp_live &= ~((uint64_t)1 << s);
                if (!sl_erase(s))
                    smp_slot_num[s] = SMP_NONE;
            }
        rc = 0;
    }
    smp_scan(0);
    return rc;
}

/* sample n deleted: every piece of it, whole or not; its slots are empty patch slots again (the caller stopped the
 * engine reading them first). 0 = ok */
static int smp_delete(uint32_t n)
{
    uint32_t s;
    int rc = 0;
    if (n < 1u || n > SMP_MAX)
        return -1;
    for (s = 0; s < M1_SLOTS; s++)
        if (smp_slot_num[s] == n) {
            smp_live &= ~((uint64_t)1 << s);
            if (sl_erase(s))
                rc = -1;
            else
                smp_slot_num[s] = SMP_NONE;
        }
    smp_scan(0);
    return rc;
}

/* piece k of sample n's write that stands, its record data in place (the engine's ENG_SMP_PIECE, from the audio
 * interrupt), 0: none */
static const uint8_t *smp_xip_piece(uint32_t n, uint32_t k)
{
    uint32_t s = smp_piece_slot(n, k);
    return s == SMP_NONE || sl_sec[s] == SL_NONE ? 0 : SMP_XIP(sl_sector_addr(sl_sec[s]) + SL_PAYLOAD);
}
