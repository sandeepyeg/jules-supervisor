/**
 * Durable run state machine for Agent Supervisor.
 *
 * Lifecycle:
 *   created -> queued -> running -> verifying -> review_ready
 *
 * Side states:
 *   blocked       checks or policy prevented review readiness
 *   needs_input   runner stopped with a question for a human
 *   interrupted   worker exit was uncertain and requires reconciliation
 *   failed        terminal failure
 *   cancelled     terminal cancellation
 */

export const RUN_STATES = Object.freeze({
  CREATED: 'created',
  QUEUED: 'queued',
  RUNNING: 'running',
  VERIFYING: 'verifying',
  REVIEW_READY: 'review_ready',
  BLOCKED: 'blocked',
  NEEDS_INPUT: 'needs_input',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
  INTERRUPTED: 'interrupted'
});

export const ALL_RUN_STATES = Object.freeze(Object.values(RUN_STATES));

export const RUN_TRANSITIONS = Object.freeze({
  [RUN_STATES.CREATED]: [RUN_STATES.QUEUED, RUN_STATES.CANCELLED],
  [RUN_STATES.QUEUED]: [RUN_STATES.RUNNING, RUN_STATES.CANCELLED, RUN_STATES.FAILED],
  [RUN_STATES.RUNNING]: [
    RUN_STATES.VERIFYING,
    RUN_STATES.NEEDS_INPUT,
    RUN_STATES.BLOCKED,
    RUN_STATES.FAILED,
    RUN_STATES.CANCELLED,
    RUN_STATES.INTERRUPTED
  ],
  [RUN_STATES.VERIFYING]: [
    RUN_STATES.REVIEW_READY,
    RUN_STATES.BLOCKED,
    RUN_STATES.FAILED,
    RUN_STATES.CANCELLED,
    RUN_STATES.INTERRUPTED
  ],
  [RUN_STATES.REVIEW_READY]: [RUN_STATES.VERIFYING, RUN_STATES.BLOCKED, RUN_STATES.CANCELLED],
  [RUN_STATES.BLOCKED]: [RUN_STATES.VERIFYING, RUN_STATES.FAILED, RUN_STATES.CANCELLED],
  [RUN_STATES.NEEDS_INPUT]: [RUN_STATES.FAILED, RUN_STATES.CANCELLED],
  [RUN_STATES.INTERRUPTED]: [RUN_STATES.QUEUED, RUN_STATES.FAILED, RUN_STATES.CANCELLED],
  [RUN_STATES.FAILED]: [],
  [RUN_STATES.CANCELLED]: []
});

export const TERMINAL_RUN_STATES = Object.freeze([RUN_STATES.FAILED, RUN_STATES.CANCELLED]);
export const ACTIVE_WORKER_STATES = Object.freeze([RUN_STATES.RUNNING, RUN_STATES.VERIFYING]);

export class RunTransitionError extends Error {
  constructor(from, to) {
    super(`Invalid run state transition: ${from} -> ${to}`);
    this.name = 'RunTransitionError';
    this.code = 'INVALID_RUN_TRANSITION';
    this.statusCode = 409;
    this.from = from;
    this.to = to;
  }
}

export class RunConflictError extends Error {
  constructor(message, code = 'RUN_CONFLICT', statusCode = 409) {
    super(message);
    this.name = 'RunConflictError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export function canTransition(from, to) {
  return Boolean(RUN_TRANSITIONS[from]?.includes(to));
}

export function assertTransition(from, to) {
  if (!canTransition(from, to)) {
    throw new RunTransitionError(from, to);
  }
}

export function isTerminalState(state) {
  return TERMINAL_RUN_STATES.includes(state);
}

export function isActiveWorkerState(state) {
  return ACTIVE_WORKER_STATES.includes(state);
}
