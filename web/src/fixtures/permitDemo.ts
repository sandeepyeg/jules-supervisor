import type { DemoAttempt, Publication, RunEvent, RunSummary, TaskContract } from '../types';

const repositoryId = 'example/permits';
const taskReference = 'permit-contact-preference';

const taskContract: TaskContract = {
  contractVersion: 1,
  repositoryId,
  taskReference,
  issueReference: `${repositoryId}#42`,
  issueSnapshot: {
    url: `https://github.com/${repositoryId}/issues/42`,
    title: 'Add contact preference to the permit form',
    body: 'Applicants should choose how the city contacts them about a permit application. Keep the response compatible with the public OpenAPI contract.',
    fetchedAt: '2026-12-18T16:20:00.000Z'
  },
  acceptanceCriteria: [
    'Add a contact preference field to the permit form',
    'Accept only email or phone as the contact preference',
    'Keep the permit response valid against the OpenAPI contract'
  ],
  approvedScope: {
    summary: 'Permit form validation and API response fixture',
    paths: ['src/forms/permitForm.ts', 'fixtures/permit-response.json'],
    outOfScope: ['billing', 'authentication']
  },
  checkProfile: { id: 'node-api', version: 1 },
  baseCommit: '4f6a1c2d9e8b7a6f5e4d3c2b1a0f9e8d7c6b5a40',
  instructions: 'Keep the change focused; do not change unrelated form behavior.'
};

function makeEvents(runId: number, types: string[]): RunEvent[] {
  return types.map((type, index) => ({
    id: runId * 100 + index + 1,
    runId,
    seq: index + 1,
    type,
    payload: null,
    createdAt: `2026-12-18T16:${String(21 + index).padStart(2, '0')}:00.000Z`
  }));
}

const firstRun: RunSummary = {
  id: 101,
  taskRef: taskReference,
  repositoryId,
  attempt: 1,
  parentRunId: null,
  status: 'blocked',
  runner: {
    id: 'claude_code',
    version: '2.1.295',
    selectionSource: 'repo_default'
  },
  taskContract,
  baseCommit: taskContract.baseCommit,
  resultCommit: null,
  patchDigest: 'sha256:demo-attempt-1-permit-form-patch',
  changedFiles: ['src/forms/permitForm.ts'],
  costUsd: 0.024,
  followUp: null,
  terminalReason: 'checks_failed',
  outcomeSummary: 'Added contact preference using the legacy permit_type response key.',
  question: null,
  createdAt: '2026-12-18T16:21:00.000Z',
  queuedAt: '2026-12-18T16:21:01.000Z',
  startedAt: '2026-12-18T16:21:02.000Z',
  verifyingAt: '2026-12-18T16:22:10.000Z',
  completedAt: '2026-12-18T16:22:12.000Z',
  updatedAt: '2026-12-18T16:22:12.000Z',
  heartbeatAt: null,
  leaseExpiresAt: null,
  cancelRequestedAt: null,
  reconciliation: null,
  checks: [
    {
      id: 1,
      runId: 101,
      checkKey: 'tests',
      required: true,
      status: 'passed',
      exitCode: 0,
      logExcerpt: 'PASS src/forms/permitForm.test.ts\nPASS src/api/permitResponse.test.ts',
      durationMs: 1840,
      candidateRevision: null,
      candidatePatchDigest: 'sha256:demo-attempt-1-permit-form-patch',
      createdAt: '2026-12-18T16:22:08.000Z'
    },
    {
      id: 2,
      runId: 101,
      checkKey: 'api-contract',
      required: true,
      status: 'failed',
      exitCode: 1,
      logExcerpt: 'fixtures/permit-response.json[0] POST /permits 201 body.permit_type: additional property is not allowed\nfixtures/permit-response.json[0] POST /permits 201 body.contactPreference: required property missing',
      durationMs: 112,
      candidateRevision: null,
      candidatePatchDigest: 'sha256:demo-attempt-1-permit-form-patch',
      createdAt: '2026-12-18T16:22:10.000Z'
    }
  ]
};

const secondRun: RunSummary = {
  ...firstRun,
  id: 102,
  attempt: 2,
  parentRunId: 101,
  status: 'review_ready',
  patchDigest: 'sha256:demo-attempt-2-permit-form-patch',
  changedFiles: ['src/forms/permitForm.ts', 'fixtures/permit-response.json'],
  costUsd: 0.019,
  terminalReason: null,
  outcomeSummary: 'Added contact preference and aligned the response fixture with the OpenAPI schema.',
  createdAt: '2026-12-18T16:31:00.000Z',
  queuedAt: '2026-12-18T16:31:01.000Z',
  startedAt: '2026-12-18T16:31:02.000Z',
  verifyingAt: '2026-12-18T16:32:08.000Z',
  completedAt: '2026-12-18T16:32:11.000Z',
  updatedAt: '2026-12-18T16:33:05.000Z',
  followUp: {
    previousAttempt: 1,
    previousSummary: 'Added contact preference using the legacy permit_type response key.',
    humanResponse: 'Use permitType and include contactPreference to match the OpenAPI response.',
    actor: 'operator-alice'
  },
  checks: [
    {
      id: 3,
      runId: 102,
      checkKey: 'tests',
      required: true,
      status: 'passed',
      exitCode: 0,
      logExcerpt: 'PASS src/forms/permitForm.test.ts\nPASS src/api/permitResponse.test.ts',
      durationMs: 1795,
      candidateRevision: null,
      candidatePatchDigest: 'sha256:demo-attempt-2-permit-form-patch',
      createdAt: '2026-12-18T16:32:06.000Z'
    },
    {
      id: 4,
      runId: 102,
      checkKey: 'api-contract',
      required: true,
      status: 'passed',
      exitCode: 0,
      logExcerpt: 'Validated 1 response fixture against openapi.json',
      durationMs: 96,
      candidateRevision: null,
      candidatePatchDigest: 'sha256:demo-attempt-2-permit-form-patch',
      createdAt: '2026-12-18T16:32:08.000Z'
    }
  ]
};

const firstEvents = makeEvents(101, [
  'run.created',
  'run.queued',
  'run.running',
  'runner.started',
  'runner.message',
  'runner.file_change',
  'runner.completed',
  'runner.result',
  'check.result',
  'check.result',
  'run.blocked'
]);
firstEvents[0].payload = { runnerId: 'claude_code', runnerVersion: '2.1.295', selectionSource: 'repo_default', attempt: 1 };
firstEvents[3].payload = { purpose: 'normalized progress', tool: 'Edit', path: 'src/forms/permitForm.ts' };
firstEvents[4].payload = { text: 'Added contact preference to the permit form.' };
firstEvents[8].payload = { checkKey: 'tests', status: 'passed' };
firstEvents[9].payload = { checkKey: 'api-contract', status: 'failed', reason: 'response fixture diverges from OpenAPI schema' };
firstEvents[10].payload = { gateCode: 'checks_failed', reasons: ['failed:api-contract:failed'] };

const secondEvents = makeEvents(102, [
  'run.created',
  'run.queued',
  'run.running',
  'runner.started',
  'runner.message',
  'runner.file_change',
  'runner.file_change',
  'runner.completed',
  'runner.result',
  'check.result',
  'check.result',
  'run.review_ready',
  'review.approved',
  'publication.draft_created'
]);
secondEvents[0].payload = { runnerId: 'claude_code', runnerVersion: '2.1.295', selectionSource: 'repo_default', attempt: 2 };
secondEvents[3].payload = { purpose: 'normalized progress', tool: 'Edit', path: 'src/forms/permitForm.ts' };
secondEvents[4].payload = { text: 'Aligned the permit response key and added contactPreference.' };
secondEvents[9].payload = { checkKey: 'tests', status: 'passed' };
secondEvents[10].payload = { checkKey: 'api-contract', status: 'passed' };
secondEvents[11].payload = { gateCode: 'ready', candidatePatchDigest: 'sha256:demo-attempt-2-permit-form-patch' };
secondEvents[12].payload = { actor: 'reviewer-bob', candidatePatchDigest: 'sha256:demo-attempt-2-permit-form-patch' };
secondEvents[13].payload = { prNumber: 17, baseBranch: 'feature/phase-2', headBranch: 'feature/agent-supervisor-permit-102' };

const demoPublication: Publication = {
  id: 7,
  runId: 102,
  repositoryId,
  headBranch: 'feature/agent-supervisor-permit-102',
  baseBranch: 'feature/phase-2',
  title: 'Add contact preference to the permit form',
  body: 'Synthetic recorded draft PR for the Agent Supervisor public demo.',
  status: 'draft',
  prNumber: 17,
  prUrl: 'https://github.com/example/permits/pull/17',
  headSha: '7e6d5c4b3a291807f6e5d4c3b2a1908f7e6d5c4b',
  candidateRevision: null,
  candidatePatchDigest: secondRun.patchDigest,
  approvedBy: 'reviewer-bob',
  publishedBy: 'operator-alice',
  lastError: null,
  createdAt: '2026-12-18T16:33:00.000Z',
  updatedAt: '2026-12-18T16:33:05.000Z'
};

export const permitDemo = {
  label: 'Recorded run · synthetic data',
  title: 'Fictional permit-form walkthrough',
  description:
    'A recorded synthetic run where the first attempt adds the form field but diverges from the OpenAPI response contract. Independent checks block publication. A corrected second attempt passes and becomes a draft PR for human review.',
  task: taskContract,
  attempts: [
    {
      label: 'Attempt 1 · blocked by API contract check',
      run: firstRun,
      events: firstEvents,
      publication: null
    },
    {
      label: 'Attempt 2 · corrected and review ready',
      run: secondRun,
      events: secondEvents,
      publication: demoPublication
    }
  ] as DemoAttempt[]
};
