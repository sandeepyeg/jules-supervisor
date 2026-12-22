import './src/core/env.js';
import express from 'express';
import 'express-async-errors';
import cors from 'cors';
import { fileURLToPath } from 'url';
import path from 'path';
import fs from 'fs';
import http from 'http';
import https from 'https';
import { execSync } from 'child_process';

import { pool, runSchema, useMockDb } from './src/db/connection.js';
import { getPollerHealth, startPoller, startupGitHubScan } from './src/core/poller.js';
import phasesRouter from './src/api/phases.js';
import statusRouter from './src/api/status.js';
import webhookRouter from './src/api/webhook.js';
import tasksRouter from './src/api/tasks.js';
import runsRouter from './src/api/runs.js';
import repositoriesRouter from './src/api/repositories.js';
import planningRouter from './src/api/planning.js';
import { setupWebhook } from './src/services/telegram.js';
import { securityBlocker } from './src/api/securityBlocker.js';
import { recoverInterruptedRuns } from './src/agent/runEngine.js';
import { initializeRunners } from './src/agent/adapters/initialize.js';
import { RunWorker } from './src/agent/runWorker.js';
import { prepareDisposableWorkspace } from './src/agent/workspace.js';
import { verifyRunCandidate } from './src/agent/verification.js';

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webDistDir = path.join(__dirname, 'web', 'dist');

// Built Vue assets are static files with source-map-safe names; serve only the
// dedicated /app/assets prefix before the sensitive-path blocker.
if (fs.existsSync(path.join(webDistDir, 'assets'))) {
  app.use('/app/assets', express.static(path.join(webDistDir, 'assets'), {
    maxAge: '1h',
    immutable: true
  }));
}

// Strict Express-level request blocker to prevent sensitive/config file exposure and directory traversal
app.use(securityBlocker);

// Serve legacy web portal at / (kept until the new flow is verified/cut over)
app.get('/', (req, res) => {
  res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.sendFile(path.join(__dirname, 'src/portal/index.html'));
});

// Serve the new Vue app under /app, including client-side routes and public
// homepage/demo. Account onboarding does not exist yet, so it stays separate
// from the legacy root UI until cutover.
app.get(['/app', '/app/*'], (req, res) => {
  const indexPath = path.join(webDistDir, 'index.html');
  if (!fs.existsSync(indexPath)) {
    return res.status(503).send('Agent Supervisor Vue app is not built. Run npm run build in web/.');
  }
  res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.sendFile(indexPath);
});

app.get('/health', async (req, res) => {
  try {
    const [dbPing] = await pool.query('SELECT 1');
    res.json({
      ok: true,
      uptimeSeconds: Math.round(process.uptime()),
      db: {
        ok: true,
        mode: useMockDb ? 'mock' : 'mysql',
        ping: dbPing?.[0] || null
      },
      pollers: getPollerHealth(),
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    res.status(503).json({
      ok: false,
      uptimeSeconds: Math.round(process.uptime()),
      error: error.message,
      pollers: getPollerHealth(),
      timestamp: new Date().toISOString()
    });
  }
});

// Register API routes
app.use('/api/phases', phasesRouter);
app.use('/api/status', statusRouter);
app.use('/api/webhook', webhookRouter);
app.use('/api/tasks', tasksRouter);
app.use('/api/runs', runsRouter);
app.use('/api/repositories', repositoriesRouter);
app.use('/api/planning', planningRouter);

// Global error handler
app.use((err, req, res, next) => {
  console.error('Unhandled Application Error:', err);
  res.status(500).json({ error: err.message || 'Internal Server Error' });
});

// Run DB table initialization
await runSchema();

// Surface any Agent Supervisor runs whose worker lease expired while the server was down.
try {
  const interruptedRuns = await recoverInterruptedRuns();
  if (interruptedRuns.length > 0) {
    console.warn(`Marked ${interruptedRuns.length} Agent Supervisor run(s) as interrupted for reconciliation.`);
  }
} catch (error) {
  console.warn('Failed to recover expired Agent Supervisor runs:', error.message);
}

// Discover pinned runner CLIs and publish non-secret readiness for settings/launch.
try {
  const { report } = initializeRunners({ env: process.env });
  const ready = Object.values(report.runners).filter(runner => runner.ready).map(runner => runner.runnerId);
  console.log(`Agent Supervisor runner preflight complete. Ready runners: ${ready.length ? ready.join(', ') : 'none'}`);
} catch (error) {
  console.warn('Agent Supervisor runner preflight failed:', error.message);
}

// Optional self-hosted worker loop that claims queued runs and executes the selected adapter.
let agentWorker = null;
if (process.env.AGENT_WORKER_ENABLED === 'true') {
  try {
    const sourceRepoPath = process.env.AGENT_REPOSITORY_SOURCE_DIR;
    const workspaceRoot = process.env.AGENT_WORKSPACE_ROOT;
    const autoVerify = process.env.AGENT_AUTO_VERIFY === 'true';
    const leaseMs = parseInt(process.env.AGENT_WORKER_LEASE_MS || '30000', 10);
    agentWorker = new RunWorker({
      workerId: process.env.AGENT_WORKER_ID || `supervisor-${process.pid}`,
      leaseMs,
      workspaceFactory: run => {
        if (!sourceRepoPath) {
          throw new Error('AGENT_REPOSITORY_SOURCE_DIR is required when the Agent Supervisor worker is enabled');
        }
        return prepareDisposableWorkspace({
          sourceRepoPath,
          baseCommit: run.base_commit,
          workspaceRoot,
          runId: run.id,
          env: process.env
        });
      },
      verifier: autoVerify
        ? async (runId, options = {}) => verifyRunCandidate({
            runId,
            workerId: options.workerId || agentWorker?.workerId || process.env.AGENT_WORKER_ID || null,
            claimToken: options.claimToken ?? null,
            manageLease: options.manageLease ?? false,
            signal: options.signal ?? null,
            leaseMs,
            sourceRepoPath,
            workspaceRoot,
            env: process.env
          })
        : null
    });
    await agentWorker.recoverExpiredRuns();
    agentWorker.start({
      pollIntervalMs: parseInt(process.env.AGENT_WORKER_POLL_INTERVAL_MS || '2000', 10)
    });
    console.log(`Agent Supervisor worker started (${agentWorker.workerId}).`);
  } catch (error) {
    console.error('Failed to start Agent Supervisor worker:', error.message);
  }
}

// Auto-resume legacy Jules pollers on start unless cutover disabled them.
if (process.env.AGENT_LEGACY_JULES_ENABLED === 'false') {
  console.log('Legacy Jules pollers disabled by AGENT_LEGACY_JULES_ENABLED=false. Historical records remain readable.');
} else {
  try {
    const [activePhases] = await pool.query("SELECT id FROM phases WHERE status = 'active'");
    for (const phase of activePhases) {
      startPoller(phase.id);
      console.log(`Resumed background supervisor poller for phase #${phase.id}`);
    }
    // Immediately scan GitHub for open PRs on running tasks (catches PRs opened while server was down)
    startupGitHubScan().then(() => console.log('[StartupScan] GitHub PR scan complete.')).catch(e => console.warn('[StartupScan] Error:', e.message));
  } catch (error) {
    console.error('Failed to resume active pollers on startup:', error);
  }
}

const PORT = process.env.PORT || 3000;
const USE_HTTPS = process.env.USE_HTTPS === 'true';

let server;

if (USE_HTTPS) {
  const keyPath = path.join(__dirname, 'server.key');
  const certPath = path.join(__dirname, 'server.crt');

  if (!fs.existsSync(keyPath) || !fs.existsSync(certPath)) {
    try {
      console.log('Generating self-signed SSL certificate with SAN for HTTPS server...');
      execSync(`openssl req -x509 -newkey rsa:2048 -nodes -keyout "${keyPath}" -out "${certPath}" -days 365 -subj "/CN=localhost" -addext "subjectAltName=DNS:localhost,IP:127.0.0.1"`);
    } catch (certErr) {
      console.error('Failed to generate self-signed SSL cert via openssl:', certErr.message);
    }
  }

  if (fs.existsSync(keyPath) && fs.existsSync(certPath)) {
    const options = {
      key: fs.readFileSync(keyPath),
      cert: fs.readFileSync(certPath)
    };
    server = https.createServer(options, app);
    console.log('Starting HTTPS server...');
  } else {
    console.warn('SSL key/cert missing, falling back to HTTP server.');
    server = http.createServer(app);
  }
} else {
  server = http.createServer(app);
}

async function shutdownAgentWorker() {
  if (agentWorker) {
    try {
      await agentWorker.stop();
    } catch {
      // ignore worker shutdown errors
    }
  }
}
process.on('SIGTERM', () => { shutdownAgentWorker().finally(() => process.exit(0)); });
process.on('SIGINT', () => { shutdownAgentWorker().finally(() => process.exit(0)); });

server.listen(PORT, async () => {
  console.log(`Supervisor online and listening on port ${PORT} (${USE_HTTPS ? 'HTTPS' : 'HTTP'})`);
  
  // If a Telegram Webhook URL is specified in .env, register it
  const webhookUrl = process.env.TELEGRAM_WEBHOOK_URL;
  if (webhookUrl && !webhookUrl.startsWith('your_')) {
    try {
      await setupWebhook(webhookUrl);
    } catch (error) {
      console.error('Failed to configure Telegram Webhook on startup:', error);
    }
  }
});
