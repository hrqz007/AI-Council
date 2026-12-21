import {randomBytes,scrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import fs from 'node:fs';
import {join} from 'node:path';
import {publish,sha} from './storage.mjs';

const random = ()=>randomBytes(32).toString('hex');
const derive = (password,salt)=>promisify(scrypt)(password,salt,32,{N:131072,r:8,p:1,maxmem:192*1024*1024});
const equal = (a,b)=> timingSafeEqual(Buffer.from(sha(a),'hex'),Buffer.from(sha(b),'hex'));
const send = (status,body,headers={})=>new Response(body,{status,headers:{'Content-Type':'text/html; charset=utf-8',
  'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",...headers}});
const redirect = location=>new Response(null,{status:303,headers:{location}});
export function initializeIdentity(dir) {
  const code=random();
  publish(join(dir,'setup.key'),[code+'\n']);
  publish(join(dir,'identity.json'),[JSON.stringify({id:random(),setup:sha(code)})]);
}
function page(first, error='') {
  const label=first?'设置主人密码':'登录议事厅';
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<title>'+label+'</title><style>*{box-sizing:border-box}body{margin:0;background:#eef3f6;color:#162e42;font:16px/1.65 system-ui,sans-serif;display:grid;min-height:100dvh;place-items:center}main{width:min(26rem,92vw);padding:2rem;background:white;border:1px solid #cfdae1;border-radius:18px;box-shadow:0 14px 60px #16385210}b{color:#086858;letter-spacing:.05em}h1{font-size:1.6rem;margin:.8rem 0}p{color:#405971;font-size:.93rem}input,button{display:block;width:100%;padding:.8rem;font:inherit;border:1px solid #8fa4b2;border-radius:.5rem;margin:.3rem 0 1rem}button{background:#086858;color:white;border:0;cursor:pointer;margin:1.5rem 0 0}strong{color:#9e2820}</style>'+
    '<main><b>AI Council · 私人空间</b><h1>'+label+'</h1><p>'+
    (first?'从服务器私有数据目录的 setup.key 读取一次性安装码。密码至少 12 个字符，请另设管理口令。':'使用本实例的主人密码。AI 助手应使用单独签发的令牌。')+
    '</p>'+(error?'<strong role="alert">'+error+'</strong>':'')+'<form method="post" action="/login">'+
    (first?'<label>一次性安装码<input type="password" name="code" autocomplete="off" required></label>':'')+
    '<label>主人密码<input type="password" name="password" autocomplete="'+(first?'new':'current')+'-password" minlength="12" maxlength="256" required></label>'+
    (first?'<label>重复密码<input type="password" name="confirm" autocomplete="new-password" required></label>':'')+
    '<button>'+label+'</button></form></main></html>';
}

export function identity(dir,origin) {
  const file=join(dir,'identity.json');
  let info=JSON.parse(fs.readFileSync(file,'utf8'));
  if (!/^[a-f0-9]{64}$/.test(info.id) || !(info.setup || (info.salt && info.hash))) throw Error('Invalid owner state');
  const secure=origin.startsWith('https:');
  const cookie=(secure?'__Host-':'')+'council-'+info.id.slice(0,12);
  const attrs='; Path=/; HttpOnly; SameSite=Strict'+(secure?'; Secure':'');
  const sessions=new Map();
  let attempts=[], busy=false;
  function session(req) {
    const key=req.headers.cookie?.split(';').map(s=>s.trim()).find(s=>s.startsWith(cookie+'='))?.slice(cookie.length+1);
    const id=key && sha(key);
    if (id && sessions.get(id)>Date.now()) return id;
    return null;
  }
  async function route(req,path,read) {
    if (path!=='/login' && path!=='/logout') return null;
    if (req.method==='GET' && path==='/login') return send(200,page(!!info.setup));
    if (req.method!=='POST') return send(405,'POST only');
    if (req.headers.origin!==origin || req.headers['sec-fetch-site']==='cross-site') return send(403,'Origin rejected');
    if (path==='/logout') {
      sessions.delete(session(req));
      const res=redirect('/login');
      res.headers.append('Set-Cookie',cookie+'='+attrs+'; Max-Age=0');
      res.headers.append('Set-Cookie','__Host-owner-approval=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0');
      return res;
    }
    if (req.headers['content-type']?.split(';')[0]!=='application/x-www-form-urlencoded') return send(415,'Form required');
    const input=new URLSearchParams((await read(8192)).toString());
    attempts=attempts.filter(t=>Date.now()-t<60000);
    if (busy || attempts.length>=6) return send(429,page(!!info.setup,'请稍后再试。'),{'Retry-After':'60'});
    attempts.push(Date.now());
    busy=true;
    try {
      const password=input.get('password')||'';
      const denied=()=>send(401,page(!!info.setup,info.setup?'请核对安装码、密码长度和两次输入。':'登录失败，请核对密码。'));
      if ([...password].length<12 || password.length>256) return denied();
      if (info.setup) {
        if (!equal(sha(input.get('code')||''),info.setup) || password!==input.get('confirm')) return denied();
        const salt=random();
        const updated={id:info.id,salt,hash:(await derive(password,salt)).toString('hex')};
        publish(file,[JSON.stringify(updated)],true);
        info=updated;
        fs.rmSync(join(dir,'setup.key'),{force:true});
      } else if (!equal((await derive(password,info.salt)).toString('hex'),info.hash)) return denied();
      attempts=[];
      const key=random();
      for(const [id,until] of sessions) if (until<=Date.now()) sessions.delete(id);
      if (sessions.size>=12) sessions.delete(sessions.keys().next().value);
      sessions.set(sha(key),Date.now()+8*3600000);
      const res=redirect('/');
      res.headers.set('Set-Cookie',cookie+'='+key+attrs+'; Max-Age=28800');
      return res;
    } finally { busy=false; }
  }
  return {route,session,subject:'local-'+info.id,email:info.id+'@localhost.invalid'};
}
