# Verification evidence (AS-29)

Recorded on 2026-12-22 from branch `feature/agent-supervisor-foundation` based on public `main` commit `45d04b4`.

Implemented commits: `d61aa47` (isolated runner execution + verification foundation), `4c6d982` (verified GitHub workflow + operator UI), `ad8ba87` (routing policy storage), `9b114d6` (routing, docs, evidence, plan tracker). Draft PR: https://github.com/sandeepyeg/jules-supervisor/pull/1 (`docs/agent-supervisor/pr-body.md`).

## Automated test evidence

| Suite | Command | Result |
| --- | --- | --- |
| Backend (legacy + Agent Supervisor) | `npm test` | **183 tests · 177 pass · 6 fail** |
| Web type-check | `npm --prefix web run type-check` | **pass** |
| Web build | `npm --prefix web run build` | **pass** |
| Web component tests | `npm --prefix web test` | **4 files · 14 tests · 14 pass** |
| Browser E2E (desktop Chrome + mobile Chrome) | `npm --prefix web run test:e2e` | **8 tests · 8 pass** |

The 6 backend failures are the exact pre-existing baseline failures (4 named tests + 2 parent suites) recorded in `docs/agent-supervisor/baseline.md`; no new backend failures were introduced. They remain legacy cutover concerns.

New backend coverage includes: contract/state validation, durable lifecycle/recovery/cancellation, runner selection/config, preflight/workspace/isolation-check, exact patch export regression, Claude/Codex/OpenCode adapters with mock CLIs, verification/review gate, GitHub issue import/create/publication/status/external PR inspection (mocked GitHub API), additive schema/cutover guards, multi-runner parity, and smart-routing evidence/recommendation/automatic/fallback.

## Migration check

- Schema changes are additive: new tables `agent_runs`, `agent_run_events`, `agent_check_results`, `agent_review_approvals`, `agent_publications`, `repository_runner_configs`, `repository_policies`, `repository_routing_policies`; legacy `epics`, `phases`, `tasks`, `qa_log`, `telegram_pending` and `jules_session_id` are preserved.
- Automated test confirms no `DROP TABLE`, `TRUNCATE`, or `DELETE FROM` in either schema file, legacy Jules rows survive new run creation, and `AGENT_LEGACY_JULES_ENABLED=false` freezes legacy launches without modifying queued tasks.
- A live MySQL migration on a copy of production data was **not run** in this environment because no MySQL server/data copy was provided; schema smoke was verified in mock DB mode and by static migration checks.

## Live CLI inventory and smoke blockers

Installed CLIs in this environment:

| Runner | Installed version | Status |
| --- | --- | --- |
| Claude Code | `2.1.295 (Claude Code)` | Installed; live smoke not run |
| Codex | `codex-cli 0.150.1` | Installed; mock adapter + multi-runner parity verified |
| OpenCode | `opencode v2.5.1` | Installed; mock adapter + multi-runner parity verified |
| GitHub CLI | `gh` authenticated as `sandeepyeg` via keyring | Live disposable repo not used |

### Runtime isolation check (executed)

`node scripts/agent-isolation-check.js` produced `ok: false`:

- worker probe could read the harmless host sentinel and sibling-repo sentinel;
- git/GitHub credentials were accessible to the same user account (`gh auth` keyring/credential helper);
- exit code 1 with guidance to use a dedicated worker account or container.

Per the updated plan, live Claude execution against private code is blocked until this passes in a dedicated isolated worker account/container.

### Live Claude smoke (AS-14)

Not run. Blockers recorded: runtime sentinel isolation failed; no reviewed bare-mode Claude model/provider configuration was approved for this environment (`AGENT_CLAUDE_CODE_MODEL` etc. not configured, provider endpoint is a shared OpenRouter-compatible gateway). The normal authenticated launch path, Claude adapter, progress/result capture, and auto-verification were exercised end-to-end with a mock CLI in `tests/agentRuntimeFlow.test.js`.

### Live disposable GitHub repo route (AS-20)

Not run against a live disposable repository. Blocker recorded: no disposable repository was explicitly authorized for live writes in this session. The full route was exercised against a mocked GitHub API in `tests/agentGitHubFlow.test.js`: import issue → first attempt blocked by failing OpenAPI contract check → corrected attempt passes fresh checks → explicit approval → one draft PR published against allowed base `feature/phase-10` → duplicate publish rejected → wrong repo/base rejected → PR status polled to merged while run result stays `review_ready` → no merge call made.

## Demo walkthrough (static, synthetic)

1. Build the web app (`npm run web:build`) and start the server; legacy UI remains at `/`, new Vue app is at `/app/`.
2. Open `/app/` — homepage shows **Agent Supervisor**, **Formerly Jules Supervisor**, **Try the demo**, and **Connect your repo**.
3. Click **Try the demo** (`/app/demo`): the static recorded permit-form replay loads with no model/GitHub/API requests.
4. Attempt 1: tests pass, `api-contract` fails because `permit_type` is not allowed and `contactPreference` is missing; status Blocked; publication blocked.
5. Select Attempt 2: corrected patch passes both checks, review ready, draft PR #17 against `feature/phase-2` shown; merging remains a human action.
6. Operator path (`/app/projects`): sign in with `PORTAL_SECRET`, configure runners/publication bases, prepare an internal task (default) or link/preview-create an issue, choose default/override runner, queue, review checks, approve, publish a draft, inspect external PR evidence.

## Server smoke

Started `server.js` with mock DB on port 3999 and verified:

- `GET /health` → 200 mock mode
- `GET /app/` and `/app/demo` → 200 Vue index (SPA routes)
- `GET /` → 200 legacy dashboard retained
- `GET /api/runs` without portal key → 401

## Pilot metrics

No pilot has been run yet. Review rework and time-to-reviewable-PR are now recorded in run/evidence data and should be measured on representative tasks before claiming improvement.
