/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 morgulbrut */
/* SysEx protocol of the editor (web/src/protocol.ts documents the wire format): patch upload in chunks, commit,
 * store to flash, live parameter changes. Self-contained: the includer provides
 *   static int  m1_apply(const uint8_t *patch, uint32_t len);   switch the engine to a patch, 0 = ok, else eng_load's error
 *   static int  m1_store(const uint8_t *patch, uint32_t len);   write it to flash, 0 = ok
 *   static int  m1_flash_ok(void);
 *   static void m1_send(const uint8_t *f, uint32_t n);          a full F0 .. F7 message to the host
 *   static int  m1_slot_write(uint32_t slot, const char *name, const uint8_t *p, uint32_t len);   preset bank: 0 = ok,
 *                                                               -2 = the slot holds a stored sample's piece
 *   static int  m1_slot_erase(uint32_t slot);
 *   static int  m1_slot_info(uint32_t slot, char *name, uint32_t *len);                          1 = the slot holds a preset,
 *                                                               2 = a stored sample's piece (D-1601), 0 = empty
 *   static const uint8_t *m1_slot_get(uint32_t slot, uint32_t mode, uint32_t off, uint32_t *len);   SLOT_GET: the slot's
 *                                                               patch binary (mode 0 as stored, mode 1 with every pattern
 *                                                               inside, borrowing the running patch), *len its bytes, else 0
 *                                                               and *len a status (R_SLOT_DATA's totals)
 *   static void m1_slot_back(void);                             the running patch back after a mode 1 SLOT_GET (none borrowed:
 *                                                               nothing)
 *   static uint32_t m1_diag(uint32_t page, uint8_t *out);       DIAG: up to 32 bytes of page n of the diagnostics, 0 = past the end
 *   static void m1_ui_rows(void);                               a live parameter changed: the page's rows need a redraw
 *   static void m1_preset_live(uint32_t dev, int begin, const char *name);   PRESET_LIVE (#1545): the editor loads a preset
 *                                                               into device dev (its index in the binary's device list):
 *                                                               begin, its PARAMs, then the end with the preset's name
 *   static uint32_t m1_preset_load(uint32_t dev, uint32_t key, const char *name);   PRESET_LOAD (feature bit 48, D-1698):
 *                                                               the stored preset (key, name) into device dev as a PRESET
 *                                                               turn loads it; S_OK its drawer rebuild waits for its switch,
 *                                                               S_MISSING not in the device's list, S_LOAD loaded otherwise
 *                                                               or not at all
 *   static void m1_live(uint32_t paused);                       LIVE: the editor drives the FM-1 (PRESET and program change wait);
 *                                                               paused: its patch is over the budget, so not here (#200)
 *   static uint32_t m1_presets(uint32_t k, uint32_t *structure, char *name, uint32_t *n);   the FM-1's user presets (#195): how
 *                                                               many; with k below that, preset k's structure, name (17 bytes), value count
 *   static int  m1_preset_get(uint32_t structure, const char *name, int32_t *vals, uint32_t *n);   0 = found
 *   static int  m1_preset_put(uint32_t structure, const char *name, const int32_t *vals, uint32_t n);   0 = ok, -2 full, else flash
 *   static int  m1_preset_del(uint32_t structure, const char *name);   0 = ok, -1 none
 *   static int  m1_preset_get2(uint32_t structure, const char *name, const int32_t **body, uint32_t *nw);   the record as a v2
 *                                                               payload (M1_P2_WORDS at most; a v1 record without sections);
 *                                                               0 = found
 *   static int  m1_preset_put2(uint32_t structure, const char *name, const int32_t *body, uint32_t nw);   a v2 payload: 0 = ok,
 *                                                               -2 full, -3 malformed, else flash
 *   static uint32_t m1_preset_flags(void);                      the record m1_presets read last: bit 0 v2, bit 1 DRAWER,
 *                                                               bit 2 PATTERN, bit 3 SONG
 *   static void m1_sandbox(const sb_page_t *s);                 SANDBOX: the editor's page while its patch is a sandbox patch
 *   static int  m1_midi_out(void);                              MENU > MIDI OUT is on (INFO says so, with feature bit 8)
 *   static int  m1_editor_ignore(void);                         GLO > SYSTEM > EDITOR is at IGNORE (INFO says so, with feature
 *                                                               bit 19; the firmware refuses nothing, #702)
 *   static int  m1_test_key(uint32_t id, int down);             the device test mode (#291): a panel key held / let go as if
 *                                                               by a hand (ids as the HAL's: 0..13 buttons, 14..40 the keys); 0 = ok
 *   static int  m1_test_turn(uint32_t enc, int32_t clicks);     an encoder turned (0 SELECT, 1 ALGO, 2..5 K1..K4, 6 PRESET); 0 = ok
 *   static uint32_t m1_test_screen(uint32_t k, uint8_t *out);   the screen as text: k 0xFF its head (count, page, flags, Main's
 *                                                               patch buttons u16: their jacks, #368), else
 *                                                               text k (x, y, w, h, n, n characters); the bytes written, 0 = none
 *   static void m1_tempo(uint32_t patch, uint32_t bpm, uint32_t meter);   TEMPO: the editor set GLO > PANEL > TEMPO (0 GLOBAL, 1 PATCH),
 *                                                               the global tempo (D-907, tempo_glo.h gt_set) and, from a 4th byte,
 *                                                               the time signature's index (#1011; METER_N: none sent, it stays)
 *   static void m1_arms(eng_mset_t mask);                       ARMS: the editor's armed set (#191, feature bit 20), a set of
 *                                                               the modules (0..127 with feature bit 21, #721; 0..253 with bit
 *                                                               36, #1286); no ARMS_NOW back
 *   static uint32_t m1_test_peak(void);                         the output's peak (16 bit, before MASTER) since the last call, bit
 *                                                               16 the engine runs, 17 the sound is muted (sandbox mode), 18 MASTER
 *                                                               is all the way down
 *   static void m1_pat_load(void);                              the pattern store (#901, patlink.c): the running patch (m1_cur,
 *                                                               just loaded) gets its links' stored patterns into the engine
 *   static uint64_t m1_pat_clean(void);                         the pattern store (#901, patlink.c): the linked patterns whose
 *                                                               content is the store's (bit p; bit 0 pattern 1, #1292), left out
 *                                                               of the notes, patterns and locks sections
 *   static int m1_pat_spill(uint32_t from);                     the pattern store (#1199, patlink.c): the binary could not hold
 *                                                               the patterns from..64 it holds (from 1: 2..64; 0: pattern 1
 *                                                               too, #1292); they go into the store, linked (1: some went, the
 *                                                               sections rewritten without them)
 *   static int m1_pat_back(uint32_t mod);                       the pattern store (#1292, patlink.c): track mod's pattern 1
 *                                                               back from the entry pattern 1 links cleanly (1 done, 0 none)
 *   static void m1_patch_full(void);                            main.c: an edit the patch had no room for was refused (#1199)
 *   static void m1_pat_info(uint8_t *p);                        INFO bytes 14..19 and 25: bit 1 of byte 14 (the store is on),
 *                                                               byte 15 the bank's slots, 16..19 the store's bytes free and total
 *                                                               (u16 each), byte 25 bit 1 every saved patch keeps its patterns
 *                                                               2..64 in the store (#1202)
 *   static uint32_t m1_pat_list(uint32_t after, uint8_t *e);    the stored patterns: e 0, how many; else the one after cursor
 *                                                               `after` (0: the first) as PAT's 30 bytes from its id on into e,
 *                                                               the next cursor (0 none)
 *   static const uint8_t *m1_pat_get(uint32_t id, uint32_t *len);   a stored pattern's payload (a scratch buffer), 0 none
 *   static uint32_t m1_pat_put(uint32_t *id, const char *name, const uint8_t *p, uint32_t len);   stored (*id 0: a new
 *                                                               entry, its id back; len's bit 15: a kept copy): S_OK, S_RANGE,
 *                                                               S_FLASH, S_FULL, S_MISSING
 *   static uint32_t m1_pat_del(uint32_t id, uint32_t force, uint32_t *count);   deleted: S_OK, S_MISSING, S_RANGE, S_FLASH;
 *                                                               S_USED with force 0 and *count slots whose patches link it
 *   static uint32_t m1_fact_info(uint8_t *out);                 the factory region (#915, factory.c): FACT_INFO's bytes, how many
 *   static uint32_t m1_fact_begin(void);                        FACT_BEGIN: its header erased: a status
 *   static uint32_t m1_fact_write(uint32_t s, uint32_t off, const uint8_t *p, uint32_t n);   FACT_WRITE: n bytes at off of
 *                                                               sector s (one page): a status
 *   static int  m1_fact_sum(uint32_t s, uint32_t *crc);         FACT_SUM: sector s's CRC-16, 0 = ok
 *   static int  m1_fact_read(uint32_t off, uint8_t *p, uint32_t n);   FACT_READ: n bytes from off, 0 = ok
 *   static uint32_t m1_fact_commit(const uint8_t *h);           FACT_COMMIT: the 64-byte header checked and programmed: a status
 *   static void m1_font_info(uint8_t *p);                       the font area (#602, font_area.c): INFO bytes 20..24, its flags
 *                                                               and the id of the font this firmware needs
 *   static uint32_t m1_font_begin(void);                        FONT BEGIN: its header erased: a status
 *   static uint32_t m1_font_write(uint32_t s, uint32_t off, const uint8_t *p, uint32_t n);   FONT WRITE: n bytes at off of
 *                                                               the image's sector s (one page): a status
 *   static int  m1_font_sum(uint32_t s, uint32_t *crc);         FONT SUM: the image's sector s's CRC-16, 0 = ok
 *   static uint32_t m1_font_commit(const uint8_t *h);           FONT COMMIT: the 64-byte header checked and programmed: a status
 *   static uint32_t m1_fx_count(void);                          the effect definitions (drawer.c): built in, then stored
 *   static uint32_t m1_fx_entry(uint32_t k, uint8_t *out);      definition k as EFFECT LIST's bytes from its structure on (25),
 *                                                               0 none
 *   static uint32_t m1_fx_put(uint32_t structure, uint32_t total, uint32_t off, const uint8_t *p, uint32_t n);   EFFECTS
 *                                                               PUT's chunk gathered, the last one stored: a status
 *   static uint32_t m1_fx_del(uint32_t structure, uint32_t force);   EFFECTS DEL: a status
 *   static const uint8_t *m1_fx_get(uint32_t structure, uint32_t *len);   a definition's EFD1 record, 0 none
 * and calls m1_handle() with every received frame (the bytes between F0 and F7). */
#include "engine.h"
#include "defs.h"
#include "sandbox_msg.h"

#define M1_PATCH_MAX 3840u                                   /* a bank slot is one 4 KB sector: 256 B of header, the patch */
#define M1_VERSION 1

enum { C_HELLO = 0x01, C_CHUNK = 0x10, C_COMMIT = 0x11, C_STORE = 0x12, C_PARAM = 0x20, C_ATT = 0x21, C_BYPASS = 0x22, C_RANGE = 0x23, C_TRANSPORT = 0x25, C_MUTE = 0x27, C_FOCUS = 0x29, C_TRACK = 0x2A, C_DIAG = 0x2B, C_LIVE = 0x2C, C_PRESETS = 0x2D, C_PRESET_GET = 0x2E, C_PRESET_PUT = 0x2F, C_PRESET_DEL = 0x30, C_SANDBOX = 0x31, C_TEST_KEY = 0x32, C_TEST_TURN = 0x33, C_TEST_SCREEN = 0x34, C_TEST_PEAK = 0x35, C_PATTERN = 0x36, C_SONG = 0x37, C_TEMPO = 0x38, C_ARMS = 0x39, C_DEVICE_SETTINGS = 0x3A, C_PATS = 0x3B, C_PAT_GET = 0x3C, C_PAT_PUT = 0x3D, C_PAT_DEL = 0x3E, C_SLOT = 0x13, C_SLOT_ERASE = 0x14, C_SLOT_INFO = 0x15, R_ACK = 0x40, R_INFO = 0x41, R_SLOT = 0x42, R_SLOT_NOW = 0x43, R_MUTE = 0x45, R_PARAM_NOW = 0x47, R_FOCUS_NOW = 0x48, R_TRACK = 0x49, R_DIAG = 0x4B, R_PRESET = 0x4C, R_PRESET_DATA = 0x4D, R_PRESET_STORED = 0x4E, R_SCREEN = 0x50, R_PEAK = 0x51, R_PATTERN_NOW = 0x52, R_SONG_NOW = 0x53, R_ARMS_NOW = 0x54, R_TEMPO_NOW = 0x55, R_LOCKS_NOW = 0x56, R_KEYS_NOW = 0x57, R_GUIDE_NOW = 0x58, R_DEVICE_SETTINGS = 0x59, R_PATTERN_ORIGIN = 0x5A, R_PAT = 0x5B, R_PAT_DATA = 0x5C, R_PAT_STORED = 0x5D, R_PAT_LINK_NOW = 0x5E };
enum { C_FACT_BEGIN = 0x16, C_FACT_WRITE = 0x17, C_FACT_SUM = 0x18, C_FACT_READ = 0x19, C_FACT_COMMIT = 0x1A, C_FACT_INFO = 0x3F,
       R_FACT_INFO = 0x5F, R_FACT_SUM = 0x60, R_FACT_DATA = 0x61 };   /* the factory region (#915, D-490, factory.c) */
enum { C_PRESET_LIVE = 0x07 };                              /* #1545 (feature bit 44): the editor's preset load under Live: u8 1, u8
                                                             * device (begin; the PARAMs that follow glide, a stepped row dips the
                                                             * device's sound, eng_preset_*; a BYPASS among them switches a drawer
                                                             * effect as always, after the dip point), then u8 0, u8 device, the
                                                             * preset's name (up to 16 bytes; end). No reply */
enum { C_PRESET_LOAD = 0x0C };                              /* 1.36 (feature bit 48, D-1698): the editor's Live pick of a stored
                                                             * preset: device u8 (its index in the binary's device list), key
                                                             * u32, name[16] -> ACK(PRESET_LOAD, 0, S_OK the drawer rebuild
                                                             * waits for its switch, DRAWER_NOW follows it / S_MISSING not in
                                                             * the device's list / S_LOAD loaded without a rebuild or not at
                                                             * all / S_RANGE short); loaded as a PRESET turn loads it */
enum { C_MASTER_EQ = 0x1B, R_MASTER_EQ = 0x62 };            /* GLO > EQ, the master EQ (#1107, master_eq.h; main.c m1_master_eq):
                                                              * empty reads, LOW, MID, HIGH (half decibels, two's complement)
                                                              * and MID FREQ (an index) set; -> MASTER_EQ status (0 ok, 1 out of
                                                              * range), LOW, MID, HIGH, MID FREQ */
enum { C_MAP = 0x1C, R_MAP_NOW = 0x63 };                    /* the running patch's MIDI mappings (#1067, midi_learn.c) */
enum { C_PADS = 0x1D, R_PADS_NOW = 0x64 };                  /* the global pad map (#1067, pad_map.h): PADS, empty to read it, row u8
                                                             * + note u8 (0xFF: none) to set a row, 0xFE to clear every row, 0xFD
                                                             * + on u8 for PAD MAP; -> PADS_NOW on u8, then the 24 rows' notes,
                                                             * also unasked after a change on the FM-1 */
enum { R_PATTERN_OP = 0x65 };                               /* unasked (#1177, #1178, D-838, D-841, D-848): the SEQ page copied
                                                             * a pattern, cleared every pattern and song, doubled, halved or
                                                             * shifted a pattern; op u8, from u8, to u8, hash u32 LE (0 but for
                                                             * op 6's shift; op 3 is retired; m1_pattern_op_now) */
enum { C_VOICE = 0x03, R_VOICE_NOW = 0x6A };               /* a DX7's voice (#1338, feature bit 37): VOICE module u8 + its
                                                             * DX7_NDATA packed bytes, from the editor, into the running patch
                                                             * live, no answer; unasked VOICE_NOW the same after a voice row
                                                             * turned on the FM-1 (pages_ui.c dx7_turn, m1_voice_edited) */
enum { C_PRESET_PUT2 = 0x04, C_PRESET_GET2 = 0x05, R_PRESET_DATA2 = 0x6B };   /* the preset records v2 (1.34, feature bit 40,
                                                             * D-1679, build/design/v134/fw-contract.md (d)): PRESET_PUT2
                                                             * structure u32, name[16], chunk k u8, chunks K u8 (1..3), total
                                                             * bytes u16 LE (4 x the payload's words), then up to M1_P2_CHUNK
                                                             * bytes from 700 k of the v2 payload (presetstore.c: descriptor,
                                                             * values, sections) -> ACK k (every chunk; the last stores it: S_OK,
                                                             * S_FULL, S_RANGE a malformed payload or a chunk out of order,
                                                             * S_FLASH). PRESET_GET2 structure u32, name[16], k u8 -> PRESET_DATA2
                                                             * structure, name, k, K, total u16, the chunk's bytes (a v1 record
                                                             * as a v2 payload without sections; none: K 0, total 0xFFFF) */
#define M1_P2_CHUNK 700u                                     /* a PRESET_PUT2 / PRESET_DATA2 chunk's bytes at most (M1_RX_B's room) */
enum { C_EFFECTS = 0x06, R_EFFECT = 0x6C };               /* the effect definitions (1.34, feature bit 43, D-1687,
                                                             * fw-contract.md (d)): EFFECTS u8 op, then 0 LIST -> one EFFECT
                                                             * per definition (op 0, k u16, count u16, structure u32, id u16
                                                             * (0 built in), len u16, flags u8 (bit 0 built in, bit 1 stored),
                                                             * name[16]); 1 PUT structure u32, total u16, offset u16, up to 256
                                                             * bytes -> ACK(EFFECTS, 1, S_OK a chunk taken or stored / S_FULL /
                                                             * S_RANGE not an EFD1 record of that structure, a chunk out of
                                                             * order / S_NONE no store / S_FLASH); 2 DEL structure u32, force u8
                                                             * -> ACK(EFFECTS, 2, S_OK / S_USED a preset names it / S_MISSING);
                                                             * 3 GET structure u32, offset u16 -> EFFECT op 3, structure, total
                                                             * u16 (0xFFFF none), offset, up to 256 bytes. Unasked EFFECT op 4
                                                             * DRAWER_NOW: device u8, preset key u32, name[16]: the FM-1
                                                             * rebuilt that device's drawer loading that preset (drawer.c) */
enum { C_SLOT_GET = 0x02, R_SLOT_DATA = 0x69 };            /* #1202 P2: slot u8, offset u16 LE, mode u8 (absent: 0) -> SLOT_DATA
                                                             * slot u8, total u16 LE, offset u16 LE, up to 256 bytes from there.
                                                             * Mode 0: the slot's patch binary as stored (SLOT_INFO's length:
                                                             * pattern 1, songs and links, the links not resolved). Mode 1: the
                                                             * binary as 1.25 reads it, every pattern inside and no links: offset
                                                             * 0 loads the slot in place of the running patch (muted, the bar says
                                                             * BACKING UP SLOT 3), its links resolved, then the patterns inline
                                                             * (main.c m1_slot_get); later offsets of that slot read it; the chunk
                                                             * that reaches the end, any other command, a panel control or 2 s
                                                             * without a chunk bring the running patch back (m1_slot_back).
                                                             * Totals past the bytes: 0xFFFF the slot empty, out of range or
                                                             * unreadable, 0xFFFE (mode 1) the patch with every pattern inside
                                                             * would pass M1_PATCH_MAX, 0xFFFD (mode 1) the running patch has
                                                             * unsaved edits, the editor's Live holds it or a palette switch
                                                             * waits, 0xFFFC (mode 1) the transport runs; nothing sent then */
enum { C_PALETTE = 0x1E, R_PALETTE_NOW = 0x66, R_PALETTE_ENTRY = 0x67 };   /* the palette (#1196, palette.c m1_palette): op u8
                                                             * (0 GET, 1 ENTRY_GET pos, 2 PUT pos + ENTRY, 3 ORDER from[8], 4 GO
                                                             * pos, 5 NAME name[20]) -> PALETTE_NOW, PALETTE_ENTRY pos + ENTRY,
                                                             * ACK; PALETTE_NOW also unasked after a change, once the editor sent
                                                             * GET since its HELLO (m1_pal_asked) */
static uint8_t m1_pal_asked;
enum { C_FONT = 0x1F, R_FONT_SUM = 0x68 };                  /* the font area (#602, font_area.c): op u8 then 1 BEGIN; 2 WRITE
                                                             * sector u8, offset u16, 1..256 bytes inside one page; 3 SUM sector
                                                             * u8 -> FONT_SUM sector, ok u8, CRC-16 u16; 4 COMMIT the 64-byte
                                                             * header. BEGIN, WRITE and COMMIT -> ACK FONT, op, status, sector
                                                             * (BEGIN S_BANK: the bank holds more than 48 patches and keeps the
                                                             * font area's second run, font_area.c) */
#define M1_FEATURES 246u                                     /* INFO byte 5: bit 1 = the TRANSPORT command, bit 2 = MUTE, bit 4 = FOCUS / PARAM_NOW / FOCUS_NOW, bit 5 = TRACK / TRACK_NOW, bit 6 = LIVE, bit 7 = the presets (#195) (bit 0 ARP, bit 3 STEPVAL and STEP are retired) */
#define M1_FEATURES2 255u                                     /* INFO byte 6, feature bits 8..15: bit 8 = sandbox mode (LIVE paused mutes the FM-1, SANDBOX, the MIDI OUT flag), bit 9 = the device test mode (TEST_KEY, TEST_TURN, TEST_SCREEN, TEST_PEAK; #291), bit 10 = TEST_PEAK reads before MASTER and flags MASTER down, bit 11 = reads format 35, bit 12 = reads format 36, bit 13 = reads format 37, bit 14 = reads format 38, bit 15 = reads format 39 (legacy editor compatibility; INFO bytes 7..8 report the readable range) */
#define M1_FEATURES3 255u                                      /* INFO byte 12, feature bits 16..23: bit 16 = TEMPO / TEMPO_NOW, the global tempo (D-907), bit 17 = a preset carries up to 176 values (PRESET_PUT / PRESET_DATA; two store slots, #485), bit 18 = KEYS_NOW and GUIDE_NOW (the panel's keys and state, #549), bit 19 = INFO's flags bit 3 says GLO > SYSTEM > EDITOR (#702), bit 20 = ARMS, the editor's armed set (#191), bit 21 = ARMS and ARMS_NOW carry four words at least, modules 0..127 (#721; all ENG_MSET_WORDS with feature bit 36, #1286), bit 22 = device settings, bit 23 = explicit factory pattern origins / snapshots */
#define M1_FEATURES4 253u                                     /* INFO byte 14, feature bits 24..31: bit 24 = complete FX-scoped preset recall; bit 25 = the pattern store is on (#901: PATS, PAT_GET, PAT_PUT, PAT_DEL, PAT_LINK_NOW, format 59's links; m1_pat_info sets it); bit 26 = the factory region (#915, D-490: FACT_INFO, FACT_BEGIN, FACT_WRITE, FACT_SUM, FACT_READ, FACT_COMMIT); bit 27 = MASTER_EQ (#1107); bit 28 = MIDI learn (#1067: MAP, MAP_NOW, the mapping section after the macro ranges); bit 29 = the global pad map (#1067: PADS, PADS_NOW); bit 30 = PATTERN_OP (#1177, #1178: the SEQ page's copy and clear all); bit 31 = the palette (#1196: PALETTE, PALETTE_NOW, PALETTE_ENTRY; the last free bit: later features go in M1_FEATURES5) */
#define M1_FEATURES5 253u                                     /* INFO byte 25, the feature bits from 1.26 on (bytes 20..24 are the font area's, #1203): bit 0 = a top-level card with a Steps track inside is that track's device (the device extras name the card itself: SEQ, the environment, P-locks and SEL treat it as the track, pages_ui.c pg_track_mod; #1202 K2, D-1062); bit 1 = every saved patch keeps its patterns 2..64 in the store (m1_pat_info sets it, #1202); bit 2 = SLOT_GET and PAT's kept flag (flags bit 1; #1202 P2); bit 3 = format 66's FX rack and the FX drawer presets (FXD1, #1214); bit 4 (feature bit 36) = format 67 (up to ENG_MAX_MODULES 254 modules, #1286; patterns of up to TRACK_NOTES_MAX 256 words, ENG_COUNT_ESC, and a store payload of version 2; pattern 1 linked to the store when the patch cannot hold it, #1292), TRACK / TRACK_NOW in frames of M1_TRACK_WORDS, and ARMS / ARMS_NOW carry all ENG_MSET_WORDS (8) words; bit 5 (feature bit 37) = VOICE / VOICE_NOW (#1338); bit 6 (feature bit 38) = a user preset takes the place of the factory preset of its name and structure (PRESET_PUT and ENV + SAVE store under a factory name; the panel's list and the palette recall the user one, pages_ui.c dp_list, pb_preset, dp_store; D-1235, web protocol.ts FEATURE25_PRESET_OVER_FACTORY); bit 7 (feature bit 39) = MUTE / MUTE_NOW carry a track's drum row mutes (16 bytes, #1510, D-1552; web protocol.ts FEATURE25_ROW_MUTE) */
#ifdef M1_SAMPLES
#define M1_FEATURES6_SAMPLES 128u
#else
#define M1_FEATURES6_SAMPLES 0u
#endif
#define M1_FEATURES6 (127u | M1_FEATURES6_SAMPLES)           /* INFO byte 26, feature bits 40..47 (1.34, build/design/v134/fw-contract.md (d)): bit 40 = the preset records v2 (PRESET_PUT2, PRESET_GET2, PRESET_DATA2, PRESET's two more bytes; up to 351 values and sections; pattern and song pointers applied when a preset loads, D-1675..D-1679); bit 41 (1.35) = loading a v2 drawer preset rebuilds the drawer (drawer.c, D-1685); bit 42 = the palette record v2 (an entry's tempo, D-1680); bit 43 (1.35) = EFFECTS / EFFECT, the built-in effects and the effect store (D-1687); bit 44 = preset loads glide and dip and PRESET_LIVE (#1545, D-1695); bit 45 = SAVE on the FM-1 keeps changed devices as presets (Q13, Q12: v2 records with DRAWER / PATTERN sections; PRESET_STORED names them; D-1691, D-1692); bit 46 = the FM-1 names sounds as the editor does (N1-N4 on the footer, the environment and the palette list, the live asterisk; D-1694); bit 47 = stored samples (D-1614: SMP_PUT, SMP_DEL, SMP_INFO, SMP_GET; smp_link.c, the Sampler, format 75) */
#define M1_FEATURES7 1u                                      /* INFO byte 27, feature bits 48..55 (1.36): bit 48 = PRESET_LOAD, the editor's Live pick of a stored drawer preset the FM-1 loads itself (D-1698; 1.35.0 has bit 41's drawer rebuild without it) */
#define M1_INFO_MIDI_OUT 4u                                  /* INFO byte 3 (flags) bit 2: MENU > MIDI OUT is on (with feature bit 8) */
#define M1_INFO_EDITOR_IGNORE 8u                             /* INFO byte 3 (flags) bit 3: GLO > SYSTEM > EDITOR is at IGNORE, the
                                                              * editor leaves this FM-1 alone (with feature bit 19, #702) */
#define M1_PNAME 16u                                         /* a preset's name (presetstore.c PS_NAME) */
#define M1_PVALS 176u                                        /* a preset's values at most in a v1 frame (PRESET_PUT, PRESET_DATA; 88 before feature bit 17) */
#define M1_P2_WORDS 352u                                     /* a v2 payload's words at most (presetstore.c PS_MAXW, main.c checks) */
#define M1_SLOTS 64u                                         /* the bank's ids (slotstore.c) */
static uint32_t bank_slots = M1_SLOTS;                       /* the slots there are (slotstore.c pt_claim: 60 once the pattern store is on) */
#define M1_NAME 20u
enum { S_OK, S_RANGE, S_CRC, S_LOAD, S_FLASH, S_CMD, S_NONE, S_FULL, S_MISSING, S_USED, S_BANK };
#ifdef M1_SAMPLES
static void m1_smp_cmd(uint32_t cmd, const uint8_t *d, uint32_t len);   /* smp_link.c: SMP_PUT, SMP_DEL, SMP_INFO, SMP_GET (0x08 .. 0x0B) */
#endif

static uint8_t m1_up[M1_PATCH_MAX] ENG_POOL, m1_cur[M1_PATCH_MAX] ENG_POOL;     /* the patch as it runs (parameter edits included) */
static uint32_t m1_up_got, m1_up_total, m1_cur_len;

static uint16_t m1_crc16(const uint8_t *d, uint32_t n)       /* CRC-16/CCITT-FALSE */
{
    uint32_t c = 0xFFFFu, i, k;
    for (i = 0; i < n; i++) {
        c ^= (uint32_t)d[i] << 8;
        for (k = 0; k < 8; k++)
            c = c & 0x8000u ? ((c << 1) ^ 0x1021u) & 0xFFFFu : (c << 1) & 0xFFFFu;
    }
    return (uint16_t)c;
}

static uint32_t m1_unpack7(const uint8_t *in, uint32_t n, uint8_t *out, uint32_t max)
{
    uint32_t acc = 0, nb = 0, o = 0;
    while (n--) {
        acc |= (uint32_t)(*in++ & 0x7Fu) << nb;
        nb += 7u;
        if (nb >= 8u) {
            if (o < max)
                out[o] = (uint8_t)acc;
            o++;
            acc >>= 8;
            nb -= 8u;
        }
    }
    return o;
}

static uint32_t m1_pack7(const uint8_t *in, uint32_t n, uint8_t *out)
{
    uint32_t acc = 0, nb = 0, o = 0;
    while (n--) {
        acc |= (uint32_t)*in++ << nb;
        nb += 8u;
        while (nb >= 7u) {
            out[o++] = (uint8_t)(acc & 0x7Fu);
            acc >>= 7;
            nb -= 7u;
        }
    }
    if (nb)
        out[o++] = (uint8_t)(acc & 0x7Fu);
    return o;
}

static void m1_reply(uint32_t cmd, const uint8_t *payload, uint32_t n)
{
    uint8_t f[48];
    uint32_t w = 0;
    f[w++] = 0xF0;
    f[w++] = 0x7D;
    f[w++] = 0x4D;
    f[w++] = 0x31;
    f[w++] = (uint8_t)cmd;
    w += m1_pack7(payload, n, f + w);
    f[w++] = 0xF7;
    m1_send(f, w);
}

/* unasked: the slot the FM-1 plays now and its name (a patch from the panel, program change or boot; the editor shows it) */
static void m1_slot_now(uint32_t slot, const char *name)
{
    uint8_t p[1u + M1_NAME];
    uint32_t i;
    p[0] = (uint8_t)slot;
    for (i = 0; i < M1_NAME; i++)
        p[1u + i] = name && name[i] && (!i || p[i]) ? (uint8_t)name[i] : 0u;
    m1_reply(R_SLOT_NOW, p, sizeof p);
}

#ifndef M1_FW_MAJOR                                          /* the firmware's version (build.py --release); 0.0.0: a dev or CI build */
#define M1_FW_MAJOR 0
#define M1_FW_MINOR 0
#define M1_FW_PATCH 0
#endif

/* INFO: the answer to HELLO, and unasked when MENU > MIDI OUT changed under the editor's Live (live.c) or GLO > SYSTEM >
 * EDITOR changed after a HELLO (menu.c, #702). Bytes 9..11 (#216):
 * the firmware's major, minor and patch, as in its identity FM-1_7MMmmpp; older firmware ends at byte 8. Byte 12: feature
 * bits 16..23 (bit 16 TEMPO / TEMPO_NOW, D-907). Byte 13: signal-buffer allocation rule (#824).
 * Byte 14: feature bits 24..31 (bit 24: complete FX-scoped preset recall; bit 25: the pattern store is on, #901; bit 26:
 * the factory region's commands, #915). Byte 15:
 * the bank's slots (48 with the store, 60 in the layout of 1.25, else 64); bytes 16..19: the store's bytes free and total
 * (u16 LE each, capped). Byte 20 (#602, font_area.c): the font area, bit 0 this firmware reads its type's larger sizes
 * from it (the FONT command), bit 1 the area holds that font, bit 2 an install began and did not commit, bit 3 no room for
 * it (a bank of more than 48 patches keeps its sectors); bytes 21..24: the id of the font it needs (u32 LE, the image's
 * CRC-32). Byte 25: feature bits 32..39 (M1_FEATURES5; bit 33: every saved patch keeps its patterns 2..64 in the store,
 * #1202; bit 34: SLOT_GET and PAT's kept flag; bit 35: the FX rack and FX drawer presets, #1214; bit 36: format 67 and
 * 8-word ARMS, #1286; bit 38: a user preset takes a same-named factory preset's place, D-1235; bit 39: MUTE / MUTE_NOW
 * carry the drum row mutes, #1510). Byte 26: feature bits 40..47 (M1_FEATURES6, 1.34). Byte 27: feature bits 48..55
 * (M1_FEATURES7, 1.36). Older firmware ends at byte 19 and has its type compiled in. */
static void m1_info(void)
{
    uint8_t p[28] = { 0 };
    p[0] = M1_VERSION;
    p[1] = ENG_MAX_MODULES;
    p[2] = ENG_MAX_CABLES;
    p[3] = (uint8_t)((m1_flash_ok() ? 1u : 0u) | (m1_cur_len ? 2u : 0u) | (m1_midi_out() ? M1_INFO_MIDI_OUT : 0u)
                     | (m1_editor_ignore() ? M1_INFO_EDITOR_IGNORE : 0u));
    p[4] = 255u;                                             /* (was the delay count: any number since 1.10, the effect memory holds their lines) */
    p[5] = M1_FEATURES;
    p[6] = M1_FEATURES2;
    p[7] = ENG_PATCH_COMPAT_VERSION;
    p[8] = ENG_PATCH_VERSION;
    p[9] = M1_FW_MAJOR;
    p[10] = M1_FW_MINOR;
    p[11] = M1_FW_PATCH;
    p[12] = M1_FEATURES3;
    p[13] = ENG_BUFFER_ALLOCATION;
    p[14] = M1_FEATURES4;
    p[25] = M1_FEATURES5;                                    /* (feature bits 32..39: m1_pat_info sets bit 33) */
    p[26] = M1_FEATURES6;
    p[27] = M1_FEATURES7;
    m1_pat_info(p + 14);
    m1_font_info(p + 20);
    m1_reply(R_INFO, p, sizeof p);
}

/* the editor said HELLO since power-on: the panel's reports (KEYS_NOW, GUIDE_NOW) go out; a GUIDE_NOW is due (after INFO) */
static uint8_t m1_heard, m1_guide_due;
/* unasked (#549, feature bit 18): a key edge the panel took, with MENU > MIDI OUT on: key u8 (0 = F3; bit 7 pressed), the
 * keys held after it (u32 LE, bit n key n), the buttons held then (u16 LE, matrix ids). The editor's copy of the panel
 * logic takes the same edge with the same buttons held, as the keys' own MIDI notes cannot tell it */
static void m1_keys_report(uint32_t key, int down, uint32_t keys, uint32_t held)
{
    uint8_t p[7];
    p[0] = (uint8_t)((key & 31u) | (down ? 0x80u : 0u));
    p[1] = (uint8_t)keys;
    p[2] = (uint8_t)(keys >> 8);
    p[3] = (uint8_t)(keys >> 16);
    p[4] = (uint8_t)(keys >> 24);
    p[5] = (uint8_t)held;
    p[6] = (uint8_t)(held >> 8);
    m1_reply(R_KEYS_NOW, p, 7);
}
/* unasked (#549, #554, feature bit 18): the panel's state (help_ui.c guide_state, n bytes) after HELLO and whenever it
 * changed */
static void m1_guide_now(const uint8_t *p, uint32_t n) { m1_reply(R_GUIDE_NOW, p, n); }

/* TEMPO_NOW: GLO > PANEL > TEMPO (0 GLOBAL, 1 PATCH), the global tempo (bpm, u16; 0 = not known yet) and the time
 * signature's index (#1011; firmware before it sends 3 bytes), after INFO and unasked when any changed on the FM-1 (D-907) */
static void m1_tempo_now(void)
{
    uint8_t p[4];
    p[0] = gt_patch;
    p[1] = (uint8_t)gt_bpm;
    p[2] = (uint8_t)(gt_bpm >> 8);
    p[3] = gt_meter;
    m1_reply(R_TEMPO_NOW, p, 4);
}

static void m1_ack(uint32_t cmd, uint32_t seq, uint32_t status, uint32_t aux)
{
    uint8_t p[4];
    p[0] = (uint8_t)cmd;
    p[1] = (uint8_t)seq;
    p[2] = (uint8_t)status;
    p[3] = (uint8_t)aux;
    m1_reply(R_ACK, p, 4);
}

/* a patch the firmware already runs (boot: from flash or a factory patch): what STORE writes and PARAM edits. Its stored
 * pattern links (#901) are resolved here: the engine gets the linked patterns the binary leaves out (m1_pat_load).
 * 0 = it is the current patch; -1 = longer than M1_PATCH_MAX (#1134): nothing is copied and there is no current patch
 * (m1_cur_len 0: STORE answers S_NONE, every edit through m1_cur is refused), so no edit lands in the patch before it;
 * the caller refuses the load */
static uint32_t m1_gen;                                     /* counts patches set as current: the LCD reads the device pages again */
static uint8_t m1_edited;                                    /* the running patch differs from what was loaded (SAVE clears it; the LCD shows *) */

static int m1_set_current(const uint8_t *p, uint32_t len)
{
    uint32_t i;
    m1_edited = 0;
    m1_gen++;
    if (len > M1_PATCH_MAX) {
        m1_cur_len = 0;
        return -1;
    }
    for (i = 0; i < len; i++)
        m1_cur[i] = p[i];
    m1_cur_len = len;
    (void)eng_upgrade(m1_cur, &m1_cur_len, M1_PATCH_MAX);   /* an older format's patch with counted records (an edit of a
                                                         * parameter it leaves out grows its record: m1_patch_param);
                                                         * one that would not fit stays as it is */
    m1_pat_load();
    return 0;
}

#define M1_BYPASS 0x80u                                     /* bit 7 of a record's type byte: the module is bypassed */
#define M1_TYPE(b) ((b) & 0x7Fu)

/* byte offset of module `mod`'s record in the patch binary, 0 if the binary is malformed */
static uint32_t m1_record(uint32_t mod)
{
    uint32_t at = eng_records_at(m1_cur, m1_cur_len), i;
    if (!at || mod >= m1_cur[2])
        return 0;
    for (i = 0; i < mod; i++) {
        if (!eng_rec_ok(m1_cur, m1_cur_len, at))
            return 0;
        at += eng_rec_size(m1_cur, at);
    }
    return eng_rec_ok(m1_cur, m1_cur_len, at) ? at : 0;
}

static void m1_put32(uint32_t at, int32_t v)
{
    m1_cur[at] = (uint8_t)v;
    m1_cur[at + 1] = (uint8_t)((uint32_t)v >> 8);
    m1_cur[at + 2] = (uint8_t)((uint32_t)v >> 16);
    m1_cur[at + 3] = (uint8_t)((uint32_t)v >> 24);
}

/* the stored copy follows live edits: write the value into the binary patch */
static void m1_patch_param(uint32_t mod, uint32_t par, int32_t v)
{
    uint32_t at = m1_record(mod);
    if (eng_tempo_row(mod, par))                             /* the global tempo moved, not the patch's own (D-907) */
        return;
    if (!at || DEF_FIXED(M1_TYPE(m1_cur[at]), par))          /* (a row set when the patch loads, a Delay's length: only a new
                                                              * patch from the editor changes it, so a stored patch always fits) */
        return;
    if (par >= eng_rec_npar(m1_cur, at)) {                   /* a counted record that leaves it out (at its default) grows to
                                                              * hold it (one in a later format raises the binary, eng_rec_grow:
                                                              * SLIM's layout moves the record); an older format's record
                                                              * without it: m1_set_current upgrades the binary, unless it would
                                                              * not fit */
        if (m1_cur[1] < ENG_COUNTED || eng_rec_grow(m1_cur, &m1_cur_len, M1_PATCH_MAX, mod, par + 1u) || !(at = m1_record(mod)))
            return;
    }
    if (eng_b_keep(m1_cur, &m1_cur_len, M1_PATCH_MAX, mod, par))   /* (a module with a B side whose B set leaves this
                                                              * parameter out: its B value goes in first, D-1005) */
        return;
    m1_put32(at + eng_rec_head(m1_cur[1]) + 4u * par, v);
    m1_edited = 1;
}

/* the panel section of the running patch (engine.h eng_panel_at), 0 without one */
static const uint8_t *m1_panel(void)
{
    uint32_t at = eng_panel_at(m1_cur, m1_cur_len);
    return at ? m1_cur + at : 0;
}

/* the switched-on buttons into the running patch (SAVE keeps them) */
static void m1_panel_on(uint32_t mask)
{
    uint32_t at = eng_panel_at(m1_cur, m1_cur_len);
    if (!at)
        return;
    m1_cur[at + 2u] = (uint8_t)mask;
    m1_cur[at + 3u] = (uint8_t)(mask >> 8);
    m1_edited = 1;
}

static void m1_patch_att(uint32_t mod, uint32_t input, int32_t v)
{
    uint32_t at = m1_record(mod);
    if (!at || input >= 2u || DEFS[M1_TYPE(m1_cur[at])].cvbase < 0)
        return;
    if (m1_cur[1] >= ENG_COUNTED)                            /* (format 51: written out whole first, eng_rec_matrix) */
        at = eng_rec_matrix(m1_cur, &m1_cur_len, M1_PATCH_MAX, mod);
    else
        at = at + eng_rec_head(m1_cur[1]) + 4u * eng_rec_npar(m1_cur, at);
    if (!at)
        return;
    m1_put32(at + 4u * input, v);
    m1_edited = 1;
}

/* where a Steps module's name starts in the running binary, 0 if `mod` is not one */
static uint32_t m1_track_at(uint32_t mod)
{
    uint32_t at = m1_record(mod);
    const def_t *d;
    if (!at || M1_TYPE(m1_cur[at]) != T_STEPS)
        return 0;
    d = &DEFS[T_STEPS];
    at += eng_rec_size(m1_cur, at) - d->ndata;
    return at + TRACK_NAME_MAX <= m1_cur_len ? at : 0;
}

/* a Steps module's name as the LCD shows it (TRACK_NAME_MAX + 1 bytes, 0-terminated; empty without one) */
static void m1_track_name(uint32_t mod, char *out)
{
    uint32_t at = m1_track_at(mod), i;
    for (i = 0; i < TRACK_NAME_MAX; i++)
        out[i] = at && m1_cur[at + i] >= 32u && m1_cur[at + i] < 127u && (!i || out[i - 1]) ? (char)m1_cur[at + i] : 0;
    out[TRACK_NAME_MAX] = 0;
}

/* row r's name of a Drum map in the running patch (the #139 follow-up), 0 when it has none */
static int m1_drum_name(uint32_t map, uint32_t r, char *out) { return eng_drum_name(m1_cur, m1_cur_len, map, r, out); }
/* label i of the running patch's panel section (engine.h eng_panel_label) into out (ENG_PANEL_LABEL + 1 bytes), 0 none */
static int m1_panel_label(uint32_t i, char *out) { return eng_panel_label(m1_cur, m1_cur_len, i, out) > 0; }

static void m1_patch_track(uint32_t mod);

/* a step edit (the SEQ page's step view, eng_steps_set) / a step's note and velocity into the running engine and the
 * binary (SAVE keeps them) */
static void m1_patch_step(uint32_t mod, uint32_t k, uint32_t b)
{
    eng_steps_set(mod, k, b);
    m1_patch_track(mod);
}
static void m1_patch_stepval(uint32_t mod, uint32_t k, uint32_t note, uint32_t vel)
{
    eng_steps_value_set(mod, k, note, vel);
    m1_patch_track(mod);
}
/* a track's notes changed in the engine (#139: cursor entry's chord, a live take): into the running binary */
static void m1_patch_notes(uint32_t mod) { m1_patch_track(mod); }
/* unasked: the armed set after it changed on the panel (#191: SEL, REC held + a black key, the SEQ page, a slot loaded
 * wired): the module set in ENG_MSET_WORDS u32 LE (engine.c eng_arm_mask_get; the editor's armedFromMask). An editor before
 * feature bit 21 (#721) reads the first two, modules 0..63, one before bit 36 (#1286) the first four: all a patch it sends has */
static void m1_arms_now(eng_mset_t mask)
{
    uint8_t p[4u * ENG_MSET_WORDS];
    mset_write(mask, p);
    m1_reply(R_ARMS_NOW, p, sizeof p);
}

/* the long frames to the host, one at a time: m1_send queues a whole frame before it returns (usb.c ota_wire_send), so
 * every frame longer than m1_reply's 48 bytes is built in m1_tx, and the payloads the unasked LOCKS_NOW and SONG_NOW
 * gather go in m1_txp (both in the pool, not the RAM region) */
#define M1_TRACK_WORDS ENG_NOTES_1_26    /* the most words a TRACK / TRACK_NOW frame carries (#1292): a pattern of more comes in
                                          * frames of at most this many, each but the last ending before a note, the ones
                                          * after the first with bit 7 of the pattern byte (these words go after the
                                          * frame before's) */
#define M1_TX_TRACK (8u + (8u * (3u + 4u * M1_TRACK_WORDS) + 6u) / 7u)   /* TRACK: module, n, n u32, the pattern */
#define M1_TX_LONG (8u + (8u * (21u + 4u * M1_PVALS) + 6u) / 7u)          /* PRESET_DATA, the longest payload */
static uint8_t m1_tx[M1_TX_LONG > M1_TX_TRACK ? M1_TX_LONG : M1_TX_TRACK] ENG_POOL;
#define M1_TXP_LOCKS (3u + 7u * ENG_PAT_LOCKS)
#define M1_TXP_SONG (2u + 2u * ENG_SONG_LEN)
static uint8_t m1_txp[M1_TXP_LOCKS > M1_TXP_SONG ? M1_TXP_LOCKS : M1_TXP_SONG] ENG_POOL;

/* one TRACK_NOW frame: module, n, the n words w, the pattern byte b */
static void m1_track_frame(uint32_t mod, const uint32_t *w, uint32_t n, uint32_t b)
{
    uint8_t *f = m1_tx;
    uint32_t o = 0, k, len = 3u + 4u * n, acc = 0, nb = 0;
    f[o++] = 0xF0;
    f[o++] = 0x7D;
    f[o++] = 0x4D;
    f[o++] = 0x31;
    f[o++] = R_TRACK;
    for (k = 0; k < len; k++) {   /* m1_pack7 of the payload, a byte at a time from the engine's words (no 514 B copy) */
        uint32_t x = k == 0u ? mod & 255u : k == 1u ? n : k == len - 1u ? b & 255u : (w[(k - 2u) >> 2] >> (8u * ((k - 2u) & 3u))) & 255u;
        acc |= x << nb;
        nb += 8u;
        while (nb >= 7u) {
            f[o++] = (uint8_t)(acc & 0x7Fu);
            acc >>= 7;
            nb -= 7u;
        }
    }
    if (nb)
        f[o++] = (uint8_t)(acc & 0x7Fu);
    f[o++] = 0xF7;
    m1_send(f, o);
}
/* unasked: a track's notes after an edit on the panel (the editor follows): module, n, n u32 LE, last the pattern they
 * are (format 48: the one the track plays), in frames of M1_TRACK_WORDS words at most */
static void m1_track_pattern_now(uint32_t mod, uint32_t pattern)
{
    const uint32_t *w;
    int n = eng_pattern_notes(mod, pattern, &w);
    uint32_t from = 0, m;
    if (n < 0)
        return;
    do {
        m = (uint32_t)n - from;
        if (m > M1_TRACK_WORDS)                  /* (a frame never starts on a velocity-0 word: a note's condition or timing
                                                  * word stays with its note; engine.c NW_VEL) */
            for (m = M1_TRACK_WORDS; m && !(w[from + m] >> 19 & 127u); m--)
                ;
        m1_track_frame(mod, w + from, m, pattern | (from ? 0x80u : 0u));
        from += m;
    } while (from < (uint32_t)n);
}
static void m1_track_now(uint32_t mod) { m1_track_pattern_now(mod, (uint32_t)eng_pattern_playing(mod)); }

/* module mod's DX7 voice in the running binary (DX7_NDATA packed bytes, its record's data, #1338), 0 if it is no DX7 */
static uint8_t *m1_voice_at(uint32_t mod)
{
    uint32_t at = m1_record(mod);
    if (!at || M1_TYPE(m1_cur[at]) != T_DX7)
        return 0;
    at += eng_rec_size(m1_cur, at) - DX7_NDATA;
    return at + DX7_NDATA <= m1_cur_len ? m1_cur + at : 0;
}
/* a DX7's voice changed here (a voice row turned, pages_ui.c dx7_turn): every copy plays it, SAVE keeps it, and the
 * editor follows: unasked VOICE_NOW, module u8 and the DX7_NDATA bytes */
static __attribute__((noinline)) void m1_voice_edited(uint32_t mod)   /* (not inlined: off panel_encoders' frame, #1452) */
{
    uint8_t p[1u + DX7_NDATA], *f = m1_tx;
    const uint8_t *v = m1_voice_at(mod);
    uint32_t o = 5, i;
    if (!v)
        return;
    eng_set_voice(mod, v);
    m1_edited = 1;
    p[0] = (uint8_t)mod;
    for (i = 0; i < DX7_NDATA; i++)
        p[1u + i] = v[i];
    f[0] = 0xF0;
    f[1] = 0x7D;
    f[2] = 0x4D;
    f[3] = 0x31;
    f[4] = R_VOICE_NOW;
    o += m1_pack7(p, sizeof p, f + o);
    f[o++] = 0xF7;
    m1_send(f, o);
}

/* a parameter turned on the FM-1 (K1..K4 on a device page): module, parameter, the value Q16.16 */
static void m1_param_now(uint32_t mod, uint32_t par, int32_t v)
{
    uint8_t p[6];
    p[0] = (uint8_t)mod;
    p[1] = (uint8_t)par;
    p[2] = (uint8_t)v;
    p[3] = (uint8_t)((uint32_t)v >> 8);
    p[4] = (uint8_t)((uint32_t)v >> 16);
    p[5] = (uint8_t)((uint32_t)v >> 24);
    m1_reply(R_PARAM_NOW, p, 6);
}
/* the device page the FM-1 shows now (indices into the device pages section) */
static void m1_focus_now(uint32_t dev, uint32_t pg)
{
    uint8_t p[2];
    p[0] = (uint8_t)dev;
    p[1] = (uint8_t)pg;
    m1_reply(R_FOCUS_NOW, p, 2);
}
/* MUTE_NOW: the track's mute and its drum rows muted (#1510: 16 bytes, note n in bit n & 7 of byte n >> 3; older editors
 * read the first two) */
static void m1_mute_now(uint32_t mod, int on)
{
    uint8_t p[18];
    uint32_t rows[4], i;
    p[0] = (uint8_t)mod;
    p[1] = (uint8_t)(on != 0);
    (void)eng_steps_row_mutes_get(mod, rows);
    for (i = 0; i < 16u; i++)
        p[2u + i] = (uint8_t)(rows[i >> 2] >> ((i & 3u) * 8u));
    m1_reply(R_MUTE, p, sizeof p);
}

static void m1_patch_bypass(uint32_t mod, int on)
{
    uint32_t at = m1_record(mod);
    if (!at)
        return;
    m1_cur[at] = (uint8_t)(on ? m1_cur[at] | M1_BYPASS : m1_cur[at] & ~M1_BYPASS);
    m1_edited = 1;
}

/* where the macro ranges start in binary p, or would start (past the FX rack or master FX bus), 0 if a section before is malformed */
static uint32_t m1_ranges_at(const uint8_t *p, uint32_t len)
{
    uint32_t at = eng_section_at(p, len, ENG_SEC_FX);
    return at && at <= len ? eng_rack_end(p, len, at) : 0u;
}

/* a patch binary that eng_load would at least not reject for its framing: header, record sizes add up to the length */
static int m1_valid(const uint8_t *p, uint32_t len)
{
    uint32_t at = eng_records_at(p, len);
    if (!at || p[0] != 0xA1 || (p[1] > ENG_PATCH_VERSION || p[1] < ENG_PATCH_COMPAT_VERSION) || p[3] > POLY_MAX_GROUPS)
        return 0;
    if (!eng_flags_ok(p))
        return 0;
    if (p[2] > ENG_MAX_MODULES || ((uint32_t)p[4] | (uint32_t)p[5] << 8) > ENG_MAX_CABLES)
        return 0;
    for (uint32_t g = 0; g < p[3]; g++)
        if (!eng_group_valid(p + 8u + ENG_GROUP_REC * g, p[1])) return 0;
    if (!(at = eng_maps_at(p, len)))                           /* the sections up to the master FX bus, past it the macro ranges */
        return 0;
    if (at < len && (!p[at] || p[at] > ENG_MAPS_MAX))          /* then the MIDI mappings (#1067), last */
        return 0;
    return at == len || at + 1u + ENG_MAP_BYTES * p[at] == len;
}

/* where section sec (ENG_SEC_*) of the current patch starts (or would start), 0 if the binary is malformed */
static uint32_t m1_sec_at(uint32_t sec)
{
    uint32_t at = eng_section_at(m1_cur, m1_cur_len, sec);
    return at <= m1_cur_len ? at : 0;
}

/* the offset in the current patch where the notes section starts (or would start: after the side-input routes), 0 if
 * the binary is malformed */
static uint32_t m1_notes_at(void) { return m1_sec_at(ENG_SEC_NOTES); }

/* the offset of the macro range section (its count byte) in the current patch, 0 if the patch has none */
static uint32_t m1_range_section(void)
{
    uint32_t at;
    if (!(m1_cur[6] & 2u) || !(at = m1_ranges_at(m1_cur, m1_cur_len)))
        return 0;
    return at < m1_cur_len ? at : 0;
}

/* `old` bytes at `at` of the current patch become `len` bytes (to be written): what follows moves */
static void m1_splice(uint32_t at, uint32_t old, uint32_t len)
{
    uint32_t j;
    if (len > old)
        for (j = m1_cur_len; j-- > at + old;)
            m1_cur[j + len - old] = m1_cur[j];
    else if (len < old)
        for (j = at + old; j < m1_cur_len; j++)
            m1_cur[j - (old - len)] = m1_cur[j];
    m1_cur_len = m1_cur_len + len - old;
}

static uint32_t m1_presets(uint32_t k, uint32_t *structure, char *name, uint32_t *n);
static int m1_preset_get(uint32_t structure, const char *name, int32_t *vals, uint32_t *n);
static int m1_preset_put(uint32_t structure, const char *name, const int32_t *vals, uint32_t n);
static int m1_preset_del(uint32_t structure, const char *name);
static int m1_preset_get2(uint32_t structure, const char *name, const int32_t **body, uint32_t *nw);
static int m1_preset_put2(uint32_t structure, const char *name, const int32_t *body, uint32_t nw);
static uint32_t m1_preset_flags(void);

/* a preset's key in a frame: u32 LE structure, M1_PNAME name bytes (zero padded) */
static void m1_pkey(uint8_t *p, uint32_t structure, const char *name)
{
    uint32_t i, end = 0;
    p[0] = (uint8_t)structure;
    p[1] = (uint8_t)(structure >> 8);
    p[2] = (uint8_t)(structure >> 16);
    p[3] = (uint8_t)(structure >> 24);
    for (i = 0; i < M1_PNAME; i++) {
        end |= !name[i];
        p[4u + i] = end ? 0u : (uint8_t)name[i];
    }
}
static uint32_t m1_pkey_get(const uint8_t *d, char *name)
{
    uint32_t i;
    for (i = 0; i < M1_PNAME; i++)
        name[i] = (char)d[4u + i];
    name[M1_PNAME] = 0;
    return (uint32_t)d[0] | (uint32_t)d[1] << 8 | (uint32_t)d[2] << 16 | (uint32_t)d[3] << 24;
}

/* a long frame to the host (a preset's values) */
static void m1_reply_long(uint32_t cmd, const uint8_t *payload, uint32_t n)
{
    uint8_t *f = m1_tx;
    uint32_t w = 0;
    f[w++] = 0xF0;
    f[w++] = 0x7D;
    f[w++] = 0x4D;
    f[w++] = 0x31;
    f[w++] = (uint8_t)cmd;
    w += m1_pack7(payload, n, f + w);
    f[w++] = 0xF7;
    m1_send(f, w);
}

/* a preset was stored on the FM-1 (#194): the editor hears of it (#195: PRESET_STORED, unasked) */
static void m1_preset_stored(uint32_t structure, const char *name)
{
    uint8_t p[4u + M1_PNAME];
    m1_pkey(p, structure, name);
    m1_reply(R_PRESET_STORED, p, sizeof p);
}

/* the FM-1 rebuilt device dev's drawer as it loaded preset (key, name) (drawer.c): the editor rebuilds its copy from the
 * same preset (EFFECT op 4, DRAWER_NOW, unasked) */
static void m1_drawer_now(uint32_t dev, uint32_t key, const char *name)
{
    uint8_t p[2u + 4u + M1_PNAME];
    p[0] = 4;
    p[1] = (uint8_t)dev;
    m1_pkey(p + 2, key, name);
    m1_reply(R_EFFECT, p, sizeof p);
}

/* the name of the preset device `dev` (the device pages section's index) was set to, into its device extras (format 34,
 * #194: SAVE keeps it); what follows moves. 0 = done, -1 the patch has no extras or would outgrow M1_PATCH_MAX */
static int m1_preset_name(uint32_t dev, const char *name)
{
    uint32_t at = (m1_cur[6] & 32u) && (m1_cur[7] & ENG_FLAG_EXTRAS) ? m1_sec_at(ENG_SEC_EXTRAS) : 0u, k, cnt, n = 0, old;
    if (!at || !m1_sec_at(ENG_SEC_BUTTONS))
        return -1;
    cnt = m1_cur[at++];
    if (dev >= cnt)
        return -1;
    for (k = 0; k < dev; k++) {
        at += 6u + m1_cur[at + 5u];
        at += 1u + 2u * m1_cur[at];
        at += eng_members_size(m1_cur, at);
    }
    while (name[n] && n < 12u)                      /* (the editor's NAME_MAX) */
        n++;
    old = m1_cur[at + 5u];
    if (m1_cur_len + n > M1_PATCH_MAX + old)
        return -1;
    m1_splice(at + 6u, old, n);
    m1_cur[at + 5u] = (uint8_t)n;
    for (k = 0; k < n; k++)
        m1_cur[at + 6u + k] = (uint8_t)name[k];
    m1_edited = 1;
    return 0;
}

/* m1_track_back's notes section entry: its notes from `at` (the section, 0 none) into the engine (in a frame of its own,
 * not on m1_pat_back's chain: #1452) */
static __attribute__((noinline)) void m1_track_back_notes(uint32_t mod, uint32_t at)
{
    uint32_t keep[TRACK_NOTES_MAX], k = 0, c = 0, b = 1, cnt = at ? m1_cur[at++] : 0u;
    for (; cnt; cnt--, at += 1u + b + 4u * c)
        if ((c = eng_count_at(m1_cur, at + 1u, &b)) && m1_cur[at] == mod)
            break;
    for (; cnt && k < c && k < TRACK_NOTES_MAX; k++)
        keep[k] = (uint32_t)m1_cur[at + 1u + b + 4u * k] | (uint32_t)m1_cur[at + 2u + b + 4u * k] << 8
                  | (uint32_t)m1_cur[at + 3u + b + 4u * k] << 16 | (uint32_t)m1_cur[at + 4u + b + 4u * k] << 24;
    (void)eng_pattern_put_notes(mod, 0, keep, k);
}
/* track mod's pattern 1 back to what the running binary holds (an edit it had no room for): the notes section's entry,
 * or the stored entry's when pattern 1 is a clean link the binary leaves out (#1292, patlink.c m1_pat_back) */
static void m1_track_back(uint32_t mod)
{
    uint32_t at = (m1_cur[6] & 16u) ? m1_notes_at() : 0u;
    if (!at && m1_pat_back(mod))
        return;
    m1_track_back_notes(mod, at);
}
/* a track's notes as the engine has them into the binary (SAVE keeps them): the notes section written again from the
 * engine (m1_steps_sec: pattern 1 left out while it is a clean link, #1292); what follows (device pages, button kinds,
 * macro ranges) moves. A patch that cannot hold it, even with its patterns in the store, keeps its old section, and the
 * engine the track's notes the binary still has: the edit is refused and the bar says so (#1199). */
static void m1_patch_patterns(void);
static int m1_steps_sec(uint32_t s);
static void m1_patch_track(uint32_t mod)
{
    const uint32_t *w;
    if (eng_pattern_notes(mod, 0, &w) < 0 || !m1_track_at(mod) || !m1_notes_at() || ((m1_cur[6] & 16u) && !m1_sec_at(ENG_SEC_PATTERNS)))
        return;
    m1_patch_patterns();                             /* (the pattern edited may be any: every section follows the engine) */
    if (m1_steps_sec(ENG_SEC_NOTES))
        return;
    m1_track_back(mod);
    m1_track_pattern_now(mod, 0);
    m1_patch_full();
}

/* section s with omit: where it is (*sec), its bytes now (*old) and as the engine has it (*n, negative: too big for a
 * record); 0, or -1 when the binary is older than the section's format (or malformed) */
static int m1_steps_size(uint32_t s, uint64_t omit, uint32_t *sec, uint32_t *old, int *n)
{
    uint32_t has = s == ENG_SEC_NOTES ? m1_cur[6] & 16u : m1_cur[7] & (s == ENG_SEC_PATTERNS ? ENG_FLAG_PATTERNS : ENG_FLAG_LOCKS);
    *sec = m1_sec_at(s);
    *old = 0;
    if (!*sec || m1_cur[1] < (s == ENG_SEC_NOTES ? 0u : s == ENG_SEC_PATTERNS ? 48u : 49u))
        return -1;
    if (has && !(*old = m1_sec_at(s + 1u)))
        return -1;
    *old = *old ? *old - *sec : 0u;
    eng_patterns_omit(omit);
    *n = s == ENG_SEC_NOTES ? eng_notes_record(0, 0) : s == ENG_SEC_PATTERNS ? eng_patterns_record(0, 0) : eng_locks_record(0, 0);
    return 0;
}
/* the running binary is ENG_WIDE or eng_widen can make it so (engine.h eng_can_wide) */
static int m1_can_wide(void)
{
    return eng_can_wide(m1_cur);
}
/* the binary must become ENG_WIDE before a Steps section with the omit m1_steps_size set goes in (a pattern of more than
 * ENG_NOTES_1_26 words, #1292): 1 (one byte more: eng_widen), 0 not, -1 its format cannot (m1_can_wide) */
static int m1_wide_due(uint32_t s)
{
    if (s == ENG_SEC_LOCKS || m1_cur[1] >= ENG_WIDE || !eng_notes_wide())
        return 0;
    return m1_can_wide() ? 1 : -1;
}
/* a Steps section as the engine has it into the binary (SAVE keeps it): s ENG_SEC_NOTES the notes (pattern 1 of each
 * track), ENG_SEC_PATTERNS the patterns and songs (format 48), ENG_SEC_LOCKS the P-locks (format 49, #524), the patterns
 * of bit mask omit left out (the clean linked ones, m1_pat_clean: their content is the store's, #901; bit 0, pattern 1,
 * #1292). The section replaced, made or dropped, what follows moves; a pattern past ENG_NOTES_1_26 words makes the binary
 * ENG_WIDE first (eng_widen). 1 done; 0 when the binary is older than the section's format (one too big to upgrade); -1
 * when it would outgrow M1_PATCH_MAX or cannot be ENG_WIDE: it keeps its old section */
static int m1_steps_write(uint32_t s, uint64_t omit)
{
    uint32_t sec, old;
    int n, up;
    if (m1_steps_size(s, omit, &sec, &old, &n))
        return 0;
    up = n > 0 ? m1_wide_due(s) : 0;
    if (n < 0 || up < 0 || m1_cur_len - old + (uint32_t)n + (uint32_t)up > M1_PATCH_MAX)
        return -1;
    if (!n && !old)
        return 1;
    if (up && !eng_widen(m1_cur, &m1_cur_len, M1_PATCH_MAX))
        sec++;                                       /* (the side section went in before it, after the cables) */
    m1_splice(sec, old, (uint32_t)n);
    if (s == ENG_SEC_NOTES) {
        (void)eng_notes_record(m1_cur + sec, (uint32_t)n);
        m1_cur[6] = (uint8_t)(n ? m1_cur[6] | 16u : m1_cur[6] & ~16u);
    } else {
        uint32_t flag = s == ENG_SEC_PATTERNS ? ENG_FLAG_PATTERNS : ENG_FLAG_LOCKS;
        (void)(s == ENG_SEC_PATTERNS ? eng_patterns_record(m1_cur + sec, (uint32_t)n) : eng_locks_record(m1_cur + sec, (uint32_t)n));
        m1_cur[7] = (uint8_t)(n ? m1_cur[7] | flag : m1_cur[7] & ~flag);
    }
    m1_edited = 1;
    return 1;
}
/* what section s (m1_steps_write) with omit adds to the binary, in bytes (negative: it shrinks; eng_widen's byte
 * counted); 0 for a section the binary's format has not got, M1_PATCH_MAX for one too big for a record or one the
 * binary's format cannot take */
static int32_t m1_steps_cost(uint32_t s, uint64_t omit)
{
    uint32_t sec, old;
    int n, up;
    if (m1_steps_size(s, omit, &sec, &old, &n))
        return 0;
    up = n > 0 ? m1_wide_due(s) : 0;
    return n < 0 || up < 0 ? (int32_t)M1_PATCH_MAX : n + up - (int32_t)old;
}
/* the section s (m1_steps_write) without the clean linked patterns. One the binary cannot hold sends the patterns 2..64
 * it holds to the store first, linked (#1199, m1_pat_spill): they do not count against the patch; one it still cannot
 * hold sends pattern 1 too (#1292). 1 done; 0 not (the binary keeps its old section; a caller of the locks undoes the
 * engine's edit: the two never differ) */
static int m1_steps_sec(uint32_t s)
{
    int rc = m1_steps_write(s, m1_pat_clean());
    if (rc < 0 && m1_pat_spill(1u))
        rc = m1_steps_write(s, m1_pat_clean());
    if (rc < 0 && m1_pat_spill(0))
        rc = m1_steps_write(s, m1_pat_clean());
    return rc > 0;
}
/* the patterns and songs into the binary; a patch with links (#901) rewrites the locks with them: an edit of a linked
 * pattern's notes or locks makes it no longer clean, and then its notes and its locks go inline at once. One the binary
 * cannot hold, even with the patterns 2..64 in the store, is said in the bar (#1199): SAVE writes what the store took */
static void m1_patch_patterns(void)
{
    int ok = m1_steps_sec(ENG_SEC_PATTERNS) || m1_cur[1] < 48u;
    if ((m1_cur[7] & ENG_FLAG_LINKS) && !m1_steps_sec(ENG_SEC_LOCKS) && m1_cur[1] >= 49u)
        ok = 0;
    if (!ok)
        m1_patch_full();
}
/* the patterns, songs and P-locks into the binary, saying whether they went in (#1177): 0 when it could not hold them
 * (it keeps its old sections then, and the caller undoes the engine's change) */
static int m1_patterns_fit(void)
{
    return m1_steps_sec(ENG_SEC_PATTERNS) && (m1_cur[1] < 49u ? !eng_locks_count() : m1_steps_sec(ENG_SEC_LOCKS));
}
/* the parameters a track's record holds (m1_track_fit's npar: what a double that is undone trims it back to) */
static uint32_t m1_track_npar(uint32_t mod)
{
    uint32_t at = m1_record(mod);
    return at ? eng_rec_npar(m1_cur, at) : 0u;
}
/* a track's pattern 1 and its length as the engine has them into the binary (a double of pattern 1, D-838), saying
 * whether both went in: 0 when it could not hold them (the caller undoes the engine's change and writes it again, with
 * npar). npar: the parameters the record held before (m1_track_npar), to which a record the double grew goes back, the
 * ones after them at their defaults again; -1 none */
static int m1_track_fit(uint32_t mod, int npar)
{
    const uint32_t *w, *now;
    int32_t v = eng_get_param(mod, STEPS_P_LEN);
    int n = eng_pattern_notes(mod, 0, &w), i;
    uint32_t at, sec, cnt, k, b = 1, c = 0;
    m1_patch_track(mod);
    m1_patch_param(mod, STEPS_P_LEN, v);
    at = m1_record(mod);
    if (npar >= 0 && at && m1_cur[1] >= ENG_COUNTED && !(m1_cur[6] & 1u) && (k = eng_rec_npar(m1_cur, at)) > (uint32_t)npar) {   /* (no morph B set) */
        m1_splice(at + 2u + 4u * (uint32_t)npar, 4u * (k - (uint32_t)npar), 0);
        m1_cur[at + 1u] = (uint8_t)((m1_cur[at + 1u] & ~ENG_REC_COUNT) | (uint32_t)npar);
        return 1;
    }
    if (n < 0 || !at || STEPS_P_LEN >= eng_rec_npar(m1_cur, at))
        return 0;
    at += eng_rec_head(m1_cur[1]) + 4u * STEPS_P_LEN;
    if (((uint32_t)m1_cur[at] | (uint32_t)m1_cur[at + 1u] << 8 | (uint32_t)m1_cur[at + 2u] << 16 | (uint32_t)m1_cur[at + 3u] << 24) != (uint32_t)v)
        return 0;
    if (!(m1_cur[6] & 16u) && (m1_pat_clean() & 1u))  /* (pattern 1 a clean link, #1292: the store holds the engine's words,
                                                      * unless the edit went back) */
        return eng_pattern_notes(mod, 0, &now) == n;
    sec = (m1_cur[6] & 16u) ? m1_notes_at() : 0u;    /* (the notes section's entry for it holds the engine's words) */
    cnt = sec ? m1_cur[sec++] : 0u;
    for (; cnt && ((c = eng_count_at(m1_cur, sec + 1u, &b)), m1_cur[sec] != mod); cnt--)
        sec += 1u + b + 4u * c;
    if (!cnt)
        return !n;
    if (c != (uint32_t)n)
        return 0;
    sec += b - 1u;                                   /* (an escaped count's second byte) */
    for (i = 0; i < n; i++)
        if (((uint32_t)m1_cur[sec + 2u + 4u * (uint32_t)i] | (uint32_t)m1_cur[sec + 3u + 4u * (uint32_t)i] << 8
             | (uint32_t)m1_cur[sec + 4u + 4u * (uint32_t)i] << 16 | (uint32_t)m1_cur[sec + 5u + 4u * (uint32_t)i] << 24) != w[i])
            return 0;
    return 1;
}

/* Origin event (0x5A): six bytes, module/pattern/u32 LE identity. Module 255 with
 * pattern 0/1 begins/ends a snapshot. The u32 field is its record count in both frames. */
static void m1_origin_now(uint32_t mod, uint32_t pattern, uint32_t identity)
{
    uint8_t p[6]; uint32_t k;
    p[0] = (uint8_t)mod; p[1] = (uint8_t)pattern;
    for (k = 0; k < 4u; k++) p[k + 2u] = (uint8_t)(identity >> (8u * k));
    m1_reply(R_PATTERN_ORIGIN, p, sizeof p);
}
static uint32_t m1_origin_read(const uint8_t *p)
{ return (uint32_t)p[0] | (uint32_t)p[1] << 8 | (uint32_t)p[2] << 16 | (uint32_t)p[3] << 24; }
static uint32_t m1_pattern_origin(uint32_t mod, uint32_t pattern)
{
    uint32_t at = eng_origin_record(m1_cur, m1_cur_len, mod, pattern);
    return at ? m1_origin_read(m1_cur + at + 2u) : 0;
}
static void m1_origin_snapshot(void)
{
    uint32_t at = eng_origins_at(m1_cur, m1_cur_len), end = at ? eng_origins_end(m1_cur, m1_cur_len, at) : 0;
    uint32_t count = at ? (end - at - 2u) / 6u : 0;
    m1_origin_now(255u, 0, count);
    if (at) for (at += 2u; at < end; at += 6u)
        m1_origin_now(m1_cur[at], m1_cur[at + 1u], m1_origin_read(m1_cur + at + 2u));
    m1_origin_now(255u, 1, count);
}
static void m1_clear_origin(uint32_t mod, uint32_t pattern)
{
    uint32_t at = eng_origin_record(m1_cur, m1_cur_len, mod, pattern), k;
    if (at) { for (k = 0; k < 4u; k++) m1_cur[at + 2u + k] = 0; m1_edited = 1; }
    m1_origin_now(mod, pattern, 0);
}
/* every pattern origin out of the binary (#1178: clear all): the section goes, and the editor hears an empty snapshot */
static void m1_origins_drop(void)
{
    uint32_t at = eng_origins_at(m1_cur, m1_cur_len);
    if (at) {
        m1_splice(at, eng_origins_end(m1_cur, m1_cur_len, at) - at, 0);
        m1_cur[7] &= (uint8_t)~ENG_FLAG_ORIGINS;
        m1_edited = 1;
    }
    m1_origin_snapshot();
}
/* Only called for two known, nonempty factory defaults whose notes fit compact words. No other track or
 * pattern moves. Refuse growth before the engine changes, so SAVE and the live track always agree. */
static int m1_default_pattern(uint32_t mod, uint32_t pattern, const uint32_t *words, uint32_t n, uint32_t identity)
{
    const uint32_t *old;
    int before = eng_pattern_notes(mod, pattern, &old);
    uint32_t width = pattern ? 2u : 4u;
    if (!identity || !eng_origin_record(m1_cur, m1_cur_len, mod, pattern) || before <= 0 || !n || !m1_track_at(mod) || (pattern && m1_cur[1] < 48u) ||
        (n > (uint32_t)before && m1_cur_len + (n - (uint32_t)before) * width > M1_PATCH_MAX))
        return 0;
    if (!eng_pattern_set_notes(mod, pattern, words, n))
        return 0;
    m1_patch_track(mod);
    { uint32_t at = eng_origin_record(m1_cur, m1_cur_len, mod, pattern), k;
      for (k = 0; k < 4u; k++) m1_cur[at + 2u + k] = (uint8_t)(identity >> (8u * k)); }
    m1_edited = 1;
    m1_track_pattern_now(mod, pattern);
    m1_origin_now(mod, pattern, identity);
    return 1;
}

/* the P-locks into the binary (m1_steps_sec; with links, #901, the patterns too: m1_patch_patterns). 1 done, 0 not */
static int m1_patch_locks(void)
{
    int ok = m1_steps_sec(ENG_SEC_LOCKS);
    if (ok && (m1_cur[7] & ENG_FLAG_LINKS))
        (void)m1_steps_sec(ENG_SEC_PATTERNS);
    return ok;
}

/* the running patch's stored pattern links (#901; the binary is their only copy, patlink.c reads them there) become s: n
 * bytes (u8 count, count x (u8 pattern, u16 LE id), ascending; n 0: none). The section after the P-locks replaced, made
 * or dropped, what follows moves. A patch that gets a link is written as format ENG_UPGRADED at least (the formats since
 * ENG_COUNTED read the same as it otherwise; eng_upgrade relies on it too; a format ENG_SLIM binary stays one). 1 done; 0
 * when the binary is older than ENG_COUNTED (too big to upgrade) or would outgrow M1_PATCH_MAX: it keeps its old section */
static int m1_patch_links(const uint8_t *s, uint32_t n)
{
    uint32_t sec = eng_links_at(m1_cur, m1_cur_len), old = 0, i;
    if (!sec)
        return 0;
    if (m1_cur[7] & ENG_FLAG_LINKS)
        old = eng_links_end(m1_cur, m1_cur_len, sec) - sec;
    if (!n && !old)
        return 1;
    if ((n && m1_cur[1] < ENG_COUNTED) || m1_cur_len - old + n > M1_PATCH_MAX)
        return 0;
    m1_splice(sec, old, n);
    for (i = 0; i < n; i++)
        m1_cur[sec + i] = s[i];
    m1_cur[7] = (uint8_t)(n ? m1_cur[7] | ENG_FLAG_LINKS : m1_cur[7] & ~ENG_FLAG_LINKS);
    if (n && m1_cur[1] < ENG_UPGRADED)
        m1_cur[1] = ENG_UPGRADED;
    m1_edited = 1;
    return 1;
}
/* unasked (#901): the running patch's link of pattern p changed on the FM-1 (the SEQ page's load, save and save as new,
 * SAVE writing it back): u8 pattern, u16 id (0 none), u32 the payload's hash as stored */
static void m1_pat_link_now(uint32_t p, uint32_t id, uint32_t hash)
{
    uint8_t b[7];
    uint32_t k;
    b[0] = (uint8_t)p;
    b[1] = (uint8_t)id;
    b[2] = (uint8_t)(id >> 8);
    for (k = 0; k < 4u; k++)
        b[3u + k] = (uint8_t)(hash >> (8u * k));
    m1_reply(R_PAT_LINK_NOW, b, sizeof b);
}
/* unasked (#1177, #1178): the SEQ page ran a pattern command the editor runs on its copy too, as one undo step there:
 * op u8 (seq_ui.c PATTERN_OP_*), from u8, to u8, hash u32 LE (0; the shift: its steps and row, protocol.ts PATTERN_OP) */
static void m1_pattern_op_now(uint32_t op, uint32_t from, uint32_t to, uint32_t hash)
{
    uint8_t b[7], k;
    b[0] = (uint8_t)op;
    b[1] = (uint8_t)from;
    b[2] = (uint8_t)to;
    for (k = 0; k < 4u; k++)
        b[3u + k] = (uint8_t)(hash >> (8u * k));
    m1_reply(R_PATTERN_OP, b, sizeof b);
}
/* the answer to PAT_PUT and PAT_DEL (#901): u16 id, u8 status, u8 count (PAT_DEL's S_USED: the slots that link it) */
static void m1_pat_stored(uint32_t id, uint32_t status, uint32_t count)
{
    uint8_t b[4];
    b[0] = (uint8_t)id;
    b[1] = (uint8_t)(id >> 8);
    b[2] = (uint8_t)status;
    b[3] = (uint8_t)(count > 255u ? 255u : count);
    m1_reply(R_PAT_STORED, b, sizeof b);
}
/* unasked: a track's locks of a pattern after an edit on the SEQ page (#524; the editor follows): module, pattern, n, n
 * (step, module, parameter, i32 LE value) */
static void m1_locks_now(uint32_t mod, uint32_t pat)
{
    uint8_t *p = m1_txp;
    int n = eng_locks_list(mod, pat, p + 3, 7u * ENG_PAT_LOCKS);
    if (n < 0)
        return;
    p[0] = (uint8_t)mod;
    p[1] = (uint8_t)pat;
    p[2] = (uint8_t)(n > (int)ENG_PAT_LOCKS ? ENG_PAT_LOCKS : n);
    m1_reply_long(R_LOCKS_NOW, p, 3u + 7u * p[2]);
}

/* unasked: the patch's pattern and song as the FM-1 chose them (PRESET on the SEQ page, the SONG page; the editor follows) */
static void m1_pattern_now(void)
{
    uint8_t p[2];
    p[0] = (uint8_t)eng_pattern();
    p[1] = (uint8_t)eng_song();
    m1_reply(R_PATTERN_NOW, p, 2);
}
/* unasked: song s's entries after an edit on the SONG page: s, n, n (pattern, shift) */
static void m1_song_now(uint32_t s)
{
    uint8_t *p = m1_txp;
    uint32_t n = (uint32_t)eng_song_len(s), k;
    p[0] = (uint8_t)s;
    p[1] = (uint8_t)n;
    for (k = 0; k < n; k++) {
        int e = eng_song_get(s, k);
        p[2u + 2u * k] = (uint8_t)e;
        p[3u + 2u * k] = (uint8_t)(e >> 8);
    }
    m1_reply_long(R_SONG_NOW, p, 2u + 2u * n);
}

/* the stored copy follows a macro range edit: update, append or remove the entry (the section comes last but for the
 * MIDI mappings, which follow it: what comes after it moves) */
static void m1_patch_range(uint32_t mod, uint32_t pin, uint32_t par, int on, uint32_t lo, uint32_t hi)
{
    uint32_t sec = m1_range_section(), i, n, at;
    if (!sec) {
        if (!on || m1_cur_len + 6u > M1_PATCH_MAX || m1_cur_len < 8u || !(sec = m1_ranges_at(m1_cur, m1_cur_len)))
            return;
        m1_splice(sec, 0, 1u);
        m1_cur[6] |= 2u;
        m1_cur[sec] = 0;
    }
    n = m1_cur[sec];
    for (i = 0, at = sec + 1u; i < n; i++, at += 5)
        if (m1_cur[at] == mod && (m1_cur[at + 1] & 1u) == pin && m1_cur[at + 2] == par)
            break;
    if (i < n && !on) {                                         /* remove: the last entry moves into its place */
        uint32_t last = sec + 1u + 5u * (n - 1u), k;
        for (k = 0; k < 5u; k++)
            m1_cur[at + k] = m1_cur[last + k];
        m1_cur[sec] = (uint8_t)(n - 1u);
        m1_splice(last, 5u, 0);
        if (n == 1u) {                                          /* the section is empty: drop it */
            m1_cur[6] &= (uint8_t)~2u;
            m1_splice(sec, 1u, 0);
        }
        return;
    }
    if (!on)
        return;
    if (i == n) {
        if (m1_cur_len + 5u > M1_PATCH_MAX || n >= 255u)
            return;
        m1_cur[sec] = (uint8_t)(n + 1u);
        m1_splice(at, 0, 5u);
    }
    m1_cur[at] = (uint8_t)mod;
    m1_cur[at + 1] = (uint8_t)(pin | (on & 2 ? 0x80u : 0u));   /* (bit 7: bipolar, patchbin.ts RANGE_BIPOLAR) */
    m1_cur[at + 2] = (uint8_t)par;
    m1_cur[at + 3] = (uint8_t)lo;
    m1_cur[at + 4] = (uint8_t)hi;
}

/* the running patch's MIDI mappings (#1067) to a linked editor: MAP_NOW, u8 count, then the mappings as the binary has
 * them (engine.h eng_maps); after a learn on the FM-1 that heard other controls with a fixed job, then the learned source,
 * their count and their CC numbers (na of them in also; the editor warns beside that mapping) */
static void m1_map_now(uint32_t src, const uint8_t *also, uint32_t na)
{
    uint8_t p[1u + ENG_MAPS_MAX * ENG_MAP_BYTES + 2u + 9u];
    const uint8_t *e = 0;
    uint32_t n = eng_maps(m1_cur, m1_cur_len, &e), k, w;
    p[0] = (uint8_t)n;
    for (k = 0; k < n * ENG_MAP_BYTES; k++)
        p[1u + k] = e[k];
    w = 1u + n * ENG_MAP_BYTES;
    if (na) {
        p[w++] = (uint8_t)src;
        p[w++] = (uint8_t)(na < 9u ? na : 9u);
        for (k = 0; k < na && k < 9u; k++)
            p[w++] = also[k];
    }
    m1_reply_long(R_MAP_NOW, p, w);                      /* (92 bytes at most: past m1_reply's frame) */
}

/* the stored copy follows a MIDI learn on the FM-1 (midi_learn.c): source src maps to module mod's row byte par (on), or
 * its mapping goes (!on). 0: no room, or no such mapping */
static int m1_patch_map(uint32_t src, uint32_t mod, uint32_t par, uint32_t lo, uint32_t hi, int on)
{
    if (!eng_map_edit(m1_cur, &m1_cur_len, M1_PATCH_MAX, src, mod, par, lo, hi, on))
        return 0;
    m1_edited = 1;
    return 1;
}

/* the global pad map (#1067, pad_map.h) to a linked editor: PADS_NOW, PAD MAP, then the 24 rows' notes (0xFF none) */
static void m1_pads_now(void)
{
    uint8_t p[PAD_BYTES];
    pad_pack(p);
    m1_reply(R_PADS_NOW, p, PAD_BYTES);
}

/* PADS from the editor: read the map, set a row's pad, clear every row, or turn PAD MAP; kept as the settings are, without
 * SAVE (tempo_glo.h gt_changed). Answers PADS_NOW */
static void m1_pads(const uint8_t *d, uint32_t len)
{
    if (len >= 2u && d[0] < PAD_ROWS)
        pad_set(d[0], d[1]);
    else if (len >= 1u && d[0] == 0xFEu)
        pad_clear_all();
    else if (len >= 2u && d[0] == 0xFDu)
        pad_on = (uint8_t)(d[1] & 1u);
    if (len) {
        gt_changed(fm1_ms);
        m1_ui_changed();
    }
    m1_pads_now();
}

/* m1_handle's commands that need a buffer of their own, each in a frame of its own: m1_handle's frame is on every
 * command's chain (an editor COMMIT's down to eng_load), so it holds none of them (#1452). d, len: the frame's payload */
static __attribute__((noinline)) void m1_cmd_slot_get(const uint8_t *d, uint32_t len)   /* #1202 P2 (C_SLOT_GET's comment) */
{
    uint8_t p[5u + 256u];
    uint32_t off, mode, total = 0xFFFFu, n = 0, i;
    const uint8_t *b;
    if (len < 3u)
        return;
    off = (uint32_t)d[1] | (uint32_t)d[2] << 8;
    mode = len > 3u ? d[3] : 0u;
    b = mode <= 1u ? m1_slot_get(d[0], mode, off, &total) : 0;
    if (b && off < total)
        n = total - off < 256u ? total - off : 256u;
    p[0] = d[0];
    p[1] = (uint8_t)total;
    p[2] = (uint8_t)(total >> 8);
    p[3] = d[1];
    p[4] = d[2];
    for (i = 0; i < n; i++)
        p[5u + i] = b[off + i];
    m1_reply_long(R_SLOT_DATA, p, 5u + n);
    if (mode == 1u && b && off + n >= total)
        m1_slot_back();                                      /* (the last chunk sent: the running patch back) */
}
/* module u8, n u8, n u32 LE notes (track.ts noteWord), [pattern u8 (format 48; without it: the one the track plays); bit
 * 7 (#1292): the words go after the pattern's, M1_TRACK_WORDS] */
static __attribute__((noinline)) void m1_cmd_track(const uint8_t *d, uint32_t len)
{
    uint32_t w[TRACK_NOTES_MAX], i, k = 0, n = d[1] < M1_TRACK_WORDS ? d[1] : M1_TRACK_WORDS;
    uint32_t b = len >= 3u + 4u * d[1] ? d[2u + 4u * d[1]] : 0u;
    int pat = len >= 3u + 4u * d[1] ? (int)(b & 0x7Fu) : eng_pattern_playing(d[0]), c;
    const uint32_t *o;
    if ((b & 0x80u) && pat >= 0 && (c = eng_pattern_notes(d[0], (uint32_t)pat, &o)) > 0)
        for (; k < (uint32_t)c && k < TRACK_NOTES_MAX; k++)
            w[k] = o[k];
    for (i = 0; i < n && k < TRACK_NOTES_MAX; i++)
        w[k++] = (uint32_t)d[2 + 4 * i] | (uint32_t)d[3 + 4 * i] << 8 | (uint32_t)d[4 + 4 * i] << 16 | (uint32_t)d[5 + 4 * i] << 24;
    if (pat >= 0 && eng_pattern_put_notes(d[0], (uint32_t)pat, w, k))
        m1_patch_track(d[0]);
    m1_ui_changed();
}
/* #901: id u16, offset u16 -> PAT_DATA id, total (0xFFFF none), offset, up to 256 payload bytes from there */
static __attribute__((noinline)) void m1_cmd_pat_get(const uint8_t *d, uint32_t len)
{
    uint8_t p[6u + 256u];
    uint32_t id, off, total = 0xFFFFu, n = 0, i;
    const uint8_t *b;
    if (len < 4u)
        return;
    id = (uint32_t)d[0] | (uint32_t)d[1] << 8;
    off = (uint32_t)d[2] | (uint32_t)d[3] << 8;
    if ((b = m1_pat_get(id, &total)) != 0 && off < total)
        n = total - off < 256u ? total - off : 256u;
    p[0] = d[0];
    p[1] = d[1];
    p[2] = (uint8_t)total;
    p[3] = (uint8_t)(total >> 8);
    p[4] = d[2];
    p[5] = d[3];
    for (i = 0; i < n; i++)
        p[6u + i] = b[off + i];
    m1_reply_long(R_PAT_DATA, p, 6u + n);
}
/* #915: offset u32, n u8 (1..128) -> FACT_DATA offset u32, the bytes (none: not readable) */
static __attribute__((noinline)) void m1_cmd_fact_read(const uint8_t *d, uint32_t len)
{
    uint8_t p[4u + 128u];
    uint32_t off, n, i;
    if (len < 5u)
        return;
    off = (uint32_t)d[0] | (uint32_t)d[1] << 8 | (uint32_t)d[2] << 16 | (uint32_t)d[3] << 24;
    n = d[4] > 128u ? 128u : d[4];
    for (i = 0; i < 4u; i++)
        p[i] = d[i];
    if (m1_fact_read(off, p + 4, n))
        n = 0;
    m1_reply_long(R_FACT_DATA, p, 4u + n);
}

/* f: the bytes between F0 and F7. Returns 1 if the frame was ours (and is consumed). */
#define M1_RX_A (2u + 4u * M1_TRACK_WORDS + 8u)                 /* TRACK */
#define M1_RX_B (5u + M1_PNAME + 4u * M1_PVALS)                 /* PRESET_PUT (PRESET_GET builds its reply, as long, in d) */
#define M1_RX_MAX (M1_RX_A > M1_RX_B ? M1_RX_A : M1_RX_B)
static int m1_handle(const uint8_t *f, uint32_t n)
{
    static uint8_t d[M1_RX_MAX] ENG_POOL;              /* (the largest frame: TRACK or PRESET_PUT; static, in the pool) */
    static int32_t vals[M1_P2_WORDS] ENG_POOL;         /* a preset's values: PRESET_GET's and PRESET_PUT's; PRESET_PUT2's
                                                         * chunks gather here */
    static uint32_t p2_got;                             /* PRESET_PUT2: the bytes gathered (another command drops them) */
    uint32_t len;
    if (n < 4u || f[0] != 0x7D || f[1] != 0x4D || f[2] != 0x31)
        return 0;
    len = m1_unpack7(f + 4, n - 4u, d, sizeof d);
    if (len > sizeof d)
        return 1;                                            /* more than any of our frames carries */
    if (f[3] != C_SLOT_GET)
        m1_slot_back();                                      /* (a mode 1 SLOT_GET cut off: the running patch back first) */
    if (f[3] != C_PRESET_PUT2)
        p2_got = 0;
    switch (f[3]) {
    case C_DEVICE_SETTINGS: {
        uint8_t out[35];                                     /* (35: the one-byte read's, D-1460) */
        uint32_t count=(uint32_t)m1_device_settings(d,len,out);
        m1_reply(R_DEVICE_SETTINGS,out,count);
        break;
    }
    case C_MASTER_EQ: {                                      /* #1107: -> MASTER_EQ (main.c m1_master_eq) */
        uint8_t out[5];
        m1_reply(R_MASTER_EQ, out, (uint32_t)m1_master_eq(d, len, out));
        break;
    }
    case C_HELLO:
        m1_info();
        m1_tempo_now();
        m1_origin_snapshot();
        m1_heard = 1;                                        /* (the editor is there: GUIDE_NOW, KEYS_NOW; main.c guide_poll) */
        m1_guide_due = 1;
        m1_pal_asked = 0;                                    /* (PALETTE_NOW unasked only after this editor's GET, #1196) */
        break;
    case C_PALETTE:                                          /* #1196: palette.c m1_palette */
        m1_palette(d, len);
        break;
    case C_ARMS:                                             /* u32 LE words (#191): the editor's armed set, as the FM-1's own; */
        if (len >= 8u)                                       /* 2 from an editor before feature bit 21, 4 before bit 36, else ENG_MSET_WORDS (#721, #1286) */
            m1_arms(mset_read(d, len / 4u));
        break;
    case C_TEMPO:                                            /* mode u8, bpm u16 (0: the global tempo stays), optional meter u8
                                                              * (#1011; an older firmware takes the first 3 and ignores it) */
        if (len >= 3u) {
            m1_tempo(d[0], (uint32_t)d[1] | (uint32_t)d[2] << 8, len >= 4u ? d[3] : METER_N);
            m1_ui_rows();
        }
        break;
    case C_DIAG: {                                           /* bring-up diagnostics (main.c m1_diag): [page, bytes] */
        uint8_t p[33];
        p[0] = len ? d[0] : 0u;
        m1_reply(R_DIAG, p, 1u + m1_diag(p[0], p + 1));
        break;
    }
    case C_CHUNK: {
        uint32_t seq, off, total, data, i;
        if (len < 5u) {
            m1_ack(C_CHUNK, 0, S_RANGE, 0);
            break;
        }
        seq = d[0];
        off = (uint32_t)d[1] | (uint32_t)d[2] << 8;
        total = (uint32_t)d[3] | (uint32_t)d[4] << 8;
        data = len - 5u;
        if (total == 0u || total > M1_PATCH_MAX || off + data > total) {
            m1_ack(C_CHUNK, seq, S_RANGE, 0);
            break;
        }
        if (off == 0u) {                                     /* a new upload */
            m1_up_got = 0;
            m1_up_total = total;
        }
        if (total != m1_up_total || off > m1_up_got) {       /* a chunk was lost: the host resends from m1_up_got */
            m1_ack(C_CHUNK, seq, S_RANGE, 0);
            break;
        }
        for (i = 0; i < data; i++)                           /* (a repeated chunk overwrites the same bytes) */
            m1_up[off + i] = d[5 + i];
        if (off + data > m1_up_got)
            m1_up_got = off + data;
        m1_ack(C_CHUNK, seq, S_OK, 0);
        break;
    }
    case C_COMMIT: {
        uint32_t total, crc;
        int rc;
        if (len < 4u) {
            m1_ack(C_COMMIT, 0, S_RANGE, 0);
            break;
        }
        total = (uint32_t)d[0] | (uint32_t)d[1] << 8;
        crc = (uint32_t)d[2] | (uint32_t)d[3] << 8;
        if (total != m1_up_total || total != m1_up_got || total < 8u) {
            m1_ack(C_COMMIT, 0, S_RANGE, 0);
            break;
        }
        if (m1_crc16(m1_up, total) != crc) {
            m1_ack(C_COMMIT, 0, S_CRC, 0);
            break;
        }
        rc = m1_apply(m1_up, total);
        if (rc) {                                            /* refused: back to the patch that ran before */
            if (m1_cur_len && !m1_apply(m1_cur, m1_cur_len))
                m1_pat_load();                               /* (its stored patterns again, #901) */
            m1_ack(C_COMMIT, 0, S_LOAD, (uint32_t)-rc);
            break;
        }
        if (m1_set_current(m1_up, total)) {                  /* (CHUNK already refuses a total past M1_PATCH_MAX) */
            m1_ack(C_COMMIT, 0, S_RANGE, 0);
            break;
        }
        m1_up_got = m1_up_total = 0;
        m1_ack(C_COMMIT, 0, S_OK, 0);
        m1_origin_snapshot();
        break;
    }
    case C_STORE:
        if (!m1_cur_len)
            m1_ack(C_STORE, 0, S_NONE, 0);
        else
            m1_ack(C_STORE, 0, m1_store(m1_cur, m1_cur_len) < 0 ? S_FLASH : S_OK, 0);
        break;
    case C_PARAM:
        if (len >= 6u) {
            int32_t v = (int32_t)((uint32_t)d[2] | (uint32_t)d[3] << 8 | (uint32_t)d[4] << 16 | (uint32_t)d[5] << 24);
            if (!eng_param_ok(d[0], d[1], v))                /* (#1453: a module, parameter or value the patch does not have
                                                              * goes neither to the engine nor into the binary STORE saves) */
                break;
            eng_preset_param(d[0], d[1], v);                 /* (eng_set_param's, or between PRESET_LIVE's begin and end its
                                                              * glide or dip, #1545) */
            m1_patch_param(d[0], d[1], v);
            m1_ui_rows();                                    /* the LCD shows the value the editor set */
        }
        break;
    case C_PRESET_LIVE:
        if (len >= 2u) {
            char name[17];
            uint32_t i, n = len - 2u < 16u ? len - 2u : 16u;
            for (i = 0; i < n; i++)
                name[i] = d[2u + i] >= 32u && d[2u + i] < 127u ? (char)d[2u + i] : ' ';
            name[n] = 0;
            m1_preset_live(d[1], d[0] != 0, name);
        }
        break;
    case C_PRESET_LOAD: {                                    /* feature bit 48: device, key, name -> ACK (the enum's comment) */
        char name[M1_PNAME + 1u];
        m1_ack(C_PRESET_LOAD, 0, len < 5u + M1_PNAME ? S_RANGE : m1_preset_load(d[0], m1_pkey_get(d + 1, name), name), 0);
        break;
    }
    case C_SLOT: {                                           /* the uploaded patch into preset slot n, without loading it */
        uint32_t slot, total, crc, i;
        char name[M1_NAME + 1];
        if (len < 1u + M1_NAME + 4u) {
            m1_ack(C_SLOT, 0, S_RANGE, 0);
            break;
        }
        slot = d[0];
        for (i = 0; i < M1_NAME; i++)
            name[i] = (char)(d[1 + i] >= 32u && d[1 + i] < 127u ? d[1 + i] : 0);
        name[M1_NAME] = 0;
        total = (uint32_t)d[1 + M1_NAME] | (uint32_t)d[2 + M1_NAME] << 8;
        crc = (uint32_t)d[3 + M1_NAME] | (uint32_t)d[4 + M1_NAME] << 8;
        if (slot >= bank_slots || total != m1_up_total || total != m1_up_got || total < 8u) {
            m1_ack(C_SLOT, slot, S_RANGE, 0);
            break;
        }
        if (m1_crc16(m1_up, total) != crc) {
            m1_ack(C_SLOT, slot, S_CRC, 0);
            break;
        }
        if (!m1_valid(m1_up, total)) {
            m1_ack(C_SLOT, slot, S_LOAD, 0);
            break;
        }
        i = (uint32_t)m1_slot_write(slot, name, m1_up, total);
        m1_ack(C_SLOT, slot, i == (uint32_t)-2 ? S_USED : i ? S_FLASH : S_OK, 0);   /* (S_USED: a sample's piece, D-1601) */
        m1_up_got = m1_up_total = 0;
        break;
    }
    case C_SLOT_ERASE:
        if (len < 1u || d[0] >= bank_slots)
            m1_ack(C_SLOT_ERASE, 0, S_RANGE, 0);
        else
            m1_ack(C_SLOT_ERASE, d[0], m1_slot_erase(d[0]) ? S_FLASH : S_OK, 0);
        break;
    case C_SLOT_INFO: {
        uint8_t r[4 + M1_NAME];
        char name[M1_NAME + 1];
        uint32_t n = 0, i, ok;
        if (len < 1u || d[0] >= bank_slots) {
            m1_ack(C_SLOT_INFO, 0, S_RANGE, 0);
            break;
        }
        for (i = 0; i <= M1_NAME; i++)
            name[i] = 0;
        ok = (uint32_t)m1_slot_info(d[0], name, &n);
        r[0] = d[0];
        r[1] = (uint8_t)ok;
        r[2] = (uint8_t)n;
        r[3] = (uint8_t)(n >> 8);
        for (i = 0; i < M1_NAME; i++)
            r[4 + i] = (uint8_t)name[i];
        m1_reply(R_SLOT, r, sizeof r);
        break;
    }
    case C_SLOT_GET:
        m1_cmd_slot_get(d, len);
        break;
    case C_ATT:
        if (len >= 6u) {
            int32_t v = (int32_t)((uint32_t)d[2] | (uint32_t)d[3] << 8 | (uint32_t)d[4] << 16 | (uint32_t)d[5] << 24);
            eng_set_att(d[0], d[1], v);
            m1_patch_att(d[0], d[1], v);
        }
        break;
    case C_TRANSPORT:                                        /* the transport (PLAY): run u8 */
        if (len >= 1u)
            m1_transport(d[0] != 0u);
        break;
    case C_RANGE:
        if (len >= 6u) {
            if (eng_set_range(d[0], d[1], d[2], d[3] & 3, d[4], d[5]))   /* (on: bit 0 on, bit 1 bipolar, #526) */
                m1_patch_range(d[0], d[1], d[2], d[3] & 3, d[4], d[5]);
            m1_ui_changed();
        }
        break;
    case C_MAP:                                              /* count u8, then the mappings as the binary has them (#1067) */
        if (len >= 1u && len >= 1u + ENG_MAP_BYTES * d[0] && eng_maps_set(m1_cur, &m1_cur_len, M1_PATCH_MAX, d + 1, d[0]))
            m1_edited = 1;
        break;
    case C_PADS:                                             /* the global pad map (#1067): -> PADS_NOW */
        m1_pads(d, len);
        break;
    case C_VOICE:                                            /* module u8, DX7_NDATA bytes: a DX7's voice, live (#1338) */
        if (len >= 1u + DX7_NDATA) {
            uint8_t *v = m1_voice_at(d[0]);
            uint32_t i;
            for (i = 0; v && i < DX7_NDATA; i++)
                v[i] = d[1u + i] & 0x7Fu;
            if (v) {
                eng_set_voice(d[0], v);
                m1_edited = 1;
                m1_ui_rows();                                /* the LCD shows the voice the editor set */
            }
        }
        break;
    case C_TRACK:
        if (len >= 2u && len >= 2u + 4u * d[1])
            m1_cmd_track(d, len);
        break;
    case C_PATTERN:                                          /* pattern u8 (0-based), song u8 (0 none): as PRESET / the SONG
                                                              * page choose them (each track from the end of its pass) */
        if (len >= 2u && d[0] < ENG_PATTERNS && d[1] <= ENG_SONGS) {
            if ((int)d[0] != eng_pattern())
                eng_pattern_set(d[0]);
            if ((int)d[1] != eng_song())
                eng_song_set(d[1]);
            m1_patch_patterns();
            m1_ui_changed();
        }
        break;
    case C_SONG:                                             /* song u8 (0-based), n u8, n (pattern u8, shift i8): its entries */
        if (len >= 2u && d[0] < ENG_SONGS && d[1] <= ENG_SONG_LEN && len >= 2u + 2u * d[1]) {
            uint32_t k;
            while (eng_song_len(d[0]) > 0)
                (void)eng_song_delete(d[0], 0);
            for (k = 0; k < d[1]; k++)
                (void)eng_song_put(d[0], k, d[2u + 2u * k] < ENG_PATTERNS ? d[2u + 2u * k] : 0u, (int8_t)d[3u + 2u * k]);
            m1_patch_patterns();
            m1_ui_changed();
        }
        break;
    case C_FOCUS:                                            /* device u8, page u8: show that device page */
        if (len >= 2u)
            m1_focus(d[0], d[1]);
        break;
    case C_PRESETS: {                                        /* #195: one PRESET frame per user preset (one with count 0: none) */
        uint8_t p[2u + 4u + M1_PNAME + 3u];                  /* (+2 with feature bit 40: the count's high bits, the flags) */
        char name[M1_PNAME + 1u];
        uint32_t cnt = m1_presets(0xFFFFFFFFu, 0, 0, 0), k, st, nv;
        for (k = 0; k == 0u || k < cnt; k++) {
            p[0] = (uint8_t)k;
            p[1] = (uint8_t)cnt;
            if (cnt && m1_presets(k, &st, name, &nv) > k) {
                m1_pkey(p + 2, st, name);
                p[2u + 4u + M1_PNAME] = (uint8_t)nv;
                p[3u + 4u + M1_PNAME] = (uint8_t)(nv >> 8);
                p[4u + 4u + M1_PNAME] = (uint8_t)m1_preset_flags();
            } else {
                uint32_t i;
                for (i = 2; i < sizeof p; i++)
                    p[i] = 0;
            }
            m1_reply(R_PRESET, p, sizeof p);
        }
        break;
    }
    case C_PRESET_GET: {                                     /* #195: structure, name -> PRESET_DATA (count 0xFF: none) */
        uint8_t *p = d;                                      /* the reply, over the request: its key is read first */
        int32_t *v = vals;
        char name[M1_PNAME + 1u];
        uint32_t st, nv = 0, i;
        if (len < 4u + M1_PNAME)
            break;
        st = m1_pkey_get(d, name);
        m1_pkey(p, st, name);
        if (m1_preset_get(st, name, v, &nv) || nv > M1_PVALS) {
            p[4u + M1_PNAME] = 0xFF;
            m1_reply_long(R_PRESET_DATA, p, 4u + M1_PNAME + 1u);
            break;
        }
        p[4u + M1_PNAME] = (uint8_t)nv;
        for (i = 0; i < nv; i++) {
            uint32_t x = (uint32_t)v[i];
            p[5u + M1_PNAME + 4u * i] = (uint8_t)x;
            p[6u + M1_PNAME + 4u * i] = (uint8_t)(x >> 8);
            p[7u + M1_PNAME + 4u * i] = (uint8_t)(x >> 16);
            p[8u + M1_PNAME + 4u * i] = (uint8_t)(x >> 24);
        }
        m1_reply_long(R_PRESET_DATA, p, 5u + M1_PNAME + 4u * nv);
        break;
    }
    case C_PRESET_PUT: {                                     /* #195: structure, name, n, n i32 values -> ACK */
        int32_t *v = vals;
        char name[M1_PNAME + 1u];
        uint32_t st, nv, i;
        int rc;
        if (len < 5u + M1_PNAME || (nv = d[4u + M1_PNAME]) > M1_PVALS || len < 5u + M1_PNAME + 4u * nv) {
            m1_ack(C_PRESET_PUT, 0, S_RANGE, 0);
            break;
        }
        st = m1_pkey_get(d, name);
        for (i = 0; i < nv; i++)
            v[i] = (int32_t)((uint32_t)d[5u + M1_PNAME + 4u * i] | (uint32_t)d[6u + M1_PNAME + 4u * i] << 8 | (uint32_t)d[7u + M1_PNAME + 4u * i] << 16 | (uint32_t)d[8u + M1_PNAME + 4u * i] << 24);
        rc = name[0] ? m1_preset_put(st, name, v, nv) : -3;
        m1_ack(C_PRESET_PUT, 0, rc == 0 ? S_OK : rc == -2 ? S_FULL : rc == -3 ? S_RANGE : S_FLASH, 0);
        break;
    }
    case C_PRESET_PUT2: {                                    /* feature bit 40: one chunk of a v2 payload -> ACK k */
        int32_t *body = vals;
        static uint32_t want_st, next;                      /* the preset the chunks so far are of, the next k */
        static char want_name[M1_PNAME + 1u] ENG_POOL;
        char name[M1_PNAME + 1u];
        uint32_t st, k, kk, total, n, i, same = 1;
        int rc;
        if (len < 24u) {
            m1_ack(C_PRESET_PUT2, 0, S_RANGE, 0);
            break;
        }
        st = m1_pkey_get(d, name);
        k = d[20];
        kk = d[21];
        total = (uint32_t)d[22] | (uint32_t)d[23] << 8;
        n = len - 24u;
        if (k == 0u) {
            p2_got = 0;
            want_st = st;
            for (i = 0; i <= M1_PNAME; i++)
                want_name[i] = name[i];
        }
        for (i = 0; i < M1_PNAME; i++)
            same &= name[i] == want_name[i];
        if (k != (p2_got ? next : 0u) || st != want_st || !same || !kk || k >= kk || total % 4u || total > 4u * M1_P2_WORDS
            || n > M1_P2_CHUNK || p2_got + n > total || (k + 1u < kk && n != M1_P2_CHUNK) || (k + 1u == kk && p2_got + n != total)) {
            p2_got = 0;                                      /* (out of order or malformed: the gathered chunks go) */
            m1_ack(C_PRESET_PUT2, k, S_RANGE, 0);
            break;
        }
        for (i = 0; i < n; i++)
            ((uint8_t *)body)[p2_got + i] = d[24u + i];       /* (little-endian words, as the target is) */
        p2_got += n;
        next = k + 1u;
        if (k + 1u < kk) {
            m1_ack(C_PRESET_PUT2, k, S_OK, 0);
            break;
        }
        p2_got = 0;
        rc = name[0] ? m1_preset_put2(st, name, body, total / 4u) : -3;
        m1_ack(C_PRESET_PUT2, k, rc == 0 ? S_OK : rc == -2 ? S_FULL : rc == -3 ? S_RANGE : S_FLASH, 0);
        break;
    }
    case C_EFFECTS: {                                        /* feature bit 43: op u8 ... (the enum's comment) */
        uint8_t p[5u + 25u];
        uint32_t k, cnt, st = len >= 5u ? (uint32_t)d[1] | (uint32_t)d[2] << 8 | (uint32_t)d[3] << 16 | (uint32_t)d[4] << 24 : 0u;
        if (len < 1u)
            break;
        if (d[0] == 0u) {                                    /* LIST */
            for (cnt = m1_fx_count(), k = 0; k < cnt; k++) {
                p[0] = 0;
                p[1] = (uint8_t)k;
                p[2] = (uint8_t)(k >> 8);
                p[3] = (uint8_t)cnt;
                p[4] = (uint8_t)(cnt >> 8);
                if (!m1_fx_entry(k, p + 5))
                    break;                                   /* (it changed under the list) */
                m1_reply(R_EFFECT, p, sizeof p);
            }
        } else if (d[0] == 1u)                               /* PUT structure, total u16, offset u16, bytes */
            m1_ack(C_EFFECTS, 1, len < 9u ? S_RANGE : m1_fx_put(st, (uint32_t)d[5] | (uint32_t)d[6] << 8,
                                                             (uint32_t)d[7] | (uint32_t)d[8] << 8, d + 9, len - 9u), 0);
        else if (d[0] == 2u)                                 /* DEL structure, force */
            m1_ack(C_EFFECTS, 2, len < 5u ? S_RANGE : m1_fx_del(st, len > 5u ? d[5] : 0u), 0);
        else if (d[0] == 3u && len >= 7u) {                  /* GET structure, offset -> EFFECT op 3 */
            const uint8_t *r;
            uint32_t total = 0, off = (uint32_t)d[5] | (uint32_t)d[6] << 8, n;
            r = m1_fx_get(st, &total);
            n = r && off < total ? (total - off > 256u ? 256u : total - off) : 0u;
            if (!r)
                total = 0xFFFFu;
            d[5] = (uint8_t)total;
            d[6] = (uint8_t)(total >> 8);
            d[7] = (uint8_t)off;
            d[8] = (uint8_t)(off >> 8);
            for (k = 0; k < n; k++)
                d[9u + k] = r[off + k];
            m1_reply_long(R_EFFECT, d, 9u + n);
        }
        break;
    }
    case C_PRESET_GET2: {                                    /* feature bit 40: structure, name, k -> PRESET_DATA2 */
        const int32_t *body;
        char name[M1_PNAME + 1u];
        uint32_t st, k, nw = 0, at, n, kk, i;
        if (len < 21u)
            break;
        st = m1_pkey_get(d, name);
        k = d[20];
        m1_pkey(d, st, name);                                /* (the reply, over the request) */
        if (m1_preset_get2(st, name, &body, &nw) || nw > M1_P2_WORDS) {
            d[20] = (uint8_t)k;
            d[21] = 0;
            d[22] = d[23] = 0xFF;
            m1_reply_long(R_PRESET_DATA2, d, 24u);
            break;
        }
        kk = (4u * nw + M1_P2_CHUNK - 1u) / M1_P2_CHUNK;
        at = k * M1_P2_CHUNK;
        n = k < kk ? (4u * nw - at > M1_P2_CHUNK ? M1_P2_CHUNK : 4u * nw - at) : 0u;
        d[20] = (uint8_t)k;
        d[21] = (uint8_t)kk;
        d[22] = (uint8_t)(4u * nw);
        d[23] = (uint8_t)((4u * nw) >> 8);
        for (i = 0; i < n; i++)
            d[24u + i] = ((const uint8_t *)body)[at + i];
        m1_reply_long(R_PRESET_DATA2, d, 24u + n);
        break;
    }
    case C_PRESET_DEL: {                                     /* #195: structure, name -> ACK */
        char name[M1_PNAME + 1u];
        if (len < 4u + M1_PNAME) {
            m1_ack(C_PRESET_DEL, 0, S_RANGE, 0);
            break;
        }
        m1_ack(C_PRESET_DEL, 0, m1_preset_del(m1_pkey_get(d, name), name) ? S_MISSING : S_OK, 0);
        break;
    }
    case C_PATS: {                                           /* #901: one PAT frame per stored pattern (the user entries, kept
                                                              * copies among them, in the store's order): k u16, count u16, then
                                                              * PAT's 30 bytes (count 0: one frame of 4 bytes, none) */
        uint8_t p[4u + 30u];
        uint32_t cnt = m1_pat_list(0, 0), k, id = 0;
        for (k = 0; k == 0u || k < cnt; k++) {
            p[0] = (uint8_t)k;
            p[1] = (uint8_t)(k >> 8);
            p[2] = (uint8_t)cnt;
            p[3] = (uint8_t)(cnt >> 8);
            if (cnt && !(id = m1_pat_list(id, p + 4)))
                break;                                       /* (it changed under the list) */
            m1_reply(R_PAT, p, cnt ? sizeof p : 4u);
        }
        break;
    }
    case C_PAT_GET:
        m1_cmd_pat_get(d, len);
        break;
    case C_PAT_PUT: {                                        /* #901: id u16 (0 new), total u16, offset u16, name[16], up to 256
                                                              * bytes, gathered in m1_up -> PAT_STORED (a chunk taken: S_OK, id
                                                              * 0xFFFF; the last: the store's answer). total's bit 15 (PAT_KEPT,
                                                              * #1202 P1, in every chunk): stored as a kept copy */
        uint32_t id, total, kept, off, data, i, end = 0;
        char name[M1_PNAME + 1u];
        if (len < 6u + M1_PNAME) {
            m1_pat_stored(0xFFFFu, S_RANGE, 0);
            break;
        }
        id = (uint32_t)d[0] | (uint32_t)d[1] << 8;
        total = (uint32_t)d[2] | (uint32_t)d[3] << 8;
        kept = total & 0x8000u;
        total &= 0x7FFFu;
        off = (uint32_t)d[4] | (uint32_t)d[5] << 8;
        data = len - 6u - M1_PNAME;
        if (!total || total > M1_PATCH_MAX || data > 256u || off + data > total || (off && (total != m1_up_total || off != m1_up_got))) {
            m1_pat_stored(id, S_RANGE, 0);
            break;
        }
        for (i = 0; i < data; i++)
            m1_up[off + i] = d[6u + M1_PNAME + i];
        m1_up_total = total;
        m1_up_got = off + data;
        if (m1_up_got < total) {
            m1_pat_stored(0xFFFFu, S_OK, 0);
            break;
        }
        for (i = 0; i < M1_PNAME; i++) {
            end |= d[6u + i] < 32u || d[6u + i] >= 127u;
            name[i] = end ? 0 : (char)d[6u + i];
        }
        name[M1_PNAME] = 0;
        m1_up_got = m1_up_total = 0;
        i = m1_pat_put(&id, name, m1_up, total | kept);
        m1_pat_stored(id, i, 0);
        break;
    }
#ifdef M1_SAMPLES
    case 0x08:                                               /* the stored samples (D-1614): SMP_PUT, SMP_DEL, SMP_INFO, SMP_GET */
    case 0x09:
    case 0x0A:
    case 0x0B:
        m1_smp_cmd(f[3], d, len);
        break;
#endif
    case C_PAT_DEL: {                                        /* #901: id u16, force u8 -> PAT_STORED */
        uint32_t id, count = 0, st;
        if (len < 3u) {
            m1_pat_stored(0xFFFFu, S_RANGE, 0);
            break;
        }
        id = (uint32_t)d[0] | (uint32_t)d[1] << 8;
        st = m1_pat_del(id, d[2], &count);
        m1_pat_stored(id, st, count);
        break;
    }
    case C_FACT_INFO: {                                      /* #915: -> FACT_INFO (factory.c m1_fact_info) */
        uint8_t p[32];                                      /* (factory.c FC_INFO_LEN: 26) */
        m1_reply(R_FACT_INFO, p, m1_fact_info(p));
        break;
    }
    case C_FACT_BEGIN:                                       /* #915: -> ACK (the region's header erased) */
        m1_ack(C_FACT_BEGIN, 0, m1_fact_begin(), 0);
        break;
    case C_FACT_WRITE:                                       /* #915: sector u8, offset u16, 1..256 bytes inside one page -> ACK
                                                              * (seq: the sector, aux: the page) */
        if (len < 4u)
            m1_ack(C_FACT_WRITE, 0, S_RANGE, 0);
        else
            m1_ack(C_FACT_WRITE, d[0], m1_fact_write(d[0], (uint32_t)d[1] | (uint32_t)d[2] << 8, d + 3, len - 3u),
                   ((uint32_t)d[1] | (uint32_t)d[2] << 8) >> 8);
        break;
    case C_FACT_SUM: {                                       /* #915: sector u8 -> FACT_SUM sector, ok u8, CRC-16 u16 */
        uint8_t p[4];
        uint32_t crc = 0;
        p[0] = len ? d[0] : 0xFFu;
        p[1] = (uint8_t)(len && !m1_fact_sum(d[0], &crc));
        p[2] = (uint8_t)crc;
        p[3] = (uint8_t)(crc >> 8);
        m1_reply(R_FACT_SUM, p, 4);
        break;
    }
    case C_FACT_READ:
        m1_cmd_fact_read(d, len);
        break;
    case C_FACT_COMMIT:                                      /* #915: the 64-byte header -> ACK */
        m1_ack(C_FACT_COMMIT, 0, len < 64u ? S_RANGE : m1_fact_commit(d), 0);
        break;
    case C_FONT:                                             /* #602: the font area (font_area.c), op u8 first (the enum above) */
        if (len >= 2u && d[0] == 3u) {                       /* SUM sector -> FONT_SUM sector, ok u8, CRC-16 u16 */
            uint8_t p[4];
            uint32_t crc = 0;
            p[0] = d[1];
            p[1] = (uint8_t)!m1_font_sum(d[1], &crc);
            p[2] = (uint8_t)crc;
            p[3] = (uint8_t)(crc >> 8);
            m1_reply(R_FONT_SUM, p, 4);
        } else if (len >= 1u && d[0] == 1u)
            m1_ack(C_FONT, 1, m1_font_begin(), 0);
        else if (len >= 5u && d[0] == 2u)                    /* WRITE sector u8, offset u16, the bytes */
            m1_ack(C_FONT, 2, m1_font_write(d[1], (uint32_t)d[2] | (uint32_t)d[3] << 8, d + 4, len - 4u), d[1]);
        else if (len >= 1u + 64u && d[0] == 4u)              /* COMMIT the header */
            m1_ack(C_FONT, 4, m1_font_commit(d + 1), 0);
        else
            m1_ack(C_FONT, len ? d[0] : 0u, S_RANGE, 0);
        break;
    case C_LIVE:                                             /* every 2 s while the editor's Live is on: no reply; [paused u8] (#200) */
        m1_live(len >= 1u ? d[0] : 0u);
        break;
    case C_SANDBOX: {                                        /* the editor's page in sandbox mode (sandbox_msg.h): no reply */
        static sb_page_t s;
        if (!sb_parse(d, len, &s))
            m1_sandbox(&s);
        break;
    }
    case C_TEST_KEY:                                         /* #291: id u8, down u8 -> ACK */
        m1_ack(C_TEST_KEY, len >= 1u ? d[0] : 0u, len >= 2u && !m1_test_key(d[0], d[1] != 0u) ? S_OK : S_RANGE, 0);
        break;
    case C_TEST_TURN:                                        /* #291: encoder u8, clicks i8 -> ACK */
        m1_ack(C_TEST_TURN, len >= 1u ? d[0] : 0u, len >= 2u && !m1_test_turn(d[0], (int8_t)d[1]) ? S_OK : S_RANGE, 0);
        break;
    case C_TEST_SCREEN: {                                    /* #291: SCREEN 0xFF (count, page, flags, buttons u16), then one SCREEN per text */
        uint8_t p[1u + 6u + 32u];
        uint32_t n, k, cnt;
        p[0] = 0xFF;
        n = m1_test_screen(0xFFu, p + 1);
        m1_reply_long(R_SCREEN, p, 1u + n);
        cnt = n ? p[1] : 0u;
        for (k = 0; k < cnt; k++) {
            p[0] = (uint8_t)k;
            n = m1_test_screen(k, p + 1);
            m1_reply_long(R_SCREEN, p, 1u + n);
        }
        break;
    }
    case C_TEST_PEAK: {                                      /* #291: -> PEAK peak u16, flags u8 (main.c m1_test_peak: bit 0 the
                                                              * engine runs, 1 muted, 2 MASTER down, 3 USB audio at the test
                                                              * mode's fixed level, #1170) */
        uint32_t v = m1_test_peak();
        uint8_t p[3];
        p[0] = (uint8_t)v;
        p[1] = (uint8_t)(v >> 8);
        p[2] = (uint8_t)(v >> 16);
        m1_reply(R_PEAK, p, 3);
        break;
    }
    case C_MUTE:                                             /* module u8, on u8, [rows 16 bytes, #1510]: not saved */
        if (len >= 2u) {
            eng_steps_mute(d[0], d[1] != 0u);
            if (len >= 18u) {
                uint32_t rows[4], i;
                for (i = 0; i < 4u; i++)
                    rows[i] = (uint32_t)d[2u + 4u * i] | (uint32_t)d[3u + 4u * i] << 8 | (uint32_t)d[4u + 4u * i] << 16 | (uint32_t)d[5u + 4u * i] << 24;
                eng_steps_row_mutes(d[0], rows);
            }
            m1_ui_changed();
        }
        break;
    case C_BYPASS:
        if (len >= 2u) {
            eng_set_bypass(d[0], d[1]);
            m1_patch_bypass(d[0], d[1]);
            m1_ui_changed();
        }
        break;
    default:
        m1_ack(f[3], 0, S_CMD, 0);
        break;
    }
    return 1;
}
