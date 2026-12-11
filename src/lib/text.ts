import { createHash } from "node:crypto";

const TRACKING_PARAMS = /^(utm_|ref$|ref_src|ref_url|source$|src$|fbclid|gclid|mc_cid|mc_eid|igshid|s$|t$|si$|__s|cmpid|ncid|taid|_hsenc|_hsmi|smid|sr_share|guccounter)/i;

/** Canonical form of a URL so the same article from different sources matches exactly. */
export function canonicalUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim());
    if (!/^https?:$/.test(u.protocol)) return null;
    u.hash = "";
    u.hostname = u.hostname.toLowerCase().replace(/^(www|m|mobile|amp)\./, "");
    for (const key of [...u.searchParams.keys()]) {
      if (TRACKING_PARAMS.test(key)) u.searchParams.delete(key);
    }
    u.searchParams.sort();
    let path = u.pathname.replace(/\/amp\/?$/, "/").replace(/\/+$/, "");
    if (!path) path = "";
    const qs = u.searchParams.toString();
    return `${u.hostname}${path}${qs ? `?${qs}` : ""}`;
  } catch {
    return null;
  }
}

export function hashUrl(raw: string | null | undefined): string | null {
  const c = canonicalUrl(raw);
  if (!c) return null;
  return createHash("sha1").update(c).digest("hex").slice(0, 20);
}

/** True for links that are just X/Twitter internals (not an outbound article). */
export function isXInternal(url: string): boolean {
  return /^https?:\/\/(www\.)?(x|twitter)\.com\//i.test(url) || /^https?:\/\/t\.co\//i.test(url);
}

const ENTITIES: Record<string, string> = {
  "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&apos;": "'",
  "&nbsp;": " ", "&#8217;": "’", "&#8216;": "‘", "&#8220;": "“", "&#8221;": "”", "&#8211;": "–",
  "&#8212;": "—", "&#8230;": "…", "&hellip;": "…", "&mdash;": "—", "&ndash;": "–", "&rsquo;": "’",
  "&lsquo;": "‘", "&ldquo;": "“", "&rdquo;": "”",
};

export function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&[a-z#0-9]+;/gi, (m) => ENTITIES[m] ?? m);
}

export function stripHtml(html: string | null | undefined): string {
  if (!html) return "";
  return decodeEntities(
    html
      .replace(/<(script|style|figure|figcaption)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|h\d)>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t ]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

export function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const lastSpace = cut.lastIndexOf(" ");
  return `${cut.slice(0, lastSpace > max * 0.6 ? lastSpace : max).trim()}…`;
}

/** Remove t.co links, trailing hashtags and excess whitespace from a tweet. */
export function cleanTweet(text: string): string {
  return decodeEntities(text)
    .replace(/https?:\/\/t\.co\/\w+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** A headline-ish line from free text (tweets/reddit posts have no title). */
export function titleFromText(text: string, max = 140): string {
  const firstLine = text.split(/\n/)[0].trim();
  const sentence = firstLine.match(/^(.{20,}?[.!?])(\s|$)/)?.[1] ?? firstLine;
  return truncate(sentence, max);
}

const STOP = new Set(
  "a an the and or but of to in on for with at by from as is are was were be been being it its this that these those has have had do does did will would can could should may might new now just how why what when who which into over about after before than more most also not no yes we our you your they their them he she his her i me my via vs up out off all any some one two get gets got make makes made launch launches launched announces announced announce introduces introducing today says said report reports use using used".split(
    " ",
  ),
);

/** Salient tokens for lexical similarity (fallback when embeddings are unavailable). */
export function tokens(text: string): string[] {
  const out = new Set<string>();
  for (const raw of text.toLowerCase().replace(/[’']/g, "").split(/[^a-z0-9.+#-]+/)) {
    const t = raw.replace(/^[.-]+|[.-]+$/g, "");
    if (t.length < 2 || STOP.has(t)) continue;
    out.add(t);
  }
  return [...out];
}

export function jaccard(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const sa = new Set(a);
  let inter = 0;
  for (const t of b) if (sa.has(t)) inter++;
  return inter / (sa.size + b.length - inter);
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

export function firstSentences(text: string, n: number, maxChars = 420): string {
  const parts = text.replace(/\s+/g, " ").match(/[^.!?]+[.!?]+(\s|$)/g) ?? [text];
  return truncate(parts.slice(0, n).join("").trim(), maxChars);
}
