export class RepositoryAccessError extends Error {
  constructor(message, code = 'REPOSITORY_NOT_AUTHORIZED', statusCode = 403) {
    super(message);
    this.name = 'RepositoryAccessError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

/**
 * Returns the server-configured repository IDs an operator may access.
 *
 * Configure with AGENT_REPOSITORY_IDS (comma-separated) or AGENT_REPOSITORY_ID.
 * Falls back to the legacy single-repo GITHUB_OWNER/GITHUB_REPO pair.
 */
export function getConfiguredRepositoryIds() {
  const rawList = process.env.AGENT_REPOSITORY_IDS || process.env.AGENT_REPOSITORY_ID || '';
  if (rawList.trim()) {
    return [...new Set(rawList.split(',').map(item => item.trim()).filter(Boolean))];
  }
  const owner = process.env.GITHUB_OWNER;
  const repo = process.env.GITHUB_REPO;
  if (owner && repo) {
    return [`${owner}/${repo}`];
  }
  return [];
}

export function isRepositoryAuthorized(repositoryId) {
  if (!repositoryId) return false;
  return getConfiguredRepositoryIds().includes(repositoryId);
}

export function assertRepositoryAuthorized(repositoryId) {
  if (!isRepositoryAuthorized(repositoryId)) {
    throw new RepositoryAccessError(
      `Repository "${repositoryId || ''}" is not configured for this server`,
      'REPOSITORY_NOT_AUTHORIZED',
      403
    );
  }
  return repositoryId;
}
