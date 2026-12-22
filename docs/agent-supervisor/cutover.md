# Cutover, public/private modes and rollback

## Public and private artifacts

Build and serve these artifacts separately. Express serves the private operator app from `web/dist` at `/app/`; the standalone public site is built into `web/dist-public` and has no backend or credentials. See [public site deployment](../public-site-deployment.md) for static hosting instructions.

| Mode | URL | Requires |
| --- | --- | --- |
| Public homepage | Public host `/#/` | Static `web/dist-public` build; no API calls |
| Interactive fictional demo | Public host `/#/demo/` | Browser-only synthetic state; no runner, GitHub or provider calls |
| Public docs index | Public host `/#/docs/` | Links to tracked self-hosting guides |
| Operator entry | Private host `/app/` | Redirects to `/app/projects`; sign-in when unauthenticated |
| Operator workspace | `/app/projects/:repositoryId?` | Portal key (`x-portal-key` = `PORTAL_SECRET`), server API |
| Run review | `/app/projects/:repositoryId/runs/:runId` | Portal key, server API |
| Legacy dashboard | `/` | Existing legacy portal/auth; kept until cutover |

The old private-app `/app/demo` and `/app/connect` routes redirect to the operator workspace; they no longer serve a public demo or setup page. Unauthenticated operator deep links show sign-in and preserve the destination. API access uses `x-portal-key`; the shared portal secret is not individual identity or RBAC. The legacy dashboard remains at `/`. Publish only `web/dist-public` on the public host, never the private build or repository root.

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
2. **Pause legacy work and reconcile existing PRs manually.** Record open PRs and session history; the [Jules read-only/wind-down notice](../../README.md#getting-started) means legacy session execution is not a cutover prerequisite. Set `AGENT_LEGACY_JULES_ENABLED=false` before restarting the supervisor.
3. **Configure each repo explicitly** before enabling new launches:
   - runner settings with enabled runners and a required default (`PUT /api/repositories/:repo/runner-settings`);
   - publication settings with allowed base branches (phase branch, never `main`/`master`/`develop`);
   - check profile definitions and OpenAPI fixtures;
   - GitHub repository verification (`POST /api/repositories/:repo/verify-github`).
   Encode `owner/repo` as one path segment (`owner%2Frepo`) in repository routes, and encode it in `repositoryId` query parameters.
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
7. **Validate the selected runner** through the private operator UI (`/app/projects`), following the [authorized synthetic trial](./synthetic-trial.md). Explicitly authorize the synthetic repository, provider/model and budget before live calls. Start with one pinned runner and a repo default; validate additional runners separately before enabling them. Confirm resolved runner/version appears in the run timeline and current check/review/publication gates apply.
8. **Operate after validation**: import/preview issues or create internal tasks, launch, review evidence, approve, publish one draft PR, verify duplicate publication is rejected, poll PR status, and confirm merge still requires a human on GitHub. Keep automated tests, fictional public-demo behavior and actual live-run evidence distinct.

## Safety policy during cutover

All configurations, including old deployments with permissive values, enforce these rules:

- Automated merges into `main`, `master`, or `develop` are always blocked. `NEVER_MERGE_TO_MAIN=false` cannot disable protection.
- High-risk changes (auth, security, schema/migrations, config/secrets, government portal/automation paths) always require human review. `BLOCK_HIGH_RISK_AUTO_MERGE_TO_PHASE_BRANCH=false` is ignored.
- Legacy task auto-merge to a phase branch is off by default. If explicitly enabled with `TASK_AUTO_MERGE_TO_PHASE_BRANCH=true`, it only occurs for low-risk approved work when CI/check evidence is affirmatively passing for the exact reviewed head SHA and exact non-protected phase branch target, and GitHub confirms the merge. Unknown, missing, pending, cancelled, failed, or incomplete evidence never merges.
- `AUTO_MERGE_WITH_NOTES` is deprecated and ignored. Rejected work that exhausts auto-revision attempts is never merged; it remains open and escalates to a human.
- `CREATE_FINAL_DRAFT_PR` is deprecated and ignored. Phase completion records status and notifies the developer that a human must create the final PR and perform the final merge. A dependent phase unlocks only from its completed parent phase's validated non-protected branch.
- New-workflow publication remains explicit: verified current candidate evidence + explicit human approval bound to that candidate + allowed non-protected base + confirmed single draft PR. It never exposes or invokes merge.

## Pause and rollback

- **Pause execution:** set `AGENT_WORKER_ENABLED=false` and restart the server, or stop every worker process for the repository. Environment changes take effect on restart. Queued runs remain queued and may be claimed when workers resume. Active runs with expired leases become `interrupted` when recovery executes; inspect events and reconcile explicitly before retrying. Disabling the worker alone does not block the API from queueing new runs.
- **Limit new launches:** disabled runners are rejected with `RUNNER_NOT_ENABLED`, and missing repository runner configuration rejects launch with `REPO_RUNNER_CONFIG_MISSING`. The settings API requires an enabled default, so it is not an all-runners-off switch. For a complete maintenance pause, restrict operator API access as well as stopping workers; inspect the queue before resuming.
- **Revert application version:** deploy the previous build. All Agent Supervisor schema changes are additive (`agent_runs`, `agent_run_events`, `agent_check_results`, `agent_review_approvals`, `agent_publications`, `repository_runner_configs`, `repository_policies`, `repository_routing_policies`, `planning_epics`, `planning_items`, `planning_dependencies`); legacy tables and historical Jules IDs are untouched.
- **Keep the legacy poller disabled:** restarting an older build does not restore Jules session execution. Historical records and existing GitHub PRs remain available for manual reconciliation.
- **Keep final merges manual:** new-workflow publication never merges. Legacy low-risk task-to-phase merging is only available under the explicit opt-in and safeguards above; it never performs the final phase-to-main merge.
