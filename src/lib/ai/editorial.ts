import { hasLLM } from "../env";
import { firstSentences, truncate } from "../text";
import { chatJSON, type Usage } from "./llm";

// Same six categories as the original design.
export const CATEGORIES = ["Models", "Research", "Open Source", "Business", "Tooling", "Policy"] as const;
export type Category = (typeof CATEGORIES)[number];

// ---------------------------------------------------------------- relevance

export interface RelevanceInput {
  i: number;
  author: string;
  text: string;
}

/**
 * Social posts are noisy (jokes, hiring, replies-as-posts). Ask the LLM, in one batch,
 * which posts actually report AI news. Without an LLM, fall back to a heuristic.
 */
export async function filterNewsworthy(items: RelevanceInput[], usage: Usage): Promise<Set<number>> {
  if (!items.length) return new Set();
  if (!hasLLM()) return new Set(items.filter((x) => heuristicNewsworthy(x.text)).map((x) => x.i));

  const keep = new Set<number>();
  const batches: RelevanceInput[][] = [];
  for (let start = 0; start < items.length; start += 40) batches.push(items.slice(start, start + 40));
  // Batches run in parallel so a big backlog doesn't eat the run's time budget.
  await Promise.all(batches.map(async (batch) => {
    const list = batch.map((x) => `[${x.i}] @${x.author}: ${truncate(x.text, 400)}`).join("\n");
    try {
      const res = await chatJSON<{ newsworthy: number[] }>(
        `You are the wire editor of an AI news site. From the numbered X posts, select only those that announce or report concrete AI news: a model/product/feature release, research result or paper, benchmark result, funding/acquisition, partnership, policy or legal development, notable open-source release, or a major outage/incident. Exclude opinions, jokes, memes, hiring posts, event promos, generic tips, replies, and vague teasers with no concrete information. Return JSON: {"newsworthy": [ids]}.`,
        list,
        usage,
        400,
      );
      for (const id of res.newsworthy ?? []) keep.add(Number(id));
    } catch {
      for (const x of batch) if (heuristicNewsworthy(x.text)) keep.add(x.i);
    }
  }));
  return keep;
}

function heuristicNewsworthy(text: string): boolean {
  if (text.length < 60) return false;
  return /\b(introduc|launch|releas|announc|available|open[- ]?sourc|paper|benchmark|raises?|acquir|partner|now (live|available)|ships?|rolling out|new model|weights|api|update)\w*/i.test(
    text,
  );
}

// ---------------------------------------------------------------- same-event check

export interface AdjudicationInput {
  i: number;
  title: string;
  snippet: string;
  candidates: { id: number; headline: string }[];
}

/** For borderline similarity scores: does this item describe the same specific event as a candidate story? */
export async function adjudicate(items: AdjudicationInput[], usage: Usage): Promise<Map<number, number | null>> {
  const out = new Map<number, number | null>();
  if (!items.length) return out;
  for (let start = 0; start < items.length; start += 15) {
    const batch = items.slice(start, start + 15);
    const prompt = batch
      .map(
        (x) =>
          `ITEM ${x.i}: ${x.title}\n  ${truncate(x.snippet, 220)}\n  candidates:\n${x.candidates
            .map((c) => `    - story ${c.id}: ${c.headline}`)
            .join("\n")}`,
      )
      .join("\n\n");
    try {
      const res = await chatJSON<{ matches: { item: number; story: number | null }[] }>(
        `You deduplicate news. For each ITEM decide whether it reports the SAME specific real-world event as one of its candidate stories (same release, same paper, same deal, same announcement). Same company or same topic is NOT enough: two different releases from one lab are different events. Reactions, analysis or benchmarks about a specific release DO belong to that release's story. Return JSON {"matches":[{"item":<id>,"story":<story id or null>}]} covering every item.`,
        prompt,
        usage,
        500,
      );
      for (const m of res.matches ?? []) {
        const item = batch.find((b) => b.i === Number(m.item));
        if (!item) continue;
        const sid = m.story == null ? null : Number(m.story);
        out.set(item.i, item.candidates.some((c) => c.id === sid) ? sid : null);
      }
    } catch {
      /* leave undecided -> caller falls back to threshold */
    }
  }
  return out;
}

/** Merge pass: for each pair of existing stories, are they the same specific event? */
export async function samePairs(
  pairs: { k: number; a: string; b: string }[],
  usage: Usage,
): Promise<Set<number>> {
  const same = new Set<number>();
  if (!pairs.length) return same;
  const prompt = pairs.map((p) => `PAIR ${p.k}\n  A: ${truncate(p.a, 220)}\n  B: ${truncate(p.b, 220)}`).join("\n\n");
  const res = await chatJSON<{ same: number[] }>(
    `You deduplicate a news feed. For each PAIR, decide whether story A and story B report the SAME specific real-world event (the same release, paper, deal, announcement or incident). Same company or same topic is NOT enough. Coverage, reactions or analysis of one specific release count as the same event. Return JSON {"same": [pair numbers that are the same event]}.`,
    prompt,
    usage,
    300,
  );
  for (const k of res.same ?? []) same.add(Number(k));
  return same;
}

// ---------------------------------------------------------------- summaries

export interface SummaryInput {
  source: string;
  tier: string;
  publishedAt: Date;
  title: string;
  content: string;
  url: string;
}

export interface StorySummary {
  headline: string;
  summary: string;
  key_points: string[];
  why_it_matters: string | null;
  category: Category;
  entities: string[];
  importance: number;
  status: "developing" | "confirmed";
}

export async function summarizeStory(inputs: SummaryInput[], usage: Usage): Promise<StorySummary> {
  const sorted = [...inputs].sort((a, b) => a.publishedAt.getTime() - b.publishedAt.getTime()).slice(0, 10);
  const material = sorted
    .map(
      (s, k) =>
        `SOURCE ${k + 1} — ${s.source} (${s.tier}, ${s.publishedAt.toISOString()})\nTitle: ${s.title}\n${truncate(s.content, 900)}`,
    )
    .join("\n\n");

  const res = await chatJSON<Partial<StorySummary>>(
    `You write for "Signal", a real-time AI news site for builders, researchers and founders. You are given reports about ONE news event. Write strictly from the supplied sources: never add facts, numbers or names that are not in them. If sources disagree or a claim comes only from social media, say it is unconfirmed.
Return JSON with:
- "headline": neutral, specific, factual, max 90 chars, no clickbait, no trailing period.
- "summary": 2-3 sentences, max 60 words, plain English.
- "key_points": 2-4 short factual bullets (strings) with concrete details (names, numbers, availability, pricing) when present.
- "why_it_matters": one sentence on the practical significance for people building with AI; null if nothing concrete to say.
- "category": one of ${CATEGORIES.map((c) => `"${c}"`).join(", ")}.
- "entities": up to 5 companies/products/people central to the story.
- "importance": integer 1-10 (10 = major frontier model launch or industry-shaping event; 5 = notable but niche; 2 = minor update).
- "status": "confirmed" if an official or reputable media source reports it, else "developing".`,
    material,
    usage,
    700,
    12_000, // summaries are short; keep each call well inside the run's time budget
  );

  const category = CATEGORIES.includes(res.category as Category) ? (res.category as Category) : guessCategory(material);
  return {
    headline: truncate(String(res.headline || sorted[0].title), 140),
    summary: String(res.summary || firstSentences(sorted[0].content, 2)),
    key_points: Array.isArray(res.key_points) ? res.key_points.map(String).slice(0, 4) : [],
    why_it_matters: res.why_it_matters ? String(res.why_it_matters) : null,
    category,
    entities: Array.isArray(res.entities) ? res.entities.map(String).slice(0, 5) : [],
    importance: Math.min(10, Math.max(1, Math.round(Number(res.importance) || 5))),
    status: res.status === "confirmed" ? "confirmed" : "developing",
  };
}

/** Extractive fallback when no LLM is configured or the call failed. */
export function fallbackSummary(inputs: SummaryInput[]): StorySummary {
  const tierRank: Record<string, number> = { official: 0, media: 1, newsletter: 2, community: 3, social: 4 };
  const best = [...inputs].sort((a, b) => (tierRank[a.tier] ?? 9) - (tierRank[b.tier] ?? 9))[0];
  const text = `${best.title} ${best.content}`;
  return {
    headline: truncate(best.title, 140),
    summary: firstSentences(best.content || best.title, 2),
    key_points: [],
    why_it_matters: null,
    category: guessCategory(text),
    entities: [],
    importance: inputs.some((i) => i.tier === "official") ? 6 : 5,
    status: inputs.some((i) => i.tier === "official" || i.tier === "media") ? "confirmed" : "developing",
  };
}

export function guessCategory(text: string): Category {
  const t = text.toLowerCase();
  if (/\b(raises?|funding|valuation|acquir|ipo|revenue|series [a-f]|investment|layoffs?|hires|ceo|partnership)\b/.test(t)) return "Business";
  if (/\b(regulat|law|lawsuit|court|policy|government|eu ai act|safety|copyright|ban|senate|congress|ftc)\b/.test(t)) return "Policy";
  if (/\b(open[- ]?source|open[- ]weights?|hugging ?face|github|apache 2|mit licen)/.test(t)) return "Open Source";
  if (/\b(paper|arxiv|research|study|researchers|benchmark)\b/.test(t)) return "Research";
  if (/\b(model|gpt|claude|gemini|llama|weights|reasoning|parameters)\b/.test(t)) return "Models";
  return "Tooling";
}
