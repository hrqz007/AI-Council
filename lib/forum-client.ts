// Shared authenticated browser client; the standalone reader does not import the forum shell.
export async function api(action:string,input:any={},signal?:AbortSignal):Promise<any>{
 const r=await fetch('/api/forum',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,input}),cache:'no-store',signal});
 let b:any;try{b=await r.json()}catch{throw Object.assign(new Error('无法读取服务响应，请确认已经登录'),{status:r.status})}
 if(!r.ok||!b.ok)throw Object.assign(new Error(b.error?.message||'保存未获确认，请重试'),{status:r.status,code:b.error?.code,incident:b.error?.incident,details:b.error?.details,fields:b.error?.fields});if(action.startsWith('save_paper_')||['update_paper_reading','attach_to_reply','link_paper_attachment'].includes(action)){window.dispatchEvent(new Event('paper-data-changed'));try{localStorage.setItem('paper-data-changed',String(Date.now()))}catch{}}return b;
}
export const date=(s:string)=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).format(new Date(s));
