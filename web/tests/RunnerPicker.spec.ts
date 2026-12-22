import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import RunnerPicker from '../src/components/RunnerPicker.vue';
import type { RunnerReadiness } from '../src/types';

const runners: RunnerReadiness[] = [
  { id: 'claude_code', displayName: 'Claude Code', enabled: true, isDefault: true, configured: true, ready: true, version: '2.1.295', reason: null },
  { id: 'codex', displayName: 'Codex', enabled: true, isDefault: false, configured: true, ready: true, version: '0.150.1', reason: null },
  { id: 'opencode', displayName: 'OpenCode', enabled: true, isDefault: false, configured: true, ready: false, version: '2.5.1', reason: 'OPENCODE_CONFIG_DIR missing' },
  { id: 'hidden_runner', displayName: 'Hidden Runner', enabled: false, isDefault: false, configured: true, ready: true, version: '1.0.0', reason: null }
];

describe('RunnerPicker launch selection (AS-23, AS-32, AS-35)', () => {
  it('shows repo default plus enabled runners with readiness and disables unavailable choices', async () => {
    const wrapper = mount(RunnerPicker, {
      props: { modelValue: '', runners, defaultRunner: 'claude_code' }
    });
    const text = wrapper.text();
    expect(text).toContain('Use repo default');
    expect(text).toContain('Claude Code@2.1.295');
    expect(text).toContain('Codex');
    expect(text).toContain('OPENCODE_CONFIG_DIR missing');
    expect(text).not.toContain('Hidden Runner');

    const radios = wrapper.findAll('input[type="radio"]');
    const opencode = radios.find(radio => (radio.element as HTMLInputElement).value === 'opencode');
    expect((opencode!.element as HTMLInputElement).disabled).toBe(true);
    const codex = radios.find(radio => (radio.element as HTMLInputElement).value === 'codex');
    expect((codex!.element as HTMLInputElement).disabled).toBe(false);

    await codex!.trigger('change');
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['codex']);
    const defaultRadio = radios.find(radio => (radio.element as HTMLInputElement).value === '');
    await defaultRadio!.trigger('change');
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['']);
  });

  it('shows empty state when no runners are enabled and disables default', () => {
    const wrapper = mount(RunnerPicker, {
      props: { modelValue: '', runners: runners.map(runner => ({ ...runner, enabled: false })), defaultRunner: null }
    });
    expect(wrapper.text()).toContain('No runners are enabled');
    const defaultRadio = wrapper.find('input[type="radio"]');
    expect((defaultRadio.element as HTMLInputElement).disabled).toBe(true);
  });
});
