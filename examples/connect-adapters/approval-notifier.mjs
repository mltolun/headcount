// Minimal approval notifier for Headcount. Signs in as the owner (the passcode stays local),
// reads pending approvals, and posts a short Slack-compatible message to NOTIFY_WEBHOOK_URL.
//
// Env: HEADCOUNT_URL, HEADCOUNT_PASSCODE, NOTIFY_WEBHOOK_URL
// Run from cron: node examples/connect-adapters/approval-notifier.mjs
//
// This is an owner-side helper, not a Connect app: it uses the owner API and never executes an approval.

export async function checkApprovals({ url, passcode, notifyUrl, fetchImpl = fetch, limit = 5 }) {
  const base = String(url).replace(/\/+$/, '');
  const login = await fetchImpl(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: passcode }),
  });
  if (!login.ok) throw new Error(`Headcount sign-in failed (${login.status}).`);
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
  if (!cookie) throw new Error('Headcount did not return a session cookie.');
  const response = await fetchImpl(`${base}/api/approvals?status=pending&limit=${limit}`, {
    headers: { cookie },
  });
  if (!response.ok) throw new Error(`Could not read approvals (${response.status}).`);
  const data = await response.json();
  const items = Array.isArray(data.items) ? data.items : [];
  if (!items.length) return { notified: false, pending: 0 };
  const lines = items.map(
    (item) => `• ${item.title} — ${item.agent_name ?? 'agent'} (${item.department_name ?? item.department_id})`,
  );
  const text = `Headcount: ${data.total ?? items.length} approval${(data.total ?? items.length) === 1 ? '' : 's'} waiting\n${lines.join('\n')}`;
  if (!notifyUrl) return { notified: false, pending: data.total ?? items.length, text };
  const sent = await fetchImpl(notifyUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text }),
  });
  if (!sent.ok) throw new Error(`Notification webhook failed (${sent.status}).`);
  return { notified: true, pending: data.total ?? items.length };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const result = await checkApprovals({
    url: process.env.HEADCOUNT_URL,
    passcode: process.env.HEADCOUNT_PASSCODE,
    notifyUrl: process.env.NOTIFY_WEBHOOK_URL,
  });
  console.log(JSON.stringify(result));
}
