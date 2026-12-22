# Handoff 02 — Runners and verification (AS-09–14, AS-33–34)

- AS-09 `[~]`: preflight, sanitized worker env, disposable checkout, sentinel isolation harness implemented and unit-tested; live sentinel/OS isolation failed on this account (documented in `evidence.md`), dedicated account/container required.
- AS-10 `[x]`: Claude adapter with stream-json normalization, exact patch/digest, malformed/missing result/error/timeout/cancel/unavailable mocks.
- AS-11 `[x]`: task prompt + QUESTION/BLOCKED classification + recorded follow-up attempt with retained context and dedup.
- AS-12 `[x]`: verification workspace, configured tests + OpenAPI response contract check, evidence bound to candidate.
- AS-13 `[x]`: review gate blocks failed/missing/stale checks; candidate change invalidates evidence/approval; corrected rerun tested.
- AS-14 `[ ]`: live local smoke blocked by runtime isolation and missing approved model config; mock end-to-end normal launch path verified.
- AS-33 `[x]`: Codex `codex exec --json` adapter + failure/missing/cancel mocks + multi-runner parity.
- AS-34 `[x]`: OpenCode `--standalone run --format json` adapter + isolated config validation + failure/missing/cancel mocks + multi-runner parity.
- AS-35 `[x]`: backend + Vue picker/server tests; three adapters produce same review data and gate; disabled/unavailable/forced selections rejected; two repos keep separate defaults.

Modules: `src/agent/{workspace,preflight,isolationCheck,cliProcess,taskInstructions,checks,openapiContractCheck,checkProfiles,verification,reviewGate}.js`, `src/agent/adapters/{claudeCode,codex,opencode,common,initialize}.js`, `scripts/agent-{preflight,isolation-check}.js`, tests `agentPreflightWorkspace`, `agentAdapters`, `agentRuntimeFlow`, `agentVerificationGate`, `agentMultiRunner`.
