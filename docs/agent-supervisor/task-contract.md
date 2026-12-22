# Public task contract (AS-04)

Implementation: `src/agent/taskContract.js`

The public task contract is versioned and intentionally runner/provider-agnostic. Runner selection, CLI versions, credentials, and model/provider settings are stored on the run and are never part of the public contract. Unknown fields (including `runnerId`, `providerId`, `model`, `apiKey`, etc.) are rejected.

## Version 1

```json
{
  "contractVersion": 1,
  "repositoryId": "acme/permits",
  "taskReference": "permit-contact-preference",
  "issueReference": null,
  "acceptanceCriteria": [
    "Reject an empty permit type",
    "Keep the API response in sync with OpenAPI"
  ],
  "approvedScope": {
    "summary": "Permit form validation and response contract",
    "paths": ["src/forms/", "openapi.yaml"],
    "outOfScope": ["billing"]
  },
  "checkProfile": { "id": "node-api", "version": 1 },
  "baseCommit": "45d04b4"
}
```

| Field | Required | Notes |
| --- | --- | --- |
| `contractVersion` | Yes | Must be `1`. |
| `repositoryId` | Yes | Must match a server-configured repository ID. |
| `taskReference` | Conditional | Internal stable reference. Defaults to `issueReference` when omitted. |
| `issueReference` | No | GitHub issue reference for a linked or newly created issue; `null`/omitted for an internal task. |
| `issueSnapshot` | No | Frozen issue snapshot (`url`, `title`, `body`, `fetchedAt`); requires `issueReference`. |
| `acceptanceCriteria` | Yes | Non-empty array of non-empty strings. |
| `approvedScope` | Yes | `summary`, optional `paths`, optional `outOfScope`. |
| `checkProfile` | Yes | `{ id, version }` with positive integer version. |
| `baseCommit` | Yes | 7–40 character hex SHA. |
| `taskReference`/`issueReference` | At least one | Internal tasks use `taskReference` only. |

## Internal tasks and GitHub issues

Agent Supervisor is the planning and run home for epics, stories, tasks, dependencies, and runs. GitHub remains the home for code and PRs.

- **Internal is the default.** A new task, an epic breakdown, or starting a run must never automatically create GitHub issues.
- A task can optionally **link an existing GitHub issue** (`issueReference` + snapshot).
- A task can optionally **create a GitHub issue** after an explicit preview and publish action; the resulting issue is linked back to the task. Publishing is an operator action, not a side effect of planning or launching.
- An **internal** task may still have dependencies, run an agent, and publish a draft PR without a GitHub issue.

See `docs/agent-supervisor/work-items.md`.
