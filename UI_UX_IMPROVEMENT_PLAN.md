# UI/UX review and implementation handoff

Review base: `159de90`, branch `safety-stabilization`.

Public release: implement the website, interactive fictional demo, and GitHub self-hosting documentation using [PUBLIC_WEBSITE_RELEASE_PLAN.md](./PUBLIC_WEBSITE_RELEASE_PLAN.md). Its public navigation/distribution contract supersedes the initial public navigation suggestion below. This file remains the operator correctness backlog; a simulated demo does not close those defects.

Scope: simplify the Vue operator experience while preserving all backend authorization, verification, approval, branch and publication gates. This is an analysis/handoff document, not a claim that the proposed fixes are implemented.

Product-direction update: read [PRODUCT_EXPERIENCE_RESEARCH.md](./PRODUCT_EXPERIENCE_RESEARCH.md) first. It contains the government/industry source research, state-dependent header/navigation contract, public-product direction, storyboard, and research/validation sequence. Its product/navigation decisions supersede the initial structure proposed below. This file remains the code-level defect backlog. No redesign implementation is authorized by the existence of these planning documents alone.

## Evidence and limits

- Inspected the rendered homepage, synthetic demo, workspace sign-in and planning sign-in in the local Vite preview.
- Read the Vue views/components, routing, API client, run presenter and relevant test setup.
- Authenticated workspace/review findings below are based on source inspection; they were not exercised against a real authenticated backend in this review.
- Mobile changes are recommendations from the layout/CSS review; this review did not reproduce private mobile flows.
- Do not use real provider/GitHub calls for UI tests. Keep public/demo routes free of private API calls.

## Main assessment

The existing restrained colors, readable type, focus outlines, skip link, status text, and explicit synthetic-demo label are a useful base. The main problem is workflow structure: setup, planning, task preparation, launching, evidence and publication are spread across competing entry points, with too much implementation detail shown before the next user decision.

The first improvement should be functional correctness and recovery. Visual polish follows that work. Avoid a wholesale framework change or adding features unrelated to these flows.

## Proposed navigation and screen structure

Public navigation: **Overview | Demo | Open workspace**. Keep self-hosted installation help under Setup/help, and move migration history out of the repeated header/footer.

Inside a selected project: **Tasks | Runs | Settings**, with the repository name/selector and session control in a consistent project header. Existing routes may remain as compatibility links; do not break direct run links.

| Screen | Default content | Secondary/advanced content |
| --- | --- | --- |
| Project overview | Setup blockers if incomplete; otherwise active runs, needs-attention list and New task | Connection details and diagnostics |
| Tasks | Searchable task list, status, dependencies and New task | Epic grouping and dependency editing |
| Task creation | Describe task -> define success/scope -> review and start | Issue linking/creation, custom runner, internal reference and check-profile metadata |
| Runs | Active/needs-attention/completed filters; title, current step and next action | Runner version, IDs, exact timestamps |
| Run review | Outcome, next action, actual patch, required checks, approval state | Raw logs, event payloads, digests and full timeline |
| Settings | Repository connection, default runner, allowed publication branch | Detailed runner configuration/readiness diagnostics |

Do not silently broaden approved paths or guess a base revision while hiding configuration. Defaults must be server-backed, visible at final review, and validated by the backend. A branch picker/profile selector requires trusted metadata APIs if those are not currently available; document that dependency rather than inventing options in the browser.

## P0: fix correctness and review/recovery gaps first

### U1. Show the actual patch before approval

Files: `web/src/components/RunReview.vue`, `web/src/views/RunReviewView.vue`, `web/src/types.ts`, `web/src/api.ts`, `src/api/runs.js`, `src/agent/runPresenter.js` and targeted API tests.

Finding: Candidate change shows filenames, summary and digest, but not patch content. The presented run object does not include the patch. The interface offers Approve reviewed candidate without an in-app way to inspect that candidate's code.

- [ ] Provide an authenticated, repository-authorized candidate diff view/download bound to run, attempt and current patch digest. Do not expose patches through public/demo endpoints or arbitrary filesystem reads.
- [ ] Render patch content as escaped text; support file navigation and clear added/deleted lines. Handle binary/oversized changes honestly with bounded display and an explicit inspection path.
- [ ] Put required checks and candidate identity beside the review action. A summary generated by an agent is not a substitute for the diff.
- [ ] If the artifact changes while reviewing, invalidate the displayed approval state and require fresh evidence/review as the existing backend dictates.

Tests: authorization/mismatched repo; escaped malicious diff text; correct artifact/digest; missing/oversized artifact; candidate changes during review; unchanged backend stale-approval rejection.

### U2. Render approval and publication as distinct steps

Files: `RunReviewView.vue`, API types/presenter as required, existing review tests.

Finding: `canPublish` checks run status, allowed branches and publication existence, but not active approval. `approve()` discards approval metadata. The UI offers a publication action which the backend may reject with REVIEW_APPROVAL_REQUIRED, and cannot reliably restore approval state after a reload.

- [ ] Obtain authoritative current gate and active candidate-bound approval state from the authenticated API.
- [ ] Show Checks passed -> Review changes -> Approve candidate -> Publish draft PR. Keep approval and publication separate explicit actions.
- [ ] Disable publication with an adjacent reason until approval matches the current candidate. Restore this accurately on reload; a local success boolean alone is insufficient.
- [ ] After publication, show Open draft PR as the primary action and retain approval/evidence details. Never add a merge button.

Tests: before approval; successful approval; reload after approval; stale/missing approval; changed candidate; duplicate publication; failed action and retry; public routes never load private approval data.

### U3. Reload and reset state when run/repository routes change

Files: `RunReviewView.vue`, `ProjectView.vue`, `PlanningView.vue`, router-level tests.

Finding: Run review loads via `onMounted` only. Navigating to a follow-up run reuses the same route component, so new route parameters need not load the new run. Project/planning selectors also initialize from route parameters without a complete route-change lifecycle.

- [ ] Watch the relevant route identity and load the correct data on same-component navigation, browser back/forward and follow-up links.
- [ ] Clear run-specific forms, gate, approval, messages and publication state when identity changes.
- [ ] Ignore/abort older requests so a slower response for repo/run A cannot overwrite the current B view. Bind action success updates to the identity that initiated them.
- [ ] Ensure changing a repository does not leave the previous repository's run list usable under the new label while loading/failing.

Tests: run A -> B without remount; follow-up link; back/forward; repository changes; delayed A response after B; failed B load; actions retain their correct repo/run context.

### U4. Invalidate prepared tasks and issue previews after changes

Files: `IssueImportPanel.vue`, `ProjectView.vue`, `PlanningView.vue`.

Findings: a prepared task is a snapshot; subsequent edits do not invalidate the parent's launch payload. Changing repository clears that payload but does not reset the reused IssueImportPanel's linked issue/form state. Issue preview publication combines preview values with the currently edited description.

- [ ] Reset/revalidate repository-bound task and linked issue state on repository changes; key/reset the component deliberately.
- [ ] Any task-defining edit after preparation marks the preview stale and requires an updated review before starting.
- [ ] Issue publication must use a complete immutable preview snapshot or invalidate the preview after edits. Never publish a mixture of reviewed and unreviewed fields.
- [ ] Track each import/preview/create request as busy to prevent duplicate submissions and handle stale responses.

Tests: prepare -> edit -> start; repository A issue -> B; preview -> edit description/title/criteria; double click; failed import; out-of-order responses. Assert request bodies, not just success messages.

### U5. Give blocked/failed runs an actionable recovery path

Files: `RunReviewView.vue`, planning/run APIs as already supported.

Finding: blocked runs have a reason but no correction action. Follow-up is only available for needs_input. Generic guidance to start another attempt from the connected project is incomplete because that direct launch UI does not carry attempt/parent metadata.

- [ ] For blocked: show the failing requirement in plain language, evidence, and Create corrected attempt using the supported next-attempt launch path.
- [ ] Preserve task/repository/parent context and allow a deliberate instruction update. Do not send blocked runs to the needs_input-only follow-up endpoint or reset attempt to 1.
- [ ] For needs_input: Answer question; for interrupted: inspect/reconcile with the existing worker-stop warning; for failed: explain whether a deliberate new attempt is allowed.
- [ ] Retain exact diagnostic codes under Details and preserve backend conflict handling. Do not automatically retry, switch agents or fabricate approvals.

Tests: blocked corrected attempt; failed attempt; needs_input answer; interrupted reconciliation; duplicate/active-attempt rejection; correct parent/attempt and candidate context.

### U6. Isolate dependency selectors and handle partial saves

File: `PlanningView.vue`.

Findings: each item's dependency selector binds to `ensureItemForm(epic.id).dependsOnItemId`, so selectors within an epic share one value. Creating an item and adding its dependency are separate API calls; a second-call failure leaves a created item while the generic error/retry flow can create a duplicate.

- [ ] Store dependency selection per item and separate it from the new-item form.
- [ ] On a partial save, refresh/show the created item and retry only the failed dependency operation. Alternatively use a deliberately scoped atomic server operation if justified; do not conceal the partial success.
- [ ] Show unmet dependencies beside Start run and disable only when known authoritative prerequisites are unmet. Backend remains authoritative for cycles and eligibility.

Tests: two items with independent selection; new-item selector isolation; successful item creation + failed dependency; retry without duplicate item; self/cyclic dependency rejection.

## P1: make the default experience smaller

### U7. Separate setup from daily work

- [ ] Move RunnerSettings, allowed branches and external PR inspection out of the default task/run flow.
- [ ] Show a concise readiness checklist: Repository connected; Agent ready; Checks configured; Publishing target configured. Use real server readiness; distinguish configured from verified.
- [ ] Show the next unresolved setup action. Do not force users to re-read configuration after setup succeeds.
- [ ] Keep existing secure configuration boundaries; do not ask for provider/GitHub credentials in ordinary task forms.

### U8. Use one task form and progressive disclosure

- [ ] Extract shared task fields from PlanningView/IssueImportPanel to reduce divergent validation and labels.
- [ ] Default to an internal task; make linking/creating a GitHub issue optional and explicitly confirmed.
- [ ] Use Task title, What should change?, Acceptance criteria, and Approved files. Preserve explicit scope review.
- [ ] Label repository defaults with their source. Keep custom runner/version/profile/reference fields under Advanced; explain missing configuration beside the field/action.
- [ ] Keep user input on failure and provide inline errors with field associations. Do not require an epic just to launch one task if the existing direct task path suffices.

### U9. Surface progress and one next action

- [ ] Use state-driven actions: queued/running -> View progress/Cancel; verifying -> Checks running; needs_input -> Answer; blocked -> Fix and retry; review_ready -> Review changes; approved -> Publish draft; published -> Open PR.
- [ ] Add bounded background refresh for active runs with lifecycle cleanup, non-overlapping requests, backoff on error and pause when appropriate. Keep existing manual refresh available. Do not re-run checks just to refresh status.
- [ ] Explain background verification ownership so a worker-owned verifying run does not encourage a conflicting manual verification request.
- [ ] Put an attention list and active runs before historical detail. Add useful status filters and an honest limit/load-more treatment for the current 50-run fetch.

Tests: action-state matrix, polling cleanup and failures, no duplicate verification or writes, progress without losing form input, completed states stop refreshing.

### U10. Improve session and empty/error states

- [ ] Share reactive session state across views. Treat a stored key as a credential candidate, not proof the server accepted it.
- [ ] A 401 should show an editable sign-in form and preserve the intended destination. Do not strand users behind a workspace shell or remove recoverable drafts without explanation.
- [ ] Include global sign-out and clear repository/private view data consistently; avoid mixing data across sessions.
- [ ] Distinguish no configured repositories, no tasks, no matching filter results, and failed loading. Provide a single appropriate next action for each.
- [ ] Translate API error codes into an explanation and recovery action; keep the raw code under technical details.

## P2: visual hierarchy, demo and accessibility

- [ ] Keep the existing restrained green/neutral palette. Use spacing, grouping and hierarchy before adding decorative effects.
- [ ] Reduce repeated long introductions and Formerly Jules Supervisor branding. Place migration context in documentation/about.
- [ ] At the inspected desktop width the homepage's four workflow cards wrapped as three plus one. Use a balanced two-column layout at that width, then a single column on narrow screens.
- [ ] Make the demo explain the failed check before showing raw timestamps/digests. Keep technical logs/timeline collapsed by default with clear Show details controls.
- [ ] Correct demo chronology: event timestamps currently extend beyond the summary completedAt. Populate coherent synthetic evidence and replace Runner result: unknown with a supported, accurate result.
- [ ] Prefer user-facing labels: Agent instead of Runner where possible; Checking changes instead of Verifying; Ready for review instead of review_ready; Target branch instead of Allowed base branch. Preserve technical names in details.
- [ ] Keep status text/icons in addition to color; distinguish successful completion/merged from warning states.
- [ ] On narrow screens, prioritize outcome and next action before metadata; stack forms; avoid horizontal scrolling except explicitly scrollable code/diffs.
- [ ] Preserve focus outlines/skip link. Test keyboard navigation, errors with aria-describedby, focus after route changes, accessible expanders and restrained live announcements. Use semantic time elements with understandable local/absolute dates.
- [ ] Make setup docs accessible through actual links/help content rather than displaying filesystem paths as the only way to obtain instructions.
- [ ] Review privacy copy: the homepage's code/history staying on your infrastructure must not imply that configured model providers receive no code/task context.

## Implementation order and validation

1. U1-U6: close correctness/review/recovery gaps with meaningful regressions. This is the priority for a credible M5 review flow.
2. U7-U10: simplify navigation, setup, task entry and state-driven actions. Reuse existing routes/components where practical.
3. P2 visual refinements and responsive/accessibility testing.

Do not add tests merely to assert CSS or repeat implementation strings. Test the user-visible failures above and request identity/body where correctness depends on them. Any new API for diff/approval metadata needs repository authorization and disclosure-boundary tests.

Run type-check, component tests, build, and Playwright desktop/mobile scenarios after changes. Run relevant backend regressions and full `npm run test:all` for API/state changes; run `npm run test:mysql` if persistence/claims change. Existing safety rules must continue passing. Review screenshots at desktop and 390px/320px mobile widths, keyboard operation, loading/empty/error states, and long filenames/diffs before completion.

Definition of done: a new operator can identify setup blockers, create a scoped task, find its progress, understand a failure, inspect the exact change, approve it and deliberately publish a draft without relying on raw error codes or guessing the next screen. No approval/publication gate is bypassed to make the UI appear simpler.
