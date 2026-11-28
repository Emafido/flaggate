// Gate audit: the only LLM step. Returns the model's raw claims; verify.ts decides which ones are real.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { ApiError, GoogleGenAI } from "@google/genai";
import { Agent, setGlobalDispatcher } from "undici";
import { RESPONSE_SCHEMA, SYSTEM_PROMPT, buildUserPrompt } from "./audit-prompt.ts";

// Node's fetch gives up connecting after 10s, too short on a slow connection. This applies process-wide.
setGlobalDispatcher(new Agent({ connect: { timeout: 30_000 } }));

// Relative path (forward slashes) -> file text. The same snapshot is sent to the LLM and used to verify.
export type CodeFiles = Map<string, string>;

const CODE_FILE = /\.(ts|tsx|js|jsx|mjs|cjs)$/;

// shortcut: sends every code file under root. Production would first narrow to files that mention the
// flag or import the gated module (see README).
export function loadCode(root: string): CodeFiles {
  const paths = readdirSync(root, { recursive: true, encoding: "utf8" })
    .map((p) => p.replaceAll("\\", "/"))
    .filter((p) => CODE_FILE.test(p) && !p.split("/").includes("node_modules"))
    .sort(); // fixed order, so the prompt is identical between runs
  return new Map(paths.map((p) => [p, readFileSync(join(root, p), "utf8")]));
}

// Blank or unset = undefined, so the SDK leaves the model's default temperature.
export function temperatureFromEnv(): number | undefined {
  const raw = process.env.GEMINI_TEMPERATURE?.trim();
  if (!raw) return undefined;
  const t = Number(raw);
  if (!Number.isFinite(t)) throw new Error(`GEMINI_TEMPERATURE must be a number, got "${raw}"`);
  return t;
}

// Node's fetch reports every network failure (timeout, ECONNRESET, DNS...) as TypeError "fetch failed",
// with the real reason in err.cause.code.
function isNetworkError(err: unknown): err is TypeError {
  return err instanceof TypeError && err.message === "fetch failed";
}

// The SDK aborts a request that passes REQUEST_TIMEOUT_MS with an AbortError (or TimeoutError).
function isTimeout(err: unknown): boolean {
  return err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError");
}

// Label for a failure that is Gemini's or the network's fault rather than the audit's, else null.
export function infraErrorLabel(err: unknown): string | null {
  if (err instanceof ApiError) return String(err.status);
  if (isNetworkError(err)) return `network ${(err.cause as { code?: string } | undefined)?.code ?? "error"}`;
  if (isTimeout(err)) return "timeout";
  return null;
}

// Retry rate limits (429), overload (503), server deadline (504), timeouts and network errors,
// so a blip isn't mistaken for an audit failure.
const RETRYABLE_STATUS = [429, 503, 504];
const BACKOFF_SECONDS = [10, 20, 40];
const REQUEST_TIMEOUT_MS = 120_000; // without this, a hung Gemini request blocks forever
const isRetryable = (err: unknown) =>
  isNetworkError(err) || isTimeout(err) || (err instanceof ApiError && RETRYABLE_STATUS.includes(err.status));

async function withRetry<T>(call: () => Promise<T>, onRetry?: () => void): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await call();
    } catch (err) {
      if (!isRetryable(err) || attempt >= BACKOFF_SECONDS.length) throw err;
      const wait = BACKOFF_SECONDS[attempt];
      console.warn(`  Gemini ${infraErrorLabel(err)}, retry ${attempt + 1}/${BACKOFF_SECONDS.length} in ${wait}s...`);
      onRetry?.();
      await sleep(wait * 1000);
    }
  }
}

export async function audit(flag: string, files: CodeFiles, onRetry?: () => void): Promise<unknown[]> {
  const apiKey = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_MODEL;
  if (!apiKey || !model) throw new Error("Set GEMINI_API_KEY and GEMINI_MODEL in .env");

  const ai = new GoogleGenAI({ apiKey, httpOptions: { timeout: REQUEST_TIMEOUT_MS } });
  const request = {
    model,
    contents: buildUserPrompt(flag, files),
    config: {
      systemInstruction: SYSTEM_PROMPT,
      temperature: temperatureFromEnv(),
      responseMimeType: "application/json",
      responseSchema: RESPONSE_SCHEMA,
    },
  };

  const response = await withRetry(() => ai.models.generateContent(request), onRetry);

  if (!response.text) {
    throw new Error(`Gemini returned no text (finish reason: ${response.candidates?.[0]?.finishReason})`);
  }
  const findings = JSON.parse(response.text).findings;
  if (!Array.isArray(findings)) throw new Error(`Gemini response has no findings array: ${response.text}`);
  return findings;
}
