import '../src/core/env.js';
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath, pathToFileURL } from 'url';
import { checkOpenApiResponseFixtures } from '../src/agent/openapiContractCheck.js';
import { runCheckDefinition } from '../src/agent/checks.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const generator = path.join(repoRoot, 'scripts', 'create-synthetic-permit-repo.js');

const behaviorCheck = {
  checkKey: 'runtime-behavior',
  type: 'behavior',
  required: true,
  modulePath: 'src/form.js',
  exportName: 'buildPermitResponse',
  cases: [
    {
      name: 'residential default',
      args: ['residential'],
      expected: { permitType: 'residential', contactPreference: 'email' },
      fixture: { file: 'fixtures/api-responses.json', method: 'post', path: '/permits', status: 201 }
    }
  ]
};

async function importFormModule(target, tag) {
  const moduleUrl = `${pathToFileURL(path.join(target, 'src/form.js')).href}?${tag}-${Date.now()}`;
  return await import(moduleUrl);
}

function writeResponseFixture(target, body) {
  fs.writeFileSync(
    path.join(target, 'fixtures/api-responses.json'),
    JSON.stringify({
      responses: [{
        method: 'post',
        path: '/permits',
        status: 201,
        body
      }]
    }, null, 2)
  );
}

test('synthetic permit fixture generator creates a deterministic contract-mismatch scenario without external mutation', async () => {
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

    // The base application output is what the base fixture records, and the
    // independent OpenAPI contract check intentionally rejects it.
    const baseForm = await importFormModule(target, 'base');
    const baseResponse = baseForm.buildPermitResponse('residential');
    assert.deepStrictEqual(baseResponse, { permitType: 'residential' });
    assert.strictEqual(Object.hasOwn(baseResponse, 'contactPreference'), false);
    const baseFixture = JSON.parse(
      fs.readFileSync(path.join(target, 'fixtures/api-responses.json'), 'utf8')
    );
    assert.deepStrictEqual(baseFixture.responses[0].body, baseResponse);
    const baseContract = checkOpenApiResponseFixtures({
      cwd: target,
      specPath: 'openapi.json',
      fixturePaths: ['fixtures/api-responses.json']
    });
    assert.strictEqual(baseContract.ok, false);
    assert.ok(baseContract.errors.some(error => error.includes('contactPreference')));

    // The verifier-owned behavior check calls the real function, not just the
    // saved fixture, so the base form output is rejected as behavior mismatch.
    const baseBehavior = await runCheckDefinition(behaviorCheck, { workspace: target, env: process.env });
    assert.strictEqual(baseBehavior.status, 'failed');
    assert.ok(baseBehavior.logExcerpt.includes('behavior mismatch'));
    assert.ok(baseBehavior.logExcerpt.includes('contactPreference'));

    // Simulate the corrected human follow-up candidate: the application
    // function now returns both required fields and its real output is what
    // the response fixture records and the contract check validates.
    fs.writeFileSync(
      path.join(target, 'src/form.js'),
      [
        "export function buildPermitResponse(permitType = 'residential', contactPreference = 'email') {",
        '  return { permitType, contactPreference };',
        '}',
        ''
      ].join('\n')
    );
    const correctedForm = await importFormModule(target, 'corrected');
    const correctedResponse = correctedForm.buildPermitResponse('residential');
    assert.deepStrictEqual(correctedResponse, {
      permitType: 'residential',
      contactPreference: 'email'
    });
    assert.deepStrictEqual(Object.keys(correctedResponse).sort(), ['contactPreference', 'permitType']);
    assert.ok(['residential', 'commercial'].includes(correctedResponse.permitType));
    assert.ok(['email', 'phone'].includes(correctedResponse.contactPreference));
    assert.notDeepStrictEqual(correctedResponse, baseResponse);

    // Write the fixture from the actual application output rather than an
    // unrelated hand-edited object; only the corrected app output can make
    // this fixture pass the contract check.
    writeResponseFixture(target, correctedResponse);
    const recordedFixture = JSON.parse(
      fs.readFileSync(path.join(target, 'fixtures/api-responses.json'), 'utf8')
    );
    assert.deepStrictEqual(recordedFixture.responses[0].body, correctedResponse);

    const correctedContract = checkOpenApiResponseFixtures({
      cwd: target,
      specPath: 'openapi.json',
      fixturePaths: ['fixtures/api-responses.json']
    });
    assert.strictEqual(correctedContract.ok, true);
    assert.strictEqual(correctedContract.checkedResponses, 1);

    // Behavior check now calls the corrected function, asserts expected fields,
    // and compares actual output with the recorded fixture.
    const correctedBehavior = await runCheckDefinition(behaviorCheck, { workspace: target, env: process.env });
    assert.strictEqual(correctedBehavior.status, 'passed');
    assert.match(correctedBehavior.logExcerpt, /behavior check passed/i);

    // A corrected function with a stale fixture must fail the behavior check
    // even though its return value is behaviorally correct.
    writeResponseFixture(target, baseResponse);
    const staleFixtureBehavior = await runCheckDefinition(behaviorCheck, { workspace: target, env: process.env });
    assert.strictEqual(staleFixtureBehavior.status, 'failed');
    assert.ok(staleFixtureBehavior.logExcerpt.includes('does not match fixture'));
    writeResponseFixture(target, correctedResponse);

    // A fixture-only change would not prove the application was corrected:
    // if the app still returns the base output, writing that output as the
    // fixture still fails the contract check.
    writeResponseFixture(target, baseResponse);
    const baseOutputAsUpdatedFixture = checkOpenApiResponseFixtures({
      cwd: target,
      specPath: 'openapi.json',
      fixturePaths: ['fixtures/api-responses.json']
    });
    assert.strictEqual(baseOutputAsUpdatedFixture.ok, false);
    assert.ok(baseOutputAsUpdatedFixture.errors.some(error => error.includes('contactPreference')));
    writeResponseFixture(target, correctedResponse);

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
