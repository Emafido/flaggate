// Snapshots and the append-only audit log, as local files in data/. No database.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { FlagState } from "./flagsmith.ts";

const SNAPSHOTS = "data/snapshots";
const AUDIT_LOG = "data/audit-log.jsonl";

export interface Snapshot {
  id: string;
  takenAt: string;
  environment: { name: string; id: number; apiKey: string };
  flag: { name: string; id: number };
  state: FlagState; // the GET response, verbatim
}

export function saveSnapshot(s: Omit<Snapshot, "id" | "takenAt">): Snapshot {
  const takenAt = new Date().toISOString();
  const id = `${takenAt.replace(/[-:.]/g, "").slice(0, 15)}-${s.flag.name}-${s.environment.name.toLowerCase()}`;
  const snapshot = { id, takenAt, ...s };
  mkdirSync(SNAPSHOTS, { recursive: true });
  writeFileSync(`${SNAPSHOTS}/${id}.json`, JSON.stringify(snapshot, null, 2), { flag: "wx" }); // never overwrite
  return snapshot;
}

export function loadSnapshot(id: string): Snapshot {
  if (!/^[\w-]+$/.test(id)) throw new Error(`Not a snapshot id: ${id}`);
  return JSON.parse(readFileSync(`${SNAPSHOTS}/${id}.json`, "utf8"));
}

// One JSON object per line, only ever appended.
export function appendAudit(entry: Record<string, unknown>): void {
  mkdirSync("data", { recursive: true });
  appendFileSync(AUDIT_LOG, JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n");
}
