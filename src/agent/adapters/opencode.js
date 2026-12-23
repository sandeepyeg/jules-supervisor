import { buildWorkerEnv } from '../workspace.js';
import { runCliProcess } from '../cliProcess.js';
import { buildTaskPrompt, classifyFinalText, resolveCheckDefinition } from '../taskInstructions.js';
import { buildRepoContext } from '../repoContext.js';
import { getRepositoryMemoryPrompt } from '../repositoryMemory.js';
import { extractTokenUsage, mergeTokenUsage } from '../tokenUsage.js';
import {
  buildAdapterResult,
  parseJsonLine,
  extractCostUsd,
  createCostBudgetGuard
} from './common.js';
import { validateRunnerAdapter, assertRunnerHandle } from '../runnerContract.js';

function defaultProviderEnv(env) {
  const providerEnv = {};
  for (const key of [
    'OPENAI_API_KEY',
    'ANTHROPIC_API_KEY',
    'OPENROUTER_API_KEY',
    'GEMINI_API_KEY',
    'GOOGLE_GENERATIVE_AI_API_KEY',
    'OPENCODE_CONFIG_DIR',
    'OPENCODE_CONFIG'
  ]) {
    if (env[key]) providerEnv[key] = env[key];
  }
  return providerEnv;
}

/**
 * OpenCode adapter wrapping `opencode --standalone run --format json`.
 * Requires an explicit provider/model and isolated worker config/standalone
 * server so it does not attach to the operator's shared service or sessions.
 */
export function createOpenCodeAdapter({
  version,
  command = null,
  model = null,
  workerHome = null,
  providerEnv = null,
  baseEnv = process.env,
  env = process.env,
  baseOptions = {}
} = {}) {
  const resolvedCommand = command || env.AGENT_OPENCODE_BIN || 'opencode';
  const resolvedModel = model || env.AGENT_OPENCODE_MODEL || null;
  const resolvedWorkerHome = workerHome || env.AGENT_WORKER_HOME || null;
  const resolvedConfigDir = env.OPENCODE_CONFIG_DIR || env.AGENT_OPENCODE_CONFIG_DIR || null;
  const resolvedProviderEnv = providerEnv || defaultProviderEnv(env);

  const adapter = {
    id: 'opencode',
    version,
    async start(context) {
      if (!resolvedModel || !String(resolvedModel).includes('/')) {
        throw new Error('OpenCode requires an explicit provider/model (AGENT_OPENCODE_MODEL)');
      }
      if (!resolvedConfigDir) {
        throw new Error('OpenCode requires a dedicated OPENCODE_CONFIG_DIR');
      }

      const memoryContext = await getRepositoryMemoryPrompt(context.task?.repositoryId, context.task);
      const prompt = buildTaskPrompt({
        task: context.task,
        followUp: context.run?.follow_up_context || null,
        checkDefinition: resolveCheckDefinition(context.task, env),
        repoContext: buildRepoContext(context.workspace, context.task),
        memoryContext
      });
      const args = [
        ...(baseOptions.argsPrefix || []),
        '--standalone',
        'run',
        '--archived',
        '--format',
        'json',
        '--model',
        resolvedModel,
        prompt
      ];

      const childEnv = buildWorkerEnv({
        baseEnv,
        providerEnv: {
          ...resolvedProviderEnv,
          OPENCODE_CONFIG_DIR: resolvedConfigDir
        },
        workerHome: resolvedWorkerHome
      });
      const localController = new AbortController();
      if (context.signal) {
        if (context.signal.aborted) localController.abort();
        else context.signal.addEventListener('abort', () => localController.abort(), { once: true });
      }

      let finalText = '';
      let errorMessage = null;
      let finished = false;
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
          const part = event.part || event;
          const eventUsage = extractTokenUsage(event);
          if (eventUsage) usage = mergeTokenUsage(usage, eventUsage);
          const eventCost = extractCostUsd(event);
          // OpenCode Go reports cost as 0 when no priced usage is available.
          // Treat non-positive values as unknown so cost ceilings/retries stay gated.
          if (eventCost !== null && eventCost > 0) {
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
          const type = String(event.type || part.type || '').toLowerCase();

          if (type.includes('error')) {
            errorMessage = event.error?.message || event.message || part.message || 'OpenCode reported an error';
            await context.emitProgress({ type: 'runner.message', message: errorMessage });
            return;
          }
          if (type === 'text' || (type.includes('message') && part.type === 'text')) {
            const text = part.text || event.text || '';
            if (text) {
              finalText = text;
              await context.emitProgress({ type: 'runner.message', message: text });
            }
            return;
          }
          if (type.includes('tool')) {
            const toolName = part.tool || part.name || event.tool || 'tool';
            const filePath = part.state?.input?.filePath || part.input?.filePath || part.state?.input?.path || part.input?.path || null;
            if (filePath) {
              await context.emitProgress({
                type: 'runner.file_change',
                message: `${toolName} ${filePath}`,
                data: { tool: toolName, path: filePath }
              });
            } else {
              await context.emitProgress({
                type: 'runner.tool',
                message: toolName,
                data: { tool: toolName }
              });
            }
            return;
          }
          if (type === 'step_start' || type === 'session.start' || type === 'session.started') {
            await context.emitProgress({ type: 'runner.started', message: 'OpenCode session initialized' });
            return;
          }
          if (type === 'step_finish' || type === 'session.idle' || type === 'done' || type === 'finish') {
            finished = true;
          }
        }
      });

      const handle = {
        async result() {
          const processResult = await processPromise;
          if (budgetGuard.exceeded) {
            return buildAdapterResult({
              context,
              usage,
              outcome: 'failed',
              costUsd: costUsd ?? budgetGuard.costUsd,
              reason: 'cost_budget_exceeded',
              summary: `OpenCode exceeded the per-run cost budget ($${budgetGuard.costUsd} > $${budgetGuard.limit})`
            });
          }
          if (processResult.aborted || context.signal?.aborted) {
            return buildAdapterResult({
              context,
              usage,
              costUsd,
              outcome: 'cancelled',
              reason: 'cancelled_by_operator',
              summary: 'OpenCode session cancelled'
            });
          }
          if (processResult.error) {
            return buildAdapterResult({
              context,
              usage,
              costUsd,
              outcome: 'failed',
              reason: 'process_error',
              summary: processResult.error.message || 'Failed to start OpenCode'
            });
          }
          if (errorMessage) {
            return buildAdapterResult({
              context,
              usage,
              costUsd,
              outcome: 'failed',
              reason: 'opencode_error',
              summary: errorMessage
            });
          }
          if (processResult.code !== 0) {
            return buildAdapterResult({
              context,
              usage,
              costUsd,
              outcome: 'failed',
              reason: 'process_exit',
              summary: finalText || `OpenCode exited with code ${processResult.code}`
            });
          }
          if (!finalText && !finished) {
            return buildAdapterResult({
              context,
              usage,
              costUsd,
              outcome: 'failed',
              reason: 'missing_final_result',
              summary: `OpenCode exited without a final result${malformedLines ? ` (${malformedLines} malformed line(s) ignored)` : ''}`
            });
          }
          if (!finalText) {
            return buildAdapterResult({
              context,
              usage,
              costUsd,
              outcome: 'failed',
              reason: 'missing_final_result',
              summary: 'OpenCode completed without text output'
            });
          }

          const classification = classifyFinalText(finalText);
          return buildAdapterResult({
            context,
            usage,
            costUsd,
            outcome: classification.outcome,
            summary: classification.summary || 'OpenCode completed',
            question: classification.question || null,
            reason: classification.reason || null
          });
        },
        async cancel() {
          localController.abort();
          await processPromise.catch(() => {});
        }
      };

      return assertRunnerHandle(handle);
    }
  };

  return validateRunnerAdapter(adapter);
}
