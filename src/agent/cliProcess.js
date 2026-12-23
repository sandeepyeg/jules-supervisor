import { spawn } from 'child_process';
import { LINUX_CONTAINER_BACKEND, withDockerClientEnv, wrapCommandWithSandbox } from './sandbox.js';

/**
 * Runs a CLI process with line-buffered stdout callbacks and SIGTERM/SIGKILL
 * cancellation. Resolves on process close or spawn error.
 */
export function runCliProcess({
  command,
  args = [],
  cwd,
  env,
  input = null,
  signal = null,
  onStdoutLine = null,
  onStderrLine = null,
  killGraceMs = 2000,
  maxStderrChars = 16000,
  timeoutMs = 0,
  sandbox = null
} = {}) {
  return new Promise(resolve => {
    let aborted = false;
    let timedOut = false;
    let settled = false;
    let stderr = '';
    let stdoutRemainder = '';
    let lineQueue = Promise.resolve();
    let killTimer = null;
    let timeoutTimer = null;

    let spawnCommand = command;
    let spawnArgs = args;
    let sandboxCleanup = null;
    let sandboxed = false;
    let spawnEnv = env;
    if (process.platform === 'win32' && typeof command === 'string' && /\.(?:c|m)?js$/i.test(command)) {
      // Windows cannot execute a .js/.cjs file directly via CreateProcess; run
      // it with the current Node binary instead (used by fixture CLIs).
      spawnCommand = process.execPath;
      spawnArgs = [command, ...args];
    }
    if (sandbox) {
      const wrapped = wrapCommandWithSandbox({
        command,
        args,
        env: sandbox.env || process.env,
        commandEnv: env || process.env,
        cwd,
        workerRoot: sandbox.workerRoot,
        extraReadPaths: sandbox.extraReadPaths || [],
        extraWritablePaths: sandbox.extraWritablePaths || [],
        verification: sandbox.verification === true
      });
      spawnCommand = wrapped.command;
      spawnArgs = wrapped.args;
      sandboxCleanup = wrapped.cleanup || null;
      sandboxed = wrapped.backend === LINUX_CONTAINER_BACKEND;
      if (sandboxed) {
        spawnEnv = withDockerClientEnv(env || process.env, sandbox.env || process.env);
      }
    }

    const cleanupSandbox = () => {
      if (!sandboxCleanup) return;
      const cleanup = sandboxCleanup;
      sandboxCleanup = null;
      try {
        cleanup();
      } catch {
        // best-effort force-removal of the named sandbox container
      }
    };

    let child;
    try {
      child = spawn(spawnCommand, spawnArgs, {
        cwd,
        env: spawnEnv,
        stdio: ['pipe', 'pipe', 'pipe']
      });
    } catch (error) {
      cleanupSandbox();
      resolve({ aborted: false, timedOut: false, stderr: '', code: null, signal: null, error });
      return;
    }

    const killChild = () => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore kill errors
      }
      killTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore kill errors
        }
      }, killGraceMs);
      killTimer.unref?.();
    };

    const finish = (payload) => {
      if (settled) return;
      settled = true;
      if (killTimer) clearTimeout(killTimer);
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (signal) signal.removeEventListener?.('abort', onAbort);
      lineQueue.then(() => {
        resolve({
          aborted,
          timedOut,
          stderr,
          ...payload
        });
      });
    };

    const handleLine = (line, callback) => {
      if (!callback || !line) return;
      lineQueue = lineQueue
        .then(() => callback(line))
        .catch(() => {});
    };

    const onAbort = () => {
      if (aborted) return;
      aborted = true;
      killChild();
      cleanupSandbox();
    };

    if (timeoutMs > 0) {
      timeoutTimer = setTimeout(() => {
        if (settled || timedOut) return;
        timedOut = true;
        killChild();
        cleanupSandbox();
      }, timeoutMs);
      timeoutTimer.unref?.();
    }

    if (signal) {
      if (signal.aborted) {
        onAbort();
      } else {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    child.on('error', (error) => {
      cleanupSandbox();
      finish({ code: null, signal: null, error });
    });

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdoutRemainder += chunk;
      const lines = stdoutRemainder.split(/\r?\n/);
      stdoutRemainder = lines.pop() || '';
      for (const line of lines) handleLine(line, onStdoutLine);
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-maxStderrChars);
      const lines = chunk.split(/\r?\n/);
      for (const line of lines) handleLine(line, onStderrLine);
    });

    child.on('close', (code, closeSignal) => {
      if (stdoutRemainder) {
        handleLine(stdoutRemainder, onStdoutLine);
        stdoutRemainder = '';
      }
      if (closeSignal || code === null) cleanupSandbox();
      finish({ code, signal: closeSignal, error: null });
    });

    if (child.stdin) {
      child.stdin.on('error', () => {});
      if (input !== null && input !== undefined) {
        child.stdin.write(input);
      }
      child.stdin.end();
    }
  });
}
