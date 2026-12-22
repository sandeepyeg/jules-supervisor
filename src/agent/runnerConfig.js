import {
  getRunnerConfigRecord,
  saveRunnerConfigRecord
} from './runRepository.js';
import {
  KNOWN_RUNNER_IDS,
  isKnownRunner,
  getRunnerReadiness,
  listRunnerReadiness
} from './runnerRegistry.js';
import { assertRepositoryAuthorized } from './repositoryAccess.js';

export class RunnerConfigError extends Error {
  constructor(message, code = 'INVALID_RUNNER_CONFIG', statusCode = 400) {
    super(message);
    this.name = 'RunnerConfigError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export class RunnerUnavailableError extends Error {
  constructor(message, code = 'RUNNER_UNAVAILABLE', statusCode = 409, details = {}) {
    super(message);
    this.name = 'RunnerUnavailableError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export function validateRunnerConfig(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new RunnerConfigError('Runner configuration must be an object');
  }
  const unknownKeys = Object.keys(input).filter(key => !['enabledRunners', 'defaultRunner'].includes(key));
  if (unknownKeys.length > 0) {
    throw new RunnerConfigError(
      `Runner configuration must not include unsupported or secret fields: ${unknownKeys.join(', ')}`
    );
  }
  const { enabledRunners, defaultRunner } = input;
  if (!Array.isArray(enabledRunners) || enabledRunners.length === 0) {
    throw new RunnerConfigError('enabledRunners must be a non-empty array');
  }
  const normalizedEnabled = [];
  for (const runner of enabledRunners) {
    if (typeof runner !== 'string' || !isKnownRunner(runner)) {
      throw new RunnerConfigError(`Unknown runner in enabledRunners: ${String(runner)}`);
    }
    if (normalizedEnabled.includes(runner)) {
      throw new RunnerConfigError(`Duplicate runner in enabledRunners: ${runner}`);
    }
    normalizedEnabled.push(runner);
  }
  if (typeof defaultRunner !== 'string' || !isKnownRunner(defaultRunner)) {
    throw new RunnerConfigError('defaultRunner must be a known runner');
  }
  if (!normalizedEnabled.includes(defaultRunner)) {
    throw new RunnerConfigError('defaultRunner must be included in enabledRunners');
  }
  return {
    enabledRunners: normalizedEnabled,
    defaultRunner
  };
}

export async function getRunnerConfig(repositoryId) {
  const record = await getRunnerConfigRecord(repositoryId);
  if (!record) return null;
  return {
    repositoryId: record.repository_id,
    enabledRunners: record.enabled_runners,
    defaultRunner: record.default_runner,
    updatedAt: record.updated_at
  };
}

export async function setRunnerConfig(repositoryId, input) {
  assertRepositoryAuthorized(repositoryId);
  const validated = validateRunnerConfig(input);
  const record = await saveRunnerConfigRecord(repositoryId, validated);
  return {
    repositoryId: record.repository_id,
    enabledRunners: record.enabled_runners,
    defaultRunner: record.default_runner,
    updatedAt: record.updated_at
  };
}

export function presentRunnerSettings(config) {
  const readiness = new Map(listRunnerReadiness().map(item => [item.runnerId, item]));
  return {
    repositoryId: config?.repositoryId || null,
    configured: Boolean(config),
    enabledRunners: config?.enabledRunners || [],
    defaultRunner: config?.defaultRunner || null,
    updatedAt: config?.updatedAt || null,
    runners: KNOWN_RUNNER_IDS.map(runnerId => {
      const readinessInfo = readiness.get(runnerId) || getRunnerReadiness(runnerId);
      return {
        id: runnerId,
        displayName: readinessInfo.displayName,
        enabled: Boolean(config?.enabledRunners?.includes(runnerId)),
        isDefault: config?.defaultRunner === runnerId,
        configured: readinessInfo.configured,
        ready: readinessInfo.ready,
        version: readinessInfo.version,
        reason: readinessInfo.reason
      };
    })
  };
}

/**
 * Resolves a runner for a launch. Explicit operator choice wins over the repo
 * default. There is no silent fallback.
 */
export async function resolveRunnerSelection({ repositoryId, explicitRunnerId = null }) {
  const config = await getRunnerConfig(repositoryId);
  if (!config) {
    throw new RunnerUnavailableError(
      `Repository ${repositoryId} has no explicit runner configuration; configure enabled runners and a default before launching`,
      'REPO_RUNNER_CONFIG_MISSING',
      409,
      { repositoryId }
    );
  }

  let selectionSource = 'repo_default';
  let runnerId = config.defaultRunner;
  if (explicitRunnerId !== null && explicitRunnerId !== undefined && explicitRunnerId !== '') {
    selectionSource = 'manual_override';
    runnerId = explicitRunnerId;
  }

  if (!isKnownRunner(runnerId)) {
    throw new RunnerUnavailableError(
      `Runner "${runnerId}" is not a known runner`,
      'RUNNER_NOT_FOUND',
      400,
      { runnerId }
    );
  }

  if (!config.enabledRunners.includes(runnerId)) {
    throw new RunnerUnavailableError(
      `Runner "${runnerId}" is not enabled for repository ${repositoryId}`,
      'RUNNER_NOT_ENABLED',
      409,
      { runnerId, enabledRunners: config.enabledRunners, selectionSource }
    );
  }

  const readiness = getRunnerReadiness(runnerId);
  if (!readiness.configured) {
    throw new RunnerUnavailableError(
      `Runner "${runnerId}" is not configured: ${readiness.reason || 'configuration missing'}. Choose a different enabled runner for a new attempt.`,
      'RUNNER_NOT_CONFIGURED',
      409,
      { runnerId, selectionSource, reason: readiness.reason, ready: false }
    );
  }
  if (!readiness.ready) {
    throw new RunnerUnavailableError(
      `Runner "${runnerId}" is not ready: ${readiness.reason || 'preflight failed'}. Choose a different enabled runner for a new attempt.`,
      'RUNNER_NOT_READY',
      409,
      { runnerId, selectionSource, reason: readiness.reason, ready: false }
    );
  }
  if (!readiness.version) {
    throw new RunnerUnavailableError(
      `Runner "${runnerId}" has no pinned CLI version`,
      'RUNNER_VERSION_MISSING',
      409,
      { runnerId, selectionSource }
    );
  }

  return {
    runnerId,
    runnerVersion: readiness.version,
    selectionSource,
    readiness
  };
}
