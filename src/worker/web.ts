import type { WebFetchResult, WebSearchResult } from '@shared/types';
import { PermanentError } from './lib';
import { fetchPublicUrl } from './outbound';
import type { Env } from './types';

const MAX_QUERY_CHARS = 240;
const MAX_RESULTS = 5;
const MAX_FETCH_CHARS = 200_000;
const MAX_TEXT_CHARS = 8000;
const MAX_REDIRECTS = 3;

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
};

function decodeEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    })
    .replace(/&([a-z]+);/gi, (match, name: string) => ENTITIES[name.toLowerCase()] ?? match);
}

/** Turn a fetched page into readable text. Scripts, styles, and form controls never become model context. */
export function htmlToText(html: string): { title: string; text: string } {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = decodeEntities((titleMatch?.[1] ?? '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
  const text = decodeEntities(
    html
      .replace(/<head[\s\S]*?<\/head>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<\/(p|div|section|article|header|footer|li|tr|h[1-6]|br)>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t\r\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { title, text };
}

function decodeDuckDuckGoHref(raw: string): string | null {
  try {
    const href = decodeEntities(raw);
    const url = new URL(href, 'https://duckduckgo.com');
    const target = url.searchParams.get('uddg');
    if (target) return target;
    return url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Parse the no-JavaScript DuckDuckGo result page used when no search key is configured. */
export function parseDuckDuckGoResults(html: string, limit = MAX_RESULTS): WebSearchResult[] {
  const links = [...html.matchAll(/<a\b[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
  const snippets = [...html.matchAll(/<a\b[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/gi)].map(
    (match) =>
      decodeEntities(match[1]!.replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim(),
  );
  const out: WebSearchResult[] = [];
  for (const [index, match] of links.entries()) {
    const url = decodeDuckDuckGoHref(match[1]!);
    if (!url || !url.startsWith('https://')) continue;
    const title = decodeEntities(match[2]!.replace(/<[^>]+>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim();
    if (!title) continue;
    out.push({ title: title.slice(0, 200), url, snippet: (snippets[index] ?? '').slice(0, 400) });
    if (out.length >= limit) break;
  }
  return out;
}

async function searchWithTavily(env: Env, query: string, limit: number): Promise<WebSearchResult[]> {
  const res = await fetch('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ api_key: env.TAVILY_API_KEY, query, max_results: limit, search_depth: 'basic' }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Tavily search failed (${res.status}).`);
  const data = (await res.json()) as { results?: { title?: string; url?: string; content?: string }[] };
  return (data.results ?? [])
    .filter((r) => typeof r.url === 'string' && r.url.startsWith('https://'))
    .slice(0, limit)
    .map((r) => ({
      title: String(r.title ?? '').slice(0, 200) || r.url!,
      url: r.url!,
      snippet: String(r.content ?? '').slice(0, 400),
    }));
}

async function searchWithBrave(env: Env, query: string, limit: number): Promise<WebSearchResult[]> {
  const endpoint = new URL('https://api.search.brave.com/res/v1/web/search');
  endpoint.searchParams.set('q', query);
  endpoint.searchParams.set('count', String(limit));
  const res = await fetch(endpoint.toString(), {
    headers: { accept: 'application/json', 'x-subscription-token': env.BRAVE_SEARCH_API_KEY ?? '' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Brave search failed (${res.status}).`);
  const data = (await res.json()) as {
    web?: { results?: { title?: string; url?: string; description?: string }[] };
  };
  return (data.web?.results ?? [])
    .filter((r) => typeof r.url === 'string' && r.url.startsWith('https://'))
    .slice(0, limit)
    .map((r) => ({
      title: String(r.title ?? '').slice(0, 200) || r.url!,
      url: r.url!,
      snippet: String(r.description ?? '').slice(0, 400),
    }));
}

/** Read-only web search. Uses Tavily or Brave when configured, otherwise DuckDuckGo's HTML results. */
export async function webSearch(env: Env, query: string, limit = MAX_RESULTS): Promise<WebSearchResult[]> {
  const q = query.trim().slice(0, MAX_QUERY_CHARS);
  if (!q) throw new PermanentError('A web search needs a query.');
  const max = Math.max(1, Math.min(limit, MAX_RESULTS));
  if (env.TAVILY_API_KEY) return searchWithTavily(env, q, max);
  if (env.BRAVE_SEARCH_API_KEY) return searchWithBrave(env, q, max);
  const res = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`, {
    headers: {
      'user-agent': 'Mozilla/5.0 (compatible; HeadcountResearch/1.0; +https://github.com/mltolun/headcount)',
      accept: 'text/html',
    },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`DuckDuckGo search failed (${res.status}).`);
  return parseDuckDuckGoResults(await res.text(), max);
}

/** Read one public HTTPS page and return bounded, readable text. No cookies, forms, or private addresses. */
export async function webFetch(rawUrl: string): Promise<WebFetchResult> {
  let current = rawUrl.trim();
  if (!current || current.length > 1000) throw new PermanentError('A web fetch needs one URL.');
  for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect++) {
    let url: URL;
    try {
      url = new URL(current);
    } catch {
      throw new PermanentError('That web address is not a valid URL.');
    }
    const res = await fetchPublicUrl(url, {
      headers: {
        'user-agent': 'Mozilla/5.0 (compatible; HeadcountResearch/1.0; +https://github.com/mltolun/headcount)',
        accept: 'text/html, text/plain, application/json;q=0.9',
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location || redirect === MAX_REDIRECTS) throw new PermanentError('The web page redirected too many times.');
      current = new URL(location, url).toString();
      continue;
    }
    if (!res.ok) throw new Error(`The web page returned ${res.status}.`);
    const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    if (!['text/html', 'application/xhtml+xml', 'text/plain', 'application/json'].includes(type))
      throw new PermanentError('That address is not a readable text or HTML page.');
    const length = Number(res.headers.get('content-length') ?? 0);
    if (length > MAX_FETCH_CHARS * 2) throw new PermanentError('That page is too large to read.');
    const raw = (await res.text()).slice(0, MAX_FETCH_CHARS);
    if (type === 'text/plain' || type === 'application/json') {
      return { url: url.toString(), title: url.hostname, text: raw.slice(0, MAX_TEXT_CHARS).trim() };
    }
    const { title, text } = htmlToText(raw);
    return { url: url.toString(), title: title || url.hostname, text: text.slice(0, MAX_TEXT_CHARS) };
  }
  throw new PermanentError('The web page redirected too many times.');
}
