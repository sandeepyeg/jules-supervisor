# Agent Supervisor project status

## Overview

Agent Supervisor is a self-hosted workflow for scoped coding tasks:

1. Define a versioned task contract from planning or the compact task composer.
2. Queue a durable run and let a worker execute it with a pinned Claude Code, Codex or OpenCode CLI inside a disposable checkout.
3. Run independent verification checks (`tests`, `api-contract`, plus candidate-integrity/scope checks) bound to the exact candidate patch.
4. Require explicit human approval for the reviewed candidate.
5. Publish one draft pull request against an allowed non-protected branch. Publishing never merges; final merges remain manual.

The private operator app (`web/dist`, served at `/app/`) is separate from the static public site (`web/dist-public`). The public demo is fictional and browser-only.

## Architecture

```text
server.js
  ├── src/api/            Express routers: runs, repositories, planning, legacy phases/webhook/tasks
  ├── src/agent/          Task contracts, run lifecycle, worker, adapters, verification, review gate, publication
  ├── src/db/             MySQL pool + schema + in-memory test DB
  ├── src/core/           Legacy Jules orchestration and compatibility helpers
  └── src/services/       Legacy GitHub, AI, Telegram and Jules service wrappers
web/
  ├── src/                Private operator Vue app (Work, Planning, Settings, New task, Task review)
  ├── src/public/         Standalone public Vue site, demo and showcase screenshots
  ├── tests/              Vitest component tests
  ├── e2e/                Private operator Playwright tests
  └── e2e-public/         Public site Playwright tests
```

## Safety and reliability properties

- Human approval is bound to the exact candidate revision and patch digest; candidate changes invalidate approval.
- Verification evidence must be current, pass required checks and match the candidate; missing, stale or failed evidence blocks publication.
- Publication is draft-only and idempotently guarded; no automatic merge operation exists.
- Runner selection is pinned per run with readiness/version checks and optional controlled fallback policy.
- Worker leases, claim tokens and conditional writes fence stale workers/verifiers; interrupted runs require operator reconciliation before retry.
- Per-run and per-task cost ceilings plus opt-in bounded auto-repair limit unbounded agent spend.
- Repository memory is bounded, sanitized, inspectable/editable, and injected only as untrusted advisory context.
- Paths and untrusted issue/repository text are separated from supervisor instructions in runner prompts.

## Validation

- Backend: `npm test` (fake CLIs, intercepted HTTP, in-memory DB; no provider keys or live network).
- Frontend: `npm run web:type-check`, `npm run web:test`, `npm run web:build`, `npm run web:public:build`.
- Browser suites: `npm run web:test:e2e` (private and public Playwright projects; browser tests use intercepted responses/demo data).
- Deterministic AI harness check: `npm run agent:eval`.
- Live provider evaluation is opt-in only: `AGENT_EVAL_LIVE=true npm run agent:eval:live` and respects `AGENT_EVAL_MAX_TOTAL_COST_USD`.
- Disposable persistence/sandbox checks where supported: `npm run test:mysql`, `npm run test:linux-sandbox`.

Automated tests do not execute real model providers or real GitHub writes. Live runner readiness requires the selected host boundary, pinned CLI versions, provider configuration and isolation checks described in the setup guides.

## Documentation map

- [Self-hosting index](../self-hosting/README.md)
- [Deployment and CI](./deployment.md)
- [Runner setup and operations](./runner-setup.md)
- [Runner adapter contract](./runner-contract.md)
- [GitHub setup](./github-setup.md)
- [Trust boundary and recovery](./trust-boundary.md)
- [Cutover and rollback](./cutover.md)
- [Authorized synthetic trial runbook](./synthetic-trial.md)
- [Public site deployment](../public-site-deployment.md)

## Current limits

- No public hosting or repository licence has been selected.
- Public demo content is synthetic; it is not live execution evidence.
- Verification commands/fixtures validate configured checks, not arbitrary runtime behavior. Humans remain responsible for reviewing diffs, scope and merges.
