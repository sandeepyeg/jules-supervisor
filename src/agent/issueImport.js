import { assertTaskContract } from './taskContract.js';
import {
  getGitHubIssue,
  createGitHubIssue,
  validateGitHubRepository,
  assertRepositoryMatchesGitHub
} from './githubClient.js';

export class IssueImportError extends Error {
  constructor(message, code = 'ISSUE_IMPORT_ERROR', statusCode = 400, details = {}) {
    super(message);
    this.name = 'IssueImportError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

/**
 * Extracts non-empty acceptance criteria from markdown checkbox lists or an
 * explicit "Acceptance criteria" section.
 */
export function extractAcceptanceCriteria(body) {
  const text = String(body || '');
  const criteria = [];
  const pushItem = value => {
    const cleaned = String(value || '').replace(/^[-*+]\s+\[[ xX]\]\s*/, '').replace(/^[-*+]\s+/, '').replace(/^\d+\.\s+/, '').trim();
    if (cleaned && !criteria.includes(cleaned)) criteria.push(cleaned);
  };

  const lines = text.split(/\r?\n/);
  let inSection = false;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (/^#{1,6}\s*acceptance criteria\b/i.test(line)) {
      inSection = true;
      continue;
    }
    if (inSection && /^#{1,6}\s+/.test(line)) {
      inSection = false;
    }
    if (/^[-*+]\s+\[[ xX]\]\s+/.test(line)) {
      pushItem(line);
      continue;
    }
    if (inSection) {
      if (/^[-*+]\s+/.test(line) || /^\d+\.\s+/.test(line)) pushItem(line);
    }
  }
  return criteria;
}

function normalizeCriteria(input) {
  if (!Array.isArray(input)) return [];
  return [...new Set(input.map(item => String(item || '').trim()).filter(Boolean))];
}

/**
 * Fetches an existing GitHub issue and builds a task contract draft.
 * Requires acceptance criteria before a task can be queued.
 */
export async function importGitHubIssueTask({
  repositoryId,
  issueNumber,
  acceptanceCriteria = null,
  taskReference = null,
  baseCommit,
  approvedScope,
  checkProfile,
  instructions,
  env = process.env
}) {
  assertRepositoryMatchesGitHub(repositoryId, env);
  // Validate repository identity/permissions server-side before reading issues.
  await validateGitHubRepository({ repositoryId, env });
  const issue = await getGitHubIssue({ repositoryId, issueNumber, env });
  const criteria = normalizeCriteria(acceptanceCriteria);
  const extracted = extractAcceptanceCriteria(issue.body);
  const finalCriteria = criteria.length > 0 ? criteria : extracted;
  if (finalCriteria.length === 0) {
    throw new IssueImportError(
      `Issue #${issue.number} has no acceptance criteria; provide them before queueing`,
      'ACCEPTANCE_CRITERIA_REQUIRED',
      422,
      { issueNumber: issue.number, issue }
    );
  }

  const taskInput = {
    contractVersion: 1,
    repositoryId,
    taskReference: taskReference || `${repositoryId}#issue-${issue.number}`,
    issueReference: `${repositoryId}#${issue.number}`,
    issueSnapshot: {
      url: issue.url,
      title: issue.title,
      body: issue.body,
      fetchedAt: new Date().toISOString()
    },
    acceptanceCriteria: finalCriteria,
    approvedScope,
    checkProfile,
    baseCommit,
    ...(instructions !== undefined ? { instructions } : {})
  };
  const task = assertTaskContract(taskInput);
  return { issue, task };
}

function buildIssueBody({ description, acceptanceCriteria }) {
  const criteriaLines = normalizeCriteria(acceptanceCriteria).map(item => `- [ ] ${item}`).join('\n');
  const base = String(description || '').trim();
  if (!base) return `## Acceptance criteria\n${criteriaLines}`;
  if (/acceptance criteria/i.test(base)) return base;
  return `${base}\n\n## Acceptance criteria\n${criteriaLines}`;
}

/**
 * Previews a new GitHub issue. Never calls GitHub.
 */
export function previewNewGitHubIssue({
  title,
  description = '',
  acceptanceCriteria,
  labels = []
}) {
  if (typeof title !== 'string' || title.trim() === '') {
    throw new IssueImportError('title is required for an issue preview', 'INVALID_ISSUE_PREVIEW', 400);
  }
  const criteria = normalizeCriteria(acceptanceCriteria);
  if (criteria.length === 0) {
    throw new IssueImportError(
      'acceptanceCriteria must be provided before previewing/publishing an issue',
      'ACCEPTANCE_CRITERIA_REQUIRED',
      422
    );
  }
  const body = buildIssueBody({ description, acceptanceCriteria: criteria });
  return {
    preview: {
      title: title.trim(),
      body,
      labels: Array.isArray(labels) ? labels.map(String).filter(Boolean) : [],
      acceptanceCriteria: criteria,
      explicitPublishRequired: true
    }
  };
}

/**
 * Publishes a new GitHub issue only on explicit confirmed operator action.
 */
export async function createGitHubIssueFromPreview({
  repositoryId,
  title,
  description = '',
  acceptanceCriteria,
  labels = [],
  confirm = false,
  env = process.env
}) {
  if (confirm !== true) {
    throw new IssueImportError(
      'Publishing a GitHub issue requires explicit confirmation (confirm: true)',
      'ISSUE_CREATION_CONFIRMATION_REQUIRED',
      422
    );
  }
  assertRepositoryMatchesGitHub(repositoryId, env);
  await validateGitHubRepository({ repositoryId, env });
  const { preview } = previewNewGitHubIssue({ title, description, acceptanceCriteria, labels });
  const issue = await createGitHubIssue({
    repositoryId,
    title: preview.title,
    body: preview.body,
    labels: preview.labels,
    env
  });
  return {
    issue,
    issueReference: `${repositoryId}#${issue.number}`,
    snapshot: {
      url: issue.url,
      title: issue.title,
      body: issue.body,
      fetchedAt: new Date().toISOString()
    }
  };
}
