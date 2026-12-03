//! m1emu: our firmware on the emulated FM-1 (fm1-emu, MIT, pinned in Cargo.toml).
//!
//!   m1emu smoke BIN [--out DIR] [--levels FILE] [--strict]
//!       the scripted smoke test (smoke.rs); exit code 1 on any failed check (with --strict also on a
//!       level warning); FILE = web/scripts/emu-levels.ts's output, the reference level per factory patch
//!   m1emu roll BIN [--out DIR]
//!       the focused piano-roll checks from smoke.rs on normal firmware; not a full-smoke gate
//!   m1emu boot BIN [--link EMU_BIN] [--out DIR]
//!       the boot check (boot.rs, about 20 s emulated): boot, screen, sound, update mode; with EMU_BIN (the same
//!       commit's M1_EMU_MIDI=1 build) also HELLO / INFO and the update handshake; exit code 1 on any failed check
//!   m1emu run BIN [--ms N] [--keys SCRIPT] [--snap MS,..] [--wav FILE] [--flash-in F] [--flash-out F] [--text S]
//!       [--poke ADDR=VALUE@MS,..] [--peek ADDR,..]
//!       a free run: SCRIPT is fm1-emu's (`800:n7,1500:n7^,2000:e6:1,2500:mc005`,
//!       times in ms: key down, `^` up, encoder clicks, MIDI bytes); snapshots go to lcd_MS.png;
//!       --text prints whether the string is on the screen at the end; --poke writes a RAM word at that emulated time and
//!       --peek prints RAM words at the end (addresses and values in hex, from the build's ELF: tools/c1_race.sh, #271)
//!   m1emu serve BIN [--flash-in F] [--name NAME]
//!       real time, USB MIDI on a virtual MIDI port NAME ("FM-1 (emu)"), commands on stdin (serve.rs); BIN must be an
//!       M1_EMU_MIDI=1 build (CI artifact matryoshka-emu-midi)
//!   m1emu cpu BIN --elf ELF [--slots 0,3,..] [--notes 0,1,4,8] [--hold MS] [--run] [--modtime] [--window MS]
//!       [--keys 60,64,..] [--settle MS] [--mt-run] [--bank FILE] [--no-survey] [--loadtime N] [--poke8 NAME=BYTE,..]
//!       [--out FILE]
//!       the test rig's CPU survey (and with --modtime its per-module times) from the firmware's own counters, as
//!       JSON (cpu.rs); ELF is the same build's matryoshka.elf. --modtime holds --keys (default eight notes) for
//!       --settle ms (1000), with the transport running under --mt-run; --bank FILE seeds the bank from FILE's
//!       `NAME<TAB>PATCH.m1p` lines instead of the factory one (web/scripts/cpu-costs.ts); --loadtime N loads each
//!       slot N times and reads eng_load's phases from its marks (#1552, modular.c ld_t)
//!
//! BIN is the build's matryoshka.bin (app.bin, runs from 0x02000120). M1EMU_TIMING=FILE runs any command under the
//! timing model (timing.rs, tools/emu/timing.txt): the device's cycles instead of one 240 MHz cycle an instruction.
//! Every command takes --factory FILE, the factory region's image (default: the checkout's
//! web/public/firmware/matryoshka-factory.bin); it and the firmware headers m1emu checks against are read when it runs,
//! from the checkout it runs in (repo.rs).

mod boot;
mod cpu;
mod font;
#[cfg(test)]
mod isa_tests;
mod machine;
mod p33;
mod png;
mod repo;
mod serve;
mod smoke;
mod timing;

use machine::Machine;
use std::process::ExitCode;

fn usage() -> ExitCode {
    eprintln!("usage: m1emu smoke BIN [--out DIR] [--levels FILE] [--strict]\n       m1emu roll BIN [--out DIR]\n       m1emu boot BIN [--link EMU_BIN] [--out DIR]\n       m1emu run BIN [--ms N] [--keys SCRIPT] [--snap MS,..] [--wav FILE] [--flash-in F] [--flash-out F] [--text S]\n       m1emu serve BIN [--flash-in F] [--name NAME]\n       m1emu cpu BIN --elf ELF [--slots 0,3,..] [--notes 0,1,4,8] [--hold MS] [--run] [--modtime] [--window MS] [--keys K,..] [--settle MS] [--mt-run] [--bank FILE] [--no-survey] [--loadtime N] [--poke8 NAME=BYTE,..] [--out FILE]\n       (every command: [--factory FILE])");
    ExitCode::from(2)
}

fn opt<'a>(a: &'a [String], name: &str) -> Option<&'a str> {
    a.iter().position(|x| x == name).and_then(|i| a.get(i + 1)).map(|s| s.as_str())
}

fn main() -> ExitCode {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let (Some(cmd), Some(bin)) = (a.first(), a.get(1)) else { return usage() };
    let app = match std::fs::read(bin) {
        Ok(b) => b,
        Err(e) => {
            eprintln!("{bin}: {e}");
            return ExitCode::from(2);
        }
    };
    // All execution commands take app bytes. A package is encrypted transport data, not instructions.
    // `xip` retains its complete unpacked window, including the prefix before ENTRY.
    let app = if cmd != "xip" && bin.ends_with(".fwsc") {
        match fm1_soc::fwsc::unpack(&app) {
            Ok(unpacked) => match unpacked.xip.get(machine::XIP_PAD..) {
                Some(image) => image.to_vec(),
                None => {
                    eprintln!("{bin}: unpacked XIP window is shorter than the app prefix");
                    return ExitCode::FAILURE;
                }
            },
            Err(error) => {
                eprintln!("{bin}: {error}");
                return ExitCode::FAILURE;
            }
        }
    } else {
        app
    };
    if let Some(f) = opt(&a, "--factory") {
        repo::set_factory(f.into());
    }
    match cmd.as_str() {
        "smoke" => {
            let out = opt(&a, "--out").unwrap_or("build/emu/smoke");
            let levels = opt(&a, "--levels").map(|p| std::fs::read_to_string(p).unwrap_or_else(|e| panic!("{p}: {e}")));
            smoke::run(&app, out, levels.as_deref(), a.iter().any(|x| x == "--strict"))
        }
        "roll" => smoke::roll_probe(&app, opt(&a, "--out").unwrap_or("build/emu/roll")),
        "boot" => {
            let link = match opt(&a, "--link").map(std::fs::read).transpose() {
                Ok(l) => l,
                Err(e) => {
                    eprintln!("--link: {e}");
                    return ExitCode::from(2);
                }
            };
            boot::run(&app, link.as_deref(), opt(&a, "--out").unwrap_or("build/emu/boot"))
        }
        "run" => run(&app, &a),
        "cpu" => cpu::run(&app, &a),
        "serve" => {
            let flash = opt(&a, "--flash-in").map(|p| std::fs::read(p).expect("--flash-in"));
            serve::run(&app, flash.as_deref(), opt(&a, "--name").unwrap_or("FM-1 (emu)"))
        }
        "xip" => {
            // BIN may be an update package: its app area is the XIP window as it stands
            let xip = if app.len() > 4 && bin.ends_with(".fwsc") {
                match fm1_soc::fwsc::unpack(&app) {
                    Ok(u) => u.xip,
                    Err(e) => {
                        eprintln!("{bin}: {e}");
                        return ExitCode::FAILURE;
                    }
                }
            } else {
                machine::xip_of(&app)
            };
            let Some(out) = a.get(2) else { return usage() };
            match std::fs::write(out, xip) {
                Ok(()) => ExitCode::SUCCESS,
                Err(e) => {
                    eprintln!("{out}: {e}");
                    ExitCode::FAILURE
                }
            }
        }
        _ => usage(),
    }
}

fn run(app: &[u8], a: &[String]) -> ExitCode {
    let flash = opt(a, "--flash-in").map(|p| std::fs::read(p).expect("--flash-in"));
    let mut m = Machine::boot(app, flash.as_deref());
    if let Some(k) = opt(a, "--keys") {
        fm1_soc::script::queue(&mut m.soc, k);
    }
    let end: u64 = opt(a, "--ms").and_then(|v| v.parse().ok()).unwrap_or(8000);
    let mut snaps: Vec<u64> = opt(a, "--snap").map(|s| s.split(',').filter_map(|t| t.trim().parse().ok()).collect()).unwrap_or_default();
    snaps.sort_unstable();
    snaps.push(end);
    let hex = |t: &str| u32::from_str_radix(t.trim().trim_start_matches("0x"), 16).ok();
    // --poke ADDR=VALUE@MS: (ms, addr, value), applied when emulated time reaches ms
    let mut pokes: Vec<(u64, u32, u32)> = opt(a, "--poke")
        .map(|s| {
            s.split(',')
                .filter_map(|p| {
                    let (av, ms) = p.split_once('@')?;
                    let (ad, v) = av.split_once('=')?;
                    Some((ms.trim().parse().ok()?, hex(ad)?, hex(v)?))
                })
                .collect()
        })
        .unwrap_or_default();
    pokes.sort_unstable();
    let t0 = std::time::Instant::now();
    let mut halted = None;
    let mut next_poke = 0;
    for s in snaps {
        while next_poke < pokes.len() && pokes[next_poke].0 <= s {
            let (ms, ad, v) = pokes[next_poke];
            if let Err(e) = m.run_to(ms) {
                halted = Some(e);
                break;
            }
            fm1_core::Bus::write32(&mut m.soc, ad, v);
            next_poke += 1;
        }
        if halted.is_some() {
            break;
        }
        if let Err(e) = m.run_to(s) {
            halted = Some(e);
            break;
        }
        m.snap(&format!("lcd_{s}.png"));
    }
    if let Some(list) = opt(a, "--peek") {
        for ad in list.split(',').filter_map(hex) {
            println!("peek {ad:#010x} = {:#010x}", fm1_core::Bus::read32(&mut m.soc, ad));
        }
    }
    let wall = t0.elapsed().as_secs_f64();
    println!("{} ms emulated in {wall:.1} s ({:.2}x real time), audio peak {}", m.ms(), m.ms() as f64 / 1000.0 / wall, m.peak_since(0));
    if let Some(w) = opt(a, "--wav") {
        let _ = m.write_wav(w, smoke::AUDIO_RATE);
    }
    if let Some(f) = opt(a, "--flash-out") {
        let _ = std::fs::write(f, m.flash());
    }
    if let Some(t) = opt(a, "--text") {
        println!("{t:?} on screen: {}", font::on_screen(m.lcd(), t));
    }
    println!("{}", m.stack_report());
    for (addr, w, n) in m.unknown_mmio() {
        println!("unknown MMIO {} {addr:#010x} x{n}", if w { "write" } else { "read " });
    }
    match halted {
        Some(e) => {
            eprintln!("halt: {e}");
            ExitCode::FAILURE
        }
        None => ExitCode::SUCCESS,
    }
}
