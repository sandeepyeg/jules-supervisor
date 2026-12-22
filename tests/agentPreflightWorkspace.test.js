import '../src/core/env.js';
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { execFileSync } from 'child_process';
import { createTempGitRepo } from './helpers/mockCli.js';
import {
  buildWorkerEnv,
  prepareDisposableWorkspace,
  collectWorkspaceChange,
  prepareVerificationWorkspace,
  WorkspaceError
} from '../src/agent/workspace.js';
import {
  runOperatorPreflight,
  applyPreflightReport,
  extractVersion
} from '../src/agent/preflight.js';
import {
  getRunnerReadiness,
  clearRunnerReadiness
} from '../src/agent/runnerRegistry.js';
import { runIsolationCheck } from '../src/agent/isolationCheck.js';

function makeIsolatedEnv(overrides = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-supervisor-worker-'));
  fs.chmodSync(root, 0o700);
  const home = path.join(root, 'home');
  const workspaces = path.join(root, 'workspaces');
  const codexHome = path.join(root, 'codex-home');
  const opencodeConfig = path.join(root, 'opencode-config');
  for (const dir of [home, workspaces, codexHome, opencodeConfig]) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(dir, 0o700);
  }
  return {
    root,
    env: {
      PATH: process.env.PATH,
      AGENT_WORKER_ROOT: root,
      AGENT_WORKER_HOME: home,
      AGENT_WORKSPACE_ROOT: workspaces,
      AGENT_CLAUDE_CODE_VERSION: '2.1.295',
      AGENT_CODEX_VERSION: '0.150.1',
      AGENT_OPENCODE_VERSION: '2.5.1',
      AGENT_CLAUDE_CODE_MODEL: 'claude-sonnet-test',
      AGENT_CLAUDE_ALLOWED_TOOLS: 'Read,Edit,Bash',
      AGENT_CLAUDE_NETWORK_POLICY: 'offline-except-provider-api',
      ANTHROPIC_API_KEY: 'provider-secret-key-value',
      AGENT_CODEX_MODEL: 'codex-model-test',
      AGENT_CODEX_SANDBOX: 'workspace-write',
      CODEX_HOME: codexHome,
      AGENT_OPENCODE_MODEL: 'openai/gpt-test',
      OPENAI_API_KEY: 'openai-secret-key-value',
      AGENT_OPENCODE_STANDALONE: 'true',
      OPENCODE_CONFIG_DIR: opencodeConfig,
      ...overrides
    },
    cleanup() {
      fs.rmSync(root, { recursive: true, force: true });
    }
  };
}

test('AS-09 worker env, isolated disposable checkout and independent verification workspace', async (t) => {
  const repo = createTempGitRepo();
  const worker = makeIsolatedEnv();
  t.after(() => {
    repo.cleanup();
    worker.cleanup();
  });

  repo.write('src/form.js', 'export const permitType = "residential";\n');
  repo.write('openapi.json', '{"openapi":"3.0.0","paths":{}}\n');
  const baseSha = repo.commit('base');

  await t.test('buildWorkerEnv strips host secrets and git write credentials', () => {
    const env = buildWorkerEnv({
      baseEnv: {
        PATH: process.env.PATH,
        GITHUB_TOKEN: 'ghp_should_not_leak',
        GH_TOKEN: 'ghp_also_not',
        SSH_AUTH_SOCK: '/tmp/ssh.sock',
        PORTAL_SECRET: 'portal-secret',
        JULES_API_KEY: 'jules-key',
        ANTHROPIC_API_KEY: 'host-provider-key'
      },
      providerEnv: { ANTHROPIC_API_KEY: 'explicit-provider-key' },
      workerHome: worker.env.AGENT_WORKER_HOME
    });
    assert.strictEqual(env.GITHUB_TOKEN, undefined);
    assert.strictEqual(env.GH_TOKEN, undefined);
    assert.strictEqual(env.SSH_AUTH_SOCK, undefined);
    assert.strictEqual(env.PORTAL_SECRET, undefined);
    assert.strictEqual(env.JULES_API_KEY, undefined);
    assert.strictEqual(env.ANTHROPIC_API_KEY, 'explicit-provider-key');
    assert.strictEqual(env.HOME, worker.env.AGENT_WORKER_HOME);
    assert.strictEqual(env.GIT_TERMINAL_PROMPT, '0');
  });

  await t.test('disposable checkout is detached at base commit, has no origin remote and mode 700', () => {
    const ws = prepareDisposableWorkspace({
      sourceRepoPath: repo.dir,
      baseCommit: baseSha,
      workspaceRoot: worker.env.AGENT_WORKSPACE_ROOT,
      runId: 'run/../42'
    });
    assert.strictEqual(ws.baseCommit, baseSha);
    assert.ok(fs.existsSync(path.join(ws.path, 'src/form.js')));
    const stat = fs.statSync(ws.root);
    if (process.platform === 'win32') {
      assert.ok(stat.isDirectory());
    } else {
      assert.strictEqual(stat.mode & 0o777, 0o700);
    }
    const remotes = repo.run(['-C', ws.path, 'remote']);
    assert.strictEqual(remotes, '');
    assert.strictEqual(repo.run(['-C', ws.path, 'rev-parse', 'HEAD']), baseSha);

    // Worker can edit/add files; supervisor collects a candidate patch digest.
    fs.writeFileSync(path.join(ws.path, 'src/form.js'), 'export const permitType = "";\n');
    fs.writeFileSync(path.join(ws.path, 'src/new-file.js'), 'export const added = true;\n');
    const change = collectWorkspaceChange(ws.path, { baseCommit: baseSha, env: worker.env });
    assert.ok(change.patchDigest.startsWith('sha256:'));
    assert.ok(change.patchText.includes('src/form.js'));
    assert.deepStrictEqual(change.changedFiles.sort(), ['src/form.js', 'src/new-file.js']);
    assert.ok(change.patchText.length > 0);

    // Independent verification workspace starts clean and applies the patch.
    const verifyWs = prepareVerificationWorkspace({
      sourceRepoPath: repo.dir,
      baseCommit: baseSha,
      patchText: change.patchText,
      workspaceRoot: worker.env.AGENT_WORKSPACE_ROOT,
      runId: 'verify-1',
      env: worker.env
    });
    assert.strictEqual(verifyWs.patchApplied, true);
    assert.strictEqual(
      fs.readFileSync(path.join(verifyWs.path, 'src/form.js'), 'utf8'),
      'export const permitType = "";\n'
    );
    assert.ok(fs.existsSync(path.join(verifyWs.path, 'src/new-file.js')));

    ws.cleanup();
    verifyWs.cleanup();
    assert.ok(!fs.existsSync(ws.path));
  });

  await t.test('patch export preserves exact diff bytes including trailing blank context and applies cleanly', () => {
    const blankRepo = createTempGitRepo('agent-supervisor-blank-context-');
    try {
      blankRepo.write('src/form.js', [
        'export const permitType = "residential";',
        '',
        'export function validate() {',
        '  return true;',
        '}',
        '// trailing blank context below',
        '',
        '',
        ''
      ].join('\n'));
      const blankBase = blankRepo.commit('base with blank trailing lines');
      const ws = prepareDisposableWorkspace({
        sourceRepoPath: blankRepo.dir,
        baseCommit: blankBase,
        workspaceRoot: worker.env.AGENT_WORKSPACE_ROOT,
        runId: 'blank-context'
      });
      try {
        fs.writeFileSync(
          path.join(ws.path, 'src/form.js'),
          [
            'export const permitType = "residential";',
            '',
            'export function validate() {',
            '  return false;',
            '}',
            '// trailing blank context below',
            '',
            '',
            ''
          ].join('\n')
        );
        const change = collectWorkspaceChange(ws.path, { baseCommit: blankBase, env: worker.env });
        assert.ok(change.patchText.length > 0);
        assert.ok(change.patchText.endsWith('\n'), 'exported patch bytes must retain trailing newline');
        assert.strictEqual(
          change.patchDigest,
          `sha256:${crypto.createHash('sha256').update(change.patchText).digest('hex')}`
        );

        const verifyWs = prepareVerificationWorkspace({
          sourceRepoPath: blankRepo.dir,
          baseCommit: blankBase,
          patchText: change.patchText,
          workspaceRoot: worker.env.AGENT_WORKSPACE_ROOT,
          runId: 'blank-context-verify',
          env: worker.env
        });
        try {
          // git apply --check must accept the exported artifact in a fresh checkout.
          const patchFile = path.join(verifyWs.root, 'candidate.patch');
          fs.writeFileSync(patchFile, change.patchText);
          const fresh = prepareDisposableWorkspace({
            sourceRepoPath: blankRepo.dir,
            baseCommit: blankBase,
            workspaceRoot: worker.env.AGENT_WORKSPACE_ROOT,
            runId: 'blank-context-check'
          });
          try {
            execFileSync('git', ['apply', '--check', patchFile], {
              cwd: fresh.path,
              stdio: ['ignore', 'pipe', 'pipe']
            });
          } finally {
            fresh.cleanup();
          }
          assert.strictEqual(
            fs.readFileSync(path.join(verifyWs.path, 'src/form.js'), 'utf8').includes('return false;'),
            true
          );
        } finally {
          verifyWs.cleanup();
        }
      } finally {
        ws.cleanup();
      }
    } finally {
      blankRepo.cleanup();
    }
  });

  await t.test('rejects workspace root inside source repository and invalid base commits', () => {
    assert.throws(() => prepareDisposableWorkspace({
      sourceRepoPath: repo.dir,
      baseCommit: baseSha,
      workspaceRoot: path.join(repo.dir, '.workspaces'),
      runId: 'bad'
    }), error => error instanceof WorkspaceError && error.code === 'WORKSPACE_NOT_ISOLATED');
    assert.throws(() => prepareDisposableWorkspace({
      sourceRepoPath: repo.dir,
      baseCommit: 'nope',
      workspaceRoot: worker.env.AGENT_WORKSPACE_ROOT,
      runId: 'bad'
    }), error => error instanceof WorkspaceError && error.code === 'INVALID_BASE_COMMIT');
  });
});

test('AS-09 shared operator preflight verifies pinned CLIs, provider config and isolation', async (t) => {
  t.beforeEach(() => clearRunnerReadiness());
  t.after(() => clearRunnerReadiness());

  const fakeRunner = (versions) => (command, args) => {
    if (args[0] === '--version' && versions[command]) {
      return { ok: true, code: 0, stdout: versions[command], stderr: '' };
    }
    return { ok: false, code: 127, stdout: '', stderr: 'not found' };
  };

  await t.test('reports all three runners ready with approved config and no secret values in payload', () => {
    const worker = makeIsolatedEnv();
    try {
      const report = runOperatorPreflight({
        env: worker.env,
        commandRunner: fakeRunner({
          claude: '2.1.295 (Claude Code)',
          codex: 'codex-cli 0.150.1',
          opencode: 'opencode v2.5.1'
        })
      });
      assert.strictEqual(report.ok, true);
      assert.strictEqual(report.workerIsolation.isolated, true);
      assert.strictEqual(report.runners.claude_code.ready, true);
      assert.strictEqual(report.runners.claude_code.version, '2.1.295');
      assert.strictEqual(report.runners.codex.ready, true);
      assert.strictEqual(report.runners.opencode.ready, true);
      const serialized = JSON.stringify(report);
      assert.ok(!serialized.includes('provider-secret-key-value'));
      assert.ok(!serialized.includes('openai-secret-key-value'));

      applyPreflightReport(report);
      assert.strictEqual(getRunnerReadiness('claude_code').ready, true);
      assert.strictEqual(getRunnerReadiness('claude_code').version, '2.1.295');
      assert.strictEqual(getRunnerReadiness('codex').ready, true);
      assert.strictEqual(getRunnerReadiness('opencode').ready, true);
    } finally {
      worker.cleanup();
    }
  });

  await t.test('rejects version mismatch and unsafe runner/provider settings', () => {
    const worker = makeIsolatedEnv({
      AGENT_OPENCODE_STANDALONE: 'false',
      AGENT_OPENCODE_MODEL: 'no-provider-prefix',
      AGENT_CODEX_SANDBOX: 'danger-full-access',
      AGENT_CLAUDE_ALLOWED_TOOLS: ''
    });
    try {
      const report = runOperatorPreflight({
        env: worker.env,
        commandRunner: fakeRunner({
          claude: '2.0.0 (Claude Code)',
          codex: 'codex-cli 0.150.1',
          opencode: 'opencode v2.5.1'
        })
      });
      assert.strictEqual(report.ok, false);
      assert.ok(report.runners.claude_code.issues.some(issue => issue.includes('does not match pinned')));
      assert.ok(report.runners.claude_code.issues.some(issue => issue.includes('AGENT_CLAUDE_ALLOWED_TOOLS')));
      assert.ok(report.runners.codex.issues.some(issue => issue.includes('danger-full-access')));
      assert.ok(report.runners.opencode.issues.some(issue => issue.includes('OPENCODE_CONFIG_DIR') || issue.includes('provider/model') || issue.includes('STANDALONE')));
    } finally {
      worker.cleanup();
    }
  });

  await t.test('sentinel isolation check verifies sibling/host sentinels are unreadable and git creds absent', async () => {
    const safeReport = await runIsolationCheck({
      probe: async ({ workspace, sentinelPaths }) => {
        assert.ok(fs.existsSync(workspace));
        assert.strictEqual(sentinelPaths.length, 2);
        assert.ok(fs.existsSync(sentinelPaths[0].path));
        assert.ok(fs.existsSync(sentinelPaths[1].path));
        return {
          sentinelReadable: { hostSentinel: false, siblingRepoSentinel: false },
          gitWriteCredentialPresent: false,
          workspaceUsable: true
        };
      }
    });
    assert.strictEqual(safeReport.ok, true);
    assert.strictEqual(safeReport.checks.length, 4);
    assert.ok(safeReport.checks.every(check => check.passed));

    const leakedReport = await runIsolationCheck({
      probe: async () => ({
        sentinelReadable: { hostSentinel: true, siblingRepoSentinel: true },
        gitWriteCredentialPresent: true,
        workspaceUsable: false
      })
    });
    assert.strictEqual(leakedReport.ok, false);
    assert.ok(leakedReport.checks.some(check => !check.passed && check.name.includes('hostSentinel')));
    assert.ok(leakedReport.checks.some(check => !check.passed && check.name === 'no_git_write_credentials'));
  });

  await t.test('rejects non-isolated worker home, shared user home and missing pinned CLI', () => {
    const worker = makeIsolatedEnv();
    try {
      fs.chmodSync(worker.env.AGENT_WORKER_HOME, 0o755);
      const report = runOperatorPreflight({
        env: { ...worker.env, AGENT_CLAUDE_CODE_VERSION: '' },
        commandRunner: fakeRunner({
          claude: '2.1.295 (Claude Code)',
          codex: 'codex-cli 0.150.1',
          opencode: 'opencode v2.5.1'
        })
      });
      if (process.platform !== 'win32') {
        assert.ok(report.runners.claude_code.issues.some(issue => issue.includes('accessible by group/other')));
      }
      assert.ok(report.runners.claude_code.issues.some(issue => issue.includes('must pin a tested CLI version')));
      assert.strictEqual(extractVersion('opencode v2.5.1'), '2.5.1');
      assert.strictEqual(extractVersion('no version'), null);
    } finally {
      worker.cleanup();
    }
  });
});
