// SPDX-License-Identifier: GPL-3.0-only
// Speak (#1553): its text form, what a gate plays, and its phrases in the binary patch.
import { describe, expect, it } from 'vitest';
import { DEFS } from './modules';
import { encodePatch, formatOf, FORMAT_1_34 } from './patchbin';
import { readFromFm1 } from './patch-reader';
import { addModule, connect, emptyPatch } from './patch';
import { SPEAK_BYTES, SPEAK_TRACKS, speakBlock, speakBytes, speakInit, speakText, type SpeakState } from './speak';

const SR = 44118;
const N = 128;

/** play `blocks` blocks with the gate up for the first `held` of them; each block's outputs at its last sample */
function play(st: SpeakState, held: number, blocks: number, o: { phrase?: number; rate?: number; inton?: number; mode?: number } = {}): Record<string, number>[] {
  const out = Object.fromEntries([...SPEAK_TRACKS, 'busy', 'word'].map((k) => [k, new Float32Array(N)]));
  const rows: Record<string, number>[] = [];
  for (let b = 0; b < blocks; b++) {
    speakBlock(st, new Float32Array(N).fill(b < held ? 1 : 0), N, SR, o.phrase ?? 1, o.rate ?? 1, o.inton ?? 4, o.mode ?? 0, out);
    rows.push(Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v[N - 1]])));
  }
  return rows;
}
const busyBlocks = (rows: Record<string, number>[]): number => rows.filter((r) => r.busy === 1).length;
const withPhrase = (text: string): SpeakState => Object.assign(speakInit(), { data: speakBytes(text).bytes });

describe('Speak (#1553)', () => {
  it('reads ARPAbet as the CMU dictionary writes it and writes it back the same way', () => {
    expect(speakText(speakBytes('hh ah0 l ow1, w er1 l d. | Y EH2 S').bytes)).toBe('HH AH0 L OW1 , W ER1 L D . | Y EH1 S');
    expect(speakText(speakBytes('AA').bytes)).toBe('AA1');   // (a vowel with no digit is stressed)
  });

  it('names what it cannot read and refuses more than its data holds', () => {
    expect(speakBytes('HH QX OW1').error).toBe('unknown phoneme "QX"');
    expect(speakBytes('S1').error).toBe('unknown phoneme "S1"');   // (only a vowel takes a stress digit)
    expect(speakBytes(Array(SPEAK_BYTES).fill('AA1').join(' ')).error).toBeUndefined();
    expect(speakBytes(Array(SPEAK_BYTES + 1).fill('AA1').join(' ')).error).toMatch(/longer than/);
  });

  it('plays the phrase the phrase row picks, the first when there are fewer', () => {
    const text = 'AA1 | S IY1 , Y UW1 . | M';
    const len = (k: number): number => busyBlocks(play(withPhrase(text), 1, 400, { phrase: k }));
    expect(len(2)).toBeGreaterThan(2 * len(1));
    expect(len(8)).toBe(len(1));
  });

  it('speaks twice as long at rate 0.5', () => {
    const at = (rate: number): number => busyBlocks(play(withPhrase('HH AH0 L OW1'), 1, 400, { rate }));
    expect(at(0.5) / at(1)).toBeCloseTo(2, 1);
  });

  it('holds a last vowel while the gate is up, then fades it out', () => {
    const rows = play(withPhrase('HH AH0 L OW1'), 300, 340);
    expect(busyBlocks(rows)).toBeLessThan(300);   // (the phrase itself is over before the gate falls)
    expect(rows[299].av).toBe(1);                 // (its voicing still on)
    expect(rows[339].av).toBe(0);                 // (and gone REL after the gate fell)
    const short = play(withPhrase('HH AH0 L OW1 S'), 300, 300);   // (a voiceless last sound does not hold)
    expect(short[299].af).toBe(0);
  });

  it('moves its formants to the targets of the sound it plays, as octaves from 1 kHz', () => {
    const rows = play(withPhrase('IY1'), 1, 30);
    const f2 = rows[25].f2;   // (well into the vowel, past its 45 ms transition)
    expect(1000 * 2 ** f2).toBeCloseTo(2200, -1);
    expect(rows[25].pitch).toBeGreaterThan(0);   // (a stressed vowel lifts the pitch)
  });

  it('keeps words in curly braces, the mark on a word\'s first phoneme and never on a pause; a word runs to the next', () => {
    const text = '{HH AH0 L OW1} {W ER1 L D} , {Y EH1 S} | {N OW1}';
    expect(speakText(speakBytes(text).bytes)).toBe(text);
    expect(speakText(speakBytes('{, AA1} AE1').bytes)).toBe(', {AA1 AE1}');   // (only starts are kept: AE1 is in the word)
  });

  it('pulses word at the start of each word', () => {
    const starts = play(withPhrase('{HH AH0 L OW1} {W ER1 L D} , {Y EH1 S}'), 1, 400).filter((r) => r.word === 1).length;
    expect(starts).toBe(3);
  });

  it('in word mode says one word a gate, the next on the next gate, and starts over after the last', () => {
    const st = withPhrase('{S IY1} {Y UW1} , {L EY1 T ER0}');
    const said = (): number => busyBlocks(play(st, 1, 200, { mode: 1 }));
    const lens = [said(), said(), said(), said()];
    expect(lens[3]).toBe(lens[0]);              // (after "later" comes "see" again)
    expect(lens[2]).toBeGreaterThan(lens[1]);   // ("later", two syllables, after "you")
    const whole = busyBlocks(play(withPhrase('{S IY1} {Y UW1} , {L EY1 T ER0}'), 1, 400));
    expect(lens[0] + lens[1] + lens[2]).toBeLessThan(whole);   // (no pause said in word mode)
  });

  it('writes its phrases into the binary patch (format 74) and reads them back', () => {
    const p = emptyPatch('t');
    const m = addModule(p, DEFS.speak, 0, 0), out = addModule(p, DEFS.output, 0, 0);
    connect(p, DEFS, { module: m.id, port: 'av' }, { module: out.id, port: 'l' });   // (an unheard module is not sent)
    m.phrase = 'M AY1 N EY1 M | HH AH0 L OW1';
    expect(formatOf(p)).toBe(FORMAT_1_34);
    const back = readFromFm1(encodePatch(p), { name: 't' })!.patch.modules.find((x) => x.type === 'speak')!;
    expect(back.phrase).toBe(m.phrase);
  });
});
