# Copy inventory

Status: implemented Stage B copy baseline (see [`implementation-evidence.md`](./implementation-evidence.md)); **not user-tested**. Linked acceptance criteria: [`AC-14`, `AC-15`, `AC-17`, `AC-19`](./acceptance-criteria.md).

## 1. Public presentation copy

| Area | Proposed copy | Notes |
| --- | --- | --- |
| Product name | `Agent Supervisor` | Working name; rename deferred. No `Formerly Jules Supervisor` in header/footer/homepage. Migration history belongs in changelog/docs. |
| Public nav | `How it works`, `Demo`, `Docs`, `Self-host on GitHub` | Public static site only. No operator workspace, Planning, settings, account controls or portal-key form on the public site. |
| Hero headline | **From coding task to reviewed changes.** | Direct, no government identity or job-application narrative. |
| Hero supporting line | **Run a task with your configured coding agent, inspect the patch and check results, then open a draft pull request.** | Describe the actual workflow; do not promise autonomous merge or hosted accounts. |
| Primary CTA | `Try interactive demo` | Secondary: `Self-host on GitHub` (links to the published GitHub self-hosting quickstart anchor once available). |
| Demo CTA/label | `Interactive demo · fictional data · no live execution` / `Exit demo` / `Self-host on GitHub` | Always state fictional data, local-only simulation and no live execution. No fake external PR links. |
| Demo step labels | `Failed check`, `Corrected review`, `Simulated approval`, `Simulated draft PR`, `Candidate changed` | Local reset/step navigation; simulated approval/publication affect only browser demo state. |
| Feature — Tasks | Surface heading: `Describe the change` | Body concept: one scoped task with acceptance criteria and approved files. |
| Feature — Changes and checks | Surface heading: `Inspect the exact change and checks` | Body concept: see the diff and independent check evidence, with failed requirements explained in plain language. |
| Feature — Review and draft delivery | Surface heading: `Approve and publish a draft PR` | Body concept: human approval then one draft pull request; merging stays manual. |
| Deployment and limits | `Run it on your own infrastructure.` | Explain self-hosted setup once; public site/demo is separate from the private operator instance. Do not claim “no code leaves your host” or “no data leaves the host” because configured provider calls carry task/code context. |
| Privacy copy | `Task prompts and the files your agent reads may be sent to the model provider you configure. Review provider data-handling terms before using private information.` | Must not contradict trust-boundary documentation. |
| Footer | `Agent Supervisor · Docs · Self-host on GitHub · Public site · browser-only demo` | No repeated safety/migration slogans and no operator sign-in link on the public site. |
| Changelog / migration | `Previously named Jules Supervisor` (documentation/changelog only) | Preserve migration context off the recurring product screen. |

## 2. Navigation and shell labels

| State | Header/nav copy |
| --- | --- |
| Public | `Agent Supervisor` · `How it works` · `Demo` · `Docs` · `Self-host on GitHub` |
| Demo | `Agent Supervisor` · `Interactive demo · fictional data` · `Self-host on GitHub` · `Exit demo`; ribbon `Interactive demo · fictional data · no live execution` |
| Sign-in | `Agent Supervisor` · `Help`; form title `Sign in to continue` |
| Signed in, no repository | `Agent Supervisor` · `Help` · account menu; screen title `Connect your first project` |
| Setup incomplete | Project selector (`sample/permits`) · `Help` · account menu; nav `Work (finish setup)`, `Project settings` |
| Project ready | Project selector (`sample/permits`) · `Help` · account menu; nav `Work`, `Planning` (secondary), `Project settings` (secondary) |
| Task detail | `Back to Work`; task title; `Attempt 2`; status; tabs `Overview`, `Changes`, `Checks`, `Activity` |

## 3. Work screen copy

| Element | Proposed copy |
| --- | --- |
| Page title | `Work` |
| Primary action | `New task` |
| Filters | `All`, `Needs attention`, `Running`, `Ready for review` |
| Search placeholder | `Search work…` |
| Table/list labels | `Task`, `State`, `Next action` |
| Task row actions | `View failed check`, `Review changes`, `View progress`, `Answer question`, `View delivery` |
| Secondary links | `Planning`, `Project settings` |
| Loaded task count | `Showing 5 most recent tasks` / `Showing 2 of 5 tasks` (no internal pagination commentary in product copy) |
| Empty workspace | Title `No tasks yet`; text `Describe a scoped change and start your first task.`; action `New task` |
| Empty filter/search | Title `No tasks match these filters`; text `Try a different filter or clear your search.`; action `Clear filters` |
| Loading | `Loading work…` (accessible status; skeleton has no fake counts) |
| Load error | `We couldn’t load your work.` / `Your tasks are unchanged. Check the connection and try again.` / action `Try again`; technical code in Details |

## 4. New task copy

| Element | Proposed copy |
| --- | --- |
| Title | `New task` |
| Field labels | `Title`; `What should change?`; `Acceptance criteria`; `Approved files or folders` |
| Field hints | Title `A short, readable name for this task.`; change `Plain description of the desired change.`; criteria `One clear, testable requirement per line.`; files `Comma-separated paths or folders. Changes outside this scope are blocked.` |
| Defaults panel (shown once) | `Project: sample/permits`; `Agent: Claude Code 2.1.295 (project default)`; `Base: feature/phase-10 @ 9f3c2a1`; `Checks: node-api@1` |
| Advanced/default changes | `Advanced options`; note `These values come from the project configuration. Change defaults in Project settings.` |
| Optional issue action | `Link a GitHub issue` (separate deliberate action); `Changing task details requires a fresh issue preview.`; creating a new issue requires preview + confirmation |
| Submission status (compact, no repeat of field values) | Empty/incomplete: heading `Complete required fields`, detail `0 of 4 required fields complete.`; after validation errors: `Complete the highlighted fields`; valid: `Ready to submit` with note `Scope and defaults are shown once above. Review them before starting.`; submitting: `Starting task…`. Button: `Start task` / `Starting task…`. No separate `Prepare`/`Queue` steps and no large repeated summary. |
| Validation examples | `Enter a task title.`; `Describe what should change.`; `Add at least one acceptance criterion.`; `List at least one approved file or folder.` |
| Backend conflict example | `Claude Code isn’t ready: the configured version is not available.` / `Choose an enabled agent in Project settings or fix readiness before starting.` Raw code under Details. |

## 5. Task detail copy and status labels

| Status/code | Primary user label | Supporting copy / action |
| --- | --- | --- |
| `queued` | `Queued` | `Waiting for an available agent worker.` Action `View progress`. |
| `running` | `Agent working` | `The agent is editing the approved scope.` Actions `View progress`, `Cancel`. |
| `verifying` | `Checking changes` | `Independent checks are running against the current candidate.` Do not offer a conflicting manual run while worker verification owns the lease. |
| `needs_input` | `Needs your answer` | Show the runner question; action `Answer question`; answer field + `Send answer` (uses follow-up path). |
| `blocked` | `Needs a correction` | Explain concrete failed requirement: `The API response is missing contactPreference. Update the response fixture and rerun checks.` Action `Create corrected attempt`. |
| `interrupted` | `Worker stopped — confirm before retry` | `The previous worker stopped reporting. Confirm it has stopped before retrying so two workers don’t edit the same task.` Actions `Requeue after reconciliation`, `Close as failed`, `Close as cancelled`. |
| `failed` | `Attempt failed` | Show plain-language reason and whether a new attempt is allowed; no automatic retry. |
| `cancelled` | `Cancelled` | Show reason and history; no mutation actions. |
| `review_ready` (no approval) | `Ready for review` | `Checks passed against the current candidate. A human reviewer must approve this exact change before publication.` Primary `Approve candidate`; secondary `Review changes`. |
| Approved | `Approved for draft publication` | `Reviewer <actor> approved this exact candidate. Publishing creates one draft PR; it does not merge.` Primary `Publish draft PR`. |
| Published | `Draft PR opened` | `Draft PR #<n> targets <baseBranch>. Merging remains a manual repository action.` Primary `Open draft PR`. |
| Checks passed | `Checks passed` | Separate from `Human approval`; avoid using one badge for both. |
| Checks failed | `Check failed` | Show failing check key/requirement next to next action; logs in Details. |
| Checking | `Checking changes` | Prefer over `Verifying`; preserve code in technical details. |
| Target branch | `Target branch` | Prefer over `Allowed base branch`; preserve policy name in settings/docs. |
| Agent | `Agent` | Prefer over `Runner` in daily labels; preserve runner/version metadata in Details. |

## 6. Review, approval and publication copy

| Element | Proposed copy |
| --- | --- |
| Tabs | `Overview`, `Changes`, `Checks`, `Activity` |
| Overview section | `Outcome`, `Next action`, `Candidate`, `Approved scope`, `Review decision` |
| Diff heading/file navigation | Heading is the selected file path. `Changed files`; helper `Select one file to inspect its diff.`; button `Download full patch`; binary tag `Binary`; binary state `Binary file — preview not available`. |
| Truncated preview/full patch | Notice `Preview truncated for <file>.` / `Showing the full patch for <file>.` with character counts and `Inspect or download the full patch before approving.`; controls `Show full patch` / `Show truncated preview` and `Download full patch`. File selection changes the diff content to that file only, not just the heading. |
| Checks heading | `Required checks`; bound notice `Evidence bound to candidate <digest>.`; stale notice `This evidence was produced for a different candidate and can’t be approved.` |
| Approval prompt | `Approve this exact candidate?` / `Reviewer name` / `Approval is recorded with the current candidate digest.` / `Confirm approval` / `Cancel` |
| Stale candidate error | `This candidate changed while you were reviewing it.` / `The previous approval no longer applies. Review the latest changes and approve again.` / action `Reload candidate`; code `REVIEW_APPROVAL_STALE` under Details. |
| Publication review | Heading `Publish draft PR`; `Head branch` (generated `agent-supervisor/run-<id>`, editable); `Target branch` (select from configured allowed branches only); `PR title`; `PR body (optional)`; note `Creates one draft PR. Does not merge.` |
| Publication action | `Publish draft PR` → `Publishing…` |
| Duplicate publication error | `A draft PR already exists for this candidate.` / `Open the existing draft instead of publishing another one.`; code `PUBLICATION_ALREADY_EXISTS` under Details. |
| Published success | `Draft PR #<n> opened against <target>.` / `Open draft PR` / `Merging remains manual.` |
| Blocked correction panel | `Create corrected attempt (attempt 2)`; `Uses the same task and base revision. The blocked attempt stays in history.`; label `Corrected instructions`; helper `This records this blocked run as the parent of the new attempt.`; action `Start corrected attempt`; `Cancel` |
| Needs-input panel | `Answer the agent’s question`; label `Your answer`; action `Send answer`; helper `Records a new follow-up attempt with the question context.` |

## 7. Setup and settings copy

| Area | Proposed copy |
| --- | --- |
| Setup screen title | `Finish setting up sample/permits` / `Connect your first project` |
| Checklist labels | `Repository connection`, `Default agent`, `Checks`, `Publishing target` |
| Status labels | `Verified`, `Configured, not yet verified`, `Ready — Claude Code 2.1.295`, `Configured — node-api@1`, `Not configured` |
| Next action | `Verify repository connection`; after verification `Open Project settings` / `Configure an allowed publishing target` |
| Work limited note | `Work is limited until setup is complete: <specific blocker>.` |
| Settings labels | `Project settings`, `Connection`, `Default agent`, `Checks`, `Publishing target`, `Diagnostics (technical)` |
| Settings guidance | `Only allowed non-protected branches can receive draft PRs. main, master and develop are blocked.` |
| Secret handling | Do not show provider keys or GitHub tokens in these forms. Use `Configured on the server` / `Not configured` status text and link to setup docs. |

## 8. Plain-language error mapping

Raw error codes stay available under a `Details` disclosure; they are not the primary message. Public/demo routes never fetch these errors.

| Code/condition | Primary message | Recovery action |
| --- | --- | --- |
| `INVALID_PORTAL_KEY` / HTTP 401 | `That portal secret wasn’t accepted. Check the value provided by your administrator and try again.` | Editable sign-in form; preserve destination; focus input |
| `FORBIDDEN` / `REPOSITORY_NOT_AUTHORIZED` | `This project isn’t available for the current session.` | Return to Work/select an authorized project; do not reveal whether another project exists |
| Missing repository configuration | `No project is configured for this workspace yet.` | Open setup steps |
| Readiness incomplete | `This project isn’t ready: <next blocker>.` | Go to Project settings / verification action |
| `RUNNER_NOT_READY` / `RUNNER_NOT_CONFIGURED` | `<Agent name> isn’t ready: <reason>.` | Choose enabled ready agent or fix readiness in Project settings; preserve form |
| `RUN_VERIFICATION_IN_PROGRESS` | `Checks are already running for this candidate.` | View checks; wait for worker/verifier result |
| `VERIFICATION_OWNERSHIP_LOST` / `RUN_CLAIM_LOST` | `This run’s worker lease changed. Refresh to see the current state before acting.` | Refresh; do not auto-retry write |
| `REVIEW_APPROVAL_REQUIRED` | `Approve this exact candidate before publishing.` | Focus `Approve candidate` |
| `REVIEW_APPROVAL_STALE` | `This candidate changed since it was approved. Review and approve the latest change again.` | Reload candidate/checks |
| `REVIEW_GATE_BLOCKED` | `Checks or verification evidence aren’t current for this candidate.` | View Checks; rerun verification if appropriate |
| `PUBLICATION_ALREADY_EXISTS` | `A draft PR already exists for this candidate.` | Open existing draft |
| `BASE_BRANCH_NOT_ALLOWED` | `That target branch isn’t allowed for draft publication.` | Select a configured allowed branch; open settings if none configured |
| `FOLLOW_UP_NOT_ALLOWED` | `A blocked attempt can’t use answer follow-up. Create a corrected attempt instead.` | Open corrected-attempt path; never retry follow-up endpoint |
| `HUMAN_RESPONSE_REQUIRED` | `Enter an answer before sending.` | Focus answer field |
| `DUPLICATE_RUN_LAUNCH` / active attempt | `This task already has an active attempt.` | Open the active attempt; preserve form |
| `RECONCILIATION_REQUIRED` | `Confirm the previous worker stopped before retrying.` | Open reconciliation panel |
| Network/5xx | `We couldn’t reach the server. Nothing was changed.` (only if no write was sent; otherwise `The request may not have completed. Refresh to check the current state.`) | Retry/refresh; never blindly repeat publication/approval writes |
| Validation | Specific field message from server or client (`Enter a task title`, `List at least one approved file`, etc.) | Preserve input; associate with field; focus field |
| Generic unknown | `Something went wrong. Your work is still here.` | Retry; technical code/details disclosure |

## 9. Copy removed or moved out of the daily workflow

- Internal design/backlog commentary is never product copy. Examples removed from the wireframe: `Backend metadata support is tracked in UD-01`, `Branch/profile selectors remain unavailable until the defaults API exists (UD-02)`, `pagination limit is visible honestly`, `(secondary)`, `Secondary tool`, `tracked in U4/U6`, `Prototype review: ...`, and `filters active`. These belong only in annotations, design docs, or issue references.
- Repeated `Formerly Jules Supervisor` branding in header/footer/homepage cards → changelog/docs only.
- Repeated `Self-hosted · Human merge required` / safety slogans in every screen → contextual one-time explanation in onboarding/help/public limits; keep concise reminder only where action consequence matters (publication says `Creates one draft PR. Does not merge.`).
- Long architecture/infrastructure explanations above useful interactions → docs/Help; homepage shows concrete example instead.
- Separate `Prepare task` then `Queue task` labels → one reviewed `Start task` submission.
- Large repeated composer summary of field values/defaults → one editable form, compact defaults shown once, compact completion/submit status; empty form never says `Ready to start`.
- Raw error codes, digests and event names as primary UI text → `Details` / technical panels; plain outcome and requirement first.
- Setup forms on the default task/run screen → Project settings, with a concise readiness checklist on first setup.
- Unlabeled synthetic demo as live product → persistent `Interactive demo · fictional data · no live execution` label, local step/reset controls and `Exit demo`.
- Public site operator/portal-key links → none; public site has `How it works`, `Demo`, `Docs`, `Self-host on GitHub`, and the private operator instance is separate.
