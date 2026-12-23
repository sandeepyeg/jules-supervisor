import { buildWorkerEnv } from '../workspace.js';
import { runCliProcess } from '../cliProcess.js';
import { buildTaskPrompt, classifyFinalText, resolveCheckDefinition } from '../taskInstructions.js';
import { buildRepoContext } from '../repoContext.js';
import { getRepositoryMemoryPrompt } from '../repositoryMemory.js';
import { extractTokenUsage, mergeTokenUsage } from '../tokenUsage.js';
import { buildAdapterResult, extractCostUsd, createCostBudgetGuard } from './common.js';
import { validateRunnerAdapter, assertRunnerHandle } from '../runnerContract.js';

function defaultProviderEnv(env) {
  const providerEnv = {};
  for (const key of ['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL']) {
    if (env[key]) providerEnv[key] = env[key];
  }
  return providerEnv;
}

/**
 * Claude Code adapter using documented non-interactive bare mode:
 *   claude --bare -p <prompt> --output-format stream-json --verbose
 *
 * Subscription login is not used. Progress is normalized from stream-json.
 */
export function createClaudeCodeAdapter({
  version,
  command = null,
  model = null,
  allowedTools = null,
  permissionMode = null,
  maxBudgetUsd = null,
  timeoutMs = null,
  apiKeyHelper = null,
  workerHome = null,
  providerEnv = null,
  baseEnv = process.env,
  env = process.env,
  baseOptions = {}
} = {}) {
  const resolvedCommand = command || env.AGENT_CLAUDE_CODE_BIN || 'claude';
  const resolvedModel = model || env.AGENT_CLAUDE_CODE_MODEL || null;
  const resolvedAllowedTools = allowedTools || env.AGENT_CLAUDE_ALLOWED_TOOLS || null;
  const resolvedPermissionMode = permissionMode || env.AGENT_CLAUDE_PERMISSION_MODE || 'dontAsk';
  const resolvedMaxBudget = maxBudgetUsd ?? env.AGENT_CLAUDE_MAX_BUDGET_USD ?? env.AGENT_MAX_COST_USD_PER_RUN ?? null;
  const resolvedApiKeyHelper = apiKeyHelper || env.AGENT_CLAUDE_API_KEY_HELPER || null;
  const resolvedTimeoutMs = timeoutMs ?? (env.AGENT_CLAUDE_TIMEOUT_MS ? Number(env.AGENT_CLAUDE_TIMEOUT_MS) : 15 * 60 * 1000);
  const resolvedWorkerHome = workerHome || env.AGENT_WORKER_HOME || null;
  const resolvedProviderEnv = providerEnv || defaultProviderEnv(env);

  const adapter = {
    id: 'claude_code',
    version,
    async start(context) {
      if (!resolvedModel) throw new Error('Claude Code model is not configured (AGENT_CLAUDE_CODE_MODEL)');
      if (!resolvedAllowedTools) throw new Error('Claude Code allowed tools are not configured (AGENT_CLAUDE_ALLOWED_TOOLS)');
      if (!resolvedProviderEnv.ANTHROPIC_API_KEY && !resolvedApiKeyHelper) {
        throw new Error('Claude bare mode requires ANTHROPIC_API_KEY or a reviewed AGENT_CLAUDE_API_KEY_HELPER');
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
        '--bare',
        '--no-session-persistence',
        '-p',
        prompt,
        '--output-format',
        'stream-json',
        '--verbose',
        '--model',
        resolvedModel,
        '--allowedTools',
        resolvedAllowedTools,
        '--permission-mode',
        resolvedPermissionMode,
        '--permission-prompts',
        'none'
      ];
      if (resolvedApiKeyHelper) {
        // Bare mode does not read OAuth/keychain login; an operator-reviewed
        // apiKeyHelper may provide the provider credential via settings JSON.
        args.push('--settings', JSON.stringify({ apiKeyHelper: resolvedApiKeyHelper }));
      }
      if (resolvedMaxBudget) {
        args.push('--max-budget-usd', String(resolvedMaxBudget));
      }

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

      let finalEvent = null;
      let usage = null;
      let malformedLines = 0;
      const budgetGuard = createCostBudgetGuard(env);

      const processPromise = runCliProcess({
        command: resolvedCommand,
        args,
        cwd: context.workspace,
        env: childEnv,
        signal: localController.signal,
        timeoutMs: resolvedTimeoutMs,
        sandbox: env.AGENT_SANDBOX_ENABLED === 'true'
          ? { env, extraReadPaths: String(env.AGENT_SANDBOX_READ_PATHS || '').split(',').map(item => item.trim()).filter(Boolean) }
          : null,
        onStdoutLine: async (line) => {
          const trimmed = line.trim();
          if (!trimmed) return;
          let event;
          try {
            event = JSON.parse(trimmed);
          } catch {
            malformedLines += 1;
            return;
          }

          if (event.type === 'system' && event.subtype === 'init') {
            await context.emitProgress({
              type: 'runner.started',
              message: 'Claude Code session initialized',
              data: { model: event.model || resolvedModel, toolCount: Array.isArray(event.tools) ? event.tools.length : undefined }
            });
            return;
          }
          if (event.type === 'system' && event.subtype === 'api_retry') {
            await context.emitProgress({
              type: 'runner.message',
              message: `Claude API retry attempt ${event.attempt || 1}`
            });
            return;
          }
          if (event.type === 'assistant' && event.message?.content) {
            const blocks = Array.isArray(event.message.content) ? event.message.content : [];
            for (const block of blocks) {
              if (block.type === 'text' && block.text) {
                await context.emitProgress({ type: 'runner.message', message: block.text });
              } else if (block.type === 'tool_use') {
                const filePath = block.input?.file_path || block.input?.path || block.input?.notebook_path || null;
                if (filePath) {
                  await context.emitProgress({
                    type: 'runner.file_change',
                    message: `${block.name || 'tool'} ${filePath}`,
                    data: { tool: block.name || null, path: filePath }
                  });
                } else {
                  await context.emitProgress({
                    type: 'runner.tool',
                    message: block.name || 'tool',
                    data: { tool: block.name || null }
                  });
                }
              }
            }
            return;
          }
          if (event.type === 'result') {
            finalEvent = event;
            const eventUsage = extractTokenUsage(event);
            if (eventUsage) usage = mergeTokenUsage(usage, eventUsage);
            const eventCost = extractCostUsd(event);
            if (eventCost !== null && budgetGuard.observe(eventCost)) {
              localController.abort();
              await context.emitProgress({
                type: 'runner.message',
                message: `Cost budget exceeded ($${eventCost} > $${budgetGuard.limit}); stopping runner.`
              });
            }
            return;
          }
          if (event.type === 'error' || event.is_error === true) {
            await context.emitProgress({
              type: 'runner.message',
              message: event.message || event.error || 'Claude reported an error'
            });
          }
        }
      });

      const handle = {
        async result() {
          const processResult = await processPromise;
          const finalCostUsd = Number.isFinite(finalEvent?.total_cost_usd)
            ? finalEvent.total_cost_usd
            : budgetGuard.costUsd;
          if (budgetGuard.exceeded) {
            return buildAdapterResult({
              context,
              usage,
              outcome: 'failed',
              costUsd: finalCostUsd,
              reason: 'cost_budget_exceeded',
              summary: `Claude Code exceeded the per-run cost budget ($${budgetGuard.costUsd} > $${budgetGuard.limit})`
            });
          }
          if (processResult.aborted || context.signal?.aborted) {
            return buildAdapterResult({
              context,
              usage,
              outcome: 'cancelled',
              reason: 'cancelled_by_operator',
              summary: 'Claude Code session cancelled'
            });
          }
          if (processResult.timedOut) {
            return buildAdapterResult({
              context,
              usage,
              outcome: 'failed',
              reason: 'timeout',
              summary: `Claude Code exceeded timeout of ${resolvedTimeoutMs}ms`
            });
          }
          if (processResult.error) {
            return buildAdapterResult({
              context,
              usage,
              outcome: 'failed',
              reason: 'process_error',
              summary: processResult.error.message || 'Failed to start Claude Code'
            });
          }

          const finalText = typeof finalEvent?.result === 'string' ? finalEvent.result : '';
          const costUsd = Number.isFinite(finalEvent?.total_cost_usd) ? finalEvent.total_cost_usd : null;

          if (finalEvent?.is_error) {
            return buildAdapterResult({
              context,
              usage,
              outcome: 'failed',
              reason: finalEvent.subtype || 'claude_error',
              summary: finalText || 'Claude Code reported an error',
              costUsd
            });
          }
          if (!finalEvent) {
            const suffix = malformedLines > 0 ? ` (${malformedLines} malformed stream line(s) ignored)` : '';
            return buildAdapterResult({
              context,
              usage,
              outcome: 'failed',
              reason: 'missing_final_result',
              summary: `Claude Code exited without a final result${suffix}`,
              costUsd
            });
          }
          if (processResult.code !== 0) {
            return buildAdapterResult({
              context,
              usage,
              outcome: 'failed',
              reason: 'process_exit',
              summary: finalText || `Claude Code exited with code ${processResult.code}`,
              costUsd
            });
          }

          const classification = classifyFinalText(finalText);
          return buildAdapterResult({
            context,
            usage,
            outcome: classification.outcome,
            summary: classification.summary || 'Claude Code completed',
            question: classification.question || null,
            reason: classification.reason || null,
            costUsd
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
