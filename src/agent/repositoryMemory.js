import crypto from 'crypto';
import { pool } from '../db/connection.js';

const MAX_ENTRY_CHARS = 280;
const MAX_PROMPT_ENTRIES = 6;
const MAX_PROMPT_CHARS = 2400;

function sanitizeMemoryText(value, maxChars = MAX_ENTRY_CHARS) {
  let text = String(value || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  text = text.replace(/\/(?:Users|home|private\/var|var\/folders)\/[^\s"'`]+/g, '<local-path>');
  text = text.replace(/\b(?:ghp|github_pat|sk-[A-Za-z0-9_-]+)[A-Za-z0-9_-]*/g, '<redacted>');
  if (text.length > maxChars) text = `${text.slice(0, maxChars - 1)}…`;
  return text;
}

function contentHash(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

function normalizeMemoryRow(row) {
  return {
    id: row.id,
    repositoryId: row.repository_id,
    kind: row.kind,
    content: row.content,
    sourceRunId: row.source_run_id ?? null,
    sourceTaskRef: row.source_task_ref ?? null,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null
  };
}

export async function listRepositoryMemory(repositoryId, { limit = 25 } = {}) {
  if (!repositoryId) return [];
  const safeLimit = Math.max(1, Math.min(Number(limit) || 25, 100));
  const [rows] = await pool.query(
    'SELECT * FROM agent_repository_memory WHERE repository_id = ? ORDER BY updated_at DESC, id DESC LIMIT ?',
    [repositoryId, safeLimit]
  );
  return rows.map(normalizeMemoryRow);
}

export async function recordRepositoryMemory({
  repositoryId,
  kind = 'convention',
  content,
  sourceRunId = null,
  sourceTaskRef = null
}) {
  if (!repositoryId) return null;
  const normalizedKind = kind === 'pitfall' ? 'pitfall' : 'convention';
  const sanitized = sanitizeMemoryText(content);
  if (!sanitized) return null;
  const hash = contentHash(sanitized);

  const [existingRows] = await pool.query(
    'SELECT * FROM agent_repository_memory WHERE repository_id = ? AND content_hash = ? LIMIT 1',
    [repositoryId, hash]
  );
  if (existingRows[0]) return normalizeMemoryRow(existingRows[0]);

  const now = new Date();
  try {
    const [result] = await pool.query(
      `INSERT INTO agent_repository_memory (
        repository_id, kind, content, content_hash, source_run_id, source_task_ref, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [repositoryId, normalizedKind, sanitized, hash, sourceRunId, sourceTaskRef, now, now]
    );
    return {
      id: result.insertId,
      repositoryId,
      kind: normalizedKind,
      content: sanitized,
      sourceRunId,
      sourceTaskRef,
      createdAt: now,
      updatedAt: now
    };
  } catch (error) {
    if (error?.code !== 'ER_DUP_ENTRY') throw error;
    const [rows] = await pool.query(
      'SELECT * FROM agent_repository_memory WHERE repository_id = ? AND content_hash = ? LIMIT 1',
      [repositoryId, hash]
    );
    return rows[0] ? normalizeMemoryRow(rows[0]) : null;
  }
}

export async function deleteRepositoryMemory(repositoryId, id) {
  const memoryId = Number(id);
  if (!repositoryId || !Number.isInteger(memoryId)) return false;
  const [result] = await pool.query(
    'DELETE FROM agent_repository_memory WHERE id = ? AND repository_id = ?',
    [memoryId, repositoryId]
  );
  return (result?.affectedRows || 0) > 0;
}

export async function getRepositoryMemoryPrompt(repositoryId) {
  try {
    const entries = await listRepositoryMemory(repositoryId, { limit: MAX_PROMPT_ENTRIES });
    if (entries.length === 0) return '';
    const lines = entries.map(entry => `- [${entry.kind}] ${sanitizeMemoryText(entry.content)}`);
    const text = lines.join('\n');
    return text.length > MAX_PROMPT_CHARS ? `${text.slice(0, MAX_PROMPT_CHARS - 1)}…` : text;
  } catch {
    return '';
  }
}

function firstLogLine(log) {
  const line = String(log || '').split(/\r?\n/).map(item => item.trim()).find(Boolean) || '';
  return sanitizeMemoryText(line, 180);
}

/**
 * Records bounded, sanitized, deterministic repository lessons from completed
 * verification runs. These are advisory context only, never authoritative rules.
 */
export async function recordVerificationMemory({ run, checks = [] } = {}) {
  if (!run?.repository_id) return;
  try {
    const taskContract = run.task_contract || {};
    const taskRef = run.task_ref || taskContract.taskReference || null;
    if (run.status === 'blocked') {
      const failed = (checks || [])
        .filter(check => check && ['failed', 'error'].includes(check.status))
        .map(check => ({
          checkKey: check.checkKey || check.check_key,
          status: check.status,
          log: check.logExcerpt || check.log_excerpt || ''
        }));
      for (const check of failed) {
        const detail = firstLogLine(check.log);
        const content = detail
          ? `Previous block on check "${check.checkKey}": ${detail}`
          : `Previous block on check "${check.checkKey}".`;
        await recordRepositoryMemory({
          repositoryId: run.repository_id,
          kind: 'pitfall',
          content,
          sourceRunId: run.id,
          sourceTaskRef: taskRef
        });
      }
      return;
    }
    if (run.status === 'review_ready') {
      const files = Array.isArray(run.changed_files)
        ? run.changed_files
        : (Array.isArray(run.changedFiles) ? run.changedFiles : []);
      const profile = taskContract.checkProfile;
      const profileLabel = profile ? `${profile.id}@${profile.version}` : 'configured checks';
      const fileLabel = files.length > 0 ? files.join(', ') : 'repository files';
      const content = `Verified change passed ${profileLabel} after touching ${fileLabel}.`;
      await recordRepositoryMemory({
        repositoryId: run.repository_id,
        kind: 'convention',
        content,
        sourceRunId: run.id,
        sourceTaskRef: taskRef
      });
    }
  } catch {
    // Memory is advisory; never fail verification because memory storage failed.
  }
}
