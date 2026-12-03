#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
"""The firmware's space against the release budget (D-1195), for every firmware CI run.

  python3 tools/budget_report.py measure [--log build/build.log] [--factory web/public/firmware/matryoshka-factory.bin]
                                         [--out build/budget.json]
      reads the normal build's size lines (tools/build.py: image, RAM .data+.bss, pool, .lowram, .fast_text) and the
      factory region's image, and writes them with their capacities, the commit and the run
  python3 tools/budget_report.py report [--current build/budget.json] [--main MAIN.json] [--budget tools/budget135.json]
                                        [--out build/budget.md]
      writes the Markdown table: this build, its change from main's last green run (MAIN.json, that run's measure) and
      from the budget's baseline release, the release's budget and what is left of it, and what is left before the
      build's own floor

The budget file holds each measure's baseline (the release before), the floor the build keeps spare (tools/build.py
fails below it) and the planned changes of the release; its budget is the baseline plus those changes, at most the
capacity less the floor. The report warns; only the build's own checks fail a run.
"""
import argparse
import json
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
import fm1pkg_make  # noqa: E402

ORDER = ['image', 'ram', 'pool', 'lowram', 'fast_text', 'factory']
LINES = {   # tools/build.py's size notes (its `check`)
    'image': re.compile(r'ok +image (\d+) B; RAM \.data\+\.bss (\d+) B of (\d+); pool (\d+) B of (\d+)'),
    'lowram': re.compile(r'ok +\.lowram (\d+) B \((\d+) B free after it'),
    'fast_text': re.compile(r'ok +\.fast_text (\d+) B at 0x[0-9a-f]+ \(NOINIT (\d+) B free after it\)'),
}
REGION = re.compile(r'export const REGION_SIZE = (\d+) \* 0x([0-9a-fA-F]+);')


def parse_log(text):
    """The size lines of a build log (of a log of two builds, the first's)."""
    found = {k: p.search(text) for k, p in LINES.items()}
    missing = [k for k, m in found.items() if not m]
    if missing:
        raise ValueError('build log lacks the size lines of: ' + ', '.join(missing) + ' (tools/build.py changed its notes?)')
    img, ram, ram_len, pool, pool_len = map(int, found['image'].groups())
    lr, lr_free = map(int, found['lowram'].groups())
    ft, ft_free = map(int, found['fast_text'].groups())
    return {
        'image': {'used': img, 'capacity': fm1pkg_make.APP_SLOT},
        'ram': {'used': ram, 'capacity': ram_len},
        'pool': {'used': pool, 'capacity': pool_len},
        'lowram': {'used': lr, 'capacity': lr + lr_free},
        'fast_text': {'used': ft, 'capacity': ft + ft_free},
    }


def region_size(root=ROOT):
    m = REGION.search((root / 'web/scripts/factory-region.ts').read_text())
    if not m:
        raise ValueError('web/scripts/factory-region.ts: no `REGION_SIZE = N * 0x...` (its form changed?)')
    return int(m[1]) * int(m[2], 16)


def measure(log, factory, root=ROOT):
    sizes = parse_log(log.read_text())
    sizes['factory'] = {'used': factory.stat().st_size, 'capacity': region_size(root)}
    repo = f"{os.environ.get('GITHUB_SERVER_URL', 'https://github.com')}/{os.environ.get('GITHUB_REPOSITORY', 'glvno/matryoshka')}"
    return {'commit': os.environ.get('GITHUB_SHA', ''), 'run': os.environ.get('GITHUB_RUN_ID', ''),
            'ref': os.environ.get('GITHUB_REF', ''), 'repo': repo, 'sizes': sizes}


def target(spec, capacity):
    """A measure's budget: its baseline plus the release's planned changes, at most its capacity less its floor; with
    `up_to_floor`, all of that (the release may use what the floor leaves)."""
    roof = capacity - spec.get('floor', 0)
    return roof if spec.get('up_to_floor') else min(spec['base'] + sum(spec.get('items', {}).values()), roof)


def num(n):
    return f'{n:,}'


def delta(n):
    return '±0' if n == 0 else f'{n:+,}'.replace('-', '−')


def report(current, main, budget):
    rel, base = budget['release'], budget['baseline']
    out = [f'### Firmware space against the {rel} budget', '']
    if main:
        out.append(f"Compared with main's last green run: [{main['commit'][:9]}]({main['repo']}/commit/{main['commit']}) "
                   f"([run {main['run']}]({main['repo']}/actions/runs/{main['run']})).")
    else:
        out.append('No green run of main with a budget record yet: the main column is empty.')
    out += ['', f'| | this build | vs main | vs {base} | {rel} budget | left in budget | free (floor) |',
            '|---|--:|--:|--:|--:|--:|--:|']
    warn = []
    for key in ORDER:
        spec, now = budget['measures'][key], current['sizes'][key]
        used, cap = now['used'], now['capacity']
        goal = target(spec, cap)
        left, free, floor = goal - used, cap - used, spec.get('floor', 0)
        was = main['sizes'].get(key, {}).get('used') if main else None
        mark = ''
        if free < floor:
            mark = ' ❌'
            warn.append(f"{spec['label']}: {num(free)} B free, under the build's floor of {num(floor)} B")
        elif left < 0:
            mark = ' ⚠️'
            warn.append(f"{spec['label']}: {num(-left)} B over the {rel} budget")
        out.append(f"| {spec['label']} | {num(used)} | {delta(used - was) if was is not None else '–'} | "
                   f"{delta(used - spec['base'])} | {num(goal)} | {delta(left)}{mark} | "
                   f"{num(free)} of {num(cap)}{f' ({num(floor)})' if floor else ''} |")
    out += ['', f"Bytes. The {rel} budget is {base}'s measure plus the release's planned changes (`tools/budget135.json`):", '']
    for key in ORDER:
        spec = budget['measures'][key]
        out.append(f"- {spec['label']}: {num(spec['base'])}"
                   + ''.join(f'; {name} {delta(v)}' for name, v in spec.get('items', {}).items())
                   + (f"; {spec['note']}" if spec.get('note') else ''))
    if warn:
        out += ['', '**Over budget:**', ''] + [f'- {w}' for w in warn]
    return '\n'.join(out) + '\n'


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('action', choices=['measure', 'report'])
    ap.add_argument('--log', type=Path, default=ROOT / 'build/build.log')
    ap.add_argument('--factory', type=Path, default=ROOT / 'web/public/firmware/matryoshka-factory.bin')
    ap.add_argument('--current', type=Path, default=ROOT / 'build/budget.json')
    ap.add_argument('--main', type=Path, help="main's last green run's measure (absent: no main column)")
    ap.add_argument('--budget', type=Path, default=ROOT / 'tools/budget135.json')
    ap.add_argument('--out', type=Path)
    a = ap.parse_args()
    try:
        if a.action == 'measure':
            text = json.dumps(measure(a.log, a.factory), indent=1) + '\n'
        else:
            main_rec = json.loads(a.main.read_text()) if a.main and a.main.is_file() else None
            text = report(json.loads(a.current.read_text()), main_rec, json.loads(a.budget.read_text()))
    except (ValueError, OSError, KeyError) as e:
        print(f'budget_report: {e}', file=sys.stderr)
        return 1
    if a.out:
        a.out.parent.mkdir(parents=True, exist_ok=True)
        a.out.write_text(text)
    print(text, end='')
    return 0


if __name__ == '__main__':
    sys.exit(main())
