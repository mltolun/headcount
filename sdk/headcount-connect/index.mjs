// A small, dependency-free client for the Headcount Connect contract.
// It registers a manifest, sends CloudEvents, saves subject context, polls decisions, reports results
// and erases subjects. See docs/connect-app.md for the full loop and sdk/headcount-connect/README.md for the API.

const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const retryDelay = (response, attempt) => {
  const seconds = Number(response.headers.get('retry-after'));
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds, 30) * 1000;
  return Math.min(500 * 2 ** (attempt - 1), 30_000);
};

export class HeadcountConnectError extends Error {
  constructor(message, { status = null, body = null, cause = null } = {}) {
    super(message);
    this.name = 'HeadcountConnectError';
    this.status = status;
    this.body = body;
    if (cause) this.cause = cause;
  }
}

export class HeadcountConnectClient {
  /**
   * @param {{ url: string, token: string, fetch?: typeof fetch, sleep?: (ms: number) => Promise<void>, maxAttempts?: number }} options
   */
  constructor({ url, token, fetch = globalThis.fetch, sleep: wait = sleep, maxAttempts = 3 }) {
    if (!url) throw new TypeError('Headcount URL is required.');
    if (!token) throw new TypeError('A connected tool token is required.');
    this.url = String(url).replace(/\/+$/, '');
    this.token = token;
    this.fetch = fetch;
    this.sleep = wait;
    this.maxAttempts = maxAttempts;
  }

  async request(path, { method = 'GET', body, contentType = 'application/json' } = {}) {
    const headers = {
      authorization: `Bearer ${this.token}`,
      accept: 'application/json',
      ...(body === undefined ? {} : { 'content-type': contentType }),
    };
    for (let attempt = 1; ; attempt++) {
      let response;
      try {
        response = await this.fetch(`${this.url}${path}`, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      } catch (error) {
        if (attempt >= this.maxAttempts) {
          throw new HeadcountConnectError(`Could not reach Headcount: ${error?.message ?? error}`, { cause: error });
        }
        await this.sleep(retryDelay({ headers: new Headers() }, attempt));
        continue;
      }
      const text = await response.text();
      let data = {};
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = {};
        }
      }
      if (response.ok) return data;
      if (attempt < this.maxAttempts && RETRYABLE.has(response.status)) {
        await this.sleep(retryDelay(response, attempt));
        continue;
      }
      throw new HeadcountConnectError(data.error || `Headcount returned ${response.status}.`, {
        status: response.status,
        body: data,
      });
    }
  }

  /**
   * Declare what the product sends and can do. Operations start switched off until the owner enables them.
   * @param {{ product: string, events: unknown[], operations: unknown[] }} manifest
   */
  async putManifest(manifest) {
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
      throw new TypeError('putManifest needs a manifest object.');
    }
    return this.request('/api/connect/v1/manifest', { method: 'PUT', body: manifest });
  }

  /**
   * Send one CloudEvent. Reuse the same `id` when retrying the same record.
   * @param {{ id: string, source: string, type: string, subject: string, data: Record<string, unknown>, time?: string }} event
   */
  async sendEvent(event) {
    for (const key of ['id', 'source', 'type', 'subject', 'data']) {
      if (!event?.[key]) throw new TypeError(`The event needs ${key}.`);
    }
    return this.request('/api/connect/v1/events', {
      method: 'POST',
      contentType: 'application/cloudevents+json',
      body: { specversion: '1.0', ...event },
    });
  }

  /**
   * Save a bounded snapshot of facts and recent items for one subject. Headcount redacts personal data,
   * applies the TTL, and erases it with deleteSubject.
   * @param {string} type the subject type, such as `message`
   * @param {string | number} id the record id within that type
   * @param {{ summary?: string, facts?: Record<string, string | number | boolean>, recent?: (string | { title: string, text?: string })[], ttl_seconds?: number }} snapshot
   */
  async putContext(type, id, snapshot) {
    if (!type || id === undefined || id === null || id === '') {
      throw new TypeError('putContext needs a subject type and id.');
    }
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
      throw new TypeError('putContext needs a snapshot object.');
    }
    return this.request(
      `/api/connect/v1/subjects/${encodeURIComponent(String(type))}/${encodeURIComponent(String(id))}/context`,
      { method: 'PUT', body: snapshot },
    );
  }

  /** Decisions that the product has not finished reporting on, oldest first. */
  async decisions() {
    const data = await this.request('/api/connect/v1/decisions');
    return data.decisions ?? [];
  }

  /**
   * Report what happened to one operation. Use the operation id as your own idempotency key.
   * @param {string} operationId
   * @param {{ status: 'done' | 'failed' | 'stale' | 'expired' | 'unsupported', retryable?: boolean, detail?: string, url?: string }} result
   */
  async reportResult(operationId, result) {
    return this.request('/api/connect/v1/results', {
      method: 'POST',
      body: { operation_id: operationId, ...result },
    });
  }

  /**
   * Erase one subject and its related records in Headcount. Use this when the product deletes the record.
   * @param {string} type the subject type, such as `message`
   * @param {string | number} id the record id within that type
   */
  async deleteSubject(type, id) {
    if (!type || id === undefined || id === null || id === '') {
      throw new TypeError('deleteSubject needs a subject type and id.');
    }
    return this.request(
      `/api/connect/v1/subjects/${encodeURIComponent(String(type))}/${encodeURIComponent(String(id))}`,
      { method: 'DELETE' },
    );
  }

  /**
   * Poll once and report every open decision.
   * `onOperation(decision, operation)` must apply the operation idempotently and return a result.
   * `onNoAction(decision)` sees rejections and failed/cancelled events; returning normally acknowledges them.
   * If `onOperation` throws, the operation is reported as a retryable failure.
   */
  async processDecisions({ onOperation, onNoAction } = {}) {
    const decisions = await this.decisions();
    let operations = 0;
    for (const decision of decisions) {
      for (const operation of decision.operations ?? []) {
        if (operation.name === 'none') {
          await onNoAction?.(decision);
          await this.reportResult(operation.id, {
            status: 'done',
            detail: `Recorded ${decision.decision}: no action to carry out.`,
          });
          operations++;
          continue;
        }
        if (typeof onOperation !== 'function') {
          throw new TypeError('processDecisions needs onOperation to apply proposed operations.');
        }
        let result;
        try {
          result = await onOperation(decision, operation);
          if (!result || typeof result.status !== 'string') {
            throw new Error('onOperation must return a result such as { status: "done" }.');
          }
        } catch (error) {
          result = {
            status: 'failed',
            retryable: true,
            detail: String(error?.message ?? error).slice(0, 300),
          };
        }
        await this.reportResult(operation.id, result);
        operations++;
      }
    }
    return { decisions: decisions.length, operations };
  }
}
