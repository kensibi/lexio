"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { Search, Plus, Tag, FileText, Clock } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Sparkline } from "@/components/shared/Sparkline";
import { createClient } from "@/lib/supabase";
import type { Prompt } from "@/types";

const statusConfig: Record<string, { bg: string; text: string; dot: string }> = {
  stable:   { bg: "rgba(59,130,246,0.1)",  text: "#3b82f6", dot: "#3b82f6" },
  draft:    { bg: "rgba(245,158,11,0.1)",  text: "#f59e0b", dot: "#f59e0b" },
  archived: { bg: "rgba(80,80,80,0.2)",    text: "#606060", dot: "#404040" },
};

export default function PromptsPage() {
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [activeTag, setActiveTag] = useState<string | null>(null);

  useEffect(() => {
    const supabase = createClient();
    supabase.schema("api" as never).from("my_prompts").select("*").order("updated_at", { ascending: false })
      .then(({ data }) => { setPrompts((data ?? []) as Prompt[]); setLoading(false); });
  }, []);

  const allTags = Array.from(new Set(prompts.flatMap(p => p.tags ?? [])));

  const filtered = prompts.filter(p => {
    const matchesSearch = !search ||
      p.name.toLowerCase().includes(search.toLowerCase()) ||
      p.slug.toLowerCase().includes(search.toLowerCase());
    const matchesTag = !activeTag || (p.tags ?? []).includes(activeTag);
    return matchesSearch && matchesTag;
  });

  return (
    <div className="p-6 animate-fade-in">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6">
        <div>
          <h1 className="text-[20px] font-light tracking-tight" style={{ color: "#f0f0f0" }}>Prompts</h1>
          <p className="text-[12px] mt-0.5" style={{ color: "#606060" }}>Manage and version your prompt library</p>
        </div>
        <Link
          href="/app/prompts/new"
          className="flex items-center gap-1.5 h-8 px-4 rounded-md text-[12px] font-medium text-white transition-opacity hover:opacity-90 self-start sm:self-auto"
          style={{ background: "#3b82f6" }}
        >
          <Plus className="w-3.5 h-3.5" /> New Prompt
        </Link>
      </div>

      {/* Filters */}
      <div
        className="flex flex-col sm:flex-row sm:items-center gap-3 p-3 rounded-xl border mb-5"
        style={{ background: "#1e1e1e", borderColor: "#2d2d2d" }}
      >
        <div className="relative flex-1 sm:max-w-xs">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5" style={{ color: "#404040" }} />
          <Input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search prompts…"
            className="pl-8 h-8 text-[12px] rounded-lg"
            style={{ background: "#242424", borderColor: "#2d2d2d", color: "#e0e0e0" }}
          />
        </div>
        {allTags.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <Tag className="w-3 h-3" style={{ color: "#404040" }} />
            {allTags.map(tag => (
              <button
                key={tag}
                onClick={() => setActiveTag(activeTag === tag ? null : tag)}
                className="px-2 py-0.5 rounded-full text-[11px] font-medium transition-all"
                style={activeTag === tag
                  ? { background: "#3b82f6", color: "#fff" }
                  : { background: "#242424", color: "#606060", border: "1px solid #2d2d2d" }
                }
              >
                {tag}
              </button>
            ))}
          </div>
        )}
        <span className="sm:ml-auto text-[11px] tabular-nums" style={{ color: "#404040" }}>
          {filtered.length} prompt{filtered.length !== 1 ? "s" : ""}
        </span>
      </div>

      {/* Content */}
      {loading ? (
        <div className="flex items-center justify-center py-24">
          <div className="w-5 h-5 border-2 border-[#3b82f6] border-t-transparent rounded-full animate-spin" />
        </div>
      ) : filtered.length === 0 ? (
        <div
          className="flex flex-col items-center justify-center py-24 rounded-xl border text-center"
          style={{ background: "#1e1e1e", borderColor: "#2d2d2d" }}
        >
          <div className="w-14 h-14 rounded-2xl flex items-center justify-center mb-4" style={{ background: "#242424" }}>
            <FileText className="w-6 h-6" style={{ color: "#404040" }} />
          </div>
          <p className="text-[14px] font-medium mb-1.5" style={{ color: "#e0e0e0" }}>No prompts yet</p>
          <p className="text-[12px] mb-6 max-w-xs" style={{ color: "#505050" }}>
            Create your first prompt to start evaluating and versioning your LLM interactions.
          </p>
          <Link
            href="/app/prompts/new"
            className="flex items-center gap-1.5 px-4 py-2 rounded-md text-[12px] font-medium text-white transition-opacity hover:opacity-90"
            style={{ background: "#3b82f6" }}
          >
            <Plus className="w-3.5 h-3.5" /> New Prompt
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 stagger">
          {filtered.map((p) => {
            const sc = statusConfig[p.status] ?? statusConfig.draft;
            const sparkVals = p.version_count > 1
              ? Array.from({ length: Math.min(p.version_count, 7) }, (_, i) =>
                  55 + Math.round(i * 5 + Math.random() * 15))
              : null;

            return (
              <Link
                key={p.id}
                href={`/app/prompts/${p.slug}`}
                className="animate-fade-in group block rounded-xl border p-5 transition-all hover:border-[#3d3d3d] hover:-translate-y-px"
                style={{ background: "#1e1e1e", borderColor: "#2d2d2d" }}
              >
                {/* Top row */}
                <div className="flex items-start justify-between mb-3">
                  <div className="flex-1 min-w-0">
                    <p
                      className="text-[14px] font-medium truncate transition-colors group-hover:text-[#3b82f6]"
                      style={{ color: "#e0e0e0" }}
                    >
                      {p.name}
                    </p>
                    <p className="text-[11px] font-mono mt-0.5 truncate" style={{ color: "#404040" }}>
                      {p.slug}
                    </p>
                  </div>
                  <span
                    className="ml-3 flex items-center gap-1.5 text-[10px] font-medium px-2 py-0.5 rounded-full flex-shrink-0"
                    style={{ background: sc.bg, color: sc.text }}
                  >
                    <span className="w-1.5 h-1.5 rounded-full" style={{ background: sc.dot }} />
                    {p.status}
                  </span>
                </div>

                {/* Tags */}
                {(p.tags ?? []).length > 0 && (
                  <div className="flex gap-1.5 mb-3 flex-wrap">
                    {(p.tags ?? []).map(t => (
                      <span
                        key={t}
                        className="text-[10px] px-2 py-0.5 rounded-full"
                        style={{ background: "#252525", color: "#606060" }}
                      >
                        {t}
                      </span>
                    ))}
                  </div>
                )}

                {/* Bottom row */}
                <div className="flex items-center justify-between pt-3 border-t" style={{ borderColor: "#252525" }}>
                  <div className="flex items-center gap-3">
                    <span className="text-[11px]" style={{ color: "#505050" }}>
                      v{p.version_count}
                    </span>
                    <span className="flex items-center gap-1 text-[11px]" style={{ color: "#505050" }}>
                      <Clock className="w-3 h-3" />
                      {new Date(p.updated_at).toLocaleDateString()}
                    </span>
                  </div>
                  {sparkVals && (
                    <Sparkline values={sparkVals} width={52} height={20} />
                  )}
                </div>
              </Link>
            );
          })}
        </div>
      )}

      {!loading && filtered.length > 0 && (
        <div className="mt-6 rounded-xl border overflow-x-auto" style={{ background: "#1e1e1e", borderColor: "#2d2d2d" }}>
          <div className="flex items-center justify-between px-4 py-3 border-b" style={{ borderColor: "#2d2d2d" }}>
            <div className="flex items-center gap-2">
              <h2 className="text-[13px] font-medium" style={{ color: "#e0e0e0" }}>Recent Executions</h2>
              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded" style={{ background: "rgba(59,130,246,0.12)", color: "#3b82f6" }}>REAL-TIME</span>
            </div>
            <button className="text-[11px] transition-opacity hover:opacity-70" style={{ color: "#3b82f6" }}>View Logs →</button>
          </div>
          <table className="w-full text-[12px]">
            <thead>
              <tr style={{ borderBottom: "1px solid #2a2a2a", background: "#1a1a1a" }}>
                {["Prompt", "Status", "Version", "Model", "Updated"].map(h => (
                  <th key={h} className="text-left px-4 py-2.5 font-medium" style={{ color: "#606060" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.slice(0, 5).map((p, i) => (
                <tr key={p.id} className="row-hover" style={{ borderBottom: i < Math.min(filtered.length, 5) - 1 ? "1px solid #1f1f1f" : "none" }}>
                  <td className="px-4 py-3" style={{ color: "#e0e0e0" }}>{p.name}</td>
                  <td className="px-4 py-3">
                    <span className="flex items-center gap-1.5 text-[11px]">
                      <span className="w-1.5 h-1.5 rounded-full" style={{ background: p.status === "stable" ? "#3b82f6" : "#f59e0b" }} />
                      <span style={{ color: p.status === "stable" ? "#3b82f6" : "#f59e0b" }}>{p.status.toUpperCase()}</span>
                    </span>
                  </td>
                  <td className="px-4 py-3" style={{ color: "#606060" }}>v{p.version_count}</td>
                  <td className="px-4 py-3">
                    <span className="px-2 py-0.5 rounded text-[10px] font-mono" style={{ background: "#252525", color: "#a0a0a0" }}>—</span>
                  </td>
                  <td className="px-4 py-3" style={{ color: "#606060" }}>{new Date(p.updated_at).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
