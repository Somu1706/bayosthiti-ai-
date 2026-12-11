# Signal — submission note

**Live:** https://bayosthiti-ai.vercel.app · **Admin:** https://bayosthiti-ai.vercel.app/admin (user `admin`, password shared separately) · **Repo:** https://github.com/Somu1706/Bayosthiti-AI-

## What I built
Signal is a real-time AI news site that turns scattered coverage into **one story per event**. Every 10 minutes it pulls 44 X accounts and 17 feeds (AI labs, newsrooms, Hacker News, newsletters), filters noise, merges reports about the same event, and summarizes each story from its sources only, with a "why it matters" line and links to every original. Story pages show a **coverage timeline** (e.g. "X was 42 minutes ahead of the press"). The **admin dashboard** tracks visitors, engaged time, impressions → opens → source clicks, read time per story and sessions, plus pipeline health: run history, longest gap between runs, source status and AI cost.
*Stack:* Next.js on Vercel · Supabase Postgres + pgvector · Gemini · twitterapi.io · cron-job.org.

## Key decisions and trade-offs
- **Layered dedup:** exact link match → embedding similarity in pgvector → Gemini decides only borderline cases ("same specific event?") → a merge pass for duplicates that slip through.
- **Trust signals:** social-only stories are marked *developing* until press or an official source confirms them. Ranking weighs independent sources and source quality, not just virality.
- **X without the official API:** Nitter was down, so I used twitterapi.io (cheap, unofficial). The official API is a one-variable swap.
- **Free-tier design:** paced, rotating X searches, batched Gemini calls with model fallback, and first-party cookieless analytics that count only active reading time.

## What broke and what's rough
- Runs timed out because Vercel ran in the US while the database is in Mumbai. Fixed with region pinning, batched writes and hard per-phase deadlines.
- Hit free-tier limits (X: 1 request / 5s; Gemini 429/503) and Reddit blocking cloud servers. Fixed with pacing, fallbacks and disabling Reddit.
- X returned 0 posts because the search window was too short (found with a diagnostic endpoint). The admin page timed out on a stuck query, so each panel is now time-boxed and failures are shown.
- **Still rough:** similarity thresholds aren't tuned on labelled data, X covers a curated account list only, Gemini's free tier limits summaries per run, and analytics counts browsers, not people.

## How I used AI tools
I used AI throughout: to research the AI-news landscape and options for X data, plan the scope, write most of the code, and guide me step by step through deploying on Supabase, Vercel and cron-job.org. When the live site broke, we debugged it together using run logs, a status endpoint and diagnostics. The commit history shows that process. It let me ship and harden a complete product in the time window, and I learned how real pipelines fail and how to make them observable.
