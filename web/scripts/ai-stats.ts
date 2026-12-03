// Fetches the About card's AI usage figures from WakaTime and writes public/ai-stats.json (git-ignored; the Pages workflow keeps the
// last good file in its cache). Run: `npm run ai-stats`; the projects and the first day to ask for are in ai-projects.json.
// Exits 0 without writing when no credential is set or a request fails, so the last good file stays.
// Credentials, first match wins: WAKATIME_CLIENT_ID + WAKATIME_CLIENT_SECRET + WAKATIME_REFRESH_TOKEN (a WakaTime app and a
// refresh token; each run trades the refresh token for a fresh access token, because access tokens last one day); then
// WAKATIME_TOKEN, a personal OAuth access token with the read_summaries scope; both are sent as `Authorization: Bearer <token>`
// (https://wakatime.com/developers#authentication). Last, WAKATIME_API_KEY as Basic, though since 2026-11-02 WakaTime answers
// API keys with 403 (they are for plugins only).
import { readFileSync, writeFileSync } from 'node:fs';
import { resolveWakatimeAuth, sumSummaries, totalCost, type Summaries } from '../src/ai-stats';

const here = new URL('..', import.meta.url);
const { projects, start } = JSON.parse(readFileSync(new URL('ai-projects.json', here), 'utf8')) as { projects: string[]; start: string };
const auth = await resolveWakatimeAuth(process.env).catch((e: Error) => {
  console.warn(`::warning::ai-stats: ${e.message}; keeping the last ai-stats.json`);
  return process.exit(0);
});
if (!auth) {
  console.warn('::warning::ai-stats: no WakaTime credential is set (WAKATIME_REFRESH_TOKEN or WAKATIME_TOKEN); keeping the last ai-stats.json');
  process.exit(0);
}
const { header, via } = auth;
const today = new Date().toISOString().slice(0, 10);

async function summaries(project: string): Promise<Summaries> {
  const url = new URL('https://wakatime.com/api/v1/users/current/summaries');
  url.search = new URLSearchParams({ project, start, end: today }).toString();
  const res = await fetch(url, { headers: { Authorization: header } });
  if (res.status === 404) {
    console.warn(`::warning::ai-stats: no WakaTime project named ${project}; counting it as empty`);
    return {};
  }
  if (res.status === 403 && via === 'key') {
    throw new Error(`${project}: HTTP 403: WakaTime refuses API keys; set up WAKATIME_REFRESH_TOKEN (see .github/workflows/pages.yml)`);
  }
  if (res.status === 403) throw new Error(`${project}: HTTP 403: was the token authorized with the read_summaries scope?`);
  if (!res.ok) throw new Error(`${project}: HTTP ${res.status}`);
  return (await res.json()) as Summaries;
}

try {
  const responses = await Promise.all(projects.map(summaries));
  const stats = sumSummaries(responses, projects, today);
  writeFileSync(new URL('public/ai-stats.json', here), `${JSON.stringify(stats, null, 2)}\n`);
  console.log(`ai-stats: ${(stats.seconds / 3600).toFixed(1)} h since ${stats.since ?? '-'}, $${totalCost(stats).toFixed(2)} across ${Object.keys(stats.costs).length} model(s)`);
} catch (e) {
  console.warn(`::warning::ai-stats: ${(e as Error).message}; keeping the last ai-stats.json`);
}
