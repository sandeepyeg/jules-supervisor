# Case study: safety stabilization and Jules migration

> Corrective review update (2026-12-22): after independent review of commit `78f9925`, R1 (exact case-sensitive branch identity for merge/reconciliation) and R2 (verification lease renewal, per-invocation ownership tokens, and atomic stale-writer fencing) were implemented with the regression scenarios in `tests/mergeSafetyPolicy.test.js`, `tests/verificationLeaseFencing.test.js`, and `tests/integration/mysql.test.js`. See `stabilization-results.md` section "Corrective review gate (R1/R2)" for evidence and limits. M5 remains blocked/unattempted.

## Trigger

Google's Jules service became read-only after November 11, 2026 and listed December 31, 2026 as its wind-down date. The existing project combined legacy Jules orchestration with a newer self-hosted runner workflow, but inspection against `AGENTS.md` and the Government of Alberta Intermediate Harness Engineer readiness plan found safety and demonstration gaps:

- legacy flags allowed high-risk auto-merge and protected-target bypasses on some paths;
- rejected work could be merged after revision exhaustion;
- unknown/empty CI evidence could permit merge, and merge requests were not pinned to a reviewed head SHA;
- phase completion automatically merged phase branches / invoked final-PR behavior;
- the new verification/approval gate could infer requirements from stored rows instead of the current trusted profile, and verification had no single-owner overlap guard;
- Windows test portability and the documented Node 20 runtime claim did not match current tooling.

## Alternatives considered

1. **Only toggle legacy flags to safe defaults.** Rejected: old deployments could still set `BLOCK_HIGH_RISK_AUTO_MERGE_TO_PHASE_BRANCH=false`, `NEVER_MERGE_TO_MAIN=false`, or `AUTO_MERGE_WITH_NOTES=true` and bypass safety rules. Defaults alone do not enforce mandatory policy.
2. **Add a new override flag for high-risk merges.** Rejected: the safety contract explicitly forbids an override; high-risk changes require human review.
3. **Rewrite the orchestration stack or add new frameworks/providers.** Rejected for this stabilization pass: the remaining time was best spent making existing paths fail closed, adding regressions, and preserving historical records/migration compatibility.
4. **Chosen design:** small shared branch policy, fail-closed reviewer/merge service, bounded escalation, additive fail-closed verification/publication gate with single-owner verification claim, portable test launcher, CI, real MySQL 8 integration, and container packaging.

## Chosen design and key changes

- **Mandatory policy:** protected branches (`main`, `master`, `develop`) and high-risk blocking are unconditional in config and service callers; deprecated flags remain truthful (ignored) for compatibility.
- **Service-level writes:** `mergePR()` requires explicit non-protected expected base + reviewed head SHA, validates fresh PR metadata, sends GitHub's `sha` precondition, and requires confirmed `merged: true`. `mergeBranch()` unconditionally rejects protected branches.
- **Reviewer behavior:** rejected revision exhaustion always escalates, high-risk PRs stay open/escalated with block notification, low-risk auto-merge requires explicit opt-in toggle + exact phase branch + affirmative passing CI + open/unmerged PR + reviewed head. Unknown/partial/pending/cancelled/stale/error evidence blocks automation.
- **Phase completion/dependencies:** no automatic final PR or branch merge; phase completion informs a human to create/merge the final PR. Dependent phases branch only from a completed parent's validated non-protected phase branch. Task dependencies release only on merged/skipped predecessors.
- **New workflow gate:** required checks resolve from current trusted profile definitions; invalid/optional-only/stale/missing evidence blocks approval/publication before GitHub writes. Approval is bound to candidate revision/patch digest and invalidated on candidate change. Verification has atomic single-owner claim semantics. Publication reconciles ambiguous results and rejects duplicate requests.
- **Migration compatibility:** legacy tables/IDs and historical rows are preserved; Agent Supervisor tables are additive. The MySQL integration suite initializes/reinitializes the schema and verifies legacy rows remain unchanged.

## Regression evidence and verification

- `tests/mergeSafetyPolicy.test.js`: config flags, direct `mergePR`/`mergeBranch` guards, checks classification matrix, high-risk/unknown-CI/head-change/no-confirm scenarios, reconciliation branch validation, test-mode network guard, phase completion/dependent phase base selection.
- `tests/agentVerificationGate.test.js`: blocked/corrected rerun, candidate-change invalidation, changed/optional-only/invalid profile failure, zero GitHub writes on blocked publication, overlapping verification claim, follow-up attempt.
- `tests/agentGitHubFlow.test.js`: full blocked attempt -> corrected rerun -> approval -> draft PR, ambiguous PR-create reconciliation, duplicate/concurrent publication, external PR unknown-check inspection.
- `tests/agentAdapters.test.js`, `agentMultiRunner.test.js`, `agentRuntimeFlow.test.js`: fake-CLI adapter normalization and shared gate coverage.
- `tests/integration/mysql.test.js`: real MySQL 8 mode assertion, schema init/reinit, legacy row preservation, persisted run/event/check/approval round-trip, concurrent claim contention (executed locally with `npm run test:mysql`: 5/5 pass).
- Full local results: `npm test` 207 tests, 206 pass, 0 fail, 1 skipped (existing macOS sandbox boundary test on Windows); frontend type-check, 16 component tests, production build, and 10 Chromium E2E tests all pass; Docker build + Compose + MySQL smoke test passed. See [`stabilization-results.md`](./stabilization-results.md) and [`deployment.md`](./deployment.md).

## Jules migration notes

- Do not migrate live Jules sessions into new runner attempts. Inventory historical rows (`tasks.jules_session_id`, phases, `qa_log`), let legacy work drain or pause legacy poller, and keep historical records readable.
- Configure each repository's new runner/publication/check settings, run preflight and isolation checks in the worker boundary, then freeze legacy launches (`AGENT_LEGACY_JULES_ENABLED=false`) before starting `AGENT_WORKER_ENABLED=true`.
- Final merges and final PR creation remain manual human actions. Existing branches/PRs remain in GitHub. Coordinate with Google's Jules export instructions before the wind-down date.

## Remaining trade-offs and limits

- Single shared `PORTAL_SECRET` with operator-supplied `actor` strings is not real per-user identity/RBAC; audit records depend on DB/host integrity.
- Fixture-based OpenAPI validation covers supplied response samples, not every runtime behavior; candidate-edited tests/fixtures inside scope remain a human-review concern.
- Built-in verification boundaries are macOS `sandbox-exec` profiles and the Linux Docker `linux-container` backend (validated on the Ubuntu host; read-only container root, dropped capabilities, host UID/GID, only worker root mounted read-write, verification `--network none`); Windows is test/development only. A healthy web container does not prove worker readiness.
- Automated tests use fake CLIs/intercepted HTTP/in-memory DB (plus local real MySQL integration); no live real-model trial or production deployment has been verified (M5 still requires explicit authorization and environment).
- Some legacy tests leave open handles; `--test-force-exit` is retained and clean natural exit is not proven. On Windows, test files execute serially to avoid a Node 24/libuv teardown assertion.
