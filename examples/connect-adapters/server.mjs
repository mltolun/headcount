// A dependency-free Node HTTP bridge that turns your tool's webhook payloads into Headcount Connect events,
// registers the matching manifest, and carries out approved operations by POSTing them to your tool's endpoint.
//
// Required env:
//   HEADCOUNT_URL, HEADCOUNT_TOKEN, HEADCOUNT_PROFILE
//   EMAIL_SEND_URL or CONTENT_PUBLISH_URL or CRM_WEBHOOK_URL or FINANCE_WEBHOOK_URL depending on the profile
// Optional: PORT (default 8788), POLL_MS (default 15000)
//
// Run: node examples/connect-adapters/server.mjs
import { createServer } from 'node:http';
import { HeadcountConnectClient } from '../../sdk/headcount-connect/index.mjs';
import { getProfile } from './profiles.mjs';

export function createAdapter({ profile, env, fetchImpl = fetch }) {
  const base = {
    product: profile.product,
    events: profile.manifest.events,
    operations: profile.manifest.operations,
  };
  const adapter = {
    manifest: base,
    normalizeInbound(payload) {
      const mapped = profile.normalizeInbound(payload);
      if (!mapped) return null;
      return {
        ...mapped,
        event: { ...mapped.event, source: `urn:headcount-adapter:${profile.product}` },
      };
    },
    executeOperation(decision, operation) {
      return profile.executeOperation(decision, operation, env, fetchImpl);
    },
  };
  return adapter;
}

async function startAdapter({
  headcountUrl,
  headcountToken,
  profileKey,
  env,
  fetchImpl = fetch,
  port = 8788,
  pollMs = 15_000,
}) {
  const profile = getProfile(profileKey);
  const adapter = createAdapter({ profile, env, fetchImpl });
  const client = new HeadcountConnectClient({ url: headcountUrl, token: headcountToken, fetch: fetchImpl });
  await client.putManifest(adapter.manifest);

  async function pollOnce() {
    return client.processDecisions({
      onOperation: (decision, operation) => adapter.executeOperation(decision, operation),
      onNoAction: (decision) => console.log(`Recorded decision ${decision.decision} for ${decision.subject}`),
    });
  }

  let polling = false;
  const timer = setInterval(async () => {
    if (polling) return;
    polling = true;
    try {
      const result = await pollOnce();
      if (result.operations) console.log(`Handled ${result.operations} operation(s).`);
    } catch (error) {
      console.error('Decision poll failed:', error?.message ?? error);
    } finally {
      polling = false;
    }
  }, pollMs);
  timer.unref?.();

  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/inbound') {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'POST /inbound only.' }));
      return;
    }
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 64_000) throw new Error('Inbound payload is too large.');
        chunks.push(chunk);
      }
      const payload = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      const mapped = adapter.normalizeInbound(payload);
      if (!mapped) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'Payload did not match the adapter profile.' }));
        return;
      }
      await client.sendEvent(mapped.event);
      if (mapped.context) {
        const [type, id] = mapped.event.subject.split('/');
        await client.putContext(type, id, mapped.context);
      }
      res.writeHead(202, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ queued: true, subject: mapped.event.subject }));
    } catch (error) {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: String(error?.message ?? error) }));
    }
  });

  await new Promise((resolve) => server.listen(port, resolve));
  return {
    adapter,
    client,
    server,
    pollOnce,
    close: async () => {
      clearInterval(timer);
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const profileKey = process.env.HEADCOUNT_PROFILE;
  if (!profileKey) throw new Error('Set HEADCOUNT_PROFILE to email-helpdesk, content-publishing, crm, or finance.');
  const started = await startAdapter({
    headcountUrl: process.env.HEADCOUNT_URL,
    headcountToken: process.env.HEADCOUNT_TOKEN,
    profileKey,
    env: process.env,
    port: Number(process.env.PORT || 8788),
    pollMs: Number(process.env.POLL_MS || 15_000),
  });
  console.log(`Adapter listening on :${started.server.address().port} for ${profileKey}`);
}
