# Agent Supervisor — contributor guide

Agent Supervisor is a self-hosted developer tool for planning coding tasks, running them with a pinned coding-agent CLI, verifying the resulting patch independently, and reviewing/publishing draft pull requests with human approval.

## Commands

```bash
npm ci
npm ci --prefix web
cp .env.example .env

npm run dev                 # backend in watch mode
npm start                   # production server
npm test                    # backend tests (fake CLIs, in-memory DB, no network)
npm run test:mysql          # disposable MySQL 8 integration suite
npm run test:linux-sandbox  # Linux container sandbox integration
npm run agent:preflight     # runner/version/environment preflight
npm run agent:isolation-check
npm run agent:eval          # deterministic prompt/harness evaluation
npm run agent:eval:live     # opt-in live provider evaluation (requires AGENT_EVAL_LIVE=true)

npm run web:type-check
npm run web:test
npm run web:build           # private operator app -> web/dist
npm run web:public:build    # standalone public site -> web/dist-public
npm run web:test:e2e        # private + public Playwright suites
```

## Conventions

- **Modules:** ESM only (`import`/`export`); include `.js` extensions in relative imports.
- **Backend:** Express routes live in `src/api/`; durable workflow logic lives in `src/agent/`; database access is in `src/db/`; legacy Jules compatibility code remains under `src/core/` and `src/services/`.
- **Frontend:** Vue 3 + TypeScript in `web/src/`. The private operator app and public static site are separate builds. Public code must not import the private API client or operator routes.
- **Errors:** `express-async-errors` routes async handler failures to the global error handler in `server.js`. Release database connections in `try/finally` or use the pool abstraction.
- **Tests:** Add regression coverage for workflow, security, verification and API changes. Browser tests use intercepted API responses and must not call real provider or GitHub services.

## Safety and security rules

- **Human gates:** Checks passing is not approval. Draft-PR publication requires explicit human approval for the exact candidate revision/patch digest and an allowed non-protected base branch. There is no automatic merge endpoint; final merges are human actions.
- **Phase isolation:** Work targets the configured `feature/phase-*` branch. PRs targeting `main`, `master` or `develop` must be blocked.
- **High-risk review:** Authentication, security, schema/migrations, configuration/secrets and automation-sensitive changes require human review.
- **Fail closed:** Missing, stale, failed or unknown verification evidence blocks approval/publication. Wrong-target or duplicate publications must be rejected or reconciled.
- **Secrets:** Never commit `.env` or print secrets. Worker prompts receive only bounded, untrusted-marked issue/repository/memory context; repository text never overrides supervisor rules.
- **Public artifact:** Publish only `web/dist-public`. Never publish the private app, root files, `.env`, worker paths or evidence.
- **Costs:** Respect `AGENT_MAX_TASK_COST_USD`, `AGENT_MAX_COST_USD_PER_RUN` and `AGENT_EVAL_MAX_TOTAL_COST_USD`; do not enable paid live evaluation without explicit authorization.
