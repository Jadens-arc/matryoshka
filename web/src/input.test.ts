// SPDX-License-Identifier: GPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachKeyboard, attachMidi, followOctave, isFm1In, otherFm1 } from './input';

// Exercise the installed event handlers without an audio device or a DOM dependency.
class Control extends EventTarget {
  isContentEditable = false;
  open = false;
  constructor(public tagName: string, public type = '') { super(); }
  matches(selector: string): boolean { return selector === ':open' && this.open; }
}

describe('computer keyboard focus', () => {
  let events: EventTarget;
  let active: boolean;
  const send = vi.fn();
  beforeEach(() => {
    events = new EventTarget();
    active = true;
    send.mockClear();
    vi.stubGlobal('window', events);
    vi.stubGlobal('HTMLElement', Control);
    attachKeyboard({ send }, () => active);
  });
  afterEach(() => vi.unstubAllGlobals());

  const key = (type: string, target: Control, value: string, extra = {}): Event => {
    const event = new Event(type, { cancelable: true });
    for (const [name, v] of Object.entries({ target, key: value, ...extra })) Object.defineProperty(event, name, { value: v });
    events.dispatchEvent(event);
    return event;
  };

  it.each([
    ['SELECT', ''], ['INPUT', 'checkbox'], ['INPUT', 'radio'],
    ['INPUT', 'range'], ['BUTTON', ''], ['SUMMARY', ''],
  ])('plays notes while %s %s retains focus', (tag, type) => {
    const target = new Control(tag, type);
    expect(key('keydown', target, 'f').defaultPrevented).toBe(true);
    key('keyup', target, 'f');
    expect(send.mock.calls).toEqual([[{ t: 'on', note: 65, vel: 0.8 }], [{ t: 'off', note: 65 }]]);
  });

  it('cancels repeated note keys without retriggering or changing the dropdown', () => {
    const select = new Control('SELECT');
    key('keydown', select, 'f');
    expect(key('keydown', select, 'f', { repeat: true }).defaultPrevented).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    key('keyup', select, 'f');
  });

  it.each([['INPUT', 'text'], ['INPUT', 'number'], ['TEXTAREA', '']])('protects text editing in %s %s', (tag, type) => {
    expect(key('keydown', new Control(tag, type), 'f').defaultPrevented).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it('protects contenteditable text, open dropdowns and inactive workspaces', () => {
    const text = new Control('DIV'); text.isContentEditable = true;
    const select = new Control('SELECT'); select.open = true;
    expect(key('keydown', text, 'f').defaultPrevented).toBe(false);
    expect(key('keydown', select, 'f').defaultPrevented).toBe(false);
    active = false;
    expect(key('keydown', new Control('BUTTON'), 'f').defaultPrevented).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it('preserves navigation keys and modifier shortcuts', () => {
    const select = new Control('SELECT');
    for (const k of ['ArrowDown', 'ArrowUp', 'Enter', ' ', 'Tab', 'Escape']) expect(key('keydown', select, k).defaultPrevented).toBe(false);
    for (const modifier of ['ctrlKey', 'metaKey', 'altKey']) expect(key('keydown', select, 'f', { [modifier]: true }).defaultPrevented).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it('changes octave once per press and releases notes even after focus changes', () => {
    const select = new Control('SELECT');
    expect(key('keydown', select, 'x').defaultPrevented).toBe(true);
    key('keydown', select, 'x', { repeat: true });
    key('keydown', select, 'f');
    active = false;
    key('keyup', new Control('INPUT', 'text'), 'f');
    expect(send.mock.calls).toEqual([[{ t: 'on', note: 77, vel: 0.8 }], [{ t: 'off', note: 77 }]]);
  });

  it('shares the octave with the on-screen keyboard: buttons and Z / X move the same notes, clamped', () => {
    vi.unstubAllGlobals();
    vi.stubGlobal('window', (events = new EventTarget()));
    vi.stubGlobal('HTMLElement', Control);
    const seen: number[] = [];
    const keys = attachKeyboard({ send }, () => true, (o) => seen.push(o));
    keys.shift(-1);
    key('keydown', new Control('BUTTON'), 'z');
    for (let i = 0; i < 5; i++) keys.shift(-1);
    expect(keys.octave()).toBe(-3);
    expect(seen).toEqual([-1, -2, -3]);
    key('keydown', new Control('BUTTON'), 'a');
    expect(send).toHaveBeenLastCalledWith({ t: 'on', note: 24, vel: 0.8 });
  });
});

describe('attachMidi', () => {
  it('ignores the input it is told to skip (the followed FM-1: its panel comes in through the mirror)', async () => {
    const mk = (id: string) => ({ id, name: 'FM-1', state: 'connected', onmidimessage: null as ((ev: unknown) => void) | null });
    const fm1 = mk('fm1'), keys = mk('keys');
    const nav = navigator as unknown as { requestMIDIAccess?: unknown };
    const saved = nav.requestMIDIAccess;
    nav.requestMIDIAccess = async () => ({ inputs: new Map([['fm1', fm1], ['keys', keys]]), outputs: new Map() });
    const sent: unknown[] = [];
    try {
      await attachMidi({ send: (m: unknown) => void sent.push(m) } as never, () => {}, undefined, (p) => p.id === 'fm1');
      fm1.onmidimessage!({ target: fm1, data: new Uint8Array([0xb0, 86, 127]) });
      keys.onmidimessage!({ target: keys, data: new Uint8Array([0x90, 60, 100]) });
    } finally {
      nav.requestMIDIAccess = saved;
    }
    expect(sent).toEqual([{ t: 'on', note: 60, vel: 100 / 127, ch: 1 }]);
  });

  it('ignores MIDI clock from an FM-1 (#473: it sends its clock all the time), but not its Start / Stop or another clock', async () => {
    const mk = (id: string, name: string) => ({ id, name, state: 'connected', onmidimessage: null as ((ev: unknown) => void) | null });
    const fm1 = mk('a', 'Felucca'), daw = mk('b', 'IAC Driver Bus 1');
    const nav = navigator as unknown as { requestMIDIAccess?: unknown };
    const saved = nav.requestMIDIAccess;
    nav.requestMIDIAccess = async () => ({ inputs: new Map([['a', fm1], ['b', daw]]), outputs: new Map() });
    const sent: unknown[] = [];
    try {
      await attachMidi({ send: (m: unknown) => void sent.push(m) } as never, () => {}, undefined, () => false, (p) => isFm1In(p, null));
      fm1.onmidimessage!({ target: fm1, data: new Uint8Array([0xf8]) });
      fm1.onmidimessage!({ target: fm1, data: new Uint8Array([0xfa]) });
      daw.onmidimessage!({ target: daw, data: new Uint8Array([0xf8]) });
    } finally {
      nav.requestMIDIAccess = saved;
    }
    expect(sent).toEqual([{ t: 'clockrun', on: true, top: true }, { t: 'clock' }]);
  });

  it('Start plays from the top; Continue after a Song Position plays from there; Continue alone plays on (#870, #596)', async () => {
    const daw = { id: 'b', name: 'IAC Driver Bus 1', state: 'connected', onmidimessage: null as ((ev: unknown) => void) | null };
    const nav = navigator as unknown as { requestMIDIAccess?: unknown };
    const saved = nav.requestMIDIAccess;
    nav.requestMIDIAccess = async () => ({ inputs: new Map([['b', daw]]), outputs: new Map() });
    const sent: unknown[] = [];
    try {
      await attachMidi({ send: (m: unknown) => void sent.push(m) } as never, () => {});
      for (const d of [[0xfa], [0xfc], [0xf2, 0, 0], [0xfb], [0xf2, 4, 0], [0xfb], [0xfb], [0xf2, 44, 2], [0xfc], [0xfb], [0xfc]])
        daw.onmidimessage!({ target: daw, data: new Uint8Array(d) });
    } finally {
      nav.requestMIDIAccess = saved;
    }
    expect(sent).toEqual([
      { t: 'clockrun', on: true, top: true },
      { t: 'clockrun', on: false },
      { t: 'clockrun', on: true, top: true }, // (Song Position 0: the top)
      { t: 'clockrun', on: true, top: true, at: 24 }, // (Song Position 4: four sixteenths, 24 clocks in)
      { t: 'clockrun', on: true }, // (no Song Position since: plays on)
      { t: 'clockrun', on: false }, // (Song Position 300 before a Stop holds for the Continue after it)
      { t: 'clockrun', on: true, top: true, at: 1800 },
      { t: 'clockrun', on: false },
    ]);
  });

  it('gives every channel message its channel, channel and poly aftertouch too (#1155, D-453)', async () => {
    const keys = { id: 'k', name: 'Launchkey MIDI', state: 'connected', onmidimessage: null as ((ev: unknown) => void) | null };
    const nav = navigator as unknown as { requestMIDIAccess?: unknown };
    const saved = nav.requestMIDIAccess;
    nav.requestMIDIAccess = async () => ({ inputs: new Map([['k', keys]]), outputs: new Map() });
    const sent: unknown[] = [];
    try {
      await attachMidi({ send: (m: unknown) => void sent.push(m) } as never, () => {});
      for (const d of [[0x94, 60, 127], [0xa4, 60, 64], [0xd4, 127], [0xb4, 1, 64], [0xe4, 0, 64], [0x84, 60, 0], [0xbf, 123, 0]])
        keys.onmidimessage!({ target: keys, data: new Uint8Array(d) });
    } finally {
      nav.requestMIDIAccess = saved;
    }
    expect(sent).toEqual([
      { t: 'on', note: 60, vel: 1, ch: 5 },
      { t: 'polyat', note: 60, v: 64 / 127, ch: 5 },
      { t: 'at', v: 1, ch: 5 },
      { t: 'cc', n: 1, v: 64, ch: 5 },
      { t: 'bend', v: 0, ch: 5 },
      { t: 'off', note: 60, ch: 5 },
      { t: 'panic', ch: 16 },
    ]);
  });
});

describe('isFm1In', () => {
  it('is the linked input whatever its name, or one named like an FM-1, never an update loader', () => {
    expect(isFm1In({ id: 'x', name: 'USB MIDI Device' }, 'x')).toBe(true);
    expect(isFm1In({ id: 'x', name: 'USB MIDI Device' }, 'y')).toBe(false);
    for (const name of ['Matryoshka FM-1', 'FM-1 (emu)', 'Felucca', 'FM1']) expect(isFm1In({ id: 'x', name }, null)).toBe(true);
    for (const name of ['ota-FM-1_700', 'Felucca Update', 'IAC Driver Bus 1', 'Modular Thing']) expect(isFm1In({ id: 'x', name }, null)).toBe(false);
  });
});

describe('otherFm1 (#698)', () => {
  it('skips an FM-1 other than the linked one, and nothing while none is linked', () => {
    expect(otherFm1({ id: 'rig', name: 'Matryoshka' }, 'mine')).toBe(true);
    expect(otherFm1({ id: 'mine', name: 'Matryoshka' }, 'mine')).toBe(false);
    expect(otherFm1({ id: 'k', name: 'KeyStep 37' }, 'mine')).toBe(false);   // (a keyboard still plays)
    expect(otherFm1({ id: 'rig', name: 'Matryoshka' }, null)).toBe(false);
  });
});

describe('followOctave', () => {
  it('moves the note keys by as much as the panel logic moved its octave', () => {
    let panel = 0;
    const shift = vi.fn();
    followOctave({ shift }, () => panel, () => { panel += 1; });
    expect(shift).toHaveBeenCalledWith(1);
    followOctave({ shift }, () => panel, () => { panel -= 2; });
    expect(shift).toHaveBeenLastCalledWith(-2);
  });
  it('leaves them alone when the button did not move the octave (another button, OCT on the SEQ page)', () => {
    const shift = vi.fn();
    followOctave({ shift }, () => 0, () => {});
    expect(shift).not.toHaveBeenCalled();
  });
});
