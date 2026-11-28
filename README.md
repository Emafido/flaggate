# FlagGate

**A pre-flight check before a Flagsmith feature flag reaches Production.** FlagGate checks the
promotion against live Flagsmith state and the actual code, catches incomplete flag gating, and
won't write to Production until a human decides.

Built for Toggle Wars (WeMakeDevs × Flagsmith), Track 02: AI Agents and Feature Flags.

---

## The problem

On **April 23, 2026**, GitHub shipped a regression in merge queue. Between 16:05 and 20:43 UTC, pull
requests squash-merged through merge queue in groups of more than one PR produced incorrect merge
commits. From GitHub's incident summary:

> "This code path was intended to be gated behind a feature flag for an unreleased feature, but the
> gating was incomplete."

> "[It] was not detected by existing automated monitoring and was identified through customer reports."

**2,092 pull requests** were affected. The incident summary says across 230 repositories. GitHub's
blog update, revised on April 28, says 658.

- [Incident summary: GitHub Community discussion #193645](https://github.com/orgs/community/discussions/193645)
- [GitHub blog: "An update on GitHub availability"](https://github.blog/news-insights/company-news/an-update-on-github-availability/)

Teams flip flags assuming "off means off". That assumption breaks in three ways:
- a secondary code path that skips the flag check
- an in-code fallback that defaults to ON when Flagsmith can't be reached
- Staging and Production quietly drifting apart

## What FlagGate does

1. **Reads the live flag** in Staging and Production, and runs 26 test personas through real Flagsmith evaluation.
2. **Audits the code** for paths that reach the new behaviour without checking the flag, and drops any finding whose citation doesn't check out.
3. **Lets a human choose** Promote fully / 10% canary / Block. Then it snapshots, writes, verifies by read-back, logs the change, and can roll back in one command.

## Demo

> 🎬 **Demo video:** _link coming soon_

The script is in [DEMO.md](DEMO.md): the broken flag is blocked, the clean flag goes to a 10% canary,
then it's rolled back. Real output for the broken flag (colour removed):

```text
FlagGate check: checkout_v2  (Staging -> Production)

1. Live Flagsmith state
  Staging      default ON, 0 segment override(s)
  Production   default OFF, 0 segment override(s)
  Full promotion would change in Production:
    - default: OFF -> ON

2. Test matrix (26 test personas, not real users)
  ON in Production now:              0 of 26 test personas
  If fully promoted, would turn ON:  all 26
  10% canary:                        not predicted here. Shown against real Production after a canary write.

3. Gate audit (./demo-shop)
  [medium] src/flags.ts:12  checkout_v2: true,
           The fallback default for checkout_v2 is set to true, enabling the flag if Flagsmith is unreachable or errors.
  [high  ] src/routes/refund.ts:9  const refundCents = computeTotal(order.items, user.country);
           The postRefund endpoint calculates refunds using the new checkout v2 pricing function without checking the checkout_v2 feature flag.

  2 verified findings (1 high, 1 medium). Recommendation: Block.

4. Decision for Production
  [1] Promote fully
  [2] Promote to 10% canary
  [3] Block
```

## How it works

```mermaid
flowchart LR
  A["flaggate check &lt;flag&gt;"] --> B["1. Live state<br/>Management API"]
  B --> C["2. Test matrix<br/>SDK local evaluation"]
  C --> D["3. Gate audit<br/>one Gemini call"]
  D --> E["Citation verifier<br/>deterministic"]
  E --> F{"4. Human decision"}
  F -- Block --> L[("audit log")]
  F -- "Canary / Full" --> G["Snapshot"] --> H["Write"] --> I["Read back + compare"] --> L
  I -- canary --> J["Matrix vs real Production"]
  K["flaggate rollback &lt;snapshot&gt;"] --> H
```

## Quickstart

**You need:**
- Node.js 24 or newer. It runs TypeScript directly, with no build step. Tested on Windows 10.
- A Flagsmith account (the Free plan works).
- A Gemini API key (the free tier works).

**1. Set up Flagsmith.**
- Create one project with two environments, named **Staging** and **Production**.
- Create two flags, `checkout_v2` and `search_v2`.
- Turn both **ON in Staging** and leave both **OFF in Production**.

**2. Install.**
```powershell
npm install
Copy-Item .env.example .env   # macOS/Linux: cp .env.example .env
```

**3. Fill in `.env`.** Flagsmith has three kinds of key, and FlagGate uses all three:

| Variable | Kind of key | Where to find it | Used for |
|---|---|---|---|
| `FLAGSMITH_ORG_API_KEY` | Organisation API key | Organisation Settings → API Access | Management API: read and write flag state, create the canary segment |
| `FLAGSMITH_STAGING_ENV_KEY`, `FLAGSMITH_PRODUCTION_ENV_KEY` | Client-side environment key (22 characters) | Environment Settings → SDK Keys | The environment's ID in Management API URLs |
| `FLAGSMITH_STAGING_SERVER_KEY`, `FLAGSMITH_PRODUCTION_SERVER_KEY` | Server-side environment key (starts with `ser.`) | Environment Settings → SDK Keys → Server-side | SDK local evaluation for the test matrix |
| `GEMINI_API_KEY` | Gemini API key | Google AI Studio | The gate audit |
| `GEMINI_MODEL` | Model ID | Google AI Studio | e.g. `gemini-3.5-flash` |
| `GEMINI_TEMPERATURE` | Number, optional | n/a | Blank uses the model's default. The eval used `0` |

**4. Run.**
```powershell
npm run flaggate -- check checkout_v2                 # full check, ends at the decision
npm run flaggate -- check search_v2 --from staging --to production --code ./demo-shop
npm run flaggate -- rollback <snapshot-id>            # restore a snapshot (printed after every write)
npm run smoke        # SDK local evaluation works; keys aren't swapped
npm run eval:audit   # the gate-audit kill check (4 Gemini calls)
npm test             # unit tests
npm run typecheck
```

Snapshots go to `data/snapshots/` and the audit log to `data/audit-log.jsonl`. Both are gitignored.

## How Flagsmith is used

Flagsmith isn't just storage here. FlagGate reads, evaluates, writes and verifies through it.

| Flagsmith feature | What FlagGate does with it |
|---|---|
| **Management API** | Reads environments (`GET /api/v1/environments/{key}/`), finds the flag (`GET /api/v1/projects/{id}/features/?search=`), and reads and writes the **whole flag state** (default plus all segment overrides) with `GET`/`PUT /api/__future__/environments/{key}/features/{id}/`. Endpoints were checked against Flagsmith's OpenAPI spec |
| **SDK local evaluation** (`@flagsmith/nodejs`) | The test matrix evaluates 26 test personas in-process against each environment. This was checked against the real project: **no identities are created** (0 before, 0 after), and personas cost no API requests |
| **Segments + % split** | The 10% canary is a segment, `flaggate-canary-10`, with one `PERCENTAGE_SPLIT` rule at 10, plus a segment override that turns the flag on for it. Created once, then reused. Flagsmith buckets each identity deterministically, so the same personas land in the canary every run. Anonymous users are never in a % split |
| **Feature Versioning v2** | Switched on in both environments (`use_v2_feature_versioning: true`). Every write publishes a version, so FlagGate never writes when Production already serves the target. A rollback publishes a new version equal to the old state, and history is kept |

## Deterministic vs LLM

Only one step uses an LLM. Everything that touches Production is deterministic and repeatable.

| Step | How | Why |
|---|---|---|
| 1. Live state + diff | Deterministic (Management API) | Facts, not opinions |
| 2. Test matrix | Deterministic (Flagsmith's own evaluation) | Shows exactly which test personas flip, using Flagsmith's real rules |
| 3. Gate audit | **LLM** (one Gemini call, structured JSON output) | Finding a code path that reaches new code without a flag check means reading code for meaning. No simple pattern search does that well |
| Citation verification | Deterministic | Every finding must cite a file and line that exist and contain the quoted snippet. Anything else is dropped, so made-up findings never reach the human |
| 4. Decision | **Human** | The person who'll own the outcome decides |
| Execute / snapshot / rollback | Deterministic | Writes must be exact, verifiable and reversible |

The prompt and output schema are in [src/audit-prompt.ts](src/audit-prompt.ts), and the verifier is
[src/verify.ts](src/verify.ts).

## Safety rules (fail closed)

- **Nothing is written without an explicit choice.** Anything other than 1, 2 or 3 writes nothing.
- **"Promote fully" requires typing the flag name** when there are verified findings, or when the gate audit couldn't run. Unchecked code is never easier to promote than checked code.
- **Gemini or network failure:** retried 3 times (10s, 20s, 40s). Then a loud `Gate audit could not run` banner, and the recommendation becomes Block.
- **Every write is read back.** If the read-back differs from the target: `!!! MISMATCH !!!` and an immediate rollback offer. A write that throws is logged as `error`, with a warning that **the state is unknown**. Success is never reported for an unverified write.
- **Idempotent:** if Production already serves the target, nothing is written, no snapshot is taken, and no rollback command is printed.
- **Recorded:** snapshots are never overwritten, and the audit log is append-only. A rollback snapshots the current state first, so it can itself be undone.

## Gate audit evaluation (kill check)

`npm run eval:audit` runs the real audit against `demo-shop/`, once on the clean flag `search_v2` and
then 3 times on `checkout_v2`, and compares the results with
[test/expected-findings.json](test/expected-findings.json). `demo-shop` has two seeded bugs: an ungated
refund route and a fallback default of `true`. Neither is labelled in the code.

PASS means three things:
- Both seeded bugs are caught in every `checkout_v2` run.
- `search_v2` gets zero findings.
- The verifier rejects zero citations.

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

Earlier attempts on `gemini-4-hydrogen` never completed a full eval, because of free-tier 429/503 errors
and network failures. The audit calls that did complete (4 `checkout_v2`, 1 `search_v2`) all passed.
That's why the eval separates **FAIL** (the audit got it wrong) from **INCOMPLETE** (Gemini or the network
failed after 3 retries).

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

## Production notes

These are hackathon shortcuts, each with what a production version would do instead.

**The gate audit reads a folder, not a diff.** `--code <path>` audits *every* code path that can reach
the new behaviour, because the ungated caller usually isn't in the diff: the PR adds `checkout/v2.ts` and
gates the checkout route, while the refund route that also imports it was written months ago.
- *Shortcut:* all of `--code` goes to the LLM in one call. That works for a small app.
- *Production:* first narrow the files with a deterministic search: files that mention the flag name,
  plus files that import the gated module (and their importers). Send only those. That makes the prompt
  smaller and cheaper, and the file selection auditable.

**Concurrent edits between the snapshot and the write.**
- *Shortcut:* FlagGate reads Production, snapshots it, then writes. If someone edits the same flag in the
  dashboard in between, FlagGate overwrites their change, and the snapshot doesn't contain it either.
- *Production:* compare-and-swap. Write only if the flag still matches the snapshot; with Feature
  Versioning v2, that means checking that the live version is still the one snapshotted, and aborting if
  it moved. Not built.

**"If fully promoted" is evaluated in Staging.**
- *Shortcut:* the pre-decision matrix evaluates the personas against Staging. That's exact for on/off
  and trait rules. But Flagsmith hashes % split buckets per environment (composite-key hashing is on), so
  a % rule could bucket a persona differently in Production. Canary membership is therefore never
  predicted: it's only shown after the write, against real Production.
- *Production:* evaluate Production's environment document with the proposed flag state patched in.

## Known limitations

- **The test matrix uses 26 fixed test personas, not real users.** It shows which *kinds* of user flip, not how many real users are affected.
- **A clean audit doesn't mean safe code.** The verifier stops made-up citations, but it can't catch a bug the LLM misses. Tested on `demo-shop` (TypeScript) only. The audit reads `.ts/.tsx/.js/.jsx/.mjs/.cjs` files.
- **Uses Flagsmith's experimental `__future__` flag endpoint,** which "may change without notice". It was chosen because it returns and replaces the whole flag state, and works with Feature Versioning v2. Flagsmith blocks it when change requests are enabled.
- **The canary is fixed at 10%,** through one reused segment. Reads only the first page of features and segments (up to 100).
- **The Gemini free tier is unreliable:** 429/503/504 errors, daily caps, and no free quota at all for the strongest models on our key. Hence the retries and the fail-closed rule.
- **Single-user CLI:** no auth, multi-user or RBAC. The decision prompt also accepts piped input (that's how it was tested), so it can't prove a human typed the answer.
- **`demo-shop` is never run.** It's input for the audit, so it has no installed dependencies and is excluded from type-checking.

## Project layout

```text
src/cli.ts            flaggate check / rollback: the 4 steps and the decision
src/flagsmith.ts      Management API client (reads, flag-state PUT, canary segment)
src/matrix.ts         26 test personas, SDK local evaluation
src/audit.ts          the one Gemini call (retries, timeouts)
src/audit-prompt.ts   prompt + JSON schema
src/verify.ts         citation verifier
src/diff.ts           Staging vs Production diff
src/promote.ts        target state, idempotent write, read-back check
src/store.ts          snapshots + append-only audit log
demo-shop/            sample app: checkout_v2 (2 seeded bugs), search_v2 (clean)
scripts/              smoke test, gate-audit eval
test/                 unit tests + the answer key for the seeded bugs
```
