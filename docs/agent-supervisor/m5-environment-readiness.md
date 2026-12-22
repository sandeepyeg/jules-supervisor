# M5 environment readiness audit

Date: 2026-12-22
Inspection checkout: `safety-stabilization` at `638f406` (clean before this preparation)
Status: **Not ready for live M5 execution.** Safe local preparation and prerequisite audit are complete. No provider call, remote GitHub mutation, Telegram send, push, deployment, merge, or live worker execution was performed.

This file records what was verified on the current preparation host, what was only verified previously elsewhere, what is configured only as placeholders/templates, and what is still missing. It does not treat the fictional public demo, mock-mode tests, or a passing automated gate as live runner evidence.

## Environment inventory (inspected 2026-12-22)

| Item | Observed value / state | Meaning for M5 |
| --- | --- | --- |
| Repository checkout | `safety-stabilization`, commit `638f406`; no uncommitted changes at start | Ready for local preparation |
| Host OS | Windows 11, NT `10.0.26300.0`; PowerShell `7.6.11` | **Not a supported live worker boundary** (`sandbox-exec` is macOS; Linux Docker `linux-container` requires Linux) |
| Node / npm | Node `v24.18.0`; npm `11.16.0` | Matches documented supported runtime; good for local tests only |
| Git | `git 2.46.0.windows.1` | Local fixture generation works |
| Docker | Docker `29.9.2`; daemon OS `linux` | Disposable local MySQL validation works; Windows host still cannot run live Linux worker boundary |
| Local images | Only `mysql:8.0` matches M5 image checks (`sha256:7dcddc01f13bab2f15cde676d44d01f61fc9f99fe7785e86196dfc07d358ae2b`, OS `linux`) | No locally present worker image containing Node/npm + a pinned runner CLI |
| Host runner binaries | `claude` exists on PATH; `codex` and `opencode` absent; `gh` exists but was not used | No runner version was probed on Windows; Windows is not an authorized live worker host |
| Local `.env` | Absent; only `.env.example` present | No live server/provider/GitHub credentials configured |
| MySQL CLI | Not installed on this Windows host | MySQL validation uses the local Docker `mysql:8.0` container, not the host CLI |
| Listening services | No listeners found on `3000`, `8084`, `3306`, or `3307` during inspection | No local supervisor/MySQL service was started |
| Remote environments | No authorized remote host was connected to or inspected | Live worker/server/MySQL host remains unselected/unverified |

## Prerequisite table

| Prerequisite | Status (2026-12-22) | Evidence / limitation | Required next action |
| --- | --- | --- | --- |
| Synthetic permit fixture generator and task contract scenario | **Satisfied locally now** | Disposable directory generated; base ordinary unit test passed; base output omitted `contactPreference`; base fixture matched base output and failed `api-contract`; corrected form output passed contract when its output was written to fixture; fixture-only change with unchanged app still failed; temporary directory removed; `externalMutation: false` | None for preparation; use the authorized synthetic repo when selected |
| R1 exact branch identity and protected-target guards | **Satisfied by automated checks now** | Policy audit confirmed protected names (`main`, `master`, `develop`) are case-insensitively protected; `feature/phase-10` vs `feature/Phase-10` is not a match; `validateAllowedBaseBranches` rejects protected names including `Main` and accepts `feature/phase-10`; focused tests and full backend suite passed | Configure the selected synthetic repository's allowed base branch after it exists |
| R2 verification lease renewal/fencing and trusted check profiles | **Satisfied by automated checks now** | Focused suite R2.1–R2.10 passed; full backend suite passed; trusted profile audit confirmed `node-api@1` requires `tests` and `api-contract`; missing profile and zero-check profile rejected | Keep pinned profile JSON in live config; no test flags in live deployment |
| MySQL 8 schema, persistence, legacy-row preservation, ownership contention | **Satisfied locally now** | `npm run test:mysql` passed **6/6** against disposable local `mysql:8.0`; `src/db/schema.sql` and `scripts/schema.sql` are byte-identical (SHA-256 `83619C9FD2FB03967B040031CBF64685944581DFBA7B4405F3A2270440945183`) and include `claim_token`/`verification_token`; schema initialization/reinitialization, legacy rows, round-trip, and R2.11 contention verified | Provide/authorize live MySQL 8 host and database credentials; verify `/health` reports `db.mode = "mysql"` |
| Linux container boundary integration | **Previously verified elsewhere; not rerun here** | Prior recorded result **7/7 passed** on an Ubuntu Docker host; `npm run test:linux-sandbox` refuses non-Linux hosts and cannot be rerun on this Windows host | Re-run on the authorized Linux worker host with the selected local image |
| Worker isolation host and dedicated worker directories | **Blocked / missing** | No authorized Linux worker host inspected; no `AGENT_WORKER_ROOT`/home/workspace directories; Windows is unsupported | Provide authorized Linux host + worker account and create dedicated `chmod 700` directories outside repo/home |
| Pinned Linux worker image with Node/npm and selected runner CLI | **Missing** | No candidate image locally; `linux-container` requires local image presence because runtime pulls are disabled; image must contain CLI for preflight version probe | Build/load approved image on the authorized worker host; record immutable image ID/digest and CLI version |
| Selected runner and exact pinned version | **Missing decision** | No runner selected/configured; documented tested candidates are `claude_code 2.1.295`, `codex 0.150.1`, `opencode 2.5.1` (from `runner-setup.md`) | Choose exactly one runner and confirm its exact tested version; do not substitute an unverified version |
| Provider/model/key configuration | **Missing** | No provider key/model configured; provider credential is needed only in worker/provider environment, never in repo, image, or chat | Select approved provider/model and place key in secret-managed worker env; document spend limit/authorization |
| Authorized synthetic GitHub repository, owner, token, and allowed writes | **Missing** | No synthetic repo selected; no token provided; `.env` absent | Provide authorized synthetic owner/repo, least-privilege token in secret store, and explicit mutation authorization |
| Local mirror at M5 base commit | **Missing** | No `AGENT_REPOSITORY_SOURCE_DIR` clone exists; generated fixture base commit is disposable and not a live repo | Push generated fixture to the authorized synthetic repo (after authorization) and clone/mirror it locally at that base commit |
| Per-repository runner/publication settings | **Template prepared; not configured** | Prepared `repository-policy.template.json`; server was not started; no policy record exists | After server start, configure via `verify-github`, `runner-settings`, and `publication-settings` |
| Live server/MySQL host and persistent `PORTAL_SECRET` | **Missing** | Only templates prepared; no live host selected; Compose/local packaging was verified previously and not rerun; auth code warns/generates an ephemeral secret if `PORTAL_SECRET` is absent | Provide authorized server/MySQL host and store persistent random `PORTAL_SECRET` in secret manager/untracked env |
| `npm run agent:preflight` and `npm run agent:isolation-check` on actual worker | **Blocked (not run)** | Scripts were inspected; they check env/CLI versions/local Docker image or run temp sentinel probes, with no provider calls or GitHub writes in the scripts themselves. No supported authorized worker env/image exists yet; running on Windows would not validate the live boundary | Run both on the authorized Linux worker host after image/env/credentials are configured; preserve redacted output |
| Remote GitHub Actions CI | **Unverified** | Workflow exists/documented; no push or remote run was triggered | Optional/separate authorization if remote CI evidence is wanted |
| Public site HTTPS deployment/domain | **Not part of this M5 preparation; unexecuted** | Separate release task; not evidence for M5 | Separate decision/authorization |

## Commands run and exact results

### 1. Synthetic repository generator and contract-mismatch validation

Ran `node scripts/create-synthetic-permit-repo.js <disposable-temp-directory>` in an isolated temp directory, then executed the generated ordinary test and a local contract simulation, and removed the temp directory.

Observed:

- Generator result: `ok: true`, `externalMutation: false`, branches `main` and `feature/phase-10`, files `package.json`, `README.md`, `src/form.js`, `test.js`, `openapi.json`, `fixtures/api-responses.json`; disposable base commit `bde41ec275c742669b5d91fbd632fe261958950d` (each fresh `git commit` can produce a different commit ID because of commit metadata; content is fixed).
- Base ordinary unit test output: `synthetic permit unit test passed`.
- Base application output: `{ "permitType": "residential" }`; base fixture matched that output.
- Base OpenAPI contract check: **failed** with `fixtures/api-responses.json[0] POST /permits 201 body.contactPreference: required property missing`.
- Corrected application function output: `{ "permitType": "residential", "contactPreference": "email" }`; fixture written from that output; OpenAPI contract check **passed** (`checkedResponses: 1`).
- Fixture-only change with unchanged base app output still **failed** with the same missing `contactPreference` error.
- Temp fixture directory removed (`Test-Path` returned false).

This verifies the fixture behavior locally. It is **not** live runner or GitHub evidence.

### 2. Policy/profile code audit

Executed a local Node audit with test env and no network:

- Protected branches: `main`, `master`, `develop`.
- Case-insensitive protected classification: `main` true, `MAIN` true, `feature/phase-10` false.
- Exact branch identity: `feature/phase-10` vs `feature/phase-10` true; vs `feature/Phase-10` false.
- `validateAllowedBaseBranches`: accepted `feature/phase-10`; rejected `main`, `master`, `develop`, `Main`.
- Trusted `node-api@1` profile: required checks `tests` (command) and `api-contract` (openapi).
- Missing profile rejected; zero-check profile rejected.
- `externalMutation: false`.

### 3. Backend tests

- Focused M5/safety suites:
  `npm test -- tests/m5Setup.test.js tests/linuxContainerSandbox.test.js tests/mergeSafetyPolicy.test.js tests/agentPreflightWorkspace.test.js tests/agentGitHubFlow.test.js tests/agentVerificationGate.test.js tests/agentRunnerSelectionAndApi.test.js tests/verificationLeaseFencing.test.js`
  Result: **67 tests, 66 passed, 0 failed, 1 skipped** (platform-specific macOS `sandbox-exec` test skipped on Windows), duration ~31.5s.
- Full backend suite:
  `npm test`
  Result: **236 tests, 235 passed, 0 failed, 1 skipped** (platform-specific macOS `sandbox-exec` test), duration ~51s.

### 4. Real MySQL 8 integration

`npm run test:mysql` against disposable local `mysql:8.0` container:

- Result: **6 tests, 6 passed, 0 failed, 0 skipped**, duration ~0.95s.
- Covered real MySQL 8 mode (not mock/fallback), schema initialization/reinitialization, legacy-row preservation, bound run/event/check/approval persistence, schema-source parity, and R2.11 ownership contention/fencing.
- Container was removed by the integration script.

### 5. Deliberately not run in this preparation

- `npm run agent:preflight` and `npm run agent:isolation-check`: **not run** because no authorized Linux worker host, worker directories, pinned worker image, or configured worker env exists; this Windows host is explicitly not a supported live worker boundary. The scripts were inspected and are documented above; unit coverage passed in the focused suite.
- `npm run test:linux-sandbox`: not runnable on Windows; prior Ubuntu result remains prior evidence only.
- No live `server.js`, Compose stack, provider CLI, GitHub API call, Telegram send, push, or deployment was executed.
- Browser/UI suites were not rerun in this preparation because no UI code changed in this task; prior recorded results remain in `docs/design/implementation-evidence.md`.

## Boundary audit for the intended Linux worker

From `src/agent/sandbox.js`, `src/agent/workspace.js`, `src/agent/preflight.js`, `src/agent/isolationCheck.js`, and configuration docs:

- **Pinned image:** `AGENT_SANDBOX_CONTAINER_IMAGE` must name a locally present image; wrapper uses `docker run --pull=never`; preflight checks Docker daemon OS `linux` and local image inspect. Use an immutable digest (`@sha256:...`) or recorded pinned image ID; keep the image local on the worker host.
- **Non-root:** container runs with `--user <host-uid>:<host-gid>`, `--read-only` root, `--cap-drop ALL`, `--security-opt no-new-privileges`, `--init`, and writable `/tmp` tmpfs (`size=64m`, `nosuid,nodev`). The host worker account must be non-root/restricted as appropriate for the authorized host; preflight enforces POSIX directory modes on non-Windows hosts.
- **Workspace access:** only `AGENT_WORKER_ROOT` is mounted read-write at the same path; optional `AGENT_SANDBOX_READ_PATHS` are read-only; `cwd` must exist inside the worker root; host repo, home, temp roots, sibling paths, Docker socket, and host secrets are not mounted. Worker root/home/workspace directories must be `chmod 700` and outside the repo/interactive home.
- **Credential separation:** containers receive only allowlisted sanitized worker variables by variable name via `--env` (values are not placed in Docker argv); host `GITHUB_TOKEN`, `GH_TOKEN`, `PORTAL_SECRET`, `SSH_AUTH_SOCK`, `JULES_API_KEY`, `PATH`, and Docker connection variables are stripped/reserved. Extra provider variables require explicit `AGENT_SANDBOX_CONTAINER_PASS_ENV` names. Provider keys must live in secret-managed server/worker env, not in the image, repo, Compose file, or chat.
- **Network policy:** verification commands always use `--network none`; runner tasks use `bridge` or an explicit non-host network (host is rejected). `AGENT_CLAUDE_NETWORK_POLICY=provider-only` is configuration metadata, not an egress firewall: on the authorized host, control bridge/routing/egress so only approved provider endpoints are reachable.
- **Resource limits and cleanup:** wrapper enforces `--pids-limit 256`, read-only root, 64 MB `/tmp`, and `--rm`; `cleanupLinuxContainer()` force-removes named containers on abort/timeout. It does not set `--memory` or `--cpus`; host/operator should enforce CPU/memory limits at the Docker/OS level and monitor for leftover containers. No persistent service or volume is created by the sandbox wrapper.
- **Isolation proof:** `agent:preflight` checks host/platform/daemon/image/pinned CLI version inside the container; `agent:isolation-check` plants harmless sentinels outside the workspace and probes unreadability, absent git/GitHub credentials (`gh auth` included), and workspace writability. Both must pass with redacted output on the actual worker before any private/live code.

## Server/MySQL requirements and recovery checks

- Server runtime: Node 24.18.0 documented/tested; MySQL 8 with real mode (`health.db.mode === "mysql"`), not mock/fallback. Server startup calls `runSchema()` and `recoverInterruptedRuns()`; it initializes runners and starts the worker loop only when `AGENT_WORKER_ENABLED=true`.
- `PORTAL_SECRET`: `src/api/auth.js` generates a random temporary secret if missing/placeholder and warns; a live deployment must set a persistent random secret in the secret manager/untracked env so restarts do not invalidate operator access. `x-portal-key` is a shared operator secret, not per-user identity.
- Schema parity verified between `src/db/schema.sql` and `scripts/schema.sql`; additive claim/verification token columns present; legacy rows preserved by the integration test.
- Interrupted runs: startup/worker lease expiry marks runs `interrupted`; operator inspects `GET /api/runs/:id` and `/events`, then uses `POST /api/runs/:id/reconcile` with `action` `retry`/`fail`/`cancel`, `actor`, and `note`. Do not treat startup/error logs as permission to retry publication or merge.
- Ambiguous/duplicate publication: inspect with `GET /api/runs/:id/publication?repositoryId=...&refresh=true`; never create a duplicate PR or retry a merge; publication path has no merge endpoint and duplicate publication returns 409 `PUBLICATION_ALREADY_EXISTS`.

## Prepared templates, setup commands, and evidence location

Prepared placeholders (no real secrets, not loaded automatically):

- [`m5-templates/server.env.template`](./m5-templates/server.env.template) — server/worker-loop/repository placeholders.
- [`m5-templates/worker.env.template`](./m5-templates/worker.env.template) — worker boundary, Linux container image, and one-runner/provider placeholder block.
- [`m5-templates/worker-image.spec.md`](./m5-templates/worker-image.spec.md) — pinned worker image specification and verification requirements (specification only; no image built).
- [`m5-templates/repository-policy.template.json`](./m5-templates/repository-policy.template.json) — repository scope, phase branch, check profile, and publication policy placeholders.
- [`m5-evidence/README.md`](./m5-evidence/README.md) — redacted evidence layout and cleanup rules.
- Existing runbook [`m5-live-runbook.md`](./m5-live-runbook.md) and `.env.example` remain the operating reference.

Copy template values into an untracked `.env`/host secret manager **outside the repository** (or `chmod 600` on the authorized host); never commit or paste secret values into chat. Use only placeholders above.

### Exact next commands after authorized inputs are supplied

On the authorized Linux worker host (Docker daemon Linux, dedicated worker account, untracked secret env loaded):

```bash
node --version                     # expect v24.18.0
npm ci
npm ci --prefix web
npm run web:build

# Create dedicated worker directories (adjust owner/group to the authorized worker account)
sudo install -d -m 700 -o <worker-user> -g <worker-group> \
  /srv/agent-supervisor-worker \
  /srv/agent-supervisor-worker/home \
  /srv/agent-supervisor-worker/workspaces

# Confirm the locally present pinned image; no pull will be attempted
docker image inspect "$AGENT_SANDBOX_CONTAINER_IMAGE" --format '{{.Id}} {{.Os}}'
# Expect OS linux and a pinned image containing Node/npm + the selected runner CLI.

# Load server/worker placeholders from secret-managed env (never from committed files)
# export PORTAL_SECRET DB_* GITHUB_* AGENT_* from your secret manager

npm run agent:preflight | tee docs/agent-supervisor/m5-evidence/preflight.redacted.json
npm run agent:isolation-check | tee docs/agent-supervisor/m5-evidence/isolation.redacted.json
AGENT_SANDBOX_CONTAINER_IMAGE="$AGENT_SANDBOX_CONTAINER_IMAGE" \
  npm run test:linux-sandbox | tee docs/agent-supervisor/m5-evidence/linux-sandbox-integration.log
```

Review and redact outputs before committing any evidence file; stop if any command fails. On the authorized server/MySQL host:

```bash
# Configure real MySQL 8 and persistent PORTAL_SECRET in the untracked environment first.
npm ci
npm ci --prefix web
npm run web:build
# Start using the authorized deployment method, for example:
# npm start    (with MySQL configured and running)
# or, on an authorized host: docker compose up -d --build
curl -fsS "http://127.0.0.1:${PORT:-3000}/health"
# Expect ok=true and db.mode="mysql" (not mock).
```

Then with `BASE`, URL-encoded `REPO`, and `PORTAL_SECRET` from the secret environment (never echo secrets):

```bash
curl -fsS -X POST -H "x-portal-key: $PORTAL_SECRET" \
  "$BASE/api/repositories/$REPO/verify-github"

curl -fsS -X PUT -H "x-portal-key: $PORTAL_SECRET" -H 'content-type: application/json' \
  -d '{"enabledRunners":["<selected-runner-id>"],"defaultRunner":"<selected-runner-id>"}' \
  "$BASE/api/repositories/$REPO/runner-settings"

curl -fsS -X PUT -H "x-portal-key: $PORTAL_SECRET" -H 'content-type: application/json' \
  -d '{"allowedBaseBranches":["feature/phase-10"]}' \
  "$BASE/api/repositories/$REPO/publication-settings"
```

Do not run the live evidence launch commands in `m5-live-runbook.md` until preflight/isolation pass, the inputs below are confirmed, and explicit authorization for live execution is given.

## Minimal outstanding inputs (grouped by provider)

Each item explains why it is needed and where it is configured. **Never paste secret values into chat; configure them in a secret manager or an untracked env file.**

### 1. GitHub/repository owner or admin

- **Authorized synthetic GitHub owner/repository** (for example `<owner>/<synthetic-repo>`): required for identity verification, scoped credentials, allowed mutations, and to ensure no production repository is targeted. Configure `GITHUB_OWNER`, `GITHUB_REPO`, and `AGENT_REPOSITORY_IDS` in the server secret env.
- **Explicit permission to create/push the synthetic fixture branches and later open one draft PR** into the non-protected phase branch (`feature/phase-10`): required before the generator fixture can be pushed or any live publication can occur. Record authorization in the operator handoff; do not commit tokens.
- **Least-privilege GitHub token** with repository access needed for repository/PR/check reads and contents/issues/PR writes for the synthetic repository only; never a production token and never forwarded to workers. Configure `GITHUB_TOKEN` in the server secret env; workers get no Git/GitHub credentials.
- **Allowed branch confirmation** (`feature/phase-10` non-protected, distinct from `main`/`master`/`develop`): required for publication policy; configured through `PUT /api/repositories/<owner>%2F<repo>/publication-settings`, not as a secret.

### 2. Execution host / infrastructure operator

- **Authorized Linux host with Docker (daemon OS Linux) and a restricted worker account**: required because Windows and the macOS sandbox path do not satisfy the documented Linux live boundary. Configure host paths as `AGENT_WORKER_ROOT`, `AGENT_WORKER_HOME`, `AGENT_WORKSPACE_ROOT` (dedicated, outside repo/home, `chmod 700`).
- **Pinned worker image present locally** (`AGENT_SANDBOX_CONTAINER_IMAGE`), built/loaded through an approved internal recipe, containing Node 24.18.0/npm and the chosen pinned runner CLI; immutable digest/image ID recorded. Why: `--pull=never` and preflight inspect the local image; no image was built or downloaded in this preparation. Configure in worker secret env and verify with `docker image inspect`.
- **Authorized server + MySQL 8 host/database** (`DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASS`) and a **persistent random `PORTAL_SECRET`** stored in a secret manager/untracked env. Why: durable runs/approvals/publications require real MySQL (`health.db.mode = mysql`) and a stable operator secret across restarts; ephemeral secrets invalidate access and are not suitable for live operation.
- **Local mirror/clone of the authorized synthetic repository** at its M5 base commit (`AGENT_REPOSITORY_SOURCE_DIR`): required for disposable checkouts at `baseCommit` inside the isolated worker without worker Git credentials.
- **Resource/network policy confirmation** for the authorized host: CPU/memory limits at Docker/OS level (wrapper sets PID limit/read-only/tmpfs but not CPU/memory), and bridge/egress restricted to approved provider endpoints (verification uses `--network none`).

### 3. Runner/provider owner

- **Select exactly one supported runner** (`claude_code`, `codex`, or `opencode`) and its **exact pinned CLI version** from documented tested versions (`2.1.295`, `0.150.1`, `2.5.1` respectively unless a new version is explicitly tested/approved; do not substitute an unverified version). Configure the version variable (`AGENT_CLAUDE_CODE_VERSION` / `AGENT_CODEX_VERSION` / `AGENT_OPENCODE_VERSION`) and per-repo `runner-settings`; why: no silent fallback and preflight compares installed vs pinned version.
- **Approved provider/model identifier** (`AGENT_CLAUDE_CODE_MODEL` / `AGENT_CODEX_MODEL` / `AGENT_OPENCODE_MODEL`): required for explicit runner model configuration; configure in worker env (and select one runner in `runner-settings`).
- **Provider API key/credential** (for example `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, or `GEMINI_API_KEY` matching the chosen runner/provider; Claude Code requires `ANTHROPIC_API_KEY` or approved `AGENT_CLAUDE_API_KEY_HELPER`; Codex requires dedicated `CODEX_HOME` or `OPENAI_API_KEY`; OpenCode requires matching provider key + `OPENCODE_CONFIG_DIR` + standalone mode): required for provider-backed execution; store only in secret-managed worker env, pass by variable name through the container allowlist; never commit to repo/image/Compose or put in chat.
- **Explicit authorization for provider usage and a spending ceiling** (including `AGENT_CLAUDE_MAX_BUDGET_USD` where applicable): required before any provider-backed runner call; limits and spending authorization are operator decisions, not runtime secrets.

### 4. Authorization / human operator

- **Explicit authorization for live synthetic GitHub mutations and provider calls** limited to the synthetic repository, one engineer task, corrected follow-up, approval, and one draft PR; no merge, no protected/main writes, no production repository. Also confirm retention/cleanup expectations for synthetic runs and draft PR.
- **Named human reviewer/publisher actors** (non-secret strings used in `actor` payloads; these are operator-supplied labels, not verified identities) and confirmation that final merge remains manual.

## Proposed live scope and actions requiring authorization (not executed)

1. Push the generated fictional permit fixture to the authorized synthetic GitHub owner/repo (`main` and `feature/phase-10` only; no production repo).
2. Configure runner settings and allowed base branch `feature/phase-10` for that synthetic repository; run preflight and isolation probe on the authorized Linux worker with pinned image and selected provider credentials loaded from secret storage.
3. Launch Attempt 1 through the authenticated API/UI for task `synthetic-permit-contact-preference`, with pinned `baseCommit`, profile `node-api@1`, approved scope `["src/", "fixtures/", "test.js"]`, and instructions that intentionally omit fixture correction. Expected: ordinary tests pass, `api-contract` fails, run becomes `blocked`, zero approvals/publications.
4. Launch corrected Attempt 2 with `parentRunId = Attempt 1`, `attempt = 2`, and updated instructions to fix both `src/form.js` and `fixtures/api-responses.json`. Expected: fresh `tests` and `api-contract` pass for new candidate digest, run reaches `review_ready`.
5. Human reviews exact candidate/diff, records separate approval (`POST /api/runs/:id/approve` with `actor`), then explicitly publishes one draft PR to `feature/phase-10` (`POST /api/runs/:id/publish` with dedicated head branch and `actor`); confirm exactly one draft PR, no merge, and no protected branch target.
6. Negative/operational handling: record deterministic test evidence for wrong-target/protected-branch rejection, stale/changed-candidate approval invalidation, duplicate publication 409/reconciliation, and interrupted-run `reconcile` handling; do not attempt unsafe real protected-branch or final-merge writes. Retain redacted evidence and clean up disposable containers/credential files per the evidence protocol.

## Ready / not-ready assessment

**Not ready for live M5 execution.** The local preparation host has verified fixture behavior, policy/profile gates, the full backend suite, and real MySQL 8 integration in a disposable container; the Linux container boundary was only previously verified on another host and cannot be validated on this Windows host. No authorized synthetic GitHub repository/token, pinned worker image with runner CLI, selected runner/provider credential, persistent live server/MySQL environment, or live-call authorization has been supplied. Once the inputs above are provided and preflight/isolation pass on the authorized Linux worker, M5 can proceed under the runbook and the explicit authorization listed above.
