import {
  getRunById,
  getRunsForTask,
  getCheckResults,
  appendRunEvent
} from './runRepository.js';
import { launchRun } from './runEngine.js';
import { RUN_STATES } from './runStates.js';

const ACTIVE_STATES = new Set([
  RUN_STATES.CREATED,
  RUN_STATES.QUEUED,
  RUN_STATES.RUNNING,
  RUN_STATES.VERIFYING
]);

export function getAutoRepairPolicy(env = process.env) {
  const maxAttemptsRaw = Number.parseInt(env.AGENT_AUTO_REPAIR_MAX_ATTEMPTS || '2', 10);
  const maxCostRaw = env.AGENT_AUTO_REPAIR_MAX_COST_USD;
  const maxCost = maxCostRaw === undefined || maxCostRaw === null || String(maxCostRaw).trim() === ''
    ? null
    : Number(maxCostRaw);
  return {
    enabled: env.AGENT_AUTO_REPAIR_ENABLED === 'true',
    maxAttempts: Number.isInteger(maxAttemptsRaw) && maxAttemptsRaw >= 1 ? maxAttemptsRaw : 2,
    maxCostUsd: Number.isFinite(maxCost) && maxCost >= 0 ? maxCost : null,
    allowedReasons: String(env.AGENT_AUTO_REPAIR_ALLOWED_REASONS || 'checks_failed')
      .split(',')
      .map(item => item.trim())
      .filter(Boolean)
  };
}

export function classifyAutoRepairFailure(checks = []) {
  const failedChecks = (Array.isArray(checks) ? checks : [])
    .filter(check => ['failed', 'error'].includes(check.status));
  const integrityCheck = failedChecks.find(check => check.check_key === 'candidate-integrity');
  if (integrityCheck) {
    return {
      category: 'integrity_failure',
      repairable: false,
      diagnosticRequired: true,
      integrityCheck,
      failedCheckKeys: failedChecks.map(check => check.check_key)
    };
  }
  if (failedChecks.length > 0) {
    return {
      category: 'code_failure',
      repairable: true,
      diagnosticRequired: false,
      integrityCheck: null,
      failedCheckKeys: failedChecks.map(check => check.check_key)
    };
  }
  return {
    category: 'unknown_failure',
    repairable: false,
    diagnosticRequired: false,
    integrityCheck: null,
    failedCheckKeys: []
  };
}

async function recordIntegrityDiagnostics(runId, failure, policy) {
  try {
    await appendRunEvent(runId, {
      eventType: 'supervisor.diagnostics_required',
      payload: {
        category: failure.category,
        checkKey: failure.integrityCheck?.check_key || 'candidate-integrity',
        logExcerpt: failure.integrityCheck?.log_excerpt || null,
        failedCheckKeys: failure.failedCheckKeys,
        note: 'Verifier commands modified the candidate checkout. Inspect verifier/sandbox diagnostics before retrying.',
        maxAttempts: policy.maxAttempts
      },
      dedupeKey: `run:${runId}:supervisor:diagnostics:integrity`
    });
  } catch {
    // best-effort audit event
  }
}

async function recordSkipped(runId, reason, policy) {
  try {
    await appendRunEvent(runId, {
      eventType: 'auto_repair.skipped',
      payload: { reason, maxAttempts: policy.maxAttempts },
      dedupeKey: `run:${runId}:auto-repair:skipped:${reason}`
    });
  } catch {
    // best-effort audit event
  }
}

/**
 * Optional bounded auto-repair: after verification blocks a run, launch one
 * corrected attempt with failed-check context while preserving human review,
 * approval and publication gates. Disabled unless AGENT_AUTO_REPAIR_ENABLED=true.
 */
export async function maybeAutoRepairBlockedRun({ runId, env = process.env } = {}) {
  const policy = getAutoRepairPolicy(env);
  if (!policy.enabled) return { applied: false, reason: 'disabled' };

  const run = await getRunById(runId);
  if (!run) return { applied: false, reason: 'run_not_found' };
  if (run.status !== RUN_STATES.BLOCKED) return { applied: false, reason: 'not_blocked' };
  const reason = run.terminal_reason || '';
  if (!policy.allowedReasons.includes(reason)) {
    await recordSkipped(runId, 'reason_not_allowed', policy);
    return { applied: false, reason: 'reason_not_allowed' };
  }
  const checks = await getCheckResults(run.id);
  const failure = classifyAutoRepairFailure(checks);
  if (failure.category === 'integrity_failure') {
    await recordIntegrityDiagnostics(run.id, failure, policy);
    await recordSkipped(runId, 'integrity_diagnostics_required', policy);
    return {
      applied: false,
      reason: 'integrity_diagnostics_required',
      diagnostics: {
        category: failure.category,
        failedCheckKeys: failure.failedCheckKeys,
        logExcerpt: failure.integrityCheck?.log_excerpt || null
      }
    };
  }
  if (failure.category !== 'code_failure') {
    await recordSkipped(runId, 'no_actionable_check_failure', policy);
    return { applied: false, reason: 'no_actionable_check_failure' };
  }
  if (Number(run.attempt) >= policy.maxAttempts) {
    await recordSkipped(runId, 'attempt_limit', policy);
    return { applied: false, reason: 'attempt_limit' };
  }

  const taskRuns = await getRunsForTask(run.repository_id, run.task_ref);
  if (taskRuns.some(item => ACTIVE_STATES.has(item.status))) {
    await recordSkipped(runId, 'active_attempt_exists', policy);
    return { applied: false, reason: 'active_attempt_exists' };
  }
  if (policy.maxCostUsd !== null) {
    const costs = taskRuns.map(item => item.cost_usd);
    if (costs.some(cost => cost === null || cost === undefined || !Number.isFinite(Number(cost)))) {
      await recordSkipped(runId, 'cost_unknown', policy);
      return { applied: false, reason: 'cost_unknown' };
    }
    const total = costs.reduce((sum, cost) => sum + Number(cost), 0);
    if (total >= policy.maxCostUsd) {
      await recordSkipped(runId, 'cost_limit', policy);
      return { applied: false, reason: 'cost_limit' };
    }
  }

  try {
    const created = await launchRun({
      task: run.task_contract,
      attempt: Number(run.attempt) + 1,
      parentRunId: run.id,
      runnerSelection: { runnerId: run.runner_id },
      launchKey: `auto-repair:${run.id}:${Number(run.attempt) + 1}`
    });
    await appendRunEvent(run.id, {
      eventType: 'auto_repair.created',
      payload: {
        runId: created.id,
        attempt: created.attempt,
        actor: 'auto_repair',
        reason,
        maxAttempts: policy.maxAttempts
      },
      dedupeKey: `run:${run.id}:auto-repair:created:${created.id}`
    });
    return { applied: true, run: created };
  } catch (error) {
    await recordSkipped(runId, error.code || 'launch_failed', policy);
    return { applied: false, reason: error.code || 'launch_failed' };
  }
}
