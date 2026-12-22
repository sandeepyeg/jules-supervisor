/**
 * Builds reviewed task instructions for self-hosted runner adapters.
 */

function formatList(items) {
  if (!items || items.length === 0) return '- (none)';
  return items.map(item => `- ${item}`).join('\n');
}

export function buildTaskPrompt({ task, followUp = null }) {
  const scopePaths = task.approvedScope?.paths?.length
    ? formatList(task.approvedScope.paths)
    : '- (not restricted by path; stay within the approved scope summary)';
  const outOfScope = task.approvedScope?.outOfScope?.length
    ? formatList(task.approvedScope.outOfScope)
    : '- (none listed)';
  const issueSection = task.issueReference
    ? [
        `Issue reference: ${task.issueReference}`,
        task.issueSnapshot?.title ? `Issue title: ${task.issueSnapshot.title}` : null,
        task.issueSnapshot?.body ? `Issue body snapshot:\n${task.issueSnapshot.body}` : null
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
    task.description ? `What should change:\n${task.description}` : null,
    `Acceptance criteria:\n${formatList(task.acceptanceCriteria)}`,
    `Approved scope: ${task.approvedScope.summary}\nAllowed paths:\n${scopePaths}\nOut of scope:\n${outOfScope}`,
    `Check profile: ${task.checkProfile.id}@${task.checkProfile.version}`,
    task.instructions ? `Additional instructions:\n${task.instructions}` : null
  ].filter(Boolean);

  if (followUp?.fallbackFromRunId) {
    const shared = followUp.sharedContext || {};
    sections.push([
      '## Fallback context',
      'This is a distinct attempt on a different runner after the previous attempt stopped.',
      `Previous attempt: ${followUp.previousAttempt} (${followUp.previousRunnerId || 'unknown runner'})`,
      `Previous failure reason: ${followUp.previousFailureReason || 'unknown'}`,
      shared.previousSummary ? `Shared previous summary: ${shared.previousSummary}` : 'Shared previous summary: (not shared by policy)',
      shared.previousQuestion ? `Shared previous question: ${shared.previousQuestion}` : 'Shared previous question: (not shared by policy)',
      shared.issueSnapshot?.title ? `Issue snapshot: ${shared.issueSnapshot.title}` : null
    ].filter(Boolean).join('\n'));
  } else if (followUp) {
    sections.push([
      '## Follow-up context',
      'A previous attempt stopped for human input. Retain this context while producing the corrected attempt.',
      `Previous attempt: ${followUp.previousAttempt}`,
      `Previous question: ${followUp.previousQuestion || '(not recorded)'}`,
      `Previous summary: ${followUp.previousSummary || '(not recorded)'}`,
      `Human response: ${followUp.humanResponse}`
    ].join('\n'));
  }

  sections.push([
    '## Rules',
    '- Implement the acceptance criteria within the approved scope. Keep changes minimal and coherent.',
    '- Do not push branches, open pull requests, merge, create GitHub issues, install credentials, or bypass permissions.',
    '- The supervisor runs independent checks after you finish. Do not claim checks passed; report only what you changed.',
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
