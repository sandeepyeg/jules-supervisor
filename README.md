# Agent Supervisor (formerly Jules Supervisor)

Agent Supervisor is a developer tool for coordinating coding-agent tasks and reviewing the changes they produce. The repository contains the original Jules integration, an Express and MySQL backend, the legacy browser dashboard, and the new self-hosted workflow that takes a planned work item through a Claude Code, Codex, or OpenCode run, independent verification, and human draft-PR review.

Agent Supervisor docs: [`docs/agent-supervisor/`](./docs/agent-supervisor/) · [repo-level plan tracker](./PLAN.md) · [release notes](./docs/agent-supervisor/release-notes.md) · [runner setup](./docs/agent-supervisor/runner-setup.md) · [GitHub setup](./docs/agent-supervisor/github-setup.md) · [cutover/rollback](./docs/agent-supervisor/cutover.md).

New Vue app (after `npm run web:build`) is served under `/app`: public homepage `/app/`, synthetic recorded demo `/app/demo`, epic/dependency planning `/app/planning`, operator workspace `/app/projects`. The legacy dashboard remains at `/` until cutover.

```bash
npm run agent:preflight
npm run agent:isolation-check
npm run web:build
npm run web:type-check
npm run web:test
npm run web:test:e2e
```

> **Google Jules wind-down:** Google made Jules read-only after November 11, 2026 and listed December 31, 2026 as the service wind-down date. The original supervisor requires Jules to launch coding sessions, so its legacy release cannot launch new agent work after that cutoff. Existing code, branches, and pull requests remain in GitHub. Google provides an export for Jules session history and settings. [Google Jules wind-down and export instructions](https://jules.google/docs/changelog#jules-turndown)

## What is available today

The source includes a private operator dashboard, task and phase records, GitHub pull request review, and Telegram escalation. The original workflow supported the following capabilities:

- Creates and tracks multi-task development phases
- Runs dependent tasks in sequence and independent tasks in parallel
- Monitors Jules sessions and task state transitions
- Answers low-risk Jules questions with AI when confidence is high
- Escalates uncertain questions to Telegram for human input
- Reviews pull requests before they are considered ready
- Blocks high-risk pull requests from auto-merge paths
- Prevents direct automation merges into `main`
- Provides a browser dashboard for phase setup, live status, Q&A, and task controls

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
| Runtime | Node.js 20+, ES modules |
| API | Express 4 |
| Database | MySQL 8, `mysql2` |
| Dashboard | Static HTML/CSS/JavaScript served by Express |
| Agent API | Google Jules REST API |
| Repository automation | GitHub REST API |
| AI routing | Google Gemini and OpenRouter-compatible models |
| Human escalation | Telegram Bot API |
| Tests | Node's built-in test runner |

## Architecture

```text
Developer
    |
    v
Web Dashboard
    |
    v
Express API
    |
    +--> Phase and task management
    +--> Status polling
    +--> Telegram webhook handling
    +--> Portal authentication
    |
    v
Core Supervisor
    |
    +--> Task dependency manager
    +--> Jules session handler
    +--> Question handler
    +--> PR reviewer
    +--> Background poller
    |
    +--> Google Jules API
    +--> GitHub API
    +--> Gemini / OpenRouter
    +--> Telegram Bot API
    |
    v
MySQL
```

## Project Structure

```text
jules-supervisor/
├── server.js
├── docker-compose.yml
├── package.json
├── package-lock.json
├── .env.example
├── src/
│   ├── api/          # Express routers, auth, webhook and request blocking
│   ├── core/         # orchestration, polling, task flow and PR review logic
│   ├── db/           # MySQL connection, schema and queries
│   ├── portal/       # browser dashboard
│   └── services/     # Jules, GitHub, AI and Telegram service clients
└── tests/            # safety, security, dependency and system tests
```

## Run the legacy dashboard locally

Use this setup to inspect the original application. It depends on the legacy Jules API for session operations.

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

Open the dashboard at:

```text
http://localhost:3000
```

## Environment Variables

The app reads runtime secrets from `.env`. The real `.env` file is intentionally ignored by Git.

Important variables:

| Variable | Purpose |
| --- | --- |
| `PORTAL_SECRET` | Shared secret for dashboard API access and Telegram webhook path protection |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASS` | MySQL connection settings |
| `JULES_API_KEY`, `JULES_BASE_URL`, `JULES_REPO_SOURCE` | Jules API integration |
| `GITHUB_TOKEN`, `GITHUB_OWNER`, `GITHUB_REPO` | GitHub repository automation |
| `GEMINI_API_KEY` | Google Gemini model access |
| `OPENROUTER_API_KEY`, `OPENROUTER_BASE_URL` | OpenRouter-compatible fallback model access |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Human escalation through Telegram |

Use [`.env.example`](./.env.example) as the template.

## Dashboard

The dashboard provides:

- Phase draft creation
- Task dependency selection
- Active phase tracking
- Task timeline and status board
- Q&A review flow
- Manual task actions
- Poller health visibility

It is intentionally a private operator dashboard, not a public multi-user SaaS application.

## Original Jules workflow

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

Jules Supervisor is designed around conservative automation.

- **Phase branch isolation:** Work is routed into a phase branch instead of directly into `main`.
- **No automatic main merges:** Final merges into `main` are left to a human developer.
- **Wrong-target blocking:** Pull requests targeting protected branches are blocked and corrected.
- **Risk classification:** Auth, security, schema, migration, environment, secret, and automation-sensitive changes are treated as high risk.
- **Human escalation:** Low-confidence answers and blocked PRs are routed to Telegram.
- **Sensitive path blocking:** The Express middleware blocks direct requests for dotfiles, configuration files, package metadata, and source paths.
- **Secret hygiene:** Real secrets live in `.env`, which is ignored by Git.

## Testing

Run the test suite:

```bash
npm test
```

The tests cover:

- Task dependency behavior
- Safety and branch isolation rules
- Webhook and portal security behavior
- System-level supervisor flows

## Public Release Notes

Before making a fork or deployment public:

- Keep `.env` private.
- Rotate any previously shared `PORTAL_SECRET`.
- Use a GitHub token with the smallest permissions needed.
- Use a dedicated Telegram bot and chat for escalation.
- Review model-provider privacy terms before sending sensitive project context.
- Keep `NEVER_MERGE_TO_MAIN=true` unless you are intentionally changing the safety policy.

## Roadmap

The next release is planned to support:

- [ ] Claude Code, Codex, and OpenCode as self-hosted runners.
- [ ] A default runner per repository and an explicit choice when starting a task.
- [ ] Independent checks and a review screen showing acceptance criteria, the diff, and test evidence before a human decides whether to merge.
- [ ] A Vue 3, TypeScript, and Vite website and dashboard, with a recorded public demo and self-hosted repository setup.
- [ ] Smart routing and controlled fallback as a later milestone, after collecting evidence from real runs.

The replacement runners and Vue interface are pending. This repository will continue to use its existing `jules-supervisor` URL.

## License

No license has been selected yet. Add one before inviting external reuse or contributions.
