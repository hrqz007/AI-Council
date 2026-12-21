'use client';
import {READING_LABELS} from '@/lib/paper-contracts';
import {INDEX_LABELS} from '@/lib/paper-index-contracts';
import {useState} from 'react';
import {ArrowRight,ChevronDown} from 'lucide-react';
import type {IndexLocation} from '@/lib/paper-index-navigation';
import {IndexHistory,Pager} from './paper-index-controls';

type Props={data:any;overview:any;location:IndexLocation;onNavigate:(patch:Partial<IndexLocation>,target?:number|string)=>void;onOpenCard:(id:string)=>void;onEdit:(route:any)=>void};
export default function PaperRouteDirectory({data,overview,location:s,onNavigate,onOpenCard,onEdit}:Props){
 const [customGroup,setCustomGroup]=useState('');
 const majorIds: string[]=overview?.major_routes?.map((r:any)=>r.id)||[];
 const positions=new Map(majorIds.map((id,i)=>[id,i]));
 const rows=[...(data?.routes||[])].sort((a,b)=>(positions.get(a.id)??999)-(positions.get(b.id)??999));
 const groupOrder=new Map<string,number>();for(const r of overview?.major_routes||[]){const name=r.group||'未分组';if(!groupOrder.has(name))groupOrder.set(name,groupOrder.size)}
 const groups=[...(data?.groups||[])].sort((a,b)=>(groupOrder.get(a.name)??999)-(groupOrder.get(b.name)??999));
 const total=data?.collection_total??overview?.routes?.active;
 const selectGroup=(group:string)=>onNavigate({group,routeOffset:0},'route-map');
 const selectRoute=(id:string)=>onNavigate({route:id,queue:'',kind:'',offset:0},'short-cards');
 return <section id="route-map" className="route-directory" aria-labelledby="route-directory-heading">
  <header className="directory-heading">
   <div><span className="eyebrow">研究路线总目录</span><h2 id="route-directory-heading"><strong>{total??'…'}</strong> 条路线<span className="directory-group-total"> / {data?.group_total??'…'} 个分组</span></h2><p>先看每条路线研究什么，再进入相关论文。</p></div>
   <a href="#short-cards" className="directory-paper-link">直接浏览论文 <ArrowRight size={15}/></a>
  </header>
  <nav className="directory-groups" aria-label="按路线分组浏览">
   <button type="button" aria-pressed={!s.group} onClick={()=>selectGroup('')}>全部路线 <b>{total??'…'}</b></button>
   {groups.map(g=><button key={g.name} type="button" aria-pressed={s.group===g.name} onClick={()=>selectGroup(g.name)}>{g.name}<b>{g.route_count}</b></button>)}
  </nav>
  {data?.groups_truncated&&<details className="directory-more-groups"><summary>按更多分组名称定位</summary><form onSubmit={e=>{e.preventDefault();selectGroup(customGroup.trim())}}><input aria-label="其他分组名称" value={customGroup} onChange={e=>setCustomGroup(e.target.value)} placeholder="输入完整分组名称"/><button>查看分组</button></form></details>}
  <div className="directory-result-line" aria-live="polite"><span>{s.group?`${s.group} · ${data?.total??'…'} 条路线`:'每张卡片介绍一条路线'}{s.group&&<button onClick={()=>selectGroup('')}>返回全部路线</button>}</span><small>一篇论文可属于多条路线</small></div>
  <div className="route-catalog-grid">
   {rows.map(r=>{
    const internal=r.counts?.internal_reports>0&&!r.counts?.external_papers&&!r.counts?.unclassified;
    return <article key={r.id} className={'route-catalog-card'+(s.route===r.id?' selected':'')+(internal?' internal-route':'')}>
     <div className="route-catalog-meta"><span>{r.data.group||'未分组'}</span><span>{r.paper_count} 份资料</span></div>
     <button type="button" className="route-catalog-title" onClick={()=>selectRoute(r.id)}><h3>{r.data.title}</h3><ArrowRight size={17}/></button>
     <p className="route-catalog-description">{r.data.description||r.data.problem||'这条路线的简介尚待补充。'}</p>
     <footer className="route-catalog-footer"><span>{internal?'内部报告 · 辅助理解':`${r.counts?.external_papers??0} 篇外部论文`}{!internal&&r.counts?.internal_reports>0?` · ${r.counts.internal_reports} 份内部报告`:''}{r.counts?.unclassified>0?` · ${r.counts.unclassified} 条待分类`:''}</span><button type="button" onClick={()=>selectRoute(r.id)}>查看论文</button></footer>
     <details className="route-catalog-details"><summary><span>代表论文与路线详情</span><ChevronDown size={14}/></summary>
      {r.data.problem&&<p><b>主要问题：</b>{r.data.problem}</p>}{r.data.boundaries&&<p><b>相近路线边界：</b>{r.data.boundaries}</p>}{r.data.aliases?.length>0&&<p><b>同义名称：</b>{r.data.aliases.join(' · ')}</p>}
      {r.related_routes?.length>0&&<div className="concept-links"><small>概念相关</small>{r.related_routes.map((x:any)=><button key={x.id} onClick={()=>selectRoute(x.id)}>{x.title}</button>)}</div>}
      <RepresentativeList title="代表外部论文" rows={r.representatives_by_kind?.external||[]} open={onOpenCard}/>
      <RepresentativeList title="内部参考报告（非外部证据）" rows={r.representatives_by_kind?.internal||[]} open={onOpenCard} internal/>
      <RepresentativeList title="来源类别待核" rows={r.representatives_by_kind?.unknown||[]} open={onOpenCard}/>
      {!r.representative_papers?.length&&<p className="muted">代表论文待本篇精读者或路线维护者核验指定</p>}
      <details className="route-maintenance"><summary>维护与历史</summary><p>{r.maintenance_reasons?.join('；')||'学术证据按原文核对。'}</p><code>{r.id}</code>{data.can_edit&&<button onClick={()=>onEdit(r)}>维护这条路线</button>}<IndexHistory kind="paper_route" id={r.id}/></details>
     </details>
    </article>;
   })}
  </div>
  {!data?<p role="status">正在读取路线目录…</p>:data.total===0?<p className="empty">这个分组暂无路线。可返回全部路线继续浏览。</p>:null}
  {data&&(s.routeOffset>0||data.next_offset!==null)&&<Pager data={data} offset={s.routeOffset} size={12} setOffset={routeOffset=>onNavigate({routeOffset},'route-map')}/>}
  <p className="directory-evidence-note">分组表示研究主题相近，不代表引用或方法继承关系。内部报告单独标注。</p>
 </section>;
}
function RepresentativeList({title,rows,open,internal=false}:{title:string;rows:any[];open:(id:string)=>void;internal?:boolean}){
 if(!rows.length)return null;
 return <div className={internal?'representative-internal':'representative-external'}><h4>{title}</h4>{rows.map(r=><div className="representative-item" key={r.id}><button onClick={()=>open(r.id)}>{r.title_zh||r.title}</button><p>{r.contribution||'一句话贡献待补录'}</p><small>精读：{(READING_LABELS as any)[r.reading_state]||'未知'} · 短卡：{INDEX_LABELS[r.curation_state]||'待补录'}{r.card_fields_missing?'（正文有缺项）':''} · 负责人：{r.reader||'未指定'}</small><p><a href={'/?paper='+r.id+'&tab=delivery'}>交付检查</a></p></div>)}</div>;
}
