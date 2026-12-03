/* SPDX-License-Identifier: GPL-3.0-only */
/* 1.34 presets' pattern and song pointers (Q11c / Q11d, D-882's rule, D-1677, D-1678) through dp_load on the factory 808 Kit:
 * a user preset's PATTERN entry replaces the device's selected pattern only where that pattern is as the last preset put it
 * there; an edit keeps it (MSG_PATTERN_KEPT); its SONG goes into an empty song, each pattern's entry into a bare pattern */

/* user preset `name` of device d: its values now (dp_values) as a v2 record with a PATTERN section naming entry pat (0:
 * none) and, song_id nonzero, a SONG section: song 0 of one entry, pattern song_p carried by entry song_id */
static int ptr_preset_put(uint32_t d, const char *name, uint32_t pat, uint32_t song_p, uint32_t song_id)
{
    static int32_t body[PS_MAXW];
    uint32_t n = dp_values(d), at, ns = (pat ? 1u : 0u) + (song_id ? 1u : 0u), len = 0, h = 0;
    if (!n || n + 7u > PS_MAXW)
        return -1;
    body[0] = (int32_t)(n | ns << 16 | PS_LAYOUT2 << 24);
    memcpy(body + 1, pr_vals, 4u * n);
    at = 1u + n;
    if (pat) {
        (void)pl_entry_stat(pat, &len, &h);
        body[at++] = (int32_t)(PS_SEC_PATTERN | 3u << 16);
        body[at++] = (int32_t)pat;
        body[at++] = (int32_t)h;
        body[at++] = eng_pattern();
    }
    if (song_id) {
        body[at++] = (int32_t)(PS_SEC_SONG | 2u << 16);
        body[at++] = (int32_t)(0u | 1u << 8);
        body[at++] = (int32_t)(song_p | song_id << 16);
    }
    return ps_put2(dp_structure(d), name, body, at);
}

/* pattern p of module mod holds exactly the n notes w */
static int ptr_holds(uint32_t mod, uint32_t p, const uint32_t *w, int n)
{
    const uint32_t *now;
    return eng_pattern_notes(mod, p, &now) == n && !memcmp(now, w, 4u * (uint32_t)n);
}

static void preset_ptr_suite(void)
{
    const uint32_t na = NW(0, 1, 36, STEP_VEL, 0), nb = NW(2, 1, 40, STEP_VEL, 0), ne = NW(4, 1, 43, STEP_VEL, 0);
    static uint32_t wa[8], wb[8], we[8];
    static uint8_t pay[2048];
    uint8_t mods[ENG_MAX_TRACKS];
    const uint32_t *w;
    uint32_t d, nm, mod = 0, ida = 0, idb = 0, len, sel;
    int k, ca, cb, ce;
    check("pointers: the factory 808 Kit", !ct_load_factory("808 KIT"));
    host_ps_init();
    host_pt_init();
    pl_clear_all();
    for (d = 0; d < pg_ndev && !dp_tracks_of(d, mods, &nm); d++)
        ;
    check("pointers: a device with a driving track", d < pg_ndev);
    if (d >= pg_ndev) { pt_on = 0; return; }
    mod = mods[0];
    sel = (uint32_t)eng_pattern();
    /* (entries A and B of the selected pattern, as SAVE stores them) */
    check("  (pattern A)", eng_pattern_set_notes(mod, sel, &na, 1) != 0);
    ca = eng_pattern_notes(mod, sel, &w); memcpy(wa, w, 4u * (uint32_t)ca);
    len = dp_pattern_payload(d, sel, pay, sizeof pay);
    check("  (entry A stored)", len && !pt_put(&ida, "PTR A", pay, len, 0));
    check("  (pattern B)", eng_pattern_set_notes(mod, sel, &nb, 1) != 0);
    cb = eng_pattern_notes(mod, sel, &w); memcpy(wb, w, 4u * (uint32_t)cb);
    len = dp_pattern_payload(d, sel, pay, sizeof pay);
    check("  (entry B stored)", len && !pt_put(&idb, "PTR B", pay, len, 0));
    check("  (presets PA -> A, PB -> B as v2 records)", !ptr_preset_put(d, "PA", ida, 0, 0) && !ptr_preset_put(d, "PB", idb, 0, 0));

    /* the factory sound with B written over its pattern: an edit, so PA keeps it and the bar says so */
    msg_text[0] = 0;
    k = fx_preset_index(d, dp_structure(d), "PA");
    check("pointers: PA loads over an edited factory pattern", k >= 0 && !dp_load(d, (uint32_t)k));
    check("  the edit is kept", ptr_holds(mod, sel, wb, cb));
    check("  the bar says the pattern was kept", !strcmp(msg_text, MSG_PATTERN_KEPT));

    /* the pattern as PA put it there (entry A): PB replaces it with B */
    check("  (pattern A again, as PA points at it)", eng_pattern_set_notes(mod, sel, &na, 1) != 0 && ptr_holds(mod, sel, wa, ca));
    k = fx_preset_index(d, dp_structure(d), "PB");
    check("pointers: PB loads over PA's unedited pattern", k >= 0 && !dp_load(d, (uint32_t)k));
    check("  its entry replaces the selected pattern", ptr_holds(mod, sel, wb, cb));

    /* edited since PB put it there: PA keeps the edit */
    check("  (pattern edited: E)", eng_pattern_set_notes(mod, sel, &ne, 1) != 0);
    ce = eng_pattern_notes(mod, sel, &w); memcpy(we, w, 4u * (uint32_t)ce);
    msg_text[0] = 0;
    k = fx_preset_index(d, dp_structure(d), "PA");
    check("pointers: PA loads over PB's edited pattern", k >= 0 && !dp_load(d, (uint32_t)k));
    check("  the edit is kept", ptr_holds(mod, sel, we, ce));
    check("  the bar says so", !strcmp(msg_text, MSG_PATTERN_KEPT));

    /* the same through PRESET on the device page (dev_preset_step, checklist H4): the bar keeps PATTERN KEPT: EDITED, the
     * PRESET <NAME> message does not take its place; the edit stays, both ways round */
    {
        int ka = fx_preset_index(d, dp_structure(d), "PA"), kb = fx_preset_index(d, dp_structure(d), "PB");
        int ok = ka >= 0 && kb >= 0 && ka != kb;
        pg_cur_dev = d;
        pages_ensure();
        msg_text[0] = 0;
        check("pointers: PRESET turned from PA onto PB over the edited pattern", ok && dev_preset_step(kb - ka) == 1
              && !ps_name_cmp(pg_pname[d], "PB"));
        check("  the edit is kept", ptr_holds(mod, sel, we, ce));
        check("  the bar says PATTERN KEPT: EDITED, not the preset's name", !strcmp(msg_text, MSG_PATTERN_KEPT));
        msg_text[0] = 0;
        check("pointers: PRESET turned back onto PA", ok && dev_preset_step(ka - kb) == 1 && !ps_name_cmp(pg_pname[d], "PA"));
        check("  the edit is kept", ptr_holds(mod, sel, we, ce));
        check("  the bar says PATTERN KEPT: EDITED", !strcmp(msg_text, MSG_PATTERN_KEPT));
        check("  (pattern as PA put it there: entry A)", eng_pattern_set_notes(mod, sel, &na, 1) != 0);
        msg_text[0] = 0;
        check("pointers: PRESET onto PB over an unedited pattern: its entry, the bar names the preset",
              ok && dev_preset_step(kb - ka) == 1 && ptr_holds(mod, sel, wb, cb) && !strcmp(msg_text, MSG_PRESET "PB"));
        check("  (pattern E again, as the song case below expects)", eng_pattern_set_notes(mod, sel, &ne, 1) != 0);
    }

    /* a SONG pointer: song 0 empty and pattern 1 bare, so both take the record's (pattern 1 from entry B) */
    if (eng_song_len(0) <= 0 && sel != 1u && dp_pattern_bare(mods, 1, 1)) {
        check("  (preset PS: song 0 = pattern 1 from entry B)", !ptr_preset_put(d, "PS", 0, 1, idb));
        k = fx_preset_index(d, dp_structure(d), "PS");
        check("pointers: PS loads", k >= 0 && !dp_load(d, (uint32_t)k));
        check("  the empty song takes its entries", eng_song_len(0) == 1 && ((uint32_t)eng_song_get(0, 0) & 0xFFu) == 1u);
        check("  the bare pattern takes its entry", ptr_holds(mod, 1, wb, cb));
        check("  the selected pattern (no PATTERN section) stays", ptr_holds(mod, sel, we, ce));
    } else
        check("pointers: the 808 Kit has song 0 empty and pattern 2 bare", 0);
    pt_on = 0;
}
