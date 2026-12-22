import { collectWorkspaceChange } from '../workspace.js';

export function truncateSummary(text, maxChars = 4000) {
  const value = String(text || '').trim();
  if (value.length <= maxChars) return value;
  return `${value.slice(0, maxChars)}\n...[truncated]`;
}

export function buildAdapterResult({
  context,
  outcome,
  summary = '',
  question = null,
  reason = null,
  costUsd = null
}) {
  let change = { patchText: null, patchDigest: null, changedFiles: [], resultRevision: null };
  try {
    if (context.workspace) {
      change = collectWorkspaceChange(context.workspace, {
        baseCommit: context.run?.base_commit || context.task?.baseCommit
      });
    }
  } catch {
    // Leave change fields null/empty if the workspace cannot be inspected.
  }

  return {
    outcome,
    summary: truncateSummary(summary),
    resultRevision: change.resultRevision,
    patchDigest: change.patchDigest,
    patchText: change.patchText,
    changedFiles: change.changedFiles,
    costUsd,
    question: question || null,
    reason: reason || null
  };
}

export function parseJsonLine(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}
