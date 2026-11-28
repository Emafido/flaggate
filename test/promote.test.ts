import { test } from "node:test";
import assert from "node:assert/strict";
import { canaryTarget, sameState } from "../src/promote.ts";
import type { FlagState } from "../src/flagsmith.ts";

const off: FlagState = { environment_default: { enabled: false, value: null, variants: [] }, segment_overrides: [] };
const other = { segment: { id: 3 }, priority: 0, enabled: false, value: null, variants: [] };

test("canary keeps the default and puts its override first", () => {
  const t = canaryTarget({ ...off, segment_overrides: [other] }, 9);
  assert.equal(t.environment_default.enabled, false);
  assert.deepEqual(t.segment_overrides.map((o) => [o.segment.id, o.priority, o.enabled]), [[9, 0, true], [3, 1, false]]);
});

test("canary is idempotent: applying it twice gives the same state", () => {
  const once = canaryTarget(off, 9);
  assert.ok(sameState(canaryTarget(once, 9), once));
});

test("sameState ignores override order but not content", () => {
  const a = canaryTarget({ ...off, segment_overrides: [other] }, 9);
  const reversed = { ...a, segment_overrides: [...a.segment_overrides].reverse() };
  assert.ok(sameState(a, reversed));
  assert.ok(!sameState(a, off));
});
