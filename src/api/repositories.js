import express from 'express';
import { portalAuth } from './auth.js';
import {
  getConfiguredRepositoryIds,
  assertRepositoryAuthorized
} from '../agent/repositoryAccess.js';
import {
  getRunnerConfig,
  setRunnerConfig,
  presentRunnerSettings
} from '../agent/runnerConfig.js';
import {
  getPublicationPolicy,
  setPublicationPolicy,
  presentPublicationPolicy
} from '../agent/publicationPolicy.js';
import {
  previewNewGitHubIssue,
  createGitHubIssueFromPreview,
  importGitHubIssueTask
} from '../agent/issueImport.js';
import {
  validateGitHubRepository,
  getGitHubConfig,
  getGitHubIssue
} from '../agent/githubClient.js';
import { extractAcceptanceCriteria } from '../agent/issueImport.js';
import {
  inspectExternalPullRequest
} from '../agent/publication.js';
import {
  getRoutingPolicy,
  setRoutingPolicy,
  presentRoutingPolicy,
  recommendRunner
} from '../agent/routingPolicy.js';
import {
  collectRoutingEvidence
} from '../agent/routingEvidence.js';
import {
  validateTaskContract
} from '../agent/taskContract.js';
import {
  listRepositoryMemory,
  recordRepositoryMemory,
  deleteRepositoryMemory
} from '../agent/repositoryMemory.js';
import { buildRepositorySourceOptions } from '../agent/sourceOptions.js';
import {
  buildRepositoryDefaults
} from '../agent/repositoryDefaults.js';

const router = express.Router();
router.use(portalAuth);

function sendError(res, error) {
  const status = error.statusCode || 500;
  if (status >= 500) {
    console.error('Repositories API error:', error);
  }
  const payload = {
    error: error.message || 'Internal Server Error',
    code: error.code || 'INTERNAL_ERROR'
  };
  if (error.details) payload.details = error.details;
  return res.status(status).json(payload);
}

async function loadSettings(repositoryId) {
  assertRepositoryAuthorized(repositoryId);
  const config = await getRunnerConfig(repositoryId);
  const settings = presentRunnerSettings({
    repositoryId,
    enabledRunners: config?.enabledRunners || [],
    defaultRunner: config?.defaultRunner || null,
    updatedAt: config?.updatedAt || null
  });
  const publicationPolicy = presentPublicationPolicy(
    repositoryId,
    await getPublicationPolicy(repositoryId)
  );
  const routingPolicy = presentRoutingPolicy(
    repositoryId,
    await getRoutingPolicy(repositoryId)
  );
  let githubConfigured = false;
  try {
    const gh = getGitHubConfig(process.env);
    githubConfigured = `${gh.owner}/${gh.repo}`.toLowerCase() === repositoryId.toLowerCase();
  } catch {
    githubConfigured = false;
  }
  return { ...settings, publicationPolicy, routingPolicy, githubConfigured };
}

function repositoryIdFromParam(req) {
  return decodeURIComponent(req.params.repositoryId);
}

/**
 * GET /api/repositories/:repositoryId/defaults
 * Trusted server-side defaults and blockers for the compact task composer.
 */
router.get('/:repositoryId/defaults', async (req, res) => {
  try {
    const repositoryId = repositoryIdFromParam(req);
    assertRepositoryAuthorized(repositoryId);
    const defaults = await buildRepositoryDefaults({ repositoryId, env: process.env });
    res.json({ defaults });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * GET /api/repositories/:repositoryId/source-options
 * Trusted local mirror suggestions for planning form dropdowns.
 */
router.get('/:repositoryId/source-options', async (req, res) => {
  try {
    const repositoryId = repositoryIdFromParam(req);
    assertRepositoryAuthorized(repositoryId);
    const options = await buildRepositorySourceOptions({ repositoryId, env: process.env });
    res.json({ options });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * GET/POST /api/repositories/:repositoryId/memory
 * DELETE /api/repositories/:repositoryId/memory/:id
 * Inspectable/editable advisory repository memory used in future prompts.
 */
router.get('/:repositoryId/memory', async (req, res) => {
  try {
    const repositoryId = repositoryIdFromParam(req);
    assertRepositoryAuthorized(repositoryId);
    const entries = await listRepositoryMemory(repositoryId);
    res.json({ entries });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/:repositoryId/memory', async (req, res) => {
  try {
    const repositoryId = repositoryIdFromParam(req);
    assertRepositoryAuthorized(repositoryId);
    const kind = req.body?.kind === 'pitfall' ? 'pitfall' : 'convention';
    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    if (!content) {
      return res.status(400).json({ error: 'Memory content is required', code: 'INVALID_MEMORY_CONTENT' });
    }
    if (content.length > 1000) {
      return res.status(400).json({ error: 'Memory content must be 1000 characters or fewer', code: 'INVALID_MEMORY_CONTENT' });
    }
    const entry = await recordRepositoryMemory({
      repositoryId,
      kind,
      content,
      sourceRunId: null,
      sourceTaskRef: null
    });
    res.status(201).json({ entry });
  } catch (error) {
    sendError(res, error);
  }
});

router.delete('/:repositoryId/memory/:id', async (req, res) => {
  try {
    const repositoryId = repositoryIdFromParam(req);
    assertRepositoryAuthorized(repositoryId);
    const deleted = await deleteRepositoryMemory(repositoryId, req.params.id);
    if (!deleted) {
      return res.status(404).json({ error: 'Memory entry not found', code: 'MEMORY_NOT_FOUND' });
    }
    res.json({ ok: true });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * GET/PUT /api/repositories/:repositoryId/routing-settings
 * Smart-routing policy is opt-in and off by default; manual choice remains authoritative.
 */
router.get('/:repositoryId/routing-settings', async (req, res) => {
  try {
    const repositoryId = repositoryIdFromParam(req);
    assertRepositoryAuthorized(repositoryId);
    const policy = await getRoutingPolicy(repositoryId);
    res.json({ settings: presentRoutingPolicy(repositoryId, policy) });
  } catch (error) {
    sendError(res, error);
  }
});

router.put('/:repositoryId/routing-settings', async (req, res) => {
  try {
    const repositoryId = repositoryIdFromParam(req);
    assertRepositoryAuthorized(repositoryId);
    const policy = await setRoutingPolicy(repositoryId, req.body || {});
    res.json({ settings: presentRoutingPolicy(repositoryId, policy) });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * POST /api/repositories/:repositoryId/routing-recommendation
 * Proposes a runner + reason; does not launch or persist a run.
 */
router.post('/:repositoryId/routing-recommendation', async (req, res) => {
  try {
    const repositoryId = repositoryIdFromParam(req);
    assertRepositoryAuthorized(repositoryId);
    const validation = validateTaskContract(req.body?.task);
    if (!validation.ok) {
      return res.status(400).json({
        error: `Invalid task contract: ${validation.errors.join('; ')}`,
        code: 'INVALID_TASK_CONTRACT',
        errors: validation.errors
      });
    }
    const result = await recommendRunner({
      repositoryId,
      task: validation.contract,
      env: process.env
    });
    res.json(result);
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * GET /api/repositories/:repositoryId/routing-evidence
 * Comparable per-runner evidence with unknowns explicit; no claim of best runner.
 */
router.get('/:repositoryId/routing-evidence', async (req, res) => {
  try {
    const repositoryId = repositoryIdFromParam(req);
    assertRepositoryAuthorized(repositoryId);
    const evidence = await collectRoutingEvidence({ repositoryId, env: process.env });
    res.json({ evidence });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * POST /api/repositories/:repositoryId/verify-github
 * Server-side identity and permission validation for the single configured repo.
 */
router.post('/:repositoryId/verify-github', async (req, res) => {
  try {
    const repositoryId = repositoryIdFromParam(req);
    const repository = await validateGitHubRepository({ repositoryId, env: process.env });
    res.json({ repository });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * GET/PUT /api/repositories/:repositoryId/publication-settings
 */
router.get('/:repositoryId/publication-settings', async (req, res) => {
  try {
    const repositoryId = repositoryIdFromParam(req);
    assertRepositoryAuthorized(repositoryId);
    const policy = await getPublicationPolicy(repositoryId);
    res.json({ settings: presentPublicationPolicy(repositoryId, policy) });
  } catch (error) {
    sendError(res, error);
  }
});

router.put('/:repositoryId/publication-settings', async (req, res) => {
  try {
    const repositoryId = repositoryIdFromParam(req);
    assertRepositoryAuthorized(repositoryId);
    const policy = await setPublicationPolicy(repositoryId, req.body || {});
    res.json({ settings: presentPublicationPolicy(repositoryId, policy) });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * POST /api/repositories/:repositoryId/issues/preview
 * Builds a preview without calling GitHub or creating anything.
 */
router.post('/:repositoryId/issues/preview', async (req, res) => {
  try {
    const repositoryId = repositoryIdFromParam(req);
    assertRepositoryAuthorized(repositoryId);
    const result = previewNewGitHubIssue({
      title: req.body?.title,
      description: req.body?.description || '',
      acceptanceCriteria: req.body?.acceptanceCriteria,
      labels: req.body?.labels || []
    });
    res.json(result);
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * POST /api/repositories/:repositoryId/issues
 * Publishes a new issue only after explicit preview and confirm: true.
 */
router.post('/:repositoryId/issues', async (req, res) => {
  try {
    const repositoryId = repositoryIdFromParam(req);
    assertRepositoryAuthorized(repositoryId);
    const result = await createGitHubIssueFromPreview({
      repositoryId,
      title: req.body?.title,
      description: req.body?.description || '',
      acceptanceCriteria: req.body?.acceptanceCriteria,
      labels: req.body?.labels || [],
      confirm: req.body?.confirm === true,
      env: process.env
    });
    res.status(201).json(result);
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * POST /api/repositories/:repositoryId/issues/snapshot
 * Fetches issue snapshot + extracted criteria for planning items without queueing.
 */
router.post('/:repositoryId/issues/snapshot', async (req, res) => {
  try {
    const repositoryId = repositoryIdFromParam(req);
    assertRepositoryAuthorized(repositoryId);
    await validateGitHubRepository({ repositoryId, env: process.env });
    const issue = await getGitHubIssue({
      repositoryId,
      issueNumber: req.body?.issueNumber,
      env: process.env
    });
    res.json({
      issue,
      acceptanceCriteria: extractAcceptanceCriteria(issue.body)
    });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * POST /api/repositories/:repositoryId/issues/import
 * Fetches an existing issue and returns a validated task draft. Does not queue.
 */
router.post('/:repositoryId/issues/import', async (req, res) => {
  try {
    const repositoryId = repositoryIdFromParam(req);
    assertRepositoryAuthorized(repositoryId);
    const result = await importGitHubIssueTask({
      repositoryId,
      issueNumber: req.body?.issueNumber,
      acceptanceCriteria: req.body?.acceptanceCriteria,
      taskReference: req.body?.taskReference,
      baseCommit: req.body?.baseCommit,
      approvedScope: req.body?.approvedScope,
      checkProfile: req.body?.checkProfile,
      instructions: req.body?.instructions,
      env: process.env
    });
    res.json(result);
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * GET /api/repositories/:repositoryId/pulls/:number
 * External PR inspection with head SHA and existing checks (unknown if absent).
 */
router.get('/:repositoryId/pulls/:number', async (req, res) => {
  try {
    const repositoryId = repositoryIdFromParam(req);
    assertRepositoryAuthorized(repositoryId);
    const result = await inspectExternalPullRequest({
      repositoryId,
      prNumber: req.params.number,
      env: process.env
    });
    res.json({ pullRequest: result });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * GET /api/repositories
 * Returns configured repositories with non-secret runner settings and readiness.
 */
router.get('/', async (req, res) => {
  try {
    const repositoryIds = getConfiguredRepositoryIds();
    const repositories = [];
    for (const repositoryId of repositoryIds) {
      repositories.push(await loadSettings(repositoryId));
    }
    res.json({ repositories });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * GET /api/repositories/:repositoryId/runner-settings
 */
router.get('/:repositoryId/runner-settings', async (req, res) => {
  try {
    const settings = await loadSettings(repositoryIdFromParam(req));
    res.json({ settings });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * PUT /api/repositories/:repositoryId/runner-settings
 * Body: { enabledRunners: string[], defaultRunner: string }
 */
router.put('/:repositoryId/runner-settings', async (req, res) => {
  try {
    const repositoryId = repositoryIdFromParam(req);
    assertRepositoryAuthorized(repositoryId);
    await setRunnerConfig(repositoryId, req.body || {});
    const settings = await loadSettings(repositoryId);
    res.json({ settings });
  } catch (error) {
    sendError(res, error);
  }
});

export default router;
