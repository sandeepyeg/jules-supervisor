# API and data dependencies

Status: mapping of the proposed design to the **existing** backend/UI contracts and the gaps required before implementation. No backend or application UI changes are made by this design packet. Linked acceptance criteria: [`AC-01`, `AC-04`, `AC-06`–`AC-14`, `AC-18`](./acceptance-criteria.md).

## 1. Existing contracts we can reuse

Observed in `web/src/api.ts`, `web/src/types.ts`, `src/api/*.js`, `src/agent/runPresenter.js`:

| Capability | Existing API/data | Notes/limits |
| --- | --- | --- |
| Authenticated API | Header `x-portal-key: $PORTAL_SECRET`; browser keeps key in tab `sessionStorage` (`agent_supervisor_portal_key`) | Shared operator secret, not individual auth/RBAC. 401 handling currently does not clearly restore sign-in/destination (U10). |
| Repository list/readiness | `GET /api/repositories` returns `RepositorySettings`: `repositoryId`, `configured`, `enabledRunners`, `defaultRunner`, `runners[]` (`configured`, `ready`, `version`, `reason`), `githubConfigured`, `publicationPolicy` (`allowedBaseBranches`, `protectedBaseBranches`, configured) | No explicit verification timestamp/result; `githubConfigured` is config presence, not proof of verified permissions. |
| Repository verification | `POST /api/repositories/:repositoryId/verify-github` | Server-side identity + push checks; must remain repository-authorized; UI currently calls on demand. |
| Runner settings | `GET/PUT /api/repositories/:repositoryId/runner-settings` (`enabledRunners`, `defaultRunner`) | No secrets accepted. UI currently places this in the default workspace flow; proposed secondary settings. |
| Publication policy | `GET/PUT /api/repositories/:repositoryId/publication-settings` (`allowedBaseBranches`) | Protected names rejected; `main/master/develop` blocked. |
| Runs list | `GET /api/runs?repositoryId=&status=&limit=&offset=` paginated, default limit 50 in UI | Returns `RunSummary[]` with status/taskRef/runner/base/result/digest/timestamps; no display title/description summary; Work currently fetches only first 50 without clear pagination. |
| Run detail | `GET /api/runs/:id?repositoryId=...` returns `presentRunSummary(run, { checks })` | Includes `taskContract`, status, timestamps, `changedFiles`, `patchDigest`, checks; **does not include diff text, authoritative review gate, or active approval**. |
| Run events | `GET /api/runs/:id/events?repositoryId=...` paginated | Ordered durable events; raw event names/payloads need readable presentation and technical details collapse. |
| Verification | `POST /api/runs/:id/verify?repositoryId=...` | Should not be offered as a conflicting manual action when worker/verifier owns a live claim; backend enforces conflicts/leases (R2). |
| Approval | `POST /api/runs/:id/approve?repositoryId=...` `{ actor }` | Requires `review_ready` and current gate; creates approval bound to candidate revision + patch digest. UI cannot reliably know current active approval state without new data. |
| Publication | `POST /api/runs/:id/publish?repositoryId=...` `{ actor, headBranch, baseBranch, title, body }`; `GET /api/runs/:id/publication?repositoryId=...&refresh=true` | Creates/reconciles one draft PR, never merges; duplicate/stale errors are authoritative. |
| Cancel/reconcile/follow-up | `POST /api/runs/:id/cancel`; `POST /api/runs/:id/reconcile`; `POST /api/runs/:id/follow-up` (`needs_input` only) | `follow-up` returns 409 for blocked runs; blocked correction uses direct launch/planning path. |
| Launch run | `POST /api/runs` `{ task: TaskContract, runnerSelection?, attempt?, parentRunId?, launchKey? }` | `TaskContract` currently has `contractVersion`, `repositoryId`, `taskReference`, `issueReference`, `issueSnapshot?`, `acceptanceCriteria`, `approvedScope`, `checkProfile`, `baseCommit`, `instructions?`; **no title field**. `web/src/api.ts` wrapper does not type/pass `parentRunId`/`launchKey`. |
| Planning (secondary) | `GET /api/planning/board?repositoryId=`, epics/items, dependencies, `POST /api/planning/items/:id/start-run` | Existing code-level issues U4/U6; `startRunFromItem` now records previous run as `parentRunId` for attempt retries. |
| Issue import/preview/create | `POST /api/repositories/:id/issues/snapshot`, `/import`, `/preview`, `/issues` with `confirm: true` | Preview must be immutable/validated; issue creation is separate intentional external write. |
| Demo | `web/src/fixtures/permitDemo.ts` static fixtures; `DemoView` no private API calls | P2 notes chronology/outcome/labels need correction in implementation; demo must remain static/isolated. |
| Safety/gates | Review gate, verification lease fencing, exact branch identity, publication reconciliation (R1/R2) in backend/tests | UI must never weaken or duplicate these; calls remain server-authoritative. |

## 2. Missing/gap data needed for the proposed experience

| Need | Screen/acceptance | Gap in current contracts | Recommended contract before UI implementation |
| --- | --- | --- | --- |
| Human-readable task title/description | Work rows, task detail header, composer (AC-05, AC-06) | `TaskContract` has only `taskReference` and `instructions`; `RunSummary` has no title. Issue snapshot title may exist only for linked issues; planning items have title/description; direct tasks do not. | Add optional bounded `title` (and optional `description` if needed) to the public task contract, persisted inside `task_contract` JSON (no schema migration needed if kept in JSON), validated by task contract tests, presented by `presentRun`/summary. Fallback to issue snapshot title then `taskReference`; never fabricate a title. Tracked as UD-01. |
| Trusted defaults for New task | New task composer (AC-06) | UI has no endpoint for resolved default base commit/target branch, trusted check profile definition, or source explanation. `GET /api/repositories` gives runner defaults/policy but not commit/profile resolution. | Add repository-authorized `GET /api/repositories/:repositoryId/defaults` (or extend settings response) returning resolved default runner/version/source, default/available check profile id/version from trusted server definitions, allowed base/target branch, and resolved base commit SHA + source; fail closed with explicit missing reason. Do not add a branch/profile selector without this. Tracked as UD-02. |
| Current candidate diff | Task detail `Changes`, review before approval (AC-07) | `agent_runs.patch_text` is stored, but `GET /api/runs/:id` omits diff content. No diff endpoint exists. | Add repository/run-authorized authenticated endpoint (recommend `GET /api/runs/:id/diff?repositoryId=...`) returning `{ runId, attempt, candidateRevision, candidatePatchDigest, changedFiles, binaryFiles, diffText, truncated, totalChars }` with bounded size, escaped text rendered by client, repository authorization, and no public/demo route access. Handle oversized/binary honestly. Tracked as UD-03. |
| Authoritative gate + active approval state | Task detail overview/action strip, approval reload, publication availability (AC-08, AC-13, AC-14) | `ReviewGate` type exists in frontend and is returned from verify/approve/publish, but not loaded by `GET /api/runs/:id`; active approval is not presented. Current `canPublish` uses status/policy/publication presence only. | Extend `GET /api/runs/:id` or add `GET /api/runs/:id/review?repositoryId=...` returning server-derived `gate` (`passed`, `code`, `reasons`, `requiredChecks`, `missing`, `stale`, `failed`, `candidate`) and `approval` (`id`, `actor`, `candidateRevision`, `candidatePatchDigest`, `approvedAt`, `invalidatedAt/reason` if applicable), plus publication summary. Client must treat `canApprove`/`canPublish` as derived from authoritative response, never local booleans; stale/changed candidate clears/disables action. Tracked as UD-04. |
| Blocked next-attempt UI contract | Blocked task correction (AC-09) | `web/src/api.ts:launchRun` type lacks `parentRunId`/`launchKey` and attempt support in UI; no run-detail endpoint links to an originating planning item. Follow-up endpoint only accepts `needs_input`. | Use existing `POST /api/runs` with full `TaskContract`, `attempt = current + 1`, `parentRunId = run.id`, `launchKey` recommended (idempotency), and corrected `task.instructions`; extend UI API typing only. Planning path: `PATCH /api/planning/items/:id` then `POST /api/planning/items/:id/start-run` (backend now sets parent). If showing a planning-item link on run detail is desired, add explicit `planningItemId`/lookup in run presenter/response rather than guessing. No new follow-up semantics for blocked runs. Tracked as UD-10. |
| Setup verification/readiness per blocker | Setup and Project settings (AC-04) | `RepositorySettings` gives configured/ready flags, `githubConfigured`, publication policy. No dedicated status for “connection verified” versus configured, and no consolidated blocker list/next action. | Derive a server-authoritative readiness summary (prefer endpoint/field) with each blocker: repository config, GitHub verification/permissions, default agent readiness/version, check profile resolved, allowed non-protected publication target. Return reason codes (no secrets) + `nextAction`; verify endpoint result can be included in repository settings or response used by UI. Tracked as UD-02. |
| User-selected/default actor semantics | Approval/publication confirmation (AC-08) | `actor` is a free-text operator-supplied string, not verified identity/RBAC. Existing UI defaults `operator`. | Label as `Reviewer name` with truthful copy that it is recorded in audit history (not verified identity), preserve existing API; consider persisting last-used name in session state or requiring explicit entry. Do not imply authenticated individual identity. Tracked as UD-15. |
| Run progress/background refresh | Work and task detail active states (AC-13) | No UI polling/background refresh today; backend has heartbeat/lease/claim data but run presenter exposes timestamps. | Client-side bounded refresh with non-overlapping requests, backoff, visibility pause, cleanup; use existing `GET /api/runs` and `GET /api/runs/:id`; no new write endpoints. Ensure verifying state exposes ownership/lease guidance (e.g., `claimedBy`/`verificationActive` non-secret summary if needed) so UI does not invite conflicting manual verification. Tracked as UD-08. |
| Public/demo separation enforcement | Public/demo screens (AC-01) | Public homepage/demo exist and should make no private API calls. | Keep API calls behind authenticated workspace routes only; test network requests on `/` and `/demo` are zero/allowed-doc-only. Do not reuse workspace composition that fetches repos/keys on public routes. |

## 3. Proposed endpoint/response sketches (design-level, not implemented)

```text
GET /api/repositories/:repositoryId/defaults
  header: x-portal-key
  200 {
    repositoryId,
    ready: boolean,
    blockers: [{ code, message, nextAction }],
    defaultRunner: { runnerId, version, selectionSource, ready },
    enabledRunners: [...],
    checkProfile: { id, version, checks: [{ checkKey, type, required }], source },
    targetBranch: { allowedBaseBranches: [...], defaultBaseBranch: string|null },
    baseCommit: { sha, source } | null,
    project: { repositoryId }
  }
```

```text
GET /api/runs/:id/diff?repositoryId=...
  200 {
    runId, attempt, taskRef,
    candidateRevision, candidatePatchDigest,
    changedFiles: string[],
    binaryFiles: string[],
    diffText: string,       // bounded and returned as text; client escapes/renders
    truncated: boolean,
    totalChars: number
  }
  403/404 unauthorized/mismatched repository; 409 if candidate artifact unavailable
```

```text
GET /api/runs/:id?repositoryId=... (additive fields or separate /review)
  review: {
    gate: ReviewGate (from trusted current profile definition),
    approval: { id, actor, candidateRevision, candidatePatchDigest, approvedAt } | null,
    canApprove: boolean, canPublish: boolean, disabledReason?: { code, message }
  }
```

## 4. Authorization, privacy and safety requirements for any new API

- Every run/repository/diff/approval/settings request must assert the configured repository scope and that the run belongs to that repository (`assertRepositoryAuthorized`/existing route authorization checks). Cross-repository IDs return 404/403 without leaking existence.
- Public `/` and `/demo` must never receive private portal headers, call private `/api/*` routes, or embed private run data. Demo fixtures remain synthetic and static.
- Diff text is untrusted candidate content: return as text, escape on render, bound size, use `textContent`/escaped template, never inject HTML/markdown, and keep `Content-Type` safe. No filesystem path traversal; read from stored candidate artifact/run record consistently with verification digest.
- Gate/approval state must come from the same trusted review-gate logic used by approve/publish; UI cannot treat stale `review_ready` status, local click state, or cached checks as approval.
- Do not add credentials/provider keys to task forms or browser storage; existing server-side config only. `PORTAL_SECRET` remains in sessionStorage as existing limitation; copy must not call it individual authentication.
- Approval actor remains a string recorded in audit history; no RBAC/verified identity claim.
- Errors retain structured `code`, optional `details`, status code; UI shows plain-language message first and raw code under Details.
- Preserve idempotency/duplicate protection: launch `launchKey` where UI retries are possible; approve/publish/cancel remain backend-authoritative; publication reconciliation uses existing refresh endpoint.

## 5. Backend and frontend test implications (for Stage B, not executed now)

- API tests for new diff/review/defaults endpoints: authorization/repository mismatch, missing/oversized/binary diff, changed candidate invalidation, gate/approval state, no public route exposure, secret non-disclosure.
- Component/integration tests for state matrix, stale/out-of-order responses, repository switching, route watchers, prepared-task invalidation, action busy/guard behavior, blocked correction body (`attempt`, `parentRunId`, corrected instructions), follow-up only for `needs_input`.
- Playwright desktop/mobile scenarios with intercepted API responses: public/demo no private API, sign-in destination/401, setup blockers, Work filters/empty/error/loading, New task validation/submission, blocked correction, diff/checks tabs, approval/publication separation, duplicate/stale errors, published PR no merge button.
- Accessibility checks (keyboard/focus/ARIA/contrast/reflow/zoom) and existing backend safety/MySQL suites (`npm run test:all`, `npm run test:mysql` when persistence/claims change); M5 live workflow remains separately authorized (no real provider/GitHub writes from tests).
