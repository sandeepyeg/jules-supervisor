# ADR 0001 — Agent Supervisor migration and cutover (AS-03)

- Status: Accepted for first release
- Date: 2026-12-21
- Baseline: `45d04b4`

## Context

Jules Supervisor currently runs one Jules-specific poller against Express and MySQL and exposes a single static dashboard. Agent Supervisor keeps the repository name and URL while adding self-hosted Claude Code, Codex, and OpenCode runners with durable runs, independent checks, and human review. Automatic runner selection, hosted multi-tenancy, terminal streaming, and automatic merges are out of scope for the first release.

## Decisions

### Runner adapters

- Define one versioned public task contract and one internal runner contract (start, normalized progress, result, cancellation).
- Keep provider/runtime identifiers out of the public task contract. The supervisor resolves and records the runner separately on each attempt.
- Ship **Claude Code** first for the end-to-end path. Bring **Codex** and **OpenCode** through the same checks before release, using the existing Codex patch pilot as a reference only.
- Every runner uses a documented non-interactive entry point, a pinned tested CLI version, independent credential/provider checks, a disposable checkout pinned to the base commit, and explicit tool/network permissions. No git write credentials in the worker.
- A runner choice is resolved at launch from an explicit operator selection or the repository default. Persist the resolved runner, version, and selection source before queueing. No silent fallback or runner switching within an attempt; changing a repo default affects future runs only.

### Runtime and storage

- Keep **Express** and **MySQL** for the first release.
- Add additive migrations for `agent_runs`, ordered `agent_run_events`, `agent_check_results`, and repository runner configuration. Preserve legacy `tasks` and `jules_session_id` history.
- Claims are atomic, workers heartbeat active runs, and uncertain worker exits become `interrupted` for explicit reconciliation before a retry attempt is allowed.

### Work-item provenance

- Agent Supervisor plans epics, stories, tasks and dependencies; GitHub holds code and PRs.
- Each task can link an existing GitHub issue, create one after an explicit preview/publish action, or stay internal. **Internal is the default** for new tasks, epic breakdowns and runs; no planning or launch action creates GitHub issues automatically.
- Dependencies work the same for internal and linked tasks. The public task contract carries an optional `issueReference` and a required internal `taskReference` (see `docs/agent-supervisor/work-items.md`).

### Interface

- Add **Vue 3 + TypeScript + Vite + Vue Router** under `web/`.
- Keep the legacy dashboard at `/` available until the new task-to-PR flow is verified and cutover is approved.
- Build the run review screen first and reuse the same types/components for the authenticated run view and the static synthetic public replay.

### Publication and merge

- GitHub publication is a supervisor action separate from the agent run. Agent workers never receive GitHub write credentials.
- An operator explicitly approves publishing a verified candidate to a dedicated head branch as a draft PR against the configured allowed base. In the phase workflow, the allowed base remains the phase branch.
- Publication never calls merge. Repository rules govern merging; a human merges.

### Cutover and legacy Jules sessions

- Before enabling new launches, an operator must configure an explicit enabled-runner set and default per repository.
- Freeze new legacy `startReadyTasks` launches and ensure no duplicate legacy poller acts on the same work.
- Inventory existing Jules sessions with:

```sql
SELECT id, phase_id, title, status, jules_session_id, pr_url, pr_number, created_at
FROM tasks
WHERE jules_session_id IS NOT NULL
  AND status NOT IN ('merged', 'skipped', 'unreviewed')
ORDER BY id;
```

- Do not migrate live Jules sessions into new runner attempts. Operators either let active legacy sessions drain with the old poller before cutover, or pause the legacy poller and continue those PRs manually. Historical rows remain readable.
- Rollback: pause the new worker, revert the application release, and re-enable the legacy poller only if no new worker owns the same task. Schema changes are additive so old records remain intact.
