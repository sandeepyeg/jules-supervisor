import { assertRepositoryAuthorized } from './repositoryAccess.js';
import { assertTaskContract } from './taskContract.js';
import { launchRun } from './runEngine.js';
import { getGitHubPullRequest, getGitHubRef, isGitHubCommitAncestor } from './githubClient.js';
import { getRunById, getLatestPublicationForRun } from './runRepository.js';
import {
  listPlanningEpics,
  getPlanningEpic,
  createPlanningEpic,
  updatePlanningEpic,
  listPlanningItems,
  getPlanningItem,
  createPlanningItem,
  updatePlanningItem,
  listPlanningDependencies,
  getPlanningDependency,
  addPlanningDependency,
  removePlanningDependency
} from './planningRepository.js';

export class PlanningError extends Error {
  constructor(message, code = 'PLANNING_ERROR', statusCode = 400, details = {}) {
    super(message);
    this.name = 'PlanningError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

const ITEM_TYPES = ['story', 'task'];
const ISSUE_MODES = ['internal', 'linked', 'created'];
const ITEM_STATUSES = ['planned', 'in_progress', 'review_ready', 'blocked', 'done', 'cancelled'];
const EPIC_STATUSES = ['open', 'active', 'done', 'cancelled'];

function cleanStringArray(input) {
  if (!Array.isArray(input)) return null;
  return input.map(item => String(item || '').trim()).filter(Boolean);
}

function presentEpicRow(epic) {
  return {
    id: epic.id,
    repositoryId: epic.repository_id,
    title: epic.title,
    description: epic.description,
    status: epic.status,
    createdAt: epic.created_at,
    updatedAt: epic.updated_at
  };
}

function presentItemRow(item, dependencies = [], extra = {}) {
  return {
    id: item.id,
    epicId: item.epic_id,
    repositoryId: item.repository_id,
    type: item.type,
    title: item.title,
    description: item.description,
    status: item.status,
    issueMode: item.issue_mode,
    issueReference: item.issue_reference,
    issueUrl: item.issue_url,
    issueSnapshot: item.issue_snapshot,
    taskReference: item.task_reference,
    acceptanceCriteria: item.acceptance_criteria || [],
    approvedScope: item.approved_scope,
    checkProfile: item.check_profile,
    baseCommit: item.base_commit,
    instructions: item.instructions,
    currentRunId: item.current_run_id,
    dependencies: dependencies.map(dep => Number(dep.depends_on_item_id)),
    createdAt: item.created_at,
    updatedAt: item.updated_at,
    ...extra
  };
}

async function itemWithDependencies(item) {
  if (!item) return null;
  const deps = await listPlanningDependencies(item.id);
  let currentRun = null;
  if (item.current_run_id) {
    currentRun = await getRunById(item.current_run_id);
  }
  return presentItemRow(item, deps, {
    currentRunStatus: currentRun?.status || null
  });
}

export async function getPlanningBoard({ repositoryId }) {
  assertRepositoryAuthorized(repositoryId);
  const epics = await listPlanningEpics(repositoryId);
  const items = await listPlanningItems(repositoryId);
  const itemsByEpic = new Map();
  for (const item of items) {
    const deps = await listPlanningDependencies(item.id);
    let currentRun = null;
    if (item.current_run_id) currentRun = await getRunById(item.current_run_id);
    const presented = presentItemRow(item, deps, {
      currentRunStatus: currentRun?.status || null
    });
    if (!itemsByEpic.has(Number(item.epic_id))) itemsByEpic.set(Number(item.epic_id), []);
    itemsByEpic.get(Number(item.epic_id)).push(presented);
  }
  return {
    repositoryId,
    epics: epics.map(epic => ({
      ...presentEpicRow(epic),
      items: itemsByEpic.get(Number(epic.id)) || []
    }))
  };
}

export async function createEpic({ repositoryId, title, description = '', status = 'open' }) {
  assertRepositoryAuthorized(repositoryId);
  if (typeof title !== 'string' || !title.trim()) {
    throw new PlanningError('Epic title is required', 'EPIC_TITLE_REQUIRED', 400);
  }
  if (!EPIC_STATUSES.includes(status)) {
    throw new PlanningError(`Epic status must be one of: ${EPIC_STATUSES.join(', ')}`, 'INVALID_EPIC_STATUS', 400);
  }
  const epic = await createPlanningEpic({
    repositoryId,
    title: title.trim(),
    description: description ? String(description) : null,
    status
  });
  return presentEpicRow(epic);
}

export async function editEpic(epicId, { title, description, status } = {}) {
  const epic = await getPlanningEpic(epicId);
  if (!epic) throw new PlanningError(`Epic #${epicId} not found`, 'EPIC_NOT_FOUND', 404);
  assertRepositoryAuthorized(epic.repository_id);
  const fields = {};
  if (title !== undefined) {
    if (typeof title !== 'string' || !title.trim()) {
      throw new PlanningError('Epic title cannot be empty', 'EPIC_TITLE_REQUIRED', 400);
    }
    fields.title = title.trim();
  }
  if (description !== undefined) fields.description = description === null ? null : String(description);
  if (status !== undefined) {
    if (!EPIC_STATUSES.includes(status)) {
      throw new PlanningError(`Epic status must be one of: ${EPIC_STATUSES.join(', ')}`, 'INVALID_EPIC_STATUS', 400);
    }
    fields.status = status;
  }
  fields.updated_at = new Date();
  return presentEpicRow(await updatePlanningEpic(epicId, fields));
}

function validateItemInput(input, { partial = false } = {}) {
  const normalized = {};
  if (!partial || input.type !== undefined) {
    const type = input.type || 'task';
    if (!ITEM_TYPES.includes(type)) {
      throw new PlanningError(`Item type must be one of: ${ITEM_TYPES.join(', ')}`, 'INVALID_ITEM_TYPE', 400);
    }
    normalized.type = type;
  }
  if (!partial || input.title !== undefined) {
    if (typeof input.title !== 'string' || !input.title.trim()) {
      throw new PlanningError('Item title is required', 'ITEM_TITLE_REQUIRED', 400);
    }
    normalized.title = input.title.trim();
  }
  if (input.description !== undefined) normalized.description = input.description === null ? null : String(input.description);
  if (partial && input.status !== undefined) {
    if (!ITEM_STATUSES.includes(input.status)) {
      throw new PlanningError(`Item status must be one of: ${ITEM_STATUSES.join(', ')}`, 'INVALID_ITEM_STATUS', 400);
    }
    normalized.status = input.status;
  }
  if (!partial || input.issueMode !== undefined) {
    const issueMode = input.issueMode || 'internal';
    if (!ISSUE_MODES.includes(issueMode)) {
      throw new PlanningError(`issueMode must be one of: ${ISSUE_MODES.join(', ')}`, 'INVALID_ISSUE_MODE', 400);
    }
    normalized.issue_mode = issueMode;
  }
  const issueMode = normalized.issue_mode || input.issueMode;
  const issueReference = input.issueReference !== undefined ? input.issueReference : undefined;
  if (issueMode === 'internal' && issueReference) {
    throw new PlanningError('Internal items must not have an issueReference', 'INVALID_ISSUE_MODE', 400);
  }
  if ((issueMode === 'linked' || issueMode === 'created') && issueReference !== undefined && !issueReference) {
    throw new PlanningError(`${issueMode} items require an issueReference`, 'ISSUE_REFERENCE_REQUIRED', 400);
  }
  if (issueReference !== undefined) normalized.issue_reference = issueReference ? String(issueReference).trim() : null;
  if (input.issueUrl !== undefined) normalized.issue_url = input.issueUrl ? String(input.issueUrl) : null;
  if (input.issueSnapshot !== undefined) {
    normalized.issue_snapshot = input.issueSnapshot ? JSON.stringify(input.issueSnapshot) : null;
  }
  if (input.taskReference !== undefined) normalized.task_reference = input.taskReference ? String(input.taskReference).trim() : null;
  if (input.acceptanceCriteria !== undefined) {
    const criteria = cleanStringArray(input.acceptanceCriteria);
    if (!criteria) throw new PlanningError('acceptanceCriteria must be an array of strings', 'INVALID_ACCEPTANCE_CRITERIA', 400);
    normalized.acceptance_criteria = JSON.stringify(criteria);
  }
  if (input.approvedScope !== undefined) {
    if (input.approvedScope !== null && (typeof input.approvedScope !== 'object' || Array.isArray(input.approvedScope))) {
      throw new PlanningError('approvedScope must be an object or null', 'INVALID_APPROVED_SCOPE', 400);
    }
    normalized.approved_scope = input.approvedScope ? JSON.stringify(input.approvedScope) : null;
  }
  if (input.checkProfile !== undefined) {
    if (input.checkProfile !== null && (typeof input.checkProfile !== 'object' || Array.isArray(input.checkProfile))) {
      throw new PlanningError('checkProfile must be an object or null', 'INVALID_CHECK_PROFILE', 400);
    }
    normalized.check_profile = input.checkProfile ? JSON.stringify(input.checkProfile) : null;
  }
  if (input.baseCommit !== undefined) {
    if (input.baseCommit !== null && input.baseCommit !== '' && !/^[0-9a-fA-F]{7,40}$/.test(String(input.baseCommit))) {
      throw new PlanningError('baseCommit must be a 7-40 character hex commit SHA', 'INVALID_BASE_COMMIT', 400);
    }
    normalized.base_commit = input.baseCommit ? String(input.baseCommit).toLowerCase() : null;
  }
  if (input.instructions !== undefined) normalized.instructions = input.instructions ? String(input.instructions) : null;
  return normalized;
}

export async function createItem({ epicId, ...input }) {
  const epic = await getPlanningEpic(epicId);
  if (!epic) throw new PlanningError(`Epic #${epicId} not found`, 'EPIC_NOT_FOUND', 404);
  assertRepositoryAuthorized(epic.repository_id);
  const normalized = validateItemInput(input, { partial: false });
  if ((normalized.issue_mode === 'linked' || normalized.issue_mode === 'created') && !normalized.issue_reference) {
    throw new PlanningError(`${normalized.issue_mode} items require an issueReference`, 'ISSUE_REFERENCE_REQUIRED', 400);
  }
  const item = await createPlanningItem({
    epicId: epic.id,
    repositoryId: epic.repository_id,
    type: normalized.type,
    title: normalized.title,
    description: normalized.description ?? null,
    status: normalized.status || 'planned',
    issueMode: normalized.issue_mode,
    issueReference: normalized.issue_reference ?? null,
    issueUrl: normalized.issue_url ?? null,
    issueSnapshot: normalized.issue_snapshot ? JSON.parse(normalized.issue_snapshot) : null,
    taskReference: normalized.task_reference ?? null,
    acceptanceCriteria: normalized.acceptance_criteria ? JSON.parse(normalized.acceptance_criteria) : [],
    approvedScope: normalized.approved_scope ? JSON.parse(normalized.approved_scope) : null,
    checkProfile: normalized.check_profile ? JSON.parse(normalized.check_profile) : null,
    baseCommit: normalized.base_commit ?? null,
    instructions: normalized.instructions ?? null
  });
  return itemWithDependencies(item);
}

export async function editItem(itemId, input = {}) {
  const item = await getPlanningItem(itemId);
  if (!item) throw new PlanningError(`Planning item #${itemId} not found`, 'ITEM_NOT_FOUND', 404);
  assertRepositoryAuthorized(item.repository_id);
  const normalized = validateItemInput(input, { partial: true });
  normalized.updated_at = new Date();
  const updated = await updatePlanningItem(itemId, normalized);
  return itemWithDependencies(updated);
}

async function dependencyClosure(itemId, seen = new Set()) {
  if (seen.has(Number(itemId))) return seen;
  seen.add(Number(itemId));
  const deps = await listPlanningDependencies(itemId);
  for (const dep of deps) {
    await dependencyClosure(dep.depends_on_item_id, seen);
  }
  return seen;
}

export async function addDependency(itemId, dependsOnItemId) {
  if (Number(itemId) === Number(dependsOnItemId)) {
    throw new PlanningError('An item cannot depend on itself', 'DEPENDENCY_SELF', 400);
  }
  const item = await getPlanningItem(itemId);
  const dependency = await getPlanningItem(dependsOnItemId);
  if (!item) throw new PlanningError(`Planning item #${itemId} not found`, 'ITEM_NOT_FOUND', 404);
  if (!dependency) throw new PlanningError(`Dependency item #${dependsOnItemId} not found`, 'ITEM_NOT_FOUND', 404);
  assertRepositoryAuthorized(item.repository_id);
  assertRepositoryAuthorized(dependency.repository_id);
  if (item.repository_id !== dependency.repository_id) {
    throw new PlanningError('Dependencies must be within the same repository', 'CROSS_REPOSITORY_DEPENDENCY', 400);
  }
  if (await getPlanningDependency(itemId, dependsOnItemId)) {
    throw new PlanningError('Dependency already exists', 'DEPENDENCY_EXISTS', 409);
  }
  const dependencyClosureIds = await dependencyClosure(dependsOnItemId);
  if (dependencyClosureIds.has(Number(itemId))) {
    throw new PlanningError('Dependency would create a cycle', 'DEPENDENCY_CYCLE', 409);
  }
  await addPlanningDependency(itemId, dependsOnItemId);
  return itemWithDependencies(await getPlanningItem(itemId));
}

export async function removeDependency(itemId, dependsOnItemId) {
  const item = await getPlanningItem(itemId);
  if (!item) throw new PlanningError(`Planning item #${itemId} not found`, 'ITEM_NOT_FOUND', 404);
  assertRepositoryAuthorized(item.repository_id);
  const removed = await removePlanningDependency(itemId, dependsOnItemId);
  if (!removed) throw new PlanningError('Dependency not found', 'DEPENDENCY_NOT_FOUND', 404);
  return itemWithDependencies(item);
}

async function resolveDependency(depItem) {
  if (!depItem) return { satisfied: false };
  if (depItem.current_run_id) {
    const publication = await getLatestPublicationForRun(depItem.current_run_id);
    if (publication) {
      if (!publication.pr_number) return { satisfied: false };
      const pr = await getGitHubPullRequest({
        repositoryId: depItem.repository_id,
        prNumber: publication.pr_number
      });
      return pr.merged ? { satisfied: true, publication: { ...publication, pr } } : { satisfied: false };
    }
  }
  return { satisfied: depItem.status === 'done' };
}

async function resolveDependentBase(item, publications) {
  if (publications.length === 0) return item.base_commit;
  const branches = new Set(publications.map(publication => publication.base_branch));
  if (branches.size !== 1 || branches.has(null)) {
    throw new PlanningError('Merged dependencies must share one base branch', 'DEPENDENCY_BASE_MISMATCH', 409);
  }

  const [branch] = branches;
  const repositoryId = item.repository_id;
  const current = await getGitHubRef({ repositoryId, branch });
  if (!current?.sha) {
    throw new PlanningError('Dependency base branch was not found on GitHub', 'DEPENDENCY_BASE_MISSING', 409);
  }
  for (const publication of publications) {
    const { pr } = publication;
    if (pr.base?.ref !== branch || !pr.mergeCommitSha
        || !(await isGitHubCommitAncestor({ repositoryId, ancestor: pr.mergeCommitSha, descendant: current.sha }))) {
      throw new PlanningError(
        `The current ${branch} branch does not contain dependency PR #${publication.pr_number}`,
        'DEPENDENCY_MERGE_NOT_IN_BASE',
        409
      );
    }
  }
  return current.sha;
}

export async function startRunFromItem(itemId, {
  runnerSelection = null,
  actor = 'operator'
} = {}) {
  const item = await getPlanningItem(itemId);
  if (!item) throw new PlanningError(`Planning item #${itemId} not found`, 'ITEM_NOT_FOUND', 404);
  assertRepositoryAuthorized(item.repository_id);

  const dependencies = await listPlanningDependencies(item.id);
  const blocking = [];
  const mergedPublications = [];
  for (const dep of dependencies) {
    const depItem = await getPlanningItem(dep.depends_on_item_id);
    const dependency = await resolveDependency(depItem);
    if (!dependency.satisfied) {
      blocking.push({
        itemId: dep.depends_on_item_id,
        title: depItem?.title || null,
        status: depItem?.status || 'missing'
      });
    } else if (dependency.publication) {
      mergedPublications.push(dependency.publication);
    }
  }
  if (blocking.length > 0) {
    throw new PlanningError(
      `Dependencies must be merged/done before starting this item: ${blocking.map(dep => `#${dep.itemId} (${dep.status})`).join(', ')}`,
      'DEPENDENCIES_INCOMPLETE',
      409,
      { blocking }
    );
  }

  const criteria = item.acceptance_criteria || [];
  if (!Array.isArray(criteria) || criteria.length === 0) {
    throw new PlanningError('Add acceptance criteria before starting a run', 'ACCEPTANCE_CRITERIA_REQUIRED', 422);
  }
  if (!item.approved_scope || !item.check_profile || !item.base_commit) {
    throw new PlanningError('approvedScope, checkProfile and baseCommit are required to start a run', 'ITEM_RUN_FIELDS_REQUIRED', 422);
  }

  const baseCommit = await resolveDependentBase(item, mergedPublications);
  const taskInput = {
    contractVersion: 1,
    repositoryId: item.repository_id,
    taskReference: item.task_reference || `planning-item-${item.id}`,
    issueReference: item.issue_mode === 'internal' ? null : item.issue_reference,
    acceptanceCriteria: criteria,
    approvedScope: item.approved_scope,
    checkProfile: item.check_profile,
    baseCommit
  };
  if (item.issue_snapshot) taskInput.issueSnapshot = item.issue_snapshot;
  if (item.instructions) taskInput.instructions = item.instructions;
  const task = assertTaskContract(taskInput);

  let attempt = 1;
  let parentRunId = null;
  if (item.current_run_id) {
    const previous = await getRunById(item.current_run_id);
    if (previous) {
      attempt = Number(previous.attempt) + 1;
      parentRunId = previous.id;
    }
  }

  const run = await launchRun({
    task,
    runnerSelection,
    attempt,
    parentRunId
  });
  const updated = await updatePlanningItem(item.id, {
    status: 'in_progress',
    base_commit: baseCommit,
    current_run_id: run.id,
    updated_at: new Date()
  });
  return {
    item: await itemWithDependencies(updated),
    run,
    task,
    actor
  };
}
