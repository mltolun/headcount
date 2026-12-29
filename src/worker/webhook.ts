const WEBHOOK_TIMEOUT_MS = 10_000;

/** Shared outbound webhook request rules: JSON, no redirects, bounded timeout. */
export function postWebhook(
  url: string,
  body: string,
  headers: Record<string, string> = {},
  timeoutMs = WEBHOOK_TIMEOUT_MS,
): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body,
    // Never forward data to an address changed by a redirect.
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
  });
}
