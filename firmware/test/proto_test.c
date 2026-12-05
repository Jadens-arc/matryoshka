/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 morgulbrut */
/* Host test of proto.c: feeds the frames produced by web/scripts/golden.ts (a patch upload and a parameter change,
 * NAME.syx = concatenated F0..F7 messages) and checks that the engine then renders bit-exactly what it renders
 * after eng_load of the same patch plus eng_set_param.
 *   proto_test NAME.m1p NAME.syx MODULE PARAM VALUE_Q16 ATT_MODULE ATT_INPUT ATT_Q16 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef PROTO_TEST_EXTERNAL_ENGINE
#include "../src/engine.h"
#include "../src/defs.h"           /* (tempo_glo.h's METER_N / METER_DEFAULT, #1011; engine.c brings it otherwise) */
#else
#include "../src/engine.c"
#endif

static int applied, stored;
static int slot_writes, slot_erases;
static uint32_t last_slot, last_len;
static char last_name[32];
static uint8_t last_data[3072];
static uint8_t replies[128][1024];                             /* (PATS answers one frame per stored pattern, the factory's too) */
static uint32_t reply_len[128], nreplies;
static int m1_apply(const uint8_t *p, uint32_t n)
{
    applied++;
    return eng_load(p, n);
}
static int m1_store(const uint8_t *p, uint32_t n)
{
    (void)p;
    (void)n;
    stored++;
    return 0;
}
static int m1_device_settings(const uint8_t *p, uint32_t n, uint8_t *out) { (void)p; (void)n; out[0]=6; return 1; }
static uint8_t pal_got[64];                                      /* palette.c m1_palette's stand-in: the last PALETTE payload */
static uint32_t pal_got_n, pal_calls;                            /* (its ops: firmware/test/palette_test.c) */
static void m1_palette(const uint8_t *d, uint32_t len)
{
    uint32_t i;
    pal_calls++;
    pal_got_n = len;
    for (i = 0; i < len && i < sizeof pal_got; i++)
        pal_got[i] = d[i];
}
static uint8_t meq_bytes[4];                                    /* main.c m1_master_eq's stand-in: what the link set */
static int m1_master_eq(const uint8_t *p, uint32_t n, uint8_t *out)
{
    uint32_t i;
    out[0] = n && n != 4u ? 1u : 0u;
    for (i = 0; n == 4u && i < 4u; i++)
        meq_bytes[i] = p[i];
    for (i = 0; i < 4u; i++)
        out[1u + i] = meq_bytes[i];
    return 5;
}
static int m1_flash_ok(void) { return 1; }
static void m1_ui_changed(void) {}
static void m1_ui_rows(void) {}
static uint32_t live_begins, live_ends, live_dev;
static char live_name[17];
static void m1_preset_live(uint32_t dev, int begin, const char *name)
{
    live_dev = dev;
    snprintf(live_name, sizeof live_name, "%s", name);
    if (begin) live_begins++; else live_ends++;
}
static uint32_t pload_calls, pload_dev, pload_key, pload_rc;
static char pload_name[17];
static uint32_t m1_preset_load(uint32_t dev, uint32_t key, const char *name)
{
    pload_calls++;
    pload_dev = dev;
    pload_key = key;
    snprintf(pload_name, sizeof pload_name, "%s", name);
    return pload_rc;
}
static int transport_calls;
static void m1_transport(int run) { (void)run; transport_calls++; }
static uint32_t focus_calls, focus_dev, focus_page;
static void m1_focus(uint32_t dev, uint32_t pg) { focus_calls++; focus_dev = dev; focus_page = pg; }
static uint32_t live_calls, live_paused_arg;
static void m1_live(uint32_t paused) { live_paused_arg = paused; live_calls++; }
static int m1_slot_write(uint32_t slot, const char *name, const uint8_t *p, uint32_t len)
{
    slot_writes++;
    last_slot = slot;
    last_len = len;
    strncpy(last_name, name, sizeof last_name - 1);
    memcpy(last_data, p, len);
    return 0;
}
static int m1_slot_erase(uint32_t slot)
{
    slot_erases++;
    last_slot = slot;
    return 0;
}
static int m1_slot_info(uint32_t slot, char *name, uint32_t *len)
{
    if (slot != 5u)
        return 0;
    strcpy(name, last_name);
    *len = last_len;
    return 1;
}
#ifndef PROTO_TEST_PATLINK                                    /* (patlink_test.c brings main.c's SLOT_GET, slot_get.h) */
static uint8_t slot_bytes[300];                       /* (SLOT_GET: slot 5's binary, 300 bytes: two chunks) */
static uint32_t slot_backs;                           /* (m1_slot_back calls) */
static const uint8_t *m1_slot_get(uint32_t slot, uint32_t mode, uint32_t off, uint32_t *len)
{
    (void)off;
    *len = slot == 5u && mode <= 1u ? sizeof slot_bytes : 0xFFFFu;
    return slot == 5u && mode <= 1u ? slot_bytes : 0;
}
static void m1_slot_back(void) { slot_backs++; }
#else
static const uint8_t *m1_slot_get(uint32_t slot, uint32_t mode, uint32_t off, uint32_t *len);
static void m1_slot_back(void);
#endif
static uint32_t m1_diag(uint32_t page, uint8_t *out)   /* two pages of 32, 7 */
{
    uint32_t i, n = page == 0u ? 32u : page == 1u ? 7u : 0u;
    for (i = 0; i < n; i++)
        out[i] = (uint8_t)(page * 32u + i);
    return n;
}
/* the presets (#195): a RAM store of up to 4 */
static struct { uint32_t st, n; char name[17]; int32_t v[176]; uint8_t used; } pst[4];
static uint32_t m1_presets(uint32_t k, uint32_t *structure, char *name, uint32_t *n)
{
    uint32_t i, c = 0;
    for (i = 0; i < 4u; i++)
        if (pst[i].used) {
            if (c == k && structure) {
                *structure = pst[i].st;
                strcpy(name, pst[i].name);
                *n = pst[i].n;
            }
            c++;
        }
    return c;
}
static int pst_find(uint32_t st, const char *name)
{
    int i;
    for (i = 0; i < 4; i++)
        if (pst[i].used && pst[i].st == st && !strncmp(pst[i].name, name, 16))
            return i;
    return -1;
}
static int m1_preset_get(uint32_t structure, const char *name, int32_t *vals, uint32_t *n)
{
    int i = pst_find(structure, name);
    if (i < 0)
        return -1;
    *n = pst[i].n;
    memcpy(vals, pst[i].v, 4u * pst[i].n);
    return 0;
}
static int m1_preset_put(uint32_t structure, const char *name, const int32_t *vals, uint32_t n)
{
    int i = pst_find(structure, name);
    if (i < 0)
        for (i = 0; i < 4 && pst[i].used; i++)
            ;
    if (i >= 4)
        return -2;
    pst[i].used = 1;
    pst[i].st = structure;
    pst[i].n = n;
    strncpy(pst[i].name, name, 16);
    pst[i].name[16] = 0;
    memcpy(pst[i].v, vals, 4u * n);
    return 0;
}
static int m1_preset_del(uint32_t structure, const char *name)
{
    int i = pst_find(structure, name);
    if (i < 0)
        return -1;
    pst[i].used = 0;
    return 0;
}
/* the v2 records (1.34, feature bit 40): one in RAM; a v1 one reads as a v2 payload without sections */
static struct { uint32_t st, nw; char name[17]; int32_t b[352]; uint8_t used; } p2s;
static int32_t p2_out[353];
static uint32_t m1_preset_flags(void) { return 0; }
static int m1_preset_get2(uint32_t structure, const char *name, const int32_t **body, uint32_t *nw)
{
    int i;
    if (p2s.used && p2s.st == structure && !strncmp(p2s.name, name, 16)) {
        *body = p2s.b;
        *nw = p2s.nw;
        return 0;
    }
    if ((i = pst_find(structure, name)) < 0)
        return -1;
    p2_out[0] = (int32_t)(pst[i].n | 2u << 24);
    memcpy(p2_out + 1, pst[i].v, 4u * pst[i].n);
    *body = p2_out;
    *nw = pst[i].n + 1u;
    return 0;
}
static int m1_preset_put2(uint32_t structure, const char *name, const int32_t *body, uint32_t nw)
{
    if (!nw || nw > 352u || ((uint32_t)body[0] >> 24) != 2u)
        return -3;
    p2s.used = 1;
    p2s.st = structure;
    p2s.nw = nw;
    strncpy(p2s.name, name, 16);
    p2s.name[16] = 0;
    memcpy(p2s.b, body, 4u * nw);
    return 0;
}
static void m1_send(const uint8_t *f, uint32_t n)
{
    if (nreplies >= sizeof reply_len / sizeof reply_len[0])
        abort();
    memcpy(replies[nreplies], f, n);
    reply_len[nreplies++] = n;
}
static int midi_out_on = 1;                                   /* MENU > MIDI OUT (INFO's flag bit 2) */
static int m1_midi_out(void) { return midi_out_on; }
static int editor_ignore_on;                                   /* GLO > SYSTEM > EDITOR at IGNORE (INFO's flag bit 3, #702) */
static int m1_editor_ignore(void) { return editor_ignore_on; }
#include "../src/sandbox_msg.h"
static sb_page_t sb_got;                                      /* the last SANDBOX page */
static int sb_calls;
static void m1_sandbox(const sb_page_t *s) { sb_got = *s; sb_calls++; }
/* the device test mode (#291): the last key / turn, a screen of two texts, a peak */
static int test_key_id = -1, test_key_down, test_turn_enc = -1, test_turn_clicks;
static int m1_test_key(uint32_t id, int down)
{
    if (id >= 41u)
        return -1;
    test_key_id = (int)id;
    test_key_down = down;
    return 0;
}
static int m1_test_turn(uint32_t enc, int32_t clicks)
{
    if (enc >= 7u)
        return -1;
    test_turn_enc = (int)enc;
    test_turn_clicks = clicks;
    return 0;
}
static uint32_t m1_test_screen(uint32_t k, uint8_t *out)
{
    static const char *const T[2] = {"OCT 0", "BROWSER PLAYS"};
    uint32_t i;
    if (k == 0xFFu) {
        out[0] = 2;
        out[1] = 0;
        out[2] = 1;
        out[3] = 0x08;                                  /* (the buttons, #368: LFO's jack up, and bit 8) */
        out[4] = 0x01;
        return 5;
    }
    if (k >= 2u)
        return 0;
    out[0] = (uint8_t)(10u + k);
    out[1] = (uint8_t)(20u * k);
    out[2] = 60;
    out[3] = 11;
    for (i = 0; T[k][i]; i++)
        out[5u + i] = (uint8_t)T[k][i];
    out[4] = (uint8_t)i;
    return 5u + i;
}
static uint32_t m1_test_peak(void) { return 1234u | 1u << 16 | 1u << 17; }
#include "../src/tempo_glo.h"
#include "../src/pad_map.h"
static uint32_t fm1_ms = 1000u;                                /* (the clock proto.c's PADS keeps the settings by: tempo_glo.h gt_changed) */
static int tempo_calls;
static void m1_tempo(uint32_t patch, uint32_t bpm, uint32_t meter)   /* (main.c's) */
{
    tempo_calls++;
    gt_set(patch, bpm, 1000u);
    if (meter < METER_N)
        gt_set_meter(meter, 1000u);
}
static int arms_calls;
static eng_mset_t arms_last;                                  /* (what the link carried, before the engine keeps the patch's) */
static void m1_arms(eng_mset_t mask) { arms_calls++; arms_last = mask; eng_arm_mask(mask); }   /* (main.c's, #191) */
#ifndef PROTO_TEST_PATLINK                                    /* the pattern store (#901): none here; patlink_test.c brings the
                                                              * glue (patlink.c) and a store in RAM itself */
static void m1_pat_load(void) {}
static uint64_t m1_pat_clean(void) { return 0; }
static int m1_pat_spill(uint32_t from) { (void)from; return 0; }
static int m1_pat_back(uint32_t mod) { (void)mod; return 0; }
static void m1_pat_info(uint8_t *p) { p[1] = 64; p[2] = p[3] = p[4] = p[5] = 0; }
static uint32_t m1_pat_list(uint32_t after, uint8_t *e) { (void)after; (void)e; return 0; }
static const uint8_t *m1_pat_get(uint32_t id, uint32_t *len) { (void)id; (void)len; return 0; }
static uint32_t m1_pat_put(uint32_t *id, const char *name, const uint8_t *p, uint32_t len) { (void)id; (void)name; (void)p; (void)len; return 4u; }
static uint32_t m1_pat_del(uint32_t id, uint32_t force, uint32_t *count) { (void)id; (void)force; (void)count; return 8u; }
#else
static void m1_pat_load(void);
static uint64_t m1_pat_clean(void);
static int m1_pat_spill(uint32_t from);
static int m1_pat_back(uint32_t mod);
static void m1_pat_info(uint8_t *p);
static uint32_t m1_pat_list(uint32_t after, uint8_t *e);
static const uint8_t *m1_pat_get(uint32_t id, uint32_t *len);
static uint32_t m1_pat_put(uint32_t *id, const char *name, const uint8_t *p, uint32_t len);
static uint32_t m1_pat_del(uint32_t id, uint32_t force, uint32_t *count);
#endif
static int patch_full_calls;
static void m1_patch_full(void) { patch_full_calls++; }        /* (main.c's, #1199) */
static const char *m1_patch_name(void) { return "TEST"; }      /* (main.c's) */
/* the factory region (#915): proto.c calls these; without PROTO_TEST_FACTORY stand-ins after proto.c keep what the frames
 * carried, with it patlink_test.c and preset_pattern_test.c bring factory.c over RAM themselves (factory_test.c tests it) */
static uint32_t m1_fact_info(uint8_t *out);
static uint32_t m1_fact_begin(void);
static uint32_t m1_fact_write(uint32_t s, uint32_t off, const uint8_t *p, uint32_t n);
static int m1_fact_sum(uint32_t s, uint32_t *crc);
static int m1_fact_read(uint32_t off, uint8_t *p, uint32_t n);
static uint32_t m1_fact_commit(const uint8_t *h);
/* the font area (#602): stand-ins after proto.c keep what the frames carried (font_area_test.c tests font_area.c) */
static void m1_font_info(uint8_t *p);
static uint32_t m1_font_begin(void);
static uint32_t m1_font_write(uint32_t s, uint32_t off, const uint8_t *p, uint32_t n);
static int m1_font_sum(uint32_t s, uint32_t *crc);
static uint32_t m1_font_commit(const uint8_t *h);
/* the effect definitions (#1546, main.c / drawer.c): stand-ins after proto.c keep what the frames carried (patstore_test.c
 * tests the store) */
static uint32_t m1_fx_count(void);
static uint32_t m1_fx_entry(uint32_t k, uint8_t *out);
static uint32_t m1_fx_put(uint32_t structure, uint32_t total, uint32_t off, const uint8_t *p, uint32_t n);
static uint32_t m1_fx_del(uint32_t structure, uint32_t force);
static const uint8_t *m1_fx_get(uint32_t structure, uint32_t *len);
#include "../src/proto.c"
#ifndef PROTO_TEST_FACTORY
static uint32_t fact_begins, fact_sector, fact_off, fact_n, fact_commits;
static uint8_t fact_data[256], fact_hdr[64];
static uint32_t m1_fact_info(uint8_t *out) { uint32_t i; for (i = 0; i < 26u; i++) out[i] = (uint8_t)(i * 3u); return 26u; }
static uint32_t m1_fact_begin(void) { fact_begins++; return S_OK; }
static uint32_t m1_fact_write(uint32_t s, uint32_t off, const uint8_t *p, uint32_t n)
{
    fact_sector = s;
    fact_off = off;
    fact_n = n;
    memcpy(fact_data, p, n > 256u ? 256u : n);
    return n > 256u ? S_RANGE : S_OK;
}
static int m1_fact_sum(uint32_t s, uint32_t *crc) { *crc = 0xBEEFu ^ s; return s < 18u ? 0 : -1; }
static int m1_fact_read(uint32_t off, uint8_t *p, uint32_t n) { uint32_t i; for (i = 0; i < n; i++) p[i] = (uint8_t)(off + i); return off < 0x12000u ? 0 : -1; }
static uint32_t m1_fact_commit(const uint8_t *h) { fact_commits++; memcpy(fact_hdr, h, 64); return h[0] == 'M' ? S_OK : S_CRC; }
#endif
static uint32_t font_begins, font_sector, font_off, font_n, font_commits;
static uint8_t font_data[256], font_hdr[64];
static void m1_font_info(uint8_t *p) { p[0] = 3u; p[1] = 0x78u; p[2] = 0x56u; p[3] = 0x34u; p[4] = 0x12u; }
static uint32_t m1_font_begin(void) { font_begins++; return S_OK; }
static uint32_t m1_font_write(uint32_t s, uint32_t off, const uint8_t *p, uint32_t n)
{
    font_sector = s;
    font_off = off;
    font_n = n;
    memcpy(font_data, p, n > 256u ? 256u : n);
    return n > 256u ? S_RANGE : S_OK;
}
static int m1_font_sum(uint32_t s, uint32_t *crc) { *crc = 0xCAFEu ^ s; return s < 10u ? 0 : -1; }
static uint32_t m1_font_commit(const uint8_t *h) { font_commits++; memcpy(font_hdr, h, 64); return h[0] == 'M' ? S_OK : S_CRC; }
static uint32_t fx_count = 3u, fx_gone = 0xFFFFu;             /* (fx_gone: the entry that vanished under the list) */
static uint32_t fx_puts, fx_put_st, fx_put_total, fx_put_off, fx_put_n, fx_put_rc = S_OK, fx_dels, fx_del_st, fx_del_force;
static uint8_t fx_put_data[256], fx_rec[600];
static uint32_t m1_fx_count(void) { return fx_count; }
static uint32_t m1_fx_entry(uint32_t k, uint8_t *out)       /* (entry 0 built in, the rest stored) */
{
    uint32_t s = 0x10203040u + k, id = k ? 100u + k : 0u, len = 30u + k, i;
    if (k >= fx_count || k == fx_gone)
        return 0;
    out[0] = (uint8_t)s, out[1] = (uint8_t)(s >> 8), out[2] = (uint8_t)(s >> 16), out[3] = (uint8_t)(s >> 24);
    out[4] = (uint8_t)id, out[5] = (uint8_t)(id >> 8), out[6] = (uint8_t)len, out[7] = (uint8_t)(len >> 8);
    out[8] = k ? 2u : 1u;
    for (i = 0; i < 16u; i++)
        out[9u + i] = (uint8_t)(i < 5u ? "EFFCT"[i] + k : i == 15u ? 'Z' : 0u);
    return 25u;
}
static uint32_t m1_fx_put(uint32_t structure, uint32_t total, uint32_t off, const uint8_t *p, uint32_t n)
{
    fx_puts++;
    fx_put_st = structure;
    fx_put_total = total;
    fx_put_off = off;
    fx_put_n = n;
    memcpy(fx_put_data, p, n > 256u ? 256u : n);
    return n > 256u ? S_RANGE : fx_put_rc;
}
static uint32_t m1_fx_del(uint32_t structure, uint32_t force) { fx_dels++; fx_del_st = structure; fx_del_force = force; return force ? S_OK : S_USED; }
static const uint8_t *m1_fx_get(uint32_t structure, uint32_t *len)   /* (one definition of 600 bytes, structure 0x55AA1234) */
{
    uint32_t i;
    if (structure != 0x55AA1234u)
        return 0;
    for (i = 0; i < sizeof fx_rec; i++)
        fx_rec[i] = (uint8_t)(i * 7u + 3u);
    *len = sizeof fx_rec;
    return fx_rec;
}

/* the offset of the device pages section (its count byte) in the current patch, 0 if the patch has none */
static uint32_t m1_devices_at(void)
{
    uint32_t at = m1_sec_at(ENG_SEC_DEVICES);
    return (m1_cur[6] & 32u) && at < m1_cur_len ? at : 0;
}

#ifndef PROTO_TEST_EXTERNAL_ENGINE

static uint8_t *slurp(const char *path, long *n)
{
    FILE *f = fopen(path, "rb");
    uint8_t *b;
    if (!f) {
        perror(path);
        exit(2);
    }
    fseek(f, 0, SEEK_END);
    *n = ftell(f);
    fseek(f, 0, SEEK_SET);
    b = malloc((size_t)*n + 1);
    if (fread(b, 1, (size_t)*n, f) != (size_t)*n)
        exit(2);
    fclose(f);
    return b;
}

static void run(int32_t *l, int32_t *r)
{
    eng_note_on(60, 65536, 1);
    eng_render(l, r, 128 * 40);
}

#define CHECK(c) do { if (!(c)) { fprintf(stderr, "FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

/* proto_test --old OLD.m1p NEW.m1p ... (tools/old_format.sh): binaries of an older patch format (an earlier release's
 * encoder) against today's firmware. Each must pass m1_valid; m1_set_current must upgrade it (eng_upgrade) into a valid
 * binary of today's format that renders bit-identically to the older binary loaded as it is, and whose Drum map row names
 * read the same; NEW (today's encoding of the same patch, "-" none) shows whether the upgrade writes what the encoder
 * writes (a kit changed since the older release differs, so that is counted, not checked). */
static int old_format(int n, char **argv)
{
    static int32_t a_l[128 * 40], a_r[128 * 40], b_l[128 * 40], b_r[128 * 40];
    static uint8_t old[M1_PATCH_MAX];
    int k, same = 0, other = 0, kept = 0, current = 0, grown = 0, big = 0, raised = 0;
    for (k = 0; k + 1 < n; k += 2) {
        long no, nn = 0;
        uint8_t *o = slurp(argv[k], &no), *nw = strcmp(argv[k + 1], "-") ? slurp(argv[k + 1], &nn) : 0;
        uint32_t m, r;
        if (no > (long)M1_PATCH_MAX) {                        /* (a golden copy no FM-1 holds: since 1.24 the kits that ship in
                                                               * format 64 have counted copies over a slot; proto_test --grow
                                                               * skips them too) */
            printf("%s: %ld bytes, over a slot (%u): skipped\n", argv[k], no, (unsigned)M1_PATCH_MAX);
            big++;
            free(o);
            free(nw);
            continue;
        }
        if (o[1] > ENG_PATCH_VERSION) {
            fprintf(stderr, "%s: not an older format\n", argv[k]);
            return 1;
        }
        if (o[1] == ENG_PATCH_VERSION) {                      /* (BASE wrote today's format already: it only has to load) */
            CHECK(m1_valid(o, (uint32_t)no) && eng_load(o, (uint32_t)no) == 0);
            current++;
            free(o);
            free(nw);
            continue;
        }
        memcpy(old, o, (size_t)no);
        if (!m1_valid(old, (uint32_t)no)) {
            fprintf(stderr, "FAIL %s: m1_valid refuses the older binary\n", argv[k]);
            return 1;
        }
        CHECK(eng_load(old, (uint32_t)no) == 0);
        /* (the tempo clock and the idle parts' check phase run on across loads, idle_blk by design, #434: both renders
         * from 0. Without it the two renders' idle checks fall in different blocks, and a part woken from outside its group,
         * poly-feedback's shared Delay into each voice's mixer, wakes in another block: #624) */
        E.tick_acc = E.ticks = 0;
        E.idle_blk = 0;
        run(a_l, a_r);
        eng_all_notes_off();
        CHECK(m1_set_current(old, (uint32_t)no) == 0);
        {   /* (D-1041) raised on the FM-1 to today's format, as for an edit of a parameter appended since (eng_rec_grow: one
             * before format 64 takes its layout first, eng_slim): it plays the same; one that cannot be (not counted, a master
             * FX bus, no room) is left as it was */
            static uint8_t up[M1_PATCH_MAX];
            uint32_t ul = m1_cur_len;
            memcpy(up, m1_cur, ul);
            if (!eng_raise(up, &ul, sizeof up, ENG_PATCH_VERSION)) {
                CHECK(up[1] == ENG_PATCH_VERSION && m1_valid(up, ul) && eng_load(up, ul) == 0);
                E.tick_acc = E.ticks = 0;
                E.idle_blk = 0;
                run(b_l, b_r);
                eng_all_notes_off();
                if (memcmp(a_l, b_l, sizeof a_l) || memcmp(a_r, b_r, sizeof a_r)) {
                    fprintf(stderr, "FAIL %s: raised to format %u it renders differently\n", argv[k], ENG_PATCH_VERSION);
                    return 1;
                }
                raised++;
            } else
                CHECK(ul == m1_cur_len && !memcmp(up, m1_cur, ul));
        }
        if (old[1] >= ENG_COUNTED || m1_cur[1] != ENG_UPGRADED) {   /* (eng_upgrade writes ENG_UPGRADED, D-299) */
            kept++;                                           /* (too big to upgrade: it stays in its format) */
            CHECK(m1_cur_len == (uint32_t)no && !memcmp(m1_cur, old, (size_t)no));
            continue;
        }
        CHECK(m1_valid(m1_cur, m1_cur_len));
        CHECK(eng_load(m1_cur, m1_cur_len) == 0);
        E.tick_acc = E.ticks = 0;
        E.idle_blk = 0;
        run(b_l, b_r);
        eng_all_notes_off();
        if (memcmp(a_l, b_l, sizeof a_l) || memcmp(a_r, b_r, sizeof a_r)) {
            fprintf(stderr, "FAIL %s: the upgraded binary renders differently\n", argv[k]);
            return 1;
        }
        {                                                     /* every record grown to hold all its parameters (an edit on
                                                               * the FM-1 of one a counted record leaves out: m1_patch_param,
                                                               * eng_rec_grow) still plays the same; one that would not fit
                                                               * leaves the binary as it was */
            static uint8_t was[M1_PATCH_MAX];
            for (m = 0; m < m1_cur[2]; m++) {
                uint32_t at = m1_record(m), wl = m1_cur_len;
                CHECK(at);
                memcpy(was, m1_cur, m1_cur_len);
                if (eng_rec_grow(m1_cur, &m1_cur_len, M1_PATCH_MAX, m, eng_npar(&DEFS[m1_cur[at] & 0x7Fu], m1_cur[1])))
                    CHECK(m1_cur_len == wl && !memcmp(was, m1_cur, wl));
                else
                    grown++;
            }
            CHECK(m1_valid(m1_cur, m1_cur_len));
            CHECK(eng_load(m1_cur, m1_cur_len) == 0);
            E.tick_acc = E.ticks = 0;
            E.idle_blk = 0;
            run(b_l, b_r);
            eng_all_notes_off();
            if (memcmp(a_l, b_l, sizeof a_l) || memcmp(a_r, b_r, sizeof a_r)) {
                fprintf(stderr, "FAIL %s: the grown binary renders differently\n", argv[k]);
                return 1;
            }
            CHECK(m1_set_current(old, (uint32_t)no) == 0);
        }
        for (m = 0; m < old[2]; m++)
            for (r = 0; r < 8u; r++) {
                char x[32], y[32];
                int hx = eng_drum_name(old, (uint32_t)no, m, r, x), hy = eng_drum_name(m1_cur, m1_cur_len, m, r, y);
                CHECK(hx == hy && (!hx || !strcmp(x, y)));
            }
        if (nw && nn == (long)m1_cur_len && !memcmp(nw, m1_cur, (size_t)nn))
            same++;
        else if (nw) {
            other++;
            printf("upgraded %s differs from today's encoding (%ld vs %u bytes)\n", argv[k], nn, (unsigned)m1_cur_len);
        }
        free(o);
        free(nw);
    }
    printf("older format ok: %d binaries load, upgrade and render bit-identically; %d upgraded as today's encoder writes them, %d differ, %d too big to upgrade, %d already in today's format; %d records grown to all their parameters render the same; %d raised to format %u render the same; %d over a slot skipped\n",
           n / 2 - big, same, other, kept, current, grown, raised, ENG_PATCH_VERSION, big);
    return 0;
}

/* proto_test --grow NEW.m1p ... (tools/golden.sh, the counted golden kits): the FM-1's edits of its copy of a format 51
 * binary (D-1000, D-1004, D-1005). Every parameter of every module and both attenuverters of every module with parameter
 * inputs are set through m1_patch_param / m1_patch_att, as a knob, a preset or the editor's PARAM / ATT set them: a record
 * that leaves the parameter out grows (eng_rec_grow, its B bitmap too), a module with a B side whose B set leaves it out
 * gets its old A value as its B value first (eng_b_keep), a record at its matrix template is written out whole
 * (eng_rec_matrix). The edited binary must be valid and render bit-identically to the original with the same edits set
 * in the running engine (eng_set_param, eng_set_att: the B side stays where it was). An edit with no room left in the
 * binary changes neither. */
static int grow_test(int n, char **argv)
{
    static int32_t a_l[128 * 40], a_r[128 * 40], b_l[128 * 40], b_r[128 * 40];
    static uint32_t emod[2048], epar[2048];
    static int32_t eval[2048];
    int k, edits = 0, atts = 0, lost = 0, bset = 0;
    for (k = 0; k < n; k++) {
        long nb;
        uint8_t *o = slurp(argv[k], &nb);
        uint32_t m, j, ne = 0, i, was;
        /* (a kit older than counted records; or a counted twin larger than a bank slot, which the FM-1 never holds: the 808
         * and 909 Kits with their VELOCITY rows and Verona Drum 1 since #866 fit only in format 64's shorter layout, golden.ts
         * writes their counted twins anyway) */
        if (o[1] < ENG_COUNTED || (uint32_t)nb > M1_PATCH_MAX) {
            free(o);
            continue;
        }
        CHECK(m1_valid(o, (uint32_t)nb) && eng_load(o, (uint32_t)nb) == 0);
        CHECK(m1_set_current(o, (uint32_t)nb) == 0);
        bset += (o[6] & 1u) != 0u;
        for (m = 0; m < o[2]; m++) {
            uint32_t at = m1_record(m);
            const def_t *d;
            CHECK(at);
            d = &DEFS[m1_cur[at] & 0x7Fu];
            for (j = 0; j < d->npar; j++) {
                int32_t v = d->pmin[j] + (d->pmax[j] - d->pmin[j]) / 2;
                if (DEF_FIXED(m1_cur[at] & 0x7Fu, j) || eng_tempo_row(m, j))
                    continue;
                if (d->pchoice && d->pchoice[j])
                    v &= ~0xFFFF;
                was = m1_cur_len;
                m1_patch_param(m, j, v);
                at = m1_record(m);
                if (j >= eng_rec_npar(m1_cur, at) || rd32(m1_cur + at + 2u + 4u * j) != v) {
                    CHECK(m1_cur_len == was);         /* (no room: nothing changed) */
                    lost++;
                    continue;
                }
                CHECK(ne < 2048u);
                emod[ne] = m, epar[ne] = j, eval[ne++] = v;
                edits++;
            }
            if (d->cvbase >= 0)
                for (j = 0; j < 2u; j++) {
                    int32_t v = j ? -ENG_ONE / 3 : ENG_ONE / 2;
                    uint32_t b;
                    was = m1_cur_len;
                    m1_patch_att(m, j, v);
                    at = m1_record(m);
                    b = eng_rec_block(m1_cur, at);
                    if ((m1_cur[at + 1u] & ENG_REC_TEMPLATE) || m1_cur[b] != ENG_PRES_ALL) {
                        CHECK(m1_cur_len == was);
                        lost++;
                        continue;
                    }
                    CHECK(rd32(m1_cur + b + 1u + 4u * j) == v);
                    CHECK(ne < 2048u);
                    emod[ne] = m, epar[ne] = 0x100u | j, eval[ne++] = v;
                    atts++;
                }
        }
        CHECK(m1_valid(m1_cur, m1_cur_len));
        CHECK(eng_load(o, (uint32_t)nb) == 0);
        for (i = 0; i < ne; i++) {
            if (epar[i] & 0x100u)
                eng_set_att(emod[i], epar[i] & 1u, eval[i]);
            else
                eng_set_param(emod[i], epar[i], eval[i]);
        }
        E.tick_acc = E.ticks = 0;
        E.idle_blk = 0;
        run(a_l, a_r);
        eng_all_notes_off();
        CHECK(eng_load(m1_cur, m1_cur_len) == 0);
        E.tick_acc = E.ticks = 0;
        E.idle_blk = 0;
        run(b_l, b_r);
        eng_all_notes_off();
        if (memcmp(a_l, b_l, sizeof a_l) || memcmp(a_r, b_r, sizeof a_r)) {
            fprintf(stderr, "FAIL %s: the edited binary renders differently from the edits in the engine\n", argv[k]);
            return 1;
        }
        free(o);
    }
    printf("grow ok: %d counted binaries (%d with a morph B set), %d parameter and %d attenuverter edits written in place and rendering the same, %d without room\n",
           n, bset, edits, atts, lost);
    return 0;
}

/* proto_test --same A.m1p B.m1p ... (tools/golden.sh, the format 64 golden kits): B is A's patch written in format 64's
 * shorter layout (D-1025: the panel labels by their length, the cables grouped by the module they go into, only the Drum
 * map row names off their default). Both pass m1_valid and load; B's cables are A's in the order of the module they go
 * into, each module's in A's order; the panel labels and the row names read the same; the two render bit-identically.
 * And A (counted) rewritten in that layout on the FM-1 (engine.c eng_slim, for a raise, D-1041) has B's header, panel,
 * cables and row names byte for byte, and renders as A. */
static int same_test(int n, char **argv)
{
    static int32_t a_l[128 * 40], a_r[128 * 40], b_l[128 * 40], b_r[128 * 40];
    static uint32_t cf[ENG_MAX_CABLES], cfp[ENG_MAX_CABLES], ct[ENG_MAX_CABLES], ctp[ENG_MAX_CABLES];
    static uint8_t s[M1_PATCH_MAX];
    int k, grouped = 0, slimmed = 0;
    for (k = 0; k + 1 < n; k += 2) {
        long na, nb;
        uint8_t *a = slurp(argv[k], &na), *b = slurp(argv[k + 1], &nb);
        uint32_t c, m, r, j = 0, ncab, f, fp, t, tp;
        char x[32], y[32];
        if (b[1] < ENG_SLIM || !m1_valid(a, (uint32_t)na) || !m1_valid(b, (uint32_t)nb)) {
            fprintf(stderr, "FAIL %s / %s: not a valid pair of an older binary and a format %u one\n", argv[k], argv[k + 1], ENG_SLIM);
            return 1;
        }
        grouped += (b[7] & ENG_FLAG_CABLES3) != 0u;
        CHECK(eng_load(a, (uint32_t)na) == 0);
        ncab = (uint32_t)eng_ncables();
        for (c = 0; c < ncab; c++)
            eng_cable(c, &cf[c], &cfp[c], &ct[c], &ctp[c]);
        E.tick_acc = E.ticks = 0;
        E.idle_blk = 0;
        run(a_l, a_r);
        eng_all_notes_off();
        CHECK(eng_load(b, (uint32_t)nb) == 0 && (uint32_t)eng_ncables() == ncab);
        for (m = 0; m < a[2]; m++)                            /* (grouped: A's list sorted by the module it goes into, stable; */
            for (c = 0; c < ncab; c++)                        /* else A's list as it is) */
                if ((b[7] & ENG_FLAG_CABLES3) ? ct[c] == m : c == j && m == 0u) {
                    eng_cable(j++, &f, &fp, &t, &tp);
                    if (f != cf[c] || fp != cfp[c] || t != ct[c] || tp != ctp[c]) {
                        fprintf(stderr, "FAIL %s: cable %u is not %s's in the order of the module it goes into\n", argv[k + 1], (unsigned)(j - 1u), argv[k]);
                        return 1;
                    }
                }
        CHECK(j == ncab);
        E.tick_acc = E.ticks = 0;
        E.idle_blk = 0;
        run(b_l, b_r);
        eng_all_notes_off();
        if (memcmp(a_l, b_l, sizeof a_l) || memcmp(a_r, b_r, sizeof a_r)) {
            fprintf(stderr, "FAIL %s: renders differently from %s\n", argv[k + 1], argv[k]);
            return 1;
        }
        for (m = 0; m < a[2]; m++)
            for (r = 0; r < ENG_DRUM_ROWS; r++) {
                int hx = eng_drum_name(a, (uint32_t)na, m, r, x), hy = eng_drum_name(b, (uint32_t)nb, m, r, y);
                CHECK(hx == hy && !strcmp(x, y));
            }
        for (r = 0; r < ENG_PANEL_LABELS; r++) {
            uint32_t lx = eng_panel_label(a, (uint32_t)na, r, x), ly = eng_panel_label(b, (uint32_t)nb, r, y);
            CHECK(lx == ly && !strcmp(x, y));
        }
        if (a[1] >= ENG_COUNTED && a[1] < ENG_SLIM && (uint32_t)na <= sizeof s) {   /* (the records may differ: format 64
                                                              * keeps more of the parameters the FM-1 can change, fm1Rows) */
            uint32_t sl = (uint32_t)na, ps, pb = eng_panel_at(b, (uint32_t)nb), cs, cb, ns = 0, nbm = 0;
            memcpy(s, a, sl);
            CHECK(eng_slim(s, &sl, sizeof s) == 0 && m1_valid(s, sl));
            ps = eng_panel_at(s, sl);
            cs = eng_records_end(s, sl, 0);
            cb = eng_records_end(b, (uint32_t)nb, 0);
            if ((s[6] & 128u) && (ns = eng_section_at(s, sl, ENG_SEC_NAMES)))
                nbm = eng_section_at(b, (uint32_t)nb, ENG_SEC_NAMES);
            if (memcmp(s, b, 8u) || ps != pb || memcmp(s + ps, b + pb, eng_records_at(s, sl) - ps) || !cs || !cb
                || eng_cables_to(s, sl, cs) - cs != eng_cables_to(b, (uint32_t)nb, cb) - cb
                || memcmp(s + cs, b + cb, eng_cables_to(s, sl, cs) - cs)
                || (ns && (!nbm || eng_names_end(s, sl, ns) - ns != eng_names_end(b, (uint32_t)nb, nbm) - nbm
                           || memcmp(s + ns, b + nbm, eng_names_end(s, sl, ns) - ns)))) {
                fprintf(stderr, "FAIL %s: eng_slim's header, panel, cables or row names are not %s's\n", argv[k], argv[k + 1]);
                return 1;
            }
            CHECK(eng_load(s, sl) == 0);
            E.tick_acc = E.ticks = 0;
            E.idle_blk = 0;
            run(b_l, b_r);
            eng_all_notes_off();
            if (memcmp(a_l, b_l, sizeof a_l) || memcmp(a_r, b_r, sizeof a_r)) {
                fprintf(stderr, "FAIL %s: rewritten by eng_slim it renders differently\n", argv[k]);
                return 1;
            }
            slimmed++;
        }
        free(a);
        free(b);
    }
    printf("format %u ok: %d kits read and render the same in the shorter layout (%d with their cables grouped; %d rewritten so by eng_slim: B's sections, A's sound)\n",
           ENG_SLIM, n / 2, grouped, slimmed);
    return 0;
}

/* a frame to m1_handle: cmd and its payload, 7-bit packed */
static int send_frame(uint32_t cmd, const uint8_t *pl, uint32_t n)
{
    static uint8_t fr[8u + (8u * 600u + 6u) / 7u];
    fr[0] = 0x7D;
    fr[1] = 0x4D;
    fr[2] = 0x31;
    fr[3] = (uint8_t)cmd;
    return m1_handle(fr, 4u + m1_pack7(pl, n, fr + 4));
}
/* the patterns and songs section of the running binary, 0 without one */
static uint32_t pat_section(void)
{
    uint32_t at = m1_notes_at();
    if (!at || !(m1_cur[7] & ENG_FLAG_PATTERNS))
        return 0;
    return (m1_cur[6] & 16u) ? eng_notes_end(m1_cur, m1_cur_len, at) : at;
}
/* the engine's patterns and songs are what the running binary holds: the section byte for byte (eng_patterns_record, the
 * encoder's patternRecord), the whole binary valid, and a reload gives the same section back */
static int pat_agree(void)
{
    static uint8_t rec[M1_PATCH_MAX], keep[M1_PATCH_MAX];
    uint32_t sec = pat_section(), end;
    int n = eng_patterns_record(rec, sizeof rec);
    if (n < 0 || !m1_valid(m1_cur, m1_cur_len))
        return 0;
    if (!n)
        return !sec && !(m1_cur[7] & ENG_FLAG_PATTERNS);
    end = sec ? eng_patterns_end(m1_cur, m1_cur_len, sec) : 0;
    if (!sec || end - sec != (uint32_t)n || memcmp(m1_cur + sec, rec, (size_t)n))
        return 0;
    memcpy(keep, rec, (size_t)n);
    if (eng_load(m1_cur, m1_cur_len) || eng_patterns_record(rec, sizeof rec) != n || memcmp(rec, keep, (size_t)n))
        return 0;
    return 1;
}
/* the patterns (format 48) on the FM-1: the steps-patterns and steps-song kits as the encoder writes them, the engine's
 * record of them, edits of any pattern (one the track had not got is made from its first), the editor's TRACK with a
 * pattern, PATTERN and SONG, an older binary that gains the section and loses it again */
static int patterns_test(const char *kit_path, const char *song_path)
{
    static int32_t l[128], r[128];
    static uint8_t rec[M1_PATCH_MAX];
    long nk, ns;
    uint8_t *kit = slurp(kit_path, &nk), *song = slurp(song_path, &ns), pl[3u + 4u * 4u];
    uint32_t t0, t1, sec, len0;
    const uint32_t *w;
    int n;
    CHECK(kit[1] == 48u && (kit[7] & ENG_FLAG_PATTERNS) && m1_valid(kit, (uint32_t)nk) && !m1_valid(kit, (uint32_t)nk - 1u));
    CHECK(m1_set_current(kit, (uint32_t)nk) == 0);
    CHECK(eng_load(m1_cur, m1_cur_len) == 0);
    sec = pat_section();
    n = eng_patterns_record(rec, sizeof rec);                   /* the engine writes what the encoder wrote */
    CHECK(sec && n > 0 && sec + (uint32_t)n == eng_patterns_end(m1_cur, m1_cur_len, sec) && !memcmp(m1_cur + sec, rec, (size_t)n));
    CHECK(eng_patterns_record(0, 0) == n && eng_patterns_record(rec, (uint32_t)n - 1u) == -1);
    t0 = (uint32_t)eng_steps_module(0);
    t1 = (uint32_t)eng_steps_module(1);
    CHECK(eng_pattern_has(t0, 0) && eng_pattern_has(t0, 1) && eng_pattern_has(t0, 2) && !eng_pattern_has(t0, 3));
    CHECK(eng_pattern_has(t1, 1) && !eng_pattern_has(t1, 2) && eng_pattern_has(t1, 3) && eng_pattern_notes(t1, 3, &w) == 0);
    CHECK(eng_pattern_len(t0, 1) == 5 && eng_pattern_len(t0, 2) == 12 && eng_pattern_rate(t0, 2) == 5 && eng_pattern_rate(t0, 1) == -1);
    CHECK(eng_pattern_notes(t0, 2, &w) == 6 && (w[0] & 63u) == 0u && ((w[0] >> 19) & 127u) == ACCENT_VEL && ((w[5] >> 6) & 63u) == 3u);   /* short words read */
    CHECK(eng_pattern_notes(t0, 1, &w) == 4 && ((w[2] >> 26) & 31u) == 10u && ((w[3] >> 19) & 127u) == 77u);   /* long ones: a chance, a velocity */
    len0 = m1_cur_len;
    {   /* MUTE with rows (#1510, D-1552): the track's mute and its drum rows muted (note n: bit n & 7 of byte n >> 3); a
         * MUTE without them leaves the rows; MUTE_NOW carries them back */
        uint8_t m[18] = {0}, back[24];
        m[0] = (uint8_t)t0;
        m[2u + 36u / 8u] = (uint8_t)(1u << (36u & 7u));
        m[2u + 127u / 8u] = 0x80u;
        CHECK(send_frame(C_MUTE, m, 18u) == 1 && !eng_steps_muted(t0) && eng_steps_row_muted(t0, 36) && eng_steps_row_muted(t0, 127) && !eng_steps_row_muted(t0, 37));
        m[1] = 1;
        CHECK(send_frame(C_MUTE, m, 2u) == 1 && eng_steps_muted(t0) && eng_steps_row_muted(t0, 36));
        nreplies = 0;
        m1_mute_now(t0, 1);
        CHECK(nreplies == 1 && replies[0][4] == R_MUTE && m1_unpack7(replies[0] + 5, reply_len[0] - 6u, back, sizeof back) == 18u);
        CHECK(back[0] == (uint8_t)t0 && back[1] == 1u && back[6] == 0x10u && back[17] == 0x80u && back[7] == 0u);
        memset(m + 1, 0, 17);
        CHECK(send_frame(C_MUTE, m, 18u) == 1 && !eng_steps_muted(t0) && !eng_steps_row_muted(t0, 36) && !eng_steps_row_muted(t0, 127));
    }
    /* stopped: a chosen pattern plays from the next block; an edit goes into it */
    eng_pattern_set(1);
    CHECK(eng_pattern_playing(t0) == 0 && eng_pattern_queued(t0) == 1);
    eng_render(l, r, 128);
    CHECK(eng_pattern_playing(t0) == 1 && eng_pattern_queued(t0) == -1 && eng_steps_len(t0) == 5 && eng_steps_len(t1) == 6);
    CHECK(eng_steps_get(t0, 1) == 0x80 && eng_steps_get(t0, 2) == 1);   /* (pattern 2's: a tie, a note) */
    m1_patch_step(t0, 1, 3u);                                  /* step 2 on, accented */
    CHECK(eng_steps_get(t0, 1) == 3 && eng_pattern_notes(t0, 1, &w) == 5 && eng_pattern_notes(t0, 0, &w) == 7);
    CHECK(pat_agree() && m1_cur_len == len0 + 4u);              /* (long words: a word more) */
    eng_pattern_set(2);
    eng_render(l, r, 128);
    m1_patch_step(t0, 15, 1u);                                 /* a short pattern: two bytes more */
    CHECK(eng_pattern_notes(t0, 2, &w) == 7 && pat_agree() && m1_cur_len == len0 + 6u);
    m1_patch_step(t0, 15, 0u);
    CHECK(pat_agree() && m1_cur_len == len0 + 4u);
    m1_patch_stepval(t0, 3, 70, 90);                           /* a velocity a short word cannot hold: the pattern turns long */
    CHECK(pat_agree() && m1_cur_len == len0 + 4u + 2u * 6u);
    m1_patch_stepval(t0, 3, 70, 100);
    CHECK(pat_agree() && m1_cur_len == len0 + 4u);
    /* a pattern the track had not got: it plays its first; an edit makes it, from the first */
    eng_pattern_set(5);
    eng_render(l, r, 128);
    CHECK(eng_pattern_playing(t0) == 5 && !eng_pattern_has(t0, 5) && eng_steps_len(t0) == 8 && eng_steps_get(t0, 0) == 1);
    m1_patch_step(t0, 4, 0u);                                  /* (step 5 of the first pattern off) */
    CHECK(eng_pattern_has(t0, 5) && !eng_pattern_has(t0, 3) && !eng_pattern_has(t0, 4) && eng_pattern_notes(t0, 5, &w) == 6);
    CHECK(eng_pattern_notes(t0, 0, &w) == 7 && pat_agree());
    CHECK(m1_cur_len == len0 + 4u + 2u + 3u + 4u * 6u);      /* two missing patterns (a byte each), the new one (long words) */
    CHECK(eng_pattern_playing(t1) == 5 && !eng_pattern_has(t1, 5));   /* the other track: still its first */
    /* every note of a pattern gone: the pattern stays, empty (it plays nothing) */
    CHECK(eng_pattern_set_notes(t1, 1, 0, 0));
    m1_patch_track(t1);
    CHECK(eng_pattern_has(t1, 1) && eng_pattern_notes(t1, 1, &w) == 0 && pat_agree());
    /* the editor's TRACK with a pattern (format 48): pattern 3 of the first track, the one played untouched */
    pl[0] = (uint8_t)t0;
    pl[1] = 2;
    pl[2] = 0x40; pl[3] = 0xC0; pl[4] = 0xFB; pl[5] = 0x03;    /* note 60 at step 0, 2 steps, velocity 127 (noteWord) */
    pl[6] = 0x04; pl[7] = 0x30; pl[8] = 0x24; pl[9] = 0x03;    /* note 67 at step 4, 1 step, velocity 100 */
    pl[10] = 3;
    CHECK(send_frame(C_TRACK, pl, 11u) == 1);
    CHECK(eng_pattern_has(t0, 3) && eng_pattern_notes(t0, 3, &w) == 2 && w[0] == 0x03FBC040u && w[1] == 0x03243004u);
    CHECK(eng_pattern_playing(t0) == 5 && pat_agree());
    /* PATTERN: the selected pattern into the binary (a reload plays it); SONG: a song's entries */
    pl[0] = 3;
    pl[1] = 0;
    CHECK(send_frame(C_PATTERN, pl, 2u) == 1 && eng_pattern() == 3 && pat_agree());
    CHECK(m1_cur[pat_section()] == 3u && eng_load(m1_cur, m1_cur_len) == 0 && eng_pattern_playing(t0) == 3);
    pl[0] = 2;
    pl[1] = 3;
    pl[2] = 1; pl[3] = 5;
    pl[4] = 3; pl[5] = (uint8_t)-7;
    pl[6] = 0; pl[7] = 0;
    CHECK(send_frame(C_SONG, pl, 8u) == 1 && eng_song_len(2) == 3 && eng_song_get(2, 1) == (3 | 0xF9 << 8) && pat_agree());
    pl[0] = 3;
    pl[1] = 3;
    CHECK(send_frame(C_PATTERN, pl, 2u) == 1 && eng_song() == 3 && pat_agree());
    CHECK(eng_song_insert(2, 0) == 0 && eng_song_delete(2, 3) == 0 && eng_song_len(2) == 3 && eng_song_get(2, 1) == (1 | 5 << 8));
    m1_patch_patterns();
    CHECK(pat_agree());
    /* the song kit: what the encoder wrote, the engine writes */
    CHECK(m1_set_current(song, (uint32_t)ns) == 0);
    CHECK(eng_load(m1_cur, m1_cur_len) == 0 && eng_song() == 1 && eng_song_len(0) == 4 && eng_song_len(1) == 2 && pat_agree());
    CHECK(eng_song_get(0, 2) == (2 | 0xF9 << 8));
    {                                                           /* SONG_NOW: s, n, n (pattern, shift), 7-bit packed */
        uint8_t p[2u + 2u * ENG_SONG_LEN], want[8u + (8u * sizeof p + 6u) / 7u], d[sizeof p];
        uint32_t r0 = nreplies, k, w = 0;
        p[0] = 0;
        p[1] = 4;
        for (k = 0; k < 4u; k++) {
            p[2u + 2u * k] = (uint8_t)eng_song_get(0, k);
            p[3u + 2u * k] = (uint8_t)(eng_song_get(0, k) >> 8);
        }
        want[w++] = 0xF0;
        want[w++] = 0x7D;
        want[w++] = 0x4D;
        want[w++] = 0x31;
        want[w++] = R_SONG_NOW;
        w += m1_pack7(p, 10u, want + w);
        want[w++] = 0xF7;
        m1_song_now(0);
        CHECK(nreplies == r0 + 1u && reply_len[r0] == w && !memcmp(replies[r0], want, w));
        CHECK(m1_unpack7(replies[r0] + 5, reply_len[r0] - 6u, d, sizeof d) == 10u && d[1] == 4u && d[6] == 2u && d[7] == 0xF9u);
        nreplies = r0;
    }
    /* a patch without patterns (an older format, upgraded): choosing pattern 2 makes the section, pattern 1 drops it */
    {
        static uint8_t plain[M1_PATCH_MAX], up[M1_PATCH_MAX];
        uint32_t i, pn = 0, ul;
        for (i = 0; i < M1_PATCH_MAX && i < (uint32_t)nk; i++)
            plain[i] = kit[i];
        memcpy(m1_cur, kit, (size_t)nk);                      /* the kit without its section, as format 47 */
        m1_cur_len = (uint32_t)nk;
        sec = pat_section();
        pn = eng_patterns_end(m1_cur, m1_cur_len, sec) - sec;
        memmove(plain + sec, kit + sec + pn, (size_t)nk - sec - pn);
        plain[1] = 47;
        plain[7] &= (uint8_t)~ENG_FLAG_PATTERNS;
        CHECK(m1_valid(plain, (uint32_t)nk - pn));
        CHECK(m1_set_current(plain, (uint32_t)nk - pn) == 0);
        CHECK(m1_cur[1] == ENG_UPGRADED && eng_load(m1_cur, m1_cur_len) == 0 && eng_patterns_record(0, 0) == 0);
        ul = m1_cur_len;                                        /* (upgraded: records of types that grew since 47 are longer) */
        memcpy(up, m1_cur, ul);
        pl[0] = 1;
        pl[1] = 0;
        CHECK(send_frame(C_PATTERN, pl, 2u) == 1 && (m1_cur[7] & ENG_FLAG_PATTERNS) && m1_cur_len == ul + 4u && pat_agree());
        pl[0] = 0;
        CHECK(send_frame(C_PATTERN, pl, 2u) == 1 && !(m1_cur[7] & ENG_FLAG_PATTERNS) && m1_cur_len == ul && pat_agree());
        CHECK(!memcmp(m1_cur, up, ul));                         /* (byte for byte as it was) */
        plain[1] = 47;                                          /* a format 47 binary with the section: refused */
        memcpy(plain, kit, (size_t)nk);
        plain[1] = 47;
        CHECK(!m1_valid(plain, (uint32_t)nk) && eng_load(plain, (uint32_t)nk) != 0);
    }
    /* malformed sections are refused */
    memcpy(m1_cur, kit, (size_t)nk);
    m1_cur_len = (uint32_t)nk;
    sec = pat_section();
    m1_cur[sec] = ENG_PATTERNS;                                /* a selected pattern past the last */
    CHECK(eng_load(m1_cur, m1_cur_len) != 0);
    m1_cur[sec] = 0;
    m1_cur[sec + 1u] = ENG_SONGS + 1u;                         /* a song past the last */
    CHECK(eng_load(m1_cur, m1_cur_len) != 0);
    m1_cur[sec + 1u] = 0;
    CHECK(eng_load(m1_cur, m1_cur_len) == 0);
    m1_cur[sec + 4u] = 0;                                      /* a track with no patterns listed */
    CHECK(eng_load(m1_cur, m1_cur_len) != 0);
    free(kit);
    free(song);
    printf("patterns ok\n");
    return 0;
}

/* the P-locks section of the running binary, 0 without one */
static uint32_t lock_section(void)
{
    uint32_t at = m1_notes_at();
    if (!at || !(m1_cur[7] & ENG_FLAG_LOCKS))
        return 0;
    if ((m1_cur[6] & 16u) && !(at = eng_notes_end(m1_cur, m1_cur_len, at)))
        return 0;
    if ((m1_cur[7] & ENG_FLAG_PATTERNS) && !(at = eng_patterns_end(m1_cur, m1_cur_len, at)))
        return 0;
    return at;
}
/* the engine's locks are what the running binary holds: the section byte for byte (eng_locks_record, the encoder's
 * lockRecord), the whole binary valid, and a reload gives the same section back */
static int locks_agree(void)
{
    static uint8_t rec[M1_PATCH_MAX], keep[M1_PATCH_MAX];
    uint32_t sec = lock_section(), end;
    int n = eng_locks_record(rec, sizeof rec);
    if (n < 0 || !m1_valid(m1_cur, m1_cur_len))
        return 0;
    if (!n)
        return !sec && !(m1_cur[7] & ENG_FLAG_LOCKS);
    end = sec ? eng_locks_end(m1_cur, m1_cur_len, sec) : 0;
    if (!sec || end - sec != (uint32_t)n || memcmp(m1_cur + sec, rec, (size_t)n))
        return 0;
    memcpy(keep, rec, (size_t)n);
    if (eng_load(m1_cur, m1_cur_len) || eng_locks_record(rec, sizeof rec) != n || memcmp(rec, keep, (size_t)n))
        return 0;
    return 1;
}
/* the P-locks (#524, format 49) on the FM-1: the steps-locks kit as the encoder writes it, the engine's record of it, a
 * lock changed, added on a new row and removed (the binary following each time), a pattern the track has not got made
 * from pattern 1 (its notes and locks), LOCKS_NOW, every lock removed (the section goes), malformed sections refused */
static int locks_test(const char *kit_path)
{
    static uint8_t rec[M1_PATCH_MAX], d[3u + 7u * ENG_PAT_LOCKS];
    long nk;
    uint8_t *kit = slurp(kit_path, &nk);
    uint32_t t0, sec, f0 = 0, o0 = 0, i, len0, r0;
    const uint32_t *w;
    int32_t v = 0;
    int n;
    CHECK(kit[1] == 49u && (kit[7] & ENG_FLAG_LOCKS) && m1_valid(kit, (uint32_t)nk) && !m1_valid(kit, (uint32_t)nk - 1u));
    CHECK(m1_set_current(kit, (uint32_t)nk) == 0);
    CHECK(eng_load(m1_cur, m1_cur_len) == 0);
    sec = lock_section();
    n = eng_locks_record(rec, sizeof rec);                      /* the engine writes what the encoder wrote */
    CHECK(sec && n > 0 && sec + (uint32_t)n == eng_locks_end(m1_cur, m1_cur_len, sec) && !memcmp(m1_cur + sec, rec, (size_t)n));
    CHECK(eng_locks_record(0, 0) == n && eng_locks_record(rec, (uint32_t)n - 1u) == -1);
    CHECK(eng_locks_count() == 11);                             /* (6 + 2 on the first track, 3 on the second) */
    t0 = (uint32_t)eng_steps_module(0);
    for (i = 0; i < (uint32_t)eng_nmodules(); i++) {            /* the first track's oscillator and filter */
        if (!f0 && eng_type(i) == T_FILTER)
            f0 = i;
        if (!o0 && eng_type(i) == T_OSC)
            o0 = i;
    }
    CHECK(f0 && o0);
    CHECK(eng_lock_get(t0, 0, 0, f0, FILTER_P_CUTOFF, &v) && v == 3000 << 16 && eng_locks_step(t0, 0, 0) == 2);
    CHECK(eng_lock_get(t0, 1, 3, o0, OSC_P_WAVE, &v) && v == 0 && !eng_lock_get(t0, 0, 1, f0, FILTER_P_CUTOFF, 0));
    len0 = m1_cur_len;
    CHECK(eng_lock_set(t0, 0, 0, f0, FILTER_P_CUTOFF, 0, 2000 << 16, 1) == 0 && m1_patch_locks() && locks_agree());   /* changed */
    CHECK(m1_cur_len == len0 && eng_lock_get(t0, 0, 0, f0, FILTER_P_CUTOFF, &v) && v == 2000 << 16);
    CHECK(eng_lock_set(t0, 0, 9, o0, OSC_P_LEVEL, 0, 1 << 15, 1) == 0 && m1_patch_locks() && locks_agree());          /* a new row */
    CHECK(m1_cur_len == len0 + 3u + 6u && eng_locks_count() == 12);
    CHECK(eng_lock_set(t0, 0, 9, o0, OSC_P_LEVEL, 0, 0, 0) == 0 && m1_patch_locks() && locks_agree() && m1_cur_len == len0);   /* removed: its row too */
    r0 = nreplies;                                              /* LOCKS_NOW: module, pattern, n, n x (step, module, parameter, i32) */
    m1_locks_now(t0, 1);
    CHECK(nreplies == r0 + 1u && replies[r0][4] == R_LOCKS_NOW && replies[r0][reply_len[r0] - 1u] == 0xF7);
    CHECK(m1_unpack7(replies[r0] + 5, reply_len[r0] - 6u, d, sizeof d) == 3u + 7u * 2u && d[0] == t0 && d[1] == 1u && d[2] == 2u
          && d[3] == 1u && d[4] == f0 && d[5] == FILTER_P_CUTOFF && (d[6] | d[7] << 8 | d[8] << 16 | (uint32_t)d[9] << 24) == 1800u << 16);
    nreplies = r0;
    eng_pattern_set(4);                                         /* stopped: pattern 5, which the track has not got */
    {
        static int32_t l[128], r[128];
        eng_render(l, r, 128);
    }
    CHECK(eng_pattern_playing(t0) == 4 && !eng_pattern_has(t0, 4) && eng_locks_pattern(t0) == 4 && eng_pattern_has(t0, 4));
    CHECK(eng_pattern_notes(t0, 4, &w) == eng_pattern_notes(t0, 0, &w) && eng_locks_list(t0, 4, 0, 0) == 6);   /* pattern 1's notes and locks */
    m1_patch_notes(t0);
    CHECK(m1_patch_locks() && locks_agree() && eng_locks_count() == 17);
    for (n = 0; n < 64 && eng_locks_count(); n++) {             /* every lock removed: the section goes */
        uint32_t p, k, m, j;
        static uint8_t one[7];
        int found = 0;
        for (p = 0; p < ENG_PATTERNS && !found; p++)
            for (k = 0; k < (uint32_t)eng_steps_count() && !found; k++)
                if (eng_locks_list((uint32_t)eng_steps_module(k), p, one, sizeof one) > 0) {
                    m = one[1];
                    j = one[2];
                    CHECK(eng_lock_set((uint32_t)eng_steps_module(k), p, one[0], m, j, 0, 0, 0) == 0);
                    found = 1;
                }
    }
    CHECK(eng_locks_count() == 0 && m1_patch_locks() && locks_agree() && !(m1_cur[7] & ENG_FLAG_LOCKS));
    /* a format 48 binary refuses the section; malformed sections are refused */
    memcpy(m1_cur, kit, (size_t)nk);
    m1_cur_len = (uint32_t)nk;
    m1_cur[1] = 48;
    CHECK(!m1_valid(m1_cur, m1_cur_len) && eng_load(m1_cur, m1_cur_len) != 0);
    m1_cur[1] = 49;
    sec = lock_section();
    CHECK(eng_load(m1_cur, m1_cur_len) == 0);
    m1_cur[sec + 1u] = (uint8_t)o0;                             /* a track entry that names no Steps module */
    CHECK(eng_load(m1_cur, m1_cur_len) != 0);
    m1_cur[sec + 1u] = (uint8_t)t0;
    m1_cur[sec + 3u] = ENG_LOCK_PAIRS + 1u;                     /* a row of too many parameters */
    CHECK(eng_load(m1_cur, m1_cur_len) != 0);
    free(kit);
    printf("locks ok\n");
    return 0;
}

static int fx_test(const char *path)
{
    long len;
    uint8_t *kit = slurp(path, &len);
    uint32_t at, i, flags, count;
    const uint8_t *end, *targets;
    uint8_t record[1u + ENG_FX_STAGE_COUNT * (4u + ENG_FX_TARGETS_MAX)];
    CHECK(kit && len >= 8 && len <= M1_PATCH_MAX && m1_valid(kit, (uint32_t)len));
    CHECK(!eng_load(kit, (uint32_t)len) && eng_fx_count() == ENG_FX_STAGE_COUNT);
    CHECK(m1_set_current(kit, (uint32_t)len) == 0);
    flags = (uint32_t)m1_cur[6] | (uint32_t)m1_cur[7] << 8;
    CHECK(flags & ENG_FLAG_FX_BUS);
    at = m1_notes_at();
    CHECK(at && (at = eng_steps_end(m1_cur, m1_cur_len, at)));
    if (m1_cur[6] & 32u) at = eng_devices_end(m1_cur, m1_cur_len, at);
    if (m1_cur[7] & ENG_FLAG_EXTRAS) at = eng_extras_end(m1_cur, m1_cur_len, at);
    if (m1_cur[6] & 64u) at = eng_buttons_end(m1_cur, m1_cur_len, at);
    if (m1_cur[6] & 128u) at = eng_names_end(m1_cur, m1_cur_len, at);
    if (m1_cur[7] & ENG_FLAG_ORIGINS) at = eng_origins_end(m1_cur, m1_cur_len, at);
    CHECK(at && (end = eng_skip_fx(m1_cur + at, m1_cur + m1_cur_len, (uint16_t)flags)));
    count = (uint32_t)(end - m1_cur - at);
    CHECK(count <= sizeof record);
    memcpy(record, m1_cur + at, count);
    for (i = at; i < at + count; i++)
        CHECK(!m1_valid(m1_cur, i));
    {
        uint8_t old = m1_cur[at + 4u];
        m1_cur[at + 4u] = ENG_FX_TARGETS_MAX + 1u;
        CHECK(!m1_valid(m1_cur, m1_cur_len));
        m1_cur[at + 4u] = old;
    }
    CHECK(eng_fx_targets(0, &targets) > 0u);
    m1_patch_range(targets[0], 0, 0, 1, 20, 220);
    CHECK(m1_valid(m1_cur, m1_cur_len) && m1_range_section() == at + count);
    CHECK(!memcmp(record, m1_cur + at, count));
    CHECK(m1_cur[at + count] >= 1u);
    m1_patch_range(targets[0], 0, 0, 0, 0, 0);
    CHECK(m1_valid(m1_cur, m1_cur_len) && !memcmp(record, m1_cur + at, count));
    CHECK(!eng_load(m1_cur, m1_cur_len) && eng_fx_count() == ENG_FX_STAGE_COUNT);
    {
        uint8_t sparse[sizeof record], stages = 0;
        uint32_t src = 1u, dst = 1u;
        while (src < count) {
            uint32_t bytes = 4u + record[src + 3u];
            if (record[src] == ENG_FX_CHORUS || record[src] == ENG_FX_REVERB) {
                memcpy(sparse + dst, record + src, bytes);
                dst += bytes;
                stages++;
            }
            src += bytes;
        }
        sparse[0] = stages;
        CHECK(stages == 2u);
        memmove(m1_cur + at + dst, m1_cur + at + count, m1_cur_len - at - count);
        memcpy(m1_cur + at, sparse, dst);
        m1_cur_len -= count - dst;
        CHECK(m1_valid(m1_cur, m1_cur_len) && !eng_load(m1_cur, m1_cur_len));
        CHECK(eng_fx_count() == 2u && eng_fx_kind(0) == ENG_FX_CHORUS && eng_fx_kind(1) == ENG_FX_REVERB);
        CHECK(eng_fx_kind(2) == UINT32_MAX && eng_fx_page(0) < eng_fx_page(1));
        CHECK(eng_fx_targets(1, &targets) == 1u);
        m1_patch_range(targets[0], 0, 0, 1, 20, 220);
        CHECK(m1_range_section() == at + dst && !memcmp(m1_cur + at, sparse, dst));
        CHECK(m1_valid(m1_cur, m1_cur_len) && !eng_load(m1_cur, m1_cur_len));
        {
            uint32_t second = at + 5u + m1_cur[at + 4u];
            m1_cur[second] = ENG_FX_CHORUS;
            CHECK(!m1_valid(m1_cur, m1_cur_len));
            m1_cur[second] = ENG_FX_REVERB;
            m1_cur[at + 1u] = ENG_FX_DRIVE;
            CHECK(m1_valid(m1_cur, m1_cur_len) && eng_load(m1_cur, m1_cur_len) != 0); /* Chorus targets are not Drive just because this is row zero. */
            m1_cur[at + 1u] = ENG_FX_CHORUS;
            src = second - at;
            dst = 1u + 4u + m1_cur[second + 3u];
            memcpy(sparse + 1u, m1_cur + second, dst - 1u);
            sparse[0] = 1u;
            count = src + dst - 1u;
            memmove(m1_cur + at + dst, m1_cur + at + count, m1_cur_len - at - count);
            memcpy(m1_cur + at, sparse, dst);
            m1_cur_len -= count - dst;
            CHECK(m1_valid(m1_cur, m1_cur_len) && !eng_load(m1_cur, m1_cur_len));
            CHECK(eng_fx_count() == 1u && eng_fx_kind(0) == ENG_FX_REVERB && eng_fx_targets(0, &targets) == 1u);
        }
    }
    free(kit);
    printf("FX framing, bounded skipping and mutable ranges ok\n");
    return 0;
}

/* proto_test --maps MAPS.m1p [OLD.m1p] (tools/golden.sh, the midi-learn kit; #1067): the MIDI mapping section after the
 * macro ranges. The kit's three mappings read back as written (patchbin.ts mapRecord) and the binary passes m1_valid. The
 * FM-1's edits of its copy keep the section last: a macro range added and removed (m1_patch_range) leaves the mappings
 * and gives the same bytes back; MIDI learn's edits (m1_patch_map) replace a source's and a row's mapping, drop one,
 * refuse a 17th and a missing one; MAP replaces them all, MAP with none drops the section; MAP_NOW reports them. With
 * OLD (a binary of a format before ENG_COUNTED), a mapping added to its copy survives m1_set_current's upgrade */
static int maps_test(int n, char **argv)
{
    long nb;
    uint8_t *o = slurp(argv[0], &nb), map1[1u + 2u * ENG_MAP_BYTES] = {2, 9, 0, 1, 0, 255, 10, 0, 2, 0, 255}, d[128];
    const uint8_t *e = 0;
    uint32_t at, k, r0;
    CHECK(m1_valid(o, (uint32_t)nb) && eng_load(o, (uint32_t)nb) == 0);
    CHECK(eng_maps(o, (uint32_t)nb, &e) == 3u && (at = eng_maps_at(o, (uint32_t)nb)) == (uint32_t)nb - 16u);
    CHECK(e[0] == 1u && e[5] == ENG_MAP_BEND && e[8] == 51u && e[9] == 204u && e[10] == 74u && e[13] == 255u && e[14] == 0u);
    CHECK((o[6] & 2u) && o[at - 16u] == 3u);                     /* (the kit's three macro ranges just before) */
    CHECK(m1_set_current(o, (uint32_t)nb) == 0);
    m1_patch_range(1, 0, 0, 1, 10, 20);                          /* a range more (a section of its own without one): the mappings move along, still last */
    CHECK(m1_cur_len == (uint32_t)nb + ((o[6] & 2u) ? 5u : 6u) && m1_valid(m1_cur, m1_cur_len) && eng_maps(m1_cur, m1_cur_len, &e) == 3u && e[10] == 74u);
    m1_patch_range(1, 0, 0, 0, 0, 0);
    CHECK(m1_cur_len == (uint32_t)nb && !memcmp(m1_cur, o, (size_t)nb));
    CHECK(m1_patch_map(2, 1, 1, 0, 255, 1) && eng_maps(m1_cur, m1_cur_len, &e) == 4u && m1_valid(m1_cur, m1_cur_len));
    CHECK(m1_patch_map(3, e[1], e[2], 0, 255, 1) && eng_maps(m1_cur, m1_cur_len, &e) == 4u && e[0] != 1u);   /* (CC 1's row: CC 3 now) */
    CHECK(m1_patch_map(3, 0, 0, 0, 0, 0) && eng_maps(m1_cur, m1_cur_len, &e) == 3u && !m1_patch_map(3, 0, 0, 0, 0, 0));
    for (k = 0; eng_maps(m1_cur, m1_cur_len, &e) < ENG_MAPS_MAX; k++)
        CHECK(m1_patch_map(20u + k, 50u + k, 0, 0, 255, 1));
    CHECK(!m1_patch_map(110, 90, 0, 0, 255, 1) && m1_valid(m1_cur, m1_cur_len));
    CHECK(send_frame(C_MAP, map1, sizeof map1) == 1 && eng_maps(m1_cur, m1_cur_len, &e) == 2u && !memcmp(e, map1 + 1, 10));
    r0 = nreplies;
    m1_map_now(0, 0, 0);
    CHECK(nreplies == r0 + 1u && replies[r0][4] == R_MAP_NOW && m1_unpack7(replies[r0] + 5, reply_len[r0] - 6u, d, sizeof d) == 11u
          && !memcmp(d, map1, 11));
    {                                                            /* after an FM-1 learn: the learned source and the fixed-job CCs heard (D-939) */
        static const uint8_t also[2] = {16, 64};
        m1_map_now(map1[1], also, 2);
        CHECK(m1_unpack7(replies[r0 + 1u] + 5, reply_len[r0 + 1u] - 6u, d, sizeof d) == 15u && !memcmp(d, map1, 11) && d[11] == map1[1]
              && d[12] == 2u && d[13] == 16u && d[14] == 64u);
        nreplies = r0 + 1u;
    }
    CHECK(m1_patch_map(ENG_MAP_NOTE + 36u, map1[2], map1[3], 0, 255, 1) && eng_maps(m1_cur, m1_cur_len, &e) == 2u
          && m1_valid(m1_cur, m1_cur_len));                       /* (a note: source 128 + 36, D-1027; the row's mapping moves to it) */
    map1[0] = 0;
    CHECK(send_frame(C_MAP, map1, 1) == 1 && m1_cur_len == at && eng_maps_at(m1_cur, m1_cur_len) == at && m1_valid(m1_cur, m1_cur_len));
    m1_map_now(0, 0, 0);
    CHECK(m1_unpack7(replies[r0 + 1u] + 5, reply_len[r0 + 1u] - 6u, d, sizeof d) == 1u && d[0] == 0u);
    nreplies = r0;
    {                                                            /* the global pad map (#1067): PADS -> PADS_NOW */
        static const uint8_t set0[2] = {0, 36}, set5[2] = {5, 36}, off[2] = {0xFD, 0}, all[1] = {0xFE};
        pad_defaults();
        gt_due = 0;
        CHECK(send_frame(C_PADS, 0, 0) == 1 && nreplies == r0 + 1u && replies[r0][4] == R_PADS_NOW
              && m1_unpack7(replies[r0] + 5, reply_len[r0] - 6u, d, sizeof d) == PAD_BYTES && d[0] == 1u && d[1] == PAD_NONE && !gt_due);
        CHECK(send_frame(C_PADS, set0, 2) == 1 && pad_note[0] == 36u && gt_due);
        CHECK(send_frame(C_PADS, set5, 2) == 1 && pad_note[5] == 36u && pad_note[0] == PAD_NONE);   /* (one row per pad) */
        CHECK(m1_unpack7(replies[r0 + 2u] + 5, reply_len[r0 + 2u] - 6u, d, sizeof d) == PAD_BYTES && d[1] == PAD_NONE && d[6] == 36u);
        CHECK(send_frame(C_PADS, off, 2) == 1 && !pad_on && pad_note[5] == 36u);
        CHECK(send_frame(C_PADS, all, 1) == 1 && !pad_count() && !pad_on && nreplies == r0 + 5u);
        pad_defaults();
        nreplies = r0;
    }
    k = 0;
    if (n > 1) {
        long ob;
        uint8_t *old = slurp(argv[1], &ob), buf[M1_PATCH_MAX];
        uint32_t len = (uint32_t)ob;
        if (old[1] < ENG_COUNTED) {
            memcpy(buf, old, (size_t)ob);
            CHECK(eng_map_edit(buf, &len, M1_PATCH_MAX, 1, 0, 0, 0, 255, 1) && len == (uint32_t)ob + 6u);
            CHECK(m1_set_current(buf, len) == 0);
            CHECK(m1_cur[1] == ENG_UPGRADED && eng_maps(m1_cur, m1_cur_len, &e) == 1u && e[0] == 1u && e[4] == 255u);
            k = 1;
        }
        free(old);
    }
    free(o);
    printf("MIDI mappings ok: read back, kept last through macro range edits, learned, replaced, dropped, capped at %u, MAP and MAP_NOW%s\n",
           ENG_MAPS_MAX, k ? ", kept through an older copy's upgrade" : "");
    return 0;
}

/* proto_test --param-range KIT.m1p (tools/golden.sh, the lines-full kit; #1453): a PARAM frame the running patch cannot take
 * (a value outside the parameter's range, a parameter its module lacks or only a load sets, a module past the patch) is
 * dropped: the engine and the binary STORE saves stay as they were, and the patch plays on. On 1.31.0 a Chorus's depth at
 * -2 read the chorus line out of bounds and the FM-1 crashed (here: the render faults). The ends of a range and the
 * Delay's time past its knob (its reach) still go through */
static int param_range_test(const char *path)
{
    static int32_t l[128], r[128];
    static uint8_t keep[M1_PATCH_MAX];
    long nk;
    uint8_t *kit = slurp(path, &nk);
    uint32_t ch, dl, i, k, keep_len;
    int c, d;
    CHECK(m1_set_current(kit, (uint32_t)nk) == 0 && eng_load(m1_cur, m1_cur_len) == 0);
    c = eng_find(T_CHORUS);
    d = eng_find(T_DELAY);
    CHECK(c >= 0 && d >= 0);
    ch = (uint32_t)c;
    dl = (uint32_t)d;
    eng_note_on(60, ENG_ONE, 0);
    eng_note_on(67, ENG_ONE, 0);
    {
        const struct { uint32_t m, p; int32_t v; } bad[] = {
            {ch, CHORUS_P_DEPTH, -2 * ENG_ONE}, {ch, CHORUS_P_DEPTH, 2 * ENG_ONE}, {ch, CHORUS_P_DEPTH, -1},
            {ch, CHORUS_P_DEPTH, ENG_ONE + 1}, {ch, DEFS[T_CHORUS].npar, ENG_ONE / 2}, {ch, 7, 0},
            {dl, DELAY_P_TIME, DELAY_TIME_TOP + 1}, {dl, DELAY_P_LENGTH, DEFS[T_DELAY].pmin[DELAY_P_LENGTH]},
            {(uint32_t)eng_nmodules(), 0, 0}, {255, 1, -2 * ENG_ONE},
        };
        for (i = 0; i < sizeof bad / sizeof bad[0]; i++) {
            uint8_t pl[6] = {(uint8_t)bad[i].m, (uint8_t)bad[i].p, (uint8_t)bad[i].v, (uint8_t)(bad[i].v >> 8),
                             (uint8_t)(bad[i].v >> 16), (uint8_t)((uint32_t)bad[i].v >> 24)};
            int32_t depth = eng_get_param(ch, CHORUS_P_DEPTH), time = eng_get_param(dl, DELAY_P_TIME);
            memcpy(keep, m1_cur, m1_cur_len);
            keep_len = m1_cur_len;
            CHECK(send_frame(C_PARAM, pl, 6u) == 1);
            for (k = 0; k < 100u; k++)
                eng_render(l, r, 128);
            if (eng_get_param(ch, CHORUS_P_DEPTH) != depth || eng_get_param(dl, DELAY_P_TIME) != time ||
                m1_cur_len != keep_len || memcmp(keep, m1_cur, keep_len)) {
                fprintf(stderr, "FAIL PARAM module %u parameter %u value %d: taken\n", bad[i].m, bad[i].p, bad[i].v);
                return 1;
            }
        }
    }
    {
        const struct { uint32_t m, p; int32_t v; } good[] = {
            {ch, CHORUS_P_DEPTH, 0}, {ch, CHORUS_P_DEPTH, ENG_ONE}, {dl, DELAY_P_TIME, DELAY_TIME_TOP},
        };
        for (i = 0; i < sizeof good / sizeof good[0]; i++) {
            uint8_t pl[6] = {(uint8_t)good[i].m, (uint8_t)good[i].p, (uint8_t)good[i].v, (uint8_t)(good[i].v >> 8),
                             (uint8_t)(good[i].v >> 16), (uint8_t)((uint32_t)good[i].v >> 24)};
            memcpy(keep, m1_cur, m1_cur_len);
            keep_len = m1_cur_len;
            CHECK(send_frame(C_PARAM, pl, 6u) == 1);
            for (k = 0; k < 100u; k++)
                eng_render(l, r, 128);
            CHECK(eng_get_param(good[i].m, good[i].p) == good[i].v);
            CHECK(m1_cur_len != keep_len || memcmp(keep, m1_cur, keep_len));   /* (the binary STORE saves holds it) */
        }
    }
    free(kit);
    printf("PARAM ok: values, parameters and modules the patch does not have dropped; the ends of a range and the Delay's reach taken\n");
    return 0;
}

int main(int argc, char **argv)
{
    if (argc == 3 && !strcmp(argv[1], "--fx"))
        return fx_test(argv[2]);
    if (argc == 2 && !strcmp(argv[1], "--allocation")) {
        uint8_t q[4] = {0x7D, 0x4D, 0x31, C_HELLO}, p[32];
        uint32_t n;
        CHECK(m1_handle(q, sizeof q) == 1 && replies[0][4] == R_INFO);
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(n == 28u && p[7] == ENG_PATCH_COMPAT_VERSION && p[8] == ENG_PATCH_VERSION && p[26] == M1_FEATURES6 && p[27] == M1_FEATURES7
              && (p[27] & 1u));   /* (byte 27, feature bits 48..55, 1.36: bit 48 PRESET_LOAD, D-1698) */
        CHECK(p[12] == M1_FEATURES3 && p[13] == ENG_BUFFER_ALLOCATION && p[14] == M1_FEATURES4 && p[15] == 64u);
        printf("allocation rule %u advertised with unchanged format range %u..%u\n", p[13], p[7], p[8]);
        {                                                    /* #1196: feature bit 31 (INFO byte 14 bit 7) and PALETTE (0x1E) goes
                                                              * to palette.c with its payload (the ops: palette_test.c) */
            uint8_t g[16] = {0x7D, 0x4D, 0x31, C_PALETTE}, raw[2] = {4, 2};
            CHECK((p[14] & 0x80u) && C_PALETTE == 0x1Eu && R_PALETTE_NOW == 0x66u && R_PALETTE_ENTRY == 0x67u);
            CHECK(m1_handle(g, 4u + m1_pack7(raw, 2, g + 4)) == 1 && pal_calls == 1u && pal_got_n == 2u && pal_got[0] == 4u &&
                  pal_got[1] == 2u && m1_pal_asked == 0u);
            printf("palette: feature bit 31, PALETTE handed to palette.c\n");
        }
#ifndef PROTO_TEST_PATLINK                                    /* (the stand-in m1_slot_get above) */
        {                                                    /* #1202 P2: feature bit 34 (INFO byte 25 bit 2) and SLOT_GET (0x02)
                                                              * -> SLOT_DATA (0x69) in chunks of 256 from the offset asked; mode
                                                              * 1's last chunk and any other command bring the running patch
                                                              * back (m1_slot_back), mode 0's do not */
            uint8_t g[16] = {0x7D, 0x4D, 0x31, C_SLOT_GET}, a[4] = {5, 0, 0, 1}, r[300];
            uint32_t backs = slot_backs, k, m;
            for (k = 0; k < sizeof slot_bytes; k++)
                slot_bytes[k] = (uint8_t)(k * 7u);
            CHECK((p[25] & 4u) && C_SLOT_GET == 0x02u && R_SLOT_DATA == 0x69u);
            nreplies = 0;
            CHECK(m1_handle(g, 4u + m1_pack7(a, 4, g + 4)) == 1 && nreplies == 1 && replies[0][4] == R_SLOT_DATA);
            m = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, r, sizeof r);
            CHECK(m == 5u + 256u && r[0] == 5u && (r[1] | r[2] << 8) == 300 && !r[3] && !r[4] && !memcmp(r + 5, slot_bytes, 256)
                  && slot_backs == backs);
            a[2] = 1;                                        /* (offset 256: the last 44 bytes, then back) */
            nreplies = 0;
            CHECK(m1_handle(g, 4u + m1_pack7(a, 4, g + 4)) == 1 && nreplies == 1);
            m = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, r, sizeof r);
            CHECK(m == 5u + 44u && (r[3] | r[4] << 8) == 256 && !memcmp(r + 5, slot_bytes + 256, 44) && slot_backs == backs + 1u);
            a[3] = 0;                                        /* (mode 0, the 3-byte form too: nothing borrowed) */
            nreplies = 0;
            CHECK(m1_handle(g, 4u + m1_pack7(a, 3, g + 4)) == 1 && slot_backs == backs + 1u);
            a[0] = 6;
            nreplies = 0;
            CHECK(m1_handle(g, 4u + m1_pack7(a, 4, g + 4)) == 1 && nreplies == 1);
            m = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, r, sizeof r);
            CHECK(m == 5u && (r[1] | r[2] << 8) == 0xFFFF);  /* (an empty slot: 0xFFFF, no bytes) */
            CHECK(m1_handle(q, sizeof q) == 1 && slot_backs == backs + 2u);   /* (another command: back first) */
            printf("SLOT_GET: feature bit 34, chunks of 256, the running patch back after mode 1's last chunk and at another command\n");
        }
#endif
        return 0;
    }
    if (argc >= 2 && !strcmp(argv[1], "--old"))
        return old_format(argc - 2, argv + 2);
    if (argc >= 2 && !strcmp(argv[1], "--grow"))
        return grow_test(argc - 2, argv + 2);
    if (argc >= 2 && !strcmp(argv[1], "--same"))
        return same_test(argc - 2, argv + 2);
    if (argc >= 3 && !strcmp(argv[1], "--maps"))
        return maps_test(argc - 2, argv + 2);
    if (argc == 3 && !strcmp(argv[1], "--param-range"))
        return param_range_test(argv[2]);
    long np, ns, i, at = 0;
    if (argc == 4 && !strcmp(argv[1], "--add-map")) {        /* IN OUT (tools/old_format.sh): IN with a MIDI mapping section
                                                              * (CC 1 on module 0's parameter 0), as MIDI learn on the FM-1
                                                              * writes it into a copy of any format (#1067) */
        long nb;
        uint8_t *in = slurp(argv[2], &nb), out[M1_PATCH_MAX];
        uint32_t len = (uint32_t)nb;
        FILE *f;
        if (len > M1_PATCH_MAX)
            return 3;                                           /* (over a slot: no room; --old says it skips the file) */
        memcpy(out, in, len);
        if (!eng_map_edit(out, &len, M1_PATCH_MAX, 1, 0, 0, 0, 255, 1))
            return 3;                                           /* (malformed, or no room) */
        CHECK((f = fopen(argv[3], "wb")) && fwrite(out, 1, len, f) == len && !fclose(f));
        free(in);
        return 0;
    }
    uint8_t *patch, *syx;
    static int32_t a_l[128 * 40], a_r[128 * 40], b_l[128 * 40], b_r[128 * 40];
    uint32_t mod, par, acks_ok = 0, amod, ain;
    int32_t val, aval;
    if (argc < 9)
        return 2;
    patch = slurp(argv[1], &np);
    syx = slurp(argv[2], &ns);
    mod = (uint32_t)atoi(argv[3]);
    par = (uint32_t)atoi(argv[4]);
    val = atoi(argv[5]);
    amod = (uint32_t)atoi(argv[6]);
    ain = (uint32_t)atoi(argv[7]);
    aval = atoi(argv[8]);
    /* A minimal poly group exercises protocol framing independently of module parameter counts. */
    {
        uint8_t bin[8u + ENG_GROUP_REC + ENG_PANEL_BYTES] = {0};
        bin[0] = 0xA1u; bin[1] = 37u; bin[3] = 1u;
        bin[8] = 3u; bin[9] = 3u; bin[11] = 0x82u;
        CHECK(m1_valid(bin, sizeof bin));
        bin[1] = 36u; CHECK(!m1_valid(bin, sizeof bin));
        bin[9] = 0u; CHECK(!m1_valid(bin, sizeof bin));
        bin[11] = 2u; CHECK(m1_valid(bin, sizeof bin));
        bin[1] = 37u; bin[9] = 4u; CHECK(!m1_valid(bin, sizeof bin));
        bin[9] = 3u; bin[11] = 0x83u; CHECK(!m1_valid(bin, sizeof bin));
        bin[11] = 2u; bin[8] = 0x23u; CHECK(!m1_valid(bin, sizeof bin));
        bin[1] = 38u; CHECK(m1_valid(bin, sizeof bin));
        bin[8] = 0x93u; CHECK(!m1_valid(bin, sizeof bin));
        bin[8] = 0x20u; CHECK(!m1_valid(bin, sizeof bin));
        bin[8] = 0x89u; CHECK(!m1_valid(bin, sizeof bin));
        bin[8] = 3u; bin[10] = 0xC2u; CHECK(!m1_valid(bin, sizeof bin));
        bin[1] = 39u; CHECK(m1_valid(bin, sizeof bin));
        bin[10] = 0x42u; CHECK(!m1_valid(bin, sizeof bin));
        bin[10] = 0xC3u; CHECK(!m1_valid(bin, sizeof bin));
    }
    /* reference: direct load + parameter */
    CHECK(eng_load(patch, (uint32_t)np) == 0);
    eng_set_param(mod, par, val);
    eng_set_att(amod, ain, aval);
    run(a_l, a_r);
    eng_all_notes_off();
    /* protocol: the frames, then the same render */
    (void)eng_load(patch, 8);                                 /* anything: the upload must replace it */
    while (at < ns) {
        long start = at + 1, end = start;
        CHECK(syx[at] == 0xF0);
        while (syx[end] != 0xF7)
            end++;
        CHECK(m1_handle(syx + start, (uint32_t)(end - start)) == 1);
        at = end + 1;
    }
    { uint32_t origin_frames = 0;
    for (i = 0; i < (long)nreplies; i++) {
        uint8_t p[8];
        uint32_t n = m1_unpack7(replies[i] + 5, reply_len[i] - 6u, p, sizeof p);
        if (replies[i][4] == R_PATTERN_ORIGIN) {
            CHECK(n == 6u && p[0] == 255u && p[1] == origin_frames && !p[2] && !p[3] && !p[4] && !p[5]);
            origin_frames++;
            continue;
        }
        CHECK(replies[i][4] == R_ACK && n >= 4u);
        CHECK(p[2] == S_OK);
        acks_ok++;
    }
    CHECK(origin_frames == 2u); }
    CHECK(applied == 1);
    CHECK(m1_cur_len == (uint32_t)np || (patch[1] < ENG_COUNTED && m1_cur[1] == ENG_UPGRADED));   /* (an older format's: upgraded) */
    run(b_l, b_r);
    CHECK(memcmp(a_l, b_l, sizeof a_l) == 0 && memcmp(a_r, b_r, sizeof a_r) == 0);
    /* the stored copy carries the live parameter */
    {
        uint32_t at2 = m1_record(mod) + eng_rec_head(m1_cur[1]) + 4u * par;
        uint32_t at3 = eng_rec_block(m1_cur, m1_record(amod)) + 4u * ain;
        if (m1_cur[1] >= ENG_COUNTED) {                       /* (format 51: written out whole by the edit, eng_rec_matrix) */
            CHECK(!(m1_cur[m1_record(amod) + 1u] & ENG_REC_TEMPLATE) && m1_cur[at3 - 4u * ain] == ENG_PRES_ALL);
            at3++;
        }
        CHECK((int32_t)((uint32_t)m1_cur[at2] | (uint32_t)m1_cur[at2 + 1] << 8 | (uint32_t)m1_cur[at2 + 2] << 16 | (uint32_t)m1_cur[at2 + 3] << 24) == val);
        CHECK((int32_t)((uint32_t)m1_cur[at3] | (uint32_t)m1_cur[at3 + 1] << 8 | (uint32_t)m1_cur[at3 + 2] << 16 | (uint32_t)m1_cur[at3 + 3] << 24) == aval);
    }
    /* a corrupted commit is refused and the old patch keeps running */
    nreplies = 0;
    {
        uint8_t bad[8] = {0x7D, 0x4D, 0x31, C_COMMIT, 0, 0, 0, 0};
        CHECK(m1_handle(bad, sizeof bad) == 1);
        CHECK(nreplies == 1);
    }
    /* DIAG: a page of 32 bytes fits a reply (m1_reply's frame), the last is short, past the end only the page byte */
    {
        uint32_t pg;
        for (pg = 0; pg < 3u; pg++) {
            uint8_t q[6] = {0x7D, 0x4D, 0x31, C_DIAG, (uint8_t)pg, 0}, p[40];   /* (the page byte packed: two septets) */
            uint32_t n;
            nreplies = 0;
            CHECK(m1_handle(q, sizeof q) == 1);
            CHECK(nreplies == 1 && replies[0][4] == R_DIAG);
            n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
            CHECK(n == (pg == 0u ? 33u : pg == 1u ? 8u : 1u) && p[0] == pg && (n < 2u || p[1] == pg * 32u));
        }
    }
    /* LIVE (no payload): the hook, and no reply (it comes every 2 s) */
    {
        uint8_t q[4] = {0x7D, 0x4D, 0x31, C_LIVE};
        nreplies = 0;
        CHECK(m1_handle(q, sizeof q) == 1);
        CHECK(live_calls == 1 && live_paused_arg == 0u && nreplies == 0);
    }
    /* LIVE paused (#200): its byte reaches the hook (the editor's patch is over the budget), and still no reply */
    {
        uint8_t q[16] = {0x7D, 0x4D, 0x31, C_LIVE}, one = 1;
        uint32_t n = 4u + m1_pack7(&one, 1u, q + 4);
        nreplies = 0;
        CHECK(m1_handle(q, n) == 1);
        CHECK(live_calls == 2 && live_paused_arg == 1u && nreplies == 0);
    }
    /* PRESET_LIVE (#1545): begin names the device; end carries the name (non-printing bytes read as spaces, 16 at most);
     * a frame without its device byte reaches no hook; never a reply */
    {
        uint8_t b[2] = {1, 3}, e[20] = {0, 3, 'B', 'a', 's', 's', 1, 'X', 'Y', 'Z', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'};
        uint8_t q[40] = {0x7D, 0x4D, 0x31, C_PRESET_LIVE};
        uint32_t n = 4u + m1_pack7(b, sizeof b, q + 4);
        nreplies = 0;
        CHECK(m1_handle(q, n) == 1);
        CHECK(live_begins == 1u && live_ends == 0u && live_dev == 3u && live_name[0] == 0 && nreplies == 0);
        n = 4u + m1_pack7(e, sizeof e, q + 4);
        CHECK(m1_handle(q, n) == 1);
        CHECK(live_begins == 1u && live_ends == 1u && live_dev == 3u && strcmp(live_name, "Bass XYZABCDEFGH") == 0 && nreplies == 0);
        n = 4u + m1_pack7(b, 1u, q + 4);
        CHECK(m1_handle(q, n) == 1);
        CHECK(live_begins == 1u && live_ends == 1u && nreplies == 0);
    }
    /* PRESET_LOAD (feature bit 48, D-1698): device, key u32 LE, name[16] reach the hook; ACK(PRESET_LOAD, 0) carries its
     * status as it is; a frame short of the name is refused (S_RANGE) before the hook */
    {
        uint8_t pl[21] = {2, 0x78, 0x56, 0x34, 0x12, 'Z', 'Z', ' ', 'D', 'R', 'A', 'W', 'E', 'R'}, p[8];
        uint32_t n;
        nreplies = 0;
        pload_rc = S_OK;
        CHECK(send_frame(C_PRESET_LOAD, pl, sizeof pl) == 1 && pload_calls == 1u && pload_dev == 2u && pload_key == 0x12345678u
              && strcmp(pload_name, "ZZ DRAWER") == 0);
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(nreplies == 1 && replies[0][4] == R_ACK && n == 4u && p[0] == C_PRESET_LOAD && p[1] == 0u && p[2] == S_OK);
        pload_rc = S_MISSING;
        nreplies = 0;
        CHECK(send_frame(C_PRESET_LOAD, pl, sizeof pl) == 1 && pload_calls == 2u);
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(nreplies == 1 && n == 4u && p[0] == C_PRESET_LOAD && p[2] == S_MISSING);
        nreplies = 0;
        CHECK(send_frame(C_PRESET_LOAD, pl, sizeof pl - 1u) == 1 && pload_calls == 2u);
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(nreplies == 1 && n == 4u && p[0] == C_PRESET_LOAD && p[2] == S_RANGE);
    }
    /* HELLO: INFO with feature bit 8 (sandbox mode, INFO byte 6) and MENU > MIDI OUT in flag bit 2 */
    {
        uint8_t q[4] = {0x7D, 0x4D, 0x31, C_HELLO}, p[32];
        uint32_t n;
        nreplies = 0;
        CHECK(m1_handle(q, sizeof q) == 1 && nreplies == 4 && replies[0][4] == R_INFO && replies[1][4] == R_TEMPO_NOW);
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(n == 28u && p[7] == ENG_PATCH_COMPAT_VERSION && p[8] == ENG_PATCH_VERSION && p[12] == M1_FEATURES3 && p[13] == ENG_BUFFER_ALLOCATION && p[14] == M1_FEATURES4
              && p[26] == M1_FEATURES6 && (p[26] & 2u) && (p[26] & 8u));   /* (byte 26, feature bits 40..47, 1.34: bit 41
                                                    * the drawer rebuild, bit 43 EFFECTS) */
        CHECK(p[20] == 3u && p[21] == 0x78u && p[22] == 0x56u && p[23] == 0x34u && p[24] == 0x12u);   /* #602: the font area's flags and id */
        CHECK((p[25] & M1_FEATURES5) == M1_FEATURES5 && (p[25] & 1u));   /* (byte 25 bit 0: a card holding its track is its device, #1202 K2) */
        CHECK(p[25] & 64u);                                   /* (byte 25 bit 6, feature bit 38: a user preset takes a same-named factory preset's place, D-1235) */
        CHECK(p[25] & 128u);                                  /* (byte 25 bit 7, feature bit 39: MUTE / MUTE_NOW carry the drum row mutes, #1510) */
        { uint32_t j; uint8_t origin[6];
          for (j = 0; j < 2u; j++) {
              CHECK(replies[j + 2u][4] == R_PATTERN_ORIGIN);
              CHECK(m1_unpack7(replies[j + 2u] + 5, reply_len[j + 2u] - 6u, origin, sizeof origin) == 6u);
              CHECK(origin[0] == 255u && origin[1] == j && !origin[2] && !origin[3] && !origin[4] && !origin[5]);
          } }

        CHECK(p[9] == M1_FW_MAJOR && p[10] == M1_FW_MINOR && p[11] == M1_FW_PATCH);   /* #216: the firmware's version */
        CHECK(p[5] == M1_FEATURES && p[6] == M1_FEATURES2 && (p[3] & M1_INFO_MIDI_OUT));
        midi_out_on = 0;
        nreplies = 0;
        CHECK(m1_handle(q, sizeof q) == 1 && nreplies == 4);
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(n == 28u && p[7] == ENG_PATCH_COMPAT_VERSION && p[8] == ENG_PATCH_VERSION && p[14] == M1_FEATURES4);
        CHECK(!(p[3] & M1_INFO_MIDI_OUT));
        midi_out_on = 1;
        /* #702: EDITOR at IGNORE is flag bit 3; at ALLOW the bit is clear (as in older firmware) */
        CHECK(!(p[3] & M1_INFO_EDITOR_IGNORE));
        editor_ignore_on = 1;
        nreplies = 0;
        CHECK(m1_handle(q, sizeof q) == 1 && nreplies == 4);
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(n == 28u && (p[3] & M1_INFO_EDITOR_IGNORE) && (p[3] & M1_INFO_MIDI_OUT) && p[14] == M1_FEATURES4);
        editor_ignore_on = 0;
        CHECK(p[14] & 4u);                                    /* #915: feature bit 26, the factory region's commands */
        CHECK(p[14] & 8u);                                    /* #1107: feature bit 27, MASTER_EQ */
        CHECK(p[14] & 32u);                                   /* #1067: feature bit 29, PADS and PADS_NOW */
        {                                                     /* MASTER_EQ reaches main.c's hook with its bytes; the reply's layout */
            static const uint8_t set[4] = {0xFAu, 0u, 4u, 26u};   /* (LOW -3 dB, HIGH +2 dB, MID FREQ 2 kHz) */
            uint8_t r[8];
            nreplies = 0;
            CHECK(send_frame(C_MASTER_EQ, set, 4u) == 1 && nreplies == 1u && replies[0][4] == R_MASTER_EQ);
            CHECK(m1_unpack7(replies[0] + 5, reply_len[0] - 6u, r, sizeof r) == 5u && r[0] == 0u && !memcmp(r + 1, set, 4u));
            nreplies = 0;
            CHECK(send_frame(C_MASTER_EQ, set, 0u) == 1 && nreplies == 1u);
            CHECK(m1_unpack7(replies[0] + 5, reply_len[0] - 6u, r, sizeof r) == 5u && r[0] == 0u && !memcmp(r + 1, set, 4u));
        }
    }
#ifndef PROTO_TEST_FACTORY
    /* the factory region's commands (#915, D-490): the frames reach the hooks with their fields; the answers' layout */
    {
        uint8_t pl[3u + 256u], p[140];
        uint32_t n, k;
        nreplies = 0;
        CHECK(send_frame(C_FACT_INFO, pl, 0) == 1 && nreplies == 1 && replies[0][4] == R_FACT_INFO);
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(n == 26u && p[0] == 0 && p[20] == 60u && p[25] == 75u);
        nreplies = 0;
        CHECK(send_frame(C_FACT_BEGIN, pl, 0) == 1 && fact_begins == 1 && nreplies == 1 && replies[0][4] == R_ACK);
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(n == 4u && p[0] == C_FACT_BEGIN && p[2] == S_OK);
        pl[0] = 7;                                              /* sector 7, offset 0x0300, 256 bytes */
        pl[1] = 0x00;
        pl[2] = 0x03;
        for (k = 0; k < 256u; k++)
            pl[3u + k] = (uint8_t)(k ^ 0x5Au);
        nreplies = 0;
        CHECK(send_frame(C_FACT_WRITE, pl, 3u + 256u) == 1 && fact_sector == 7u && fact_off == 0x300u && fact_n == 256u &&
              fact_data[255] == (uint8_t)(255u ^ 0x5Au));
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(nreplies == 1 && n == 4u && p[0] == C_FACT_WRITE && p[1] == 7u && p[2] == S_OK && p[3] == 3u);
        nreplies = 0;
        CHECK(send_frame(C_FACT_WRITE, pl, 3u) == 1);           /* (no bytes: refused before the hook) */
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(n == 4u && p[0] == C_FACT_WRITE && p[2] == S_RANGE);
        pl[0] = 5;
        nreplies = 0;
        CHECK(send_frame(C_FACT_SUM, pl, 1) == 1 && nreplies == 1 && replies[0][4] == R_FACT_SUM);
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(n == 4u && p[0] == 5u && p[1] == 1u && (p[2] | p[3] << 8) == (0xBEEFu ^ 5u));
        pl[0] = 0x10;                                           /* offset 0x0110, 100 bytes */
        pl[1] = 0x01;
        pl[2] = pl[3] = 0;
        pl[4] = 100;
        nreplies = 0;
        CHECK(send_frame(C_FACT_READ, pl, 5) == 1 && nreplies == 1 && replies[0][4] == R_FACT_DATA);
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(n == 104u && p[0] == 0x10 && p[1] == 0x01 && p[4] == 0x10 && p[103] == (uint8_t)(0x110u + 99u));
        memset(pl, 0, 64);
        pl[0] = 'M';
        nreplies = 0;
        CHECK(send_frame(C_FACT_COMMIT, pl, 64) == 1 && fact_commits == 1 && fact_hdr[0] == 'M');
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(n == 4u && p[0] == C_FACT_COMMIT && p[2] == S_OK);
        nreplies = 0;
        CHECK(send_frame(C_FACT_COMMIT, pl, 63) == 1 && fact_commits == 1);   /* (short: refused before the hook) */
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(n == 4u && p[2] == S_RANGE);
    }
#endif
    /* the font area's command (#602, font_area.c): each op reaches its hook with its fields; the answers' layout */
    {
        uint8_t pl[4u + 256u], p[16];
        uint32_t n, k;
        pl[0] = 1;
        nreplies = 0;
        CHECK(send_frame(C_FONT, pl, 1) == 1 && font_begins == 1 && nreplies == 1 && replies[0][4] == R_ACK);
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(n == 4u && p[0] == C_FONT && p[1] == 1u && p[2] == S_OK);
        pl[0] = 2;                                              /* sector 6, offset 0x0200, 256 bytes */
        pl[1] = 6;
        pl[2] = 0x00;
        pl[3] = 0x02;
        for (k = 0; k < 256u; k++)
            pl[4u + k] = (uint8_t)(k ^ 0xA5u);
        nreplies = 0;
        CHECK(send_frame(C_FONT, pl, 4u + 256u) == 1 && font_sector == 6u && font_off == 0x200u && font_n == 256u &&
              font_data[255] == (uint8_t)(255u ^ 0xA5u));
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(nreplies == 1 && n == 4u && p[0] == C_FONT && p[1] == 2u && p[2] == S_OK && p[3] == 6u);
        nreplies = 0;
        CHECK(send_frame(C_FONT, pl, 4u) == 1 && font_n == 256u);   /* (no bytes: refused before the hook) */
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(n == 4u && p[0] == C_FONT && p[1] == 2u && p[2] == S_RANGE);
        pl[0] = 3;
        pl[1] = 9;
        nreplies = 0;
        CHECK(send_frame(C_FONT, pl, 2) == 1 && nreplies == 1 && replies[0][4] == R_FONT_SUM);
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(n == 4u && p[0] == 9u && p[1] == 1u && (p[2] | p[3] << 8) == (0xCAFEu ^ 9u));
        pl[1] = 10;                                             /* (past the area: not ok) */
        nreplies = 0;
        CHECK(send_frame(C_FONT, pl, 2) == 1 && nreplies == 1);
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(n == 4u && p[0] == 10u && p[1] == 0u);
        memset(pl, 0, sizeof pl);
        pl[0] = 4;
        pl[1] = 'M';
        nreplies = 0;
        CHECK(send_frame(C_FONT, pl, 65) == 1 && font_commits == 1 && font_hdr[0] == 'M');
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(n == 4u && p[0] == C_FONT && p[1] == 4u && p[2] == S_OK);
        nreplies = 0;
        CHECK(send_frame(C_FONT, pl, 64) == 1 && font_commits == 1);   /* (short: refused before the hook) */
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(n == 4u && p[1] == 4u && p[2] == S_RANGE);
        pl[0] = 9;                                              /* (no such op) */
        nreplies = 0;
        CHECK(send_frame(C_FONT, pl, 1) == 1 && nreplies == 1);
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(n == 4u && p[1] == 9u && p[2] == S_RANGE);
    }
    /* EFFECTS (#1546, feature bit 43): LIST answers one EFFECT per definition; PUT, DEL and GET reach their hooks with their
     * fields; DRAWER_NOW's layout */
    {
        uint8_t pl[9u + 256u], p[300];
        uint32_t n, k, i;
        nreplies = 0;
        pl[0] = 0;                                              /* LIST */
        CHECK(send_frame(C_EFFECTS, pl, 1) == 1 && nreplies == 3);
        for (k = 0; k < 3u; k++) {
            uint32_t s = 0x10203040u + k, id = k ? 100u + k : 0u;
            n = m1_unpack7(replies[k] + 5, reply_len[k] - 6u, p, sizeof p);
            CHECK(replies[k][4] == R_EFFECT && n == 30u && p[0] == 0u && (uint32_t)(p[1] | p[2] << 8) == k && (p[3] | p[4] << 8) == 3);
            CHECK(((uint32_t)p[5] | (uint32_t)p[6] << 8 | (uint32_t)p[7] << 16 | (uint32_t)p[8] << 24) == s
                  && (uint32_t)(p[9] | p[10] << 8) == id && (uint32_t)(p[11] | p[12] << 8) == 30u + k && p[13] == (k ? 2u : 1u));
            CHECK(p[14] == (uint8_t)('E' + k) && p[18] == (uint8_t)('T' + k) && p[19] == 0u && p[29] == 'Z');
        }
        fx_count = 0;                                           /* (none: no frames) */
        nreplies = 0;
        CHECK(send_frame(C_EFFECTS, pl, 1) == 1 && nreplies == 0);
        fx_count = 4;                                           /* (one vanished under the list: the list ends there) */
        fx_gone = 2;
        CHECK(send_frame(C_EFFECTS, pl, 1) == 1 && nreplies == 2);
        n = m1_unpack7(replies[1] + 5, reply_len[1] - 6u, p, sizeof p);
        CHECK(n == 30u && (p[1] | p[2] << 8) == 1u && (p[3] | p[4] << 8) == 4u);
        fx_count = 3;
        fx_gone = 0xFFFFu;
        pl[0] = 1;                                              /* PUT 0x0BADCAFE, total 600, offset 256, 256 bytes */
        pl[1] = 0xFE, pl[2] = 0xCA, pl[3] = 0xAD, pl[4] = 0x0B;
        pl[5] = 600u & 0xFFu, pl[6] = 600u >> 8;
        pl[7] = 0x00, pl[8] = 0x01;
        for (i = 0; i < 256u; i++)
            pl[9u + i] = (uint8_t)(i ^ 0xC3u);
        nreplies = 0;
        CHECK(send_frame(C_EFFECTS, pl, 9u + 256u) == 1 && fx_puts == 1u && fx_put_st == 0x0BADCAFEu && fx_put_total == 600u
              && fx_put_off == 256u && fx_put_n == 256u && fx_put_data[0] == 0xC3u && fx_put_data[255] == (uint8_t)(255u ^ 0xC3u));
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(nreplies == 1 && replies[0][4] == R_ACK && n == 4u && p[0] == C_EFFECTS && p[1] == 1u && p[2] == S_OK);
        fx_put_rc = S_FULL;                                     /* (the hook's status, as it is) */
        nreplies = 0;
        CHECK(send_frame(C_EFFECTS, pl, 9u + 88u) == 1 && fx_puts == 2u && fx_put_n == 88u);
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(n == 4u && p[0] == C_EFFECTS && p[1] == 1u && p[2] == S_FULL);
        fx_put_rc = S_OK;
        nreplies = 0;
        CHECK(send_frame(C_EFFECTS, pl, 8u) == 1 && fx_puts == 2u);   /* (short: refused before the hook) */
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(nreplies == 1 && n == 4u && p[0] == C_EFFECTS && p[1] == 1u && p[2] == S_RANGE);
        pl[0] = 2;                                              /* DEL 0x0BADCAFE, force 1 */
        pl[5] = 1;
        nreplies = 0;
        CHECK(send_frame(C_EFFECTS, pl, 6) == 1 && fx_dels == 1u && fx_del_st == 0x0BADCAFEu && fx_del_force == 1u);
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(nreplies == 1 && n == 4u && p[0] == C_EFFECTS && p[1] == 2u && p[2] == S_OK);
        nreplies = 0;                                           /* (no force byte: force 0) */
        CHECK(send_frame(C_EFFECTS, pl, 5) == 1 && fx_dels == 2u && fx_del_force == 0u);
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(n == 4u && p[1] == 2u && p[2] == S_USED);
        nreplies = 0;
        CHECK(send_frame(C_EFFECTS, pl, 4) == 1 && fx_dels == 2u);   /* (short: refused before the hook) */
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(nreplies == 1 && n == 4u && p[1] == 2u && p[2] == S_RANGE);
        pl[0] = 3;                                              /* GET 0x55AA1234 at 0, 256 and 512 (600 bytes) */
        pl[1] = 0x34, pl[2] = 0x12, pl[3] = 0xAA, pl[4] = 0x55;
        for (k = 0; k < 3u; k++) {
            uint32_t off = 256u * k, want = k < 2u ? 256u : 88u;
            pl[5] = (uint8_t)off, pl[6] = (uint8_t)(off >> 8);
            nreplies = 0;
            CHECK(send_frame(C_EFFECTS, pl, 7) == 1 && nreplies == 1 && replies[0][4] == R_EFFECT);
            n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
            CHECK(n == 9u + want && p[0] == 3u && p[1] == 0x34 && p[2] == 0x12 && p[3] == 0xAA && p[4] == 0x55
                  && (p[5] | p[6] << 8) == 600 && (uint32_t)(p[7] | p[8] << 8) == off);
            for (i = 0; i < want; i++)
                CHECK(p[9u + i] == (uint8_t)((off + i) * 7u + 3u));
        }
        pl[1] = 0x35;                                           /* (none: total 0xFFFF, no bytes) */
        pl[5] = pl[6] = 0;
        nreplies = 0;
        CHECK(send_frame(C_EFFECTS, pl, 7) == 1 && nreplies == 1 && replies[0][4] == R_EFFECT);
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(n == 9u && p[0] == 3u && p[1] == 0x35 && (p[5] | p[6] << 8) == 0xFFFFu && (p[7] | p[8] << 8) == 0u);
        nreplies = 0;
        CHECK(send_frame(C_EFFECTS, pl, 6) == 1 && nreplies == 0);   /* (short: no answer) */
        nreplies = 0;
        m1_drawer_now(5, 0xA1B2C3D4u, "DRAWER PRESET 16");     /* DRAWER_NOW: op 4, device, key, name (16, no terminator) */
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(nreplies == 1 && replies[0][4] == R_EFFECT && n == 22u && p[0] == 4u && p[1] == 5u && p[2] == 0xD4 && p[3] == 0xC3
              && p[4] == 0xB2 && p[5] == 0xA1 && !memcmp(p + 6, "DRAWER PRESET 16", 16));
        nreplies = 0;
        m1_drawer_now(0, 7u, "WARM");
        n = m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p);
        CHECK(nreplies == 1 && n == 22u && p[0] == 4u && p[1] == 0u && p[2] == 7u && !p[3] && !p[4] && !p[5]
              && !memcmp(p + 6, "WARM", 4) && !p[10] && !p[21]);
    }
    /* ARMS (#191, feature bit 20): the editor's armed set, u32 LE words, as the FM-1's own; no reply, no ARMS_NOW. Two words
     * from an editor before feature bit 21, ENG_MSET_WORDS from one after (#721: modules 0..127) */
    {
        uint8_t q[40] = {0x7D, 0x4D, 0x31, C_ARMS}, pl[16] = {0};
        uint32_t n, mods = 0, k;
        for (k = 0; k < (uint32_t)eng_nmodules() && k < 32u; k++)
            mods |= 1u << k;
        pl[0] = 0x05u;                                         /* modules 0 and 2 */
        n = 4u + m1_pack7(pl, 8u, q + 4);
        nreplies = 0;
        CHECK(m1_handle(q, n) == 1 && arms_calls == 1 && nreplies == 0 && eng_arm_mask_get().w[0] == (0x05u & mods)
              && !eng_arm_mask_get().w[1] && !arms_last.w[2] && !arms_last.w[3]);
        pl[0] = 0;
        n = 4u + m1_pack7(pl, 8u, q + 4);
        CHECK(m1_handle(q, n) == 1 && arms_calls == 2 && nreplies == 0 && !mset_any(eng_arm_mask_get()));
        n = 4u + m1_pack7(pl, 7u, q + 4);                      /* (too short: nothing) */
        CHECK(m1_handle(q, n) == 1 && arms_calls == 2);
        pl[0] = 0x05u;                                         /* the wide form: modules 0, 2, 64 and 127 */
        pl[8] = 0x01u;
        pl[15] = 0x80u;
        n = 4u + m1_pack7(pl, 16u, q + 4);
        CHECK(m1_handle(q, n) == 1 && arms_calls == 3 && nreplies == 0 && arms_last.w[0] == 5u && arms_last.w[1] == 0u
              && arms_last.w[2] == 1u && arms_last.w[3] == 0x80000000u && eng_arm_mask_get().w[0] == (0x05u & mods));
        memset(pl, 0, sizeof pl);
        n = 4u + m1_pack7(pl, 16u, q + 4);
        CHECK(m1_handle(q, n) == 1 && arms_calls == 4 && !mset_any(eng_arm_mask_get()));
    }
    /* TEMPO (D-907, feature bit 16): GLOBAL at a tempo, PATCH; Main's tempo shows what plays, the patch keeps its own */
    {
        int m = eng_find(T_FM1);
        uint8_t q[16] = {0x7D, 0x4D, 0x31, C_TEMPO}, pl[4], p[8];
        uint32_t n, rec, own;
        CHECK(m >= 0);
        rec = m1_record((uint32_t)m) + eng_rec_head(m1_cur[1]) + 4u * FM1_P_TEMPO;
        own = FM1_P_TEMPO < eng_rec_npar(m1_cur, m1_record((uint32_t)m))   /* (a counted record may leave it out at its default) */
            ? (uint32_t)m1_cur[rec] | (uint32_t)m1_cur[rec + 1] << 8 | (uint32_t)m1_cur[rec + 2] << 16 | (uint32_t)m1_cur[rec + 3] << 24
            : (uint32_t)DEFS[T_FM1].pdef[FM1_P_TEMPO];
        pl[0] = 0; pl[1] = 133; pl[2] = 0;                     /* GLOBAL at 133 */
        n = 4u + m1_pack7(pl, 3u, q + 4);
        nreplies = 0;
        CHECK(m1_handle(q, n) == 1 && tempo_calls == 1 && nreplies == 0);
        CHECK(gt_patch == 0u && gt_bpm == 133u && eng_tempo_global_get() == 133u && eng_get_param((uint32_t)m, FM1_P_TEMPO) == 133 << 16);
        CHECK(!eng_tempo_moved());                             /* (the editor's own: not told back) */
        {                                                      /* an older editor's PARAM on Main's tempo: the global tempo, the patch keeps its own */
            uint8_t pp[6] = {(uint8_t)m, FM1_P_TEMPO, 0, 0, 140, 0}, fq[16] = {0x7D, 0x4D, 0x31, C_PARAM};
            uint32_t w = 4u + m1_pack7(pp, 6u, fq + 4);
            CHECK(m1_handle(fq, w) == 1 && eng_tempo_global_get() == 140u);
            CHECK(FM1_P_TEMPO >= eng_rec_npar(m1_cur, m1_record((uint32_t)m)) || ((uint32_t)m1_cur[rec] | (uint32_t)m1_cur[rec + 1] << 8 | (uint32_t)m1_cur[rec + 2] << 16 | (uint32_t)m1_cur[rec + 3] << 24) == own);
            CHECK(gt_poll(2000u, 1) & 1u);                     /* (main.c then tells the editor: TEMPO_NOW) */
            nreplies = 0;
            m1_tempo_now();
            CHECK(nreplies == 1 && replies[0][4] == R_TEMPO_NOW && m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p) == 4u
                  && p[0] == 0u && p[1] == 140u && p[2] == 0u && p[3] == METER_DEFAULT);   /* (the 4th: the time signature, #1011) */
        }
        pl[0] = 1; pl[1] = 0; pl[2] = 0;                       /* PATCH (the global tempo stays) */
        n = 4u + m1_pack7(pl, 3u, q + 4);
        CHECK(m1_handle(q, n) == 1 && gt_patch == 1u && gt_bpm == 140u && eng_tempo_global_get() == 0u);
        CHECK((uint32_t)eng_get_param((uint32_t)m, FM1_P_TEMPO) == own);
        eng_set_param((uint32_t)m, FM1_P_TEMPO, 141 << 16);    /* PATCH: an edit is the patch's own again */
        m1_patch_param((uint32_t)m, FM1_P_TEMPO, 141 << 16);
        CHECK(((uint32_t)m1_cur[rec] | (uint32_t)m1_cur[rec + 1] << 8 | (uint32_t)m1_cur[rec + 2] << 16 | (uint32_t)m1_cur[rec + 3] << 24) == 141u << 16);
        m1_patch_param((uint32_t)m, FM1_P_TEMPO, (int32_t)own);
        eng_set_param((uint32_t)m, FM1_P_TEMPO, (int32_t)own);
        CHECK(m1_handle(q, 5) == 1 && tempo_calls == 2);       /* (too short: not taken) */
        pl[0] = 1; pl[1] = 0; pl[2] = 0; pl[3] = 6;            /* the time signature as a 4th byte (#1011): 9/8 */
        n = 4u + m1_pack7(pl, 4u, q + 4);
        CHECK(m1_handle(q, n) == 1 && tempo_calls == 3 && gt_meter == 6u && eng_meter_get() == 6u && gt_patch == 1u);
        n = 4u + m1_pack7(pl, 3u, q + 4);                      /* without it (an editor before #1011): the meter stays */
        CHECK(m1_handle(q, n) == 1 && tempo_calls == 4 && gt_meter == 6u);
        nreplies = 0;
        m1_tempo_now();
        CHECK(nreplies == 1 && m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p) == 4u && p[3] == 6u);
        pl[3] = 200;                                           /* out of range: the meter stays */
        n = 4u + m1_pack7(pl, 4u, q + 4);
        CHECK(m1_handle(q, n) == 1 && tempo_calls == 5 && gt_meter == 6u);
        pl[3] = METER_DEFAULT;
        n = 4u + m1_pack7(pl, 4u, q + 4);
        CHECK(m1_handle(q, n) == 1 && gt_meter == METER_DEFAULT && eng_meter_get() == METER_DEFAULT);
        printf("tempo ok\n");
    }
    /* SANDBOX: the frame web/src/protocol.ts made (golden.ts), parsed field by field; one byte short: not taken, no reply */
    if (argc > 11) {
        long nsb;
        uint8_t *sb = slurp(argv[11], &nsb);
        CHECK(nsb > 6 && sb[0] == 0xF0 && sb[nsb - 1] == 0xF7);
        nreplies = 0;
        CHECK(m1_handle(sb + 1, (uint32_t)nsb - 2u) == 1 && nreplies == 0 && sb_calls == 1);
        CHECK(sb_got.rows == 7u && sb_got.index == 2u && sb_got.count == 5u);
        CHECK(!strcmp(sb_got.patch, "SOL 29N XL") && !strcmp(sb_got.dev, "Sol filter") && !strcmp(sb_got.page, "FILTER 1/2"));
        CHECK(!strcmp(sb_got.label[0], "Cutoff") && !strcmp(sb_got.value[0], "2.40") && !strcmp(sb_got.unit[0], "kHz")
              && sb_got.pos[0] == 150u && sb_got.steps[0] == 0u);
        CHECK(!strcmp(sb_got.label[1], "Res") && !strcmp(sb_got.value[1], "-12") && !strcmp(sb_got.unit[1], "dB") && sb_got.pos[1] == 255u);
        CHECK(!strcmp(sb_got.label[2], "Wave") && !strcmp(sb_got.value[2], "SAW") && !sb_got.unit[2][0] && sb_got.pos[2] == 0u
              && sb_got.steps[2] == 4u);
        CHECK(!sb_got.label[3][0] && !sb_got.value[3][0]);
        CHECK(sb_got.ext && sb_got.ndev == 5u && sb_got.dev_at == 2u && sb_got.ngroup == 3u && sb_got.group_at == 1u
              && sb_got.npage == 2u && sb_got.page_at == 0u && sb_got.tempo == 300u && sb_got.flags == SB_UNSAVED
              && sb_got.armed == 0x80000005u);              /* (the fields after the rows, 1.8) */
        {                                                   /* an older editor's: up to the rows, the rest from the title */
            uint8_t d[SB_BYTES], fr[8u + (8u * SB_BYTES + 6u) / 7u];
            uint32_t w;
            memset(d, 0, sizeof d);
            d[0] = 1;
            memcpy(d + 3u + SB_PATCH + SB_DEV, "OSC 2/3", 7);
            fr[0] = 0x7D; fr[1] = 0x4D; fr[2] = 0x31; fr[3] = C_SANDBOX;
            w = 4u + m1_pack7(d, SB_BYTES, fr + 4);
            CHECK(m1_handle(fr, w) == 1 && sb_calls == 2 && nreplies == 0);
            CHECK(!sb_got.ext && sb_got.npage == 3u && sb_got.page_at == 1u && sb_got.ndev == 0u && sb_got.tempo == 0u && !sb_got.armed);
            sb_calls = 1;
        }
        {
            uint8_t d[SB_BYTES], fr[8u + (8u * SB_BYTES + 6u) / 7u];
            uint32_t w;
            memset(d, 0, sizeof d);
            fr[0] = 0x7D; fr[1] = 0x4D; fr[2] = 0x31; fr[3] = C_SANDBOX;
            w = 4u + m1_pack7(d, SB_BYTES - 1u, fr + 4);
            CHECK(m1_handle(fr, w) == 1 && sb_calls == 1 && nreplies == 0);
        }
        printf("sandbox ok\n");
    }
    if (argc > 9) {                                              /* the preset bank commands */
        long ns2;
        uint8_t *sx = slurp(argv[9], &ns2);
        long q = 0;
        uint32_t nack_ok = 0, nack_bad = 0, got_info = 0;
        nreplies = 0;
        while (q < ns2) {
            long start = q + 1, end = start;
            while (sx[end] != 0xF7)
                end++;
            CHECK(m1_handle(sx + start, (uint32_t)(end - start)) == 1);
            q = end + 1;
        }
        for (i = 0; i < (long)nreplies; i++) {
            uint8_t p[40];
            uint32_t n = m1_unpack7(replies[i] + 5, reply_len[i] - 6u, p, sizeof p);
            if (replies[i][4] == R_SLOT) {
                CHECK(n >= 24u && p[0] == 5 && p[1] == 1 && (uint32_t)(p[2] | p[3] << 8) == (uint32_t)np && strcmp((char *)p + 4, "303 ACID") == 0);
                got_info = 1;
            } else if (p[2] == S_OK) {
                nack_ok++;
            } else {
                nack_bad++;
            }
        }
        CHECK(got_info);
        CHECK(slot_writes == 1 && slot_erases == 1);          /* the bad CRC was refused */
        CHECK(nack_bad == 1);
        CHECK(nack_ok >= 4u);
        CHECK(memcmp(last_data, patch, (size_t)np) == 0 && strcmp(last_name, "303 ACID") == 0);
        printf("slot commands ok: %u acks, %u refused\n", nack_ok, nack_bad);
    }
    /* Legacy fixed-link masks (flag bit 2, written by format 17 editors) survive framing, load and live macro-range edits. */
    {
        static uint8_t flat[M1_PATCH_MAX];               /* the fixture without its device pages: the raw sections go at its end */
        uint32_t base, count = patch[2];
        CHECK(!(patch[6] & 6u)); /* this fixture has no ranges or fixed-link masks */
        memcpy(m1_cur, patch, (size_t)np);
        m1_cur_len = (uint32_t)np;
        base = m1_devices_at() ? m1_devices_at() : (uint32_t)np;
        memcpy(flat, patch, base);
        flat[6] &= (uint8_t)~32u;
        flat[7] &= (uint8_t)~ENG_FLAG_EXTRAS;              /* (the device extras go with the pages) */
        memcpy(m1_cur, flat, base);
        memset(m1_cur + base, 0, count);
        /* (the fixture's own format: a patch that uses nothing newer is written in an older one, patchbin.ts WRITE_FLOOR) */
        m1_cur[6] |= 4u;
        m1_cur[base + mod] = 1u << FILTER_I_CV;
        m1_cur_len = base + count;
        CHECK(m1_valid(m1_cur, m1_cur_len));
        CHECK(!m1_valid(m1_cur, m1_cur_len - 1));
        CHECK(eng_load(m1_cur, m1_cur_len) == 0);
        CHECK(!(E.node[mod].conn & (1u << FILTER_I_CV)));
        CHECK(inst_pool[E.node[mod].inst0].in[FILTER_I_CV] == zero_buf);
        CHECK(E.ncab == (uint32_t)(flat[4] | flat[5] << 8));
        m1_patch_range(mod, 0, par, 1, 20, 220);
        CHECK(m1_range_section() == base + count);
        CHECK(m1_valid(m1_cur, m1_cur_len));
        CHECK(m1_cur[base + mod] == (1u << FILTER_I_CV));
        CHECK(eng_load(m1_cur, m1_cur_len) == 0);
        m1_patch_range(mod, 0, par, 0, 0, 0);
        CHECK(m1_cur_len == base + count && m1_valid(m1_cur, m1_cur_len));
        m1_cur[base + mod] = 0x80; /* not a fixed input */
        CHECK(eng_load(m1_cur, m1_cur_len) != 0);
        CHECK(eng_load(flat, base) == 0);
        /* Additional input routes (flag bit 3) retain the raw CV buffer for extra destinations when the fixed link is off. */
        memcpy(m1_cur, flat, base);
        memset(m1_cur + base, 0, count);
        m1_cur[6] |= 12u;
        m1_cur[base + mod] = 1u << FILTER_I_CV;
        m1_cur_len = base + count + 5u;
        m1_cur[base + count] = 1;
        m1_cur[base + count + 1] = (uint8_t)mod;
        m1_cur[base + count + 2] = FILTER_I_CV;
        m1_cur[base + count + 3] = (1u << FILTER_P_RES) | (1u << FILTER_P_CVAMT);
        m1_cur[base + count + 4] = 0;
        CHECK(m1_valid(m1_cur, m1_cur_len));
        CHECK(!m1_valid(m1_cur, m1_cur_len - 1));
        CHECK(eng_load(m1_cur, m1_cur_len) == 0);
        CHECK(E.node[mod].input_map[FILTER_I_CV] == ((1u << FILTER_P_RES) | (1u << FILTER_P_CVAMT)));
        CHECK(!(E.node[mod].conn & (1u << FILTER_I_CV)));
        m1_patch_range(mod, 0, par, 1, 20, 220);
        CHECK(m1_range_section() == base + count + 5u);
        CHECK(m1_valid(m1_cur, m1_cur_len) && eng_load(m1_cur, m1_cur_len) == 0);
        m1_patch_range(mod, 0, par, 0, 0, 0);
        CHECK(m1_cur_len == base + count + 5u);
        m1_cur[1] = ENG_PATCH_COMPAT_VERSION - 1; CHECK(!m1_valid(m1_cur, m1_cur_len));   /* records of an older format */
        CHECK(eng_load(m1_cur, m1_cur_len) != 0); m1_cur[1] = patch[1];
        m1_cur[base + count + 2] = FILTER_I_P1;
        CHECK(eng_load(m1_cur, m1_cur_len) != 0);
        m1_cur[base + count + 2] = FILTER_I_CV;
        m1_cur[base + count + 4] = 0x80;
        CHECK(eng_load(m1_cur, m1_cur_len) != 0);
        CHECK(eng_load(flat, base) == 0);
        printf("fixed input routing and legacy patch framing ok\n");
    }
    if (argc > 10) {                                             /* the tracks' notes (#133): the steps-kit patch */
        long nk;
        uint8_t *kit = slurp(argv[10], &nk);
        int t0, t1, n0, n1;
        uint32_t base, end, devb;
        const uint32_t *w;
        CHECK((kit[6] & 16u) && !(kit[6] & 2u));                 /* notes, no ranges */
        memcpy(m1_cur, kit, (size_t)nk);
        m1_cur_len = (uint32_t)nk;
        CHECK(eng_load(m1_cur, m1_cur_len) == 0);
        CHECK(eng_steps_count() >= 2);
        t0 = eng_steps_module(0);
        t1 = eng_steps_module(1);
        n0 = eng_steps_notes((uint32_t)t0, &w);
        n1 = eng_steps_notes((uint32_t)t1, &w);
        CHECK(n0 > 0 && n1 > 0);
        {                                                        /* R_TRACK (m1_track_now): module, n, n words LE, 7-bit packed */
            uint8_t d[3u + 4u * TRACK_NOTES_MAX];
            uint32_t r0 = nreplies, len, i;
            n0 = eng_steps_notes((uint32_t)t0, &w);
            CHECK(n0 <= 100);                                    /* (a reply buffer holds 512 B) */
            m1_track_now((uint32_t)t0);
            CHECK(nreplies == r0 + 1u && reply_len[r0] > 6u);
            CHECK(replies[r0][0] == 0xF0 && replies[r0][1] == 0x7D && replies[r0][2] == 0x4D && replies[r0][3] == 0x31
                  && replies[r0][4] == R_TRACK && replies[r0][reply_len[r0] - 1u] == 0xF7);
            len = m1_unpack7(replies[r0] + 5, reply_len[r0] - 6u, d, sizeof d);
            CHECK(len == 3u + 4u * (uint32_t)n0 && d[0] == (uint8_t)t0 && d[1] == (uint8_t)n0 && d[len - 1u] == 0u);   /* (pattern 1) */
            for (i = 0; i < (uint32_t)n0; i++)
                CHECK((d[2 + 4 * i] | d[3 + 4 * i] << 8 | d[4 + 4 * i] << 16 | (uint32_t)d[5 + 4 * i] << 24) == w[i]);
            CHECK(reply_len[r0] == 6u + m1_pack7(d, len, replies[63])           /* byte for byte what m1_pack7 gives */
                  && !memcmp(replies[r0] + 5, replies[63], reply_len[r0] - 6u));
            nreplies = r0;
        }
        {                                                        /* R_ARMS_NOW (m1_arms_now, #191): the set, ENG_MSET_WORDS (8) u32 LE
                                                                  * (#721, #1286); its first 8 bytes are the oldest form (modules
                                                                  * 0..63), its first 16 1.26's (0..127) */
            uint8_t d[4u * ENG_MSET_WORDS];
            eng_mset_t s = {{0x00000005u, 0x80000001u, 0x00000001u, 0x80000000u, 0, 0, 0, 0x20000000u}};
            uint32_t r0 = nreplies;
            m1_arms_now(s);
            CHECK(nreplies == r0 + 1u && replies[r0][4] == R_ARMS_NOW && replies[r0][reply_len[r0] - 1u] == 0xF7);
            CHECK(m1_unpack7(replies[r0] + 5, reply_len[r0] - 6u, d, sizeof d) == 32u);
            CHECK(d[0] == 5u && d[1] == 0u && d[2] == 0u && d[3] == 0u && d[4] == 1u && d[5] == 0u && d[6] == 0u && d[7] == 0x80u);
            CHECK(d[8] == 1u && d[9] == 0u && d[14] == 0u && d[15] == 0x80u && d[31] == 0x20u && mset_has(s, 253u) && mset_eq(mset_read(d, ENG_MSET_WORDS), s));
            nreplies = r0;
        }
        base = m1_notes_at();
        end = eng_notes_end(m1_cur, m1_cur_len, base);
        devb = (m1_cur[6] & 32u) ? eng_devices_end(m1_cur, m1_cur_len, end) - end : 0u;   /* the device pages follow */
        if (m1_cur[7] & ENG_FLAG_EXTRAS)                          /* then the device extras (format 34) */
            devb = eng_extras_end(m1_cur, m1_cur_len, end + devb) - end;
        CHECK(end && end + devb == m1_cur_len && m1_cur[base] >= 2u);
        CHECK(eng_steps_get((uint32_t)t0, 5) == 0 && eng_steps_value((uint32_t)t0, 5) == (STEP_NOTE | STEP_VEL << 8));
        m1_patch_step((uint32_t)t0, 5, 1u);                      /* a note more: the entry grows by one word */
        CHECK(eng_steps_get((uint32_t)t0, 5) == 1 && m1_cur_len == (uint32_t)nk + 4u);
        m1_patch_stepval((uint32_t)t0, 5, 67, 30);
        CHECK(m1_valid(m1_cur, m1_cur_len) && !m1_valid(m1_cur, m1_cur_len - 1));
        m1_patch_range((uint32_t)t1, 0, STEPS_P_SWING, 1, 10, 200);   /* ranges come after the notes */
        CHECK(m1_range_section() == eng_notes_end(m1_cur, m1_cur_len, base) + devb);
        m1_patch_step((uint32_t)t0, 6, 0x80u);                   /* a tie: the note on step 5 goes on through step 6 */
        CHECK(eng_steps_get((uint32_t)t0, 6) == 0x80 && m1_cur_len == (uint32_t)nk + 4u + 6u);
        m1_patch_step((uint32_t)t0, 6, 0u);                      /* untied */
        CHECK(eng_steps_get((uint32_t)t0, 6) == 0);
        n1 = m1_cur[base];
        CHECK(eng_steps_set_notes((uint32_t)t1, 0, 0));          /* every note of a track gone: its entry goes */
        m1_patch_track((uint32_t)t1);
        CHECK(m1_cur[base] == (uint8_t)(n1 - 1) && m1_valid(m1_cur, m1_cur_len) && m1_range_section() == eng_notes_end(m1_cur, m1_cur_len, base) + devb);
        CHECK(eng_load(m1_cur, m1_cur_len) == 0);               /* SAVE keeps them: a reload plays the same notes */
        CHECK(eng_steps_value((uint32_t)t0, 5) == (67 | 30 << 8));
        CHECK(eng_steps_notes((uint32_t)t1, &w) == 0 && eng_steps_notes((uint32_t)t0, &w) == n0 + 1);
        CHECK(E.nranges == 0 || E.ranges[0].mod == (uint8_t)t1);
        {                                                        /* every track emptied: the section goes */
            int t;
            for (t = 0; t < eng_steps_count(); t++) {
                CHECK(eng_steps_set_notes((uint32_t)eng_steps_module((uint32_t)t), 0, 0));
                m1_patch_track((uint32_t)eng_steps_module((uint32_t)t));
            }
            CHECK(!(m1_cur[6] & 16u) && m1_valid(m1_cur, m1_cur_len));
            m1_patch_step((uint32_t)t1, 0, 3u);                  /* and comes back with one track's entry */
            CHECK((m1_cur[6] & 16u) && m1_cur[base] == 1u && m1_cur[base + 1u] == (uint8_t)t1 && m1_valid(m1_cur, m1_cur_len));
            CHECK(eng_load(m1_cur, m1_cur_len) == 0 && eng_steps_get((uint32_t)t1, 0) == 3);
        }
        m1_cur[base + 1u] = 0;                                   /* an entry that names a module that is not a Steps module */
        if (eng_steps_module(0) != 0)
            CHECK(eng_load(m1_cur, m1_cur_len) != 0);
        m1_cur[1] = 30;                                          /* format 30 had step values there */
        CHECK(!m1_valid(m1_cur, m1_cur_len));
        printf("track notes ok\n");
    }
    if (argc > 13 && patterns_test(argv[12], argv[13]))         /* format 48: the patterns and songs */
        return 1;
    if (argc > 14 && locks_test(argv[14]))                      /* format 49: the P-locks (#524) */
        return 1;
    {   /* the presets (#195): PUT, PRESETS, GET, DEL, the full store, PRESET_STORED */
        uint8_t pl[4 + 16 + 1 + 4 * 177], fr[8 + (8 * sizeof pl + 6) / 7], got[sizeof pl];
        uint32_t w, k, n0;
        int32_t vals[3] = {65536, -2, 123456};
        memset(pl, 0, sizeof pl);
        pl[0] = 0x78; pl[1] = 0x56; pl[2] = 0x34; pl[3] = 0x12;   /* structure 0x12345678 */
        memcpy(pl + 4, "GLASS", 5);
        pl[20] = 3;
        for (k = 0; k < 3u; k++) {
            uint32_t x = (uint32_t)vals[k];
            pl[21 + 4 * k] = (uint8_t)x; pl[22 + 4 * k] = (uint8_t)(x >> 8); pl[23 + 4 * k] = (uint8_t)(x >> 16); pl[24 + 4 * k] = (uint8_t)(x >> 24);
        }
        fr[0] = 0x7D; fr[1] = 0x4D; fr[2] = 0x31; fr[3] = C_PRESET_PUT;
        w = 4 + m1_pack7(pl, 21 + 12, fr + 4);
        n0 = nreplies;
        CHECK(m1_handle(fr, w) == 1 && nreplies == n0 + 1 && replies[n0][4] == R_ACK);
        CHECK(m1_unpack7(replies[n0] + 5, reply_len[n0] - 6, got, sizeof got) >= 3 && got[0] == C_PRESET_PUT && got[2] == S_OK);
        fr[3] = C_PRESETS;
        n0 = nreplies;
        CHECK(m1_handle(fr, 4) == 1 && nreplies == n0 + 1 && replies[n0][4] == R_PRESET);
        CHECK(m1_unpack7(replies[n0] + 5, reply_len[n0] - 6, got, sizeof got) >= 23 && got[1] == 1 && !memcmp(got + 6, "GLASS", 5) && got[22] == 3);
        fr[3] = C_PRESET_GET;
        w = 4 + m1_pack7(pl, 20, fr + 4);
        n0 = nreplies;
        CHECK(m1_handle(fr, w) == 1 && replies[n0][4] == R_PRESET_DATA);
        CHECK(m1_unpack7(replies[n0] + 5, reply_len[n0] - 6, got, sizeof got) >= 33 && got[20] == 3 && !memcmp(got + 21, pl + 21, 12));
        fr[3] = C_PRESET_DEL;
        n0 = nreplies;
        CHECK(m1_handle(fr, w) == 1 && m1_unpack7(replies[n0] + 5, reply_len[n0] - 6, got, sizeof got) >= 3 && got[2] == S_OK);
        n0 = nreplies;
        CHECK(m1_handle(fr, w) == 1 && m1_unpack7(replies[n0] + 5, reply_len[n0] - 6, got, sizeof got) >= 3 && got[2] == S_MISSING);
        fr[3] = C_PRESET_GET;
        n0 = nreplies;
        CHECK(m1_handle(fr, w) == 1 && m1_unpack7(replies[n0] + 5, reply_len[n0] - 6, got, sizeof got) >= 21 && got[20] == 0xFF);
        {   /* #485: 176 values (Cassia 1 has 119 rows) go both ways whole, 177 are refused; the frame fits the USB buffer */
            nreplies = 0;
            fr[3] = C_PRESET_PUT;
            pl[20] = 176;
            for (k = 0; k < 4u * 177u; k++)
                pl[21 + k] = (uint8_t)(k * 7u + 1u);
            w = 4 + m1_pack7(pl, 21 + 4 * 176, fr + 4);
            n0 = nreplies;
            CHECK(w <= 1024u && m1_handle(fr, w) == 1 && m1_unpack7(replies[n0] + 5, reply_len[n0] - 6, got, sizeof got) >= 3 && got[2] == S_OK);
            fr[3] = C_PRESET_GET;
            w = 4 + m1_pack7(pl, 20, fr + 4);
            n0 = nreplies;
            CHECK(m1_handle(fr, w) == 1 && replies[n0][4] == R_PRESET_DATA
                  && m1_unpack7(replies[n0] + 5, reply_len[n0] - 6, got, sizeof got) == 21u + 4u * 176u && got[20] == 176 && !memcmp(got + 21, pl + 21, 4 * 176));
            fr[3] = C_PRESET_PUT;
            pl[20] = 177;                                        /* (a count past 176: refused, whatever follows) */
            w = 4 + m1_pack7(pl, 21 + 4 * 176, fr + 4);
            n0 = nreplies;
            CHECK(m1_handle(fr, w) == 1 && m1_unpack7(replies[n0] + 5, reply_len[n0] - 6, got, sizeof got) >= 3 && got[2] == S_RANGE);
            fr[3] = C_PRESET_DEL;
            w = 4 + m1_pack7(pl, 20, fr + 4);
            CHECK(m1_handle(fr, w) == 1);
        }
        n0 = nreplies;
        m1_preset_stored(0x12345678u, "DUSK");
        CHECK(nreplies == n0 + 1 && replies[n0][4] == R_PRESET_STORED);
        {   /* feature bit 40: PRESET_PUT2 in chunks of 700 bytes (352 words: 700, 700, 8), PRESET_GET2 back whole, a chunk out
             * of order refused and the gathered ones dropped, PRESET's two more bytes, INFO byte 26 */
            static uint8_t c2[24 + 700], f2[8 + (8 * sizeof c2 + 6) / 7], g2[sizeof c2 + 8], whole[1408];
            uint32_t kk, total = 1408, at;
            for (k = 0; k < total; k++)
                whole[k] = (uint8_t)(k * 13u + 5u);
            whole[0] = 95; whole[1] = 1; whole[2] = 0; whole[3] = 2;   /* (descriptor: 351 values, layout 2) */
            memset(c2, 0, 24);
            c2[0] = 0x21; c2[1] = 0x43; c2[2] = 0x65; c2[3] = 0x87;
            memcpy(c2 + 4, "BIG", 3);
            f2[0] = 0x7D; f2[1] = 0x4D; f2[2] = 0x31; f2[3] = C_PRESET_PUT2;
            nreplies = 0;
            for (kk = 0, at = 0; kk < 3u; kk++) {
                uint32_t n = total - at > 700u ? 700u : total - at;
                c2[20] = (uint8_t)kk; c2[21] = 3; c2[22] = (uint8_t)total; c2[23] = (uint8_t)(total >> 8);
                memcpy(c2 + 24, whole + at, n);
                at += n;
                w = 4 + m1_pack7(c2, 24 + n, f2 + 4);
                n0 = nreplies;
                CHECK(w <= 848u && m1_handle(f2, w) == 1 && nreplies == n0 + 1 && replies[n0][4] == R_ACK   /* (usb.c sx_frame) */
                      && m1_unpack7(replies[n0] + 5, reply_len[n0] - 6, got, sizeof got) >= 3 && got[0] == C_PRESET_PUT2 && got[1] == kk && got[2] == S_OK);
            }
            CHECK(p2s.used && p2s.st == 0x87654321u && p2s.nw == 352u && !memcmp(p2s.b, whole, total));
            f2[3] = C_PRESET_GET2;
            for (kk = 0, at = 0; kk < 3u; kk++) {
                uint32_t n = total - at > 700u ? 700u : total - at, m;
                c2[20] = (uint8_t)kk;
                w = 4 + m1_pack7(c2, 21, f2 + 4);
                n0 = nreplies;
                CHECK(m1_handle(f2, w) == 1 && replies[n0][4] == R_PRESET_DATA2);
                m = m1_unpack7(replies[n0] + 5, reply_len[n0] - 6, g2, sizeof g2);
                CHECK(m == 24u + n && g2[20] == kk && g2[21] == 3 && g2[22] == (uint8_t)total && g2[23] == (uint8_t)(total >> 8)
                      && !memcmp(g2 + 24, whole + at, n));
                at += n;
            }
            memcpy(c2 + 4, "GONE", 4);                           /* (none of that name: K 0, total 0xFFFF) */
            c2[20] = 0;
            w = 4 + m1_pack7(c2, 21, f2 + 4);
            n0 = nreplies;
            CHECK(m1_handle(f2, w) == 1 && m1_unpack7(replies[n0] + 5, reply_len[n0] - 6, g2, sizeof g2) == 24u && g2[21] == 0 && g2[22] == 0xFF && g2[23] == 0xFF);
            f2[3] = C_PRESET_PUT2;                               /* chunk 1 first: refused; then chunk 0, another command, chunk 1: refused */
            p2s.used = 0;
            c2[20] = 1;
            memcpy(c2 + 24, whole + 700, 700);
            w = 4 + m1_pack7(c2, 24 + 700, f2 + 4);
            n0 = nreplies;
            CHECK(m1_handle(f2, w) == 1 && m1_unpack7(replies[n0] + 5, reply_len[n0] - 6, got, sizeof got) >= 3 && got[2] == S_RANGE);
            c2[20] = 0;
            memcpy(c2 + 24, whole, 700);
            w = 4 + m1_pack7(c2, 24 + 700, f2 + 4);
            CHECK(m1_handle(f2, w) == 1);
            fr[3] = C_PRESETS;
            n0 = nreplies;
            CHECK(m1_handle(fr, 4) == 1 && m1_unpack7(replies[n0] + 5, reply_len[n0] - 6, got, sizeof got) == 25u);
            c2[20] = 1;
            memcpy(c2 + 24, whole + 700, 700);
            w = 4 + m1_pack7(c2, 24 + 700, f2 + 4);
            n0 = nreplies;
            CHECK(m1_handle(f2, w) == 1 && m1_unpack7(replies[n0] + 5, reply_len[n0] - 6, got, sizeof got) >= 3 && got[2] == S_RANGE && !p2s.used);
            {
                uint8_t h[4] = {0x7D, 0x4D, 0x31, C_HELLO}, inf[40];
                n0 = nreplies;
                CHECK(m1_handle(h, 4) == 1 && replies[n0][4] == R_INFO
                      && m1_unpack7(replies[n0] + 5, reply_len[n0] - 6, inf, sizeof inf) >= 27u && (inf[26] & 1u));
            }
            printf("presets v2 ok\n");
        }
        printf("presets ok\n");
    }
    {   /* the device test mode (#291): TEST_KEY / TEST_TURN answer ACK, SCREEN a head and one frame per text, PEAK */
        uint8_t fr[64], pl[4], got[64];
        uint32_t w, n0;
        nreplies = 0;
        fr[0] = 0x7D; fr[1] = 0x4D; fr[2] = 0x31; fr[3] = C_TEST_KEY;
        pl[0] = 10; pl[1] = 1;
        w = 4 + m1_pack7(pl, 2, fr + 4);
        CHECK(m1_handle(fr, w) == 1 && test_key_id == 10 && test_key_down == 1 && nreplies == 1 && replies[0][4] == R_ACK);
        CHECK(m1_unpack7(replies[0] + 5, reply_len[0] - 6, got, sizeof got) >= 3 && got[0] == C_TEST_KEY && got[1] == 10 && got[2] == S_OK);
        pl[0] = 41;
        w = 4 + m1_pack7(pl, 2, fr + 4);
        CHECK(m1_handle(fr, w) == 1 && m1_unpack7(replies[1] + 5, reply_len[1] - 6, got, sizeof got) >= 3 && got[2] == S_RANGE);
        fr[3] = C_TEST_TURN;
        pl[0] = 6; pl[1] = 0xFE;                             /* PRESET, -2 */
        w = 4 + m1_pack7(pl, 2, fr + 4);
        CHECK(m1_handle(fr, w) == 1 && test_turn_enc == 6 && test_turn_clicks == -2);
        CHECK(m1_unpack7(replies[2] + 5, reply_len[2] - 6, got, sizeof got) >= 3 && got[0] == C_TEST_TURN && got[2] == S_OK);
        fr[3] = C_TEST_SCREEN;
        n0 = nreplies;
        CHECK(m1_handle(fr, 4) == 1 && nreplies == n0 + 3 && replies[n0][4] == R_SCREEN && replies[n0 + 2][4] == R_SCREEN);
        CHECK(m1_unpack7(replies[n0] + 5, reply_len[n0] - 6, got, sizeof got) >= 4 && got[0] == 0xFF && got[1] == 2 && got[3] == 1);
        CHECK(m1_unpack7(replies[n0] + 5, reply_len[n0] - 6, got, sizeof got) >= 6 && got[4] == 0x08 && got[5] == 0x01);
        CHECK(m1_unpack7(replies[n0 + 2] + 5, reply_len[n0 + 2] - 6, got, sizeof got) >= 19 && got[0] == 1 && got[1] == 11 && got[2] == 20
              && got[5] == 13 && !memcmp(got + 6, "BROWSER PLAYS", 13));
        fr[3] = C_TEST_PEAK;
        n0 = nreplies;
        CHECK(m1_handle(fr, 4) == 1 && nreplies == n0 + 1 && replies[n0][4] == R_PEAK);
        CHECK(m1_unpack7(replies[n0] + 5, reply_len[n0] - 6, got, sizeof got) >= 3 && got[0] == (1234 & 255) && got[1] == (1234 >> 8) && got[2] == 3);
        fr[3] = C_HELLO;
        n0 = nreplies;
        CHECK(m1_handle(fr, 4) == 1 && m1_unpack7(replies[n0] + 5, reply_len[n0] - 6, got, sizeof got) >= 7 && (got[6] & 2u));
        printf("test mode ok\n");
    }
    {   /* #1134: a binary past M1_PATCH_MAX is refused and leaves no current patch: the edits after it (a parameter, a
         * bypass, a preset's name) touch neither it nor the patch before it, and STORE has nothing to write */
        static uint8_t big[M1_PATCH_MAX + 1u], before[M1_PATCH_MAX];
        uint8_t q[4] = {0x7D, 0x4D, 0x31, C_STORE}, p[8];
        uint32_t blen;
        int was = stored;
        CHECK(np <= (long)M1_PATCH_MAX && m1_set_current(patch, (uint32_t)np) == 0 && m1_cur_len && !m1_edited);
        m1_patch_param(mod, par, val);                        /* (on a patch that fits the edit lands) */
        CHECK(m1_edited);
        blen = m1_cur_len;
        memcpy(before, m1_cur, blen);
        memcpy(big, patch, (size_t)np);
        CHECK(m1_set_current(big, sizeof big) == -1 && m1_cur_len == 0 && !m1_edited);
        m1_patch_param(mod, par, val + 65536);
        m1_patch_bypass(mod, 1);
        CHECK(m1_preset_name(0, "OVER") == -1);
        CHECK(m1_cur_len == 0 && !m1_edited && !memcmp(m1_cur, before, blen));
        nreplies = 0;
        CHECK(m1_handle(q, sizeof q) == 1 && nreplies == 1 && replies[0][4] == R_ACK);
        CHECK(m1_unpack7(replies[0] + 5, reply_len[0] - 6u, p, sizeof p) >= 3u && p[0] == C_STORE && p[2] == S_NONE && stored == was);
        printf("over-size binary refused\n");
    }
    printf("proto ok: %u acks, %ld patch bytes, render identical\n", acks_ok, np);
    return 0;
}

#endif /* PROTO_TEST_EXTERNAL_ENGINE */
