import { validateRunnerAdapter } from './runnerContract.js';

const adapters = new Map();

export function registerRunnerAdapter(adapter) {
  validateRunnerAdapter(adapter);
  adapters.set(adapter.id, adapter);
  return adapter;
}

export function getRunnerAdapter(runnerId) {
  return adapters.get(runnerId) || null;
}

export function hasRunnerAdapter(runnerId) {
  return adapters.has(runnerId);
}

export function clearRunnerAdapters() {
  adapters.clear();
}
