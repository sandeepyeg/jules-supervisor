// Scope entries are literal files or directory prefixes ending in a slash.
// An empty allowlist leaves the repository unrestricted for existing tasks.
// Free-text outOfScope entries remain guidance for the runner.
function matchesScopeEntry(file, entry) {
  return entry.endsWith('/') ? file.startsWith(entry) : file === entry;
}

export function outOfScopePaths(scope, changedFiles) {
  const allowed = scope?.paths ?? [];
  if (allowed.length === 0) return [];
  return changedFiles.filter(file => !allowed.some(entry => matchesScopeEntry(file, entry)));
}

export function missingRequiredChanges(scope, changedFiles) {
  const required = scope?.mustChange ?? [];
  if (required.length === 0) return [];
  return required.filter(entry => !changedFiles.some(file => matchesScopeEntry(file, entry)));
}

export function forbiddenChanges(scope, changedFiles) {
  const forbidden = scope?.mustLeaveAlone ?? [];
  if (forbidden.length === 0) return [];
  return changedFiles.filter(file => forbidden.some(entry => matchesScopeEntry(file, entry)));
}

export function scopeViolations(scope, changedFiles) {
  return {
    outOfScope: outOfScopePaths(scope, changedFiles),
    missingRequired: missingRequiredChanges(scope, changedFiles),
    forbidden: forbiddenChanges(scope, changedFiles)
  };
}
