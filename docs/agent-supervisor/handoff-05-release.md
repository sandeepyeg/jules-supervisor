# Handoff 05 — Release and later milestone (AS-27–30, AS-36–39)

- AS-27 `[x]`: cutover guard `AGENT_LEGACY_JULES_ENABLED=false` (server poller + task launch), explicit per-repo defaults required, UI/API manual selection verified for all runners in tests, additive schema preserves legacy data, pause/rollback documented (`cutover.md`).
- AS-28 `[x]`: release/setup/cutover/docs: `runner-setup.md`, `github-setup.md`, `cutover.md`, `release-notes.md`, `routing.md`, `live-smoke.md`; demo vs real modes, logs, runner contract extension, per-repo defaults/follow-up.
- AS-29 `[~]`: automated tests (190 backend/16 component/10 browser), real MySQL 8.4 old-data migration copy passed, live sandbox isolation passed, live real Codex issue→blocked→corrected→draft PR #2 passed, evidence in `live-smoke.md`; live Claude smoke remains blocked by missing/expired Claude credentials (bare-mode `ANTHROPIC_API_KEY` and reviewed `apiKeyHelper` paths supported).
- AS-30 `[x]`: draft feature-branch PR opened and updated, README merged with main, screenshots/evidence included: https://github.com/sandeepyeg/jules-supervisor/pull/1.
- AS-36 `[x]`: routing evidence API with elapsed/check/rework/cost and explicit unknowns.
- AS-37 `[x]`: validated opt-in policy + recommendation mode API; no auto launch/persist.
- AS-38 `[x]`: automatic selection filters ineligible then ranks; manual authoritative; repo default retained; policy version/reason/recommendation recorded on attempt and event.
- AS-39 `[x]`: controlled fallback policy/enforcement (approval, reason allowlist, denied runners, attempt/budget limits, unknown cost, reconciliation, no concurrent duplicate, distinct attempt, context sharing allowlist).

Tests: `tests/agentRouting.test.js`, `tests/agentSchemaCutover.test.js`.
