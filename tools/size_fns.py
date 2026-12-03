#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
# Copyright (C) 2026 Leo Kuroshita (@kurogedelic), Hügelton Instruments
# Modified for Matryoshka (glvno): the audio path for speed, the rest for size (#798).
"""The audio path for speed, everything else for size (tools/build.py).

build.py compiles modular.c to LLVM IR at -O2 without the optimizer. This script finds the functions the audio
interrupt can run (SPEED_ROOTS and, transitively, every function or table their bodies name: the engine's render, its
modules, the mix, the second core's job, USB audio's tap; and the compiler's helpers, LIBCALLS) and marks every OTHER
function 'optsize', the attribute -Os puts on each function. The IR is then compiled at -O2: the audio path gets -O2,
the UI, the stores, the editor link and the menus get what -Os gave them. The JieLi clang 4 has no '#pragma clang attribute' and no optimize("O2") attribute,
hence the IR round trip (Felucca's route for its main-loop code).
RAM code (.ram_text: the flash driver, run with the flash off; .c1_text: the second core's waiting loop) keeps
'optsize' even when the interrupt reaches it: build.py checks it calls nothing and reads no flash address, and inlining
at -O2 could break that.
  size_fns.py IN.ll OUT.ll"""
import re
import sys
from pathlib import Path

SPEED_ROOTS = ("fm1_alnk0_irq",)                 # hal/fm1_isr.S isr_alnk0 -> audio.c: the render, the mix, USB audio
# the compiler's helpers (64-bit division: div64.c; block copies: libc.c): the audio path calls them without naming them
# in the IR
LIBCALLS = ("__udivmoddi4", "__udivdi3", "__umoddi3", "__divdi3", "__moddi3", "memcpy", "memset")
# the two other interrupts (the USB poll and panel scan, the second core's handshake) and the hot main-loop code build.py
# moves to RAM (FAST_TEXT, passed on the command line), with all they reach, stay at -Os: no -Oz (minsize), linkage kept
TIMING_ROOTS = ("fm1_timer5_irq", "fm1_timer2_irq")
# named by the assembly (crt0.S, hal/*.S): external, or the compiler would drop them
ASM_ENTRIES = ("fm1_cstart", "fm1_timer5_irq", "fm1_timer2_irq", "fm1_alnk0_irq", "fm1_fault_c", "fm1_c1_main")
# static functions on the audio path or in FAST_TEXT's reach that the main loop calls too and that -Os inlined into every
# caller: -Oz callers would keep an out-of-line copy, and the audio path's or FAST_TEXT's callers, losing the inliner's
# last-call bonus, would call it. Found by comparing every function reachable from the three interrupts and from
# FAST_TEXT, instruction for instruction, with the build before -Oz (CI runs 47048709739, 47050097021, 47054924637:
# eng_render and eng_lane_run then called fm1_cpu1_wait, eng_records_end eng_rec_ok).
# KEEP_CALLERS: its callers stay at -Os ('alwaysinline' on fm1_cpu1_wait stops eng_render inlining eng_lane_wait, run
# 47057933269); ALWAYS_INLINE: its calls from the interrupts' reach and from FAST_TEXT's functions themselves are marked
# 'alwaysinline' (callers kept at -Os cost 1.3 KB, run 47056571251; inlined in all of FAST_TEXT's reach 1.9 KB, 47060474678)
KEEP_CALLERS = ("fm1_cpu1_wait",)
ALWAYS_INLINE = ("eng_rec_ok",)
IR_CALL = re.compile(r"\bcall [^\n@]*@(" + "|".join(ALWAYS_INLINE) + r")\(")


def inline_calls(body):
    """body with every call to an ALWAYS_INLINE function marked 'alwaysinline' (after its argument list)"""
    out, at = [], 0
    for m in IR_CALL.finditer(body):
        depth, i = 1, m.end()
        while depth:
            depth += {"(": 1, ")": -1}.get(body[i], 0)
            i += 1
        out += [body[at:i], " alwaysinline"]
        at = i
    return "".join(out) + body[at:]


KEEP_SIZE_SECTIONS = (".ram_text", ".c1_text")
IR_DEF = re.compile(r"^(define [^\n]*?@\"?([\w.$]+)\"?\([^\n]*\)(?: unnamed_addr| local_unnamed_addr)?)( #\d+[^\n]*\{)$",
                    re.M)
IR_BODY = re.compile(r"^define [^\n]*?@\"?([\w.$]+)\"?\((.*?)^\}", re.M | re.S)
IR_GLOBAL = re.compile(r"^@\"?([\w.$]+)\"? = ([^\n]*)$", re.M)
IR_REF = re.compile(r"@\"?([\w.$]+)\"?")


def speed_set(ir, roots=SPEED_ROOTS + LIBCALLS):
    """the functions the audio interrupt (or the given roots) can run: SPEED_ROOTS and every function their bodies call
    or name, also through a table that names it (a pointer taken counts as called); from the unoptimised IR, before
    inlining (a superset)"""
    body = {m.group(1): m.group(2) for m in IR_BODY.finditer(ir)}
    table = {m.group(1): m.group(2) for m in IR_GLOBAL.finditer(ir)}
    seen, todo, fns = set(), [r for r in roots if r in body], set()
    missing = [r for r in SPEED_ROOTS + TIMING_ROOTS if r not in body]
    if missing:
        raise SystemExit(f"size_fns: no definition of {', '.join(missing)} in the IR")
    while todo:
        f = todo.pop()
        if f in seen:
            continue
        seen.add(f)
        if f in body:
            fns.add(f)
        todo += [g for g in IR_REF.findall(body.get(f) or table.get(f, "")) if g not in seen and (g in body or g in table)]
    return fns


def main(src, dst, *keep_out):
    ir = Path(src).read_text()
    speed = speed_set(ir)
    timing = speed_set(ir, TIMING_ROOTS + tuple(keep_out))
    timing |= {m.group(1) for m in IR_BODY.finditer(ir) if not set(KEEP_CALLERS).isdisjoint(IR_REF.findall(m.group(2)))}
    external = set(ASM_ENTRIES) | set(keep_out) | set(LIBCALLS)
    sized, ram, small, local = [], [], [], []

    def mark(m):
        name = m.group(2)
        ramcode = any(f'section "{s}' in m.group(3) for s in KEEP_SIZE_SECTIONS)
        if name in speed and not ramcode:
            return m.group(0)
        (ram if name in speed else sized).append(name)
        if name in timing or ramcode:
            return m.group(1) + " optsize" + m.group(3)
        # the rest (the UI, the stores, the menus, the editor link): -Oz, and internal linkage, so the compiler keeps no
        # out-of-line copy of a function it inlined everywhere
        small.append(name)
        head = m.group(1)
        if name not in external and not re.match(r"define (?:internal|private|linkonce|weak|available_externally|"
                                                  r"extern_weak|common)", head):
            head = "define internal " + head[len("define "):]
            local.append(name)
        return head + " optsize minsize" + m.group(3)
    out = IR_DEF.sub(mark, ir)
    hot = speed | speed_set(ir, TIMING_ROOTS) | set(keep_out)
    out = IR_BODY.sub(lambda m: inline_calls(m.group(0)) if m.group(1) in hot else m.group(0), out)
    if len(IR_DEF.findall(ir)) != len(IR_BODY.findall(ir)):
        raise SystemExit("size_fns: a function definition this script does not recognise (IR_DEF)")
    Path(dst).write_text(out)
    print(f"size_fns: {len(speed) - len(ram)} functions on the audio path built for speed, {len(sized)} for size"
          + (f", {len(ram)} RAM ones on the path kept for size ({', '.join(sorted(ram))})" if ram else "")
          + f"; {len(small)} of those at -Oz (minsize), {len(local)} made internal")
    return 0


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:]))
