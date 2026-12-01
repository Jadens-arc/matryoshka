// SPDX-License-Identifier: GPL-3.0-only
// D-454: a Voicing on a channel of its own hears only that channel's notes also when the keys reach it through a
// Harmonizer, a Steps track and an Arpeggiator (Hera 6's path), the FM-1 on omni; engine.c does the same (golden kits
// chan-steps, chan-chain)
import { describe, expect, it } from 'vitest';
import { Engine } from './engine';
import { factoryWithPatterns } from './presets';

const sounding = (channel: number, note: number, ch: number): number[] => {
  const p = factoryWithPatterns('Hera 6');
  const voicings = p.modules.filter((m) => m.type === 'alloc');
  expect(voicings.length).toBeGreaterThan(0);
  for (const m of voicings) m.params.channel = channel;
  const e = new Engine(44118);
  e.channel = 0;
  e.load(p);
  e.noteOn(note, 0.8, ch);
  for (let i = 0; i < 40; i++) e.render(new Float32Array(128), new Float32Array(128));
  return e.voiceNotes().filter((n) => n.on).map((n) => n.note);
};

describe('a Voicing\'s channel through the keys path (D-454)', () => {
  it('a Voicing on channel 1 leaves a channel 5 note alone and plays a channel 1 note', () => {
    expect(sounding(1, 36, 5)).toEqual([]);
    expect(sounding(1, 36, 1)).not.toEqual([]);
  });
  it('a Voicing on channel 5 plays a channel 5 note', () => {
    expect(sounding(5, 36, 5)).not.toEqual([]);
    expect(sounding(5, 36, 1)).toEqual([]);
  });
  it('a Voicing on the device\'s channel plays every channel, the FM-1 on omni', () => {
    expect(sounding(0, 36, 5)).not.toEqual([]);
    expect(sounding(0, 36, 1)).toEqual(sounding(0, 36, 5));
  });
});
