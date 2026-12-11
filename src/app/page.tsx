import Link from "next/link";
import { waitUntil } from "@vercel/functions";
import { getFeed, getStatus, isStale, type FeedStory } from "@/lib/queries";
import { runIngestion } from "@/lib/ingest/run";
import { categoryStyle, CATEGORY_ORDER } from "@/lib/categories";
import { nowMs, timeAgo } from "@/lib/time";
import { LiveStatus } from "@/components/LiveStatus";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function sourceLabels(story: FeedStory): string[] {
  return story.sources.map((s) => (s.handle ? `@${s.handle}` : s.name));
}

export default async function Home() {
  const [stories, status] = await Promise.all([getFeed({ sort: "top", limit: 60 }), getStatus()]);

  // Safety net for the 15-minute requirement: if no run happened recently, this visit
  // triggers one in the background (waitUntil keeps the function alive after responding).
  if (isStale(status)) waitUntil(runIngestion("visit").then(() => undefined).catch(() => undefined));

  const now = nowMs();
  const [hero, ...rest] = stories; // already ranked: importance x independent sources x quality x engagement, time-decayed
  const latest = [...stories].sort((a, b) => new Date(b.first_seen_at).getTime() - new Date(a.first_seen_at).getTime()).slice(0, 6);

  const grouped: Record<string, FeedStory[]> = {};
  rest.forEach((st) => {
    const c = CATEGORY_ORDER.includes(st.category) ? st.category : "Other";
    (grouped[c] ??= []).push(st);
  });
  const orderedCategories = [...CATEGORY_ORDER, "Other"].filter((c) => grouped[c]?.length);

  return (
    <main className="min-h-screen">
      <div className="border-b border-[var(--border)] bg-[var(--panel)] sticky top-0 z-10">
        <div className="mx-auto max-w-5xl px-5 py-2 flex items-center text-[11px] font-mono text-[var(--muted-2)] uppercase tracking-widest">
          <LiveStatus
            lastSuccessAt={status.lastSuccessAt ? new Date(status.lastSuccessAt).toISOString() : null}
            stories24h={status.stories24h}
            renderedAt={now}
          />
        </div>
      </div>

      <header className="mx-auto max-w-5xl px-5 pt-10 pb-8 border-b border-[var(--border)]">
        <div className="flex items-end justify-between gap-6 flex-wrap">
          <div>
            <h1 className="font-serif text-5xl tracking-tight leading-none">
              signal<span className="text-[var(--accent)]">.</span>
            </h1>
            <p className="mt-3 text-sm text-[var(--muted-2)] max-w-md leading-relaxed">
              Everything happening in AI, deduplicated and summarized. One story per event, pulled from X, frontier labs, journalists and the developer community every 10 minutes.
            </p>
          </div>
          <nav className="font-mono text-[11px] uppercase tracking-widest text-[var(--muted)] flex flex-wrap gap-4">
            {CATEGORY_ORDER.map(
              (c) =>
                grouped[c] && (
                  <a key={c} href={`#${c.replace(/\s+/g, "-").toLowerCase()}`} data-track="category" data-value={c} className="hover:text-[var(--fg)] transition-colors">
                    {c}
                  </a>
                ),
            )}
            <Link href="/about" className="hover:text-[var(--fg)] transition-colors">How it works</Link>
          </nav>
        </div>
      </header>

      {stories.length === 0 && (
        <section className="mx-auto max-w-5xl px-5 py-16">
          <div className="card rounded-lg p-8 text-sm text-[var(--muted-2)]">
            <div className="font-mono text-[11px] uppercase tracking-widest text-[var(--muted)] mb-2">Waiting for signal</div>
            <p>The pipeline runs every 10 minutes and the first stories should land shortly.</p>
          </div>
        </section>
      )}

      {hero && (
        <section className="mx-auto max-w-5xl px-5 py-10 grid gap-10 lg:grid-cols-[minmax(0,1fr)_260px]">
          <HeroStory story={hero} now={now} />
          <aside className="hidden lg:block">
            <div className="flex items-center gap-2 mb-3">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)] live-dot" />
              <h2 className="font-mono text-[11px] uppercase tracking-[0.2em] text-[var(--fg-dim)]">Just in</h2>
            </div>
            <ul className="divide-y divide-[var(--border)]">
              {latest.map((s) => (
                <li key={s.id}>
                  <Link href={`/story/${s.id}`} data-story-open data-story-id={s.id} data-from="just-in" className="block py-2.5 group">
                    <span className="font-mono text-[10px] uppercase tracking-widest text-[var(--muted)]">
                      {timeAgo(s.first_seen_at, now)} ago{s.x_count > 0 ? " · on X" : ""}
                    </span>
                    <span className="block text-[13.5px] leading-snug text-[var(--fg-dim)] group-hover:text-white transition">{s.headline}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </aside>
        </section>
      )}

      <section className="mx-auto max-w-5xl px-5 pb-20">
        {orderedCategories.map((cat) => {
          const style = categoryStyle(cat);
          return (
            <div key={cat} id={cat.replace(/\s+/g, "-").toLowerCase()} className="mt-12 scroll-mt-12">
              <div className="flex items-baseline gap-3 mb-5">
                <span className={`h-2 w-2 rounded-full ${style.dot}`} />
                <h2 className="font-mono text-[11px] uppercase tracking-[0.2em] text-[var(--fg-dim)]">{cat}</h2>
                <span className="font-mono text-[11px] text-[var(--muted)]">{grouped[cat].length}</span>
                <div className="flex-1 border-b border-[var(--border)] ml-2" />
              </div>
              <ul className="grid gap-3 md:grid-cols-2">
                {grouped[cat].map((s) => (
                  <StoryCard key={s.id} story={s} now={now} />
                ))}
              </ul>
            </div>
          );
        })}
      </section>

      <footer className="border-t border-[var(--border)] mt-8">
        <div className="mx-auto max-w-5xl px-5 py-6 font-mono text-[11px] uppercase tracking-widest text-[var(--muted)] flex flex-col gap-2 sm:flex-row sm:justify-between">
          <span>signal · ai news without the noise</span>
          <span>summaries are ai-generated from the linked sources · <Link href="/about" className="hover:text-[var(--fg)]">methodology</Link></span>
        </div>
      </footer>
    </main>
  );
}

function Badges({ story, now }: { story: FeedStory; now: number }) {
  const style = categoryStyle(story.category);
  return (
    <>
      <span className={`font-mono text-[10px] uppercase tracking-widest px-2 py-0.5 rounded border ${style.chip}`}>{style.label}</span>
      <span className="font-mono text-[11px] text-[var(--muted)]">{timeAgo(story.first_seen_at, now)} ago</span>
      {story.source_count > 1 && <span className="font-mono text-[11px] text-[var(--muted)]">· {story.source_count} sources</span>}
      {story.status === "developing" && (
        <span className="font-mono text-[10px] uppercase tracking-widest text-amber-300 border border-amber-500/30 bg-amber-500/10 rounded px-1.5 py-0.5">developing</span>
      )}
    </>
  );
}

function HeroStory({ story, now }: { story: FeedStory; now: number }) {
  const style = categoryStyle(story.category);
  const labels = sourceLabels(story);
  return (
    <Link href={`/story/${story.id}`} data-impression={story.id} data-story-open data-story-id={story.id} data-from="hero" className="block group">
      <div className={`stripe ${style.stripe} pl-6 md:pl-8`}>
        <div className="flex items-center gap-3 flex-wrap">
          <Badges story={story} now={now} />
          <span className="font-mono text-[11px] text-[var(--muted)] ml-auto">TOP STORY</span>
        </div>
        <h2 className="mt-4 font-serif text-3xl md:text-4xl leading-[1.1] text-[var(--fg)] group-hover:text-white transition">{story.headline}</h2>
        {story.summary && <p className="mt-4 text-[15px] md:text-[16px] leading-relaxed text-[var(--fg-dim)] max-w-3xl">{story.summary}</p>}
        {story.why_it_matters && (
          <div className="mt-5 flex items-start gap-3 max-w-3xl">
            <span className="font-mono text-[10px] uppercase tracking-widest text-[var(--accent)] mt-1 shrink-0">Why it matters →</span>
            <p className="text-sm text-[var(--fg-dim)] leading-relaxed">{story.why_it_matters}</p>
          </div>
        )}
        <div className="mt-5 flex items-center gap-2 flex-wrap">
          {labels.slice(0, 6).map((l) => (
            <span key={l} className="font-mono text-[10px] text-[var(--muted-2)] bg-[var(--panel-2)] border border-[var(--border)] rounded px-1.5 py-0.5">{l}</span>
          ))}
          {story.source_count > 6 && <span className="font-mono text-[10px] text-[var(--muted)]">+{story.source_count - 6}</span>}
          <span className="ml-2 font-mono text-[11px] text-[var(--accent)] group-hover:underline">read full coverage →</span>
        </div>
      </div>
    </Link>
  );
}

function StoryCard({ story, now }: { story: FeedStory; now: number }) {
  const labels = sourceLabels(story);
  return (
    <li>
      <Link href={`/story/${story.id}`} data-impression={story.id} data-story-open data-story-id={story.id} className="card rounded-lg p-5 h-full flex flex-col group">
        <div className="flex items-center justify-between gap-3 mb-3">
          <span className="font-mono text-[10px] uppercase tracking-widest text-[var(--muted)]">
            {timeAgo(story.first_seen_at, now)} ago
            {story.status === "developing" && <span className="ml-2 text-amber-300">· developing</span>}
          </span>
          <ImportanceMeter value={story.importance} />
        </div>
        <h3 className="font-serif text-xl leading-snug text-[var(--fg)] group-hover:text-white transition">{story.headline}</h3>
        {story.summary && <p className="mt-2 text-[13.5px] leading-relaxed text-[var(--muted-2)] line-clamp-3">{story.summary}</p>}
        <div className="mt-auto pt-4">
          <div className="pt-3 border-t border-[var(--border)] flex items-center justify-between font-mono text-[10px] text-[var(--muted)]">
            <div className="flex items-center gap-1.5 overflow-hidden">
              <span className="truncate">{labels.slice(0, 3).join(" · ")}</span>
              {story.source_count > 3 && <span>+{story.source_count - 3}</span>}
            </div>
            <span className="opacity-0 group-hover:opacity-100 transition text-[var(--accent)]">read →</span>
          </div>
        </div>
      </Link>
    </li>
  );
}

function ImportanceMeter({ value }: { value: number }) {
  const v = Math.max(1, Math.min(10, value || 5));
  return (
    <div className="flex items-center gap-1" title={`Importance ${v}/10`}>
      {Array.from({ length: 5 }).map((_, i) => (
        <span key={i} className={`h-1 w-1.5 rounded-sm ${i < Math.round(v / 2) ? "bg-[var(--accent)]" : "bg-[var(--border-2)]"}`} />
      ))}
    </div>
  );
}
