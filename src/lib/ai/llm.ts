// Google Gemini over REST (no SDK). The key goes in a header, never in the URL,
// so it can't leak into logs.
//  - Embeddings: gemini-embedding-001, Matryoshka-truncated to 1536 dims, batched.
//  - Chat: JSON-mode generateContent (model configurable via GEMINI_MODEL).
import { env } from "../env";

export const EMBED_DIM = 1536;

/** Per-run usage counters, surfaced in the admin dashboard. */
export class Usage {
  calls = 0;
  tokens = 0;
}

async function gemini(path: string, body: unknown, timeoutMs: number) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${env.geminiBase}/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": env.geminiKey },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.ok) return res.json();
    const text = await res.text().catch(() => "");
    // Transient server errors: retry once. 429/404 are handled by the model fallback chain.
    if (res.status >= 500 && res.status !== 503 && attempt === 0) {
      await new Promise((r) => setTimeout(r, 1000));
      continue;
    }
    throw new Error(`gemini ${res.status}: ${text.slice(0, 300)}`);
  }
}

function parseJson<T>(raw: string): T {
  const cleaned = raw.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const m = cleaned.match(/[[{][\s\S]*[\]}]/);
    if (!m) throw new Error(`Gemini returned non-JSON: ${cleaned.slice(0, 200)}`);
    return JSON.parse(m[0]) as T;
  }
}

// Thinking is switched off for these short JSON tasks (faster, cheaper, and thinking
// tokens can't eat the output budget). Models that reject the setting are retried without it.
let thinkingSupported = true;

// Model fallback chain: GEMINI_MODEL first, then models with generous free-tier limits.
// A model that doesn't exist (404) is dropped for the life of the server; a busy (503)
// or rate-limited (429) model is skipped for this call only.
// (Pinned 2.5 versions are left out: Google no longer offers them to new API keys.)
const CHAIN = [...new Set([env.geminiModel, "gemini-flash-lite-latest", "gemini-flash-latest"])];
const missing = new Set<string>();
let lastModel: string | null = null;
export const lastModelUsed = () => lastModel;

export async function chatJSON<T>(system: string, user: string, usage: Usage, maxTokens = 900, timeoutMs = 20_000): Promise<T> {
  usage.calls++;
  const body = (withThinkingOff: boolean) => ({
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts: [{ text: user }] }],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: "application/json",
      maxOutputTokens: maxTokens * 2,
      ...(withThinkingOff ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
    },
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let data: any;
  let lastErr: Error | null = null;
  const started = Date.now();
  for (const model of CHAIN) {
    if (missing.has(model)) continue;
    if (Date.now() - started > timeoutMs) break;
    try {
      try {
        data = await gemini(`models/${model}:generateContent`, body(thinkingSupported), timeoutMs);
      } catch (e) {
        if (!thinkingSupported || !/gemini 400/.test((e as Error).message)) throw e;
        thinkingSupported = false;
        usage.calls++;
        data = await gemini(`models/${model}:generateContent`, body(false), timeoutMs);
      }
      lastModel = model;
      break;
    } catch (e) {
      lastErr = e as Error;
      const m = lastErr.message;
      if (/gemini 404/.test(m)) missing.add(model);
      if (!/gemini (404|429|503)/.test(m)) throw lastErr;
      usage.calls++;
    }
  }
  if (!data) throw lastErr ?? new Error("gemini: no model available");
  usage.tokens += data.usageMetadata?.totalTokenCount ?? 0;
  const text: string = (data.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("");
  return parseJson<T>(text || "{}");
}

/** Batch embeddings (up to 100 per request). */
export async function embedBatch(texts: string[], usage: Usage): Promise<number[][]> {
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += 100) {
    const batch = texts.slice(i, i + 100);
    usage.calls++;
    const data = await gemini(
      `models/${env.geminiEmbedModel}:batchEmbedContents`,
      {
        requests: batch.map((t) => ({
          model: `models/${env.geminiEmbedModel}`,
          content: { parts: [{ text: t.slice(0, 4000) }] },
          taskType: "SEMANTIC_SIMILARITY",
          outputDimensionality: EMBED_DIM,
        })),
      },
      20_000,
    );
    for (const e of data.embeddings ?? []) {
      const v = e.values as number[];
      if (!v || v.length !== EMBED_DIM) throw new Error(`unexpected embedding length ${v?.length}`);
      out.push(v.map((x) => Math.round(x * 1e6) / 1e6));
    }
  }
  return out;
}
