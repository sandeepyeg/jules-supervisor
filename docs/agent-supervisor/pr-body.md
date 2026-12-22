# Agent Supervisor — foundation, runners, verification, GitHub flow, Vue app and routing

## Summary

Completed the Agent Supervisor implementation plan (AS-01–39) on `feature/agent-supervisor-foundation`, preserving the legacy Jules workflow and dashboard at `/` while adding the new flow under `/app` and additive APIs.

### Included

- **Foundation (AS-01–08):** clean branch inventory, baseline record, migration ADR, versioned provider-agnostic task contract, runner contract, additive MySQL schema, durable state machine, atomic claim/heartbeat/reconciliation, scoped read APIs.
- **Expanded planning screens:** `/app/planning` epic/story/task/dependency planning UI + API, internal default, linked-issue snapshot, explicit create-issue preview/publish, dependency cycle/cross-repo checks, and gated run start until dependencies are done/merged.
- **Workers & verification (AS-09–14):** shared preflight, sanitized worker env, disposable checkout pinned to base commit, sentinel isolation check, exact-byte patch export, Claude/Codex/OpenCode adapters, task instructions and follow-up attempts, independent tests + OpenAPI response contract check, review gate with candidate-bound evidence and approval invalidation.
- **GitHub (AS-15–20):** single-repo identity/permission validation, issue import with snapshot/criteria, issue create preview + explicit confirm, publication allowed bases, explicit approval + draft PR publication via Git Data API, ambiguous-response reconciliation, duplicate rejection, never merge, PR status polling, external PR inspection with unknown evidence.
- **Vue app & website (AS-21–26):** Vue 3 + TypeScript + Vite + Vue Router under `web/`; shared review screen, static recorded synthetic permit-form replay (blocked first attempt → passing corrected attempt + draft PR), homepage/connect pages, authenticated operator workspace with issue prep, runner settings/picker, review actions, external PR inspection; component + desktop/mobile browser tests.
- **Release / cutover (AS-27–30):** legacy poller/launch freeze flag, docs for setup/cutover/rollback/logs/demo modes, evidence record, PR body and screenshots.
- **Multi-runner (AS-31–35):** per-repo enabled/default runner settings, resolved selection persisted before queueing, manual override/default rules, no silent fallback, all three adapters producing identical review data and gate.
- **Smart routing later milestone (AS-36–39):** evidence collection with explicit unknowns, validated opt-in policy + recommendation API, automatic selection (off by default, manual authoritative), controlled fallback with approval/reason allowlist/denied runners/attempt+budget limits/context sharing/no concurrent duplicates.

## Test evidence

- `npm test` — **190 tests, 184 pass, 6 fail** (same 6 pre-existing baseline failures: 4 named tests + 2 parent suites; exact names in `docs/agent-supervisor/baseline.md`). No new failures.
- `npm --prefix web run type-check` — pass
- `npm --prefix web run build` — pass
- `npm --prefix web test` — **5 files · 16/16 pass** (includes planning board UI)
- `npm --prefix web run test:e2e` — **10/10 pass** (desktop + mobile Chrome; includes planning screen)
- Server smoke on port 3999 with mock DB: `/health` 200, `/app/` and `/app/demo` 200 Vue index, `/` 200 legacy dashboard retained, `/api/runs` without portal key 401.
- **Live isolation pass:** `AGENT_SANDBOX_ENABLED=true node scripts/agent-isolation-check.js` → exit 0 (host/sibling sentinels unreadable, no git/GitHub write credentials, workspace usable).
- **Live MySQL 8.4 migration on old-schema legacy-data copy:** passed; legacy task `jules_session_id`/PR preserved; all additive tables created; real MySQL run lifecycle smoke passed.
- **Live real-runner issue→draft-PR route (real Codex CLI + private disposable GitHub repo):** issue #1 → attempt 1 blocked by failed `api-contract` check → corrected attempt 2 passed fresh checks → explicit approval → one draft PR #2 against `feature/phase-10`; duplicate publish rejected 409; manual merge required.

Full evidence: [`evidence.md`](./evidence.md) and [`live-smoke.md`](./live-smoke.md). Live smoke URLs: [issue #1](https://github.com/sandeepyeg/agent-supervisor-smoke-20261222-1/issues/1), [draft PR #2](https://github.com/sandeepyeg/agent-supervisor-smoke-20261222-1/pull/2).

## Remaining limitations / blockers (documented)

- **Live Claude smoke (AS-14) is still blocked by credentials:** bare-mode `ANTHROPIC_API_KEY` is empty, the configured OpenRouter-format token returns 401 `User not found`, and the Claude OAuth session is expired. The live route above was proven with real Codex CLI; rerun with `claude_code` once an approved bare-mode Claude credential (`ANTHROPIC_API_KEY` / reviewed `apiKeyHelper`) is supplied.
- Linux deployments should use a dedicated worker account/container or equivalent sandbox; the implemented runtime boundary is macOS `sandbox-exec` (`AGENT_SANDBOX_ENABLED=true`).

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
