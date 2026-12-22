# Brand and visual assets

The logo and workflow illustration are editable SVGs created for this repository. The approved logo direction uses two linked ribbon forms that create an S silhouette: a visual handoff from agent execution to verification and human review. This is the intended brand interpretation, not a claim that users will decode every shape. It is a product identity, not an indication that any particular task has passed checks or received approval. The initial bracket/check concept was replaced following user feedback.

## Logo

- `brand/mark.svg`: primary two-green app mark on warm off-white; use in public/private headers and as the favicon.
- `brand/mark-light.svg`: reversed mark for dark backgrounds.
- `brand/mark-mono.svg`: one-colour mark; `currentColor` works when inlined. External SVG images default to black.
- `brand/wordmark.svg`: preview/export lockup using system fonts. In the application, pair the mark with real HTML product-name text instead, preserving accessible text and consistent typography.
- `brand/workflow.svg`: original supporting illustration of task → diff → human review → draft PR. It illustrates the workflow, not live execution evidence.
- `preview.html`: local asset board, including small-size marks, dark background, icons and illustration.

Use a 32–40px mark in navigation, a 16–32px favicon, and clear space of at least one quarter of the mark width. Do not stretch, rotate, add shadows or combine with government branding. Preserve the working product name. Logo colours match existing application tokens: deep green `#214237` (`--accent-strong`), muted green `#2F5D50` (`--accent`), warm off-white `#F5F3EE` (`--bg`), white and soft green `#E3EFE9` (`--accent-soft`) for the reversed mark. The rejected bright lime/pistachio colour is not used in the revised logo. Typography is Poppins with IBM Plex Mono for technical content; see [typography decision](../typography.md).

`brand/icon-concept.png` preserves the palette-corrected AI-generated exploration accepted by the user. The production SVG is a simplified, manually drawn interpretation of that concept, rather than an exact automatic trace. Built-in image generation was used for exploration and palette editing; no CLI/API-key workflow was used. Generation brief: an icon-only abstract folded-ribbon S, linked broad bands, calm flat geometry, no brackets/check/shield/robot. Recolour brief: retain the silhouette, replace bright lower green with `#2F5D50`, upper band `#214237`, background `#F5F3EE`. The generated concept is a design artifact, not live product evidence or trademark clearance.

## Icons and licensing

Selected Lucide SVGs are vendored in `icons/lucide/`, with their source commit in `source.json` and the complete upstream `LICENSE` (ISC plus the included Feather-derived MIT notices). Source: https://github.com/lucide-icons/lucide. Retain these notices in distributed copies. No CDN, external fonts, API key, icon subscription or additional npm package is needed.

Use one coherent icon family, normally 18–20px with 2px strokes. Keep visible text beside important actions. Decorative icons beside labels use `aria-hidden="true"`; icon-only buttons need an accessible name. Status also needs text; a check icon alone cannot distinguish passing checks from human approval.

| Context | Icon |
| --- | --- |
| New task | `plus` |
| Work search | `search` |
| Changes | `file-diff` |
| Checks | `list-checks` |
| Passed check | `circle-check` |
| Draft PR / publication | `git-pull-request` |
| Project | `folder-git-2` |
| Settings | `settings` |
| Start / demo | `play` |
| Refresh / retry | `refresh-cw` |
| Download patch | `download` |
| External destination | `external-link` |
| Progress | `loader-circle` (respect reduced motion) |
| Logs / agent output | `square-terminal` |
| Back / next | `arrow-left` / `arrow-right` |

Raw Lucide SVGs use `currentColor`. Inline them via a small local Vue icon component if they need to inherit CSS colour; external `<img>` SVGs do not inherit the document colour. Do not use `v-html` to render user-supplied SVG/content. Only trusted, bundled static assets are appropriate.

## Images and integration

Use the real interface and fictional task screenshots as the primary product imagery, labelled according to their evidence status. The workflow illustration remains a source/preview asset for explaining the sequence; task review should prioritize readable diffs/checks, not decorative imagery. Avoid stock office photographs, robot mascots, generated dashboard screenshots and certification-style badges.

The visual integration replaces the `AS` placeholders in both headers, adds local feature and interaction icons, and provides SVG favicons for both builds. The public homepage now uses a compact interactive fictional sample (shared public-only state machine with the full demo) instead of the earlier static workflow figure; `brand/workflow.svg` is preserved in the asset board/source folder. Assets imported by the public build remain inside `web/src/public/assets/`; the public artifact must not import operator/session code. Selected icons' license notice is linked from the public footer and copied into the public build. Asset-only copies under `web/` are distribution copies; keep them consistent with this folder.

The interactive example uses one shared scenario/state model for compact homepage and full demo views, keeps the primary story within its two approved files, and moves binary/empty/hostile-markup/long-line cases into dedicated test fixtures. It is always labelled `Interactive demo · fictional data · no live execution`; the static ribbon logo is never used as a success or approval signal.

## Typography assets

The bundled Poppins and IBM Plex Mono WOFF2 subsets, pinned Fontsource manifest (`docs/design/assets/fonts/source.json` with byte-identical distribution copies in `web/src/public/assets/fonts/`), local `fonts.css` and OFL notices are documented in [`../typography.md`](../typography.md). Shared `styles.css` imports the local stylesheet so both builds use the same fonts, and the public footer links the emitted combined font-license notice. No runtime CDN/Google Fonts requests are made.

Original artwork is supplied as project source; this does not select an open-source license for the repository or establish trademark clearance. No third-party artwork or stock photography is represented as original. Existing repository licensing decisions remain with the owner.

## Validation and handoff

- Independent reran `npm run test:all` against the completed four-slice implementation before visual integration: 236 backend tests (235 pass, one platform skip), 27 component tests, 15 private and nine public browser tests, type-check and both builds passed.
- Independent review of the branding/assets change on 2026-12-22: `npm run web:type-check` passed; `npm run web:test` passed with 10 files / 32 tests; `npm run web:build` and `npm run web:public:build` passed.
- Interactive-example enhancement (`7168884` and follow-up evidence commit): `npm run test:all` passed with backend **236 tests, 235 pass, 0 fail, 1 platform skip**; frontend type-check passed; component tests **12 files / 52 tests passed** (including state-machine, playback/timer cleanup, reduced-motion, scope-consistency, focus-restoration, timeline and edge-fixture regressions); both builds passed; private Playwright **15 passed** and public Playwright **12 passed** across desktop 1280, mobile 390 and mobile 320.
- Public browser checks cover compact homepage actions, full guided flow, stage inspection without side effects, failed-check publication block, linked correction, fresh checks, separate approval/draft actions, candidate-change invalidation and history, reset, keyboard stage navigation, reduced motion, root/subpath asset loading, zero API/external requests, and forbidden operator markers in the public bundle. These checks validate scripted local simulation only — not live runner execution.
- All 21 source SVGs parse as XML and contain no script, event-handler, foreign-object or external-resource content. The icon manifest lists the 16 bundled upstream icons at the pinned source commit; font manifest sizes/SHA-256 checksums match the 12 bundled WOFF2 files; combined OFL notices contain both upstream licenses; distribution copies match source byte-for-byte.
- Public preview server (`web/scripts/serve-public.mjs`) now serves WOFF2 with `font/woff2` (fix found during review). Regenerated screenshots are under `docs/design/screenshots/` at desktop, 390px and 320px.
- No new backend functionality, live M5 run, MySQL revalidation, deployment, participant session or accessibility certification is claimed. Branding/typography/UI edits and regenerated screenshots are committed separately from the four implementation slices.
