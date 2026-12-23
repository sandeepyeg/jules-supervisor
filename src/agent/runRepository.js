import { pool } from '../db/connection.js';
import { RunConflictError } from './runStates.js';

const RUN_UPDATE_COLUMNS = new Set([
  'status',
  'runner_id',
  'runner_version',
  'runner_selection_source',
  'claimed_by',
  'claim_token',
  'verification_token',
  'heartbeat_at',
  'lease_expires_at',
  'started_at',
  'verifying_at',
  'completed_at',
  'updated_at',
  'terminal_reason',
  'failure_category',
  'outcome_summary',
  'question',
  'result_commit',
  'patch_digest',
  'patch_text',
  'changed_files',
  'cost_usd',
  'usage_json',
  'follow_up_context',
  'routing_policy_version',
  'routing_reason',
  'routing_recommendation',
  'review_rework_count',
  'queued_at',
  'cancel_requested_at',
  'reconciled_by',
  'reconciled_at',
  'reconciliation_note',
  'parent_run_id'
]);

function parseMaybeJson(value) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function normalizeRunRow(row) {
  if (!row) return null;
  return {
    ...row,
    task_contract: parseMaybeJson(row.task_contract),
    changed_files: parseMaybeJson(row.changed_files),
    usage_json: parseMaybeJson(row.usage_json),
    follow_up_context: parseMaybeJson(row.follow_up_context)
  };
}

function normalizeEventRow(row) {
  if (!row) return null;
  return {
    ...row,
    payload: parseMaybeJson(row.payload)
  };
}

function normalizeConfigRow(row) {
  if (!row) return null;
  return {
    repository_id: row.repository_id,
    enabled_runners: parseMaybeJson(row.enabled_runners) || [],
    default_runner: row.default_runner,
    updated_at: row.updated_at
  };
}

function isDuplicateKeyError(error) {
  return error?.code === 'ER_DUP_ENTRY' || error?.errno === 1062;
}

export async function createRunRecord({
  taskRef,
  repositoryId,
  attempt = 1,
  parentRunId = null,
  runnerId,
  runnerVersion = null,
  runnerSelectionSource,
  taskContract,
  baseCommit,
  launchKey = null,
  followUpContext = null,
  routingPolicyVersion = null,
  routingReason = null,
  routingRecommendation = null
}) {
  const now = new Date();
  try {
    const [result] = await pool.query(
      `INSERT INTO agent_runs (
        task_ref, repository_id, attempt, parent_run_id, runner_id, runner_version,
        runner_selection_source, status, task_contract, base_commit, launch_key,
        follow_up_context, routing_policy_version, routing_reason, routing_recommendation,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        taskRef,
        repositoryId,
        attempt,
        parentRunId,
        runnerId,
        runnerVersion,
        runnerSelectionSource,
        'created',
        JSON.stringify(taskContract),
        baseCommit,
        launchKey,
        followUpContext ? JSON.stringify(followUpContext) : null,
        routingPolicyVersion,
        routingReason,
        routingRecommendation,
        now,
        now
      ]
    );
    return getRunById(result.insertId);
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new RunConflictError(
        'A run already exists for this task attempt (duplicate launch rejected)',
        'DUPLICATE_RUN_LAUNCH',
        409
      );
    }
    throw error;
  }
}

export async function getRunById(runId) {
  const [rows] = await pool.query('SELECT * FROM agent_runs WHERE id = ?', [runId]);
  return normalizeRunRow(rows[0] || null);
}

export async function getRunByTaskAttempt(repositoryId, taskRef, attempt) {
  const [rows] = await pool.query(
    'SELECT * FROM agent_runs WHERE repository_id = ? AND task_ref = ? AND attempt = ? LIMIT 1',
    [repositoryId, taskRef, attempt]
  );
  return normalizeRunRow(rows[0] || null);
}

export async function getLatestRunForTask(repositoryId, taskRef) {
  const [rows] = await pool.query(
    'SELECT * FROM agent_runs WHERE repository_id = ? AND task_ref = ? ORDER BY attempt DESC LIMIT 1',
    [repositoryId, taskRef]
  );
  return normalizeRunRow(rows[0] || null);
}

export async function getRunsForTask(repositoryId, taskRef) {
  const [rows] = await pool.query(
    'SELECT * FROM agent_runs WHERE repository_id = ? AND task_ref = ? ORDER BY attempt ASC',
    [repositoryId, taskRef]
  );
  return rows.map(normalizeRunRow);
}

export async function listRunsByRepository(repositoryId, { limit = 50, offset = 0, status = null } = {}) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 50, 200));
  const safeOffset = Math.max(0, Number(offset) || 0);
  if (status) {
    const [rows] = await pool.query(
      'SELECT * FROM agent_runs WHERE repository_id = ? AND status = ? ORDER BY id DESC LIMIT ? OFFSET ?',
      [repositoryId, status, safeLimit, safeOffset]
    );
    return rows.map(normalizeRunRow);
  }
  const [rows] = await pool.query(
    'SELECT * FROM agent_runs WHERE repository_id = ? ORDER BY id DESC LIMIT ? OFFSET ?',
    [repositoryId, safeLimit, safeOffset]
  );
  return rows.map(normalizeRunRow);
}

export async function countRunsByRepository(repositoryId, status = null) {
  if (status) {
    const [rows] = await pool.query(
      'SELECT COUNT(*) as count FROM agent_runs WHERE repository_id = ? AND status = ?',
      [repositoryId, status]
    );
    return parseInt(rows[0]?.count || 0, 10);
  }
  const [rows] = await pool.query(
    'SELECT COUNT(*) as count FROM agent_runs WHERE repository_id = ?',
    [repositoryId]
  );
  return parseInt(rows[0]?.count || 0, 10);
}

export async function updateRunConditional(runId, {
  expectedStatus = null,
  expectedClaimedBy = null,
  expectedClaimToken = null,
  expectedVerificationToken = null,
  requireNoClaim = false,
  requireNoVerificationClaim = false,
  requireLiveLeaseAt = null,
  leaseExpiresAtOrBefore = null,
  expectedAttempt = null,
  expectedPatchDigest = undefined,
  expectedResultCommit = undefined,
  fields
}) {
  const entries = Object.entries(fields).filter(([column]) => {
    if (!RUN_UPDATE_COLUMNS.has(column)) {
      throw new Error(`Unsupported agent_runs update column: ${column}`);
    }
    return true;
  });
  if (entries.length === 0) return { affectedRows: 0 };

  const sets = entries.map(([column]) => `${column} = ?`);
  const values = entries.map(([, value]) => value);
  let sql = `UPDATE agent_runs SET ${sets.join(', ')} WHERE id = ?`;
  values.push(runId);
  if (expectedStatus) {
    sql += ' AND status = ?';
    values.push(expectedStatus);
  }
  if (expectedClaimedBy) {
    sql += ' AND claimed_by = ?';
    values.push(expectedClaimedBy);
  }
  if (expectedClaimToken) {
    sql += ' AND claim_token = ?';
    values.push(expectedClaimToken);
  }
  if (expectedVerificationToken) {
    sql += ' AND verification_token = ?';
    values.push(expectedVerificationToken);
  }
  if (requireNoClaim) {
    sql += ' AND claimed_by IS NULL';
  }
  if (requireNoVerificationClaim) {
    sql += ' AND verification_token IS NULL';
  }
  if (expectedAttempt !== null && expectedAttempt !== undefined) {
    sql += ' AND attempt = ?';
    values.push(expectedAttempt);
  }
  if (expectedPatchDigest !== undefined) {
    if (expectedPatchDigest === null) {
      sql += ' AND patch_digest IS NULL';
    } else {
      sql += ' AND patch_digest = ?';
      values.push(expectedPatchDigest);
    }
  }
  if (expectedResultCommit !== undefined) {
    if (expectedResultCommit === null) {
      sql += ' AND result_commit IS NULL';
    } else {
      sql += ' AND result_commit = ?';
      values.push(expectedResultCommit);
    }
  }
  if (requireLiveLeaseAt) {
    sql += ' AND lease_expires_at IS NOT NULL AND lease_expires_at > ?';
    values.push(requireLiveLeaseAt);
  }
  if (leaseExpiresAtOrBefore) {
    sql += ' AND lease_expires_at IS NOT NULL AND lease_expires_at <= ?';
    values.push(leaseExpiresAtOrBefore);
  }
  const [result] = await pool.query(sql, values);
  return { affectedRows: result?.affectedRows ?? 0 };
}

export async function advanceRunStatus(runId, fromStatus, toStatus, extraFields = {}) {
  const now = new Date();
  const { affectedRows } = await updateRunConditional(runId, {
    expectedStatus: fromStatus,
    fields: { ...extraFields, status: toStatus, updated_at: now }
  });
  return affectedRows === 1;
}

export function normalizeRunForTest(row) {
  return normalizeRunRow(row);
}

export async function getRunEventByDedupe(runId, dedupeKey) {
  if (!dedupeKey) return null;
  const [rows] = await pool.query(
    'SELECT * FROM agent_run_events WHERE run_id = ? AND dedupe_key = ? LIMIT 1',
    [runId, dedupeKey]
  );
  return normalizeEventRow(rows[0] || null);
}

export async function appendRunEvent(runId, { eventType, payload = null, dedupeKey = null, seq = null }) {
  if (dedupeKey) {
    const [existingRows] = await pool.query(
      'SELECT * FROM agent_run_events WHERE run_id = ? AND dedupe_key = ? LIMIT 1',
      [runId, dedupeKey]
    );
    if (existingRows.length > 0) {
      return { inserted: false, event: normalizeEventRow(existingRows[0]) };
    }
  }

  let nextSeq = seq;
  if (!nextSeq) {
    const [maxRows] = await pool.query(
      'SELECT MAX(seq) as maxSeq FROM agent_run_events WHERE run_id = ?',
      [runId]
    );
    nextSeq = (Number(maxRows[0]?.maxSeq) || 0) + 1;
  }

  try {
    const [result] = await pool.query(
      'INSERT INTO agent_run_events (run_id, seq, event_type, payload, dedupe_key, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [runId, nextSeq, eventType, payload === null ? null : JSON.stringify(payload), dedupeKey, new Date()]
    );
    const [rows] = await pool.query('SELECT * FROM agent_run_events WHERE id = ?', [result.insertId]);
    return { inserted: true, event: normalizeEventRow(rows[0] || null) };
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      if (dedupeKey) {
        const [existingRows] = await pool.query(
          'SELECT * FROM agent_run_events WHERE run_id = ? AND dedupe_key = ? LIMIT 1',
          [runId, dedupeKey]
        );
        if (existingRows.length > 0) {
          return { inserted: false, event: normalizeEventRow(existingRows[0]) };
        }
      }
      throw new RunConflictError('Run event already recorded', 'DUPLICATE_RUN_EVENT', 409);
    }
    throw error;
  }
}

export async function getRunEvents(runId, { limit = 100, offset = 0 } = {}) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 100, 500));
  const safeOffset = Math.max(0, Number(offset) || 0);
  const [rows] = await pool.query(
    'SELECT * FROM agent_run_events WHERE run_id = ? ORDER BY seq ASC LIMIT ? OFFSET ?',
    [runId, safeLimit, safeOffset]
  );
  return rows.map(normalizeEventRow);
}

export async function countRunEvents(runId) {
  const [rows] = await pool.query(
    'SELECT COUNT(*) as count FROM agent_run_events WHERE run_id = ?',
    [runId]
  );
  return parseInt(rows[0]?.count || 0, 10);
}

export async function insertCheckResult({
  runId,
  checkKey,
  required = true,
  status,
  exitCode = null,
  logExcerpt = null,
  durationMs = null,
  candidateRevision = null,
  candidatePatchDigest = null,
  definitionDigest = null
}) {
  const [result] = await pool.query(
    `INSERT INTO agent_check_results (
      run_id, check_key, required, status, exit_code, log_excerpt, duration_ms,
      candidate_revision, candidate_patch_digest, definition_digest, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      runId,
      checkKey,
      required ? 1 : 0,
      status,
      exitCode,
      logExcerpt,
      durationMs,
      candidateRevision,
      candidatePatchDigest,
      definitionDigest,
      new Date()
    ]
  );
  const [rows] = await pool.query('SELECT * FROM agent_check_results WHERE id = ?', [result.insertId]);
  return rows[0] || null;
}

/**
 * Atomically inserts verification check evidence only if the submitting
 * verifier still owns the live verifying claim for the expected attempt and
 * candidate. Uses INSERT ... SELECT so ownership validation and evidence write
 * are one statement in MySQL (no read-then-write race window).
 */
export async function insertVerificationCheckResult({
  runId,
  checkKey,
  required = true,
  status,
  exitCode = null,
  logExcerpt = null,
  durationMs = null,
  candidateRevision = null,
  candidatePatchDigest = null,
  definitionDigest = null,
  owner,
  verificationToken,
  attempt,
  now = new Date()
}) {
  if (typeof owner !== 'string' || owner.trim() === ''
    || typeof verificationToken !== 'string' || verificationToken.trim() === '') {
    throw new RunConflictError(
      'Verification evidence requires owner and verification token',
      'VERIFICATION_OWNERSHIP_REQUIRED',
      409
    );
  }
  const params = [
    runId,
    checkKey,
    required ? 1 : 0,
    status,
    exitCode,
    logExcerpt,
    durationMs,
    candidateRevision,
    candidatePatchDigest,
    definitionDigest,
    now,
    runId,
    owner,
    verificationToken,
    attempt,
    now
  ];
  let sql = `INSERT INTO agent_check_results (
      run_id, check_key, required, status, exit_code, log_excerpt, duration_ms,
      candidate_revision, candidate_patch_digest, definition_digest, created_at
    )
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    FROM agent_runs
    WHERE id = ?
      AND status = 'verifying'
      AND claimed_by = ?
      AND verification_token = ?
      AND attempt = ?
      AND lease_expires_at IS NOT NULL
      AND lease_expires_at > ?`;
  if (candidatePatchDigest === null || candidatePatchDigest === undefined) {
    sql += ' AND patch_digest IS NULL';
  } else {
    sql += ' AND patch_digest = ?';
    params.push(candidatePatchDigest);
  }
  if (candidateRevision === null || candidateRevision === undefined) {
    sql += ' AND result_commit IS NULL';
  } else {
    sql += ' AND result_commit = ?';
    params.push(candidateRevision);
  }
  const [result] = await pool.query(sql, params);
  if (!result || result.affectedRows !== 1) return null;
  const [rows] = await pool.query('SELECT * FROM agent_check_results WHERE id = ?', [result.insertId]);
  return rows[0] || null;
}

function requireVerificationClaimArgs({ owner, verificationToken }) {
  if (typeof owner !== 'string' || owner.trim() === ''
    || typeof verificationToken !== 'string' || verificationToken.trim() === '') {
    throw new RunConflictError(
      'Verification ownership context is required',
      'VERIFICATION_OWNERSHIP_REQUIRED',
      409
    );
  }
}

/**
 * Renews a live verification lease only while the exact verification
 * invocation still owns the verifying run and the candidate/attempt still
 * match. Throws VERIFICATION_OWNERSHIP_LOST when fencing fails.
 */
export async function renewVerificationLease(runId, {
  owner,
  verificationToken,
  attempt = null,
  candidateRevision = undefined,
  candidatePatchDigest = undefined,
  leaseMs,
  now = new Date()
}) {
  requireVerificationClaimArgs({ owner, verificationToken });
  const { affectedRows } = await updateRunConditional(runId, {
    expectedStatus: 'verifying',
    expectedClaimedBy: owner,
    expectedVerificationToken: verificationToken,
    requireLiveLeaseAt: now,
    expectedAttempt: attempt,
    expectedPatchDigest: candidatePatchDigest,
    expectedResultCommit: candidateRevision,
    fields: {
      heartbeat_at: now,
      lease_expires_at: new Date(now.getTime() + leaseMs),
      updated_at: now
    }
  });
  if (affectedRows !== 1) {
    throw new RunConflictError(
      `Verification ownership or live lease lost for run #${runId}`,
      'VERIFICATION_OWNERSHIP_LOST',
      409
    );
  }
  return getRunById(runId);
}

/**
 * Releases verification ownership only if this exact invocation still owns the
 * verification token. For manual/API-owned claims, releaseRunClaim also clears
 * the run claim and lease; worker-owned claims keep their worker claim/token.
 */
export async function releaseVerificationClaim(runId, {
  owner,
  verificationToken,
  releaseRunClaim = false,
  now = new Date()
}) {
  requireVerificationClaimArgs({ owner, verificationToken });
  const fields = releaseRunClaim
    ? {
        claimed_by: null,
        claim_token: null,
        verification_token: null,
        heartbeat_at: null,
        lease_expires_at: null,
        updated_at: now
      }
    : {
        verification_token: null,
        updated_at: now
      };
  const { affectedRows } = await updateRunConditional(runId, {
    expectedStatus: 'verifying',
    expectedClaimedBy: owner,
    expectedVerificationToken: verificationToken,
    fields
  });
  return affectedRows === 1;
}

export async function getCheckResults(runId) {
  const [rows] = await pool.query(
    'SELECT * FROM agent_check_results WHERE run_id = ? ORDER BY id ASC',
    [runId]
  );
  return rows;
}

export async function getRunnerConfigRecord(repositoryId) {
  const [rows] = await pool.query(
    'SELECT * FROM repository_runner_configs WHERE repository_id = ?',
    [repositoryId]
  );
  return normalizeConfigRow(rows[0] || null);
}

export async function saveRunnerConfigRecord(repositoryId, { enabledRunners, defaultRunner }) {
  const now = new Date();
  const serialized = JSON.stringify(enabledRunners);
  const existing = await getRunnerConfigRecord(repositoryId);
  if (existing) {
    await pool.query(
      'UPDATE repository_runner_configs SET enabled_runners = ?, default_runner = ?, updated_at = ? WHERE repository_id = ?',
      [serialized, defaultRunner, now, repositoryId]
    );
  } else {
    await pool.query(
      'INSERT INTO repository_runner_configs (repository_id, enabled_runners, default_runner, updated_at) VALUES (?, ?, ?, ?)',
      [repositoryId, serialized, defaultRunner, now]
    );
  }
  return getRunnerConfigRecord(repositoryId);
}

export async function createReviewApproval({
  runId,
  actor,
  candidateRevision = null,
  candidatePatchDigest = null
}) {
  const [result] = await pool.query(
    'INSERT INTO agent_review_approvals (run_id, actor, candidate_revision, candidate_patch_digest, approved_at) VALUES (?, ?, ?, ?, ?)',
    [runId, actor, candidateRevision, candidatePatchDigest, new Date()]
  );
  const [rows] = await pool.query('SELECT * FROM agent_review_approvals WHERE id = ?', [result.insertId]);
  return rows[0] || null;
}

export async function getActiveReviewApproval(runId) {
  const [rows] = await pool.query(
    'SELECT * FROM agent_review_approvals WHERE run_id = ? AND invalidated_at IS NULL ORDER BY id DESC LIMIT 1',
    [runId]
  );
  return rows[0] || null;
}

export async function listReviewApprovals(runId) {
  const [rows] = await pool.query(
    'SELECT * FROM agent_review_approvals WHERE run_id = ? ORDER BY id ASC',
    [runId]
  );
  return rows;
}

export async function invalidateReviewApprovals(runId, reason) {
  const [result] = await pool.query(
    'UPDATE agent_review_approvals SET invalidated_at = ?, invalidation_reason = ? WHERE run_id = ? AND invalidated_at IS NULL',
    [new Date(), reason, runId]
  );
  return result?.affectedRows ?? 0;
}

function normalizePolicyRow(row) {
  if (!row) return null;
  return {
    repository_id: row.repository_id,
    allowed_base_branches: parseMaybeJson(row.allowed_base_branches) || [],
    updated_at: row.updated_at
  };
}

function normalizePublicationRow(row) {
  if (!row) return null;
  return { ...row };
}

export async function getRepositoryPolicyRecord(repositoryId) {
  const [rows] = await pool.query(
    'SELECT * FROM repository_policies WHERE repository_id = ?',
    [repositoryId]
  );
  return normalizePolicyRow(rows[0] || null);
}

export async function saveRepositoryPolicyRecord(repositoryId, { allowedBaseBranches }) {
  const now = new Date();
  const serialized = JSON.stringify(allowedBaseBranches);
  const existing = await getRepositoryPolicyRecord(repositoryId);
  if (existing) {
    await pool.query(
      'UPDATE repository_policies SET allowed_base_branches = ?, updated_at = ? WHERE repository_id = ?',
      [serialized, now, repositoryId]
    );
  } else {
    await pool.query(
      'INSERT INTO repository_policies (repository_id, allowed_base_branches, updated_at) VALUES (?, ?, ?)',
      [repositoryId, serialized, now]
    );
  }
  return getRepositoryPolicyRecord(repositoryId);
}

function normalizeRoutingPolicyRow(row) {
  if (!row) return null;
  return {
    repository_id: row.repository_id,
    mode: row.mode,
    policy: parseMaybeJson(row.policy) || {},
    updated_at: row.updated_at
  };
}

export async function getRoutingPolicyRecord(repositoryId) {
  const [rows] = await pool.query(
    'SELECT * FROM repository_routing_policies WHERE repository_id = ?',
    [repositoryId]
  );
  return normalizeRoutingPolicyRow(rows[0] || null);
}

export async function saveRoutingPolicyRecord(repositoryId, { mode, policy }) {
  const now = new Date();
  const serialized = JSON.stringify(policy);
  const existing = await getRoutingPolicyRecord(repositoryId);
  if (existing) {
    await pool.query(
      'UPDATE repository_routing_policies SET mode = ?, policy = ?, updated_at = ? WHERE repository_id = ?',
      [mode, serialized, now, repositoryId]
    );
  } else {
    await pool.query(
      'INSERT INTO repository_routing_policies (repository_id, mode, policy, updated_at) VALUES (?, ?, ?, ?)',
      [repositoryId, mode, serialized, now]
    );
  }
  return getRoutingPolicyRecord(repositoryId);
}

export async function createPublicationRecord({
  runId,
  repositoryId,
  headBranch,
  baseBranch,
  title,
  body = null,
  status = 'pending',
  candidateRevision = null,
  candidatePatchDigest = null,
  approvedBy = null,
  publishedBy = null
}) {
  const now = new Date();
  try {
    const [result] = await pool.query(
      `INSERT INTO agent_publications (
        run_id, repository_id, head_branch, base_branch, title, body, status,
        candidate_revision, candidate_patch_digest, approved_by, published_by,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        runId,
        repositoryId,
        headBranch,
        baseBranch,
        title,
        body,
        status,
        candidateRevision,
        candidatePatchDigest,
        approvedBy,
        publishedBy,
        now,
        now
      ]
    );
    return getPublicationById(result.insertId);
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new RunConflictError(
        `A publication already exists for run #${runId} head branch ${headBranch}`,
        'PUBLICATION_ALREADY_EXISTS',
        409
      );
    }
    throw error;
  }
}

export async function getPublicationById(publicationId) {
  const [rows] = await pool.query('SELECT * FROM agent_publications WHERE id = ?', [publicationId]);
  return normalizePublicationRow(rows[0] || null);
}

export async function getPublicationByRunAndHead(runId, headBranch) {
  const [rows] = await pool.query(
    'SELECT * FROM agent_publications WHERE run_id = ? AND head_branch = ? LIMIT 1',
    [runId, headBranch]
  );
  return normalizePublicationRow(rows[0] || null);
}

export async function getLatestPublicationForRun(runId) {
  const [rows] = await pool.query(
    'SELECT * FROM agent_publications WHERE run_id = ? ORDER BY id DESC LIMIT 1',
    [runId]
  );
  return normalizePublicationRow(rows[0] || null);
}

export async function listPublicationsForRun(runId) {
  const [rows] = await pool.query(
    'SELECT * FROM agent_publications WHERE run_id = ? ORDER BY id ASC',
    [runId]
  );
  return rows.map(normalizePublicationRow);
}

const PUBLICATION_UPDATE_COLUMNS = new Set([
  'status',
  'pr_number',
  'pr_url',
  'head_sha',
  'candidate_revision',
  'candidate_patch_digest',
  'approved_by',
  'published_by',
  'last_error',
  'updated_at',
  'title',
  'body'
]);

export async function updatePublicationRecord(publicationId, fields) {
  const entries = Object.entries(fields);
  for (const [column] of entries) {
    if (!PUBLICATION_UPDATE_COLUMNS.has(column)) {
      throw new Error(`Unsupported agent_publications update column: ${column}`);
    }
  }
  if (entries.length === 0) return getPublicationById(publicationId);
  const sets = entries.map(([column]) => `${column} = ?`);
  const values = entries.map(([, value]) => value);
  values.push(publicationId);
  await pool.query(`UPDATE agent_publications SET ${sets.join(', ')} WHERE id = ?`, values);
  return getPublicationById(publicationId);
}

export async function listActiveWorkerRuns() {
  const [rows] = await pool.query(
    "SELECT * FROM agent_runs WHERE status IN ('running', 'verifying')"
  );
  return rows.map(normalizeRunRow);
}

export async function findNextQueuedRun() {
  const [rows] = await pool.query(
    "SELECT * FROM agent_runs WHERE status = 'queued' ORDER BY id ASC LIMIT 1"
  );
  return normalizeRunRow(rows[0] || null);
}
