import fs from 'fs';
import path from 'path';

function resolveRef(spec, ref) {
  if (!ref || typeof ref !== 'string' || !ref.startsWith('#/')) return null;
  const parts = ref.slice(2).split('/').map(part => part.replace(/~1/g, '/').replace(/~0/g, '~'));
  let current = spec;
  for (const part of parts) {
    if (current === null || current === undefined) return null;
    current = current[part];
  }
  return current || null;
}

function dereference(spec, schema) {
  let current = schema;
  let depth = 0;
  while (current && current.$ref && depth < 10) {
    const resolved = resolveRef(spec, current.$ref);
    if (!resolved) return current;
    current = resolved;
    depth += 1;
  }
  return current;
}

function matchesType(value, type) {
  if (type === 'null') return value === null;
  if (type === 'array') return Array.isArray(value);
  if (type === 'integer') return Number.isInteger(value);
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (type === 'object') return value !== null && typeof value === 'object' && !Array.isArray(value);
  if (type === 'string') return typeof value === 'string';
  if (type === 'boolean') return typeof value === 'boolean';
  return true;
}

function validateSchema(spec, schemaInput, value, location, errors) {
  const schema = dereference(spec, schemaInput);
  if (!schema || typeof schema !== 'object') return;

  if (value === null && (schema.nullable === true || schema.type === 'null')) return;
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some(type => matchesType(value, type))) {
      errors.push(`${location}: expected ${types.join('|')}, received ${value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value}`);
      return;
    }
  }
  if (schema.enum && !schema.enum.some(item => Object.is(item, value))) {
    errors.push(`${location}: value ${JSON.stringify(value)} is not in enum`);
  }
  if (schema.allOf) {
    for (const sub of schema.allOf) validateSchema(spec, sub, value, location, errors);
  }
  if (schema.oneOf) {
    const matches = schema.oneOf.filter(sub => {
      const subErrors = [];
      validateSchema(spec, sub, value, location, subErrors);
      return subErrors.length === 0;
    });
    if (matches.length !== 1) errors.push(`${location}: value must match exactly one oneOf schema`);
  }
  if (schema.anyOf) {
    const matches = schema.anyOf.some(sub => {
      const subErrors = [];
      validateSchema(spec, sub, value, location, subErrors);
      return subErrors.length === 0;
    });
    if (!matches) errors.push(`${location}: value does not match any anyOf schema`);
  }

  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      errors.push(`${location}: string shorter than minLength ${schema.minLength}`);
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      errors.push(`${location}: string longer than maxLength ${schema.maxLength}`);
    }
    if (schema.pattern) {
      try {
        if (!new RegExp(schema.pattern).test(value)) errors.push(`${location}: string does not match pattern`);
      } catch {
        // ignore invalid pattern in fixture spec
      }
    }
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${location}: below minimum ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${location}: above maximum ${schema.maximum}`);
  }

  if (Array.isArray(value)) {
    if (schema.items) {
      value.forEach((item, index) => validateSchema(spec, schema.items, item, `${location}[${index}]`, errors));
    }
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      errors.push(`${location}: array shorter than minItems ${schema.minItems}`);
    }
  }

  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (!(key in value)) errors.push(`${location}.${key}: required property missing`);
      }
    }
    const properties = schema.properties || {};
    for (const [key, propValue] of Object.entries(value)) {
      if (properties[key]) {
        validateSchema(spec, properties[key], propValue, `${location}.${key}`, errors);
      } else if (schema.additionalProperties === false) {
        errors.push(`${location}.${key}: additional property is not allowed`);
      } else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
        validateSchema(spec, schema.additionalProperties, propValue, `${location}.${key}`, errors);
      }
    }
  }
}

function getResponseSchema(spec, operation, status) {
  const responses = operation.responses || {};
  const response = responses[String(status)] || responses.default;
  if (!response) return { error: `no response schema for status ${status}` };
  if (response.$ref) {
    const resolved = resolveRef(spec, response.$ref);
    if (resolved) return { schema: resolved.content?.['application/json']?.schema || resolved.schema || null, response: resolved };
  }
  const schema = response.content?.['application/json']?.schema || response.schema || null;
  return { schema, response };
}

function findOperation(spec, { method, path: requestPath }) {
  const paths = spec.paths || {};
  const pathItem = paths[requestPath];
  if (!pathItem) return null;
  return pathItem[String(method || 'get').toLowerCase()] || null;
}

/**
 * Validates JSON response fixtures against an OpenAPI 3 / Swagger 2 JSON spec.
 * This is intentionally dependency-free and deterministic for publication gate checks.
 */
function resolveWorkspaceFile(cwd, filename) {
  try {
    const root = fs.realpathSync(cwd);
    const file = fs.realpathSync(path.resolve(root, filename));
    return file.startsWith(root + path.sep) && fs.statSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
}

export function checkOpenApiResponseFixtures({
  specPath,
  fixturePaths,
  cwd
}) {
  const errors = [];
  const resolvedSpecPath = resolveWorkspaceFile(cwd, specPath);
  if (!resolvedSpecPath) {
    return {
      ok: false,
      checkedResponses: 0,
      errors: [`OpenAPI spec not found: ${specPath}`]
    };
  }
  let spec;
  try {
    spec = JSON.parse(fs.readFileSync(resolvedSpecPath, 'utf8'));
  } catch (error) {
    return {
      ok: false,
      checkedResponses: 0,
      errors: [`OpenAPI spec is not valid JSON: ${error.message}`]
    };
  }
  if (!spec || typeof spec !== 'object' || !spec.paths) {
    return {
      ok: false,
      checkedResponses: 0,
      errors: ['OpenAPI spec is missing paths']
    };
  }

  const paths = Array.isArray(fixturePaths) ? fixturePaths : [fixturePaths];
  let checkedResponses = 0;
  for (const fixturePath of paths) {
    const resolvedFixturePath = resolveWorkspaceFile(cwd, fixturePath);
    if (!resolvedFixturePath) {
      errors.push(`Response fixture not found: ${fixturePath}`);
      continue;
    }
    let fixtureData;
    try {
      fixtureData = JSON.parse(fs.readFileSync(resolvedFixturePath, 'utf8'));
    } catch (error) {
      errors.push(`Response fixture ${fixturePath} is not valid JSON: ${error.message}`);
      continue;
    }
    const responses = Array.isArray(fixtureData)
      ? fixtureData
      : (Array.isArray(fixtureData.responses) ? fixtureData.responses : []);
    if (responses.length === 0) {
      errors.push(`Response fixture ${fixturePath} has no responses array`);
      continue;
    }
    for (let index = 0; index < responses.length; index += 1) {
      const fixture = responses[index];
      const label = `${fixturePath}[${index}] ${String(fixture.method || 'get').toUpperCase()} ${fixture.path || ''} ${fixture.status ?? 200}`;
      if (!fixture || typeof fixture !== 'object' || !fixture.path) {
        errors.push(`${label}: fixture requires path, method, status and body`);
        continue;
      }
      const operation = findOperation(spec, fixture);
      if (!operation) {
        errors.push(`${label}: operation not found in OpenAPI spec`);
        continue;
      }
      const { schema, error: schemaError } = getResponseSchema(spec, operation, fixture.status ?? 200);
      if (schemaError) {
        errors.push(`${label}: ${schemaError}`);
        continue;
      }
      if (!schema) {
        errors.push(`${label}: response has no JSON schema to check`);
        continue;
      }
      checkedResponses += 1;
      const before = errors.length;
      validateSchema(spec, schema, fixture.body, `${label} body`, errors);
      if (errors.length === before) {
        continue;
      }
    }
  }

  return {
    ok: errors.length === 0 && checkedResponses > 0,
    checkedResponses,
    errors: checkedResponses === 0 && errors.length === 0 ? ['No response fixtures were checked'] : errors
  };
}
