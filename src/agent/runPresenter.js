function toIso(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function taskDisplayTitle(taskContract, fallback = 'Untitled task') {
  const title = typeof taskContract?.title === 'string' && taskContract.title.trim()
    ? taskContract.title.trim()
    : (typeof taskContract?.issueSnapshot?.title === 'string' && taskContract.issueSnapshot.title.trim()
        ? taskContract.issueSnapshot.title.trim()
        : null);
  return title || fallback || 'Untitled task';
}

export function presentRun(run) {
  if (!run) return null;
  return {
    id: run.id,
    taskRef: run.task_ref,
    title: taskDisplayTitle(run.task_contract, run.task_ref),
    description: typeof run.task_contract?.description === 'string' ? run.task_contract.description : null,
    repositoryId: run.repository_id,
    attempt: run.attempt,
    parentRunId: run.parent_run_id ?? null,
    status: run.status,
    runner: {
      id: run.runner_id,
      version: run.runner_version,
      selectionSource: run.runner_selection_source
    },
    taskContract: run.task_contract,
    baseCommit: run.base_commit,
    resultCommit: run.result_commit ?? null,
    patchDigest: run.patch_digest ?? null,
    changedFiles: Array.isArray(run.changed_files) ? run.changed_files : [],
    costUsd: run.cost_usd ?? null,
    usage: run.usage_json ?? null,
    followUp: run.follow_up_context ?? null,
    routing: {
      policyVersion: run.routing_policy_version ?? null,
      reason: run.routing_reason ?? null,
      recommendation: run.routing_recommendation ?? null
    },
    reviewReworkCount: run.review_rework_count ?? 0,
    terminalReason: run.terminal_reason ?? null,
    failureCategory: run.failure_category ?? null,
    outcomeSummary: run.outcome_summary ?? null,
    question: run.question ?? null,
    createdAt: toIso(run.created_at),
    queuedAt: toIso(run.queued_at),
    startedAt: toIso(run.started_at),
    verifyingAt: toIso(run.verifying_at),
    completedAt: toIso(run.completed_at),
    updatedAt: toIso(run.updated_at),
    heartbeatAt: toIso(run.heartbeat_at),
    leaseExpiresAt: toIso(run.lease_expires_at),
    cancelRequestedAt: toIso(run.cancel_requested_at),
    reconciliation: run.reconciled_at
      ? {
          by: run.reconciled_by,
          at: toIso(run.reconciled_at),
          note: run.reconciliation_note
        }
      : null
  };
}

export function presentCheck(row) {
  if (!row) return null;
  return {
    id: row.id,
    runId: row.run_id,
    checkKey: row.check_key,
    required: Boolean(row.required),
    status: row.status,
    exitCode: row.exit_code,
    logExcerpt: row.log_excerpt,
    durationMs: row.duration_ms,
    candidateRevision: row.candidate_revision,
    candidatePatchDigest: row.candidate_patch_digest,
    createdAt: toIso(row.created_at)
  };
}

export function presentRunSummary(run, { checks = [] } = {}) {
  const summary = presentRun(run);
  if (!summary) return null;
  summary.checks = checks.map(presentCheck);
  return summary;
}

export function presentEvent(row) {
  if (!row) return null;
  return {
    id: row.id,
    runId: row.run_id,
    seq: row.seq,
    type: row.event_type,
    payload: row.payload,
    createdAt: toIso(row.created_at)
  };
}
