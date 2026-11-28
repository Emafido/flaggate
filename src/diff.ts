// Deterministic diff of one flag between two environments, as plain-English lines.
import type { FlagState, FlagValue, SegmentOverride } from "./flagsmith.ts";

const show = (v: FlagValue | null) => (v ? `${v.type} ${JSON.stringify(v.value)}` : "none");
const overrideText = (o: SegmentOverride) =>
  `${o.enabled ? "ON" : "OFF"}, value ${show(o.value)}, priority ${o.priority}` +
  (o.variants.length ? `, ${o.variants.length} variant weights` : "");

// What would change in `current` if it were made to match `proposed`. Empty list = identical.
export function diffFlagState(
  current: FlagState,
  proposed: FlagState,
  segmentName: (id: number) => string,
): string[] {
  const changes: string[] = [];
  const a = current.environment_default;
  const b = proposed.environment_default;
  if (a.enabled !== b.enabled) changes.push(`default: ${a.enabled ? "ON" : "OFF"} -> ${b.enabled ? "ON" : "OFF"}`);
  if (show(a.value) !== show(b.value)) changes.push(`default value: ${show(a.value)} -> ${show(b.value)}`);
  if (JSON.stringify(a.variants) !== JSON.stringify(b.variants)) changes.push("default variant weights differ");

  const before = new Map(current.segment_overrides.map((o) => [o.segment.id, o]));
  const after = new Map(proposed.segment_overrides.map((o) => [o.segment.id, o]));
  for (const [id, o] of after) {
    const old = before.get(id);
    if (!old) changes.push(`segment "${segmentName(id)}": override added (${overrideText(o)})`);
    else if (overrideText(old) !== overrideText(o)) {
      changes.push(`segment "${segmentName(id)}": ${overrideText(old)} -> ${overrideText(o)}`);
    }
  }
  for (const [id, o] of before) {
    if (!after.has(id)) changes.push(`segment "${segmentName(id)}": override removed (was ${overrideText(o)})`);
  }
  return changes;
}
