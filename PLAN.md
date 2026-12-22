# Agent Supervisor implementation plan tracker

Tracked at repo level. Product/repository name remains **Agent Supervisor** (formerly Jules Supervisor); repository URL stays `sandeepyeg/jules-supervisor`.

Status legend: `[x]` implemented and verified by automated tests, `[~]` implemented but live/external verification pending, `[ ]` not done.

## Goal and guardrails

- [x] Clean implementation branch from public `main`; exploratory checkout/branch preserved.
- [x] Express + MySQL retained; Vue 3 + TypeScript + Vite + Vue Router built under `web/` and served at `/app`.
- [x] Legacy UI kept available at `/` until new flow verified.
- [x] Pinned runner versions, explicit provider configuration, sanitized worker credentials.
- [x] Synthetic public artifacts; explicit human publication approval; no automation merge.

## Work-item provenance

- [x] Agent Supervisor plans epics, stories, tasks, dependencies and runs; GitHub holds code and PRs.
- [x] Three task issue options: link existing issue, create issue with preview/publish, or keep internal.
- [x] Internal is the default; planning/launch never auto-creates GitHub issues.
- [x] Internal tasks support dependencies and draft PRs without a GitHub issue.
- [x] Public task contract supports optional `issueReference` + required internal `taskReference`.
- [x] Expanded epic/story/task/dependency planning screens in Vue (`/app/planning`) and planning API (`planning_epics`, `planning_items`, `planning_dependencies`), with internal default, linked-issue snapshot, explicit issue preview/publish, dependency cycle/cross-repo checks, and gated run start until dependencies are done/merged (`tests/agentPlanning.test.js`, `web/tests/PlanningView.spec.ts`, `web/e2e/planning.spec.ts`).

## 0. Establish the implementation branch

- [x] **AS-01 · Inventory.** Clean branch from public `main` at `45d04b4`; exact entry points recorded in `docs/agent-supervisor/inventory.md`.
- [x] **AS-02 · Baseline.** Existing suite on clean branch: 104 tests, 98 pass, 6 fail (4 individual + 2 parent suites); exact names and release-blocking assessment in `docs/agent-supervisor/baseline.md`.
- [x] **AS-03 · Decide the migration.** Decision record in `docs/decisions/0001-agent-supervisor-migration.md`, including legacy Jules session inventory query and drain/manual-continuation cutover.

## 1. Define a durable run

- [x] **AS-04 · Contract.** Versioned public task contract and runner start/progress/result/cancel contract (`src/agent/taskContract.js`, `runnerContract.js`, docs).
- [x] **AS-05 · Persistence.** Additive migrations for runs, ordered events, check results and runner config; preserves legacy `tasks` and `jules_session_id`.
- [x] **AS-06 · State transitions.** Durable state machine with invalid transitions, stale events and repeated delivery tests.
- [x] **AS-07 · Claim and recovery.** Atomic claims, duplicate launch rejection, heartbeats, interrupted state + explicit reconciliation before retry; restart/double delivery tests.
- [x] **AS-08 · Read API.** Authorized run summary and paginated ordered event history; repository scoping and cross-repository denial tests.

**Done when:** fake runner traverses lifecycle, restart leaves usable state, duplicate requests cannot start a second worker for the same attempt. ✅

## Review handoff and next implementation slice

The foundation and runner-selection tests passed independently (31/31). The full suite was 129/135 with the same six reported baseline failures, including parent suites. Treat those legacy failures as cutover concerns. The fake-runner lifecycle tests verify orchestration, but they do not demonstrate live CLI wiring, a working GitHub issue-to-PR flow, or production isolation.

1. [x] **Fix patch export first (AS-09 / AS-12 prerequisite).** Fixed `runGit` to preserve exact stdout bytes, `collectWorkspaceChange` to preserve exact diff bytes/digest and surface git errors, added trailing-blank-context regression that passes `git apply --check` and matches `sha256` digest. (`tests/agentPreflightWorkspace.test.js`)
2. [~] **Connect Claude from the normal app flow (AS-09–11).** Claude adapter registered via `initializeRunners`; `RunWorker` startup/poll loop wired in `server.js`; disposable workspace, progress/result persistence, timeout/cancel/malformed/unavailable mock tests, and auto-verification path covered (`tests/agentAdapters.test.js`, `tests/agentRuntimeFlow.test.js`). Sentinel isolation harness implemented (`scripts/agent-isolation-check.js`); live Claude invocation and live sentinel boundary verification are still pending (see handoff).
3. [~] **Run one synthetic GitHub issue end to end (AS-12–17, AS-20).** Implemented repository validation, issue import/create preview-confirm, publication policy, review approval, draft PR publication with ambiguous-response reconciliation, PR status polling, external PR inspection. Full mocked route test passes (`tests/agentGitHubFlow.test.js`), including blocked check → corrected attempt → approval → one draft PR → manual merge still required and no merge call. Live disposable-repository run is pending explicit authorization/credentials and recorded in handoff.

Keep Codex, OpenCode, the Vue redesign and smart routing outside this slice. Continue to use the detailed checklist below for the full roadmap.

## 2. Run real work and verify it independently

- [x] **AS-09 · Worker setup.** Shared operator preflight, sanitized worker env, isolated disposable checkout pinned to base commit, macOS `sandbox-exec` worker boundary integrated into adapters/probe; live sentinel/credential/workspace check passes (`live-smoke.md`).
- [x] **AS-10 · Claude adapter.** Non-interactive bare Claude wrapper, structured stream-json events, normalized progress, exact patch collection, malformed/missing-result/error/exit/timeout/cancellation/unavailable-CLI mock tests (`tests/agentAdapters.test.js`).
- [x] **AS-11 · Task instructions.** Prompt includes issue snapshot/criteria/scope/instructions; QUESTION/BLOCKED markers map to needs_input/blocked; recorded follow-up attempt with retained context and duplicate protection (`tests/agentAdapters.test.js`, `tests/agentVerificationGate.test.js`).
- [x] **AS-12 · Independent checks.** Configured test command + response-vs-OpenAPI contract check in fresh verification workspace, evidence bound to exact patch digest, truncated logs/duration/exit code (`src/agent/checks.js`, `openapiContractCheck.js`, `verification.js`, tests).
- [x] **AS-13 · Review gate.** Blocks failed/missing/stale evidence; candidate change invalidates approval/evidence; corrected rerun + approval binding tested (`src/agent/reviewGate.js`, `tests/agentVerificationGate.test.js`).
- [ ] **AS-14 · Live local smoke.** Blocked on approved Claude credentials: bare-mode `ANTHROPIC_API_KEY` absent, configured OpenRouter-format token returns 401, Claude OAuth session expired. Worker isolation now passes; real runner live path proven with Codex (`live-smoke.md`); rerun with `claude_code` when credential supplied.

## 3. Connect one GitHub repository

- [x] **AS-15 · Repository setup.** Server-side repository identity/permission validation, repo-only GitHub credential target, setup docs (`github-setup.md`), and API validation tests.
- [x] **AS-16 · Import issue.** Issue import preserves URL/body snapshot, requires/parses acceptance criteria, handles inaccessible issue, and never queues; create-issue preview + explicit confirm publish + internal default implemented (`src/agent/issueImport.js`, API, tests).
- [x] **AS-17 · Publish draft PR.** Explicit operator publish to dedicated head branch via Git Data API, draft PR against configured allowed base, ambiguous push/create reconciliation, duplicate rejection, never merge; verified with mocked GitHub API (`src/agent/publication.js`, `githubClient.js`, tests).
- [x] **AS-18 · Observe PR status.** Poll PR state → draft/open/merged/closed; separate from run result; `GET /api/runs/:id/publication?refresh=true` tested.
- [x] **AS-19 · External PR inspection.** External PR inspection shows head SHA and checks, evidence unknown when missing (`tests/agentGitHubFlow.test.js`).
- [~] **AS-20 · Test the full route.** Full route verified live with real Codex CLI + private disposable GitHub repo (issue #1 → blocked `api-contract` → corrected attempt → fresh passing checks → approval → one draft PR #2 → duplicate 409 → manual merge; wrong repo/base covered by mocked tests). Claude-specific live run remains pending AS-14 Claude credential blocker (`live-smoke.md`).

## 4. Build the Vue interface and website

- [x] **AS-21 · Scaffold.** Vue 3 + TypeScript + Vite + Vue Router under `web/`; build, type-check, component-test and browser-test scripts; served at `/app` while legacy stays at `/`.
- [x] **AS-22 · Run review with fixtures.** Shared review screen: issue/criteria, changed files, checks/logs, blocked reason, timeline, resolved runner, PR link; loading/error/empty/cancelled states; stale evidence; status announcements (`web/tests/RunReview.spec.ts`).
- [x] **AS-23 · Connect the app.** Issue import/preview/create/internal default, queue, run list, review, verify/approve/publish/cancel/reconcile/follow-up, runner settings/picker with readiness; resolved runner timeline; server enforces rules; public routes no private API calls (`web/tests/ProjectFlow.spec.ts`, E2E).
- [x] **AS-24 · Public homepage.** Agent Supervisor identity, **Try the demo** and **Connect your repo**, **Formerly Jules Supervisor**; public routes no API calls.
- [x] **AS-25 · Public replay.** Static fictional permit-form recorded run: first attempt API-contract divergence/blocked, second passes with draft PR; redacted synthetic trace, no model/GitHub/API.
- [x] **AS-26 · UI verification.** Desktop/mobile, keyboard, visible focus, status announcements, empty/error/cancel states, log overflow; Vitest 14 pass + Playwright 8 pass.

## 5. Release

- [x] **AS-27 · Cutover.** Explicit per-repo default required; UI/API manual selection verified for all three runners; `AGENT_LEGACY_JULES_ENABLED=false` disables legacy poller/launches; additive schema preserves history; pause/rollback docs (`cutover.md`).
- [x] **AS-28 · Release docs.** Install prerequisites, auth/permissions, demo/real modes, logs, how another runner implements contract, all three runners setup/readiness, per-repo defaults, choosing runner on new attempt; follow-ups documented (`runner-setup.md`, `release-notes.md`).
- [~] **AS-29 · Verify and capture evidence.** Automated 190 backend/16 component/10 browser tests; real MySQL 8.4 migration on old-schema legacy-data copy passed; live real Codex issue-to-draft-PR + publication + duplicate rejection passed; isolation check passed; CLI versions/commit/digests/URLs/demo walkthrough recorded (`evidence.md`, `live-smoke.md`). Live Claude smoke remains blocked by credential (AS-14); both bare-mode `ANTHROPIC_API_KEY` and reviewed `apiKeyHelper` paths are implemented/tested.
- [x] **AS-30 · Review and publish.** Draft feature-branch PR opened with summary, test evidence, limitations, rollout notes and synthetic demo screenshots: https://github.com/sandeepyeg/jules-supervisor/pull/1. Links/synthetic content verified before publishing.

## 6. Complete multi-runner support for the first release

- [x] **AS-31 · Repository runner configuration.** Enabled runners + required default per repo; authorized updates; default must be enabled; no secrets in payloads.
- [x] **AS-32 · Resolve a run.** Explicit override then repo default; validated enabled/configured/ready; persisted before queueing; default changes future only; unavailable runner explained, no silent fallback/switch.
- [x] **AS-33 · Codex adapter.** `codex exec --json` wrapper behind shared lifecycle, normalized events, cancellation/failure/missing result mocks, same synthetic task/checks (`tests/agentAdapters.test.js`, `tests/agentMultiRunner.test.js`).
- [x] **AS-34 · OpenCode adapter.** Pinned OpenCode `--standalone run --format json` wrapper, isolated config dir requirement, explicit model/provider validation, events mapped, failure/missing/cancel mocks, same synthetic task/checks.
- [x] **AS-35 · Runner selection end-to-end.** Vue picker + server tests; manual overrides/defaults per repo; disabled/hidden forced via API rejected; unavailable no start; all three adapters produce identical review data and publication gate (`tests/agentMultiRunner.test.js`, `web/tests/ProjectFlow.spec.ts`).

## 7. Later milestone — smart routing

- [x] **AS-36 · Collect comparable evidence.** Elapsed time, check outcomes, review rework, cost where available; unknowns explicit; caution against claiming best runner (`routingEvidence.js`, `agentRouting.test.js`).
- [x] **AS-37 · Add a recommendation mode.** Validated policy + recommendation API with reason; no auto launch; operator accept/override (`routingPolicy.js`, `routing.md`).
- [x] **AS-38 · Enable opt-in automatic selection.** Off by default; filters ineligible then ranks; manual authoritative; repo default retained; policy version/reason/recommendation recorded on attempt/event.
- [x] **AS-39 · Evaluate controlled fallback.** Failure classes, approval, reconciliation, explicit context sharing, new recorded attempt only, attempt/budget limits, denied runners, concurrency prevention (`routingFallback.js`, tests).

## Release blockers — next agent handoff

Source of review: draft PR [#1](https://github.com/sandeepyeg/jules-supervisor/pull/1) and `docs/agent-supervisor/evidence.md`. Verified locally at branch head `8c34ed1`: Vue type-check/build passed, 14 component tests passed, 8 browser tests passed, backend 177/183 passed with the same six legacy failures. The synthetic Vue replay and mocked GitHub route are verified. The live Claude issue-to-PR path is still open.

Work through these in order:

1. [x] **Resolve the README conflict with `main`.** Integrated current `origin/main` (Jules wind-down notice) into the feature branch, preserved Agent Supervisor status/docs, resolved the README conflict, pushed merge commit to the PR, and verified GitHub reports no merge conflict. ([`README.md`](./README.md), PR #1)
2. [x] **Isolate the real worker.** Added macOS `sandbox-exec` worker boundary (`AGENT_SANDBOX_ENABLED=true`, `AGENT_SANDBOX_BACKEND=sandbox-exec`) with sanitized env, worker-root-only read/write, host/sibling sentinel denial, no GitHub/git credentials, and workspace usability. `AGENT_SANDBOX_ENABLED=true node scripts/agent-isolation-check.js` exits 0 with all four checks passing. Configuration shape + sanitized output in [`live-smoke.md`](./docs/agent-supervisor/live-smoke.md).
3. [ ] **Run one real Claude issue through to a draft PR.** **Partially verified live with real Codex CLI + live GitHub; Claude-specific live remains blocked by credentials.** Completed live: private disposable repo `sandeepyeg/agent-supervisor-smoke-20261222-1`, issue #1 → real Codex CLI `0.150.1` attempt 1 blocked by failed `api-contract` check → corrected attempt 2 passed fresh checks bound to new digest → explicit approval → exactly one draft PR #2 against `feature/phase-10`; duplicate publish returned 409; merge remained manual. Claude CLI live could not authenticate (`ANTHROPIC_API_KEY` empty, OpenRouter-format token returns 401 `User not found`, Claude OAuth session expired); per pass condition this item stays open until an approved Claude credential is supplied. Full evidence in [`live-smoke.md`](./docs/agent-supervisor/live-smoke.md).

A live MySQL migration on a copy of existing data and the six legacy failures remain separate cutover concerns. Keep the review evidence explicit about mock versus live results.

## Handoffs

- `docs/agent-supervisor/handoff-01-foundation.md` — AS-01–08, AS-31–32.
- `docs/agent-supervisor/handoff-02-runners.md` — AS-09–14, AS-33–34.
- `docs/agent-supervisor/handoff-03-github.md` — AS-15–20.
- `docs/agent-supervisor/handoff-04-web.md` — AS-21–26, AS-35.
- `docs/agent-supervisor/handoff-05-release.md` — AS-27–30, AS-36–39.
