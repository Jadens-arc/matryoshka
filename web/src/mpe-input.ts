// SPDX-License-Identifier: GPL-3.0-only
/**
 * MPE in for the editor's engines (#1404, experimental and opt-in: the FM-1 & MIDI menu's MPE switch; the FM-1's own is
 * MENU > MIDI 2/4 > MPE EXPERIMENTAL, firmware/src/midi_input.h, which this follows message for message). On, the lower
 * zone: master channel 1 plays the performance controls as the MIDI channel does without it, member channels 2 .. 1 +
 * `members` carry each note's own bend, pressure (channel aftertouch) and timbre (CC 74), and the other channels' controls
 * are not taken. RPN 6 (the MPE Configuration Message) on the master channel sets the member count (0: no zone, every
 * channel plays as without MPE until the next one); RPN 0 on a member channel sets the member bend range. Notes are not
 * taken here: the engines judge their channels (Engine.noteOn). Off, nothing is taken.
 */
import type { HostMsg } from './worklet';

export type MpeKind = 'bend' | 'press' | 'timbre';
/** an engine that plays MPE: engine.ts Engine, fm1-engine.ts Fm1Engine (engine.c eng_mpe) */
export interface MpeSink {
  mpe(members: number): void;
  mpeExpr(ch: number, kind: MpeKind, v: number): void;
  mpeBendRange(semis: number): void;
}

export class MpeInput {
  private on = false;
  /** the zone's member channels now (0: none) */
  members = 0;
  private range = 48;
  /** each channel's RPN chosen (CC 101, CC 100), 127 none */
  private readonly rpn = new Uint8Array(32).fill(127);

  /** MPE switched: the whole lower zone, or none */
  enable(on: boolean, sinks: MpeSink[]): void {
    this.on = on;
    this.zone(on ? 15 : 0, sinks);
  }

  /** an engine that starts later (the FM-1 engine once compiled) takes the zone as it is */
  replay(sink: MpeSink): void {
    if (!this.on) return;
    sink.mpe(this.members);
    if (this.range !== 48) sink.mpeBendRange(this.range);
  }

  /** a bend, control change or channel aftertouch: true when MPE took it (the caller passes the rest on as without MPE) */
  take(m: HostMsg, sinks: MpeSink[]): boolean {
    if (!this.on || (m.t !== 'bend' && m.t !== 'cc' && m.t !== 'at')) return false;
    const ch = m.ch ?? 1;
    const member = this.members > 0 && ch >= 2 && ch <= 1 + this.members;
    if (m.t === 'cc' && (m.n === 101 || m.n === 100 || m.n === 6) && this.rpnCc(ch, m.n, m.v, sinks)) return true;
    if (member) {
      const [kind, v]: [MpeKind, number] | [null, 0] =
        m.t === 'bend' ? ['bend', Math.round(m.v * 8192)] : m.t === 'at' ? ['press', Math.round(m.v * 127)] : m.n === 74 ? ['timbre', m.v] : [null, 0];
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
  }

  /** CC 101 / 100 / 6: true when an RPN this zone takes used the data entry */
  private rpnCc(ch: number, n: number, v: number, sinks: MpeSink[]): boolean {
    const at = (ch - 1) * 2;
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
