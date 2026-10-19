import { readFileSync, writeFileSync, appendFileSync, renameSync } from 'node:fs';
const file = process.env.WPCTL_TEST_STATE;
if (!file) throw new Error('Fake wpctl requires isolated state.');
const args = process.argv.slice(2);
const state = JSON.parse(readFileSync(file, 'utf8'));
const save = next => { const temp = `${file}.${process.pid}.tmp`; writeFileSync(temp, JSON.stringify(next)); renameSync(temp, file); };
if (args[0] === '--test-status') {
  const calls = readFileSync(file + '.calls', 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
  console.log(JSON.stringify({ ...state, calls })); process.exit(0);
}
if (args[0] === '--test-set') { const next = { ...state, ...JSON.parse(args[1]) }; save(next); console.log(JSON.stringify(next)); process.exit(0); }
appendFileSync(file + '.calls', JSON.stringify(args) + '\n');
if (state.hang === args[0]) await new Promise(() => { setInterval(() => {}, 1000); });
if (state.fail === args[0]) { console.error('Simulated audio failure'); process.exit(7); }
if (state.oversize === args[0]) { console.log('x'.repeat(70000)); process.exit(0); }
if (args[0] === 'inspect') {
  if (args[1] !== '@DEFAULT_AUDIO_SOURCE@') process.exit(3);
  if (state.malformed) console.log('not an audio node');
  else console.log(`id ${state.id}, type PipeWire:Interface:Node\n  media.class = "${state.wrongClass ? 'Audio/Sink' : 'Audio/Source'}"\n  node.description = ${JSON.stringify(state.name)}`);
} else if (args[0] === 'get-volume') {
  if (![String(state.id), '@DEFAULT_AUDIO_SOURCE@'].includes(args[1])) process.exit(3);
  console.log(state.badVolume ? 'not a volume' : `Volume: 0.67${state.muted ? ' [MUTED]' : ''}`);
  if (state.switchAfterVolume) save({ ...state, id: 222, switchAfterVolume: false });
} else if (args[0] === 'set-mute') {
  if (![String(state.id), '@DEFAULT_AUDIO_SOURCE@'].includes(args[1]) || !['0','1','toggle'].includes(args[2])) process.exit(3);
  if (state.delaySet) await new Promise(resolve => setTimeout(resolve, state.delaySet));
  if (!state.ignoreSet) save({ ...state, muted: args[2] === 'toggle' ? !state.muted : args[2] === '1' });
} else process.exit(2);
