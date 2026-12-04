/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 glvno */
/* SAVE on the FM-1 keeps changed devices as presets (the owner's decisions Q13, Q12 and Q11a, build/design/presets133/
 * decisions.md; D-1691 .. D-1693; fw-contract.md (e)).
 *
 * A factory slot (fs_factory: the slot holds today's factory patch of its name, byte for byte outside its Steps sections,
 * which boot moves to the pattern store, #1202): each engine whose values differ from the preset it is set to (N3, the
 * live asterisk: pages_ui.c dn_update) is saved over that preset (pages_ui.c dp_save: a changed factory preset becomes the
 * user's preset of its name, D-1235), and so is an engine whose selected pattern was edited since a preset put it there:
 * the pattern goes to the pattern store first and the preset points at it (Q11c). An engine set to no preset whose values
 * match none takes a new one, named as ENV held + SAVE names it. The slot stays factory. Only what no preset holds turns
 * the slot into the user's copy (m1_store, as SAVE always did): a structural change made on the device (a value of a
 * device with no presets, a poly group or Page button state outside every preset, an edit outside an engine), found by
 * writing the running engines' values, preset names and the patch tempo into the slot's bytes (fs_canon) and comparing
 * the rest; and pattern edits no preset took. The tempo alone never writes the slot (Q11a: it goes with the palette entry).
 * The bar says what SAVE kept: SAVED: VELOUR BASS + PATTERN (fs_msg); nothing changed: NOTHING TO SAVE.
 * The user's own slot (Q12): the engines set to a preset save over it, then the slot is written as before.
 *
 * Loading a factory slot (main.c preset_load) or switching to a palette entry on one (palette.c pal_prepare) writes into
 * its bytes the values of the user presets that take the place of the factory presets its devices name (fs_shadows), so
 * what SAVE kept in presets plays again although the slot stayed factory; preset_load then brings their saved patterns
 * (pages_ui.c dp_pointers_apply). A load knows a factory slot by the CRC its factory patch's record carries (fs_rest_crc:
 * no decode, D-1703); SAVE decodes the patch and compares byte for byte.
 *
 * Included by main.c after pages_ui.c and palette.c' callers' declarations; needs factory.c (fc_patch, fc_patch_info),
 * pages_ui.c, presetstore.c, engine.h's section walkers, messages.h. Host-tested by firmware/test/fm1_save_test.c (the
 * slot's bytes stood in by the factory patch's). */

/* the header's flags of the Steps sections (p[6] bit 4: the notes; p[7]: the patterns, P-locks, links, origins) */
#define FS_FLAGS6 16u
#define FS_FLAGS7 (ENG_FLAG_PATTERNS | ENG_FLAG_LOCKS | ENG_FLAG_LINKS | ENG_FLAG_ORIGINS)

/* the section starts fs_same_rest compares between: the Steps sections' start (the notes), the device pages' (after the
 * links), the pattern origins' and the rack's, each at most len; 0 malformed */
static int fs_cuts(const uint8_t *p, uint32_t len, uint32_t *c)
{
    static const uint8_t SEC[4] = { ENG_SEC_NOTES, ENG_SEC_DEVICES, ENG_SEC_ORIGINS, ENG_SEC_FX };
    uint32_t k;
    for (k = 0; k < 4u; k++) {
        if (!(c[k] = eng_section_at(p, len, SEC[k])))
            return 0;
        if (c[k] > len)
            c[k] = len;
    }
    return c[0] >= 8u && c[0] <= c[1] && c[1] <= c[2] && c[2] <= c[3];
}
/* (a, an) and (b, bn) are the same outside the Steps sections and the pattern origins (their flags in the header too) */
static int fs_same_rest(const uint8_t *a, uint32_t an, const uint8_t *b, uint32_t bn)
{
    uint32_t ca[4], cb[4], i;
    if (an < 8u || bn < 8u || !fs_cuts(a, an, ca) || !fs_cuts(b, bn, cb))
        return 0;
    for (i = 0; i < 8u; i++) {
        uint32_t m = i == 6u ? FS_FLAGS6 : i == 7u ? FS_FLAGS7 : 0u;
        if ((a[i] & ~m) != (b[i] & ~m))
            return 0;
    }
    if (ca[0] != cb[0] || ca[2] - ca[1] != cb[2] - cb[1] || an - ca[3] != bn - cb[3])
        return 0;
    return !memcmp(a + 8, b + 8, ca[0] - 8u) && !memcmp(a + ca[1], b + cb[1], ca[2] - ca[1])
        && !memcmp(a + ca[3], b + cb[3], an - ca[3]);
}
/* the CRC-32 (factory.c fc_crc32) of what fs_same_rest compares of (p, len) into *crc: the header with the Steps sections'
 * and pattern origins' flags cleared, the bytes before the notes, from the device pages to the pattern origins, from the
 * rack to the end, then those three lengths (u16 each). A factory patch's is in its record (factory.c fc_patch_crc,
 * factory-region.ts restCrc, D-1703). 0 ok, -1 malformed */
static int fs_rest_crc(const uint8_t *p, uint32_t len, uint32_t *crc)
{
    uint32_t c[4], i, x;
    uint8_t b[8];
    if (len < 8u || !fs_cuts(p, len, c))
        return -1;
    for (i = 0; i < 8u; i++)
        b[i] = (uint8_t)(p[i] & ~(i == 6u ? FS_FLAGS6 : i == 7u ? FS_FLAGS7 : 0u));
    x = fc_crc32(fc_crc32(0xFFFFFFFFu, b, 8u), p + 8, c[0] - 8u);
    x = fc_crc32(fc_crc32(x, p + c[1], c[2] - c[1]), p + c[3], len - c[3]);
    b[0] = (uint8_t)c[0];
    b[1] = (uint8_t)(c[0] >> 8);
    b[2] = (uint8_t)(c[2] - c[1]);
    b[3] = (uint8_t)((c[2] - c[1]) >> 8);
    b[4] = (uint8_t)(len - c[3]);
    b[5] = (uint8_t)((len - c[3]) >> 8);
    *crc = ~fc_crc32(x, b, 6u);
    return 0;
}
/* the Steps sections of (a, an) and (b, bn) are the same, the selected pattern and song apart (Q11a: never saved) */
static int fs_same_steps(const uint8_t *a, uint32_t an, const uint8_t *b, uint32_t bn)
{
    uint32_t ca[4], cb[4], pa = 0, pb = 0, i, n;
    if (!fs_cuts(a, an, ca) || !fs_cuts(b, bn, cb) || (a[6] & FS_FLAGS6) != (b[6] & FS_FLAGS6)
        || (a[7] & (FS_FLAGS7 & ~ENG_FLAG_ORIGINS)) != (b[7] & (FS_FLAGS7 & ~ENG_FLAG_ORIGINS)) || ca[1] - ca[0] != cb[1] - cb[0])
        return 0;
    if (a[7] & ENG_FLAG_PATTERNS) {                     /* (its first two bytes: the selected pattern, the song) */
        pa = eng_section_at(a, an, ENG_SEC_PATTERNS);
        pb = eng_section_at(b, bn, ENG_SEC_PATTERNS);
        if (pa - ca[0] != pb - cb[0])
            return 0;
    }
    for (i = 0, n = ca[1] - ca[0]; i < n; i++)
        if (a[ca[0] + i] != b[cb[0] + i] && !(pa && (ca[0] + i == pa || ca[0] + i == pa + 1u)))
            return 0;
    return 1;
}

/* 1 when the slot's bytes (s, n), named `name` (M1_NAME characters at most), are today's factory patch of that name
 * outside its Steps sections (fs_same_rest). decode: 1 decodes the factory patch into scratch (cap bytes; main.c:
 * slotstore.c's sl_buf) and compares byte for byte (SAVE); 0 compares the CRCs instead where the patch's record has one
 * (fs_rest_crc, fc_patch_crc: a load, which a decode would hold up by milliseconds, D-1703) */
static int fs_factory(const uint8_t *s, uint32_t n, const char *name, uint8_t *scratch, uint32_t cap, int decode)
{
    char fn[M1_NAME + 1u];
    uint32_t i, k, want, have = 0;
    int32_t m;
    int got = 0;                                        /* the slot's CRC: 1 in have, -1 malformed, 0 not yet */
    for (i = 0; i < fc_npatches(); i++) {
        if (fc_patch_info(i, fn, 0, 0))
            continue;
        for (k = 0; k < M1_NAME && fn[k] && fn[k] == name[k]; k++)
            ;
        if (!(k == M1_NAME || fn[k] == name[k]))
            continue;
        if (!decode && !fc_patch_crc(i, &want)) {
            if (!got)
                got = fs_rest_crc(s, n, &have) ? -1 : 1;
            if (got > 0 && have == want)
                return 1;
        } else if ((m = fc_patch(i, scratch, cap)) > 0 && fs_same_rest(s, n, scratch, (uint32_t)m))
            return 1;
    }
    return 0;
}

/* where module mod's record starts in binary (p, len), 0 malformed (pages_ui.c pb_record's, without its walker) */
static uint32_t fs_rec(const uint8_t *p, uint32_t len, uint32_t mod)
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
/* the running patch's Main TEMPO into buf's (len bytes, a binary of its structure): the patch tempo never makes a patch
 * (Q11a) */
static void fs_tempo_into(uint8_t *buf, uint32_t len)
{
    uint32_t n, at, bt, hd;
    const uint8_t *p = pages_src(&n);
    int m = eng_find(T_FM1);
    if (!p || m < 0 || p[1] != buf[1] || !(at = fs_rec(p, n, (uint32_t)m)) || !(bt = fs_rec(buf, len, (uint32_t)m))
        || FM1_P_TEMPO >= eng_rec_npar(p, at) || FM1_P_TEMPO >= eng_rec_npar(buf, bt))
        return;
    hd = eng_rec_head(p[1]) + 4u * FM1_P_TEMPO;
    memcpy(buf + bt + hd, p + at + hd, 4);
}
/* into buf (the slot's bytes, *len, room for cap): every running device's values as its preset holds them (dp_values,
 * through the row walker, dp_rows) and its preset's name, and the patch tempo: what SAVE keeps without the slot */
static void fs_canon(uint8_t *buf, uint32_t *len, uint32_t cap)
{
    dp_at_t s;
    uint32_t d, n;
    pages_ensure();
    for (d = 0; d < pg_ndev; d++) {
        if (!pg_dev[d].structure || !(n = dp_values(d)) || dp_pb_open(&s, buf, len, cap, pg_dev[d].bin, pg_dev[d].structure)
            || !ds_check(&s, (int)n))
            continue;
        (void)dp_rows(&s, (int)n, pr_structure != pg_dev[d].structure);
        if (!dp_pb_open(&s, buf, len, cap, pg_dev[d].bin, pg_dev[d].structure))
            pb_name(&s, pg_pname[d]);
    }
    fs_tempo_into(buf, *len);
}

/* the user presets that take the place of the factory presets (D-1235) a factory slot's devices name, into its bytes (buf,
 * *len, room for cap) before it loads: each device whose named preset is a user one has its values written through the
 * row walker (dp_rows), as pal_presets_into writes a palette entry's. The devices (bit: the index in the device lists) */
static uint32_t fs_shadows(uint8_t *buf, uint32_t *len, uint32_t cap)
{
    dp_at_t s;
    char want[PS_NAME + 1u], nm[17];
    uint32_t ex, k, j, at, cnt, nl, st, scoped, done = 0, old[2];
    int32_t e;
    int c;
    if (*len < 8u || !(buf[7] & ENG_FLAG_EXTRAS) || !(ex = eng_section_at(buf, *len, ENG_SEC_EXTRAS)) || ex >= *len
        || !eng_extras_end(buf, *len, ex))
        return 0;
    for (cnt = buf[ex], k = 0; k < cnt && k < 32u; k++) {
        if (!(ex = eng_section_at(buf, *len, ENG_SEC_EXTRAS)) || !eng_extras_end(buf, *len, ex))
            break;                                      /* (found again each time: a value written moves what follows) */
        for (at = ex + 1u, j = 0; j < k; j++) {
            at += 6u + buf[at + 5u];
            at += 1u + 2u * buf[at];
            at += eng_members_size(buf, at);
        }
        st = (uint32_t)rd32(buf + at + 1u);
        nl = buf[at + 5u];
        if (!st || !nl || nl > PS_NAME)
            continue;
        for (j = 0; j < nl; j++)
            want[j] = (char)buf[at + 6u + j];
        want[nl] = 0;
        if (dp_pb_open(&s, buf, len, cap, k, st))
            continue;
        scoped = ds_scope(&s);
        old[0] = ds_fxd_key(&s, 1u);
        old[1] = ds_fxd_key(&s, 2u);
        if ((e = dp_preset_of(st, scoped ? scoped : st, old, 0, want)) < 0 || !((uint32_t)e & PR_USER)
            || (c = dp_entry((uint16_t)e, nm)) < 0 || (c = ds_check(&s, c)) <= 0)
            continue;
        (void)dp_rows(&s, c, pr_structure != st);
        done |= 1u << k;
    }
    return done;
}

/* a slot's bytes as they load (main.c preset_load, palette.c pal_prepare: bank_buf, *len, named `name`): a factory slot
 * takes the user presets that took its factory presets' places (fs_shadows; only while the store holds a user preset).
 * scratch: M1_PATCH_MAX bytes free (slotstore.c's sl_buf once sl_read copied it). The devices written (fs_shadows) */
static uint32_t fs_slot_presets(uint8_t *buf, uint32_t *len, const char *name, uint8_t *scratch)
{
    return ps_list(0, 0, 0) && fs_factory(buf, *len, name, scratch, M1_PATCH_MAX, 0) ? fs_shadows(buf, len, M1_PATCH_MAX) : 0u;
}
/* what one SAVE kept, for the bar */
typedef struct {
    uint32_t n, what;                                   /* presets stored; DS_PATTERN / DS_PATFULL of any */
    int err;                                            /* the first DS_ code a preset failed with, 0 none */
    char first[17];                                     /* the first one's name */
} fs_did_t;

/* engine d is changed for SAVE: its values moved since the patch loaded (dn_moved, as the editor compares with the patch as
 * opened) and differ from its preset's (N3); set to none, they match no preset (N4: a new one); or its selected pattern
 * moved since the patch loaded or SAVE kept it (dn_pmoved) and is not as a preset put it there. named_only (Q12): only an
 * engine set to a preset counts */
static int fs_changed(uint32_t d, int named_only)
{
    int p = eng_pattern();
    if (!pg_pname[d][0] && named_only)
        return 0;
    dn_update(d);
    if (dn_moved(d) && (pg_pname[d][0] ? (dn_flag[d] & DN_STAR) != 0 : dn_entry[d] == DN_NONE))
        return 1;
    return p >= 0 && dn_pmoved(d) && !dp_pattern_unedited(d, (uint32_t)p);
}
/* every changed engine saved over its preset (dp_save; named_only: the engines set to a preset alone, Q12) */
static void fs_presets(fs_did_t *r, int named_only)
{
    char nm[17];
    uint32_t d, what;
    int rc;
    memset(r, 0, sizeof *r);
    for (d = 0; d < pg_ndev; d++) {
        pages_ensure();                                 /* (a save before it may have moved the pages) */
        if (!dn_engine(d) || !fs_changed(d, named_only))
            continue;
        if ((rc = dp_save(d, nm, &what)) != DS_OK) {
            if (!r->err)
                r->err = rc;
            continue;
        }
        if (!r->n++)
            put(r->first, nm)[0] = 0;
        r->what |= what;
    }
}
/* the bar's text for what SAVE kept (out: 40 bytes): SAVED: VELOUR BASS + PATTERN (+ PATCH: the slot written), the names
 * counted when they do not fit the bar (SAVED: 3 PRESETS); a preset not stored: why */
static void fs_msg(char *out, const fs_did_t *r, int slot)
{
    char num[8], *q = put(out, MSG_SAVED);
    if (r->err && !r->n) {
        put(out, r->err == DS_FULL ? "PRESETS FULL" : r->err == DS_NAME_FULL ? "PRESET NAME FULL" : "PRESET NOT STORED")[0] = 0;
        if (slot)                                       /* (the slot kept the values: PRESETS FULL, PATCH SAVED) */
            put(out + str_len(out), ", PATCH SAVED")[0] = 0;
        return;
    }
    if (!r->n && !(r->what & DS_PATTERN)) {             /* (only the slot: SAVED, as SAVE always said) */
        put(out, slot ? "SAVED" : MSG_SAVED_NOTHING)[0] = 0;
        return;
    }
    if (r->n == 1u)
        q = put(q, r->first);
    else if (r->n) {
        fmt_int(num, (int32_t)r->n);
        q = put(put(q, num), MSG_SAVED_PRESETS);
    }
    if (r->what & DS_PATTERN)
        q = put(q, r->n ? MSG_SAVED_PATTERN : &MSG_SAVED_PATTERN[3]);   /* (alone: SAVED: PATTERN) */
    if (slot)
        q = put(q, MSG_SAVED_PATCH);
    *q = 0;
    if (r->n == 1u && text_w(&FONT_S, out, -1) > 236u) {   /* (one long name: counted instead) */
        q = put(put(out, MSG_SAVED), "1 PRESET");
        if (r->what & DS_PATTERN)
            q = put(q, MSG_SAVED_PATTERN);
        if (slot)
            q = put(q, MSG_SAVED_PATCH);
        *q = 0;
    }
}

/* SAVE's presets (main.c save_state): the running patch from slot bytes (slot, len, room for cap: changed here), a factory
 * slot or the user's own. Into msg (40 bytes) what the bar says. 1: the slot must be written too (m1_store; msg then says
 * SAVED: ... + PATCH and the caller adds what m1_store says), 0: done, nothing more to write */
static int fs_save(uint8_t *slot, uint32_t len, uint32_t cap, int factory, char *msg)
{
    fs_did_t r;
    uint32_t n;
    const uint8_t *cur;
    int write;
    fs_presets(&r, !factory);
    if (!factory) {
        fs_msg(msg, &r, 1);
        return 1;
    }
    cur = pages_src(&n);
    fs_canon(slot, &len, cap);                          /* (after the presets: the names they took) */
    write = r.err || (r.what & DS_PATFULL) || !cur || !fs_same_rest(cur, n, slot, len)
        || (!(r.what & DS_PATTERN) && !fs_same_steps(cur, n, slot, len));
    if (!write && !r.n && !(r.what & DS_PATTERN)) {
        put(msg, MSG_SAVED_NOTHING)[0] = 0;
        return 0;
    }
    fs_msg(msg, &r, write);
    if (r.what & DS_PATFULL)
        put(msg, MSG_SAVED_PAT_FULL)[0] = 0;
    return write;
}
