"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { Search, Plus, Tag, FileText } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { createClient } from "@/lib/supabase";
import { Sparkline } from "@/components/shared/Sparkline";
import type { Prompt } from "@/types";

const statusStyle: Record<string, string> = {
  stable:   "bg-[#0d2b1e] text-[#3ecf8e] border-0",
  draft:    "bg-[#2d2510] text-[#f59e0b] border-0",
  archived: "bg-[#2a2a2a] text-[#71717a] border-0",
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
      <PageHeader
        title="Prompts"
        description="Manage and version your prompt library"
        action={
          <Link href="/app/prompts/new">
            <Button className="h-8 text-[12px] bg-[#3ecf8e] hover:bg-[#2db97d] text-white rounded-[6px] gap-1.5">
              <Plus className="w-3.5 h-3.5" /> New Prompt
            </Button>
          </Link>
        }
      />

      <div className="card-base p-4 mb-4">
        <div className="flex items-center gap-3">
          <div className="relative flex-1 max-w-sm">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#9ca3af]" />
            <Input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search prompts…"
              className="pl-8 h-8 text-[12px] border-[#2f2f2f] focus:border-[#3ecf8e] bg-[#2a2a2a] text-[#ededed]"
            />
          </div>
          {allTags.length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap">
              <Tag className="w-3.5 h-3.5 text-[#9ca3af]" />
              {allTags.map(tag => (
                <button
                  key={tag}
                  onClick={() => setActiveTag(activeTag === tag ? null : tag)}
                  className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors ${
                    activeTag === tag ? "bg-[#3ecf8e] text-white" : "bg-[#2a2a2a] text-[#71717a] hover:bg-[#333333]"
                  }`}
                >
                  {tag}
                </button>
              ))}
            </div>
          )}
          <span className="ml-auto text-[11px] text-[#9ca3af]">{filtered.length} prompt{filtered.length !== 1 ? "s" : ""}</span>
        </div>
      </div>

      <div className="card-base overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <div className="w-5 h-5 border-2 border-[#3ecf8e] border-t-transparent rounded-full animate-spin" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <div className="w-10 h-10 rounded-full bg-[#2a2a2a] flex items-center justify-center mb-3">
              <FileText className="w-5 h-5 text-[#52525b]" />
            </div>
            <p className="text-[13px] font-medium text-[#d4d4d8] mb-1">No prompts yet</p>
            <p className="text-[12px] text-[#52525b] mb-4">Create your first prompt to get started.</p>
            <Link href="/app/prompts/new">
              <Button className="h-7 text-[12px] bg-[#3ecf8e] hover:bg-[#2db97d] text-white gap-1.5">
                <Plus className="w-3.5 h-3.5" /> New Prompt
              </Button>
            </Link>
          </div>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="border-b border-[#2f2f2f]">
                {["Prompt", "Tags", "Status", "Versions", "Score trend", "Updated"].map(h => (
                  <th key={h} className="px-4 py-2.5 text-left text-[10px] font-semibold text-[#52525b] uppercase tracking-wide">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.map((p, i) => (
                <tr key={p.id} className={`border-b border-[#2a2a2a] hover:bg-[#2a2a2a] cursor-pointer ${i % 2 === 0 ? "" : "bg-[#1e1e1e]"}`}>
                  <td className="px-4 py-3">
                    <Link href={`/app/prompts/${p.slug}`} className="block">
                      <div className="text-[13px] font-medium text-[#ededed] hover:text-[#3ecf8e]">{p.name}</div>
                      <div className="text-[11px] font-mono text-[#52525b] mt-0.5">{p.slug}</div>
                    </Link>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex gap-1 flex-wrap">
                      {(p.tags ?? []).map(t => (
                        <span key={t} className="px-1.5 py-0.5 rounded text-[10px] bg-[#2a2a2a] text-[#71717a]">{t}</span>
                      ))}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <Badge className={`text-[10px] px-2 py-0.5 ${statusStyle[p.status]}`}>{p.status}</Badge>
                  </td>
                  <td className="px-4 py-3 text-[11px] text-[#6b7280]">{p.version_count}</td>
                  <td className="px-4 py-3">
                    {p.version_count > 1
                      ? <Sparkline values={Array.from({ length: Math.min(p.version_count, 6) }, (_, i) => 60 + Math.round(Math.random() * 30 + i * 2))} />
                      : <span className="text-[10px]" style={{ color: "#3f3f3f" }}>—</span>
                    }
                  </td>
                  <td className="px-4 py-3 text-[11px] text-[#6b7280]">{new Date(p.updated_at).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
