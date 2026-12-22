# Two-minute walkthrough and synthetic demonstration

This walkthrough explains the workflow and shows how to reproduce the evidence locally. The public `/app/demo` replay and automated tests are **synthetic**; they are not live runner or production proof.

## 1. Public synthetic replay (no credentials/API calls)

```bash
npm ci
npm ci --prefix web
npm run web:build
npm start   # requires configured MySQL or USE_MOCK_DB=true for local UI exploration
```

Open `http://localhost:3000/app/demo` (or `/app/` in the built app). It shows the fictional permit-form walkthrough: blocked attempt -> Attempt 2 toggle -> review ready -> PR #17 link. The Playwright test `web/e2e/public-demo.spec.ts` verifies it makes no `/api/` or external provider requests.

## 2. Deterministic workflow evidence (fake CLI + intercepted HTTP)

Reproduce the automated route locally:

```bash
npm test -- tests/agentGitHubFlow.test.js tests/agentVerificationGate.test.js tests/mergeSafetyPolicy.test.js
```

Read the assertions in `tests/agentGitHubFlow.test.js` for the complete synthetic route:

1. **Task contract** imported from synthetic issue #42, with approved scope, check profile, base commit.
2. **Attempt 1** runs fake CLI, produces candidate patch.
3. **Independent checks** run in a fresh workspace: ordinary tests pass but `api-contract` fails (`additional property`/`permitType` schema mismatch).
4. Run is `blocked` (`checks_failed`); approval/publication are rejected.
5. **Correction** attempt 2 runs fake CLI, fixes fixture/form, fresh check results bind to the new patch digest and run reaches `review_ready`.
6. **Human approval** (`actor: reviewer-bob`) records approval bound to candidate patch digest.
7. **Explicit draft publication** creates one draft PR against allowed `feature/phase-10`; duplicate publish is rejected 409; ambiguity reconciliation avoids a second PR; no merge call occurs.
8. **Status polling** (`/publication?refresh=true`) reports merged externally without changing the run result; merge is a manual human action.

Additional deterministic evidence:

- `tests/agentVerificationGate.test.js`: out-of-scope block, failed required check, corrected rerun, candidate-change invalidation, changed/optional-only/invalid profiles, overlapping verification claim.
- `tests/mergeSafetyPolicy.test.js`: mandatory protected/high-risk rules, checks classification, reviewed head SHA preconditions, phase completion manual behavior.
- `npm run test:mysql`: real MySQL 8 durability/claim integration (disposable container).

## 3. Evidence trail in durable records

| Step | Durable evidence |
| --- | --- |
| Task contract | `agent_runs.task_contract` (versioned contract, scope, check profile, base commit) |
| Attempt start | `agent_runs` row + `agent_run_events` (`run.created`, `run.queued`, `run.running`) |
| Candidate patch | `agent_runs.patch_text`, `patch_digest`, `changed_files`, `result_commit` |
| Independent checks | `agent_check_results` bound to candidate revision/patch digest with truncated log excerpt |
| Gate outcome | `agent_run_events` (`run.review_ready` or `run.blocked`) |
| Human approval | `agent_review_approvals` actor/candidate digest; invalidated on candidate change |
| Publication | `agent_publications` PR number/URL/head SHA/status + events; no merge writes |
| Recovery | reconciliation fields/events for interrupted runs; publication refresh reconciles PR state |

API inspection (with `x-portal-key`):

```bash
curl -H "x-portal-key: $PORTAL_SECRET" "http://localhost:3000/api/runs/$RUN_ID?repositoryId=owner%2Frepo"
curl -H "x-portal-key: $PORTAL_SECRET" "http://localhost:3000/api/runs/$RUN_ID/events?repositoryId=owner%2Frepo"
curl -H "x-portal-key: $PORTAL_SECRET" "http://localhost:3000/api/runs/$RUN_ID/publication?repositoryId=owner%2Frepo&refresh=true"
```

## 4. Live trial boundary (not run here)

A real runner demonstration requires explicit authorization for a synthetic GitHub repository, a pinned runner CLI/provider configuration, and a reviewed worker isolation boundary (preflight + isolation check passing). Follow [`evaluation-plan.md`](./evaluation-plan.md) and [`deployment.md`](./deployment.md). Do not label synthetic replay or intercepted browser tests as live runner proof.
