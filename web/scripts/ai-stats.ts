// Fetches the About card's AI usage figures from WakaTime and writes public/ai-stats.json (git-ignored; the Pages workflow keeps the
// last good file in its cache). Run: `npm run ai-stats` with WAKATIME_TOKEN set; the projects and the first day to ask for are in
// ai-projects.json. Exits 0 without writing when no credential is set or a request fails, so the last good file stays.
// WAKATIME_TOKEN is a personal OAuth access token (https://wakatime.com/oauth) with the read_summaries scope, sent as
// `Authorization: Bearer <token>` (https://wakatime.com/developers#authentication). WakaTime API keys are for plugins only: since
// 2026-11-02 the summaries endpoint answers them with 403. WAKATIME_API_KEY is still sent as Basic when no token is set.
import { readFileSync, writeFileSync } from 'node:fs';
import { sumSummaries, totalCost, wakatimeAuth, type Summaries } from '../src/ai-stats';

const here = new URL('..', import.meta.url);
const { projects, start } = JSON.parse(readFileSync(new URL('ai-projects.json', here), 'utf8')) as { projects: string[]; start: string };
const auth = wakatimeAuth(process.env.WAKATIME_TOKEN, process.env.WAKATIME_API_KEY);
if (!auth) {
  console.warn('::warning::ai-stats: WAKATIME_TOKEN is not set; keeping the last ai-stats.json');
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
    throw new Error(`${project}: HTTP 403: WakaTime refuses API keys; add a personal OAuth token as the WAKATIME_TOKEN repository secret`);
  }
  if (res.status === 403) throw new Error(`${project}: HTTP 403: does WAKATIME_TOKEN have the read_summaries scope?`);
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
