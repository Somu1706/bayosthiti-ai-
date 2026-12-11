# Signal — submission note (draft: edit before sending)

**Live:** https://YOUR-APP.vercel.app  
**Admin:** https://YOUR-APP.vercel.app/admin (user `admin`, password shared separately)  
**Repo:** https://github.com/YOUR/signal

## What I built

Signal is a real-time AI news site. AI news breaks on X, gets confirmed on lab blogs, explained by reporters and argued about on Hacker News, usually as twenty separate links. Signal turns that into one story per event. Every 10 minutes it pulls 44 hand-picked X accounts and ~19 feeds. It filters noise, merges reports about the same event using Gemini embeddings in pgvector, and summarizes each story from its sources only. Every story keeps a coverage timeline of who reported it and when, e.g. "X was 42 minutes ahead of the first press report". The admin dashboard covers audience (visitors, engaged time, impressions → opens → source clicks, read time per story, sessions, referrers) and pipeline health (run history, longest gap between runs, per-source failures, noise filtered, dedup ratio, Gemini cost).

## Key decisions and trade-offs

- **Supabase Postgres + pgvector, direct SQL.** One managed database for articles, vectors and analytics. I query it directly instead of through the REST client: vector math stays in SQL (story centroid = `avg(embedding)`), and RLS locks the public REST API out entirely.
- **X via twitterapi.io instead of Nitter or the paid firehose.** My first version used Nitter mirrors. They went down after X's legal action, which made X ingestion unreliable. I switched to twitterapi.io search (`from:` queries in 512-char chunks, only posts since the last run): cents per day. It is an unofficial API; the official X API v2 is a one-variable swap.
- **Dedup in layers, cheapest first.** Exact canonical-link match (a tweet linking the OpenAI post joins that post's story) → cosine similarity against the last 72h of story centroids → Gemini decides only the borderline band, with one question: "same specific event?" (same company is not enough) → a merge pass. I removed the original `ivfflat` index: built on an empty table it has low recall, and an exact scan is fast at this volume.
- **Cost and rate limits.** One batched embedding call and one batched noise-filter call per run. Summaries only for new or changed stories, capped per run and time-boxed under Vercel's 60s limit. Leftovers carry over to the next run.
- **Meeting ≤15 minutes on a free plan.** Vercel Hobby only allows daily crons, so an external scheduler (cron-job.org) calls a secret-protected endpoint every 10 minutes. GitHub Actions and Supabase `pg_cron` are backups, and a stale site triggers a background run on the next visit. The dashboard shows the longest gap between runs.
- **Trust signals over volume.** Social-only stories are marked *developing* until press or an official source confirms them. Newsletter digests can confirm a story but never create one. Ranking blends LLM importance, independent sources, source quality and engagement, so a viral post doesn't outrank a major release.
- **Analytics built in-house.** Time on site counts only while the tab is visible *and* the user was recently active. Bots and my own admin visits are excluded.

## How I used AI tools

I used ChatGPT and Claude to research the AI-newsletter landscape and plan scope, and Claude Code to write most of the code. My first version took ~2.5h. I then had Claude review it against the brief. That review found real problems: Nitter was down, Vercel Hobby rejects 10-minute crons, the admin page returned a 500 instead of a login prompt, HN pulled non-AI stories, old posts showed as new, and one LLM call per article would time out. A second pass fixed those, with an offline test harness (fixtures + mock Gemini server + local Postgres/pgvector) to check dedup before deploying. *(Edit this paragraph so it accurately describes your own role.)*

## What's rough

- Similarity thresholds (0.75 / 0.90) are starting points, not tuned on a labelled set. Next: label ~100 pairs and measure precision/recall.
- X coverage is a curated account list (no trend discovery) and depends on a third-party API.
- Reddit often blocks datacenter IPs, so it may show as failing in source health.
- Summaries can still drift from sources. Next: a faithfulness check and a "what changed since the first report" line.
- Analytics counts browsers, not people.
