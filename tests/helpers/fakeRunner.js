/**
 * Configurable fake runner adapter for automated Agent Supervisor tests.
 * No real CLI, provider credentials, network, or model calls are involved.
 */
export function createFakeRunner(options = {}) {
  const state = {
    starts: [],
    contexts: [],
    cancelCalls: 0,
    resolveResult: null
  };

  const adapter = {
    id: options.id || 'claude_code',
    version: options.version || 'fake-1.0.0',
    async start(context) {
      state.starts.push({ runId: context.run.id, workspace: context.workspace });
      state.contexts.push(context);
      if (options.failStart) {
        throw new Error(options.startError || 'fake runner failed to start');
      }

      const events = typeof options.events === 'function'
        ? options.events(context)
        : (options.events || [
            { type: 'runner.started', message: 'fake runner started' },
            { type: 'runner.file_change', message: 'updated file', data: { path: 'src/example.js' } },
            { type: 'runner.completed', message: 'fake runner finished' }
          ]);

      for (const event of events) {
        await context.emitProgress(event);
      }

      let resultPromise;
      if (options.hang) {
        resultPromise = new Promise(resolve => {
          state.resolveResult = resolve;
        });
      } else {
        const configured = typeof options.result === 'function'
          ? await options.result(context)
          : options.result;
        resultPromise = Promise.resolve(configured || {
          outcome: 'completed',
          summary: 'Synthetic patch completed successfully',
          resultRevision: 'abcdef1234567890abcdef1234567890abcdef12',
          patchDigest: 'sha256:fake-patch-digest'
        });
      }

      return {
        async result() {
          if (options.missingResult) return null;
          return await resultPromise;
        },
        async cancel() {
          state.cancelCalls += 1;
          if (state.resolveResult) {
            state.resolveResult({
              outcome: 'cancelled',
              reason: 'cancelled_by_operator',
              summary: 'fake runner cancelled'
            });
          }
        }
      };
    }
  };

  return { adapter, state };
}
