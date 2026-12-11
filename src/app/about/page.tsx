import type { Metadata } from "next";
import { SOURCES, X_ACCOUNTS } from "@/lib/sources";

export const metadata: Metadata = { title: "How it works · Signal" };

const tiers = [
  ["official", "Primary sources", "AI labs announcing their own work."],
  ["media", "Journalism", "Reporters adding context and verification."],
  ["community", "Community", "Where developers react and test things first."],
  ["newsletter", "Newsletters", "Editorial confirmation of what mattered."],
] as const;

export default function About() {
  return (
    <main className="mx-auto max-w-3xl px-5 py-12 text-[15px] leading-relaxed text-[var(--fg-dim)]">
      <a href="/" className="font-mono text-[11px] uppercase tracking-widest text-[var(--muted)] hover:text-[var(--fg)]">← signal.</a>
      <h1 className="mt-4 font-serif text-5xl tracking-tight text-[var(--fg)]">How signal<span className="text-[var(--accent)]">.</span> works</h1>
      <p className="mt-3 text-[17px]">
        AI news breaks on X, gets confirmed on lab blogs, explained by journalists and argued about on Hacker News — usually as twenty separate links. Signal turns that into one story per event.
      </p>

      <ol className="mt-8 space-y-5">
        {[
          ["Collect, every 10 minutes", `We poll ${SOURCES.length - 1} feeds and APIs plus ${X_ACCOUNTS.length} hand-picked X accounts (labs, researchers, builders). Each source is fetched independently, so one failure never stops the rest.`],
          ["Filter the noise", "Posts on X and Reddit go through a newsworthiness check: jokes, hiring posts and vague teasers are dropped. Newsletter digests are only used to confirm existing stories."],
          ["Deduplicate", "First by exact link (a tweet linking the OpenAI blog post joins that post's story), then by meaning: each report is embedded and compared with recent stories. Borderline matches go to a language model that answers one question — is this the same specific event? Same company is not enough."],
          ["Summarize from sources only", "Each story gets a neutral headline, a 2–3 sentence summary, key facts and why it matters, written strictly from the linked reports. Stories reported only on social media are marked Developing until press or an official source confirms."],
          ["Rank", "Importance, number of independent sources, source quality and engagement, decayed over time, so a viral post doesn't outrank a major release."],
        ].map(([t, d], i) => (
          <li key={t} className="flex gap-4">
            <span className="font-mono text-sm text-[var(--muted)]">0{i + 1}</span>
            <div>
              <p className="font-semibold text-[var(--fg)]">{t}</p>
              <p>{d}</p>
            </div>
          </li>
        ))}
      </ol>

      <h2 className="mt-12 font-serif text-2xl tracking-tight text-[var(--fg)]">Sources</h2>
      <div className="mt-4 grid gap-6 sm:grid-cols-2">
        {tiers.map(([tier, title, desc]) => (
          <div key={tier}>
            <p className="font-semibold text-[var(--fg)]">{title}</p>
            <p className="text-sm text-[var(--muted)]">{desc}</p>
            <ul className="mt-2 text-sm">
              {SOURCES.filter((s) => s.tier === tier).map((s) => (
                <li key={s.id}>
                  <a href={s.homepage} target="_blank" rel="noopener noreferrer" className="underline decoration-[var(--border-2)] underline-offset-2 hover:decoration-[var(--accent)]">
                    {s.name}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <p className="mt-6 text-sm">
        <span className="font-semibold text-[var(--fg)]">On X: </span>
        {X_ACCOUNTS.map((a) => `@${a.handle}`).join(", ")}.
      </p>
      <p className="mt-10 text-sm text-[var(--muted)]">
        Privacy: Signal uses first-party, anonymous analytics (a random ID in your browser, no cookies, no personal data) to understand which stories are useful.
      </p>
    </main>
  );
}
