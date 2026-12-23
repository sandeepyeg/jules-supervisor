# Agent Supervisor (formerly Jules Supervisor)

Agent Supervisor is a developer tool for coordinating coding-agent tasks and reviewing the changes they produce. The repository contains the original Jules integration, an Express and MySQL backend, and the self-hosted workflow that takes a planned work item through a Claude Code, Codex, or OpenCode run, independent verification, and human draft-PR review.

## Live public site

**🌐 [https://supervisor.sandeepbuilds.com/](https://supervisor.sandeepbuilds.com/)**

The public site is a standalone static artifact with a fictional browser-only interactive demo, walkthrough, documentation index and product screenshots. It requires no backend, database, provider key or operator account and is kept separate from the private operator workspace.

## Getting started

The repository builds two separate Vue artifacts:

- **Private operator app:** `npm run web:build` writes `web/dist`, served by Express at `/app/`. It requires a configured MySQL instance and `PORTAL_SECRET` and shows operator sign-in when unauthenticated.
- **Standalone public site/demo:** `npm run web:public:build` writes `web/dist-public`, a static artifact with public home, browser-only fictional demo and docs index. It requires no backend or credentials and must never be published together with `.env`, `server.js`, worker artifacts or the private build.

Use the [runner setup guide](./docs/agent-supervisor/runner-setup.md) and [deployment guide](./docs/agent-supervisor/deployment.md) to configure a self-hosted instance. Configure `GITHUB_TOKEN`, `GITHUB_OWNER`, `GITHUB_REPO` and `AGENT_REPOSITORY_IDS` for one least-privilege repository in `.env`.

```bash
npm ci
npm ci --prefix web
npm run web:build
npm run web:public:build
```

After configuring `.env` and starting MySQL, run `npm start`. Open `/app/` for the private operator workspace (`/` redirects there, and the former public homepage/demo routes redirect to Work/sign-in). Preview the separate static public build with `npm run web:public:preview` and publish only `web/dist-public`.

> **Google Jules wind-down:** Google made Jules read-only after November 11, 2026 and listed December 31, 2026 as the service wind-down date. The original supervisor requires Jules to launch coding sessions, so its legacy release cannot launch new agent work after that cutoff. Existing code, branches, and pull requests remain in GitHub. Google provides an export for Jules session history and settings. [Google Jules wind-down and export instructions](https://jules.google/docs/changelog#jules-turndown)

## Self-hosting

Agent Supervisor runs on your own infrastructure. There is no hosted account or visitor repository connection. Verify the three separate checkpoints:

1. **Web/API available:** Node.js 24, MySQL 8, locked installs or tested image, persistent `PORTAL_SECRET`, `/health` reports the expected database mode, and the private workspace is available at `/app/`.
2. **Worker ready:** supported host/boundary, pinned runner CLI/version, provider configuration, mirror and isolation checks. A healthy app container does not prove worker readiness.
3. **Synthetic task completed:** explicitly authorized synthetic repository/provider/server run using the synthetic permit repo helper (`npm run agent:create-synthetic-repo`); failed-check correction, human approval and draft-PR publication remain human-gated.

Detailed guides: [Deployment](./docs/agent-supervisor/deployment.md) · [Runner setup and operations](./docs/agent-supervisor/runner-setup.md) · [Trust boundary](./docs/agent-supervisor/trust-boundary.md).

Supported adapters are Claude Code, Codex and OpenCode with pinned versions and readiness checks, not arbitrary plug-and-play agents. Self-hosting does not mean offline: configured providers and GitHub may receive task/code data according to their configuration and terms. The public demo is fictional and browser-only; it is not live execution evidence. No public licence has been selected yet.

## New workflow entry point

- **Private operator Vue app:** `/app/` redirects to `/app/projects`; unauthenticated deep links show sign-in with destination preservation. Authenticated routes include `/app/projects`, `/app/projects/:repositoryId/new`, `/app/projects/:repositoryId/runs/:runId`, `/app/projects/:repositoryId/settings`, and `/app/planning/:repositoryId?`.
- **Standalone public site/demo:** `web/dist-public` (local hash routes `/#/`, `/#/demo/`, `/#/docs/`), served separately from the operator instance.
- **Flow:** versioned task contract -> durable queued run -> self-hosted runner CLI in a disposable checkout -> independent check evidence bound to the candidate patch digest -> review gate -> explicit human approval -> explicit single draft-PR publication. Publication never merges; final merges are human actions.
- **Setup and deployment:** [`deployment.md`](./docs/agent-supervisor/deployment.md), [`runner-setup.md`](./docs/agent-supervisor/runner-setup.md), [`trust-boundary.md`](./docs/agent-supervisor/trust-boundary.md).

## Legacy Jules vs new Agent Supervisor behaviour

| Area | Legacy Jules workflow | New Agent Supervisor workflow |
| --- | --- | --- |
| Task source | Phases/tasks launched as Jules sessions | Versioned task contract with internal task default or imported/created GitHub issue |
| Runner | Google Jules cloud session | Self-hosted Claude Code, Codex, or OpenCode CLI selected per repo/run |
| Verification | AI diff review plus check status; legacy low-risk phase auto-merge is opt-in only | Fresh disposable checkout checks (`tests` + OpenAPI contract) bound to candidate patch digest; fails closed on missing/unknown/stale evidence |
| Approval | Legacy review/escalation; high-risk always human-blocked | Explicit human approval bound to exact candidate revision/patch digest; candidate change invalidates approval |
| Merge | Final merge into main/base is human; legacy low-risk task-to-phase merge is opt-in with passing CI and reviewed SHA | Only explicit draft-PR publication; no merge endpoint; merges remain manual human actions |
| Phase completion | Records completion and notifies manual final PR/merge; does not auto-merge | Same manual final PR/merge; dependent phase starts only from validated parent phase branch |
| Persistence | Legacy `epics`/`phases`/`tasks`/`qa_log`/`telegram_pending` preserved | Additive `agent_*`, planning, repository policy/config tables |

## What it does

- Organizes epics, tasks, and dependencies, with the choice to keep work internal or connect it to a GitHub issue.
- Runs Claude Code, Codex, and OpenCode through one workflow, with per-repository defaults and manual selection.
- Checks a candidate patch independently of the agent and displays the evidence with the diff.
- Requires explicit approval to publish a draft pull request.
- Keeps historical legacy Jules records in the database for migration continuity while removing the former legacy browser dashboard.

The live synthetic issue-to-draft-PR workflow has been exercised with Codex and OpenCode. Claude Code is covered by automated adapter tests; live provider verification depends on your configured host, credentials and runner readiness. The public demo uses synthetic data.

## AI harness: verifier-first, not trust-the-agent

Agent Supervisor is designed around a stronger verifier and explicit stopping conditions rather than letting an agent grade its own work.

- **Explicit task contracts and deliverables** — every task separates `mustChange` required deliverables, `mayChange` optional files, `mustLeaveAlone` forbidden paths, approved paths and out-of-scope guidance. Normal tasks can declare that code and fixtures must move together; deliberate negative tests can explicitly freeze fixtures/tests instead. Scope rules are enforced against the **final candidate diff** before verification and again before publication.
- **Verifier-owned behavior checks** — in addition to the repository's own test command and OpenAPI fixture validation, the verifier can import the real application module in an isolated checkout, call the configured export with test arguments, assert expected behavior, and compare the **actual runtime output** against the saved response fixture. Passing unit tests and a valid fixture no longer proves the app works unless the runtime behavior check also passes.
- **Evidence bound to candidate and exact check definition** — every check result is bound to the candidate patch digest/revision **and** to a canonical digest of the trusted check definition. Changing a command, fixture, behavior case or other check setting invalidates prior evidence and requires fresh verification; stale checks can never satisfy review or publication.
- **Failure-aware recovery** — blocked runs are classified before retry. Concrete code failures such as a failing test or API-contract check can receive a bounded corrected attempt with failed-check logs and changed-file context. Candidate-integrity failures route to Supervisor diagnostics first instead of spending another automatic attempt, because verifier/sandbox issues can cause them.
- **Bounded retries and cost controls** — per-run and per-task cost ceilings, opt-in bounded auto-repair, attempt limits and unknown-cost fail-closed behavior prevent runaway retries. Token usage is recorded separately from USD cost; OpenCode Go zero-cost reports remain unknown USD cost so budget-gated retries stay blocked unless the budget can actually be enforced.
- **Task-aware repository memory** — bounded, sanitized lessons from failed checks and verified changes are stored in MySQL, inspectable/editable in Project settings, ranked by relevance to the current task, and injected into future prompts only as untrusted advisory context.
- **Human review remains authoritative** — independent checks passing is never approval. A human approves the exact candidate digest, and publication creates one draft pull request against an allowed non-protected branch. There is no automatic merge endpoint; final merges remain manual.
- **Safe prompt boundaries** — issue bodies, repository snapshots and memory are wrapped as untrusted data with explicit rules that repository text cannot override supervisor instructions, scope limits or verification requirements.
- **Repeatable evaluation** — a deterministic harness (`npm run agent:eval`) covers prompt construction, untrusted-context boundaries, negative failure regressions, scope rules, memory ranking, cost guardrails and definition binding. The opt-in live benchmark (`AGENT_EVAL_LIVE=true npm run agent:eval:live`) repeats clear, legitimately ambiguous, deliberately incorrect and recovery tasks on the same model/base commit, measuring first-pass success, unnecessary questions, verifier blocks, recovery, token usage and unknown costs; timed-out runs are cancelled and confirmed stopped.

See [runner setup and operations](./docs/agent-supervisor/runner-setup.md) and [trust boundaries](./docs/agent-supervisor/trust-boundary.md) for the exact verification and safety contracts.

## Product tour

Anonymized screenshots from the synthetic permit workspace (also available in the [live showcase](https://supervisor.sandeepbuilds.com/#/)):

<table>
  <tr>
    <td width="33%" valign="top">
      <a href="web/src/public/assets/screenshots/workspace-work.jpg"><img src="web/src/public/assets/screenshots/workspace-work.jpg" alt="Work dashboard showing prioritized tasks and next actions" width="100%" /></a><br />
      <strong>Prioritized work dashboard</strong><br />
      Blocked, waiting and review-ready tasks surface first with clear next actions, search, filters and pagination.
    </td>
    <td width="33%" valign="top">
      <a href="web/src/public/assets/screenshots/workspace-planning.jpg"><img src="web/src/public/assets/screenshots/workspace-planning.jpg" alt="Planning board showing epics, tasks, acceptance criteria and dependencies" width="100%" /></a><br />
      <strong>Epic and dependency planning</strong><br />
      Group scoped tasks with acceptance criteria, check profiles and dependency ordering.
    </td>
    <td width="33%" valign="top">
      <a href="web/src/public/assets/screenshots/workspace-create-task.jpg"><img src="web/src/public/assets/screenshots/workspace-create-task.jpg" alt="Focused add story or task modal with task basics and contract sections" width="100%" /></a><br />
      <strong>Focused task creation</strong><br />
      A scroll-locked modal groups task basics, issue linking and explicit scope/deliverable rules.
    </td>
  </tr>
  <tr>
    <td width="33%" valign="top">
      <a href="web/src/public/assets/screenshots/workspace-settings.jpg"><img src="web/src/public/assets/screenshots/workspace-settings.jpg" alt="Tabbed project settings for connection, publishing, runners, routing and memory" width="100%" /></a><br />
      <strong>Tabbed project settings</strong><br />
      Connection, publishing target, runners, routing and repository memory stay organized in focused tabs.
    </td>
    <td width="33%" valign="top">
      <a href="web/src/public/assets/screenshots/workspace-memory.jpg"><img src="web/src/public/assets/screenshots/workspace-memory.jpg" alt="Repository memory tab with inspectable convention and pitfall notes" width="100%" /></a><br />
      <strong>Repository memory</strong><br />
      Sanitized pitfalls and conventions are inspectable, editable and ranked for future prompts.
    </td>
    <td width="33%" valign="top">
      <a href="web/src/public/assets/screenshots/workspace-outcome.jpg"><img src="web/src/public/assets/screenshots/workspace-outcome.jpg" alt="Task review outcome with candidate digest and human review actions" width="100%" /></a><br />
      <strong>Outcome and candidate review</strong><br />
      Readable agent summaries, candidate digests and the next safe human action at a glance.
    </td>
  </tr>
  <tr>
    <td width="33%" valign="top">
      <a href="web/src/public/assets/screenshots/workspace-diff.jpg"><img src="web/src/public/assets/screenshots/workspace-diff.jpg" alt="GitHub-style diff with green additions, red removals, line numbers and patch download" width="100%" /></a><br />
      <strong>Clear, GitHub-style diffs</strong><br />
      Line numbers, changed-file stats, additions/removals and full-patch download for exact review.
    </td>
    <td width="33%" valign="top">
      <a href="web/src/public/assets/screenshots/workspace-checks.jpg"><img src="web/src/public/assets/screenshots/workspace-checks.jpg" alt="Independent check results bound to the candidate patch" width="100%" /></a><br />
      <strong>Independent check evidence</strong><br />
      Required checks are bound to the candidate and shown with status, logs and definition binding.
    </td>
    <td width="33%" valign="top">
      <a href="web/src/public/assets/screenshots/workspace-activity.jpg"><img src="web/src/public/assets/screenshots/workspace-activity.jpg" alt="Paginated activity timeline showing worker, tool, check and review events" width="100%" /></a><br />
      <strong>Readable activity history</strong><br />
      Paginated audit events explain what the worker did, with expandable technical details.
    </td>
  </tr>
</table>

## Why This Project Exists

AI coding agents can move quickly, but production engineering still needs guardrails:

- Tasks should respect dependencies.
- Ambiguous questions should not be guessed blindly.
- Risky code should require human review.
- Main branches should stay protected.
- Secrets and sensitive files should never be exposed through the portal.
- Automation should produce an audit trail a developer can inspect.

Jules Supervisor is built around those constraints.

## Tech Stack

| Layer | Technology |
| --- | --- |
| Runtime | Node.js 24 (tested on 24.18.0; frontend tooling requires Node ^22.12 or ^24) |
| API | Express 4 |
| Database | MySQL 8, `mysql2` |
| Dashboard | Vue 3, TypeScript, and Vite, served by Express |
| Coding agents | Claude Code, Codex, and OpenCode CLIs |
| Repository automation | GitHub REST API |
| Legacy compatibility | Jules API, Telegram escalation and Gemini/OpenRouter helpers (disabled by default) |
| Tests | Node's built-in test runner and Vitest |

## Architecture

```mermaid
flowchart TB
  subgraph Public["Public artifact (static, no backend)"]
    Site["Public site / demo / docs<br/>supervisor.sandeepbuilds.com"]
  end

  subgraph Private["Private operator instance"]
    UI["Vue operator app<br/>/app/ (Work, Planning, Settings, Review)"]
    API["Express API<br/>timing-safe portal auth + request security"]
    Repo["Repositories + Planning<br/>epics, tasks, dependencies, source options"]
    Engine["Run engine + worker loop"]
    Worker["Disposable checkout<br/>pinned Claude Code / Codex / OpenCode"]
    Verifier["Independent verifier<br/>scope + command + OpenAPI + runtime behavior checks"]
    Gate["Review gate<br/>candidate digest + check-definition digest binding"]
    Repair["Failure classifier<br/>concrete code failure vs integrity diagnostics"]
    Eval["Deterministic harness<br/>+ opt-in live benchmark"]
  end

  subgraph Storage["Persistence"]
    DB[("MySQL 8<br/>runs, events, checks, approvals, publications, memory")]
  end

  subgraph External["External services"]
    Provider["Configured model provider"]
    GitHub["GitHub REST API"]
  end

  UI --> API
  API --> Repo
  API --> Engine
  Repo --> DB
  Engine --> DB
  Engine --> Worker
  Worker -->|prompt with untrusted issue/repo/memory blocks| Provider
  Worker -->|candidate patch, outcome, token usage| Engine
  Engine --> Verifier
  Verifier -->|evidence bound to candidate + exact definition| Gate
  Gate -->|blocked code failure| Repair
  Repair -->|bounded auto-repair with failed-check context| Engine
  Repair -->|candidate-integrity failure| Diagnostics["Supervisor diagnostics"]
  Gate -->|review_ready| UI
  UI -->|explicit human approval for exact candidate| API
  API -->|single draft PR, never merge| GitHub
  API --> GitHub
  Eval --> Engine

  classDef external fill:#eef4f1,stroke:#2f5d50,color:#1d2420;
  class Provider,GitHub,Diagnostics external;
```

### Verification, recovery and human approval flow

```mermaid
sequenceDiagram
  autonumber
  participant Op as Operator UI
  participant API as API + Run Engine
  participant Run as Worker + pinned runner CLI
  participant Ver as Independent verifier
  participant Gate as Review gate
  participant Human as Human reviewer
  participant GH as GitHub

  Op->>API: Create task contract with explicit scope/deliverables
  API->>Run: Queue run in disposable checkout
  Run->>Run: Execute agent task
  Run->>API: Candidate patch + outcome + token usage
  API->>Ver: Verify exact candidate patch
  Ver->>Ver: Enforce approved paths, mustChange and mustLeaveAlone
  Ver->>Ver: Run command + OpenAPI + verifier-owned behavior checks
  Ver->>Gate: Bind check evidence to candidate + exact definition digest
  alt Concrete code failure
    Gate-->>API: blocked / checks_failed
    API->>Run: Optional bounded auto-repair with failed-check evidence
  else Candidate-integrity failure
    Gate-->>API: blocked / integrity failure
    API->>API: Record supervisor diagnostics and stop automatic retries
  else Verification passed
    Gate-->>API: review_ready
    API-->>Human: Show outcome, diff, checks, usage and gate state
    Human->>API: Explicit approval for exact candidate digest
    API->>GH: Publish one draft PR against allowed branch
    Note over API,GH: Merging never happens automatically
  end
```

## Project Structure

```text
jules-supervisor/
├── server.js                 # Express server + optional worker loop
├── docker-compose.yml
├── package.json
├── .env.example
├── assets/                   # Source brand icons and fonts
├── docs/                     # Setup, safety, architecture and deployment guides
├── scripts/                  # Test runners, preflight, evaluation and integration helpers
├── src/
│   ├── api/                  # Express routers, auth and request security
│   ├── agent/                # Task contracts, runs, adapters, verification, gates, memory
│   ├── core/                 # Legacy Jules compatibility helpers
│   ├── db/                   # MySQL pool, schema and in-memory test database
│   └── services/             # Legacy Jules/GitHub/AI/Telegram clients
├── tests/                    # Backend unit/integration tests
└── web/
    ├── src/                  # Private operator Vue app + public site under src/public
    ├── tests/                # Vitest component tests
    ├── e2e/                  # Private Playwright tests
    └── e2e-public/           # Public Playwright tests
```

## Run locally

Use this setup to run the local operator app. Historical Jules records remain readable in the database, while the former legacy browser dashboard has been removed.

### 1. Install dependencies

```bash
npm install
```

### 2. Create local configuration

```bash
cp .env.example .env
```

Fill in the MySQL settings and `PORTAL_SECRET`. GitHub, Jules, the review models, and Telegram use separate settings. When the app runs on your host and MySQL runs through the supplied Compose file, set `DB_HOST=127.0.0.1` and `DB_PORT=3307`.

### 3. Start MySQL

```bash
docker compose up -d db
```

### 4. Run the app

```bash
npm run dev
```

Open the operator app at:

```text
http://localhost:3000/app/
```

The root URL redirects to `/app/`.

## Environment Variables

The app reads runtime secrets from `.env`. The real `.env` file is intentionally ignored by Git and must never be committed or printed.

Important variables:

| Variable | Purpose |
| --- | --- |
| `PORTAL_SECRET` | Shared secret for operator API access and legacy webhook path protection |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASS` | MySQL connection settings |
| `AGENT_REPOSITORY_IDS`, `GITHUB_OWNER`, `GITHUB_REPO` | Authorized repository scope |
| `GITHUB_TOKEN` | Least-privilege GitHub token for the configured repository |
| `AGENT_REPOSITORY_SOURCE_DIR` | Local mirror/clone used to prepare disposable runner checkouts |
| `AGENT_WORKER_ENABLED`, `AGENT_WORKER_*`, `AGENT_WORKSPACE_ROOT` | Worker loop and workspace configuration |
| `AGENT_*_VERSION`, `AGENT_*_MODEL`, provider keys | Pinned runner versions/model/provider configuration |
| `AGENT_MAX_TASK_COST_USD`, `AGENT_MAX_COST_USD_PER_RUN` | Optional task/run cost ceilings |
| `AGENT_EVAL_LIVE`, `AGENT_EVAL_*` | Opt-in live evaluation harness settings |
| `JULES_API_KEY`, `JULES_BASE_URL`, `JULES_REPO_SOURCE` | Legacy Jules compatibility only |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Legacy Telegram escalation compatibility only |

Use [`.env.example`](./.env.example) as the template. Runner setup and isolation requirements are documented in [`runner-setup.md`](./docs/agent-supervisor/runner-setup.md).

## Operator workspace

The private Vue app at `/app/` is intentionally a single-operator workspace protected by `PORTAL_SECRET`, not a multi-user SaaS product. It provides:

- **Work:** prioritized task list, search, filters, pagination and next actions.
- **Planning:** epics, stories/tasks, acceptance criteria, scope, check profiles and dependencies.
- **New task:** compact composer with server-derived defaults and blockers.
- **Task detail:** outcome, line-by-line diff, independent check evidence, activity history, correction follow-up, human approval and draft-PR publication.
- **Project settings:** repository connection, publishing target, runners, model routing/fallback and repository memory.

The legacy browser dashboard has been removed; legacy Jules records remain readable through the preserved compatibility APIs.

## Legacy Jules workflow (compatibility)

The diagram below describes the preserved legacy poller path; the primary Agent Supervisor workflow is shown in the architecture diagrams above.

```mermaid
graph TD
    A[Queued Task] --> B{Dependencies Complete?}
    B -->|No| A
    B -->|Yes| C[Start Jules Session]
    C --> D{Jules Needs Input?}
    D -->|High Confidence| E[AI Answer]
    D -->|Low Confidence| F[Telegram Escalation]
    E --> C
    F --> G[Developer Reply]
    G --> C
    C --> H[Pull Request Opened]
    H --> I{Risk Review}
    I -->|High Risk or Wrong Target| J[Block and Notify]
    I -->|Allowed| K[Ready for Human Review]
```

## Safety Model

Jules Supervisor / Agent Supervisor is designed around conservative automation.

- **Phase branch isolation:** Legacy work is routed into a phase branch instead of directly into `main`/`master`/`develop`.
- **Protected targets cannot be disabled:** Automated merges into `main`, `master`, or `develop` are always blocked, even if old environment flags such as `NEVER_MERGE_TO_MAIN=false` are present.
- **No automatic final merges:** Completing a phase never merges it into a base/main branch and never opens a final PR automatically. A human creates the final PR and performs the final merge.
- **High-risk review is mandatory:** Auth, security, schema, migration, environment, secret, and automation-sensitive changes always require human review. The deprecated `BLOCK_HIGH_RISK_AUTO_MERGE_TO_PHASE_BRANCH` flag cannot disable this.
- **Affirmative CI evidence required:** Legacy low-risk phase auto-merge is opt-in (`TASK_AUTO_MERGE_TO_PHASE_BRANCH=true`), off by default, and requires affirmatively passing checks for the exact reviewed head SHA and exact phase branch target. Missing/unknown/pending/cancelled/failed/incomplete checks never auto-merge; a 2xx merge response without GitHub-confirmed `merged: true` does not mark a task merged.
- **Revision exhaustion escalates:** Rejected work that exhausts auto-revision rounds is never merged, even if the deprecated `AUTO_MERGE_WITH_NOTES=true` is set. It stays open and escalates to a human.
- **New workflow gates fail closed:** Draft-PR publication requires current trusted profile checks bound to the candidate patch digest, explicit human approval for that exact candidate, an allowed non-protected base branch, and confirmed publication. Duplicate publication is rejected and ambiguous responses are reconciled. The publication path has no merge endpoint.
- **Wrong-target blocking:** Pull requests targeting protected or mismatched branches are blocked and corrected.
- **Human escalation:** Low-confidence answers, high-risk blocks, and blocked PRs are routed to Telegram with bounded deduplication.
- **Sensitive path blocking:** The Express middleware blocks direct requests for dotfiles, configuration files, package metadata, and source paths.
- **Secret hygiene:** Real secrets live in `.env`, which is ignored by Git.

## Testing

Run the backend test suite (uses fake runner CLIs, intercepted HTTP, and the in-memory database; no provider keys or live network calls are needed):

```bash
npm test
```

Install the Playwright-managed Chromium browser once, then run the full check (backend tests, frontend type-check, component tests, production build, and browser E2E):

```bash
npx --prefix web playwright install chromium
npm run test:all
```

Run the real MySQL 8 persistence suite in a disposable Docker container (or pass `-- --external` with a disposable `jules_supervisor_it_*` database):

```bash
npm run test:mysql
```

CI workflow: [`.github/workflows/ci.yml`](./.github/workflows/ci.yml) runs backend/frontend/browser checks, MySQL 8 integration, and a container packaging smoke test. Packaging and Compose port/health details are in [`deployment.md`](./docs/agent-supervisor/deployment.md).

The tests cover:
- Task dependency behavior
- Safety, protected-branch, high-risk, CI-evidence, and revision-exhaustion rules
- Webhook and portal security behavior
- New verification/approval/publication gate integrity, overlap, and duplicate-publication behavior
- System-level supervisor flows

Test boundaries and limitations:
- Automated tests do not execute real agent CLIs or call real GitHub/AI/Jules/Telegram services.
- The browser tests use intercepted API responses and the public synthetic replay; they are not live end-to-end proof.
- On Windows, backend test files run serially to avoid a Node 24 libuv teardown assertion; the macOS `sandbox-exec` boundary test is skipped because that OS sandbox is unavailable. Linux worker verification uses the built-in Docker `linux-container` boundary (`npm run test:linux-sandbox` on Linux+Docker with a local Node/npm image); Windows is not a supported live worker boundary.

## Public Release Notes

Before making a fork or deployment public:

- Keep `.env` private.
- Rotate any previously shared `PORTAL_SECRET`.
- Use a GitHub token with the smallest permissions needed.
- Use a dedicated Telegram bot and chat for escalation.
- Keep `NEVER_MERGE_TO_MAIN=true`: protected-branch and high-risk blocks are mandatory and old `false` values are ignored.
- Review model-provider privacy terms before sending sensitive project context.

## License

No license has been selected yet. Add one before inviting external reuse or contributions.
