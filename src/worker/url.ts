// Public HTTPS address checks shared by provider calls, web research, and Connect lookups.
function parseIPv4(host: string): number[] | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return null;
  const octets = match.slice(1).map(Number);
  return octets.every((n) => n <= 255) ? octets : null;
}

function isPublicIPv4([a, b, c]: number[]): boolean {
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  if (a === 198 && b === 51 && c === 100) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  return true;
}

/** Expand an IPv6 literal into eight 16-bit groups, or null if it is not a valid literal. */
function parseIPv6(host: string): number[] | null {
  if (!host.includes(':')) return null;
  let text = host.toLowerCase();
  const zone = text.indexOf('%');
  if (zone >= 0) text = text.slice(0, zone);
  if (text.includes('.')) {
    const lastColon = text.lastIndexOf(':');
    const embedded = parseIPv4(text.slice(lastColon + 1));
    if (!embedded) return null;
    const high = ((embedded[0]! << 8) | embedded[1]!).toString(16);
    const low = ((embedded[2]! << 8) | embedded[3]!).toString(16);
    text = `${text.slice(0, lastColon)}:${high}:${low}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const parseParts = (part: string): number[] | null => {
    if (!part) return [];
    const pieces = part.split(':');
    const out: number[] = [];
    for (const piece of pieces) {
      if (!/^[0-9a-f]{1,4}$/.test(piece)) return null;
      out.push(parseInt(piece, 16));
    }
    return out;
  };
  const left = parseParts(halves[0] ?? '');
  const right = halves.length === 2 ? parseParts(halves[1] ?? '') : [];
  if (!left || !right) return null;
  const missing = 8 - left.length - right.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  return [...left, ...Array<number>(missing).fill(0), ...right];
}

function isPublicIPv6(groups: number[]): boolean {
  // Only global unicast (2000::/3) is allowed; excludes loopback, ULA, link-local, multicast,
  // IPv4-mapped/compatible forms and other reserved ranges.
  if ((groups[0]! & 0xe000) !== 0x2000) return false;
  if (groups[0] === 0x2001 && groups[1] === 0x0db8) return false; // documentation
  if (groups[0] === 0x2001 && groups[1] === 0x0002 && groups[2] === 0) return false; // benchmarking
  if (groups[0] === 0x2001 && (groups[1]! & 0xfff0) === 0x0010) return false; // ORCHID
  if (groups[0] === 0x2001 && (groups[1]! & 0xfff0) === 0x0020) return false; // ORCHIDv2
  if (groups[0] === 0x2001 && groups[1] === 0x0000 && groups[2] === 0x0000) return false; // Teredo
  return true;
}

/** Why the saved API key may not be sent to this address, or null if it may. */
export function providerUrlError(url: URL): string | null {
  if (url.protocol !== 'https:') return 'The provider base URL must use https.';
  if (url.username || url.password) return 'The provider base URL must not include a username or password.';
  const host = url.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');
  if (!host) return 'The provider base URL must include a host.';
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.lan') ||
    host.endsWith('.home.arpa') ||
    host.endsWith('.test') ||
    host.endsWith('.example') ||
    host.endsWith('.invalid') ||
    host.endsWith('.onion')
  )
    return 'The provider base URL must be a public address.';
  const ipv4 = parseIPv4(host);
  if (ipv4) return isPublicIPv4(ipv4) ? null : 'The provider base URL must be a public address.';
  if (host.includes(':')) {
    const ipv6 = parseIPv6(host);
    return ipv6 && isPublicIPv6(ipv6) ? null : 'The provider base URL must be a public address.';
  }
  // A public hostname has at least one dot. This also stops single-label internal names.
  if (!host.includes('.')) return 'The provider base URL must be a public address.';
  return null;
}
