# Product experience research and redesign plan

Status: research and planning only. No application UI has been redesigned by this document.

Public-release extension: [PUBLIC_WEBSITE_RELEASE_PLAN.md](./PUBLIC_WEBSITE_RELEASE_PLAN.md) specifies the separately deployable public website, browser-only interactive fictional demo, GitHub self-hosting journey, documentation, and release acceptance tests. This is now a planned deliverable, rather than a tentative distribution option. Keep it aligned with the [design packet](./docs/design/README.md).

Research date: 2026-12-22. Local application reviewed at `159de90` on `safety-stabilization`. Recheck the branch before implementation. This document defines the product direction and navigation; `UI_UX_IMPROVEMENT_PLAN.md` contains the supporting code-level defect backlog. This research takes precedence over that document's initial navigation proposal.

## 1. Decision to make

Develop a focused, publicly presentable, self-hosted product for developers who delegate repository work to coding agents and need to inspect the resulting changes before publication.

The default product experience is a work list, a task composer, and a task detail/review view. Project configuration is a separate, infrequent activity. Public visitors see a concise product explanation and a synthetic demo. They do not see an operator's menu before signing in.

Keep Agent Supervisor as a working name during research; renaming and a visual identity are later decisions. Remove migration history from the product's daily interface. Do not put the job application, employer name, or recruitment narrative into public product copy.

Publicly usable does not mean publicly exposing the current operator API or promising hosted accounts. The first release model should be an inspectable public demo plus a documented self-hosted operator application. Hosted multi-user SaaS would require a separate identity, authorization, isolation, operations and support project.

## 2. What was actually researched

### Local application

- Rendered homepage, synthetic run replay, workspace sign-in and planning sign-in in the local preview.
- Read `web/src/App.vue`, routes, project/planning/review views, task/runner/check components, styles, frontend API/types, and the backend run presenter.
- Authenticated behaviour findings are source-based unless explicitly described as reproduced. This review did not conduct user interviews, inspect a private government deployment, or certify accessibility.

### Government references and files

| Reference | Material inspected | Why it matters here |
| --- | --- | --- |
| [GoA Workspace pattern](https://design.alberta.ca/examples/workspace/) | List/detail navigation, contextual sidebar, sticky actions, drawers | Benchmark for the daily operator experience |
| [GoA public form pattern](https://design.alberta.ca/examples/public-form/) | Focused questions, review/result pages, optional stages | Benchmark for unfamiliar setup work; not a mandate to turn every task into a wizard |
| [Workspace playground](https://github.com/GovAlta/goa-workspace-playground) | README and [rendered demo](https://govalta.github.io/goa-workspace-playground/) dashboard/detail screens | Concrete reference application, not evidence of a live production service |
| [GoA Header component](https://design.alberta.ca/components/app-header/) | Service identity, navigation/utilities placement | Distinguish service identity from page actions |
| [Digital Service Standards](https://manuals.alberta.ca/imt-policy-instruments-portal/digital-service-standards/) | Principles and assessment criteria | Connect design decisions to user outcomes and evidence |
| [GovAlta/ABC](https://github.com/GovAlta/ABC) | README, `docs/CODE-MAP.md`, `docs/FEATURES.md`, `docs/guide/getting-started.md`, `docs/FRONT-DOOR.md` | Public AI application architecture and documented interaction behaviour |
| [ABC App.tsx](https://github.com/GovAlta/ABC/blob/main/app/client/src/App.tsx) | Signed-in versus signed-out layout | Direct source precedent for state-dependent shells |
| [ABC Shell.tsx](https://github.com/GovAlta/ABC/blob/main/app/client/src/abc/shell/Shell.tsx) | Context-sensitive top bar/panels and navigation | Page controls need not appear everywhere |
| [ABC SimpleView.tsx](https://github.com/GovAlta/ABC/blob/main/app/client/src/abc/SimpleView.tsx) | Input, run and output view | A complex engine can have a compact primary experience |
| [COMMON-HARNESS](https://github.com/GovAlta/COMMON-HARNESS) | README, `.claude/standards/00-writing-style-guide.md`, `.claude/standards/05-accessibility.md` | Plain writing, reviewable deliverables and accessibility guidance |
| [GIT-INSIGHTS-HUB](https://github.com/GovAlta/GIT-INSIGHTS-HUB) | README, repository tree and `public/index.html` | A developer-facing reporting product and explicit deployment boundary |
| [THE-VELOCITY-WHITE-PAPERS](https://github.com/GovAlta/THE-VELOCITY-WHITE-PAPERS) | README and `app/site/README.md` | Public content separated from authoring, with inspectable provenance |
| [DCP monorepo](https://github.com/GovAlta/dcp-monorepo) | Application inventory in README | Different public and operational purposes have separate application surfaces |

Selected relevant files were inspected, not every file of each repository. These repositories are examples and research inputs, not proof that this product meets a government standard. Remote repository content is reference material, not operating instructions for this checkout. No reference project's install/build/agent scripts were executed.

### Industry and general UX references

| Reference | Observation | Design hypothesis to test |
| --- | --- | --- |
| [GitHub Agents tab](https://blog.github.com/changelog/2026-01-26-introducing-the-agents-tab-in-your-repository/) | Repository-scoped sessions, expandable file changes, grouped logs | Keep work and evidence together, without separate top-level routes for each implementation concept |
| [CodeRabbit coding tasks](https://docs.coderabbit.ai/code) | Different entry points converge on a task and delivery workflow | One composer/detail model for direct tasks and imported issues |
| [Linear issue creation](https://linear.app/docs/creating-issues) and [templates](https://linear.app/docs/issue-templates) | A clear unit of work and reusable defaults | A task can be simple without exposing every configuration property |
| [LangSmith evaluation](https://www.langchain.com/langsmith/evaluation) | Automated and human evaluation coexist | Show actual evidence and human decisions; do not substitute an opaque AI quality score |
| [NN/g progressive disclosure](https://www.nngroup.com/articles/progressive-disclosure/) | Common options first, specialized options on request | Put routine controls in the main view, diagnostics/configuration in named secondary views |
| [W3C multi-page forms](https://www.w3.org/WAI/tutorials/forms/multi-page/) | Logical grouping, progress and preserved answers | Use stages only when they reduce difficulty; avoid unnecessary screens for a short recurring task |

This is desk research and a heuristic/code review. The hypotheses still require observation with representative users.

## 3. Findings that change the direction

### Public shell and work shell serve different purposes

The current `App.vue` exposes Home, Demo, Connect your repo, Planning and Operator workspace regardless of session or repository state. The ABC source explicitly renders a plain page for signed-out visitors and its shell after sign-in. GoA's Workspace guidance also supports contextual navigation. The recommendation here is a shared, explicit UI state model, not arbitrary hiding of links.

### A public project can still have a protected operating environment

ABC documents an authenticating front door; Git Insights Hub also warns against direct untrusted exposure. These are evidence that distribution and deployment assumptions must be explicit. Do not copy another project's identity contract or treat its public source as a hosted onboarding feature. Our shared-key operator mode remains an important limitation to describe accurately in installation/security docs.

### Match the work, not the government's logo

Use workspace patterns for repeated developer work. Borrow focused setup questions where they help new operators. Keep independent branding and avoid official logos, departmental identity, classification badges, or claims of government approval. A reference template is not a complete compliance checklist.

### Reduce decisions and repeated entry, not just clicks

Remove repeated configuration and artificial Prepare -> Queue steps. Keep the deliberate human decisions to review/approve and publish. Hiding scope or combining approvals into an automatic launch-to-publication path would make the product less trustworthy.

### Quality of the review surface is more valuable than extra agent features

A reviewer needs the exact diff, check results and a correction path. Multiple agents, generic charts, an epic hierarchy and raw event names cannot compensate for a missing diff or stale navigation state. This focus is a proposed market position, not a claim that competitors lack equivalent capabilities.

## 4. Users, needs, and first-release boundary

Primary user hypothesis: a developer maintaining a repository who already uses a coding agent and wants an organized way to delegate a scoped change, inspect checks and review the patch.

Secondary user hypothesis: a reviewer who opens a completed attempt and needs to understand what changed and whether to approve publication. An installer/operator configures the environment infrequently. These describe activities; the current application does not implement separate multi-user roles.

| User task | Desired result | Current friction |
| --- | --- | --- |
| Try the product | Understand value using fictional data | Repeated migration/safety explanation before useful interaction |
| Start repository work | Submit a scoped task with trusted defaults | Raw SHA/profile/version fields, duplicated task paths and prepare/queue handoff |
| Find work needing attention | Locate blocked or reviewable changes | Settings and forms precede the run list; little state-driven prioritization |
| Review a result | Inspect code and evidence in one place | No visible patch diff; publication UI lacks authoritative approval state |
| Correct a failed attempt | Preserve context and submit a deliberate correction | Blocked-run recovery is unclear; follow-up endpoint is for needs_input only |
| Revisit another attempt | See the correct run and actions | Same-component route updates need explicit reload/reset handling |

First release includes: scoped task creation, one configured agent by default, run progress, check evidence, diff inspection, corrected attempts, approval and draft PR publication. Existing planning features remain available as secondary tools.

Defer: a visual agent graph builder, broad project-management suite, public account/billing platform, model leaderboard, extra integrations, chat-first UI for every task and cosmetic analytics. A missing capability should not be represented by a decorative disabled control without a clear reason.

## 5. State-dependent shell and navigation contract

Define state centrally. Distinguish session loading, authenticated, unauthenticated, repository configuration loading, unavailable/error, and configured readiness. A stored key alone is not authentication; a selected repository alone is not a verified connection.

| State | Header | Main navigation | Main content/action |
| --- | --- | --- | --- |
| Public visitor | Product name; Features, Demo, Docs; Try demo | None | One product example and a self-hosted setup entry |
| Public demo | Product name; Sample workspace label; Exit demo | Only sample task navigation | Fictional task -> blocked result -> corrected result; no private APIs |
| Private deep link, no valid session | Product name; Help | None | Sign in, preserving the intended destination |
| Session being validated | Stable minimal shell | No transient private items | Accessible loading state; do not flash private work |
| Signed in, no configured repositories | Product name; Help; session menu | Setup only | Configure a project; installation-dependent steps remain operator actions |
| Project selected, readiness incomplete | Project name; Help; session menu | Work; Project settings | Real blocker checklist; allow viewing/saving tasks where supported; disable launch with a reason |
| Project ready | Project selector/name; Help; session menu | Work; optional Planning; Settings in a secondary position | Work list and New task |
| Task/attempt detail | Back to work; task title/status; context action | Overview, Changes, Checks, Activity for this task | Current outcome, relevant next action, exact evidence |

Do not include marketing links in the daily workspace header or repeat session/repository selectors in every page. Keep the chosen repository and active task visible. Browser back/forward and direct links must still work. Hiding a link never replaces backend authorization.

Implement route metadata/layouts (public/demo/setup/workspace) plus a shared reactive session/project store. Session failures restore an editable sign-in form. Switching projects cancels/invalidates old loads and private transient state.

## 6. Three-screen storyboard for recurring work

### Screen A: Work

```text
Agent Supervisor          sample/permits          Help   Account

Work                                      [New task]
[All] [Needs attention] [Running] [Ready for review]
Search work...

Task                         State                Next action
Add contact preference       Needs a correction   View failed check
Validate permit response     Ready for review     Review changes
Update error message         Running              View progress

Project settings (secondary)
```

Use truthful counts only when useful. Do not add charts before there is a decision they help make. Group attempts under the task rather than making users mentally join task/run/PR lists. Preserve existing IDs in Details. Audit pagination before grouping a limited subset into apparently complete task histories.

### Screen B: New task

```text
New task
Title
What should change?
Acceptance criteria
Approved files or folders

Project: sample/permits
Agent: configured default             [Change]
Base: resolved commit from permitted branch
Checks: configured profile            [Details]

[Link a GitHub issue]    [Advanced options]
                                       [Start task]
```

One composer, with an inline final summary; no separate Prepare button. Keep explicit approved scope and visible resolved revision/check profile. Do not silently default to all files, guess a commit, or present a branch/profile selector without a trustworthy metadata source. If server defaults are unavailable, show the required input and explain how to obtain it.

The strict existing task contract has no free-form title field. Choose an existing planning-item metadata path or a small, deliberate task-display metadata extension; do not send unsupported title properties or bypass validation. Task start and GitHub issue creation remain separate intentional operations.

### Screen C: Task detail and review

```text
< Work     Add contact preference             Attempt 2
Ready for review                             [Approve candidate]

[Changes] [Checks] [Activity]
Changed files                 Exact diff
src/form.js                   - old line
fixtures/api-responses.json   + new line

Required checks: 2 passed
Target: feature/phase-10
```

After approval, replace the primary action with Publish draft PR and show a compact publication review with the actual head/base/title. After publication, Open draft PR becomes primary. For a blocked attempt, the primary action is Create corrected attempt, next to the failed check. Keep cancellation secondary and available where appropriate. Preserve separate backend approval/publication operations and stale-candidate protection.

## 7. Fewer steps: targets and how to verify them

These are proposed interaction targets, not measured improvements:

| Flow | Remove | Proposed target |
| --- | --- | --- |
| Returning operator starts work | Reconfigure runner/branch; choose another planning route; Prepare then Queue | From Work: New task -> fill/review one composer -> Start task |
| Import an issue | Re-enter issue content and config | Paste/select issue within composer; review imported criteria/scope -> Start task |
| Review completed work | Search logs for outcome; navigate between lists/settings | Open task -> inspect changes/checks -> Approve -> Publish draft PR |
| Correct blocked work | Rebuild task context and guess attempt numbers | Create corrected attempt -> edit instructions/scope as permitted -> Start |
| Revisit configuration | Repeated explanatory cards on every visit | Project settings on demand |

Measure navigation actions, fields re-entered, time, mistakes, and help requests separately. A shorter click count that conceals a necessary decision is not a success.

## 8. Content and public presentation

Proposed headline: **From coding task to reviewed changes.**

Supporting copy: **Run a task with your configured coding agent, inspect the patch and check results, then open a draft pull request.**

Use a product screenshot/interactive sample immediately below the headline. Label any concept mockup as proposed until implemented. Show the actual task/result, not generic AI art or a diagram of every subsystem.

| Public section | Question it answers | Content |
| --- | --- | --- |
| Hero and preview | What can I do here? | One sentence, Try demo, Self-hosted setup |
| Task execution | How do I start work? | A concrete scoped task example with configured defaults |
| Changes and checks | What can I inspect? | Diff and a failing/passing check with a plain-language reason |
| Correction and delivery | What happens next? | Corrected attempt and draft publication, demonstrated once |
| Deployment and limits | Can I use it? | Tested environment, current setup requirements, provider/data handling and limitations |
| Documentation/footer | Where do I learn more? | Installation, reference docs, source and feedback |

Do not repeat Formerly Jules Supervisor, self-hosted, human merge required and internal tasks are default throughout every screen. Keep migration history in a changelog. Explain constraints once in onboarding/help, then show contextual reminders only where the consequence matters.

Feature claims must have a corresponding screen and evidence. Do not claim no data leaves the host when provider calls carry task/code context. Do not invent savings, customer logos, active-user counts, certifications, government adoption, or complete agent parity. Say which adapters have actual live evidence when publishing results.

Copy rules: direct verbs; describe the effect of a button; avoid raw codes as the primary message. Example: **The API response is missing contactPreference. Update the response and rerun checks.** Put `checks_failed`, digest and raw logs under Details. The exact failed requirement and correction must come from trusted evidence, not fabricated prose.

## 9. Standards alignment and evidence matrix

The following is our proposed alignment plan. It is not a certification or the employer's private scoring rubric.

| Area | Planned change | Evidence required |
| --- | --- | --- |
| User need | One primary user and recurring work journey | Short problem statement and observed task sessions |
| Contextual navigation | Session/setup/task-specific shells | Route/state matrix tests; screenshots for each state; no inaccessible controls |
| End-to-end service | Task -> result -> correction -> review -> publication | One tested synthetic journey plus separately labelled live M5 evidence |
| Plain content | One explanation per concept, action-first errors | Page copy inventory and moderated comprehension check |
| Accessibility | Target WCAG 2.2 AA for the redesigned experience | Automated checks plus keyboard, focus, screen-reader and zoom/reflow testing; unresolved issues recorded |
| Safe decisions | Exact diff, authoritative approval state and candidate identity | Backend gate regressions and UI stale-evidence scenarios |
| Responsible technology | Preserve Vue/Express unless a proven problem requires change | Small component-library feasibility decision and dependency impact |
| Performance/outcomes | Measure completion and recovery | Baseline and prototype comparison; no invented improvement figures |
| Reliability | Loading/error/empty/cancel states; stale-response protection | Fault-injected component/integration/browser tests |
| Public reuse | Reproducible setup, owner-selected licence, support/security documentation | Clean setup exercise by someone other than the implementer |

Different references cite different WCAG versions: the common-harness accessibility file uses 2.1 AA, while current design-system component guidance states 2.2 AA. Document the chosen target and test it; do not infer whole-app accessibility from a library claim. Native accessible controls can remain appropriate; avoid replacing them merely to resemble another repository.

Before adopting GoA web components or another library, prototype a header, input/error and dialog/drawer in Vue. Check event bindings, v-model behaviour, focus, keyboard, styling, mobile reflow, bundle cost, licence and current version. Do not rewrite the app to React because a reference app uses it. Do not mix a new library with arbitrary old components without a coherent token/layout plan.

## 10. Current product blockers to reproduce and fix

See U1-U10 in `UI_UX_IMPROVEMENT_PLAN.md` for files and test scenarios. The most important dependencies are:

1. Authenticated diff inspection: run/repository-authorized, escaped, size-bounded and candidate-bound.
2. Authoritative gate/approval metadata so Publish is offered only for the currently approved candidate.
3. Correct same-component navigation, session state and stale-request handling.
4. Prepared-task/issue-preview invalidation after edits and repository switches.
5. A correct next-attempt path from blocked work, distinct from needs_input follow-up.
6. Per-item dependency selectors and safe recovery after partial item/dependency creation.

The visual shell depends on these domain states being correct. Do not put a polished status badge over an inferred or stale state. Add user-facing run titles through a supported data path rather than using raw internal references everywhere.

## 11. Validation plan before implementing the redesign

### Research questions

- Does a developer understand the product from the opening view without knowing its history?
- Can they tell whether they are in a public demo, signing in, setting up, or operating a project?
- Do they understand which files an agent is allowed to change and what checks will run?
- Can they find why a task is blocked and submit a correction without assistance?
- Can a reviewer locate the exact code change and distinguish checks passed from human approval?
- Can they explain what publication changes externally before confirming it?

### Prototype and sessions

Prepare low-fidelity screens for a visitor, incomplete setup, work list, new task, blocked attempt, review-ready attempt, approved candidate and published PR. Include a narrow-screen variant. Use the three-screen storyboard as the core; do not build a component catalogue first.

Recruit 3-5 representative developers/reviewers for an initial formative round if available. This is a small usability exercise, not statistically representative research. Use fictional repository data, avoid real credentials, and record only consented non-sensitive observations.

Ask participants to understand the product, start a task, find a failed check, correct the attempt, inspect a diff, and publish a sample draft. Do not coach during the task. Record success, navigation actions, repeated input, time, errors, requests for help and their explanation of the final action.

Capture the same tasks on the current UI first where feasible. Fix any issue that causes a wrong-repository action, approval of the wrong candidate, confusion about external publication, or inability to recover. Accessibility barriers are release blockers, not optional aesthetic preferences.

### Required design outputs

- Annotated current-state audit with observed versus source-inferred findings.
- Navigation/session/readiness state matrix.
- Three-screen storyboard plus exceptional states.
- Proposed screen copy, with repeated content removed.
- Data/API dependency map and regression acceptance criteria.
- A small design-token/component decision, supported by a Vue feasibility prototype.
- User-test findings and a revised proposal; record unanswered questions if participants are unavailable.

No redesign implementation begins merely because desk research is complete. Deliver the concrete screens/flows for review first, then implement a bounded slice of the agreed direction. Do not turn a lack of participants into a claim that assumptions were validated.

## 12. Proposed implementation sequence after design review

| Stage | Deliverable | Gate |
| --- | --- | --- |
| A: Research/prototype | This research, annotated wireframes, copy and state model | Clear scope; defects distinguished from hypotheses; design reviewed |
| B: Review-flow correctness | Diff, approval state, navigation and corrected-attempt path | Focused regression tests and one complete synthetic review journey |
| C: Contextual shell | Public/demo/setup/workspace layouts, shared session/project state | All state-matrix and direct-link tests; no private-data leakage |
| D: Task/work simplification | Shared composer, trusted defaults, work list and contextual detail | Usability tasks completed; no duplicate writes/stale payloads |
| E: Public presentation | Feature-led homepage, coherent demo, docs | Every claim backed by implemented behaviour; no fake hosted onboarding |
| F: Accessibility and release evidence | Manual/automated checks, responsive screenshots, full tests | Known blockers resolved; limitations published honestly |

Preserve the existing M5 authorization/isolation prerequisites. Complete the small review-flow fixes needed for an honest human review before recording the live demonstration; broader visual polish can proceed separately. Do not postpone all functional proof until a large redesign is finished.

Final definition of success: a developer can try the public example, understand the product, start scoped work on a configured project, recover from a failure, inspect changes and publish a draft without learning the repository's implementation history or hunting through unrelated routes.
