# Agent Supervisor inventory (AS-01)

Recorded on 2026-12-21 from public `main` at commit `45d04b4`.

## Workspace state

- The connected checkout was clean at `45d04b4` on branch `feature/agent-supervisor`.
- No uncommitted exploratory changes were present in this checkout. The exploratory checkout was left untouched.
- Implementation branch: `feature/agent-supervisor-foundation`, created from `main` / `origin/main` at `45d04b4`.
- Remote head at the time of inventory: `45d04b420d3b51cce94e9b53e528f723041ba083`.

## Entry points

| Area | Entry point | Notes |
| --- | --- | --- |
| Server | `server.js` (`npm start`, `npm run dev`) | Express 4 app. Registers `/api/phases`, `/api/status`, `/api/webhook`, `/api/tasks`, serves the dashboard at `/`, and runs `runSchema()` on startup. |
| Legacy runner | `src/core/poller.js` + `src/core/taskManager.js` | Starts a per-phase poller and launches Jules sessions through `src/services/jules.js`. |
| Legacy session flow | `src/core/sessionHandler.js`, `src/core/questionHandler.js`, `src/core/prReviewer.js` | Handles Jules activities, question escalation, PR review, and auto-merge policy. |
| Legacy dashboard | `src/portal/index.html` | Single HTML/CSS/JS dashboard served by `GET /`. |
| Database | `src/db/connection.js`, `src/db/schema.sql`, `src/db/queries.js` | MySQL 8 via `mysql2`; in-memory mock database when `NODE_ENV=test` or MySQL is unreachable. |
| Tests | `tests/*.test.js` | Node's built-in test runner via `npm test`. |
| GitHub | `src/services/github.js` | GitHub REST integration using the configured `GITHUB_OWNER` / `GITHUB_REPO`. |
| AI routing | `src/services/ai.js` | Gemini primary, OpenRouter backup for legacy question handling and PR review. |
| Telegram | `src/services/telegram.js` | Escalation webhook / long polling. |

## Entry points to preserve

- Existing legacy tables `epics`, `phases`, `tasks`, `qa_log`, `telegram_pending`, including `tasks.jules_session_id` and all historical records.
- Existing API routes and dashboard until the new flow and Vue UI are verified.
- Existing safety policy: no automation merges into `main`; phase branch is the allowed base for phase work.
