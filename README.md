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

## Debugging notes: two Flagsmith API surprises

Both happened during the first real canary write. Neither changed Production: each was confirmed by
reading the flag state back before trying again.

### 1. Creating the canary segment returned a bare HTTP 500

- **Symptom:** `POST /api/v1/projects/{id}/segments/` with a `PERCENTAGE_SPLIT` condition returned
  Flagsmith's generic "Server Error (500)" HTML page, with no validation message.
- **Tested:**
  1. The same body again returned 500 again, so it wasn't a transient error.
  2. `property: ""` returned 400 `"This field may not be blank."`
  3. `property: null`, plus an explicit empty `rules: []` on the nested rule, returned 201.
  Before each attempt the script checked that the segment didn't already exist, so retries couldn't
  create duplicates.
- **Root cause:** the body was missing fields the server expects. The server crashed instead of
  returning a 400. A % split has no trait, but the condition still needs `property` present as `null`.
  Which of the two missing keys triggered the crash wasn't isolated; FlagGate sends the body that worked.
- **Fix:** `findOrCreatePercentSegment` in `src/flagsmith.ts` now sends
  `{type: "ANY", rules: [], conditions: [{operator: "PERCENTAGE_SPLIT", property: null, value: "10"}]}`
  inside the top-level `ALL` rule.

### 2. Writing the flag returned 400 "Feature is not multivariate."

- **Symptom:** `PUT /api/__future__/environments/{env}/features/{id}/` was rejected with
  `{"environment_default":{"variants":["Feature is not multivariate."]}, ...}`.
- **Tested:** the body was a copy of what the GET endpoint returns, including `variants: []`. Reading
  the flag state back showed nothing had been applied.
- **Root cause:** the API rejects a `variants` field of any kind, even an empty list, on a flag that
  isn't multivariate. So the GET response isn't a valid PUT body as-is.
- **Fix:** `putFlagState` leaves out `variants` when it's empty, just as it already left out a `null`
  value. The same function writes rollbacks, so rollback got the fix too.

**What it changed in FlagGate:** the canary segment is now created *before* the snapshot, so a failure
there leaves nothing half-done. A flag write that throws is logged as `result: "error"` with a loud
"state is UNKNOWN" warning, never as "unchanged", because a failed request may still have been applied.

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
