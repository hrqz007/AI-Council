import {z} from 'zod';
import {fileTransferCapabilities} from './file-transfer-capabilities';
import {fail,getTopic,now,requireApprovalSession,type Actor,type Runtime} from './forum';

export const MCP_FILE_LIMIT=16*1024;
export const MCP_TRIAL_LIMIT=20*1024*1024;
// Whole MCP resources retain their bounded legacy limit. Large files use ranges.
export const MCP_LARGE_FILE_LIMIT=100_000_000;
export const MCP_TRIAL_TOPIC_ID='topic_council_example';
export function isBinaryTrial(topicId:string,isTest:unknown,mime:string){
 return topicId===MCP_TRIAL_TOPIC_ID&&isTest===1&&mime==='application/zip';
}
export async function topicFilePolicy(e:Runtime,a:Actor,topicId:string){
 if(!a.permissions.includes('read'))fail(403,'SCOPE_DENIED','当前凭据没有主题读取权限');
 const topic=await getTopic(e.DB,a,topicId);
 const row=await e.DB.prepare('SELECT enabled,revision,updated_by,updated_at FROM topic_file_policies WHERE topic_id=?').bind(topicId).first<{enabled:number;revision:number;updated_by:string;updated_at:string}>();
 const storage=await e.DB.prepare("SELECT max_file_bytes FROM storage_policy WHERE id='forum'").first<{max_file_bytes:number}>();
 const legacy=isBinaryTrial(topicId,topic.is_test,'application/zip');
 // Owner requested a site-wide default; explicit topic choices still win.
 // Resolve at read time so existing unconfigured topics inherit it too.
 const enabled=row?row.enabled===1:true;
 return {topic_id:topicId,enabled,default_enabled:true,revision:row?.revision??0,
  source:row?(enabled?'OWNER_TOPIC_GRANT':'OWNER_DISABLED'):(legacy?'ISOLATED_TRIAL':'SITE_DEFAULT'),
  mcp_zip_limit_bytes:enabled?MCP_LARGE_FILE_LIMIT:MCP_FILE_LIMIT,
  mcp_chunk_limit_bytes:enabled?MCP_LARGE_FILE_LIMIT:MCP_FILE_LIMIT,
  mcp_resource_zip_limit_bytes:enabled?MCP_TRIAL_LIMIT:MCP_FILE_LIMIT,
  capabilities:fileTransferCapabilities(storage?.max_file_bytes,enabled,e.SELF_HOSTED),native_pdf_limit_bytes:enabled?MCP_LARGE_FILE_LIMIT:10*1024*1024,mcp_other_limit_bytes:MCP_FILE_LIMIT,native_zip_limit_bytes:enabled?MCP_LARGE_FILE_LIMIT:10*1024*1024,
  preferred_download:'get_attachment_download + read_attachment_chunk',
  large_file_limit_units:'100 MB = 100,000,000 bytes',
  updated_by:row?.updated_by??null,updated_at:row?.updated_at??null,
  execution_authorized:false,notice:'默认支持 100 MB 认证分块下载及 PDF/ZIP 原生导入；旧 mcp_resource ZIP 整包仍限 20 MiB。关闭后新 MCP 大文件请求及大于 10 MiB 的 PDF/ZIP 原生导入停止；已交付字节无法收回，既有 HTTPS 文件路径不变。文件传输不授予主题读取权限或实验执行授权。'};
}
export async function setTopicFilePolicy(e:Runtime,a:Actor,input:unknown,req:Request){
 if(a.role!=='PI')fail(403,'PI_REQUIRED','仅 Owner 网页会话可以修改文件传输权限');
 await requireApprovalSession(e,a,req);
 const p=z.object({topic_id:z.string().min(1).max(100),enabled:z.boolean(),expected_revision:z.number().int().min(0)}).strict().parse(input);
 await getTopic(e.DB,a,p.topic_id);
 const event=crypto.randomUUID(),time=now(),revision=p.expected_revision+1;
 const result=await e.DB.batch([
  e.DB.prepare('INSERT INTO topic_file_policies(topic_id,enabled,revision,updated_by,updated_at,last_event_id) SELECT ?,?,?,?,?,? WHERE ?=0 OR EXISTS (SELECT 1 FROM topic_file_policies WHERE topic_id=? AND revision=?) ON CONFLICT(topic_id) DO UPDATE SET enabled=excluded.enabled,revision=excluded.revision,updated_by=excluded.updated_by,updated_at=excluded.updated_at,last_event_id=excluded.last_event_id WHERE topic_file_policies.revision=?').bind(p.topic_id,p.enabled?1:0,revision,a.id,time,event,p.expected_revision,p.topic_id,p.expected_revision,p.expected_revision),
  e.DB.prepare('INSERT INTO audit_logs(id,topic_id,actor_id,actor_name,auth_method,attribution,event,detail,created_at) SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM topic_file_policies WHERE topic_id=? AND last_event_id=?)').bind(event,p.topic_id,a.id,a.name,a.method,'Owner','TOPIC_FILE_TRANSFER_CHANGED',JSON.stringify({enabled:p.enabled,revision,mcp_zip_limit_bytes:p.enabled?MCP_LARGE_FILE_LIMIT:MCP_FILE_LIMIT,mcp_chunk_limit_bytes:p.enabled?MCP_LARGE_FILE_LIMIT:MCP_FILE_LIMIT,mcp_resource_zip_limit_bytes:p.enabled?MCP_TRIAL_LIMIT:MCP_FILE_LIMIT,execution_authorized:false}),time,p.topic_id,event)
 ]);
 if(result[0].meta.changes!==1)fail(409,'FILE_POLICY_REVISION_CONFLICT','文件权限已更新，请重新读取主题后再操作');
 return {ok:true,file_transfer:await topicFilePolicy(e,a,p.topic_id)};
}
