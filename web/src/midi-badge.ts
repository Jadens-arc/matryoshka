// SPDX-License-Identifier: GPL-3.0-only
// The matching MIDI badges of a sidechain across FM-1s (D-1502): a Note Out's card says what it sends, a Compressor set to
// SIDE = MIDI says what it listens for, in the same words and the same colour, so the two ends of a link with no cable
// match at a glance. Hovering either says what the other end is.
import { NOTE_NAMES, type ModuleInst } from './patch';
import { NOTE_OUT_NOTE, SIDE_CC, SIDE_CHANNEL } from './modules';

/** the message a module sends (Note Out) or listens for (a Compressor at SIDE = MIDI): `CC119 ch16`, `C1 ch5`; null when
 * it has no MIDI end (a Compressor at SIDE = input, any other module) */
export function midiLink(m: Pick<ModuleInst, 'type' | 'params'>): { text: string; title: string } | null {
  const p = m.params;
  if (m.type === 'nout') {
    const ch = Math.round(p.channel ?? SIDE_CHANNEL);
    const cc = Math.round(p.send ?? 1) === 1;
    const n = Math.round(cc ? (p.cc ?? SIDE_CC) : (p.note ?? NOTE_OUT_NOTE));
    const what = cc ? `CC ${n}` : `note ${NOTE_NAMES[n]}`;
    return {
      text: `MIDI ⇢ ${cc ? `CC${n}` : NOTE_NAMES[n]} ch${ch}`,
      title: `Sends ${what} on MIDI channel ${ch} from the FM-1. On another FM-1 that a host or a MIDI cable forwards it to, a Compressor with SIDE = MIDI on channel ${ch}, ${what} ducks on it${cc ? '' : ', and a Voicing on channel ' + ch + ' plays it'}.`,
    };
  }
  if (m.type === 'dyn' && Math.round(p.sidesrc ?? 0) === 1) {
    const ch = Math.round(p.sidech ?? SIDE_CHANNEL), msg = Math.round(p.sidemsg ?? SIDE_CC);
    const name = msg < 128 ? `CC${msg}` : NOTE_NAMES[msg - 128];
    const what = msg < 128 ? `CC ${msg}` : `note ${NOTE_NAMES[msg - 128]}`;
    return {
      text: `⇢ MIDI ${name} ch${ch}`,
      title: `Ducks on ${what} from MIDI channel ${ch}: another FM-1's Note Out sending ${what} on channel ${ch} (a factory drum machine's SC OUT sends CC 119 on channel 16), forwarded here by a host or a MIDI cable. The side jack is unused while SIDE is MIDI.`,
    };
  }
  return null;
}
