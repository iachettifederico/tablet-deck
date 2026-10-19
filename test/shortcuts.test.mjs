import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MODIFIERS, normalizeShortcut, toggleModifier } from '../public/shortcuts.mjs';

test('modifier choices and i3 aliases produce an X11 shortcut', () => {
  assert.deepEqual(MODIFIERS.map(modifier => modifier.value), ['super', 'ctrl', 'alt', 'shift']);
  assert.equal(normalizeShortcut('$mod+ret'), 'super+Return');
  assert.equal(normalizeShortcut('ctrl+$mod+ret'), 'ctrl+super+Return');
  assert.equal(toggleModifier('$mod+ret', 'super'), 'Return');
  assert.equal(toggleModifier('Return', 'super'), 'super+Return');
  assert.equal(toggleModifier('super+Return', 'ctrl'), 'super+ctrl+Return');
  assert.equal(toggleModifier('super+ctrl+Return', 'ctrl'), 'super+Return');
  assert.equal(toggleModifier('', 'shift'), 'shift');
});

test('existing X11 combinations are preserved and unsafe or malformed input stays rejected', () => {
  for (const keys of ['ctrl+alt+t', 'super+Return', 'ctrl+shift+s', 'XF86AudioPlay', 'Control_L+F12', 'a+b']) {
    assert.equal(normalizeShortcut(keys), keys);
  }
  for (const invalid of ['', '--help', '$unknown+ret', '$mod+--help', 'super++ret', 'super+$(date)', 'super+ret;echo', 'a'.repeat(151), null]) {
    assert.throws(() => normalizeShortcut(invalid), /Use key names joined with/);
  }
  assert.throws(() => toggleModifier('Return', 'unknown'), /Unknown modifier/);
});
