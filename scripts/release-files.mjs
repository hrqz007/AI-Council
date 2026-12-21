import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve,sep} from 'node:path';
export function readInventory() {
  const root=fs.realpathSync('.');
  const seen=new Set();
  const files=JSON.parse(fs.readFileSync('RELEASE-FILES.json','utf8'));
  if (fs.realpathSync('RELEASE-FILES.json')!==resolve('RELEASE-FILES.json') || fs.readFileSync('RELEASE-FILES.json','utf8')!==JSON.stringify(files.map(({path,sha256})=>({path,sha256})),null,2)+'\n') throw Error('Invalid release inventory');
  if (!Array.isArray(files) || !files.length) throw Error('Empty release inventory');
  for(const {path,sha256} of files){
    if(!/^[A-Za-z0-9_.\[\]@+\/-]+$/.test(path)||path.includes('..')||path.startsWith('/')||seen.has(path)||
       /(^|\/)(?:\.git(?:\/|$)|\.env|\.dev\.vars|node_modules|\.sites-runtime|\.wrangler|\.openai\/hosting\.json|\.codex|__pycache__)|\.(?:sqlite\d*|db|pem|key|log|zip|tar|pdf|pyc)$/i.test(path)) throw Error('Unsafe inventory path');
    seen.add(path);
    const p=resolve(path);
    if(!p.startsWith(root+sep)||fs.realpathSync(p)!==p||!fs.lstatSync(p).isFile()) throw Error('Invalid source path');
    if(createHash('sha256').update(fs.readFileSync(p)).digest('hex')!==sha256) throw Error('Review modified release file: '+path);
  }
  return files;
}
