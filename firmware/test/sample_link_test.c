/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 Jadens-arc */
/* The stored samples' link commands (firmware/src/smp_link.c, D-1614) on the host: the editor's packed pieces
 * (adpcm_cases.h, web/scripts/adpcm-vectors.ts) uploaded as CHUNK would leave them in m1_up and stored with SMP_PUT,
 * listed with SMP_INFO, read back with SMP_GET, deleted with SMP_DEL; refusals; and the engine's table (eng_sample_set,
 * D-1613) cleared while a write or a delete touches the sample's sectors and set again after. tools/sample_link_test.sh. */
#include <stdint.h>
#include <stdio.h>
#include <string.h>
static const uint8_t *smp_xip_piece(uint32_t n, uint32_t k);
#define ENG_SMP_PIECE(num, k) smp_xip_piece(num, k)   /* (as modular.c: the engine finds the pieces in the store) */
#include "../src/engine.c"
#include "adpcm_cases.h"

#define M1_NAME 20u
#define M1_SLOTS 64u
#define M1_PATCH_MAX 3840u
static uint32_t bank_slots = M1_SLOTS;
static uint8_t m1_up[M1_PATCH_MAX];
static uint32_t m1_up_got, m1_up_total;
enum { S_OK, S_RANGE, S_CRC, S_LOAD, S_FLASH, S_CMD, S_NONE, S_FULL, S_MISSING, S_USED, S_BANK };

#define FLASH_LO 0x97000u
#define FLASH_HI 0xE0000u
static uint8_t flash[FLASH_HI];
static int flash_ok = 1, erased_live;
static int m1_flash_ok(void) { return flash_ok; }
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
    /* (the engine must not hold a sample whose sector this erases: smp_link.c clears its entry first) */
    uint32_t n, k;
    for (n = 1; n <= ENG_SMP_MAX; n++)
        for (k = 0; eng_smp[n - 1u].p0 && k < eng_smp[n - 1u].n; k++) {
            const uint8_t *a = k ? smp_xip_piece(n, k) : eng_smp[n - 1u].p0;
            if (a >= flash + off && a < flash + off + 0x1000u) {
                printf("FAIL  sector 0x%x erased while the engine reads sample %u from it\n", (unsigned)off, (unsigned)n);
                erased_live = 1;
            }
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
    for (i = 0; i < n; i++)
        flash[off + i] &= s[i];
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

/* what the commands answered */
static uint32_t ack_cmd, ack_seq, ack_status, ack_aux;
static uint8_t reply[1024];
static uint32_t reply_cmd, reply_len;
static void m1_ack(uint32_t cmd, uint32_t seq, uint32_t status, uint32_t aux)
{
    ack_cmd = cmd;
    ack_seq = seq;
    ack_status = status;
    ack_aux = aux;
}
static void m1_reply_long(uint32_t cmd, const uint8_t *p, uint32_t n)
{
    reply_cmd = cmd;
    reply_len = n;
    memcpy(reply, p, n);
}

#include "../src/slotstore.c"
#include "../src/patstore.c"
#define SMP_XIP(off) ((const uint8_t *)flash + (off))
#include "../src/samplestore.c"
#include "../src/smp_link.c"

/* the engine plays sample n: it has piece 0 and the piece count */
static int eng_has(uint32_t n) { return eng_smp[n - 1u].p0 != 0; }

static int fails, checks;
#define CHECK(c, ...) do { checks++; if (!(c)) { fails++; printf("FAIL  "); printf(__VA_ARGS__); printf("\n"); } } while (0)

static void boot(void)
{
    sl_next = 0;
    sl_layout(0);
    pt_on = 0;
    pt_scanned = 0;
    pt_seq = pt_nextid = 0;
    memset(pt_tail, 0, sizeof pt_tail);
    smp_w_num = 0;
    smp_next_uid = 1u;
    memset(eng_smp, 0, sizeof eng_smp);
    sl_scan();
    pt_claim();
    if (pt_on)
        pt_scan();
    smp_scan(1);
    smp_to_engine();
}

/* flags OR-ed into piece 0's settings as uploaded (smp_info_t flags: 4 half rate, D-1623; 8 one no firmware knows yet) */
static uint8_t put_or;

/* piece k of the editor's sample uploaded (as CHUNK leaves it), then SMP_PUT into `slot` as sample num; the ACK's status */
static uint32_t put(uint32_t num, uint32_t k, uint32_t count, uint32_t slot)
{
    uint8_t d[4 + M1_NAME] = {0};
    memcpy(m1_up, adpcm_pieces[k], adpcm_piece_len[k]);
    if (k == 0u)
        m1_up[16 + 21] |= put_or;
    m1_up[0] = (uint8_t)num;                     /* (the editor packs each piece with the sample's number) */
    m1_up_total = m1_up_got = adpcm_piece_len[k];
    d[0] = (uint8_t)num;
    d[1] = (uint8_t)k;
    d[2] = (uint8_t)count;
    d[3] = (uint8_t)slot;
    memcpy(d + 4, ADPCM_SAMPLE_NAME, strlen(ADPCM_SAMPLE_NAME));
    m1_smp_cmd(C_SMP_PUT, d, sizeof d);
    CHECK(ack_cmd == C_SMP_PUT && ack_seq == k && ack_aux == num, "SMP_PUT is acknowledged with its index and number");
    return ack_status;
}

static uint32_t send_all(uint32_t num, const uint32_t *slots)
{
    uint32_t k, st = S_OK;
    for (k = 0; k < ADPCM_NPIECES && st == S_OK; k++)
        st = put(num, k, ADPCM_NPIECES, slots[k]);
    return st;
}

static void info(uint32_t num)
{
    uint8_t d[1] = {(uint8_t)num};
    m1_smp_cmd(C_SMP_INFO, d, 1);
}

static uint32_t u32(const uint8_t *p) { return (uint32_t)p[0] | (uint32_t)p[1] << 8 | (uint32_t)p[2] << 16 | (uint32_t)p[3] << 24; }

/* piece k of sample num read back with SMP_GET, 256 bytes a frame: every byte as uploaded (put: the editor's piece with
 * num in byte 0, put_or in piece 0's flags) but the write's uid in bytes 12..15, which the editor sends as 0 and the FM-1
 * stamps (samplestore.c smp_put, D-1609): nonzero, the uid of the write the piece is from. The only bytes that differ */
static int read_back(uint32_t num, uint32_t k)
{
    uint8_t got[M1_PATCH_MAX], want[M1_PATCH_MAX], d[4];
    uint32_t off = 0, total = 0, uid;
    do {
        d[0] = (uint8_t)num;
        d[1] = (uint8_t)k;
        d[2] = (uint8_t)off;
        d[3] = (uint8_t)(off >> 8);
        m1_smp_cmd(C_SMP_GET, d, 4);
        if (reply_cmd != R_SMP_DATA || reply_len < 6u || reply[0] != num || reply[1] != k || ((uint32_t)reply[2] | (uint32_t)reply[3] << 8) != off)
            return 0;
        total = (uint32_t)reply[4] | (uint32_t)reply[5] << 8;
        if (!total || reply_len - 6u > SMP_DATA_MAX)
            return 0;
        memcpy(got + off, reply + 6, reply_len - 6u);
        off += reply_len - 6u;
    } while (off < total);
    memcpy(want, adpcm_pieces[k], adpcm_piece_len[k]);
    if (k == 0u)
        want[16 + 21] |= put_or;
    if (want[12] | want[13] | want[14] | want[15])
        return 0;
    uid = smp_uid(smp_piece_slot(num, k));
    want[0] = (uint8_t)num;
    want[12] = (uint8_t)uid;
    want[13] = (uint8_t)(uid >> 8);
    want[14] = (uint8_t)(uid >> 16);
    want[15] = (uint8_t)(uid >> 24);
    return uid && total == adpcm_piece_len[k] && !memcmp(got, want, total);
}

int main(void)
{
    static const uint32_t slots_a[] = {5, 9, 33, 34}, slots_b[] = {20, 21, 22, 23};
    uint8_t d[4];
    uint32_t k;
    memset(flash, 0xFF, sizeof flash);
    boot();
    CHECK(ADPCM_NPIECES >= 2u && ADPCM_NPIECES <= 4u, "the editor's vector sample has 2 to 4 pieces (%u)", ADPCM_NPIECES);
    CHECK(!sl_write(7, "A PATCH", (const uint8_t *)"\xA1\x40patch bytes", 13), "a patch in slot 7");

    /* a write: silent while it goes, set when it ends */
    CHECK(put(3, 0, ADPCM_NPIECES, slots_a[0]) == S_OK, "SMP_PUT piece 0 of sample 3 into slot 5");
    CHECK(!eng_has(3), "while the write goes, the engine has no sample 3");
    for (k = 1; k < ADPCM_NPIECES; k++)
        CHECK(put(3, k, ADPCM_NPIECES, slots_a[k]) == S_OK, "SMP_PUT piece %u", k);
    CHECK(eng_has(3) && eng_smp[2].n == ADPCM_NPIECES, "after the last piece the engine plays sample 3 (%u pieces)", eng_smp[2].n);
    CHECK(eng_smp[2].p0 == flash + smp_piece_addr(3, 0), "the engine reads piece 0 in place");
    for (k = 1; k < ADPCM_NPIECES; k++)
        CHECK(smp_xip_piece(3, k) == flash + smp_piece_addr(3, k), "and finds piece %u in place through the store", k);
    CHECK(!smp_xip_piece(3, ADPCM_NPIECES) && !smp_xip_piece(4, 0), "and no piece the sample has not");

    info(3);
    CHECK(reply_cmd == R_SMP && reply_len == SMP_INFO_LEN + ADPCM_NPIECES && reply[0] == 3 && reply[1] == 1 && reply[2] == ADPCM_NPIECES,
          "SMP_INFO: whole, %u pieces", ADPCM_NPIECES);
    CHECK(reply[3] == 60 && reply[4] == 3 && !memcmp(reply + 5, ADPCM_SAMPLE_NAME, strlen(ADPCM_SAMPLE_NAME)) && u32(reply + 25) == ADPCM_SAMPLE_FRAMES,
          "SMP_INFO: root, flags, name and frames");
    for (k = 0; k < ADPCM_NPIECES; k++)
        CHECK(reply[SMP_INFO_LEN + k] == slots_a[k], "SMP_INFO: piece %u in slot %u", k, slots_a[k]);
    info(4);
    CHECK(reply_len == SMP_INFO_LEN && reply[0] == 4 && reply[1] == 0, "SMP_INFO of an empty number: not whole, no slots");
    for (k = 0; k < ADPCM_NPIECES; k++)
        CHECK(read_back(3, k), "SMP_GET gives piece %u back as the editor sent it", k);
    d[0] = 3; d[1] = 9; d[2] = d[3] = 0;
    m1_smp_cmd(C_SMP_GET, d, 4);
    CHECK(reply_cmd == R_SMP_DATA && (reply[4] | reply[5] << 8) == 0 && reply_len == 6u, "SMP_GET of a piece it has not: total 0");

    /* refusals */
    CHECK(put(4, 0, ADPCM_NPIECES, 7) == S_USED, "a piece over a patch: S_USED");
    CHECK(put(4, 0, ADPCM_NPIECES, slots_a[1]) == S_USED, "a piece over another sample's piece: S_USED");
    CHECK(eng_has(3), "sample 3 still plays");
    CHECK(put(3, 0, ADPCM_NPIECES, 7) == S_USED && eng_has(3), "sample 3 again over the patch: S_USED, and the old one plays on");
    CHECK(put(3, 0, ADPCM_NPIECES, 40) == S_OK && eng_has(3), "a new write of sample 3 into free slots: the old one plays on");
    CHECK(put(3, 1, ADPCM_NPIECES, 7) == S_USED && eng_has(3), "its next piece over the patch: S_USED, the old one plays on");
    flash_ok = 0;
    CHECK(put(3, 0, ADPCM_NPIECES, 41) == S_FLASH && eng_has(3), "no flash the firmware knows: S_FLASH, nothing written");
    d[0] = 3;
    m1_smp_cmd(C_SMP_DEL, d, 1);
    CHECK(ack_status == S_FLASH && eng_has(3) && smp_have(3), "SMP_DEL with no flash: S_FLASH, the sample stays");
    flash_ok = 1;
    boot();
    CHECK(eng_has(3) && !(smp_mask >> 40 & 1u), "the dropped write's piece goes at the next boot; sample 3 plays");
    CHECK(put(5, 1, ADPCM_NPIECES, 40) == S_RANGE, "a piece with no write begun: S_RANGE");
    CHECK(put(9, 0, ADPCM_NPIECES, 40) == S_RANGE, "sample number 9: S_RANGE");
    m1_up_got = 0;
    {
        uint8_t q[4 + M1_NAME] = {5, 0, 1, 40};
        m1_up_total = 10;
        m1_smp_cmd(C_SMP_PUT, q, sizeof q);
        CHECK(ack_status == S_RANGE, "SMP_PUT with no whole upload: S_RANGE");
    }
    CHECK(sl_write(5, "OVER", (const uint8_t *)"\xA1\x40x", 3) != 0, "a patch write over a piece stays refused (D-1606)");

    /* a replacement into other slots: the old pieces go, the new sample plays */
    CHECK(send_all(3, slots_b) == S_OK, "sample 3 again, into slots 20..");
    CHECK(eng_has(3) && smp_piece_slot(3, 0) == slots_b[0] && !(smp_mask >> slots_a[0] & 1u),
          "the new one plays from slots 20..; slot 5 is free");
    /* a write cut short (the editor lost the link): the old sample plays again after the next boot */
    CHECK(put(3, 0, ADPCM_NPIECES, slots_a[0]) == S_OK && eng_has(3), "a third write begins in other slots: the old one plays on");
    boot();
    CHECK(eng_has(3) && smp_piece_slot(3, 0) == slots_b[0] && !(smp_mask >> slots_a[0] & 1u),
          "it never ended: at the next boot the stray piece goes and the last whole sample plays");

    /* delete */
    d[0] = 3;
    m1_smp_cmd(C_SMP_DEL, d, 1);
    CHECK(ack_cmd == C_SMP_DEL && ack_seq == 3 && ack_status == S_OK && !eng_has(3) && !smp_have(3) && !smp_mask,
          "SMP_DEL: the engine and the store have no sample 3, its slots are free");
    CHECK(bank_mask == (1ull << 7), "the patch in slot 7 is untouched");
    d[0] = 0;
    m1_smp_cmd(C_SMP_DEL, d, 1);
    CHECK(ack_status == S_RANGE, "SMP_DEL of number 0: S_RANGE");
    CHECK(!erased_live, "no sector was erased while the engine read from it");

    /* a half-rate sample (D-1623): stored, listed with its flag, read back as sent; a flag this firmware does not know is
     * refused at piece 0 with nothing written, and the sample that stands plays on */
    put_or = 4;
    CHECK(send_all(6, slots_b) == S_OK && eng_has(6), "a half-rate sample 6 stored; the engine plays it");
    info(6);
    CHECK(reply_cmd == R_SMP && reply[1] == 1 && reply[4] == 7, "SMP_INFO: the half-rate flag beside the loop and the release");
    for (k = 0; k < ADPCM_NPIECES; k++)
        CHECK(read_back(6, k), "SMP_GET gives the half-rate sample's piece %u back as sent", k);
    put_or = 8;
    CHECK(put(6, 0, ADPCM_NPIECES, 40) == S_RANGE && eng_has(6) && !(smp_mask >> 40 & 1u) && smp_w_num == 0,
          "piece 0 with an unknown flag (8): S_RANGE, nothing written, no write begun, sample 6 plays on");
    put_or = 0;
    d[0] = 6;
    m1_smp_cmd(C_SMP_DEL, d, 1);
    CHECK(ack_status == S_OK && !smp_mask && !eng_has(6), "sample 6 deleted");
    CHECK(!erased_live, "no sector was erased while the engine read from it (the half-rate sample)");

    /* FACTORY RESET (main.c defaults_now): sl_clear_all, then smp_reset. Nothing stale is left: a later SMP_DEL of the
     * old number erases nothing, and the engine plays nothing */
    CHECK(send_all(2, slots_a) == S_OK && eng_has(2), "sample 2 stored");
    smp_reset();
    sl_clear_all();
    CHECK(!eng_has(2) && !smp_have(2) && !smp_mask && !smp_live, "after FACTORY RESET: no sample in the engine or the store");
    CHECK(!sl_write(slots_a[0], "FACTORY 1", (const uint8_t *)"\xA1\x40" "factory", 9) && !sl_write(slots_a[1], "FACTORY 2", (const uint8_t *)"\xA1\x40" "factory", 9),
          "factory patches into the slots the sample had");
    d[0] = 2;
    m1_smp_cmd(C_SMP_DEL, d, 1);
    CHECK(ack_status == S_OK && (bank_mask >> slots_a[0] & 1u) && (bank_mask >> slots_a[1] & 1u),
          "SMP_DEL 2 after the reset leaves the factory patches alone");
    info(2);
    CHECK(reply[1] == 0, "SMP_INFO 2 after the reset: no sample");
    CHECK(!erased_live, "no sector was erased while the engine read from it (after the reset)");
    printf("sample link: %d of %d checks failed\n", fails, checks);
    return fails != 0;
}
