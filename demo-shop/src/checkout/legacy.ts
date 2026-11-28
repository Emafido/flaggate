export interface CartItem {
  sku: string;
  priceCents: number;
  qty: number;
}

export function computeTotal(items: CartItem[]): number {
  return items.reduce((sum, item) => sum + item.priceCents * item.qty, 0);
}
