# Runner setup and release operations

Agent Supervisor supports self-hosted **Claude Code**, **Codex**, and **OpenCode** runners behind one internal contract. The public task contract never contains runner/provider IDs.

## Install prerequisites

- Node.js 24 (tested on 24.18.0); frontend tooling requires Node ^22.12 or ^24, npm
- MySQL 8 (or mock DB for tests)
- At least one pinned runner CLI installed in the dedicated worker account/container
- A GitHub repository configured with `GITHUB_TOKEN`, `GITHUB_OWNER`, `GITHUB_REPO` and `AGENT_REPOSITORY_IDS` in the server `.env`

```bash
npm install
cp .env.example .env
npm run web:build          # builds Vue app into web/dist, served at /app
npm run agent:preflight    # validates runner settings, pinned versions and isolation config
npm run agent:isolation-check  # live sentinel boundary probe (must pass before private code)
```

## Worker runtime isolation

Settings checks are not runtime isolation. Before running against private code:

- Use a dedicated worker account or container with filesystem isolation.
- Keep `AGENT_WORKER_HOME` and `AGENT_WORKSPACE_ROOT` under a dedicated `AGENT_WORKER_ROOT` (both `chmod 700`), outside the interactive user home and source repository.
- On macOS, enable the built-in OS sandbox boundary with `AGENT_SANDBOX_ENABLED=true`, `AGENT_SANDBOX_BACKEND=sandbox-exec`, and `AGENT_WORKER_ROOT`/`AGENT_WORKER_HOME`/`AGENT_WORKSPACE_ROOT` (`chmod 700`). The generated Sandbox profile denies reads of the operator home, temp roots, sibling repositories and keychain/config files, denies writes outside the worker root, and re-allows only the worker root, Node runtime and resolved CLI install paths. When the outer sandbox is active, the Codex adapter uses `--dangerously-bypass-approvals-and-sandbox` because Codex's nested Seatbelt sandbox cannot initialize inside the outer sandbox; the outer boundary remains authoritative.
- On Linux, enable the built-in Docker container boundary with `AGENT_SANDBOX_ENABLED=true`, `AGENT_SANDBOX_BACKEND=linux-container`, `AGENT_SANDBOX_CONTAINER_IMAGE=<locally present pinned image>`, and `AGENT_WORKER_ROOT`/`AGENT_WORKER_HOME`/`AGENT_WORKSPACE_ROOT` (`chmod 700`). The image must contain Node/npm and the selected pinned runner CLI(s); runtime image pulls are disabled (`--pull=never`). Each command runs in a short-lived `docker run --rm --init` container with a read-only root, writable `/tmp` tmpfs, dropped capabilities, `no-new-privileges`, PID limit, and the host worker UID/GID. Only `AGENT_WORKER_ROOT` is mounted read-write at the same path plus optional read-only `AGENT_SANDBOX_READ_PATHS`; verification commands use `--network none`, while runner tasks use `bridge` or `AGENT_SANDBOX_CONTAINER_NETWORK` (`host` is rejected). Only allowlisted sanitized worker/provider variables are forwarded (by name via `--env`, never values in argv); `PATH` is not forwarded, so commands execute with the image PATH. Use `AGENT_SANDBOX_CONTAINER_PASS_ENV` only for explicitly approved extra provider variable names. Preflight checks the Linux host, Docker daemon, local image and pinned CLI versions inside the container; isolation probes also run inside the container.
- Run `node scripts/agent-isolation-check.js` (or `npm run agent:isolation-check`) with the actual worker env. It plants harmless sentinel files in a host location and a sibling repo, then probes from the worker environment that both are unreadable, git/GitHub credentials (including `gh auth`) are unavailable, and the intended workspace is writable/readable. If it fails, fix the boundary before running private code. Without a sandbox/dedicated account the probe is expected to fail and reports `ok: false`.
- The built-in verification boundaries are macOS `sandbox-exec` and Linux `linux-container` (Docker). Windows is a test/development environment only and is not a supported live worker verification boundary. A container serving `/app/` is not proof that this worker boundary exists.
- Runner adapters receive a sanitized environment (`buildWorkerEnv`): host `GITHUB_TOKEN`, `GH_TOKEN`, `SSH_AUTH_SOCK`, `PORTAL_SECRET`, `JULES_API_KEY` and unrelated secrets are removed. Only explicit provider variables are passed.
- The disposable checkout is a fresh clone detached at the run's `baseCommit`, with `origin` removed and git hooks disabled. The supervisor stores the exact candidate patch artifact/digest; verification and publication use fresh workspaces built from that artifact. Check evidence is also bound to the exact check-definition digest so changing a check definition requires fresh verification, and scope verification enforces approved paths plus `mustChange` and `mustLeaveAlone` rules against the final diff.

## Pinned runners and required variables

Record the exact tested versions in deployment config. Tested versions include `claude 2.1.295`, `codex-cli 0.150.1`, and `opencode v2.5.1`.

### Claude Code (`claude_code`)

Non-interactive entry point: `claude --bare --no-session-persistence -p <prompt> --output-format stream-json --verbose --model <model> --allowedTools <tools> --permission-mode dontAsk --permission-prompts none`. Bare mode skips hooks/skills/MCP discovery and does not use subscription login.

```bash
AGENT_CLAUDE_CODE_VERSION=2.1.295
AGENT_CLAUDE_CODE_MODEL=<approved-model>
AGENT_CLAUDE_ALLOWED_TOOLS=Read,Edit,Bash   # explicit reviewed tool allowlist
AGENT_CLAUDE_NETWORK_POLICY=provider-only   # documented boundary for worker
ANTHROPIC_API_KEY=<provider-key>
# optional: ANTHROPIC_BASE_URL, AGENT_CLAUDE_CODE_BIN, AGENT_CLAUDE_PERMISSION_MODE
# optional: AGENT_CLAUDE_MAX_BUDGET_USD, AGENT_CLAUDE_TIMEOUT_MS
# alternative to ANTHROPIC_API_KEY: reviewed bare-mode apiKeyHelper command passed via --settings JSON
# AGENT_CLAUDE_API_KEY_HELPER=/absolute/path/to/reviewed-credential-helper
```

### Codex (`codex`)

Non-interactive entry point: `codex exec --json --ephemeral --color never --sandbox <read-only|workspace-write> --cd <workspace> --model <model> --output-last-message <tmp> -` with the task prompt on stdin.

```bash
AGENT_CODEX_VERSION=0.150.1
AGENT_CODEX_MODEL=<approved-model>
AGENT_CODEX_SANDBOX=workspace-write      # danger-full-access is rejected by preflight
CODEX_HOME=/path/under/AGENT_WORKER_ROOT/codex-home  # dedicated worker Codex home
# or OPENAI_API_KEY=<provider-key>
# optional: AGENT_CODEX_BIN
```

### OpenCode (`opencode`)

Non-interactive entry point: `opencode --standalone run --archived --format json --model <provider/model> <prompt>`. Standalone mode prevents attaching to the operator's shared service/personal sessions.

```bash
AGENT_OPENCODE_VERSION=2.5.1
AGENT_OPENCODE_MODEL=<provider>/<model>       # explicit provider/model required
AGENT_OPENCODE_STANDALONE=true
OPENCODE_CONFIG_DIR=/path/under/AGENT_WORKER_ROOT/opencode-config
# provider credential matching the provider prefix, e.g. OPENAI_API_KEY/ANTHROPIC_API_KEY/OPENROUTER_API_KEY/GEMINI_API_KEY
# optional: AGENT_OPENCODE_BIN
```

## Worker loop and logging

```bash
AGENT_WORKER_ENABLED=true
AGENT_WORKER_ID=supervisor-1
AGENT_WORKER_LEASE_MS=30000
AGENT_WORKER_POLL_INTERVAL_MS=2000
AGENT_AUTO_VERIFY=true
AGENT_LEGACY_JULES_ENABLED=false          # cutover: disable duplicate legacy poller
```

- Server stdout/stderr is the primary process log (preflight results, worker start, poller/GitHub messages).
- Each run has an ordered auditable event log: `GET /api/runs/:id/events?repositoryId=...`.
- Run details/check evidence: `GET /api/runs/:id?repositoryId=...`; publication/PR status: `GET /api/runs/:id/publication?repositoryId=...`.
- Expired worker leases become `interrupted` on startup/poll and require explicit operator reconciliation before retry.

## Check profiles

The verification workspace runs the repository's configured `tests` command plus the `api-contract` response-vs-OpenAPI check. When configured, it also runs a verifier-owned `runtime-behavior` check that calls the real application export, asserts expected behavior, and compares actual output against the response fixture.

```bash
AGENT_CHECK_TEST_COMMAND=npm
AGENT_CHECK_TEST_ARGS=test
AGENT_OPENAPI_SPEC=openapi.json
AGENT_OPENAPI_FIXTURES=fixtures/api-responses.json
# Optional verifier-owned behavior check:
# AGENT_BEHAVIOR_MODULE=src/form.js
# AGENT_BEHAVIOR_EXPORT=buildPermitResponse
# AGENT_BEHAVIOR_CASES_JSON='[{"name":"residential default","args":["residential"],"expected":{"permitType":"residential","contactPreference":"email"},"fixture":{"file":"fixtures/api-responses.json","method":"post","path":"/permits","status":201}}]'
```

Or configure profiles through `AGENT_CHECK_PROFILES_JSON` / registered definitions. Fixture format:

```json
{
  "responses": [
    { "method": "post", "path": "/permits", "status": 201, "body": { "permitType": "residential" } }
  ]
}
```

## Cost and token usage

- Runner results store USD cost in `cost_usd` and token usage separately in `usage_json` / API `usage` (`inputTokens`, `outputTokens`, `reasoningTokens`, `cacheReadTokens`, `cacheWriteTokens`, `totalTokens`).
- OpenCode Go can emit `cost: 0` with token counts even when no priced USD cost is available. Non-positive cost values are treated as **unknown USD cost** while token usage is still recorded.
- Budget guards (`AGENT_MAX_COST_USD_PER_RUN`, `AGENT_MAX_TASK_COST_USD`) and budget-gated automatic retries/fallback fail closed: if a configured budget cannot be enforced because prior cost is unknown, the retry/fallback is not launched.

## Per-repo defaults and choosing another runner

- Runner settings are stored per repository through `GET/PUT /api/repositories/:repositoryId/runner-settings` or the operator UI. A default is required and must be in the enabled set. Secrets are rejected and never returned.
- At launch: explicit operator selection overrides the repo default; otherwise the repo default is used. The resolved runner/version/source is persisted before queueing, and shown in the run timeline.
- Changing the repo default affects **future runs only**.
- If the selected runner is disabled, unconfigured, or not ready, launch returns a clear error and requires a new deliberate choice. There is no silent fallback or switching within an attempt. Choose a different runner by starting a new attempt/follow-up.
- All three runners normalize progress to the same event types and the same review/publication gate.

## Automated validation

Live execution is gated on an explicitly authorized synthetic repository, pinned runner/provider configuration, and a supported isolation environment. You can generate a local synthetic permit fixture repository with `npm run agent:create-synthetic-repo -- <target-directory>`; do not use real client data. Windows is not a supported live worker boundary.

Run backend tests with fake CLIs, intercepted HTTP, and the in-memory database:

```bash
npm test
```

Run the full backend + frontend + browser check (install the Playwright-managed Chromium browser once first):

```bash
npx --prefix web playwright install chromium
npm run test:all
```

On Linux with Docker, run the Linux container boundary integration suite against a locally present Node/npm image (temporary directories and `--rm` containers only; it refuses to run on non-Linux hosts or without an explicit image):

```bash
AGENT_SANDBOX_CONTAINER_IMAGE=<locally present pinned image> npm run test:linux-sandbox
```

On Windows, backend test files execute serially to avoid a Node 24/libuv parallel-teardown assertion, and the macOS `sandbox-exec` boundary test is skipped. The Linux container integration test is a separate Linux+Docker command and is not silently skipped as a pass.

## Live benchmark evaluation

`AGENT_EVAL_LIVE=true npm run agent:eval:live` runs a small repeatable benchmark with `AGENT_EVAL_CASES=clear,ambiguous,incorrect,recovery` and `AGENT_EVAL_REPEATS` (default 1). It records first-pass success, unnecessary questions on the clear task, legitimate clarification on the ambiguous task, verifier blocks on the deliberately restricted task, recovery after a blocked first attempt, token usage totals, unknown USD cost counts, and timeout cancellation confirmation. Timed-out runs are cancelled through the API and confirmed stopped; `AGENT_EVAL_MAX_TOTAL_COST_USD` stops further launches when the budget is reached or prior cost is unknown.

## Implementing another runner

Implement an adapter object `{ id, version, start(context) -> { result(), cancel() } }` under `src/agent/adapters/`, emit normalized progress through `context.emitProgress`, return one of `completed|needs_input|blocked|failed|cancelled`, add a preflight spec/readiness entry, register it in `src/agent/adapters/initialize.js`, and test success/malformed/missing-result/failure/cancellation with a mock CLI plus the shared verification/publication gate.

## Follow-ups

- Cloud-agent support (outside first release)
- Dedicated GitHub App installation onboarding
- Signed deduplicated GitHub webhooks if PR polling becomes a constraint
- Hosted multi-tenancy, terminal streaming, automatic merges (out of scope)
