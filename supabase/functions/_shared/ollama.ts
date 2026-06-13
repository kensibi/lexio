export interface OllamaRequest {
  baseUrl: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  maxTokens?: number;
  temperature?: number;
}

export interface OllamaResult {
  output: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
}

export function getOllamaBaseUrl(): string {
  return Deno.env.get("OLLAMA_BASE_URL") ?? "http://localhost:11434";
}

export function getOllamaModel(): string {
  return Deno.env.get("OLLAMA_MODEL") ?? "phi3.5";
}

export function getOllamaSecret(): string | null {
  return Deno.env.get("OLLAMA_SECRET") ?? null;
}

export async function invokeOllama(req: OllamaRequest): Promise<OllamaResult> {
  const start = Date.now();
  const url = `${req.baseUrl}/v1/chat/completions`;

  const body = {
    model: req.model,
    messages: [
      { role: "system", content: req.systemPrompt },
      { role: "user", content: req.userPrompt },
    ],
    max_tokens: req.maxTokens ?? 256,
    temperature: req.temperature ?? 0,
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);

  let res: Response;
  try {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const secret = getOllamaSecret();
    if (secret) headers["Authorization"] = `Bearer ${secret}`;

    const caCert = Deno.env.get("OLLAMA_CA_CERT");
    const client = caCert
      ? Deno.createHttpClient({ caCerts: [caCert] })
      : undefined;

    res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
      // @ts-ignore — Deno-specific client option
      client,
    });
  } finally {
    clearTimeout(timeout);
  }

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Ollama returned ${res.status}: ${text}`);
  }

  const data = await res.json();
  const latencyMs = Date.now() - start;

  const output = String(data.choices?.[0]?.message?.content ?? "");
  const inputTokens = Number(data.usage?.prompt_tokens ?? 0);
  const outputTokens = Number(data.usage?.completion_tokens ?? 0);

  return { output, inputTokens, outputTokens, latencyMs };
}
