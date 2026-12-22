import { describe, expect, it } from 'vitest';
import { demoScenario } from '../src/public/scenario';
import {
  approvedScopeIncludesCandidate,
  canApprove,
  canCreateDraft,
  candidateChecks,
  candidateFiles,
  candidateHistoryLabel,
  changedFilesForCandidate,
  createInitialDemoState,
  currentCandidate,
  demoStageFromQuery,
  demoTimelineForCandidate,
  isApproved,
  publishBlockedReason,
  reduceDemoState,
  type DemoAction,
  type DemoState
} from '../src/public/demoMachine';

const approvedPaths = [...demoScenario.approvedPaths];

function run(state: DemoState, ...actions: DemoAction[]): DemoState {
  return actions.reduce((current, action) => reduceDemoState(current, action), state);
}

function correctedPassingState(): DemoState {
  return run(
    createInitialDemoState(),
    { type: 'applyCorrection' },
    { type: 'runChecks' }
  );
}

function approvedState(): DemoState {
  return run(correctedPassingState(), { type: 'approve' });
}

function draftState(): DemoState {
  return run(approvedState(), { type: 'createDraft' });
}

describe('Public demo state machine and scenario scope', () => {
  it('keeps every primary sample file within the declared approved scope and removes edge fixtures from the story', () => {
    const initial = createInitialDemoState();
    const corrected = run(initial, { type: 'applyCorrection' });
    const readyForReview = run(corrected, { type: 'runChecks' });
    const changed = run(draftState(), { type: 'changeCandidate' });
    for (const state of [initial, corrected, readyForReview, changed]) {
      const candidate = currentCandidate(state);
      expect(approvedScopeIncludesCandidate(candidate)).toBe(true);
      for (const file of changedFilesForCandidate(candidate)) {
        expect(approvedPaths).toContain(file);
      }
      expect(candidateFiles(candidate).some(file => file.binary)).toBe(false);
      expect(candidateFiles(candidate).every(file => file.diff.length > 0)).toBe(true);
      expect(candidateFiles(candidate).every(file => !file.diff.includes('<script') && !file.diff.includes('<b>'))).toBe(true);
    }
    const initialFiles = candidateFiles(currentCandidate(initial));
    expect(initialFiles.map(file => file.path)).toEqual(['src/form.js']);
    const correctedFiles = candidateFiles(currentCandidate(corrected));
    expect(correctedFiles.map(file => file.path).sort()).toEqual([...approvedPaths].sort());
    expect(correctedFiles.find(file => file.path === 'src/form.js')?.diff).toContain('contactPreference');
    expect(correctedFiles.find(file => file.path === 'fixtures/api-responses.json')?.diff).toContain('contactPreference');
    expect(correctedFiles.every(file => file.diff.length > 0)).toBe(true);
    expect(candidateFiles(currentCandidate(changed)).map(file => file.path).sort()).toEqual([...approvedPaths].sort());
  });

  it('does not treat a fixture-only edit as corrected application behaviour', () => {
    const initial = createInitialDemoState();
    const candidate = currentCandidate(initial);
    expect(candidate.corrected).toBe(false);
    expect(changedFilesForCandidate(candidate)).toEqual(['src/form.js']);
    expect(candidateFiles(candidate)[0].diff).toContain('return { permitType };');
    expect(candidateFiles(candidate).some(file => file.path === 'fixtures/api-responses.json')).toBe(false);
    const failed = reduceDemoState(initial, { type: 'runChecks' });
    expect(candidateChecks(currentCandidate(failed)).find(check => check.checkKey === 'api-contract')?.detail).toContain('missing required property contactPreference');

    const afterCorrection = reduceDemoState(initial, { type: 'applyCorrection' });
    const corrected = currentCandidate(afterCorrection);
    expect(corrected.corrected).toBe(true);
    expect(changedFilesForCandidate(corrected)).toEqual(expect.arrayContaining(approvedPaths));
    expect(candidateFiles(corrected).find(file => file.path === 'src/form.js')?.diff).toContain('return { permitType, contactPreference };');
  });

  it('blocks publication when the initial failed check has not been corrected', () => {
    const failed = reduceDemoState(createInitialDemoState(), { type: 'runChecks' });
    const candidate = currentCandidate(failed);
    expect(candidate.checkRun).toBe('failed');
    expect(candidateChecks(candidate).find(check => check.checkKey === 'tests')?.status).toBe('passed');
    expect(candidateChecks(candidate).find(check => check.checkKey === 'api-contract')?.status).toBe('failed');
    expect(canApprove(failed)).toBe(false);
    expect(canCreateDraft(failed)).toBe(false);
    expect(publishBlockedReason(failed)).toContain('API-contract check failed');

    const attemptedApprove = reduceDemoState(failed, { type: 'approve' });
    const attemptedDraft = reduceDemoState(failed, { type: 'createDraft' });
    expect(currentCandidate(attemptedApprove).approved).toBe(false);
    expect(currentCandidate(attemptedDraft).draftCreated).toBe(false);
    expect(attemptedApprove.candidates).toHaveLength(1);
  });

  it('applies the correction as a linked new attempt, runs fresh evidence, and retains history', () => {
    const initial = createInitialDemoState();
    const failed = reduceDemoState(initial, { type: 'runChecks' });
    const corrected = reduceDemoState(failed, { type: 'applyCorrection' });
    expect(corrected.stage).toBe('changes');
    expect(corrected.candidates).toHaveLength(2);
    expect(corrected.candidates[0]).toMatchObject({ attempt: 1, parentAttempt: null, checkRun: 'failed', approved: false, draftCreated: false });
    expect(currentCandidate(corrected)).toMatchObject({
      candidate: 2,
      attempt: 2,
      parentAttempt: 1,
      preference: 'email',
      corrected: true,
      checkRun: 'not_run',
      approved: false,
      draftCreated: false
    });
    const checked = reduceDemoState(corrected, { type: 'runChecks' });
    expect(currentCandidate(checked).checkRun).toBe('passed');
    expect(candidateChecks(currentCandidate(checked)).every(check => check.status === 'passed')).toBe(true);
    expect(canApprove(checked)).toBe(true);
    expect(isApproved(checked)).toBe(false);
    expect(candidateHistoryLabel(currentCandidate(checked))).toContain('approval not given');
    expect(candidateHistoryLabel(checked.candidates[0])).toContain('Blocked');
  });

  it('keeps approval and simulated draft creation as separate deliberate actions', () => {
    const ready = correctedPassingState();
    expect(canApprove(ready)).toBe(true);
    expect(canCreateDraft(ready)).toBe(false);
    const blockedDraft = reduceDemoState(ready, { type: 'createDraft' });
    expect(currentCandidate(blockedDraft).draftCreated).toBe(false);
    expect(blockedDraft.announcement).toContain('approve this exact sample candidate');

    const approved = reduceDemoState(ready, { type: 'approve' });
    expect(isApproved(approved)).toBe(true);
    expect(currentCandidate(approved).draftCreated).toBe(false);
    expect(canCreateDraft(approved)).toBe(true);
    const drafted = reduceDemoState(approved, { type: 'createDraft' });
    expect(currentCandidate(drafted).draftCreated).toBe(true);
    expect(drafted.announcement).toContain('No GitHub request was sent');
    const duplicate = reduceDemoState(drafted, { type: 'createDraft' });
    expect(duplicate.candidates).toEqual(drafted.candidates);
  });

  it('invalidates approval and requires fresh checks when the candidate changes', () => {
    const drafted = draftState();
    const changed = reduceDemoState(drafted, { type: 'changeCandidate' });
    expect(changed.stage).toBe('changes');
    expect(changed.candidates).toHaveLength(3);
    expect(changed.candidates[1]).toMatchObject({ candidate: 2, preference: 'email', approved: true, draftCreated: true, checkRun: 'passed' });
    expect(currentCandidate(changed)).toMatchObject({
      candidate: 3,
      attempt: 3,
      parentAttempt: 2,
      preference: 'phone',
      corrected: true,
      checkRun: 'not_run',
      approved: false,
      draftCreated: false
    });
    expect(changed.announcement).toContain('Previous approval and draft evidence no longer apply');
    expect(candidateFiles(currentCandidate(changed)).every(file => file.diff.includes('phone'))).toBe(true);
    expect(approvedScopeIncludesCandidate(currentCandidate(changed))).toBe(true);
    expect(canApprove(changed)).toBe(false);
    expect(publishBlockedReason(changed)).toContain('checks have not passed');
    const blockedApprove = reduceDemoState(changed, { type: 'approve' });
    expect(currentCandidate(blockedApprove).approved).toBe(false);
    const fresh = reduceDemoState(changed, { type: 'runChecks' });
    expect(currentCandidate(fresh).checkRun).toBe('passed');
    const freshApproval = reduceDemoState(fresh, { type: 'approve' });
    expect(currentCandidate(freshApproval).approved).toBe(true);
    const freshDraft = reduceDemoState(freshApproval, { type: 'createDraft' });
    expect(currentCandidate(freshDraft).draftCreated).toBe(true);
    expect(freshDraft.candidates).toHaveLength(3);
  });

  it('allows stage inspection without side effects and rejects change attempts before approval', () => {
    const drafted = draftState();
    for (const stage of ['task', 'changes', 'checks', 'review', 'draft'] as const) {
      const inspected = reduceDemoState(drafted, { type: 'inspectStage', stage });
      expect(inspected.stage).toBe(stage);
      expect(inspected.candidates).toEqual(drafted.candidates);
      expect(inspected.announcement).toContain('does not run checks, approve or publish');
    }
    const ready = correctedPassingState();
    const changeBeforeApproval = reduceDemoState(ready, { type: 'changeCandidate' });
    expect(changeBeforeApproval.candidates).toEqual(ready.candidates);
    expect(changeBeforeApproval.announcement).toContain('only after approving');
  });

  it('handles rapid duplicate actions idempotently and resets cleanly', () => {
    const initial = createInitialDemoState();
    const doubleCorrection = run(initial, { type: 'applyCorrection' }, { type: 'applyCorrection' });
    expect(doubleCorrection.candidates).toHaveLength(2);
    const checkedTwice = run(doubleCorrection, { type: 'runChecks' }, { type: 'runChecks' });
    expect(checkedTwice.candidates).toHaveLength(2);
    const approvedTwice = run(checkedTwice, { type: 'approve' }, { type: 'approve' });
    expect(approvedTwice.candidates).toHaveLength(2);
    expect(currentCandidate(approvedTwice).approved).toBe(true);
    const draftedTwice = run(approvedTwice, { type: 'createDraft' }, { type: 'createDraft' });
    expect(draftedTwice.candidates).toHaveLength(2);
    expect(currentCandidate(draftedTwice).draftCreated).toBe(true);
    const changedTwice = run(draftedTwice, { type: 'changeCandidate' }, { type: 'changeCandidate' });
    expect(changedTwice.candidates).toHaveLength(3);
    expect(currentCandidate(changedTwice).candidate).toBe(3);

    const reset = reduceDemoState(changedTwice, { type: 'reset' });
    expect(reset.stage).toBe('task');
    expect(reset.candidates).toEqual(initial.candidates);
    expect(reset.announcement).toContain('Sample reset');
  });

  it('uses a coherent per-candidate simulated timeline across repeated candidate changes', () => {
    let state = reduceDemoState(createInitialDemoState(), { type: 'runChecks' });
    const blocked = demoTimelineForCandidate(currentCandidate(state));
    expect(blocked.checksCompletedAt).toBe('2026-12-22T10:04:30.000Z');
    const orderedTimes: number[] = [Date.parse(blocked.checksCompletedAt!)];
    state = reduceDemoState(state, { type: 'applyCorrection' });

    for (let candidateNumber = 2; candidateNumber <= 4; candidateNumber += 1) {
      state = reduceDemoState(state, { type: 'runChecks' });
      const passed = demoTimelineForCandidate(currentCandidate(state));
      state = reduceDemoState(state, { type: 'approve' });
      const approved = demoTimelineForCandidate(currentCandidate(state));
      state = reduceDemoState(state, { type: 'createDraft' });
      const drafted = demoTimelineForCandidate(currentCandidate(state));

      expect(passed.changedAt).toBeTruthy();
      expect(passed.checksCompletedAt).toBeTruthy();
      expect(approved.approvedAt).toBeTruthy();
      expect(drafted.draftedAt).toBeTruthy();
      for (const timestamp of [passed.changedAt, passed.checksCompletedAt, approved.approvedAt, drafted.draftedAt]) {
        orderedTimes.push(Date.parse(timestamp!));
      }
      if (candidateNumber === 2) {
        expect(passed.changedAt).toBe('2026-12-22T10:10:00.000Z');
        expect(passed.checksCompletedAt).toBe('2026-12-22T10:16:45.000Z');
        expect(approved.approvedAt).toBe('2026-12-22T10:22:00.000Z');
        expect(drafted.draftedAt).toBe('2026-12-22T10:24:00.000Z');
      }
      if (candidateNumber === 3) {
        expect(passed.changedAt).toBe('2026-12-22T10:27:00.000Z');
        expect(passed.checksCompletedAt).toBe('2026-12-22T10:33:45.000Z');
        expect(approved.approvedAt).toBe('2026-12-22T10:39:00.000Z');
        expect(drafted.draftedAt).toBe('2026-12-22T10:41:00.000Z');
      }
      if (candidateNumber === 4) {
        expect(passed.changedAt).toBe('2026-12-22T10:44:00.000Z');
        expect(passed.checksCompletedAt).toBe('2026-12-22T10:50:45.000Z');
      }
      if (candidateNumber < 4) state = reduceDemoState(state, { type: 'changeCandidate' });
    }
    for (let index = 1; index < orderedTimes.length; index += 1) {
      expect(orderedTimes[index], `timeline entry ${index}`).toBeGreaterThan(orderedTimes[index - 1]);
    }
  });

  it('normalizes stage query parameters with a safe task default', () => {
    expect(demoStageFromQuery('changes')).toBe('changes');
    expect(demoStageFromQuery('draft')).toBe('draft');
    expect(demoStageFromQuery('unknown')).toBe('task');
    expect(demoStageFromQuery(['review'])).toBe('task');
    expect(demoStageFromQuery(undefined)).toBe('task');
  });

  it('exposes explicit candidate stage labels and no unsafe publish shortcut', () => {
    expect(candidateChecks(currentCandidate(createInitialDemoState())).every(check => check.status === 'not_run')).toBe(true);
    expect(publishBlockedReason(createInitialDemoState())).toContain('apply the predefined application-and-fixture correction');
    const failed = reduceDemoState(createInitialDemoState(), { type: 'runChecks' });
    expect(publishBlockedReason(failed)).toContain('API-contract');
    const passedUnapproved = correctedPassingState();
    expect(publishBlockedReason(passedUnapproved)).toContain('approve this exact sample candidate');
    expect(publishBlockedReason(approvedState())).toBeNull();
    expect(publishBlockedReason(draftState())).toContain('duplicate publication is not created');
  });
});
