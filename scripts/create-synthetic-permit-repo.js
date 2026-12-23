import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';

function fail(message) {
  console.error(`Error: ${message}`);
  process.exit(1);
}

const targetArg = process.argv[2];
if (!targetArg) {
  fail('Usage: node scripts/create-synthetic-permit-repo.js <target-directory>');
}
const target = path.resolve(targetArg);
if (target === path.resolve('.')) {
  fail('Choose a new target directory outside the supervisor repository');
}
if (fs.existsSync(target) && fs.readdirSync(target).length > 0) {
  fail(`Target directory is not empty: ${target}`);
}

const files = {
  'package.json': JSON.stringify({
    name: 'synthetic-permit-app',
    version: '1.0.0',
    private: true,
    type: 'module',
    scripts: {
      test: 'node test.js'
    }
  }, null, 2) + '\n',
  'README.md': `# Synthetic Permit Application (fictional data only)

This repository is a deterministic synthetic fixture for the Agent Supervisor
live workflow smoke test. It contains no real client, applicant, or government data.
Do not connect real permits or personal information.

Base state intentionally has a valid ordinary unit test while the response
fixture is missing the \`contactPreference\` property required by \`openapi.json\`.
First agent attempts that add form logic without updating the fixture should be
blocked by the independent API-contract check; a human follow-up should request
a corrected candidate that updates both \`src/form.js\` and
\`fixtures/api-responses.json\`.
`,
  'src/form.js': `export function buildPermitResponse(permitType = 'residential') {
  return { permitType };
}
`,
  'test.js': `import { buildPermitResponse } from './src/form.js';

const response = buildPermitResponse('residential');
if (response.permitType !== 'residential') {
  console.error('Unexpected permit type');
  process.exit(1);
}
console.log('synthetic permit unit test passed');
`,
  'openapi.json': JSON.stringify({
    openapi: '3.0.0',
    info: { title: 'Synthetic Permit API', version: '1.0.0' },
    paths: {
      '/permits': {
        post: {
          summary: 'Create a fictional permit response',
          responses: {
            '201': {
              description: 'Synthetic permit response',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: ['permitType', 'contactPreference'],
                    additionalProperties: false,
                    properties: {
                      permitType: { type: 'string', enum: ['residential', 'commercial'] },
                      contactPreference: { type: 'string', enum: ['email', 'phone'] }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }, null, 2) + '\n',
  'fixtures/api-responses.json': JSON.stringify({
    responses: [
      {
        method: 'post',
        path: '/permits',
        status: 201,
        body: { permitType: 'residential' }
      }
    ]
  }, null, 2) + '\n'
};

fs.mkdirSync(target, { recursive: true });
for (const [relativePath, content] of Object.entries(files)) {
  const fullPath = path.join(target, relativePath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content, 'utf8');
}

const git = args => execFileSync('git', args, {
  cwd: target,
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true
}).trim();

git(['init', '-b', 'main']);
git(['config', 'user.name', 'Synthetic Fixture']);
git(['config', 'user.email', 'synthetic-fixture@example.invalid']);
git(['config', 'commit.gpgsign', 'false']);
git(['add', '-A']);
git(['commit', '-m', 'Initial synthetic permit application fixture']);
git(['branch', 'feature/phase-10']);
const baseCommit = git(['rev-parse', 'HEAD']);

console.log(JSON.stringify({
  ok: true,
  target,
  baseCommit,
  branches: ['main', 'feature/phase-10'],
  files: Object.keys(files),
  externalMutation: false,
  nextSteps: [
    'Push this repository to an explicitly authorized synthetic GitHub repository (never a production repository).',
    'Create or confirm feature/phase-10 as the allowed phase branch.',
    'Configure Agent Supervisor repository/worker/check settings and run agent preflight plus the live isolation probe in a supported worker boundary.'
  ]
}, null, 2));
