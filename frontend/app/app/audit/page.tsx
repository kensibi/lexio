"use client";

import { useState, useEffect } from "react";
import { PageHeader } from "@/components/layout/PageHeader";
import { createClient } from "@/lib/supabase";

interface AuditEntry {
  recorded_at: string;
  actor_email: string | null;
  action: string;
  table_name: string;
  record_id: string | null;
  new_values: Record<string, unknown> | null;
}

interface AuditEventRow {
  created_at: string;
  actor_type: string;
  actor_email?: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  after: Record<string, unknown> | null;
}

const ACTION_STYLES: Record<string, { bg: string; color: string }> = {
  INSERT: { bg: "rgba(34,197,94,0.1)",  color: "#22c55e" },
  UPDATE: { bg: "rgba(234,179,8,0.1)",  color: "#eab308" },
  DELETE: { bg: "rgba(204,75,75,0.1)",  color: "#cc4b4b" },
};

const GREEN = ACTION_STYLES.INSERT;
const AMBER = ACTION_STYLES.UPDATE;
const RED = ACTION_STYLES.DELETE;

// Badge style for dotted event actions such as "prompt.create" or
// "api_key.revoke"; falls back to the legacy INSERT/UPDATE/DELETE styles.
function actionStyle(action: string) {
  if (ACTION_STYLES[action]) return ACTION_STYLES[action];
  const verb = action.split(".").pop() ?? "";
  if (/^create/.test(verb)) return GREEN;
  if (/^(promote|update|rotate)/.test(verb)) return AMBER;
  if (/^(delete|revoke|remove)/.test(verb)) return RED;
  return { bg: "rgba(255,255,255,0.06)", color: "#a0a0c0" };
}

// Strip the tense suffix so "prompt.create" and "prompt.created" compare equal.
const normAction = (a: string) => a.replace(/(ed|e|d)$/, "");

// One user action often yields both a trigger log row ("prompt.created", with
// the real actor email) and a backend event row ("prompt.create"). Drop the
// event row when a log row for the same record and action exists within 3s.
const DUP_WINDOW_MS = 3000;
function dropDuplicateEvents(logRows: AuditEntry[], evRows: AuditEntry[]): AuditEntry[] {
  return evRows.filter((ev) => {
    if (!ev.record_id) return true;
    const t = new Date(ev.recorded_at).getTime();
    return !logRows.some(
      (l) =>
        l.record_id === ev.record_id &&
        normAction(l.action) === normAction(ev.action) &&
        Math.abs(new Date(l.recorded_at).getTime() - t) <= DUP_WINDOW_MS,
    );
  });
}

export default function AuditLogPage() {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const supabase = createClient();
    // Two sources: legacy DB-trigger rows (my_audit_log) and backend-recorded
    // events (my_audit_events, e.g. api_key.create). The latter is owner/admin
    // only, so a failure there must not hide the former.
    Promise.all([
      supabase
        .schema("api" as never)
        .from("my_audit_log")
        .select("*")
        .order("recorded_at", { ascending: false })
        .limit(200),
      supabase
        .schema("api" as never)
        .from("my_audit_events")
        .select("*")
        .order("created_at" as never, { ascending: false })
        .limit(200),
    ]).then(([logRes, evRes]) => {
      if (logRes.error) {
        setError(logRes.error.message);
      }
      const logRows = (logRes.data ?? []) as unknown as AuditEntry[];
      const evRows = ((evRes.data ?? []) as unknown as AuditEventRow[]).map((e): AuditEntry => ({
        recorded_at: e.created_at,
        actor_email: e.actor_email ?? (e.actor_type === "api_key" ? "API key" : e.actor_type),
        action: e.action,
        table_name: e.entity_type,
        record_id: e.entity_id,
        new_values: e.after,
      }));
      const merged = [...logRows, ...dropDuplicateEvents(logRows, evRows)]
        .sort((a, b) => new Date(b.recorded_at).getTime() - new Date(a.recorded_at).getTime())
        .slice(0, 200);
      setEntries(merged);
      setLoading(false);
    });
  }, []);

  return (
    <div className="p-6 animate-fade-in">
      <PageHeader
        title="Audit Log"
        description="A record of all actions taken within your organisation"
      />

      {error && (
        <p className="mb-4 text-[12px] px-4 py-2.5 rounded border" style={{ borderColor: "#4a2020", background: "rgba(204,75,75,0.08)", color: "#cc4b4b" }}>
          Failed to load audit log: {error}
        </p>
      )}

      <div className="card-base overflow-x-auto">
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <div className="w-5 h-5 border-2 border-t-transparent rounded-full animate-spin" style={{ borderColor: "var(--primary)", borderTopColor: "transparent" }} />
          </div>
        ) : entries.length === 0 ? (
          <p className="text-center py-16 text-[13px]" style={{ color: "#5a5a7a" }}>No audit events found.</p>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="border-b" style={{ borderColor: "rgba(255,255,255,0.06)" }}>
                {["Time", "Actor", "Action", "Table", "Record ID"].map(h => (
                  <th key={h} className="px-4 py-2 text-left text-[10px] font-semibold uppercase tracking-wide" style={{ color: "#606080" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {entries.map((e, i) => {
                const style = actionStyle(e.action);
                return (
                  <tr key={i} className="border-b" style={{ borderColor: "rgba(255,255,255,0.04)", background: i % 2 === 0 ? "transparent" : "rgba(14,15,26,0.4)" }}>
                    <td className="px-4 py-3 text-[12px] font-mono whitespace-nowrap" style={{ color: "#7878a0" }}>
                      {new Date(e.recorded_at).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-[12px]" style={{ color: "#d0d0f0" }}>
                      {e.actor_email ?? "—"}
                    </td>
                    <td className="px-4 py-3">
                      <span className="text-[11px] px-2 py-0.5 rounded-full font-medium" style={{ background: style.bg, color: style.color }}>
                        {e.action}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-[12px] font-mono" style={{ color: "#a0a0c0" }}>
                      {e.table_name}
                    </td>
                    <td className="px-4 py-3 text-[12px] font-mono" style={{ color: "#7878a0" }}>
                      {e.record_id ? (
                        <span title={e.record_id}>{e.record_id.slice(0, 8)}…</span>
                      ) : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
