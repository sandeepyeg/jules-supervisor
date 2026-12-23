const BEHAVIOR_PROBE_SCRIPT = `
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const config = JSON.parse(process.argv[1] || '{}');
const root = fs.realpathSync(process.cwd());
function workspaceFile(relativePath) {
  const resolved = fs.realpathSync(path.resolve(root, relativePath));
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error('path escapes the verification workspace: ' + relativePath);
  }
  return resolved;
}

const moduleFile = workspaceFile(config.modulePath);
const mod = await import(pathToFileURL(moduleFile).href);
const fn = mod[config.exportName];
if (typeof fn !== 'function') {
  throw new Error('export ' + config.exportName + ' is not a function in ' + config.modulePath);
}

const errors = [];
for (const testCase of config.cases || []) {
  const label = testCase.name || config.exportName;
  let actual;
  try {
    actual = await fn(...(testCase.args || []));
  } catch (error) {
    errors.push(label + ': call threw: ' + (error?.message || String(error)));
    continue;
  }
  try {
    assert.deepStrictEqual(actual, testCase.expected);
    console.log('behavior ok: ' + label);
  } catch {
    errors.push(
      label + ': behavior mismatch\\nexpected: ' + JSON.stringify(testCase.expected) +
      '\\nactual:   ' + JSON.stringify(actual)
    );
    continue;
  }
  if (testCase.fixture) {
    const fixtureFile = workspaceFile(testCase.fixture.file);
    let fixtureData;
    try {
      fixtureData = JSON.parse(fs.readFileSync(fixtureFile, 'utf8'));
    } catch (error) {
      errors.push(label + ': fixture read failed: ' + (error?.message || String(error)));
      continue;
    }
    const responses = Array.isArray(fixtureData)
      ? fixtureData
      : (Array.isArray(fixtureData.responses) ? fixtureData.responses : []);
    const method = String(testCase.fixture.method || 'get').toLowerCase();
    const requestPath = testCase.fixture.path || '';
    const status = Number(testCase.fixture.status ?? 200);
    const entry = responses.find(item =>
      String(item?.method || 'get').toLowerCase() === method
      && item?.path === requestPath
      && Number(item?.status ?? 200) === status
    );
    if (!entry) {
      errors.push(label + ': fixture entry not found for ' + method.toUpperCase() + ' ' + requestPath + ' ' + status + ' in ' + testCase.fixture.file);
      continue;
    }
    try {
      assert.deepStrictEqual(actual, entry.body);
      console.log('fixture match ok: ' + label + ' -> ' + testCase.fixture.file);
    } catch {
      errors.push(
        label + ': actual output does not match fixture ' + testCase.fixture.file + '\\nexpected fixture: ' +
        JSON.stringify(entry.body) + '\\nactual output:   ' + JSON.stringify(actual)
      );
    }
  }
}

if (errors.length > 0) {
  for (const error of errors) console.error(error);
  process.exit(1);
}
`;

export function buildBehaviorProbeCommand(check) {
  const config = {
    modulePath: check.modulePath,
    exportName: check.exportName,
    cases: check.cases
  };
  return {
    command: check.runtime || 'node',
    args: ['--input-type=module', '-e', BEHAVIOR_PROBE_SCRIPT, JSON.stringify(config)],
    timeoutMs: check.timeoutMs || 60000
  };
}
