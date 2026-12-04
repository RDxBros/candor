# Local daily-content dry run

Run from the repository root with a Gemini key in `.env.local` or `GEMINI_API_KEY` in the shell:

```powershell
$out = Join-Path $env:TEMP ('candor-day3-' + [guid]::NewGuid().ToString('N'))
node content-pipeline/run.mjs --dry-run --day day3 --out $out
```

The command writes a new `$out/stories/day3/` and `$out/day3-report.md`. It refuses to overwrite an existing run or write into the app's `stories/` tree. It does not call Supabase, set `current_day`, deploy, push, or open a PR. It fetches RSS/Atom **title and description only**; it does not request article pages. A feed item without a recent date or usable description is ineligible. Feed descriptions can be truncated and the resulting summaries require editorial review. Newly generated output remains `reviewed_by_human: false`; news inputs have `game_eligible: false`.

The pipeline defaults to `gemini-3.1-flash-lite` for this small local run because the repository's normal `gemini-3.8-flash` endpoint returned HTTP 503 during verification. Set `GEMINI_MODEL` in the shell to override it; the existing `generate.js` is invoked unchanged with that supported setting. The report includes provider-reported token use for the clustering call and an approximate generation estimate. Never commit `.env.local` or paste the key into a command line.

`outlets.json` contains the ratings supplied for this trial; backups are fetched **only** when a primary news feed of the same lean fails or returns no usable recent items. The RSS check on Dec 3, 2026 found all primary feed URLs responding with HTTP 200. MLB.com's feed supplied no description text, so it had zero eligible items. Backup checks: Politico, Axios, Christian Science Monitor, Daily Caller, and The Federalist returned usable items; CNN failed to connect and Reuters returned HTTP 401. No backup was substituted in the live trial because no primary news feed failed. Feed status can change, and a successful RSS response does not establish reuse rights.

Run `node --test content-pipeline/pipeline.test.mjs` for fixture-only tests that make no network or Gemini calls.
