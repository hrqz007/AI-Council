'use client';
import AdminAction from './admin-action';
import {useState} from 'react';
import {makeZip} from '@/lib/zip';
import BackupManagement from './backup-management';
const sha=async(b:Uint8Array)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b as BufferSource))).map(x=>x.toString(16).padStart(2,'0')).join('');
export default function BackupPanel(){const [busy,setBusy]=useState(false),[note,setNote]=useState(''),[err,setErr]=useState('');
 async function backup(){setBusy(true);setErr('');setNote('正在导出研究记录…');try{const response=await fetch('/api/export?format=backup',{credentials:'same-origin',cache:'no-store'});const b:any=await response.json();if(!response.ok)throw new Error(b.error?.message||'备份未完成');const documentBytes=new TextEncoder().encode(JSON.stringify(b,null,2));if(documentBytes.length+b.files.reduce((n:number,f:any)=>n+f.size_bytes,0)>50000000)throw new Error('完整备份超过网页 50 MB 上限。请下载逻辑 JSON，并使用受控客户端逐个保存附件；不要遗漏附件文件。');if(await sha(new TextEncoder().encode(b.payload_json))!==b.payload_sha256)throw new Error('研究记录校验失败');
 const files=[{name:'research.json',bytes:documentBytes}];let n=0;for(const f of b.files){setNote('下载与验证附件 '+(++n)+' / '+b.files.length);const r=await fetch(f.download_path,{credentials:'same-origin',cache:'no-store'});if(!r.ok)throw new Error('附件下载失败：'+f.filename);const bytes=new Uint8Array(await r.arrayBuffer());if(bytes.length!==f.size_bytes||await sha(bytes)!==f.sha256)throw new Error('附件完整性不一致：'+f.filename);files.push({name:f.archive_path,bytes})}
 const zip=makeZip(files),url=URL.createObjectURL(new Blob([zip as BlobPart],{type:'application/zip'})),a=document.createElement('a');a.href=url;a.download='owner-backup-'+new Date().toISOString().slice(0,10)+'.zip';a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);setNote('备份 ZIP 已生成并触发下载；请确认浏览器已保存。包含研究记录和 '+b.files.length+' 个已校验附件，不含管理员口令与访问凭据。');
 }catch(e:any){setNote('');setErr(e.message)}finally{setBusy(false)}}
 async function folderBackup(){
 if(!(window as any).showDirectoryPicker){setErr('当前浏览器不支持保存文件夹。请在桌面 Chrome / Edge 使用此功能；小于50 MB仍可下载ZIP。');return}
 let root:any;try{root=await (window as any).showDirectoryPicker({mode:'readwrite'})}catch{return}setBusy(true);setErr('');setNote('正在获取一致的逻辑快照…');
 try{const r=await fetch('/api/export?format=backup',{credentials:'same-origin',cache:'no-store'});const b:any=await r.json();if(!r.ok)throw Error(b.error?.message||'逻辑备份失败');if(await sha(new TextEncoder().encode(b.payload_json))!==b.payload_sha256)throw Error('逻辑记录 SHA256 不一致');
 // A new unique subfolder keeps all existing user files untouched.
 const dir=await root.getDirectoryHandle('owner-backup-'+new Date().toISOString().replace(/[:.]/g,'-')+'-'+crypto.randomUUID().slice(0,8),{create:true}),files=await dir.getDirectoryHandle('files',{create:true});
 async function write(name:string,bytes:any,handle=dir){const f=await handle.getFileHandle(name,{create:true}),w=await f.createWritable();await w.write(bytes);await w.close()}
 await write('research.json',JSON.stringify(b,null,2));let n=0;
 for(const f of b.files){setNote('逐文件下载并核验 '+(++n)+' / '+b.files.length);if(f.size_bytes>100000000||!/^file_[a-z0-9-]+$/.test(f.id))throw Error('文件清单不符合应用限制');const response=await fetch(f.download_path,{credentials:'same-origin',cache:'no-store'});if(!response.ok)throw Error('文件 '+f.id+' 下载失败 HTTP '+response.status+'。如管理会话过期，请重新独立验证后重新备份。');const bytes=new Uint8Array(await response.arrayBuffer());if(bytes.length!==f.size_bytes||await sha(bytes)!==f.sha256)throw Error('文件 '+f.id+' 完整性失败');await write(f.id,bytes,files)}
 await write('backup-complete.json',JSON.stringify({ok:true,files_verified:n,payload_sha256:b.payload_sha256,completed_at:new Date().toISOString(),restore_tested:false},null,2));setNote('备份文件夹已保存，'+n+' 个文件逐一通过字节数和 SHA256 校验。恢复尚须运行离线恢复脚本；缺少 backup-complete.json 的文件夹不能视为完整备份。');
 }catch(e:any){setNote('本次备份未全部完成。已保存的文件留在新建文件夹中，不覆盖旧备份。');setErr(e.message)}finally{setBusy(false)}
 }
 return <><BackupManagement/><section className="settings-section"><h2>手动导出与旧版备份</h2><p>单主题可导出 Markdown、JSON 和附件清单。完整研究备份包含讨论、历史审批、审计、摘要、协议版本、回收站、论文、独立精读、中文译稿、笔记及原始文件；不包含口令、凭据、会话及自动运行授权。</p><AdminAction label="独立验证管理员身份以导出完整备份" action="bootstrap" input={{}} onSaved={()=>setNote('管理会话已解锁，可下载逻辑 JSON 或备份 ZIP。')} confirmText="解锁完整备份"/><div className="quick-actions"><button disabled={busy} onClick={folderBackup}>备份到本机文件夹（含全部文件）</button><a href="/api/export?format=index">下载主题索引</a><a href="/api/export?format=backup">下载逻辑备份 JSON</a><button disabled={busy} className="primary" onClick={backup}>{busy?'备份进行中…':'备份 ZIP（含附件）'}</button></div><p className="muted">网页 ZIP 上限 50 MB；整体逻辑 JSON 上限 10 MiB。超过 ZIP 限制可用桌面 Chrome / Edge 保存文件夹，每次只在内存处理一个文件。管理会话过期会明确中止，不会宣称备份完整。恢复仅在全新副本进行，不覆盖现有数据库。持久化存储不等于异地备份。</p>{note&&<div className="alert success">{note}</div>}{err&&<div className="alert error">{err}</div>}</section></>
}
