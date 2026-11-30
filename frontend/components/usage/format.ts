import type { UsageFailedBy } from "@/types";

/** Whole numbers in full under 10,000, compact above (12.9K, 1.2M). */
export function fmtCount(n: number): string {
  if (n < 10_000) return n.toLocaleString();
  if (n < 1_000_000) return `${trim((n / 1_000).toFixed(1))}K`;
  return `${trim((n / 1_000_000).toFixed(1))}M`;
}

function trim(s: string): string {
  return s.replace(/\.0$/, "");
}

/** 0..1 → "98.5%"; null (no requests) → an en dash. */
export function fmtPercent(rate: number | null): string {
  if (rate == null) return "–";
  const pct = rate * 100;
  if (pct >= 99.95 && rate < 1) return "99.9%"; // never round a failure up to "100%"
  return `${trim(pct.toFixed(1))}%`;
}

/** Failure rate for a table cell: never shows "0%" while failures exist. */
export function fmtFailRate(failed: number, requests: number): string {
  if (!requests) return "–";
  if (failed > 0 && failed / requests < 0.001) return "<0.1%";
  return fmtPercent(failed / requests);
}

/** Share of `part` in `whole` as a 0..100 number (0 when whole is 0). */
export function share(part: number, whole: number): number {
  return whole > 0 ? (part / whole) * 100 : 0;
}

export function fmtMs(ms: number | null): string {
  if (ms == null) return "–";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

/** Axis label for a bucket start (an ISO UTC string). Days are UTC days (that is how the database buckets them), so they are formatted in UTC; hours are shown in local time. */
export function fmtBucket(t: string, bucket: "hour" | "day"): string {
  const d = new Date(t);
  if (bucket === "day") return d.toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
  return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
}

/** Longer label for tooltips and the table view. */
export function fmtBucketLong(t: string, bucket: "hour" | "day"): string {
  const d = new Date(t);
  if (bucket === "day") return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  return `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}, ${d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false })}`;
}

export function fmtDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

/** Exact UTC time for a `title` attribute. */
export function utcTitle(iso: string): string {
  return `${new Date(iso).toISOString().replace("T", " ").replace(/\.\d+Z$/, "")} UTC`;
}

export type FailureClass = keyof UsageFailedBy;

export const FAILURE_CLASSES: { id: FailureClass; label: string; hint: string }[] = [
  { id: "auth", label: "Not allowed", hint: "401 or 403: the key was rejected, lacks the needed scope, or is restricted to other prompts." },
  { id: "rate_limited", label: "Rate limited", hint: "429: too many requests in a minute. Retry after a short wait." },
  { id: "client", label: "Bad request or not found", hint: "Other 4xx: the request was invalid, or the prompt or version does not exist." },
  { id: "server", label: "Lexio error", hint: "5xx: something failed on our side. These are safe to retry." },
];

/** The failure class a status code belongs to, mirroring the database function. */
export function classOfStatus(status: number): FailureClass | null {
  if (status < 400) return null;
  if (status === 401 || status === 403) return "auth";
  if (status === 429) return "rate_limited";
  if (status < 500) return "client";
  return "server";
}

export function labelOfStatus(status: number): string {
  const cls = classOfStatus(status);
  return cls ? FAILURE_CLASSES.find((c) => c.id === cls)!.label : "OK";
}
