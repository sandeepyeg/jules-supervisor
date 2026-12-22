# Handoff 03 — GitHub integration (AS-15–20)

- AS-15 `[x]`: repo identity/permission validation, single configured credential target, docs `github-setup.md`.
- AS-16 `[x]`: issue import snapshot/criteria/inaccessible handling; issue create preview + explicit confirm; internal default preserved.
- AS-17 `[x]`: publication policy allowed bases, explicit approval/publication, Git Data API candidate publish, draft PR only, ambiguous push/PR-create reconciliation, duplicate rejection, never merge.
- AS-18 `[x]`: PR status poll (`draft/open/merged/closed`) separate from run result.
- AS-19 `[x]`: external PR inspect with head SHA/checks, missing evidence `unknown`.
- AS-20 `[~]`: full mocked route passes (`tests/agentGitHubFlow.test.js`); live disposable repo run pending authorization/credentials, documented in `evidence.md`.

Modules: `src/agent/{githubClient,issueImport,publicationPolicy,publication,routingFallback}.js`, `src/api/{runs,repositories}.js`, tests `agentGitHubFlow`.
