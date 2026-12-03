// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
// A drum track's row mute and solo in the editor (#1510, D-1551), as soloTrack does for tracks: a row solo mutes every
// other row of the track, again brings the mutes from before back; a row playing alone that the editor did not solo
// plays with every row again; a row muted by hand ends the solo (its mutes stay). Each change goes out as onRowMute's
// words at once; the engine's report (showSteps) is what the roll shows next.
import { describe, expect, it, vi } from 'vitest';
import { trackDrumRows } from './drum-rows';
import { Editor, type EditorEvents } from './editor';
import { FM1_PRESETS } from './presets';
import { ROWS_NONE, rowMuted, rowSoloed, rowsOf, soloRows, withRowMute } from './row-mutes';

vi.hoisted(() => {
  const g = globalThis as unknown as Record<string, unknown>;
  g.ResizeObserver ??= class { observe(): void {} unobserve(): void {} disconnect(): void {} };
  if (!document.fonts) Object.defineProperty(document, 'fonts', { value: { addEventListener() {}, ready: Promise.resolve() } });
  const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.checkVisibility ??= () => true;
  proto.scrollTo ??= () => {};
});

function setup() {
  document.body.innerHTML = '<div id="canvas"><div id="canvas-space"><div id="patch-world"><svg id="cables"></svg><div id="modules"></div><svg id="cable-glow"></svg><svg id="patch-preview"></svg></div></div></div><div id="dock"></div>';
  const sent: [number, number[]][] = [];
  const ev: EditorEvents = {
    onStructure() {}, onParam() {}, onAtt() {}, onBypass() {}, onRange() {}, onTrack() {}, onTransport() {},
    onLayout() {}, onError() {}, onSaveAssembly() {}, onRowMute: (id, rows) => sent.push([id, rows]),
  };
  const p = FM1_PRESETS['Verona Drum 1']();
  const editor = new Editor(document.getElementById('canvas')!, p, ev, document.getElementById('dock'));
  editor.rebuild();
  const id = p.modules.find((m) => m.type === 'steps')!.id;
  const notes = trackDrumRows(p, id).map((r) => r.note);
  return { editor, sent, id, notes, last: () => sent[sent.length - 1]?.[1] };
}

describe('row mute and solo (#1510)', () => {
  it('a row muted: its note in the words, sent at once; again: unmuted', () => {
    const { editor, id, notes, last } = setup();
    editor.rowMute(id, notes[1], true);
    expect(last()).toEqual(withRowMute(ROWS_NONE, notes[1], true));
    expect(editor.trackRows(id)).toEqual(last());
    editor.rowMute(id, notes[1], false);
    expect(last()).toEqual([0, 0, 0, 0]);
  });

  it('a row solo mutes every other row; again on it the mutes from before come back', () => {
    const { editor, sent, id, notes, last } = setup();
    const before = withRowMute(ROWS_NONE, notes[3], true);
    editor.rowMute(id, notes[3], true);
    editor.rowSolo(id, notes[0]);
    expect(last()).toEqual(soloRows(notes, notes[0]));
    expect(rowSoloed(last(), notes, notes[0])).toBe(true);
    editor.rowSolo(id, notes[2]);   // (another row soloed: the mutes from before the first solo are kept)
    expect(last()).toEqual(soloRows(notes, notes[2]));
    editor.rowSolo(id, notes[2]);
    expect(last()).toEqual(before);
    expect(sent.every(([x]) => x === id)).toBe(true);
  });

  it('a row playing alone that the editor did not solo (the FM-1 soloed it): every row plays again, notes no row plays stay', () => {
    const { editor, id, notes, last } = setup();
    const other = [...Array(128).keys()].find((n) => !notes.includes(n))!;
    editor.showSteps([{ id, pos: -1, mute: false, rows: withRowMute(soloRows(notes, notes[1]), other, true) }]);
    editor.rowSolo(id, notes[1]);
    expect(last()).toEqual(rowsOf([other]));
  });

  it('a row muted by hand ends the solo: its mutes stay, S again solos afresh', () => {
    const { editor, id, notes, last } = setup();
    editor.rowSolo(id, notes[0]);
    editor.rowMute(id, notes[0], true);
    const now = withRowMute(soloRows(notes, notes[0]), notes[0], true);
    expect(last()).toEqual(now);
    editor.rowMute(id, notes[0], false);
    editor.rowSolo(id, notes[0]);   // (plays alone again, no solo of the editor's on: every row plays)
    expect(last()).toEqual([0, 0, 0, 0]);
  });

  it('the open roll follows the engine\'s row mutes and its M / S go through the editor', () => {
    const { editor, id, notes, last } = setup();
    editor.openRoll(id);
    const roll = document.querySelector<HTMLElement>('.roll')!;
    const m = (n: number) => roll.querySelector<HTMLElement>(`.roll-key[data-note="${n}"] .roll-rmute`)!;
    expect(roll.querySelectorAll('.roll-rmute').length).toBe(notes.length);
    editor.showSteps([{ id, pos: -1, mute: false, rows: withRowMute(ROWS_NONE, notes[2], true) }]);
    expect(m(notes[2]).classList.contains('on')).toBe(true);
    m(notes[4]).click();
    expect(rowMuted(last(), notes[4])).toBe(true);
    expect(m(notes[4]).classList.contains('on')).toBe(true);   // (shown at once, before the engine says)
    roll.querySelector<HTMLElement>(`.roll-key[data-note="${notes[4]}"] .roll-rsolo`)!.click();
    expect(last()).toEqual(soloRows(notes, notes[4]));
  });
});
