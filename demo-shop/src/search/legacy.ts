import type { Product } from "../db";

export function search(products: Product[], query: string): Product[] {
  const q = query.toLowerCase();
  return products.filter((p) => p.name.toLowerCase().includes(q));
}
