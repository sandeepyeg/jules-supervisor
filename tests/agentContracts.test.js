import '../src/core/env.js';
import test from 'node:test';
import assert from 'node:assert';
import {
  TASK_CONTRACT_VERSION,
  validateTaskContract,
  assertTaskContract,
  TaskContractError
} from '../src/agent/taskContract.js';
import {
  RUN_STATES,
  canTransition,
  assertTransition,
  RunTransitionError
} from '../src/agent/runStates.js';
import {
  validateRunnerAdapter,
  assertRunnerHandle,
  normalizeProgressEvent,
  normalizeRunnerResult,
  RunnerContractError
} from '../src/agent/runnerContract.js';

function makeTask(overrides = {}) {
  return {
    contractVersion: TASK_CONTRACT_VERSION,
    repositoryId: 'acme/permits',
    issueReference: 'acme/permits#42',
    acceptanceCriteria: ['Reject empty permit type', 'Keep OpenAPI response in sync'],
    approvedScope: {
      summary: 'Permit form validation and API response contract',
      paths: ['src/forms/', 'openapi.yaml']
    },
    checkProfile: { id: 'node-api', version: 1 },
    baseCommit: '45d04b4',
    ...overrides
  };
}

test('AS-04 public task contract is versioned and provider-agnostic', async (t) => {
  await t.test('accepts a valid versioned task input', () => {
    const result = validateTaskContract(makeTask());
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.contract.contractVersion, 1);
    assert.strictEqual(result.contract.repositoryId, 'acme/permits');
    assert.strictEqual(result.contract.issueReference, 'acme/permits#42');
    assert.deepStrictEqual(result.contract.acceptanceCriteria, [
      'Reject empty permit type',
      'Keep OpenAPI response in sync'
    ]);
    assert.deepStrictEqual(result.contract.checkProfile, { id: 'node-api', version: 1 });
    assert.strictEqual(result.contract.baseCommit, '45d04b4');
  });

  await t.test('supports internal tasks by default without a GitHub issue', () => {
    const internalInput = makeTask();
    delete internalInput.issueReference;
    internalInput.taskReference = 'permit-contact-preference';
    const result = validateTaskContract(internalInput);
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.contract.taskReference, 'permit-contact-preference');
    assert.strictEqual(result.contract.issueReference, null);

    const snapshotWithoutIssue = validateTaskContract({
      ...internalInput,
      issueSnapshot: { title: 'No linked issue' }
    });
    assert.strictEqual(snapshotWithoutIssue.ok, false);
    assert.ok(snapshotWithoutIssue.errors.some(error => error.includes('issueSnapshot')));
  });

  await t.test('accepts a linked or created GitHub issue with a snapshot', () => {
    const result = validateTaskContract(makeTask({
      taskReference: 'permit-contact-preference',
      issueReference: 'acme/permits#42',
      issueSnapshot: {
        url: 'https://github.com/acme/permits/issues/42',
        title: 'Add contact preference to permit form',
        body: 'Acceptance criteria...'
      }
    }));
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.contract.taskReference, 'permit-contact-preference');
    assert.strictEqual(result.contract.issueReference, 'acme/permits#42');
    assert.strictEqual(result.contract.issueSnapshot.title, 'Add contact preference to permit form');
  });

  await t.test('accepts explicit must-change, may-change, must-leave-alone and fixture coordination scope', () => {
    const result = validateTaskContract(makeTask({
      approvedScope: {
        summary: 'Permit form and fixture',
        paths: ['src/form.js', 'fixtures/api-responses.json'],
        mustChange: ['src/form.js'],
        mayChange: ['fixtures/api-responses.json'],
        mustLeaveAlone: ['test.js'],
        changeCodeAndFixturesTogether: true
      }
    }));
    assert.strictEqual(result.ok, true);
    assert.deepStrictEqual(result.contract.approvedScope.mustChange, ['src/form.js']);
    assert.deepStrictEqual(result.contract.approvedScope.mayChange, ['fixtures/api-responses.json']);
    assert.deepStrictEqual(result.contract.approvedScope.mustLeaveAlone, ['test.js']);
    assert.strictEqual(result.contract.approvedScope.changeCodeAndFixturesTogether, true);

    const invalid = validateTaskContract(makeTask({
      approvedScope: {
        summary: 'Bad scope',
        paths: ['src/'],
        mustChange: 'src/form.js',
        changeCodeAndFixturesTogether: 'yes'
      }
    }));
    assert.strictEqual(invalid.ok, false);
    assert.ok(invalid.errors.some(error => error.includes('mustChange')));
    assert.ok(invalid.errors.some(error => error.includes('changeCodeAndFixturesTogether')));
  });

  await t.test('requires acceptance criteria', () => {
    const result = validateTaskContract(makeTask({ acceptanceCriteria: [] }));
    assert.strictEqual(result.ok, false);
    assert.ok(result.errors.some(error => error.includes('acceptanceCriteria')));
  });

  await t.test('requires approved scope, check profile and valid base commit', () => {
    const missingScope = validateTaskContract(makeTask({ approvedScope: null }));
    assert.strictEqual(missingScope.ok, false);
    const missingProfile = validateTaskContract(makeTask({ checkProfile: { id: '', version: 0 } }));
    assert.strictEqual(missingProfile.ok, false);
    const badBase = validateTaskContract(makeTask({ baseCommit: 'not-a-sha' }));
    assert.strictEqual(badBase.ok, false);
  });

  await t.test('rejects runner and provider fields in the public contract', () => {
    for (const forbidden of [
      { runnerId: 'claude_code' },
      { providerId: 'anthropic' },
      { model: 'some-model' },
      { apiKey: 'secret' },
      { issueSnapshot: { url: 'https://example.test/42', body: 'ok', providerId: 'x' } }
    ]) {
      const result = validateTaskContract(makeTask(forbidden));
      assert.strictEqual(result.ok, false, `expected rejection for ${Object.keys(forbidden)[0]}`);
      assert.ok(result.errors.some(error => /provider|runner|model|api/i.test(error) || /not a supported field/.test(error)));
    }
  });

  await t.test('assertTaskContract throws a 400 contract error', () => {
    assert.throws(() => assertTaskContract(makeTask({ baseCommit: 'bad' })), error => {
      assert.ok(error instanceof TaskContractError);
      assert.strictEqual(error.statusCode, 400);
      assert.strictEqual(error.code, 'INVALID_TASK_CONTRACT');
      return true;
    });
  });
});

test('AS-06 run state machine allows only valid transitions', async (t) => {
  await t.test('allows the durable lifecycle path', () => {
    assert.strictEqual(canTransition(RUN_STATES.CREATED, RUN_STATES.QUEUED), true);
    assert.strictEqual(canTransition(RUN_STATES.QUEUED, RUN_STATES.RUNNING), true);
    assert.strictEqual(canTransition(RUN_STATES.RUNNING, RUN_STATES.VERIFYING), true);
    assert.strictEqual(canTransition(RUN_STATES.VERIFYING, RUN_STATES.REVIEW_READY), true);
    assert.strictEqual(canTransition(RUN_STATES.INTERRUPTED, RUN_STATES.QUEUED), true);
  });

  await t.test('rejects invalid transitions', () => {
    for (const [from, to] of [
      [RUN_STATES.CREATED, RUN_STATES.RUNNING],
      [RUN_STATES.QUEUED, RUN_STATES.REVIEW_READY],
      [RUN_STATES.FAILED, RUN_STATES.QUEUED],
      [RUN_STATES.CANCELLED, RUN_STATES.RUNNING],
      [RUN_STATES.NEEDS_INPUT, RUN_STATES.QUEUED],
      [RUN_STATES.REVIEW_READY, RUN_STATES.REVIEW_READY]
    ]) {
      assert.strictEqual(canTransition(from, to), false, `${from} -> ${to} should be invalid`);
      assert.throws(() => assertTransition(from, to), error => {
        assert.ok(error instanceof RunTransitionError);
        assert.strictEqual(error.statusCode, 409);
        return true;
      });
    }
  });
});

test('AS-04 runner contract validates start, progress, result and cancellation', async (t) => {
  await t.test('requires id, pinned version, start and handle methods', () => {
    const valid = validateRunnerAdapter({
      id: 'fake',
      version: '1.0.0',
      async start() {
        return { async result() { return normalizeRunnerResult({ outcome: 'completed' }); }, async cancel() {} };
      }
    });
    assert.strictEqual(valid.id, 'fake');
    assert.throws(() => validateRunnerAdapter({ id: 'fake', async start() {} }), RunnerContractError);
    assert.throws(() => validateRunnerAdapter({ id: 'fake', version: '1' }), /start/);
    assert.throws(() => assertRunnerHandle({}), /result/);
    assert.throws(() => assertRunnerHandle({ result() {} }), /cancel/);
  });

  await t.test('normalizes progress events and validates results', () => {
    const progress = normalizeProgressEvent({ type: 'runner.tool', message: 'ran tests', extra: 'ignored' }, { runId: 7, attempt: 2 });
    assert.deepStrictEqual(
      { type: progress.type, message: progress.message, runId: progress.runId, attempt: progress.attempt },
      { type: 'runner.tool', message: 'ran tests', runId: 7, attempt: 2 }
    );
    assert.strictEqual(normalizeProgressEvent({ type: 'unknown' }).type, 'runner.message');

    const result = normalizeRunnerResult({
      outcome: 'needs_input',
      question: 'Which field is required?',
      summary: 'Stopped for clarification'
    });
    assert.strictEqual(result.outcome, 'needs_input');
    assert.strictEqual(result.question, 'Which field is required?');

    assert.throws(() => normalizeRunnerResult({ outcome: 'mystery' }), RunnerContractError);
    assert.throws(() => normalizeRunnerResult({ outcome: 'needs_input' }), /question/);
  });
});
