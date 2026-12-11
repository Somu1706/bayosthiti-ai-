# signal. — AI news without the noise

A real-time AI news site. Every 10 minutes it pulls 44 hand-picked X accounts plus 17 feeds (AI labs, journalists, Hacker News, newsletters). It drops noise, merges overlapping coverage into **one story per event**, summarizes each story from its sources only, and keeps a timeline of who reported it, when, with links. The admin dashboard shows audience analytics and pipeline health.

- **Live:** https://bayosthiti-ai.vercel.app
- **Admin:** https://bayosthiti-ai.vercel.app/admin (HTTP Basic auth, user `admin`)
- **Pipeline health (public JSON):** https://bayosthiti-ai.vercel.app/api/status
- **Methodology:** https://bayosthiti-ai.vercel.app/about
- **Submission note:** [SUBMISSION_NOTE.md](SUBMISSION_NOTE.md)

## Stack

- **Next.js 14** (App Router, TypeScript) on Vercel, functions pinned to Mumbai (`bom1`, next to the database), Tailwind, Recharts
- **Supabase Postgres + pgvector**, accessed directly with the `postgres` driver (shared/transaction pooler URL)
- **Google Gemini**: `gemini-embedding-001` (1536 dims, batched) + Flash-Lite in JSON mode, with an automatic model fallback chain
- **X:** twitterapi.io (paced for the free tier) or the official X API v2
- **Schedulers:** cron-job.org every 10 min (primary), Supabase `pg_cron` (optional backup), a daily Vercel cron, plus a run triggered by the next visit if the site goes stale

## How it works

```
cron-job.org (every 10 min) / pg_cron ──► GET /api/ingest  (Bearer CRON_SECRET)
                                                │
  fetch all sources in parallel, each isolated ─┤  X (44 accounts in 4 groups of 11, 2 groups per run, >= 60 min window)
                                                │  6 lab blogs · 5 newsrooms · HN (AI-filtered) · 5 newsletters
                                                ▼
  upsert articles (unique per source+id, canonical-URL hash, t.co links expanded, items > 72h dropped)
                                                ▼
  Gemini batch "is this news?" for X posts ──► batch embeddings ──► pgvector clustering:
     exact link match │ cosine ≥ 0.90 merge │ 0.75–0.90 → Gemini "same specific event?" │ else new story
                                                ▼
  embedding backfill → merge pass (≥ 0.93 merge, ≥ 0.80 Gemini-checked) → summarize new/changed stories (capped, time-boxed) → rank
```

- **Story centroid** = `avg(embedding)` of its articles (pgvector aggregate), recomputed on every attach.
- **Ranking:** `0.40·importance + 0.25·log(independent sources) + 0.20·source quality + 0.15·log(engagement)`, decayed over ~18h. Each X account counts as its own source.
- **Trust:** stories reported only on social media are marked *developing* until press or an official source confirms. Newsletter digests can confirm a story but never create one.
- **Time-boxed:** a run stops before Vercel's 60s limit. Unprocessed items stay `new` and are handled by the next run. Runs are serialized with a Postgres advisory lock.
- **Graceful degradation:** no Gemini key → extractive summaries + lexical dedup. A failing source → shown in admin source health, the run continues. A busy or rate-limited Gemini model → the next model in the chain; on quota errors the run stops calling Gemini and the remaining stories retry next run.
- **Free-tier pacing:** twitterapi.io allows 1 request / 5s, so X searches run one at a time and rotate between runs. Reddit blocks cloud servers (HTTP 403) and is disabled.
- **Observability:** every run records phase timings, per-source counts and errors. `/api/status` shows the last run publicly, and `/api/ingest?key=<CRON_SECRET>&debug=x` probes twitterapi.io (never returns the key).
- **No vector index on purpose:** at hundreds of items/day an exact scan is fast, and it avoids the low-recall problem of an `ivfflat` index built on an empty table.

**Analytics** (first-party, no cookies): anonymous visitor + session IDs in localStorage. Events: page views on every route change, story impressions (≥50% visible), story opens, outbound source clicks, filters, scroll depth, and 15s heartbeats sent only while the tab is visible **and** the user was active in the last 60s (engaged time, not tab-open time). Bots and the admin's own visits are excluded.

**Admin:** live users, visitors (new/returning), sessions, engaged time (avg + median), bounce rate, impressions → opens click-through rate, outbound clicks by destination, top stories with read time, where opens come from, referrers, devices/countries, recent sessions. Pipeline: last successful run, **longest gap between runs** (proves ≤15 min), success rate, noise filtered, dedup ratio, stories that broke on X first, per-source health, Gemini calls and cost, run history with errors, and a "Run ingestion now" button.

## Deploy (~20 minutes)

1. **Supabase:** create a project. Copy *Project Settings → Database → Connection string → Transaction pooler* → `DATABASE_URL`. No SQL to run: tables are created on the first request. If you ran the old schema, those tables are kept as `*_v1`.
2. **Keys:** a Gemini API key (ai.google.dev) and an X key (twitterapi.io, or an X API bearer token).
3. **GitHub → Vercel:** push the repo, import it in Vercel, and add the env vars from `.env.example`. Deploy.
4. **Backfill:** open `https://<app>/api/ingest?key=<CRON_SECRET>` once.
5. **Scheduler (required):** Vercel's Hobby plan only allows daily crons (`vercel.json` keeps one daily run as a backstop). At **cron-job.org** create a job: URL `https://<app>/api/ingest?trigger=cron-job.org`, every 10 minutes, header `Authorization: Bearer <CRON_SECRET>`. Optional backup: run `supabase/cron.sql` in the Supabase SQL editor.
   - Keep the Vercel functions in the same region as the database (`"regions": ["bom1"]` in `vercel.json` for a Mumbai project). Cross-region queries make runs too slow for the 60s limit.
6. Open `/admin` and check that runs arrive every ~10 min and sources are healthy.

## Local development & tests

```bash
npm install
cp .env.example .env.local      # at least DATABASE_URL
npm run ingest                  # one ingestion pass
npm run dev                     # http://localhost:3000

# Offline end-to-end test (fixtures + mock Gemini; needs a local Postgres with pgvector)
DATABASE_URL=postgres://postgres@localhost:5432/signal_test npm run test:pipeline
```

## Layout

```
src/lib/sources.ts          sources + X accounts (weights, tiers)
src/lib/ingest/             fetchers (rss, community, x) + run.ts (the pipeline)
src/lib/ai/                 Gemini client, prompts (noise filter, same-event check, summaries), fallbacks
src/lib/db.ts               Postgres client + auto-migration (pgvector schema, RLS)
src/lib/queries.ts          feed/story queries;  src/lib/analytics.ts  dashboard queries
src/middleware.ts           Basic auth for /admin
src/components/Tracker.tsx  analytics client
```
