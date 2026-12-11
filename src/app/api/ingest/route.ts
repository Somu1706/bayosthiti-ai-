import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { runIngestion } from "@/lib/ingest/run";
import { debugX } from "@/lib/ingest/x-debug";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Called every 10 minutes by cron-job.org (primary), Supabase pg_cron or GitHub Actions (backups).
// Auth: "Authorization: Bearer <CRON_SECRET>" header, or ?key=<CRON_SECRET> for manual runs.
function authorized(req: NextRequest) {
  if (!env.cronSecret) return process.env.NODE_ENV !== "production";
  const header = req.headers.get("authorization");
  const qs = req.nextUrl.searchParams.get("key") ?? req.nextUrl.searchParams.get("secret");
  return header === `Bearer ${env.cronSecret}` || qs === env.cronSecret;
}

async function handle(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (req.nextUrl.searchParams.get("debug") === "x") return NextResponse.json(await debugX());
  const ua = req.headers.get("user-agent") ?? "";
  const trigger = (req.nextUrl.searchParams.get("trigger") ?? (ua.includes("vercel-cron") ? "vercel-cron" : "cron")).slice(0, 32);
  const result = await runIngestion(trigger);
  return NextResponse.json(result, { status: result.status === "failed" ? 500 : 200 });
}

export const GET = handle;
export const POST = handle;
