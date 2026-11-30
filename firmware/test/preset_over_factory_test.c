/* SPDX-License-Identifier: GPL-3.0-only */
/* A user preset takes the place of the factory preset of its name and structure (D-1235, firmware 1.33, INFO byte 25
 * bit 6): stored from the editor (PRESET_PUT: presetstore.c ps_put) or the panel (ENV held + SAVE: pages_ui.c dp_store)
 * under a factory preset's name, it is the one the device's list shows (dp_list, once), the one PRESET loads (dp_load) and
 * the one a palette entry recalls by name (pb_preset through pal_presets_into); deleting it brings the factory one back.
 * Over Oracle V (a factory patch with factory presets in ROM) and the real protocol writer for the preset's name
 * (preset_pattern_proto_bridge.c).
 *   tools/preset_over_factory_test.sh */
#include <stdint.h>
#define HOST_DEFAULT_PATTERN_IMPL
int host_preset_name(uint8_t *, uint32_t *, uint32_t, const char *);
int host_default_pattern(uint8_t *, uint32_t *, uint32_t, uint32_t, const uint32_t *, uint32_t, uint32_t);
uint32_t host_features25(void);
#define main unused_panel_main
#include "panel_test.c"
#undef main

/* the binary walkers the separately compiled protocol writer uses (preset_pattern_proto_bridge.c) */
uint32_t host_eng_rec_head(uint32_t ver) { return eng_rec_head(ver); }
uint32_t host_eng_rec_npar(const uint8_t *p, uint32_t at) { return eng_rec_npar(p, at); }
uint32_t host_eng_rec_block(const uint8_t *p, uint32_t at) { return eng_rec_block(p, at); }
int host_eng_rec_ok(const uint8_t *p, uint32_t len, uint32_t at) { return eng_rec_ok(p, len, at); }
uint32_t host_eng_rec_size(const uint8_t *p, uint32_t at) { return eng_rec_size(p, at); }
uint32_t host_eng_cables_end(const uint8_t *p, uint32_t len) { return eng_cables_end(p, len); }
uint32_t host_eng_routes_end(const uint8_t *p, uint32_t len, uint32_t at) { return eng_routes_end(p, len, at); }

#define PATCH "ORACLE V"

static int32_t fvals[PS_MAXV], uvals[PS_MAXV], now[PS_MAXV];
static uint8_t buf[M1_PATCH_MAX + 16u], want[M1_PATCH_MAX];
static uint32_t want_len;

/* PATCH running, its pages read, its first device with presets: pg_ndev none */
static uint32_t run(void)
{
    uint32_t d;
    if (load(PATCH))
        return PG_DEVS;
    pv_gen++;
    pages_ensure();
    for (d = 0; d < pg_ndev && !(pg_dev[d].structure && dp_list(d) >= 3u); d++)
        ;
    return d;
}
/* device d's list entries named nm (in any case): how many, the last one's index into *at and whether it is a user one */
static uint32_t named(uint32_t d, const char *nm, uint32_t *at, int *user)
{
    uint32_t k, n = dp_list(d), hits = 0;
    char name[17];
    for (k = 0; k < n; k++)
        if (dp_entry(pr_list[k], name) >= 0 && !ps_name_cmp(name, nm)) {
            hits++;
            *at = k;
            *user = (pr_list[k] & PR_USER) != 0;
        }
    return hits;
}
/* device d's values now (dp_values) into out: how many */
static uint32_t values(uint32_t d, int32_t *out)
{
    uint32_t n = dp_values(d), i;
    for (i = 0; i < n; i++)
        out[i] = pr_vals[i];
    return n;
}
/* device d's entry named nm loaded: 0 ok */
static int load_named(uint32_t d, const char *nm)
{
    uint32_t at = 0;
    int user = 0;
    return named(d, nm, &at, &user) ? dp_load(d, at) : -1;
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
/* a palette entry naming preset nm (namespace pstructure) for PATCH's device d written into PATCH's binary as it loads
 * (on Init), against PRESET turned onto the entry named nm on the same patch: the written binary is the turned one's */
static int palette_as_turned(const char *nm, uint32_t pstructure)
{
    uint8_t e[64];
    uint32_t d = run(), len, n;
    if (d >= pg_ndev || dp_load(d, 0))
        return 0;
    memcpy(buf, pv_bin, pv_len);
    len = pv_len;
    n = entry_of(e, pg_dev[d].bin, pg_dev[d].structure, pstructure, nm);
    if (pal_presets_into(buf, &len, M1_PATCH_MAX, e, n) != 1u)
        return 0;
    if ((d = run()) >= pg_ndev || dp_load(d, 0) || load_named(d, nm))
        return 0;
    memcpy(want, pv_bin, want_len = pv_len);
    return len == want_len && !memcmp(buf, want, len);
}

int main(void)
{
    char fname[17], gname[17], lower[17], nm[17];
    uint32_t d, n0, k, kf = 0, kg = 0, nf, nu, i, at = 0, row, structure;
    int user = 0, same;
    fm1_ms = 10000;
    host_ps_init();
    check("INFO byte 25 bit 6 (feature bit 38): a user preset takes a factory preset's place", (host_features25() & 64u) != 0);
    d = run();
    check(PATCH ": a device with factory presets", d < pg_ndev);
    if (d >= pg_ndev)
        return 1;
    structure = dp_structure(d);
    n0 = dp_list(d);
    for (k = 1; k < n0 && (!kf || !kg); k++)            /* (two factory presets past Init) */
        if (!(pr_list[k] & PR_USER) && dp_entry(pr_list[k], nm) > 0) {
            if (!kf) kf = k, strcpy(fname, nm);
            else kg = k, strcpy(gname, nm);
        }
    check("(two factory presets besides Init)", kf && kg);
    if (!kf || !kg)
        return 1;
    printf("      (%s: %u entries; shadowed: \"%s\", stored from the panel: \"%s\")\n", PATCH, n0, fname, gname);

    /* the factory one's values, and a user preset of its name whose first row the other factory preset sets otherwise
     * takes that one's value (a value the row can hold) */
    check("the factory presets load", !load_named(d, gname) && values(d, now) > 0u && !load_named(d, fname));
    nf = values(d, fvals);
    for (k = 0; k < nf && k < pg_dev[d].nrows && now[k] == fvals[k]; k++)
        ;
    check("(a row the user preset changes)", k < nf && k < pg_dev[d].nrows);
    if (k >= nf)
        return 1;
    memcpy(uvals, fvals, nf * sizeof *uvals);
    uvals[row = k] = now[k];
    for (i = 0; i <= 16u && fname[i]; i++)               /* (in the editor's case: names compare in any case, D-329) */
        lower[i] = fname[i] >= 'A' && fname[i] <= 'Z' ? (char)(fname[i] + 32) : fname[i];
    lower[i] = 0;
    check("PRESET_PUT under a factory preset's name: stored", ps_put(structure, lower, uvals, nf) == 0);

    /* the list: the user one in the factory one's place, once */
    check("the list: the name once, the user preset's; one entry fewer factory, one more user (as many entries as before)",
          named(d, fname, &at, &user) == 1u && user && dp_list(d) == n0);
    check("PRESET onto it: the user preset's values, not the factory's (its changed row; a row sharing a parameter with it "
          "follows)", !dp_load(d, at) && values(d, now) == nf && now[row] == uvals[row] && now[row] != fvals[row]
          && !ps_name_cmp(pg_pname[d], fname));
    {                                                   /* stepping the whole list: each name once */
        uint32_t n = dp_list(d), j;
        char a[17], b[17];
        same = 0;
        for (k = 0; k < n; k++)
            for (j = k + 1u; j < n; j++)
                if (dp_entry(pr_list[k], a) >= 0 && dp_entry(pr_list[j], b) >= 0 && !ps_name_cmp(a, b))
                    same = 1;
        check("PRESET steps through each name once", !same);
    }
    check("a palette entry naming it (the factory namespace) recalls the user preset, as PRESET does",
          palette_as_turned(fname, structure) && (d = run()) < pg_ndev);
    check("  (and with no namespace remembered)", palette_as_turned(fname, 0) && (d = run()) < pg_ndev);

    /* ENV held + SAVE on a device set to another factory preset: a user preset of that name */
    check("the other factory preset loads", !load_named(d, gname) && named(d, gname, &at, &user) == 1u && !user);
    pg_cur_dev = d;
    msg_text[0] = 0;
    nu = ps_count(PS_LIVE);
    dp_store(d);
    printf("      (the bar: \"%s\")\n", msg_text);
    check("ENV held + SAVE on a factory preset: stored under its name, the device set to it, the bar says so",
          ps_find(structure, gname) >= 0 && ps_count(PS_LIVE) == nu + 1u && !ps_name_cmp(pg_pname[d], gname)
          && !strncmp(msg_text, "STORED ", 7) && !ps_name_cmp(msg_text + 7, gname));
    check("  the list: that name once, the user preset's", named(d, gname, &at, &user) == 1u && user && dp_list(d) == n0);
    later(1500);

    /* deleting the user preset (main.c m1_preset_del): the factory one is back */
    check("the editor deletes the user preset", ps_del(structure, fname) == 0);
    dp_deleted(structure, fname);
    check("the list: the factory preset of its name is back, once", named(d, fname, &at, &user) == 1u && !user);
    check("PRESET onto it: the factory values again", !dp_load(d, at) && values(d, now) == nf && !memcmp(now, fvals, nf * sizeof *now));
    check("a palette entry naming it recalls the factory preset again", palette_as_turned(fname, structure));
    check("deleting the other one: every factory preset back", ps_del(structure, gname) == 0 && (d = run()) < pg_ndev
          && dp_list(d) == n0 && named(d, gname, &at, &user) == 1u && !user);
    host_ps_init();
    if (failed) {
        printf("%d FAILED\n", failed);
        return 1;
    }
    printf("preset over factory test passed\n");
    return 0;
}
