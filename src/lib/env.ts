// Central configuration. Only DATABASE_URL is required: without GEMINI_API_KEY the
// pipeline falls back to extractive summaries + lexical dedup; without an X key the
// X source shows "not configured" in admin while everything else keeps running.

function num(name: string, fallback: number): number {
  const v = process.env[name];
  const n = v ? Number(v) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

export const env = {
  // Supabase -> Project Settings -> Database -> Connection string -> "Transaction pooler" (port 6543)
  databaseUrl: process.env.DATABASE_URL ?? "",

  cronSecret: process.env.CRON_SECRET ?? "",
  adminUser: process.env.ADMIN_USER ?? "admin",
  adminPassword: process.env.ADMIN_PASSWORD ?? "",

  // Google Gemini (ai.google.dev). The chat model is configurable because Google retires
  // model versions. Flash-Lite has the most generous free-tier limits; if it is busy or
  // unavailable, src/lib/ai/llm.ts falls back to other Flash models automatically.
  geminiKey: process.env.GEMINI_API_KEY ?? "",
  geminiModel: process.env.GEMINI_MODEL ?? "gemini-flash-lite-latest",
  geminiEmbedModel: process.env.GEMINI_EMBED_MODEL ?? "gemini-embedding-001",
  geminiBase: (process.env.GEMINI_BASE_URL ?? "https://generativelanguage.googleapis.com/v1beta").replace(/\/$/, ""),

  // X: twitterapi.io (checked first) or the official X API v2.
  twitterApiIoKey: process.env.TWITTERAPI_IO_KEY ?? "",
  xBearerToken: process.env.X_BEARER_TOKEN ?? "",

  // Cosine similarity on gemini-embedding-001 (1536 dims). >= AUTO: same story.
  // CANDIDATE..AUTO: Gemini decides "same specific event?". Tune on live data.
  simAutoMerge: num("SIM_AUTO_MERGE", 0.9),
  simCandidate: num("SIM_CANDIDATE", 0.75),
  // Merge pass: story pairs at or above this similarity are shown to Gemini ("same event?").
  simMergeCheck: num("SIM_MERGE_CHECK", 0.8),

  runBudgetMs: num("RUN_BUDGET_MS", 50_000),
  maxSummariesPerRun: num("MAX_SUMMARIES_PER_RUN", 6),
  staleAfterMs: num("STALE_AFTER_MS", 12 * 60_000),
};

export const hasLLM = () => Boolean(env.geminiKey);
