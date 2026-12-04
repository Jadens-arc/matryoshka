/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 glvno */
/* The factory content in two tiers (#915, D-179 amended 2026-11-15, docs/ledger/patch-format.md D-1020, link commands
 * D-490).
 *
 * The firmware tier is compiled in (factory_tier.h FC_TIER, web/src/factory-tiers.ts FIRMWARE_TIER) and always plays: the
 * factory patches unlikely to change. The factory region holds the rest: the
 * other factory patches, every factory engine preset, the factory drum patterns, and a copy of any firmware-tier patch
 * fixed since that firmware shipped. It lives in the 18 flash sectors 0xEA000 .. 0xFBFFF (the stock package fills them
 * with its USR file, our update loader never writes them); the editor writes it over the link (FACT_BEGIN, FACT_WRITE,
 * FACT_SUM, FACT_READ, FACT_COMMIT, FACT_INFO), so presets and region patches change without a firmware release.
 *
 * What the firmware reads is the two merged (fc_merge): the tier's patches in their order, each replaced by the region's
 * record of the same name when that one's revision is higher, then the region's other patches; the region's patterns
 * found before the tier's; the presets only from the region. A factory preset is found by its engine structure (the
 * running patch's), so a preset whose structure no installed patch has is never offered and never plays wrong. Without a
 * valid region the tier alone plays (the FM-1 says FACTORY SOUNDS MISSING:, main.c).
 *
 * An image, all little endian (web/scripts/factory-region.ts writes both):
 *   header, 64 bytes at the image's start: u32 magic "MFC1" (programmed last in the region: the commit), u8 layout
 *   (FC_LAYOUT), u8 the newest patch format a record uses (the firmware must play it: the oldest firmware the content
 *   needs), u16 the content's version (an ordinal over the released factory sets: the editor compares it, a patch record's
 *   revision defaults to it), u32 the factory set (24 bits, as the settings record keeps it), u32 the body's length, u32
 *   its CRC-32, u16 counts of patches, presets, patterns, released sets, dictionary values and migrations (0: firmware
 *   1.10 to 1.28 moved user presets with its tier's, D-865), u32 the offsets (from the image's start) of the patch
 *   directory, the presets, the dictionary, the patterns, the released sets and the (empty) migrations, u8 the bits of a
 *   dictionary index, u8 kind (FC_KIND_REGION, FC_KIND_TIER), u16 the count of released
 *   copies, u16 (layouts 2 and 3: the length of the demo sets at the body's end, which this firmware ignores; layout 5
 *   on: the boot logo's, below; else spare), u16
 *   CRC-16 (m1_crc16) of bytes 4..61;
 *   patches: 36 bytes each (layout 6 on: 40, fc_recsz): name[20], u32 offset of the packed bytes (layout 6 on:
 *     mc_unpack.h's coder; before: lz_unpack.h), u16 packed length, u16 length, u16 CRC-16 of the packed bytes, u16 the
 *     slot FACTORY RESET puts it in, u16 revision, u16 spare; layout 6 on: u32 the CRC-32 of what a factory slot keeps of
 *     the patch (fm1_save.h fs_rest_crc, factory-region.ts restCrc), which a load compares instead of decoding (D-1703);
 *   presets: u32 structure each (one column, for the scans), then 16 bytes each: u16 offset of its values (dictionary
 *     indexes, low bits first, 2 spare bytes after), u16 their bytes, u16 the preset whose values it changes (0xFFFF
 *     none: complete), u16 offset of its changed rows (one byte each), u16 offset of its name (NUL ended), u8 values (the
 *     count's low bits), u8 changed rows, u16 CRC-16 of the values' and rows' bytes, u8 the values' count's high bits
 *     (layout 5; spare, 0, before), u8 spare; offsets from the presets' start;
 *   dictionary: i32 each;
 *   patterns: 24 bytes each: u32 identity, u32 structure, u16 offset of its note words (u32 each), u8 notes, u8 len,
 *     u8 rate, u8 swing, u8 dir, u8 spare, i32 gate, u16 offset of its name, u16 CRC-16 of the note words; offsets from
 *     the patterns' start;
 *   released sets: 12 bytes each: u32 set, u64 which of this image's patches it had (bit n: patch n);
 *   released copies, right after the released sets (a firmware before them reads the count as spare bytes, and neither):
 *     12 bytes each: u32 FNV-1a and u32 CRC-32 of the bytes, u16 their length, u8 this image's patch, u8 spare. Each is
 *     a copy of that patch's name a release wrote whose bytes differ from today's (web/scripts/released-factory.json):
 *     a slot that still holds one gets today's patch (bank_upgrade.h, D-887);
 *   the boot logo (layout 5 on, 1.35: header bytes 60..61 its length N, 0 none; spare in layouts 4 and 5 before, which
 *     no firmware reads): the image's last N bytes, after the body's 16 zero bytes (tools/gen_splash.py, splash.c);
 *   the HELP sections (1.36, D-1466: the controls sheet's and the GUIDE's words), between those zero bytes and the logo,
 *     each ending with a trailer: u16 its length, 'H', '1' (fc_help below; web/scripts/help-section.ts);
 * This firmware reads layouts FC_LAYOUT_MIN..FC_LAYOUT. Layout 4 is for firmware whose kit cards hold their DRUMS track
 * (#1202 K2, D-1062: the kits' presets and preset patterns are made for those cards) and that has no demo sets (#1202
 * G8); layouts 2 and 3 end the body with the demo sets (#1179), skipped here. Layout 5 (1.34, D-1682) is layout 4 whose
 * factory presets hold up to FC_VALUES values (Cassia 1's with DUCK: 186); 1.30 .. 1.33 read layout 4 alone. Layout 6
 * (1.36, D-1703) is layout 5 whose patches are coded with mc_unpack.h's coder (about a quarter smaller than LZ) and
 * whose patch records carry the CRC-32 a load compares a factory slot by (fc_patch_crc): decoding a patch takes
 * milliseconds. 1.34 and 1.35 read layout 5 alone and refuse a layout 6 region as newer (the tier alone plays, never a
 * patch unpacked wrong), and the editor keeps v1.35.0's v30 image for them. The firmware tier is an image of the same
 * layout. 1.25 reads layouts 1 and 2 and 1.24.x layout 1 alone; the editor keeps an image of each for them
 * (web/public/firmware/factory/, D-1020).
 * The update loader erases a sector of this region whose last 256 bytes look like an update record
 * (firmware/loader/ldr_record.h); the image's writer keeps every sector clear of that, and FACT_WRITE refuses such a page.
 *
 * Writing (power-cut safe, the order of the preset store's commit): FACT_BEGIN erases sector 0 (the header goes: the
 * tier alone plays from then on), FACT_WRITE programs pages (offset 0 of sectors 1..17 erases the sector first; sector 0
 * keeps bytes 0..63 for the header), FACT_COMMIT checks the header and the body's CRC-32 against the flash, programs the
 * header without its magic, then the magic. A cut before the magic leaves no content (the tier alone); the editor runs
 * the install again and skips the sectors whose FACT_SUM already matches. Needs st_read / st_erase / st_prog
 * (storage_hw.c), m1_crc16, M1_NAME (proto.c), lz_unpack.h, mc_unpack.h, ldr_record.h, factory_tier.h. Host tests:
 * tools/factory_test.sh. */
#include "lz_unpack.h"
#include "mc_unpack.h"
#include "../loader/ldr_record.h"
#include "factory_tier.h"

#define FC_BASE 0xEA000u                /* the region: 18 sectors, below Felucca's globals (0xFC000) */
#define FC_SECTORS 18u
#define FC_SIZE (FC_SECTORS * 0x1000u)
#define FC_MAGIC 0x3143464Du            /* "MFC1" */
#define FC_LAYOUT 6u
#define FC_LAYOUT_MIN 1u                /* the oldest layout this firmware reads */
#define FC_LAYOUT_MC 6u                 /* the first whose patches are coded with mc_unpack.h's coder (LZ before) */
#define FC_HDR 64u
#define FC_REC 40u                      /* a patch record, layout 6 on (fc_recsz; 36 before) */
#define FC_KIND_REGION 0u               /* header byte 57: an image for the region */
#define FC_KIND_TIER 1u                 /* ... the firmware tier (FC_TIER) */
#define FC_PATCHES 64u                  /* patches at most, in each image and merged (the bank's masks are 64 bits) */
#define FC_NOTES 32u                    /* a pattern's note words at most */
#define FC_PNAME 16u                    /* a preset's or pattern's name */
#define FC_STRUCT_PRESETS 32u           /* factory presets of one structure at most (pages_ui.c pr_list; factory-region.ts refuses more) */
#define FC_VALUES 351u                  /* a factory preset's values at most (presetstore.c PS_MAXV; factory-region.ts PRESET_VALUES) */
#define FC_TIER_SET 0xFFFFFFu           /* the factory set of a bank written from the firmware tier alone */
#define FC_IN_REGION 0x80u              /* fc_pmap: the record is the region's */
#define FC_NOIDX 0xFFu
enum { FC_NONE, FC_OK, FC_NEWER, FC_DAMAGED };   /* the region's state (FACT_INFO) */

typedef struct {
    uint32_t magic;
    uint8_t layout, format;
    uint16_t version;
    uint32_t set, len, crc;
    uint16_t npatch, npreset, npattern, nreleased, ndict;
    uint16_t neffect;                   /* layout 5: the built-in effects (header bytes 30..31; in the struct's padding) */
    uint32_t patch, preset, dict, pattern, released;
    uint8_t bits;                       /* a dictionary index's bits (1..16) */
    uint8_t kind;                       /* FC_KIND_REGION, FC_KIND_TIER */
    uint16_t ncopy;                     /* released copies (in the struct's padding: no larger than before) */
} fc_hdr_t;

typedef struct {                        /* a factory pattern (fc_pattern) */
    uint32_t identity, structure;
    char name[FC_PNAME + 1u];
    uint32_t notes[FC_NOTES];
    uint16_t n;
    uint8_t len, rate, swing, dir;
    int32_t gate;
} fc_pattern_t;

/* FC_MEM: where the headers and the merged list live (modular.c: NOINIT, the RAM region has no room to spare); fc_scan
 * sets them before anything reads them, so they need no zeroing */
#ifndef FC_MEM
#define FC_MEM
#endif
static fc_hdr_t ft FC_MEM;              /* the firmware tier's header (FC_TIER) */
static fc_hdr_t fr FC_MEM;              /* the region's, while fc_region */
static uint8_t fc_region;               /* 1: the region's content is valid and read */
static uint8_t fc_state;                /* the region's state (FC_NONE ..) */
static uint8_t fc_writing;              /* FACT_BEGIN ran since boot (no commit yet) */
static uint8_t fc_sync_due;             /* a commit put new content in: main.c brings the bank to it */
static uint8_t boot_safe;               /* safe mode (main.c sets it at boot): the help text is not read (fc_help) */
static uint8_t fc_np;                   /* the merged patches: the tier's record t is merged patch t */
static uint8_t fc_pmap[FC_PATCHES] FC_MEM;   /* merged patch i: its record (FC_IN_REGION: the region's) */
static uint8_t fc_ridx[FC_PATCHES] FC_MEM;   /* the region's record r: its merged index (FC_NOIDX: none, the list is full) */

static uint32_t fc_u16(const uint8_t *p) { return (uint32_t)p[0] | (uint32_t)p[1] << 8; }
static uint32_t fc_u32(const uint8_t *p) { return fc_u16(p) | fc_u16(p + 2) << 16; }
static uint32_t fc_recsz(const fc_hdr_t *h) { return h->layout >= FC_LAYOUT_MC ? FC_REC : 36u; }   /* a patch record's bytes */

/* bytes of the region (st_read) or of the tier (compiled in): 0 ok */
static int fc_rd(int region, uint32_t off, void *dst, uint32_t n)
{
    uint8_t *d = dst;
    uint32_t i;
    if (region)
        return off <= FC_SIZE && n <= FC_SIZE - off ? st_read(FC_BASE + off, dst, n) : -1;
    if (off > sizeof FC_TIER || n > sizeof FC_TIER - off)
        return -1;
    for (i = 0; i < n; i++)
        d[i] = FC_TIER[off + i];
    return 0;
}

static uint32_t fc_crc16(uint32_t c, const uint8_t *p, uint32_t n)   /* CRC-16/CCITT-FALSE from c (m1_crc16: from 0xFFFF) */
{
    uint32_t k;
    while (n--) {
        c ^= (uint32_t)*p++ << 8;
        for (k = 0; k < 8u; k++)
            c = c & 0x8000u ? ((c << 1) ^ 0x1021u) & 0xFFFFu : (c << 1) & 0xFFFFu;
    }
    return c;
}

static uint32_t fc_crc32(uint32_t c, const uint8_t *p, uint32_t n)   /* CRC-32 (IEEE), c from ~0, inverted at the end */
{
    static const uint32_t T[16] = {                     /* (a nibble at a time: 64 bytes of table, about 4x the bitwise loop) */
        0x00000000u, 0x1DB71064u, 0x3B6E20C8u, 0x26D930ACu, 0x76DC4190u, 0x6B6B51F4u, 0x4DB26158u, 0x5005713Cu,
        0xEDB88320u, 0xF00F9344u, 0xD6D6A3E8u, 0xCB61B38Cu, 0x9B64C2B0u, 0x86D3D2D4u, 0xA00AE278u, 0xBDBDF21Cu };
    while (n--) {
        c ^= *p++;
        c = (c >> 4) ^ T[c & 15u];
        c = (c >> 4) ^ T[c & 15u];
    }
    return c;
}

/* a header's 64 bytes into h: 0 when it is ours and whole (its own CRC; counts and sections inside the body) */
static int fc_parse(const uint8_t *b, fc_hdr_t *h)
{
    h->magic = fc_u32(b);
    h->layout = b[4];
    h->format = b[5];
    h->version = (uint16_t)fc_u16(b + 6);
    h->set = fc_u32(b + 8) & 0xFFFFFFu;
    h->len = fc_u32(b + 12);
    h->crc = fc_u32(b + 16);
    h->npatch = (uint16_t)fc_u16(b + 20);
    h->npreset = (uint16_t)fc_u16(b + 22);
    h->npattern = (uint16_t)fc_u16(b + 24);
    h->nreleased = (uint16_t)fc_u16(b + 26);
    h->ndict = (uint16_t)fc_u16(b + 28);
    h->neffect = (uint16_t)(h->layout >= 5u ? fc_u16(b + 30) : 0u);
    h->patch = fc_u32(b + 32);
    h->preset = fc_u32(b + 36);
    h->dict = fc_u32(b + 40);
    h->pattern = fc_u32(b + 44);
    h->released = fc_u32(b + 48);
    h->bits = b[56];
    h->kind = b[57];
    h->ncopy = (uint16_t)fc_u16(b + 58);
    if (h->magic != FC_MAGIC || fc_u16(b + 62) != m1_crc16(b + 4, 58u) || h->len > FC_SIZE - FC_HDR)
        return -1;
    if (h->npatch > FC_PATCHES || !h->bits || h->bits > 16u)
        return -1;
    return 0;
}

/* the region's content checked: its header, an image for the region, the layout and format this firmware reads, the
 * body's CRC-32 */
static uint32_t fc_check(fc_hdr_t *h)
{
    uint8_t b[256];
    uint32_t off, c = 0xFFFFFFFFu;
    if (st_read(FC_BASE, b, FC_HDR) || fc_parse(b, h) || h->kind != FC_KIND_REGION)
        return FC_NONE;
    if (h->layout < FC_LAYOUT_MIN || h->layout > FC_LAYOUT || h->format > ENG_PATCH_VERSION)
        return FC_NEWER;
    for (off = 0; off < h->len; off += sizeof b) {
        uint32_t n = h->len - off < sizeof b ? h->len - off : sizeof b;
        if (st_read(FC_BASE + FC_HDR + off, b, n))
            return FC_DAMAGED;
        c = fc_crc32(c, b, n);
    }
    return ~c == h->crc ? FC_OK : FC_DAMAGED;
}

/* the merged patch list (see the top): the tier's in order, a region record of the same name in its place when that
 * one's revision is higher, then the region's others */
static void fc_merge(void)
{
    uint8_t a[FC_REC], b[FC_REC];
    uint32_t t, r, k;
    for (t = 0; t < ft.npatch; t++)
        fc_pmap[t] = (uint8_t)t;
    fc_np = (uint8_t)ft.npatch;
    for (r = 0; fc_region && r < fr.npatch; r++) {
        fc_ridx[r] = FC_NOIDX;
        if (fc_rd(1, fr.patch + fc_recsz(&fr) * r, a, fc_recsz(&fr)))
            continue;
        for (t = 0; t < ft.npatch; t++) {
            if (fc_rd(0, ft.patch + fc_recsz(&ft) * t, b, fc_recsz(&ft)))
                continue;
            for (k = 0; k < M1_NAME && a[k] == b[k]; k++)
                ;
            if (k == M1_NAME)
                break;
        }
        if (t < ft.npatch) {                            /* a firmware-tier patch's copy: the newer revision plays */
            fc_ridx[r] = (uint8_t)t;
            if (fc_u16(a + 32) > fc_u16(b + 32))
                fc_pmap[t] = (uint8_t)(FC_IN_REGION | r);
        } else if (fc_np < FC_PATCHES) {
            fc_pmap[fc_np] = (uint8_t)(FC_IN_REGION | r);
            fc_ridx[r] = fc_np++;
        }
    }
}

/* boot, and after a commit: the tier, and the region's content when valid */
static uint8_t fc_scanned;
static void fc_scan(void)
{
    fc_hdr_t h;
    fc_scanned = 1;
    if (fc_parse(FC_TIER, &ft))                         /* (export-defs writes a whole one: never) */
        ft.npatch = ft.npreset = ft.npattern = ft.nreleased = ft.ncopy = 0;
    fc_state = flash_ok ? (uint8_t)fc_check(&h) : (uint8_t)FC_NONE;
    fc_region = fc_state == FC_OK;
    if (fc_region)
        fr = h;
    fc_merge();
}
/* scanned (the first use scans, so a host test needs no boot) */
static void fc_ready(void)
{
    if (!fc_scanned)
        fc_scan();
}

/* the factory set a bank brought to today's content keeps: the region's, else FC_TIER_SET (a region added later brings
 * the rest) */
static uint32_t fc_set(void)
{
    fc_ready();
    return fc_region ? fr.set : FC_TIER_SET;
}

/* ---- patches */

static uint32_t fc_npatches(void) { fc_ready(); return fc_np; }

/* merged patch i's record into e (FC_REC bytes; fc_recsz of its image read): 0 ok */
static int fc_rec(uint32_t i, uint8_t *e)
{
    uint32_t m;
    if (i >= fc_npatches())
        return -1;
    m = fc_pmap[i];
    return m & FC_IN_REGION ? fc_rd(1, fr.patch + fc_recsz(&fr) * (m & 0x7Fu), e, fc_recsz(&fr))
        : fc_rd(0, ft.patch + fc_recsz(&ft) * m, e, fc_recsz(&ft));
}

/* 1 when merged patch i is read from the region */
static int fc_patch_region(uint32_t i) { return i < fc_npatches() && (fc_pmap[i] & FC_IN_REGION); }

/* the CRC-32 of what a factory slot keeps of patch i (its record's bytes 36..39, fm1_save.h fs_rest_crc) into *crc: 0 ok,
 * -1 none (an image before layout 6: decode the patch to compare) */
static int fc_patch_crc(uint32_t i, uint32_t *crc)
{
    uint8_t e[FC_REC];
    if (fc_rec(i, e) || (fc_patch_region(i) ? fr.layout : ft.layout) < FC_LAYOUT_MC)
        return -1;
    *crc = fc_u32(e + 36);
    return 0;
}

/* patch i's name (M1_NAME bytes, NUL padded), length and slot: 0 ok */
static int fc_patch_info(uint32_t i, char *name, uint32_t *len, uint32_t *slot)
{
    uint8_t e[FC_REC];
    uint32_t k;
    if (fc_rec(i, e))
        return -1;
    for (k = 0; k < M1_NAME; k++)
        name[k] = (char)(e[k] >= 32u && e[k] < 127u ? e[k] : 0);
    if (len)
        *len = fc_u16(e + 26);
    if (slot)
        *slot = fc_u16(e + 30);
    return 0;
}

/* src[0..n) decoded into dst[0..len) with mc_unpack.h (src may be dst's end): 0 ok. Not inlined: the decoder's 1.5 KB of
 * scratch is on the stack only while one patch decodes */
static __attribute__((noinline)) int fc_mc(const uint8_t *src, uint32_t n, uint8_t *dst, uint32_t len)
{
    mc_scratch_t s;
    return mc_unpack(src, n, dst, len, &s);
}

/* patch i unpacked into buf (cap bytes): its length, -1 unreadable. The packed bytes are read into buf's end and unpacked
 * in place (the image's writer checks that the output never reaches input not yet read, for cap M1_PATCH_MAX) */
static int32_t fc_patch(uint32_t i, uint8_t *buf, uint32_t cap)
{
    uint8_t e[FC_REC];
    uint32_t lz, len, region;
    if (fc_rec(i, e))
        return -1;
    lz = fc_u16(e + 24);
    len = fc_u16(e + 26);
    region = (uint32_t)fc_patch_region(i);
    if (!lz || lz > cap || len > cap || fc_rd((int)region, fc_u32(e + 20), buf + cap - lz, lz) ||
        m1_crc16(buf + cap - lz, lz) != fc_u16(e + 28))
        return -1;
    if ((region ? fr.layout : ft.layout) >= FC_LAYOUT_MC)
        return fc_mc(buf + cap - lz, lz, buf, len) ? -1 : (int32_t)len;
    return lz_unpack(buf + cap - lz, lz, buf, cap) == (int32_t)len ? (int32_t)len : -1;
}

/* the released set `set`: which of the merged patches it had (*has; an image that does not know the set counts as
 * having every patch some released set of it had, a build between releases); *any: those any released set had. 1 when
 * an image knows the set */
static int fc_released(uint32_t set, uint64_t *has, uint64_t *any)
{
    uint8_t e[12];
    uint32_t k, n, img;
    int found = 0;
    fc_ready();
    *has = *any = 0;
    for (img = 0; img < 2u; img++) {
        const fc_hdr_t *h = img ? &fr : &ft;
        uint64_t mine = 0, all = 0;
        int got = 0;
        if (img && !fc_region)
            break;
        for (k = 0; k < h->nreleased; k++) {
            uint64_t bits, m = 0;
            if (fc_rd((int)img, h->released + 12u * k, e, sizeof e))
                break;
            bits = (uint64_t)fc_u32(e + 4) | (uint64_t)fc_u32(e + 8) << 32;
            for (n = 0; n < h->npatch; n++) {               /* (this image's patch n: its merged index) */
                uint32_t at = img ? fc_ridx[n] : n;
                if ((bits >> n & 1u) && at != FC_NOIDX)
                    m |= (uint64_t)1 << at;
            }
            all |= m;
            if (fc_u32(e) == set) {
                mine = m;
                got = 1;
            }
        }
        *any |= all;
        *has |= got ? mine : all;
        found |= got;
    }
    return found;
}

/* ---- released copies (D-887 amended 2026-11-19, bank_upgrade.h): the tier's, then the region's */

static uint32_t fc_fnv32(uint32_t h, const uint8_t *p, uint32_t n)   /* FNV-1a from h (0x811C9DC5 to start) */
{
    while (n--)
        h = (h ^ *p++) * 0x01000193u;
    return h;
}

static uint32_t fc_ncopies(void) { fc_ready(); return ft.ncopy + (fc_region ? fr.ncopy : 0u); }

/* released copy k: its length, FNV-1a and CRC-32 into *len, *fnv, *crc; the merged patch it is a copy of, -1 none (an
 * image's patch the merged list has no room for, a section past the body) */
static int fc_copy(uint32_t k, uint32_t *len, uint32_t *fnv, uint32_t *crc)
{
    uint8_t e[12];
    uint32_t region, at;
    const fc_hdr_t *h;
    if (k >= fc_ncopies())                              /* (scans first) */
        return -1;
    region = k >= ft.ncopy;
    h = region ? &fr : &ft;
    k -= region ? ft.ncopy : 0u;
    at = h->released + 12u * (h->nreleased + k);
    if (at + 12u > FC_HDR + h->len || fc_rd((int)region, at, e, sizeof e) || e[10] >= h->npatch)
        return -1;
    *fnv = fc_u32(e);
    *crc = fc_u32(e + 4);
    *len = fc_u16(e + 8);
    at = region ? fc_ridx[e[10]] : e[10];
    return at == FC_NOIDX ? -1 : (int)at;
}

/* ---- the boot logo (splash.c): its length (0 none: no valid region, an older one or none in it) and *off its offset in
 * the region */
static uint32_t fc_logo(uint32_t *off)
{
    uint8_t b[2];
    uint32_t n;
    fc_ready();
    if (!fc_region || fr.layout < 5u || fc_rd(1, 60u, b, 2u) || (n = fc_u16(b)) > fr.len)
        return 0;
    *off = FC_HDR + fr.len - n;
    return n;
}

/* ---- the help text (1.36, D-1466; web/scripts/help-section.ts writes it): help_ui.c's controls sheet and menu.c's GUIDE
 * read their words from the HELP section whose signature is this firmware's (factory_tier.h FC_HELP_SIG), found by walking
 * back from the logo (the body's end without one) through the sections' trailers (u16 the section's length, 'H', '1').
 * A section: 12 bytes (u8 version, u8 blocks, u16 the sheet's strings, u16 the GUIDE's, u8 tabs, u8 spare, u32 its
 * signature), u16 per tab its lines' offset, 8 bytes per block (u16 offset, u16 its bytes, u16 its length: the same when
 * stored, else coded (mc_unpack.h); u16 its first string), the tabs' lines (0xFF ended), the blocks' NUL-ended strings.
 * Offsets from the section's start. None (0): no valid region, an older one, one without this firmware's help, safe
 * mode; the pages show a note in its place */
#define FC_HELP_V 1u
#define FC_HELP_HEAD 12u
#define FC_HELP_BLK 512u                /* a block's bytes at most (help-section.ts HELP_BLOCK) */
static uint32_t fc_help(void)
{
    uint8_t b[FC_HELP_HEAD];
    uint32_t end, n, k;
    fc_ready();
    if (!fc_region || boot_safe)
        return 0;
    if (!fc_logo(&end))
        end = FC_HDR + fr.len;
    for (k = 0; k < 4u; k++) {
        if (end < FC_HDR + 4u || fc_rd(1, end - 4u, b, 4u) || b[2] != 'H' || b[3] != '1' || (n = fc_u16(b)) > end - 4u - FC_HDR)
            return 0;
        end -= 4u + n;
        if (n >= FC_HELP_HEAD && !fc_rd(1, end, b, FC_HELP_HEAD) && b[0] == FC_HELP_V && fc_u32(b + 8) == FC_HELP_SIG)
            return end;
    }
    return 0;
}

/* the GUIDE's strings in the section at `at` (fc_help; they follow the sheet's): 0 none */
static uint32_t fc_help_guide(uint32_t at)
{
    uint8_t e[6];
    return at && !fc_rd(1, at, e, sizeof e) ? fc_u16(e + 4) : 0u;
}

/* tab k's lines of the section at `at` (fc_help) into out (cap bytes, 0xFF after the last; cut at cap): 0 ok */
static int fc_help_tab(uint32_t at, uint32_t k, uint8_t *out, uint32_t cap)
{
    uint8_t e[FC_HELP_HEAD];
    if (!at || fc_rd(1, at, e, FC_HELP_HEAD) || k >= e[6] || fc_rd(1, at + FC_HELP_HEAD + 2u * k, e, 2u) ||
        fc_rd(1, at + fc_u16(e), out, cap))
        return -1;
    out[cap - 1u] = 0xFFu;
    return 0;
}

/* strings i .. i + cnt - 1 of the section at `at` (fc_help) into dst, cap bytes each (NUL ended, cut to fit; one past the
 * last string empty): the last one's length, -1 none (i past the last, a block unreadable). Each block is read once for
 * all its strings: into a buffer's end and, coded, unpacked in place (fc_mc; help-section.ts checks that for
 * FC_HELP_BLK). Not inlined: the buffer is on the stack only while it reads */
static __attribute__((noinline)) int32_t fc_help_str(uint32_t at, uint32_t i, uint32_t cnt, char *dst, uint32_t cap)
{
    uint8_t buf[FC_HELP_BLK], e[FC_HELP_HEAD];
    uint32_t nb, dir, total, k = 0, z, n, p = 0, end = 0, j = 0, q, r, s;
    if (!at || !cap || fc_rd(1, at, e, FC_HELP_HEAD) || i >= (total = fc_u16(e + 2) + fc_u16(e + 4)))
        return -1;
    nb = e[1];
    dir = at + FC_HELP_HEAD + 2u * e[6];
    for (q = 0; q < cnt; q++) {
        char *d = dst + q * cap;
        s = i + q;
        d[0] = 0;
        if (s >= total)
            continue;
        for (; j < s && p < end; p++)                   /* on in the block read last */
            j += !buf[p];
        if (p >= end) {                                 /* not in it: read the last block whose first string is s or before */
            for (k = nb; k--;) {
                if (fc_rd(1, dir + 8u * k, e, 8u))
                    return -1;
                if (fc_u16(e + 6) <= s)
                    break;
            }
            z = fc_u16(e + 2);
            n = fc_u16(e + 4);
            if (k >= nb || n > FC_HELP_BLK || z > n || fc_rd(1, at + fc_u16(e), buf + FC_HELP_BLK - z, z))
                return -1;
            p = FC_HELP_BLK - z;                        /* stored: the block where it was read */
            end = FC_HELP_BLK;
            if (z < n) {
                if (fc_mc(buf + FC_HELP_BLK - z, z, buf, n))
                    return -1;
                p = 0;
                end = n;
            }
            for (j = fc_u16(e + 6); j < s && p < end; p++)
                j += !buf[p];
        }
        for (k = 0, r = p; r < end && buf[r] && k + 1u < cap; r++)
            d[k++] = (char)buf[r];
        d[k] = 0;
    }
    return (int32_t)k;
}

/* ---- the built-in factory effects (layout 5, #1546; drawer.c): the region's alone, where layouts 1..4 kept the empty
 * migrations' section (header bytes 30..31 count them, 52..55 the section's offset): 12 bytes each, u32 structure, u32
 * offset of its packed EFD1 record (from the image's start), u16 packed length, u16 length */

static uint32_t fc_neffects(void) { fc_ready(); return fc_region && fr.layout >= 5u ? fr.neffect : 0u; }
static uint32_t fc_effects_at(void)                 /* (its offset, read from the header: no RAM for it) */
{
    uint8_t b[4];
    return fc_rd(1, 52u, b, 4u) ? FC_SIZE : fc_u32(b);
}
/* effect k's entry: its structure and length; 0 ok */
static int fc_effect_at(uint32_t k, uint32_t *structure, uint32_t *len)
{
    uint8_t e[12];
    if (k >= fc_neffects() || fc_rd(1, fc_effects_at() + 12u * k, e, sizeof e))
        return -1;
    *structure = fc_u32(e);
    *len = fc_u16(e + 10);
    return 0;
}
/* the definition of `structure` into dst (cap bytes; its packed bytes are read into dst's end first): its length, -1 none
 * (or one that does not fit, does not unpack) */
static int32_t fc_effect(uint32_t structure, uint8_t *dst, uint32_t cap)
{
    uint8_t e[12];
    uint32_t k, z, n;
    for (k = 0; k < fc_neffects(); k++) {
        if (fc_rd(1, fc_effects_at() + 12u * k, e, sizeof e))
            return -1;
        if (fc_u32(e) != structure)
            continue;
        z = fc_u16(e + 8);
        n = fc_u16(e + 10);
        if (z + n > cap || fc_rd(1, fc_u32(e + 4), dst + cap - z, z))
            return -1;
        return lz_unpack(dst + cap - z, z, dst, n) == (int32_t)n ? (int32_t)n : -1;
    }
    return -1;
}

/* ---- the factory engines' presets (the region's alone) */

static uint32_t fc_npresets(void) { fc_ready(); return fc_region ? fr.npreset : 0u; }

/* the first preset from `from` on of the structure, -1 none (the structures are read 64 at a time) */
static int fc_preset_find(uint32_t structure, uint32_t from)
{
    uint8_t b[256];
    uint32_t k, i, n;
    for (k = from; k < fc_npresets(); k += n) {
        n = fr.npreset - k < 64u ? fr.npreset - k : 64u;
        if (fc_rd(1, fr.preset + 4u * k, b, 4u * n))
            return -1;
        for (i = 0; i < n; i++)
            if (fc_u32(b + 4u * i) == structure)
                return (int)(k + i);
    }
    return -1;
}

static int fc_preset_entry(uint32_t k, uint8_t *e)
{
    return k < fc_npresets() ? fc_rd(1, fr.preset + 4u * fr.npreset + 16u * k, e, 16u) : -1;
}

/* preset k's structure (0 none) */
static uint32_t fc_preset_structure(uint32_t k)
{
    uint8_t b[4];
    return k < fc_npresets() && !fc_rd(1, fr.preset + 4u * k, b, 4u) ? fc_u32(b) : 0u;
}

/* the values' count of the preset entry e (layout 5: its high bits in byte 14) */
static uint32_t fc_preset_n(const uint8_t *e) { return e[10] | (fr.layout >= 5u ? (uint32_t)e[14] << 8 : 0u); }

/* preset k's name (FC_PNAME + 1 bytes, NUL ended) and its values' count: the count, -1 none */
static int fc_preset_name(uint32_t k, char *name)
{
    uint8_t e[16];
    uint32_t i;
    if (fc_preset_entry(k, e) || fc_rd(1, fr.preset + fc_u16(e + 8), name, FC_PNAME))
        return -1;
    for (i = 0; i < FC_PNAME && name[i]; i++)
        ;
    for (; i <= FC_PNAME; i++)
        name[i] = 0;
    return (int)fc_preset_n(e);
}

/* the n dictionary indexes packed at off of the presets (len bytes; fr.bits each, low bits first) into out: out[i], or
 * out[rows[i]] given rows; and the CRC-16 of the len bytes from *crc given crc: 0 ok. Read 64 bytes at a time */
static int fc_unpack(uint32_t off, uint32_t len, uint32_t n, const uint8_t *rows, int32_t *out, uint32_t *crc)
{
    uint8_t b[64];
    uint32_t at, k, i = 0, acc = 0, have = 0, mask = (1u << fr.bits) - 1u;
    for (at = 0; at < len; at += sizeof b) {
        uint32_t m = len - at < sizeof b ? len - at : sizeof b;
        if (fc_rd(1, fr.preset + off + at, b, m))
            return -1;
        if (crc)
            *crc = fc_crc16(*crc, b, m);
        for (k = 0; k < m; k++) {                       /* (have < fr.bits <= 16 before a byte: acc stays in 24 bits) */
            acc |= (uint32_t)b[k] << have;
            for (have += 8u; i < n && have >= fr.bits; i++, have -= fr.bits, acc >>= fr.bits)
                out[rows ? rows[i] : i] = (int32_t)(acc & mask);
        }
    }
    return i < n ? -1 : 0;
}

/* preset k's Q16 values into scratch (cap values): scratch, 0 unreadable. A preset that changes another's values reads
 * that one first, then its changed rows; the dictionary is read 64 values at a time */
static const int32_t *fc_preset_values(uint32_t k, int32_t *scratch, uint32_t cap)
{
    uint8_t e[16], r[256];
    uint32_t n, c, i, w, crc = 0xFFFFu, done[(FC_VALUES + 31u) / 32u];
    if (fc_preset_entry(k, e) || (n = fc_preset_n(e)) > cap || n > FC_VALUES || (c = e[11]) > n ||
        (c && fc_rd(1, fr.preset + fc_u16(e + 6), r, c)))
        return 0;
    for (i = 0; i < c; i++)
        if (r[i] >= n)
            return 0;
    if (fc_u16(e + 4) != 0xFFFFu) {                     /* the base's values, then the changed rows */
        uint8_t be[16];
        if (fc_preset_entry(fc_u16(e + 4), be) || fc_preset_n(be) != n ||
            fc_unpack(fc_u16(be), fc_u16(be + 2), n, 0, scratch, 0) || fc_unpack(fc_u16(e), fc_u16(e + 2), c, r, scratch, &crc))
            return 0;
    } else if (fc_unpack(fc_u16(e), fc_u16(e + 2), n, 0, scratch, &crc))
        return 0;
    if (fc_crc16(crc, r, c) != fc_u16(e + 12))         /* (over the values, then the rows) */
        return 0;
    for (i = 0; i < n; i++)
        if ((uint32_t)scratch[i] >= fr.ndict)
            return 0;
    for (i = 0; i < sizeof done / sizeof *done; i++)
        done[i] = 0;
    for (w = 0; w < fr.ndict; w += 64u) {               /* indexes to values, a window of the dictionary at a time (in r) */
        uint32_t m = fr.ndict - w < 64u ? fr.ndict - w : 64u;
        if (fc_rd(1, fr.dict + 4u * w, r, 4u * m))
            return 0;
        for (i = 0; i < n; i++)
            if (!(done[i >> 5] >> (i & 31u) & 1u) && (uint32_t)scratch[i] - w < m) {
                scratch[i] = (int32_t)fc_u32(r + 4u * ((uint32_t)scratch[i] - w));
                done[i >> 5] |= 1u << (i & 31u);
            }
    }
    return scratch;
}

/* ---- the factory drum patterns: the region's, then the tier's (a lookup by identity or name finds the region's
 * first) */

static uint32_t fc_npatterns(void) { fc_ready(); return (fc_region ? fr.npattern : 0u) + ft.npattern; }

/* pattern i into p: 0 ok */
static int fc_pattern(uint32_t i, fc_pattern_t *p)
{
    uint8_t e[24];
    uint32_t k, nr;
    int region;
    const fc_hdr_t *h;
    if (i >= fc_npatterns())                            /* (scans first: fc_region is set from here on) */
        return -1;
    nr = fc_region ? fr.npattern : 0u;
    region = i < nr;
    h = region ? &fr : &ft;
    if (!region)
        i -= nr;
    if (fc_rd(region, h->pattern + 24u * i, e, sizeof e))
        return -1;
    p->identity = fc_u32(e);
    p->structure = fc_u32(e + 4);
    p->n = e[10];
    p->len = e[11];
    p->rate = e[12];
    p->swing = e[13];
    p->dir = e[14];
    p->gate = (int32_t)fc_u32(e + 16);
    if (p->n > FC_NOTES || fc_rd(region, h->pattern + fc_u16(e + 8), p->notes, 4u * p->n) ||
        m1_crc16((const uint8_t *)p->notes, 4u * p->n) != fc_u16(e + 22) ||
        fc_rd(region, h->pattern + fc_u16(e + 20), p->name, FC_PNAME))
        return -1;
    for (k = 0; k < FC_PNAME && p->name[k]; k++)
        ;
    for (; k <= FC_PNAME; k++)
        p->name[k] = 0;
    return 0;
}

/* ---- the editor link (proto.c): the region written, read and checked */

/* FACT_INFO's bytes into out (FC_INFO_LEN): the region's state, the layout this firmware reads, the region header's
 * layout, format, version, set, body length and patches, flags (bit 0 writing, bit 1 the tier alone plays), the region's
 * size, the newest patch format this firmware plays, the tier's version and patches, the merged patches, the signature of
 * the HELP section this firmware reads and whether the region has it (1.36, D-1466: bytes 26..30; an editor before them
 * reads 26). Not inlined: inside proto.c's m1_handle its header copy sat past sp + 2 KB, where fm1-emu decodes no
 * halfword or word load */
#define FC_INFO_LEN 31u
static __attribute__((noinline)) uint32_t m1_fact_info(uint8_t *out)
{
    uint8_t b[FC_HDR];
    fc_hdr_t h;
    uint32_t k;
    fc_ready();
    for (k = 0; k < FC_INFO_LEN; k++)
        out[k] = 0;
    out[0] = fc_state;
    out[1] = FC_LAYOUT;
    if (flash_ok && !st_read(FC_BASE, b, FC_HDR) && !fc_parse(b, &h)) {
        out[2] = h.layout;
        out[3] = h.format;
        out[4] = (uint8_t)h.version;
        out[5] = (uint8_t)(h.version >> 8);
        for (k = 0; k < 4u; k++) {
            out[6u + k] = (uint8_t)(h.set >> (8u * k));
            out[10u + k] = (uint8_t)(h.len >> (8u * k));
        }
        out[14] = (uint8_t)h.npatch;
        out[15] = (uint8_t)(h.npatch >> 8);
    }
    out[16] = (uint8_t)((fc_writing ? 1u : 0u) | (fc_region ? 0u : 2u));
    for (k = 0; k < 4u; k++)
        out[17u + k] = (uint8_t)(FC_SIZE >> (8u * k));
    out[21] = (uint8_t)ENG_PATCH_VERSION;
    out[22] = (uint8_t)ft.version;
    out[23] = (uint8_t)(ft.version >> 8);
    out[24] = (uint8_t)ft.npatch;
    out[25] = fc_np;
    for (k = 0; k < 4u; k++)
        out[26u + k] = (uint8_t)(FC_HELP_SIG >> (8u * k));
    out[30] = fc_help() != 0u;
    return FC_INFO_LEN;
}

/* FACT_BEGIN: the header's sector erased; the tier alone plays until a commit */
static uint32_t m1_fact_begin(void)
{
    if (!flash_ok)
        return S_FLASH;
    fc_ready();
    fc_region = 0;
    fc_state = FC_NONE;
    fc_merge();
    fc_writing = 1;
    return st_erase(FC_BASE) ? S_FLASH : S_OK;
}

/* n bytes at offset off of the flash sector at sec, inside one page (offset 0 erases the sector first when `erase`); read
 * back and compared. The page an update record would be in is written whole and never as one. A status (S_OK ..): FACT_WRITE,
 * and the font area's writes (font_area.c) */
static uint32_t fc_page(uint32_t sec, uint32_t off, const uint8_t *p, uint32_t n, int erase)
{
    uint8_t b[256];
    uint32_t i;
    if (!n || n > 256u || (off & 0xFFu) + n > 256u || off + n > 0x1000u)
        return S_RANGE;
    if ((off & 0xF00u) == 0xF00u && (off != 0xF00u || n < LDR_REC_LEN || ldr_is_record(p)))
        return S_RANGE;                                /* (the page an update record would be in: whole, and not one) */
    if (!off && erase && st_erase(sec))
        return S_FLASH;
    if (st_prog(sec + off, p, n) || st_read(sec + off, b, n))
        return S_FLASH;
    for (i = 0; i < n; i++)
        if (b[i] != p[i])
            return S_FLASH;
    return S_OK;
}

/* CRC-16 of the 4096 bytes of the flash sector at sec into *crc: 0 ok (FACT_SUM, and the font area's, font_area.c) */
static int fc_sector_sum(uint32_t sec, uint32_t *crc)
{
    uint8_t b[256];
    uint32_t off, c = 0xFFFFu;
    for (off = 0; off < 0x1000u; off += sizeof b) {
        if (st_read(sec + off, b, sizeof b))
            return -1;
        c = fc_crc16(c, b, sizeof b);
    }
    *crc = c;
    return 0;
}

/* FACT_WRITE: n bytes at offset off of sector s, inside one page (offset 0 of sectors 1..17 erases the sector first);
 * read back and compared */
static uint32_t m1_fact_write(uint32_t s, uint32_t off, const uint8_t *p, uint32_t n)
{
    if (!flash_ok)
        return S_FLASH;
    if (!fc_writing)
        return S_NONE;
    if (s >= FC_SECTORS || (!s && off < FC_HDR))
        return S_RANGE;
    return fc_page(FC_BASE + s * 0x1000u, off, p, n, s != 0u);
}

/* FACT_SUM: CRC-16 of sector s's 4096 bytes into *crc: 0 ok */
static int m1_fact_sum(uint32_t s, uint32_t *crc)
{
    return flash_ok && s < FC_SECTORS ? fc_sector_sum(FC_BASE + s * 0x1000u, crc) : -1;
}

/* FACT_READ: n bytes of the region from offset off: 0 ok */
static int m1_fact_read(uint32_t off, uint8_t *p, uint32_t n)
{
    return flash_ok && off < FC_SIZE && n <= FC_SIZE - off ? st_read(FC_BASE + off, p, n) : -1;
}

/* FACT_COMMIT: the 64-byte header h checked (ours, an image for the region, a layout and format this firmware reads, the
 * body's CRC-32 as the flash holds it), then programmed: bytes 4..63, then the magic. A status (S_OK ..) */
static __attribute__((noinline)) uint32_t m1_fact_commit(const uint8_t *h)   /* (not inlined: off m1_handle's frame, #1452) */
{
    uint8_t b[FC_HDR];
    fc_hdr_t x;
    uint32_t i, off, c = 0xFFFFFFFFu;
    if (!flash_ok)
        return S_FLASH;
    if (!fc_writing || fc_parse(h, &x) || x.kind != FC_KIND_REGION)
        return S_RANGE;
    if (x.layout < FC_LAYOUT_MIN || x.layout > FC_LAYOUT || x.format > ENG_PATCH_VERSION)
        return S_LOAD;
    if (st_read(FC_BASE, b, FC_HDR))
        return S_FLASH;
    for (i = 0; i < FC_HDR; i++)
        if (b[i] != 0xFFu)
            return S_RANGE;                            /* (a header is there: FACT_BEGIN first) */
    for (off = 0; off < x.len; off += 256u) {
        uint8_t d[256];
        uint32_t n = x.len - off < 256u ? x.len - off : 256u;
        if (st_read(FC_BASE + FC_HDR + off, d, n))
            return S_FLASH;
        c = fc_crc32(c, d, n);
    }
    if (~c != x.crc)
        return S_CRC;
    if (st_prog(FC_BASE + 4u, h + 4, FC_HDR - 4u) || st_prog(FC_BASE, h, 4u))
        return S_FLASH;
    fc_writing = 0;
    fc_scan();
    if (!fc_region)
        return S_FLASH;
    fc_sync_due = 1;
    return S_OK;
}
