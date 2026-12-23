export const FAILURE_CATEGORIES = Object.freeze([
  'provider_auth',
  'rate_limit',
  'timeout',
  'runner_unavailable',
  'malformed_output',
  'sandbox_error',
  'tool_error',
  'process_error',
  'provider_error',
  'cost_limit',
  'unknown'
]);

export function normalizeFailureCategory(value) {
  return FAILURE_CATEGORIES.includes(value) ? value : null;
}

/**
 * Maps raw runner/adapter failures to a small, stable category for UI display,
 * diagnostics and future routing/fallback policies.
 */
export function classifyFailureCategory({
  reason = null,
  summary = '',
  code = null,
  stderr = '',
  error = null
} = {}) {
  const reasonText = String(reason || '').toLowerCase();
  const text = `${reasonText}\n${String(summary || '').toLowerCase()}\n${String(stderr || '').toLowerCase()}\n${String(error || '').toLowerCase()}`;

  if (/cost.?budget|cost limit|cost_budget_exceeded|exceeded.*cost/.test(text)) return 'cost_limit';
  if (reasonText === 'timeout' || /timed? ?out|timeout exceeded|etimedout/.test(text)) return 'timeout';
  if (/rate.?limit|too many requests|\b429\b|quota|resource_exhausted/.test(text)) return 'rate_limit';
  if (/api.?key|unauthori[sz]ed|authentication|invalid.*token|\b401\b|\b403\b|forbidden/.test(text)) return 'provider_auth';
  if (/enoent|command not found|executable.*not.*found|binary.*not.*found|runner.*not.*available/.test(text)) return 'runner_unavailable';
  if (/sandbox|eperm|eacces|operation not permitted|seatbelt|docker.*(error|failed)|container.*(error|failed)/.test(text)) return 'sandbox_error';
  if (/tool.*error|tool.*failed|failed to (read|write|edit|apply)|apply_patch/.test(text)) return 'tool_error';
  if (/malformed|invalid json|json parse|parse error|unexpected.*response|missing final result|missing_runner_result|returned invalid/.test(text)) return 'malformed_output';
  if (/codex_error|opencode_error|claude_error|provider error|backend error|model error/.test(text)) return 'provider_error';
  if (reasonText === 'process_exit' || reasonText === 'process_error' || code) return 'process_error';
  return 'unknown';
}
