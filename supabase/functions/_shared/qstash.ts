const QSTASH_URL = "https://qstash.upstash.io/v2/publish";
const TOKEN = Deno.env.get("QSTASH_TOKEN")!;
const BASE_URL = Deno.env.get("SUPABASE_URL")!.replace("supabase.co", "supabase.co") + "/functions/v1";

export async function publish(
  functionName: string,
  body: unknown,
  opts?: { delay?: number; retries?: number; deduplicationId?: string },
): Promise<void> {
  const url = `${BASE_URL}/${functionName}`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${TOKEN}`,
    "Content-Type": "application/json",
    "Upstash-Forward-Authorization": `Bearer ${Deno.env.get("QSTASH_INTERNAL_SECRET")}`,
  };
  if (opts?.delay) headers["Upstash-Delay"] = `${opts.delay}s`;
  if (opts?.retries !== undefined) headers["Upstash-Retries"] = String(opts.retries);
  if (opts?.deduplicationId) headers["Upstash-Deduplication-Id"] = opts.deduplicationId;

  const res = await fetch(`${QSTASH_URL}/${encodeURIComponent(url)}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`QStash publish failed: ${await res.text()}`);
}

export function verifyQStashSignature(req: Request): boolean {
  const secret = Deno.env.get("QSTASH_INTERNAL_SECRET");
  if (!secret) return false;
  const incoming = req.headers.get("Authorization")?.replace("Bearer ", "");
  return incoming === secret;
}
