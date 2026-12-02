import { allButtons, getTab } from './tabs.mjs';

function inside(layout, x, y) {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < layout.columns && y < layout.rows;
}
function selected(config, tabId) {
  return getTab(config, tabId);
}
function span(value, name) {
  if (value === undefined) return 1;
  if (!Number.isInteger(value) || value < 1 || value > 8) throw new Error(`${name} span must be an integer between 1 and 8.`);
  return value;
}
export function buttonSize(button) {
  return { columns: span(button.colSpan, 'Column'), rows: span(button.rowSpan, 'Row') };
}
export function validateButtonPlacement(layout, buttons) {
  const occupied = new Set();
  for (const button of buttons) {
    const { columns, rows } = buttonSize(button);
    for (let dy = 0; dy < rows; dy++) for (let dx = 0; dx < columns; dx++) {
      const x = button.x + dx; const y = button.y + dy;
      if (!inside(layout, x, y)) throw new Error('Button footprint is outside the grid.');
      const cell = `${x},${y}`;
      if (occupied.has(cell)) throw new Error('Button footprint overlaps another button.');
      occupied.add(cell);
    }
  }
  return true;
}
export function gridCells(config, tabId) {
  const { layout, buttons } = selected(config, tabId);
  const { columns, rows } = layout;
  return Array.from({ length: columns * rows }, (_, index) => {
    const x = index % columns; const y = Math.floor(index / columns);
    const button = buttons.find(item => item.x === x && item.y === y);
    if (button) return { x, y, button };
    const covered = buttons.some(item => {
      const size = buttonSize(item);
      return x >= item.x && x < item.x + size.columns && y >= item.y && y < item.y + size.rows;
    });
    return covered ? { x, y, covered: true } : { x, y, button: undefined };
  });
}
export function moveButton(config, id, x, y, tabId) {
  const tab = selected(config, tabId);
  if (!inside(tab.layout, x, y)) throw new Error('Cell is outside the grid.');
  const next = structuredClone(config);
  const target = selected(next, tabId);
  const button = target.buttons.find(item => item.id === id);
  if (!button) throw new Error('Button not found.');
  const original = { x: button.x, y: button.y };
  const destination = target.buttons.filter(item => item !== button && (() => {
    const size = buttonSize(item);
    return x >= item.x && x < item.x + size.columns && y >= item.y && y < item.y + size.rows;
  })());
  if (destination.length > 1) throw new Error('Buttons cannot overlap.');
  button.x = x; button.y = y;
  if (destination[0]) { destination[0].x = original.x; destination[0].y = original.y; }
  validateButtonPlacement(target.layout, target.buttons);
  return next;
}
export function resizeGrid(config, columns, rows, tabId) {
  if (![columns, rows].every(n => Number.isInteger(n) && n >= 1 && n <= 8)) throw new Error('Grid dimensions must be between 1 and 8.');
  const tab = selected(config, tabId);
  const layout = { type: 'grid', columns, rows };
  try { validateButtonPlacement(layout, tab.buttons); }
  catch { throw new Error('Move or delete buttons outside the new grid first.'); }
  const next = structuredClone(config);
  if (next.schemaVersion === 2) selected(next, tabId).layout = layout;
  else next.layout = layout;
  return next;
}
export function upsertButton(config, button, action, tabId) {
  const tab = selected(config, tabId);
  const index = tab.buttons.findIndex(item => item.id === button.id);
  if (index < 0 && allButtons(config).some(item => item.id === button.id)) throw new Error('Button ID already exists in another tab.');
  const candidates = [...tab.buttons];
  if (index < 0) candidates.push(button); else candidates[index] = button;
  validateButtonPlacement(tab.layout, candidates);
  const next = structuredClone(config);
  const target = selected(next, tabId);
  if (index < 0) target.buttons.push({ ...button }); else target.buttons[index] = { ...button };
  const actionIndex = next.actions.findIndex(item => item.id === action.id);
  if (actionIndex < 0) next.actions.push({ ...action }); else next.actions[actionIndex] = { ...action };
  return next;
}
export function removeButton(config, id) {
  const next = structuredClone(config);
  for (const tab of next.schemaVersion === 2 ? next.tabs : [next]) {
    const index = tab.buttons.findIndex(button => button.id === id);
    if (index >= 0) { tab.buttons.splice(index, 1); break; }
  }
  const referenced = new Set(allButtons(next).map(button => button.actionId));
  next.actions = next.actions.filter(action => referenced.has(action.id));
  return next;
}
