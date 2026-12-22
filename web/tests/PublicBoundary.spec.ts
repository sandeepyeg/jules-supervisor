import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const publicRoot = path.resolve(__dirname, '../src/public');
const repoRoot = path.resolve(__dirname, '../..');

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(ts|vue)$/.test(entry.name) ? [full] : [];
  });
}

function importSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  const pattern = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source))) specifiers.push(match[1]);
  return specifiers;
}

describe('Public artifact import boundary', () => {
  it('public source imports only Vue, Vue Router and files within src/public', () => {
    const files = sourceFiles(publicRoot);
    expect(files.length).toBeGreaterThan(6);
    const violations: string[] = [];
    for (const file of files) {
      const source = fs.readFileSync(file, 'utf8');
      for (const specifier of importSpecifiers(source)) {
        if (specifier === 'vue' || specifier === 'vue-router') continue;
        if (specifier === '../styles.css' && file === path.join(publicRoot, 'main.ts')) continue;
        if (!specifier.startsWith('.')) {
          violations.push(`${path.relative(publicRoot, file)} -> ${specifier}`);
          continue;
        }
        const resolved = path.resolve(path.dirname(file), specifier);
        if (resolved !== publicRoot && !resolved.startsWith(publicRoot + path.sep)) {
          violations.push(`${path.relative(publicRoot, file)} -> ${specifier}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('public source contains no operator API client, session bootstrap or private route imports', () => {
    const sources = sourceFiles(publicRoot).map(file => fs.readFileSync(file, 'utf8'));
    const source = sources.join('\n');
    expect(source).not.toMatch(/agent_supervisor_portal_key|\/api\/projects|\/api\/runs|\/api\/repositories/);
    expect(source).not.toMatch(/src\/main\.ts/);
    const html = fs.readFileSync(path.resolve(__dirname, '../public-site.html'), 'utf8');
    expect(html).toContain('src="/src/public/main.ts"');
    expect(html).not.toContain('src/main.ts');
  });

  it('public self-host anchor and linked documentation targets exist in the repository', () => {
    const readme = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');
    expect(readme).toMatch(/^## Self-hosting$/m);
    const linkedFiles = [
      'docs/self-hosting/README.md',
      'docs/public-site-deployment.md',
      'docs/agent-supervisor/runner-setup.md',
      'docs/agent-supervisor/deployment.md',
      'docs/agent-supervisor/trust-boundary.md',
      'docs/agent-supervisor/m5-live-runbook.md'
    ];
    for (const file of linkedFiles) {
      expect(fs.existsSync(path.join(repoRoot, file)), file).toBe(true);
    }
  });
});
