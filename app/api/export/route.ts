import {env} from 'cloudflare:workers';
import {authenticate,errorResponse,fail,runTool,approvalSession,type Runtime} from '@/lib/forum';
import {asMarkdown,researchBackup,topicExport} from '@/lib/exports';
export const dynamic='force-dynamic';
export async function GET(req:Request){try{
 const e=env as unknown as Runtime,u=new URL(req.url),a=await authenticate(req,e,u.searchParams.get('format')==='backup'?'web':'api'),id=u.searchParams.get('topic_id'),format=u.searchParams.get('format')||'json';let value:any,filename='owner-export.json',md=false;
 if(format==='backup'){if(!await approvalSession(e,a,req))fail(403,'ADMIN_SESSION_REQUIRED','完整备份含回收站历史，请先在管理面板独立验证管理员身份');value=await researchBackup(e,a);filename='owner-research-backup.json'}
 else if(format==='index'){value={ok:true,topics:[]};let offset:number|null=0;while(offset!==null){const page=await runTool(e,a,'list_topics',{limit:100,offset});value.topics.push(...page.topics);if(value.topics.length>20000)fail(413,'EXPORT_TOO_LARGE','主题数量超过单次导出限制');offset=page.next_offset}filename='owner-topic-index.json'}
 else {if(!id||!/^(topic_|paper_thread_)[a-z0-9-]+$/i.test(id))fail(400,'TOPIC_REQUIRED','缺少有效主题 ID');value=await topicExport(e,a,id);filename=id+'.json';if(format==='manifest'){value={topic_id:id,attachments:value.attachments};filename=id+'-attachments.json'}else if(format==='markdown'){value=asMarkdown(value);filename=id+'.md';md=true}else if(format!=='json')fail(400,'FORMAT_INVALID','未知导出格式')}
 return new Response(md?value:JSON.stringify(value,null,2),{headers:{'Content-Type':md?'text/markdown; charset=utf-8':'application/json; charset=utf-8','Content-Disposition':'attachment; filename="'+filename+'"','Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
 }catch(e){return errorResponse(e)}}
