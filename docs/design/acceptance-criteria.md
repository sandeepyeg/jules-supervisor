# Acceptance criteria and traceability

Status: **Stage A acceptance baseline; Stage B implementation spans reviewable slices.** Local automated evidence, screenshots and remaining gates are recorded in [`implementation-evidence.md`](./implementation-evidence.md); manual accessibility, usability sessions, deployment and live M5 remain unverified. These criteria link the wireframes and packet to existing fixes in [`UI_UX_IMPROVEMENT_PLAN.md`](../../UI_UX_IMPROVEMENT_PLAN.md) (U1–U10, P2), [`PRODUCT_EXPERIENCE_RESEARCH.md`](../../PRODUCT_EXPERIENCE_RESEARCH.md), [`PUBLIC_WEBSITE_RELEASE_PLAN.md`](../../PUBLIC_WEBSITE_RELEASE_PLAN.md), and backend/API dependencies in [`api-dependencies.md`](./api-dependencies.md). AC-21 and [`public-release-alignment.md`](./public-release-alignment.md) explicitly separate public-site/deployment concerns from the private operator instance.

Each criterion states observable behaviour, linked source fix, design artifact/state, and evidence required for Stage B. Existing backend safety tests (R1/R2, review gate, publication) must keep passing; no UI shortcut may bypass them.

## Traceability summary

| AC | Short name | Linked fixes/research | Wireframe scenario(s) |
| --- | --- | --- | --- |
| AC-01 | Public/private shell separation | Research §5, U7, U10 | Public home, Demo, Sign-in, Work |
| AC-02 | State-driven navigation and route identity | Research §5, U3, U10 | All scenarios, especially sign-in/setup/ready/task detail |
| AC-03 | Sign-in destination, rejection and sign-out | U10 | Sign-in, Sign-in error, Account menu |
| AC-04 | Setup readiness separated from daily work | U7, Research §5 | Setup no repo, Setup readiness, Settings |
| AC-05 | Attention-first Work list with honest states | U9, U10, P2, Research §6 | Work normal/loading/empty/error/filter-empty |
| AC-06 | One reviewed New task submission | U4, U8, Research §6 | New task, New task errors/conflict |
| AC-07 | Authenticated exact candidate diff | U1, P2 | Task detail Changes, large/binary/stale cases |
| AC-08 | Separate authoritative approval and publication | U2, R2-readable gate | Review-ready, approval confirmation, approved, published, stale error |
| AC-09 | Actionable state-specific recovery paths | U5, blocked-correction backend path | Blocked correction, needs_input, interrupted, failed |
| AC-10 | Route/repository change resets and stale-response protection | U3 | Work/task detail route switch, repository switch, async delay |
| AC-11 | Prepared task/issue preview invalidation and duplicate guards | U4 | New task, issue import/preview, busy states |
| AC-12 | Secondary planning reliability | U6, U8 | Planning — Dependency tool |
| AC-13 | State-driven actions and bounded background refresh | U9 | Running/verifying/work refresh, no conflicting verify |
| AC-14 | Plain-language errors and user-facing labels | U10, P2 | All error states, labels across scenarios |
| AC-15 | Content, demo accuracy, privacy and limits | P2, Research §8 | Public home, Demo, docs/limits |
| AC-16 | Desktop/mobile hierarchy and responsive layout | P2, Research §5/6 | Desktop + Mobile 390px for every scenario, 320px |
| AC-17 | Accessibility target (WCAG 2.2 AA planned) | P2, Research §9 | Keyboard, focus, screen reader, zoom/reflow, contrast across screens |
| AC-18 | Usability completion/comprehension gates | Research §11/12 | Usability exercise materials; not yet executed |
| AC-19 | No invented implementation/evidence claims | Research §8/11 | Public copy, wireframe labels, handoff docs |
| AC-20 | Regression and validation requirements for Stage B | UI plan validation, R1/R2/M5 gates | Test plan and future implementation PRs |
| AC-21 | Public site/demo release alignment and deployment boundary | PUBLIC_WEBSITE_RELEASE_PLAN.md P0/PUB-01–PUB-14, Research §8 | Public home, demo, docs/self-host boundary |

## Detailed criteria

### AC-01 — Public and private shells are distinct

- **Given** a visitor has no portal key or a previous session was signed out,
- **when** they open the static public site or browser demo (`/` or `/demo`),
- **then** only public nav/actions render (`How it works`, `Demo`, `Docs`, `Self-host on GitHub`), no private repository/run/approval data is fetched or displayed, and public/demo routes make no private `/api/*` calls.
- Private workspace chrome (project selector, Work/Planning/Settings, account/private-run tabs), account controls, portal-key forms and operator sign-in links must not render or be linked on public/demo screens. Public/demo fixtures are explicitly labelled interactive fictional data with no live execution, and the public static site is separate from the private operator instance.
- **Evidence:** component/E2E network assertions on public/demo routes; DOM checks for absent private nav/operator link/portal inputs; manual screenshot review desktop/mobile.

### AC-02 — State-dependent navigation and route identity

- **Given** any route and session/readiness state in the [state matrix](./state-navigation-matrix.md),
- **when** it loads, reloads, changes via link, or browser back/forward is used,
- **then** header/nav/main/action match the matrix and the target content is loaded for the current route identity (not only on first mount).
- Direct links to task/run and planning routes survive refresh, repository switching, and sign-in without rendering stale state from another route/repository.
- Back navigation is a clearly labelled `Back to Work` button (not a small underlined text link) with arrow affordance, visible hover/focus/active states and a larger mobile hit area (44px minimum height); it appears in task detail and secondary pages before/above the page title and returns to Work without losing the current project context.
- **Evidence:** route-level/component tests for same-component navigation and back/forward; E2E deep links; screenshot matrix of desktop/mobile states; keyboard/touch-target check for back navigation.

### AC-03 — Sign-in preserves destination; rejection stays recoverable; sign-out clears private state

- **Given** an unauthenticated private deep link,
- **when** sign-in is required and then completed (or rejected with 401),
- **then** the intended destination is preserved and restored only after successful authorization; a rejected key shows an editable sign-in form with plain-language error, focus on the field, and no workspace shell/private snippets.
- A stored key is treated as candidate credential until server acceptance. Sign-out clears key, selected repository, runs, prepared task/previews, approvals/publication and transient/private view state. A 401 on reload/navigation leads back to recoverable sign-in.
- **Evidence:** component tests for destination round-trip, 401/expired key, sign-out state clearing; E2E intercepted 401; keyboard focus assertions.

### AC-04 — Setup readiness is separated from daily work

- **Given** authenticated state with no configured repository or incomplete readiness,
- **when** the app opens,
- **then** it shows a focused setup view with real server-derived blockers (repository configured/verified, agent ready/version, checks configured/trusted, publishing target configured) and one next unresolved action; Work launch is disabled/limited with a clear reason.
- Once ready, readiness is not forced into the daily Work screen; configuration lives under secondary Project settings. No provider/GitHub secret inputs appear in ordinary task forms or settings; credentials remain server-side docs/config.
- **Evidence:** component/E2E tests with mocked readiness combinations; verify-loading/error tests; assertions no secret inputs/values in DOM/API; usability task observation.

### AC-05 — Work list makes attention and next action clear, with honest states

- **Given** a ready project,
- **when** Work loads,
- **then** tasks needing attention (blocked, needs input, interrupted) and active runs appear before historical items, with readable task labels/state/next action; selecting a row opens the matching task detail in the correct tab/state.
- Filters/search reflect actual loaded data; empty workspace (`No tasks yet`), filter/search no results (`No tasks match these filters` + clear), loading, and load error are distinct. Footer copy states the loaded count plainly (`Showing 5 most recent tasks` / `Showing 2 of 5 tasks`); internal pagination-honesty/backlog notes belong in annotations, while the UI must still avoid implying completeness beyond the loaded page (pagination/load-more tracked U9).
- **Evidence:** component tests for filter/search/empty/error/loading/pagination; E2E task row navigation; accessibility labels for list/filter controls; mobile card layout screenshots; copy audit confirming no internal design commentary.

### AC-06 — New task is one reviewed scoped submission

- **Given** a ready project,
- **when** the user creates a task,
- **then** one compact editable composer accepts Title, What should change?, Acceptance criteria, and Approved files/folders; project, agent/model (with source: project default or explicit override), resolved base revision/branch, and check profile are shown **once** in a compact defaults card; approved scope is explicit and never silently defaults to all files.
- There is one `Start task` action with loading/disabled guard and **no large repeated summary of field values/defaults**. Initial/empty or invalid form status must say `Complete required fields`/`Complete the highlighted fields`, never `Ready to start`; only a complete valid form enters `Ready to submit`. Validation errors are inline, associated with fields, preserve input/focus, backend conflicts preserve fields with recovery, and optional issue linking/creation is separate/explicitly confirmed.
- **Evidence:** component tests for compact composer/status state/invalid-to-valid transition/validation/error preservation/submit guard/payload (including no duplicate summary); API contract tests for title/defaults; E2E happy/error path; desktop/mobile screenshots; usability task.

### AC-07 — Reviewer can inspect the exact candidate diff before approving

- **Given** an authorized repository/run with a stored candidate,
- **when** the user opens Changes (review-ready or blocked/other states where candidate exists),
- **then** the changed-files list shows selectable text files and explicitly labelled binary files; selecting a file shows **only that file's** escaped diff content under that file's heading (not a concatenated patch with a changed heading), with added/deleted/context readability.
- For a truncated preview, the screen states the selected file and character counts and provides working `Show full patch` / `Show truncated preview` and `Download full patch` controls so complete patch access is available while approval remains possible. Missing, binary or oversized/unavailable states are reported honestly with a bounded inspection path; approval UI must not imply a truncated preview was complete.
- Diff data is fetched only through the authenticated per-file manifest and full-patch endpoints, scoped to the repository/run and matching the current candidate digest; public/demo routes never receive private diffs or open a fake external PR link. If the candidate changes while viewing, stale checks/approval are invalidated and reload/fresh approval is required.
- **Evidence:** API authorization/mismatch/per-file-vs-full tests; component escaping/binary/truncation/full-toggle/download/file-navigation tests; E2E selecting files changes diff content and Show full patch/Download full patch work; stale-candidate conflict; manual long-line/mobile scroll check.

### AC-08 — Approval and draft publication are separate, authoritative steps

- **Given** a `review_ready` run with passing current required evidence,
- **when** the user reviews it,
- **then** Checks passed and human approval are visually/textually separate. Approve opens an explicit confirmation with reviewer name, records candidate-bound approval, and restores authoritative approval state after reload. Publication is unavailable with a clear reason until active approval matches current candidate; stale/missing approval cannot publish.
- When approved, the publication review shows actual generated/editable non-protected head branch, allowed target branch, title/body and consequence (`Creates one draft PR. Does not merge.`). Published state shows `Open draft PR` and no merge action. Duplicate publication shows 409 explanation and existing-draft reconciliation path.
- **Evidence:** component/E2E tests for before approval, approved reload, stale candidate, duplicate, failed/retry publication, no merge control; backend review-gate regression tests remain green.

### AC-09 — Each outcome has the right recovery path

- **Blocked:** plain-language failed requirement/evidence next to a `Create corrected attempt` action. The UI submits a next attempt with corrected instructions, same task/base contract, `attempt = blocked.attempt + 1`, and `parentRunId = blocked run id` (or uses planning-item update + `start-run`); it does not call `POST /api/runs/:id/follow-up`, does not reset attempt to 1, and preserves blocked history.
- **Needs input:** shows question and answer field; sends `follow-up` only for `needs_input`, preserving context; duplicate handling remains server-authoritative.
- **Interrupted:** explains uncertain worker stop and offers explicit reconcile retry/fail/cancel with note; no automatic retry. **Failed:** shows reason and deliberate next step if allowed; no automatic agent switch.
- **Evidence:** component tests asserting request body/endpoint per state; backend blocked planning parent path test; E2E blocked→corrected, needs_input→follow-up, interrupted reconcile; no route to follow-up for blocked.

### AC-10 — Route/repository changes reset state and ignore stale responses

- **Given** Work or task detail is showing repository/run A,
- **when** the user switches to repository/run B, follows a follow-up/deep link, or navigates back/forward,
- **then** A’s in-flight responses are aborted or ignored, and run-specific forms, tabs, gate/approval/publication state, filters, messages and busy flags are reloaded/reset for B. An older response cannot overwrite B or remain actionable under B’s label.
- **Evidence:** component tests with delayed promises for A/B, route reuse, failure B; E2E repository switch/route transitions; action identity assertions.

### AC-11 — Prepared task/issue previews are immutable until explicitly reviewed again

- **Given** a prepared task or issue preview,
- **when** any task-defining field or repository changes,
- **then** the prepared snapshot is invalidated and cannot be launched/published; user must re-review the updated preview. Issue creation/publish uses the complete immutable preview fields; edits after preview require new preview. Each request is busy-guarded against duplicate submissions; failures keep recoverable input and expose partial-success state without silent duplicates.
- **Evidence:** component tests for prepare→edit→start, A→B repository reset, preview→edit→publish, double-click/stale response; request body assertions.

### AC-12 — Planning remains a reliable secondary tool

- **Given** a user opens Planning from the secondary link,
- **when** editing items/dependencies,
- **then** each item has its own dependency selector; partial save (item created, dependency failed) shows the created item and lets retry dependency without creating a duplicate; unmet dependencies show beside Start run and backend remains authoritative.
- Planning is not mandatory for a simple direct task; daily primary navigation remains Work.
- **Evidence:** component tests for per-item selectors/partial failure/retry/cycle/self errors; navigation tests ensure Planning secondary; backend validation untouched.

### AC-13 — State-driven actions and bounded refresh avoid conflicting duplicate work

- **Given** a queued/running/verifying task,
- **when** the view remains open,
- **then** only active states poll/refresh with a single non-overlapping chain, bounded interval/backoff, pause when hidden/terminal, cleanup on route leave/sign-out, and proper error display; manual refresh remains available and never triggers verification. A worker-owned `verifying` run explains ownership and does not offer conflicting manual verification.
- Action labels match the state table (`View progress/Cancel`, `Checking changes`, `Answer`, `Create corrected attempt`, `Approve`, `Publish draft`, `Open draft PR`). Completed states stop refreshing.
- **Evidence:** fake-timer component tests for intervals/backoff/cleanup/no overlap/visibility/terminal stop; E2E verifying state no manual verify; request count assertions.

### AC-14 — Plain-language errors and labels are primary; technical details stay available

- **Given** an API/network/validation error,
- **when** displayed,
- **then** the primary text states what happened and the recovery action without raw code/digest as headline; technical code/details are disclosed on request. Copy follows the inventory: `Agent`/`Target branch`/`Checking changes`/`Ready for review` with technical names under details; status has text/icon not color alone.
- Internal design commentary/backlog labels (for example UD-01, U6, “pagination limit is visible honestly”, “(secondary)”, “Secondary tool”, “Prototype review”, “tracked in U4”) must not appear in product copy; those belong only in design annotations/docs. Product labels remain straightforward (e.g. `Planning`, `Project settings`).
- **Evidence:** component tests for mapped error states (401, runner not ready, stale approval, duplicate publication, follow-up not allowed, lease lost, validation, network, unavailable full patch) and accessible details; copy scan/review against inventory.

### AC-15 — Content, demo accuracy, privacy and limits are truthful

- **Given** public home/demo/docs,
- **when** content renders,
- **then** repeated `Formerly Jules`/self-hosted/human-merge slogans and infrastructure explanations are absent from the recurring workflow; migration history lives in docs/changelog. Homepage demonstrates features with a concrete task example and has `Try interactive demo` / `Self-host on GitHub` actions.
- Demo fixtures use coherent chronology and supported outcomes (no impossible timestamps/`Runner result: unknown` where inaccurate), remain labelled `Interactive demo · fictional data · no live execution`, and explain failed check before raw details. Demo steps cover failed check, corrected review, simulated approval, simulated draft PR, candidate-changed invalidation, reset and exit without real API/GitHub calls or fake PR links. Privacy copy states that configured model providers may receive task/file context—never “no data leaves host.”
- **Evidence:** content/copy component and E2E assertions; demo fixture chronology/state-transition tests; manual public copy review; links to docs/help resolve.

### AC-16 — Desktop and mobile hierarchy puts outcome and action first

- **Given** review at desktop (~1280px), mobile 390px and 320px widths,
- **when** each screen/state is shown,
- **then** desktop uses balanced layout without awkward wrapping (homepage cards 2×2/two-column where appropriate), and mobile stacks forms/cards with status/outcome/next action before metadata, wraps long titles, keeps primary action reachable, and avoids horizontal scroll except intentionally scrollable diff/code. Existing restrained green/neutral palette is preserved; spacing/grouping/hierarchy do real work.
- **Evidence:** Playwright screenshots at desktop/390/320 for key scenarios; reflow/overflow checks; manual visual review; no CSS-only snapshot tests as sole proof.

### AC-17 — Accessibility target is planned and tested (WCAG 2.2 AA)

- Target: WCAG 2.2 AA for the redesigned experience (not a claim of current compliance or certification).
- **Given** keyboard, screen reader, zoom/reflow or color-vision users,
- **when** operating public, setup, Work, composer and task detail,
- **then** skip link/focus outlines work, logical tab order and focus after route/dialog changes, tabs/drawers/expanders expose correct roles/states/names, form errors/help use `aria-describedby`, live regions announce async status without spam, status uses text+icon, contrast meets target, mobile/reflow/zoom to 200–400% works without lost functionality.
- **Evidence:** automated checks plus manual keyboard/focus/screen-reader/zoom/contrast testing; unresolved barriers recorded as release blockers; Vue/component feasibility prototype for any adopted library includes focus/keyboard/mobile/licence/bundle check.

### AC-18 — Usability exercise validates ease of completing work

- **Given** a small formative usability round (3–5 representative developers/reviewers) using fictional data only and the revised Stage A wireframes,
- **when** participants attempt the planned tasks without coaching (including the compact composer, per-file diff/full-patch controls when shown, and the public demo/self-host boundary where scoped),
- **then** evidence is recorded on task completion, assistance, navigation actions, re-entered fields, errors, time (secondary), comprehension of checks vs approval vs publication, and recovery from a blocked attempt.
- Blocking failures: wrong-repository action, approval of wrong/stale candidate, misunderstanding publication as merge/automatic external change, inability to recover a blocked attempt, or inaccessible critical control. These must be fixed before release evidence. Current UI baseline is captured where feasible; prototype vs current labels are honest; no invented findings if participants are unavailable.
- **Evidence:** completed observation sheets, consented notes, findings/revised proposal; if not recruited, explicitly unresolved and no fabricated results.

### AC-19 — No feature/evidence is implied beyond what exists

- **Given** any public copy, wireframe, annotation or handoff,
- **when** it describes capabilities/evidence,
- **then** proposed wireframes are labelled proposed/stage A; no fake active-user/customer/government-adoption/certification/savings claims; no hosted onboarding/account promise; adapters/live evidence described only to the extent actually exercised (M5 live trial still requires explicit authorization).
- Decorative/disabled controls are not included without explanatory reason. Backend/API gaps are recorded as dependencies rather than faked in the UI.
- **Evidence:** design/handoff copy review; public/demo wording checks; tests that public routes do not call private APIs; evidence status labels match stabilization results.

### AC-20 — Stage B validation and regression gates

For each implementation slice after design review:

- Run relevant component/integration tests and `npm run web:type-check`, `npm run web:test`, `npm run web:build`, and intercepted Playwright desktop/mobile scenarios; run backend tests/API regressions for any API/persistence/claim changes; run `npm run test:mysql` if persistence/claims change; keep `npm run test:all` green before handoff.
- Preserve all existing safety rules/gates: R1 exact branch identity, R2 verification lease/fencing, protected-branch blocking, high-risk manual review, one draft PR/no merge, stale approval invalidation, duplicate publication reconciliation, no real provider/GitHub/Telegram calls in tests.
- Evidence expected: focused failing-reproduction tests first for U1–U10 correctness fixes, then fixes; screenshots at desktop/390/320; keyboard/focus/zoom checks; usability findings; updated evidence docs (no skipped/weakened tests to get green). Live M5 workflow remains separately authorized and labelled.

## Status snapshot for reviewers

| Area | Design artifact | Implementation status |
| --- | --- | --- |
| Navigation/shell/state matrix | This packet + wireframes | Proposed; Vue code unchanged |
| Diff, approval, publication, blocked correction | Wireframes + AC-07/08/09 + API dependencies | UI not implemented; some backend pieces already exist (R2, planning parent link, gate APIs) |
| Composer/defaults/title | Wireframes + AC-06 + UD-01/02 | UI/backend gaps recorded; no fake fields sent |
| Mobile/accessibility | Wireframes desktop/mobile + AC-16/17 | Proposed; needs implementation and testing |
| Usability | Exercise plan + observation sheet | **Not executed**; no participant feedback exists |

### AC-21 — Public website/demo release alignment and separate deployment boundary

Status: design-level acceptance only; production public build/demo/docs are not implemented and `PUB-01`–`PUB-14` remain release-plan checks.

- **Given** the public website/demo release plan,
- **when** the design packet or later public implementation is reviewed,
- **then** it follows [`public-release-alignment.md`](./public-release-alignment.md): public nav `How it works | Demo | Docs` with `Self-host on GitHub`; no operator workspace/Planning/Connect/account controls, portal-key form, operator sign-in link or private API/session imports on the public site.
- Public routes align with `/`, `/demo/`, `/docs/`, conditional `/evidence/` and not-found; `/demo/` is a browser-only fictional interactive walkthrough with persistent `Interactive demo · fictional data · no live execution`, guided/free step navigation, local reset/exit, simulated approval/publication and candidate-changed invalidation; no real provider/GitHub/operator API calls or fake external PR links. Installation CTA targets the GitHub quickstart anchor only after it exists/visibility is confirmed.
- The public static artifact is separate from the private operator instance (`web/dist-public` planned vs operator `/app/`); existing operator routes/deep links remain intact; no repo root/`.env`/server/worker artifacts are published.
- **Evidence (future implementation):** `PUB-01`–`PUB-14` tests/checks from `PUBLIC_WEBSITE_RELEASE_PLAN.md`, including network-denial/browser tests, public build import-boundary test, root/subpath direct-link checks, keyboard/a11y checks, docs link verification and deployment evidence. This packet only supplies the design/spec alignment.
