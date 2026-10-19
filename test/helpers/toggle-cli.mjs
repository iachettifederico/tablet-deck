import { readFileSync, writeFileSync, renameSync, appendFileSync } from 'node:fs';
const [file, command, payload] = process.argv.slice(2);
const state = JSON.parse(readFileSync(file, 'utf8'));
const save = value => { const temp = `${file}.${process.pid}.tmp`; writeFileSync(temp, JSON.stringify(value)); renameSync(temp, file); };
if (command === 'status') { console.log(JSON.stringify({ ...state, calls: readFileSync(file + '.calls','utf8').trim().split('\n').filter(Boolean) })); }
else if (command === 'patch') { save({ ...state, ...JSON.parse(payload) }); console.log('{}'); }
else {
  appendFileSync(file + '.calls', command + '\n');
  if (state.delay) await new Promise(resolve => setTimeout(resolve, state.delay));
  if (state.fail === command) { console.error('Simulated failure'); process.exit(2); }
  if (command === 'state') process.stdout.write(state.output ?? (state.on ? 'on\n' : 'off\n'));
  else {
    if (!['on','off','toggle'].includes(command)) process.exit(3);
    if (!state.ignoreWrite) save({ ...state, on: command === 'toggle' ? !state.on : command === 'on' });
  }
}
