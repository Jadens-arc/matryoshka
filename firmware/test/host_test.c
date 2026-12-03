/* SPDX-License-Identifier: GPL-3.0-only
 * Copyright (C) 2026 morgulbrut */
/* Host test of the fixed-point engine against the TypeScript reference.
 *   host_test NAME.m1p NAME.ev NAME.f32 [NAME.par]
 * .par: what the editor's budget counts for the patch (patchbin.ts deviceBudget): parameter values, signal buffers, module
 * copies, modules, the order and Output tables' bytes, the scaled cables' bytes (#1475); eng_load must take as many.
 * .ev: lines "frame on NOTE VEL" / "frame off NOTE" (frame a multiple of 128, ascending), last line "end FRAMES"; "frame
 * pat N" / "frame song N" choose the patch's pattern / song (format 48); "frame fill 1|0" holds FILL or lets it go (#674);
 * "frame pbeg", "frame pmem M", "frame ppar M P Q16", "frame pend": a preset load (#1545, eng_preset_*).
 * .f32: float32 stereo interleaved reference output. Prints max and rms error (full scale = 1.0).
 * HOST_CORES=1|2 renders the split segments' lane 1 deferred or on a thread (lanes_host.h, #271).
 * HOST_TEST_ARENA=1 prints the arena's bytes left after the load ("arena_free N"). */
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "lanes_host.h"           /* the second core's double (#271): HOST_CORES, HOST_CHAOS, HOST_LOST */
#include "../src/engine.c"

static uint8_t *slurp(const char *path, long *n)
{
    FILE *f = fopen(path, "rb");
    uint8_t *b;
    if (!f) {
        perror(path);
        exit(2);
    }
    fseek(f, 0, SEEK_END);
    *n = ftell(f);
    fseek(f, 0, SEEK_SET);
    b = malloc((size_t)*n + 1);
    if (fread(b, 1, (size_t)*n, f) != (size_t)*n)
        exit(2);
    fclose(f);
    return b;
}

/* the stored samples beside the patch (samples.smp, golden.ts writes it, D-1612): for each, its number, its piece count,
 * then each piece as a 16-bit length (little-endian) and its record data; handed to eng_sample_set as the FM-1 does.
 * No file: no samples. */
static void load_samples(const char *patch_path)
{
    static uint8_t buf[1u << 20];
    const uint8_t *pieces[64];
    uint32_t lens[64];
    char path[1024];
    const char *slash = strrchr(patch_path, '/');
    size_t d = slash ? (size_t)(slash - patch_path + 1) : 0, n, at = 0;
    FILE *f;
    if (d + 12 >= sizeof path)
        return;
    memcpy(path, patch_path, d);
    strcpy(path + d, "samples.smp");
    if (!(f = fopen(path, "rb")))
        return;
    n = fread(buf, 1, sizeof buf, f);
    fclose(f);
    while (at + 2 <= n) {
        uint32_t num = buf[at], count = buf[at + 1], k;
        at += 2;
        for (k = 0; k < count && k < 64u && at + 2 <= n; k++) {
            lens[k] = (uint32_t)buf[at] | (uint32_t)buf[at + 1] << 8;
            pieces[k] = buf + at + 2;
            at += 2 + lens[k];
        }
        if (at > n || eng_sample_set(num, pieces, lens, count)) {
            fprintf(stderr, "%s: sample %u makes no whole sample\n", path, num);
            exit(2);
        }
    }
}

static int rc;
int main(int argc, char **argv)
{
    long np, nr, i;
    uint8_t *patch, *ref_raw;
    float *ref;
    int32_t *l, *r;
    FILE *ev;
    char kind[16];
    long frame, pos = 0, total = 0;
    unsigned note, vel, ch = 1;
    int arm;
    double maxe = 0, sum = 0, maxref = 0, refsum = 0;
    long bad = 0;
    long maxat = 0;
    if (argc < 4) {
        fprintf(stderr, "usage: host_test NAME.m1p NAME.ev NAME.f32\n");
        return 2;
    }
    patch = slurp(argv[1], &np);
    load_samples(argv[1]);
    ref_raw = slurp(argv[3], &nr);
    ref = (float *)ref_raw;
    if ((rc = eng_load(patch, (uint32_t)np)) != 0) {
        fprintf(stderr, "eng_load failed (%d)\n", rc);
        return 1;
    }
#ifdef ENG_ARENA
    if (getenv("HOST_TEST_ARENA"))           /* the arena's bytes left after the load, counted as on the FM-1 (1.27: a patch of */
        printf("arena_free %u\n", (unsigned)arena_free());   /* 128 modules or fewer keeps at least 1.26's) */
#endif
#if defined(ENG_PAR_WORDS) || defined(ENG_ARENA)   /* (tools/engine_exact.sh builds this file against an older engine too) */
    if (argc > 4) {
        FILE *pf = fopen(argv[4], "r");
        unsigned want = 0, bufs = 0, insts = 0, nodes = 0, tables = 0, scaled = 0;
        int n = pf ? fscanf(pf, "%u %u %u %u %u %u", &want, &bufs, &insts, &nodes, &tables, &scaled) : 0;
        if (n >= 1 && want != par_used) {
            printf("parameter values: eng_load took %u, the editor's budget counts %u\n", (unsigned)par_used, want);
            return 1;
        }
        if (n == 3 && (bufs != E.nbuf || insts != E.ninst)) {   /* (#649: the memory is counted from them) */
            printf("signal buffers / module copies: eng_load took %u / %u, the editor's budget counts %u / %u\n", (unsigned)E.nbuf, (unsigned)E.ninst, bufs, insts);
            return 1;
        }
#ifdef ENG_NODE_BYTES
        if (n >= 4 && (nodes != ar_nnode || nodes != E.nmod)) {   /* (#721: the modules come from the arena too) */
            printf("modules: eng_load took %u from the arena, the editor's budget counts %u\n", (unsigned)ar_nnode, nodes);
            return 1;
        }
#else
        (void)nodes;
#endif
#ifdef ENG_TABLE_BYTES_128
        if (n >= 5 && tables != ((E.nmod + E.nout + 3u) & ~3u)) {   /* (the order and Output tables come from the arena too) */
            printf("order and Output tables: eng_load took %u B from the arena, the editor's budget counts %u\n",
                   (unsigned)((E.nmod + E.nout + 3u) & ~3u), tables);
            return 1;
        }
#else
        (void)tables;
#endif
#ifdef SUM_SCL
        if (n >= 6) {                            /* (#1475: the scaled cables' triples and the scaled sums' words) */
            uint32_t s, b = 12u * E.nscab;
            for (s = 0; s < E.nsum; s++)
                if (E.sum[s].n & SUM_SCL)
                    b += 4u * (1u + (E.sum[s].n & ~SUM_SCL));
            if (b != scaled) {
                printf("scaled cables: eng_load took %u B from the arena, the editor's budget counts %u\n", (unsigned)b, scaled);
                return 1;
            }
        }
#else
        (void)scaled;
#endif
        if (pf)
            fclose(pf);
    }
#endif
    ev = fopen(argv[2], "r");
    if (!ev) {
        perror(argv[2]);
        return 2;
    }
    {   /* first pass: total length */
        long fr;
        while (fscanf(ev, "%ld %15s", &fr, kind) == 2) {
            if (!strcmp(kind, "end"))
                total = fr;
            else if (!strcmp(kind, "on"))
                fscanf(ev, "%u %u %u", &note, &vel, &ch);
            else if (!strcmp(kind, "off"))
                fscanf(ev, "%u %u", &note, &ch);
            else if (!strcmp(kind, "bon") || !strcmp(kind, "boff") || !strcmp(kind, "koff") || !strcmp(kind, "cbon") || !strcmp(kind, "cboff"))
                fscanf(ev, "%u", &note);
            else if (!strcmp(kind, "kon"))
                fscanf(ev, "%u %u", &note, &vel);
            else if (!strcmp(kind, "arm"))
                fscanf(ev, "%d", &arm);
            else if (!strcmp(kind, "arms")) {
                unsigned long long m;
                fscanf(ev, "%llu", &m);
            }
            else if (!strcmp(kind, "rec") || !strcmp(kind, "cc") || !strcmp(kind, "thon") || !strcmp(kind, "thoff") || !strcmp(kind, "mpress") || !strcmp(kind, "mtimbre") || !strcmp(kind, "polyat") || !strcmp(kind, "side") || !strcmp(kind, "rmon") || !strcmp(kind, "rmoff"))
                fscanf(ev, "%u %u", &note, &vel);
            else if (!strcmp(kind, "mbend")) {
                int b;
                fscanf(ev, "%u %d", &note, &b);
            }
            else if (!strcmp(kind, "pat") || !strcmp(kind, "song") || !strcmp(kind, "cin") || !strcmp(kind, "fill") || !strcmp(kind, "meter") || !strcmp(kind, "at") || !strcmp(kind, "mpe") || !strcmp(kind, "mrange") || !strcmp(kind, "vlev") || !strcmp(kind, "quant"))
                fscanf(ev, "%u", &note);
            else if (!strcmp(kind, "pmem"))
                fscanf(ev, "%u", &note);
            else if (!strcmp(kind, "ppar")) {
                int v;
                fscanf(ev, "%u %u %d", &note, &vel, &v);
            }
        }
        rewind(ev);
    }
    if (nr != total * 8) {
        fprintf(stderr, "reference has %ld bytes, expected %ld\n", nr, total * 8);
        return 2;
    }
    l = malloc((size_t)total * 4);
    r = malloc((size_t)total * 4);
    while (fscanf(ev, "%ld %15s", &frame, kind) == 2) {
        if (frame > pos) {
#ifdef ENG_COUNT_IN /* (the count-in's click: the analog output's, as engine.ts plays it, D-820; eng_click_mix keeps a
                     * few clicks a render: renders of a block, as the FM-1's, which split the frames as one render does) */
            for (; pos < frame; pos += frame - pos < 128 ? frame - pos : 128) {
                eng_render(l + pos, r + pos, (uint32_t)(frame - pos < 128 ? frame - pos : 128));
                eng_click_mix(l + pos, r + pos, (uint32_t)(frame - pos < 128 ? frame - pos : 128));
            }
#else
            eng_render(l + pos, r + pos, (uint32_t)(frame - pos));
#endif
            pos = frame;
        }
        if (!strcmp(kind, "on")) {
            fscanf(ev, "%u %u %u", &note, &vel, &ch);
            eng_note_on(note, (int32_t)(vel * 65536u / 127u), ch);
        } else if (!strcmp(kind, "off")) {
            fscanf(ev, "%u %u", &note, &ch);
            eng_note_off(note, ch);
        } else if (!strcmp(kind, "kon") || !strcmp(kind, "koff")) {   /* (#598) a note the Harmonizers take as a root */
            if (!strcmp(kind, "kon"))
                fscanf(ev, "%u %u", &note, &vel);
            else
                fscanf(ev, "%u", &note);
#ifdef ENG_HARM /* engine_exact.sh also builds this harness with older engine headers */
            eng_harm_zone(0);
#endif
            if (!strcmp(kind, "kon"))
                eng_note_on(note, (int32_t)(vel * 65536u / 127u), 1u);
            else
                eng_note_off(note, 1u);
#ifdef ENG_HARM
            eng_harm_zone(1);
#endif
        } else if (!strcmp(kind, "cbon") || !strcmp(kind, "cboff")) {   /* (#598) a chord button */
            fscanf(ev, "%u", &note);
#ifdef ENG_HARM
            eng_chord_button(note, !strcmp(kind, "cbon"));
#endif
        } else if (!strcmp(kind, "bon") || !strcmp(kind, "boff")) {
            fscanf(ev, "%u", &note);
            eng_buttons(!strcmp(kind, "bon") ? eng_buttons_get() | 1u << note : eng_buttons_get() & ~(1u << note));
        } else if (!strcmp(kind, "run") || !strcmp(kind, "stop")) {
            eng_transport(!strcmp(kind, "run"));
        } else if (!strcmp(kind, "once")) {      /* (#632) play once with its count-in */
#ifdef ENG_PLAY_ONCE /* engine_exact.sh also builds this harness with older engine headers */
            eng_play_once();
#endif
        } else if (!strcmp(kind, "cin")) {       /* (D-803) REC's count-in click: n bars */
            fscanf(ev, "%u", &note);
#ifdef ENG_COUNT_IN
            eng_count_in(eng_ticks(), note);
#endif
        } else if (!strcmp(kind, "meter")) {     /* (#1011) the global time signature: an index into METER_BAR */
            fscanf(ev, "%u", &note);
#ifdef ENG_METER
            eng_meter(note);
#endif
        } else if (!strcmp(kind, "vlev")) {      /* (D-1460) the global velocity to level: n % */
            fscanf(ev, "%u", &note);
#ifdef ENG_VEL_LEVEL
            eng_vel_level((int32_t)(note * 65536u / 100u));
#endif
        } else if (!strcmp(kind, "ext") || !strcmp(kind, "int")) {
            eng_clock_external(!strcmp(kind, "ext"));
        } else if (!strcmp(kind, "tick")) {
            eng_clock_tick();
        } else if (!strcmp(kind, "arm")) {      /* (#139) arming, live recording, the recorded notes into their tracks */
            fscanf(ev, "%d", &arm);
            eng_arm(arm);
        } else if (!strcmp(kind, "arms")) {     /* (#191) a set: a mask of module indices (0..63) */
            unsigned long long m;
            fscanf(ev, "%llu", &m);
#ifdef ENG_MSET_WORDS                           /* (#721: a set of up to 128; engine_exact.sh builds older engines too) */
            {
                eng_mset_t s = mset_none();
                s.w[0] = (uint32_t)m;
                s.w[1] = (uint32_t)(m >> 32);
                eng_arm_mask(s);
            }
#else
            eng_arm_mask((uint64_t)m);
#endif
        } else if (!strcmp(kind, "armx")) {     /* (#721, #1286) a set of two module indices, any of 0..253 (-1: none) */
            int a, b;
            fscanf(ev, "%d %d", &a, &b);
#ifdef ENG_MSET_WORDS
            {
                eng_mset_t s = mset_none();
                if (a >= 0)
                    s = mset_flip(s, (uint32_t)a);
                if (b >= 0 && b != a)
                    s = mset_flip(s, (uint32_t)b);
                eng_arm_mask(s);
            }
#endif
        } else if (!strcmp(kind, "mpe") || !strcmp(kind, "mrange")) {   /* (#1404) MPE: the lower zone's members; the member bend range */
            fscanf(ev, "%u", &note);
#ifdef ENG_MPE /* engine_exact.sh also builds this harness with older engine headers */
            if (!strcmp(kind, "mpe"))
                eng_mpe(note);
            else
                eng_mpe_range(note);
#endif
        } else if (!strcmp(kind, "mbend") || !strcmp(kind, "mpress") || !strcmp(kind, "mtimbre")) {   /* (#1404) a member channel's value */
            int v;
            fscanf(ev, "%u %d", &note, &v);
#ifdef ENG_MPE
            eng_mpe_expr(note, !strcmp(kind, "mbend") ? ENG_MPE_BEND : !strcmp(kind, "mpress") ? ENG_MPE_PRESS : ENG_MPE_TIMBRE, v);
#endif
        } else if (!strcmp(kind, "polyat")) {  /* (D-453) poly aftertouch: key `note`'s pressure 0..127 */
            fscanf(ev, "%u %u", &note, &vel);
#ifdef ENG_POLY_AT
            eng_poly_at(note, vel);
#endif
        } else if (!strcmp(kind, "side")) {    /* (D-1273) a MIDI message for the Compressors set to SIDE = MIDI: (channel - 1) x 256 + message, value */
            fscanf(ev, "%u %u", &note, &vel);
#ifdef ENG_SIDE_MIDI /* engine_exact.sh also builds this harness with older engine headers */
            eng_side_midi((note >> 8) + 1u, note & 255u, vel);
#endif
        } else if (!strcmp(kind, "at")) {      /* (#851) channel aftertouch, 0..127 */
            fscanf(ev, "%u", &note);
            eng_ctl(ENG_CTL_AT, (int32_t)(note * 65536u / 127u));
        } else if (!strcmp(kind, "cc")) {
            fscanf(ev, "%u %u", &note, &vel);
#ifdef FM1_O_BREATH /* engine_exact.sh also builds this harness with older engine headers */
            if (note == 1 || note == 2 || note == 64 || note == 65)
                eng_ctl(note == 1 ? ENG_CTL_MOD : note == 2 ? ENG_CTL_BREATH : note == 64 ? ENG_CTL_SUSTAIN : ENG_CTL_FOOT,
                        (int32_t)(vel * 65536u / 127u));
#endif
        } else if (!strcmp(kind, "rec")) {
            fscanf(ev, "%u %u", &note, &vel);
            eng_steps_rec(note, (int)vel);
        } else if (!strcmp(kind, "thon") || !strcmp(kind, "thoff")) {   /* (#368) a note into a track's keys in: module, note */
            fscanf(ev, "%u %u", &note, &vel);
#ifdef ENG_STEPS_THRU /* engine_exact.sh also builds this harness with older engine headers */
            eng_steps_thru(note, vel, !strcmp(kind, "thon") ? 100u : 0u);
#endif
        } else if (!strcmp(kind, "rmon") || !strcmp(kind, "rmoff")) {   /* (#1510) a drum row's note muted / unmuted: module, note */
            fscanf(ev, "%u %u", &note, &vel);
#ifdef ENG_ROW_MUTE /* engine_exact.sh also builds this harness with older engine headers */
            eng_steps_row_mute(note, vel, !strcmp(kind, "rmon"));
#endif
        } else if (!strcmp(kind, "pat") || !strcmp(kind, "song")) {   /* (format 48) the patch's pattern, the song */
            fscanf(ev, "%u", &note);
#ifdef ENG_PATTERNS /* engine_exact.sh also builds this harness with older engine headers */
            if (!strcmp(kind, "pat"))
                eng_pattern_set(note);
            else
                eng_song_set(note);
#endif
        } else if (!strcmp(kind, "fill")) {     /* (#674) FILL held (1) or let go (0) */
            fscanf(ev, "%u", &note);
#ifdef ENG_NOTE_COND /* engine_exact.sh also builds this harness with older engine headers */
            eng_fill((int)note);
#endif
        } else if (!strcmp(kind, "quant")) {    /* (D-843) QUANTIZE: ENG_QUANT_FULL, _HALF or _OFF */
            fscanf(ev, "%u", &note);
#ifdef ENG_REC_QUANT /* engine_exact.sh also builds this harness with older engine headers */
            eng_rec_quantize(note);
#endif
        } else if (!strcmp(kind, "pbeg") || !strcmp(kind, "pend") || !strcmp(kind, "pmem") || !strcmp(kind, "ppar")) {
            /* (#1545) a preset load: begin, a module of its instrument, a row (module, parameter, Q16 value), end */
            int v = 0;
            if (!strcmp(kind, "pmem"))
                fscanf(ev, "%u", &note);
            else if (!strcmp(kind, "ppar"))
                fscanf(ev, "%u %u %d", &note, &vel, &v);
#ifdef GL_BLOCKS /* engine_exact.sh also builds this harness with older engine headers */
            static uint32_t area[ENG_GLIDE_BYTES / 4u];   /* (main.c's bank_buf on the FM-1) */
            if (!strcmp(kind, "pbeg"))
                eng_preset_begin(area);
            else if (!strcmp(kind, "pend"))
                eng_preset_end();
            else if (!strcmp(kind, "pmem"))
                eng_preset_member(note);
            else
                eng_preset_param(note, vel, v);
#else
            (void)v;
#endif
        } else if (!strcmp(kind, "take")) {
            uint32_t m, w;
#ifdef ENG_REC_QUANT
            int32_t micro;
            while (eng_steps_took(&m, &w, &micro))
                eng_steps_overdub_at(m, w, micro);
#else
            while (eng_steps_take(&m, &w))
                eng_steps_overdub(m, w);
#endif
        }
    }
    for (i = 0; i < total; i++) {
        double a = l[i] / 65536.0 - ref[2 * i], b = r[i] / 65536.0 - ref[2 * i + 1];
        double e = fabs(a) > fabs(b) ? fabs(a) : fabs(b);
        if (e > maxe) {
            maxe = e;
            maxat = i;
        }
        sum += a * a + b * b;
        refsum += (double)ref[2 * i] * ref[2 * i] + (double)ref[2 * i + 1] * ref[2 * i + 1];
        if (e > 0.02)
            bad++;
        if (fabs(ref[2 * i]) > maxref)
            maxref = fabs(ref[2 * i]);
    }
    if (getenv("HOST_TEST_DUMP")) {          /* the C engine's output as float32 stereo, for inspection */
        FILE *d = fopen(getenv("HOST_TEST_DUMP"), "wb");
        for (i = 0; d && i < total; i++) {
            float s[2] = {(float)(l[i] / 65536.0), (float)(r[i] / 65536.0)};
            fwrite(s, 4, 2, d);
        }
        if (d)
            fclose(d);
    }
    printf("max_err %.6f at %ld  rms_err %.6f  rel_rms %.5f  bad %.4f%%  ref_peak %.4f\n", maxe, maxat, sqrt(sum / (2.0 * (double)total)),
           refsum > 0 ? sqrt(sum / refsum) : 0.0, 100.0 * (double)bad / (double)total, maxref);
    if (getenv("HOST_TEST_FLOOR")) {        /* #969 (tools/floor_test.sh): the last second, both sides. A floor: the C output
                                             * holds at or above -120 dBFS rms while the reference is 10 dB or more below it */
        long from = total > (long)ENG_SR ? total - (long)ENG_SR : 0;
        double cs = 0, rs = 0, cdb, rdb;
        for (i = from; i < total; i++) {
            double a = l[i] / 65536.0, b = r[i] / 65536.0;
            cs += a * a + b * b;
            rs += (double)ref[2 * i] * ref[2 * i] + (double)ref[2 * i + 1] * ref[2 * i + 1];
        }
        cdb = cs > 0 ? 10 * log10(cs / (2.0 * (double)(total - from))) : -999;
        rdb = rs > 0 ? 10 * log10(rs / (2.0 * (double)(total - from))) : -999;
        printf("tail: C %.1f dBFS, reference %.1f dBFS: %s\n", cdb, rdb, cdb >= -120 && cdb - rdb >= 10 ? "FLOOR" : "clear");
        if (cdb >= -120 && cdb - rdb >= 10)
            return 3;
    }
    return 0;
}
