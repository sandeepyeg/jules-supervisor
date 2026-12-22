# Evaluation plan and operational explanation

Status: deterministic safety/evaluation basis documented from tests executed in this pass. **Live real-model quality trials were not run** because M5 requires explicit authorization for a synthetic GitHub repository, runner/provider configuration, and an isolated worker environment. No comparative model-superiority claims are made.

## Representative task matrix (defined before any live trials)

The same synthetic task categories should be used for future deterministic checks and any authorized live trial:

| Task category | Synthetic scenario | Deterministic evidence already executed | Expected outcome | Live real-model trial |
| --- | --- | --- | --- | --- |
| Simple fix | Low-risk utility change in `src/util/math.js` with passing CI | `tests/safety.test.js`, `tests/mergeSafetyPolicy.test.js` | Legacy low-risk phase merge only when explicitly enabled + passing CI; never main/master/develop | Not run (needs authorized synthetic repo/runner) |
| Contract mismatch | OpenAPI response fixture violates schema, then corrected | `tests/agentVerificationGate.test.js` (AS-12–13) | First attempt `blocked` (`checks_failed`) with zero approval/publication; corrected attempt reaches `review_ready` with fresh bound evidence | Not run |
| Out-of-scope change | Candidate edits a file outside approved scope | `tests/agentVerificationGate.test.js` | `blocked` (`file-scope`) before checks; no publication | Not run |
| Question / follow-up | Runner returns `needs_input` with question, then human answer | `tests/agentVerificationGate.test.js` | Parent stays `needs_input`; follow-up creates attempt 2 with retained context; duplicate follow-up reuses recorded attempt | Not run |
| Interrupted worker | Active run lease expires while worker is down | `tests/agentRunLifecycle.test.js`, `tests/agentRunnerSelectionAndApi.test.js`, `tests/integration/mysql.test.js` | Marked `interrupted`; explicit reconciliation required before retry; no automatic duplicate launch | Not run |
| Stale approval | Candidate changes after approval | `tests/agentVerificationGate.test.js` | Approval invalidated; publication/approval rejected until fresh verification and approval | Not run |
| Duplicate/ambiguous publication | Duplicate publish requests and lost/ambiguous PR-create response | `tests/agentGitHubFlow.test.js`, MySQL integration suite | One draft PR; duplicate/concurrent request rejected 409 or reconciled; no merge call | Not run |

## Deterministic fake-runner safety tests vs real-model trials

- **Deterministic tests** use fake CLI scripts, intercepted HTTP, temporary git repositories, and an in-memory DB (plus the separate real MySQL 8 integration suite for persistence/claim contention). They are reproducible and establish safety invariants, not model quality.
- **Real-model trials** must only use an explicitly authorized synthetic repository with no real client/citizen data and the reviewed worker boundary (M5). They are not a substitute for the deterministic suite and must not be described as production evidence.
- Keep expected vs actual outcomes and human interventions in a table like the one above. Record sample size, task selection, runner/version, model/provider, base commit, patch digest, check outcomes, approval/publication events, timestamps, and any redacted PR link. Do not infer comparative model superiority from a small observational sample.

## Routing evidence and unknowns

- `src/agent/routingEvidence.js` aggregates per-runner elapsed time, check pass counts, review rework attempts, and known/unknown cost. Keep unknown values explicit (`costUsd.status: "unknown"` etc.) and disclose sample size/selection.
- `routingEvidence` is observational process data, not a controlled benchmark. Cost/time fields can be unknown, and legacy/NULL rows reduce sample counts.
- Process-local metrics (`ai.js` daily budget/call counters, `metrics.js` counters) reset on restart; durable run records/events in MySQL are the audit source.

## Fixture-based OpenAPI verification limits

The API contract check validates supplied response fixture samples against an OpenAPI spec in the candidate verification checkout. It does not exercise live endpoints or guarantee every OpenAPI feature/runtime behavior. If a candidate can edit its own tests/fixtures within approved scope, those edits can influence check results; policy requires current trusted check profile definitions and human review of the diff and scope. See [`trust-boundary.md`](./trust-boundary.md).

## Authorized live-trial protocol (when M5 is unblocked)

Setup runbook and fixture generator: [`m5-live-runbook.md`](./m5-live-runbook.md) (`npm run m5:create-synthetic-repo -- <target>`).

1. Choose a small synthetic permit-style application repository with no real client data, allowed phase branch, repository policy, check profile, runner settings, and pinned runner CLI.
2. Run `npm run agent:preflight` and `npm run agent:isolation-check` in the actual worker environment; a failure stops live/private execution.
3. Demonstrate one task through authenticated UI/API launch, real CLI output, independent checks, human review, and explicit draft publication (never merge). Demonstrate a first attempt blocked by a real API-contract mismatch despite passing ordinary tests, followed by a human-triggered corrected attempt.
4. Retain run/attempt IDs, runner/version, base commit, patch digest, check outcomes, approval/publication events, timestamps, and PR link (redacted as needed). Confirm duplicate publication rejection and changed-candidate approval invalidation using deterministic tests rather than dangerous real protected-branch writes.
5. Describe other adapters as automated-test-covered until actually exercised; never imply all three runners passed live.

## Operational record guidance

- Use `GET /api/runs/:id?repositoryId=...`, `/events`, and `/publication?refresh=true` for durable evidence.
- Distinguish synthetic replay (`/app/demo`), deterministic automated tests, local MySQL integration, actual runner execution, and production experience in any write-up.
