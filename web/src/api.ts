import type {
  DiffManifest,
  ExternalPullRequest,
  IssueImportResult,
  IssueSummary,
  PlanningEpic,
  PlanningItem,
  Publication,
  PublicationPolicy,
  RepositoryDefaults,
  RepositoryMemoryEntry,
  RepositorySettings,
  RepositorySourceOptions,
  ReviewGate,
  ReviewState,
  RoutingSettings,
  RunEvent,
  RunSummary,
  TaskContract
} from './types';

const PORTAL_KEY_STORAGE = 'agent_supervisor_portal_key';

export function getPortalKey(): string {
  if (typeof window === 'undefined') return '';
  return window.sessionStorage.getItem(PORTAL_KEY_STORAGE) || '';
}

export function setPortalKey(value: string) {
  if (typeof window === 'undefined') return;
  if (value.trim()) window.sessionStorage.setItem(PORTAL_KEY_STORAGE, value.trim());
  else window.sessionStorage.removeItem(PORTAL_KEY_STORAGE);
  for (const listener of portalKeyListeners) listener();
}

const portalKeyListeners = new Set<() => void>();

export function subscribePortalKey(listener: () => void) {
  portalKeyListeners.add(listener);
  return () => portalKeyListeners.delete(listener);
}

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null) {
  unauthorizedHandler = handler;
}

export class ApiError extends Error {
  status: number;
  code: string;
  details?: Record<string, unknown>;
  errors?: string[];

  constructor(message: string, status: number, code: string, details?: Record<string, unknown>, errors?: string[]) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.errors = errors;
  }
}

async function apiRequest<T>(path: string, options: { method?: string; body?: unknown; auth?: boolean; signal?: AbortSignal } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.auth !== false) {
    const key = getPortalKey();
    if (key) headers['x-portal-key'] = key;
  }
  const response = await fetch(`/api${path}`, {
    method: options.method || 'GET',
    headers,
    signal: options.signal,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined
  });
  let payload: any = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    if (response.status === 401 && unauthorizedHandler) unauthorizedHandler();
    throw new ApiError(
      payload?.error || `Request failed with status ${response.status}`,
      response.status,
      payload?.code || 'API_ERROR',
      payload?.details,
      payload?.errors
    );
  }
  return payload as T;
}

async function apiTextRequest(path: string, { signal }: { signal?: AbortSignal } = {}): Promise<string> {
  const headers: Record<string, string> = {};
  const key = getPortalKey();
  if (key) headers['x-portal-key'] = key;
  const response = await fetch(`/api${path}`, { method: 'GET', headers, signal });
  const text = await response.text();
  if (!response.ok) {
    let payload: any = null;
    try { payload = JSON.parse(text); } catch { payload = null; }
    throw new ApiError(
      payload?.error || `Request failed with status ${response.status}`,
      response.status,
      payload?.code || 'API_ERROR',
      payload?.details,
      payload?.errors
    );
  }
  return text;
}

export const api = {
  listRepositories(options: { signal?: AbortSignal } = {}) {
    return apiRequest<{ repositories: RepositorySettings[] }>('/repositories', { signal: options.signal });
  },
  getRepositoryDefaults(repositoryId: string, options: { signal?: AbortSignal } = {}) {
    return apiRequest<{ defaults: RepositoryDefaults }>(
      `/repositories/${encodeURIComponent(repositoryId)}/defaults`,
      { signal: options.signal }
    );
  },
  getRunnerSettings(repositoryId: string, options: { signal?: AbortSignal } = {}) {
    return apiRequest<{ settings: RepositorySettings }>(`/repositories/${encodeURIComponent(repositoryId)}/runner-settings`, { signal: options.signal });
  },
  updateRunnerSettings(repositoryId: string, body: { enabledRunners: string[]; defaultRunner: string }) {
    return apiRequest<{ settings: RepositorySettings }>(
      `/repositories/${encodeURIComponent(repositoryId)}/runner-settings`,
      { method: 'PUT', body }
    );
  },
  updatePublicationSettings(repositoryId: string, body: { allowedBaseBranches: string[] }) {
    return apiRequest<{ settings: PublicationPolicy }>(
      `/repositories/${encodeURIComponent(repositoryId)}/publication-settings`,
      { method: 'PUT', body }
    );
  },
  getRoutingSettings(repositoryId: string, options: { signal?: AbortSignal } = {}) {
    return apiRequest<{ settings: RoutingSettings }>(
      `/repositories/${encodeURIComponent(repositoryId)}/routing-settings`,
      { signal: options.signal }
    );
  },
  updateRoutingSettings(repositoryId: string, body: { mode: string; policy: Record<string, unknown> }) {
    return apiRequest<{ settings: RoutingSettings }>(
      `/repositories/${encodeURIComponent(repositoryId)}/routing-settings`,
      { method: 'PUT', body }
    );
  },
  getRepositoryMemory(repositoryId: string, options: { signal?: AbortSignal } = {}) {
    return apiRequest<{ entries: RepositoryMemoryEntry[] }>(
      `/repositories/${encodeURIComponent(repositoryId)}/memory`,
      { signal: options.signal }
    );
  },
  getRepositorySourceOptions(repositoryId: string, options: { signal?: AbortSignal } = {}) {
    return apiRequest<{ options: RepositorySourceOptions }>(
      `/repositories/${encodeURIComponent(repositoryId)}/source-options`,
      { signal: options.signal }
    );
  },
  addRepositoryMemory(repositoryId: string, body: { kind: string; content: string }) {
    return apiRequest<{ entry: RepositoryMemoryEntry }>(
      `/repositories/${encodeURIComponent(repositoryId)}/memory`,
      { method: 'POST', body }
    );
  },
  deleteRepositoryMemory(repositoryId: string, id: number) {
    return apiRequest<{ ok: boolean }>(
      `/repositories/${encodeURIComponent(repositoryId)}/memory/${id}`,
      { method: 'DELETE' }
    );
  },
  verifyRepository(repositoryId: string) {
    return apiRequest<{ repository: Record<string, unknown> }>(
      `/repositories/${encodeURIComponent(repositoryId)}/verify-github`,
      { method: 'POST' }
    );
  },
  previewIssue(repositoryId: string, body: Record<string, unknown>) {
    return apiRequest<{ preview: { title: string; body: string; labels: string[]; acceptanceCriteria: string[]; explicitPublishRequired: boolean } }>(
      `/repositories/${encodeURIComponent(repositoryId)}/issues/preview`,
      { method: 'POST', body }
    );
  },
  createIssue(repositoryId: string, body: Record<string, unknown>) {
    return apiRequest<{ issue: IssueSummary; issueReference: string; snapshot: Record<string, unknown> }>(
      `/repositories/${encodeURIComponent(repositoryId)}/issues`,
      { method: 'POST', body }
    );
  },
  importIssue(repositoryId: string, body: Record<string, unknown>) {
    return apiRequest<IssueImportResult>(
      `/repositories/${encodeURIComponent(repositoryId)}/issues/import`,
      { method: 'POST', body }
    );
  },
  fetchIssueSnapshot(repositoryId: string, issueNumber: number) {
    return apiRequest<{ issue: IssueSummary; acceptanceCriteria: string[] }>(
      `/repositories/${encodeURIComponent(repositoryId)}/issues/snapshot`,
      { method: 'POST', body: { issueNumber } }
    );
  },
  getPlanningBoard(repositoryId: string) {
    const query = new URLSearchParams({ repositoryId });
    return apiRequest<{ repositoryId: string; epics: PlanningEpic[] }>(`/planning/board?${query.toString()}`);
  },
  createPlanningEpic(repositoryId: string, body: { title: string; description?: string }) {
    return apiRequest<{ epic: PlanningEpic }>('/planning/epics', {
      method: 'POST',
      body: { repositoryId, ...body }
    });
  },
  updatePlanningEpic(epicId: number, body: Record<string, unknown>) {
    return apiRequest<{ epic: PlanningEpic }>(`/planning/epics/${epicId}`, { method: 'PATCH', body });
  },
  createPlanningItem(epicId: number, body: Record<string, unknown>) {
    return apiRequest<{ item: PlanningItem }>(`/planning/epics/${epicId}/items`, { method: 'POST', body });
  },
  updatePlanningItem(itemId: number, body: Record<string, unknown>) {
    return apiRequest<{ item: PlanningItem }>(`/planning/items/${itemId}`, { method: 'PATCH', body });
  },
  addPlanningDependency(itemId: number, dependsOnItemId: number) {
    return apiRequest<{ item: PlanningItem }>(`/planning/items/${itemId}/dependencies`, {
      method: 'POST',
      body: { dependsOnItemId }
    });
  },
  removePlanningDependency(itemId: number, dependsOnItemId: number) {
    return apiRequest<{ item: PlanningItem }>(`/planning/items/${itemId}/dependencies/${dependsOnItemId}`, {
      method: 'DELETE'
    });
  },
  startPlanningItemRun(itemId: number, body: { actor?: string; runnerSelection?: { runnerId?: string } | null } = {}) {
    return apiRequest<{ item: PlanningItem; run: RunSummary }>(`/planning/items/${itemId}/start-run`, {
      method: 'POST',
      body
    });
  },
  inspectPullRequest(repositoryId: string, prNumber: number) {
    return apiRequest<{ pullRequest: ExternalPullRequest }>(
      `/repositories/${encodeURIComponent(repositoryId)}/pulls/${prNumber}`
    );
  },
  launchRun(body: {
    task: TaskContract;
    runnerSelection?: { runnerId?: string } | null;
    attempt?: number;
    parentRunId?: number | null;
    launchKey?: string | null;
  }) {
    return apiRequest<{ run: RunSummary }>('/runs', { method: 'POST', body });
  },
  listRuns(repositoryId: string, params: { status?: string; limit?: number; offset?: number; signal?: AbortSignal } = {}) {
    const query = new URLSearchParams({ repositoryId });
    if (params.status) query.set('status', params.status);
    if (params.limit) query.set('limit', String(params.limit));
    if (params.offset) query.set('offset', String(params.offset));
    return apiRequest<{
      repositoryId: string;
      runs: RunSummary[];
      pagination: { limit: number; offset: number; total: number; nextOffset: number | null };
    }>(`/runs?${query.toString()}`, { signal: params.signal });
  },
  getRun(runId: number, repositoryId: string, options: { signal?: AbortSignal } = {}) {
    const query = new URLSearchParams({ repositoryId });
    return apiRequest<{ run: RunSummary; review?: ReviewState }>(`/runs/${runId}?${query.toString()}`, { signal: options.signal });
  },
  getRunReview(runId: number, repositoryId: string, options: { signal?: AbortSignal } = {}) {
    const query = new URLSearchParams({ repositoryId });
    return apiRequest<{ review: ReviewState }>(`/runs/${runId}/review?${query.toString()}`, { signal: options.signal });
  },
  getRunDiff(runId: number, repositoryId: string, options: { signal?: AbortSignal } = {}) {
    const query = new URLSearchParams({ repositoryId });
    return apiRequest<DiffManifest>(`/runs/${runId}/diff?${query.toString()}`, { signal: options.signal });
  },
  getRunDiffFull(runId: number, repositoryId: string, options: { signal?: AbortSignal } = {}) {
    const query = new URLSearchParams({ repositoryId });
    return apiTextRequest(`/runs/${runId}/diff/full?${query.toString()}`, { signal: options.signal });
  },
  getRunEvents(runId: number, repositoryId: string, params: { limit?: number; offset?: number; signal?: AbortSignal } = {}) {
    const query = new URLSearchParams({ repositoryId });
    if (params.limit) query.set('limit', String(params.limit));
    if (params.offset) query.set('offset', String(params.offset));
    return apiRequest<{
      runId: number;
      events: RunEvent[];
      pagination: { limit: number; offset: number; total: number; nextOffset: number | null };
    }>(`/runs/${runId}/events?${query.toString()}`, { signal: params.signal });
  },
  verifyRun(runId: number, repositoryId: string, options: { signal?: AbortSignal } = {}) {
    const query = new URLSearchParams({ repositoryId });
    return apiRequest<{ run: RunSummary; gate: ReviewGate }>(`/runs/${runId}/verify?${query.toString()}`, { method: 'POST', body: {}, signal: options.signal });
  },
  approveRun(runId: number, repositoryId: string, actor: string, options: { signal?: AbortSignal } = {}) {
    const query = new URLSearchParams({ repositoryId });
    return apiRequest<{ run: RunSummary; gate: ReviewGate; approval: Record<string, unknown> }>(
      `/runs/${runId}/approve?${query.toString()}`,
      { method: 'POST', body: { actor }, signal: options.signal }
    );
  },
  publishRun(runId: number, repositoryId: string, body: Record<string, unknown>, options: { signal?: AbortSignal } = {}) {
    const query = new URLSearchParams({ repositoryId });
    return apiRequest<{ publication: Publication; reconciled: boolean; gate: ReviewGate }>(
      `/runs/${runId}/publish?${query.toString()}`,
      { method: 'POST', body, signal: options.signal }
    );
  },
  getPublication(runId: number, repositoryId: string, refresh = false, options: { signal?: AbortSignal } = {}) {
    const query = new URLSearchParams({ repositoryId });
    if (refresh) query.set('refresh', 'true');
    return apiRequest<{ publication: Publication | null }>(`/runs/${runId}/publication?${query.toString()}`, { signal: options.signal });
  },
  cancelRun(runId: number, repositoryId: string, reason = 'cancelled_by_operator', options: { signal?: AbortSignal } = {}) {
    const query = new URLSearchParams({ repositoryId });
    return apiRequest<{ run: RunSummary; alreadyCancelled: boolean; cancellationRequested: boolean }>(
      `/runs/${runId}/cancel?${query.toString()}`,
      { method: 'POST', body: { reason }, signal: options.signal }
    );
  },
  reconcileRun(runId: number, repositoryId: string, body: { actor: string; action: 'retry' | 'fail' | 'cancel'; note?: string }, options: { signal?: AbortSignal } = {}) {
    const query = new URLSearchParams({ repositoryId });
    return apiRequest<{ run: RunSummary }>(`/runs/${runId}/reconcile?${query.toString()}`, { method: 'POST', body, signal: options.signal });
  },
  followUpRun(runId: number, repositoryId: string, body: { humanResponse: string; actor: string; runnerSelection?: { runnerId?: string } | null }, options: { signal?: AbortSignal } = {}) {
    const query = new URLSearchParams({ repositoryId });
    return apiRequest<{ run: RunSummary }>(`/runs/${runId}/follow-up?${query.toString()}`, { method: 'POST', body, signal: options.signal });
  }
};
