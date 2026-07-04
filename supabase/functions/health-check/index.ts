import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const BASE_URL = "https://api.lexio.studio";

interface CheckResult {
  endpoint: string;
  expected_status: number;
  actual_status: number;
  latency_ms: number;
  ok: boolean;
}

const CHECKS: { path: string; expected_status: number; headers?: Record<string, string> }[] = [
  { path: "/health", expected_status: 200 },
  { path: "/sdk/prompts", expected_status: 401, headers: { "x-api-key": "invalid" } },
  { path: "/sdk/quotas", expected_status: 401, headers: { "x-api-key": "invalid" } },
  { path: "/sdk/comparisons", expected_status: 401, headers: { "x-api-key": "invalid" } },
];

async function runCheck(check: typeof CHECKS[number]): Promise<CheckResult> {
  const url = `${BASE_URL}${check.path}`;
  const start = Date.now();
  let actual_status = 0;
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: check.headers ?? {},
    });
    actual_status = res.status;
  } catch {
    actual_status = 0;
  }
  return {
    endpoint: check.path,
    expected_status: check.expected_status,
    actual_status,
    latency_ms: Date.now() - start,
    ok: actual_status === check.expected_status,
  };
}

Deno.serve(async (_req) => {
  const results: CheckResult[] = await Promise.all(CHECKS.map(runCheck));
  const healthy = results.filter((r) => r.ok).length;
  const failed = results.length - healthy;
  const allHealthy = failed === 0;
  const checked_at = new Date().toISOString();

  const summary = { total: results.length, healthy, failed };

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const subject = allHealthy
    ? "✅ Lexio API — Daily Health Check (All OK)"
    : "🚨 Lexio API — Health Check FAILED";

  const { error } = await supabase
    .schema("private")
    .from("notifications")
    .insert({
      recipient_email: "sibimenon@icloud.com",
      type: "health_check.report",
      channel: "email",
      status: "pending",
      scheduled_at: checked_at,
      subject,
      template_key: "health_check_report",
      payload: { results, summary, checked_at },
    });

  if (error) {
    console.error("Failed to insert notification:", error.message);
  }

  return new Response(
    JSON.stringify({ ok: allHealthy, summary, results, checked_at }),
    { headers: { "Content-Type": "application/json" }, status: allHealthy ? 200 : 207 },
  );
});
