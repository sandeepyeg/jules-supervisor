// Scope entries are literal files or directory prefixes ending in a slash.
// An empty allowlist leaves the repository unrestricted for existing tasks.
// Free-text outOfScope entries remain guidance for the runner.
export function outOfScopePaths(scope, changedFiles) {
  const allowed = scope?.paths ?? [];
  if (allowed.length === 0) return [];
  return changedFiles.filter(file => !allowed.some(entry => (
    entry.endsWith('/') ? file.startsWith(entry) : file === entry
  )));
}
