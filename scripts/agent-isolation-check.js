import { runIsolationCheck } from '../src/agent/isolationCheck.js';

const report = await runIsolationCheck({ env: process.env });
console.log(JSON.stringify(report, null, 2));
if (!report.ok) {
  console.error('\nWorker runtime isolation check FAILED. Use a dedicated worker account or container with filesystem isolation and no host git/GitHub credentials before running against private code.');
  process.exit(1);
}
