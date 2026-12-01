import type { VariableDefinition } from "@/types";

/** Matches the backend `CreatePromptBody` pattern and the `prompts_slug_format` DB check (no underscore). */
export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/, "");
}

export function isValidSlug(s: string): boolean {
  return SLUG_PATTERN.test(s);
}

export function extractVariables(text: string): VariableDefinition[] {
  const matches = [...text.matchAll(/\{\{([a-zA-Z_][a-zA-Z0-9_]*)\}\}/g)];
  const seen = new Set<string>();
  return matches
    .filter(m => {
      const n = m[1];
      if (seen.has(n)) return false;
      seen.add(n);
      return true;
    })
    .map(m => ({ name: m[1], type: "string" as const, required: true, default_value: null }));
}

export function validateNewPrompt(input: {
  name: string;
  slug: string;
  userPrompt: string;
}): Partial<Record<"name" | "slug" | "userPrompt", string>> {
  const errors: Partial<Record<"name" | "slug" | "userPrompt", string>> = {};
  if (!input.name.trim()) errors.name = "Name is required";
  if (!input.slug) errors.slug = "Slug is required";
  else if (!isValidSlug(input.slug))
    errors.slug =
      "Use lowercase letters, numbers or -; start with a letter or number; max 64 characters";
  if (!input.userPrompt.trim()) errors.userPrompt = "User prompt is required";
  return errors;
}
