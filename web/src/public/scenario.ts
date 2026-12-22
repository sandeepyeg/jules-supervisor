export interface DemoCheck {
  checkKey: string;
  required: boolean;
  status: 'passed' | 'failed';
  detail: string;
  log: string;
}

export interface DemoDiffFile {
  path: string;
  binary?: boolean;
  diff: string;
}

export interface DemoAttempt {
  id: 'attempt-1' | 'attempt-2' | 'attempt-3';
  label: string;
  attempt: number;
  parentAttempt: number | null;
  title: string;
  status: 'blocked' | 'review_ready';
  outcome: string;
  blockedReason: string | null;
  checks: DemoCheck[];
  files: DemoDiffFile[];
  changedFiles: string[];
  events: Array<{ time: string; label: string; detail: string; technical?: string }>;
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
  instructions: 'Add contactPreference to the synthetic permit response and keep the response fixture aligned with the API contract.',
  acceptanceCriteria: [
    'buildPermitResponse returns permitType and contactPreference.',
    'The ordinary unit test passes.',
    'The response fixture matches the actual corrected response and openapi.json.'
  ],
  approvedPaths: ['src/form.js', 'fixtures/api-responses.json'],
  attempts: {
    blocked: {
      id: 'attempt-1',
      label: 'Failed check',
      attempt: 1,
      parentAttempt: null,
      title: 'Add contact preference to permit response',
      status: 'blocked',
      outcome: 'The ordinary test passed, but the API response contract check failed: contactPreference is missing from the response fixture.',
      blockedReason: 'The API response is missing contactPreference. Update the application response and fixture, then rerun checks.',
      checks: [
        {
          checkKey: 'tests',
          required: true,
          status: 'passed',
          detail: 'Ordinary unit test passed',
          log: 'synthetic permit unit test passed'
        },
        {
          checkKey: 'api-contract',
          required: true,
          status: 'failed',
          detail: 'fixtures/api-responses.json is missing required property contactPreference',
          log: 'POST /permits 201\n- body.contactPreference: required property is missing\nOpenAPI: openapi.json'
        }
      ],
      files: [
        {
          path: 'src/form.js',
          diff: `diff --git a/src/form.js b/src/form.js
--- a/src/form.js
+++ b/src/form.js
@@ -1,3 +1,4 @@
-export function buildPermitResponse(permitType = 'residential') {
-  return { permitType };
+export function buildPermitResponse(permitType = 'residential', contactPreference = 'email') {
+  return { permitType };
 }`
        }
      ],
      changedFiles: ['src/form.js'],
      events: [
        { time: '10:00', label: 'Task queued (attempt 1)', detail: 'Fictional demo task started.', technical: 'run.queued' },
        { time: '10:01', label: 'Agent started working', detail: 'Bounded synthetic checkout.', technical: 'run.running' },
        { time: '10:03', label: 'Ordinary tests passed', detail: 'tests check passed.', technical: 'check.passed · tests' },
        { time: '10:03', label: 'API contract check failed', detail: 'contactPreference missing from the response fixture.', technical: 'check.failed · api-contract · checks_failed' },
        { time: '10:04', label: 'Attempt marked as needing a correction', detail: 'Publication is blocked until fresh checks pass.', technical: 'run.blocked' }
      ]
    } as DemoAttempt,
    corrected: {
      id: 'attempt-2',
      label: 'Corrected review',
      attempt: 2,
      parentAttempt: 1,
      title: 'Add contact preference to permit response',
      status: 'review_ready',
      outcome: 'The corrected application response and fixture now match openapi.json. Both required checks passed for this candidate.',
      blockedReason: null,
      checks: [
        {
          checkKey: 'tests',
          required: true,
          status: 'passed',
          detail: 'Ordinary unit test passed',
          log: 'synthetic permit unit test passed'
        },
        {
          checkKey: 'api-contract',
          required: true,
          status: 'passed',
          detail: 'Validated 1 response fixture against openapi.json. Literal text <script>alert("demo")</script> is displayed as plain text.',
          log: 'Validated 1 response fixture against openapi.json\nLiteral text: <script>alert("demo")</script>\nPOST /permits 201: schema valid'
        }
      ],
      files: [
        {
          path: 'fixtures/api-responses.json',
          diff: `diff --git a/fixtures/api-responses.json b/fixtures/api-responses.json
--- a/fixtures/api-responses.json
+++ b/fixtures/api-responses.json
@@ -1,10 +1,11 @@
 {
   "responses": [
     {
       "method": "post",
       "path": "/permits",
       "status": 201,
-      "body": { "permitType": "residential" }
+      "body": { "permitType": "residential", "contactPreference": "email" },
+      "note": "Literal <b>markup</b> stays plain text and this deliberately long line checks horizontal scrolling inside the code panel without widening the page."
     }
   ]
 }`
        },
        {
          binary: false,
          path: 'src/form.js',
          diff: `diff --git a/src/form.js b/src/form.js
--- a/src/form.js
+++ b/src/form.js
@@ -1,3 +1,4 @@
-export function buildPermitResponse(permitType = 'residential') {
-  return { permitType };
+export function buildPermitResponse(permitType = 'residential', contactPreference = 'email') {
+  return { permitType, contactPreference };
 }`
        },
        {
          path: 'assets/synthetic-sample.bin',
          binary: true,
          diff: ''
        },
        {
          path: 'docs/demo-placeholder.md',
          binary: false,
          diff: ''
        }
      ],
      changedFiles: ['fixtures/api-responses.json', 'src/form.js', 'assets/synthetic-sample.bin', 'docs/demo-placeholder.md'],
      events: [
        { time: '10:10', label: 'Corrected attempt queued (attempt 2)', detail: 'Preserves attempt 1 in history.', technical: 'run.queued' },
        { time: '10:11', label: 'Agent started working', detail: 'Updated the application and fixture together.', technical: 'run.running' },
        { time: '10:15', label: 'Candidate patch ready for checks', detail: 'Checks run in a fresh verification checkout.', technical: 'run.verifying' },
        { time: '10:16', label: 'Ordinary tests passed', detail: 'tests check passed.', technical: 'check.passed · tests' },
        { time: '10:16', label: 'API contract check passed', detail: 'Validated 1 response fixture against openapi.json.', technical: 'check.passed · api-contract' },
        { time: '10:16', label: 'Checks completed — ready for human review', detail: 'Checks passing is not human approval.', technical: 'run.review_ready' }
      ]
    } as DemoAttempt
  }
};

export const demoScenarioNotice = 'Interactive demo · fictional data · no live execution';
