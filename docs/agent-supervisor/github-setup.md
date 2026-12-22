# GitHub repository setup (AS-15)

Agent Supervisor connects to **one explicitly opted-in repository per server deployment** for the first release. A dedicated GitHub App installation flow can follow later.

## Credentials and server configuration

```bash
GITHUB_OWNER=your_org
GITHUB_REPO=your_repo
GITHUB_TOKEN=ghp_...            # least-privilege token for this repository only
AGENT_REPOSITORY_IDS=your_org/your_repo
AGENT_REPOSITORY_SOURCE_DIR=/srv/agent-supervisor/source/your_repo
```

- `GITHUB_TOKEN` is used only for the single `GITHUB_OWNER/GITHUB_REPO` target. Any request for another repository ID is rejected by `assertRepositoryMatchesGitHub` (`REPOSITORY_MISMATCH`).
- The token needs repository read access for issues and PR inspection, write access for issue creation/publication, and Git commit/branch write access for draft PR publication. Do **not** give the token to runner workers; workers get a sanitized environment with no git/GitHub credentials.
- Keep the repository local mirror/clone at `AGENT_REPOSITORY_SOURCE_DIR` updated so disposable checkouts can be pinned to `baseCommit`.
- `PORTAL_SECRET` (sent as `x-portal-key` by the authenticated UI/API) protects runtime configuration and actions.

Prefer a dedicated GitHub App installation later with the following permissions:

| Permission | Access | Why |
| --- | --- | --- |
| Metadata | Read | Repository identity and default branch. |
| Contents | Read/write | Read base refs/trees; create candidate blobs, trees, commits and head branch refs. |
| Issues | Read/write | Import existing issues, publish explicitly confirmed new issues. |
| Pull requests | Read/write | List/reconcile PRs, open draft PRs, poll PR state. Never merge. |
| Checks / Commit statuses | Read | External PR inspection. |

## Validate the connection

`POST /api/repositories/:repositoryId/verify-github` (portal auth) checks:

1. the repository ID is configured server-side;
2. it matches the credential target `GITHUB_OWNER/GITHUB_REPO`;
3. GitHub returns matching `full_name` and pull permission; push permission is reported and required before publication.

The response contains identity/permission metadata only — never the token.

## Issues and internal tasks

- Internal tasks are the default. Creating a task, breaking down an epic, or launching a run never creates a GitHub issue automatically.
- **Link existing issue:** `POST /api/repositories/:repositoryId/issues/import` fetches the issue, preserves the source URL and body snapshot, parses checklist criteria (or accepts explicitly provided criteria), and returns a validated task contract draft. It does not queue a run. Missing criteria return `422 ACCEPTANCE_CRITERIA_REQUIRED`; inaccessible issues return clear `404 ISSUE_INACCESSIBLE`.
- **Create issue:** `POST /api/repositories/:repositoryId/issues/preview` builds a preview locally without calling GitHub. `POST /api/repositories/:repositoryId/issues` publishes only with `confirm: true`, requires criteria, and returns the linked issue + snapshot.

## Draft PR publication and human merge

1. Configure allowed base branches for the repository through `PUT /api/repositories/:repositoryId/publication-settings` (or the operator UI). Protected `main`, `master`, and `develop` are rejected. In the phase workflow, use the phase branch (for example `feature/phase-10`).
2. Run and verify the candidate; the review gate requires passing required checks bound to the exact candidate patch digest.
3. Explicit human approval: `POST /api/runs/:id/approve` with an `actor`.
4. Explicit publication: `POST /api/runs/:id/publish` with `actor`, dedicated `headBranch`, allowed `baseBranch`, and optional title/body.
   - The supervisor re-applies the candidate patch from the verified run artifact, validates it against the approved patch digest, creates GitHub blobs/tree/commit, updates the dedicated head branch, and opens a **draft** PR against the allowed base.
   - Ambiguous push or PR-create responses are reconciled by checking the branch ref and PR list before retrying; duplicate publication is rejected and cannot create a second PR.
   - Publication never invokes merge. Merging remains subject to repository rules and a human developer.
5. Poll status with `GET /api/runs/:id/publication?refresh=true` (`draft`/`open`/`merged`/`closed`); merge/publication state is separate from the run result.
6. External PRs can be inspected with `GET /api/repositories/:repositoryId/pulls/:number`; missing check evidence is labeled `unknown`.
