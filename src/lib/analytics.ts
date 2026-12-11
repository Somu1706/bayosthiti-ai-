import { sql, migrate } from "./db";

const HOST = String.raw`^https?://(?:www\.)?([^/:?#]+)`;

export async function getDashboard(hours: number) {
  await migrate();
  const since = new Date(Date.now() - hours * 3600_000);
  const unit = hours <= 48 ? "hour" : "day";

  const [
    overview,
    returning,
    live,
    sessionStats,
    series,
    topStories,
    readTime,
    outbound,
    clickOrigins,
    categories,
    searches,
    referrers,
    devices,
    countries,
    sessions,
  ] = await Promise.all([
    sql<{ visitors: number; new_visitors: number; sessions: number; page_views: number; story_opens: number; source_clicks: number; impressions: number; engaged_seconds: number; avg_scroll: number | null }[]>`
      select count(distinct visitor_id)::int as visitors,
             count(distinct visitor_id) filter (where is_new_visitor)::int as new_visitors,
             count(distinct session_id)::int as sessions,
             count(*) filter (where type = 'page_view')::int as page_views,
             count(*) filter (where type = 'story_open')::int as story_opens,
             count(*) filter (where type = 'source_click')::int as source_clicks,
             count(*) filter (where type = 'story_impression')::int as impressions,
             coalesce(sum(value) filter (where type = 'heartbeat'), 0)::float8 as engaged_seconds,
             (avg(value) filter (where type = 'scroll'))::float8 as avg_scroll
      from analytics_events where ts > ${since}`,
    sql<{ returning: number }[]>`
      select count(*)::int as returning from (
        select e.visitor_id from analytics_events e
        where e.visitor_id in (select distinct visitor_id from analytics_events where ts > ${since})
        group by e.visitor_id having count(distinct e.session_id) > 1) t`,
    sql<{ live: number }[]>`select count(distinct visitor_id)::int as live from analytics_events where ts > now() - interval '2 minutes'`,
    sql<{ median_engaged: number | null; bounce_rate: number | null; pages_per_session: number | null }[]>`
      select percentile_cont(0.5) within group (order by engaged)::float8 as median_engaged,
             avg(case when pv <= 1 and actions = 0 then 1.0 else 0.0 end)::float8 as bounce_rate,
             avg(pv)::float8 as pages_per_session
      from (
        select session_id,
               coalesce(sum(value) filter (where type = 'heartbeat'), 0) as engaged,
               count(*) filter (where type = 'page_view') as pv,
               count(*) filter (where type in ('story_open', 'source_click', 'filter', 'search')) as actions
        from analytics_events where ts > ${since} group by session_id) s`,
    sql<{ bucket: number; visitors: number; page_views: number; clicks: number }[]>`
      select (extract(epoch from date_trunc(${unit}, ts, 'UTC')) * 1000)::float8 as bucket, count(distinct visitor_id)::int as visitors,
             count(*) filter (where type = 'page_view')::int as page_views,
             count(*) filter (where type in ('story_open', 'source_click'))::int as clicks
      from analytics_events where ts > ${since} group by 1 order by 1`,
    sql<{ id: number; headline: string; category: string; impressions: number; opens: number; clicks: number }[]>`
      select s.id, s.headline, s.category,
             count(*) filter (where e.type = 'story_impression')::int as impressions,
             count(*) filter (where e.type = 'story_open')::int as opens,
             count(*) filter (where e.type = 'source_click')::int as clicks
      from analytics_events e join stories s on s.id = e.story_id
      where e.ts > ${since}
      group by s.id order by count(*) filter (where e.type in ('story_open', 'source_click')) desc, count(*) desc limit 12`,
    sql<{ id: number; seconds: number }[]>`
      select substring(path from '^/story/(\d+)')::bigint as id, sum(value)::float8 as seconds
      from analytics_events where type = 'heartbeat' and path like '/story/%' and ts > ${since} group by 1`,
    sql<{ host: string; clicks: number }[]>`
      select substring(target_url from ${HOST}) as host, count(*)::int as clicks
      from analytics_events where type = 'source_click' and ts > ${since} group by 1 order by 2 desc limit 10`,
    sql<{ origin: string; n: number }[]>`
      select coalesce(meta->>'from', 'feed') as origin, count(*)::int as n
      from analytics_events where type = 'story_open' and ts > ${since} group by 1 order by 2 desc`,
    sql<{ value: string; n: number }[]>`
      select meta->>'value' as value, count(*)::int as n from analytics_events
      where type = 'filter' and ts > ${since} and meta->>'kind' in ('category', 'sort') group by 1 order by 2 desc limit 10`,
    sql<{ q: string; n: number }[]>`
      select lower(meta->>'q') as q, count(*)::int as n from analytics_events
      where type = 'search' and ts > ${since} and coalesce(meta->>'q', '') <> '' group by 1 order by 2 desc limit 10`,
    sql<{ host: string; sessions: number }[]>`
      select coalesce(substring(referrer from ${HOST}), 'direct') as host, count(distinct session_id)::int as sessions
      from analytics_events where ts > ${since} group by 1 order by 2 desc limit 8`,
    sql<{ device: string; visitors: number }[]>`
      select coalesce(device, 'unknown') as device, count(distinct visitor_id)::int as visitors
      from analytics_events where ts > ${since} group by 1 order by 2 desc`,
    sql<{ country: string; visitors: number }[]>`
      select coalesce(country, '—') as country, count(distinct visitor_id)::int as visitors
      from analytics_events where ts > ${since} group by 1 order by 2 desc limit 8`,
    sql<{ session_id: string; started: Date; last: Date; pages: number; opens: number; clicks: number; engaged: number; device: string | null; country: string | null; referrer: string | null; entry: string | null }[]>`
      select session_id, min(ts) as started, max(ts) as last,
             count(*) filter (where type = 'page_view')::int as pages,
             count(*) filter (where type = 'story_open')::int as opens,
             count(*) filter (where type = 'source_click')::int as clicks,
             coalesce(sum(value) filter (where type = 'heartbeat'), 0)::float8 as engaged,
             max(device) as device, max(country) as country,
             max(substring(referrer from ${HOST})) as referrer,
             (array_agg(path order by ts) filter (where type = 'page_view'))[1] as entry
      from analytics_events where ts > ${since}
      group by session_id order by min(ts) desc limit 20`,
  ]);

  const reads = new Map(readTime.map((r) => [Number(r.id), r.seconds]));
  return {
    unit,
    overview: { ...overview[0], returning: returning[0].returning, live: live[0].live, ...sessionStats[0] },
    series,
    topStories: topStories.map((s) => ({ ...s, readSeconds: reads.get(Number(s.id)) ?? 0 })),
    outbound,
    clickOrigins,
    categories,
    searches,
    referrers,
    devices,
    countries,
    sessions,
  };
}

export async function getPipeline() {
  await migrate();
  const [summary, gaps, runs, sources, content, byCategory] = await Promise.all([
    sql<{ runs: number; ok: number; avg_ms: number | null; fetched: number; new_items: number; created: number; merged: number; summaries: number; llm_calls: number; llm_tokens: number; irrelevant: number; last_success: Date | null }[]>`
      select count(*)::int as runs,
             count(*) filter (where status in ('success', 'partial'))::int as ok,
             (avg(duration_ms) filter (where status <> 'skipped'))::float8 as avg_ms,
             coalesce(sum(items_fetched), 0)::int as fetched, coalesce(sum(items_new), 0)::int as new_items,
             coalesce(sum(stories_created), 0)::int as created, coalesce(sum(stories_merged), 0)::int as merged,
             coalesce(sum(summaries_written), 0)::int as summaries,
             coalesce(sum(llm_calls), 0)::int as llm_calls, coalesce(sum(llm_tokens), 0)::bigint::float8 as llm_tokens,
             coalesce(sum(items_irrelevant), 0)::int as irrelevant,
             max(finished_at) filter (where status in ('success', 'partial')) as last_success
      from ingestion_runs where started_at > now() - interval '24 hours' and status <> 'skipped'`,
    sql<{ max_gap_min: number | null; avg_gap_min: number | null }[]>`
      select (extract(epoch from max(gap)) / 60)::float8 as max_gap_min, (extract(epoch from avg(gap)) / 60)::float8 as avg_gap_min
      from (select started_at - lag(started_at) over (order by started_at) as gap
            from ingestion_runs where status in ('success', 'partial') and started_at > now() - interval '24 hours') t`,
    sql<{ id: number; trigger: string; status: string; started_at: Date; duration_ms: number | null; items_fetched: number; items_new: number; stories_created: number; stories_updated: number; stories_merged: number; summaries_written: number; llm_calls: number; errors: string[] }[]>`
      select id, trigger, status, started_at, duration_ms, items_fetched, items_new, stories_created, stories_updated,
             stories_merged, summaries_written, llm_calls, errors
      from ingestion_runs where status <> 'skipped' order by started_at desc limit 25`,
    sql<{ id: string; name: string; kind: string; tier: string; enabled: boolean; last_success_at: Date | null; last_fetched_at: Date | null; last_error: string | null; last_item_count: number | null; consecutive_failures: number; articles_24h: number; in_stories: number }[]>`
      select s.id, s.name, s.kind, s.tier, s.enabled, s.last_success_at, s.last_fetched_at, s.last_error, s.last_item_count, s.consecutive_failures,
             (select count(*)::int from articles a where a.source_id = s.id and a.fetched_at > now() - interval '24 hours') as articles_24h,
             (select count(*)::int from articles a where a.source_id = s.id and a.story_id is not null and a.fetched_at > now() - interval '24 hours') as in_stories
      from sources s order by s.enabled desc, s.tier, s.name`,
    sql<{ articles: number; clustered: number; irrelevant: number; stories: number; multi: number; x_first: number }[]>`
      select (select count(*)::int from articles where fetched_at > now() - interval '24 hours') as articles,
             (select count(*)::int from articles where fetched_at > now() - interval '24 hours' and story_id is not null) as clustered,
             (select count(*)::int from articles where fetched_at > now() - interval '24 hours' and status = 'irrelevant') as irrelevant,
             (select count(*)::int from stories where created_at > now() - interval '24 hours' and merged_into is null) as stories,
             (select count(*)::int from stories where created_at > now() - interval '24 hours' and merged_into is null and source_count > 1) as multi,
             (select count(*)::int from stories st where st.created_at > now() - interval '24 hours' and st.merged_into is null
                and (select a.source_id from articles a where a.story_id = st.id order by a.published_at limit 1) = 'x') as x_first`,
    sql<{ category: string; n: number }[]>`
      select category, count(*)::int as n from stories
      where merged_into is null and last_updated_at > now() - interval '24 hours' group by 1 order by 2 desc`,
  ]);
  return { summary: summary[0], gaps: gaps[0], runs, sources, content: content[0], byCategory };
}
