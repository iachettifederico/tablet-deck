import { allButtons, getTab } from './tabs.mjs';

function inside(layout, x, y) {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < layout.columns && y < layout.rows;
}
function selected(config, tabId) {
  return getTab(config, tabId);
}
export function gridCells(config, tabId) {
  const { layout, buttons } = selected(config, tabId);
  const { columns, rows } = layout;
  return Array.from({ length: columns * rows }, (_, index) => {
    const x = index % columns; const y = Math.floor(index / columns);
    return { x, y, button: buttons.find(button => button.x === x && button.y === y) };
  });
}
export function moveButton(config, id, x, y, tabId) {
  const tab = selected(config, tabId);
  if (!inside(tab.layout, x, y)) throw new Error('Cell is outside the grid.');
  const next = structuredClone(config);
  const target = selected(next, tabId);
  const button = target.buttons.find(button => button.id === id);
  if (!button) throw new Error('Button not found.');
  const other = target.buttons.find(item => item.x === x && item.y === y);
  if (other && other !== button) { other.x = button.x; other.y = button.y; }
  button.x = x; button.y = y;
  return next;
}
export function resizeGrid(config, columns, rows, tabId) {
  if (![columns, rows].every(n => Number.isInteger(n) && n >= 1 && n <= 8)) throw new Error('Grid dimensions must be between 1 and 8.');
  const tab = selected(config, tabId);
  const layout = { type: 'grid', columns, rows };
  if (tab.buttons.some(button => !inside(layout, button.x, button.y))) throw new Error('Move or delete buttons outside the new grid first.');
  const next = structuredClone(config);
  if (next.schemaVersion === 2) selected(next, tabId).layout = layout;
  else next.layout = layout;
  return next;
}
export function upsertButton(config, button, action, tabId) {
  const next = structuredClone(config);
  const tab = selected(next, tabId);
  const index = tab.buttons.findIndex(item => item.id === button.id);
  if (index < 0 && allButtons(next).some(item => item.id === button.id)) throw new Error('Button ID already exists in another tab.');
  if (index < 0) tab.buttons.push({ ...button }); else tab.buttons[index] = { ...button };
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
