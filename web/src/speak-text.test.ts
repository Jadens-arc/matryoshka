// SPDX-License-Identifier: GPL-3.0-only
// Plain text to Speak's phonemes (#1553): what a typed sentence becomes.
import { describe, expect, it } from 'vitest';
import { speakBytes } from './speak';
import { textToPhonemes } from './speak-text';

describe('text to phonemes (#1553)', () => {
  it('says ordinary sentences in phonemes Speak reads', () => {
    for (const s of ['The quick brown fox jumps over the lazy dog.', 'I am a talking synthesizer!', 'Speak and spell, ready to play.',
      'Information station: please wait.', 'Happy birthday to you', 'What time is it?'])
      expect(speakBytes(textToPhonemes(s)).error, s).toBeUndefined();
  });

  it('turns punctuation into pauses, sentence ends and phrase breaks, reads digits, and keeps each word in braces', () => {
    expect(textToPhonemes('hello world')).toBe('{HH AH0 L OW1} {W ER1 L D}');
    expect(textToPhonemes('yes, no. okay? | 2')).toBe('{Y EH1 S} , {N OW1} . {OW2 K EY1} . | {T UW1}');
  });

  it('gives a content word one stressed vowel and leaves a function word unstressed', () => {
    const p = textToPhonemes('the station');
    expect(p.startsWith('{DH AH0} ')).toBe(true);
    expect(p.match(/[A-Z]+1/g)).toEqual(['EY1']);   // (station: stress before -tion)
    expect(textToPhonemes('about').match(/[A-Z]+1/g)).toEqual(['AW1']);   // (an unstressed a- prefix)
  });

  it('says a consonant written twice once', () => {
    expect(textToPhonemes('happy')).toBe('{HH AE1 P IY0}');
    expect(textToPhonemes('little').split(' ').filter((n) => n === 'T')).toHaveLength(1);
  });
});
