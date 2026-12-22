# Baseline test run (AS-02)

Command: `npm test` on clean `feature/agent-supervisor-foundation` at `45d04b4` (2026-12-21).

## Result

- Tests: **104**
- Passed: **98**
- Failed: **6** (4 individual test failures plus 2 parent suites reported as failed by Node's test runner)
- Cancelled / skipped: **0**

## Failing tests

1. `Conflict Handling and Task Rework Suite` (parent suite)
2. `unresolved conflict triggers smart AI resolution and keeps PR open` (`tests/conflictRework.test.js`)
   - Expected task status `running`, received `pr_open`.
3. `Jules Supervisor Upgrade Safety Requirements` (parent suite)
4. `PR targeting main is blocked and Jules receives correction` (`tests/safety.test.js`)
   - Expected a Jules correction prompt containing `Your PR targets main. Retarget the PR to feature/phase-10.`
5. `bounded revision loop: posts GitHub feedback each round, then escalates to a human after the cap` (`tests/safety.test.js`)
   - Expected 2 revision rounds before escalation, received 1.
6. `GET /api/status/metrics reports AI call/retry counts and escalated task count` (`tests/safety.test.js`)
   - Expected escalated task count 3, received 2.

## Release-blocking assessment

| Failure | Impact | Classification |
| --- | --- | --- |
| PR targeting `main` is blocked and Jules receives correction | Wrong-target merge protection and correction path | **Release-blocking for the legacy safety path**; must be fixed before cutover if legacy poller remains enabled. |
| Unresolved conflict triggers smart AI resolution and keeps PR open | Conflict rework / task status progression | **Release-blocking for legacy phase flow**; investigate before cutover. |
| Bounded revision loop escalates after cap | Bounded AI rework and human escalation | **Release-blocking for legacy review flow**; investigate before cutover. |
| Status metrics escalated task count | Observability only | Non-blocking; track separately. |

These failures are pre-existing at public baseline and are not caused by the Agent Supervisor foundation changes. Cutover must either fix them or keep the legacy poller disabled for launch.
