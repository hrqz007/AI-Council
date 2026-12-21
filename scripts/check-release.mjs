import {readInventory} from './release-files.mjs';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {strict as assert} from 'node:assert';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
const records=readInventory();
const paths=new Set(records.map(x=>x.path));
const pkg=JSON.parse(readFileSync('package.json'));
assert.equal(pkg.version,'1.1.0');
// Check the root importer of this repository's pinned pnpm v9 lockfile before using cached modules.
const lock=readFileSync('pnpm-lock.yaml','utf8').split('\npackages:')[0];
const specs=Object.fromEntries(Array.from(lock.matchAll(/^      '?([^'\s]+?)'?:\n        specifier: (.+)$/gm),m=>[m[1],m[2]]));
assert.deepEqual(specs,{...pkg.dependencies,...pkg.devDependencies},'Review package.json and pnpm-lock.yaml together');
const required=['clients/selfhost_stdio.py','selfhost/main.mjs','selfhost/bindings.mjs','selfhost/storage.mjs','selfhost/server.mjs','selfhost/identity.mjs','selfhost/snapshot.py','docs/SELF-HOST.md','scripts/selfhost.sh','tests/selfhost.test.mjs','.openai/hosting.example.json','LICENSE','README.md','AGENTS.md','docs/INSTALL.md','docs/CLIENTS.md','THIRD_PARTY_NOTICES.md','pnpm-lock.yaml','app/mcp/route.ts','tests/release-worker.test.mjs','lib/initialize-workspace.ts'];
for(const name of required)assert(paths.has(name),name);
const license=readFileSync('LICENSE');
assert.equal(createHash('sha1').update('blob '+license.length+'\0').update(license).digest('hex'),'f858782ade14ba370d5ad5f7fbdeb6d9db9e944d','Unexpected LICENSE text');
assert.deepEqual(JSON.parse(readFileSync('.openai/hosting.example.json')),{d1:'DB',r2:'BUCKET',capabilities:['mcp']});
const blocked=[
 /\b(?:hf_|hb_|gh[pousr]_|github_pat_|sk-proj-|sk-)[A-Za-z0-9_-]{22,}/,
 /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/,
 /\bBearer\s+[A-Za-z0-9_=.-]{28,}/i,
 /\b(?:appgprj|appgver|appgdep|libfile|inv|file|topic|paper|reply|task|attachment|agent|backup)_[a-f0-9]{18,}/i,
 /[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*\.chatgpt\.site\b/i,
 /(?:ssh-rsa|ssh-ed25519)\s+[a-z0-9+/]{32,}/i,
 /(?:\/home\/[^/\s]+\/|\/Users\/[^/\s]+\/|[C-Z]:\\Users\\[^\\\s]+\\)/,
 /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
 /\beyJ[A-Za-z0-9_-]{14,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,}/
];
for(const name of paths){
  assert(!/(^|\/)(?:identity\.json|setup\.key|SHA256\.json|parts|objects|council\.sqlite.*)(?:\/|$)/i.test(name),name);
  assert(['app/api/backups/route.ts','app/api/translation-recovery/route.ts'].includes(name)||!/(?:^|\/)(?:uploads|backups|outputs|runs|snapshots|backup-source|translation-recovery|fixtures|logs|node_modules|dist)(?:\/|$)/.test(name),name);
  assert(!/\.(?:jsonl|env|crt|tar|gz|csv|png|jpg|jpeg|webp|docx?|xlsx|pptx?|zip|7z|pdf|bak)$/i.test(name)||name==='public/ipa/en_US.txt.gz',name);
  const data=readFileSync(name);
  if(!name.startsWith('public/'))assert(!data.includes(0),'Unexpected binary: '+name);
  const text=(name.endsWith('.gz')?gunzipSync(data):data).toString();
  blocked.forEach((rule,i)=>{if(rule.test(text))throw Error('Review rule '+i+' in '+name)});
}
const data=new DatabaseSync(':memory:');
data.exec('PRAGMA foreign_keys=ON');
const sql=readdirSync('drizzle').filter(s=>s.endsWith('.sql')).sort();
assert.equal(sql.length,35);
const journal=JSON.parse(readFileSync('drizzle/meta/_journal.json')).entries;
assert.deepEqual(journal.map(r=>r.tag+'.sql'),sql);
let previous=0;
for(const [i,name] of sql.entries()){
  assert.equal(journal[i].idx,i);
  assert(journal[i].when>previous);
  previous=journal[i].when;
  assert(paths.has('drizzle/'+name));
  data.exec(readFileSync('drizzle/'+name,'utf8'));
}
const tables=data.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
assert.equal(tables.length,70);
for(const {name} of tables){
  assert(/^[a-z_0-9]+$/i.test(name));
  const n=data.prepare('SELECT COUNT(*) AS n FROM "'+name+'"').get().n;
  assert.equal(n,['agent_gate','agent_control'].includes(name)?1:0,name);
}
assert.equal(data.prepare('pragma integrity_check').get().integrity_check,'ok');
assert.equal(data.prepare('pragma foreign_key_check').all().length,0);
data.close();
console.log('PASS',records.length,'reviewed files + inventory, license, instance boundary, 35 migrations, 70 tables, 0 user records.');
