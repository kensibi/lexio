import { LexioVariableInterpolationError } from './errors.js';
import type { VariableDefinition } from './types.js';

const TEMPLATE_RE = /\{\{(\w+)\}\}/g;

export function interpolate(
  template: string,
  variables: Record<string, string>,
  schema: Record<string, VariableDefinition> | null,
): string {
  if (schema) {
    const missing = Object.entries(schema)
      .filter(([name, def]) => def.required && !(name in variables) && !def.default_value)
      .map(([name]) => name);

    if (missing.length > 0) {
      throw new LexioVariableInterpolationError(missing);
    }
  }

  return template.replace(TEMPLATE_RE, (_, key: string) => {
    if (key in variables) return variables[key];
    const defaultVal = schema?.[key]?.default_value;
    if (defaultVal != null) return defaultVal;
    return `{{${key}}}`;
  });
}
