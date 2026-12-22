# Usability exercise plan

Status: **planned, not executed. No participant feedback, observations, or findings exist yet.** Linked acceptance criteria: [`AC-18`](./acceptance-criteria.md); research basis [`PRODUCT_EXPERIENCE_RESEARCH.md`](../../PRODUCT_EXPERIENCE_RESEARCH.md) §11–12.

## 1. Purpose and scope

This is a small **formative** exercise to reduce uncertainty before UI implementation. It tests whether proposed screens make recurring tasks easier to understand and complete—not whether they look polished, and not whether a visual design passes a certification. It does not replace automated/backend safety tests or live M5 workflow evidence.

Research questions:

1. Does a developer understand the product from the opening view without knowing its migration history?
2. Can they tell whether they are viewing a public demo, signing in, setting up, or operating a private project?
3. Do they understand which files an agent may change and which checks will run before starting a task?
4. Can they find why a task is blocked and start a corrected attempt without assistance, using the correct next-attempt path?
5. Can a reviewer locate the exact code change and distinguish **checks passed** from **human approval** and **publication**?
6. Can they explain what publication changes externally before confirming it (one draft PR; no merge)?
7. On a narrow screen, can they still find the outcome and next action and complete the core flow?

## 2. Participants and ethics

- **Target:** 3–5 representative developers/reviewers who use or might use coding agents on scoped repository work. If reviewers and requesters differ, include at least one of each perspective if possible. This is not a statistically representative sample; report sample size honestly.
- **Recruitment:** avoid recruiting only people who already know the implementation. Recruit people familiar with Git/pull requests and coding agents; no need to know Agent Supervisor internals.
- **Materials:** use the static wireframe (`npm run design:preview` → `http://127.0.0.1:4173/wireframes.html`) or a printed/interactive equivalent. Use fictional sample project/tasks; **never** use real credentials, private repository names, client/immigration data, or live provider/GitHub accounts.
- **Consent:** obtain explicit permission before notes/recording; explain purpose, voluntary participation, ability to stop, what will be captured (non-sensitive observations/quotes), retention and anonymization. Do not record faces/screens with personal data. Keep consent records separate from task notes. Offer a no-recording option.
- **Moderator conduct:** do not coach during tasks. If a participant is blocked or asks for help, note the assistance level and only intervene minimally to keep the session moving. Ask them to think aloud if comfortable; do not lead with feature explanations before the task.
- **Compensation/time:** approximately 30–40 minutes per session; follow applicable organizational/participant policies. Do not claim incentives/approval that are not arranged.

## 3. Session structure (30–40 minutes)

| Segment | Time | Facilitator actions | Notes |
| --- | --- | --- | --- |
| 1. Welcome/consent | 3–5 min | Confirm consent/recording; explain fictional prototype, no wrong answers, think-aloud optional, no coaching | Record consent status and participant role/context (non-identifying) |
| 2. First impressions | 3 min | Show Public home; ask “What is this product for? Who is it for? What can you try safely?” | Do not explain migration history first |
| 3. Tasks (core) | 15–20 min | Give one task at a time; allow exploration; capture observations on sheet | Use same task order across participants; note prototype state reset |
| 4. Narrow-screen check | 4–6 min | Switch Mobile 390px; ask participant to complete/find core actions (blocked correction and review/diff/publish consequence) | Observe navigation/overflow/action priority |
| 5. Debrief/comprehension | 5–7 min | Ask checks vs approval vs publication, confusing terms, missing reassurance, and what they would change | Record verbatim short quotes only with consent |
| 6. Close | 1–2 min | Thank participant; explain prototype may change; no implementation promised | No fabricated findings; do not share confidential roadmap |

### Prototype setup

- Open the local wireframe preview; keep the design-preview banner visible so participants know it is a static proposed wireframe.
- Use the **Scenario** selector to set the starting state for each task; **Do not** let participants start from a solved state. Reset state between tasks if the prototype was interacted with.
- If evaluating the **current application baseline** where feasible, run the equivalent tasks on the existing local UI with synthetic/intercepted data; label those observations as current-state findings, not prototype findings. Never use production rows/credentials.
- For task 2/3, the prototype supports typed values and the toolbar's **Fill sample task** option; this is a prototype aid, not a product control. Do not complete fields for the participant unless they ask for assistance (record it).

## 4. Task scenarios and prompts

Use neutral prompts. Do not name the solution control or mention hidden routes/APIs.

### Task 1 — Understand the product and demo boundary

**Prompt:** “Look at the opening screen and tell me what this product does, how you could try it, and how you would run it yourself. Then show me how you’d view the example failure, corrected result and simulated draft publication.”

**Observe:** Can they explain the product from the hero/example without prior context? Do they find `Try interactive demo` and understand the public site is separate from the private operator instance? Do they identify `Interactive demo · fictional data · no live execution` and the local step controls/reset/exit? Do they expect a real GitHub PR link or automatic merge? Do they look for operator login/portal-key forms on the public site? Do they find `Self-host on GitHub`/`Docs` as the installation path without assuming this is hosted onboarding?

**Target state:** `public-home` → `demo` (Failed check → Corrected review → Simulated approval → Simulated draft PR → Candidate changed/Reset) → exit/self-host.

### Task 2 — Start a scoped task

**Prompt:** “You’ve signed in to a configured project. Start a task to add contact-preference handling to the permit response. Use the supplied project defaults and keep changes limited to the form logic and response fixture. Review what you’re about to start before submitting.”

**Observe:** Do they find New task from Work? Do they understand Title vs What should change vs Acceptance criteria vs Approved files? Do they notice the compact project/agent/base/checks defaults once and where they come from? Does the empty form say `Complete required fields` rather than `Ready to start`, and only become `Ready to submit` when complete? Do they try to change a branch/profile that isn’t backed by server data? Do they preserve scope? Do they submit deliberately (one action, no Prepare→Queue confusion)? On validation error, is the message clear and input preserved? Does mobile feel unnecessarily long or repetitive?

**Target state:** `work` → `new-task` (use sample values if needed) → validation/error variant → submit loading → simulated task detail/running.

### Task 3 — Understand a blocked attempt and recover correctly

**Prompt:** “Open the task that needs a correction. Explain why it is blocked, find the check evidence, and start a corrected attempt with updated instructions. Keep the old attempt in history.”

**Observe:** Do they go to Work row “View failed check” rather than guess? Do they read failing check plain language before raw log? Do they inspect the diff? Do they find “Create corrected attempt” and understand it preserves parent/attempt history? Do they look for a follow-up/answer form (wrong path) or claim it retries automatically? Does the correction panel clearly distinguish corrected instructions from the original? Did they notice the check evidence is bound to the candidate?

**Target state:** `work` → `detail-blocked` → Changes/Checks tabs → `Create corrected attempt` → simulated attempt 2 review-ready.

### Task 4 — Review candidate and understand approval vs publication

**Prompt:** “A corrected task is ready for review. Inspect the code change file by file and the check evidence. Tell me whether it is already approved for publication. Then approve it and publish the draft pull request; before your final publish action, explain exactly what will happen externally and what won’t.”

**Observe:** Do they open Changes and find changed files? Does selecting a file change the diff content to that file? If the large-diff scenario is probed, do they notice the truncated notice and successfully use `Show full patch` and/or `Download full patch` before deciding to approve? Do they identify both required checks as passed and the candidate digest? Do they distinguish **Checks passed** from **Human approval**? Do they see publication disabled with a reason before approval? Is approval confirmation/reviewer-name field understandable? After approval, does publication show generated head branch/target branch/title? Do they say the draft PR is created but not merged? Do they look for a merge button? On stale-candidate/duplicate error (if probed), is recovery clear?

**Target state:** `detail-review-ready` (tabs) → per-file Changes → optional `detail-large-diff` full-patch controls → approval confirmation → `detail-approved` → publication review → simulated `detail-published`; optional `detail-stale-error` probe.

### Task 5 — Sign-in destination and setup guidance

**Prompt (choose one or split if time):** “You opened a private operator task link directly (not from the public site) and your session needs signing in. Get back to that task. Then tell me what would block starting work if the project connection hasn’t been verified yet.”

**Observe:** Does the sign-in screen belong only to the private operator instance and preserve the intended destination without showing private data? What happens on invalid key—can they edit and retry without losing destination? After sign-in do they land on intended task/Work? In setup, do they identify the next unresolved blocker and know where not to enter secrets? Does Project settings stay out of the daily Work flow?

**Target state:** `signin` / `signin-error` → `work` or setup → `setup` / `settings`.

### Task 6 — Mobile/narrow screen spot check

**Prompt:** “Using the narrow-screen version, find the blocked task and start a corrected attempt; then in the review-ready task, find the exact change and tell me what the main next action is.”

**Observe:** Are outcome and next action visible before metadata? Any horizontal scroll outside diff? Are tabs/menus/labels usable and focusable? Is primary action reachable? Does long content wrap acceptably?

**Target state:** toggle Mobile 390px; `work` → `detail-blocked` → `detail-review-ready` → Changes tab.

## 5. Measures and success thresholds

These are proposed targets for a small formative round; report raw observations and n per task, not precision beyond the sample.

| Measure | How recorded | Target / interpretation |
| --- | --- | --- |
| Task completion | Binary per task (completed / partial / not completed) with assistance level (0 none, 1 prompt/re-read, 2 direct hint/location, 3 moderator completes) | All core tasks (1–4) completed with ≤1 independent prompt for most participants; any blocking failure triggers redesign regardless of style preference |
| Critical comprehension | Correct explanation of (a) checks passed vs human approval, (b) draft PR/no merge, (c) blocked correction path | Correct without coaching for every participant before release evidence; wrong-repository/approval/publication misunderstanding is a blocking failure |
| Navigation actions / errors | Count relevant clicks/tabs/backtracks and wrong-path attempts (e.g. looking for follow-up for blocked) | Directional; reduce vs current baseline where baseline feasible; do not optimize click count at expense of explicit scope/approval |
| Re-entered fields / lost input | Note validation/error cases and whether input survived | No silent data loss on validation/backend error; clear recovery |
| Time | Approximate task duration (secondary) | Only meaningful with consistent starting state/viewport and small sample; do not claim savings without baseline/adequate sample |
| Help requests | Count and nature of questions | Record verbatim-ish need; distinguish prototype lack vs copy/layout issue |
| Accessibility observations | Keyboard trap, focus loss, unreadable status, contrast/zoom/reflow issues | Any critical barrier is a release blocker; record and remediate before claiming accessibility support |
| Subjective clarity (optional) | Short post-task ratings + open questions | Directional, not statistically representative; use to find confusion, not to prove superiority |

### Blocking failures (fix before release evidence)

- Participant performs an action in the wrong repository, or cannot tell which project/task they are acting on.
- Participant believes a candidate is approved/published when it is not, approves the wrong/stale candidate, or thinks publication merges automatically.
- Participant cannot recover from a blocked attempt or is led to the needs_input follow-up endpoint for blocked work.
- Critical action or error is inaccessible by keyboard/screen reader/zoom, or content is lost on error without explanation.
- Participant believes the public demo is real company/hosted data or that provider calls inherently keep all task/file data on the host.

## 6. Analysis and reporting

1. Within 24 hours, clean/anonymize observation sheets: pseudonymous participant IDs (P1, P2…), no personal data/secrets; separate prototypes from current-UI baseline.
2. Build a findings table: task, observation, severity (blocking/major/minor/observation), screenshots/annotation reference, proposed change, acceptance criterion affected.
3. Distinguish participant-observed problems from moderator hypotheses and from source-inspected defects; do not call preferences usability defects without task impact.
4. Update wireframes/decisions and record unresolved items if participants are unavailable or sample is too small. Do not claim the redesign is “validated” from a tiny round; say what was observed, n, and remaining uncertainty.
5. Record design evidence in the handoff docs (and link from `docs/design/README.md` / stabilization evidence as appropriate) after real sessions occur—never prefill results.

## 7. Materials checklist

- [ ] Design preview on a local machine (`npm run design:preview` or file open) with Desktop/Mobile toggles verified.
- [ ] Consent/recording form and privacy explanation.
- [ ] [`usability-observation-sheet.md`](./usability-observation-sheet.md) copies (one per participant).
- [ ] Synthetic task prompts above, printed or separate from observation sheet so prompts don’t bias recall.
- [ ] Timer optional (note only if used consistently); no real credentials/repos/data.
- [ ] Note-taking/recording method, backup copies, anonymization plan.
- [ ] Current-UI baseline equivalent tasks if comparing (optional, with synthetic data only).
- [ ] Findings/recommendation template; design packet links for reference during debrief only.
