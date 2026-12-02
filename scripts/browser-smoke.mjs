// Real Firefox WebDriver BiDi smoke test, without browser automation dependencies.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createDeckServer, makeToken } from '../src/server.mjs';
import { fakeWpctl } from '../test/helpers/fake-wpctl.mjs';
import { fakeToggle } from '../test/helpers/fake-toggle.mjs';
import { gatedApp, waitForText } from '../test/helpers/launch.mjs';
import { MICROPHONE_EXAMPLE } from '../public/toggles.mjs';

const scratch = await mkdtemp(join(process.cwd(), '.browser-'));
const adminToken = makeToken(); const deviceToken = makeToken();
const audio = await fakeWpctl(join(scratch, 'audio'));
const light = await fakeToggle(join(scratch, 'light'));
const launchCleanups = [];
let server = await createDeckServer({ dataDir: join(scratch, 'data'), adminToken, deviceToken, commandEnv: audio.env });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
let svgExternalRequests = 0; let catalogRequests = 0;
server.on('request', request => {
  if (request.url.startsWith('/svg-probe')) svgExternalRequests++;
  if (request.url === '/fontawesome/catalog.json') catalogRequests++;
});
await mkdir(join(scratch, 'profile'));
const browser = spawn('firefox', ['--headless', '--no-remote', '--profile', join(scratch, 'profile'), '--remote-debugging-port', '0', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
let socket;
const globalTimeout = setTimeout(() => { console.error('FAIL: browser smoke exceeded 120 seconds.'); browser.kill('SIGKILL'); process.exitCode = 1; }, 120000);
try {
  const endpoint = await new Promise((resolve, reject) => {
    let output = '';
    const timeout = setTimeout(() => reject(new Error('Firefox did not expose WebDriver BiDi within 15 seconds.')), 15000);
    const handle = data => {
      output += data.toString();
      const match = output.match(/WebDriver BiDi listening on (ws:\/\/[^\s]+)/);
      if (match) { clearTimeout(timeout); resolve(match[1].replace(/\/$/, '') + '/session'); }
    };
    browser.stdout.on('data', handle); browser.stderr.on('data', handle);
    browser.once('error', error => { clearTimeout(timeout); reject(error); });
    browser.once('exit', code => { clearTimeout(timeout); reject(new Error(`Firefox exited before startup (${code}): ${output.slice(-1500)}`)); });
  });
  socket = new WebSocket(endpoint);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  let sequence = 0; const requests = new Map(); const errors = [];
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (message.method === 'log.entryAdded' && message.params.level === 'error') errors.push(message.params.text);
    const request = requests.get(message.id);
    if (request) { requests.delete(message.id); clearTimeout(request.timeout); message.type === 'error' ? request.reject(new Error(JSON.stringify(message))) : request.resolve(message.result); }
  });
  const command = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timeout = setTimeout(() => { requests.delete(id); reject(new Error(`Timed out: ${method}`)); }, 15000);
    requests.set(id, { resolve, reject, timeout }); socket.send(JSON.stringify({ id, method, params }));
  });
  await command('session.new', { capabilities: {} });
  await command('session.subscribe', { events: ['log.entryAdded'] });
  const { context: editor } = await command('browsingContext.create', { type: 'tab' });
  const evaluate = async (context, expression) => {
    const result = await command('script.evaluate', { expression, target: { context }, awaitPromise: true });
    if (result.type === 'exception') throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const wait = (context, condition) => evaluate(context, `new Promise((resolve, reject) => {
    if (${condition}) { resolve(true); return; }
    const observer = new MutationObserver(() => { if (${condition}) { observer.disconnect(); clearTimeout(timeout); resolve(true); } });
    const timeout = setTimeout(() => { observer.disconnect(); reject(new Error('UI condition timed out')); }, 7000);
    observer.observe(document.body, {subtree:true,childList:true,attributes:true,characterData:true});
  })`);
  const chooseIcon = async (context, name) => {
    await evaluate(context, "document.getElementById('icon-library').open = true");
    await wait(context, `document.querySelector('[data-icon-id]') !== null`);
    await evaluate(context, `document.getElementById('icon-style').value = 'solid'; document.getElementById('icon-style').dispatchEvent(new Event('change')); document.getElementById('icon-search').value = ${JSON.stringify(name)}; document.getElementById('icon-search').dispatchEvent(new Event('input')); document.querySelector('[data-icon-id="fa-solid-${name}"]').click(); document.getElementById('icon-library').open = false`);
    await wait(context, `document.querySelector('#icon-preview img')?.naturalWidth > 0`);
  };
  await command('browsingContext.setViewport', { context: editor, viewport: { width: 1280, height: 1000 } });
  await command('browsingContext.navigate', { context: editor, url: `${base}/editor#token=${adminToken}`, wait: 'complete' });
  await wait(editor, `document.getElementById('connection').textContent === 'Connected'`);
  await command('browsingContext.setViewport', { context: editor, viewport: { width: 1920, height: 1080 } });
  const editorLayout = JSON.parse(await evaluate(editor, `JSON.stringify((() => {
    const viewport = document.documentElement.clientWidth;
    const main = document.querySelector('main').getBoundingClientRect();
    const inspector = document.getElementById('inspector').getBoundingClientRect();
    const canvas = document.querySelector('.deck-panel').getBoundingClientRect();
    const cell = document.querySelector('.deck-cell').getBoundingClientRect();
    const actions = document.querySelector('.form-actions').getBoundingClientRect();
    return { fullWidth: Math.abs(main.width - viewport) <= 1,
      widerPanel: inspector.width >= 420 && inspector.width <= 521,
      compactHeader: canvas.top < 120,
      squarePreview: Math.abs(cell.width - cell.height) < 1 && cell.width >= 95 && cell.width <= 113,
      groupedInspector: !!document.getElementById('appearance-tab') && !!document.getElementById('action-tab'),
      pinnedActions: actions.bottom <= innerHeight && actions.top > inspector.top,
      contained: inspector.right <= viewport && document.documentElement.scrollWidth <= viewport };
  })())`));
  console.log('OBSERVED: desktop editor layout ' + JSON.stringify(editorLayout));
  assert.deepEqual(editorLayout, { fullWidth: true, widerPanel: true, compactHeader: true, squarePreview: true, groupedInspector: true, pinnedActions: true, contained: true });
  assert.equal(await evaluate(editor, "!!document.getElementById('content-tab')"), true, 'slot Content settings are available on capable hosts');
  assert.equal(await evaluate(editor, "document.getElementById('action-type').value"), 'command', 'new buttons default to Run a command');
  const configBeforeInvalid = await fetch(base + '/api/config', { headers: { Authorization: `Bearer ${adminToken}` } }).then(response => response.json());
  await evaluate(editor, "document.getElementById('appearance-tab').focus()");
  await command('input.performActions', { context: editor, actions: [{ type: 'key', id: 'inspector-keyboard', actions: [{ type: 'keyDown', value: '\uE014' }, { type: 'keyUp', value: '\uE014' }] }] });
  assert.equal(await evaluate(editor, "document.activeElement.id === 'content-tab' && !document.getElementById('content-panel').hidden && document.getElementById('appearance-panel').hidden"), true, 'inspector tabs support keyboard navigation');
  await command('input.performActions', { context: editor, actions: [{ type: 'key', id: 'inspector-keyboard', actions: [{ type: 'keyDown', value: '\uE014' }, { type: 'keyUp', value: '\uE014' }] }] });
  assert.equal(await evaluate(editor, "document.activeElement.id === 'action-tab' && !document.getElementById('action-panel').hidden && document.getElementById('content-panel').hidden"), true, 'Content participates in inspector keyboard navigation');
  await evaluate(editor, "document.getElementById('action-type').value='command';document.getElementById('action-type').dispatchEvent(new Event('change'));document.getElementById('button-form').requestSubmit()");
  await wait(editor, "document.activeElement.id === 'button-label' && !document.getElementById('appearance-panel').hidden");
  await evaluate(editor, "document.getElementById('button-label').value='Validation sample';document.getElementById('button-form').requestSubmit()");
  await wait(editor, "document.activeElement.id === 'action-executable' && !document.getElementById('action-panel').hidden");
  const configAfterInvalid = await fetch(base + '/api/config', { headers: { Authorization: `Bearer ${adminToken}` } }).then(response => response.json());
  assert.deepEqual(configAfterInvalid, configBeforeInvalid, 'invalid hidden-panel fields must not change stored config or revision');
  await evaluate(editor, "document.getElementById('button-label').value='';document.getElementById('appearance-tab').click();document.getElementById('action-type').value='toggle';document.getElementById('action-type').dispatchEvent(new Event('change'))");
  await mkdir('artifacts', { recursive: true });
  const wideEditorScreenshot = await command('browsingContext.captureScreenshot', { context: editor });
  await writeFile('artifacts/editor-wide.png', Buffer.from(wideEditorScreenshot.data, 'base64'));
  for (const width of [900, 390]) {
    await command('browsingContext.setViewport', { context: editor, viewport: { width, height: 1000 } });
    assert.equal(await evaluate(editor, `(() => {
      const main = document.querySelector('main');
      const layout = document.getElementById('content-layout');
      const inspector = document.getElementById('inspector').getBoundingClientRect();
      const deck = document.querySelector('.deck-panel').getBoundingClientRect();
      const inner = layout.getBoundingClientRect();
      return inspector.top >= deck.bottom && Math.abs(inspector.width-inner.width) <= 1
        && main.getBoundingClientRect().width <= document.documentElement.clientWidth
        && document.documentElement.scrollWidth <= document.documentElement.clientWidth;
    })()`), true, `editor stacks its full-width inspector without page overflow at ${width}px`);
  }
  await command('browsingContext.setViewport', { context: editor, viewport: { width: 1280, height: 1000 } });
  assert.equal(await evaluate(editor, "document.getElementById('inspector').getBoundingClientRect().width >= 420"), true);
  for (const size of [1, 8]) {
    await evaluate(editor, `document.getElementById('columns').value='${size}';document.getElementById('rows').value='${size}';document.getElementById('resize').click()`);
    assert.equal(await evaluate(editor, "document.querySelectorAll('.deck-cell').length"), size * size);
    console.log('OBSERVED: grid bounds '+await evaluate(editor, `JSON.stringify((() => {const cell=document.querySelector('.deck-cell').getBoundingClientRect(),stage=document.querySelector('.editor-stage'),frame=document.getElementById('deck-tabpanel'),deck=document.getElementById('deck');return {size:${size},cellWidth:cell.width,cellHeight:cell.height,cellTop:cell.top,stageTop:stage.getBoundingClientRect().top,stageScrollTop:stage.scrollTop,stageHeight:stage.clientHeight,stageScrollHeight:stage.scrollHeight,frameWidth:frame.clientWidth,frameHeight:frame.clientHeight,frameScrollHeight:frame.scrollHeight,gridRows:getComputedStyle(deck).gridTemplateRows,gridColumns:getComputedStyle(deck).gridTemplateColumns,pageWidth:document.documentElement.scrollWidth,viewport:innerWidth};})())`));
    assert.equal(await evaluate(editor, `(() => { const cell=document.querySelector('.deck-cell').getBoundingClientRect();const stage=document.querySelector('.editor-stage');return Math.abs(cell.width-cell.height)<1 && cell.width>=44 && cell.width<=105 && document.documentElement.scrollWidth<=innerWidth && cell.top>=stage.getBoundingClientRect().top; })()`), true, `${size}×${size} preview remains square, bounded and scrollable from its first row`);
  }
  await evaluate(editor, "(() => {const original=window.confirm;window.confirm=()=>true;document.getElementById('reload').click();window.confirm=original;})()");
  await wait(editor, "document.querySelectorAll('.deck-cell').length===12 && document.getElementById('save-state').textContent==='All changes saved'");
  await evaluate(editor, `document.getElementById('button-label').value='Folded validation';document.getElementById('action-type').value='toggle';document.getElementById('action-type').dispatchEvent(new Event('change'));document.getElementById('toggle-state-executable').value=${JSON.stringify(process.execPath)};document.getElementById('appearance-tab').click();document.getElementById('button-form').requestSubmit()`);
  await wait(editor, "document.activeElement.id==='toggle-first-executable' && document.getElementById('toggle-first-executable').closest('details').open && !document.getElementById('action-panel').hidden");
  assert.deepEqual(await fetch(base+'/api/config',{headers:{Authorization:`Bearer ${adminToken}`}}).then(response=>response.json()), configBeforeInvalid, 'folded-field validation and unsaved resizing do not mutate stored data');
  await evaluate(editor, "document.getElementById('button-label').value='';document.getElementById('appearance-tab').click();document.getElementById('action-type').value='keys';document.getElementById('action-type').dispatchEvent(new Event('change'))");
  console.log('PASS: compact desktop editor, square preview, grouped inspector, validation focus and responsive stacked editor.');
  assert.equal(await evaluate(editor, "document.querySelectorAll('.empty-cell').length"), 12);
  assert.equal(await evaluate(editor, "document.querySelectorAll('#svg-upload, #button-icon, #remove-svg').length"),0,'only Font Awesome icon controls remain');
  assert.equal(catalogRequests,0,'catalog remains lazy before first choice');
  assert.equal(await evaluate(editor, "JSON.stringify(Array.from(document.querySelectorAll('[data-modifier]'), button => button.dataset.modifier))"), JSON.stringify(['super', 'ctrl', 'alt', 'shift']));
  await evaluate(editor, "document.getElementById('action-keys').value = '$mod+ret'; document.getElementById('action-keys').dispatchEvent(new Event('input'))");
  assert.equal(await evaluate(editor, "document.getElementById('shortcut-preview').textContent"), 'super+Return');
  assert.equal(await evaluate(editor, "document.querySelector('[data-modifier=super]').getAttribute('aria-pressed')"), 'true');
  for (const modifier of ['ctrl', 'alt', 'shift']) {
    await evaluate(editor, `document.querySelector('[data-modifier=${modifier}]').click()`);
    assert.equal(await evaluate(editor, `document.querySelector('[data-modifier=${modifier}]').getAttribute('aria-pressed')`), 'true');
  }
  assert.equal(await evaluate(editor, "document.getElementById('shortcut-preview').textContent"), 'super+ctrl+alt+shift+Return');
  for (const modifier of ['ctrl', 'alt', 'shift', 'super']) await evaluate(editor, `document.querySelector('[data-modifier=${modifier}]').click()`);
  assert.equal(await evaluate(editor, "document.getElementById('shortcut-preview').textContent"), 'Return');
  await evaluate(editor, "document.getElementById('button-label').value = 'Terminal'; document.getElementById('button-form').requestSubmit()");
  assert.equal(await evaluate(editor, "document.getElementById('notice').textContent"),'Choose a Font Awesome icon before adding the button.');
  assert.equal(await evaluate(editor, "document.querySelectorAll('.deck-button').length"),0);
  await chooseIcon(editor,'keyboard');
  await evaluate(editor, "document.getElementById('button-label').value = 'Terminal'; document.getElementById('action-keys').value = '$mod+ret'; document.getElementById('action-keys').dispatchEvent(new Event('input')); document.getElementById('button-form').requestSubmit(); document.getElementById('save').click()");
  await wait(editor, `document.getElementById('save-state').textContent === 'All changes saved'`);
  await command('browsingContext.reload', { context: editor, wait: 'complete' });
  await wait(editor, `document.getElementById('connection').textContent === 'Connected'`);
  assert.equal(await evaluate(editor, "document.getElementById('action-type').value"), 'keys', 'saved shortcut type is preserved');
  assert.equal(await evaluate(editor, "document.getElementById('action-keys').value"), 'super+Return');
  assert.equal(await evaluate(editor, "document.querySelector('[data-modifier=super]').getAttribute('aria-pressed')"), 'true');
  await evaluate(editor, "document.getElementById('delete').click(); document.getElementById('save').click()");
  await wait(editor, `document.getElementById('save-state').textContent === 'All changes saved'`);
  assert.equal(await evaluate(editor, "document.querySelectorAll('.empty-cell').length"), 12);
  console.log('PASS: modifier controls toggle, aliases preview canonically, and shortcuts survive save/reload.');
  await chooseIcon(editor,'play');
  const marker = join(scratch, 'activated.txt');
  const args = ['-e', 'require("node:fs").writeFileSync(process.argv[1], "activated")', marker];
  await evaluate(editor, `(() => {
    document.getElementById('button-label').value = 'Smoke action';
    document.getElementById('button-column').value = '3';
    document.getElementById('button-row').value = '2';
    const type = document.getElementById('action-type'); type.value = 'command'; type.dispatchEvent(new Event('change'));
    document.getElementById('action-executable').value = ${JSON.stringify(process.execPath)};
    document.getElementById('action-args').value = ${JSON.stringify(JSON.stringify(args))};
    document.getElementById('button-form').requestSubmit();
  })()`);
  assert.equal(await evaluate(editor, "document.querySelector('.deck-button').closest('.deck-cell').dataset.x"), '2');
  assert.equal(await evaluate(editor, "document.querySelector('.deck-button').closest('.deck-cell').dataset.y"), '1');
  await evaluate(editor, `(() => {
    const source = document.querySelector('.deck-button'); const transfer = new DataTransfer();
    source.dispatchEvent(new DragEvent('dragstart', {bubbles: true, dataTransfer: transfer}));
    document.querySelector('.deck-cell[data-x="0"][data-y="0"]').dispatchEvent(new DragEvent('drop', {bubbles:true, dataTransfer: transfer}));
  })()`);
  assert.equal(await evaluate(editor, "document.querySelector('.deck-button').closest('.deck-cell').dataset.x"), '0');
  await evaluate(editor, "document.getElementById('save').click()");
  await wait(editor, `document.getElementById('save-state').textContent === 'All changes saved'`);
  console.log('PASS: desktop create, position, drag-and-drop, and save.');
  assert.equal(await evaluate(editor, "!!document.getElementById('icon-style')"), true, 'Font Awesome style filters exist');
  const pickerRequests = catalogRequests;
  const appliedIcon = await evaluate(editor, "document.querySelector('.deck-button img').src");
  await evaluate(editor, "document.getElementById('icon-library').open = true; document.getElementById('icon-style').value = 'all'; document.getElementById('icon-style').dispatchEvent(new Event('change')); document.getElementById('icon-search').value = ''; document.getElementById('icon-search').dispatchEvent(new Event('input'))");
  await wait(editor, `document.querySelectorAll('[data-icon-id]').length === 60`);
  assert.match(await evaluate(editor, "document.getElementById('icon-count').textContent"), /2163/);
  assert.equal(catalogRequests, pickerRequests);
  const firstIcon = await evaluate(editor, "document.querySelector('[data-icon-id]').dataset.iconId");
  await evaluate(editor, "document.getElementById('icon-next').click()");
  assert.notEqual(await evaluate(editor, "document.querySelector('[data-icon-id]').dataset.iconId"), firstIcon);
  await evaluate(editor, "document.getElementById('icon-previous').click()");
  assert.equal(await evaluate(editor, "document.querySelector('[data-icon-id]').dataset.iconId"), firstIcon);
  await evaluate(editor, "document.getElementById('icon-style').value = 'brands'; document.getElementById('icon-style').dispatchEvent(new Event('change')); document.getElementById('icon-search').value = 'github'; document.getElementById('icon-search').dispatchEvent(new Event('input'))");
  assert.equal(await evaluate(editor, "!!document.querySelector('[data-icon-id=fa-brands-github]')"), true);
  assert.equal(await evaluate(editor, "Array.from(document.querySelectorAll('[data-icon-id]')).every(button => button.dataset.iconStyle === 'brands')"), true);
  await evaluate(editor, "document.getElementById('icon-style').value = 'regular'; document.getElementById('icon-style').dispatchEvent(new Event('change')); document.getElementById('icon-search').value = 'heart'; document.getElementById('icon-search').dispatchEvent(new Event('input'))");
  assert.equal(await evaluate(editor, "!!document.querySelector('[data-icon-id=fa-regular-heart]')"), true);
  await evaluate(editor, "document.getElementById('icon-style').value = 'all'; document.getElementById('icon-style').dispatchEvent(new Event('change')); document.getElementById('icon-search').value = 'no-such-icon'; document.getElementById('icon-search').dispatchEvent(new Event('input'))");
  assert.equal(await evaluate(editor, "document.getElementById('icon-empty').hidden"), false);
  assert.equal(await evaluate(editor, "document.querySelectorAll('[data-icon-id]').length"), 0);
  await evaluate(editor, "document.getElementById('icon-search').value = '  MUSIC '; document.getElementById('icon-search').dispatchEvent(new Event('input')); document.querySelector('[data-icon-id=fa-solid-music]').click()");
  await wait(editor, `document.querySelector('#icon-preview img')?.naturalWidth > 0`);
  assert.equal(await evaluate(editor, "document.querySelector('[data-icon-id=fa-solid-music]').getAttribute('aria-pressed')"), 'true');
  assert.equal(await evaluate(editor, "document.querySelector('.deck-button img').src"), appliedIcon, 'catalog selection is only a draft');
  assert.equal(await evaluate(editor, "document.getElementById('save-state').textContent"), 'All changes saved');
  await evaluate(editor, "document.getElementById('icon-search').value = ''; document.getElementById('icon-search').dispatchEvent(new Event('input')); document.querySelector('.deck-button').click(); document.getElementById('icon-library').open = false");
  assert.equal(await evaluate(editor, "document.querySelectorAll('[data-icon-id]').length"), 60);
  assert.equal(await evaluate(editor, "document.querySelector('#icon-preview img').src"),appliedIcon);
  assert.equal(catalogRequests, pickerRequests, 'filters and pages use the loaded local catalog');
  console.log('PASS: Font Awesome catalog loads lazily, pages/styles/search work, and selection stays a draft.');
  const hostileSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64" onload="parent.__svgExecuted=true"><script>parent.__svgExecuted=true;fetch('${base}/svg-probe?script')</script><image href="${base}/svg-probe?image" width="64" height="64"/><path fill="#59e1c5" d="M8 8h48v48H8z"/></svg>`;
  const legacyData = 'data:image/svg+xml;base64,' + Buffer.from(hostileSvg).toString('base64');
  const readSaved = async () => {
    const response = await fetch(base + '/api/config', {headers:{Authorization:`Bearer ${adminToken}`}});
    assert.equal(response.status,200); return response.json();
  };
  const legacyConfig = await readSaved();
  const actionId = legacyConfig.tabs[0].buttons[0].actionId;
  legacyConfig.tabs[0].buttons.push(
    {id:'legacy-emoji',label:'Legacy emoji',icon:'♫',color:'#59e1c5',x:3,y:2,actionId},
    {id:'legacy-svg',label:'Legacy SVG',icon:'▶',iconSvg:legacyData,color:'#59e1c5',x:2,y:2,actionId}
  );
  const seeded = await fetch(base + '/api/config', {method:'PUT',headers:{Authorization:`Bearer ${adminToken}`,'Content-Type':'application/json'},body:JSON.stringify(legacyConfig)});
  assert.equal(seeded.status,200); await seeded.arrayBuffer();
  await command('browsingContext.reload', { context: editor, wait: 'complete' });
  await wait(editor, `document.querySelector('[data-button-id="legacy-svg"] img')?.naturalWidth > 0`);
  const beforeLegacyEdit = await readSaved();
  await evaluate(editor, `document.querySelector('[data-button-id="legacy-emoji"]').click()`);
  assert.equal(await evaluate(editor, "document.getElementById('icon-preview').textContent"),'♫');
  await evaluate(editor, "document.getElementById('button-label').value = 'Legacy renamed'; document.getElementById('button-form').requestSubmit(); document.getElementById('save').click()");
  await wait(editor, `document.getElementById('save-state').textContent === 'All changes saved'`);
  const afterLegacyEdit = await readSaved();
  assert.deepEqual(afterLegacyEdit.tabs[0].buttons.find(b=>b.id==='legacy-emoji'), {...beforeLegacyEdit.tabs[0].buttons.find(b=>b.id==='legacy-emoji'),label:'Legacy renamed'});
  assert.deepEqual(afterLegacyEdit.tabs[0].buttons.find(b=>b.id==='legacy-svg'), beforeLegacyEdit.tabs[0].buttons.find(b=>b.id==='legacy-svg'));
  assert.deepEqual(afterLegacyEdit.actions,beforeLegacyEdit.actions);
  await evaluate(editor, `document.querySelector('[data-button-id="legacy-svg"]').click()`);
  await wait(editor, `document.querySelector('#icon-preview img')?.naturalWidth > 0`);
  assert.equal(await evaluate(editor, "document.querySelector('#icon-preview img').src"),legacyData);
  assert.equal(await evaluate(editor, "window.__svgExecuted === true || !!document.querySelector('.deck-button svg')"),false);
  await evaluate(editor, "document.querySelector('.deck-button').click()");
  console.log('PASS: legacy emoji/SVG buttons still render and label edits preserve their icons/actions without custom input controls.');
  const { context: tablet } = await command('browsingContext.create', { type: 'tab' });
  await command('browsingContext.setViewport', { context: tablet, viewport: { width: 800, height: 600 } });
  await command('browsingContext.navigate', { context: tablet, url: `${base}/#token=${deviceToken}`, wait: 'complete' });
  await wait(tablet, `document.querySelector('.deck-label')?.textContent === 'Smoke action'`);
  await wait(tablet, `document.querySelector('.deck-button img')?.naturalWidth > 0`);
  assert.equal(await evaluate(tablet, "window.__svgExecuted === true || !!document.querySelector('.deck-button svg')"), false);
  const landingBounds = await evaluate(tablet, "JSON.stringify({ bottom: document.getElementById('deck').getBoundingClientRect().bottom, viewport: innerHeight })");
  console.log('OBSERVED: original tablet landing grid bounds ' + landingBounds);
  await evaluate(tablet, "document.querySelector('.deck-button').click()");
  await wait(tablet, `document.getElementById('notice').textContent === 'Smoke action — launched'`);
  assert.equal(await waitForText(marker, 'activated'), 'activated');
  assert.equal(await evaluate(tablet, "document.getElementById('inspector').hidden"), true);
  console.log('PASS: tablet loads saved grid and executes the configured command.');
  // Firefox throttles background tabs; activate the editor only while saving.
  await command('browsingContext.activate', { context: editor });
  await evaluate(editor, "document.getElementById('button-label').value = 'Updated live'; document.getElementById('button-form').requestSubmit(); document.getElementById('save').click()");
  await wait(editor, `document.getElementById('save-state').textContent === 'All changes saved'`);
  await command('browsingContext.activate', { context: tablet });
  await wait(tablet, `document.querySelector('.deck-label')?.textContent === 'Updated live'`);
  console.log('PASS: desktop edits update the tablet without reloading.');
  await command('browsingContext.activate', { context: editor });
  assert.equal(await evaluate(editor, "document.querySelectorAll('.paired-device').length"), 1);
  await evaluate(editor, "document.querySelector('.pairing-details').open = true; document.getElementById('device-name').value = 'Extra tablet'; document.getElementById('device-form').requestSubmit()");
  await wait(editor, `document.querySelectorAll('.paired-device').length === 2`);
  const extraUrl = await evaluate(editor, "Array.from(document.querySelectorAll('.paired-device')).find(item => item.dataset.deviceName === 'Extra tablet').querySelector('[data-preview]').href");
  const extraToken = new URLSearchParams(new URL(extraUrl).hash.slice(1)).get('token');
  const { context: extra } = await command('browsingContext.create', { type: 'tab' });
  // Distinct physical tablets do not share localStorage. Use a separate origin here.
  const isolatedExtraUrl = extraUrl.replace('127.0.0.1', 'localhost');
  await command('browsingContext.navigate', { context: extra, url: isolatedExtraUrl, wait: 'complete' });
  await wait(extra, `document.getElementById('connection').textContent === 'Connected'`);
  await command('browsingContext.activate', { context: editor });
  await evaluate(editor, "window.confirm = () => true; Array.from(document.querySelectorAll('.paired-device')).find(item => item.dataset.deviceName === 'Extra tablet').querySelector('[data-revoke]').click()");
  await wait(editor, `document.querySelectorAll('.paired-device').length === 1`);
  await command('browsingContext.activate', { context: extra });
  await wait(extra, `!document.getElementById('pair-panel').hidden`);
  assert.equal(await evaluate(extra, "document.getElementById('workspace').hidden"), true);
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  server = await createDeckServer({ dataDir: join(scratch, 'data'), commandEnv: audio.env });
  await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
  for (const [credential, expected] of [[adminToken, 200], [deviceToken, 200], [extraToken, 401]]) {
    const response = await fetch(`${base}/api/deck`, { headers: { Authorization: `Bearer ${credential}` } });
    assert.equal(response.status, expected); await response.arrayBuffer();
  }
  await command('browsingContext.navigate', { context: tablet, url: base, wait: 'complete' });
  await wait(tablet, `document.getElementById('connection').textContent === 'Connected'`);
  assert.equal(await evaluate(tablet, "document.querySelector('.deck-label').textContent"), 'Updated live');
  console.log('PASS: named-device add/revoke UI, revoked client lockout, and stable pairing after restart.');
  await mkdir('artifacts', { recursive: true });
  for (const [name, context] of [['editor', editor], ['tablet', tablet]]) {
    const screenshot = await command('browsingContext.captureScreenshot', { context });
    await writeFile(`artifacts/${name}.png`, Buffer.from(screenshot.data, 'base64'));
  }
  await command('browsingContext.navigate', { context: tablet, url: `${base}/deck`, wait: 'complete' });
  assert.equal(await evaluate(tablet, "!!document.getElementById('deck')"), true, 'dedicated deck route exists');
  await wait(tablet, `document.getElementById('connection').textContent === 'Connected'`);
  for (const viewport of [{ width: 800, height: 600 }, { width: 600, height: 800 }, { width: 390, height: 844 }]) {
    await command('browsingContext.setViewport', { context: tablet, viewport });
    assert.equal(await evaluate(tablet, `(() => {
      const visible = selector => Array.from(document.querySelectorAll(selector)).some(el => el.getClientRects().length > 0);
      const grid = document.getElementById('deck').getBoundingClientRect();
      const tabs = document.getElementById('tab-list').getBoundingClientRect();
      const main = document.querySelector('main');
      return !visible('.topbar, footer, .section-heading, .toolbar, .deck-hint, #inspector')
        && tabs.top >= 0 && tabs.bottom <= grid.top && grid.bottom <= innerHeight && grid.right <= innerWidth
        && document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight
        && main.scrollHeight <= main.clientHeight;
    })()`), true, `deck only fits ${viewport.width}x${viewport.height} without scrolling`);
  }
  assert.equal(await evaluate(tablet, "!!document.getElementById('deck-fullscreen')"), true, 'floating fullscreen toggle exists');
  assert.equal(await evaluate(tablet, "document.getElementById('deck-fullscreen').hidden"), false);
  const pointerClick = async (context, selector) => {
    const center = JSON.parse(await evaluate(context, `JSON.stringify((() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return {x: Math.floor(r.x + r.width/2), y: Math.floor(r.y + r.height/2)}; })())`));
    await command('input.performActions', { context, actions: [{ type: 'pointer', id: 'fullscreen-pointer', parameters: { pointerType: 'mouse' }, actions: [{ type: 'pointerMove', ...center, duration: 0 }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] }] });
  };
  // Dispatch the public DOM drop path, as in the existing one-cell drag test.
  // These synthetic events do not constitute trusted native-mouse evidence.
  const dropButton = async (context, sourceSelector, targetSelector) => {
    await evaluate(context, `(() => {
      const source=document.querySelector(${JSON.stringify(sourceSelector)});
      const target=document.querySelector(${JSON.stringify(targetSelector)});
      const transfer=new DataTransfer();
      source.dispatchEvent(new DragEvent('dragstart', {bubbles:true, dataTransfer:transfer}));
      const over=new DragEvent('dragover', {bubbles:true, cancelable:true, dataTransfer:transfer});
      target.dispatchEvent(over);
      if (!over.defaultPrevented) throw new Error('Editor did not accept the dragover.');
      target.dispatchEvent(new DragEvent('drop', {bubbles:true, cancelable:true, dataTransfer:transfer}));
      source.dispatchEvent(new DragEvent('dragend', {bubbles:true, dataTransfer:transfer}));
    })()`);
  };
  const touchGesture = async (context, selector, deltaX, deltaY = 4) => {
    const center = JSON.parse(await evaluate(context, `JSON.stringify((() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return {x: Math.floor(r.x + r.width/2), y: Math.floor(r.y + r.height/2)}; })())`));
    await command('input.performActions', { context, actions: [{ type: 'pointer', id: 'tab-gesture', parameters: { pointerType: 'touch' }, actions: [{ type: 'pointerMove', ...center, duration: 0 }, { type: 'pointerDown', button: 0 }, { type: 'pointerMove', x: center.x + deltaX, y: center.y + deltaY, duration: 180 }, { type: 'pointerUp', button: 0 }] }] });
  };
  const touchTap = async (context, selector) => {
    const center = JSON.parse(await evaluate(context, `JSON.stringify((() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return {x: Math.floor(r.x + r.width/2), y: Math.floor(r.y + r.height/2)}; })())`));
    await command('input.performActions', { context, actions: [{ type: 'pointer', id: 'tab-tap', parameters: { pointerType: 'touch' }, actions: [{ type: 'pointerMove', ...center, duration: 0 }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] }] });
  };
  await command('browsingContext.activate', { context: tablet });
  await pointerClick(tablet, '#deck-fullscreen');
  await wait(tablet, `!!document.fullscreenElement && document.getElementById('deck-fullscreen').getAttribute('aria-label') === 'Exit fullscreen'`);
  assert.equal(await evaluate(tablet, "document.getElementById('deck-fullscreen').getAttribute('aria-pressed')"), 'true');
  await pointerClick(tablet, '#deck-fullscreen');
  await wait(tablet, `!document.fullscreenElement && document.getElementById('deck-fullscreen').getAttribute('aria-label') === 'Enter fullscreen'`);
  await pointerClick(tablet, '#deck-fullscreen');
  await wait(tablet, `!!document.fullscreenElement`);
  await evaluate(tablet, 'document.exitFullscreen()');
  await wait(tablet, `document.getElementById('deck-fullscreen').getAttribute('aria-pressed') === 'false'`);
  await command('browsingContext.navigate', { context: tablet, url: base, wait: 'complete' });
  assert.equal(await evaluate(tablet, "document.getElementById('deck-fullscreen').hidden"), true);
  await pointerClick(tablet, '#fullscreen');
  await wait(tablet, `!!document.fullscreenElement`);
  await pointerClick(tablet, '#fullscreen');
  await wait(tablet, `!document.fullscreenElement`);
  await command('browsingContext.navigate', { context: tablet, url: `${base}/deck`, wait: 'complete' });
  await wait(tablet, `document.getElementById('connection').textContent === 'Connected'`);
  console.log('PASS: floating icon enters/exits fullscreen, tracks external exit, and original fullscreen control still works.');
  await evaluate(tablet, "document.querySelector('.deck-button').click()");
  await wait(tablet, `document.getElementById('notice').textContent === 'Updated live — launched'`);
  assert.equal(await waitForText(marker, 'activated'), 'activated');
  await command('browsingContext.setViewport', { context: tablet, viewport: { width: 800, height: 600 } });
  const deckScreenshot = await command('browsingContext.captureScreenshot', { context: tablet });
  await writeFile('artifacts/deck.png', Buffer.from(deckScreenshot.data, 'base64'));
  console.log('PASS: deck-only view reuses pairing, hides page chrome, fits landscape/portrait/narrow screens, and activates actions.');
  assert.equal(await evaluate(tablet, 'document.documentElement.scrollWidth <= innerWidth'), true);
  assert.equal(svgExternalRequests, 0, 'SVG images cannot load external resources');
  assert.equal(await evaluate(tablet, "window.__svgExecuted === true || !!document.querySelector('.deck-button svg')"), false);
  assert.equal(await evaluate(tablet, `document.querySelector('[data-button-id="legacy-emoji"] .deck-icon').textContent`),'♫');
  assert.equal(await evaluate(tablet, `document.querySelector('[data-button-id="legacy-svg"] img').src`),legacyData);
  console.log('PASS: existing saved custom icons remain passive and compatible; no upload or emoji controls are exposed.');
  await command('browsingContext.activate', { context: editor });
  await evaluate(editor, "document.getElementById('icon-library').open = true");
  await wait(editor, `document.querySelector('[data-icon-id]') !== null`);
  await evaluate(editor, "document.getElementById('icon-search').value = 'terminal'; document.getElementById('icon-search').dispatchEvent(new Event('input')); document.querySelector('[data-icon-id=fa-solid-terminal]').click(); document.getElementById('button-form').requestSubmit(); document.getElementById('save').click()");
  await wait(editor, `document.getElementById('save-state').textContent === 'All changes saved'`);
  await command('browsingContext.reload', { context: editor, wait: 'complete' });
  await wait(editor, `document.querySelector('#icon-preview img')?.naturalWidth > 0`);
  await evaluate(editor, "document.getElementById('icon-library').open = true");
  await wait(editor, `document.querySelector('[data-icon-id]') !== null`);
  await evaluate(editor, "document.getElementById('icon-search').value = 'terminal'; document.getElementById('icon-search').dispatchEvent(new Event('input'))");
  assert.equal(await evaluate(editor, "document.querySelector('[data-icon-id=fa-solid-terminal]').getAttribute('aria-pressed')"), 'true');
  const chosenIcon = await evaluate(editor, "document.querySelector('#icon-preview img').src");
  await command('browsingContext.activate', { context: tablet });
  await wait(tablet, `document.querySelector('.deck-button img')?.src === ${JSON.stringify(chosenIcon)} && document.querySelector('.deck-button img').naturalWidth > 0`);
  assert.equal(await evaluate(tablet, "document.querySelector('.deck-button img').src"), chosenIcon);
  console.log('PASS: built-in icon survives apply/save/reload and appears on the tablet.');
  // All audio writes below target only the isolated fake wpctl, never host hardware.
  await command('browsingContext.activate', { context: editor });
  const beforeToggle = await readSaved();
  await evaluate(editor, `document.querySelector('.deck-cell[data-x="1"][data-y="0"] .empty-cell').click(); document.getElementById('button-label').value = 'Main mic'; document.getElementById('action-type').value = 'toggle'; document.getElementById('action-type').dispatchEvent(new Event('change'))`);
  assert.equal(await evaluate(editor, "document.getElementById('toggle-fields').hidden"),false);
  assert.equal(await evaluate(editor, "document.getElementById('keys-fields').hidden && document.getElementById('command-fields').hidden && !document.getElementById('action-executable').required"),true);
  assert.equal(await evaluate(editor,"document.getElementById('toggle-on-label').value"),'On');
  assert.equal(await evaluate(editor,"document.getElementById('toggle-off-label').value"),'Off');
  await evaluate(editor,"document.getElementById('toggle-microphone-example').click(); document.getElementById('toggle-on-label').value='Live'; document.getElementById('toggle-off-label').value='Quiet'");
  assert.equal(await evaluate(editor,"document.getElementById('toggle-first-title').textContent"),'Turn on command');
  await chooseIcon(editor,'microphone');
  const onMicIcon = await evaluate(editor,"document.querySelector('#icon-preview img').src");
  await evaluate(editor,"document.getElementById('icon-state-off').click()");
  await chooseIcon(editor,'microphone-slash');
  const offMicIcon = JSON.parse(await readFile('public/fontawesome/catalog.json','utf8')).icons.find(icon=>icon.id==='fa-solid-microphone-slash').data;
  await wait(editor,`document.querySelector('#off-icon-preview img')?.src===${JSON.stringify(offMicIcon)}&&document.querySelector('#off-icon-preview img').naturalWidth>0`);
  assert.equal(await evaluate(editor,"document.querySelector('#icon-preview img').src"),onMicIcon,'choosing Off must not replace On');
  assert.notEqual(offMicIcon,onMicIcon);
  await evaluate(editor, "document.getElementById('button-form').requestSubmit(); document.getElementById('save').click()");
  await wait(editor, `document.getElementById('save-state').textContent === 'All changes saved'`);
  const withToggle = await readSaved();
  const mic = withToggle.tabs[0].buttons.find(button=>button.label==='Main mic');
  assert.ok(mic);
  assert.deepEqual(withToggle.actions.find(action=>action.id===mic.actionId),{id:mic.actionId,type:'toggle',...MICROPHONE_EXAMPLE});
  assert.equal(mic.onLabel,'Live');assert.equal(mic.offLabel,'Quiet');
  assert.equal(mic.iconSvg,onMicIcon);assert.equal(mic.offIconSvg,offMicIcon);
  assert.deepEqual(withToggle.tabs[0].buttons.filter(button=>button.id!==mic.id),beforeToggle.tabs[0].buttons);
  assert.deepEqual(withToggle.actions.filter(action=>action.id!==mic.actionId),beforeToggle.actions);
  await command('browsingContext.reload',{context:editor,wait:'complete'});
  await wait(editor, `document.querySelector('[data-button-id="${mic.id}"]') !== null`);
  await evaluate(editor, `document.querySelector('[data-button-id="${mic.id}"]').click()`);
  assert.equal(await evaluate(editor,"document.getElementById('action-type').value"),'toggle');
  assert.equal(await evaluate(editor,"document.getElementById('toggle-state-executable').value"),'sh');
  assert.equal(await evaluate(editor,"document.getElementById('toggle-on-label').value"),'Live');
  await wait(editor,`document.querySelector('#off-icon-preview img')?.src===${JSON.stringify(offMicIcon)}`);
  await evaluate(editor,"document.getElementById('same-toggle-icon').click()");
  assert.equal(await evaluate(editor,"document.querySelector('#off-icon-preview img').src"),onMicIcon,'reset falls back to On in the draft');
  assert.equal((await readSaved()).tabs[0].buttons.find(button=>button.id===mic.id).offIconSvg,offMicIcon,'icon drafts do not change saved configuration');
  await command('browsingContext.reload',{context:editor,wait:'complete'});
  await wait(editor,`document.querySelector('[data-button-id="${mic.id}"]')!==null`);
  await evaluate(editor,`document.querySelector('[data-button-id="${mic.id}"]').click()`);
  await wait(editor,`document.querySelector('#off-icon-preview img')?.src===${JSON.stringify(offMicIcon)}`);
  await command('browsingContext.activate',{context:tablet});
  const micSelector = `[data-button-id="${mic.id}"]`;
  const micNode = `document.querySelector(${JSON.stringify(micSelector)})`;
  await wait(tablet,`${micNode}?.dataset.state === 'off' && !${micNode}.disabled`);
  assert.equal(await evaluate(tablet,`${micNode}.getAttribute('role')`),'switch');
  assert.equal(await evaluate(tablet,`${micNode}.getAttribute('aria-checked')`),'false');
  await wait(tablet,`${micNode}.querySelector('img')?.src===${JSON.stringify(offMicIcon)}&&${micNode}.querySelector('img').naturalWidth>0`);
  await evaluate(tablet,`window.__micNode = ${micNode}`);
  audio.change({delaySet:250});
  await pointerClick(tablet,micSelector);
  await wait(tablet,`${micNode}?.querySelector('.toggle-state').textContent === 'Updating…'`);
  assert.equal(await evaluate(tablet,`${micNode}.disabled && !${micNode}.hasAttribute('aria-checked')`),true);
  await wait(tablet,`${micNode}?.dataset.state === 'on' && !${micNode}.disabled`);
  assert.equal(audio.status().muted,false);
  assert.equal(await evaluate(tablet,`${micNode}.getAttribute('aria-checked')`),'true');
  await wait(tablet,`${micNode}.querySelector('img')?.src===${JSON.stringify(onMicIcon)}&&${micNode}.querySelector('img').naturalWidth>0`);
  await pointerClick(tablet,micSelector);
  await wait(tablet,`${micNode}?.dataset.state === 'off' && !${micNode}.disabled`);
  assert.equal(audio.status().muted,true);
  assert.deepEqual(audio.status().calls.filter(args=>args[0]==='set-mute'),[['set-mute','@DEFAULT_AUDIO_SOURCE@','0'],['set-mute','@DEFAULT_AUDIO_SOURCE@','1']]);
  audio.change({muted:false});
  await wait(tablet,`${micNode}?.dataset.state === 'on'`);
  assert.equal(await evaluate(tablet,`${micNode} === window.__micNode`),true,'state polling preserves the actual switch');
  assert.equal(await evaluate(tablet,`document.activeElement === window.__micNode`),true,'busy activation and state polling preserve keyboard focus');
  audio.change({muted:true});
  await wait(tablet,`${micNode}?.dataset.state === 'off'`);
  await wait(tablet,`${micNode}.querySelector('img')?.src===${JSON.stringify(offMicIcon)}&&${micNode}.querySelector('img').naturalWidth>0`);
  assert.equal((await readSaved()).revision,withToggle.revision,'live state never persists a new config revision');
  console.log('PASS: independent On/Off Font Awesome choices persist, reset remains a draft, and actual state changes switch images.');
  assert.equal(await evaluate(tablet,`${micNode}.querySelector('.toggle-state').textContent`),'Quiet');
  console.log('PASS: generic two-command toggle and custom labels survive save/reload; explicit actions/external changes preserve the focused switch.');
  audio.change({fail:'get-volume'});
  await wait(tablet,`${micNode}?.dataset.state === 'unknown' && ${micNode}.disabled`);
  assert.equal(await evaluate(tablet,`${micNode}.querySelector('.toggle-state').textContent`),'Unavailable');
  assert.equal(await evaluate(tablet,`${micNode}.hasAttribute('aria-checked')`),false);
  const writesBefore = audio.status().calls.filter(args=>args[0]==='set-mute').length;
  await evaluate(tablet,`${micNode}.dispatchEvent(new MouseEvent('click',{bubbles:true}))`);
  assert.equal(audio.status().calls.filter(args=>args[0]==='set-mute').length,writesBefore);
  assert.equal(await evaluate(tablet,"document.querySelector('.deck-button').disabled"),false,'ordinary commands still work without an available microphone');
  audio.change({fail:null});
  await wait(tablet,`${micNode}?.dataset.state === 'off' && !${micNode}.disabled`);
  audio.change({fail:'set-mute'});
  await pointerClick(tablet,micSelector);
  await wait(tablet,"document.getElementById('notice').textContent === 'Toggle command failed.'");
  assert.notEqual(await evaluate(tablet,`${micNode}.getAttribute('aria-checked')`),'true');
  assert.equal(audio.status().muted,true);
  audio.change({fail:null});
  await wait(tablet,`${micNode}?.dataset.state === 'off' && !${micNode}.disabled`);
  console.log('PASS: unavailable probes disable only microphone controls, and failed writes never pretend the mic is on.');
  // Hold an older Off poll, activate successfully, then release that stale response.
  await evaluate(tablet,`(() => {
    const original = window.fetch;
    window.fetch = async (...args) => {
      const response = await original(...args);
      if (typeof args[0] === 'string' && args[0].startsWith('/api/state?tab=')) {
        window.fetch = original;
        await new Promise(resolve => { window.__releaseState = resolve; document.body.dataset.stateHeld = 'true'; });
        const json = response.json.bind(response);
        response.json = async () => { const data = await json(); setTimeout(()=>{document.body.dataset.stateConsumed='true'},0); return data; };
      }
      return response;
    };
  })()`);
  await wait(tablet,"document.body.dataset.stateHeld === 'true'");
  await pointerClick(tablet,micSelector);
  await wait(tablet,`${micNode}?.dataset.state === 'on' && !${micNode}.disabled`);
  await evaluate(tablet,"window.__releaseState()");
  await wait(tablet,"document.body.dataset.stateConsumed === 'true'");
  assert.equal(await evaluate(tablet,`${micNode}.getAttribute('aria-checked')`),'true','late polls cannot overwrite an authoritative activation result');
  await command('browsingContext.activate',{context:editor});
  await evaluate(editor,`document.querySelector('.deck-cell[data-x="2"][data-y="0"] .empty-cell').click();document.getElementById('button-label').value='Desk light';document.getElementById('action-type').value='toggle';document.getElementById('action-type').dispatchEvent(new Event('change'))`);
  await chooseIcon(editor,'lightbulb');
  const lightState=light.command('state'),lightAction=light.command('toggle');
  await evaluate(editor,`document.getElementById('toggle-state-executable').value=${JSON.stringify(lightState.executable)};document.getElementById('toggle-state-args').value=${JSON.stringify(JSON.stringify(lightState.args))};document.getElementById('toggle-first-executable').value=${JSON.stringify(lightAction.executable)};document.getElementById('toggle-first-args').value=${JSON.stringify(JSON.stringify(lightAction.args))};document.getElementById('button-form').requestSubmit();document.getElementById('save').click()`);
  await wait(editor,`document.getElementById('save-state').textContent==='All changes saved'`);
  const lightButton=(await readSaved()).tabs[0].buttons.find(button=>button.label==='Desk light');
  assert.equal((await readSaved()).actions.find(action=>action.id===lightButton.actionId).commands.length,1);
  await command('browsingContext.reload',{context:editor,wait:'complete'});
  await wait(editor,`document.querySelector('[data-button-id="${lightButton.id}"]')!==null`);
  await evaluate(editor,`document.querySelector('[data-button-id="${lightButton.id}"]').click()`);
  assert.equal(await evaluate(editor,"document.getElementById('toggle-first-title').textContent"),'Toggle command');
  assert.equal(await evaluate(editor,"document.getElementById('toggle-off-executable').value"),'');
  await command('browsingContext.activate',{context:tablet});
  const lightSelector=`[data-button-id="${lightButton.id}"]`, lightNode=`document.querySelector(${JSON.stringify(lightSelector)})`;
  await wait(tablet,`${lightNode}?.dataset.state==='off'&&!${lightNode}.disabled`);
  assert.equal(await evaluate(tablet,`${lightNode}.querySelector('.toggle-state').textContent`),'Off');
  await pointerClick(tablet,lightSelector);
  await wait(tablet,`${lightNode}?.dataset.state==='on'&&!${lightNode}.disabled`);
  assert.equal(await evaluate(tablet,`${lightNode}.querySelector('.toggle-state').textContent`),'On');
  assert.equal(await evaluate(tablet,`${micNode}.dataset.state==='on'&&${micNode}.querySelector('.toggle-state').textContent==='Live'`),true,'one toggle must not overwrite another state or labels');
  await pointerClick(tablet,lightSelector);await wait(tablet,`${lightNode}?.dataset.state==='off'&&!${lightNode}.disabled`);
  const legacyRequest=await fetch(base+`/api/activate/${lightButton.id}`,{method:'POST',headers:{Authorization:`Bearer ${deviceToken}`,'Content-Type':'application/json'},body:'{}'});
  assert.equal(legacyRequest.status,200);await legacyRequest.arrayBuffer();
  await wait(tablet,`${lightNode}?.dataset.state==='on'`);
  assert.equal(audio.status().muted,false);assert.deepEqual(light.status().calls.filter(call=>call!=='state'),['toggle','toggle','toggle']);
  console.log('PASS: one-command toggle/default labels and legacy empty-body activation work; unrelated toggle state remains independent.');
  await command('browsingContext.setViewport',{context:tablet,viewport:{width:390,height:844}});
  assert.equal(await evaluate(tablet,`(() => {const button=${micNode}.getBoundingClientRect();const status=${micNode}.querySelector('.toggle-meta').getBoundingClientRect();const text=${micNode}.querySelector('.toggle-state');const singleLine=text.getBoundingClientRect().height<=parseFloat(getComputedStyle(text).lineHeight)*1.2;return singleLine&&status.left>=button.left&&status.right<=button.right&&status.bottom<=button.bottom&&document.documentElement.scrollWidth<=innerWidth;})()`),true,'narrow microphone status stays readable on one line and inside its button');
  const toggleScreenshot=await command('browsingContext.captureScreenshot',{context:tablet});
  await writeFile('artifacts/toggle.png',Buffer.from(toggleScreenshot.data,'base64'));
  console.log('PASS: stale poll protection and narrow-screen microphone switch rendering. Real microphone was not changed.');
  // Tabs stay local to each browser and retain independent layouts/actions through save and reload.
  await command('browsingContext.activate', { context: editor });
  await evaluate(editor, "window.prompt = () => 'Audio'; document.getElementById('add-tab').click()");
  await wait(editor, `Array.from(document.querySelectorAll('#tab-list [role=tab]')).some(tab => tab.textContent === 'Audio' && tab.getAttribute('aria-selected') === 'true')`);
  await evaluate(editor, "document.getElementById('columns').value = '2'; document.getElementById('rows').value = '2'; document.getElementById('resize').click()");
  const swipeMarker = join(scratch, 'swipe-activated.txt');
  const swipeArgs = ['-e', 'require("node:fs").writeFileSync(process.argv[1], "tap")', swipeMarker];
  await evaluate(editor, `(() => {
    document.getElementById('button-label').value = 'Swipe safe';
    const type = document.getElementById('action-type'); type.value = 'command'; type.dispatchEvent(new Event('change'));
    document.getElementById('action-executable').value = ${JSON.stringify(process.execPath)};
    document.getElementById('action-args').value = ${JSON.stringify(JSON.stringify(swipeArgs))};
  })()`);
  await chooseIcon(editor, 'music');
  await evaluate(editor, "document.getElementById('button-form').requestSubmit(); window.prompt = () => 'Audio controls'; document.getElementById('rename-tab').click(); document.getElementById('save').click()");
  await wait(editor, `document.getElementById('save-state').textContent === 'All changes saved'`);
  await command('browsingContext.reload', { context: editor, wait: 'complete' });
  await wait(editor, `Array.from(document.querySelectorAll('#tab-list [role=tab]')).some(tab => tab.textContent === 'Audio controls' && tab.getAttribute('aria-selected') === 'true')`);
  const tabbedSaved = await readSaved();
  const audioTab = tabbedSaved.tabs.find(tab => tab.name === 'Audio controls');
  assert.deepEqual(audioTab.layout, { type: 'grid', columns: 2, rows: 2 });
  assert.deepEqual(audioTab.buttons.map(({ label, x, y }) => ({ label, x, y })), [{ label: 'Swipe safe', x: 0, y: 0 }]);
  assert.equal(tabbedSaved.tabs[0].layout.columns, 4, 'Main keeps its independent grid');
  const mainAction = tabbedSaved.tabs[0].buttons.find(button => button.label === 'Updated live');
  assert.ok(mainAction, 'tab gesture sentinel needs the configured Main command button');
  const mainSelector = '[data-button-id="' + mainAction.id + '"]';
  const audioSelector = '[data-button-id="' + audioTab.buttons[0].id + '"]';
  await command('browsingContext.activate', { context: tablet });
  await command('browsingContext.setViewport', { context: tablet, viewport: { width: 800, height: 600 } });
  await wait(tablet, `Array.from(document.querySelectorAll('#tab-list [role=tab]')).some(tab => tab.textContent === 'Audio controls')`);
  assert.equal(await evaluate(tablet, `document.querySelector('#tab-list [role=tab][aria-selected=true]').textContent`), 'Main', 'desktop tab selection does not force a tablet tab');
  await writeFile(marker, 'main-left-sentinel'); await writeFile(swipeMarker, 'audio-left-sentinel');
  console.log('STAGE: trusted touch left swipe starts on Main button and must select Audio controls without either action.');
  await touchGesture(tablet, mainSelector, -90);
  await wait(tablet, `document.querySelector('#tab-list [role=tab][aria-selected=true]').textContent === 'Audio controls'`);
  assert.equal(await readFile(marker, 'utf8'), 'main-left-sentinel', 'left swipe must not activate its Main button');
  assert.equal(await readFile(swipeMarker, 'utf8'), 'audio-left-sentinel', 'left swipe must not activate the destination tab button');
  await writeFile(marker, 'main-right-sentinel'); await writeFile(swipeMarker, 'audio-right-sentinel');
  console.log('STAGE: trusted touch right swipe starts on Audio button and must select Main without either action.');
  await touchGesture(tablet, audioSelector, 90);
  await wait(tablet, `document.querySelector('#tab-list [role=tab][aria-selected=true]').textContent === 'Main'`);
  assert.equal(await readFile(marker, 'utf8'), 'main-right-sentinel', 'right swipe must not activate the destination Main button');
  assert.equal(await readFile(swipeMarker, 'utf8'), 'audio-right-sentinel', 'right swipe must not activate its Audio button');
  await writeFile(marker, 'main-first-boundary'); await writeFile(swipeMarker, 'audio-first-boundary');
  console.log('STAGE: trusted right swipe at first tab must not wrap or activate Main.');
  await touchGesture(tablet, mainSelector, 90);
  await wait(tablet, `document.querySelector('#tab-list [role=tab][aria-selected=true]').textContent === 'Main'`);
  assert.equal(await readFile(marker, 'utf8'), 'main-first-boundary', 'first-tab boundary swipe must not activate Main');
  assert.equal(await readFile(swipeMarker, 'utf8'), 'audio-first-boundary', 'first-tab boundary swipe must not activate Audio');
  await writeFile(marker, 'main-to-audio'); await writeFile(swipeMarker, 'audio-last-boundary');
  console.log('STAGE: trusted left swipe returns to Audio, then a left boundary swipe must not wrap or activate either button.');
  await touchGesture(tablet, mainSelector, -90);
  await wait(tablet, `document.querySelector('#tab-list [role=tab][aria-selected=true]').textContent === 'Audio controls'`);
  assert.equal(await readFile(marker, 'utf8'), 'main-to-audio', 'return swipe must not activate Main');
  assert.equal(await readFile(swipeMarker, 'utf8'), 'audio-last-boundary', 'return swipe must not activate Audio');
  await touchGesture(tablet, audioSelector, -90);
  await wait(tablet, `document.querySelector('#tab-list [role=tab][aria-selected=true]').textContent === 'Audio controls'`);
  assert.equal(await readFile(marker, 'utf8'), 'main-to-audio', 'last-tab boundary swipe must not activate Main');
  assert.equal(await readFile(swipeMarker, 'utf8'), 'audio-last-boundary', 'last-tab boundary swipe must not activate Audio');
  await writeFile(marker, 'main-vertical-sentinel'); await writeFile(swipeMarker, 'audio-vertical-sentinel');
  console.log('STAGE: vertical touch gesture on Audio button must not change tabs or activate an action.');
  await touchGesture(tablet, audioSelector, 4, 100);
  await wait(tablet, `document.querySelector('#tab-list [role=tab][aria-selected=true]').textContent === 'Audio controls'`);
  assert.equal(await readFile(marker, 'utf8'), 'main-vertical-sentinel', 'vertical gesture must not activate Main');
  assert.equal(await readFile(swipeMarker, 'utf8'), 'audio-vertical-sentinel', 'vertical gesture must not activate Audio');
  await writeFile(swipeMarker, 'audio-touch-tap-sentinel');
  console.log('STAGE: a trusted touch tap after swipe suppression must execute the Audio action.');
  await touchTap(tablet, audioSelector);
  await wait(tablet, `document.getElementById('notice').textContent === 'Swipe safe — launched'`);
  assert.equal(await waitForText(swipeMarker, 'tap'), 'tap', 'the next intentional touch tap works after swipe suppression');
  await command('browsingContext.activate', { context: editor });
  await evaluate(editor, `Array.from(document.querySelectorAll('#tab-list [role=tab]')).find(tab => tab.textContent === 'Audio controls').click(); window.confirm = () => false; document.getElementById('delete-tab').click()`);
  assert.equal(await evaluate(editor, `Array.from(document.querySelectorAll('#tab-list [role=tab]')).some(tab => tab.textContent === 'Audio controls')`), true, 'cancelled populated-tab deletion leaves the draft intact');
  await evaluate(editor, "window.confirm = () => true; document.getElementById('delete-tab').click()" );
  await wait(editor, `document.querySelectorAll('#tab-list [role=tab]').length === 1`);
  assert.equal(await evaluate(editor, `document.getElementById('delete-tab').disabled`), true, 'the final tab cannot be deleted');
  await evaluate(editor, `document.getElementById('save').click()`);
  await wait(editor, `document.getElementById('save-state').textContent === 'All changes saved'`);
  assert.equal((await readSaved()).tabs.length, 1, 'confirmed deletion persists only after Save deck');
  console.log('PASS: independent named grids persist, remain local per browser, and swipe safely changes tabs without activation.');
  // A fake desktop application remains open while the dashboard launches another command.
  const calculator = await gatedApp({ after: cleanup => launchCleanups.push(cleanup) });
  const launchConfigResponse = await fetch(base+'/api/config',{headers:{Authorization:`Bearer ${adminToken}`}});
  assert.equal(launchConfigResponse.status,200); const launchDeck = await launchConfigResponse.json();
  const main = launchDeck.tabs[0];
  let slot;
  for(let y=0;y<main.layout.rows&&!slot;y++)for(let x=0;x<main.layout.columns;x++)if(!main.buttons.some(button=>button.x===x&&button.y===y)){slot={x,y};break;}
  assert.ok(slot,'fake application needs an empty fixture cell');
  launchDeck.actions.push({id:'calculator-action',type:'command',...calculator.command});
  main.buttons.push({id:'calculator-button',actionId:'calculator-action',label:'Fake calculator',icon:'▶',color:'#59e1c5',...slot});
  const launchSave=await fetch(base+'/api/config',{method:'PUT',headers:{Authorization:`Bearer ${adminToken}`,'Content-Type':'application/json'},body:JSON.stringify(launchDeck)});
  assert.equal(launchSave.status,200);await launchSave.arrayBuffer();
  const calculatorSelector='[data-button-id="calculator-button"]';
  await command('browsingContext.activate',{context:tablet});
  await wait(tablet,`document.querySelector('${calculatorSelector}')!==null`);
  await pointerClick(tablet,calculatorSelector);
  await wait(tablet,`document.getElementById('notice').textContent==='Fake calculator — launched'&&!document.querySelector('${calculatorSelector}').disabled`);
  await calculator.started();
  await writeFile(marker,'after-calculator-sentinel');
  await pointerClick(tablet,mainSelector);
  await wait(tablet,`document.getElementById('notice').textContent==='Updated live — launched'`);
  assert.equal(await waitForText(marker,'activated'),'activated');
  await calculator.pingAfter(0);
  console.log('PASS: fake calculator stays open while another dashboard command runs; no real application was launched.');
  // Refresh the editor after the fake calculator's out-of-band API save.
  // The editor deliberately does not overwrite its local snapshot during polling.
  console.log('STAGE: refresh the span editor after the external fixture save.');
  await command('browsingContext.activate', { context: editor });
  await evaluate(editor, "document.getElementById('reload').click()");
  await wait(editor, "document.querySelector('[data-button-id=\"calculator-button\"]') !== null && document.getElementById('save-state').textContent === 'All changes saved'");
  // Multi-cell buttons use the normal editor Apply/Save path and only fake Node commands.
  console.log('STAGE: create and save a multi-cell button through the editor.');
  await evaluate(editor, "document.getElementById('columns').value='8'; document.getElementById('rows').value='8'; document.getElementById('resize').click()");
  await evaluate(editor, `document.querySelector('.deck-cell[data-x="4"][data-y="4"] .empty-cell').click()`);
  await chooseIcon(editor, 'expand');
  const spanMarker = join(scratch, 'span-activated.txt');
  const spanArgs = ['-e', 'require(\"node:fs\").writeFileSync(process.argv[1], \"span\")', spanMarker];
  await evaluate(editor, `(() => { document.getElementById('button-label').value='Wide control'; document.getElementById('button-col-span').value='2'; document.getElementById('button-row-span').value='2'; document.getElementById('action-type').value='command'; document.getElementById('action-type').dispatchEvent(new Event('change')); document.getElementById('action-executable').value=${JSON.stringify(process.execPath)}; document.getElementById('action-args').value=${JSON.stringify(JSON.stringify(spanArgs))}; document.getElementById('button-form').requestSubmit(); })()`);
  const spanEditorGeometry = JSON.parse(await evaluate(editor, `JSON.stringify((() => { const cell=document.querySelector('[data-button-id]'); const wide=Array.from(document.querySelectorAll('[data-button-id]')).find(node=>node.querySelector('.deck-label')?.textContent==='Wide control'); const grid=document.getElementById('deck'); const unit=Array.from(document.querySelectorAll('.deck-cell')).find(node=>node.dataset.x==='0'&&node.dataset.y==='0').getBoundingClientRect(); const rect=wide.getBoundingClientRect(); const gap=parseFloat(getComputedStyle(grid).gap); return { width:rect.width, height:rect.height, expectedWidth:unit.width*2+gap, expectedHeight:unit.height*2+gap, coveredNodes:document.querySelectorAll('.deck-cell[data-x="5"][data-y="4"], .deck-cell[data-x="4"][data-y="5"], .deck-cell[data-x="5"][data-y="5"]').length }; })())`));
  assert.equal(Math.abs(spanEditorGeometry.width - spanEditorGeometry.expectedWidth) < 2 && Math.abs(spanEditorGeometry.height - spanEditorGeometry.expectedHeight) < 2, true, 'editor renders a wide/tall rectangle using one-cell units and the grid gap');
  assert.equal(spanEditorGeometry.coveredNodes, 0, 'covered cells render neither ghost buttons nor add targets');
  await command('browsingContext.setViewport', { context: editor, viewport: { width: 1920, height: 1200 } });
  const editorWideSelector = await evaluate(editor, `('[data-button-id="' + Array.from(document.querySelectorAll('[data-button-id]')).find(node=>node.querySelector('.deck-label')?.textContent==='Wide control').dataset.buttonId + '"]')`);
  const editorPosition = selector => evaluate(editor, `JSON.stringify((() => { const cell=document.querySelector(${JSON.stringify(selector)}).closest('.deck-cell'); return [Number(cell.dataset.x),Number(cell.dataset.y),Number(document.getElementById('button-column').value)-1,Number(document.getElementById('button-row').value)-1]; })())`).then(JSON.parse);
  console.log('STAGE: DOM drop events place a multi-cell button against the right and bottom edges.');
  await dropButton(editor, editorWideSelector, '.deck-cell[data-x="7"][data-y="4"]');
  assert.deepEqual(await editorPosition(editorWideSelector), [6,4,6,4], 'right-edge drop aligns the whole rectangle and inspector to the last two columns');
  await dropButton(editor, editorWideSelector, '.deck-cell[data-x="7"][data-y="7"]');
  assert.deepEqual(await editorPosition(editorWideSelector), [6,6,6,6], 'bottom-right drop keeps the complete footprint inside the grid');
  await dropButton(editor, mainSelector, '.deck-cell[data-x="7"][data-y="0"]');
  assert.deepEqual(await editorPosition(mainSelector), [7,0,7,0], 'ordinary one-cell dragging still uses the exact target cell');
  await evaluate(editor, "document.getElementById('save').click()");
  await wait(editor, "document.getElementById('save-state').textContent === 'All changes saved'");
  await command('browsingContext.reload', { context: editor, wait: 'complete' });
  await wait(editor, "Array.from(document.querySelectorAll('.deck-label')).some(label=>label.textContent==='Wide control')");
  console.log('STAGE: verify saved spans and reject an overlapping edit.');
  const spanSaved = await readSaved();
  const wideButton = spanSaved.tabs[0].buttons.find(button => button.label === 'Wide control');
  assert.deepEqual({ colSpan: wideButton.colSpan, rowSpan: wideButton.rowSpan }, { colSpan: 2, rowSpan: 2 }, 'span persists through reload');
  assert.deepEqual([wideButton.x,wideButton.y], [6,6], 'edge placement persists through save and reload');
  await evaluate(editor, `document.querySelector('.deck-cell[data-x="4"][data-y="4"] .empty-cell').click()`);
  await chooseIcon(editor, 'square');
  await evaluate(editor, `(() => { document.getElementById('button-label').value='Overlap probe'; document.getElementById('action-executable').value='printf'; document.getElementById('action-args').value='[]'; document.getElementById('button-form').requestSubmit(); document.getElementById('button-column').value='8'; document.getElementById('button-row').value='8'; document.getElementById('button-form').requestSubmit(); })()`);
  assert.match(await evaluate(editor, "document.getElementById('notice').textContent"), /overlap/i, 'overlap rejection leaves the applied draft unchanged');
  assert.equal(await evaluate(editor, "document.querySelector('[data-button-id]').dataset.buttonId !== ''"), true);
  await command('browsingContext.activate', { context: tablet });
  await command('browsingContext.navigate', { context: tablet, url: `${base}/deck`, wait: 'complete' });
  await wait(tablet, `document.querySelector('[data-button-id="${wideButton.id}"]') !== null`);
  await command('browsingContext.setViewport', { context: tablet, viewport: { width: 800, height: 600 } });
  console.log('STAGE: verify multi-cell tablet geometry and activation.');
  const wideSelector = `[data-button-id="${wideButton.id}"]`;
  assert.equal(await evaluate(tablet, `(() => {
    const rect=document.querySelector(${JSON.stringify(wideSelector)}).getBoundingClientRect();
    const grid=document.getElementById('deck').getBoundingClientRect();
    // Firefox's eight fractional tracks can accumulate subpixel rounding at the last edge.
    const rounding=0.1;
    return rect.width>0 && rect.height>0 && rect.left>=grid.left-rounding && rect.top>=grid.top-rounding
      && rect.right<=grid.right+rounding && rect.bottom<=grid.bottom+rounding
      && document.documentElement.scrollHeight<=innerHeight && document.documentElement.scrollWidth<=innerWidth;
  })()`), true, 'tablet viewport contains the spanned control within subpixel rounding and never scrolls');
  await pointerClick(tablet, wideSelector);
  await wait(tablet, "document.getElementById('notice').textContent === 'Wide control — launched'");
  assert.equal(await waitForText(spanMarker, 'span'), 'span', 'one spanned button remains exactly one activation target');
  console.log('PASS: editor Add/Apply/Save, geometry, overlap rejection, reload persistence, and tablet activation cover multi-cell buttons.');
  // Command content uses an isolated file-backed fake Node source; it never reads host configuration.
  console.log('STAGE: configure command content with a fake file source.');
  const contentSource = join(scratch, 'content-source.txt');
  const contentReadArgs = ['-e', 'process.stdout.write(require("node:fs").readFileSync(process.argv[1], "utf8"))', contentSource];
  const contentNode = `document.querySelector(${JSON.stringify(mainSelector)})`;
  await writeFile(contentSource, '<img src=x onerror=alert(1)>');
  await command('browsingContext.activate', { context: editor });
  await evaluate(editor, `document.querySelector(${JSON.stringify(mainSelector)}).click(); document.getElementById('content-tab').click()`);
  assert.equal(await evaluate(editor, "document.getElementById('content-source').value"), 'static', 'existing slots default to static content');
  const actionBeforeContent = (await readSaved()).actions.find(action => action.id === mainAction.actionId);
  assert.equal(await evaluate(editor, "document.getElementById('content-refresh').value"), '5', 'the content editor defaults to a five-second refresh');
  await evaluate(editor, `(() => {
    const source=document.getElementById('content-source'); source.value='command'; source.dispatchEvent(new Event('change'));
    document.getElementById('content-executable').value=${JSON.stringify(process.execPath)};
    document.getElementById('content-args').value=${JSON.stringify(JSON.stringify(contentReadArgs))};
    document.getElementById('content-refresh').value='1';
    document.getElementById('content-icon-layout').value='beside';
    document.getElementById('content-show-icon').checked=true;
    document.getElementById('content-show-icon').dispatchEvent(new Event('change'));
  })()`);
  await chooseIcon(editor, 'terminal');
  await evaluate(editor, "document.getElementById('button-form').requestSubmit(); document.getElementById('save').click()");
  await wait(editor, "document.getElementById('save-state').textContent === 'All changes saved'");
  const contentSaved = await readSaved();
  const contentButton = contentSaved.tabs[0].buttons.find(button => button.id === mainAction.id);
  assert.deepEqual(contentSaved.actions.find(action => action.id === mainAction.actionId), actionBeforeContent, 'content edits preserve the click action');
  assert.deepEqual(contentButton.content, { type:'command', executable:process.execPath, args:contentReadArgs, refreshSeconds:1, iconPosition:'beside' }, 'private command metadata saves without default optional fields');
  await command('browsingContext.reload', { context: editor, wait: 'complete' });
  await wait(editor, `document.querySelector(${JSON.stringify(mainSelector)})?.classList.contains('has-command-content')`);
  const contentEditorScreenshot = await command('browsingContext.captureScreenshot', { context: editor });
  await writeFile('artifacts/content-editor.png', Buffer.from(contentEditorScreenshot.data, 'base64'));
  console.log('STAGE: verify plain output and optional icon on the tablet.');
  await command('browsingContext.activate', { context: tablet });
  await command('browsingContext.navigate', { context: tablet, url: `${base}/deck`, wait: 'complete' });
  await wait(tablet, `${contentNode}?.querySelector('.slot-content')?.textContent === '<img src=x onerror=alert(1)>'`);
  assert.equal(await evaluate(tablet, `${contentNode}.dataset.contentLayout === 'beside' && !!${contentNode}.querySelector('.content-primary .deck-icon img')`), true, 'command output initially shows plain text with its optional icon');
  assert.equal(await evaluate(tablet, `${contentNode}.querySelector('.slot-content img') === null`), true, 'command output is never interpreted as markup');
  assert.match(await evaluate(tablet, `${contentNode}.getAttribute('aria-label')`), /<img src=x onerror=alert\(1\)>/, 'plain readout is included in the accessible name');
  const contentTabletScreenshot = await command('browsingContext.captureScreenshot', { context: tablet });
  await writeFile('artifacts/content-tablet.png', Buffer.from(contentTabletScreenshot.data, 'base64'));
  const contentMetrics = context => evaluate(context, `JSON.stringify((() => { const slot=${contentNode}; const output=slot.querySelector('.slot-content'); const icon=slot.querySelector('.content-primary .deck-icon'); const label=slot.querySelector('.deck-label'); const grid=document.getElementById('deck').getBoundingClientRect(); return { output:Number.parseFloat(getComputedStyle(output).fontSize), icon:Number.parseFloat(getComputedStyle(icon).fontSize), label:Number.parseFloat(getComputedStyle(label).fontSize), grid:[grid.width,grid.height] }; })())`).then(JSON.parse);
  const contentTabletDefault = await contentMetrics(tablet);
  console.log('STAGE: cycle the three output font presets without changing content source or click action.');
  await command('browsingContext.activate', { context: editor });
  await evaluate(editor, `document.querySelector(${JSON.stringify(mainSelector)}).click(); document.getElementById('content-tab').click()`);
  assert.equal(await evaluate(editor, "JSON.stringify(Array.from(document.getElementById('content-font-size').options, option => [option.value, option.text]))"), JSON.stringify([['default','Default'],['large','Large'],['extra-large','Extra large']]), 'font picker has exactly the approved ordered presets');
  assert.equal(await evaluate(editor, "document.getElementById('content-font-size').value"), 'default', 'legacy content keeps its absent default field');
  const contentEditorDefault = await contentMetrics(editor);
  await evaluate(editor, "document.getElementById('content-font-size').value='large'; document.getElementById('button-form').requestSubmit(); document.getElementById('save').click()");
  await wait(editor, "document.getElementById('save-state').textContent === 'All changes saved'");
  await command('browsingContext.reload', { context: editor, wait: 'complete' });
  await wait(editor, `document.getElementById('content-font-size').value === 'large' && ${contentNode}?.dataset.fontPreset === 'large'`);
  const contentEditorLarge = await contentMetrics(editor);
  assert.equal(contentEditorLarge.output > contentEditorDefault.output, true, 'Large output is strictly bigger in the editor');
  assert.deepEqual({ icon:contentEditorLarge.icon, label:contentEditorLarge.label, grid:contentEditorLarge.grid }, { icon:contentEditorDefault.icon, label:contentEditorDefault.label, grid:contentEditorDefault.grid }, 'Large changes only output font size in the editor');
  const largeSaved = await readSaved();
  assert.deepEqual(largeSaved.tabs[0].buttons.find(button => button.id === mainAction.id).content, { ...contentSaved.tabs[0].buttons.find(button => button.id === mainAction.id).content, fontSize:'large' }, 'Large preserves the saved command source and adds only its font field');
  assert.deepEqual(largeSaved.actions.find(action => action.id === mainAction.actionId), actionBeforeContent, 'font changes preserve the click action');
  await command('browsingContext.activate', { context: tablet });
  await wait(tablet, `${contentNode}?.dataset.fontPreset === 'large'`);
  const contentTabletLarge = await contentMetrics(tablet);
  assert.equal(contentTabletLarge.output > contentTabletDefault.output, true, 'Large output is strictly bigger on the tablet');
  assert.deepEqual({ icon:contentTabletLarge.icon, label:contentTabletLarge.label, grid:contentTabletLarge.grid }, { icon:contentTabletDefault.icon, label:contentTabletDefault.label, grid:contentTabletDefault.grid }, 'Large changes only output font size on the tablet');
  await command('browsingContext.activate', { context: editor });
  await evaluate(editor, `document.querySelector(${JSON.stringify(mainSelector)}).click(); document.getElementById('content-tab').click(); document.getElementById('content-font-size').value='extra-large'; document.getElementById('button-form').requestSubmit(); document.getElementById('save').click()`);
  await wait(editor, "document.getElementById('save-state').textContent === 'All changes saved'");
  await command('browsingContext.reload', { context: editor, wait: 'complete' });
  await wait(editor, `document.getElementById('content-font-size').value === 'extra-large' && ${contentNode}?.dataset.fontPreset === 'extra-large'`);
  const contentEditorExtraLarge = await contentMetrics(editor);
  assert.equal(contentEditorExtraLarge.output > contentEditorLarge.output, true, 'Extra large output is strictly bigger than Large in the editor');
  assert.deepEqual({ icon:contentEditorExtraLarge.icon, label:contentEditorExtraLarge.label, grid:contentEditorExtraLarge.grid }, { icon:contentEditorLarge.icon, label:contentEditorLarge.label, grid:contentEditorLarge.grid }, 'Extra large preserves editor icon, label, and grid');
  const extraLargeSaved = await readSaved();
  assert.deepEqual(extraLargeSaved.tabs[0].buttons.find(button => button.id === mainAction.id).content, { ...contentSaved.tabs[0].buttons.find(button => button.id === mainAction.id).content, fontSize:'extra-large' }, 'Extra large survives save and editor reload');
  assert.deepEqual(extraLargeSaved.actions.find(action => action.id === mainAction.actionId), actionBeforeContent, 'Extra large still preserves the click action');
  await command('browsingContext.activate', { context: tablet });
  await wait(tablet, `${contentNode}?.dataset.fontPreset === 'extra-large'`);
  const contentTabletExtraLarge = await contentMetrics(tablet);
  assert.equal(contentTabletExtraLarge.output > contentTabletLarge.output, true, 'Extra large output is strictly bigger than Large on the tablet');
  assert.deepEqual({ icon:contentTabletExtraLarge.icon, label:contentTabletExtraLarge.label, grid:contentTabletExtraLarge.grid }, { icon:contentTabletLarge.icon, label:contentTabletLarge.label, grid:contentTabletLarge.grid }, 'Extra large preserves tablet icon, label, and grid');
  console.log('PASS: three output font presets persist and scale only command output without growing either grid.');
  console.log('STAGE: switch the command slot to text-only and retain metadata.');
  await command('browsingContext.activate', { context: editor });
  await evaluate(editor, `document.querySelector(${JSON.stringify(mainSelector)}).click(); document.getElementById('content-tab').click(); document.getElementById('content-show-icon').checked=false; document.getElementById('content-show-icon').dispatchEvent(new Event('change')); document.getElementById('button-form').requestSubmit(); document.getElementById('save').click()`);
  await wait(editor, "document.getElementById('save-state').textContent === 'All changes saved'");
  assert.deepEqual((await readSaved()).tabs[0].buttons.find(button => button.id === mainAction.id).content, { type:'command', executable:process.execPath, args:contentReadArgs, refreshSeconds:1, showIcon:false, iconPosition:'beside', fontSize:'extra-large' }, 'text-only content retains its explicit optional presentation metadata');
  await command('browsingContext.reload', { context: editor, wait: 'complete' });
  await wait(editor, `document.querySelector(${JSON.stringify(mainSelector)})?.dataset.contentLayout === 'text-only'`);
  await command('browsingContext.activate', { context: tablet });
  await wait(tablet, `${contentNode}?.dataset.contentLayout === 'text-only' && ${contentNode}.querySelector('.content-primary .deck-icon').hidden`);
  console.log('STAGE: update fake output without losing editor focus.');
  await command('browsingContext.activate', { context: editor });
  await evaluate(editor, `document.querySelector(${JSON.stringify(mainSelector)}).click(); document.getElementById('content-tab').click(); document.getElementById('content-executable').focus()`);
  await writeFile(contentSource, 'fresh output');
  await wait(editor, `${contentNode}?.querySelector('.slot-content')?.textContent === 'fresh output'`);
  assert.equal(await evaluate(editor, "document.activeElement.id === 'content-executable'"), true, 'content polling updates text nodes without losing input focus');
  await evaluate(editor, `window.__contentQueries=[]; const originalFetch=window.fetch; window.fetch=async (...args)=>{ const url=typeof args[0]==='string'?args[0]:args[0]?.url; if(url?.startsWith('/api/content?')) window.__contentQueries.push(url); return originalFetch(...args); }`);
  await wait(editor, "window.__contentQueries.length > 0");
  assert.equal(await evaluate(editor, `window.__contentQueries.every(url => new URL(url, location.href).searchParams.get('tab') === ${JSON.stringify(contentSaved.tabs[0].id)})`), true, 'content reads are scoped to the active tab');
  console.log('STAGE: prove empty output leaves the independent action available.');
  await command('browsingContext.activate', { context: tablet });
  await writeFile(contentSource, '');
  await wait(tablet, `${contentNode}?.querySelector('.slot-content')?.textContent === 'No output'`);
  await pointerClick(tablet, mainSelector);
  await wait(tablet, "document.getElementById('notice').textContent === 'Updated live — launched'");
  assert.equal(await waitForText(marker, 'activated'), 'activated', 'empty content does not disable its independent action');
  console.log('STAGE: prove failed output leaves the independent action available.');
  await command('browsingContext.activate', { context: editor });
  await evaluate(editor, `document.getElementById('content-executable').value=${JSON.stringify(process.execPath)};document.getElementById('content-args').value='["-e","process.exit(1)"]';document.getElementById('button-form').requestSubmit();document.getElementById('save').click()`);
  await wait(editor, "document.getElementById('save-state').textContent === 'All changes saved'");
  await command('browsingContext.activate', { context: tablet });
  await wait(tablet, `${contentNode}?.dataset.contentState === 'error'`);
  await pointerClick(tablet, mainSelector);
  await wait(tablet, "document.getElementById('notice').textContent === 'Updated live — launched'");
  assert.equal(await waitForText(marker, 'activated'), 'activated', 'failed content does not disable its independent action');
  console.log('STAGE: prove slow or failed optional content reads do not disconnect or stall the deck.');
  // Restore a successful fake source, then use a counter action so the probe can
  // prove that an unrelated click still reaches the healthy core API.
  await command('browsingContext.activate', { context: editor });
  await evaluate(editor, `document.getElementById('content-executable').value=${JSON.stringify(process.execPath)};document.getElementById('content-args').value=${JSON.stringify(JSON.stringify(contentReadArgs))};document.getElementById('button-form').requestSubmit();document.getElementById('save').click()`);
  await wait(editor, "document.getElementById('save-state').textContent === 'All changes saved'");
  const contentProbeCounter = join(scratch, 'content-probe-actions.txt');
  const contentProbeConfig = await readSaved();
  const contentProbeAction = contentProbeConfig.actions.find(action => action.id === mainAction.actionId);
  contentProbeAction.executable = process.execPath;
  contentProbeAction.args = ['-e', "const fs=require('node:fs');const file=process.argv[1];let count=0;try{count=Number(fs.readFileSync(file,'utf8'))||0}catch{}fs.writeFileSync(file,String(count+1))", contentProbeCounter];
  const contentProbeSave = await fetch(base + '/api/config', { method: 'PUT', headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify(contentProbeConfig) });
  assert.equal(contentProbeSave.status, 200); await contentProbeSave.arrayBuffer();
  await command('browsingContext.activate', { context: tablet });
  console.log('STAGE: restore the fake content file before the slow/failure optional-content probe.');
  await writeFile(contentSource, 'fresh output');
  await command('browsingContext.reload', { context: tablet, wait: 'complete' });
  await wait(tablet, `${contentNode}?.querySelector('.slot-content')?.textContent === 'fresh output'`);
  // This adapter deliberately honors AbortSignal: the old five-second generic
  // deadline would abort the 5500ms optional read and record an offline flip.
  await evaluate(tablet, `(() => {
    const originalFetch = window.fetch;
    const connection = document.getElementById('connection');
    const probe = { originalFetch, mode: 'delay', contentRequests: 0, completed: 0, failures: 0, coreRequests: 0, aborts: 0, offline: false };
    const observer = new MutationObserver(() => { if (connection.textContent === 'Disconnected') probe.offline = true; });
    observer.observe(connection, { childList: true, subtree: true, characterData: true });
    probe.observer = observer;
    window.__contentProbe = probe;
    window.fetch = (input, init = {}) => {
      const url = typeof input === 'string' ? input : input?.url;
      if (!url?.startsWith('/api/content?')) {
        if (url?.endsWith('/api/deck')) probe.coreRequests++;
        return originalFetch(input, init);
      }
      probe.contentRequests++;
      if (probe.mode === 'fail') { probe.failures++; return Promise.reject(new TypeError('content probe network failure')); }
      return new Promise((resolve, reject) => {
        const signal = init.signal;
        let settled = false;
        const finish = async () => {
          if (settled) return;
          settled = true; signal?.removeEventListener('abort', abort);
          try { const response = await originalFetch(input, init); probe.completed++; resolve(response); } catch (error) { reject(error); }
        };
        const timer = setTimeout(finish, 5500);
        const abort = () => {
          if (settled) return;
          settled = true; clearTimeout(timer); probe.aborts++; reject(new DOMException('Aborted', 'AbortError'));
        };
        signal?.addEventListener('abort', abort, { once: true });
      });
    };
  })()`);
  await wait(tablet, 'window.__contentProbe.contentRequests > 0');
  const coreBeforeDelayedContent = Number(await evaluate(tablet, 'window.__contentProbe.coreRequests'));
  await wait(tablet, `window.__contentProbe.completed === 1 && window.__contentProbe.coreRequests > ${coreBeforeDelayedContent}`);
  const delayedContentProbe = JSON.parse(await evaluate(tablet, 'JSON.stringify(window.__contentProbe)'));
  assert.equal(delayedContentProbe.aborts, 0, 'a read beyond five seconds uses the content-specific deadline');
  assert.equal(delayedContentProbe.offline, false, 'a slow optional read never flips the deck offline');
  assert.ok(delayedContentProbe.coreRequests > coreBeforeDelayedContent, 'core deck polling continues while content is slow');
  console.log('STAGE: fail only the optional content request while core polling remains healthy.');
  await evaluate(tablet, "window.__contentProbe.mode='fail'");
  await wait(tablet, 'window.__contentProbe.failures > 0');
  const coreBeforeFailedContent = Number(await evaluate(tablet, 'window.__contentProbe.coreRequests'));
  await wait(tablet, `window.__contentProbe.coreRequests > ${coreBeforeFailedContent}`);
  assert.equal(await evaluate(tablet, 'window.__contentProbe.offline'), false, 'a failed optional read never flips the deck offline');
  await pointerClick(tablet, mainSelector);
  await wait(tablet, "document.getElementById('notice').textContent === 'Updated live — launched'");
  assert.equal(await waitForText(contentProbeCounter, '1'), '1', 'a healthy fake action remains usable after optional content failures');
  await evaluate(tablet, 'window.fetch=window.__contentProbe.originalFetch;window.__contentProbe.observer.disconnect();delete window.__contentProbe');
  console.log('PASS: command content remains plain, polls only the active tab, preserves form focus, and never blocks an action.');
  // Separate all-capability and font-only legacy hosts; never synthesize a header.
  await command('script.addPreloadScript', { functionDeclaration: `() => {
    const mode = new URL(location.href).searchParams.get('legacy');
    const originalFetch = window.fetch;
    window.fetch = async (...args) => {
      const response = await originalFetch(...args);
      const url = typeof args[0] === 'string' ? args[0] : args[0]?.url;
      if (!url?.endsWith('/api/config')) return response;
      const existing = response.headers.get('X-Tablet-Deck-Capabilities');
      if (!existing) return response;
      const headers = new Headers(response.headers);
      if (mode === 'none') headers.delete('X-Tablet-Deck-Capabilities');
      if (mode === 'font') headers.set('X-Tablet-Deck-Capabilities', existing.split(',').map(value => value.trim()).filter(value => value !== 'slot-content-font-size').join(','));
      return new Response(await response.blob(), { status: response.status, statusText: response.statusText, headers });
    };
  }` });
  const beforeNoCapability = await readSaved();
  const { context: legacyNone } = await command('browsingContext.create', { type: 'tab' });
  await command('browsingContext.navigate', { context: legacyNone, url: `${base}/editor?legacy=none#token=${adminToken}`, wait: 'complete' });
  await wait(legacyNone, "document.getElementById('connection').textContent === 'Connected'");
  assert.equal(await evaluate(legacyNone, "document.getElementById('button-col-span').disabled && !document.getElementById('button-span-help').hidden && document.getElementById('content-source').disabled && !document.getElementById('content-capability-help').hidden"), true, 'missing capability header disables span and command-content editing');
  await evaluate(legacyNone, "document.getElementById('button-col-span').disabled=false; document.getElementById('button-col-span').value='2'; document.getElementById('button-form').requestSubmit()");
  assert.match(await evaluate(legacyNone, "document.getElementById('notice').textContent"), /older host needs an update or restart/i);
  assert.deepEqual(await readSaved(), beforeNoCapability, 'missing-all-capability fallback cannot mutate saved configuration');

  const { context: legacyFont } = await command('browsingContext.create', { type: 'tab' });
  const beforeFontCapability = await readSaved();
  await command('browsingContext.navigate', { context: legacyFont, url: `${base}/editor?legacy=font#token=${adminToken}`, wait: 'complete' });
  await wait(legacyFont, "document.getElementById('connection').textContent === 'Connected'");
  await wait(legacyFont, `document.querySelector(${JSON.stringify(mainSelector)}) !== null`);
  await evaluate(legacyFont, `document.querySelector(${JSON.stringify(mainSelector)}).click(); document.getElementById('content-tab').click()`);
  assert.equal(await evaluate(legacyFont, "!document.getElementById('button-col-span').disabled && !document.getElementById('content-source').disabled && document.getElementById('content-font-size').disabled && !document.getElementById('content-font-size-help').hidden"), true, 'font-only capability fallback keeps ordinary span/content editing available');
  await evaluate(legacyFont, "document.getElementById('button-form').requestSubmit()");
  assert.match(await evaluate(legacyFont, "document.getElementById('notice').textContent"), /preserve command output font size/i);
  assert.deepEqual(await readSaved(), beforeFontCapability, 'font-only capability fallback cannot erase an explicit saved font field');
  const fontlessLegacy = structuredClone(beforeFontCapability);
  delete fontlessLegacy.tabs[0].buttons.find(button => button.id === mainAction.id).content.fontSize;
  const fontlessSave = await fetch(base + '/api/config', { method:'PUT', headers:{Authorization:`Bearer ${adminToken}`,'Content-Type':'application/json'}, body:JSON.stringify(fontlessLegacy) });
  assert.equal(fontlessSave.status, 200); await fontlessSave.arrayBuffer();
  await command('browsingContext.reload', { context: legacyFont, wait:'complete' });
  await wait(legacyFont, `document.querySelector(${JSON.stringify(mainSelector)}) !== null`);
  await evaluate(legacyFont, `document.querySelector(${JSON.stringify(mainSelector)}).click(); document.getElementById('content-tab').click()`);
  await wait(legacyFont, `document.getElementById('content-font-size').value === 'default' && document.getElementById('content-font-size').disabled`);
  await evaluate(legacyFont, "document.getElementById('content-refresh').value='2'; document.getElementById('button-form').requestSubmit(); document.getElementById('save').click()");
  await wait(legacyFont, "document.getElementById('save-state').textContent === 'All changes saved'");
  assert.equal(Object.hasOwn((await readSaved()).tabs[0].buttons.find(button => button.id === mainAction.id).content, 'fontSize'), false, 'ordinary default-sized content edits remain font-field free on a font-only old host');
  assert.deepEqual(errors, []);
  console.log('PASS: narrow viewport has no page overflow; no browser console errors.');
  await command('session.end');
} catch (error) {
  console.error('FAIL:', error.message); process.exitCode = 1;
} finally {
  clearTimeout(globalTimeout);
  if (socket) socket.close();
  // The profile is isolated; no existing browser or user profile is touched.
  const exited = browser.exitCode !== null || browser.signalCode !== null;
  if (!exited) {
    const stopped = new Promise(resolve => browser.once('exit', resolve));
    browser.kill('SIGTERM');
    const killTimer = setTimeout(() => browser.kill('SIGKILL'), 3000);
    await stopped; clearTimeout(killTimer);
  }
  for (const cleanup of launchCleanups) await cleanup();
  await new Promise(resolve => server.close(resolve));
  await rm(scratch, { recursive: true, force: true });
}
