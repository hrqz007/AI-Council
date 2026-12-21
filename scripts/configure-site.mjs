import fs from 'node:fs';
import assert from 'node:assert/strict';
const args = process.argv.slice(2);
const local = args.length === 1 && args[0] === '--local';
const project_id = local ? 'local-only' : args[1];
assert(local || (args.length === 2 && args[0] === '--new-project' && /^appgprj_[a-zA-Z0-9_-]{12,100}$/.test(project_id)), 'Use --local or --new-project <new Site ID>');
const path = '.openai/hosting.json';
const template = JSON.parse(fs.readFileSync('.openai/hosting.example.json','utf8'));
const next = {...template,project_id};
if (fs.existsSync(path)) {
  const old=JSON.parse(fs.readFileSync(path,'utf8'));
  if(old.project_id === project_id){
    assert.equal(old.d1, next.d1); assert.equal(old.r2, next.r2); assert.deepEqual(old.capabilities, next.capabilities);
    console.log('Configuration already present. No change.');
  } else {
    assert(!local && old.project_id === 'local-only','Refusing to replace an existing Site binding.');
    fs.writeFileSync(path,JSON.stringify(next,null,2)+'\n');
  }
} else fs.writeFileSync(path,JSON.stringify(next,null,2)+'\n',{flag:'wx'});
console.log(local?'Local build only. No deployment.':'Prepared local hosting manifest. No deployment.');
