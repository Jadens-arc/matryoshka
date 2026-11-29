// SPDX-License-Identifier: GPL-3.0-only
import { describe, expect, it } from 'vitest';
import { CMD, deviceSettingsFrame, deviceSettingsMoreFrame, frame, parse, parseDeviceSettings, parseDeviceSettingsMore } from './protocol';
describe('FM-1 device settings', () => {
  it('round trips a padded ASCII name and independent return level', () => {
    const p = parse(deviceSettingsFrame({ name: ' STAGE ', returnLevel: 73 }))!;
    expect(p.cmd).toBe(CMD.deviceSettings);
    expect(p.payload).toEqual([...Array.from('STAGE', (c) => c.charCodeAt(0)), ...Array(11).fill(0), 73]);
    expect(parseDeviceSettings({ cmd: CMD.deviceSettingsReply, payload: [0, ...p.payload, ...Array.from({ length: 16 }, (_, i) => i)] })).toEqual({ name: 'STAGE', returnLevel: 73, serial: '000102030405060708090A0B0C0D0E0F' });
  });
  it('rejects names or levels the firmware cannot persist', () => {
    for (const name of ['12345678901234567', 'café', 'A\0B', 'A\nB']) expect(() => deviceSettingsFrame({ name, returnLevel: 50 })).toThrow();
    for (const returnLevel of [-1, 101, 50.1, NaN]) expect(() => deviceSettingsFrame({ name: 'STAGE', returnLevel })).toThrow();
    expect(parse(deviceSettingsFrame())!.payload).toEqual([]);
    expect(parse(deviceSettingsFrame({ name: '', returnLevel: 0 }))!.payload).toEqual(Array(17).fill(0));
  });
  it('reports write errors and truncated responses instead of claiming success', () => {
    expect(() => parseDeviceSettings({ cmd: CMD.deviceSettingsReply, payload: [6, ...Array(33).fill(0)] })).toThrow('could not save');
    expect(() => parseDeviceSettings({ cmd: CMD.deviceSettingsReply, payload: [0] })).toThrow('incomplete');
  });
  it('the longer read (D-1460): one byte 1, answered with VEL TO LEVEL after the 34 bytes; older firmware refuses it', () => {
    expect(parse(deviceSettingsMoreFrame())).toEqual({ cmd: CMD.deviceSettings, payload: [1] });
    const name = [...Array.from('RIG', (c) => c.charCodeAt(0)), ...Array(13).fill(0)], serial = Array.from({ length: 16 }, (_, i) => i);
    const reply = (status: number, ...more: number[]) => parse(frame(CMD.deviceSettingsReply, [status, ...name, 40, ...serial, ...more]));
    for (const v of [0, 5, 35, 100]) expect(parseDeviceSettingsMore(reply(0, v))).toEqual({ name: 'RIG', returnLevel: 40, serial: '000102030405060708090A0B0C0D0E0F', velLevel: v });
    expect(parseDeviceSettingsMore(reply(1))).toBeNull();   // (a firmware from before it: status 1, the 34 bytes)
    expect(() => parseDeviceSettingsMore(reply(0))).toThrow('incomplete');   // (34 bytes and status 0: not an answer to it)
    expect(() => parseDeviceSettingsMore(reply(0, 101))).toThrow('invalid');
    expect(() => parseDeviceSettingsMore(reply(6, 0))).toThrow('could not save');
    expect(parseDeviceSettings(reply(0))).toMatchObject({ name: 'RIG', returnLevel: 40 });   // (the plain read's reply as before)
  });
});
