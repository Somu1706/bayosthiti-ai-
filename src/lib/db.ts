import postgres from "postgres";
import { env } from "./env";

// Direct Postgres connection to the Supabase database (transaction pooler URL).
// `prepare: false` is required by transaction-mode poolers.
declare global {
  var __sql: ReturnType<typeof postgres> | undefined;
  var __migrated: Promise<void> | undefined;
}

function createClient() {
  if (!env.databaseUrl) throw new Error("DATABASE_URL is not set");
  const local = /localhost|127\.0\.0\.1/.test(env.databaseUrl);
  return postgres(env.databaseUrl, {
    max: 10,
    prepare: false,
    idle_timeout: 20,
    connect_timeout: 15,
    ssl: local ? false : "require",
    onnotice: () => {},
  });
}

const client = () => (globalThis.__sql ??= createClient());

// Lazy: nothing connects until the first query (so `next build` needs no database).
export const sql = new Proxy(function () {} as unknown as ReturnType<typeof postgres>, {
  apply: (_t, _this, args) => (client() as unknown as (...a: unknown[]) => unknown)(...args),
  get: (_t, prop) => {
    const c = client() as unknown as Record<string | symbol, unknown>;
    const v = c[prop];
    return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(c) : v;
  },
});

/** pgvector literal for a JS array: pass as ${vec(x)}::vector */
export const vec = (v: number[]) => `[${v.join(",")}]`;

const SCHEMA = /* sql */ `
create extension if not exists vector;

-- One-time, non-destructive upgrade from the first version's schema (Nitter era):
-- its tables are renamed to *_v1 instead of dropped.
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'ingestion_runs' and column_name = 'ok') then
    alter table if exists analytics_events rename to analytics_events_v1;
    alter table if exists ingestion_runs rename to ingestion_runs_v1;
    alter table if exists articles rename to articles_v1;
    alter table if exists stories rename to stories_v1;
    alter table if exists sources rename to sources_v1;
    drop function if exists match_story(vector, float, int);
  end if;
end $$;

create table if not exists sources (
  id text primary key,
  name text not null,
  kind text not null,                 -- rss | x | hn | reddit
  url text,
  homepage text,
  weight real not null default 1,
  tier text not null default 'media', -- official | media | community | newsletter | social
  enabled boolean not null default true,
  last_fetched_at timestamptz,
  last_success_at timestamptz,
  last_error text,
  last_item_count int,
  consecutive_failures int not null default 0
);

create table if not exists stories (
  id bigserial primary key,
  headline text not null,
  summary text,
  key_points jsonb not null default '[]',
  why_it_matters text,
  category text not null default 'Tooling',
  entities jsonb not null default '[]',
  importance int not null default 5,
  status text not null default 'developing',  -- developing | confirmed
  first_seen_at timestamptz not null,
  last_updated_at timestamptz not null,
  primary_url text,
  source_count int not null default 1,
  x_count int not null default 0,
  base_score real not null default 0,
  centroid vector(1536),
  tokens text,
  needs_summary boolean not null default true,
  summary_source_count int not null default 0,
  summarized_at timestamptz,
  summarized_by text,
  merged_into bigint,
  created_at timestamptz not null default now()
);
create index if not exists sig_stories_recent_idx on stories (last_updated_at desc) where merged_into is null;

create table if not exists articles (
  id bigserial primary key,
  source_id text not null references sources(id),
  external_id text not null,
  url text not null,
  link_url text,
  link_hash text,
  title text not null,
  content text,
  author text,
  author_handle text,
  author_avatar text,
  image_url text,
  published_at timestamptz not null,
  fetched_at timestamptz not null default now(),
  engagement int not null default 0,
  status text not null default 'new',  -- new | clustered | irrelevant
  embedding vector(1536),
  story_id bigint references stories(id),
  unique (source_id, external_id)
);
create index if not exists sig_articles_new_idx on articles (status) where status = 'new';
create index if not exists sig_articles_story_idx on articles (story_id);
create index if not exists sig_articles_link_idx on articles (link_hash);

create table if not exists ingestion_runs (
  id bigserial primary key,
  trigger text not null,
  status text not null default 'running', -- running | success | partial | failed
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  duration_ms int,
  items_fetched int not null default 0,
  items_new int not null default 0,
  items_irrelevant int not null default 0,
  stories_created int not null default 0,
  stories_updated int not null default 0,
  stories_merged int not null default 0,
  summaries_written int not null default 0,
  llm_calls int not null default 0,
  llm_tokens int not null default 0,
  per_source jsonb not null default '{}',
  errors jsonb not null default '[]'
);
create index if not exists sig_runs_started_idx on ingestion_runs (started_at desc);

-- Story pairs already checked by the LLM in the merge pass (so they aren't re-asked).
create table if not exists story_pair_checks (
  a bigint not null,
  b bigint not null,
  same boolean not null,
  checked_at timestamptz not null default now(),
  primary key (a, b)
);

create table if not exists analytics_events (
  id bigserial primary key,
  ts timestamptz not null default now(),
  visitor_id text not null,
  session_id text not null,
  type text not null,
  path text,
  story_id bigint,
  target_url text,
  source_id text,
  value real,
  referrer text,
  device text,
  country text,
  is_new_visitor boolean,
  meta jsonb
);
create index if not exists sig_events_ts_idx on analytics_events (ts desc);
create index if not exists sig_events_story_idx on analytics_events (story_id) where story_id is not null;

-- The app connects as the database owner. Enabling RLS with no policies blocks the
-- public Supabase REST API (anon key) from reading or writing these tables.
do $$
declare t text;
begin
  foreach t in array array['sources', 'stories', 'articles', 'ingestion_runs', 'analytics_events', 'story_pair_checks'] loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then
      execute format('alter table public.%I enable row level security', t);
    end if;
  end loop;
end $$;
`;

async function runMigration() {
  // Fast path: the current schema is already in place -> no DDL, no table locks.
  const [row] = await sql<{ ready: boolean }[]>`
    select exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'analytics_events' and column_name = 'session_id'
    ) and to_regclass('public.story_pair_checks') is not null as ready`;
  if (row?.ready) return;
  // First run only. lock_timeout makes DDL fail fast instead of queueing behind a stuck session.
  await sql.begin(async (tx) => {
    await tx`set local lock_timeout = '8s'`;
    await tx.unsafe(SCHEMA);
  });
}

export function migrate(): Promise<void> {
  if (!globalThis.__migrated) {
    globalThis.__migrated = runMigration()
      .then(() => undefined)
      .catch((err) => {
        globalThis.__migrated = undefined;
        throw err;
      });
  }
  return globalThis.__migrated;
}
