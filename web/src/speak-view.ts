// SPDX-License-Identifier: GPL-3.0-only
// A Speak card's phrases (#1553): its ARPAbet text in a box, read as speak.ts reads it. A phrase that does not read (an
// unknown phoneme, more than the data holds) is shown with the reason and not kept; one that reads replaces the module's.
import { SPEAK_BYTES, SPEAK_DEFAULT, speakBytes, speakText } from './speak';
import type { ModuleInst } from './patch';

export function speakBox(m: ModuleInst, set: (text: string) => void): HTMLElement {
  const el = document.createElement('div');
  el.className = 'speak-box';
  const box = document.createElement('textarea');
  box.className = 'speak-phrase';
  box.rows = 3;
  box.spellcheck = false;
  box.value = m.phrase ?? SPEAK_DEFAULT;
  box.title = `ARPAbet phonemes, as the CMU Pronouncing Dictionary writes them: HH AH0 L OW1. A vowel's digit is its stress (0 unstressed). , a short pause, . a sentence end, | the next phrase (the phrase row picks one). ${SPEAK_BYTES} phonemes at most.`;
  const why = document.createElement('div');
  why.className = 'speak-why';
  box.onkeydown = (e) => e.stopPropagation(); // (typing is not the app's shortcuts)
  box.onchange = () => {
    const r = speakBytes(box.value);
    why.textContent = r.error ?? '';
    if (r.error) return;
    box.value = speakText(r.bytes);
    set(box.value);
  };
  el.append(box, why);
  return el;
}
