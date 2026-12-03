#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
"""tools/budget_report.py: the build log's size lines, the factory region's size and the report (D-1195)."""
import json
from pathlib import Path
import tempfile
import unittest

import budget_report as br

# tools/build.py's notes as the firmware CI printed them for main 4e1887580 (run 47178727552), then the emulator bridge's
LOG = """\
  ok    image 572612 B; RAM .data+.bss 20228 B of 24448; pool 413516 B of 422016
  ok    .lowram 28540 B (8 B free after it, .ram_text and .c1_text); stacks: main 16128 B, supervisor 7936 B, core 1 3584 + 512 B
  ok    .fast_text 12796 B at 0x1c7ca38 (NOINIT 284 B free after it)
  ok    register access: hal/ only (src/, loader/ clean)
  ok    image 569472 B; RAM .data+.bss 19876 B of 24448; pool 413208 B of 422016
"""


class BudgetReportTests(unittest.TestCase):
    def setUp(self):
        self.budget = json.loads((br.ROOT / 'tools/budget135.json').read_text())

    def test_the_first_builds_size_lines_with_their_capacities(self):
        s = br.parse_log(LOG)
        self.assertEqual(s['image'], {'used': 572612, 'capacity': 581564})
        self.assertEqual(s['ram'], {'used': 20228, 'capacity': 24448})
        self.assertEqual(s['pool'], {'used': 413516, 'capacity': 422016})
        self.assertEqual(s['lowram'], {'used': 28540, 'capacity': 28548})
        self.assertEqual(s['fast_text'], {'used': 12796, 'capacity': 13080})

    def test_a_log_without_the_size_lines_fails_loudly(self):
        with self.assertRaisesRegex(ValueError, 'fast_text'):
            br.parse_log(LOG.replace('.fast_text', '.hot_text'))

    def test_the_factory_regions_size_comes_from_its_writer(self):
        self.assertEqual(br.region_size(), 73728)

    def test_every_measure_has_a_budget_and_the_baseline_meets_it(self):
        sizes = dict(br.parse_log(LOG), factory={'used': 59205, 'capacity': 73728})
        self.assertEqual(set(self.budget['measures']), set(br.ORDER))
        for key in br.ORDER:
            with self.subTest(measure=key):
                spec = self.budget['measures'][key]
                self.assertEqual(spec['base'], sizes[key]['used'])
                self.assertLessEqual(sizes[key]['used'], br.target(spec, sizes[key]['capacity']))

    def test_the_plans_end_state(self):
        # the plan's "left" row: flash ~3 KB, pool at least the floor (8,500 headroom at 1.34.0, ~300 over), region ~4.7 KB
        m = self.budget['measures']
        self.assertEqual(581564 - br.target(m['image'], 581564), 3152)
        self.assertEqual(br.target(m['pool'], 422016), 422016 - 8192)
        self.assertEqual(73728 - br.target(m['factory'], 73728), 4623)
        self.assertEqual(br.target(m['ram'], 24448), 20228)   # no new static RAM

    def test_report_columns_and_warnings(self):
        cur = {'sizes': dict(br.parse_log(LOG), factory={'used': 59217, 'capacity': 73728})}
        cur['sizes']['image'] = {'used': 580000, 'capacity': 581564}
        cur['sizes']['pool'] = {'used': 414000, 'capacity': 422016}
        main = {'commit': 'a' * 40, 'run': '7', 'repo': 'https://github.com/o/r', 'sizes': br.parse_log(LOG)}
        text = br.report(cur, main, self.budget)
        self.assertIn('[aaaaaaaaa](https://github.com/o/r/commit/' + 'a' * 40 + ') ([run 7](https://github.com/o/r/actions/runs/7))', text)
        self.assertIn('| image (flash) | 580,000 | +7,388 | +7,388 | 578,412 | −1,588 ⚠️ | 1,564 of 581,564 |', text)
        self.assertIn('| pool | 414,000 | +484 | +484 | 413,824 | −176 ❌ | 8,016 of 422,016 (8,192) |', text)
        self.assertIn('| factory region | 59,217 | – | +12 | 69,105 | +9,888 | 14,511 of 73,728 |', text)
        self.assertIn("- pool: 8,016 B free, under the build's floor of 8,192 B", text)
        self.assertIn('- image (flash): 1,588 B over the 1.35 budget', text)
        self.assertIn('No green run of main', br.report(cur, None, self.budget))

    def test_measure_writes_sizes_and_the_run(self):
        with tempfile.TemporaryDirectory() as d:
            log, fac = Path(d) / 'build.log', Path(d) / 'f.bin'
            log.write_text(LOG)
            fac.write_bytes(bytes(100))
            rec = br.measure(log, fac)
        self.assertEqual(rec['sizes']['factory'], {'used': 100, 'capacity': 73728})
        self.assertEqual(set(rec), {'commit', 'run', 'ref', 'repo', 'sizes'})


if __name__ == '__main__':
    unittest.main()
