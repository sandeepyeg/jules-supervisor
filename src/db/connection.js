import mysql from 'mysql2/promise';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const forceRealDb = process.env.DB_INTEGRATION_TEST === 'true';

export let useMockDb = !forceRealDb && (process.env.NODE_ENV === 'test' || process.env.USE_MOCK_DB === 'true');

export const inMemoryDb = {
  epics: [],
  phases: [],
  tasks: [],
  qa_log: [],
  telegram_pending: [],
  agent_runs: [],
  agent_run_events: [],
  agent_check_results: [],
  agent_review_approvals: [],
  agent_publications: [],
  agent_repository_memory: [],
  repository_policies: [],
  repository_routing_policies: [],
  repository_runner_configs: [],
  planning_epics: [],
  planning_items: [],
  planning_dependencies: []
};

let db_id_counter = 1;

export function resetInMemoryDb() {
  inMemoryDb.epics = [];
  inMemoryDb.phases = [];
  inMemoryDb.tasks = [];
  inMemoryDb.qa_log = [];
  inMemoryDb.telegram_pending = [];
  inMemoryDb.agent_runs = [];
  inMemoryDb.agent_run_events = [];
  inMemoryDb.agent_check_results = [];
  inMemoryDb.agent_review_approvals = [];
  inMemoryDb.agent_publications = [];
  inMemoryDb.agent_repository_memory = [];
  inMemoryDb.repository_policies = [];
  inMemoryDb.repository_routing_policies = [];
  inMemoryDb.repository_runner_configs = [];
  inMemoryDb.planning_epics = [];
  inMemoryDb.planning_items = [];
  inMemoryDb.planning_dependencies = [];
  db_id_counter = 1;
}

function matchMockRunWhere(run, wherePart, params, startCursor = 0) {
  if (!wherePart) return true;
  let cursor = startCursor;
  const regex = /([a-zA-Z0-9_]+)\s*(<=|>=|=|>|<)\s*\?|\b([a-zA-Z0-9_]+)\s+IS\s+NOT\s+NULL\b|\b([a-zA-Z0-9_]+)\s+IS\s+NULL\b/gi;
  let match;
  while ((match = regex.exec(wherePart)) !== null) {
    if (match[1]) {
      const column = match[1];
      const op = match[2];
      const expected = params[cursor++];
      const actual = run[column];
      if (op === '=') {
        if (String(actual) !== String(expected)) return false;
        continue;
      }
      if (actual === null || actual === undefined) return false;
      const isDateLike = value => value instanceof Date || Object.prototype.toString.call(value) === '[object Date]';
      const left = isDateLike(actual) || isDateLike(expected) ? new Date(actual).getTime() : (typeof actual === 'number' ? actual : String(actual));
      const right = isDateLike(actual) || isDateLike(expected) ? new Date(expected).getTime() : (typeof actual === 'number' ? Number(expected) : String(expected));
      if (op === '>' && !(left > right)) return false;
      if (op === '<' && !(left < right)) return false;
      if (op === '>=' && !(left >= right)) return false;
      if (op === '<=' && !(left <= right)) return false;
    } else if (match[3]) {
      if (run[match[3]] === null || run[match[3]] === undefined) return false;
    } else if (match[4]) {
      if (!(run[match[4]] === null || run[match[4]] === undefined)) return false;
    }
  }
  return true;
}

export function mockQuery(sql, params = []) {
  const sqlNormalized = sql.replace(/\s+/g, ' ').trim();
  const sqlLower = sqlNormalized.toLowerCase();

  // Fenced verification check insertion: INSERT ... SELECT ... FROM agent_runs WHERE ...
  if (sqlNormalized.startsWith('INSERT INTO agent_check_results')
    && /\bSELECT\b/i.test(sqlNormalized)
    && /\bFROM agent_runs\b/i.test(sqlNormalized)) {
    const columnsMatch = sqlNormalized.match(/INSERT INTO agent_check_results\s*\(([^)]+)\)/i);
    const columns = columnsMatch ? columnsMatch[1].split(',').map(col => col.trim()) : [];
    const fromMatch = sqlNormalized.match(/\bFROM agent_runs\s+WHERE\s+(.+)$/i);
    const wherePart = fromMatch ? fromMatch[1] : '';
    const run = inMemoryDb.agent_runs.find(row => Number(row.id) === Number(params[columns.length]));
    if (!run || !matchMockRunWhere(run, wherePart, params, columns.length)) {
      return [{ insertId: 0, affectedRows: 0 }];
    }
    const record = { id: db_id_counter++ };
    columns.forEach((col, idx) => { record[col] = params[idx]; });
    record.created_at = record.created_at || new Date();
    inMemoryDb.agent_check_results.push(record);
    return [{ insertId: record.id, affectedRows: 1 }];
  }

  // Dynamic INSERT handler
  if (sqlNormalized.startsWith('INSERT INTO')) {
    const table = sqlNormalized.split('INSERT INTO')[1].split('(')[0].trim();
    const colsPart = sqlNormalized.split('(')[1].split(')')[0];
    const cols = colsPart.split(',').map(c => c.trim());
    
    const id = db_id_counter++;
    const newRecord = { id };
    
    cols.forEach((col, idx) => {
      newRecord[col] = params[idx];
    });

    if (table === 'epics') {
      newRecord.status = newRecord.status ?? 'active';
      newRecord.created_at = new Date();
      inMemoryDb.epics.push(newRecord);
    } else if (table === 'phases') {
      if (newRecord.status === undefined) newRecord.status = 'draft';
      if (newRecord.main_branch === undefined) newRecord.main_branch = 'main';
      newRecord.phase_branch = newRecord.phase_branch || null;
      newRecord.created_at = new Date();
      newRecord.started_at = null;
      newRecord.completed_at = null;
      inMemoryDb.phases.push(newRecord);
    } else if (table === 'tasks') {
      newRecord.jules_notes = newRecord.jules_notes ?? null;
      newRecord.mode = newRecord.mode ?? 'ai_assisted';
      newRecord.status = newRecord.status ?? 'queued';
      newRecord.depends_on = newRecord.depends_on ?? null;
      newRecord.sort_order = newRecord.sort_order ?? 0;
      newRecord.jules_session_id = newRecord.jules_session_id ?? null;
      newRecord.jules_launched_at = newRecord.jules_launched_at ?? null;
      newRecord.pr_url = newRecord.pr_url ?? null;
      newRecord.pr_number = newRecord.pr_number ?? null;
      newRecord.last_activity_id = newRecord.last_activity_id ?? null;
      newRecord.retry_count = newRecord.retry_count ?? 0;
      newRecord.last_reviewed_sha = newRecord.last_reviewed_sha ?? null;
      newRecord.last_review_verdict = newRecord.last_review_verdict ?? null;
      newRecord.last_review_feedback = newRecord.last_review_feedback ?? null;
      newRecord.pr_revision_count = newRecord.pr_revision_count ?? 0;
      newRecord.nudge_sent = newRecord.nudge_sent ?? false;
      newRecord.escalated = newRecord.escalated ?? false;
      newRecord.created_at = new Date();
      newRecord.updated_at = new Date();
      inMemoryDb.tasks.push(newRecord);
    } else if (table === 'qa_log') {
      newRecord.created_at = new Date();
      inMemoryDb.qa_log.push(newRecord);
    } else if (table === 'telegram_pending') {
      newRecord.reminder_count = 0;
      newRecord.last_reminder_at = new Date();
      newRecord.resolved = 0;
      newRecord.created_at = new Date();
      inMemoryDb.telegram_pending.push(newRecord);
    } else if (table === 'agent_runs') {
      const duplicate = inMemoryDb.agent_runs.some(run =>
        (run.repository_id === newRecord.repository_id
          && run.task_ref === newRecord.task_ref
          && Number(run.attempt) === Number(newRecord.attempt))
        || (newRecord.launch_key && run.launch_key === newRecord.launch_key)
      );
      if (duplicate) {
        const error = new Error('Duplicate entry for agent_runs launch');
        error.code = 'ER_DUP_ENTRY';
        error.errno = 1062;
        throw error;
      }
      newRecord.parent_run_id = newRecord.parent_run_id ?? null;
      newRecord.runner_version = newRecord.runner_version ?? null;
      newRecord.routing_policy_version = newRecord.routing_policy_version ?? null;
      newRecord.routing_reason = newRecord.routing_reason ?? null;
      newRecord.routing_recommendation = newRecord.routing_recommendation ?? null;
      newRecord.review_rework_count = newRecord.review_rework_count ?? 0;
      newRecord.base_commit = newRecord.base_commit ?? null;
      newRecord.result_commit = newRecord.result_commit ?? null;
      newRecord.patch_digest = newRecord.patch_digest ?? null;
      newRecord.terminal_reason = newRecord.terminal_reason ?? null;
      newRecord.failure_category = newRecord.failure_category ?? null;
      newRecord.outcome_summary = newRecord.outcome_summary ?? null;
      newRecord.question = newRecord.question ?? null;
      newRecord.launch_key = newRecord.launch_key ?? null;
      newRecord.claimed_by = newRecord.claimed_by ?? null;
      newRecord.claim_token = newRecord.claim_token ?? null;
      newRecord.verification_token = newRecord.verification_token ?? null;
      newRecord.heartbeat_at = newRecord.heartbeat_at ?? null;
      newRecord.lease_expires_at = newRecord.lease_expires_at ?? null;
      newRecord.cancel_requested_at = newRecord.cancel_requested_at ?? null;
      newRecord.reconciled_by = newRecord.reconciled_by ?? null;
      newRecord.reconciled_at = newRecord.reconciled_at ?? null;
      newRecord.reconciliation_note = newRecord.reconciliation_note ?? null;
      newRecord.queued_at = newRecord.queued_at ?? null;
      newRecord.started_at = newRecord.started_at ?? null;
      newRecord.verifying_at = newRecord.verifying_at ?? null;
      newRecord.completed_at = newRecord.completed_at ?? null;
      newRecord.created_at = newRecord.created_at || new Date();
      newRecord.updated_at = newRecord.updated_at || new Date();
      inMemoryDb.agent_runs.push(newRecord);
    } else if (table === 'agent_run_events') {
      const duplicate = inMemoryDb.agent_run_events.some(event =>
        Number(event.run_id) === Number(newRecord.run_id)
        && (Number(event.seq) === Number(newRecord.seq)
          || (newRecord.dedupe_key && event.dedupe_key === newRecord.dedupe_key))
      );
      if (duplicate) {
        const error = new Error('Duplicate entry for agent_run_events');
        error.code = 'ER_DUP_ENTRY';
        error.errno = 1062;
        throw error;
      }
      newRecord.dedupe_key = newRecord.dedupe_key ?? null;
      newRecord.payload = newRecord.payload ?? null;
      newRecord.created_at = newRecord.created_at || new Date();
      inMemoryDb.agent_run_events.push(newRecord);
    } else if (table === 'agent_check_results') {
      newRecord.created_at = newRecord.created_at || new Date();
      inMemoryDb.agent_check_results.push(newRecord);
    } else if (table === 'agent_review_approvals') {
      newRecord.candidate_revision = newRecord.candidate_revision ?? null;
      newRecord.candidate_patch_digest = newRecord.candidate_patch_digest ?? null;
      newRecord.approved_at = newRecord.approved_at || new Date();
      newRecord.invalidated_at = null;
      newRecord.invalidation_reason = null;
      inMemoryDb.agent_review_approvals.push(newRecord);
    } else if (table === 'agent_publications') {
      const duplicate = inMemoryDb.agent_publications.some(pub =>
        Number(pub.run_id) === Number(newRecord.run_id) && pub.head_branch === newRecord.head_branch
      );
      if (duplicate) {
        const error = new Error('Duplicate entry for agent_publications');
        error.code = 'ER_DUP_ENTRY';
        error.errno = 1062;
        throw error;
      }
      newRecord.status = newRecord.status ?? 'pending';
      newRecord.pr_number = newRecord.pr_number ?? null;
      newRecord.pr_url = newRecord.pr_url ?? null;
      newRecord.head_sha = newRecord.head_sha ?? null;
      newRecord.candidate_revision = newRecord.candidate_revision ?? null;
      newRecord.candidate_patch_digest = newRecord.candidate_patch_digest ?? null;
      newRecord.approved_by = newRecord.approved_by ?? null;
      newRecord.published_by = newRecord.published_by ?? null;
      newRecord.last_error = newRecord.last_error ?? null;
      newRecord.created_at = newRecord.created_at || new Date();
      newRecord.updated_at = newRecord.updated_at || new Date();
      inMemoryDb.agent_publications.push(newRecord);
    } else if (table === 'agent_repository_memory') {
      const duplicate = inMemoryDb.agent_repository_memory.some(item =>
        item.repository_id === newRecord.repository_id
        && item.content_hash === newRecord.content_hash
      );
      if (duplicate) {
        const error = new Error('Duplicate repository memory');
        error.code = 'ER_DUP_ENTRY';
        error.errno = 1062;
        throw error;
      }
      newRecord.kind = newRecord.kind || 'convention';
      newRecord.source_run_id = newRecord.source_run_id ?? null;
      newRecord.source_task_ref = newRecord.source_task_ref ?? null;
      newRecord.created_at = newRecord.created_at || new Date();
      newRecord.updated_at = newRecord.updated_at || new Date();
      inMemoryDb.agent_repository_memory.push(newRecord);
    } else if (table === 'repository_policies') {
      newRecord.updated_at = newRecord.updated_at || new Date();
      inMemoryDb.repository_policies.push(newRecord);
    } else if (table === 'repository_routing_policies') {
      newRecord.updated_at = newRecord.updated_at || new Date();
      inMemoryDb.repository_routing_policies.push(newRecord);
    } else if (table === 'repository_runner_configs') {
      newRecord.updated_at = newRecord.updated_at || new Date();
      inMemoryDb.repository_runner_configs.push(newRecord);
    } else if (table === 'planning_epics') {
      newRecord.status = newRecord.status ?? 'open';
      newRecord.created_at = newRecord.created_at || new Date();
      newRecord.updated_at = newRecord.updated_at || new Date();
      inMemoryDb.planning_epics.push(newRecord);
    } else if (table === 'planning_items') {
      newRecord.type = newRecord.type ?? 'task';
      newRecord.status = newRecord.status ?? 'planned';
      newRecord.issue_mode = newRecord.issue_mode ?? 'internal';
      newRecord.issue_reference = newRecord.issue_reference ?? null;
      newRecord.issue_url = newRecord.issue_url ?? null;
      newRecord.issue_snapshot = newRecord.issue_snapshot ?? null;
      newRecord.task_reference = newRecord.task_reference ?? null;
      newRecord.acceptance_criteria = newRecord.acceptance_criteria ?? null;
      newRecord.approved_scope = newRecord.approved_scope ?? null;
      newRecord.check_profile = newRecord.check_profile ?? null;
      newRecord.base_commit = newRecord.base_commit ?? null;
      newRecord.instructions = newRecord.instructions ?? null;
      newRecord.current_run_id = newRecord.current_run_id ?? null;
      newRecord.created_at = newRecord.created_at || new Date();
      newRecord.updated_at = newRecord.updated_at || new Date();
      inMemoryDb.planning_items.push(newRecord);
    } else if (table === 'planning_dependencies') {
      const duplicate = inMemoryDb.planning_dependencies.some(dep =>
        Number(dep.item_id) === Number(newRecord.item_id)
        && Number(dep.depends_on_item_id) === Number(newRecord.depends_on_item_id)
      );
      if (duplicate) {
        const error = new Error('Duplicate planning dependency');
        error.code = 'ER_DUP_ENTRY';
        error.errno = 1062;
        throw error;
      }
      newRecord.created_at = newRecord.created_at || new Date();
      inMemoryDb.planning_dependencies.push(newRecord);
    }
    
    return [{ insertId: id, affectedRows: 1 }];
  }

  // Agent Supervisor run queries
  if (sqlNormalized.startsWith('SELECT * FROM agent_runs WHERE id = ?')) {
    const run = inMemoryDb.agent_runs.find(r => Number(r.id) === Number(params[0]));
    return [run ? [run] : []];
  }

  if (sqlNormalized.startsWith('SELECT * FROM agent_runs WHERE repository_id = ? AND task_ref = ? AND attempt = ?')) {
    const run = inMemoryDb.agent_runs.find(r =>
      r.repository_id === params[0] && r.task_ref === params[1] && Number(r.attempt) === Number(params[2])
    );
    return [run ? [run] : []];
  }

  if (sqlNormalized.startsWith('SELECT * FROM agent_runs WHERE repository_id = ? AND task_ref = ? ORDER BY attempt DESC')) {
    const matches = inMemoryDb.agent_runs
      .filter(r => r.repository_id === params[0] && r.task_ref === params[1])
      .sort((a, b) => Number(b.attempt) - Number(a.attempt));
    return [matches.length ? [matches[0]] : []];
  }

  if (sqlNormalized.startsWith('SELECT * FROM agent_runs WHERE repository_id = ? AND task_ref = ? ORDER BY attempt ASC')) {
    const matches = inMemoryDb.agent_runs
      .filter(r => r.repository_id === params[0] && r.task_ref === params[1])
      .sort((a, b) => Number(a.attempt) - Number(b.attempt));
    return [matches];
  }

  if (sqlNormalized.startsWith('SELECT * FROM agent_runs WHERE repository_id = ? AND status = ? ORDER BY id DESC LIMIT ? OFFSET ?')) {
    const limit = Number(params[2]) || 50;
    const offset = Number(params[3]) || 0;
    const matches = inMemoryDb.agent_runs
      .filter(r => r.repository_id === params[0] && r.status === params[1])
      .sort((a, b) => Number(b.id) - Number(a.id))
      .slice(offset, offset + limit);
    return [matches];
  }

  if (sqlNormalized.startsWith('SELECT * FROM agent_runs WHERE repository_id = ? ORDER BY id DESC LIMIT ? OFFSET ?')) {
    const limit = Number(params[1]) || 50;
    const offset = Number(params[2]) || 0;
    const matches = inMemoryDb.agent_runs
      .filter(r => r.repository_id === params[0])
      .sort((a, b) => Number(b.id) - Number(a.id))
      .slice(offset, offset + limit);
    return [matches];
  }

  if (sqlNormalized.startsWith('SELECT COUNT(*) as count FROM agent_runs WHERE repository_id = ? AND status = ?')) {
    const count = inMemoryDb.agent_runs.filter(r => r.repository_id === params[0] && r.status === params[1]).length;
    return [[{ count }]];
  }

  if (sqlNormalized.startsWith('SELECT COUNT(*) as count FROM agent_runs WHERE repository_id = ?')) {
    const count = inMemoryDb.agent_runs.filter(r => r.repository_id === params[0]).length;
    return [[{ count }]];
  }

  if (sqlNormalized.startsWith("SELECT * FROM agent_runs WHERE status IN ('running', 'verifying')")) {
    return [inMemoryDb.agent_runs.filter(r => ['running', 'verifying'].includes(r.status))];
  }

  if (sqlNormalized.startsWith("SELECT * FROM agent_runs WHERE status = 'queued' ORDER BY id ASC LIMIT 1")) {
    const matches = inMemoryDb.agent_runs
      .filter(r => r.status === 'queued')
      .sort((a, b) => Number(a.id) - Number(b.id));
    return [matches.length ? [matches[0]] : []];
  }

  if (sqlNormalized.startsWith('UPDATE agent_runs SET')) {
    const [setPart, wherePart] = sqlNormalized.split(/\s+WHERE\s+/i);
    const setMatches = [...setPart.matchAll(/([a-zA-Z0-9_]+)\s*=\s*\?/g)];
    // updateRunConditional always starts the WHERE clause with `id = ?`.
    const runId = params[setMatches.length];
    const run = inMemoryDb.agent_runs.find(r => Number(r.id) === Number(runId));
    let affectedRows = 0;
    if (run && matchMockRunWhere(run, wherePart, params, setMatches.length)) {
      setMatches.forEach((match, idx) => {
        run[match[1]] = params[idx];
      });
      affectedRows = 1;
    }
    return [{ affectedRows }];
  }

  if (sqlNormalized.startsWith('SELECT * FROM agent_run_events WHERE run_id = ? AND dedupe_key = ?')) {
    const event = inMemoryDb.agent_run_events.find(e =>
      Number(e.run_id) === Number(params[0]) && e.dedupe_key === params[1]
    );
    return [event ? [event] : []];
  }

  if (sqlNormalized.startsWith('SELECT MAX(seq) as maxSeq FROM agent_run_events WHERE run_id = ?')) {
    const seqs = inMemoryDb.agent_run_events
      .filter(e => Number(e.run_id) === Number(params[0]))
      .map(e => Number(e.seq));
    const maxSeq = seqs.length ? Math.max(...seqs) : null;
    return [[{ maxSeq }]];
  }

  if (sqlNormalized.startsWith('SELECT * FROM agent_run_events WHERE id = ?')) {
    const event = inMemoryDb.agent_run_events.find(e => Number(e.id) === Number(params[0]));
    return [event ? [event] : []];
  }

  if (sqlNormalized.startsWith('SELECT * FROM agent_run_events WHERE run_id = ? ORDER BY seq ASC LIMIT ? OFFSET ?')) {
    const limit = Number(params[1]) || 100;
    const offset = Number(params[2]) || 0;
    const events = inMemoryDb.agent_run_events
      .filter(e => Number(e.run_id) === Number(params[0]))
      .sort((a, b) => Number(a.seq) - Number(b.seq))
      .slice(offset, offset + limit);
    return [events];
  }

  if (sqlNormalized.startsWith('SELECT COUNT(*) as count FROM agent_run_events WHERE run_id = ?')) {
    const count = inMemoryDb.agent_run_events.filter(e => Number(e.run_id) === Number(params[0])).length;
    return [[{ count }]];
  }

  if (sqlNormalized.startsWith('SELECT * FROM agent_check_results WHERE id = ?')) {
    const result = inMemoryDb.agent_check_results.find(r => Number(r.id) === Number(params[0]));
    return [result ? [result] : []];
  }

  if (sqlNormalized.startsWith('SELECT * FROM agent_check_results WHERE run_id = ? ORDER BY id ASC')) {
    const rows = inMemoryDb.agent_check_results
      .filter(r => Number(r.run_id) === Number(params[0]))
      .sort((a, b) => Number(a.id) - Number(b.id));
    return [rows];
  }

  if (sqlNormalized.startsWith('SELECT * FROM agent_review_approvals WHERE run_id = ? AND invalidated_at IS NULL ORDER BY id DESC LIMIT 1')) {
    const matches = inMemoryDb.agent_review_approvals
      .filter(a => Number(a.run_id) === Number(params[0]) && !a.invalidated_at)
      .sort((a, b) => Number(b.id) - Number(a.id));
    return [matches.length ? [matches[0]] : []];
  }

  if (sqlNormalized.startsWith('SELECT * FROM agent_review_approvals WHERE id = ?')) {
    const approval = inMemoryDb.agent_review_approvals.find(a => Number(a.id) === Number(params[0]));
    return [approval ? [approval] : []];
  }

  if (sqlNormalized.startsWith('SELECT * FROM agent_review_approvals WHERE run_id = ? ORDER BY id ASC')) {
    const rows = inMemoryDb.agent_review_approvals
      .filter(a => Number(a.run_id) === Number(params[0]))
      .sort((a, b) => Number(a.id) - Number(b.id));
    return [rows];
  }

  if (sqlNormalized.startsWith('UPDATE agent_review_approvals SET')) {
    const [setPart, wherePart] = sqlNormalized.split(/\s+WHERE\s+/i);
    const setMatches = [...setPart.matchAll(/([a-zA-Z0-9_]+)\s*=\s*\?/g)];
    const whereMatches = [...(wherePart || '').matchAll(/([a-zA-Z0-9_]+)\s*=\s*\?/g)];
    let cursor = setMatches.length;
    const conditions = [];
    for (const match of whereMatches) {
      conditions.push({ column: match[1], value: params[cursor] });
      cursor += 1;
    }
    let affectedRows = 0;
    for (const approval of inMemoryDb.agent_review_approvals) {
      const matchesInvalidatedNull = /invalidated_at\s+IS\s+NULL/i.test(wherePart || '');
      let whereOk = conditions.every(c => String(approval[c.column]) === String(c.value));
      if (matchesInvalidatedNull && approval.invalidated_at) whereOk = false;
      if (!whereOk) continue;
      setMatches.forEach((match, idx) => {
        approval[match[1]] = params[idx];
      });
      affectedRows += 1;
    }
    return [{ affectedRows }];
  }

  if (sqlNormalized.startsWith('SELECT * FROM agent_publications WHERE id = ?')) {
    const pub = inMemoryDb.agent_publications.find(p => Number(p.id) === Number(params[0]));
    return [pub ? [pub] : []];
  }

  if (sqlNormalized.startsWith('SELECT * FROM agent_publications WHERE run_id = ? AND head_branch = ? LIMIT 1')) {
    const pub = inMemoryDb.agent_publications.find(p =>
      Number(p.run_id) === Number(params[0]) && p.head_branch === params[1]
    );
    return [pub ? [pub] : []];
  }

  if (sqlNormalized.startsWith('SELECT * FROM agent_publications WHERE run_id = ? ORDER BY id DESC LIMIT 1')) {
    const matches = inMemoryDb.agent_publications
      .filter(p => Number(p.run_id) === Number(params[0]))
      .sort((a, b) => Number(b.id) - Number(a.id));
    return [matches.length ? [matches[0]] : []];
  }

  if (sqlNormalized.startsWith('SELECT * FROM agent_publications WHERE run_id = ? ORDER BY id ASC')) {
    const rows = inMemoryDb.agent_publications
      .filter(p => Number(p.run_id) === Number(params[0]))
      .sort((a, b) => Number(a.id) - Number(b.id));
    return [rows];
  }

  if (sqlNormalized.startsWith('UPDATE agent_publications SET')) {
    const [setPart, wherePart] = sqlNormalized.split(/\s+WHERE\s+/i);
    const setMatches = [...setPart.matchAll(/([a-zA-Z0-9_]+)\s*=\s*\?/g)];
    const whereMatches = [...(wherePart || '').matchAll(/([a-zA-Z0-9_]+)\s*=\s*\?/g)];
    let cursor = setMatches.length;
    const conditions = [];
    for (const match of whereMatches) {
      conditions.push({ column: match[1], value: params[cursor] });
      cursor += 1;
    }
    let affectedRows = 0;
    for (const pub of inMemoryDb.agent_publications) {
      const whereOk = conditions.every(c => String(pub[c.column]) === String(c.value));
      if (!whereOk) continue;
      setMatches.forEach((match, idx) => {
        pub[match[1]] = params[idx];
      });
      affectedRows += 1;
    }
    return [{ affectedRows }];
  }

  if (sqlNormalized.startsWith('SELECT * FROM planning_epics WHERE repository_id = ?')) {
    return [inMemoryDb.planning_epics.filter(e => e.repository_id === params[0]).sort((a, b) => Number(a.id) - Number(b.id))];
  }
  if (sqlNormalized.startsWith('SELECT * FROM planning_epics WHERE id = ?')) {
    const epic = inMemoryDb.planning_epics.find(e => Number(e.id) === Number(params[0]));
    return [epic ? [epic] : []];
  }
  if (sqlNormalized.startsWith('SELECT * FROM planning_items WHERE repository_id = ?')) {
    return [inMemoryDb.planning_items.filter(i => i.repository_id === params[0]).sort((a, b) => Number(a.id) - Number(b.id))];
  }
  if (sqlNormalized.startsWith('SELECT * FROM planning_items WHERE epic_id = ?')) {
    return [inMemoryDb.planning_items.filter(i => Number(i.epic_id) === Number(params[0])).sort((a, b) => Number(a.id) - Number(b.id))];
  }
  if (sqlNormalized.startsWith('SELECT * FROM planning_items WHERE id = ?')) {
    const item = inMemoryDb.planning_items.find(i => Number(i.id) === Number(params[0]));
    return [item ? [item] : []];
  }
  if (sqlNormalized.startsWith('SELECT * FROM planning_dependencies WHERE item_id = ? AND depends_on_item_id = ?')) {
    const dep = inMemoryDb.planning_dependencies.find(d =>
      Number(d.item_id) === Number(params[0]) && Number(d.depends_on_item_id) === Number(params[1])
    );
    return [dep ? [dep] : []];
  }
  if (sqlNormalized.startsWith('SELECT * FROM planning_dependencies WHERE item_id = ?')) {
    return [inMemoryDb.planning_dependencies.filter(d => Number(d.item_id) === Number(params[0]))];
  }
  if (sqlNormalized.startsWith('DELETE FROM planning_dependencies WHERE item_id = ? AND depends_on_item_id = ?')) {
    const before = inMemoryDb.planning_dependencies.length;
    inMemoryDb.planning_dependencies = inMemoryDb.planning_dependencies.filter(d =>
      !(Number(d.item_id) === Number(params[0]) && Number(d.depends_on_item_id) === Number(params[1]))
    );
    return [{ affectedRows: before - inMemoryDb.planning_dependencies.length }];
  }
  if (sqlNormalized.startsWith('UPDATE planning_epics SET') || sqlNormalized.startsWith('UPDATE planning_items SET')) {
    const isEpic = sqlNormalized.startsWith('UPDATE planning_epics SET');
    const [setPart, wherePart] = sqlNormalized.split(/\s+WHERE\s+/i);
    const setMatches = [...setPart.matchAll(/([a-zA-Z0-9_]+)\s*=\s*\?/g)];
    const whereMatches = [...(wherePart || '').matchAll(/([a-zA-Z0-9_]+)\s*=\s*\?/g)];
    let cursor = setMatches.length;
    const conditions = [];
    for (const match of whereMatches) {
      conditions.push({ column: match[1], value: params[cursor] });
      cursor += 1;
    }
    const collection = isEpic ? inMemoryDb.planning_epics : inMemoryDb.planning_items;
    let affectedRows = 0;
    for (const row of collection) {
      if (!conditions.every(c => String(row[c.column]) === String(c.value))) continue;
      setMatches.forEach((match, idx) => { row[match[1]] = params[idx]; });
      affectedRows += 1;
    }
    return [{ affectedRows }];
  }

  if (sqlNormalized.startsWith('SELECT * FROM agent_repository_memory WHERE repository_id = ? AND content_hash = ? LIMIT 1')) {
    const row = inMemoryDb.agent_repository_memory.find(item =>
      item.repository_id === params[0] && item.content_hash === params[1]
    );
    return [row ? [row] : []];
  }

  if (sqlNormalized.startsWith('SELECT * FROM agent_repository_memory WHERE repository_id = ? ORDER BY updated_at DESC, id DESC LIMIT ?')) {
    const limit = Number(params[1]) || 25;
    const rows = inMemoryDb.agent_repository_memory
      .filter(item => item.repository_id === params[0])
      .sort((a, b) => {
        const timeDiff = new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime();
        return timeDiff || Number(b.id) - Number(a.id);
      })
      .slice(0, limit);
    return [rows];
  }

  if (sqlNormalized.startsWith('DELETE FROM agent_repository_memory WHERE id = ? AND repository_id = ?')) {
    const before = inMemoryDb.agent_repository_memory.length;
    inMemoryDb.agent_repository_memory = inMemoryDb.agent_repository_memory.filter(item =>
      !(Number(item.id) === Number(params[0]) && item.repository_id === params[1])
    );
    return [{ affectedRows: before - inMemoryDb.agent_repository_memory.length }];
  }

  if (sqlNormalized.startsWith('SELECT * FROM repository_routing_policies WHERE repository_id = ?')) {
    const policy = inMemoryDb.repository_routing_policies.find(p => p.repository_id === params[0]);
    return [policy ? [policy] : []];
  }

  if (sqlNormalized.startsWith('UPDATE repository_routing_policies SET')) {
    const [setPart, wherePart] = sqlNormalized.split(/\s+WHERE\s+/i);
    const setMatches = [...setPart.matchAll(/([a-zA-Z0-9_]+)\s*=\s*\?/g)];
    const repositoryId = params[params.length - 1];
    const policy = inMemoryDb.repository_routing_policies.find(p => p.repository_id === repositoryId);
    if (policy) {
      setMatches.forEach((match, idx) => {
        policy[match[1]] = params[idx];
      });
      return [{ affectedRows: 1 }];
    }
    return [{ affectedRows: 0 }];
  }

  if (sqlNormalized.startsWith('SELECT * FROM repository_policies WHERE repository_id = ?')) {
    const policy = inMemoryDb.repository_policies.find(p => p.repository_id === params[0]);
    return [policy ? [policy] : []];
  }

  if (sqlNormalized.startsWith('UPDATE repository_policies SET')) {
    const [setPart, wherePart] = sqlNormalized.split(/\s+WHERE\s+/i);
    const setMatches = [...setPart.matchAll(/([a-zA-Z0-9_]+)\s*=\s*\?/g)];
    const repositoryId = params[params.length - 1];
    const policy = inMemoryDb.repository_policies.find(p => p.repository_id === repositoryId);
    if (policy) {
      setMatches.forEach((match, idx) => {
        policy[match[1]] = params[idx];
      });
      return [{ affectedRows: 1 }];
    }
    return [{ affectedRows: 0 }];
  }

  if (sqlNormalized.startsWith('SELECT * FROM repository_runner_configs WHERE repository_id = ?')) {
    const config = inMemoryDb.repository_runner_configs.find(c => c.repository_id === params[0]);
    return [config ? [config] : []];
  }

  if (sqlNormalized.startsWith('UPDATE repository_runner_configs SET')) {
    const [setPart, wherePart] = sqlNormalized.split(/\s+WHERE\s+/i);
    const setMatches = [...setPart.matchAll(/([a-zA-Z0-9_]+)\s*=\s*\?/g)];
    const repositoryId = params[params.length - 1];
    const config = inMemoryDb.repository_runner_configs.find(c => c.repository_id === repositoryId);
    if (config) {
      setMatches.forEach((match, idx) => {
        config[match[1]] = params[idx];
      });
      return [{ affectedRows: 1 }];
    }
    return [{ affectedRows: 0 }];
  }

  // SELECT * FROM epics WHERE id = ?
  if (sqlNormalized.startsWith('SELECT * FROM epics WHERE id = ?')) {
    const res = inMemoryDb.epics.find(e => e.id == params[0]);
    return [res ? [res] : []];
  }

  // SELECT COUNT(*) as escalatedCount FROM tasks WHERE escalated = TRUE
  if (sqlNormalized.includes('as escalatedCount FROM tasks')) {
    const count = inMemoryDb.tasks.filter(t => t.escalated === true || t.escalated === 1).length;
    return [[{ escalatedCount: count }]];
  }

  // SELECT COUNT(*) as count FROM tasks WHERE status IN ('running', 'waiting_answer')
  if (sqlLower.includes('count') && sqlLower.includes('from tasks')) {
    if (sqlLower.includes("status in ('running', 'waiting_answer')")) {
      const cnt = inMemoryDb.tasks.filter(t => t.status === 'running' || t.status === 'waiting_answer').length;
      return [[{ count: cnt }]];
    }
    if (sqlLower.includes('jules_session_id is not null')) {
      const oneDayAgo = Date.now() - 24 * 60 * 60 * 1000;
      const countLastDayOnly = sqlLower.includes('now() - interval 1 day');
      const cnt = inMemoryDb.tasks.filter(t => {
        if (!t.jules_session_id) return false;
        if (!countLastDayOnly) return true;
        const launchTime = t.jules_launched_at || t.updated_at || t.created_at;
        return new Date(launchTime).getTime() >= oneDayAgo;
      }).length;
      return [[{ count: cnt }]];
    }
    return [[{ count: inMemoryDb.tasks.length }]];
  }

  // SELECT MIN(COALESCE(...)) as oldestCreatedAt FROM tasks WHERE jules_session_id IS NOT NULL ...
  if (sqlLower.includes('oldestcreatedat') && sqlLower.includes('from tasks')) {
    const oneDayAgo = Date.now() - 24 * 60 * 60 * 1000;
    const timestamps = inMemoryDb.tasks
      .filter(t => {
        if (!t.jules_session_id) return false;
        const launchTime = t.jules_launched_at || t.updated_at || t.created_at;
        return new Date(launchTime).getTime() >= oneDayAgo;
      })
      .map(t => new Date(t.jules_launched_at || t.updated_at || t.created_at).getTime());
    return [[{ oldestCreatedAt: timestamps.length ? new Date(Math.min(...timestamps)) : null }]];
  }

  // SELECT * FROM tasks WHERE status = 'running' AND COALESCE(jules_launched_at, created_at) <= NOW() - INTERVAL ? MINUTE
  if (sqlNormalized.includes("FROM tasks WHERE status = 'running' AND COALESCE(jules_launched_at, created_at)")) {
    const thresholdMins = params[0] || 30;
    const cutoff = Date.now() - thresholdMins * 60 * 1000;
    const res = inMemoryDb.tasks.filter(t => {
      if (t.status !== 'running') return false;
      const launchedAt = t.jules_launched_at || t.created_at;
      return launchedAt && new Date(launchedAt).getTime() <= cutoff;
    });
    return [[res]];
  }

  // SELECT * FROM epics ORDER BY id DESC
  if (sqlNormalized.startsWith('SELECT * FROM epics ORDER BY')) {
    return [[...inMemoryDb.epics].sort((a, b) => b.id - a.id)];
  }

  // SELECT * FROM phases WHERE id = ?
  if (sqlNormalized.startsWith('SELECT * FROM phases WHERE id = ?')) {
    const res = inMemoryDb.phases.find(p => p.id == params[0]);
    return [res ? [res] : []];
  }

  // SELECT * FROM phases WHERE epic_id = ? ORDER BY id DESC LIMIT 1
  if (sqlNormalized.includes('FROM phases WHERE epic_id = ? ORDER BY id DESC')) {
    const epicPhases = inMemoryDb.phases.filter(p => p.epic_id == params[0]).sort((a, b) => b.id - a.id);
    return [epicPhases.length ? [epicPhases[0]] : []];
  }

  // SELECT * FROM phases WHERE epic_id = ? ORDER BY id ASC
  if (sqlNormalized.includes('FROM phases WHERE epic_id = ? ORDER BY id ASC')) {
    return [inMemoryDb.phases.filter(p => p.epic_id == params[0]).sort((a, b) => a.id - b.id)];
  }

  // SELECT * FROM phases ORDER BY created_at DESC
  if (sqlNormalized.startsWith('SELECT * FROM phases ORDER BY')) {
    return [[...inMemoryDb.phases].sort((a, b) => b.created_at - a.created_at)];
  }

  // SELECT * FROM phases WHERE status = 'queued'
  if (sqlNormalized.startsWith("SELECT * FROM phases WHERE status = 'queued'")) {
    return [inMemoryDb.phases.filter(p =>
      p.status === 'queued'
      || (p.status === 'draft' && p.epic_id !== null && p.epic_id !== undefined && p.depends_on_phase_id !== null && p.depends_on_phase_id !== undefined)
    )];
  }

  // SELECT id FROM phases WHERE status = 'complete'
  if (sqlNormalized.startsWith("SELECT id FROM phases WHERE status = 'complete'")) {
    return [inMemoryDb.phases.filter(p => p.status === 'complete').map(p => ({ id: p.id }))];
  }

  // SELECT id FROM phases WHERE status = 'active'
  if (sqlNormalized.startsWith("SELECT id FROM phases WHERE status = 'active'")) {
    return [inMemoryDb.phases.filter(p => p.status === 'active').map(p => ({ id: p.id }))];
  }

  // SELECT * FROM tasks WHERE id = ?
  if (sqlNormalized.startsWith('SELECT * FROM tasks WHERE id = ?')) {
    const res = inMemoryDb.tasks.find(t => t.id == params[0]);
    return [res ? [res] : []];
  }

  // SELECT status, title FROM tasks WHERE phase_id = ?
  if (sqlNormalized.includes('SELECT status, title FROM tasks WHERE phase_id = ?')) {
    return [inMemoryDb.tasks.filter(t => t.phase_id == params[0]).map(t => ({ status: t.status, title: t.title }))];
  }

  // SELECT * FROM tasks WHERE phase_id = ? AND status IN ('running', 'waiting_answer', 'pr_open')
  if (sqlNormalized.includes("status IN ('running', 'waiting_answer', 'pr_open')") || sqlNormalized.includes("status IN ('running','waiting_answer','pr_open')")) {
    return [inMemoryDb.tasks.filter(t => t.phase_id == params[0] && ['running', 'waiting_answer', 'pr_open'].includes(t.status))];
  }

  // SELECT MAX(sort_order) as maxSort FROM tasks WHERE phase_id = ?
  if (sqlNormalized.startsWith('SELECT MAX(sort_order) as maxSort FROM tasks WHERE phase_id = ?')) {
    const phaseTasks = inMemoryDb.tasks.filter(t => t.phase_id == params[0]);
    const maxSort = phaseTasks.length
      ? Math.max(...phaseTasks.map(t => Number(t.sort_order || 0)))
      : null;
    return [[{ maxSort }]];
  }

  // SELECT * FROM tasks WHERE phase_id = ? ORDER BY sort_order ASC
  if (sqlNormalized.includes('SELECT * FROM tasks WHERE phase_id = ? ORDER BY sort_order ASC')) {
    return [inMemoryDb.tasks.filter(t => t.phase_id == params[0]).sort((a, b) => a.sort_order - b.sort_order)];
  }

  // SELECT * FROM tasks WHERE phase_id = ?
  if (sqlNormalized.startsWith('SELECT * FROM tasks WHERE phase_id = ?')) {
    return [inMemoryDb.tasks.filter(t => t.phase_id == params[0])];
  }

  // SELECT * FROM telegram_pending WHERE telegram_message_id = ? AND resolved = FALSE LIMIT 1
  if (sqlNormalized.startsWith('SELECT * FROM telegram_pending WHERE telegram_message_id = ? AND resolved = FALSE')) {
    const res = inMemoryDb.telegram_pending.find(p => p.telegram_message_id === params[0] && p.resolved === 0);
    return [res ? [res] : []];
  }

  // SELECT * FROM telegram_pending WHERE task_id = ?
  if (sqlNormalized.startsWith('SELECT * FROM telegram_pending WHERE task_id = ?')) {
    return [inMemoryDb.telegram_pending.filter(p => p.task_id === params[0])];
  }

  // SELECT * FROM telegram_pending WHERE resolved = FALSE AND last_reminder_at < DATE_SUB(NOW(), INTERVAL ? SECOND)
  if (sqlNormalized.startsWith('SELECT * FROM telegram_pending WHERE resolved = FALSE')) {
    return [[]];
  }

  // SELECT * FROM qa_log WHERE task_id = ? ORDER BY id DESC
  if (sqlNormalized.startsWith('SELECT * FROM qa_log WHERE task_id = ? ORDER BY id DESC')) {
    return [inMemoryDb.qa_log.filter(q => q.task_id === params[0]).sort((a, b) => b.id - a.id)];
  }

  // SELECT id FROM qa_log WHERE task_id = ? AND jules_question = ? LIMIT 1
  if (sqlNormalized.startsWith('SELECT id FROM qa_log WHERE task_id = ? AND jules_question = ?')) {
    const res = inMemoryDb.qa_log.find(q => q.task_id === params[0] && q.jules_question === params[1]);
    return [res ? [{ id: res.id }] : []];
  }

  // SELECT q.*, t.title as task_title FROM qa_log q JOIN tasks t ON q.task_id = t.id WHERE t.phase_id = ? ORDER BY q.created_at DESC
  if (sqlNormalized.includes('FROM qa_log q JOIN tasks t ON q.task_id = t.id WHERE t.phase_id = ?')) {
    const logs = [];
    for (const q of inMemoryDb.qa_log) {
      const task = inMemoryDb.tasks.find(t => t.id === q.task_id);
      if (task && task.phase_id === params[0]) {
        logs.push({ ...q, task_title: task.title });
      }
    }
    return [logs.sort((a, b) => b.created_at - a.created_at)];
  }

  // SELECT COUNT(*) as pendingCount FROM telegram_pending tp JOIN tasks t ON tp.task_id = t.id WHERE t.phase_id = ? AND tp.resolved = FALSE
  if (sqlNormalized.includes('as pendingCount FROM telegram_pending')) {
    const count = inMemoryDb.telegram_pending.filter(p => {
      const task = inMemoryDb.tasks.find(t => t.id === p.task_id);
      return task && task.phase_id === params[0] && (p.resolved === 0 || p.resolved === false);
    }).length;
    return [[{ pendingCount: count }]];
  }

  // UPDATE phases SET
  if (sqlNormalized.startsWith('UPDATE phases SET')) {
    const phaseId = params[params.length - 1];
    const phase = inMemoryDb.phases.find(p => p.id === phaseId);
    if (phase) {
      const matches = [...sqlNormalized.matchAll(/([a-zA-Z0-9_]+)\s*=\s*\?/g)];
      matches.forEach((match, idx) => {
        const col = match[1];
        phase[col] = params[idx];
      });
    }
    return [{}];
  }

  // UPDATE tasks SET
  if (sqlNormalized.startsWith('UPDATE tasks SET')) {
    const taskId = params[params.length - 1];
    const task = inMemoryDb.tasks.find(t => t.id === taskId);
    if (task) {
      const matches = [...sqlNormalized.matchAll(/([a-zA-Z0-9_]+)\s*=\s*\?/g)];
      matches.forEach((match, idx) => {
        const col = match[1];
        task[col] = params[idx];
      });
    }
    return [{}];
  }

  // UPDATE telegram_pending SET
  if (sqlNormalized.startsWith('UPDATE telegram_pending SET')) {
    const id = params[params.length - 1];
    const pending = inMemoryDb.telegram_pending.find(p => p.id === id);
    if (pending) {
      if (sqlNormalized.includes('resolved = TRUE') || sqlNormalized.includes('resolved = true')) {
        pending.resolved = 1;
      }
      if (sqlNormalized.includes('reminder_count = reminder_count + 1')) {
        pending.reminder_count++;
        pending.last_reminder_at = new Date();
      }
      const matches = [...sqlNormalized.matchAll(/([a-zA-Z0-9_]+)\s*=\s*\?/g)];
      matches.forEach((match, idx) => {
        const col = match[1];
        pending[col] = params[idx];
      });
    }
    return [{}];
  }

  // DELETE FROM phases WHERE id = ?
  if (sqlNormalized.startsWith('DELETE FROM phases WHERE id = ?')) {
    const phaseId = params[0];
    inMemoryDb.phases = inMemoryDb.phases.filter(p => p.id !== phaseId);
    inMemoryDb.tasks = inMemoryDb.tasks.filter(t => t.phase_id !== phaseId);
    return [{}];
  }

  if (sqlNormalized === 'SELECT 1') {
    return [[{ '1': 1 }]];
  }

  console.warn(`Unmatched mock query: ${sqlNormalized}`);
  return [[]];
}

const realPool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT || '3306'),
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME || 'jules_supervisor',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0
});

export const pool = {
  query: async (sql, params) => {
    if (useMockDb) {
      return mockQuery(sql, params);
    }
    try {
      return await realPool.query(sql, params);
    } catch (err) {
      if (!forceRealDb && (err.code === 'ECONNREFUSED' || err.message?.includes('ECONNREFUSED'))) {
        console.warn('MySQL connection refused. Falling back to in-memory database mock.');
        useMockDb = true;
        return mockQuery(sql, params);
      }
      throw err;
    }
  },
  getConnection: async () => {
    if (useMockDb) {
      return {
        query: async (sql, params) => mockQuery(sql, params),
        beginTransaction: async () => {},
        commit: async () => {},
        rollback: async () => {},
        release: () => {}
      };
    }
    try {
      const conn = await realPool.getConnection();
      return conn;
    } catch (err) {
      if (!forceRealDb && (err.code === 'ECONNREFUSED' || err.message?.includes('ECONNREFUSED'))) {
        console.warn('MySQL connection refused in getConnection. Falling back to in-memory database mock.');
        useMockDb = true;
        return {
          query: async (sql, params) => mockQuery(sql, params),
          beginTransaction: async () => {},
          commit: async () => {},
          rollback: async () => {},
          release: () => {}
        };
      }
      throw err;
    }
  },
  end: async () => {
    if (useMockDb) return;
    return realPool.end();
  }
};

export async function runSchema() {
  if (useMockDb) {
    console.log('Database schema initialization bypassed in Mock DB mode.');
    return;
  }
  const schemaPath = path.join(__dirname, 'schema.sql');
  const schemaSql = fs.readFileSync(schemaPath, 'utf8');
  
  const statements = schemaSql
    .split(';')
    .map(st => st.trim())
    .filter(st => {
      if (!st) return false;
      if (st.startsWith('--') || st.startsWith('/*')) return false;
      const upper = st.toUpperCase();
      if (upper.startsWith('CREATE DATABASE') || upper.startsWith('USE ')) return false;
      return true;
    });

  let connection;
  try {
    connection = await pool.getConnection();
  } catch (error) {
    if (!forceRealDb && (error.code === 'ECONNREFUSED' || error.message?.includes('ECONNREFUSED'))) {
      console.warn('MySQL connection refused in runSchema. Falling back to in-memory database mock.');
      useMockDb = true;
      return;
    }
    throw error;
  }

  try {
    for (const statement of statements) {
      try {
        await connection.query(statement);
      } catch (error) {
        // ALTER TABLE ADD COLUMN statements re-run on every boot; ignore "column
        // already exists" so a statement after the first boot doesn't abort the rest.
        if (error.code === 'ER_DUP_FIELDNAME') {
          continue;
        }
        throw error;
      }
    }
    console.log('Database schema checked/initialized successfully.');
  } catch (error) {
    console.error('Error initializing database schema:', error);
    throw error;
  } finally {
    connection.release();
  }
}
