/**
 * Shared merge-target safety policy.
 *
 * Protected branches can never be the target of an automated merge, regardless
 * of environment flags. Protection checks are case-insensitive; branch identity
 * comparisons are exact/case-sensitive because Git refs are distinct by case.
 */
export const PROTECTED_MERGE_BRANCHES = Object.freeze(['main', 'master', 'develop']);

export function isProtectedBranch(branch) {
  if (typeof branch !== 'string') return false;
  const normalized = branch.trim().toLowerCase();
  return normalized !== '' && PROTECTED_MERGE_BRANCHES.includes(normalized);
}

export function branchesMatch(actual, expected) {
  if (typeof actual !== 'string' || typeof expected !== 'string') return false;
  return actual !== '' && expected !== '' && actual === expected;
}

export function isValidNonProtectedTarget(branch) {
  return typeof branch === 'string' && branch.trim() !== '' && !isProtectedBranch(branch);
}
