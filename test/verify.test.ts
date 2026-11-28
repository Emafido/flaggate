import { test } from "node:test";
import assert from "node:assert/strict";
import { verify } from "../src/verify.ts";

const files = new Map([
  ["src/flags.ts", "const FALLBACKS = {\r\n  checkout_v2: true,\r\n};"],
]);
const good = { file: "src/flags.ts", line: 2, snippet: "checkout_v2: true,", issue: "x", severity: "high" };

const reasonFor = (claim: unknown) => verify([claim], files).rejected[0]?.reason ?? "(accepted)";

test("accepts a correct citation (CRLF file, extra whitespace in snippet)", () => {
  const { verified, rejected } = verify([good, { ...good, snippet: "  checkout_v2:   true, " }], files);
  assert.equal(verified.length, 2);
  assert.equal(rejected.length, 0);
});

test("rejects each kind of bad citation with a reason", () => {
  assert.match(reasonFor({ ...good, line: 1 }), /does not contain/);
  assert.match(reasonFor({ ...good, line: 4 }), /out of range/);
  assert.match(reasonFor({ ...good, line: 0 }), /out of range/);
  assert.match(reasonFor({ ...good, file: "src/other.ts" }), /not in audited code/);
  assert.match(reasonFor({ ...good, file: "../../.env" }), /not in audited code/);
  assert.match(reasonFor({ ...good, snippet: "true," }), /too short/);
  assert.match(reasonFor({ ...good, line: "2" }), /malformed/);
  assert.match(reasonFor({ ...good, severity: "critical" }), /malformed/);
  assert.match(reasonFor(null), /malformed/);
});
