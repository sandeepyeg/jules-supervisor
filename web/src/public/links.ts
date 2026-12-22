export const GITHUB_REPOSITORY_URL = 'https://github.com/sandeepyeg/jules-supervisor';
export const SELF_HOST_URL = `${GITHUB_REPOSITORY_URL}#self-hosting`;

export const PUBLIC_DOC_LINKS = {
  quickstart: SELF_HOST_URL,
  runnerSetup: `${GITHUB_REPOSITORY_URL}/blob/main/docs/agent-supervisor/runner-setup.md`,
  deployment: `${GITHUB_REPOSITORY_URL}/blob/main/docs/agent-supervisor/deployment.md`,
  trustBoundary: `${GITHUB_REPOSITORY_URL}/blob/main/docs/agent-supervisor/trust-boundary.md`,
  m5Runbook: `${GITHUB_REPOSITORY_URL}/blob/main/docs/agent-supervisor/m5-live-runbook.md`
} as const;
