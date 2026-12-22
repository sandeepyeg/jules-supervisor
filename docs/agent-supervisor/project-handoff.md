# Agent Supervisor project handoff

Updated: 2026-12-22. Product baseline: `main` at `6a4a491`. Recheck the current checkout and environment before continuing; historical checklists and host inventories are not current readiness reports.

## Current implementation

Agent Supervisor retains the original Jules dashboard and historical records while providing a self-hosted Claude Code, Codex and OpenCode workflow. The Express/MySQL backend stores versioned task contracts, queued runs, worker claims and leases, candidate patches, verification evidence, approvals and publication history. The private Vue app provides project work, task creation, planning, settings and candidate review.

The workflow is task contract → queued run → pinned runner in a disposable checkout → independent verification → human candidate review and approval → explicit draft-PR publication. Verification evidence and approval must match the current candidate. Missing, failed or stale evidence blocks publication; ownership fencing prevents expired workers/verifiers from overwriting newer work. New-workflow publication has no merge operation. Phase isolation, high-risk human review and manual final merges remain mandatory; follow [AGENTS.md](../../AGENTS.md).

The private app (`web/dist`, `/app/`) and public static site (`web/dist-public`, hash routes for home/demo/docs) are separate artifacts. The public demo is fictional browser-only behavior, with no real runner or GitHub operations. See the [cutover guide](./cutover.md), [self-hosting index](../self-hosting/README.md) and [public deployment guide](../public-site-deployment.md).

## Validation and limits

- Current macOS checkout: `npm test` passed **236/236** and `npm run web:type-check` passed during the 2026-12-22 review of `6a4a491`.
- The integration commit records the previous full check: 235 backend passes and one platform skip, 51 frontend tests, 15 private and 12 public browser tests, type-check and both builds. It also records six passing disposable MySQL 8 integration tests. These are historical results, not reruns on this host.
- Earlier implementation handoffs record a live Codex issue → blocked candidate → corrected candidate → draft-PR workflow. Claude Code and OpenCode have automated adapter coverage; this does not establish live parity or readiness of the current deployment.
- The later M5 synthetic trial remains pending for an explicitly selected and authorized environment. Earlier Codex evidence does not complete that trial. This documentation and branch cleanup does not execute agents, call providers, deploy services or publish task PRs.

## Next work

1. Verify remote CI for the intended release commit and rerun the appropriate checks after changes (`npm run test:all`; disposable MySQL and Linux sandbox checks where supported).
2. Prepare the [synthetic trial](./synthetic-trial.md): select an authorized fictional repository and least-privilege GitHub access, one pinned runner/provider/model and budget, supported worker boundary, local mirror, live MySQL/server and persistent portal secret. Validate preflight/isolation on the actual host, including resource and egress policy. The archived Windows inventory must be reassessed for this host.
3. Once explicitly authorized, record the live blocked → corrected → verified → approved → single draft-PR workflow, retaining redacted run/check/approval/publication evidence. Final merges remain human actions.
4. Select public host/domain/HTTPS and repository licensing/visibility; deploy only the public artifact and run the documented deployment smoke. Public hosting and live worker readiness are separate checkpoints.
5. Complete manual screen-reader/zoom/accessibility checks and usability sessions. Automated browser checks and internal design review do not establish participant findings.

## Source history and branch disposition

`main` commit `6a4a491` squashed the product implementation from `safety-stabilization` at `51851d3`. Only `main` is kept as a working branch. The former source branches are preserved by archive tags `archive/safety-stabilization-2026-12-22` and `archive/agent-supervisor-foundation-2026-12-22`. Their old plans, design drafts/screenshots and host-specific audits stay outside the product tree; do not merge them wholesale or treat historical checklists as a newer implementation.

The following links pin the source revision so later branch changes do not silently alter this handoff:

- [Safety/readiness plan](https://github.com/sandeepyeg/jules-supervisor/blob/51851d33098ce61dd9b5fefe42346a124824be48/GOA_READINESS_PLAN.md) and [stabilization evidence](https://github.com/sandeepyeg/jules-supervisor/blob/51851d33098ce61dd9b5fefe42346a124824be48/docs/agent-supervisor/stabilization-results.md). The plan's corrective handoff supersedes earlier unchecked implementation items.
- [M5 environment audit](https://github.com/sandeepyeg/jules-supervisor/blob/51851d33098ce61dd9b5fefe42346a124824be48/docs/agent-supervisor/m5-environment-readiness.md), describing the previous Windows preparation host and missing live prerequisites.
- [UI improvement plan](https://github.com/sandeepyeg/jules-supervisor/blob/51851d33098ce61dd9b5fefe42346a124824be48/UI_UX_IMPROVEMENT_PLAN.md), [public release plan](https://github.com/sandeepyeg/jules-supervisor/blob/51851d33098ce61dd9b5fefe42346a124824be48/PUBLIC_WEBSITE_RELEASE_PLAN.md) and [design evidence](https://github.com/sandeepyeg/jules-supervisor/blob/51851d33098ce61dd9b5fefe42346a124824be48/docs/design/implementation-evidence.md).
- [Earlier release handoff](https://github.com/sandeepyeg/jules-supervisor/blob/70a47d7/docs/agent-supervisor/handoff-05-release.md) from the foundation archive, recording the earlier live Codex result and live Claude limitations. These numbered handoffs describe earlier slices, not today's backlog.

Use the current tracked setup guides and the next-work list above for continuation. Consult the archived source only when the original evidence or design rationale is needed.
