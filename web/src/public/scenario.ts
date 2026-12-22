export interface DemoCheck {
  checkKey: string;
  required: boolean;
  status: 'not_run' | 'passed' | 'failed';
  detail: string;
  log: string;
}

export interface DemoDiffFile {
  path: string;
  binary?: boolean;
  diff: string;
  summary?: string;
}

export const demoTimestamps = {
  blockedCompletedAt: '2026-12-22T10:04:30.000Z',
  correctedCompletedAt: '2026-12-22T10:16:45.000Z',
  simulatedApprovedAt: '2026-12-22T10:22:00.000Z',
  simulatedPublishedAt: '2026-12-22T10:24:00.000Z',
  candidateChangedAt: '2026-12-22T10:27:00.000Z'
};

export const demoScenario = {
  title: 'Add contact preference to a synthetic permit response',
  repositoryLabel: 'synthetic/permits',
  targetBranch: 'feature/phase-10',
  instructions: 'Add contactPreference to the synthetic permit response and keep the response fixture aligned with the API contract.',
  acceptanceCriteria: [
    'buildPermitResponse returns permitType and contactPreference.',
    'The ordinary unit test passes.',
    'The response fixture matches the actual corrected response and openapi.json.'
  ],
  approvedPaths: ['src/form.js', 'fixtures/api-responses.json']
};

export const demoScenarioNotice = 'Interactive demo · fictional data · no live execution';
