import * as github from '../services/github.js';
import * as ai from '../services/ai.js';
import * as jules from '../services/jules.js';
import * as telegram from '../services/telegram.js';
import { branchesMatch, isProtectedBranch, isValidNonProtectedTarget } from './branchPolicy.js';
import * as taskManager from './taskManager.js';
import { updateTaskStatus, logQA, hasQALogEntry, getPhase, getQueuedReadyTasks, resetTaskForConflictRework } from '../db/queries.js';
import {
  TASK_AUTO_MERGE_TO_PHASE_BRANCH,
  MAX_PR_DIFF_CHARS,
  PR_REVIEW_CHUNK_CHARS,
  MAX_AUTO_REVISION_ATTEMPTS,
  MAX_CONFLICT_RETRIES,
  STRONG_REVIEW_PROVIDER,
  STRONG_REVIEW_MODEL,
  PRIMARY_SUPERVISOR_PROVIDER,
  PRIMARY_SUPERVISOR_MODEL
} from './config.js';

const PROJECT_CONVENTIONS = `PR Reviewer Guidelines & Smart Constraints:
1. Pragmatic Review: Focus strictly on code correctness, syntax errors, broken imports, missing core logic, or security flaws.
2. Unit Test Files vs Test Execution:
   - Creating or updating test files (.test.js, .spec.ts) for backend logic is fine, BUT Jules is NOT required to run tests or provide runtime execution logs/proof.
   - As long as code and test files are clean and have valid syntax, APPROVE the PR without demanding runtime execution logs.
3. DO NOT Ask For Impossible or Out-of-Scope Tasks:
   - NEVER block a PR asking for manual visual smoke tests, E2E browser verification, or human checks. (Put visual/manual suggestions into "advisoryNotes", NEVER "blockingIssues").
   - NEVER block a PR asking to create complex test harnesses or rewrite unchanged files.
4. DO NOT Miss Critical Blockers:
   - ALWAYS block on syntax errors, broken/missing ESM imports, undefined variables, or completely unfulfilled task requirements.
   - ALWAYS block on security vulnerabilities (hardcoded secrets, broken auth, SQL injection).
5. Advisory vs Blocking Distinction:
   - "blockingIssues": Concrete code bugs or unfulfilled task requirements ONLY.
   - "advisoryNotes": Optional style hints, manual UI check recommendations, or non-blocking suggestions.`;

/**
 * Detects high-risk files or patterns in changed files and diff content.
 */
export function detectRisk(filenames, diff) {
  const highRiskPatterns = [
    /auth/i, /security/i, /login/i, /(^|[/_.-])migrations?([/_.-]|$)|\bmigration\b/i, /schema/i, /\.sql$/i,
    /\.env/i, /config/i, /secrets?/i, /github/i, /jules/i, /telegram/i,
    /wrapper/i, /merge/i, /jupiter/i, /form/i, /generation/i,
    /supported/i, /auto-submit/i, /government/i, /portal/i, /automation/i
  ];

  for (const file of filenames) {
    if (highRiskPatterns.some(pattern => pattern.test(file))) {
      return 'high';
    }
  }

  const diffPatterns = [
    /gov(ernment)?\s*portal/i,
    /auto-submit/i,
    /form.*supported/i,
    /db_pass|github_token|telegram_bot_token|api_key/i
  ];
  if (diffPatterns.some(pattern => pattern.test(diff))) {
    return 'high';
  }

  return 'low';
}

async function sendReviewNotificationOnce(task, pr, outcome, sendNotification) {
  const sha = pr.head?.sha || 'unknown-sha';
  const marker = `[PR Review Notification] PR #${pr.number} ${sha} ${outcome}`;

  try {
    const alreadySent = await hasQALogEntry(task.id, marker);
    if (alreadySent) {
      console.log(`Skipping duplicate PR notification marker: ${marker}`);
      return false;
    }

    await sendNotification();
    await logQA(task.id, marker, 'Notification sent.', 'system', null);
    return true;
  } catch (error) {
    console.warn(`PR notification marker failed for ${marker}:`, error.message);
    return false;
  }
}

/**
 * Runs the chunked AI diff review and returns the aggregate verdict.
 * This is the expensive (token-costing) part of a review — callers should only
 * invoke this when the PR's head SHA has actually changed since the last review.
 */
async function runAiDiffReview(task, phase, filenames, rawDiff) {
  let finalRiskLevel = detectRisk(filenames, rawDiff);
  const provider = finalRiskLevel === 'high' ? STRONG_REVIEW_PROVIDER : PRIMARY_SUPERVISOR_PROVIDER;
  const model = finalRiskLevel === 'high' ? STRONG_REVIEW_MODEL : PRIMARY_SUPERVISOR_MODEL;

  const chunks = [];
  if (rawDiff.length === 0) {
    chunks.push('');
  } else {
    for (let i = 0; i < rawDiff.length; i += PR_REVIEW_CHUNK_CHARS) {
      chunks.push(rawDiff.substring(i, i + PR_REVIEW_CHUNK_CHARS));
    }
  }

  let approved = true;
  let reviewerSource = `${provider === 'google' ? 'Google' : 'OpenRouter'} (${model})`;
  const summaries = [];
  const missingRequirements = [];
  const filesReviewedSet = new Set();
  const testEvidences = [];
  const blockingIssues = [];
  const followUpInstructions = [];
  const advisoryNotes = [];

  const revisionCount = task.pr_revision_count || 0;
  const isFinalAttemptRound = revisionCount >= MAX_AUTO_REVISION_ATTEMPTS - 1;

  let revisionHistoryBlock = '';
  if (revisionCount > 0 && task.last_review_feedback) {
    revisionHistoryBlock = `
## REVISION HISTORY (Round ${revisionCount + 1} of ${MAX_AUTO_REVISION_ATTEMPTS})
In the previous review round, the coding agent (Jules) was asked to fix:
"${task.last_review_feedback}"

CRITICAL REVIEW RULES FOR REVISIONS:
1. Verify if Jules addressed the specific issues listed above in this updated diff.
2. DO NOT repeat issues that have already been resolved or addressed by Jules.
3. DO NOT invent new minor style or nitpick complaints if the previous feedback was addressed and the code works.
${isFinalAttemptRound ? '4. THIS IS THE FINAL AUTOMATED REVISION ROUND. If code functionality is complete and no severe security flaws or fatal syntax bugs exist, APPROVE the PR.' : '4. Evaluate incremental progress pragmatically.'}
`;
  } else {
    revisionHistoryBlock = `
## REVIEW PHILOSOPHY
Focus on task intent and functional correctness. Distinguish between critical blockers vs minor style.
- Mark as "blockingIssues" / "missingRequirements" ONLY if there are true bugs, security vulnerabilities, broken logic, or missing core task requirements.
- Mark style suggestions, refactor preferences, or minor hints as "advisoryNotes" (non-blocking).
`;
  }

  for (let idx = 0; idx < chunks.length; idx++) {
    const chunk = chunks[idx];

    // Full phase/task context + project conventions only on the first chunk — repeating
    // it on every chunk would multiply its token cost for no benefit. Later chunks get a
    // short recap of findings so far instead, so the model doesn't re-flag duplicates.
    const contextBlock = idx === 0
      ? `## Phase Goals\nTitle: ${phase.title || 'Current Phase'}\nDescription: ${phase.description || 'None provided.'}\n\n## Task Intent & Requirements\nTitle: ${task.title}\nDescription: ${task.description}\n\n${PROJECT_CONVENTIONS}\n${revisionHistoryBlock}`
      : `## Task Intent & Requirements\nTitle: ${task.title}\n(Full phase goals, task description, and revision history were provided in chunk 1.)\n\nFindings recorded so far from earlier chunks of this diff:\nMissing requirements so far: ${missingRequirements.join('; ') || 'none yet'}\nBlocking issues so far: ${blockingIssues.join('; ') || 'none yet'}`;

    const prompt = `You are reviewing a code change.
${contextBlock}

PR Changed Files: ${JSON.stringify(filenames)}
PR Diff Chunk (${idx + 1} of ${chunks.length}):
${chunk}

Check this diff chunk against the task requirements and the project conventions above. Classify every issue you find by severity:
- "blockingIssues" / "missingRequirements": real bugs, security problems, incorrect logic, or unmet task requirements. These block merge and get sent back to the coding agent to fix.
- "advisoryNotes": minor, non-blocking suggestions only (e.g. "could use more test coverage", "recommend a manual/visual check of this UI change", style nits). These never block merge and are shown only to the human reviewer, never sent to the coding agent.

The response must be strict JSON matching this exact format:
{
  "approved": true,
  "riskLevel": "low",
  "summary": "Short explanation",
  "missingRequirements": [],
  "filesReviewed": [],
  "testEvidence": "Tests found or not found",
  "blockingIssues": [],
  "advisoryNotes": [],
  "followUpInstructions": ""
}`;

    let chunkResult;
    try {
      const reviewResult = await ai.askJsonGoogleFirst(
        provider,
        model,
        prompt,
        { returnJson: true, temperature: 0.1 },
        parsed => (
          Object.prototype.hasOwnProperty.call(parsed, 'approved') &&
          typeof parsed.riskLevel === 'string' &&
          typeof parsed.summary === 'string' &&
          Array.isArray(parsed.missingRequirements) &&
          Array.isArray(parsed.filesReviewed) &&
          Array.isArray(parsed.blockingIssues)
        )
      );
      chunkResult = reviewResult.parsed;
      if (reviewResult.paidFallbackUsed) {
        reviewerSource = `OpenRouter (${reviewResult.model}) [Paid Failover]`;
        console.warn(`Paid fallback model used for PR #${task.pr_number} chunk ${idx + 1}: ${reviewResult.provider}/${reviewResult.model}`);
        try {
          await telegram.sendNotification(`⚠️ AI Model Failover for PR #${task.pr_number} ("${task.title}"):\nPrimary Google model (${reviewResult.primaryModelAttempted}) failed. Switched to OpenRouter (${reviewResult.model}).`);
        } catch (_) {}
      } else if (reviewResult.googleFallbackUsed) {
        reviewerSource = `Google (${reviewResult.model}) [Failover from ${reviewResult.primaryModelAttempted}]`;
        console.warn(`Google fallback model used for PR #${task.pr_number} chunk ${idx + 1}: ${reviewResult.model}`);
        try {
          await telegram.sendNotification(`ℹ️ AI Model Failover for PR #${task.pr_number} ("${task.title}"):\nPrimary model ${reviewResult.primaryModelAttempted} hit quota limit. Switched to ${reviewResult.model}.`);
        } catch (_) {}
      } else {
        reviewerSource = `Google (${reviewResult.model})`;
      }
    } catch (reviewError) {
      console.error(`AI review infrastructure failure for chunk ${idx + 1}:`, reviewError.message || reviewError);
      // Infrastructure errors (429 quota, 403 forbidden, timeouts, rate limits) are NOT code defects in the PR.
      // Do NOT add to blockingIssues and do NOT comment on GitHub or message Jules.
      // Mark as unreviewed infrastructure failure so the supervisor retries quietly when AI quota/network recovers.
      return {
        approved: false,
        finalRiskLevel: 'unknown',
        reviewerSource: 'None (AI Infrastructure Unavailable)',
        summaries: [`AI review deferred due to provider failure: ${reviewError.message}`],
        missingRequirements: [],
        testEvidences: [],
        blockingIssues: [],
        advisoryNotes: [],
        followUpInstructions: [],
        infraFailure: true,
        infraError: reviewError.message
      };
    }

    if (chunkResult.approved === false || chunkResult.approved === 'false') {
      approved = false;
    }
    if (chunkResult.riskLevel === 'high') {
      finalRiskLevel = 'high';
    }
    if (chunkResult.summary) {
      summaries.push(chunkResult.summary);
    }
    if (Array.isArray(chunkResult.missingRequirements)) {
      missingRequirements.push(...chunkResult.missingRequirements);
    }
    if (Array.isArray(chunkResult.filesReviewed)) {
      chunkResult.filesReviewed.forEach(f => filesReviewedSet.add(f));
    }
    if (chunkResult.testEvidence) {
      testEvidences.push(chunkResult.testEvidence);
    }
    if (Array.isArray(chunkResult.blockingIssues)) {
      blockingIssues.push(...chunkResult.blockingIssues);
    }
    // advisoryNotes is read optionally (like testEvidence) and never validated as
    // required, so mock/older AI responses that omit it don't fail the review.
    if (Array.isArray(chunkResult.advisoryNotes)) {
      advisoryNotes.push(...chunkResult.advisoryNotes);
    }
    if (chunkResult.followUpInstructions) {
      followUpInstructions.push(chunkResult.followUpInstructions);
    }
  }

  if (missingRequirements.length > 0) {
    approved = false;
  }
  if (blockingIssues.length > 0) {
    approved = false;
  }

  return {
    approved,
    finalRiskLevel,
    reviewerSource,
    summaries,
    missingRequirements,
    filesReviewed: Array.from(filesReviewedSet),
    testEvidences,
    blockingIssues,
    followUpInstructions,
    advisoryNotes
  };
}

/**
 * Reviews a task's Pull Request and merges it if approved, otherwise requests revisions.
 * Automatically queued sequentially per phase branch via mergeQueue to prevent merge race conditions.
 */
export async function reviewAndMerge(task) {
  let phaseBranch = 'default';
  try {
    const phase = await getPhase(task.phase_id);
    if (phase?.phase_branch) {
      phaseBranch = phase.phase_branch;
    }
  } catch (_) {}

  const { enqueueMerge } = await import('./mergeQueue.js');
  return enqueueMerge(phaseBranch, () => executeReviewAndMerge(task));
}

async function executeReviewAndMerge(task) {
  console.log(`Reviewing PR #${task.pr_number} for task #${task.id} ("${task.title}")`);

  try {
    // 1. Fetch PR metadata
    let pr = await github.getPR(task.pr_number);
    const phase = await getPhase(task.phase_id);

    if (!phase) {
      throw new Error(`Phase not found for phase ID: ${task.phase_id}`);
    }

    // 2. Validate target/base branch against an explicit, non-protected phase branch.
    const baseBranch = pr.base?.ref;
    const phaseBranch = phase.phase_branch;
    const hasValidPhaseBranch = isValidNonProtectedTarget(phaseBranch);
    if (!hasValidPhaseBranch) {
      const reason = `Phase #${phase.id} does not declare a valid non-protected phase branch for PR #${task.pr_number}. Manual review required.`;
      console.log(reason);
      await logQA(task.id, `[PR Review Command] PR #${task.pr_number}`, `Blocked. ${reason}`, 'system', null);
      await sendReviewNotificationOnce(task, pr, 'missing-phase-branch', async () => {
        await telegram.sendPRBlockedNotification({
          taskTitle: task.title,
          prUrl: pr.html_url || task.pr_url,
          riskLevel: 'high',
          blockingReason: reason,
          julesFix: 'Manual human review required',
          isHardStop: true
        });
      });
      await updateTaskStatus(task.id, 'pr_open', { escalated: true });
      return { merged: false, blocked: true, reason };
    }

    if (isProtectedBranch(baseBranch) || !branchesMatch(baseBranch, phaseBranch)) {
      console.log(`PR #${task.pr_number} targets wrong base branch: "${baseBranch}" (expected "${phaseBranch}"). Blocking.`);

      const correction = `Your PR targets ${baseBranch}. Retarget the PR to ${phaseBranch}. The supervisor is never allowed to merge into main, master, or develop.`;

      // Update QA log
      await logQA(
        task.id,
        `[PR Review Command] PR #${task.pr_number}`,
        `Blocked. Reason: PR targets base branch "${baseBranch}" instead of "${phaseBranch}". Correction sent to Jules.`,
        'system',
        null
      );

      await sendReviewNotificationOnce(task, pr, 'wrong-branch', async () => {
        await jules.sendMessage(task.jules_session_id, correction);
        await telegram.sendPRBlockedNotification({
          taskTitle: task.title,
          prUrl: pr.html_url || task.pr_url,
          riskLevel: 'low',
          blockingReason: `PR targets base branch "${baseBranch}" instead of "${phaseBranch}"`,
          julesFix: `Retarget the PR to ${phaseBranch}`,
          isHardStop: true
        });
      });

      // Keep task status as pr_open
      await updateTaskStatus(task.id, 'pr_open');
      return { merged: false, blocked: true, reason: 'PR targets wrong branch' };
    }

    // 2b. Check for Git merge conflicts and attempt proactive branch update
    if (pr.mergeable === false) {
      console.log(`PR #${task.pr_number} has merge conflicts with target branch "${phase.phase_branch}". Attempting auto update-branch...`);
      try {
        const updated = await github.updatePRBranch(task.pr_number);
        if (updated) {
          pr = await github.getPR(task.pr_number);
        }
      } catch (syncErr) {
        console.warn(`Proactive update-branch attempt warning for PR #${task.pr_number}:`, syncErr.message);
      }
    }

    if (pr.mergeable === false) {
      const currentRetries = task.retry_count || 0;
      console.log(`PR #${task.pr_number} has unresolved merge conflicts with target branch "${phase.phase_branch}". Retry count: ${currentRetries}/${MAX_CONFLICT_RETRIES}`);

      // 2. Smart merge conflict resolution — AI synthesize clean merge and keep PR open
      console.log(`PR #${task.pr_number} has merge conflicts with base branch "${phase.phase_branch}". Attempting automated branch update...`);
      let updateSuccess = await github.updatePRBranch(task.pr_number);

      if (!updateSuccess) {
        console.log(`[SmartConflictResolver] Branch update hit conflict. Running AI Line-by-Line Conflict Resolver for PR #${task.pr_number}...`);
        const { smartResolvePRMergeConflicts } = await import('./conflictResolver.js');
        updateSuccess = await smartResolvePRMergeConflicts(task.pr_number, task, phase.phase_branch);
      }

      if (updateSuccess) {
        console.log(`Auto-update branch succeeded for PR #${task.pr_number}. Re-evaluating PR status...`);
        pr = await github.getPR(task.pr_number);
      }

      if (!pr.mergeable && pr.mergeable_state === 'dirty') {
        console.log(`PR #${task.pr_number} has unresolved merge conflicts with ${phase.phase_branch}. Keeping in pr_open without spamming Jules session.`);

        // Keep in pr_open status with feedback recorded quietly
        await updateTaskStatus(task.id, 'pr_open', {
          last_review_feedback: `Merge conflict with ${phase.phase_branch} — waiting for rebase`
        });

        return { merged: false, conflict: true, reason: `PR #${task.pr_number} has merge conflicts; waiting for clean branch` };
      }
    }

    // 3. Fetch changed files and diff
    const files = await github.getPRFiles(task.pr_number);
    const filenames = files.map(f => f.filename);

    // 3b. Empty PR & Zero-Diff Fast Rejector (50ms check without calling AI reviewer)
    // Only trigger if file metadata is present and explicitly has 0 additions/deletions across files
    if (files && files.length > 0) {
      const hasStats = files.some(f => f.additions !== undefined || f.deletions !== undefined || f.changes !== undefined);
      const totalDiffChanges = files.reduce((acc, f) => acc + (f.additions || 0) + (f.deletions || 0), 0);
      if (hasStats && totalDiffChanges === 0) {
        console.warn(`[FastRejector] PR #${task.pr_number} for task #${task.id} contains 0 code changes. Fast-rejecting without calling AI Reviewer.`);
        const emptyPrompt = `Automated verification failed: PR #${task.pr_number} contains 0 lines of implementation code. Please implement the requested feature, commit, and push your changes to PR #${task.pr_number}.`;
        
        try {
          await jules.sendMessage(task.jules_session_id, emptyPrompt);
          await github.addPRComment(task.pr_number, `⚠️ **Supervisor Verification Notice**: PR #${task.pr_number} contains 0 code changes. Requested Jules to commit implementation code.`);
        } catch (rejectErr) {
          console.warn(`[FastRejector] Error messaging Jules/GitHub for task #${task.id}:`, rejectErr.message);
        }

        await updateTaskStatus(task.id, 'running', {
          last_review_feedback: 'Fast-rejected: PR contains 0 code changes'
        });
        return { merged: false, approved: false, emptyPr: true, reason: 'PR contains zero code changes' };
      }
    }

    let rawDiff = await github.getPRDiff(task.pr_number);
    if (rawDiff.length > MAX_PR_DIFF_CHARS) {
      console.warn(`PR diff length (${rawDiff.length}) exceeds MAX_PR_DIFF_CHARS (${MAX_PR_DIFF_CHARS}). Marking task as unreviewed so phase flow is not stopped.`);
      await updateTaskStatus(task.id, 'unreviewed', {
        last_review_feedback: `⚠️ Unreviewed (PR diff size ${rawDiff.length} chars exceeds maximum limit of ${MAX_PR_DIFF_CHARS} chars)`
      });
      await sendReviewNotificationOnce(task, pr, 'diff-too-large', async () => {
        await telegram.sendPRBlockedNotification({
          taskTitle: task.title,
          prUrl: task.pr_url || github.getPRWebUrl(task.pr_number),
          riskLevel: 'high',
          blockingReason: `PR diff size (${rawDiff.length} chars) exceeds the maximum allowed limit of ${MAX_PR_DIFF_CHARS} chars.`,
          julesFix: 'Manual human review and merge required',
          isHardStop: false
        });
      });
      return { merged: false, approved: false, unreviewed: true, reason: 'PR diff size exceeds maximum allowed limit' };
    }

    // 4. Reuse the cached AI verdict if this exact commit was already reviewed, otherwise
    // run the (expensive) chunked AI diff review fresh. Steps 5+ below always run live
    // regardless of the cache, so CI/mergeability changes are still caught every poll.
    const headSha = pr.head?.sha;
    let cachedAggregate = null;
    if (task.last_reviewed_sha && task.last_reviewed_sha === headSha && task.last_review_verdict) {
      try {
        cachedAggregate = JSON.parse(task.last_review_verdict);
      } catch (parseErr) {
        console.warn(`Failed to parse cached review verdict for task #${task.id}, re-reviewing:`, parseErr.message);
      }
    }

    let aggregate;
    if (cachedAggregate) {
      console.log(`PR #${task.pr_number} head sha ${headSha} unchanged since last review. Reusing cached AI verdict — skipping AI diff review.`);
      aggregate = cachedAggregate;
    } else {
      aggregate = await runAiDiffReview(task, phase, filenames, rawDiff);
      if (aggregate.infraFailure) {
        console.warn(`[PRReviewer] AI review for PR #${task.pr_number} deferred due to provider infrastructure unavailability (${aggregate.infraError}). Will retry next cycle without commenting.`);
        return { merged: false, approved: false, infraFailure: true, reason: aggregate.infraError };
      }
      try {
        await updateTaskStatus(task.id, task.status, {
          last_reviewed_sha: headSha,
          last_review_verdict: JSON.stringify(aggregate)
        });
      } catch (cacheErr) {
        console.warn(`Failed to persist review verdict cache for task #${task.id}:`, cacheErr.message);
      }
    }

    let { approved, finalRiskLevel, reviewerSource, summaries, missingRequirements, testEvidences, blockingIssues, followUpInstructions, advisoryNotes } = aggregate;

    // 5. Check for status checks and check runs (always fresh — CI can change independently of the diff)
    const checksStatus = await github.getPRChecks(task.pr_number);
    if (checksStatus === 'failing') {
      approved = false;
      blockingIssues = blockingIssues.concat('PR status checks or check runs are failing.');
    }

    // 6. Validate test evidence for backend logic changes
    // Pure UI/CSS/HTML/Docs/Config changes or code cleanup/deletion tasks do NOT require unit test files.
    const isUiOrAssets = filenames.length > 0 && filenames.every(f => {
      const lower = f.toLowerCase();
      return lower.endsWith('.css') || lower.endsWith('.scss') || lower.endsWith('.html') || 
             lower.endsWith('.svg') || lower.endsWith('.png') || lower.endsWith('.jpg') || 
             lower.endsWith('.json') || lower.endsWith('.md') || lower.endsWith('.yaml') || lower.endsWith('.yml');
    });

    const taskTitleLower = (task.title || '').toLowerCase();
    const isCleanupOrRefactor = taskTitleLower.includes('cleanup') || 
                               taskTitleLower.includes('remove') || 
                               taskTitleLower.includes('delete') || 
                               taskTitleLower.includes('refactor') || 
                               taskTitleLower.includes('style') || 
                               taskTitleLower.includes('css') || 
                               taskTitleLower.includes('html') || 
                               taskTitleLower.includes('ui');

    const prDescriptionLower = ((pr.body || '') + ' ' + testEvidences.join(' ')).toLowerCase();
    const julesVerified = prDescriptionLower.includes('verified') || 
                          prDescriptionLower.includes('tests were run') || 
                          prDescriptionLower.includes('no console errors') ||
                          prDescriptionLower.includes('no failing tests');

    const requiresTestEvidence = !isUiOrAssets && !isCleanupOrRefactor && !julesVerified;

    if (requiresTestEvidence) {
      const hasSourceChanges = filenames.some(f => f.endsWith('.js') || f.endsWith('.ts') || f.endsWith('.py') || f.endsWith('.go') || f.endsWith('.rs'));
      const hasTestFileChanges = filenames.some(f => {
        const lower = f.toLowerCase();
        return lower.includes('test') || lower.includes('spec') || lower.includes('__tests__');
      });

      const testEvidenceText = testEvidences.join('; ').toLowerCase();
      const hasTestEvidenceText = testEvidenceText.includes('test') &&
                                  !testEvidenceText.includes('no test') &&
                                  !testEvidenceText.includes('missing') &&
                                  !testEvidenceText.includes('unknown');

      if (hasSourceChanges) {
        const verifiedByTestFile = hasTestFileChanges;
        const verifiedByChecks = hasTestEvidenceText && checksStatus === 'passing';

        if (!verifiedByTestFile && !verifiedByChecks) {
          advisoryNotes.push('Note: No unit test file was added for source code changes.');
        }
      }
    }

    // 7. Actions based on approval and safety policies
    const normalizeStringList = (list) => {
      if (!Array.isArray(list)) return [];
      return list.map(item => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object') return item.description || item.message || JSON.stringify(item);
        return String(item);
      });
    };

    blockingIssues = normalizeStringList(blockingIssues);
    missingRequirements = normalizeStringList(missingRequirements);
    advisoryNotes = normalizeStringList(advisoryNotes);

    const summaryText = summaries.join(' ');
    const blockingText = blockingIssues.concat(missingRequirements).join(', ');

    // Log the review action in qa_log only when the commit SHA or verdict is fresh (to avoid flooding qa_log every 30s)
    const reviewLogMarker = `[PR Review Command] PR #${task.pr_number} ${headSha}`;
    const alreadyLoggedQA = await hasQALogEntry(task.id, reviewLogMarker);
    if (!alreadyLoggedQA) {
      await logQA(
        task.id,
        reviewLogMarker,
        `Approved: ${approved}. Reviewer: ${reviewerSource || 'unknown'}. Risk Level: ${finalRiskLevel}. Summary: ${summaryText}. Blockers: ${blockingText}. Advisory: ${advisoryNotes.join('; ') || 'none'}`,
        'system',
        null
      );
    }

    // Advisory notes are informational only — surfaced to the human, never sent to
    // Jules, never posted to GitHub, never affect the merge decision.
    if (advisoryNotes.length > 0) {
      await sendReviewNotificationOnce(task, pr, `advisory-${headSha}`, async () => {
        await telegram.sendNotification(
          `💡 Advisory notes for "${task.title}" (PR #${task.pr_number}, non-blocking):\n${advisoryNotes.map(n => `- ${n}`).join('\n')}`
        );
      });
    }

    if (approved) {
      // Determine if we can auto-merge. All conditions are mandatory and
      // evaluated independently of legacy environment flags:
      // - explicit low-risk task auto-merge toggle enabled
      // - target is the exact, non-protected phase branch
      // - risk is explicitly low (high/unknown always requires a human)
      // - CI/check evidence is affirmatively passing (never absent/unknown)
      // - fresh PR is open, unmerged, and pinned to a reviewed head SHA
      const reviewedHeadSha = pr.head?.sha || null;
      const isTargetingPhaseBranch = isValidNonProtectedTarget(phaseBranch) && branchesMatch(baseBranch, phaseBranch);
      const isLowRisk = finalRiskLevel === 'low';
      const isChecksPassing = checksStatus === 'passing';
      const isMergeablePr = pr.state === 'open' && pr.merged !== true && Boolean(reviewedHeadSha);

      const canAutoMerge = TASK_AUTO_MERGE_TO_PHASE_BRANCH
        && isTargetingPhaseBranch
        && isLowRisk
        && isChecksPassing
        && isMergeablePr;

      if (canAutoMerge) {
        console.log(`Auto-merging PR #${task.pr_number} into phase branch "${phaseBranch}" at reviewed head ${reviewedHeadSha}...`);

        // Approve and merge via GitHub API
        // approvePR can fail with 422 if the token owner is also the PR author (self-approval not allowed).
        // This is non-fatal - we still proceed to merge since the AI review already approved the code.
        try { await github.approvePR(task.pr_number); } catch (appErr) { console.warn(`Approve PR #${task.pr_number} warning (non-fatal):`, appErr.message); }
        const mergeResult = await github.mergePR(task.pr_number, task.title, phaseBranch, reviewedHeadSha);
        if (!mergeResult || mergeResult.merged !== true) {
          console.warn(`PR #${task.pr_number} merge was not confirmed by GitHub; keeping task open.`);
          await updateTaskStatus(task.id, 'pr_open', {
            escalated: true,
            last_reviewed_sha: headSha,
            last_review_verdict: JSON.stringify(aggregate)
          });
          return { merged: false, escalated: true, reason: 'Merge was not confirmed by GitHub' };
        }

        try {
          await github.closeDuplicateTaskPRs(phaseBranch, task.pr_number, task.id, task.title, task.jules_session_id);
        } catch (_) {}

        // 8. Auto-sync other open PRs against the newly merged phase branch
        try {
          await autoSyncOtherOpenPRs(task.pr_number, phaseBranch);
        } catch (syncErr) {
          console.warn(`Auto-sync other PRs warning after merging PR #${task.pr_number}:`, syncErr.message);
        }

        // Update task status to merged only after confirmed merge
        await updateTaskStatus(task.id, 'merged', {
          escalated: false,
          last_reviewed_sha: headSha,
          last_review_verdict: JSON.stringify(aggregate)
        });

        // Send Telegram notification
        try {
          const readyTasks = await getQueuedReadyTasks(task.phase_id);
          const nextTaskTitle = readyTasks.length > 0 ? readyTasks[0].title : null;
          await telegram.sendTaskMergedNotification(task.title, task.id, pr.html_url || task.pr_url, phaseBranch, nextTaskTitle);
        } catch (tgErr) {
          console.error('Failed to send Telegram task merged notification:', tgErr);
        }

        // Instant downstream task launch (sub-second draining)
        try {
          await taskManager.startReadyTasks(task.phase_id, phaseBranch);
        } catch (launchErr) {
          console.warn(`[InstantLaunch] Downstream launch notice for phase #${task.phase_id}:`, launchErr.message);
        }

        return { merged: true };
      } else {
        const highRiskBlocked = !isLowRisk;
        console.log(`PR #${task.pr_number} is approved but blocked from auto-merge. AutoMergeEnabled=${TASK_AUTO_MERGE_TO_PHASE_BRANCH}, Risk=${finalRiskLevel}, Checks=${checksStatus}, MergeablePr=${isMergeablePr}`);

        if (highRiskBlocked) {
          const blockReason = `Risk level "${finalRiskLevel}" requires human review; automatic merge is disabled.`;
          await sendReviewNotificationOnce(task, pr, `blocked-${finalRiskLevel}-${checksStatus}`, async () => {
            await telegram.sendPRBlockedNotification({
              taskTitle: task.title,
              prUrl: pr.html_url || task.pr_url,
              riskLevel: finalRiskLevel,
              blockingReason: blockReason,
              julesFix: 'Manual human review required before merge.',
              reviewerSource: reviewerSource,
              isHardStop: true
            });
          });
          await updateTaskStatus(task.id, 'pr_open', {
            escalated: true,
            last_reviewed_sha: headSha,
            last_review_verdict: JSON.stringify(aggregate)
          });
          return { merged: false, blocked: true, escalated: true, reason: blockReason };
        }

        await sendReviewNotificationOnce(task, pr, `ready-${finalRiskLevel}-${checksStatus}`, async () => {
          await telegram.sendPRReadyNotification({
            taskTitle: task.title,
            prUrl: pr.html_url || task.pr_url,
            reviewerSource: reviewerSource
          });
        });

        // Keep task status as pr_open for human review/merge
        await updateTaskStatus(task.id, 'pr_open', {
          escalated: false,
          last_reviewed_sha: headSha,
          last_review_verdict: JSON.stringify(aggregate)
        });
        return { merged: false, reason: 'Auto-merge policies prevented merge' };
      }
    } else {
      const revisionCount = task.pr_revision_count || 0;

      if (revisionCount < MAX_AUTO_REVISION_ATTEMPTS) {
        const nextRevisionCount = revisionCount + 1;
        console.log(`PR #${task.pr_number} rejected. Requesting revision from Jules (round ${nextRevisionCount}/${MAX_AUTO_REVISION_ATTEMPTS})...`);

        const revisionPrompt = `Revision round ${nextRevisionCount}/${MAX_AUTO_REVISION_ATTEMPTS}. Please revise. The following issues were found:\n${blockingIssues.concat(missingRequirements).join('\n')}\n${followUpInstructions.join('\n')}`;
        const githubFeedback = `**Automated review — changes requested (round ${nextRevisionCount}/${MAX_AUTO_REVISION_ATTEMPTS})**

Reviewer: ${reviewerSource || 'AI Reviewer'}
Risk level: ${finalRiskLevel}

Blocking issues:
${blockingIssues.concat(missingRequirements).map(issue => `- ${issue}`).join('\n') || '- See summary below.'}

Summary: ${summaryText}${followUpInstructions.length ? `\n\nSuggested fix:\n${followUpInstructions.join('\n')}` : ''}`;

        await sendReviewNotificationOnce(task, pr, `rejected-${finalRiskLevel}`, async () => {
          // A deliberate, bounded auto-revision round must be delivered even
          // when the same blocking issue repeats across rounds; dedupe/rate
          // limits still apply to every other message path.
          await jules.sendMessage(task.jules_session_id, revisionPrompt, { force: true });

          try {
            await github.requestChangesOnPR(task.pr_number, githubFeedback);
          } catch (reviewCommentErr) {
            console.warn(`requestChangesOnPR failed for PR #${task.pr_number}, falling back to a plain comment:`, reviewCommentErr.message);
            try {
              await github.addPRComment(task.pr_number, githubFeedback);
            } catch (commentErr) {
              console.warn(`addPRComment fallback also failed for PR #${task.pr_number}:`, commentErr.message);
            }
          }

          await telegram.sendPRBlockedNotification({
            taskTitle: task.title,
            prUrl: pr.html_url || task.pr_url,
            riskLevel: finalRiskLevel,
            blockingReason: blockingText || 'Failing verification requirements',
            julesFix: `Review blocking issues and update the PR (auto-revision round ${nextRevisionCount}/${MAX_AUTO_REVISION_ATTEMPTS})`,
            reviewerSource: reviewerSource,
            isHardStop: false
          });
        });

        // Always record the revision state on the task record so it transitions properly
        const feedbackItems = blockingIssues.concat(missingRequirements);
        const feedbackSummary = feedbackItems.join('; ') || 'Requested revisions for task criteria';
        await updateTaskStatus(task.id, 'running', {
          pr_revision_count: nextRevisionCount,
          last_review_feedback: feedbackSummary,
          last_reviewed_sha: headSha,
          last_review_verdict: JSON.stringify(aggregate)
        });

        return { merged: false, reason: blockingText };
      } else {
        // Revision limit reached: rejected work is never automatically merged,
        // regardless of the deprecated AUTO_MERGE_WITH_NOTES flag. Always
        // escalate to a human and keep the PR open.
        console.log(`PR #${task.pr_number} has exhausted ${MAX_AUTO_REVISION_ATTEMPTS} auto-revision attempts. Escalating to human, not messaging Jules again.`);

        const escalationComment = `**Automated review limit reached (${MAX_AUTO_REVISION_ATTEMPTS}/${MAX_AUTO_REVISION_ATTEMPTS} revision rounds)** — issues remain and Jules will not be messaged again automatically for this PR. A human needs to take over.

Reviewer: ${reviewerSource || 'AI Reviewer'}

Outstanding blocking issues:
${blockingText || 'See review summary in the supervisor QA log.'}`;

        await sendReviewNotificationOnce(task, pr, 'revision-limit-reached', async () => {
          try {
            await github.addPRComment(task.pr_number, escalationComment);
          } catch (commentErr) {
            console.warn(`Failed to post escalation comment on PR #${task.pr_number}:`, commentErr.message);
          }

          await telegram.sendPRBlockedNotification({
            taskTitle: task.title,
            prUrl: pr.html_url || task.pr_url,
            riskLevel: finalRiskLevel,
            blockingReason: `Auto-review limit reached (${MAX_AUTO_REVISION_ATTEMPTS}/${MAX_AUTO_REVISION_ATTEMPTS}) — ${blockingText || 'issues remain'}`,
            julesFix: 'Please review and fix this manually — Jules will not be auto-messaged again for this PR.',
            reviewerSource: reviewerSource,
            isHardStop: true
          });
        });

        await updateTaskStatus(task.id, 'pr_open', { escalated: true });
        return { merged: false, reason: blockingText, escalated: true };
      }
    }
  } catch (error) {
    console.error(`Error reviewing/merging PR #${task.pr_number} for task #${task.id}:`, error);
    throw error;
  }
}

/**
 * Automatically syncs (rebases/updates) all other open PRs on the phase branch
 * whenever a sibling PR is successfully merged into the phase branch.
 */
export async function autoSyncOtherOpenPRs(phaseBranch, mergedPrNumber) {
  if (!phaseBranch || phaseBranch === 'main') return;
  try {
    const openPRs = await github.getPRsForBranch(phaseBranch);
    for (const pr of openPRs) {
      if (pr.number === mergedPrNumber) continue;

      console.log(`[AutoResolver] Attempting branch sync for open PR #${pr.number} on base branch ${phaseBranch}...`);
      const success = await github.updatePRBranch(pr.number);
      if (success) {
        console.log(`[AutoResolver] Successfully updated base branch for PR #${pr.number}.`);
      } else {
        console.log(`[AutoResolver] PR #${pr.number} requires manual/rebase update on ${phaseBranch}. Logged quietly without messaging Jules.`);
      }
    }
  } catch (err) {
    console.warn(`[AutoResolver] Error auto-syncing open PRs for branch ${phaseBranch}:`, err.message);
  }
}
