function inside(layout, x, y) {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < layout.columns && y < layout.rows;
}
export function gridCells(config) {
  const { columns, rows } = config.layout;
  return Array.from({ length: columns * rows }, (_, index) => {
    const x = index % columns; const y = Math.floor(index / columns);
    return { x, y, button: config.buttons.find(button => button.x === x && button.y === y) };
  });
}
export function moveButton(config, id, x, y) {
  if (!inside(config.layout, x, y)) throw new Error('Cell is outside the grid.');
  const next = structuredClone(config);
  const button = next.buttons.find(button => button.id === id);
  if (!button) throw new Error('Button not found.');
  const other = next.buttons.find(item => item.x === x && item.y === y);
  if (other && other !== button) { other.x = button.x; other.y = button.y; }
  button.x = x; button.y = y;
  return next;
}
export function resizeGrid(config, columns, rows) {
  if (![columns, rows].every(n => Number.isInteger(n) && n >= 1 && n <= 8)) throw new Error('Grid dimensions must be between 1 and 8.');
  const layout = { type: 'grid', columns, rows };
  if (config.buttons.some(button => !inside(layout, button.x, button.y))) throw new Error('Move or delete buttons outside the new grid first.');
  return { ...structuredClone(config), layout };
}
export function upsertButton(config, button, action) {
  const next = structuredClone(config);
  const index = next.buttons.findIndex(item => item.id === button.id);
  if (index < 0) next.buttons.push({ ...button }); else next.buttons[index] = { ...button };
  const actionIndex = next.actions.findIndex(item => item.id === action.id);
  if (actionIndex < 0) next.actions.push({ ...action }); else next.actions[actionIndex] = { ...action };
  return next;
}
export function removeButton(config, id) {
  const next = structuredClone(config);
  next.buttons = next.buttons.filter(button => button.id !== id);
  next.actions = next.actions.filter(action => next.buttons.some(button => button.actionId === action.id));
  return next;
}
