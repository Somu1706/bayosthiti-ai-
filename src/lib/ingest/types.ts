export interface RawItem {
  sourceId: string;
  externalId: string;
  url: string;
  linkUrl?: string | null;
  title: string;
  content?: string | null;
  author?: string | null;
  authorHandle?: string | null;
  authorAvatar?: string | null;
  imageUrl?: string | null;
  publishedAt: Date;
  engagement?: number;
}

export interface FetchResult {
  items: RawItem[];
  note?: string;
}

export const UA = "SignalNewsBot/1.0 (+https://github.com/; AI news aggregator; contact via repo)";

export async function fetchWithTimeout(url: string, init: RequestInit & { timeoutMs?: number } = {}) {
  const { timeoutMs = 12_000, ...rest } = init;
  const res = await fetch(url, {
    ...rest,
    headers: { "user-agent": UA, accept: "*/*", ...(rest.headers ?? {}) },
    signal: AbortSignal.timeout(timeoutMs),
    cache: "no-store",
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status} from ${new URL(url).hostname}${body ? `: ${body.slice(0, 160)}` : ""}`);
  }
  return res;
}
