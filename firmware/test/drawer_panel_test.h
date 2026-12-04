/* SPDX-License-Identifier: GPL-3.0-only */
/* 1.34 the FX drawer rebuild on the FM-1 (drawer.c, #1544 Q1/Q1b, D-1685, D-1686) and the built-in effects it takes (the
 * factory region's layout 5, #1546 Q17, D-1687):
 *   - every factory instrument's drawer is rebuilt to hold every other factory drawer's chain (Duck on Cassia 1 among
 *     them): the copy loads, its drawer names that chain, and rebuilding it back gives the factory wiring again (every
 *     module of the same type at its place, the same cables with the same sides), the factory's own made by the editor's
 *     applyChain;
 *   - a v2 drawer preset loads through dp_load: the drawer rebuilt, the preset's values in every row, the editor told;
 *   - the refusals: an effect with no definition (EFFECT MISSING and its structure on the bar, the instrument's rows
 *     loaded), an empty drawer and a P-lock on an effect module (FX DRAWER NOT REBUILT). */

#define DRT_CHAINS 96u
#define DRT_TARGETS 96u
static uint32_t drt_chain[DRT_CHAINS][ENG_FX_EFFECTS], drt_chain_n[DRT_CHAINS], drt_nchains;
static uint16_t drt_tgt_patch[DRT_TARGETS];
static uint8_t drt_tgt_own[DRT_TARGETS], drt_tgt_chain[DRT_TARGETS];
static uint32_t drt_ntgt;
static uint8_t drt_src[M1_PATCH_MAX], drt_a[M1_PATCH_MAX], drt_b[M1_PATCH_MAX];
static uint64_t drt_ca[512], drt_cb[512];

/* instrument device own's drawer in binary p: its effects' structures into st (their count), its first device into *d0;
 * -1 none */
static int drt_drawer(const uint8_t *p, uint32_t len, uint32_t own, uint32_t *st, uint32_t *d0)
{
    uint32_t at = eng_section_at(p, len, ENG_SEC_FX), e, k, nd, r, first, cnt, end, x;
    if (!at || !(p[7] & (ENG_FLAG_FX_BUS >> 8)))
        return -1;
    for (k = 0, e = at + 1u; k < p[at]; k++)
        e += 2u + p[e + 1u];
    for (nd = p[e++], r = 0; r < nd && p[e + 3u * r] != own; r++)
        ;
    if (r == nd)
        return -1;
    first = p[e + 3u * r + 1u];
    cnt = p[e + 3u * r + 2u];
    for (k = 0, e = at + 1u; k < first + cnt; k++, e += 2u + p[e + 1u])
        if (k >= first) {
            if (k == first)
                *d0 = p[e];
            if (!(x = drw_extra_at(p, len, p[e], &end)))
                return -1;
            st[k - first] = (uint32_t)rd32(p + x + 1u);
        }
    return (int)cnt;
}

static void drt_sort(uint64_t *v, uint32_t n)
{
    uint32_t i, j;
    for (i = 1; i < n; i++)
        for (j = i; j > 0u && v[j - 1u] > v[j]; j--) {
            uint64_t t = v[j];
            v[j] = v[j - 1u];
            v[j - 1u] = t;
        }
}
/* p's wiring with its modules named apart from their indices: each module outside own's drawer by its order there, each
 * effect module by (its effect's place, its place among the members): the cables (from, output, to, input, side) sorted
 * into out (their count), the types into ty; -1 malformed */
static int drt_wiring(const uint8_t *p, uint32_t len, uint32_t own, uint64_t *out, uint16_t *ty)
{
    static uint16_t name[256];
    static uint8_t mem[256];
    uint32_t st[ENG_FX_EFFECTS], d0 = 0, k, j, i, n, nm, end, at, s;
    int cnt = drt_drawer(p, len, own, st, &d0);
    uint8_t c[4];
    if (cnt < 0)
        return -1;
    for (k = 0; k < 512u; k++)
        name[k & 255u] = ty[k] = 0xFFFFu;
    for (k = 0; k < (uint32_t)cnt; k++) {
        if (!(at = drw_extra_at(p, len, d0 + k, &end)))
            return -1;
        for (nm = drw_members(p, at, mem), j = 0; j < nm; j++)
            name[mem[j]] = (uint16_t)(0x100u + 0x20u * k + j);
    }
    for (i = 0, k = 0; k < p[2]; k++)
        if (name[k] == 0xFFFFu)
            name[k] = (uint16_t)i++;
    for (k = 0; k < p[2]; k++)
        ty[name[k]] = (uint16_t)eng_type_at(p, len, k);
    n = drw_ncab(p);
    if (n > 512u)
        return -1;
    for (k = 0; k < n; k++) {
        drw_cable(p, len, k, c);
        s = drw_side_of(p, len, k);
        out[k] = (uint64_t)name[c[0]] << 40 | (uint64_t)c[1] << 32 | (uint64_t)name[c[2]] << 16 | (uint64_t)c[3] << 8
                 | (s ? p[s + 1u] & 3u : 0u);
    }
    drt_sort(out, n);
    return (int)n;
}

/* the factory set's drawers: every distinct chain, every instrument that owns a non-empty drawer */
static void drt_gather(void)
{
    uint32_t i, k, j, st[ENG_FX_EFFECTS], d0;
    int32_t len;
    int n;
    drt_nchains = drt_ntgt = 0;
    for (i = 0; i < fc_npatches(); i++) {
        uint32_t at, e, nd;
        if ((len = fc_patch(i, drt_src, sizeof drt_src)) <= 0 || !(at = eng_section_at(drt_src, (uint32_t)len, ENG_SEC_FX))
            || !(drt_src[7] & (ENG_FLAG_FX_BUS >> 8)))
            continue;
        for (k = 0, e = at + 1u; k < drt_src[at]; k++)
            e += 2u + drt_src[e + 1u];
        for (nd = drt_src[e++], k = 0; k < nd; k++) {
            uint32_t own = drt_src[e + 3u * k];
            if (own == ENG_RACK_OUTPUT || (n = drt_drawer(drt_src, (uint32_t)len, own, st, &d0)) <= 0)
                continue;
            for (j = 0; j < drt_nchains && (drt_chain_n[j] != (uint32_t)n || memcmp(drt_chain[j], st, 4u * (uint32_t)n)); j++)
                ;
            if (j == drt_nchains && drt_nchains < DRT_CHAINS) {
                memcpy(drt_chain[j], st, 4u * (uint32_t)n);
                drt_chain_n[drt_nchains++] = (uint32_t)n;
            }
            if (drt_ntgt < DRT_TARGETS && j < drt_nchains) {
                drt_tgt_patch[drt_ntgt] = (uint16_t)i;
                drt_tgt_own[drt_ntgt] = (uint8_t)own;
                drt_tgt_chain[drt_ntgt++] = (uint8_t)j;
            }
        }
    }
}

static void drt_splice_all(void)
{
    static uint16_t tya[512], tyb[512];
    static uint8_t big[2u * M1_PATCH_MAX];
    uint32_t t, c, la, lb, miss, st[ENG_FX_EFFECTS], d0, ok = 0, tried = 0, shown = 0, bad_build = 0, bad_load = 0,
             bad_chain = 0, bad_back = 0, bad_wire = 0, cassia = 0, duck = 0, maxlen = 0, big_n = 0;
    int32_t ls;
    int rc, na, nb;
    char nm[M1_NAME + 1u];
    drt_gather();
    for (c = 0; !fc_effect_at(c, &la, &lb) && drt_nchains < DRT_CHAINS; c++) {   /* (and every built-in effect alone) */
        for (t = 0; t < drt_nchains && (drt_chain_n[t] != 1u || drt_chain[t][0] != la); t++)
            ;
        if (t == drt_nchains) {
            drt_chain[t][0] = la;
            drt_chain_n[drt_nchains++] = 1u;
        }
    }
    check("drawer rebuild: the factory set has drawers to splice (chains, instruments)", drt_nchains >= 4u && drt_ntgt >= 4u);
    for (t = 0; t < drt_ntgt; t++) {
        const uint32_t *home = drt_chain[drt_tgt_chain[t]], nh = drt_chain_n[drt_tgt_chain[t]];
        if ((ls = fc_patch(drt_tgt_patch[t], drt_src, sizeof drt_src)) <= 0 || fc_patch_info(drt_tgt_patch[t], nm, 0, 0))
            continue;
        cassia |= !strcmp(nm, "CASSIA 1");
        na = drt_wiring(drt_src, (uint32_t)ls, drt_tgt_own[t], drt_ca, tya);
        for (c = 0; c < drt_nchains; c++) {
            const char *why = 0;
            if (c == drt_tgt_chain[t])
                continue;
            tried++;
            for (la = 0; la < drt_chain_n[c]; la++) duck |= drt_chain[c][la] == 0x402119aeu;
            rc = drw_build(drt_src, (uint32_t)ls, drt_a, &la, sizeof drt_a, drt_tgt_own[t], drt_chain[c], drt_chain_n[c], &miss);
            if (rc == DRW_ROOM && (drw_cbn() >= ENG_MAX_CABLES
                                   || (drw_build(drt_src, (uint32_t)ls, big, &lb, sizeof big, drt_tgt_own[t], drt_chain[c],
                                                 drt_chain_n[c], &miss) == DRW_OK && lb > M1_PATCH_MAX))) {
                big_n++;                                /* (past ENG_MAX_CABLES or M1_PATCH_MAX: refused as it should be) */
                continue;
            }
            if (rc != DRW_OK)
                why = "build", bad_build++;
            else if (eng_load(drt_a, la))
                why = "load", bad_load++;
            else if (drt_drawer(drt_a, la, drt_tgt_own[t], st, &d0) != (int)drt_chain_n[c]
                     || memcmp(st, drt_chain[c], 4u * drt_chain_n[c]))
                why = "chain", bad_chain++;
            else if ((rc = drw_build(drt_a, la, drt_b, &lb, sizeof drt_b, drt_tgt_own[t], home, nh, &miss)) != DRW_OK
                     || eng_load(drt_b, lb))
                why = "back", bad_back++;
            else if (na < 0 || (nb = drt_wiring(drt_b, lb, drt_tgt_own[t], drt_cb, tyb)) != na
                     || memcmp(drt_ca, drt_cb, 8u * (uint32_t)na) || drt_b[2] != drt_src[2] || memcmp(tya, tyb, sizeof tya))
                why = "wiring", bad_wire++;
            if (!why) {
                ok++;
                if (la > maxlen)
                    maxlen = la;
            } else if (shown++ < 12u)
                printf("      (%s, device %u, chain %u of %u effects: %s, rc %d)\n", nm, drt_tgt_own[t], c, drt_chain_n[c], why, rc);
        }
    }
    printf("      (drawer rebuild: %u splices, %u ok, %u past the FM-1's %u bytes or %u cables (refused); build %u, load %u, chain %u, back %u, wiring %u; %u chains, %u instruments; the longest copy %u bytes)\n",
           tried, ok, big_n, M1_PATCH_MAX, ENG_MAX_CABLES, bad_build, bad_load, bad_chain, bad_back, bad_wire, drt_nchains, drt_ntgt, maxlen);
    check("drawer rebuild: Cassia 1 and Duck among them", cassia && duck);
    check("drawer rebuild: every factory drawer splices into every other factory instrument, loads, and splices back to the factory wiring (or is refused only past M1_PATCH_MAX)",
          tried && ok + big_n == tried);
}

/* user preset `name` of instrument d (its base structure): the instrument's rows rows[0 .. nr), then per effect of chain
 * st (n) its on/off and rows from fx[0 .. nfx), the FXD1 footer; its DRAWER section names st */
static int drt_preset_put(uint32_t d, const char *name, const int32_t *rows, uint32_t nr, const int32_t *fx, uint32_t nfx,
                          const uint32_t *st, uint32_t n)
{
    static int32_t body[PS_MAXW];
    uint32_t base = pg_dev[d].structure, nv = nr + nfx + 4u, at, k;
    if (nv + 3u + n > PS_MAXW)
        return -1;
    body[0] = (int32_t)(nv | 1u << 16 | PS_LAYOUT2 << 24);
    memcpy(body + 1, rows, 4u * nr);
    memcpy(body + 1 + nr, fx, 4u * nfx);
    at = 1u + nr + nfx;
    body[at++] = (int32_t)(int16_t)base * 65536;
    body[at++] = (int32_t)(int16_t)(base >> 16) * 65536;
    body[at++] = (int32_t)n * 65536;
    body[at++] = 23119 * 65536;
    body[at++] = (int32_t)(PS_SEC_DRAWER | (1u + n) << 16);
    body[at++] = (int32_t)n;
    for (k = 0; k < n; k++)
        body[at++] = (int32_t)st[k];
    return ps_put2(base, name, body, at);
}

/* a factory patch's first instrument with a non-empty drawer (not of chain `not`, 0 any): its device, its values */
static int drt_pick(const char *patch, uint32_t not_first, uint32_t *d, uint32_t *st, uint32_t *n)
{
    uint32_t first, cnt, e;
    if (ct_load_factory(patch))
        return -1;
    for (*d = 0; *d < pg_ndev; (*d)++)
        if (dp_drawer(*d, &first, &cnt) && cnt) {
            for (e = 0; e < cnt; e++)
                st[e] = pg_dev[pages_dev_of(eng_fx_device(first + e))].structure;
            *n = cnt;
            if (!not_first || st[0] != not_first)
                return 0;
        }
    return -1;
}

static void drt_preset_load(void)
{
    static int32_t fx[PS_MAXV], rows[PS_MAXV], want[PS_MAXV];
    uint32_t d, ds, st[ENG_FX_EFFECTS], sth[ENG_FX_EFFECTS], n, nh, nv, nfx, nr, first, cnt, e, before, sw;
    int k;
    char nm[M1_NAME + 1u], src[M1_NAME + 1u];
    uint32_t i;
    host_ps_init();
    /* the chain: another factory patch's drawer (the first one whose chain differs from Cassia 1's) */
    check("drawer preset: Cassia 1 has a drawer", !drt_pick("CASSIA 1", 0, &d, sth, &nh));
    src[0] = 0;
    for (i = 0; i < fc_npatches(); i++)
        if (!fc_patch_info(i, nm, 0, 0) && strcmp(nm, "CASSIA 1") && !drt_pick(nm, sth[0], &ds, st, &n)) {
            memcpy(src, nm, sizeof src);
            break;
        }
    check("drawer preset: another factory drawer to load onto it", src[0] != 0);
    if (!src[0])
        return;
    nv = dp_values(ds);
    nfx = nv - pg_dev[ds].nrows - 4u;
    memcpy(fx, pr_vals + pg_dev[ds].nrows, 4u * nfx);
    check("drawer preset: back on Cassia 1", !drt_pick("CASSIA 1", 0, &d, sth, &nh));
    nr = pg_dev[d].nrows;
    (void)dp_values(d);
    memcpy(rows, pr_vals, 4u * nr);
    for (e = 0; e < nr; e++)                              /* (one instrument row moved: the preset's values arrive) */
        if (pg_dev[d].rows[2u * e] != 0xFFu && !(pg_dev[d].rows[2u * e + 1u] & POLY_ROW)
            && row_ok(pg_dev[d].rows[2u * e], pg_dev[d].rows[2u * e + 1u])
            && !DEF_FIXED((uint32_t)eng_type(pg_dev[d].rows[2u * e]), pg_dev[d].rows[2u * e + 1u])) {
            uint32_t m = pg_dev[d].rows[2u * e], p = pg_dev[d].rows[2u * e + 1u];
            int32_t lo = DEFS[eng_type(m)].pmin[p], hi = DEF_TOP(&DEFS[eng_type(m)], p);
            if (lo < hi) {
                rows[e] = rows[e] == lo ? hi : lo;
                break;
            }
        }
    check("drawer preset: a v2 drawer preset of another chain stores", !drt_preset_put(d, "XCHAIN", rows, nr, fx, nfx, st, n));
    memcpy(want, rows, 4u * nr);
    memcpy(want + nr, fx, 4u * nfx);
    k = fx_preset_index(d, fxd_hash(pg_dev[d].structure, n, st), "XCHAIN");
    check("drawer preset: listed for the instrument whatever its drawer holds (D-1686)", k >= 0);
    before = host_drw_told;
    sw = host_drw_switches;
    check("drawer preset: it loads", k >= 0 && !dp_load(d, (uint32_t)k));
    check("drawer preset: the drawer rebuilt, switched once, the editor told (DRAWER_NOW)",
          host_drw_switches == sw + 1u && host_drw_told == before + 1u && host_drw_told_key == pg_dev[d].structure);
    for (d = 0; d < pg_ndev && pg_dev[d].structure != (uint32_t)host_drw_told_key; d++)
        ;
    check("drawer preset: its drawer holds the preset's chain", d < pg_ndev && dp_drawer(d, &first, &cnt) && cnt == n
          && dp_structure(d) == fxd_hash(pg_dev[d].structure, n, st));
    nv = d < pg_ndev ? dp_values(d) : 0u;
    check("drawer preset: every row holds the preset's value (the instrument's and each effect's, on/off too)",
          nv == nr + nfx + 4u && !memcmp(pr_vals, want, 4u * (nr + nfx)));
    check("drawer preset: the device is set to it", d < pg_ndev && !ps_name_cmp(pg_pname[d], "XCHAIN"));

    /* an effect with no definition: the instrument's rows load, the drawer stays, the bar names its structure */
    st[0] = 0xDEADBEEFu;
    check("drawer preset: a preset naming an unknown effect stores", d < pg_ndev && !drt_preset_put(d, "NODEF", rows, nr, fx, nfx, st, n));
    k = fx_preset_index(d, fxd_hash(pg_dev[d].structure, n, st), "NODEF");
    msg_text[0] = 0;
    sw = host_drw_switches;
    check("drawer preset: it loads (in part)", k >= 0 && !dp_load(d, (uint32_t)k));
    check("drawer preset: no rebuild, the bar says EFFECT MISSING DEADBEEF",
          host_drw_switches == sw && !strncmp(msg_text, MSG_EFFECT_MISSING "DEADBEEF", sizeof MSG_EFFECT_MISSING + 7u));
    (void)dp_values(d);
    check("drawer preset: the instrument's rows loaded", !memcmp(pr_vals, rows, 4u * nr));
    host_ps_init();
}

/* a factory instrument whose patch has section sec (flag in header byte fb) with an entry: that entry's module byte (count
 * bytes `off` in) made its drawer's first effect module, the rebuild to another chain answers DRW_SHAPE: 1; 0 another
 * answer; -1 no such patch */
static int drt_refuse(uint32_t sec, uint32_t fb, uint32_t flag, uint32_t off)
{
    uint32_t t, at, st[ENG_FX_EFFECTS], d0 = 0, x, end, la, miss, c;
    uint8_t mem[256];
    int32_t ls;
    for (t = 0; t < drt_ntgt; t++) {
        if ((ls = fc_patch(drt_tgt_patch[t], drt_src, sizeof drt_src)) <= 0 || !(drt_src[fb] & flag)
            || !(at = eng_section_at(drt_src, (uint32_t)ls, sec)) || !drt_src[at + off - 1u]
            || drt_drawer(drt_src, (uint32_t)ls, drt_tgt_own[t], st, &d0) <= 0
            || !(x = drw_extra_at(drt_src, (uint32_t)ls, d0, &end)) || !drw_members(drt_src, x, mem))
            continue;
        drt_src[at + off] = mem[0];
        c = drt_tgt_chain[t] ? 0u : 1u;
        return drw_build(drt_src, (uint32_t)ls, drt_a, &la, sizeof drt_a, drt_tgt_own[t], drt_chain[c], drt_chain_n[c], &miss)
               == DRW_SHAPE;
    }
    return -1;
}
/* the walk alone (drw_remap) on any factory patch or panel fixture with section sec: that entry's module going, it
 * refuses: 1; 0 it did not; -1 none has the section */
static int drt_refuse_walk(uint32_t sec, uint32_t fb, uint32_t flag, uint32_t off)
{
    static const char *const fx[] = {"steps-patterns", "pattern-direct-trig", "route-dense-steps", "engine-tracked", "fx-drawer"};
    uint32_t i, at, k;
    int32_t ls;
    char path[64];
    for (i = 0; i < fc_npatches() + sizeof fx / sizeof fx[0] + N_PRESETS; i++) {   /* (factory, fixtures, the panel's bank) */
        if (i < fc_npatches())
            ls = fc_patch(i, drt_a, sizeof drt_a);
        else {
            k = i - fc_npatches();
            snprintf(path, sizeof path, "build/panel-fixtures/%s.m1p", k < sizeof fx / sizeof fx[0] ? fx[k] : "");
            ls = (k < sizeof fx / sizeof fx[0] ? load_fixture(path) : load(PRESET_LIST[k - sizeof fx / sizeof fx[0]].name)) ? -1
                 : (int32_t)pv_len;
            if (ls > 0)
                memcpy(drt_a, pv_bin, (uint32_t)ls);
        }
        if (ls <= 0 || drt_a[1] < 66u || !(drt_a[fb] & flag) || !(at = eng_section_at(drt_a, (uint32_t)ls, sec))
            || !drt_a[at + off - 1u])
            continue;
        k = (uint32_t)ls;
        if (drw_cab_take(drt_a, &k))
            continue;
        for (at = eng_section_at(drt_a, k, sec), ls = 0; ls < 256; ls++)
            drw_mm[ls] = (uint8_t)ls;
        for (ls = 0; ls < (int32_t)DRW_DEVS; ls++)
            drw_dm[ls] = (uint8_t)ls;
        drw_mm[drt_a[at + off]] = 0xFFu;
        return drw_remap(drt_a, &k, drw_mm, drw_dm) == -1;
    }
    return -1;
}

/* the refusals: an empty drawer (the bar says FX DRAWER NOT REBUILT), and the references the walk does not take away */
static void drt_refusals(void)
{
    static const struct { uint32_t sec, fb, flag, off; const char *what; } kinds[] = {
        {ENG_SEC_LOCKS, 7u, ENG_FLAG_LOCKS, 1u, "a P-lock's track"},
        {ENG_SEC_ORIGINS, 7u, ENG_FLAG_ORIGINS, 2u, "a pattern origin"},
        {ENG_SEC_NAMES, 6u, 128u, 1u, "a Drum map's row names"},
        {ENG_SEC_PATTERNS, 7u, ENG_FLAG_PATTERNS, 3u, "a Steps track's patterns"},
    };
    static int32_t vals[PS_MAXV];
    uint32_t d, first, cnt, k, st[1];
    int r;
    char what[96];
    for (k = 0; k < sizeof kinds / sizeof kinds[0]; k++) {
        r = drt_refuse(kinds[k].sec, kinds[k].fb, kinds[k].flag, kinds[k].off);
        snprintf(what, sizeof what, "drawer refusal: %s on an effect module refuses (DRW_SHAPE)", kinds[k].what);
        if (r >= 0)
            check(what, r == 1);
        r = drt_refuse_walk(kinds[k].sec, kinds[k].fb, kinds[k].flag, kinds[k].off);
        snprintf(what, sizeof what, "drawer refusal: the walk refuses when %s names a module that goes", kinds[k].what);
        if (r < 0)
            printf("      (no factory patch or panel fixture has %s to try)\n", kinds[k].what);
        else
            check(what, r == 1);
    }
    {                                                   /* a P-lock section made for it: one track, a locked row */
        uint32_t t = 0, at, d0 = 0, x, end, la, miss, c, st2[ENG_FX_EFFECTS];
        uint8_t mem[256];
        int32_t ls = fc_patch(drt_tgt_patch[t], drt_src, sizeof drt_src);
        int ok = ls > 0 && !(drt_src[7] & ENG_FLAG_LOCKS) && drt_drawer(drt_src, (uint32_t)ls, drt_tgt_own[t], st2, &d0) > 0
                 && (x = drw_extra_at(drt_src, (uint32_t)ls, d0, &end)) != 0u && drw_members(drt_src, x, mem)
                 && (at = eng_section_at(drt_src, (uint32_t)ls, ENG_SEC_LOCKS)) != 0u && (uint32_t)ls + 7u <= sizeof drt_src;
        c = drt_tgt_chain[t] ? 0u : 1u;
        if (ok) {
            const uint8_t lk[7] = {1, mem[0], 1, 1, mem[0], 0, 0};   /* (n 1: track, rows 1: one (module, row); no steps) */
            la = (uint32_t)ls;
            eng_gap(drt_src, &la, at, 7u);
            memcpy(drt_src + at, lk, 7u);
            drt_src[7] |= ENG_FLAG_LOCKS;
            ok = drw_build(drt_src, la, drt_a, &la, sizeof drt_a, drt_tgt_own[t], drt_chain[c], drt_chain_n[c], &miss) == DRW_SHAPE;
        }
        check("drawer refusal: a P-lock on an effect module refuses (DRW_SHAPE)", ok);
    }
    host_ps_init();
    ct_reset();
    check("drawer refusal: the empty-drawer fixture loads", !load_fixture("build/panel-fixtures/fx-empty.m1p"));
    pv_gen++;
    pages_ensure();
    for (d = 0; d < pg_ndev && !dp_drawer(d, &first, &cnt); d++)
        ;
    check("drawer refusal: an instrument with an empty drawer", d < pg_ndev && !cnt);
    if (d >= pg_ndev)
        return;
    st[0] = drt_chain[0][0];
    (void)dp_values(d);
    memcpy(vals, pr_vals, 4u * pg_dev[d].nrows);
    for (k = 0; k < pg_dev[d].nrows + 2u; k++)          /* (an effect's on/off and rows: zeros, read as off) */
        vals[pg_dev[d].nrows + k] = 0;
    check("drawer refusal: a v2 preset of one effect stores for it", !drt_preset_put(d, "EMPTY", vals, pg_dev[d].nrows,
          vals + pg_dev[d].nrows, 1u, st, 1u));
    r = fx_preset_index(d, fxd_hash(pg_dev[d].structure, 1u, st), "EMPTY");
    msg_text[0] = 0;
    k = host_drw_switches;
    check("drawer refusal: it loads, the drawer stays, the bar says FX DRAWER NOT REBUILT", r >= 0 && !dp_load(d, (uint32_t)r)
          && host_drw_switches == k && !strcmp(msg_text, MSG_DRAWER_KEPT));
    host_ps_init();
    ct_reset();
}

/* a v2 drawer preset whose DRAWER names the 1.33 form of a Drive (no dc row, D-1684) and whose chain differs from the
 * device's drawer: the rebuild takes today's Drive, its rows mapped and the dc row off, not EFFECT MISSING */
static void drt_older_rebuild(void)
{
    static int32_t fx[PS_MAXV], old[PS_MAXV], rows[PS_MAXV], want[PS_MAXV];
    uint32_t d, ds, st[ENG_FX_EFFECTS], was[ENG_FX_EFFECTS], sth[ENG_FX_EFFECTS], n, nh, nv, nfx = 0, nr, at = 0, nold = 0, e,
             k, i, j, rn, first, cnt, sw, older = 0, t;
    int r;
    char nm[M1_NAME + 1u], dst[M1_NAME + 1u];
    host_ps_init();
    check("older drawer rebuild: Hera 6 has a drawer", !drt_pick("HERA 6", 0, &ds, st, &n) && dp_drawer(ds, &first, &cnt));
    nv = dp_values(ds);
    if (nv > pg_dev[ds].nrows + 4u)
        nfx = nv - pg_dev[ds].nrows - 4u;
    memcpy(fx, pr_vals + pg_dev[ds].nrows, 4u * nfx);
    for (e = 0; e < n && e < cnt; e++) {                  /* (its 1.33 form: each dc form without its dc row) */
        rn = pg_dev[pages_dev_of(eng_fx_device(first + e))].nrows;
        for (k = 0; k < DO_DC_N && DO_DC_NOW[k] != st[e]; k++)
            ;
        was[e] = k < DO_DC_N ? DO_DC_WAS[k] : st[e];
        old[nold++] = fx[at];
        if (k < DO_DC_N) {
            older++;
            for (j = 0; j < DO_DC_NROWS[k]; j++)
                if (DO_DC_OPS[k][j] == DO_DC)
                    fx[at + 1u + j] = 0;                  /* (what it loads as: the dc row off) */
                else
                    old[nold + DO_DC_OPS[k][j]] = fx[at + 1u + j];
            nold += DO_DC_NROWS[k] - 1u;
        } else
            for (i = 0; i < rn; i++)
                old[nold++] = fx[at + 1u + i];
        at += 1u + rn;
    }
    check("older drawer rebuild: Hera 6's drawer holds a Drive with its dc row", older > 0u && at == nfx);
    for (t = 0; t < 2u; t++) {
        /* first Hera 6 itself (its drawer's 1.33 form: no rebuild, ds_check translates), then the first factory instrument
         * whose drawer is another chain (the rebuild, the Drive as today's first) */
        dst[0] = 0;
        for (i = 0; i < fc_npatches() && !dst[0]; i++)
            if (!fc_patch_info(i, nm, 0, 0) && !drt_pick(nm, 0, &d, sth, &nh)
                && (t ? nh != n || memcmp(sth, st, 4u * n) : !strcmp(nm, "HERA 6")))
                memcpy(dst, nm, sizeof dst);
        check(t ? "older drawer rebuild: a factory instrument of another chain" : "older drawer rebuild: back on Hera 6", dst[0] != 0);
        if (!dst[0] || drt_pick(dst, 0, &d, sth, &nh))
            break;
        nr = pg_dev[d].nrows;
        (void)dp_values(d);
        memcpy(rows, pr_vals, 4u * nr);
        check("older drawer rebuild: a v2 preset of Hera 6's 1.33 drawer stores", !drt_preset_put(d, "OLD HERA", rows, nr, old, nold, was, n));
        memcpy(want, rows, 4u * nr);
        memcpy(want + nr, fx, 4u * nfx);
        r = fx_preset_index(d, fxd_hash(pg_dev[d].structure, n, was), "OLD HERA");
        check("older drawer rebuild: listed", r >= 0);
        sw = host_drw_switches;
        msg_text[0] = 0;
        check("older drawer rebuild: it loads", r >= 0 && !dp_load(d, (uint32_t)r));
        check(t ? "older drawer rebuild: another chain: the drawer rebuilt (no EFFECT MISSING)"
                : "older drawer rebuild: its own drawer: no rebuild", host_drw_switches == sw + t && !msg_text[0]);
        for (d = t ? 0u : d; t && d < pg_ndev && pg_dev[d].structure != (uint32_t)host_drw_told_key; d++)
            ;
        check("older drawer rebuild: the drawer holds today's chain (the Drive with its dc row)",
              d < pg_ndev && dp_structure(d) == fxd_hash(pg_dev[d].structure, n, st));
        nv = d < pg_ndev ? dp_values(d) : 0u;
        check("older drawer rebuild: every row the preset's value, each Drive's rows mapped and its dc row off",
              nv == nr + nfx + 4u && !memcmp(pr_vals, want, 4u * (nr + nfx)));
        host_ps_init();
    }
}

static void drawer_suite(void)
{
    drt_splice_all();
    drt_preset_load();
    drt_older_rebuild();
    drt_refusals();
    ct_reset();
}
