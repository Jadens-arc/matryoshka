/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 morgulbrut */
/* The panel core: what the FM-1's knobs, keys and buttons do, apart from the HAL. main.c's polls read the hardware and
 * hand it in (panel_held, panel_encoders, panel_keys, panel_edges), and its loop calls panel_status / panel_draw;
 * a host build (firmware/test/panel_test.c, the editor's emulator) drives the same functions with no hardware. What the
 * core asks of the outside are the hooks below (main.c on the device, stubs on a host): LEDs, the bank, SAVE, MIDI out,
 * a poly group's setting (the running patch's record). Needs ui.c, pages_ui.c, menu.c, seq_ui.c before it; panel_held
 * (the buttons held now, matrix ids as bits) is ui.c's. */

/* hooks */
static void leds_octave(void);
static void leds_play(void);
static void leds_panel(void);
static void leds_avail(void);
static void midi_send(uint32_t status, uint32_t d1, uint32_t d2);
static void midi_send_play(uint32_t b, uint32_t spp);   /* PLAY's Start 0xFA, Continue 0xFB after Song Position spp, Stop 0xFC */
static void preset_step(int32_t d);                     /* PRESET: the next / previous patch */
static void save_state(void);                           /* SAVE */
static void settings_store(void);                       /* the settings record now, alone (HOME + SAVE on the quick start) */
static int poly_row_set(uint32_t mod, uint32_t field, int32_t v);

static uint8_t knob_touched, button_touched;  /* the knob (1..6) / patch button (1..7) last moved: the bar shows it */
static uint8_t seq_held_used;                 /* SEQ is held and a black key muted a track, a white key soloed one (D-849), a
                                               * knob shifted the pattern (D-848) or erased P-locks (#519 Q2): its release
                                               * does not switch the page */
#define BTN_PLAY 12u                  /* PLAY: the transport; held, PRESET sets the tempo */
#define BTN_GLO_IDX 5u                /* GLO among the patch buttons (PANEL_BTN_ID): the FM-1's own page, never switching */
#define BTN_SEL_IDX 1u                /* SEL (#197): fixed, one level deeper; its jack a Gate */
#define BTN_ENV_IDX 2u                /* ENV (#197): fixed, the environment; its jack a Gate */
#define FIXED_BTNS ((1u << BTN_GLO_IDX) | (1u << BTN_SEL_IDX) | (1u << BTN_ENV_IDX))
static uint8_t play_turned;                   /* PRESET turned the tempo while PLAY was held: its release does not start / stop */
static uint8_t play_hinted;                   /* PLAY held alone a moment: the bar said where the tempo is (#582) */
static uint8_t play_auto;                     /* leds_play is told of a start or stop play once made itself (#632; the editor's
                                               * FM-1 tab plays its own play once, fm1_ui.c) */
static uint8_t play_once_asked;               /* SEQ held + PLAY started play once: counts up (fm1_ui.c tells the page) */
static uint32_t play_down_ms;                 /* fm1_ms of PLAY's press */
#define PLAY_HINT_MS 600u
static uint8_t home_turned;                   /* PRESET turned the patch, or K1..K4 turned fine, while HOME was held: its release does
                                               * not go back (#395, #340) */

static const uint8_t PANEL_BTN_ID[ENG_PANEL_BUTTONS] = {2, 3, 4, 5, 6, 7, 10};   /* (SEQ 11 and REC 13: the step page, seq_ui.c) */

/* The device's own buttons (matrix ids, M-VAVE's fm1_open order): OCT- 0, OCT+ 1: octave; SAVE 9: write the patch into its slot
 * (in the menu: and close it); HOME 8: tap = the device's first page, then the patch's home page, out of a dive back
 * along the trail (home_tap); PLAY 12: the transport. The others are the patch's (PANEL_BTN_ID). */
#define BTN_OCT_DOWN 0u
#define BTN_OCT_UP 1u
#define BTN_SAVE 9u
#define BTN_HOME 8u
#define BTN_SEL 3u                    /* SEL (SCL in Felucca's table): arms the device in focus (#395) */
#define BTN_GLO 7u
/* the buttons that act on the FM-1 itself in sandbox mode (sandbox_ui.c); the others only go out as MIDI */
#define SB_OWN_BTNS ((1u << BTN_OCT_DOWN) | (1u << BTN_OCT_UP) | (1u << BTN_HOME) | (1u << BTN_PLAY) | (1u << BTN_GLO))
/* the buttons whose work is done in the editor in sandbox mode: a nudge says so (D-232, D-249), they still go out as MIDI */
#define SB_NUDGE_BTNS ((1u << BTN_SAVE) | (1u << BTN_REC) | (1u << BTN_SEQ) | (1u << BTN_ENV) | (1u << BTN_SEL))

/* Nudges (D-249): a control that cannot act where it is pressed says why in the header, in at most 26 characters. Only
 * from a button or a knob: a key edge never draws (D-228), so a key in sandbox mode asks for the MIDI OUT nudge with
 * sb_mout_due and panel_status shows it */
#define NUDGE_MS 1500u
static uint8_t sb_mout_due;
static void sb_mout_nudge(void) { ui_msg(MSG_MIDI_OUT_OFF, NUDGE_MS); }   /* (25 characters) */
static void sb_nudge(uint32_t p)                    /* SAVE, REC, SEQ, ENV or SEL pressed in sandbox mode: where that is done */
{
    if (!cfg.midi_out) {                            /* (nothing reaches the editor without it) */
        sb_mout_nudge();
        return;
    }
    ui_msg(p & (1u << BTN_SAVE) ? MSG_SANDBOX_SAVE : p & (1u << BTN_REC) ? MSG_SANDBOX_REC
           : p & (1u << BTN_SEQ) ? MSG_SANDBOX_SEQ : p & (1u << BTN_ENV) ? MSG_SANDBOX_ENV
           : MSG_SANDBOX_ARM, NUDGE_MS);
}

/* HOME held + PRESET (#395), and PRESET in the menu: the next / previous patch, its name over the bars (#170); HOME's
 * release then does not go back. In sandbox mode the editor's Live holds it (live.c). An empty bank: a nudge (D-249) */
static void patch_turn(int32_t d)
{
    if (panel_held >> BTN_HOME & 1u)
        home_turned = 1;
    if (!sb_on && !bank_mask) {
        ui_msg(MSG_BANK_EMPTY, NUDGE_MS);
        return;
    }
    if (!sb_on)
        pages_patch_ask();
    preset_step(d);
}

/* MIDI out (#115, MENU > MIDI OUT; docs/ARCHITECTURE.md "MIDI out map"): every panel control as it is touched, whatever
 * it does here, so a host can mirror or replay the panel. Buttons: CC 127 on the press, 0 on the release (by matrix id
 * below); SELECT / ALGO / PRESET: relative CCs (1..63 up, 127..65 down, two's complement); MASTER: CC 7; PLAY also Start /
 * Stop when it starts / stops the transport; keys as notes; K1..K4 as CC 16..19 (their rows' positions). */
static const uint8_t BTN_CC[14] = {92, 93, 80, 81, 82, 83, 84, 85, 87, 88, 86, 89, 91, 90};
#define CC_SELECT 20u
#define CC_ALGO 21u
#define CC_PRESET 23u
#define CC_MASTER 7u
static const uint8_t ENC_CC[7] = {CC_SELECT, CC_ALGO, 0, 0, 0, 0, CC_PRESET};

/* clicks of an encoder as a relative CC value (two's complement, at most 63 a message) */
static uint32_t rel_cc(int32_t c) { return c > 0 ? (uint32_t)(c > 63 ? 63 : c) : 128u - (uint32_t)(c < -63 ? 63 : -c); }

/* the MASTER pot moved (0..1023, smoothed): CC 7 when its 7-bit value changes by more than the pot's jitter */
static void panel_master(uint32_t adc)
{
    static int32_t sent = -1;
    int32_t v = (int32_t)(adc > 1023u ? 1023u : adc);
    if (sent >= 0 && (v >> 3) == (sent >> 3))
        return;
    if (sent >= 0 && v - sent < 6 && sent - v < 6 && v >> 3 != 0 && v >> 3 != 127)
        return;
    sent = v;
    midi_send(0xB0u, CC_MASTER, (uint32_t)v >> 3);
}

/* a patch button pressed / let go (index into PANEL_BTN_ID): a switching one flips on the press, the others act while held;
 * a switch is kept in the patch (SAVE stores it). A Toggle (#116) bypasses its modules while on. The same for the panel
 * and CC 80..86 coming in. */
static void panel_button_set(uint32_t b, int down);
static void panel_button(uint32_t b, int down) { panel_button_set(b, down); }
static void page_button(uint32_t b, int down);
static void page_set(uint32_t p);
static void page_mask(void);
static void screen_back(void);                 /* (below: one step back on the trail) */
static uint32_t glo_t0;                        /* fm1_ms | 1 of a GLO press in the menu, 0: none; bit 1: its 2 s hold fired (menu_fire) */
static int fx_button(uint32_t b, int down);
static void panel_patch_follow(void);
static void panel_button_set(uint32_t b, int down)
{
    const uint8_t *pn;
    panel_patch_follow();
    if (fx_button(b, down))
        return;
    if (eng_button_kind(b) == ENG_BTN_PAGE && !(FIXED_BTNS >> b & 1u)) {   /* a page list (#117): its own press / hold rules */
        page_button(b, down);
        return;
    }
    if (b == BTN_GLO_IDX) {                        /* GLO (#118, #395): the menu on its MIDI tab; in the menu a tap goes back (as HOME)
                                                     * and a 2 s hold does an armed SYSTEM row (glo_t0, panel_edges). Its jack as a Gate */
        if (down && page != PAGE_MENU) {
            menu_open();                            /* (on its MIDI tab; HOME back from the environment it opened keeps
                                                     * the tab it was on, D-249) */
            page_set(PAGE_MENU);
        }
        else if (down)
            glo_t0 = (fm1_ms & ~3u) | 1u;
        else if (glo_t0) {
            if (!(glo_t0 & 2u))
                screen_back();
            glo_t0 = 0;
        }
    }
    pn = m1_panel();
    uint32_t tog = pn ? ((uint32_t)pn[0] | (uint32_t)pn[1] << 8) & ~FIXED_BTNS : 0u, mask = eng_buttons_get(), was = mask;
    if (tog >> b & 1u) {
        if (down)
            mask ^= 1u << b;
    } else {
        mask = down ? mask | 1u << b : mask & ~(1u << b);
    }
    if (mask == was)
        return;
    eng_buttons(mask);                              /* (a Toggle bypasses its modules, engine.c) */
    mask = eng_buttons_get();
    if (eng_button_kind(b) == ENG_BTN_TOGGLE) {     /* ... in the running binary too: SAVE keeps a switched one */
        const uint8_t *t;
        uint32_t k, n = eng_button_targets(b, &t);
        for (k = 0; k < n; k++)
            m1_patch_bypass(t[k], (int)(mask >> b & 1u));
    }
    if (tog >> b & 1u)
        m1_panel_on(mask & tog);
    leds_panel();
    if (down && !(FIXED_BTNS >> b & 1u) && panel_btn_job(b)) {   /* (GLO, SEL, ENV say what they do themselves: no "SEL ON";
                                                     * a button with no job gives a nudge instead, panel_edges) */
        button_touched = (uint8_t)(b + 1u);
        if (!ui_dirty)
            ui_dirty = 1;
    }
}

/* The trail (#114): every screen change by a button (SEQ, opening the menu; page buttons and GLO later) leaves a step
 * of where it came from; a HOME tap on such a screen goes back one (home_tap). ALGO / SELECT / HOME moving on the device
 * pages are no steps. The oldest step goes when the trail is full. */
#define TRAIL_MAX 8u
static struct { uint8_t page, dev, pg; int8_t lbtn; uint8_t lstep; } trail[TRAIL_MAX];   /* (lbtn: a page list on, -1 none) */
static uint8_t trail_n;

/* a step on the trail: where we are now (the oldest step goes when it is full) */
static void trail_push(void)
{
    if (trail_n == TRAIL_MAX) {
        uint32_t i;
        for (i = 1; i < TRAIL_MAX; i++)
            trail[i - 1u] = trail[i];
        trail_n--;
    }
    trail[trail_n].page = page;
    trail[trail_n].dev = (uint8_t)pg_cur_dev;
    trail[trail_n].pg = (uint8_t)pg_cur_page;
    trail[trail_n].lbtn = pg_list_btn;
    trail[trail_n].lstep = pg_list_step;
    trail_n++;
}

static void page_show(uint32_t p)
{
    page = (uint8_t)p;
    pg_strip_dirty = 1;
    if (page != PAGE_SEQ) {                         /* (leaving the SEQ page: REC goes on, #395; seq_leave) */
        seq_leave();
        seq_leds_off();
    } else
        seq_arm_shown(1);                           /* (the SEQ page arms the track it shows, #395) */
    if (dev_like() && !sb_on && !eng_overload && !load_err && pal_next == PAL_NONE)   /* (NEXT: is ui.c's bar, #1196) */
        msg_until = 0;                              /* (the device page and GLO's draw their header with the rest) */
    else
        header_draw();
    leds_play();
    leds_panel();                                   /* (GLO is lit while its page shows) */
    if (page == PAGE_ENV) {                         /* its rows are drawn whole, edge to edge: only the strips above and
                                                     * below them are cleared (the menu, SEQ and SONG pages clear their
                                                     * own ground when drawn whole) */
        lcd_fill(0, BAR_H, 240, ENV_Y0 - BAR_H, C_BG);
        lcd_fill(0, ENV_Y0 + ENV_ROWS * ENV_ROW_H, 240, 240u - ENV_Y0 - ENV_ROWS * ENV_ROW_H, C_BG);
    }
    view_draw(1);
}

/* HOME tapped: one step back along the trail (the device page in focus then, if it moved); nothing when the trail is empty */
static void screen_back(void)
{
    if (!trail_n)
        return;
    trail_n--;
    pg_list_btn = trail[trail_n].lbtn;
    pg_list_step = trail[trail_n].lstep;
    pg_list_peek = 0;
    pg_strip_dirty = 1;
    if ((trail[trail_n].page == 0u || trail[trail_n].page == PAGE_ENV)
        && pages_focus(trail[trail_n].dev, trail[trail_n].pg))
        m1_focus_now(pg_cur_dev, pg_cur_page);
    page_show(trail[trail_n].page);
    page_mask();
}

/* HOME tapped (#391, #365, D-243). A device page: its device's first page; a device's first page: the patch's home page
 * (pages_home: the first device that is no frame), drawn as SELECT / ALGO draw a page; the home page itself: nothing. A
 * move between device pages is no step on the trail, and landing on the home page clears it. A dive (the menu, SEQ, SONG,
 * the environment), a Page button's list showing on a device page, and sandbox mode (the page is the editor's): one step
 * back along the trail */
static void home_tap(void)
{
    uint32_t home;
    if (page != 0u || sb_on || pg_list_btn >= 0) {
        if (!trail_n && page == 0u && !sb_on) {     /* (the list's step gone off a full trail: HOME still leaves it) */
            pg_list_btn = -1;
            pg_strip_dirty = 1;
            page_mask();
            ui_dirty = 2;
        }
        screen_back();
        return;
    }
    pages_ensure();
    home = pages_home();
    if (pg_cur_page != 0u ? pages_focus(pg_cur_dev, 0) : pg_cur_dev != home && pages_focus(home, 0)) {
        pages_moved();
        m1_focus_now(pg_cur_dev, pg_cur_page);
        if (!ui_dirty)
            ui_dirty = 1;
    }
    if (pg_cur_dev == home && pg_cur_page == 0u)
        trail_n = 0;
}

/* a button opens screen p: a step on the trail; the same button again (p showing) goes back */
static void page_set(uint32_t p)
{
    if (page == p) {
        screen_back();
        return;
    }
    trail_push();
    page_show(p);
}

/* FX on a device page or the environment (the FX drawer, 1.26.3): the effect the rack has for here (pages_ui.c
 * fx_target: the drawer of the instrument on show, else of the armed one, else the Output drawer) on its first page, a
 * step on the trail; FX again from there goes back. A patch with an FX rack (an effect or a drawer, ui.c fx_rack) shadows
 * its own FX button job, as the master FX bus did; one with none keeps it (a Toggle, a Page button, a Gate with a cable),
 * and FX set to Nothing there, like a drawer with no effect for here, says NO FX IN THE RACK. The SEQ and SONG pages keep
 * FX's jobs there (D-946) */
static uint8_t fx_step;                             /* trail_n just after FX's step on the trail, 0 none */
static int fx_takes(uint32_t b)
{
    return b == 0u && !sb_on && (page == 0u || page == PAGE_ENV)
        && (fx_rack() || (eng_button_kind(0) == ENG_BTN_NOTHING && !panel_btn_job(0)));
}
static int fx_button(uint32_t b, int down)
{
    uint32_t e, d, g;
    if (!fx_takes(b))
        return 0;
    if (!down)
        return 1;
    pages_ensure();
    e = fx_target();
    if (e == UINT32_MAX || (d = pages_dev_of(eng_fx_device(e))) >= pg_ndev) {
        ui_msg(MSG_NO_FX, 1500);
        return 1;
    }
    g = fx_first_page(d, e);
    if (page == 0u && pg_list_btn < 0 && pg_cur_dev == d && pg_cur_page == g) {   /* there already: back, when FX came */
        if (fx_step && fx_step == trail_n)
            screen_back();
        return 1;
    }
    trail_push();
    fx_step = trail_n;
    pg_list_btn = -1;                               /* (a Page button's list leaves, as SELECT leaves it) */
    pg_list_peek = 0;
    pg_strip_dirty = 1;
    pages_focus(d, g);
    m1_focus_now(pg_cur_dev, pg_cur_page);
    if (page != 0u)
        page_show(0);
    else {
        pages_moved();
        leds_panel();
        if (!ui_dirty)
            ui_dirty = 1;
    }
    page_mask();
    return 1;
}

/* ---- Page buttons (#117): a press puts the next page of the button's list on K1..K4 (round the list; the first press
 * a step on the trail, so HOME goes back to where you were); held, its first page shows while it is down. While one of
 * its pages shows the button is engaged (lit, its jack high) and the top bar names it. ALGO steps the list, HOME leaves it
 * (home_tap), SELECT too as it moves the device. */
#define PAGE_HOLD_MS 400u
static int8_t page_held = -1;                       /* the Page button down now, -1 none */
static uint32_t page_t0;                            /* fm1_ms of its press */
static int8_t peek_btn;                             /* what showed before a hold peeked: the list, its step, the focus */
static uint8_t peek_step, peek_dev, peek_pg;

/* the Page buttons' jacks: high while held or while their list shows (the other buttons' bits stay) */
static void page_mask(void)
{
    uint32_t b, mask = eng_buttons_get(), was = mask;
    for (b = 0; b < ENG_PANEL_BUTTONS; b++)
        if (eng_button_kind(b) == ENG_BTN_PAGE) {
            int on = page_held == (int8_t)b || pg_list_btn == (int8_t)b;
            mask = on ? mask | 1u << b : mask & ~(1u << b);
        }
    if (mask != was) {
        eng_buttons(mask);
        leds_panel();
    }
}

/* the list's page in focus (the first while a hold peeks) */
static void list_focus(void)
{
    const uint8_t *l;
    uint32_t n = pg_list_btn >= 0 ? pages_list((uint32_t)pg_list_btn, &l) : 0u, k;
    if (!n)
        return;
    k = pg_list_peek ? 0u : pg_list_step % n;
    if (pages_focus(l[2u * k], l[2u * k + 1u]))
        m1_focus_now(pg_cur_dev, pg_cur_page);
    pg_strip_dirty = 1;
    ui_dirty = 2;
}

/* a hold's peek at a list ends: back to what showed before it */
static void page_peek_end(void)
{
    pg_list_peek = 0;
    pg_list_btn = peek_btn;
    pg_list_step = peek_step;
    if (pages_focus(peek_dev, peek_pg))
        m1_focus_now(pg_cur_dev, pg_cur_page);
    pg_strip_dirty = 1;
    ui_dirty = 2;
}

static void page_button(uint32_t b, int down)
{
    const uint8_t *l;
    uint32_t n = pages_list(b, &l);
    if (down) {
        page_held = (int8_t)b;
        page_t0 = fm1_ms;
        page_mask();
        return;
    }
    if (page_held != (int8_t)b)
        return;
    page_held = -1;
    if (pg_list_peek) {                             /* the hold ends: back to what showed before it */
        page_peek_end();
    } else if (n) {                                 /* a tap: the next page of the list, or into it */
        if (pg_list_btn == (int8_t)b && page == 0u) {
            pg_list_step = (uint8_t)((pg_list_step + 1u) % n);
        } else {
            trail_push();
            pg_list_btn = (int8_t)b;
            pg_list_step = 0;
            if (page != 0u)
                page_show(0);
        }
        list_focus();
    }
    page_mask();
}

/* a Page button held long enough: its first page shows until it is let go (from panel_edges, every pass) */
static void page_hold_poll(void)
{
    const uint8_t *l;
    if (page_held < 0 || pg_list_peek || fm1_ms - page_t0 < PAGE_HOLD_MS || page != 0u || !pages_list((uint32_t)page_held, &l))
        return;
    peek_btn = pg_list_btn;
    peek_step = pg_list_step;
    peek_dev = (uint8_t)pg_cur_dev;
    peek_pg = (uint8_t)pg_cur_page;
    pg_list_btn = page_held;
    pg_list_peek = 1;
    list_focus();
}

/* Another patch became current: proto.c m1_set_current counts every load (PRESET, a program change, a palette switch,
 * the editor's upload, a SLOT_GET borrow and its end, the fallback). A button or key held through the load lets go of
 * what it did in the patch before, and its release does nothing (#1339): a Page button's hold (its jack, its peek of the
 * list; a button the new patch makes a Toggle would keep it for good) and a held step (its tap, its lock view:
 * seq_hold_drop). The trail's steps keep no page list of the patch before. The new patch's pages are read first
 * (pages_ensure: its home page, no list). Every panel input and every draw looks here first */
static uint32_t panel_gen;
/* set by the first load followed, the boot's: it keeps the octave the settings record restored (D-902), the loads after
 * it set the octave back (D-1456) */
static uint8_t panel_booted;
static void panel_patch_follow(void)
{
    uint32_t i;
    if (panel_gen == pages_gen())
        return;
    panel_gen = pages_gen();
    drum_bank = seq_view = 0;                      /* a load: the keys' octave (after the boot's load), drum bank and DX7
                                                     * operator picker start over (the owner, 2026-11-27, D-1456), before
                                                     * the new pages are read; a Live parameter edit is no load (PARAM
                                                     * changes no pages_gen) */
    dx7_op = 0;
    dx7_opname[3] = '1';
    pages_ensure();
    page_held = -1;
    for (i = 0; i < trail_n; i++)
        trail[i].lbtn = -1;
    seq_hold_drop();
    page_mask();
    if (octave && panel_booted) {
        octave = 0;
        leds_octave();
    }
    panel_booted = 1;
}

static void play_toggle(void)                       /* PLAY: the transport (the Main module's run output and clock); a stop
                                                     * ends recording too (#395: PLAY stops everything). A start in step
                                                     * record makes it a live take: REC records (the owner, 2026-11-02,
                                                     * D-804; seq_rec_press ends step record). On the SONG page a start
                                                     * plays from the cursor's entry, with Song Position and Continue (#596) */
{
    int was = eng_transport_running(), run = !was && eng_once_state() != 1, take = run && sr_on;   /* (in play once's count-in:
                                                     * it stops, #632) */
    uint32_t spp = run ? song_play_spp() : 0u;
    if (run || was)                                 /* (asked first: main.c sends it with the render that starts or stops) */
        midi_send_play(!run ? 0xFCu : spp ? 0xFBu : 0xFAu, spp);
    if (spp)
        eng_transport_at(spp * 6u, 0);
    else
        eng_transport(run);
    if (!eng_transport_running() && seq_rec)
        seq_rec_off();
    if (take && eng_transport_running())
        seq_rec_press();
    leds_play();
    ui_dirty = ui_dirty ? ui_dirty : 1;
}


/* SEQ held + PLAY (#632, the owner's rulings of 2026-11-04 and 2026-11-07, D-820): play once. Stopped:
 * one bar is counted in with a click on each beat (the engine's, on the analog output only, D-820), then the pattern or the song
 * plays once and the transport stops by itself (eng_play_once); a whole take into a recorder without touching the
 * transport. Running, or counting in: it stops, as PLAY. Step record ends first (as SEQ ends it, D-808) */
static void play_once_press(void)
{
    if (eng_transport_running() || eng_once_state()) {
        play_toggle();
        return;
    }
    if (!eng_steps_count()) {
        ui_msg(MSG_NO_STEPS, NUDGE_MS);
        return;
    }
    sr_stop();
    eng_play_once();
    play_once_asked++;
    ui_msg(MSG_COUNT_IN " 1", 4000);                /* (panel_status names each beat) */
    leds_play();
    ui_dirty = ui_dirty ? ui_dirty : 1;
}

/* a turn of `clicks` on knob slot `s` (0 the tempo, 1 a step's value, 2..5 K1..K4) is a fast one: KNOB ACCEL on, within
 * 80 ms of the slot's last click and the same way as it. A reversal is always a single step, so a turn right and then
 * left lands on the values between (#340) */
static int knob_fast(uint32_t s, int32_t clicks)
{
    static uint32_t last_ms[6];
    static int8_t last_dir[6];
    int8_t dir = clicks > 0 ? 1 : -1;
    int fast = cfg.accel && fm1_ms - last_ms[s] < 80u && last_dir[s] == dir;
    last_ms[s] = fm1_ms;
    last_dir[s] = dir;
    return fast;
}

/* learn mode (D-939, midi_learn.c learn_mode): a knob turned on a device page or the environment picks its row for MIDI
 * learn, which does not move, also while a drum row waits for a pad. sel_used: SEL went into HOME + SEL, so its release
 * arms and opens nothing */
static uint8_t sel_used;
static void learn_knob(int32_t *st)
{
    uint32_t k;
    if (!learn_keys() || (page != 0u && page != PAGE_ENV) || !(st[2] | st[3] | st[4] | st[5]))
        return;
    for (k = 0; k < 3u && !st[2u + k]; k++)
        ;
    learn_row(k);
    st[2] = st[3] = st[4] = st[5] = 0;
}

/* the tempo changed (PLAY held + PRESET: by `bpm` clicks, relative; the tap tempo, D-1463: to `bpm`): the Main module's,
 * or with TEMPO GLOBAL the global tempo, which Main's shows (D-907), within 20..300 bpm. In sandbox mode (D-232) the
 * editor's, from PRESET's CC (the tap sends the clicks it takes), never the muted patch's own; under MIDI clock nothing,
 * and the bar says so */
static void tempo_change(int32_t bpm, int relative)
{
    int panel = eng_find(T_FM1);
    char m[16], num[8];
    if (sb_on) {
        int32_t c = relative ? bpm : bpm - (int32_t)sb.tempo;
        if (!cfg.midi_out) {                     /* (without MIDI OUT the editor hears nothing) */
            sb_mout_nudge();
            return;
        }
        if (!relative && sb_have && sb.tempo)
            for (int32_t r = c; r; r -= r > 63 ? 63 : r < -63 ? -63 : r)
                midi_send(0xB0u, CC_PRESET, rel_cc(r));
        bpm = sandbox_tempo(c);
        if (!bpm) {
            ui_msg(MSG_SANDBOX_TEMPO, NUDGE_MS);
            return;
        }
    } else if (panel < 0)
        return;
    else if (eng_clock_is_external()) {
        ui_msg(MSG_TEMPO_MIDI_CLOCK, 1000);
        return;
    } else {
        bpm = clampi(relative ? ((eng_get_param((uint32_t)panel, FM1_P_TEMPO) + 32768) >> 16) + bpm : bpm, 20, 300);
        eng_set_param((uint32_t)panel, FM1_P_TEMPO, bpm << 16);
        m1_patch_param((uint32_t)panel, FM1_P_TEMPO, bpm << 16);
    }
    fmt_int(num, bpm);
    put(put(m, MSG_TEMPO), num)[0] = 0;
    ui_msg(m, 1000);
    if (!ui_dirty)
        ui_dirty = 1;
}

/* the tap tempo (D-1463): PLAY held + GLO tapped. The tempo is the average interval of the last 2..4 taps; a tap more than
 * TAP_GAP_MS after the one before starts again (the bar says TAP: TAP AGAIN). PLAY's release then neither starts nor
 * stops, GLO's opens nothing */
#define TAP_GAP_MS 2000u
#define TAP_MAX 4u
static uint32_t tap_ms[TAP_MAX];
static uint8_t tap_n;
static void tap_tempo(void)
{
    uint32_t i, span;
    play_turned = 1;
    if (tap_n && fm1_ms - tap_ms[tap_n - 1u] > TAP_GAP_MS)
        tap_n = 0;
    if (tap_n == TAP_MAX) {
        for (i = 1; i < TAP_MAX; i++)
            tap_ms[i - 1u] = tap_ms[i];
        tap_n--;
    }
    tap_ms[tap_n++] = fm1_ms;
    if (tap_n < 2u) {
        if (!sb_on && eng_clock_is_external())
            ui_msg(MSG_TEMPO_MIDI_CLOCK, 1000);
        else
            ui_msg(MSG_TAP, 1500);
        return;
    }
    span = tap_ms[tap_n - 1u] - tap_ms[0];
    tempo_change((int32_t)((60000u * (tap_n - 1u) + span / 2u) / (span ? span : 1u)), 0);
}
/* the encoders turned: st[0..6] = SELECT, ALGO, K1..K4, PRESET (clicks since the last call; the array is used up) */
static void panel_encoders(int32_t *st)
{
    uint32_t k;
    int panel = eng_find(T_FM1);
    int fine = panel_held >> BTN_HOME & 1u;         /* HOME held + K1..K4: fine turns (#340); HOME's release then goes nowhere */
    panel_patch_follow();
    if (help_on == HELP_QUICK && (st[0] | st[1] | st[2] | st[3] | st[4] | st[5] | st[6]))
        help_close();                               /* the quick start: a knob turned closes it and then does its job (#582,
                                                     * D-247; PLAY held + PRESET the tempo at once) */
    if (help_on) {                                  /* a card shows (help_ui.c, D-245): SELECT scrolls the sheet, ALGO switches
                                                     * its tabs, the rest does nothing; none of it goes out as MIDI (in sandbox
                                                     * mode the editor would act on it) */
        help_knobs_turn(st[0], st[1]);
        return;
    }
    if ((panel_held >> BTN_HOME & 1u) && (st[0] | st[1] | st[2] | st[3] | st[4] | st[5] | st[6]))
        pal_combo();                                /* HOME held + a knob (fine K1..K4, PRESET's patches): the palette's overview
                                                     * goes, the knob does its job (#1196) */
    for (k = 0; k < 7u; k++)                        /* MIDI out: the encoders as they turn, before anything uses them */
        if (ENC_CC[k] && st[k])
            midi_send(0xB0u, ENC_CC[k], rel_cc(st[k]));
    if (sb_on && page == 0u && !cfg.midi_out && (st[0] | st[1] | st[2] | st[3] | st[4] | st[5]))
        sb_mout_nudge();                            /* sandbox mode: SELECT, ALGO and K1..K4 drive the editor only over MIDI out
                                                     * (D-232, D-249) */
    for (k = 0; k < 7u; k++)                        /* a turn while a clear asks: not done (#231, #1178); a knob but PRESET
                                                     * closes the stored patterns' browser (#1202 G8) */
        if (st[k]) {
            seq_clear_cancel();
            seq_all_cancel();
            if (k != 6u)
                seq_br_close();
        }
    learn_knob(st);
    if (page == PAGE_SEQ && seq_held >= 0 && (st[0] | st[1] | st[2] | st[3] | st[4] | st[5] | st[6]))
        seq_held_tap = 0;                           /* any knob turned with a step held: the step used, its release switches
                                                     * nothing (the owner's 1.9.0 device check, 2026-11-03) */
    if (page == PAGE_MENU) {                        /* the menu (#395): ALGO the tab, SELECT the guide's scroll (menu.c); PRESET
                                                     * steps the patches, PLAY held + PRESET the tempo as everywhere (below,
                                                     * #553); a settings tab's K1..K4 go on below, as a device page's */
        int tempo = st[6] && (panel_held >> BTN_PLAY & 1u);
        menu_knobs(st);
        if (st[6] && !tempo)
            patch_turn(st[6]);
        st[0] = st[1] = 0;
        if (!tempo)
            st[6] = 0;
        if (!menu_page() && !tempo)
            return;
    }
    if (st[6] && (panel_held >> BTN_PLAY & 1u)) {   /* PLAY held + PRESET: the tempo, 1 bpm a click (5 turned fast; in sandbox
                                                     * mode the editor adds PRESET's clicks as they went out) */
        play_turned = 1;
        tempo_change(sb_on ? st[6] : st[6] * (knob_fast(0, st[6]) ? 5 : 1), 1);
        return;
    }
    if (st[6] && seq_br_at) {                       /* PRESET in the stored patterns' browser: its cursor (#1202 G8) */
        seq_br_step(st[6]);
        return;
    }
    if (st[6] && (panel_held >> BTN_HOME & 1u)) {   /* HOME held + PRESET (#395): the next patch */
        patch_turn(st[6]);
        return;
    }
    if (page == PAGE_SEQ && st[6] && seq_held >= 0 && !sr_on) {   /* PRESET with a step held: its ratchet (#675) */
        seq_timing(st[6], 0);
        return;
    }
    if ((page == PAGE_SEQ || page == PAGE_SONG) && st[6]) {   /* PRESET on the SEQ / SONG page: the patch's pattern (#375,
                                                     * D-541), as on ENV and a device page it is the page's list */
        seq_pattern_step(st[6]);
        return;
    }
    if (st[6]) {                                    /* PRESET alone (#395): the focused device's presets (#198; a module has
                                                     * none), loaded as it turns; in sandbox mode the editor's Live holds it */
        if (sb_on)
            preset_step(st[6]);
        else if (dev_preset_step(st[6]))
            ui_dirty = ui_dirty ? ui_dirty : 1;   /* (the rows that changed: #229) */
        return;
    }
    if (sb_on && page == 0u) {                      /* sandbox mode: SELECT / ALGO went out as MIDI (the editor's page follows),
                                                     * K1..K4 turn the editor's rows from the positions it sent (sandbox_ui.c);
                                                     * before its first page nothing here moves (the muted patch is never
                                                     * edited, D-232) */
        for (k = 0; k < 4u; k++) {
            int32_t v = sandbox_knob(k, st[2u + k], st[2u + k] ? knob_fast(2u + k, st[2u + k]) : 0);
            if (v >= 0) {
                midi_send(0xB0u, 16u + k, (uint32_t)v);
                if (!ui_dirty)
                    ui_dirty = 1;
            }
        }
        return;
    }
    if (page == PAGE_SONG) {                        /* the SONG page (#375): its knobs, nothing else's */
        song_knobs(st);
        return;
    }
    if (page == PAGE_SEQ) {                         /* the SEQ page: ALGO picks the track; a step held: its chance, SELECT on a
                                                     * drum grid, K3 on the roll (the owner, 2026-10-24: there SELECT moves the row) */
        int roll = seq_module() >= 0 && seq_map() < 0;
        uint32_t k;
        if (st[1] && seq_held >= 0 && !sr_on) {     /* a step held: ALGO pages through the track's device (#524, P-locks) */
            seq_lock_step(st[1]);
            st[1] = 0;
        }
        for (k = 0; k < 4u; k++)                    /* ... and K1..K4 lock that page's rows on the step */
            if (st[2u + k] && seq_held >= 0 && !sr_on && seq_lock_page()) {
                seq_lock_turn(k, st[2u + k], knob_fast(2u + k, st[2u + k]));
                st[2u + k] = 0;
            }
        if ((st[0] || st[1]) && (panel_held >> BTN_SEQ & 1u) && seq_held < 0 && !sr_on) {   /* SEQ held + ALGO / SELECT
                                                     * (D-848): the shown track's pattern / the selected row shifted a step a
                                                     * click; SEQ's release then does nothing */
            seq_held_used = 1;
            if (st[1])
                seq_shift_turn(st[1], 0);
            if (st[0])
                seq_shift_turn(st[0], 1);
            st[0] = st[1] = 0;
        }
        if (st[1] && eng_steps_count())
            seq_select((uint32_t)((seq_trk + (uint32_t)eng_steps_count() * 8u + (uint32_t)st[1]) % (uint32_t)eng_steps_count()));
        st[1] = 0;
        if (st[0] && seq_held >= 0 && !roll) {
            seq_chance(st[0]);
            st[0] = 0;
        }
        if (st[4] && seq_held >= 0 && roll) {
            seq_chance(st[4]);
            st[4] = 0;
        }
        if (st[0] && seq_module() >= 0) {           /* no step held: SELECT moves the row (REC on or off); the roll's view a
                                                     * page of 8 pitches, with SEL held a pitch (D-809; SEL's release then
                                                     * opens no SONG page, as after the pen) */
            int fine = roll && (panel_held >> BTN_SEL & 1u);
            if (fine)
                seq_pen_ms = fm1_ms | 1u;
            seq_row_step(st[0], fine);
            st[0] = 0;
        }
        if ((st[2] || st[3]) && seq_held >= 0) {   /* K1 / K2 with a step held: its note / velocity (not the Main knobs) */
            seq_value(st[2], st[3], knob_fast(1, st[2] ? st[2] : st[3]));
            st[2] = st[3] = 0;
        }
        if (st[5] && seq_held >= 0 && !sr_on) {     /* K4 with a step held (no lock page): its trig condition (#674) */
            seq_cond(st[5]);
            st[5] = 0;
        }
        if (st[5] && sr_on) {                       /* K4 in step record (#532): the cursor, nothing written */
            sr_knob(st[5]);
            st[5] = 0;
        }
        for (k = 0; k < 4u; k++)                    /* K1..K4 with no step held, outside step record (D-1462): the shown
                                                     * track's LEN, RATE, SWING, GATE (HOME held: fine) */
            if (st[2u + k] && seq_held < 0 && !sr_on) {
                seq_track_knob(k, st[2u + k], knob_fast(2u + k, st[2u + k]), fine);
                if (fine)
                    home_turned = 1;
                st[2u + k] = 0;
            }
    }
    if (page == PAGE_ENV) {                         /* the environment: SELECT the row (its first page on K1..K4), ALGO its presets */
        if (st[0] && pages_select(st[0])) {
            m1_focus_now(pg_cur_dev, pg_cur_page);
            ui_dirty = ui_dirty ? ui_dirty : 1;   /* (the old and the new row: #229) */
        }
        if (st[1] && dev_preset_step(st[1]))
            ui_dirty = ui_dirty ? ui_dirty : 1;
        st[0] = st[1] = 0;
    }
    if (page != 0 && !menu_page() && page != PAGE_ENV)
        return;
    if (st[0] && pg_list_btn >= 0 && !pg_list_peek) {   /* SELECT inside a page list: leaves it */
        pg_list_btn = -1;
        pg_strip_dirty = 1;
        page_mask();
    }
    if (st[1] && pg_list_btn >= 0 && !pg_list_peek) {   /* ALGO inside a page list: its steps */
        const uint8_t *l;
        uint32_t n = pages_list((uint32_t)pg_list_btn, &l);
        if (n) {
            pg_list_step = (uint8_t)(((int32_t)pg_list_step + st[1] % (int32_t)n + (int32_t)n) % (int32_t)n);
            list_focus();
        }
        st[1] = 0;
    }
    if (page == 0) {                                /* SELECT: the device, ALGO: its page (the editor follows); the header shows
                                                     * which, the page is drawn in passes (#298) */
        int dev = pages_select(st[0]), pg = pages_page(st[1]);
        if (dev | pg) {
            pages_moved();
            m1_focus_now(pg_cur_dev, pg_cur_page);
            if (!ui_dirty)
                ui_dirty = 1;
        }
    }
    for (k = 0; k < 4u; k++) {                      /* K1..K4: the rows of the page in focus, relative */
        uint32_t mod, par;
        int32_t v, c = st[2u + k], r;
        int fast;
        if (!c)
            continue;
        if (fine)
            home_turned = 1;
        fast = knob_fast(2u + k, c);               /* (once a turn: it keeps the knob's last click) */
        if ((r = seq_lrec_turn(k, c, fast)) != 0) {   /* a device page while REC records: a P-lock on the step playing, not
                                                     * the row's normal value (#519 Q2); SEQ held: erased */
            if (r == 2)
                seq_held_used = 1;
            continue;
        }
        if ((r = pages_turn(k, c, fast, fine, &mod, &par, &v)) < 0)
            continue;
        if (r == 2) {                               /* the menu: an FM-1 setting (pages_turn set it): not the patch's, not the editor's */
            if (!ui_dirty)
                ui_dirty = 1;
            continue;
        }
        if (r == 1) {
            if (poly_row_set(mod, par & 0x7Fu, v))
                continue;                         /* rejected: keep the old value in the editor too */
        } else {
            eng_knob_param(k, mod, par, v);         /* (over 20 ms, #405) */
            m1_patch_param(mod, par, v);
            pages_also(k, v);                       /* (the parameters the row also sets, #357) */
        }
        m1_param_now(mod, par, r == 1 ? v << 16 : v);   /* the editor follows (Live) */
        if (page == PAGE_ENV)
            env_knob_msg(k);
        midi_send(0xB0u, 16u + k, pages_cc(k));
        if (!ui_dirty)
            ui_dirty = 1;
    }
    (void)panel;
}

static uint8_t key_note[27];                     /* the note each held key started, so a release (or an octave change in between) ends the right one */
static uint8_t drum_white_due;                   /* a white key the Drum map gives no note (#582): panel_status says where drums are */
static uint32_t drum_white_ms;                   /* (when it last said so: once in DRUM_WHITE_MS) */
#define DRUM_WHITE_MS 8000u
static uint8_t key_eng[27];                      /* the note it played in the engine: key_note, a Drum map row's (eng_keys_drummap), */
#define KEY_SILENT 0xFFu                         /* or none (a white key on a Drum map) */
static uint32_t key_sounding;                    /* bit n: key n started a note (not a key pressed on the SEQ page) */
static uint8_t key_chord_track[10];              /* by button (chord_button_of): only Side buttons can own a recording track */
static uint32_t key_chord;                       /* bit n: key n went down as a Harmonizer's chord button or inversion key (#598, #1311) */
static int8_t chord_due = -1;                    /* a chord button moved: panel_status names the chord of this Harmonizer */
#define CHORD_KEYS 7u                            /* the seven lowest keys, F3..B3 at OCT 0: the Side layout's buttons */
#define INV_KEY0 24u                             /* the three highest keys, F5..G5 at OCT 0: the inversion keys (#1311) */
/* the button key n is to Harmonizer h (0..6 a chord button, 7..9 an inversion key while its INVKEYS row is on), -1 none:
 * engine.c harm_button_of for the FM-1's keys, whatever the octave */
static int chord_button_of(uint32_t n, int h)
{
    if (h < 0)
        return -1;
    if (n < CHORD_KEYS)
        return (int)n;
    return n >= INV_KEY0 && eng_get_param((uint32_t)h, HARM_P_INVKEYS) >= ENG_ONE / 2 ? (int)(n - INV_KEY0 + CHORD_KEYS) : -1;
}
static uint8_t rec_hinted;                       /* REC held alone a moment: the bar named the tracks' black keys (#582) */
static uint32_t rec_down_ms;                     /* fm1_ms of REC's press */
static uint8_t rec_held_used;                    /* REC is held and a black key armed a track: its release does not record */
/* the keys as the panel last took them (bit n: key n down) */
static uint32_t keys_now;
/* every key edge the panel takes goes to the editor (#549: KEYS_NOW, main.c), so its copy of the panel logic takes the
 * same keys; a build without the hook (the FM-1 tab's copy, the host tests) reports nothing */
#ifdef M1_KEYS_NOW
static void m1_keys_now(uint32_t n, int down);
#else
#define m1_keys_now(n, down) ((void)0)
#endif
/* one key edge (key n pressed or let go), shifted by the octave, -> the engine, the SEQ page. quick: from inside a redraw
 * (panel_draw's yield, #230), where nothing may draw: a REC / SEQ held + black key (an arm, a mute: a message, a row
 * redrawn) is then not taken (0, nothing done) and waits for the loop's pass. All else here only changes state and asks
 * for a redraw (ui_dirty; a header_draw waits for the end of the redraw: ui_yielding). An edge that changes nothing is
 * taken. */
static int panel_key(uint32_t n, int down, int quick)
{
    panel_patch_follow();
    (void)sr_guard();
    uint32_t bit = 1u << n;
    if (n >= 27u || !(keys_now & bit) == !down)
        return 1;
    if (quick && down && !sb_on && !help_on && ((seq_black(n) >= 0 && (panel_held & (1u << BTN_REC | 1u << BTN_SEQ | 1u << BTN_HOME)))
                                                || (seq_white(n) >= 0 && (panel_held >> BTN_SEQ & 1u))))
        return 0;
    keys_now ^= bit;
    m1_keys_now(n, down);
    if (down) {                                     /* a key while a clear asks: not done (#231, #1178); the stored patterns'
                                                     * browser closes (#1202 G8) */
        seq_clear_cancel();
        seq_all_cancel();
        seq_br_close();
    }
    if (down && sb_on && !cfg.midi_out && !help_on && !(panel_held >> BTN_HOME & 1u))
        sb_mout_due = 1;                            /* (sandbox mode: the note reaches nothing; panel_status nudges, D-228) */
    eng_midi_channel(cfg.ch);
    if (down && !sb_on && !help_on && (panel_held >> BTN_REC & 1u) && seq_black(n) >= 0) {   /* REC held + a black key: arm (#139) */
        seq_arm_key(n);
        rec_held_used = 1;
        return 1;
    }
    if (down && !sb_on && !help_on && (panel_held >> BTN_SEQ & 1u) && seq_black(n) >= 0) {   /* SEQ held + a black key: a mute */
        seq_mute_key(n);
        seq_held_used = 1;
        return 1;
    }
    if (down && !sb_on && !help_on && (panel_held >> BTN_SEQ & 1u) && seq_white(n) >= 0) {   /* SEQ held + a white key: a solo
                                                     * (D-849) */
        seq_solo_key(n);
        seq_held_used = 1;
        return 1;
    }
    if (down && !sb_on && !help_on && page == PAGE_SEQ && (panel_held >> BTN_REC & 1u) && !(panel_held >> BTN_SEQ & 1u)
        && seq_white(n) >= 0) {                     /* REC held + a white key on the SEQ page: step record from that step
                                                     * (D-804); the key writes and sounds nothing, REC's release does nothing */
        sr_rec_white(n);
        rec_held_used = 1;
        return 1;
    }
    if (down && !help_on && (panel_held >> BTN_HOME & 1u)) {   /* HOME held + a key (#1196): taken, nothing sounds or goes out (every
                                                     * key, C2; sandbox mode too); black keys 1..8 are the palette's: a tap
                                                     * switches, a 1 s hold saves (pal_ui.c, from panel_status); HOME's release
                                                     * then goes nowhere. A key already down as HOME went down plays on */
        if (pal_key_down(n))
            home_turned = 1;
        return 1;
    }
    if (!down && pal_key_up(n))                     /* (a key taken so let go: no note to end; the palette key's tap) */
        return 1;
    if (down && (n < CHORD_KEYS || n >= INV_KEY0) && !sb_on
        && chord_button_of(n, sr_on ? eng_steps_harm((uint32_t)seq_module()) : eng_keys_harm()) >= 0) {   /* the keys reach a Harmonizer
                                                     * (#598): its Side layout, the lowest keys its chord buttons whatever the
                                                     * octave (black maj min dim, white sus2 sus4 7 9), and with its INVKEYS row
                                                     * on the three highest its 1st..3rd inversion (#1311); MIDI out sends the
                                                     * button's key around the split (split - 7 + n), so a Harmonizer the FM-1
                                                     * plays into does the same */
        int h = sr_on ? eng_steps_harm((uint32_t)seq_module()) : eng_keys_harm();
        uint32_t b = (uint32_t)chord_button_of(n, h);
        int32_t z = ((eng_get_param((uint32_t)h, HARM_P_SPLIT) + 32768) >> 16) - (int32_t)CHORD_KEYS + (int32_t)n;
        key_eng[n] = (uint8_t)(z < 0 ? 0 : z > 127 ? 127 : z);
        key_chord |= bit;
        key_sounding |= bit;
        key_chord_track[b] = sr_on ? (uint8_t)(seq_module() + 1) : 0;
        if (key_chord_track[b]) eng_steps_chord_button(key_chord_track[b] - 1u, b, 1);
        else eng_chord_button(b, 1);
        midi_send(0x90u, key_eng[n], 100u);
        chord_due = (int8_t)h;
        return 1;
    }
    if (!down && (key_chord & bit)) {
        uint32_t b = n < CHORD_KEYS ? n : n - INV_KEY0 + CHORD_KEYS;
        key_chord &= ~bit;
        key_sounding &= ~bit;
        if (key_chord_track[b]) eng_steps_chord_button(key_chord_track[b] - 1u, b, 0);
        else eng_chord_button(b, 0);
        midi_send(0x80u, key_eng[n], 0u);
        key_chord_track[b] = 0;
        chord_due = (int8_t)eng_keys_harm();
        return 1;
    }
    if (!(key_sounding & bit) && ((page == PAGE_SEQ && !seq_play_keys() && !help_on) || !down)) {   /* the SEQ page: steps and tracks
                                                     * (under a card the keys play: D-245) */
        if (page == PAGE_SEQ && !seq_play_keys())
            seq_key(n, down);
        else
            seq_thru_up(n);                         /* (a black key held on a drum track's page, let go elsewhere: #368) */
        return 1;
    }

    if (down) {
        int32_t note = 53 + (int32_t)n + 12 * octave;
        /* into an armed track at the default velocity (FX held on its keyboard, a live take: the accent's), so a take
         * records what a step entered would be; else at full velocity as always */
        uint32_t vel = eng_armed() < 0 ? 127u : seq_play_keys() && (panel_held >> BTN_ACC & 1u) && !seq_fill ? ACCENT_VEL : STEP_VEL;
        int map = seq_play_keys() || sb_on ? -1 : eng_keys_drummap(), b = seq_black(n);   /* (sandbox mode: the plain notes) */
        if (seq_play_keys() && (panel_held >> BTN_SEL & 1u)) {
            seq_pen_ms = fm1_ms | 1u;
            seq_roll_show(clampi(note, 0, 127), 0);
            ui_dirty = ui_dirty ? ui_dirty : 1;
        }
        key_note[n] = (uint8_t)(note < 0 ? 0 : note > 127 ? 127 : note);
        /* the keys reach a Drum map (the owner, 2026-10-23; banks 2026-11-19, 11 keys 2026-11-27, D-520): black keys 1..11
         * play 11 rows from the keys' bank of the rows of every Drum map they reach, at any octave, the white keys nothing, or
         * their own note when the first map repeats its rows (#184: the repeat picks the row); MIDI out sends what plays:
         * the row's note, the key's own, nothing for a silent key, so a recording played back into a Drum map hits the same
         * rows */
        if (map < 0) {
            key_eng[n] = key_note[n];
            if (learn_keys())                       /* (learn mode: a key learns a pad only on a kit, #1067) */
                ui_msg(MSG_PAD_KIT, 1500);
        } else {
            uint8_t rm[ENG_DRUM_LIST], rr[ENG_DRUM_LIST];
            uint32_t rn = eng_keys_rows(rm, rr);
            int i = drum_key_row(rn, b);
            key_eng[n] = i >= 0 ? (uint8_t)eng_drummap_note(rm[i], rr[i])
                : eng_drummap_repeat((uint32_t)map) ? key_note[n] : KEY_SILENT;
            if (i >= 0 && learn_keys())
                pad_pick((uint32_t)i);              /* (learn mode: the drum key's row waits for a pad, the global pad map) */
        }
        key_sounding |= bit;
        if (key_eng[n] == KEY_SILENT && map >= 0)
            drum_white_due = 1;                     /* (a key handler: state only, the bar is the loop's, D-228) */
        eng_harm_zone(0);                           /* (the panel's keys are roots for a Harmonizer, under its split too: the
                                                     * chord buttons are the keys above) */
        if (key_eng[n] != KEY_SILENT)
            eng_note_on(key_eng[n], vel == 127u ? ENG_ONE : (int32_t)((vel << 16) / 127u), cfg.ch ? cfg.ch : 1u);   /* the panel plays on the device's channel */
        eng_harm_zone(1);
        if (key_eng[n] != KEY_SILENT)
            midi_send(0x90u, key_eng[n], seq_play_keys() ? vel : 100u);
        if (seq_play_keys())
            seq_kbd_key(n, 1);
    } else {
        key_sounding &= ~bit;
        eng_harm_zone(0);
        if (key_eng[n] != KEY_SILENT)
            eng_note_off(key_eng[n], cfg.ch ? cfg.ch : 1u);
        eng_harm_zone(1);
        if (key_eng[n] != KEY_SILENT)
            midi_send(0x80u, key_eng[n], 0u);
        seq_kbd_key(n, 0);
    }
    return 1;
}

/* the 27 keys now held (bit 0 = F3 = MIDI 53): each one that changed, from key 0 up */
static void panel_keys(uint32_t now)
{
    uint32_t n;
    for (n = 0; n < 27u; n++)
        if ((now ^ keys_now) >> n & 1u)
            (void)panel_key(n, (int)(now >> n & 1u), 0);
}

/* the latched key edges (the HAL's queue, main.c keys_poll; #230) through panel_key in order, while it takes them: peek
 * gives the oldest (key | 0x80 pressed, -1 none), pop takes it. So a press and its release within one pass both count. */
static void panel_key_queue(int (*peek)(void), void (*pop)(void), int quick)
{
    int e;
    while ((e = peek()) >= 0 && panel_key((uint32_t)e & 31u, e >> 7 & 1, quick))
        pop();
}

/* fm1_ms of SEL's press (its release on the SEQ page: the SONG page unless a key was the pen since) */
static uint32_t sel_down_ms;

/* ENV held and SAVE pressed meanwhile: its release opens nothing */
static uint8_t env_held_used;

/* SEL (#197; arming: #395). A device page: arms its device, the others disarmed, or takes it out when armed; an
 * environment row: its device into the armed set or out of it (a layer); a device that takes no keys: the armed set as
 * it was, NOTHING HERE TAKES KEYS. An effect's device page (in an FX drawer, or on the canvas taking no keys,
 * fx_sel_effect): the effect on or off instead (D-947, its Toggles follow and the running patch keeps their state as a
 * press would). On the SONG page: back */
static void sel_open(void)
{
    uint32_t e;
    pages_ensure();
    if (page == PAGE_ENV) {
        dev_arm(1);
        ui_dirty = ui_dirty ? ui_dirty : 1;          /* (its row) */
    } else if (page == PAGE_SONG) {
        screen_back();
    } else if (page == 0 && (e = fx_sel_effect()) != UINT32_MAX) {
        const uint8_t *pn = m1_panel();
        uint32_t tog = pn ? ((uint32_t)pn[0] | (uint32_t)pn[1] << 8) & ~FIXED_BTNS : 0u, was = eng_buttons_get();
        fx_sel_switch(e);
        if ((eng_buttons_get() ^ was) & tog)
            m1_panel_on(eng_buttons_get() & tog);
        leds_panel();
        ui_dirty = ui_dirty ? ui_dirty : 1;          /* (the footer) */
    } else if (page == 0) {
        dev_arm(0);
        ui_dirty = ui_dirty ? ui_dirty : 1;          /* (the footer) */
    }
}

/* ENV held + SAVE (#194): the focused device's values as its preset */
static void preset_store_focused(void)
{
    dp_store(pg_cur_dev);
    if (page == PAGE_ENV)
        ui_dirty = 2;
}

/* OCT- and OCT+ act when let go (D-245): a release changes the octave or the step page only if the other OCT was not
 * pressed while it was held; both down opens the controls sheet. The bits (matrix ids 0, 1) of the OCTs whose release
 * does nothing */
#define OCT_BTNS ((1u << BTN_OCT_DOWN) | (1u << BTN_OCT_UP))
static uint8_t oct_used;
/* the buttons whose press went out as MIDI: their release goes too (while a card shows most presses do not) */
static uint32_t midi_btn_sent;

/* OCT- / OCT+ (d -1 / +1) picking the drum bank (D-520, D-521), clamped at the first and the last bank: on a device page
 * and the environment the keys' (black keys 1..11 the next or previous 11 rows from 8 on), on the SEQ page (SEL held) the
 * grid's 8 rows and the keys' bank with it, the selected row staying within the bank; a nudge names the rows and the first
 * of them ("ROWS 9-16: MID TOM CRASH..", D-249: 26 characters at most) */
#define DRUM_BANK_MSG 26u
static void drum_bank_step(int32_t d)
{
    uint8_t map[ENG_DRUM_LIST], row[ENG_DRUM_LIST];
    uint32_t n = drum_rows_now(map, row), i = 0, end;
    char m[40], name[16], *q;
    if (!drum_shown(n, &i))
        return;
    drum_bank = seq_view = (uint8_t)clampi((int32_t)(page == PAGE_SEQ ? seq_view_in(n) : drum_bank_in(n)) + d, 0,
        (int32_t)((n - 1u) / ENG_DRUM_ROWS));
    if (page == PAGE_SEQ)                           /* (drum_rows_now loaded the grid's rows: seq_map) */
        seq_row = (uint8_t)clampi(seq_row, 0, (int32_t)seq_bank_rows() - 1);
    ui_dirty = ui_dirty ? ui_dirty : 1;             /* (the footer; the SEQ page's names and cells, the keys' lights) */
    (void)drum_bank_label(m);
    q = m + str_len(m);
    *q++ = ':';
    for (end = drum_shown(n, &i); i < end; i++) {
        drum_row_name(map, row, i, name);
        if ((uint32_t)(q - m) + 1u + str_len(name) + (i + 1u < end ? 2u : 0u) > DRUM_BANK_MSG) {
            q = put(q, "..");
            break;
        }
        *q++ = ' ';
        q = put(q, name);
    }
    *q = 0;
    ui_msg(m, NUDGE_MS);
}

/* a button let go while a card shows: nothing it does on a release, but what it holds ends (a Gate's jack, a Page
 * button's hold, GLO's 2 s hold), and the flags its next press would clear are cleared */
static void panel_release_quiet(uint32_t rel)
{
    uint32_t b;
    for (b = 0; b < ENG_PANEL_BUTTONS; b++) {
        if (!(rel >> PANEL_BTN_ID[b] & 1u))
            continue;
        if (eng_button_kind(b) == ENG_BTN_PAGE && !(FIXED_BTNS >> b & 1u)) {
            if (page_held == (int8_t)b) {
                page_held = -1;
                if (pg_list_peek)
                    page_peek_end();
                page_mask();
            }
            continue;
        }
        if (b == BTN_GLO_IDX)
            glo_t0 = 0;
        panel_button_set(b, 0);                     /* (a held one's jack goes low; a switched one stays) */
    }
    if (rel & (1u << BTN_SEQ))
        seq_held_used = 0;
    if (rel & (1u << BTN_REC))
        rec_held_used = 0;
    if ((rel >> BTN_ACC & 1u) && seq_fill) {        /* (FILL let go under a card, #674) */
        seq_fill = 0;
        eng_fill(0);
    }
}

/* the buttons while a card shows (help_ui.c; pair: OCT- + OCT+ just went down together). The sheet: HOME closes it. The
 * quick start: HOME closes it, HOME + SAVE closes it and turns it off for good (stored at once, D-247), OCT- + OCT+ opens
 * the sheet in its place; any other button closes it and then does its job (panel_edges, #582). On the sheet PLAY starts
 * and stops; every other button does nothing */
static void help_edges(uint32_t p, uint32_t rel, int pair)
{
    if (pair)
        help_open(HELP_SHEET);
    if (p & (1u << BTN_HOME))
        home_turned = 0;
    if (p & (1u << BTN_PLAY))
        play_turned = 0;
    if ((rel & (1u << BTN_PLAY)) && !play_turned)
        play_toggle();
    if (help_on == HELP_QUICK && (p & (1u << BTN_SAVE)) && (panel_held >> BTN_HOME & 1u)) {
        cfg.quick = 0;
        settings_store();
        help_msg = MSG_QUICK_START_OFF;             /* (in the header as the card goes) */
        help_msg_ms = 2500;
        help_close();
        home_turned = 1;                            /* (HOME's release then does nothing) */
    } else if ((rel & (1u << BTN_HOME)) && !home_turned) {
        help_close();
        home_turned = 1;
    }
    panel_release_quiet(rel & ~(1u << BTN_HOME));
}

/* HOME + OCT- + OCT+ held 2 s, on any page (#631, D-925): GLO > SYSTEM > 3.5MM OUT on / off, and a toast says which.
 * Three buttons for 2 s, so it is not hit by chance. With HOME down first the OCT pair does not open the controls sheet
 * (panel_edges); with a card open (the pair first) the card closes as it turns over. HOME's release then goes nowhere,
 * and the OCTs' do nothing (oct_used). Returns rel without HOME's release when that is the case */
#define OUT_BTNS (OCT_BTNS | 1u << BTN_HOME)
#define OUT_HOLD_MS 2000u
static uint32_t out_t0;                             /* fm1_ms | 1 as the three were all down (bit 1: turned over); 0: not all down */
static uint8_t out_home;                            /* the three were all down since HOME's press */
static uint32_t out_combo(uint32_t p, uint32_t rel)
{
    if (p & (1u << BTN_HOME))
        out_home = 0;
    if ((panel_held & OUT_BTNS) != OUT_BTNS) {
        out_t0 = 0;
    } else if (!out_t0) {
        out_t0 = (fm1_ms | 1u) & ~2u;
        out_home = 1;
    } else if (!(out_t0 & 2u) && fm1_ms - (out_t0 & ~3u) >= OUT_HOLD_MS) {
        const char *m;
        out_t0 |= 2u;
        out_off = (uint8_t)!out_off;
        m = out_off ? MSG_OUT35_OFF : MSG_OUT35_ON;
        if (help_on) {                              /* (the toast in the bar once the card has gone) */
            help_msg = m;
            help_msg_ms = 2000;
            help_close();
        } else {
            ui_msg(m, 2000);
        }
        ui_dirty = ui_dirty ? ui_dirty : 1;         /* (the footer's mark) */
    }
    if (out_home && (rel & (1u << BTN_HOME))) {
        out_home = 0;
        rel &= ~(1u << BTN_HOME);
    }
    return rel;
}

/* buttons pressed (p) and let go (rel) since the last call, matrix ids as bits; call it often, also with no edges: a
 * GLO held in the menu does its armed row after 2 s, HOME + OCT- + OCT+ turns 3.5MM OUT over after 2 s */
static void panel_edges(uint32_t p, uint32_t rel)
{
    uint32_t oct_rel;
    int pair = 0;
    panel_patch_follow();
    if (p & OCT_BTNS) {                             /* an OCT down while the other is (or both at once): the pair (D-245) */
        if ((panel_held & OCT_BTNS) == OCT_BTNS) {
            oct_used = (uint8_t)OCT_BTNS;
            pair = !(panel_held >> BTN_HOME & 1u);  /* (HOME held: 3.5MM OUT's hold instead, out_combo) */
        } else
            oct_used &= (uint8_t)~(p & OCT_BTNS);
    }
    oct_rel = rel & OCT_BTNS & ~(uint32_t)oct_used;
    if (help_on == HELP_QUICK && !pair && (p & ~(OCT_BTNS | 1u << BTN_HOME | 1u << BTN_SAVE))) {
        help_close();                               /* the quick start: a button other than HOME, SAVE and the OCT pair closes
                                                     * it and then does its job (#582, D-247) */
        oct_rel = 0;                                /* (an OCT let go in the same pass was the card's) */
    }
    {                                               /* MIDI out: every button, raw, before anything uses it. While a card shows
                                                     * only OCT, PLAY and the sheet's HOME (a mirror of the panel runs the same
                                                     * rules), and a release only if its press went out */
        uint32_t id, out = help_on || pair ? OCT_BTNS | 1u << BTN_PLAY | (help_on == HELP_QUICK ? 0u : 1u << BTN_HOME) : ~0u;
        uint32_t po = p & out, ro = help_on || pair ? rel & midi_btn_sent : rel;
        for (id = 0; (po | ro) >> id && id < 14u; id++) {
            if (po >> id & 1u)
                midi_send(0xB0u, BTN_CC[id], 127u);
            if (ro >> id & 1u)
                midi_send(0xB0u, BTN_CC[id], 0u);
        }
        midi_btn_sent = (midi_btn_sent | po) & ~rel;
    }
    if (p & (1u << BTN_HOME))                       /* the palette's overview (#1196, pal_ui.c): HOME held alone shows it; the
                                                     * first edge of another button while HOME is held closes it (that combo
                                                     * does its own job), and HOME's release */
        pal_home_down();
    if ((p & ~(1u << BTN_HOME)) && (panel_held >> BTN_HOME & 1u))
        pal_combo();
    if (rel & (1u << BTN_HOME))
        pal_home_up();
    rel = out_combo(p, rel);
    if (help_on || pair) {                          /* a card shows, or the pair opens the sheet */
        help_edges(p, rel, pair);
        return;
    }
    if (sb_on) {                                    /* sandbox mode: the buttons went out as MIDI for the editor's patch; here only
                                                     * the FM-1's own (OCT, HOME, PLAY, GLO) and the menu's. SAVE, REC, SEQ, ENV
                                                     * and SEL: a nudge, from the menu too, where SAVE keeps its job (D-249);
                                                     * the SEQ, environment and SONG pages do not open (D-232) */
        uint32_t own = page == PAGE_MENU ? ~(SB_NUDGE_BTNS & ~(1u << BTN_SAVE)) : SB_OWN_BTNS;
        if (p & SB_NUDGE_BTNS & ~own)
            sb_nudge(p & SB_NUDGE_BTNS & ~own);
        p &= own;
        rel &= own;
    }
    if ((p >> BTN_ACC & 1u) && (panel_held >> BTN_SEQ & 1u) && !sb_on) {   /* SEQ held + FX (#674, D-830): FILL while FX is
                                                     * held; neither SEQ's release nor FX's does its own, and FX is no accent */
        seq_held_used = 1;
        seq_fill = 1;
        eng_fill(1);
        ui_msg("FILL", 600);
    }
    if (seq_fill) {
        p &= ~(1u << BTN_ACC);
        if (rel >> BTN_ACC & 1u) {
            seq_fill = 0;
            eng_fill(0);
            rel &= ~(1u << BTN_ACC);
        }
    }
    if ((p & ~(1u << BTN_REC)) || (rel & (1u << BTN_SEQ)))   /* the track's clear asks: another button, or SEQ let go, */
        seq_clear_cancel();                                   /* and it is not cleared (#231) */
    if ((p & ~(1u << BTN_HOME)) || (rel & (1u << BTN_SEQ)))   /* ... and clear all's (#1178): HOME again confirms it */
        seq_all_cancel();
    if (seq_br_at && p) {                           /* the stored patterns' browser (#1202 G8, seq_ui.c seq_br_open): SEL loads
                                                     * the cursor's entry, HOME closes it, neither then doing its own job (nor
                                                     * its release); any other button closes it and does its own */
        if (p & (1u << BTN_SEL)) {
            seq_br_load();
            sel_used = 1;
            seq_pen_ms = fm1_ms | 1u;
            p &= ~(1u << BTN_SEL);
        } else if (p & (1u << BTN_HOME)) {
            seq_br_close();
            home_turned = 1;
            p &= ~(1u << BTN_HOME);
        } else {
            seq_br_close();
        }
    }
    if ((page == PAGE_SEQ || page == PAGE_SONG) && (p & (1u << BTN_REC)) && (panel_held >> BTN_SEQ & 1u)) {   /* SEQ held + REC:
                                                     * clear the track (the SONG page: delete the entry), asked first (#231);
                                                     * neither SEQ's nor REC's release does its own */
        seq_held_used = rec_held_used = 1;
        p &= ~(1u << BTN_REC);
        if (page == PAGE_SONG)
            song_del_press();
        else
            seq_clear_press();
    }
    if (page == PAGE_SEQ && (p & OCT_BTNS) && (panel_held >> BTN_SEQ & 1u)) {   /* SEQ held + OCT+ (D-838) / OCT- (D-841):
                                                     * the selected pattern of every track doubled / halved, on the press;
                                                     * neither SEQ's nor the OCT's release does its own job (no step page,
                                                     * no octave) */
        seq_held_used = 1;
        oct_used |= (uint8_t)(p & OCT_BTNS);
        if (p >> BTN_OCT_UP & 1u)
            seq_resize_press(0);
        if (p >> BTN_OCT_DOWN & 1u)
            seq_resize_press(1);
    }
    if (page == PAGE_MENU)                          /* the menu: OCT- / OCT+ do nothing there (#395) */
        oct_rel = 0;
    if (oct_rel && (drum_bank_oct() || (page == PAGE_SEQ && (panel_held >> BTN_SEL & 1u) && seq_map() >= 0 && seq_rl_n > ENG_DRUM_ROWS))) {
        if (page == PAGE_SEQ)                       /* OCT on a device page or the environment while the keys reach more
                                                     * than 11 drum rows, SEL held + OCT on a drum grid of more than 8: the
                                                     * bank (D-520, D-521); SEL's
                                                     * release then does not open the SONG page */
            seq_pen_ms = fm1_ms | 1u;
        drum_bank_step((int32_t)(oct_rel >> BTN_OCT_UP & 1u) - (int32_t)(oct_rel >> BTN_OCT_DOWN & 1u));
        oct_rel = 0;
    }
    if (page == PAGE_SEQ && sr_on && seq_map() < 0 && (p >> BTN_ACC & 1u) && (panel_held >> BTN_SEL & 1u))
        sr_preview_toggle();
    if (page == PAGE_SEQ && seq_map() >= 0 && !sr_on && (((p >> BTN_LFO & 1u) && (panel_held >> BTN_ACC & 1u))
                                       || ((p >> BTN_ACC & 1u) && (panel_held >> BTN_LFO & 1u))))
        seq_row_drone();                            /* LFO + FX, outside step record: the selected row a drone (#384, D-819) */
    if (page == PAGE_SEQ && seq_play_keys()) {            /* the piano keyboard: OCT changes octave; FX and LFO belong to this page */
        p &= ~((1u << BTN_ACC) | (1u << BTN_LFO));
    } else if (page == PAGE_SEQ) {                  /* the SEQ page: OCT- / OCT+ page through a long track (the roll with FX held:
                                                     * the keys' octave, the pen's), FX the accent key, LFO the tie (#368:
                                                     * a drum track's too). In step record (#532) LFO is the rest / tie and
                                                     * OCT- / OCT+ the keys' octave (the view follows the cursor, D-806) */
        int roll = seq_module() >= 0 && seq_map() < 0;
        if (sr_on && (p & (1u << BTN_LFO)))
            sr_lfo();
        if (!sr_on && seq_held >= 0 && oct_rel) {   /* OCT- / OCT+ with a step held: its micro timing (#677) */
            seq_timing(0, (int32_t)(oct_rel >> BTN_OCT_UP & 1u) - (int32_t)(oct_rel >> BTN_OCT_DOWN & 1u));
            oct_rel = 0;
        }
        if (oct_rel && seq_row_offset((int32_t)(oct_rel >> BTN_OCT_UP & 1u) - (int32_t)(oct_rel >> BTN_OCT_DOWN & 1u)))
            oct_rel = 0;                            /* (a drum row's black key held: that row's offset, D-844) */
        if (!sr_on && (!roll || !(panel_held >> BTN_ACC & 1u))) {
            if (oct_rel && seq_module() >= 0 && seq_len(seq_module()) <= 16)
                ui_msg(MSG_ALL_STEPS_SHOWN, NUDGE_MS);   /* (one page of steps: nothing to page to, D-249) */
            else if (oct_rel & (1u << BTN_OCT_DOWN))
                seq_page_step(-1);
            if (oct_rel & (1u << BTN_OCT_UP))
                seq_page_step(1);
            oct_rel = 0;
        }
        p &= ~((1u << BTN_ACC) | (1u << BTN_LFO));
    }
    /* SEQ and REC act on release, unless a black key muted / armed a track meanwhile; the flag is cleared at the release,
     * not the press: panel_keys runs first in a pass, so a key that lands in the same pass as the press has set it (#179) */
    if ((rel & (1u << BTN_SEQ)) && !seq_held_used && page == PAGE_SONG)
        screen_back();                              /* SEQ on the SONG page: back to the SEQ page */
    else if ((rel & (1u << BTN_SEQ)) && !seq_held_used && page == PAGE_SEQ && sr_on)
        sr_stop();                                  /* SEQ in step record: it ends, the page stays (#532, D-808) */
    else if ((rel & (1u << BTN_SEQ)) && !seq_held_used) {
        if (page == 0 && pages_focus_track() >= 0)  /* from a Steps track's device page: that track's steps (#196) */
            seq_select((uint32_t)pages_focus_track());
        page_set(PAGE_SEQ);
    }
    if (p & (1u << BTN_SEL)) {
        sel_down_ms = fm1_ms;
        sel_used = 0;
    }
    if ((p & (1u << BTN_SEL)) && page == PAGE_SEQ && (panel_held >> BTN_SEQ & 1u)) {   /* SEQ held + SEL (#1202 G8): the
                                                     * stored patterns' browser; SEL's release does not open the SONG page,
                                                     * SEQ's does nothing */
        seq_held_used = 1;
        sel_used = 1;
        seq_pen_ms = fm1_ms | 1u;
        seq_br_open();
    }
    if ((rel & (1u << BTN_SEL)) && page == PAGE_SEQ) {   /* SEL tapped on the SEQ page (no key as the pen since its press,
                                                     * a key in the same pass counting): the SONG page (#375, D-541) */
        if (!(seq_pen_ms && (int32_t)((seq_pen_ms & ~1u) - (sel_down_ms & ~1u)) >= 0) && eng_steps_count()) {
            song_prep();
            page_set(PAGE_SONG);
        }
    } else if ((rel & (1u << BTN_SEL)) && !sel_used)   /* SEL (#197, fixed): one level deeper (not after SEL + a knob) */
        sel_open();
    if (p & (1u << BTN_ENV))                        /* ENV (#197, fixed): the environment, on its release (held + SAVE: a preset) */
        env_held_used = 0;
    if ((rel & (1u << BTN_ENV)) && !env_held_used) {   /* (from the menu too: the environment, D-249) */
        if (page != PAGE_ENV)
            env_open();
        page_set(PAGE_ENV);                         /* (again: back) */
    }
    if (rel & (1u << BTN_SEQ))
        seq_held_used = 0;
    if ((rel & (1u << BTN_REC)) && !rec_held_used && page == PAGE_SEQ)
        sr_rec_tap();                               /* REC on the SEQ page: stopped, step record on / off; running, as below
                                                     * (the owner, 2026-11-02: D-548, D-804) */
    else if ((rel & (1u << BTN_REC)) && !rec_held_used) {   /* REC (#395): the same on every other page, the page stays.
                                                     * Stopped: the transport starts (as PLAY) and it records; running: it
                                                     * records; recording: it ends, the transport goes on */
        if (!seq_rec && !eng_transport_running())
            play_toggle();
        seq_rec_press();
    }
    if (rel & (1u << BTN_REC))
        rec_held_used = 0;
    if (p & (1u << BTN_REC)) {
        rec_hinted = 0;
        rec_down_ms = fm1_ms;
    }
    if (oct_rel & (1u << BTN_OCT_DOWN))             /* (on release: D-245) */
        octave = octave > -3 ? octave - 1 : octave;
    if (oct_rel & (1u << BTN_OCT_UP))
        octave = octave < 3 ? octave + 1 : octave;
    if (oct_rel) {
        leds_octave();
        ui_dirty = ui_dirty ? ui_dirty : 1;         /* (the footer's octave) */
        {
            char m[12], num[8], *q = m;
            q = put(q, MSG_OCTAVE);
            if (octave > 0)
                *q++ = '+';
            fmt_int(num, octave);
            put(q, num)[0] = 0;                 /* (put does not end the text) */
            ui_msg(m, 1000);
        }
    }
    if ((p & (1u << BTN_SAVE)) && (panel_held >> BTN_ENV & 1u)) {   /* ENV held + SAVE: the focused device's preset (#194) */
        env_held_used = 1;
        p &= ~(1u << BTN_SAVE);
        preset_store_focused();
    }
    if ((p & (1u << BTN_SAVE)) && page == PAGE_SEQ && (panel_held >> BTN_SEQ & 1u)) {   /* SEQ held + SAVE (#1177): the
                                                     * pattern copied to the next empty number; SEQ's release does nothing */
        p &= ~(1u << BTN_SAVE);
        seq_held_used = 1;
        seq_copy_press();
    }
    if ((p & (1u << BTN_SAVE)) && page == PAGE_SEQ && !sr_on && pt_on && (panel_held >> BTN_ACC & 1u)) {
        p &= ~(1u << BTN_SAVE);                     /* FX held + SAVE on the SEQ page: the pattern kept as a copy in the
                                                     * store (#901, #1202 P1) */
        seq_pattern_keep();
    }
    if ((p & (1u << BTN_SAVE)) && page == PAGE_SEQ && (panel_held >> BTN_SEL & 1u)) {
        p &= ~(1u << BTN_SAVE);                     /* SEL held + SAVE: nothing (its pattern save went, #1202 P1); SEL's
                                                     * release then opens nothing */
        seq_pen_ms = fm1_ms | 1u;
    }
    if (p & (1u << BTN_SAVE)) {
        int menu = page == PAGE_MENU;
        save_state();
        if (menu)                                   /* SAVE in the menu: saved (the settings too), and the menu closes */
            screen_back();
    }
    if ((p >> BTN_GLO & 1u) && (panel_held >> BTN_PLAY & 1u)) {   /* PLAY held + GLO (D-1463): the tap tempo; GLO opens
                                                     * nothing, its jack gates nothing, PLAY's release neither starts nor stops */
        p &= ~(1u << BTN_GLO);
        tap_tempo();
    }
    {
        uint32_t b;
        for (b = 0; b < ENG_PANEL_BUTTONS; b++) {
            if ((p >> PANEL_BTN_ID[b] & 1u) && !(FIXED_BTNS >> b & 1u) && !panel_btn_job(b) && !fx_takes(b)
                && !((page == PAGE_SEQ || page == PAGE_SONG) && (PANEL_BTN_ID[b] == BTN_ACC || PANEL_BTN_ID[b] == BTN_LFO))) {
                char m[28];                         /* a patch button with no job in the patch names itself (D-249); FX and LFO
                                                     * have the SEQ and SONG pages' jobs there, FX says NO FX IN THE RACK
                                                     * itself (fx_button) */
                put(put(m, PANEL_BTN_NAME[b]), MSG_NOT_USED)[0] = 0;
                ui_msg(m, NUDGE_MS);
            }
            if (p >> PANEL_BTN_ID[b] & 1u)
                panel_button(b, 1);
            if (rel >> PANEL_BTN_ID[b] & 1u)
                panel_button(b, 0);
        }
    }
    page_hold_poll();
    if (glo_t0 && !(glo_t0 & 2u) && (panel_held >> BTN_GLO & 1u) && fm1_ms - (glo_t0 & ~3u) > 2000u) {   /* GLO held 2 s in the
                                                     * menu: the armed SYSTEM row (#395); its release then does not go back */
        glo_t0 |= 2u;
        menu_fire();
    }
    if (p & (1u << BTN_HOME))                       /* HOME acts on release (home_tap: the device's first page, the home page,
                                                     * out of a dive back), unless PRESET turned the patch meanwhile; held
                                                     * alone it is nothing (#395) */
        home_turned = 0;
    if ((p & (1u << BTN_HOME)) && page == PAGE_SEQ && (panel_held >> BTN_SEQ & 1u)) {   /* SEQ held + HOME (#1178): clear
                                                     * all, asked first; neither release does its own job */
        home_turned = 1;
        seq_held_used = 1;
        seq_clear_all_press();
    }
    if ((p & (1u << BTN_SEL)) && (panel_held >> BTN_HOME & 1u)) {   /* HOME held + SEL (D-939): MIDI learn mode on or off;
                                                     * neither release does its own job then */
        learn_mode(!learn_live());
        sel_used = 1;
        home_turned = 1;
        if (page == PAGE_SEQ)
            seq_pen_ms = fm1_ms | 1u;
    }
    if ((rel & (1u << BTN_HOME)) && !home_turned && page == PAGE_SEQ && sr_on)
        sr_stop();                                  /* HOME in step record: it ends, the page stays (#532, D-808) */
    else if ((rel & (1u << BTN_HOME)) && !home_turned && learn_live())
        learn_mode(0);                              /* HOME in learn mode: it ends, the page stays (D-243, D-939) */
    else if ((rel & (1u << BTN_HOME)) && !home_turned)
        home_tap();
    if ((p & (1u << BTN_PLAY)) && (panel_held >> BTN_SEQ & 1u) && !sb_on) {   /* SEQ held + PLAY (#632): play once, on the
                                                     * press; neither SEQ's release nor PLAY's then does its own */
        seq_held_used = 1;
        p &= ~(1u << BTN_PLAY);
        play_turned = play_hinted = 1;
        play_once_press();
    }
    if (p & (1u << BTN_PLAY)) {                     /* PLAY acts on release, unless PRESET turned the tempo meanwhile */
        play_turned = 0;
        play_hinted = 0;
        play_down_ms = fm1_ms;
    }
    if ((rel & (1u << BTN_PLAY)) && !play_turned)
        play_toggle();
}

/* the loop's bookkeeping before the inputs are read: what was just moved, the beat, the overload guard, the toasts
 * ending, the live ticks of modulated rows */
static __attribute__((noinline)) void panel_status(void)   /* (not inlined: off fm1_main's frame, #1452) */
{
    static uint8_t ovl_seen;
    static uint32_t shed_seen;
    sandbox_poll();                                 /* (no LIVE for 5 s: the FM-1 sounds again) */
    if (sb_home_due) {                              /* sandbox mode began: its page, unless the FM-1's own settings show */
        sb_home_due = 0;
        if (sb_on && page != 0u && page != PAGE_MENU)
            page_show(0u);
        sb_mout_due = sb_on && !cfg.midi_out;       /* (MIDI OUT off: the nudge at once) */
    }
    if (sb_mout_due) {                              /* a key in sandbox mode with MIDI OUT off (panel_key), or sandbox mode began */
        sb_mout_due = 0;
        if (sb_on && !cfg.midi_out && !help_on)
            sb_mout_nudge();
    }
    if (pal_poll((panel_held & 0x3FFFu) == 1u << BTN_HOME))   /* the palette (#1196): a key's tap or hold, the overview */
        home_turned = 1;                            /* (the overview opened: HOME's release only closes it) */
    {                                               /* play once (#632): the transport as the engine starts and stops it (the
                                                     * PLAY LED, the editor's FM-1 tab); the count-in's beats in the bar */
        static int8_t run_seen = -1;
        static uint8_t beat_seen = 0xFFu;
        int run = eng_transport_running(), st = eng_once_state();
        if (run != run_seen) {
            run_seen = (int8_t)run;
            play_auto = 1;
            leds_play();
            play_auto = 0;
            ui_dirty = ui_dirty ? ui_dirty : 1;
        }
        if (st == 1 && !help_on) {
            uint32_t b = eng_once_beat();
            if (b != beat_seen && b < eng_bar_ticks() / eng_beat_ticks()) {   /* (the time signature's beats, #1011: 7 at most) */
                char m[] = MSG_COUNT_IN " 1";
                m[sizeof m - 2u] = (char)('1' + b);
                ui_msg(m, 4000);
            }
            beat_seen = (uint8_t)b;
        } else if (beat_seen != 0xFFu) {         /* the count-in is over: playing once, or it ended (PLAY) */
            if (st == 2)
                ui_msg(MSG_PLAY_ONCE, 1500);
            else
                ui_msg_clear();
            beat_seen = 0xFFu;
        }
    }
    if (!(panel_held >> BTN_PLAY & 1u))             /* (up: no hint until the next press's edge, panel_edges, sets its time;
                                                     * knobs_poll can see a press before buttons_poll takes its edge) */
        play_hinted = 1;
    if (!(panel_held >> BTN_REC & 1u))
        rec_hinted = 1;
    if ((panel_held >> BTN_PLAY & 1u) && !play_turned && !play_hinted && !help_on && !sb_on
        && fm1_ms - play_down_ms >= PLAY_HINT_MS) {   /* PLAY held alone a moment (#582): the tempo, and how it changes */
        int panel = eng_find(T_FM1);
        play_hinted = 1;
        if (panel >= 0 && !eng_clock_is_external()) {
            char m[32], num[8];
            fmt_int(num, (eng_get_param((uint32_t)panel, FM1_P_TEMPO) + 32768) >> 16);
            put(put(put(m, MSG_TEMPO), num), MSG_TURN_PRESET)[0] = 0;   /* (22 characters at most) */
            ui_msg(m, 1500);
        }
    }
    if ((panel_held >> BTN_REC & 1u) && !rec_held_used && !rec_hinted && !help_on && !sb_on && eng_steps_count()
        && !(panel_held >> BTN_SEQ & 1u) && fm1_ms - rec_down_ms >= PLAY_HINT_MS) {   /* REC held alone a moment (#582):
                                                     * which black key arms which track, the armed ones marked */
        char m[40], name[TRACK_NAME_MAX + 8], *q = put(m, "ARM:");
        int t;
        rec_hinted = 1;
        for (t = 0; t < eng_steps_count() && t < 8; t++) {
            uint32_t w;
            seq_name((uint32_t)t, name);
            w = 3u + str_len(name) + (seq_mod_armed(eng_steps_module((uint32_t)t)) ? 1u : 0u);
            if ((uint32_t)(q - m) + w > 26u)   /* (as a nudge: 26 characters, D-249) */
                break;
            *q++ = ' ';
            *q++ = (char)('1' + t);
            *q++ = ' ';
            q = put(q, name);
            if (seq_mod_armed(eng_steps_module((uint32_t)t)))
                *q++ = '*';
        }
        *q = 0;
        ui_msg(m, 2000);
    }
    if (chord_due >= 0) {                           /* a chord button moved (#598): the chord it plays now, or the root alone */
        char m[32], name[24];
        eng_harm_name((uint32_t)chord_due, name);
        chord_due = -1;
        if (!help_on) {
            put(put(m, str_len(name) + sizeof MSG_CHORD - 1u > 26u ? "" : MSG_CHORD), name[0] ? name : MSG_CHORD_NONE)[0] = 0;   /* (at
                                                     * most 26 characters, D-249: a name too long for CHORD: before it, such
                                                     * as MAJ ADD2 ADD4 ADD9 INV3, shows alone) */
            ui_msg(m, NUDGE_MS);
        }
    }
    if (drum_white_due) {                           /* a key silent on a Drum map (#582): the drums are on black keys 1..k,
                                                     * the rows they reach (D-520) */
        drum_white_due = 0;
        if (!help_on && (!drum_white_ms || fm1_ms - drum_white_ms >= DRUM_WHITE_MS)) {
            uint8_t rm[ENG_DRUM_LIST], rr[ENG_DRUM_LIST];
            uint32_t n = drum_rows_now(rm, rr), k = n - drum_bank_in(n) * ENG_DRUM_ROWS;
            char m[28];
            drum_white_ms = fm1_ms | 1u;
            fmt_int(put(m, MSG_DRUMS_BLACK_KEYS), (int32_t)(k < DRUM_KEYS ? k : DRUM_KEYS));
            ui_msg(m, NUDGE_MS);
        }
    }
    if (knob_touched || button_touched) {           /* what was just moved, in the bar for a second */
        char m[40], name[16], num[12], *q = m;
        (void)num;
        int sc = 0;                                 /* a kit's SC OUT on ARP: SIDECHAIN OUT ON / OFF on any page, as only
                                                     * its LED told before (owner ruling G, #1511) */
        if (!knob_touched) {
            uint32_t b = button_touched - 1u, k;
            const uint8_t *t;
            uint32_t n = eng_button_targets(b, &t);
            for (k = 0; k < n && eng_type(t[k]) == T_NOUT; k++)
                ;
            if ((sc = n && k == n))
                put(name, MSG_SIDECHAIN_OUT)[0] = 0;
            else if (!m1_panel_label(b, name))
                put(name, PANEL_BTN_NAME[b])[0] = 0;
            q = put(q, name);
            q = put(q, panel_lights() >> b & 1u ? MSG_ON : MSG_OFF);
        }
        *q = 0;
        if ((page == 0 || sc) && !knob_touched)
            ui_msg(m, 1000);
        knob_touched = button_touched = 0;
    }
    {                                               /* the beat on the player screen while the transport runs */
        static uint32_t beat_seen;
        uint32_t beat = eng_transport_running() ? eng_ticks() / 6u : 0u;
        if (beat != beat_seen && page == 0) {
            beat_seen = beat;
            if (!ui_dirty)
                ui_dirty = 1;
        }
    }
    if (eng_overload != ovl_seen) {                 /* audio.c's overload guard: muted, or a part fewer */
        ovl_seen = eng_overload;
        header_draw();
    } else if (eng_shed_count != shed_seen) {
        shed_seen = eng_shed_count;
        if (shed_seen)
            ui_msg("OVERLOAD: A PART LESS", 1500);
    }
    if (dev_like() && pages_expired())            /* PRESET's toast ended: the page comes back */
        ui_dirty = ui_dirty ? ui_dirty : 1;
    {                                               /* the live ticks of modulated rows, ten times a second */
        static uint32_t tick_ms;
        if (dev_like() && !ui_dirty && fm1_ms - tick_ms >= 100u) {
            tick_ms = fm1_ms;
            pages_ticks();
        }
    }
}

/* the keys while a redraw runs (#230): a full page is ~0.15 s of LCD transfers, and a note waited for all of it. main.c
 * (the tests) set panel_yield: the key edges latched so far, through panel_key_queue quick. panel_draw hands it to the LCD
 * (lcd_yield: lcd.c calls it while a transfer runs) for its own time only, so a key is never taken in the middle of
 * the loop's other work. Not again from inside itself; a header_draw asked for meanwhile waits for the redraw's end. */
static void (*panel_yield)(void);
static void panel_draw_yield(void)
{
    lcd_yield = 0;
    ui_yielding = 1;
    panel_yield();
    ui_yielding = 0;
    lcd_yield = panel_draw_yield;
}

static void panel_draw_now(void);
/* the loop's drawing after the inputs: the message ends, the page is redrawn when something changed */
static __attribute__((noinline)) void panel_draw(void)   /* (not inlined: off fm1_main's frame, #1452) */
{
    lcd_yield = panel_yield ? panel_draw_yield : 0;
    panel_draw_now();
    lcd_yield = 0;
    if (ui_header_due) {                            /* a key's header_draw while the redraw ran */
        ui_header_due = 0;
        header_draw();
    }
    batt_draw();                                    /* the battery's cell, LOW BATTERY, its menu row (menu.c) */
}
static void panel_draw_now(void)
{
    panel_patch_follow();
    pal_follow();                                   /* the palette's overview (pal_ui.c) and its NEXT: bar, as the card */
    seq_lock_follow();                              /* the SEQ page's lock view: on or off as the held step asks (#1213) */
    help_follow();                                  /* a card first (help_ui.c), then the page: under it, a dim frame */
    if (help_due)
        help_draw();
    if (msg_until && fm1_ms >= msg_until) {
        if (msg_then) {                             /* (a message that follows it: main.c's FACTORY SOUNDS MISSING, #915) */
            ui_msg(msg_then, msg_then_ms);
            msg_then = 0;
        } else
            ui_msg_clear();
    }
    if (ui_full) {                                  /* (a message still on show, such as the boot's, stays) */
        uint32_t left = msg_until && fm1_ms < msg_until ? msg_until - fm1_ms : 0u;
        ui_full = 0;
        ui_dirty = 0;
        screen_idle();
        if (left)
            ui_msg(msg_text, left);
    }
    fx_head_follow();                               /* an effect's on/off in its page's header (#1323) */
    if (ui_dirty) {
        int full = ui_dirty > 1;
        ui_dirty = 0;
        view_draw(full);
    }
}

/* The FM-1 tab's copy of the panel logic put back in line with the FM-1 it follows (#549): g is the FM-1's GUIDE_NOW
 * (help_ui.c guide_state). Only what differs is set, and quietly: no control's edge is played and nothing is told (the
 * copy never drives the FM-1 or the editor, D-457). The buttons held are taken as they are (one the copy held and the
 * FM-1 does not: let go without its release's job); the page, the device page in focus, the SEQ page's track and the
 * menu's tab; step record and its cursor; the controls sheet, its tab and first row; the keys' octave. REC's recording
 * and the transport follow the editor's (D-457), the quick start is the FM-1's own (after power-on). Only in the builds
 * that follow an FM-1 (PANEL_ALIGN: the FM-1 tab's copy, the host tests) */
#ifdef PANEL_ALIGN
static void panel_align(const uint8_t *g)
{
    uint32_t held = ((uint32_t)g[7] | (uint32_t)g[8] << 8) & 0x3FFFu, off = panel_held & ~held;
    uint32_t want = g[1];
    int sr = (g[2] & 1u) != 0, sheet = (g[2] & 16u) != 0;
    if ((held & ~panel_held) >> BTN_SEL & 1u)
        sel_down_ms = fm1_ms;                       /* (as its press: a key since is the pen) */
    if ((held & ~panel_held) >> BTN_HOME & 1u)
        pal_home_down();                            /* (as its press: the palette's overview may show) */
    panel_held = (panel_held & ~0x3FFFu) | held;
    if (off >> BTN_SEQ & 1u)
        seq_held_used = 0;
    if (off >> BTN_REC & 1u)
        rec_held_used = 0;
    if (off & OCT_BTNS)
        oct_used &= (uint8_t)~off;
    if (off >> BTN_HOME & 1u)
        pal_home_up();                              /* (the palette's overview goes, a palette key's hold is no longer timed) */
    if (sr_on && !sr)                               /* (before the page: step record ends with it) */
        sr_stop();
    if (want == PAGE_SEQ && g[5] != seq_trk)
        seq_select(g[5]);
    if (want == 0u && (g[3] != pg_cur_dev || g[4] != pg_cur_page) && pages_focus(g[3], g[4]))
        ui_dirty = 2;
    if (want == PAGE_MENU) {
        menu_tab = (uint8_t)(g[6] & 31u);
        menu_page2 = (uint8_t)(menu_two(menu_tab) ? (g[6] >> 7 & 1u) + (g[6] >> 6 & 1u) + (g[6] >> 5 & 1u) : 0u);   /* (bit 7: a
                                                     * later page, #702, #1011; bit 6 with it: the third, MIDI 3/4; bit 5 with
                                                     * both: the fourth, MIDI 4/4, #1067) */
    }
    if (want != page) {
        if (want == PAGE_SONG)
            song_prep();
        else if (want == PAGE_ENV)
            env_open();
        if (want != 0u)
            trail_push();
        page_show(want);
    }
    if ((g[9] | (uint32_t)g[10] << 8) & ((1u << HC_ROLL_PREVIEW) | (1u << HC_ROLL_SILENT))) {
        int preview = !((g[9] | (uint32_t)g[10] << 8) & (1u << HC_ROLL_SILENT));
        if (sr_preview != preview)
            sr_preview_toggle();
    }
    if (sr && page == PAGE_SEQ && (!sr_on || sr_k != g[13]))
        sr_start(g[13], -1);
    if (sheet && help_on != HELP_SHEET)
        help_open(HELP_SHEET);
    else if (!sheet && help_on == HELP_SHEET)
        help_close();
    if (help_on == HELP_SHEET && (help_tab != ((g[2] & 64u) != 0) || help_top != g[11])) {
        help_tab = (uint8_t)((g[2] & 64u) != 0);
        help_top = g[11];
        help_due = 1;
    }
    if (octave != (int8_t)g[12]) {
        octave = (int8_t)g[12];
        leds_octave();
    }
    ui_dirty = 2;
}
#endif
