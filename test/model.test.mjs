import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moveButton, resizeGrid, upsertButton, removeButton, gridCells } from '../public/model.mjs';
const config = () => ({ schemaVersion: 1, revision: 0, layout: { type: 'grid', columns: 4, rows: 3 }, buttons: [], actions: [] });
const button = (id, x, y) => ({ id, label: id, icon: '▶', color: '#59e1c5', x, y, actionId: `a-${id}` });
const action = id => ({ id: `a-${id}`, type: 'keys', keys: 'ctrl+alt+t' });

test('create and edit a button retain position and independent action mapping without mutating input', () => {
  const before = config();
  const next = upsertButton(before, button('one', 2, 1), action('one'));
  assert.equal(before.buttons.length, 0);
  assert.equal(next.buttons[0].x, 2);
  assert.equal(next.actions[0].id, next.buttons[0].actionId);
  const edited = upsertButton(next, { ...next.buttons[0], label: 'Terminal' }, { ...next.actions[0], keys: 'super+Return' });
  assert.equal(edited.buttons.length, 1); assert.equal(edited.actions.length, 1);
  assert.equal(edited.buttons[0].label, 'Terminal'); assert.equal(edited.actions[0].keys, 'super+Return');
  assert.equal(next.buttons[0].label, 'one');
});
test('grid moves swap occupied cells, reject out-of-bounds cells and preserve actions', () => {
  const c = config(); c.buttons = [button('one', 0, 0), button('two', 1, 0)]; c.actions = [action('one'), action('two')];
  const next = moveButton(c, 'one', 1, 0);
  assert.deepEqual(next.buttons.map(b => [b.x, b.y]), [[1, 0], [0, 0]]);
  assert.deepEqual(next.actions, c.actions);
  assert.deepEqual(c.buttons.map(b => b.x), [0, 1]);
  assert.throws(() => moveButton(c, 'one', 4, 0), /outside/);
  assert.throws(() => moveButton(c, 'missing', 1, 0), /not found/);
  const cells = gridCells(next);
  assert.equal(cells.length, 12); assert.equal(cells[1].button.id, 'one');
});
test('resizing never silently discards buttons; deletion removes only unreferenced actions', () => {
  let c = upsertButton(config(), button('one', 3, 2), action('one'));
  assert.throws(() => resizeGrid(c, 3, 2), /Move or delete/);
  assert.throws(() => resizeGrid(c, 0, 3), /between 1 and 8/);
  c = resizeGrid(c, 5, 4); assert.equal(c.layout.type, 'grid'); assert.equal(c.buttons[0].x, 3);
  assert.deepEqual(removeButton(c, 'one').buttons, []); assert.deepEqual(removeButton(c, 'one').actions, []);
  assert.equal(c.buttons.length, 1);
});
