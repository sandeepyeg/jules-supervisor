import nodeFetch from 'node-fetch';

export function isTestMode(env = process.env) {
  return env.NODE_ENV === 'test' || env.JULES_SUPERVISOR_TEST === '1';
}

/**
 * Resolves the HTTP client for services. In test mode, an unexpected call
 * without an explicit __mockFetch interceptor fails fast instead of falling
 * through to real GitHub/AI/Jules network traffic.
 */
export function safeFetch(...args) {
  if (globalThis.__mockFetch) {
    return globalThis.__mockFetch(...args);
  }
  if (isTestMode()) {
    const url = args[0];
    throw new Error(`Unexpected outgoing HTTP fetch call intercepted in test mode: ${url}`);
  }
  return nodeFetch(...args);
}
