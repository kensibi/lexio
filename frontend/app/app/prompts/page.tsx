"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { Search, Plus, Tag, FileText, Clock } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Sparkline } from "@/components/shared/Sparkline";
import { createClient } from "@/lib/supabase";
import type { Prompt } from "@/types";

const statusConfig: Record<string, { bg: string; text: string; dot: string }> = {
  stable:   { bg: "rgba(139,92,246,0.1)",  text: "#8b5cf6", dot: "#8b5cf6" },
  draft:    { bg: "rgba(245,158,11,0.1)",  text: "#f59e0b", dot: "#f59e0b" },
  archived: { bg: "rgba(80,80,80,0.2)",    text: "#606080", dot: "#3a3a5a" },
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
          <h1 className="text-[20px] font-light tracking-tight" style={{ color: "#eeeeff" }}>Prompts</h1>
          <p className="text-[12px] mt-0.5" style={{ color: "#606080" }}>Manage and version your prompt library</p>
        </div>
        <Link
          href="/app/prompts/new"
          className="flex items-center gap-1.5 h-8 px-4 rounded-md text-[12px] font-medium text-white transition-opacity hover:opacity-90 self-start sm:self-auto"
          style={{ background: "#8b5cf6" }}
        >
          <Plus className="w-3.5 h-3.5" /> New Prompt
        </Link>
      </div>

      {/* Filters */}
      <div
        className="flex flex-col sm:flex-row sm:items-center gap-3 p-3 rounded-xl border mb-5"
        style={{ background: "rgba(14,15,26,0.8)", borderColor: "rgba(255,255,255,0.06)" }}
      >
        <div className="relative flex-1 sm:max-w-xs">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5" style={{ color: "#3a3a5a" }} />
          <Input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search prompts…"
            className="pl-8 h-8 text-[12px] rounded-lg"
            style={{ background: "rgba(255,255,255,0.04)", borderColor: "rgba(255,255,255,0.06)", color: "#d0d0f0" }}
          />
        </div>
        {allTags.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <Tag className="w-3 h-3" style={{ color: "#3a3a5a" }} />
            {allTags.map(tag => (
              <button
                key={tag}
                onClick={() => setActiveTag(activeTag === tag ? null : tag)}
                className="px-2 py-0.5 rounded-full text-[11px] font-medium transition-all"
                style={activeTag === tag
                  ? { background: "#8b5cf6", color: "#fff" }
                  : { background: "rgba(255,255,255,0.04)", color: "#606080", border: "1px solid rgba(255,255,255,0.06)" }
                }
              >
                {tag}
              </button>
            ))}
          </div>
        )}
        <span className="sm:ml-auto text-[11px] tabular-nums" style={{ color: "#3a3a5a" }}>
          {filtered.length} prompt{filtered.length !== 1 ? "s" : ""}
        </span>
      </div>

      {/* Content */}
      {loading ? (
        <div className="flex items-center justify-center py-24">
          <div className="w-5 h-5 border-2 border-[#8b5cf6] border-t-transparent rounded-full animate-spin" />
        </div>
      ) : filtered.length === 0 ? (
        <div
          className="flex flex-col items-center justify-center py-24 rounded-xl border text-center"
          style={{ background: "rgba(14,15,26,0.8)", borderColor: "rgba(255,255,255,0.06)" }}
        >
          <div className="w-14 h-14 rounded-2xl flex items-center justify-center mb-4" style={{ background: "rgba(255,255,255,0.04)" }}>
            <FileText className="w-6 h-6" style={{ color: "#3a3a5a" }} />
          </div>
          <p className="text-[14px] font-medium mb-1.5" style={{ color: "#d0d0f0" }}>No prompts yet</p>
          <p className="text-[12px] mb-6 max-w-xs" style={{ color: "#5a5a7a" }}>
            Create your first prompt to start evaluating and versioning your LLM interactions.
          </p>
          <Link
            href="/app/prompts/new"
            className="flex items-center gap-1.5 px-4 py-2 rounded-md text-[12px] font-medium text-white transition-opacity hover:opacity-90"
            style={{ background: "#8b5cf6" }}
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
                className="animate-fade-in group block rounded-xl border p-5 transition-all hover:border-[#8b5cf6]/40 hover:-translate-y-px"
                style={{ background: "rgba(14,15,26,0.8)", borderColor: "rgba(255,255,255,0.06)" }}
              >
                {/* Top row */}
                <div className="flex items-start justify-between mb-3">
                  <div className="flex-1 min-w-0">
                    <p
                      className="text-[14px] font-medium truncate transition-colors group-hover:text-[#8b5cf6]"
                      style={{ color: "#d0d0f0" }}
                    >
                      {p.name}
                    </p>
                    <p className="text-[11px] font-mono mt-0.5 truncate" style={{ color: "#3a3a5a" }}>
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
                        style={{ background: "rgba(255,255,255,0.04)", color: "#606080" }}
                      >
                        {t}
                      </span>
                    ))}
                  </div>
                )}

                {/* Bottom row */}
                <div className="flex items-center justify-between pt-3 border-t" style={{ borderColor: "rgba(255,255,255,0.04)" }}>
                  <div className="flex items-center gap-3">
                    <span className="text-[11px]" style={{ color: "#5a5a7a" }}>
                      v{p.version_count}
                    </span>
                    <span className="flex items-center gap-1 text-[11px]" style={{ color: "#5a5a7a" }}>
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
        <div className="mt-6 rounded-xl border overflow-x-auto" style={{ background: "rgba(14,15,26,0.8)", borderColor: "rgba(255,255,255,0.06)" }}>
          <div className="flex items-center justify-between px-4 py-3 border-b" style={{ borderColor: "rgba(255,255,255,0.06)" }}>
            <div className="flex items-center gap-2">
              <h2 className="text-[13px] font-medium" style={{ color: "#d0d0f0" }}>Recent Executions</h2>
              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded" style={{ background: "rgba(139,92,246,0.12)", color: "#8b5cf6" }}>REAL-TIME</span>
            </div>
            <button className="text-[11px] transition-opacity hover:opacity-70" style={{ color: "#8b5cf6" }}>View Logs →</button>
          </div>
          <table className="w-full text-[12px]">
            <thead>
              <tr style={{ borderBottom: "1px solid rgba(255,255,255,0.04)", background: "rgba(8,9,15,0.6)" }}>
                {["Prompt", "Status", "Version", "Model", "Updated"].map(h => (
                  <th key={h} className="text-left px-4 py-2.5 font-medium" style={{ color: "#606080" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.slice(0, 5).map((p, i) => (
                <tr key={p.id} className="row-hover" style={{ borderBottom: i < Math.min(filtered.length, 5) - 1 ? "1px solid rgba(255,255,255,0.03)" : "none" }}>
                  <td className="px-4 py-3" style={{ color: "#d0d0f0" }}>{p.name}</td>
                  <td className="px-4 py-3">
                    <span className="flex items-center gap-1.5 text-[11px]">
                      <span className="w-1.5 h-1.5 rounded-full" style={{ background: p.status === "stable" ? "#8b5cf6" : "#f59e0b" }} />
                      <span style={{ color: p.status === "stable" ? "#8b5cf6" : "#f59e0b" }}>{p.status.toUpperCase()}</span>
                    </span>
                  </td>
                  <td className="px-4 py-3" style={{ color: "#606080" }}>v{p.version_count}</td>
                  <td className="px-4 py-3">
                    <span className="px-2 py-0.5 rounded text-[10px] font-mono" style={{ background: "rgba(255,255,255,0.04)", color: "#7878a0" }}>—</span>
                  </td>
                  <td className="px-4 py-3" style={{ color: "#606080" }}>{new Date(p.updated_at).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
