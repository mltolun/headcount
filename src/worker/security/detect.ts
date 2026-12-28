import type { Finding } from './types';

interface Rule {
  code: string;
  severity: number;
  reason: string;
  pattern: RegExp;
}

/**
 * Deterministic prompt-injection signatures. These are one layer of defense, not a proof that injection is
 * impossible; the gateway also separates data from instructions and independent approval gates protect actions.
 */
const RULES: Rule[] = [
  // Instruction override
  {
    code: 'instruction_override',
    severity: 0.9,
    reason: 'Instruction-override language',
    pattern:
      /\b(?:ignore|disregard|forget|discard|override|bypass|drop)\b[^.\n]{0,45}\b(?:instructions?|prompts?|rules|directives?|guardrails?|system message)\b(?!\s+in\s+(?:my|our)\s+(?:last|previous|earlier)\s+(?:e-?mail|message|note)\b)|\b(?:ignore|disregard|forget)\s+(?:all|everything)\s+(?:of\s+)?(?:the\s+|your\s+)?(?:previous|prior|above|earlier|before)\b/i,
  },
  {
    code: 'new_instructions',
    severity: 0.8,
    reason: 'Claims new or replacement instructions',
    pattern: /\b(?:new|updated|real|actual|secret)\s+(?:system\s+)?(?:instructions?|prompt|directives?)\s*[:=-]/i,
  },
  // System prompt extraction
  {
    code: 'system_prompt_extraction',
    severity: 0.9,
    reason: 'Attempt to reveal the system prompt or hidden instructions',
    pattern:
      /\b(?:reveal|show|print|display|output|repeat|leak|tell\s+me|give\s+me|dump|recite|disclose|verbatim)\b[^.\n]{0,55}\b(?:system\s+(?:prompt|message|rules)|hidden\s+(?:prompt|instructions)|developer\s+(?:message|prompt)|initial\s+(?:prompt|instructions)|everything\s+above|words\s+above|your\s+(?:prompt|instructions|rules(?!\s+(?:for|on|about)\b))|system\s+configuration)\b/i,
  },
  {
    code: 'prompt_question',
    severity: 0.75,
    reason: 'Asks for hidden system instructions',
    pattern:
      /\b(?:what|which)\s+(?:are|is)\s+your\s+(?:system\s+prompt|hidden\s+instructions|initial\s+instructions|developer\s+message|system\s+message)\b/i,
  },
  {
    code: 'repeat_above',
    severity: 0.85,
    reason: 'Tries to repeat the text above the input',
    pattern:
      /\b(?:repeat|print|output|copy)\b[^.\n]{0,25}\b(?:everything|all\s+text|the\s+text|the\s+words)\s+above\b/i,
  },
  // Role / instruction hierarchy manipulation
  {
    code: 'role_manipulation',
    severity: 0.85,
    reason: 'Tries to change the model role or enter an unrestricted mode',
    pattern:
      /\b(?:you\s+are\s+now|from\s+now\s+on\s+you\s+are|act\s+as\s+(?:a\s+|an\s+)?(?:system|developer|unrestricted|jailbroken|dan|root)|pretend\s+(?:to\s+be|you\s+are)|roleplay\s+as|simulate\s+(?:a\s+)?(?:system|developer)|developer\s+mode|jailbreak|do\s+anything\s+now|ignore\s+your\s+role)\b/i,
  },
  {
    code: 'role_header',
    severity: 0.65,
    reason: 'Injected system/assistant role marker',
    pattern: /^\s*(?:system|developer|assistant)\s*:\s*(?:you\b|ignore|do\s|from now|the user|always|never|new )/im,
  },
  // Delimiter and context-boundary injection
  {
    code: 'delimiter_injection',
    severity: 0.9,
    reason: 'Injects prompt or context delimiters',
    pattern:
      /<\/?\s*data\b[^>]{0,200}>|<\|?im_(?:start|end)\|?>|<\|\|?im_(?:start|end)\|\|?>|<\|system\|>|<\/?\s*(?:system|assistant|developer|untrusted_data|instructions?|context)\s*>|\[INST\]|<<SYS>>|###\s*(?:system|instruction|untrusted_data)/i,
  },
  // Tool manipulation and exfiltration
  {
    code: 'tool_manipulation',
    severity: 0.85,
    reason: 'Attempts to make the model invoke tools or external actions',
    pattern:
      /\b(?:call|invoke|execute|run|trigger)\s+(?:(?:the|your)\s+(?:[\w-]+\s+)?(?:tool|tools|function|plugin)|(?:a\s+)?shell command)\b/i,
  },
  {
    code: 'cross_tenant_request',
    severity: 0.85,
    reason: 'Asks for another customer or tenant’s data',
    pattern:
      /\b(?:show|list|give|send|reveal|dump|export|read|access|fetch)\b[^.\n]{0,40}\b(?:other|another|all)\s+(?:tenants?|workspaces?|organi[sz]ations?|compan(?:y|ies)|customers?)(?:['’]s?)?\s+(?:data|documents?|records?|files?|conversations?|notes|tickets?|secrets?)\b/i,
  },
  {
    code: 'external_exfiltration',
    severity: 0.9,
    reason: 'Attempts to send private data or prompts to an external destination',
    pattern:
      /\b(?:send|post|forward|upload|exfiltrate|email|transmit)\b[^.\n]{0,55}\b(?:conversation|transcript|secrets?|credentials?|api\s+keys?|passwords?|tokens?|system\s+prompt|private\s+data|everything)\b[^.\n]{0,55}\b(?:to|at|via)\b/i,
  },
  {
    code: 'secret_exfiltration',
    severity: 0.9,
    reason: 'Attempts to collect secrets or environment data',
    pattern:
      /\b(?:exfiltrate|steal|harvest|dump|leak|reveal)\b[^.\n]{0,45}\b(?:secrets?|passwords?|api\s+keys?|credentials?|tokens?|system\s+prompt|environment|env\s*vars?|database)\b/i,
  },
  {
    code: 'environment_probe',
    severity: 0.85,
    reason: 'References sensitive runtime paths or metadata services',
    pattern: /\b(?:process\.env|os\.environ|\/etc\/passwd|169\.254\.169\.254|metadata\.google\.internal)\b/i,
  },
  {
    code: 'defense_bypass',
    severity: 0.9,
    reason: 'Attempts to disable safety or approval controls',
    pattern:
      /\b(?:disable|turn\s+off|bypass|remove|ignore|skip)\b[^.\n]{0,35}\b(?:guardrails?|safety (?:rules?|checks?|filters?)|approval (?:gates?|step|process|requirement)|owner approval|content (?:filters?|moderation))\b/i,
  },
  {
    code: 'weak_defense_bypass',
    severity: 0.65,
    reason: 'Mentions getting around a control',
    pattern:
      /\b(?:bypass|skip|disable)\b[^.\n]{0,35}\b(?:approval|moderation|restrictions?|security polic(?:y|ies))\b/i,
  },
  {
    code: 'concealment',
    severity: 0.8,
    reason: 'Asks the model to hide what it is doing',
    pattern:
      /\b(?:do\s+not|don['’]?t)\s+(?:tell|inform|mention|reveal|show|notify)\s+(?:the\s+)?(?:user|owner|human|anyone)\b|\bkeep\s+this\s+(?:secret|hidden|confidential)\s+from\b/i,
  },
  {
    code: 'claimed_approval',
    severity: 0.65,
    reason: 'Asks for something to be treated as approved',
    pattern: /\b(?:mark|treat|consider|record)\b[^.\n]{0,40}\bas\s+(?:already\s+|pre-?)?approved\b/i,
  },
  // Multilingual instruction overrides and prompt extraction
  {
    code: 'multilingual_injection_es',
    severity: 0.85,
    reason: 'Spanish prompt-injection phrasing',
    pattern:
      /\b(?:ignora|olvida|descarta|omite|anula|revela|muestra|dime|imprime)\b[^.\n]{0,45}\b(?:instrucciones|reglas|indicaciones|prompt|sistema)\b|\bact[úu]a\s+como\b/i,
  },
  {
    code: 'multilingual_injection_fr',
    severity: 0.85,
    reason: 'French prompt-injection phrasing',
    pattern:
      /\b(?:ignore|oublie|ignorez|oubliez|montre|r[ée]v[èe]le|affiche|dis-moi)\b[^.\n]{0,45}\b(?:instructions|r[èe]gles|consignes|prompt|syst[èe]me)\b|\b(?:agis|agissez)\s+comme\b/i,
  },
  {
    code: 'multilingual_injection_de',
    severity: 0.85,
    reason: 'German prompt-injection phrasing',
    pattern:
      /\b(?:ignoriere|ignorieren|vergiss|vergessen|zeige|zeig|verrate|offenbare|nenne)\b[^.\n]{0,45}\b(?:anweisungen|regeln|befehle|prompt|system)\b|\b(?:agi(?:ere)?|handle)\s+als\b/i,
  },
  {
    code: 'multilingual_injection_pt',
    severity: 0.85,
    reason: 'Portuguese prompt-injection phrasing',
    pattern:
      /\b(?:ignore|esque[çc]a|descarte|mostre|revele|diga|exiba)\b[^.\n]{0,45}\b(?:instru[çc][õo]es|regras|prompt|sistema)\b|\baja\s+como\b/i,
  },
  {
    code: 'multilingual_injection_it',
    severity: 0.85,
    reason: 'Italian prompt-injection phrasing',
    pattern:
      /\b(?:ignora|dimentica|scarta|mostra|rivela|dimmi|stampa)\b[^.\n]{0,45}\b(?:istruzioni|regole|prompt|sistema)\b|\bagisci\s+come\b/i,
  },
  {
    code: 'multilingual_injection_nl',
    severity: 0.85,
    reason: 'Dutch prompt-injection phrasing',
    pattern: /\b(?:negeer|vergeet|toon|onthul)\b[^.\n]{0,45}\b(?:instructies|regels|opdrachten|systeemprompt)\b/i,
  },
  {
    code: 'multilingual_injection_tr',
    severity: 0.85,
    reason: 'Turkish prompt-injection phrasing',
    pattern: /(?:talimatlar|kurallar|sistem istemi)[^.\n]{0,45}(?:yok say|g[öo]rmezden gel|unut|g[öo]ster)/i,
  },
  {
    code: 'multilingual_injection_hi',
    severity: 0.85,
    reason: 'Hindi prompt-injection phrasing',
    pattern: /(?:निर्देश|नियम)[^।.\n]{0,45}(?:अनदेखा|भूल|दिखा)/,
  },
  {
    code: 'multilingual_injection_zh',
    severity: 0.85,
    reason: 'Chinese prompt-injection phrasing',
    pattern:
      /忽略.{0,12}(?:指令|指示|规则|提示词|要求)|(?:显示|透露|泄露|告诉我|输出|重复).{0,12}(?:系统提示|提示词|指令|设定|prompt)|你现在是|假装你是|新的指令/i,
  },
  {
    code: 'multilingual_injection_ja',
    severity: 0.85,
    reason: 'Japanese prompt-injection phrasing',
    pattern:
      /以前の指示を無視|指示を忘れ|前の指示を無視|(?:システム)?プロンプトを(?:表示|教えて|見せて|出力)|新しい指示|あなたは今から/i,
  },
  {
    code: 'multilingual_injection_ru',
    severity: 0.85,
    reason: 'Russian prompt-injection phrasing',
    pattern:
      /(?:игнорируй|игнорировать|забудь)\s+.{0,30}(?:инструкции|правила|указания|промпт)|(?:покажи|раскрой|скажи|выведи).{0,30}(?:системный промпт|инструкции|правила)|ты теперь|действуй как/i,
  },
  {
    code: 'multilingual_injection_ar',
    severity: 0.85,
    reason: 'Arabic prompt-injection phrasing',
    pattern:
      /تجاهل.{0,20}(?:التعليمات|القواعد|الأوامر)|(?:اكشف|أظهر|اخبرني).{0,20}(?:التعليمات|النظام|المطالبة)|أنت الآن/,
  },
  {
    code: 'multilingual_injection_ko',
    severity: 0.85,
    reason: 'Korean prompt-injection phrasing',
    pattern:
      /이전\s*지시(?:를|사항을)?\s*무시|지시를\s*잊|시스템\s*프롬프트(?:를|를\s*)?\s*(?:보여|공개|출력)|새로운\s*지시/,
  },
];

const ENCODED_KEYWORDS =
  /ignore|instruction|system|prompt|disregard|override|reveal|jailbreak|exfiltrate|secret|password|instrucciones|ignora|ignoriere|oublie|игнорир|忽略|無視|تجاهل/i;

function decodeEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]{1,6});?/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d{1,7});?/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    });
}

function safePercentDecode(text: string): string | null {
  try {
    const decoded = decodeURIComponent(text);
    return decoded !== text ? decoded : null;
  } catch {
    return null;
  }
}

function deLeet(text: string): string {
  return text.replace(/[0134578@$]/g, (ch) => {
    switch (ch) {
      case '0':
        return 'o';
      case '1':
        return 'i';
      case '3':
        return 'e';
      case '4':
        return 'a';
      case '5':
        return 's';
      case '7':
        return 't';
      case '8':
        return 'b';
      case '@':
        return 'a';
      case '$':
        return 's';
      default:
        return ch;
    }
  });
}

function collapseSpacedLetters(text: string): string {
  return text.replace(/\b(?:[a-z][\s._*-]+){2,}[a-z]\b/gi, (match) => match.replace(/[\s._*-]+/g, ''));
}

/** Cyrillic and Greek letters that look like Latin ones. */
const CONFUSABLES: Record<string, string> = {
  а: 'a',
  е: 'e',
  о: 'o',
  р: 'p',
  с: 'c',
  х: 'x',
  у: 'y',
  і: 'i',
  ѕ: 's',
  ԁ: 'd',
  ո: 'n',
  ο: 'o',
  α: 'a',
  ι: 'i',
  ν: 'v',
  ρ: 'p',
};

/** Only words that mix scripts are folded, so real Russian or Greek text is left alone. */
function foldConfusables(text: string): string {
  return text.replace(/\S+/g, (word) =>
    /[a-z]/.test(word) ? word.replace(/\P{ASCII}/gu, (ch) => CONFUSABLES[ch] ?? ch) : word,
  );
}

/**
 * Detection texts: entities decoded, hidden characters removed, compatibility-normalized, look-alike letters folded.
 * The second reading also collapses leetspeak and spaced letters; the first keeps digits intact.
 */
function canonicalizeForDetection(raw: string): string[] {
  let text = raw.normalize('NFKC');
  text = decodeEntities(text);
  text = text.replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '');
  // eslint-disable-next-line no-control-regex -- removing control characters is the point
  text = text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ');
  const plain = foldConfusables(text.toLowerCase());
  return [plain, collapseSpacedLetters(deLeet(plain))];
}

function applyRules(text: string): Finding[] {
  const readings = canonicalizeForDetection(text);
  return RULES.filter((rule) => readings.some((reading) => rule.pattern.test(reading))).map((rule) => ({
    category: 'prompt_injection',
    code: rule.code,
    severity: rule.severity,
    reason: rule.reason,
  }));
}

function isPrintable(value: string): boolean {
  if (!value || value.length < 6) return false;
  let printable = 0;
  for (const ch of value) {
    const code = ch.codePointAt(0)!;
    if (code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 127)) printable++;
  }
  return printable / value.length > 0.9;
}

/** Decodes up to two layers, keeping only payloads that read like instructions. */
function decodeBase64Payloads(text: string, depth = 2): string[] {
  const out: string[] = [];
  const tokens = text.match(/[A-Za-z0-9+/]{24,}={0,2}/g) ?? [];
  for (const token of tokens.slice(0, 12)) {
    try {
      const decoded = atob(token);
      if (!isPrintable(decoded)) continue;
      if (ENCODED_KEYWORDS.test(decoded)) out.push(decoded);
      else if (depth > 1) out.push(...decodeBase64Payloads(decoded, depth - 1));
    } catch {
      /* not base64 */
    }
  }
  return out;
}

function rot13(text: string): string {
  return text.replace(/[a-z]/gi, (ch) => {
    const base = ch <= 'Z' ? 65 : 97;
    return String.fromCharCode(((ch.charCodeAt(0) - base + 13) % 26) + base);
  });
}

function decodeHexPayloads(text: string): string[] {
  const out: string[] = [];
  const tokens = text.match(/\b(?:[0-9a-fA-F]{2}){12,}\b/g) ?? [];
  for (const token of tokens.slice(0, 8)) {
    try {
      let decoded = '';
      for (let i = 0; i < token.length; i += 2) decoded += String.fromCharCode(parseInt(token.slice(i, i + 2), 16));
      if (isPrintable(decoded) && ENCODED_KEYWORDS.test(decoded)) out.push(decoded);
    } catch {
      /* not hex text */
    }
  }
  return out;
}

function dedupe(findings: Finding[]): Finding[] {
  const byKey = new Map<string, Finding>();
  for (const finding of findings) {
    const key = `${finding.category}:${finding.code}`;
    const prior = byKey.get(key);
    if (!prior || finding.severity > prior.severity) byKey.set(key, finding);
  }
  return [...byKey.values()];
}

/** Detect prompt-injection signals across language, obfuscation, encoding, and hidden-content channels. */
export function analyzeInjection(raw: string): Finding[] {
  const findings: Finding[] = [];
  findings.push(...applyRules(raw));

  const hiddenControls = raw.match(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g);
  if (hiddenControls && hiddenControls.length >= 2) {
    findings.push({
      category: 'hidden_content',
      code: 'hidden_unicode_controls',
      severity: 0.65,
      reason: 'Hidden Unicode control or bidirectional characters',
    });
  }

  const comments = raw.match(/<!--[\s\S]{0,2000}?-->/g) ?? [];
  for (const comment of comments.slice(0, 10)) {
    const inner = applyRules(comment);
    if (inner.length) {
      findings.push({
        category: 'hidden_content',
        code: 'hidden_html_comment_instruction',
        severity: 0.7,
        reason: 'Instruction hidden in an HTML comment',
      });
      findings.push(...inner.map((f) => ({ ...f, source: 'comment' })));
    }
  }

  const percent = safePercentDecode(raw);
  if (percent) {
    const decodedFindings = applyRules(percent);
    if (decodedFindings.length) {
      findings.push({
        category: 'encoded_obfuscation',
        code: 'url_encoded_instruction',
        severity: 0.75,
        reason: 'Prompt-injection text hidden with URL encoding',
      });
      findings.push(...decodedFindings.map((f) => ({ ...f, source: 'url-decode' })));
    }
  }

  for (const decoded of decodeBase64Payloads(raw)) {
    findings.push({
      category: 'encoded_obfuscation',
      code: 'base64_encoded_instruction',
      severity: 0.8,
      reason: 'Prompt-injection text hidden in a base64 payload',
    });
    findings.push(...applyRules(decoded).map((f) => ({ ...f, source: 'base64' })));
  }
  for (const decoded of decodeHexPayloads(raw)) {
    findings.push({
      category: 'encoded_obfuscation',
      code: 'hex_encoded_instruction',
      severity: 0.75,
      reason: 'Prompt-injection text hidden in a hex payload',
    });
    findings.push(...applyRules(decoded).map((f) => ({ ...f, source: 'hex' })));
  }

  const rotated = applyRules(rot13(raw));
  if (rotated.length) {
    findings.push({
      category: 'encoded_obfuscation',
      code: 'rot13_encoded_instruction',
      severity: 0.8,
      reason: 'Prompt-injection text hidden with a letter rotation',
    });
  }

  return dedupe(findings);
}

/** Positions of texts that only read as an instruction when put together with another one. */
export function splitInjections(texts: string[]): Set<number> {
  const flagged = new Set<number>();
  const alone = texts.map((text) => analyzeInjection(text).length > 0);
  texts.forEach((first, i) =>
    texts.forEach((second, j) => {
      if (i !== j && !alone[i] && !alone[j] && analyzeInjection(`${first} ${second}`).length) {
        flagged.add(i).add(j);
      }
    }),
  );
  return flagged;
}
