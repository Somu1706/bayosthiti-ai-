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
    // Free-tier rate limits: back off once, then give up (caller falls back).
    if ((res.status === 429 || res.status >= 500) && attempt === 0) {
      await new Promise((r) => setTimeout(r, 1500));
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
  let data;
  try {
    data = await gemini(`models/${env.geminiModel}:generateContent`, body(thinkingSupported), timeoutMs);
  } catch (e) {
    if (!thinkingSupported || !/gemini 400/.test((e as Error).message)) throw e;
    thinkingSupported = false;
    usage.calls++;
    data = await gemini(`models/${env.geminiModel}:generateContent`, body(false), timeoutMs);
  }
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
