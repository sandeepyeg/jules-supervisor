import type {
  ExternalPullRequest,
  IssueImportResult,
  IssueSummary,
  PlanningEpic,
  PlanningItem,
  Publication,
  PublicationPolicy,
  RepositorySettings,
  ReviewGate,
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

async function apiRequest<T>(path: string, options: { method?: string; body?: unknown; auth?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.auth !== false) {
    const key = getPortalKey();
    if (key) headers['x-portal-key'] = key;
  }
  const response = await fetch(`/api${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined
  });
  let payload: any = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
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

export const api = {
  listRepositories() {
    return apiRequest<{ repositories: RepositorySettings[] }>('/repositories');
  },
  getRunnerSettings(repositoryId: string) {
    return apiRequest<{ settings: RepositorySettings }>(`/repositories/${encodeURIComponent(repositoryId)}/runner-settings`);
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
  launchRun(body: { task: TaskContract; runnerSelection?: { runnerId?: string } | null; attempt?: number }) {
    return apiRequest<{ run: RunSummary }>('/runs', { method: 'POST', body });
  },
  listRuns(repositoryId: string, params: { status?: string; limit?: number; offset?: number } = {}) {
    const query = new URLSearchParams({ repositoryId });
    if (params.status) query.set('status', params.status);
    if (params.limit) query.set('limit', String(params.limit));
    if (params.offset) query.set('offset', String(params.offset));
    return apiRequest<{
      repositoryId: string;
      runs: RunSummary[];
      pagination: { limit: number; offset: number; total: number; nextOffset: number | null };
    }>(`/runs?${query.toString()}`);
  },
  getRun(runId: number, repositoryId: string) {
    const query = new URLSearchParams({ repositoryId });
    return apiRequest<{ run: RunSummary }>(`/runs/${runId}?${query.toString()}`);
  },
  getRunEvents(runId: number, repositoryId: string, params: { limit?: number; offset?: number } = {}) {
    const query = new URLSearchParams({ repositoryId });
    if (params.limit) query.set('limit', String(params.limit));
    if (params.offset) query.set('offset', String(params.offset));
    return apiRequest<{
      runId: number;
      events: RunEvent[];
      pagination: { limit: number; offset: number; total: number; nextOffset: number | null };
    }>(`/runs/${runId}/events?${query.toString()}`);
  },
  verifyRun(runId: number, repositoryId: string) {
    const query = new URLSearchParams({ repositoryId });
    return apiRequest<{ run: RunSummary; gate: ReviewGate }>(`/runs/${runId}/verify?${query.toString()}`, { method: 'POST', body: {} });
  },
  approveRun(runId: number, repositoryId: string, actor: string) {
    const query = new URLSearchParams({ repositoryId });
    return apiRequest<{ run: RunSummary; gate: ReviewGate; approval: Record<string, unknown> }>(
      `/runs/${runId}/approve?${query.toString()}`,
      { method: 'POST', body: { actor } }
    );
  },
  publishRun(runId: number, repositoryId: string, body: Record<string, unknown>) {
    const query = new URLSearchParams({ repositoryId });
    return apiRequest<{ publication: Publication; reconciled: boolean; gate: ReviewGate }>(
      `/runs/${runId}/publish?${query.toString()}`,
      { method: 'POST', body }
    );
  },
  getPublication(runId: number, repositoryId: string, refresh = false) {
    const query = new URLSearchParams({ repositoryId });
    if (refresh) query.set('refresh', 'true');
    return apiRequest<{ publication: Publication | null }>(`/runs/${runId}/publication?${query.toString()}`);
  },
  cancelRun(runId: number, repositoryId: string, reason = 'cancelled_by_operator') {
    const query = new URLSearchParams({ repositoryId });
    return apiRequest<{ run: RunSummary; alreadyCancelled: boolean; cancellationRequested: boolean }>(
      `/runs/${runId}/cancel?${query.toString()}`,
      { method: 'POST', body: { reason } }
    );
  },
  reconcileRun(runId: number, repositoryId: string, body: { actor: string; action: 'retry' | 'fail' | 'cancel'; note?: string }) {
    const query = new URLSearchParams({ repositoryId });
    return apiRequest<{ run: RunSummary }>(`/runs/${runId}/reconcile?${query.toString()}`, { method: 'POST', body });
  },
  followUpRun(runId: number, repositoryId: string, body: { humanResponse: string; actor: string; runnerSelection?: { runnerId?: string } | null }) {
    const query = new URLSearchParams({ repositoryId });
    return apiRequest<{ run: RunSummary }>(`/runs/${runId}/follow-up?${query.toString()}`, { method: 'POST', body });
  }
};
