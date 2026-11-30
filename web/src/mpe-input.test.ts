// SPDX-License-Identifier: GPL-3.0-only
// MPE in (#1404, mpe-input.ts): off / auto / on, the lower zone, RPN 6 and RPN 0, what is taken and what passes on as
// without MPE, poly aftertouch with a zone.
import { describe, expect, it } from 'vitest';
import { MpeInput, type MpeKind, type MpeSink } from './mpe-input';

class Sink implements MpeSink {
  log: string[] = [];
  mpe(members: number): void {
    this.log.push(`zone ${members}`);
  }
  mpeExpr(ch: number, kind: MpeKind, v: number): void {
    this.log.push(`${kind} ${ch} ${v}`);
  }
  mpeBendRange(semis: number): void {
    this.log.push(`range ${semis}`);
  }
}

const rpn = (inp: MpeInput, s: Sink, ch: number, lsb: number, v: number): boolean[] =>
  [[101, 0], [100, lsb], [6, v]].map(([n, val]) => inp.take({ t: 'cc', n, v: val, ch }, [s]));

describe('MpeInput', () => {
  it('takes nothing while off', () => {
    const inp = new MpeInput();
    const s = new Sink();
    expect(inp.take({ t: 'bend', v: 0.5, ch: 2 }, [s])).toBe(false);
    expect(inp.take({ t: 'cc', n: 74, v: 10, ch: 3 }, [s])).toBe(false);
    expect(rpn(inp, s, 1, 6, 4)).toEqual([false, false, false]);
    expect(s.log).toEqual([]);
  });

  it('on: the whole lower zone; off again: none, and RPN 6 is not read', () => {
    const zones: number[] = [];
    const inp = new MpeInput((n) => zones.push(n));
    const s = new Sink();
    inp.enable('on', [s]);
    expect(inp.members).toBe(15);
    inp.enable('off', [s]);
    expect(inp.members).toBe(0);
    expect(rpn(inp, s, 1, 6, 4)).toEqual([false, false, false]);
    expect(inp.members).toBe(0);
    expect(s.log).toEqual(['zone 15', 'zone 0']);
    expect(zones).toEqual([15, 0]);
  });

  it('auto: no zone until RPN 6, which makes it and, at 0, ends it', () => {
    const zones: number[] = [];
    const inp = new MpeInput((n) => zones.push(n));
    const s = new Sink();
    inp.enable('auto', [s]);
    expect(inp.members).toBe(0);
    expect(s.log).toEqual([]);   // (no zone change: the engines keep playing)
    expect(inp.take({ t: 'bend', v: 0.5, ch: 2 }, [s])).toBe(false);   // no zone: as without MPE
    expect(rpn(inp, s, 2, 6, 4)[2]).toBe(false);   // RPN 6 on another channel than 1: no zone
    expect(rpn(inp, s, 1, 6, 4)).toEqual([false, false, true]);
    expect(inp.members).toBe(4);
    expect(inp.take({ t: 'at', v: 1, ch: 3 }, [s])).toBe(true);
    expect(rpn(inp, s, 1, 6, 0)[2]).toBe(true);
    expect(inp.members).toBe(0);
    expect(s.log).toEqual(['zone 4', 'press 3 127', 'zone 0']);
    expect(zones).toEqual([0, 4, 0]);
    inp.enable('on', [s]);
    inp.enable('auto', [s]);
    expect(inp.members).toBe(0);   // (on to auto: no zone until the next RPN 6)
  });

  it('an NRPN chosen after RPN 6 keeps its data entry from setting the zone', () => {
    const inp = new MpeInput();
    const s = new Sink();
    inp.enable('auto', [s]);
    const cc = (n: number, v: number): boolean => inp.take({ t: 'cc', n, v, ch: 1 }, [s]);
    expect([cc(101, 0), cc(100, 6), cc(99, 1), cc(6, 4)]).toEqual([false, false, false, false]);
    expect(inp.members).toBe(0);
  });

  it('poly aftertouch: with a zone only the master channel\'s plays; with none, any; off, any', () => {
    const inp = new MpeInput();
    const s = new Sink();
    const pat = (ch: number): boolean => inp.take({ t: 'polyat', note: 60, v: 0.5, ch }, [s]);
    expect(pat(3)).toBe(false);
    inp.enable('auto', [s]);
    expect(pat(3)).toBe(false);
    inp.enable('on', [s]);
    expect([pat(1), pat(3)]).toEqual([false, true]);   // (a member channel's: no job)
    s.log = [];
    expect(pat(16)).toBe(true);
    expect(s.log).toEqual([]);   // (never member expression)
  });

  it("routes a member channel's bend, pressure and CC 74, and drops its other controls", () => {
    const inp = new MpeInput();
    const s = new Sink();
    inp.enable('on', [s]);
    s.log = [];
    expect(inp.take({ t: 'bend', v: -1, ch: 2 }, [s])).toBe(true);
    expect(inp.take({ t: 'at', v: 1, ch: 16 }, [s])).toBe(true);
    expect(inp.take({ t: 'cc', n: 74, v: 100, ch: 5 }, [s])).toBe(true);
    expect(inp.take({ t: 'cc', n: 1, v: 100, ch: 5 }, [s])).toBe(true);
    expect(s.log).toEqual(['bend 2 -8192', 'press 16 127', 'timbre 5 100']);
  });

  it("leaves the master channel's controls to play as without MPE", () => {
    const inp = new MpeInput();
    const s = new Sink();
    inp.enable('on', [s]);
    expect(inp.take({ t: 'bend', v: 0.25, ch: 1 }, [s])).toBe(false);
    expect(inp.take({ t: 'cc', n: 64, v: 127, ch: 1 }, [s])).toBe(false);
  });

  it('RPN 6 on the master channel sets the member count; 0 removes the zone', () => {
    const inp = new MpeInput();
    const s = new Sink();
    inp.enable('on', [s]);
    s.log = [];
    expect(rpn(inp, s, 1, 6, 3)).toEqual([false, false, true]);
    expect(inp.members).toBe(3);
    expect(inp.take({ t: 'bend', v: 0, ch: 4 }, [s])).toBe(true);   // a member
    expect(inp.take({ t: 'bend', v: 0, ch: 5 }, [s])).toBe(true);   // outside the zone: ignored
    expect(s.log).toEqual(['zone 3', 'bend 4 0']);
    rpn(inp, s, 1, 6, 0);
    expect(inp.members).toBe(0);
    expect(inp.take({ t: 'bend', v: 0, ch: 5 }, [s])).toBe(false);   // no zone: every channel as without MPE
  });

  it('RPN 0 on a member channel sets the member bend range, reset by a new zone', () => {
    const inp = new MpeInput();
    const s = new Sink();
    inp.enable('on', [s]);
    s.log = [];
    expect(rpn(inp, s, 2, 0, 24)).toEqual([true, true, true]);   // (a member channel's other controls have no job)
    expect(rpn(inp, s, 2, 0, 120)[2]).toBe(true);
    expect(s.log).toEqual(['range 24', 'range 96']);
    expect(rpn(inp, s, 1, 0, 12)[2]).toBe(false);   // RPN 0 on the master channel: its bend stays ±2
    rpn(inp, s, 1, 6, 15);
    const late = new Sink();
    inp.replay(late);
    expect(late.log).toEqual(['zone 15']);
  });

  it('replays the zone and range to an engine that starts later', () => {
    const inp = new MpeInput();
    const s = new Sink();
    inp.replay(s);
    expect(s.log).toEqual([]);
    inp.enable('on', [s]);
    rpn(inp, s, 3, 0, 12);
    const late = new Sink();
    inp.replay(late);
    expect(late.log).toEqual(['zone 15', 'range 12']);
  });
});
