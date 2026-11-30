"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Info, RotateCw } from "lucide-react";
import { callFunction } from "@/lib/api";
import { createClient } from "@/lib/supabase";
import type { UsageRange, UsageResponse } from "@/types";
import { UsageChart } from "@/components/usage/UsageChart";
import { FailureBreakdown } from "@/components/usage/FailureBreakdown";
import { BreakdownTable, type BreakdownRow } from "@/components/usage/BreakdownTable";
import { RecentFailures } from "@/components/usage/RecentFailures";
import { fmtCount, fmtMs, fmtPercent } from "@/components/usage/format";

const RANGES: { id: UsageRange; label: string }[] = [
  { id: "24h", label: "Last 24 hours" },
  { id: "7d", label: "Last 7 days" },
  { id: "30d", label: "Last 30 days" },
];

type Scope = "sdk" | "all";

export default function ApiUsagePage() {
  const [range, setRange] = useState<UsageRange>("7d");
  const [scope, setScope] = useState<Scope>("sdk");
  const [keyId, setKeyId] = useState("");
  const [prompt, setPrompt] = useState("");
  const [data, setData] = useState<UsageResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // Filter choices are the organisation's full key and prompt lists (not the capped, ranked breakdowns),
  // so every key and prompt can be selected, including ones with no calls in the period.
  const [keyOptions, setKeyOptions] = useState<{ id: string; name: string }[]>([]);
  const [promptOptions, setPromptOptions] = useState<string[]>([]);
  const latest = useRef(0);

  useEffect(() => {
    const supabase = createClient();
    void (async () => {
      const [keys, prompts] = await Promise.all([
        supabase.schema("api" as never).from("my_api_keys").select("id, name, is_byok").order("name", { ascending: true }),
        supabase.schema("api" as never).from("my_prompts").select("slug").order("slug", { ascending: true }),
      ]);
      setKeyOptions(((keys.data ?? []) as { id: string; name: string; is_byok: boolean }[]).filter((k) => !k.is_byok).map((k) => ({ id: k.id, name: k.name })));
      setPromptOptions(((prompts.data ?? []) as { slug: string }[]).map((p) => p.slug));
    })();
  }, []);

  const load = useCallback(async () => {
    const ticket = ++latest.current;
    setLoading(true);
    setError(null);
    const qs = new URLSearchParams({ range, scope });
    if (keyId) qs.set("api_key_id", keyId);
    if (prompt) qs.set("prompt", prompt);
    try {
      const res = await callFunction<UsageResponse>(`dashboard/usage?${qs}`, undefined, "GET");
      if (ticket !== latest.current) return; // a newer request superseded this one
      setData(res);
    } catch (e) {
      if (ticket !== latest.current) return;
      setError(e instanceof Error ? e.message : "Could not load usage");
    } finally {
      if (ticket === latest.current) setLoading(false);
    }
  }, [range, scope, keyId, prompt]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- data fetch on filter change
    void load();
  }, [load]);

  const t = data?.totals;
  const noData = !!t && t.requests === 0;
  const hasFilter = !!keyId || !!prompt;

  const keyRows: BreakdownRow[] = (data?.by_key ?? []).map((k) => ({
    key: k.api_key_id ?? "none",
    name: k.api_key_id ? (k.name ?? "Unnamed key") : "Signed-in users (dashboard)",
    detail: k.key_prefix,
    requests: k.requests,
    failed: k.failed,
  }));
  const promptRows: BreakdownRow[] = (data?.by_prompt ?? []).map((p) => ({ key: p.slug, name: p.slug, requests: p.requests, failed: p.failed }));
  const routeRows: BreakdownRow[] = (data?.by_route ?? []).map((r) => ({ key: r.route, name: r.route, requests: r.requests, failed: r.failed, p95: r.p95_ms }));
  const sdkRows: BreakdownRow[] = (data?.by_sdk_version ?? []).map((s) => ({ key: s.sdk_version, name: s.sdk_version, requests: s.requests, failed: s.failed }));

  const selectCls =
    "h-9 rounded-[7px] border bg-transparent px-2.5 text-[13px] text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]";

  return (
    <div className="min-h-full">
      <div className="border-b px-4 py-5 sm:px-7" style={{ borderColor: "var(--panel-border)" }}>
        <h1 className="text-[20px] font-bold tracking-tight text-foreground">API usage</h1>
        <p className="mt-1 text-[13px]" style={{ color: "var(--text-soft)" }}>
          How many calls your API keys and SDKs made, how many succeeded, and why the rest failed.
        </p>
      </div>

      {/* One row of filters above everything they scope */}
      <div className="flex flex-wrap items-center gap-3 border-b px-4 py-3 sm:px-7" style={{ borderColor: "var(--panel-border)" }}>
        <select aria-label="Time range" className={selectCls} style={{ borderColor: "var(--panel-border)" }} value={range} onChange={(e) => setRange(e.target.value as UsageRange)}>
          {RANGES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
        </select>
        <select aria-label="Calls to include" className={selectCls} style={{ borderColor: "var(--panel-border)" }} value={scope} onChange={(e) => setScope(e.target.value as Scope)}>
          <option value="sdk">SDK and API-key calls</option>
          <option value="all">All API calls</option>
        </select>
        <select aria-label="API key" className={selectCls} style={{ borderColor: "var(--panel-border)" }} value={keyId} onChange={(e) => setKeyId(e.target.value)}>
          <option value="">All keys</option>
          {keyOptions.map((k) => <option key={k.id} value={k.id}>{k.name || "Unnamed key"}</option>)}
        </select>
        <select aria-label="Prompt" className={selectCls} style={{ borderColor: "var(--panel-border)" }} value={prompt} onChange={(e) => setPrompt(e.target.value)}>
          <option value="">All prompts</option>
          {promptOptions.map((slug) => <option key={slug} value={slug}>{slug}</option>)}
        </select>
        {hasFilter && (
          <button type="button" onClick={() => { setKeyId(""); setPrompt(""); }} className="text-[13px] underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]" style={{ color: "var(--text-soft)" }}>
            Clear filters
          </button>
        )}
      </div>

      <div className="space-y-5 p-4 sm:p-7">
        {error && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border p-4 text-[13px]" style={{ borderColor: "var(--usage-bad)", background: "var(--layer-base)" }}>
            <span className="text-foreground">Could not load usage: {error}</span>
            <button type="button" onClick={() => void load()} className="inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1 text-[12px] font-medium text-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]" style={{ borderColor: "var(--panel-border)" }}>
              <RotateCw className="h-3.5 w-3.5" aria-hidden /> Try again
            </button>
          </div>
        )}

        {!data && loading && <p className="py-16 text-center text-[13px]" style={{ color: "var(--text-soft)" }}>Loading usage…</p>}

        {data && t && (
          <div className="space-y-5 transition-opacity" style={{ opacity: loading ? 0.5 : 1 }} aria-busy={loading}>
            {noData && !hasFilter ? (
              <section className="rounded-[10px] border p-8 text-center" style={{ background: "var(--layer-base)", borderColor: "var(--panel-border)" }}>
                <h2 className="text-[15px] font-semibold text-foreground">No API calls in this period</h2>
                <p className="mx-auto mt-2 max-w-[52ch] text-[13px]" style={{ color: "var(--text-soft)" }}>
                  Calls made with an API key show up here within a minute. Create a key under Settings, then fetch a prompt with the SDK or the REST API.
                </p>
              </section>
            ) : (
              <>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-[10px] border p-5 lg:col-span-1" style={{ background: "var(--layer-base)", borderColor: "var(--panel-border)" }}>
                    <p className="text-[12px]" style={{ color: "var(--text-soft)" }}>Success rate</p>
                    <p className="mt-2 text-[48px] font-semibold leading-none text-foreground">{fmtPercent(t.requests ? t.succeeded / t.requests : null)}</p>
                    <p className="mt-2 text-[12px]" style={{ color: "var(--text-soft)" }}>{fmtCount(t.succeeded)} of {fmtCount(t.requests)} requests</p>
                  </div>
                  <Stat label="Requests" value={fmtCount(t.requests)} />
                  <Stat label="Failed" value={fmtCount(t.failed)} sub={t.failed ? `${fmtCount(t.failed_by.server)} on our side` : "None"} />
                  <Stat label="Response time" value={fmtMs(data.latency.p50_ms)} sub={`Slowest 5%: ${fmtMs(data.latency.p95_ms)}`} />
                </div>

                <UsageChart series={data.series} bucket={data.range.bucket} refreshing={loading} />

                <div className="grid gap-5 xl:grid-cols-2">
                  <FailureBreakdown totals={t} />
                  <RecentFailures rows={data.recent_failures} />
                </div>

                <div className="grid gap-5 xl:grid-cols-2">
                  <BreakdownTable title="By API key" nameHeader="Key" rows={keyRows} emptyText="No calls from a known key in this period." />
                  <BreakdownTable title="By prompt" nameHeader="Prompt" rows={promptRows} emptyText="No calls named a prompt in this period." />
                  <BreakdownTable title="By endpoint" nameHeader="Endpoint" rows={routeRows} showP95 emptyText="No calls in this period." />
                  <BreakdownTable title="By SDK version" nameHeader="Version" rows={sdkRows} emptyText="No SDK version was reported. Update to the latest SDK to see it here." />
                </div>

                <p className="flex items-start gap-2 text-[12px]" style={{ color: "var(--text-soft)" }}>
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                  Only calls made with one of your valid keys, or by signed-in users of your organisation, are counted. Calls with a wrong, revoked or unknown key can&apos;t be tied to your organisation, so they don&apos;t appear here. Daily figures are UTC days.
                </p>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-[10px] border p-5" style={{ background: "var(--layer-base)", borderColor: "var(--panel-border)" }}>
      <p className="text-[12px]" style={{ color: "var(--text-soft)" }}>{label}</p>
      <p className="mt-2 text-[28px] font-semibold leading-none text-foreground">{value}</p>
      {sub && <p className="mt-2 text-[12px]" style={{ color: "var(--text-soft)" }}>{sub}</p>}
    </div>
  );
}
