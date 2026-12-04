/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 morgulbrut */
/* The preset store (#194, docs/ledger/vocabulary.md "Preset"): the user's presets on the FM-1, in the 7 flash sectors 0x99000 .. 0x9FFFF
 * that nothing else uses (inside Felucca's data region, which the update loader never erases; the bank's 66 sectors and
 * its settings record are elsewhere: slotstore.c). A preset is the card row values of one structure (structure.ts
 * fingerprint) under a name; the device extras of the patch (format 34) say which values go where.
 *
 * Each sector holds PS_PER_SEC fixed slots of PS_SLOT bytes: a 32-byte header (magic, sequence number, structure, a word
 * count, CRC-16, the name) and up to PS_SLOTV words. A record takes 1 to PS_MAXS slots of one sector:
 *  - v1 (PRS1 / PRS2, #485, D-285): up to PS_V1_MAXV Q16 values; the first slot's header holds the count and CRC of all
 *    of them, a second slot (magic PS_TAILM) the rest under a header of its own (the record's sequence number, structure
 *    and name, its own count and CRC).
 *  - v2 (PRS3 / PRS4, 1.34, D-1675): up to PS_MAXW payload words over up to four slots. The first slot's header (magic
 *    PS_MAGIC2) counts all payload words and its CRC covers them all; slot k = 1..3 (magic PS_TAIL2) holds words 88k ..,
 *    its header's name[0] = k and name[1] = the record's slots. The payload: a descriptor word (bits 0..9 the values,
 *    bits 16..23 the sections, bits 24..31 layout 2), the values, then sections (a word type | words << 16, then the
 *    words): PS_SEC_DRAWER the effects of an FX drawer preset, PS_SEC_PATTERN / PS_SEC_SONG pointers into the pattern
 *    store (build/design/v134/fw-contract.md, docs/ARCHITECTURE.md "Presets"), PS_SEC_SETTINGS (1.35, D-1237) every
 *    parameter and bypass of each of a drawer preset's effects (pages_ui.c dp_save, drawer.c drw_settings). A reader
 *    skips a type it does not know.
 * A preset of at most PS_V1_MAXV values and no sections is written v1 (older firmware reads it), anything else v2 (older
 * firmware sees it as dead and its next compaction of that sector drops it).
 * Writing takes clean slots of one sector (the sector with the fewest that still fits, so clean slots stay together) and
 * programs the last slot first (values, header, magic: checked), then the others back to the first, whose magic is the
 * commit of all. A header cut short has no magic; a later slot whose first slot never got its magic is an orphan, killed
 * at the next scan. A replaced or deleted record is killed by programming its first magic to 0, then its other slots'
 * (NOR flash only clears bits, so no erase is needed). When fewer than PS_KEEP clean slots would be left, the sector with
 * the most dead slots is compacted: its live records are copied whole, all their slots together (new sequence numbers),
 * into clean slots elsewhere, then it is erased; PS_KEEP slots stay free for that, so at most PS_MAX slots are live (a
 * record of k slots counts k). A cut at any point leaves the old record or the new one; the next scan keeps the newest of
 * a (structure, name) and kills the rest. Foreign bytes (another firmware's data) fail the magic or the CRC and are
 * treated as dead. Needs st_read / st_erase / st_prog (storage_hw.c), m1_crc16 (proto.c), fm1_wdt_feed. Host tests:
 * tools/preset_test.sh. */
#ifndef ENG_POOL
#define ENG_POOL                        /* (modular.c: the pool section; the host tests: plain RAM) */
#endif
#define PS_BASE 0x99000u
#define PS_NSEC 7u
#define PS_SLOT 384u
#define PS_PER_SEC 10u
#define PS_SLOTS (PS_NSEC * PS_PER_SEC)
#define PS_KEEP 12u                     /* clean slots kept: one sector's worth for a compaction, and 2 more so a
                                         * power cut during one (a slot lost) does not leave the store refusing
                                         * stores (#485, D-285) */
#define PS_MAX (PS_SLOTS - PS_KEEP)     /* live slots at most: 58 (a record of k slots counts k) */
#define PS_SLOTV 88u                    /* words one slot holds ((PS_SLOT - 32) / 4) */
#define PS_V1_MAXV (2u * PS_SLOTV)      /* a v1 record's values at most: two slots (#485) */
#define PS_MAXS 4u                      /* slots a record takes at most (Q18, D-285 amended) */
#define PS_MAXW (PS_MAXS * PS_SLOTV)    /* a v2 record's payload words at most: 352 */
#define PS_MAXV (PS_MAXW - 1u)          /* values a preset holds at most: 351 (the descriptor takes a word) */
#define PS_NAME 16u
#define PS_MAGIC 0x31535250u            /* "PRS1": a v1 record's first slot */
#define PS_TAILM 0x32535250u            /* "PRS2": the second slot of a v1 record of more than PS_SLOTV values */
#define PS_MAGIC2 0x33535250u           /* "PRS3": a v2 record's first slot */
#define PS_TAIL2 0x34535250u            /* "PRS4": a v2 record's slot 1..3 */
#define PS_LAYOUT2 2u                   /* a v2 payload's descriptor, bits 24..31 */
#define PS_NONE 0xFFu                   /* ps_link: no further slot */
enum { PS_SEC_DRAWER = 1, PS_SEC_PATTERN = 2, PS_SEC_SONG = 3, PS_SEC_SETTINGS = 4 };   /* v2 section types (fw-contract.md (a)) */

typedef struct {
    uint32_t magic, seq, structure;
    uint16_t nvals, crc;                /* (v2's first slot: nvals counts the payload words) */
    char name[PS_NAME];
} ps_hdr_t;
_Static_assert(sizeof(ps_hdr_t) == 32u, "preset header");
_Static_assert(32u + 4u * PS_SLOTV <= PS_SLOT && PS_SLOT * PS_PER_SEC <= 0x1000u && PS_MAXS <= PS_PER_SEC, "preset slots");

enum { PS_CLEAN, PS_LIVE, PS_DEAD, PS_BLANK, PS_TAIL };  /* PS_BLANK: its header is all 0xFF (clean unless a cut write left
                                                         * values: checked before use); PS_TAIL: a live record's further slot */
static uint8_t ps_state[PS_SLOTS];
static uint8_t ps_link[PS_SLOTS];               /* a live record's next slot (first -> second -> ..), PS_NONE none */
static uint32_t ps_seq = 1;
static int32_t ps_vbuf[PS_MAXW] ENG_POOL;      /* the record read last, as stored (in the pool: RAM proper is short, #485) */
static uint8_t ps_rv;                           /* its layout: 1 or 2 (ps_vals, ps_section) */
static uint16_t ps_rw;                          /* its words */
static uint8_t ps_scanned;                      /* ps_scan ran (it runs on the first use) */
static void ps_scan(void);

static uint32_t ps_addr(uint32_t i) { return PS_BASE + (i / PS_PER_SEC) * 0x1000u + (i % PS_PER_SEC) * PS_SLOT; }

/* the slots a record of nw words takes (one at least) */
static uint32_t ps_slots_for(uint32_t nw) { return nw > PS_SLOTV ? (nw + PS_SLOTV - 1u) / PS_SLOTV : 1u; }

static int ps_name_eq(const char *a, const char *b)        /* in any case (ps_name_cmp) */
{
    uint32_t i;
    for (i = 0; i < PS_NAME; i++) {
        if ((a[i] >= 'a' && a[i] <= 'z' ? a[i] - 32 : a[i]) != (b[i] >= 'a' && b[i] <= 'z' ? b[i] - 32 : b[i]))
            return 0;
        if (!a[i])
            return 1;
    }
    return 1;
}

/* a first slot's header: v1 of up to PS_V1_MAXV values, or v2 of 1 .. PS_MAXW words */
static int ps_head_ok(const ps_hdr_t *h)
{
    return (h->magic == PS_MAGIC && h->nvals <= PS_V1_MAXV) || (h->magic == PS_MAGIC2 && h->nvals && h->nvals <= PS_MAXW);
}

/* slot t is slot k (1..) of the record whose first slot's header is h: its own header matches */
static int ps_tail_of(uint32_t t, const ps_hdr_t *h, uint32_t k)
{
    ps_hdr_t th;
    uint32_t ns = ps_slots_for(h->nvals), rest = h->nvals - PS_SLOTV * k;
    if (t >= PS_SLOTS || k == 0u || k >= ns || st_read(ps_addr(t), &th, sizeof th) || th.seq != h->seq
        || th.structure != h->structure || th.nvals != (rest > PS_SLOTV ? PS_SLOTV : rest))
        return 0;
    if (h->magic == PS_MAGIC2)
        return th.magic == PS_TAIL2 && (uint8_t)th.name[0] == k && (uint8_t)th.name[1] == ns;
    return th.magic == PS_TAILM && k == 1u;
}

/* a v2 payload of nw words is well formed: its descriptor, values and sections fill it exactly */
static int ps_body_ok(const int32_t *b, uint32_t nw)
{
    uint32_t d = (uint32_t)b[0], at, s;
    if (nw < 1u || nw > PS_MAXW || (d >> 24) != PS_LAYOUT2 || (d & 0x3FFu) > PS_MAXV || (d & 0xFC00u))
        return 0;
    at = 1u + (d & 0x3FFu);
    for (s = 0; s < ((d >> 16) & 0xFFu); s++) {
        if (at >= nw)
            return 0;
        at += 1u + ((uint32_t)b[at] >> 16);
    }
    return at == nw;
}

/* slot i's header if it holds a valid record (with check != 0 its words into ps_vbuf, from all its slots: the CRC covers
 * them all); 0 = valid. A record of more slots needs its chain (ps_link, set by ps_scan / ps_prog). */
static int ps_check(uint32_t i, ps_hdr_t *h, int check)
{
    uint32_t ns, k, t, got;
    if (st_read(ps_addr(i), h, sizeof *h) || !ps_head_ok(h))
        return -1;
    ns = ps_slots_for(h->nvals);
    for (k = 1, t = i; k < ns; k++) {
        t = ps_link[t];
        if (t >= PS_SLOTS || (check && !ps_tail_of(t, h, k)))
            return -1;
    }
    if (!check)
        return 0;
    for (k = 0, t = i, got = 0; k < ns; k++, t = ps_link[t]) {
        uint32_t c = h->nvals - got > PS_SLOTV ? PS_SLOTV : h->nvals - got;
        if (c && st_read(ps_addr(t) + 32u, ps_vbuf + got, 4u * c))
            return -1;
        got += c;
    }
    if (m1_crc16((const uint8_t *)ps_vbuf, 4u * h->nvals) != h->crc || (h->magic == PS_MAGIC2 && !ps_body_ok(ps_vbuf, h->nvals)))
        return -1;
    ps_rv = h->magic == PS_MAGIC2 ? 2u : 1u;
    ps_rw = h->nvals;
    return 0;
}

/* the record read last (ps_read, ps_check with check): its values; how many ps_read said */
static const int32_t *ps_vals(void) { return ps_rv == 2u ? ps_vbuf + 1 : ps_vbuf; }

/* its section of type `type` (v2): its words (after the section's own head word), how many into *words; 0 none */
static const int32_t *ps_section(uint32_t type, uint32_t *words)
{
    uint32_t d, at, s;
    if (ps_rv != 2u)
        return 0;
    d = (uint32_t)ps_vbuf[0];
    at = 1u + (d & 0x3FFu);
    for (s = 0; s < ((d >> 16) & 0xFFu) && at < ps_rw; s++) {
        uint32_t w = (uint32_t)ps_vbuf[at] >> 16;
        if (((uint32_t)ps_vbuf[at] & 0xFFFFu) == type) {
            *words = w;
            return ps_vbuf + at + 1;
        }
        at += 1u + w;
    }
    return 0;
}

/* its whole v2 payload (descriptor first): how many words; 0 for a v1 record */
static uint32_t ps_body(const int32_t **body)
{
    *body = ps_vbuf;
    return ps_rv == 2u ? ps_rw : 0u;
}

/* slot i is all 0xFF (nothing was ever programmed into it since the erase) */
static int ps_clean(uint32_t i)
{
    uint32_t w[PS_SLOT / 4u], k;
    if (st_read(ps_addr(i), w, sizeof w))
        return 0;
    for (k = 0; k < PS_SLOT / 4u; k++)
        if (w[k] != 0xFFFFFFFFu)
            return 0;
    return 1;
}

static void ps_kill_slot(uint32_t i)
{
    static const uint32_t zero = 0;
    (void)st_prog(ps_addr(i), &zero, 4u);
    ps_state[i] = PS_DEAD;
}

/* kill the record in slot i: its first magic, then its other slots' (a cut between them leaves orphans the next scan kills) */
static void ps_kill(uint32_t i)
{
    uint32_t t = ps_link[i];
    ps_kill_slot(i);
    ps_link[i] = PS_NONE;
    while (t < PS_SLOTS) {
        uint32_t nx = ps_link[t];
        ps_kill_slot(t);
        ps_link[t] = PS_NONE;
        t = nx;
    }
}

/* the record in slot i is dead (copied elsewhere, its sector about to be erased): all its slots, no chain */
static void ps_drop(uint32_t i)
{
    uint32_t t = i;
    while (t < PS_SLOTS) {
        uint32_t nx = ps_link[t];
        ps_state[t] = PS_DEAD;
        ps_link[t] = PS_NONE;
        t = nx;
    }
}

/* the slots the record in slot i takes */
static uint32_t ps_size(uint32_t i)
{
    uint32_t n = 1, t = ps_link[i];
    for (; t < PS_SLOTS && n < PS_MAXS; t = ps_link[t])
        n++;
    return n;
}

static int ps_name_cmp(const char *a, const char *b)       /* in any case: the panel writes capitals, the editor need not */
{
    uint32_t i;
    for (i = 0; i < PS_NAME; i++) {
        int x = a[i] >= 'a' && a[i] <= 'z' ? a[i] - 32 : a[i], y = b[i] >= 'a' && b[i] <= 'z' ? b[i] - 32 : b[i];
        if (x != y)
            return x - y;
        if (!a[i])
            return 0;
    }
    return 0;
}

static void ps_ensure(void)
{
    if (!ps_scanned)
        ps_scan();
}

/* the live slot of (structure, name), -1 none */
static int ps_find(uint32_t structure, const char *name)
{
    ps_ensure();
    ps_hdr_t h;
    uint32_t i;
    for (i = 0; i < PS_SLOTS; i++)
        if (ps_state[i] == PS_LIVE && !ps_check(i, &h, 0) && h.structure == structure && ps_name_eq(h.name, name))
            return (int)i;
    return -1;
}

/* find the records (on the first use after power-on, not at boot: the loading screen stays as quick as before): a record
 * of more slots lives with all of them (same sequence number, each its place); slots no record claims are killed; the
 * newest of each (structure, name) lives, older copies are killed */
static void ps_scan(void)
{
    static uint32_t tseq[PS_SLOTS] ENG_POOL;        /* a candidate further slot's sequence number */
    uint8_t claimed[PS_SLOTS];
    ps_hdr_t h, o;
    uint32_t i, j, k;
    ps_scanned = 1;
    ps_seq = 1;
    ps_rv = 0;
    for (i = 0; i < PS_SLOTS; i++) {
        const uint32_t *w = (const uint32_t *)&h;
        uint32_t ff = 1;
        if ((i % PS_PER_SEC) == 0u)
            fm1_wdt_feed();
        ps_link[i] = PS_NONE;
        claimed[i] = 0;
        if (st_read(ps_addr(i), &h, sizeof h))
            h.magic = 0, ff = 0;
        for (k = 0; ff && k < sizeof h / 4u; k++)
            ff = w[k] == 0xFFFFFFFFu;
        if (h.magic == PS_MAGIC || h.magic == PS_MAGIC2)
            ps_state[i] = PS_LIVE;                  /* (a candidate: checked below, once further slots are known) */
        else if (h.magic == PS_TAILM || h.magic == PS_TAIL2) {
            ps_state[i] = PS_TAIL;
            tseq[i] = h.seq;
            if (h.seq >= ps_seq)                    /* (an orphan's number is never taken again) */
                ps_seq = h.seq + 1u;
        } else
            ps_state[i] = ff ? PS_BLANK : PS_DEAD;  /* (the whole slot is read only when it is about to be written: boot stays quick) */
    }
    for (i = 0; i < PS_SLOTS; i++) {
        uint32_t prev = i, ns;
        if (ps_state[i] != PS_LIVE)
            continue;
        if (!st_read(ps_addr(i), &h, sizeof h) && ps_head_ok(&h))
            for (ns = ps_slots_for(h.nvals), k = 1; k < ns; k++) {
                for (j = 0; j < PS_SLOTS; j++)
                    if (ps_state[j] == PS_TAIL && !claimed[j] && tseq[j] == h.seq && ps_tail_of(j, &h, k))
                        break;
                if (j == PS_SLOTS)
                    break;
                ps_link[prev] = (uint8_t)j;
                claimed[j] = 1;
                prev = j;
            }
        if (ps_check(i, &h, 1)) {
            for (j = ps_link[i]; j < PS_SLOTS; j = ps_link[j])
                claimed[j] = 0;                     /* (its slots: orphans, killed below) */
            ps_drop(i);
        } else if (h.seq >= ps_seq)
            ps_seq = h.seq + 1u;
    }
    for (j = 0; j < PS_SLOTS; j++)                      /* further slots no live record claims (a write cut before its commit) */
        if (ps_state[j] == PS_TAIL && !claimed[j]) {
            ps_link[j] = PS_NONE;
            ps_kill_slot(j);
        }
    for (i = 0; i < PS_SLOTS; i++) {                    /* duplicates (a write cut before the old one was killed) */
        if (ps_state[i] != PS_LIVE || ps_check(i, &h, 0))
            continue;
        for (j = i + 1u; j < PS_SLOTS; j++)
            if (ps_state[j] == PS_LIVE && !ps_check(j, &o, 0) && o.structure == h.structure && ps_name_eq(o.name, h.name)) {
                if (o.seq > h.seq) {
                    ps_kill(i);
                    break;
                }
                ps_kill(j);
            }
    }
}

/* the sector a store keeps whole: the only sector all of whose slots are clean (or blank), PS_NSEC when there is none or
 * more than one. A compaction copies a sector's live records into it if need be and that sector, erased, takes its place:
 * dead slots behind live records no other sector has the room for (records of four slots, two to a sector) are never
 * stranded (D-1675) */
static uint32_t ps_spare(void)
{
    uint32_t sec, k, c, spare = PS_NSEC, n = 0;
    for (sec = 0; sec < PS_NSEC; sec++) {
        for (k = 0, c = 0; k < PS_PER_SEC; k++)
            c += ps_state[sec * PS_PER_SEC + k] == PS_CLEAN || ps_state[sec * PS_PER_SEC + k] == PS_BLANK;
        if (c == PS_PER_SEC) {
            spare = sec;
            n++;
        }
    }
    return n == 1u ? spare : PS_NSEC;
}

/* `need` (1 .. PS_MAXS) clean slots of one sector, not sector avoid_sec, into out: from the sector with the fewest clean
 * slots that has enough (so the clean slots stay together and a record of more slots finds them); a store (avoid_sec
 * PS_NSEC) leaves the spare sector (ps_spare) alone, a compaction's copies may take it; 0 = found */
static int ps_alloc(uint32_t need, uint32_t avoid_sec, uint32_t *out)
{
    for (;;) {
        uint32_t sec, best = PS_NSEC, fewest = PS_PER_SEC + 1u, k, got = 0, spare = avoid_sec == PS_NSEC ? ps_spare() : PS_NSEC;
        for (sec = 0; sec < PS_NSEC; sec++) {
            uint32_t c = 0;
            if (sec == avoid_sec || sec == spare)
                continue;
            for (k = 0; k < PS_PER_SEC; k++)
                c += ps_state[sec * PS_PER_SEC + k] == PS_CLEAN || ps_state[sec * PS_PER_SEC + k] == PS_BLANK;
            if (c >= need && c < fewest) {
                fewest = c;
                best = sec;
            }
        }
        if (best == PS_NSEC)
            return -1;
        for (k = 0; k < PS_PER_SEC && got < need; k++) {
            uint32_t i = best * PS_PER_SEC + k;
            if (ps_state[i] == PS_BLANK)                /* a blank header: the rest must be blank too */
                ps_state[i] = ps_clean(i) ? PS_CLEAN : PS_DEAD;
            if (ps_state[i] == PS_CLEAN)
                out[got++] = i;
        }
        if (got == need)
            return 0;
        /* (a blank header over programmed values: that slot is dead now; look again) */
    }
}

/* the bytes at flash address a are those of p (n bytes); 0 = same */
static int ps_same(uint32_t a, const void *p, uint32_t n)
{
    uint8_t b[64];
    const uint8_t *q = p;
    while (n) {
        uint32_t k = n < sizeof b ? n : (uint32_t)sizeof b, i;
        if (st_read(a, b, k))
            return -1;
        for (i = 0; i < k; i++)
            if (b[i] != q[i])
                return -1;
        a += k;
        q += k;
        n -= k;
    }
    return 0;
}

/* program one slot: the words, the header, and its magic last; checked */
static int ps_prog_slot(uint32_t s, const ps_hdr_t *h, const int32_t *vals, uint32_t n)
{
    ps_state[s] = PS_DEAD;                              /* (whatever happens now, it is no longer clean) */
    if (n && st_prog(ps_addr(s) + 32u, vals, 4u * n))
        return -1;
    if (st_prog(ps_addr(s) + 4u, (const uint8_t *)h + 4u, sizeof *h - 4u) || st_prog(ps_addr(s), &h->magic, 4u))
        return -1;
    return ps_same(ps_addr(s), h, sizeof *h) || ps_same(ps_addr(s) + 32u, vals, 4u * n) ? -1 : 0;
}

/* program a record of nw words into the clean slots s[0 ..] of one sector (ps_slots_for(nw) of them), v1 or v2: the last
 * slot first, back to the first, whose magic commits all; checked. words may be ps_vbuf. */
static int ps_prog(const uint32_t *s, uint32_t structure, const char *name, const int32_t *words, uint32_t nw, int v2)
{
    ps_hdr_t h, c;
    uint32_t i, ns = ps_slots_for(nw), k;
    h.magic = v2 ? PS_MAGIC2 : PS_MAGIC;
    h.seq = ps_seq++;
    h.structure = structure;
    h.nvals = (uint16_t)nw;
    h.crc = m1_crc16((const uint8_t *)words, 4u * nw);
    for (i = 0; i < PS_NAME; i++)
        h.name[i] = 0;
    for (i = 0; i < PS_NAME && name[i]; i++)
        h.name[i] = name[i];
    for (k = 0; k < ns; k++)
        ps_link[s[k]] = PS_NONE;
    for (k = ns - 1u; k > 0u; k--) {
        ps_hdr_t th = h;
        uint32_t cnt = nw - PS_SLOTV * k > PS_SLOTV ? PS_SLOTV : nw - PS_SLOTV * k;
        th.magic = v2 ? PS_TAIL2 : PS_TAILM;
        th.nvals = (uint16_t)cnt;
        th.crc = m1_crc16((const uint8_t *)(words + PS_SLOTV * k), 4u * cnt);
        if (v2) {
            for (i = 0; i < PS_NAME; i++)
                th.name[i] = 0;
            th.name[0] = (char)k;
            th.name[1] = (char)ns;
        }
        if (ps_prog_slot(s[k], &th, words + PS_SLOTV * k, cnt))
            return -1;
        if (k + 1u < ns)
            ps_link[s[k]] = (uint8_t)s[k + 1u];
    }
    if (ns > 1u)
        ps_link[s[0]] = (uint8_t)s[1];
    if (ps_prog_slot(s[0], &h, words, nw > PS_SLOTV ? PS_SLOTV : nw) || ps_check(s[0], &c, 1) || c.seq != h.seq) {
        for (k = 0; k < ns; k++)
            ps_link[s[k]] = PS_NONE;
        return -1;
    }
    ps_state[s[0]] = PS_LIVE;
    for (k = 1; k < ns; k++)
        ps_state[s[k]] = PS_TAIL;
    return 0;
}

/* the live records with a slot in sector sec */
static int ps_in(uint32_t i, uint32_t sec)
{
    uint32_t t;
    if (ps_state[i] != PS_LIVE)
        return 0;
    for (t = i; t < PS_SLOTS; t = ps_link[t])
        if (t / PS_PER_SEC == sec)
            return 1;
    return 0;
}

/* sector sec's live records fit into the clean slots of the other sectors, placed as ps_alloc will place them (the
 * sector with the fewest clean slots that has enough; a record's slots in one sector): compacting it cannot stop half
 * way for want of room. Called with no PS_BLANK slots left (ps_put). */
static int ps_fits(uint32_t sec)
{
    uint32_t c[PS_NSEC], i, k;
    for (k = 0; k < PS_NSEC; k++) {
        c[k] = 0;
        for (i = 0; k != sec && i < PS_PER_SEC; i++)
            c[k] += ps_state[k * PS_PER_SEC + i] == PS_CLEAN;
    }
    for (i = 0; i < PS_SLOTS; i++) {
        uint32_t need, best = PS_NSEC;
        if (!ps_in(i, sec))
            continue;
        need = ps_size(i);
        for (k = 0; k < PS_NSEC; k++)
            if (c[k] >= need && (best == PS_NSEC || c[k] < c[best]))
                best = k;
        if (best == PS_NSEC)
            return 0;
        c[best] -= need;
    }
    return 1;
}

/* make clean slots: of the sectors whose live records fit elsewhere, the one with the most dead slots has them moved out
 * (a record's slots together), then it is erased; -2 none fits (the store is full), -1 flash */
static int ps_compact(void)
{
    uint32_t sec, best = PS_NSEC, most = 0, k, i;
    for (sec = 0; sec < PS_NSEC; sec++) {
        uint32_t dead = 0;
        for (k = 0; k < PS_PER_SEC; k++)
            dead += ps_state[sec * PS_PER_SEC + k] == PS_DEAD;
        if (dead > most && ps_fits(sec)) {
            most = dead;
            best = sec;
        }
    }
    if (best == PS_NSEC)
        return -2;
    for (i = 0; i < PS_SLOTS; i++) {
        ps_hdr_t h;
        uint32_t s[PS_MAXS], t, outside = 0;
        if (!ps_in(i, best))
            continue;
        if (ps_check(i, &h, 1) || ps_alloc(ps_size(i), best, s) || ps_prog(s, h.structure, h.name, ps_vbuf, h.nvals, h.magic == PS_MAGIC2))
            return -1;
        for (t = i; t < PS_SLOTS; t = ps_link[t])
            outside |= t / PS_PER_SEC != best;
        if (outside)
            ps_kill(i);                                 /* (a slot outside the sector: killed; a record's slots always
                                                         * share one, so only a store written otherwise has this) */
        else
            ps_drop(i);                                 /* (its copy is live: the erase below takes it) */
    }
    fm1_wdt_feed();
    if (st_erase(PS_BASE + best * 0x1000u))
        return -1;
    for (k = 0; k < PS_PER_SEC; k++) {
        ps_state[best * PS_PER_SEC + k] = PS_CLEAN;
        ps_link[best * PS_PER_SEC + k] = PS_NONE;
    }
    return 0;
}

static uint32_t ps_count(uint32_t state)
{
    uint32_t i, n = 0;
    for (i = 0; i < PS_SLOTS; i++)
        n += ps_state[i] == state || (state == PS_CLEAN && ps_state[i] == PS_BLANK) || (state == PS_LIVE && ps_state[i] == PS_TAIL);
    return n;
}

/* what a record of k slots counts against PS_MAX: its slots, one more for a record of three or four (a sector holds three
 * of three slots or two of four, its rest no such record can use): with the spare sector, a store at PS_MAX of records
 * of one size still has a sector compaction can make room in for one more of that size (D-1675) */
static uint32_t ps_cost(uint32_t k) { return k > 2u ? k + 1u : k; }

/* the live records' cost (ps_cost) */
static uint32_t ps_used(void)
{
    uint32_t i, n = 0;
    for (i = 0; i < PS_SLOTS; i++)
        if (ps_state[i] == PS_LIVE)
            n += ps_cost(ps_size(i));
    return n;
}

/* a store of `need` slots has room as ps_alloc will place it (the spare sector left alone); none either while no sector
 * is clean whole (a cut compaction left none: the next compaction makes one first) */
static int ps_room(uint32_t need)
{
    uint32_t sec, k, c, whole = 0, spare = ps_spare(), room = 0;
    for (sec = 0; sec < PS_NSEC; sec++) {
        for (k = 0, c = 0; k < PS_PER_SEC; k++)
            c += ps_state[sec * PS_PER_SEC + k] == PS_CLEAN;
        whole += c == PS_PER_SEC;
        room |= sec != spare && c >= need;
    }
    return whole && room;
}

/* store a record (one of the same structure and name is replaced): src as v1 values (mode 0), v2 values (mode 1: the
 * descriptor is built in ps_vbuf after any compaction) or a v2 payload (mode 2), n values / words; 0 = ok, -1 flash,
 * -2 full, -3 too many values / a malformed payload. Before it, PS_KEEP clean slots beyond the record's are kept
 * (compacting while there are dead ones, and while no sector has the record's slots clean), so a compaction always has
 * room. The live records count ps_cost each against PS_MAX. */
static int ps_store(uint32_t structure, const char *name, const int32_t *src, uint32_t n, uint32_t mode)
{
    int old;
    uint32_t nw = mode == 1u ? n + 1u : n, need = ps_slots_for(nw), s[PS_MAXS], i;
    if ((mode == 0u && n > PS_V1_MAXV) || (mode == 1u && n > PS_MAXV) || (mode == 2u && !ps_body_ok(src, n)))
        return -3;
    old = ps_find(structure, name);                     /* (ps_find scans first) */
    if (ps_used() + ps_cost(need) > PS_MAX + (old < 0 ? 0u : ps_cost(ps_size((uint32_t)old))))
        return -2;
    for (i = 0; i < PS_SLOTS; i++)                      /* blank headers over values (a cut write) are not clean: known
                                                         * before the clean slots are counted (each slot read once a boot) */
        if (ps_state[i] == PS_BLANK)
            ps_state[i] = ps_clean(i) ? PS_CLEAN : PS_DEAD;
    while ((ps_count(PS_CLEAN) < PS_KEEP + need || !ps_room(need)) && ps_count(PS_DEAD)) {
        int rc = ps_compact();
        if (rc == -2)
            break;                                      /* (none fits: what clean slots there are take it, if enough) */
        if (rc)
            return -1;
        old = ps_find(structure, name);                 /* (compaction moves records) */
    }
    if (ps_alloc(need, PS_NSEC, s))
        return -2;
    if (mode == 1u) {                                   /* (backwards: src may be ps_vbuf itself) */
        for (i = n; i > 0u; i--)
            ps_vbuf[i] = src[i - 1u];
        ps_vbuf[0] = (int32_t)(n | PS_LAYOUT2 << 24);
        src = ps_vbuf;
    }
    if (ps_prog(s, structure, name, src, nw, mode != 0u))
        return -1;
    if (old >= 0)
        ps_kill((uint32_t)old);                         /* only now: the replaced record goes */
    return 0;
}

/* store a preset of n values: v1 up to PS_V1_MAXV (older firmware reads it), else v2 without sections */
static int ps_put(uint32_t structure, const char *name, const int32_t *vals, uint32_t n)
{
    return ps_store(structure, name, vals, n, n > PS_V1_MAXV ? 1u : 0u);
}

/* store a v2 payload of nw words as given (descriptor first; body must not be ps_vbuf): ps_put's codes */
static int ps_put2(uint32_t structure, const char *name, const int32_t *body, uint32_t nw)
{
    return ps_store(structure, name, body, nw, 2u);
}

/* delete a preset; 0 = ok, -1 none */
static int ps_del(uint32_t structure, const char *name)
{
    int i = ps_find(structure, name);
    if (i < 0)
        return -1;
    ps_kill((uint32_t)i);
    return 0;
}

/* the live presets of a structure (structure 0: every one), in name order: how many; with out != 0 their slots, at most max */
static uint32_t ps_list(uint32_t structure, uint8_t *out, uint32_t max)
{
    uint32_t i, n = 0, k;
    ps_hdr_t h, o;
    ps_ensure();
    for (i = 0; i < PS_SLOTS; i++) {
        if (ps_state[i] != PS_LIVE || ps_check(i, &h, 0) || (structure && h.structure != structure))
            continue;
        if (out && n < max) {                           /* insertion by name */
            for (k = n; k > 0 && !ps_check(out[k - 1u], &o, 0) && ps_name_cmp(o.name, h.name) > 0; k--)
                out[k] = out[k - 1u];
            out[k] = (uint8_t)i;
        }
        n++;
    }
    return n;
}

/* slot i's record: its structure, name (PS_NAME + 1 bytes) and values (ps_vals(), *n of them; a v2 record's sections:
 * ps_section); 0 = ok */
static int ps_read(uint32_t i, uint32_t *structure, char *name, uint32_t *n)
{
    ps_hdr_t h;
    uint32_t k;
    ps_ensure();
    if (i >= PS_SLOTS || ps_state[i] != PS_LIVE || ps_check(i, &h, 1))
        return -1;
    *structure = h.structure;
    *n = ps_rv == 2u ? (uint32_t)ps_vbuf[0] & 0x3FFu : h.nvals;
    for (k = 0; k < PS_NAME; k++)
        name[k] = h.name[k];
    name[PS_NAME] = 0;
    return 0;
}

/* slot i's name (PS_NAME + 1 bytes), from its header alone (ps_read also reads the values); 0 = ok */
static int ps_name_of(uint32_t i, char *name)
{
    ps_hdr_t h;
    uint32_t k;
    ps_ensure();
    if (i >= PS_SLOTS || ps_state[i] != PS_LIVE || ps_check(i, &h, 0))
        return -1;
    for (k = 0; k < PS_NAME; k++)
        name[k] = h.name[k];
    name[PS_NAME] = 0;
    return 0;
}

/* every stored-pattern id a live record's PATTERN or SONG section names, to each (once per mention; patlink.c pl_gc and
 * PAT_DEL keep them, D-1677). Reads every v2 record (ps_vbuf: the record read last changes) */
static void ps_pointer_ids(void (*each)(uint32_t id, void *ctx), void *ctx)
{
    ps_hdr_t h;
    const int32_t *s;
    uint32_t i, w, k;
    ps_ensure();
    for (i = 0; i < PS_SLOTS; i++) {
        if (ps_state[i] != PS_LIVE || ps_check(i, &h, 0) || h.magic != PS_MAGIC2 || ps_check(i, &h, 1))
            continue;
        if ((s = ps_section(PS_SEC_PATTERN, &w)) && w >= 1u && ((uint32_t)s[0] & 0xFFFFu))
            each((uint32_t)s[0] & 0xFFFFu, ctx);
        if ((s = ps_section(PS_SEC_SONG, &w)) != 0)
            for (k = 1; k < w; k++)
                if ((uint32_t)s[k] >> 16)
                    each((uint32_t)s[k] >> 16, ctx);
    }
}
