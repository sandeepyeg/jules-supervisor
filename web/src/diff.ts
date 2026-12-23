export type DiffRowKind = 'meta' | 'hunk' | 'add' | 'del' | 'context';

export interface DiffRow {
  kind: DiffRowKind;
  oldLine: number | null;
  newLine: number | null;
  marker: string;
  text: string;
}

export interface ParsedDiff {
  rows: DiffRow[];
  additions: number;
  deletions: number;
}

const META_PREFIXES = [
  'diff --git ',
  'index ',
  '--- ',
  '+++ ',
  'new file mode ',
  'deleted file mode ',
  'similarity index ',
  'rename from ',
  'rename to ',
  'old mode ',
  'new mode ',
  '\\ No newline'
];

/**
 * Parses a unified diff into display rows with old/new line numbers.
 * No HTML is generated; callers render row text as plain Vue interpolation.
 */
export function parseUnifiedDiff(input: string): ParsedDiff {
  const source = String(input || '').replace(/\r\n/g, '\n');
  const lines = source.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();

  const rows: DiffRow[] = [];
  let oldLine: number | null = null;
  let newLine: number | null = null;
  let additions = 0;
  let deletions = 0;

  for (const line of lines) {
    if (line.startsWith('@@')) {
      const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (match) {
        oldLine = Number.parseInt(match[1], 10);
        newLine = Number.parseInt(match[2], 10);
      }
      rows.push({ kind: 'hunk', oldLine: null, newLine: null, marker: '', text: line });
      continue;
    }
    if (META_PREFIXES.some(prefix => line.startsWith(prefix))) {
      rows.push({ kind: 'meta', oldLine: null, newLine: null, marker: '', text: line });
      continue;
    }
    if (line.startsWith('+')) {
      rows.push({
        kind: 'add',
        oldLine: null,
        newLine,
        marker: '+',
        text: line.slice(1)
      });
      if (newLine !== null) newLine += 1;
      additions += 1;
      continue;
    }
    if (line.startsWith('-')) {
      rows.push({
        kind: 'del',
        oldLine,
        newLine: null,
        marker: '-',
        text: line.slice(1)
      });
      if (oldLine !== null) oldLine += 1;
      deletions += 1;
      continue;
    }
    const contextText = line.startsWith(' ') ? line.slice(1) : line;
    rows.push({
      kind: 'context',
      oldLine,
      newLine,
      marker: ' ',
      text: contextText
    });
    if (oldLine !== null) oldLine += 1;
    if (newLine !== null) newLine += 1;
  }

  return { rows, additions, deletions };
}
