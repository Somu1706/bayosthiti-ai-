import { NextResponse, type NextRequest } from "next/server";
import { sql, migrate } from "@/lib/db";

export const dynamic = "force-dynamic";

const TYPES = new Set(["page_view", "story_impression", "story_open", "source_click", "heartbeat", "filter", "scroll", "search", "refresh_click"]);
const BOT = /bot|crawler|spider|crawling|preview|facebookexternalhit|slurp|headless|lighthouse|curl|wget|python-requests|vercel-screenshot/i;

function device(ua: string) {
  if (/ipad|tablet/i.test(ua)) return "tablet";
  if (/mobi|android|iphone/i.test(ua)) return "mobile";
  return "desktop";
}

const str = (v: unknown, max: number) => (typeof v === "string" && v ? v.slice(0, max) : null);
const id = (v: unknown) => (typeof v === "string" && /^[a-zA-Z0-9_-]{6,64}$/.test(v) ? v : null);

interface IncomingEvent {
  type?: unknown;
  path?: unknown;
  storyId?: unknown;
  targetUrl?: unknown;
  sourceId?: unknown;
  value?: unknown;
  meta?: unknown;
}

export async function POST(req: NextRequest) {
  const ua = req.headers.get("user-agent") ?? "";
  if (BOT.test(ua)) return new NextResponse(null, { status: 204 });

  let body: { visitorId?: unknown; sessionId?: unknown; isNew?: unknown; referrer?: unknown; events?: IncomingEvent[] };
  try {
    body = JSON.parse(await req.text());
  } catch {
    return NextResponse.json({ error: "bad json" }, { status: 400 });
  }
  const visitorId = id(body.visitorId);
  const sessionId = id(body.sessionId);
  if (!visitorId || !sessionId || !Array.isArray(body.events)) return NextResponse.json({ error: "bad payload" }, { status: 400 });

  // The admin's own browsing is excluded from the stats.
  if (req.cookies.get("signal_admin")?.value === "1") return new NextResponse(null, { status: 204 });

  const country = req.headers.get("x-vercel-ip-country") ?? req.headers.get("cf-ipcountry");
  const rows = body.events
    .slice(0, 50)
    .filter((e) => typeof e.type === "string" && TYPES.has(e.type))
    .map((e) => ({
      visitor_id: visitorId,
      session_id: sessionId,
      type: e.type as string,
      path: str(e.path, 300),
      story_id: Number.isInteger(e.storyId) ? (e.storyId as number) : null,
      target_url: str(e.targetUrl, 1000),
      source_id: str(e.sourceId, 64),
      value: typeof e.value === "number" && Number.isFinite(e.value) ? Math.max(-1e6, Math.min(1e6, e.value)) : null,
      referrer: str(body.referrer, 300),
      device: device(ua),
      country: str(country, 8),
      is_new_visitor: body.isNew === true,
      meta: e.meta && typeof e.meta === "object" ? sql.json(e.meta as Record<string, string>) : null,
    }));
  if (!rows.length) return new NextResponse(null, { status: 204 });

  await migrate();
  await sql`insert into analytics_events ${sql(rows)}`;
  return new NextResponse(null, { status: 204 });
}
