# M5 live workflow setup runbook

Status: **setup preparation only; no live workflow has been executed and no external mutation has been performed.** The corrective R1/R2 gate and local M4 readiness are complete. M5 live execution remains gated on explicit operator selections, credentials, and a supported isolation environment.

## Required operator selections (must be confirmed before any live call)

| Item | Required value | Current status |
| --- | --- | --- |
| Synthetic GitHub repository | `GITHUB_OWNER`/`GITHUB_REPO` (small fake permit app, no real data) | **Not selected** |
| Least-privilege GitHub token | Repository-scoped token for contents/issues/PR/checks; never given to workers | **Not provided** |
| Local mirror path | `AGENT_REPOSITORY_SOURCE_DIR` absolute path to clone of that repo, synced to M5 base commit | **Not selected** |
| Allowed phase branch | e.g. `feature/phase-10` (non-protected); configure `PUT /api/repositories/:id/publication-settings` | **Not configured** |
| Runner and pinned version | One of `claude_code`, `codex`, `opencode` with an exact tested version | **Not selected** (Windows host only has Claude Code `2.1.101`, not the documented `2.1.295` pin, and Windows is not a supported live boundary) |
| Provider/model/key | Explicit provider/model and key passed only to the worker environment | **Not provided** |
| Worker isolation host | macOS with `sandbox-exec`, or a separately implemented/tested isolated Linux account/container boundary | **Not available/selected** (current workstation is Windows; reachable remote host `10.0.0.50` is Ubuntu with Node 20.20.2/Docker but has no runner CLIs and no tested live worker boundary) |
| Server/MySQL | Running supervisor with MySQL 8 (Compose or native) and a persistent `PORTAL_SECRET` | Local Compose works; live host not yet chosen |

Do not infer permission to write to a production repository from this runbook. The synthetic repository must be explicitly authorized for M5.

## 1. Create the synthetic fixture repository locally (no network)

```bash
node scripts/create-synthetic-permit-repo.js /absolute/path/outside/supervisor/synthetic-permit-app
```

The generator creates a fictional permit application with:
- `src/form.js` base implementation;
- `package.json` + `test.js` (ordinary unit test passes at base);
- `openapi.json` requiring `permitType` + `contactPreference`;
- `fixtures/api-responses.json` base response missing `contactPreference` (so an agent attempt that updates form code but not the fixture is blocked by the independent API-contract check);
- Git `main` and `feature/phase-10` branches, base commit reported as JSON.

Push only to the explicitly authorized synthetic GitHub repository, or set up a new explicitly named synthetic repo. Never push this fixture to a real/production repository without authorization.

## 2. Configure the live server/worker environment

Use the setup values from [`github-setup.md`](./github-setup.md) and [`runner-setup.md`](./runner-setup.md). Minimal M5 environment shape (fill from your selected synthetic scope; do not commit real `.env`):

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

# Worker boundary (macOS sandbox-exec example; Linux requires separately tested boundary)
AGENT_WORKER_ROOT=<dedicated worker root, chmod 700>
AGENT_WORKER_HOME=<under worker root, chmod 700>
AGENT_WORKSPACE_ROOT=<under worker root, chmod 700>
AGENT_SANDBOX_ENABLED=true
AGENT_SANDBOX_BACKEND=sandbox-exec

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

A failure stops live execution. Preserve redacted JSON outputs (no provider keys, no personal paths/logs beyond safe summary fields). On macOS the built-in `sandbox-exec` boundary is the supported path; on Windows live worker verification is unsupported; Linux requires a separately implemented and tested dedicated account/container boundary.

## 4. Start server and configure synthetic repository

```bash
npm start
# or: docker compose up -d --build
```

Using `x-portal-key: $PORTAL_SECRET` (or operator UI at `/app/projects`):
1. `POST /api/repositories/<owner>/<repo>/verify-github` — confirm identity + push permission.
2. `PUT /api/repositories/<owner>/<repo>/runner-settings` — enabled runner(s) + default.
3. `PUT /api/repositories/<owner>/<repo>/publication-settings` — allowed base branch `feature/phase-10` only (never `main`/`master`/`develop`).
4. Confirm check profile `node-api@1` uses `npm test` + `openapi.json` / `fixtures/api-responses.json`.
5. Confirm local mirror includes the M5 base commit and `feature/phase-10`.

## 5. Required live evidence sequence

1. **Attempt 1 (blocked contract mismatch):** launch the synthetic task through normal authenticated API/UI. Fake/real runner must pass `npm test` while the API-contract check fails because the response fixture lacks `contactPreference`. Expect run `blocked` with `checks_failed`, zero approval/publication.
   - Prompt/scope guidance should intentionally allow a first attempt that adds form behavior but does not update the fixture; use a follow-up/instructions that requires the contract fixture update. If the live model updates both on attempt 1, do not alter evidence; record the deviation and create a distinct contract-mismatch task/variant rather than falsifying the result.
2. **Human follow-up:** use the operator follow-up/rework path to request the corrected fixture/form response; produce attempt 2 with fresh passing `tests` + `api-contract` evidence bound to the new patch digest -> `review_ready`.
3. **Human review + draft PR:** explicit `POST /api/runs/:id/approve` with actor, then `POST /api/runs/:id/publish` to `feature/phase-10`; confirm one draft PR, never merge.
4. **Negative safety checks:** confirm duplicate publication rejected 409, changed candidate invalidates approval, protected merge blocked; prefer deterministic automated tests for dangerous negative cases (already covered) and do not attempt unsafe real protected-branch writes.
5. **Retain redacted evidence:** run/attempt IDs, runner/version, base commit, patch digest, check outcomes, approval/publication events, timestamps, PR link, and human intervention notes. Label synthetic replay and automated/intercepted tests separately from this live evidence. Describe only the actually exercised runner as live-tested; other adapters remain automated-test-covered.

## 6. Current blockers to clear before starting

1. Select/authorize a synthetic GitHub repository and provide a least-privilege token.
2. Select one runner + exact pinned version + provider/model key.
3. Provide a supported isolation host (macOS `sandbox-exec` or separately tested Linux account/container boundary) with worker directories under a dedicated root.
4. Provide/choose the live server + MySQL host and persistent portal secret.
5. Confirm permission to perform real synthetic GitHub issue/branch/draft-PR writes and provider calls.
