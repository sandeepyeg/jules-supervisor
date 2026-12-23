import crypto from 'node:crypto';
import fs from 'fs';

const profileRegistry = new Map();

function profileKey(profile) {
  return `${profile.id}@${profile.version}`;
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      sorted[key] = canonicalize(value[key]);
    }
    return sorted;
  }
  return value;
}

/**
 * Binds stored check evidence to the exact trusted definition that produced it.
 */
export function computeCheckDefinitionDigest(check) {
  const normalized = {
    checkKey: check.checkKey,
    type: check.type,
    required: check.required !== false
  };
  for (const key of Object.keys(check).sort()) {
    if (['checkKey', 'type', 'required'].includes(key)) continue;
    normalized[key] = check[key];
  }
  const canonical = JSON.stringify(canonicalize(normalized));
  return `sha256:${crypto.createHash('sha256').update(canonical).digest('hex')}`;
}

function normalizeCheckDefinition(check, index) {
  if (!check || typeof check !== 'object') {
    throw new Error(`Check definition #${index + 1} must be an object`);
  }
  const checkKey = typeof check.checkKey === 'string' && check.checkKey.trim()
    ? check.checkKey.trim()
    : null;
  if (!checkKey) throw new Error(`Check definition #${index + 1} requires checkKey`);
  const type = check.type || 'command';
  if (!['command', 'openapi', 'behavior'].includes(type)) {
    throw new Error(`Unsupported check type "${type}" for ${checkKey}`);
  }
  const normalized = {
    checkKey,
    type,
    required: check.required !== false
  };
  if (type === 'command') {
    if (typeof check.command !== 'string' || !check.command.trim()) {
      throw new Error(`Command check ${checkKey} requires a command`);
    }
    normalized.command = check.command.trim();
    normalized.args = Array.isArray(check.args) ? check.args.map(String) : [];
    normalized.timeoutMs = Number.isFinite(check.timeoutMs) ? check.timeoutMs : 120000;
  } else if (type === 'openapi') {
    normalized.specPath = check.specPath || 'openapi.json';
    normalized.fixtures = Array.isArray(check.fixtures)
      ? check.fixtures.map(String)
      : (check.fixtures ? [String(check.fixtures)] : ['fixtures/api-responses.json']);
  } else if (type === 'behavior') {
    if (typeof check.modulePath !== 'string' || !check.modulePath.trim()) {
      throw new Error(`Behavior check ${checkKey} requires modulePath`);
    }
    if (typeof check.exportName !== 'string' || !check.exportName.trim()) {
      throw new Error(`Behavior check ${checkKey} requires exportName`);
    }
    if (!Array.isArray(check.cases) || check.cases.length === 0) {
      throw new Error(`Behavior check ${checkKey} requires a non-empty cases array`);
    }
    normalized.modulePath = check.modulePath.trim();
    normalized.exportName = check.exportName.trim();
    normalized.runtime = typeof check.runtime === 'string' && check.runtime.trim() ? check.runtime.trim() : 'node';
    normalized.timeoutMs = Number.isFinite(check.timeoutMs) ? check.timeoutMs : 60000;
    normalized.cases = check.cases.map((testCase, caseIndex) => {
      if (!testCase || typeof testCase !== 'object' || Array.isArray(testCase)) {
        throw new Error(`Behavior check ${checkKey} case #${caseIndex + 1} must be an object`);
      }
      const args = testCase.args === undefined ? [] : testCase.args;
      if (!Array.isArray(args)) throw new Error(`Behavior check ${checkKey} case #${caseIndex + 1} args must be an array`);
      if (!Object.hasOwn(testCase, 'expected')) {
        throw new Error(`Behavior check ${checkKey} case #${caseIndex + 1} requires expected`);
      }
      const normalizedCase = {
        ...(typeof testCase.name === 'string' && testCase.name.trim() ? { name: testCase.name.trim() } : {}),
        args,
        expected: testCase.expected
      };
      if (testCase.fixture !== undefined) {
        const fixture = testCase.fixture;
        if (!fixture || typeof fixture !== 'object' || Array.isArray(fixture) || typeof fixture.file !== 'string' || !fixture.file.trim()) {
          throw new Error(`Behavior check ${checkKey} case #${caseIndex + 1} fixture must include a file path`);
        }
        normalizedCase.fixture = {
          file: fixture.file.trim(),
          method: typeof fixture.method === 'string' && fixture.method.trim() ? fixture.method.trim() : 'get',
          path: typeof fixture.path === 'string' ? fixture.path : '',
          status: Number.isInteger(fixture.status) ? fixture.status : 200
        };
      }
      return normalizedCase;
    });
  }
  return normalized;
}

export function normalizeCheckProfileDefinition(definition, profile) {
  if (!definition || typeof definition !== 'object') {
    throw new Error('Check profile definition must be an object');
  }
  if (!Array.isArray(definition.checks) || definition.checks.length === 0) {
    throw new Error('Check profile definition requires a non-empty checks array');
  }
  const checks = definition.checks.map(normalizeCheckDefinition);
  const keys = new Set();
  for (const check of checks) {
    if (keys.has(check.checkKey)) {
      throw new Error(`Duplicate checkKey "${check.checkKey}" in check profile`);
    }
    keys.add(check.checkKey);
  }
  return {
    id: profile?.id || definition.id || 'default',
    version: profile?.version || definition.version || 1,
    checks
  };
}

export function registerCheckProfileDefinition(definition) {
  const normalized = normalizeCheckProfileDefinition(definition, definition);
  profileRegistry.set(`${normalized.id}@${normalized.version}`, normalized);
  return normalized;
}

export function clearCheckProfileDefinitions() {
  profileRegistry.clear();
}

function builtInDefinition(profile, env) {
  const testCommand = env.AGENT_CHECK_TEST_COMMAND || 'npm';
  const testArgs = env.AGENT_CHECK_TEST_ARGS
    ? env.AGENT_CHECK_TEST_ARGS.split(/\s+/).filter(Boolean)
    : ['test'];
  const fixtures = env.AGENT_OPENAPI_FIXTURES
    ? env.AGENT_OPENAPI_FIXTURES.split(',').map(item => item.trim()).filter(Boolean)
    : ['fixtures/api-responses.json'];
  const checks = [
    {
      checkKey: 'tests',
      type: 'command',
      required: true,
      command: testCommand,
      args: testArgs,
      timeoutMs: 120000
    },
    {
      checkKey: 'api-contract',
      type: 'openapi',
      required: true,
      specPath: env.AGENT_OPENAPI_SPEC || 'openapi.json',
      fixtures
    }
  ];
  if (env.AGENT_BEHAVIOR_MODULE && env.AGENT_BEHAVIOR_CASES_JSON) {
    let cases;
    try {
      cases = JSON.parse(env.AGENT_BEHAVIOR_CASES_JSON);
    } catch (error) {
      throw new Error(`AGENT_BEHAVIOR_CASES_JSON is invalid: ${error.message}`);
    }
    checks.push({
      checkKey: env.AGENT_BEHAVIOR_CHECK_KEY || 'runtime-behavior',
      type: 'behavior',
      required: env.AGENT_BEHAVIOR_REQUIRED !== 'false',
      modulePath: env.AGENT_BEHAVIOR_MODULE,
      exportName: env.AGENT_BEHAVIOR_EXPORT || 'default',
      cases,
      timeoutMs: Number(env.AGENT_BEHAVIOR_TIMEOUT_MS) || 60000
    });
  }
  return {
    id: profile.id,
    version: profile.version,
    checks
  };
}

export function getCheckProfileDefinition(profile, {
  env = process.env,
  overrides = null
} = {}) {
  if (!profile || typeof profile !== 'object' || typeof profile.id !== 'string' || profile.id.trim() === '') {
    throw new Error('Task contract is missing a valid checkProfile');
  }
  if (profile.version === undefined || profile.version === null || profile.version === '') {
    throw new Error(`Check profile "${profile.id}" is missing a version`);
  }
  const normalizedProfile = { id: profile.id.trim(), version: profile.version };
  const key = profileKey(normalizedProfile);
  if (overrides && overrides[key]) {
    return normalizeCheckProfileDefinition(overrides[key], normalizedProfile);
  }
  if (profileRegistry.has(key)) {
    return profileRegistry.get(key);
  }
  if (env.AGENT_CHECK_PROFILES_JSON) {
    const raw = String(env.AGENT_CHECK_PROFILES_JSON).trim();
    let parsed;
    try {
      const jsonText = raw.startsWith('{') ? raw : fs.readFileSync(raw, 'utf8');
      parsed = JSON.parse(jsonText);
    } catch (error) {
      throw new Error(`AGENT_CHECK_PROFILES_JSON is invalid: ${error.message}`);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('AGENT_CHECK_PROFILES_JSON must be a JSON object of check profile definitions');
    }
    const candidate = parsed[key] || parsed[normalizedProfile.id];
    if (!candidate) {
      throw new Error(`Check profile "${key}" is not defined in AGENT_CHECK_PROFILES_JSON`);
    }
    return normalizeCheckProfileDefinition(candidate, normalizedProfile);
  }
  return normalizeCheckProfileDefinition(builtInDefinition(normalizedProfile, env), normalizedProfile);
}
