# FlagGate

A pre-flight check that runs before a Flagsmith feature flag is promoted to Production.

> Full README (problem, setup, architecture) comes in Phase 4.

## Phase 1 result: gate auditor + citation verifier

Kill check (`npm run eval:audit`): run the real audit against `demo-shop/` once on the clean flag
`search_v2`, then 3 times on `checkout_v2`, and compare with `test/expected-findings.json`.
PASS means both seeded bugs caught in every `checkout_v2` run, zero findings for `search_v2`, and zero
citations rejected by the verifier.

**Result: PASS** (2026-11-28)

| Setting | Value |
|---|---|
| Model | `gemini-3.5-flash` (Gemini API free tier) |
| Temperature | 0 |
| Structured output | `responseMimeType: application/json` + `responseSchema` |

| Run | Flag | Returned | Verified | Rejected | Seeded bugs caught |
|---|---|---|---|---|---|
| 1 | search_v2 | 0 | 0 | 0 | n/a (clean flag, no false positives) |
| 2 | checkout_v2 | 2 | 2 | 0 | 2 / 2 |
| 3 | checkout_v2 | 2 | 2 | 0 | 2 / 2 |
| 4 | checkout_v2 | 2 | 2 | 0 | 2 / 2 |

Gemini retries used: 0. No finding outside the answer key.

Earlier attempts on `gemini-4-hydrogen` never completed a full eval, because of free-tier 429/503
errors and network failures. The audit calls that did complete (4 `checkout_v2`, 1 `search_v2`) all
passed. That's why the eval separates **FAIL** (the audit got it wrong) from **INCOMPLETE** (Gemini or
the network failed after 3 retries).

## Design notes

### The gate audit reads a folder, not a diff

`flaggate check <flag> --code <path>` (default `./demo-shop`) audits **every code path that can reach
the new behaviour**, not just the lines a PR changed. The ungated caller is usually *not* in the diff:
the PR adds `checkout/v2.ts` and gates the checkout route, while the refund route that also imports it
was written months ago and looks untouched.

**Hackathon shortcut:** all of `--code` is sent to the LLM in one call. That works for a small app.
**Production version:** narrow the files first with a deterministic search: files that mention the
flag name, plus files that import the gated module (and their importers). Send only those to the LLM.
That keeps the prompt small, cheaper and more focused, and makes the file selection auditable.

### Concurrent edits between snapshot and write

**Hackathon shortcut:** FlagGate reads the Production flag state, snapshots it, and then writes. If
someone edits the same flag in the Flagsmith dashboard between that read and the write, FlagGate
overwrites their change, and the snapshot doesn't contain it either.
**Production version:** compare-and-swap. Write only if the flag still matches the snapshot. With Feature
Versioning v2 that means checking that the live version is still the one snapshotted, and aborting
(re-run the check) if it moved. Not built.
