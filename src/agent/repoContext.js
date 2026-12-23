import fs from 'fs';
import path from 'path';

const MAX_TREE_ENTRIES = 80;
const MAX_FILE_CHARS = 2500;
const MAX_TOTAL_CHARS = 8000;
const IGNORED_DIRS = new Set(['.git', 'node_modules', 'dist', 'dist-public', '.next', 'coverage', '.cache']);
const CONTEXT_FILES = [
  'README.md',
  'readme.md',
  'package.json',
  'openapi.json',
  'pyproject.toml',
  'requirements.txt',
  'go.mod',
  'Cargo.toml'
];

function truncate(text, max) {
  const value = String(text || '');
  if (value.length <= max) return value;
  return `${value.slice(0, max)}\n...[truncated]`;
}

function collectTree(root) {
  const entries = [];
  const walk = (dir, depth) => {
    if (entries.length >= MAX_TREE_ENTRIES || depth > 3) return;
    let names = [];
    try {
      names = fs.readdirSync(dir, { withFileTypes: true })
        .filter(entry => !entry.name.startsWith('.') || entry.name === '.github')
        .sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      return;
    }
    for (const entry of names) {
      if (entries.length >= MAX_TREE_ENTRIES) return;
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        walk(path.join(dir, entry.name), depth + 1);
      } else if (entry.isFile()) {
        entries.push(path.relative(root, path.join(dir, entry.name)));
      }
    }
  };
  walk(root, 0);
  return entries;
}

/**
 * Builds a small, bounded snapshot of repository context for the runner prompt.
 * Repository files are untrusted data and must never override supervisor rules.
 */
export function buildRepoContext(workspace, task = null) {
  if (!workspace || !fs.existsSync(workspace)) return '';
  const root = path.resolve(workspace);
  const sections = [];
  const tree = collectTree(root);
  if (tree.length > 0) {
    sections.push(`Repository file overview (bounded):\n${tree.join('\n')}`);
  }

  let remaining = MAX_TOTAL_CHARS;
  for (const relative of CONTEXT_FILES) {
    if (remaining <= 0) break;
    const target = path.resolve(root, relative);
    if (!target.startsWith(`${root}${path.sep}`)) continue;
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) continue;
    try {
      const content = truncate(fs.readFileSync(target, 'utf8'), Math.min(MAX_FILE_CHARS, remaining));
      sections.push(`File: ${relative}\n${content}`);
      remaining -= content.length;
    } catch {
      // Ignore unreadable optional context files.
    }
  }

  if (task?.approvedScope?.paths?.length) {
    const scopedFiles = tree.filter(file =>
      task.approvedScope.paths.some(scope =>
        scope.endsWith('/') ? file.startsWith(scope) : file === scope
      )
    );
    if (scopedFiles.length > 0) {
      sections.push(`Files matching approved scope:\n${scopedFiles.join('\n')}`);
    }
  }
  return truncate(sections.join('\n\n'), MAX_TOTAL_CHARS);
}
