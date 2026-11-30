// SPDX-License-Identifier: GPL-3.0-only
/**
 * MPE in for the editor's engines (#1404, experimental: the FM-1 & MIDI menu's MPE choice, off / auto / on, auto as made;
 * the FM-1's own is MENU > MIDI 2/4 > MPE EXP, firmware/src/midi_input.h, which this follows message for
 * message). With a zone, the lower one: master channel 1 plays the performance controls as the MIDI channel does without
 * it (channel aftertouch on Main's at, poly aftertouch on each key's part), member channels 2 .. 1 + `members` carry each
 * note's own bend, pressure (channel aftertouch) and timbre (CC 74), and the other channels' controls are not taken. RPN 6
 * (the MPE Configuration Message) on the master channel sets the member count (0: no zone, every channel plays as without
 * MPE until the next one); RPN 0 on a member channel sets the member bend range. Auto starts with no zone, so only a
 * controller that sends RPN 6 makes one; on starts with the whole lower zone. Notes are not taken here: the engines judge
 * their channels (Engine.noteOn). Off, nothing is taken and RPN 6 is not read.
 */
import type { HostMsg } from './worklet';

export type MpeKind = 'bend' | 'press' | 'timbre';
/** the MPE choice: never, from the controller's RPN 6, or the whole lower zone (midi_input.h MPE_OFF / AUTO / ON) */
export type MpeMode = 'off' | 'auto' | 'on';
export const MPE_MODES: readonly MpeMode[] = ['off', 'auto', 'on'];
/** an engine that plays MPE: engine.ts Engine, fm1-engine.ts Fm1Engine (engine.c eng_mpe) */
export interface MpeSink {
  mpe(members: number): void;
  mpeExpr(ch: number, kind: MpeKind, v: number): void;
  mpeBendRange(semis: number): void;
}

export class MpeInput {
  private mode: MpeMode = 'off';
  /** the zone's member channels now (0: none) */
  members = 0;
  private range = 48;
  /** each channel's RPN chosen (CC 101, CC 100), 127 none */
  private readonly rpn = new Uint8Array(32).fill(127);

  /** `onZone`: the zone's member channels after every change (the editor's MPE line shows it) */
  constructor(private readonly onZone: (members: number) => void = () => {}) {}

  /** MPE chosen: on the whole lower zone, auto and off none (auto: until RPN 6) */
  enable(mode: MpeMode, sinks: MpeSink[]): void {
    this.mode = mode;
    this.rpn.fill(127);
    const z = mode === 'on' ? 15 : 0;
    if (z !== this.members) this.zone(z, sinks);
    else this.onZone(this.members);
  }

  /** an engine that starts later (the FM-1 engine once compiled) takes the zone as it is */
  replay(sink: MpeSink): void {
    if (!this.members) return;
    sink.mpe(this.members);
    if (this.range !== 48) sink.mpeBendRange(this.range);
  }

  /** a bend, control change, channel or poly aftertouch: true when MPE took it (the caller passes the rest on as without
   * MPE) */
  take(m: HostMsg, sinks: MpeSink[]): boolean {
    if (this.mode === 'off' || (m.t !== 'bend' && m.t !== 'cc' && m.t !== 'at' && m.t !== 'polyat')) return false;
    const ch = m.ch ?? 1;
    const member = this.members > 0 && ch >= 2 && ch <= 1 + this.members;
    if (m.t === 'cc' && (m.n === 101 || m.n === 100 || m.n === 99 || m.n === 98 || m.n === 6) && this.rpnCc(ch, m.n, m.v, sinks)) return true;
    if (member) {
      const [kind, v]: [MpeKind, number] | [null, 0] =
        m.t === 'bend' ? ['bend', Math.round(m.v * 8192)] : m.t === 'at' ? ['press', Math.round(m.v * 127)] : m.t === 'cc' && m.n === 74 ? ['timbre', m.v] : [null, 0];
      if (kind) for (const s of sinks) s.mpeExpr(ch, kind, v);
      return true; // (a member channel's other controls have no job)
    }
    return this.members > 0 && ch !== 1; // (with a zone only the master channel's controls play)
  }

  private zone(n: number, sinks: MpeSink[]): void {
    this.members = Math.max(0, Math.min(15, n | 0));
    this.range = 48;
    this.rpn.fill(127);
    for (const s of sinks) s.mpe(this.members);
    this.onZone(this.members);
  }

  /** CC 101 / 100 / 99 / 98 / 6: true when an RPN this zone takes used the data entry. An NRPN chosen (CC 99, 98)
   * unchooses the RPN, so its data entry passes on as without MPE */
  private rpnCc(ch: number, n: number, v: number, sinks: MpeSink[]): boolean {
    const at = (ch - 1) * 2;
    if (n === 99 || n === 98) {
      this.rpn[at] = this.rpn[at + 1] = 127;
      return false;
    }
    if (n !== 6) {
      this.rpn[at + (n === 100 ? 1 : 0)] = v;
      return false;
    }
    if (this.rpn[at] !== 0) return false;
    const lsb = this.rpn[at + 1];
    if (lsb === 6 && ch === 1) this.zone(v, sinks);
    else if (lsb === 0 && this.members > 0 && ch >= 2 && ch <= 1 + this.members) {
      this.range = Math.min(96, v);
      for (const s of sinks) s.mpeBendRange(this.range);
    } else return false;
    return true;
  }
}
