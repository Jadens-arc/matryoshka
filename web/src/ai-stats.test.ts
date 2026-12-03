import { describe, expect, it, vi } from 'vitest';
import { formatDay, formatHours, formatUsd, isAiStats, modelName, modelShares, resolveWakatimeAuth, sumSummaries, totalCost, wakatimeAuth } from './ai-stats';

describe('AI usage figures', () => {
  it('sums the projects\' days, finds the first tracked day and adds the costs per model', () => {
    const a = { data: [
      { range: { date: '2026-10-09' }, grand_total: { total_seconds: 0 } },
      { range: { date: '2026-10-10' }, grand_total: { total_seconds: 3600 }, ai_model_costs: { 'claude-opus-5-5': 10 } },
    ] };
    const b = { data: [
      { range: { date: '2026-10-12' }, grand_total: { total_seconds: 1800, ai_model_costs: { 'claude-opus-5-5': 2, 'gpt-5.5-codex': 3 } } },
    ] };
    const s = sumSummaries([a, b], ['modular-1', 'matryoshka'], '2026-10-17');
    expect(s).toEqual({ asOf: '2026-10-17', since: '2026-10-10', projects: ['modular-1', 'matryoshka'], seconds: 5400,
      costs: { 'claude-opus-5-5': 12, 'gpt-5.5-codex': 3 } });
    expect(totalCost(s)).toBe(15);
    expect(isAiStats(s)).toBe(true);
  });

  it('an empty response gives zero and no first day', () => {
    expect(sumSummaries([{}], ['x'], '2026-10-17')).toMatchObject({ since: null, seconds: 0, costs: {} });
  });

  it('model shares are sorted, with the tiny ones as other', () => {
    const shares = modelShares({ asOf: '', since: null, projects: [], seconds: 0, costs: { a: 10, b: 89.5, c: 0.5 } });
    expect(shares.map((m) => m.model)).toEqual(['b', 'a', 'other']);
    expect(shares[0].share).toBeCloseTo(0.895);
  });

  it('formats hours, dollars and days', () => {
    expect(formatHours(1800)).toBe('30 min');
    expect(formatHours(3.5 * 3600)).toBe('3.5 hours');
    expect(formatHours(1234 * 3600)).toBe('1,234 hours');
    expect(formatUsd(12.345)).toBe('$12.35');
    expect(formatUsd(1234.6)).toBe('$1,235');
    expect(formatDay('2026-10-17')).toBe('Oct 17, 2026');
  });

  it('refuses a file of the wrong shape', () => {
    expect(isAiStats(null)).toBe(false);
    expect(isAiStats({ asOf: 'x' })).toBe(false);
  });

  it('signs with the OAuth token as Bearer, falls back to the API key as Basic, and gives up with neither', () => {
    expect(wakatimeAuth('waka_tok_1', 'waka_key')).toEqual({ header: 'Bearer waka_tok_1', via: 'token' });
    expect(wakatimeAuth('', '12345')).toEqual({ header: 'Basic MTIzNDU=', via: 'key' });
    expect(wakatimeAuth(undefined, '')).toBeNull();
  });

  const app = { WAKATIME_CLIENT_ID: 'cid', WAKATIME_CLIENT_SECRET: 'csec', WAKATIME_REFRESH_TOKEN: 'ref_1' };
  const answer = (status: number, body: unknown) => vi.fn(async (..._args: unknown[]) => new Response(JSON.stringify(body), { status }));

  it('trades the refresh token for an access token, masks it, and prefers it over WAKATIME_TOKEN', async () => {
    const fetchFn = answer(200, { access_token: 'acc_new', refresh_token: 'ref_1', expires_in: 86400 });
    const said: string[] = [];
    const auth = await resolveWakatimeAuth({ ...app, WAKATIME_TOKEN: 'old' }, fetchFn as typeof fetch, (l) => said.push(l));
    expect(auth).toEqual({ header: 'Bearer acc_new', via: 'refresh' });
    const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://wakatime.com/oauth/token');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Accept).toBe('application/json');
    expect(Object.fromEntries(new URLSearchParams(init.body as string))).toEqual({
      client_id: 'cid', client_secret: 'csec', redirect_uri: 'http://localhost', grant_type: 'refresh_token', refresh_token: 'ref_1',
    });
    expect(said).toEqual(['::add-mask::acc_new', '::add-mask::ref_1']);
  });

  it('warns, without printing it, when WakaTime rotates the refresh token', async () => {
    const said: string[] = [];
    await resolveWakatimeAuth(app, answer(200, { access_token: 'acc', refresh_token: 'ref_2' }) as typeof fetch, (l) => said.push(l));
    const warning = said.find((l) => l.startsWith('::warning::'));
    expect(warning).toContain('gh secret set WAKATIME_REFRESH_TOKEN');
    expect(warning).not.toContain('ref_2');
  });

  it('throws when the trade fails, so the last good file stays', async () => {
    await expect(resolveWakatimeAuth(app, answer(400, { error: 'invalid_grant' }) as typeof fetch, () => {})).rejects.toThrow(/HTTP 400/);
    await expect(resolveWakatimeAuth(app, answer(200, {}) as typeof fetch, () => {})).rejects.toThrow(/no access_token/);
  });

  it('falls back to WAKATIME_TOKEN, then WAKATIME_API_KEY, without the full app trio', async () => {
    const fetchFn = vi.fn();
    const env = { WAKATIME_REFRESH_TOKEN: 'r', WAKATIME_TOKEN: 't', WAKATIME_API_KEY: 'k' };
    expect(await resolveWakatimeAuth(env, fetchFn)).toEqual({ header: 'Bearer t', via: 'token' });
    expect(await resolveWakatimeAuth({ WAKATIME_API_KEY: '12345' }, fetchFn)).toEqual({ header: 'Basic MTIzNDU=', via: 'key' });
    expect(await resolveWakatimeAuth({}, fetchFn)).toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe('model names', () => {
  it('reads WakaTime model ids', () => {
    expect(modelName('claude-opus-5-5')).toBe('Opus 5.5');
    expect(modelName('claude-fable-5-1')).toBe('Fable 5.1');
    expect(modelName('gpt-astra')).toBe('GPT Astra');
    expect(modelName('gpt-5.5-codex')).toBe('GPT 5.5 Codex');
    expect(modelName('other')).toBe('Other');
    expect(['Opus', 'Fable', 'GPT'].map(modelName)).toEqual(['Opus 5.5', 'Fable 5.1', 'GPT Astra']);
  });
});
