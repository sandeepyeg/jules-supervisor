# Handoff 01 — Foundation (AS-01–08, AS-31–32)

Branch: `feature/agent-supervisor-foundation` from `main` at `45d04b4`.

Repo-level plan tracker: [`PLAN.md`](../../PLAN.md).

## Checkbox coverage

- [x] **AS-01 Inventory** — `docs/agent-supervisor/inventory.md`
- [x] **AS-02 Baseline** — `docs/agent-supervisor/baseline.md` (104 tests: 98 pass, 6 fail; exact names recorded; release-blocking assessment recorded)
- [x] **AS-03 Migration decision** — `docs/decisions/0001-agent-supervisor-migration.md`
- [x] **AS-04 Contract** — `src/agent/taskContract.js`, `src/agent/runnerContract.js`, `docs/agent-supervisor/task-contract.md`, `docs/agent-supervisor/runner-contract.md`
- [x] **AS-05 Persistence** — additive tables in `src/db/schema.sql` (`agent_runs`, `agent_run_events`, `agent_check_results`, `repository_runner_configs`), repository in `src/agent/runRepository.js`, mock query support in `src/db/connection.js`; legacy `tasks` and `jules_session_id` unchanged
- [x] **AS-06 State transitions** — `src/agent/runStates.js`, `src/agent/runEngine.js`; invalid transitions, stale events and repeated delivery covered by tests
- [x] **AS-07 Claim and recovery** — atomic conditional claim, worker lease heartbeat, expired lease → `interrupted`, explicit reconciliation before retry, duplicate launch rejected; worker in `src/agent/runWorker.js`
- [x] **AS-08 Read API** — `src/api/runs.js` mounted in `server.js`; authorized run summary, list and paginated ordered event history scoped to configured repositories; cross-repository access returns 404/403
- [x] **AS-31 Repository runner configuration** — `src/agent/runnerConfig.js`, `src/api/repositories.js`; enabled set + default, authorized updates only, default must be enabled, unknown/secret fields rejected, no secrets in response
- [x] **AS-32 Resolve a run** — `launchRun` / `resolveRunnerSelection` in `src/agent/runEngine.js` and `src/agent/runnerConfig.js`; explicit override then repo default, persisted before queueing, unavailable runners rejected without fallback, default changes affect future runs only

## Modules added/changed

- Added: `src/agent/taskContract.js`, `runStates.js`, `runnerContract.js`, `runnerRegistry.js`, `runnerConfig.js`, `repositoryAccess.js`, `runRepository.js`, `runEngine.js`, `runWorker.js`, `runnerAdapters.js`, `runPresenter.js`
- Added: `src/api/runs.js`, `src/api/repositories.js`
- Changed: `server.js`, `src/db/schema.sql`, `src/db/connection.js`, `scripts/schema.sql`, `.env.example`, `README.md`
- Added docs: `docs/agent-supervisor/*`, `docs/decisions/0001-agent-supervisor-migration.md`
- Added tests: `tests/agentContracts.test.js`, `tests/agentRunLifecycle.test.js`, `tests/agentRunnerSelectionAndApi.test.js`, `tests/helpers/fakeRunner.js`

## Tests run

- New Agent Supervisor tests: **31 tests, 31 pass** (`agentContracts`, `agentRunLifecycle`, `agentRunnerSelectionAndApi`).
- Full suite: **135 tests, 129 pass, 6 fail** — same 6 failures as baseline (4 individual tests + 2 parent suites); no new failures introduced.

## Remaining failures (pre-existing baseline)

- `Conflict Handling and Task Rework Suite` / `unresolved conflict triggers smart AI resolution and keeps PR open`
- `Jules Supervisor Upgrade Safety Requirements` / `PR targeting main is blocked and Jules receives correction`
- `Jules Supervisor Upgrade Safety Requirements` / `bounded revision loop: posts GitHub feedback each round, then escalates to a human after the cap`
- `Jules Supervisor Upgrade Safety Requirements` / `GET /api/status/metrics reports AI call/retry counts and escalated task count`

## Not verified / next slices

AS-09–30 and AS-33–39 remain unchecked. Runner readiness in this foundation defaults to not-configured/not-ready until the shared preflight and real adapters (AS-09–10, AS-33–34) are installed. Verification/review gate (AS-12–13) and live Claude smoke (AS-14) are not implemented yet.
