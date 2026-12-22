# Implementation evidence — Stage B slices

Status: local implementation evidence recorded 2026-12-22. This supplements, but does not replace, the Stage A design packet. It does not claim production deployment, live M5 execution, accessibility certification, or participant research.

## Implemented slices

| Slice | Commit | Delivered behavior |
| --- | --- | --- |
| 1 | `420de40` | Authenticated per-file diff manifest, truncated previews, binary handling, bounded full patch/download, authoritative review/approval/publication state and stale-candidate fencing |
| 2 | `57dfa5b` | Request abort/route-identity fencing, issue preview invalidation, blocked corrected-attempt path, planning partial-save/dependency reliability |
| 3 | `e29cac6`, `af9fdb1` | Trusted task title metadata, repository defaults metadata, private sign-in gate, contextual Work/New task/Settings navigation, compact composer, task-detail tabs with per-file diff and authoritative review actions |
| 4 | this public-site change | Separate public Vue entry/build (`web/dist-public`), public home/demo/docs/not-found routes, fictional browser-only demo, private app public routes retired/redirected |

## Automated validation run locally

| Check | Result |
| --- | --- |
| `npm run test:all` | passed end-to-end (backend + web type-check + component tests + both builds + private/public Playwright suites) |
| Backend `npm test` (within `test:all`) | 236 tests, 235 passed, 0 failed, 1 skipped (platform-specific integration) |
| `npm run web:type-check` | passed |
| `npm run web:test` (`vitest run`) | 9 files / 27 tests passed |
| `npm run web:build` | passed; private artifact in `web/dist` |
| `npm run web:public:build` | passed; standalone artifact in `web/dist-public` (39 modules, 118.89 kB JS / 21.25 kB CSS) |
| `npm run web:test:e2e:private` | 15 passed across desktop 1280, mobile 390, mobile 320 |
| `npm run web:test:e2e:public` | 9 passed across desktop 1280, mobile 390, mobile 320 |
| `npm run test:mysql` | 6 tests passed against disposable MySQL 8 (`mysql:8.0`) |

`npm run test:linux-sandbox` was not run in this pass: it requires a Linux host with Docker plus a locally present pinned image containing Node/npm, while this validation host is Windows; no worker-boundary code changed in these slices.

One intermediate `npm run test:all` attempt hit the existing Node 24 Windows libuv teardown assertion (`UV_HANDLE_CLOSING`) after `agentRouting.test.js` passed; the isolated file and subsequent full `npm test` / `npm run test:all` reruns passed with the results above.

Component/regression coverage added for this work:

- `web/tests/PublicSite.spec.ts`: public nav/content, demo state rules (failed check → corrected attempt → approval → simulated draft → candidate changed → reset), escaping, binary/empty diffs, keyboard tabs, no network.
- `web/tests/PublicBoundary.spec.ts`: public source import graph stays within `src/public` plus Vue/Vue Router/shared CSS and contains no operator API/session/private view imports.
- `web/tests/PublicRoutes.spec.ts`: private shell sign-in gate, destination preservation, legacy public paths redirected to Work, sign-out clears key/repository session.
- `web/tests/TaskDetail.spec.ts`, `web/tests/ProjectFlow.spec.ts`, `web/tests/Slice2Reliability.spec.ts`: retained operator task/diff/review, Work/composer/settings and route/preview reliability coverage.

Browser coverage additionally checks:

- Public root and `/agent-supervisor/` subpath mounts, relative asset paths, direct hash links, reloads, back/forward and not-found routing.
- Zero `/api/*` or external network requests from public home/docs/demo interactions, including simulated approval/publication/reset.
- Built public JS bundle does not contain operator portal-key/session/API markers.
- No page-wide horizontal overflow at desktop/390/320; long diff lines scroll inside the code region.
- Keyboard skip links with visible focus, tab arrow-key navigation, focus restoration and inline form error focus.

## Screenshots

Captured by the Playwright suites at desktop (1280), mobile 390 and mobile 320 in [`screenshots/`](./screenshots/):

- Public: `public-home-{width}.png`, `public-docs-{width}.png`, `public-demo-failed-{width}.png`, `public-demo-review-{width}.png`, `public-demo-published-{width}.png`
- Private: `operator-work-{width}.png`, `operator-composer-{width}.png`, `operator-task-detail-{width}.png`, `operator-task-diff-{width}.png`

These are test-generated local artifacts, not live deployment screenshots.

## Remaining limits and gates

- No public-site deployment, custom domain, HTTPS smoke, host selection or release configuration has been executed; `PUB-14` remains open.
- No live M5 run was executed or claimed. Live synthetic repo/runner/provider/server/MySQL authorization remains required; remote GitHub Actions and worker execution remain unverified in this pass.
- No manual screen-reader session, real-device/zoom spot check beyond the automated 320px reflow checks, or formative participant usability session was conducted. Automated checks do not establish WCAG 2.2 AA certification.
- No licence or repository visibility change was made; both remain owner decisions.
