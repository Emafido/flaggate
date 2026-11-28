import type { Request } from "express";
import type { ShopUser } from "./flags";
import type { CartItem } from "./checkout/legacy";

export interface Order {
  id: string;
  userId: string;
  items: CartItem[];
  chargedCents: number;
}

export interface Product {
  sku: string;
  name: string;
  tags: string[];
}

// In-memory stand-ins for the real database.
const users = new Map<string, ShopUser>();
const carts = new Map<string, CartItem[]>();
const orders = new Map<string, Order>();
export const products: Product[] = [];

export async function getUser(req: Request): Promise<ShopUser> {
  const user = users.get(String(req.headers["x-user-id"]));
  if (!user) throw new Error("unknown user");
  return user;
}

export async function getCart(userId: string): Promise<CartItem[]> {
  return carts.get(userId) ?? [];
}

export async function getOrder(orderId: string): Promise<Order> {
  const order = orders.get(orderId);
  if (!order) throw new Error("unknown order");
  return order;
}
