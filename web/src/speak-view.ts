// SPDX-License-Identifier: GPL-3.0-only
// A Speak card's phrases (#1553): a field for plain words (speak-text.ts turns them into phonemes on Enter) over its
// ARPAbet text in a box, read as speak.ts reads it. A phrase that does not read (an unknown phoneme, more than the data
// holds) is shown with the reason and not kept; one that reads replaces the module's.
import { SPEAK_BYTES, SPEAK_DEFAULT, speakBytes, speakText } from './speak';
import { textToPhonemes } from './speak-text';
import type { ModuleInst } from './patch';

export function speakBox(m: ModuleInst, set: (text: string) => void): HTMLElement {
  const el = document.createElement('div');
  el.className = 'speak-box';
  const words = document.createElement('input');
  words.className = 'speak-words';
  words.placeholder = 'type words, Enter';
  words.spellcheck = false;
  words.title = 'Plain English, turned into the phonemes below by rule when you press Enter (fix a word there if it comes out wrong). , a short pause, . ! ? a sentence end, | the next phrase.';
  const box = document.createElement('textarea');
  box.className = 'speak-phrase';
  box.rows = 3;
  box.spellcheck = false;
  box.value = m.phrase ?? SPEAK_DEFAULT;
  box.title = `ARPAbet phonemes, as the CMU Pronouncing Dictionary writes them: HH AH0 L OW1. A vowel's digit is its stress (0 unstressed). , a short pause, . a sentence end, | the next phrase (the phrase row picks one). ${SPEAK_BYTES} phonemes at most.`;
  const why = document.createElement('div');
  why.className = 'speak-why';
  const take = (text: string): void => {
    const r = speakBytes(text);
    why.textContent = r.error ?? '';
    if (r.error) return;
    box.value = speakText(r.bytes);
    set(box.value);
  };
  for (const f of [words, box]) f.onkeydown = (e) => e.stopPropagation(); // (typing is not the app's shortcuts)
  words.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const p = textToPhonemes(words.value);
    box.value = p;
    take(p);
  });
  box.onchange = () => take(box.value);
  el.append(words, box, why);
  return el;
}
