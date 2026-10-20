// Isolated visual prototype: no deck API, tokens, storage, or executable commands.
const $ = id => document.getElementById(id);
const icons = await fetch('assets/icons.json').then(response => {
  if (!response.ok) throw new Error('Preview icons could not be loaded.');
  return response.json();
});
const samples = [
  { cell: 0, label: 'Terminal', icon: 'terminal', accent: '#59e1c5', type: 'keys' },
  { cell: 1, label: 'Browser', icon: 'globe', accent: '#f4bb75', type: 'command' },
  { cell: 2, label: 'Screenshot', icon: 'camera', accent: '#9bbbd3', type: 'command' },
  { cell: 4, label: 'Microphone', icon: 'microphone', accent: '#ffa99f', type: 'toggle' },
  { cell: 5, label: 'Calculator', icon: 'calculator', accent: '#f4bb75', type: 'command' },
  { cell: 8, label: 'Music', icon: 'music', accent: '#59e1c5', type: 'keys' },
];
let selected = 0;
let noticeTimer;
const image = (name, size) => {
  const node = document.createElement('img'); node.src = icons[name].data; node.alt = ''; node.width = size; node.height = size;
  return node;
};
function notify(message) {
  clearTimeout(noticeTimer); $('notice').textContent = message; $('notice').hidden = false;
  noticeTimer = setTimeout(() => { $('notice').hidden = true; }, 4500);
}
function renderGrid() {
  $('preview-grid').replaceChildren();
  for (let cell = 0; cell < 12; cell++) {
    const sample = samples.find(item => item.cell === cell);
    const key = document.createElement('button'); key.type = 'button'; key.className = 'key'; key.dataset.cell = cell;
    key.setAttribute('aria-pressed', String(cell === selected));
    key.setAttribute('aria-label', `${sample?.label || 'Empty key'}, column ${cell % 4 + 1}, row ${Math.floor(cell / 4) + 1}; edit preview`);
    if (sample) {
      key.style.setProperty('--accent', sample.accent); key.append(image(sample.icon, 25));
      const label = document.createElement('span'); label.className = 'key-label'; label.textContent = sample.label; key.append(label);
    } else { key.classList.add('empty'); key.textContent = '+'; }
    key.addEventListener('click', () => selectCell(cell)); $('preview-grid').append(key);
  }
}
function renderIcons() {
  const query = $('icon-search').value.trim().toLowerCase();
  $('icon-options').replaceChildren();
  for (const [name, icon] of Object.entries(icons)) {
    if (!icon.label.toLowerCase().includes(query)) continue;
    const button = document.createElement('button'); button.type = 'button'; button.className = 'icon-option';
    button.title = icon.label; button.dataset.icon = name; button.setAttribute('aria-label', icon.label);
    button.setAttribute('aria-pressed', String($('selected-icon').dataset.icon === name)); button.append(image(name, 20));
    button.addEventListener('click', () => setIcon(name)); $('icon-options').append(button);
  }
}
function setIcon(name) {
  $('selected-icon').src = icons[name].data; $('selected-icon').dataset.icon = name; $('icon-name').textContent = icons[name].label; renderIcons();
}
function showAction() {
  const type = $('action-type').value;
  $('shortcut-fields').hidden = type !== 'keys'; $('command-fields').hidden = type !== 'command'; $('toggle-fields').hidden = type !== 'toggle';
}
function selectCell(cell) {
  selected = cell; const sample = samples.find(item => item.cell === cell);
  $('selection-title').textContent = sample?.label || 'New button'; $('label').value = sample?.label || '';
  $('column').value = cell % 4 + 1; $('row').value = Math.floor(cell / 4) + 1;
  $('cell-position').textContent = `Column ${cell % 4 + 1} · Row ${Math.floor(cell / 4) + 1}`;
  $('accent').value = sample?.accent || '#59e1c5'; $('action-type').value = sample?.type || 'keys';
  $('executable').value = ''; $('arguments').value = '[]'; $('icon-search').value = '';
  setIcon(sample?.icon || 'terminal'); showAction(); renderGrid();
}
function setPanel(name, focus = false) {
  for (const id of ['appearance', 'action']) {
    const active = id === name; const tab = $(`${id}-tab`);
    tab.setAttribute('aria-selected', String(active)); tab.tabIndex = active ? 0 : -1; $(`${id}-panel`).hidden = !active;
  }
  if (focus) $(`${name}-tab`).focus();
  $('preview-form').scrollTop = 0;
}
for (const [index, name] of ['appearance', 'action'].entries()) {
  const tab = $(`${name}-tab`); tab.addEventListener('click', () => setPanel(name));
  tab.addEventListener('keydown', event => {
    const next = event.key === 'Home' ? 'appearance' : event.key === 'End' ? 'action' : ['ArrowLeft', 'ArrowRight'].includes(event.key) ? ['appearance', 'action'][1 - index] : undefined;
    if (next) { event.preventDefault(); setPanel(next, true); }
  });
}
for (const tab of document.querySelectorAll('.deck-tab')) tab.addEventListener('click', () => {
  for (const control of document.querySelectorAll('.deck-tab')) control.removeAttribute('aria-current');
  tab.setAttribute('aria-current', 'page'); $('tab-caption').textContent = tab.textContent;
  notify('Tab styling preview only. These example tabs share sample controls.');
});
for (const button of document.querySelectorAll('[data-preview-notice]')) button.addEventListener('click', () => notify(button.dataset.previewNotice));
$('action-type').addEventListener('change', showAction); $('icon-search').addEventListener('input', renderIcons);
$('preview-form').addEventListener('submit', event => { event.preventDefault(); $('apply-preview').click(); });
$('apply-preview').addEventListener('click', () => {
  const label = $('label').value.trim();
  if (!label) { setPanel('appearance'); $('label').focus(); notify('Add a label to try this key in the preview.'); return; }
  const values = { cell: selected, label, icon: $('selected-icon').dataset.icon, accent: $('accent').value, type: $('action-type').value };
  const existing = samples.findIndex(item => item.cell === selected);
  if (existing < 0) samples.push(values); else samples[existing] = values;
  $('selection-title').textContent = label; renderGrid(); notify('Preview updated locally. Nothing was saved to your real deck.');
});
selectCell(0);
