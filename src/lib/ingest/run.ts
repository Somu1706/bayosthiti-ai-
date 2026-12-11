import { sql, migrate, vec } from "../db";
import { env, hasLLM } from "../env";
import { SOURCES, type SourceDef } from "../sources";
import { firstSentences, hashUrl, jaccard, tokens as tokenize, truncate } from "../text";
import { Usage, embedBatch, lastModelUsed } from "../ai/llm";
import {
  adjudicate,
  fallbackSummary,
  samePairs,
  filterNewsworthy,
  guessCategory,
  summarizeStory,
  type AdjudicationInput,
  type SummaryInput,
} from "../ai/editorial";
import { fetchRss } from "./rss";
import { fetchHackerNews, fetchReddit } from "./community";
import { fetchX } from "./x";
import type { FetchResult, RawItem } from "./types";

/*
 * One ingestion run (called every ~10 min by the scheduler):
 *   1. fetch all sources in parallel (each isolated; failures logged per source)
 *   2. upsert items (unique per source + external id; engagement refreshed)
 *   3. filter noise (Gemini batch "is this news?" for X/Reddit posts)
 *   4. embed new items in one batch (gemini-embedding-001, 1536 dims)
 *   5. cluster with pgvector: exact link match -> cosine >= AUTO -> Gemini same-event check -> new story
 *   6. merge pass for duplicates created in the same run
 *   7. summarize new/changed stories (capped per run), recompute ranking
 * Everything is time-boxed: unprocessed items stay 'new' and are picked up next run.
 */

export interface RunResult {
  runId: number | null;
  status: string;
  durationMs: number;
  itemsFetched: number;
  itemsNew: number;
  storiesCreated: number;
  storiesUpdated: number;
  storiesMerged: number;
  summariesWritten: number;
  errors: string[];
}

const DIGEST_TITLE = /\b(tldr|rundown|digest|roundup|round-up|weekly|daily|edition|issue\s*#?\d+|#\d+|newsletter|this week in|last week in|links? for|import ai \d+)\b/i;

interface NewArticle {
  id: number;
  source_id: string;
  tier: string;
  kind: string;
  title: string;
  content: string | null;
  url: string;
  link_url: string | null;
  link_hash: string | null;
  author: string | null;
  author_handle: string | null;
  published_at: Date;
}

interface Candidate {
  id: number;
  headline: string;
  sim: number;
  lex: number;
}

async function fetchSource(src: SourceDef, lastSuccess: Date | null): Promise<FetchResult> {
  // Offline test mode: read items from a JSON fixture instead of the network.
  if (process.env.INGEST_FIXTURES) {
    const { readFile } = await import("node:fs/promises");
    const all = JSON.parse(await readFile(process.env.INGEST_FIXTURES, "utf8")) as (RawItem & { publishedAt: string })[];
    return { items: all.filter((i) => i.sourceId === src.id).map((i) => ({ ...i, publishedAt: new Date(i.publishedAt) })) };
  }
  switch (src.kind) {
    case "rss":
      return fetchRss(src);
    case "hn":
      return fetchHackerNews(src);
    case "reddit":
      return fetchReddit(src);
    case "x":
      return fetchX(src, lastSuccess);
  }
}

async function upsertItems(items: RawItem[]): Promise<number> {
  if (!items.length) return 0;
  const seen = new Set<string>();
  const rows = items
    .filter((it) => {
      const k = `${it.sourceId}:${it.externalId}`;
      return seen.has(k) ? false : (seen.add(k), true);
    })
    .map((it) => ({
      source_id: it.sourceId,
      external_id: it.externalId,
      url: it.url,
      link_url: it.linkUrl ?? null,
      link_hash: hashUrl(it.linkUrl ?? it.url),
      title: it.title,
      content: it.content ?? null,
      author: it.author ?? null,
      author_handle: it.authorHandle ?? null,
      author_avatar: it.authorAvatar ?? null,
      image_url: it.imageUrl ?? null,
      published_at: it.publishedAt,
      engagement: Math.round(it.engagement ?? 0),
    }));
  const res = await sql<{ inserted: boolean }[]>`
    insert into articles ${sql(rows)}
    on conflict (source_id, external_id) do update set engagement = excluded.engagement
    returning (xmax = 0) as inserted`;
  return res.filter((r) => r.inserted).length;
}

/** Resolve within `ms` or reject, so one slow source or API can't stall the whole run. */
function within<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${label}: timed out after ${Math.round(ms / 1000)}s`)), ms);
    p.then((v) => (clearTimeout(t), resolve(v)), (e) => (clearTimeout(t), reject(e)));
  });
}

const itemText = (a: { title: string; content: string | null }) => `${a.title}. ${truncate(a.content ?? "", 500)}`;

export async function runIngestion(trigger: string): Promise<RunResult> {
  const t0 = Date.now();
  const timeLeft = () => env.runBudgetMs - (Date.now() - t0);
  const usage = new Usage();
  const errors: string[] = [];
  const result: RunResult = {
    runId: null, status: "running", durationMs: 0, itemsFetched: 0, itemsNew: 0,
    storiesCreated: 0, storiesUpdated: 0, storiesMerged: 0, summariesWritten: 0, errors,
  };

  await migrate();

  // Only one run at a time (advisory lock serialises the check-and-insert).
  const runId = await sql.begin(async (tx) => {
    await tx`set local lock_timeout = '5s'`;
    await tx`select pg_advisory_xact_lock(424242)`;
    await tx`update ingestion_runs set status = 'failed', finished_at = now(), errors = errors || '["timed out / killed"]'::jsonb
             where status = 'running' and started_at < now() - interval '2 minutes'`;
    const rows = await tx<{ id: number }[]>`
      insert into ingestion_runs (trigger) select ${trigger}
      where not exists (select 1 from ingestion_runs where status = 'running')
      returning id`;
    return rows[0]?.id ?? null;
  });
  if (!runId) return { ...result, status: "skipped", durationMs: Date.now() - t0 };
  result.runId = Number(runId);

  const perSource: Record<string, { fetched: number; new: number; ms: number; error?: string; note?: string }> = {};
  let irrelevant = 0;
  // Phase timings (ms since start), stored with the run and printed to the function log.
  const phases: Record<string, number> = { locked: Date.now() - t0 };
  const mark = (name: string) => {
    phases[name] = Date.now() - t0;
    console.log(`[ingest ${runId}] ${name} at ${phases[name]}ms`);
  };

  try {
    // Sources are defined in code (src/lib/sources.ts) and synced every run.
    const defs = SOURCES.map((s) => ({ id: s.id, name: s.name, kind: s.kind, url: s.url ?? null, homepage: s.homepage, weight: s.weight, tier: s.tier, enabled: s.enabled !== false }));
    await sql`insert into sources ${sql(defs)}
              on conflict (id) do update set name = excluded.name, kind = excluded.kind, url = excluded.url,
                homepage = excluded.homepage, weight = excluded.weight, tier = excluded.tier, enabled = excluded.enabled`;
    const state = await sql<{ id: string; last_success_at: Date | null; enabled: boolean }[]>`select id, last_success_at, enabled from sources`;
    const lastSuccess = new Map(state.map((s) => [s.id, s.last_success_at]));
    const enabled = new Set(state.filter((s) => s.enabled).map((s) => s.id));

    // 1-2. Fetch + upsert, every source isolated.
    await Promise.all(
      SOURCES.filter((s) => enabled.has(s.id)).map(async (src) => {
        const st = Date.now();
        try {
          const { items, note } = await within(fetchSource(src, lastSuccess.get(src.id) ?? null), src.kind === "x" ? 26_000 : 18_000, src.id);
          const fresh = await upsertItems(items);
          perSource[src.id] = { fetched: items.length, new: fresh, ms: Date.now() - st, note };
          result.itemsFetched += items.length;
          result.itemsNew += fresh;
          await sql`update sources set last_fetched_at = now(), last_success_at = now(), last_error = null,
                    last_item_count = ${items.length}, consecutive_failures = 0 where id = ${src.id}`;
        } catch (e) {
          const msg = ((e as Error).message ?? String(e)).slice(0, 300);
          perSource[src.id] = { fetched: 0, new: 0, ms: Date.now() - st, error: msg };
          errors.push(`${src.id}: ${msg}`);
          await sql`update sources set last_fetched_at = now(), last_error = ${msg},
                    consecutive_failures = consecutive_failures + 1 where id = ${src.id}`;
        }
      }),
    );

    mark("fetched");
    // Save fetch results now, so the dashboard shows them even if the run is cut off later.
    await sql`update ingestion_runs set items_fetched = ${result.itemsFetched}, items_new = ${result.itemsNew},
              per_source = ${sql.json({ ...perSource, _phases: phases })}, errors = ${sql.json(errors)} where id = ${runId}`;

    // Newest first, capped: a big backlog is worked off over several runs.
    const fresh = timeLeft() < 25_000 ? [] : await sql<NewArticle[]>`
      select a.id, a.source_id, s.tier, s.kind, a.title, a.content, a.url, a.link_url, a.link_hash,
             a.author, a.author_handle, a.published_at
      from articles a join sources s on s.id = a.source_id
      where a.status = 'new' order by a.published_at desc limit 100`;
    fresh.reverse(); // cluster in chronological order

    if (fresh.length) {
      // 3. Noise filter for social/community posts (one batched Gemini call).
      const social = fresh.filter((a) => a.kind === "x" || a.kind === "reddit");
      const keep = await within(
        filterNewsworthy(
          social.map((a) => ({ i: Number(a.id), author: a.author_handle ?? a.author ?? "", text: `${a.title} ${a.content ?? ""}` })),
          usage,
        ),
        Math.max(5_000, Math.min(20_000, timeLeft() - 25_000)),
        "noise filter",
      ).catch((e) => {
        errors.push((e as Error).message);
        return new Set(social.map((a) => Number(a.id))); // keep everything rather than lose news
      });
      mark("filtered");
      const dropIds = social.filter((a) => !keep.has(Number(a.id))).map((a) => a.id);
      if (dropIds.length) {
        await sql`update articles set status = 'irrelevant' where id in ${sql(dropIds)}`;
        irrelevant += dropIds.length;
      }
      const relevant = fresh.filter((a) => !dropIds.includes(a.id));

      // 4. Embeddings, batched. On failure we fall back to lexical similarity.
      const embedded = new Set<number>();
      if (hasLLM() && relevant.length) {
        try {
          const vecs = await within(embedBatch(relevant.map(itemText), usage), 20_000, "embeddings");
          const rows = relevant.flatMap((a, k) => (vecs[k] ? [[String(a.id), vec(vecs[k])]] : []));
          if (rows.length) {
            await sql`update articles a set embedding = v.e::vector
                      from (values ${sql(rows)}) as v(id, e) where a.id = v.id::bigint`;
            for (const [id] of rows) embedded.add(Number(id));
          }
        } catch (e) {
          errors.push(`embeddings: ${(e as Error).message.slice(0, 200)}`);
        }
      }

      mark("embedded");
      // Lexical fallback universe (tokens of recent stories), kept in memory.
      const recentTokens = new Map<number, { headline: string; tokens: string[] }>();
      for (const s of await sql<{ id: number; headline: string; tokens: string | null }[]>`
        select id, headline, tokens from stories where merged_into is null and last_updated_at > now() - interval '72 hours'`) {
        recentTokens.set(Number(s.id), { headline: s.headline, tokens: (s.tokens ?? "").split(" ").filter(Boolean) });
      }
      const hashes = relevant.map((a) => a.link_hash).filter((h): h is string => !!h);
      const hashToStory = new Map<string, number>();
      if (hashes.length) {
        for (const r of await sql<{ link_hash: string; story_id: number }[]>`
          select distinct on (link_hash) link_hash, story_id from articles
          where story_id is not null and link_hash in ${sql(hashes)}`) hashToStory.set(r.link_hash, Number(r.story_id));
      }

      const touched = new Set<number>();
      const created = new Set<number>();

      const attach = async (a: NewArticle, storyId: number, toks: string[]) => {
        await sql`update articles set story_id = ${storyId}, status = 'clustered' where id = ${a.id}`;
        // Centroid = mean of the story's article embeddings (pgvector avg aggregate).
        await sql`update stories set centroid = (select avg(embedding) from articles where story_id = ${storyId} and embedding is not null)
                  where id = ${storyId}`;
        const st = recentTokens.get(storyId);
        if (st) st.tokens = [...new Set([...st.tokens, ...toks])].slice(0, 120);
        if (a.link_hash) hashToStory.set(a.link_hash, storyId);
        touched.add(storyId);
      };
      const createStory = async (a: NewArticle, toks: string[]) => {
        const [row] = await sql<{ id: number }[]>`
          insert into stories (headline, summary, category, first_seen_at, last_updated_at, primary_url, tokens, needs_summary)
          values (${truncate(a.title, 160)}, ${firstSentences(a.content ?? a.title, 2)}, ${guessCategory(itemText(a))},
                  ${a.published_at}, ${a.published_at}, ${a.link_url ?? a.url}, ${toks.join(" ")}, true)
          returning id`;
        const id = Number(row.id);
        recentTokens.set(id, { headline: a.title, tokens: toks });
        created.add(id);
        await attach(a, id, []);
      };

      // Lexical overlap mapped onto the cosine scale (0.18 ~ candidate, 0.45 ~ auto-merge).
      const lexToSim = (lex: number) =>
        lex >= 0.45 ? env.simAutoMerge + 0.01
          : lex >= 0.18 ? env.simCandidate + ((lex - 0.18) / 0.27) * (env.simAutoMerge - env.simCandidate)
          : lex;

      const candidates = async (a: NewArticle, toks: string[]): Promise<Candidate[]> => {
        if (embedded.has(Number(a.id))) {
          const rows = await sql<{ id: number; headline: string; sim: number; tokens: string | null }[]>`
            select s.id, s.headline, s.tokens, (1 - (s.centroid <=> a.embedding))::float8 as sim
            from stories s, articles a
            where a.id = ${a.id} and s.merged_into is null and s.centroid is not null
              and s.last_updated_at > now() - interval '72 hours'
            order by s.centroid <=> a.embedding
            limit 3`;
          return rows.map((r) => ({ id: Number(r.id), headline: r.headline, sim: r.sim, lex: jaccard(toks, (r.tokens ?? "").split(" ").filter(Boolean)) }));
        }
        const scored: Candidate[] = [];
        for (const [id, s] of recentTokens) {
          const lex = jaccard(toks, s.tokens);
          scored.push({ id, headline: s.headline, sim: lexToSim(lex), lex });
        }
        return scored.sort((x, y) => y.sim - x.sim).slice(0, 3);
      };

      // 5. Cluster.
      const ambiguous: { a: NewArticle; toks: string[]; best: Candidate[] }[] = [];
      const pendingHashes = new Set<string>();
      for (const a of relevant) {
        if (timeLeft() < 15_000) break; // leave the rest as 'new' for the next run
        const toks = tokenize(a.title + " " + (a.content ?? "").slice(0, 200));
        const isDigest = a.tier === "newsletter" && DIGEST_TITLE.test(a.title);

        const exact = a.link_hash ? hashToStory.get(a.link_hash) : undefined;
        if (exact) {
          await attach(a, exact, toks);
          continue;
        }
        const best = await candidates(a, toks);
        if (a.link_hash && pendingHashes.has(a.link_hash)) {
          ambiguous.push({ a, toks, best: best.filter((b) => b.sim >= env.simCandidate) });
          continue;
        }
        const top = best[0];
        if (top && (top.sim >= env.simAutoMerge || top.lex >= 0.55)) await attach(a, top.id, toks);
        else if (top && top.sim >= env.simCandidate) {
          ambiguous.push({ a, toks, best: best.filter((b) => b.sim >= env.simCandidate) });
          if (a.link_hash) pendingHashes.add(a.link_hash);
        } else if (isDigest) {
          await sql`update articles set status = 'irrelevant' where id = ${a.id}`;
          irrelevant++;
        } else await createStory(a, toks);
      }

      // Borderline matches: ask Gemini "same specific event?" in one batch.
      if (ambiguous.length) {
        const decisions = hasLLM() && timeLeft() > 22_000
          ? await adjudicate(
              ambiguous.filter((x) => x.best.length).map<AdjudicationInput>((x) => ({
                i: Number(x.a.id), title: x.a.title, snippet: x.a.content ?? "",
                candidates: x.best.map((b) => ({ id: b.id, headline: b.headline })),
              })),
              usage,
            )
          : new Map<number, number | null>();
        for (const x of ambiguous) {
          const exactNow = x.a.link_hash ? hashToStory.get(x.a.link_hash) : undefined;
          if (exactNow) {
            await attach(x.a, exactNow, x.toks);
            continue;
          }
          const isDigest = x.a.tier === "newsletter" && DIGEST_TITLE.test(x.a.title);
          const d = decisions.get(Number(x.a.id));
          const fallback = x.best[0] && (x.best[0].sim >= (env.simAutoMerge + env.simCandidate) / 2 || x.best[0].lex >= 0.2) ? x.best[0].id : null;
          const target = d !== undefined ? d : fallback;
          if (target) await attach(x.a, target, x.toks);
          else if (isDigest) {
            await sql`update articles set status = 'irrelevant' where id = ${x.a.id}`;
            irrelevant++;
          } else await createStory(x.a, x.toks);
        }
      }

      mark("clustered");
      for (const id of touched) {
        const st = recentTokens.get(id);
        if (st) await sql`update stories set tokens = ${st.tokens.join(" ")} where id = ${id}`;
      }
      result.storiesCreated = created.size;
      result.storiesUpdated = [...touched].filter((id) => !created.has(id)).length;
      await refreshStories([...touched]);
    }

    // 6. Repair + merge pass: embed articles that missed embeddings (e.g. during an API
    //    outage), then merge duplicate stories (auto above 0.93, Gemini-checked above 0.80).
    if (hasLLM() && timeLeft() > 25_000) await backfillEmbeddings(usage, errors);
    if (timeLeft() > 10_000) result.storiesMerged = await mergePass(usage, timeLeft, errors);
    // 7. Summaries.
    mark("merged");
    if (timeLeft() > 15_000) result.summariesWritten = await summarizePending(usage, timeLeft, errors);
    mark("summarized");

    result.status = errors.length ? "partial" : "success";
  } catch (e) {
    result.status = "failed";
    errors.push(`fatal: ${(e as Error).message}`);
  } finally {
    result.durationMs = Date.now() - t0;
    await sql`
      update ingestion_runs set status = ${result.status}, finished_at = now(), duration_ms = ${result.durationMs},
        items_fetched = ${result.itemsFetched}, items_new = ${result.itemsNew}, items_irrelevant = ${irrelevant},
        stories_created = ${result.storiesCreated}, stories_updated = ${result.storiesUpdated},
        stories_merged = ${result.storiesMerged}, summaries_written = ${result.summariesWritten},
        llm_calls = ${usage.calls}, llm_tokens = ${usage.tokens},
        per_source = ${sql.json({ ...perSource, _phases: phases })}, errors = ${sql.json(errors)}
      where id = ${runId}`;
    console.log(`[ingest ${runId}] ${result.status} in ${result.durationMs}ms`, JSON.stringify({ phases, errors: errors.slice(0, 5) }));
  }
  return result;
}

/** Recompute counters, primary link, status and ranking score for the given stories. */
export async function refreshStories(ids: number[]) {
  if (!ids.length) return;
  await sql`
    with agg as (
      select a.story_id,
             count(distinct case when a.source_id = 'x' then 'x:' || lower(coalesce(a.author_handle, a.id::text)) else a.source_id end)::float8 as n_sources,
             count(*) filter (where a.source_id = 'x') as n_x,
             min(a.published_at) as first_pub,
             max(a.published_at) as last_pub,
             max(case when a.source_id = 'x' then 1.0 else s.weight end)::float8 as max_weight,
             coalesce(sum(a.engagement), 0)::float8 as eng,
             bool_or(s.tier in ('official', 'media')) as confirmed
      from articles a join sources s on s.id = a.source_id
      where a.story_id in ${sql(ids)}
      group by a.story_id
    )
    update stories st set
      source_count = agg.n_sources,
      x_count = agg.n_x,
      first_seen_at = least(st.first_seen_at, agg.first_pub),
      last_updated_at = greatest(st.last_updated_at, agg.last_pub),
      needs_summary = st.needs_summary or agg.n_sources > st.summary_source_count,
      status = case when agg.confirmed then 'confirmed' else st.status end,
      primary_url = coalesce((
        select coalesce(a2.link_url, a2.url) from articles a2 join sources s2 on s2.id = a2.source_id
        where a2.story_id = st.id
        order by case s2.tier when 'official' then 0 when 'media' then 1 when 'newsletter' then 2 when 'community' then 3 else 4 end, a2.published_at
        limit 1), st.primary_url),
      base_score = 0.40 * (st.importance / 10.0)
                 + 0.25 * least(1.0, ln(1 + agg.n_sources) / ln(9))
                 + 0.20 * least(1.0, agg.max_weight / 1.6)
                 + 0.15 * least(1.0, log(1 + greatest(agg.eng, 0)) / 4.0)
    from agg where st.id = agg.story_id`;
}

/** Embed clustered articles that have no embedding yet, and refresh their stories' centroids. */
async function backfillEmbeddings(usage: Usage, errors: string[]) {
  const rows = await sql<{ id: number; title: string; content: string | null; story_id: number }[]>`
    select a.id, a.title, a.content, a.story_id from articles a join stories s on s.id = a.story_id
    where a.embedding is null and a.status = 'clustered' and s.merged_into is null
      and s.last_updated_at > now() - interval '48 hours'
    order by a.published_at desc limit 60`;
  if (!rows.length) return;
  try {
    const vecs = await within(embedBatch(rows.map(itemText), usage), 15_000, "embedding backfill");
    const vals = rows.flatMap((a, k) => (vecs[k] ? [[String(a.id), vec(vecs[k])]] : []));
    if (!vals.length) return;
    await sql`update articles a set embedding = v.e::vector from (values ${sql(vals)}) as v(id, e) where a.id = v.id::bigint`;
    const storyIds = [...new Set(rows.map((r) => Number(r.story_id)))];
    await sql`update stories s set centroid = (select avg(embedding) from articles a where a.story_id = s.id and a.embedding is not null)
              where s.id in ${sql(storyIds)}`;
  } catch (e) {
    errors.push(`embedding backfill: ${(e as Error).message.slice(0, 160)}`);
  }
}

async function mergeStories(keep: number, drop: number) {
  await sql.begin(async (tx) => {
    await tx`set local lock_timeout = '5s'`;
    await tx`update articles set story_id = ${keep} where story_id = ${drop}`;
    await tx`update stories set merged_into = ${keep} where id = ${drop}`;
    await tx`update stories set needs_summary = true,
               centroid = (select avg(embedding) from articles where story_id = ${keep} and embedding is not null)
             where id = ${keep}`;
  });
  await refreshStories([keep]);
}

/** Duplicates that slipped through: near-identical pairs merge directly; likely pairs are checked by Gemini. */
async function mergePass(usage: Usage, timeLeft: () => number, errors: string[]): Promise<number> {
  const autoThreshold = Math.max(0.93, env.simAutoMerge + 0.03);
  const checkThreshold = Math.min(env.simMergeCheck, autoThreshold);
  const pairs = await sql<{ a: number; b: number; a_n: number; b_n: number; sim: number; a_h: string; b_h: string; a_s: string | null; b_s: string | null }[]>`
    select s1.id as a, s2.id as b, s1.source_count as a_n, s2.source_count as b_n,
           (1 - (s1.centroid <=> s2.centroid))::float8 as sim,
           s1.headline as a_h, s2.headline as b_h, s1.summary as a_s, s2.summary as b_s
    from stories s1 join stories s2 on s1.id < s2.id
    where s1.merged_into is null and s2.merged_into is null
      and s1.centroid is not null and s2.centroid is not null
      and s1.last_updated_at > now() - interval '48 hours' and s2.last_updated_at > now() - interval '48 hours'
      and 1 - (s1.centroid <=> s2.centroid) >= ${checkThreshold}
      and not exists (select 1 from story_pair_checks c where c.a = s1.id and c.b = s2.id)
    order by s1.centroid <=> s2.centroid
    limit 25`;
  const gone = new Set<number>();
  let merges = 0;

  // Pairs below the auto threshold: one batched Gemini call decides.
  const toCheck = pairs.filter((p) => p.sim < autoThreshold).slice(0, 15);
  const sameKeys = new Set<number>();
  if (toCheck.length && hasLLM() && timeLeft() > 15_000) {
    try {
      const res = await within(
        samePairs(toCheck.map((p, k) => ({ k, a: `${p.a_h}. ${p.a_s ?? ""}`, b: `${p.b_h}. ${p.b_s ?? ""}` })), usage),
        12_000,
        "merge check",
      );
      res.forEach((k) => sameKeys.add(k));
      const rows = toCheck.map((p, k) => ({ a: Number(p.a), b: Number(p.b), same: res.has(k) }));
      await sql`insert into story_pair_checks ${sql(rows)} on conflict (a, b) do nothing`;
    } catch (e) {
      errors.push(`merge check: ${(e as Error).message.slice(0, 160)}`);
    }
  }

  for (const p of pairs) {
    const isSame = p.sim >= autoThreshold || sameKeys.has(toCheck.indexOf(p));
    if (!isSame || merges >= 10) continue;
    const [keep, drop] = p.a_n >= p.b_n ? [Number(p.a), Number(p.b)] : [Number(p.b), Number(p.a)];
    if (gone.has(keep) || gone.has(drop)) continue;
    await mergeStories(keep, drop);
    gone.add(drop);
    merges++;
  }
  return merges;
}

async function summarizePending(usage: Usage, timeLeft: () => number, errors: string[]): Promise<number> {
  const pending = await sql<{ id: number; source_count: number }[]>`
    select id, source_count from stories
    where needs_summary and merged_into is null and last_updated_at > now() - interval '72 hours'
      and (summarized_at is null or summarized_at < now() - interval '8 minutes')
    order by (summarized_at is null) desc, base_score desc, last_updated_at desc
    limit ${env.maxSummariesPerRun}`;
  let written = 0;
  let quotaHit = false;
  const queue = [...pending];
  // One at a time: gentle on Gemini free-tier rate limits. Stop calling Gemini once quota is hit.
  const worker = async () => {
    while (queue.length && timeLeft() > 15_000) {
      const story = queue.shift()!;
      const arts = await sql<{ name: string; tier: string; published_at: Date; title: string; content: string | null; url: string }[]>`
        select s.name, s.tier, a.published_at, a.title, a.content, coalesce(a.link_url, a.url) as url
        from articles a join sources s on s.id = a.source_id
        where a.story_id = ${story.id}
        order by case s.tier when 'official' then 0 when 'media' then 1 else 2 end, a.published_at
        limit 10`;
      if (!arts.length) continue;
      const inputs: SummaryInput[] = arts.map((x) => ({
        source: x.name, tier: x.tier, publishedAt: x.published_at, title: x.title, content: x.content ?? "", url: x.url,
      }));
      let s;
      let by = "extractive";
      if (hasLLM() && !quotaHit) {
        try {
          s = await summarizeStory(inputs, usage);
          by = lastModelUsed() ?? env.geminiModel;
        } catch (e) {
          const msg = (e as Error).message;
          errors.push(`summary ${story.id}: ${msg.slice(0, 160)}`);
          if (/gemini (429|503)/.test(msg)) quotaHit = true;
        }
      }
      if (!s) {
        // Leave it for the next run rather than publishing an extractive summary,
        // unless Gemini is off entirely.
        if (hasLLM()) continue;
        s = fallbackSummary(inputs);
      }
      await sql`
        update stories set headline = ${s.headline}, summary = ${s.summary}, key_points = ${sql.json(s.key_points)},
          why_it_matters = ${s.why_it_matters}, category = ${s.category}, entities = ${sql.json(s.entities)},
          importance = ${s.importance},
          status = case when status = 'confirmed' then 'confirmed' else ${s.status} end,
          needs_summary = false, summary_source_count = ${story.source_count},
          summarized_at = now(), summarized_by = ${by}
        where id = ${story.id}`;
      written++;
    }
  };
  await worker();
  if (pending.length) await refreshStories(pending.map((p) => Number(p.id)));
  return written;
}
