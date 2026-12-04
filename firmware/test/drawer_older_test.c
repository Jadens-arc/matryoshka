/* SPDX-License-Identifier: GPL-3.0-only */
/* An FX drawer preset keyed to an older form of its drawer loads as today's (D-1684, 1.34.1; pages_ui.c ds_fxd_key,
 * ds_older_vals, ds_check, dp_list, dp_preset_of, dp_save): a 1.33 record (the drawer's Drive without its dc row) and a
 * ≤1.32 one (also without DUCK) on the 1.34 factory drawers. Against the editor's translation of each
 * (drawer_older_vectors.h: the owner's real records and every factory drawer's older forms): the FM-1 makes the same older
 * key and the same values; each owner record is listed, PRESET loads exactly those values, a palette entry naming it
 * plays them (not the bare patch), with or without its namespace, and a factory slot naming it plays it; a v2 record of
 * an older drawer lists and loads too; an older record whose name a current one has stays out of the list; ENV held +
 * SAVE on a device set to an older record keeps its name (not numbered) and the older record.
 *   tools/drawer_older_test.sh */
#include <stdint.h>
#define HOST_DEFAULT_PATTERN_IMPL
int host_preset_name(uint8_t *, uint32_t *, uint32_t, const char *);
int host_default_pattern(uint8_t *, uint32_t *, uint32_t, uint32_t, const uint32_t *, uint32_t, uint32_t);
uint32_t host_features25(void);
#define main unused_panel_main
#include "panel_test.c"
#undef main
#include "../src/fm1_save.h"
#include "drawer_older_vectors.h"
/* today's factory patches (presets.h), not the panel's stable fixtures (panel_bank.h) */
#undef PRESET_LIST
#undef N_PRESETS
#define N_PRESETS (sizeof PRESET_LIST / sizeof PRESET_LIST[0])

/* the binary walkers the separately compiled protocol writer uses (preset_pattern_proto_bridge.c) */
uint32_t host_eng_rec_head(uint32_t ver) { return eng_rec_head(ver); }
uint32_t host_eng_rec_npar(const uint8_t *p, uint32_t at) { return eng_rec_npar(p, at); }
uint32_t host_eng_rec_block(const uint8_t *p, uint32_t at) { return eng_rec_block(p, at); }
int host_eng_rec_ok(const uint8_t *p, uint32_t len, uint32_t at) { return eng_rec_ok(p, len, at); }
uint32_t host_eng_rec_size(const uint8_t *p, uint32_t at) { return eng_rec_size(p, at); }
uint32_t host_eng_cables_end(const uint8_t *p, uint32_t len) { return eng_cables_end(p, len); }
uint32_t host_eng_routes_end(const uint8_t *p, uint32_t len, uint32_t at) { return eng_routes_end(p, len, at); }

static uint8_t buf[M1_PATCH_MAX + 16u], bare[M1_PATCH_MAX], want[M1_PATCH_MAX];
static uint32_t bare_len, want_len;
static int32_t in[PS_MAXV], out[PS_MAXV], now[PS_MAXV];
static int32_t body[PS_MAXW];

/* the running patch's device whose drawer namespace is `to`, PG_DEVS none */
static uint32_t run_dev(uint32_t to)
{
    uint32_t d;
    for (d = 0; d < pg_ndev && !(pg_dev[d].structure && dp_structure(d) == to); d++)
        ;
    return d;
}

/* today's factory patch p running (panel_test.c load_at's), its pages read: the device whose drawer namespace is `to`
 * (PG_DEVS none) */
static uint32_t run(uint32_t p, uint32_t to)
{
    if (p >= N_PRESETS || lz_unpack(PRESET_LIST[p].lz, PRESET_LIST[p].lz_len, pv_bin, sizeof pv_bin) != (int32_t)PRESET_LIST[p].len)
        return PG_DEVS;
    pv_len = PRESET_LIST[p].len;
    if (eng_load(pv_bin, pv_len))
        return PG_DEVS;
    m1_pat_load();
    patch_label = PRESET_LIST[p].name;
    pv_gen++;
    m1_edited = 0;
    pages_ensure();
    return run_dev(to);
}
/* the factory patch with a device whose drawer namespace is `to`: its index, N_PRESETS none */
static uint32_t patch_of(uint32_t to)
{
    uint32_t p;
    for (p = 0; p < N_PRESETS && run(p, to) >= pg_ndev; p++)
        ;
    return p;
}
/* device d's values (dp_values; the pages read first, as SAVE and the panel's loop do: a load moves the binary under them) */
static uint32_t values(uint32_t d, int32_t *o)
{
    uint32_t n, i;
    pages_ensure();
    n = dp_values(d);
    for (i = 0; i < n; i++)
        o[i] = pr_vals[i];
    return n;
}
/* device d's list entry named nm: its index (-1 none); *hits how many have the name */
static int named(uint32_t d, const char *nm, uint32_t *hits)
{
    uint32_t k, n = dp_list(d);
    char name[17];
    int at = -1;
    *hits = 0;
    for (k = 0; k < n; k++)
        if (dp_entry(pr_list[k], name) >= 0 && !ps_name_cmp(name, nm))
            at = (int)k, (*hits)++;
    return at;
}
/* an entry of one device (pal_capture's layout) into e: its length */
static uint32_t entry_of(uint8_t *e, uint32_t dev, uint32_t structure, uint32_t pstructure, const char *name)
{
    uint32_t n = 0, k, nl = (uint32_t)strlen(name);
    e[n++] = 1;
    e[n++] = (uint8_t)dev;
    for (k = 0; k < 4u; k++)
        e[n++] = (uint8_t)(structure >> (8u * k));
    for (k = 0; k < 4u; k++)
        e[n++] = (uint8_t)(pstructure >> (8u * k));
    e[n++] = (uint8_t)nl;
    memcpy(e + n, name, nl);
    return n + nl;
}
/* a palette entry naming preset nm (namespace pstructure) for patch p's device of drawer `to`, written into p's binary as
 * it loads: the binary PRESET makes of p turned onto the entry named nm (want), and not the bare patch */
static int palette_plays(uint32_t p, uint32_t to, const char *nm, uint32_t pstructure)
{
    uint8_t e[64];
    uint32_t d = run(p, to), len, n, hits;
    int k;
    if (d >= pg_ndev)
        return 0;
    memcpy(buf, pv_bin, len = pv_len);
    memcpy(bare, pv_bin, bare_len = pv_len);
    n = entry_of(e, pg_dev[d].bin, pg_dev[d].structure, pstructure, nm);
    if (pal_presets_into(buf, &len, M1_PATCH_MAX, e, n) != 1u)
        return 0;
    if ((d = run(p, to)) >= pg_ndev || (k = named(d, nm, &hits)) < 0 || dp_load(d, (uint32_t)k))
        return 0;
    memcpy(want, pv_bin, want_len = pv_len);
    return len == want_len && !memcmp(buf, want, len) && (len != bare_len || memcmp(buf, bare, len));
}
/* the vector's values with device d's own instrument rows in place of its stand-ins (the synthetic ones): into in / out,
 * their counts */
static void with_rows(uint32_t d, const dov_t *v, uint32_t *nin, uint32_t *nout)
{
    uint32_t nr = pg_dev[d].nrows, n = values(d, now), stand, i;
    stand = v->nout - (n - nr);                         /* (the vector's instrument rows: today's record less its drawer's) */
    for (i = 0; i < nr; i++)
        in[i] = out[i] = now[i];
    for (i = stand; i < v->nin; i++)
        in[nr + i - stand] = v->in[i];
    for (i = stand; i < v->nout; i++)
        out[nr + i - stand] = v->out[i];
    *nin = nr + v->nin - stand;
    *nout = nr + v->nout - stand;
}

int main(void)
{
    uint32_t i, j, p, d, nin, nout, hits, n, form;
    int k, keys = 1, trans = 1, listed = 1, loads = 1, pal = 1, pal0 = 1, star = 1, owners = 0;
    char nm[17], lab[24];
    dp_at_t s;
    fm1_ms = 10000;
    host_ps_init();
    host_pt_init();

    /* every vector: the FM-1 makes the editor's older key for today's drawer and the editor's values from it */
    for (i = 0; i < DOV_N; i++) {
        const dov_t *v = &DOV[i];
        if ((p = patch_of(v->to)) >= N_PRESETS || (d = run(p, v->to)) >= pg_ndev) {
            printf("      no 1.34 factory drawer %08x (%s)\n", v->to, v->name);
            keys = 0;
            continue;
        }
        form = ds_fxd_key(dp_eng(&s, d), 1u) == v->from ? 1u : ds_fxd_key(&s, 2u) == v->from ? 2u : 0u;
        if (!form) {
            printf("      %s: %08x is not an older key of %08x\n", v->name, v->from, v->to);
            keys = 0;
            continue;
        }
        with_rows(d, v, &nin, &nout);
        for (j = 0; j < nin; j++)
            pr_vals[j] = in[j];
        pr_at = pr_vals;
        if ((n = (uint32_t)ds_older_vals(dp_eng(&s, d), (int)nin, form)) != nout || memcmp(pr_vals, out, nout * sizeof *out)) {
            printf("      %s (%08x -> %08x, form %u): %u values, the editor's %u\n", v->name, v->from, v->to, form, n, nout);
            trans = 0;
        }
    }
    check("every older form of every 1.34 factory drawer: the FM-1 makes the editor's older key", keys);
    check("  and translates its records to the editor's values exactly (dc row off, DUCK off as made)", trans);

    /* the owner's records, each alone on the FM-1 (v1, under its older key) */
    for (i = 0; i < DOV_N; i++) {
        const dov_t *v = &DOV[i];
        if (!v->owner || (p = patch_of(v->to)) >= N_PRESETS)
            continue;
        owners++;
        host_ps_init();
        if (ps_put(v->from, v->name, v->in, v->nin) || (d = run(p, v->to)) >= pg_ndev) {
            listed = 0;
            continue;
        }
        if ((k = named(d, v->name, &hits)) < 0 || hits != 1u || !(pr_list[k] & PR_USER)) {
            printf("      %s (%08x): not listed on %s\n", v->name, v->from, PRESET_LIST[p].name);
            listed = 0;
            continue;
        }
        n = dp_load(d, (uint32_t)k) ? 0u : values(d, now);
        if (n != v->nout || memcmp(now, v->out, v->nout * sizeof *now) || ps_name_cmp(pg_pname[d], v->name)
            || pg_pstructure[d] != v->from) {
            for (j = 0; j < n && j < v->nout && now[j] == v->out[j]; j++)
                ;
            printf("      %s (%08x): PRESET does not load the editor's values (%u values of %u, row %u: %d, the editor's %d)\n",
                   v->name, v->from, n, v->nout, j, j < n ? now[j] : 0, j < v->nout ? v->out[j] : 0);
            loads = 0;
        }
        dn_sig[d] = 0;
        if (dn_label(d, lab) && strchr(lab, '*')) {
            printf("      %s: the asterisk right after loading it\n", v->name);
            star = 0;
        }
        if (!palette_plays(p, v->to, v->name, v->from)) {
            printf("      %s: a palette entry naming it (%08x) does not play it\n", v->name, v->from);
            pal = 0;
        }
        if (!palette_plays(p, v->to, v->name, 0)) {
            printf("      %s: a palette entry naming it (no namespace) does not play it\n", v->name);
            pal0 = 0;
        }
    }
    printf("      (%u owner records)\n", owners);
    check("the owner's 1.33 and 1.32 records: each listed once on today's factory drawer", owners >= 25 && listed);
    check("  PRESET loads the editor's values exactly, the device named after it and set to its namespace", loads);
    check("  no asterisk once loaded (the device holds the preset)", star);
    check("  a palette entry naming it plays it, as PRESET does, not the bare patch", pal);
    check("  so does one naming it without its namespace", pal0);

    /* HERA 6 2 (1.33, 5966904f) on Hera 6 (a83a1500): the v2 forms, the twin, SAVE, the factory slot */
    for (i = 0; i < DOV_N && strcmp(DOV[i].name, "HERA 6 2"); i++)
        ;
    check("(HERA 6 2 among the vectors)", i < DOV_N);
    if (i < DOV_N) {
        const dov_t *v = &DOV[i];
        uint32_t base, nw, what;
        int key;
        p = patch_of(v->to);
        d = run(p, v->to);
        base = pg_dev[d].structure;
        {                                               /* a v2 record under the base naming the 1.33 drawer's effects */
            uint32_t first, cnt;
            host_ps_init();
            body[0] = (int32_t)(v->nin | 1u << 16 | PS_LAYOUT2 << 24);
            memcpy(body + 1, v->in, v->nin * sizeof *body);
            nw = 1u + v->nin;
            (void)dp_drawer(d, &first, &cnt);
            body[nw++] = (int32_t)(PS_SEC_DRAWER | (1u + cnt) << 16);
            body[nw++] = (int32_t)cnt;
            for (j = first; j < first + cnt; j++) {
                uint32_t st = pg_dev[pages_dev_of(eng_fx_device(j))].structure, q;
                for (q = 0; q < DO_DC_N && DO_DC_NOW[q] != st; q++)
                    ;
                body[nw++] = (int32_t)(q < DO_DC_N ? DO_DC_WAS[q] : st);
            }
            check("a v2 record of the 1.33 drawer (under the base, DRAWER its effects): stored", !ps_put2(base, v->name, body, nw));
            d = run(p, v->to);
            check("  listed once, and PRESET loads the editor's values", (k = named(d, v->name, &hits)) >= 0 && hits == 1u
                  && !dp_load(d, (uint32_t)k) && values(d, now) == v->nout && !memcmp(now, v->out, v->nout * sizeof *now));
            check("  a palette entry naming it plays it", palette_plays(p, v->to, v->name, base));
        }
        /* the v1 record and its current v2 twin (as the 1.34.0 editor wrote it on the owner's FM-1) */
        host_ps_init();
        body[0] = (int32_t)(v->nout | 1u << 16 | PS_LAYOUT2 << 24);
        memcpy(body + 1, v->out, v->nout * sizeof *body);
        nw = 1u + v->nout;
        {
            uint32_t first, cnt;
            (void)dp_drawer(d = run(p, v->to), &first, &cnt);
            body[nw++] = (int32_t)(PS_SEC_DRAWER | (1u + cnt) << 16);
            body[nw++] = (int32_t)cnt;
            for (j = first; j < first + cnt; j++)
                body[nw++] = (int32_t)pg_dev[pages_dev_of(eng_fx_device(j))].structure;
        }
        check("the v1 record and its current v2 twin: both stored", !ps_put(v->from, v->name, v->in, v->nin)
              && !ps_put2(base, v->name, body, nw));
        d = run(p, v->to);
        check("  the list names it once: the current one", (k = named(d, v->name, &hits)) >= 0 && hits == 1u
              && dp_entry(pr_list[k], nm) >= 0 && pr_key == base);
        check("  a palette entry naming the older one plays the same", palette_plays(p, v->to, v->name, v->from));
        check("the twin deleted: the older one is listed again", !ps_del(base, v->name) && (d = run(p, v->to)) < pg_ndev
              && (k = named(d, v->name, &hits)) >= 0 && hits == 1u && dp_entry(pr_list[k], nm) >= 0 && pr_key == v->from);

        /* ENV held + SAVE on the device set to it: its name, a v2 record under the base, the older record kept */
        check("PRESET onto it", !dp_load(d, (uint32_t)k) && pg_pstructure[d] == v->from);
        key = 0;
        check("ENV held + SAVE: stored under its own name, not numbered", dp_save(d, nm, &what) == DS_OK && !ps_name_cmp(nm, v->name)
              && (key = ps_find(base, v->name)) >= 0 && ps_find(v->from, v->name) >= 0);
        check("  the stored values are the device's, today's drawer", key >= 0 && dp_entry((uint16_t)(PR_USER | (uint32_t)key), nm)
              == (int)v->nout && !memcmp(pr_at, v->out, v->nout * sizeof *pr_at));
        check("  the list names it once", (d = run(p, v->to)) < pg_ndev && named(d, v->name, &hits) >= 0 && hits == 1u);
        check("the older record deleted after: an entry naming it plays the base one of its name",
              !ps_del(v->from, v->name) && palette_plays(p, v->to, v->name, v->from));

        /* a factory slot whose Hera 6 carries the name (fs_slot_presets once fs_factory knows the slot: fs_shadows) */
        host_ps_init();
        d = run(p, v->to);
        {
            dp_at_t sb;
            uint32_t len = pv_len;
            memcpy(buf, pv_bin, len);
            check("a factory slot's Hera 6 named HERA 6 2, the 1.33 record stored", !dp_pb_open(&sb, buf, &len, M1_PATCH_MAX,
                  pg_dev[d].bin, pg_dev[d].structure) && (pb_name(&sb, v->name), 1) && !ps_put(v->from, v->name, v->in, v->nin));
            check("  the slot's devices take the user presets of their names: Hera 6 the 1.33 one (fs_shadows)",
                  fs_shadows(buf, &len, M1_PATCH_MAX) == 1u << pg_dev[d].bin);
            memcpy(pv_bin, buf, pv_len = len);
            check("  (it loads)", !eng_load(pv_bin, pv_len));
            pv_gen++;
            pages_ensure();
            check("  the device plays the editor's values", (d = run_dev(v->to)) < pg_ndev && values(d, now) == v->nout
                  && !memcmp(now, v->out, v->nout * sizeof *now));
        }
    }
    host_ps_init();
    if (failed) {
        printf("%d FAILED\n", failed);
        return 1;
    }
    printf("drawer older test passed\n");
    return 0;
}
