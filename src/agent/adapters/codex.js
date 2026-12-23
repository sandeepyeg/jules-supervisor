import fs from 'fs';
import os from 'os';
import path from 'path';
import { buildWorkerEnv } from '../workspace.js';
import { runCliProcess } from '../cliProcess.js';
import { buildTaskPrompt, classifyFinalText, resolveCheckDefinition } from '../taskInstructions.js';
import { buildRepoContext } from '../repoContext.js';
import { getRepositoryMemoryPrompt } from '../repositoryMemory.js';
import { extractTokenUsage, mergeTokenUsage } from '../tokenUsage.js';
import {
  buildAdapterResult,
  parseJsonLine,
  truncateSummary,
  extractCostUsd,
  createCostBudgetGuard
} from './common.js';
import { validateRunnerAdapter, assertRunnerHandle } from '../runnerContract.js';

function defaultProviderEnv(env) {
  const providerEnv = {};
  for (const key of ['OPENAI_API_KEY', 'CODEX_HOME']) {
    if (env[key]) providerEnv[key] = env[key];
  }
  return providerEnv;
}

/**
 * Codex adapter wrapping non-interactive `codex exec` JSONL events.
 */
export function createCodexAdapter({
  version,
  command = null,
  model = null,
  sandbox = null,
  workerHome = null,
  providerEnv = null,
  baseEnv = process.env,
  env = process.env,
  baseOptions = {}
} = {}) {
  const resolvedCommand = command || env.AGENT_CODEX_BIN || 'codex';
  const resolvedModel = model || env.AGENT_CODEX_MODEL || null;
  const resolvedSandbox = sandbox || env.AGENT_CODEX_SANDBOX || 'workspace-write';
  const resolvedWorkerHome = workerHome || env.AGENT_WORKER_HOME || null;
  const resolvedProviderEnv = providerEnv || defaultProviderEnv(env);

  const adapter = {
    id: 'codex',
    version,
    async start(context) {
      if (!resolvedModel) throw new Error('Codex model is not configured (AGENT_CODEX_MODEL)');
      if (!['read-only', 'workspace-write'].includes(resolvedSandbox)) {
        throw new Error('Codex sandbox must be read-only or workspace-write');
      }

      const memoryContext = await getRepositoryMemoryPrompt(context.task?.repositoryId, context.task);
      const prompt = buildTaskPrompt({
        task: context.task,
        followUp: context.run?.follow_up_context || null,
        checkDefinition: resolveCheckDefinition(context.task, env),
        repoContext: buildRepoContext(context.workspace, context.task),
        memoryContext
      });
      const resultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-supervisor-codex-'));
      fs.chmodSync(resultDir, 0o700);
      const lastMessageFile = path.join(resultDir, 'last-message.txt');

      const outerSandboxEnabled = env.AGENT_SANDBOX_ENABLED === 'true';
      const args = [
        ...(baseOptions.argsPrefix || []),
        'exec',
        '--json',
        '--ephemeral',
        '--color',
        'never',
        // When the supervisor wraps the process in an OS sandbox, Codex's
        // nested Seatbelt sandbox cannot initialize (sandbox_apply EPERM).
        // The outer worker sandbox enforces the filesystem/permission boundary.
        ...(outerSandboxEnabled
          ? ['--dangerously-bypass-approvals-and-sandbox']
          : ['--sandbox', resolvedSandbox]),
        '--ignore-user-config',
        '--cd',
        context.workspace,
        '--model',
        resolvedModel,
        '--output-last-message',
        lastMessageFile,
        '-'
      ];

      const childEnv = buildWorkerEnv({
        baseEnv,
        providerEnv: resolvedProviderEnv,
        workerHome: resolvedWorkerHome
      });
      const localController = new AbortController();
      if (context.signal) {
        if (context.signal.aborted) localController.abort();
        else context.signal.addEventListener('abort', () => localController.abort(), { once: true });
      }

      let lastAgentMessage = '';
      let turnCompleted = false;
      let errorMessage = null;
      let malformedLines = 0;
      let costUsd = null;
      let usage = null;
      let budgetAbortSent = false;
      const budgetGuard = createCostBudgetGuard(env);

      const processPromise = runCliProcess({
        command: resolvedCommand,
        args,
        cwd: context.workspace,
        env: childEnv,
        input: prompt,
        signal: localController.signal,
        sandbox: env.AGENT_SANDBOX_ENABLED === 'true'
          ? { env, extraReadPaths: String(env.AGENT_SANDBOX_READ_PATHS || '').split(',').map(item => item.trim()).filter(Boolean) }
          : null,
        onStdoutLine: async (line) => {
          const event = parseJsonLine(line);
          if (!event) {
            if (String(line || '').trim()) malformedLines += 1;
            return;
          }
          const normalized = event.msg?.type ? event.msg : event;
          const eventUsage = extractTokenUsage(normalized);
          if (eventUsage) usage = mergeTokenUsage(usage, eventUsage);
          const eventCost = extractCostUsd(normalized);
          if (eventCost !== null) {
            costUsd = eventCost;
            if (budgetGuard.observe(eventCost) && !budgetAbortSent) {
              budgetAbortSent = true;
              localController.abort();
              await context.emitProgress({
                type: 'runner.message',
                message: `Cost budget exceeded ($${eventCost} > $${budgetGuard.limit}); stopping runner.`
              });
            }
          }
          const type = normalized.type || '';

          if (type === 'thread.started' || type === 'turn.started') {
            await context.emitProgress({
              type: 'runner.started',
              message: type === 'thread.started' ? 'Codex thread started' : 'Codex turn started',
              data: normalized.thread_id ? { threadId: normalized.thread_id } : undefined
            });
            return;
          }
          if (type === 'item.started' || type === 'item.completed' || type === 'item.updated') {
            const item = normalized.item || {};
            if (item.type === 'agent_message' && item.text) {
              lastAgentMessage = item.text;
              if (type === 'item.completed') {
                await context.emitProgress({ type: 'runner.message', message: item.text });
              }
            } else if (item.type === 'command_execution') {
              if (type === 'item.started') {
                await context.emitProgress({
                  type: 'runner.tool',
                  message: 'command_execution',
                  data: { tool: 'command_execution' }
                });
              }
            } else if (item.type === 'file_change') {
              const changes = Array.isArray(item.changes) ? item.changes : [];
              for (const change of changes) {
                if (change?.path) {
                  await context.emitProgress({
                    type: 'runner.file_change',
                    message: `file_change ${change.path}`,
                    data: { tool: 'file_change', path: change.path }
                  });
                }
              }
            } else if (item.type === 'reasoning' && item.text) {
              // Reasoning is summarized as a progress message without dumping private context.
              await context.emitProgress({ type: 'runner.message', message: item.text });
            }
            return;
          }
          if (type === 'turn.completed') {
            turnCompleted = true;
            await context.emitProgress({ type: 'runner.completed', message: 'Codex turn completed' });
            return;
          }
          if (type === 'turn.failed' || type === 'error') {
            errorMessage = normalized.error?.message || normalized.message || 'Codex reported an error';
            await context.emitProgress({ type: 'runner.message', message: errorMessage });
          }
        }
      });

      const handle = {
        async result() {
          const processResult = await processPromise;
          let summary = lastAgentMessage;
          try {
            if (fs.existsSync(lastMessageFile)) {
              const fileText = fs.readFileSync(lastMessageFile, 'utf8').trim();
              if (fileText) summary = fileText;
            }
          } catch {
            // fall back to parsed JSONL message
          } finally {
            try {
              fs.rmSync(resultDir, { recursive: true, force: true });
            } catch {
              // ignore cleanup error
            }
          }

          if (budgetGuard.exceeded) {
            return buildAdapterResult({
              context,
              usage,
              outcome: 'failed',
              costUsd: costUsd ?? budgetGuard.costUsd,
              reason: 'cost_budget_exceeded',
              summary: `Codex exceeded the per-run cost budget ($${budgetGuard.costUsd} > $${budgetGuard.limit})`
            });
          }
          if (processResult.aborted || context.signal?.aborted) {
            return buildAdapterResult({
              context,
              usage,
              costUsd,
              outcome: 'cancelled',
              reason: 'cancelled_by_operator',
              summary: 'Codex session cancelled'
            });
          }
          if (processResult.error) {
            return buildAdapterResult({
              context,
              usage,
              costUsd,
              outcome: 'failed',
              reason: 'process_error',
              summary: processResult.error.message || 'Failed to start Codex'
            });
          }
          if (errorMessage) {
            return buildAdapterResult({
              context,
              usage,
              costUsd,
              outcome: 'failed',
              reason: 'codex_error',
              summary: errorMessage
            });
          }
          if (!summary && !turnCompleted) {
            return buildAdapterResult({
              context,
              usage,
              costUsd,
              outcome: 'failed',
              reason: 'missing_final_result',
              summary: `Codex exited without a final result${malformedLines ? ` (${malformedLines} malformed line(s) ignored)` : ''}`
            });
          }
          if (!summary) {
            return buildAdapterResult({
              context,
              usage,
              costUsd,
              outcome: 'failed',
              reason: 'missing_final_result',
              summary: 'Codex completed without a final agent message'
            });
          }
          if (processResult.code !== 0) {
            return buildAdapterResult({
              context,
              usage,
              costUsd,
              outcome: 'failed',
              reason: 'process_exit',
              summary: truncateSummary(summary) || `Codex exited with code ${processResult.code}`
            });
          }

          const classification = classifyFinalText(summary);
          return buildAdapterResult({
            context,
            usage,
            costUsd,
            outcome: classification.outcome,
            summary: classification.summary || 'Codex completed',
            question: classification.question || null,
            reason: classification.reason || null
          });
        },
        async cancel() {
          localController.abort();
          await processPromise.catch(() => {});
          try {
            fs.rmSync(resultDir, { recursive: true, force: true });
          } catch {
            // ignore cleanup error
          }
        }
      };

      return assertRunnerHandle(handle);
    }
  };

  return validateRunnerAdapter(adapter);
}
