import { runOperatorPreflight, applyPreflightReport } from '../preflight.js';
import { registerRunnerAdapter } from '../runnerAdapters.js';
import { createClaudeCodeAdapter } from './claudeCode.js';
import { createCodexAdapter } from './codex.js';
import { createOpenCodeAdapter } from './opencode.js';

export function createAdapterForRunner(runnerId, { version, env = process.env } = {}) {
  if (!version) return null;
  if (runnerId === 'claude_code') {
    return createClaudeCodeAdapter({ version, env });
  }
  if (runnerId === 'codex') {
    return createCodexAdapter({ version, env });
  }
  if (runnerId === 'opencode') {
    return createOpenCodeAdapter({ version, env });
  }
  return null;
}

/**
 * Runs operator preflight, publishes readiness, and registers all available
 * runner adapters using their resolved pinned versions.
 */
export function initializeRunners({
  env = process.env,
  commandRunner = undefined,
  register = true,
  applyReadiness = true
} = {}) {
  const report = runOperatorPreflight({ env, commandRunner });
  if (applyReadiness) applyPreflightReport(report);

  const adapters = {};
  if (register) {
    for (const runner of Object.values(report.runners)) {
      const adapter = createAdapterForRunner(runner.runnerId, { version: runner.version, env });
      if (adapter) {
        registerRunnerAdapter(adapter);
        adapters[runner.runnerId] = adapter;
      }
    }
  }
  return { report, adapters };
}
