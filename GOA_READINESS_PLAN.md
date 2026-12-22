# Agent Supervisor: safety, validation, and GoA readiness plan

Status: corrective review gate section 13 implemented on review target `78f9925`: R1 exact branch identity and R2 lease renewal/fencing with their regression suites pass, MySQL 8 integration passes, evidence updated in `docs/agent-supervisor/stabilization-results.md`, and `GOA_READINESS_PLAN.md` is included in the handoff. **M5 remains blocked pending explicitly authorized synthetic repository/runner/provider isolation scope.**

Prepared from repository inspection on 2026-12-22. Inspection base: `317c667` (`main`). Plan branch: `codex/goa-readiness-plan`. Recheck the current checkout before using these observations; line numbers and dependencies can change.

The original findings, implementation checklists, and commands below describe the initial work specification; unchecked historical items do not mean that work must be repeated. Section 13 is the current corrective handoff and supersedes earlier completion assumptions. Use `docs/agent-supervisor/stabilization-results.md` for implementation evidence and record the corrective results there as well.

## 1. Goal and execution boundary

Make the existing project a reliable, explainable demonstration for the Government of Alberta Intermediate Harness Engineer position. The immediate instruction is: **fix safety gaps first, run the tests, and fix failures before adding anything else.**

This file is the implementation specification for the next agent. Read `AGENTS.md` before changing code. Use ESM and explicit `.js` extensions. Preserve existing user changes and historical Jules records.

Execute milestones M0 through M3 first. M4 through M7 describe the remaining readiness work and its dependencies; they are not permission to skip a failing safety/test gate or to begin unrelated feature work. Complete the immediate stabilization handoff before starting that later backlog.

Do not launch real agents, send real Telegram messages, create issues/PRs, push branches, merge code, or deploy externally as part of automated tests. Use intercepted HTTP, fake CLIs, temporary repositories, and a disposable test database. A later live demonstration needs a specifically authorized synthetic repository and reviewed worker boundary. Merely running unit tests does not require additional confirmation.

No new agent providers, RAG, MCP integrations, multi-tenancy, identity platform, planning features, or broad framework rewrites belong in this stabilization pass.

## 2. Hiring context and evidence standard

Primary sources:

- [Official posting: Intermediate Harness Engineer, requisition 90564](https://jobpostings.alberta.ca/job/Edmonton-Intermediate-Harness-Engineer/609006717/).
- [Detailed position description](https://mydocs.wfd.alberta.ca/media/tjrhzgro/intermediate-harness-engineer_jd.pdf).
- [APS competency model](https://www.alberta.ca/system/files/custom_downloaded_images/psc-alberta-public-service-competency-model.pdf).
- [Application resources](https://www.alberta.ca/job-application-resources).

The posting lists a closing date of January 4, 2027. Recheck the official source before relying on that date. Relevant evidence includes a working harness, validated AI-assisted development, full-stack delivery, testing, CI/CD, operational judgment, and clear explanation of trade-offs. The public documents are not a competition-specific numerical scoring sheet.

Maintain a strict distinction between implementation inspected, automated tests passed, actual database integration passed, real runner execution observed, and production experience. Do not describe synthetic replay or HTTP-intercepted browser tests as live end-to-end proof. A portfolio cannot independently establish the applicant's education, years of experience, or interpersonal competencies.

## 3. Repository map

| Area | Entry points |
| --- | --- |
| Startup and background loops | `server.js` |
| Legacy review/merge decisions | `src/core/prReviewer.js`, `src/core/config.js` |
| Legacy phase completion/chaining | `src/core/poller.js`, `src/core/phaseLifecycle.js` |
| Legacy GitHub operations | `src/services/github.js` |
| Manual legacy task actions | `src/api/tasks.js`, `src/core/sessionHandler.js` |
| New run lifecycle | `src/agent/runStates.js`, `runEngine.js`, `runWorker.js` |
| New verification/publication | `src/agent/verification.js`, `reviewGate.js`, `publication.js`, `publicationPolicy.js` |
| Check definitions/execution | `src/agent/checkProfiles.js`, `checks.js`, `openapiContractCheck.js` |
| Runner and workspace boundaries | `src/agent/adapters/`, `workspace.js`, `sandbox.js`, `preflight.js`, `isolationCheck.js` |
| Persistence | `src/db/connection.js`, `src/db/queries.js`, `src/db/schema.sql`, `scripts/schema.sql` |
| Backend test suites | `tests/*.test.js` |
| Vue application/test setup | `web/src/`, `web/tests/`, `web/e2e/`, `web/vite.config.ts`, `web/playwright.config.ts` |
| Runtime/setup docs | `.env.example`, `README.md`, `docs/agent-supervisor/` |
| Packaging | `package.json`, `web/package.json`, both lockfiles, `Dockerfile`, `docker-compose.yml` |

## 4. Findings: verified versus still to investigate

### Verified by reading current code

1. `BLOCK_HIGH_RISK_AUTO_MERGE_TO_PHASE_BRANCH` defaults to false in both initial config and `reloadConfig()`. `.env.example` also sets false. This conflicts with the mandatory high-risk block in `AGENTS.md`.
2. `AUTO_MERGE_WITH_NOTES` defaults to true. The revision-exhaustion branch in `prReviewer.js` merges rejected work without applying the ordinary auto-merge toggle, risk, and check conditions.
3. The ordinary merge path accepts `checksStatus !== 'failing'`; unknown evidence can permit a merge. `getPRChecks()` can classify zero check runs as success and does not explicitly treat every unsuccessful conclusion as blocking.
4. `github.mergePR()` unconditionally blocks `main`, but its service-level guard does not consistently include `master` and `develop`. Its expected-base argument is optional, and the merge request is not pinned to the reviewed head SHA.
5. `github.mergeBranch()` only blocks `main` when `NEVER_MERGE_TO_MAIN` is true. That is a direct protected-branch bypass if the flag is false.
6. In `poller.js`, `CREATE_FINAL_DRAFT_PR` invokes `github.mergeBranch()` on phase completion. Its name promises draft creation while its implementation directly merges branches. The catch/log path does not make the attempted write safe.
7. `tests/safety.test.js` explicitly expects a high-risk PR to auto-merge under permissive configuration. Existing green results would not establish compliance with `AGENTS.md`.
8. The new publication path blocks `main`, `master`, and `develop`, and requires review approval bound to a candidate. Preserve this stronger behavior.
9. The root test script uses POSIX environment assignment. The current shell is PowerShell. `test:all` runs Playwright without first building `web/dist`, although Playwright starts Vite preview.
10. Backend and frontend dependencies were absent at inspection. No tests have been run in this session. `.github/` was absent.
11. Private browser scenarios in `web/e2e/` use intercepted API responses. Backend runtime tests use fake CLIs and an in-memory database.
12. Compose maps `8084:8084`, while `.env.example` defaults to `PORT=3000`. The Dockerfile neither builds the Vue app nor supplies a complete worker runtime.
13. The built-in sandbox implementation targets macOS `sandbox-exec`. `runCommandCheck()` refuses unsandboxed verification outside automated tests, so documenting only an external Linux account/container does not prove that verification can execute there.

### Investigate with focused reproductions; do not report as established exploits

- `publication.js:requiredChecksForRun()` catches unresolved profiles and returns null; `reviewGate.js:evaluateReviewGate()` can infer requirements from existing evidence. Determine whether a missing profile, optional-only evidence, removed required check, or changed definition can permit approval/publication incorrectly.
- Recheck current profile requirements at approval/publication and all API entry points. A verification-only integrity check may not establish the safety of every later action.
- Inspect publication concurrency and candidate-change races, existing compare-and-swap behavior, and ambiguous GitHub response reconciliation before proposing a database redesign.
- Inspect API-triggered verification lease ownership before treating overlapping verification as safe.
- Inspect whether paginated GitHub checks/files and duplicate check names can produce incomplete evidence. Record limitations; close any reproduced merge bypass within the safety pass.
- Inspect test environment initialization and outbound HTTP fallbacks so the test flag cannot accidentally trigger real network traffic or read production `.env`.

## 5. Non-negotiable safety contract

1. Never automatically merge to `main`, `master`, or `develop`. Neither AI approval nor an environment flag may override this boundary. Also reject any actual configured protected/default target discovered during integration; do not silently reinterpret a protected branch as a phase branch.
2. A legacy task merge is permitted only into its explicitly validated phase branch. The target must exist in phase metadata, be non-empty and non-protected, and match fresh PR metadata.
3. High-risk changes always require human review. Setting the legacy high-risk flag false must not bypass the repository policy. Do not introduce a new override.
4. Rejected work, remaining blockers, exceeded revision limits, and absent/unavailable verification evidence never become grounds to auto-merge.
5. If low-risk legacy auto-merge remains enabled, it requires the explicit existing toggle, affirmative review, affirmative check evidence, compatible PR state, exact target, and the same reviewed head SHA at merge time. Unknown, pending, cancelled, errored, or incomplete evidence must block automation.
6. Completing a phase must not automatically merge that phase into a final/base branch. A human creates the final PR and performs the final merge, as required by `AGENTS.md`. Do not replace the accidental merge with automatic final-PR creation.
7. The new workflow continues to publish draft PRs only after current verification and explicit human approval of the exact artifact. It gains no merge endpoint.
8. Blocking persists a useful status/reason and alerts the operator through the existing mechanism without notification spam. Notification failure must not turn a block into permission.
9. Do not label a task merged or release dependent tasks unless GitHub actually confirms a merge. Detect already-human-merged PRs through existing reconciliation, subject to branch validation.
10. Tests never weaken these rules for convenience. Use low-risk filenames for positive merge tests and assert that forbidden write requests never occur.

## 6. M0 — Establish a controlled baseline

- [ ] Read `AGENTS.md`, this plan, and current git status/diff. Use a `codex/` implementation branch; do not overwrite user work or auto-merge the branch.
- [ ] Record commit, OS, Node/npm versions, and whether a browser and Docker are available. Node at inspection was 24.18.0; confirm dependency engine requirements rather than assuming the README's Node 20 claim is sufficient for current frontend tooling.
- [ ] Create `docs/agent-supervisor/stabilization-results.md` for commands, concise results, failures, fixes, and outstanding limits. Do not store keys, real `.env`, personal home paths, or full sensitive logs.
- [ ] Install locked dependencies with `npm ci` and `npm ci --prefix web`. Do not regenerate lockfiles or upgrade packages unless a reproduced compatibility/security problem requires it.
- [ ] Use test mode before module imports. Do not start normal `server.js` against production settings merely to test imports.
- [ ] Run the existing focused safety suites once to record their actual baseline. Document any unsafe expectations that currently pass. A short baseline run is allowed before edits; it is not a gate permitting later feature work.

PowerShell baseline commands from the repository root:

```powershell
node --version
npm --version
npm ci
npm ci --prefix web
$env:NODE_ENV = 'test'
$env:JULES_SUPERVISOR_TEST = '1'
node --test --test-force-exit tests/safety.test.js tests/phaseChaining.test.js tests/reviewerOverhaul.test.js
```

Use a dedicated tool shell/process for test variables or restore prior values afterwards. These commands describe the current Node test runner approach; if Node/version incompatibility prevents execution, fix the launcher in M2 and record that infrastructure failure accurately.

Deliverable: baseline results with exact failures or an explicit statement that permissive tests passed. Do not claim a known runtime failure without executing it.

## 7. M1 — Close safety gaps, with regression tests

### S1. Align configuration with mandatory policy

Files: `src/core/config.js`, `.env.example`, relevant README sections, config/safety tests.

- [ ] Make initial config and `reloadConfig()` produce the same safe behavior.
- [ ] Keep task auto-merge off by default. Make high-risk blocking mandatory, including when an old deployment explicitly sets the old flag to false.
- [ ] Retire `AUTO_MERGE_WITH_NOTES` as a merge capability. Old true values must not revive rejected-work merging. Remove dead imports/branches; document deprecated variables rather than leaving misleading switches.
- [ ] Treat `NEVER_MERGE_TO_MAIN=false` as incapable of disabling protected-target guards. Preserve exported names only where compatibility requires them, with truthful descriptions.
- [ ] Test missing, true, and false legacy values, including reload behavior. Restore environment between cases.

Acceptance: no supported setting permits high-risk or protected-target auto-merging.

### S2. Remove merge-on-rejection; require positive evidence

Files: `src/core/prReviewer.js`, `src/services/github.js:getPRChecks()`, `tests/safety.test.js`, related reviewer/system tests.

- [ ] Replace revision-exhaustion merging with the existing human escalation behavior, regardless of the old notes flag. Persist `pr_open`/escalation or the existing appropriate blocked representation without schema churn.
- [ ] Ensure high-risk approved work triggers a blocked/manual-review notification and stays unmerged, rather than being recorded as ordinary low-risk readiness with escalation cleared.
- [ ] Require `checksStatus === 'passing'` for remaining low-risk automatic merging. Keep review verdict separate from execution evidence; model text saying tests exist is not a CI pass.
- [ ] Correct empty/no-CI, failed requests, missing SHA, cancelled/stale/startup-failed/unknown conclusions, and pending check handling. Define deliberate semantics for neutral/skipped results and combined statuses; absence must not become success. An unresolved API channel must not silently supply affirmative evidence.
- [ ] Preserve bounded revisions, cache-by-head behavior, and notification deduplication. Policy and CI must be re-evaluated even on a cached AI verdict.
- [ ] Inspect check/file pagination as part of correctness. If not completely supportable in this pass, fail closed for incomplete evidence and document it.

Acceptance: rejected, high-risk, unknown-evidence, or currently failing candidates produce zero merge writes and never unblock downstream tasks.

### S3. Protect low-level GitHub writes and reviewed revisions

Files: `src/services/github.js:mergePR()/mergeBranch()`, reviewer callers, focused service tests.

- [ ] Enforce shared protected-target semantics across service and orchestration layers. A small shared policy utility is acceptable; avoid a larger framework.
- [ ] Require a non-empty explicit expected target for task merges and validate the fresh PR against it. Reject missing or protected targets before writes; compare protection case-insensitively without rewriting legitimate branch names.
- [ ] Carry the reviewed head SHA through the merge path. Compare fresh metadata and send the reviewed SHA as the GitHub merge API precondition. A changed head requires new review/checks; never silently retry against a newer SHA.
- [ ] Only persist merged state on a successful, confirmed merge response. A 2xx response with `merged: false`, a conflict, or an ambiguous network error does not establish success.
- [ ] Make direct branch-merge protection unconditional, independent of config. Preserve legitimate explicitly tested non-protected helper behavior if still needed, but remove accidental automatic final merge callers in S4.
- [ ] Test helpers directly so an alternate caller cannot bypass reviewer-only guards.

Acceptance: protected/missing/mismatched base and changed-head cases produce no successful write or merged state; one valid low-risk phase merge remains supported if explicitly enabled.

### S4. Correct phase completion side effects

Files: `src/core/poller.js`, `src/core/phaseLifecycle.js` as needed, `tests/phaseChaining.test.js`, `tests/phaseLifecycle.test.js`, `tests/safety.test.js`, setup/cutover docs.

- [ ] Remove the `CREATE_FINAL_DRAFT_PR` block that calls `mergeBranch()`. Completion only records status and informs the developer of the manual final-PR/merge step.
- [ ] Do not automatically call `createDraftPR()` as a substitute: `AGENTS.md` reserves final PR creation and merge to a human.
- [ ] Preserve historical records and valid phase bookkeeping. Review dependency chaining so it cannot claim a parent contains code that was never merged; test dependent-phase base selection explicitly.
- [ ] Keep ordinary phase branch creation from an authorized base distinct from automatic merging into that base. Do not break legitimate read/branch-creation behavior as a side effect.
- [ ] Fix README/cutover claims that neither workflow ever merges: legacy low-risk task-to-phase merging may remain explicitly enabled, whereas final merges and new workflow merges remain manual.

Acceptance: completed/failed phases, with either value of the old flag, never call `/merges` or create a final PR automatically. Dependencies do not incorrectly advance on an unmerged/blocked task.

### S5. Regression protection for the new review/publication gate

Files: `src/agent/reviewGate.js`, `publication.js`, `checkProfiles.js`, `verification.js`, corresponding API routers and `tests/agentVerificationGate.test.js`, `agentGitHubFlow.test.js`, `agentRunnerSelectionAndApi.test.js`.

- [ ] Reproduce the profile-resolution/evidence-inference questions in section 4. Fix any demonstrated fail-open path before declaring the safety pass complete.
- [ ] Resolve required checks from a trusted current versioned definition at approval/publication. If that definition is missing/invalid or has no required safety checks, block instead of inferring a permissive subset solely from stored check rows.
- [ ] Required evidence must cover the current candidate and required check set. Test absent, failed/error, stale, optional-only, and changed-profile evidence.
- [ ] Preserve rejection of protected publication bases, scope violations, altered artifacts, absent/stale approvals, unauthorized repository access, and duplicate publication.
- [ ] Review existing concurrent publication/retry handling. Add a focused reproduction if a race is suspected; implement the smallest atomic guard if the reproduction shows duplicate/incorrect writes. Document remaining distributed-system limitations honestly.
- [ ] Ensure an invalid profile/approval request results in a useful error and zero GitHub writes.

Acceptance: no approval/publication succeeds by omitting required evidence or reusing another candidate's approval; the legitimate verified, approved draft path still passes.

### Minimum regression matrix

Use isolated fixtures and intercept merge/publication writes. Parameterize where practical; reuse existing suites rather than duplicating them.

| Scenario | Expected result |
| --- | --- |
| Task merge into main/master/develop, including permissive old flags | Blocked at caller and helper |
| Missing, malformed, or mismatched phase/base metadata | Blocked; no merge request |
| High-risk path detected, AI says low risk | Manual review, no automatic merge |
| AI flags high risk, filename appears ordinary | Manual review, no automatic merge |
| High-risk block flag missing/true/false | Same mandatory block |
| Rejected at revision limit; notes flag true | Escalation, no merge/unblock |
| Approved low-risk, auto-merge false | Ready for human review, no merge |
| Approved low-risk, enabled, affirmative CI, exact head/base | Only valid phase merge |
| CI missing/unknown/pending/error/cancelled or incomplete | No automatic merge |
| Head changes after review, including before final write | Block/precondition rejection |
| HTTP success but GitHub says merged false | No local merged status |
| Phase completes with final-draft flag true/false | No automatic final PR or branch merge |
| Notification fails or repeats | Safety unchanged; bounded notifications |
| New candidate invalidates approval | Reverification/reapproval required |
| Required profile unavailable or only optional check passes | Approval/publication blocked |
| Duplicate/ambiguous publication retry | Reconcile existing PR; no duplicate |

Update existing permissive tests with an explicit rationale. Do not delete whole suites, rename failing scenarios to skip them, or change high-risk fixtures into low-risk ones where high-risk behavior is the point of the test. Positive low-risk scenarios may need genuinely low-risk fixture paths because `detectRisk()` deliberately treats `env`, `config`, and other sensitive names as high risk.

## 8. M2 — Make test commands portable and fix the full suite

Files: `package.json`, optional small ESM launcher under `scripts/`, `web/package.json`, `web/playwright.config.ts`, test fixtures/helpers when necessary.

- [ ] Run focused regressions after each safety change; finish S1-S5 before unrelated improvements.
- [ ] Make `npm test` work from PowerShell and the documented CI shell. Prefer a small Node launcher or another justified minimal solution that sets test variables before imports, discovers test files without shell expansion assumptions, forwards exit codes/signals, and accepts focused-test selection if needed.
- [ ] Prevent test mode from loading production `.env`, launching real CLIs, or falling through to live GitHub/AI/Telegram calls. Audit both native `fetch` and service-specific fetch wrappers; unexpected outbound calls must fail tests.
- [ ] Make `test:all` build frontend assets before preview-based E2E tests. It should work after clean dependency installation without pre-existing `web/dist`.
- [ ] Choose a documented Playwright browser dependency. Current config uses installed Chrome; either explicitly install/document that channel or use Playwright-managed Chromium consistently. Update project names/device settings truthfully.
- [ ] Run all backend tests, frontend type-check, component tests, production build, and browser tests. Classify every failure as product defect, intentionally obsolete policy expectation, fixture/mock defect, or environment/tooling problem.
- [ ] Fix root causes in small changes. Do not hide leaks/timeouts by increasing delays or assuming `--test-force-exit` proves clean shutdown. Keep its existing use if needed, but record resource-cleanup limitations and fix reproduced hangs.
- [ ] Restore env/global mocks and close test servers, database handles, child processes and timers. Preserve isolation between nested tests and files.
- [ ] If packages are truly incompatible with the chosen Node version, make the smallest compatible change and record why both manifests/locks changed. Do not run blanket audit fixes or dependency upgrades.

Canonical final commands after launcher/aggregate fixes:

```powershell
npm test
npm run web:type-check
npm run web:test
npm run web:build
npm run web:test:e2e
npm run test:all
```

Run the individual commands while diagnosing; use one final aggregate run to establish the clean result. Do not repeat expensive suites after the final passing run unless new changes or unresolved failures justify it. Install the selected browser with the matching Playwright command before E2E; document that exact command in the results and README.

Acceptance: a clean install plus documented browser setup can run `npm run test:all`; no failed or newly skipped tests, no live service credentials needed, and every changed expectation has a policy/defect explanation. An unavailable browser or registry is an unresolved environment blocker, not a pass.

## 9. M3 — Finish immediate stabilization and hand off evidence

- [ ] Confirm all safety matrix cases are represented by meaningful tests; add coverage for policy paths rather than snapshotting implementation text.
- [ ] Update `.env.example`, README and `docs/agent-supervisor/cutover.md` to accurately describe protected branches, mandatory high-risk review, unavailable-check behavior, deprecated flags, and manual final merges.
- [ ] Remove README advice suggesting the never-merge rule can be intentionally disabled in ordinary operation.
- [ ] Record exact commands, test totals, outcomes, known mock boundaries, and unresolved environment limitations in `docs/agent-supervisor/stabilization-results.md`.
- [ ] Review `git diff --check` and the final diff. Exclude secrets, temporary repos, `.env`, browser artifacts, and dependency directories.
- [ ] Report files changed, policy differences, tests executed, results, and what remains unproven. Do not claim deployment or production readiness.
- [ ] Stop feature work here and deliver this result. If blocked, state the specific missing dependency/access or unresolved defect and preserve the failure evidence.

M3 completion is the required first implementation deliverable. Do not mark later milestones complete merely because their plan exists.

## 10. Later backlog, only after the stabilization gate

### M4. CI, real persistence integration, and reproducible packaging

Depends on: M3 complete.

- [ ] Add a minimal CI workflow under `.github/workflows/` for lockfile installs, backend tests, frontend type-check/tests/build, and selected Playwright tests. Use minimal permissions, no real provider keys, and upload failure evidence without secrets.
- [ ] Add a small MySQL 8 integration suite in a disposable database, with no automatic mock fallback accepted as integration success. Cover schema initialization/reinitialization, one persisted run/event/check/approval round-trip, conditional state/claim contention, and preservation of legacy rows.
- [ ] Inspect `runSchema()` mock fallback. Integration assertions must verify real database mode; use a clearly named disposable DB and avoid existing operator databases/volumes.
- [ ] Keep schema changes additive and both schema sources consistent if a fix requires schema changes. Do not use schema-text assertions as the only persistence evidence.
- [ ] Align actual app port, Compose mapping, health check, runtime Node compatibility, and frontend build. Choose and document the supported deployment instead of claiming universal support.
- [ ] Separate web/API packaging from worker readiness claims. A container serving `/app/` is not proof that runner tools, git, provider configuration or verification isolation are ready.
- [ ] Resolve the Linux/Windows verification boundary limitation honestly: either implement/test the supported boundary as a separately scoped task, or explicitly keep live worker demonstration on a supported macOS environment. Never set test flags in a real deployment to bypass the sandbox requirement.

Acceptance: CI passes; database tests visibly use MySQL; documented clean setup serves public and authenticated routes; worker support matrix states what was actually tested.

### M5. Authorized synthetic live workflow and failure evidence

Depends on: M4, **both section 13 corrective tasks (R1 and R2) completed with passing regression tests**, and an explicitly selected synthetic GitHub repository, runner, provider configuration and tested isolation boundary. Do not infer permission to write to the user's production repository from this plan.

- [ ] Use a small fake permit application with no real client/citizen data. Confirm allowed phase branch, repository policy, check profile and worker settings.
- [ ] Run preflight and the live isolation probe in the actual worker environment. Preserve redacted results; a failure stops private/live execution.
- [ ] Demonstrate one task through normal authenticated UI/API launch, real CLI output, independent checks, human review, and draft publication. No merge.
- [ ] Demonstrate a first attempt blocked by a real API-contract mismatch despite passing ordinary tests; use a human follow-up to obtain a fresh passing candidate.
- [ ] Retain run/attempt IDs, runner/version, base commit, patch digest, check outcomes, approval/publication events, timestamps and PR link. Keep the synthetic replay clearly labelled separately.
- [ ] Confirm duplicate publication rejection and changed-candidate approval invalidation. Use deterministic automated tests for dangerous negative cases rather than trying unsafe real protected-branch writes.

Acceptance: reproducible redacted evidence for one real runner. Describe other adapters as automated-test-covered until actually exercised. Do not imply all three passed live.

### M6. Small evaluation and operational explanation

Depends on: M5, using only authorized synthetic tasks.

- [ ] Define representative tasks before collecting results: simple fix, contract mismatch, out-of-scope change, question/follow-up, interrupted worker, stale approval, and duplicate publication.
- [ ] Separate deterministic fake-runner safety tests from real-model quality trials. Record expected versus actual outcomes and human intervention.
- [ ] Use existing `routingEvidence.js` where appropriate; retain unknown cost/time values and disclose sample size/task selection. Do not infer comparative model superiority from a small observational set.
- [ ] Write a short trust-boundary/data-flow document: provider inputs, stored patches/logs, Telegram content, credential separation, approval actor limitations, retention/deletion expectations and known sandbox limits.
- [ ] Explain fixture-based OpenAPI checking limits: it validates supplied response samples, not all runtime behaviour or every OpenAPI feature. Preserve a trusted basis for checks when the candidate can edit test/fixture files.
- [ ] Document operator recovery for interrupted runs and ambiguous publication, and distinguish process-local metrics from durable run records.

Acceptance: evidence table, explicit limitations, and a useful operator walkthrough without unsupported savings/reliability claims.

### M7. Portfolio and interview handoff

Depends on: verified results from preceding milestones; may use honest partial results if the application deadline arrives first.

- [ ] Update README with a clear new-workflow entry point, concise architecture, reproducible commands, evidence links and a legacy/new behaviour table.
- [ ] Prepare a short demonstration: task contract -> agent attempt -> failed independent check -> correction -> fresh evidence -> human approval -> draft PR.
- [ ] Write a case study of the safety fixes and the Jules migration: trigger, alternatives, chosen design, regression evidence, and remaining trade-offs.
- [ ] Map actual evidence to harness architecture, validation, full-stack delivery, CI/operations, privacy and technical communication. Label synthetic/live evidence separately.
- [ ] Prepare authentic personal examples for Systems Thinking, Agility, Develop Networks and Build Collaborative Environments. Obtain genuine reviewer/user feedback if available; do not fabricate stakeholder or teamwork experience.
- [ ] Keep application work separate from repository claims: education, employment dates and required experience need the applicant's actual records. No agent should invent these or describe this prototype as government production work.

Acceptance: a reviewer can understand the purpose in two minutes, reproduce validation from the instructions, inspect one complete evidence trail, and identify the system's limits.

## 11. Implementation reporting and suggested change groups

Use focused commits if committing is part of the implementation workflow; never push/merge automatically:

1. Safety policy defaults and blocked revision exhaustion, with regressions.
2. GitHub target/head/check enforcement and phase completion corrections.
3. New-workflow fail-closed verification regressions and fixes, if reproduced.
4. Portable test setup and remaining legitimate failure fixes.
5. Stabilization documentation and final evidence.

For every failure, record: command, failing scenario, expected behaviour, observed behaviour, root cause, changed files, and passing verification. For a deliberate safety-policy test update, state the old unsafe expectation and its replacement.

Use this checkpoint table in the results file:

| Milestone | State | Evidence | Blocker/next action |
| --- | --- | --- | --- |
| M0 baseline | Recorded by implementing agent | See stabilization results | Preserve historical baseline |
| M1 safety | Corrective R1/R2 gate passed | Section 13 fixes + R1.1–R1.7 and R2.1–R2.11 regressions pass; no unresolved branch-isolation or verifier-ownership defect remains | None for M5 safety gate |
| M2 tests | Verified passing with corrective and M5 setup/Linux boundary tests | Backend 230 tests/229 pass/1 platform skip; frontend 16 pass; browser 10 pass; type-check/build pass; MySQL 6 pass; Linux container boundary integration 7 pass on Ubuntu host; `git diff --check` clean | — |
| M3 stabilization | Complete including corrective evidence | Implementation `78f9925` + corrective R1/R2 commit; `docs/agent-supervisor/stabilization-results.md` updated | — |
| M4 CI/persistence/deployment | Implemented locally; remote CI unverified | Independently rerun MySQL: 6 pass; packaging results recorded by implementing agent | Remote workflow execution not independently observed |
| M5 live workflow | Blocked by authorization, not by R1/R2 code; setup fixes and Linux container boundary validated on Ubuntu Docker host | R1/R2 acceptance, local M4 readiness, aggregate/MySQL suites, setup fixture tests and Linux container boundary integration tests pass; no authorized live workflow observed | Explicit synthetic repository, pinned runner CLI/provider config with pinned local worker image, live server/MySQL, and write-call authorization required |
| M6 evaluation/operations | Documentation partially implemented | Trust-boundary and evaluation-plan docs updated for ownership/leases | Requires M5 for real-model trials |
| M7 portfolio | Documentation partially implemented | Case study and synthetic demo walkthrough updated | Live evidence and genuine applicant examples remain |

## 12. Immediate definition of done

- [ ] All mandatory branch and high-risk rules hold even under permissive old config.
- [ ] Rejected/unknown-evidence work cannot auto-merge; revision exhaustion escalates.
- [ ] Merge writes are bound to reviewed target/head and require confirmed success.
- [ ] Phase completion cannot trigger an automatic final merge/PR.
- [ ] New verification/approval/publication gates fail closed and retain valid draft workflow.
- [ ] Updated safety regressions and the complete documented test command pass.
- [ ] No real external mutation occurred during automated validation.
- [ ] Documentation and redacted stabilization results match observed behaviour.
- [ ] No unrelated feature work was added; remaining readiness tasks are clearly deferred.

## 13. Corrective review gate — implement before M5

Review target: `78f9925`. This section contains the next implementation tasks; do not restart the original stabilization work or proceed to a live workflow first. Inspect current status to avoid overwriting another agent's changes. No production credentials, real agents, GitHub writes, Telegram sends, or deployments are needed for these fixes.

Independent review reproduced `npm run test:all` exit 0 (207 backend tests: 206 pass, 1 macOS-only skip; 16 frontend tests; successful type-check/build; 10 Chromium tests) and `npm run test:mysql` (5 pass against disposable MySQL 8). These results establish the existing baseline, not coverage of R1/R2. The reviewer did not independently rerun the image/Compose smoke or remote GitHub Actions.

### R1 — Exact branch identity for merge and reconciliation

Priority: first corrective task. Status: confirmed with a mocked HTTP reproduction.

Problem: `src/core/branchPolicy.js:branchesMatch()` lowercases both branches, and `src/services/github.js:mergePR()` does the same for actual versus expected base. With expected `feature/phase-1` and actual `feature/Phase-1`, the helper accepted the target and issued one intercepted merge PUT. These are distinct Git refs. This violates the exact phase-target requirement even though neither name is protected.

Files to inspect/change:

- `src/core/branchPolicy.js`.
- `src/services/github.js:mergePR()`.
- All `branchesMatch()` callers, particularly `src/core/prReviewer.js`, `src/core/sessionHandler.js`, `src/api/tasks.js`, and any phase-completion/dependency comparisons.
- `tests/mergeSafetyPolicy.test.js`, `tests/safety.test.js`, and existing reconciliation/manual-action tests.

Implementation requirements:

- [x] Keep protected-name classification case-insensitive (`main`, `MAIN`, `Master`, `DeVeLoP` remain protected).
- [x] Compare actual and configured/expected branch identities case-sensitively. Do not lowercase, normalize case, or silently retarget a ref. Validate configured inputs as needed without modifying a branch name returned by GitHub into a different identity.
- [x] Apply the same exact identity rule to the low-level merge guard, reviewer, automatic reconciliation, manual `mark-merged`, and any dependent-work release path that relies on phase membership.
- [x] Audit for inline case-folded branch equality rather than fixing only the shared helper. Preserve case-insensitive SHA/protected-name handling where appropriate; this task concerns branch identity.
- [x] Preserve the legitimate exact-match low-risk merge path, its reviewed SHA precondition, and existing protected-target blocks.

Required regression tests:

| ID | Scenario | Required assertion |
| --- | --- | --- |
| R1.1 | Shared helper compares `feature/phase-1` with `feature/Phase-1`, in both argument orders | False; identical spelling remains true |
| R1.2 | `mergePR()` expected base `feature/phase-1`, fresh PR base `feature/Phase-1`, otherwise valid head/state | Reject before any merge PUT; no merge success |
| R1.3 | Reviewer sees case-only wrong phase target | Block/correct through existing mocked mechanisms; no approval/merge writes or downstream launch |
| R1.4 | Automatic reconciliation sees a human-merged PR on the case-different target | Do not mark the expected-phase task merged or release its dependents |
| R1.5 | Manual `mark-merged` receives that same mismatched PR | Reject through existing API contract; no merged state or dependent launch |
| R1.6 | Mixed-case protected names with permissive legacy env values | Still blocked; exact-identity fix does not weaken protected detection |
| R1.7 | Exact matching phase target, low risk, affirmative CI, matching reviewed SHA | Existing valid merge succeeds once and sends the SHA precondition |

Acceptance: all R1 scenarios pass, with write/state assertions as well as error text. No case-only target mismatch can satisfy the phase-branch guard at any inspected entry point.

### R2 — Renew verification leases and fence stale verifier writes

Priority: second corrective task. Status: identified by code inspection; first add a deterministic failing reproduction for lease expiry/ownership loss. The full recovery race was not reproduced during the review; do not describe it as an observed production incident.

Problem: API/manual verification in `src/agent/verification.js` acquires a five-minute lease without renewing it. Several configured checks can exceed the total lease even if each check stays within its own timeout. The worker path has an outer heartbeat, but manual verification does not. `recordCheckResult()` and `finalizeVerification()` do not enforce that the submitting verifier still owns an unexpired claim. A pre-write read alone would leave a race between ownership validation and mutation.

Files to inspect/change:

- `src/agent/verification.js`: claim lifecycle, check loop, cleanup and failure paths.
- `src/agent/runEngine.js`: `heartbeatRun()`, `recordCheckResult()`, recovery/reconciliation and conditional transitions.
- `src/agent/runRepository.js`: atomic claim/check/finalization operations.
- `src/agent/reviewGate.js:finalizeVerification()`.
- `src/agent/runWorker.js`, `server.js`, and `src/api/runs.js` where verifier ownership/context is passed.
- `src/db/connection.js` mock support for any necessary conditional query; both schema sources only if a demonstrated fencing requirement needs an additive field.
- `tests/agentVerificationGate.test.js`, `tests/agentRunLifecycle.test.js`, `tests/agentRuntimeFlow.test.js`, and `tests/integration/mysql.test.js`.

Implementation requirements:

- [x] Give each active verification invocation an ownership identity that can distinguish a stale invocation from a later one, including reuse of a stable worker ID. A dedicated claim generation/token or equivalent atomic design is acceptable; justify any schema change and keep it additive.
- [x] Renew API/manual leases during verification, including while a single command is running. A heartbeat only between checks is insufficient. Use the existing heartbeat mechanism where suitable, an interval shorter than the lease, and bounded/validated timing values.
- [x] Coordinate with the existing worker heartbeat rather than letting two lease owners race. Preserve worker cancellation and lost-claim handling. Matching the same worker ID alone must not authorize two simultaneous verifiers.
- [x] Carry the verifier ownership/fencing context through both passing and blocking evidence paths, including `candidate-integrity` and `file-scope` failures.
- [x] Make check insertion and final state transition conditional on current ownership, `verifying` state, live lease, and the expected candidate/attempt as applicable. Enforce the condition atomically in the database (transaction/conditional write), not solely with a JavaScript check followed by an unconditional insert/update.
- [x] On heartbeat failure, expiry, cancellation or ownership loss, stop scheduling checks and abort in-flight command execution where supported. Regardless of child termination timing, stale results must not create new accepted evidence, mark review-ready/blocked, clear the new owner's claim, or emit a success event.
- [x] Make recovery respect a renewed lease atomically: a recoverer using an old lease snapshot must not interrupt a verifier whose renewal won the race.
- [x] Stop renewal timers and dispose cancellation listeners on success, block, exception and cancellation. Error cleanup may release only the same claim generation still owned by that invocation. Prevent overlapping asynchronous heartbeat calls and wait/coordinate cleanup so late renewals cannot mutate a finished or reclaimed run.
- [x] Preserve structured API conflicts and useful run events. Keep any internal test/helper entry points deliberate; do not permit public payloads to impersonate a worker/verifier or bypass fencing.

Required regression tests (fake CLIs, injected clock/barriers or short bounded leases; do not wait five minutes):

| ID | Scenario | Required assertion |
| --- | --- | --- |
| R2.1 | API/manual check runs longer than its initial test lease while renewal is healthy | Lease advances during the command; recovery does not interrupt it; one successful finalization |
| R2.2 | Two checks each fit a lease but their total duration exceeds the initial lease | Renewal spans the entire verification; correct evidence and one final state |
| R2.3 | Renewal fails or lease expires during an in-flight check | No later accepted check evidence or finalization; useful conflict/failure; command cancellation observed where supported |
| R2.4 | Verifier A loses ownership, B acquires a new claim, then A's delayed result returns | A cannot insert evidence, finalize, clear/renew B's claim, or emit review-ready/blocked success |
| R2.5 | Stable worker ID is reused across two verification invocations | Stale invocation remains fenced; same string ID does not authorize overlap or stale writes |
| R2.6 | Ownership changes between validation and check insert/final transition | Conditional write/transaction rejects it, not merely a preceding read |
| R2.7 | Recovery read races with successful heartbeat renewal | If renewal wins, stale recovery cannot interrupt the live claim |
| R2.8 | Ownership lost before candidate-integrity/file-scope blocking result | Stale verifier cannot block the new owner's run or clear its claim |
| R2.9 | Success, failed checks, thrown command/setup error, and cancellation | Timers/listeners cleaned; no writes after return; only owned claims released |
| R2.10 | Existing normal worker-driven verification | Still passes with heartbeat/claim identity correctly forwarded and no duplicate finalization |
| R2.11 | Real MySQL ownership contention and stale evidence/finalization attempt | Exactly one owner accepted; stale mutation affects zero rows/no evidence; rollback/connection cleanup verified |

Use synchronization barriers to control race order rather than arbitrary sleeps. For MySQL coverage, exercise the real repository operations against the existing disposable `jules_supervisor_it_*` database. Do not make the in-memory mock the only evidence that a conditional write is atomic. Verify both passing and blocking final transitions are fenced.

Acceptance: a healthy long verification retains its lease; an expired/stale verifier cannot mutate evidence or status; reused worker IDs do not defeat ownership; all timers and child commands are cleaned up; existing verification/publication behavior still works.

### Corrective validation, reporting, and release gate

Implement R1 and R2 as separate reviewable change groups. Add reproductions first and record their failures, then fix the underlying code. Update existing assertions only when the stronger policy requires it; no skipped tests or blanket timeout increases to obtain green results.

- [x] Run focused tests while implementing, for example:

```powershell
npm test -- tests/mergeSafetyPolicy.test.js tests/safety.test.js
npm test -- tests/agentVerificationGate.test.js tests/agentRunLifecycle.test.js tests/agentRuntimeFlow.test.js
```

- [x] After both fixes, run `npm run test:all`, `npm run test:mysql`, and `git diff --check`. Keep the existing documented browser setup. Record actual totals rather than assuming the old totals still apply after adding tests.
- [x] Update `docs/agent-supervisor/stabilization-results.md` with R1/R2 root causes, implementation, reproduction/regression results, MySQL evidence, timer/ownership limits, commands and final outcomes. Update trust-boundary/operator docs if claim or recovery behavior changes.
- [x] Update this plan's checkpoint table and the corrective checklist with observed evidence; do not mark the gate passed because code was merely added.
- [x] Include `GOA_READINESS_PLAN.md` in the repository handoff. It was untracked during review; it must not be silently omitted from the implementing agent's deliverable.
- [x] Final handoff names the changed files, confirms zero live external mutations, and distinguishes local test evidence from unexecuted remote CI and M5.

**M5 entry gate:** R1 and R2 acceptance criteria plus the full aggregate and MySQL suites pass, evidence is updated, and no unresolved branch-isolation or verifier-ownership defect remains. Then resume M5 prerequisites from section 10; passing this corrective gate does not itself authorize real provider calls, GitHub mutations, or deployment.
