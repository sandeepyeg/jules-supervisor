# Product design packet (Stage A, revised)

Status: **Stage A design baseline, retained as the implementation contract.** Stage B slices implement the private operator workspace and the separate public static site/demo locally; commands, screenshots and remaining gaps are recorded in [`implementation-evidence.md`](./implementation-evidence.md). These artifacts do not claim any live M5 execution, production deployment, WCAG certification or participant feedback.

Source documents (preserved in the repository handoff):

- [`PRODUCT_EXPERIENCE_RESEARCH.md`](../../PRODUCT_EXPERIENCE_RESEARCH.md) — product direction, state-dependent shell, three-screen storyboard, content and validation plan.
- [`UI_UX_IMPROVEMENT_PLAN.md`](../../UI_UX_IMPROVEMENT_PLAN.md) — code-level defect backlog U1–U10 and P2 visual/accessibility work; the research document supersedes its initial navigation proposal.
- [`PUBLIC_WEBSITE_RELEASE_PLAN.md`](../../PUBLIC_WEBSITE_RELEASE_PLAN.md) — public static website, browser-only demo and GitHub self-hosting release plan. [`public-release-alignment.md`](./public-release-alignment.md) reconciles this packet with it and keeps the public artifact separate from the private operator instance.

This packet does not claim any proposed feature is implemented, any accessibility standard is certified, or any participant feedback has been collected.

## How to view the interactive wireframes

The wireframes are a self-contained static HTML/CSS/JS document with no framework, network calls, or application imports. Fictional sample data only.

Option 1 — open the file directly:

```text
docs/design/wireframes.html
```

Option 2 — run the local static preview server from the repository root:

```bash
npm run design:preview
# http://127.0.0.1:4173/wireframes.html
```

The preview toolbar lets you:

- switch between the public site, demo, sign-in, setup, Work, New task, task detail, secondary Planning/Settings and error/loading states;
- toggle **Desktop** and **Mobile 390px** layouts;
- toggle numbered annotations on/off;
- click through the key flows: Try interactive demo (failed check → corrected review → simulated approval → simulated draft PR → candidate changed/reset), sign-in destination, setup blocker verification, Work filters/search/new task, task tabs and per-file diff navigation/full-patch controls, blocked correction, approval, publication, and needs-input follow-up.

The wireframe never sends requests and does not import `web/src`. Simulation notices are labelled as prototype notes.

## Packet contents

| Artifact | File | Purpose |
| --- | --- | --- |
| Wireframes | [`wireframes.html`](./wireframes.html) | Clickable desktop/mobile screens with loading, error, empty, blocked, review, per-file diff/full-patch access, compact composer, approval and publication states |
| [Public release alignment](./public-release-alignment.md) | Reconciles the public static site/demo and GitHub self-hosting journey with the private operator instance and `PUBLIC_WEBSITE_RELEASE_PLAN.md` |
| [Implementation evidence](./implementation-evidence.md) | Local commands/results, screenshot index, automated checks and remaining limits for the Stage B implementation slices |
| [Interaction plan](./interaction-plan.md) | Implemented public interactive-sample enhancement, scope fix and design rationale |
| [Interaction prototype](./interaction-prototype.html) | Standalone fictional design reference for the public interactive example; not a production artifact |
| State and navigation matrix | [`state-navigation-matrix.md`](./state-navigation-matrix.md) | Shell, header, navigation, content and action contract for every session/setup/work state; public/operator separation; route and stale-response rules |
| Copy inventory | [`copy-inventory.md`](./copy-inventory.md) | Proposed public and product copy, status/action labels, plain-language error mapping, and removed internal/migration copy |
| API and data dependencies | [`api-dependencies.md`](./api-dependencies.md) | Existing API reuse, missing per-file diff/full-patch/review/defaults/title data, public boundary constraints and recommended contracts |
| Acceptance criteria | [`acceptance-criteria.md`](./acceptance-criteria.md) | Precise AC-01–AC-21 linked to U1–U10, P2, research hypotheses, public release plan, API dependencies and evidence required |
| Unresolved decisions | [`unresolved-decisions.md`](./unresolved-decisions.md) | Open product/technical decisions with recommended defaults and review triggers |
| Usability exercise plan | [`usability-exercise.md`](./usability-exercise.md) | Formative plan, research questions, participant/consent rules, task script, measures and blocking-failure rules |
| Observation sheet | [`usability-observation-sheet.md`](./usability-observation-sheet.md) | Per-session script checklist, task observations, comprehension questions, and reporting template |

## Screen coverage in the wireframe

- Public: Home (How it works, concrete example, docs/self-host boundary), Interactive demo (local steps: Failed check → Corrected review → Simulated approval → Simulated draft PR → Candidate changed, persistent fictional/no-live-execution label, reset/exit; no operator link, portal-key form or private API).
- Access (private operator instance only, not linked from public site): Sign in with preserved destination, rejected-key error, loading sign-in.
- Setup: no configured repository, project readiness blockers, verification loading/error, setup completion path.
- Daily work: Work list (normal, loading, empty, load error, filtered-empty), filters/search, compact New task (normal, validation errors, submitting, backend conflict), Planning and Project settings.
- Task detail: running, verifying (worker-owned, no conflicting manual verify), needs input/answer, blocked + corrected-attempt panel, review-ready with per-file diff navigation/Show full patch/Download full patch and checks/activity, approved + publication review, published draft PR, interrupted/reconcile, loading, load error, candidate-changed conflict, large/binary diff, and truncated-preview full-patch state.
- Every scenario supports desktop and mobile 390px frames and numbered annotations referencing acceptance criteria. Internal design commentary appears only in the annotation panel/design docs, never in product copy.

## Recommended defaults recorded for Stage B

See [`unresolved-decisions.md`](./unresolved-decisions.md) for the complete decision log. The most important defaults are:

1. **Keep existing routes/deep links** and add shared route-state/shell state rather than breaking URLs.
2. **Add a small additive task display title field** (or explicitly use planning-item metadata) rather than showing raw `taskReference` as the primary label everywhere; do not overload `instructions` for title display.
3. **Add authenticated, repository/run-authorized per-file diff data and a working full-patch endpoint** (inline Show full patch + Download full patch) plus authoritative gate/approval data before offering review actions that depend on them.
4. **Use one compact editable New task form with compact defaults shown once and a valid-only completion state**; no repeated summary block and no `Ready to start` on empty/invalid forms.
5. **Align the public static website/demo with `PUBLIC_WEBSITE_RELEASE_PLAN.md`**, keeping it separate from the private operator instance (`Self-host on GitHub`; no operator link/portal-key form; browser-only fictional demo with persistent no-live-execution label, local reset and simulated approval/publication/candidate-change steps).
6. **Use the direct next-attempt path** (`POST /api/runs` with `attempt + 1`, `parentRunId`, corrected instructions) for blocked work; planning items remain secondary and also record `parentRunId`; never route blocked runs to needs-input follow-up.
7. **Preserve Vue and native accessible controls**; prototype GoA components/tokens only if a concrete need remains, targeting WCAG 2.2 AA rather than claiming compliance.
8. **Do not invent participants or results**; if the small usability round cannot be recruited, publish the design review as untested and keep the usability gate open.

## Review questions (ease of task completion, not polish alone)

Use the wireframes and usability materials to review:

- Can someone start a scoped task from Work without guessing base commit, check profile, agent, or approved files?
- Can they tell the difference between a failing check, missing information, an interrupted worker and a failed attempt — and find the right next action?
- Can they inspect the actual candidate diff and distinguish **checks passed** from **human approval** and **publication**?
- Does publishing clearly explain the external change (one draft PR; no merge) before confirmation?
- Are private/project states visibly distinct from the public demo, and does sign-in return them to the intended destination?
- Do desktop and 390px layouts prioritize outcome and next action before metadata, with no unexpected horizontal scrolling outside code/diffs and no inaccessible controls?

## Stage boundary

No Vue/TypeScript/CSS files under `web/` are changed by this packet. Any backend changes described in API dependencies are proposals, not commitments. Implementation requires design review, resolution or explicit acceptance of the recorded defaults, and—where feasible—the usability exercise findings. Existing backend safety tests and M5 authorization/isolation prerequisites remain in force.
