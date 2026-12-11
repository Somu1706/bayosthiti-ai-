import { NextResponse, type NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { countNewSince, getStatus } from "@/lib/queries";

export const dynamic = "force-dynamic";

/**
 * Public health endpoint: freshness for the homepage ("N new stories") plus a short
 * summary of the last ingestion run (status, phase timings, failing sources).
 * No secrets or content are exposed.
 */
export async function GET(req: NextRequest) {
  const sinceParam = req.nextUrl.searchParams.get("since");
  const since = sinceParam ? new Date(Number(sinceParam)) : null;
  const [status, fresh] = await Promise.all([
    getStatus(),
    since && !Number.isNaN(since.getTime()) ? countNewSince(since) : Promise.resolve(0),
  ]);
  const [run] = await sql<
    { id: number; trigger: string; status: string; started_at: Date; duration_ms: number | null; items_fetched: number; items_new: number; stories_created: number; summaries_written: number; per_source: Record<string, { error?: string; fetched?: number; new?: number; note?: string }> & { _phases?: Record<string, number> }; errors: string[] }[]
  >`select id, trigger, status, started_at, duration_ms, items_fetched, items_new, stories_created, summaries_written, per_source, errors
    from ingestion_runs order by started_at desc limit 1`;
  const lastRun = run && {
    id: Number(run.id),
    trigger: run.trigger,
    status: run.status,
    startedAt: run.started_at,
    durationMs: run.duration_ms,
    itemsFetched: run.items_fetched,
    itemsNew: run.items_new,
    storiesCreated: run.stories_created,
    summariesWritten: run.summaries_written,
    phases: run.per_source?._phases ?? null,
    sources: Object.fromEntries(
      Object.entries(run.per_source ?? {})
        .filter(([k]) => k !== "_phases")
        .map(([k, v]) => [k, { fetched: (v as { fetched?: number }).fetched ?? 0, new: (v as { new?: number }).new ?? 0, note: (v as { note?: string }).note }]),
    ),
    failingSources: Object.entries(run.per_source ?? {})
      .filter(([k, v]) => k !== "_phases" && (v as { error?: string }).error)
      .map(([k, v]) => `${k}: ${String((v as { error?: string }).error).slice(0, 120)}`),
    otherErrors: (run.errors ?? []).filter((e) => !/^[\w-]+: /.test(e) || /^(embeddings|noise filter|summary|fatal)/.test(e)).map((e) => e.slice(0, 160)).slice(0, 5),
  };
  return NextResponse.json({ ...status, newStories: fresh, lastRun: lastRun ?? null }, { headers: { "cache-control": "no-store" } });
}
