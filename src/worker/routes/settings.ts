import { APP_VERSION, MAX_COMPANY_NOTES_CHARS } from '@shared/catalog';
import type { Provider, SettingsResponse } from '@shared/types';
import { getProviderKeyStatus, providerKeyWrite } from '../credentials';
import { nextCronRun } from '../cron';
import { clearDemoData, liveUsage, startForReal } from '../engine';
import { body, boolean, numberIn, router } from '../http';
import { ApiError, audit, getSettings, isDemoMode, nowIso, settingStatement, validTimezone } from '../lib';
import { providerUrlError } from '../llm';
import { guardConfig } from '../security/gateway';
import type { Env } from '../types';

export const settingsRoutes = router();

async function settingsPayload(env: Env): Promise<SettingsResponse> {
  const settings = await getSettings(env);
  const usage = await liveUsage(env);
  const keyStatus = await getProviderKeyStatus(env);
  return {
    settings,
    meta: {
      api_key_configured: keyStatus.configured,
      api_key_hint: keyStatus.hint,
      ai_binding: Boolean(env.AI),
      queue_binding: Boolean(env.RUN_QUEUE),
      schedule_cron: '* * * * *',
      app_version: APP_VERSION,
      demo_mode: await isDemoMode(env),
      month_spend_usd: Math.round(usage.month_spend_usd * 10000) / 10000,
      live_calls_today: usage.live_calls_today,
    },
  };
}

/** Agents still on the workspace timezone follow it when it changes; agents with their own timezone do not. */
async function scheduleMoves(env: Env, from: string, to: string): Promise<D1PreparedStatement[]> {
  if (from === to) return [];
  const { results } = await env.DB.prepare('SELECT id, schedule_cron, enabled FROM agents WHERE schedule_tz = ?')
    .bind(from)
    .all<{ id: string; schedule_cron: string | null; enabled: number }>();
  return results.map((a) =>
    env.DB.prepare('UPDATE agents SET schedule_tz = ?, next_run_at = ?, updated_at = ? WHERE id = ?').bind(
      to,
      a.enabled && a.schedule_cron ? nextCronRun(a.schedule_cron, to, new Date()) : null,
      nowIso(),
      a.id,
    ),
  );
}

settingsRoutes.delete('/api/demo', async (c) => {
  await clearDemoData(c.env);
  return c.json(await settingsPayload(c.env));
});

settingsRoutes.post('/api/start', async (c) => {
  const data = await body<{ org_name?: unknown; owner_name?: unknown; timezone?: unknown }>(c);
  const name = (value: unknown, max: number, label: string): string => {
    const v = typeof value === 'string' ? value.trim() : '';
    if (!v || v.length > max) throw new ApiError(400, `${label} must be between 1 and ${max} characters.`);
    return v;
  };
  const orgName = await guardConfig(c.env, 'org_name', name(data.org_name, 60, 'Company name'));
  const ownerName = name(data.owner_name, 40, 'Your name');
  if (typeof data.timezone !== 'string' || !validTimezone(data.timezone))
    throw new ApiError(400, 'Choose a valid IANA timezone.');
  const removed = await startForReal(c.env, {
    orgName,
    ownerName,
    timezone: data.timezone,
  });
  return c.json({ ...(await settingsPayload(c.env)), ...removed });
});

settingsRoutes.get('/api/settings', async (c) => c.json(await settingsPayload(c.env)));

settingsRoutes.patch('/api/settings', async (c) => {
  const data = await body<Record<string, unknown>>(c);
  const updates: [string, string][] = [];
  const keyStatements: D1PreparedStatement[] = [];
  const auditKeys: string[] = [];
  const text = (value: unknown, min: number, max: number, label: string): string => {
    if (typeof value !== 'string') throw new ApiError(400, `${label} must be text.`);
    const v = value.trim();
    if (v.length < min || v.length > max)
      throw new ApiError(400, `${label} must be between ${min} and ${max} characters.`);
    return v;
  };
  if (data.org_name !== undefined)
    updates.push(['org_name', await guardConfig(c.env, 'org_name', text(data.org_name, 1, 60, 'Company name'))]);
  if (data.owner_name !== undefined) updates.push(['owner_name', text(data.owner_name, 1, 40, 'Your name')]);
  if (data.company_notes !== undefined)
    updates.push([
      'company_notes',
      await guardConfig(c.env, 'company_notes', text(data.company_notes, 0, MAX_COMPANY_NOTES_CHARS, 'Company notes')),
    ]);
  if (data.provider !== undefined) {
    const providers: Provider[] = ['simulation', 'workers_ai', 'openai_compatible'];
    if (typeof data.provider !== 'string' || !providers.includes(data.provider as Provider))
      throw new ApiError(400, 'Provider must be simulation, workers_ai, or openai_compatible.');
    updates.push(['provider', data.provider]);
  }
  if (data.model !== undefined) updates.push(['model', text(data.model, 1, 120, 'Model')]);
  if (data.base_url !== undefined) {
    if (typeof data.base_url !== 'string') throw new ApiError(400, 'Base URL must be text.');
    const raw = data.base_url.trim();
    if (raw) {
      let url: URL;
      try {
        url = new URL(raw);
      } catch {
        throw new ApiError(400, 'Base URL is not a valid URL.');
      }
      const refused = providerUrlError(url);
      if (refused) throw new ApiError(400, refused);
      if (raw.length > 300) throw new ApiError(400, 'Base URL is too long.');
    }
    updates.push(['base_url', raw]);
  }
  let nextKey: string | null = null;
  let clearKey = false;
  if (data.api_key !== undefined) {
    if (typeof data.api_key !== 'string') throw new ApiError(400, 'API key must be text.');
    const key = data.api_key.trim();
    if (!key) throw new ApiError(400, 'API key cannot be empty.');
    if (key.length > 512 || /[\r\n\0]/.test(key)) throw new ApiError(400, 'API key is not valid.');
    nextKey = key;
    auditKeys.push('api_key');
  }
  if (data.clear_api_key !== undefined) {
    clearKey = boolean(data.clear_api_key, 'clear_api_key');
    if (clearKey && nextKey) throw new ApiError(400, 'Send either api_key or clear_api_key, not both.');
    if (clearKey) auditKeys.push('clear_api_key');
  }
  if (data.timezone !== undefined) {
    if (typeof data.timezone !== 'string' || !validTimezone(data.timezone))
      throw new ApiError(400, 'Choose a valid IANA timezone.');
    updates.push(['timezone', data.timezone]);
  }
  if (data.schedule_enabled !== undefined) {
    updates.push(['schedule_enabled', boolean(data.schedule_enabled, 'schedule_enabled') ? '1' : '0']);
  }
  if (data.monthly_budget_usd !== undefined) {
    updates.push([
      'monthly_budget_usd',
      String(Math.round(numberIn(data.monthly_budget_usd, 0, 10_000, 'Monthly budget') * 100) / 100),
    ]);
  }
  if (data.daily_run_limit !== undefined)
    updates.push(['daily_run_limit', String(numberIn(data.daily_run_limit, 0, 10_000, 'Daily live-run limit', true))]);
  if (data.price_in_usd !== undefined)
    updates.push(['price_in_usd', String(numberIn(data.price_in_usd, 0, 1000, 'Input price'))]);
  if (data.price_out_usd !== undefined)
    updates.push(['price_out_usd', String(numberIn(data.price_out_usd, 0, 1000, 'Output price'))]);
  if (data.max_amount !== undefined)
    updates.push(['max_amount', String(numberIn(data.max_amount, 0, 1_000_000_000, 'Largest amount', true))]);
  if (data.strict_gates !== undefined)
    updates.push(['strict_gates', boolean(data.strict_gates, 'strict_gates') ? '1' : '0']);
  if (data.retention_days !== undefined) {
    const days = numberIn(data.retention_days, 0, 3650, 'Retention', true);
    // Shorter windows would delete runs that still count toward this month's budget.
    if (days !== 0 && days < 35) throw new ApiError(400, 'Retention must be 0 (keep everything) or at least 35 days.');
    updates.push(['retention_days', String(days)]);
  }
  if (!updates.length && !nextKey && !clearKey) throw new ApiError(400, 'Nothing to update.');

  const current = await getSettings(c.env);
  const keyChanged = Boolean(nextKey) || clearKey;
  // Never let the workspace switch to a provider this deployment cannot actually call.
  if (data.provider !== undefined || data.base_url !== undefined || keyChanged) {
    const nextProvider = (data.provider as Provider | undefined) ?? current.provider;
    const nextBaseUrl = typeof data.base_url === 'string' ? data.base_url.trim() : current.base_url;
    const existingKey = (await getProviderKeyStatus(c.env)).configured;
    const nextKeyConfigured = clearKey ? false : nextKey ? true : existingKey;
    if (nextProvider === 'openai_compatible') {
      if (!nextKeyConfigured) throw new ApiError(400, 'Add an API key before using an OpenAI-compatible provider.');
      if (!nextBaseUrl)
        throw new ApiError(
          400,
          'Add a base URL (for example https://api.openai.com/v1) before switching to an OpenAI-compatible provider.',
        );
      try {
        const refused = providerUrlError(new URL(nextBaseUrl));
        if (refused) throw new ApiError(400, refused);
      } catch (err) {
        if (err instanceof ApiError) throw err;
        throw new ApiError(400, 'Base URL is not a valid URL.');
      }
    }
    if (nextProvider === 'workers_ai' && !c.env.AI) {
      throw new ApiError(400, 'Add the Workers AI binding before switching to Workers AI.');
    }
  }

  if (nextKey) keyStatements.push((await providerKeyWrite(c.env, nextKey)).statement);
  if (clearKey) keyStatements.push(c.env.DB.prepare('DELETE FROM provider_credentials WHERE id = 1'));

  const moves = typeof data.timezone === 'string' ? await scheduleMoves(c.env, current.timezone, data.timezone) : [];
  // One transaction, so a failure leaves every setting and the provider key as they were.
  await c.env.DB.batch([
    ...updates.map(([key, value]) => settingStatement(c.env, key, value)),
    ...keyStatements,
    ...moves,
  ]);
  await audit(
    c.env,
    'owner',
    'settings.updated',
    'settings',
    null,
    [...updates.map(([k]) => k), ...auditKeys].join(', '),
  );
  return c.json(await settingsPayload(c.env));
});
