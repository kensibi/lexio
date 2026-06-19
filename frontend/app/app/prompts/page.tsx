"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Clock,
  FileText,
  GitBranch,
  Plus,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { createClient } from "@/lib/supabase";
import type { Comparison, ComparisonResult, Prompt, PromptVersion } from "@/types";

type PromptMetrics = {
  score: number | null;
  latencyMs: number | null;
  runs: number;
  costUsd: number;
};

function statusMeta(status: Prompt["status"]) {
  if (status === "stable") return { label: "prod", bg: "rgba(0,212,168,0.10)", fg: "#00d4a8" };
  if (status === "archived") return { label: "archived", bg: "rgba(90,106,138,0.12)", fg: "#5a6a8a" };
  return { label: "dev", bg: "rgba(124,111,222,0.12)", fg: "#7c6fde" };
}

function formatUpdated(date: string) {
  const then = new Date(date).getTime();
  const diff = Math.max(0, Date.now() - then);
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 60) return `${Math.max(1, minutes)}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function scoreColor(score: number | null) {
  if (score == null) return "var(--text-subtle)";
  if (score >= 90) return "#00d4a8";
  if (score >= 80) return "#f59e0b";
  return "#ef4444";
}

function formatScore(score: number | null) {
  return score == null ? "-" : `${Math.round(score)}%`;
}

function avg(values: number[]) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

export default function PromptsPage() {
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [versions, setVersions] = useState<PromptVersion[]>([]);
  const [comparisons, setComparisons] = useState<Comparison[]>([]);
  const [results, setResults] = useState<ComparisonResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<"overview" | "versions" | "test">("overview");

  useEffect(() => {
    const supabase = createClient();

    Promise.all([
      supabase.schema("api" as never).from("my_prompts").select("*").order("updated_at", { ascending: false }),
      supabase.schema("api" as never).from("my_prompt_versions").select("*").order("version_number" as never, { ascending: false }),
      supabase.schema("api" as never).from("my_comparisons").select("*").order("created_at" as never, { ascending: false }),
      supabase.schema("api" as never).from("my_comparison_results").select("*").order("created_at" as never, { ascending: false }),
    ]).then(([promptsRes, versionsRes, comparisonsRes, resultsRes]) => {
      const promptRows = (promptsRes.data ?? []) as Prompt[];
      setPrompts(promptRows);
      setVersions((versionsRes.data ?? []) as PromptVersion[]);
      setComparisons((comparisonsRes.data ?? []) as Comparison[]);
      setResults((resultsRes.data ?? []) as ComparisonResult[]);
      setSelectedId(promptRows[0]?.id ?? null);
      setLoading(false);
    });
  }, []);

  const latestVersionByPrompt = useMemo(() => {
    const map = new Map<string, PromptVersion>();
    for (const version of versions) {
      const current = map.get(version.prompt_id);
      if (!current || version.version_number > current.version_number) map.set(version.prompt_id, version);
    }
    return map;
  }, [versions]);

  const promptIdByVersionId = useMemo(() => {
    const map = new Map<string, string>();
    for (const version of versions) map.set(version.id, version.prompt_id);
    return map;
  }, [versions]);

  const resultRowsByComparisonId = useMemo(() => {
    const map = new Map<string, ComparisonResult[]>();
    for (const result of results) {
      const list = map.get(result.comparison_id) ?? [];
      list.push(result);
      map.set(result.comparison_id, list);
    }
    return map;
  }, [results]);

  const metricsByPrompt = useMemo(() => {
    const grouped = new Map<string, ComparisonResult[]>();

    for (const comparison of comparisons) {
      if (!comparison.prompt_version_id) continue;
      const promptId = promptIdByVersionId.get(comparison.prompt_version_id);
      if (!promptId) continue;
      const comparisonResults = resultRowsByComparisonId.get(comparison.id) ?? [];
      grouped.set(promptId, [...(grouped.get(promptId) ?? []), ...comparisonResults]);
    }

    const metrics = new Map<string, PromptMetrics>();
    for (const [promptId, rows] of grouped) {
      const scores = rows
        .map(row => row.composite_score)
        .filter((value): value is number => value != null)
        .map(value => value * 100);
      const latencies = rows
        .map(row => row.latency_ms)
        .filter((value): value is number => value != null);
      const costUsd = rows.reduce((sum, row) => sum + Number(row.cost_usd ?? 0), 0);
      metrics.set(promptId, {
        score: avg(scores),
        latencyMs: avg(latencies),
        runs: rows.length,
        costUsd,
      });
    }

    return metrics;
  }, [comparisons, promptIdByVersionId, resultRowsByComparisonId]);

  const filtered = useMemo(() => prompts.filter(prompt => {
    const query = search.trim().toLowerCase();
    if (!query) return true;
    const latestVersion = latestVersionByPrompt.get(prompt.id);
    return [
      prompt.name,
      prompt.slug,
      prompt.description ?? "",
      latestVersion?.model_hint ?? "",
      ...(prompt.tags ?? []),
    ].some(value => value.toLowerCase().includes(query));
  }), [latestVersionByPrompt, prompts, search]);

  const selected = selectedId === null
    ? null
    : filtered.find(prompt => prompt.id === selectedId) ?? filtered[0] ?? null;
  const allScores = Array.from(metricsByPrompt.values())
    .map(metric => metric.score)
    .filter((value): value is number => value != null);
  const avgScore = avg(allScores);
  const prodCount = prompts.filter(prompt => prompt.status === "stable").length;
  const totalRuns = Array.from(metricsByPrompt.values()).reduce((sum, metric) => sum + metric.runs, 0);

  function getPromptMetrics(prompt: Prompt): PromptMetrics {
    return metricsByPrompt.get(prompt.id) ?? { score: null, latencyMs: null, runs: 0, costUsd: 0 };
  }

  return (
    <div className="flex min-h-full animate-fade-in overflow-hidden">
      <section className="min-w-0 flex-1 overflow-y-auto">
        <div className="border-b px-4 py-5 sm:px-7" style={{ borderColor: "var(--panel-border)" }}>
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h1 className="text-[20px] font-bold tracking-tight text-foreground">Prompt Registry</h1>
              <p className="mt-1 text-[13px]" style={{ color: "var(--text-soft)" }}>
                Version, test and deploy your prompt templates.
              </p>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative w-full sm:w-[260px]">
                <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2" style={{ color: "var(--text-subtle)" }} />
                <Input
                  value={search}
                  onChange={event => setSearch(event.target.value)}
                  placeholder="Search registry"
                  className="h-9 rounded-[7px] pl-9 text-[12px]"
                  style={{ background: "var(--layer-base)", borderColor: "var(--panel-border)", color: "var(--foreground)" }}
                />
              </div>
              <Link
                href="/app/prompts/new"
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-[7px] px-4 text-[12px] font-bold transition-opacity hover:opacity-90"
                style={{ background: "var(--primary)", color: "var(--background)" }}
              >
                <Plus className="h-3.5 w-3.5" />
                New
              </Link>
            </div>
          </div>
        </div>

        <div className="grid gap-3 border-b p-4 sm:grid-cols-2 sm:p-7 lg:grid-cols-4" style={{ borderColor: "var(--panel-border)" }}>
          {[
            { label: "Prompts", value: String(prompts.length), sub: `${filtered.length} visible`, icon: FileText },
            { label: "Prod", value: String(prodCount), sub: "stable deployments", icon: ShieldCheck },
            { label: "Quality", value: formatScore(avgScore), sub: allScores.length ? "avg comparison score" : "no scored runs", icon: CheckCircle2, accent: true },
            { label: "Runs", value: String(totalRuns), sub: "comparison results", icon: GitBranch },
          ].map(metric => {
            const Icon = metric.icon;
            return (
              <div key={metric.label} className="rounded-[9px] border p-4" style={{ background: "var(--layer-base)", borderColor: "var(--panel-border)" }}>
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-[11px]" style={{ color: "var(--text-soft)" }}>{metric.label}</span>
                  <Icon className="h-4 w-4" style={{ color: metric.accent ? "#00d4a8" : "var(--text-subtle)" }} />
                </div>
                <div className="font-mono text-[24px] font-bold leading-none" style={{ color: metric.accent ? scoreColor(avgScore) : "var(--foreground)" }}>
                  {loading ? "-" : metric.value}
                </div>
                <p className="mt-2 text-[11px]" style={{ color: "var(--text-subtle)" }}>{metric.sub}</p>
              </div>
            );
          })}
        </div>

        <div className="p-4 sm:p-7">
          {loading ? (
            <div className="flex min-h-[260px] items-center justify-center">
              <div className="h-5 w-5 animate-spin rounded-full border-2 border-[#00d4a8] border-t-transparent" />
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex min-h-[320px] flex-col items-center justify-center rounded-[9px] border text-center" style={{ background: "var(--layer-base)", borderColor: "var(--panel-border)" }}>
              <FileText className="mb-4 h-9 w-9" style={{ color: "var(--text-subtle)" }} />
              <p className="text-[14px] font-semibold text-foreground">No prompts found</p>
              <p className="mt-1 max-w-xs text-[12px]" style={{ color: "var(--text-soft)" }}>
                Adjust search or create a prompt to start building the registry.
              </p>
            </div>
          ) : (
            <div className="overflow-hidden rounded-[9px] border" style={{ background: "var(--layer-lowest)", borderColor: "var(--panel-border)" }}>
              <div className="hidden grid-cols-[minmax(240px,1.5fr)_90px_minmax(130px,0.8fr)_80px_110px] border-b px-4 py-3 text-[10px] font-bold uppercase tracking-[0.08em] md:grid" style={{ color: "var(--text-subtle)", borderColor: "var(--panel-border)" }}>
                <span>Prompt</span>
                <span>Version</span>
                <span>Model</span>
                <span>Score</span>
                <span>Updated</span>
              </div>
              <div className="divide-y" style={{ borderColor: "var(--panel-border)" }}>
                {filtered.map(prompt => {
                  const status = statusMeta(prompt.status);
                  const active = selected?.id === prompt.id;
                  const latestVersion = latestVersionByPrompt.get(prompt.id);
                  const metrics = getPromptMetrics(prompt);
                  return (
                    <button
                      key={prompt.id}
                      type="button"
                      onClick={() => {
                        setSelectedId(prompt.id);
                        setTab("overview");
                      }}
                      className="grid w-full gap-3 px-4 py-4 text-left transition-colors hover:bg-primary/5 md:grid-cols-[minmax(240px,1.5fr)_90px_minmax(130px,0.8fr)_80px_110px] md:items-center"
                      style={{
                        background: active ? "rgba(0,212,168,0.035)" : "transparent",
                        boxShadow: active ? "inset 3px 0 0 #00d4a8" : "inset 3px 0 0 transparent",
                      }}
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-mono text-[13px] font-semibold text-foreground">{prompt.slug}</span>
                        <span className="mt-1 block truncate text-[11px]" style={{ color: "var(--text-soft)" }}>
                          {prompt.description || prompt.name}
                        </span>
                        <span className="mt-2 inline-flex rounded-full px-2 py-0.5 font-mono text-[9px] font-semibold md:hidden" style={{ background: status.bg, color: status.fg }}>
                          {status.label}
                        </span>
                      </span>
                      <span className="font-mono text-[12px]" style={{ color: "var(--text-soft)" }}>v{latestVersion?.version_number ?? prompt.version_count}</span>
                      <span className="flex items-center gap-2 font-mono text-[11px]" style={{ color: latestVersion?.model_hint ? "#74aa9c" : "var(--text-subtle)" }}>
                        <span className="h-1.5 w-1.5 rounded-full bg-current" />
                        {latestVersion?.model_hint ?? "-"}
                      </span>
                      <span className="font-mono text-[13px] font-bold" style={{ color: scoreColor(metrics.score) }}>{formatScore(metrics.score)}</span>
                      <span className="flex items-center gap-1.5 text-[11px]" style={{ color: "var(--text-soft)" }}>
                        <Clock className="h-3 w-3" />
                        {formatUpdated(prompt.updated_at)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </section>

      {!selected && !loading && (
        <aside className="hidden w-[360px] flex-none border-l xl:flex xl:items-center xl:justify-center" style={{ background: "var(--layer-low)", borderColor: "var(--panel-border)" }}>
          <div className="px-6 text-center">
            <FileText className="mx-auto mb-3 h-8 w-8" style={{ color: "var(--text-subtle)" }} />
            <p className="text-[13px] font-semibold text-foreground">No prompt selected</p>
            <p className="mt-1 text-[11px]" style={{ color: "var(--text-soft)" }}>Select a prompt from the list to view details.</p>
          </div>
        </aside>
      )}
      {selected && (
        <aside className="hidden w-[360px] flex-none overflow-y-auto border-l xl:block" style={{ background: "var(--layer-low)", borderColor: "var(--panel-border)" }}>
          <div className="flex items-center justify-between border-b px-5 py-4" style={{ borderColor: "var(--panel-border)" }}>
            <div className="min-w-0">
              <p className="truncate font-mono text-[13px] font-bold text-foreground">{selected.slug}</p>
              <p className="mt-1 text-[11px]" style={{ color: "var(--text-soft)" }}>Prompt detail</p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedId(null)}
              className="rounded-[6px] p-1.5 transition-colors hover:bg-primary/10"
              aria-label="Close prompt detail"
            >
              <X className="h-4 w-4" style={{ color: "var(--text-soft)" }} />
            </button>
          </div>

          {(() => {
            const selectedVersions = versions
              .filter(version => version.prompt_id === selected.id)
              .sort((a, b) => b.version_number - a.version_number);
            const latestVersion = selectedVersions[0];
            const selectedMetrics = getPromptMetrics(selected);
            const selectedVersionIds = new Set(selectedVersions.map(version => version.id));
            const selectedComparisons = comparisons.filter(comparison =>
              comparison.prompt_version_id != null && selectedVersionIds.has(comparison.prompt_version_id)
            );
            const selectedResults = selectedComparisons.flatMap(comparison => resultRowsByComparisonId.get(comparison.id) ?? []);

            return (
              <div className="space-y-4 p-5">
                <div className="rounded-[9px] border p-5 text-center" style={{ background: "var(--layer-base)", borderColor: "var(--panel-border)" }}>
                  <div className="mx-auto mb-4 grid h-24 w-24 place-items-center rounded-full border" style={{ borderColor: scoreColor(selectedMetrics.score), color: scoreColor(selectedMetrics.score) }}>
                    <span className="font-mono text-[26px] font-bold">{formatScore(selectedMetrics.score)}</span>
                  </div>
                  <p className="text-[13px] font-semibold text-foreground">Judge score</p>
                  <p className="mt-1 text-[11px]" style={{ color: "var(--text-soft)" }}>
                    {selectedMetrics.runs ? `${selectedMetrics.runs} comparison result${selectedMetrics.runs === 1 ? "" : "s"}` : "No scored comparison results"}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  {[
                    ["Status", statusMeta(selected.status).label],
                    ["Version", latestVersion ? `v${latestVersion.version_number}` : `v${selected.version_count}`],
                    ["Model", latestVersion?.model_hint ?? "-"],
                    ["Latency", selectedMetrics.latencyMs == null ? "-" : `${Math.round(selectedMetrics.latencyMs)}ms`],
                  ].map(([label, value]) => (
                    <div key={label} className="rounded-[8px] border p-3" style={{ background: "var(--layer-base)", borderColor: "var(--panel-border)" }}>
                      <p className="text-[10px] uppercase tracking-[0.08em]" style={{ color: "var(--text-subtle)" }}>{label}</p>
                      <p className="mt-1 truncate font-mono text-[12px] font-semibold text-foreground">{value}</p>
                    </div>
                  ))}
                </div>

                <div className="flex rounded-[7px] border p-1" style={{ background: "var(--layer-base)", borderColor: "var(--panel-border)" }}>
                  {(["overview", "versions", "test"] as const).map(item => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => setTab(item)}
                      className="flex-1 rounded-[5px] px-2 py-1.5 text-[11px] font-semibold capitalize transition-colors"
                      style={{
                        background: tab === item ? "rgba(0,212,168,0.10)" : "transparent",
                        color: tab === item ? "#00d4a8" : "var(--text-soft)",
                      }}
                    >
                      {item}
                    </button>
                  ))}
                </div>

                {tab === "overview" && (
                  <div className="space-y-3">
                    <div className="rounded-[9px] border p-4" style={{ background: "var(--layer-base)", borderColor: "var(--panel-border)" }}>
                      <p className="mb-2 text-[10px] uppercase tracking-[0.08em]" style={{ color: "var(--text-subtle)" }}>Description</p>
                      <p className="text-[12px] leading-5" style={{ color: "var(--text-soft)" }}>
                        {selected.description || "No description provided for this prompt yet."}
                      </p>
                    </div>
                    <div className="rounded-[9px] border p-4" style={{ background: "var(--layer-base)", borderColor: "var(--panel-border)" }}>
                      <p className="mb-2 text-[10px] uppercase tracking-[0.08em]" style={{ color: "var(--text-subtle)" }}>Latest version note</p>
                      <p className="text-[12px] leading-5" style={{ color: "var(--text-soft)" }}>
                        {latestVersion?.change_note || "No change note recorded."}
                      </p>
                    </div>
                  </div>
                )}

                {tab === "versions" && (
                  <div className="rounded-[9px] border" style={{ background: "var(--layer-base)", borderColor: "var(--panel-border)" }}>
                    {selectedVersions.length === 0 ? (
                      <div className="px-4 py-5 text-[12px]" style={{ color: "var(--text-soft)" }}>No versions found.</div>
                    ) : selectedVersions.slice(0, 5).map(version => (
                      <div key={version.id} className="flex items-center justify-between gap-4 border-b px-4 py-3 last:border-b-0" style={{ borderColor: "var(--panel-border)" }}>
                        <div className="min-w-0">
                          <p className="font-mono text-[12px] font-semibold text-foreground">v{version.version_number}</p>
                          <p className="truncate text-[10px]" style={{ color: "var(--text-soft)" }}>{version.change_note || "No change note"}</p>
                        </div>
                        <span className="font-mono text-[11px]" style={{ color: version.is_stable ? "#00d4a8" : "var(--text-soft)" }}>
                          {version.is_stable ? "stable" : version.label}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {tab === "test" && (
                  <div className="space-y-3">
                    <div className="rounded-[9px] border p-4" style={{ background: "var(--layer-base)", borderColor: "var(--panel-border)" }}>
                      <p className="mb-3 text-[10px] uppercase tracking-[0.08em]" style={{ color: "var(--text-subtle)" }}>Recent comparison results</p>
                      {selectedResults.length === 0 ? (
                        <p className="text-[12px]" style={{ color: "var(--text-soft)" }}>No comparison results found for this prompt.</p>
                      ) : selectedResults.slice(0, 5).map(result => (
                        <div key={result.id} className="mb-3 flex items-center justify-between gap-3 last:mb-0">
                          <span className="truncate font-mono text-[11px] text-foreground">{result.model_id}</span>
                          <span className="font-mono text-[11px] font-bold" style={{ color: scoreColor(result.composite_score == null ? null : result.composite_score * 100) }}>
                            {formatScore(result.composite_score == null ? null : result.composite_score * 100)}
                          </span>
                        </div>
                      ))}
                    </div>
                    <Link
                      href="/app/compare"
                      className="flex h-10 items-center justify-center rounded-[7px] text-[13px] font-bold transition-opacity hover:opacity-90"
                      style={{ background: "var(--primary)", color: "var(--background)" }}
                    >
                      Run new test
                    </Link>
                  </div>
                )}
              </div>
            );
          })()}
        </aside>
      )}
    </div>
  );
}
