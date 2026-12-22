import nodeFetch from 'node-fetch';
import { assertRepositoryAuthorized, RepositoryAccessError } from './repositoryAccess.js';

const fetch = (...args) => (globalThis.__mockFetch || nodeFetch)(...args);

export class GitHubError extends Error {
  constructor(message, code = 'GITHUB_ERROR', statusCode = 502, details = {}) {
    super(message);
    this.name = 'GitHubError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export function getGitHubConfig(env = process.env) {
  const owner = env.GITHUB_OWNER;
  const repo = env.GITHUB_REPO;
  const token = env.GITHUB_TOKEN;
  if (!owner || !repo || !token) {
    throw new GitHubError(
      'GitHub connection is not configured (GITHUB_OWNER, GITHUB_REPO, GITHUB_TOKEN)',
      'GITHUB_NOT_CONFIGURED',
      503
    );
  }
  return { owner, repo, token };
}

/**
 * Ensures a repository ID is both server-configured and the single GitHub repo
 * credential target. Credentials are never used for any other repository.
 */
export function assertRepositoryMatchesGitHub(repositoryId, env = process.env) {
  assertRepositoryAuthorized(repositoryId);
  const { owner, repo, token } = getGitHubConfig(env);
  const expected = `${owner}/${repo}`;
  if (String(repositoryId).toLowerCase() !== expected.toLowerCase()) {
    throw new GitHubError(
      `Repository "${repositoryId}" does not match configured GitHub credentials target "${expected}"`,
      'REPOSITORY_MISMATCH',
      403,
      { repositoryId, configuredRepository: expected }
    );
  }
  return { owner, repo, token, repositoryId: expected };
}

export function getGitHubWebUrl(owner, repo, pathSuffix = '') {
  return `https://github.com/${owner}/${repo}${pathSuffix}`;
}

function encodeRefPath(branch) {
  return String(branch).split('/').map(encodeURIComponent).join('/');
}

async function githubRequest({
  method = 'GET',
  path,
  body = undefined,
  env = process.env,
  repositoryId,
  allowStatuses = []
}) {
  const config = repositoryId
    ? assertRepositoryMatchesGitHub(repositoryId, env)
    : getGitHubConfig(env);
  const url = `https://api.github.com/repos/${config.owner}/${config.repo}${path}`;
  const headers = {
    Authorization: config.token.startsWith('ghp_') || config.token.startsWith('github_pat_')
      ? `token ${config.token}`
      : `Bearer ${config.token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'agent-supervisor',
    ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
  };
  let response;
  try {
    response = await fetch(url, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    });
  } catch (error) {
    throw new GitHubError(
      `GitHub request failed for ${method} ${path}: ${error.message}`,
      'GITHUB_NETWORK_ERROR',
      502
    );
  }
  if (allowStatuses.includes(response.status)) {
    return { status: response.status, ok: false, data: null };
  }
  if (!response.ok) {
    let errorText = response.statusText || '';
    try {
      errorText = (await response.text()) || errorText;
    } catch {
      // ignore body read errors
    }
    const statusCode = response.status === 404 ? 404
      : response.status === 401 || response.status === 403 ? 403
        : 502;
    throw new GitHubError(
      `GitHub ${method} ${path} failed (${response.status}): ${String(errorText).slice(0, 400)}`,
      response.status === 404 ? 'GITHUB_NOT_FOUND'
        : response.status === 401 || response.status === 403 ? 'GITHUB_PERMISSION_DENIED'
          : 'GITHUB_REQUEST_FAILED',
      statusCode,
      { githubStatus: response.status }
    );
  }
  let data = null;
  if (response.status !== 204) {
    try {
      data = await response.json();
    } catch {
      data = null;
    }
  }
  return { status: response.status, ok: true, data };
}

export async function validateGitHubRepository({ repositoryId, env = process.env }) {
  const { owner, repo } = assertRepositoryMatchesGitHub(repositoryId, env);
  const { data } = await githubRequest({ path: '', env, repositoryId });
  if (!data || typeof data !== 'object') {
    throw new GitHubError('GitHub repository metadata was empty', 'GITHUB_REPOSITORY_INACCESSIBLE', 502);
  }
  const fullName = data.full_name || `${owner}/${repo}`;
  if (String(fullName).toLowerCase() !== `${owner}/${repo}`.toLowerCase()) {
    throw new GitHubError(
      `GitHub returned repository "${fullName}", expected "${owner}/${repo}"`,
      'REPOSITORY_MISMATCH',
      403
    );
  }
  const permissions = {
    admin: Boolean(data.permissions?.admin),
    push: Boolean(data.permissions?.push),
    pull: data.permissions?.pull !== false
  };
  if (!permissions.pull) {
    throw new GitHubError(
      `GitHub token lacks read permission for ${owner}/${repo}`,
      'GITHUB_PERMISSION_DENIED',
      403
    );
  }
  return {
    repositoryId,
    owner,
    repo,
    fullName,
    private: Boolean(data.private),
    defaultBranch: data.default_branch || null,
    htmlUrl: data.html_url || getGitHubWebUrl(owner, repo),
    permissions
  };
}

export async function getGitHubIssue({ repositoryId, issueNumber, env = process.env }) {
  const number = Number.parseInt(issueNumber, 10);
  if (!Number.isInteger(number) || number < 1) {
    throw new GitHubError('issueNumber must be a positive integer', 'INVALID_ISSUE_NUMBER', 400);
  }
  const { data } = await githubRequest({
    path: `/issues/${number}`,
    env,
    repositoryId
  }).catch(error => {
    if (error.code === 'GITHUB_NOT_FOUND') {
      throw new GitHubError(
        `Issue #${number} is inaccessible or does not exist in ${repositoryId}`,
        'ISSUE_INACCESSIBLE',
        404,
        { issueNumber: number, repositoryId }
      );
    }
    throw error;
  });
  if (data?.pull_request) {
    throw new GitHubError(
      `#${number} is a pull request, not an issue`,
      'NOT_AN_ISSUE',
      422
    );
  }
  return {
    number: data.number ?? number,
    title: data.title || '',
    body: data.body || '',
    state: data.state || 'open',
    url: data.html_url || getGitHubWebUrl('', '', ''),
    labels: Array.isArray(data.labels) ? data.labels.map(label => typeof label === 'string' ? label : label.name).filter(Boolean) : []
  };
}

export async function createGitHubIssue({
  repositoryId,
  title,
  body,
  labels = [],
  env = process.env
}) {
  assertRepositoryMatchesGitHub(repositoryId, env);
  const { data } = await githubRequest({
    method: 'POST',
    path: '/issues',
    body: { title, body, labels },
    env,
    repositoryId
  });
  return {
    number: data.number,
    title: data.title || title,
    body: data.body || body,
    state: data.state || 'open',
    url: data.html_url,
    labels: Array.isArray(data.labels) ? data.labels.map(label => typeof label === 'string' ? label : label.name).filter(Boolean) : []
  };
}

export async function listPullRequestsForHead({
  repositoryId,
  headBranch,
  baseBranch,
  state = 'all',
  env = process.env
}) {
  const { owner } = assertRepositoryMatchesGitHub(repositoryId, env);
  const query = new URLSearchParams({
    state,
    head: `${owner}:${headBranch}`,
    base: baseBranch,
    per_page: '100'
  });
  const { data } = await githubRequest({
    path: `/pulls?${query.toString()}`,
    env,
    repositoryId
  });
  return Array.isArray(data) ? data.map(normalizePullRequest) : [];
}

function normalizePullRequest(data) {
  return {
    number: data.number,
    title: data.title || '',
    body: data.body || '',
    html_url: data.html_url || data.url || '',
    state: data.state || 'open',
    merged: Boolean(data.merged),
    mergeCommitSha: data.merge_commit_sha || null,
    draft: Boolean(data.draft),
    mergeable: data.mergeable,
    base: { ref: data.base?.ref || null, sha: data.base?.sha || null },
    head: { ref: data.head?.ref || null, sha: data.head?.sha || null },
    changed_files: data.changed_files,
    additions: data.additions,
    deletions: data.deletions
  };
}

export async function getGitHubPullRequest({ repositoryId, prNumber, env = process.env }) {
  const number = Number.parseInt(prNumber, 10);
  if (!Number.isInteger(number) || number < 1) {
    throw new GitHubError('prNumber must be a positive integer', 'INVALID_PR_NUMBER', 400);
  }
  const { data } = await githubRequest({
    path: `/pulls/${number}`,
    env,
    repositoryId
  });
  return normalizePullRequest(data);
}

export async function createGitHubDraftPullRequest({
  repositoryId,
  head,
  base,
  title,
  body,
  env = process.env
}) {
  assertRepositoryMatchesGitHub(repositoryId, env);
  const { data } = await githubRequest({
    method: 'POST',
    path: '/pulls',
    body: { title, body, head, base, draft: true },
    env,
    repositoryId
  });
  return normalizePullRequest(data);
}

export async function getGitHubPullRequestChecks({ repositoryId, prNumber, env = process.env }) {
  const pr = await getGitHubPullRequest({ repositoryId, prNumber, env });
  const sha = pr.head.sha;
  if (!sha) {
    return { state: 'unknown', runs: [], statuses: [], hasEvidence: false };
  }
  let runs = [];
  let statuses = [];
  let totalStatusCount = 0;

  const checksResponse = await githubRequest({
    path: `/commits/${sha}/check-runs`,
    env,
    repositoryId,
    allowStatuses: [404]
  }).catch(() => ({ ok: false, data: null }));
  if (checksResponse.ok && checksResponse.data) {
    runs = (checksResponse.data.check_runs || []).map(run => ({
      name: run.name,
      status: run.status,
      conclusion: run.conclusion,
      htmlUrl: run.html_url || null
    }));
  }

  const statusResponse = await githubRequest({
    path: `/commits/${sha}/status`,
    env,
    repositoryId,
    allowStatuses: [404]
  }).catch(() => ({ ok: false, data: null }));
  if (statusResponse.ok && statusResponse.data) {
    totalStatusCount = Number(statusResponse.data.total_count || 0);
    statuses = (statusResponse.data.statuses || []).map(status => ({
      context: status.context,
      state: status.state,
      description: status.description || null,
      targetUrl: status.target_url || null
    }));
  }

  const hasEvidence = runs.length > 0 || totalStatusCount > 0 || statuses.length > 0;
  if (!hasEvidence) {
    return { state: 'unknown', runs: [], statuses: [], hasEvidence: false };
  }
  const failedRun = runs.some(run => run.status === 'completed' && ['failure', 'timed_out', 'action_required', 'cancelled'].includes(run.conclusion));
  const pendingRun = runs.some(run => run.status !== 'completed' || run.conclusion === null);
  const hasStatusEvidence = totalStatusCount > 0 || statuses.length > 0;
  const failedStatus = statuses.some(status => ['failure', 'error'].includes(status.state))
    || (hasStatusEvidence && ['failure', 'error'].includes(statusResponse.data?.state));
  const pendingStatus = statuses.some(status => status.state === 'pending')
    || (hasStatusEvidence && statusResponse.data?.state === 'pending');
  if (failedRun || failedStatus) return { state: 'failing', runs, statuses, hasEvidence: true };
  if (pendingRun || pendingStatus) return { state: 'pending', runs, statuses, hasEvidence: true };
  return { state: 'passing', runs, statuses, hasEvidence: true };
}

export async function getGitHubRef({ repositoryId, branch, env = process.env, allowNotFound = true }) {
  assertRepositoryMatchesGitHub(repositoryId, env);
  const result = await githubRequest({
    path: `/git/ref/heads/${encodeRefPath(branch)}`,
    env,
    repositoryId,
    allowStatuses: allowNotFound ? [404] : []
  });
  if (!result.ok) return null;
  const data = result.data;
  return { ref: data.ref, sha: data.object?.sha || data.sha || null };
}

export async function isGitHubCommitAncestor({ repositoryId, ancestor, descendant, env = process.env }) {
  if (![ancestor, descendant].every(sha => typeof sha === 'string' && /^[0-9a-f]{40}$/i.test(sha))) {
    throw new GitHubError('Comparing commits requires full Git commit SHAs', 'INVALID_COMMIT_SHA', 400);
  }
  if (ancestor.toLowerCase() === descendant.toLowerCase()) return true;
  const { data } = await githubRequest({
    path: `/compare/${ancestor}...${descendant}`,
    env,
    repositoryId
  });
  return data.status === 'ahead' || data.status === 'identical';
}

export async function getGitHubCommit({ repositoryId, sha, env = process.env }) {
  const { data } = await githubRequest({
    path: `/git/commits/${sha}`,
    env,
    repositoryId
  });
  return { sha: data.sha || sha, tree: { sha: data.tree?.sha || null } };
}

export async function createGitHubBlob({ repositoryId, contentBase64, env = process.env }) {
  const { data } = await githubRequest({
    method: 'POST',
    path: '/git/blobs',
    body: { content: contentBase64, encoding: 'base64' },
    env,
    repositoryId
  });
  return { sha: data.sha };
}

export async function createGitHubTree({ repositoryId, baseTree, tree, env = process.env }) {
  const { data } = await githubRequest({
    method: 'POST',
    path: '/git/trees',
    body: { base_tree: baseTree, tree },
    env,
    repositoryId
  });
  return { sha: data.sha };
}

export async function createGitHubCommitObject({
  repositoryId,
  message,
  tree,
  parents,
  env = process.env
}) {
  const { data } = await githubRequest({
    method: 'POST',
    path: '/git/commits',
    body: { message, tree, parents },
    env,
    repositoryId
  });
  return { sha: data.sha };
}

export async function upsertGitHubBranchRef({
  repositoryId,
  branch,
  sha,
  env = process.env
}) {
  const existing = await getGitHubRef({ repositoryId, branch, env, allowNotFound: true });
  if (existing) {
    const { data } = await githubRequest({
      method: 'PATCH',
      path: `/git/refs/heads/${encodeRefPath(branch)}`,
      body: { sha, force: false },
      env,
      repositoryId
    });
    return { ref: data.ref || existing.ref, sha: data.object?.sha || sha, created: false };
  }
  const { data } = await githubRequest({
    method: 'POST',
    path: '/git/refs',
    body: { ref: `refs/heads/${branch}`, sha },
    env,
    repositoryId
  });
  return { ref: data.ref || `refs/heads/${branch}`, sha: data.object?.sha || sha, created: true };
}
