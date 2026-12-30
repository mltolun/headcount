import { audit, getSettings, nowIso, settingStatement } from './lib';
import { IMPORT_SOURCE } from './signals';
import type { Env } from './types';

export async function clearDemoData(env: Env): Promise<void> {
  await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM agent_feedback_reviews WHERE EXISTS (
         SELECT 1 FROM json_each(agent_feedback_reviews.feedback_snapshot) j
         JOIN runs r ON r.id = json_extract(j.value, '$.run_id') WHERE r.trigger = 'seed')`,
    ),
    env.DB.prepare("DELETE FROM runs WHERE trigger = 'seed'"),
    env.DB.prepare(
      'UPDATE agents SET last_run_at = (SELECT MAX(finished_at) FROM runs WHERE runs.agent_id = agents.id)',
    ),
    env.DB.prepare("DELETE FROM signals WHERE id LIKE 'sig-seed-%'"),
    env.DB.prepare(
      'DELETE FROM agent_feedback_seen WHERE NOT EXISTS (SELECT 1 FROM evaluations e WHERE e.id = agent_feedback_seen.evaluation_id)',
    ),
    env.DB.prepare(
      "DELETE FROM audit_log WHERE action = 'seeded' OR entity_id LIKE '%-seed-%' OR detail IN ('Scheduler armed for 14 recurring agents', 'Set the next run for 16 demo agents')",
    ),
    env.DB.prepare("UPDATE settings SET value = 'My Company' WHERE key = 'org_name' AND value = 'Fieldnote'"),
    env.DB.prepare("UPDATE settings SET value = 'Owner' WHERE key = 'owner_name' AND value = 'Alex'"),
    env.DB.prepare(
      "INSERT INTO settings (key, value) VALUES ('demo_mode', '0') ON CONFLICT(key) DO UPDATE SET value = '0'",
    ),
  ]);
  await audit(env, 'owner', 'demo.cleared', 'workspace', null, 'Removed the demo data');
}

export interface StartInput {
  orgName: string;
  ownerName: string;
  timezone: string;
}

/**
 * Turn a trial workspace into a real one: remove the demo data and all simulated work, set who it is for, and return
 * every agent to the catalogue, so that the owner adds only those there is work for.
 * Work from live models, imported rows, notes, instructions, connected tools, and the passcode are kept.
 */
export async function startForReal(env: Env, input: StartInput): Promise<{ removed_runs: number }> {
  const settings = await getSettings(env);
  const simulating = settings.provider === 'simulation';
  // A run without a provider has not reached a model yet. While simulating, it never will have been real.
  const fake = `(provider = 'simulation' OR trigger = 'seed'${simulating ? ' OR provider IS NULL' : ''})`;
  const fakeRuns = `SELECT id FROM runs WHERE ${fake}`;
  // While simulating, every signal was a test. Later, only those that nothing but simulation worked on.
  const fakeSignals = `SELECT id FROM signals WHERE id LIKE 'sig-seed-%' OR ${
    simulating
      ? `source != '${IMPORT_SOURCE}'`
      : `('signal:' || id IN (SELECT trigger_ref FROM runs WHERE ${fake} AND trigger_ref IS NOT NULL)
          AND 'signal:' || id NOT IN (SELECT trigger_ref FROM runs WHERE NOT ${fake} AND trigger_ref IS NOT NULL))`
  }`;
  const count = await env.DB.prepare(`SELECT COUNT(*) AS n FROM runs WHERE ${fake}`).first<{ n: number }>();
  // One transaction. The order matters: each statement finds its rows through those deleted after it.
  await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM audit_log WHERE action = 'seeded' OR entity_id LIKE '%-seed-%' OR entity_id IN (${fakeRuns})
         OR entity_id IN (SELECT id FROM approvals WHERE run_id IN (${fakeRuns})) OR entity_id IN (${fakeSignals})`,
    ),
    env.DB.prepare(`DELETE FROM signals WHERE id IN (${fakeSignals})`),
    env.DB.prepare(
      `DELETE FROM agent_feedback_reviews WHERE EXISTS (
         SELECT 1 FROM json_each(agent_feedback_reviews.feedback_snapshot) j
         JOIN runs r ON r.id = json_extract(j.value, '$.run_id') WHERE ${fake})`,
    ),
    env.DB.prepare(`DELETE FROM runs WHERE ${fake}`),
    env.DB.prepare(
      'DELETE FROM agent_feedback_seen WHERE NOT EXISTS (SELECT 1 FROM evaluations e WHERE e.id = agent_feedback_seen.evaluation_id)',
    ),
    env.DB.prepare(
      `UPDATE agents SET last_run_at = (SELECT MAX(finished_at) FROM runs WHERE runs.agent_id = agents.id),
         next_run_at = NULL, added = 0, enabled = 0, updated_at = ?`,
    ).bind(nowIso()),
    env.DB.prepare('DELETE FROM product_event_agents'),
    env.DB.prepare('UPDATE agents SET schedule_tz = ? WHERE schedule_tz = ?').bind(input.timezone, settings.timezone),
    settingStatement(env, 'org_name', input.orgName),
    settingStatement(env, 'owner_name', input.ownerName),
    settingStatement(env, 'timezone', input.timezone),
    settingStatement(env, 'demo_mode', '0'),
    // Schedules would only fill the workspace with made-up work again.
    ...(simulating ? [settingStatement(env, 'schedule_enabled', '0')] : []),
  ]);
  const removed = count?.n ?? 0;
  await audit(env, 'owner', 'workspace.started', 'workspace', null, `Removed ${removed} simulated runs`);
  return { removed_runs: removed };
}

/** Remove every copy of one product record: its events, the work on it, and what the audit log says about them. */
export async function eraseRecord(env: Env, sourceId: string, record: string): Promise<number> {
  const signals = 'SELECT id FROM signals WHERE source_id = ?1 AND record = ?2';
  const runs = `SELECT id FROM runs WHERE trigger_ref IN (SELECT 'signal:' || id FROM (${signals}))`;
  const approvals = `SELECT id FROM approvals WHERE run_id IN (${runs})`;
  const operations = `SELECT id FROM proposals WHERE approval_id IN (${approvals})`;
  // The order matters: each statement finds its rows through those deleted after it.
  const saved = await env.DB.batch(
    [
      `DELETE FROM audit_log WHERE entity_id IN (${signals}) OR entity_id IN (${runs})
         OR entity_id IN (${approvals}) OR entity_id IN (${operations})`,
      `DELETE FROM runs WHERE id IN (${runs})`,
      `DELETE FROM signals WHERE id IN (${signals})`,
      'DELETE FROM security_quarantine WHERE source_id = ?1 AND record = ?2',
      'DELETE FROM product_subject_context WHERE source_id = ?1 AND record = ?2',
    ].map((sql) => env.DB.prepare(sql).bind(sourceId, record)),
  );
  return saved.some((result) => result.meta.changes > 0) ? 1 : 0;
}
