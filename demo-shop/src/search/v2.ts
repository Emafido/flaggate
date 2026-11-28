import type { Product } from "../db";

// New ranking: matches on name and tags, best matches first.
export function search(products: Product[], query: string): Product[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const score = (p: Product) =>
    words.filter((w) => p.name.toLowerCase().includes(w)).length * 2 +
    words.filter((w) => p.tags.some((t) => t.toLowerCase().includes(w))).length;

  return products
    .map((p) => ({ p, s: score(p) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .map((x) => x.p);
}
