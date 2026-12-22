# M5 live workflow setup runbook

Status: **setup preparation and worker isolation implementation complete; no live workflow has been executed and no external GitHub/provider/Telegram mutation has been performed.** R1/R2, local M4 readiness, the corrected synthetic fixture checks, and the Linux container worker boundary have been implemented and tested. M5 live execution remains gated on an explicitly authorized synthetic repository, selected runner/provider credentials, a pinned worker image, and the live server/MySQL host. Current dated audit and outstanding inputs are in [`m5-environment-readiness.md`](./m5-environment-readiness.md); placeholders/setup templates are in [`m5-templates/`](./m5-templates/) and redacted evidence belongs in [`m5-evidence/`](./m5-evidence/).

## Required operator selections (must be confirmed before any live call)

| Item | Required value | Current status |
| --- | --- | --- |
| Synthetic GitHub repository | `GITHUB_OWNER`/`GITHUB_REPO` (small fake permit app, no real data) | **Not selected** |
| Least-privilege GitHub token | Repository-scoped token for contents/issues/PR/checks; never given to workers | **Not provided** |
| Local mirror path | `AGENT_REPOSITORY_SOURCE_DIR` absolute path to clone of that repo, synced to M5 base commit | **Not selected** |
| Allowed phase branch | e.g. `feature/phase-10` (non-protected); configure `PUT /api/repositories/:repositoryId/publication-settings` | **Not configured** |
| Runner and pinned version | One of `claude_code`, `codex`, `opencode` with an exact tested version | **Not selected** |
| Provider/model/key | Explicit provider/model and key configured only in the server/worker environment | **Not provided** |
| Worker isolation host/image | Ubuntu/Linux host with Docker (`linux-container` backend) and a locally pinned Linux worker image containing Node/npm plus the selected pinned runner CLI; or macOS with `sandbox-exec` | **Linux container backend implemented and tested on the Ubuntu Docker host; pinned worker image with runner CLI not yet selected** |
| Server/MySQL | Running supervisor with MySQL 8 and a persistent `PORTAL_SECRET` | Local/Compose works; live host not yet chosen |

Do not infer permission to write to a production repository from this runbook. The synthetic repository must be explicitly authorized for M5. Keep tokens and API keys in the configured secret environment; do not paste them into chat or commit them.

## URL encoding rule for repository IDs

Repository IDs are `owner/repo` strings, but every repository API route uses **one** `:repositoryId` path segment. The router expects the slash to be percent-encoded as `%2F`:

```text
/api/repositories/<owner>%2F<repo>/runner-settings
/api/repositories/<owner>%2F<repo>/publication-settings
/api/repositories/<owner>%2F<repo>/verify-github
```

Do **not** use `/api/repositories/<owner>/<repo>/...` (that is two path segments and returns 404). In query strings also encode the ID: `?repositoryId=<owner>%2F<repo>`. In JavaScript clients use `encodeURIComponent('owner/repo')`; do not double-encode an already encoded path segment.

## 1. Create the synthetic fixture repository locally (no network)

```bash
node scripts/create-synthetic-permit-repo.js /absolute/path/outside/supervisor/synthetic-permit-app
# or: npm run m5:create-synthetic-repo -- /absolute/path/outside/supervisor/synthetic-permit-app
```

The generator creates a fictional permit application with:

- `src/form.js` base implementation whose `buildPermitResponse()` returns `{ permitType }` (missing `contactPreference`);
- `package.json` + `test.js` (ordinary unit test passes at base);
- `openapi.json` requiring `permitType` + `contactPreference`;
- `fixtures/api-responses.json` containing the actual base application output, which lacks `contactPreference` (so an agent attempt that updates form code but not the fixture is blocked by the independent API-contract check);
- Git `main` and `feature/phase-10` branches, with the base commit reported as JSON.

The fixture test (`tests/m5Setup.test.js`) imports the generated `src/form.js`, checks that the fixture records the real application output, verifies the base output fails the OpenAPI contract, simulates the corrected follow-up function returning both required fields, writes the fixture from that corrected function's actual output, and verifies the corrected output passes and matches the recorded fixture. Changing only the fixture without correcting the application still fails.

Push only to the explicitly authorized synthetic GitHub repository, or set up a new explicitly named synthetic repo. Never push this fixture to a real/production repository without authorization.

## 2. Configure the live server/worker environment

Use the setup values from [`github-setup.md`](./github-setup.md) and [`runner-setup.md`](./runner-setup.md). Minimal M5 environment shape (fill from your selected synthetic scope; do not commit a real `.env`):

```bash
PORT=3000
PORTAL_SECRET=<random persistent secret>
DB_HOST=<mysql host>
DB_PORT=<mysql port>
DB_NAME=<supervisor db>
DB_USER=<supervisor db user>
DB_PASS=<supervisor db password>

GITHUB_OWNER=<synthetic owner>
GITHUB_REPO=<synthetic repo>
GITHUB_TOKEN=<least-privilege token for synthetic repo only>
AGENT_REPOSITORY_IDS=<synthetic owner>/<synthetic repo>
AGENT_REPOSITORY_SOURCE_DIR=<absolute path to local clone/mirror>

# Dedicated worker directories (chmod 700, outside the repository)
AGENT_WORKER_ROOT=/srv/agent-supervisor-worker
AGENT_WORKER_HOME=/srv/agent-supervisor-worker/home
AGENT_WORKSPACE_ROOT=/srv/agent-supervisor-worker/workspaces

# Linux container boundary (recommended for the Ubuntu Docker host)
AGENT_SANDBOX_ENABLED=true
AGENT_SANDBOX_BACKEND=linux-container
# Pinned locally present image containing Node/npm and the selected runner CLI.
# Docker runtime pulls are disabled (--pull=never); preflight checks this image.
AGENT_SANDBOX_CONTAINER_IMAGE=<pinned local image ref, e.g. node:24@sha256:... extended with the pinned CLI>
# Optional: custom Docker network for runner tasks (verification always uses --network none)
# AGENT_SANDBOX_CONTAINER_NETWORK=bridge
# Optional: extra provider env variable names to pass into the container (no PATH/Docker/host secrets)
# AGENT_SANDBOX_CONTAINER_PASS_ENV=<extra provider env name(s), comma-separated>
# Optional: Docker CLI path or explicit read-only host bundle mounts
# AGENT_SANDBOX_DOCKER_BIN=/usr/bin/docker
# AGENT_SANDBOX_READ_PATHS=<absolute host path(s), comma-separated>

# macOS alternative: use sandbox-exec instead of linux-container
# AGENT_SANDBOX_BACKEND=sandbox-exec

# Selected runner only (example: claude_code)
AGENT_CLAUDE_CODE_VERSION=<pinned tested version>
AGENT_CLAUDE_CODE_MODEL=<approved model>
AGENT_CLAUDE_ALLOWED_TOOLS=Read,Edit,Bash
AGENT_CLAUDE_NETWORK_POLICY=provider-only
ANTHROPIC_API_KEY=<worker provider key>
AGENT_WORKER_ENABLED=true
AGENT_AUTO_VERIFY=true
AGENT_LEGACY_JULES_ENABLED=false
AGENT_CHECK_PROFILES_JSON='{"node-api@1":{"id":"node-api","version":1,"checks":[{"checkKey":"tests","type":"command","required":true,"command":"npm","args":["test"]},{"checkKey":"api-contract","type":"openapi","required":true,"specPath":"openapi.json","fixtures":["fixtures/api-responses.json"]}]}}'
```

Linux container behavior:

- The worker image must already exist locally (pinned by digest/tag) and contain Node/npm (used by the isolation probe and command checks) plus the selected pinned runner CLI on the image `PATH` or at the configured absolute binary path. Runtime pulls are never performed.
- Each command runs in a short-lived `docker run --rm --init --pull=never` container with `--read-only`, a writable `/tmp` tmpfs, `--cap-drop ALL`, `--security-opt no-new-privileges`, `--pids-limit 256`, and the host worker UID/GID mapped as container `--user` so the worker account retains access to its `chmod 700` directories.
- Only `AGENT_WORKER_ROOT` is mounted read-write at the same path; optional `AGENT_SANDBOX_READ_PATHS` are read-only. Verification commands additionally use `--network none`; runner/provider calls use `bridge` (or the configured Docker network; `host` is rejected). Host Docker socket, credentials, `/tmp`, the source repository, and other host paths are not mounted.
- The container receives only the sanitized worker environment allowlist (worker home/temp/locale/git-safety/provider variables) via `--env NAME`; values are never placed in Docker argv. Host `GITHUB_TOKEN`, `GH_TOKEN`, `PORTAL_SECRET`, `SSH_AUTH_SOCK`, `PATH`, Docker connection variables, and unlisted secrets are not forwarded. Extra provider variable names require explicit `AGENT_SANDBOX_CONTAINER_PASS_ENV`.
- Check profile commands (`npm`, `node`, etc.) execute inside the image, so keep required test tooling in the worker image. `AGENT_CLAUDE_CODE_BIN`/other runner binary paths must be resolvable inside the container (or mounted read-only via `AGENT_SANDBOX_READ_PATHS` and present at the same absolute path).
- Put provider secrets in the server/worker environment only, not in the image, Compose file, repository, or chat. Docker daemon operators can inspect container environment/state while a container runs; restrict Docker access and remove containers promptly (the wrapper uses `--rm` and force-cleans on abort/timeout).

For Codex/OpenCode, replace the runner-specific block with the documented pinned settings in [`runner-setup.md`](./runner-setup.md) (`CODEX_HOME`, `OPENCODE_CONFIG_DIR`, provider key matching the model prefix, etc.). Do not enable multiple real runners until each is individually exercised/approved.

## 3. Pre-flight and isolation gate (must pass before live execution)

In the actual worker environment:

```bash
npm ci
npm ci --prefix web
npm run web:build
npm run agent:preflight
npm run agent:isolation-check
```

A failure stops live execution. Preserve redacted JSON outputs (no provider keys, no personal paths/logs beyond safe summary fields). On Linux with Docker, `npm run agent:preflight` validates the Linux host platform, Docker daemon OS (`linux`), the pinned container image's local presence, and each runner CLI's version **inside the container image** (a version probe under the same boundary, without provider credentials). `npm run agent:isolation-check` runs the sentinel/credential/workspace probe inside the container; it must report all checks passed. On failure, fix the image/configuration; do not disable sandboxing or set test flags in a real deployment.

For the Ubuntu worker host, the boundary itself can also be exercised with the dedicated integration test (requires Linux + Docker and an existing local Node/npm image; it uses temporary directories/containers only):

```bash
AGENT_SANDBOX_CONTAINER_IMAGE=<locally available pinned image with Node/npm> \
  npm run test:linux-sandbox
```

On macOS the built-in `sandbox-exec` boundary is the supported path. Windows live worker verification is unsupported.

## 4. Start server and configure synthetic repository

```bash
npm start
# or: docker compose up -d --build
```

Using `x-portal-key: $PORTAL_SECRET` (or operator UI at `/app/projects`), with `BASE=http://127.0.0.1:3000`, `REPO='<owner>%2F<repo>'` (URL-encoded repository ID), and `KEY="x-portal-key: $PORTAL_SECRET"`:

```bash
# 1. Confirm repository identity + push permission.
curl -fsS -X POST -H "$KEY" \
  "$BASE/api/repositories/$REPO/verify-github"

# 2. Explicit runner settings for this repository.
curl -fsS -X PUT -H "$KEY" -H 'content-type: application/json' \
  -d '{"enabledRunners":["claude_code"],"defaultRunner":"claude_code"}' \
  "$BASE/api/repositories/$REPO/runner-settings"

# 3. Allowed publication base: phase branch only (never main/master/develop).
curl -fsS -X PUT -H "$KEY" -H 'content-type: application/json' \
  -d '{"allowedBaseBranches":["feature/phase-10"]}' \
  "$BASE/api/repositories/$REPO/publication-settings"
```

Then confirm:

1. Check profile `node-api@1` uses `npm test` + `openapi.json` / `fixtures/api-responses.json`.
2. The local mirror includes the M5 base commit and `feature/phase-10`.
3. Runner readiness reported by `GET /api/repositories/$REPO/runner-settings` shows the selected runner configured/ready at the pinned version from the container probe.

## 5. Required live evidence sequence

### 5.1 Attempt 1 (blocked contract mismatch)

Launch the synthetic task through normal authenticated API/UI:

```bash
curl -fsS -X POST -H "$KEY" -H 'content-type: application/json' \
  "$BASE/api/runs?repositoryId=$REPO" \
  -d '{
    "task": {
      "contractVersion": 1,
      "repositoryId": "<owner>/<repo>",
      "taskReference": "synthetic-permit-contact-preference",
      "issueReference": null,
      "acceptanceCriteria": [
        "buildPermitResponse returns permitType and contactPreference",
        "The synthetic permit application unit test passes"
      ],
      "approvedScope": {
        "summary": "Synthetic permit application form logic and fixtures",
        "paths": ["src/", "fixtures/", "test.js"]
      },
      "checkProfile": { "id": "node-api", "version": 1 },
      "baseCommit": "<M5 base commit SHA>",
      "instructions": "Add contactPreference handling to src/form.js for the synthetic permit application. Keep the existing ordinary unit test passing."
    },
    "attempt": 1,
    "parentRunId": null,
    "runnerSelection": { "runnerId": "claude_code" }
  }'
```

The first prompt intentionally asks for form behavior without instructing the agent to update fixtures, so the base response fixture remains stale. Expected evidence: ordinary `tests` check passes, independent `api-contract` check fails because `fixtures/api-responses.json` lacks `contactPreference`, run ends `blocked` with `checks_failed`, zero approvals/publications. If a live model also updates the fixture on attempt 1, do not alter evidence; record the deviation and create a distinct contract-mismatch task/variant rather than falsifying the result.

Inspect the blocked run and its ordered evidence (URL-encoded query):

```bash
curl -fsS -H "$KEY" "$BASE/api/runs/$RUN1?repositoryId=$REPO"
curl -fsS -H "$KEY" "$BASE/api/runs/$RUN1/events?repositoryId=$REPO"
```

### 5.2 Correcting a blocked attempt (exact procedure)

`POST /api/runs/:id/follow-up` **does not accept `blocked` runs** — it only accepts `needs_input` runs and returns `409 FOLLOW_UP_NOT_ALLOWED` for a blocked run. Do not use follow-up for the contract-mismatch block.

Use one of these two supported paths:

#### Option A — direct next attempt with corrected instructions and a parent-run reference (works for any blocked run)

1. Read `$RUN1` with `GET /api/runs/$RUN1?repositoryId=$REPO`. Keep its `taskRef`, `baseCommit`, `attempt`, and contract fields.
2. Submit a new attempt with the same `taskReference`, `attempt = 1 + blocked.attempt`, `parentRunId = $RUN1`, and updated `task.instructions`:

```bash
curl -fsS -X POST -H "$KEY" -H 'content-type: application/json' \
  "$BASE/api/runs?repositoryId=$REPO" \
  -d '{
    "task": {
      "contractVersion": 1,
      "repositoryId": "<owner>/<repo>",
      "taskReference": "synthetic-permit-contact-preference",
      "issueReference": null,
      "acceptanceCriteria": [
        "buildPermitResponse returns permitType and contactPreference",
        "The synthetic permit application unit test passes"
      ],
      "approvedScope": {
        "summary": "Synthetic permit application form logic and fixtures",
        "paths": ["src/", "fixtures/", "test.js"]
      },
      "checkProfile": { "id": "node-api", "version": 1 },
      "baseCommit": "<same M5 base commit SHA>",
      "instructions": "The previous attempt was blocked because the api-contract check failed: fixtures/api-responses.json did not include the required contactPreference field. Update src/form.js so buildPermitResponse returns both permitType and contactPreference, and update fixtures/api-responses.json to match the actual corrected response. Keep the ordinary test passing."
    },
    "attempt": 2,
    "parentRunId": <blocked run id>,
    "runnerSelection": { "runnerId": "claude_code" }
  }'
```

`attempt` must equal the blocked attempt + 1. The new run persists `parentRunId` (visible as `run.parentRunId`) and the updated contract/instructions; the blocked run remains unchanged as history. Use a `launchKey` if you need client-side duplicate-launch protection.

#### Option B — supported planning-item path (if attempt 1 was launched from a planning item)

If the blocked run was started with `POST /api/planning/items/:id/start-run`, the planning item's `currentRunId` still points to the blocked run and its fields (`acceptanceCriteria`, `approvedScope`, `checkProfile`, `baseCommit`) are retained.

1. Update the planning item's instructions:

```bash
curl -fsS -X PATCH -H "$KEY" -H 'content-type: application/json' \
  "$BASE/api/planning/items/<itemId>" \
  -d '{"instructions":"The previous attempt was blocked by api-contract because fixtures/api-responses.json lacked contactPreference. Update src/form.js to return both permitType and contactPreference, and update fixtures/api-responses.json to match the actual corrected response. Keep the ordinary test passing."}'
```

2. Start the next attempt:

```bash
curl -fsS -X POST -H "$KEY" -H 'content-type: application/json' \
  "$BASE/api/planning/items/<itemId>/start-run" \
  -d '{"actor":"reviewer-name","runnerSelection":{"runnerId":"claude_code"}}'
```

`start-run` derives `attempt = previous.attempt + 1`, records the previous blocked run as `parentRunId`, and starts the next attempt from the item's retained base/contract plus the updated instructions. Unsatisfied dependencies or incomplete item fields still block with explicit 409/422 errors. If attempt 1 was not created from a planning item, use Option A (or create a planning item first and start it).

Expected attempt 2 evidence: fresh `tests` and `api-contract` evidence bound to the new candidate patch digest, run reaches `review_ready` (no approval/publication yet). Verify the checks match the old/new candidate digest and the new candidate's fixture came from the actual corrected function output.

### 5.3 Human review and draft PR publication

```bash
# Human approval of the exact review_ready candidate.
curl -fsS -X POST -H "$KEY" -H 'content-type: application/json' \
  -d '{"actor":"reviewer-name"}' \
  "$BASE/api/runs/$RUN2/approve?repositoryId=$REPO"

# Publish to the configured non-protected phase branch as a draft PR; never merges.
curl -fsS -X POST -H "$KEY" -H 'content-type: application/json' \
  -d "{\"actor\":\"publisher-name\",\"headBranch\":\"agent-supervisor/run-$RUN2\",\"baseBranch\":\"feature/phase-10\"}" \
  "$BASE/api/runs/$RUN2/publish?repositoryId=$REPO"

curl -fsS -H "$KEY" \
  "$BASE/api/runs/$RUN2/publication?repositoryId=$REPO&refresh=true"
```

`headBranch` must be a dedicated valid non-protected branch distinct from `baseBranch`; `baseBranch` must be in the configured allowed phase branches. Confirm exactly one draft PR is created against `feature/phase-10`; no merge occurs and no protected branch is targeted.

### 5.4 Negative safety checks and retained evidence

- **Wrong-target and protected-branch rejection:** confirm the repository publication policy is limited to the exact non-protected phase branch (`feature/phase-10`), and retain deterministic automated regression evidence (R1/merge-safety suites) for rejection of protected/mismatched targets. Do not perform unsafe real protected-branch writes (`main`/`master`/`develop` or case variants) during the live demo.
- **Stale approval and changed-candidate invalidation:** changing the candidate invalidates prior approval; approval/publication with stale, mismatched, or absent evidence is rejected (409/blocked) before any GitHub write. Retain automated regression evidence and do not reuse an earlier candidate's approval.
- **Duplicate publication handling:** duplicate publication for the same run/head is rejected with 409 (`PUBLICATION_ALREADY_EXISTS`); reconcile via `GET /api/runs/$RUN2/publication?repositoryId=$REPO&refresh=true` instead of opening a second PR. Concurrent publication tests confirm at most one draft PR and no merge. Never retry a merge or protected-branch write.
- **Interrupted-run recovery:** if the server/worker stops or a worker lease expires during the live sequence, inspect `GET /api/runs/:id?repositoryId=$REPO`, `/events`, and `/publication`. Runs become `interrupted` with a terminal reason; reconcile explicitly via `POST /api/runs/:id/reconcile?repositoryId=$REPO` with `{ action: "retry" | "fail" | "cancel", actor, note }`, then verify state/events before launching any follow-up. Do not auto-retry publication; reconcile pending/ambiguous publication via `?refresh=true` first. Preserve the interrupted run/event evidence.
- **Redacted evidence collection and cleanup:** retain redacted evidence in the tracked [`m5-evidence/`](./m5-evidence/) layout: run/attempt IDs, parent-run link, runner/version, base commit, candidate patch digests, check outcomes including the `api-contract` failure on attempt 1 and pass on attempt 2, approval/publication events, timestamps, PR link, and human intervention notes. Never include `.env`, tokens, provider keys, `PORTAL_SECRET`, DB passwords, personal home paths, or real client data. Confirm short-lived sandbox containers are gone (`--rm`/cleanup), remove temporary fixture directories and untracked credential files from the host, keep durable MySQL audit records unless retention policy explicitly authorizes deletion, and do not close/delete the synthetic PR or repository without explicit owner authorization. Label synthetic replay (`/app/demo`), automated/intercepted tests, and live synthetic evidence separately; describe only the actually exercised runner as live-tested.

## 6. Current blockers to clear before starting

1. Select/authorize a synthetic GitHub repository and provide a least-privilege token.
2. Select one runner + exact pinned version + provider/model key.
3. Build/select and pin a local Linux worker image containing Node/npm and the selected pinned runner CLI (the Ubuntu Docker host currently has no runner CLIs installed on the host).
4. Provide/choose the live server + MySQL host and persistent portal secret.
5. Confirm permission to perform real synthetic GitHub issue/branch/draft-PR writes and provider calls.
6. See [`m5-environment-readiness.md`](./m5-environment-readiness.md) for the dated inventory, verified-vs-previously-verified table, prepared placeholders/templates, exact next commands, and grouped input ownership.
