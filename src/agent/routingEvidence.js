import {
  listRunsByRepository,
  getCheckResults
} from './runRepository.js';
import { assertRepositoryAuthorized } from './repositoryAccess.js';

function average(values) {
  if (values.length === 0) return null;
  return Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
}

/**
 * Collects comparable evidence per runner. Missing data stays explicitly
 * unknown; a single successful run is never treated as proof a runner is best.
 */
export async function collectRoutingEvidence({ repositoryId, env = process.env } = {}) {
  assertRepositoryAuthorized(repositoryId);
  const runs = [];
  let offset = 0;
  while (true) {
    const page = await listRunsByRepository(repositoryId, { limit: 200, offset });
    runs.push(...page);
    if (page.length < 200 || runs.length >= 2000) break;
    offset += page.length;
  }

  const byRunner = new Map();
  for (const run of runs) {
    if (!byRunner.has(run.runner_id)) {
      byRunner.set(run.runner_id, {
        runnerId: run.runner_id,
        versions: new Set(),
        totalRuns: 0,
        reviewReadyRuns: 0,
        blockedRuns: 0,
        failedRuns: 0,
        cancelledRuns: 0,
        elapsedSamplesMs: [],
        elapsedUnknownCount: 0,
        costKnownSum: 0,
        costKnownCount: 0,
        costUnknownCount: 0,
        reworkAttempts: 0,
        checkSamples: 0,
        checkPassed: 0,
        checkFailed: 0,
        checkUnknown: 0,
        checkResults: []
      });
    }
    const bucket = byRunner.get(run.runner_id);
    bucket.totalRuns += 1;
    if (run.runner_version) bucket.versions.add(run.runner_version);
    if (run.status === 'review_ready' || run.status === 'blocked') {
      if (run.status === 'review_ready') bucket.reviewReadyRuns += 1;
      if (run.status === 'blocked') bucket.blockedRuns += 1;
    }
    if (run.status === 'failed') bucket.failedRuns += 1;
    if (run.status === 'cancelled') bucket.cancelledRuns += 1;

    const started = run.started_at ? new Date(run.started_at).getTime() : NaN;
    const endedSource = run.completed_at || run.verifying_at || run.updated_at;
    const ended = endedSource ? new Date(endedSource).getTime() : NaN;
    if (Number.isFinite(started) && Number.isFinite(ended) && ended >= started) {
      bucket.elapsedSamplesMs.push(ended - started);
    } else {
      bucket.elapsedUnknownCount += 1;
    }

    if (Number.isFinite(Number(run.cost_usd)) && run.cost_usd !== null && run.cost_usd !== undefined) {
      bucket.costKnownSum += Number(run.cost_usd);
      bucket.costKnownCount += 1;
    } else {
      bucket.costUnknownCount += 1;
    }

    if (Number(run.attempt) > 1 || run.parent_run_id) bucket.reworkAttempts += 1;

    const checks = await getCheckResults(run.id);
    const latestByKey = new Map();
    for (const check of checks) {
      const existing = latestByKey.get(check.check_key);
      if (!existing || Number(check.id) > Number(existing.id)) latestByKey.set(check.check_key, check);
    }
    for (const check of latestByKey.values()) {
      if (!check.required) continue;
      if (check.status === 'passed' || check.status === 'failed' || check.status === 'error') {
        bucket.checkSamples += 1;
        if (check.status === 'passed') bucket.checkPassed += 1;
        else bucket.checkFailed += 1;
        bucket.checkResults.push({
          runId: run.id,
          checkKey: check.check_key,
          status: check.status
        });
      } else {
        bucket.checkUnknown += 1;
      }
    }
  }

  const runners = [...byRunner.values()].map(bucket => {
    const totalChecks = bucket.checkSamples;
    return {
      runnerId: bucket.runnerId,
      versions: [...bucket.versions].sort(),
      totalRuns: bucket.totalRuns,
      outcomes: {
        reviewReady: bucket.reviewReadyRuns,
        blocked: bucket.blockedRuns,
        failed: bucket.failedRuns,
        cancelled: bucket.cancelledRuns
      },
      elapsedTimeMs: {
        average: average(bucket.elapsedSamplesMs),
        samples: bucket.elapsedSamplesMs.length,
        unknown: bucket.elapsedUnknownCount
      },
      requiredChecks: {
        passed: bucket.checkPassed,
        failed: bucket.checkFailed,
        unknown: bucket.checkUnknown,
        passRate: totalChecks > 0 ? Number((bucket.checkPassed / totalChecks).toFixed(4)) : null,
        results: bucket.checkResults
      },
      reviewRework: {
        attempts: bucket.reworkAttempts,
        rate: bucket.totalRuns > 0 ? Number((bucket.reworkAttempts / bucket.totalRuns).toFixed(4)) : null
      },
      costUsd: {
        knownTotal: Number(bucket.costKnownSum.toFixed(6)),
        knownRuns: bucket.costKnownCount,
        unknownRuns: bucket.costUnknownCount,
        status: bucket.costUnknownCount === 0 ? 'known' : (bucket.costKnownCount === 0 ? 'unknown' : 'partial')
      }
    };
  });

  return {
    repositoryId,
    generatedAt: new Date().toISOString(),
    totalRuns: runs.length,
    caution: 'Evidence is observational and may be based on non-representative tasks; use human review and representative tasks before claiming one runner is best.',
    unknownFields: {
      elapsedTime: runners.reduce((sum, runner) => sum + runner.elapsedTimeMs.unknown, 0) > 0,
      cost: runners.reduce((sum, runner) => sum + runner.costUsd.unknownRuns, 0) > 0,
      checks: runners.reduce((sum, runner) => sum + runner.requiredChecks.unknown, 0) > 0
    },
    runners
  };
}
