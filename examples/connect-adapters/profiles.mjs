// Reference Connect adapters. Each profile maps one common business tool to the Connect contract:
// inbound webhook JSON -> CloudEvent, and approved operation -> your tool's send/publish endpoint.
// Credentials for your tool stay in the adapter process; Headcount only holds its own Connect token.

const textSchema = (max = 4000) => ({
  type: 'object',
  required: ['text'],
  additionalProperties: false,
  properties: { text: { type: 'string', maxLength: max } },
});

async function postJson(fetchImpl, url, payload) {
  if (!url) throw new Error('The outbound webhook URL is not configured.');
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) return { status: 'failed', detail: `Provider returned ${res.status}.`, retryable: res.status >= 500 };
  let body;
  try {
    body = await res.json();
  } catch {
    body = {};
  }
  return {
    status: 'done',
    detail: `Sent to ${new URL(url).host}.`,
    url: typeof body?.url === 'string' ? body.url : null,
  };
}

const messageEvent = (type, department, description) => ({
  type,
  department,
  description,
});

export const PROFILES = {
  'email-helpdesk': {
    product: 'adapter-email-helpdesk',
    outboundEnv: 'EMAIL_SEND_URL',
    manifest: {
      product: 'adapter-email-helpdesk',
      events: [messageEvent('org.example.helpdesk.message.received', 'support', 'A customer message arrived')],
      operations: [
        {
          name: 'email.reply',
          description: 'Send the approved reply to the customer',
          expires_after_hours: 48,
          params: textSchema(),
        },
      ],
    },
    normalizeInbound(payload) {
      if (!payload || payload.id === undefined || !payload.message) return null;
      const id = String(payload.id);
      const message = String(payload.message);
      const from = payload.from ? String(payload.from) : '';
      const subject = payload.subject ? String(payload.subject) : 'Customer message';
      return {
        event: {
          id: `helpdesk-${id}-${payload.version ?? 1}-received`,
          type: 'org.example.helpdesk.message.received',
          subject: `message/${id}`,
          data: {
            title: subject.slice(0, 240),
            text: message.slice(0, 4000),
            facts: {
              ...(from ? { from } : {}),
              ...(payload.plan ? { plan: String(payload.plan) } : {}),
            },
            version: String(payload.version ?? 1),
            ...(payload.url ? { url: String(payload.url) } : {}),
          },
        },
        context: payload.customer
          ? {
              summary: String(payload.customer.summary ?? '').slice(0, 1000),
              facts: Object.fromEntries(
                Object.entries(payload.customer.facts ?? {})
                  .slice(0, 20)
                  .map(([k, v]) => [k, String(v).slice(0, 500)]),
              ),
              recent: Array.isArray(payload.customer.recent)
                ? payload.customer.recent.slice(0, 10).map((item) =>
                    typeof item === 'string'
                      ? { title: item.slice(0, 200), text: '' }
                      : {
                          title: String(item?.title ?? '').slice(0, 200),
                          text: String(item?.text ?? '').slice(0, 500),
                        },
                  )
                : [],
              ttl_seconds: 86400,
            }
          : null,
      };
    },
    async executeOperation(decision, operation, env, fetchImpl = fetch) {
      if (operation.name !== 'email.reply')
        return { status: 'unsupported', detail: 'This adapter only sends email.reply.' };
      return postJson(fetchImpl, env.EMAIL_SEND_URL, {
        operationId: operation.id,
        record: decision.subject,
        text: operation.params.text,
      });
    },
  },

  'content-publishing': {
    product: 'adapter-content-publishing',
    outboundEnv: 'CONTENT_PUBLISH_URL',
    manifest: {
      product: 'adapter-content-publishing',
      events: [
        {
          type: 'org.example.content.weekly',
          department: 'content',
          description: 'Weekly post draft to publish after approval',
          trigger: 'schedule',
          record_type: 'post',
        },
      ],
      operations: [
        {
          name: 'post.publish',
          description: 'Publish the approved post',
          expires_after_hours: 72,
          params: textSchema(8000),
        },
      ],
    },
    normalizeInbound() {
      return null;
    },
    async executeOperation(decision, operation, env, fetchImpl = fetch) {
      if (operation.name !== 'post.publish')
        return { status: 'unsupported', detail: 'This adapter only publishes post.publish.' };
      return postJson(fetchImpl, env.CONTENT_PUBLISH_URL, {
        operationId: operation.id,
        record: decision.subject,
        text: operation.params.text,
      });
    },
  },

  crm: {
    product: 'adapter-crm',
    outboundEnv: 'CRM_WEBHOOK_URL',
    manifest: {
      product: 'adapter-crm',
      events: [messageEvent('org.example.crm.lead.created', 'sales', 'A new lead was added to the CRM')],
      operations: [
        {
          name: 'crm.note',
          description: 'Add the approved note or follow-up to the lead',
          expires_after_hours: 48,
          params: textSchema(),
        },
      ],
    },
    normalizeInbound(payload) {
      if (!payload || payload.id === undefined || !payload.lead) return null;
      const id = String(payload.id);
      const lead = payload.lead;
      return {
        event: {
          id: `crm-${id}-${payload.version ?? 1}-created`,
          type: 'org.example.crm.lead.created',
          subject: `lead/${id}`,
          data: {
            title: String(lead.name ?? 'New lead').slice(0, 240),
            text: String(lead.notes ?? lead.description ?? '').slice(0, 4000),
            facts: {
              ...(lead.company ? { company: String(lead.company) } : {}),
              ...(lead.email ? { email: String(lead.email) } : {}),
              ...(lead.stage ? { stage: String(lead.stage) } : {}),
            },
            version: String(payload.version ?? 1),
            ...(payload.url ? { url: String(payload.url) } : {}),
          },
        },
        context: null,
      };
    },
    async executeOperation(decision, operation, env, fetchImpl = fetch) {
      if (operation.name !== 'crm.note') return { status: 'unsupported', detail: 'This adapter only writes crm.note.' };
      return postJson(fetchImpl, env.CRM_WEBHOOK_URL, {
        operationId: operation.id,
        record: decision.subject,
        text: operation.params.text,
      });
    },
  },

  finance: {
    product: 'adapter-finance',
    outboundEnv: 'FINANCE_WEBHOOK_URL',
    manifest: {
      product: 'adapter-finance',
      events: [messageEvent('org.example.finance.invoice.due', 'finance', 'An invoice is ready or due')],
      operations: [
        {
          name: 'invoice.send',
          description: 'Send the approved invoice or reminder',
          expires_after_hours: 72,
          params: textSchema(),
        },
      ],
    },
    normalizeInbound(payload) {
      if (!payload || payload.id === undefined || !payload.invoice) return null;
      const id = String(payload.id);
      const invoice = payload.invoice;
      return {
        event: {
          id: `finance-${id}-${payload.version ?? 1}-due`,
          type: 'org.example.finance.invoice.due',
          subject: `invoice/${id}`,
          data: {
            title: `Invoice ${invoice.number ?? id}`.slice(0, 240),
            text: String(invoice.description ?? '').slice(0, 4000),
            facts: {
              ...(invoice.customer ? { customer: String(invoice.customer) } : {}),
              ...(invoice.amount ? { amount: String(invoice.amount) } : {}),
              ...(invoice.currency ? { currency: String(invoice.currency) } : {}),
              ...(invoice.due_date ? { due_date: String(invoice.due_date) } : {}),
            },
            version: String(payload.version ?? 1),
            ...(payload.url ? { url: String(payload.url) } : {}),
          },
        },
        context: null,
      };
    },
    async executeOperation(decision, operation, env, fetchImpl = fetch) {
      if (operation.name !== 'invoice.send')
        return { status: 'unsupported', detail: 'This adapter only sends invoice.send.' };
      return postJson(fetchImpl, env.FINANCE_WEBHOOK_URL, {
        operationId: operation.id,
        record: decision.subject,
        text: operation.params.text,
      });
    },
  },
};

export function getProfile(key) {
  const profile = PROFILES[key];
  if (!profile) throw new Error(`Unknown adapter profile: ${key}`);
  return profile;
}
