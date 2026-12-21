// Each suite gets an isolated process. The Worker suites use local transient D1/R2.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import assert from 'node:assert/strict';
assert(fs.existsSync('dist/server/index.js'),'Build the release first.');
const files=fs.readdirSync('tests').filter(p=>p.endsWith('.test.mjs')||p.endsWith('_test.py')&&p!=='backup_client_test.py').sort();
const env={...process.env};
for(const key of Object.keys(env)) if(/^(FORUM_|BACKUP_|CLOUDFLARE_|GH_|GITHUB_|OPENAI_|DEEPSEEK_|WORD_FIXTURE|AWS_|TENCENT_)/i.test(key)) delete env[key];
Object.assign(env,{FORUM_URL:'https://forum.test',PYTHONDONTWRITEBYTECODE:'1',WRANGLER_SEND_METRICS:'false',RAYON_NUM_THREADS:'2'});
let next=0,passed=0;
const failed=[];
async function run(){
  while(next<files.length){
    const file=files[next++];
    const child=spawn(file.endsWith('.py')?'python3':process.execPath,['tests/'+file],{env,timeout:240000});
    let log='';
    for(const stream of [child.stdout,child.stderr])stream.on('data',b=>{log=(log+b).slice(-6000)});
    const status=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',resolve)});
    if(status===0){passed++;console.log('PASS',file)}
    else{failed.push(file);console.error('FAIL',file,log)}
  }
}
await Promise.all([run(),run()]);
console.log(passed+'/'+files.length,'test suites passed');
if(failed.length)process.exitCode=1;
