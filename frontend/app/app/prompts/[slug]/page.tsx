"use client";

import { useState, useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Edit, GitCompare, Trash2, Star } from "lucide-react";
import { createClient } from "@/lib/supabase";
import { callFunction } from "@/lib/api";
import type { Prompt, PromptVersion } from "@/types";

export default function PromptDetailPage() {
  const params = useParams();
  const slug = params.slug as string;
  const router = useRouter();
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [versions, setVersions] = useState<PromptVersion[]>([]);
  const [selected, setSelected] = useState<PromptVersion | null>(null);
  const [loading, setLoading] = useState(true);
  const [promoting, setPromoting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!slug) return;
    const supabase = createClient();
    supabase.schema("api" as never).from("my_prompts").select("*").eq("slug" as never, slug).single()
      .then(({ data, error: e }) => {
        if (e || !data) { setError(e?.message ?? "Prompt not found"); setLoading(false); return; }
        const p = data as Prompt;
        setPrompt(p);
        return Promise.all([
          supabase.schema("api" as never).from("my_prompt_versions").select("*").eq("prompt_id" as never, p.id).order("version_number" as never, { ascending: false }),
          // Templates are vault-encrypted; the org-scoped backend endpoint reads the decrypting view.
          callFunction<{ data: { id: string; template_text: string | null }[] }>(`dashboard/prompts/${p.id}/versions`, undefined, "GET").catch(() => null),
        ]);
      })
      .then(res => {
        if (res) {
          const [verRes, tplRes] = res;
          const templates = new Map((tplRes?.data ?? []).map(t => [t.id, t.template_text]));
          const vs = ((verRes.data ?? []) as PromptVersion[]).map(v => ({ ...v, user_prompt_template: templates.get(v.id) ?? null }));
          setVersions(vs);
          setSelected(vs.find(v => v.is_stable) ?? vs[0] ?? null);
        }
        setLoading(false);
      });
  }, [slug]);

  async function handlePromote(versionId: string) {
    setPromoting(true);
    setError(null);
    try {
      await callFunction(`dashboard/prompts/${prompt!.id}/versions/${versionId}/promote`, undefined, "POST");
      setVersions(prev => prev.map(v => ({ ...v, is_stable: v.id === versionId, label: v.id === versionId ? "stable" as const : (v.label === "stable" ? "draft" as const : v.label) })));
      if (selected?.id === versionId) setSelected(prev => prev ? { ...prev, is_stable: true, label: "stable" } : prev);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPromoting(false);
    }
  }

  async function handleDelete() {
    if (!prompt) return;
    const confirmed = window.confirm(`Delete "${prompt.name}"? This removes it from the prompt library.`);
    if (!confirmed) return;

    setDeleting(true);
    setError(null);
    try {
      await callFunction(`dashboard/prompts/${prompt.id}`, undefined, "DELETE");
      router.push("/app/prompts");
    } catch (e) {
      setError((e as Error).message);
      setDeleting(false);
    }
  }

  if (loading) {
    return (
      <div className="p-6 flex items-center justify-center min-h-[400px]">
        <div className="w-6 h-6 border-2 border-[#8b5cf6] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  const title = prompt?.name ?? slug.replace(/-/g, " ").replace(/\b\w/g, c => c.toUpperCase());

  return (
    <div className="p-6 animate-fade-in">
      <PageHeader
        title={title}
        description={`Prompt · ${slug}`}
        action={
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => router.push(`/app/compare`)} className="h-8 text-[12px] border-white/[0.06] gap-1.5">
              <GitCompare className="w-3.5 h-3.5" /> Compare
            </Button>
            <Button variant="outline" onClick={() => router.push(`/app/prompts/new`)} className="h-8 text-[12px] border-white/[0.06] gap-1.5">
              <Edit className="w-3.5 h-3.5" /> New Version
            </Button>
          </div>
        }
      />

      {error && <div className="mb-4 px-4 py-2.5 rounded border border-[#4a2020] bg-[#2a1a1a] text-[12px] text-[#cc4b4b]">{error}</div>}

      <div className="flex flex-col lg:flex-row gap-5">
        {/* Version list */}
        <div className="w-full lg:w-[200px] lg:flex-shrink-0">
          <div className="card-base">
            <div className="px-3 py-2.5 border-b border-white/[0.06]">
              <h3 className="text-[11px] font-semibold text-[#606080] uppercase tracking-wide">Versions</h3>
            </div>
            {versions.length === 0 ? (
              <div className="px-3 py-4 text-center text-[11px] text-[#606080]">No versions yet</div>
            ) : (
              <div className="flex lg:flex-col overflow-x-auto lg:overflow-x-visible divide-x lg:divide-x-0 lg:divide-y divide-[#2a2a2a]">
                {versions.map(v => (
                  <button
                    key={v.id}
                    onClick={() => setSelected(v)}
                    className={`flex-shrink-0 lg:flex-shrink text-left px-3 py-2.5 hover:bg-white/[0.04] transition-colors ${selected?.id === v.id ? "bg-[#160d2e]/50" : ""}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-medium text-[#d0d0f0]">v{v.version_number}</span>
                      {v.is_stable && <span className="text-[9px] text-[#8b5cf6] bg-[#160d2e] px-1.5 py-0.5 rounded">stable</span>}
                    </div>
                    <p className="text-[10px] text-[#606080] mt-0.5 whitespace-nowrap">{v.label}</p>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Version detail */}
        <div className="flex-1 min-w-0">
          {!selected ? (
            <div className="card-base flex flex-col items-center justify-center py-20 text-center">
              <p className="text-[13px] font-medium text-[#d0d0f0] mb-1">No version selected</p>
              <p className="text-[12px] text-[#606080] mb-4">Select a version from the list or create a new one.</p>
              <Button onClick={() => router.push("/app/prompts/new")} className="h-7 text-[12px] bg-[#8b5cf6] hover:bg-[#7c3aed] text-white gap-1.5">
                <Edit className="w-3.5 h-3.5" /> Create version
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              {selected.system_prompt && (
                <div className="card-base p-4">
                  <p className="text-[11px] font-semibold text-[#606080] uppercase tracking-wide mb-2">System Prompt</p>
                  <pre className="text-[12px] font-mono text-[#d0d0f0] whitespace-pre-wrap">{selected.system_prompt}</pre>
                </div>
              )}
              <div className="card-base p-4">
                <p className="text-[11px] font-semibold text-[#606080] uppercase tracking-wide mb-2">User Prompt Template</p>
                <pre className="text-[12px] font-mono text-[#d0d0f0] whitespace-pre-wrap">{selected.user_prompt_template}</pre>
              </div>
              {Object.keys(selected.variables ?? {}).length > 0 && (
                <div className="card-base p-4">
                  <p className="text-[11px] font-semibold text-[#606080] uppercase tracking-wide mb-2">Variables</p>
                  <div className="flex gap-2 flex-wrap">
                    {Object.keys(selected.variables).map(k => (
                      <span key={k} className="px-2 py-0.5 rounded text-[11px] bg-white/[0.04] font-mono text-[#d0d0f0]">{`{{${k}}}`}</span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="w-full lg:w-[160px] lg:flex-shrink-0 flex flex-row flex-wrap gap-2 lg:flex-col lg:space-y-2 lg:gap-0">
          {selected && !selected.is_stable && (
            <Button onClick={() => handlePromote(selected.id)} disabled={promoting} className="w-full h-8 text-[12px] bg-[#8b5cf6] hover:bg-[#7c3aed] text-white gap-1.5 justify-start">
              <Star className="w-3.5 h-3.5" /> {promoting ? "Promoting…" : "Promote Stable"}
            </Button>
          )}
          <Button onClick={() => router.push("/app/prompts/new")} variant="outline" className="w-full h-8 text-[12px] border-white/[0.06] gap-1.5 justify-start">
            <Edit className="w-3.5 h-3.5" /> New Version
          </Button>
          <Button onClick={() => router.push("/app/compare")} variant="outline" className="w-full h-8 text-[12px] border-white/[0.06] gap-1.5 justify-start">
            <GitCompare className="w-3.5 h-3.5" /> Compare
          </Button>
          <Button
            onClick={handleDelete}
            disabled={deleting || !prompt}
            variant="outline"
            className="h-8 text-[12px] border-[#4a2020] text-[#cc4b4b] hover:bg-[#2a1a1a] gap-1.5 justify-start lg:mt-2 lg:border-t-0"
          >
            <Trash2 className="w-3.5 h-3.5" /> {deleting ? "Deleting..." : "Delete"}
          </Button>
        </div>
      </div>
    </div>
  );
}
