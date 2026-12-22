import express from 'express';
import { portalAuth } from './auth.js';
import {
  launchRun,
  launchFollowUpAttempt,
  cancelRun,
  reconcileRun
} from '../agent/runEngine.js';
import {
  getRunById,
  listRunsByRepository,
  countRunsByRepository,
  getRunEvents,
  countRunEvents,
  getCheckResults
} from '../agent/runRepository.js';
import {
  getConfiguredRepositoryIds,
  assertRepositoryAuthorized,
  isRepositoryAuthorized,
  RepositoryAccessError
} from '../agent/repositoryAccess.js';
import {
  presentRun,
  presentRunSummary,
  presentEvent
} from '../agent/runPresenter.js';
import { ALL_RUN_STATES } from '../agent/runStates.js';
import {
  approveRunReview,
  assertPublicationAllowed,
  getRunReviewState
} from '../agent/reviewGate.js';
import {
  buildRunDiffManifest,
  getRunFullPatch
} from '../agent/runDiff.js';
import {
  verifyRunCandidate
} from '../agent/verification.js';
import {
  publishRunToDraftPR,
  latestPublicationForRun,
  presentPublication,
  syncPublicationStatus
} from '../agent/publication.js';
import { getCheckResults as loadCheckResults } from '../agent/runRepository.js';
import { launchFallbackAttempt } from '../agent/routingFallback.js';

const router = express.Router();
router.use(portalAuth);

function sendError(res, error) {
  const status = error.statusCode || 500;
  if (status >= 500) {
    console.error('Agent runs API error:', error);
  }
  const payload = {
    error: error.message || 'Internal Server Error',
    code: error.code || 'INTERNAL_ERROR'
  };
  if (error.details) payload.details = error.details;
  if (error.errors) payload.errors = error.errors;
  return res.status(status).json(payload);
}

function parsePositiveInt(value, fallback = null) {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function parseNonNegativeInt(value, fallback = 0) {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

function resolveRequestedRepository(req, { required = false } = {}) {
  const configured = getConfiguredRepositoryIds();
  const requested = req.query.repositoryId || req.headers['x-repository-id'] || null;
  if (requested) {
    assertRepositoryAuthorized(String(requested));
    return String(requested);
  }
  if (required) {
    if (configured.length === 1) return configured[0];
    throw new RepositoryAccessError(
      'repositoryId query parameter is required',
      'REPOSITORY_REQUIRED',
      400
    );
  }
  return configured.length === 1 ? configured[0] : null;
}

async function loadAuthorizedRun(req, res) {
  const runId = parsePositiveInt(req.params.id);
  if (!runId) {
    res.status(400).json({ error: 'Invalid run id', code: 'INVALID_RUN_ID' });
    return null;
  }
  const requestedRepo = req.query.repositoryId || req.headers['x-repository-id'] || null;
  if (requestedRepo) {
    assertRepositoryAuthorized(String(requestedRepo));
  }
  const run = await getRunById(runId);
  if (!run) {
    res.status(404).json({ error: `Run #${runId} not found`, code: 'RUN_NOT_FOUND' });
    return null;
  }
  if (!isRepositoryAuthorized(run.repository_id)) {
    res.status(404).json({ error: `Run #${runId} not found`, code: 'RUN_NOT_FOUND' });
    return null;
  }
  if (requestedRepo && String(requestedRepo) !== run.repository_id) {
    res.status(404).json({ error: `Run #${runId} not found`, code: 'RUN_NOT_FOUND' });
    return null;
  }
  return run;
}

/**
 * POST /api/runs
 * Validates task contract, resolves runner (explicit or repo default), persists
 * selection, and queues the run.
 */
router.post('/', async (req, res) => {
  try {
    const { task, runnerSelection, attempt, parentRunId, launchKey } = req.body || {};
    const run = await launchRun({
      task,
      runnerSelection: runnerSelection ?? null,
      attempt: attempt ?? 1,
      parentRunId: parentRunId ?? null,
      launchKey: launchKey ?? null
    });
    res.status(201).json({ run: presentRun(run) });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * GET /api/runs?repositoryId=&status=&limit=&offset=
 */
router.get('/', async (req, res) => {
  try {
    const repositoryId = resolveRequestedRepository(req, { required: true });
    const limit = Math.max(1, Math.min(parsePositiveInt(req.query.limit, 50) || 50, 200));
    const offset = parseNonNegativeInt(req.query.offset, 0);
    let status = req.query.status || null;
    if (status && !ALL_RUN_STATES.includes(status)) {
      return res.status(400).json({ error: 'Unknown status filter', code: 'INVALID_STATUS_FILTER' });
    }
    if (!status) status = null;

    const runs = await listRunsByRepository(repositoryId, { limit, offset, status });
    const total = await countRunsByRepository(repositoryId, status);
    res.json({
      repositoryId,
      runs: runs.map(presentRun),
      pagination: {
        limit,
        offset,
        total,
        nextOffset: offset + runs.length < total ? offset + runs.length : null
      }
    });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * GET /api/runs/:id
 */
router.get('/:id', async (req, res) => {
  try {
    const run = await loadAuthorizedRun(req, res);
    if (!run) return;
    const checks = await getCheckResults(run.id);
    const review = await getRunReviewState(run.id, { env: process.env });
    res.json({ run: presentRunSummary(run, { checks }), review });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * GET /api/runs/:id/review
 * Authenticated authoritative review gate + active approval/publication state.
 */
router.get('/:id/review', async (req, res) => {
  try {
    const run = await loadAuthorizedRun(req, res);
    if (!run) return;
    const review = await getRunReviewState(run.id, { env: process.env });
    res.json({ review });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * GET /api/runs/:id/diff?repositoryId=...
 * Per-file candidate diff manifest with bounded previews. Never returns private
 * candidate content on unauthenticated or mismatched-repository requests.
 */
router.get('/:id/diff', async (req, res) => {
  try {
    const run = await loadAuthorizedRun(req, res);
    if (!run) return;
    const manifest = buildRunDiffManifest(run, { env: process.env });
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    res.json(manifest);
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * GET /api/runs/:id/diff/full?repositoryId=...&download=true
 * Complete stored candidate patch as safe text/plain; optional attachment for
 * downloads. Exact repository/run authorization and configured size limits apply.
 */
router.get('/:id/diff/full', async (req, res) => {
  try {
    const run = await loadAuthorizedRun(req, res);
    if (!run) return;
    const full = getRunFullPatch(run, { env: process.env });
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    res.type('text/plain; charset=utf-8');
    const disposition = req.query.download === 'true' ? 'attachment' : 'inline';
    res.set('Content-Disposition', `${disposition}; filename="${full.filename}"`);
    res.send(full.patchText);
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * GET /api/runs/:id/events?limit=&offset=
 * Ordered, paginated run event history.
 */
router.get('/:id/events', async (req, res) => {
  try {
    const run = await loadAuthorizedRun(req, res);
    if (!run) return;
    const limit = Math.max(1, Math.min(parsePositiveInt(req.query.limit, 100) || 100, 500));
    const offset = parseNonNegativeInt(req.query.offset, 0);
    const events = await getRunEvents(run.id, { limit, offset });
    const total = await countRunEvents(run.id);
    res.json({
      runId: run.id,
      events: events.map(presentEvent),
      pagination: {
        limit,
        offset,
        total,
        nextOffset: offset + events.length < total ? offset + events.length : null
      }
    });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * POST /api/runs/:id/follow-up
 * Records a human answer and queues a new attempt with retained context.
 */
router.post('/:id/follow-up', async (req, res) => {
  try {
    const run = await loadAuthorizedRun(req, res);
    if (!run) return;
    const followUp = await launchFollowUpAttempt({
      parentRunId: run.id,
      humanResponse: req.body?.humanResponse,
      actor: typeof req.body?.actor === 'string' && req.body.actor.trim()
        ? req.body.actor.trim()
        : 'portal-operator',
      runnerSelection: req.body?.runnerSelection ?? null,
      launchKey: req.body?.launchKey ?? null
    });
    res.status(201).json({ run: presentRun(followUp) });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * POST /api/runs/:id/verify
 * Runs independent configured checks in a fresh verification workspace using
 * server-configured repository source/workspace paths.
 */
router.post('/:id/verify', async (req, res) => {
  try {
    const run = await loadAuthorizedRun(req, res);
    if (!run) return;
    const result = await verifyRunCandidate({
      runId: run.id,
      sourceRepoPath: process.env.AGENT_REPOSITORY_SOURCE_DIR || null,
      workspaceRoot: process.env.AGENT_WORKSPACE_ROOT || null,
      env: process.env
    });
    const checks = await loadCheckResults(run.id);
    res.json({
      run: presentRunSummary(result.run, { checks }),
      gate: result.gate
    });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * POST /api/runs/:id/approve
 * Explicit human review approval; blocked by stale/failing/missing checks.
 */
router.post('/:id/approve', async (req, res) => {
  try {
    const run = await loadAuthorizedRun(req, res);
    if (!run) return;
    const result = await approveRunReview(run.id, {
      actor: req.body?.actor,
      env: process.env
    });
    res.json({
      run: presentRun(result.run),
      gate: result.gate,
      approval: {
        id: result.approval.id,
        actor: result.approval.actor,
        candidateRevision: result.approval.candidate_revision,
        candidatePatchDigest: result.approval.candidate_patch_digest,
        approvedAt: result.approval.approved_at
      }
    });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * POST /api/runs/:id/publish
 * Explicit operator action: publish the verified, approved candidate as a draft
 * PR against a configured allowed base. Never merges.
 */
router.post('/:id/publish', async (req, res) => {
  try {
    const run = await loadAuthorizedRun(req, res);
    if (!run) return;
    const result = await publishRunToDraftPR({
      runId: run.id,
      actor: req.body?.actor,
      headBranch: req.body?.headBranch,
      baseBranch: req.body?.baseBranch,
      title: req.body?.title,
      body: req.body?.body,
      env: process.env
    });
    res.status(201).json({
      publication: presentPublication(result.publication),
      reconciled: result.reconciled,
      gate: result.gate
    });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * GET /api/runs/:id/publication?refresh=true
 * Returns publication/merge state separately from the run result.
 */
router.get('/:id/publication', async (req, res) => {
  try {
    const run = await loadAuthorizedRun(req, res);
    if (!run) return;
    let publication = await latestPublicationForRun(run.id);
    if (!publication) {
      return res.json({ publication: null });
    }
    if (req.query.refresh === 'true' && publication.pr_number) {
      publication = await syncPublicationStatus({
        publicationId: publication.id,
        env: process.env
      });
    }
    res.json({ publication: presentPublication(publication) });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * POST /api/runs/:id/fallback
 * Controlled fallback to another runner as a distinct recorded attempt, only
 * after the prior attempt stopped/reconciled and policy permits it.
 */
router.post('/:id/fallback', async (req, res) => {
  try {
    const run = await loadAuthorizedRun(req, res);
    if (!run) return;
    const nextRun = await launchFallbackAttempt({
      runId: run.id,
      actor: req.body?.actor,
      nextRunnerId: req.body?.nextRunnerId,
      approved: req.body?.approved === true,
      env: process.env
    });
    res.status(201).json({ run: presentRun(nextRun) });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * POST /api/runs/:id/cancel
 */
router.post('/:id/cancel', async (req, res) => {
  try {
    const run = await loadAuthorizedRun(req, res);
    if (!run) return;
    const result = await cancelRun(run.id, {
      reason: typeof req.body?.reason === 'string' && req.body.reason.trim()
        ? req.body.reason.trim()
        : 'cancelled_by_operator',
      actor: 'portal-operator'
    });
    res.json({
      run: presentRun(result.run),
      alreadyCancelled: result.alreadyCancelled,
      cancellationRequested: result.cancellationRequested
    });
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * POST /api/runs/:id/reconcile
 * Explicit operator reconciliation for interrupted runs.
 */
router.post('/:id/reconcile', async (req, res) => {
  try {
    const run = await loadAuthorizedRun(req, res);
    if (!run) return;
    const updated = await reconcileRun(run.id, {
      actor: typeof req.body?.actor === 'string' && req.body.actor.trim()
        ? req.body.actor.trim()
        : 'portal-operator',
      action: req.body?.action || 'retry',
      note: typeof req.body?.note === 'string' ? req.body.note : ''
    });
    res.json({ run: presentRun(updated) });
  } catch (error) {
    sendError(res, error);
  }
});

export default router;
