// The scoped contact-form connector. It accepts a signed contact-form submission, keeps only the fields
// Headcount needs, and forwards a CloudEvent. It never reads or accepts a customer database credential.
export const CONTACT_EVENT_TYPE = 'org.example.contact.received';
export const CONTACT_SOURCE = 'urn:product:contact-form';
export const CONTACT_SUBJECT_TYPE = 'contact_message';
export const CONTACT_MAX_MESSAGE_CHARS = 4000;
export const CONTACT_MAX_EVENT_BYTES = 16_000;

/** Manifest for this connector. Re-register it after changing a type, description, or expiry. */
export const CONTACT_MANIFEST = {
  product: 'contact-form',
  events: [
    {
      type: CONTACT_EVENT_TYPE,
      department: 'support',
      description: 'A visitor sent the contact form',
      kind: 'ticket.created',
    },
  ],
  operations: [
    {
      name: 'email.reply',
      description: 'Email the approved reply to the visitor',
      // Keep this under 24 hours so a provider idempotency key cannot expire before the decision does.
      expires_after_hours: 12,
      params: {
        type: 'object',
        required: ['text'],
        additionalProperties: false,
        properties: {
          text: { type: 'string', minLength: 1, maxLength: CONTACT_MAX_MESSAGE_CHARS },
        },
      },
    },
  ],
};

/** Categories this template forwards. Privacy requests are never sent to Headcount. */
export const CONTACT_CATEGORIES = new Set(['admision', 'correccion', 'reclamo', 'colaboracion', 'otro']);
const PRIVACY_CATEGORIES = new Set(['privacidad', 'privacy']);

export class ContactInputError extends Error {
  constructor(code, message, status = 422) {
    super(message);
    this.name = 'ContactInputError';
    this.code = code;
    this.status = status;
  }
}

const encoder = new TextEncoder();

function cleanText(value, field, max) {
  if (typeof value !== 'string') throw new ContactInputError('invalid_' + field, field + ' must be text.');
  const text = value.trim();
  if (!text) throw new ContactInputError('missing_' + field, field + ' is required.');
  if (text.length > max) {
    throw new ContactInputError(
      field + '_too_long',
      field + ' must be at most ' + max + ' characters. Send over-length messages to manual handling.',
    );
  }
  return text;
}

/**
 * Build the CloudEvent for one contact-form submission. Returns null for a privacy request.
 * Only `id`, `subject`, `message`, `category`, `language`, `version`, and optional `url` are read.
 * Names, emails, phone numbers, IP addresses, and every other field are ignored.
 */
export function toContactEvent(input, { source = CONTACT_SOURCE, type = CONTACT_EVENT_TYPE } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ContactInputError('invalid_body', 'The contact form body must be an object.');
  }
  const rawCategory = typeof input.category === 'string' ? input.category.trim().toLowerCase() : 'otro';
  if (PRIVACY_CATEGORIES.has(rawCategory)) return null;
  if (!CONTACT_CATEGORIES.has(rawCategory)) {
    throw new ContactInputError('invalid_category', 'category must be one of: ' + [...CONTACT_CATEGORIES].join(', '));
  }

  if (typeof input.id !== 'string' && typeof input.id !== 'number') {
    throw new ContactInputError('invalid_id', 'id must be a string or number.');
  }
  const id = String(input.id).trim();
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(id)) {
    throw new ContactInputError(
      'invalid_id',
      'id must be 1-80 characters of letters, numbers, dot, underscore, or dash.',
    );
  }

  const subject = cleanText(input.subject, 'subject', 240);
  const message = cleanText(input.message, 'message', CONTACT_MAX_MESSAGE_CHARS);
  const version =
    input.version === undefined || input.version === null || input.version === '' ? '1' : String(input.version).trim();
  if (!/^[A-Za-z0-9._:-]{1,40}$/.test(version)) {
    throw new ContactInputError(
      'invalid_version',
      'version must be 1-40 letters, numbers, dot, colon, underscore, or dash.',
    );
  }

  const rawLanguage = typeof input.language === 'string' ? input.language.trim().toLowerCase() : '';
  const language = /^[a-z]{2}(?:-[a-z]{2})?$/.test(rawLanguage) ? rawLanguage : 'es';

  let url;
  if (input.url !== undefined && input.url !== null && input.url !== '') {
    const candidate = String(input.url).trim();
    if (!candidate.startsWith('https://') || candidate.length > 500) {
      throw new ContactInputError('invalid_url', 'url must be an https address of at most 500 characters.');
    }
    url = candidate;
  }

  const eventId = 'contact-' + id + '-v' + version + '-received';
  if (eventId.length > 200) throw new ContactInputError('invalid_id', 'id and version are too long together.');
  const event = {
    id: eventId,
    source,
    type,
    subject: CONTACT_SUBJECT_TYPE + '/' + id,
    data: {
      title: subject,
      text: message,
      facts: { category: rawCategory },
      language,
      version,
      ...(url ? { url } : {}),
    },
  };
  if (encoder.encode(JSON.stringify({ specversion: '1.0', ...event })).length > CONTACT_MAX_EVENT_BYTES) {
    throw new ContactInputError('event_too_large', 'The event is larger than Headcount accepts. Use manual handling.');
  }
  return event;
}

function toHex(buffer) {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  return toHex(await crypto.subtle.sign('HMAC', key, encoder.encode(message)));
}

function sameText(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Sign `${timestamp}.${body}` for the connector's inbound form webhook or its reply webhook. */
export async function signContactPayload(secret, body, timestamp = Math.floor(Date.now() / 1000)) {
  const ts = String(timestamp);
  return { timestamp: ts, signature: 'sha256=' + (await hmacHex(secret, ts + '.' + body)) };
}

/** Check a webhook request signed with signContactPayload. Rejects requests older than five minutes by default. */
export async function verifyContactSignature(
  secret,
  { timestamp, signature, body, now = Date.now(), toleranceMs = 5 * 60 * 1000 },
) {
  if (!secret || typeof body !== 'string' || !/^\d+$/.test(String(timestamp ?? ''))) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(now - ts * 1000) > toleranceMs) return false;
  if (!/^sha256=[0-9a-f]{64}$/.test(String(signature ?? ''))) return false;
  const expected = 'sha256=' + (await hmacHex(secret, timestamp + '.' + body));
  return sameText(expected, signature);
}

/**
 * Hand an approved email.reply to the customer's own reply endpoint. That endpoint is responsible for
 * looking up the contact record, confirming its version and category, and sending the email with
 * operation_id as its idempotency key.
 */
export function createReplyHandler({
  url,
  secret,
  fetch: fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  timeoutMs = 15_000,
} = {}) {
  if (!url || !secret) throw new TypeError('The reply handler needs a reply webhook URL and secret.');
  return async function onOperation(decision, operation) {
    if (decision?.decision !== 'approved') {
      return { status: 'unsupported', detail: 'Only approved decisions can be carried out.' };
    }
    if (operation?.name !== 'email.reply') {
      return { status: 'unsupported', detail: 'This connector only carries out email.reply.' };
    }
    const params = operation.params;
    if (
      !params ||
      typeof params !== 'object' ||
      Array.isArray(params) ||
      Object.keys(params).length !== 1 ||
      typeof params.text !== 'string' ||
      !params.text.trim() ||
      params.text.length > CONTACT_MAX_MESSAGE_CHARS
    ) {
      return { status: 'failed', retryable: false, detail: 'email.reply has invalid parameters.' };
    }
    const expiresAt = Date.parse(decision.expires_at ?? '');
    if (!Number.isFinite(expiresAt) || expiresAt <= now()) {
      return { status: 'expired', detail: 'The approved reply expired before delivery.' };
    }
    const match = /^contact_message\/([A-Za-z0-9._-]{1,80})$/.exec(decision.subject ?? '');
    if (!match) return { status: 'unsupported', detail: 'The decision is not about a contact message.' };
    const version = typeof decision.version === 'string' ? decision.version.trim() : '';
    if (!version || version.length > 40) {
      return { status: 'stale', detail: 'The decision has no usable record version.' };
    }

    const body = JSON.stringify({ operation_id: operation.id, subject: decision.subject, version, text: params.text });
    const timestamp = String(Math.floor(now() / 1000));
    const signature = 'sha256=' + (await hmacHex(secret, timestamp + '.' + body));
    let response;
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-contact-timestamp': timestamp,
          'x-contact-signature': signature,
        },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new Error('The reply webhook could not be reached: ' + (error?.message ?? error), { cause: error });
    }
    if (response.ok) {
      let resultUrl;
      try {
        const data = await response.json();
        if (typeof data?.url === 'string' && data.url.startsWith('https://') && data.url.length <= 500) {
          resultUrl = data.url;
        }
      } catch {
        // An empty or non-JSON success response is fine.
      }
      return { status: 'done', detail: 'Reply delivered.', ...(resultUrl ? { url: resultUrl } : {}) };
    }
    if (response.status === 409 || response.status === 404) {
      return { status: 'stale', detail: 'The contact record changed or was removed before delivery.' };
    }
    if (response.status === 410) {
      return { status: 'expired', detail: 'The contact record or approval is no longer available.' };
    }
    if (response.status === 429 || response.status >= 500) {
      throw new Error('The reply webhook is unavailable (' + response.status + ').');
    }
    return {
      status: 'failed',
      retryable: false,
      detail: 'The reply webhook rejected the request (' + response.status + ').',
    };
  };
}
