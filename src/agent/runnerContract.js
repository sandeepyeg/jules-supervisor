/**
 * Internal runner adapter contract.
 *
 * Adapters are selected by the supervisor, never by the public task contract.
 * Each adapter exposes:
 *   id       stable internal runner id (for example claude_code)
 *   version  pinned, tested CLI/build version
 *   start(context) -> Promise<RunnerHandle>
 *
 * context:
 *   task            validated public task contract
 *   run             durable run summary (id, attempt, base_commit, ...)
 *   workspace       disposable checkout path prepared by the supervisor
 *   signal          AbortSignal for cancellation
 *   emitProgress    (event) => Promise<void> normalized progress sink
 *
 * RunnerHandle:
 *   result()        Promise<RunnerResult>
 *   cancel()        Promise<void>
 */

export const PROGRESS_EVENT_TYPES = Object.freeze([
  'runner.started',
  'runner.message',
  'runner.tool',
  'runner.file_change',
  'runner.question',
  'runner.completed'
]);

import { normalizeFailureCategory } from './failureCategories.js';
import { normalizeTokenUsage } from './tokenUsage.js';

export const RUNNER_RESULT_OUTCOMES = Object.freeze([
  'completed',
  'needs_input',
  'blocked',
  'failed',
  'cancelled'
]);

export class RunnerContractError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RunnerContractError';
    this.code = 'INVALID_RUNNER_CONTRACT';
    this.statusCode = 500;
  }
}

export function validateRunnerAdapter(adapter) {
  if (!adapter || typeof adapter !== 'object') {
    throw new RunnerContractError('Runner adapter must be an object');
  }
  if (typeof adapter.id !== 'string' || adapter.id.trim() === '') {
    throw new RunnerContractError('Runner adapter must declare a non-empty id');
  }
  if (typeof adapter.version !== 'string' || adapter.version.trim() === '') {
    throw new RunnerContractError('Runner adapter must declare a pinned version');
  }
  if (typeof adapter.start !== 'function') {
    throw new RunnerContractError('Runner adapter must implement start(context)');
  }
  return adapter;
}

/**
 * Validates the handle returned from adapter.start().
 */
export function assertRunnerHandle(handle) {
  if (!handle || typeof handle !== 'object') {
    throw new RunnerContractError('Runner start() must return a handle');
  }
  if (typeof handle.result !== 'function') {
    throw new RunnerContractError('Runner handle must implement result()');
  }
  if (typeof handle.cancel !== 'function') {
    throw new RunnerContractError('Runner handle must implement cancel()');
  }
  return handle;
}

export function normalizeProgressEvent(input, { runId, attempt } = {}) {
  if (!input || typeof input !== 'object') {
    throw new RunnerContractError('Progress event must be an object');
  }
  const type = PROGRESS_EVENT_TYPES.includes(input.type) ? input.type : 'runner.message';
  const event = {
    type,
    message: typeof input.message === 'string' ? input.message : undefined,
    data: input.data && typeof input.data === 'object' ? input.data : undefined,
    at: input.at || new Date().toISOString()
  };
  if (runId !== undefined) event.runId = runId;
  if (attempt !== undefined) event.attempt = attempt;
  return event;
}

export function normalizeRunnerResult(input) {
  if (!input || typeof input !== 'object') {
    throw new RunnerContractError('Runner result must be an object');
  }
  if (!RUNNER_RESULT_OUTCOMES.includes(input.outcome)) {
    throw new RunnerContractError(
      `Runner result outcome must be one of: ${RUNNER_RESULT_OUTCOMES.join(', ')}`
    );
  }
  const result = {
    outcome: input.outcome,
    summary: typeof input.summary === 'string' ? input.summary : '',
    resultRevision: typeof input.resultRevision === 'string' ? input.resultRevision : null,
    patchDigest: typeof input.patchDigest === 'string' ? input.patchDigest : null,
    patchText: typeof input.patchText === 'string' ? input.patchText : null,
    changedFiles: Array.isArray(input.changedFiles)
      ? input.changedFiles.filter(file => typeof file === 'string')
      : [],
    costUsd: Number.isFinite(input.costUsd) ? input.costUsd : null,
    usage: normalizeTokenUsage(input.usage),
    question: typeof input.question === 'string' ? input.question : null,
    reason: typeof input.reason === 'string' ? input.reason : null,
    failureCategory: normalizeFailureCategory(input.failureCategory)
  };
  if (result.outcome === 'needs_input' && !result.question) {
    throw new RunnerContractError('needs_input runner result requires a question');
  }
  return result;
}
