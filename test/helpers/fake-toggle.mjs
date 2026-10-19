import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const runner = fileURLToPath(new URL('./toggle-cli.mjs', import.meta.url));
export async function fakeToggle(directory, on = false) {
  await mkdir(directory, { recursive: true }); const file = join(directory,'state.json');
  await writeFile(file,JSON.stringify({on})); await writeFile(file+'.calls','');
  const command = name => ({executable:process.execPath,args:[runner,file,name]});
  const control = (name,payload) => {
    const result=spawnSync(process.execPath,[runner,file,name,...(payload===undefined?[]:[JSON.stringify(payload)])],{encoding:'utf8'});
    if(result.status!==0) throw Error(result.stderr);return JSON.parse(result.stdout);
  };
  return {command,status:()=>control('status'),patch:value=>control('patch',value)};
}
