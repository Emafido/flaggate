// flaggate check <flag> [--from staging] [--to production] [--code ./demo-shop]
// flaggate rollback <snapshot-id>
import { createInterface } from "node:readline/promises";
import { parseArgs, styleText } from "node:util";
import {
  findOrCreatePercentSegment, getEnvironment, getFeatureId, getFlagState, getSegmentNames, type FlagState,
} from "./flagsmith.ts";
import { diffFlagState } from "./diff.ts";
import { PERSONAS, evaluateAll, flips } from "./matrix.ts";
import { audit, infraErrorLabel, loadCode } from "./audit.ts";
import { verify, type Finding } from "./verify.ts";
import { applyAndVerify, canaryTarget, fullTarget, sameState } from "./promote.ts";
import { appendAudit, loadSnapshot, saveSnapshot } from "./store.ts";

const CANARY_SEGMENT = "flaggate-canary-10";
const CANARY_PERCENT = 10;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    from: { type: "string", default: "staging" },
    to: { type: "string", default: "production" },
    code: { type: "string", default: "./demo-shop" },
  },
});

// Reads answers line by line, so piped input works as well as typing.
const rl = createInterface({ input: process.stdin, output: process.stdout });
const lines = rl[Symbol.asyncIterator]();
async function ask(question: string): Promise<string> {
  process.stdout.write(question);
  return String((await lines.next()).value ?? "").trim();
}

// "staging" -> FLAGSMITH_STAGING_ENV_KEY / FLAGSMITH_STAGING_SERVER_KEY
function keyFor(name: string, kind: "ENV" | "SERVER"): string {
  const variable = `FLAGSMITH_${name.toUpperCase()}_${kind}_KEY`;
  const value = process.env[variable];
  if (!value) throw new Error(`Set ${variable} in .env`);
  return value;
}

const onOff = (b: boolean) => (b ? "ON" : "OFF");
const summary = (s: FlagState) =>
  `default ${onOff(s.environment_default.enabled)}, ${s.segment_overrides.length} segment override(s)`;
const listOf = (labels: string[]) =>
  labels.length === 0 ? "none" : labels.length === PERSONAS.length ? `all ${labels.length}` : labels.join(", ");
const count = (results: boolean[]) => `${results.filter(Boolean).length} of ${results.length}`;
const row = (label: string, value: string) => console.log(`  ${(label + ":").padEnd(34)} ${value}`);
const onLabels = (results: boolean[]) => PERSONAS.filter((_, i) => results[i]).map((p) => p.label);

// styleText only colours when stdout is a terminal (and respects NO_COLOR), so piped output stays plain.
const SEVERITY_COLOUR = { high: "red", medium: "yellow", low: "gray" } as const;
const severityTag = (s: Finding["severity"]) => styleText(SEVERITY_COLOUR[s], `[${s.padEnd(6)}]`);
const verifiedText = (text: string) => styleText("green", text);

// One line to help the human decide. It recommends; it never decides.
function recommendation(findings: Finding[], auditRan: boolean): string {
  if (!auditRan) return "Gate audit did not run, so the code is unchecked. Recommendation: Block.";
  if (!findings.length) return "No verified findings. Recommendation: canary first.";
  const bySeverity = (["high", "medium", "low"] as const)
    .map((s) => [s, findings.filter((f) => f.severity === s).length] as const)
    .filter(([, n]) => n > 0)
    .map(([s, n]) => `${n} ${s}`)
    .join(", ");
  return `${findings.length} verified finding${findings.length === 1 ? "" : "s"} (${bySeverity}). Recommendation: Block.`;
}

function banner(text: string) {
  const line = "!".repeat(text.length + 8);
  console.log(`\n${line}\n!!! ${text} !!!\n${line}`);
}

// Restore a snapshot. Itself snapshotted first, so a rollback can be undone too.
async function rollback(snapshotId: string): Promise<boolean> {
  const snap = loadSnapshot(snapshotId);
  const current = await getFlagState(snap.environment.apiKey, snap.flag.id);
  const pre = saveSnapshot({ environment: snap.environment, flag: snap.flag, state: current });
  const { result, after } = await applyAndVerify(snap.environment.apiKey, snap.flag.id, snap.state);
  appendAudit({ action: "rollback", flag: snap.flag.name, environment: snap.environment.name,
    restored: snap.id, snapshot: pre.id, result, before: current, after });
  if (result === "MISMATCH") {
    banner("MISMATCH: rollback read-back does not match the snapshot");
    for (const c of diffFlagState(after, snap.state, (id) => `#${id}`)) console.log(`    still differs: ${c}`);
    return false;
  }
  console.log(`\nRolled back ${snap.flag.name} in ${snap.environment.name} to snapshot ${snap.id}: ${result}, ${verifiedText("verified by read-back")}.`);
  console.log(`  (state before the rollback saved as ${pre.id})`);
  return true;
}

async function check(flag: string) {
  const [source, target] = await Promise.all([
    getEnvironment(keyFor(values.from, "ENV")),
    getEnvironment(keyFor(values.to, "ENV")),
  ]);
  if (source.project !== target.project) throw new Error("--from and --to are in different projects");
  const featureId = await getFeatureId(target.project, flag);
  const [proposed, current, segments] = await Promise.all([
    getFlagState(source.api_key, featureId),
    getFlagState(target.api_key, featureId),
    getSegmentNames(target.project),
  ]);
  const segmentName = (id: number) => segments.get(id) ?? `#${id}`;

  console.log(`\nFlagGate check: ${flag}  (${source.name} -> ${target.name})`);

  console.log(`\n1. Live Flagsmith state`);
  console.log(`  ${source.name.padEnd(12)} ${summary(proposed)}`);
  console.log(`  ${target.name.padEnd(12)} ${summary(current)}`);
  const changes = diffFlagState(current, proposed, segmentName);
  console.log(`  Full promotion would change in ${target.name}:`);
  for (const c of changes.length ? changes : ["nothing (already identical)"]) console.log(`    - ${c}`);

  console.log(`\n2. Test matrix (${PERSONAS.length} test personas, not real users)`);
  const nowResults = await evaluateAll(keyFor(values.to, "SERVER"), flag);
  const fullResults = await evaluateAll(keyFor(values.from, "SERVER"), flag);
  const full = flips(nowResults, fullResults);
  row(`ON in ${target.name} now`, `${count(nowResults)} test personas`);
  row("If fully promoted, would turn ON", listOf(full.on));
  if (full.off.length) row("If fully promoted, would turn OFF", listOf(full.off));
  row("10% canary", `not predicted here. Shown against real ${target.name} after a canary write.`);

  console.log(`\n3. Gate audit (${values.code})`);
  let findings: Finding[] = [];
  let auditRan = true;
  try {
    const files = loadCode(values.code);
    const { verified, rejected } = verify(await audit(flag, files), files);
    findings = verified;
    for (const f of verified) {
      console.log(`  ${severityTag(f.severity)} ${f.file}:${f.line}  ${f.snippet.trim()}\n           ${f.issue}`);
    }
    if (!verified.length) console.log("  No verified findings.");
    if (rejected.length) console.log(`  (${rejected.length} finding(s) dropped: citation could not be verified)`);
  } catch (err) {
    const label = infraErrorLabel(err);
    if (!label) throw err;
    auditRan = false;
    banner(`Gate audit could not run (${label}). Treat the code as unchecked.`);
  }

  console.log(`\n  ${recommendation(findings, auditRan)}`);
  console.log(`\n4. Decision for ${target.name}`);
  console.log("  [1] Promote fully\n  [2] Promote to 10% canary\n  [3] Block");
  const choice = await ask("  > ");
  const action = choice === "1" ? "promote_full" : choice === "2" ? "promote_canary" : choice === "3" ? "block" : null;
  if (!action) {
    console.log("  No valid choice. Nothing written.");
    return;
  }
  const base = { flag, environment: target.name, findings: findings.length, auditRan };
  if (action === "block") {
    appendAudit({ action, ...base, result: "blocked" });
    console.log(`  Blocked. Nothing written to ${target.name}. Recorded in the audit log.`);
    return;
  }
  if (action === "promote_full" && (findings.length > 0 || !auditRan)) {
    const why = auditRan ? `${findings.length} verified finding(s)` : "the gate audit did not run";
    const typed = await ask(`  ${why}. Type the flag name to promote fully anyway: `);
    if (typed !== flag) {
      appendAudit({ action, ...base, result: "cancelled" });
      console.log("  Name did not match. Cancelled, nothing written.");
      return;
    }
  }

  // Everything that can fail without touching the flag happens before the snapshot.
  const segmentId = action === "promote_canary"
    ? await findOrCreatePercentSegment(target.project, CANARY_SEGMENT, CANARY_PERCENT)
    : null;

  const fresh = await getFlagState(target.api_key, featureId);
  const desired = segmentId === null ? fullTarget(proposed) : canaryTarget(fresh, segmentId);

  // Already serving the target: write nothing and take no snapshot. A snapshot here would hold the
  // already-changed state, so "rolling back" to it would silently undo nothing.
  if (sameState(fresh, desired)) {
    appendAudit({ action, ...base, result: "already_applied" });
    console.log(`\n  Nothing written: ${target.name} already serves this.`);
    if (action === "promote_canary") {
      console.log(`\n  Test matrix against real ${target.name} (current):`);
      const currentResults = await evaluateAll(keyFor(values.to, "SERVER"), flag);
      row("  ON now", `${count(currentResults)} test personas`);
      row("  Get new behaviour", listOf(onLabels(currentResults)));
    }
    return;
  }

  // Snapshot from the fresh read, right before the write.
  const snap = saveSnapshot({
    environment: { name: target.name, id: target.id, apiKey: target.api_key },
    flag: { name: flag, id: featureId },
    state: fresh,
  });

  let outcome;
  try {
    outcome = await applyAndVerify(target.api_key, featureId, desired);
  } catch (err) {
    // A failed request may still have been applied, so the state is unknown, not unchanged.
    appendAudit({ action, ...base, snapshot: snap.id, result: "error", error: String(err) });
    banner(`WRITE ERROR: ${target.name} state is UNKNOWN`);
    console.log(`  ${err}\n  Check it, or restore with: npm run flaggate -- rollback ${snap.id}`);
    process.exitCode = 1;
    return;
  }
  const { result, before, after } = outcome;
  appendAudit({ action, ...base, snapshot: snap.id, result, before, after });

  if (result === "MISMATCH") {
    banner(`MISMATCH: ${target.name} read-back does not match what FlagGate wrote`);
    for (const c of diffFlagState(after, desired, segmentName)) console.log(`    differs: ${c}`);
    const yes = (await ask(`  Roll back to snapshot ${snap.id} now? [y/N] `)).toLowerCase() === "y";
    if (yes) await rollback(snap.id);
    else console.log(`  Not rolled back. To roll back later: flaggate rollback ${snap.id}`);
    return;
  }
  console.log(`\n  ${action}: ${result}, ${verifiedText("verified by read-back")}. Snapshot: ${snap.id}`);

  if (action === "promote_canary") {
    console.log(`\n  Test matrix against real ${target.name}, after the canary write:`);
    const afterResults = await evaluateAll(keyFor(values.to, "SERVER"), flag);
    const canary = flips(nowResults, afterResults);
    row("  ON now", `${count(afterResults)} test personas`);
    row("  Now get new behaviour", listOf(canary.on));
    if (canary.off.length) row("  Now get OLD behaviour", listOf(canary.off));
  }
  console.log(`\n  Roll back with: npm run flaggate -- rollback ${snap.id}`);
}

const [command, arg] = positionals;
try {
  if (command === "check" && arg) await check(arg);
  else if (command === "rollback" && arg) process.exitCode = (await rollback(arg)) ? 0 : 1;
  else {
    console.error("usage: flaggate check <flag> [--from staging] [--to production] [--code ./demo-shop]\n       flaggate rollback <snapshot-id>");
    process.exitCode = 1;
  }
} finally {
  rl.close();
}
