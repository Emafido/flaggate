# FlagGate — project context for Claude Code

## What this is
FlagGate is a pre-flight check that runs before a Flagsmith feature flag is promoted to Production.
Entry for **Toggle Wars (WeMakeDevs × Flagsmith), Track 02: AI Agents and Feature Flags**.
Submission deadline: **Sunday Nov 29 2026, 8:00 PM IST (3:30 PM WAT)**. Late entries are rejected.

One-sentence pitch: FlagGate checks a flag promotion against live Flagsmith state and the actual code
before it reaches users, catches incomplete flag gating, and requires a human to approve the rollout.

## The problem (why it exists)
- On April 23 2026, GitHub shipped a new merge-queue code path that was meant to be behind a feature
  flag, but the gating was incomplete. It silently broke 2,092 PRs (GitHub's own sources give 230 and
  658 repos; we cite no repo count) and was found
  through customer support tickets, not monitoring. (Verified; cite GitHub's incident summary and
  availability post in the README.)
- Teams flip flags assuming "off means off." Missing flag checks on secondary code paths, unsafe
  in-code fallback defaults, and Staging/Production drift break that assumption.

## The core loop (this is the whole product; protect it)
1. **Read live Flagsmith** (deterministic): the target flag's state in Staging vs Production
   (enabled, value, segment overrides, % splits).
2. **Test matrix** (deterministic): run a fixed set of user types (anonymous, free plan, EU customer,
   beta tester, etc.) through Flagsmith evaluation and report who flips from old to new behaviour if
   the flag is promoted. This is a TEST MATRIX of user types, NOT a measurement of real user counts.
   Never describe it as "blast radius of N real users".
3. **Gate audit** (the only LLM step): given the code diff/files and the flag name, find
   (a) code paths that reach the new behaviour without checking the flag, and
   (b) unsafe fallback defaults (e.g. defaulting to `true`/on when Flagsmith is unreachable).
   Output must be structured JSON with `file`, `line`, `snippet`, `issue`, `severity`.
4. **Citation verification** (deterministic): for every LLM finding, open the cited file, confirm the
   line exists and contains the claimed snippet. Drop or flag any finding that fails. Hallucinated
   findings must never reach the human.
5. **Human decision**: Promote fully / Promote to 10% canary / Block. Nothing writes to Production
   without an explicit human choice.
6. **Execute + snapshot + rollback**: snapshot the prior Production state, apply the change in
   Flagsmith, record it in an append-only audit log, and offer one-click rollback to the snapshot.
   Writes must be idempotent (same request twice = one change).

## Explicitly OUT of scope (do not build unless the core loop is finished and recorded)
- Duplicate segment-name checks, experiment-lock checks
- Webhooks, GitHub App, CI integration
- Polished UI, auth, multi-user, RBAC
- Automatic code rewriting / auto-fix PRs
- Anything requiring local Docker

## Build order (riskiest first) and kill checks
- **Phase 0 (≤1h): setup.** Flagsmith Cloud Free project with Staging + Production environments.
  Sample app in `demo-shop/` with flag `checkout_v2` and two SEEDED bugs: (1) a refund route that
  calls the new checkout logic without checking the flag, (2) an SDK fallback default of `true`.
  Plus one CLEAN flag (e.g. `search_v2`) that is gated correctly, for the happy-path demo.
- **Phase 1 (≤2h): gate auditor + citation verifier.** Must reliably catch both seeded bugs and
  produce zero unverifiable citations across 3 consecutive runs.
  **KILL CHECK:** if this isn't reliable by the end of Phase 1, stop and discuss switching to Track 04
  (packaging the deterministic parts as an Agent Skill). Do not push on silently.
- **Phase 2 (≤2h): deterministic Flagsmith reads** — Staging vs Production diff + test matrix.
- **Phase 3 (≤2h): human gate + execute + snapshot + rollback + audit log.** CLI first; a minimal
  web approval screen only if time allows.
- **Phase 4: README + ~2-minute demo video.**

## Tech decisions (current; challenge them if a requirement says otherwise)
- **TypeScript on Node 24** — owner's strongest stack; Flagsmith has an official Node SDK.
  Node runs `.ts` directly (type stripping), so no build step: `node --env-file=.env file.ts`,
  tests with `node --test`, type-check with `tsc --noEmit`. Imports use `.ts` extensions; no enums.
  (Bun was tried first and hangs on this machine, even on `bun --version`.)
- **Start as a CLI** (`flaggate check checkout_v2 --from staging --to production`). A web console is
  optional and comes last. A CLI is faster to build, easier to demo reliably, and keeps the core loop
  honest.
- **Flagsmith access:** Management API for reading state and writing changes; the official Node SDK
  (local evaluation where possible) for the test matrix. The Flagsmith CLI is useful for manual
  verification during development and in the demo.
  **Verify every endpoint, field name and SDK method against current Flagsmith docs before using it.**
  Some details came from an AI research doc and may be wrong. The free plan has a 50,000
  requests/month limit, so avoid polling and prefer local evaluation.
- **LLM:** a single structured-output call (JSON schema / tool call). Provider configurable via env.
  Low temperature. The prompt and schema live in their own file so they're easy to explain.
- **Storage:** a local JSON or SQLite file for snapshots and the audit log. No database server.
- **Secrets:** `.env` only, never committed. `.env.example` lists the required keys.

## Environment
- Windows laptop, 8 GB RAM, PowerShell. Commands and scripts must work on Windows.
- No Docker.

## How to work with the owner (important)
The owner wants to deeply understand everything he builds. He will have to explain every decision
to judges and in interviews.
- **Before writing code for each phase**, explain the plan in a few sentences: what you'll build,
  why, and the key tradeoff. Wait for a go-ahead on anything non-obvious.
- Keep modules small and readable. No clever abstractions he can't explain.
- When something breaks, walk through it: expected vs actual, reproduce, which layer fails,
  hypotheses, test, root cause, fix. Don't just silently patch.
- Point out when a shortcut is being taken for the hackathon, and what the production version would
  do instead (good interview material).
- Flag any claim about Flagsmith behaviour you haven't verified.

## Judging criteria to keep in mind
Use of Flagsmith (it must do real work, not decoration), Impact (would a team actually use this),
Creativity, Demo video. Track 02 judges specifically want real time saved, a human approving changes,
and clear output.

## Submission checklist
- [ ] Public GitHub repo
- [ ] README: problem (GitHub incident), what FlagGate does, setup steps, how Flagsmith is used,
      architecture diagram, what's deterministic vs what's LLM and why
- [ ] ~2-minute demo video: broken PR gets blocked → clean flag promoted to 10% canary → rollback
- [ ] Submitted to Track 02 only