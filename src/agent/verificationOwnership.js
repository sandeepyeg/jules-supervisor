import { RunConflictError } from './runStates.js';

/**
 * Normalizes and validates the ownership context of a verification invocation.
 * The verification token is the per-invocation ownership identity stored on the
 * run; owner/claim token only identifies the run claim, not a specific
 * verification invocation. Candidate and attempt fields are checked against
 * the current run snapshot and are also enforced atomically in SQL writes.
 */
export function normalizeVerificationGuard(run, raw, {
  missingMessage = 'Verification ownership context is required'
} = {}) {
  if (!raw || typeof raw !== 'object') {
    throw new RunConflictError(missingMessage, 'VERIFICATION_OWNERSHIP_REQUIRED', 409);
  }
  const owner = raw.owner ?? raw.claimedBy ?? raw.workerId;
  const verificationToken = raw.verificationToken ?? raw.token ?? raw.claimToken;
  if (typeof owner !== 'string' || owner.trim() === ''
    || typeof verificationToken !== 'string' || verificationToken.trim() === '') {
    throw new RunConflictError(
      'Verification ownership context requires owner and verification token',
      'VERIFICATION_OWNERSHIP_REQUIRED',
      409
    );
  }
  const attempt = raw.attempt !== undefined && raw.attempt !== null
    ? Number(raw.attempt)
    : Number(run.attempt);
  if (!Number.isInteger(attempt) || attempt < 1) {
    throw new RunConflictError('Verification ownership context has an invalid attempt', 'VERIFICATION_OWNERSHIP_REQUIRED', 409);
  }
  const expectedRevision = run.result_commit ?? null;
  const expectedDigest = run.patch_digest ?? null;
  const candidateRevision = raw.candidateRevision !== undefined
    ? (raw.candidateRevision ?? null)
    : expectedRevision;
  const candidatePatchDigest = raw.candidatePatchDigest !== undefined
    ? (raw.candidatePatchDigest ?? null)
    : expectedDigest;
  if (attempt !== Number(run.attempt)
    || candidateRevision !== expectedRevision
    || candidatePatchDigest !== expectedDigest) {
    throw new RunConflictError(
      `Verification ownership context does not match the current run #${run.id} attempt/candidate`,
      'VERIFICATION_OWNERSHIP_LOST',
      409
    );
  }
  return {
    owner: owner.trim(),
    verificationToken: verificationToken.trim(),
    attempt,
    candidateRevision,
    candidatePatchDigest
  };
}
