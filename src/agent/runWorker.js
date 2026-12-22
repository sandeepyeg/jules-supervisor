import os from 'os';
import path from 'path';
import {
  claimNextQueuedRun,
  heartbeatRun,
  applyWorkerProgress,
  submitRunnerResult,
  recoverInterruptedRuns
} from './runEngine.js';
import { assertRunnerHandle } from './runnerContract.js';
import { getRunnerAdapter } from './runnerAdapters.js';

function defaultWorkspaceFactory(run) {
  return path.join(os.tmpdir(), 'agent-supervisor-runs', String(run.id));
}

/**
 * Executes queued durable runs with a registered runner adapter.
 * Claims atomically, heartbeats its lease, forwards normalized progress,
 * submits one result, and honors cancellation.
 */
export class RunWorker {
  constructor({
    workerId,
    leaseMs = 30000,
    heartbeatIntervalMs = null,
    workspaceFactory = defaultWorkspaceFactory,
    adapterResolver = getRunnerAdapter,
    verifier = null
  } = {}) {
    if (typeof workerId !== 'string' || workerId.trim() === '') {
      throw new Error('RunWorker requires a workerId');
    }
    this.workerId = workerId.trim();
    this.leaseMs = leaseMs;
    this.heartbeatIntervalMs = heartbeatIntervalMs ?? Math.max(10, Math.floor(leaseMs / 3));
    this.workspaceFactory = workspaceFactory;
    this.adapterResolver = adapterResolver;
    this.verifier = verifier;
    this.activeHandles = new Map();
    this.pollTimer = null;
    this.tickRunning = false;
    this.currentTick = null;
  }

  start({ pollIntervalMs = 2000 } = {}) {
    if (this.pollTimer) return;
    const tick = async () => {
      if (this.tickRunning) return;
      this.tickRunning = true;
      try {
        await this.runUntilIdle({ maxRuns: 10 });
      } catch (error) {
        console.error(`[AgentWorker ${this.workerId}] tick failed:`, error.message);
      } finally {
        this.tickRunning = false;
      }
    };
    this.pollTimer = setInterval(tick, pollIntervalMs);
    this.pollTimer.unref?.();
    this.currentTick = tick();
  }

  async stop() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.currentTick) {
      try {
        await this.currentTick;
      } catch {
        // ignore tick error on stop
      }
      this.currentTick = null;
    }
  }

  async recoverExpiredRuns(now = new Date()) {
    return recoverInterruptedRuns({ now });
  }

  async cancelActive(runId, reason = 'cancelled_by_operator') {
    const active = this.activeHandles.get(runId);
    if (!active) return false;
    await active.requestCancel(reason);
    return true;
  }

  async executeClaimed(run, adapter) {
    if (!adapter) {
      const submitted = await submitRunnerResult(run.id, {
        outcome: 'failed',
        reason: `runner_adapter_missing:${run.runner_id}`,
        summary: `No adapter registered for runner ${run.runner_id}`
      }, { workerId: this.workerId, attempt: run.attempt });
      return { runId: run.id, result: null, submitted };
    }

    if (adapter.id !== run.runner_id || adapter.version !== run.runner_version) {
      const submitted = await submitRunnerResult(run.id, {
        outcome: 'failed',
        reason: 'runner_version_mismatch',
        summary: `Pinned runner ${run.runner_id}@${run.runner_version} does not match adapter ${adapter.id}@${adapter.version}`
      }, { workerId: this.workerId, attempt: run.attempt });
      return { runId: run.id, result: null, submitted };
    }

    const controller = new AbortController();
    let handle = null;
    let cleanupWorkspace = null;
    const cancellation = { requested: false, reason: null };
    let heartbeatError = null;

    const requestCancel = async (reason) => {
      if (cancellation.requested) return;
      cancellation.requested = true;
      cancellation.reason = reason;
      if (!controller.signal.aborted) controller.abort();
      if (handle) {
        try {
          await handle.cancel();
        } catch {
          // adapter cancellation errors still flow through result handling
        }
      }
    };

    const heartbeatTimer = setInterval(async () => {
      try {
        const updated = await heartbeatRun(run.id, this.workerId, {
          leaseMs: this.leaseMs,
          claimToken: run.claim_token
        });
        if (updated.cancel_requested_at && !cancellation.requested) {
          await requestCancel(updated.terminal_reason || 'cancelled_by_operator');
        }
      } catch (error) {
        heartbeatError = error;
        if (!controller.signal.aborted) {
          controller.abort();
        }
        if (handle) {
          try {
            await handle.cancel();
          } catch {
            // ignore cancellation errors after lost claim
          }
        }
      }
    }, this.heartbeatIntervalMs);

    try {
      const workspaceValue = await this.workspaceFactory(run);
      const workspacePath = typeof workspaceValue === 'string' ? workspaceValue : workspaceValue?.path;
      if (!workspacePath) {
        throw new Error('workspaceFactory did not return a workspace path');
      }
      if (workspaceValue && typeof workspaceValue === 'object' && typeof workspaceValue.cleanup === 'function') {
        cleanupWorkspace = workspaceValue.cleanup;
      }
      const context = {
        task: run.task_contract,
        run,
        workspace: workspacePath,
        signal: controller.signal,
        emitProgress: async (event) => {
          const dedupeKey = event && typeof event === 'object' ? event.dedupeKey || null : null;
          const result = await applyWorkerProgress(run.id, event, {
            workerId: this.workerId,
            attempt: run.attempt,
            dedupeKey
          });
          return result;
        }
      };

      handle = assertRunnerHandle(await adapter.start(context));
      this.activeHandles.set(run.id, { handle, controller, requestCancel });

      // A cancellation may have been requested while start() was initializing.
      if (run.cancel_requested_at) {
        await requestCancel(run.terminal_reason || 'cancelled_by_operator');
      }

      let rawResult;
      try {
        rawResult = await handle.result();
      } catch (error) {
        const aborted = controller.signal.aborted || cancellation.requested || heartbeatError;
        rawResult = aborted
          ? { outcome: 'cancelled', reason: cancellation.reason || 'cancelled_by_operator', summary: error?.message || '' }
          : { outcome: 'failed', reason: 'runner_process_error', summary: error?.message || 'Runner process failed' };
      }

      if (handle && !rawResult) {
        rawResult = { outcome: 'failed', reason: 'missing_runner_result', summary: 'Runner produced no final result' };
      }
      if (heartbeatError) {
        rawResult = {
          outcome: 'failed',
          reason: 'RUN_CLAIM_LOST',
          summary: heartbeatError.message
        };
      }

      const submitted = await submitRunnerResult(run.id, rawResult, {
        workerId: this.workerId,
        attempt: run.attempt
      });

      let verification = null;
      let verificationError = null;
      if (this.verifier && submitted?.applied && rawResult?.outcome === 'completed') {
        try {
          verification = await this.verifier(run.id, {
            workerId: this.workerId,
            claimToken: run.claim_token,
            manageLease: false,
            signal: controller.signal
          });
        } catch (error) {
          verificationError = error.message;
          console.error(`[AgentWorker ${this.workerId}] verification failed for run #${run.id}:`, error.message);
        }
      }
      return { runId: run.id, result: rawResult, submitted, verification, verificationError };
    } catch (error) {
      const rawResult = cancellation.requested || controller.signal.aborted
        ? { outcome: 'cancelled', reason: cancellation.reason || 'cancelled_by_operator', summary: error?.message || '' }
        : { outcome: 'failed', reason: 'runner_start_error', summary: error?.message || 'Runner failed to start' };
      const submitted = await submitRunnerResult(run.id, rawResult, {
        workerId: this.workerId,
        attempt: run.attempt
      });
      return { runId: run.id, result: rawResult, submitted };
    } finally {
      clearInterval(heartbeatTimer);
      this.activeHandles.delete(run.id);
      if (handle && typeof handle[Symbol.asyncDispose] === 'function') {
        try {
          await handle[Symbol.asyncDispose]();
        } catch {
          // ignore cleanup errors
        }
      }
      if (cleanupWorkspace) {
        try {
          cleanupWorkspace();
        } catch {
          // ignore cleanup errors
        }
      }
    }
  }

  async runOnce() {
    const run = await claimNextQueuedRun(this.workerId, { leaseMs: this.leaseMs });
    if (!run) return null;
    const adapter = this.adapterResolver(run.runner_id);
    return this.executeClaimed(run, adapter);
  }

  async runUntilIdle({ maxRuns = 100 } = {}) {
    const results = [];
    for (let i = 0; i < maxRuns; i += 1) {
      const result = await this.runOnce();
      if (!result) break;
      results.push(result);
    }
    return results;
  }
}
