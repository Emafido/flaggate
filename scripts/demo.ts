// Plays the demo's terminal flow (VIDEO_SCRIPT.md) on screen, for recording.
// Every prompt is answered automatically and typed out so viewers see the choice. The only manual step
// is pressing Enter at the Flagsmith-dashboard pause. Stops on the first failure.
// Run: npm run demo             (silent)
//      npm run demo:narrated    (title card, captions, plays video/voiceover/*.wav, closing card)
import { spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { styleText } from "node:util";
import { getEnvironment, getFeatureId, getFlagState } from "../src/flagsmith.ts";

const TYPE_MS = 35; // per character, "as if typed"
const SECTION_PAUSE_MS = 2000; // time to narrate between sections
const FLAGS = ["checkout_v2", "search_v2"];
const REPO_URL = "https://github.com/Emafido/flaggate";
const VOICEOVER_DIR = "video/voiceover";
const tty = process.stdout.isTTY === true;
const narrated = process.argv.includes("--narrated");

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

// --- Narration (only with --narrated) ---------------------------------------------------------------
// Clip N is the WAV starting "NN-" that `npm run voiceover` wrote for row N of VIDEO_SCRIPT.md.
function clipPath(n: number): string | undefined {
  const prefix = `${String(n).padStart(2, "0")}-`;
  let files: string[] = [];
  try {
    files = readdirSync(VOICEOVER_DIR);
  } catch {}
  const file = files.find((f) => f.startsWith(prefix) && f.endsWith(".wav"));
  return file && resolve(VOICEOVER_DIR, file);
}

// Plays WAVs with Windows' built-in SoundPlayer (no dependency). One PowerShell stays open for the whole
// demo and gets one command per clip: starting PowerShell per clip cost up to ~20s on this laptop.
let player: ReturnType<typeof spawn> | null = null;
let playerOut = "";

async function playerSay(command: string, done: RegExp) {
  if (!player) {
    player = spawn("powershell", ["-NoProfile", "-NonInteractive", "-Command", "-"], { stdio: ["pipe", "pipe", "ignore"] });
    player.stdout?.on("data", (c: Buffer) => (playerOut += c.toString()));
    player.on("close", () => (playerOut += "\nexited"));
  }
  playerOut = "";
  player.stdin?.write(command + "\n");
  const until = Date.now() + 60_000;
  while (!done.test(playerOut) && !/exited/.test(playerOut) && Date.now() < until) await sleep(50);
}

const startPlayer = () => playerSay("$null = New-Object System.Media.SoundPlayer; 'ready'", /ready/);
const stopPlayer = () => player?.stdin?.end();

// Plays a WAV out loud and returns when it has finished.
async function play(file: string) {
  const path = file.replace(/'/g, "''");
  await playerSay(`try { (New-Object System.Media.SoundPlayer '${path}').PlaySync(); 'played' } catch { 'failed' }`, /played|failed/);
  if (!/played/.test(playerOut)) process.stderr.write(`  (could not play ${file})\n`);
}

// Prints a one-line caption, then speaks the clip before the demo continues.
async function narrate(n: number, caption?: string) {
  if (!narrated) return;
  if (caption) out(`${styleText(["italic", "magenta"], `  » ${caption}`)}\n\n`);
  const file = clipPath(n);
  if (file) await play(file);
}

// Plays clips just before the first output line matching `before` is shown, so the voice describes what
// is already on screen. The CLI keeps running meanwhile (e.g. waiting on Gemini); its output is held.
interface Cue {
  before: RegExp;
  clips: [number, string?][];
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
async function flaggate(args: string[], answers: Answer[], cues: Cue[] = []): Promise<string> {
  out("\n" + styleText("dim", "PS> "));
  await typeOut(`npm run flaggate -- ${args.join(" ")}`);
  out("\n");

  const child = spawn(process.execPath, ["src/cli.ts", ...args], {
    env: tty ? { ...process.env, FORCE_COLOR: "1" } : process.env, // keep the real colours on screen
    stdio: ["pipe", "pipe", "pipe"],
  });
  const queue = [...answers];
  const waiting = narrated ? [...cues] : [];
  let all = "";
  let tail = "";
  let partial = ""; // an incomplete line, held until its end arrives (unless it's a prompt)
  let refused: string | null = null;
  if (!queue.length) child.stdin.end();

  // Shows one piece of output, playing any cue due before it, then answers a prompt if one is waiting.
  async function show(text: string) {
    const line = plain(text);
    for (const cue of waiting.filter((c) => c.before.test(line))) {
      waiting.splice(waiting.indexOf(cue), 1);
      for (const [n, caption] of cue.clips) await narrate(n, caption);
    }
    out(text);
    all += line;
    tail = (tail + line).slice(-200);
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
  }

  async function handle(chunk: string) {
    const parts = (partial + chunk).split(/(?<=\n)/);
    partial = parts[parts.length - 1].endsWith("\n") ? "" : (parts.pop() ?? "");
    for (const part of parts) await show(part);
    // A prompt has no newline after it: show it now so it can be answered.
    if (partial && queue[0]?.prompt.test(tail + plain(partial))) {
      const prompt = partial;
      partial = "";
      await show(prompt);
    }
  }

  let chain = Promise.resolve(); // output is handled strictly in order, one chunk at a time
  child.stdout.on("data", (chunk: Buffer) => {
    chain = chain.then(() => handle(chunk.toString()));
  });
  child.stderr.on("data", (chunk: Buffer) => process.stderr.write(redact(chunk.toString())));
  const code: number = await new Promise((done) => child.on("close", (c) => done(c ?? 1)));
  await chain;
  if (partial) await show(partial);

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
  return new Promise((done) => {
    const rl = createInterface({ input: process.stdin });
    rl.once("line", () => rl.close());
    rl.once("close", () => done());
  });
}

function card(lines: string[]) {
  const rule = styleText(["bold", "cyan"], "━".repeat(64));
  out(`\n${rule}\n\n${styleText(["bold", "cyan"], "  F L A G G A T E")}\n\n`);
  for (const line of lines) out(line ? `  ${line}\n` : "\n");
  out(`\n${rule}\n\n`);
}

try {
  if (narrated) {
    const missing = Array.from({ length: 14 }, (_, i) => i + 1).filter((n) => !clipPath(n));
    if (missing.length) throw new DemoStop(`Voiceover clip(s) ${missing.join(", ")} missing. Run: npm run voiceover`);
    await startPlayer(); // before the screen clears, so the first clip starts on time
  }
  if (tty) out("\x1b[2J\x1b[3J\x1b[H"); // clear screen and scrollback

  if (narrated) {
    card([
      "GitHub, April 2026: a new code path was meant to be behind a feature flag,",
      "but the gating was incomplete. 2,092 pull requests got incorrect merges.",
      "",
      styleText("bold", "FlagGate checks a flag against live Flagsmith state and the real code"),
      styleText("bold", "before it reaches Production."),
    ]);
    await narrate(1);
    await narrate(2);
    await narrate(3);
  }

  header("0", "Starting state: Production, read live from Flagsmith");
  if (!(await showProduction())) {
    throw new DemoStop("Production is not at baseline (both flags OFF, no overrides). Fix that before recording.");
  }
  await sleep(SECTION_PAUSE_MS);

  header("1", "The broken flag: checkout_v2");
  const decision = /> $/;
  let output = await flaggate(
    ["check", "checkout_v2"],
    [
      { prompt: decision, answer: "1", requires: /\d+ verified findings? \(/ },
      { prompt: /anyway: $/, answer: "checkout-v2" },
    ],
    [
      { before: /^2\. Test matrix/, clips: [[4, "Live Flagsmith state: ON in Staging, OFF in Production"]] },
      { before: /^3\. Gate audit/, clips: [[5, "Test matrix: 26 test personas through Flagsmith's own evaluation"]] },
      {
        before: /^4\. Decision/,
        clips: [
          [6, "Gate audit: an ungated refund path and a fail-open fallback"],
          [7, "Every citation is checked against the real file"],
        ],
      },
    ],
  );
  must(output, /Name did not match/, "the wrong flag name to be refused");
  await narrate(8, "With findings, Promote fully demands the flag name. Block instead.");
  await sleep(SECTION_PAUSE_MS);
  output = await flaggate(["check", "checkout_v2"], [{ prompt: decision, answer: "3", requires: /verified findings? \(/ }]);
  must(output, /Blocked\. Nothing written/, "checkout_v2 to be blocked");
  await sleep(SECTION_PAUSE_MS);

  header("2", "The clean flag: search_v2 -> 10% canary");
  output = await flaggate(["check", "search_v2"], [{ prompt: decision, answer: "2", requires: /No verified findings/ }]);
  must(output, /promote_canary: applied, verified by read-back/, "the canary to be applied and verified");
  const snapshot = pendingRollback;
  if (!snapshot) throw new DemoStop("The canary was written but no snapshot ID was printed.");
  await narrate(9, "Clean flag: 10% canary, checked against real Production");

  header("||", "Flagsmith dashboard");
  out(styleText(["bold", "yellow"], "  Show the Flagsmith dashboard, then press Enter ") + "\n\n");
  await narrate(10, "The canary in the Flagsmith dashboard");
  await waitForEnter();

  header("3", "Rollback");
  output = await flaggate(["rollback", snapshot], []);
  must(output, /Rolled back .*verified by read-back/, "the rollback to be verified");
  pendingRollback = null;
  await sleep(SECTION_PAUSE_MS);

  header("4", "Audit log: data/audit-log.jsonl (last 4 entries)");
  showAuditLog(4);
  out("\n");
  await narrate(11, "Rollback verified by read-back; every decision is in the audit log");
  await sleep(SECTION_PAUSE_MS);

  header("5", "Back at baseline");
  if (!(await showProduction())) throw new DemoStop("Production is NOT back at baseline.");
  out(`\n${styleText(["bold", "green"], "  Demo complete. Production is back at baseline.")}\n\n`);

  if (narrated) {
    await sleep(SECTION_PAUSE_MS);
    card([
      "Everything that touches Production is deterministic. The LLM only reads code,",
      "and a human approves every change.",
      "",
      styleText("bold", "Off should mean off."),
      "",
      styleText(["underline", "cyan"], REPO_URL),
      styleText("dim", "Toggle Wars · Track 02"),
    ]);
    await narrate(12);
    await narrate(13);
    await narrate(14);
  }
} catch (err) {
  const message = err instanceof DemoStop ? err.message : `Unexpected error: ${err}`;
  out(`\n\n${styleText(["bold", "red"], `  DEMO STOPPED: ${message}`)}\n`);
  if (pendingRollback) {
    out(styleText("bold", `  A write happened and wasn't rolled back. Run:\n    npm run flaggate -- rollback ${pendingRollback}\n`));
  }
  process.exitCode = 1;
} finally {
  stopPlayer();
}
