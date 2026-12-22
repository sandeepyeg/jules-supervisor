import { demoScenario, type DemoCheck, type DemoDiffFile } from './scenario';

export const DEMO_STAGES = ['task', 'changes', 'checks', 'review', 'draft'] as const;
export type DemoStage = (typeof DEMO_STAGES)[number];
export const DEMO_STAGE_LABELS: Record<DemoStage, string> = {
  task: 'Task',
  changes: 'Changes',
  checks: 'Checks',
  review: 'Review',
  draft: 'Draft'
};

export type DemoPreference = 'email' | 'phone';
export type DemoCheckRun = 'not_run' | 'passed' | 'failed';

export interface DemoCandidate {
  candidate: number;
  attempt: number;
  parentAttempt: number | null;
  preference: DemoPreference;
  /** Application and fixture were corrected together. A fixture-only edit is never represented as corrected. */
  corrected: boolean;
  checkRun: DemoCheckRun;
  approved: boolean;
  draftCreated: boolean;
}

export interface DemoState {
  stage: DemoStage;
  candidates: DemoCandidate[];
  announcement: string;
  lastAction: string;
}

export type DemoAction =
  | { type: 'inspectStage'; stage: DemoStage }
  | { type: 'applyCorrection' }
  | { type: 'runChecks' }
  | { type: 'approve' }
  | { type: 'createDraft' }
  | { type: 'changeCandidate' }
  | { type: 'reset' };

const STAGE_NAMES: Record<DemoStage, string> = {
  task: 'Task',
  changes: 'Changes',
  checks: 'Checks',
  review: 'Review',
  draft: 'Draft'
};

export function demoStageFromQuery(value: unknown): DemoStage {
  return typeof value === 'string' && (DEMO_STAGES as readonly string[]).includes(value)
    ? (value as DemoStage)
    : 'task';
}

function initialCandidate(): DemoCandidate {
  return {
    candidate: 1,
    attempt: 1,
    parentAttempt: null,
    preference: 'email',
    corrected: false,
    checkRun: 'not_run',
    approved: false,
    draftCreated: false
  };
}

export function createInitialDemoState(stage: DemoStage = 'task', announcement = 'Attempt 1 proposed for inspection. No checks, approval or simulated draft exist yet.'): DemoState {
  return {
    stage,
    candidates: [initialCandidate()],
    announcement,
    lastAction: 'init'
  };
}

export function currentCandidate(state: DemoState): DemoCandidate {
  return state.candidates[state.candidates.length - 1];
}

function withCurrent(state: DemoState, current: DemoCandidate, patch: Partial<DemoCandidate>, announcement: string, lastAction: string): DemoState {
  const candidates = [...state.candidates];
  candidates[candidates.length - 1] = { ...current, ...patch };
  return { ...state, candidates, announcement, lastAction };
}

function formatPreference(value: DemoPreference): string {
  return value === 'email' ? 'email' : 'phone';
}

export function candidateResponseText(candidate: DemoCandidate): string {
  return candidate.corrected
    ? `{\n  "permitType": "residential",\n  "contactPreference": "${candidate.preference}"\n}`
    : `{\n  "permitType": "residential"\n}`;
}

export function candidateChecks(candidate: DemoCandidate): DemoCheck[] {
  const notRun = candidate.checkRun === 'not_run';
  const contractPassed = candidate.corrected;
  return [
    {
      checkKey: 'tests',
      required: true,
      status: notRun ? 'not_run' : 'passed',
      detail: notRun ? 'Not run yet.' : 'Ordinary unit test passed.',
      log: notRun ? 'Run the scripted sample checks to see this output.' : 'synthetic permit unit test passed'
    },
    {
      checkKey: 'api-contract',
      required: true,
      status: notRun ? 'not_run' : contractPassed ? 'passed' : 'failed',
      detail: notRun
        ? 'Not run yet.'
        : contractPassed
          ? 'Validated 1 response fixture against openapi.json.'
          : 'fixtures/api-responses.json is missing required property contactPreference',
      log: notRun
        ? 'Run the scripted sample checks to see this output.'
        : contractPassed
          ? 'Validated 1 response fixture against openapi.json.\nPOST /permits 201: schema valid'
          : 'POST /permits 201\n- body.contactPreference: required property is missing\nOpenAPI: openapi.json'
    }
  ];
}

export function candidateFiles(candidate: DemoCandidate): DemoDiffFile[] {
  const formDiff = candidate.corrected
    ? `diff --git a/src/form.js b/src/form.js
--- a/src/form.js
+++ b/src/form.js
@@ -1,3 +1,4 @@
-export function buildPermitResponse(permitType = 'residential') {
-  return { permitType };
+export function buildPermitResponse(permitType = 'residential', contactPreference = '${candidate.preference}') {
+  return { permitType, contactPreference };
 }`
    : `diff --git a/src/form.js b/src/form.js
--- a/src/form.js
+++ b/src/form.js
@@ -1,3 +1,4 @@
-export function buildPermitResponse(permitType = 'residential') {
-  return { permitType };
+export function buildPermitResponse(permitType = 'residential', contactPreference = 'email') {
+  return { permitType };
 }`;
  const files: DemoDiffFile[] = [
    {
      path: 'src/form.js',
      summary: candidate.corrected
        ? `buildPermitResponse returns contactPreference: "${candidate.preference}".`
        : 'Accepts contactPreference but still returns only permitType.',
      diff: formDiff
    }
  ];
  if (candidate.corrected) {
    files.push({
      path: 'fixtures/api-responses.json',
      summary: `Fixture body records contactPreference: "${candidate.preference}" to match the application response.`,
      diff: `diff --git a/fixtures/api-responses.json b/fixtures/api-responses.json
--- a/fixtures/api-responses.json
+++ b/fixtures/api-responses.json
@@ -1,8 +1,8 @@
 {
   "responses": [
     {
       "method": "post",
       "path": "/permits",
       "status": 201,
-      "body": { "permitType": "residential" }
+      "body": { "permitType": "residential", "contactPreference": "${candidate.preference}" }
     }
   ]
 }`
    });
  }
  return files;
}

export function changedFilesForCandidate(candidate: DemoCandidate): string[] {
  return candidateFiles(candidate).map(file => file.path);
}

export function canApprove(state: DemoState): boolean {
  const current = currentCandidate(state);
  return current.corrected && current.checkRun === 'passed' && !current.approved;
}

export function isApproved(state: DemoState): boolean {
  const current = currentCandidate(state);
  return current.corrected && current.checkRun === 'passed' && current.approved;
}

export function canCreateDraft(state: DemoState): boolean {
  return isApproved(state) && !currentCandidate(state).draftCreated;
}

export function publishBlockedReason(state: DemoState): string | null {
  const current = currentCandidate(state);
  if (current.checkRun === 'failed') {
    return 'Publication blocked: the required API-contract check failed for this candidate; apply the predefined application-and-fixture correction and rerun checks.';
  }
  if (!current.corrected) {
    return 'Publication blocked: apply the predefined application-and-fixture correction and pass fresh checks first.';
  }
  if (current.checkRun === 'not_run') {
    return 'Publication blocked: scripted sample checks have not passed for this candidate.';
  }
  if (!current.approved) {
    return 'Publication blocked: approve this exact sample candidate before creating a draft.';
  }
  if (current.draftCreated) {
    return 'A simulated draft already exists for this candidate; duplicate publication is not created.';
  }
  return null;
}

export function candidateStatusLabel(candidate: DemoCandidate): string {
  if (candidate.checkRun === 'failed') return 'Blocked — contract check failed';
  if (!candidate.corrected) return candidate.checkRun === 'not_run' ? 'Proposed change — checks not run' : 'Proposed change';
  if (candidate.checkRun === 'not_run') return 'Corrected candidate — checks not run';
  if (!candidate.approved) return 'Checks passed — approval required';
  if (!candidate.draftCreated) return 'Approved for this candidate';
  return 'Simulated draft created';
}

export function candidateHistoryLabel(candidate: DemoCandidate): string {
  if (candidate.checkRun === 'failed') return 'Blocked — API-contract check failed; publication not allowed';
  if (!candidate.corrected) {
    return candidate.checkRun === 'not_run' ? 'Proposed incomplete application change; checks not run' : 'Proposed incomplete application change';
  }
  if (candidate.checkRun === 'not_run') return 'Corrected application and fixture; fresh checks not run';
  if (!candidate.approved) return 'Fresh checks passed for this candidate; approval not given';
  if (!candidate.draftCreated) return 'Approved for this candidate; simulated draft not created';
  return 'Approved and simulated draft created for this candidate';
}

export function reduceDemoState(state: DemoState, action: DemoAction): DemoState {
  const current = currentCandidate(state);
  switch (action.type) {
    case 'inspectStage': {
      if (!(DEMO_STAGES as readonly string[]).includes(action.stage)) return state;
      return {
        ...state,
        stage: action.stage,
        lastAction: 'inspectStage',
        announcement: `${STAGE_NAMES[action.stage]} stage selected. Inspecting a stage does not run checks, approve or publish.`
      };
    }
    case 'applyCorrection': {
      if (current.corrected) {
        return {
          ...state,
          lastAction: 'applyCorrection:noop',
          announcement: 'The predefined application-and-fixture correction is already applied to this candidate.'
        };
      }
      const corrected: DemoCandidate = {
        candidate: current.candidate + 1,
        attempt: current.attempt + 1,
        parentAttempt: current.attempt,
        preference: current.preference,
        corrected: true,
        checkRun: 'not_run',
        approved: false,
        draftCreated: false
      };
      return {
        ...state,
        stage: 'changes',
        candidates: [...state.candidates, corrected],
        lastAction: 'applyCorrection',
        announcement: `Predefined correction applied to src/form.js and fixtures/api-responses.json as attempt ${corrected.attempt}. Changing only the fixture would not prove the application was fixed. Run fresh sample checks next.`
      };
    }
    case 'runChecks': {
      const status: DemoCheckRun = current.corrected ? 'passed' : 'failed';
      const next = withCurrent(
        state,
        current,
        { checkRun: status },
        current.corrected
          ? `Scripted sample checks passed for candidate ${current.candidate}. Human approval is still required.`
          : `Scripted sample checks failed for candidate ${current.candidate}: ordinary tests passed, but the API-contract check failed. Publication is blocked.`,
        'runChecks'
      );
      return next;
    }
    case 'approve': {
      if (!canApprove(state)) {
        return {
          ...state,
          lastAction: 'approve:blocked',
          announcement: current.approved
            ? 'This sample candidate is already approved. Creating a draft is a separate action.'
            : publishBlockedReason(state) || 'Approval requires passing checks for this sample candidate.'
        };
      }
      return withCurrent(
        state,
        current,
        { approved: true },
        `Simulated approval recorded for candidate ${current.candidate} only. Creating a draft is a separate action.`,
        'approve'
      );
    }
    case 'createDraft': {
      if (!canCreateDraft(state)) {
        return {
          ...state,
          lastAction: 'createDraft:blocked',
          announcement: publishBlockedReason(state) || 'A simulated draft requires passing checks and explicit approval for this candidate.'
        };
      }
      return withCurrent(
        state,
        current,
        { draftCreated: true },
        `Simulated draft created for candidate ${current.candidate}. No GitHub request was sent and nothing was merged.`,
        'createDraft'
      );
    }
    case 'changeCandidate': {
      if (!current.approved) {
        return {
          ...state,
          lastAction: 'changeCandidate:blocked',
          announcement: 'Try a changed sample only after approving the current candidate. Inspection and checks do not grant approval.'
        };
      }
      const preference: DemoPreference = current.preference === 'email' ? 'phone' : 'email';
      const next: DemoCandidate = {
        candidate: current.candidate + 1,
        attempt: current.attempt + 1,
        parentAttempt: current.attempt,
        preference,
        corrected: true,
        checkRun: 'not_run',
        approved: false,
        draftCreated: false
      };
      return {
        ...state,
        stage: 'changes',
        candidates: [...state.candidates, next],
        lastAction: 'changeCandidate',
        announcement: `Candidate ${next.candidate} now uses contactPreference "${formatPreference(preference)}". Previous approval and draft evidence no longer apply; run fresh checks and approve again.`
      };
    }
    case 'reset':
      return createInitialDemoState('task', 'Sample reset to attempt 1. No checks, approval, draft or stored data remain.');
    default:
      return state;
  }
}

const TIMELINE_BASE = Date.parse('2026-12-22T10:10:00.000Z');
const TIMELINE_CHECKS_DELAY_MS = 6 * 60 * 1000 + 45 * 1000;
const TIMELINE_APPROVAL_DELAY_MS = 12 * 60 * 1000;
const TIMELINE_DRAFT_DELAY_MS = 14 * 60 * 1000;
export const DEMO_CANDIDATE_INTERVAL_MS = 17 * 60 * 1000;

export interface DemoCandidateTimeline {
  changedAt: string | null;
  checksCompletedAt: string | null;
  approvedAt: string | null;
  draftedAt: string | null;
}

/**
 * Each candidate/attempt gets its own coherent fictional timeline.
 * Candidate 2 matches the original scenario timestamps; later candidates advance by 17 minutes.
 */
export function demoTimelineForCandidate(candidate: DemoCandidate): DemoCandidateTimeline {
  if (candidate.candidate === 1) {
    return {
      changedAt: null,
      checksCompletedAt: candidate.checkRun === 'failed' ? '2026-12-22T10:04:30.000Z' : null,
      approvedAt: null,
      draftedAt: null
    };
  }
  const changed = TIMELINE_BASE + (candidate.candidate - 2) * DEMO_CANDIDATE_INTERVAL_MS;
  return {
    changedAt: new Date(changed).toISOString(),
    checksCompletedAt: candidate.checkRun === 'not_run' ? null : new Date(changed + TIMELINE_CHECKS_DELAY_MS).toISOString(),
    approvedAt: candidate.approved ? new Date(changed + TIMELINE_APPROVAL_DELAY_MS).toISOString() : null,
    draftedAt: candidate.draftCreated ? new Date(changed + TIMELINE_DRAFT_DELAY_MS).toISOString() : null
  };
}

export function approvedScopeIncludesCandidate(candidate: DemoCandidate): boolean {
  return changedFilesForCandidate(candidate).every(file => demoScenario.approvedPaths.includes(file));
}
