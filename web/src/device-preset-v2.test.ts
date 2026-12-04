// SPDX-License-Identifier: GPL-3.0-only
// DeviceLink's preset sends and reads against a stand-in FM-1 (D-1683): a 1.34 FM-1 (INFO byte 26 bit 0) gets a v2 record
// (PRESET_PUT2) for an FX drawer preset (keyed by the instrument's base structure, its DRAWER section naming the effects;
// the v1 FXD1 twin deleted), more than 176 values or pointers, and v1 PRESET_PUT for the rest; older firmware v1 only.
import { describe, expect, it } from 'vitest';
import { DeviceLink } from './device';
import { drawerFooter } from './fx-preset-format';
import { decodePresetV2 } from './preset-v2';
import { bytesToWords, CMD, frame, parse, PRESET2_CHUNK, PRESET_DATA2, PRESET_FLAG_DRAWER, PRESET_FLAG_V2, PRESET_GET2, PRESET_PUT2, presetQ16 } from './protocol';
import { drawerPresetStructure } from './structure';

type Port = { id: string; name: string; manufacturer: string; state: string; onmidimessage: ((ev: { data: Uint8Array }) => void) | null; send: (d: Uint8Array) => void };
const u16 = (v: number): number[] => [v & 0xff, (v >> 8) & 0xff];
const u32 = (v: number): number[] => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, v >>> 24];
const keyOf = (x: number[]): string => `${((x[0] | x[1] << 8 | x[2] << 16 | x[3] << 24) >>> 0).toString(16).padStart(8, '0')}/${String.fromCharCode(...x.slice(4, 20).filter(Boolean))}`;
const keyBytes = (key: string): number[] => {
  const [s, n] = key.split('/');
  return [...u32(parseInt(s, 16) >>> 0), ...Array.from({ length: 16 }, (_, i) => n.charCodeAt(i) || 0)];
};

/** an FM-1 with a preset store: `v134` 1.34 (INFO byte 26 bit 0: PRESET_PUT2 / GET2, PRESET's extra bytes), else 1.33.
 *  `lose`: the answers to drop (by command), once each */
function standIn(v134: boolean) {
  const store = new Map<string, { v2: boolean; words: number[] }>();   // (v1: the values' Q16 words; v2: the payload)
  const sent: { cmd: number; payload: number[] }[] = [];
  const lose: number[] = [];
  let put: number[] = [];
  const inp: Port = { id: 'i', name: 'FM-1', manufacturer: '', state: 'connected', onmidimessage: null, send: () => {} };
  const reply = (cmd: number, payload: number[]): void => {
    const i = lose.indexOf(cmd);
    if (i >= 0) return void lose.splice(i, 1);
    setTimeout(() => inp.onmidimessage?.({ data: frame(cmd, payload) }), 0);
  };
  const ack = (cmd: number, seq: number, status = 0): void => reply(CMD.ack, [cmd, seq, status, 0]);
  const info = [1, 128, 255, 3, 1, 128, 0, 31, 74, 1, 34, 0, 2, 0, 0, 48, 0, 0, 0, 0, 0, 0, 0, 0, 0, 8];
  const out: Port = { id: 'o', name: 'FM-1', manufacturer: '', state: 'connected', onmidimessage: null, send: (d) => {
    const p = parse(d)!;
    sent.push(p);
    const x = p.payload, key = keyOf(x);
    if (p.cmd === CMD.hello) reply(CMD.info, v134 ? [...info, 1] : info);
    else if (p.cmd === CMD.presetPut) {
      store.set(key, { v2: false, words: bytesToWords(x.slice(21)) });
      ack(p.cmd, 0);
    } else if (p.cmd === PRESET_PUT2) {
      const k = x[20], count = x[21], total = x[22] | x[23] << 8;
      if (!k) put = [];
      put.push(...x.slice(24));
      if (k === count - 1 && put.length === total) store.set(key, { v2: true, words: bytesToWords(put) });
      ack(p.cmd, k);
    } else if (p.cmd === CMD.presetDel) {
      ack(p.cmd, 0, store.delete(key) ? 0 : 8);
    } else if (p.cmd === CMD.presets) {
      const all = [...store];
      if (!all.length) reply(CMD.preset, [0, 0]);
      all.forEach(([k, r], i) => {
        const n = r.v2 ? r.words[0] & 0x3ff : r.words.length;
        const flags = r.v2 ? PRESET_FLAG_V2 | (decodePresetV2(r.words)?.drawer ? PRESET_FLAG_DRAWER : 0) : 0;
        reply(CMD.preset, [i, all.length, ...keyBytes(k), n & 0xff, ...(v134 ? [n >> 8, flags] : [])]);
      });
    } else if (p.cmd === CMD.presetGet) {
      const r = store.get(key);
      reply(CMD.presetData, r && !r.v2 ? [...x.slice(0, 20), r.words.length, ...r.words.flatMap(u32)] : [...x.slice(0, 20), 0xff]);
    } else if (p.cmd === PRESET_GET2) {
      const r = store.get(key), k = x[20];
      if (!r) return reply(PRESET_DATA2, [...x.slice(0, 20), k, 0, 0xff, 0xff]);
      const words = r.v2 ? r.words : [r.words.length | 2 << 24, ...r.words];
      const bytes = words.flatMap(u32);
      reply(PRESET_DATA2, [...x.slice(0, 20), k, Math.ceil(bytes.length / PRESET2_CHUNK), ...u16(bytes.length), ...bytes.slice(k * PRESET2_CHUNK, (k + 1) * PRESET2_CHUNK)]);
    }
  } };
  return { inp, out, store, sent, lose };
}

async function linked(fm1: ReturnType<typeof standIn>): Promise<DeviceLink> {
  const g = globalThis as unknown as { window?: unknown; navigator: { requestMIDIAccess?: unknown } };
  g.window ??= globalThis;
  g.navigator.requestMIDIAccess = async () => ({ inputs: new Map([['i', fm1.inp]]), outputs: new Map([['o', fm1.out]]), onstatechange: null });
  const link = new DeviceLink();
  await link.connect();
  fm1.sent.length = 0;
  return link;
}

const base = '1234abcd', effects = ['0000a001', '0000b002'];
const hash = drawerPresetStructure(base, effects);
/** an FXD1 preset: 3 instrument rows, two effects (on + 2 rows, on + 1 row), the footer */
const drawerValues = [0.25, 1, -3, 1, 0.5, 0.75, 0, 2, ...drawerFooter(base, 2)];
const fx = effects.map((structure) => ({ structure }));
const cmds = (fm1: ReturnType<typeof standIn>): number[] => fm1.sent.map((p) => p.cmd);

describe('putPreset to a 1.34 FM-1 (FEATURE26_PRESET_V2)', () => {
  it('sends an FX drawer preset as a v2 record under its base structure with a DRAWER section, then deletes its v1 twin', async () => {
    const fm1 = standIn(true);
    const link = await linked(fm1);
    fm1.store.set(`${hash}/Warm`, { v2: false, words: drawerValues.map(presetQ16) });   // (a 1.33 editor's FXD1 record)
    await link.putPreset(hash, 'Warm', drawerValues, { fx });
    expect(cmds(fm1)).toEqual([PRESET_PUT2, CMD.presetDel]);
    expect(keyOf(fm1.sent[1].payload)).toBe(`${hash}/Warm`);
    expect([...fm1.store.keys()]).toEqual([`${base}/Warm`]);
    const r = fm1.store.get(`${base}/Warm`)!;
    expect(r.v2).toBe(true);
    expect(decodePresetV2(r.words)).toEqual({ values: drawerValues, drawer: effects });
    // (read back as the editor knows it: listed and read under its FXD1 structure; deleted under its key)
    const list = await link.listPresets();
    expect(list.map((e) => [e.structure, e.name, e.n])).toEqual([[hash, 'Warm', drawerValues.length]]);
    expect(await link.getPreset(hash, 'Warm')).toEqual(drawerValues);
    expect(await link.getPresetRecord(base, 'Warm')).toEqual({ structure: hash, values: drawerValues, drawer: effects });   // (PRESET_STORED names the key)
    await link.deletePreset(hash, 'Warm');
    expect(fm1.store.size).toBe(0);
  });

  it('sends a plain preset of up to 176 values as v1 PRESET_PUT; more than 176 as a v2 record in chunks', async () => {
    const fm1 = standIn(true);
    const link = await linked(fm1);
    await link.putPreset('00c0ffee', 'Plain', new Array(176).fill(0.5));
    expect(cmds(fm1)).toEqual([CMD.presetPut]);
    fm1.sent.length = 0;
    const long = Array.from({ length: 186 }, (_, i) => i / 8);
    expect(link.presetFits(351)).toBe(true);
    expect(link.presetFits(352)).toBe(false);
    await link.putPreset('00c0ffee', 'Long', long);
    expect(cmds(fm1)).toEqual([PRESET_PUT2, PRESET_PUT2]);
    expect(decodePresetV2(fm1.store.get('00c0ffee/Long')!.words)).toEqual({ values: long });
    expect(await link.getPreset('00c0ffee', 'Long')).toEqual(long);   // (v1 GET answers none: then GET2)
    expect(await link.getPreset('00c0ffee', 'Plain')).toEqual(new Array(176).fill(0.5));
    fm1.sent.length = 0;
    const most = Array.from({ length: 351 }, (_, i) => (i - 100) / 16);
    await link.putPreset('00c0ffee', 'Most', most);
    expect(cmds(fm1)).toEqual([PRESET_PUT2, PRESET_PUT2, PRESET_PUT2]);
    expect(await link.getPreset('00c0ffee', 'Most')).toEqual(most);
  });

  it('sends pointers as sections; a drawer preset whose effects it cannot tell goes as v1 FXD1', async () => {
    const fm1 = standIn(true);
    const link = await linked(fm1);
    await link.putPreset('00c0ffee', 'Ptr', [1, 2], { pattern: { id: 9, hash: 0x1234, index: 4 } });
    expect(cmds(fm1)).toEqual([PRESET_PUT2]);
    expect(decodePresetV2(fm1.store.get('00c0ffee/Ptr')!.words)).toEqual({ values: [1, 2], pattern: { id: 9, hash: 0x1234, index: 4 } });
    fm1.sent.length = 0;
    await link.putPreset(hash, 'Lost', drawerValues);
    expect(cmds(fm1)).toEqual([CMD.presetPut]);
    expect(fm1.store.get(`${hash}/Lost`)!.v2).toBe(false);
  });

  it('sends a drawer preset\'s SETTINGS (D-1237): its blocks, each in chain order while the record has room, else none', async () => {
    const fm1 = standIn(true);
    const link = await linked(fm1);
    const settings = [[{ values: [0.5, 2], bypass: false }], [{ values: [1], bypass: true }, { values: [], bypass: false }]];
    await link.putPreset(hash, 'Set', drawerValues, { fx, settings });
    expect(decodePresetV2(fm1.store.get(`${base}/Set`)!.words)).toEqual({ values: drawerValues, drawer: effects, settings });
    // a block past the record's 352 words is left out, a later one that fits still goes
    const big = [[{ values: new Array(340).fill(0.25), bypass: false }], settings[1]];
    await link.putPreset(hash, 'Big', drawerValues, { fx, settings: big });
    expect(decodePresetV2(fm1.store.get(`${base}/Big`)!.words)).toEqual({ values: drawerValues, drawer: effects, settings: [null, settings[1]] });
    // blocks of another count than the DRAWER's effects: none
    await link.putPreset(hash, 'Odd', drawerValues, { fx, settings: settings.slice(1) });
    expect(decodePresetV2(fm1.store.get(`${base}/Odd`)!.words)).toEqual({ values: drawerValues, drawer: effects });
  });

  it('sends the whole record again when a chunk goes unanswered', async () => {
    const fm1 = standIn(true);
    const link = await linked(fm1);
    fm1.lose.push(CMD.ack);
    await link.putPreset('00c0ffee', 'Again', new Array(200).fill(1));
    expect(cmds(fm1)).toEqual([PRESET_PUT2, PRESET_PUT2, PRESET_PUT2]);
    expect(fm1.sent.map((p) => p.payload[20])).toEqual([0, 0, 1]);
    expect(decodePresetV2(fm1.store.get('00c0ffee/Again')!.words)!.values.length).toBe(200);
  });
});

describe('putPreset to older firmware', () => {
  it('sends v1 only: an FX drawer preset as FXD1 under its structure; more than 176 refused before anything is sent', async () => {
    const fm1 = standIn(false);
    const link = await linked(fm1);
    await link.putPreset(hash, 'Warm', drawerValues, { fx });
    expect(cmds(fm1)).toEqual([CMD.presetPut]);
    expect(keyOf(fm1.sent[0].payload)).toBe(`${hash}/Warm`);
    expect(link.presetFits(177)).toBe(false);
    await expect(link.putPreset('00c0ffee', 'Long', new Array(177).fill(0))).rejects.toThrow(/Update/);
    expect(cmds(fm1)).toEqual([CMD.presetPut]);
    expect((await link.listPresets()).map((e) => e.structure)).toEqual([hash]);
    expect(await link.getPreset(hash, 'Warm')).toEqual(drawerValues);
  });
});

// (owner 2026-12-04, 1.35.2: "Update palette failed: no answer from the FM-1". The FM-1 holds one frame from the editor
// until its handler returns and drops one that arrives meanwhile (usb.c), and its PRESETS handler holds it while it sends
// the whole list (0.5 to 1.4 s for 57 presets on the test rig); listPresets gave the list 2.1 s in all and never asked again)
describe('listPresets when a frame is lost', () => {
  const fill = (fm1: ReturnType<typeof standIn>, n: number): void => {
    for (let i = 0; i < n; i++) fm1.store.set(`00c0ffee/P${String(i).padStart(2, '0')}`, { v2: false, words: [65536, 0] });
  };

  it('asks again for a list that stopped short', async () => {
    const fm1 = standIn(true);
    fill(fm1, 57);
    const link = await linked(fm1);
    fm1.lose.push(CMD.preset);
    expect((await link.listPresets()).map((e) => e.name)).toEqual([...fm1.store.keys()].map((k) => k.split('/')[1]));
    expect(cmds(fm1)).toEqual([CMD.presets, CMD.presets]);
  });

  it('asks again when the FM-1 never heard the ask, and says no answer after three', async () => {
    const fm1 = standIn(true);
    fill(fm1, 3);
    const link = await linked(fm1);
    const send = fm1.out.send;
    let lost = 1;   // (the asks the FM-1 does not hear from now on)
    fm1.out.send = (d) => { if (parse(d)?.cmd === CMD.presets && lost > 0) lost--; else send(d); };
    expect(await link.listPresets()).toHaveLength(3);
    expect(cmds(fm1)).toEqual([CMD.presets]);   // (the second ask, the one it heard)
    lost = Infinity;
    fm1.sent.length = 0;
    await expect(link.listPresets()).rejects.toThrow('no answer from the FM-1');
  }, 20_000);
});
