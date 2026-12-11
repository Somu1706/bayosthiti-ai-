import type { Metadata } from "next";
import Link from "next/link";
import { revalidatePath } from "next/cache";
import { getDashboard, getPipeline } from "@/lib/analytics";
import { runIngestion } from "@/lib/ingest/run";
import { env, hasLLM } from "@/lib/env";
import { xProvider } from "@/lib/ingest/x";
import { duration, nowMs, timeAgo } from "@/lib/time";
import { AdminChart } from "@/components/AdminChart";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const metadata: Metadata = { title: "Admin", robots: { index: false } };

const RANGES = { "24h": 24, "7d": 168, "30d": 720 } as const;
type Range = keyof typeof RANGES;

async function runNow() {
  "use server";
  await runIngestion("manual");
  revalidatePath("/admin");
}

function Tile({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="card rounded-lg p-4">
      <p className="font-mono text-[11px] uppercase tracking-wider text-[var(--muted)]">{label}</p>
      <p className="mt-1 font-serif text-3xl tabular-nums">{value}</p>
      {hint && <p className="mt-0.5 text-[12px] text-[var(--muted)]">{hint}</p>}
    </div>
  );
}

function Card({ title, children, className = "" }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`card rounded-lg p-4 ${className}`}>
      <h3 className="mb-3 font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--fg-dim)]">{title}</h3>
      {children}
    </section>
  );
}

function Bars({ rows, max }: { rows: { label: string; value: number }[]; max?: number }) {
  const m = max ?? Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length) return <p className="text-sm text-[var(--muted)]">No data yet.</p>;
  return (
    <ul className="space-y-1.5 text-[13px]">
      {rows.map((r) => (
        <li key={r.label} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
          <div className="relative overflow-hidden rounded bg-[var(--panel-2)]">
            <div className="absolute inset-y-0 left-0 rounded bg-accent/15" style={{ width: `${(r.value / m) * 100}%` }} />
            <span className="relative block truncate px-2 py-1">{r.label}</span>
          </div>
          <span className="font-mono tabular-nums">{r.value.toLocaleString()}</span>
        </li>
      ))}
    </ul>
  );
}

function fillSeries(series: { bucket: number; visitors: number; page_views: number; clicks: number }[], unit: string, hours: number) {
  const step = unit === "hour" ? 3600_000 : 86400_000;
  const end = Math.floor(nowMs() / step) * step;
  const n = Math.ceil((hours * 3600_000) / step);
  const map = new Map(series.map((s) => [Number(s.bucket), s]));
  return Array.from({ length: n }, (_, i) => {
    const t = end - (n - 1 - i) * step;
    const s = map.get(t);
    const d = new Date(t).toISOString();
    return { label: unit === "hour" ? `${d.slice(11, 13)}:00` : d.slice(5, 10), visitors: s?.visitors ?? 0, pageViews: s?.page_views ?? 0, clicks: s?.clicks ?? 0 };
  });
}

const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : "—");

export default async function Admin({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  const { range: r = "24h" } = await searchParams;
  const range: Range = r in RANGES ? (r as Range) : "24h";
  const hours = RANGES[range];
  const [d, p] = await Promise.all([getDashboard(hours), getPipeline()]);
  const o = d.overview;
  const avgEngaged = o.sessions ? (o.engaged_seconds / o.sessions) * 1000 : 0;
  const costPerMTok = Number(process.env.LLM_PRICE_PER_MTOK ?? 0.3);
  const stale = !p.summary.last_success || nowMs() - new Date(p.summary.last_success).getTime() > 15 * 60_000;

  return (
    <main className="mx-auto max-w-6xl px-5 py-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <a href="/" className="font-mono text-[11px] uppercase tracking-widest text-[var(--muted)] hover:text-[var(--fg)]">← signal.</a>
          <h1 className="font-serif text-4xl tracking-tight">signal<span className="text-[var(--accent)]">.</span> <span className="text-[var(--muted)] font-sans text-2xl">/ admin</span></h1>
          <p className="mt-1 text-sm text-[var(--muted)]">Your own visits are excluded while you&apos;re signed in here.</p>
        </div>
        <div className="flex rounded-full border border-[var(--border)] bg-[var(--panel)] p-0.5 text-sm">
          {(Object.keys(RANGES) as Range[]).map((k) => (
            <Link key={k} href={`/admin?range=${k}`} className={`rounded-full px-3 py-1 ${k === range ? "bg-[var(--accent)] text-black" : "text-[var(--fg-dim)]"}`}>
              {k}
            </Link>
          ))}
        </div>
      </div>

      {[...d.errors, ...p.errors].length > 0 && (
        <div className="mt-6 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-[13px] text-amber-200">
          <p className="font-mono text-[11px] uppercase tracking-widest">Some panels could not load (shown as empty)</p>
          <ul className="mt-2 list-disc pl-5">
            {[...d.errors, ...p.errors].map((e) => <li key={e}>{e}</li>)}
          </ul>
        </div>
      )}

      {/* ------------------------------------------------------------ audience */}
      <h2 className="mt-8 mb-3 font-serif text-2xl tracking-tight">Audience · last {range}</h2>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-6">
        <Tile label="Live now" value={o.live} hint="active in last 2 min" />
        <Tile label="Unique visitors" value={o.visitors} hint={`${o.new_visitors} new · ${o.returning} returning`} />
        <Tile label="Sessions" value={o.sessions} hint={`${(o.pages_per_session ?? 0).toFixed(1)} pages / session`} />
        <Tile label="Avg engaged time" value={duration(avgEngaged)} hint={`median ${duration((o.median_engaged ?? 0) * 1000)} / session`} />
        <Tile label="Story opens" value={o.story_opens} hint={`CTR ${pct(o.story_opens, o.impressions)} of ${o.impressions} impressions`} />
        <Tile label="Source clicks" value={o.source_clicks} hint="outbound to originals" />
        <Tile label="Page views" value={o.page_views} />
        <Tile label="Bounce rate" value={o.bounce_rate == null ? "—" : `${(o.bounce_rate * 100).toFixed(0)}%`} hint="1 page, no interaction" />
        <Tile label="Avg scroll depth" value={o.avg_scroll == null ? "—" : `${Math.round(o.avg_scroll)}%`} />
        <Tile label="Total engaged" value={duration(o.engaged_seconds * 1000)} hint="active reading time" />
        <Tile label="Clicks / visitor" value={o.visitors ? ((o.story_opens + o.source_clicks) / o.visitors).toFixed(2) : "—"} />
        <Tile label="Returning rate" value={pct(o.returning, o.visitors)} />
      </div>

      <Card title={`Visitors over time (per ${d.unit}, UTC)`} className="mt-3">
        <AdminChart data={fillSeries(d.series, d.unit, hours)} />
      </Card>

      <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card title="What readers clicked — top stories">
          {d.topStories.length === 0 ? (
            <p className="text-sm text-[var(--muted)]">No story interactions yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead className="text-left font-mono text-[11px] uppercase text-[var(--muted)]">
                  <tr><th className="pb-2 font-normal">Story</th><th className="pb-2 text-right font-normal">Impr.</th><th className="pb-2 text-right font-normal">Opens</th><th className="pb-2 text-right font-normal">CTR</th><th className="pb-2 text-right font-normal">Source clicks</th><th className="pb-2 text-right font-normal">Read time</th></tr>
                </thead>
                <tbody>
                  {d.topStories.map((s) => (
                    <tr key={s.id} className="border-t border-[var(--border)]">
                      <td className="max-w-[340px] truncate py-1.5 pr-3"><Link href={`/story/${s.id}`} className="hover:underline">{s.headline}</Link></td>
                      <td className="text-right font-mono tabular-nums">{s.impressions}</td>
                      <td className="text-right font-mono tabular-nums">{s.opens}</td>
                      <td className="text-right font-mono tabular-nums">{pct(s.opens, s.impressions)}</td>
                      <td className="text-right font-mono tabular-nums">{s.clicks}</td>
                      <td className="text-right font-mono tabular-nums">{duration(s.readSeconds * 1000)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        <Card title="Outbound clicks by destination">
          <Bars rows={d.outbound.map((x) => ({ label: x.host ?? "unknown", value: x.clicks }))} />
        </Card>
      </div>

      <div className="mt-3 grid gap-3 md:grid-cols-2 lg:grid-cols-4">
        <Card title="Where opens come from"><Bars rows={d.clickOrigins.map((x) => ({ label: x.origin, value: x.n }))} /></Card>
        <Card title="Filters used"><Bars rows={d.categories.map((x) => ({ label: x.value ?? "—", value: x.n }))} /></Card>
        <Card title="Referrers (sessions)"><Bars rows={d.referrers.map((x) => ({ label: x.host, value: x.sessions }))} /></Card>
        <Card title="Devices & countries">
          <Bars rows={d.devices.map((x) => ({ label: x.device, value: x.visitors }))} />
          <div className="mt-3"><Bars rows={d.countries.map((x) => ({ label: x.country, value: x.visitors }))} /></div>
        </Card>
      </div>
      {d.searches.length > 0 && (
        <Card title="Searches" className="mt-3"><Bars rows={d.searches.map((x) => ({ label: x.q, value: x.n }))} /></Card>
      )}

      <Card title="Recent sessions" className="mt-3">
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="text-left font-mono text-[11px] uppercase text-[var(--muted)]">
              <tr><th className="pb-2 font-normal">Started</th><th className="pb-2 font-normal">Entry page</th><th className="pb-2 text-right font-normal">Pages</th><th className="pb-2 text-right font-normal">Opens</th><th className="pb-2 text-right font-normal">Clicks</th><th className="pb-2 text-right font-normal">Engaged</th><th className="pb-2 pl-3 font-normal">Device</th><th className="pb-2 font-normal">From</th></tr>
            </thead>
            <tbody>
              {d.sessions.map((s) => (
                <tr key={s.session_id} className="border-t border-[var(--border)]">
                  <td className="py-1.5 pr-3 whitespace-nowrap">{timeAgo(s.started)}</td>
                  <td className="max-w-[220px] truncate pr-3 font-mono text-[12px]">{s.entry ?? "—"}</td>
                  <td className="text-right font-mono tabular-nums">{s.pages}</td>
                  <td className="text-right font-mono tabular-nums">{s.opens}</td>
                  <td className="text-right font-mono tabular-nums">{s.clicks}</td>
                  <td className="text-right font-mono tabular-nums">{duration(s.engaged * 1000)}</td>
                  <td className="pl-3">{s.device ?? "—"}{s.country ? ` · ${s.country}` : ""}</td>
                  <td className="truncate">{s.referrer ?? "direct"}</td>
                </tr>
              ))}
              {!d.sessions.length && <tr><td colSpan={8} className="py-3 text-[var(--muted)]">No sessions yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>

      {/* ------------------------------------------------------------ pipeline */}
      <div className="mt-12 mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-serif text-2xl tracking-tight">Pipeline health · last 24h</h2>
        <form action={runNow}>
          <button className="rounded-full bg-[var(--accent)] px-4 py-1.5 font-mono text-[12px] uppercase tracking-widest text-black hover:opacity-90">Run ingestion now</button>
        </form>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-6">
        <Tile label="Last successful run" value={timeAgo(p.summary.last_success)} hint={stale ? "⚠ older than 15 min" : "within SLA (≤15 min)"} />
        <Tile label="Runs (24h)" value={p.summary.runs} hint={`${pct(p.summary.ok, p.summary.runs)} succeeded`} />
        <Tile label="Max gap between runs" value={p.gaps.max_gap_min == null ? "—" : `${p.gaps.max_gap_min.toFixed(1)} min`} hint={p.gaps.avg_gap_min == null ? undefined : `avg ${p.gaps.avg_gap_min.toFixed(1)} min`} />
        <Tile label="Avg run time" value={duration(p.summary.avg_ms ?? 0)} />
        <Tile label="Items fetched" value={p.summary.fetched.toLocaleString()} hint={`${p.summary.new_items} new`} />
        <Tile label="Noise filtered" value={p.content.irrelevant} hint={`${pct(p.content.irrelevant, p.content.articles)} of new items`} />
        <Tile label="Stories created" value={p.content.stories} hint={`${p.content.multi} with 2+ sources`} />
        <Tile label="Dedup ratio" value={p.content.stories ? `${(p.content.clustered / p.content.stories).toFixed(2)}×` : "—"} hint="reports per story" />
        <Tile label="Broke on X first" value={p.content.x_first} hint="stories whose first report was a post" />
        <Tile label="Summaries written" value={p.summary.summaries} hint={`${p.summary.merged} late merges`} />
        <Tile label="LLM calls" value={p.summary.llm_calls} hint={`${Math.round(p.summary.llm_tokens / 1000)}k tokens`} />
        <Tile label="Est. LLM cost" value={`$${((p.summary.llm_tokens / 1e6) * costPerMTok).toFixed(3)}`} hint={`@ $${costPerMTok}/M tokens`} />
      </div>

      <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card title="Source health">
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="text-left font-mono text-[11px] uppercase text-[var(--muted)]">
                <tr><th className="pb-2 font-normal">Source</th><th className="pb-2 font-normal">Status</th><th className="pb-2 font-normal">Last OK</th><th className="pb-2 text-right font-normal">Items 24h</th><th className="pb-2 text-right font-normal">In stories</th></tr>
              </thead>
              <tbody>
                {p.sources.map((s) => {
                  const ok = !s.last_error && s.last_success_at;
                  return (
                    <tr key={s.id} className="border-t border-[var(--border)] align-top">
                      <td className="py-1.5 pr-3"><span className="font-medium">{s.name}</span> <span className="font-mono text-[11px] text-[var(--muted)]">{s.kind}</span></td>
                      <td className="pr-3">
                        {!s.enabled ? <span className="text-[var(--muted)]">○ disabled</span> : ok ? <span className="text-[var(--accent)]">● healthy</span> : s.last_fetched_at ? (
                          <span className="text-rose-400" title={s.last_error ?? ""}>● failing ×{s.consecutive_failures}<span className="block max-w-[260px] truncate text-[11px] text-[var(--muted)]">{s.last_error}</span></span>
                        ) : <span className="text-[var(--muted)]">○ pending</span>}
                      </td>
                      <td className="whitespace-nowrap pr-3">{timeAgo(s.last_success_at)}</td>
                      <td className="text-right font-mono tabular-nums">{s.articles_24h}</td>
                      <td className="text-right font-mono tabular-nums">{s.in_stories}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
        <div className="flex flex-col gap-3">
          <Card title="Configuration">
            <ul className="space-y-1 text-[13px]">
              <li>X provider: <b>{xProvider() ?? "not configured"}</b></li>
              <li>LLM: <b>{hasLLM() ? env.geminiModel : "off (extractive fallback)"}</b></li>
              <li>Embeddings: <b>{hasLLM() ? `${env.geminiEmbedModel} (1536d, pgvector)` : "off (lexical fallback)"}</b></li>
              <li>Merge thresholds: <b>{env.simCandidate} / {env.simAutoMerge}</b></li>
              <li>Cron secret: <b>{env.cronSecret ? "set" : "not set"}</b></li>
            </ul>
          </Card>
          <Card title="Stories by category (24h)"><Bars rows={p.byCategory.map((x) => ({ label: x.category, value: x.n }))} /></Card>
        </div>
      </div>

      <Card title="Recent ingestion runs" className="mt-3">
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="text-left font-mono text-[11px] uppercase text-[var(--muted)]">
              <tr><th className="pb-2 font-normal">Started</th><th className="pb-2 font-normal">Trigger</th><th className="pb-2 font-normal">Status</th><th className="pb-2 text-right font-normal">Time</th><th className="pb-2 text-right font-normal">Fetched</th><th className="pb-2 text-right font-normal">New</th><th className="pb-2 text-right font-normal">Created</th><th className="pb-2 text-right font-normal">Updated</th><th className="pb-2 text-right font-normal">Summaries</th><th className="pb-2 pl-3 font-normal">Errors</th></tr>
            </thead>
            <tbody>
              {p.runs.map((r) => (
                <tr key={r.id} className="border-t border-[var(--border)] align-top">
                  <td className="py-1.5 pr-3 whitespace-nowrap">{timeAgo(r.started_at)}</td>
                  <td className="pr-3 font-mono text-[12px]">{r.trigger}</td>
                  <td className={`pr-3 ${r.status === "success" ? "text-[var(--accent)]" : r.status === "failed" ? "text-rose-400" : "text-amber-300"}`}>{r.status}</td>
                  <td className="text-right font-mono tabular-nums">{duration(r.duration_ms ?? 0)}</td>
                  <td className="text-right font-mono tabular-nums">{r.items_fetched}</td>
                  <td className="text-right font-mono tabular-nums">{r.items_new}</td>
                  <td className="text-right font-mono tabular-nums">{r.stories_created}</td>
                  <td className="text-right font-mono tabular-nums">{r.stories_updated}</td>
                  <td className="text-right font-mono tabular-nums">{r.summaries_written}</td>
                  <td className="max-w-[280px] truncate pl-3 text-[12px] text-[var(--muted)]" title={(r.errors ?? []).join("\n")}>{(r.errors ?? []).length ? (r.errors ?? []).join(" · ") : "—"}</td>
                </tr>
              ))}
              {!p.runs.length && <tr><td colSpan={10} className="py-3 text-[var(--muted)]">No runs yet — trigger one with the button above.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </main>
  );
}
