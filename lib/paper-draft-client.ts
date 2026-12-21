import {api} from './forum-client';
export async function retainPaperDraft(paperId:string,key:string,step:string,tool:string,args:any){
 const d=await api('read_paper_delivery_draft',{paper_id:paperId,draft_key:key});
 if(d.data){if(JSON.stringify(d.data.arguments)!==JSON.stringify(args))throw new Error('恢复点参数与本次请求不同；内容已变更时请使用新 request_id');return d}
 // Each request gets an immutable recovery key; editing another window never overwrites it.
 return api('save_paper_delivery_draft',{paper_id:paperId,draft_key:key,expected_revision:d.revision,request_id:'retain-'+args.request_id,reason:'正式保存前保留拟写参数以支持失败恢复',data:{step,tool,arguments:args,status:'PENDING'}});
}
export async function loadPaperDraft(paperId:string,key:string){return api('read_paper_delivery_draft',{paper_id:paperId,draft_key:key})}
