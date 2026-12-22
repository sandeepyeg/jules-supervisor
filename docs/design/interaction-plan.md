# Interaction and simulation enhancement plan

Status: implemented in public Vue components in commit `7168884`; `interaction-prototype.html` remains a standalone design reference with fictional browser-only state, not an application feature, executed model run, deployed site or M5 evidence. Evidence and screenshots are recorded in [`implementation-evidence.md`](./implementation-evidence.md).

Preview the design reference with `npm run design:preview`, then open `/interaction-prototype.html` on its local server. The prototype uses local copies of the existing fonts, icon and logo assets under `docs/design/assets/`; their bundled license notices remain adjacent. Production uses the public app assets and shared Vue components rather than importing this HTML or adding another font distribution.

## Implementation outcome

- Scope fixed first: the primary review-ready sample changes only `src/form.js` and `fixtures/api-responses.json`; every changed file is asserted within approved scope. Binary, empty-diff, hostile-markup and long-line cases moved to `web/tests/fixtures/demoEdgeFixtures.ts` and `DemoDiffPreview` component regressions.
- A pure `web/src/public/demoMachine.ts` state machine owns stage, candidate/attempt history, scripted checks, candidate-bound approval and simulated draft state. `useDemoSession.ts` owns opt-in playback, motion preference, timer/listener cleanup and announcements.
- `WorkflowExplorer.vue` reuses the same compact homepage and full demo presentations with `DemoResponsePanel`, `DemoDiffPreview` and local masked Lucide icons. The homepage replaces the static example/workflow figure with the compact interactive example and retains the four feature cards.
- Stage inspection never runs checks, approves or publishes; correction applies both application and fixture together; candidate changes alter the visible response in both files and invalidate approval. Playback is opt-in, supports Pause/Resume/Replay, stops before approval and is disabled under reduced motion. No animation library or external request was added.
- Follow-up review fixes restore keyboard focus to the next primary action after actions and give every candidate/attempt a coherent forward-moving simulated timeline (covered through repeated candidate changes).

## Product goal

Let a first-time visitor explain the product after one short interaction: an agent proposes a change; independent checks can block it; a person reviews the exact candidate; publication creates a draft PR. Use motion to explain a transition or the result of the visitor's action.

Retain the approved S icon, Poppins/IBM Plex Mono and existing green/neutral palette. Add relevant icons at decisions and statuses with visible labels. Keep task review focused on evidence and next actions.

## Findings at proposal time

- The public homepage presents text, a task summary, four feature cards and a static workflow illustration. A compact interactive example could replace some of this repeated explanation.
- `PublicDemoView.vue` implements a useful local failed → review → approved → published → changed flow, but most interaction is switching between finished states. Correction jumps directly to review-ready; the causal link between changed content and check results is easy to miss.
- The walkthrough currently offers state navigation and action buttons simultaneously. Differentiate **Inspect sample stage** from **Perform simulated action** so free navigation is not mistaken for bypassing approval.
- `scenario.ts` declares two approved paths but lists a binary asset and a documentation placeholder as extra changed files in the corrected attempt. Resolve this before promoting the demo: remove the extra files from the main story and cover binary/empty-diff rendering with test-specific fixtures, or explicitly include them in the approved scope and explain their purpose. Do not present out-of-scope changes as review-ready.
- Synthetic strings for escaping/layout tests currently appear as public evidence details. Keep hostile-markup and long-line edge fixtures in tests or clearly labelled technical examples, rather than making the primary product story read like a test harness.
- Existing reduced-motion CSS removes transitions but does not disable future CSS animations or JavaScript playback. Handle these deliberately for this slice.

## Proposed experience

### 1. Homepage: compact hands-on example

Add one compact example near the hero: **See why a passing test is not enough.** Use native buttons for Task / Changes / Checks / Review / Draft, with a single stage panel and one contextual primary action. Replace the static workflow figure and consolidate repeated example copy when this is introduced; do not append another long feature section.

Default view shows the fictional task, approved files and outcome. A visitor can inspect the proposed response, reveal the missing `contactPreference`, apply the predefined correction, inspect checks and choose simulated approval/publication. Show the actual before/after field and a one-sentence explanation alongside the changed result. No editor or real code execution is required.

The homepage card links to the full demo with an explicit scenario/stage destination. Preserve a sensible default for unknown query parameters, reload/back/forward behaviour and a complete static summary without animation.

### 2. Full demo: guided story plus evidence exploration

- **Task:** show acceptance criteria and the actual approved paths once.
- **Initial attempt:** unit-test evidence passes while the required API-contract evidence fails. One highlighted missing response field explains why.
- **Correction:** show the exact predefined function AND fixture changes. Ask the visitor to run the sample checks; label the result as scripted fixture playback, not executed tests.
- **Review:** show corrected diff, required check results and approval state together. The reviewer explicitly selects simulated approval.
- **Draft:** explicit simulated publication creates a local draft summary. No fake GitHub URL or automatic merge.
- **Try a change after approval:** clearly change the sample candidate identity, invalidate its approval and label old evidence stale. Fresh sample checks and a separate approval are needed. Do not reuse old checks as if current.
- Keep prior attempt/history inspectable. Inspecting a stage must not silently execute an action. Demo-only controls must never exist in the private operator workflow.

Offer manual Next/Back/Reset. Optional **Play walkthrough** is opt-in, has Pause/Replay, stops before approval and never clicks approval/publication for the visitor. Manual stepping never waits for animations. The prototype deliberately limits playback to the early explanatory stages.

### 3. Useful private-workspace feedback

Use labelled Lucide icons for New task, Changes, Checks, Activity, project settings, downloads and draft PRs. A short border/colour transition can indicate a refreshed check or completed request. Active run status remains based on server responses; do not animate invented percentages, fabricate agent activity or use the logo as a success indicator.

Include a brief contextual explanation beside a disabled action, such as `Checks passed. Review and approve these changes before publishing.` Avoid repeated infrastructure/migration paragraphs.

## Motion specification

| Interaction | Proposed motion | Purpose |
| --- | --- | --- |
| Select a stage/tab | 120–180ms opacity change in the local panel | Connect selection to content; content remains immediately available |
| Apply predefined correction | 180–240ms highlight of the added field/diff line | Show exactly what changed |
| Sample check completes | One brief icon/status transition | Tie the action to its result |
| Expand evidence/details | Short local reveal, no page-wide movement | Maintain context |
| Button hover/focus | Colour/border feedback | Make available actions clear |
| Optional playback | Discrete labelled stage changes; Pause always available | Explain sequence, stop before human decisions |

These timings are design defaults, not usability findings. No parallax, scroll-gated text, flashing, infinite logo rotation, floating background icons, confetti or artificial waiting on ordinary actions. Use native Vue transitions/CSS/SVG; no new animation library is justified for this scope.

Respect `prefers-reduced-motion` at load and when it changes, and expose a persistent per-page Motion on/off control for the simulation. Reduced motion disables transforms/keyframes and optional timed playback; all manual steps and outcomes remain available. Pause/stop playback on hidden page, route change, reset and unmount; clear timers and stale callbacks.

## Implementation map and order

1. Fix the contradictory primary fixture and move edge-case examples into test fixtures. Preserve escaping, binary and empty-diff regression coverage.
2. Extract a small pure `demoMachine.ts` under `src/public/`: sample candidate/check/approval/publication state, allowed transitions and derived next action. Keep the fixture schema explicit and the state serializable for links/reset; public code has no operator imports.
3. Build a reusable public-only `WorkflowExplorer.vue` with compact and full presentations. Public home and demo use the same scenario/state rules, not divergent copies. Avoid refactoring the live operator state machine as part of this work.
4. Use trusted local icon assets. Keep icon labels, semantic buttons and accurate `aria-current`/`aria-expanded`. Announce the meaningful outcome once through a polite live region; do not narrate every animation frame.
5. Add optional playback with a single owned timer, pause/cleanup and manual-control priority. Treat playback as presentation only, never as authority to approve/publish.
6. Add restrained interaction feedback to private UI only after the public story works; no backend policy changes.
7. Update screenshots and evidence. Have a few people explain the observed workflow if participants are available; record honest outcomes and no invented feedback. This enhancement should not delay an otherwise authorized M5 run.

## Acceptance and regression checks

- Main sample changed paths are within its declared scope; approvals/checks refer to the displayed sample candidate.
- Unit tests may pass while the sample contract fails; blocked publication produces a plain-language explanation and no simulated draft.
- Correction preserves attempt history; new sample evidence is explicitly produced before review. A fixture-only change is never described as proof that application behaviour was corrected.
- Passing checks alone cannot approve or publish. Playback pauses at human review; approval and publication require separate explicit actions.
- Candidate-change invalidates approval; old evidence is marked stale and cannot authorize publication. Reset returns all state and action availability to the initial scenario.
- Manual selection/back/reset interrupts playback safely; rapid clicking does not duplicate transitions; hidden/route/unmount/reduced-motion stops timers with no late updates.
- All controls work by keyboard and touch. Focus remains on the initiating control where possible; live region announces the result rather than moving focus unexpectedly.
- At 1280/390/320, no page-wide overflow; code scroll stays local; concise text is available without hover; with reduced motion every task remains possible and no playback starts automatically.
- Public root/subpath build, public import boundary, local-font/icon licensing and zero operator/provider/GitHub requests remain green.
- Run relevant state-machine/component tests with fake timers, public browser tests including reduced-motion emulation, type-check, both builds, then existing aggregate regression checks before handoff. Never weaken existing safety or accessibility tests to accommodate animation.

## Prototype review evidence

Manual browser checks exercised the failed contract → correction → passing sample checks → explicit approval → separate local draft sequence, changed-candidate invalidation, reset, playback stopping before approval, and Motion off disabling timed playback while preserving manual steps. JavaScript syntax was checked independently. These checks cover a design experiment; production implementation, mobile/reduced-motion emulation, screen-reader checks and participant evaluation remain pending. No application source or backend code was changed for this prototype.

## Research basis

- [NN/g: The role of animation and motion in UX](https://www.nngroup.com/articles/animation-purpose-ux/): motion should provide useful feedback and communicate a relationship or state change.
- [NN/g: Scroll-triggered text animations delay users](https://www.nngroup.com/articles/scroll-animations/): do not withhold ordinary page text behind decorative effects.
- [W3C: Pause, Stop, Hide](https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html): automatically moving content meeting the criterion needs controls; prefer opt-in playback here.
- [W3C: Animation from interactions](https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html): interaction motion can be disabled unless essential. This criterion is AAA; using its reduced-motion guidance is a design choice and is not a certification claim.
