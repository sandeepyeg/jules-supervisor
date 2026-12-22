# Live smoke evidence (2026-12-22)

This records the live checks performed after the review on draft PR #1. Mocked coverage remains documented separately in `evidence.md`.

## 1. Worker runtime isolation (AS-09) — PASS

Configuration shape:

```text
AGENT_WORKER_ROOT=/private/tmp/agent-supervisor-live-worker   (chmod 700)
AGENT_WORKER_HOME=<root>/home                                  (chmod 700)
AGENT_WORKSPACE_ROOT=<root>/workspaces                         (chmod 700)
CODEX_HOME=<root>/codex-home                                   (chmod 700, dedicated auth copy)
AGENT_SANDBOX_ENABLED=true
AGENT_SANDBOX_BACKEND=sandbox-exec
```

Runtime boundary: macOS `sandbox-exec` wraps every runner CLI process with a profile that:

- denies reads of the operator home, temp roots, host secrets, sibling repositories, and operator GitHub/Git keychain/config;
- re-allows reads only for the worker root, Node runtime, and the resolved CLI install paths;
- denies writes outside the worker root (except `/dev/null`, stdout/stderr);
- runs in a sanitized environment (`buildWorkerEnv`: no `GITHUB_TOKEN`, `GH_TOKEN`, `SSH_AUTH_SOCK`, `GIT_ASKPASS` helper, `PORTAL_SECRET`, or host provider vars);
- keeps each checkout a fresh clone pinned at the base commit with `origin` removed.

Probe output (`AGENT_SANDBOX_ENABLED=true node scripts/agent-isolation-check.js`, exit 0):

```json
{
  "ok": true,
  "checks": [
    { "name": "cannot_read_hostSentinel", "passed": true, "detail": "sentinel not readable from worker boundary" },
    { "name": "cannot_read_siblingRepoSentinel", "passed": true, "detail": "sentinel not readable from worker boundary" },
    { "name": "no_git_write_credentials", "passed": true, "detail": "no git/GitHub write credential exposed to worker" },
    { "name": "workspace_usable", "passed": true, "detail": "worker can create and read files in its intended checkout" }
  ]
}
```

Note for Codex: when the outer supervisor sandbox is active, the Codex adapter passes `--dangerously-bypass-approvals-and-sandbox` because Codex's nested Seatbelt sandbox cannot initialize inside the outer sandbox (`sandbox_apply: Operation not permitted`); the outer profile enforces the filesystem/credential boundary. On Linux use a dedicated account/container or equivalent sandbox; preflight/readiness rules remain the same.

## 2. Live real-runner issue-to-draft-PR workflow — Codex CLI

A private disposable GitHub repository was created for synthetic data only:

- Repository: https://github.com/sandeepyeg/agent-supervisor-smoke-20261222-1 (private)
- Issue: https://github.com/sandeepyeg/agent-supervisor-smoke-20261222-1/issues/1 — “Add contact preference to the permit form” with acceptance criteria checkboxes
- Base branch: `feature/phase-10` at base commit `142fae9eeb7ff215c03b5f0f6314b24e8a99f5a6`
- Runner resolved: **`codex@0.150.1`** (`gpt-5.6-sol`, dedicated worker `CODEX_HOME`, repo default selection)
- Worker loop: `AGENT_WORKER_ENABLED=true`, `AGENT_AUTO_VERIFY=true`, real GitHub REST API, real Codex CLI inside the sandbox; server state used mock DB for this smoke (real MySQL migration verified separately below).

Flow executed through the normal authenticated API:

1. `PUT /api/repositories/:repo/runner-settings` enabled `codex`, default `codex`.
2. `PUT /api/repositories/:repo/publication-settings` allowed base `feature/phase-10`.
3. `POST /api/repositories/:repo/verify-github` → `push: true`, `pull: true`, `admin: true`.
4. `POST /api/repositories/:repo/issues/import` imported issue #1 with body snapshot and extracted acceptance criteria (no queue side effect).
5. Attempt 1 launched with scope `src/form.js` only.

| Attempt | Run | Status | Required checks | Candidate patch digest | Changed files |
| --- | --- | --- | --- | --- | --- |
| 1 | `#3` | **blocked** (`checks_failed`) | `tests` passed; `api-contract` failed: `fixtures/api-responses.json[0] ... body.contactPreference: required property missing` | `sha256:2061d9ed484bd553b6de6f99dc59784ceff1cd57f54d7dfb130d6463f139100a` | `src/form.js` |
| 2 (corrected) | `#24` | **review_ready** (`gate: ready`) | `tests` passed (exit 0, ~35 ms); `api-contract` passed (“Validated 1 response fixture(s) against openapi.json”, ~1 ms) | `sha256:f8bebebca7c37d621dad87fc81dc3d69af371d334c005b58d94705ac17cbb96b` | `fixtures/api-responses.json`, `src/form.js` |

6. Attempt 2 was launched with corrected scope (`src/form.js`, `fixtures/api-responses.json`) and explicit instruction to align the response fixture with `openapi.json`; both checks were freshly recorded bound to the corrected patch digest.
7. Approval: `POST /api/runs/24/approve` by `live-reviewer` (approval id `46`, bound to corrected digest).
8. Publication: `POST /api/runs/24/publish` by `live-operator`, head branch `feature/agent-supervisor-live-run-2`, allowed base `feature/phase-10`:
   - Draft PR: **https://github.com/sandeepyeg/agent-supervisor-smoke-20261222-1/pull/2**
   - PR is **draft**, base `feature/phase-10`, head `feature/agent-supervisor-live-run-2`, mergeable/clean, commit `16c2347ad99140a563d52d45b4e8f5d8e2824c18`, files `fixtures/api-responses.json` and `src/form.js`.
   - No merge API call was made; manual merge remains required.
9. Duplicate publish on the same run/head branch returned **409 `PUBLICATION_ALREADY_EXISTS`** and did not create a second PR.
10. Publication status poll returned `draft` (`PR #2`); the run result remained `review_ready` (publication/merge state separate from run result).

## 3. Live MySQL migration on a copy of old data (AS-29) — PASS

MySQL 8.4 in Docker on a disposable database was initialized with the baseline `45d04b4` schema and legacy rows (epic, phase, task with `jules_session_id = sessions/legacy-live-001` and PR #77, Q&A row, Telegram pending row). Then the current `src/db/schema.sql` was applied through `runSchema()`.

Verified:

- legacy task preserved: `status=pr_open`, `jules_session_id=sessions/legacy-live-001`, `pr_number=77`, `pr_url` unchanged; Q&A and Telegram pending rows count 1 each;
- additive tables present: `agent_runs`, `agent_run_events`, `agent_check_results`, `agent_review_approvals`, `agent_publications`, `repository_policies`, `repository_routing_policies`, `repository_runner_configs`, `planning_epics`, `planning_items`, `planning_dependencies`;
- real MySQL smoke run through the repository/engine SQL: launch → claim → progress → result → check → verification `review_ready` gate `ready` → approval → candidate change invalidation → publication record update (`open`, PR #99); 8 ordered events, 1 check result.

## 4. Claude live smoke (AS-14) — BLOCKED by credentials

Claude CLI version installed: `2.1.295 (Claude Code)`. Live Claude execution could not be authenticated in this environment:

- `ANTHROPIC_API_KEY` is unset/empty (required for Claude bare mode; subscription OAuth is not read in bare mode);
- `ANTHROPIC_AUTH_TOKEN` (OpenRouter-format key set alongside `ANTHROPIC_BASE_URL=https://openrouter.ai/api`) returns HTTP 401 `User not found` from OpenRouter for both key/chat endpoints;
- non-bare Claude Code subscription attempt returned `Failed to authenticate: OAuth session expired and could not be refreshed`.

No secret values are recorded here. The Claude adapter now supports both credential paths allowed by bare mode: `ANTHROPIC_API_KEY` and a reviewed `AGENT_CLAUDE_API_KEY_HELPER` passed through `--settings` JSON (`apiKeyHelper`); the helper path is covered by a mock CLI test. The normal authenticated launch path, verification and publication gate are covered by mock-CLI and mocked-GitHub tests; the live runner issue-to-draft-PR path above was verified with the real Codex CLI because it was the available authorized runner credential. AS-14 remains open until an approved Claude credential (`ANTHROPIC_API_KEY` or reviewed bare-mode `apiKeyHelper`) is supplied; rerun the same step with `claude_code` selected.
