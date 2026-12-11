import { XMLParser } from "fast-xml-parser";
import type { SourceDef } from "../sources";
import { AI_KEYWORDS } from "../sources";
import { decodeEntities, stripHtml, truncate } from "../text";
import { fetchWithTimeout, type FetchResult, type RawItem } from "./types";

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  processEntities: false, // we decode ourselves; some feeds have entity-heavy bodies
  htmlEntities: false,
  trimValues: true,
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;

function text(v: Node): string {
  if (v == null) return "";
  if (typeof v === "string" || typeof v === "number") return String(v);
  if (Array.isArray(v)) return text(v[0]);
  if (typeof v === "object") return text(v["#text"] ?? v["__cdata"] ?? "");
  return "";
}

function atomLink(link: Node): string {
  if (!link) return "";
  if (typeof link === "string") return link;
  const arr = Array.isArray(link) ? link : [link];
  const alt = arr.find((l: Node) => !l["@_rel"] || l["@_rel"] === "alternate") ?? arr[0];
  return alt?.["@_href"] ?? text(alt);
}

function imageOf(it: Node, html: string): string | null {
  const media = it["media:content"] ?? it["media:thumbnail"] ?? it["enclosure"];
  const m = Array.isArray(media) ? media[0] : media;
  const url = m?.["@_url"];
  if (url && !/\.(mp3|mp4|m4a)(\?|$)/i.test(url)) return url;
  const img = html.match(/<img[^>]+src=["']([^"']+)["']/i)?.[1];
  return img && img.startsWith("http") ? decodeEntities(img) : null;
}

const MAX_AGE_MS = 72 * 3600_000;

export async function fetchRss(src: SourceDef): Promise<FetchResult> {
  const res = await fetchWithTimeout(src.url!, {
    headers: { accept: "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5" },
    timeoutMs: 15_000,
  });
  const xml = await res.text();
  const doc = parser.parse(xml);
  const rawItems: Node[] = doc?.rss?.channel?.item ?? doc?.feed?.entry ?? doc?.["rdf:RDF"]?.item ?? [];
  const list = Array.isArray(rawItems) ? rawItems : [rawItems];

  const items: RawItem[] = [];
  const now = Date.now();
  for (const it of list) {
    const title = stripHtml(decodeEntities(text(it.title)));
    const link = text(it.link) || atomLink(it.link) || text(it.guid);
    if (!title || !link?.startsWith("http")) continue;
    const dateStr = text(it.pubDate) || text(it.published) || text(it.updated) || text(it["dc:date"]);
    const published = dateStr ? new Date(dateStr) : new Date();
    if (Number.isNaN(published.getTime())) continue;
    if (now - published.getTime() > MAX_AGE_MS) continue;

    let html = text(it["content:encoded"]) || text(it.content) || text(it.description) || text(it.summary);
    if (/&lt;\/?[a-z]/i.test(html)) html = decodeEntities(html); // Atom type="html" bodies are entity-escaped
    const body = truncate(
      stripHtml(html).replace(/\s*The (post|article) [\s\S]{0,300}? appeared first on [\s\S]{0,80}?\.?\s*$/, ""),
      1500,
    );
    if (src.filterAI && !AI_KEYWORDS.test(`${title} ${body.slice(0, 400)}`)) continue;

    items.push({
      sourceId: src.id,
      externalId: (text(it.guid) || text(it.id) || link).slice(0, 500),
      url: link,
      linkUrl: link,
      title: truncate(title, 220),
      content: body,
      author: text(it["dc:creator"]) || text(it.author?.name) || text(it.author) || src.name,
      imageUrl: imageOf(it, html),
      publishedAt: published > new Date(now + 3600_000) ? new Date() : published,
    });
  }
  items.sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());
  return { items: items.slice(0, 25) };
}
