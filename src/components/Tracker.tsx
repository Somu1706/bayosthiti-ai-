"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * First-party, cookieless analytics. Anonymous IDs live in localStorage; nothing
 * personal is collected. Events are batched and sent with sendBeacon.
 *
 *  - page_view         on every route change
 *  - story_impression  when a story card is >=50% visible (once per page view)
 *  - story_open        click on a story ([data-story-open])
 *  - source_click      click on an original-source link ([data-source-click])
 *  - filter / search   category, sort and search usage ([data-track="filter"])
 *  - heartbeat         every 15s while the tab is visible AND the user was active in the last 60s
 *                      -> "engaged time", not "tab left open" time
 *  - scroll            max scroll depth (%) per page
 */

type Ev = {
  type: string;
  path?: string;
  storyId?: number;
  targetUrl?: string;
  sourceId?: string;
  value?: number;
  meta?: Record<string, string>;
};

const HEARTBEAT_MS = 15_000;
const SESSION_IDLE_MS = 30 * 60_000;

function rid() {
  try {
    return crypto.randomUUID().replace(/-/g, "").slice(0, 24);
  } catch {
    return Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  }
}

function ids() {
  let isNew = false;
  let visitorId = "";
  let sessionId = "";
  try {
    visitorId = localStorage.getItem("sig_vid") ?? "";
    if (!visitorId) {
      visitorId = rid();
      isNew = true;
      localStorage.setItem("sig_vid", visitorId);
    }
    const raw = localStorage.getItem("sig_sess");
    const sess = raw ? (JSON.parse(raw) as { id: string; last: number }) : null;
    sessionId = sess && Date.now() - sess.last < SESSION_IDLE_MS ? sess.id : rid();
    localStorage.setItem("sig_sess", JSON.stringify({ id: sessionId, last: Date.now() }));
  } catch {
    visitorId ||= rid();
    sessionId ||= rid();
  }
  return { visitorId, sessionId, isNew };
}

function touchSession(id: string) {
  try {
    localStorage.setItem("sig_sess", JSON.stringify({ id, last: Date.now() }));
  } catch {}
}

export function Tracker() {
  const pathname = usePathname();
  const state = useRef<{
    queue: Ev[];
    ids: ReturnType<typeof ids> | null;
    lastActivity: number;
    maxScroll: number;
    seen: Set<number>;
    observer: IntersectionObserver | null;
  }>({ queue: [], ids: null, lastActivity: 0, maxScroll: 0, seen: new Set(), observer: null });

  // One-time setup: listeners, heartbeat, flushing.
  useEffect(() => {
    const s = state.current;
    s.ids = ids();
    s.lastActivity = Date.now();

    const flush = (useBeacon = false) => {
      if (!s.queue.length || !s.ids) return;
      const payload = JSON.stringify({
        visitorId: s.ids.visitorId,
        sessionId: s.ids.sessionId,
        isNew: s.ids.isNew,
        referrer: document.referrer && !document.referrer.includes(location.host) ? document.referrer : null,
        events: s.queue.splice(0, 50),
      });
      touchSession(s.ids.sessionId);
      const blob = new Blob([payload], { type: "application/json" });
      if (useBeacon && navigator.sendBeacon?.("/api/track", blob)) return;
      fetch("/api/track", { method: "POST", body: payload, keepalive: true, headers: { "content-type": "application/json" } }).catch(() => {});
    };

    const activity = () => (s.lastActivity = Date.now());
    const onScroll = () => {
      activity();
      const h = document.documentElement;
      const pct = Math.round(((h.scrollTop + innerHeight) / Math.max(h.scrollHeight, 1)) * 100);
      if (pct > s.maxScroll) s.maxScroll = Math.min(100, pct);
    };
    const onClick = (e: MouseEvent) => {
      activity();
      const el = (e.target as HTMLElement).closest<HTMLElement>("[data-story-open],[data-source-click],[data-track]");
      if (!el) return;
      const storyId = el.dataset.storyId ? Number(el.dataset.storyId) : undefined;
      if (el.dataset.sourceClick !== undefined) {
        s.queue.push({ type: "source_click", path: location.pathname, storyId, targetUrl: (el as HTMLAnchorElement).href, sourceId: el.dataset.sourceId });
        flush(true); // the user is leaving to the source; send now
      } else if (el.dataset.storyOpen !== undefined) {
        s.queue.push({ type: "story_open", path: location.pathname, storyId, meta: { from: el.dataset.from ?? "feed" } });
      } else if (el.dataset.track) {
        s.queue.push({ type: el.dataset.track === "search" ? "search" : "filter", path: location.pathname, meta: { kind: el.dataset.track, value: el.dataset.value ?? el.textContent?.trim().slice(0, 40) ?? "" } });
      }
    };
    const onSubmit = (e: SubmitEvent) => {
      const form = e.target as HTMLFormElement;
      if (form.dataset.track === "search") {
        const q = new FormData(form).get("q");
        s.queue.push({ type: "search", path: location.pathname, meta: { q: String(q ?? "").slice(0, 80) } });
        flush(true);
      }
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") {
        if (s.maxScroll) s.queue.push({ type: "scroll", path: location.pathname, value: s.maxScroll });
        flush(true);
      }
    };

    addEventListener("scroll", onScroll, { passive: true });
    for (const ev of ["mousemove", "keydown", "touchstart", "pointerdown"]) addEventListener(ev, activity, { passive: true });
    document.addEventListener("click", onClick, true);
    document.addEventListener("submit", onSubmit, true);
    document.addEventListener("visibilitychange", onHide);
    addEventListener("pagehide", () => flush(true));

    const beat = setInterval(() => {
      if (document.visibilityState === "visible" && Date.now() - s.lastActivity < 60_000) {
        s.queue.push({ type: "heartbeat", path: location.pathname, value: HEARTBEAT_MS / 1000 });
      }
    }, HEARTBEAT_MS);
    const flusher = setInterval(() => flush(false), 10_000);

    s.observer = new IntersectionObserver(
      (entries) => {
        for (const en of entries) {
          if (!en.isIntersecting) continue;
          const id = Number((en.target as HTMLElement).dataset.impression);
          if (id && !s.seen.has(id)) {
            s.seen.add(id);
            s.queue.push({ type: "story_impression", path: location.pathname, storyId: id });
          }
          s.observer?.unobserve(en.target);
        }
      },
      { threshold: 0.5 },
    );

    return () => {
      clearInterval(beat);
      clearInterval(flusher);
      removeEventListener("scroll", onScroll);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("submit", onSubmit, true);
      document.removeEventListener("visibilitychange", onHide);
      s.observer?.disconnect();
    };
  }, []);

  // Per route change: page view, reset scroll depth and impressions, observe new cards.
  useEffect(() => {
    const s = state.current;
    if (s.maxScroll) s.queue.push({ type: "scroll", path: s.queue.at(-1)?.path, value: s.maxScroll });
    s.maxScroll = 0;
    s.seen = new Set();
    s.queue.push({ type: "page_view", path: location.pathname + location.search });
    const observe = () =>
      document.querySelectorAll<HTMLElement>("[data-impression]").forEach((el) => s.observer?.observe(el));
    const t = setTimeout(observe, 300);
    const mo = new MutationObserver(() => observe());
    mo.observe(document.body, { childList: true, subtree: true });
    return () => {
      clearTimeout(t);
      mo.disconnect();
    };
  }, [pathname]);

  return null;
}
