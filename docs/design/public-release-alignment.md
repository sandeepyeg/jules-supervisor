# Public release alignment

Status: implementation alignment delivered as a separate static public entry/build; **not deployed**. See [`implementation-evidence.md`](./implementation-evidence.md) for local commands, screenshots and remaining gates. This document reconciles the Stage A design packet with the separately built public website/static demo while keeping the private operator application and its existing `/app/` surface separate. The former shared public routes in the private app now redirect to the gated operator workspace.

## 1. Two products, two deployment surfaces

| Surface | Purpose | Artifact / boundary | Authentication / data |
| --- | --- | --- | --- |
| Public website + browser-only demo | Explain the product, let visitors try a fictional walkthrough, and send them to GitHub self-hosting docs | Separate static public build `web/dist-public` (separate entry/build; local regression checks passed, not deployed) | No backend required, no portal key, no operator API/session code, no cookies/telemetry identifiers, no real repository/provider/GitHub calls |
| Private operator application | Run scoped task attempts in a self-hosted workspace, inspect evidence, approve and publish a draft PR | Existing Express/Vue operator app and `/app/` base (private artifact; local checks passed, not deployed) | Requires self-hosted server/DB/portal secret and configured worker boundary; shared portal secret is existing operator access, not public account onboarding |

Public visitors must not see Planning, Operator workspace, Connect repository, account controls, or a portal-key/sign-in form. The private operator sign-in state in the wireframe (`signin`, `signin-error`) is reachable only by opening the private operator instance/deep link directly; it is **not linked from the public site**.

`Self-host on GitHub` actions point to the repository self-hosting quickstart anchor once that anchor/content exists and intended repository visibility is confirmed. Until then, prototype buttons show a non-navigating prototype note; no public page promises a dead link. `PUBLIC_WEBSITE_RELEASE_PLAN.md` and this packet do not publish or deploy anything.

## 2. Public information architecture and route destinations

| Route (planned public artifact) | Content / navigation contract | Wireframe coverage |
| --- | --- | --- |
| `/` | Product outcome, intended audience, concrete example, supported-runner/evidence honest status, `Try interactive demo`, `Self-host on GitHub`; public nav `How it works`, `Demo`, `Docs` | `public-home` |
| `/demo/` | Browser-only fictional walkthrough with persistent `Interactive demo · fictional data · no live execution`, guided/free step navigation, local reset and Exit/self-host path | `demo` with steps: Failed check → Corrected review → Simulated approval → Simulated draft PR → Candidate changed |
| `/docs/` | Lightweight getting-started index linking to GitHub quickstart, worker setup, operations, troubleshooting and limitations | Public `Docs` link copy; lightweight docs index content is a public-release deliverable, not a separate operator screen |
| `/evidence/` | Only when verified artifacts exist; otherwise no dead navigation destination. Show precise validation status without invented recordings | Public copy/limits and evidence status; no fake evidence link |
| Not found | Useful explanation and links to Home, Demo, Docs | Pattern documented here; production build must implement |
| `/app/...` (private) | Existing operator routes and deep links remain private and unchanged | `work`, `new-task`, `detail-*`, `settings`, `planning`, `signin*` |

The local public artifact implements the dedicated entry/build, hash-routed route paths (`/#/`, `/#/demo/`, `/#/docs/`), fictional local simulation state with reset, escaped diff/log text, no operator API/session imports, and desktop/390/320 browser checks. Production hosting/HTTPS smoke (`PUB-14`) remains future work after host selection. The design-preview `wireframes.html` is a review artifact and is **not** the production demo.

## 3. Content and copy alignment

- Hero: **From coding task to reviewed changes.** with concrete workflow explanation and `Try interactive demo` / `Self-host on GitHub` actions.
- No `Formerly Jules Supervisor` migration banner, repeated safety slogans, recruitment/job-application narrative, government branding/endorsement, customer counts or unmeasured savings.
- Explain supported adapters honestly; do not imply arbitrary plug-and-play agents or all-runner live validation. M5 live evidence remains explicitly pending; honest static demo publication does not require live M5, but claims of a verified live workflow do.
- State privacy/data boundary once: self-hosted does not mean offline; configured providers may receive task/file context. Do not say “no data leaves your host.”
- Public CTA destinations are real docs/GitHub links only after content/anchor/visibility are confirmed; no hosted account, billing or visitor repository connection exists.
- Public footer says `Public site · browser-only demo` and links Docs/Self-host; no operator sign-in link.
- No license file or repository visibility change is made by this packet; both remain owner decisions.

## 4. Interactive demo contract mapping

| Release-plan demo step | Wireframe state (`demo`) | Product copy / behaviour |
| --- | --- | --- |
| Task + first attempt/checks | `Failed check` (initial) | Clear bounded permit task, incomplete candidate diff, ordinary tests pass, independent API-contract check fails; plain-language reason before logs |
| Publication blocked | `Failed check` | No approval/publication offered until corrected checks; technical details collapsed |
| Correction | `Corrected review` | Linked attempt 2 with per-file diff, full-patch access/download and fresh checks; parent/attempt context retained |
| Review vs approval | `Corrected review` → `Simulated approval` | Checks passed is separate from simulated approval; approval is bound to that candidate; local-only action |
| Publication | `Simulated draft PR` | Draft PR summary with target branches and manual-merge statement; no GitHub call, no fake external PR link |
| Candidate changed | `Candidate changed` | Previous simulated approval invalid; publication remains blocked until refresh; local-only scenario |
| Reset/exit | Step buttons / `Reset demo` / `Exit demo` | Return to initial blocked state or exit to public home; `Self-host on GitHub` action available |

The production demo also needs explicit local reset state, accessible free navigation, no artificial waits, and real `PUB-02`/`PUB-03`/`PUB-04`/`PUB-05` tests. Prototype notices in the wireframe are illustrative only.

## 5. Technical build and API boundary implications

- Public build must be separately configured (`web/dist-public` vs operator `web/dist`/`/app/`), support root or configurable subpath, and have an import-boundary test excluding operator API client, session/portal-key storage, private views and bootstrap. It must work with network denied/no `/api` requests.
- No new public backend endpoint is required. `docs/design/api-dependencies.md` endpoints remain private operator APIs with existing portal-key/repository/run authorization.
- Static docs/GitHub CTA links do not call operator APIs; the public artifact never deploys repo root, `.env`, worker artifacts, or the Express server.
- Existing operator routes/deep links and `/app/` remain unchanged; sign-in destination preservation applies to private operator deep links only.

## 6. Acceptance crosswalk

- New [`AC-21`](./acceptance-criteria.md) in this packet covers public-vs-private surface separation, public nav/no operator-key form, explicit self-host GitHub CTA, honest demo labels/reset/simulation, and no fake external PR links at the design level.
- Release-plan `PUB-01`–`PUB-14` remain the implementation/release validation requirements. AC-21 is design acceptance, not a claim that the production public build/demo exists or passes `PUB-*`.
- Existing operator AC-01–AC-20 remain focused on the private operator instance; AC-01/AC-02/AC-15 explicitly note the public shell is a separate static artifact with no operator link/portal-key form. AC-21 covers public-vs-private alignment at design level.
