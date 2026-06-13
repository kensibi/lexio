export function interpolateVariables(template: string, values: Record<string, unknown>): string {
  let result = template;
  for (const [k, v] of Object.entries(values)) {
    result = result.replaceAll(`{{${k}}}`, String(v));
  }
  return result;
}

export function findUnresolvedPlaceholders(text: string): string[] {
  const matches = text.match(/\{\{[^}]+\}\}/g) ?? [];
  return [...new Set(matches)];
}

export function validateVariables(
  template: string,
  values: Record<string, unknown>,
  requiredVars?: string[],
): { resolved: string; unresolved: string[]; missingRequired: string[] } {
  const resolved = interpolateVariables(template, values);
  const unresolved = findUnresolvedPlaceholders(resolved);
  const missingRequired = (requiredVars ?? []).filter((v) => !(v in values));
  return { resolved, unresolved, missingRequired };
}
