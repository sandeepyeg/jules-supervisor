/**
 * Shared merge-target safety policy.
 *
 * Protected branches can never be the target of an automated merge, regardless
 * of environment flags. Comparisons are case-insensitive for protection checks
 * without rewriting the original branch names.
 */
export const PROTECTED_MERGE_BRANCHES = Object.freeze(['main', 'master', 'develop']);

export function isProtectedBranch(branch) {
  if (typeof branch !== 'string') return false;
  const normalized = branch.trim().toLowerCase();
  return normalized !== '' && PROTECTED_MERGE_BRANCHES.includes(normalized);
}

export function branchesMatch(actual, expected) {
  if (typeof actual !== 'string' || typeof expected !== 'string') return false;
  const left = actual.trim();
  const right = expected.trim();
  return left !== '' && right !== '' && left.toLowerCase() === right.toLowerCase();
}

export function isValidNonProtectedTarget(branch) {
  return typeof branch === 'string' && branch.trim() !== '' && !isProtectedBranch(branch);
}
