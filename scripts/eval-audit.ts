// Phase 1 kill check. Runs the real audit 3x on checkout_v2 and 1x on search_v2 against demo-shop.
// PASS = both seeded bugs caught in all 3 runs, zero rejected (unverifiable) citations in any run,
// zero search_v2 findings.
// FAIL = the audit got it wrong. INCOMPLETE = Gemini errored (after retries) and no run FAILed.
// Exit code: 0 PASS, 1 FAIL, 2 INCOMPLETE.
// Run: npm run eval:audit
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { audit, infraErrorLabel, loadCode, temperatureFromEnv } from "../src/audit.ts";
import { verify, type Finding } from "../src/verify.ts";

interface Expected {
  id: string;
  file: string;
  lines: number[];
}

const key: Record<string, Expected[]> = JSON.parse(readFileSync("test/expected-findings.json", "utf8"));
const files = loadCode("demo-shop");
const matches = (f: Finding, e: Expected) => f.file === e.file && e.lines.includes(f.line);

// search_v2 first: the clean flag (no false positives) is the check that has never completed yet.
const runs = ["search_v2", "checkout_v2", "checkout_v2", "checkout_v2"];
let failed = 0;
let errored = 0;
let retries = 0;

console.log(`model: ${process.env.GEMINI_MODEL}  temperature: ${temperatureFromEnv() ?? "SDK default"}`);

for (const [i, flag] of runs.entries()) {
  if (i > 0) await sleep(3000); // spacing between calls, to stay under per-minute quotas

  let claims: unknown[];
  try {
    claims = await audit(flag, files, () => retries++);
  } catch (err) {
    // Gemini or the network failed: not the audit's fault, so it can't count as FAIL. Other errors crash.
    const label = infraErrorLabel(err);
    if (!label) throw err;
    errored++;
    console.log(`\nRun ${i + 1}: ${flag}  ERROR (${label})`);
    continue;
  }

  const { verified, rejected } = verify(claims, files);
  const expected = key[flag];
  const missed = expected.filter((e) => !verified.some((f) => matches(f, e)));
  const extra = verified.filter((f) => !expected.some((e) => matches(f, e)));

  const cleanFlagOk = expected.length > 0 || verified.length === 0;
  const runPass = missed.length === 0 && rejected.length === 0 && cleanFlagOk;
  if (!runPass) failed++;

  console.log(`\nRun ${i + 1}: ${flag}  ${runPass ? "PASS" : "FAIL"}`);
  console.log(`  returned ${claims.length}, verified ${verified.length}, rejected ${rejected.length}`);
  for (const r of rejected) console.log(`    rejected: ${r.reason}`);
  for (const e of expected) console.log(`  ${missed.includes(e) ? "MISSED" : "caught"}  ${e.id}`);
  for (const f of extra) console.log(`  not in answer key: ${f.file}:${f.line} [${f.severity}] ${f.issue}`);
}

const result = failed > 0 ? "FAIL" : errored > 0 ? "INCOMPLETE" : "PASS";
console.log(`\nPhase 1 kill check: ${result}  (failed runs: ${failed}, errored runs: ${errored}, Gemini retries used: ${retries})`);
process.exitCode = result === "PASS" ? 0 : result === "FAIL" ? 1 : 2;
