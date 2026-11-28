// The gate audit's prompt and output schema, kept in one place so they're easy to read and explain.
import { Type, type Schema } from "@google/genai";
import type { CodeFiles } from "./audit.ts";

export const SYSTEM_PROMPT = `You audit TypeScript code for incomplete feature-flag gating.
You get one Flagsmith flag name and every source file of an app. Each line starts with its line number and "| ".

Report only these two kinds of problem, and only for the given flag:
1. Ungated path: code that reaches the flag's new behaviour (calls or imports the new implementation) on a path that never checks the flag. Cite the line where the new code is called.
2. Unsafe fallback: a default or fallback that turns the flag ON when Flagsmith is unreachable, errors, or returns no value.

Code that checks the flag before using the new behaviour is correct. Do not report it.
Do not report style, performance, or unrelated bugs. If there are no problems, return an empty findings list.

For each finding:
- file: the path exactly as written in the file header.
- line: the line number of the single line that shows the problem.
- snippet: text copied character for character from that one line, without the line-number prefix.
- issue: one or two sentences on what goes wrong for users.
- severity: "high" if users can get the new behaviour while the flag is off, "medium" if it needs an unusual condition, "low" otherwise.`;

export function buildUserPrompt(flag: string, files: CodeFiles): string {
  const sections = [...files].map(([path, text]) => {
    const numbered = text.split(/\r?\n/).map((line, i) => `${i + 1}| ${line}`).join("\n");
    return `=== ${path} ===\n${numbered}`;
  });
  return `Flag under audit: ${flag}\n\n${sections.join("\n\n")}`;
}

export const RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    findings: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          file: { type: Type.STRING },
          line: { type: Type.INTEGER },
          snippet: { type: Type.STRING },
          issue: { type: Type.STRING },
          severity: { type: Type.STRING, enum: ["high", "medium", "low"] },
        },
        required: ["file", "line", "snippet", "issue", "severity"],
        propertyOrdering: ["file", "line", "snippet", "issue", "severity"],
      },
    },
  },
  required: ["findings"],
};
