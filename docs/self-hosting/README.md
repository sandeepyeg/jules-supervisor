# Self-hosting index

This directory is the lightweight entry point for installing and running Agent Supervisor on your own infrastructure. Detailed operational guides live in the existing [`docs/agent-supervisor/`](../agent-supervisor/) directory.

## Artifacts and boundaries

- **Private operator instance:** Express API + MySQL + the Vue operator app served at `/app/` from `web/dist`.
- **Standalone public site/demo:** static files from `web/dist-public`, served separately from the operator host. See [`docs/public-site-deployment.md`](../public-site-deployment.md).
- A healthy web/API service is **not** proof that a worker is ready. Worker boundary, pinned runner CLI and provider credentials are separate checkpoints.

## Readiness checkpoints

1. **Web/API available**
   - Node.js 24 (tested with 24.18.0; frontend tooling requires Node `^22.12` or `^24`), MySQL 8, and a persistent `PORTAL_SECRET`.
   - Quickstart: [`README.md` self-hosting anchor](../../README.md#self-hosting), [`deployment.md`](../agent-supervisor/deployment.md), [`github-setup.md`](../agent-supervisor/github-setup.md).
   - Verify `/health` reports the expected database mode and that `/app/` requires the portal secret rather than serving private data.
2. **Worker ready**
   - Dedicated worker account or container boundary, pinned runner CLI version, explicit provider configuration, local repository mirror and preflight/isolation checks.
   - Tested CLI versions include Claude Code `2.1.295`, Codex `0.150.1`, and OpenCode `2.5.1`; see [`runner-setup.md`](../agent-supervisor/runner-setup.md) for the exact contract, supported boundaries and environment variable names.
   - Run `npm run agent:preflight` and `npm run agent:isolation-check` in the actual worker environment. A container serving `/app/` is not a worker sandbox.
3. **Synthetic task completed**
   - Only after explicit authorization for the synthetic repository, pinned runner/provider and live server/MySQL: follow [`m5-live-runbook.md`](../agent-supervisor/m5-live-runbook.md).
   - Live verification evidence is separate from the fictional public demo and from automated test fixtures.

## Configuration, access and privacy

- Use [`.env.example`](../../.env.example) as a template. Never put real secrets in the public build, public repository files, public-demo forms or tickets. GitHub/provider credentials remain server-side and are only configured on the private instance.
- The shared `PORTAL_SECRET` is operator access, not individual user identity or RBAC. Keep the private instance behind appropriate access controls.
- Supported adapters are not arbitrary plug-and-play agents. Configure only reviewed/pinned provider and CLI combinations and review provider data-handling terms; self-hosting does not mean task/code data never leaves your host.
- GitHub access should be least-privilege for the configured repository. Publication is limited to configured non-protected target branches; merged changes remain manual.

## Operations and recovery

- Back up MySQL (including review/approval/evidence history) and worker root data together; preserve additive legacy tables during upgrades.
- For interrupted runs, inspect activity and reconcile explicitly before retrying; do not kill/replace workers to force an automatic retry.
- Rotate `PORTAL_SECRET`/provider/GitHub credentials through server configuration and restart the services. Never reuse public-demo or documentation placeholder values.
- Troubleshooting details, trust boundaries and recovery guidance are maintained in [`runner-setup.md`](../agent-supervisor/runner-setup.md), [`deployment.md`](../agent-supervisor/deployment.md), and [`trust-boundary.md`](../agent-supervisor/trust-boundary.md).

## Project maturity and support

This is a self-hosted developer project with automated and local packaging validation recorded in [`implementation-evidence.md`](../design/implementation-evidence.md) and [`stabilization-results.md`](../agent-supervisor/stabilization-results.md). There are no hosted accounts, billing, SLA or support guarantees. No public licence has been selected yet; confirm licensing, support channel and repository visibility before redistribution or public hosting.
