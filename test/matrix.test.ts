import { test } from "node:test";
import assert from "node:assert/strict";
import { PERSONAS, listOf } from "../src/matrix.ts";

const labels = PERSONAS.map((p) => p.label);
const startsWith = (...ids: string[]) => labels.filter((l) => ids.some((id) => l.startsWith(id)));

test("26 personas: 1 anonymous + 25 identified, all labels unique", () => {
  assert.equal(PERSONAS.length, 26);
  assert.equal(PERSONAS.filter((p) => !p.identifier).length, 1);
  assert.equal(new Set(labels).size, 26);
});

test("listOf: names up to 6, then a count with the exceptions", () => {
  assert.equal(listOf([]), "none");
  assert.equal(listOf(startsWith("#07", "#12")), "#07 pro JP, #12 free GB");
  assert.equal(listOf(labels.filter((l) => !startsWith("#07", "#12").includes(l))), "24 of 26 (all except #07, #12)");
  assert.equal(listOf(labels.slice(0, 12)), "12 of 26"); // 14 exceptions: too many to name
  assert.equal(listOf(labels), "all 26");
});
