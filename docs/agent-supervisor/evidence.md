# Verification evidence (AS-29)

Recorded on 2026-12-22 from branch `feature/agent-supervisor-foundation` based on public `main` commit `45d04b4`.

Implemented commits: `d61aa47` (isolated runner execution + verification foundation), `4c6d982` (verified GitHub workflow + operator UI), `ad8ba87` (routing policy storage), `9b114d6` (routing, docs, evidence, plan tracker). Draft PR: https://github.com/sandeepyeg/jules-supervisor/pull/1 (`docs/agent-supervisor/pr-body.md`).

## Automated test evidence

| Suite | Command | Result |
| --- | --- | --- |
| Backend (legacy + Agent Supervisor) | `npm test` | **189 tests · 183 pass · 6 fail** |
| Web type-check | `npm --prefix web run type-check` | **pass** |
| Web build | `npm --prefix web run build` | **pass** |
| Web component tests | `npm --prefix web test` | **5 files · 16 tests · 16 pass** |
| Browser E2E (desktop Chrome + mobile Chrome) | `npm --prefix web run test:e2e` | **10 tests · 10 pass** |

The 6 backend failures are the exact pre-existing baseline failures (4 named tests + 2 parent suites) recorded in `docs/agent-supervisor/baseline.md`; no new backend failures were introduced. They remain legacy cutover concerns.

New backend coverage includes: contract/state validation, durable lifecycle/recovery/cancellation, runner selection/config, preflight/workspace/sandbox isolation-check, exact patch export regression, Claude/Codex/OpenCode adapters with mock CLIs, verification/review gate, GitHub issue import/create/publication/status/external PR inspection (mocked GitHub API), additive schema/cutover guards, multi-runner parity, smart-routing evidence/recommendation/automatic/fallback, and expanded epic/story/task/dependency planning API (`tests/agentPlanning.test.js`).

New web coverage includes the planning board UI (epic/story/task creation, internal default issue option, linked snapshot fetch, explicit create-issue preview/publish, dependencies blocking run start until done) in Vitest (`PlanningView.spec.ts`) and desktop/mobile Chrome E2E (`planning.spec.ts`).

## Migration check

- Schema changes are additive: new tables `agent_runs`, `agent_run_events`, `agent_check_results`, `agent_review_approvals`, `agent_publications`, `repository_runner_configs`, `repository_policies`, `repository_routing_policies`, `planning_epics`, `planning_items`, `planning_dependencies`; legacy `epics`, `phases`, `tasks`, `qa_log`, `telegram_pending` and `jules_session_id` are preserved.
- Automated test confirms no `DROP TABLE`, `TRUNCATE`, or `DELETE FROM` in either schema file, legacy Jules rows survive new run creation, and `AGENT_LEGACY_JULES_ENABLED=false` freezes legacy launches without modifying queued tasks.
- **Live MySQL 8.4 migration on a copy of old baseline data passed** (Docker disposable database): legacy task/jules_session_id/PR/Q&A/Telegram rows preserved; all additive tables created; real MySQL lifecycle smoke reached `review_ready` + approval + candidate invalidation + publication update. Details in [`live-smoke.md`](./live-smoke.md).

## Live CLI inventory and smoke blockers

Installed CLIs in this environment:

| Runner | Installed version | Status |
| --- | --- | --- |
| Claude Code | `2.1.295 (Claude Code)` | Installed; live smoke blocked by missing/expired credential; mock adapter + normal launch path verified |
| Codex | `codex-cli 0.150.1` | Installed; **live issue-to-draft-PR smoke passed**; mock adapter + multi-runner parity verified |
| OpenCode | `opencode v2.5.1` | Installed; mock adapter + multi-runner parity verified |
| GitHub CLI | `gh` authenticated as `sandeepyeg` via keyring | Private disposable repo used for live smoke |

### Runtime isolation check (executed) — PASS with OS sandbox

`AGENT_SANDBOX_ENABLED=true node scripts/agent-isolation-check.js` exits 0: host sentinel and sibling-repo sentinel reads denied, GitHub/git write credentials inaccessible, intended workspace usable. Configuration shape and sanitized output are in [`live-smoke.md`](./live-smoke.md). Without the sandbox profile enabled the probe still fails as expected (the earlier review finding remains the default-safe behavior).

### Live runner issue-to-draft-PR workflow — PASS with real Codex CLI and live GitHub

Because no valid Claude credential was available (see below), the live issue-to-draft-PR route was run end-to-end with the real **Codex CLI `0.150.1`** and a private disposable GitHub repository:

- Issue: https://github.com/sandeepyeg/agent-supervisor-smoke-20261222-1/issues/1
- Attempt 1 (run #3): real Codex patch, `tests` passed, `api-contract` failed (missing `contactPreference` in response fixture) → run **blocked**, publication prevented.
- Attempt 2 (run #24): corrected patch, fresh passing checks bound to new digest → **review_ready** → explicit approval by `live-reviewer` → one **draft PR** published: https://github.com/sandeepyeg/agent-supervisor-smoke-20261222-1/pull/2 (base `feature/phase-10`, no merge call).
- Duplicate publish returned `409 PUBLICATION_ALREADY_EXISTS`; PR status poll stayed separate from run result; manual merge still required.

Full details, digests and URLs: [`live-smoke.md`](./live-smoke.md).

### Live Claude smoke (AS-14)

Still blocked by credentials: `ANTHROPIC_API_KEY` is empty, the configured OpenRouter-format `ANTHROPIC_AUTH_TOKEN` returns 401 `User not found`, and the Claude OAuth session is expired. The Claude adapter and normal authenticated launch path/verification are covered with mock CLI tests (`tests/agentAdapters.test.js`, `tests/agentRuntimeFlow.test.js`). Rerun the live smoke with `claude_code` once an approved bare-mode credential (`ANTHROPIC_API_KEY` / reviewed `apiKeyHelper`) is supplied.

### Live disposable GitHub repo route (AS-20)

Executed live with real Codex CLI + GitHub API as above; Claude-specific run remains open per AS-14 credential blocker. Wrong repo/base and duplicate publish rejection are covered in both mocked tests and the live smoke (duplicate publish 409).

## Demo walkthrough (static, synthetic)

1. Build the web app (`npm run web:build`) and start the server; legacy UI remains at `/`, new Vue app is at `/app/`.
2. Open `/app/` — homepage shows **Agent Supervisor**, **Formerly Jules Supervisor**, **Try the demo**, and **Connect your repo**.
3. Click **Try the demo** (`/app/demo`): the static recorded permit-form replay loads with no model/GitHub/API requests.
4. Attempt 1: tests pass, `api-contract` fails because `permit_type` is not allowed and `contactPreference` is missing; status Blocked; publication blocked.
5. Select Attempt 2: corrected patch passes both checks, review ready, draft PR #17 against `feature/phase-2` shown; merging remains a human action.
6. Operator path (`/app/projects`): sign in with `PORTAL_SECRET`, configure runners/publication bases, prepare an internal task (default) or link/preview-create an issue, choose default/override runner, queue, review checks, approve, publish a draft, inspect external PR evidence.
7. Planning path (`/app/planning`): create an epic, add stories/tasks with internal (default), linked-issue, or explicitly created issue options, set dependencies, and start a run only after its dependencies are done/merged; the started run links into the shared run review screen.

## Server smoke

Started `server.js` with mock DB on port 3999 and verified:

- `GET /health` → 200 mock mode
- `GET /app/` and `/app/demo` → 200 Vue index (SPA routes)
- `GET /` → 200 legacy dashboard retained
- `GET /api/runs` without portal key → 401

## Pilot metrics

No pilot has been run yet. Review rework and time-to-reviewable-PR are now recorded in run/evidence data and should be measured on representative tasks before claiming improvement.
