# State and navigation matrix

Status: implemented contract for Stage B, verified locally per [`implementation-evidence.md`](./implementation-evidence.md). Linked acceptance criteria: [`AC-01`–`AC-03`, `AC-05`, `AC-07`–`AC-10`, `AC-13`, `AC-16`, `AC-17`](./acceptance-criteria.md).

## 1. Core principle

Navigation is a function of explicit application state, not a single global menu. The app must distinguish:

1. **Public** — no private session or project data is requested or rendered.
2. **Access** — private deep link without a valid session; sign-in must preserve destination.
3. **Setup** — authenticated, but repository/readiness configuration is incomplete or being verified.
4. **Work** — selected project is ready enough to show work and allow actions (or show a specific limitation with reason).
5. **Task detail** — a task/attempt record with its own contextual tabs and next action.

A stored portal key is a credential candidate, not proof that the server accepted it. A selected repository is not proof that setup or readiness is complete.

## 2. Shell and route state matrix

| State | Header contents | Primary navigation | Main content | Primary action | Must not show / do | Acceptance |
| --- | --- | --- | --- | --- | --- | --- |
| Public visitor (static public artifact) | Product name; `How it works`, `Demo`, `Docs`; `Self-host on GitHub` | Public site sections only | Product explanation, concrete example, docs/self-hosting entry | `Try interactive demo` / `Self-host on GitHub` | Operator workspace/Planning/Settings nav, account controls, portal-key form, operator sign-in link, private API calls, real data, repeated migration slogans | AC-01, AC-15, AC-19, AC-21 |
| Public interactive demo (browser-only) | Product name; `Interactive demo · fictional data`; `Self-host on GitHub`; `Exit demo` | Demo steps only: Failed check, Corrected review, Simulated approval, Simulated draft PR, Candidate changed | Persistent `Interactive demo · fictional data · no live execution` label; fictional diff/checks/approval/publication simulation, local reset | `Exit demo` (public home/self-host guide); local step/reset controls | Operator API/private data, sign-in requirement, real credentials, fake external PR links, unlabeled live execution claims | AC-01, AC-15, AC-21 |
| Private operator deep link, no valid session | Product name; `Help` (private operator instance, not linked from public site) | None | Sign-in form with destination preservation and recoverable rejection; no private snippets before auth | `Sign in` | Workspace shell, repository selector, private run/task snippets before auth; no portal-key form/link on the public marketing site | AC-01, AC-03, AC-21 |
| Session validating | Minimal stable public shell | None | Accessible loading state (not private skeleton content) | Wait/retry on timeout | Flashing private controls or stale previous session data | AC-02, AC-03 |
| Signed in, no configured repositories | Product name; `Help`; session menu | `Setup` only | Focused setup explanation and blocker checklist | Next setup action (`Open setup guide` / `Configure project`) | Daily Work nav, provider/GitHub credential inputs in ordinary forms | AC-01, AC-04 |
| Project selected, readiness incomplete | Project selector/name; `Help`; session menu | `Work` (limited with reason), `Project settings` active | Real blocker checklist, next unresolved action, save allowed where supported | `Verify repository connection` / `Open Project settings` | Pretending launch is enabled without a reason; exposing secret values | AC-04 |
| Project ready | Project selector/name; `Help`; session menu | `Work` active; secondary `Planning`, `Project settings` | Attention-first Work list, filters/search, `New task` | `New task` or row next action | Configuration forms as the default page; private data from another repository after switch; internal design/backlog labels in product copy | AC-01, AC-04, AC-05, AC-10, AC-14 |
| Task/attempt detail | `Back to Work`; task title; attempt/status; contextual action | Tabs `Overview`, `Changes`, `Checks`, `Activity` | Outcome, per-file exact diff/full-patch access, authoritative checks/approval/publication and activity | Depends on state (table below) | Global top-level routes repeated for every concept; merge button; approval inferred from local state only; greeting heading with an entire patch instead of one selected file | AC-07–AC-09, AC-13, AC-14 |
| Project settings (secondary) | Project selector; `Back to Work`; `Help`; session menu | `Work`, `Project settings` active | Connection/readiness, default agent, check profile summary, allowed target branches, diagnostics | Save/verify action relevant to section | Provider/GitHub credentials in task forms; arbitrary branch/profile selectors without server metadata | AC-04, AC-14 |
| Planning (secondary) | Project selector; `Back to Work`; `Help`; session menu | `Work`, `Planning` secondary tool | Existing planning items/dependencies, compact and optional | Add item / start eligible run | Making epics/dependencies mandatory for a simple task launch | AC-12 |

## 3. Task/attempt state-driven actions

| Run/task state | User-facing label | Primary action | Secondary/context action | Forbidden / guard |
| --- | --- | --- | --- | --- |
| `queued` | Queued | View progress | Cancel (with reason) | No duplicate launch; no verify button |
| `running` | Agent working | View progress | Cancel; bounded background refresh | Do not request verification manually |
| `verifying` | Checking changes | View checks in progress | Cancel if allowed; refresh | Do not show a conflicting manual “Run checks” action when a worker/verifier owns the lease; explain background verification |
| `needs_input` | Needs your answer | Answer question | Cancel | Must use `POST /api/runs/:id/follow-up` with question context, not blocked correction |
| `blocked` | Needs a correction | Create corrected attempt | Inspect failed check/diff; details | Must not call follow-up (409); must use direct next attempt or planning-item path with `attempt + 1`, `parentRunId`, corrected instructions |
| `interrupted` | Worker stopped — confirm before retry | Reconcile (retry/fail/cancel) | Inspect last progress/activity | No automatic retry; explain old worker may still be stopping |
| `failed` | Attempt failed | View details / start deliberate new attempt if eligible | Cancel not applicable | No silent retry or automatic agent switch |
| `review_ready` | Ready for review | Approve candidate (opens explicit confirmation with reviewer name) | Inspect `Changes`, `Checks`, `Activity`; Cancel not primary | Do not offer Publish until active approval matches current candidate; never infer gate state |
| approved (gate passed + active approval) | Approved for draft publication | Publish draft PR | Review publication head/base/title; cancel/close panel | Publication must not merge; must show actual target; stale/changed candidate invalidates approval |
| published draft | Draft PR opened | Open draft PR | View publication evidence | Never show a merge action; duplicate publication must be rejected/reconciled |
| cancelled | Cancelled | Back to Work | View activity | No mutation actions |

## 4. New task composer state

Keep one compact editable form. Project defaults appear once in a small card; do not repeat field values/defaults in a large summary. Status copy only shows a valid completion state when required fields are complete.

| State | Behaviour | Must not do |
| --- | --- | --- |
| Empty/new | Heading `Complete required fields` with simple count; explain required fields; show compact project/agent/base/checks defaults once | Say `Ready to start` on an empty/invalid form, repeat field values in a summary, silently default to all files, guess commit, or invent branch/profile choices without trusted server metadata |
| Editing after preview/preset | Mark any previously prepared task/issue preview stale; keep user input and update only compact completion/submit status | Launch an old preview after edits or repository switch; duplicate field values in product copy |
| Validation errors | Inline error text associated with each field (`aria-describedby`), status `Complete the highlighted fields`, focus first invalid field | Clear form data; use raw API code as primary message |
| Submitting | Disable duplicate submit; show `Starting task…`; preserve values | Double POST or allow repository switch mid-submit without identity check |
| Backend conflict (e.g. runner not ready / duplicate launch) | Clear explanation and recovery action; keep fields; show raw code under `Details` | Retry automatically or choose another agent silently |
| Success | Confirm attempt queued with task/attempt context; navigate to task detail or Work | Suggest checks already passed before verification runs |

## 5. Session, repository and asynchronous update rules

1. **401/session expiry** (U10): replace private screens with an editable sign-in form, show why and where the user was going, preserve non-secret drafts only with explanation, and never strand the user in workspace chrome. After sign-in, return to the intended route (and only if authorized).
2. **Sign out** (U10): clear portal key/session state, selected repository, runs, prepared task/preview, approvals/publication data, and transient errors; do not leave previous private content rendered.
3. **Repository switch** (U3, U4, U10): cancel/abort in-flight list/run/detail requests; clear or reload prepared task, issue preview, filters/search, selected run, gate/approval/publication state. A delayed response for repository A must not render under repository B.
4. **Run/task route change** (U3): `watch` route identity, not only `onMounted`; reload or reset run-specific tabs, correction/answer text, approval/publication forms, messages and busy flags. Same-component navigation, follow-up/deep links and browser back/forward must work. Ignore/abort stale responses.
5. **Action identity binding** (U3, U4, U9): a response after a route/repository change or double click must not overwrite the new screen or perform a second write. Bind busy/result state to the initiating repository/run/form identity.
6. **Background refresh** (U9): only refresh active states (`queued`, `running`, `verifying`) while the view is current and visible; use one non-overlapping request chain, bounded interval, backoff on failure, pause on hidden/terminal state, and cleanup timers/listeners on route leave/sign-out. Manual refresh remains available and must not trigger verification.
7. **Approval/publication reload** (U2): reload gate + active approval from the server; local boolean success state is not authoritative. Changed candidate invalidates displayed approval and blocks publication until fresh verification/approval.
8. **Issue/task previews** (U4): treat prepared task/issue preview snapshots as immutable; any task-defining edit or repository change invalidates them and requires updated review. Issue publication requires explicit confirmation and its own preview.

## 6. Route and deep-link mapping (recommended; keep existing operator URLs, separate public artifact)

Public release artifacts follow `PUBLIC_WEBSITE_RELEASE_PLAN.md` and [`public-release-alignment.md`](./public-release-alignment.md):

| Public route (planned static build) | Shell/state | Notes |
| --- | --- | --- |
| `/` | Public static site | `How it works`, `Demo`, `Docs`, `Self-host on GitHub`; no secret/input form, operator link or private API |
| `/demo/` | Browser-only interactive demo | Local fictional state, persistent label, guided/free steps, reset, exit to self-host docs; never imports operator API/session |
| `/docs/` | Public getting-started/docs index | Links to GitHub quickstart/worker setup/operations/troubleshooting/limitations; no duplicate full docs system required |
| `/evidence/` | Conditional public evidence | Only linked when verified artifacts exist; otherwise no dead navigation destination and show precise validation status |
| Unknown public URL | Not found | Helpful explanation and links to Home, Demo, Docs |
| `/app/...` (private operator instance) | Private app | Separate artifact/deployment; never published with the public site; shares no portal-key/session/api bootstrap with the public entry |

Existing operator routes observed in `web/src/router.ts` are preserved for compatibility:

| Existing operator route | Proposed shell/state | Notes |
| --- | --- | --- |
| `/` (app base `/app/` when deployed under Express) | Public/private boundary | Operator deployment serves app under `/app/`; public static artifact is separate |
| `/demo` | Public demo | Static fictional demo; `Exit demo` returns to public home or self-host guide |
| `/connect` | Setup/help | Safe docs/setup entry; no secrets requested in UI; public site only links published GitHub docs |
| `/projects/:repositoryId?` | Auth/Setup/Work | Private operator instance only. If unauthenticated → sign-in preserving this URL; if no repo → setup; if repo incomplete → readiness blockers; if ready → Work |
| `/planning/:repositoryId?` | Auth/Setup/Planning (secondary) | Preserve compatibility; keep out of primary Work flow |
| `/projects/:repositoryId/runs/:runId` | Auth/Task detail | Private deep link; sign-in returns here after auth; invalid/mismatched repo → safe not-found/unauthorized message without leaking another repo’s data |
| Proposed: new-task view / panel | Auth/Setup/Work or modal/route | Can be a route or stateful panel under the project shell; preserve back/forward/sign-in destination. Implementation decision tracked in unresolved decisions |

## 7. Task detail tab behaviour

- **Overview:** plain-language outcome, next action, candidate identity (attempt, base, patch digest, runner/version), scope summary, and authoritative gate/approval summary.
- **Changes:** exact escaped diff for the **selected file only**, with correct file navigation and candidate-bound identity. Per-file list includes binary/unsupported entries with an honest preview-unavailable state. Truncated previews provide working `Show full patch` / `Show truncated preview` and `Download full patch` controls; approval remains available only as a deliberate human action while the notice clearly requires inspecting/downloading the full patch if truncated. No private diff on public/demo routes beyond static fictional demo fixtures.
- **Checks:** required/optional checks with pass/fail/error/skipped text+icon, candidate digest binding, failures first/next to action, logs/technical details collapsed by default.
- **Activity:** ordered durable events with readable labels; raw event types/codes/timestamps under technical details; timestamps must be coherent and accessible (`<time>` with local/absolute context).

## 8. Mobile (390px/320px) state priorities

1. Status + outcome + next action come before metadata.
2. Header shows only current context controls; navigation wraps or uses a simple menu without hiding the current project/task context.
3. Forms and setup blockers stack; no horizontal scrolling except explicitly scrollable code/diff regions.
4. Tabs wrap or scroll thoughtfully as navigation, with keyboard focus and visible selection; primary action remains reachable without hunting.
5. Tables become stacked task cards; long task titles wrap rather than truncate critical meaning.

## 9. Forbidden transitions and protected invariants

- Public/demo → never requests or displays private repository/run/approval data.
- Unauthenticated → cannot mutate or reveal workspace content.
- Blocked → follow-up endpoint is forbidden; only corrected next attempt/planning path.
- `review_ready` without current approval → publication is disabled with reason.
- Published → merge is never offered; merge remains a manual external action.
- Client state → never treated as authority over repository authorization, readiness, check evidence, approval validity or publication state.
