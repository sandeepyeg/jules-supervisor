import { collectWorkspaceChange } from '../workspace.js';
import { classifyFailureCategory, normalizeFailureCategory } from '../failureCategories.js';
import { normalizeTokenUsage } from '../tokenUsage.js';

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
  costUsd = null,
  usage = null,
  failureCategory = null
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

  const normalizedFailureCategory = outcome === 'failed'
    ? (normalizeFailureCategory(failureCategory) || classifyFailureCategory({ reason, summary }))
    : null;

  return {
    outcome,
    summary: truncateSummary(summary),
    resultRevision: change.resultRevision,
    patchDigest: change.patchDigest,
    patchText: change.patchText,
    changedFiles: change.changedFiles,
    costUsd,
    usage: normalizeTokenUsage(usage),
    question: question || null,
    reason: reason || null,
    failureCategory: normalizedFailureCategory
  };
}

export function createCostBudgetGuard(env = process.env) {
  const raw = env.AGENT_MAX_COST_USD_PER_RUN;
  const parsed = raw === undefined || raw === null || String(raw).trim() === '' ? null : Number(raw);
  const limit = parsed !== null && Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  let observedCostUsd = 0;
  let exceeded = false;
  return {
    limit,
    observe(value) {
      if (value === null || value === undefined || !Number.isFinite(Number(value))) return false;
      const amount = Number(value);
      if (amount > observedCostUsd) observedCostUsd = amount;
      if (limit !== null && observedCostUsd > limit) exceeded = true;
      return exceeded;
    },
    get exceeded() { return exceeded; },
    get costUsd() { return observedCostUsd > 0 ? observedCostUsd : null; }
  };
}

export function extractCostUsd(event) {
  if (!event || typeof event !== 'object') return null;
  const candidates = [
    event.total_cost_usd,
    event.totalCostUsd,
    event.cost_usd,
    event.costUsd,
    event.cost,
    event.part?.cost,
    event.part?.cost_usd,
    event.part?.costUsd,
    event.info?.cost,
    event.info?.cost_usd,
    event.msg?.cost
  ];
  for (const candidate of candidates) {
    if (candidate !== null && candidate !== undefined && Number.isFinite(Number(candidate))) {
      return Number(candidate);
    }
  }
  return null;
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
