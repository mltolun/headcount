import { PermanentError } from './lib';
import { providerUrlError } from './url';

/**
 * Fetch a public HTTPS URL with redirects disabled. Used by read-only web research and Connect lookups;
 * credentials are never attached here, and private or single-label hosts are refused.
 */
export async function fetchPublicUrl(target: URL, init: RequestInit = {}): Promise<Response> {
  const refused = providerUrlError(target);
  if (refused) throw new PermanentError(refused.replace('provider base URL', 'web address'));
  return fetch(target.toString(), {
    method: 'GET',
    redirect: 'manual',
    ...init,
    headers: { ...(init.headers ?? {}) },
  });
}
