# Trust boundaries, data flows, and operator recovery

This document describes what leaves the server, what is stored, how credentials are separated, and where the current guarantees stop. It complements the safety rules in `AGENTS.md` and the verification/publication contracts in `docs/agent-supervisor/`.

## Data-flow overview

```text
Operator browser (/app/, portal key) ──► Express API ──► MySQL 8 (runs, events, checks, approvals, publications, memory)
                                              │
                                              ├──► GitHub REST API (issues, refs, draft PRs; never merge)
                                              └──► Worker loop
                                                       │  task contract + untrusted issue/repo/memory context
                                                       ▼
                                            Disposable checkout + pinned runner CLI
                                                       │  explicit provider API calls only
                                                       ▼
                                            Candidate patch + outcome + token usage
                                                       │
                                                       ▼
                                            Independent verifier
                                              • scope allowlist / mustChange / mustLeaveAlone
                                              • command checks
                                              • OpenAPI fixture validation
                                              • verifier-owned runtime behavior check
                                              • evidence bound to candidate + exact check definition digest
                                                       │
                                                       ▼
                                            Review gate ──► blocked code failure ──► bounded auto-repair
                                                       │
                                                       ├──► candidate-integrity failure ──► supervisor diagnostics
                                                       │
                                                       └──► review_ready ──► human review
                                                                                  │
                                                                                  ▼
                                                                    explicit approval for exact candidate
                                                                                  │
                                                                                  ▼
                                                                    one draft PR publication (no merge)
```

## Provider inputs

- **Runner CLIs (Claude Code, Codex, OpenCode):** receive the server-built task prompt (task title/description, issue snapshot, acceptance criteria, approved scope, instructions/follow-up context) in a disposable checkout of the repository at the pinned base commit. Depending on the selected runner and its own behavior, the CLI may read additional files from that checkout and send prompt/code context to its configured model provider.
- **Legacy PR review scope:** `src/core/prReviewer.js` sends task/phase context, changed file names, and diff chunks to the configured Gemini/OpenRouter review models. Redaction of provider privacy terms is an operator responsibility: do **not** send real client immigration data, passport information, or documents to free/cheap models.
- **GitHub:** the server reads/writes repository metadata, issues, PRs, checks, blobs/trees/commits, and draft PR comments through the configured GitHub API token. Issue/PR content is stored in task contracts/issue snapshots and publication records.
- **Telegram:** escalation/status messages include task titles, PR URLs, risk/block reasons, review summaries/fix instructions, questions from agents, and phase/PR readiness notifications. They do not include provider API keys or the portal secret. Message retention is controlled by the operator's Telegram account/chat.

## Credentials and isolation

- `PORTAL_SECRET` / `x-portal-key` protects the Express dashboard/API. It is a single shared operator secret, not per-user authentication.
- `GITHUB_TOKEN` is used only by server-side GitHub clients and future publication code; it is never passed into worker environments. `buildWorkerEnv()` uses an allowlist of safe environment variables (`PATH`, locale/temp/worker-home variables) and only explicit provider variables for the selected runner.
- Host secrets such as `GITHUB_TOKEN`, `GH_TOKEN`, `SSH_AUTH_SOCK`, `PORTAL_SECRET`, `JULES_API_KEY`, and unrelated provider keys are stripped from worker CLI environments. Provider variables (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, etc.) must be explicitly configured for the worker/provider and are redacted from preflight/report payloads.
- The disposable checkout is detached at the base commit, has `origin` removed, and sets `GIT_TERMINAL_PROMPT=0`, `GIT_ASKPASS` to a non-interactive failing value, isolated git config, and disabled commit signing.
- **Sandbox boundaries:** the built-in boundaries are macOS `sandbox-exec` profiles (deny reads of operator home/temp/sibling paths, deny writes outside the worker root, verification denies network) and Linux Docker containers (`AGENT_SANDBOX_BACKEND=linux-container`; read-only root, dropped capabilities, no-new-privileges, host UID/GID, only worker root mounted read-write plus optional read-only paths, verification `--network none`, no runtime image pulls). Both run the isolation sentinel probe under the boundary. Windows is a development/test environment only and is not a supported live worker verification boundary. A container that serves `/app/` is not proof this worker boundary exists.
- **Linux container credential boundary:** only sanitized worker/provider variables selected by the allowlist (plus explicitly approved `AGENT_SANDBOX_CONTAINER_PASS_ENV` names) are passed by name via `--env`; values are not placed in Docker argv, and host `GITHUB_TOKEN`, `GH_TOKEN`, `PORTAL_SECRET`, `SSH_AUTH_SOCK`, Docker client settings, `PATH`, and unlisted secrets are not forwarded. The Docker socket, source repository, host `/tmp`, and sibling paths are not mounted. The host supervisor and Docker daemon operators remain trusted: they can inspect container environment/state while containers run, so restrict Docker access, pin the local worker image, and keep containers short-lived.

## Stored data and retention

MySQL stores durable workflow records:

- `agent_runs`: task contract JSON (including issue snapshot when linked), base/result commit, `patch_text` (full candidate patch), `changed_files`, `patch_digest`, outcome summary, follow-up context, routing metadata, reconciliation fields.
- `agent_run_events`: ordered progress/result/check/approval/publication audit events and payloads.
- `agent_check_results`: check key, required flag, status, exit code, truncated `log_excerpt`, duration, bound candidate revision/patch digest.
- `agent_review_approvals`: actor string, candidate revision/patch digest, approval timestamp, invalidation time/reason.
- `agent_publications`: branch/title/body, PR number/URL/head SHA, publication status, approved/published actor strings, last error.
- Legacy tables (`epics`, `phases`, `tasks`, `qa_log`, `telegram_pending`) remain readable/writable for historical records; the integration suite verifies additive schema initialization preserves legacy rows.

There is no automatic retention/redaction/deletion job. Operators must define backup, retention, and deletion procedures for MySQL rows, patches, logs, and Telegram content according to their own privacy policy. Deleting a run cascades to its events/checks/approvals/publications by foreign key; legacy tasks/reviews have their own data and history.

## Approval and audit limitations

- The approval `actor` is an operator-supplied string (for example `reviewer-bob`) protected by the shared portal secret. It is **not** a verified individual identity and there is no RBAC or cryptographic signature. Anyone holding the portal secret can submit an actor string.
- Approvals are bound to the current candidate revision/patch digest. Changing the candidate invalidates approvals and requires fresh verification/approval; stale or mismatched approvals are rejected.
- Durable state/audit records are only as trustworthy as the MySQL database and server host. Database/admin access can alter records.
- Process-local metrics (AI call/retry counters, daily AI budget timestamps) reset on restart and are not a substitute for durable run events or external billing logs. Use `routingEvidence` with its explicit unknown cost/time fields and the durable `agent_runs`/`agent_run_events` rows for audit trails.

## Fixture-based OpenAPI check limits and trusted basis

- The `api-contract` check validates supplied **response fixture samples** against an OpenAPI spec. It does not validate all runtime behavior, every OpenAPI feature, live endpoints, request/response schemas not covered by fixtures, or whether the implementation actually produces those responses.
- Checks and verification run in a fresh disposable checkout at the base commit with the recorded candidate patch applied. The candidate can modify test files, fixtures, or the OpenAPI spec if those paths are inside the approved scope. The verification workspace prevents unrelated host/sibling access and network use (where the sandbox boundary is active), but a candidate modifying its own tests/fixtures can still influence those check outcomes.
- Review gates require the current trusted server-side check profile definition and bound evidence. Check evidence is bound not only to the candidate patch but also to the exact check definition digest; changing a check command, fixture, behavior case or other definition under the same check key invalidates prior evidence and requires fresh verification. A human reviewer must still review the diff, scope, and evidence; passing automated checks are necessary but not sufficient for a merge decision. Final PR creation and merging remain manual human actions.
- Scope verification enforces the approved path allowlist, required `mustChange` deliverables, and `mustLeaveAlone` forbidden paths against the final candidate diff. An allowed path listed in `mustLeaveAlone` cannot be modified; an omitted required deliverable blocks with `file-scope` evidence.

## Operator recovery

### Interrupted runs

- Active runs (`running`/`verifying`) hold a worker claim and lease. If the server/worker stops or a lease expires, startup/recovery marks affected runs `interrupted` with `terminal_reason` (for example `worker_exit_uncertain`).
- Interrupted runs require explicit operator reconciliation before retry:
  - `POST /api/runs/:id/reconcile?repositoryId=...` with `{ action: "retry" | "fail" | "cancel", actor, note }`;
  - `retry` moves to `queued` only after reconciliation and records reconciliation metadata/audit event;
  - `fail`/`cancel` reach terminal states.
- Inspection: `GET /api/runs/:id?repositoryId=...`, `GET /api/runs/:id/events?repositoryId=...`, and `GET /api/runs/:id/publication?repositoryId=...`.

### Ambiguous publication / duplicate requests

- Publication validates verification evidence and exact approval before any GitHub write.
- Before writing, it checks GitHub for an existing PR with the run/attempt/candidate marker on the same head/base. If a push or PR-create response is ambiguous, it re-reads the branch ref and PR list and reconciles the existing PR instead of creating a second one. Duplicate publication for the same run/head is rejected with 409 (`PUBLICATION_ALREADY_EXISTS`); concurrent publication attempts produce one draft PR and reject the duplicate.
- If a publication record is left `pending`/`failed` after an error, check GitHub for the branch/PR first and use `GET /api/runs/:id/publication?refresh=true` to reconcile status. Never retry a protected-branch merge or final merge: the publication path has no merge endpoint, and merging remains manual.
- Branch identity comparisons for merge/reconciliation are exact and case-sensitive (Git refs are distinct by case: `feature/phase-1` and `feature/Phase-1` are different targets). Protected-name detection (`main`, `master`, `develop`) remains case-insensitive.

### Verification ownership, leases, and fencing

- A run claim carries a per-claim `claim_token` (rotated on every new worker claim) and each active verification invocation owns a distinct per-invocation `verification_token` (stored additively on `agent_runs`). Matching a stable worker ID alone does not authorize a verification start or write; the exact claim token and verification token are required.
- API/manual verification renews its own bounded lease on a timer shorter than the lease while checks (including long-running commands) execute. Worker-driven verification delegates renewal to the existing worker heartbeat via the same claim token (`manageLease=false`), avoiding competing renewers.
- Every check evidence insert and the blocked/review_ready final transition is conditionally fenced in MySQL against current ownership (owner + verification token), `status = 'verifying'`, a live lease, and the expected attempt/candidate. Stale verifiers receive 409 (`VERIFICATION_OWNERSHIP_LOST` or `VERIFICATION_OWNERSHIP_REQUIRED`) and cannot insert checks, finalize into blocked/review_ready, emit check/result success events, or clear a replacement owner's claim.
- On renewal failure, lease expiry, cancellation (`signal`/`cancel_requested_at`), or ownership loss, scheduling stops and in-flight command execution is aborted where supported. Timers and abort listeners are cleared on success, block, exception, and cancellation; error cleanup releases only the same invocation's still-owned claim/token generation.
- Recovery uses an atomic condition on the expired lease snapshot and claim generation, so a stale recovery read cannot interrupt a claim whose renewal won the race.
- Only one verifier may own a verifying run at a time; overlap returns 409 (`RUN_VERIFICATION_IN_PROGRESS`).
