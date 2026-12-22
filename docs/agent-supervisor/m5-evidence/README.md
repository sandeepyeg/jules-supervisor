# M5 redacted evidence directory

This tracked directory is reserved for **redacted** evidence from an authorized M5 preparation/run. It contains no live run evidence yet. Only add files after the corresponding authorized step has executed, and review/redact outputs before committing.

Suggested files:

- `preflight.redacted.json` — output of `npm run agent:preflight` on the authorized Linux worker host (no tokens/keys; confirm output contains no credentials).
- `isolation.redacted.json` — output of `npm run agent:isolation-check` on the authorized Linux worker host (no credentials; temp sentinel paths may be redacted).
- `linux-sandbox-integration.log` — output of `npm run test:linux-sandbox` on the authorized Linux worker host.
- `mysql-integration.log` — disposable/local MySQL integration result, if rerun.
- `fixture-preparation.json` — generator output and fixture check summary from an authorized synthetic fixture run.
- `live-run-evidence.md` — run/attempt IDs, parent-run link, runner/version, base commit, candidate patch digests, check outcomes, approval/publication events/timestamps, PR link, and human intervention notes; label synthetic live evidence separately from `/app/demo` scripted replay and automated tests.

Rules:

- Never commit `.env`, API keys, GitHub tokens, `PORTAL_SECRET`, database passwords, provider credentials, unredacted logs, personal home paths, or real client/citizen/immigration/passport data.
- Keep only synthetic/fictional task and repository data. Do not include production repository details or real participant data.
- Record commands run, date/host class (not personal paths), exact tool/runner/image pins, and outcomes. Distinguish scripted simulation, automated/mocked tests, manual inspection, and live evidence.
- Cleanup after evidence collection: sandbox containers are short-lived (`--rm`; force-cleaned on abort/timeout); remove temporary fixture directories; remove untracked temporary env/credential files from the host; never delete durable MySQL run records or audit events unless retention policy explicitly authorizes it; do not close/delete the synthetic draft PR/repository without explicit owner authorization.
