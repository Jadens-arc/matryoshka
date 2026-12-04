/* SPDX-License-Identifier: GPL-3.0-only */
/* SAVE on the FM-1 keeps changed devices as presets (Q13, Q12; D-1691 .. D-1693: firmware/src/fm1_save.h, pages_ui.c
 * dp_save) and the FM-1 names sounds by their presets with the live asterisk (N7, D-1694: pages_ui.c snd_name, dn_label,
 * ui.c pal_label), on the panel core (panel_test.c's harness: knobs turned, the screen read) over factory patches, the
 * slot's bytes stood in by the factory patch's own (main.c reads them from the bank).
 *   tools/fm1_save_test.sh */
#include <stdint.h>
#define HOST_DEFAULT_PATTERN_IMPL
int host_preset_name(uint8_t *, uint32_t *, uint32_t, const char *);
int host_default_pattern(uint8_t *, uint32_t *, uint32_t, uint32_t, const uint32_t *, uint32_t, uint32_t);
uint32_t host_features25(void);
#define main unused_panel_main
#include "panel_test.c"
#undef main
#include "../src/fm1_save.h"

/* the binary walkers the separately compiled protocol writer uses (preset_pattern_proto_bridge.c) */
uint32_t host_eng_rec_head(uint32_t ver) { return eng_rec_head(ver); }
uint32_t host_eng_rec_npar(const uint8_t *p, uint32_t at) { return eng_rec_npar(p, at); }
uint32_t host_eng_rec_block(const uint8_t *p, uint32_t at) { return eng_rec_block(p, at); }
int host_eng_rec_ok(const uint8_t *p, uint32_t len, uint32_t at) { return eng_rec_ok(p, len, at); }
uint32_t host_eng_rec_size(const uint8_t *p, uint32_t at) { return eng_rec_size(p, at); }
uint32_t host_eng_cables_end(const uint8_t *p, uint32_t len) { return eng_cables_end(p, len); }
uint32_t host_eng_routes_end(const uint8_t *p, uint32_t len, uint32_t at) { return eng_routes_end(p, len, at); }

static uint8_t slot[M1_PATCH_MAX], work[M1_PATCH_MAX];
static uint32_t slot_len;
static char slot_name[M1_NAME + 1];
static int32_t kept[PS_MAXV];

/* factory patch `name` running as its slot holds it (the slot's bytes: the patch's), its pages read; its first engine
 * set to a preset, pg_ndev none */
static uint32_t run(const char *name)
{
    uint32_t d;
    if (load(name))
        return PG_DEVS;
    pv_gen++;
    m1_edited = 0;
    pages_ensure();
    memcpy(slot, pv_bin, pv_len);
    slot_len = pv_len;
    memset(slot_name, 0, sizeof slot_name);
    strncpy(slot_name, name, M1_NAME);
    for (d = 0; d < pg_ndev && !(dn_engine(d) && pg_pname[d][0] && dp_list(d) >= 2u); d++)
        ;
    return d;
}
/* SAVE as main.c save_state runs it on that slot (factory or the user's own): 1 the slot would be written too */
static int save(int factory, char *msg)
{
    memcpy(work, slot, slot_len);
    msg[0] = 0;
    return fs_save(work, slot_len, M1_PATCH_MAX, factory, msg);
}
/* K1 on device d's first page turned by n clicks (the panel's path: the engine, the binary, the editor) */
static void turn(uint32_t d, int32_t n)
{
    pages_focus(d, 0);
    loop();
    enc(2, n);
}
static uint32_t values(uint32_t d, int32_t *out)
{
    uint32_t n = dp_values(d), i;
    for (i = 0; i < n; i++)
        out[i] = pr_vals[i];
    return n;
}
static int foot_has(const char *s)
{
    foot_t f;
    foot_layout(&f);
    return strstr(f.a, s) != 0;
}

int main(void)
{
    char msg[40], nm[17], lab[18], want[40];
    uint32_t d, n, key, w, k;
    int32_t now[PS_MAXV];
    fm1_ms = 10000;
    host_ps_init();
    host_pt_init();

    /* the factory slot test */
    d = run("8 LIRE");
    check("8 LIRE: an engine set to a preset", d < pg_ndev);
    if (d >= pg_ndev)
        return 1;
    check("fs_factory: the slot holding the factory patch of its name is a factory slot (SAVE: decoded; a load: the CRC)",
          fs_factory(slot, slot_len, slot_name, sl_buf, M1_PATCH_MAX, 1) && fs_factory(slot, slot_len, slot_name, sl_buf, M1_PATCH_MAX, 0));
    check("  under another name it is not", !fs_factory(slot, slot_len, "ORACLE X", sl_buf, M1_PATCH_MAX, 1)
          && !fs_factory(slot, slot_len, "ORACLE X", sl_buf, M1_PATCH_MAX, 0));
    memcpy(work, slot, slot_len);
    work[slot_len - 1u] ^= 1u;
    check("  nor with a byte outside its patterns changed", !fs_factory(work, slot_len, slot_name, sl_buf, M1_PATCH_MAX, 1)
          && !fs_factory(work, slot_len, slot_name, sl_buf, M1_PATCH_MAX, 0));
    {                                                   /* D-1703: the CRC each record carries, what a load compares */
        uint32_t i, c, want, nt = 0, nr = 0, c4[4];
        int32_t m;
        int same = 1, steps = 0, found = 0;
        char fn[M1_NAME + 1u];
        for (i = 0; i < fc_npatches(); i++) {
            if ((m = fc_patch(i, work, M1_PATCH_MAX)) <= 0 || fc_patch_crc(i, &want) || fs_rest_crc(work, (uint32_t)m, &c) || c != want)
                same = 0;
            *(fc_patch_region(i) ? &nr : &nt) += 1u;
            /* a patch with notes: a byte of a note word changed is a change outside what fs_same_rest compares */
            if (!found && m > 0 && (work[6] & FS_FLAGS6) && fs_cuts(work, (uint32_t)m, c4) && c4[1] > c4[0] + 3u
                && work[c4[0]] && !fc_patch_info(i, fn, 0, 0)) {
                fn[M1_NAME] = 0;
                memcpy(slot, work, (uint32_t)m);
                slot[c4[0] + 3u] ^= 0x5Au;                /* (the count, the module and the note count before it) */
                steps = fs_same_rest(slot, (uint32_t)m, work, (uint32_t)m) && fs_factory(slot, (uint32_t)m, fn, sl_buf, M1_PATCH_MAX, 0)
                    && fs_factory(slot, (uint32_t)m, fn, sl_buf, M1_PATCH_MAX, 1);
                slot[c4[2] - 1u] ^= 1u;                   /* (the last byte before the pattern origins: a compared one) */
                steps = steps && !fs_rest_crc(slot, (uint32_t)m, &c) && c != want   /* (still well formed: its CRC differs) */
                    && !fs_factory(slot, (uint32_t)m, fn, sl_buf, M1_PATCH_MAX, 0) && !fs_factory(slot, (uint32_t)m, fn, sl_buf, M1_PATCH_MAX, 1);
                found = 1;
            }
        }
        printf("      (%u firmware-tier and %u region patches)\n", (unsigned)nt, (unsigned)nr);
        check("  each tier and region patch record's CRC is the CRC of its decoded bytes outside the Steps sections (fs_rest_crc)",
              same && nt && nr);
        check("  a slot whose notes differ from the factory patch's is still factory, by the CRC and decoded; a byte of its "
              "device pages changed too, by neither", found && steps);
        d = run("8 LIRE");                              /* (slot as the tests below have it) */
    }

    /* N7: the name and the live asterisk */
    caps(want, pg_pname[d], str_len(pg_pname[d]), 16);
    check("N7: the footer names the sound by its engine's preset, no asterisk as loaded", foot_has(want) && !foot_has("*"));
    check("  the environment's row: the preset's name", dn_label(d, lab) && !strcmp(lab, want));
    check("SAVE with nothing changed: NOTHING TO SAVE, the slot not written", !save(1, msg) && !strcmp(msg, MSG_SAVED_NOTHING));
    turn(d, 5);
    put(put(want + str_len(want), "*"), "")[0] = 0;
    check("a knob turned: the footer and the row gain the asterisk", foot_has(want) && dn_label(d, lab) && !strcmp(lab, want));
    turn(d, -5);
    want[str_len(want) - 1u] = 0;
    check("  turned back: it goes (N3)", !foot_has("*") && dn_label(d, lab) && !strcmp(lab, want));
    turn(d, 7);
    {                                                   /* the palette list: the entry playing gets the asterisk */
        char out[PAL_LABEL];
        pal_ix[0].state = PAL_OK;
        memset(pal_ix[0].name, 0, PAL_NAME);
        memcpy(pal_ix[0].name, "8 LIRE", 6);
        strcpy(pal_pnames[0], pg_pname[d]);
        pal_cur = 0;
        (void)pal_label(out, 0, 236u);
        printf("      (the palette row: \"%s\")\n", out);
        check("  the palette list: the playing entry's presets with the asterisk, then the patch", strstr(out, "*" MSG_PAL_SEP "8 LIRE") != 0);
        pal_cur = PAL_NONE;
        (void)pal_label(out, 0, 236u);
        check("  another entry: no asterisk", !strchr(out, '*'));
        pal_ix[0].state = PAL_EMPTY;
    }

    /* Q13: SAVE on the factory slot */
    n = values(d, kept);
    k = save(1, msg);
    printf("      (the bar: \"%s\")\n", msg);
    key = pg_pstructure[d];
    check("SAVE on a factory slot: the slot is not written, the bar names the preset", !k && !strncmp(msg, MSG_SAVED, 7)
          && !ps_name_cmp(msg + 7, pg_pname[d]));
    check("  the preset is stored as the user's, under its name, with the device's values",
          ps_find(key, pg_pname[d]) >= 0 && dp_entry((uint16_t)(PR_USER | (uint32_t)ps_find(key, pg_pname[d])), nm) == (int)n
          && !memcmp(pr_at, kept, n * sizeof *kept));
    check("  the asterisk is gone (the preset holds the sound now)", !foot_has("*"));
    dn_rebase();
    check("SAVE again: NOTHING TO SAVE", !save(1, msg) && !strcmp(msg, MSG_SAVED_NOTHING));

    /* the slot reloads factory: its devices play the user presets (fs_slot_presets) */
    d = run("8 LIRE");
    memcpy(work, slot, slot_len);
    w = slot_len;
    check("the factory slot loads: the user preset of the name its device carries is written in",
          fs_slot_presets(work, &w, slot_name, sl_buf) != 0u);
    memcpy(pv_bin, work, w);
    pv_len = w;
    check("  (it loads)", !eng_load(pv_bin, pv_len));
    pv_gen++;
    pages_ensure();
    check("  the device plays what SAVE kept, no asterisk", values(d, now) == n && !memcmp(now, kept, n * sizeof *now) && !foot_has("*"));

    /* a change no preset holds: the slot is written (it becomes the user's copy) */
    d = run("8 LIRE");
    {
        int om = eng_find(T_OUTPUT);
        int32_t v = eng_get_param((uint32_t)om, 0) == 0 ? 65536 : 0;
        check("(the Output: no presets)", om >= 0);
        eng_set_param((uint32_t)om, 0, v);
        m1_patch_param((uint32_t)om, 0, v);
        check("a value of a device with no presets: SAVE writes the slot", save(1, msg) == 1);
        printf("      (the bar: \"%s\")\n", msg);
    }
    d = run("8 LIRE");
    turn(d, 3);
    {
        int om = eng_find(T_OUTPUT);
        int32_t v = eng_get_param((uint32_t)om, 0) == 0 ? 65536 : 0;
        eng_set_param((uint32_t)om, 0, v);
        m1_patch_param((uint32_t)om, 0, v);
    }
    k = save(1, msg);
    printf("      (the bar: \"%s\")\n", msg);
    check("  with an engine changed too: its preset, and the slot: SAVED: <PRESET> + PATCH", k == 1 && strstr(msg, MSG_SAVED_PATCH) != 0
          && !strncmp(msg, MSG_SAVED, 7));

    /* the tempo alone never writes the slot (Q11a) */
    d = run("8 LIRE");
    {
        int mm = eng_find(T_FM1);
        int32_t t = eng_get_param((uint32_t)mm, FM1_P_TEMPO) + 65536;
        m1_patch_param((uint32_t)mm, FM1_P_TEMPO, t);
        check("the patch tempo alone: NOTHING TO SAVE", !save(1, msg) && !strcmp(msg, MSG_SAVED_NOTHING));
    }

    /* Q12: the user's own slot */
    d = run("8 LIRE");
    turn(d, 4);
    k = save(0, msg);
    printf("      (the bar: \"%s\")\n", msg);
    check("SAVE on the user's own slot: the changed device's preset, then the slot", k == 1 && strstr(msg, MSG_SAVED_PATCH) != 0);
    d = run("8 LIRE");
    check("  nothing changed: SAVED, the slot written as ever", save(0, msg) == 1 && !strcmp(msg, "SAVED"));

    /* an instrument with an FX drawer: a v2 record keyed by its structure, its DRAWER section */
    {
        uint32_t first, cnt, dd = PG_DEVS;
        if (!load_fixture("build/panel-fixtures/fx-drawer.m1p")) {
            pv_gen++;
            m1_edited = 0;
            pages_ensure();
            for (d = 0; d < pg_ndev; d++)
                if (dn_engine(d) && dp_structure(d) != pg_dev[d].structure && dp_drawer(d, &first, &cnt)) {
                    dd = d;
                    break;
                }
        }
        check("(an instrument with an FX drawer: the drawer fixture)", dd < PG_DEVS);
        if (dd < PG_DEVS) {
            uint32_t what, st, nv;
            const int32_t *sec;
            int rc;
            turn(dd, 2);
            rc = dp_save(dd, nm, &what);
            check("a drawer instrument's preset: stored as v2 under the instrument's structure, not its drawer's hash",
                  rc == DS_OK && ps_find(pg_dev[dd].structure, nm) >= 0 && ps_find(dp_structure(dd), nm) < 0
                  && pg_pstructure[dd] == pg_dev[dd].structure);
            check("  its DRAWER section names the effects in order",
                  !ps_read((uint32_t)ps_find(pg_dev[dd].structure, nm), &st, nm, &nv) && (sec = ps_section(PS_SEC_DRAWER, &w)) != 0
                  && w == 1u + cnt && (uint32_t)sec[0] == cnt
                  && (uint32_t)sec[1] == pg_dev[pages_dev_of(eng_fx_device(first))].structure);
            pages_ensure();                             /* (the panel's loop, before it draws) */
            check("  the device is listed with it and has no asterisk", dn_label(dd, lab) && !strchr(lab, '*'));
        }
    }

    /* an edited pattern goes to the pattern store with its preset (Q11c, Q13) */
    d = run("808 KIT");
    {
        int mod = eng_steps_module(0), p = eng_pattern();
        uint32_t dd, what;
        const int32_t *sec;
        pt_info_t in;
        for (dd = 0; dd < pg_ndev && !(dn_engine(dd) && dp_pattern_payload(dd, (uint32_t)p, m1_up, sizeof m1_up)); dd++)
            ;
        check("(808 KIT: an engine its track drives)", mod >= 0 && p >= 0 && dd < pg_ndev);
        if (dd < pg_ndev) {
            check("  its pattern as loaded is unedited", dp_pattern_unedited(dd, (uint32_t)p));
            eng_steps_toggle((uint32_t)mod, 1u, 36u, 100u);
            check("  a step added: edited", !dp_pattern_unedited(dd, (uint32_t)p));
            k = save(1, msg);
            printf("      (the bar: \"%s\")\n", msg);
            check("SAVE: the pattern went to the store, the bar says + PATTERN", strstr(msg, MSG_SAVED_PATTERN) != 0);
            check("  the preset points at it (PATTERN: id, hash, pattern number)",
                  ps_find(pg_pstructure[dd], pg_pname[dd]) >= 0
                  && !ps_read((uint32_t)ps_find(pg_pstructure[dd], pg_pname[dd]), &key, nm, &n)
                  && (sec = ps_section(PS_SEC_PATTERN, &w)) != 0 && w == 3u && !pt_stat((uint32_t)sec[0], &in)
                  && in.hash == (uint32_t)sec[1] && sec[2] == p);
            pages_ensure();
            dn_rebase();                                /* (main.c save_state, after a SAVE) */
            check("  the pattern is now unedited (it is what the new record points at, D-1677 (ii)); SAVE again: NOTHING TO SAVE",
                  dp_pattern_unedited(dd, (uint32_t)p) && !save(1, msg) && !strcmp(msg, MSG_SAVED_NOTHING));
            (void)what;
        }
    }
    host_ps_init();
    if (failed) {
        printf("%d FAILED\n", failed);
        return 1;
    }
    printf("fm1 save test passed\n");
    return 0;
}
