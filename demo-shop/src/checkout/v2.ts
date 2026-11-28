import type { CartItem } from "./legacy";

const VAT_RATES: Record<string, number> = { DE: 0.19, FR: 0.2, NL: 0.21, GB: 0.2 };

// New pricing engine: adds regional VAT and rounds per line instead of per order.
export function computeTotal(items: CartItem[], country: string): number {
  const vat = VAT_RATES[country] ?? 0;
  return items.reduce(
    (sum, item) => sum + Math.round(item.priceCents * item.qty * (1 + vat)),
    0,
  );
}
