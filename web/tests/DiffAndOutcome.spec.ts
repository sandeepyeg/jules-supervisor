import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import OutcomeMarkdown from '../src/components/OutcomeMarkdown.vue';
import { parseUnifiedDiff } from '../src/diff';
import { parseInlineMarkdown, parseOutcomeMarkdown } from '../src/outcome';

describe('unified diff rendering helpers', () => {
  it('tracks old/new line numbers and addition/deletion counts', () => {
    const diff = [
      'diff --git a/src/form.js b/src/form.js',
      'index 66196c4..332364e 100644',
      '--- a/src/form.js',
      '+++ b/src/form.js',
      '@@ -1,3 +1,3 @@',
      ' export function buildPermitResponse(permitType = \'residential\') {',
      '-  return { permitType };',
      '+  return { permitType, contactPreference };',
      ' }'
    ].join('\n');
    const parsed = parseUnifiedDiff(diff);
    expect(parsed.additions).toBe(1);
    expect(parsed.deletions).toBe(1);
    expect(parsed.rows.map(row => row.kind)).toEqual([
      'meta', 'meta', 'meta', 'meta', 'hunk', 'context', 'del', 'add', 'context'
    ]);
    const removed = parsed.rows.find(row => row.kind === 'del')!;
    expect(removed.oldLine).toBe(2);
    expect(removed.marker).toBe('-');
    expect(removed.text).toBe('  return { permitType };');
    const added = parsed.rows.find(row => row.kind === 'add')!;
    expect(added.newLine).toBe(2);
    expect(added.marker).toBe('+');
    expect(added.text).toBe('  return { permitType, contactPreference };');
  });
});

describe('outcome Markdown rendering', () => {
  it('parses headings, lists, code fences and inline formatting without generating HTML', () => {
    const markdown = [
      '## Changes',
      '',
      '**`src/form.js`** now returns `contactPreference`.',
      '',
      '- Added the field',
      '- Kept the test passing',
      '',
      '```json',
      '{"permitType":"residential","contactPreference":"email"}',
      '```',
      '',
      '<script>alert(1)</script>'
    ].join('\n');
    const blocks = parseOutcomeMarkdown(markdown);
    expect(blocks.map(block => block.type)).toEqual(['heading', 'paragraph', 'list', 'code', 'paragraph']);
    expect(parseInlineMarkdown('**bold** and `code`').some(token => token.bold && token.text === 'bold')).toBe(true);
    expect(parseInlineMarkdown('**bold** and `code`').some(token => token.code && token.text === 'code')).toBe(true);

    const wrapper = mount(OutcomeMarkdown, { props: { text: markdown } });
    expect(wrapper.find('.outcome-md-heading').text()).toBe('Changes');
    expect(wrapper.findAll('.outcome-md-list li').map(item => item.text())).toEqual([
      'Added the field',
      'Kept the test passing'
    ]);
    expect(wrapper.find('.outcome-code-block').text()).toContain('"contactPreference":"email"');
    expect(wrapper.text()).toContain('<script>alert(1)</script>');
    expect(wrapper.find('script').exists()).toBe(false);
  });

  it('keeps technical details text wrapped inside the diff panel', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const css = fs.readFileSync(path.resolve(__dirname, '../src/styles.css'), 'utf8');
    expect(css).toMatch(/\.details-box pre[\s\S]*white-space:\s*pre-wrap/);
    expect(css).toMatch(/\.details-box pre[\s\S]*overflow-wrap:\s*anywhere/);
    expect(css).toMatch(/\.project-select-wrap select[\s\S]*appearance:\s*none/);
    expect(css).toMatch(/\.activity-page-size select[\s\S]*appearance:\s*none/);
  });
});
