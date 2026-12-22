export type RunStatus =
  | 'created'
  | 'queued'
  | 'running'
  | 'verifying'
  | 'review_ready'
  | 'blocked'
  | 'needs_input'
  | 'failed'
  | 'cancelled'
  | 'interrupted';

export interface IssueSnapshot {
  url?: string;
  title?: string;
  body?: string;
  fetchedAt?: string;
}

export interface TaskContract {
  contractVersion: number;
  repositoryId: string;
  taskReference: string;
  issueReference: string | null;
  issueSnapshot?: IssueSnapshot;
  acceptanceCriteria: string[];
  approvedScope: {
    summary: string;
    paths: string[];
    outOfScope?: string[];
  };
  checkProfile: {
    id: string;
    version: number;
  };
  baseCommit: string;
  instructions?: string;
}

export interface RunnerRef {
  id: string;
  version: string | null;
  selectionSource: 'manual_override' | 'repo_default' | 'routing_policy' | 'fallback';
}

export interface CheckResult {
  id: number;
  runId: number;
  checkKey: string;
  required: boolean;
  status: 'passed' | 'failed' | 'error' | 'skipped';
  exitCode: number | null;
  logExcerpt: string | null;
  durationMs: number | null;
  candidateRevision: string | null;
  candidatePatchDigest: string | null;
  createdAt: string | null;
}

export interface RunSummary {
  id: number;
  taskRef: string;
  repositoryId: string;
  attempt: number;
  parentRunId: number | null;
  status: RunStatus;
  runner: RunnerRef;
  taskContract: TaskContract;
  baseCommit: string;
  resultCommit: string | null;
  patchDigest: string | null;
  changedFiles: string[];
  costUsd: number | null;
  followUp: Record<string, unknown> | null;
  routing?: {
    policyVersion: number | null;
    reason: string | null;
    recommendation: string | null;
  };
  reviewReworkCount?: number;
  terminalReason: string | null;
  outcomeSummary: string | null;
  question: string | null;
  createdAt: string | null;
  queuedAt: string | null;
  startedAt: string | null;
  verifyingAt: string | null;
  completedAt: string | null;
  updatedAt: string | null;
  heartbeatAt: string | null;
  leaseExpiresAt: string | null;
  cancelRequestedAt: string | null;
  reconciliation: { by: string; at: string; note: string | null } | null;
  checks?: CheckResult[];
}

export interface RunEvent {
  id: number;
  runId: number;
  seq: number;
  type: string;
  payload: Record<string, unknown> | null;
  createdAt: string | null;
}

export interface ReviewGate {
  passed: boolean;
  code: string;
  reasons: string[];
  requiredChecks: string[];
  missing: string[];
  stale: string[];
  failed: Array<{ checkKey: string; status: string }>;
  candidate: { revision: string | null; patchDigest: string | null };
}

export interface Publication {
  id: number;
  runId: number;
  repositoryId: string;
  headBranch: string;
  baseBranch: string;
  title: string;
  body: string | null;
  status: 'pending' | 'draft' | 'open' | 'merged' | 'closed' | 'failed';
  prNumber: number | null;
  prUrl: string | null;
  headSha: string | null;
  candidateRevision: string | null;
  candidatePatchDigest: string | null;
  approvedBy: string | null;
  publishedBy: string | null;
  lastError: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface RunnerReadiness {
  id: string;
  displayName: string;
  enabled: boolean;
  isDefault: boolean;
  configured: boolean;
  ready: boolean;
  version: string | null;
  reason: string | null;
}

export interface PublicationPolicy {
  repositoryId: string;
  configured: boolean;
  allowedBaseBranches: string[];
  updatedAt: string | null;
  protectedBaseBranches: string[];
}

export interface RepositorySettings {
  repositoryId: string;
  configured: boolean;
  enabledRunners: string[];
  defaultRunner: string | null;
  updatedAt: string | null;
  runners: RunnerReadiness[];
  publicationPolicy: PublicationPolicy;
  githubConfigured: boolean;
}

export interface IssueSummary {
  number: number;
  title: string;
  body: string;
  state: string;
  url: string;
  labels: string[];
}

export interface IssueImportResult {
  issue: IssueSummary;
  task: TaskContract;
}

export interface ExternalPullRequest {
  repositoryId: string;
  number: number;
  title: string;
  url: string;
  state: string;
  draft: boolean;
  merged: boolean;
  baseBranch: string | null;
  headBranch: string | null;
  headSha: string | null;
  evidence: string;
  checks: {
    state: string;
    hasEvidence: boolean;
    runs: Array<{ name: string; status: string; conclusion: string | null; htmlUrl: string | null }>;
    statuses: Array<{ context: string; state: string; description: string | null; targetUrl: string | null }>;
  };
  workItem: null;
}

export interface PlanningItem {
  id: number;
  epicId: number;
  repositoryId: string;
  type: 'story' | 'task';
  title: string;
  description: string | null;
  status: 'planned' | 'in_progress' | 'review_ready' | 'blocked' | 'done' | 'cancelled';
  issueMode: 'internal' | 'linked' | 'created';
  issueReference: string | null;
  issueUrl: string | null;
  issueSnapshot: IssueSnapshot | null;
  taskReference: string | null;
  acceptanceCriteria: string[];
  approvedScope: { summary: string; paths: string[] } | null;
  checkProfile: { id: string; version: number } | null;
  baseCommit: string | null;
  instructions: string | null;
  currentRunId: number | null;
  currentRunStatus: string | null;
  dependencies: number[];
  createdAt: string | null;
  updatedAt: string | null;
}

export interface PlanningEpic {
  id: number;
  repositoryId: string;
  title: string;
  description: string | null;
  status: 'open' | 'active' | 'done' | 'cancelled';
  items: PlanningItem[];
  createdAt: string | null;
  updatedAt: string | null;
}

export interface DemoAttempt {
  label: string;
  run: RunSummary;
  events: RunEvent[];
  publication: Publication | null;
}
