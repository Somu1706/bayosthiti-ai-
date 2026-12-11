import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getStory, type StoryArticle } from "@/lib/queries";
import { categoryStyle } from "@/lib/categories";
import { clock, hostOf, nowMs, timeAgo } from "@/lib/time";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: { id: string } }): Promise<Metadata> {
  const id = Number(params.id);
  if (!Number.isInteger(id)) return {};
  const data = await getStory(id);
  if (!data || "redirectTo" in data) return {};
  return { title: `${data.story.headline} · Signal`, description: data.story.summary ?? undefined };
}

const TIER: Record<string, string> = { official: "official", media: "press", community: "community", newsletter: "newsletter", social: "x" };

function firstReport(articles: StoryArticle[]): string | null {
  if (articles.length < 2) return null;
  const first = articles[0];
  const who = first.source_id === "x" ? `@${first.author_handle} on X` : first.source_name;
  const firstX = articles.find((a) => a.source_id === "x");
  const firstPress = articles.find((a) => a.tier === "media");
  let gap = "";
  if (firstX && firstPress && new Date(firstX.published_at) < new Date(firstPress.published_at)) {
    const m = Math.round((new Date(firstPress.published_at).getTime() - new Date(firstX.published_at).getTime()) / 60_000);
    if (m >= 5) gap = ` X was ${m >= 120 ? `${Math.round(m / 60)} hours` : `${m} minutes`} ahead of the first press report.`;
  }
  return `First reported by ${who}, ${clock(first.published_at)}.${gap}`;
}

export default async function StoryPage({ params }: { params: { id: string } }) {
  const storyId = Number(params.id);
  if (!Number.isInteger(storyId)) notFound();
  const data = await getStory(storyId);
  if (!data) notFound();
  if ("redirectTo" in data) redirect(`/story/${data.redirectTo}`);
  const { story, articles, related } = data;
  const now = nowMs();
  const keyPoints = (story.key_points ?? []) as string[];
  const style = categoryStyle(story.category);
  const note = firstReport(articles);

  return (
    <main className="min-h-screen">
      <div className="border-b border-[var(--border)] bg-[var(--panel)]">
        <div className="mx-auto max-w-3xl px-5 py-2 font-mono text-[11px] uppercase tracking-widest text-[var(--muted-2)] flex items-center justify-between">
          <Link href="/" className="hover:text-[var(--fg)]">← signal.</Link>
          <span className="text-[var(--muted)]">story · updated {timeAgo(story.last_updated_at, now)} ago</span>
        </div>
      </div>

      <article className="mx-auto max-w-3xl px-5 py-12">
        <div className={`stripe ${style.stripe} pl-5`}>
          <div className="flex items-center gap-3 flex-wrap mb-4">
            <span className={`font-mono text-[10px] uppercase tracking-widest px-2 py-0.5 rounded border ${style.chip}`}>{style.label}</span>
            <span className="font-mono text-[11px] text-[var(--muted)]">first seen {timeAgo(story.first_seen_at, now)} ago</span>
            <span className="font-mono text-[11px] text-[var(--muted)]">· {story.source_count} source{story.source_count === 1 ? "" : "s"}</span>
            {story.status === "developing" ? (
              <span className="font-mono text-[10px] uppercase tracking-widest text-amber-300 border border-amber-500/30 bg-amber-500/10 rounded px-1.5 py-0.5" title="Only reported on social media or by the community so far">developing</span>
            ) : (
              <span className="font-mono text-[10px] uppercase tracking-widest text-[var(--accent)] border border-accent/30 bg-accent/10 rounded px-1.5 py-0.5" title="Reported by an official source or the press">confirmed</span>
            )}
            <span className="font-mono text-[11px] text-[var(--muted)] ml-auto">importance {story.importance}/10</span>
          </div>
          <h1 className="font-serif text-4xl md:text-5xl leading-[1.08] tracking-tight">{story.headline}</h1>
          {story.summary && <p className="mt-6 text-[17px] leading-relaxed text-[var(--fg-dim)]">{story.summary}</p>}
        </div>

        {story.why_it_matters && (
          <section className="mt-8 rounded-lg border border-accent/25 bg-accent/5 p-5">
            <h2 className="font-mono text-[11px] uppercase tracking-[0.2em] text-[var(--accent)] mb-2">Why it matters</h2>
            <p className="text-[15px] leading-relaxed text-[var(--fg-dim)]">{story.why_it_matters}</p>
          </section>
        )}

        {keyPoints.length > 0 && (
          <section className="mt-6 rounded-lg border border-[var(--border)] bg-[var(--panel)] p-6">
            <h2 className="font-mono text-[11px] uppercase tracking-[0.2em] text-[var(--fg-dim)] mb-4">Key points</h2>
            <ul className="space-y-3">
              {keyPoints.map((p, i) => (
                <li key={i} className="flex gap-3 text-[14.5px] leading-relaxed text-[var(--fg-dim)]">
                  <span className="font-mono text-[11px] text-[var(--muted)] pt-1 shrink-0 w-6">{String(i + 1).padStart(2, "0")}</span>
                  <span>{p}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {story.primary_url && (
          <a
            href={story.primary_url}
            target="_blank"
            rel="noopener noreferrer"
            data-source-click
            data-story-id={story.id}
            data-source-id="primary"
            className="mt-6 inline-flex items-center gap-2 rounded border border-[var(--border-2)] bg-[var(--panel-2)] px-4 py-2 font-mono text-[12px] text-[var(--fg)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition"
          >
            read the original on {hostOf(story.primary_url)} ↗
          </a>
        )}

        <section className="mt-12">
          <div className="flex items-center gap-3 mb-2">
            <h2 className="font-mono text-[11px] uppercase tracking-[0.2em] text-[var(--fg-dim)]">Coverage timeline</h2>
            <span className="font-mono text-[11px] text-[var(--muted)]">{articles.length}</span>
            <div className="flex-1 border-b border-[var(--border)] ml-2" />
          </div>
          {note && <p className="mb-4 text-[13.5px] text-[var(--muted-2)]">{note}</p>}
          <ol className="relative border-l border-[var(--border-2)] ml-1.5">
            {articles.map((a) => {
              const isX = a.source_id === "x";
              return (
                <li key={a.id} className="relative pl-6 pb-6 last:pb-0">
                  <span className={`absolute -left-[5px] top-1.5 h-2.5 w-2.5 rounded-full ring-4 ring-[var(--bg)] ${isX ? "bg-sky-400" : a.tier === "official" ? "bg-[var(--accent)]" : "bg-[var(--muted-2)]"}`} />
                  <div className="font-mono text-[10px] uppercase tracking-widest text-[var(--muted)]">
                    {clock(a.published_at)} · {TIER[a.tier] ?? a.tier}
                    {a.engagement > 0 && <> · {a.engagement.toLocaleString()} {isX ? "engagements" : "points"}</>}
                  </div>
                  <div className="mt-1 flex items-start gap-2">
                    {isX && a.author_avatar && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={a.author_avatar} alt="" className="mt-0.5 h-6 w-6 rounded-full" loading="lazy" />
                    )}
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-[var(--fg)]">
                        {isX ? <>{a.author} <span className="font-normal text-[var(--muted)]">@{a.author_handle}</span></> : a.source_name}
                      </div>
                      <a href={a.url} target="_blank" rel="noopener noreferrer" data-source-click data-story-id={story.id} data-source-id={a.source_id} className="mt-0.5 block text-[15px] leading-snug text-[var(--fg-dim)] hover:text-white transition">
                        {isX ? a.content : a.title} <span className="text-[var(--muted)]">↗</span>
                      </a>
                      {!isX && a.source_id !== "hn" && a.content && <p className="mt-1 line-clamp-2 text-[13px] text-[var(--muted)]">{a.content}</p>}
                      {a.link_url && a.link_url !== a.url && (
                        <a href={a.link_url} target="_blank" rel="noopener noreferrer" data-source-click data-story-id={story.id} data-source-id={`${a.source_id}-link`} className="mt-1 inline-block font-mono text-[10px] uppercase tracking-widest text-[var(--muted)] hover:text-[var(--accent)]">
                          links to {hostOf(a.link_url)}
                        </a>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        </section>

        {related.length > 0 && (
          <section className="mt-12">
            <h2 className="font-mono text-[11px] uppercase tracking-[0.2em] text-[var(--fg-dim)] mb-3">More in {story.category}</h2>
            <ul className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
              {related.map((r) => (
                <li key={r.id}>
                  <Link href={`/story/${r.id}`} data-story-open data-story-id={r.id} data-from="related" className="block py-3 text-[14.5px] text-[var(--fg-dim)] hover:text-white transition">
                    {r.headline}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        <p className="mt-10 font-mono text-[10px] uppercase tracking-widest text-[var(--muted)]">
          summary {story.summarized_by && story.summarized_by !== "extractive" ? "generated by an ai model" : "taken from the lead source"} using only the reports above · check the originals
        </p>
      </article>
    </main>
  );
}
