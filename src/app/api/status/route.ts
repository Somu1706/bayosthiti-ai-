import { NextResponse, type NextRequest } from "next/server";
import { countNewSince, getStatus } from "@/lib/queries";

export const dynamic = "force-dynamic";

/** Lightweight endpoint the homepage polls to show "N new stories" and freshness. */
export async function GET(req: NextRequest) {
  const sinceParam = req.nextUrl.searchParams.get("since");
  const since = sinceParam ? new Date(Number(sinceParam)) : null;
  const [status, fresh] = await Promise.all([
    getStatus(),
    since && !Number.isNaN(since.getTime()) ? countNewSince(since) : Promise.resolve(0),
  ]);
  return NextResponse.json({ ...status, newStories: fresh }, { headers: { "cache-control": "no-store" } });
}
