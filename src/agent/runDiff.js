export class RunDiffError extends Error {
  constructor(message, code = 'DIFF_ERROR', statusCode = 409, details = {}) {
    super(message);
    this.name = 'RunDiffError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

const DEFAULT_PREVIEW_MAX_CHARS = 2000;
const DEFAULT_FULL_MAX_CHARS = 1_000_000;

function positiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function getDiffLimits(env = process.env) {
  return {
    previewMaxChars: positiveInt(env.AGENT_DIFF_PREVIEW_MAX_CHARS, DEFAULT_PREVIEW_MAX_CHARS),
    fullMaxChars: positiveInt(env.AGENT_DIFF_FULL_MAX_CHARS, DEFAULT_FULL_MAX_CHARS)
  };
}

function parseDiffPath(headerLine) {
  const rest = headerLine.slice('diff --git '.length).trim();
  const match = rest.match(/^a\/(.+?) b\/(.+)$/);
  if (match) return match[2].replace(/^"|"$/g, '');
  const tokens = rest.split(/\s+/);
  const target = tokens[tokens.length - 1] || 'candidate.patch';
  return target.replace(/^b\//, '').replace(/^"|"$/g, '');
}

export function parseUnifiedDiff(patchText, changedFiles = []) {
  if (typeof patchText !== 'string' || patchText.length === 0) return [];
  const lines = patchText.split('\n');
  const chunks = [];
  let current = null;
  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      if (current) chunks.push(current);
      current = { path: parseDiffPath(line), lines: [line] };
    } else if (current) {
      current.lines.push(line);
    }
  }
  if (current) chunks.push(current);
  if (chunks.length === 0 && patchText.trim()) {
    const fallbackPath = Array.isArray(changedFiles) && changedFiles.length > 0
      ? String(changedFiles[0])
      : 'candidate.patch';
    chunks.push({ path: fallbackPath, lines });
  }
  return chunks.map(chunk => {
    const text = chunk.lines.join('\n');
    const binary = /^(?:GIT binary patch|Binary files .* differ)/m.test(text);
    return { path: chunk.path, text, binary };
  });
}

function requirePatchText(run) {
  if (!run) {
    throw new RunDiffError('Run not found', 'RUN_NOT_FOUND', 404);
  }
  if (typeof run.patch_text !== 'string' || run.patch_text.length === 0) {
    throw new RunDiffError(
      `Run #${run.id} has no stored candidate patch available yet`,
      'DIFF_ARTIFACT_UNAVAILABLE',
      409
    );
  }
  return run.patch_text;
}

export function buildRunDiffManifest(run, { env = process.env, previewMaxChars, fullMaxChars } = {}) {
  const limits = getDiffLimits(env);
  const previewLimit = positiveInt(previewMaxChars, limits.previewMaxChars);
  const fullLimit = positiveInt(fullMaxChars, limits.fullMaxChars);
  const patchText = requirePatchText(run);
  const changedFiles = Array.isArray(run.changed_files) ? run.changed_files : [];
  const parsed = parseUnifiedDiff(patchText, changedFiles);
  const files = parsed.map(chunk => {
    const totalChars = chunk.text.length;
    const previewText = chunk.binary ? null : chunk.text.slice(0, previewLimit);
    return {
      path: chunk.path,
      binary: chunk.binary,
      previewText,
      previewTruncated: !chunk.binary && totalChars > previewLimit,
      totalChars,
      fullAvailable: patchText.length <= fullLimit
    };
  });
  if (files.length === 0) {
    throw new RunDiffError(
      `Run #${run.id} has no inspectable candidate files`,
      'DIFF_ARTIFACT_UNAVAILABLE',
      409
    );
  }
  return {
    runId: run.id,
    attempt: run.attempt,
    taskRef: run.task_ref,
    candidateRevision: run.result_commit ?? null,
    candidatePatchDigest: run.patch_digest ?? null,
    changedFiles,
    files,
    fullPatchChars: patchText.length,
    fullAvailable: patchText.length <= fullLimit
  };
}

export function getRunFullPatch(run, { env = process.env, fullMaxChars } = {}) {
  const limits = getDiffLimits(env);
  const fullLimit = positiveInt(fullMaxChars, limits.fullMaxChars);
  const patchText = requirePatchText(run);
  if (patchText.length > fullLimit) {
    throw new RunDiffError(
      `Candidate patch for run #${run.id} exceeds the configured full-patch limit`,
      'DIFF_TOO_LARGE',
      413,
      { totalChars: patchText.length, maxChars: fullLimit }
    );
  }
  return {
    patchText,
    filename: `run-${run.id}-attempt-${run.attempt}-candidate.patch`,
    totalChars: patchText.length
  };
}
