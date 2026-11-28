import { test } from "node:test";
import assert from "node:assert/strict";
import { diffFlagState } from "../src/diff.ts";
import type { FlagState } from "../src/flagsmith.ts";

const off: FlagState = { environment_default: { enabled: false, value: null, variants: [] }, segment_overrides: [] };
const name = (id: number) => `seg${id}`;
const canary = { segment: { id: 7 }, priority: 0, enabled: true, value: null, variants: [] };

test("identical states have no changes", () => {
  assert.deepEqual(diffFlagState(off, structuredClone(off), name), []);
});

test("reports default, added, changed and removed overrides", () => {
  const on: FlagState = { ...off, environment_default: { ...off.environment_default, enabled: true } };
  assert.deepEqual(diffFlagState(off, on, name), ["default: OFF -> ON"]);

  const withCanary: FlagState = { ...off, segment_overrides: [canary] };
  assert.match(diffFlagState(off, withCanary, name)[0], /seg7": override added \(ON/);
  assert.match(diffFlagState(withCanary, off, name)[0], /seg7": override removed/);

  const disabled: FlagState = { ...off, segment_overrides: [{ ...canary, enabled: false }] };
  assert.match(diffFlagState(withCanary, disabled, name)[0], /seg7": ON.* -> OFF/);
});
