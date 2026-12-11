import { sql, migrate } from "./db";
import { env } from "./env";

export interface FeedStory {
  id: number;
  headline: string;
  summary: string | null;
  why_it_matters: string | null;
  category: string;
  importance: number;
  status: string;
  first_seen_at: Date;
  last_updated_at: Date;
  primary_url: string | null;
  source_count: number;
  x_count: number;
  rank: number;
  sources: { name: string; tier: string; handle: string | null; avatar: string | null }[];
}

const visible = () => sql`s.merged_into is null
  and (s.summarized_at is not null or s.created_at < now() - interval '15 minutes')`;

export async function getFeed(opts: { category?: string; sort?: "top" | "latest"; limit?: number; q?: string }) {
  await migrate();
  const limit = Math.min(opts.limit ?? 40, 100);
  const cat = opts.category && opts.category !== "All" ? opts.category : null;
  const q = opts.q?.trim() ? `%${opts.q.trim().toLowerCase()}%` : null;
  const order =
    opts.sort === "latest"
      ? sql`s.last_updated_at desc`
      : sql`rank desc`;
  return sql<FeedStory[]>`
    select s.id, s.headline, s.summary, s.why_it_matters, s.category, s.importance, s.status,
           s.first_seen_at, s.last_updated_at, s.primary_url, s.source_count, s.x_count,
           (s.base_score * exp(-extract(epoch from (now() - greatest(s.first_seen_at, s.last_updated_at - interval '6 hours'))) / 3600.0 / 18.0))::float8 as rank,
           coalesce((
             select json_agg(x) from (
               select distinct on (coalesce(a.author_handle, so.name)) so.name, so.tier,
                      case when a.source_id = 'x' then a.author_handle end as handle,
                      case when a.source_id = 'x' then a.author_avatar end as avatar
               from articles a join sources so on so.id = a.source_id
               where a.story_id = s.id
               order by coalesce(a.author_handle, so.name), a.published_at
               limit 6
             ) x), '[]') as sources
    from stories s
    where ${visible()}
      and s.last_updated_at > now() - interval '72 hours'
      ${cat ? sql`and s.category = ${cat}` : sql``}
      ${q ? sql`and (lower(s.headline) like ${q} or lower(coalesce(s.summary, '')) like ${q} or s.entities::text ilike ${q})` : sql``}
    order by ${order}
    limit ${limit}`;
}

export interface StoryArticle {
  id: number;
  source_id: string;
  source_name: string;
  tier: string;
  title: string;
  content: string | null;
  url: string;
  link_url: string | null;
  author: string | null;
  author_handle: string | null;
  author_avatar: string | null;
  published_at: Date;
  engagement: number;
}

export async function getStory(id: number) {
  await migrate();
  const [story] = await sql<(FeedStory & { key_points: string[]; entities: string[]; summarized_by: string | null; merged_into: number | null })[]>`
    select s.id, s.headline, s.summary, s.key_points, s.why_it_matters, s.category, s.entities, s.importance, s.status,
           s.first_seen_at, s.last_updated_at, s.primary_url, s.source_count, s.x_count, s.summarized_by, s.merged_into,
           s.base_score as rank, '[]'::json as sources
    from stories s where s.id = ${id}`;
  if (!story) return null;
  if (story.merged_into) return { redirectTo: Number(story.merged_into) } as const;
  const articles = await sql<StoryArticle[]>`
    select a.id, a.source_id, so.name as source_name, so.tier, a.title, a.content, a.url, a.link_url, a.author,
           a.author_handle, a.author_avatar, a.published_at, a.engagement
    from articles a join sources so on so.id = a.source_id
    where a.story_id = ${id}
    order by a.published_at asc`;
  const related = await sql<{ id: number; headline: string; category: string; last_updated_at: Date }[]>`
    select id, headline, category, last_updated_at from stories s
    where ${visible()} and s.id <> ${id} and s.category = ${story.category}
      and s.last_updated_at > now() - interval '72 hours'
    order by s.base_score desc limit 5`;
  return { story, articles, related } as const;
}

export interface PipelineStatus {
  lastSuccessAt: Date | null;
  lastRunAt: Date | null;
  stories24h: number;
  sources: number;
}

export async function getStatus(): Promise<PipelineStatus> {
  await migrate();
  const [row] = await sql<{ last_success: Date | null; last_run: Date | null; stories: number; sources: number }[]>`
    select (select max(finished_at) from ingestion_runs where status in ('success', 'partial')) as last_success,
           (select max(started_at) from ingestion_runs where status <> 'skipped') as last_run,
           (select count(*)::int from stories s where ${visible()} and s.last_updated_at > now() - interval '24 hours') as stories,
           (select count(*)::int from sources where enabled and last_success_at > now() - interval '1 hour') as sources`;
  return { lastSuccessAt: row.last_success, lastRunAt: row.last_run, stories24h: row.stories, sources: row.sources };
}

export function isStale(status: PipelineStatus) {
  const ref = status.lastRunAt ?? status.lastSuccessAt;
  return !ref || Date.now() - new Date(ref).getTime() > env.staleAfterMs;
}

export async function countNewSince(since: Date) {
  await migrate();
  const [row] = await sql<{ n: number }[]>`
    select count(*)::int as n from stories s where ${visible()} and s.created_at > ${since}`;
  return row.n;
}
