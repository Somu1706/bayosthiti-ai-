# Signal — submission note

**Live site:** https://bayosthiti-ai.vercel.app  
**Admin dashboard:** https://bayosthiti-ai.vercel.app/admin (user `admin`, password shared separately)  
**Pipeline health (public):** https://bayosthiti-ai.vercel.app/api/status  
**Repository:** https://github.com/Somu1706/Bayosthiti-AI-

## What I built

Signal is a real-time AI news site. AI news breaks on X, gets confirmed on lab blogs, explained by reporters and argued about on Hacker News, usually as a dozen separate links. Signal turns that into **one story per event**. Every 10 minutes it pulls 44 hand-picked X accounts and 17 feeds (AI labs, newsrooms, Hacker News, newsletters). It filters noise, merges reports about the same event, and writes a short summary, key points and a "why it matters" line from the linked sources only. Each story page has a **coverage timeline** showing who reported it and when (e.g. "X was 42 minutes ahead of the first press report"). The **admin dashboard** shows audience analytics (visitors, engaged time, impressions → opens → source clicks, read time per story, sessions, referrers, devices) and pipeline health (run history, longest gap between runs, per-source status, noise filtered, dedup ratio, Gemini usage and cost).

**Stack:** Next.js 14 on Vercel (Mumbai region) · Supabase Postgres + pgvector · Google Gemini (embeddings + Flash-Lite) · twitterapi.io for X · cron-job.org every 10 minutes.

## Key decisions and trade-offs

- **Dedup in layers, cheapest first.** (1) Exact canonical-link match: a tweet linking the OpenAI post joins that post's story. (2) Cosine similarity of Gemini embeddings against the last 72h of story centroids in pgvector. (3) Gemini decides only the borderline band, with one question: "same specific event?" Same company is not enough. (4) A merge pass re-checks likely duplicate pairs and remembers its decisions.
- **Trust over volume.** Stories seen only on social media or Hacker News are labelled *developing* until press or an official source confirms them. Newsletter digests can confirm a story but never create one. Ranking blends importance, independent sources, source quality and engagement, so a viral post doesn't outrank a major release.
- **X without the official API.** Nitter mirrors were down, so I used twitterapi.io's search, which is cheap but unofficial. The official X API v2 is a one-variable swap.
- **Free-tier friendly by design.** X searches are grouped (11 accounts each) and rotate between runs to respect a 1-request-per-5-seconds limit. Gemini calls are batched, capped per run, and fall back across models when one is busy or rate-limited. The site still works without an AI key (extractive summaries, lexical dedup).
- **Analytics built in-house.** No third-party tracker and no cookies. Time on site counts only while the tab is visible *and* the reader was recently active. Bots and my own admin visits are excluded.

## What broke in production, and how I fixed it

- **Runs timed out.** Vercel ran functions in the US while the database is in Mumbai, so each query crossed the world. Fix: pinned functions to Mumbai (`bom1`), batched database writes, and gave every phase a hard deadline inside Vercel's 60-second limit. Leftover work carries over to the next run.
- **A stuck database lock.** The schema setup ran on every cold start and could wait behind a killed run. Fix: setup now runs once, with lock timeouts.
- **Provider limits.** twitterapi.io's free tier (1 request / 5s), Gemini 503/429/404 errors, and Reddit blocking cloud servers. Fix: paced and rotating X searches, a Gemini model fallback chain with quota-aware summaries, and Reddit switched off.
- **X returned zero posts.** A secret-protected diagnostic (`/api/ingest?debug=x`) showed the searches worked, but the window since the last run was too short. Fix: always look back at least 60 minutes.
- **Duplicates slipped through** while Gemini was rate-limited. Fix: embedding backfill plus a Gemini-checked merge pass.

## How I used AI tools

I used AI throughout this project. I used it to research the AI-news landscape (newsletters like TLDR AI, The Rundown and AINews, and current options for getting data from X), to plan the scope, and to write most of the code. It also guided me step by step through deployment: setting up Supabase, Vercel, twitterapi.io and the 10-minute schedule. When the live site ran into problems, we debugged them together using the run logs, the public status endpoint and a small diagnostic. The commit history shows that process, from my first version to each production fix. Working this way let me ship and harden a complete product within the challenge window. It also taught me a lot about how a real pipeline fails, and how to make it observable enough to fix.

## What's rough / next steps

- Similarity thresholds (0.75 / 0.90, merge check 0.80) are starting points, not tuned on a labelled set. Next: label ~100 story pairs and measure precision/recall.
- X coverage is a curated account list with no trend discovery, and depends on a third-party API. A paid tier would allow fetching every group on every run.
- Gemini's free tier limits how many summaries are written per run. New stories show an extractive summary until their turn.
- Analytics counts browsers, not people, and there are no retention cohorts yet.
