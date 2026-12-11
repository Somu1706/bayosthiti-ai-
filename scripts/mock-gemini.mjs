// A tiny Gemini-API-compatible mock used by `npm run test:pipeline`, so the whole
// pipeline (relevance -> embeddings -> clustering -> adjudication -> summaries)
// can be exercised offline and deterministically.
import http from "node:http";

const DIM = 1536;
const STOP = new Set("the a an and or of to in for on with by from is are its it this that new now as at".split(" "));

function embedText(text) {
  const v = new Array(DIM).fill(0);
  for (const w of text.toLowerCase().split(/[^a-z0-9.]+/)) {
    if (w.length < 3 || STOP.has(w)) continue;
    let h = 2166136261;
    for (const c of w) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    v[Math.abs(h) % DIM] += 1;
  }
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
}

function chat(system, user) {
  if (system.includes("wire editor")) {
    const ids = [...user.matchAll(/^\[(\d+)\] @\S+: (.*)$/gm)]
      .filter(([, , text]) => !/lol|hiring|meme|gm\b/i.test(text))
      .map(([, id]) => Number(id));
    return { newsworthy: ids };
  }
  if (system.includes("deduplicate a news feed")) {
    const same = [...user.matchAll(/PAIR (\d+)\n\s+A: (.*)\n\s+B: (.*)/g)]
      .filter(([, , a, b]) => {
        const wa = new Set(a.toLowerCase().split(/\W+/).filter((w) => w.length > 3));
        return b.toLowerCase().split(/\W+/).filter((w) => w.length > 3 && wa.has(w)).length >= 3;
      })
      .map(([, k]) => Number(k));
    return { same };
  }
  if (system.includes("deduplicate news")) {
    const matches = [...user.matchAll(/ITEM (\d+): (.*)\n[\s\S]*?candidates:\n\s+- story (\d+): (.*)/g)].map(([, item, title, story, headline]) => {
      const a = new Set(title.toLowerCase().split(/\W+/));
      const shared = headline.toLowerCase().split(/\W+/).filter((w) => w.length > 3 && a.has(w)).length;
      return { item: Number(item), story: shared >= 2 ? Number(story) : null };
    });
    return { matches };
  }
  const titles = [...user.matchAll(/^Title: (.*)$/gm)].map((m) => m[1]);
  const sources = [...user.matchAll(/^SOURCE \d+ — ([^(]+)\(/gm)].map((m) => m[1].trim());
  return {
    headline: titles[0].replace(/\.$/, ""),
    summary: `${titles[0]}. Reported by ${sources.join(", ")}.`,
    key_points: titles.slice(0, 3),
    why_it_matters: "Builders get a new option to evaluate.",
    category: /raise|funding/i.test(user) ? "Business" : /paper|research/i.test(user) ? "Research" : "Models",
    entities: [],
    importance: Math.min(10, 4 + titles.length),
    status: sources.length > 1 ? "confirmed" : "developing",
  };
}

const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const data = JSON.parse(body || "{}");
    res.setHeader("content-type", "application/json");
    if (req.url.includes(":batchEmbedContents")) {
      return res.end(JSON.stringify({ embeddings: data.requests.map((r) => ({ values: embedText(r.content.parts[0].text) })) }));
    }
    // MOCK_FAIL_MODELS="model:status,..." simulates missing / rate-limited models.
    const fail = Object.fromEntries((process.env.MOCK_FAIL_MODELS ?? "").split(",").filter(Boolean).map((x) => x.split(":")));
    const model = (req.url.match(/models\/([^:]+):/) ?? [])[1];
    if (model && fail[model]) {
      res.statusCode = Number(fail[model]);
      return res.end(JSON.stringify({ error: { code: res.statusCode, message: `mock ${res.statusCode} for ${model}` } }));
    }
    if (req.url.includes(":generateContent")) {
      const system = data.systemInstruction?.parts?.[0]?.text ?? "";
      const user = data.contents?.[0]?.parts?.[0]?.text ?? "";
      return res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(chat(system, user)) }] } }], usageMetadata: { totalTokenCount: 100 } }));
    }
    res.statusCode = 404;
    res.end("{}");
  });
});
server.listen(Number(process.env.MOCK_PORT ?? 9998), () => console.log("mock gemini listening"));
