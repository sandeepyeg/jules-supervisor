import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { getRunnerConfig } from './runnerConfig.js';
import { getRunnerReadiness } from './runnerRegistry.js';
import { getPublicationPolicy } from './publicationPolicy.js';
import { getCheckProfileDefinition } from './checkProfiles.js';

function resolveBranchCommit(sourceDir, branch) {
  if (!sourceDir || !branch) return null;
  const candidates = [
    branch,
    `refs/heads/${branch}`,
    `refs/remotes/origin/${branch}`
  ];
  for (const ref of candidates) {
    try {
      const sha = execFileSync('git', ['-C', sourceDir, 'rev-parse', '--verify', `${ref}^{commit}`], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 5000,
        windowsHide: true
      }).trim();
      if (/^[0-9a-f]{40}$/i.test(sha)) {
        return { sha: sha.toLowerCase(), source: `${ref} (local mirror)` };
      }
    } catch {
      // Try the next trusted branch ref name.
    }
  }
  return null;
}

function resolveBaseCommit({ env, branch }) {
  const sourceDirRaw = env.AGENT_REPOSITORY_SOURCE_DIR || '';
  if (!sourceDirRaw || !path.isAbsolute(sourceDirRaw)) {
    return { baseCommit: null, error: 'No trusted local repository mirror is configured (AGENT_REPOSITORY_SOURCE_DIR).' };
  }
  const sourceDir = path.resolve(sourceDirRaw);
  if (!fs.existsSync(sourceDir)) {
    return { baseCommit: null, error: 'The configured local repository mirror is not available.' };
  }
  if (!branch) {
    return { baseCommit: null, error: 'Configure an allowed target branch before resolving a base revision.' };
  }
  const resolved = resolveBranchCommit(sourceDir, branch);
  if (!resolved) {
    return { baseCommit: null, error: `Could not resolve the target branch "${branch}" in the local repository mirror.` };
  }
  return { baseCommit: resolved, error: null };
}

export async function buildRepositoryDefaults({ repositoryId, env = process.env }) {
  const blockers = [];
  const config = await getRunnerConfig(repositoryId);
  const publicationPolicy = await getPublicationPolicy(repositoryId);
  const allowedBaseBranches = publicationPolicy?.allowedBaseBranches || [];
  const defaultBaseBranch = allowedBaseBranches[0] || null;

  let defaultRunner = null;
  let enabledRunners = [];
  if (!config) {
    blockers.push({
      code: 'RUNNER_CONFIG_MISSING',
      message: 'No default agent is configured for this project.',
      nextAction: 'Configure an enabled agent and default in Project settings.'
    });
  } else {
    enabledRunners = config.enabledRunners || [];
    const readiness = getRunnerReadiness(config.defaultRunner);
    defaultRunner = {
      runnerId: config.defaultRunner,
      displayName: readiness.displayName,
      version: readiness.version || null,
      selectionSource: 'repo_default',
      configured: Boolean(readiness.configured),
      ready: Boolean(readiness.ready),
      reason: readiness.reason || null
    };
    if (!readiness.configured || !readiness.ready) {
      blockers.push({
        code: 'RUNNER_NOT_READY',
        message: `${readiness.displayName || config.defaultRunner} is not ready${readiness.reason ? `: ${readiness.reason}` : '.'}`,
        nextAction: 'Fix agent readiness or select a configured enabled agent in Project settings.'
      });
    } else if (!readiness.version) {
      blockers.push({
        code: 'RUNNER_VERSION_MISSING',
        message: `${readiness.displayName || config.defaultRunner} has no pinned tested version.`,
        nextAction: 'Pin and preflight a tested CLI version.'
      });
    }
  }

  const profile = {
    id: env.AGENT_DEFAULT_CHECK_PROFILE_ID || 'node-api',
    version: Number(env.AGENT_DEFAULT_CHECK_PROFILE_VERSION || 1) || 1
  };
  let checkProfile = null;
  try {
    const definition = getCheckProfileDefinition(profile, { env });
    checkProfile = {
      id: definition.id,
      version: definition.version,
      source: 'server_configuration',
      checks: definition.checks.map(check => ({
        checkKey: check.checkKey,
        type: check.type,
        required: check.required !== false
      }))
    };
    if (!checkProfile.checks.some(check => check.required)) {
      blockers.push({
        code: 'NO_REQUIRED_CHECKS',
        message: 'The configured check profile has no required checks.',
        nextAction: 'Configure a trusted check profile with at least one required check.'
      });
    }
  } catch (error) {
    blockers.push({
      code: 'CHECK_PROFILE_UNAVAILABLE',
      message: `The trusted check profile could not be resolved: ${error.message}`,
      nextAction: 'Fix AGENT_CHECK_PROFILES_JSON or the default check profile configuration.'
    });
  }

  if (allowedBaseBranches.length === 0) {
    blockers.push({
      code: 'PUBLICATION_TARGET_MISSING',
      message: 'No allowed publication target branch is configured.',
      nextAction: 'Add an allowed non-protected branch in Project settings.'
    });
  }

  let githubConfigured = false;
  if (env.GITHUB_OWNER && env.GITHUB_REPO && env.GITHUB_TOKEN) {
    githubConfigured = `${env.GITHUB_OWNER}/${env.GITHUB_REPO}`.toLowerCase() === repositoryId.toLowerCase();
  }
  if (!githubConfigured) {
    blockers.push({
      code: 'GITHUB_NOT_CONFIGURED',
      message: 'The configured GitHub repository does not match this project or is missing server credentials.',
      nextAction: 'Configure server-side GitHub owner, repository and least-privilege token.'
    });
  }

  const baseResolved = resolveBaseCommit({ env, branch: defaultBaseBranch });
  if (baseResolved.error) {
    blockers.push({
      code: 'BASE_COMMIT_UNAVAILABLE',
      message: baseResolved.error,
      nextAction: 'Sync the local repository mirror and configure an allowed target branch.'
    });
  }

  return {
    repositoryId,
    ready: blockers.length === 0,
    blockers,
    project: { repositoryId },
    defaultRunner,
    enabledRunners,
    checkProfile,
    targetBranch: {
      allowedBaseBranches,
      defaultBaseBranch
    },
    baseCommit: baseResolved.baseCommit,
    githubConfigured
  };
}
