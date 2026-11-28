import type { Request, Response } from "express";
import { isSearchV2On } from "../flags";
import { getUser, products } from "../db";
import * as legacy from "../search/legacy";
import * as v2 from "../search/v2";

async function runSearch(req: Request, query: string) {
  const user = await getUser(req);
  return (await isSearchV2On(user))
    ? v2.search(products, query)
    : legacy.search(products, query);
}

export async function getSearch(req: Request, res: Response) {
  res.json(await runSearch(req, String(req.query.q ?? "")));
}

export async function getSuggestions(req: Request, res: Response) {
  const results = await runSearch(req, String(req.query.prefix ?? ""));
  res.json(results.slice(0, 5).map((p) => p.name));
}
