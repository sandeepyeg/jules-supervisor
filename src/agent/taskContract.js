/**
 * Versioned public task contract for Agent Supervisor.
 *
 * This contract is intentionally runner- and provider-agnostic. Runner
 * selection, CLI versions, credentials and model/provider configuration are
 * supervisor-internal metadata and are never accepted as part of this object.
 */

export const TASK_CONTRACT_VERSION = 1;

const TOP_LEVEL_KEYS = new Set([
  'contractVersion',
  'repositoryId',
  'taskReference',
  'title',
  'description',
  'issueReference',
  'issueSnapshot',
  'acceptanceCriteria',
  'approvedScope',
  'checkProfile',
  'baseCommit',
  'instructions'
]);

const ISSUE_SNAPSHOT_KEYS = new Set(['url', 'title', 'body', 'fetchedAt']);
const APPROVED_SCOPE_KEYS = new Set([
  'summary',
  'paths',
  'outOfScope',
  'mustChange',
  'mayChange',
  'mustLeaveAlone',
  'changeCodeAndFixturesTogether'
]);
const CHECK_PROFILE_KEYS = new Set(['id', 'version']);

export class TaskContractError extends Error {
  constructor(errors) {
    super(`Invalid task contract: ${errors.join('; ')}`);
    this.name = 'TaskContractError';
    this.code = 'INVALID_TASK_CONTRACT';
    this.statusCode = 400;
    this.errors = errors;
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function checkUnknownKeys(value, allowedKeys, path, errors) {
  for (const key of Object.keys(value)) {
    if (!allowedKeys.has(key)) {
      if (/runner|provider|model|api[-_]?key|credential|token/i.test(key)) {
        errors.push(`${path}.${key} is not allowed: provider and runner fields are supervisor-internal`);
      } else {
        errors.push(`${path}.${key} is not a supported field`);
      }
    }
  }
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isStringArray(value, { allowEmpty = true } = {}) {
  if (!Array.isArray(value)) return false;
  if (!allowEmpty && value.length === 0) return false;
  return value.every(item => isNonEmptyString(item));
}

/**
 * Validates a public task input.
 * Returns { ok, errors, contract } where contract is a detached normalized copy.
 */
export function validateTaskContract(input) {
  const errors = [];

  if (!isPlainObject(input)) {
    return { ok: false, errors: ['task contract must be an object'], contract: null };
  }

  checkUnknownKeys(input, TOP_LEVEL_KEYS, 'task', errors);

  if (input.contractVersion !== TASK_CONTRACT_VERSION) {
    errors.push(`contractVersion must be ${TASK_CONTRACT_VERSION}`);
  }

  if (!isNonEmptyString(input.repositoryId)) {
    errors.push('repositoryId is required');
  }

  if (input.taskReference !== undefined && !isNonEmptyString(input.taskReference)) {
    errors.push('taskReference must be a non-empty string when provided');
  }

  // GitHub issues are optional: tasks can remain internal to Agent Supervisor.
  if (input.issueReference !== undefined && input.issueReference !== null && !isNonEmptyString(input.issueReference)) {
    errors.push('issueReference must be a non-empty string or null when provided');
  }
  if (!isNonEmptyString(input.taskReference) && !isNonEmptyString(input.issueReference)) {
    errors.push('taskReference or issueReference is required');
  }
  if (input.issueSnapshot !== undefined && !isNonEmptyString(input.issueReference)) {
    errors.push('issueSnapshot requires a linked or created issueReference');
  }

  if (input.issueSnapshot !== undefined) {
    if (!isPlainObject(input.issueSnapshot)) {
      errors.push('issueSnapshot must be an object');
    } else {
      checkUnknownKeys(input.issueSnapshot, ISSUE_SNAPSHOT_KEYS, 'task.issueSnapshot', errors);
      if (input.issueSnapshot.url !== undefined && !isNonEmptyString(input.issueSnapshot.url)) {
        errors.push('issueSnapshot.url must be a non-empty string');
      }
      if (input.issueSnapshot.title !== undefined && typeof input.issueSnapshot.title !== 'string') {
        errors.push('issueSnapshot.title must be a string');
      }
      if (input.issueSnapshot.body !== undefined && typeof input.issueSnapshot.body !== 'string') {
        errors.push('issueSnapshot.body must be a string');
      }
      if (input.issueSnapshot.fetchedAt !== undefined && !isNonEmptyString(input.issueSnapshot.fetchedAt)) {
        errors.push('issueSnapshot.fetchedAt must be a non-empty string');
      }
    }
  }

  if (!isStringArray(input.acceptanceCriteria, { allowEmpty: false })) {
    errors.push('acceptanceCriteria must be a non-empty array of strings');
  }

  if (!isPlainObject(input.approvedScope)) {
    errors.push('approvedScope must be an object');
  } else {
    checkUnknownKeys(input.approvedScope, APPROVED_SCOPE_KEYS, 'task.approvedScope', errors);
    if (!isNonEmptyString(input.approvedScope.summary)) {
      errors.push('approvedScope.summary is required');
    }
    if (!isStringArray(input.approvedScope.paths ?? [])) {
      errors.push('approvedScope.paths must be an array of strings');
    }
    if (input.approvedScope.outOfScope !== undefined && !isStringArray(input.approvedScope.outOfScope)) {
      errors.push('approvedScope.outOfScope must be an array of strings');
    }
    for (const field of ['mustChange', 'mayChange', 'mustLeaveAlone']) {
      if (input.approvedScope[field] !== undefined && !isStringArray(input.approvedScope[field])) {
        errors.push(`approvedScope.${field} must be an array of strings`);
      }
    }
    if (input.approvedScope.changeCodeAndFixturesTogether !== undefined
      && typeof input.approvedScope.changeCodeAndFixturesTogether !== 'boolean') {
      errors.push('approvedScope.changeCodeAndFixturesTogether must be a boolean');
    }
  }

  if (!isPlainObject(input.checkProfile)) {
    errors.push('checkProfile must be an object with id and version');
  } else {
    checkUnknownKeys(input.checkProfile, CHECK_PROFILE_KEYS, 'task.checkProfile', errors);
    if (!isNonEmptyString(input.checkProfile.id)) {
      errors.push('checkProfile.id is required');
    }
    if (!Number.isInteger(input.checkProfile.version) || input.checkProfile.version < 1) {
      errors.push('checkProfile.version must be a positive integer');
    }
  }

  if (typeof input.baseCommit !== 'string' || !/^[0-9a-fA-F]{7,40}$/.test(input.baseCommit)) {
    errors.push('baseCommit must be a 7-40 character hex commit SHA');
  }

  if (input.instructions !== undefined && typeof input.instructions !== 'string') {
    errors.push('instructions must be a string when provided');
  }
  if (input.title !== undefined) {
    if (typeof input.title !== 'string' || input.title.trim() === '') {
      errors.push('title must be a non-empty string when provided');
    } else if (input.title.trim().length > 160) {
      errors.push('title must be 160 characters or fewer');
    }
  }
  if (input.description !== undefined) {
    if (typeof input.description !== 'string') {
      errors.push('description must be a string when provided');
    } else if (input.description.length > 4000) {
      errors.push('description must be 4000 characters or fewer');
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors, contract: null };
  }

  const issueReference = isNonEmptyString(input.issueReference) ? input.issueReference.trim() : null;
  const taskReference = isNonEmptyString(input.taskReference)
    ? input.taskReference.trim()
    : issueReference;

  const contract = {
    contractVersion: TASK_CONTRACT_VERSION,
    repositoryId: input.repositoryId.trim(),
    taskReference,
    issueReference,
    acceptanceCriteria: input.acceptanceCriteria.map(item => item.trim()),
    approvedScope: {
      summary: input.approvedScope.summary.trim(),
      paths: (input.approvedScope.paths ?? []).map(item => item.trim())
    },
    checkProfile: {
      id: input.checkProfile.id.trim(),
      version: input.checkProfile.version
    },
    baseCommit: input.baseCommit.toLowerCase()
  };

  if (input.title !== undefined) {
    contract.title = input.title.trim();
  }
  if (input.description !== undefined) {
    contract.description = input.description.trim();
  }
  if (input.issueSnapshot !== undefined) {
    contract.issueSnapshot = { ...input.issueSnapshot };
  }
  if (input.approvedScope.outOfScope !== undefined) {
    contract.approvedScope.outOfScope = input.approvedScope.outOfScope.map(item => item.trim());
  }
  for (const field of ['mustChange', 'mayChange', 'mustLeaveAlone']) {
    if (input.approvedScope[field] !== undefined) {
      contract.approvedScope[field] = input.approvedScope[field].map(item => item.trim());
    }
  }
  if (input.approvedScope.changeCodeAndFixturesTogether !== undefined) {
    contract.approvedScope.changeCodeAndFixturesTogether = input.approvedScope.changeCodeAndFixturesTogether;
  }
  if (input.instructions !== undefined) {
    contract.instructions = input.instructions;
  }

  return { ok: true, errors: [], contract };
}

/**
 * Convenience predicate for internal-only work items (no GitHub issue linked).
 */
export function isInternalTaskContract(contract) {
  return Boolean(contract) && !contract.issueReference;
}

/**
 * Validates and returns a normalized contract or throws TaskContractError.
 */
export function assertTaskContract(input) {
  const result = validateTaskContract(input);
  if (!result.ok) {
    throw new TaskContractError(result.errors);
  }
  return result.contract;
}
