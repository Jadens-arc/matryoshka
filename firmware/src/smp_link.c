/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 Jadens-arc */
/* Stored samples over the editor's link (docs/ledger/samples.md D-1614; web/src/sample-link.ts the other end) and the
 * engine's table of them (D-1613). proto.c hands the commands here (M1_SAMPLES):
 *   SMP_PUT  0x08  num u8, index u8, count u8, slot u8, name[20]: the piece CHUNK uploaded into m1_up (its record data,
 *                  D-1609) into slot `slot`. Index 0 begins the write; index count - 1 ends it: the new sample stands
 *                  and the old write's pieces go. -> ACK (seq: index, aux: num). S_USED: the slot holds a patch or another
 *                  sample's piece; S_RANGE: no whole upload, a piece out of order, piece 0 with a flag this firmware does
 *                  not know (D-1623: nothing is written, the old sample plays on), or the last piece leaves no whole
 *                  sample (the write is dropped and the old sample, where still whole, plays again); S_FLASH: no flash the
 *                  firmware knows, or the write failed.
 *   SMP_DEL  0x09  num u8: every piece of sample num erased; its slots are empty patch slots again. -> ACK (seq: num)
 *   SMP_INFO 0x0A  num u8 -> SMP (0x6D): num, whole u8, count u8, root u8, flags u8, name[20], frames, start, loop start,
 *                  loop end, release (u32 each), then the slot of each piece in index order (whole 0: count 0, no slots)
 *   SMP_GET  0x0B  num u8, index u8, offset u16 -> SMP_DATA (0x6E): num, index, offset u16, total u16, then up to 256 bytes
 *                  of the piece's record data from offset (total 0: no such piece): the bytes SMP_PUT stored, but the
 *                  write's uid in bytes 12..15, which smp_put stamped over the editor's 0 (D-1609)
 * The engine reads the pieces in place through the flash's read window (SMP_XIP, D-1605). Before a write or a delete
 * changes a sector of the sample that stands, its table entry is cleared (eng_sample_set with no pieces), so the audio
 * never reads a sector being erased; after, smp_engine sets it again from the store. Needs proto.c (m1_up, m1_up_total, m1_up_got, m1_ack,
 * m1_reply, the S_ codes), engine.c (eng_sample_set), slotstore.c, samplestore.c. Host test: tools/samplestore_test.sh. */

enum { C_SMP_PUT = 0x08, C_SMP_DEL = 0x09, C_SMP_INFO = 0x0A, C_SMP_GET = 0x0B, R_SMP = 0x6D, R_SMP_DATA = 0x6E };
#define SMP_INFO_LEN 45u                         /* SMP's bytes before the slots */
#define SMP_DATA_MAX 256u                        /* SMP_DATA's record bytes at most */

/* sample n's entry in the engine's table from the store: piece 0 in place and the piece count (the engine finds the
 * others through smp_xip_piece), or none */
static void smp_engine(uint32_t n)
{
    const uint8_t *p0 = smp_xip_piece(n, 0u);
    uint32_t s = smp_piece_slot(n, 0u), len0 = 0, c = smp_count(n);
    sl_hdr_t h;
    if (!p0 || s == SMP_NONE || sl_head(s, &h, 0))
        c = 0;
    else
        len0 = h.len;
    (void)eng_sample_set(n, &p0, &len0, c);
}

/* every sample to the engine (the boot, after smp_scan) */
static void smp_to_engine(void)
{
    uint32_t n;
    for (n = 1; n <= SMP_MAX; n++)
        smp_engine(n);
}

static void smp_put32(uint8_t *p, uint32_t v)
{
    p[0] = (uint8_t)v;
    p[1] = (uint8_t)(v >> 8);
    p[2] = (uint8_t)(v >> 16);
    p[3] = (uint8_t)(v >> 24);
}

/* SMP_PUT's status for the piece of the write in progress (see the top). The engine stops reading sample num only
 * before its sectors change: before a piece goes into a slot that holds one of its pieces, and before the last piece's
 * write erases the old pieces. Every other answer leaves the sample that stands playing (D-1614) */
static uint32_t smp_cmd_put(const uint8_t *d, uint32_t len)
{
    uint32_t num = d[0], index = d[1], count = d[2], slot = d[3], i;
    char name[M1_NAME];
    if (len < 4u + M1_NAME || !m1_up_total || m1_up_got != m1_up_total || num < 1u || num > SMP_MAX || !count
        || index >= count || slot >= bank_slots
        || (index == 0u && (m1_up[sizeof(smp_piece_t) + 21u] & ~SMP_FLAGS)))   /* (smp_info_t flags, D-1623) */
        return S_RANGE;
    if (!m1_flash_ok())
        return S_FLASH;
    for (i = 0; i < M1_NAME; i++)
        name[i] = d[4u + i] >= 32u && d[4u + i] < 127u ? (char)d[4u + i] : 0;
    if ((bank_mask >> slot & 1u) || ((smp_mask >> slot & 1u) && smp_slot_num[slot] != num))
        return S_USED;
    if (index == 0u) {
        if (smp_begin(num, count))
            return S_RANGE;
    } else if (smp_w_num != num || smp_w_count != count) {
        return S_RANGE;
    }
    if (smp_live >> slot & 1u)
        (void)eng_sample_set(num, 0, 0, 0u);    /* (the Sampler stops reading it before the slot's sector changes) */
    if (smp_put(slot, name, m1_up, m1_up_total)) {
        smp_w_num = 0;                           /* (the write is dropped: the old sample, where whole, plays again) */
        smp_scan(0);
        smp_engine(num);
        return S_FLASH;
    }
    if (index + 1u < count)
        return S_OK;
    (void)eng_sample_set(num, 0, 0, 0u);        /* (before the old pieces are erased) */
    i = smp_end() ? S_RANGE : S_OK;
    smp_engine(num);
    return i;
}

static void m1_smp_cmd(uint32_t cmd, const uint8_t *d, uint32_t len)
{
    switch (cmd) {
    case C_SMP_PUT:
        m1_ack(C_SMP_PUT, len > 1u ? d[1] : 0u, smp_cmd_put(d, len), len ? d[0] : 0u);
        break;
    case C_SMP_DEL: {
        uint32_t num = len ? d[0] : 0u;
        if (num < 1u || num > SMP_MAX) {
            m1_ack(C_SMP_DEL, num, S_RANGE, 0);
            break;
        }
        if (!m1_flash_ok()) {
            m1_ack(C_SMP_DEL, num, S_FLASH, 0);
            break;
        }
        if (smp_w_num == num)
            smp_w_num = 0;
        (void)eng_sample_set(num, 0, 0, 0u);
        m1_ack(C_SMP_DEL, num, smp_delete(num) ? S_FLASH : S_OK, 0);
        smp_engine(num);                         /* (a delete that failed part-way: whatever is still whole) */
        break;
    }
    case C_SMP_INFO: {
        uint8_t p[SMP_INFO_LEN + M1_SLOTS];
        smp_info_t inf;
        char name[M1_NAME + 1];
        uint32_t num = len ? d[0] : 0u, cnt = 0, k, i;
        for (i = 0; i < sizeof p; i++)
            p[i] = 0;
        p[0] = (uint8_t)num;
        if (num >= 1u && num <= SMP_MAX && !smp_get(num, &inf, name, &cnt)) {
            p[1] = 1;
            p[2] = (uint8_t)cnt;
            p[3] = inf.root;
            p[4] = inf.flags;
            for (i = 0; i < M1_NAME; i++)
                p[5u + i] = (uint8_t)name[i];
            smp_put32(p + 25, inf.frames);
            smp_put32(p + 29, inf.start);
            smp_put32(p + 33, inf.loop_start);
            smp_put32(p + 37, inf.loop_end);
            smp_put32(p + 41, inf.release);
            for (k = 0; k < cnt; k++)
                p[SMP_INFO_LEN + k] = (uint8_t)smp_piece_slot(num, k);
        }
        m1_reply_long(R_SMP, p, SMP_INFO_LEN + (p[1] ? cnt : 0u));
        break;
    }
    case C_SMP_GET: {
        uint8_t p[6u + SMP_DATA_MAX];
        sl_hdr_t h;
        uint32_t num = len > 0u ? d[0] : 0u, k = len > 1u ? d[1] : 0u, off = len > 3u ? (uint32_t)d[2] | (uint32_t)d[3] << 8 : 0u;
        uint32_t s = smp_piece_slot(num, k), n = 0, total = 0;
        if (s != SMP_NONE && !sl_head(s, &h, 0)) {
            total = h.len;
            n = off < total ? (total - off < SMP_DATA_MAX ? total - off : SMP_DATA_MAX) : 0u;
            if (n && st_read(sl_sector_addr(sl_sec[s]) + SL_PAYLOAD + off, p + 6, n))
                n = total = 0;
        }
        p[0] = (uint8_t)num;
        p[1] = (uint8_t)k;
        p[2] = (uint8_t)off;
        p[3] = (uint8_t)(off >> 8);
        p[4] = (uint8_t)total;
        p[5] = (uint8_t)(total >> 8);
        m1_reply_long(R_SMP_DATA, p, 6u + n);
        break;
    }
    }
}
