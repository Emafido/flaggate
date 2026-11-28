# FlagGate demo video: voiceover and shot list

For developer judges, Toggle Wars Track 02. About 2:15 of voiceover (about 285 words). The commands
are in [DEMO.md](DEMO.md).

| Time | On screen | Voiceover |
|---|---|---|
| 0:00–0:12 | GitHub's incident summary page; highlight the quote "the gating was incomplete" | On April 23rd, GitHub shipped a new merge-queue code path that was meant to sit behind a feature flag. In their words, "the gating was incomplete." |
| 0:12–0:22 | Same page, zoom to "2,092 pull requests", then to "identified through customer reports" | 2,092 pull requests got incorrect merges, and it was found through customer reports, not monitoring. |
| 0:22–0:30 | Title card: **FlagGate** with the one-line pitch | FlagGate checks a flag promotion against live Flagsmith state and the actual code, before users see it. |
| 0:30–0:40 | Terminal: `npm run flaggate -- check checkout_v2`. Section 1: Staging ON, Production OFF | Here's a flag about to be promoted. FlagGate reads it live from Flagsmith: on in Staging, off in Production. |
| 0:40–0:50 | Section 2; highlight "0 of 26 test personas" and "all 26" | Then it runs 26 test personas through Flagsmith's own evaluation. Promote fully, and all 26 switch to the new checkout. |
| 0:50–1:05 | Section 3; highlight `[high] src/routes/refund.ts:9`, then `[medium] src/flags.ts:12` | Now the code. The gate audit finds refund.ts, line 9, calling the new pricing with no flag check, so customers can be refunded more than they paid. And flags.ts, line 12: if Flagsmith is unreachable, the flag fails open. |
| 1:05–1:12 | Split screen: the finding beside the real file open at line 9 in the editor | Every citation is checked against the real file. If the line doesn't contain the quoted code, the finding is dropped. |
| 1:12–1:22 | Type `1`, then the "Type the flag name" prompt and a wrong name, then "Cancelled". Re-run, type `3`: "Blocked. Nothing written to Production." | Promote fully? With findings, it demands the flag name. I'll block instead. Nothing is written. |
| 1:22–1:35 | `check search_v2`: "No verified findings. Recommendation: canary first." Type `2`: "applied, verified by read-back", then "2 of 26 test personas" | The clean flag has no findings, so it goes to a 10% canary. Re-evaluated against real Production, 2 of 26 test personas now get the new behaviour. |
| 1:35–1:42 | Flagsmith dashboard: `search_v2` in Production, segment override `flaggate-canary-10` | And in the Flagsmith dashboard, there's the canary: a percentage-split segment override. |
| 1:42–1:52 | Terminal: `npm run flaggate -- rollback <snapshot-id>`, "verified by read-back". Then `Get-Content data/audit-log.jsonl` | One command rolls it back, verified by reading Production back against the snapshot. Every decision lands in an append-only audit log. |
| 1:52–2:06 | README "Deterministic vs LLM" table, then the "Gate audit could not run" banner | Everything that touches Production is deterministic. The LLM is used only where reading code is needed, and a human approves every change. If the audit can't run, FlagGate treats the code as unchecked and makes you confirm explicitly. |
| 2:06–2:11 | Back to the `checkout_v2` "Blocked" line | It targets exactly the class of bug that hit GitHub, and it usually runs in under a minute. |
| 2:11–2:15 | End card: FlagGate, repo URL, "Toggle Wars · Track 02" | FlagGate. Off should mean off. |

## Recording notes

- **"Verified" is said, not "byte-for-byte".** The `rollback` command checks the read-back with a
  comparison that ignores ordering, not raw bytes. The byte-for-byte proof in the dry run came from a
  separate check. To say "byte-for-byte", show that check on screen during 1:42–1:52.
- **"Usually runs in under a minute"** refers to one `check`. In the dry run each check took 14 to 45 seconds,
  Gemini included. If Gemini needs retries (10s, 20s, 40s), one check can go over a minute.
- **Timing:**
  - Take the dashboard shot (1:35) *before* the rollback, while the canary is live.
  - Gemini took 5 to 30 seconds per call in the dry run. Record the terminal steps and cut the waits.
  - Keep the rollback snapshot ID ready to paste. It's printed at the end of the canary run.
- **The 1:52 banner shot:** run `check checkout_v2` off camera with an invalid `GEMINI_MODEL` set for
  that command only. Production stays untouched.
- **Wording:**
  - "Before users see it" (0:22) is from the pitch. Everywhere else the script says "test personas",
    never "users".
  - The script gives no repository count.
- **Colour:** the red and yellow severity tags only appear in a real terminal. Check them before the
  final take.
