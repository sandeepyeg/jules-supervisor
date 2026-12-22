import {
  getRepositoryPolicyRecord,
  saveRepositoryPolicyRecord
} from './runRepository.js';
import { assertRepositoryAuthorized } from './repositoryAccess.js';

export const PROTECTED_BASE_BRANCHES = Object.freeze(['main', 'master', 'develop']);

export class PublicationPolicyError extends Error {
  constructor(message, code = 'INVALID_PUBLICATION_POLICY', statusCode = 400) {
    super(message);
    this.name = 'PublicationPolicyError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export function isValidBranchName(branch) {
  if (typeof branch !== 'string') return false;
  const trimmed = branch.trim();
  if (!trimmed || trimmed.length > 200) return false;
  if (trimmed.startsWith('/') || trimmed.endsWith('/') || trimmed.startsWith('.') || trimmed.endsWith('.')) return false;
  if (trimmed.includes('..') || trimmed.includes('//') || trimmed.includes('\\') || /\s/.test(trimmed)) return false;
  if (!/^[A-Za-z0-9._/-]+$/.test(trimmed)) return false;
  return true;
}

export function validateAllowedBaseBranches(input) {
  if (!Array.isArray(input) || input.length === 0) {
    throw new PublicationPolicyError('allowedBaseBranches must be a non-empty array');
  }
  const normalized = [];
  for (const branch of input) {
    if (typeof branch !== 'string' || !isValidBranchName(branch)) {
      throw new PublicationPolicyError(`Invalid base branch name: ${String(branch)}`);
    }
    const clean = branch.trim();
    if (PROTECTED_BASE_BRANCHES.includes(clean.toLowerCase())) {
      throw new PublicationPolicyError(
        `Protected base branch "${clean}" cannot be used for automatic draft publication; use an allowed phase or feature branch`
      );
    }
    if (!normalized.includes(clean)) normalized.push(clean);
  }
  return normalized;
}

export async function getPublicationPolicy(repositoryId) {
  const record = await getRepositoryPolicyRecord(repositoryId);
  if (!record) return null;
  return {
    repositoryId: record.repository_id,
    allowedBaseBranches: record.allowed_base_branches,
    updatedAt: record.updated_at
  };
}

export async function setPublicationPolicy(repositoryId, input) {
  assertRepositoryAuthorized(repositoryId);
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new PublicationPolicyError('Publication settings must be an object');
  }
  const unknownKeys = Object.keys(input).filter(key => key !== 'allowedBaseBranches');
  if (unknownKeys.length > 0) {
    throw new PublicationPolicyError(`Unsupported publication setting fields: ${unknownKeys.join(', ')}`);
  }
  const allowedBaseBranches = validateAllowedBaseBranches(input.allowedBaseBranches);
  const record = await saveRepositoryPolicyRecord(repositoryId, { allowedBaseBranches });
  return {
    repositoryId: record.repository_id,
    allowedBaseBranches: record.allowed_base_branches,
    updatedAt: record.updated_at
  };
}

export function presentPublicationPolicy(repositoryId, policy) {
  return {
    repositoryId,
    configured: Boolean(policy),
    allowedBaseBranches: policy?.allowedBaseBranches || [],
    updatedAt: policy?.updatedAt || null,
    protectedBaseBranches: [...PROTECTED_BASE_BRANCHES]
  };
}
