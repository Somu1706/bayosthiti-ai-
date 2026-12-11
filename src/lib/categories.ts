// Category colour tokens — subtle accents only, used for chips and left stripes.
export type CategoryStyle = { label: string; chip: string; stripe: string; dot: string };

const CATEGORIES: Record<string, CategoryStyle> = {
  Models:       { label: "Models",        chip: "text-emerald-300 bg-emerald-500/10 border-emerald-500/25", stripe: "border-emerald-500/60", dot: "bg-emerald-400" },
  Research:     { label: "Research",      chip: "text-sky-300 bg-sky-500/10 border-sky-500/25",             stripe: "border-sky-500/60",     dot: "bg-sky-400" },
  "Open Source": { label: "Open Source",   chip: "text-violet-300 bg-violet-500/10 border-violet-500/25",    stripe: "border-violet-500/60",  dot: "bg-violet-400" },
  Business:     { label: "Business",      chip: "text-amber-300 bg-amber-500/10 border-amber-500/25",       stripe: "border-amber-500/60",   dot: "bg-amber-400" },
  Tooling:      { label: "Tooling",       chip: "text-cyan-300 bg-cyan-500/10 border-cyan-500/25",          stripe: "border-cyan-500/60",    dot: "bg-cyan-400" },
  Policy:       { label: "Policy",        chip: "text-rose-300 bg-rose-500/10 border-rose-500/25",          stripe: "border-rose-500/60",    dot: "bg-rose-400" },
};

const DEFAULT: CategoryStyle = { label: "News", chip: "text-neutral-300 bg-neutral-500/10 border-neutral-500/25", stripe: "border-neutral-500/60", dot: "bg-neutral-400" };

export function categoryStyle(name: string | null | undefined): CategoryStyle {
  if (!name) return DEFAULT;
  return CATEGORIES[name] ?? DEFAULT;
}

// Order for section grouping on the home page
export const CATEGORY_ORDER = ["Models", "Research", "Open Source", "Business", "Tooling", "Policy"];
