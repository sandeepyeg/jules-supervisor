import '../src/core/env.js';
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { checkOpenApiResponseFixtures } from '../src/agent/openapiContractCheck.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const generator = path.join(repoRoot, 'scripts', 'create-synthetic-permit-repo.js');

test('M5 synthetic permit fixture generator creates a deterministic contract-mismatch scenario without external mutation', () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'm5-synthetic-fixture-'));
  const target = path.join(parent, 'synthetic-permit-app');
  try {
    const output = execFileSync(process.execPath, [generator, target], {
      cwd: repoRoot,
      encoding: 'utf8',
      windowsHide: true
    });
    const summary = JSON.parse(output.slice(output.indexOf('{')));
    assert.strictEqual(summary.ok, true);
    assert.strictEqual(summary.externalMutation, false);
    assert.deepStrictEqual(summary.branches, ['main', 'feature/phase-10']);
    assert.match(summary.baseCommit, /^[0-9a-f]{40}$/);
    for (const file of ['package.json', 'README.md', 'src/form.js', 'test.js', 'openapi.json', 'fixtures/api-responses.json']) {
      assert.ok(fs.existsSync(path.join(target, file)), `expected ${file}`);
    }

    const git = args => execFileSync('git', args, {
      cwd: target,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    }).trim();
    assert.strictEqual(git(['rev-parse', 'HEAD']), summary.baseCommit);
    assert.strictEqual(git(['rev-parse', 'feature/phase-10']), summary.baseCommit);

    // Ordinary unit test passes at base.
    const testOutput = execFileSync(process.execPath, ['test.js'], {
      cwd: target,
      encoding: 'utf8',
      windowsHide: true
    });
    assert.match(testOutput, /synthetic permit unit test passed/);

    // Base response fixture intentionally fails the independent OpenAPI contract check.
    const baseContract = checkOpenApiResponseFixtures({
      cwd: target,
      specPath: 'openapi.json',
      fixturePaths: ['fixtures/api-responses.json']
    });
    assert.strictEqual(baseContract.ok, false);
    assert.ok(baseContract.errors.some(error => error.includes('contactPreference')));

    // Corrected fixture (human follow-up candidate) passes the contract check.
    fs.writeFileSync(
      path.join(target, 'fixtures/api-responses.json'),
      JSON.stringify({
        responses: [{
          method: 'post',
          path: '/permits',
          status: 201,
          body: { permitType: 'residential', contactPreference: 'email' }
        }]
      }, null, 2)
    );
    const correctedContract = checkOpenApiResponseFixtures({
      cwd: target,
      specPath: 'openapi.json',
      fixturePaths: ['fixtures/api-responses.json']
    });
    assert.strictEqual(correctedContract.ok, true);
    assert.strictEqual(correctedContract.checkedResponses, 1);

    // Generator refuses a non-empty target (no accidental overwrite).
    const nonEmpty = fs.mkdtempSync(path.join(os.tmpdir(), 'm5-nonempty-'));
    try {
      fs.writeFileSync(path.join(nonEmpty, 'existing.txt'), 'keep');
      assert.throws(
        () => execFileSync(process.execPath, [generator, nonEmpty], {
          cwd: repoRoot,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true
        }),
        /Target directory is not empty/
      );
      assert.strictEqual(fs.readFileSync(path.join(nonEmpty, 'existing.txt'), 'utf8'), 'keep');
    } finally {
      fs.rmSync(nonEmpty, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});
