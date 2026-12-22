# Smart routing and controlled fallback (AS-36–39)

Smart routing is an **opt-in later milestone**. It defaults to `off`; the repo-default and explicit operator selection workflow remains authoritative.

## Evidence (AS-36)

`GET /api/repositories/:repositoryId/routing-evidence` aggregates per-runner runs:

- elapsed time (average, sample count, explicit unknown count)
- latest required-check outcomes and pass rate
- review rework attempts/rate (attempts after the first or follow-up runs)
- cost known total/count and explicit unknown count/status (`known`, `partial`, `unknown`)

Evidence includes a caution that it is observational and may use non-representative tasks. One successful run is never treated as proof a runner is best.

## Policy and recommendation (AS-37)

Settings API: `GET/PUT /api/repositories/:repositoryId/routing-settings` with body:

```json
{
  "mode": "off | recommend | automatic",
  "policy": {
    "version": 1,
    "preferredOrder": ["codex", "claude_code"],
    "rules": [
      { "runnerId": "opencode", "when": { "pathPrefix": "billing/" } },
      { "runnerId": "codex", "when": { "checkProfileId": "node-api", "maxAcceptanceCriteria": 3 } }
    ],
    "fallback": {
      "enabled": false,
      "requireApproval": true,
      "maxAttemptsPerTask": 2,
      "maxCostUsdPerTask": null,
      "allowedFailureReasons": ["timeout", "runner_failed"],
      "deniedRunners": [],
      "shareContext": []
    }
  }
}
```

- Rule conditions: `checkProfileId`, `pathPrefix`, `minAcceptanceCriteria`, `maxAcceptanceCriteria`, `taskReferencePattern`. Rules run in order; first matching eligible runner wins, then `preferredOrder`, then repo default/first eligible.
- Ineligible runners (disabled, not configured, not ready, or denied by policy) are excluded before ranking.
- `POST /api/repositories/:repositoryId/routing-recommendation` with `{ task }` returns `{ recommendation: { runnerId, reason }, policyVersion, eligibleRunners, excluded }` without launching or persisting a run.
- In `recommend` mode the launch still uses the repo default; the operator accepts by selecting the runner explicitly or overrides it.

## Opt-in automatic selection (AS-38)

In `automatic` mode, a launch without explicit `runnerSelection` uses the policy recommendation and records:

- `runner_selection_source = routing_policy`
- `routing_policy_version`
- `routing_reason`
- `routing_recommendation`

The values are persisted on the attempt and included in the `run.created` event. Manual operator selection (`manual_override`) always wins. If no recommendation is available, the repo default remains the fallback and no silent switch happens within an attempt.

## Controlled fallback (AS-39)

`POST /api/runs/:id/fallback` with `{ actor, nextRunnerId, approved: true }`:

- Prior attempt must be stopped/failed/blocked/cancelled, or reconciled if `interrupted`.
- Policy `fallback.enabled` must be true; if `requireApproval !== false`, `approved: true` and an `actor` are required.
- `terminal_reason` must be in `allowedFailureReasons`.
- `nextRunnerId` must differ from the failed attempt, not be in `deniedRunners`, and be enabled/configured/ready.
- `maxAttemptsPerTask` and optional `maxCostUsdPerTask` are enforced. Configured cost budget rejects attempts with unknown prior cost instead of assuming zero.
- No active attempt may exist for the task (prevents concurrent duplicate work).
- A fallback creates a distinct queued attempt with `parent_run_id`, `runner_selection_source = fallback`, routing metadata, and a `fallback.created` event on the prior attempt.
- Context sharing is explicit via `fallback.shareContext` (`previousSummary`, `previousQuestion`, `issueSnapshot`); unshared private output is not passed to the new provider.
