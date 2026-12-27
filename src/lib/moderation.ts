export interface TextModerationResult {
  safe: boolean;
  reason?: string;
  matchedTerm?: string;
}

const DIRECT_EXPLICIT_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\bfuck(?:ing|ed|er|ers|s|wit|tard|off|you)?\b/i, label: "profanity" },
  { pattern: /\bmother\s*fuck(?:er|ing|ed|s)?\b/i, label: "profanity" },
  { pattern: /\bshit(?:ty|ting|head|face|s|hole)?\b/i, label: "profanity" },
  { pattern: /\bbullshit\b/i, label: "profanity" },
  { pattern: /\bbitch(?:es|ing|y)?\b/i, label: "profanity" },
  { pattern: /\basshole(?:s)?\b/i, label: "profanity" },
  { pattern: /\bdumbass(?:es)?\b/i, label: "profanity" },
  { pattern: /\bdick(?:head|s)?\b/i, label: "profanity" },
  { pattern: /\bcock(?:sucker|s)?\b/i, label: "profanity" },
  { pattern: /\bpussy\b/i, label: "profanity" },
  { pattern: /\bcunt(?:s)?\b/i, label: "profanity" },
  { pattern: /\bwhore(?:s)?\b/i, label: "profanity" },
  { pattern: /\bslut(?:s|ty)?\b/i, label: "profanity" },
  { pattern: /\bbastard(?:s)?\b/i, label: "profanity" },
  { pattern: /\bwank(?:er|ing|s)?\b/i, label: "profanity" },
  { pattern: /\bporn(?:ography|o|hub|star)?\b/i, label: "18+ adult content" },
  { pattern: /\bxxx\b/i, label: "18+ adult content" },
  { pattern: /\bnsfw\b/i, label: "18+ adult content" },
  { pattern: /\bonlyfans\b/i, label: "18+ adult content" },
  { pattern: /\bhentai\b/i, label: "18+ adult content" },
  { pattern: /\bnude(?:s|ity)?\b/i, label: "18+ adult content" },
  { pattern: /\bboob(?:s|ies)?\b/i, label: "18+ adult content" },
  { pattern: /\btits\b|\btitties\b/i, label: "18+ adult content" },
  { pattern: /\bblowjob(?:s)?\b|\bhandjob(?:s)?\b/i, label: "18+ adult content" },
  { pattern: /\bmasturbat(?:e|ing|ion)\b/i, label: "18+ adult content" },
  { pattern: /\borgasm(?:s|ic)?\b/i, label: "18+ adult content" },
  { pattern: /\berotic(?:a)?\b|\bfetish(?:es)?\b/i, label: "18+ adult content" },
  { pattern: /\bmilf(?:s)?\b|\bdildo(?:s)?\b|\bjizz\b/i, label: "18+ adult content" },
  { pattern: /\b18\+\s*(?:only|content|pics|videos|site|porn|nude|chat)?\b/i, label: "18+ adult content" },
  { pattern: /\b(?:suck|eat)\s+(?:my|ur|your)\s+(?:dick|cock|ass|pussy)\b/i, label: "18+ harassment" },
  { pattern: /\b(?:stfu|gtfo|milf|bdsm|incest|rape(?:d|s|ist)?)\b/i, label: "explicit or abusive language" },
  { pattern: /\b(?:faggot|nigger|nigga|chink|kike|tranny|retard(?:ed)?)\b/i, label: "hate speech / slurs" },
];

// Detects obfuscated profanity like f*ck, f.u.c.k, f u c k, f@ck, sh1t, b!tch, p0rn, a$$hole
const OBFUSCATED_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\bf[\W_]*[u\*@v][\W_]*[c\*][\W_]*k\b/i, label: "profanity" },
  { pattern: /\bf[\W_]*u[\W_]*c[\W_]*k(?:er|ing|u)?\b/i, label: "profanity" },
  { pattern: /\bf[\W_]*u[\W_]*k+\b/i, label: "profanity" },
  { pattern: /\bs[\W_]*h[\W_]*[i!1\*][\W_]*t\b/i, label: "profanity" },
  { pattern: /\bb[\W_]*[i!1\*][\W_]*t[\W_]*c[\W_]*h\b/i, label: "profanity" },
  { pattern: /\ba[\W_]*[\$s]{2}[\W_]*h[\W_]*[o0][\W_]*l[\W_]*e\b/i, label: "profanity" },
  { pattern: /\bp[\W_]*[o0\*][\W_]*r[\W_]*n\b/i, label: "18+ adult content" },
  { pattern: /\bd[\W_]*[i!1\*][\W_]*c[\W_]*k\b/i, label: "profanity" },
  { pattern: /\bc[\W_]*[o0\*][\W_]*c[\W_]*k\b/i, label: "profanity" },
  { pattern: /\bc[\W_]*[u\*][\W_]*n[\W_]*t\b/i, label: "profanity" },
  { pattern: /\bs[\W_]*[e3][\W_]*x[\W_]*(?:cam|chat|tape|video|nude|18)\b/i, label: "18+ adult content" },
];

export function checkSafeText(
  rawText: string | null | undefined,
  fieldLabel = "text"
): TextModerationResult {
  const text = (rawText || "").trim();
  if (!text) return { safe: true };

  // Reject explicit adult emojis combined with 18+ hints or direct phrases
  for (const { pattern, label } of DIRECT_EXPLICIT_PATTERNS) {
    const match = text.match(pattern);
    if (match) {
      return {
        safe: false,
        matchedTerm: match[0],
        reason: `Please keep ${fieldLabel} clean and professional — ${label} or 18+ words are not allowed on SiteScope.`,
      };
    }
  }

  for (const { pattern, label } of OBFUSCATED_PATTERNS) {
    const match = text.match(pattern);
    if (match) {
      return {
        safe: false,
        matchedTerm: match[0],
        reason: `Please keep ${fieldLabel} clean and professional — ${label} or disguised 18+ words are not allowed on SiteScope.`,
      };
    }
  }

  return { safe: true };
}

export function checkSafeFilename(filename: string | null | undefined): TextModerationResult {
  const cleaned = (filename || "").replace(/[-_.]+/g, " ");
  return checkSafeText(cleaned, "file name");
}

export function checkSafeFields(
  fields: Array<{ label: string; value: string | null | undefined }>
): TextModerationResult {
  for (const f of fields) {
    const res = checkSafeText(f.value, f.label);
    if (!res.safe) return res;
  }
  return { safe: true };
}
