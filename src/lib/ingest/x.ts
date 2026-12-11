import { env } from "../env";
import { X_ACCOUNTS, type SourceDef } from "../sources";
import { cleanTweet, isXInternal, titleFromText, truncate } from "../text";
import { fetchWithTimeout, type FetchResult, type RawItem } from "./types";

/**
 * X ingestion. Two interchangeable providers:
 *  - twitterapi.io (unofficial, ~$0.15 / 1k tweets, fastest to set up)  -> TWITTERAPI_IO_KEY
 *  - official X API v2 recent search (pay-per-use)                      -> X_BEARER_TOKEN
 * We search "(from:a OR from:b ...)" in chunks that fit the 512-char query limit,
 * only for posts since the last successful fetch, excluding replies and retweets.
 */

const MAX_QUERY = 480;
// Long OR lists can make X search return nothing, so each search covers at most 11 accounts.
const MAX_ACCOUNTS_PER_QUERY = Number(process.env.X_ACCOUNTS_PER_QUERY ?? 11);

export function chunkQueries(prefix: string, suffix: string): string[] {
  const queries: string[] = [];
  let current: string[] = [];
  const build = (hs: string[]) => `${prefix}(${hs.map((h) => `from:${h}`).join(" OR ")})${suffix}`;
  for (const { handle } of X_ACCOUNTS) {
    if ((build([...current, handle]).length > MAX_QUERY || current.length >= MAX_ACCOUNTS_PER_QUERY) && current.length) {
      queries.push(build(current));
      current = [];
    }
    current.push(handle);
  }
  if (current.length) queries.push(build(current));
  return queries;
}

const handleWeight = new Map(X_ACCOUNTS.map((a) => [a.handle.toLowerCase(), a.weight]));
export const xHandleWeight = (h?: string | null) => (h ? handleWeight.get(h.toLowerCase()) ?? 1 : 1);

interface NormalTweet {
  id: string;
  text: string;
  createdAt: Date;
  handle: string;
  name: string;
  avatar?: string;
  likes: number;
  retweets: number;
  quotes: number;
  urls: string[];
  quotedText?: string;
}

function toItem(src: SourceDef, t: NormalTweet): RawItem | null {
  const text = cleanTweet(t.text);
  const quoted = t.quotedText ? cleanTweet(t.quotedText) : "";
  if (text.length < 25 && !quoted) return null;
  const link = t.urls.find((u) => !isXInternal(u)) ?? null;
  return {
    sourceId: src.id,
    externalId: t.id,
    url: `https://x.com/${t.handle}/status/${t.id}`,
    linkUrl: link,
    title: titleFromText(text || quoted),
    content: truncate(quoted ? `${text}\n\nQuoting: ${quoted}` : text, 1200),
    author: t.name,
    authorHandle: t.handle,
    authorAvatar: t.avatar?.replace("_normal.", "_bigger.") ?? null,
    publishedAt: t.createdAt,
    engagement: t.likes + 2 * t.retweets + 2 * t.quotes,
  };
}

// ---------- twitterapi.io ----------
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

async function viaTwitterApiIo(src: SourceDef, since: Date, maxPages: number): Promise<NormalTweet[]> {
  const sinceUnix = Math.floor(since.getTime() / 1000);
  const all = chunkQueries("", ` -filter:replies -filter:retweets since_time:${sinceUnix}`);
  // Free tier: 1 request / 5s. Each run searches QUERIES_PER_RUN groups, rotating every
  // 10 minutes, so every group is searched at least every ~20 minutes (window is >= 60 min).
  const perRun = Math.min(all.length, Number(process.env.X_QUERIES_PER_RUN ?? 2));
  const start = Math.floor(Date.now() / 600_000) * perRun;
  const queries = Array.from({ length: perRun }, (_, k) => all[(start + k) % all.length]);
  const out: NormalTweet[] = [];
  // twitterapi.io's free tier allows one request every 5 seconds, so requests go
  // one at a time with a gap (paid tiers can set TWITTERAPI_IO_GAP_MS=0).
  const gap = Number(process.env.TWITTERAPI_IO_GAP_MS ?? 5200);
  let lastRequest = 0;
  const request = async (url: string) => {
    for (let attempt = 0; ; attempt++) {
      const wait = lastRequest + gap - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      lastRequest = Date.now();
      try {
        const res = await fetchWithTimeout(url, { headers: { "x-api-key": env.twitterApiIoKey }, timeoutMs: 10_000 });
        return (await res.json()) as Any;
      } catch (e) {
        if (attempt === 0 && /HTTP 429/.test((e as Error).message)) continue; // rate limited: wait one gap, retry once
        throw e;
      }
    }
  };
  for (const q of queries) {
    {
      let cursor = "";
      for (let page = 0; page < maxPages; page++) {
        const url = `https://api.twitterapi.io/twitter/tweet/advanced_search?queryType=Latest&query=${encodeURIComponent(q)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
        const data = await request(url);
        for (const t of data.tweets ?? []) {
          if (t.isReply || t.isRetweet) continue;
          out.push({
            id: String(t.id),
            text: t.text ?? "",
            createdAt: new Date(t.createdAt),
            handle: t.author?.userName ?? "unknown",
            name: t.author?.name ?? t.author?.userName ?? "",
            avatar: t.author?.profilePicture,
            likes: t.likeCount ?? 0,
            retweets: t.retweetCount ?? 0,
            quotes: t.quoteCount ?? 0,
            urls: (t.entities?.urls ?? []).map((u: Any) => u.expanded_url || u.url).filter(Boolean),
            quotedText: t.quoted_tweet?.text,
          });
        }
        if (!data.has_next_page || !data.next_cursor) break;
        cursor = data.next_cursor;
      }
    }
  }
  return out;
}

// ---------- official X API v2 ----------
async function viaOfficial(src: SourceDef, since: Date): Promise<NormalTweet[]> {
  // The API requires start_time to be at least ~10s in the past and within 7 days.
  const start = new Date(Math.max(since.getTime(), Date.now() - 6.9 * 24 * 3600_000));
  const queries = chunkQueries("", " -is:reply -is:retweet");
  const out: NormalTweet[] = [];
  await Promise.all(
    queries.map(async (q) => {
      const params = new URLSearchParams({
        query: q,
        start_time: start.toISOString(),
        max_results: "100",
        "tweet.fields": "created_at,public_metrics,entities,referenced_tweets,author_id",
        expansions: "author_id,referenced_tweets.id",
        "user.fields": "name,username,profile_image_url",
      });
      const res = await fetchWithTimeout(`https://api.x.com/2/tweets/search/recent?${params}`, {
        headers: { authorization: `Bearer ${env.xBearerToken}` },
        timeoutMs: 12_000,
      });
      const data: Any = await res.json();
      const users = new Map<string, Any>((data.includes?.users ?? []).map((u: Any) => [u.id, u]));
      const refs = new Map<string, Any>((data.includes?.tweets ?? []).map((t: Any) => [t.id, t]));
      for (const t of data.data ?? []) {
        const u = users.get(t.author_id) ?? {};
        const quotedId = (t.referenced_tweets ?? []).find((r: Any) => r.type === "quoted")?.id;
        out.push({
          id: t.id,
          text: t.note_tweet?.text ?? t.text ?? "",
          createdAt: new Date(t.created_at),
          handle: u.username ?? "unknown",
          name: u.name ?? u.username ?? "",
          avatar: u.profile_image_url,
          likes: t.public_metrics?.like_count ?? 0,
          retweets: t.public_metrics?.retweet_count ?? 0,
          quotes: t.public_metrics?.quote_count ?? 0,
          urls: (t.entities?.urls ?? []).map((x: Any) => x.unwound_url || x.expanded_url || x.url).filter(Boolean),
          quotedText: quotedId ? refs.get(quotedId)?.text : undefined,
        });
      }
    }),
  );
  return out;
}

export function xProvider(): "twitterapi.io" | "x-api" | null {
  if (env.twitterApiIoKey) return "twitterapi.io";
  if (env.xBearerToken) return "x-api";
  return null;
}

export async function fetchX(src: SourceDef, lastSuccess: Date | null): Promise<FetchResult> {
  const provider = xProvider();
  if (!provider) throw new Error("X not configured: set TWITTERAPI_IO_KEY or X_BEARER_TOKEN");
  // Look back at least 60 minutes (groups rotate between runs; duplicates are ignored on insert).
  // The first run looks back 3 hours.
  const since = lastSuccess
    ? new Date(Math.min(lastSuccess.getTime() - 5 * 60_000, Date.now() - 60 * 60_000))
    : new Date(Date.now() - 3 * 3600_000);
  const tweets = provider === "twitterapi.io" ? await viaTwitterApiIo(src, since, 1) : await viaOfficial(src, since);
  const seen = new Set<string>();
  const items = tweets
    .filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true)))
    .map((t) => toItem(src, t))
    .filter((x): x is RawItem => x !== null);
  return { items, note: `${provider}: ${tweets.length} posts` };
}
