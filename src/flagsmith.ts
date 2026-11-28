// Flagsmith Management API: reads (Phase 2) and writes (Phase 3). Endpoints and fields checked against
// the official OpenAPI spec at https://api.flagsmith.com/api/v1/swagger.json.
const BASE = "https://api.flagsmith.com";

export interface FlagValue {
  type: "string" | "integer" | "boolean";
  value: string;
}

export interface Variant {
  id: number;
  weight: number;
}

export interface SegmentOverride {
  segment: { id: number };
  priority: number;
  enabled: boolean;
  value: FlagValue | null;
  variants: Variant[];
}

// Everything a flag serves in one environment: the default plus every segment override.
export interface FlagState {
  environment_default: { enabled: boolean; value: FlagValue | null; variants: Variant[] };
  segment_overrides: SegmentOverride[];
}

export interface Environment {
  id: number;
  name: string;
  api_key: string;
  project: number;
  use_v2_feature_versioning: boolean;
}

async function call<T>(method: "GET" | "PUT" | "POST", path: string, body?: unknown): Promise<T> {
  const token = process.env.FLAGSMITH_ORG_API_KEY;
  if (!token) throw new Error("Set FLAGSMITH_ORG_API_KEY in .env");
  const res = await fetch(BASE + path, {
    method,
    headers: { Authorization: `Api-Key ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Flagsmith ${method} ${path} -> ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as T;
}

const get = <T>(path: string) => call<T>("GET", path);

export const getEnvironment = (envKey: string) => get<Environment>(`/api/v1/environments/${envKey}/`);

export async function getFeatureId(projectId: number, name: string): Promise<number> {
  const page = await get<{ results: { id: number; name: string }[] }>(
    `/api/v1/projects/${projectId}/features/?search=${encodeURIComponent(name)}`,
  );
  const feature = page.results.find((f) => f.name === name); // `search` matches substrings
  if (!feature) throw new Error(`Flag "${name}" not found in project ${projectId}`);
  return feature.id;
}

// shortcut: reads only the first page (100) of segments, plenty for a demo project.
export async function getSegmentNames(projectId: number): Promise<Map<number, string>> {
  const page = await get<{ results: { id: number; name: string }[] }>(
    `/api/v1/projects/${projectId}/segments/?page_size=100`,
  );
  return new Map(page.results.map((s) => [s.id, s.name]));
}

// Experimental endpoint ("may change without notice"). Chosen because one call returns the whole flag
// state, and it works with Feature Versioning v2, which both our environments have switched on.
export const getFlagState = (envKey: string, featureId: number) =>
  get<FlagState>(`/api/__future__/environments/${envKey}/features/${featureId}/`);

// PUT replaces the whole flag state ("resetting what they omit"), so we always send all of it, except:
// a null value is left out (the spec only accepts {type, value}), and empty variants are left out
// (found by testing: any `variants` field on a non-multivariate flag is a 400 "Feature is not multivariate").
export function putFlagState(envKey: string, featureId: number, state: FlagState): Promise<FlagState> {
  const clean = <T extends { value: FlagValue | null; variants: Variant[] }>({ value, variants, ...rest }: T) => ({
    ...rest,
    ...(value ? { value } : {}),
    ...(variants.length ? { variants } : {}),
  });
  const body = {
    environment_default: clean(state.environment_default),
    segment_overrides: state.segment_overrides.map(clean),
  };
  return call<FlagState>("PUT", `/api/__future__/environments/${envKey}/features/${featureId}/`, body);
}

// The canary segment: a single % split rule. Created once per project, then reused.
export async function findOrCreatePercentSegment(projectId: number, name: string, percent: number): Promise<number> {
  const page = await get<{ results: { id: number; name: string }[] }>(
    `/api/v1/projects/${projectId}/segments/?q=${encodeURIComponent(name)}`,
  );
  const existing = page.results.find((s) => s.name === name); // `q` matches substrings
  if (existing) return existing.id;
  const created = await call<{ id: number }>("POST", `/api/v1/projects/${projectId}/segments/`, {
    name,
    description: `Created by FlagGate: ${percent}% of identified users, bucketed by Flagsmith's % split.`,
    // Found by testing: without `property: null` and the nested `rules: []` the API returns a bare 500;
    // `property: ""` is rejected with 400 "may not be blank".
    rules: [{
      type: "ALL",
      conditions: [],
      rules: [{ type: "ANY", rules: [], conditions: [{ operator: "PERCENTAGE_SPLIT", property: null, value: String(percent) }] }],
    }],
  });
  return created.id;
}
