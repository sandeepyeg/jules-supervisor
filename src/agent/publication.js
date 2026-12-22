import fs from 'fs';
import { outOfScopePaths } from './scope.js';
import path from 'path';
import {
  getRunById,
  createPublicationRecord,
  getPublicationById,
  getPublicationByRunAndHead,
  getLatestPublicationForRun,
  updatePublicationRecord,
  appendRunEvent
} from './runRepository.js';
import {
  assertPublicationAllowed
} from './reviewGate.js';
import {
  getCheckProfileDefinition
} from './checkProfiles.js';
import {
  prepareDisposableWorkspace,
  applyPatchToWorkspace,
  collectWorkspaceChange
} from './workspace.js';
import {
  getPublicationPolicy,
  isValidBranchName,
  PROTECTED_BASE_BRANCHES
} from './publicationPolicy.js';
import {
  assertRepositoryMatchesGitHub,
  validateGitHubRepository,
  listPullRequestsForHead,
  getGitHubPullRequest,
  getGitHubPullRequestChecks,
  createGitHubDraftPullRequest,
  getGitHubRef,
  getGitHubCommit,
  createGitHubBlob,
  createGitHubTree,
  createGitHubCommitObject,
  upsertGitHubBranchRef
} from './githubClient.js';

export class PublicationError extends Error {
  constructor(message, code = 'PUBLICATION_ERROR', statusCode = 400, details = {}) {
    super(message);
    this.name = 'PublicationError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

function derivePullRequestStatus(pr) {
  if (pr.merged) return 'merged';
  if (pr.state === 'closed') return 'closed';
  if (pr.draft) return 'draft';
  return 'open';
}

function sameCommit(a, b) {
  if (!a || !b) return false;
  const left = String(a).toLowerCase();
  const right = String(b).toLowerCase();
  return left === right || left.startsWith(right) || right.startsWith(left);
}

function publicationMarker(run) {
  return `<!-- agent-supervisor-run:${run.id}:attempt:${run.attempt}:candidate:${run.patch_digest || 'none'} -->`;
}

function requiredChecksForRun(run, env) {
  try {
    const definition = getCheckProfileDefinition(run.task_contract.checkProfile, { env });
    return definition.checks.filter(check => check.required !== false).map(check => check.checkKey);
  } catch {
    return null;
  }
}

function safeChangedFilePath(relativePath) {
  if (!relativePath || path.isAbsolute(relativePath)) return null;
  if (relativePath.includes('\\') || relativePath.split('/').some(part => !part || part === '..' || part === '.' || part === '.git')) return null;
  return relativePath;
}

function workspaceRootFromEnv(env) {
  return env.AGENT_WORKSPACE_ROOT || path.join(process.env.TMPDIR || '/tmp', 'agent-supervisor-publication');
}

async function findPublicationPR({ repositoryId, headBranch, baseBranch, marker, env }) {
  const prs = await listPullRequestsForHead({
    repositoryId,
    headBranch,
    baseBranch,
    state: 'all',
    env
  });
  if (!prs || prs.length === 0) return { pr: null, anyForHead: null };
  const matching = marker ? prs.find(pr => String(pr.body || '').includes(marker)) : null;
  return { pr: matching || null, anyForHead: prs[0] || null };
}

async function recordExistingPullRequest({
  existingRecord,
  run,
  headBranch,
  baseBranch,
  title,
  body,
  marker,
  actor,
  approvalActor,
  pr,
  env,
  reconciled
}) {
  const status = derivePullRequestStatus(pr);
  const updated = existingRecord
    ? await updatePublicationRecord(existingRecord.id, {
        status,
        pr_number: pr.number,
        pr_url: pr.html_url,
        head_sha: pr.head?.sha || null,
        body,
        title,
        candidate_revision: run.result_commit || null,
        candidate_patch_digest: run.patch_digest || null,
        approved_by: approvalActor || null,
        published_by: actor,
        last_error: null,
        updated_at: new Date()
      })
    : await createPublicationRecord({
        runId: run.id,
        repositoryId: run.repository_id,
        headBranch,
        baseBranch,
        title,
        body,
        status,
        candidateRevision: run.result_commit || null,
        candidatePatchDigest: run.patch_digest || null,
        approvedBy: approvalActor || null,
        publishedBy: actor
      });
  const finalRecord = await updatePublicationRecord(updated.id, {
    pr_number: pr.number,
    pr_url: pr.html_url,
    head_sha: pr.head?.sha || null,
    status,
    updated_at: new Date()
  });
  await appendRunEvent(run.id, {
    eventType: reconciled ? 'publication.reconciled' : 'publication.draft_created',
    payload: {
      publicationId: finalRecord.id,
      prNumber: pr.number,
      prUrl: pr.html_url,
      headBranch,
      baseBranch,
      status,
      candidatePatchDigest: run.patch_digest || null,
      marker
    },
    dedupeKey: `run:${run.id}:publication:${finalRecord.id}:${reconciled ? 'reconciled' : 'draft'}:${pr.number}`
  });
  return finalRecord;
}

/**
 * Explicit operator action to publish a verified, approved candidate as a draft
 * PR against a configured allowed base branch. Never invokes merge.
 */
export async function publishRunToDraftPR({
  runId,
  actor,
  headBranch,
  baseBranch,
  title = null,
  body = null,
  env = process.env,
  sourceRepoPath = null,
  workspaceRoot = null
} = {}) {
  if (typeof actor !== 'string' || actor.trim() === '') {
    throw new PublicationError('actor is required to publish a draft PR', 'ACTOR_REQUIRED', 400);
  }
  if (!isValidBranchName(headBranch)) {
    throw new PublicationError('headBranch must be a valid branch name', 'INVALID_HEAD_BRANCH', 400);
  }
  if (!isValidBranchName(baseBranch) || PROTECTED_BASE_BRANCHES.includes(baseBranch.trim().toLowerCase())) {
    throw new PublicationError(
      `Base branch "${baseBranch}" is not allowed; use a configured phase/feature branch`,
      'BASE_BRANCH_NOT_ALLOWED',
      400
    );
  }
  const cleanHead = headBranch.trim();
  const cleanBase = baseBranch.trim();
  if (cleanHead.toLowerCase() === cleanBase.toLowerCase() || PROTECTED_BASE_BRANCHES.includes(cleanHead.toLowerCase())) {
    throw new PublicationError('headBranch must be a dedicated non-protected branch distinct from baseBranch', 'INVALID_HEAD_BRANCH', 400);
  }

  const run = await getRunById(runId);
  if (!run) throw new PublicationError(`Run #${runId} not found`, 'RUN_NOT_FOUND', 404);

  const expectedRequiredChecks = requiredChecksForRun(run, env);
  const { gate, approval } = await assertPublicationAllowed(run.id, {
    expectedRequiredChecks,
    env
  });

  const policy = await getPublicationPolicy(run.repository_id);
  if (!policy || !policy.allowedBaseBranches.includes(cleanBase)) {
    throw new PublicationError(
      `Base branch "${cleanBase}" is not in the configured allowed base branches for ${run.repository_id}`,
      'BASE_BRANCH_NOT_ALLOWED',
      400,
      { allowedBaseBranches: policy?.allowedBaseBranches || [] }
    );
  }

  assertRepositoryMatchesGitHub(run.repository_id, env);
  const repository = await validateGitHubRepository({ repositoryId: run.repository_id, env });
  if (!repository.permissions.push) {
    throw new PublicationError(
      `GitHub credentials lack write permission for ${run.repository_id}`,
      'GITHUB_PERMISSION_DENIED',
      403
    );
  }

  const marker = publicationMarker(run);
  const finalTitle = (title && String(title).trim()) || `Agent Supervisor: ${run.task_contract.issueSnapshot?.title || run.task_ref}`;
  const finalBody = `${body && String(body).trim() ? `${String(body).trim()}\n\n` : ''}${marker}`;

  const existingRecord = await getPublicationByRunAndHead(run.id, cleanHead);
  if (existingRecord?.pr_number && existingRecord?.pr_url) {
    throw new PublicationError(
      `Run #${run.id} already published to ${cleanHead} as PR #${existingRecord.pr_number}`,
      'PUBLICATION_ALREADY_EXISTS',
      409,
      { publication: presentPublication(existingRecord) }
    );
  }

  // Reconcile GitHub state before retrying any ambiguous push/PR-create response.
  const precheck = await findPublicationPR({
    repositoryId: run.repository_id,
    headBranch: cleanHead,
    baseBranch: cleanBase,
    marker,
    env
  });
  if (precheck.pr && (existingRecord || String(precheck.pr.body || '').includes(marker))) {
    const reconciled = await recordExistingPullRequest({
      existingRecord,
      run,
      headBranch: cleanHead,
      baseBranch: cleanBase,
      title: finalTitle,
      body: finalBody,
      marker,
      actor: actor.trim(),
      approvalActor: approval.actor,
      pr: precheck.pr,
      env,
      reconciled: true
    });
    return { publication: reconciled, reconciled: true, gate };
  }
  if (precheck.anyForHead) {
    throw new PublicationError(
      `Head branch ${cleanHead} already has a pull request that is not linked to this run`,
      'HEAD_BRANCH_PR_EXISTS',
      409,
      { prNumber: precheck.anyForHead.number }
    );
  }

  const srcPath = sourceRepoPath || env.AGENT_REPOSITORY_SOURCE_DIR;
  if (!srcPath) {
    throw new PublicationError(
      'AGENT_REPOSITORY_SOURCE_DIR is required to prepare the verified publication artifact',
      'PUBLICATION_SOURCE_REQUIRED',
      500
    );
  }
  if (!run.patch_text || !run.patch_digest) {
    throw new PublicationError(
      'Verified candidate patch artifact is missing from the run',
      'CANDIDATE_ARTIFACT_MISSING',
      409
    );
  }

  let record = existingRecord;
  if (record) {
    record = await updatePublicationRecord(record.id, {
      title: finalTitle,
      body: finalBody,
      status: 'pending',
      candidate_revision: run.result_commit || null,
      candidate_patch_digest: run.patch_digest,
      approved_by: approval.actor,
      published_by: actor.trim(),
      last_error: null,
      updated_at: new Date()
    });
  } else {
    record = await createPublicationRecord({
      runId: run.id,
      repositoryId: run.repository_id,
      headBranch: cleanHead,
      baseBranch: cleanBase,
      title: finalTitle,
      body: finalBody,
      status: 'pending',
      candidateRevision: run.result_commit || null,
      candidatePatchDigest: run.patch_digest,
      approvedBy: approval.actor,
      publishedBy: actor.trim()
    });
  }

  const workspace = prepareDisposableWorkspace({
    sourceRepoPath: srcPath,
    baseCommit: run.base_commit,
    workspaceRoot: workspaceRoot || workspaceRootFromEnv(env),
    runId: `publish-${run.id}`,
    env
  });

  try {
    applyPatchToWorkspace(workspace.path, run.patch_text, { env });
    const appliedChange = collectWorkspaceChange(workspace.path, {
      baseCommit: run.base_commit,
      env
    });
    if (appliedChange.patchDigest !== run.patch_digest) {
      throw new PublicationError(
        'Applied candidate patch does not match the verified patch digest',
        'CANDIDATE_ARTIFACT_MISMATCH',
        409
      );
    }
    const violations = outOfScopePaths(run.task_contract.approvedScope, appliedChange.changedFiles);
    if (violations.length) {
      throw new PublicationError('Candidate changes paths outside approved scope', 'FILE_SCOPE_VIOLATION', 409, { violations });
    }
    const changedFiles = appliedChange.changedFiles.map(safeChangedFilePath);
    if (changedFiles.some(file => !file)) {
      throw new PublicationError('Candidate contains an unsupported file path', 'UNSUPPORTED_FILE_PATH', 409);
    }
    if (changedFiles.length === 0) {
      throw new PublicationError('Candidate patch has no changed files to publish', 'EMPTY_CANDIDATE_PATCH', 409);
    }

    const baseRef = await getGitHubRef({
      repositoryId: run.repository_id,
      branch: cleanBase,
      env,
      allowNotFound: true
    });
    if (!baseRef?.sha) {
      throw new PublicationError(
        `Allowed base branch "${cleanBase}" was not found on GitHub`,
        'BASE_BRANCH_NOT_FOUND',
        400
      );
    }
    if (!sameCommit(baseRef.sha, run.base_commit)) {
      throw new PublicationError(
        `Allowed base branch "${cleanBase}" moved from base commit ${run.base_commit} to ${baseRef.sha}; create a new attempt before publishing`,
        'BASE_COMMIT_MISMATCH',
        409
      );
    }

    const baseCommit = await getGitHubCommit({ repositoryId: run.repository_id, sha: baseRef.sha, env });
    if (!baseCommit.tree?.sha) {
      throw new PublicationError('Could not resolve base tree from GitHub', 'BASE_TREE_MISSING', 502);
    }

    const root = fs.realpathSync(workspace.path);
    const candidateFiles = changedFiles.map(file => {
      const fullPath = path.join(root, file);
      const stat = fs.lstatSync(fullPath, { throwIfNoEntry: false });
      if (!stat) return { file, contentBase64: null, mode: '100644' };
      if (!stat.isFile() || !fs.realpathSync(fullPath).startsWith(root + path.sep)) {
        throw new PublicationError('Only regular files inside the candidate workspace can be published', 'UNSUPPORTED_FILE_TYPE', 409, { file });
      }
      return {
        file,
        contentBase64: fs.readFileSync(fullPath).toString('base64'),
        mode: stat.mode & 0o111 ? '100755' : '100644'
      };
    });
    const treeEntries = [];
    for (const { file, contentBase64, mode } of candidateFiles) {
      const blob = contentBase64 === null ? null : await createGitHubBlob({
        repositoryId: run.repository_id,
        contentBase64,
        env
      });
      treeEntries.push({ path: file, mode, type: 'blob', sha: blob?.sha ?? null });
    }

    const tree = await createGitHubTree({
      repositoryId: run.repository_id,
      baseTree: baseCommit.tree.sha,
      tree: treeEntries,
      env
    });
    const commit = await createGitHubCommitObject({
      repositoryId: run.repository_id,
      message: `Agent Supervisor: run #${run.id} attempt ${run.attempt}`,
      tree: tree.sha,
      parents: [baseRef.sha],
      env
    });

    let commitSha = commit.sha;
    try {
      await upsertGitHubBranchRef({
        repositoryId: run.repository_id,
        branch: cleanHead,
        sha: commitSha,
        env
      });
    } catch (pushError) {
      const refAfterError = await getGitHubRef({
        repositoryId: run.repository_id,
        branch: cleanHead,
        env,
        allowNotFound: true
      }).catch(() => null);
      if (!refAfterError || !sameCommit(refAfterError.sha, commitSha)) {
        throw new PublicationError(
          `Failed to push candidate to ${cleanHead}: ${pushError.message}`,
          'PUBLICATION_PUSH_FAILED',
          502,
          { ambiguous: true }
        );
      }
    }

    let pr = null;
    try {
      pr = await createGitHubDraftPullRequest({
        repositoryId: run.repository_id,
        head: cleanHead,
        base: cleanBase,
        title: finalTitle,
        body: finalBody,
        env
      });
    } catch (createError) {
      const reference = await findPublicationPR({
        repositoryId: run.repository_id,
        headBranch: cleanHead,
        baseBranch: cleanBase,
        marker,
        env
      }).catch(() => ({ pr: null }));
      if (reference.pr) {
        pr = reference.pr;
      } else {
        throw new PublicationError(
          `Failed to create draft PR: ${createError.message}`,
          'PUBLICATION_PR_CREATE_FAILED',
          502,
          { ambiguous: true }
        );
      }
    }

    const status = derivePullRequestStatus(pr);
    const finalRecord = await updatePublicationRecord(record.id, {
      status,
      pr_number: pr.number,
      pr_url: pr.html_url,
      head_sha: pr.head?.sha || commitSha,
      last_error: null,
      updated_at: new Date()
    });

    await appendRunEvent(run.id, {
      eventType: 'publication.draft_created',
      payload: {
        publicationId: finalRecord.id,
        prNumber: pr.number,
        prUrl: pr.html_url,
        headBranch: cleanHead,
        baseBranch: cleanBase,
        status,
        candidatePatchDigest: run.patch_digest,
        marker
      },
      dedupeKey: `run:${run.id}:publication:${finalRecord.id}:draft:${pr.number}`
    });

    return { publication: finalRecord, reconciled: false, gate };
  } catch (error) {
    const wrapped = error instanceof PublicationError
      ? error
      : new PublicationError(`Publication failed: ${error.message}`, error.code || 'PUBLICATION_FAILED', error.statusCode || 502);
    await updatePublicationRecord(record.id, {
      status: 'failed',
      last_error: wrapped.message.slice(0, 1000),
      updated_at: new Date()
    }).catch(() => {});
    throw wrapped;
  } finally {
    workspace.cleanup();
  }
}

/**
 * Polls GitHub for the latest PR state. Publication/merge state stays separate
 * from the run result.
 */
export async function syncPublicationStatus({
  publicationId,
  env = process.env
} = {}) {
  const publication = await getPublicationById(publicationId);
  if (!publication) {
    throw new PublicationError(`Publication #${publicationId} not found`, 'PUBLICATION_NOT_FOUND', 404);
  }
  if (!publication.pr_number) {
    throw new PublicationError(
      `Publication #${publicationId} has no GitHub PR to poll yet`,
      'PUBLICATION_NOT_PUBLISHED',
      409
    );
  }
  assertRepositoryMatchesGitHub(publication.repository_id, env);
  const pr = await getGitHubPullRequest({
    repositoryId: publication.repository_id,
    prNumber: publication.pr_number,
    env
  });
  const status = derivePullRequestStatus(pr);
  const previousStatus = publication.status;
  const updated = await updatePublicationRecord(publication.id, {
    status,
    pr_url: pr.html_url || publication.pr_url,
    head_sha: pr.head?.sha || publication.head_sha,
    updated_at: new Date()
  });
  if (status !== previousStatus) {
    await appendRunEvent(publication.run_id, {
      eventType: 'publication.status',
      payload: {
        publicationId: publication.id,
        prNumber: publication.pr_number,
        prUrl: updated.pr_url,
        from: previousStatus,
        to: status
      },
      dedupeKey: `publication:${publication.id}:status:${status}`
    });
  }
  return updated;
}

export async function latestPublicationForRun(runId) {
  return getLatestPublicationForRun(runId);
}

export function presentPublication(row) {
  if (!row) return null;
  return {
    id: row.id,
    runId: row.run_id,
    repositoryId: row.repository_id,
    headBranch: row.head_branch,
    baseBranch: row.base_branch,
    title: row.title,
    body: row.body,
    status: row.status,
    prNumber: row.pr_number,
    prUrl: row.pr_url,
    headSha: row.head_sha,
    candidateRevision: row.candidate_revision,
    candidatePatchDigest: row.candidate_patch_digest,
    approvedBy: row.approved_by,
    publishedBy: row.published_by,
    lastError: row.last_error,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at
  };
}

/**
 * External PR inspection (AS-19): shows head commit and existing checks, with
 * missing evidence explicitly marked unknown.
 */
export async function inspectExternalPullRequest({
  repositoryId,
  prNumber,
  env = process.env
}) {
  assertRepositoryMatchesGitHub(repositoryId, env);
  await validateGitHubRepository({ repositoryId, env });
  const pr = await getGitHubPullRequest({ repositoryId, prNumber, env });
  const checks = await getGitHubPullRequestChecks({ repositoryId, prNumber, env });
  return {
    repositoryId,
    number: pr.number,
    title: pr.title,
    url: pr.html_url,
    state: pr.state,
    draft: pr.draft,
    merged: pr.merged,
    baseBranch: pr.base.ref,
    headBranch: pr.head.ref,
    headSha: pr.head.sha,
    checks,
    evidence: checks.hasEvidence ? checks.state : 'unknown',
    workItem: null
  };
}
