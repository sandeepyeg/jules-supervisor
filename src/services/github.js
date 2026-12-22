import { safeFetch } from './safeFetch.js';
import { isProtectedBranch, isValidNonProtectedTarget } from '../core/branchPolicy.js';
import { fetchWithRetry } from './httpRetry.js';

// Mutating calls (branch/PR creation, approve, merge, update-branch) intentionally
// use this raw, non-retrying fetch: retrying them on a lost response risks duplicating
// the action (e.g. two branches, a double merge attempt) if the original request
// already succeeded server-side. Read-only calls below use fetchWithRetry instead.
const fetch = (...args) => safeFetch(...args);

const getHeaders = (extraHeaders = {}) => {
  const token = process.env.GITHUB_TOKEN;
  if (!token) {
    throw new Error('GITHUB_TOKEN is not defined in environment variables');
  }
  const authHeader = token.startsWith('ghp_') || token.startsWith('github_pat_')
    ? `token ${token}`
    : `Bearer ${token}`;
  return {
    'Authorization': authHeader,
    'Accept': 'application/vnd.github+json',
    'User-Agent': 'jules-supervisor',
    ...extraHeaders
  };
};

const getRepoUrl = () => {
  const owner = process.env.GITHUB_OWNER;
  const repo = process.env.GITHUB_REPO;
  if (!owner || !repo) {
    throw new Error('GITHUB_OWNER and GITHUB_REPO must be defined in environment variables');
  }
  return `https://api.github.com/repos/${owner}/${repo}`;
};

async function getBranchRef(branchName) {
  const repoUrl = getRepoUrl();
  const response = await fetchWithRetry(`${repoUrl}/git/ref/heads/${branchName}`, {
    method: 'GET',
    headers: getHeaders()
  });

  if (response.status === 404) {
    return null;
  }

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Failed to get branch ref for ${branchName}: ${response.statusText} - ${errText}`);
  }

  return response.json();
}

/**
 * Returns true when a branch exists in the configured GitHub repository.
 */
export async function branchExists(branchName) {
  return Boolean(await getBranchRef(branchName));
}

/**
 * Creates a branch from an existing reference branch. This intentionally does
 * not fall back to main/develop: a wrong base branch must fail loudly.
 */
export async function createBranch(newBranchName, fromBranch) {
  const repoUrl = getRepoUrl();
  const refData = await getBranchRef(fromBranch);
  if (!refData) {
    throw new Error(`Failed to get branch ref for ${fromBranch}: branch does not exist`);
  }
  const sha = refData.object.sha;

  const createRefUrl = `${repoUrl}/git/refs`;
  const body = {
    ref: `refs/heads/${newBranchName}`,
    sha: sha
  };

  const createResponse = await fetch(createRefUrl, {
    method: 'POST',
    headers: getHeaders(),
    body: JSON.stringify(body)
  });

  if (!createResponse.ok) {
    const errText = await createResponse.text();
    if (errText.includes('Reference already exists')) {
      console.log(`[GitHub] Branch ${newBranchName} already exists.`);
      return { created: true, existing: true, branch: newBranchName };
    }
    throw new Error(`Failed to create branch ${newBranchName}: ${createResponse.statusText} - ${errText}`);
  }

  return await createResponse.json();
}

/**
 * Ensures a branch exists, creating it from an explicit base branch if missing.
 */
export async function ensureBranchFromBase(branchName, baseBranch) {
  if (await branchExists(branchName)) {
    return { created: false, existing: true, branch: branchName };
  }
  console.log(`[GitHub] Creating missing branch "${branchName}" from explicit base "${baseBranch}".`);
  return createBranch(branchName, baseBranch);
}

/**
 * Retrieves the raw diff for a pull request.
 */
export async function getPRDiff(prNumber) {
  const repoUrl = getRepoUrl();
  const url = `${repoUrl}/pulls/${prNumber}`;

  const response = await fetchWithRetry(url, {
    method: 'GET',
    headers: getHeaders({ 'Accept': 'application/vnd.github.diff' })
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Failed to get diff for PR #${prNumber}: ${response.statusText} - ${errText}`);
  }

  return response.text();
}

/**
 * Approves a pull request.
 */
export async function approvePR(prNumber) {
  const repoUrl = getRepoUrl();
  const url = `${repoUrl}/pulls/${prNumber}/reviews`;
  
  const body = {
    event: 'APPROVE',
    body: 'Approved by Jules Supervisor after automated review.'
  };

  const response = await fetch(url, {
    method: 'POST',
    headers: getHeaders(),
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Failed to approve PR #${prNumber}: ${response.statusText} - ${errText}`);
  }

  return response.json();
}

/**
 * Posts a "request changes" review on a pull request, giving blocking feedback a
 * durable, visible record on GitHub in addition to the internal Jules session message.
 */
export async function requestChangesOnPR(prNumber, body) {
  const repoUrl = getRepoUrl();
  const url = `${repoUrl}/pulls/${prNumber}/reviews`;

  const response = await fetch(url, {
    method: 'POST',
    headers: getHeaders(),
    body: JSON.stringify({ event: 'REQUEST_CHANGES', body })
  });

  if (!response.ok) {
    const errText = await response.text();
    if (errText.includes('Can not request changes on your own pull request')) {
      console.log(`PR #${prNumber} is owned by the authenticated account. Posting review feedback as PR comment...`);
      return addPRComment(prNumber, body);
    }
    throw new Error(`Failed to request changes on PR #${prNumber}: ${response.statusText} - ${errText}`);
  }

  return response.json();
}

// In-memory anti-spam comment cache: `${prNumber}:${hash}` -> timestamp
const sentPRCommentCache = new Map();
const PR_COMMENT_COOLDOWN_MS = 30 * 60 * 1000; // 30 minutes for identical comment on same PR

/**
 * Posts a plain (non-review) comment on a pull request with anti-spam rate limiting.
 */
export async function addPRComment(prNumber, body, options = {}) {
  const { force = false } = options;
  const now = Date.now();

  // Clean up cache entries older than 1 hour
  for (const [key, ts] of sentPRCommentCache.entries()) {
    if (now - ts > 60 * 60 * 1000) sentPRCommentCache.delete(key);
  }

  const commentSnippet = (body || '').trim();
  const cacheKey = `${prNumber}:${commentSnippet.slice(0, 100)}`;
  const lastSent = sentPRCommentCache.get(cacheKey);

  if (!force && lastSent && (now - lastSent) < PR_COMMENT_COOLDOWN_MS) {
    const elapsedMins = Math.round((now - lastSent) / 60000);
    console.log(`[GitHub AntiSpam] Suppressed duplicate comment on PR #${prNumber} (${elapsedMins}m ago): "${commentSnippet.slice(0, 60)}..."`);
    return { suppressed: true, reason: 'duplicate_cooldown' };
  }

  const repoUrl = getRepoUrl();
  const url = `${repoUrl}/issues/${prNumber}/comments`;

  const response = await fetch(url, {
    method: 'POST',
    headers: getHeaders(),
    body: JSON.stringify({ body })
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Failed to comment on PR #${prNumber}: ${response.statusText} - ${errText}`);
  }

  sentPRCommentCache.set(cacheKey, now);
  return response.json();
}


/**
 * Merges a pull request using the squash method.
 * Requires an explicit non-protected expected base and the reviewed head SHA.
 * The reviewed SHA is sent as GitHub's merge precondition so a changed head
 * cannot be merged against stale review/check evidence.
 */
export async function mergePR(prNumber, prTitle, expectedBaseBranch, expectedHeadSha) {
  if (!isValidNonProtectedTarget(expectedBaseBranch)) {
    throw new Error(`Squash merge of PR #${prNumber} is blocked: expected base branch must be an explicit non-protected branch.`);
  }
  if (typeof expectedHeadSha !== 'string' || expectedHeadSha.trim() === '') {
    throw new Error(`Squash merge of PR #${prNumber} is blocked: reviewed head SHA is required.`);
  }
  const expectedBase = expectedBaseBranch.trim();
  const reviewedHeadSha = expectedHeadSha.trim();

  // 1. Fetch current PR details to verify fresh base/head metadata.
  const pr = await getPR(prNumber);
  const baseBranch = pr.base?.ref;

  if (!baseBranch || !isValidNonProtectedTarget(baseBranch)) {
    throw new Error(`Squash merge of PR #${prNumber} into protected or missing branch "${baseBranch || ''}" is strictly forbidden.`);
  }

  // 2. Validate expected target with exact case-sensitive branch identity.
  // Protection above remains case-insensitive; Git refs are case-sensitive.
  if (baseBranch !== expectedBase) {
    throw new Error(`PR #${prNumber} base branch "${baseBranch}" does not match expected branch "${expectedBase}". Merge aborted.`);
  }

  // 3. Pin the merge to the reviewed head SHA; changed heads need new review/checks.
  const freshHeadSha = pr.head?.sha || '';
  if (!freshHeadSha || freshHeadSha.trim().toLowerCase() !== reviewedHeadSha.toLowerCase()) {
    throw new Error(`PR #${prNumber} head changed from reviewed ${reviewedHeadSha} to ${freshHeadSha || 'missing'}; re-review required. Merge aborted.`);
  }
  if (pr.merged === true || pr.state === 'closed') {
    throw new Error(`PR #${prNumber} is not open for merge (state=${pr.state || 'unknown'}, merged=${Boolean(pr.merged)}).`);
  }

  const repoUrl = getRepoUrl();
  const url = `${repoUrl}/pulls/${prNumber}/merge`;

  const body = {
    commit_title: prTitle,
    merge_method: 'squash',
    sha: reviewedHeadSha
  };

  const response = await fetch(url, {
    method: 'PUT',
    headers: getHeaders(),
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Failed to merge PR #${prNumber}: ${response.statusText} - ${errText}`);
  }

  let result;
  try {
    result = await response.json();
  } catch (parseError) {
    throw new Error(`Merge response for PR #${prNumber} could not be confirmed: ${parseError.message}`);
  }
  if (!result || result.merged !== true) {
    throw new Error(`Merge of PR #${prNumber} was not confirmed by GitHub (merged=${result?.merged}).`);
  }
  return result;
}

/**
 * Merges a head branch into a base branch directly on GitHub. Protected
 * branches are blocked unconditionally; this low-level helper must never be
 * used for automatic final phase/main merges.
 */
export async function mergeBranch(headBranch, baseBranch, commitMessage = '') {
  if (typeof headBranch !== 'string' || headBranch.trim() === '' || typeof baseBranch !== 'string' || baseBranch.trim() === '') {
    throw new Error('Direct branch merge requires explicit non-empty head and base branches.');
  }
  if (isProtectedBranch(baseBranch) || isProtectedBranch(headBranch)) {
    throw new Error(`Direct branch merge involving protected branch (${headBranch} -> ${baseBranch}) is strictly forbidden.`);
  }

  const repoUrl = getRepoUrl();
  const url = `${repoUrl}/merges`;
  const body = {
    base: baseBranch.trim(),
    head: headBranch.trim(),
    commit_message: commitMessage || `Supervisor: Merge ${headBranch} into ${baseBranch}`
  };

  const response = await fetch(url, {
    method: 'POST',
    headers: getHeaders(),
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Failed to merge branch ${headBranch} into ${baseBranch}: ${response.statusText} - ${errText}`);
  }

  let result = null;
  try {
    result = await response.json();
  } catch {
    result = null;
  }
  if (result && result.merged === false) {
    throw new Error(`Direct branch merge ${headBranch} -> ${baseBranch} was not confirmed by GitHub.`);
  }
  return result || { merged: true };
}

/**
 * Parses the PR number from a pull request URL.
 */
export function getPRNumber(prUrl) {
  if (!prUrl) return null;
  const match = prUrl.match(/\/pull\/(\d+)/);
  return match ? parseInt(match[1], 10) : null;
}

/**
 * Builds the web (non-API) PR URL for the currently configured GITHUB_OWNER/GITHUB_REPO.
 */
export function getPRWebUrl(prNumber) {
  const owner = process.env.GITHUB_OWNER;
  const repo = process.env.GITHUB_REPO;
  if (!owner || !repo) {
    throw new Error('GITHUB_OWNER and GITHUB_REPO must be defined in environment variables');
  }
  return `https://github.com/${owner}/${repo}/pull/${prNumber}`;
}

/**
 * Retrieves structured PR metadata.
 */
export async function getPR(prNumber) {
  const repoUrl = getRepoUrl();
  const url = `${repoUrl}/pulls/${prNumber}`;
  const response = await fetchWithRetry(url, {
    method: 'GET',
    headers: getHeaders()
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Failed to get PR #${prNumber} metadata: ${response.statusText} - ${errText}`);
  }

  const data = await response.json();
  return {
    number: data.number,
    title: data.title,
    html_url: data.html_url,
    base: {
      ref: data.base?.ref
    },
    head: {
      ref: data.head?.ref,
      sha: data.head?.sha
    },
    state: data.state,
    merged: data.merged,
    mergeable: data.mergeable,
    mergeable_state: data.mergeable_state,
    draft: data.draft,
    changed_files: data.changed_files,
    additions: data.additions,
    deletions: data.deletions
  };
}

/**
 * Lists all open PRs targeting a specific base branch.
 */
export async function getPRsForBranch(baseBranch) {
  const repoUrl = getRepoUrl();
  const url = `${repoUrl}/pulls?state=open&base=${encodeURIComponent(baseBranch)}&per_page=100`;
  const response = await fetchWithRetry(url, {
    method: 'GET',
    headers: getHeaders()
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Failed to list PRs for branch ${baseBranch}: ${response.statusText} - ${errText}`);
  }

  return response.json();
}

/**
 * Finds an open PR on GitHub whose head branch contains the task's Jules session ID.
 * This is the primary GitHub-first PR detection mechanism used when Jules session
 * is still IN_PROGRESS but the PR was already opened.
 */
export async function findOpenPRForTask(sessionId, baseBranch) {
  const sessionIdStr = sessionId === undefined || sessionId === null ? '' : String(sessionId);

  // Require a reasonably long identifier before matching. A short/empty ID (e.g. from an
  // undefined sessionId turning into the literal string "undefined") could coincidentally
  // match an unrelated branch name and route review to the wrong PR.
  if (sessionIdStr.length < 8) {
    if (sessionIdStr) {
      console.warn(`findOpenPRForTask: session identifier "${sessionIdStr}" is too short to match safely. Skipping.`);
    }
    return null;
  }

  try {
    const prs = await getPRsForBranch(baseBranch);
    // Jules names branches with the (possibly truncated) session ID embedded in the head ref.
    const prefix = sessionIdStr.substring(0, 16);
    const matches = prs.filter(pr =>
      pr.head?.ref?.includes(sessionIdStr) || pr.head?.ref?.includes(prefix)
    );

    if (matches.length > 1) {
      console.warn(`findOpenPRForTask: ${matches.length} PRs matched session ${sessionIdStr} on branch ${baseBranch} (branches: ${matches.map(pr => pr.head?.ref).join(', ')}). Using the first match, PR #${matches[0].number}.`);
    }

    return matches[0] || null;
  } catch (err) {
    console.warn(`findOpenPRForTask error for session ${sessionIdStr}:`, err.message);
    return null;
  }
}

/**
 * Fetches all changed files in a PR, paginated if needed.
 */
export async function getPRFiles(prNumber) {
  const repoUrl = getRepoUrl();
  let files = [];
  let page = 1;
  while (true) {
    const url = `${repoUrl}/pulls/${prNumber}/files?per_page=100&page=${page}`;
    const response = await fetchWithRetry(url, {
      method: 'GET',
      headers: getHeaders()
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Failed to get files for PR #${prNumber}: ${response.statusText} - ${errText}`);
    }

    const data = await response.json();
    if (!data || data.length === 0) {
      break;
    }
    files = files.concat(data);
    if (data.length < 100) {
      break;
    }
    page++;
  }
  return files;
}

/**
 * Fetches check runs and combined commit status for the current PR head.
 * Returns "passing", "failing", or "unknown".
 *
 * Only affirmative, complete evidence with no failing/pending/unknown checks
 * returns "passing". Missing evidence, empty channels, failed requests,
 * pagination gaps, cancelled/stale/startup-failed checks, and skipped/neutral
 * only results never become a pass.
 */
export async function getPRChecks(prNumber) {
  try {
    const pr = await getPR(prNumber);
    const sha = pr.head?.sha;
    if (!sha) return 'unknown';

    const repoUrl = getRepoUrl();

    // 1. Combined commit status
    const statusUrl = `${repoUrl}/commits/${sha}/status`;
    const statusResponse = await fetchWithRetry(statusUrl, {
      method: 'GET',
      headers: getHeaders()
    });

    let statusChannel = 'unavailable';
    if (statusResponse.ok) {
      const statusData = await statusResponse.json();
      const totalCount = Number(statusData.total_count || 0);
      if (totalCount > 0) {
        const state = String(statusData.state || '').toLowerCase();
        if (state === 'success') statusChannel = 'success';
        else if (state === 'pending') statusChannel = 'pending';
        else if (state === 'failure' || state === 'error') statusChannel = 'failure';
        else statusChannel = 'unknown';
      } else {
        // GitHub reports "pending" for combined status when no statuses exist.
        statusChannel = 'empty';
      }
    }

    // 2. Check runs (paginated; fail closed if totals do not match fetched pages)
    const MAX_CHECK_RUN_PAGES = 10;
    const runs = [];
    let checkRunsChannel = 'unavailable';
    let checkRunsTotal = null;
    let checkRunsComplete = false;

    for (let page = 1; page <= MAX_CHECK_RUN_PAGES; page++) {
      const checkRunsUrl = `${repoUrl}/commits/${sha}/check-runs?per_page=100&page=${page}`;
      const checksResponse = await fetchWithRetry(checkRunsUrl, {
        method: 'GET',
        headers: getHeaders()
      });
      if (!checksResponse.ok) {
        checkRunsChannel = 'unavailable';
        break;
      }
      checkRunsChannel = 'loaded';
      const checksData = await checksResponse.json();
      const batch = Array.isArray(checksData.check_runs) ? checksData.check_runs : [];
      const total = Number.isFinite(checksData.total_count) ? Number(checksData.total_count) : null;
      if (total !== null) checkRunsTotal = total;
      runs.push(...batch);
      if (batch.length === 0) {
        checkRunsComplete = (checkRunsTotal === null || runs.length >= checkRunsTotal);
        break;
      }
      if (batch.length < 100) {
        checkRunsComplete = (checkRunsTotal === null || runs.length >= checkRunsTotal);
        break;
      }
      if (page === MAX_CHECK_RUN_PAGES) {
        checkRunsComplete = (checkRunsTotal === null || runs.length >= checkRunsTotal);
      }
    }

    if (checkRunsChannel !== 'unavailable') {
      checkRunsChannel = 'empty';
      if (!checkRunsComplete || (checkRunsTotal !== null && runs.length < checkRunsTotal)) {
        checkRunsChannel = 'incomplete';
      } else if (runs.length === 0) {
        checkRunsChannel = 'empty';
      } else {
        const failingConclusions = new Set([
          'failure', 'timed_out', 'action_required', 'cancelled', 'stale', 'startup_failure'
        ]);
        let hasFailure = false;
        let hasPending = false;
        let hasUnknown = false;
        let hasSuccess = false;
        for (const run of runs) {
          if (run.status !== 'completed') {
            hasPending = true;
            continue;
          }
          const conclusion = run.conclusion === null || run.conclusion === undefined
            ? ''
            : String(run.conclusion).toLowerCase();
          if (conclusion === 'success') {
            hasSuccess = true;
          } else if (conclusion === 'neutral' || conclusion === 'skipped') {
            // Non-blocking but not affirmative passing evidence.
          } else if (failingConclusions.has(conclusion)) {
            hasFailure = true;
          } else {
            // Null/unrecognized conclusion on a completed run is not safe evidence.
            hasUnknown = true;
          }
        }
        if (hasFailure) checkRunsChannel = 'failure';
        else if (hasPending) checkRunsChannel = 'pending';
        else if (hasUnknown) checkRunsChannel = 'unknown';
        else if (hasSuccess) checkRunsChannel = 'success';
        else checkRunsChannel = 'neutral';
      }
    }

    // 3. Combine channels conservatively.
    // An unresolved/incomplete channel prevents affirmative evidence overall.
    if (statusChannel === 'unavailable' || checkRunsChannel === 'unavailable'
      || statusChannel === 'incomplete' || checkRunsChannel === 'incomplete') {
      return 'unknown';
    }
    if (statusChannel === 'failure' || statusChannel === 'pending'
      || checkRunsChannel === 'failure' || checkRunsChannel === 'pending'
      || statusChannel === 'unknown' || checkRunsChannel === 'unknown') {
      return 'failing';
    }
    if (statusChannel === 'success' || checkRunsChannel === 'success') {
      return 'passing';
    }
    // Only empty and/or neutral/skipped results: no affirmative evidence.
    return 'unknown';
  } catch (error) {
    console.error(`Error getting PR checks for PR #${prNumber}:`, error);
    return 'unknown';
  }
}

/**
 * Creates a draft PR from phase branch to main.
 */
export async function createDraftPR(phaseBranch, mainBranch, title) {
  const repoUrl = getRepoUrl();
  const url = `${repoUrl}/pulls`;
  const body = {
    title: title,
    head: phaseBranch,
    base: mainBranch,
    draft: true,
    body: `Automated draft PR created by Jules Supervisor to merge ${phaseBranch} into ${mainBranch} after phase completion. Please review manually.`
  };

  const response = await fetch(url, {
    method: 'POST',
    headers: getHeaders(),
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Failed to create draft PR from ${phaseBranch} to ${mainBranch}: ${response.statusText} - ${errText}`);
  }

  return response.json();
}

/**
 * Fetches all heads/branches in the repository.
 */
export async function listBranches() {
  const repoUrl = getRepoUrl();
  const allBranches = [];
  let page = 1;

  while (true) {
    const url = `${repoUrl}/branches?per_page=100&page=${page}`;
    const response = await fetchWithRetry(url, {
      method: 'GET',
      headers: getHeaders()
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Failed to list branches: ${response.statusText} - ${errText}`);
    }

    const batch = await response.json();
    if (!Array.isArray(batch) || batch.length === 0) break;
    allBranches.push(...batch);
    if (batch.length < 100) break; // last page
    page++;
  }

  return allBranches;
}

/**
 * Automatically merges/rebases base branch updates into an open PR.
 */
export async function updatePRBranch(prNumber) {
  const repoUrl = getRepoUrl();
  const url = `${repoUrl}/pulls/${prNumber}/update-branch`;
  const response = await fetch(url, {
    method: 'PUT',
    headers: getHeaders()
  });

  if (!response.ok) {
    const errText = await response.text();
    console.warn(`Could not auto-update branch for PR #${prNumber}: ${response.statusText} - ${errText}`);
    return false;
  }

  const data = await response.json();
  console.log(`Auto-updated base branch for PR #${prNumber}:`, data.message || 'success');
  return true;
}

/**
 * Closes an open Pull Request with an optional comment.
 */
export async function closePR(prNumber, comment = null) {
  if (comment) {
    try {
      await addPRComment(prNumber, comment);
    } catch (commentErr) {
      console.warn(`Could not add closing comment to PR #${prNumber}:`, commentErr.message);
    }
  }

  const repoUrl = getRepoUrl();
  const url = `${repoUrl}/pulls/${prNumber}`;
  const response = await fetch(url, {
    method: 'PATCH',
    headers: getHeaders(),
    body: JSON.stringify({ state: 'closed' })
  });

  if (!response.ok) {
    const errText = await response.text();
    console.warn(`Could not close PR #${prNumber}: ${response.statusText} - ${errText}`);
    return false;
  }

  console.log(`Successfully closed PR #${prNumber} on GitHub.`);
  return true;
}

/**
 * Scans open PRs targeting baseBranch and automatically closes any duplicate/abandoned PRs
 * belonging to the same task or session.
 */
export async function closeDuplicateTaskPRs(baseBranch, currentPRNumber, taskId, taskTitle = '', sessionId = null) {
  try {
    const openPRs = await getPRsForBranch(baseBranch);
    const sessionIdStr = sessionId ? String(sessionId).substring(0, 12) : '';
    const cleanTitle = (taskTitle || '').trim().toLowerCase();

    for (const pr of openPRs) {
      if (Number(pr.number) === Number(currentPRNumber)) {
        continue; // Skip the PR that was just merged
      }

      const headRef = (pr.head?.ref || '').toLowerCase();
      const prTitle = (pr.title || '').trim().toLowerCase();

      // Check if PR matches by session ID or title
      const matchesSession = sessionIdStr && sessionIdStr.length >= 6 && headRef.includes(sessionIdStr.toLowerCase());
      const matchesTitle = cleanTitle && cleanTitle.length >= 8 && prTitle.includes(cleanTitle);

      if (matchesSession || matchesTitle) {
        console.log(`Closing duplicate/abandoned PR #${pr.number} ("${pr.title}") for task #${taskId}...`);
        const closeComment = `PR closed automatically by Jules Supervisor because task #${taskId} ("${taskTitle}") was completed and merged via PR #${currentPRNumber}.`;
        await closePR(pr.number, closeComment);
      }
    }
  } catch (err) {
    console.warn(`Error scanning for duplicate PRs on branch ${baseBranch}:`, err.message);
  }
}

/**
 * Reads plain-text content of a file at a specific git ref (branch/sha).
 */
export async function getFileContent(ref, filePath) {
  const repoUrl = getRepoUrl();
  const url = `${repoUrl}/contents/${filePath.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(ref)}`;
  const response = await fetchWithRetry(url, {
    method: 'GET',
    headers: getHeaders()
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Failed to get file ${filePath} at ${ref}: ${response.statusText} - ${errText}`);
  }

  const data = await response.json();
  if (data.encoding === 'base64' && data.content) {
    return Buffer.from(data.content.replace(/\n/g, ''), 'base64').toString('utf8');
  }
  return data.content || '';
}

/**
 * Creates or updates a file directly on a target branch via GitHub API.
 */
export async function updateFileContent(branch, filePath, content, commitMessage = 'Supervisor: Update file') {
  const repoUrl = getRepoUrl();
  const url = `${repoUrl}/contents/${filePath.split('/').map(encodeURIComponent).join('/')}`;

  let existingSha = null;
  try {
    const checkUrl = `${url}?ref=${encodeURIComponent(branch)}`;
    const checkRes = await fetchWithRetry(checkUrl, { method: 'GET', headers: getHeaders() });
    if (checkRes.ok) {
      const existingData = await checkRes.json();
      existingSha = existingData.sha;
    }
  } catch (_) {}

  const body = {
    message: commitMessage,
    content: Buffer.from(content).toString('base64'),
    branch: branch
  };
  if (existingSha) {
    body.sha = existingSha;
  }

  const response = await fetch(url, {
    method: 'PUT',
    headers: getHeaders(),
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Failed to update file ${filePath} on ${branch}: ${response.statusText} - ${errText}`);
  }

  return response.json();
}
