import fs from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import assert from 'node:assert/strict';
import {initializeIdentity} from './identity.mjs';
import {database} from './storage.mjs';

process.umask(0o077);
assert(process.getuid()!==0,'Use an unprivileged account');
const dir=process.env.COUNCIL_DATA;
assert(dir && resolve(dir)===dir && !(dir+'/').startsWith(process.cwd()+'/'));
assert(fs.existsSync('dist/server/index.js') && fs.existsSync('dist/client/_next/static'),'Build the application first');
const command=process.argv[2];
if (command==='init') {
  fs.mkdirSync(dirname(dir),{recursive:true,mode:0o700});
  assert.equal(fs.realpathSync(dirname(dir)),dirname(dir));
  fs.mkdirSync(dir,{mode:0o700});
  for(const folder of ['objects','parts']) fs.mkdirSync(join(dir,folder),{mode:0o700});
  database(dir,true).close();
  initializeIdentity(dir);
  console.log('Private instance initialized. Start with bash scripts/selfhost.sh start');
  console.log('Owner only: read the one-time code privately from COUNCIL_DATA/setup.key. Do not paste it into a chat.');
} else if(command==='start') {
  const lock=fs.fstatSync(9),state=fs.lstatSync(dir);
  assert(state.isDirectory() && state.uid===process.getuid() && (state.mode&0o777)===0o700);
  assert(lock.ino===state.ino && lock.dev===state.dev,'Run via scripts/selfhost.sh');
  const {serve}=await import('./server.mjs');
  await serve(dir);
} else throw Error('Unknown command');
