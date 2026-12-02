// Isolated design draft. No deck API, storage, timers for commands, or execution.
const $ = id => document.getElementById(id);
const response = await fetch('assets/icons.json');
if (!response.ok) throw new Error('Local preview artwork could not be loaded.');
const icons = await response.json();
let noticeTimer;

function notify(message) {
  clearTimeout(noticeTimer);
  $('notice').textContent = message;
  $('notice').hidden = false;
  noticeTimer = setTimeout(() => { $('notice').hidden = true; }, 4000);
}

function render() {
  const label = $('slot-label').value || 'Untitled slot';
  const layout = $('layout').value;
  const showIcon = $('show-icon').checked && layout !== 'text-only';
  const state = $('display-state').value;
  const output = state === 'loading' ? 'Loading…' : state === 'error' ? 'Content unavailable' : state === 'empty' ? 'No output' : $('sample-output').value || 'No output';
  const icon = icons[$('icon').value];
  $('inspector-title').textContent = label;
  $('preview-stage').style.setProperty('--accent', $('accent').value);
  $('preview-stage').style.setProperty('--text-scale', Number($('text-scale').value) / 100);
  $('scale-value').value = `${$('text-scale').value}%`;
  for (const slot of document.querySelectorAll('.slot')) {
    slot.dataset.layout = showIcon ? layout : 'text-only';
    slot.dataset.state = state;
    const anchor = slot.querySelector('.slot-icon');
    anchor.hidden = !showIcon;
    anchor.replaceChildren();
    if (showIcon) {
      const image = document.createElement('img');
      image.src = icon.data; image.alt = ''; image.width = 18; image.height = 18;
      anchor.append(image);
    }
    slot.querySelector('.slot-output').textContent = output;
    slot.querySelector('.slot-label').textContent = label;
    slot.setAttribute('aria-label', `${label}: ${output}. Preview only; no action will run.`);
    slot.title = `${label}\n${output}\nPreview only`;
  }
  requestAnimationFrame(checkCapacity);
}

function checkCapacity() {
  $('capacity-warning').hidden = !Array.from(document.querySelectorAll('.slot-output')).some(output => output.scrollHeight > output.clientHeight + 1 || output.scrollWidth > output.clientWidth + 1);
}

function setPanel(name, focus = false) {
  for (const panel of ['appearance', 'content', 'action']) {
    const active = panel === name;
    $(`${panel}-tab`).setAttribute('aria-selected', String(active));
    $(`${panel}-tab`).tabIndex = active ? 0 : -1;
    $(`${panel}-panel`).hidden = !active;
  }
  if (focus) $(`${name}-tab`).focus();
  $('preview-form').scrollTop = 0;
}

const panels = ['appearance', 'content', 'action'];
for (const [index, panel] of panels.entries()) {
  const tab = $(`${panel}-tab`);
  tab.addEventListener('click', () => setPanel(panel));
  tab.addEventListener('keydown', event => {
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? panels.length - 1
      : event.key === 'ArrowRight' ? (index + 1) % panels.length
      : event.key === 'ArrowLeft' ? (index + panels.length - 1) % panels.length : undefined;
    if (next !== undefined) { event.preventDefault(); setPanel(panels[next], true); }
  });
}

function setLayout(layout) {
  $('layout').value = layout;
  $('variant').value = layout;
  $('show-icon').checked = layout !== 'text-only';
  render();
}
$('layout').addEventListener('change', () => setLayout($('layout').value));
$('variant').addEventListener('change', () => setLayout($('variant').value));
$('show-icon').addEventListener('change', () => {
  if ($('show-icon').checked && $('layout').value === 'text-only') setLayout('above');
  else render();
});
for (const id of ['slot-label', 'icon', 'accent', 'sample-output', 'display-state', 'text-scale']) {
  $(id).addEventListener('input', render);
  $(id).addEventListener('change', render);
}
$('preview-form').addEventListener('submit', event => { event.preventDefault(); $('apply-preview').click(); });
$('apply-preview').addEventListener('click', () => {
  render(); notify('Preview updated. No commands ran and nothing was saved to your deck.');
});
for (const slot of document.querySelectorAll('.slot')) {
  slot.addEventListener('click', () => notify('Preview only — your calendar action was not run.'));
}

function setTweaks(open, returnFocus = false) {
  $('tweaks').hidden = !open;
  $('tweaks-toggle').setAttribute('aria-expanded', String(open));
  if (open) $('variant').focus();
  else if (returnFocus) $('tweaks-toggle').focus();
}
$('tweaks-toggle').addEventListener('click', () => setTweaks($('tweaks').hidden));
$('close-tweaks').addEventListener('click', () => setTweaks(false, true));
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !$('tweaks').hidden) setTweaks(false, true);
});
render();
