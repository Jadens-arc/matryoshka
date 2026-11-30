// SPDX-License-Identifier: GPL-3.0-only
import type { AudioHost } from './audio';
import type { HostMsg } from './worklet';
import type { Editor } from './editor';
import { PANEL_BUTTONS } from './modules';
import { OCTAVE_MAX, OCTAVE_MIN } from './patch';

/** the note keys, C up to D# a bit more than an octave above; key i plays `keyBase(octave) + i` */
export const KEYS = 'awsedftgyhujkolp';
export { OCTAVE_MIN, OCTAVE_MAX };
export const keyBase = (octave: number): number => 60 + octave * 12;
const NON_TYPING_INPUTS = new Set(['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'color']);

/** Text editing owns letter keys; merely focusing a synth control does not. */
export function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.tagName === 'TEXTAREA' ||
    (target.tagName === 'INPUT' && !NON_TYPING_INPUTS.has((target as HTMLInputElement).type));
}

/** an expanded native dropdown: it owns its keys (navigation, typeahead). A closed one does not: focus stays on the patch
 *  picker after a patch is chosen from it, and the editor's shortcuts must still work (#1023). (`:open` is unknown to
 *  some browsers: then no dropdown counts as open.) */
export function isOpenSelect(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement) || target.tagName !== 'SELECT') return false;
  try {
    return target.matches(':open');
  } catch {
    return false;
  }
}

export interface NoteKeys {
  octave(): number;
  /** move the note keys by `d` octaves (clamped); held notes keep sounding until their key is released */
  shift(d: number): void;
  /** go to an octave (clamped), as when a patch opens; held notes keep sounding until their key is released */
  set(octave: number): void;
}

export function attachKeyboard(host: Pick<AudioHost, 'send'>, isActive: () => boolean, onOctave: (octave: number) => void = () => {}): NoteKeys {
  let octave = 0;
  const set = (to: number): void => {
    const o = Math.max(OCTAVE_MIN, Math.min(OCTAVE_MAX, Math.round(to)));
    if (o !== octave) (octave = o), onOctave(o);
  };
  const shift = (d: number): void => set(octave + d);
  const down = new Map<string, number>();
  window.addEventListener('keydown', (e) => {
    if (!isActive() || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || isTextEntry(e.target)) return;
    if (isOpenSelect(e.target)) return;
    const k = e.key.toLowerCase();
    const i = KEYS.indexOf(k);
    if (i < 0 && k !== 'z' && k !== 'x') return;
    // Also consume repeats: otherwise holding F starts native select typeahead.
    e.preventDefault();
    if (e.repeat) return;
    if (k === 'z') shift(-1);
    else if (k === 'x') shift(1);
    if (i >= 0 && !down.has(k)) {
      const note = keyBase(octave) + i;
      down.set(k, note);
      host.send({ t: 'on', note, vel: 0.8 });
    }
  });
  window.addEventListener('keyup', (e) => {
    const k = e.key.toLowerCase();
    const note = down.get(k);
    if (note !== undefined) {
      down.delete(k);
      host.send({ t: 'off', note });
    }
  });
  window.addEventListener('blur', () => {
    for (const note of down.values()) host.send({ t: 'off', note });
    down.clear();
  });
  return { octave: () => octave, shift, set };
}

/** a followed FM-1's button through its panel logic (`drive`): when that moved the panel's octave (OCT- / OCT+, not on
 * the SEQ page), the note keys and their display move by as much */
export function followOctave(keys: Pick<NoteKeys, 'shift'>, panelOctave: () => number, drive: () => void): void {
  const before = panelOctave();
  drive();
  const d = panelOctave() - before;
  if (d) keys.shift(d);
}

/** an input that is an FM-1: the linked one (`linkedId`, the link's input: macOS may show it under another name, #187),
 *  or one named like it (Matryoshka, FM-1, Felucca, the emulator's `FM-1 (emu)`); an update loader is none */
export const isFm1In = (port: Pick<MIDIPort, 'id' | 'name'>, linkedId?: string | null): boolean =>
  (!!linkedId && port.id === linkedId) || (/felucca|fm-?1|matryoshka/i.test(port.name ?? '') && !/ota-|felucca update/i.test(port.name ?? ''));

/** an FM-1 other than the linked one (#698): with two on one computer (the owner's test rig beside their own), the one
 *  the editor is not linked to plays nothing here and its Start / Stop moves nothing. Nothing linked: none is skipped */
export const otherFm1 = (port: Pick<MIDIPort, 'id' | 'name'>, linkedId?: string | null): boolean =>
  !!linkedId && port.id !== linkedId && isFm1In(port);

/** the emulator's virtual MIDI port (`m1emu serve`'s `FM-1 (emu)`, the scenarios' `FM-1 (emu <pid>)`, docs/EMULATOR.md): a
 *  developer's tool, never a user's FM-1. It plays nothing in the editor unless the editor is linked to it (a scenario's
 *  page connects to it), so scenarios running beside an open editor do not play or press its buttons (#1045) */
export const emulatorElsewhere = (port: Pick<MIDIPort, 'id' | 'name'>, linkedId?: string | null): boolean =>
  port.id !== linkedId && /\(emu[ )]/i.test(port.name ?? '');

/** a control change the editor takes instead of the engines (true: taken): CC 16..19 turn Main's knobs (the rows of the
 *  device page in focus), CC 80..86 press (64 and up) and let go its patch buttons as the FM-1's panel does, a switch
 *  flipping on the press, so the patch, the dock's button and both engines agree (#1041) */
export function editorCc(cc: { n: number; v: number }, editor: Pick<Editor, 'turnKnob' | 'pressButton'>): boolean {
  if (cc.n >= 16 && cc.n <= 19) editor.turnKnob(cc.n - 16, cc.v / 127);
  else if (cc.n >= 80 && cc.n < 80 + PANEL_BUTTONS.length) editor.pressButton(cc.n - 80, cc.v >= 64);
  else return false;
  return true;
}

/**
 * Asks for Web MIDI and plays from every input. Resolves to a switch (off: incoming messages are ignored and the notes
 * MIDI holds are released; the access itself stays until the page reloads), or null when MIDI could not be had.
 * `inputs` hears the number of inputs as it changes; `skip` names an input to ignore for now (an FM-1 whose panel the
 * mirror follows: its keys, knobs and buttons come in through the mirror, and here they would arrive twice).
 * `noClock` names an input whose MIDI clock (0xF8) is ignored: an FM-1, which sends its clock all the time (#473), so the
 * editor's tempo does not follow it unasked. Start plays from the top (`top`, also while running). Continue after a Song
 * Position plays from there (`at`: its sixteenths x 6 clock ticks, #596), also while running; Continue with no Song
 * Position since the last Start or Continue plays on (the FM-1's clock_in.h the same). Every channel message comes with
 * its channel (`ch`, 1..16: Live sends it on to the FM-1 on it, #1155); a note, a control change and pitch bend with their
 * input (`from`) too, for MIDI learn (#1067: never from an FM-1).
 */
export async function attachMidi(
  host: { send(msg: HostMsg, from?: MIDIInput): void },
  status: (s: string) => void,
  inputs?: (n: number) => void,
  skip: (port: MIDIInput) => boolean = () => false,
  noClock: (port: MIDIInput) => boolean = () => false,
): Promise<((on: boolean) => void) | null> {
  if (!navigator.requestMIDIAccess) {
    status('Web MIDI is not available in this browser');
    return null;
  }
  let access: MIDIAccess;
  try {
    access = await navigator.requestMIDIAccess();
  } catch (e) {
    status(`MIDI access denied: ${e}`);
    return null;
  }
  let on = true, spp = -1; // (the last Song Position, in sixteenths, since the last Start or Continue; -1 none)
  const held = new Set<number>();
  const message = (ev: MIDIMessageEvent): void => {
    if (!on || skip(ev.target as MIDIInput)) return;
    const [s, a, b] = ev.data ?? [];
    if (s === 0xf8) return noClock(ev.target as MIDIInput) ? undefined : void host.send({ t: 'clock' });
    if (s === 0xf2) return void (spp = a | (b << 7));
    if (s === 0xfc) return void host.send({ t: 'clockrun', on: false });
    if (s === 0xfa || s === 0xfb) {
      const at = s === 0xfa ? 0 : spp >= 0 ? spp * 6 : -1;
      spp = -1;
      return void host.send(at > 0 ? { t: 'clockrun', on: true, top: true, at } : at === 0 ? { t: 'clockrun', on: true, top: true } : { t: 'clockrun', on: true });
    }
    // the channel: a Voice allocator can take one only, and Live sends each message on to the FM-1 on it (#1155)
    const cmd = s & 0xf0, ch = (s & 0x0f) + 1;
    if (cmd === 0x90 && b > 0) {
      held.add(a | (ch << 7));
      host.send({ t: 'on', note: a, vel: b / 127, ch }, ev.target as MIDIInput);
    } else if (cmd === 0x80 || (cmd === 0x90 && b === 0)) {
      held.delete(a | (ch << 7));
      host.send({ t: 'off', note: a, ch }, ev.target as MIDIInput);
    } else if (cmd === 0xb0 && a === 123) host.send({ t: 'panic', ch });
    else if (cmd === 0xb0) host.send({ t: 'cc', n: a, v: b, ch }, ev.target as MIDIInput); // CC 1 = mod wheel, 16..19 = the Main module's knobs
    else if (cmd === 0xe0) host.send({ t: 'bend', v: (((b << 7) | a) - 8192) / 8192, ch }, ev.target as MIDIInput);
    else if (cmd === 0xd0) host.send({ t: 'at', v: a / 127, ch });   // (channel aftertouch: Main's at)
    else if (cmd === 0xa0) host.send({ t: 'polyat', note: a, v: b / 127, ch });   // (poly aftertouch: the key's part's pressure, D-453)
  };
  const hook = (): void => {
    for (const input of access.inputs.values()) input.onmidimessage = message;
    status(`${access.inputs.size} MIDI input(s)`);
    inputs?.(access.inputs.size);
  };
  access.onstatechange = hook;
  hook();
  return (next) => {
    on = next;
    if (on) return hook();
    for (const k of held) host.send({ t: 'off', note: k & 127, ch: k >> 7 });
    held.clear();
  };
}
