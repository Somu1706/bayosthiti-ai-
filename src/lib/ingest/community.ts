import type { SourceDef } from "../sources";
import { AI_KEYWORDS } from "../sources";
import { decodeEntities, truncate } from "../text";
import { fetchWithTimeout, type FetchResult, type RawItem } from "./types";

/** Hacker News via the Algolia API: AI-related stories from the last 24h with traction. */
export async function fetchHackerNews(src: SourceDef): Promise<FetchResult> {
  const since = Math.floor(Date.now() / 1000) - 24 * 3600;
  const url = `https://hn.algolia.com/api/v1/search_by_date?tags=story&hitsPerPage=200&numericFilters=created_at_i>${since},points>=20`;
  const res = await fetchWithTimeout(url);
  const data = (await res.json()) as {
    hits: { objectID: string; title: string; url?: string; points: number; num_comments: number; author: string; created_at: string; story_text?: string }[];
  };
  const items: RawItem[] = data.hits
    .filter((h) => h.title && AI_KEYWORDS.test(h.title))
    .map((h) => ({
      sourceId: src.id,
      externalId: h.objectID,
      url: `https://news.ycombinator.com/item?id=${h.objectID}`,
      linkUrl: h.url || null,
      title: truncate(decodeEntities(h.title), 220),
      content: `${h.points} points and ${h.num_comments} comments on Hacker News.${h.story_text ? ` ${truncate(decodeEntities(h.story_text.replace(/<[^>]+>/g, " ")), 600)}` : ""}`,
      author: h.author,
      authorHandle: h.author,
      publishedAt: new Date(h.created_at),
      engagement: h.points + h.num_comments,
    }));
  return { items };
}

/** Reddit public JSON. Reddit often blocks datacenter IPs; failures are reported in source health. */
export async function fetchReddit(src: SourceDef): Promise<FetchResult> {
  const sub = src.url!;
  const res = await fetchWithTimeout(`https://www.reddit.com/r/${sub}/top.json?t=day&limit=30&raw_json=1`, {
    headers: { accept: "application/json" },
  });
  const data = (await res.json()) as {
    data: { children: { data: { id: string; title: string; selftext: string; url: string; permalink: string; score: number; num_comments: number; author: string; created_utc: number; stickied: boolean; is_self: boolean; link_flair_text?: string } }[] };
  };
  const minScore = sub === "LocalLLaMA" ? 60 : 40;
  const items: RawItem[] = data.data.children
    .map((c) => c.data)
    .filter((p) => !p.stickied && p.score >= minScore)
    .filter((p) => !/^(discussion|question|help|meme|funny|other)$/i.test(p.link_flair_text ?? ""))
    .map((p) => ({
      sourceId: src.id,
      externalId: p.id,
      url: `https://www.reddit.com${p.permalink}`,
      linkUrl: p.is_self ? null : p.url,
      title: truncate(p.title, 220),
      content: truncate(`${p.selftext || ""}`.trim() || `${p.score} upvotes and ${p.num_comments} comments on r/${sub}.`, 900),
      author: p.author,
      authorHandle: p.author,
      publishedAt: new Date(p.created_utc * 1000),
      engagement: p.score + p.num_comments,
    }));
  return { items };
}
