// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-3.0-only
import { describe, expect, it } from 'vitest';
import { BUTTON_ID, CONDITIONS, CONTROLS, HELP_STATE_NAME, HELP_STATES, sheetRows, type Condition, type ControlRow, type HelpState } from './controls';
import { ControlsStrip, conditionHolds, heldButtons, knobsOnlyHeld, MORE_KEY, SHEET_ROWS, stripPatch, stripView, type StripInput } from './controls-strip';
import { setKind, setPages } from './buttons';
import { DEFS } from './modules';
import { addModule, connect, emptyPatch, type Patch } from './patch';
import { binaryPage } from './patchbin';
import { devicesOf } from './pages';
import { withFxBus } from './factory-bank';
import { convertLegacyBus } from './fx-drawer';
import { fxBusOf, type FxStageKind } from './fx-legacy';
import { deviceSection } from './patchbin';
import { deviceView } from './poly';

/** Main, an oscillator into a VCA into the Output; FX a Toggle of the VCA labelled DRIVE, LFO a Gate with no cable (no
 * job), EDIT a Page button, ARP a Gate cabled into the VCA's cv that switches */
function rig(): { p: Patch; osc: number } {
  const p = emptyPatch('t');
  const main = addModule(p, DEFS.fm1, 0, 0);
  const osc = addModule(p, DEFS.osc, 200, 0);
  const vca = addModule(p, DEFS.vca, 400, 0);
  const out = addModule(p, DEFS.output, 600, 0);
  connect(p, DEFS, { module: main.id, port: 'pitch' }, { module: osc.id, port: 'pitch' });
  connect(p, DEFS, { module: osc.id, port: 'out' }, { module: vca.id, port: 'in' });
  connect(p, DEFS, { module: vca.id, port: 'out' }, { module: out.id, port: 'l' });
  connect(p, DEFS, { module: main.id, port: 'arp' }, { module: vca.id, port: 'cv' });
  setKind(p, 'fx', 'bypass');
  main.panel = { ...main.panel, targets: { fx: { module: vca.id } }, labels: { fx: 'DRIVE' }, toggle: ['arp'] };
  setKind(p, 'lfo', 'gate');
  setKind(p, 'edit', 'page');
  setPages(p, 'edit', [{ device: `m${osc.id}`, page: 0 }]);
  setKind(p, 'arp', 'gate');
  return { p, osc: osc.id };
}

/** every condition holding (bit c: CONDITIONS[c - 1]) but MIDI learn mode, which makes K1..K4 pick a row and HOME end it */
const ALL_CONDS = CONDITIONS.reduce((m, c, i) => (c === 'learning' ? m : m | (1 << (i + 1))), 0);
const cond = (...on: Condition[]): number => on.reduce((m, c) => m | (1 << (CONDITIONS.indexOf(c) + 1)), 0);
const at = (s: HelpState, o: Partial<StripInput> = {}): StripInput => ({ state: HELP_STATES.indexOf(s), held: 0, stepHeld: false, conditions: ALL_CONDS, ...o });
const ids = (rows: { id: string }[]): string[] => rows.map((r) => r.id);
/** the table's rows of a state's tab, in its order, whose condition holds (all conditions on: the positive ones) */
const tableRows = (s: HelpState, tab: 'state' | 'everywhere', conds = ALL_CONDS): string[] =>
  sheetRows(s, tab).filter((r): r is ControlRow => 'gesture' in r).filter((r) => conditionHolds(r.when, conds)).map((r) => r.id);

describe('the controls strip is made from the controls table (#554, controls.ts)', () => {
  it.each(HELP_STATES)('%s: the state\'s rows and its EVERYWHERE rows, in the table\'s order', (s) => {
    const v = stripView(at(s));
    expect(v.state).toBe(s);
    expect(v.name).toBe(HELP_STATE_NAME[s]);
    expect(v.held).toBeNull();
    expect(ids([...v.rows, ...v.more])).toEqual(tableRows(s, 'state'));
    expect(v.rows.length, 'the sheet\'s first screen').toBe(Math.min(SHEET_ROWS, tableRows(s, 'state').length));
    expect(ids(v.everywhere)).toEqual(tableRows(s, 'everywhere'));
    expect(v.rows.length, 'every state lists rows').toBeGreaterThan(0);
  });

  /** the factory bus on the rig, made into an FX drawer (each stage an effect device of its own) */
  const drawerRig = (omit: readonly FxStageKind[] = []) => {
    const built = withFxBus(rig().p, { omit }), bus = fxBusOf(built, DEFS)!;
    const p = convertLegacyBus(built);
    return { p, bus, compiled: stripPatch(p), devs: deviceSection(p, deviceView(p, true).patch) };
  };

  it('a patch with an FX rack reserves FX (its legacy binding is not shown) and lists FX opening the first effect', () => {
    const legacy = rig().p;
    expect(stripPatch(legacy).buttons.some((b) => b.button === 'FX')).toBe(true);
    const { bus, compiled, devs } = drawerRig();
    expect(compiled.buttons.some((b) => b.button === 'FX')).toBe(false);
    const normal = stripView(at('device'), compiled);
    expect(ids([...normal.rows, ...normal.more])).toContain('fx-open');
    const device = devs.findIndex((d) => d.asm === bus.stages[2].assembly), page = 0;
    expect(device).toBeGreaterThanOrEqual(0);
    const v = stripView(at('device', { device, devicePage: page }), compiled);
    expect(v.knobs).toEqual(Array.from({ length: 4 }, (_, k) => devs[device].pages[page].rows[k]?.label ?? ''));
    expect(ids(stripView(at('step', { held: 1 << BUTTON_ID.FX }), compiled).rows)).toEqual(['sr-accent']);
  });

  it('shows the Reverb effect page\'s helper-bound mix knob', () => {
    const { bus, compiled, devs } = drawerRig(['drive', 'chorus', 'delay']), stage = bus.stages[0];
    const device = devs.findIndex((d) => d.asm === stage.assembly);
    const page = devs[device].pages.findIndex((pg) => pg.rows.some((r) => stage.targets.includes(r.module)));
    const mix = devs[device].pages[page].rows.find((r) => stage.helpers.includes(r.module));
    expect(mix).toBeDefined();
    expect(stripView(at('device', { device, devicePage: page }), compiled).knobs).toContain(mix!.label);
    expect(compiled.buttons.some((b) => b.button === 'FX')).toBe(false);
  });

  it('a row\'s condition decides whether it shows (a device page, a Page button\'s list or not)', () => {
    const list = ids(stripView(at('device', { conditions: cond('list') })).rows);
    expect(list[0], 'HOME leaves the list, first').toBe('list-home');
    expect(list).toContain('list-pages');
    expect(list).not.toContain('device-pages');
    const plain = ids(stripView(at('device', { conditions: 0 })).rows);
    expect(plain).toContain('device-pages');
    expect(plain).not.toContain('list-home');
    expect(plain, 'no presets: no PRESET row').not.toContain('device-presets');
  });

  it('SEL held on the piano roll: the strip shows what SEL + something does there', () => {
    const v = stripView(at('roll', { held: 1 << BUTTON_ID.SEL }));
    expect(v.held).toBe('SEL');
    expect(ids(v.rows)).toEqual(CONTROLS.filter((r) => r.gesture.hold === 'SEL' && r.sheet?.roll !== undefined)
      .sort((a, b) => a.sheet!.roll! - b.sheet!.roll!).map((r) => r.id));
    expect(ids(v.rows)).toEqual(['pattern-load', 'roll-pitch', 'pen']);   // (the pattern store's load, #901; SEL + SAVE went, #1202 P1)
    expect(v.everywhere).toEqual([]);
  });

  it('a held drum step: velocity, chance, condition, ratchet, micro timing and locks, with K1..K4 named after them', () => {
    const v = stripView(at('drum', { stepHeld: true }));
    expect(v.held).toBe('step');
    expect(ids(v.rows)).toEqual(['held-velocity', 'held-chance-select', 'held-cond', 'held-ratchet', 'held-micro', 'lock-pages', 'lock-rows']);
    expect(v.knobs).toEqual(['p-lock rows', 'velocity', 'p-lock rows', 'trig condition']);
  });

  it('a held button with EVERYWHERE rows (PLAY: tempo, tap tempo), and one with nothing held + it (the state\'s own rows)', () => {
    expect(ids(stripView(at('device', { held: 1 << BUTTON_ID.PLAY })).rows)).toEqual(['tempo', 'tap-tempo']);
    const lfo = stripView(at('device', { held: 1 << BUTTON_ID.LFO }));
    expect(lfo.held).toBeNull();
    expect(ids([...lfo.rows, ...lfo.more])).toEqual(tableRows('device', 'state'));   // (a busy DEVICE tab: past SHEET_ROWS behind "+N more", D-917)
  });

  it('FX held in step record: the accent its own row holds while the keys play', () => {
    expect(ids(stripView(at('step', { held: 1 << BUTTON_ID.FX })).rows)).toEqual(['sr-accent']);
  });

  it('K1..K4 come from the rows that turn them (step record: K4 moves the cursor)', () => {
    expect(stripView(at('step')).knobs).toEqual(['', '', '', 'move cursor']);
    expect(stripView(at('device')).knobs).toEqual(Array(4).fill('adjust values'));
  });

  it('changing an order number in CONTROLS changes the strip\'s order, with no other change', () => {
    const all = () => { const v = stripView(at('step')); return ids([...v.rows, ...v.more]); };
    const before = all();
    const cursor = CONTROLS.find((r) => r.id === 'sr-cursor')!;
    const was = cursor.sheet!.step!;
    try {
      cursor.sheet!.step = 1;
      const after = all();
      expect(after[0]).toBe('sr-cursor');
      expect(after).not.toEqual(before);
      expect([...after].sort()).toEqual([...before].sort());
    } finally {
      cursor.sheet!.step = was;
    }
    expect(all()).toEqual(before);
  });

  it('a long state: the sheet\'s first 8 rows, the rest behind "+N more" (the patch buttons count, as on the sheet)', () => {
    const sp = stripPatch(rig().p);
    const v = stripView(at('device'), sp);
    const all = sheetRows('device', 'state').flatMap((r) => ('gesture' in r ? (conditionHolds(r.when, ALL_CONDS) ? [r.id] : []) : sp.buttons.map((b) => b.id)));
    expect(ids([...v.rows, ...v.more])).toEqual(all);
    expect(v.rows).toHaveLength(SHEET_ROWS);
    expect(v.more.length).toBe(all.length - SHEET_ROWS);
    expect(ids(v.everywhere), 'EVERYWHERE as now: never cut').toEqual(tableRows('device', 'everywhere'));
  });

  it('the patch buttons with a job, worded as the sheet lists them (help_ui.c help_patch_rows), where PATCH_BUTTONS sits', () => {
    const sp = stripPatch(rig().p);
    expect(sp.buttons).toEqual([
      { id: 'patch-fx', button: 'FX', does: 'drive on/off' },
      { id: 'patch-edit', button: 'EDIT', does: 'edit pages' },
      { id: 'patch-arp', button: 'ARP', does: 'arp on/off' },
    ]);
    const plain = stripView(at('device', { conditions: 0 }), sp);
    const order = ids([...plain.rows, ...plain.more]);
    expect(order.slice(-3), 'last on the device tab (PATCH_BUTTONS: 100)').toEqual(['patch-fx', 'patch-edit', 'patch-arp']);
    expect(ids([...stripView(at('roll'), sp).rows, ...stripView(at('roll'), sp).more])).not.toContain('patch-fx');
    expect(stripPatch(emptyPatch('none')).buttons, 'no Main: no patch buttons').toEqual([]);
  });

  it('a device page: K1..K4 named after the rows of the page in focus; without the patch, the table\'s words', () => {
    const { p, osc } = rig();
    const sp = stripPatch(p);
    const [d, pg] = binaryPage(p, `m${osc}`, 0)!;
    const want = devicesOf(p, DEFS).find((x) => x.key === `m${osc}`)!.pages[0].rows.slice(0, 4).map((r) => r.label);
    const v = stripView(at('device', { device: d, devicePage: pg }), sp);
    expect(v.knobs).toEqual([0, 1, 2, 3].map((k) => want[k] ?? ''));
    expect(v.knobs!.filter(Boolean).length).toBeGreaterThan(0);
    expect(stripView(at('device', { device: d, devicePage: pg }, ), null).knobs).toEqual(Array(4).fill('adjust values'));
    expect(stripView(at('device', { device: d, devicePage: pg, held: 1 << BUTTON_ID.HOME }), sp).knobs, 'HOME held: fine turns of the same rows').toEqual(v.knobs);
    expect(stripView(at('env', { device: d, devicePage: pg }), sp).knobs, 'elsewhere: the table').toEqual(Array(4).fill('device pg.1 params'));
  });

  it('the SEQ page with no step held: K1..K4 the track\'s LEN, RATE, SWING, GATE (D-1462); a held drum step has its editing knobs', () => {
    expect(HELP_STATES.filter(knobsOnlyHeld)).toEqual([]);
    const track = Array(4).fill('len rate swing gate');
    expect(stripView(at('roll')).knobs).toEqual(track);
    expect(stripView(at('drum')).knobs).toEqual(track);
    expect(stripView(at('roll', { stepHeld: true })).knobs).toBeNull();
    expect(stripView(at('drum', { stepHeld: true })).knobs).toEqual(['p-lock rows', 'velocity', 'p-lock rows', 'trig condition']);
    expect(stripView(at('step')).knobs, 'step record: K4 the cursor, no step to hold').toEqual(['', '', '', 'move cursor']);
  });

  it('heldButtons names the buttons by matrix id (OCT- and OCT+, not the OCT alias)', () => {
    expect(heldButtons((1 << BUTTON_ID['OCT-']) | (1 << BUTTON_ID['OCT+']) | (1 << BUTTON_ID.REC))).toEqual(['OCT-', 'OCT+', 'REC']);
  });
});

describe('ControlsStrip draws chips as the FM-1\'s sheet does', () => {
  it('the state\'s name, a chip per row, the held cap in gold, and nothing redrawn when nothing changed', () => {
    localStorage.removeItem(MORE_KEY);
    const s = new ControlsStrip();
    expect(s.el.hidden).toBe(true);
    s.draw(at('step'), 'emu');
    expect(s.el.hidden).toBe(false);
    expect(s.el.querySelector('.cs-name')!.textContent).toBe('STEP RECORD');
    expect([...s.el.querySelectorAll('.cs-rows:not(.cs-everywhere) .cs-chip')].map((c) => (c as HTMLElement).dataset.row)).toEqual(tableRows('step', 'state').slice(0, SHEET_ROWS));
    expect(s.el.querySelector('.cs-from')!.textContent).toContain('Emu');
    const first = s.el.firstChild;
    s.draw(at('step'), 'emu');
    expect(s.el.firstChild, 'the same state: not redrawn').toBe(first);
    s.draw(at('roll', { held: 1 << BUTTON_ID.SEL }), 'fm1');
    expect(s.el.classList.contains('mod')).toBe(true);
    expect(s.el.querySelector('.cs-name')!.textContent).toBe('SEL +');
    expect(s.el.querySelector('.cs-cap.held')!.textContent).toBe('SEL');
    expect(s.el.querySelector('.cs-everywhere')).toBeNull();
    expect(s.el.querySelector('.cs-from')!.textContent).toContain('your FM-1');
    s.draw(null, 'emu');
    expect(s.el.hidden).toBe(true);
  });

  it('"+N more" shows every row and back; the choice is kept for this viewer', () => {
    localStorage.removeItem(MORE_KEY);
    const sp = stripPatch(rig().p);
    const s = new ControlsStrip();
    s.draw(at('device'), 'emu', sp);
    const chips = (x: ControlsStrip): number => x.el.querySelectorAll('.cs-rows:not(.cs-everywhere) .cs-chip').length;
    const v = stripView(at('device'), sp);
    expect(chips(s)).toBe(SHEET_ROWS);
    const more = s.el.querySelector<HTMLButtonElement>('.cs-more')!;
    expect(more.textContent).toBe(`+${v.more.length} more`);
    more.click();
    expect(chips(s)).toBe(SHEET_ROWS + v.more.length);
    expect(s.el.querySelector('.cs-more')!.textContent).toBe('fewer');
    expect(s.el.querySelectorAll('.cs-chip.patch').length).toBe(3);
    expect(localStorage.getItem(MORE_KEY)).toBe('1');
    const again = new ControlsStrip();
    again.draw(at('device'), 'emu', sp);
    expect(chips(again), 'a new visit: still expanded').toBe(SHEET_ROWS + v.more.length);
    again.el.querySelector<HTMLButtonElement>('.cs-more')!.click();
    expect(chips(again)).toBe(SHEET_ROWS);
    expect(localStorage.getItem(MORE_KEY)).toBe('0');
    s.draw(at('sandbox'), 'emu', sp);
    expect(s.el.querySelector('.cs-more'), 'a state that fits: no toggle').toBeNull();
  });

  it('the K1..K4 column: the track\'s rows on the piano roll (D-1462), hidden with a step held there, the page\'s names on a device page', () => {
    const { p, osc } = rig();
    const sp = stripPatch(p);
    const s = new ControlsStrip();
    s.draw(at('roll'), 'emu', sp);
    expect(s.el.querySelector('.cs-kmap')).not.toBeNull();
    expect(s.el.classList.contains('no-kmap')).toBe(false);
    s.draw(at('roll', { stepHeld: true }), 'emu', sp);
    expect(s.el.querySelector('.cs-kmap')).toBeNull();
    const [d, pg] = binaryPage(p, `m${osc}`, 0)!;
    s.draw(at('device', { device: d, devicePage: pg }), 'emu', sp);
    expect(s.el.classList.contains('no-kmap')).toBe(false);
    expect([...s.el.querySelectorAll('.cs-kmap > div')].map((k) => k.lastChild!.textContent)).toEqual(stripView(at('device', { device: d, devicePage: pg }), sp).knobs!.map((t) => t || '–'));
  });
});
