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
  - Result locally: **5 tests, 5 pass, 0 fail**.
- **Schema consistency:** `scripts/schema.sql` now matches `src/db/schema.sql`; additive legacy tables/IDs are preserved and verified by real DB integration, not only text assertions.
- **CI workflow:** added `.github/workflows/ci.yml` with minimal `contents: read` permissions and jobs for backend/frontend/browser checks, MySQL 8 integration (`-- --external` with a disposable MySQL 8 service), and container packaging smoke. No real provider keys are used. Remote GitHub Actions execution was not triggered in this local session (no push/PR was created), so remote CI pass status is unverified.
- **Packaging alignment:** `Dockerfile` is now a multi-stage Node 24 Alpine build that installs/builds the Vue app and serves the API + built `/app/` assets, with `PORT=3000` and a `/health` healthcheck. `docker-compose.yml` maps `8084:3000`, waits for MySQL health, injects DB service host/port, and no longer mounts `.env` over container environment variables. `dotenv` no longer overrides real process environment variables.
- **Packaging validation performed:** `docker build` passed; standalone container (`USE_MOCK_DB=true`) `/health` returned `ok=true, mode=mock` and `/app/` + `/app/demo` returned 200; `docker compose config --quiet` passed; Compose smoke with a temporary `.env` (removed afterward) and isolated project name started MySQL healthy + app, `/health` returned `ok=true, mode=mysql`, `/app/` returned 200, and authenticated `GET /api/phases` with `x-portal-key` returned 200; `docker compose down -v` cleaned up containers/network/disposable volume.
- **Runtime docs:** README/runner docs updated to Node 24 / frontend engine requirements; container scope explicitly separated from worker readiness; Linux/Windows live verification boundary limitation documented.
- **Docs added:** [`deployment.md`](./deployment.md), [`trust-boundary.md`](./trust-boundary.md), [`evaluation-plan.md`](./evaluation-plan.md), [`case-study.md`](./case-study.md), [`demo-walkthrough.md`](./demo-walkthrough.md); README updated with new-workflow entry point, legacy/new behaviour table, evidence links, commands, and CI reference.

## Known boundaries and deferred work

- **M4 CI remote status:** workflow is committed locally but not executed on GitHub (no push/PR). Local equivalents (backend, frontend, browser, MySQL integration, container packaging, Compose smoke) passed.
- **M5 deferred/blocked:** no live authorized synthetic GitHub repository, pinned real runner CLI/provider configuration, or reviewed worker isolation environment was provided. No real runner, external issue/PR, Telegram, or production mutation was attempted; live workflow and redacted run evidence remain unproven.
- **M6 partially complete:** deterministic evaluation task matrix, trust-boundary/data-flow documentation, fixture-OpenAPI limits, and operator recovery guidance are complete; live real-model quality trials depend on M5 and were not run. No comparative model claims are made.
- **M7 partially complete:** README entry point/architecture/evidence table, synthetic demo walkthrough, and safety/migration case study are complete. Authentic applicant personal examples, education/employment claims, and live evidence remain for the applicant and depend on genuine records/M5.
- **Fixture-based OpenAPI checks** validate supplied response samples, not every runtime behavior; checks run in a disposable checkout but test/fixture files modified by a candidate remain part of the verified artifact.
- **Some legacy test modules leave timers/handles open**; `--test-force-exit` is retained and resource-clean natural shutdown is not proven. On Windows test files run serially to avoid the Node 24/libuv parallel teardown assertion.
- **`git status` also contains the untracked `GOA_READINESS_PLAN.md`** supplied as the implementation specification; it was not deleted or modified.

## Checkpoint table

| Milestone | State | Evidence | Blocker/next action |
| --- | --- | --- | --- |
| M0 baseline | Complete | Environment recorded; baseline 194 tests/167 pass/26 fail/1 skip; focused baseline 40/36/4 | None |
| M1 safety | Complete | S1–S5 fixes + regression tests; final backend 207/206/0/1 skip | None for stabilization |
| M2 tests | Complete | Portable launcher, test-mode fetch guard, Windows fixture fixes, Chromium Playwright config, full `test:all` pass | `--test-force-exit` limitation documented |
| M3 stabilization | Complete | Docs updated (`.env.example`, README, cutover, runner-setup); this evidence file; `git diff --check` clean | Stop per plan; do not claim deployment readiness |
| M4 CI/persistence/deployment | Complete locally (remote CI run unverified) | CI workflow added; MySQL 8 integration 5/5 pass; multi-stage Docker build; standalone + Compose MySQL smoke passed; deployment docs | Push/PR run of GitHub Actions unverified (not performed) |
| M5 live workflow | Deferred/blocked | None; tests are fake-CLI/HTTP-intercepted plus local MySQL integration only | Requires explicitly authorized synthetic GitHub repo, runner/provider credentials, and reviewed isolation environment |
| M6 evaluation/operations | Partially complete | Deterministic evaluation matrix, trust-boundary doc, operator recovery, OpenAPI/fixture limits documented | Live real-model quality trials require M5 authorised environment |
| M7 portfolio | Partially complete | README entry point/behaviour table, demo walkthrough, case study, evidence links | Applicant's genuine personal/application examples and live M5 evidence still required |
