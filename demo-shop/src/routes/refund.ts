import type { Request, Response } from "express";
import { getOrder, getUser } from "../db";
import { computeTotal } from "../checkout/v2";

export async function postRefund(req: Request, res: Response) {
  const user = await getUser(req);
  const order = await getOrder(req.params.orderId);

  const refundCents = computeTotal(order.items, user.country);

  res.json({ orderId: order.id, refundCents });
}
