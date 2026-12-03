// SPDX-License-Identifier: GPL-3.0-only
// A drum track's row mutes over the link (#1510, D-1551): MUTE_NOW from firmware with FEATURE25_ROW_MUTE carries the
// track's rows (the event's `rows`), and the editor's row mutes go out as an 18-byte MUTE only to such firmware.
import { expect, it } from 'vitest';
import { DeviceLink, deviceIndex, type DeviceEvent } from './device';
import { DEFS } from './modules';
import { addModule, newPatch } from './patch';
import { CMD, FEATURE25_ROW_MUTE, frame, parse } from './protocol';
import { rowBytes, withRowMute } from './row-mutes';

type FakePort = { id: string; name: string; manufacturer: string; state: string; onmidimessage: ((ev: { data: Uint8Array }) => void) | null; send: (d: Uint8Array) => void; sent: Uint8Array[] };
const port = (id: string): FakePort => {
  const p: FakePort = { id, name: 'FM-1', manufacturer: '', state: 'connected', onmidimessage: null, sent: [], send: (d) => void p.sent.push(d) };
  return p;
};
async function linked(): Promise<{ link: DeviceLink; inp: FakePort; out: FakePort }> {
  const inp = port('i'), out = port('o');
  out.send = (d) => {
    out.sent.push(d);
    if (parse(d)?.cmd === CMD.hello) queueMicrotask(() => inp.onmidimessage?.({ data: frame(CMD.info, [1, 64, 255, 3, 1, 0, 1, 48, 48]) }));
  };
  const g = globalThis as unknown as { window?: unknown; navigator: { requestMIDIAccess?: unknown } };
  const saved = g.navigator.requestMIDIAccess, savedWin = g.window;
  g.window ??= globalThis;
  g.navigator.requestMIDIAccess = async () => ({ inputs: new Map([[inp.id, inp]]), outputs: new Map([[out.id, out]]), onstatechange: null });
  const link = new DeviceLink();
  try { await link.connect(); } finally { g.navigator.requestMIDIAccess = saved; g.window = savedWin; }
  link.info!.features |= 4;   // (Steps tracks)
  return { link, inp, out };
}

it('MUTE_NOW: a track\'s rows when the payload carries them, none from older firmware', async () => {
  const { link, inp } = await linked();
  const got: DeviceEvent[] = [];
  link.onEvent = (e) => { if (e.kind === 'mute') got.push(e); };
  const rows = withRowMute(withRowMute([0, 0, 0, 0], 36, true), 100, true);
  inp.onmidimessage?.({ data: frame(CMD.muteNow, [2, 0, ...rowBytes(rows)]) });
  inp.onmidimessage?.({ data: frame(CMD.muteNow, [3, 1]) });
  expect(got).toEqual([{ kind: 'mute', module: 2, on: false, rows }, { kind: 'mute', module: 3, on: true }]);
  expect(got[1]).not.toHaveProperty('rows', expect.anything());
});

it('rowMutes sends an 18-byte MUTE with the track\'s mute only to firmware with FEATURE25_ROW_MUTE', async () => {
  const { link, out } = await linked();
  const patch = newPatch(DEFS), st = addModule(patch, DEFS.steps, 0, 0);
  const mi = deviceIndex(patch, st.id);
  expect(mi).toBeGreaterThanOrEqual(0);
  const rows = withRowMute([0, 0, 0, 0], 38, true);
  out.sent.length = 0;
  link.info!.features25 = 0;
  link.rowMutes(patch, st.id, false, rows);
  expect(out.sent).toHaveLength(0);
  link.info!.features25 = FEATURE25_ROW_MUTE;
  link.rowMutes(patch, st.id, true, rows);
  expect(out.sent.map((d) => parse(d))).toEqual([{ cmd: CMD.mute, payload: [mi, 1, ...rowBytes(rows)] }]);
  expect(parse(out.sent[0])!.payload).toHaveLength(18);
});
