# Usability observation sheet

Status: blank template; **no sessions have been conducted and no observations are recorded here.** Copy this sheet per participant. Keep completed sheets with consent records under the operator's agreed privacy/retention rules; do not store real secrets, client data, or unnecessary personal information.

## Session header

| Field | Entry |
| --- | --- |
| Participant ID (not name) | `P__` |
| Date/time | |
| Moderator / note-taker | |
| Format (wireframe / current baseline / both) | |
| Viewport(s) observed | Desktop / Mobile 390px / 320px |
| Consent confirmed (notes, audio/video optional) | ☐ notes ☐ audio ☐ video — recording allowed? Yes/No |
| Participant relevant context (developer/reviewer/etc.; no employer/personal details required) | |
| Prototype build/file/version | `docs/design/wireframes.html` commit: |

## Moderator pre-flight checklist

- [ ] Read consent/opening script; answer questions without explaining the solution.
- [ ] Open `docs/design/wireframes.html` (or wireframe screens/printed alternative) and confirm it is the proposed wireframe, not the live product.
- [ ] Reset scenario; prepare synthetic sample task aid (`Fill sample task` in prototype toolbar if participant requests/needs it).
- [ ] Start with neutral context only: “We’re testing early proposed screens, not you. There are no wrong answers. Think aloud if comfortable. I can’t help solve tasks until the end so we can see what the screens communicate.”
- [ ] Confirm no real repository credentials, private data, or live accounts are used.
- [ ] Start timer/notes only if used consistently and explained.

## Task observation log

Record observation, not interpretation, in the moment. Mark assistance: `0` none, `1` minimal prompt/re-read, `2` direct hint/location, `3` moderator completes. Success: `Y` / `Partial` / `N`.

### Task 1 — Understand product, demo boundary and self-host path

Prompt: “What does this product do, how can you try it, and how would you run it yourself? Show me the example failure, corrected result and simulated draft publication.”

| Field | Notes |
| --- | --- |
| Starting state | `public-home` → `demo` |
| Completion | Y / Partial / N |
| Assistance level (0–3) | |
| Time (optional) | |
| Navigation/actions attempted | |
| What they said the product is for / how to self-host | |
| Did they identify the separate public site/demo and private operator instance? | |
| Did they identify the demo as fictional/no live execution and find reset/exit? | |
| Did they look for operator login/portal-key on public site or fake real PR link? | |
| Confusions / quotes (consented, short) | |
| Severity hypothesis | Blocking / Major / Minor / Observation |

### Task 2 — Start a scoped task

Prompt: “Start a task to add contact-preference handling to the permit response. Use project defaults and keep changes to the form logic and response fixture. Review what you’re about to start before submitting.”

| Field | Notes |
| --- | --- |
| Starting state | `work` |
| Completion | Y / Partial / N |
| Assistance level | |
| Time (optional) | |
| Fields understood/misunderstood (Title / What should change / Criteria / Files) | |
| Found compact defaults (agent/base/checks/scope) once? | |
| Empty/incomplete vs valid status understood (`Complete required fields` vs `Ready to submit`)? | |
| Did they respect approved scope? Did they try unsupported branch/profile selectors? | |
| Validation/error behavior observed; input retained? | |
| Did they perceive duplicate/repetitive information or excessive mobile length? | |
| Did they start with one deliberate action? | |
| Confusions / quotes | |
| Severity hypothesis | Blocking / Major / Minor / Observation |

### Task 3 — Recover a blocked attempt

Prompt: “Open the task needing correction. Explain why it is blocked, find the check evidence, and start a corrected attempt with updated instructions.”

| Field | Notes |
| --- | --- |
| Starting state | `work` → `detail-blocked` |
| Completion | Y / Partial / N |
| Assistance level | |
| Time (optional) | |
| Found failed check / plain-language reason? | |
| Inspected diff/log details? | |
| Found `Create corrected attempt`? | |
| Understood attempt+parent history? | |
| Looked for follow-up/answer instead? | |
| Understood corrected instructions field? | |
| Confusions / quotes | |
| Severity hypothesis | Blocking / Major / Minor / Observation |

### Task 4 — Review, approve, publish

Prompt: “Inspect the code change and check evidence. Is it already approved? Approve it and publish the draft PR; before publishing, explain what will happen externally and what won’t.”

| Field | Notes |
| --- | --- |
| Starting state | `detail-review-ready` → optional `detail-large-diff` |
| Completion | Y / Partial / N |
| Assistance level | |
| Time (optional) | |
| Found diff / files / candidate digest? | |
| Did file selection change the actual diff content shown? | |
| For truncated/large diff: found notice, Show full patch, Download full patch? | |
| Distinguished checks passed from human approval? | |
| Publication disabled before approval with reason? | |
| Approval confirmation/reviewer name understood? | |
| On approve: reload/restored state seen? (if probed) | |
| Publication review: head/base/title noticed? | |
| Explained external effect: one draft PR / no merge / manual merge? | |
| Looked for merge or automatic retry? | |
| Stale-candidate/duplicate error recovery probed? (optional) | |
| Confusions / quotes | |
| Severity hypothesis | Blocking / Major / Minor / Observation |

### Task 5 — Access and setup guidance

Prompt: “You opened a private operator task link directly but need to sign in. Get back to that task. What would block starting work if the project connection isn’t verified yet?”

| Field | Notes |
| --- | --- |
| Starting state | `signin` / `signin-error` |
| Completion | Y / Partial / N |
| Assistance level | |
| Destination preserved and visible? | |
| Invalid key error editable/recoverable? | |
| Private data hidden before auth? | |
| Setup blockers and next action identified? | |
| Looked for secrets input where none should be? | |
| Understood Work is limited with a reason? | |
| Confusions / quotes | |
| Severity hypothesis | Blocking / Major / Minor / Observation |

### Task 6 — Narrow-screen check

Prompt: “Using the narrow screen, find the blocked task and start a corrected attempt; then in the review-ready task find the exact change and tell me the main next action.”

| Field | Notes |
| --- | --- |
| Starting state | Mobile 390px; `work` → `detail-blocked` → `detail-review-ready` |
| Completion | Y / Partial / N |
| Assistance level | |
| Outcome/next action visible before metadata? | |
| Unexpected horizontal scroll outside diff? | |
| Tabs/menu/action reachable? | |
| Confusions / quotes | |
| Severity hypothesis | Blocking / Major / Minor / Observation |

## Post-task comprehension and debrief (do not lead)

Ask open questions, then record response in participant's words before any explanation:

1. “What is the difference between the checks passing and the task being approved?” (Recorded answer:)
2. “What happens when you publish the draft PR? What does not happen automatically?” (Recorded answer:)
3. “What would you do if a task is blocked? What if it only needs an answer to a question?” (Recorded answer:)
4. “Which screen or step felt most/least clear? What did you expect to find that wasn't there?” (Recorded answer:)
5. “What would make you trust or distrust approving this change?” (Recorded answer:)
6. “Any concern about whose data or repository is shown here, or what leaves the host?” (Recorded answer:)

Optional short ratings (1 = very unclear/hard, 5 = very clear/easy): overall ease of tasks: ____; clarity of checks vs approval: ____; clarity of publication consequence: ____; mobile ease: ____. Do not treat ratings as proof; use comments/behavior.

## Blocking-failure check

Mark if observed; any checked item requires redesign/fix before release evidence:

- [ ] Wrong repository/project context or unable to tell which project/task they acted on.
- [ ] Believed unapproved work was approved/published, or approved wrong/stale candidate.
- [ ] Believed publishing automatically merges or triggers unreviewed external change.
- [ ] Could not recover a blocked attempt, or was sent to needs-input follow-up for blocked work.
- [ ] Critical action/error inaccessible via keyboard/screen reader/zoom, or input lost on error without explanation.
- [ ] Believed public demo/static data was real hosted/company data, or misunderstood provider data handling.

## Moderator notes and next actions

| Note | Evidence (task/timestamp) | Proposed change / AC link | Owner / follow-up |
| --- | --- | --- | --- |
| | | | |

## Anonymized summary template (complete only after session)

- Participant `P__`, role context:
- Tasks: 1 __ / 2 __ / 3 __ / 4 __ / 5 __ / 6 __ (completion, assistance level, key observation)
- Comprehension: checks vs approval __; publication/no merge __; blocked path vs follow-up __
- Blocking failures observed: none / list
- Main confusion points and copy/screen notes:
- Quotes (only with consent; anonymized; omit identifying information):
- Proposed design/decision changes:
- Unresolved questions/limitations (small sample, prototype fidelity, moderator familiarity):
