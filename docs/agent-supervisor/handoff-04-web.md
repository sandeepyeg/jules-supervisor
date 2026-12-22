# Handoff 04 — Vue interface and website (AS-21–26, AS-35)

- AS-21 `[x]`: Vue 3 + TypeScript + Vite + Vue Router under `web/`; dev/build/type-check/test/e2e scripts; served under `/app` while legacy stays at `/`.
- Planning expansion `[x]`: `/app/planning` epic/story/task/dependency planning UI + API (`planning_epics`, `planning_items`, `planning_dependencies`), internal default, linked issue snapshot, explicit create-issue preview/publish, dependency blocking run start until done/merged, cycle/cross-repo checks; component + E2E tests.
- AS-22 `[x]`: shared `RunReview`, checks, timeline components; issue/criteria, changed files, checks/logs, blocked reason, timeline, PR link; loading/error/empty/cancel states; stale evidence warning; status `aria-live`.
- AS-23 `[x]`: authenticated project workspace wired to settings, issue import/create/internal, launch picker with default + readiness, run list, review, verify/approve/publish/cancel/reconcile/follow-up actions, PR status refresh, external PR inspect; server enforces rules; public routes make no API calls.
- AS-24 `[x]`: homepage Agent Supervisor identity, Try the demo + Connect your repo, Formerly Jules Supervisor.
- AS-25 `[x]`: static synthetic permit-form replay; attempt 1 blocked by API contract, attempt 2 passes with draft PR; no model/GitHub/private API.
- AS-26 `[x]`: Vitest component tests (5 files/16 tests) + Playwright desktop/mobile browser tests (10 tests) for public replay, authenticated review, and planning path; keyboard/focus/overflow/reduced-motion/responsive CSS verified.
- AS-35 UI/server selection `[x]`.

Files: `web/` (package, Vite config, src views/components/fixtures/api/types/styles, tests, e2e, Playwright config). Build artifact `web/dist` is gitignored; run `npm run web:build`.
