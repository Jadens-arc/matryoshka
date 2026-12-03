/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 morgulbrut */
/* The SEQ page shows the track's drum grid or piano roll. Drum grids use black keys for rows and white keys for
 * steps, with FX accents, LFO ties and held-step knob edits. Piano-roll keys play their own pitches outside step
 * record (seq_play_keys); REC plus a running transport records a live take (seq_kbd). OCT changes the keys' octave.
 * SELECT moves the roll's pitch view by eight pitches; SEL + SELECT by one. SEL + a key moves the view to its pitch.
 *
 * REC tapped while stopped starts step record on the first visible step; REC + a white key starts on that step.
 * Keys held together make a chord; the last release writes it and moves the cursor. LFO rests or ties held notes,
 * FX accents, K4 moves the cursor, and black key 10 clears the previous step. REC, HOME and SEQ end step record;
 * PLAY turns it into a live take. SEL + FX toggles piano-roll preview without changing what is written. Preview starts
 * on at power-on. The drum grid keeps sounding its entered notes regardless of the piano-roll preview choice.
 *
 * ALGO picks the track, PRESET the pattern, SEL tapped the song page. REC + a black key arms a track and SEQ + a
 * black key mutes it. With the pattern store on (#901), SEL + SAVE saves the selected pattern into it, FX + SAVE as a new
 * entry, and SEL + PRESET loads its entries into the pattern (patlink.c). The controls table (web/src/controls.ts) defines
 * the sheet, editor help and hint text.
 * The grid draws only changed cells, names, markers and playhead columns. Edits reach the running patch and editor.
 */

#include "controls.h"                             /* the controls table (web/src/controls.ts, #553): the hint lines */

#define PAGE_SEQ 8u
#define BTN_SEQ 11u
#define BTN_REC 13u
#define BTN_ENV 4u                      /* ENV: the environment (#197) */
#define BTN_ACC 2u                      /* FX: the SEQ page's accent key (#197; it was ENV) */
#define BTN_PEN 3u                      /* SEL: held, the roll's pen; tapped (no key meanwhile), the SONG page (panel.c) */
#define PAGE_SONG 11u                   /* the SONG page (#375): seq_ui.c song_draw */
#define BTN_LFO 5u                      /* LFO: the grid's tie key */

static uint8_t seq_trk;                 /* the selected track (index among the patch's Steps modules) */
static uint8_t seq_pg;                  /* the page of 16 steps */
static uint8_t seq_rec;                 /* REC records (#395: global; the armed Steps tracks; the transport runs meanwhile) */
static uint8_t seq_cin;                 /* REC's count-in (#414): 1 waiting for the engine to take the transport's start,
                                         * 2 counting; the tracks record once it ends (seq_cin_poll) */
static uint8_t seq_cin_bars;            /* ... the bars it counts (the setting when REC was pressed) */
static uint32_t seq_cin_at;             /* ... the clock's ticks when REC was pressed */
static uint32_t seq_cin_end;            /* ... ticks since the transport's start at which recording begins */
static uint8_t seq_cin_shown;           /* ... the beat the bar shows (0.. over the bars, 0xFF none yet) */
static uint8_t seq_cin_lit;             /* ... REC's LED (on for the first half of each beat) */
static uint8_t seq_cin_asked;           /* ... asked for (its bars) or ended (0) with its click: counts up, the bars in
                                         * seq_cin_click (fm1_ui.c tells the page, whose engine plays the click) */
static uint8_t seq_cin_click;
/* REC's count-in click (D-803): the engine's, on the analog output only (D-820), on the bars seq_cin_poll counts */
static void seq_cin_engine(uint32_t bars)
{
    eng_count_in(seq_cin_at, bars);
    seq_cin_click = (uint8_t)bars;
    seq_cin_asked++;
}
static uint8_t seq_thru_note[27];       /* a black key held on a drum track's page (#368): its note + 1 (0 none), sounding through */
static uint8_t seq_thru_mod[27];        /* ... the track it sounds through, let go there */
static int8_t seq_row_key = -1;         /* the black key held on a drum grid, its row picked (-1 none): OCT- / OCT+ move that */
static uint8_t seq_row_list;            /* ... row's feel offset, this row of the track's list (D-844, seq_row_offset) */
static uint8_t seq_row;                 /* the grid's selected row: a row of the drum bank shown, or the roll's (0 the top: its highest pitch) */
static uint8_t seq_roll_lo = 57;        /* the roll (#241): the pitch of its lowest row (0..120) */
static int8_t seq_roll_trk = -1;        /* the track its window was opened for (-1: open it again), and the patch then */
static uint32_t seq_roll_gen;
static uint32_t ent_keys;               /* the keys held while they are the armed track's keyboard (bit n: key n) */
static int8_t seq_held = -1;            /* the step whose white key is held (SELECT / the roll's K3 its chance, K1 / K2 its values), -1 none */
static uint8_t seq_fill;                /* FILL held (#674, D-830: SEQ held + FX, while FX is down; panel.c): FX's accent is not */
static uint32_t seq_held_notes[TRACK_NOTES_MAX];   /* the track's notes before the held step's press switched it */
static uint8_t seq_held_n;
static uint8_t seq_held_turned;         /* a knob turned while it is held (an FX press's switch is undone once; 1: none to undo) */
static uint8_t seq_held_tap;            /* the held step not used yet: its key's release switches its note (seq_held_note) */
static uint8_t seq_held_note;           /* ... the selected row's note when its key went down */
static uint8_t seq_lpg;                 /* P-locks (#524, #519 Q2, #1213): ALGO's stop with a step held, 0 its note (the grid,
                                         * K1..K3 as ever), n the n-th page of the devices the track drives (the page itself
                                         * shown, K1..K4 lock its rows on the held step); a new hold starts at 0 */
static uint32_t seq_lv_dev, seq_lv_pg;  /* the device page in focus before the lock view (ui.c seq_lv) took it */
static int8_t seq_shown_pos = -2;       /* the playhead as last drawn */
static uint8_t seq_page_armed;           /* 1 + the track the SEQ page armed on opening, changing the armed set (#582) */
static const char *seq_msg_due;         /* a key's message for the bar, shown by the loop's pass (a key never draws: D-228) */
static uint16_t seq_msg_ms;             /* ... its time on show (0: 800 ms) */
static char seq_msg_buf[28];            /* ... a message made up of a track's name */
static uint32_t seq_clear_at;           /* SEQ held + REC (#231): fm1_ms | 1 of the press that asked, 0 none */
static uint32_t seq_clear_gen;          /* ... the patch then */
static uint8_t seq_clear_trk;           /* ... the track it asked for */
static uint32_t seq_pen_ms;             /* fm1_ms | 1 of the last key that was the pen (SEL held: its release then opens
                                         * nothing, D-541), 0 none */
static uint32_t seq_shown_pat = 0xFFFFFFFFu;   /* the bar's pattern, queued pattern, song and entry as drawn */
static uint8_t seq_shown_mark = 0xFFu;  /* ... and its ARM / REC (seq_bar_mark) */
static uint8_t seq_shown_sr = 0xFFu;    /* ... and its STEP n (step record's cursor + 1, 0 none) */
static uint8_t seq_shown_lo = 0xFEu;    /* ... and the roll's pitches (its lowest; 0xFF a drum grid) */

/* step record (#532, D-804): its state. The chord's notes come from the keys held together; a note starts on the cursor's
 * step as its key goes down and ends on the cursor's step when let go (a tie moved the cursor meanwhile). Each write lays
 * the chord over the track's notes as they were when its first key went down (seq_held_notes: no step is held meanwhile) */
#define SR_BACK 22u                     /* black key 10 (D#5): back one step, that step cleared */
#define SR_NOTES (eng_steps_entry_memory() ? 128u : 27u)
static uint8_t sr_on;                   /* step record runs */
static uint8_t sr_k;                    /* the cursor: a step of the pattern */
static uint8_t sr_from;                 /* the step the chord's first note started on */
static uint8_t sr_wrap;                 /* the chord's tie has crossed the loop point (its steps run from sr_from round) */
#define SR_DRONE 0xFFu                  /* sr_end of a note tied round onto its own step: a drone */
static uint8_t sr_preview = 1;          /* audition piano-roll entry; SEL + FX toggles during step record */
static uint8_t sr_trk;                  /* the track it runs on, and the patch then (another one ends it) */
static uint32_t sr_gen;
static uint32_t sr_keys;                /* the keys of the chord held now (bit n: key n) */
static uint32_t sr_skip;                /* keys held as it started (REC's white key) or past a tie made drones: their
                                         * release is nobody's */
static uint8_t sr_n;                    /* the chord's notes: pitch, velocity, first and last step, keys holding it */
static uint8_t sr_legacy_note[27], sr_legacy_vel[27], sr_legacy_at[27], sr_legacy_end[27], sr_legacy_hold[27];
static uint8_t sr_legacy_of[27];
#define SR_FIELD(field) (eng_steps_entry_memory() ? eng_steps_entry_memory()->field : sr_legacy_##field)
#define sr_note SR_FIELD(note)
#define sr_vel SR_FIELD(vel)
#define sr_at SR_FIELD(at)
#define sr_end SR_FIELD(end)
#define sr_hold SR_FIELD(hold)
static uint32_t sr_key_count(uint32_t n)
{
    eng_step_entry_t *e = eng_steps_entry_memory();
    return e ? e->count[n] : 1u;
}
static void sr_key_count_set(uint32_t n, uint32_t count)
{
    eng_step_entry_t *e = eng_steps_entry_memory();
    if (e) e->count[n] = (uint8_t)count;
}
static uint8_t *sr_index(uint32_t n, uint32_t j)
{
    eng_step_entry_t *e = eng_steps_entry_memory();
    return e ? &e->of[n][j] : &sr_legacy_of[n];
}
static uint32_t seq_aud_count(uint32_t n)
{
    eng_step_entry_t *e = eng_steps_entry_memory();
    return e ? e->audition_count[n] : seq_thru_note[n] != 0u;
}
static uint32_t seq_aud_note(uint32_t n, uint32_t j)
{
    eng_step_entry_t *e = eng_steps_entry_memory();
    return e ? e->audition[n][j] : seq_thru_note[n] - 1u;
}
static void seq_aud_add(uint32_t n, uint32_t note)
{
    eng_step_entry_t *e = eng_steps_entry_memory();
    if (e) e->audition[n][e->audition_count[n]++] = (uint8_t)note;
    else seq_thru_note[n] = (uint8_t)(note + 1u);
}               /* each held key's note in the chord */
static void sr_stop(void);
/* A load can run during MIDI dispatch, before seq_poll. Never read a previous gesture from the new patch's storage. */
static int sr_guard(void)
{
    if (sr_on && sr_gen != eng_generation()) { sr_stop(); return 0; }
    return 1;
}

/* note key n (0 = F3) -> its white key's step on the page (0..15) or its black key's number (0..10: a row on the SEQ
 * page, a track with SEQ or REC held), else -1 */
static int seq_white(uint32_t n)
{
    static const int8_t W[12] = {0, -1, 1, -1, 2, -1, 3, 4, -1, 5, -1, 6};   /* from F: F F# G G# A A# B C C# D D# E */
    return n < 27u && W[n % 12u] >= 0 ? (int)(n / 12u) * 7 + W[n % 12u] : -1;
}
static int seq_black(uint32_t n)
{
    static const int8_t B[12] = {-1, 0, -1, 1, -1, 2, -1, -1, 3, -1, 4, -1};
    return n < 27u && B[n % 12u] >= 0 ? (int)(n / 12u) * 5 + B[n % 12u] : -1;
}

static int seq_module(void) { return eng_steps_module(seq_trk); }

/* a drum track (the #139 follow-up): the Drum map the selected track plays first (-1: none, a melodic track: the roll).
 * Its rows are one list (D-520, eng_steps_rows: every Drum map the track plays). The black keys 1..11 play 11 of them
 * from drum_bank's first row (bank b: rows 8b + 1 .. 8b + 11), so a kit of 11 rows or fewer has one bank; OCT on a device
 * page and the environment picks it (drum_bank_step). The grid shows 8 rows at a time, from seq_view's (D-521): SEL + OCT
 * picks it (and the keys' bank with it), a black key or SELECT picking a row past it shows the bank holding that row
 * (seq_row_show). A patch load sets both to the first (panel.c panel_patch_follow); a list with fewer banks shows its
 * last. seq_map loads the list; the row helpers load it again when the track or the patch changed since */
#define DRUM_KEYS 11u                           /* the black keys that play drum rows (seq_black 0..10) */
static uint8_t seq_rl_map[ENG_DRUM_LIST], seq_rl_row[ENG_DRUM_LIST], seq_rl_n;
static int seq_rl_mod = -2;                     /* the track the list is of (-1: none), in the patch of seq_rl_gen */
static uint32_t seq_rl_gen;
static uint8_t drum_bank, seq_view;
static uint32_t drum_bank_in(uint32_t n)
{
    uint32_t last = n > DRUM_KEYS ? (n - 1u) / ENG_DRUM_ROWS : 0u;
    return drum_bank < last ? drum_bank : last;
}
static uint32_t seq_view_in(uint32_t n)
{
    uint32_t last = n ? (n - 1u) / ENG_DRUM_ROWS : 0u;
    return seq_view < last ? seq_view : last;
}
/* the row of a list of n that black key b plays, -1 none (a white key, past the list's end) */
static int drum_key_row(uint32_t n, int b)
{
    uint32_t i = drum_bank_in(n) * ENG_DRUM_ROWS + (uint32_t)b;
    return b >= 0 && b < (int)DRUM_KEYS && i < n ? (int)i : -1;
}
static int seq_map(void)
{
    int mod = seq_module(), map = mod >= 0 ? eng_steps_drummap((uint32_t)mod) : -1;
    seq_rl_n = (uint8_t)(map >= 0 ? eng_steps_rows((uint32_t)mod, seq_rl_map, seq_rl_row) : 0u);
    seq_rl_mod = mod;
    seq_rl_gen = eng_generation();
    return map;
}
/* list row i's name (the binary's, else ROW i + 1) */
static void drum_row_name(const uint8_t *map, const uint8_t *row, uint32_t i, char *out)
{
    char num[8];
    if (m1_drum_name(map[i], row[i], out))
        return;
    fmt_int(num, (int32_t)i + 1);
    put(put(out, "ROW "), num)[0] = 0;
}
/* the grid's rows: the shown bank's, from list row seq_rl_first; how many (1..8, 0 for a list with none) */
static uint32_t seq_rl_first(void)
{
    if (seq_rl_mod != seq_module() || seq_rl_gen != eng_generation())
        (void)seq_map();
    return seq_view_in(seq_rl_n) * ENG_DRUM_ROWS;
}
static uint32_t seq_bank_rows(void)
{
    uint32_t f = seq_rl_first();
    return seq_rl_n - f < ENG_DRUM_ROWS ? seq_rl_n - f : ENG_DRUM_ROWS;
}
/* the grid shows list row i, picked (a black key, SELECT): the bank holding it, the row selected on it (D-521) */
static void seq_row_show(uint32_t i)
{
    seq_view = (uint8_t)(i / ENG_DRUM_ROWS);
    seq_row = (uint8_t)(i % ENG_DRUM_ROWS);
    ui_dirty = ui_dirty ? ui_dirty : 1;         /* (a bank changed: the names and cells, seq_grid_draw) */
}
#define ROW_NONE 0xFFu                  /* the note of a grid row past the list's end: none (it matches no note) */
/* list row i's note (a row past the list's end: ROW_NONE) */
static uint32_t seq_list_note(uint32_t i)
{
    int n;
    (void)seq_rl_first();
    if (i >= seq_rl_n)
        return ROW_NONE;
    n = eng_drummap_note(seq_rl_map[i], seq_rl_row[i]);
    return n < 0 ? STEP_NOTE : (uint32_t)n;
}
/* grid row r's note and name (map: the track's first Drum map) */
static uint32_t seq_row_note(int map, uint32_t r)
{
    (void)map;
    return seq_list_note(seq_rl_first() + r);
}
static void seq_row_name(int map, uint32_t r, char *out)
{
    uint32_t i = seq_rl_first() + r;
    (void)map;
    out[0] = 0;
    if (i < seq_rl_n)
        drum_row_name(seq_rl_map, seq_rl_row, i, out);
}
/* the note row r of the grid edits: a drum bank's row's, or the roll's pitch */
static uint32_t seq_grid_note(int map, uint32_t r) { return map >= 0 ? seq_row_note(map, r) : seq_roll_lo + 7u - r; }

/* the armed track's index among the Steps modules, -1 none */
static int seq_armed_trk(void)
{
    int t, a = eng_armed();
    for (t = 0; a >= 0 && t < eng_steps_count(); t++)
        if (eng_steps_module((uint32_t)t) == a)
            return t;
    return -1;
}
/* a module is in the armed set (#191) */
static int seq_mod_armed(int mod) { return mod >= 0 && mset_has(eng_arm_mask_get(), (uint32_t)mod); }
/* REC's LED: lit while REC is on, blinking on the beats of the count-in */
static int seq_rec_lit(void) { return seq_rec && (seq_cin != 2u || seq_cin_lit); }
/* the SEQ bar's mark: bit 0 the track shown armed (ARM / REC), bit 1 REC on (the bar red) */
static uint8_t seq_bar_mark(void) { return (uint8_t)(seq_mod_armed(seq_module()) | (seq_rec ? 2 : 0)); }
/* Piano-roll keys play notes outside step record, regardless of REC, transport or arming. */
static int seq_play_keys(void)
{
    return page == PAGE_SEQ && !sr_on && seq_module() >= 0 && seq_map() < 0;
}

/* A live take is reported separately from ordinary piano-roll playing. */
static int seq_kbd(void)
{
    return seq_rec && page == PAGE_SEQ && seq_mod_armed(seq_module()) && seq_map() < 0 && eng_transport_running();
}

/* the drum rows the black keys play here (D-520), as one list into map / row (ENG_DRUM_LIST each), the count: on the SEQ
 * page the drum grid's track's, elsewhere the keys' (eng_keys_rows); on the roll and in sandbox mode none */
static uint32_t drum_rows_now(uint8_t *map, uint8_t *row)
{
    uint32_t i;
    if (sb_on)
        return 0;
    if (page == PAGE_SEQ) {
        if (seq_map() < 0)
            return 0;
        for (i = 0; i < seq_rl_n; i++) {
            map[i] = seq_rl_map[i];
            row[i] = seq_rl_row[i];
        }
        return seq_rl_n;
    }
    return eng_keys_rows(map, row);
}
/* OCT- / OCT+ pick the keys' bank here (D-520) instead of the octave: a device page or the environment while the keys reach
 * more than 11 drum rows (the SEQ page: SEL held + OCT, the grid's bank, panel.c) */
static int drum_bank_oct(void)
{
    uint8_t map[ENG_DRUM_LIST], row[ENG_DRUM_LIST];
    return (page == 0 || page == PAGE_ENV) && drum_rows_now(map, row) > DRUM_KEYS;
}
/* the rows of n the bank control pages here, list rows *first .. the end returned - 1: on the SEQ page the grid's 8 while
 * its list has more than 8, elsewhere (the lock view too: a device page, P2) the black keys' 11 while they reach more than
 * 11; 0: no banks */
static uint32_t drum_shown(uint32_t n, uint32_t *first)
{
    uint32_t e, grid = page == PAGE_SEQ && !seq_lv;
    if (n <= (grid ? ENG_DRUM_ROWS : DRUM_KEYS))
        return 0;
    *first = (grid ? seq_view_in(n) : drum_bank_in(n)) * ENG_DRUM_ROWS;
    e = *first + (grid ? ENG_DRUM_ROWS : DRUM_KEYS);
    return e < n ? e : n;
}
/* those rows as words, "ROWS 9-16" ("ROWS 17" for one; the footer's octave slot, pages_ui.c foot_layout), 0 when there
 * are no banks */
static int drum_bank_label(char *out)
{
    uint8_t map[ENG_DRUM_LIST], row[ENG_DRUM_LIST];
    uint32_t first = 0, end = drum_shown(drum_rows_now(map, row), &first);
    char num[8];
    if (!end)
        return 0;
    fmt_int(num, (int32_t)first + 1);
    out = put(put(out, MSG_ROWS), num);
    if (end > first + 1u) {
        *out++ = '-';
        fmt_int(num, (int32_t)end);
        out = put(out, num);
    }
    *out = 0;
    return 1;
}

static int32_t seq_len(int mod)
{
    return mod < 0 ? 16 : clampi(eng_steps_len((uint32_t)mod), 1, TRACK_STEPS);   /* (the pattern's own length, else the track's) */
}

/* a number as two digits (a pattern, an entry: 01..64) */
static char *put2(char *p, int32_t v)
{
    v = clampi(v, 0, 99);
    *p++ = (char)('0' + v / 10);
    *p++ = (char)('0' + v % 10);
    *p = 0;
    return p;
}
/* the pattern state as the SEQ bar shows it: the selected track's pattern playing, the one it takes at the end of its pass
 * and, while a song plays, its song and entry (one word, to see a change) */
static uint32_t seq_pat_state(void)
{
    int mod = seq_module(), pl = mod >= 0 ? eng_pattern_playing((uint32_t)mod) : eng_pattern(), q = mod >= 0 ? eng_pattern_queued((uint32_t)mod) : -1;
    return (uint32_t)(pl & 0xFF) | (uint32_t)(q & 0xFF) << 8 | (uint32_t)eng_song() << 16 | (uint32_t)(mod >= 0 ? eng_song_entry((uint32_t)mod) & 0xFF : 0xFF) << 24;
}
/* " P03", " P03>P04" (waiting for the end of the pass), " S1 P03" (song 1 plays) */
static char *seq_pat_text(char *p)
{
    uint32_t st = seq_pat_state();
    int pl = (int)(st & 0xFFu), q = (int)(st >> 8 & 0xFFu);
    if (pl == 0xFF)
        return p;
    if (eng_song()) {
        p = put(p, " S");
        *p++ = (char)('0' + eng_song());
    }
    p = put2(put(p, " P"), pl + 1);
    if (q != 0xFF && q != pl)
        p = put2(put(p, ">P"), q + 1);
    return p;
}

/* the track's name as the bar shows it: its own, else STEPS n */
static void seq_name(uint32_t t, char *out)
{
    int mod = eng_steps_module(t);
    char num[8];
    if (mod >= 0)
        m1_track_name((uint32_t)mod, out);
    else
        out[0] = 0;
    if (!out[0]) {
        fmt_int(num, (int32_t)t + 1);
        put(put(out, "STEPS "), num)[0] = 0;
    }
}

/* a page of the selected track that exists, a track that exists (after a patch change, a len change) */
static void seq_clamp(void)
{
    int32_t pages;
    if (seq_trk >= (uint32_t)eng_steps_count())
        seq_trk = 0;
    pages = (seq_len(seq_module()) + 15) / 16;
    if (seq_pg >= pages)
        seq_pg = (uint8_t)(pages - 1);
}

/* the roll (#241): pitch p on the selected row. The view moves only if p is off screen (or `jump`), to the fixed page
 * of 8 pitches p is on (its lowest a multiple of 8: C3-G3, G#3-D#4 ..., D-809); a view SEL + SELECT moved stays while
 * p is on it */
static void seq_roll_show(int32_t p, int jump)
{
    p = clampi(p, 0, 127);
    if (jump || p < seq_roll_lo || p > seq_roll_lo + 7)
        seq_roll_lo = (uint8_t)clampi(p / 8 * 8, 0, 120);
    seq_row = (uint8_t)(seq_roll_lo + 7 - p);
}
/* the roll opened for the selected track, once per track and patch: on the page of its notes' median pitch, an empty
 * track on the page of C of the keys' octave. Changes state only (a key handler may call it) */
static void seq_roll_aim(int mod)
{
    const uint32_t *ws;
    int n, i;
    int32_t c = STEP_NOTE + 12 * octave;
    if (mod < 0 || (seq_roll_trk == (int8_t)seq_trk && seq_roll_gen == pages_gen()))
        return;
    seq_roll_trk = (int8_t)seq_trk;
    seq_roll_gen = pages_gen();
    n = eng_steps_notes((uint32_t)mod, &ws);
    if (n > 0) {                                 /* the lowest pitch with at least half the notes at or under it */
        int below = 0;
        for (c = 0; c < 127; c++) {
            for (i = 0; i < n; i++)
                below += ((ws[i] >> 12) & 127u) == (uint32_t)c;
            if (2 * below >= n)
                break;
        }
    }
    seq_roll_show(c, 1);
}

/* a step's new byte into the engine, the binary and the editor */
static void seq_put(int mod, uint32_t k, uint32_t b)
{
    m1_patch_step((uint32_t)mod, k, b);
    m1_track_now((uint32_t)mod);
}

/* ---- the key LEDs */

static void led_bit(uint8_t *a, uint32_t id, int on)   /* a key's bit in one of the HAL's LED arrays */
{
    uint32_t p, r;
    for (p = 0; p < FM1_NCOL; p++)
        for (r = 1; r < 5u; r++)
            if (FM1_KEYMAP[r][p] == (int8_t)id) {
                if (on)
                    a[p] |= (uint8_t)(1u << r);
                else
                    a[p] &= (uint8_t)~(1u << r);
            }
}

static void seq_leds_off(void)
{
    uint32_t n;
    for (n = 0; n < 27u; n++) {
        led_bit(fm1_led, 14u + n, 0);
        led_bit(fm1_led_dim, 14u + n, 0);
        led_bit(fm1_led_mid, 14u + n, 0);
    }
    fm1_led_key(BTN_REC, 0);
}

/* does step k of `mod` start this note */
static int seq_step_has(int mod, uint32_t k, uint32_t note)
{
    return eng_steps_note((uint32_t)mod, k, note) != 0u;
}

static void seq_leds(void)
{
    int mod = seq_module(), pos = mod >= 0 ? eng_steps_pos((uint32_t)mod) : -1;
    int blink = (fm1_ms / 200u) & 1u, kbd = seq_play_keys(), map = seq_map();
    uint32_t n, rows = 0, rn = mod >= 0 ? seq_grid_note(map, seq_row) : 0u, sel = seq_rl_first() + seq_row;
    if (mod >= 0) {                              /* the rows with notes, bit b: black key b's row (the roll's: 7 - b) */
        const uint32_t *ws;
        int i, nn = eng_steps_notes((uint32_t)mod, &ws), k;
        uint32_t r, note;
        for (r = 0; r < DRUM_KEYS; r++) {
            if (map >= 0)
                note = (k = drum_key_row(seq_rl_n, (int)r)) >= 0 ? seq_list_note((uint32_t)k) : ROW_NONE;
            else
                note = r < ENG_DRUM_ROWS ? seq_grid_note(map, 7u - r) : ROW_NONE;
            for (i = 0; i < nn && note != ROW_NONE; i++)
                if (((ws[i] >> 12) & 127u) == note && (int)(ws[i] & 63u) < seq_len(mod))
                    rows |= 1u << r;
        }
    }
    for (n = 0; n < 27u; n++) {
        int w = seq_white(n), b = seq_black(n), lit = 0, mid = 0, dim = 0;
        if (kbd || sr_on) {                      /* the armed track's keyboard, step record's: the keys held bright, every */
            uint32_t note = (uint32_t)clampi(53 + (int32_t)n + 12 * octave, 0, 127);   /* C dim (to find your place; */
            lit = (int)((sr_on ? sr_keys : ent_keys) >> n & 1u);                       /* a drum grid: its rows' keys) */
            dim = !lit && (sr_on && map >= 0 ? drum_key_row(seq_rl_n, b) >= 0 : note % 12u == 0u);
        } else if (mod >= 0 && b >= 0 && map >= 0) {   /* a drum track's rows: the keys' 11 (D-520), the selected one bright
                                                     * (blinking: the track or the row muted), the others with notes dim
                                                     * (blinking: the row muted, #1510) */
            int k = drum_key_row(seq_rl_n, b);
            int rm = k >= 0 && eng_steps_row_muted((uint32_t)mod, seq_list_note((uint32_t)k));
            if (k >= 0)
                lit = (uint32_t)k == sel && ((!eng_steps_muted((uint32_t)mod) && !rm) || blink), dim = (uint32_t)k != sel && (rows >> b & 1u) && (!rm || blink);
        } else if (mod >= 0 && b >= 0) {        /* the roll's rows on screen (black key 1 its bottom row, #387) */
            uint32_t row = 7u - (uint32_t)b;
            if (b < (int)ENG_DRUM_ROWS)
                lit = row == seq_row && (!eng_steps_muted((uint32_t)mod) || blink), dim = row != seq_row && (rows >> b & 1u);
        } else if (w >= 0 && mod >= 0) {        /* the selected row's notes on the page's steps */
            int k = seq_pg * 16 + w, on = k < seq_len(mod) && seq_step_has(mod, (uint32_t)k, rn);
            lit = on && k != pos;
            mid = !on && k == pos;
        }
        led_bit(fm1_led, 14u + n, lit);
        led_bit(fm1_led_mid, 14u + n, mid);
        led_bit(fm1_led_dim, 14u + n, dim);
    }
    fm1_led_key(BTN_REC, seq_rec_lit() || sr_on);   /* (step record: lit, REC ends it) */
}

/* ---- the panel */

static void seq_arm_shown(int opening);
static void seq_select(uint32_t t)
{
    if (t >= (uint32_t)eng_steps_count())
        return;
    sr_stop();                                   /* (another track: step record ends, D-808) */
    seq_trk = (uint8_t)t;
    seq_pg = 0;
    seq_held = -1;
    seq_lpg = 0;
    seq_row = 0;
    seq_view = drum_bank;                        /* (a drum grid shows the keys' bank) */
    seq_roll_trk = -1;                           /* (a roll opens around its notes again) */
    if (page != PAGE_SEQ)
        return;                                  /* (from another page: the caller's page_set draws the SEQ page whole) */
    seq_arm_shown(0);                            /* (ALGO: the track shown is the one armed, #395; REC on: it records) */
    header_draw();
    ui_dirty = 2;
}

/* SELECT with no step held (the owner, 2026-10-23): a drum grid's selected row, d rows down, clamped at the first and the
 * last row (no wrap; REC on or off), through every row of the list: past the bank shown the grid shows the next or the
 * previous one (the owner, 2026-11-27, "option a", D-521). The roll (the owner, 2026-11-02, D-809): its view d pages of
 * 8 pitches down (a fixed page stays one; a view moved by a pitch keeps that offset), with SEL held (fine) d pitches; the
 * selected row stays on its screen row, so its black key stays. Only the two names are redrawn, or a scroll's rows or a
 * bank's (seq_grid_draw) */
static void seq_row_step(int32_t d, int fine)
{
    int mod = seq_module();
    if (mod >= 0 && seq_map() < 0) {
        seq_roll_aim(mod);
        seq_roll_lo = (uint8_t)clampi((int32_t)seq_roll_lo - (fine ? d : 8 * d), 0, 120);
    } else if (mod >= 0 && seq_rl_n)
        seq_row_show((uint32_t)clampi((int32_t)(seq_rl_first() + seq_row) + d, 0, (int32_t)seq_rl_n - 1));
    ui_dirty = ui_dirty ? ui_dirty : 1;
}

/* SEQ / REC held + a black key past the patch's tracks: say so, instead of nothing (#179: on a drum track's page the black
 * keys are its rows, but held with SEQ or REC they count tracks, black key 1 = track 1) */
static int seq_no_track(int b)
{
    char m[24], num[8];
    if (b >= 0 && b < eng_steps_count())
        return 0;
    if (!eng_steps_count()) {
        ui_msg(MSG_NO_STEPS, 1000);
        return 1;
    }
    fmt_int(num, b + 1);
    put(put(m, MSG_NO_TRACK), num)[0] = 0;
    ui_msg(m, 1000);
    return 1;
}

/* a mute or an arm changed: redrawn in place, nothing cleared first (#179). On the SEQ page its track line and, after the
 * message, the bar; the device pages' info line (the arm) is drawn on every redraw. seq_rec_off's 2 (recording ended,
 * the page's layout changes) stays. */
static void seq_track_redraw(void)
{
    if (!ui_dirty)
        ui_dirty = 1;
}

/* the solo (D-849): the track soloed (its index, -1 none), the tracks muted before it (bit t: track t) and the patch then.
 * A drum row's solo (#1510, D-1552): seq_solo the track, seq_solo_row its list row (-1: a track's solo), seq_solo_was the
 * list rows muted before it (bit i: list row i) */
static int8_t seq_solo = -1, seq_solo_row = -1;
static uint32_t seq_solo_was, seq_solo_gen;

/* the track SEQ held + a key acts on by its rows (#1510, D-1552: on a drum-grid track the gestures mute and solo its
 * rows instead of tracks): the SEQ page's track while it drives a Drum map (its rows loaded, seq_map), else -1 */
static int seq_rows_mod(void)
{
    int mod = seq_module();
    return mod >= 0 && seq_map() >= 0 && seq_rl_n ? mod : -1;
}
/* list row i is past the drum list: say so (NO ROW n), as seq_no_track for tracks */
static int seq_no_row(uint32_t i)
{
    char m[24], num[8];
    if (i < seq_rl_n)
        return 0;
    fmt_int(num, (int32_t)i + 1);
    put(put(m, MSG_NO_ROW), num)[0] = 0;
    ui_msg(m, 1000);
    return 1;
}
/* the row's mute changed: its new state to the editor (MUTE_NOW carries the rows), the bar says so, the grid redraws */
static void seq_row_said(int mod, uint32_t i, const char *what)
{
    char m[32], name[16];
    m1_mute_now((uint32_t)mod, eng_steps_muted((uint32_t)mod));
    drum_row_name(seq_rl_map, seq_rl_row, i, name);
    name[ENG_DRUM_NAME] = 0;
    put(put(m, name), what)[0] = 0;
    ui_msg(m, 1000);
    if (page == PAGE_SEQ)
        seq_track_redraw();
}
/* SEQ held + black key n on a drum-grid track (any page, #1510, D-1552): the row that key plays (D-520: the keys' bank)
 * muted / unmuted; a solo on ends, its mutes as they are now */
static void seq_row_mute_key(int mod, uint32_t n)
{
    int b = seq_black(n), k = drum_key_row(seq_rl_n, b);
    uint32_t note;
    if (k < 0) {
        (void)seq_no_row(drum_bank_in(seq_rl_n) * ENG_DRUM_ROWS + (uint32_t)b);
        return;
    }
    seq_solo = -1;
    note = seq_list_note((uint32_t)k);
    eng_steps_row_mute((uint32_t)mod, note, !eng_steps_row_muted((uint32_t)mod, note));
    seq_row_said(mod, (uint32_t)k, eng_steps_row_muted((uint32_t)mod, note) ? MSG_MUTED : MSG_ON);
}
/* SEQ held + white key n on a drum-grid track (any page, #1510, D-1552): row n of the keys' bank soloed (white key 1 its
 * first row, as black key 1: rows 8b + 1 .. 8b + 16), every other row of the list muted (a row of the same note plays
 * with it). Again on the row this FM-1 soloed (the same track and patch): the row mutes from before the solo back.
 * Another row's solo moves the solo, the mutes from before kept */
static void seq_row_solo_key(int mod, uint32_t n)
{
    uint32_t i = drum_bank_in(seq_rl_n) * ENG_DRUM_ROWS + (uint32_t)seq_white(n), j, note, now = 0, rows[4];
    int had, off;
    if (seq_no_row(i))
        return;
    note = seq_list_note(i);
    for (j = 0; j < seq_rl_n; j++)
        now |= (uint32_t)eng_steps_row_muted((uint32_t)mod, seq_list_note(j)) << j;
    had = seq_solo == (int8_t)seq_trk && seq_solo_row >= 0 && seq_solo_gen == eng_generation();
    off = had && seq_solo_row == (int8_t)i;
    if (off)
        seq_solo = -1;
    else {
        if (!had)
            seq_solo_was = now;
        seq_solo = (int8_t)seq_trk;
        seq_solo_row = (int8_t)i;
        seq_solo_gen = eng_generation();
    }
    (void)eng_steps_row_mutes_get((uint32_t)mod, rows);
    for (j = 0; j < seq_rl_n; j++) {             /* (the soloed note last: a row sharing it plays) */
        uint32_t nj = seq_list_note(j), on = off ? seq_solo_was >> j & 1u : nj != note;
        rows[nj >> 5] = on ? rows[nj >> 5] | 1u << (nj & 31u) : rows[nj >> 5] & ~(1u << (nj & 31u));
    }
    if (!off)
        rows[note >> 5] &= ~(1u << (note & 31u));
    eng_steps_row_mutes((uint32_t)mod, rows);
    seq_row_said(mod, i, off ? MSG_SOLO_OFF : MSG_SOLO);
}

/* SEQ held + a black key (any page): that track muted / unmuted; a solo on ends, its mutes as they are now. On a
 * drum-grid track the key's row instead (seq_row_mute_key) */
static void seq_mute_key(uint32_t n)
{
    int b = seq_black(n), mod = seq_rows_mod();
    char m[24], name[TRACK_NAME_MAX + 8];
    if (mod >= 0) {
        seq_row_mute_key(mod, n);
        return;
    }
    if (seq_no_track(b))
        return;
    seq_solo = -1;
    mod = eng_steps_module((uint32_t)b);
    eng_steps_mute((uint32_t)mod, !eng_steps_muted((uint32_t)mod));
    m1_mute_now((uint32_t)mod, eng_steps_muted((uint32_t)mod));
    seq_name((uint32_t)b, name);
    put(put(m, name), eng_steps_muted((uint32_t)mod) ? MSG_MUTED : MSG_ON)[0] = 0;
    ui_msg(m, 1000);
    if (page == PAGE_SEQ)                        /* (no other page shows mutes) */
        seq_track_redraw();
}

/* SEQ held + white key n (any page, D-849): track n soloed, every other track muted through the mute (the editor follows:
 * MUTE_NOW). Again on the track this FM-1 soloed (the same patch): the mutes from before the solo back. Another track's
 * solo moves the solo, the mutes from before kept. On a drum-grid track a row's solo instead (seq_row_solo_key) */
static void seq_solo_key(uint32_t n)
{
    int w = seq_white(n), t, nt = eng_steps_count(), off, mod = seq_rows_mod();
    uint32_t now = 0, want, had;
    char m[32], name[TRACK_NAME_MAX + 8];
    if (mod >= 0) {
        seq_row_solo_key(mod, n);
        return;
    }
    if (seq_no_track(w))
        return;
    for (t = 0; t < nt; t++)
        now |= (uint32_t)(eng_steps_muted((uint32_t)eng_steps_module((uint32_t)t)) != 0) << t;
    had = seq_solo >= 0 && seq_solo_row < 0 && seq_solo_gen == eng_generation();
    off = had && seq_solo == w;
    if (off) {
        want = seq_solo_was;
        seq_solo = -1;
    } else {
        if (!had)
            seq_solo_was = now;
        seq_solo = (int8_t)w;
        seq_solo_row = -1;
        seq_solo_gen = eng_generation();
        want = ((nt >= 32 ? ~0u : (1u << nt) - 1u)) & ~(1u << w);
    }
    for (t = 0; t < nt; t++)
        if ((want >> t & 1u) != (now >> t & 1u)) {
            mod = eng_steps_module((uint32_t)t);
            eng_steps_mute((uint32_t)mod, (int)(want >> t & 1u));
            m1_mute_now((uint32_t)mod, (int)(want >> t & 1u));
        }
    seq_name((uint32_t)w, name);
    put(put(m, name), off ? MSG_SOLO_OFF : MSG_SOLO)[0] = 0;
    ui_msg(m, 1000);
    if (page == PAGE_SEQ)
        seq_track_redraw();
}

static void seq_sync(int mod);

/* the track's notes as they are before a press switches one (a knob turned on the held step brings them back) */
static void seq_held_keep(int mod)
{
    const uint32_t *ws;
    int i, nn = eng_steps_notes((uint32_t)mod, &ws);
    seq_held_n = (uint8_t)(nn > 0 ? nn : 0);
    for (i = 0; i < nn; i++)
        seq_held_notes[i] = ws[i];
    seq_held_turned = 0;
}

/* the note of `note` that sounds on step k without starting there (a note through it, across the loop point too on a
 * pattern of `len` steps), its index; -1 none */
static int seq_through(const uint32_t *ws, int nn, uint32_t k, uint32_t note, uint32_t len)
{
    int i;
    for (i = 0; i < nn; i++)
        if (((ws[i] >> 12) & 127u) == note && eng_note_through(ws[i], k, len))
            return i;
    return -1;
}

/* the roll's white key (#241): the selected pitch's note on step k on / off; a press on a step its note runs through cuts
 * that note before it and starts one there */
static void seq_roll_toggle(int mod, uint32_t k, uint32_t note, uint32_t vel)
{
    uint32_t w[TRACK_NOTES_MAX], len = (uint32_t)seq_len(mod);
    const uint32_t *ws;
    int i, nn = eng_steps_notes((uint32_t)mod, &ws), t = seq_through(ws, nn, k, note, len);
    if (t < 0) {
        eng_steps_toggle((uint32_t)mod, k, note, vel);
        return;
    }
    for (i = 0; i < nn; i++)
        w[i] = ws[i];
    w[t] = eng_note_cut_before(w[t], k, len);
    (void)eng_steps_put_notes((uint32_t)mod, w, (uint32_t)nn);
    eng_steps_toggle((uint32_t)mod, k, note, vel);
}

/* the held step's pending switch (a white key's press, not used yet) done now: its key let go, or another white key
 * pressed (the owner's 1.9.0 device check, 2026-11-03) */
static void seq_held_tap_done(int mod)
{
    if (!seq_held_tap)
        return;
    seq_held_tap = 0;
    if (mod < 0 || seq_held < 0 || seq_held >= seq_len(mod))
        return;
    seq_roll_toggle(mod, (uint32_t)seq_held, seq_held_note, STEP_VEL);
    seq_sync(mod);
}

/* LFO held + a white key (the roll, #241; a drum track, #368; the rule of 2026-10-28; #384): the selected row's note
 * around step k, in grid order on the pattern's `len` steps. On a step a note of that row runs through (after its start,
 * or across the loop point): k its last step already, the note is one step again (TIE OFF), else it now ends on k
 * (TIED). Else the row's last note starting before k ends on k (one press ties step 1 to 16), a note of its own starting
 * on k joining it (TIED). With no note of the row before k the tie wraps round the loop: the row's last note is tied
 * across the loop point to end on k (TIED), or, starting on k itself, becomes a drone that never starts again (DRONE; a
 * drone there already: one step again, TIE OFF). No note in the row: NOTHING TO TIE (not inlined: its notes off
 * panel_key's frame, #1452) */
static __attribute__((noinline)) void seq_roll_tie(int mod, uint32_t k, uint32_t note)
{
    uint32_t w[TRACK_NOTES_MAX], len = (uint32_t)seq_len(mod);
    const uint32_t *ws;
    int i, m, nn = eng_steps_notes((uint32_t)mod, &ws), t = seq_through(ws, nn, k, note, len), prev = -1, wrap;
    for (i = 0; i < nn; i++)
        w[i] = ws[i];
    if (t >= 0) {                                /* inside a note: it ends on k, or (k its last step) is one step again */
        uint32_t at = w[t] & 63u, n = ((w[t] >> 6) & 63u) + 1u;
        uint32_t last = (w[t] & ENG_NOTE_WRAP) && at + n > len ? at + n - len - 1u : at + n - 1u;
        if (!eng_note_drone(w[t]) && k == last) {
            w[t] &= ~(ENG_NOTE_WRAP | 63u << 6);
            seq_msg_due = MSG_TIE_OFF;
        } else {
            w[t] = eng_note_end_on(w[t], k, len);
            seq_msg_due = MSG_TIED;
        }
    } else {
        for (i = 0; i < nn; i++)                 /* the row's last note starting before k */
            if (((w[i] >> 12) & 127u) == note && (w[i] & 63u) < k && (prev < 0 || (w[i] & 63u) > (w[prev] & 63u)))
                prev = i;
        wrap = prev < 0;
        if (wrap)                                /* none: the row's last note, whose tie wraps round the loop */
            for (i = 0; i < nn; i++)
                if (((w[i] >> 12) & 127u) == note && (w[i] & 63u) < len && (prev < 0 || (w[i] & 63u) > (w[prev] & 63u)))
                    prev = i;
        if (prev < 0) {
            seq_msg_due = MSG_NOTHING_TO_TIE;
            return;
        }
        if ((w[prev] & 63u) == k) {              /* the last note starts on k: a drone, or one step again */
            if (eng_note_drone(w[prev])) {
                w[prev] &= ~(ENG_NOTE_WRAP | 63u << 6);
                seq_msg_due = MSG_TIE_OFF;
            } else {
                w[prev] |= ENG_NOTE_WRAP | 63u << 6;
                seq_msg_due = MSG_DRONE;
            }
            (void)eng_steps_put_notes((uint32_t)mod, w, (uint32_t)nn);
            return;
        }
        {
            uint32_t at = w[prev] & 63u, extra = 0, n;
            for (i = m = 0; i < nn; i++) {       /* a note of its own on k joins it */
                if (i != prev && ((w[i] >> 12) & 127u) == note && (w[i] & 63u) == k) {
                    extra = (w[i] >> 19 & 127u) ? (w[i] >> 6) & 63u : extra;   /* (not its condition word, #674) */
                    continue;
                }
                w[m++] = w[i];
                if (i == prev)
                    prev = m - 1;
            }
            nn = m;
            w[prev] = eng_note_end_on(w[prev], k, len);
            n = ((w[prev] >> 6) & 63u) + 1u + extra;
            if (wrap ? n > len : at + n > TRACK_STEPS)
                n = wrap ? len : TRACK_STEPS - at;
            w[prev] = (w[prev] & ~(63u << 6)) | (n - 1u) << 6;
        }
        seq_msg_due = MSG_TIED;
    }
    (void)eng_steps_put_notes((uint32_t)mod, w, (uint32_t)nn);
}

/* LFO + FX with no step held, outside step record (#384, D-819: the owner's ruling of 2026-11-04): the selected row's
 * first note becomes a drone, the row's other notes go (DRONE); a row that is one drone already is an ordinary one-step
 * note on that step again (DRONE OFF); a row without notes: NOTHING TO DRONE (track.ts droneRow). Into the engine: the
 * track's module, -1 nothing done (its notes in a frame of its own, not under seq_sync: #1452) */
static __attribute__((noinline)) int seq_row_drone_put(void)
{
    uint32_t w[TRACK_NOTES_MAX], note;
    const uint32_t *ws;
    int mod = seq_module(), i, m, nn, first = -1, count = 0;
    if (mod < 0 || seq_held >= 0)
        return -1;
    note = seq_grid_note(seq_map(), seq_row);
    nn = eng_steps_notes((uint32_t)mod, &ws);
    for (i = 0; i < nn; i++)
        if (((ws[i] >> 12) & 127u) == note) {
            count += (ws[i] >> 19 & 127u) != 0u; /* (a condition word, #674, is no note) */
            if (first < 0 || (ws[i] & 63u) < (ws[first] & 63u))
                first = i;
        }
    if (first < 0) {
        seq_msg_due = MSG_NOTHING_TO_DRONE;
        return -1;
    }
    for (i = m = 0; i < nn; i++)
        if (i == first) {
            uint32_t x = ws[i];
            if (count == 1 && eng_note_drone(x)) {
                w[m++] = x & ~(ENG_NOTE_WRAP | 63u << 6);
                seq_msg_due = MSG_DRONE_OFF;
            } else {
                w[m++] = x | ENG_NOTE_WRAP | 63u << 6;
                seq_msg_due = MSG_DRONE;
            }
        } else if (((ws[i] >> 12) & 127u) != note || (!(ws[i] >> 19 & 127u) && !((ws[i] ^ ws[first]) & 0x7F03Fu)))   /* (its
                                                     * condition and timing words stay: #674, #675) */
            w[m++] = ws[i];
    (void)eng_steps_put_notes((uint32_t)mod, w, (uint32_t)m);
    return mod;
}
static void seq_row_drone(void)
{
    int mod = seq_row_drone_put();
    if (mod < 0)
        return;
    seq_sync(mod);
    ui_dirty = ui_dirty ? ui_dirty : 1;
}

/* SEL held + a key on the roll (#241): the pen. The selected row is that key's pitch (the keys' octave; off screen: the
 * view shows its fixed page, D-809), and the pitch sounds */
static void seq_pen(int mod, uint32_t n)
{
    int32_t note = clampi(53 + (int32_t)n + 12 * octave, 0, 127);
    seq_pen_ms = fm1_ms | 1u;
    seq_roll_show(note, 0);
    if (!sr_on || sr_preview)
        (void)eng_steps_hit_note((uint32_t)mod, (uint32_t)note, 0, 0);
}

/* a black key let go that sounded through a drum track (#368): its note ends (recording: it is recorded now), and it no
 * longer holds its row for OCT (seq_row_key) */
static void seq_thru_up(uint32_t n)
{
    if ((int)n == seq_row_key)
        seq_row_key = -1;
    if (n < 27u) {
        for (uint32_t j = 0; j < seq_aud_count(n); j++) {
            uint32_t note = seq_aud_note(n, j), held = 0;
            for (uint32_t k = 0; k < 27u; k++) if (k != n)
                for (uint32_t z = 0; z < seq_aud_count(k); z++)
                    if (seq_thru_mod[k] == seq_thru_mod[n] && seq_aud_note(k, z) == note) held = 1;
            if (!held) eng_steps_thru(seq_thru_mod[n], note, 0);
        }
        eng_step_entry_t *e = eng_steps_entry_memory();
        if (e) e->audition_count[n] = 0;
        else seq_thru_note[n] = 0;
    }
    if (n < 27u && seq_thru_note[n]) {
        eng_steps_thru(seq_thru_mod[n], seq_thru_note[n] - 1u, 0);
        seq_thru_note[n] = 0;
    }
}

/* ---- step record (#532, D-804..D-808) */

/* the note key n writes in step record on this grid: the roll its own pitch at the keys' octave; a drum grid as the keys
 * reach a Drum map everywhere (panel.c panel_key, the live take's rule, D-805): black keys 1..11 their rows (D-520),
 * another key its own note when the map repeats its rows, else nothing (-1) */
static int sr_pitch(int map, uint32_t n)
{
    int k = drum_key_row(seq_rl_n, seq_black(n)), own = clampi(53 + (int32_t)n + 12 * octave, 0, 127);
    if (map < 0)
        return own;
    if (k >= 0)
        return (int)seq_list_note((uint32_t)k);
    return eng_drummap_repeat((uint32_t)map) ? own : -1;
}

/* steps from..to replaced (with chord and its tie across the loop point, sr_wrap: from round to `to`): the notes in
 * seq_held_notes (the track as it was) less those starting on them, one starting before `from` and sounding into it ending
 * before it (a tie through a written step is cut, as a plain white key cuts it, D-531), plus the chord's notes (with
 * chord: a note still held ends on the cursor's step; one ending before its start is tied across the loop point, D-807;
 * SR_DRONE a drone, D-819). Into the engine: 1, 0 not (sr_put's first half: its notes in a frame of its own, not under
 * seq_sync, #1452) */
static __attribute__((noinline)) int sr_write(int mod, uint32_t from, uint32_t to, int chord)
{
    uint32_t w[TRACK_NOTES_MAX];
    uint32_t i, m = 0, len = (uint32_t)seq_len(mod);
    for (i = 0; i < seq_held_n; i++) {
        uint32_t x = seq_held_notes[i], at = x & 63u;
        if (chord && sr_wrap ? to >= from || at >= from || at <= to : at >= from && at <= to)
            continue;
        if (eng_note_through(x, from, len))      /* (across the loop point too, #384) */
            x = eng_note_cut_before(x, from, len);
        w[m++] = x;
    }
    if (chord && m + sr_n > TRACK_NOTES_MAX) { ui_msg("TRACK FULL: 256 NOTES", 1500); return 0; }
    for (i = 0; chord && i < sr_n; i++) {
        uint32_t end = sr_hold[i] ? sr_k : sr_end[i], at = sr_at[i];
        uint32_t t = end == SR_DRONE ? 63u << 6 | ENG_NOTE_WRAP : end < at ? (len - at + end) << 6 | ENG_NOTE_WRAP : (end - at) << 6;
        w[m++] = at | t | (uint32_t)sr_note[i] << 12 | (uint32_t)sr_vel[i] << 19;
    }
    if (!eng_steps_put_notes((uint32_t)mod, w, m)) {
        seq_msg_due = MSG_NOTE_MEMORY_FULL;
        return 0;
    }
    return 1;
}
/* sr_write's notes into the engine, then the patch and the editor (TRACK_NOW) */
static int sr_put(int mod, uint32_t from, uint32_t to, int chord)
{
    if (!sr_guard() || !sr_write(mod, from, to, chord)) return 0;
    seq_sync(mod);
    ui_dirty = ui_dirty ? ui_dirty : 1;
    return 1;
}

/* step k made a rest: its notes go, a note sounding into it ends before it */
static void sr_clear(int mod, uint32_t k)
{
    seq_held_keep(mod);
    sr_put(mod, k, k, 0);
}

/* the cursor d steps on (a negative d back), wrapping at the pattern's ends; the view shows its 16 steps (D-806) */
static void sr_move(int mod, int32_t d)
{
    int32_t len = seq_len(mod), k = ((int32_t)sr_k + d) % len;
    if (k < 0)
        k += len;
    sr_k = (uint8_t)k;
    if (seq_pg != k / 16) {
        seq_pg = (uint8_t)(k / 16);
        ui_dirty = ui_dirty < 2u ? 1 : 2;       /* (the grid redraws its cells in place) */
    }
    ui_dirty = ui_dirty ? ui_dirty : 1;
}

/* step record starts on step k (D-804); key: the white key REC held went down on (its release is nobody's), -1 none.
 * The caller ends REC's recording first (D-808): the keys would be recorded twice */
static void sr_start(int k, int key)
{
    int mod = seq_module();
    if (mod < 0 || k < 0 || k >= seq_len(mod))
        return;
    sr_on = 1;
    sr_k = (uint8_t)k;
    sr_keys = 0;
    sr_n = 0;
    sr_skip = key >= 0 ? 1u << key : 0u;
    sr_trk = seq_trk;
    sr_gen = eng_generation();
    seq_held = -1;
    sr_move(mod, 0);                             /* (the view shows the cursor's 16 steps) */
    ui_dirty = ui_dirty ? ui_dirty : 1;
}

/* step record ends (HOME, SEQ, REC, ALGO, another page or patch): a chord still held is not written; its keys sound
 * until let go */
static void sr_stop(void)
{
    if (!sr_on)
        return;
    sr_on = 0;
    sr_skip = 0;
    sr_keys = 0;
    sr_n = 0;
    if (!ui_dirty)
        ui_dirty = 1;
}

/* LFO in step record (panel.c): no key held, a rest and on one; keys held, the tie: the notes still held go on through
 * the next step and the cursor moves there, from the pattern's last step across the loop point to step 1 (D-807, as the
 * drum grid's tie, D-531). A held note the tie brings round onto its own step is a drone (DRONE, D-819); once every held
 * note is one the chord is written, the held keys' releases then do nothing and the cursor stays on that step */
static void sr_lfo(void)
{
    if (!sr_guard()) return;
    int mod = seq_module();
    uint32_t i, held;
    if (mod < 0)
        return;
    if (!sr_keys) {
        sr_clear(mod, sr_k);
        sr_move(mod, 1);
        return;
    }
    sr_k = (uint8_t)(((int32_t)sr_k + 1) % seq_len(mod));
    sr_wrap |= !sr_k;
    for (i = 0, held = 0; i < sr_n; i++)
        if (sr_hold[i] && sr_at[i] == sr_k) {
            sr_hold[i] = 0;
            sr_end[i] = SR_DRONE;
            seq_msg_due = MSG_DRONE;
        } else
            held |= sr_hold[i];
    sr_put(mod, sr_from, sr_k, 1);
    if (!held) {
        sr_skip |= sr_keys;
        sr_keys = 0;
        sr_n = 0;
    }
    sr_move(mod, 0);                             /* (the view follows the cursor) */
}

/* K4 in step record: the cursor, nothing written (not while a chord is held: its notes started where it was) */
static void sr_knob(int32_t clicks)
{
    if (!sr_guard()) return;
    int mod = seq_module();
    if (mod >= 0 && !sr_keys && clicks)
        sr_move(mod, clicks);
}

/* a key in step record (seq_key). A press sounds its note through the track and joins the chord on the cursor's step;
 * the last release writes the chord and moves the cursor on. Black key 10 (no chord held): back one step, cleared; on a
 * drum grid whose black key 10 plays a row (D-520) that row instead, and SEL held + black key 10 the step back */
static void sr_key(uint32_t n, int down)
{
    if (!sr_guard()) return;
    int mod = seq_module(), p, map = seq_map();
    uint32_t bit = 1u << n, i;
    if (sr_skip & bit) {
        if (!down) {
            sr_skip &= ~bit;
            seq_thru_up(n);
        }
        return;
    }
    if (mod < 0)
        return;
    if (n == SR_BACK && !(sr_keys & bit)
        && (!down || map < 0 || drum_key_row(seq_rl_n, seq_black(n)) < 0 || (panel_held >> BTN_PEN & 1u))) {
        if (down && (panel_held >> BTN_PEN & 1u))
            seq_pen_ms = fm1_ms | 1u;            /* (SEL's release then does not open the SONG page) */
        if (down && !sr_keys) {
            sr_move(mod, -1);
            sr_clear(mod, sr_k);
        }
        return;
    }
    if (!down) {
        if (!(sr_keys & bit)) {
            seq_thru_up(n);                      /* (a key held from before step record: its note ends) */
            return;
        }
        sr_keys &= ~bit;
        seq_thru_up(n);
        for (uint32_t j = 0; j < sr_key_count(n); j++) {
            i = *sr_index(n, j);
            if (i < sr_n && sr_hold[i] && !--sr_hold[i]) sr_end[i] = sr_k;
        }
        sr_key_count_set(n, 0);
        if (!sr_keys) {                          /* the last key let go: the chord written, the cursor on one */
            int wrote = sr_put(mod, sr_from, sr_k, 1);
            sr_n = 0;
            if (wrote) sr_move(mod, 1);
        }
        return;
    }
    if ((p = sr_pitch(seq_map(), n)) < 0)
        return;                                  /* (a drum grid's key that reaches no row: silent, D-805) */
    if (map < 0 && (p < seq_roll_lo || p > seq_roll_lo + 7)) {
        seq_roll_show(p, 0);                     /* a note off the roll's view: the view moves to its page, as the pen's
                                                  * (#582, D-809), so its pitch and its tie show */
        ui_dirty = ui_dirty ? ui_dirty : 1;
    } else if (map >= 0 && drum_key_row(seq_rl_n, seq_black(n)) >= 0)
        seq_row_show((uint32_t)drum_key_row(seq_rl_n, seq_black(n)));   /* (a row past the bank shown: its bank, D-521) */
    if (!sr_keys) {                              /* a new chord on the cursor's step, over the track as it is now */
        sr_n = 0;
        sr_from = sr_k;
        sr_wrap = 0;
        seq_held_keep(mod);
    }
    uint8_t notes[8];
    uint32_t count = eng_steps_input_notes((uint32_t)mod, (uint32_t)p, notes), need = 0, j;
    /* Accept the whole gesture or none; never silently record half a chord. */
    for (j = 0; j < count; j++) {
        for (i = 0; i < sr_n && !(sr_note[i] == notes[j] && sr_at[i] == sr_k); i++);
        if (i == sr_n) need++;
    }
    if (sr_n + need > SR_NOTES) { ui_msg("CHORD FULL", 1500); return; }
    seq_thru_up(n);
    sr_key_count_set(n, count);
    seq_thru_mod[n] = (uint8_t)mod;
    for (j = 0; j < count; j++) {
        for (i = 0; i < sr_n && !(sr_note[i] == notes[j] && sr_at[i] == sr_k); i++);
        if (i == sr_n) {
            sr_note[i] = notes[j]; sr_at[i] = sr_k; sr_hold[i] = 0; sr_n++;
        }
        sr_vel[i] = (panel_held >> BTN_ACC & 1u) ? ACCENT_VEL : STEP_VEL;
        sr_hold[i]++;
        *sr_index(n, j) = (uint8_t)i;
        if (seq_map() >= 0 || sr_preview) {
            uint32_t held = 0;
            for (uint32_t k = 0; k < 27u; k++)
                for (uint32_t z = 0; z < seq_aud_count(k); z++)
                    if (seq_thru_mod[k] == (uint8_t)mod && seq_aud_note(k, z) == notes[j]) held = 1;
            if (!held) eng_steps_thru((uint32_t)mod, notes[j], sr_vel[i]);
            seq_aud_add(n, notes[j]);
        }
    }
    sr_keys |= bit;
}

/* Toggling preview does not write, move the cursor, or change the held chord. */
static void sr_preview_toggle(void)
{
    if (!sr_guard()) return;
    uint32_t n;
    sr_preview = !sr_preview;
    if (!sr_preview)
        for (n = 0; n < 27u; n++)
            if (sr_keys >> n & 1u)
                seq_thru_up(n);
    seq_pen_ms = fm1_ms | 1u;                     /* SEL's release must not open SONG */
    ui_msg(sr_preview ? MSG_NOTE_PREVIEW_ON : MSG_NOTE_PREVIEW_OFF, 1500);
    ui_dirty = ui_dirty ? ui_dirty : 1;
}

/* Step-record keys, or drum-grid rows and steps. Piano-roll playing is handled by panel_key. */
static void seq_key(uint32_t n, int down)
{
    int w = seq_white(n), b = seq_black(n), mod = seq_module(), map = seq_map();
    int fx = (int)(panel_held >> BTN_ACC & 1u) && !seq_fill;
    if (sr_on) {                                 /* (on the roll SEL held + any key is the pen, D-804: nothing written) */
        if (down && mod >= 0 && map < 0 && (panel_held >> BTN_PEN & 1u)) {
            seq_roll_aim(mod);
            seq_pen(mod, n);
            ui_dirty = ui_dirty ? ui_dirty : 1;
            return;
        }
        sr_key(n, down);
        return;
    }
    if (map < 0)
        return;                                  /* melodic keys belong to panel_key outside step record */
    if (!down) {
        if (w >= 0 && seq_held == seq_pg * 16 + w) {
            seq_held_tap_done(mod);              /* (a tap: its step switched now; a step used while held: nothing) */
            seq_held = -1;
            ui_dirty = ui_dirty ? ui_dirty : 1;  /* (the hint line: no step held, #450) */
        }
        seq_thru_up(n);
        return;
    }
    if (mod < 0)
        return;
    if (b >= 0) {
        int k = drum_key_row(seq_rl_n, b);
        if (k < 0)
            return;
        /* the row's note sounds through the track while the key is held (#368, the owner 2026-10-28: running or stopped)
         * and the row is picked, REC on or off (#395), the grid showing its bank (D-521); while REC records the track (it
         * is armed: seq_rec_sync) the note is recorded as a live take records it (the nearest step, the whole steps held,
         * at least one: eng_steps_rec, laid over the track by seq_take) */
        seq_row_show((uint32_t)k);
        seq_thru_up(n);
        seq_row_key = (int8_t)n;                 /* (OCT meanwhile: the row's offset, D-844) */
        seq_row_list = (uint8_t)k;
        seq_thru_mod[n] = (uint8_t)mod;
        seq_thru_note[n] = (uint8_t)(seq_list_note((uint32_t)k) + 1u);
        eng_steps_thru((uint32_t)mod, seq_thru_note[n] - 1u, fx ? ACCENT_VEL : STEP_VEL);
        return;
    }
    if (w < 0)
        return;
    {
        int k = seq_pg * 16 + w;
        uint32_t note = seq_grid_note(map, seq_row), have;
        if (k >= seq_len(mod))
            return;
        seq_held_tap_done(mod);                  /* (a white key still held, not used: its step switched first) */
        seq_held_keep(mod);
        if (panel_held >> BTN_LFO & 1u) {        /* LFO held: the tie (not a held step) */
            seq_roll_tie(mod, (uint32_t)k, note);
            seq_sync(mod);
            ui_dirty = ui_dirty ? ui_dirty : 1;
            return;
        }
        if (seq_held < 0)
            seq_lpg = 0;                         /* (a new hold starts on the note's stop, the grid: #1213 P1) */
        seq_held = (int8_t)k;
        if (!fx) {                               /* a plain press: the step held, switched on its release if not used */
            seq_held_turned = 1;                 /* (nothing to undo) */
            seq_held_tap = 1;
            seq_held_note = (uint8_t)note;
            ui_dirty = ui_dirty ? ui_dirty : 1;  /* (the hint line: a step held, #450) */
            return;
        }
        have = eng_steps_note((uint32_t)mod, (uint32_t)k, note);
        if (have)                                /* FX held: the accent on / off, at the press */
            eng_steps_overdub((uint32_t)mod, (have & ~(127u << 19)) | (uint32_t)(((have >> 19) & 127u) == ACCENT_VEL ? STEP_VEL : ACCENT_VEL) << 19);
        else                                     /* (a step a tie runs through: the tie cut before it, #368 on a drum track) */
            seq_roll_toggle(mod, (uint32_t)k, note, ACCENT_VEL);
        seq_sync(mod);
        ui_dirty = ui_dirty ? ui_dirty : 1;
    }
}

/* the held step's note in the selected row, the step used (its release switches nothing) and an FX press's switch undone
 * once (an edit means it should play): its note word, put there if it was not, 0 when it cannot be there */
static uint32_t seq_grid_held(int map, int mod)
{
    uint32_t note = seq_grid_note(map, seq_row), w;
    seq_held_tap = 0;
    if (!seq_held_turned) {
        seq_held_turned = 1;
        (void)eng_steps_set_notes((uint32_t)mod, seq_held_notes, seq_held_n);
    }
    if (!(w = eng_steps_note((uint32_t)mod, (uint32_t)seq_held, note))) {
        eng_steps_toggle((uint32_t)mod, (uint32_t)seq_held, note, STEP_VEL);
        w = eng_steps_note((uint32_t)mod, (uint32_t)seq_held, note);
    }
    return w;
}

/* SELECT (a drum track) or K3 (the roll) turned with a step held: the selected row's note's chance, 5 % a click */
static void seq_chance(int32_t clicks)
{
    int mod = seq_module(), map = seq_map();
    uint32_t w;
    int32_t code;
    char m[24], num[8];
    if (mod < 0 || seq_held < 0 || !(w = seq_grid_held(map, mod)))
        return;
    code = clampi((int32_t)((w >> 26) & 31u) - clicks, 0, 19);   /* (a trig condition: from 100 %; the chance takes its place) */
    if (((w >> 26) & 31u) == ENG_NOTE_COND)
        code = clampi(-clicks, 0, 19);
    eng_steps_overdub((uint32_t)mod, (w & ~(31u << 26)) | (uint32_t)code << 26);
    seq_sync(mod);
    fmt_int(num, 100 - 5 * code);
    put(put(put(m, "CHANCE "), num), "%")[0] = 0;
    ui_msg(m, 1000);
    ui_dirty = ui_dirty ? ui_dirty : 1;
}

/* trig conditions (#674, D-830; track.ts COND_ORDER, condName): the i-th condition a knob steps through (0 none, FILL,
 * NOT FILL, PRE, NOT PRE, NEI, NOT NEI, 1ST, NOT 1ST, 1:2, 2:2, 1:3 .. 8:8, NOT 1:2 .. NOT 8:8), and a condition's name */
#define SEQ_CONDS 79
static uint32_t seq_cond_at(int32_t i)
{
    uint32_t b = 2u, inv = 0;
    if (i <= 0)
        return 0;
    if (i <= 8)
        return (uint32_t)(i + 1) / 2u | (i & 1 ? 0u : 0x40u);
    i -= 9;
    if (i >= 35) {
        i -= 35;
        inv = 0x40u;
    }
    while ((uint32_t)i >= b)
        i -= (int32_t)b++;
    return inv | (b - 1u) << 3 | (uint32_t)i;
}
static char *seq_cond_name(char *p, uint32_t c)
{
    static const char KIND[5][5] = {"OFF", "FILL", "PRE", "NEI", "1ST"};
    char num[4];
    if (c & 0x40u)
        p = put(p, "NOT ");
    if (!(c >> 3 & 7u))
        return put(p, KIND[c & 7u]);
    fmt_int(num, (int32_t)(c & 7u) + 1);
    p = put(p, num);
    *p++ = ':';
    fmt_int(num, (int32_t)(c >> 3 & 7u) + 1);
    return put(p, num);
}
/* K4 turned with a step held: the selected row's note's trig condition, a click a step through seq_cond_at (it takes
 * the note's chance away; the bar names it: COND 3:4) */
static void seq_cond(int32_t clicks)
{
    int mod = seq_module(), map = seq_map();
    uint32_t w, c, note;
    int32_t i;
    char m[24];
    if (mod < 0 || seq_held < 0 || !(w = seq_grid_held(map, mod)))
        return;
    note = (w >> 12) & 127u;
    c = eng_steps_cond((uint32_t)mod, (uint32_t)seq_held, note);
    for (i = 0; i < SEQ_CONDS && seq_cond_at(i) != c; i++)
        ;
    c = seq_cond_at(clampi((i < SEQ_CONDS ? i : 0) + clicks, 0, SEQ_CONDS - 1));
    if (eng_steps_cond_set((uint32_t)mod, (uint32_t)seq_held, note, c) < 0) {
        ui_msg("TRACK FULL: 256 NOTES", 1500);
        return;
    }
    seq_sync(mod);
    seq_cond_name(put(m, "COND "), c)[0] = 0;
    ui_msg(m, 1000);
    ui_dirty = ui_dirty ? ui_dirty : 1;
}

/* ratchets, flams and micro timing (#675, #677; track.ts RATCHET_MAX, HITS_FLAM, MICRO_STEPS, microName): with a step
 * held, PRESET turned steps the selected row's note's hits (x1 .. x5, then a flam: ENG_HITS_FLAM, a click one), OCT- /
 * OCT+ its micro timing (a press 1/24 of a step earlier / later, -23/24 .. +23/24); the bar names it: RATCHET x3, FLAM,
 * MICRO +5/24 (OFF at x1 and 0) */
static void seq_timing(int32_t ratchet_clicks, int32_t micro_clicks)
{
    int mod = seq_module(), map = seq_map();
    uint32_t w, x, note, r;
    int32_t m;
    char msg[24], num[8], *p;
    if (mod < 0 || seq_held < 0 || !(w = seq_grid_held(map, mod)))
        return;
    seq_held_tap = 0;                            /* (the step used: its release switches nothing) */
    note = (w >> 12) & 127u;
    x = eng_steps_time((uint32_t)mod, (uint32_t)seq_held, note);
    r = (uint32_t)clampi((int32_t)(x ? ENG_TIME_RATCHET(x) : 1u) + ratchet_clicks, 1, (int32_t)ENG_HITS_FLAM);
    m = clampi((x ? ENG_TIME_MICRO(x) : 0) + micro_clicks, -MICRO_MAX, MICRO_MAX);
    if (eng_steps_time_set((uint32_t)mod, (uint32_t)seq_held, note, r, m) < 0) {
        ui_msg("TRACK FULL: 256 NOTES", 1500);
        return;
    }
    seq_sync(mod);
    if (ratchet_clicks && r == ENG_HITS_FLAM)
        p = put(msg, "FLAM");
    else if (ratchet_clicks) {
        p = put(msg, "RATCHET ");
        if (r > 1u) {
            *p++ = 'X';
            fmt_int(num, (int32_t)r);
            p = put(p, num);
        } else
            p = put(p, "OFF");
    } else {
        p = put(msg, "MICRO ");
        if (m) {
            if (m > 0)
                *p++ = '+';
            fmt_int(num, m);
            p = put(put(p, num), "/");
            fmt_int(num, MICRO_STEPS);
            p = put(p, num);
        } else
            p = put(p, "OFF");
    }
    *p = 0;
    ui_msg(msg, 1000);
    ui_dirty = ui_dirty ? ui_dirty : 1;
}

/* OCT- / OCT+ with a drum grid's row key held (D-844): that row's feel offset (its Drum map's off1..off8) 1/24 of a step
 * earlier / later a press, -23/24 .. +23/24, set as a device page sets it; the bar names it: SNARE OFFSET +5/24 (at 0:
 * SNARE OFFSET 0). 0: no row key held here (OCT does its own job) */
static int seq_row_offset(int32_t clicks)
{
    int mod = seq_module();
    uint32_t map, par;
    int32_t v;
    char msg[32], name[ENG_DRUM_NAME + 8u], num[8], *p;
    if (seq_row_key < 0 || sr_on || mod < 0 || seq_thru_mod[seq_row_key] != (uint8_t)mod || seq_map() < 0
        || seq_row_list >= seq_rl_n || seq_rl_row[seq_row_list] >= ENG_DRUM_ROWS)
        return 0;
    map = seq_rl_map[seq_row_list];
    par = DRUMMAP_P_OFF1 + seq_rl_row[seq_row_list];
    v = clampi((eng_get_param(map, par) + 32768) >> 16, -MICRO_MAX, MICRO_MAX);
    v = clampi(v + clicks, -MICRO_MAX, MICRO_MAX);
    (void)dp_param_set(map, par, v * 65536);
    drum_row_name(seq_rl_map, seq_rl_row, seq_row_list, name);
    caps(msg, name, str_len(name), 10u);
    p = put(msg + str_len(msg), " OFFSET ");
    if (v > 0)
        *p++ = '+';
    fmt_int(num, v);
    p = put(p, num);
    if (v) {
        fmt_int(num, MICRO_STEPS);
        p = put(put(p, "/"), num);
    }
    *p = 0;
    ui_msg(msg, 1000);
    ui_dirty = ui_dirty ? ui_dirty : 1;
    return 1;
}

/* a note number as the LCD writes it: C4, F#2 (60 = C4) */
static char *seq_note_name(char *p, uint32_t n)
{
    static const char NAMES[12][3] = {"C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"};
    char num[8];
    p = put(p, NAMES[n % 12u]);
    fmt_int(num, (int32_t)(n / 12u) - 1);
    return put(p, num);
}

/* the held step's note: STEP n  C#4  VEL 100 (a drum track: no note, it is the row's) */
static void seq_held_msg(int map, uint32_t w)
{
    char m[32], num[8], *p;
    fmt_int(num, seq_held + 1);
    p = put(put(m, "STEP "), num);
    if (map < 0)
        p = seq_note_name(put(p, "  "), (w >> 12) & 127u);
    p = put(p, "  VEL ");
    fmt_int(num, (int32_t)((w >> 19) & 127u));
    put(p, num)[0] = 0;
    ui_msg(m, 1200);
}

/* K1 / K2 turned with a step held: the selected row's note's velocity (K2, 1 a click, 5 when turned fast); on the roll K1
 * its pitch, a semitone a click past the step's other notes, the selected row following it (a drum track: its note is
 * the row's) */
static void seq_value(int32_t note_clicks, int32_t vel_clicks, int fast)
{
    int mod = seq_module(), map = seq_map();
    uint32_t w;
    if (mod < 0 || seq_held < 0 || (!vel_clicks && (!note_clicks || map >= 0)))
        return;
    if (map < 0)
        seq_roll_aim(mod);
    if (!(w = seq_grid_held(map, mod)))
        return;
    if (vel_clicks) {
        int32_t vel = clampi((int32_t)((w >> 19) & 127u) + vel_clicks * (fast ? 5 : 1), 1, 127);
        w = (w & ~(127u << 19)) | (uint32_t)vel << 19;
        eng_steps_overdub((uint32_t)mod, w);
    }
    if (note_clicks && map < 0) {
        int32_t p = (int32_t)((w >> 12) & 127u), d = note_clicks < 0 ? -1 : 1, c = note_clicks < 0 ? -note_clicks : note_clicks, q = p;
        while (c > 0 && q + d >= 0 && q + d <= 127) {   /* (a pitch the step already holds is stepped over) */
            q += d;
            if (!eng_steps_note((uint32_t)mod, (uint32_t)seq_held, (uint32_t)q))
                c--, p = q;
        }
        if (p != (int32_t)((w >> 12) & 127u)) {
            uint32_t c = eng_steps_cond((uint32_t)mod, (uint32_t)seq_held, (w >> 12) & 127u);   /* (its condition goes along, */
            uint32_t tw = eng_steps_time((uint32_t)mod, (uint32_t)seq_held, (w >> 12) & 127u);  /* and its ratchet and micro timing) */
            eng_steps_toggle((uint32_t)mod, (uint32_t)seq_held, (w >> 12) & 127u, STEP_VEL);   /* (off: it is there) */
            w = (w & ~(127u << 12)) | (uint32_t)p << 12;
            eng_steps_overdub((uint32_t)mod, w);
            if (c)
                (void)eng_steps_cond_set((uint32_t)mod, (uint32_t)seq_held, (uint32_t)p, c);
            if (tw)
                (void)eng_steps_time_set((uint32_t)mod, (uint32_t)seq_held, (uint32_t)p, ENG_TIME_RATCHET(tw), ENG_TIME_MICRO(tw));
            seq_roll_show(p, 0);
        }
    }
    seq_sync(mod);
    seq_held_msg(map, w);
    ui_dirty = ui_dirty ? ui_dirty : 1;
}

static void seq_page_step(int d)
{
    int32_t pages = (seq_len(seq_module()) + 15) / 16, pg = clampi(seq_pg + d, 0, pages - 1);
    char m[24], num[8], *q = m;
    if (pg == seq_pg)
        return;
    seq_pg = (uint8_t)pg;
    seq_held = -1;
    fmt_int(num, pg * 16 + 1);
    q = put(put(q, "STEPS "), num);
    *q++ = '-';
    fmt_int(num, pg * 16 + 16);
    put(q, num)[0] = 0;
    ui_msg(m, 800);
    ui_dirty = ui_dirty < 2u ? 1 : 2;           /* (the grid redraws its cells in place) */
}

/* the running patch's copy of a track after an engine edit of its notes (proto.c), and the editor */
static void seq_sync(int mod)
{
    m1_patch_notes((uint32_t)mod);
    m1_track_now((uint32_t)mod);
}

/* REC's recording follows the armed set (#395): a Steps track records while REC is on and it is armed, the others not (the
 * engine's flag per track, eng_steps_rec); none while the count-in runs (#414). Every pass (seq_take), and at once after
 * REC or an arm */
static void seq_rec_sync(void)
{
    int t, n = eng_steps_count();
    for (t = 0; t < n; t++) {
        int mod = eng_steps_module((uint32_t)t);
        eng_steps_rec((uint32_t)mod, seq_rec && !seq_cin && seq_mod_armed(mod));
    }
}

/* recording ends (REC again, PLAY, any stop of the transport): the notes still held are recorded when let go; a
 * count-in still running is dropped, nothing recorded */
static void seq_rec_off(void)
{
    seq_rec = 0;
    if (seq_cin)                                 /* (REC off in the count-in: its click ends too) */
        seq_cin_engine(0u);
    seq_cin = 0;
    seq_rec_sync();
    ent_keys = 0;
    ui_dirty = 2;
}

/* the armed set becomes `mask` (#395: SEL on a device page or an environment row, the SEQ page's track), the editor's FM-1
 * tab told; while REC is on, the tracks armed now record and the others stop (seq_rec_sync) */
static void seq_arm_set(eng_mset_t mask)
{
    if (mset_eq(mask, eng_arm_mask_get()))
        return;
    eng_arm_mask(mask);
    m1_arms_now(eng_arm_mask_get());
    seq_rec_sync();
    seq_track_redraw();
}

/* the SEQ page arms the track it shows (#395): opening the page (panel.c page_show), ALGO there (seq_select), or another
 * patch while it shows (seq_poll) arm that track and disarm the rest. opening: the page opens, and while REC records a
 * track (the first armed) it shows that one, so the recording goes on there (D-547) */
static uint32_t seq_armed_gen;          /* the patch the page last armed its track in */
static void seq_arm_shown(int opening)
{
    int mod, t = seq_armed_trk();
    if (opening && seq_rec && t >= 0 && (uint32_t)t != seq_trk) {
        seq_trk = (uint8_t)t;
        seq_pg = 0;
        seq_row = 0;
        seq_view = drum_bank;
        seq_held = -1;
        seq_roll_trk = -1;
    }
    seq_clamp();
    mod = seq_module();
    seq_armed_gen = pages_gen();
    if (mod >= 0) {
        eng_mset_t was = eng_arm_mask_get();
        seq_arm_set(eng_arms((uint32_t)mod));
        if (!mset_eq(eng_arm_mask_get(), was))          /* (#582: the page changed the arming, which stays after it: seq_leave says so) */
            seq_page_armed = (uint8_t)(seq_trk + 1u);
    }
}

/* the bar names what records (D-549): REC and the track, REC n TRACKS, or REC: NO TRACK ARMED (REC still runs: a track
 * armed later records) */
static void seq_rec_msg(void)
{
    int t, n = 0, first = -1;
    char m[32], num[8], name[TRACK_NAME_MAX + 8];
    for (t = 0; t < eng_steps_count(); t++)
        if (seq_mod_armed(eng_steps_module((uint32_t)t)) && !n++)
            first = t;
    if (!n)
        put(m, MSG_REC_NO_TRACK)[0] = 0;
    else if (n == 1) {
        seq_name((uint32_t)first, name);
        put(put(m, MSG_REC), name)[0] = 0;
    } else {
        fmt_int(num, n);
        put(put(put(m, MSG_REC), num), MSG_REC_TRACKS)[0] = 0;
    }
    ui_msg(m, 1200);
}

/* REC let go (panel.c, which started the transport first when it was stopped; not after REC held + a black key armed a
 * track), on any page (#395): recording off, or on for the armed Steps tracks, after the count-in when the setting is on
 * (#414: the bar says COUNT-IN until its first beat). The page stays */
static void seq_rec_press(void)
{
    sr_stop();                                   /* (REC ends step record, then acts: D-808) */
    if (seq_rec) {
        seq_rec_off();
        ui_msg(MSG_REC_OFF, 1000);
        return;
    }
    seq_rec = 1;
    if (cfg.count_in) {
        seq_cin = 1;
        seq_cin_bars = cfg.count_in;
        seq_cin_at = eng_ticks();
        seq_cin_shown = 0xFF;
        seq_cin_lit = 1;
        seq_cin_engine(seq_cin_bars);            /* (a click on each beat, D-803) */
        ui_msg(MSG_COUNT_IN, 4000);
    } else
        seq_rec_msg();
    seq_rec_sync();
    ui_dirty = 2;
}

/* REC let go on the SEQ page (panel.c; the owner, 2026-11-02: D-548, D-804, D-808): step record on, it ends; else
 * stopped, step record starts on the first step of the page shown (never where the cursor last was); running, REC
 * records as on every page. The page stays */
static void sr_rec_tap(void)
{
    if (sr_on)
        sr_stop();
    else if (seq_rec || eng_transport_running())
        seq_rec_press();
    else if (seq_module() < 0)
        ui_msg("NO STEPS MODULE", 1000);
    else
        sr_start(seq_pg * 16, -1);
}

/* REC held + white key n on the SEQ page (panel.c): step record from that step, stopped or running (in step record: the
 * cursor moves there, a chord held is not written). While REC records, the recording ends first (D-808). REC's release
 * then does nothing. A key handler: state only */
static void sr_rec_white(uint32_t n)
{
    int mod = seq_module(), k = seq_pg * 16 + seq_white(n);
    if (mod < 0 || seq_white(n) < 0 || k >= seq_len(mod))
        return;
    if (seq_rec) {
        seq_rec_off();
        seq_msg_due = MSG_REC_OFF_STEP;
    }
    sr_stop();
    sr_start(k, (int)n);
}

/* The count-in (#414), every pass while it runs (seq_take). Its bars count from the transport's start (eng_run_ticks:
 * where the tracks' bars are). REC with the transport stopped started it: the count-in is its first bars; running
 * already: it begins at the next bar line and lasts the set bars, so recording always begins on a bar. A bar and its
 * beats are the global time signature's (#1011, eng_bar_ticks / eng_beat_ticks, as the click counts them), taken as it
 * begins. Each beat the bar says COUNT-IN and the beat (with two bars the bar before it: 1.3) and REC's LED is on for the
 * beat's first half; the keys sound as ever and the tracks do not record (seq_rec_sync). When it ends the tracks record
 * and the bar names them */
static uint8_t seq_cin_bar, seq_cin_beat;       /* its bar and beat in clock ticks */
static void seq_cin_poll(void)
{
    int32_t rel = eng_run_ticks();
    uint32_t into, k, bar = seq_cin_bar, beat = seq_cin_beat, beats;
    char m[24], num[8], *p;
    if (rel < 0)
        return;                                  /* (the engine has not taken the start yet) */
    if (seq_cin == 1u) {
        uint32_t start = eng_ticks() - (uint32_t)rel, from = 0;   /* the tick the transport started on */
        seq_cin_bar = (uint8_t)(bar = eng_bar_ticks());
        seq_cin_beat = (uint8_t)(beat = eng_beat_ticks());
        if ((int32_t)(seq_cin_at - start) > 0)   /* running already when REC was pressed: from the next bar line */
            from = (seq_cin_at - start + bar - 1u) / bar * bar;
        seq_cin_end = from + seq_cin_bars * bar;
        seq_cin = 2;
    }
    if ((uint32_t)rel >= seq_cin_end) {          /* it ends: the armed tracks record from this bar */
        seq_cin = 0;
        seq_rec_sync();
        seq_rec_msg();
        ui_dirty = ui_dirty ? ui_dirty : 1;      /* (the footer: REC and the track) */
        return;
    }
    if (seq_cin_end - (uint32_t)rel > seq_cin_bars * bar) {   /* before the bar line it begins on */
        seq_cin_lit = 1;
        return;
    }
    into = seq_cin_bars * bar - (seq_cin_end - (uint32_t)rel);   /* ticks into the count */
    seq_cin_lit = (uint8_t)(into % beat < beat / 2u);
    k = into / beat;                             /* the beat, 0.. over the bars */
    beats = bar / beat;
    if (k == seq_cin_shown)
        return;
    seq_cin_shown = (uint8_t)k;
    p = put(m, MSG_COUNT_IN " ");
    if (seq_cin_bars > 1u) {
        fmt_int(num, (int32_t)(k / beats) + 1);
        p = put(p, num);
        *p++ = '.';
    }
    fmt_int(num, (int32_t)(k % beats) + 1);
    put(p, num)[0] = 0;
    ui_msg(m, 4000);                             /* (the next beat's message replaces it, or the end's) */
}

/* REC held + a black key (any page): that track armed, or disarmed if it was */
static __attribute__((noinline)) void seq_arm_key(uint32_t n)   /* (not inlined: its locals off panel_key's frame, #1452) */
{
    int b = seq_black(n), mod;
    char m[32], name[TRACK_NAME_MAX + 8];
    if (seq_no_track(b))
        return;
    mod = eng_steps_module((uint32_t)b);
    eng_mset_t mask = eng_arm_mask_get(), chain = eng_arms((uint32_t)mod);
    if (mset_has(mask, (uint32_t)mod)) {
        mask = mset_minus(mask, chain);
        /* Shared upstream processors still belong to the other armed devices. */
        for (uint32_t m = 0; m < (uint32_t)eng_nmodules(); m++)
            if (mset_has(mask, m)) mask = mset_or(mask, eng_arms(m));
    } else mask = mset_or(mask, chain);
    eng_arm_mask(mask);
    m1_arms_now(eng_arm_mask_get());
    seq_rec_sync();                              /* (REC on: it records from now on, or no longer: #395) */
    seq_name((uint32_t)b, name);
    put(put(m, name), mset_has(eng_arm_mask_get(), (uint32_t)mod) ? MSG_ARMED : MSG_DISARMED)[0] = 0;
    ui_msg(m, 1200);
    seq_track_redraw();
}

/* SEQ held + REC on the SEQ page (#231, the owner, 2026-10-23): clear the selected track, as FACTORY RESET asks first.
 * The first press asks in the bar (CLEAR name? REC AGAIN, 3 s); REC again within them, SEQ still held and nothing else
 * pressed or turned meanwhile (seq_clear_cancel), removes all its notes: a drum grid's hits and a roll's notes, the cells
 * cleared in place, the editor told (one step in its undo). A key handler: state only, the bar is the loop's (D-228) */
#define SEQ_CLEAR_MS 3000u
static void seq_clear_press(void)
{
    int mod = seq_module();
    char name[TRACK_NAME_MAX + 8];
    if (mod < 0)
        return;
    seq_name(seq_trk, name);
    if (seq_clear_at && seq_clear_trk == seq_trk && seq_clear_gen == pages_gen() && fm1_ms - (seq_clear_at & ~1u) < SEQ_CLEAR_MS) {
        static const uint32_t none[1];
        seq_clear_at = 0;
        (void)eng_steps_set_notes((uint32_t)mod, none, 0);
        seq_held = -1;
        seq_sync(mod);
        put(put(seq_msg_buf, name), MSG_CLEARED)[0] = 0;
        seq_msg_due = seq_msg_buf;
        seq_msg_ms = 1200;
        ui_dirty = ui_dirty ? ui_dirty : 1;      /* (the cells that had notes) */
        return;
    }
    seq_clear_at = fm1_ms | 1u;
    seq_clear_gen = pages_gen();
    seq_clear_trk = seq_trk;
    put(put(put(seq_msg_buf, MSG_CLEAR), name), MSG_REC_AGAIN)[0] = 0;   /* (26 characters at most: a name has 8) */
    seq_msg_due = seq_msg_buf;
    seq_msg_ms = SEQ_CLEAR_MS;
}
/* anything else pressed or turned, or SEQ let go, while the clear asks: not cleared */
static uint32_t song_del_at;
static void seq_clear_cancel(void)
{
    song_del_at = 0;                             /* (the SONG page's delete asks the same way) */
    if (!seq_clear_at)
        return;
    seq_clear_at = 0;
    seq_msg_due = MSG_NOT_CLEARED;
    seq_msg_ms = 0;
}

/* the pattern commands of the SEQ page (#1177, #1178, D-838, D-841, D-848), as the editor's: what the device link's
 * PATTERN_OP says ran (op 3 is retired) */
#define PATTERN_OP_COPY 1u
#define PATTERN_OP_CLEAR_ALL 2u
#define PATTERN_OP_DOUBLE 4u
#define PATTERN_OP_HALVE 5u
#define PATTERN_OP_ROTATE 6u
/* the stored patterns' browser (seq_br_open, below): the cursor's entry (0: closed), the one drawn (0: none), the patch
 * it opened on (pages_gen's low byte) */
static uint16_t seq_br_at, seq_br_shown;
static uint8_t seq_br_gen;
static int seq_br_draw(int full);
/* the EMPTY hint's patch (#1202 G8, D-836): no pattern of any track has a note, and the store holds an entry to load */
static int seq_patch_empty(void)
{
    uint32_t p;
    for (p = 0; p < ENG_PATTERNS; p++)
        if (pl_has_notes(p))
            return 0;
    return pt_on && pl_step(0, 1) != 0u;
}
/* SEQ held + SAVE (#1177): the selected pattern of every track copied to the first empty number after it (round from
 * P02), which is then selected (running: at the end of each track's pass, as PRESET). A key handler: state only, the bar
 * is the loop's (D-228) */
static void seq_copy_press(void)
{
    int p = eng_pattern();
    uint32_t q = 0, k;
    char *m = seq_msg_buf;
    if (p < 0 || !eng_steps_count()) {
        seq_msg_due = MSG_NO_STEPS;
        return;
    }
    seq_msg_ms = 1500;
    if (!pl_has_notes((uint32_t)p)) {
        put(put2(put(m, "P"), p + 1), MSG_NOT_COPIED)[0] = 0;
        seq_msg_due = m;
        return;
    }
    for (k = 1; k < ENG_PATTERNS; k++)
        if ((q = ((uint32_t)p + k) % ENG_PATTERNS) != 0u && pl_free(q))
            break;
    if (k == ENG_PATTERNS) {
        seq_msg_due = MSG_ALL_USED;
        return;
    }
    seq_held = -1;
    if (pl_copy((uint32_t)p, q)) {
        seq_msg_due = MSG_FULL_NOT_COPIED;
        return;
    }
    eng_pattern_set(q);
    m1_patch_patterns();
    m1_pattern_op_now(PATTERN_OP_COPY, (uint32_t)p, q, 0);
    m1_pattern_now();
    put2(put(put(put2(put(m, "P"), p + 1), MSG_COPIED_TO), "P"), (int32_t)q + 1);
    seq_msg_due = m;
    ui_dirty = ui_dirty ? ui_dirty : 1;
}
/* SEQ held + OCT+ (D-838) / OCT- (D-841, halve): the selected pattern of every track doubled (pl_double: twice as long,
 * its steps repeated in the new half) or halved (pl_halve: half as long, rounded down, its notes as they were). Running,
 * it goes on playing (doubled: the playhead in the first half; halved: as after LAST STEP). The bar says DOUBLED: 32 STEPS
 * or HALVED: 8 STEPS (the longest track), or why nothing changed. A key handler: state only, the bar is the loop's
 * (D-228) */
static void seq_resize_press(int halve)
{
    static const char *const why[2][4] = { { MSG_DOUBLE_STEPS, MSG_DOUBLE_NOTES, MSG_DOUBLE_LOCKS, MSG_DOUBLE_FULL },
                                           { MSG_HALVE_STEPS, MSG_HALVE_NOTES, MSG_HALVE_LOCKS, MSG_HALVE_FULL } };
    int p = eng_pattern(), rc;
    uint32_t most = 0;
    char num[8];
    if (p < 0 || !eng_steps_count()) {
        seq_msg_due = MSG_NO_STEPS;
        return;
    }
    seq_msg_ms = 1500;
    rc = halve ? pl_halve((uint32_t)p, &most) : pl_double((uint32_t)p, &most);
    if (rc) {
        seq_msg_due = why[halve != 0][-rc - 1];
        return;
    }
    seq_held = -1;
    m1_pattern_op_now(halve ? PATTERN_OP_HALVE : PATTERN_OP_DOUBLE, (uint32_t)p, 0, 0);
    fmt_int(num, (int32_t)most);
    put(put(put(seq_msg_buf, halve ? MSG_HALVED : MSG_DOUBLED), num), most == 1u ? MSG_STEP_AFTER : MSG_STEPS_AFTER)[0] = 0;
    seq_msg_due = seq_msg_buf;
    ui_dirty = 2;                                /* (the grid has more or fewer pages of steps now: seq_draw clamps) */
}
/* SEQ held + ALGO / SELECT (D-848), no step held, outside step record: the shown track's pattern (ALGO) or the selected
 * row's notes of it (SELECT: a drum row, the roll's pitch) shifted a step a click, right later, wrapping round its
 * length (pl_rotate); the whole pattern's P-locks go with it, a row's stay on their steps. The bar says SHIFT +1 (a row:
 * BD SHIFT -1), or why nothing changed */
static void seq_shift_turn(int32_t clicks, int row)
{
    int mod = seq_module(), map = seq_map(), rc, note = -1;
    int32_t d = clampi(clicks, -16, 16);
    uint32_t p, len = 0;
    char m[40], *q = m, num[8];
    if (mod < 0 || !d) {
        if (mod < 0)
            ui_msg(MSG_NO_STEPS, 1000);
        return;
    }
    p = (uint32_t)eng_pattern_playing((uint32_t)mod);
    if (row) {
        note = (int)seq_grid_note(map, seq_row);
        if (map >= 0)
            seq_row_name(map, seq_row, m), q = m + str_len(m);
        else
            q = seq_note_name(m, (uint32_t)note);
        *q++ = ' ';
    }
    rc = pl_rotate((uint32_t)mod, p, note, d, &len);
    if (rc) {
        ui_msg(rc == -2 ? MSG_SHIFT_NOTES : rc == -3 ? MSG_SHIFT_LOCKS : MSG_SHIFT_FULL, 1500);
        return;
    }
    m1_pattern_op_now(PATTERN_OP_ROTATE, p, (uint32_t)mod, ((uint32_t)d & 0xFFu) | (uint32_t)(note + 1) << 8);
    fmt_int(num, d);
    q = put(q, MSG_SHIFT);
    if (d > 0)
        *q++ = '+';
    put(q, num)[0] = 0;
    ui_msg(m, 1000);
    ui_dirty = ui_dirty ? ui_dirty : 1;
}

/* K1..K4 on the SEQ page with no step held, outside step record (D-1462): the shown track's LEN, RATE, SWING and GATE, the
 * rows of its device page in that order (D-218), as that page turns them; a row a macro range sets (the 909 Kit's SHUFFLE
 * and SCALE, D-1061) turns its source's row instead. The FM-1 never sets a pattern's own length or rate (D-544): K1 and
 * K2 set the track's, and say when the pattern playing keeps its own (LEN 16 (P03 OWN)). The bar names it: SWING 62% */
static void seq_track_knob(uint32_t k, int32_t clicks, int fast, int fine)
{
    static const uint8_t PAR[4] = { STEPS_P_LEN, STEPS_P_RATE, STEPS_P_SWING, STEPS_P_GATE };
    static const char *const NAME[4] = { "LEN", "RATE", "SWING", "GATE" };
    const ppage_t *pg = 0;
    int mod = seq_module(), src, p;
    uint32_t m, j, r = 0, d, i;
    int32_t v;
    char msg[40], t[16], num[16], unit[8], *q;
    if (mod < 0 || k > 3u || !clicks)
        return;
    m = (uint32_t)mod;
    j = PAR[k];
    put(t, NAME[k])[0] = 0;
    if ((src = eng_set_by(m, j)) >= 0) {         /* (a macro range sets it: the first page row of its source) */
        pages_ensure();
        for (d = 0; d < pg_npage && !pg; d++)
            for (i = 0; i < pg_page[d].nrows && !pg; i++)
                if (pg_page[d].mod[i] == (uint32_t)src && !(pg_page[d].par[i] & POLY_ROW))
                    pg = &pg_page[d], r = i;
        if (!pg) {
            (void)row_set_by(m, j);              /* (SET BY and its name) */
            return;
        }
        m = pg->mod[r];
        j = pg->par[r];
        caps(t, pg->lab[r], pg->llen[r], 12u);
    } else
        pg = row_find(m, j, &r);
    if (param_turn(k, m, j, clicks, fast, fine, &v) < 0)
        return;
    eng_knob_param(k, m, j, v);                  /* (over 20 ms, #405) */
    m1_patch_param(m, j, v);
    if (pg)
        more_set(row_more(pg, r), v);            /* (the parameters the row also sets, #357) */
    m1_param_now(m, j, v);                       /* (the editor follows: Live) */
    if (!pg || !row_name(pg, r, v, num)) {
        value_parts(&DEFS[eng_type(m)], j, v, num, unit);
        if (unit[0] && unit[0] != '%')
            put(num + str_len(num), " ")[0] = 0;
        put(num + str_len(num), unit)[0] = 0;
    }
    q = put(put(put(msg, t), " "), num);
    p = eng_pattern_playing((uint32_t)mod);
    if (m == (uint32_t)mod && k < 2u && p > 0 && (k ? eng_pattern_rate((uint32_t)mod, (uint32_t)p) >= 0 : eng_pattern_len((uint32_t)mod, (uint32_t)p) > 0))
        q = put(put2(put(q, MSG_OWN_LEN), p + 1), MSG_OWN_END);
    *q = 0;
    ui_msg(msg, 1000);
    ui_dirty = m == (uint32_t)mod && k == 0u ? 2 : ui_dirty ? ui_dirty : 1;   /* (LEN: more or fewer pages of steps) */
}
/* SEQ held + HOME (#1178): every pattern and song cleared, asked first as the track's clear asks (D-534): HOME again
 * within 3 s, SEQ still held and nothing else pressed or turned meanwhile (seq_all_cancel) */
static uint32_t seq_all_at;             /* fm1_ms | 1 of the press that asked, 0 none */
static uint32_t seq_all_gen;            /* ... the patch then */
static void seq_clear_all_press(void)
{
    if (!eng_steps_count()) {
        seq_msg_due = MSG_NO_STEPS;
        return;
    }
    if (seq_all_at && seq_all_gen == pages_gen() && fm1_ms - (seq_all_at & ~1u) < SEQ_CLEAR_MS) {
        seq_all_at = 0;
        sr_stop();                               /* (the pattern it wrote is gone) */
        seq_held = -1;
        pl_clear_all();
        m1_pattern_op_now(PATTERN_OP_CLEAR_ALL, 0, 0, 0);
        m1_pattern_now();
        seq_msg_due = MSG_ALL_CLEARED;
        seq_msg_ms = 1200;
        ui_dirty = ui_dirty ? ui_dirty : 1;
        return;
    }
    if (pl_all_empty()) {
        seq_msg_due = MSG_NOTHING_TO_CLEAR;
        seq_msg_ms = 0;
        return;
    }
    seq_all_at = fm1_ms | 1u;
    seq_all_gen = pages_gen();
    seq_msg_due = MSG_CLEAR_ALL;
    seq_msg_ms = SEQ_CLEAR_MS;
}
/* anything but HOME pressed, anything turned, or SEQ let go, while clear all asks: not cleared */
static void seq_all_cancel(void)
{
    if (!seq_all_at)
        return;
    seq_all_at = 0;
    seq_msg_due = MSG_NOT_CLEARED;
    seq_msg_ms = 0;
}

/* the page is left: the roll's keyboard forgets its keys (REC goes on: it is global, #395); step record ends; the stored
 * patterns' browser closes */
static void seq_leave(void)
{
    ent_keys = 0;
    sr_stop();
    seq_br_at = seq_br_shown = 0;
    if (seq_page_armed && page != PAGE_SONG) {   /* the page armed its track (#582): on the way out the bar says it stays so,
                                                  * the footer's ARM name has a reason (not on the way to the SONG page,
                                                  * the SEQ page's own: said when that is left for another) */
        static char m[32];
        char name[TRACK_NAME_MAX + 8];
        uint32_t t = seq_page_armed - 1u;
        seq_page_armed = 0;
        if ((int)t < eng_steps_count() && seq_mod_armed(eng_steps_module(t))) {
            seq_name(t, name);
            put(put(m, name), MSG_STAYS_ARMED)[0] = 0;
            seq_msg_due = m;
            seq_msg_ms = 1500;
        }
    }
}

/* a key while the keys are the armed track's keyboard (the panel plays it, the engine records it): its LED */
static void seq_kbd_key(uint32_t n, int down)
{
    if (down)
        ent_keys |= 1u << n;
    else
        ent_keys &= ~(1u << n);
}

/* the device pages' info line: ARM / REC and the armed track's name (the colour: recording or not); 0 when none is armed */
static int seq_arm_label(char *out, int *rec)
{
    int t = seq_armed_trk(), k, more = 0;
    char name[TRACK_NAME_MAX + 8], *q;
    if (t < 0)
        return 0;
    for (k = 0; k < eng_steps_count(); k++)      /* (#582: the other armed tracks counted, "ARM DRUMS +1") */
        more += k != t && seq_mod_armed(eng_steps_module((uint32_t)k));
    seq_name((uint32_t)t, name);
    *rec = seq_rec != 0;                         /* (REC on: the armed tracks record, #395; COUNT-IN until then, #414) */
    q = put(put(out, seq_cin ? MSG_COUNT_IN " " : *rec ? MSG_FOOT_REC : MSG_FOOT_ARM), name);
    if (more) {
        q = put(q, " +");
        q[0] = (char)('0' + (more > 9 ? 9 : more));
        q[1] = 0;
    } else
        q[0] = 0;
    return 1;
}

static void seq_lrec_poll(void);                /* (live P-lock recording, below) */
/* the main loop, every pass (seq_poll): the notes the engine recorded laid over their tracks; the transport stopped (PLAY,
 * the editor, MIDI Stop) ends recording (and a count-in), the count-in goes on, else the armed tracks record
 * (seq_rec_sync: another patch, an arm); REC's LED off the page */
static void seq_take(void)
{
    uint32_t m, w, done = 0;
    int32_t micro;
    int last = -1;
    while (eng_steps_took(&m, &w, &micro)) {     /* (with the micro timing QUANTIZE kept: D-843) */
        eng_steps_overdub_at(m, w, micro);
        if ((int)m != last && last >= 0)
            seq_sync(last);
        last = (int)m;
        done = 1;
    }
    if (last >= 0)
        seq_sync(last);
    if (done && page == PAGE_SEQ)
        ui_dirty = ui_dirty ? ui_dirty : 1;
    if (seq_rec && !eng_transport_running())
        seq_rec_off();
    if (seq_cin)
        seq_cin_poll();
    seq_rec_sync();
    seq_lrec_poll();                             /* (live P-lock recording's sweeps: after REC's state is settled) */
    if (page != PAGE_SEQ)
        fm1_led_key(BTN_REC, seq_rec_lit());
}

/* ---- the LCD */

/* the roll's lowest pitch as the bar shows it (the roll opened first: the bar may come before the grid), 0xFF a drum grid */
static uint8_t seq_bar_lo(void)
{
    int mod = seq_module();
    if (mod < 0 || seq_map() >= 0)
        return 0xFFu;
    seq_roll_aim(mod);
    return seq_roll_lo;
}

/* the top bar on the SEQ page: the track's name, REC / ARM, the roll's pitches (the grid's TRACK line counts the tracks,
 * the rows show the row) */
static void seq_bar(void)
{
    char b[48], name[TRACK_NAME_MAX + 8], *p = b;
    if (!eng_steps_count()) {
        bar_text(MSG_NO_STEPS, C_ACC);
        return;
    }
    seq_name(seq_trk, name);
    if (sr_on) {                                 /* step record (#532): STEP n/16 first, the cursor's step of the pattern's
                                                  * length (#582: it wraps from 16/16 to 1/16) */
        char num[8];
        int mod = seq_module();
        fmt_int(num, (int32_t)sr_k + 1);
        p = put(put(put(p, MSG_BAR_STEP), num), "/");
        fmt_int(num, mod >= 0 ? seq_len(mod) : 16);
        p = put(put(p, num), "  ");
    }
    p = put(p, name);
    if (seq_mod_armed(seq_module()))             /* the track shown is armed (#179): REC records it (#395) */
        p = put(p, seq_rec ? MSG_BAR_REC : MSG_BAR_ARM);
    if (seq_bar_lo() != 0xFFu)                   /* the roll: the pitches shown, C3-G3 (D-809) */
        p = seq_note_name(put(seq_note_name(put(p, " "), seq_roll_lo), "-"), seq_roll_lo + 7u);
    p = seq_pat_text(p);                         /* (after REC / ARM: name REC C3-G3 P03>P04) */
    seq_shown_pat = seq_pat_state();
    seq_shown_mark = seq_bar_mark();
    seq_shown_sr = (uint8_t)(sr_on ? sr_k + 1u : 0u);
    seq_shown_lo = seq_bar_lo();
    *p = 0;
    bar_text(b, seq_rec ? C_RED : C_ACC);
}

/* ---- P-locks on the FM-1 (#524, the owner's design of 2026-11-01, #519 Q2 and Q11; #1213, the owner's rulings of
 * 2026-11-25): a step held, ALGO pages through the pages of the devices the track drives (its first stop is the step's
 * note on the grid, as before). A device page's stop shows that page as it looks on its own, its rows at the held step's
 * values (seq_lock_follow: the lock view), and K1..K4 lock its rows on the held step, from the lock's value or the row's
 * normal one. Turning a row back to its normal value (or past it) removes the lock. Letting the step go returns to the
 * grid as it was. The locks go into the pattern the track plays (one it has not got is made from pattern 1 first, as an
 * edit of its notes makes it), the running patch (SAVE keeps them) and the editor (LOCKS_NOW). A step with locks has a
 * corner mark on its cells */

/* the pages of the devices the track shown drives (pages_ui.c pg_dev[].track), as pg_page indices into out: their count */
static uint32_t seq_lock_pages(uint16_t *out, uint32_t max)
{
    int mod = seq_module();
    uint32_t d, e, g, n = 0;
    if (mod < 0)
        return 0;
    pages_ensure();
    for (e = 0; e < pg_ndev && pg_track_mod(e) != mod; e++)   /* (its device: itself, or the card it is inside, #1202 K2) */
        ;
    if (e == pg_ndev)
        return 0;
    for (d = 0; d < pg_ndev; d++)
        if (pg_dev[d].track == e)
            for (g = 0; g < pg_dev[d].npg && n < max; g++)
                out[n++] = (uint16_t)(pg_dev[d].pg0 + g);
    return n;
}
/* the page ALGO's stop shows (seq_lpg), 0 the note's stop or none */
static const ppage_t *seq_lock_page(void)
{
    uint16_t l[PG_PAGES];
    uint32_t n = seq_lpg ? seq_lock_pages(l, PG_PAGES) : 0;
    return seq_lpg && seq_lpg <= n ? &pg_page[l[seq_lpg - 1u]] : 0;
}
/* the pattern whose locks the grid shows: the one the track plays, or its pattern 1 when it has not got that one */
static uint32_t seq_lock_pat(int mod)
{
    int p = eng_pattern_playing((uint32_t)mod);
    return p > 0 && eng_pattern_has((uint32_t)mod, (uint32_t)p) ? (uint32_t)p : 0u;
}
/* the lock view (ui.c seq_lv) as the held step and ALGO's stop now ask, before each draw (panel.c panel_draw_now): on a
 * device page's stop that page is put in focus (the focus before it kept) and drawn whole; ALGO to another page moves
 * it as ALGO moves a device page; the step let go (or the stop back on the note, the page left) gives the focus back and
 * the grid drawn whole, at the steps and row it showed (#1213 P3) */
static void seq_lock_follow(void)
{
    const ppage_t *pg = page == PAGE_SEQ && seq_held >= 0 && !sr_on ? seq_lock_page() : 0;
    uint32_t d, g;
    if (seq_held < 0)
        seq_lpg = 0;
    if (!pg) {
        if (seq_lv) {
            seq_lv = 0;
            (void)pages_focus(seq_lv_dev, seq_lv_pg);
            ui_full = 1;
        }
        return;
    }
    for (d = 0; d + 1u < pg_ndev && (uint32_t)(pg - pg_page) >= (uint32_t)pg_dev[d].pg0 + pg_dev[d].npg; d++)
        ;
    g = (uint32_t)(pg - pg_page) - pg_dev[d].pg0;
    if (!seq_lv) {
        seq_lv_dev = pg_cur_dev;
        seq_lv_pg = pg_cur_page;
        seq_lv = 1;
        (void)pages_focus(d, g);
        ui_full = 1;
    } else if (pages_focus(d, g)) {
        pages_moved();
        ui_dirty = ui_dirty ? ui_dirty : 1;
    }
}
/* another patch became current (panel.c panel_patch_follow, #1339): a step held through the load is let go of there, its
 * key's release switching nothing; the lock view closes on the new patch's home page (seq_lock_follow) */
static void seq_hold_drop(void)
{
    if (seq_held < 0)
        return;
    seq_held = -1;
    seq_held_tap = 0;
    seq_lv_dev = pages_home();
    seq_lv_pg = 0;
    ui_dirty = ui_dirty ? ui_dirty : 1;          /* (the hint line: no step held, #450) */
}
/* row (m, j) of the lock view's page (pages_ui.c row_show): 1 and *v its value when the held step locks it */
static int seq_lock_value(uint32_t m, uint32_t j, int32_t *v)
{
    int mod = seq_module();
    if (!seq_lv || seq_held < 0 || mod < 0)
        return 0;
    return eng_lock_get((uint32_t)mod, seq_lock_pat(mod), (uint32_t)seq_held, m, j, v);
}
/* the held step used (its release switches nothing) and an FX press's switch undone once (a knob turned on it: the step
 * should keep what it had; as seq_grid_held, without putting a note there: a lock needs none) */
static void seq_held_undo(int mod)
{
    seq_held_tap = 0;
    if (seq_held_turned)
        return;
    seq_held_turned = 1;
    (void)eng_steps_set_notes((uint32_t)mod, seq_held_notes, seq_held_n);
    seq_sync(mod);
}
/* ALGO with a step held: the next / previous stop (0 the note, then the device's pages; it stays at the ends) */
static __attribute__((noinline)) void seq_lock_step(int32_t d)   /* (not inlined: its locals off panel_encoders' frame, #1452) */
{
    uint16_t l[PG_PAGES];
    int mod = seq_module();
    uint32_t n = seq_lock_pages(l, PG_PAGES);
    int32_t s = clampi((int32_t)seq_lpg + (d > 0 ? 1 : -1), 0, (int32_t)n);
    char m[32];
    if (mod < 0 || seq_held < 0)
        return;
    seq_held_undo(mod);
    if (!n) {
        ui_msg("NO DEVICE TO LOCK", 1200);
        return;
    }
    seq_lpg = (uint8_t)s;
    if (!s)
        put(m, "STEP NOTE")[0] = 0;
    else {
        const ppage_t *pg = &pg_page[l[s - 1]];
        char t[16];
        caps(t, pg->name, pg->nlen, 12u);
        put(put(m, "LOCK "), t)[0] = 0;
        if (pg->parts > 1u) {
            char num[8], *q = m + str_len(m);
            *q++ = ' ';
            fmt_int(num, pg->part + 1);
            q = put(q, num);
            *q++ = '/';
            fmt_int(num, pg->parts);
            put(q, num)[0] = 0;
        }
    }
    ui_msg(m, 1200);
    ui_dirty = ui_dirty ? ui_dirty : 1;
}
/* K1..K4 (knob k) with a step held on a lock page: its row locked on the step, from the lock's value or the normal one;
 * its bar on the lock view moves in place (pages_draw) */
static __attribute__((noinline)) void seq_lock_turn(uint32_t k, int32_t clicks, int fast)   /* (not inlined: #1452) */
{
    const ppage_t *pg;
    int mod = seq_module(), had, p, made;
    uint32_t m, j;
    int32_t normal, cur = 0, v;
    char msg[40], t[16], num[16], unit[8];
    if (mod < 0 || seq_held < 0 || !(pg = seq_lock_page()) || k >= pg->nrows)
        return;
    m = pg->mod[k];
    j = pg->par[k];
    seq_held_undo(mod);
    if (pages_lock_turn(pg, k, 0, 1, 0, &v) < 0) {
        ui_msg("THIS ROW CANNOT LOCK", 1200);
        return;
    }
    made = !eng_pattern_has((uint32_t)mod, (uint32_t)eng_pattern_playing((uint32_t)mod));
    if ((p = eng_locks_pattern((uint32_t)mod)) < 0)
        return;
    if (made)                                    /* (a pattern made from pattern 1: its notes into the patch and the editor) */
        seq_sync(mod);
    normal = eng_get_param(m, j);
    had = eng_lock_get((uint32_t)mod, (uint32_t)p, (uint32_t)seq_held, m, j, &cur);
    if (!had)
        cur = normal;
    (void)pages_lock_turn(pg, k, cur, clicks, fast, &v);
    caps(t, pg->lab[k], pg->llen[k], 12u);
    if (had && (v == normal || (cur > normal) != (v > normal))) {   /* back to the normal value, or past it: no lock */
        (void)eng_lock_set((uint32_t)mod, (uint32_t)p, (uint32_t)seq_held, m, j, 0, 0, 0);
        put(put(msg, t), ": NO LOCK")[0] = 0;
    } else if (v == cur)
        return;
    else {
        if (eng_lock_set((uint32_t)mod, (uint32_t)p, (uint32_t)seq_held, m, j, row_more(pg, k), v, 1) < 0) {
            ui_msg("NO ROOM FOR MORE LOCKS", 1500);
            return;
        }
        value_parts(&DEFS[eng_type(m)], j, v, num, unit);
        put(put(put(put(put(msg, "LOCK "), t), " "), num), unit[0] ? " " : "")[0] = 0;
        put(msg + str_len(msg), unit)[0] = 0;
    }
    if (!m1_patch_locks()) {                     /* (the patch would outgrow the FM-1's bytes: the edit is undone) */
        if (had)
            (void)eng_lock_set((uint32_t)mod, (uint32_t)p, (uint32_t)seq_held, m, j, 0, cur, 1);
        else
            (void)eng_lock_set((uint32_t)mod, (uint32_t)p, (uint32_t)seq_held, m, j, 0, 0, 0);
        ui_msg("PATCH FULL", 1500);
        return;
    }
    m1_locks_now((uint32_t)mod, (uint32_t)p);
    ui_msg(msg, 1200);
    pg_row_dirty |= (uint8_t)(1u << k);
    ui_dirty = ui_dirty ? ui_dirty : 1;
}

/* Live P-lock recording (#519 Q2): while REC records (the transport runs, the count-in over), K1..K4 on a page of a
 * device an armed Steps track drives (the devices seq_lock_pages lists) lock the turned row on the step the track plays,
 * from that step's lock or the row's normal value, which stays as it was. The knob counts as moving for LREC_MS after its
 * last click: each step the playhead reaches meanwhile gets the same value (a sweep locks every step it crosses). A step
 * already locked on that row takes the new value; other rows and steps keep theirs. The normal value written removes the
 * step's lock. SEQ held + the knob erases the row's lock on each step it crosses instead. A full pattern (64 locks), patch
 * (256, 32 rows) or patch binary refuses the lock with a message and changes nothing. Each knob has its sweep (seq_lrec,
 * in the pool); its locks go to the editor (LOCKS_NOW) when it ends, and to the pattern the track plays (one it has not
 * got made from pattern 1 first, as on a held step) */
#define LREC_MS 250u
#define LREC_ON 1u                      /* the knob is moving */
#define LREC_ERASE 2u                   /* SEQ held: it erases */
#define LREC_DUE 4u                     /* a lock changed: LOCKS_NOW when it ends */
typedef struct {
    uint32_t ms;                        /* fm1_ms of the last click */
    int32_t v;                          /* the value it writes */
    uint16_t pg;                        /* the page it was turned on (pg_page index: row_more for a new row) */
    uint8_t mod, m, j, pat, pos, on;    /* the track, the row's module and parameter, the pattern and step last written */
} lrec_t;
static lrec_t seq_lrec[4] UI_POOL;
static uint32_t seq_lrec_gen;          /* the load the sweeps belong to (eng_generation) */
/* knob k's sweep ends: the editor told of the locks it changed */
static void seq_lrec_end(uint32_t k)
{
    lrec_t *s = &seq_lrec[k];
    if ((s->on & LREC_DUE) && seq_lrec_gen == eng_generation())
        m1_locks_now(s->mod, s->pat);
    s->on = 0;
}
/* knob k's value written on step pos of its track (erased with LREC_ERASE, or at the normal value): 0 refused (the bar
 * says why, nothing changed) */
static int seq_lrec_write(uint32_t k, int32_t pos)
{
    lrec_t *s = &seq_lrec[k];
    const ppage_t *pg = s->pg < pg_npage ? &pg_page[s->pg] : 0;
    uint32_t mod = s->mod, m = s->m, j = s->j;
    int p, had, made = !eng_pattern_has(mod, (uint32_t)eng_pattern_playing(mod)), off;
    int32_t cur = 0;
    s->pos = (uint8_t)pos;
    if ((p = eng_locks_pattern(mod)) < 0)
        return 0;
    if (made)                                    /* (a pattern made from pattern 1: its notes into the patch and the editor) */
        seq_sync((int)mod);
    if ((s->on & LREC_DUE) && (uint32_t)p != s->pat) {   /* (the track took another pattern: the last one's locks told first) */
        m1_locks_now(mod, s->pat);
        s->on &= (uint8_t)~LREC_DUE;
    }
    had = eng_lock_get(mod, (uint32_t)p, (uint32_t)pos, m, j, &cur);
    off = (s->on & LREC_ERASE) || s->v == eng_get_param(m, j);
    if (off ? !had : had && cur == s->v)
        return 1;
    if (off)
        (void)eng_lock_set(mod, (uint32_t)p, (uint32_t)pos, m, j, 0, 0, 0);
    else if (eng_lock_set(mod, (uint32_t)p, (uint32_t)pos, m, j, pg && pg->mod[k] == m && pg->par[k] == j ? row_more(pg, k) : 0, s->v, 1) < 0) {
        ui_msg("NO ROOM FOR MORE LOCKS", 1500);
        return 0;
    }
    if (!m1_patch_locks()) {                     /* (the patch would outgrow the FM-1's bytes: the write is undone) */
        (void)eng_lock_set(mod, (uint32_t)p, (uint32_t)pos, m, j, 0, cur, had);
        ui_msg("PATCH FULL", 1500);
        return 0;
    }
    s->pat = (uint8_t)p;
    s->on |= LREC_DUE;
    return 1;
}
/* the armed Steps track that records the device in focus: a device page while REC records, the device one the track
 * drives (seq_lock_pages), the track playing; -1 none (help_ui.c hc_live_rec) */
static int seq_lrec_track(void)
{
    uint32_t e;
    int mod;
    if (!seq_rec || seq_cin || page != 0u || pg_cur_dev >= pg_ndev || (e = pg_dev[pg_cur_dev].track) >= pg_ndev
        || (mod = pg_track_mod(e)) < 0 || !seq_mod_armed(mod) || eng_steps_pos((uint32_t)mod) < 0)
        return -1;
    return mod;
}
/* K1..K4 (knob k, clicks, fast) on the device page in focus (panel.c panel_encoders): 1 when live P-lock recording took
 * the turn (2: an erase, SEQ held, whose release then switches no page), 0 when it is the row's normal turn */
static __attribute__((noinline)) int seq_lrec_turn(uint32_t k, int32_t clicks, int fast)   /* (not inlined: its locals off
                                                     * panel_encoders' frame, #1452) */
{
    const ppage_t *pg = pages_now();
    lrec_t *s = &seq_lrec[k & 3u];
    int mod, pos, erase = (int)(panel_held >> BTN_SEQ & 1u);
    uint32_t m, j;
    int32_t v, normal;
    char msg[40], t[16], num[16], unit[8];
    if (k >= 4u || !pg || k >= pg->nrows || (mod = seq_lrec_track()) < 0 || pages_lock_turn(pg, k, 0, 1, 0, &v) < 0)
        return 0;
    pos = eng_steps_pos((uint32_t)mod);
    m = pg->mod[k];
    j = pg->par[k];
    normal = eng_get_param(m, j);
    if (seq_lrec_gen != eng_generation() || !(s->on & LREC_ON) || s->mod != mod || s->m != m || s->j != j
        || !(s->on & LREC_ERASE) != !erase) {    /* (a new sweep: from the step's lock, else the normal value) */
        seq_lrec_end(k);
        seq_lrec_gen = eng_generation();
        s->mod = (uint8_t)mod;
        s->m = (uint8_t)m;
        s->j = (uint8_t)j;
        s->pat = 0;
        if (!eng_lock_get((uint32_t)mod, seq_lock_pat(mod), (uint32_t)pos, m, j, &s->v))
            s->v = normal;
        s->on = (uint8_t)(LREC_ON | (erase ? LREC_ERASE : 0u));
    }
    s->pg = (uint16_t)(pg - pg_page);
    s->ms = fm1_ms;
    if (!erase)
        (void)pages_lock_turn(pg, k, s->v, clicks, fast, &s->v);
    if (!seq_lrec_write(k, pos))
        return erase ? 2 : 1;
    caps(t, pg->lab[k], pg->llen[k], 12u);
    if (erase)
        put(put(put(msg, "ERASE "), t), " LOCKS")[0] = 0;
    else if (s->v == normal)
        put(put(msg, t), ": NO LOCK")[0] = 0;
    else {
        value_parts(&DEFS[eng_type(m)], j, s->v, num, unit);
        put(put(put(put(put(msg, "LOCK "), t), " "), num), unit[0] ? " " : "")[0] = 0;
        put(msg + str_len(msg), unit)[0] = 0;
    }
    ui_msg(msg, 1200);
    return erase ? 2 : 1;
}
/* the main loop (seq_take): each moving knob's value on the step its track reached; a sweep ends when its knob rests
 * LREC_MS, recording stops, its track is disarmed or stops, or another patch loads (then nothing is told: its indices are
 * the old patch's) */
static void seq_lrec_poll(void)
{
    uint32_t k;
    int pos;
    for (k = 0; k < 4u; k++) {
        lrec_t *s = &seq_lrec[k];
        if (!(s->on & LREC_ON))
            continue;
        if (seq_lrec_gen != eng_generation() || !seq_rec || seq_cin || fm1_ms - s->ms >= LREC_MS || !seq_mod_armed(s->mod)
            || (pos = eng_steps_pos(s->mod)) < 0)
            seq_lrec_end(k);
        else if (pos != s->pos)
            (void)seq_lrec_write(k, pos);
    }
}

/* The grid (the owner, 2026-10-23): a drum track's Drum map rows, or a melodic track's piano roll (#241), on the page's 16
 * steps at once, drawn in place against what is on the LCD (seq_grid_*), so a hit, a step or a row pick redraws only its
 * cells or two names, the playhead its two columns, a scroll of the roll its rows (names and the cells that changed):
 *   y  26  the page's steps, rate, swing (as for any track)
 *   y  44  8 rows of 19 px: the row's name (8 characters, 46 px; the selected row ivory on coral; the roll: its pitch,
 *          C4, C#4 ..., a C row's name and empty cells tinted) and 16 cells of 10 x 15 (11 px apart, 2 px more between
 *          beats): empty = the panel colour (a beat's first a shade lighter, the step playing grey), a hit = ivory, an
 *          accent = coral, a chance fills it part way up, a note going on through the step (the roll) dim and joined to
 *          the cell before, past the length = nothing
 *   y  40  the roll's markers over the top row, y 192 under the bottom row (a note sounds on that step above / below)
 *   y 196  the playhead: a coral tick under its column; y 199 step record's cursor, a sky tick (its column's empty cells
 *          tinted sky, #532)
 *   y 202  TRACK n/m, ARMED, MUTED
 *   y 222  the hint line */
#define GRID_X 52u
#define GRID_Y 44u
#define GRID_RH 19u
#define GRID_CW 10u
#define GRID_CH 15u
#define GRID_NAME_W 46u
#define GRID_TICK_Y (GRID_Y + GRID_RH * ENG_DRUM_ROWS)
#define GRID_NONE 0xFEu                 /* a cell not drawn yet */
#define GRID_PAST 0xFFu                 /* past the track's length */
#define GRID_TIE 0x7Cu                  /* a note going on through the step (no hit has chance code 31) */
#define GRID_TINT 0x04u                 /* an empty cell of a C row (the roll) */
#define C_BEAT 0x31C8u                  /* a beat's first empty cell */
#define C_CROW 0x2987u                  /* the roll's C rows: an empty cell, its name's ground */
#define C_CBEAT 0x3A49u                 /* ... a beat's first */
#define C_CUR 0x3AEFu                   /* step record's cursor (#532): its column's empty cells (a dark sky) */
#define GRID_CUR 0x100u                 /* a cell's code: in step record's cursor column */
#define GRID_CUR_Y (GRID_TICK_Y + 3u)   /* the cursor's tick: 2 px under the playhead's */
#define GRID_LOCK 0x200u                /* a cell's code: its step has P-locks (#524): a gold corner mark, top right */
#define GRID_DRONE 0x400u               /* a cell's code: a drone starts there (#384): the tie's band comes in at its left */
#define GRID_COND 0x800u                /* a cell's code: its note has a trig condition (#674): a sky corner mark, top left */
#define GRID_TIME_SHIFT 12u             /* a cell's code, bits 12..15: its note's (ratchet - 1) x 3 + micro timing (0 none, 1
                                         * early, 2 late: #675, #677), or GRID_FLAM (a flam: its micro timing not shown):
                                         * the hit cut in as many slices (a flam: one cut a quarter in), a lilac foot left
                                         * (early) or right (late) */
#define GRID_FLAM 15u                   /* ... the code of a flam (format 73): past every ratchet's x micro timing's */
static uint16_t seq_grid_cell[ENG_DRUM_ROWS][16];  /* the cells as drawn (seq_grid_state's codes) */
static int8_t seq_grid_row = -1, seq_grid_tick = -2; /* the selected row, the playhead's column as drawn (-1 none) */
static int8_t seq_grid_cur = -2;        /* step record's cursor column as drawn (-1 none) */
static uint8_t seq_grid_lo = 0xFFu;     /* the roll's lowest pitch as drawn (0xFF: a drum grid's names) */
static uint8_t seq_grid_rm;             /* the drum grid's rows drawn muted (bit r: row r, #1510) */
static uint8_t seq_grid_ok;             /* the grid is on the LCD (else the next draw is a whole one) */
static uint32_t seq_grid_mark;          /* the roll's markers as drawn: bit c a note above the window on column c, bit 16 + c
                                         * one below */
static char seq_grid_text[3][48] UI_POOL;   /* the info, track and hint lines as drawn (pages_ui.c UI_POOL) */

static uint32_t seq_grid_x(uint32_t i) { return GRID_X + 11u * i + 2u * (i / 4u); }

/* a cell's code: GRID_PAST, GRID_TIE, else bit 0 a hit, bit 1 its accent, bits 2..6 its chance code (an empty cell:
 * GRID_TINT in a C row), bit 7 the step playing; GRID_CUR in step record's cursor column. w: the note word starting
 * there, 1 a note through it, 0 none */
static uint32_t seq_grid_state(uint32_t w, int k, int32_t len, int pos, int tint, int cur)
{
    uint32_t s = 0;
    if (k >= len)
        return GRID_PAST;
    if (w == 1u)
        return GRID_TIE;                         /* (a tie looks the same in the cursor's column: its tick shows it) */
    if (cur && !w)
        return GRID_CUR | (tint ? GRID_TINT : 0u);
    if (w) {
        uint32_t ch = (w >> 26) & 31u;
        s = 1u | (((w >> 19) & 127u) == ACCENT_VEL ? 2u : 0u) | (ch > 19u ? 0u : ch) << 2;   /* (a condition: GRID_COND) */
    } else if (tint)
        s = GRID_TINT;
    return s | (k == pos && (!(s & 1u) || s >> 2) ? 0x80u : 0u);   /* (a full hit looks the same under the playhead) */
}

/* a cell painted as code s (was: as drawn); a tie also fills the gap to the cell before, which a cell no longer tied clears */
static void seq_grid_paint(uint32_t r, uint32_t i, uint32_t s, uint32_t was)
{
    uint32_t x = seq_grid_x(i), y = GRID_Y + GRID_RH * r, fill;
    uint16_t empty = (s & GRID_CUR) ? C_CUR : (s & 0x80u) ? C_HINT : (s & 0x7Fu) == GRID_TINT ? ((i & 3u) ? C_CROW : C_CBEAT)
                     : (i & 3u) ? C_TRACK : C_BEAT;
    if (i && (s == GRID_TIE || was == GRID_TIE)) {
        uint32_t gx = seq_grid_x(i - 1u) + GRID_CW;
        lcd_fill(gx, y, x - gx, GRID_CH, s == GRID_TIE ? C_DIM : C_BG);
    }
    if (s == GRID_PAST || s == GRID_TIE) {
        lcd_fill(x, y, GRID_CW, GRID_CH, s == GRID_TIE ? C_DIM : C_BG);
        return;
    }
    fill = (s & 1u) ? GRID_CH * (100u - 5u * ((s >> 2) & 31u)) / 100u : 0u;
    if (fill < GRID_CH)
        lcd_fill(x, y, GRID_CW, GRID_CH - fill, empty);
    if (fill)
        lcd_fill(x, y + GRID_CH - fill, GRID_CW, fill, (s & 2u) ? C_ACC : C_FG);
    if (s & GRID_COND) {                         /* a trig condition (#674): a corner of 4, 3, 2, 1 px */
        lcd_fill(x, y, 4, 1, P_SKY);
        lcd_fill(x, y + 1u, 3, 1, P_SKY);
        lcd_fill(x, y + 2u, 2, 1, P_SKY);
        lcd_fill(x, y + 3u, 1, 1, P_SKY);
    }
    if (s & GRID_DRONE)                          /* a drone (#384): tied round the loop onto its own step */
        lcd_fill(x, y + GRID_CH / 2u - 2u, 3, 5, C_DIM);
    if (s & GRID_LOCK) {                         /* a step with P-locks (#519 Q11): a corner of 4, 3, 2, 1 px */
        lcd_fill(x + GRID_CW - 4u, y, 4, 1, P_GOLD);
        lcd_fill(x + GRID_CW - 3u, y + 1u, 3, 1, P_GOLD);
        lcd_fill(x + GRID_CW - 2u, y + 2u, 2, 1, P_GOLD);
        lcd_fill(x + GRID_CW - 1u, y + 3u, 1, 1, P_GOLD);
    }
    if (s >> GRID_TIME_SHIFT) {                  /* a ratchet: thin cuts through the hit; micro timing: a foot of 3 x 2 px */
        uint32_t v = s >> GRID_TIME_SHIFT, rt = v / 3u + 1u, k;
        if (v == GRID_FLAM)                      /* (a flam: its grace hit a quarter of the cell) */
            lcd_fill(x + GRID_CW / 4u, y + GRID_CH - fill, 1, fill, empty);
        else {
            for (k = 1; k < rt; k++)
                lcd_fill(x + GRID_CW * k / rt, y + GRID_CH - fill, 1, fill, empty);
            if (v % 3u)
                lcd_fill(v % 3u == 1u ? x : x + GRID_CW - 3u, y + GRID_CH - 2u, 3, 2, P_LILAC);
        }
    }
}

/* the roll's marker of column i (#241): a small triangle over the top row (up) or under the bottom row (down), pointing
 * at notes outside the window on that step; on: drawn, else cleared */
#define MARK_UP_Y (GRID_Y - 4u)                     /* y 40..42: under the info line */
#define MARK_DN_Y (GRID_Y + GRID_RH * 7u + GRID_CH) /* y 192..194: over the playhead's tick */
static void seq_grid_mark_paint(uint32_t i, int down, int on)
{
    uint32_t x = seq_grid_x(i), y = down ? MARK_DN_Y : MARK_UP_Y, k;
    if (!on) {
        lcd_fill(x + 2u, y, 6, 3, C_BG);
        return;
    }
    for (k = 0; k < 3u; k++) {                   /* rows 2, 4, 6 px wide (down: 6, 4, 2) */
        uint32_t w = 2u + 2u * (down ? 2u - k : k);
        lcd_fill(x + 5u - w / 2u, y + k, w, 1, C_DIM);
    }
}

/* row r's name at the left (a drum row muted, #1510: dim) */
static void seq_grid_name(int map, uint32_t r, int muted)
{
    char name[16];
    int sel = r == seq_row;
    uint16_t bg = C_BG;
    if (map >= 0)
        seq_row_name(map, r, name);
    else {
        uint32_t note = seq_grid_note(map, r);
        seq_note_name(name, note)[0] = 0;
        bg = note % 12u ? C_BG : C_CROW;
    }
    name[8] = 0;
    text_bc(&FONT_S, 4, GRID_Y + GRID_RH * r, name, sel ? C_BG : muted ? C_DIM : C_FG, sel ? (muted ? C_DIM : C_ACC) : bg, GRID_NAME_W, TA_LEFT);
}

/* a text line of the grid page, drawn when it is not on the LCD as it is */
static void seq_grid_line(uint32_t n, uint32_t y, const char *s, uint16_t fg, uint32_t field)
{
    uint32_t i;
    for (i = 0; s[i] && s[i] == seq_grid_text[n][i]; i++)
        ;
    if (seq_grid_ok && s[i] == seq_grid_text[n][i])
        return;
    for (i = 0; s[i] && i < sizeof seq_grid_text[n] - 1u; i++)
        seq_grid_text[n][i] = s[i];
    seq_grid_text[n][i] = 0;
    text_bc(&FONT_S, 8, y, s, fg, C_BG, field, TA_LEFT);
}

/* the ground of a whole redraw: the page's colour everywhere but under the 128 cells, which seq_grid_draw paints whole
 * next (a cell is always painted edge to edge: seq_grid_paint), so their pixels go out once (a whole SEQ page was the
 * ground and then the cells over it) */
static void seq_grid_ground(void)
{
    uint32_t i, r, x1 = seq_grid_x(15) + GRID_CW;
    lcd_fill(0, BAR_H, 240, GRID_Y - BAR_H, C_BG);                       /* the info line's band */
    lcd_fill(0, GRID_Y, seq_grid_x(0), GRID_TICK_Y - GRID_Y, C_BG);       /* the names' column */
    lcd_fill(x1, GRID_Y, 240u - x1, GRID_TICK_Y - GRID_Y, C_BG);          /* right of the last cell */
    for (i = 0; i + 1u < 16u; i++)                                        /* the gaps between the columns */
        lcd_fill(seq_grid_x(i) + GRID_CW, GRID_Y, seq_grid_x(i + 1u) - seq_grid_x(i) - GRID_CW, GRID_TICK_Y - GRID_Y, C_BG);
    for (r = 0; r < ENG_DRUM_ROWS; r++)                                   /* the gaps under each row of cells */
        lcd_fill(seq_grid_x(0), GRID_Y + GRID_RH * r + GRID_CH, x1 - seq_grid_x(0), GRID_RH - GRID_CH, C_BG);
    lcd_fill(0, GRID_TICK_Y, 240, 240u - GRID_TICK_Y, C_BG);              /* the playhead, the track and hint lines */
}

static void seq_grid_draw(int full, int mod, int map, const char *info)
{
    uint32_t cell[ENG_DRUM_ROWS][16], note[ENG_DRUM_ROWS], r, i, mark = 0, locked = 0, hit = 0;
    uint32_t lo = map >= 0 ? 0xFFu - seq_rl_first() / ENG_DRUM_ROWS : seq_roll_lo;   /* (a drum grid: 0xFF less its bank) */
    uint8_t tim[ENG_DRUM_ROWS][16];              /* each hit's GRID_TIME_SHIFT code (#675, #677) */
    const uint32_t *ws;
    int nn = eng_steps_notes((uint32_t)mod, &ws), j, pos = eng_steps_pos((uint32_t)mod), tick;
    int32_t len = seq_len(mod), k0 = seq_pg * 16;
    char line[64], num[8], *p;
    const char *hint;
    int remark = !full && !seq_grid_ok;          /* the markers' columns unknown: each drawn or cleared */
    if (full || !seq_grid_ok) {
        if (full)
            seq_grid_ground();
        for (r = 0; r < ENG_DRUM_ROWS; r++)
            for (i = 0; i < 16u; i++)
                seq_grid_cell[r][i] = GRID_NONE;
        seq_grid_row = -1;
        seq_grid_tick = -2;
        seq_grid_cur = -2;
        seq_grid_mark = 0;
        seq_grid_ok = 0;
    }
    for (r = 0; r < ENG_DRUM_ROWS; r++) {        /* the page's notes, by row, from one pass over the track's notes */
        note[r] = seq_grid_note(map, r);
        for (i = 0; i < 16u; i++)
            cell[r][i] = 0;
        memset(tim[r], 0, sizeof tim[r]);
    }
    for (j = 0; j < nn; j++) {
        int k = (int)(ws[j] & 63u) - k0, c;
        uint32_t pn = (ws[j] >> 12) & 127u;
        if (map < 0 && (pn < lo || pn > lo + 7u))    /* the roll: a note above / below the window, on the steps it sounds */
            for (c = 0; c < 16; c++)
                if (k0 + c < len && (c == k || eng_note_through(ws[j], (uint32_t)(k0 + c), (uint32_t)len)))
                    mark |= 1u << (c + (pn < lo ? 16 : 0));
        for (r = 0; r < ENG_DRUM_ROWS; r++)
            if (((ws[j] >> 12) & 127u) == note[r]) {
                if (k >= 0 && k < 16 && cell[r][k] <= 1u)
                    cell[r][k] = ws[j];
                else if (k >= 0 && k < 16 && ENG_IS_TIME(ws[j]) && !((cell[r][k] ^ ws[j]) & 0x7F03Fu) && !eng_note_drone(cell[r][k]))
                    tim[r][k] = (uint8_t)(ENG_TIME_RATCHET(ws[j]) == ENG_HITS_FLAM ? GRID_FLAM :
                                          (ENG_TIME_RATCHET(ws[j]) - 1u) * 3u + (ENG_TIME_MICRO(ws[j]) < 0 ? 1u : ENG_TIME_MICRO(ws[j]) > 0 ? 2u : 0u));
                for (c = 0; c < 16; c++)         /* (the steps it goes on through, across the loop point too: #384) */
                    if (!cell[r][c] && eng_note_through(ws[j], (uint32_t)(k0 + c), (uint32_t)len))
                        cell[r][c] = 1u;
            }
    }
    seq_grid_line(0, 26, info, C_FG, 224);
    {                                            /* the steps with P-locks (#524): bit i; and those with a hit shown */
        uint32_t lp = seq_lock_pat(mod);
        for (i = 0; i < 16u; i++)
            if (k0 + (int)i < len && eng_locks_step((uint32_t)mod, lp, (uint32_t)(k0 + (int)i)))
                locked |= 1u << i;
        for (r = 0; r < ENG_DRUM_ROWS; r++)
            for (i = 0; i < 16u; i++)
                if (cell[r][i] > 1u)
                    hit |= 1u << i;
    }
    for (r = 0; r < ENG_DRUM_ROWS; r++) {
        int tint = map < 0 && note[r] % 12u == 0u, rm = map >= 0 && eng_steps_row_muted((uint32_t)mod, note[r]);
        if (!seq_grid_ok || ((int)r == seq_grid_row) != (r == seq_row) || lo != seq_grid_lo || (seq_grid_rm >> r & 1u) != (uint32_t)rm) {
            seq_grid_name(map, r, rm);
            seq_grid_rm = (uint8_t)(rm ? seq_grid_rm | 1u << r : seq_grid_rm & ~(1u << r));
        }
        for (i = 0; i < 16u; i++) {
            uint32_t s = seq_grid_state(cell[r][i], k0 + (int)i, len, pos, tint, sr_on && k0 + (int)i == sr_k);
            if ((locked >> i & 1u) && s != GRID_PAST && s != GRID_TIE && (hit >> i & 1u ? cell[r][i] > 1u : r == seq_row))
                s |= GRID_LOCK;                  /* (on the step's hits; a step without one: the selected row's cell) */
            if (s != GRID_PAST && cell[r][i] > 1u && eng_note_drone(cell[r][i]))
                s |= GRID_DRONE;
            if (s != GRID_PAST && cell[r][i] > 1u && ((cell[r][i] >> 26) & 31u) == ENG_NOTE_COND)
                s |= GRID_COND;
            if (s != GRID_PAST && cell[r][i] > 1u)
                s |= (uint32_t)tim[r][i] << GRID_TIME_SHIFT;
            if (s != seq_grid_cell[r][i]) {
                seq_grid_paint(r, i, s, seq_grid_cell[r][i]);
                seq_grid_cell[r][i] = (uint16_t)s;
            }
        }
    }
    seq_grid_row = (int8_t)seq_row;
    seq_grid_lo = (uint8_t)lo;
    if (mark != seq_grid_mark || remark) {       /* the markers: only the columns that changed */
        for (i = 0; i < 32u; i++)
            if (((mark ^ seq_grid_mark) >> i & 1u) || remark)
                seq_grid_mark_paint(i & 15u, i >= 16u, (int)(mark >> i & 1u));
        seq_grid_mark = mark;
    }
    tick = pos >= k0 && pos < k0 + 16 ? pos - k0 : -1;
    if (tick != seq_grid_tick) {                 /* the playhead's tick: off the old column, onto the new */
        if (seq_grid_tick >= 0)
            lcd_fill(seq_grid_x((uint32_t)seq_grid_tick), GRID_TICK_Y, GRID_CW, 3, C_BG);
        if (tick >= 0)
            lcd_fill(seq_grid_x((uint32_t)tick), GRID_TICK_Y, GRID_CW, 3, C_ACC);
        seq_grid_tick = (int8_t)tick;
    }
    tick = sr_on && sr_k >= k0 && sr_k < k0 + 16 ? sr_k - k0 : -1;
    if (tick != seq_grid_cur) {                  /* step record's cursor tick: off the old column, onto the new */
        if (seq_grid_cur >= 0)
            lcd_fill(seq_grid_x((uint32_t)seq_grid_cur), GRID_CUR_Y, GRID_CW, 2, C_BG);
        if (tick >= 0)
            lcd_fill(seq_grid_x((uint32_t)tick), GRID_CUR_Y, GRID_CW, 2, P_SKY);
        seq_grid_cur = (int8_t)tick;
    }
    seq_shown_pos = (int8_t)pos;
    fmt_int(num, (int32_t)seq_trk + 1);
    p = put(line, "TRACK ");
    p = put(p, num);
    *p++ = '/';
    fmt_int(num, eng_steps_count());
    p = put(p, num);
    if (seq_armed_trk() == (int)seq_trk)        /* the track line's marks: ARMED (#179), MUTED */
        p = put(p, "  ARMED");
    if (eng_steps_muted((uint32_t)mod))
        p = put(p, "  MUTED");
    {                                            /* the hints where they fit (#231; the track shown is armed: #395; step
                                                  * record's, #532) */
        char *q = put(put(p, "  "), sr_on ? HINT_ROW_SR_ACCENT : HINT_ROW_TRACK);   /* (controls.h, #553) */
        *put(put(q, "  "), !sr_on ? HINT_ROW_CLEAR : seq_map() >= 0 && drum_key_row(seq_rl_n, 9) >= 0 ? HINT_ROW_SR_BACK_SEL
            : HINT_ROW_SR_BACK) = 0;                /* (black key 10 a drum row: SEL + black key 10 the step back) */
        if (text_w(&FONT_S, line, -1) > 224u)
            *q = 0;
        if (text_w(&FONT_S, line, -1) > 224u)
            *p = 0;
    }
    seq_grid_line(1, 202, line, C_DIM, 224);
    /* the hint line (FONT_S, at most 228 px: export-defs checks it), in the controls table's words (controls.ts HINTS,
     * #553): a step held, its knobs; a patch with no notes in any pattern while the store holds an entry, how to fill it
     * (#1202 G8: before the roll's, not before step record's, a live take's or a held step's); a track of more than 16
     * steps, OCT's pages (#490); else SEL's SONG page */
    if (sr_on)
        hint = map < 0 && !sr_preview ? HINT_STEP_SILENT : HINT_STEP_RECORD;
    else if (seq_play_keys() && (seq_kbd() || seq_held >= 0 || !seq_patch_empty()))
        hint = seq_kbd() ? HINT_LIVE : HINT_ROLL;
    else if (seq_held >= 0)
        hint = HINT_HELD_DRUM;
    else if (map >= 0 && seq_rec && seq_mod_armed(mod))
        hint = len > 16 ? HINT_DRUM_REC_LONG : HINT_DRUM_REC;
    else if (seq_patch_empty())
        hint = HINT_EMPTY;
    else if (map >= 0)
        hint = len > 16 ? HINT_DRUM_LONG : HINT_DRUM;
    else
        hint = HINT_ROLL;
    seq_grid_line(2, 222, hint, C_HINT, 228);
    seq_grid_ok = 1;
}

/* the page: the info line (y 26: the page's steps of the track's length, its rate and swing when not straight), then the
 * grid (seq_grid_draw, above) */
static void seq_draw(int full)
{
    char line[40], num[8], *p;
    int mod = seq_module(), map = seq_map();
    int32_t len;
    seq_clamp();
    if (seq_br_at) {                             /* the stored patterns' browser instead of the grid */
        if (seq_br_draw(full))
            return;
        full = 1;                                /* (it closed: the grid over it) */
    }
    if (mod < 0) {
        seq_grid_ok = 0;
        if (full) {
            lcd_fill(0, BAR_H, 240, 240u - BAR_H, C_BG);
            text_bc(&FONT_M, 10, 56, "This patch has no Steps module.", C_FG, C_BG, 224, TA_LEFT);
            text_bc(&FONT_S, 10, 80, "Add one in the editor.", C_DIM, C_BG, 224, TA_LEFT);
            text_bc(&FONT_S, 10, 222, HINT_NO_TRACK, C_HINT, C_BG, 224, TA_LEFT);
        }
        return;
    }
    if (map < 0)
        seq_roll_aim(mod);
    len = seq_len(mod);
    fmt_int(num, seq_pg * 16 + 1);              /* 1-16 OF 32  RATE 1/16  SW 66% */
    p = put(line, num);
    *p++ = '-';
    fmt_int(num, seq_pg * 16 + 16 < len ? seq_pg * 16 + 16 : len);
    p = put(p, num);
    p = put(p, " OF ");
    fmt_int(num, len);
    p = put(p, num);
    p = put(p, "  RATE ");
    {                                            /* (the pattern's own rate, else the track's) */
        int rt = eng_pattern_rate((uint32_t)mod, (uint32_t)eng_pattern_playing((uint32_t)mod));
        p = put_param(p, &DEFS[T_STEPS], STEPS_P_RATE, rt >= 0 && eng_pattern_has((uint32_t)mod, (uint32_t)eng_pattern_playing((uint32_t)mod)) ? rt << 16 : eng_get_param((uint32_t)mod, STEPS_P_RATE));
    }
    {
        int32_t sw = (eng_get_param((uint32_t)mod, STEPS_P_SWING) + 32768) >> 16;
        if (sw > 50) {
            p = put(p, "  SW ");
            fmt_int(num, sw);
            p = put(p, num);
            *p++ = '%';
        }
    }
    *p = 0;
    seq_grid_draw(full, mod, map, line);
}

/* ---- the SONG page (#375; the owner, 2026-10-27: D-541, D-544): SEL tapped on the SEQ page. A song's entries, one a row
 * (03  P12  +5: its number, pattern, shift), an END row after the last; the patch plays its songs or its selected pattern.
 *   SELECT          the cursor (an entry, or END)
 *   K1              the entry's pattern; on END: adds an entry (the selected pattern, no shift); FX held: a copy of the
 *                   entry inserted before it
 *   K2              the entry's shift, -12..+12 semitones (a track that plays a Drum map is never shifted)
 *   K4              right: the song plays (from the end of each track's pass, its first entry), left: the pattern again
 *   ALGO            the song, 1..8 (while one plays, that one plays)
 *   SEQ held + REC  deletes the entry, asked first (REC again within 3 s), as the track clear
 *   PRESET          the pattern, as on the SEQ page
 *   SEL / HOME      back to the SEQ page
 * The entry the selected track plays is marked (a coral triangle and number, #582; stopped: none, the bar says SONG n
 * STOPPED); only the rows that changed are redrawn. Edits go into the running patch (SAVE
 * keeps them) and to the editor (SONG_NOW, PATTERN_NOW). */
#define SONG_ROWS 8u
#define SONG_Y 44u
#define SONG_RH 19u
static uint8_t song_sel;                /* the song shown (0..ENG_SONGS - 1) */
static uint8_t song_cur, song_top;      /* the cursor (an entry, or the song's length: END), the first row shown */
static char song_text[SONG_ROWS + 3u][48] UI_POOL;   /* the rows, the info, the footer and the hint as drawn (a row's first byte: 1 the cursor, 2 not, | 4 the entry playing) */
static uint8_t song_ok;                 /* the page is on the LCD as song_text says */
static int16_t song_shown_play = -2;    /* the entry playing as drawn */
static int8_t song_shown_run = -1;      /* the transport as the bar last said it (SONG n PLAYS / STOPPED) */
                                        /* song_del_at: SEQ held + REC: fm1_ms | 1 of the press that asked, 0 none */
static uint8_t song_del_k;              /* ... the entry it asked for */

static int song_len(void) { return eng_song_len(song_sel); }
/* the entry the selected track plays in the song shown, -1 when that song does not play or the transport is stopped
 * (#582: stopped, no marker) */
static int song_playing(void)
{
    int mod = seq_module();
    return mod >= 0 && eng_song() == song_sel + 1 && eng_transport_running() ? eng_song_entry((uint32_t)mod) : -1;
}
/* PLAY on the SONG page (#596, panel.c play_toggle): where the start plays from, as the Song Position it sends (sixteenths
 * from the song's top, at most 16383): the cursor's entry's start on the selected track, while the song shown is the one
 * that plays (K4) and the cursor is on an entry after the first; else 0, the top (Start) */
static uint32_t song_play_spp(void)
{
    int mod = seq_module(), t;
    if (page != PAGE_SONG || mod < 0 || eng_song() != song_sel + 1 || !song_cur || song_cur >= song_len())
        return 0;
    t = eng_song_ticks((uint32_t)mod, song_sel, song_cur);
    return t <= 0 ? 0u : (uint32_t)t / 6u < 16383u ? (uint32_t)t / 6u : 16383u;
}
/* the page about to open (panel.c, SEL tapped on the SEQ page): the song playing, else the last one shown */
static void song_prep(void)
{
    if (eng_song())
        song_sel = (uint8_t)(eng_song() - 1);
    song_cur = song_top = 0;
    song_del_at = 0;
    song_ok = 0;
}
/* the song's entries changed: into the running binary and to the editor */
static void song_sync(void)
{
    m1_patch_patterns();
    m1_song_now(song_sel);
}
/* the pattern store (#901, patlink.c) on the SEQ page: the selected pattern kept as a copy in it (FX held + SAVE, #1202
 * P1: a new entry no patch links, which nothing frees), or its entries loaded into the selected pattern one by one (SEL
 * held + PRESET). SEL's release then opens nothing (as after the pen) */
static uint16_t seq_pl_at;              /* the stored entry the last load took (pl_step goes on from it), 0 none */
static const char *const SEQ_PL_KEPT[] = { "PATTERN STORE FULL", "PATTERN NOT SAVED", "", "KEPT AS: " };   /* (pl_keep + 2) */
static const char *const SEQ_PL_LOADED[] = { "PATCH FULL", MSG_NOT_LOADED, "", "LOCKS LEFT OUT: OTHER LAYOUT" };   /* (pl_load_entry + 2) */
static int seq_pl_pattern(void)
{
    seq_pen_ms = fm1_ms | 1u;
    if (eng_pattern() < 0 || !eng_steps_count()) {
        ui_msg("NO STEPS MODULE", 1000);
        return -1;
    }
    return eng_pattern();
}
static void seq_pattern_keep(void)
{
    char got[PT_NAME + 1u], m[40], *q;
    int p = seq_pl_pattern(), rc;
    if (p < 0)
        return;
    rc = pl_keep((uint32_t)p, got);
    q = put(m, pt_on ? SEQ_PL_KEPT[rc + 2] : MSG_NO_PATTERN_STORE);
    if (rc > 0)
        q = put(q, got);
    q[0] = 0;
    ui_msg(m, 1500);
    ui_dirty = ui_dirty ? ui_dirty : 1;
}
/* the bar after stored entry `got` loaded into pattern p (pl_load_entry's rc) */
static void seq_pl_said(int p, int rc, const char *got)
{
    char m[40], num[8], *q;
    seq_held = -1;
    fmt_int(num, p + 1);
    q = rc == 1 ? m : put(put(put(m, "P"), num), ": ");
    q = put(q, rc ? SEQ_PL_LOADED[rc + 2] : got);
    q[0] = 0;
    ui_msg(m, 1500);
    ui_dirty = ui_dirty ? ui_dirty : 1;          /* (the cells of the pattern loaded) */
}
static void seq_pattern_load(int32_t d)
{
    char got[PT_NAME + 1u];
    int p = seq_pl_pattern();
    if (p < 0)
        return;
    if (!seq_pl_at)
        seq_pl_at = (uint16_t)pl_link((uint32_t)p);
    for (; d; d += d > 0 ? -1 : 1)
        seq_pl_at = (uint16_t)pl_step(seq_pl_at, d);
    seq_pl_said(p, pl_load_entry((uint32_t)p, seq_pl_at, got), got);
}

/* the stored patterns' browser (#1202 G8): SEQ held + SEL on the SEQ page opens it (no store: NO PATTERN STORE; an empty
 * one: NO STORED PATTERNS). The page shows the store's entries in the store's order (pl_step: by id) instead of the grid,
 * from the one the selected pattern links (else the first): the pattern it loads into and the cursor's place (LOAD INTO
 * P03  3/12), then a row an entry, as the store names it (KEPT after a kept copy), the cursor's row highlighted, eight
 * rows a page. PRESET moves the cursor (round), SEL loads its entry into the selected pattern (pl_load_entry: patterns 2..64
 * link it, pattern 1 copies it; the bar as SEL held + PRESET's: P03: NAME, PATCH FULL, LOCKS LEFT OUT: OTHER LAYOUT), HOME
 * closes it without loading. Any other button, a key or another knob closes it without loading and then does its own job
 * (panel.c), as do leaving the page and another patch. The releases of the buttons it took do nothing */
static void seq_br_close(void)
{
    if (!seq_br_at)
        return;
    seq_br_at = seq_br_shown = 0;
    ui_dirty = 2;
}
static void seq_br_open(void)
{
    pt_info_t in;
    int p = seq_pl_pattern();
    uint32_t id;
    if (p < 0)
        return;
    if (!pt_on) {
        seq_msg_due = MSG_NO_PATTERN_STORE;
        return;
    }
    id = pl_link((uint32_t)p);
    if (!id || id > PT_ID_MAX || pt_stat(id, &in))
        id = pl_step(0, 1);
    if (!id) {
        seq_msg_due = MSG_NO_STORED_PATTERNS;
        seq_msg_ms = 1500;
        return;
    }
    sr_stop();
    seq_held = -1;
    seq_br_at = (uint16_t)id;
    seq_br_shown = 0;
    seq_br_gen = (uint8_t)pages_gen();
    ui_dirty = 2;
}
static void seq_br_step(int32_t d)
{
    for (; d && seq_br_at; d += d > 0 ? -1 : 1)
        seq_br_at = (uint16_t)pl_step(seq_br_at, d);
    ui_dirty = ui_dirty ? ui_dirty : 1;
}
static void seq_br_load(void)
{
    char got[PT_NAME + 1u];
    uint32_t id = seq_br_at;
    int p;
    seq_br_close();
    if (!id || (p = seq_pl_pattern()) < 0)
        return;
    seq_pl_at = (uint16_t)id;                    /* (SEL held + PRESET goes on from it) */
    seq_pl_said(p, pl_load_entry((uint32_t)p, id, got), got);
}
/* the browser on the SEQ page (seq_draw): whole, or nothing when the cursor is as drawn. 0: it closed (another patch, the
 * store emptied) */
static int seq_br_draw(int full)
{
    char t[48], num[8], *q;
    pt_info_t in;
    pt_hdr_t h;
    uint32_t loc, n = 0, k = 0, row, id;
    int p = eng_pattern();
    if (seq_br_gen != (uint8_t)pages_gen() || p < 0 || !pt_on
        || (pt_stat(seq_br_at, &in) && !(seq_br_at = (uint16_t)pl_step(seq_br_at, 1)))) {
        seq_br_at = seq_br_shown = 0;
        return 0;
    }
    if (!full && seq_br_shown == seq_br_at)
        return 1;
    if (full || !seq_br_shown)
        lcd_fill(0, BAR_H, 240, 240u - BAR_H, C_BG);
    pt_ensure();
    for (loc = 0; !pt_iter(&loc, &h); loc += pt_size(h.len))   /* (the entries, and those before the cursor: one walk) */
        if (PT_LIVE(h.magic)) {
            n++;
            k += h.id < seq_br_at;
        }
    q = put2(put(t, MSG_BR_INTO), p + 1);
    fmt_int(num, (int32_t)k + 1);
    q = put(put(q, "  "), num);
    fmt_int(num, (int32_t)n);
    q = put(put(q, "/"), num);
    q[0] = 0;
    text_bc(&FONT_S, 8, 26, t, C_FG, C_BG, 224, TA_LEFT);
    for (id = seq_br_at, row = k % SONG_ROWS; row && id; row--)   /* (the page's first entry) */
        id = pl_before(id);
    for (row = 0; row < SONG_ROWS; row++, id = id ? pl_after(id) : 0u) {
        uint32_t y = SONG_Y + SONG_RH * row;
        if (!id || pt_stat(id, &in)) {
            lcd_fill(0, y, 240, SONG_RH, C_BG);
            continue;
        }
        q = put(t, in.name);
        if (in.kept)
            q = put(q, MSG_BR_KEPT);
        q[0] = 0;
        text_bc(&FONT_S, 8, y, t, id == seq_br_at ? C_BG : C_FG, id == seq_br_at ? C_ACC : C_BG, 224, TA_LEFT);
    }
    text_bc(&FONT_S, 8, 222, HINT_BROWSE, C_HINT, C_BG, 228, TA_LEFT);
    seq_br_shown = seq_br_at;
    seq_grid_ok = 0;                             /* (the grid is not on the LCD) */
    return 1;
}
/* PRESET on the SEQ or SONG page: the patch's pattern, d patterns on (SEL held on the SEQ page with the store on: a stored
 * pattern into it) */
static void seq_pattern_step(int32_t d)
{
    char m[32];
    int p = eng_pattern();
    if (page == PAGE_SEQ && pt_on && (panel_held >> BTN_PEN & 1u)) {
        seq_pattern_load(d);
        return;
    }
    if (p < 0 || !eng_steps_count()) {
        ui_msg("NO STEPS MODULE", 1000);
        return;
    }
    p = clampi(p + d, 0, ENG_PATTERNS - 1);
    if (p == eng_pattern())
        return;
    eng_pattern_set((uint32_t)p);
    m1_patch_patterns();
    m1_pattern_now();
    {
        int mod = seq_module();
        char *q = put(put2(put(m, "PATTERN "), p + 1), eng_song() ? " (SONG PLAYS)" : eng_transport_running() ? " NEXT" : "");
        if (!eng_song() && p > 0 && mod >= 0 && !eng_pattern_has((uint32_t)mod, (uint32_t)p))
            q = put(q, ": COPY OF 01");             /* (#582: a pattern the track has not got plays its pattern 1, and an
                                                     * edit makes it from that first) */
        q[0] = 0;
    }
    ui_msg(m, 1000);
    if (!ui_dirty)
        ui_dirty = 1;
}
/* the knobs on the SONG page (panel.c panel_encoders): st[0..6] = SELECT, ALGO, K1..K4, PRESET */
static void song_knobs(int32_t *st)
{
    int n = song_len(), changed = 0, e;
    if (st[1]) {                                 /* ALGO: the song (while one plays, this one) */
        song_sel = (uint8_t)(((int32_t)song_sel + ENG_SONGS * 8 + st[1]) % ENG_SONGS);
        song_cur = song_top = 0;
        if (eng_song() && eng_song() != song_sel + 1) {
            eng_song_set(song_sel + 1u);
            m1_patch_patterns();
            m1_pattern_now();
        }
        n = song_len();
        header_draw();
    }
    if (st[0])
        song_cur = (uint8_t)clampi((int32_t)song_cur + st[0], 0, n);
    if (st[2]) {
        if (song_cur >= n) {                     /* END: a new entry, the selected pattern (#582: as PRESET picked it; it
                                                  * was the last entry's) */
            if (n < ENG_SONG_LEN && !eng_song_put(song_sel, (uint32_t)n, (uint32_t)eng_pattern(), 0))
                changed = 1;
            else if (n >= ENG_SONG_LEN)
                ui_msg("SONG FULL: 64 ENTRIES", 1000);
        } else if (panel_held >> BTN_ACC & 1u) { /* FX held: a copy before it (the 303's INS) */
            if (!eng_song_insert(song_sel, song_cur))
                changed = 1;
            else
                ui_msg("SONG FULL: 64 ENTRIES", 1000);
        } else {
            e = eng_song_get(song_sel, song_cur);
            changed = !eng_song_put(song_sel, song_cur, (uint32_t)clampi((e & 0xFF) + st[2], 0, ENG_PATTERNS - 1), (int8_t)(e >> 8));
        }
    }
    if (st[3] && song_cur < song_len()) {
        e = eng_song_get(song_sel, song_cur);
        changed |= !eng_song_put(song_sel, song_cur, (uint32_t)(e & 0xFF), clampi((int8_t)(e >> 8) + st[3], -ENG_SHIFT_MAX, ENG_SHIFT_MAX));
    }
    if (st[5]) {                                 /* K4: the song plays (right) or the pattern (left) */
        uint32_t want = st[5] > 0 ? song_sel + 1u : 0u;
        if ((int)want != eng_song()) {
            eng_song_set(want);
            m1_patch_patterns();
            m1_pattern_now();
            ui_msg(want ? "SONG PLAYS" : "PATTERN PLAYS", 1000);
            header_draw();
        }
    }
    if (st[6])
        seq_pattern_step(st[6]);
    if (changed)
        song_sync();
    ui_dirty = ui_dirty ? ui_dirty : 1;
}
/* SEQ held + REC on the SONG page: the entry at the cursor deleted, asked first (as seq_clear_press) */
static void song_del_press(void)
{
    char num[4];
    if (song_cur >= song_len()) {
        seq_msg_due = "NO ENTRY HERE";
        return;
    }
    put2(num, song_cur + 1);
    if (song_del_at && song_del_k == song_cur && fm1_ms - (song_del_at & ~1u) < SEQ_CLEAR_MS) {
        song_del_at = 0;
        (void)eng_song_delete(song_sel, song_cur);
        song_sync();
        put(put(put(seq_msg_buf, "ENTRY "), num), " DELETED")[0] = 0;
        seq_msg_due = seq_msg_buf;
        seq_msg_ms = 1200;
        ui_dirty = ui_dirty ? ui_dirty : 1;
        return;
    }
    song_del_at = fm1_ms | 1u;
    song_del_k = song_cur;
    put(put(put(seq_msg_buf, "DELETE ENTRY "), num), MSG_REC_AGAIN)[0] = 0;
    seq_msg_due = seq_msg_buf;
    seq_msg_ms = SEQ_CLEAR_MS;
}
static void song_bar(void)
{
    char b[32], *p = b;
    p = put(p, MSG_SONG);
    *p++ = (char)('1' + song_sel);
    song_shown_run = (int8_t)(eng_transport_running() != 0);
    p = put(p, eng_song() == song_sel + 1 ? (song_shown_run ? MSG_SONG_RUNS : MSG_SONG_STOPPED) : eng_song() ? " (SONG " : " (PATTERN P");
    if (eng_song() && eng_song() != song_sel + 1) {
        *p++ = (char)('0' + eng_song());
        p = put(p, " PLAYS)");
    } else if (!eng_song())
        p = put(put2(p, eng_pattern() + 1), ")");
    *p = 0;
    bar_text(b, C_ACC);
}
/* a text line of the page, drawn when it is not on the LCD as it is (cur: the cursor's colours). mark < 0: a plain line
 * at x 8; else an entry's (or END's) row: a marker column, then the text at x 18; mark 1 the entry playing (#582): a
 * filled triangle and its number in the accent colour (on the cursor's bar both in the bar's text colour) */
#define SONG_TX 10u                     /* the row's text, from the field's left (x 8) */
static void song_line(uint32_t n, uint32_t y, const char *s, uint16_t fg, int cur, uint32_t field, int mark)
{
    uint32_t i, r, key = (cur ? 1u : 2u) | (mark > 0 ? 4u : 0u);
    if (song_ok && song_text[n][0] == (char)key) {
        for (i = 0; s[i] && s[i] == song_text[n][1u + i]; i++)
            ;
        if (s[i] == song_text[n][1u + i])
            return;
    }
    song_text[n][0] = (char)key;
    for (i = 0; s[i] && i < sizeof song_text[n] - 2u; i++)
        song_text[n][1u + i] = s[i];
    song_text[n][1u + i] = 0;
    if (mark < 0) {
        text_bc(&FONT_S, 8, y, s, cur ? C_BG : fg, cur ? C_ACC : C_BG, field, TA_LEFT);
        return;
    }
    for (r = 0; r < FONT_S.h; r++) {             /* (a scanline at a time, as text_bcn: the row never blinks) */
        uint16_t *row = lcd_line, bg = cur ? C_ACC : C_BG, ink = cur ? C_BG : fg, acc = cur ? C_BG : C_ACC;
        uint32_t px = SONG_TX, num = 0;
        int32_t k;
        for (i = 0; i < field; i++)
            row[i] = bg;
        if (mark > 0)                            /* the triangle: 5 px wide, 9 high, on the digits' height */
            for (i = 0; i < 5u; i++)
                if (r >= 2u + i && r <= 10u - i)
                    row[1u + i] = acc;
        if (r == 0u)
            scr_pend(SONG_TX, text_w(&FONT_S, s, -1), FONT_S.h, s, -1);
        for (k = 0; s[k]; k++) {
            uint32_t c = (uint8_t)s[k], j;
            const fglyph_t *g;
            const uint8_t *bits;
            uint8_t gi = c >= 0x20u && c < 0x7Fu ? FONT_S.map[c - 0x20u] : 255u;
            uint16_t col;
            if (gi == 255u)
                continue;
            num += c >= '0' && c <= '9' && num == (uint32_t)k;   /* (the leading digits: the entry's number) */
            col = mark > 0 && (uint32_t)k < num ? acc : ink;
            g = &FONT_S.g[gi];
            bits = glyph_row(&FONT_S, g, r);
            for (j = 0; bits && j < g->w; j++) {
                uint32_t a = (j & 1u) ? bits[j >> 1] & 15u : bits[j >> 1] >> 4, at = px + (uint32_t)((int32_t)j + g->x);
                if (a && at < field)
                    row[at] = mix565(col, bg, a + (a > 7u ? 1u : 0u));
            }
            px += g->adv;
            if (px >= field)
                break;
        }
        lcd_line_out(8, y + r, field);
    }
}
static void song_draw(int full)
{
    char t[40], num[8], *p;
    int n, play = song_playing();
    uint32_t r;
    if (!eng_steps_count()) {
        song_ok = 0;
        if (full) {
            lcd_fill(0, BAR_H, 240, 240u - BAR_H, C_BG);
            text_bc(&FONT_M, 10, 56, "This patch has no Steps module.", C_FG, C_BG, 224, TA_LEFT);
        }
        return;
    }
    if (full) {
        lcd_fill(0, BAR_H, 240, 240u - BAR_H, C_BG);
        song_ok = 0;
    }
    n = song_len();
    if (song_cur > n)
        song_cur = (uint8_t)n;
    if (song_cur < song_top)
        song_top = song_cur;
    if (song_cur >= song_top + SONG_ROWS)
        song_top = (uint8_t)(song_cur - SONG_ROWS + 1u);
    fmt_int(num, n);                             /* 12 ENTRIES  K4: PATTERN / SONG */
    p = put(put(t, num), n == 1 ? " ENTRY" : " ENTRIES");
    put(p, eng_song() == song_sel + 1 ? "  K4 LEFT: PATTERN" : "  K4 RIGHT: SONG")[0] = 0;
    song_line(SONG_ROWS, 26, t, C_FG, 0, 224, -1);
    for (r = 0; r < SONG_ROWS; r++) {
        int k = song_top + (int)r;
        p = t;
        if (k < n) {                             /* 03  P12  +5 (the entry playing: a triangle before it, song_line) */
            int e = eng_song_get(song_sel, (uint32_t)k), sh = (int8_t)(e >> 8);
            p = put2(p, k + 1);
            p = put2(put(p, "  P"), (e & 0xFF) + 1);
            p = put(p, "  ");
            if (sh > 0)
                *p++ = '+';
            fmt_int(num, sh);
            p = put(p, num);
        } else if (k == n)
            p = put(p, n < (int)ENG_SONG_LEN ? "END   K1: ADD" : "END   FULL");
        *p = 0;
        song_line(r, SONG_Y + SONG_RH * r, t, k > n ? C_BG : k == n ? C_DIM : C_FG, k == song_cur, 120, k < n && k == play);
    }
    /* (FONT_S, the controls table's words: controls.ts HINTS, #553) */
    song_line(SONG_ROWS + 1u, 202, HINT_SONG_1, C_DIM, 0, 224, -1);
    song_line(SONG_ROWS + 2u, 222, HINT_SONG_2, C_HINT, 0, 228, -1);
    song_shown_play = (int16_t)play;
    song_ok = 1;
}
/* every pass (seq_poll): the SONG page's marker follows the entry playing; a delete asked in vain ends */
static void song_poll(void)
{
    if (song_del_at && fm1_ms - (song_del_at & ~1u) >= SEQ_CLEAR_MS)
        song_del_at = 0;
    if (page == PAGE_SONG && song_playing() != song_shown_play && !ui_dirty)
        ui_dirty = 1;
    if (page == PAGE_SONG && song_shown_run >= 0 && song_shown_run != (eng_transport_running() != 0)
        && (!msg_until || fm1_ms >= msg_until))
        header_draw();                           /* (PLAY or stop: SONG n PLAYS / STOPPED, #582; not over a message) */
}

/* the main loop, every pass: the LEDs, and the cells when the playhead moved */
static void seq_poll(void)
{
    static int8_t kbd_was = -1;
    int mod;
    seq_take();
    if (seq_msg_due) {
        ui_msg(seq_msg_due, seq_msg_ms ? seq_msg_ms : 800u);
        seq_msg_due = 0;
        seq_msg_ms = 0;
    }
    if (seq_clear_at && fm1_ms - (seq_clear_at & ~1u) >= SEQ_CLEAR_MS)
        seq_clear_at = 0;                        /* (the clear asked in vain: its message ends with it) */
    if (seq_all_at && fm1_ms - (seq_all_at & ~1u) >= SEQ_CLEAR_MS)
        seq_all_at = 0;                          /* (clear all asked in vain) */
    song_poll();
    if (page == PAGE_SEQ && eng_steps_count()) {
        static uint8_t seq_cells_pl = 0xFFu;     /* the playing pattern the cells were last asked to show */
        uint8_t pl = (uint8_t)seq_pat_state();
        if (pl != seq_cells_pl) {                /* (the track took another pattern, a queued one at once while stopped:
                                                  * its cells and the roll's markers too, not only the bar) */
            if (seq_cells_pl != 0xFFu)
                ui_dirty = ui_dirty ? ui_dirty : 1;
            seq_cells_pl = pl;
        }
    }
    if (page == PAGE_SEQ && !seq_lv && eng_steps_count() && (seq_pat_state() != seq_shown_pat || seq_bar_mark() != seq_shown_mark
        || seq_shown_sr != (uint8_t)(sr_on ? sr_k + 1u : 0u) || seq_shown_lo != seq_bar_lo()) && !ui_yielding
        && !(msg_until && (int32_t)(fm1_ms - msg_until) < 0))
        header_draw();                           /* (a pattern taken at the end of a pass, a song's next entry, REC ended
                                                  * by PLAY or a stop (#395), step record's cursor, the roll's pitches:
                                                  * the bar, once a message on it is over) */
    if (page != PAGE_SEQ) {
        kbd_was = -1;
        return;
    }
    if (seq_armed_gen != pages_gen())            /* another patch while the page shows: its track armed (#395) */
        seq_arm_shown(0);
    if (sr_on && (sr_gen != eng_generation() || sr_trk != seq_trk || seq_module() < 0))
        sr_stop();                               /* (another patch, track: step record ends, D-808) */
    if (sr_on && (int32_t)sr_k >= seq_len(seq_module())) {
        sr_k = 0;                                /* (the pattern got shorter under the cursor) */
        ui_dirty = ui_dirty ? ui_dirty : 1;
    }
    if (seq_kbd() != kbd_was) {                  /* REC on / off on the armed roll, a stop: its keyboard or the roll */
        kbd_was = (int8_t)seq_kbd();
        ent_keys = 0;
        seq_held = -1;
        ui_dirty = ui_dirty ? ui_dirty : 1;      /* (the hint line) */
    }
    mod = seq_module();
    if (mod >= 0 && seq_map() < 0)
        seq_roll_aim(mod);
    seq_leds();
    if (mod >= 0 && !seq_lv && eng_steps_pos((uint32_t)mod) != seq_shown_pos && !ui_dirty)
        ui_dirty = 1;                            /* (the playhead; the lock view shows no grid) */
}
