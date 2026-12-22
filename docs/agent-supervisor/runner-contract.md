# Runner adapter contract (AS-04)

Implementation: `src/agent/runnerContract.js`, `src/agent/runnerAdapters.js`

Each self-hosted runner (Claude Code, Codex, OpenCode) is wrapped by one internal adapter. The adapter is selected by the supervisor from the resolved run configuration, never by the public task contract.

## Adapter surface

```js
{
  id: 'claude_code',            // stable internal id
  version: '<pinned CLI version>',
  async start(context) {
    return {
      async result() { /* RunnerResult */ },
      async cancel() { /* stop the process if still active */ }
    };
  }
}
```

### `context`

| Field | Meaning |
| --- | --- |
| `task` | Validated public task contract. |
| `run` | Durable run record (`id`, `attempt`, `base_commit`, resolved runner metadata). |
| `workspace` | Disposable checkout path pinned to `baseCommit`; no git write credentials. |
| `signal` | `AbortSignal` aborted on cancellation or lost claim. |
| `emitProgress(event)` | Persists normalized progress to the ordered run event log. |

### Progress

Allowed normalized event types: `runner.started`, `runner.message`, `runner.tool`, `runner.file_change`, `runner.question`, `runner.completed`. Unknown types normalize to `runner.message`. Progress must not mark checks passed.

### Result

`result()` resolves to:

```js
{
  outcome: 'completed' | 'needs_input' | 'blocked' | 'failed' | 'cancelled',
  summary: 'short result summary',
  resultRevision: 'candidate commit sha or null',
  patchDigest: 'sha256:... or null',
  question: 'required for needs_input',
  reason: 'failure/blocked/cancelled reason'
}
```

Outcome mapping:

| Outcome | Run transition |
| --- | --- |
| `completed` | `running -> verifying` |
| `needs_input` | `running -> needs_input` (stores question) |
| `blocked` | `running -> blocked` |
| `failed` | `running -> failed` |
| `cancelled` | `running -> cancelled` |

Missing/malformed results, start errors, and lost claims become failed runs. Repeated result delivery is deduplicated; stale events from another attempt or after a state change are ignored.

## Lifecycle notes

- The supervisor claims queued runs atomically, heartbeats active leases, and marks expired leases `interrupted`. An operator must reconcile an interrupted run before retry.
- Runner IDs and versions are resolved and persisted before queueing. A missing/disabled/not-ready runner is rejected with a reason and requires a new deliberate operator choice; there is no silent fallback or switching runner within an attempt.
- Repository runner settings are updated through `PUT /api/repositories/:repositoryId/runner-settings`; only configured repositories and authenticated portal operators are allowed, defaults must be enabled, and unsupported/secret fields are rejected.
