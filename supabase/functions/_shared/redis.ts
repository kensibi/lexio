const BASE = Deno.env.get("UPSTASH_REDIS_REST_URL")!;
const TOKEN = Deno.env.get("UPSTASH_REDIS_REST_TOKEN")!;

async function cmd(...args: (string | number)[]): Promise<unknown> {
  const res = await fetch(`${BASE}/${args.map(encodeURIComponent).join("/")}`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
  if (!res.ok) throw new Error(`Redis error ${res.status}`);
  const { result } = await res.json();
  return result;
}

export async function get(key: string): Promise<string | null> {
  return (await cmd("GET", key)) as string | null;
}

export async function set(key: string, value: string, exSeconds?: number): Promise<void> {
  if (exSeconds) await cmd("SET", key, value, "EX", exSeconds);
  else await cmd("SET", key, value);
}

export async function incr(key: string): Promise<number> {
  return (await cmd("INCR", key)) as number;
}

export async function expire(key: string, seconds: number): Promise<void> {
  await cmd("EXPIRE", key, seconds);
}

export async function del(key: string): Promise<void> {
  await cmd("DEL", key);
}

export async function evalScript(script: string, keys: string[], args: (string | number)[]): Promise<unknown> {
  const res = await fetch(`${BASE}/eval`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify([script, keys.length, ...keys, ...args]),
  });
  if (!res.ok) throw new Error(`Redis eval error ${res.status}`);
  const { result } = await res.json();
  return result;
}

export function env(): string {
  return Deno.env.get("ENVIRONMENT") ?? "production";
}
