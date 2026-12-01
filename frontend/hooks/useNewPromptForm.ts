"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { callFunction } from "@/lib/api";
import { extractVariables, slugify, validateNewPrompt } from "@/lib/prompts";
import type { VariableDefinition } from "@/types";

const SLUG_TAKEN = "A prompt with this slug already exists";

type Field = "name" | "slug" | "userPrompt";

export function useNewPromptForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [manualSlug, setManualSlug] = useState("");
  const [slugManual, setSlugManual] = useState(false);
  const [description, setDescription] = useState("");
  const [tagsInput, setTagsInput] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [systemPrompt, setSystemPrompt] = useState("");
  const [userPrompt, setUserPrompt] = useState("");
  const [systemCollapsed, setSystemCollapsed] = useState(false);
  const [overrides, setOverrides] = useState<VariableDefinition[]>([]);
  const [touched, setTouched] = useState<Partial<Record<Field, boolean>>>({});
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [conflictSlug, setConflictSlug] = useState<string | null>(null);

  const slug = slugManual ? manualSlug : slugify(name);
  const variables = extractVariables(systemPrompt + "\n" + userPrompt).map(
    v => overrides.find(p => p.name === v.name) ?? v
  );
  const charCount = (systemPrompt + userPrompt).length;
  const estTokens = Math.round(charCount / 4);

  const allErrors = validateNewPrompt({ name, slug, userPrompt });
  const errors: typeof allErrors = {};
  if (conflictSlug !== null && conflictSlug === slug && !allErrors.slug) errors.slug = SLUG_TAKEN;
  (Object.keys(allErrors) as Field[]).forEach(f => {
    if (attempted || touched[f] || (f === "slug" && slugManual)) errors[f] = allErrors[f];
  });

  function touch(f: Field) {
    setTouched(t => ({ ...t, [f]: true }));
  }

  function changeSlug(v: string) {
    setManualSlug(v);
    setSlugManual(true);
  }

  function addTag(e: React.KeyboardEvent) {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      const t = tagsInput.trim().replace(/,$/, "");
      if (t && !tags.includes(t)) setTags([...tags, t]);
      setTagsInput("");
    }
  }

  function removeTag(t: string) {
    setTags(tags.filter(x => x !== t));
  }

  async function save() {
    setAttempted(true);
    if (Object.keys(allErrors).length > 0) return;
    setSaving(true);
    setSubmitError(null);
    try {
      await callFunction<{ id: string; version_id?: string }>("dashboard/prompts", {
        slug,
        name,
        description: description || null,
        tags,
        initial_version: {
          system_prompt: systemPrompt || null,
          user_prompt_template: userPrompt,
          variable_definitions: variables.map(v => ({
            name: v.name,
            type: v.type,
            required: v.required,
            default_value: v.default_value,
          })),
          label: "draft",
        },
      });
      router.push("/app/prompts");
    } catch (e) {
      const message = (e as Error).message;
      if (message === SLUG_TAKEN) setConflictSlug(slug);
      else setSubmitError(message);
      setSaving(false);
    }
  }

  return {
    name, setName, slug, changeSlug, description, setDescription,
    tagsInput, setTagsInput, tags, addTag, removeTag,
    systemPrompt, setSystemPrompt, userPrompt, setUserPrompt,
    systemCollapsed, toggleSystemCollapsed: () => setSystemCollapsed(c => !c),
    variables, setOverrides, charCount, estTokens,
    errors, touch, saving, submitError, save,
    cancel: () => router.back(),
  };
}

export type NewPromptForm = ReturnType<typeof useNewPromptForm>;
