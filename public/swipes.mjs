export function swipeDirection(start, end) {
  const horizontal = end.x - start.x;
  const vertical = end.y - start.y;
  if (Math.abs(horizontal) < 60 || Math.abs(horizontal) <= Math.abs(vertical)) return 0;
  return horizontal < 0 ? 1 : -1;
}

export function adjacentTabId(tabs, activeTabId, direction) {
  const index = tabs.findIndex(tab => tab.id === activeTabId);
  const current = index < 0 ? 0 : index;
  const next = Math.max(0, Math.min(tabs.length - 1, current + direction));
  return tabs[next]?.id;
}
