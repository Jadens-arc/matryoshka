//! The smoke test: our firmware on the emulated FM-1, driven through its panel and the TRS
//! MIDI input, judged by what the LCD shows (the firmware's own font, font.rs), the audio it
//! makes and the flash it writes. No symbols needed: it runs on the release binary.
//!
//! 1. boot: the loading screen, then the main page of factory patch 0 under the quick start (D-247); OCT- + OCT+ opens
//!    the controls sheet in its place (D-245), ALGO its EVERYWHERE tab, HOME closes it; OCT acts on its release
//! 2. sound: silent without keys, a note on a panel key, silent again after the release
//! 3. pages: GLO (the menu, again: back), PLAY twice, HOME (on the patch's home page: nothing, the page stays), SELECT /
//!    ALGO (the header shows where they went, no toast; back again: as it was), ALGO then HOME (the device's first page),
//!    SELECT then HOME (the patch's home page, #391), GLO (the menu's MIDI tab), ALGO until its INFO tab, HOME (back out of
//!    it), HOME held (nothing, #395)
//! 4. PRESET encoder: alone, the focused device's preset (#395); HOME held, forward, forward, back
//!    then K1..K4 on the test's own patch (knobs): a fast click only after one the same way, HOME held a fine click (#340)
//! 5. TRS MIDI: program change, a note, then every factory patch in turn (name + sound)
//! 6. SAVE: patch, octave; the flash kept, a restart, STATE RESTORED and the state back
//! 7. the preset bank: three slots (and one with a bad CRC) written straight into the flash,
//!    PRESET and program change step through the three, wrapping
//! 8. safety: a patch far over the CPU budget sheds parts, one with nothing to shed is muted (OVERLOAD) and the
//!    next patch plays again; SAVE held at power-on = safe mode (the built-in fallback patch, not the bank, no quick
//!    start); HOME + SAVE turns the quick start off for good (the next power-on has none); the menu's GUIDE tab (D-248)
//!    and ENV from it (the environment, HOME back to the tab, D-249); OCT- +
//!    OCT+ held at power-on and MENU > SYSTEM > UPDATE MODE (K1, then GLO held) = update mode (no engine)
//!    then the first boot's factory bank (also on a UC25HQ80 flash chip; an unknown chip is
//!    left alone, #739); an update that changed a factory patch but not
//!    the format (#441): the untouched slot gets today's patch, an edited one and today's stay, once; a factory patch
//!    new since the bank's factory set goes into its own slot, else the first empty one, said once (#630)
//! 9. the patch buttons (held / switched) and the SEQ page on the 808 Kit: a step, a track, PLAY, a mute, REC
//! 10. the Delay's longest time (#273): its echo 700 ms after the note, ping-pong half of it on the left and 700 ms on the right
//! 11. (STEREO's sides: the device check's checkOutput, D-1159)
//! 12. Verona Drum 1's hi-hat (the 1.10 early check): the closed hat (G4, the second Drum map) sent while black key 6 (HI HAT
//!     1, open) is still down cuts the open hat
//! 13. hardware the emulator does not model: any register besides P33 fails the test (P33's supply registers are
//!     modelled, p33.rs: the menu's 2 CORES needs the supply setup's check to pass, and a check reads the rails after it)
//!
//! Snapshots of every step go to OUT (PNG); a WAV of the first run too. Steps 1..7 and 13 share one machine; the K1..K4
//! knobs and steps 8..12 boot their own, so they run as parts side by side, a thread each (`run_parts`), each part's
//! lines printed in order when it is done.

use crate::font;
use crate::machine::Machine;
use std::process::ExitCode;
use std::sync::LazyLock;

/// The FM-1's I2S rate (fm1_open's fm1_audio.h: 44118 Hz).
pub const AUDIO_RATE: u32 = 44118;

// (the checkout's headers, read when m1emu runs: repo.rs)
static PRESETS_H: LazyLock<String> = LazyLock::new(|| crate::repo::text("firmware/src/presets.h"));
/// What the firmware compiles in of the factory content (#915): the fallback patch's name
static FACTORY_TIER_H: LazyLock<String> = LazyLock::new(|| crate::repo::text("firmware/src/factory_tier.h"));
/// Released copies of factory patches unlike today's: a firmware-tier patch's, then a factory-region patch's
/// (web/scripts/legacy-factory.ts, D-887)
static RELEASED_CASES_H: LazyLock<String> = LazyLock::new(|| crate::repo::text("firmware/test/released_cases.h"));
/// The factory patches with the patterns 1.25 gave them (PATTERNED_CASES: the 808 and 909 Kits linking the legacy factory
/// patterns, the others inline)
static PATTERN_CASES_H: LazyLock<String> = LazyLock::new(|| crate::repo::text("firmware/test/pattern_cases.h"));
/// The Drum maps' default row names (DRUM_ROW_NAME), which format 64 leaves out of a patch binary
static DEFS_H: LazyLock<String> = LazyLock::new(|| crate::repo::text("firmware/src/defs.h"));

/// Panel ids (fm1-emu / Felucca's table, confirmed by M-VAVE's fm1_open)
pub(crate) const OCT_DOWN: u8 = 0;
pub(crate) const OCT_UP: u8 = 1;
const FX: u8 = 2;
const ARP: u8 = 10;
const SEQ: u8 = 11;
const REC: u8 = 13;
const GLO: u8 = 7;
const ENV: u8 = 4;
pub(crate) const HOME: u8 = 8;
const SAVE: u8 = 9;
const PLAY: u8 = 12;
pub(crate) const C4: u8 = 14 + 7; // note keys start at F3
const PRESET: u8 = 6; // encoder
const ALGO: u8 = 1; // encoder
const SELECT: u8 = 0; // encoder
const K1: u8 = 2;
const K3: u8 = 4;
const K4: u8 = 5; // encoder
const SEL: u8 = 3; // the SEL button (SCL in Felucca's table)

/// The device page's header, its rows (pages_ui.c LK_HH)
const HEADER_ROWS: usize = 36;

/// Below this the output counts as silent, above `LOUD` as sounding (16-bit samples).
pub(crate) const QUIET: i32 = 64;
pub(crate) const LOUD: i32 = 1000;

/// on the device page (pages_ui.c): the footer's octave at 0 ("= OCT =")
pub(crate) const DEVICE_PAGE: &str = "= OCT =";
/// on the device page of a patch whose Drum map has more than 11 rows (the 808 Kit): the footer's octave slot names the
/// drum rows black keys 1-11 play instead, here the first 11 (pages_ui.c foot_layout, seq_ui.c drum_bank_label, D-520)
const DRUM_DEVICE_PAGE: &str = "ROWS 1-11";

/// A factory patch as presets.h stores it, unpacked (the format: firmware/src/lz_unpack.h)
fn lz_unpack(src: &[u8]) -> Vec<u8> {
    let more = |i: &mut usize, mut n: usize| loop {
        let d = src[*i];
        *i += 1;
        n += d as usize;
        if d != 255 {
            break n;
        }
    };
    let (mut out, mut i) = (Vec::new(), 0);
    while i < src.len() {
        let t = src[i];
        i += 1;
        let mut n = (t >> 4) as usize;
        if n == 15 {
            n = more(&mut i, n);
        }
        out.extend_from_slice(&src[i..i + n]);
        i += n;
        if i == src.len() {
            break;
        }
        let d = src[i] as usize | (src[i + 1] as usize) << 8;
        i += 2;
        n = (t & 15) as usize + 4;
        if n == 19 {
            n = more(&mut i, n);
        }
        assert!(d > 0 && d <= out.len(), "packed patch: a match out of range");
        for _ in 0..n {
            out.push(out[out.len() - d]);
        }
    }
    out
}

/// (name, binary) of each entry of a packed list in a generated header (presets.h's PRESET_LIST, released_cases.h's
/// RELEASED_CASES: name, the packed array, its size, the unpacked length), unpacked
fn packed_list(h: &str, list: &str) -> Vec<(String, Vec<u8>)> {
    let list = &h[h.find(&format!("{list}[")).unwrap_or_else(|| panic!("{list}"))..];
    let mut out = Vec::new();
    for line in list.lines().skip(1) {
        let Some(rest) = line.trim().strip_prefix("{\"") else { break };
        let name = &rest[..rest.find('"').unwrap()];
        let fields: Vec<&str> = rest[rest.find("\", ").unwrap() + 3..].split(',').map(str::trim).collect();
        let (arr, len) = (fields[0], fields[2].trim_end_matches('}').parse::<usize>().expect("unpacked length"));
        let def = format!("static const uint8_t {arr}[");
        let d = &h[h.find(&def).unwrap_or_else(|| panic!("{arr}"))..];
        let body = &d[d.find('{').unwrap() + 1..d.find('}').unwrap()];
        let packed: Vec<u8> = body.split(',').filter_map(|t| t.trim().parse::<u8>().ok()).collect();
        let bytes = lz_unpack(&packed);
        assert_eq!(bytes.len(), len, "{name}: unpacked length");
        out.push((name.to_string(), bytes));
    }
    out
}

/// (name, binary) of every factory patch in presets.h, unpacked
pub(crate) fn factory() -> Vec<(String, Vec<u8>)> {
    packed_list(&PRESETS_H, "PRESET_LIST")
}

/// (name, binary) of released_cases.h's released copies: a firmware-tier patch's, then a factory-region patch's
pub(crate) fn released_cases() -> Vec<(String, Vec<u8>)> {
    packed_list(&RELEASED_CASES_H, "RELEASED_CASES")
}

/// Rows of a Drum map, and bytes of a row name before format 64 (engine.h ENG_DRUM_ROWS, ENG_DRUM_NAME)
const DRUM_ROWS: usize = 8;
const DRUM_NAME: usize = 8;
/// The first format that writes only the row names off their default (engine.h ENG_SLIM, patchbin.ts SLIM, D-1025)
const SLIM: u8 = 64;
/// The first format whose flag bit 14 section is the FX rack, not the master FX bus (engine.h ENG_PATCH_VERSION 66,
/// patchbin.ts FORMAT_RACK, #1214)
const FORMAT_RACK: u8 = 66;

/// A Drum map row's default name, the one the FM-1 shows for a row a format 64 binary does not name (defs.h DRUM_ROW_NAME)
fn drum_default_names() -> Result<Vec<String>, String> {
    let d = &DEFS_H[DEFS_H.find("DRUM_ROW_NAME[").ok_or("defs.h: no DRUM_ROW_NAME")?..];
    let body = &d[d.find('{').ok_or("defs.h: DRUM_ROW_NAME")? + 1..d.find('}').ok_or("defs.h: DRUM_ROW_NAME")?];
    let names: Vec<String> = body.split(',').map(|s| s.trim().trim_matches('"').to_string()).collect();
    if names.len() != DRUM_ROWS {
        return Err(format!("defs.h: DRUM_ROW_NAME has {} names", names.len()));
    }
    Ok(names)
}

/// The Drum maps' row names section (patchbin.ts, header flag bit 7; engine.c eng_names_end), if one starts at p[at]: u8
/// count (here at least 1), then per map in module order u8 its module index and its names: before format 64 every row's
/// in DRUM_NAME zero padded bytes; since, u8 the rows it names (bit r: row r) and each of those as u8 length (0..DRUM_NAME)
/// and its characters. Its end, and per map each row's name (None: not named, its default). Every name must be ASCII text.
fn names_section(p: &[u8], mut at: usize) -> Option<(usize, Vec<Vec<Option<String>>>)> {
    let text = |b: &[u8]| b.iter().all(|c| (0x20..0x7f).contains(c)).then(|| String::from_utf8_lossy(b).into_owned());
    let n = *p.get(at)?;
    at += 1;
    let (mut maps, mut last) = (Vec::new(), None);
    for _ in 0..n {
        let module = *p.get(at)?;
        if module >= p[2] || last.is_some_and(|l| module <= l) {
            return None;
        }
        last = Some(module);
        let mut rows = Vec::new();
        if p[1] < SLIM {
            let b = p.get(at + 1..at + 1 + DRUM_ROWS * DRUM_NAME)?;
            for c in b.chunks(DRUM_NAME) {
                let end = c.iter().position(|&x| x == 0).unwrap_or(DRUM_NAME);
                if c[end..].iter().any(|&x| x != 0) {
                    return None;
                }
                rows.push(Some(text(&c[..end])?));
            }
            at += 1 + b.len();
        } else {
            let named = *p.get(at + 1)?;
            at += 2;
            for r in 0..DRUM_ROWS {
                if named >> r & 1 == 0 {
                    rows.push(None);
                    continue;
                }
                let k = *p.get(at)? as usize;
                if k > DRUM_NAME {
                    return None;
                }
                rows.push(Some(text(p.get(at + 1..at + 1 + k)?)?));
                at += 1 + k;
            }
        }
        maps.push(rows);
    }
    (n > 0).then_some((at, maps))
}

/// The end of the sections a binary has after its row names, from p[at]: the pattern origins (p[7] bit 5, u16 LE count, 6
/// bytes each), flag bit 14's section (p[7] bit 6): before format 66 the master FX bus (u8 count 1..4, per stage u8 kind,
/// ascending, device, page, n 1..8, n modules), from format 66 the FX rack (u8 E effects, each u8 device, u8 n, n
/// modules; u8 D drawers, 3 bytes each; E + D at least 1), the macro ranges (p[6] bit 1: u8 count, 5 bytes each) and from
/// format 65 the MIDI learn mappings (any bytes left: u8 count 1.., 5 bytes each); engine.c eng_section_at, eng_rack_end,
/// eng_maps_at, eng_maps
fn tail_end(p: &[u8], mut at: usize) -> Option<usize> {
    if p[7] & 32 != 0 {
        let b = p.get(at..at + 2)?;
        at += 2 + 6 * u16::from_le_bytes([b[0], b[1]]) as usize;
    }
    if p[7] & 64 != 0 && p[1] >= FORMAT_RACK {
        let effects = *p.get(at)?;
        at += 1;
        for _ in 0..effects {
            at += 2 + *p.get(at + 1)? as usize;
        }
        let drawers = *p.get(at)?;
        if effects == 0 && drawers == 0 {
            return None;
        }
        at += 1 + 3 * drawers as usize;
    } else if p[7] & 64 != 0 {
        let count = *p.get(at)?;
        if !(1..=4).contains(&count) {
            return None;
        }
        at += 1;
        let mut last = None;
        for _ in 0..count {
            let s = p.get(at..at + 4)?;
            if s[0] >= 4 || last.is_some_and(|k| s[0] <= k) || !(1..=8).contains(&s[3]) {
                return None;
            }
            last = Some(s[0]);
            at += 4 + s[3] as usize;
        }
    }
    if p[6] & 2 != 0 {
        at += 1 + 5 * *p.get(at)? as usize;
    }
    if p[1] >= 65 && at < p.len() {
        let n = p[at];
        if n == 0 {
            return None;
        }
        at += 1 + 5 * n as usize;
    }
    Some(at)
}

/// The row names of a patch's first Drum map (module order) as the FM-1's SEQ page shows them (engine.c eng_drum_name):
/// from its row names section, a row format 64 does not name with its default. The sections before it start past the
/// module records, whose sizes take the firmware's type table; so the section is the one offset of the binary where a
/// row names section starts whose end the sections after it (tail_end) carry exactly to the binary's end. Err says why
/// there is no such single offset.
fn drum_row_names(p: &[u8]) -> Result<Vec<String>, String> {
    if p.len() < 8 || p[1] < 33 || p[6] & 128 == 0 {
        return Err(format!("format {}, flags {:#06x}: no row names section", p.get(1).unwrap_or(&0), p.get(6..8).map_or(0, |f| f[0] as u16 | (f[1] as u16) << 8)));
    }
    let found: Vec<(usize, Vec<Vec<Option<String>>>)> = (8..p.len())
        .filter_map(|at| names_section(p, at).filter(|(end, _)| tail_end(p, *end) == Some(p.len())).map(|(_, maps)| (at, maps)))
        .collect();
    let [(_, maps)] = &found[..] else {
        let at: Vec<usize> = found.iter().map(|f| f.0).collect();
        return Err(format!("format {}: {} offsets hold a row names section that ends the binary, not one {at:?}", p[1], found.len()));
    };
    let default = drum_default_names()?;
    Ok(maps[0].iter().zip(default).map(|(n, d)| n.clone().unwrap_or(d)).collect())
}

/// The device preset PRESET loads first on a factory patch's engine that is set to no preset and off every entry's values:
/// the engine is the one structure of presets.h FPRESET_LIST whose fingerprint (u32 LE) the patch's bytes carry; its first
/// preset in the list's order (INIT)
fn first_preset(patch: &[u8]) -> Option<String> {
    let list = &PRESETS_H[PRESETS_H.find("FPRESET_LIST[")?..];
    let rows: Vec<(u32, &str)> = list
        .lines()
        .skip(1)
        .map_while(|l| l.trim().strip_prefix("{0x"))
        .filter_map(|r| {
            let (id, rest) = r.split_once("u, \"")?;
            Some((u32::from_str_radix(id, 16).ok()?, &rest[..rest.find('"')?]))
        })
        .collect();
    let mut ids: Vec<u32> = rows.iter().map(|r| r.0).filter(|id| patch.windows(4).any(|w| w == id.to_le_bytes())).collect();
    ids.sort_unstable();
    ids.dedup();
    let [id] = ids[..] else { return None };
    rows.iter().find(|r| r.0 == id).map(|r| r.1.to_string())
}

/// `s` in the footer (y 220 on, any of the firmware's sizes or the brand type)
fn in_footer(m: &Machine, s: &str) -> bool {
    let low = |hit: Option<(usize, usize, u16, u16)>| hit.is_some_and(|(_, y, ..)| y >= 220);
    [2, 3, 4].iter().any(|&z| low(font::find(m.lcd(), s, z))) || (0..font::bc_fonts().len()).any(|f| low(font::find_bc(m.lcd(), s, f)))
}

/// The tempo the footer shows (20..300 BPM), if one is
fn footer_tempo(m: &Machine) -> Option<u32> {
    (20..=300).rev().find(|n| in_footer(m, &n.to_string()))
}

/// Turn `enc` a click at a time `dir` until `s` shows, at most `max` clicks; whether it did
fn turn_until(m: &mut Machine, enc: u8, dir: i32, s: &str, max: u32) -> Result<bool, String> {
    for _ in 0..max {
        if font::on_screen(m.lcd(), s) {
            return Ok(true);
        }
        m.turn(enc, dir, 400)?;
    }
    Ok(font::on_screen(m.lcd(), s))
}

pub(crate) struct Run {
    pub(crate) out: String,
    pub(crate) fails: Vec<String>,
    pub(crate) warns: Vec<String>,
    pub(crate) checks: u32,
    pub(crate) shot: u32,
    /// a part's snapshots start with its name (`run_parts`)
    prefix: String,
    /// a part's lines, kept until `run_parts` prints them in order; None prints each line as it comes
    lines: Option<Vec<String>>,
}

impl Run {
    pub(crate) fn new(out: &str) -> Run {
        Run { out: out.to_string(), fails: Vec::new(), warns: Vec::new(), checks: 0, shot: 0, prefix: String::new(), lines: None }
    }

    /// A line of the report (now, or when its part is printed)
    pub(crate) fn say(&mut self, line: String) {
        match &mut self.lines {
            Some(l) => l.push(line),
            None => println!("{line}"),
        }
    }

    pub(crate) fn check(&mut self, what: &str, ok: bool, detail: String) {
        self.checks += 1;
        let line = if detail.is_empty() { what.to_string() } else { format!("{what} ({detail})") };
        self.say(format!("{} {line}", if ok { "ok  " } else { "FAIL" }));
        if !ok {
            self.fails.push(line);
        }
    }

    /// A difference from the reference engine: reported, not failed (see `--strict`).
    fn warn(&mut self, what: &str, ok: bool, detail: String) {
        let line = if detail.is_empty() { what.to_string() } else { format!("{what} ({detail})") };
        self.say(format!("{} {line}", if ok { "ok  " } else { "WARN" }));
        if !ok {
            self.warns.push(line);
        }
    }

    pub(crate) fn snap(&mut self, m: &Machine, name: &str) {
        self.shot += 1;
        m.snap(&format!("{}/{}{:02}-{name}.png", self.out, self.prefix, self.shot));
    }

    /// `s` on the screen now; snapshot either way.
    pub(crate) fn screen(&mut self, m: &Machine, what: &str, s: &str) -> bool {
        let ok = font::on_screen(m.lcd(), s);
        self.snap(m, &what.replace(' ', "-"));
        self.check(what, ok, if ok { String::new() } else { format!("{s:?} not on the LCD at {} ms", m.ms()) });
        ok
    }
}

/// A part of a run: its name and what it does with its own `Run` and emulated-time count. A part boots its own
/// machines from the app's bytes, so it shares nothing with the others.
pub(crate) type Part<'a> = (&'static str, Box<dyn FnOnce(&mut Run, &mut u64) -> Result<(), String> + Send + 'a>);

/// Run `parts` side by side, a thread each. The machines share only the stack paint record (machine.rs UNTOUCHED),
/// which is behind a lock. Each part's lines print once it and every part before it are done, in the given order, then
/// a line with its emulated and wall time. The first part's snapshots keep plain numbered names, the others' start with
/// the part's name. A part that halts (or panics) fails the check "the firmware keeps running" (the first part) or
/// "NAME: the firmware keeps running", and the others go on. The checks, failures, warnings and emulated time add up in
/// `t` and `emulated`.
pub(crate) fn run_parts(t: &mut Run, emulated: &mut u64, parts: Vec<Part>) {
    std::thread::scope(|s| {
        let out = t.out.clone();
        let running: Vec<_> = parts
            .into_iter()
            .enumerate()
            .map(|(i, (name, f))| {
                let out = out.clone();
                (i, name, s.spawn(move || {
                    let mut r = Run::new(&out);
                    r.prefix = if i == 0 { String::new() } else { format!("{name}-") };
                    r.lines = Some(Vec::new());
                    let mut e = 0u64;
                    let t0 = std::time::Instant::now();
                    let res = f(&mut r, &mut e);
                    (r, e, res, t0.elapsed().as_secs_f64())
                }))
            })
            .collect();
        for (i, name, h) in running {
            let label = if i == 0 { "the firmware keeps running".to_string() } else { format!("{name}: the firmware keeps running") };
            match h.join() {
                Ok((r, e, res, wall)) => {
                    for l in r.lines.into_iter().flatten() {
                        println!("{l}");
                    }
                    t.checks += r.checks;
                    t.fails.extend(r.fails);
                    t.warns.extend(r.warns);
                    *emulated += e;
                    if let Err(err) = res {
                        t.check(&label, false, format!("halt: {err}"));
                    }
                    println!("     ({name}: {:.1} s emulated in {wall:.1} s)", e as f64 / 1000.0);
                }
                Err(p) => {
                    let why = p.downcast_ref::<String>().cloned().or_else(|| p.downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or_default();
                    t.check(&label, false, format!("panic: {why}"));
                }
            }
        }
    });
}

/// The patch's name on the screen (the footer, PRESET's toast), else in the environment's bar: a patch loads with nothing
/// armed, and the footer then cuts a long name to show KEYS WIRED after it (#395). ENV opens and closes the environment.
fn patch_screen(t: &mut Run, m: &mut Machine, what: &str, name: &str) -> Result<bool, String> {
    if font::on_screen(m.lcd(), name) {
        return Ok(t.screen(m, what, name));
    }
    m.tap(ENV, 120, 500)?;
    let ok = t.screen(m, what, name);
    m.tap(ENV, 120, 500)?;
    Ok(ok)
}

/// Run up to `max` ms more until `s` shows (checked every 50 ms).
pub(crate) fn wait_text(m: &mut Machine, s: &str, max: u64) -> Result<bool, String> {
    let end = m.ms() + max;
    while m.ms() < end {
        if font::on_screen(m.lcd(), s) {
            return Ok(true);
        }
        m.run_for(50)?;
    }
    Ok(font::on_screen(m.lcd(), s))
}

/// After power-on the quick start shows over the first page (D-247): wait up to `max` ms for it, then HOME closes it
/// and the device page is drawn whole again. Whether it showed
pub(crate) fn quick_start(m: &mut Machine, max: u64) -> Result<bool, String> {
    let shown = wait_text(m, "QUICK START", max)?;
    if shown {
        m.tap(HOME, 120, 400)?;
    }
    Ok(shown)
}

/// Run up to `max` ms more until the device page's header is on the screen (a gold pixel, P_GOLD, the device's dash in
/// its 36 rows), checked every ms: the page is drawn top to bottom, the footer last.
fn wait_header(m: &mut Machine, max: u64) -> Result<bool, String> {
    let end = m.ms() + max;
    let up = |m: &Machine| m.lcd()[..240 * HEADER_ROWS].iter().any(|&p| p == 0xEDAB);
    while m.ms() < end && !up(m) {
        m.run_for(1)?;
    }
    Ok(up(m))
}

/// The CPU figure at the right of the top bar ("11%"), if one is drawn.
fn cpu_figure(m: &Machine) -> Option<u32> {
    (0..=100).rev().find(|n| [2, 3].iter().any(|&z| font::find(m.lcd(), &format!("{n}%"), z).is_some_and(|(x, y, ..)| y < 24 && x > 150)))
}

/// Peak of a note held for `hold` ms (from now).
pub(crate) fn note_peak(m: &mut Machine, key: u8, hold: u64) -> Result<i32, String> {
    let mk = m.mark();
    m.key(key, true);
    m.run_for(hold)?;
    m.key(key, false);
    Ok(m.peak_since(mk))
}

fn midi_note_peak(m: &mut Machine, note: u8, hold: u64) -> Result<i32, String> {
    let mk = m.mark();
    m.midi(&[0x90, note, 100], hold)?;
    let p = m.peak_since(mk);
    m.midi(&[0x80, note, 0], 0)?;
    Ok(p)
}

/// Wait for silence (a delay or reverb tail may ring): up to `max` ms, in 250 ms windows.
fn settles(m: &mut Machine, max: u64) -> Result<bool, String> {
    let end = m.ms() + max;
    while m.ms() < end {
        let mk = m.mark();
        m.run_for(250)?;
        if m.peak_since(mk) < QUIET {
            return Ok(true);
        }
    }
    Ok(false)
}

/// A preset-bank slot (firmware/src/slotstore.c): header at the sector start, the patch at +256.
pub(crate) fn slot_sector(slot: u32, name: &str, patch: &[u8], bad_crc: bool) -> Vec<u8> {
    let mut crc = 0xffffu32;
    for &b in patch {
        crc ^= (b as u32) << 8;
        for _ in 0..8 {
            crc = if crc & 0x8000 != 0 { ((crc << 1) ^ 0x1021) & 0xffff } else { (crc << 1) & 0xffff };
        }
    }
    if bad_crc {
        crc ^= 1;
    }
    let mut s = vec![0xffu8; 0x1000];
    let mut h = Vec::new();
    h.extend_from_slice(&0x4C53_314Du32.to_le_bytes()); // "M1SL"
    h.extend_from_slice(&slot.to_le_bytes());
    h.extend_from_slice(&(patch.len() as u32).to_le_bytes());
    h.extend_from_slice(&crc.to_le_bytes());
    let mut n = [0u8; 20];
    n[..name.len()].copy_from_slice(name.as_bytes());
    h.extend_from_slice(&n);
    h.extend_from_slice(&[0u8; 12]);
    s[..48].copy_from_slice(&h);
    s[256..256 + patch.len()].copy_from_slice(patch);
    s
}

/// `levels`: build/emu/levels.txt from web/scripts/emu-levels.ts (the reference engine's peak per factory patch);
/// `strict`: level differences fail the test too.
pub fn run(app: &[u8], out: &str, levels: Option<&str>, strict: bool) -> ExitCode {
    let _ = std::fs::create_dir_all(out);
    let mut t = Run::new(out);
    let t0 = std::time::Instant::now();
    let mut emulated = 0;
    // NAME, peak, and whether it has Steps tracks (PLAY around its note); an old two-field file reads as no tracks
    let levels: Vec<(String, i32, bool)> = levels
        .map(|txt| {
            txt.lines()
                .filter_map(|l| {
                    let mut f = l.split('\t');
                    Some((f.next()?.to_string(), f.next()?.trim().parse().ok()?, f.next().map_or(false, |s| s.trim() == "1")))
                })
                .collect()
        })
        .unwrap_or_default();
    // each part boots its own machines: they run side by side (run_parts), a thread each
    let presets = factory();
    let (p, l) = (&presets, &levels);
    let parts: Vec<Part> = vec![
        ("steps 1-7", Box::new(move |t: &mut Run, e: &mut u64| steps(app, t, e, l, p))),
        ("knobs", Box::new(move |t: &mut Run, e: &mut u64| knobs(app, t, e))),
        ("safety", Box::new(move |t: &mut Run, e: &mut u64| safety(app, t, e, p))),
        ("store", Box::new(move |t: &mut Run, e: &mut u64| store(app, t, e, p))),
        ("upgrade", Box::new(move |t: &mut Run, e: &mut u64| upgrade(app, t, e, p))),
        ("new-patch", Box::new(move |t: &mut Run, e: &mut u64| new_patch(app, t, e, p))),
        ("panel", Box::new(move |t: &mut Run, e: &mut u64| panel(app, t, e))),
        ("seq", Box::new(move |t: &mut Run, e: &mut u64| seq(app, t, e, p))),
        ("count-in", Box::new(move |t: &mut Run, e: &mut u64| count_in(app, t, e))),
        ("global-tempo", Box::new(move |t: &mut Run, e: &mut u64| global_tempo(app, t, e))),
        ("master-eq", Box::new(move |t: &mut Run, e: &mut u64| master_eq(app, t, e))),
        ("long-delay", Box::new(move |t: &mut Run, e: &mut u64| long_delay(app, t, e))),
        ("verona", Box::new(move |t: &mut Run, e: &mut u64| verona_hats(app, t, e, p))),
        ("pad-map", Box::new(move |t: &mut Run, e: &mut u64| pad_map(app, t, e, p))),
    ];
    run_parts(&mut t, &mut emulated, parts);
    let wall = t0.elapsed().as_secs_f64();
    println!("\n{} (every machine of the run; a stack's run ends where its deepest use began)", crate::machine::report(&crate::machine::untouched_all()));
    println!(
        "\n{} checks, {} failed, {} level warnings; {:.1} s emulated in {wall:.1} s; snapshots in {out}",
        t.checks,
        t.fails.len(),
        t.warns.len(),
        emulated as f64 / 1000.0
    );
    for f in &t.warns {
        println!("  WARN {f}");
    }
    for f in &t.fails {
        println!("  FAIL {f}");
    }
    if t.fails.is_empty() && (!strict || t.warns.is_empty()) { ExitCode::SUCCESS } else { ExitCode::FAILURE }
}

/// Within a factor of two (6 dB) of the reference level; quiet references (< 500) are not judged.
fn level_ok(got: i32, want: i32) -> bool {
    want < 500 || (got * 2 >= want && got <= want * 2)
}

/// The patch diagram (the strip at the right of the module page) as pixels.
fn diagram(m: &Machine) -> Vec<u16> {
    let fb = m.lcd();
    (24..220).flat_map(|y| (164..240).map(move |x| fb[y * 240 + x])).collect()
}

/// HOME held + PRESET (#395): the next / previous patch; HOME's release then goes nowhere
fn patch_turn(m: &mut Machine, clicks: i32, after: u64) -> Result<(), String> {
    m.key(HOME, true);
    m.run_for(100)?;
    m.turn(PRESET, clicks, 100)?;
    m.key(HOME, false);
    m.run_for(after)
}

/// Back to a device page from wherever: HOME taps (a tap closes the menu, another a page it opened; on a device page
/// it moves to the device's first page or the patch's home page, #391, and the footer shows on every device page)
fn go_home(m: &mut Machine) -> Result<(), String> {
    for _ in 0..4 {
        if font::on_screen(m.lcd(), DEVICE_PAGE) {
            return Ok(());
        }
        m.tap(HOME, 120, 400)?;
    }
    Ok(())
}

/// The bank for the safety steps: slot 0 a patch far over the CPU budget with eight parts (web/scripts/emu-patches.ts),
/// slot 1 one with nothing to drop, slot 2 a factory patch.
fn heavy_bank(presets: &[(String, Vec<u8>)]) -> Result<Vec<u8>, String> {
    let read = |f: &str| std::fs::read(format!("build/emu/{f}")).map_err(|e| format!("build/emu/{f}: {e} (run web/scripts/emu-patches.ts)"));
    let mut flash = crate::machine::installed_flash();
    for (slot, name, patch) in [(0u32, "EMU HEAVY POLY", read("heavy-poly.m1p")?), (1, "EMU HEAVY MONO", read("heavy-mono.m1p")?), (2, "EMU LIGHT", presets[1].1.clone())] {
        let at = 0xA0000 + slot as usize * 0x1000;
        flash[at..at + 0x1000].copy_from_slice(&slot_sector(slot, name, &patch, false));
    }
    Ok(flash)
}

/// A record of the bank (firmware/src/slotstore.c): header ("M1S2", id, sequence number, length, CRC, name) at the start
/// of a sector, the data from +256. `torn`: the data without the header (a write cut before its commit).
pub(crate) fn record(id: u32, seq: u32, name: &str, data: &[u8], torn: bool) -> Vec<u8> {
    let mut crc = 0xffffu32;
    for &b in data {
        crc ^= (b as u32) << 8;
        for _ in 0..8 {
            crc = if crc & 0x8000 != 0 { ((crc << 1) ^ 0x1021) & 0xffff } else { (crc << 1) & 0xffff };
        }
    }
    let mut s = vec![0xffu8; 0x1000];
    if !torn {
        let mut h = Vec::new();
        h.extend_from_slice(&0x3253_314Du32.to_le_bytes()); // "M1S2"
        h.extend_from_slice(&id.to_le_bytes());
        h.extend_from_slice(&seq.to_le_bytes());
        h.extend_from_slice(&(data.len() as u32).to_le_bytes());
        h.extend_from_slice(&crc.to_le_bytes());
        let mut n = [0u8; 20];
        n[..name.len()].copy_from_slice(name.as_bytes());
        h.extend_from_slice(&n);
        h.extend_from_slice(&[0u8; 8]);
        s[..48].copy_from_slice(&h);
    }
    s[256..256 + data.len()].copy_from_slice(data);
    s
}

/// The first boot writes the factory patches. (The bank's power-loss rules, #74, are the host's: patstore_test.c and
/// patlink_test.c cut a write at every byte, D-1159.)
fn store(app: &[u8], t: &mut Run, emulated: &mut u64, presets: &[(String, Vec<u8>)]) -> Result<(), String> {
    let mut m = Machine::boot(app, None);
    let quick = quick_start(&mut m, 9000)?;
    t.check("store: the quick start over the first boot's page (D-247)", quick, String::new());
    let written = wait_text(&mut m, "FACTORY BANK WRITTEN", 1000)?;
    t.check("store: the first boot writes the factory bank (said once the quick start closes)", written, String::new());
    m.run_for(1000)?;                          // (it holds the bar for 2 s: the first full redraw must not wipe it)
    t.screen(&m, "store: the boot message stays up", "FACTORY BANK WRITTEN");
    wait_text(&mut m, DEVICE_PAGE, 9000)?;
    m.run_for(2500)?;
    t.screen(&m, "store: factory slot 0 plays", &presets[0].0);
    let last = presets.len() - 1;
    m.midi(&[0xC0, last as u8], 500)?;
    t.screen(&m, "store: the last factory slot", &presets[last].0);
    *emulated += m.ms();
    flash_chips(app, t, emulated, presets)
}

/// The flash chips (#739): a UC25HQ80 (JEDEC B3 60 14) stores as the Puya does (the first boot writes the factory bank, a
/// restart reads it back); an unknown chip is left alone (NO FLASH ID, nothing written).
fn flash_chips(app: &[u8], t: &mut Run, emulated: &mut u64, presets: &[(String, Vec<u8>)]) -> Result<(), String> {
    let mut m = Machine::boot_jedec(app, None, Some(0xB3_6014));
    quick_start(&mut m, 9000)?;
    let written = wait_text(&mut m, "FACTORY BANK WRITTEN", 1000)?;
    t.check("flash chips: a UC25HQ80 takes the first boot's factory bank (#739)", written, String::new());
    t.check("flash chips: a UC25HQ80 is a known chip", !font::on_screen(m.lcd(), "NO FLASH ID"), String::new());
    wait_text(&mut m, DEVICE_PAGE, 9000)?;
    m.run_for(500)?;
    let f = m.flash();
    t.check("flash chips: the UC25HQ80's bank holds factory slot 0", bank_record(&f, 0).map(|r| r.1) == Some(presets[0].1.clone()), String::new());
    *emulated += m.ms();
    let mut m = Machine::boot_jedec(app, Some(&f), Some(0xB3_6014));
    quick_start(&mut m, 9000)?;
    wait_text(&mut m, DEVICE_PAGE, 9000)?;
    m.run_for(500)?;
    t.check("flash chips: a UC25HQ80 reads its bank back after a restart", !font::on_screen(m.lcd(), "FACTORY BANK WRITTEN"), String::new());
    let last = presets.len() - 1;
    m.midi(&[0xC0, last as u8], 500)?;
    t.screen(&m, "flash chips: the UC25HQ80's last factory slot", &presets[last].0);
    *emulated += m.ms();

    let mut m = Machine::boot_jedec(app, None, Some(0xEF_4014));   // a Winbond W25Q80: not a known chip
    quick_start(&mut m, 9000)?;                                      // (the boot message waits for the quick start to close)
    let shown = wait_text(&mut m, "NO FLASH ID", 3000)?;
    t.check("flash chips: an unknown chip says NO FLASH ID (#72)", shown, String::new());
    m.run_for(500)?;
    t.check("flash chips: nothing written to an unknown chip", m.flash() == crate::machine::installed_flash(), String::new());
    *emulated += m.ms();
    Ok(())
}

/// The newest record of `id` in the bank (firmware/src/slotstore.c: 66 sectors, "M1S2" records): (sequence number, data)
pub(crate) fn bank_record(f: &[u8], id: u32) -> Option<(u32, Vec<u8>)> {
    let word = |a: usize| u32::from_le_bytes(f[a..a + 4].try_into().unwrap());
    (0..66usize)
        .map(|i| if i < 2 { 0x97000 + i * 0x1000 } else { 0xA0000 + (i - 2) * 0x1000 })
        .filter(|&a| word(a) == 0x3253_314D && word(a + 4) == id)
        .map(|a| (word(a + 8), f[a + 256..a + 256 + word(a + 12) as usize].to_vec()))
        .max_by_key(|r| r.0)
}

/// The name of the newest record of `id` in the bank (its header's 20 bytes, NUL padded)
pub(crate) fn bank_name(f: &[u8], id: u32) -> Option<String> {
    let word = |a: usize| u32::from_le_bytes(f[a..a + 4].try_into().unwrap());
    (0..66usize)
        .map(|i| if i < 2 { 0x97000 + i * 0x1000 } else { 0xA0000 + (i - 2) * 0x1000 })
        .filter(|&a| word(a) == 0x3253_314D && word(a + 4) == id)
        .max_by_key(|&a| word(a + 8))
        .map(|a| String::from_utf8_lossy(&f[a + 20..a + 40]).trim_end_matches('\0').to_string())
}

/// An earlier structure of a factory engine and its row count (web/src/preset-migrations.json's first entry): firmware up
/// to 1.28 moved its user presets at the first boot after an update; from 1.29 they stay as they are (D-865)
fn earlier_structure() -> Option<(u32, usize)> {
    let t = crate::repo::text("web/src/preset-migrations.json");
    let at = t.find('"')? + 1;
    let structure = u32::from_str_radix(t.get(at..at + 8)?, 16).ok()?;
    let n = t[at..].split("\"n\":").nth(1)?.split(|c: char| !c.is_ascii_digit()).next()?.parse().ok()?;
    Some((structure, n))
}

/// CRC-16 (CCITT, 0xFFFF): proto.c m1_crc16
fn crc16(data: &[u8]) -> u16 {
    let mut crc = 0xffffu32;
    for &b in data {
        crc ^= (b as u32) << 8;
        for _ in 0..8 {
            crc = if crc & 0x8000 != 0 { ((crc << 1) ^ 0x1021) & 0xffff } else { (crc << 1) & 0xffff };
        }
    }
    crc as u16
}

/// The preset store (firmware/src/presetstore.c): 7 sectors from 0x99000, 10 slots of 384 bytes each; a slot is a 32-byte
/// header (magic "PRS1", or "PRS2" for a record's second slot, sequence number, structure, value count, CRC-16, name) and
/// up to 88 Q16 values. A preset of more takes two slots of one sector. Written into `sec`'s first slots.
/// (`at`: the store's slot of the record, 0..69 (ten a sector, below the bank at 0xA0000); a tail goes into the next slot)
fn preset_record(f: &mut [u8], at: usize, seq: u32, structure: u32, name: &str, vals: &[i32]) {
    let bytes = |v: &[i32]| v.iter().flat_map(|x| x.to_le_bytes()).collect::<Vec<u8>>();
    let (sec, base) = (at / 10, at % 10);
    let slot = |f: &mut [u8], k: usize, magic: u32, n: usize, crc: u16, v: &[i32]| {
        let at = 0x99000 + sec * 0x1000 + (base + k) * 384;
        let mut h = Vec::new();
        h.extend_from_slice(&magic.to_le_bytes());
        h.extend_from_slice(&seq.to_le_bytes());
        h.extend_from_slice(&structure.to_le_bytes());
        h.extend_from_slice(&(n as u16).to_le_bytes());
        h.extend_from_slice(&crc.to_le_bytes());
        let mut nm = [0u8; 16];
        nm[..name.len()].copy_from_slice(name.as_bytes());
        h.extend_from_slice(&nm);
        f[at..at + 32].copy_from_slice(&h);
        let b = bytes(v);
        f[at + 32..at + 32 + b.len()].copy_from_slice(&b);
    };
    let first = vals.len().min(88);
    if vals.len() > 88 {
        slot(f, 1, 0x3253_5250, vals.len() - 88, crc16(&bytes(&vals[88..])), &vals[88..]);
    }
    slot(f, 0, 0x3153_5250, vals.len(), crc16(&bytes(vals)), &vals[..first]);
}

/// The live presets in the store: (structure, name, values)
fn preset_records(f: &[u8]) -> Vec<(u32, String, Vec<i32>)> {
    let word = |a: usize| u32::from_le_bytes(f[a..a + 4].try_into().unwrap());
    let vals = |a: usize, n: usize| (0..n).map(|k| word(a + 32 + 4 * k) as i32).collect::<Vec<i32>>();
    let mut out = Vec::new();
    for i in 0..70usize {
        let at = 0x99000 + (i / 10) * 0x1000 + (i % 10) * 384;
        if word(at) != 0x3153_5250 {
            continue;
        }
        let (seq, st, n) = (word(at + 4), word(at + 8), (word(at + 12) & 0xffff) as usize);
        let name = String::from_utf8_lossy(&f[at + 16..at + 32]).trim_end_matches('\0').to_string();
        let mut v = vals(at, n.min(88));
        if n > 88 {
            let tail = (0..10usize).map(|k| 0x99000 + (i / 10) * 0x1000 + k * 384).find(|&t| word(t) == 0x3253_5250 && word(t + 4) == seq);
            match tail {
                Some(t) => v.extend(vals(t, n - 88)),
                None => continue,
            }
        }
        out.push((st, name, v));
    }
    out
}

/// The bank's slots (slotstore.c bank_slots: 60 once the pattern store has its 4 sectors, which every smoke bank leaves room for)
const SLOTS: u32 = 60;

/// presets.h FACTORY_SET_ID: today's factory set
fn factory_set_id() -> u32 {
    let hex = PRESETS_H.split("#define FACTORY_SET_ID 0x").nth(1).and_then(|s| s.split('u').next()).expect("FACTORY_SET_ID");
    u32::from_str_radix(hex, 16).expect("FACTORY_SET_ID")
}

/// presets.h RELEASED_SETS: (set id, which of today's factory patches it had by name, bit n: PRESET_LIST[n])
fn released_sets() -> Vec<(u32, u64)> {
    let list = &PRESETS_H[PRESETS_H.find("RELEASED_SETS[").expect("RELEASED_SETS")..];
    list.lines().skip(1).map_while(|l| l.trim().strip_prefix("{0x")).map(|r| {
        let (set, has) = r.split_once(", 0x").expect("RELEASED_SETS row");
        (u32::from_str_radix(set.trim_end_matches('u'), 16).expect("set"), u64::from_str_radix(has.split("ull").next().unwrap(), 16).expect("has"))
    }).collect()
}

/// The factory patches (bit n: `presets[n]`) a slot named one of `names` holds by name (main.c bank_add)
fn factory_named(names: &[&str], presets: &[(String, Vec<u8>)]) -> u64 {
    presets.iter().enumerate().filter(|(_, p)| names.contains(&p.0.as_str())).fold(0, |a, (i, _)| a | 1 << i)
}

/// What an update does for a bank brought to factory set `set`, as firmware/src/bank_new.h bn_new and bn_plan do: `used`
/// the occupied slots, `named` the factory patches a slot holds by name. (factory index, slot) of each patch placed, in
/// factory order, and how many found no empty slot
fn bank_plan(set: u32, mut used: u64, named: u64, presets: &[(String, Vec<u8>)]) -> (Vec<(usize, u32)>, u32) {
    let n = presets.len();
    let all = if n >= 64 { !0u64 } else { (1u64 << n) - 1 };
    let sets = released_sets();
    let new = if set == factory_set_id() {
        0
    } else {
        sets.iter().find(|s| s.0 == set).map_or(all & !sets.iter().fold(0, |a, s| a | s.1), |s| all & !s.1)
    };
    let todo = new & !named;
    let mut slot = vec![None; n];
    for i in 0..n {
        if todo >> i & 1 == 1 && (i as u32) < SLOTS && used >> i & 1 == 0 {
            slot[i] = Some(i as u32);
            used |= 1 << i;
        }
    }
    let (mut placed, mut skipped) = (Vec::new(), 0);
    for i in (0..n).filter(|i| todo >> i & 1 == 1) {
        if slot[i].is_none() {
            match (0..SLOTS).find(|&s| used >> s & 1 == 0) {
                Some(s) => {
                    slot[i] = Some(s);
                    used |= 1 << s;
                }
                None => {
                    skipped += 1;
                    continue;
                }
            }
        }
        placed.push((i, slot[i].unwrap()));
    }
    (placed, skipped)
}

/// What the bar says once about `bank_plan`'s result (bank_new.h bn_msg, at most 26 characters), if anything
fn bank_msg(placed: &[(usize, u32)], skipped: u32, presets: &[(String, Vec<u8>)]) -> Option<String> {
    let msg = match (skipped, placed) {
        (1, _) => "NO FREE SLOT FOR NEW PATCH".to_string(),
        (k, _) if k > 1 => format!("NO FREE SLOT: {k} SKIPPED"),
        (_, []) => return None,
        (_, [(i, s)]) => {
            let name = &presets[*i].0;
            let n = name.len() + if *s >= 9 { 4 } else { 3 };
            format!("{}{}. {name}", if n + 11 > 26 { "NEW: " } else { "NEW PATCH: " }, s + 1)
        }
        (_, p) => format!("{} NEW PATCHES ADDED", p.len()),
    };
    Some(msg.chars().take(26).collect())
}

/// After an update that changed the factory set but not the format (#441, D-887): a bank from 1.6.0 (a 12-byte settings
/// record at today's format, no factory set) with slot 0 a released copy of a factory-region patch under its name
/// (released_cases.h: untouched since a release wrote it), slot 1 an edited copy of it under another name and slot 2
/// today's third factory patch. The boot gives slot 0 today's patch of that name, in place, keeps the other two as they
/// are, and stores the factory set (settings bytes 13..15); the factory patches 1.6.0 did not have by name (presets.h
/// RELEASED_SETS, #630) go where bank_new.h puts them, and the bar says so, then FACTORY PATCHES UPDATED; the next boot
/// rewrites and adds nothing. The same boot moves the user presets of earlier engine structures to today's, with the
/// values the editor gives them (D-865).
fn upgrade(app: &[u8], t: &mut Run, emulated: &mut u64, presets: &[(String, Vec<u8>)]) -> Result<(), String> {
    let (name, old) = released_cases().pop().ok_or("no released case")?;
    let today = presets.iter().find(|p| p.0 == name).map(|p| p.1.clone()).ok_or("the released case is not a factory patch")?;
    let (third, kept) = presets.get(2).cloned().ok_or("no third factory patch")?;
    let version: u8 = crate::repo::text("firmware/src/engine.h").split("#define ENG_PATCH_VERSION ").nth(1).and_then(|s| s.split_whitespace().next()?.parse().ok()).ok_or("ENG_PATCH_VERSION")?;
    let set_id = factory_set_id();
    let (plan, skipped) = bank_plan(0, 0b111, factory_named(&[&name, "MY COPY", &third], presets), presets);
    let Some(bar) = bank_msg(&plan, skipped, presets) else {
        t.check("upgrade: a factory patch new since 1.6.0 (RELEASED_SETS)", false, String::new());
        return Ok(());
    };
    let mut edited = old.clone();
    let last = edited.len() - 1;
    edited[last] ^= 1;
    let mut flash = crate::machine::installed_flash();
    let put = |f: &mut Vec<u8>, at: usize, s: Vec<u8>| f[at..at + 0x1000].copy_from_slice(&s);
    put(&mut flash, 0xA0000, record(0, 1, &name, &old, false));
    put(&mut flash, 0xA1000, record(1, 2, "MY COPY", &edited, false));
    put(&mut flash, 0xA2000, record(2, 3, &third, &kept, false));
    // 1.6.0's settings record: version 1, slot 2, octave 0, LEDs, accel, CPU bar, clock in, program change, channel,
    // MIDI out, the bank's format (today's), module 0
    put(&mut flash, 0xA3000, record(64, 4, "", &[1, 2, 8, 0, 1, 0, 0, 0, 0, 1, version, 0], false));
    // a user preset stored for an earlier structure of a factory engine (D-865): firmware up to 1.28 moved it at this boot;
    // from 1.29 it stays as it is (the editor moves it)
    let (old_st, old_n) = earlier_structure().ok_or("no earlier structure in web/src/preset-migrations.json")?;
    let old_vals: Vec<i32> = (0..old_n as i32).map(|k| k * 8192).collect();
    preset_record(&mut flash, 0, 100, old_st, "MY PRESET", &old_vals);
    let mut m = Machine::boot(app, Some(&flash));
    quick_start(&mut m, 9000)?;
    let said = wait_text(&mut m, &bar, 1000)?;
    t.check(&format!("upgrade: the patches new since 1.6.0 are added, said once ({bar}, #630)"), said, String::new());
    let updated = wait_text(&mut m, "FACTORY PATCHES UPDATED", 6000)?;
    t.check("upgrade: then the bar says FACTORY PATCHES UPDATED", updated, String::new());
    wait_text(&mut m, DEVICE_PAGE, 9000)?;
    m.run_for(2500)?;
    // (the footer names the sound by its engines' presets since firmware 1.34, D-1694: the environment's bar names the patch)
    patch_screen(t, &mut m, "upgrade: boot opens the settings record's slot", &third)?;
    let f = m.flash();
    *emulated += m.ms();
    let s0 = bank_record(&f, 0).ok_or("slot 0 gone")?;
    t.check(&format!("upgrade: the untouched released {name} has today's patch, in its slot (D-887)"), s0.0 > 1 && s0.1 == today, format!("sequence {}, {} bytes, format {}", s0.0, s0.1.len(), s0.1[1]));
    t.check("upgrade: the slot keeps its name", bank_name(&f, 0).as_deref() == Some(name.as_str()), format!("{:?}", bank_name(&f, 0)));
    let s1 = bank_record(&f, 1).ok_or("slot 1 gone")?;
    t.check("upgrade: the edited copy stays as it is", s1 == (2, edited.clone()), format!("sequence {}", s1.0));
    let s2 = bank_record(&f, 2).ok_or("slot 2 gone")?;
    t.check("upgrade: a slot holding today's patch is not rewritten", s2 == (3, kept.clone()), format!("sequence {}", s2.0));
    for &(i, s) in &plan {
        t.check(&format!("upgrade: {} in slot {s} (the FM-1's {}), today's bytes", presets[i].0, s + 1), bank_record(&f, s).is_some_and(|r| r.1 == presets[i].1), String::new());
    }
    t.check("upgrade: nothing else is added", (3..SLOTS).filter(|&s| !plan.iter().any(|p| p.1 == s)).all(|s| bank_record(&f, s).is_none()), String::new());
    let set = bank_record(&f, 64).ok_or("settings gone")?.1;
    let got = if set.len() >= 16 { set[13] as u32 | (set[14] as u32) << 8 | (set[15] as u32) << 16 } else { 0 };
    let store = preset_records(&f);
    t.check(&format!("upgrade: a user preset of an earlier engine structure ({old_st:08x}) stays as it is (D-865)"),
        store == vec![(old_st, "MY PRESET".to_string(), old_vals.clone())], format!("{} presets", store.len()));
    t.check("upgrade: the settings record keeps the factory set (16 bytes, 13..15)", set.len() == 16 && got == set_id && set[1] == 2, format!("{} bytes, set {got:06x}, FACTORY_SET_ID {set_id:06x}", set.len()));
    let mut m = Machine::boot(app, Some(&f));
    quick_start(&mut m, 9000)?;
    let again = wait_text(&mut m, &bar, 2500)? || wait_text(&mut m, "FACTORY PATCHES UPDATED", 10)?;
    wait_text(&mut m, DEVICE_PAGE, 9000)?;
    t.check("upgrade: the next boot rewrites nothing", !again && m.flash() == f, String::new());
    *emulated += m.ms();
    Ok(())
}

/// A factory patch new in this firmware (#630): a bank from 1.9.1 (its factory set in the settings record) with slots 0..2
/// holds the first three factory patches. The boot puts the factory patches 1.9.1 did not have (presets.h RELEASED_SETS)
/// where bank_new.h does (each into its own slot), says so once (bn_msg), and the first one's slot loads it; the next
/// boot adds nothing. With a patch of the owner's in the first one's own slot, it goes into the first empty slot and the
/// owner's slot stays as it is.
fn new_patch(app: &[u8], t: &mut Run, emulated: &mut u64, presets: &[(String, Vec<u8>)]) -> Result<(), String> {
    const SET_191: u32 = 0xb9a4a8; // 1.9.1's factory set
    let version: u8 = crate::repo::text("firmware/src/engine.h").split("#define ENG_PATCH_VERSION ").nth(1).and_then(|s| s.split_whitespace().next()?.parse().ok()).ok_or("ENG_PATCH_VERSION")?;
    let names: Vec<&str> = presets.iter().take(3).map(|p| p.0.as_str()).collect();
    let named = factory_named(&names, presets);
    let (plan, skipped) = bank_plan(SET_191, 0b111, named, presets);
    let (Some(bar), Some(&(first, own))) = (bank_msg(&plan, skipped, presets), plan.first()) else {
        t.check("new patch: a factory patch new since 1.9.1 (RELEASED_SETS)", false, String::new());
        return Ok(());
    };
    let (plan_taken, skipped_taken) = bank_plan(SET_191, 0b111 | 1 << own, named, presets);
    let bar_taken = bank_msg(&plan_taken, skipped_taken, presets).unwrap_or_default();
    let put = |f: &mut Vec<u8>, at: usize, s: Vec<u8>| f[at..at + 0x1000].copy_from_slice(&s);
    let bank = |own_taken: bool| {
        let mut flash = crate::machine::installed_flash();
        for i in 0..3usize {
            put(&mut flash, 0xA0000 + i * 0x1000, record(i as u32, 1 + i as u32, &presets[i].0, &presets[i].1, false));
        }
        if own_taken {
            put(&mut flash, 0xA3000, record(own, 4, "MY PATCH", &presets[1].1, false));
        }
        // 1.9.1's settings record: slot 0, octave 0, today's format, module 0, count-in off, factory set b9a4a8
        put(&mut flash, 0xA4000, record(64, 5, "", &[1, 0, 8, 0, 1, 0, 0, 0, 0, 1, version, 0, 0, 0xa8, 0xa4, 0xb9], false));
        flash
    };
    let mut m = Machine::boot(app, Some(&bank(false)));
    quick_start(&mut m, 9000)?;
    let said = wait_text(&mut m, &bar, 1000)?;
    t.check(&format!("new patch: a bank from 1.9.1 gets the patches new since, said once ({bar})"), said, String::new());
    wait_text(&mut m, DEVICE_PAGE, 9000)?;
    m.run_for(2500)?;
    let f = m.flash();
    for &(i, s) in &plan {
        t.check(&format!("new patch: {} in its slot ({s}, the FM-1's {}), today's bytes", presets[i].0, s + 1), bank_record(&f, s).is_some_and(|r| r.1 == presets[i].1), String::new());
    }
    t.check("new patch: slots 0..2 untouched, none other added", (0..3u32).all(|i| bank_record(&f, i).is_some_and(|r| r.0 == 1 + i)) && (3..SLOTS).filter(|&s| !plan.iter().any(|p| p.1 == s)).all(|s| bank_record(&f, s).is_none()), String::new());
    m.midi(&[0xC0, own as u8], 500)?;
    t.screen(&m, &format!("new patch: slot {} loads {}", own + 1, presets[first].0), &presets[first].0);
    *emulated += m.ms();
    let mut m = Machine::boot(app, Some(&f));
    quick_start(&mut m, 9000)?;
    let again = wait_text(&mut m, &bar, 2500)?;
    wait_text(&mut m, DEVICE_PAGE, 9000)?;
    t.check("new patch: the next boot adds and says nothing", !again && m.flash() == f, String::new());
    *emulated += m.ms();

    let mut m = Machine::boot(app, Some(&bank(true)));
    quick_start(&mut m, 9000)?;
    let said = wait_text(&mut m, &bar_taken, 1000)?;
    t.check(&format!("new patch: its own slot taken: the first empty one, said ({bar_taken})"), said, String::new());
    wait_text(&mut m, DEVICE_PAGE, 9000)?;
    let f = m.flash();
    t.check(&format!("new patch: the owner's slot {own} stays as it is"), bank_record(&f, own).is_some_and(|r| r.0 == 4 && r.1 == presets[1].1), String::new());
    for &(i, s) in &plan_taken {
        t.check(&format!("new patch: {} in slot {s}", presets[i].0), bank_record(&f, s).is_some_and(|r| r.1 == presets[i].1), String::new());
    }
    *emulated += m.ms();
    Ok(())
}

/// The patch buttons (#60): a held button (FX) opens a VCA while held; a switching one (ARP, saved on) flips on each press.
fn panel(app: &[u8], t: &mut Run, emulated: &mut u64) -> Result<(), String> {
    let patch = std::fs::read("build/emu/panel.m1p").map_err(|e| format!("build/emu/panel.m1p: {e} (run web/scripts/emu-patches.ts)"))?;
    let mut flash = crate::machine::installed_flash();
    flash[0xA0000..0xA1000].copy_from_slice(&slot_sector(0, "EMU PANEL", &patch, false));
    let mut m = Machine::boot(app, Some(&flash));
    quick_start(&mut m, 9000)?;
    wait_text(&mut m, DEVICE_PAGE, 9000)?;
    m.run_for(2500)?;
    t.screen(&m, "panel: the patch loads", "EMU PANEL");
    let hold = |m: &mut Machine, fx: bool| -> Result<i32, String> {
        m.midi(&[0x90, 60, 100], 0)?;
        if fx { m.key(FX, true); }
        m.run_for(300)?;
        let mk = m.mark();
        m.run_for(300)?;
        let p = m.peak_since(mk);
        if fx { m.key(FX, false); }
        m.midi(&[0x80, 60, 0], 300)?;
        Ok(p)
    };
    let p = hold(&mut m, false)?;
    t.check("panel: silent while FX is not held", p < QUIET, format!("peak {p}"));
    let p = hold(&mut m, true)?;
    t.check("panel: FX held opens the VCA (ARP saved on)", p > LOUD, format!("peak {p}"));
    m.tap(ARP, 120, 300)?;
    let p = hold(&mut m, true)?;
    t.check("panel: ARP switched off closes the second VCA", p < QUIET, format!("peak {p}"));
    m.tap(ARP, 120, 300)?;
    let p = hold(&mut m, true)?;
    t.check("panel: ARP switched on again", p > LOUD, format!("peak {p}"));
    *emulated += m.ms();
    Ok(())
}

/// The Delay's line in each of the two line areas (#273, #651; web/scripts/emu-patches.ts): a 700 ms one (the pool's
/// area) and a 290 ms one (.lowram's), plain and ping-pong, a short burst on a note. Every 128-frame block of each echo
/// is checked against the same block of the note itself, heard in the same run, at exactly the Delay's time: a hole
/// (#651: a flash write in the middle of the echo stopped the sound for two blocks) or a misplaced echo fails, not only
/// the first arrival. Plain: the note on the right, the echo on the left (as loud); ping-pong (mix and feedback 0.5): the
/// note on both sides, then left (as loud), right (half), left (a quarter), the Delay's time apart.
fn long_delay(app: &[u8], t: &mut Run, emulated: &mut u64) -> Result<(), String> {
    // (engine.c dly_samples and m_delay's time in samples; ping-pong plays up to half the line)
    let line = |ms: u32| 2 * ((ms * AUDIO_RATE + 1999) / 2000) + 60;
    for (file, name, ms, pp) in [
        ("long-delay.m1p", "EMU LONG DELAY", 700u32, false),
        ("long-delay-pp.m1p", "EMU LONG PINGPONG", 700, true),
        ("low-delay.m1p", "EMU LOW DELAY", 290, false),
        ("low-delay-pp.m1p", "EMU LOW PINGPONG", 290, true),
    ] {
        let patch = std::fs::read(format!("build/emu/{file}")).map_err(|e| format!("build/emu/{file}: {e} (run web/scripts/emu-patches.ts)"))?;
        let mut flash = crate::machine::installed_flash();
        flash[0xA0000..0xA1000].copy_from_slice(&slot_sector(0, name, &patch, false));
        let mut m = Machine::boot(app, Some(&flash));
        quick_start(&mut m, 9000)?;
        wait_text(&mut m, DEVICE_PAGE, 9000)?;
        m.run_for(2500)?;
        patch_screen(t, &mut m, &format!("long delay: {name} loads"), name)?;   // (the footer cuts the name before KEYS WIRED)
        let mk = m.mark();
        m.midi(&[0x90, 60, 100], 60)?;
        m.midi(&[0x80, 60, 0], 3 * ms as u64 + 400)?;
        let a = &m.audio[mk..];
        let side = |ch: usize| -> Vec<i32> { a.iter().skip(ch).step_by(2).map(|s| (*s as i32).abs()).collect() };
        let (l, r) = (side(0), side(1));
        let d = ((ms * AUDIO_RATE + 500) / 1000).min(if pp { line(ms) / 2 - 1 } else { line(ms) - 1 }) as usize;
        // the note: from its first sample, its blocks down to 1/64 of its loudest (the echoes as quiet as 1/4 of it stay
        // clear of the output's 16-bit steps)
        let dry = if pp { &l } else { &r };
        let Some(t0) = dry.iter().position(|&s| s > 0) else {
            t.check(&format!("long delay: {name}: the note sounds"), false, String::new());
            continue;
        };
        let blk = |v: &[i32], at: usize| v.get(at..(at + 128).min(v.len())).map_or(0, |b| b.iter().copied().max().unwrap_or(0));
        let top = (0..64).map(|k| blk(dry, t0 + 128 * k)).max().unwrap_or(0);
        let n = (0..64).take_while(|&k| k < 4 || blk(dry, t0 + 128 * k) * 64 >= top).count();
        // (plain: the left has only the echo; ping-pong: after the note, nothing over its quietest block checked)
        let (from, floor) = if pp { (t0 + 128 * n, top / 64) } else { (0, 0) };
        let early = (from..t0 + d).find(|&i| l.get(i).is_none_or(|&s| s > floor) || pp && r.get(i).is_none_or(|&s| s > floor));
        t.check(&format!("long delay: {name}: nothing before the first echo but the note"), early.is_none(), early.map_or(String::new(), |e| format!("sound at sample {e}, the note from {t0}")));
        let echoes: Vec<(&str, &[i32], usize, i32)> = if pp {
            vec![("left echo", &l, d, 1), ("right echo", &r, 2 * d, 2), ("second left echo", &l, 3 * d, 4)]
        } else {
            vec![("echo", &l, d, 1)]
        };
        for (what, v, lag, div) in echoes {
            let bad = (0..n).find_map(|k| {
                let (want, got) = (blk(dry, t0 + 128 * k) / div, blk(v, t0 + lag + 128 * k));
                ((got - want).abs() > want / 8 + 4).then_some(format!("block {k} of {n}: peak {got}, the note's {want}"))
            });
            t.check(
                &format!("long delay: {name}'s {what}: every block of it, {} ms after the note{}", lag as u64 * 1000 / AUDIO_RATE as u64, if div > 1 { format!(", 1/{div} as loud") } else { String::new() }),
                bad.is_none(),
                bad.unwrap_or_default(),
            );
        }
        *emulated += m.ms();
    }
    Ok(())
}

/// Verona Drum 1's hi-hat (the 1.10 early check, D-866; the whole DRM1 MKIV, D-899): stopped, black key 6 (HI HAT 1's row,
/// its TRIG open as made) rings for its DECAY; G4 over MIDI (HH 1 CL, the second Drum map's closed row) sent 20 ms later
/// while black key 6 is still down cuts it (a closed hit dies in 45 ms); the other way round, black key 6 pressed 20 ms
/// after the closed note while that is still down rings open. Both are held for 300 ms; the peak is read 100..200 ms
/// after the first press (the open hat is still loud there, a closed one is gone).
fn verona_hats(app: &[u8], t: &mut Run, emulated: &mut u64, presets: &[(String, Vec<u8>)]) -> Result<(), String> {
    let Some(slot) = presets.iter().position(|(n, _)| n.starts_with("VERONA") && !n.ends_with(" XL")) else {
        t.check("verona: the factory Verona Drum 1 is there", false, String::new());
        return Ok(());
    };
    const OPEN: u8 = 27; // F#4, black key 6: HI HAT 1
    const CLOSED: u8 = 67; // G4 over MIDI: HH 1 CL
    let mut m = Machine::boot(app, None);
    quick_start(&mut m, 9000)?;
    wait_text(&mut m, DEVICE_PAGE, 9000)?;
    m.run_for(2500)?;
    m.midi(&[0xC0, slot as u8], 500)?;
    t.screen(&m, "verona: Verona Drum 1 loads", &presets[slot].0);
    m.run_for(1500)?;
    /// the open hat's key, or the closed hat's MIDI note, down or up
    fn hit(m: &mut Machine, closed: bool, down: bool) -> Result<(), String> {
        if closed {
            m.midi(&[if down { 0x90 } else { 0x80 }, CLOSED, if down { 100 } else { 0 }], 0)
        } else {
            m.key(OPEN, down);
            Ok(())
        }
    }
    // the first down, the second (if any) 20 ms later, both held to 300 ms: the peak 100..200 ms after the first press
    let tail = |m: &mut Machine, first: bool, then: Option<bool>| -> Result<i32, String> {
        hit(m, first, true)?;
        m.run_for(20)?;
        if let Some(k) = then {
            hit(m, k, true)?;
        }
        m.run_for(80)?;
        let mk = m.mark();
        m.run_for(100)?;
        let p = m.peak_since(mk);
        m.run_for(100)?;
        hit(m, false, false)?;
        hit(m, true, false)?;
        m.run_for(1500)?; // (the open hat dies away)
        Ok(p)
    };
    let ringing = tail(&mut m, false, None)?;
    let cut = tail(&mut m, false, Some(true))?;
    let closed = tail(&mut m, true, None)?;
    let reopened = tail(&mut m, true, Some(false))?;
    t.check("verona: black key 6 alone, the open hat still rings 100 ms on", ringing > 4 * QUIET, format!("peak {ringing}"));
    t.check("verona: the closed note with black key 6 still down cuts it", cut < ringing / 4, format!("peak {cut} (open alone {ringing})"));
    t.check("verona: the closed note alone, the closed hat is gone 100 ms on", closed < ringing / 4, format!("peak {closed} (open alone {ringing})"));
    t.check("verona: black key 6 pressed with the closed note still down rings open", reopened > ringing / 2, format!("peak {reopened} (open alone {ringing})"));
    *emulated += m.ms();
    Ok(())
}

/// The global pad map (#1067): on the 808 Kit, HOME + SEL starts learn mode, black key 1 picks BD's row, and a pad's
/// MIDI note 100 (no row of the kit's) becomes its pad and plays BD from then on; learn mode waits for row 2 until a
/// HOME tap. The pad still plays BD after a boot without SAVE (the settings extension), and GLO > MIDI 4/4 shows it.
fn pad_map(app: &[u8], t: &mut Run, emulated: &mut u64, presets: &[(String, Vec<u8>)]) -> Result<(), String> {
    let Some(slot) = presets.iter().position(|(n, _)| n.starts_with("808")) else {
        t.check("pad map: the factory 808 Kit is there", false, String::new());
        return Ok(());
    };
    const PAD: u8 = 100; // E7: a note no row of the 808 Kit plays
    const BLACK1: u8 = 15; // F#3, black key 1: row 1, BD
    let open = |flash: Option<&[u8]>| -> Result<Machine, String> {
        let mut m = Machine::boot(app, flash);
        quick_start(&mut m, 9000)?;
        wait_text(&mut m, DEVICE_PAGE, 9000)?;
        m.run_for(2500)?;
        m.midi(&[0xC0, slot as u8], 500)?;
        m.run_for(1500)?;
        Ok(m)
    };
    let mut m = open(None)?;
    t.screen(&m, "pad map: the 808 Kit loads", &presets[slot].0);
    let before = midi_note_peak(&mut m, PAD, 300)?;
    m.run_for(1000)?;
    m.key(HOME, true);
    m.run_for(150)?;
    m.tap(SEL, 120, 150)?;
    m.key(HOME, false);
    m.run_for(400)?;
    t.screen(&m, "pad map: HOME + SEL on a kit: LEARN: KNOB OR DRUM KEY", "KNOB OR DRUM KEY");
    m.tap(BLACK1, 120, 400)?;
    t.screen(&m, "  black key 1: 1 BD: HIT A PAD", "1 BD: HIT A PAD");
    m.midi(&[0x90, PAD, 100], 300)?;
    m.midi(&[0x80, PAD, 0], 200)?;
    t.screen(&m, "  the pad's note: NOTE E7 > 1 BD", "NOTE E7 > 1 BD");
    m.run_for(1200)?;
    t.screen(&m, "  a second later row 2 waits: 2 SD: HIT A PAD", "2 SD: HIT A PAD");
    m.tap(HOME, 120, 400)?;
    t.screen(&m, "  a HOME tap ends learn mode: PADS: 1 LEARNED", "PADS: 1 LEARNED");
    m.run_for(2500)?;
    let after = midi_note_peak(&mut m, PAD, 300)?;
    t.check("pad map: note 100 played nothing before, now it plays BD", before < QUIET && after > 4 * QUIET, format!("peak before {before}, after {after}"));
    m.run_for(6000)?; // (the settings are kept about 5 s after a change, without SAVE)
    let flash = m.flash();
    *emulated += m.ms();
    let mut m = open(Some(&flash))?;
    let kept = midi_note_peak(&mut m, PAD, 300)?;
    t.check("  after a boot without SAVE the pad still plays BD (the settings extension)", kept > 4 * QUIET, format!("peak {kept}"));
    m.run_for(1000)?;
    m.tap(GLO, 120, 400)?;
    let on = turn_until(&mut m, ALGO, 1, "PAD MAP", 3)?;
    t.check("  GLO > MIDI 4/4: PAD MAP, row 1 BD with its pad NOTE E7", on && font::on_screen(m.lcd(), "1 BD") && font::on_screen(m.lcd(), "NOTE E7"), String::new());
    *emulated += m.ms();
    Ok(())
}

/// <7PH (editor-only since D-890, its bytes kept; web/scripts/emu-patches.ts) in the slot after the factory patches of a
/// bank the first boot wrote: the flash to boot from, and that slot
fn bank_with_7ph(app: &[u8], presets: &[(String, Vec<u8>)]) -> Result<(Vec<u8>, u8), String> {
    let gb = std::fs::read("build/emu/7ph.m1p").map_err(|e| format!("build/emu/7ph.m1p: {e} (run web/scripts/emu-patches.ts)"))?;
    let mut m = Machine::boot(app, None);
    quick_start(&mut m, 9000)?;
    wait_text(&mut m, DEVICE_PAGE, 9000)?;
    m.run_for(2500)?;
    let mut f = m.flash();
    const AT: usize = 0xCF000; // the bank's last sector (firmware/src/slotstore.c, 48 slots; 0xD0000.. is the pattern store's), free after the factory bank
    if f[AT..AT + 0x1000].iter().any(|&b| b != 0xff) {
        return Err("the bank's last sector is not free after the first boot".into());
    }
    let slot = presets.len() as u32;
    f[AT..AT + 0x1000].copy_from_slice(&record(slot, 1, "<7PH", &gb, false));
    Ok((f, slot as u8))
}

/// Silver Box as 1.25 saved it (pattern_cases.h PATTERNED_CASES: its patterns 2..64 and its song inline) into the bank's
/// second-to-last sector, as slot "SILVER OLD" after <7PH's (#1202 G8: the boot moves its patterns into the store). Its slot
fn old_silver_box(f: &mut [u8], presets: &[(String, Vec<u8>)]) -> Result<u8, String> {
    const AT: usize = 0xCE000; // (free after the factory bank, as bank_with_7ph's 0xCF000)
    let h = &*PATTERN_CASES_H;
    let row = h.find("{\"Silver Box\", ").ok_or("pattern_cases.h: no Silver Box in PATTERNED_CASES")?;
    let arr = h[row + 15..].split(',').next().unwrap_or("").trim().to_string();
    let def = format!("static const uint8_t {arr}[");
    let d = &h[h.find(&def).ok_or(format!("pattern_cases.h: {arr}"))?..];
    let bin: Vec<u8> = d[d.find('{').unwrap() + 1..d.find('}').unwrap()].split(',').filter_map(|t| t.trim().parse::<u8>().ok()).collect();
    if f[AT..AT + 0x1000].iter().any(|&b| b != 0xff) {
        return Err("the bank's second-to-last sector is not free after the first boot".into());
    }
    let slot = presets.len() as u32 + 1;
    f[AT..AT + 0x1000].copy_from_slice(&record(slot, 1, "SILVER OLD", &bin, false));
    Ok(slot as u8)
}

/// The same piano-roll assertions used by full smoke and the focused normal-firmware probe, on <7PH in slot `gb`.
fn piano_roll(m: &mut Machine, gb: u8, t: &mut Run) -> Result<(), String> {
    // D-823: all piano keys play outside step record; only REC changes entry mode.
    m.midi(&[0xC0, gb], 500)?;
    t.screen(m, "roll: <7PH loads", "<7PH");
    m.tap(SEQ, 120, 400)?;
    m.turn(ALGO, 1, 600)?;               // DRUMS, then PATTERN
    t.screen(m, "roll: PATTERN's piano roll", "PATTERN ARM");
    t.screen(m, "roll: its pitch rows (A#3 the median)", "A#3");
    t.screen(m, "roll: the bar names the fixed page of the median (G#3-D#4, D-809)", "PATTERN ARM G#3-D#4");
    // Compare the whole stopped grid, including selected row, notes and off-window markers.
    // Audio must sound and release as well: an inert key must not pass the no-edit assertion.
    let grid = m.lcd()[44 * 240..196 * 240].to_vec();
    for (key, label) in [(1, "black key 1 (F#3)"), (8, "black key 4 (C#4)"), (4, "white key (A3)")] {
        let peak = note_peak(m, 14 + key, 300)?;
        t.check(&format!("roll: {label} plays"), peak > LOUD, format!("peak {peak}"));
        let quiet = settles(m, 3000)?;
        t.check(&format!("roll: {label} releases"), quiet, String::new());
        t.check(&format!("roll: {label} leaves notes and selected row unchanged"),
            m.lcd()[44 * 240..196 * 240] == grid, String::new());
        t.screen(m, &format!("roll: {label} keeps PATTERN and its view"), "PATTERN ARM G#3-D#4 P");
    }
    let below = m.lcd()[192 * 240 + 57]; // step 1's marker under the bottom row: A#2 is below the window
    let above = m.lcd()[42 * 240 + 57]; // (nothing above it on step 1)
    t.check("roll: a marker under a step with a note below the window", below != above,
        format!("{below:#06x} / {above:#06x}"));
    t.snap(m, "roll-keys-no-edit");
    t.screen(m, "roll: ALGO arms the track it shows (#395)", "PATTERN ARM");
    m.turn(SELECT, 1, 600)?;             // SELECT: the view a page of 8 pitches down (D-809)
    t.screen(m, "roll: SELECT pages the view 8 pitches down (C3-G3)", "PATTERN ARM C3-G3");
    m.turn(SELECT, -1, 600)?;
    t.screen(m, "roll: SELECT back (G#3-D#4)", "PATTERN ARM G#3-D#4");
    m.tap(REC, 120, 600)?;               // stopped: step record (D-804)
    t.screen(m, "roll: REC, stopped: step record", "STEP 1/16  PATTERN ARM");
    m.tap(14 + 4, 120, 400)?;
    t.screen(m, "roll: a released note advances step record", "STEP 2/16  PATTERN ARM");
    m.tap(PLAY, 120, 1300)?;             // PLAY in step record: the transport starts, PATTERN (armed by the page) records
    t.screen(m, "roll: PLAY in step record: a live take of the melodic track armed", "PATTERN REC");
    m.tap(REC, 120, 300)?;
    m.tap(PLAY, 120, 300)?;
    m.tap(SEQ, 120, 400)?;
    Ok(())
}

/// Run only the piano-roll contract on normal firmware bytes; this is not a full-smoke gate.
pub fn roll_probe(app: &[u8], out: &str) -> ExitCode {
    if let Err(e) = std::fs::create_dir_all(out) {
        eprintln!("{out}: {e}");
        return ExitCode::FAILURE;
    }
    let mut t = Run::new(out);
    let presets = factory();
    let (flash, gb) = match bank_with_7ph(app, &presets) {
        Ok(b) => b,
        Err(e) => {
            eprintln!("roll probe: {e}");
            return ExitCode::FAILURE;
        }
    };
    let mut m = Machine::boot(app, Some(&flash));
    let result = (|| {
        m.run_to(1500)?;
        let quick = quick_start(&mut m, 8000)?;
        t.check("roll probe: quick start closes", quick, String::new());
        let ready = wait_text(&mut m, &presets[0].0, 4000)?;
        t.check("roll probe: factory patch loaded", ready, String::new());
        piano_roll(&mut m, gb, &mut t)
    })();
    if let Err(e) = result {
        t.check("roll probe: firmware keeps running", false, e);
    }
    let ok = t.fails.is_empty();
    println!("roll probe: {} ({} checks, {} failed; snapshots in {out}); not a full smoke result",
        if ok { "PASS" } else { "FAIL" }, t.checks, t.fails.len());
    if ok { ExitCode::SUCCESS } else { ExitCode::FAILURE }
}

/// The SEQ page (#83) on the factory 808 Kit (one DRUMS track since #138; Main's keys into DRUMS since #141): on the
/// device page the black keys play the Drum map's rows (F#3 the kick), the white keys nothing (the owner, 2026-10-23).
/// SEQ opens the drum grid (every row on 16 steps, row 1 selected), a white key switches the kick on a step (its cell
/// lights), a black key picks the snare row (its name on coral), PLAY runs the track (sound), SEQ held + a black key
/// mutes it and again brings it back, REC records the track. Arming (#139): REC held + a black key arms the track (no
/// recording; the bar and the track's line say ARM, #179). REC is global (#395): stopped, it starts the transport and
/// records the armed track, except on the SEQ page, where it starts step record and PLAY then makes it a live take
/// (D-548, D-804); PLAY stops both; the device pages name the armed track, REC held + the key again disarms; REC with
/// nothing armed stays on the device page and says so. Then the piano roll (#241) on <7PH's melodic PATTERN: its pitch
/// rows on a fixed page (the bar names it, D-809), a marker under a step with a note below the window, piano keys
/// playing without editing (D-823), SELECT paging the view, REC step record, PLAY a live take.
fn seq(app: &[u8], t: &mut Run, emulated: &mut u64, presets: &[(String, Vec<u8>)]) -> Result<(), String> {
    let Some(kit) = presets.iter().position(|(n, _)| n == "808 KIT") else {
        t.check("seq: the factory 808 Kit is there", false, String::new());
        return Ok(());
    };
    let (mut flash, gb) = bank_with_7ph(app, presets)?;
    let old = old_silver_box(&mut flash, presets)?;
    let mut m = Machine::boot(app, Some(&flash));
    quick_start(&mut m, 9000)?;
    wait_text(&mut m, DEVICE_PAGE, 9000)?;
    m.run_for(2500)?;
    m.midi(&[0xC0, kit as u8], 500)?;
    t.screen(&m, "seq: the 808 Kit loads", "808 KIT");
    m.run_for(1200)?;                        // (PRESET's toast over)
    t.screen(&m, "arm: a patch loads with nothing armed, the footer says KEYS WIRED (#395)", "KEYS WIRED");
    m.tap(SEL, 120, 300)?;                   // the home device, the kit card with DRUMS inside (D-1062): SEL arms it with DRUMS
    t.screen(&m, "arm: SEL on a card holding its track arms the card with its track (#395, D-1062), named too (#582)", "808 KIT ARMED");
    m.run_for(1200)?;
    let mk = m.mark();
    m.tap(14 + 1, 120, 300)?;                // F#3, black key 1, on the device page: the kick (Main's keys into DRUMS, #141)
    let p = m.peak_since(mk);
    t.check("seq: black key 1 plays the kick through DRUMS, stopped", p > LOUD, format!("peak {p}"));
    m.run_for(1500)?;                        // (the kick dies away)
    let mk = m.mark();
    m.tap(14, 120, 300)?;                    // F3, a white key: nothing on a Drum map
    let p = m.peak_since(mk);
    t.check("seq: a white key plays nothing on a Drum map", p < QUIET, format!("peak {p}"));
    m.tap(SEQ, 120, 400)?;
    t.screen(&m, "seq: SEQ opens the drum grid on its track", "ALGO track");
    t.screen(&m, "arm: the SEQ page arms the track it shows (#395)", "DRUMS ARM");
    let format = presets[kit].1[1];
    match drum_row_names(&presets[kit].1).and_then(|r| if r[7].is_empty() { Err("row 8 has no name".into()) } else { Ok(r[7].clone()) }) {
        Ok(row8) => {
            t.screen(&m, &format!("seq: the row names come with the patch (format {format}): row 8 {row8}"), &row8);
        }
        Err(e) => t.check(&format!("seq: the row names come with the patch (format {format}): row 8"), false, e),
    }
    let name = |m: &Machine, r: usize| m.lcd()[(44 + 19 * r + 1) * 240 + 49]; // a row name's field (x 4..49), coral when selected
    let (sel, unsel) = (name(&m, 0), name(&m, 1));
    t.check("seq: row 1 selected", sel != unsel, format!("{sel:#06x} / {unsel:#06x}"));
    let cell = |m: &Machine| m.lcd()[57 * 240 + 67]; // the kick's step 2 (x 63..72, y 44..58)
    let before = cell(&m);
    m.tap(14 + 2, 120, 300)?;                // G3: the second white key = step 2
    let after = cell(&m);                    // lit = C_FG (ui.c), ivory
    t.snap(&m, "seq-step-on");
    t.check("seq: a white key switches its step on (the cell lights)", before != after, format!("{before:#06x} -> {after:#06x}"));
    m.tap(14 + 3, 120, 300)?;                // G#3: the second black key = the snare row
    t.check("seq: a black key picks a drum row (its name on coral)", name(&m, 1) == sel && name(&m, 0) != sel, format!("{:#06x}", name(&m, 1)));
    m.tap(14 + 1, 120, 300)?;                // (back to the kick row; stopped, picking a row sounds it)
    m.run_for(1500)?;                        // (the kick dies away)
    let mk = m.mark();
    m.run_for(500)?;
    let p = m.peak_since(mk);
    t.check("seq: silent while the transport is stopped", p < QUIET, format!("peak {p}"));
    m.tap(PLAY, 120, 300)?;
    let mk = m.mark();
    m.run_for(2000)?;
    let p = m.peak_since(mk);
    t.check("seq: PLAY runs the track", p > LOUD, format!("peak {p}"));
    m.key(SEQ, true);
    m.run_for(200)?;
    m.tap(14 + 1, 120, 100)?;                // SEQ held + F#3: on a drum-grid track, the row black key 1 plays muted
    // (D-1551 / D-1552, firmware 1.34: SEQ held + a black key mutes that ROW of a drum-grid track, the bar naming the row)
    let row1 = drum_row_names(&presets[kit].1).map_or_else(|_| "?".into(), |r| r[0].clone());
    t.screen(&m, &format!("seq: SEQ held + a black key mutes the drum row it plays ({row1} MUTED, D-1552)"), &format!("{row1} MUTED"));
    m.tap(14 + 1, 120, 100)?;
    m.key(SEQ, false);
    m.run_for(1200)?;
    t.screen(&m, "seq: the page stays after the mute", "ALGO track");
    m.tap(REC, 120, 300)?;
    m.run_for(1100)?;
    t.screen(&m, "seq: REC, running: the track shown records", "DRUMS REC");
    m.tap(REC, 120, 300)?;
    m.tap(PLAY, 120, 300)?;
    m.key(REC, true);                        // REC held + F#3: DRUMS (armed by the SEQ page) disarmed, then armed again;
    m.run_for(200)?;                         // REC's release records nothing
    m.tap(14 + 1, 120, 100)?;
    t.screen(&m, "arm: REC held + a black key disarms the track the page armed", "DRUMS DISARMED");
    m.tap(14 + 1, 120, 100)?;
    t.screen(&m, "arm: REC held + a black key arms the track", "DRUMS ARMED");
    m.key(REC, false);
    m.run_for(1300)?;
    t.screen(&m, "arm: REC's release after arming records nothing, the bar says ARM", "DRUMS ARM");
    t.screen(&m, "arm: the track's line says ARMED (#179)", "TRACK 1/1  ARMED");
    let mk = m.mark();
    m.tap(REC, 120, 600)?;                   // stopped, on the SEQ page: REC starts step record (D-548, D-804)
    t.screen(&m, "rec: REC, stopped, on the SEQ page: step record on step 1", "STEP 1/16  DRUMS ARM");
    let p = m.peak_since(mk);
    t.check("rec: REC, stopped, on the SEQ page: the transport stays stopped", p < QUIET, format!("peak {p}"));
    let mk = m.mark();
    m.tap(PLAY, 120, 1300)?;                 // PLAY in step record: the transport starts, a live take records the track
    t.screen(&m, "rec: PLAY in step record: a live take, the grid stays", "DRUMS REC");
    t.snap(&m, "arm-drum-grid-rec");
    m.run_for(1000)?;
    let p = m.peak_since(mk);
    t.check("rec: PLAY in step record starts the transport (the track sounds)", p > LOUD, format!("peak {p}"));
    m.tap(PLAY, 120, 1300)?;
    t.screen(&m, "rec: PLAY stops the transport and the recording", "DRUMS ARM");
    m.tap(SEQ, 120, 400)?;
    t.screen(&m, "seq: SEQ again closes the page", DRUM_DEVICE_PAGE);
    t.screen(&m, "arm: the device page names the armed track", "ARM DRUMS");
    m.key(REC, true);
    m.run_for(200)?;
    m.tap(14 + 1, 120, 100)?;
    t.screen(&m, "arm: REC held + the armed track's key disarms it", "DRUMS DISARMED");
    m.key(REC, false);
    m.run_for(1300)?;
    t.screen(&m, "arm: nothing armed, the footer says KEYS WIRED", "KEYS WIRED");
    m.tap(REC, 120, 300)?;                   // nothing armed: REC runs, the device page stays (#395)
    t.screen(&m, "rec: REC with nothing armed says so", "REC: NO TRACK ARMED");
    m.run_for(1200)?;
    t.screen(&m, "rec: REC never changes the page", DRUM_DEVICE_PAGE);
    m.tap(REC, 120, 300)?;
    t.screen(&m, "rec: REC again: off", "REC OFF");
    m.tap(PLAY, 120, 300)?;
    m.tap(SEQ, 120, 1300)?;
    t.screen(&m, "seq: SEQ opens the grid again", "ALGO track");
    t.screen(&m, "arm: the track line says ARMED (#395, #450)", "TRACK 1/1  ARMED");
    m.key(SEQ, true);                        // SEQ held + REC: the track's clear asks; REC again within 3 s clears it (#231)
    m.run_for(200)?;
    m.tap(REC, 120, 300)?;
    t.screen(&m, "clear: SEQ held + REC asks first", "CLEAR DRUMS? REC AGAIN");
    m.tap(REC, 120, 300)?;
    t.screen(&m, "clear: REC again clears the track", "DRUMS CLEARED");
    let c = cell(&m);
    t.check("clear: the grid's hits are gone (the kick's step 2 dark)", c != after, format!("{c:#06x}"));
    m.key(SEQ, false);
    m.run_for(1500)?;
    t.screen(&m, "clear: the page stays after it", "ALGO track");
    m.tap(SEQ, 120, 400)?;
    piano_roll(&mut m, gb, t)?;
    {
        // the stored patterns' browser and patterns and songs (#375, #1202 G8): Silver Box as 1.25 saved it, its patterns
        // 2..64 inline, in a slot of its own; the boot moves them into the pattern store ("SILVER OLD P02" ..). On the SEQ
        // page PRESET picks the pattern (stopped: at once; the bar shows it); SEQ held + SEL lists the stored patterns from
        // the one the selected pattern links, PRESET moves through them, HOME closes the list, SEL loads the entry shown (the
        // bar names it); SEL tapped opens the SONG page, K4 right plays song 1, PLAY sounds it, K4 left the pattern again
        m.midi(&[0xC0, old], 500)?;
        t.screen(&m, "song: Silver Box as 1.25 saved it loads", "SILVER OLD");
        m.tap(SEQ, 120, 400)?;
        t.screen(&m, "song: the SEQ bar shows pattern 1", "P01");
        m.turn(PRESET, 1, 600)?;
        m.run_for(1200)?;
        t.screen(&m, "song: PRESET on the SEQ page picks pattern 2, at once while stopped", "P02");
        m.key(SEQ, true);
        m.run_for(200)?;
        m.tap(SEL, 120, 300)?;
        m.key(SEQ, false);
        m.run_for(800)?;
        t.screen(&m, "browser: SEQ held + SEL lists the stored patterns, into P02", "LOAD INTO P02");
        t.screen(&m, "browser: the entries as the store names them (the boot moved them)", "SILVER OLD P02");
        t.snap(&m, "pattern-browser");
        m.turn(PRESET, 1, 600)?;
        t.screen(&m, "browser: PRESET moves the cursor", "SILVER OLD P03");
        m.tap(HOME, 120, 600)?;
        t.check("browser: HOME closes it, nothing loaded", !font::on_screen(m.lcd(), "LOAD INTO"), String::new());
        t.screen(&m, "browser: HOME leaves the SEQ page as it was", "P02");
        m.key(SEQ, true);
        m.run_for(200)?;
        m.tap(SEL, 120, 300)?;
        m.key(SEQ, false);
        m.run_for(600)?;
        m.tap(SEL, 120, 300)?;
        t.screen(&m, "browser: SEL loads the entry shown (the one P02 links) and names it", "P2: SILVER OLD P02");
        m.run_for(1500)?;
        t.check("browser: closed after the load, the SONG page not opened", !font::on_screen(m.lcd(), "LOAD INTO")
                && !font::on_screen(m.lcd(), "SONG 1"), String::new());
        let mk = m.mark();
        m.tap(PLAY, 120, 1500)?;
        let p = m.peak_since(mk);
        t.check("song: PLAY plays pattern 2 (pattern 1 is empty)", p > LOUD, format!("peak {p}"));
        m.turn(PRESET, 1, 300)?;
        t.screen(&m, "song: running, pattern 3 waits for the end of the pass", "PATTERN 03 NEXT");
        m.run_for(3000)?;
        t.screen(&m, "song: at the end of the pass, P03", "P03");
        m.tap(PLAY, 120, 300)?;
        m.turn(PRESET, -2, 600)?;
        m.tap(SEL, 120, 600)?;
        t.screen(&m, "song: SEL tapped opens the SONG page", "SONG 1");
        t.screen(&m, "song: the song's first entry", "01  P");
        m.turn(K4, 1, 600)?;
        t.screen(&m, "song: K4 right, song 1 to play; stopped, the bar says so (#582)", "SONG 1 STOPPED");
        let mk = m.mark();
        m.tap(PLAY, 120, 2000)?;
        let p = m.peak_since(mk);
        t.check("song: PLAY plays the song", p > LOUD, format!("peak {p}"));
        t.screen(&m, "song: PLAY, the bar says SONG 1 PLAYS", "SONG 1 PLAYS");
        t.snap(&m, "song-page");
        m.tap(PLAY, 120, 300)?;
        m.turn(K4, -1, 600)?;
        t.screen(&m, "song: K4 left, the pattern plays again", "PATTERN P01");
        m.tap(SEL, 120, 400)?;
        t.screen(&m, "song: SEL goes back to the SEQ page", "P01");
        m.tap(SEQ, 120, 400)?;
    }
    *emulated += m.ms();
    Ok(())
}

fn safety(app: &[u8], t: &mut Run, emulated: &mut u64, presets: &[(String, Vec<u8>)]) -> Result<(), String> {
    let flash = heavy_bank(presets)?;
    // the overload guard: parts dropped while it plays, then a patch with nothing to drop muted, the main loop alive all along
    let mut m = Machine::boot(app, Some(&flash));
    quick_start(&mut m, 12000)?;
    wait_text(&mut m, DEVICE_PAGE, 12000)?;
    patch_screen(t, &mut m, "overload: the heavy poly patch loads", "EMU HEAVY POLY")?;
    let mk = m.mark();
    for n in [48u8, 52, 55, 59, 62, 65, 69, 72] {
        m.midi(&[0x90, n, 100], 0)?;
    }
    let shed = wait_text(&mut m, "OVERLOAD: A PART LESS", 4000)?;
    t.snap(&m, "overload-shed");
    t.check("overload: parts are dropped (A PART LESS)", shed, format!("at {} ms", m.ms()));
    m.run_for(1500)?;
    let p = m.peak_since(mk);
    t.check("overload: the heavy poly patch still sounds", p > QUIET, format!("peak {p}"));
    m.midi(&[0xB0, 123, 0], 300)?;
    patch_turn(&mut m, 1, 0)?;                // the heavy mono patch: it is over the budget before any key
    m.midi(&[0x90, 60, 100], 0)?;
    let muted = wait_text(&mut m, "OVERLOAD: CHANGE PATCH", 4000)?;
    t.snap(&m, "overload-muted");
    t.check("overload: a patch with nothing to drop is muted (OVERLOAD)", muted, format!("at {} ms", m.ms()));
    let mk = m.mark();
    m.run_for(500)?;
    let p = m.peak_since(mk);
    t.check("overload: silent while muted", p < QUIET, format!("peak {p}"));
    m.midi(&[0x80, 60, 0], 100)?;
    patch_turn(&mut m, 1, 800)?;
    t.screen(&m, "overload: the next patch loads", "EMU LIGHT");
    let gone = !font::on_screen(m.lcd(), "OVERLOAD");
    t.check("overload: forgotten with the next patch", gone, String::new());
    let p = midi_note_peak(&mut m, 60, 500)?;
    t.check("overload: the next patch sounds", p > QUIET, format!("peak {p}"));
    *emulated += m.ms();

    // safe mode: SAVE held at power-on: the built-in fallback patch, nothing from the flash (not the heavy slot 0)
    let mut m = Machine::boot(app, Some(&flash));
    m.key(SAVE, true);
    m.run_to(3000)?;
    m.key(SAVE, false);
    wait_text(&mut m, DEVICE_PAGE, 9000)?;
    let saved = wait_text(&mut m, "SAVED", 1000)?;
    t.check("safe mode: holding SAVE at power-on does not save", !saved, String::new());
    t.check("safe mode: no quick start (D-247)", !font::on_screen(m.lcd(), "QUICK START"), String::new());
    m.run_for(1500)?;                         // (the SAFE MODE message holds the bar for 4 s: still there)
    t.screen(&m, "safe mode: the message stays up", "SAFE MODE");
    let fallback = FACTORY_TIER_H.split("#define FALLBACK_NAME \"").nth(1).and_then(|s| s.split('"').next()).unwrap_or("FALLBACK_NAME");
    wait_text(&mut m, fallback, 6000)?;       // (then the patch's name shows)
    t.screen(&m, "safe mode: the fallback patch (factory_tier.h FALLBACK_NAME)", fallback);
    let p = midi_note_peak(&mut m, 60, 500)?;
    t.check("safe mode: the fallback patch sounds", p > QUIET, format!("peak {p}"));
    *emulated += m.ms();

    // update mode: OCT- + OCT+ held at power-on
    let mut m = Machine::boot(app, Some(&flash));
    m.key(OCT_DOWN, true);
    m.key(OCT_UP, true);
    m.run_to(3000)?;
    m.key(OCT_DOWN, false);
    m.key(OCT_UP, false);
    m.run_for(500)?;
    t.screen(&m, "update mode: OCT- + OCT+ held at power-on", "UPDATE MODE");
    let p = note_peak(&mut m, C4, 500)?;
    t.check("update mode: no engine (a key is silent)", p < QUIET, format!("peak {p}"));
    *emulated += m.ms();

    // update mode from the menu (#395): GLO, ALGO to INFO (the readings), back to SYSTEM, K1 right arms UPDATE MODE, GLO
    // held 2 s does it
    // the quick start off for good (D-247): HOME + SAVE on it, stored at once; the next power-on shows none
    let mut m = Machine::boot(app, None);
    let quick = wait_text(&mut m, "QUICK START", 9000)?;
    m.key(HOME, true);
    m.run_for(150)?;
    m.tap(SAVE, 120, 0)?;
    m.key(HOME, false);
    m.run_for(400)?;
    t.check("quick start: HOME + SAVE turns it off, the header says so", quick && wait_text(&mut m, "QUICK START OFF", 600)?, String::new());
    t.screen(&m, "quick start: HOME + SAVE closes it", DEVICE_PAGE);
    let off = m.flash();
    *emulated += m.ms();
    let mut m = Machine::boot(app, Some(&off));
    // GLO the moment the first page's header appears after a boot (#248): a press that starts once the page shows is
    // taken (the presses made while the loading screen was up are dropped before the page is drawn, not after it)
    let up = wait_header(&mut m, 9000)?;
    t.check("quick start: off stays off at the next power-on (the settings record)", up && !font::on_screen(m.lcd(), "QUICK START"), String::new());
    m.tap(GLO, 120, 400)?;
    t.check("GLO the moment the first page appears (#248): the menu", up && font::on_screen(m.lcd(), "MENU"), format!("header at {} ms", m.ms() - 520));
    turn_until(&mut m, ALGO, 1, "SYSTEM 1/2", 6)?;
    t.screen(&m, "menu: SYSTEM > QUICK START, off (D-240)", "QUICK START");
    t.screen(&m, "  its header: SYSTEM 1/2 (#702)", "SYSTEM 1/2");
    turn_until(&mut m, ALGO, 1, "SYSTEM 2/2", 3)?;
    t.screen(&m, "menu: ALGO again, SYSTEM's second page (#702)", "SYSTEM 2/2");
    t.screen(&m, "  its EDITOR row, ALLOW as made", "ALLOW");
    turn_until(&mut m, ALGO, 1, "VERSION", 3)?;
    t.screen(&m, "menu: the INFO tab", "VERSION");
    t.screen(&m, "menu: the bank's slots", &format!("{} OF 64", presets.len()));
    t.screen(&m, "menu: the battery's reading (fm1-emu's ch 3: 640, 3 bars)", "640  3/3");
    t.screen(&m, "menu: the second core runs and passes its self-test (#271)", "2 CORES");
    let r = m.p33.regs;
    t.check(
        "the stock supply setup ran at boot (#735): SYSVDD 15, VDC14 7, VDDIO 4 and 3, DCDC13 on, LDO13 off",
        r[9] & 15 == 15 && r[6] & 7 == 7 && r[5] & 0x37 == 0x34 && r[0] & 0x0c == 8,
        format!("P33 0: {:#04x}, 5: {:#04x}, 6: {:#04x}, 9: {:#04x}", r[0], r[5], r[6], r[9]),
    );
    turn_until(&mut m, ALGO, 1, "Guide", 3)?;
    t.screen(&m, "menu: the GUIDE tab (D-248)", "Guide");
    m.tap(ENV, 120, 600)?;
    t.screen(&m, "menu: ENV opens the environment (D-249)", "ENVIRONMENT");
    m.tap(HOME, 120, 600)?;
    t.screen(&m, "  HOME: back to the menu's GUIDE tab", "Guide");
    turn_until(&mut m, ALGO, -1, "SYSTEM 2/2", 3)?;
    t.screen(&m, "menu: back from GUIDE: INFO, EQ, then SYSTEM's second page", "SYSTEM 2/2");
    turn_until(&mut m, ALGO, -1, "SYSTEM 1/2", 3)?;
    t.screen(&m, "menu: the SYSTEM tab's first page", "SYSTEM 1/2");
    m.turn(K1, 1, 400)?;
    m.tap(GLO, 2200, 800)?;
    let entered = font::on_screen(m.lcd(), "UPDATE MODE") && !font::on_screen(m.lcd(), "SYSTEM 1/2");
    t.snap(&m, "update-mode-from-menu");
    t.check("menu: K1 arms UPDATE MODE, GLO held 2 s enters update mode (the menu gone)", entered, String::new());
    *emulated += m.ms();
    Ok(())
}

/// The count-in (#414): MENU > PANEL > COUNT-IN, saved in the settings record (SAVE, then a boot on the same flash);
/// REC, stopped, then starts the transport, the bar counts the beats of a bar, and REC records from the next bar line
/// (nothing armed here: it says so); REC again during the count cancels it.
fn count_in(app: &[u8], t: &mut Run, emulated: &mut u64) -> Result<(), String> {
    let mut m = Machine::boot(app, None);
    quick_start(&mut m, 9000)?;
    wait_text(&mut m, DEVICE_PAGE, 9000)?;
    m.run_for(2500)?;
    m.tap(GLO, 120, 400)?;
    m.turn(ALGO, 1, 400)?;                   // MIDI 2/4 (#596), MIDI 3/4, MIDI 4/4 (#1067), then PANEL
    m.turn(ALGO, 1, 400)?;
    m.turn(ALGO, 1, 400)?;
    m.turn(ALGO, 1, 400)?;
    t.screen(&m, "count-in: the menu's PANEL tab has COUNT-IN", "COUNT-IN");
    t.screen(&m, "count-in: OFF as made", "OFF");
    m.turn(K3, 1, 400)?;
    t.screen(&m, "count-in: K3 turns it to 1 BAR", "1 BAR");
    m.tap(SAVE, 120, 1500)?;                 // (SAVED shows in the bar only until the device page is drawn over it)
    t.screen(&m, "count-in: SAVE closes the menu (and writes the settings record: the boot below)", DEVICE_PAGE);
    let flash = m.flash();
    *emulated += m.ms();
    let mut m = Machine::boot(app, Some(&flash));
    quick_start(&mut m, 9000)?;
    wait_text(&mut m, DEVICE_PAGE, 9000)?;
    m.run_for(2500)?;
    m.tap(GLO, 120, 400)?;
    m.turn(ALGO, 1, 400)?;                   // MIDI 2/4, MIDI 3/4, MIDI 4/4, then PANEL
    m.turn(ALGO, 1, 400)?;
    m.turn(ALGO, 1, 400)?;
    m.turn(ALGO, 1, 400)?;
    t.screen(&m, "count-in: the setting survives a boot (the settings record's byte 12)", "1 BAR");
    m.tap(HOME, 120, 400)?;
    t.screen(&m, "count-in: HOME: the device page", DEVICE_PAGE);
    m.tap(REC, 120, 300)?;
    t.screen(&m, "count-in: REC, stopped: the transport starts and the bar says COUNT-IN", "COUNT-IN");
    t.check("count-in: the bar counts the beats (COUNT-IN 2)", wait_text(&mut m, "COUNT-IN 2", 3000)?, format!("at {} ms", m.ms()));
    t.check("count-in: a bar later REC records (nothing armed: it says so)", wait_text(&mut m, "REC: NO TRACK ARMED", 4000)?, format!("at {} ms", m.ms()));
    m.tap(REC, 120, 300)?;
    t.screen(&m, "count-in: REC again: off", "REC OFF");
    m.tap(REC, 120, 300)?;
    t.screen(&m, "count-in: REC while running: a count-in again", "COUNT-IN");
    m.tap(REC, 120, 300)?;
    t.screen(&m, "count-in: REC during the count: off, nothing recorded", "REC OFF");
    m.tap(PLAY, 120, 300)?;
    *emulated += m.ms();
    Ok(())
}

/// PLAY held + PRESET by `clicks`: the tempo (the global one while TEMPO is GLOBAL); the bar says it
fn tempo_turn(m: &mut Machine, clicks: i32) -> Result<(), String> {
    m.key(PLAY, true);
    m.run_for(100)?;
    m.turn(PRESET, clicks, 300 + 20 * clicks.unsigned_abs() as u64)?;   // (every click in while PLAY is held)
    m.key(PLAY, false);
    m.run_for(200)
}

/// The master EQ (GLO > EQ, #1107, D-938) on the first factory patch. Two twins boot alike and do the same presses: A turns
/// MID FREQ (no sound of its own while the gains are 0 dB) one click and back, B turns LOW one click and back; their notes
/// after it are then the same sample for sample (a band back at 0 dB leaves the output as it was). Then B's LOW and HIGH
/// at +12 dB play the note louder, and the setting survives a boot without SAVE.
/// The twins press the key at the same emulated time, but each main loop takes it when its own drawing lets it, and the
/// two drew different values: one note can start a block after the other, and then no sample after it is the same. So a
/// pair whose notes did not start on the same sample (counted from boot: the audio's index) is set aside, and a fresh pair
/// starts its presses a few ms later, up to TWIN_PAIRS pairs; the first pair whose notes start together must match.
fn master_eq(app: &[u8], t: &mut Run, emulated: &mut u64) -> Result<(), String> {
    const TWIN_PAIRS: u64 = 8;
    let boot = |flash: Option<&[u8]>| -> Result<Machine, String> {
        let mut m = Machine::boot(app, flash);
        quick_start(&mut m, 9000)?;
        wait_text(&mut m, DEVICE_PAGE, 9000)?;
        m.run_for(2500)?;
        Ok(m)
    };
    let to_eq = |m: &mut Machine| -> Result<bool, String> {
        m.tap(GLO, 120, 400)?;
        turn_until(m, ALGO, 1, "MID FREQ", 8)
    };
    let onset = |m: &Machine, from: usize| from + m.audio[from..].iter().position(|s| *s != 0).unwrap_or(m.audio.len() - from);
    let (mut flat, mut same, mut detail) = (0, false, String::new());
    let mut pair = None;
    for k in 0..TWIN_PAIRS {
        let (mut a, mut b) = (boot(None)?, boot(None)?);
        a.run_for(3 * k)?;
        b.run_for(3 * k)?;
        to_eq(&mut a)?;
        let on = to_eq(&mut b)?;
        if k == 0 {
            t.check("master EQ: GLO, ALGO to the EQ tab: LOW, MID, HIGH, MID FREQ, flat at 1 kHz as made", on && font::on_screen(b.lcd(), "0 DB") && font::on_screen(b.lcd(), "1.0 KHZ"), String::new());
        }
        a.turn(K4, 1, 300)?;
        b.turn(K1, 1, 300)?;
        if k == 0 {
            t.screen(&b, "  K1 one click: LOW +0.5 DB", "+0.5 DB");
        }
        a.turn(K4, -1, 300)?;
        b.turn(K1, -1, 300)?;
        a.tap(HOME, 120, 400)?;
        b.tap(HOME, 120, 400)?;
        let (ma, mb) = (a.mark(), b.mark());
        flat = note_peak(&mut a, C4, 800)?;
        note_peak(&mut b, C4, 800)?;
        let (oa, ob) = (onset(&a, ma), onset(&b, mb));
        let aligned = oa == ob && oa < a.audio.len();
        if aligned {
            let (s, e) = (ma.min(mb), a.audio.len().min(b.audio.len()));
            same = a.audio[s..e] == b.audio[s..e];
            detail = format!("peak {flat}; pair {} of at most {TWIN_PAIRS}, {} samples from the note's start compared", k + 1, e - oa);
        } else {
            detail = format!("no pair's notes started on the same sample (last: {oa} / {ob})");
        }
        if let Some((pa, pb)) = pair.replace((a, b)) {
            *emulated += pa.ms() + pb.ms();        // (a pair set aside)
        }
        if aligned {
            break;
        }
    }
    let (a, mut b) = pair.ok_or_else(|| "no twin pair".to_string())?;
    t.check("  LOW back at 0 dB: the note sample for sample as the twin's that never turned a gain", same && flat > QUIET, detail);
    settles(&mut b, 4000)?;
    to_eq(&mut b)?;
    b.turn(K1, 30, 300)?;
    b.turn(K3, 30, 300)?;
    t.screen(&b, "  K1 and K3 far right: LOW and HIGH at +12.0 DB", "+12.0 DB");
    b.tap(HOME, 120, 400)?;
    let loud = note_peak(&mut b, C4, 800)?;
    t.check("  LOW and HIGH at +12 dB: the note louder at the output", loud > flat + flat / 4, format!("peak {loud} against {flat} flat"));
    settles(&mut b, 4000)?;
    b.run_for(7000)?;                        // (the settings record, 5 s after the change and 2 s of silence: no SAVE)
    let flash = b.flash();
    *emulated += a.ms() + b.ms();
    let mut m = boot(Some(&flash))?;
    to_eq(&mut m)?;
    t.screen(&m, "  the master EQ survives a boot without SAVE", "+12.0 DB");
    *emulated += m.ms();
    Ok(())
}

/// The global tempo (D-907): GLO > PANEL > TEMPO, GLOBAL as made. PLAY held + PRESET sets it, the next patch (HOME held +
/// PRESET) plays at it, and it is in the settings record about 5 s later without SAVE (a boot on the same flash). PATCH
/// is kept the same way.
fn global_tempo(app: &[u8], t: &mut Run, emulated: &mut u64) -> Result<(), String> {
    let mut m = Machine::boot(app, None);
    quick_start(&mut m, 9000)?;
    wait_text(&mut m, DEVICE_PAGE, 9000)?;
    m.run_for(2500)?;
    m.tap(GLO, 120, 400)?;
    m.turn(ALGO, 1, 400)?;                   // MIDI 2/4 (#596), MIDI 3/4, MIDI 4/4 (#1067), then PANEL
    m.turn(ALGO, 1, 400)?;
    m.turn(ALGO, 1, 400)?;
    m.turn(ALGO, 1, 400)?;
    t.screen(&m, "tempo: the menu's PANEL tab has TEMPO", "TEMPO");
    t.screen(&m, "tempo: GLOBAL as made", "GLOBAL");
    m.tap(HOME, 120, 400)?;
    tempo_turn(&mut m, 80)?;                 // (fast turns, x5: to the top, 300)
    tempo_turn(&mut m, 1)?;                  // (one more: the bar says it again, 300 at most)
    t.screen(&m, "tempo: PLAY held + PRESET sets the global tempo", "TEMPO 300");
    m.key(HOME, true);
    m.run_for(100)?;
    m.turn(PRESET, 1, 300)?;                 // HOME held + PRESET: the next patch
    m.key(HOME, false);
    m.run_for(1500)?;
    tempo_turn(&mut m, -1)?;
    t.screen(&m, "tempo: the next patch plays at the global tempo (300, less a click)", "TEMPO 299");
    m.run_for(6000)?;                        // (the settings record, 5 s after the change: no SAVE)
    let flash = m.flash();
    *emulated += m.ms();
    let mut m = Machine::boot(app, Some(&flash));
    quick_start(&mut m, 9000)?;
    wait_text(&mut m, DEVICE_PAGE, 9000)?;
    m.run_for(2500)?;
    tempo_turn(&mut m, 1)?;
    t.screen(&m, "tempo: the global tempo survives a boot without SAVE (299, and a click)", "TEMPO 300");
    m.tap(GLO, 120, 400)?;
    m.turn(ALGO, 1, 400)?;                   // MIDI 2/4, MIDI 3/4, MIDI 4/4, then PANEL
    m.turn(ALGO, 1, 400)?;
    m.turn(ALGO, 1, 400)?;
    m.turn(ALGO, 1, 400)?;
    m.turn(K4, 1, 400)?;
    t.screen(&m, "tempo: K4 turns it to PATCH", "PATCH");
    m.tap(HOME, 120, 6000)?;                 // (out of the menu with HOME: no SAVE)
    let flash = m.flash();
    *emulated += m.ms();
    let mut m = Machine::boot(app, Some(&flash));
    quick_start(&mut m, 9000)?;
    wait_text(&mut m, DEVICE_PAGE, 9000)?;
    m.run_for(2500)?;
    m.tap(GLO, 120, 400)?;
    m.turn(ALGO, 1, 400)?;                   // MIDI 2/4, MIDI 3/4, MIDI 4/4, then PANEL
    m.turn(ALGO, 1, 400)?;
    m.turn(ALGO, 1, 400)?;
    m.turn(ALGO, 1, 400)?;
    t.screen(&m, "tempo: PATCH survives a boot without SAVE", "PATCH");
    m.turn(K4, -1, 400)?;
    t.screen(&m, "tempo: K4 back: GLOBAL", "GLOBAL");
    *emulated += m.ms();
    Ok(())
}

/// K1..K4 (#340, #405) on the test's own patch (web/scripts/emu-patches.ts knobs: an LFO, the home device, its first page
/// WAVE, RATE, DEPTH 0..1 at 0, SYNC on): a fast click counts only after a click the same way, HOME held turns fine (a
/// click 0.01, a fine click 0.01 too, the editor's step; the values are rounded to the figure shown, #426); MIDI CC 18
/// sets K3's row by position; a switch steps at once.
fn knobs(app: &[u8], t: &mut Run, emulated: &mut u64) -> Result<(), String> {
    let patch = std::fs::read("build/emu/knobs.m1p").map_err(|e| format!("build/emu/knobs.m1p: {e} (run web/scripts/emu-patches.ts)"))?;
    let mut flash = crate::machine::installed_flash();
    flash[0xA0000..0xA1000].copy_from_slice(&slot_sector(0, "EMU KNOBS", &patch, false));
    let mut m = Machine::boot(app, Some(&flash));
    quick_start(&mut m, 9000)?;
    wait_text(&mut m, DEVICE_PAGE, 9000)?;
    m.run_for(2500)?;
    t.screen(&m, "knobs: the patch loads", "EMU KNOBS");
    m.turn(K3, 1, 300)?;
    t.screen(&m, "knobs: K3 (DEPTH) one click: 0.01", "0.01");
    m.turn(K3, 1, 30)?;                       // (300 ms after the last: a plain click, 0.02)
    m.turn(K3, 1, 300)?;                      // 30 ms after it, the same way: five clicks (KNOB ACCEL)
    t.screen(&m, "knobs: a click 30 ms after one the same way: five clicks, 0.07", "0.07");
    m.turn(K3, 1, 30)?;                       // (a plain click, 0.08)
    m.turn(K3, -1, 300)?;                     // 30 ms after it, the other way: a single click, so 0.07 is reached again
    t.screen(&m, "knobs: a click back 30 ms after one: a single click (#340), 0.07 again", "0.07");
    m.key(HOME, true);
    m.run_for(150)?;
    m.turn(K3, 1, 300)?;
    t.screen(&m, "knobs: HOME held + K3: a fine click, 0.01 (the editor's step), 0.08", "0.08");
    m.key(HOME, false);
    m.run_for(400)?;
    t.screen(&m, "knobs: HOME's release after a fine turn: the device page stays", DEVICE_PAGE);
    m.midi(&[0xB0, 18, 127], 400)?;          // CC 18: K3's row by position, the top of 0..1
    t.screen(&m, "knobs: MIDI CC 18 at 127: the DEPTH row at 1.00", "1.00");
    m.turn(K4, -1, 300)?;
    t.screen(&m, "knobs: K4 (SYNC) one click left: FREE (a switch steps at once)", "FREE");
    *emulated += m.ms();
    Ok(())
}

/// Steps 1..7 and 13 on one machine (the other parts boot their own: `run`)
fn steps(app: &[u8], t: &mut Run, emulated: &mut u64, levels: &[(String, i32, bool)], presets: &[(String, Vec<u8>)]) -> Result<(), String> {
    // ---- 1. boot
    let mut m = Machine::boot(app, None);
    m.run_to(1500)?;
    // (the splash logo and wordmark are pictures; by 1.5 s the line reads READY: 1.25 s since patch format 34's device extras
    // and the ROM presets, #194; it was 1.2 s)
    t.screen(&m, "loading screen", "READY");
    let quick = wait_text(&mut m, "QUICK START", 8000)?;
    t.check("the quick start over the main page after the loading screen (D-247)", quick, format!("at {} ms", m.ms()));
    t.snap(&m, "quick-start");
    m.key(OCT_DOWN, true);                    // OCT- + OCT+: the controls sheet in its place (D-245)
    m.run_for(100)?;
    m.key(OCT_UP, true);
    m.run_for(150)?;
    m.key(OCT_DOWN, false);
    m.key(OCT_UP, false);
    m.run_for(400)?;
    t.screen(&m, "OCT- + OCT+ on the quick start: the controls sheet, on its DEVICE tab", "DEVICE");
    t.screen(&m, "  its EVERYWHERE tab", "EVERYWHERE");
    t.check("  the octave unchanged (OCT acts on its release, and not after the pair)", !font::on_screen(m.lcd(), "OCTAVE"), String::new());
    t.snap(&m, "controls-sheet");
    let sheet = m.lcd().to_vec();
    m.turn(ALGO, 1, 400)?;
    t.snap(&m, "controls-sheet-everywhere");
    t.check("ALGO on the sheet: its EVERYWHERE tab (the sheet changes, the tabs stay)", m.lcd()[..] != sheet[..] && font::on_screen(m.lcd(), "EVERYWHERE"), String::new());
    m.tap(HOME, 120, 400)?;
    let up = wait_text(&mut m, DEVICE_PAGE, 2000)?;
    t.check("HOME closes the sheet: the main page", up && !font::on_screen(m.lcd(), "EVERYWHERE"), format!("at {} ms", m.ms()));
    m.key(OCT_UP, true);                      // OCT acts on its release (D-245)
    m.run_for(300)?;
    t.check("OCT+ held: the octave not yet", !font::on_screen(m.lcd(), "OCTAVE"), String::new());
    m.key(OCT_UP, false);
    m.run_for(300)?;
    t.screen(&m, "  let go: OCTAVE +1", "OCTAVE +1");
    m.tap(OCT_DOWN, 120, 300)?;
    t.screen(&m, "OCT- tapped: OCTAVE 0", "OCTAVE 0");
    m.run_for(2500)?;                         // (the first boot's FACTORY BANK WRITTEN, said once the card closed, leaves the bar after 2 s)
    t.screen(&m, "factory patch 0 loaded", &presets[0].0);
    if let Some(c) = cpu_figure(&m) {
        t.say(format!("     CPU figure in the top bar: {c} %"));
    }

    // ---- 2. sound
    let mk = m.mark();
    m.run_for(500)?;
    let p = m.peak_since(mk);
    t.check("silent without keys", p < QUIET, format!("peak {p}"));
    let p = note_peak(&mut m, C4, 1000)?;
    t.check("a panel key (C4) sounds", p > LOUD, format!("peak {p}"));
    let s = settles(&mut m, 6000)?;
    t.warn("silent again within 6 s of the release", s, format!("at {} ms", m.ms()));
    if !s {
        m.midi(&[0xB0, 123, 0], 0)?; // all notes off; a ringing delay keeps ringing
        settles(&mut m, 2000)?;
    }

    // ---- 3. pages
    for (key, what, text) in [
        (GLO, "GLO: the menu, on its MIDI tab", "MENU"),
        (GLO, "GLO again: back to the device page", DEVICE_PAGE),
        (PLAY, "PLAY: the device page stays", DEVICE_PAGE),
        (PLAY, "PLAY again: it stops, the page stays", DEVICE_PAGE),
        (HOME, "HOME on the patch's home page: nothing, the page stays", DEVICE_PAGE),
    ] {
        m.tap(key, 120, 400)?;
        t.screen(&m, what, text);
    }
    // SELECT / ALGO (the owner's design, 2026-10-24): no toast; the header shows the device and the page they reached,
    // the footer stays; back again, the header as it was
    for (enc, name) in [(SELECT, "SELECT"), (ALGO, "ALGO")] {
        let head = m.lcd()[..240 * HEADER_ROWS].to_vec();
        let foot = m.lcd()[225 * 240..].to_vec();
        m.turn(enc, 1, 300)?;
        t.snap(&m, &format!("{name}-header"));
        t.check(&format!("{name}: the header shows where it went, the footer stays"),
                m.lcd()[..240 * HEADER_ROWS] != head[..] && m.lcd()[225 * 240..] == foot[..], format!("at {} ms", m.ms()));
        m.turn(enc, -1, 300)?;
        t.check(&format!("{name} back: the header as it was"), m.lcd()[..240 * HEADER_ROWS] == head[..], String::new());
        t.screen(&m, &format!("{name} back: the device page"), DEVICE_PAGE);
    }
    // HOME on the device pages (#391, D-243): on a later page of a device its first page, on a device's first page the
    // patch's home page; the header then reads as it did on the home page's first page
    {
        let head = m.lcd()[..240 * HEADER_ROWS].to_vec();
        m.turn(ALGO, 1, 300)?;
        m.tap(HOME, 120, 400)?;
        t.check("ALGO, then HOME: the device's first page (the header as it was)", m.lcd()[..240 * HEADER_ROWS] == head[..], format!("at {} ms", m.ms()));
        m.turn(SELECT, 1, 300)?;
        m.tap(HOME, 120, 400)?;
        t.check("SELECT, then HOME: the patch's home page (the header as it was)", m.lcd()[..240 * HEADER_ROWS] == head[..], format!("at {} ms", m.ms()));
    }
    let tempo = footer_tempo(&m);             // (the patch's own; PLAY held + PRESET a click up)
    let bpm = tempo.map_or("?".into(), |b| (b + 1).to_string());
    m.key(PLAY, true);                        // PLAY held + PRESET: the tempo; the release then does not start the transport
    m.run_for(200)?;
    m.turn(PRESET, 1, 300)?;
    t.screen(&m, &format!("PLAY held + PRESET: the tempo a click up, TEMPO {bpm}"), &format!("TEMPO {bpm}"));
    m.key(PLAY, false);
    m.run_for(1300)?;
    let shown = tempo.is_some() && in_footer(&m, &bpm);
    t.snap(&m, "tempo-footer");
    t.check(&format!("the release after a tempo turn: the footer's tempo {bpm}"), shown, String::new());
    m.tap(GLO, 120, 400)?;
    t.screen(&m, "GLO: the menu on its MIDI tab", "MIDI");
    patch_turn(&mut m, 1, 500)?;
    t.screen(&m, "HOME held + PRESET in the menu: the next patch, HOME's release stays in the menu", "MIDI");
    // (the menu keeps the footer, which names the sound by its engines' presets, D-1694: the as-made Oracle V has its first
    // preset's values exactly, so it reads INIT, as the editor names it, sound-names.ts; patch 0's MONOLITH D is gone)
    let next = first_preset(&presets[1].1).unwrap_or_default();
    t.snap(&m, "--(the-next-patch)");
    t.check(&format!("  (the next patch: the footer names its sound, {next}, D-1694)"), !next.is_empty() && in_footer(&m, &next) && !in_footer(&m, &presets[0].0), format!("at {} ms", m.ms()));
    patch_turn(&mut m, -1, 500)?;
    t.screen(&m, "  (and back, so step 4 starts from patch 1)", &presets[0].0);
    let info = turn_until(&mut m, ALGO, 1, "VERSION", 9)?;   // MIDI 2/4, 3/4, 4/4, PANEL, PANEL 2/2, SYSTEM, SYSTEM 2/2, EQ, INFO
    t.snap(&m, "menu-info");
    t.check("ALGO until the INFO tab (at most 8 clicks)", info, String::new());
    m.tap(HOME, 120, 400)?;
    t.screen(&m, "HOME tapped: back out of the menu", DEVICE_PAGE);
    m.tap(HOME, 1000, 400)?;
    t.screen(&m, "HOME held: nothing opens (#395)", DEVICE_PAGE);
    go_home(&mut m)?;

    // ---- 4. PRESET encoder (#395): alone it steps the focused device's presets (here patch 0's engine, Monolith D's since
    // D-1203, set to no preset and off its presets' values, so its first in presets.h FPRESET_LIST loads; named in the bar;
    // the step from Init's values to the entry after it, #432, and a module's page saying NO PRESETS ON A MODULE are in
    // panel_test.c); HOME held, patches
    let first = first_preset(&presets[0].1).map_or("PRESET ?".into(), |n| format!("PRESET {n}"));
    m.turn(PRESET, 1, 500)?;
    t.screen(&m, &format!("PRESET alone on an assembly's page set to no preset: its first preset loaded, {first} in the bar (#395)"), &first);
    // (the footer now names the engine by the preset just loaded, D-1694; the environment's bar names the patch)
    patch_screen(t, &mut m, "  (the patch stays: the environment's bar names it)", &presets[0].0)?;
    m.run_for(1500)?;
    patch_turn(&mut m, 1, 500)?;
    t.screen(&m, "HOME held + PRESET +1", &presets[1].0);
    patch_turn(&mut m, 1, 500)?;
    t.screen(&m, "HOME held + PRESET +1 again", &presets[2].0);
    patch_turn(&mut m, -2, 500)?;
    t.screen(&m, "HOME held + PRESET -2", &presets[0].0);

    // ---- 4b. K1..K4 (#340, #405): on the test's own patch (knobs, its own part)

    // ---- 5. TRS MIDI
    m.midi(&[0xC0, 5], 500)?;
    t.screen(&m, "MIDI program change 5", &presets[5].0);
    let p = midi_note_peak(&mut m, 60, 500)?;
    t.check("a MIDI note on channel 1 sounds", p > QUIET, format!("peak {p}"));
    settles(&mut m, 4000)?;
    t.say("     factory patches, MIDI note C4 for 500 ms (peak of 32767, CPU figure):".into());
    for (i, (name, _)) in presets.iter().enumerate() {
        m.midi(&[0xC0, i as u8], 300)?;
        let shown = font::on_screen(m.lcd(), name);
        let cpu = cpu_figure(&m);
        // the drum kits and the sequenced engines play on the transport (Steps tracks): PLAY around the note
        let kit = name.ends_with(" KIT") || levels.iter().any(|(n, _, s)| n == name && *s);
        if kit {
            m.tap(PLAY, 120, 0)?;
        }
        let p = midi_note_peak(&mut m, 60, 500)?;
        let cpu_note = cpu_figure(&m);
        if kit {
            m.tap(PLAY, 120, 0)?;
        }
        let want = levels.iter().find(|(n, _, _)| n == name).map(|l| l.1);
        t.say(format!(
            "       {i:2} {name:24} peak {p:6}  reference {:>6}  cpu {:>4} / {:>4}",
            want.map_or("-".into(), |w| w.to_string()),
            cpu.map_or("-".into(), |c| format!("{c}%")),
            cpu_note.map_or("-".into(), |c| format!("{c}%"))
        ));
        if !shown {
            t.snap(&m, &format!("program-{i}"));
        }
        t.check(&format!("program change {i}: {name} shown"), shown, String::new());
        t.check(&format!("program change {i}: {name} makes sound"), p > 4, format!("peak {p}"));
        if let Some(w) = want {
            t.warn(&format!("program change {i}: {name} level near the reference engine's"), level_ok(p, w), format!("peak {p}, reference {w}"));
        }
        settles(&mut m, 3000)?;
        m.run_for(100)?;
    }
    m.write_wav(&format!("{}/run1.wav", t.out), AUDIO_RATE).map_err(|e| e.to_string())?;

    // ---- 6. SAVE and restore
    go_home(&mut m)?;
    let target = 4usize;
    m.midi(&[0xC0, target as u8], 400)?;
    m.tap(OCT_UP, 120, 1200)?;                // (the OCTAVE message leaves the bar after 1 s)
    let as_made = diagram(&m);
    m.turn(K1, 5, 1200)?;
    let edited = format!("{} *", presets[target].0);
    t.screen(&m, "an edit marks the patch (*)", &edited);
    m.tap(SAVE, 120, 50)?;
    let saved = wait_text(&mut m, "SAVED", 3000)?;
    t.snap(&m, "SAVE");
    t.check("SAVE: SAVED in the bar", saved, String::new());
    m.run_for(500)?;
    let flash = m.flash();
    *emulated += m.ms();

    let mut m = Machine::boot(app, Some(&flash));
    quick_start(&mut m, 9000)?;
    wait_text(&mut m, "OCT +", 9000)?;                   // (the octave saved at +1)
    m.run_for(2500)?;
    t.screen(&m, "restart: the saved slot opens", &presets[target].0);
    t.check("restart: no edit mark", !font::on_screen(m.lcd(), &edited), String::new());
    // (D-1692 / D-1693, firmware 1.34: SAVE on a factory slot keeps the edit of an engine set to no preset as a new preset,
    // INIT 2, and the slot stays factory, so it loads with the factory values again; the rig's H1 checks the same)
    t.check("restart: the factory slot as made (the diagram: the edit went to a preset, D-1693)", diagram(&m) == as_made, String::new());
    t.screen(&m, "restart: the saved octave", "OCT +");
    *emulated += m.ms();

    // ---- 7. the preset bank in flash
    let mut flash = crate::machine::installed_flash();
    let bank = [("EMU BANK A", 9usize, false), ("EMU BANK B", 4, false), ("EMU BANK C", 0, false), ("EMU BANK D", 1, true)];
    for (slot, (name, preset, bad)) in [0u32, 2, 5, 6].iter().zip(bank) {
        let at = 0xA0000 + *slot as usize * 0x1000;
        flash[at..at + 0x1000].copy_from_slice(&slot_sector(*slot, name, &presets[preset].1, bad));
    }
    let mut m = Machine::boot(app, Some(&flash));
    quick_start(&mut m, 9000)?;
    wait_text(&mut m, DEVICE_PAGE, 9000)?;
    m.run_for(300)?;
    // (the footer names the sound by its engines' presets since firmware 1.34, D-1694: the environment's bar names the patch)
    patch_screen(t, &mut m, "bank: boot plays slot entry 0", "EMU BANK A")?;
    patch_turn(&mut m, 1, 500)?;
    t.screen(&m, "bank: HOME held + PRESET +1", "EMU BANK B");
    m.midi(&[0xC0, 5], 500)?;
    t.screen(&m, "bank: program change 5 (slot 5)", "EMU BANK C");
    m.midi(&[0xC0, 3], 500)?;
    t.screen(&m, "bank: program change to an empty slot: nothing", "EMU BANK C");
    let p = midi_note_peak(&mut m, 60, 500)?;
    t.check("bank: a note sounds", p > QUIET, format!("peak {p}"));
    patch_turn(&mut m, 1, 500)?;
    let d = font::on_screen(m.lcd(), "EMU BANK D");
    t.screen(&m, "bank: PRESET wraps past the bad slot", "EMU BANK A");
    t.check("bank: the slot with a bad CRC is skipped", !d, String::new());
    *emulated += m.ms();

    // ---- 8. safety, the store, the upgrade, ..: their own parts (`run`)

    // ---- 9. unmodelled hardware
    let known = [0x13e08u32, 0x13e0c]; // P33 (watchdog, reset reason, reboot): fm1_sys.h
    let mut unknown = m.unknown_mmio();
    unknown.retain(|(a, ..)| !known.contains(a));
    for (a, w, n) in &unknown {
        t.say(format!("     unmodelled register {} {a:#010x} x{n}", if *w { "write" } else { "read" }));
    }
    t.check("no registers fm1-emu does not model besides P33", unknown.is_empty(), format!("{} other", unknown.len()));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// every factory patch of presets.h unpacks to its length (factory() checks it) and starts as a patch does
    #[test]
    fn factory_patches_unpack() {
        let n: usize = PRESETS_H.split("#define N_PRESETS ").nth(1).and_then(|s| s.lines().next()).unwrap().trim().parse().unwrap();
        let list = factory();
        assert_eq!(list.len(), n);
        assert!(list.iter().all(|(_, b)| b.len() > 8 && b[0] == 0xA1), "patch magic");
    }

    /// a Drum map's row names come out of a patch binary of either layout, a format 64 one's unnamed rows as their
    /// defaults, past flag bit 14's section in either form (the master FX bus before format 66, the FX rack from 66);
    /// the factory 808 Kit's too (format 66, its FX drawer in the rack)
    #[test]
    fn drum_row_names_both_layouts() {
        let default = drum_default_names().unwrap();
        // format 63: two modules, flag bit 7 only; a stray byte, then the section: one map (module 1), every row padded
        let mut old = vec![0xA1, 63, 2, 0, 0, 0, 0x80, 0, 0x55, 1, 1];
        for r in 0..DRUM_ROWS {
            let mut name = format!("ROW{r}").into_bytes();
            name.resize(DRUM_NAME, 0);
            old.extend(name);
        }
        assert_eq!(drum_row_names(&old).unwrap()[7], "ROW7");
        // format 64 with macro ranges: the map names rows 2 and 8 (bits 1, 7), then one 5-byte macro range
        let slim = [0xA1, 64, 2, 0, 0, 0, 0x82, 0, 0x55, 1, 1, 0x82, 2, b'S', b'D', 2, b'C', b'B', 1, 0, 0, 0, 0, 0];
        let names = drum_row_names(&slim).unwrap();
        assert_eq!((names[0].as_str(), names[1].as_str(), names[7].as_str()), (default[0].as_str(), "SD", "CB"));
        assert!(drum_row_names(&slim[..slim.len() - 1]).is_err(), "a cut short tail");
        // format 65, flag bit 14 the master FX bus: one Reverb stage (kind 3, device 0, page 0, one target: module 0),
        // then a macro range and one MIDI mapping
        let names_at = [0x55, 1, 1, 0x80, 2, b'C', b'B'];
        let tail = [1, 0, 0, 0, 0, 0, 1, 7, 0, 0, 0, 255];
        let bus: Vec<u8> = [&[0xA1, 65, 2, 0, 0, 0, 0x82, 0x40][..], &names_at, &[1, 3, 0, 0, 1, 0], &tail].concat();
        assert_eq!(drum_row_names(&bus).unwrap()[7], "CB");
        // format 66, flag bit 14 the FX rack: one effect (device 0, one target: module 0), the Output drawer holding it
        let rack: Vec<u8> = [&[0xA1, 66, 2, 0, 0, 0, 0x82, 0x40][..], &names_at, &[1, 0, 1, 0, 1, 0xFF, 0, 1], &tail].concat();
        assert_eq!(drum_row_names(&rack).unwrap()[7], "CB");
        // each section read in the other format's form does not end the binary
        assert!(drum_row_names(&[&[0xA1, 66][..], &bus[2..]].concat()).is_err(), "a master FX bus read as a rack");
        assert!(drum_row_names(&[&[0xA1, 65][..], &rack[2..]].concat()).is_err(), "a rack read as a master FX bus");
        let kit = factory().into_iter().find(|(n, _)| n == "808 KIT").unwrap().1;
        assert!(kit[1] >= FORMAT_RACK && kit[7] & 64 != 0, "the factory 808 Kit has its FX drawer in a format 66 rack");
        let names = drum_row_names(&kit).unwrap();
        assert!(names.iter().all(|n| !n.is_empty()), "{names:?}");
    }

    /// parts run side by side and add up in order; a part that halts or panics fails its own "keeps running" check
    /// and the others still count
    #[test]
    fn parts_add_up_and_a_halt_fails_only_its_part() {
        let mut t = Run::new(&std::env::temp_dir().to_string_lossy());
        let mut emulated = 0;
        let parts: Vec<Part> = vec![
            ("first", Box::new(|t: &mut Run, e: &mut u64| { t.check("a", true, String::new()); *e += 10; Ok(()) })),
            ("halts", Box::new(|t: &mut Run, e: &mut u64| { t.check("b", true, String::new()); *e += 20; Err("pc 0x1".into()) })),
            ("panics", Box::new(|_: &mut Run, _: &mut u64| panic!("boom"))),
            ("warns", Box::new(|t: &mut Run, _: &mut u64| { t.warn("c", false, "level".into()); t.check("d", false, String::new()); Ok(()) })),
        ];
        run_parts(&mut t, &mut emulated, parts);
        assert_eq!(emulated, 30);
        assert_eq!(t.checks, 5); // a, b, the halt, the panic, d
        assert_eq!(t.fails, vec!["halts: the firmware keeps running (halt: pc 0x1)".to_string(), "panics: the firmware keeps running (panic: boom)".to_string(), "d".to_string()]);
        assert_eq!(t.warns, vec!["c (level)".to_string()]);
    }
}
