"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { timeAgo } from "@/lib/time";

/** Ticker-bar freshness indicator + "N new stories" pill. Polls /api/status every 60s. */
export function LiveStatus({ lastSuccessAt, stories24h, renderedAt }: { lastSuccessAt: string | null; stories24h: number; renderedAt: number }) {
  const router = useRouter();
  const [last, setLast] = useState(lastSuccessAt);
  const [fresh, setFresh] = useState(0);
  const [now, setNow] = useState(renderedAt);

  useEffect(() => {
    const poll = async () => {
      try {
        const res = await fetch(`/api/status?since=${renderedAt}`, { cache: "no-store" });
        const d = await res.json();
        setLast(d.lastSuccessAt);
        setFresh(d.newStories ?? 0);
      } catch {}
    };
    const p = setInterval(poll, 60_000);
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      clearInterval(p);
      clearInterval(t);
    };
  }, [renderedAt]);

  const stale = !last || now - new Date(last).getTime() > 20 * 60_000;
  return (
    <div className="flex items-center justify-between gap-3 w-full">
      <div className="flex items-center gap-2">
        <span className={`h-1.5 w-1.5 rounded-full live-dot ${stale ? "bg-amber-400" : "bg-[var(--accent)]"}`} />
        <span>{stale ? "Catching up" : "Live"}</span>
        <span className="text-[var(--muted)]">·</span>
        <span>{stories24h} stories · 24h</span>
        {fresh > 0 && (
          <button
            onClick={() => {
              setFresh(0);
              router.refresh();
            }}
            data-track="refresh"
            className="ml-2 rounded border border-accent/40 bg-accent/10 px-2 py-0.5 text-[var(--accent)] hover:bg-accent/20"
          >
            ↑ {fresh} new
          </button>
        )}
      </div>
      <div className="text-[var(--muted)]">{last ? `last ingest ${timeAgo(last, now)} ago` : "warming up…"}</div>
    </div>
  );
}
