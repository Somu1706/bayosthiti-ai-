// Curated source list. Small and high-signal on purpose: 20 well-chosen sources
// processed well beat 300 noisy ones. Weights feed the ranking score.

export type SourceKind = "rss" | "x" | "hn" | "reddit";
export type Tier = "official" | "media" | "community" | "newsletter" | "social";

export interface SourceDef {
  id: string;
  name: string;
  kind: SourceKind;
  url?: string;
  homepage: string;
  weight: number;
  tier: Tier;
  /** Only keep items mentioning AI keywords (for general-tech feeds). */
  filterAI?: boolean;
  /** Set false to stop fetching a source (it stays listed in admin as disabled). */
  enabled?: boolean;
}

export const SOURCES: SourceDef[] = [
  // Tier 1 — primary sources (labs announcing their own work)
  { id: "openai", name: "OpenAI", kind: "rss", url: "https://openai.com/news/rss.xml", homepage: "https://openai.com/news", weight: 1.6, tier: "official" },
  { id: "deepmind", name: "Google DeepMind", kind: "rss", url: "https://deepmind.google/blog/rss.xml", homepage: "https://deepmind.google/blog", weight: 1.5, tier: "official" },
  { id: "google-ai", name: "Google AI Blog", kind: "rss", url: "https://blog.google/technology/ai/rss/", homepage: "https://blog.google/technology/ai/", weight: 1.4, tier: "official" },
  { id: "huggingface", name: "Hugging Face", kind: "rss", url: "https://huggingface.co/blog/feed.xml", homepage: "https://huggingface.co/blog", weight: 1.3, tier: "official" },
  { id: "nvidia", name: "NVIDIA Blog", kind: "rss", url: "https://blogs.nvidia.com/feed/", homepage: "https://blogs.nvidia.com", weight: 1.1, tier: "official", filterAI: true },
  { id: "msr", name: "Microsoft Research", kind: "rss", url: "https://www.microsoft.com/en-us/research/feed/", homepage: "https://www.microsoft.com/en-us/research/", weight: 1.2, tier: "official" },

  // Tier 2 — journalism
  { id: "techcrunch", name: "TechCrunch", kind: "rss", url: "https://techcrunch.com/category/artificial-intelligence/feed/", homepage: "https://techcrunch.com/category/artificial-intelligence/", weight: 1.2, tier: "media" },
  { id: "verge", name: "The Verge", kind: "rss", url: "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml", homepage: "https://www.theverge.com/ai-artificial-intelligence", weight: 1.1, tier: "media" },
  { id: "mittr", name: "MIT Technology Review", kind: "rss", url: "https://www.technologyreview.com/topic/artificial-intelligence/feed", homepage: "https://www.technologyreview.com/topic/artificial-intelligence/", weight: 1.2, tier: "media" },
  { id: "decoder", name: "The Decoder", kind: "rss", url: "https://the-decoder.com/feed/", homepage: "https://the-decoder.com", weight: 1.0, tier: "media" },
  { id: "simonw", name: "Simon Willison", kind: "rss", url: "https://simonwillison.net/atom/everything/", homepage: "https://simonwillison.net", weight: 1.1, tier: "media" },

  // Tier 3 — community signal. Reddit blocks requests from cloud servers (HTTP 403),
  // so its two sources are switched off; set enabled: true to try again.
  { id: "hn", name: "Hacker News", kind: "hn", homepage: "https://news.ycombinator.com", weight: 1.0, tier: "community" },
  { id: "r-localllama", name: "r/LocalLLaMA", kind: "reddit", url: "LocalLLaMA", homepage: "https://www.reddit.com/r/LocalLLaMA/", weight: 0.9, tier: "community", enabled: false },
  { id: "r-machinelearning", name: "r/MachineLearning", kind: "reddit", url: "MachineLearning", homepage: "https://www.reddit.com/r/MachineLearning/", weight: 0.9, tier: "community", enabled: false },

  // Tier 4 — newsletters (editorial confirmation, slower)
  { id: "tldr-ai", name: "TLDR AI", kind: "rss", url: "https://tldr.tech/api/rss/ai", homepage: "https://tldr.tech/ai", weight: 0.9, tier: "newsletter" },
  { id: "rundown", name: "The Rundown AI", kind: "rss", url: "https://rss.beehiiv.com/feeds/2R3C6Bt5wj.xml", homepage: "https://www.therundown.ai", weight: 0.9, tier: "newsletter" },
  { id: "latent-space", name: "Latent Space", kind: "rss", url: "https://www.latent.space/feed", homepage: "https://www.latent.space", weight: 1.0, tier: "newsletter" },
  { id: "interconnects", name: "Interconnects", kind: "rss", url: "https://www.interconnects.ai/feed", homepage: "https://www.interconnects.ai", weight: 1.0, tier: "newsletter" },
  { id: "importai", name: "Import AI", kind: "rss", url: "https://importai.substack.com/feed", homepage: "https://importai.substack.com", weight: 1.0, tier: "newsletter" },

  // X — breaking news. One logical source; accounts below.
  { id: "x", name: "X", kind: "x", homepage: "https://x.com", weight: 1.0, tier: "social" },
];

/** X accounts we follow: labs, builders, researchers, trusted curators. */
export const X_ACCOUNTS: { handle: string; weight: number }[] = [
  // Labs & products (primary announcements)
  ...[
    "OpenAI", "OpenAIDevs", "AnthropicAI", "claudeai", "GoogleDeepMind", "GoogleAI", "GeminiApp",
    "AIatMeta", "MistralAI", "xai", "deepseek_ai", "Alibaba_Qwen", "huggingface", "NVIDIAAIDev",
    "perplexity_ai", "cursor_ai", "MSFTResearch", "cohere", "StabilityAI", "runwayml", "elevenlabsio",
    "lmarena_ai", "ArtificialAnlys", "EpochAIResearch", "togethercompute", "GroqInc",
  ].map((handle) => ({ handle, weight: 1.5 })),
  // Leaders, researchers & builders
  ...[
    "sama", "karpathy", "demishassabis", "ylecun", "AndrewYNg", "gdb", "OfficialLoganK",
    "ClementDelangue", "drjimfan", "jeremyphoward", "rasbt", "natolambert", "simonw", "swyx",
    "_akhaliq", "emollick", "AravSrinivas", "mustafasuleyman",
  ].map((handle) => ({ handle, weight: 1.2 })),
];

export const AI_KEYWORDS =
  /\b(ai|a\.i\.|artificial intelligence|llm|llms|gpt[-\w.]*|chatgpt|openai|anthropic|claude|gemini|deepmind|llama|mistral|grok|xai|qwen|deepseek|copilot|transformer|neural|machine learning|ml|diffusion|agents?|agentic|inference|fine-?tun\w*|rag|embedding|benchmark|reasoning model|foundation model|frontier model|hugging ?face|nvidia|gpu|tpu|robotics|multimodal|text-to-\w+|sora|midjourney|perplexity|cursor|model weights|open-weights?|open-source model|ai safety|alignment)\b/i;
