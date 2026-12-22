/**
 * Internal runner registry and readiness metadata.
 *
 * Public task contracts never mention these runner/provider IDs.
 */

export const RUNNER_METADATA = Object.freeze({
  claude_code: {
    id: 'claude_code',
    displayName: 'Claude Code',
    versionEnv: 'AGENT_CLAUDE_CODE_VERSION'
  },
  codex: {
    id: 'codex',
    displayName: 'Codex',
    versionEnv: 'AGENT_CODEX_VERSION'
  },
  opencode: {
    id: 'opencode',
    displayName: 'OpenCode',
    versionEnv: 'AGENT_OPENCODE_VERSION'
  }
});

export const KNOWN_RUNNER_IDS = Object.freeze(Object.keys(RUNNER_METADATA));

const readinessOverrides = new Map();

export function isKnownRunner(runnerId) {
  return Object.prototype.hasOwnProperty.call(RUNNER_METADATA, runnerId);
}

function defaultReadiness(runnerId) {
  const meta = RUNNER_METADATA[runnerId];
  const configuredVersion = process.env[meta.versionEnv] || null;
  return {
    runnerId,
    displayName: meta.displayName,
    version: configuredVersion,
    configured: false,
    ready: false,
    reason: `${meta.displayName} adapter preflight is not installed in this build`
  };
}

/**
 * Allows an installed adapter/preflight (or a test double) to publish readiness.
 */
export function setRunnerReadiness(runnerId, readiness) {
  if (!isKnownRunner(runnerId)) {
    throw new Error(`Unknown runner: ${runnerId}`);
  }
  readinessOverrides.set(runnerId, {
    runnerId,
    displayName: RUNNER_METADATA[runnerId].displayName,
    version: readiness.version || null,
    configured: Boolean(readiness.configured),
    ready: Boolean(readiness.ready),
    reason: readiness.reason || (readiness.ready ? null : 'Runner is not ready')
  });
}

export function clearRunnerReadiness(runnerId = null) {
  if (runnerId) {
    readinessOverrides.delete(runnerId);
  } else {
    readinessOverrides.clear();
  }
}

export function getRunnerReadiness(runnerId) {
  if (!isKnownRunner(runnerId)) {
    return {
      runnerId,
      displayName: runnerId,
      version: null,
      configured: false,
      ready: false,
      reason: 'Unknown runner'
    };
  }
  if (readinessOverrides.has(runnerId)) {
    return { ...readinessOverrides.get(runnerId) };
  }
  return defaultReadiness(runnerId);
}

export function listRunnerReadiness() {
  return KNOWN_RUNNER_IDS.map(getRunnerReadiness);
}
