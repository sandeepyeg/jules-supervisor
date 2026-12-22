# Agent Supervisor — foundation, runners, verification, GitHub flow, Vue app and routing

## Summary

Completed the Agent Supervisor implementation plan (AS-01–39) on `feature/agent-supervisor-foundation`, preserving the legacy Jules workflow and dashboard at `/` while adding the new flow under `/app` and additive APIs.

### Included

- **Foundation (AS-01–08):** clean branch inventory, baseline record, migration ADR, versioned provider-agnostic task contract, runner contract, additive MySQL schema, durable state machine, atomic claim/heartbeat/reconciliation, scoped read APIs.
- **Workers & verification (AS-09–14):** shared preflight, sanitized worker env, disposable checkout pinned to base commit, sentinel isolation check, exact-byte patch export, Claude/Codex/OpenCode adapters, task instructions and follow-up attempts, independent tests + OpenAPI response contract check, review gate with candidate-bound evidence and approval invalidation.
- **GitHub (AS-15–20):** single-repo identity/permission validation, issue import with snapshot/criteria, issue create preview + explicit confirm, publication allowed bases, explicit approval + draft PR publication via Git Data API, ambiguous-response reconciliation, duplicate rejection, never merge, PR status polling, external PR inspection with unknown evidence.
- **Vue app & website (AS-21–26):** Vue 3 + TypeScript + Vite + Vue Router under `web/`; shared review screen, static recorded synthetic permit-form replay (blocked first attempt → passing corrected attempt + draft PR), homepage/connect pages, authenticated operator workspace with issue prep, runner settings/picker, review actions, external PR inspection; component + desktop/mobile browser tests.
- **Release / cutover (AS-27–30):** legacy poller/launch freeze flag, docs for setup/cutover/rollback/logs/demo modes, evidence record, PR body and screenshots.
- **Multi-runner (AS-31–35):** per-repo enabled/default runner settings, resolved selection persisted before queueing, manual override/default rules, no silent fallback, all three adapters producing identical review data and gate.
- **Smart routing later milestone (AS-36–39):** evidence collection with explicit unknowns, validated opt-in policy + recommendation API, automatic selection (off by default, manual authoritative), controlled fallback with approval/reason allowlist/denied runners/attempt+budget limits/context sharing/no concurrent duplicates.

## Test evidence

- `npm test` — **183 tests, 177 pass, 6 fail** (same 6 pre-existing baseline failures: 4 named tests + 2 parent suites; exact names in `docs/agent-supervisor/baseline.md`). No new failures.
- `npm --prefix web run type-check` — pass
- `npm --prefix web run build` — pass
- `npm --prefix web test` — **14/14 pass**
- `npm --prefix web run test:e2e` — **8/8 pass** (desktop + mobile Chrome)
- Server smoke on port 3999 with mock DB: `/health` 200, `/app/` and `/app/demo` 200 Vue index, `/` 200 legacy dashboard retained, `/api/runs` without portal key 401.

Full evidence: [`evidence.md`](./evidence.md).

## Remaining limitations / blockers (documented)

- Runtime sentinel/credential isolation check fails on an ordinary developer account with keychain `gh` auth (`agent-isolation-check.js` exit 1). Use a dedicated worker account/container before running private code.
- Live Claude smoke (AS-14) was not run: sentinel isolation failed and no approved bare-mode Claude model/provider configuration was set. Normal launch path + adapter + auto-verification were verified with a mock CLI.
- Live disposable GitHub repo route (AS-20) was not run: no disposable repo was explicitly authorized for live writes. Full route verified against a mocked GitHub API.
- Live MySQL migration on a copy of old production data was not run (no server/data copy provided); additive schema/cutover tests pass.

## Rollout notes

- Keep `AGENT_WORKER_ENABLED=false` until per-repo runner settings, publication allowed bases, check profile and GitHub validation are configured.
- Set `AGENT_LEGACY_JULES_ENABLED=false` at cutover to freeze legacy pollers/launches and prevent duplicate work; historical tables/Jules IDs remain readable.
- New Vue app is at `/app`; legacy dashboard stays at `/`. Merge remains manual on GitHub; publication never calls merge.
- Rollback: disable new worker, revert app version (schema is additive), re-enable legacy poller only when no new worker owns the same tasks. See `cutover.md`.

## Synthetic public demo screenshots

- [Homepage](./screenshots/homepage.png)
- [Demo — blocked first attempt](./screenshots/demo-blocked.png)
- [Demo — passing corrected attempt](./screenshots/demo-passing.png)
- [Demo — mobile](./screenshots/demo-mobile.png)

All demo content is synthetic and requires no model key, GitHub access or private API.
