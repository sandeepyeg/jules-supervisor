# Release notes — Agent Supervisor (formerly Jules Supervisor)

## Summary

Agent Supervisor evolves the repository into a self-hosted tool that takes planned work from an internal task or GitHub issue through a Claude Code, Codex, or OpenCode run, independent verification, human approval, and a draft PR review while keeping merging human-controlled.

## What shipped in this implementation

- Durable run contract, additive persistence, state machine, atomic claims/heartbeats, interrupted recovery/reconciliation, scoped read APIs.
- Per-repository runner configuration with required default, readiness, manual override, persisted selection source/version, no silent fallback.
- Shared operator preflight, sanitized worker environment, disposable checkout pinned to base commit, sentinel isolation check script.
- Claude Code, Codex, and OpenCode adapters with normalized progress, result/cancellation/error handling and mock CLI tests.
- Task instructions from issue snapshot/criteria/scope/instructions; QUESTION/BLOCKED markers; recorded follow-up attempts with retained context.
- Independent verification workspace: configured test command + OpenAPI response fixture check, exact patch digest binding, truncated logs/duration.
- Review gate: blocks failed/missing/stale evidence; candidate change invalidates approval and check evidence; explicit human approval required.
- GitHub single-repo connection validation; issue import with snapshot/criteria, issue creation preview + explicit confirmation, publication policy allowed bases, draft PR publication with ambiguous-response reconciliation, duplicate rejection, PR status polling, external PR inspection with unknown evidence.
- Vue 3 + TypeScript + Vite + Vue Router UI under `/app`: public homepage, static recorded synthetic permit-form replay, self-hosted connect guide, operator workspace with issue import/create/internal default, runner picker/settings, run list/review, approval/publication actions, external PR inspection. Shared review components and types for demo/authenticated views.
- Component tests (Vitest) and browser tests (Playwright desktop + mobile) covering public replay, no private API calls on public routes, and authenticated review/approve/publish flow.
- Cutover controls: `AGENT_LEGACY_JULES_ENABLED=false` disables legacy poller startup and legacy launches; additive schema preserves historical data.

## How to run

```bash
npm install
cp .env.example .env

npm test                 # legacy + Agent Supervisor backend tests
npm run web:type-check
npm run web:test
npm run web:build
npm run web:test:e2e
npm run agent:preflight
npm run agent:isolation-check
```

Demo: build the web app and open `/app/` then **Try the demo** (`/app/demo`) — static, synthetic, no model/GitHub keys.
Operator workspace: `/app/projects` with `PORTAL_SECRET`.

## Known limitations / follow-ups

- **Live Claude smoke remains blocked by missing/expired Claude credentials** (AS-14). The real runner issue-to-draft-PR route, independent check gate, approval, draft PR publication, duplicate rejection and manual merge requirement were verified live with the real **Codex CLI** and a private disposable GitHub repository. See `docs/agent-supervisor/live-smoke.md`.
- **Runtime isolation is verified with macOS `sandbox-exec`** (`AGENT_SANDBOX_ENABLED=true`): runtime isolation probe passes with host/sibling sentinels denied, no git/GitHub credentials, and usable workspace. Linux deployments should use a dedicated worker account/container or equivalent sandbox.
- **Live MySQL 8.4 migration on a copy of old baseline data passed** (legacy task/Jules IDs/Q&A/Telegram rows preserved; additive tables created; real MySQL run lifecycle smoke passed).
- Legacy baseline had 6 pre-existing test failures (4 named tests + 2 parent suites); they are unchanged and documented in `baseline.md`. Treat as cutover blockers for the legacy flow.
- Expanded planning screens are available at `/app/planning` with epic/story/task dependencies and internal/linked/created issue options; issue creation remains explicit preview-then-publish.
- OpenCode provider-specific configuration file schema/permission review must be provided by the operator in the isolated config directory.
- Following later milestone items: smart routing/recommendation/controlled fallback, cloud-agent support, GitHub App onboarding, webhooks. Hosted multi-tenancy, terminal streaming, automatic merges remain out of scope.
