# Work items, issues and dependencies

Agent Supervisor is the one place to plan an epic, organize stories and tasks, set dependencies, and start runs. GitHub remains where code and pull requests live.

Each story or task has three issue options:

| Option | Behavior |
| --- | --- |
| **Link an existing GitHub issue** | Select the issue in Agent Supervisor and track the work from there. Preserve the source URL and issue snapshot. |
| **Create a GitHub issue** | Preview title, description, and acceptance criteria in Agent Supervisor, then publish from an explicit operator action. Link the new issue back to the task. |
| **Keep it internal** | Save the task only in Agent Supervisor. It can still have dependencies, run an agent, and produce a drafted PR without a GitHub issue. |

## Guardrails

- **Internal is the default for new tasks.** Creating a task, asking an agent to break down an epic, or starting a run never automatically creates GitHub issues.
- Creating an issue is always an explicit preview-then-publish action.
- **Dependencies are independent of issue visibility.** Under a story, API/UI/testing tasks can stay internal while the supervisor waits for the API task to merge before starting the UI task.
- **Publication is separate from planning and runs.** Draft PR publication and issue creation require explicit operator actions; merging remains a human decision governed by repository rules.

## Implementation status

- Public task contract supports internal tasks (`taskReference` with `issueReference: null`) and linked/created issues (`issueReference` + optional snapshot), and rejects provider/runner fields.
- Issue import, preview/publish, linking back, and the Vue planning UI are tracked in later slices (AS-16, AS-23, AS-28).
