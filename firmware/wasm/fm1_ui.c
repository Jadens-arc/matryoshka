/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 morgulbrut */
/* The FM-1's UI as WebAssembly, for the editor's FM-1 tab (#109, #110): the real panel core (panel.c) and screens (ui.c,
 * pages_ui.c, menu.c, seq_ui.c) on the engine, over the host stand-ins of firmware/test/host_ui.h. No libc, no HAL, no
 * flash: what the core asks of the outside goes to the page (the imports below); the page puts a patch binary in
 * (fm1w_patch, fm1w_load), drives the panel (fm1w_encoder, fm1w_button, fm1w_keys) and the clock (fm1w_tick), and
 * reads the 240 x 240 RGB565 framebuffer (fm1w_fb) when fm1w_take_dirty says it changed.
 * The engine runs on the tick (silent blocks) so the transport, the effective values (live ticks) and the SEQ playhead
 * move; its audio is not used (the browser engine plays).
 * Built by web/scripts/fm1-wasm.mjs (npm run fm1-wasm) into web/public/fm1-ui.wasm. */
#include <stdint.h>
#include "../src/libc.c"
#include "../src/engine.h"                 /* (eng_mset_t, for the armed set below; host_ui.h includes engine.c) */

#define WASM_IMPORT(name) __attribute__((import_module("fm1"), import_name(name)))
#define WASM_EXPORT(name) __attribute__((export_name(name)))

/* the page: the focus and a parameter moved here (the editor follows, as with the device link's FOCUS_NOW / PARAM_NOW;
 * a poly row's parameter index has bit 7 set, as there), PRESET turned, SAVE pressed, a MIDI message the panel sent,
 * the transport started / stopped (PLAY) */
WASM_IMPORT("focus") void js_focus(uint32_t dev, uint32_t page);
WASM_IMPORT("param") void js_param(uint32_t mod, uint32_t par, int32_t v);
WASM_IMPORT("preset") void js_preset(int32_t d);
WASM_IMPORT("save") void js_save(void);
WASM_IMPORT("midi") void js_midi(uint32_t status, uint32_t d1, uint32_t d2);
WASM_IMPORT("transport") void js_transport(uint32_t run);
/* SEQ held + PLAY began play once (#632): the page's engine counts in and plays once itself, with the click (the
 * transport's starts and stops play once makes here are not told: the page's own come from its engine) */
WASM_IMPORT("once") void js_once(void);
/* REC's count-in began (bars) or ended early (0) (D-803): the page's engine clicks on its beats, as play once's */
WASM_IMPORT("cin") void js_cin(uint32_t bars);
/* the SEQ page edited a track (its notes as they are now: n words at `at` in memory, track.ts noteWord, of the pattern it
 * plays, 0-based), muted a track: module = its index in the binary */
WASM_IMPORT("track") void js_track(uint32_t mod, const uint32_t *at, uint32_t n, uint32_t pat);
/* PRESET on the SEQ page / the SONG page chose the patch's pattern (0-based) or song (0 none); the SONG page edited song s
 * (n entries at `at`: pattern, shift as i8, two bytes each) (#375) */
WASM_IMPORT("pattern") void js_pattern(uint32_t pat, uint32_t song);
WASM_IMPORT("song") void js_song(uint32_t s, const uint8_t *at, uint32_t n);
WASM_IMPORT("mute") void js_mute(uint32_t mod, uint32_t on);
/* a track's drum rows muted on the page (#1510: SEQ held + a key on a drum-grid track), row-mutes.ts words; after its mute */
WASM_IMPORT("row_mute") void js_row_mute(uint32_t mod, uint32_t w0, uint32_t w1, uint32_t w2, uint32_t w3);
/* the FM-1 armed or disarmed (#139, #191: REC held + a black key, REC on an environment row): the armed modules as
 * ENG_MSET_WORDS (8) words (w0: modules 0..31, w1 32..63, ..., #721, #1286); the page arms the same devices */
WASM_IMPORT("arms") void js_arms(uint32_t w0, uint32_t w1, uint32_t w2, uint32_t w3, uint32_t w4, uint32_t w5, uint32_t w6, uint32_t w7);
int eng_steps_notes(uint32_t module, const uint32_t **w);   /* (engine.c, included by host_ui.h) */
int eng_pattern_playing(uint32_t module);
int eng_pattern(void);
int eng_song(void);
int eng_song_len(uint32_t s);
int eng_song_get(uint32_t s, uint32_t k);
static void m1_track_now(uint32_t mod)
{
    const uint32_t *w;
    int n = eng_steps_notes(mod, &w);
    if (n >= 0)
        js_track(mod, w, (uint32_t)n, (uint32_t)eng_pattern_playing(mod));
}
static void m1_pattern_now(void) { js_pattern((uint32_t)eng_pattern(), (uint32_t)eng_song()); }
static void m1_song_now(uint32_t s)
{
    static uint8_t e[2u * 64u];
    uint32_t n = (uint32_t)eng_song_len(s), k;
    for (k = 0; k < n && k < 64u; k++) {
        int x = eng_song_get(s, k);
        e[2u * k] = (uint8_t)x;
        e[2u * k + 1u] = (uint8_t)(x >> 8);
    }
    js_song(s, e, n);
}
static void m1_mute_now(uint32_t mod, int on)
{
    uint32_t rows[4];
    js_mute(mod, (uint32_t)on);
    (void)eng_steps_row_mutes_get(mod, rows);
    js_row_mute(mod, rows[0], rows[1], rows[2], rows[3]);
}
/* the SEQ page edited a track's P-locks (#524): pattern pat's locks, n of 7 bytes at `at` (step, module, parameter, i32 LE
 * value), as the device link's LOCKS_NOW */
WASM_IMPORT("locks") void js_locks(uint32_t mod, uint32_t pat, const uint8_t *at, uint32_t n);
int eng_locks_list(uint32_t module, uint32_t p, uint8_t *out, uint32_t cap);
static void m1_locks_now(uint32_t mod, uint32_t pat)
{
    static uint8_t l[7u * 64u];
    int n = eng_locks_list(mod, pat, l, sizeof l);
    if (n >= 0)
        js_locks(mod, pat, l, (uint32_t)(n > 64 ? 64 : n));
}
static void m1_arms_now(eng_mset_t s) { js_arms(s.w[0], s.w[1], s.w[2], s.w[3], s.w[4], s.w[5], s.w[6], s.w[7]); }
/* the SEQ page copied, cleared every pattern and song, doubled, halved or shifted a pattern (#1177, #1178, D-838, D-848):
 * the page runs the same command on its patch, as the device link's PATTERN_OP (op, from, to, hash) */
WASM_IMPORT("pattern_op") void js_pattern_op(uint32_t op, uint32_t from, uint32_t to, uint32_t hash);
static void m1_pattern_op_now(uint32_t op, uint32_t from, uint32_t to, uint32_t hash) { js_pattern_op(op, from, to, hash); }
/* GLO > PANEL > TEMPO, the global tempo or TIME SIG changed here (the menu, PLAY held + PRESET, Main's tempo row while
 * GLOBAL): the page's setting follows (D-907, #1011; as the device link's TEMPO_NOW). patch: 0 GLOBAL, 1 PATCH; meter
 * the index into METER_NAME */
WASM_IMPORT("tempo") void js_tempo(uint32_t patch, uint32_t bpm, uint32_t meter);
static void m1_tempo_now(void);
WASM_IMPORT("origin") void js_origin(uint32_t mod, uint32_t pattern, uint32_t identity);
#define HOST_ORIGIN_HOOK
#define host_origin_notify(mod, pattern, identity) js_origin(mod, pattern, identity)
#define host_pattern_notify(mod, pattern, words, n) js_track(mod, words, n, pattern)
#define HOST_TEMPO_HOOK
#define HOST_STEP_HOOKS
#define HOST_LED_HOOKS
#define HOST_THRU_HOOK
/* a voice row turned on a DX7's pages (#1338): the module's DX7_NDATA packed voice bytes at `at`, as the device link's
 * VOICE_NOW */
WASM_IMPORT("voice") void js_voice(uint32_t mod, const uint8_t *at);
#define HOST_VOICE_HOOK
#define host_voice_notify(mod, v) js_voice(mod, v)

#include "../test/host_ui.h"

/* what panel.c asks of proto.c and audio.c */
static volatile uint32_t eng_shed_count;
static void m1_focus_now(uint32_t d, uint32_t g) { js_focus(d, g); }
static void m1_param_now(uint32_t mod, uint32_t par, int32_t v) { js_param(mod, par, v); }
/* the running patch's copy of a parameter: on the device proto.c's; here only the tempo (PLAY held + PRESET) goes out, a
 * knob row also says m1_param_now */
static void m1_patch_param(uint32_t mod, uint32_t par, int32_t v)
{
    if ((int)mod == eng_find(T_FM1) && par == FM1_P_TEMPO && !eng_tempo_row(mod, par))   /* (the global tempo: fm1w_tick) */
        js_param(mod, par, v);
}
static void m1_tempo_now(void) { js_tempo(gt_patch, gt_bpm, gt_meter); }
static void m1_panel_on(uint32_t mask) { (void)mask; }
static void m1_patch_bypass(uint32_t mod, int on) { (void)mod; (void)on; }   /* (the page hears of a Toggle through its button) */
/* what the panel's keys play (#467): the note panel.c gives the engine (a key's own, a Drum map row's for black keys
 * 1..8 by D-520, none for a silent key) also goes to the page, whose browser engine is the one that sounds. Only
 * panel.c's calls are redirected: the engine's own (steps, MIDI) stay as they are */
WASM_IMPORT("note") void js_note(uint32_t note, int32_t vel_q16, uint32_t on, uint32_t kind, uint32_t target);
static void ui_note_on(uint32_t note, int32_t vel_q16, uint32_t ch)
{
    eng_note_on(note, vel_q16, ch);
    js_note(note, vel_q16, 1u, 0u, 0u);
}
static void ui_note_off(uint32_t note, uint32_t ch)
{
    eng_note_off(note, ch);
    js_note(note, 0, 0u, 0u, 0u);
}
/* ... and what the SEQ page sounds through a track while a key is held (a drum grid's black key, #368; step record's
 * keys, #532): the same note to the page, as the panel's keys reach the armed track there */
static void host_steps_thru(uint32_t module, uint32_t note, uint32_t vel)
{
    eng_steps_thru(module, note, vel);
    js_note(note, vel ? (int32_t)(vel >= 127u ? 65536u : (vel << 16) / 127u) : 0, vel != 0u, 1u, module);
}
static void ui_chord_button(uint32_t b, int down)
{
    eng_chord_button(b, down);
    js_note(b, 0, (uint32_t)down, 2u, 0u);
}
static void ui_steps_chord_button(uint32_t track, uint32_t b, int down)
{
    eng_steps_chord_button(track, b, down);
    js_note(b, 0, (uint32_t)down, 3u, track);
}
#define eng_steps_chord_button ui_steps_chord_button
#define eng_chord_button ui_chord_button
#define eng_note_on ui_note_on
#define eng_note_off ui_note_off
#include "../src/pal_ui.c"                     /* the palette's keys and overview (#1196): pal_request, pal_save below */
#define PANEL_ALIGN                             /* (panel_align: following an FM-1, its GUIDE_NOW puts the copy back in line) */
#include "../src/panel.c"
#undef eng_steps_chord_button
#undef eng_chord_button
#undef eng_note_on
#undef eng_note_off

/* the hooks: the LEDs as main.c lights them on the device, into the host's LED arrays (host_ui.h), which the page
 * reads as bits (fm1w_led); the rest goes to the page. Lighting after X0X (charlesvestal/fm1-x0x, GPL-3.0-only):
 * its browser emulator shows the panel's lights from such masks. */
static int play_was;                            /* the transport as the page last heard of it */
static void leds_play(void)
{
    int run = eng_transport_running();
    fm1_led_key(BTN_PLAY, !run);                /* stopped: PLAY's red LED; running: the green one breathes (main.c) */
    host_led_set(fm1_led_breath, BTN_PLAY, run);
    if (run != play_was) {                      /* PLAY: the page's transport follows (not play once's own, #632) */
        play_was = run;
        if (!play_auto)
            js_transport((uint32_t)run);
    }
}
static void leds_panel(void)
{
    uint32_t b, mask = panel_lights();
    for (b = 0; b < ENG_PANEL_BUTTONS; b++)
        fm1_led_key(PANEL_BTN_ID[b], (int)(mask >> b & 1u) || (b == BTN_GLO_IDX && page == PAGE_MENU) || (b == BTN_ENV_IDX && page == PAGE_ENV));
}
/* OCT- / OCT+ breathe while the octave is shifted; HOME and the patch buttons the patch uses glow (MENU > LEDS) */
static void leds_octave(void)
{
    host_led_set(fm1_led_breath, BTN_OCT_DOWN, octave < 0);
    host_led_set(fm1_led_breath, BTN_OCT_UP, octave > 0);
    fb_dirty |= 2;
}
static void leds_avail(void)
{
    int on = cfg.leds != 0;
    uint32_t b, used = panel_used();
    host_led_set(fm1_led_dim, BTN_HOME, on);
    for (b = 0; b < ENG_PANEL_BUTTONS; b++)
        host_led_set(fm1_led_dim, PANEL_BTN_ID[b], on && (used >> b & 1u));
    leds_panel();
    fb_dirty |= 2;
}

static void midi_send(uint32_t status, uint32_t d1, uint32_t d2)
{
    if (cfg.midi_out)
        js_midi(status | (cfg.ch ? cfg.ch - 1u : 0u), d1 & 127u, d2 & 127u);
}
static void midi_send_play(uint32_t b, uint32_t spp)   /* PLAY's Start / Continue after Song Position / Stop (#596) */
{
    if (!cfg.transport_out)
        return;
    if (b == 0xFBu)
        js_midi(0xF2u, spp & 127u, spp >> 7 & 127u);
    js_midi(b & 0xFFu, 0u, 0u);
}
static void preset_step(int32_t d) { js_preset(d); }
static void save_state(void) { js_save(); }
static void settings_store(void) {}             /* (the quick start is the FM-1's, after power-on: not here) */
/* the palette (#1196, palette.h): HOME + a black key tapped / held 1 s asks the page to switch to position pos (0..7) /
 * to save there; the page's palette model answers through fm1w_palette (its switch, its state), as palette.c's PALETTE_NOW */
WASM_IMPORT("pal_go") void js_pal_go(uint32_t pos);
WASM_IMPORT("pal_save") void js_pal_save(uint32_t pos);
static uint32_t pal_request(uint32_t pos, uint32_t *aux)
{
    js_pal_go(pos);
    if (aux)
        *aux = 0;
    return 0;
}
static void pal_save(uint32_t pos) { js_pal_save(pos); }
/* a poly group's setting from a device page: into the group record of the running patch, as main.c does on the device
 * (the page hears of it through m1_param_now and sends the edited patch again) */
#include "../src/poly_edit.h"
static int poly_row_set(uint32_t mod, uint32_t field, int32_t v)
{
    if (poly_patch_set(pv_bin, pv_len, mod, field, v, eng_load)) {
        ui_msg("NO ROOM", 1500);
        ui_dirty = 2;
        return -1;
    }
    return 0;
}

static char name_buf[24];                     /* the patch name the page writes (fm1w_name), NUL-terminated */
static uint32_t last_ms, frac;                  /* the engine's clock: ms of the last tick, samples owed (x1000) */

WASM_EXPORT("fm1w_patch") uint8_t *fm1w_patch(void) { return pv_bin; }
WASM_EXPORT("fm1w_patch_max") uint32_t fm1w_patch_max(void) { return sizeof pv_bin; }
WASM_EXPORT("fm1w_name") char *fm1w_name(void) { return name_buf; }
WASM_EXPORT("fm1w_fb") uint16_t *fm1w_fb(void) { return fb; }
/* the LEDs as bits: kind 0 lit, 1 dim glow, 2 the mid level (the SEQ playhead), 3 breathing; ids from `first` (0: the
 * buttons by matrix id, 14: the 27 keys) */
WASM_EXPORT("fm1w_led") uint32_t fm1w_led(uint32_t kind, uint32_t first)
{
    const uint8_t *a = kind == 1u ? fm1_led_dim : kind == 2u ? fm1_led_mid : kind == 3u ? fm1_led_breath : fm1_led;
    return host_led_mask(a, first);
}
WASM_EXPORT("fm1w_page") uint32_t fm1w_page(void) { return page; }
WASM_EXPORT("fm1w_take_dirty") uint32_t fm1w_take_dirty(void)
{
    uint32_t d = fb_dirty;
    fb_dirty = 0;
    return d;
}

/* the patch the page put at fm1w_patch (len bytes, its name at fm1w_name, the slot number shown: slot 0..63, else
 * none): into the engine and on the screen. Returns eng_load's result (0 = it runs). `fresh`: another patch (the
 * focus goes to its first device), else the same one edited (the focus stays) */
WASM_EXPORT("fm1w_load") int32_t fm1w_load(uint32_t len, uint32_t slot, uint32_t fresh)
{
    static int32_t l[128], r[128];
    int e;
    uint32_t dev = pg_cur_dev, pg = pg_cur_page;
    static uint8_t ps_ready;
    if (!ps_ready) {                                /* the preset store's RAM flash, once (#194: the tab's presets live until a reload) */
        host_ps_init();
        ps_ready = 1;
    }
    if (len > sizeof pv_bin)
        return -1;
    pv_len = len;
    e = eng_load(pv_bin, pv_len);
    if (e)
        return e;
    name_buf[sizeof name_buf - 1u] = 0;
    patch_label = name_buf;
    cur_preset = slot;
    pv_gen++;
    eng_render(l, r, 128);                      /* the modules' effective parameters */
    booting = 0;
    pages_ensure();
    if (!fresh)
        (void)pages_focus(dev, pg);
    toast_end();
    play_was = eng_transport_running();         /* (a load is no PLAY: the page sets the transport with fm1w_transport) */
    leds_play();
    leds_avail();
    leds_octave();
    ui_dirty = 2;
    panel_draw();
    return 0;
}

/* a drawer preset loaded as the FM-1's PRESET turn loads it (dp_load; a drawer of other effects rebuilt, drawer.c), for
 * fm1-drawer-rebuild.test.ts: a v2 payload of nw words put at fm1w_preset_buf stored under (structure, the name at
 * fm1w_preset_name) as PRESET_PUT2 stores it (after a fm1w_load) -> ps_put2's code; then loaded into device dev (its index
 * in the binary's device list): 0 the drawer rebuilt (its switch done at once here), 8 not in the device's list, 3 loaded
 * without a rebuild or not at all. The running patch's bytes: fm1w_patch, fm1w_patch_len of them */
static int32_t preset_buf[PS_MAXW];
static char preset_name[PS_NAME + 1u];
WASM_EXPORT("fm1w_patch_len") uint32_t fm1w_patch_len(void) { return pv_len; }
WASM_EXPORT("fm1w_preset_buf") int32_t *fm1w_preset_buf(void) { return preset_buf; }
WASM_EXPORT("fm1w_preset_name") char *fm1w_preset_name(void) { return preset_name; }
WASM_EXPORT("fm1w_preset_put2") int32_t fm1w_preset_put2(uint32_t structure, uint32_t nw)
{
    return nw > PS_MAXW ? -3 : ps_put2(structure, preset_name, preset_buf, nw);
}
WASM_EXPORT("fm1w_preset_load") uint32_t fm1w_preset_load(uint32_t dev, uint32_t key)
{
    int slot = ps_find(key, preset_name);
    uint32_t d, n, k;
    pages_ensure();
    d = pages_dev_of(dev);
    n = dp_list(d);
    for (k = 0; k < n && (slot < 0 || pr_list[k] != (PR_USER | (uint32_t)slot)); k++)
        ;
    if (k == n)
        return 8;
    drw_key = 0;
    return dp_load(d, k) || drw_key != key ? 3 : 0;
}

/* the clock: ms since the page started. Runs the engine for the time gone (at most a tenth of a second) and the loop's
 * bookkeeping and drawing (as fm1_main does each turn) */
WASM_EXPORT("fm1w_tick") void fm1w_tick(uint32_t ms)
{
    static int32_t l[128], r[128];
    uint32_t gone = ms - last_ms, blocks = 0;
    last_ms = ms;
    fm1_ms = ms;
    if (pv_len) {
        frac += (gone > 100u ? 100u : gone) * (uint32_t)ENG_SR;
        while (frac >= 128000u && blocks++ < 40u) {
            eng_render(l, r, 128);
            frac -= 128000u;
        }
    }
    panel_status();
    panel_edges(0, 0);
    seq_poll();
    if (gt_poll(ms, 0) & 1u)                    /* (the global tempo moved here: the page's follows; nothing is written) */
        m1_tempo_now();
    panel_draw();
}

/* the page's GLO > PANEL > TEMPO (patch: 0 GLOBAL, 1 PATCH), global tempo (bpm 20..300; 0 keeps it) and time signature
 * (meter: the index into METER_NAME; METER_N or more keeps it): the engine and the menu follow (D-907, #1011) */
WASM_EXPORT("fm1w_tempo") void fm1w_tempo(uint32_t patch, uint32_t bpm, uint32_t meter)
{
    gt_set(patch, bpm, fm1_ms);
    if (meter < METER_N)
        gt_set_meter(meter, fm1_ms);
    (void)eng_tempo_moved();
    ui_dirty = 2;
    panel_draw();
}

/* the panel: encoder n (0 SELECT, 1 ALGO, 2..5 K1..K4, 6 PRESET) turned by clicks; button id (matrix id) down / up; the
 * 27 keys now held (bit 0 = F3) */
WASM_EXPORT("fm1w_encoder") void fm1w_encoder(uint32_t n, int32_t clicks)
{
    int32_t st[7] = {0};
    if (n >= 7u)
        return;
    st[n] = clicks;
    panel_encoders(st);
    panel_draw();
}
WASM_EXPORT("fm1w_button") void fm1w_button(uint32_t id, uint32_t down)
{
    if (id >= 32u)
        return;
    static uint8_t once_told, cin_told;
    if (down) {
        panel_held |= 1u << id;
        panel_edges(1u << id, 0);
    } else {
        panel_held &= ~(1u << id);
        panel_edges(0, 1u << id);
    }
    if (play_once_asked != once_told) {         /* (#632: SEQ held + PLAY) */
        once_told = play_once_asked;
        js_once();
    }
    if (seq_cin_asked != cin_told) {            /* (D-803: REC's count-in, its click) */
        cin_told = seq_cin_asked;
        js_cin(seq_cin_click);
    }
    panel_draw();
}
WASM_EXPORT("fm1w_keys") void fm1w_keys(uint32_t bits)
{
    panel_keys(bits & 0x7FFFFFFu);
    panel_draw();
}

/* the editor: another device page in focus; a parameter set there (the bars follow) */
WASM_EXPORT("fm1w_focus") void fm1w_focus(uint32_t dev, uint32_t pg)
{
    if (pages_focus(dev, pg) && page == 0)
        ui_dirty = 2;
    panel_draw();
}
WASM_EXPORT("fm1w_param") void fm1w_param(uint32_t mod, uint32_t par, int32_t v)
{
    if (mod < (uint32_t)eng_nmodules()) {
        if (par == 0xFFu) eng_set_bypass(mod, v != 0); /* PARAM_NOW bypass sentinel precedes parameter/poly decoding */
        else eng_set_param(mod, par, v);
        if (!ui_dirty)
            ui_dirty = 1;
    }
}
/* a track muted / unmuted on the FM-1 the page follows (its MUTE_NOW): the black key's light follows. SEQ held here
 * (the FM-1's SEQ, mirrored): the black key that muted was the FM-1's, so SEQ's release does not switch the page */
WASM_EXPORT("fm1w_mute") void fm1w_mute(uint32_t mod, uint32_t on)
{
    if ((int)mod >= eng_nmodules())
        return;
    eng_steps_mute(mod, (int)on);
    if (panel_held >> BTN_SEQ & 1u)
        seq_held_used = 1;
    ui_dirty = 2;
    panel_draw();
}
/* a drum track's rows muted on the FM-1 the page follows (its MUTE_NOW with rows, #1510): the row keys' lights follow;
 * SEQ held here, as fm1w_mute */
WASM_EXPORT("fm1w_row_mutes") void fm1w_row_mutes(uint32_t mod, uint32_t w0, uint32_t w1, uint32_t w2, uint32_t w3)
{
    uint32_t rows[4];
    if ((int)mod >= eng_nmodules())
        return;
    rows[0] = w0, rows[1] = w1, rows[2] = w2, rows[3] = w3;
    eng_steps_row_mutes(mod, rows);
    if (panel_held >> BTN_SEQ & 1u)
        seq_held_used = 1;
    ui_dirty = 2;
    panel_draw();
}
/* the FM-1 the page follows turned PRESET with PLAY held in sandbox mode (the browser's tempo, D-232): PLAY's release here
 * then neither starts nor stops, as on the FM-1 */
WASM_EXPORT("fm1w_play_turned") void fm1w_play_turned(void) { play_turned = 1; }
/* the page's transport (its Play button, Space) */
WASM_EXPORT("fm1w_transport") void fm1w_transport(uint32_t run)
{
    if ((int)run != eng_transport_running())
        eng_transport((int)run);
    leds_play();
    if (!ui_dirty)
        ui_dirty = 1;
    panel_draw();
}
/* the editor's armed devices (#191) as a set of their modules (w0..w7, ENG_MSET_WORDS, #721, #1286): only they hear the
 * keys; REC records the armed Steps tracks (seq_rec_sync, #395), the info line names the first */
WASM_EXPORT("fm1w_arm_mask") void fm1w_arm_mask(uint32_t w0, uint32_t w1, uint32_t w2, uint32_t w3, uint32_t w4, uint32_t w5, uint32_t w6, uint32_t w7)
{
    eng_mset_t s = {{w0, w1, w2, w3, w4, w5, w6, w7}};
    eng_arm_mask(s);
    ui_dirty = 2;
    panel_draw();
}
WASM_EXPORT("fm1w_focus_dev") uint32_t fm1w_focus_dev(void) { return pg_cur_dev; }
WASM_EXPORT("fm1w_focus_page") uint32_t fm1w_focus_page(void) { return pg_cur_page; }
WASM_EXPORT("fm1w_octave") int32_t fm1w_octave(void) { return octave; }

/* following an FM-1 (#549): the buttons held here (matrix ids), so the page replays a press or release only when it is
 * news; the panel's state as GUIDE_NOW reports the FM-1's (help_ui.c guide_state), to compare; and the FM-1's GUIDE_NOW
 * (written at fm1w_align_buf) taken here, quietly, when the two differ (panel.c panel_align) */
WASM_EXPORT("fm1w_held") uint32_t fm1w_held(void) { return panel_held; }
static uint8_t guide_buf[GUIDE_BYTES], align_buf[GUIDE_BYTES];
WASM_EXPORT("fm1w_guide") uint8_t *fm1w_guide(void)
{
    guide_state(guide_buf, 1);
    return guide_buf;
}
WASM_EXPORT("fm1w_align_buf") uint8_t *fm1w_align_buf(void) { return align_buf; }
WASM_EXPORT("fm1w_align") void fm1w_align(void)
{
    panel_align(align_buf);
    panel_draw();
}

/* the palette the page shows (#1196): 8 positions of 24 bytes at fm1w_palette_buf, {u8 state (PAL_EMPTY, PAL_OK,
 * PAL_MISSING), u8 slot, u8 pattern, u8 pad, char name[20] (zero padded)}, and each position's first preset name (D-942,
 * palette.h pal_preset: 8 x 16 bytes, zero padded) at fm1w_palette_presets, taken with the position playing and the one
 * waiting (PAL_NONE none) by fm1w_palette: the overview and the bar's NEXT: follow */
#define PAL_BUF_ROW 24u
static uint8_t pal_buf[PAL_N * PAL_BUF_ROW];
static uint8_t pal_pbuf[PAL_N * PAL_PNAME];
WASM_EXPORT("fm1w_palette_buf") uint8_t *fm1w_palette_buf(void) { return pal_buf; }
WASM_EXPORT("fm1w_palette_presets") uint8_t *fm1w_palette_presets(void) { return pal_pbuf; }
static uint32_t pal_preset(uint32_t pos, char *out)
{
    uint32_t n = 0;
    while (pos < PAL_N && pal_ix[pos].state != PAL_EMPTY && n < PAL_PNAME && pal_pbuf[pos * PAL_PNAME + n] >= 32u
           && pal_pbuf[pos * PAL_PNAME + n] < 127u) {
        out[n] = (char)pal_pbuf[pos * PAL_PNAME + n];
        n++;
    }
    out[n] = 0;
    return n;
}
WASM_EXPORT("fm1w_palette") void fm1w_palette(uint32_t cur, uint32_t next)
{
    uint32_t i, k;
    for (i = 0; i < PAL_N; i++) {
        const uint8_t *b = pal_buf + i * PAL_BUF_ROW;
        pal_ix[i].state = b[0] <= PAL_MISSING ? b[0] : PAL_EMPTY;
        pal_ix[i].slot = b[1];
        pal_ix[i].pattern = b[2];
        for (k = 0; k < PAL_NAME; k++)
            pal_ix[i].name[k] = (char)b[4u + k];
    }
    pal_cur = (uint8_t)(cur < PAL_N ? cur : PAL_NONE);
    pal_next = (uint8_t)(next < PAL_N ? next : PAL_NONE);
    pal_ui_changed();
    panel_draw();
}
