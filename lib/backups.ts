import {MAX_BACKUP_ARCHIVE_BYTES} from './storage-limits';
import {z} from 'zod';
import {audit,authenticate,approvalSession,bodyJson,fail,hash,json,now,requireApprovalSession,type Actor,type Runtime} from './forum';
import {BACKUP_TABLES} from './backup-tables';
import {BACKUP_CLIENT_VERSION,BACKUP_WORKFLOW} from './backup-workflow';
import {backupSource} from './backup-source.generated';

export const SNAPSHOT_TABLES=[...BACKUP_TABLES,'storage_policy'] as const;
export const BACKUP_LIMITS={metadata_bytes:64*1024*1024,rows:200000,page_bytes:768*1024,page_rows:40,lifetime_hours:24,active_snapshots:2};
const idSchema=z.string().regex(/^backup_[a-f0-9]{32}$/);
const checksum=z.string().regex(/^[a-f0-9]{64}$/);
const excluded=['attachment_text_index','attachment_text_pages','discussion_index_state','discussion_readers','discussion_deliveries','topic_read_marks','agent_runs','agent_gate','agent_control','settings','access_tokens','approval_sessions','transfer_tickets','auth_attempts','automation_runs','upload_parts','topic_file_policies','file_transfer_leases','backup_keys','backup_records','backup_runs','backup_guards','agent_seen','agent_reads','agent_follow_settings'];
// Every new application table must be deliberately backed up or explicitly excluded.
const systemTableReasons:Record<string,string>={
 '_cf_KV':'Cloudflare D1 内部元数据，由托管平台维护。',
 'd1_migrations':'D1 迁移执行账本；恢复时从源码迁移脚本重建结构，不重放宿主执行状态。',
 '__drizzle_migrations':'Drizzle 迁移执行账本；迁移脚本与历史随源码保留。',
 '__appgarden_migrations':'Sites/AppGarden 托管部署的迁移执行账本，不是业务资料；完整迁移脚本随匹配源码保留，原表及其记录不修改。'
};
// Exact names only: do not exempt arbitrary __appgarden_* or *_migrations tables.
const systemTables=new Set(Object.keys(systemTableReasons));
export async function backupCoverage(e:Runtime){
 const names=(await e.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all<{name:string}>()).results.map(r=>r.name);
 const system=names.filter(n=>n.startsWith('sqlite_')||systemTables.has(n));
 const business=names.filter(n=>!system.includes(n));
 const unknown=business.filter(n=>!SNAPSHOT_TABLES.includes(n as any)&&!excluded.includes(n));
 const missing=SNAPSHOT_TABLES.filter(n=>!business.includes(n));
 const presentExcluded=business.filter(n=>excluded.includes(n));
 const systemDetails=await Promise.all(system.map(async name=>({name,reason:systemTableReasons[name]??'SQLite 保留名称的内部表，由数据库自身维护。',...(name==='__appgarden_migrations'?{columns:(await e.DB.prepare('PRAGMA table_info("__appgarden_migrations")').all<any>()).results.map(c=>({name:c.name,type:c.type,primary_key:!!c.pk}))}:{})})));
 return {classification_policy:'explicit-table-registry-v2',counts:{total:names.length,exported:business.filter(n=>SNAPSHOT_TABLES.includes(n as any)).length,excluded:presentExcluded.length,system:system.length,unknown:unknown.length},system_details:systemDetails,ok:!unknown.length&&!missing.length,schema_tables:names,exported:[...SNAPSHOT_TABLES],excluded:presentExcluded,system,unknown,missing,exclusion_notice:'排除认证/秘密、临时传输和备份自身、阅读会话、可重建索引及已停用 Agent 的内部运行状态；业务原文和历史保留。'};
}
export const backupWorkflow=()=>({ok:true,...BACKUP_WORKFLOW,source:sourceInfo()});
const sourceInfo=()=>({version:backupSource.version,sha256:backupSource.sha256,tree_sha256:backupSource.tree_sha256,size_bytes:backupSource.size_bytes,file_count:backupSource.file_count,base_commit:backupSource.base_commit});
const safeRun=(r:any)=>({id:r.id,state:r.state,created_at:r.created_at,expires_at:r.expires_at,completed_at:r.completed_at,row_count:r.row_count,snapshot_bytes:r.snapshot_bytes,source_sha256:r.source_sha256,client_report:r.client_report?JSON.parse(r.client_report):null});

async function backupHealth(e:Runtime){
 const local=await e.DB.prepare("SELECT completed_at,created_at,client_report FROM backup_runs WHERE json_extract(client_report,'$.local_restore_pass')=1 ORDER BY completed_at DESC LIMIT 1").first<any>();
 const remote=await e.DB.prepare("SELECT completed_at,created_at,client_report FROM backup_runs WHERE json_extract(client_report,'$.github_readback_pass')=1 ORDER BY completed_at DESC LIMIT 1").first<any>();
 const snap=await e.DB.prepare('SELECT created_at FROM backup_runs ORDER BY created_at DESC LIMIT 1').first<any>();
 return {last_snapshot_at:snap?.created_at??null,last_local_restore_at:local?.completed_at??null,last_remote_readback_at:remote?.completed_at??null,evidence_origin:'authenticated_client_report',tables:[...SNAPSHOT_TABLES],excluded,read_progress_notice:'阅读会话和已读位置不迁移；恢复后重新读取。内容变更日志、摘要覆盖、课程学习进度与收藏随资料保存。',schedule_status:'not_registered',restore_scope:'records_files_relations',application_boot_tested:false};
}
export async function backupAdmin(e:Runtime,a:Actor,action:string,input:any,req:Request){
 if(a.role!=='PI')fail(403,'PI_REQUIRED','仅限 Owner 网页管理');
 if(action==='backup_status')return {ok:true,site_access_handoff_ready:!!e.BACKUP_SITE_ACCESS_TOKEN,health:await backupHealth(e),source:sourceInfo(),workflow:backupWorkflow(),coverage:await backupCoverage(e),limits:BACKUP_LIMITS,keys:(await e.DB.prepare('SELECT id,label,created_at,expires_at,revoked_at FROM backup_keys ORDER BY created_at DESC LIMIT 30').all()).results,runs:(await e.DB.prepare('SELECT * FROM backup_runs ORDER BY created_at DESC LIMIT 15').all()).results.map(safeRun),notice:'服务端快照不等于异地备份；客户端报告是执行端声明，须保留 GitHub 下载回读和隔离恢复报告。'};
 await requireApprovalSession(e,a,req);
 if(action==='prepare_backup_site_access_handoff'){
  z.object({}).strict().parse(input);
  if(req.method!=='POST')fail(405,'METHOD_NOT_ALLOWED','秘密交接仅接受同源 POST');
  const token=e.BACKUP_SITE_ACCESS_TOKEN;
  if(!token)fail(503,'SITE_ACCESS_HANDOFF_UNAVAILABLE','站点访问凭据尚未配置到受控交接入口');
  // Owner browser + independent approval cookie only. Never a tool, backup
  // record, URL, audit detail, static asset, or replacement backup credential.
  await audit(e.DB,a,'BACKUP_SITE_ACCESS_HANDOFF','Owner requested masked transfer to Codex Cloud Network secrets; backup key unchanged');
  return json({ok:true,key:'FORUM_SITE_ACCESS_TOKEN',token,allowed_domain:new URL(req.url).hostname,clear_after_seconds:60});
 }
 if(action==='issue_backup_key'){
  const p=z.object({label:z.string().trim().min(1).max(80)}).strict().parse(input);
  const id=crypto.randomUUID(),actorId='backup:'+id,token='hb_'+crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-',''),created=now(),expires=new Date(Date.now()+90*86400000).toISOString();
  await e.DB.batch([e.DB.prepare("INSERT INTO users(id,name,role,created_at) VALUES (?,?,'BACKUP',?)").bind(actorId,p.label,created),e.DB.prepare('INSERT INTO backup_keys(id,label,actor_id,token_hash,created_by,created_at,expires_at) VALUES (?,?,?,?,?,?,?)').bind(id,p.label,actorId,await hash(token),a.id,created,expires)]);
  await audit(e.DB,a,'BACKUP_KEY_ISSUED',id+' / 只读研究快照与原文件（含回收站）；不含秘密');
  return {ok:true,key_id:id,token,expires_at:expires};
 }
 if(action==='revoke_backup_key'){
  const p=z.object({key_id:z.string().uuid()}).strict().parse(input);
  await e.DB.prepare('UPDATE backup_keys SET revoked_at=? WHERE id=? AND revoked_at IS NULL').bind(now(),p.key_id).run();
  await audit(e.DB,a,'BACKUP_KEY_REVOKED',p.key_id);return {ok:true};
 }
 fail(404,'UNKNOWN_ACTION','未知备份管理操作');
}

async function backupActor(req:Request,e:Runtime){
 const token=req.headers.get('authorization')?.match(/^Bearer (hb_[a-f0-9]{64})$/)?.[1];
 if(!token)fail(401,'BACKUP_CREDENTIAL_REQUIRED','需要 Owner 单独签发的只读备份凭据；共享 OAuth 和普通 Agent 凭据不能替代');
 const row=await e.DB.prepare('SELECT id,label,actor_id FROM backup_keys WHERE token_hash=? AND revoked_at IS NULL AND expires_at>?').bind(await hash(token),now()).first<any>();
 if(!row)fail(401,'BACKUP_CREDENTIAL_INVALID','备份凭据已过期、已撤销或无效');
 const minute=Math.floor(Date.now()/60000)*60000,rate='backup-read:'+row.id;
 await e.DB.prepare('INSERT INTO auth_attempts(id,attempts,window_start) VALUES (?,1,?) ON CONFLICT(id) DO UPDATE SET attempts=CASE WHEN window_start=excluded.window_start THEN attempts+1 ELSE 1 END,window_start=excluded.window_start').bind(rate,minute).run();
 const count=await e.DB.prepare('SELECT attempts FROM auth_attempts WHERE id=?').bind(rate).first<any>();if(count.attempts>180)fail(429,'BACKUP_RATE_LIMIT','备份每分钟最多 180 个请求；客户端应限速并稍后人工续传');
 return {keyId:row.id,actor:{id:row.actor_id,name:row.label,role:'BACKUP',method:'backup-key:'+row.id,testOnly:false,permissions:[]} as Actor};
}
async function runFor(e:Runtime,keyId:string,id:string){
 idSchema.parse(id);const r=await e.DB.prepare('SELECT * FROM backup_runs WHERE id=? AND key_id=?').bind(id,keyId).first<any>();
 if(!r)fail(404,'BACKUP_NOT_FOUND','备份不存在或不属于此凭据');
 if(r.expires_at<=now()||['EXPIRED','RELEASED'].includes(r.state))fail(410,'BACKUP_EXPIRED','临时导出快照已过期或已完成释放；已下载到 GitHub/本机的备份不受影响');
 return r;
}
async function manifest(e:Runtime,r:any){
 const rows=(await e.DB.prepare('SELECT table_name,COUNT(*) AS rows,COALESCE(SUM(LENGTH(CAST(payload AS BLOB))),0) AS bytes FROM backup_records WHERE backup_id=? GROUP BY table_name').bind(r.id).all<any>()).results;
 const stored=r.coverage_json?JSON.parse(r.coverage_json):null;
 const tables=(stored?.schema.exported??SNAPSHOT_TABLES).map((name:string)=>({name,rows:rows.find(x=>x.table_name===name)?.rows??0,bytes:rows.find(x=>x.table_name===name)?.bytes??0}));
 const files=(await e.DB.prepare("SELECT json_extract(payload,'$.state') AS state,COUNT(*) AS count,COALESCE(SUM(json_extract(payload,'$.size_bytes')),0) AS bytes FROM backup_records WHERE backup_id=? AND table_name='attachments' GROUP BY json_extract(payload,'$.state') ORDER BY state").bind(r.id).all<any>()).results;
 const source=stored?.source??(r.source_sha256===backupSource.sha256?sourceInfo():{sha256:r.source_sha256});
 return {ok:true,format:stored?stored.format:'owner-portable-backup-v11',snapshot:safeRun(r),tables,source:{...source,available:r.source_sha256===backupSource.sha256},coverage:stored?{...stored.schema,files,snapshot_at:r.created_at}:null,excluded:stored?.schema.excluded??excluded,limits:BACKUP_LIMITS,restore_notice:'仅恢复到全新副本。原始业务资料和 READY 文件必须全部校验；未完成上传只保留元数据并列出数量。密钥、认证配置、阅读会话及可重建索引排除。完整应用启动与身份迁移需另行验收。'};
}
async function createSnapshot(e:Runtime,keyId:string,a:Actor,input:any){
 if(!Number.isInteger(input?.client_version)||input.client_version<BACKUP_CLIENT_VERSION)fail(409,'BACKUP_CLIENT_UPDATE_REQUIRED','请从当前源码包更新备份客户端后再创建快照；现有凭据保留');
 const p=z.object({request_id:z.string().min(8).max(100),expected_source_sha256:checksum,client_version:z.number().int().min(BACKUP_CLIENT_VERSION)}).strict().parse(input);
 if(p.expected_source_sha256!==backupSource.sha256)fail(409,'SOURCE_VERSION_CHANGED','站点源码已更新，请重新获取源码信息');
 const old=await e.DB.prepare('SELECT * FROM backup_runs WHERE key_id=? AND request_id=?').bind(keyId,p.request_id).first<any>();
 if(old)return manifest(e,await runFor(e,keyId,old.id));
 const coverage=await backupCoverage(e);
 if(!coverage.ok){
  await audit(e.DB,a,'BACKUP_COVERAGE_REJECTED',JSON.stringify({policy:coverage.classification_policy,unknown:coverage.unknown,missing:coverage.missing,source_sha256:backupSource.sha256}));
  fail(409,'BACKUP_COVERAGE_INCOMPLETE','数据表覆盖未通过；未知表：'+coverage.unknown.join(',')+'；缺失表：'+coverage.missing.join(',')+'。未创建备份，不可声明完整。');
 }
 const time=now();
 // Only ephemeral backup copies are cleaned. Research tables and R2 are untouched.
 await e.DB.batch([e.DB.prepare("DELETE FROM backup_records WHERE backup_id IN (SELECT id FROM backup_runs WHERE expires_at<=? OR state='CLIENT_REPORTED')").bind(time),e.DB.prepare("UPDATE backup_runs SET state='RELEASED' WHERE state='CLIENT_REPORTED'"),e.DB.prepare("UPDATE backup_runs SET state='EXPIRED' WHERE expires_at<=? AND state='READY'").bind(time)]);
 const active=await e.DB.prepare("SELECT COUNT(*) AS n FROM backup_runs WHERE expires_at>? AND state='READY'").bind(time).first<any>();
 if(active.n>=BACKUP_LIMITS.active_snapshots)fail(429,'BACKUP_BUSY','已有两个有效快照；请继续已有备份或等待过期，禁止无限创建');
 const recent=await e.DB.prepare('SELECT COUNT(*) AS n FROM backup_runs WHERE key_id=? AND created_at>?').bind(keyId,new Date(Date.now()-3600000).toISOString()).first<any>();
 if(recent.n>=3)fail(429,'BACKUP_RATE_LIMIT','每个备份身份每小时最多新建三份快照');
 const id='backup_'+crypto.randomUUID().replaceAll('-',''),expires=new Date(Date.now()+24*3600000).toISOString();
 const statements=[e.DB.prepare("INSERT INTO backup_runs(id,key_id,request_id,state,created_at,expires_at,source_sha256,coverage_json) VALUES (?,?,?,'READY',?,?,?,?)").bind(id,keyId,p.request_id,time,expires,backupSource.sha256,JSON.stringify({format:BACKUP_WORKFLOW.format,source:sourceInfo(),schema:coverage}))];
 for(const table of SNAPSHOT_TABLES){
  const columns=(await e.DB.prepare('PRAGMA table_info("'+table+'")').all<any>()).results;
  const primary=columns.find(c=>c.pk===1)?.name;if(!primary||columns.some(c=>!/^\w+$/.test(c.name)))fail(500,'BACKUP_SCHEMA_UNSUPPORTED','数据库结构无法安全导出');
  const pairs=columns.flatMap(c=>["'"+c.name+"'",(table==='attachments'&&c.name==='multipart_id'||['paper_translation_jobs','openai_translation_runs','paper_auto_translations'].includes(table)&&['lock_token','lock_until'].includes(c.name))?'NULL':'"'+c.name+'"']);
  statements.push(e.DB.prepare('INSERT INTO backup_records(backup_id,table_name,row_key,payload) SELECT ?,?,CAST("'+primary+'" AS TEXT),json_object('+pairs.join(',')+') FROM "'+table+'" ORDER BY "'+primary+'"').bind(id,table));
 }
 statements.push(e.DB.prepare('UPDATE backup_runs SET snapshot_bytes=(SELECT COALESCE(SUM(LENGTH(CAST(payload AS BLOB))),0) FROM backup_records WHERE backup_id=?),row_count=(SELECT COUNT(*) FROM backup_records WHERE backup_id=?) WHERE id=?').bind(id,id,id));
 // A failing guard rolls back the entire D1 batch, not a partially exported snapshot.
 statements.push(e.DB.prepare('INSERT INTO backup_guards(id,ok) SELECT ?,CASE WHEN snapshot_bytes<=? AND row_count<=? AND (SELECT COUNT(*) FROM backup_runs WHERE expires_at>? AND state=\'READY\')<=? AND (SELECT group_concat(name,\'|\') FROM (SELECT name FROM sqlite_master WHERE type=\'table\' ORDER BY name))=? THEN 1 ELSE 0 END FROM backup_runs WHERE id=?').bind(id,BACKUP_LIMITS.metadata_bytes,BACKUP_LIMITS.rows,time,BACKUP_LIMITS.active_snapshots,coverage.schema_tables.join('|'),id));
 try{await e.DB.batch(statements)}catch(err){const existing=await e.DB.prepare('SELECT * FROM backup_runs WHERE key_id=? AND request_id=?').bind(keyId,p.request_id).first<any>();if(existing)return manifest(e,existing);fail(503,'BACKUP_SNAPSHOT_FAILED','一致快照未创建；可能超出容量/并发/平台执行限制。没有修改科研记录，请停止并检查。')}
 await audit(e.DB,a,'BACKUP_SNAPSHOT_CREATED',id+' / '+backupSource.sha256);
 return manifest(e,await runFor(e,keyId,id));
}
function binary(bytes:Uint8Array,name:string,sha256:string){return new Response(bytes as BodyInit,{headers:{'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="'+name+'"','Content-Length':String(bytes.length),'X-Content-SHA256':sha256,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}})}
export async function backupRoute(req:Request,e:Runtime):Promise<Response>{
 const u=new URL(req.url),action=u.searchParams.get('action')||'status';
 if(!['GET','POST'].includes(req.method))fail(405,'METHOD_NOT_ALLOWED','只接受 GET/POST');
 // The small source/client download is also available to an independently unlocked browser.
 if(action==='source'&&req.method==='GET'&&!req.headers.get('authorization')){
  const a=await authenticate(req,e,'web');if(req.headers.get('sec-fetch-site')==='cross-site'||(req.headers.get('origin')&&req.headers.get('origin')!==u.origin))fail(403,'ORIGIN_REJECTED','请从本站管理页下载源码');if(!await approvalSession(e,a,req))fail(403,'ADMIN_SESSION_REQUIRED','请先在本页独立验证管理员身份');
  await audit(e.DB,a,'BACKUP_SOURCE_DOWNLOAD',backupSource.sha256);return sourceResponse(e,u);
 }
 const {keyId,actor:a}=await backupActor(req,e);
 if(action==='status'&&req.method==='GET')return json({ok:true,source:sourceInfo(),workflow:backupWorkflow(),coverage:await backupCoverage(e),limits:BACKUP_LIMITS,runs:(await e.DB.prepare('SELECT * FROM backup_runs WHERE key_id=? ORDER BY created_at DESC LIMIT 10').bind(keyId).all()).results.map(safeRun)});
 if(action==='source'&&req.method==='GET'){await audit(e.DB,a,'BACKUP_SOURCE_DOWNLOAD',backupSource.sha256);return sourceResponse(e,u)}
 if(action==='create'&&req.method==='POST')return json(await createSnapshot(e,keyId,a,await bodyJson(req)));
 const r=await runFor(e,keyId,u.searchParams.get('id')||'');
 if(action==='manifest'&&req.method==='GET')return json(await manifest(e,r));
 if(action==='records'&&req.method==='GET'){
  const after=z.coerce.number().int().min(0).parse(u.searchParams.get('after')||0);
  const rows=(await e.DB.prepare('SELECT id,table_name,row_key,payload FROM backup_records WHERE backup_id=? AND id>? ORDER BY id LIMIT ?').bind(r.id,after,BACKUP_LIMITS.page_rows).all<any>()).results;
  let bytes=0;const records=[];for(const row of rows){const n=new TextEncoder().encode(row.payload).length;if(records.length&&bytes+n>BACKUP_LIMITS.page_bytes)break;bytes+=n;records.push(row)}
  const last=records.at(-1)?.id??after,more=await e.DB.prepare('SELECT id FROM backup_records WHERE backup_id=? AND id>? LIMIT 1').bind(r.id,last).first();
  const payload_json=JSON.stringify(records);return json({ok:true,backup_id:r.id,after,next_after:more?last:null,payload_json,payload_sha256:await hash(payload_json)});
 }
 if(action==='file'&&req.method==='GET'){
  const fileId=z.string().regex(/^file_[a-z0-9-]+$/).parse(u.searchParams.get('file_id'));
  const row=await e.DB.prepare("SELECT payload FROM backup_records WHERE backup_id=? AND table_name='attachments' AND row_key=?").bind(r.id,fileId).first<any>();
  if(!row)fail(404,'BACKUP_FILE_NOT_FOUND','文件不属于此快照');const f=JSON.parse(row.payload);
  if(f.state!=='READY'||!f.sha256)fail(409,'FILE_NOT_READY','未完成上传没有可备份的正式字节');
  const budget=await e.DB.prepare("SELECT COALESCE(SUM(json_extract(payload,'$.size_bytes')),0) AS bytes FROM backup_records WHERE backup_id=? AND table_name='attachments' AND json_extract(payload,'$.state')='READY'").bind(r.id).first<any>();
  const meter='backup-bytes:'+r.id;await e.DB.prepare('INSERT INTO auth_attempts(id,attempts,window_start) VALUES (?,?,0) ON CONFLICT(id) DO UPDATE SET attempts=attempts+excluded.attempts').bind(meter,f.size_bytes).run();
  if((await e.DB.prepare('SELECT attempts FROM auth_attempts WHERE id=?').bind(meter).first<any>()).attempts>budget.bytes*3)fail(429,'BACKUP_TRANSFER_LIMIT','本快照累计下载已超过文件总量的三倍；请停止重复下载并检查客户端');
  if(!e.BUCKET)fail(503,'STORAGE_UNAVAILABLE','附件存储不可用');const object=await e.BUCKET.get(f.object_key);
  if(!object||object.size!==f.size_bytes)fail(409,'BACKUP_FILE_MISMATCH','文件缺失或实际大小不符，不能把本次备份标记完整');
  await audit(e.DB,a,'BACKUP_ATTACHMENT_DOWNLOAD_STARTED',r.id+' / '+fileId+' / '+f.sha256);
  return new Response(object.body,{headers:{'Content-Type':'application/octet-stream','Content-Length':String(f.size_bytes),'Content-Disposition':'attachment; filename="'+fileId+'"','X-Content-SHA256':f.sha256,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
 }
 if(action==='report'&&req.method==='POST'){
  const p=z.object({manifest_sha256:checksum,files_verified:z.number().int().min(0),local_restore_pass:z.literal(true),github_repository:z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/).optional(),github_release_id:z.number().int().positive().optional(),archive_sha256:checksum.optional(),archive_bytes:z.number().int().positive().max(MAX_BACKUP_ARCHIVE_BYTES).optional(),github_readback_pass:z.boolean().default(false)}).strict().parse(await bodyJson(req));
  if(p.github_readback_pass&&(!p.github_repository||!p.github_release_id||!p.archive_sha256||!p.archive_bytes))fail(400,'REPORT_INCOMPLETE','远端回读必须包含仓库、Release ID、包大小与 SHA256');
  const n=await e.DB.prepare("SELECT COUNT(*) AS n FROM backup_records WHERE backup_id=? AND table_name='attachments' AND json_extract(payload,'$.state')='READY'").bind(r.id).first<any>();if(n.n!==p.files_verified)fail(409,'REPORT_FILE_COUNT_MISMATCH','客户端报告数量与快照不符');
  await e.DB.prepare("UPDATE backup_runs SET state='CLIENT_REPORTED',client_report=?,completed_at=? WHERE id=?").bind(JSON.stringify({...p,evidence_origin:'authenticated_client_report'}),now(),r.id).run();
  await audit(e.DB,a,'BACKUP_CLIENT_REPORTED',r.id+' / local_restore='+p.local_restore_pass+' / github_readback='+p.github_readback_pass);return json({ok:true,notice:'已记录执行端声明；这不代表服务器独立执行了恢复。'});
 }
 fail(404,'BACKUP_ACTION_UNKNOWN','不支持的备份操作');
}
async function sourceResponse(e:Runtime,u:URL){if(!backupSource.sha256)fail(503,'BACKUP_SOURCE_UNAVAILABLE','当前构建未包含源码包');if(u.searchParams.get('sha256')&&u.searchParams.get('sha256')!==backupSource.sha256)fail(409,'SOURCE_VERSION_CHANGED','源码版本已改变，请使用已保存的对应源码包');if(!e.ASSETS)fail(503,'BACKUP_SOURCE_UNAVAILABLE','源码资源暂不可用');const response=await e.ASSETS.fetch(new Request(new URL(backupSource.asset_path,u.origin)));if(!response.ok)fail(503,'BACKUP_SOURCE_UNAVAILABLE','源码资源未能读取');const bytes=new Uint8Array(await response.arrayBuffer());const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(x=>x.toString(16).padStart(2,'0')).join('');if(bytes.length!==backupSource.size_bytes||digest!==backupSource.sha256)fail(503,'BACKUP_SOURCE_MISMATCH','源码资源校验失败');return binary(bytes,'owner-source-'+backupSource.version+'.tar.gz',backupSource.sha256)}
