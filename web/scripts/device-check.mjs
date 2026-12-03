// SPDX-License-Identifier: GPL-3.0-only
// The owner's device check of release 1.10 as scenarios: every step of it that needs no ears, no hands and no power switch,
// run by scripts/emu-scenarios.mjs after its own scenarios, on the emulator (npm run emu:scenarios) and on the test rig
// (npm run device:scenarios). What stays with the owner: the analog output by ear (OUTPUT in headphones, MONO L into a
// recorder), playing Io 4 / Hera 4 / Cassia 1 by hand to judge their feel, and every step across a power cycle.
//
// Each scenario names the check's section and steps it covers ("1.1" = section 1, step 1 of the 40-step page). The test
// patches are built in check-fixtures.mjs and kept in the editor's Your patches, as the owner keeps them. What the FM-1
// plays is read three ways: TEST_PEAK (the loudest sample, before MASTER), the screen's texts (TEST_SCREEN), and a
// recording (audio-capture.mjs): the emulator's I2S output, or on the rig its USB audio recorded on this Mac. USB audio is
// taken before GLO > SYSTEM > OUTPUT's mix (firmware/src/audio.c), so OUTPUT's MONO and MONO L are measured on the
// emulator only; on the rig those checks are skipped, not failed, and the owner hears them.
import { correlation, dropouts, hz, onset, peakOf, rmsOf, toneLevel, toneProfile } from './audio-capture.mjs';
import { FIXTURES, NOTE, oldPatch } from './check-fixtures.mjs';

/** the scenarios' names, in the order they run (scripts/emu-scenarios.mjs lists them for --only and --list) */
export const CHECK_SCENARIOS = ['checkOutput', 'checkVerona', 'checkRowDrone', 'checkLiveDrone', 'checkDelays', 'checkStore',
  'checkOldPattern', 'checkTeach', 'checkDualCore', 'check35mmOut', 'checkFlashWrite'];

/** `h`: what emu-scenarios.mjs's scenarios use (the target, the editor's page, the checks) */
export function checkScenarios(h) {
  const { emu, T, open, patchJson, openSynced, check, loudCheck, skip, until, trackNotes, notesUntil, fmt, noteAt, shot, B, BLACK, WHITE, ENC,
    C4, QUIET, LOUD, REAL } = h;
  const page = () => h.page;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const db = (x) => (x > 0 ? (20 * Math.log10(x)).toFixed(1) : '-inf');
  const r2 = (x) => +x.toFixed(2);
  /** -60 dB: the least a recorded sound must have (the rig's USB audio comes after MASTER, so the checks compare levels
   *  within a recording rather than against fixed ones) */
  const FLOOR = 1e-3;
  const top2 = (a) => Math.max(peakOf(a.l), peakOf(a.r));

  /** a test patch kept in Your patches and opened from the Open picker, synced to the FM-1 */
  async function fixture(make) {
    const p = make();
    if (!(await page().evaluate((j) => window.__m1test.save(j), JSON.stringify(p)))) return null;
    return (await openSynced(p.name)) ? p : null;
  }
  /** a factory patch opened and synced (openSynced), checked with what the editor's link said when it was not */
  async function opens(name, label) {
    const ok = await openSynced(name);
    const x = await T();
    await check(label, ok, ok ? '' : `editor: ${x.status}, chip ${x.chip}, sandbox ${x.sandbox}, loads ${x.loads}/${x.uploadedLoad}; FM-1: ${(await emu.texts()).slice(0, 4).join(' | ')}`);
    return ok;
  }
  /** the editor's copy of a track's notes, by the track's name */
  const notesOf = async (name = 'PATTERN') => JSON.parse(await patchJson()).modules.find((m) => m.type === 'steps' && m.name === name)?.notes ?? [];
  /** a module's parameters in the editor, by its name */
  const paramsOf = async (name) => JSON.parse(await patchJson()).modules.find((m) => m.name === name)?.params ?? {};

  /** #1170: on the rig, USB audio at a fixed level (MASTER's default, as TEST_PEAK reads) whatever the knob, or (`on`
   *  false) back at MASTER's. DIAG page 100 is taken only in the device test mode, so a turn of no clicks starts it first
   *  (it changes nothing else); page 101 ends it, as does the test mode's end 10 s after the last key or turn. A firmware
   *  before it answers with no bytes: its recordings follow the knob, and recorded's "MASTER is low" guard stays */
  let fixedSaid = false;
  async function usbFixed(on) {
    if (!REAL) return;
    if (on) await emu.turn(ENC.k1, 0);
    const d = await emu.diag(on ? 100 : 101).catch(() => []);
    if (on && !fixedSaid) {
      fixedSaid = true;
      console.log(d[0] === 1 ? '  note: USB audio at a fixed level for each recording (#1170): where MASTER is does not matter'
        : `  note: no fixed USB level (${d.length ? 'refused: not in the device test mode' : 'a firmware before #1170'}): the recordings follow MASTER`);
    }
  }
  /** what the FM-1 played while `during` ran: { rate, l, r } or { why } (no recording on this target, or one that cannot
   *  prove anything: D-140). The rig's USB audio is held at a fixed level while it records (usbFixed); a firmware without
   *  that has it after MASTER, TEST_PEAK before it (as at its default): with the knob far down the recording is more than
   *  26 dB under what TEST_PEAK heard, below the USB audio's own noise, and is not used */
  async function recorded(name, during) {
    await usbFixed(true);
    try {
      const m = await emu.mark();
      const r = await emu.record(name);
      if (r.why) {
        await during();
        await streams(r);
        return { why: r.why };
      }
      try {
        await during();
      } catch (e) {
        await r.stop().catch(() => {});
        throw e;
      }
      const a = await r.stop();
      await streams(a);
      if (a.why) return a;
      const p = await emu.peak(m), got = top2(a) * 32768;
      if (REAL && p > LOUD && got < p / 20)
        return { why: `MASTER is low: the USB audio's loudest is ${db(got / p)} dB under TEST_PEAK's (at MASTER's default), too far into its noise (D-140)` };
      return a;
    } finally {
      await usbFixed(false);
    }
  }
  /** the rig's USB audio is a shipped feature: a stream the FM-1 opened and then stopped feeding (or never fed) is a failure,
   *  with its USB audio counters (DIAG 125: on, starts, packets, frames, rate sets, bus resets, lowest fill, USB frame; 126:
   *  underruns, overruns, missed, stalls, rate nudges up / down, fill low / high), and the checks that needed the recording
   *  are skipped (D-140). The first recording that flows passes it once; no recorder or no single FM-1 input stays a skip */
  let flowed = false;
  async function streams(a) {
    if (!REAL) return;
    if (a.stalled) {
      const c = `DIAG 125 ${JSON.stringify(await emu.diagWords(125).catch(() => null))}, 126 ${JSON.stringify(await emu.diagWords(126).catch(() => null))}`;
      await check('USB audio streams: the FM-1 feeds the stream the Mac opened', false, `${a.why}; ${c}`);
    } else if (a.flow && !flowed) {
      flowed = true;
      await check('USB audio streams: the FM-1 feeds the stream the Mac opened', true, a.flow);
    }
  }
  /** a check that needs a recording: skipped (with the reason) when the target has none */
  async function heard(name, a, ok, detail) {
    if (a.why) return skip(name, a.why);
    return check(name, ok, detail);
  }

  /** GLO's menu is up: its tab strip shows (MIDI PANEL SYSTEM EQ INFO GUIDE; the INFO tab has no MENU header) */
  const inMenu = async () => { const t = await emu.texts(); return t.includes('PANEL') && t.includes('GUIDE'); };
  /** GLO's menu on the tab whose rows show `row` (ALGO steps the tabs and their pages: MIDI 1/4, MIDI 2/4, MIDI 3/4,
   * MIDI 4/4, PANEL 1/2, PANEL 2/2, SYSTEM 1/2, SYSTEM 2/2, EQ, INFO, GUIDE; D-923, D-939) */
  async function menuTab(row) {
    if (!(await inMenu())) {
      await emu.tap(B.glo);
      await emu.waitFor(inMenu, 3000);
    }
    for (let i = 0; i < 10 && !(await emu.text(row)); i++) {
      await emu.turn(ENC.algo, 1);
      await emu.elapse(300);
    }
    return emu.text(row);
  }
  async function menuClose() {
    if (await inMenu()) {
      await emu.tap(B.glo);
      await emu.waitFor(async () => !(await inMenu()), 3000);
    }
  }
  /** the OUTPUT row's value on GLO > SYSTEM */
  const outputIs = async () => (await emu.texts()).find((t) => ['STEREO', 'MONO', 'MONO L'].includes(t));
  /** K4 on GLO > SYSTEM (the OUTPUT row) by `clicks`, then the row's value */
  async function output(clicks) {
    await emu.turn(ENC.k4, clicks);
    await emu.elapse(400);
    return outputIs();
  }
  /** OUTPUT back to STEREO and the menu closed, whatever a check left (the setting is not saved: SAVE is never pressed) */
  async function stereoAgain() {
    if (!(await menuTab('OUTPUT'))) return;
    for (let i = 0; i < 3 && (await outputIs()) !== 'STEREO'; i++) await output(-1);
    await menuClose();
  }

  /** the peaks of a list of [ms, peak] windows */
  const prof = (w) => w.map((x) => x[1]).join(',');

  /** HOME held + PRESET: `clicks` patches on (the FM-1's bank, with Live off; with Live on the editor's patch stays) */
  async function presetPatch(clicks) {
    await emu.key(B.home, true);
    await emu.elapse(150);
    await emu.turn(ENC.preset, clicks);
    await emu.elapse(150);
    await emu.key(B.home, false);
    await emu.elapse(400);
  }
  /** HOME held + PRESET a click at a time until the patch named `name` plays (its name in the top bar), at most 64; with
   *  `slot`, until the FM-1 says it plays that slot (SLOT_NOW), since a bank may hold another patch of that name. A click
   *  steps one used slot (main.c preset_step). With `slot`, the clicks go the shorter way round the bank, and a click
   *  that the FM-1 says landed on another slot moves on at once: only the slot sought waits for its name */
  async function presetTo(name, slot = -1) {
    let dir = 1;
    if (slot >= 0) {
      const used = (await page().evaluate(() => window.__m1test.slots())).flatMap((s, i) => (s.used ? [i] : []));
      const a = used.indexOf((await T()).slot), b = used.indexOf(slot), n = used.length;
      if (a >= 0 && b >= 0 && (a - b + n) % n < (b - a + n) % n) dir = -1;
    }
    for (let i = 0; i < 65; i++) {
      const was = (await T()).slot;
      await presetPatch(dir);
      const now = slot < 0 ? null : await until(async () => { const s = (await T()).slot; return s !== was ? { s } : null; }, 1000);
      if (now?.s !== undefined && now.s !== slot) continue;
      if (await emu.waitFor(async () => (await emu.texts()).some((t) => t.includes(name)), 600)
        && (slot < 0 || (await until(async () => (await T()).slot === slot, 1000)))) return true;
    }
    return false;
  }
  /** Live sync on or off (FM-1 & MIDI's sync line, as the owner turns it off: Stop syncing) */
  async function live(on) {
    if ((await T()).live === on) return true;
    await page().evaluate(() => document.getElementById('dev-sync-btn')?.click());
    if (on && (await until(async () => (await T()).syncAsk, 1500))) await page().click('#sync-ask button[value="sync"]');
    return !!(await until(async () => (await T()).live === on && (!on || (await T()).chip === 'synced'), 6000));
  }
  /** the bank's first empty slot (0-based), -1 when every slot is used */
  const firstEmpty = async () => (await page().evaluate(() => window.__m1test.slots())).findIndex((s) => !s.used);
  /** Use this checkout's editor fixture bytes: a bank may contain an edited patch with the same name. */
  const storeFixture = (slot, name) => page().evaluate(async ([n, key]) => {
    const { PRESETS } = await import('/src/presets.ts');
    const { encodePatch } = await import('/src/patchbin.ts');
    const patch = PRESETS[key]();
    await window.__m1test.storeBin(n, patch.name, Array.from(encodePatch(patch)));
  }, [slot, name]);

  /** a drone heard holding: the level of `note`'s pitch in 200 ms windows of a recording (Goertzel; 200 ms tell it from a
   *  note two semitones away), from the first window at 80 % of its loudest: the lowest of the rest and the biggest rise
   *  from one window to the next (a new attack) */
  function droneHeld(a, note) {
    const ch = rmsOf(a.l) >= rmsOf(a.r) ? a.l : a.r;
    const p = toneProfile(ch, a.rate, hz(note), 200);
    const top = Math.max(0, ...p), from = p.findIndex((x) => x >= 0.8 * top);
    const rest = p.slice(from);
    const low = rest.length ? Math.min(...rest) : 0;
    const rise = Math.max(1, ...rest.slice(1).map((x, i) => x / Math.max(1e-9, rest[i])));
    return { top, low, kept: top ? r2(low / top) : 0, rise: r2(rise), windows: p.map((x) => +(x * 1000).toFixed(1)).join(',') };
  }

  return {
    // ---- 1. OUTPUT: STEREO, MONO, MONO L (D-918, D-919), steps 1.1..1.5
    // ---- 3.5MM OUT (#631, D-925): the speaker and the jack off, USB audio at MASTER's level. By the row (K2 on GLO > SYSTEM 2/2) and by
    // HOME + OCT- + OCT+ held 2 s; the footer's mark (SCREEN reads it as 3.5MM OFF). The emulator's recording is its I2S
    // output (the analog side): OFF must be silent there. The rig's recording is its USB audio: OFF must leave it as it
    // was, and the speaker is the owner's ears. The setting ends as the scenario found it (nothing here SAVEs it)
    async check35mmOut() {
      const K2 = ENC.k2;
      /** the row's value: ON or OFF, beside its name */
      const valueOf = async () => {
        const t = (await emu.screen()).texts;
        const y = t.find((x) => x.s === '3.5MM OUT')?.y;
        return t.find((x) => Math.abs(x.y - (y ?? -99)) <= 14 && /^(ON|OFF)$/.test(x.s))?.s;
      };
      const setTo = async (want) => {
        for (let i = 0; i < 2 && (await valueOf()) !== want; i++) {
          await emu.turn(K2, want === 'ON' ? 1 : -1);
          await emu.elapse(300);
        }
        return valueOf();
      };
      /** HOME, OCT- and OCT+ down together for 2.3 s; `during` runs while they are still held (the top bar's message) */
      const hold3 = async (during) => {
        for (const b of [B.home, B.octDown, B.octUp]) await emu.key(b, true);
        await emu.elapse(2300);
        const r = await during();
        for (const b of [B.octUp, B.octDown, B.home]) await emu.key(b, false);
        await emu.elapse(400);
        return r;
      };
      /** the footer's mark: an icon, so it is read from SCREEN's texts (`3.5MM OFF`), not the emulator's pixels */
      const mark = async () => (await emu.texts()).includes('3.5MM OFF');
      const held = (tag) => recorded(`out-35mm-${tag}`, async () => { await emu.key(C4, true); await emu.elapse(700); await emu.key(C4, false); await emu.elapse(200); });
      const level = (a) => (a.why ? 0 : rmsOf(a.l) + rmsOf(a.r));
      let was;
      try {
        await check('3.5mm out: T110 MONO L R opens, synced', !!(await fixture(FIXTURES.monoLR)));
        await check('3.5mm out: GLO > SYSTEM 2/2, its second row 3.5MM OUT reads ON or OFF', !!(await menuTab('3.5MM OUT')) && !!(was = await valueOf()), `${was}`);
        await check('3.5mm out: K2 right: ON, no mark', (await setTo('ON')) === 'ON' && !(await mark()), `${await valueOf()}`);
        await menuClose();
        const on = await held('on');
        await menuTab('3.5MM OUT');
        await check('3.5mm out: K2 left: OFF, the footer\'s mark (3.5MM OFF)', (await setTo('OFF')) === 'OFF' && (await mark()), `${await valueOf()}`);
        await menuClose();
        await check('3.5mm out: the mark on the device page too', await mark());
        const off = await held('off');
        // (USB audio: tools/audio_out_test.sh proves bit for bit that 3.5MM OUT leaves it as it was; the rig no longer runs
        // this scenario, D-1151)
        await heard('3.5mm out: ON: the analog output (the I2S) plays', on, level(on) > FLOOR, `${db(level(on))} dB`);
        await heard('3.5mm out: OFF: the analog output is silent', off, top2(off) === 0, `peak ${db(top2(off))} dB`);
        const p0 = (await emu.screen()).page, octOf = async () => (await emu.texts()).find((t) => /OCT/.test(t)), oct0 = await octOf();
        const toastOn = await hold3(async () => (await emu.text('3.5MM OUT ON')) && !(await mark()));
        await check('3.5mm out: HOME + OCT- + OCT+ held 2 s: ON, the top bar says 3.5MM OUT ON, the mark goes', toastOn);
        await check('3.5mm out: let go: no controls sheet, HOME went nowhere, the octave as it was', !(await emu.text('EVERYWHERE')) && (await emu.screen()).page === p0
          && (await octOf()) === oct0, `page ${(await emu.screen()).page}, ${await octOf()} (was ${oct0})`);
        const back = await held('combo-on');
        await heard('3.5mm out: ON by the hold: the analog output plays again', back, level(back) > FLOOR, `${db(level(back))} dB`);
        const toastOff = await hold3(async () => (await emu.text('3.5MM OUT OFF')) && (await mark()));
        await check('3.5mm out: held 2 s again: OFF, the top bar says 3.5MM OUT OFF, the mark shows', toastOff);
        await emu.waitFor(async () => !(await emu.text('3.5MM OUT OFF')), 3000);   // (the message gone: menuTab looks for the row's name)
        await menuTab('3.5MM OUT');
        await check('3.5mm out: the row reads OFF', (await valueOf()) === 'OFF', `${await valueOf()}`);
        await menuClose();
      } finally {
        const want = was ?? 'ON';
        if (await menuTab('3.5MM OUT')) await setTo(want);
        await check(`3.5mm out: as the scenario found it (${want})`, (await valueOf()) === want, `${await valueOf()}`);
        await menuClose();
      }
    },
    async checkOutput() {
      try {
        await check('1.1 output: T110 MONO L R opens, synced', !!(await fixture(FIXTURES.monoLR)));
        await check('1.1 output: GLO > SYSTEM, its fourth row OUTPUT reads STEREO', (await menuTab('OUTPUT')) && (await outputIs()) === 'STEREO', `${await outputIs()}`);
        /** a key held 700 ms: the recording, and the saw's fundamental (C4) and the sine's (C5) on each side */
        const held = async (tag) => {
          const a = await recorded(`output-${tag}`, async () => { await emu.key(C4, true); await emu.elapse(700); await emu.key(C4, false); await emu.elapse(200); });
          if (a.why) return { a };
          const n = Math.round(a.rate * 0.4), at = Math.max(0, onset(a, 0.2 * top2(a))) + Math.round(a.rate * 0.15);
          const lv = (x, f) => (at + n <= x.length ? toneLevel(x, a.rate, f, at, n) : 0);
          const f0 = hz(60), f1 = hz(72);
          return { a, l0: lv(a.l, f0), l1: lv(a.l, f1), r0: lv(a.r, f0), r1: lv(a.r, f1), lr: rmsOf(a.l), rr: rmsOf(a.r), corr: correlation(a.l, a.r) };
        };
        const say = (x) => (x.a.why ? x.a.why : `left C4 ${db(x.l0)} dB C5 ${db(x.l1)} dB, right C4 ${db(x.r0)} dB C5 ${db(x.r1)} dB, correlation ${r2(x.corr)}`);
        const st = await held('stereo');
        await heard('1.1 output: STEREO, a key held: the saw on the left, the sine an octave up on the right (both sides sound)', st.a,
          st.l0 > FLOOR && st.r1 > 0.1 * st.l0 && st.r0 < 0.1 * st.l0, say(st));
        await check('1.2 output: K4 right: MONO', (await output(1)) === 'MONO', `${await outputIs()}`);
        // (on the rig the MONO and MONO L checks are skipped, D-140: no recording, so no USB audio stream is opened for them)
        const mo = REAL ? null : await held('mono');
        if (REAL) await skip('1.2 output: MONO, both sounds on both sides, each a bit quieter', 'the rig\'s USB audio is taken before OUTPUT\'s mix (audio.c): the emulator\'s I2S proves it, the owner hears it');
        else await heard('1.2 output: MONO, both sounds on both sides, each a bit quieter (the I2S output)', mo.a,
          mo.corr > 0.999 && mo.l0 > 0.3 * st.l0 && mo.l0 < 0.7 * st.l0 && mo.l1 > 0.3 * st.r1 && mo.r0 > 0.3 * st.l0, say(mo));
        await check('1.3 output: K4 right: MONO L', (await output(1)) === 'MONO L', `${await outputIs()}`);
        const ml = REAL ? null : await held('mono-l');
        if (REAL) await skip('1.3 output: MONO L, both sounds on the left, the right silent', 'the rig\'s USB audio is taken before OUTPUT\'s mix (audio.c): the emulator\'s I2S proves it, the owner hears it');
        else await heard('1.3 output: MONO L, both sounds on the left, the right silent (the I2S output)', ml.a,
          ml.l0 > 0.3 * st.l0 && ml.l1 > 0.3 * st.r1 && ml.rr < 1e-4, `${say(ml)}, right RMS ${db(ml.rr)} dB`);
        await check('1.3 output: K4 right again: stays MONO L (the end)', (await output(1)) === 'MONO L', `${await outputIs()}`);
        await check('1.4 output: K4 left twice: STEREO', (await output(-1)) === 'MONO' && (await output(-1)) === 'STEREO', `${await outputIs()}`);
        await menuClose();
        // Meridian 8 with the transport running: each side's level in 50 ms windows where it plays
        await check('1.4 output: Meridian 8 opens, synced', await openSynced('Meridian 8'));
        const kit = async (tag) => {
          await emu.tap(B.play);
          await emu.elapse(300);
          const a = await recorded(`output-meridian-${tag}`, () => emu.elapse(2400));
          await emu.tap(B.play);
          await emu.elapse(500);
          return a;
        };
        const balance = (a) => {
          const n = Math.round(a.rate * 0.05), w = [], loud = [];
          for (let i = 0; i + n <= a.l.length; i += n) w.push([rmsOf(a.l, i, i + n), rmsOf(a.r, i, i + n)]);
          const most = Math.max(0, ...w.map(([l, r]) => Math.max(l, r)));
          for (const [l, r] of w) if (Math.max(l, r) > Math.max(FLOOR, most / 10)) loud.push(Math.abs(20 * Math.log10(Math.max(l, 1e-9) / Math.max(r, 1e-9))));
          return { windows: loud.length, even: loud.length ? loud.filter((x) => x <= 3).length / loud.length : 0, worst: r2(Math.max(0, ...loud)) };
        };
        const ks = await kit('stereo');
        const bs = ks.why ? null : balance(ks);
        await heard('1.4 output: STEREO, Meridian 8 sits in both ears (in nine of ten loud 50 ms windows the sides within 3 dB)', ks,
          !!bs && bs.windows >= 10 && bs.even >= 0.9, bs ? `${bs.windows} loud windows, ${Math.round(bs.even * 100)} % within 3 dB, worst ${bs.worst} dB` : '');
        await check('1.5 output: GLO > SYSTEM, K4 right: MONO', (await menuTab('OUTPUT')) && (await output(1)) === 'MONO', `${await outputIs()}`);
        await menuClose();
        const km = REAL ? null : await kit('mono');
        if (REAL) await skip('1.5 output: MONO, Meridian 8 as loud as in STEREO', 'the rig\'s USB audio is taken before OUTPUT\'s mix (audio.c): the emulator\'s I2S proves it');
        else {
          const s = ks.why ? 0 : (rmsOf(ks.l) + rmsOf(ks.r)) / 2, m = km.why ? 0 : rmsOf(km.l);
          await heard('1.5 output: MONO, Meridian 8 as loud as in STEREO (RMS within 1.5 dB; it was 6 dB lower)', km,
            s > 0.005 && Math.abs(20 * Math.log10(m / s)) <= 1.5, `STEREO ${db(s)} dB a side, MONO ${db(m)} dB`);
        }
        await check('1.5 output: K4 left: STEREO', (await menuTab('OUTPUT')) && (await output(-1)) === 'STEREO', `${await outputIs()}`);
      } finally {
        await stereoAgain();
      }
    },

    // ---- 2. Verona Drum 1 (D-862, D-864, D-866, D-863), steps 2.1, 2.2, 2.5 (the hi-hats, 2.3 and 2.4: smoke's verona_hats)
    async checkVerona() {
      await check('2.1 verona: Verona Drum 1 opens, synced', await openSynced('Verona Drum 1'));
      let found = await emu.shows('VERONA DRUM1');
      for (let i = 0; i < 8 && !found; i++) {
        await emu.turn(ENC.select, 1);
        found = await emu.waitShows('VERONA DRUM1', 600);
      }
      await check('2.1 verona: SELECT to its device: the header reads VERONA DRUM1 (12 characters)', found, (await emu.texts()).slice(0, 4).join(' | '));
      const m = await emu.mark();
      await emu.key(WHITE[4], true);
      await emu.elapse(300);
      const said = await emu.waitText('DRUMS: BLACK KEYS 1-10', 1500);
      await emu.key(WHITE[4], false);
      const p = await emu.peak(m);
      await check('2.2 verona: a white key on its device page: nothing plays, the bar says DRUMS: BLACK KEYS 1-10', said && p < QUIET, `peak ${p}`);
      await emu.elapse(1600);
      // 2.5: the XL. Over the FM-1's budget it goes to sandbox mode and the browser plays it from the FM-1's keys (the level
      // of the editor's own output); since 1.15's headroom (#868) it fits, and the FM-1 plays it (the emulator's output)
      await page().evaluate(() => window.__m1test.level());
      const loads0 = (await T()).loads;
      await open('Verona Drum 1 XL');
      const where = await until(async () => {
        const x = await T();
        return x.sandbox ? 'sandbox' : x.loads > loads0 && x.uploadedLoad === x.loads && x.chip === 'synced' ? 'fm1' : null;
      }, 6000);
      if (where === 'fm1') {
        await check('2.5 verona: Verona Drum 1 XL fits the FM-1 and is synced (not sandbox mode)', await emu.waitOwnPage(6000));
        const rows = [];
        for (const k of BLACK) rows.push(await emu.notePeak(k, 250));
        const whites = [];
        for (const k of [WHITE[0], WHITE[4], WHITE[8]]) whites.push(await emu.notePeak(k, 250));
        await check('2.5 verona: black keys 1..8 each play on the FM-1 (KICK .. CLAP by ear is the owner\'s)', rows.every((x) => x > QUIET), rows.join(' '));
        await check('2.5 verona: the white keys play nothing', whites.every((x) => x < QUIET), whites.join(' '));
        // black key 6 (HI HAT 1) held and 7 (HI HAT 2) pressed: 7's hit is not lost (D-866): its peak at least 70 % of 7 alone
        const hit7 = async (held) => {
          if (held) await emu.key(held, true);
          await emu.elapse(100);
          const m = await emu.mark();
          await emu.key(BLACK[6], true);
          await emu.elapse(150);
          await emu.key(BLACK[6], false);
          await emu.elapse(150);
          const p = await emu.peak(m);
          if (held) await emu.key(held, false);
          await emu.elapse(400);
          return p;
        };
        const seven = await hit7(0), both = await hit7(BLACK[5]);
        await check('2.5 verona: black key 6 held and 7 pressed: both hats play (7\'s hit is not lost: at least 70 % of the peak of 7 alone)',
          rows[5] > QUIET && seven > QUIET && both >= 0.7 * seven, `6 alone peak ${rows[5]}; 7 alone ${seven}, 6 held + 7 ${both}`);
        await shot('check-verona-xl');
        return;
      }
      await check('2.5 verona: Verona Drum 1 XL: the FM-1 goes to sandbox mode', where === 'sandbox' && (await emu.waitSandboxPage(6000)));
      await emu.elapse(1500);
      const level = () => page().evaluate(() => window.__m1test.level());
      /** the browser's output while key `k` is held 150 ms and 250 ms after ({ peak, energy }); the wall clock, the browser's
       *  own (the key reaches it over MIDI) */
      const browserHit = async (k) => {
        await level();
        await emu.key(k, true);
        await sleep(150);
        await emu.key(k, false);
        await sleep(400);
        return (await level()) ?? { peak: -1, energy: 0 };
      };
      const rows = [];
      for (const k of BLACK) rows.push(await browserHit(k));
      const whites = [];
      for (const k of [WHITE[0], WHITE[4], WHITE[8]]) whites.push(await browserHit(k));
      await check('2.5 verona: black keys 1..8 each play (the browser\'s output; KICK .. CLAP by ear is the owner\'s)', rows.every((x) => x.peak > 0.02), rows.map((x) => x.peak.toFixed(3)).join(' '));
      await check('2.5 verona: the white keys play nothing', whites.every((x) => x.peak >= 0 && x.peak < 0.005), whites.map((x) => x.peak.toFixed(4)).join(' '));
      // black key 6 (HI HAT 1) held and 7 (HI HAT 2) pressed: both play (D-866: each row's Pulse makes a new edge, so 7's hit
      // is not lost while 6 is down): the 300 ms from 7's press hold about the energy of 7 alone
      const window300 = async (first, second) => {
        if (first) await emu.key(first, true);
        await sleep(100);
        await level();
        await emu.key(second, true);
        await sleep(150);
        await emu.key(second, false);
        await sleep(150);
        const v = (await level()) ?? { peak: -1, energy: 0 };
        if (first) await emu.key(first, false);
        await sleep(400);
        return v.energy;
      };
      const seven = await window300(0, BLACK[6]), both = await window300(BLACK[5], BLACK[6]);
      await check('2.5 verona: black key 6 held and 7 pressed: both hats play (7\'s hit is not lost: at least 70 % of the energy of 7 alone)',
        rows[5].peak > 0.02 && seven > 0 && both >= 0.7 * seven, `6 alone peak ${rows[5].peak.toFixed(3)}; energy of 7 alone ${seven.toFixed(2)}, 6 held + 7 ${both.toFixed(2)}`);
      await shot('check-verona-xl');
    },

    // ---- 3. piano-roll playing leaves grid notes alone (D-823). Drum row drones are covered by rowDrone.
    async checkRowDrone() {
      await check('3.1 piano keys: T110 DRONE opens, synced', !!(await fixture(FIXTURES.drone)));
      await emu.tap(B.seq, 120);
      await check('3.1 piano keys: SEQ opens the piano roll', await emu.waitText('ALGO track', 3000));
      const before = await trackNotes();
      for (const key of [BLACK[4], WHITE[4]]) {
        const peak = await emu.notePeak(key, 300);
        await loudCheck('3.2 piano keys: a key sounds without editing the pattern', peak, peak > LOUD, `key ${key}, peak ${peak}`);
      }
      for (const [held, tapped] of [[B.lfo, B.fx], [B.fx, B.lfo]]) {
        await emu.key(held, true);
        await emu.elapse(150);
        await emu.tap(tapped);
        await emu.key(held, false);
        await emu.elapse(300);
        const ns = await trackNotes();
        await check('3.3 piano keys: LFO + FX in either order leaves the pattern unchanged',
          JSON.stringify(ns) === JSON.stringify(before), fmt(ns));
      }
      await emu.snap('check-piano-no-row-drone');
      await emu.tap(B.seq, 120);
      await emu.waitOwnPage(3000);
    },

    // ---- 3. the live take's drone (D-819, #582), steps 3.5..3.7
    async checkLiveDrone() {
      await check('3.5 live drone: T111 LIVE DRONE opens, synced', !!(await fixture(FIXTURES.liveDrone)));
      await emu.tap(B.seq, 120);
      await emu.waitText('ALGO track', 3000);
      await emu.tap(B.rec);
      await check('3.5 live drone: REC, stopped: step record, the bar starts with STEP 1/16',
        await emu.waitText('STEP 1/16', 3000), (await emu.texts()).join(' | '));
      await emu.key(B.fx, true);
      await emu.elapse(150);
      await emu.tap(B.lfo);
      const step2 = await emu.waitText('STEP 2/16', 1500), drone = await emu.text('DRONE');
      await emu.key(B.fx, false);
      await emu.elapse(300);
      await check('3.5 live drone: FX held + LFO: no DRONE (LFO is the rest there), the bar moves to STEP 2/16', step2 && !drone);
      await emu.tap(B.rec);
      await check('3.5 live drone: REC: step record ends', (await emu.waitText('ALGO track', 2000)) && !(await emu.text('STEP ')));
      const before = await notesOf();
      await emu.tap(B.play);
      await emu.elapse(300);
      await emu.tap(B.rec);
      await check('3.6 live drone: PLAY, then REC: recording', await emu.waitText('PATTERN REC', 3000));
      const D4 = WHITE[5];
      await emu.key(D4, true);
      await emu.elapse(3000);                        // (about 3 s: the loop is 2 s at 120 BPM)
      await emu.key(D4, false);
      await emu.elapse(300);
      await emu.tap(B.rec);
      await emu.elapse(500);
      const ns = await notesUntil((x) => x.some((n) => n.note !== NOTE.C4 && n.wrap), 4000);
      const took = ns.find((n) => n.note !== NOTE.C4);
      await check('3.6 live drone: REC off, the transport goes on; the key held past the loop is a drone on its step',
        !!took && took.wrap === true && took.len === 64 && ns.filter((n) => n.note === NOTE.C4).length === before.length && (await T()).deviceRunning,
        `${fmt(ns)}; ${(await T()).deviceRunning ? 'running' : 'stopped'}`);
      const a = await recorded('live-drone', () => emu.elapse(4400));
      const d = a.why || !took ? null : droneHeld(a, took.note);
      if (d) console.log(`  its level per 200 ms (x1000): ${d.windows}`);
      await heard('3.6 live drone: it holds, with no new attack each loop (its pitch keeps 70 %, no rise over 1.3x)', a,
        !!d && d.top > FLOOR && d.kept >= 0.7 && d.rise <= 1.3, d ? `${db(d.top)} dB, kept ${d.kept}, biggest rise ${d.rise}x` : 'no note');
      // the editor's roll draws it on across the track (roll.ts: a drone's note is drawn to the track's end, class drone)
      // (its track's ROLL button, on its step grid: the patch has one track)
      const rollBtn = () => page().evaluate(() => { const b = [...document.querySelectorAll('button.steps-roll')].find((x) => x.offsetParent); b?.click(); return !!b; });
      const opened = await rollBtn();
      // (a drone is drawn from its step to the track's end and again from its first step up to it: its pieces span the
      // track's 16 steps, a step being as wide as a one-step note)
      const drawn = opened ? await until(() => page().evaluate(() => {
        const d = [...document.querySelectorAll('.roll-note.drone')], one = document.querySelector('.roll-note:not(.drone)');
        const w = (e) => e.getBoundingClientRect().width + 2;
        return d.length ? { pieces: d.length, steps: one ? Math.round(d.reduce((s, e) => s + w(e), 0) / w(one)) : null } : null;
      }), 2000) : null;
      await check('3.6 live drone: the editor\'s roll draws it as a drone, on across the track (its pieces span the 16 steps)',
        !!drawn && (drawn.steps === 16 || (drawn.steps === null && drawn.pieces >= 1)), opened ? JSON.stringify(drawn) : 'no ROLL button on the track\'s step grid');
      await shot('check-live-drone-roll');
      if (opened) await rollBtn();
      const g = await recorded('live-drone-stop', async () => { await emu.elapse(400); await emu.tap(B.play); await emu.elapse(1600); });
      if (!g.why) {
        const n = Math.round(g.rate * 0.2), before400 = rmsOf(g.l, 0, n) + rmsOf(g.r, 0, n), end = rmsOf(g.l, g.l.length - n) + rmsOf(g.r, g.r.length - n);
        await heard('3.7 live drone: PLAY (stop): it releases (the last 200 ms under a tenth of the playing level)', g, before400 > FLOOR && end < before400 / 10, `${db(before400)} dB playing, ${db(end)} dB at the end`);
      } else await heard('3.7 live drone: PLAY (stop): it releases', g, false, '');
      await emu.tap(B.seq, 120);
      await check('3.7 live drone: SEQ to leave the page: the page armed the track, the bar says PATTERN STAYS ARMED', await emu.waitText('PATTERN STAYS ARMED', 2000));
      await emu.waitOwnPage(3000);
    },

    // ---- 4. effect memory and the Delay's length (D-375, D-376), steps 4.1..4.5
    async checkDelays() {
      const p = FIXTURES.twoDelays();
      await page().evaluate((j) => window.__m1test.save(j), JSON.stringify(p));
      const chip = await page().evaluate((n) => window.__m1test.chip(n), p.name);
      await check('4.1 delays: the Open picker shows T111 TWO DELAYS as FM-1, not SANDBOX', /^FM-1/.test(chip ?? ''), chip ?? 'not listed');
      await check('4.1 delays: it opens, synced (1.9 refused a second Delay)', await openSynced(p.name));
      /** one note: the echoes' levels, each side, against its level just before the echo is due (the pluck has gone by then) */
      const echoes = async (tag) => {
        const a = await recorded(`delays-${tag}`, async () => { await emu.key(C4, true); await emu.elapse(100); await emu.key(C4, false); await emu.elapse(1700); });
        if (a.why) return { a };
        const dry = top2(a), at = onset(a, 0.2 * dry), ms = (t) => at + Math.round((a.rate * t) / 1000);
        const lv = (x, t0, t1) => rmsOf(x, Math.min(x.length, ms(t0)), Math.min(x.length, ms(t1)));
        return { a, at, dry, l300: lv(a.l, 290, 400), r300: lv(a.r, 290, 400), rPre: lv(a.r, 220, 285), l1200: lv(a.l, 1190, 1300), lPre: lv(a.l, 1000, 1180), r1200: lv(a.r, 1190, 1300) };
      };
      const say = (e) => (e.a.why ? '' : `right ${db(e.rPre)} -> ${db(e.r300)} dB at 300 ms (left ${db(e.l300)}), left ${db(e.lPre)} -> ${db(e.l1200)} dB at 1200 ms (right ${db(e.r1200)})`);
      const both = (e) => e.at >= 0 && e.r300 > 4 * e.rPre && e.r300 > 0.05 * e.dry && e.l300 < e.r300 / 3 && e.l1200 > 4 * e.lPre && e.l1200 > 0.05 * e.dry && e.r1200 < e.l1200 / 3;
      const e1 = await echoes('first');
      await heard('4.1 delays: one note: a short echo right (300 ms), a long one left (1200 ms)', e1.a, !e1.a.why && both(e1), say(e1));
      // the FM-1's LONG pages: LENGTH is set in the editor, TIME stops at the length
      let found = false;
      for (let i = 0; i < 8 && !found; i++) { await emu.turn(ENC.select, 1); found = await emu.waitText('LONG', 600); }
      // (the page's number is drawn as dashes under the header, not text: page 2 is the one whose fourth row is LENGTH)
      let pg = await emu.shows('LENGTH');
      for (let i = 0; i < 3 && !pg; i++) { await emu.turn(ENC.algo, 1); pg = await emu.waitShows('LENGTH', 600); }
      await emu.turn(ENC.k4, 3);
      const set = await emu.waitText('SET IN THE EDITOR', 1500);
      await emu.elapse(1300);
      await emu.turn(ENC.k4, -3);
      await emu.elapse(600);
      await check('4.2 delays: SELECT to LONG, ALGO to LONG 2/2, K4 (LENGTH) either way: SET IN THE EDITOR, the length stays 1200',
        found && pg && set && (await paramsOf('LONG')).length === 1200, `LONG ${found}, its page 2 (LENGTH) ${pg}, the bar's message ${set}, length ${(await paramsOf('LONG')).length}; ${(await emu.texts()).slice(0, 6).join(' | ')}`);
      pg = await emu.shows('FB');                     // (page 1: TIME, FB, MIX, SYNC; page 2's NOTE row reads TIME)
      for (let i = 0; i < 3 && !pg; i++) { await emu.turn(ENC.algo, -1); pg = await emu.waitShows('FB', 600); }
      await emu.turn(ENC.k1, 6);
      await emu.elapse(800);
      const t = (await paramsOf('LONG')).time;
      await check('4.3 delays: ALGO to LONG 1/2, K1 (TIME) right: it stops at 1200 (its length)', pg && t === 1200 && (await emu.text('1200')), `its page 1 (TIME, FB ..) ${pg}, time ${t}; ${(await emu.texts()).slice(0, 6).join(' | ')}`);
      // the budget's memory lines (#649: one memory, what takes the most of it under it)
      await page().click('#budget summary');
      const lines = await until(() => page().evaluate(() => {
        const items = [...document.querySelectorAll('#budget .budget-item')].map((e) => e.textContent.replace(/\s+/g, ' ').trim());
        return items.some((x) => /^Memory\d/.test(x)) ? items : null;
      }), 2000) ?? [];
      const mem = lines.find((x) => /^Memory\d/.test(x)) ?? '';
      const under = lines.slice(lines.indexOf(mem) + 1, lines.indexOf(mem) + 6);
      const total = await page().evaluate(async (alloc) => {
        const { kb, lineBudget } = await import('/src/patchbin.ts');
        return kb(lineBudget(JSON.parse(window.__m1test.patchJson()), alloc).max);
      }, (await T()).bufferAllocation ?? 0);
      await check(`4.4 delays: the FM-1 budget: Memory of ${total} KB (the module table in it since D-390), LONG its largest share, a line for SHORT under it`,
        mem.startsWith('Memory') && mem.endsWith(`/ ${total} KB`) && /^Delay LONG/.test(under[0] ?? '') && under.some((x) => /^Delay SHORT/.test(x)), [mem, ...under].join(' | '));
      const shortId = JSON.parse(await patchJson()).modules.find((m) => m.name === 'SHORT')?.id;
      await page().evaluate(() => [...document.querySelectorAll('#budget .budget-item.pick')].find((e) => /Delay SHORT/.test(e.textContent))?.click());
      const sel = await until(async () => (await T()).selected.includes(shortId), 2000);
      await check('4.4 delays: a click on SHORT\'s line selects its card', !!sel, `selected ${JSON.stringify((await T()).selected)}, SHORT is ${shortId}`);
      await page().keyboard.press('Escape');
      // drag SHORT's length row to its top: it stops at what the memory leaves and says why; the FM-1 loads the patch again
      await page().evaluate(() => window.__sent.splice(0));
      // (a card the page shows over the canvas, the tutorial's offer, would take the drag)
      await page().evaluate(() => {
        // (cards over the canvas: the tutorial's offer, the sandbox card a sandbox patch earlier showed)
        for (const c of document.querySelectorAll('.tutorial-offer')) [...c.querySelectorAll('button')].find((b) => /not now|got it/i.test(b.textContent))?.click();
        document.querySelector('.toast .toast-close')?.click();   // (an Undo toast of the patch opened)
      });
      const row = page().locator(`.module[data-id="${shortId}"] input[aria-label="Delay length"]`);
      await row.scrollIntoViewIfNeeded();
      // the pointer reaches the slider over the whole of each of SHORT's slider rows and the sidebar's Cable slack and Zoom:
      // at its name (drawn over the thumb since #1251), its centre and its thumb (jsdom cannot hit-test, so the page does)
      const reach = await page().evaluate((id) => {
        // (the rows on screen: a card's rows past the window's edge, or a folded sidebar, have nothing to hit)
        const seen = (r) => { const b = r.getBoundingClientRect(); return b.width > 0 && b.top >= 0 && b.left >= 0 && b.bottom <= innerHeight && b.right <= innerWidth; };
        const rows = [...document.querySelectorAll(`.module[data-id="${id}"] .param.bar, .side-bar`)].filter((r) => r.querySelector(':scope > .slider-jack') && seen(r));
        const mid = (el, left) => { const b = el.getBoundingClientRect(); return [b.x + (left ? Math.min(b.width / 2, 24) : b.width / 2), b.y + b.height / 2]; };
        // (a point another element covers, a button of the page over the card, is no row's: said, not failed)
        const covered = [];
        const missed = rows.flatMap((r) => {
          const name = r.querySelector(':scope > span:first-child'), slider = r.querySelector(':scope > .slider-jack');
          return [['name', mid(name, true)], ['centre', mid(r)], ['thumb', mid(slider.querySelector(':scope > .dot'))]].flatMap(([where, [x, y]]) => {
            const e = document.elementFromPoint(x, y), what = `${name.textContent} ${where}: ${e ? `${e.tagName.toLowerCase()}.${[...e.classList].join('.')}` : 'nothing'}`;
            if (!e || !r.contains(e)) return covered.push(what), [];
            return e.closest('.slider-jack') === slider ? [] : [what];
          });
        });
        return { card: rows.filter((r) => r.closest('.module')).length, side: rows.filter((r) => r.id === 'slack-bar').length, missed, covered };
      }, shortId);
      await check('4.5 delays: a press anywhere on a slider row reaches its slider (its name, its centre, its thumb), on SHORT\'s card and the sidebar\'s Cable slack and Zoom',
        reach.card > 0 && reach.side > 0 && reach.missed.length === 0 && reach.covered.length < reach.card * 3,
        `${reach.card} card rows, Cable slack ${reach.side ? 'shown' : 'not shown'}: ${reach.missed.join(' | ') || 'all reach it'}${reach.covered.length ? `; covered by the page: ${reach.covered.join(' | ')}` : ''}`);
      const box = await row.boundingBox();
      if (box) {
        await page().mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page().mouse.down();
        await page().mouse.move(box.x + box.width + 300, box.y + box.height / 2, { steps: 12 });
        await page().mouse.up();
      }
      // (the drag must reach the row: what is under the pointer is said when it did not)
      const pointed = box ? await page().evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e ? `${e.tagName.toLowerCase()}.${[...e.classList].join('.')}` : 'nothing'; }, [box.x + box.width / 2, box.y + box.height / 2]) : 'no row';
      await shot('check-delays-drag');
      const toast = await until(() => page().evaluate(() => { const t = document.querySelector('.toast span')?.textContent ?? ''; return /^Memory full/.test(t) ? t : ''; }), 1000);
      const len = (await paramsOf('SHORT')).length;
      // (#649: one memory; the longest length is 3800 ms, what one Delay can take of it alone, #734: beside LONG's 1200 ms
      // the row stops past the old 1900 ms top, at what is left, and the note says so)
      await check('4.5 delays: SHORT\'s length dragged to its top stops at what the memory leaves (past 1900 ms), and the note says so',
        len > 1900 && len < 3800 && (toast ?? '').includes(`${len} ms`), `length ${len}; "${toast ?? ''}"; under the pointer: ${pointed}`);
      const up = await until(async () => {
        const x = await T();
        return x.status === 'patch on the FM-1' && x.chip === 'synced' && (await page().evaluate(() => window.__sent.some((f) => f[1] === 0x10 || f[1] === 0x11))) ? x : null;
      }, 8000);
      await check('4.5 delays: the FM-1 loads the patch again', !!up, `${(await T()).status}`);
      await emu.waitOwnPage(6000);
      await emu.elapse(500);
      const e2 = await echoes('after');
      await heard('4.5 delays: both echoes play after it', e2.a, !e2.a.why && both(e2), say(e2));
    },

    // ---- 6. the store dialog and format 50 (D-959, D-297, D-461), steps 6.1..6.4
    async checkStore() {
      const p = await fixture(FIXTURES.droneStored);
      await check('6.1 store: T110 DRONE STORED (C3 a drone; format 50) opens, synced', !!p && (await notesOf()).some((n) => n.note === NOTE.C3 && n.wrap && n.len === 64));
      const heldDrone = async (tag) => {
        await emu.tap(B.play);
        await emu.elapse(300);
        const w = await emu.windows(100, 25);
        await emu.tap(B.play);
        await emu.elapse(600);
        const all = w.filter((x) => !x[2]).map((x) => x[1]);
        const top = all.length ? Math.max(...all) : 0, v = all.slice(Math.max(0, all.findIndex((x) => x >= 0.8 * top)));
        const low = v.length ? Math.min(...v) : 0;
        console.log(`  ${tag} peaks per 25 ms: ${prof(w)}`);
        return { top, low, ok: top > LOUD && low >= 0.8 * top };
      };
      let d = await heldDrone('store, before');
      await loudCheck('6.1 store: PLAY: C3 holds through the loop point (every window after its attack keeps 80 %)', d.top, d.ok, `peak ${d.top}, lowest ${d.low}`);
      // the store dialog: the FM-1's slots (48 with 1.26's pattern store, 60 with the older one or a bank too full for 48, 64 without; D-959, D-1016), a used one says what it holds (Replace), the first empty one Store
      await page().keyboard.press('/');
      await page().waitForSelector('#commands[open]', { timeout: 2000 });
      await page().fill('#commands-input', 'Store to an FM-1 slot');
      await page().keyboard.press('Enter');
      const shown = await page().waitForSelector('#store-slot[open]', { timeout: 15000 * h.SLACK }).then(() => true, () => false);
      const dlg = () => page().evaluate(() => {
        const sel = document.getElementById('store-slot-list');
        return { texts: [...sel.options].map((o) => o.textContent), value: sel.value, note: document.getElementById('store-slot-note').textContent, button: document.getElementById('store-slot-go').textContent };
      });
      const pick = (v) => page().evaluate((x) => { const s = document.getElementById('store-slot-list'); s.value = String(x); s.dispatchEvent(new Event('change')); }, v);
      const d0 = shown ? await dlg() : { texts: [] };
      const empty = d0.texts.findIndex((x) => / {2}EMPTY$/.test(x)), used = d0.texts.findIndex((x) => !/ {2}EMPTY$/.test(x));
      await check('6.2 store: "Store to an FM-1 slot…": the FM-1\'s 48, 60 or 64 slots, each with its patch\'s name or EMPTY, the first empty one chosen',
        shown && [48, 60, 64].includes(d0.texts.length) && (empty < 0 || (Number(d0.value) === empty && d0.button === 'Store')), `${d0.texts.length} slots, chosen ${d0.value}, first empty ${empty}`);
      let slot = -1;
      if (shown && used >= 0) {
        await pick(used);
        const d1 = await dlg();
        await check('6.2 store: a used slot says what it holds, the button reads Replace', d1.note.includes(FIXTURES.droneStored().name) && d1.button === 'Replace', `"${d1.note}" ${d1.button}`);
      }
      if (shown && empty >= 0) {
        await pick(empty);
        const d2 = await dlg();
        await page().click('#store-slot-go');
        slot = empty;
        const stored = await until(async () => /stored into FM-1 slot/.test((await T()).status ?? ''), 8000);
        const s = await page().evaluate((n) => window.__m1test.slots().then((x) => x[n]), slot);
        await check(`6.2 store: the first empty slot again (${slot + 1}): Store stores it there`, d2.button === 'Store' && !!stored && s?.used && s.name === 'T110 DRONE STORED',
          `${(await T()).status}; slot ${slot + 1}: ${JSON.stringify(s)}`);
      } else if (shown) {
        await page().keyboard.press('Escape');
        await skip('6.2 store: Store into the first empty slot', 'the FM-1\'s bank has no empty slot');
      }
      try {
        await presetPatch(1);
        const stays = await emu.waitText('EDITOR LIVE: PATCH STAYS', 1500);
        await check('6.3 store: with Live on, HOME held + PRESET: the patch stays, the bar says EDITOR LIVE: PATCH STAYS', stays && (await T()).patch === 'T110 DRONE STORED');
        await emu.elapse(1600);
        await check('6.3 store: Live off in the editor (Stop syncing)', await live(false));
        await emu.elapse(5000);
        if (slot < 0) return skip('6.4 store: the stored slot plays its drone', 'nothing was stored');
        await presetPatch(1);
        await emu.elapse(800);
        const back = await presetTo('T110 DRONE', slot);   // (by its slot: the bank may hold the owner's own copies)
        await check('6.4 store: HOME held + PRESET to another patch and back to the slot stored', back, (await emu.texts()).slice(0, 3).join(' | '));
        await emu.tap(B.seq, 120);
        await emu.waitText('ALGO track', 3000);
        d = await heldDrone('store, from its slot');
        await loudCheck('6.4 store: SEQ, PLAY: C3 is still a drone (it holds through the loop point)', d.top, d.ok, `peak ${d.top}, lowest ${d.low}`);
        await emu.snap('check-store-slot');
        await emu.tap(B.seq, 120);
        await emu.waitOwnPage(3000);
      } finally {
        if (slot >= 0) await page().evaluate((n) => window.__m1test.eraseSlot(n), slot).catch((e) => console.log(`  note: slot ${slot + 1} not emptied: ${e.message}`));
        await live(true);
      }
    },

    // ---- 6. a patch with a pattern stored on 1.9 plays as it did (D-297), step 6.5: Silver Box's bytes as 1.9.1 wrote them
    // into the bank (format 48, with its patterns section) in a slot of its own, against today's Silver Box from the editor
    // with the patterns it shipped with up to 1.24.1 (it ships without them). Its pattern 1 is empty: PRESET on the SEQ
    // page picks pattern 2, which has notes, as a hand would
    async checkOldPattern() {
      const old = oldPatch();
      const pass = async (tag) => {
        await emu.tap(B.seq, 120);
        await emu.waitText('ALGO track', 3000);
        await emu.turn(ENC.preset, 1);
        const p2 = await emu.waitText('P02', 2000);
        await emu.tap(B.play);
        await emu.elapse(200);
        const w = await emu.windows(80, 25);
        const run = (await T()).deviceRunning;
        await emu.tap(B.play);
        await emu.elapse(600);
        await emu.tap(B.seq, 120);
        await emu.waitOwnPage(3000);
        console.log(`  ${tag}, pattern 2, peaks per 25 ms: ${prof(w)}`);
        return { p2, run, top: Math.max(0, ...w.map((x) => x[1])), loud: w.filter((x) => x[1] > LOUD).length };
      };
      const patterned = (name) => page().evaluate(async (n) => {
        const { factoryWithPatterns } = await import('/src/presets.ts');
        return window.__m1test.openFactory(n, JSON.stringify(factoryWithPatterns(n)));
      }, name);
      await check('6.5 old pattern: today\'s Silver Box with its patterns opens, synced', await openSynced(old.factory, patterned));
      const now = await pass('today\'s Silver Box');
      const slot = await firstEmpty();
      if (slot < 0) return skip('6.5 old pattern: a 1.9 patch from the bank', 'the FM-1\'s bank has no empty slot');
      try {
        await page().evaluate(([n, name, b]) => window.__m1test.storeBin(n, name, b), [slot, old.name, old.bytes]);
        const s = await page().evaluate((n) => window.__m1test.slots().then((x) => x[n]), slot);
        await check(`6.5 old pattern: Silver Box as 1.9.1 stored it (format ${old.format}) in slot ${slot + 1}`, s?.used && s.name === old.name, JSON.stringify(s));
        await check('6.5 old pattern: Live off', await live(false));
        await emu.elapse(1000);
        await check('6.5 old pattern: HOME held + PRESET to it', await presetTo(old.name, slot), (await emu.texts()).slice(0, 3).join(' | '));
        const then = await pass('1.9.1\'s Silver Box from the bank');
        await loudCheck('6.5 old pattern: SEQ, its pattern 2, PLAY: it plays as today\'s Silver Box does (running, its loudest within 20 %, as many loud windows within a third)', then.top,
          then.p2 && then.run && then.top > LOUD && Math.abs(then.top - now.top) <= 0.2 * now.top && Math.abs(then.loud - now.loud) <= Math.max(3, now.loud / 3),
          `from the bank: P02 ${then.p2}, running ${then.run}, peak ${then.top}, ${then.loud} loud windows; today's: P02 ${now.p2}, peak ${now.top}, ${now.loud}`);
      } finally {
        await page().evaluate((n) => window.__m1test.eraseSlot(n), slot).catch((e) => console.log(`  note: slot ${slot + 1} not emptied: ${e.message}`));
        await live(true);
      }
    },

    // ---- 7. the FM-1 teaches itself (#582, D-247, D-917), steps 7.1..7.3, with Live off as on the page
    async checkTeach() {
      const slot = await firstEmpty();
      if (slot < 0) return skip('7 teach: factory patch fixture', 'the FM-1\'s bank has no empty slot');
      const running = async () => (await T()).deviceRunning;   // (the FM-1's MIDI Start / Stop, which the editor hears with Live off too)
      /** REC held alone a moment: the bar's ARM: hint; then, REC still held, the black key `pick(hint)` chooses (a black key
       *  with REC held arms, and REC's release then starts nothing: REC let go alone would start recording) */
      const recHeld = async (pick) => {
        await emu.key(B.rec, true);
        await emu.elapse(800);
        const hint = (await emu.texts()).find((t) => t.startsWith('ARM:')) ?? '';
        await emu.tap(BLACK[pick(hint)]);
        await emu.elapse(200);
        await emu.key(B.rec, false);
        await emu.elapse(600);
        return hint;
      };
      const parse = (hint) => /^ARM: 1 \S+?(\*?) 2 \S+?(\*?)(\s|$)/.exec(hint);
      try {
        await storeFixture(slot, '<7PH');
        await check('7 teach: Live off', await live(false));
        await emu.elapse(1000);
        // PRESET a click at a time: the message shows once <7PH has loaded
        const at = await presetTo('<7PH', slot);
        const said = at && await emu.waitText('2 SOUNDS: ENV THEN SEL', 1500);
        await check('7.1 teach: HOME held + PRESET to <7PH: the bar says 2 SOUNDS: ENV THEN SEL', at && said, (await emu.texts()).slice(0, 3).join(' | '));
        await emu.elapse(2200);
        // (a patch PRESET loads has nothing armed: the first hint marks none, and black key 1 arms DRUMS first, so the next
        // REC held finds one armed, as on the page)
        let m = null;
        let hint = await recHeld((x) => { m = parse(x); return m && m[1] ? 1 : 0; });
        await check('7.2 teach: REC held alone a moment: ARM: 1 DRUMS 2 PATTERN, a * after each armed one', !!m, `"${hint}"`);
        let first = true;
        if (m && !m[1] && !m[2]) {
          await emu.elapse(1500);
          hint = await recHeld((x) => { m = parse(x); return 1; });
          first = false;
          await check('7.2 teach: REC held again: DRUMS (black key 1 armed it) has its *', !!m && m[1] === '*' && !m[2], `"${hint}"`);
        }
        const info = (await emu.texts()).find((t) => /^ARM [^:\s]/.test(t)) ?? '';
        await check(`7.2 teach: still holding REC, the black key of the one not armed${first ? '' : ' (PATTERN)'}, then let go: it records nothing (the transport stays stopped), the info line reads ARM .. +1`,
          !!info && !(await running()), `"${info}"; ${(await running()) ? 'running' : 'stopped'}`);
        if (info) {   // (#748: both armed, the keys reach a track into no Drum map, so a white key plays its note: the bass)
          await emu.elapse(500);
          const p = await emu.notePeak(WHITE[0], 400);
          await loudCheck('7.2 teach: DRUMS and PATTERN armed: key 1 (F3, a white key) plays PATTERN\'s bass (#748)', p, p > LOUD, `peak ${p}`);
        }
        await emu.elapse(1500);
        await emu.key(B.play, true);
        await emu.elapse(800);
        const tempo = (await emu.texts()).find((t) => /^TEMPO \d+/.test(t)) ?? '';
        await emu.turn(ENC.preset, 1);
        await emu.elapse(300);
        await emu.turn(ENC.preset, -1);
        await emu.elapse(300);
        await emu.key(B.play, false);
        await emu.elapse(600);
        await check('7.3 teach: PLAY held alone a moment: TEMPO n: TURN PRESET; PRESET right and back, let go: the transport does not start',
          !!tempo && !(await running()), `"${tempo}"; ${(await running()) ? 'running' : 'stopped'}`);
      } finally {
        for (const k of [B.rec, B.play]) await emu.key(k, false);
        if ((await T()).deviceRunning) await emu.tap(B.play);
        await page().evaluate((n) => window.__m1test.eraseSlot(n), slot);
        await live(true);
      }
    },

    // ---- flash writes keep the sound (#656): a held note through each kind of write the store makes
    async checkFlashWrite() {
      const slot = await firstEmpty();
      if (slot < 0) return skip('flash write: factory patch fixture', 'the FM-1\'s bank has no empty slot');
      try {
        await storeFixture(slot, 'Basic Poly');
        if (!(await live(false))) return check('flash write: Live off in the editor (Stop syncing)', false);
        const found = await presetTo('BASIC POLY', slot);
        if (!found) return check('flash write: the factory fixture loads from its slot', false);
        const kinds = [
          // the settings record, as the global tempo's write makes it 5 s after a change (D-907); DIAG 129 writes it now,
          // since that write waits for 2 s of silence (D-921) and a held note would hold it back
          ['the settings record (DIAG 129)', async () => { await emu.diag(129); }],
          // SAVE on the FM-1: the running factory patch, unedited, back into its slot, then the settings record (DIAG 128's
          // count of erases and programs says it wrote)
          ['SAVE', async () => { await emu.tap(B.save); await emu.elapse(1500); }],
          // a device preset stored over the link (the rig's structure, its own name: it replaces itself each run)
          ['a preset store', async () => { await emu.rp.evaluate(() => window.__rig.presetPut('FLASH TEST', [1, 2, 3, 4])); }],
        ];
        const [, , , , , s0] = await emu.diagWords(128).catch(() => []);
        for (const [what, write] of kinds) {
          const e0 = await emu.diagWords(128).then((d) => d[0] + d[1], () => 0);
          // (#729: DIAG 130 zeroed by this read, and the USB audio counters before the write)
          await emu.diagWords(130).catch(() => null);
          const u0 = await emu.diagWords(126).catch(() => null);
          await emu.key(C4, true);
          await emu.elapse(600);
          const a = await recorded(`flash-${what.replace(/\W+/g, '-')}`, async () => {
            await emu.elapse(400);
            await write();
            await emu.elapse(600);
          });
          await emu.key(C4, false);
          await emu.elapse(400);
          const gaps = a.why ? [] : dropouts(a);
          // and the halves (128 frames) far under the note's usual level: a write that held the audio back can leave a
          // repeated or partly written buffer rather than zeros
          let dips = 0, worst = 1;
          if (!a.why) {
            const n = Math.round(a.rate * 128 / 44118), lv = [];
            for (let i = 0; i + n <= a.l.length; i += n) lv.push(Math.max(rmsOf(a.l, i, i + n), rmsOf(a.r, i, i + n)));
            const med = [...lv].sort((x, y) => x - y)[lv.length >> 1] || 0;
            for (const v of lv) {
              if (v < 0.3 * med) dips++;
              if (med) worst = Math.min(worst, v / med);
            }
          }
          const e1 = await emu.diagWords(128).then((d) => d[0] + d[1], () => 0);
          const g = await emu.diagWords(130).catch(() => null), u1 = await emu.diagWords(126).catch(() => null);
          if (g) console.log(`  ${what}: DIAG 130 (#729): TIMER5's longest wait ${g[0]} us (at ${g[1]} ms), the store's longest read window ${g[2]} us (at ${g[3]} ms) and write step ${g[4]} us (at ${g[5]} ms) with the interrupts off, the last write ended at ${g[6]} ms, now ${g[7]} ms`
            + (u0 && u1 ? `; USB audio underruns +${u1[0] - u0[0]}, missed packets +${u1[2] - u0[2]}` : ''));
          await check(`flash write: ${what} wrote the flash (DIAG 128)`, e1 > e0, `erases + programs ${e0} -> ${e1}`);
          const loud = a.why ? 0 : Math.max(rmsOf(a.l), rmsOf(a.r));
          // (a gap of one USB packet, 1 ms, comes about 0.4 s after SAVE on the rig with or without #656: issue #729; the
          // flash write's own gaps were 6 to 11 ms)
          const long = gaps.filter((g) => g[1] > 1.5);
          await heard(`flash write: ${what} with C4 held on Basic Poly: no dropout over 1.5 ms in the recording`, a, loud > FLOOR && long.length === 0 && dips === 0,
            `RMS ${db(loud)} dB, ${gaps.length} dropouts${gaps.length ? ` (${gaps.slice(0, 4).map((g) => `${g[1]} ms at ${g[0]}`).join(', ')}; ${r2(gaps.reduce((t, g) => t + g[1], 0))} ms in all)` : ''}, ${dips} halves under 30 % of the note's level (lowest ${r2(worst * 100)} %)`);
        }
        const st = await emu.diagWords(128).catch(() => null);
        console.log(`  DIAG 128 (erases, programs, longest off us, longest erase us, longest program us, steps, unserved, suspends not taken): ${JSON.stringify(st)}`);
        if (st && REAL) await check('flash write: the chip took every suspend, and every write ran in steps (DIAG 128)', st[7] === 0 && st[5] > (s0 ?? 0) && st[6] === 0,
          `steps ${st[5]}, unserved ${st[6]}, suspends not taken ${st[7]}, longest off ${st[2]} us`);
      } finally {
        await emu.key(C4, false);
        await page().evaluate((n) => window.__m1test.eraseSlot(n), slot);
        await live(true);
      }
    },

    // ---- 8. dual core (#271, D-380), steps 8.2, 8.4 (8.1's 2 CORES: smoke; playing them by hand for a minute and the boot are the owner's)
    async checkDualCore() {
      /** the INFO tab's CPU row (the % after the label CPU, on its line) */
      const cpuRow = async () => {
        const s = await emu.screen();
        const lab = s.texts.find((t) => t.s === 'CPU');
        const v = lab && s.texts.find((t) => t !== lab && Math.abs(t.y - lab.y) <= 3 && /^\d+%$/.test(t.s));
        return v ? Number(v.s.slice(0, -1)) : null;
      };
      const CHORDS = [0, 4, 7, 11, 12, 16, 19, 23].map((n) => 14 + n);   // two 4-note chords, F3 and F4 major sevenths
      // (Hera 4 is no factory patch since Hera 6: Community's, by its title since #1532, D-1247)
      for (const name of ['Io 4', 'Hera 4 v1.13', 'Cassia 1']) {
        await opens(name, `8.${name === 'Io 4' ? 2 : 4} dual core: ${name} opens, synced`);
        await menuTab('PROCESSOR');
        await emu.diagWords(119);                       // (zeroes the guard's windows)
        const [half0, , late0] = await emu.diagWords(119);
        // the CPU row read with the keys held 2.5 s and no recording (the rig streams USB audio only while one runs, which
        // costs it more), then 2 s recorded with them still held, and let go
        for (const k of CHORDS) { await emu.key(k, true); await emu.elapse(30); }
        await emu.elapse(2500);
        const cpu = await cpuRow(), cpuWhy = cpu === null ? (await emu.texts()).join(' | ') : '';
        const a = await recorded(`dual-${name.replace(/\W+/g, '-')}`, async () => {
          await emu.elapse(2000);
          for (const k of CHORDS) await emu.key(k, false);
          await emu.elapse(300);
        });
        for (const k of CHORDS) await emu.key(k, false);
        const [half1, , late1, , , , shed] = await emu.diagWords(119);
        const d127 = await emu.diagWords(127);
        await menuClose();
        const loud = a.why ? 0 : Math.max(rmsOf(a.l), rmsOf(a.r));
        const gaps = a.why ? [] : dropouts(a);
        const step = name === 'Io 4' ? '8.2' : '8.4';
        await heard(`${step} dual core: ${name}, 8 keys held: it sounds, no dropout in the recording`, a, loud > FLOOR && gaps.length === 0,
          `RMS ${db(loud)} dB, ${gaps.length} dropouts${gaps.length ? ` (${gaps.slice(0, 4).map((g) => `${g[1]} ms at ${g[0]}`).join(', ')})` : ''}`);
        await check(`${step} dual core: ${name}, 8 keys held: nothing shed, no overload (DIAG 119 / 127)`, shed === 0 && d127[3] === 0 && d127[7] === 0,
          `shed ${shed}, overload ${d127[3]}, late halves ${late1 - late0} of ${half1 - half0}`);
        // (the bar the factory patches' voice tops are set by: the CPU estimate at most 90 %, D-870)
        if (REAL) await check(`${step} dual core: ${name}, 8 keys held: the INFO tab's CPU row at most 90 % (D-870)`, cpu !== null && cpu <= 90, `CPU ${cpu} %`);
        else console.log(`  ${name}: the CPU row read ${cpu} % with 8 keys held (the emulator's timing is no measure: the rig checks it)${cpu === null ? `; the screen: ${cpuWhy}` : ''}`);
      }
      for (const name of ['Monolith D', 'Simple FM']) {
        await opens(name, `8.4 dual core: ${name} opens, synced`);
        const p = await emu.notePeak(C4, 500);
        await loudCheck(`8.4 dual core: ${name} (no poly: the second core idles) sounds`, p, p > LOUD, `peak ${p}`);
      }
    },
  };
}
