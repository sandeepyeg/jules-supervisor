# Stabilization results (GoA readiness, M0–M3)

Date: 2026-12-22
Base inspection commit: `317c667` (`main`)
Implementation branch: `codex/goa-readiness-plan`
Scope: M0–M3 stabilization from `GOA_READINESS_PLAN.md`; M4–M7 remain deferred as specified by the plan.

## Environment

- OS: Windows 11 / NT 10.0.26300.0
- Node.js: v24.18.0
- npm: 11.16.0
- Docker daemon: available via Docker Desktop for M4 disposable MySQL/packaging validation (`mysql:8.0`); no existing operator volumes/databases were reused.
- Browser: Playwright-managed Chromium installed with `npx --prefix web playwright install chromium` (Chrome for Testing 161.0.8219.4 / Chromium revision 1260)
- Dependencies installed with `npm ci` and `npm ci --prefix web`; lockfiles were not regenerated or upgraded.
- No production `.env`, real provider credentials, live CI, live GitHub writes, Telegram sends, or real agent CLI sessions were used by the test suite.

## Baseline (M0, before changes)

Focused baseline command:

```powershell
$env:NODE_ENV='test'; $env:JULES_SUPERVISOR_TEST='1'
node --test --test-force-exit tests/safety.test.js tests/phaseChaining.test.js tests/reviewerOverhaul.test.js
```

Baseline result: **40 tests, 36 pass, 4 fail** (the parent safety test wrapper is counted alongside its failing subtests). Observed failures included:

- Wrong-branch correction text no longer matched the code's safer protected-branch wording.
- Bounded revision loop lost the second Jules message to duplicate/anti-spam suppression (identical revision prompt).
- Metrics `maxAutoRevisionAttempts` failure cascaded from the earlier aborted revision-loop assertion.
- The safety suite parent wrapper reported failed.

Full baseline command (`tests/*.test.js` with the same test-mode env):

- **194 tests, 167 pass, 26 fail, 1 skipped** (the skipped test is the macOS `sandbox-exec` boundary test on Windows).
- Windows/tooling failures: mock CLI `.cjs` files could not be spawned directly (`spawn EINVAL`) affecting adapter, multi-runner, and runtime-flow tests; POSIX mode-bit assertions failed on Windows; file symlink creation required elevation.
- Stale expectation: conflict rework test expected `running`, while the safer product behavior kept the task `pr_open`.
- Unsafe permissive expectations also passed at baseline (not treated as compliance): high-risk PR auto-merge by default/permissive flag, zero-status CI treated as passing, `AUTO_MERGE_WITH_NOTES` merging rejected work, and phase completion performing automatic branch merge/final-PR behavior.

## Fixes implemented

### S1 — Configuration aligned with mandatory policy (`src/core/config.js`, `src/core/branchPolicy.js`)

- Initial config and `reloadConfig()` now always keep:
  - protected-target guards active (`NEVER_MERGE_TO_MAIN = true`, `HUMAN_APPROVAL_REQUIRED_FOR_MAIN = true`);
  - high-risk block mandatory (`BLOCK_HIGH_RISK_AUTO_MERGE_TO_PHASE_BRANCH = true`);
  - deprecated `AUTO_MERGE_WITH_NOTES = false` and `CREATE_FINAL_DRAFT_PR = false`.
- `TASK_AUTO_MERGE_TO_PHASE_BRANCH` remains explicit opt-in and defaults false.
- Shared `branchPolicy` defines protected targets (`main`, `master`, `develop`), case-insensitive protection checks, and valid non-protected target checks without rewriting legitimate branch names.

### S2 — Reviewer rejects unsafe merges and requires positive evidence (`src/core/prReviewer.js`, `src/services/github.js`)

- Removed merge-on-revision-exhaustion. Rejected work at the revision cap always escalates to a human and stays unmerged, even when `AUTO_MERGE_WITH_NOTES=true`.
- Bounded revision prompts include the round and are deliberately delivered (force) so repeated blocking issues are not lost to duplicate suppression; other Jules messages retain anti-spam/deduplication.
- High-risk approved PRs never auto-merge; they stay `pr_open`, are marked escalated, and send a hard-blocked notification. Friendly ordinary-looking filenames with AI high-risk verdicts and high-risk paths with AI low-risk verdicts are both blocked (risk starts from path-based detection and is only raised).
- Auto-merge requires all of: explicit auto-merge toggle, exact non-protected phase branch match, risk exactly `low`, checks exactly `passing`, open/unmerged fresh PR, and non-empty reviewed head SHA.
- `getPRChecks()` now returns `passing` only for complete affirmative evidence:
  - no CI/empty status+check-runs -> `unknown`;
  - failed request on either channel or incomplete check-run pagination -> `unknown` (fail closed, never inferred pass);
  - pending/error/failure/timed_out/action_required/cancelled/stale/startup_failure/unknown conclusions -> `failing`;
  - neutral/skipped alone -> `unknown`; success + skipped/neutral -> `passing`.

### S3 — Protected GitHub writes and reviewed-head binding (`src/services/github.js`)

- `mergePR(prNumber, title, expectedBaseBranch, expectedHeadSha)` rejects missing/protected expected targets before any HTTP call, re-fetches fresh PR metadata, requires exact matching non-protected base and matching reviewed head SHA, rejects closed/merged PRs, sends the reviewed head SHA as the GitHub `sha` precondition, and only returns success when the response confirms `merged: true`.
- `mergeBranch()` unconditionally blocks protected branches on either side and requires explicit non-empty branches; the phase-completion caller was removed.
- Task reconciliation (`sessionHandler.js`) and manual `mark-merged` (`api/tasks.js`) validate the protected list (main/master/develop) and require the fresh PR base to match a valid non-protected phase branch before marking merged or releasing dependents.

### S4 — Phase completion and dependency chaining (`src/core/poller.js`, `src/db/queries.js`, `src/services/telegram.js`)

- Removed the `CREATE_FINAL_DRAFT_PR` branch-merge block. Phase completion only records status and tells the developer that final PR creation/merge is manual.
- Deprecated `CREATE_FINAL_DRAFT_PR=true` has no effect.
- Dependent phases unlock only when their parent completed successfully, with a valid non-protected parent phase branch; the child branch is created from that parent phase branch (not from an unmerged base/epic branch) and the parent selection is filtered to phases actually depending on the completed phase.
- New tasks are released only when dependencies are `merged` or `skipped`; failed/unreviewed/blocked work no longer advances task dependencies.
- Phase completion no longer treats `unreviewed` work as complete.

### S5 — Verification/approval/publication fail-closed (`src/agent/checkProfiles.js`, `reviewGate.js`, `publication.js`, `verification.js`)

- Removed the permissive fallback in `evaluateReviewGate()` that inferred required checks from stored check rows. Requirements now come from the current trusted profile definition; missing/invalid profile or zero required checks produces a blocked gate (`check_profile_unavailable` / `no_required_checks`).
- `AGENT_CHECK_PROFILES_JSON` invalid/missing requested profile now throws/fails closed instead of silently falling back to a built-in definition.
- Publication no longer swallows unresolved profile errors and resolves current requirements inside `assertPublicationAllowed`, before any policy/GitHub write.
- Verification now has single-owner claim semantics: a worker verifier must match the existing claim; API/manual verification atomically claims an unclaimed verifying run and duplicate/overlapping verification receives `RUN_VERIFICATION_IN_PROGRESS` (409). `RunWorker` forwards its worker identity to the verifier.
- Added regression tests for changed profile definitions, optional-only profiles, invalid/missing profile config, zero GitHub writes on blocked publication, overlapping verification, and concurrent publication (one draft PR; duplicate rejected 409).

## Test tooling and portability (M2)

- `npm test` now runs `scripts/run-tests.js`: sets test env before imports, discovers test files portably, forwards exit codes/signals, prevents `.env` loading in test mode, and serializes test-file processes on Windows to avoid a Node 24/libuv parallel-teardown assertion. `--test-force-exit` is retained because some legacy test modules leave timers/mocks open; clean natural exit is not proven.
- Added `src/services/safeFetch.js`: in test mode an unexpected outbound call without an explicit `__mockFetch` interceptor throws immediately instead of reaching real GitHub/AI/Jules networks.
- Windows fixture/runner support: `cliProcess.js` runs `.js/.cjs/.mjs` commands through the current Node binary on Windows; `writeMockCli` writes portable fixture files.
- Windows tests use POSIX-mode assertions only where meaningful; preflight skips POSIX permission-bit checks on Windows (documented as non-supported live worker boundary); the OpenAPI boundary test uses a Windows junction to exercise the same realpath escape check without elevation.
- Playwright config uses Playwright-managed Chromium consistently (`desktop-chromium`, `mobile-chromium`); `web:test:e2e` runs against built `web/dist`; root `test:all` runs `web:build` before `web:test:e2e`.

## Final verification (commands and results)

All backend tests:

```powershell
npm test
```

Result: **207 tests, 206 pass, 0 fail, 1 skipped** (skipped = macOS `sandbox-exec` boundary test on Windows; 0 cancelled). Duration ~34.8s with serial Windows file execution.

Final aggregate:

```powershell
npm run test:all
```

Result:

- Backend: 207 tests, 206 pass, 0 fail, 1 skipped.
- `npm run web:type-check`: passed.
- `npm run web:test`: 5 files, 16 tests passed.
- `npm run web:build`: passed (Vite built 55 modules into `web/dist`).
- `npm run web:test:e2e`: 10 tests passed across desktop and mobile Chromium projects (~2.7s).

Additional checks:

- `git diff --check`: no whitespace errors (only line-ending conversion warnings from git configuration).
- No real external mutation occurred; all tests used intercepted HTTP, fake CLIs, temporary git repos, and the in-memory DB.
- Browser tests use intercepted API responses and synthetic public replay; they are not live end-to-end proof.

## Policy differences (old vs new)

| Scenario | Previous behavior | New behavior |
| --- | --- | --- |
| High-risk approved PR | Auto-merged by default; permissive flag could disable block | Always blocks auto-merge, stays `pr_open` escalated, hard-block notification |
| Protected target with old `NEVER_MERGE_TO_MAIN=false` | Service/helper could bypass guard | Always blocked at service/caller; flag ignored |
| Rejected work at revision cap | Merged with notes when `AUTO_MERGE_WITH_NOTES=true` | Always stays open and escalates; no merge |
| Unknown/absent CI evidence | Treated as passing/not failing | `unknown`, never auto-merges; affirmative passing required |
| Merge target/head | Optional expected base; no head SHA precondition | Explicit non-protected base + reviewed head SHA required and sent to GitHub |
| 2xx merge response | Could persist merged state without confirmation | Requires GitHub `merged: true`; otherwise no merged state |
| Phase completion | Legacy flag invoked direct branch merge; phase base used for children | No merge/final PR; manual notification; child branched from parent phase branch after validation |
| Required check profile at approval/publication | Could infer from stored rows; profile errors swallowed | Trusted current definition required; invalid/optional-only/missing blocks before writes |
| Phase deps/task deps | Advanced on failed/unreviewed and unmerged branches | Task deps only merged/skipped; phase deps only completed parent with valid parent branch |
| Overlapping verification | Unrestricted concurrent runs | Single-owner claim; overlapping/manual attempts rejected 409 |

## M4 follow-up implementation and validation

Completed after the M0–M3 handoff:

- **Real MySQL 8 integration suite** (`tests/integration/mysql.test.js`, `npm run test:mysql`, `scripts/run-mysql-integration.js`):
  - starts a disposable `mysql:8.0` container with a random local port and unique `jules_supervisor_it_<suffix>` database, then removes it;
  - `DB_INTEGRATION_TEST=true` disables mock mode and the automatic ECONNREFUSED mock fallback in `src/db/connection.js`;
  - verifies real MySQL 8 `SELECT DATABASE()`/`VERSION()`, schema initialization/reinitialization, legacy row preservation, persisted run/ordered events/check result/approval round-trip, concurrent claim contention, stale conditional update rejection, and `src/db/schema.sql`/`scripts/schema.sql` consistency.
  - Result locally after R2 correction: **6 tests, 6 pass, 0 fail** (includes R2.11 ownership contention/fencing).
- **Schema consistency:** `scripts/schema.sql` now matches `src/db/schema.sql`; additive legacy tables/IDs are preserved and verified by real DB integration, not only text assertions.
- **CI workflow:** added `.github/workflows/ci.yml` with minimal `contents: read` permissions and jobs for backend/frontend/browser checks, MySQL 8 integration (`-- --external` with a disposable MySQL 8 service), and container packaging smoke. No real provider keys are used. Remote GitHub Actions execution was not triggered in this local session (no push/PR was created), so remote CI pass status is unverified.
- **Packaging alignment:** `Dockerfile` is now a multi-stage Node 24 Alpine build that installs/builds the Vue app and serves the API + built `/app/` assets, with `PORT=3000` and a `/health` healthcheck. `docker-compose.yml` maps `8084:3000`, waits for MySQL health, injects DB service host/port, and no longer mounts `.env` over container environment variables. `dotenv` no longer overrides real process environment variables.
- **Packaging validation performed:** `docker build` passed; standalone container (`USE_MOCK_DB=true`) `/health` returned `ok=true, mode=mock` and `/app/` + `/app/demo` returned 200; `docker compose config --quiet` passed; Compose smoke with a temporary `.env` (removed afterward) and isolated project name started MySQL healthy + app, `/health` returned `ok=true, mode=mysql`, `/app/` returned 200, and authenticated `GET /api/phases` with `x-portal-key` returned 200; `docker compose down -v` cleaned up containers/network/disposable volume.
- **Runtime docs:** README/runner docs updated to Node 24 / frontend engine requirements; container scope explicitly separated from worker readiness; Linux/Windows live verification boundary limitation documented.
- **Docs added:** [`deployment.md`](./deployment.md), [`trust-boundary.md`](./trust-boundary.md), [`evaluation-plan.md`](./evaluation-plan.md), [`case-study.md`](./case-study.md), [`demo-walkthrough.md`](./demo-walkthrough.md); README updated with new-workflow entry point, legacy/new behaviour table, evidence links, commands, and CI reference.

## Corrective review gate (R1/R2, section 13 of GOA_READINESS_PLAN.md)

Review target commit: `78f9925` on branch `codex/goa-readiness-plan`.

### R1 — Exact branch identity

- **Root cause reproduced:** `branchesMatch()` and `mergePR()` case-folded branch names, so `feature/phase-1` accepted a fresh PR targeting `feature/Phase-1` and issued a merge PUT. Added deterministic failing reproductions first, then fixed shared and inline branch comparisons.
- **Implementation:**
  - `src/core/branchPolicy.js`: `branchesMatch()` now requires exact non-empty case-sensitive equality; `isProtectedBranch()` remains case-insensitive.
  - `src/services/github.js:mergePR()` compares fresh PR base against expected base exactly (no lowercase folding) while preserving protected-target validation, head-SHA pinning, and confirmed-merge requirements.
  - `src/agent/publication.js`: head/base distinct-branch check is exact/case-sensitive; protected checks and allowed-branch policy membership remain exact/case-insensitive where appropriate.
  - Audited `branchesMatch()` callers (`prReviewer.js`, `sessionHandler.js`, `api/tasks.js`) and remaining branch comparisons (`planning.js`, `phaseLifecycle.js`, publication policy); no inline case-folded branch identity equality remains.
- **Regression evidence (all passing):**
  - R1.1 shared helper exact both orders + protected mixed-case classification (`tests/mergeSafetyPolicy.test.js`).
  - R1.2 mergePR case-only base mismatch rejects before PUT; mixed-case protected targets reject before any fetch.
  - R1.3 reviewer blocks case-only wrong phase target: no approval/merge writes, correction sent, dependent stays queued.
  - R1.4 automatic reconciliation ignores human-merged PR on case-different phase target and does not release dependent; exact phase target reconciles.
  - R1.5 manual `mark-merged` returns 400 for case-different target with no merged state/dependent launch.
  - R1.6 mixed-case protected names stay blocked under permissive legacy env values.
  - R1.7 exact low-risk phase target with affirmative CI and reviewed head succeeds once and sends the SHA precondition.
  - `git diff --check` clean after edits.

### R2 — Verification lease renewal and stale-owner fencing

- **Root cause:** manual/API verification acquired a five-minute lease without renewal, and check inserts/final transition did not atomically enforce ownership/lease. Added deterministic barriers/ownership-loss reproductions first (observed stale/fencing failures), then implemented the fix.
- **Schema addition (additive, both schema sources):** `agent_runs.claim_token VARCHAR(64) NULL` (per worker-claim generation) and `agent_runs.verification_token VARCHAR(64) NULL` (per verification-invocation identity; prevents a reused worker ID from authorizing stale writes or overlap). `src/db/schema.sql` and `scripts/schema.sql` are identical; `runSchema()` reinitialization preserves legacy rows.
- **Implementation:**
  - `src/agent/verification.js`: per-invocation `verification_token` acquisition (`requireNoVerificationClaim` + exact owner/claim token for worker-owned runs or atomic unclaimed manual claim); bounded lease validation; non-overlapping renewal timer (interval < lease) that renews during long commands and async workspace/git preparation; abort controller + cancellation signal propagation to child CLI; stop/wait renewal cleanup on every exit; conditional error release of only the same invocation token; `manageLease=false` coordination for worker-driven verification while worker heartbeat uses the claim token.
  - `src/agent/runRepository.js`: extended conditional updates with owner/claim token/verification token/status/live-lease/attempt/candidate guards; atomic `INSERT ... SELECT` fenced check evidence; `renewVerificationLease()` and `releaseVerificationClaim()` token-fenced operations.
  - `src/agent/runEngine.js`: worker claims mint `claim_token`; `heartbeatRun()` requires the claim token and live lease; `recordCheckResult()` now requires verification ownership context, status/lease/attempt/candidate fencing and writes event only after accepted insert; `transitionRun()` supports guarded transitions with conflict codes; `recoverInterruptedRuns()` atomically requires expired lease snapshot + matching claim generation so stale recovery cannot interrupt renewed verifier; submit clears claim/verification tokens on terminal outcomes.
  - `src/agent/reviewGate.js:finalizeVerification()` requires ownership context and performs passing and blocking final transitions with atomic guards; clears all claim/verification tokens only on accepted transition.
  - `src/agent/runWorker.js` and `server.js`: forward worker claim token, `manageLease=false`, and cancellation signal to the verifier, preserving worker cancellation/lost-claim handling.
  - `src/agent/workspace.js`: added async disposable checkout/patch collection for verification so Node lease renewal timers remain active during git commands.
  - `src/agent/checks.js`: passes abort signal into command execution; aborted commands return non-passing status and child process is terminated by the existing CLI runner.
  - `src/db/connection.js`: mock DB supports the new conditional predicates and atomic fenced check insert for unit tests; real atomicity is verified separately in MySQL 8.
- **Regression evidence (all passing, `tests/verificationLeaseFencing.test.js`):**
  - R2.1 manual check longer than initial lease: lease advances during command, recovery does not interrupt, one review_ready finalization.
  - R2.2 two checks total duration > initial lease: renewal spans both, two passing evidence rows, one final state.
  - R2.3 lease expiry during in-flight check: aborts command, rejects `VERIFICATION_OWNERSHIP_LOST`, zero accepted checks/finalization/events, owned manual claim released.
  - R2.4 A loses ownership, B acquires new claim, A delayed result returns: A rejected, B claim/lease unchanged, A inserts no evidence/events, B finalizes once.
  - R2.5 same stable worker ID reused across invocations: old invocation token remains fenced; new claim generation token required; B succeeds once.
  - R2.6 ownership change injected between validation and check INSERT / final transition UPDATE: both conditional writes reject with zero mutation/events.
  - R2.7 stale recovery snapshot races heartbeat renewal: recovery sees snapshot but atomic lease condition rejects interruption; live claim remains.
  - R2.8 ownership lost before candidate-integrity/file-scope blocking result: stale verifier cannot block new owner or clear its claim; both modes tested.
  - R2.9 success, failed check, thrown setup/profile error, and external cancellation: timers/listeners cleaned, only owned claims released, no writes/events after return, cancelled command does not complete.
  - R2.10 normal worker-driven verification: claim/verification identity forwarded, review_ready, one check result and one final event, no duplicate finalization.
- **MySQL 8 evidence (`tests/integration/mysql.test.js`, `npm run test:mysql`):**
  - R2.11 concurrent ownership acquisition on real MySQL yields exactly one winner; stale token evidence INSERT affects zero rows; stale finalization (passing and blocking) rejected; heap/connection remains usable after fenced attempts; schema reinitialization verified. Result: **6 tests, 6 pass, 0 fail**.
- **Timer/ownership limits:** renewal intervals are bounded (2ms minimum lease for tests, interval < lease, capped 30s interval); manual renewal timer is process-local (a process crash leaves the lease to expire and be recovered; no background renewal across processes). Worker-driven verification relies on the worker heartbeats with `manageLease=false` to avoid double renewers. Cancellation kills child process via existing CLI runner; commands that ignore SIGTERM are SIGKILLed after grace period, and fencing ensures late results cannot be accepted.

### Corrective validation summary

- Focused commands run while implementing:
  - `npm test -- tests/mergeSafetyPolicy.test.js tests/safety.test.js` → pass (including R1.1–R1.7).
  - `npm test -- tests/verificationLeaseFencing.test.js` → 11 tests, 11 pass.
  - `npm test -- tests/agentVerificationGate.test.js tests/agentRunLifecycle.test.js` → pass/skip only pre-existing macOS sandbox boundary test skipped on Windows.
- Final aggregate (run after fixes): **`npm run test:all` passed**; backend **224 tests, 223 pass, 0 fail, 1 skipped** (pre-existing macOS `sandbox-exec` boundary test on Windows); frontend type-check passed; component tests **5 files / 16 tests pass**; production build passed; Chromium E2E **10 passed**.
- `npm run test:mysql`: **6 tests, 6 pass, 0 fail** on disposable MySQL 8; `git diff --check` clean.
- No live external mutations, real provider calls, Telegram sends, or production credentials were used. Remote GitHub Actions was not executed; M5 remains unauthorized/blocked.

## M5 setup preparation and Linux container boundary validation (not live execution)

Live execution remains unauthorized/unconfigured. Setup artifacts and the Linux worker isolation boundary were implemented and locally/remotely validated without any live provider, GitHub, Telegram, or production mutation:

- [`m5-live-runbook.md`](./m5-live-runbook.md): required operator selections, environment templates for the Linux container and macOS boundaries, preflight/isolation gate, repository configuration with URL-encoded `:repositoryId` segments (`<owner>%2F<repo>`, never split path segments), and the required live evidence sequence.
- **Blocked-attempt correction procedure:** the runbook explicitly notes `/api/runs/:id/follow-up` accepts only `needs_input` runs and returns 409 `FOLLOW_UP_NOT_ALLOWED` for `blocked` runs. It documents (A) a direct next `POST /api/runs` attempt with corrected `task.instructions`, `attempt = blocked.attempt + 1`, and `parentRunId`, and (B) the planning-item path (`PATCH /api/planning/items/:id` instructions then `POST /api/planning/items/:id/start-run`). `src/agent/planning.js:startRunFromItem()` now records the previous run as `parentRunId`; `tests/agentPlanning.test.js` verifies corrected instructions, attempt 2, `parentRunId`, and preserved blocked history.
- `scripts/create-synthetic-permit-repo.js` / `npm run m5:create-synthetic-repo -- <target>`: creates a local fictional permit application repository with `main` and `feature/phase-10`, ordinary unit test passing at base, and an intentional OpenAPI response-fixture mismatch. No network/remote mutation.
- `tests/m5Setup.test.js`: verifies generator output, branch/base commit, ordinary test pass, base OpenAPI contract mismatch, corrected fixture pass, and refusal to overwrite non-empty directories. The test now imports the generated application module rather than editing only the fixture: it asserts the base function output lacks `contactPreference`, simulates the corrected `buildPermitResponse()` returning both required fields, writes the fixture from the corrected function's actual output, asserts the recorded fixture body equals that output, and confirms fixture-only/base-output changes still fail the OpenAPI contract check.
- **Linux container backend (`AGENT_SANDBOX_BACKEND=linux-container`):**
  - `src/agent/sandbox.js`: validates a required locally present pinned `AGENT_SANDBOX_CONTAINER_IMAGE` (runtime pulls disabled with `--pull=never`), rejects `host` networking, and runs each command in a short-lived named Docker container with `--rm --init`, read-only root, `/tmp` tmpfs, `--cap-drop ALL`, `--security-opt no-new-privileges`, `--pids-limit 256`, and the host worker UID/GID. Only the real worker root/cwd is bind-mounted read-write at the same path; explicit `AGENT_SANDBOX_READ_PATHS` are mounted read-only outside the worker root. Verification forces `--network none`; runner tasks use `bridge` or a configured non-host Docker network. Only allowlisted sanitized worker/provider variables (plus explicit `AGENT_SANDBOX_CONTAINER_PASS_ENV` names) are forwarded by name via `--env NAME`; values never appear in Docker argv, and `PATH`, host GitHub/portal/SSH secrets, and Docker client settings are not forwarded into the container. Docker client connection variables are merged only into the host Docker CLI environment.
  - `src/agent/cliProcess.js`: passes `cwd`/sanitized command env to the boundary, uses the Docker client environment for the CLI process, and force-cleans the unique named container on abort, timeout, spawn error, or abnormal close.
  - `src/agent/isolationCheck.js`: runs the sentinel probe inside the container using the image's `node`; worker home is now placed under `AGENT_WORKER_ROOT`; probe cleanup removes any named container if the probe fails/times out.
  - `src/agent/preflight.js`: validates Linux host, Docker daemon OS `linux`, local image presence, and pinned runner CLI versions inside the container using the same restricted boundary without provider credentials. Sandbox issues are now included in per-runner readiness (fixing the prior ordering gap where the macOS sandbox check did not affect `report.ok`). Unsupported backends/platforms/missing image fail closed with non-secret issues.
- **Tests added:** `tests/linuxContainerSandbox.test.js` covers argument/secrets isolation, mount selection, validation failures, Docker client env separation, cleanup, and container preflight success/failure (fake `commandRunner`, all passing locally on Windows without Docker); `tests/integration/linuxSandbox.test.js` + `scripts/run-linux-sandbox-integration.js` exercise a real Linux+Docker boundary and require an explicit local image (not skipped as a pass).
- **Remote Ubuntu validation (2026-12-22):** copied only the needed source/test files to a temporary `/tmp` directory on the reachable Ubuntu host (kernel 6.8.0-147, host Node 20.20.2/npm 10.8.2, Docker 29.9.2), pulled public `node:24-alpine` temporarily (digest `sha256:deb5d667...`, image ID `sha256:a014356a...`), and ran `AGENT_SANDBOX_CONTAINER_IMAGE=node:24-alpine node scripts/run-linux-sandbox-integration.js`. Result: **7 tests (parent + 6 subtests), 7 pass, 0 fail**. Verified: filesystem/host-sentinel isolation, verification `--network none` (no non-loopback interface), stripping of fake host GitHub/portal/SSH secrets from container env, `npm test` inside the mounted checkout, timeout kill + container removal, missing-image failure before command execution, live isolation sentinel probe, and containerized preflight version probe with a mounted fake pinned CLI. Afterward the temporary files, containers, and the pulled test image were removed; no external GitHub/provider/Telegram calls or application deployment occurred.
- **Local final validation after these changes:** `npm run test:all` passed: backend **230 tests, 229 pass, 0 fail, 1 platform skip** (pre-existing macOS `sandbox-exec` boundary test on Windows), frontend type-check, **5 files / 16 tests** pass, production build, Chromium E2E **10 passed**; `npm run test:mysql` **6 tests, 6 pass, 0 fail** against disposable MySQL 8; `git diff --check` clean.
- **Local environment note:** the Windows workstation still has Claude Code `2.1.101` (not the documented `2.1.295` pin, no `codex`/`opencode`), and Windows remains unsupported for live worker verification. The Ubuntu host currently has no runner CLI installed on the host or in a selected worker image; M5 requires selecting/building a pinned worker image containing the chosen pinned CLI (Node/npm plus CLI) and choosing/authorizing the synthetic repository and provider.

## Known boundaries and deferred work

- **M4 CI remote status:** workflow is committed locally but not executed on GitHub (no push/PR). Local equivalents (backend, frontend, browser, MySQL integration, container packaging, Compose smoke) passed.
- **M5 setup and Linux boundary prepared/verified; live execution blocked:** R1/R2, local M4 readiness, the synthetic fixture/runbook setup fixes, and the Linux container boundary (validated on the Ubuntu Docker host) are satisfied, but no live authorized synthetic GitHub repository, pinned real runner CLI/provider configuration, or pinned local worker image containing that CLI has been selected/provided. No real runner, external issue/PR, Telegram, or production mutation was attempted; live workflow and redacted run evidence remain unproven.
- **M6 partially complete:** deterministic evaluation task matrix, trust-boundary/data-flow documentation, fixture-OpenAPI limits, and operator recovery guidance are complete; live real-model quality trials depend on M5 and were not run. No comparative model claims are made.
- **M7 partially complete:** README entry point/architecture/evidence table, synthetic demo walkthrough, and safety/migration case study are complete. Authentic applicant personal examples, education/employment claims, and live evidence remain for the applicant and depend on genuine records/M5.
- **Fixture-based OpenAPI checks** validate supplied response samples, not every runtime behavior; checks run in a disposable checkout but test/fixture files modified by a candidate remain part of the verified artifact.
- **Some legacy test modules leave timers/handles open**; `--test-force-exit` is retained and resource-clean natural shutdown is not proven. On Windows test files run serially to avoid the Node 24/libuv parallel teardown assertion.
- **`GOA_READINESS_PLAN.md`** is included in the repository handoff alongside the implementation and evidence (no longer omitted as an untracked file).

## Checkpoint table

| Milestone | State | Evidence | Blocker/next action |
| --- | --- | --- | --- |
| M0 baseline | Complete | Environment recorded; baseline 194 tests/167 pass/26 fail/1 skip; focused baseline 40/36/4 | None |
| M1 safety | Implemented; R1/R2 corrective gate passed | Section 13 fixes + R1.1–R1.7 and R2.1–R2.11 regressions pass; no unresolved branch-isolation/verifier-ownership defect | None |
| M2 tests | Verified passing after corrective tests | Backend 230 tests/229 pass/1 macOS-only skip; frontend 16 pass; browser 10 pass; type-check/build pass; `git diff --check` clean | `--test-force-exit` limitation documented |
| M3 stabilization | Complete with corrective evidence | Implementation `78f9925` + R1/R2 corrective commit; docs/evidence updated; aggregate passed | Keep evidence current |
| M4 CI/persistence/deployment | Implemented locally; remote CI unverified | MySQL 8 integration 6/6 pass; packaging/Compose smoke passed locally; CI workflow present | Remote workflow execution not independently observed |
| M5 live workflow | Setup and Linux boundary prepared/verified; live execution blocked | `m5-live-runbook.md` (encoded URLs, exact blocked correction paths), synthetic fixture generator + output-matching test, `linux-container` backend + Linux integration suite; Linux container boundary suite 7/7 pass on Ubuntu Docker host; no authorized live workflow observed | Explicit authorization/scope for synthetic repo, pinned runner/provider, pinned local worker image with CLI, live server/MySQL, and real provider/GitHub writes required |
| M6 evaluation/operations | Partially complete | Deterministic evaluation matrix, trust-boundary doc, operator recovery, OpenAPI/fixture limits documented | Live real-model quality trials require M5 authorised environment |
| M7 portfolio | Partially complete | README entry point/behaviour table, demo walkthrough, case study, evidence links | Applicant's genuine personal/application examples and live M5 evidence still required |

