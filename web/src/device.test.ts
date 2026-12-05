// SPDX-License-Identifier: GPL-3.0-only
import { recoveredLines } from './test-buffer-budget';
// Connecting the FM-1 syncs by default (#171): the decision on connect and the chip's state; Live over the budget (#200).
import { describe, expect, it } from 'vitest';
import { chipState, DeviceLink, type DeviceEvent, holdsFactoryLinks, IGNORED_NOW, ignoredFound, linkCandidates, type LinkCandidate, liveSync, notFound, sysexRefused, sandboxChip, SANDBOX_HOVER, sameBinary, syncLine, syncOnConnect, syncsWith, syncUpdateNotice, takesTrackCards, transportOf } from './device';
import { attachMidi } from './input';
import { legacyFactoryStore } from './pattern-store';
import { DEFS } from './modules';
import { addModule, connect, newPatch, removeModule } from './patch';
import { deviceBudget, encodePatch, FLAG_PATTERN_ORIGINS, FLAG_RACK, FORMAT_1_27, FORMAT_RACK, VERSION } from './patchbin';
import { factoryWithPatterns, FM1_PRESETS } from './presets';
import { CMD, FEATURE5_FORMAT_67, FEATURE_ARMS, FEATURE_WIDE_ARMS, frame, liveFrame, PADS_CMD, parse } from './protocol';
import { subtractiveSaw } from './test-patches';
import { withFxBus } from './factory-bank';
import { convertLegacyBus } from './fx-drawer';

const names = Object.keys(FM1_PRESETS);
const a = encodePatch(FM1_PRESETS[names[0]]());
const b = encodePatch(FM1_PRESETS[names[1]]());

describe('legacy factory pattern links (#923)', () => {
  it('sends a patch linking legacy factory patterns to an older FM-1 only when its pattern list has them, else asks for the update', () => {
    const kit = factoryWithPatterns('808 Kit');   // (as it shipped up to 1.24.1: patterns 2.. linked to the factory ids)
    const all = legacyFactoryStore();
    expect(holdsFactoryLinks(kit, all)).toBe(true);
    expect(holdsFactoryLinks(kit, 'assume')).toBe(true);
    for (const older of [new Map<number, number>(), 'none', 'unknown'] as const) expect(holdsFactoryLinks(kit, older)).toBe(false);
    expect(holdsFactoryLinks(FM1_PRESETS[names[0]](), 'none')).toBe(true);   // (a patch without factory links goes anywhere)
  });
});

describe('syncOnConnect', () => {
  it('syncs without asking when the FM-1 already holds the same patch', () => {
    expect(syncOnConnect({ fits: true, declined: false, editorBin: a, deviceBin: a.slice() })).toBe('sync');
  });
  it('asks when the FM-1 holds another patch, or when its patch cannot be read', () => {
    expect(syncOnConnect({ fits: true, declined: false, editorBin: a, deviceBin: b })).toBe('ask');
    expect(syncOnConnect({ fits: true, declined: false, editorBin: a, deviceBin: null })).toBe('ask');
  });
  it('does not ask again after Not now in this visit, and stays off', () => {
    expect(syncOnConnect({ fits: true, declined: true, editorBin: a, deviceBin: b })).toBe('off');
    expect(syncOnConnect({ fits: true, declined: true, editorBin: a, deviceBin: null })).toBe('off');
  });
  it('offers a sandbox patch too (Sync makes the FM-1 its controller), and never syncs it unasked', () => {
    expect(syncOnConnect({ fits: false, declined: false, editorBin: a, deviceBin: a })).toBe('ask');
    expect(syncOnConnect({ fits: false, declined: false, editorBin: new Uint8Array(), deviceBin: null })).toBe('ask');
    expect(syncOnConnect({ fits: false, declined: true, editorBin: a, deviceBin: null })).toBe('off');
  });
});

describe('sameBinary', () => {
  it('ignores the layout: moving cards does not change the binary', () => {
    const p = FM1_PRESETS[names[0]]();
    const q = structuredClone(p);
    for (const m of q.modules) { m.x += 40; m.y += 20; }
    expect(sameBinary(encodePatch(p), encodePatch(q))).toBe(true);
  });
  it('tells patches apart, and an unknown side is never the same', () => {
    expect(sameBinary(a, b)).toBe(false);
    expect(sameBinary(encodePatch(newPatch(DEFS)), null)).toBe(false);
  });
});

describe('chipState', () => {
  it('names each state', () => {
    expect(chipState(false, true, true)).toBe('not connected');
    expect(chipState(true, true, true)).toBe('synced');
    expect(chipState(true, false, true)).toBe('not synced');
    expect(chipState(true, false, false)).toBe('patch too big to sync');
    expect(chipState(true, true, false)).toBe('sandbox controller');
    expect(chipState(false, true, false)).toBe('not connected');
  });
});

describe('syncLine', () => {
  it('offers Sync or Stop syncing while connected (Sync on a sandbox patch: sandbox mode), nothing while not', () => {
    const states = [chipState(true, true, true), chipState(true, false, true), chipState(true, true, false), chipState(true, false, false), chipState(false, true, true)];
    expect(states.map((s) => syncLine(s).action)).toEqual(['stop', 'sync', 'stop', 'sync', null]);
    const texts = states.map((s) => syncLine(s).text);
    expect(texts.every((t) => t.length > 0)).toBe(true);
    expect(new Set(texts).size).toBe(texts.length);
  });
});

describe('Live over the FM-1 budget (#200)', () => {
  // main.ts each LIVE_MS and on a budget change: the LIVE frame sayLive sends (null: none), and whether edits go out (live())
  const said = (connected: boolean, on: boolean, fits: boolean): number[] | null => {
    const f = liveSync.frame(connected, on, fits);
    return f && parse(liveFrame(f.paused))!.payload;
  };

  it('pauses Live while the patch is over the budget and resumes once it fits', () => {
    const p = subtractiveSaw();
    const out = p.modules.find((m) => m.type === 'output')!;
    const fits0 = deviceBudget(p).fits;
    expect(fits0).toBe(true);
    expect(said(true, true, fits0)).toEqual([]);                 // Live, the patch fits: plain LIVE, edits sent
    expect(liveSync.syncs(true, true, fits0)).toBe(true);
    const reverbs = [0, 1, 2, 3].map(() => {
      const r = addModule(p, DEFS.grain, 0, 0);
      connect(p, DEFS, { module: r.id, port: 'out' }, { module: out.id, port: 'l' });
      return r.id;
    });
    const fits1 = deviceBudget(p).fits;                          // four Granulars: over the memory
    expect(fits1).toBe(false);
    expect(liveSync.pausesNow(true, true, fits0, fits1)).toBe(true); // the FM-1 is told at once
    expect(said(true, true, fits1)).toEqual([1]);                // and every LIVE_MS after: paused, PRESET still held
    expect(liveSync.syncs(true, true, fits1)).toBe(false);       // nothing is uploaded
    expect(chipState(true, true, fits1)).toBe('sandbox controller');   // sandbox mode: the FM-1 drives the browser's patch
    expect(liveSync.sandbox(true, true, fits1)).toBe(true);
    expect(liveSync.pausesNow(true, true, fits1, fits1)).toBe(false); // still over: no second at-once LIVE
    removeModule(p, reverbs[3]);
    removeModule(p, reverbs[2]);
    const fits2 = deviceBudget(p).fits;                          // back under
    expect(fits2).toBe(true);
    expect(liveSync.pausesNow(true, true, fits1, fits2)).toBe(false);
    expect(said(true, true, fits2)).toEqual([]);                 // LIVE without paused: resumed
    expect(liveSync.syncs(true, true, fits2)).toBe(true);        // the edit's upload sends the patch again
    expect(chipState(true, true, fits2)).toBe('synced');
    expect(liveSync.sandbox(true, true, fits2)).toBe(false);     // sandbox mode ends
  });

  it('says nothing with Live off or not connected, over the budget or not', () => {
    for (const fits of [true, false]) {
      expect(said(true, false, fits)).toBeNull();
      expect(said(false, true, fits)).toBeNull();
      expect(liveSync.syncs(false, true, fits)).toBe(false);
    }
    expect(liveSync.pausesNow(true, false, true, false)).toBe(false);
    expect(liveSync.pausesNow(false, true, true, false)).toBe(false);
  });
});

describe('sandbox mode (the FM-1 as a sandbox patch\'s controller)', () => {
  it('is on only connected, with Live on and the patch over the budget', () => {
    expect(liveSync.sandbox(true, true, false)).toBe(true);
    expect(liveSync.sandbox(true, false, false)).toBe(false);
    expect(liveSync.sandbox(false, true, false)).toBe(false);
    expect(liveSync.sandbox(true, true, true)).toBe(false);
  });

  it('labels the chip, and flags MIDI OUT off when the FM-1 reports it off', () => {
    const on = sandboxChip({ hasSandbox: true, midiOut: true });
    expect(on).toMatchObject({ title: SANDBOX_HOVER, midiOff: false });
    const off = sandboxChip({ hasSandbox: true, midiOut: false });
    expect(off.midiOff).toBe(true);
    expect(off.text).not.toBe(on.text);
    expect(off.title.startsWith(SANDBOX_HOVER)).toBe(true);
  });

  it('keeps one transport: the editor\'s PLAY reaches the FM-1 in sandbox mode, and either one running runs both', () => {
    expect(liveSync.transports(true, true)).toBe(true);
    expect(liveSync.transports(true, false)).toBe(false);
    expect(liveSync.transports(false, true)).toBe(false);
    expect(liveSync.sandboxRuns(true, false)).toBe(true);   // (the FM-1's sequence was playing: the browser's goes on)
    expect(liveSync.sandboxRuns(false, true)).toBe(true);
    expect(liveSync.sandboxRuns(false, false)).toBe(false);
  });

  it('hears the FM-1\'s PLAY as MIDI Start / Continue / Stop', () => {
    expect(transportOf([0xfa])).toBe(true);
    expect(transportOf([0xfb])).toBe(true);
    expect(transportOf([0xfc])).toBe(false);
    expect(transportOf([0xf8])).toBe(null);
    expect(transportOf([0xb0, 89, 127])).toBe(null);
  });

  it('says something else when the FM-1 has no sandbox mode (it keeps its sound)', () => {
    const old = sandboxChip({ hasSandbox: false, midiOut: null });
    const current = sandboxChip({ hasSandbox: true, midiOut: true });
    expect(old.text).toBe(current.text);
    expect(old.title.startsWith(SANDBOX_HOVER)).toBe(true);
    expect(old.title).not.toBe(current.title);
  });
});

describe('syncsWith', () => {
  const info = (features: number) => ({ version: 1, maxModules: 64, maxCables: 128, flashOk: true, patchLoaded: true, delays: 4, features, features25: 0, features26: 0, features27: 0, midiOut: null });
  it('holds back firmware that does not report support for current patch format: it refuses every patch the editor sends', () => {
    expect(syncsWith(info(246 | (63 << 8)))).toBe(false); // unreleased format 37 builds
    expect(syncsWith(info(246 | (127 << 8)))).toBe(false); // unreleased format 38 builds
    expect(syncsWith(info(54))).toBe(false);    // 1.0.0
    expect(syncsWith(info(118))).toBe(false);   // 1.1.0
    expect(syncsWith(info(246))).toBe(false);           // 1.2.0 (format 34)
    expect(syncsWith(info(246 | (31 << 8)))).toBe(false); // unreleased format 36 builds
    expect(syncsWith(info(246 | (15 << 8)))).toBe(false); // unreleased format 35 builds
    expect(syncsWith(info(246 | (7 << 8)))).toBe(false); // 1.3.0 .. 1.4 (format 34)
  });
  it('uses the reported inclusive range instead of the legacy feature bits', () => {
    const base = info(0);
    expect(syncsWith({ ...base, patchFormats: { min: 31, max: VERSION } })).toBe(true);
    expect(syncsWith({ ...base, patchFormats: { min: VERSION, max: VERSION } })).toBe(true);
    expect(syncsWith({ ...base, patchFormats: { min: 31, max: 200 } })).toBe(true);
    expect(syncsWith({ ...base, patchFormats: { min: 31, max: VERSION - 1 } })).toBe(false);
    const legacy = info(246 | (255 << 8));
    expect(syncsWith({ ...legacy, patchFormats: { min: 31, max: 38 } })).toBe(false);
    expect(syncsWith({ ...legacy, patchFormats: { min: VERSION + 1, max: 200 } })).toBe(false);
    expect(syncsWith({ ...legacy, patchFormats: { min: VERSION + 1, max: 38 } })).toBe(false);
  });
  it('offers the matching update when either side is too old', () => {
    const oldFirmware = { ...info(0), patchFormats: { min: 31, max: 38 } };
    expect(syncUpdateNotice(oldFirmware)).toMatchObject({ target: 'firmware' });
    expect(syncUpdateNotice(info(246))).toMatchObject({ target: 'firmware' });
    const newFirmware = { ...info(65526), patchFormats: { min: VERSION + 1, max: 200 } };
    expect(syncUpdateNotice(newFirmware)).toMatchObject({ target: 'editor' });
  });
  it('holds back legacy format 39 firmware, but not an FM-1 unheard from yet', () => {
    expect(syncsWith(info(246 | (255 << 8)))).toBe(false); // format 39 predates the current writer
    expect(syncsWith(null)).toBe(true);
  });
  it('sends a patch whose card holds its own track (the kits, D-1062) only to firmware with INFO byte 25 bit 0; every other patch to any', () => {
    const old = { ...info(0), patchFormats: { min: 31, max: VERSION } }, now = { ...old, features25: 1 };
    for (const kit of ['808 Kit', '909 Kit']) {
      expect(takesTrackCards(old, FM1_PRESETS[kit]()), kit).toBe(false);
      expect(takesTrackCards(now, FM1_PRESETS[kit]()), kit).toBe(true);
    }
    for (const name of ['Monolith D', 'Silver Box', 'Scrounge']) expect(takesTrackCards(old, FM1_PRESETS[name]()), name).toBe(true);
  });
});

// ---- finding the FM-1 among the MIDI ports (#187)

type FakePort = { id: string; name: string; manufacturer: string; state: string; onmidimessage: ((ev: { data: Uint8Array }) => void) | null; send: (d: Uint8Array) => void; sent: Uint8Array[] };
const port = (id: string, name: string, o: { manufacturer?: string; state?: string } = {}): FakePort => {
  const p: FakePort = { id, name, manufacturer: o.manufacturer ?? '', state: o.state ?? 'connected', onmidimessage: null, sent: [], send: (d) => void p.sent.push(d) };
  return p;
};
/** an output that answers HELLO on `inp`, as Matryoshka does */
/** an FM-1 on these ports: INFO to HELLO; `ignore`: GLO > SYSTEM > EDITOR at IGNORE (flags bit 3, feature bit 19, #702) */
const answering = (out: FakePort, inp: FakePort, ignore = false): void => {
  out.send = (d) => {
    out.sent.push(d);
    const info = ignore ? [1, 64, 255, 3 | 8, 1, 0, 1, 48, 48, 0, 0, 0, 8] : [1, 64, 255, 3, 1, 0, 1, 48, 48];
    if (parse(d)?.cmd === CMD.hello) setTimeout(() => inp.onmidimessage?.({ data: frame(CMD.info, info) }), 5);
  };
};
const pairNames = (cs: LinkCandidate[]): [string, boolean][] => cs.map((c) => [c.inp.name ?? '', c.named]);
const asIn = (ps: FakePort[]): MIDIInput[] => ps as unknown as MIDIInput[];
const asOut = (ps: FakePort[]): MIDIOutput[] => ps as unknown as MIDIOutput[];

describe('linkCandidates', () => {
  it('pairs ports by name, the FM-1-named ones first, then the rest (macOS may keep an old name)', () => {
    const ins = [port('a', 'Launchkey MIDI'), port('b', 'Felucca'), port('c', 'Pico Synth')];
    const outs = [port('A', 'Pico Synth'), port('B', 'Felucca'), port('C', 'Launchkey MIDI')];
    const cs = linkCandidates(asIn(ins), asOut(outs));
    expect(pairNames(cs)).toEqual([['Felucca', true], ['Launchkey MIDI', false], ['Pico Synth', false]]);
    expect(cs[0].out).toBe(outs[1]);
  });
  it('leaves out disconnected ports, update loaders and Apple\'s own ports', () => {
    const ins = [port('a', 'Matryoshka', { state: 'disconnected' }), port('b', 'Felucca Update'), port('c', 'ota-FM-1_700'), port('d', 'IAC Driver Bus 1', { manufacturer: 'Apple Inc.' }), port('e', 'Matryoshka')];
    const outs = [port('A', 'Matryoshka', { state: 'disconnected' }), port('B', 'Felucca Update'), port('C', 'ota-FM-1_700'), port('D', 'IAC Driver Bus 1', { manufacturer: 'Apple Inc.' }), port('E', 'Matryoshka')];
    const cs = linkCandidates(asIn(ins), asOut(outs));
    expect(pairNames(cs)).toEqual([['Matryoshka', true]]);
    expect(cs[0].inp).toBe(ins[4]);
    expect(cs[0].out).toBe(outs[4]);
  });
  it('pairs an FM-1-named input and output whose names differ (as Windows may name them)', () => {
    expect(pairNames(linkCandidates(asIn([port('a', 'FM-1')]), asOut([port('A', 'MIDIOUT2 (FM-1)')])))).toEqual([['FM-1', true]]);
  });
  it('gives nothing without ports', () => {
    expect(linkCandidates([], [])).toEqual([]);
  });
});

describe('DeviceLink.connect', () => {
  const g = globalThis as unknown as { window?: unknown; navigator: { requestMIDIAccess?: unknown } };
  const withMidi = async <T,>(ins: FakePort[], outs: FakePort[], run: () => Promise<T>, refuse?: Error): Promise<T> => {
    const saved = g.navigator.requestMIDIAccess, savedWin = g.window;
    g.window ??= globalThis;
    g.navigator.requestMIDIAccess = async () => {
      if (refuse) throw refuse;
      return { inputs: new Map(ins.map((p) => [p.id, p])), outputs: new Map(outs.map((p) => [p.id, p])), onstatechange: null };
    };
    try {
      return await run();
    } finally {
      g.navigator.requestMIDIAccess = saved;
      g.window = savedWin;
    }
  };
  it('refreshes allocation rules for each device, unsolicited INFO, and failed reconnect', async () => {
    const fm1 = { i: port('f', 'FM-1'), o: port('F', 'FM-1') };
    let rule: number | undefined = 1;
    const info = () => [1, 128, 255, 3, 255, 0, 1, 31, 53, 0, 0, 0, 0, ...(rule === undefined ? [] : [rule])];
    fm1.o.send = (d) => {
      fm1.o.sent.push(d);
      const p = parse(d)!;
      const answer = p.cmd === CMD.hello ? frame(CMD.info, info()) : frame(CMD.ack, [p.cmd, p.payload[0] ?? 0, 0, 0]);
      setTimeout(() => fm1.i.onmidimessage?.({ data: answer }), 0);
    };
    const link = new DeviceLink(), patch = recoveredLines();
    const shared = encodePatch(patch, false, 0, 1);
    await withMidi([fm1.i], [fm1.o], async () => {
      await link.connect();
      expect(link.bufferAllocation).toBe(1);
      await expect(link.upload(patch)).resolves.toMatchObject({ inline: [] });
      await expect(link.uploadSlot(0, 'TEST', patch)).resolves.toMatchObject({ inline: [] });
      const changing = structuredClone(patch);
      const pending = link.upload(changing, shared);
      Object.assign(changing, newPatch(DEFS));
      rule = undefined;
      fm1.i.onmidimessage?.({ data: frame(CMD.info, info()) });
      await expect(pending).rejects.toThrow('over the FM-1 budget'); // validate submitted bytes, not the now-smaller editor patch

      for (const unsupported of [undefined, 0, 2, 255]) {
        rule = unsupported;
        await link.hello();
        expect(link.bufferAllocation).toBe(0);
        const count = fm1.o.sent.length;
        await expect(link.upload(patch, shared)).rejects.toThrow('over the FM-1 budget');
        await expect(link.uploadSlot(0, 'TEST', patch)).rejects.toThrow('over the FM-1 budget');
        expect(fm1.o.sent).toHaveLength(count); // reject before CHUNK, COMMIT or SLOT
      }
      rule = 1;
      fm1.i.onmidimessage?.({ data: frame(CMD.info, info()) });
      expect(link.bufferAllocation).toBe(1);
      rule = undefined;
      fm1.i.onmidimessage?.({ data: frame(CMD.info, info()) });
      expect(link.bufferAllocation).toBe(0);
      rule = 1;
      await link.connect();
      expect(link.bufferAllocation).toBe(1);
    });
    await expect(withMidi([], [], () => link.connect(), new Error('no MIDI'))).rejects.toThrow();
    expect(link.bufferAllocation).toBe(0);
    expect(link.info).toBeNull();
  });
  it('refuses FX drawer uploads on firmware older than format 66 before sending any patch data', async () => {
    const inp = port('i', 'FM-1'), out = port('o', 'FM-1');
    answering(out, inp);
    const link = new DeviceLink();
    await withMidi([inp], [out], async () => {
      await link.connect();
      const bin = encodePatch(convertLegacyBus(withFxBus(subtractiveSaw())), true);
      expect(bin[1]).toBe(FORMAT_RACK);   // (the FX rack's format, #1214)
      expect((bin[6] | bin[7] << 8) & FLAG_RACK).toBe(FLAG_RACK);
      link.info!.patchFormats = { min: 31, max: FORMAT_RACK - 1 };
      const sent = out.sent.length;
      await expect(link.uploadSlotBin(0, 'FX', bin)).rejects.toThrow();
      expect(out.sent).toHaveLength(sent);
    });
  });
  it('refuses a format-67 patch (more than 128 modules, #1286) on firmware without INFO byte 25 bit 4, before sending any patch data', async () => {
    const inp = port('i', 'FM-1'), out = port('o', 'FM-1');
    answering(out, inp);
    const link = new DeviceLink();
    await withMidi([inp], [out], async () => {
      await link.connect();
      const p = newPatch(DEFS);
      const o = p.modules.find((m) => m.type === 'output')!;
      let prev = -1;
      for (let k = 0; k < 140; k++) {
        const m = addModule(p, DEFS.mixer, 800, 40 * k);
        if (prev >= 0) connect(p, DEFS, { module: prev, port: 'out' }, { module: m.id, port: 'in1' });
        prev = m.id;
      }
      connect(p, DEFS, { module: prev, port: 'out' }, { module: o.id, port: 'l' });
      const bin = encodePatch(p, true);
      expect(bin[1]).toBe(FORMAT_1_27);
      link.info!.patchFormats = { min: 31, max: FORMAT_1_27 };
      const sent = out.sent.length;
      await expect(link.uploadSlotBin(0, 'Big', bin)).rejects.toThrow(/Update the FM-1/);
      expect(out.sent).toHaveLength(sent);
    });
  });
  it('sends ARMS as 2, 4 or 8 words by the firmware\'s feature bits (#721, #1286)', async () => {
    const inp = port('i', 'FM-1'), out = port('o', 'FM-1');
    answering(out, inp);
    const link = new DeviceLink();
    await withMidi([inp], [out], async () => {
      await link.connect();
      const words = [1, 2, 3, 4, 5, 6, 7, 8];
      const lens: number[] = [];
      for (const [f, f25] of [[FEATURE_ARMS, 0], [FEATURE_ARMS | FEATURE_WIDE_ARMS, 0], [FEATURE_ARMS | FEATURE_WIDE_ARMS, FEATURE5_FORMAT_67]]) {
        link.info!.features = f;
        link.info!.features25 = f25;
        link.arms(words);
        lens.push(parse(out.sent[out.sent.length - 1])!.payload.length);
      }
      expect(lens).toEqual([8, 16, 32]);
    });
  });
  it.each(['slot', 'upload'])('discards old patch snapshot indices at the %s boundary', async (boundary) => {
    const inp = port('i', 'FM-1'), out = port('o', 'FM-1');
    answering(out, inp);
    const link = new DeviceLink();
    await withMidi([inp], [out], () => link.connect());
    link.info!.features |= 1 << 23;
    const updates: unknown[] = [];
    link.onEvent = (e) => { if (e.kind === 'origins') updates.push(e.update); };
    const origin = (module: number, pattern: number, identity: number): void => {
      const data = new Uint8Array(6); data[0] = module; data[1] = pattern;
      new DataView(data.buffer).setUint32(2, identity, true);
      inp.onmidimessage?.({ data: frame(CMD.originNow, data) });
    };
    origin(255, 0, 1); origin(2, 0, 123);
    let queued: Promise<unknown> | undefined;
    if (boundary === 'slot') inp.onmidimessage?.({ data: frame(CMD.slotNow, [1]) });
    else {
      const patch = newPatch(DEFS), track = addModule(patch, DEFS.steps, 0, 0);
      track.factoryPatterns = { version: 1, ids: ['12345678'] };
      queued = link.upload(patch); // invalidates synchronously, even before the serial task starts
    }
    origin(255, 1, 1); // same count, but the indices belong to the previous patch
    origin(255, 0, 1); origin(2, 0, 123); origin(255, 1, 1);
    link.reconcileOrigins();
    expect(updates.every((u) => JSON.stringify(u) === JSON.stringify({ kind: 'reset' }))).toBe(true);
    if (queued) await expect(queued).rejects.toThrow(/Update the FM-1/);
    link.release();
  });
  it('finds an FM-1 that macOS shows under a name no FM-1 has, by asking each pair HELLO', async () => {
    const other = { i: port('k', 'Launchkey MIDI'), o: port('K', 'Launchkey MIDI') };
    const fm1 = { i: port('u', 'USB MIDI Device'), o: port('U', 'USB MIDI Device') };
    answering(fm1.o, fm1.i);
    const link = new DeviceLink();
    const info = await withMidi([other.i, fm1.i], [other.o, fm1.o], () => link.connect());
    expect(info.version).toBe(1);
    expect(link.input).toBe(fm1.i);
    expect(link.connected).toBe(true);
    expect(other.o.sent.length).toBe(1);          // (one HELLO to a port not named like an FM-1)
    expect(other.i.onmidimessage).toBeNull();     // (let go of again)
  });
  it('asks a named pair first, and a named FM-1 that answers is the one linked', async () => {
    const fm1 = { i: port('f', 'Felucca'), o: port('F', 'Felucca') };
    const other = { i: port('k', 'Launchkey MIDI'), o: port('K', 'Launchkey MIDI') };
    answering(fm1.o, fm1.i);
    const link = new DeviceLink();
    await withMidi([other.i, fm1.i], [other.o, fm1.o], () => link.connect());
    expect(link.input).toBe(fm1.i);
    expect(other.o.sent.length).toBe(0);
  });
  it('skips an FM-1 set to ignore the editor and takes the next one (#702)', async () => {
    const ign = { i: port('a', 'Matryoshka'), o: port('A', 'Matryoshka') };
    const fm1 = { i: port('b', 'FM-1'), o: port('B', 'FM-1') };
    answering(ign.o, ign.i, true);
    answering(fm1.o, fm1.i);
    const link = new DeviceLink();
    await withMidi([ign.i, fm1.i], [ign.o, fm1.o], () => link.connect());
    expect(link.input).toBe(fm1.i);
    expect(ign.o.sent.length).toBe(1);            // (HELLO only: nothing else goes to it)
    expect(ign.i.onmidimessage).toBeNull();
  });
  it('says which FM-1 is set to ignore the editor and how to undo it, never a silent "not found" (#702)', async () => {
    const ign = { i: port('a', 'Matryoshka'), o: port('A', 'Matryoshka') };
    answering(ign.o, ign.i, true);
    const link = new DeviceLink();
    const err = await withMidi([ign.i], [ign.o], () => link.connect()).catch((e: Error) => e);
    expect((err as Error).message).toBe(ignoredFound(1));
    expect(link.connected).toBe(false);
  });
  it('the test tools\' page connects to it all the same (the rig is set to IGNORE, #702)', async () => {
    const ign = { i: port('a', 'Matryoshka'), o: port('A', 'Matryoshka') };
    answering(ign.o, ign.i, true);
    const link = new DeviceLink();
    (globalThis as { __m1RigTools?: boolean }).__m1RigTools = true;
    try {
      const info = await withMidi([ign.i], [ign.o], () => link.connect());
      expect(info.editorIgnored).toBe(true);
      expect(link.connected).toBe(true);
    } finally {
      delete (globalThis as { __m1RigTools?: boolean }).__m1RigTools;
    }
  });
  it('lets go of the linked FM-1 when it is set to ignore the editor (#702)', async () => {
    const fm1 = { i: port('b', 'FM-1'), o: port('B', 'FM-1') };
    answering(fm1.o, fm1.i);
    const link = new DeviceLink();
    const said: string[] = [];
    link.onStatus = (m) => said.push(m);
    await withMidi([fm1.i], [fm1.o], () => link.connect());
    link.release();
    expect(link.connected).toBe(false);
    expect(fm1.i.onmidimessage).toBeNull();
    expect(said).toEqual([IGNORED_NOW]);
  });
  it('lists the ports it saw when nothing answers', async () => {
    const link = new DeviceLink();
    const err = await withMidi([port('k', 'Launchkey MIDI')], [port('K', 'Launchkey MIDI')], () => link.connect()).catch((e: Error) => e);
    expect((err as Error).message).toMatch(/MIDI ports: Launchkey MIDI/);
    expect(link.connected).toBe(false);
  });
  it('maps a browser SysEx refusal to its own message', async () => {
    const refused = Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' });
    const err = await withMidi([], [], () => new DeviceLink().connect(), refused).catch((e: Error) => e);
    expect((err as Error).message).toBe(sysexRefused(refused));
    expect(sysexRefused(refused)).not.toBe(sysexRefused(new Error('Permission denied')));
  });
  it('a request with no port open rejects, not a TypeError on null (#754)', async () => {
    const err = await new DeviceLink().hello().catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
  });
  it('reads the global pad map after connect when the FM-1 keeps one (feature bit 29), and says each PADS_NOW', async () => {
    const fm1 = { i: port('p', 'FM-1'), o: port('P', 'FM-1') };
    const notes = Array.from({ length: 24 }, (_, i) => (i ? 0xff : 36));
    fm1.o.send = (d) => {
      fm1.o.sent.push(d);
      const p = parse(d)!;
      const answer = p.cmd === CMD.hello ? frame(CMD.info, [1, 64, 255, 3, 1, 0, 1, 48, 48, 0, 0, 0, 0, 0, 0x20])
        : p.cmd === PADS_CMD.pads ? frame(PADS_CMD.padsNow, [1, ...notes]) : null;
      if (answer) setTimeout(() => fm1.i.onmidimessage?.({ data: answer }), 0);
    };
    const link = new DeviceLink();
    // (connect drops events until it links: the PADS_NOW that counts is the answer to the read sent after that)
    const pads = new Promise<DeviceEvent>((resolve) => { link.onEvent = (e) => { if (e.kind === 'pads') resolve(e); }; });
    await withMidi([fm1.i], [fm1.o], () => link.connect());
    expect(link.hasPads).toBe(true);
    expect(fm1.o.sent.some((d) => parse(d)?.cmd === PADS_CMD.pads && parse(d)!.payload.length === 0)).toBe(true);
    expect(await pads).toEqual({ kind: 'pads', on: true, notes: [36, ...Array(23).fill(null)] });
    fm1.o.sent.length = 0;
    link.setPad(2, 40);
    link.setPad(3, null);
    link.clearPads();
    link.padsOn(false);
    expect(fm1.o.sent.map((d) => parse(d)!.payload)).toEqual([[2, 40], [3, 0xff], [0xfe], [0xfd, 0]]);
  });
  it('sends no PADS to an FM-1 without the pad map', async () => {
    const fm1 = { i: port('q', 'FM-1'), o: port('Q', 'FM-1') };
    answering(fm1.o, fm1.i);
    const link = new DeviceLink();
    await withMidi([fm1.i], [fm1.o], () => link.connect());
    link.setPad(0, 36);
    expect(link.hasPads).toBe(false);
    expect(fm1.o.sent.some((d) => parse(d)?.cmd === PADS_CMD.pads)).toBe(false);
  });
  it('under Live, sends a controller\'s notes, bend, CCs, channel and poly aftertouch and all notes off to the FM-1 on their own channel (#1155, D-453)', async () => {
    const fm1 = { i: port('f', 'FM-1'), o: port('F', 'FM-1') }, keys = port('k', 'Launchkey MIDI');
    answering(fm1.o, fm1.i);
    const link = new DeviceLink();
    const played = (): number[][] => fm1.o.sent.filter((d) => d[0] !== 0xf0).map((d) => [...d]);
    await withMidi([fm1.i, keys], [fm1.o], async () => {
      await link.connect();
      // (input.ts reads the controller as main.ts's sink hears it; sink.play sends each message on with device.play)
      await attachMidi({ send: (m) => link.play(m) }, () => {}, undefined, (p) => p.id === 'f');
      for (const d of [[0x94, 60, 100], [0xb4, 1, 64], [0xe4, 0, 0x60], [0xd4, 90], [0xa4, 60, 90], [0x84, 60, 0], [0xb4, 123, 0], [0x90, 62, 127]])
        keys.onmidimessage!({ target: keys, data: new Uint8Array(d) } as never);
    });
    expect(played()).toEqual([
      [0x94, 60, 100], [0xb4, 1, 64], [0xe4, 0, 0x60], [0xd4, 90], [0xa4, 60, 90],   // (channel 5 stays channel 5)
      [0x84, 60, 0], [0xb4, 123, 0], [0x90, 62, 127],
    ]);
    // the editor's own keys and wheels (no channel) play on channel 1; an armed device's keys stay in the editor, the rest goes on
    fm1.o.sent.length = 0;
    link.play({ t: 'on', note: 60, vel: 1 });
    link.play({ t: 'at', v: 1 });
    link.play({ t: 'on', note: 61, vel: 1, ch: 3 }, false);
    link.play({ t: 'polyat', note: 61, v: 1, ch: 3 }, false);
    link.play({ t: 'bend', v: 0, ch: 3 }, false);
    expect(played()).toEqual([[0x90, 60, 127], [0xd0, 127], [0xe2, 0, 0x40]]);   // (the armed key's poly aftertouch stays too)
  });
});

describe('notFound / sysexRefused', () => {
  it('names the connected ports', () => {
    expect(notFound(asIn([port('a', 'X', { state: 'disconnected' }), port('b', 'Y')]), asOut([port('B', 'Y')]), false)).toMatch(/\(MIDI ports: Y\)/);
  });
  it('passes on another error', () => {
    expect(sysexRefused(new Error('boom'))).toContain('boom');
  });
});
