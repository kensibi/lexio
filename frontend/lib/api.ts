import { createClient } from "./supabase";

const LEXIO_API_URL = (process.env.NEXT_PUBLIC_LEXIO_API_URL ?? "https://api.lexio.studio").replace(/\/$/, "");

export async function callFunction<T = unknown>(
  name: string,
  body?: unknown,
  method: "POST" | "GET" | "DELETE" = "POST",
): Promise<T> {
  const supabase = createClient();
  const { data: { session } } = await supabase.auth.getSession();

  let res: Response;
  const url = `${LEXIO_API_URL}/${name}`;
  try {
    res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${session?.access_token ?? ""}`,
        "Content-Type": "application/json",
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    throw new Error(`Could not reach Lexio API at ${LEXIO_API_URL}. ${(error as Error).message}`);
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error((err as { error?: string }).error ?? `${name} failed: ${res.status}`);
  }
  return res.json() as T;
}
