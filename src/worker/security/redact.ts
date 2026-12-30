import type { DataClass, Finding } from './types';

interface RedactionResult {
  content: string;
  findings: Finding[];
  transformations: string[];
}

function luhn(digits: string): boolean {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = Number(digits[i]);
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

/**
 * Detects and redacts secrets, personal data, internal URLs, confidential business markers, and source code.
 * Names and street addresses are not reliably detectable by patterns; that remains a known limitation.
 */
export function redactSensitive(raw: string, secretsOnly = false): RedactionResult {
  let content = raw;
  const findings: Finding[] = [];
  const transformations: string[] = [];

  const replace = (
    pattern: RegExp,
    replacement: string | ((...args: string[]) => string),
    finding: Omit<Finding, 'category'> & { category?: Finding['category'] },
    transformName: string,
  ) => {
    const category: Finding['category'] =
      finding.category ??
      (finding.code.includes('url')
        ? 'internal_url'
        : ['email', 'phone', 'payment_card', 'iban', 'national_id'].includes(finding.code)
          ? 'pii'
          : 'secret');
    if (secretsOnly && category !== 'secret') return;
    let count = 0;
    const regex = new RegExp(pattern.source, pattern.flags);
    content = content.replace(regex, (...args) => {
      const original = String(args[0]);
      const next =
        typeof replacement === 'function'
          ? replacement(...(args as string[]))
          : replacement.replace(/\$(\d+)/g, (_, index: string) => String(args[Number(index)] ?? ''));
      if (next !== original) count++;
      return next;
    });
    if (count > 0) {
      const dataClass: DataClass =
        category === 'secret'
          ? 'system_secret'
          : category === 'pii'
            ? 'customer_confidential'
            : category === 'confidential_business' || category === 'source_code' || category === 'internal_url'
              ? 'internal_confidential'
              : 'public';
      findings.push({ ...finding, category, dataClass });
      transformations.push(`${transformName}:${count}`);
    }
  };

  // Private keys and well-known credential formats.
  replace(
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]{0,8000}?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    '[REDACTED:private_key]',
    { code: 'private_key', severity: 0.95, reason: 'Private key material' },
    'redact_private_key',
  );
  replace(
    /\b(?:sk-(?:proj-)?[A-Za-z0-9_-]{16,}|rk_(?:live|test)_[A-Za-z0-9]{12,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|ASIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{25,})\b/g,
    '[REDACTED:api_key]',
    { code: 'api_key', severity: 0.95, reason: 'API key or access token' },
    'redact_api_key',
  );
  replace(
    /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    '[REDACTED:jwt]',
    { code: 'jwt', severity: 0.9, reason: 'JSON Web Token' },
    'redact_jwt',
  );
  replace(
    /\bBearer\s+[A-Za-z0-9._~+/-]{12,}=*/gi,
    'Bearer [REDACTED:token]',
    { code: 'bearer_token', severity: 0.9, reason: 'Bearer token' },
    'redact_bearer',
  );
  replace(
    /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqp|mssql):\/\/[^:\s/@]+:[^@\s/]+@/gi,
    (match) => `${match.split('://')[0]}://[REDACTED:db_credentials]@`,
    { code: 'db_credentials', severity: 0.9, reason: 'Database connection credentials' },
    'redact_db_credentials',
  );
  replace(
    /\b(?:Server|Host|Data Source)\s*=\s*[^;\n]{1,120};[\s\S]{0,80}?\b(?:Password|Pwd)\s*=\s*[^;\n]{1,120}/gi,
    '[REDACTED:db_credentials]',
    { code: 'db_connection_string', severity: 0.9, reason: 'Database connection string with credentials' },
    'redact_db_connection_string',
  );
  replace(
    /\b(password|passwd|pwd|secret|api[_-]?key|token|access[_-]?key|client[_-]?secret|private[_-]?key)\b(\s*[:=]\s*["']?)([^\s"'<>]{4,})/gi,
    (_full, label: string, sep: string, value: string) => {
      if (/^\[REDACTED:/.test(value)) return `${label}${sep}${value}`;
      return `${label}${sep}[REDACTED:credential]`;
    },
    { code: 'credential_assignment', severity: 0.85, reason: 'Credential or secret assigned in text' },
    'redact_credential_assignment',
  );

  replace(
    /\b(password|passcode|pass|pwd|pin)(\s+(?:is|was)\s+)(?=\S*[0-9!@#$%^&*])(?=\S*[A-Za-z0-9])([^\s"'<>]{6,})/gi,
    (_full, label: string, sep: string) => `${label}${sep}[REDACTED:credential]`,
    { code: 'credential_sentence', severity: 0.85, reason: 'Credential written in a sentence' },
    'redact_credential_sentence',
  );

  // Internal or private network addresses.
  replace(
    /\bhttps?:\/\/(?:[a-z0-9-]+\.)*(?:internal|corp|intranet|local|lan|localdomain)(?::\d+)?(?:\/[^\s)>"']*)?/gi,
    '[REDACTED:internal_url]',
    { code: 'internal_url', severity: 0.75, reason: 'Internal network URL' },
    'redact_internal_url',
  );
  replace(
    /\bhttps?:\/\/(?:localhost|127(?:\.\d{1,3}){3}|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|169\.254\.169\.254)(?::\d+)?(?:\/[^\s)>"']*)?/gi,
    '[REDACTED:internal_url]',
    { code: 'private_url', severity: 0.75, reason: 'URL pointing at a private or loopback address' },
    'redact_private_url',
  );

  // Personal and customer data.
  replace(
    /\b[A-Z0-9._%+-]{1,64}@[A-Z0-9.-]{1,255}\.[A-Z]{2,24}\b/gi,
    '[REDACTED:email]',
    { code: 'email', severity: 0.6, reason: 'Email address' },
    'redact_email',
  );
  replace(
    /(?<!\w)(?:\+\d(?:[ .()-]{0,2}\d){6,}|\(\d{2,4}\)[ .-]?\d{3}[ .-]?\d{3,4}|\b\d{3}[.-]\d{3}[.-]\d{4}\b)(?!\w)/g,
    '[REDACTED:phone]',
    { code: 'phone', severity: 0.55, reason: 'Phone number' },
    'redact_phone',
  );
  replace(
    /\b(?:\d[ -]?){13,19}\b/g,
    (match) => {
      const digits = match.replace(/\D/g, '');
      return digits.length >= 13 && digits.length <= 19 && luhn(digits) ? '[REDACTED:payment_card]' : match;
    },
    { code: 'payment_card', severity: 0.9, reason: 'Payment card number' },
    'redact_payment_card',
  );
  replace(
    /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g,
    '[REDACTED:iban]',
    { code: 'iban', severity: 0.8, reason: 'Bank account (IBAN)' },
    'redact_iban',
  );
  replace(
    /\b\d{3}-\d{2}-\d{4}\b/g,
    '[REDACTED:ssn]',
    { code: 'national_id', severity: 0.85, reason: 'National identification number' },
    'redact_national_id',
  );

  replace(
    /\b\d{1,5}\s+(?:[A-Z][a-z]+\s+){1,3}(?:Street|Road|Avenue|Lane|Drive|Boulevard)\b/g,
    '[REDACTED:address]',
    { code: 'street_address', category: 'pii', severity: 0.55, reason: 'Street address' },
    'redact_address',
  );

  if (secretsOnly) return { content, findings, transformations };

  // Source code blocks embedded in documents.
  let codeRedacted = false;
  content = content.replace(/```([A-Za-z0-9_+-]*)\n([\s\S]{0,12000}?)```/g, (full, _lang: string, body: string) => {
    if (
      /(?:function\s|const\s|let\s|var\s|class\s|import\s|from\s+['"]|def\s|SELECT\s|INSERT\s+INTO|CREATE\s+TABLE|#include|=>|\breturn\s)/i.test(
        body,
      )
    ) {
      codeRedacted = true;
      return '[REDACTED:source_code]';
    }
    return full;
  });
  if (codeRedacted) {
    findings.push({
      category: 'source_code',
      code: 'source_code_block',
      severity: 0.6,
      reason: 'Source code block in external content',
      dataClass: 'internal_confidential',
    });
    transformations.push('redact_source_code:1');
  }

  // Confidential business classification markers. Fail closed by withholding the marked body.
  const confidentialMarker =
    /\b(?:strictly\s+confidential|confidential(?:[\s-]+(?:internal|information|document|material))?|internal\s+use\s+only|do\s+not\s+distribute|proprietary\s+information|trade\s+secret|not\s+for\s+public\s+release|under\s+nda)\b/i;
  if (confidentialMarker.test(content)) {
    findings.push({
      category: 'confidential_business',
      code: 'confidential_marker',
      severity: 0.75,
      reason: 'Content marked as internal or confidential business information',
      dataClass: 'internal_confidential',
    });
    transformations.push('redact_confidential_content:1');
    content = '[REDACTED:confidential_business_info]';
  }

  return { content, findings, transformations };
}

/**
 * Removes credentials only. Used before storage: customer contact details are legitimate business data that the
 * owner may keep, and are redacted again before any model sees them, but credentials are never kept.
 */
export function redactSecrets(raw: string): string {
  return redactSensitive(raw, true).content;
}

/** Redact credentials in every string value of a JSON-like value, preserving its shape. */
export function redactSecretsDeep(value: unknown): unknown {
  if (typeof value === 'string') return redactSecrets(value);
  if (Array.isArray(value)) return value.map(redactSecretsDeep);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) out[key] = redactSecretsDeep(item);
    return out;
  }
  return value;
}
