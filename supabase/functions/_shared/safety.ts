const PII_PATTERNS = [
  { name: "email", pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/g },
  { name: "ssn", pattern: /\b\d{3}-\d{2}-\d{4}\b/g },
  { name: "credit_card", pattern: /\b(?:\d{4}[\s-]?){3}\d{4}\b/g },
  { name: "phone", pattern: /\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/g },
];

export function detectPii(text: string): { hasPii: boolean; types: string[] } {
  const types: string[] = [];
  for (const { name, pattern } of PII_PATTERNS) {
    pattern.lastIndex = 0;
    if (pattern.test(text)) types.push(name);
  }
  return { hasPii: types.length > 0, types };
}

export function redactPii(text: string): { redacted: string; hadPii: boolean } {
  let redacted = text;
  let hadPii = false;
  for (const { name, pattern } of PII_PATTERNS) {
    pattern.lastIndex = 0;
    const replaced = redacted.replace(pattern, `[REDACTED:${name.toUpperCase()}]`);
    if (replaced !== redacted) hadPii = true;
    redacted = replaced;
  }
  return { redacted, hadPii };
}
