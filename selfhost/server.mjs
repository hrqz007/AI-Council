// The built application runs in this process. No debug server or worker port.
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import {join,resolve,extname} from 'node:path';
import {registerHooks} from 'node:module';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import assert from 'node:assert/strict';
import {identity} from './identity.mjs';
import {sha,bucket,database,DigestStream} from './storage.mjs';

const types={'.svg':'image/svg+xml','.png':'image/png','.css':'text/css','.js':'text/javascript',
  '.mjs':'text/javascript','.json':'application/json','.woff2':'font/woff2','.woff':'font/woff',
  '.ttf':'font/ttf','.otf':'font/otf','.wasm':'application/wasm','.gz':'application/gzip','.txt':'text/plain'};
const client=resolve('dist/client');
function asset(path,internal=false) {
  if (!/^\/(?:_next\/static\/|pdfjs\/|document-fonts\/|ipa\/|translation-recovery\/|favicon\.svg$)/.test(path)
    && !(internal && /^\/backup-source\/[a-f0-9]{64}\.tar\.gz$/.test(path))) return null;
  if (path.includes('..') || path.includes('\\') || path.includes('%')) return null;
  const file=join(client,path);
  const stat=fs.lstatSync(file,{throwIfNoEntry:false});
  if (!stat?.isFile() || fs.realpathSync(file)!==file) return null;
  return new Response(Readable.toWeb(fs.createReadStream(file)),{headers:{
    'Content-Type':types[extname(file)]||'application/octet-stream','Content-Length':String(stat.size),
    'Cache-Control':path.startsWith('/_next/static/')?'private, max-age=604800, immutable':'private, no-cache'
  }});
}
const error=(status,code)=>Response.json({ok:false,error:{code}},{status});
const paths=new Set(['/','/reader','/translation-guide','/translation-workbench','/api/forum','/api/tools','/api/backups','/api/export','/mcp']);
async function handle(req,origin,owner,env,worker,ctx) {
  if (req.headers.host!==new URL(origin).host || !/^\/(?!\/)/.test(req.url) || req.url.includes('\\')) return error(400,'HOST_REJECTED');
  const url=new URL(req.url,origin);
  if (url.origin!==origin || url.pathname!==req.url.split('?')[0]) return error(400,'PATH_REJECTED');
  const {pathname:path}=url;
  const {method,headers:input}=req;
  const read=async max=>{
    const tooBig=()=>Object.assign(Error(),{status:413});
    if (Number(input['content-length']||0)>max) throw tooBig();
    const chunks=[];
    let len=0;
    for await(const chunk of req.iterator({destroyOnReturn:false})) {
      len+=chunk.length;
      if (len>max) throw tooBig();
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  };
  if (path==='/healthz' && method==='GET') return Response.json({ok:true});
  if (input['sec-fetch-site']==='cross-site' || (input.origin && input.origin!==origin)) return error(403,'ORIGIN_REJECTED');
  const login=await owner.route(req,path,read);
  if (login) return login;
  const file=/^\/api\/files\/[a-zA-Z0-9_-]+$/.test(path);
  const headers=new Headers();
  for(const name of ['content-type','accept','origin','sec-fetch-site','x-chunk-sha256']) {
    if (input[name]) headers.set(name,input[name]);
  }
  const auth=input.authorization;
  if (auth!==undefined || path==='/mcp' || path==='/api/tools') {
    // Disjoint credential realms. A browser cookie never authorizes an MCP call.
    const token=auth?.match(/^Bearer (h[fbt]_[a-f0-9]{64})$/)?.[1];
    if (!token) return error(401,'INVALID_CREDENTIAL');
    if (token.startsWith('hf_')) {
      if (!file && !['/api/tools','/mcp','/api/export'].includes(path)) return error(403,'SCOPE_DENIED');
      const row=await env.DB.prepare('SELECT id FROM access_tokens WHERE token_hash=? AND revoked_at IS NULL AND expires_at>?')
        .bind(sha(token),new Date().toISOString()).first();
      if (!row) return error(401,'INVALID_CREDENTIAL');
    } else if (token.startsWith('ht_')?!file:path!=='/api/backups') return error(403,'SCOPE_DENIED');
    headers.set('authorization',auth);
  } else {
    if (!owner.session(req)) {
      if (method==='GET' && ['/', '/reader','/translation-guide','/translation-workbench'].includes(path)) {
        return new Response(null,{status:303,headers:{location:'/login'}});
      }
      return error(401,'LOGIN_REQUIRED');
    }
    if (method!=='GET' && input.origin!==origin) return error(403,'ORIGIN_REJECTED');
    if (method==='GET') {
      const res=asset(path);
      if (res) return res;
    }
    headers.set('oai-authenticated-user-id',owner.subject);
    headers.set('oai-authenticated-user-email',owner.email);
    const approval=input.cookie?.split(';').map(v=>v.trim()).find(v=>/^__Host-owner-approval=[a-f0-9-]{72}$/.test(v));
    if (approval) headers.set('cookie',approval);
  }
  if (!file && !paths.has(path)) return error(404,'NOT_FOUND');
  if (!['GET','POST','PUT'].includes(method) || (method==='PUT' && !file)) return error(405,'METHOD_NOT_ALLOWED');
  const body=method==='GET'?undefined:await read(file?5*1024*1024:256000);
  if (body) headers.set('content-length',String(body.length));
  return worker.fetch(new Request(url,{headers,method,body}),env,ctx);
}

export async function serve(dir) {
  const port=Number(process.env.COUNCIL_PORT||18791);
  assert(Number.isInteger(port)&&port>=1024&&port<=65535,'Invalid COUNCIL_PORT');
  const local='http://127.0.0.1:'+port;
  const origin=process.env.COUNCIL_ORIGIN||local;
  assert(origin===local || (origin.startsWith('https://') && new URL(origin).origin===origin),'Use exactly the local URL or an HTTPS origin');
  const tls=process.env.COUNCIL_CERT || process.env.COUNCIL_KEY;
  if (tls) assert(origin.startsWith('https://') && process.env.COUNCIL_CERT && process.env.COUNCIL_KEY,'Both TLS files and HTTPS origin required');
  const owner=identity(dir,origin);
  const env={DB:database(dir),BUCKET:bucket(dir),SELF_HOSTED:true,FORUM_OWNER_EMAIL_SHA256:sha(owner.email),
    ASSETS:{async fetch(r){return asset(new URL(r.url).pathname,true)||error(404,'NOT_FOUND');}}};
  // The same compiled entry is used for Sites and Linux. Only this Node process
  // supplies local bindings, and its application fetch cannot contact external hosts.
  globalThis.fetch=async()=>{throw Error('External fetch disabled in self-hosted mode');};
  globalThis.crypto.DigestStream=DigestStream;
  const bindings=new URL('./bindings.mjs',import.meta.url).href;
  registerHooks({resolve(specifier,context,next){
    return specifier==='cloudflare:workers'?{shortCircuit:true,url:bindings}:next(specifier,context);
  }});
  Object.assign((await import(bindings)).env,env);
  const {default:worker}=await import('../dist/server/index.js');
  const background=new Set();
  const ctx={waitUntil(job){
    const p=Promise.resolve(job).catch(()=>console.warn('Background operation failed')).finally(()=>background.delete(p));
    background.add(p);
  }};
  async function listener(req,res) {
    try {
      const reply=await handle(req,origin,owner,env,worker,ctx);
      res.statusCode=reply.status;
      res.setHeader('Cache-Control','private, no-store');
      for (const [k,v] of reply.headers) if (!['connection','transfer-encoding','set-cookie'].includes(k)) res.setHeader(k,v);
      const cookies=reply.headers.getSetCookie();
      if (cookies.length) res.setHeader('Set-Cookie',cookies);
      res.setHeader('X-Content-Type-Options','nosniff');
      res.setHeader('X-Frame-Options','SAMEORIGIN');
      res.setHeader('Referrer-Policy','same-origin');
      res.setHeader('Cross-Origin-Resource-Policy','same-origin');
      if (!reply.headers.has('content-security-policy')) res.setHeader('Content-Security-Policy',
        "default-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; worker-src 'self' blob:; frame-src 'self' blob:; connect-src 'self' blob:; object-src 'none'");
      if (reply.body) await pipeline(Readable.fromWeb(reply.body),res);
      else res.end();
    } catch (err) {
      if (res.headersSent) { res.destroy(); return; }
      res.writeHead(err.status===413?413:500,{'Cache-Control':'no-store','Connection':'close'});
      res.end('Request failed');
    }
  }
  const server=tls?https.createServer({cert:fs.readFileSync(process.env.COUNCIL_CERT),key:fs.readFileSync(process.env.COUNCIL_KEY)},listener):http.createServer(listener);
  server.requestTimeout=90000;
  server.headersTimeout=15000;
  server.maxConnections=96;
  await new Promise((ok,fail)=>{ server.once('error',fail); server.listen(port,'127.0.0.1',ok); });
  console.log('AI Council ready on loopback. Browser origin '+origin);
  function stop() {
    server.close(async()=>{await Promise.allSettled([...background]);env.DB.close();process.exit(0);});
    setTimeout(()=>process.exit(1),30000).unref();
  }
  process.once('SIGTERM',stop);
  process.once('SIGINT',stop);
}
