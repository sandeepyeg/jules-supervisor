# Public website, interactive demo, and self-hosting release plan

Status: implementation specification; local static artifact build and browser checks are implemented for the public site/demo, **not deployed**. See [`docs/design/implementation-evidence.md`](./docs/design/implementation-evidence.md) and [`docs/public-site-deployment.md`](./docs/public-site-deployment.md).

## 1. Product and distribution decision

Publish a public website for Agent Supervisor, with an interactive browser-only demo and a clear path to GitHub for self-hosting. Visitors do not connect repositories or supply credentials on the public website. They install their own operator instance and configure supported agents, repositories, and provider credentials there.

The public journey is: **understand the product -> explore the demo -> inspect evidence -> follow the self-hosting guide on GitHub**. The public website is a real deployment deliverable, not just a portfolio screenshot. Hosted accounts, visitor-owned agent execution, billing, and multi-tenant SaaS are outside this release.

User decision: the demo uses fictional/mock data with interactive UI. It makes no real agent, provider, operator API, or GitHub calls. Clicking approval/publication only changes local simulation state. Self-hosted does not mean offline: configured providers and GitHub may receive code or task data.

Companion specifications:

- [Product experience research](./PRODUCT_EXPERIENCE_RESEARCH.md): product direction and contextual navigation.
- [UI/UX fixes](./UI_UX_IMPROVEMENT_PLAN.md): operator correctness backlog U1–U10.
- [Design packet](./docs/design/README.md): existing wireframes, copy, state matrix, and acceptance criteria. Extend these rather than creating a conflicting design.
- [Readiness plan](./GOA_READINESS_PLAN.md): live M5 prerequisites and evidence remain separate.

This plan governs public distribution and overrides the earlier tentative choice about whether a separate public site is needed. It does not replace operator safety fixes or authorize deployment/external mutations by its existence. Build and test the release artifacts first; publishing is a separate action when requested.

## 2. Current implementation and constraints

Inspected in this checkout:

- `web/src/router.ts`: public home/demo and private workspace routes share one Vue application.
- `web/src/App.vue`: global header currently exposes private navigation to visitors and repeats migration copy.
- `web/vite.config.ts`: fixed `/app/` deployment base; root-hosted public deployment must explicitly handle the base.
- `web/src/fixtures/permitDemo.ts`: existing fictional replay data, not evidence of a real run. Its sample GitHub links and timelines need auditing before reuse.
- `web/e2e/public-demo.spec.ts`: already checks no private API requests, but expects old migration copy and fictional PR links. Update these assertions with the redesign.
- `docs/design/`: proposed interactive wireframes; this is a design artifact, not the production public demo.
- `docs/agent-supervisor/deployment.md`: web/API packaging is documented separately from live worker readiness. Do not imply one container enables agent execution.
- Git remote points to `https://github.com/sandeepyeg/jules-supervisor`. Confirm intended public visibility and release URL before publishing links. No root license file was found in this inspection; license selection remains an owner decision.

## 3. Public information architecture and content

Keep navigation small: **How it works | Demo | Docs**, with **Self-host on GitHub** as the primary installation action. GitHub can also appear as a secondary source-code link. Do not show Planning, Operator workspace, Connect repository, account controls, or a portal-key form on the public site.

| Destination | Required content and behaviour |
| --- | --- |
| `/` | Concrete outcome, intended audience, actual product screenshot, Try interactive demo and Self-host actions; short task -> checks -> human review -> draft PR explanation; supported-runner status; honest limitations |
| `/demo/` | Browser-only fictional scenario, persistent simulation label, guided and free exploration, local reset, contextual explanations, installation exit |
| `/docs/` | Lightweight getting-started index explaining deployment shape; link to versioned GitHub quickstart, worker setup, operations, troubleshooting, and limitations; no duplicate full documentation system required |
| `/evidence/` | Add when verified artifacts exist: redacted live walkthrough, tested revision/environment, commands/results, limitations. Until then show a precise validation-status note without a dead navigation destination or invented recording |
| Not found | Useful explanation and links to Home, Demo, and Docs |

Suggested headline: **From coding task to reviewed changes.** Supporting copy: **Run a supported coding agent, inspect its changes and checks, and approve a draft pull request on your own infrastructure.** Adjust wording to actual implemented and verified capabilities.

Explain features through the concrete scenario: scoped work, independently executed checks, linked attempts, exact-change review, explicit publication. Avoid generic AI capability grids, repeated safety paragraphs, Jules migration history, recruitment references, government branding/endorsement, unsupported compliance claims, customer counts, and unmeasured time savings.

State clearly: supported adapters are not arbitrary plug-and-play agents; check the compatibility table. An interactive demo is not live execution. A GitHub link is not proof of production readiness. Hosting on your infrastructure does not prevent data from being sent to configured providers.

## 4. Production interactive demo contract

Use one fictional permit task, aligned with the synthetic M5 repository where practical. No real applicant information, accounts, repository secrets, telemetry identifiers, or production logs. Display **Interactive demo · fictional data · no live execution** throughout the experience, including simulated success states.

| Step | Visitor interaction | Required result |
| --- | --- | --- |
| Task | Open task and inspect acceptance criteria/approved paths | Clear bounded goal: add contact preference while preserving the API contract |
| First attempt | Open Changes and Checks | Plausible incomplete patch; ordinary test passes but required independent contract check fails; readable failure reason |
| Publication block | Try the simulated publication action or inspect why unavailable | Explain required verification failure; no external side effect |
| Correction | Choose Create corrected attempt | Linked second attempt appears; preserve first failure and task context; label the transition pre-scripted |
| Review | Inspect corrected diff and checks | Application behaviour and checks agree; no fixture-only shortcut; candidate identity is consistent |
| Approval | Select Approve these changes | Record simulated approval for that exact candidate; checks passed alone must not display approved |
| Publication | Review target branches, then explicitly confirm | Show a simulated draft PR summary and human merge requirement; never call a GitHub endpoint or link a fake PR as real |
| Optional boundary example | Choose a clearly labelled candidate-changed scenario | Previous approval becomes invalid; publication remains blocked until current checks/review/approval are satisfied |
| Reset/exit | Reset demo or open installation guide | Return to original local state, or navigate to actual GitHub docs |

Provide a short guided route plus free access to Changes, Checks, and Activity. Do not require a long tutorial or force artificial waits. All fictional timestamps, event order, outcomes, candidate IDs, diffs, check messages, and approval/publication states must agree. Simulated cost/model values should be omitted or labelled illustrative, never measured.

Use accessible text/unified diffs initially; syntax highlighting is optional. Render patches/logs as escaped text, never HTML. Limit bundled fixtures; support long-line scrolling within code areas without overflowing the page. Supply meaningful empty/loading/error views only where actual asset loading or interaction needs them, not fake network theatre.

Keep simulated actions distinguishable from the private product. Demo state never writes portal keys, operator session data, cookies, or real repositories. Prefer in-memory state with explicit reset; any optional persisted demo state must use a dedicated namespace. Do not reuse the design-preview HTML as a production release without implementing and testing it.

## 5. Technical architecture and file-level handoff

Recommended approach: retain Vue/TypeScript and add a **separate public entry/build** within the web project. It may share presentational components and design tokens, but it must not import the private API client, authentication/session code, private views, or operator bootstrap. Do not create an unnecessary second frontend framework.

Proposed file map (adapt names after checking concurrent work; record final paths):

| Area | Proposed files / changes |
| --- | --- |
| Public entry | `web/public-site.html`, `web/src/public/main.ts`, `PublicApp.vue`, `router.ts` |
| Public views | `web/src/public/views/{Home,Demo,Docs,NotFound}View.vue`; Evidence view only when supported |
| Simulation | `web/src/public/demo/scenario.ts`, `state.ts`, presentational panels; migrate or explicitly replace existing fictional fixtures |
| Build | `web/vite.public.config.ts`; separate `web:public:build` and preview commands in root/package scripts; output `web/dist-public` distinct from private `web/dist` |
| Tests | Public component tests; separate Playwright config/specs for public artifact, including subpath deployment |
| Docs | `docs/self-hosting/{README,quickstart,configuration,workers,operations,troubleshooting}.md`; link existing detailed docs instead of contradictory copies |
| Release operations | `docs/public-site-deployment.md`; separate static-site CI build/artifact and eventual deployment workflow after host selection |

Public base path must be configurable for either root-domain hosting or a repository subpath. Keep the operator `/app/` base and its existing deep links intact. Ensure the public artifact starts at `index.html`, even if its source entry uses another name.

Prefer pre-rendered home/docs content so the value proposition, headings, metadata, and installation links are available without JavaScript. Use hash routing for the interactive portion if the selected static host cannot rewrite deep links; otherwise configure/test history fallbacks. Document the chosen strategy and test direct links, reload, back/forward navigation, asset paths, and unknown URLs on the production artifact. Do not assume every host supports SPA rewrites.

Only deploy the static public output. Never publish repository root, `.env`, private worker artifacts, recordings awaiting redaction, or the Express server as part of the public-site deployment. No backend/database/provider keys are required for the public site. Do not embed secrets in frontend build variables. No analytics, contact forms, or third-party trackers are required for this release.

## 6. Self-hosting documentation and GitHub journey

The installation CTA should point to `https://github.com/sandeepyeg/jules-supervisor#self-hosting` once that anchor actually exists and visibility is confirmed. Docs links must resolve to published/tracked files. Do not rename the repository as part of this work. The public site domain is separate from the GitHub installation destination.

The quickstart must distinguish these independently verifiable milestones:

1. **Web/API available:** supported Node runtime, locked installs or tested image/Compose, database configured, persistent portal secret, health response and workspace URL. Show how to verify real MySQL rather than accidental mock fallback.
2. **Worker ready:** supported host/boundary, pinned runner version/image, supported provider/model credentials, repository mirror/workspace permissions, preflight and isolation checks. App container health does not satisfy this step; mounting a host Docker socket has host-access implications and is not a default copy-paste shortcut.
3. **Synthetic task completed:** generated fictional repo, permitted phase branch/check profile, explicit authorization for external calls, failed-check correction, human approval, draft PR. Link the M5 runbook and distinguish tested from unverified combinations.

Required documentation:

- Prerequisites and compatibility table: host OS, API/web vs worker support, Node/MySQL, runner versions, provider authentication, last verified revision/date. Mark untested combinations; do not promise all adapters are equally validated.
- Configuration: variable names, where to configure them, dummy examples, least required GitHub access and phase-branch restrictions; never request credentials in the public demo. Do not embed real tokens or invent untested OAuth/install flows.
- Agent/repository setup: supported adapters and custom-adapter limits, local mirror, trusted check definitions, allowed paths/branches, provider data flow, expected costs without fake estimates.
- Access model: shared portal secret is not individual user identity/RBAC; keep the operator private behind appropriate access controls. No public operator endpoint linked from the marketing site.
- Operations: persistent volumes, backup/restore including approval/evidence records, secret rotation, upgrades and migration notes, interrupted runs/reconciliation, logs/redaction, uninstall preserving data. Destructive cleanup must be explicit and optional, never the default troubleshooting step.
- Troubleshooting by observed symptom: mock DB unexpectedly active, worker missing, unsupported boundary/version, failed preflight, provider access, check failure vs infrastructure failure, stale candidate approval, ambiguous publication.
- Licensing/support: owner chooses an appropriate license before broad distribution; do not add one without that decision. State actual support channel and project maturity; no service-level promises.

Have another person follow the guide from a clean supported environment if available. Otherwise record that validation was implementer-run, with exact environment and omissions. Do not call an app-only smoke test a full self-hosted agent trial.

## 7. Implementation sequence and deliverables

| Milestone | Required output | Exit condition |
| --- | --- | --- |
| P0 Design alignment | Extend `docs/design/` public screens/copy/navigation and GitHub journey; resolve prototype contradictions | Reviewable desktop/mobile public flow, simulation labels, exact destinations, operator shell unaffected |
| P1 Public build boundary | Separate static entry/build and hosting/base strategy | Artifact serves independently with no backend; root and subpath smoke pass; no private bootstrap |
| P2 Interactive demo | Consistent fixtures, state transitions, Changes/Checks/Activity, correction, approval/publication simulation/reset | Interaction and boundary tests below pass; no external calls |
| P3 Product/docs content | Product home, docs index, self-hosting guide, truthful compatibility/maturity copy, README anchor | All CTAs land correctly; prerequisite and worker steps can be verified |
| P4 Release validation | Public CI artifact, accessibility/manual checks, clean-environment docs trial, release evidence | Required checks pass; missing live M5 evidence remains explicitly labelled |
| P5 Deployment handoff | Provider-specific deploy config/runbook, final artifact and release checklist | User chooses domain/host and authorizes deployment; record live URL and smoke results after actual deployment |

P1/P2 can proceed using mock data without live M5. Public copy must describe evidence accurately; M5 completion is required for claims of a verified live end-to-end workflow, not for honestly publishing a labelled demonstration. Operator U1–U10 remain the implementation backlog for real use; a demo must not be treated as fixing them.

## 8. Required regression and release checks

Use meaningful tests of observable behaviour; keep all public tests credential-free. Add tests to the relevant existing commands or document separate commands required in CI; do not leave the new artifact untested by release automation.

| ID | Check / acceptance criterion |
| --- | --- |
| PUB-01 | Public home has product outcome, demo and real self-hosting links; no private navigation, portal-key input, migration banner, or misleading live-agent launch |
| PUB-02 | Every public/demo action works with all non-site requests denied; assert zero `/api` calls and zero attempted provider/GitHub mutation calls, including simulated approval/publication/reset |
| PUB-03 | Failed check -> corrected attempt -> review -> approval -> simulated draft follows explicit state rules; direct publication before approval is blocked; reset restores initial state |
| PUB-04 | Candidate-change scenario invalidates prior simulated approval; attempt parent, diff, checks, timestamps and labels agree; fixtures do not suggest app correctness from a static JSON-only fix |
| PUB-05 | Diff/log content containing HTML-like strings displays as text; long/binary/empty diff cases are readable and bounded; fictional PR does not open a nonexistent GitHub URL |
| PUB-06 | Standalone production build loads home/demo/docs directly and after reload; back/forward and missing-page handling work; all assets/CTAs resolve under both `/` and a representative subpath |
| PUB-07 | Public build import graph excludes operator API/session bootstrap/private views; use a build/import-boundary check plus network-denial browser tests; never rely on removing menu links alone |
| PUB-08 | Type-check, component tests and public-build Playwright tests pass at desktop, 390px and 320px; no page-wide overflow except independently scrolling code panels |
| PUB-09 | Keyboard-only user completes demo/reset/install exit; focus is visible and restored after panels/dialogs; status changes announced without focus theft; labels and contrast checked; reduced motion honoured |
| PUB-10 | Manual zoom/reflow and screen-reader spot checks recorded with browser/device/limitations. Automated checks do not establish accessibility certification; fix blocking defects before release |
| PUB-11 | Self-hosting links/anchors exist; clean supported setup reaches separate app/DB health, worker readiness and synthetic trial checkpoints, or records explicit blockers; placeholders never reach published commands |
| PUB-12 | Existing private app build/type-check/component/E2E suite still passes after shared-component/config changes; backend/MySQL checks run when backend/persistence changes are necessary |
| PUB-13 | Public bundle/content reviewed for secrets and sensitive logs; deploy artifact contains only public output. Metadata/social preview use actual product identity and local/redacted imagery, no government endorsement |
| PUB-14 | Deployment smoke verifies HTTPS, home/demo/docs, direct links, installation CTA and network boundaries at the actual published base; records commit and known limitations; no false production-ready claim |

No application test run is implied by this planning document. Implementation handoff must report actual commands/outcomes and outstanding gates. User-research feedback must be collected honestly or marked unavailable.

## 9. Decisions and final handoff

Recommended defaults: current working product name, Vue static public build, no visitor accounts, browser-only fictional demo, GitHub-hosted installation documentation, no trackers, explicit separation from operator host. Domain/static-host choice can wait until the artifact works locally; do not block design/build on it. Do not choose a license or make repository visibility changes without the owner decision.

Handoff must include: final file map; locally viewable production demo; updated wireframes/copy/state matrix; commands and test evidence; GitHub quickstart anchor; versioned compatibility and limitations; public build/deployment runbook with provider-specific steps once selected; pending licensing/domain/visibility decisions; and the exact difference between simulated, automated-test, and live M5 evidence. Commit intended deliverables together when asked; preserve concurrent agent changes and do not publish/deploy merely because a plan exists.
