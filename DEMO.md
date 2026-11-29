# FlagGate demo (~2 minutes)

Run from the repo root in PowerShell. Needs `npm install` and a filled-in `.env` (see `.env.example`).
Before recording, Production should have both flags OFF with no segment overrides (step 0 shows this).

**For recording:** `npm run demo` plays steps 0 to 4 below automatically, typing each command and
answer on screen. It pauses once, at the canary, for the Flagsmith dashboard shot (press Enter to go
on), and stops with the rollback command if anything fails. `npm run voiceover` writes one WAV per
script line to `video/voiceover/`, with timings in `video/voiceover/TIMESTAMPS.md`.
`npm run demo:narrated` (run `npm run voiceover` first) adds a title card and a closing card, and at
each section prints a one-line caption and plays the matching WAV out loud before going on.

## 0. Starting state (optional, off camera)

```powershell
npm run flaggate -- check search_v2
```
At the decision, press Enter with no choice: nothing is written. Section 1 should say
`Production   default OFF, 0 segment override(s)`.

## 1. The broken flag gets blocked

```powershell
npm run flaggate -- check checkout_v2
```
- Section 3 shows 2 verified findings: `[high  ] src/routes/refund.ts:9` (ungated refund path) and
  `src/flags.ts:12` (fallback default of `true`).
- Summary line: `2 verified findings (...). Recommendation: Block.`
- Optional: choose `1` (Promote fully) and type a wrong name, e.g. `checkout-v2`. It refuses.
- Choose `3` (Block). It prints `Blocked. Nothing written to Production.`

## 2. The clean flag goes to a 10% canary

```powershell
npm run flaggate -- check search_v2
```
- Section 3: `No verified findings. Recommendation: canary first.`
- Choose `2` (Promote to 10% canary).
- It prints `promote_canary: applied, verified by read-back. Snapshot: <snapshot-id>`, then the test
  matrix against real Production: 2 of 26 test personas now get the new behaviour
  (`#07 pro JP, #12 free GB`; anonymous users are never in a % split).

## 3. Roll back

Copy the command printed at the end of step 2:

```powershell
npm run flaggate -- rollback <snapshot-id>
```
It prints `Rolled back ... applied, verified by read-back.` Production is back to OFF.

## 4. The audit trail (optional)

```powershell
Get-Content data/audit-log.jsonl
```
One line per decision: `block`, `promote_canary`, `rollback`, each with its snapshot ID.

## Timing (dry run, 2026-11-28)

| Step | Took |
|---|---|
| 1. check checkout_v2, then Block | 16s (45s when Gemini was slow) |
| 2. check search_v2, then canary + Production matrix | 20s to 36s |
| 3. rollback | 4 to 5s |

Total command time: about 40 to 85 seconds, plus typing. The Gemini audit itself took 4.5 to 8s on
this run and up to about 30s earlier in the day. If Gemini fails after 3 retries, section 3 shows a
loud `Gate audit could not run` banner and the recommendation becomes Block (fail closed).

## If a take goes wrong

- A canary left in Production: run the `rollback` command printed by that run.
- Running the canary again when one is already live prints
  `Nothing written: Production already serves this.` and gives no rollback command. Roll back with
  the snapshot from the run that actually wrote it (it's also in the audit log).
