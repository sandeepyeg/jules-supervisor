# Implementation evidence — Stage B slices

Status: local implementation evidence recorded 2026-12-22. This supplements, but does not replace, the Stage A design packet. It does not claim production deployment, live M5 execution, accessibility certification, or participant research.

## Implemented slices

| Slice | Commit | Delivered behavior |
| --- | --- | --- |
| 1 | `420de40` | Authenticated per-file diff manifest, truncated previews, binary handling, bounded full patch/download, authoritative review/approval/publication state and stale-candidate fencing |
| 2 | `57dfa5b` | Request abort/route-identity fencing, issue preview invalidation, blocked corrected-attempt path, planning partial-save/dependency reliability |
| 3 | `e29cac6`, `af9fdb1` | Trusted task title metadata, repository defaults metadata, private sign-in gate, contextual Work/New task/Settings navigation, compact composer, task-detail tabs with per-file diff and authoritative review actions |
| 4 | `7da0c9c` | Separate public Vue entry/build (`web/dist-public`), public home/demo/docs/not-found routes, fictional browser-only demo, private app public routes retired/redirected |
| 5 | `7168884` | Shared public-only interactive demo state machine and Vue components for compact homepage/full demo, scoped primary sample, dedicated edge-case test fixtures, opt-in playback/motion controls and reduced-motion handling |

## Automated validation run locally

| Check | Result |
| --- | --- |
| `npm run test:all` | passed end-to-end (backend + web type-check + component tests + both builds + private/public Playwright suites) |
| Backend `npm test` (within `test:all`) | 236 tests, 235 passed, 0 failed, 1 skipped (platform-specific integration) |
| `npm run web:type-check` | passed |
| `npm run web:test` (`vitest run`) | 12 files / 52 tests passed (operator flows, public site/interactive explorer, demo state machine, asset/font integrity and import boundary) |
| `npm run web:build` | passed; private artifact in `web/dist` |
| `npm run web:public:build` | passed; standalone artifact in `web/dist-public` (60 modules, 141.50 kB JS / 34.18 kB CSS; emits brand-mark SVG, 12 WOFF2 fonts, complete Lucide license and combined font OFL text) |
| `npm run web:test:e2e:private` | 15 passed across desktop 1280, mobile 390, mobile 320 |
| `npm run web:test:e2e:public` | 12 passed across desktop 1280, mobile 390, mobile 320 |
| `npm run test:mysql` | 6 tests passed against disposable MySQL 8 (`mysql:8.0`) |

`npm run test:linux-sandbox` was not run in this pass: it requires a Linux host with Docker plus a locally present pinned image containing Node/npm, while this validation host is Windows; no worker-boundary code changed in these slices.

One intermediate `npm run test:all` attempt hit the existing Node 24 Windows libuv teardown assertion (`UV_HANDLE_CLOSING`) after `agentRouting.test.js` passed; the isolated file and subsequent full `npm test` / `npm run test:all` reruns passed with the results above. `npm run test:mysql` passed 6/6 before the asset-only branding change and was not rerun because no backend or persistence file changed.

Component/regression coverage added for this work:

- `web/tests/DemoMachine.spec.ts`: pure state-machine regressions for primary approved-scope consistency, fixture-only non-proof, failed-check blocking, linked correction/attempt history, separate approval/draft actions, candidate-change invalidation, coherent per-candidate timelines through repeated candidate changes, stage inspection with no side effects, rapid duplicate actions/reset, and query-stage defaults.
- `web/tests/WorkflowExplorer.spec.ts`: compact/full component flow, keyboard stage navigation/focus, focus restoration to the next primary action after correction/checks/approval/draft/candidate-change actions, opt-in playback Pause/Resume/Replay and timer cleanup on manual input, hidden page, motion toggle, route query and unmount, reduced-motion behavior with manual operation, and dedicated binary/empty/hostile-markup/long-line edge fixtures.
- `web/tests/BrandAssets.spec.ts`: all 21 source SVGs parse as safe XML without scripts/handlers/external resources; brand/workflow/icon/license distribution copies match source; Lucide manifest pins a 40-character commit and every listed icon exists; complete ISC/MIT/Feather license text is preserved; 12 local WOFF2 fonts match manifest sizes/SHA-256 checksums, CSS references only local font files, and combined OFL notices contain both upstream licenses; asset board references only local files.
- `web/tests/PublicSite.spec.ts`: public nav/content, logo/label semantics, compact homepage example and full-stage link, footer license links, default/unknown/direct demo stage handling, no network.
- `web/tests/PublicBoundary.spec.ts`: public source import graph stays within `src/public` plus Vue/Vue Router/shared CSS and contains no operator API/session/private view imports.
- `web/tests/PublicRoutes.spec.ts`: private shell sign-in gate, destination preservation, legacy public paths redirected to Work, sign-out clears key/repository session, private header logo semantics.
- `web/tests/TaskDetail.spec.ts`, `web/tests/ProjectFlow.spec.ts`, `web/tests/Slice2Reliability.spec.ts`: retained operator task/diff/review, Work/composer/settings and route/preview reliability coverage.

Browser coverage additionally checks:

- Public root and `/agent-supervisor/` subpath mounts, relative asset paths, logo/favicon/brand-mark loading, local Poppins/IBM Plex Mono font loading with `font/woff2`, direct hash links, reloads, back/forward, unknown/valid stage queries and not-found routing.
- Zero `/api/*` or external network requests from public home/docs/demo interactions, including simulated checks, correction, approval, draft and reset.
- Built public JS bundle does not contain operator portal-key/session/API markers.
- No page-wide horizontal overflow at desktop/390/320; code/diff areas remain bounded and scroll locally; edge fixtures separately cover binary, empty, hostile-markup and long-line previews.
- Keyboard skip links with visible focus, stage arrow-key navigation/focus, inline form error focus and keyboard activation of the footer icon/font-license links with complete notice text.
- Reduced-motion Playwright run disables playback/animations while manual correction/check steps remain usable.
- Private header logo, `/app/assets/` favicon, local fonts and font-license link loading; all homepage images have explicit alt labels (decorative icons empty/hidden, feature icons hidden from assistive tech).

## Scripted, automated, manual and unexecuted distinction

- **Scripted simulation:** the public demo state machine only changes local fictional state. It does not execute code, tests, a model, GitHub, an operator API or external requests. `Run sample checks` is scripted fixture playback.
- **Automated validation:** Vitest component/state-machine tests and Playwright browser suites run at desktop 1280, mobile 390 and mobile 320; exact counts above. These validate the scripted UI, asset boundary, keyboard, reduced motion and responsive layout.
- **Manual inspection (implementer, not participant research):** reviewed regenerated screenshots at 1280, 390 and 320 for the compact homepage example, full demo failed/review/draft states, docs and private screens. The ribbon logo renders correctly, icons are local and labelled, Poppins/IBM Plex Mono render as intended, long task titles wrap, code/diffs scroll inside their panels, and navigation/forms stay within the viewport.
- **Not executed:** manual screen-reader session, forced-colours/high-contrast and 200%/400% zoom spot checks, real-device testing, participant usability sessions, public HTTPS deployment and live M5 workflow. Automated checks do not establish WCAG 2.2 AA certification or live workflow readiness.

## Screenshots

Captured by the Playwright suites at desktop (1280), mobile 390 and mobile 320 in [`screenshots/`](./screenshots/):

- Public: `public-home-{width}.png`, `public-docs-{width}.png`, `public-demo-failed-{width}.png`, `public-demo-review-{width}.png`, `public-demo-published-{width}.png`, `public-demo-subpath-{width}.png`
- Private: `operator-work-{width}.png`, `operator-composer-{width}.png`, `operator-task-detail-{width}.png`, `operator-task-diff-{width}.png`

These are test-generated local artifacts, not live deployment screenshots.

## Review follow-up fixes

- **Keyboard focus restoration:** `WorkflowExplorer` now moves focus to the next primary action (or the stage heading fallback) after correction, checks, approval, simulated draft creation, candidate changes and inline stage navigation. The keyed animated panel no longer strands focus on `BODY`. Unit and real-browser Enter-key regressions cover the complete action chain plus candidate change.
- **Coherent simulated timeline:** each candidate/attempt has its own timeline in `demoMachine.ts`. Candidate 2 matches the original 10:10/10:16:45/10:22/10:24 sequence; later candidate changes advance by 17 minutes (`10:27`, `10:33:45`, `10:39`, `10:41`; candidate 4 changes at `10:44`), so checks/approval/draft timestamps never move backwards. State-machine and browser regressions cover repeated candidate changes.

## Manual inspection and verification boundaries

- The revised two-green linked-ribbon S mark (deep green `#214237`, muted green `#2F5D50` on warm off-white `#F5F3EE`; white/`#E3EFE9` reversed usage) is integrated in both headers and as local favicons. `docs/design/assets/brand/icon-concept.png` preserves the generated concept; the editable SVGs and 21 distribution/source SVGs were checked for XML validity, forbidden content and byte-consistent copies.
- Poppins (400/500/600/700 plus 400 italic) and IBM Plex Mono 400 are bundled locally with pinned manifest sizes/SHA-256 checksums and complete OFL notices. No runtime CDN/Google Fonts request is present in the source or built bundle.
- **Manual inspection (implementer, not participant research):** reviewed regenerated screenshots at 1280, 390 and 320 for the public home (interactive compact example replacing the former static workflow figure), docs, full demo failed/review/draft states and private Work/New task/task detail. The ribbon mark renders at header/favicon sizes; Poppins headings, controls and body are readable; local icons are masked with current color and never used as approval indicators; long task titles wrap; code/diff areas scroll inside their bounded panels; navigation and forms stay within the viewport. The compact example keeps the same fictional/no-live-execution label and stage/action separation as the full demo.
- **Manual contrast calculation (palette tokens):** ink on surface 15.84:1; muted text on background 5.67:1; white on accent 7.49:1; accent-strong on accent-soft 9.37:1; danger/danger-soft 6.05:1; warning/warning-soft 5.27:1; ok/ok-soft 6.73:1; focus outline on surface 5.67:1; logo white on deep green 11.06:1 and pale green on deep green 9.37:1. These are token calculations, not a full rendered-page accessibility audit.
- **Automated after fixes:** preview server serves WOFF2 as `font/woff2`; Playwright checks local Poppins/IBM Plex Mono font loading, form-control/body/code font families, logo/favicon loading and colours, alt semantics, license links with complete notices, root/subpath assets, zero API/external browser requests and no operator markers in the public bundle.
- **Not executed:** manual screen-reader session, forced-colours/high-contrast and 200%/400% browser zoom spot checks, real-device testing, participant usability sessions, production HTTPS deployment smoke and live M5 workflow. Automated checks do not establish WCAG 2.2 AA certification.

## Remaining limits and gates

- No public-site deployment, custom domain, HTTPS smoke, host selection or release configuration has been executed; `PUB-14` remains open.
- No live M5 run was executed or claimed. Live synthetic repo/runner/provider/server/MySQL authorization remains required; remote GitHub Actions and worker execution remain unverified in this pass.
- No manual screen-reader session, real-device/zoom spot check beyond the automated 320px reflow checks, or formative participant usability session was conducted. Automated checks do not establish WCAG 2.2 AA certification.
- No licence or repository visibility change was made; both remain owner decisions.
