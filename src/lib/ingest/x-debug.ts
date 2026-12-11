import { env } from "../env";

/**
 * Diagnostic for the X source (GET /api/ingest?key=<CRON_SECRET>&debug=x).
 * Runs a few small searches and reports status codes, response shape and counts.
 * Never returns the API key.
 */
export async function debugX() {
  if (!env.twitterApiIoKey) return { error: "TWITTERAPI_IO_KEY not set" };
  const since = Math.floor(Date.now() / 1000) - 24 * 3600;
  const probes: Record<string, string> = {
    simple: "from:OpenAI",
    simple_since: `from:OpenAI since_time:${since}`,
    or_two: "(from:OpenAI OR from:AnthropicAI)",
    or_two_filters: `(from:OpenAI OR from:AnthropicAI) -filter:replies -filter:retweets since_time:${since}`,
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
