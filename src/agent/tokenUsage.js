const USAGE_FIELDS = [
  'inputTokens',
  'outputTokens',
  'reasoningTokens',
  'cacheReadTokens',
  'cacheWriteTokens',
  'totalTokens'
];

function firstNumber(...values) {
  for (const value of values) {
    if (value === null || value === undefined || value === '') continue;
    const number = Number(value);
    if (Number.isFinite(number) && number >= 0) return number;
  }
  return null;
}

/**
 * Normalizes token usage emitted by runner CLIs without inventing USD cost.
 * Supports OpenCode (`part.tokens`), Claude Code and Codex usage shapes.
 */
export function normalizeTokenUsage(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const cache = raw.cache && typeof raw.cache === 'object' ? raw.cache : {};
  const inputTokens = firstNumber(raw.input, raw.inputTokens, raw.input_tokens, raw.prompt_tokens, raw.promptTokens);
  const outputTokens = firstNumber(raw.output, raw.outputTokens, raw.output_tokens, raw.completion_tokens, raw.completionTokens);
  const reasoningTokens = firstNumber(
    raw.reasoning,
    raw.reasoningTokens,
    raw.reasoning_tokens,
    raw.reasoning_output_tokens
  );
  const cacheReadTokens = firstNumber(
    cache.read,
    cache.readTokens,
    cache.read_tokens,
    raw.cacheRead,
    raw.cache_read,
    raw.cacheReadTokens,
    raw.cache_read_input_tokens,
    raw.cached_input_tokens
  );
  const cacheWriteTokens = firstNumber(
    cache.write,
    cache.writeTokens,
    cache.write_tokens,
    raw.cacheWrite,
    raw.cache_write,
    raw.cacheWriteTokens,
    raw.cache_creation_input_tokens
  );
  const explicitTotal = firstNumber(raw.total, raw.totalTokens, raw.total_tokens);
  const components = [inputTokens, outputTokens, reasoningTokens, cacheReadTokens, cacheWriteTokens]
    .filter(value => value !== null);
  if (components.length === 0 && explicitTotal === null) return null;
  const totalTokens = explicitTotal ?? components.reduce((sum, value) => sum + value, 0);
  return {
    inputTokens,
    outputTokens,
    reasoningTokens,
    cacheReadTokens,
    cacheWriteTokens,
    totalTokens
  };
}

export function extractTokenUsage(event) {
  if (!event || typeof event !== 'object') return null;
  const part = event.part && typeof event.part === 'object' ? event.part : null;
  const candidates = [
    part?.tokens,
    part?.usage,
    event.tokens,
    event.usage,
    event.msg?.usage,
    event.info?.usage
  ];
  for (const candidate of candidates) {
    const normalized = normalizeTokenUsage(candidate);
    if (normalized) return normalized;
  }
  return null;
}

export function mergeTokenUsage(current, next) {
  if (!next) return current;
  if (!current) return { ...next };
  const merged = {};
  for (const field of USAGE_FIELDS) {
    const a = current[field];
    const b = next[field];
    if (a === null || a === undefined) merged[field] = b ?? null;
    else if (b === null || b === undefined) merged[field] = a;
    else merged[field] = a + b;
  }
  const componentFields = USAGE_FIELDS.filter(field => field !== 'totalTokens');
  if (componentFields.some(field => merged[field] !== null)) {
    merged.totalTokens = componentFields.reduce((sum, field) => sum + (merged[field] || 0), 0);
  }
  return merged;
}
