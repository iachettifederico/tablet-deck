function checkedName(name) {
  if (typeof name !== 'string' || name !== name.trim() || name.length === 0 || name.length > 60) throw new Error('Tab name must be 1 to 60 non-space characters.');
  return name;
}
function checkedId(id) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(id)) throw new Error('Tab ID is invalid.');
  return id;
}
function requireTabbed(config) {
  if (config?.schemaVersion !== 2) throw new Error('Tabs require a schema version 2 configuration.');
}

export function tabsOf(config) {
  if (config?.schemaVersion === 2) return config.tabs;
  return [{ id: 'main', name: 'Main', layout: config.layout, buttons: config.buttons }];
}
export function allButtons(config) {
  return tabsOf(config).flatMap(tab => tab.buttons);
}
export function getTab(config, id) {
  const tab = tabsOf(config).find(item => item.id === (id === undefined ? tabsOf(config)[0]?.id : id));
  if (!tab) throw new Error('Tab not found.');
  return tab;
}
export function toTabbed(config) {
  const next = structuredClone(config);
  if (next.schemaVersion === 2) return next;
  return {
    schemaVersion: 2,
    revision: next.revision,
    tabs: [{ id: 'main', name: 'Main', layout: next.layout, buttons: next.buttons }],
    actions: next.actions,
  };
}
export function addTab(config, name, id) {
  requireTabbed(config); checkedName(name); checkedId(id);
  if (config.tabs.some(tab => tab.id === id)) throw new Error('Tab ID already exists.');
  const next = structuredClone(config);
  next.tabs.push({ id, name, layout: { type: 'grid', columns: 4, rows: 3 }, buttons: [] });
  return next;
}
export function renameTab(config, id, name) {
  requireTabbed(config); checkedName(name);
  const next = structuredClone(config);
  getTab(next, id).name = name;
  return next;
}
export function removeTab(config, id) {
  requireTabbed(config);
  if (config.tabs.length === 1) throw new Error('Cannot remove the final tab.');
  getTab(config, id);
  const next = structuredClone(config);
  next.tabs = next.tabs.filter(tab => tab.id !== id);
  const referenced = new Set(allButtons(next).map(button => button.actionId));
  next.actions = next.actions.filter(action => referenced.has(action.id));
  return next;
}
