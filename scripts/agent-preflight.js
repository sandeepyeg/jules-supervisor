import { runOperatorPreflight, applyPreflightReport } from '../src/agent/preflight.js';

const report = applyPreflightReport(runOperatorPreflight({ env: process.env }));
console.log(JSON.stringify(report, null, 2));
if (!report.ok) {
  console.error('\nOne or more runners are not ready. Fix the reported issues and re-run npm run agent:preflight.');
  process.exit(1);
}
