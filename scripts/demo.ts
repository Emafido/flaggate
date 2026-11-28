// Plays the demo's terminal flow (VIDEO_SCRIPT.md) on screen, for recording.
// Every prompt is answered automatically and typed out so viewers see the choice. The only manual step
// is pressing Enter at the Flagsmith-dashboard pause. Stops on the first failure.
// Run: npm run demo
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { styleText } from "node:util";
import { getEnvironment, getFeatureId, getFlagState } from "../src/flagsmith.ts";

const TYPE_MS = 35; // per character, "as if typed"
const SECTION_PAUSE_MS = 2000; // time to narrate between sections
const FLAGS = ["checkout_v2", "search_v2"];
const tty = process.stdout.isTTY === true;

// Never print secrets: every Flagsmith/Gemini value loaded from .env is masked in everything shown.
// shortcut: masking is per output chunk; a value split across two chunks would slip through. The CLI
// writes whole lines, so that doesn't happen in practice.
const SECRETS = Object.entries(process.env)
  .filter(([k, v]) => /^(FLAGSMITH_|GEMINI_API_KEY)/.test(k) && v && v.length >= 8)
  .map(([, v]) => v as string);
const redact = (text: string) => SECRETS.reduce((t, s) => t.split(s).join("<hidden>"), text);
const out = (text: string) => process.stdout.write(redact(text));
const plain = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, "");

class DemoStop extends Error {}
let pendingRollback: string | null = null; // snapshot of a write that hasn't been rolled back yet

async function typeOut(text: string) {
  for (const ch of text) {
    out(ch);
    await sleep(TYPE_MS);
  }
}

function header(label: string, title: string) {
  const rule = styleText(["bold", "cyan"], "━".repeat(64));
  out(`\n\n${rule}\n${styleText("bold", `  ${label}   ${title}`)}\n${rule}\n\n`);
}

// An answer is typed only once its prompt appears, and only if `requires` is already in the output.
// Otherwise an empty answer is sent: the CLI then writes nothing, and the demo stops.
interface Answer {
  prompt: RegExp;
  answer: string;
  requires?: RegExp;
}

// Shown as `npm run flaggate -- ...`, which runs `node --env-file=.env src/cli.ts ...`. .env is already
// loaded in this process, so the child inherits it.
async function flaggate(args: string[], answers: Answer[]): Promise<string> {
  out("\n" + styleText("dim", "PS> "));
  await typeOut(`npm run flaggate -- ${args.join(" ")}`);
  out("\n");

  const child = spawn(process.execPath, ["src/cli.ts", ...args], {
    env: tty ? { ...process.env, FORCE_COLOR: "1" } : process.env, // keep the real colours on screen
    stdio: ["pipe", "pipe", "pipe"],
  });
  const queue = [...answers];
  let all = "";
  let tail = "";
  let refused: string | null = null;
  if (!queue.length) child.stdin.end();

  child.stdout.on("data", async (chunk: Buffer) => {
    const text = chunk.toString();
    out(text);
    all += plain(text);
    tail = (tail + plain(text)).slice(-200);
    const next = queue[0];
    if (!next || !next.prompt.test(tail)) return;
    queue.shift();
    tail = "";
    const ok = !next.requires || next.requires.test(all);
    if (!ok) refused = `expected ${next.requires} before answering "${next.answer}"`;
    await sleep(700);
    if (ok) await typeOut(next.answer);
    out("\n");
    child.stdin.write((ok ? next.answer : "") + "\n");
    // After the planned answers, close input: any unexpected prompt (e.g. MISMATCH's "[y/N]") gets "no".
    if (!queue.length || !ok) child.stdin.end();
  });
  child.stderr.on("data", (chunk: Buffer) => process.stderr.write(redact(chunk.toString())));
  const code: number = await new Promise((resolve) => child.on("close", (c) => resolve(c ?? 1)));

  if (args[0] === "check") pendingRollback = /Snapshot: (\S+)/.exec(all)?.[1] ?? /rollback (\d{8}T\d{6}-\S+)/.exec(all)?.[1] ?? pendingRollback;
  if (/MISMATCH|WRITE ERROR/.test(all)) throw new DemoStop("FlagGate reported a MISMATCH or a write error.");
  if (/Gate audit could not run/.test(all)) throw new DemoStop("The Gemini gate audit couldn't run. Re-run the demo when Gemini responds.");
  if (refused) throw new DemoStop(`Unexpected output: ${refused}. Nothing was answered.`);
  if (code !== 0) throw new DemoStop(`flaggate ${args.join(" ")} exited with code ${code}.`);
  return all;
}

function must(output: string, marker: RegExp, what: string) {
  if (!marker.test(output)) throw new DemoStop(`Expected ${what}, but it didn't appear.`);
}

// Reads both flags in Production live and prints them. True when both are OFF with no overrides.
async function showProduction(): Promise<boolean> {
  const key = process.env.FLAGSMITH_PRODUCTION_ENV_KEY;
  if (!key) throw new DemoStop("FLAGSMITH_PRODUCTION_ENV_KEY is not set in .env.");
  const env = await getEnvironment(key);
  let baseline = true;
  for (const flag of FLAGS) {
    const state = await getFlagState(key, await getFeatureId(env.project, flag));
    const on = state.environment_default.enabled;
    const overrides = state.segment_overrides.length;
    baseline &&= !on && overrides === 0;
    out(`  Production  ${flag.padEnd(12)} default ${on ? "ON " : "OFF"}  ${overrides} segment override(s)\n`);
  }
  return baseline;
}

function showAuditLog(lines: number) {
  const entries = readFileSync("data/audit-log.jsonl", "utf8").trim().split("\n").slice(-lines);
  const colour = { applied: "green", blocked: "red", cancelled: "gray", already_applied: "gray", error: "yellow" } as const;
  for (const line of entries) {
    const e = JSON.parse(line); // key fields only: no flag states, no error text
    const result = styleText(colour[e.result as keyof typeof colour] ?? "white", String(e.result).padEnd(16));
    const ref = e.action === "rollback" ? `restored ${e.restored}` : (e.snapshot ?? "");
    out(`  ${String(e.at).slice(11, 19)}  ${String(e.flag).padEnd(12)} ${String(e.action).padEnd(15)} ${result} ${ref}\n`);
  }
}

function waitForEnter(): Promise<void> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin });
    rl.once("line", () => rl.close());
    rl.once("close", () => resolve());
  });
}

try {
  if (tty) out("\x1b[2J\x1b[3J\x1b[H"); // clear screen and scrollback

  header("0", "Starting state: Production, read live from Flagsmith");
  if (!(await showProduction())) {
    throw new DemoStop("Production is not at baseline (both flags OFF, no overrides). Fix that before recording.");
  }
  await sleep(SECTION_PAUSE_MS);

  header("1", "The broken flag: checkout_v2");
  const decision = /> $/;
  let output = await flaggate(["check", "checkout_v2"], [
    { prompt: decision, answer: "1", requires: /\d+ verified findings? \(/ },
    { prompt: /anyway: $/, answer: "checkout-v2" },
  ]);
  must(output, /Name did not match/, "the wrong flag name to be refused");
  await sleep(SECTION_PAUSE_MS);
  output = await flaggate(["check", "checkout_v2"], [{ prompt: decision, answer: "3", requires: /verified findings? \(/ }]);
  must(output, /Blocked\. Nothing written/, "checkout_v2 to be blocked");
  await sleep(SECTION_PAUSE_MS);

  header("2", "The clean flag: search_v2 -> 10% canary");
  output = await flaggate(["check", "search_v2"], [{ prompt: decision, answer: "2", requires: /No verified findings/ }]);
  must(output, /promote_canary: applied, verified by read-back/, "the canary to be applied and verified");
  const snapshot = pendingRollback;
  if (!snapshot) throw new DemoStop("The canary was written but no snapshot ID was printed.");

  header("||", "Flagsmith dashboard");
  out(styleText(["bold", "yellow"], "  Show the Flagsmith dashboard, then press Enter "));
  await waitForEnter();
  out("\n");

  header("3", "Rollback");
  output = await flaggate(["rollback", snapshot], []);
  must(output, /Rolled back .*verified by read-back/, "the rollback to be verified");
  pendingRollback = null;
  await sleep(SECTION_PAUSE_MS);

  header("4", "Audit log: data/audit-log.jsonl (last 4 entries)");
  showAuditLog(4);
  await sleep(SECTION_PAUSE_MS);

  header("5", "Back at baseline");
  if (!(await showProduction())) throw new DemoStop("Production is NOT back at baseline.");
  out(`\n${styleText(["bold", "green"], "  Demo complete. Production is back at baseline.")}\n\n`);
} catch (err) {
  const message = err instanceof DemoStop ? err.message : `Unexpected error: ${err}`;
  out(`\n\n${styleText(["bold", "red"], `  DEMO STOPPED: ${message}`)}\n`);
  if (pendingRollback) {
    out(styleText("bold", `  A write happened and wasn't rolled back. Run:\n    npm run flaggate -- rollback ${pendingRollback}\n`));
  }
  process.exitCode = 1;
}
