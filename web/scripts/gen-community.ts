// SPDX-License-Identifier: GPL-3.0-only
// Run from web/: npx vite-node scripts/gen-community.ts
// Pack preserved originals as normal share codes. Never rebuild or relicense a relocated patch. An archived original's
// title is its patch name and the release it last shipped in as a factory patch ("Monolith D v1.13", owner 2026-12-02), so
// it never reads as today's factory patch of that name; the share code carries that title as the patch's name, so opening,
// saving and sending it keep it. An XL keeps its name.
import { readFileSync, writeFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import type { CommunityEntry } from '../src/community';

const read = (path: string): unknown => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const submissions = read('../community/submissions.json') as CommunityEntry[];
const originals = read('../community/factory.json') as (Omit<CommunityEntry, 'code'> & { file: string })[];
const titles = new Set(submissions.map(e => e.title));
// Every archived original remains discoverable, including earlier versions of same-name defaults.
const RELEASE = / v\d+\.\d+$/;
const entries = originals.map(({ file, ...entry }): CommunityEntry => {
  if (titles.has(entry.title)) throw new Error(`Duplicate Community title: ${entry.title}`);
  titles.add(entry.title);
  const patch = read(`../community/factory/${file}`) as { name: string };
  const xl = patch.name.endsWith(' XL');
  if ((xl ? entry.title !== patch.name : !RELEASE.test(entry.title) || entry.title.replace(RELEASE, '') !== patch.name) || entry.licence !== 'GPL-3.0-only')
    throw new Error(`Lost original identity/licence: ${file}`);
  return { ...entry, code: deflateRawSync(JSON.stringify({ ...patch, name: entry.title }), { level: 9 }).toString('base64url') };
});
writeFileSync(new URL('../src/community.json', import.meta.url), JSON.stringify([...submissions, ...entries], null, 1) + '\n');
console.log(`${submissions.length} unchanged submissions, ${entries.length} preserved factory patches`);
