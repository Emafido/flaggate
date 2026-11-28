// Citation verification: deterministic. A finding reaches the human only if its cited line really
// exists in the code we sent and contains the snippet the model quoted.
import type { CodeFiles } from "./audit.ts";

export interface Finding {
  file: string;
  line: number;
  snippet: string;
  issue: string;
  severity: "high" | "medium" | "low";
}

export interface Rejected {
  claim: unknown;
  reason: string;
}

const SEVERITIES = ["high", "medium", "low"];
const MIN_SNIPPET = 8; // a snippet like "(" would match almost any line, so it proves nothing

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

function hasFindingShape(c: unknown): c is Finding {
  const f = c as Finding;
  return (
    typeof f === "object" && f !== null &&
    typeof f.file === "string" && Number.isInteger(f.line) &&
    typeof f.snippet === "string" && typeof f.issue === "string" &&
    SEVERITIES.includes(f.severity)
  );
}

// Returns why the claim fails, or null if it checks out.
function whyInvalid(claim: unknown, files: CodeFiles): string | null {
  if (!hasFindingShape(claim)) return "malformed finding";
  const text = files.get(claim.file);
  if (text === undefined) return `file not in audited code: ${claim.file}`;
  const lines = text.split(/\r?\n/);
  if (claim.line < 1 || claim.line > lines.length) {
    return `line ${claim.line} out of range (${claim.file} has ${lines.length} lines)`;
  }
  const snippet = squash(claim.snippet);
  if (snippet.length < MIN_SNIPPET) return `snippet too short to verify: "${claim.snippet}"`;
  if (!squash(lines[claim.line - 1]).includes(snippet)) {
    return `${claim.file}:${claim.line} does not contain "${claim.snippet}"`;
  }
  return null;
}

export function verify(claims: unknown[], files: CodeFiles): { verified: Finding[]; rejected: Rejected[] } {
  const verified: Finding[] = [];
  const rejected: Rejected[] = [];
  for (const claim of claims) {
    const reason = whyInvalid(claim, files);
    if (reason) rejected.push({ claim, reason });
    else verified.push(claim as Finding);
  }
  return { verified, rejected };
}
