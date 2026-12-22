import { pool } from '../db/connection.js';

function parseMaybeJson(value) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function normalizeItem(row) {
  if (!row) return null;
  return {
    ...row,
    issue_snapshot: parseMaybeJson(row.issue_snapshot),
    acceptance_criteria: parseMaybeJson(row.acceptance_criteria),
    approved_scope: parseMaybeJson(row.approved_scope),
    check_profile: parseMaybeJson(row.check_profile)
  };
}

export async function listPlanningEpics(repositoryId) {
  const [rows] = await pool.query(
    'SELECT * FROM planning_epics WHERE repository_id = ? ORDER BY id ASC',
    [repositoryId]
  );
  return rows;
}

export async function getPlanningEpic(epicId) {
  const [rows] = await pool.query('SELECT * FROM planning_epics WHERE id = ?', [epicId]);
  return rows[0] || null;
}

export async function createPlanningEpic({ repositoryId, title, description = null, status = 'open' }) {
  const now = new Date();
  const [result] = await pool.query(
    'INSERT INTO planning_epics (repository_id, title, description, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [repositoryId, title, description, status, now, now]
  );
  return getPlanningEpic(result.insertId);
}

const EPIC_UPDATE_FIELDS = new Set(['title', 'description', 'status', 'updated_at']);

export async function updatePlanningEpic(epicId, fields) {
  const entries = Object.entries(fields).filter(([key]) => EPIC_UPDATE_FIELDS.has(key));
  if (entries.length === 0) return getPlanningEpic(epicId);
  const sets = entries.map(([key]) => `${key} = ?`);
  const values = entries.map(([, value]) => value);
  values.push(epicId);
  await pool.query(`UPDATE planning_epics SET ${sets.join(', ')} WHERE id = ?`, values);
  return getPlanningEpic(epicId);
}

export async function listPlanningItems(repositoryId) {
  const [rows] = await pool.query(
    'SELECT * FROM planning_items WHERE repository_id = ? ORDER BY id ASC',
    [repositoryId]
  );
  return rows.map(normalizeItem);
}

export async function listPlanningItemsForEpic(epicId) {
  const [rows] = await pool.query(
    'SELECT * FROM planning_items WHERE epic_id = ? ORDER BY id ASC',
    [epicId]
  );
  return rows.map(normalizeItem);
}

export async function getPlanningItem(itemId) {
  const [rows] = await pool.query('SELECT * FROM planning_items WHERE id = ?', [itemId]);
  return normalizeItem(rows[0] || null);
}

export async function createPlanningItem({
  epicId,
  repositoryId,
  type = 'task',
  title,
  description = null,
  status = 'planned',
  issueMode = 'internal',
  issueReference = null,
  issueUrl = null,
  issueSnapshot = null,
  taskReference = null,
  acceptanceCriteria = null,
  approvedScope = null,
  checkProfile = null,
  baseCommit = null,
  instructions = null
}) {
  const now = new Date();
  const [result] = await pool.query(
    `INSERT INTO planning_items (
      epic_id, repository_id, type, title, description, status, issue_mode,
      issue_reference, issue_url, issue_snapshot, task_reference,
      acceptance_criteria, approved_scope, check_profile, base_commit, instructions,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      epicId,
      repositoryId,
      type,
      title,
      description,
      status,
      issueMode,
      issueReference,
      issueUrl,
      issueSnapshot ? JSON.stringify(issueSnapshot) : null,
      taskReference,
      acceptanceCriteria ? JSON.stringify(acceptanceCriteria) : null,
      approvedScope ? JSON.stringify(approvedScope) : null,
      checkProfile ? JSON.stringify(checkProfile) : null,
      baseCommit,
      instructions,
      now,
      now
    ]
  );
  return getPlanningItem(result.insertId);
}

const ITEM_UPDATE_FIELDS = new Set([
  'type', 'title', 'description', 'status', 'issue_mode', 'issue_reference',
  'issue_url', 'issue_snapshot', 'task_reference', 'acceptance_criteria',
  'approved_scope', 'check_profile', 'base_commit', 'instructions', 'current_run_id', 'updated_at'
]);

export async function updatePlanningItem(itemId, fields) {
  const entries = Object.entries(fields).filter(([key]) => ITEM_UPDATE_FIELDS.has(key));
  if (entries.length === 0) return getPlanningItem(itemId);
  const sets = entries.map(([key]) => `${key} = ?`);
  const values = entries.map(([, value]) => value);
  values.push(itemId);
  await pool.query(`UPDATE planning_items SET ${sets.join(', ')} WHERE id = ?`, values);
  return getPlanningItem(itemId);
}

export async function listPlanningDependencies(itemId) {
  const [rows] = await pool.query(
    'SELECT * FROM planning_dependencies WHERE item_id = ?',
    [itemId]
  );
  return rows;
}

export async function getPlanningDependency(itemId, dependsOnItemId) {
  const [rows] = await pool.query(
    'SELECT * FROM planning_dependencies WHERE item_id = ? AND depends_on_item_id = ? LIMIT 1',
    [itemId, dependsOnItemId]
  );
  return rows[0] || null;
}

export async function addPlanningDependency(itemId, dependsOnItemId) {
  const [result] = await pool.query(
    'INSERT INTO planning_dependencies (item_id, depends_on_item_id, created_at) VALUES (?, ?, ?)',
    [itemId, dependsOnItemId, new Date()]
  );
  return result.insertId;
}

export async function removePlanningDependency(itemId, dependsOnItemId) {
  const [result] = await pool.query(
    'DELETE FROM planning_dependencies WHERE item_id = ? AND depends_on_item_id = ?',
    [itemId, dependsOnItemId]
  );
  return result?.affectedRows ?? 0;
}
