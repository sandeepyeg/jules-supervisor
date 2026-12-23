import {
  getRoutingPolicyRecord,
  saveRoutingPolicyRecord
} from './runRepository.js';
import { assertRepositoryAuthorized } from './repositoryAccess.js';
import {
  getRunnerConfig,
  resolveRunnerSelection
} from './runnerConfig.js';
import {
  getRunnerReadiness,
  isKnownRunner,
  KNOWN_RUNNER_IDS
} from './runnerRegistry.js';

export const ROUTING_MODES = Object.freeze(['off', 'recommend', 'automatic']);
export const DEFAULT_FALLBACK_FAILURE_REASONS = Object.freeze([
  'runner_failed',
  'runner_adapter_missing',
  'runner_start_error',
  'runner_version_mismatch',
  'process_error',
  'process_exit',
  'timeout',
  'missing_final_result',
  'claude_error',
  'codex_error',
  'opencode_error',
  'provider_auth',
  'rate_limit',
  'provider_error',
  'runner_unavailable',
  'malformed_output',
  'sandbox_error'
]);
export const ALLOWED_SHARED_CONTEXT = Object.freeze([
  'previousSummary',
  'previousQuestion',
  'issueSnapshot'
]);

export class RoutingPolicyError extends Error {
  constructor(message, code = 'INVALID_ROUTING_POLICY', statusCode = 400, details = {}) {
    super(message);
    this.name = 'RoutingPolicyError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

function validateRunnerIdList(list, fieldName) {
  if (!Array.isArray(list)) {
    throw new RoutingPolicyError(`${fieldName} must be an array of runner IDs`);
  }
  const result = [];
  for (const runnerId of list) {
    if (typeof runnerId !== 'string' || !isKnownRunner(runnerId)) {
      throw new RoutingPolicyError(`${fieldName} contains unknown runner: ${String(runnerId)}`);
    }
    if (!result.includes(runnerId)) result.push(runnerId);
  }
  return result;
}

function validateWhen(when) {
  if (when === undefined) return {};
  if (!when || typeof when !== 'object' || Array.isArray(when)) {
    throw new RoutingPolicyError('Rule when must be an object');
  }
  const allowed = new Set([
    'checkProfileId',
    'pathPrefix',
    'minAcceptanceCriteria',
    'maxAcceptanceCriteria',
    'taskReferencePattern'
  ]);
  const unknown = Object.keys(when).filter(key => !allowed.has(key));
  if (unknown.length > 0) {
    throw new RoutingPolicyError(`Unsupported routing rule condition fields: ${unknown.join(', ')}`);
  }
  const normalized = {};
  if (when.checkProfileId !== undefined) {
    if (typeof when.checkProfileId !== 'string' || !when.checkProfileId.trim()) {
      throw new RoutingPolicyError('when.checkProfileId must be a non-empty string');
    }
    normalized.checkProfileId = when.checkProfileId.trim();
  }
  if (when.pathPrefix !== undefined) {
    if (typeof when.pathPrefix !== 'string' || !when.pathPrefix.trim()) {
      throw new RoutingPolicyError('when.pathPrefix must be a non-empty string');
    }
    normalized.pathPrefix = when.pathPrefix.trim();
  }
  if (when.minAcceptanceCriteria !== undefined) {
    if (!Number.isInteger(when.minAcceptanceCriteria) || when.minAcceptanceCriteria < 0) {
      throw new RoutingPolicyError('when.minAcceptanceCriteria must be a non-negative integer');
    }
    normalized.minAcceptanceCriteria = when.minAcceptanceCriteria;
  }
  if (when.maxAcceptanceCriteria !== undefined) {
    if (!Number.isInteger(when.maxAcceptanceCriteria) || when.maxAcceptanceCriteria < 0) {
      throw new RoutingPolicyError('when.maxAcceptanceCriteria must be a non-negative integer');
    }
    normalized.maxAcceptanceCriteria = when.maxAcceptanceCriteria;
  }
  if (when.taskReferencePattern !== undefined) {
    if (typeof when.taskReferencePattern !== 'string' || !when.taskReferencePattern.trim()) {
      throw new RoutingPolicyError('when.taskReferencePattern must be a non-empty string');
    }
    try {
      new RegExp(when.taskReferencePattern);
    } catch {
      throw new RoutingPolicyError('when.taskReferencePattern is not a valid regular expression');
    }
    normalized.taskReferencePattern = when.taskReferencePattern;
  }
  return normalized;
}

function validateFallback(fallback) {
  if (fallback === undefined) {
    return {
      enabled: false,
      requireApproval: true,
      maxAttemptsPerTask: 2,
      maxCostUsdPerTask: null,
      allowedFailureReasons: [...DEFAULT_FALLBACK_FAILURE_REASONS],
      deniedRunners: [],
      shareContext: []
    };
  }
  if (!fallback || typeof fallback !== 'object' || Array.isArray(fallback)) {
    throw new RoutingPolicyError('policy.fallback must be an object');
  }
  const allowed = new Set([
    'enabled',
    'requireApproval',
    'maxAttemptsPerTask',
    'maxCostUsdPerTask',
    'allowedFailureReasons',
    'deniedRunners',
    'shareContext'
  ]);
  const unknown = Object.keys(fallback).filter(key => !allowed.has(key));
  if (unknown.length > 0) {
    throw new RoutingPolicyError(`Unsupported fallback fields: ${unknown.join(', ')}`);
  }
  const normalized = {
    enabled: fallback.enabled === true,
    requireApproval: fallback.requireApproval !== false,
    maxAttemptsPerTask: fallback.maxAttemptsPerTask ?? 2,
    maxCostUsdPerTask: fallback.maxCostUsdPerTask ?? null,
    allowedFailureReasons: fallback.allowedFailureReasons
      ? [...fallback.allowedFailureReasons]
      : [...DEFAULT_FALLBACK_FAILURE_REASONS],
    deniedRunners: fallback.deniedRunners ? validateRunnerIdList(fallback.deniedRunners, 'policy.fallback.deniedRunners') : [],
    shareContext: fallback.shareContext ? [...fallback.shareContext] : []
  };
  if (!Number.isInteger(normalized.maxAttemptsPerTask) || normalized.maxAttemptsPerTask < 1) {
    throw new RoutingPolicyError('policy.fallback.maxAttemptsPerTask must be a positive integer');
  }
  if (normalized.maxCostUsdPerTask !== null
    && (typeof normalized.maxCostUsdPerTask !== 'number' || normalized.maxCostUsdPerTask < 0)) {
    throw new RoutingPolicyError('policy.fallback.maxCostUsdPerTask must be a non-negative number');
  }
  if (!Array.isArray(normalized.allowedFailureReasons) || normalized.allowedFailureReasons.some(item => typeof item !== 'string')) {
    throw new RoutingPolicyError('policy.fallback.allowedFailureReasons must be an array of strings');
  }
  for (const item of normalized.shareContext) {
    if (!ALLOWED_SHARED_CONTEXT.includes(item)) {
      throw new RoutingPolicyError(
        `policy.fallback.shareContext only allows: ${ALLOWED_SHARED_CONTEXT.join(', ')}`
      );
    }
  }
  return normalized;
}

export function validateRoutingPolicyInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new RoutingPolicyError('Routing policy input must be an object');
  }
  const unknownInputKeys = Object.keys(input).filter(key => !['mode', 'policy'].includes(key));
  if (unknownInputKeys.length > 0) {
    throw new RoutingPolicyError(`Unsupported routing policy fields: ${unknownInputKeys.join(', ')}`);
  }
  const mode = input.mode || 'off';
  if (!ROUTING_MODES.includes(mode)) {
    throw new RoutingPolicyError(`mode must be one of: ${ROUTING_MODES.join(', ')}`);
  }
  const rawPolicy = input.policy || {};
  if (!rawPolicy || typeof rawPolicy !== 'object' || Array.isArray(rawPolicy)) {
    throw new RoutingPolicyError('policy must be an object');
  }
  const allowedPolicyKeys = new Set(['version', 'preferredOrder', 'rules', 'fallback']);
  const unknownPolicyKeys = Object.keys(rawPolicy).filter(key => !allowedPolicyKeys.has(key));
  if (unknownPolicyKeys.length > 0) {
    throw new RoutingPolicyError(`Unsupported policy fields: ${unknownPolicyKeys.join(', ')}`);
  }
  const version = rawPolicy.version ?? 1;
  if (!Number.isInteger(version) || version < 1) {
    throw new RoutingPolicyError('policy.version must be a positive integer');
  }
  const preferredOrder = rawPolicy.preferredOrder
    ? validateRunnerIdList(rawPolicy.preferredOrder, 'policy.preferredOrder')
    : [];
  const rules = [];
  if (rawPolicy.rules !== undefined) {
    if (!Array.isArray(rawPolicy.rules)) throw new RoutingPolicyError('policy.rules must be an array');
    for (const rule of rawPolicy.rules) {
      if (!rule || typeof rule !== 'object' || Array.isArray(rule)) {
        throw new RoutingPolicyError('Each routing rule must be an object');
      }
      const unknownRuleKeys = Object.keys(rule).filter(key => !['runnerId', 'when'].includes(key));
      if (unknownRuleKeys.length > 0) throw new RoutingPolicyError(`Unsupported rule fields: ${unknownRuleKeys.join(', ')}`);
      if (typeof rule.runnerId !== 'string' || !isKnownRunner(rule.runnerId)) {
        throw new RoutingPolicyError(`Rule runnerId is unknown: ${String(rule.runnerId)}`);
      }
      rules.push({ runnerId: rule.runnerId, when: validateWhen(rule.when) });
    }
  }
  const fallback = validateFallback(rawPolicy.fallback);
  return {
    mode,
    policy: {
      version,
      preferredOrder,
      rules,
      fallback
    }
  };
}

function normalizeRecord(row) {
  if (!row) return null;
  const normalized = validateRoutingPolicyInput({ mode: row.mode, policy: row.policy || {} });
  return {
    repositoryId: row.repository_id,
    mode: normalized.mode,
    policy: normalized.policy,
    version: normalized.policy.version,
    updatedAt: row.updated_at
  };
}

export async function getRoutingPolicy(repositoryId) {
  const record = await getRoutingPolicyRecord(repositoryId);
  if (!record) return null;
  try {
    return normalizeRecord(record);
  } catch {
    return {
      repositoryId: record.repository_id,
      mode: record.mode,
      policy: record.policy,
      version: record.policy?.version || 1,
      updatedAt: record.updated_at
    };
  }
}

export async function setRoutingPolicy(repositoryId, input) {
  assertRepositoryAuthorized(repositoryId);
  const validated = validateRoutingPolicyInput(input);
  const record = await saveRoutingPolicyRecord(repositoryId, validated);
  return normalizeRecord(record);
}

export function presentRoutingPolicy(repositoryId, policy) {
  return {
    repositoryId,
    configured: Boolean(policy),
    mode: policy?.mode || 'off',
    policy: policy?.policy || null,
    version: policy?.version || null,
    updatedAt: policy?.updatedAt || null
  };
}

function ruleMatches(when, task) {
  if (!when || Object.keys(when).length === 0) return true;
  if (when.checkProfileId !== undefined && task.checkProfile?.id !== when.checkProfileId) return false;
  if (when.pathPrefix !== undefined) {
    const paths = task.approvedScope?.paths || [];
    if (!paths.some(item => String(item).startsWith(when.pathPrefix))) return false;
  }
  const criteriaCount = Array.isArray(task.acceptanceCriteria) ? task.acceptanceCriteria.length : 0;
  if (when.minAcceptanceCriteria !== undefined && criteriaCount < when.minAcceptanceCriteria) return false;
  if (when.maxAcceptanceCriteria !== undefined && criteriaCount > when.maxAcceptanceCriteria) return false;
  if (when.taskReferencePattern !== undefined) {
    try {
      if (!new RegExp(when.taskReferencePattern).test(task.taskReference || '')) return false;
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * Pure policy recommendation. Does not persist or launch anything.
 */
export function recommendFromPolicy({
  task,
  config,
  policy,
  readinessById = null
}) {
  const mode = policy?.mode || 'off';
  if (mode === 'off' || !policy) {
    return {
      mode: 'off',
      policyVersion: policy?.version || null,
      recommendation: null,
      reason: 'Routing policy is off; repository default remains authoritative.',
      eligibleRunners: [],
      excluded: [],
      defaultRunner: config?.defaultRunner || null
    };
  }
  if (!config) {
    return {
      mode,
      policyVersion: policy.version,
      recommendation: null,
      reason: 'Repository runner configuration is missing.',
      eligibleRunners: [],
      excluded: [],
      defaultRunner: null
    };
  }

  const denied = new Set(policy.policy?.fallback?.deniedRunners || []);
  const eligible = [];
  const excluded = [];
  for (const runnerId of KNOWN_RUNNER_IDS) {
    if (!config.enabledRunners.includes(runnerId)) {
      excluded.push({ runnerId, reason: 'not_enabled' });
      continue;
    }
    if (denied.has(runnerId)) {
      excluded.push({ runnerId, reason: 'denied_by_policy' });
      continue;
    }
    const readiness = readinessById?.get(runnerId) || getRunnerReadiness(runnerId);
    if (!readiness.configured || !readiness.ready || !readiness.version) {
      excluded.push({ runnerId, reason: readiness.configured ? 'not_ready' : 'not_configured' });
      continue;
    }
    eligible.push(runnerId);
  }

  if (eligible.length === 0) {
    return {
      mode,
      policyVersion: policy.version,
      recommendation: null,
      reason: 'No eligible ready runner is available under the routing policy.',
      eligibleRunners: [],
      excluded,
      defaultRunner: config.defaultRunner
    };
  }

  for (const rule of policy.policy?.rules || []) {
    if (!ruleMatches(rule.when, task)) continue;
    if (eligible.includes(rule.runnerId)) {
      return {
        mode,
        policyVersion: policy.version,
        recommendation: {
          runnerId: rule.runnerId,
          reason: `Policy v${policy.version} rule matched (${rule.when?.checkProfileId || rule.when?.pathPrefix || rule.when?.taskReferencePattern || 'general'}); manual choice remains authoritative.`
        },
        reason: 'matched_rule',
        eligibleRunners: eligible,
        excluded,
        defaultRunner: config.defaultRunner
      };
    }
  }

  for (const runnerId of policy.policy?.preferredOrder || []) {
    if (eligible.includes(runnerId)) {
      return {
        mode,
        policyVersion: policy.version,
        recommendation: {
          runnerId,
          reason: `Policy v${policy.version} preferred order selected ${runnerId}.`
        },
        reason: 'preferred_order',
        eligibleRunners: eligible,
        excluded,
        defaultRunner: config.defaultRunner
      };
    }
  }

  const fallbackRunner = eligible.includes(config.defaultRunner) ? config.defaultRunner : eligible[0];
  return {
    mode,
    policyVersion: policy.version,
    recommendation: {
      runnerId: fallbackRunner,
      reason: `Policy v${policy.version} has no matching rule; repository default/eligible runner ${fallbackRunner} proposed.`
    },
    reason: fallbackRunner === config.defaultRunner ? 'repo_default' : 'first_eligible',
    eligibleRunners: eligible,
    excluded,
    defaultRunner: config.defaultRunner
  };
}

export async function recommendRunner({ repositoryId, task, env = process.env }) {
  assertRepositoryAuthorized(repositoryId);
  const [config, policy] = await Promise.all([
    getRunnerConfig(repositoryId),
    getRoutingPolicy(repositoryId)
  ]);
  return {
    repositoryId,
    ...recommendFromPolicy({ task, config, policy })
  };
}

/**
 * Resolves explicit selection or automatic routing policy, falling back to the
 * repo default only when routing is off/no recommendation. No silent runner
 * substitution happens inside an attempt.
 */
export async function resolveLaunchRunner({
  repositoryId,
  explicitRunnerId = null,
  task
}) {
  if (explicitRunnerId !== null && explicitRunnerId !== undefined && explicitRunnerId !== '') {
    const selection = await resolveRunnerSelection({ repositoryId, explicitRunnerId });
    return {
      ...selection,
      routing: null
    };
  }

  const policy = await getRoutingPolicy(repositoryId);
  if (policy?.mode === 'automatic') {
    const config = await getRunnerConfig(repositoryId);
    const recommendation = recommendFromPolicy({ task, config, policy });
    if (recommendation.recommendation) {
      const selection = await resolveRunnerSelection({
        repositoryId,
        explicitRunnerId: recommendation.recommendation.runnerId
      });
      return {
        ...selection,
        selectionSource: 'routing_policy',
        routing: {
          policyVersion: recommendation.policyVersion,
          reason: recommendation.recommendation.reason,
          recommendation: recommendation.recommendation.runnerId
        }
      };
    }
  }

  const selection = await resolveRunnerSelection({ repositoryId, explicitRunnerId: null });
  return {
    ...selection,
    routing: null
  };
}
