import type { Request, Response } from "express";
import { isCheckoutV2On } from "../flags";
import { getCart, getUser } from "../db";
import * as legacy from "../checkout/legacy";
import * as v2 from "../checkout/v2";

export async function postCheckout(req: Request, res: Response) {
  const user = await getUser(req);
  const items = await getCart(user.id);

  const total = (await isCheckoutV2On(user))
    ? v2.computeTotal(items, user.country)
    : legacy.computeTotal(items);

  res.json({ totalCents: total });
}
