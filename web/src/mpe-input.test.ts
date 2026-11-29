// SPDX-License-Identifier: GPL-3.0-only
// MPE in (#1404, mpe-input.ts): the lower zone, RPN 6 and RPN 0, what is taken and what passes on as without MPE.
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

  it('turns on the whole lower zone and off again', () => {
    const inp = new MpeInput();
    const s = new Sink();
    inp.enable(true, [s]);
    expect(inp.members).toBe(15);
    inp.enable(false, [s]);
    expect(inp.members).toBe(0);
    expect(s.log).toEqual(['zone 15', 'zone 0']);
  });

  it("routes a member channel's bend, pressure and CC 74, and drops its other controls", () => {
    const inp = new MpeInput();
    const s = new Sink();
    inp.enable(true, [s]);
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
    inp.enable(true, [s]);
    expect(inp.take({ t: 'bend', v: 0.25, ch: 1 }, [s])).toBe(false);
    expect(inp.take({ t: 'cc', n: 64, v: 127, ch: 1 }, [s])).toBe(false);
  });

  it('RPN 6 on the master channel sets the member count; 0 removes the zone', () => {
    const inp = new MpeInput();
    const s = new Sink();
    inp.enable(true, [s]);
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
    inp.enable(true, [s]);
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
    inp.enable(true, [s]);
    rpn(inp, s, 3, 0, 12);
    const late = new Sink();
    inp.replay(late);
    expect(late.log).toEqual(['zone 15', 'range 12']);
  });
});
