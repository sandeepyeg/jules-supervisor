export interface InlineToken {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
}

export type OutcomeBlock =
  | { type: 'heading'; level: number; tokens: InlineToken[] }
  | { type: 'paragraph'; tokens: InlineToken[] }
  | { type: 'list'; ordered: boolean; items: InlineToken[][] }
  | { type: 'code'; language: string; code: string };

const BULLET_PATTERN = /^\s*[-*+]\s+(.*)$/;
const ORDERED_PATTERN = /^\s*\d+[.)]\s+(.*)$/;
const HEADING_PATTERN = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const FENCE_PATTERN = /^\s*```\s*([A-Za-z0-9_+.-]*)\s*$/;

/**
 * Small safe inline Markdown tokenizer. It only emits text and style flags so
 * callers render via Vue interpolation, never raw HTML.
 */
export function parseInlineMarkdown(input: string): InlineToken[] {
  const text = String(input || '');
  const tokens: InlineToken[] = [];
  let buffer = '';
  let bold = false;
  let italic = false;
  let code = false;

  const flush = () => {
    if (!buffer) return;
    tokens.push({
      text: buffer,
      bold: bold || undefined,
      italic: italic || undefined,
      code: code || undefined
    });
    buffer = '';
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '`') {
      flush();
      code = !code;
      continue;
    }
    if (!code && char === '*') {
      const double = text[index + 1] === '*';
      if (double) {
        flush();
        bold = !bold;
        index += 1;
        continue;
      }
      flush();
      italic = !italic;
      continue;
    }
    buffer += char;
  }
  flush();
  return tokens;
}

/**
 * Parses common agent-summary Markdown into a structured, safely renderable
 * block list: headings, paragraphs, ordered/unordered lists and code fences.
 */
export function parseOutcomeMarkdown(input: string): OutcomeBlock[] {
  const lines = String(input || '').replace(/\r\n/g, '\n').split('\n');
  const blocks: OutcomeBlock[] = [];
  let index = 0;

  const flushParagraph = (paragraphLines: string[]) => {
    if (paragraphLines.length === 0) return;
    blocks.push({
      type: 'paragraph',
      tokens: parseInlineMarkdown(paragraphLines.join(' ').trim())
    });
    paragraphLines.length = 0;
  };

  let paragraphLines: string[] = [];

  while (index < lines.length) {
    const line = lines[index];

    const fence = FENCE_PATTERN.exec(line);
    if (fence) {
      flushParagraph(paragraphLines);
      const language = fence[1] || '';
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) {
        codeLines.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) index += 1;
      blocks.push({ type: 'code', language, code: codeLines.join('\n') });
      continue;
    }

    if (!line.trim()) {
      flushParagraph(paragraphLines);
      index += 1;
      continue;
    }

    const heading = HEADING_PATTERN.exec(line);
    if (heading) {
      flushParagraph(paragraphLines);
      blocks.push({
        type: 'heading',
        level: heading[1].length,
        tokens: parseInlineMarkdown(heading[2])
      });
      index += 1;
      continue;
    }

    const bullet = BULLET_PATTERN.exec(line);
    const ordered = ORDERED_PATTERN.exec(line);
    if (bullet || ordered) {
      flushParagraph(paragraphLines);
      const isOrdered = Boolean(ordered);
      const items: InlineToken[][] = [];
      while (index < lines.length) {
        const current = lines[index];
        const match = isOrdered ? ORDERED_PATTERN.exec(current) : BULLET_PATTERN.exec(current);
        if (!match) break;
        items.push(parseInlineMarkdown(match[1].trim()));
        index += 1;
      }
      blocks.push({ type: 'list', ordered: isOrdered, items });
      continue;
    }

    paragraphLines.push(line);
    index += 1;
  }

  flushParagraph(paragraphLines);
  return blocks;
}
