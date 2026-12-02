// SPDX-License-Identifier: GPL-3.0-only
import { beforeEach, describe, expect, it } from 'vitest';
import RAW from './community.json';
import ARCHIVED from '../community/factory.json';
import {
  addCommunity, addedCommunity, addedTitles, ageOf, communityEntries, enginesOf, entryProblems, familiesOf, ISSUE_FORM, isAdded, loadCommunity, openCommunity,
  pairXl, releaseless, removeCommunity, submitUrl, unlinkSaved, xlBase, type CommunityEntry,
} from './community';
import { relocatedPatches } from './community-factory';
import { deviceName } from './bank';
import { chipOf } from './sandbox';
import { DEFS } from './modules';
import { PRESETS } from './presets';
import { NAME_BYTES } from './protocol';
import { decodeShare, encodeShare } from './share';

describe('the community list (#157)', () => {
  it('retains valid attribution, source and licence metadata for every bundled entry', () => {
    for (const raw of RAW as unknown[]) {
      expect(entryProblems(raw), JSON.stringify(raw).slice(0, 120)).toEqual([]);
    }
  });

  it('keeps an entry even when a selected default has the same name', async () => {
    const { code } = await encodeShare(Object.values(PRESETS)[0]());
    const title = Object.keys(PRESETS)[0];
    const entry = { title, author: 'someone', licence: 'CC-BY-SA-4.0', source: 'https://www.reddit.com/r/MVaveFM1/comments/x', code, added: '2026-10-21' };
    expect(communityEntries([entry]).map(e => e.title)).toEqual([title]);
    const titles = communityEntries().map(entry => entry.title);
    expect(titles).toHaveLength(RAW.length);
    expect((await loadCommunity()).map(c => c.entry.title)).toEqual(titles);
  });

  it('every bundled patch decodes and fits the FM-1, or is an XL version', async () => {
    for (const c of await loadCommunity()) {
      expect(c.patch, c.entry.title).toBeDefined();
      if (xlBase(c.entry.title) === null) expect(chipOf(c.patch!).fits, c.entry.title).toBe(true);
    }
  });

  it('names what is wrong with an entry', async () => {
    const { code } = await encodeShare(Object.values(PRESETS)[0]());
    const good = { title: 'A patch', author: 'someone', licence: 'CC-BY-SA-4.0', source: 'https://www.reddit.com/r/MVaveFM1/comments/x', code, added: '2026-10-21' };
    expect(entryProblems(good)).toEqual([]);
    for (const invalid of [
      { author: ' ' }, { licence: 'CC-BY-4.0' }, { licence: undefined }, { licence: '__proto__' },
      { source: 'javascript:alert(1)' }, { added: '21.10.2026' }, { code: 'x' },
    ]) expect(entryProblems({ ...good, ...invalid }).length).toBeGreaterThan(0);
    expect(entryProblems({ ...good, licence: 'GPL-3.0-only' })).toEqual([]);
    await expect(decodeShare(code.slice(0, -12) + 'AAAAAAAAAAAA', DEFS)).rejects.toThrow();
    // ill-formed entries are left out, the rest newest first
    const list = communityEntries([{ ...good, title: 'old', added: '2026-01-01' }, { ...good, author: '' }, { ...good, title: 'new', added: '2026-10-01' }]);
    expect(list.map((e) => e.title)).toEqual(['new', 'old']);
  });

  it('shows age, engines and the chip', () => {
    const now = Date.parse('2026-10-21');
    expect(ageOf('2026-10-21', now)).toBe('today');
    expect(ageOf('2026-10-18', now)).toBe('3 d');
    expect(ageOf('2026-09-30', now)).toBe('3 w');
    expect(ageOf('2026-05-01', now)).toBe('5 mo');
    expect(ageOf('2024-10-01', now)).toBe('2 y');
    for (const make of Object.values(PRESETS)) {
      const p = make();
      expect(chipOf(p).text).toMatch(/^(FM-1 · \d+ %|SANDBOX)$/);
      expect(enginesOf(p).every((n) => typeof n === 'string' && n.length > 0)).toBe(true);
    }
  });

  it('fills in the issue form from a patch and its link', () => {
    expect(submitUrl()).toBe(ISSUE_FORM);
    const u = new URL(submitUrl({ name: 'Acid & co' }, 'https://glvno.github.io/matryoshka/#p=abc'));
    expect(u.searchParams.get('template')).toBe('community-patch.yml');
    expect(u.searchParams.get('patch-title')).toBe('Acid & co');
    expect(u.searchParams.get('link')).toBe('https://glvno.github.io/matryoshka/#p=abc');
  });
});

describe('families and XL pairing', () => {
  it('reads an XL name', () => {
    expect(xlBase('Sol 29N XL')).toBe('Sol 29N');
    expect(xlBase(' Algo Four XL ')).toBe('Algo Four');
    expect(xlBase('Hera 6 XL')).toBe('Hera 6');
    expect(xlBase('Hera 6 XL', new Set(['Hera 4']))).toBe('Hera 4');
    expect(xlBase('XL')).toBeNull();
    expect(xlBase('Sol 29NXL')).toBeNull();
    expect(xlBase('Sol 29N')).toBeNull();
  });

  it('moves each XL right under its FM-1 version, and leaves an XL without one where it is', () => {
    expect(pairXl(['A XL', 'B', 'A', 'C XL', 'B XL'])).toEqual([
      { name: 'B', xl: false }, { name: 'B XL', xl: true }, { name: 'A', xl: false }, { name: 'A XL', xl: true }, { name: 'C XL', xl: false },
    ]);
  });

  it('pairs the full Hera with the selected default, falling back to the unchanged archive name', () => {
    expect(pairXl(['Hera 6 XL', 'Other', 'Hera 6'])).toEqual([
      { name: 'Other', xl: false }, { name: 'Hera 6', xl: false }, { name: 'Hera 6 XL', xl: true },
    ]);
    expect(pairXl(['Hera 6 XL', 'Hera 4'])).toEqual([
      { name: 'Hera 4', xl: false }, { name: 'Hera 6 XL', xl: true },
    ]);
    expect(pairXl(['Hera 6 XL', 'Hera 4', 'Hera 6'])).toEqual([
      { name: 'Hera 4', xl: false }, { name: 'Hera 6', xl: false }, { name: 'Hera 6 XL', xl: true },
    ]);
    expect(pairXl(['Hera 6 XL'])).toEqual([{ name: 'Hera 6 XL', xl: false }]);
  });

  it('groups Hera by the names actually available without relabelling any entry', () => {
    for (const base of ['Hera 6', 'Hera 4']) {
      const list = ['Hera 6 XL', 'Other', base].map(title => ({ entry: { ...RAW[0], title } as CommunityEntry }));
      expect(familiesOf(list).map(f => [f.name, f.members.map(m => m.entry.title)])).toEqual([
        [base, [base, 'Hera 6 XL']], ['Other', ['Other']],
      ]);
    }
    const list = ['Hera 6 XL', 'Hera 4', 'Hera 6'].map(title => ({ entry: { ...RAW[0], title } as CommunityEntry }));
    expect(familiesOf(list).map(f => [f.name, f.members.map(m => m.entry.title)])).toEqual([
      ['Hera 6', ['Hera 6', 'Hera 6 XL']], ['Hera 4', ['Hera 4']],
    ]);
  });

  it('makes one family of an FM-1 version and its XL, the FM-1 version first', () => {
    const e = (title: string): { entry: CommunityEntry } => ({ entry: { title } as CommunityEntry });
    const fams = familiesOf([e('Sol 29N XL'), e('Lire + Elvira'), e('Sol 29N')]);
    expect(fams.map((f) => [f.name, f.members.map((m) => m.entry.title)])).toEqual([
      ['Sol 29N', ['Sol 29N', 'Sol 29N XL']],
      ['Lire + Elvira', ['Lire + Elvira']],
    ]);
  });
});

describe('adding community patches to Your patches', () => {
  const mem = new Map<string, string>();
  beforeEach(() => {
    mem.clear();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
    };
  });

  it('keeps the added titles in this browser, the latest first; removing un-adds', async () => {
    const [a, b] = (await loadCommunity()).map((c) => c.entry.title);
    expect(addedTitles()).toEqual([]);
    expect(addCommunity(a)).toBe(true);
    expect(addCommunity(b)).toBe(true);
    expect(addCommunity(a)).toBe(true); // already there: no second copy
    expect(addedTitles()).toEqual([b, a]);
    expect(JSON.parse(mem.get('matryoshka.community-added')!)).toEqual([b, a]);
    expect(addedCommunity().map((c) => c.entry.title)).toEqual([b, a]);
    expect(removeCommunity(b)).toBe(true);
    expect(isAdded(b)).toBe(false);
    expect(addedTitles()).toEqual([a]);
  });

  it('keeps already-added originals accessible with their original payload and attribution', async () => {
    await loadCommunity();
    mem.set('matryoshka.community-added', JSON.stringify(['Oracle V v1.13', 'Hera 4 v1.13', 'Hera 6 XL']));
    expect(communityEntries().some(entry => entry.title === 'Oracle V v1.13')).toBe(true);
    const added = addedCommunity();
    expect(added.map(c => c.entry.title)).toEqual(['Oracle V v1.13', 'Hera 4 v1.13', 'Hera 6 XL']);
    for (const c of added) {
      const raw = RAW.find(entry => entry.title === c.entry.title)!;
      expect(c.entry).toEqual(raw);
      expect(c.patch).toEqual(await decodeShare(raw.code, DEFS));
      expect(c.patch.name).toBe(c.entry.title);
    }
    unlinkSaved(['Oracle V v1.13']);
    expect(addedCommunity().map(c => c.entry.title)).toEqual(['Hera 4 v1.13', 'Hera 6 XL']);
  });

  it('drops the link once the user saves a patch of that name, and leaves out titles no longer in the list', async () => {
    const [a, b] = (await loadCommunity()).map((c) => c.entry.title);
    mem.set('matryoshka.community-added', JSON.stringify([a, 'Gone from the list', b]));
    expect(addedCommunity().map((c) => c.entry.title)).toEqual([a, b]);
    unlinkSaved(['Mine', a]);
    expect(addedTitles()).toEqual(['Gone from the list', b]);
  });

  it('reads nothing when the storage holds garbage', () => {
    mem.set('matryoshka.community-added', '{"no": 1}');
    expect(addedTitles()).toEqual([]);
  });
});

describe('archived originals carry the release they last shipped in (owner 2026-12-02)', () => {
  const originals = ARCHIVED.filter((e) => !e.title.endsWith(' XL'));

  it('titles every archived original "<name> v<release>", never a factory patch name, whole on the FM-1', () => {
    expect(originals.map((e) => e.title)).toContain('Monolith D v1.13');
    expect(originals.map((e) => e.title)).toContain('Perun 4 v1.16');
    const factory = new Set(Object.keys(PRESETS));
    for (const e of originals) {
      expect(e.title, e.file).toMatch(/^.*\S v\d+\.\d+$/);
      expect(relocatedPatches[releaseless(e.title)], e.title).toBeDefined();
      expect(deviceName(e.title), e.title).toBe(e.title.toUpperCase());   // (the FM-1 keeps NAME_BYTES characters of a slot name)
      expect(e.title.length, e.title).toBeLessThanOrEqual(NAME_BYTES);
    }
    for (const e of communityEntries()) expect(factory.has(e.title), e.title).toBe(false);
  });

  it('opens under its title: the decoded patch is named after the entry, with the archived patch data unchanged', async () => {
    const list = await loadCommunity();
    for (const e of originals) {
      const c = list.find((x) => x.entry.title === e.title)!;
      expect(c.patch!.name).toBe(e.title);
      expect(openCommunity(c).name).toBe(e.title);
      expect({ ...c.patch!, name: '' }).toEqual({ ...relocatedPatches[releaseless(e.title)](), name: '' });
    }
  });

  it('pairs an XL with its archived original, release and all', () => {
    expect(releaseless('Monolith D v1.13')).toBe('Monolith D');
    expect(releaseless('Sol 29N')).toBe('Sol 29N');
    expect(xlBase('Oracle V XL', new Set(['Oracle V v1.13']))).toBe('Oracle V v1.13');
    expect(xlBase('Oracle V XL', new Set(['Oracle V v1.13', 'Oracle V']))).toBe('Oracle V');
    expect(xlBase('Hera 6 XL', new Set(['Hera 4 v1.13']))).toBe('Hera 4 v1.13');
    const families = familiesOf(communityEntries().map((entry) => ({ entry })));
    expect(families.find((f) => f.name === 'Oracle V v1.13')?.members.map((m) => m.entry.title)).toEqual(['Oracle V v1.13', 'Oracle V XL']);
    expect(families.find((f) => f.name === 'Hera 4 v1.13')?.members.map((m) => m.entry.title)).toEqual(['Hera 4 v1.13', 'Hera 6 XL']);
  });
});
