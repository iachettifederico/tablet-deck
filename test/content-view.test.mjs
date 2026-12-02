import test from 'node:test';
import assert from 'node:assert/strict';
import { contentPresentation } from '../public/content-view.mjs';

test('command content defaults to an icon above its plain output', () => {
  assert.deepEqual(contentPresentation({ type: 'command', refreshSeconds: 5 }, { available: true, text: '<img src=x onerror=alert(1)>' }), {
    command: true, showIcon: true, iconPosition: 'above', fontPreset: 'default', state: 'ready', text: '<img src=x onerror=alert(1)>',
  });
});

test('text-only command content, loading, empty output, and unavailable output have distinct presentation states', () => {
  assert.deepEqual(contentPresentation({ type: 'command', refreshSeconds: 5 }, undefined), {
    command: true, showIcon: true, iconPosition: 'above', fontPreset: 'default', state: 'loading', text: 'Loading…',
  });
  assert.deepEqual(contentPresentation({ type: 'command', refreshSeconds: 5, showIcon: false }, { available: true, text: '' }), {
    command: true, showIcon: false, iconPosition: 'text-only', fontPreset: 'default', state: 'empty', text: 'No output',
  });
  assert.deepEqual(contentPresentation({ type: 'command', refreshSeconds: 5, showIcon: true, iconPosition: 'beside', fontSize: 'large' }, { available: false, text: '', error: 'ignored' }), {
    command: true, showIcon: true, iconPosition: 'beside', fontPreset: 'large', state: 'error', text: 'Command content is unavailable.',
  });
});

test('larger font presets preserve content state, icons, and command behavior', () => {
  for (const fontPreset of ['large', 'extra-large']) assert.deepEqual(contentPresentation({ type: 'command', refreshSeconds: 5, fontSize: fontPreset }, { available: true, text: 'ready' }), {
    command: true, showIcon: true, iconPosition: 'above', fontPreset, state: 'ready', text: 'ready',
  });
});

test('non-command slots retain the existing icon and label renderer', () => {
  assert.equal(contentPresentation(undefined, { available: true, text: 'ignored' }), undefined);
});
