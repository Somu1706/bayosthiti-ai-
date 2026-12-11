import { env } from "../env";
import { chunkQueries } from "./x";

/**
 * Diagnostic for the X source (GET /api/ingest?key=<CRON_SECRET>&debug=x).
 * Runs a few small searches and reports status codes, response shape and counts.
 * Never returns the API key.
 */
export async function debugX() {
  if (!env.twitterApiIoKey) return { error: "TWITTERAPI_IO_KEY not set" };
  const since = Math.floor(Date.now() / 1000) - 24 * 3600;
  const suffix = ` -filter:replies -filter:retweets since_time:${since}`;
  const chunks = chunkQueries("", suffix);
  const big = `(${["OpenAI", "OpenAIDevs", "AnthropicAI", "claudeai", "GoogleDeepMind", "GoogleAI", "GeminiApp", "AIatMeta", "MistralAI", "xai", "deepseek_ai", "Alibaba_Qwen", "huggingface", "NVIDIAAIDev", "perplexity_ai", "cursor_ai", "MSFTResearch", "cohere", "StabilityAI", "runwayml", "elevenlabsio", "lmarena_ai"].map((h) => `from:${h}`).join(" OR ")})${suffix}`;
  const probes: Record<string, string> = {
    old_22_accounts_24h: big,
    new_group1_24h: chunks[0],
    new_group2_24h: chunks[1],
  };
  const out: Record<string, unknown> = {};
  for (const [name, q] of Object.entries(probes)) {
    const url = `https://api.twitterapi.io/twitter/tweet/advanced_search?queryType=Latest&query=${encodeURIComponent(q)}`;
    try {
      const res = await fetch(url, { headers: { "x-api-key": env.twitterApiIoKey }, signal: AbortSignal.timeout(10_000) });
      const text = await res.text();
      let body: Record<string, unknown> | null = null;
      try {
        body = JSON.parse(text);
      } catch {}
      const tweets = (body?.tweets ?? (body?.data as Record<string, unknown> | undefined)?.tweets ?? body?.data) as unknown[] | undefined;
      const first = Array.isArray(tweets) ? (tweets[0] as Record<string, unknown> | undefined) : undefined;
      out[name] = {
        status: res.status,
        keys: body ? Object.keys(body) : null,
        count: Array.isArray(tweets) ? tweets.length : null,
        firstKeys: first ? Object.keys(first).slice(0, 25) : null,
        firstText: first ? String(first.text ?? "").slice(0, 100) : null,
        firstCreatedAt: first ? first.createdAt ?? first.created_at ?? null : null,
        message: body ? (body.message ?? body.msg ?? body.error ?? null) : text.slice(0, 200),
      };
    } catch (e) {
      out[name] = { error: (e as Error).message };
    }
    await new Promise((r) => setTimeout(r, 5200)); // free tier: 1 request / 5s
  }
  return out;
}
