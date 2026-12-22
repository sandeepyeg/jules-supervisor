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
| `npm run web:test` (`vitest run`) | 10 files / 32 tests passed (operator flows, public site, asset/font integrity and import boundary) |
| `npm run web:build` | passed; private artifact in `web/dist` |
| `npm run web:public:build` | passed; standalone artifact in `web/dist-public` (47 modules, 125.97 kB JS / 25.75 kB CSS; emits brand-mark SVG, 12 WOFF2 fonts, complete Lucide license and combined font OFL text) |
| `npm run web:test:e2e:private` | 15 passed across desktop 1280, mobile 390, mobile 320 |
| `npm run web:test:e2e:public` | 9 passed across desktop 1280, mobile 390, mobile 320 |
| `npm run test:mysql` | 6 tests passed against disposable MySQL 8 (`mysql:8.0`) |

`npm run test:linux-sandbox` was not run in this pass: it requires a Linux host with Docker plus a locally present pinned image containing Node/npm, while this validation host is Windows; no worker-boundary code changed in these slices.

One intermediate `npm run test:all` attempt hit the existing Node 24 Windows libuv teardown assertion (`UV_HANDLE_CLOSING`) after `agentRouting.test.js` passed; the isolated file and subsequent full `npm test` / `npm run test:all` reruns passed with the results above. `npm run test:mysql` passed 6/6 before the asset-only branding change and was not rerun because no backend or persistence file changed.

Component/regression coverage added for this work:

- `web/tests/BrandAssets.spec.ts`: all 21 source SVGs parse as safe XML without scripts/handlers/external resources; brand/workflow/icon/license distribution copies match source; Lucide manifest pins a 40-character commit and every listed icon exists; complete ISC/MIT/Feather license text is preserved; 12 local WOFF2 fonts match manifest sizes/SHA-256 checksums, CSS references only local font files, and combined OFL notices contain both upstream licenses; asset board references only local files.
- `web/tests/PublicSite.spec.ts`: public nav/content, logo/label semantics, homepage workflow/feature imagery, footer license link, demo state rules (failed check → corrected attempt → approval → simulated draft → candidate changed → reset), escaping, binary/empty diffs, keyboard tabs, no network.
- `web/tests/PublicBoundary.spec.ts`: public source import graph stays within `src/public` plus Vue/Vue Router/shared CSS and contains no operator API/session/private view imports.
- `web/tests/PublicRoutes.spec.ts`: private shell sign-in gate, destination preservation, legacy public paths redirected to Work, sign-out clears key/repository session, private header logo semantics.
- `web/tests/TaskDetail.spec.ts`, `web/tests/ProjectFlow.spec.ts`, `web/tests/Slice2Reliability.spec.ts`: retained operator task/diff/review, Work/composer/settings and route/preview reliability coverage.

Browser coverage additionally checks:

- Public root and `/agent-supervisor/` subpath mounts, relative asset paths, logo/favicon/brand-mark loading, local Poppins/IBM Plex Mono font loading with `font/woff2`, direct hash links, reloads, back/forward and not-found routing.
- Zero `/api/*` or external network requests from public home/docs/demo interactions, including simulated approval/publication/reset.
- Built public JS bundle does not contain operator portal-key/session/API markers.
- No page-wide horizontal overflow at desktop/390/320; long diff lines scroll inside the code region.
- Keyboard skip links with visible focus, tab arrow-key navigation, focus restoration, inline form error focus and keyboard activation of the footer icon-license and font-license links with complete notice text.
- Private header logo, `/app/assets/` favicon, local fonts and font-license link loading; all homepage images have explicit alt labels (decorative icons empty/hidden, workflow illustration and caption descriptive).

## Screenshots

Captured by the Playwright suites at desktop (1280), mobile 390 and mobile 320 in [`screenshots/`](./screenshots/):

- Public: `public-home-{width}.png`, `public-docs-{width}.png`, `public-demo-failed-{width}.png`, `public-demo-review-{width}.png`, `public-demo-published-{width}.png`
- Private: `operator-work-{width}.png`, `operator-composer-{width}.png`, `operator-task-detail-{width}.png`, `operator-task-diff-{width}.png`

These are test-generated local artifacts, not live deployment screenshots.

## Branding, typography and manual inspection

- The revised two-green linked-ribbon S mark (deep green `#214237`, muted green `#2F5D50` on warm off-white `#F5F3EE`; white/`#E3EFE9` reversed usage) is integrated in both headers and as local favicons. `docs/design/assets/brand/icon-concept.png` preserves the generated concept; the editable SVGs and 21 distribution/source SVGs were checked for XML validity, forbidden content and byte-consistent copies.
- Poppins (400/500/600/700 plus 400 italic) and IBM Plex Mono 400 are bundled locally with pinned manifest sizes/SHA-256 checksums and complete OFL notices. No runtime CDN/Google Fonts request is present in the source or built bundle.
- **Manual inspection (implementer, not participant research):** reviewed regenerated screenshots at 1280, 390 and 320 for the public home, docs and demo plus private Work, New task and task detail. The ribbon mark renders at header/favicon sizes; Poppins headings, controls and body are readable; long task titles wrap; code/diff areas scroll inside their bounded panels; navigation and forms stay within the viewport. The wide workflow illustration is intentionally hidden at ≤600px because its embedded labels would be too small; the feature cards and their labels carry the same content.
- **Manual contrast calculation (palette tokens):** ink on surface 15.84:1; muted text on background 5.67:1; white on accent 7.49:1; accent-strong on accent-soft 9.37:1; danger/danger-soft 6.05:1; warning/warning-soft 5.27:1; ok/ok-soft 6.73:1; focus outline on surface 5.67:1; logo white on deep green 11.06:1 and pale green on deep green 9.37:1. These are token calculations, not a full rendered-page accessibility audit.
- **Automated after fixes:** preview server serves WOFF2 as `font/woff2`; Playwright checks local Poppins/IBM Plex Mono font loading, form-control/body/code font families, logo/favicon loading and colours, alt semantics, license links with complete notices, root/subpath assets, zero API/external browser requests and no operator markers in the public bundle.
- **Not executed:** manual screen-reader session, forced-colours/high-contrast and 200%/400% browser zoom spot checks, real-device testing, participant usability sessions, production HTTPS deployment smoke and live M5 workflow. Automated checks do not establish WCAG 2.2 AA certification.

## Remaining limits and gates

- No public-site deployment, custom domain, HTTPS smoke, host selection or release configuration has been executed; `PUB-14` remains open.
- No live M5 run was executed or claimed. Live synthetic repo/runner/provider/server/MySQL authorization remains required; remote GitHub Actions and worker execution remain unverified in this pass.
- No manual screen-reader session, real-device/zoom spot check beyond the automated 320px reflow checks, or formative participant usability session was conducted. Automated checks do not establish WCAG 2.2 AA certification.
- No licence or repository visibility change was made; both remain owner decisions.
