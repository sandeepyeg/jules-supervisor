# Cutover, demo/real modes and rollback

## Demo vs real modes

| Mode | URL | Requires |
| --- | --- | --- |
| Public homepage | `/app/` | Nothing; no API calls |
| Recorded demo replay | `/app/demo` | Nothing; static synthetic permit-form trace in the bundle |
| Connect/setup guide | `/app/connect` | Nothing; links to self-hosted setup |
| Operator workspace | `/app/projects/:repositoryId?` | Portal key (`x-portal-key` = `PORTAL_SECRET`), server API |
| Run review | `/app/projects/:repositoryId/runs/:runId` | Portal key, server API |
| Legacy dashboard | `/` | Existing legacy portal/auth; kept until cutover |

Public routes never query private runs or settings. The legacy dashboard remains at `/` until the new workflow is verified.

## Logs and evidence

- Process logs: server stdout/stderr (`npm start` / `npm run dev`).
- Preflight: `npm run agent:preflight` prints non-secret readiness JSON.
- Runtime isolation: `npm run agent:isolation-check` prints sentinel/credential probe JSON.
- Run audit trail: ordered events from `GET /api/runs/:id/events?repositoryId=...`; check results bound to candidate digest; publication state via `GET /api/runs/:id/publication`.

## Cutover procedure

1. **Inventory legacy Jules sessions** with:

   ```sql
   SELECT id, phase_id, title, status, jules_session_id, pr_url, pr_number, created_at
   FROM tasks
   WHERE jules_session_id IS NOT NULL
     AND status NOT IN ('merged', 'skipped', 'unreviewed')
   ORDER BY id;
   ```

   Do not migrate live Jules sessions into new runner attempts.
2. **Drain or pause legacy work.**
   - Option A: let active legacy sessions finish with the legacy poller, then cut over.
   - Option B: pause the legacy poller, continue existing Jules PRs manually, and record which PRs remain open.
3. **Configure each repo explicitly** before enabling new launches:
   - runner settings with enabled runners and a required default (`PUT /api/repositories/:repo/runner-settings`);
   - publication settings with allowed base branches (phase branch, never `main`/`develop`);
   - check profile definitions and OpenAPI fixtures;
   - GitHub repository verification (`POST /api/repositories/:repo/verify-github`).
4. **Run preflight and isolation check** in the dedicated worker account/container (or with `AGENT_SANDBOX_ENABLED=true` macOS sandbox boundary). Do not run private code unless the sentinel/credential/workspace check passes.
5. **Freeze legacy launches and the legacy poller** to prevent duplicate actors on the same tasks:
   ```bash
   AGENT_LEGACY_JULES_ENABLED=false
   ```
   Historical rows (`tasks`, `jules_session_id`, `phases`, `qa_log`) remain readable. The legacy dashboard remains at `/`.
6. **Start the new worker** (only after settings are configured):
   ```bash
   AGENT_WORKER_ENABLED=true
   AGENT_AUTO_VERIFY=true
   npm start
   ```
7. **Verify all three runners** through the normal operator UI (`/app/projects`) with manual selection and a repo default: Claude Code, Codex, OpenCode. Confirm resolved runner/version appears in the run timeline and the same check/review/publication gate applies.
8. **Operate**: import/preview issues or create internal tasks, launch, review evidence, approve, publish one draft PR, verify duplicate publication is rejected, poll PR status, and confirm merge still requires a human on GitHub.

## Safety policy during cutover

All configurations, including old deployments with permissive values, enforce these rules:

- Automated merges into `main`, `master`, or `develop` are always blocked. `NEVER_MERGE_TO_MAIN=false` cannot disable protection.
- High-risk changes (auth, security, schema/migrations, config/secrets, government portal/automation paths) always require human review. `BLOCK_HIGH_RISK_AUTO_MERGE_TO_PHASE_BRANCH=false` is ignored.
- Legacy task auto-merge to a phase branch is off by default. If explicitly enabled with `TASK_AUTO_MERGE_TO_PHASE_BRANCH=true`, it only occurs for low-risk approved work when CI/check evidence is affirmatively passing for the exact reviewed head SHA and exact non-protected phase branch target, and GitHub confirms the merge. Unknown, missing, pending, cancelled, failed, or incomplete evidence never merges.
- `AUTO_MERGE_WITH_NOTES` is deprecated and ignored. Rejected work that exhausts auto-revision attempts is never merged; it remains open and escalates to a human.
- `CREATE_FINAL_DRAFT_PR` is deprecated and ignored. Phase completion records status and notifies the developer that a human must create the final PR and perform the final merge. A dependent phase unlocks only from its completed parent phase's validated non-protected branch.
- New-workflow publication remains explicit: verified current candidate evidence + explicit human approval bound to that candidate + allowed non-protected base + confirmed single draft PR. It never exposes or invokes merge.

## Pause and rollback

- **Pause new work:** set `AGENT_WORKER_ENABLED=false` and/or stop the server worker process. Queued/running leases expire to `interrupted` for reconciliation; no automatic merge or duplicate launch occurs.
- **Pause only new launches:** remove or disable runner settings for the repo; launch fails closed with `REPO_RUNNER_CONFIG_MISSING` or `RUNNER_NOT_ENABLED`.
- **Revert application version:** deploy the previous build. All Agent Supervisor schema changes are additive (`agent_runs`, `agent_run_events`, `agent_check_results`, `agent_review_approvals`, `agent_publications`, `repository_runner_configs`, `repository_policies`, `repository_routing_policies`, `planning_epics`, `planning_items`, `planning_dependencies`); legacy tables and historical Jules IDs are untouched.
- **Re-enable legacy poller only after** no new Agent Supervisor worker can act on the same tasks (`AGENT_WORKER_ENABLED=false`), then set `AGENT_LEGACY_JULES_ENABLED=true` if needed.
- **Do not merge automatically:** neither legacy nor new publication path merges PRs.
