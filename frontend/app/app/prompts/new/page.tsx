"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { PromptEditor } from "@/components/prompts/PromptEditor";
import { VariableSidebar } from "@/components/prompts/VariableSidebar";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { callFunction } from "@/lib/api";
import type { VariableDefinition } from "@/types";

function extractVariables(text: string): VariableDefinition[] {
  const matches = [...text.matchAll(/\{\{([a-zA-Z_][a-zA-Z0-9_]*)\}\}/g)];
  const seen = new Set<string>();
  return matches
    .filter(m => { const n = m[1]; if (seen.has(n)) return false; seen.add(n); return true; })
    .map(m => ({ name: m[1], type: "string" as const, required: true, default_value: null }));
}

function slugify(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export default function NewPromptPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [manualSlug, setManualSlug] = useState("");
  const [slugManual, setSlugManual] = useState(false);
  const slug = slugManual ? manualSlug : slugify(name);
  const [description, setDescription] = useState("");
  const [tagsInput, setTagsInput] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [systemPrompt, setSystemPrompt] = useState("");
  const [userPrompt, setUserPrompt] = useState("");
  const [systemCollapsed, setSystemCollapsed] = useState(false);
  const [userVariableOverrides, setUserVariableOverrides] = useState<VariableDefinition[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function addTag(e: React.KeyboardEvent) {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      const t = tagsInput.trim().replace(/,$/, "");
      if (t && !tags.includes(t)) setTags([...tags, t]);
      setTagsInput("");
    }
  }

  const variables = extractVariables(systemPrompt + "\n" + userPrompt).map(
    v => userVariableOverrides.find(p => p.name === v.name) ?? v
  );

  const charCount = (systemPrompt + userPrompt).length;
  const estTokens = Math.round(charCount / 4);

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      const prompt = await callFunction<{ id: string }>("create-prompt", {
        slug,
        name,
        description: description || null,
        tags: tags.length ? tags : [],
      });

      const variableSchema = Object.fromEntries(
        variables.map(v => [v.name, { type: v.type, required: v.required, default_value: v.default_value }])
      );

      await callFunction("create-prompt-version", {
        prompt_id: prompt.id,
        system_prompt: systemPrompt || null,
        user_prompt_template: userPrompt,
        variable_schema: variableSchema,
        label: "draft",
      });

      router.push("/app/prompts");
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }

  return (
    <div className="p-6 animate-fade-in">
      <PageHeader title="New Prompt" description="Create a new prompt in your library" />

      {error && (
        <div className="mb-4 px-4 py-2.5 rounded border text-[12px]" style={{ borderColor: "#4a2020", background: "#2a1a1a", color: "#cc4b4b" }}>{error}</div>
      )}

      <div className="flex gap-5 h-[calc(100vh-160px)]">
        <div className="w-[300px] flex-shrink-0 space-y-4 overflow-y-auto">
          <div className="card-base p-4 space-y-4">
            <div>
              <Label className="text-[12px] font-medium mb-1.5 block" style={{ color: "#7878a0" }}>Name</Label>
              <Input value={name} onChange={e => setName(e.target.value)} placeholder="Customer Support"
                className="h-8 text-[12px]" style={{ background: "rgba(255,255,255,0.04)", borderColor: "rgba(255,255,255,0.06)", color: "#d0d0f0" }} />
            </div>
            <div>
              <Label className="text-[12px] font-medium mb-1.5 block" style={{ color: "#7878a0" }}>Slug</Label>
              <Input value={slug} onChange={e => { setManualSlug(e.target.value); setSlugManual(true); }} placeholder="customer-support"
                className="h-8 text-[11px] font-mono" style={{ background: "rgba(255,255,255,0.04)", borderColor: "rgba(255,255,255,0.06)", color: "#d0d0f0" }} />
              <p className="text-[10px] mt-1" style={{ color: "#606080" }}>Used in SDK: <code className="font-mono">lexio.get(&quot;{slug || "your-slug"}&quot;)</code></p>
            </div>
            <div>
              <Label className="text-[12px] font-medium mb-1.5 block" style={{ color: "#7878a0" }}>Description</Label>
              <Textarea value={description} onChange={e => setDescription(e.target.value)} placeholder="What does this prompt do?"
                className="text-[12px] resize-none" style={{ background: "rgba(255,255,255,0.04)", borderColor: "rgba(255,255,255,0.06)", color: "#d0d0f0" }} rows={3} />
            </div>
            <div>
              <Label className="text-[12px] font-medium mb-1.5 block" style={{ color: "#7878a0" }}>Tags</Label>
              <div className="flex flex-wrap gap-1 mb-1.5">
                {tags.map(t => (
                  <span key={t} className="flex items-center gap-1 px-2 py-0.5 rounded text-[11px]" style={{ background: "rgba(255,255,255,0.04)", color: "#c0c0e0" }}>
                    {t}
                    <button onClick={() => setTags(tags.filter(x => x !== t))}><X className="w-2.5 h-2.5" style={{ color: "#606080" }} /></button>
                  </span>
                ))}
              </div>
              <Input value={tagsInput} onChange={e => setTagsInput(e.target.value)} onKeyDown={addTag} placeholder="Type tag and press Enter"
                className="h-8 text-[12px]" style={{ background: "rgba(255,255,255,0.04)", borderColor: "rgba(255,255,255,0.06)", color: "#d0d0f0" }} />
            </div>
          </div>

          <div className="card-base overflow-hidden">
            <div className="px-4 py-2.5 border-b flex items-center justify-between" style={{ borderColor: "rgba(255,255,255,0.06)" }}>
              <h3 className="text-[12px] font-semibold" style={{ color: "#d0d0f0" }}>Variables</h3>
              <span className="text-[10px]" style={{ color: "#606080" }}>{variables.length} detected</span>
            </div>
            <VariableSidebar variables={variables} onChange={setUserVariableOverrides} />
          </div>
        </div>

        <div className="flex-1 flex flex-col min-w-0 space-y-3">
          <div className="card-base flex flex-col">
            <button onClick={() => setSystemCollapsed(!systemCollapsed)} className="flex items-center justify-between px-4 py-2.5 border-b transition-colors hover:bg-white/[0.04]" style={{ borderColor: "rgba(255,255,255,0.06)" }}>
              <span className="text-[12px] font-semibold" style={{ color: "#d0d0f0" }}>System Prompt</span>
              <div className="flex items-center gap-1 text-[10px]" style={{ color: "#606080" }}>
                <span>optional</span>
                {systemCollapsed ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
              </div>
            </button>
            {!systemCollapsed && (
              <div className="p-3">
                <PromptEditor value={systemPrompt} onChange={setSystemPrompt} placeholder="You are a helpful assistant..." minHeight={120} />
              </div>
            )}
          </div>

          <div className="card-base flex flex-col flex-1">
            <div className="flex items-center justify-between px-4 py-2.5 border-b" style={{ borderColor: "rgba(255,255,255,0.06)" }}>
              <span className="text-[12px] font-semibold" style={{ color: "#d0d0f0" }}>User Prompt</span>
              <span className="text-[10px]" style={{ color: "#606080" }}>Use {"{{variable}}"} for dynamic values</span>
            </div>
            <div className="p-3 flex-1">
              <PromptEditor value={userPrompt} onChange={setUserPrompt} placeholder={"Help me with {{task}}. Context: {{context}}"} minHeight={240} />
            </div>
            <div className="px-4 py-2 border-t flex items-center justify-between" style={{ borderColor: "rgba(255,255,255,0.06)" }}>
              <span className="text-[10px]" style={{ color: "#606080" }}>
                {charCount.toLocaleString()} chars · ~{estTokens.toLocaleString()} tokens
              </span>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => router.back()} className="h-7 text-[12px]" style={{ borderColor: "rgba(255,255,255,0.06)", color: "#c0c0e0" }}>Cancel</Button>
                <Button onClick={handleSave} disabled={saving || !name || !userPrompt} className="h-7 text-[12px] text-white" style={{ background: "#8b5cf6" }}>
                  {saving ? "Saving…" : "Save as Draft"}
                </Button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
