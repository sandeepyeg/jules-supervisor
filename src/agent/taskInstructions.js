/**
 * Builds reviewed task instructions for self-hosted runner adapters.
 */

import { getCheckProfileDefinition } from './checkProfiles.js';

const CONTEXT_LIMITS = Object.freeze({
  issueBody: 12000,
  description: 6000,
  instructions: 6000,
  followUpText: 3000,
  failedCheckLog: 1800
});

function formatList(items) {
  if (!items || items.length === 0) return '- (none)';
  return items.map(item => `- ${item}`).join('\n');
}

export function truncateContextText(value, maxChars) {
  const text = String(value || '').trim();
  if (!maxChars || text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n...[truncated ${text.length - maxChars} chars]`;
}

function indentText(value, spaces = 4) {
  const prefix = ' '.repeat(spaces);
  return String(value || '').split('\n').map(line => `${prefix}${line}`).join('\n');
}

export function resolveCheckDefinition(task, env = process.env) {
  try {
    return getCheckProfileDefinition(task?.checkProfile, { env });
  } catch {
    return null;
  }
}

export function formatCheckDefinition(profile, definition = null) {
  const label = profile ? `${profile.id}@${profile.version}` : 'unknown';
  if (!definition || !Array.isArray(definition.checks) || definition.checks.length === 0) {
    return `Check profile: ${label} (check definitions are resolved by the supervisor)`;
  }
  const lines = definition.checks.map(check => {
    const required = check.required === false ? 'optional' : 'required';
    if (check.type === 'command') {
      const command = [check.command, ...(check.args || [])].filter(Boolean).join(' ');
      return `- ${check.checkKey} (command, ${required}): ${command}`;
    }
    if (check.type === 'openapi') {
      const fixtures = Array.isArray(check.fixtures) ? check.fixtures.join(', ') : '';
      return `- ${check.checkKey} (openapi, ${required}): validate ${fixtures || 'fixtures'} against ${check.specPath || 'openapi.json'}`;
    }
    return `- ${check.checkKey} (${check.type}, ${required})`;
  });
  return `Independent verification checks (${label}):\n${lines.join('\n')}`;
}

function formatFailedChecks(failedChecks) {
  if (!Array.isArray(failedChecks) || failedChecks.length === 0) return null;
  const lines = failedChecks.map(check => {
    const status = check.status || 'failed';
    const exit = check.exitCode !== null && check.exitCode !== undefined ? `, exit ${check.exitCode}` : '';
    const log = truncateContextText(check.logExcerpt || check.log || '', CONTEXT_LIMITS.failedCheckLog);
    return `### ${check.checkKey || 'check'} (${status}${exit})\n${log ? indentText(log) : '    (no log excerpt recorded)'}`;
  });
  return `Failed independent checks:\n${lines.join('\n\n')}`;
}

export function buildTaskPrompt({ task, followUp = null, checkDefinition = null }) {
  const scopePaths = task.approvedScope?.paths?.length
    ? formatList(task.approvedScope.paths)
    : '- (not restricted by path; stay within the approved scope summary)';
  const outOfScope = task.approvedScope?.outOfScope?.length
    ? formatList(task.approvedScope.outOfScope)
    : '- (none listed)';
  const issueBody = task.issueSnapshot?.body
    ? truncateContextText(task.issueSnapshot.body, CONTEXT_LIMITS.issueBody)
    : null;
  const issueSection = task.issueReference
    ? [
        `Issue reference: ${task.issueReference}`,
        task.issueSnapshot?.title ? `Issue title: ${task.issueSnapshot.title}` : null,
        issueBody ? `Issue body snapshot:\n${issueBody}` : null
      ].filter(Boolean).join('\n')
    : 'Issue: internal task (no GitHub issue is linked). Do not create a GitHub issue.';

  const sections = [
    '# Agent Supervisor task',
    task.title ? `Task title: ${task.title}` : null,
    'You are running in an isolated disposable checkout. Work only inside this workspace.',
    `Task reference: ${task.taskReference}`,
    `Repository: ${task.repositoryId}`,
    `Base commit: ${task.baseCommit}`,
    issueSection,
    task.description ? `What should change:\n${truncateContextText(task.description, CONTEXT_LIMITS.description)}` : null,
    `Acceptance criteria:\n${formatList(task.acceptanceCriteria)}`,
    `Approved scope: ${task.approvedScope.summary}\nAllowed paths:\n${scopePaths}\nOut of scope:\n${outOfScope}`,
    formatCheckDefinition(task.checkProfile, checkDefinition),
    task.instructions ? `Additional instructions:\n${truncateContextText(task.instructions, CONTEXT_LIMITS.instructions)}` : null
  ].filter(Boolean);

  if (followUp?.fallbackFromRunId) {
    const shared = followUp.sharedContext || {};
    sections.push([
      '## Fallback context',
      'This is a distinct attempt on a different runner after the previous attempt stopped.',
      `Previous attempt: ${followUp.previousAttempt} (run #${followUp.fallbackFromRunId}, ${followUp.previousRunnerId || 'unknown runner'})`,
      `Previous failure reason: ${followUp.previousFailureReason || 'unknown'}`,
      followUp.previousFailureCategory ? `Previous failure category: ${followUp.previousFailureCategory}` : null,
      shared.previousSummary ? `Shared previous summary: ${truncateContextText(shared.previousSummary, CONTEXT_LIMITS.followUpText)}` : 'Shared previous summary: (not shared by policy)',
      shared.previousQuestion ? `Shared previous question: ${truncateContextText(shared.previousQuestion, CONTEXT_LIMITS.followUpText)}` : 'Shared previous question: (not shared by policy)',
      shared.issueSnapshot?.title ? `Issue snapshot: ${shared.issueSnapshot.title}` : null
    ].filter(Boolean).join('\n'));
  } else if (followUp) {
    const failureSection = [
      '## Previous attempt failure context',
      'The previous attempt did not pass independent verification or was blocked. Correct the actual failure while keeping changes within the approved scope.',
      `Previous attempt: ${followUp.previousAttempt ?? 'unknown'}${followUp.correctedFromRunId ? ` (run #${followUp.correctedFromRunId})` : ''}`,
      followUp.previousFailureCategory ? `Previous failure category: ${followUp.previousFailureCategory}` : null,
      followUp.previousOutcome ? `Previous outcome:\n${truncateContextText(followUp.previousOutcome, CONTEXT_LIMITS.followUpText)}` : null,
      followUp.changedFiles?.length ? `Previously changed files: ${followUp.changedFiles.join(', ')}` : null,
      formatFailedChecks(followUp.failedChecks)
    ].filter(Boolean).join('\n');
    if (followUp.correctedFromRunId || followUp.failedChecks?.length || followUp.previousOutcome) {
      sections.push(failureSection);
    } else {
      sections.push([
        '## Follow-up context',
        'A previous attempt stopped for human input. Retain this context while producing the corrected attempt.',
        `Previous attempt: ${followUp.previousAttempt}`,
        `Previous question: ${truncateContextText(followUp.previousQuestion || '(not recorded)', CONTEXT_LIMITS.followUpText)}`,
        `Previous summary: ${truncateContextText(followUp.previousSummary || '(not recorded)', CONTEXT_LIMITS.followUpText)}`,
        `Human response: ${truncateContextText(followUp.humanResponse || '', CONTEXT_LIMITS.followUpText)}`
      ].join('\n'));
    }
  }

  sections.push([
    '## Rules',
    '- Implement the acceptance criteria within the approved scope. Keep changes minimal and coherent.',
    '- Do not push branches, open pull requests, merge, create GitHub issues, install credentials, or bypass permissions.',
    '- The supervisor runs independent checks after you finish. Do not claim checks passed; report only what you changed.',
    '- If a previous check failed, address that exact failure rather than changing the fixture or check definitions to hide it.',
    '- If requirements are genuinely unclear or missing information is required, do not guess or edit files. End your final response with a line: QUESTION: <your question>',
    '- If you cannot safely complete the work, end with: BLOCKED: <reason>'
  ].join('\n'));

  return sections.join('\n\n');
}

/**
 * Classifies a runner's final text for the explicit QUESTION/BLOCKED markers.
 */
export function classifyFinalText(text) {
  const finalText = String(text || '').trim();
  const questionMatch = finalText.match(/^QUESTION:\s*(.+)$/im);
  if (questionMatch) {
    return {
      outcome: 'needs_input',
      question: questionMatch[1].trim(),
      summary: finalText.replace(/^QUESTION:.*$/im, '').trim() || 'Runner requested clarification'
    };
  }
  const blockedMatch = finalText.match(/^BLOCKED:\s*(.+)$/im);
  if (blockedMatch) {
    return {
      outcome: 'blocked',
      reason: blockedMatch[1].trim(),
      summary: finalText.replace(/^BLOCKED:.*$/im, '').trim() || blockedMatch[1].trim()
    };
  }
  return { outcome: 'completed', summary: finalText };
}
