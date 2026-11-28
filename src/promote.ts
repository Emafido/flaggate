// Phase 3: work out the target flag state, write it, and verify by reading it back.
import { getFlagState, putFlagState, type FlagState } from "./flagsmith.ts";

// Full promotion: the target environment serves exactly what the source environment serves.
export const fullTarget = (source: FlagState): FlagState => structuredClone(source);

// Canary: default stays as it is; the canary segment's override goes first (priority 0), any other
// overrides keep their order after it. Priorities must be unique, lowest number wins.
export function canaryTarget(current: FlagState, segmentId: number): FlagState {
  const others = current.segment_overrides
    .filter((o) => o.segment.id !== segmentId)
    .sort((a, b) => a.priority - b.priority)
    .map((o, i) => ({ ...o, priority: i + 1 }));
  return {
    environment_default: structuredClone(current.environment_default),
    segment_overrides: [{ segment: { id: segmentId }, priority: 0, enabled: true, value: null, variants: [] }, ...others],
  };
}

// Compare what a flag serves, ignoring order of keys and of overrides.
function normalise(s: FlagState) {
  const d = s.environment_default;
  return JSON.stringify({
    enabled: d.enabled,
    value: d.value ?? null,
    variants: d.variants,
    overrides: [...s.segment_overrides]
      .sort((a, b) => a.priority - b.priority)
      .map((o) => [o.segment.id, o.priority, o.enabled, o.value ?? null, o.variants]),
  });
}
export const sameState = (a: FlagState, b: FlagState) => normalise(a) === normalise(b);

export type WriteResult = "applied" | "already_applied" | "MISMATCH";

// Idempotent: if Flagsmith already serves the target, nothing is written (with Feature Versioning v2
// every PUT would publish a new version). Success is only ever reported after a matching read-back.
export async function applyAndVerify(envKey: string, featureId: number, target: FlagState) {
  const before = await getFlagState(envKey, featureId);
  if (sameState(before, target)) return { result: "already_applied" as WriteResult, before, after: before };
  await putFlagState(envKey, featureId, target);
  const after = await getFlagState(envKey, featureId);
  return { result: (sameState(after, target) ? "applied" : "MISMATCH") as WriteResult, before, after };
}
