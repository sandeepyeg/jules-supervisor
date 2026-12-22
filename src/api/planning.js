import express from 'express';
import { portalAuth } from './auth.js';
import {
  getConfiguredRepositoryIds,
  assertRepositoryAuthorized
} from '../agent/repositoryAccess.js';
import {
  getPlanningBoard,
  createEpic,
  editEpic,
  createItem,
  editItem,
  addDependency,
  removeDependency,
  startRunFromItem
} from '../agent/planning.js';
import { presentRun } from '../agent/runPresenter.js';

const router = express.Router();
router.use(portalAuth);

function sendError(res, error) {
  const status = error.statusCode || 500;
  if (status >= 500) console.error('Planning API error:', error);
  const payload = {
    error: error.message || 'Internal Server Error',
    code: error.code || 'INTERNAL_ERROR'
  };
  if (error.details) payload.details = error.details;
  if (error.errors) payload.errors = error.errors;
  res.status(status).json(payload);
}

function parseId(value) {
  const id = Number.parseInt(value, 10);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function resolveRepository(req) {
  const requested = req.query.repositoryId || req.body?.repositoryId || req.headers['x-repository-id'];
  if (requested) {
    assertRepositoryAuthorized(String(requested));
    return String(requested);
  }
  const configured = getConfiguredRepositoryIds();
  if (configured.length === 1) return configured[0];
  const error = new Error('repositoryId is required');
  error.statusCode = 400;
  error.code = 'REPOSITORY_REQUIRED';
  throw error;
}

router.get('/board', async (req, res) => {
  try {
    const repositoryId = resolveRepository(req);
    res.json(await getPlanningBoard({ repositoryId }));
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/epics', async (req, res) => {
  try {
    const epic = await createEpic({
      repositoryId: resolveRepository(req),
      title: req.body?.title,
      description: req.body?.description,
      status: req.body?.status || 'open'
    });
    res.status(201).json({ epic });
  } catch (error) {
    sendError(res, error);
  }
});

router.patch('/epics/:id', async (req, res) => {
  try {
    const epicId = parseId(req.params.id);
    if (!epicId) return res.status(400).json({ error: 'Invalid epic id', code: 'INVALID_EPIC_ID' });
    const epic = await editEpic(epicId, req.body || {});
    res.json({ epic });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/epics/:id/items', async (req, res) => {
  try {
    const epicId = parseId(req.params.id);
    if (!epicId) return res.status(400).json({ error: 'Invalid epic id', code: 'INVALID_EPIC_ID' });
    const item = await createItem({ epicId, ...(req.body || {}) });
    res.status(201).json({ item });
  } catch (error) {
    sendError(res, error);
  }
});

router.patch('/items/:id', async (req, res) => {
  try {
    const itemId = parseId(req.params.id);
    if (!itemId) return res.status(400).json({ error: 'Invalid item id', code: 'INVALID_ITEM_ID' });
    const item = await editItem(itemId, req.body || {});
    res.json({ item });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/items/:id/dependencies', async (req, res) => {
  try {
    const itemId = parseId(req.params.id);
    const dependsOnItemId = parseId(req.body?.dependsOnItemId);
    if (!itemId || !dependsOnItemId) {
      return res.status(400).json({ error: 'Valid item and dependsOnItemId are required', code: 'INVALID_DEPENDENCY' });
    }
    const item = await addDependency(itemId, dependsOnItemId);
    res.status(201).json({ item });
  } catch (error) {
    sendError(res, error);
  }
});

router.delete('/items/:id/dependencies/:dependsOnItemId', async (req, res) => {
  try {
    const itemId = parseId(req.params.id);
    const dependsOnItemId = parseId(req.params.dependsOnItemId);
    if (!itemId || !dependsOnItemId) {
      return res.status(400).json({ error: 'Valid item and dependency ids are required', code: 'INVALID_DEPENDENCY' });
    }
    const item = await removeDependency(itemId, dependsOnItemId);
    res.json({ item });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/items/:id/start-run', async (req, res) => {
  try {
    const itemId = parseId(req.params.id);
    if (!itemId) return res.status(400).json({ error: 'Invalid item id', code: 'INVALID_ITEM_ID' });
    const result = await startRunFromItem(itemId, {
      runnerSelection: req.body?.runnerSelection ?? null,
      actor: req.body?.actor || 'portal-operator'
    });
    res.status(201).json({
      item: result.item,
      run: presentRun(result.run)
    });
  } catch (error) {
    sendError(res, error);
  }
});

export default router;
