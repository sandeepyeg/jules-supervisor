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
  return presentRunnerSettings({
    repositoryId,
    enabledRunners: config?.enabledRunners || [],
    defaultRunner: config?.defaultRunner || null,
    updatedAt: config?.updatedAt || null
  });
}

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
    const settings = await loadSettings(req.params.repositoryId);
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
    assertRepositoryAuthorized(req.params.repositoryId);
    await setRunnerConfig(req.params.repositoryId, req.body || {});
    const settings = await loadSettings(req.params.repositoryId);
    res.json({ settings });
  } catch (error) {
    sendError(res, error);
  }
});

export default router;
