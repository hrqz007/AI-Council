'use client';
import {useState} from 'react';
import {api,date} from './forum';
import AdminAction from './admin-action';
export default function TrashPanel(){const [data,setData]=useState<any>(null),[offset,setOffset]=useState(0),[error,setError]=useState('');
 async function load(page=0){try{setError('');const r=await api('list_trash',{offset:page});setData(r);setOffset(page)}catch(e:any){setError(e.message);setData(null)}}
 return <section><p>仅 Owner 独立验证后可以读取与恢复。内容至少保留 30 天；当前不自动清空、不永久删除，附件仍占用原存储配额。</p><AdminAction label="验证管理员身份并打开回收站" action="list_trash" input={{offset:0}} onSaved={()=>load()} confirmText="打开回收站"/>{error&&<div className="alert error">{error}</div>}{data&&<><div className="toolbar"><span>回收站共 {data.total} 项</span><button onClick={()=>load(offset)}>刷新</button><button onClick={async()=>{await api('lock_approval');setData(null)}}>锁定管理会话</button></div>{!data.items.length&&<div className="empty">回收站为空</div>}{data.items.map((r:any)=><article key={r.id} className="trash-item"><h3>{{topic:'主题 / 论文 / 经验帖',reply:'回复',attachment:'附件',paper_document:'精读 / 综合摘要'}[r.object_type as string]} · {r.label}</h3><code>{r.object_id}</code><p>删除于 {date(r.deleted_at)} · {r.deleted_by}</p><small>认证方式：{r.auth_method}</small><AdminAction label="恢复此项" action="restore_trash" input={{recycle_id:r.id}} onSaved={()=>load(offset)} confirmText="恢复资料"/></article>)}<div className="pagination"><button disabled={!offset} onClick={()=>load(Math.max(0,offset-30))}>上一页</button><button disabled={data.next_offset===null} onClick={()=>load(data.next_offset)}>下一页</button></div></>}</section>
}
