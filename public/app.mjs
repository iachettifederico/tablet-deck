import { buttonSize, gridCells, moveButton, resizeGrid, upsertButton, removeButton } from './model.mjs';
import { tabsOf, getTab, toTabbed, addTab, renameTab, removeTab } from './tabs.mjs';
import { swipeDirection, adjacentTabId } from './swipes.mjs';
import { MODIFIERS, normalizeShortcut, toggleModifier } from './shortcuts.mjs';
import { validateSvgDataUrl, catalogPage, validateIconCatalog } from './icons.mjs';
import { toggleView, toggleIcon, MICROPHONE_EXAMPLE } from './toggles.mjs';

const $ = id => document.getElementById(id);
const editor = location.pathname === '/editor';
const deckOnly = location.pathname === '/deck';
document.body.classList.toggle('deck-only', deckOnly);
document.body.classList.toggle('editor-mode', editor);
$('deck-view-link').hidden = editor;
$('deck-fullscreen').hidden = !deckOnly;
if (deckOnly) document.title = 'Deck · Tablet Deck';
const storageKey = `tablet-deck-${editor ? 'editor' : 'device'}`;
let token = ''; let config; let selection; let dirty = false; let online = false; let pending = false; let supportsButtonSpans = true; let supportsSlotContent = false; let supportsContentFontSize = false;
let activeTabId; let refreshing = false; let draggedId; let noticeTimer; let pairingBusy = false;
let contentHelpers; let contentStates = {}; let contentEpoch = 0; let contentRefreshing = false;
let iconSvgDraft; let offIconSvgDraft; let iconTarget = 'on';
let toggleStates = {}; let toggleWriting = false; let stateEpoch = 0; let legacyToggleDraft;
let iconCatalog = []; let iconCatalogStatus = 'idle'; let iconPage = 0;
const iconLookup = new Map();
try { token = localStorage.getItem(storageKey) || ''; activeTabId = localStorage.getItem(`${storageKey}-active-tab`) || undefined; } catch { /* Private storage may be disabled. */ }
const fragment = new URLSearchParams(location.hash.slice(1));
if (fragment.has('token')) {
  token = fragment.get('token');
  try { localStorage.setItem(storageKey, token); } catch { /* Keep in memory. */ }
  history.replaceState(null, '', location.pathname);
}
function uniqueId(prefix) {
  // randomUUID requires a secure context; the initial LAN transport is HTTP.
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return prefix + Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}
function activeTab() {
  if (!config) return undefined;
  const tabs = tabsOf(config);
  if (!tabs.some(tab => tab.id === activeTabId)) activeTabId = tabs[0]?.id;
  return getTab(config, activeTabId);
}
function saveActiveTab() {
  try { localStorage.setItem(`${storageKey}-active-tab`, activeTabId); } catch { /* Keep the current tab in memory. */ }
}
function resetEditorSelection() {
  if (!editor || !config) return;
  const tab = activeTab();
  $('columns').value = tab.layout.columns; $('rows').value = tab.layout.rows;
  const first = tab.buttons[0];
  selectCell(first?.x || 0, first?.y || 0, first);
}
function setActiveTab(id, { focus = false } = {}) {
  if (!config || !tabsOf(config).some(tab => tab.id === id)) return;
  activeTabId = id; saveActiveTab(); selection = undefined; toggleStates = {}; stateEpoch++; contentStates = {}; contentEpoch++;
  renderTabs(); renderGrid();
  if (editor) resetEditorSelection();
  if (focus) document.getElementById(`tab-${id}`)?.focus({ preventScroll: true });
  refreshToggleStates().catch(() => { /* The regular poll reports disconnection. */ });
  refreshSlotContent().catch(() => { /* The regular poll reports disconnection. */ });
}
function renderTabs() {
  if (!config) return;
  const list = $('tab-list'); list.replaceChildren();
  const tabs = tabsOf(config); const tab = activeTab();
  $('deck-tabpanel').setAttribute('aria-labelledby', `tab-${tab.id}`);
  for (const item of tabs) {
    const control = document.createElement('button'); control.type = 'button'; control.id = `tab-${item.id}`;
    control.role = 'tab'; control.textContent = item.name; control.title = item.name;
    control.setAttribute('aria-selected', String(item.id === activeTabId));
    control.setAttribute('aria-controls', 'deck-tabpanel'); control.tabIndex = item.id === activeTabId ? 0 : -1;
    control.addEventListener('click', () => setActiveTab(item.id));
    control.addEventListener('keydown', event => {
      const direction = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      const next = event.key === 'Home' ? tabs[0].id : event.key === 'End' ? tabs.at(-1).id : direction ? adjacentTabId(tabs, activeTabId, direction) : undefined;
      if (!next) return;
      event.preventDefault(); setActiveTab(next, { focus: true });
    });
    list.append(control);
  }
  $('rename-tab').disabled = !editor; $('delete-tab').disabled = !editor || tabs.length <= 1;
}
function notify(message, error = false) {
  clearTimeout(noticeTimer);
  $('notice').textContent = message;
  $('notice').classList.toggle('error', error);
  $('notice').hidden = false;
  if (!error) noticeTimer = setTimeout(() => { $('notice').hidden = true; }, 4500);
}
function connected(value) {
  const wasOnline = online;
  online = value;
  if (!value) { toggleStates = {}; stateEpoch++; }
  if (deckOnly && wasOnline && !value && config && token) notify('Disconnected. Reconnecting…', true);
  if (deckOnly && value && !wasOnline && $('notice').textContent === 'Disconnected. Reconnecting…') $('notice').hidden = true;
  $('connection').textContent = value ? 'Connected' : 'Disconnected';
  $('connection').classList.toggle('online', value);
  updateButtonStates();
  $('save').disabled = !value || pending;
}
async function api(path, { method = 'GET', body, timeoutMs, optional = false } = {}) {
  const controller = new AbortController();
  const deadline = timeoutMs ?? (method === 'POST' || path.startsWith('/api/state') ? 20000 : 5000);
  const timer = setTimeout(() => controller.abort(), deadline);
  try {
    const response = await fetch(path, {
      method, signal: controller.signal, cache: 'no-store',
      headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const result = await response.json();
    if ((path === '/api/config' || path === '/api/deck') && method === 'GET') {
      const capabilities = response.headers.get('X-Tablet-Deck-Capabilities')?.split(/\s*,\s*/).filter(Boolean) || [];
      supportsButtonSpans = capabilities.includes('button-spans');
      supportsSlotContent = capabilities.includes('slot-content');
      supportsContentFontSize = capabilities.includes('slot-content-font-size');
      if (supportsSlotContent && !contentHelpers) {
        try {
          const [view, content] = await Promise.all([import('./content-view.mjs'), import('./content.mjs')]);
          contentHelpers = { ...view, ...content };
        } catch {
          // A newer page can still reach an older server whose static assets predate this feature.
          supportsSlotContent = false;
        }
      }
    }
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        $('pair-panel').hidden = false; $('workspace').hidden = true;
        connected(false);
        if (response.status === 401) {
          token = '';
          try { localStorage.removeItem(storageKey); } catch { /* No stored credential. */ }
          notify('This browser is no longer paired. Open a current link from the computer editor.', true);
        }
      }
      throw new Error(result.error || 'Request failed.');
    }
    return result;
  } catch (error) {
    if (error instanceof TypeError || error.name === 'AbortError') {
      // Content is an optional display enhancement. Its independent deadline and
      // failures must not redefine core deck connectivity or disable actions.
      if (!optional) connected(false);
      throw new Error(method === 'POST' ? 'Connection lost. The action may have run; check the computer before trying again.' : 'Computer unavailable. Keep the service running on the same Wi-Fi.');
    }
    throw error;
  } finally { clearTimeout(timer); }
}
function changed() {
  dirty = true; toggleStates = {}; stateEpoch++; contentEpoch++;
  $('save-state').textContent = 'Unsaved changes';
  renderTabs(); renderGrid();
}
const inspectorPanels = ['appearance', 'content', 'action'];
function setInspectorPanel(name, focus = false) {
  if (!editor) return;
  for (const panel of inspectorPanels) {
    const selected = panel === name; const control = $(`${panel}-tab`);
    control.setAttribute('aria-selected', String(selected)); control.tabIndex = selected ? 0 : -1;
    $(`${panel}-panel`).hidden = !selected;
  }
  $('button-form').scrollTop = 0;
  if (focus) $(`${name}-tab`).focus({ preventScroll: true });
}
function revealEditorField(field) {
  const panel = field.closest('[data-inspector-panel]');
  if (panel) setInspectorPanel(panel.dataset.inspectorPanel);
  for (let node = field.parentElement; node && node !== $('button-form'); node = node.parentElement) {
    if (node.tagName === 'DETAILS') node.open = true;
  }
}
for (const [index, panel] of inspectorPanels.entries()) {
  $(`${panel}-tab`).addEventListener('click', () => setInspectorPanel(panel));
  $(`${panel}-tab`).addEventListener('keydown', event => {
    const direction = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    const next = event.key === 'Home' ? inspectorPanels[0] : event.key === 'End' ? inspectorPanels.at(-1) : direction ? inspectorPanels[(index + direction + inspectorPanels.length) % inspectorPanels.length] : undefined;
    if (next) { event.preventDefault(); setInspectorPanel(next, true); }
  });
}
// Report the first invalid field only after its pane and any folded group are visible.
let invalidField; let reportingValidity = false;
$('button-form').addEventListener('invalid', event => {
  if (!editor || reportingValidity) return;
  event.preventDefault();
  if (invalidField) return;
  invalidField = event.target;
  queueMicrotask(() => {
    const field = invalidField; invalidField = undefined;
    revealEditorField(field); field.focus();
    reportingValidity = true;
    try { field.reportValidity(); } finally { reportingValidity = false; }
  });
}, true);
function contentFields() {
  const command = supportsSlotContent && $('content-source').value === 'command';
  $('content-source').disabled = !supportsSlotContent;
  $('content-source').querySelector('option[value="command"]').disabled = !supportsSlotContent;
  $('static-content-help').hidden = command;
  $('command-content-fields').hidden = !command;
  $('content-capability-help').hidden = supportsSlotContent;
  for (const id of ['content-executable', 'content-args', 'content-refresh']) $(id).required = command;
  $('content-icon-position').hidden = !command || !$('content-show-icon').checked;
  $('content-font-size').disabled = !command || !supportsContentFontSize;
  $('content-font-size-help').hidden = !command || supportsContentFontSize;
}
function selectCell(x, y, button) {
  selection = button ? structuredClone(button) : { id: uniqueId('b-'), actionId: uniqueId('a-'), x, y };
  const action = button && config.actions?.find(action => action.id === button.actionId);
  $('cell-label').textContent = `Cell ${x + 1}, ${y + 1}`;
  $('selection-title').textContent = button?.label || 'New slot';
  $('button-label').value = button?.label || '';
  $('button-color').value = button?.color || '#59e1c5';
  iconSvgDraft = button?.iconSvg; offIconSvgDraft = button?.offIconSvg; iconTarget = 'on';
  updateIconPreview();
  $('button-column').value = x + 1; $('button-row').value = y + 1;
  $('button-col-span').value = button?.colSpan || 1; $('button-row-span').value = button?.rowSpan || 1;
  $('button-col-span').disabled = !supportsButtonSpans; $('button-row-span').disabled = !supportsButtonSpans;
  $('button-span-help').hidden = supportsButtonSpans;
  const content = button?.content;
  $('content-source').value = content?.type === 'command' ? 'command' : 'static';
  $('content-executable').value = content?.executable || '';
  $('content-args').value = JSON.stringify(content?.args || []);
  $('content-refresh').value = content?.refreshSeconds || 5;
  $('content-show-icon').checked = content?.showIcon !== false;
  $('content-icon-layout').value = content?.iconPosition === 'beside' ? 'beside' : 'above';
  $('content-font-size').value = content?.fontSize || 'default';
  contentFields();
  $('action-type').value = action?.type || 'command';
  $('action-keys').value = action?.keys || 'ctrl+alt+t';
  $('action-executable').value = action?.executable || '';
  $('action-args').value = JSON.stringify(action?.args || []);
  legacyToggleDraft = action?.target ? structuredClone(action) : undefined;
  fillToggleCommands(action?.target ? MICROPHONE_EXAMPLE : action);
  $('toggle-on-label').value = button?.onLabel || 'On'; $('toggle-off-label').value = button?.offLabel || 'Off';
  $('toggle-legacy').hidden = !legacyToggleDraft;
  $('apply').textContent = button ? 'Apply changes' : 'Add slot';
  $('delete').hidden = !button;
  actionFields(); renderGrid();
}
function drawIcon(target, emoji, svg) {
  target.textContent = emoji;
  if (!svg) return;
  try { validateSvgDataUrl(svg); } catch { return; }
  // SVG stays in image context. Never use innerHTML or embed uploaded XML.
  const image = document.createElement('img'); image.className = 'svg-icon'; image.alt = '';
  image.draggable = false;
  image.addEventListener('error', () => { target.textContent = emoji; }, { once: true });
  image.src = svg; target.replaceChildren(image);
}
function updateIconPreview() {
  const toggle = $('action-type').value === 'toggle';
  if (!toggle) iconTarget = 'on';
  for (const [id, svg] of [['icon-preview', iconSvgDraft], ['off-icon-preview', offIconSvgDraft || iconSvgDraft]]) {
    const preview = $(id);
    if (svg || selection?.icon) drawIcon(preview, selection?.icon || '✦', svg);
    else preview.replaceChildren();
    preview.style.setProperty('--accent', $('button-color').value);
  }
  $('icon-preview').setAttribute('aria-label', iconSvgDraft || selection?.icon ? 'Current icon preview' : 'Choose a Font Awesome icon');
  $('off-icon-preview').setAttribute('aria-label', offIconSvgDraft ? 'Off icon preview' : 'Off icon uses the On icon');
  $('icon-field-label').textContent = toggle ? 'State icons' : 'Icon';
  $('icon-on-caption').hidden = !toggle; $('off-icon-editor').hidden = !toggle; $('same-toggle-icon').hidden = !toggle;
  $('same-toggle-icon').disabled = !offIconSvgDraft;
  $('icon-state-on').setAttribute('aria-label', toggle ? 'Choose On icon' : 'Choose icon');
  if (toggle) $('icon-state-on').setAttribute('aria-pressed', String(iconTarget === 'on'));
  else $('icon-state-on').removeAttribute('aria-pressed');
  $('icon-state-off').setAttribute('aria-pressed', String(iconTarget === 'off'));
  $('icon-target-help').textContent = toggle ? `Choosing the ${iconTarget === 'on' ? 'On' : 'Off'} icon. Apply changes, then Save deck.` : 'Choose an icon.';
  syncIconChoice();
}
for (const state of ['on', 'off']) $('icon-state-' + state).addEventListener('click', () => {
  iconTarget = state; updateIconPreview(); $('icon-library').open = true;
});
$('same-toggle-icon').addEventListener('click', () => { offIconSvgDraft = undefined; updateIconPreview(); });
function syncIconChoice() {
  document.querySelectorAll('[data-icon-id]').forEach(button => {
    const icon = iconLookup.get(button.dataset.iconId);
    button.setAttribute('aria-pressed', String(icon?.data === (iconTarget === 'off' ? offIconSvgDraft || iconSvgDraft : iconSvgDraft)));
  });
}
function renderIconChoices() {
  if (iconCatalogStatus !== 'ready') return;
  const result = catalogPage(iconCatalog, $('icon-search').value, $('icon-style').value, iconPage);
  iconPage = result.page;
  $('icon-options').replaceChildren(); $('icon-options').scrollTop = 0;
  for (const icon of result.icons) {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'icon-choice';
    button.dataset.iconId = icon.id; button.dataset.iconStyle = icon.style;
    button.title = `${icon.label} (${icon.style})`;
    button.setAttribute('aria-label', `Use ${icon.label} (${icon.style}) icon`);
    const image = document.createElement('span'); image.className = 'catalog-glyph'; image.setAttribute('aria-hidden', 'true');
    drawIcon(image, '✦', icon.data);
    const label = document.createElement('span'); label.textContent = icon.label;
    const style = document.createElement('small'); style.className = 'catalog-style'; style.textContent = icon.style;
    button.append(image, label, style);
    button.addEventListener('click', () => {
      if (!selection) return;
      if (iconTarget === 'off') offIconSvgDraft = icon.data;
      else iconSvgDraft = icon.data;
      updateIconPreview(); notify(`${icon.label} icon selected. Apply changes, then Save deck.`);
    });
    $('icon-options').append(button);
  }
  $('icon-count').textContent = `Showing ${result.start}–${result.end} of ${result.total} matches · ${iconCatalog.length} free icons`;
  $('icon-empty').hidden = result.total > 0;
  $('icon-pagination').hidden = result.pages <= 1;
  $('icon-page').textContent = `Page ${result.page + 1} of ${result.pages}`;
  $('icon-previous').disabled = result.page === 0;
  $('icon-next').disabled = result.page + 1 >= result.pages;
  syncIconChoice();
}
async function loadIconChoices() {
  if (!editor || iconCatalogStatus === 'loading' || iconCatalogStatus === 'ready') return;
  iconCatalogStatus = 'loading'; $('icon-count').textContent = 'Loading local Font Awesome icons…';
  $('icon-retry').hidden = true;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch('/fontawesome/catalog.json', { signal: controller.signal });
    if (!response.ok) throw new Error('Catalog unavailable.');
    const catalog = validateIconCatalog(await response.json());
    iconCatalog = catalog.icons; iconLookup.clear();
    for (const icon of iconCatalog) iconLookup.set(icon.id, icon);
    iconCatalogStatus = 'ready'; $('icon-version').textContent = `Font Awesome Free ${catalog.version}`;
    renderIconChoices();
  } catch {
    iconCatalogStatus = 'error'; $('icon-count').textContent = 'Could not load the local icon catalog. Your current icon is unchanged.';
    $('icon-retry').hidden = false;
  } finally { clearTimeout(timer); }
}
$('icon-library').addEventListener('toggle', () => { if ($('icon-library').open) loadIconChoices(); });
$('icon-retry').addEventListener('click', loadIconChoices);
function resetIconPage() { iconPage = 0; renderIconChoices(); }
$('icon-search').addEventListener('input', resetIconPage);
$('icon-style').addEventListener('change', resetIconPage);
$('icon-previous').addEventListener('click', () => { iconPage--; renderIconChoices(); });
$('icon-next').addEventListener('click', () => { iconPage++; renderIconChoices(); });
$('icon-search').addEventListener('keydown', event => { if (event.key === 'Enter') event.preventDefault(); });
$('button-color').addEventListener('input', updateIconPreview);
function actionFields() {
  const type = $('action-type').value;
  const keys = type === 'keys'; const command = type === 'command'; const toggle = type === 'toggle';
  $('keys-fields').hidden = !keys; $('command-fields').hidden = !command; $('toggle-fields').hidden = !toggle;
  $('action-keys').required = keys; $('action-executable').required = command;
  $('action-args').required = command;
  for (const part of ['state', 'first']) {
    $(`toggle-${part}-executable`).required = toggle; $(`toggle-${part}-args`).required = toggle;
  }
  syncToggleMode(); updateShortcutPreview(); updateIconPreview();
}
function fillToggleCommands(action) {
  for (const [part, command] of [['state', action?.stateCommand], ['first', action?.commands?.[0]], ['off', action?.commands?.[1]]]) {
    $(`toggle-${part}-executable`).value = command?.executable || '';
    $(`toggle-${part}-args`).value = JSON.stringify(command?.args || []);
  }
}
function syncToggleMode() {
  const two = !!$('toggle-off-executable').value.trim();
  $('toggle-first-title').textContent = two ? 'Turn on command' : 'Toggle command';
  $('toggle-mode').textContent = two ? 'Two commands: first On, second Off.' : 'One command: toggle.';
}
for (const part of ['state', 'first', 'off']) for (const field of ['executable', 'args']) {
  $(`toggle-${part}-${field}`).addEventListener('input', () => { legacyToggleDraft = undefined; $('toggle-legacy').hidden = true; syncToggleMode(); });
}
$('toggle-microphone-example').addEventListener('click', () => {
  legacyToggleDraft = undefined; $('toggle-legacy').hidden = true; fillToggleCommands(MICROPHONE_EXAMPLE); syncToggleMode();
  notify('Microphone example loaded as a draft. Apply changes, then Save deck.');
});
function readToggleCommand(part) {
  const executable = $(`toggle-${part}-executable`).value.trim();
  const args = JSON.parse($(`toggle-${part}-args`).value);
  if (!executable) throw new Error('State and action executables are required.');
  if (!Array.isArray(args) || args.some(arg => typeof arg !== 'string')) throw new Error('Arguments must be a JSON array of strings.');
  return { executable, args };
}
function readSlotContent() {
  if (!supportsSlotContent && selection?.content) throw new Error('This older host needs an update or restart before it can save command output.');
  if ($('content-source').value !== 'command') return undefined;
  if (!supportsSlotContent || !contentHelpers?.normalizeSlotContent) throw new Error('This older host needs an update or restart before it can save command output.');
  const previous = selection?.content;
  if (!supportsContentFontSize && Object.hasOwn(previous || {}, 'fontSize')) throw new Error('This older host needs an update or restart before it can preserve command output font size.');
  const showIcon = $('content-show-icon').checked;
  const iconPosition = $('content-icon-layout').value;
  const fontSize = $('content-font-size').value;
  const content = {
    type: 'command', executable: $('content-executable').value.trim(), args: JSON.parse($('content-args').value), refreshSeconds: Number($('content-refresh').value),
    ...(showIcon !== true || Object.hasOwn(previous || {}, 'showIcon') ? { showIcon } : {}),
    ...(iconPosition !== 'above' || Object.hasOwn(previous || {}, 'iconPosition') ? { iconPosition } : {}),
    ...(supportsContentFontSize && (fontSize !== 'default' || Object.hasOwn(previous || {}, 'fontSize')) ? { fontSize } : {}),
  };
  return contentHelpers.normalizeSlotContent(content);
}
function updateShortcutPreview() {
  let normalized = '';
  try {
    normalized = normalizeShortcut($('action-keys').value);
    $('shortcut-preview').textContent = normalized;
  } catch {
    $('shortcut-preview').textContent = 'Enter a combination, for example $mod+ret.';
  }
  const parts = normalized.toLowerCase().split('+');
  document.querySelectorAll('[data-modifier]').forEach(button => {
    button.setAttribute('aria-pressed', String(parts.includes(button.dataset.modifier)));
  });
}
for (const modifier of MODIFIERS) {
  const button = document.createElement('button');
  button.type = 'button'; button.dataset.modifier = modifier.value;
  button.textContent = modifier.label; button.title = modifier.description;
  button.setAttribute('aria-pressed', 'false');
  button.addEventListener('click', () => {
    try {
      $('action-keys').value = toggleModifier($('action-keys').value, modifier.value);
      updateShortcutPreview();
    } catch (error) { notify(error.message, true); }
  });
  $('modifier-options').append(button);
}
$('action-keys').addEventListener('input', updateShortcutPreview);
function isToggle(button) {
  return button.control === 'toggle' || config?.actions?.find(action => action.id === button.actionId)?.type === 'toggle';
}
function updateButtonStates() {
  if (!config) return;
  const tab = activeTab();
  for (const element of document.querySelectorAll('.deck-button')) {
    const button = tab.buttons.find(button => button.id === element.dataset.buttonId);
    if (!button) continue;
    if (!isToggle(button)) { if (!editor) element.disabled = !online || pending; continue; }
    const state = toggleStates[button.id];
    const view = toggleView(state, { online, busy: toggleWriting, onLabel: button.onLabel, offLabel: button.offLabel });
    element.dataset.state = view.state;
    const icon = element.querySelector('.deck-icon');
    const svg = toggleIcon(button, view);
    if (svg ? icon.querySelector('img')?.getAttribute('src') !== svg : icon.querySelector('img') || icon.textContent !== button.icon) drawIcon(icon, button.icon, svg);
    element.setAttribute('aria-busy', String(toggleWriting));
    const status = element.querySelector('.toggle-state');
    status.textContent = editor && dirty && !state ? 'Save to connect' : view.label;
    if (!editor) {
      element.disabled = !online || pending || !view.known;
      const readout = element.querySelector('.slot-content')?.textContent;
      element.setAttribute('aria-label', `${button.label}${readout ? `: ${readout}` : ''}. ${view.label}${view.known ? (view.on ? '. Activate to turn off.' : '. Activate to turn on.') : ''}`);
      if (view.known) { element.setAttribute('role', 'switch'); element.setAttribute('aria-checked', String(view.on)); }
      else { element.removeAttribute('role'); element.removeAttribute('aria-checked'); }
    }
    const readout = element.querySelector('.slot-content')?.textContent;
    element.title = view.known ? `${button.label}${readout ? `: ${readout}` : ''} — ${view.label}` : state?.error || view.label;
  }
  const selected = selection && toggleStates[selection.id];
  const selectedButton = tab.buttons.find(button => button.id === selection?.id);
  const view = toggleView(selected, { online, busy: toggleWriting, onLabel: selectedButton?.onLabel, offLabel: selectedButton?.offLabel });
  $('toggle-status').textContent = view.known ? `${selectedButton?.label || 'Toggle'} — ${view.label}` : selected?.error || (online ? 'Save deck to read toggle state.' : 'Computer disconnected.');
}
function updateContentNodes() {
  const tab = config && activeTab();
  if (!tab || !contentHelpers) return;
  for (const element of document.querySelectorAll('.deck-button.has-command-content')) {
    const button = tab.buttons.find(item => item.id === element.dataset.buttonId);
    const presentation = contentHelpers.contentPresentation(button?.content, contentStates[button?.id]);
    if (!presentation) continue;
    const output = element.querySelector('.slot-content');
    if (output) output.textContent = presentation.text;
    const icon = element.querySelector('.content-primary > .deck-icon');
    if (icon) icon.hidden = !presentation.showIcon;
    element.dataset.contentState = presentation.state;
    element.dataset.contentLayout = presentation.iconPosition;
    element.dataset.fontPreset = presentation.fontPreset;
    const readout = `${button.label}: ${presentation.text}`;
    element.setAttribute('aria-label', editor ? `Edit ${readout}` : readout);
    element.title = readout;
  }
}
async function refreshSlotContent() {
  const tab = config && activeTab();
  if (!supportsSlotContent || !contentHelpers || !tab?.buttons.some(button => button.content?.type === 'command') || contentRefreshing || (editor && dirty)) return;
  const epoch = contentEpoch; const tabId = activeTabId; const revision = config.revision;
  contentRefreshing = true;
  try {
    // A full 64-slot, concurrency-eight batch can take eight 1500ms waves.
    // Keep the existing five-second core GET deadline; only this optional read
    // gets enough time for that bounded domain workload plus scheduling slack.
    const result = await api(`/api/content?tab=${encodeURIComponent(tabId)}`, { timeoutMs: 20000, optional: true });
    // Never apply output for another tab, revision, or an unsaved editor draft.
    if (epoch !== contentEpoch || tabId !== activeTabId || revision !== config?.revision || result.revision !== revision || (editor && dirty)) return;
    contentStates = result.slots;
    updateContentNodes();
  } catch {
    // Core config/state polls remain the source of connection status. A failed
    // optional content read leaves independent actions usable and retries later.
  } finally { contentRefreshing = false; }
}
async function refreshToggleStates() {
  const tab = config && activeTab();
  if (!tab?.buttons.some(isToggle) || toggleWriting || (editor && dirty)) return;
  const epoch = stateEpoch; const tabId = activeTabId;
  const result = await api(`/api/state?tab=${encodeURIComponent(tabId)}`);
  // An earlier poll must not overwrite a newer activation result, tab switch, or reconnect.
  if (epoch !== stateEpoch || tabId !== activeTabId || toggleWriting || result.revision !== config.revision) return;
  toggleStates = result.states;
  updateButtonStates();
}
async function activate(button, element) {
  if (!online || pending) return;
  const toggle = isToggle(button); const state = toggleStates[button.id];
  if (toggle && !toggleView(state, { online }).known) return;
  const body = toggle ? { on: !state.on } : {};
  const restoreFocus = toggle && document.activeElement === element;
  if (toggle) { toggleWriting = true; toggleStates = { ...toggleStates }; delete toggleStates[button.id]; stateEpoch++; }
  pending = true; connected(online);
  const label = element.querySelector('.deck-label');
  if (!toggle) label.textContent = 'Running…';
  try {
    const result = await api(`/api/activate/${encodeURIComponent(button.id)}`, { method: 'POST', body });
    if (toggle) {
      stateEpoch++;
      toggleStates = { ...toggleStates, ...(result.states || { [button.id]: result.state }) };
      notify(`${button.label} — ${toggleView(result.state, { onLabel: button.onLabel, offLabel: button.offLabel }).label}`);
    } else notify(`${button.label} — ${result.launched ? 'launched' : 'done'}`);
  } catch (error) { notify(error.message, true); }
  finally {
    toggleWriting = false; pending = false; label.textContent = button.label; connected(online);
    // Disabling a busy switch blurs it. Restore only if the user did not focus something else.
    if (restoreFocus && element.isConnected && !element.disabled && document.activeElement === document.body) element.focus({ preventScroll: true });
  }
}
function renderGrid() {
  if (!config) return;
  const tab = activeTab();
  // Each renderer consumes the same button model; action execution never depends on placement.
  const renderers = { grid: renderGridLayout };
  const renderer = renderers[tab.layout.type];
  if (!renderer) { notify('Unsupported layout. Update this client.', true); return; }
  renderer();
}
function renderGridLayout() {
  const tab = activeTab(); const deck = $('deck'); deck.replaceChildren();
  deck.style.gridTemplateColumns = `repeat(${tab.layout.columns}, minmax(${deckOnly || editor ? '0' : '72px'}, 1fr))`;
  deck.style.gridTemplateRows = deckOnly ? `repeat(${tab.layout.rows}, minmax(0, 1fr))` : '';
  if (editor) {
    $('deck-tabpanel').style.setProperty('--editor-columns', tab.layout.columns);
    $('deck-tabpanel').style.setProperty('--editor-rows', tab.layout.rows);
    $('grid-dimensions').textContent = `${tab.layout.columns} × ${tab.layout.rows}`;
    $('grid-dimensions').setAttribute('aria-label', `Grid layout: ${tab.layout.columns} columns, ${tab.layout.rows} rows`);
    $('canvas-tab-name').textContent = tab.name;
    $('canvas-grid-size').textContent = `${tab.layout.columns} columns · ${tab.layout.rows} rows`;
    $('canvas-button-count').textContent = `${tab.buttons.length} button${tab.buttons.length === 1 ? '' : 's'}`;
  }
  for (const { x, y, button, covered } of gridCells(config, activeTabId)) {
    if (covered) continue;
    const cell = document.createElement('div'); cell.className = 'deck-cell';
    cell.dataset.x = x; cell.dataset.y = y;
    const size = button ? { columns: button.colSpan || 1, rows: button.rowSpan || 1 } : { columns: 1, rows: 1 };
    cell.style.gridColumn = `${x + 1} / span ${size.columns}`;
    cell.style.gridRow = `${y + 1} / span ${size.rows}`;
    if (button) {
      const element = document.createElement('button');
      element.type = 'button'; element.className = 'deck-button';
      element.dataset.buttonId = button.id;
      element.classList.toggle('selected', editor && selection?.id === button.id);
      element.style.setProperty('--accent', button.color);
      const presentation = contentHelpers?.contentPresentation(button.content, contentStates[button.id]);
      const label = document.createElement('span'); label.className = 'deck-label'; label.textContent = button.label;
      if (presentation) {
        element.classList.add('has-command-content');
        element.dataset.contentState = presentation.state; element.dataset.contentLayout = presentation.iconPosition; element.dataset.fontPreset = presentation.fontPreset;
        const primary = document.createElement('span'); primary.className = 'content-primary';
        const icon = document.createElement('span'); icon.className = 'deck-icon'; icon.setAttribute('aria-hidden', 'true'); icon.hidden = !presentation.showIcon;
        drawIcon(icon, button.icon, button.iconSvg);
        const output = document.createElement('span'); output.className = 'slot-content'; output.textContent = presentation.text;
        primary.append(icon, output); element.append(primary, label);
        const readout = `${button.label}: ${presentation.text}`;
        element.setAttribute('aria-label', editor ? `Edit ${readout}` : readout); element.title = readout;
      } else {
        element.setAttribute('aria-label', editor ? `Edit ${button.label}` : button.label);
        const icon = document.createElement('span'); icon.className = 'deck-icon'; icon.setAttribute('aria-hidden', 'true');
        drawIcon(icon, button.icon, button.iconSvg); element.append(icon, label);
      }
      if (isToggle(button)) {
        element.classList.add('deck-toggle');
        const track = document.createElement('span'); track.className = 'toggle-track'; track.setAttribute('aria-hidden', 'true');
        const status = document.createElement('span'); status.className = 'toggle-state';
        const meta = document.createElement('span'); meta.className = 'toggle-meta';
        meta.append(track, status); element.append(meta);
      }
      element.addEventListener('click', () => editor ? selectCell(x, y, button) : activate(button, element));
      if (editor) {
        element.draggable = true;
        element.addEventListener('dragstart', event => { draggedId = button.id; event.dataTransfer.setData('text/plain', button.id); event.dataTransfer.effectAllowed = 'move'; });
        element.addEventListener('dragend', () => { draggedId = undefined; });
      } else element.disabled = !online || pending;
      cell.append(element);
    } else if (editor) {
      const empty = document.createElement('button'); empty.type = 'button'; empty.className = 'empty-cell';
      empty.setAttribute('aria-label', `Add slot at column ${x + 1}, row ${y + 1}`);
      const plus = document.createElement('span'); plus.textContent = '+';
      const hint = document.createElement('small'); hint.textContent = 'Add slot';
      empty.append(plus, hint); empty.addEventListener('click', () => selectCell(x, y)); cell.append(empty);
    } else {
      const empty = document.createElement('div'); empty.className = 'empty-cell static'; empty.setAttribute('aria-hidden', 'true'); cell.append(empty);
    }
    if (editor) {
      cell.addEventListener('dragover', event => { if (draggedId) event.preventDefault(); });
      cell.addEventListener('drop', event => {
        event.preventDefault();
        const id = event.dataTransfer.getData('text/plain');
        if (!draggedId || id !== draggedId) return;
        try {
          const tab = activeTab(); const moving = tab.buttons.find(button => button.id === id);
          if (!moving) throw new Error('Button not found.');
          const size = buttonSize(moving);
          const dropX = Math.min(x, tab.layout.columns - size.columns);
          const dropY = Math.min(y, tab.layout.rows - size.rows);
          config = moveButton(config, id, dropX, dropY, activeTabId); changed();
          const moved = activeTab().buttons.find(button => button.id === id); selectCell(dropX, dropY, moved);
        } catch (error) { notify(error.message, true); }
      });
    }
    deck.append(cell);
  }
  updateButtonStates();
  $('deck-hint').textContent = editor ? 'Click a cell to edit · Drag slots to move · Drop onto a slot to swap' : tab.buttons.length ? 'Made for the way you work.' : 'Your deck is ready. Add your first slot in the computer editor.';
}
$('add-tab').addEventListener('click', () => {
  if (!config || tabsOf(config).length >= 16) { notify('A deck can have at most 16 tabs.', true); return; }
  const name = prompt('Name this tab', `Tab ${tabsOf(config).length + 1}`);
  if (name === null) return;
  try {
    config = addTab(config, name.trim(), uniqueId('tab-')); activeTabId = config.tabs.at(-1).id; saveActiveTab();
    changed(); resetEditorSelection();
  } catch (error) { notify(error.message, true); }
});
$('rename-tab').addEventListener('click', () => {
  if (!config) return;
  const tab = activeTab(); const name = prompt('Rename tab', tab.name);
  if (name === null) return;
  try { config = renameTab(config, activeTabId, name.trim()); changed(); }
  catch (error) { notify(error.message, true); }
});
$('delete-tab').addEventListener('click', () => {
  if (!config) return;
  const tab = activeTab();
  if (tabsOf(config).length === 1) return;
  if (tab.buttons.length && !confirm(`Delete ${tab.name} and its ${tab.buttons.length} button${tab.buttons.length === 1 ? '' : 's'}?`)) return;
  try {
    const index = tabsOf(config).findIndex(item => item.id === activeTabId);
    config = removeTab(config, activeTabId);
    activeTabId = tabsOf(config)[Math.min(index, tabsOf(config).length - 1)].id; saveActiveTab();
    changed(); resetEditorSelection();
  } catch (error) { notify(error.message, true); }
});
if (!editor) {
  const deck = $('deck'); let gesture; let suppressClick = false; const pointers = new Set();
  deck.addEventListener('pointerdown', event => {
    suppressClick = false;
    if (!['touch', 'pen'].includes(event.pointerType)) return;
    pointers.add(event.pointerId);
    if (pointers.size !== 1) { gesture = undefined; return; }
    gesture = { pointerId: event.pointerId, start: { x: event.clientX, y: event.clientY } };
    deck.setPointerCapture?.(event.pointerId);
  });
  deck.addEventListener('pointerup', event => {
    const current = gesture;
    pointers.delete(event.pointerId);
    if (!current || current.pointerId !== event.pointerId) return;
    gesture = undefined;
    const direction = swipeDirection(current.start, { x: event.clientX, y: event.clientY });
    if (!direction) return;
    // Consume this pointer's click even at a boundary; the next pointerdown enables a deliberate tap.
    suppressClick = true;
    const next = adjacentTabId(tabsOf(config), activeTabId, direction);
    if (next && next !== activeTabId) setActiveTab(next);
  });
  deck.addEventListener('pointercancel', event => { pointers.delete(event.pointerId); gesture = undefined; });
  deck.addEventListener('click', event => {
    // Keyboard-generated clicks have detail 0 and must never be swallowed by an old swipe.
    if (suppressClick && event.detail > 0) { event.preventDefault(); event.stopImmediatePropagation(); suppressClick = false; }
  }, true);
}
async function load() {
  if (!token) { $('pair-panel').hidden = false; $('workspace').hidden = true; return; }
  config = toTabbed(await api(editor ? '/api/config' : '/api/deck'));
  activeTab(); saveActiveTab(); toggleStates = {}; stateEpoch++; contentStates = {}; contentEpoch++;
  $('pair-panel').hidden = true; $('workspace').hidden = false;
  connected(true); renderTabs(); renderGrid();
  if (editor) {
    dirty = false; $('save-state').textContent = 'All changes saved';
    resetEditorSelection();
    await refreshPairing();
  }
  await refreshToggleStates();
  void refreshSlotContent();
}
async function refreshPairing() {
  const pairing = await api('/api/pairing');
  $('pairing-links').replaceChildren();
  for (const device of pairing.devices) {
    const section = document.createElement('section'); section.className = 'paired-device';
    section.dataset.deviceName = device.name;
    const heading = document.createElement('strong'); heading.textContent = device.name; section.append(heading);
    for (const url of device.urls) {
      const link = document.createElement('a'); link.className = 'pairing-link'; link.href = url; link.textContent = url;
      link.target = '_blank'; link.rel = 'noopener noreferrer'; section.append(link);
    }
    if (!device.urls.length) {
      const hint = document.createElement('p'); hint.textContent = 'No LAN address detected. Check the computer’s Wi-Fi.'; section.append(hint);
    }
    const preview = document.createElement('a'); preview.href = device.localUrl; preview.textContent = 'Preview ↗';
    preview.target = '_blank'; preview.rel = 'noopener noreferrer'; preview.dataset.preview = ''; section.append(preview);
    const revoke = document.createElement('button'); revoke.type = 'button'; revoke.className = 'danger';
    revoke.dataset.revoke = ''; revoke.textContent = 'Revoke device'; revoke.disabled = pairingBusy;
    revoke.addEventListener('click', async () => {
      if (pairingBusy || !confirm(`Revoke ${device.name}? Every browser using its link will lose access.`)) return;
      pairingBusy = true; setPairingBusy(true);
      try {
        await api(`/api/pairing/${encodeURIComponent(device.id)}`, { method: 'DELETE', body: {} });
        await refreshPairing(); notify(`${device.name} revoked.`);
      } catch (error) { notify(error.message, true); }
      finally { pairingBusy = false; setPairingBusy(false); }
    });
    section.append(revoke); $('pairing-links').append(section);
  }
  if (!pairing.devices.length) $('pairing-links').textContent = 'No paired devices. Add one below.';
  $('preview-link').hidden = !pairing.localUrl;
  if (pairing.localUrl) $('preview-link').href = pairing.localUrl;
}
function setPairingBusy(value) {
  document.querySelectorAll('.pairing-details button').forEach(button => { button.disabled = value; });
}
$('device-form').addEventListener('submit', async event => {
  event.preventDefault(); if (pairingBusy) return;
  pairingBusy = true; setPairingBusy(true);
  try {
    await api('/api/pairing', { method: 'POST', body: { name: $('device-name').value.trim() } });
    $('device-name').value = ''; await refreshPairing(); notify('Device added. Open its link on your tablet.');
  } catch (error) { notify(error.message, true); }
  finally { pairingBusy = false; setPairingBusy(false); }
});
$('pair-form').addEventListener('submit', async event => {
  event.preventDefault();
  const value = $('pair-link').value.trim();
  try { token = new URLSearchParams(new URL(value).hash.slice(1)).get('token') || ''; }
  catch { token = value; }
  if (!/^[a-f0-9]{64}$/.test(token)) { notify('Paste the full pairing link or its 64-character token.', true); return; }
  try { localStorage.setItem(storageKey, token); } catch { /* Memory-only pairing. */ }
  $('pair-link').value = '';
  try { await load(); $('notice').hidden = true; } catch (error) { notify(error.message, true); }
});
$('forget').addEventListener('click', () => {
  try { localStorage.removeItem(storageKey); } catch { /* Nothing to clear. */ }
  token = ''; connected(false); $('workspace').hidden = true; $('pair-panel').hidden = false;
});
// The floating control is independent of the existing toolbar fullscreen button.
const floatingFullscreen = $('deck-fullscreen');
function syncFloatingFullscreen() {
  const active = !!document.fullscreenElement;
  const label = active ? 'Exit fullscreen' : 'Enter fullscreen';
  floatingFullscreen.setAttribute('aria-pressed', String(active));
  floatingFullscreen.setAttribute('aria-label', label);
  floatingFullscreen.title = label;
}
floatingFullscreen.addEventListener('click', async () => {
  floatingFullscreen.disabled = true;
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else if (document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen();
    else notify('Full screen is not available in this browser.', true);
  } catch { notify('Full screen is not available in this browser.', true); }
  finally { floatingFullscreen.disabled = false; syncFloatingFullscreen(); }
});
document.addEventListener('fullscreenchange', syncFloatingFullscreen);
syncFloatingFullscreen();
$('fullscreen').addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else if (document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen();
    else notify('Full screen is not available in this browser.', true);
  } catch { notify('Full screen is not available in this browser.', true); }
});
$('action-type').addEventListener('change', actionFields);
$('content-source').addEventListener('change', contentFields);
$('content-show-icon').addEventListener('change', contentFields);
$('button-form').addEventListener('submit', event => {
  event.preventDefault(); if (!selection || !config) return;
  try {
    const tab = activeTab();
    const x = Number($('button-column').value) - 1; const y = Number($('button-row').value) - 1;
    if (x < 0 || y < 0 || x >= tab.layout.columns || y >= tab.layout.rows || !Number.isInteger(x) || !Number.isInteger(y)) throw new Error('Choose a position inside the grid.');
    const colSpan = Number($('button-col-span').value); const rowSpan = Number($('button-row-span').value);
    if (!Number.isInteger(colSpan) || !Number.isInteger(rowSpan) || colSpan < 1 || rowSpan < 1 || colSpan > 8 || rowSpan > 8) throw new Error('Button spans must be between 1 and 8.');
    if (!supportsButtonSpans && (colSpan !== 1 || rowSpan !== 1)) throw new Error('This older host needs an update or restart before it can save multi-cell buttons.');
    const content = readSlotContent();
    if (!iconSvgDraft && !tab.buttons.some(button => button.id === selection.id) && content?.showIcon !== false) throw new Error('Choose a Font Awesome icon before adding the button.');
    // Keep legacy fallback metadata without exposing a manual icon input.
    const button = { ...selection, x, y, label: $('button-label').value.trim(), icon: selection.icon || '✦', color: $('button-color').value };
    if (content) button.content = content; else delete button.content;
    if (colSpan !== 1 || Object.hasOwn(selection, 'colSpan')) button.colSpan = colSpan; else delete button.colSpan;
    if (rowSpan !== 1 || Object.hasOwn(selection, 'rowSpan')) button.rowSpan = rowSpan; else delete button.rowSpan;
    if (!button.label) throw new Error('Label is required.');
    if (iconSvgDraft) button.iconSvg = iconSvgDraft; else delete button.iconSvg;
    if (offIconSvgDraft) button.offIconSvg = offIconSvgDraft; else delete button.offIconSvg;
    const action = { id: button.actionId, type: $('action-type').value };
    if (action.type === 'keys') {
      action.keys = normalizeShortcut($('action-keys').value);
    } else if (action.type === 'toggle') {
      if (legacyToggleDraft) Object.assign(action, legacyToggleDraft);
      else {
        action.stateCommand = readToggleCommand('state'); action.commands = [readToggleCommand('first')];
        if ($('toggle-off-executable').value.trim()) action.commands.push(readToggleCommand('off'));
        else if ($('toggle-off-args').value.trim() !== '[]') {
          const unused = JSON.parse($('toggle-off-args').value);
          if (!Array.isArray(unused) || unused.length) throw new Error('Provide an Off executable or clear its arguments.');
        }
      }
      button.onLabel = $('toggle-on-label').value.trim() || 'On'; button.offLabel = $('toggle-off-label').value.trim() || 'Off';
    } else {
      delete button.onLabel; delete button.offLabel;
      action.executable = $('action-executable').value.trim();
      action.args = JSON.parse($('action-args').value);
      if (!Array.isArray(action.args) || action.args.some(arg => typeof arg !== 'string')) throw new Error('Arguments must be a JSON array of strings.');
    }
    config = upsertButton(config, button, action, activeTabId); changed(); selectCell(x, y, button);
    notify('Slot updated. Save deck to send changes to your tablet.');
  } catch (error) { notify(error instanceof SyntaxError ? 'Arguments must be valid JSON, for example ["https://example.com"].' : error.message, true); }
});
$('delete').addEventListener('click', () => {
  if (!selection || !config) return;
  const { x, y } = selection; config = removeButton(config, selection.id); changed(); selectCell(x, y);
});
$('resize').addEventListener('click', () => {
  if (!config) return;
  try {
    config = resizeGrid(config, Number($('columns').value), Number($('rows').value), activeTabId);
    changed(); resetEditorSelection();
  } catch (error) { notify(error.message, true); }
});
$('save').addEventListener('click', async () => {
  if (!config || pending) return;
  pending = true; $('save').disabled = true;
  const draft = config;
  try {
    const saved = await api('/api/config', { method: 'PUT', body: draft });
    // Preserve edits made while the save was in flight.
    if (config === draft) { config = toTabbed(saved); activeTab(); saveActiveTab(); dirty = false; contentStates = {}; contentEpoch++; $('save-state').textContent = 'All changes saved'; renderTabs(); renderGrid(); }
    else { config.revision = saved.revision; dirty = true; contentEpoch++; }
    connected(true); notify('Deck saved. Your tablet will update automatically.');
  } catch (error) { notify(error.message, true); }
  finally { pending = false; connected(online); }
});
$('reload').addEventListener('click', async () => {
  if (dirty && !confirm('Discard unsaved changes and reload the saved deck?')) return;
  try { await load(); } catch (error) { notify(error.message, true); }
});
window.addEventListener('beforeunload', event => { if (editor && dirty) { event.preventDefault(); event.returnValue = ''; } });
if (editor) {
  document.title = 'Editor · Tablet Deck';
  $('page-title').textContent = 'Deck editor';
  document.querySelector('.brand').append($('page-title'));
  const actions = $('editor-actions'); actions.prepend($('save-state'));
  document.querySelector('.top-actions').append(actions);
  const devices = document.querySelector('.pairing-details'); devices.classList.add('editor-devices');
  devices.querySelector('summary').textContent = 'Devices';
  const devicePanel = document.createElement('div'); devicePanel.className = 'device-panel';
  for (const child of [...devices.children]) if (child.tagName !== 'SUMMARY') devicePanel.append(child);
  devicePanel.append($('forget')); devices.append(devicePanel);
  document.querySelector('.top-actions').prepend(devices);
  const grid = document.createElement('details'); grid.id = 'grid-settings'; grid.className = 'editor-popover';
  const summary = document.createElement('summary'); summary.id = 'grid-dimensions'; summary.textContent = 'Grid layout'; summary.title = 'Grid layout';
  grid.append(summary, $('editor-toolbar')); document.querySelector('.tab-strip').append(grid);
  const stage = document.createElement('div'); stage.className = 'editor-stage';
  $('deck-tabpanel').before(stage); stage.append($('deck-tabpanel'), $('deck-hint'));
  const footer = document.createElement('div'); footer.className = 'canvas-footer';
  for (const id of ['canvas-tab-name', 'canvas-grid-size', 'canvas-button-count']) {
    const label = document.createElement('span'); label.id = id; footer.append(label);
  }
  document.querySelector('.deck-panel').append(footer);
  for (const button of ['add-tab', 'rename-tab', 'delete-tab', 'resize']) $(button).addEventListener('click', () => { grid.open = false; });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') for (const popup of [grid, devices]) if (popup.open) { popup.open = false; popup.querySelector('summary').focus(); }
  });
  $('mode-label').textContent = 'YOUR DESKTOP WORKSPACE';
  $('page-description').textContent = 'Build your deck here. Keep your flow over there.';
  $('editor-actions').hidden = false; $('editor-toolbar').hidden = false; $('tab-actions').hidden = false; $('inspector').hidden = false;
  $('content-layout').classList.add('editing'); actionFields(); contentFields();
}
try { await load(); } catch (error) { notify(error.message, true); }
setInterval(async () => {
  if (!token || refreshing || document.hidden) return;
  refreshing = true;
  try {
    if (!pending) {
      const latest = toTabbed(await api(editor ? '/api/config' : '/api/deck'));
      connected(true);
      if (!editor && latest.revision !== config?.revision) {
        config = latest; activeTab(); saveActiveTab(); toggleStates = {}; stateEpoch++; contentStates = {}; contentEpoch++;
        $('pair-panel').hidden = true; $('workspace').hidden = false; renderTabs(); renderGrid();
      }
    }
    await refreshToggleStates();
  } catch { connected(false); }
  finally { refreshing = false; }
  // Do not let optional command output delay or decide the core poll.
  void refreshSlotContent();
}, 2000);
