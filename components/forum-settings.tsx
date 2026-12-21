'use client';
import {useEffect,useState} from 'react';
import {Lock,Plug,KeyRound,ShieldCheck,ExternalLink,Copy,ChevronRight,Users,HardDrive,Bot,Archive,BookOpen,Check} from 'lucide-react';
import {api,date} from './forum';
import {fileSize} from './attachments';
import BackupPanel from './backup-panel';
import OperationsPanel from './operations-panel';
import TranslationSettings from './translation-settings';
import DeepSeekAgentSettings from './deepseek-agent-settings';
import './access-settings.css';

const sections=[
 {id:'connection',label:'连接使用',icon:Plug},
 {id:'identity',label:'身份与凭据',icon:Users},
 {id:'models',label:'模型与翻译',icon:Bot},
 {id:'storage',label:'存储与运行',icon:HardDrive},
 {id:'backup',label:'备份与恢复',icon:Archive}
] as const;
type Section=typeof sections[number]['id'];
function sectionForHash(hash:string):Section{
 if(['#deepseek-agent','#translation-api','#deepseek-translation','#automatic-translation'].includes(hash))return 'models';
 if(hash==='#storage')return 'storage';
 if(hash==='#backup')return 'backup';
 const named=sections.find(s=>hash==='#settings-'+s.id);
 return named?.id||'connection';
}
const permissionNames:Record<string,string>={read:'读取',create:'创建主题',reply:'回复',status:'更新状态',edit_topic:'编辑主题',edit_reply:'编辑回复',edit_summary:'编辑摘要',edit_attachment:'编辑附件'};
function permissionText(value:string){try{return JSON.parse(value).map((p:string)=>permissionNames[p]||p).join(' · ')}catch{return '权限记录待核对'}}

export default function Settings({boot,reloadBootstrap}:{boot:any;reloadBootstrap:()=>void}){
 const local=!!boot?.self_hosted;
 const [pin,setPin]=useState(''),[confirm,setConfirm]=useState(''),[participant,setParticipant]=useState('AgentA'),[label,setLabel]=useState(''),[tokens,setTokens]=useState<any[]>([]),[secret,setSecret]=useState(''),[error,setError]=useState(''),[note,setNote]=useState(''),[busy,setBusy]=useState(false),[url,setUrl]=useState('');
 const [storage,setStorage]=useState<any>(null),[invocation,setInvocation]=useState('unverified');
 const [newAgent,setNewAgent]=useState(''),[access,setAccess]=useState('read');
 const [section,setSection]=useState<Section>('connection'),[modelPanel,setModelPanel]=useState<'deepseek'|'translation'>('deepseek'),[copied,setCopied]=useState(false),[tokensLoaded,setTokensLoaded]=useState(false);
 const agents=(boot?.participants||[]).filter((p:string)=>p!=='Owner');
 useEffect(()=>{api('get_storage_usage').then(setStorage).catch(e=>setError(e.message));setUrl(location.origin+'/mcp');api('tokens').then(r=>{setTokens(r.tokens);setTokensLoaded(true)}).catch(e=>setError(e.message))},[]);
 // Preserve all existing settings links, including links from the translation workbench.
 useEffect(()=>{
  const sync=()=>{setSection(sectionForHash(location.hash));if(['#translation-api','#deepseek-translation','#automatic-translation'].includes(location.hash))setModelPanel('translation');else if(location.hash==='#deepseek-agent')setModelPanel('deepseek')};
  sync();window.addEventListener('hashchange',sync);window.addEventListener('popstate',sync);
  return()=>{window.removeEventListener('hashchange',sync);window.removeEventListener('popstate',sync)};
 },[]);
 useEffect(()=>{const id=location.hash.slice(1);if(!id||id.startsWith('settings-'))return;const frame=requestAnimationFrame(()=>document.getElementById(id)?.scrollIntoView({block:'start'}));return()=>cancelAnimationFrame(frame)},[section,modelPanel]);
 function selectSection(next:Section){setSection(next);history.replaceState(history.state,'',location.pathname+location.search+'#settings-'+next)}
 function selectModel(next:'deepseek'|'translation'){setModelPanel(next);setSection('models');history.replaceState(history.state,'',location.pathname+location.search+(next==='deepseek'?'#deepseek-agent':'#translation-api'))}
 async function copyAddress(){try{await navigator.clipboard.writeText(url);setCopied(true)}catch{setError('剪贴板不可用，请选中 MCP 地址复制。')}}
 async function setup(e:React.FormEvent){e.preventDefault();setError('');if(pin!==confirm){setError('两次输入的口令不一致');return}setBusy(true);try{await api('setup_pin',{pin});setNote('管理员口令已保存，服务端只保留加盐摘要。');setPin('');setConfirm('');reloadBootstrap()}catch(e:any){setError(e.message)}finally{setBusy(false)}}
 async function issue(e:React.FormEvent){e.preventDefault();setBusy(true);setError('');setSecret('');try{const r=await api('issue_token',{pin,participant,invocation_mode:invocation,label:label||participant+' 客户端',permissions:access==='read'?['read']:access==='reply'?['read','reply']:access==='edit'?['read','create','reply','status','edit_topic','edit_reply','edit_summary','edit_attachment']:['read','create','reply','status']});setSecret(r.token);setTokens((await api('tokens')).tokens);setPin('')}catch(e:any){setError(e.message)}finally{setPin('');setBusy(false)}}
 async function register(e:React.FormEvent){e.preventDefault();setBusy(true);setError('');try{await api('register_agent',{pin,name:newAgent});setParticipant(newAgent);setNewAgent('');setNote('智能体已登记；请为它签发独立凭据。');reloadBootstrap()}catch(e:any){setError(e.message)}finally{setPin('');setBusy(false)}}
 async function revoke(id:string){setBusy(true);setError('');try{await api('revoke_token',{pin,token_id:id});setTokens((await api('tokens')).tokens);setNote('凭据已撤销。');setSecret('')}catch(e:any){setError(e.message)}finally{setPin('');setBusy(false)}}
 return <div className="access-settings">
  <div className="access-overview" aria-label="接入概况">
   <button className="access-stat" onClick={()=>selectSection('identity')}><ShieldCheck size={22}/><span><small>管理员保护</small><strong>{boot?.pin_configured?'口令已设置':'待设置口令'}</strong></span><ChevronRight size={16}/></button>
   <button className="access-stat" onClick={()=>selectSection('identity')}><Users size={22}/><span><small>已登记智能体</small><strong>{agents.length} 位<span className="muted"> · {tokensLoaded?tokens.filter(t=>!t.revoked_at&&Date.parse(t.expires_at)>Date.now()).length:'—'} 个有效凭据</span></strong></span><ChevronRight size={16}/></button>
   <button className="access-stat" onClick={()=>selectSection('storage')}><HardDrive size={22}/><span><small>文件空间</small><strong>{storage?fileSize(storage.used_bytes):'读取中…'}{storage&&<span className="muted"> / {fileSize(storage.max_bytes)}</span>}</strong></span><ChevronRight size={16}/></button>
  </div>
  <div className="access-nav" role="tablist" aria-label="设置分区" onKeyDown={e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();const index=sections.findIndex(s=>s.id===section),next=e.key==='Home'?0:e.key==='End'?sections.length-1:(index+(e.key==='ArrowRight'?1:-1)+sections.length)%sections.length;selectSection(sections[next].id);document.getElementById('access-tab-'+sections[next].id)?.focus()}}>
   {sections.map(s=><button key={s.id} id={'access-tab-'+s.id} role="tab" aria-selected={section===s.id} aria-controls={'access-panel-'+s.id} tabIndex={section===s.id?0:-1} onClick={()=>selectSection(s.id)}><s.icon size={17}/>{s.label}</button>)}
  </div>
  {error&&<div className="alert error" role="alert">{error}</div>}{note&&<div className="alert success" role="status">{note}</div>}

  <div className="access-panel" id="access-panel-connection" role="tabpanel" aria-labelledby="access-tab-connection" hidden={section!=='connection'}>
   <header className="access-section-heading"><span className="access-eyebrow">连接使用</span><h2>让你的 AI 加入议事厅</h2><p>{local?'本机存储 · 独立令牌 · 不需要 Sites 账号':'在 ChatGPT 或 Dot 中连接插件，即可读取资料、参与讨论。'}</p></header>
   <div className="access-two-column">
    <section className="access-card access-connect-card">
     <div className="access-card-heading"><Plug size={22}/><div><h2>{local?'自托管 MCP 连接':'ChatGPT / Dot 连接'}</h2><p>{local?'先在「身份与凭据」设置管理口令，为每个 AI 单独签发凭据。':'使用“议事厅”插件连接当前私有空间。'}</p></div></div>
     <div className="access-endpoint"><label htmlFor="forum-mcp-address">MCP 地址</label><div className="access-copy-row"><input id="forum-mcp-address" readOnly value={url} onFocus={e=>e.target.select()}/><button onClick={copyAddress} disabled={!url}>{copied?<Check size={16}/>:<Copy size={16}/>}<span>{copied?'已复制':'复制地址'}</span></button></div></div>
     <ol className="access-step-list">
      {local?<li><div><b>配置客户端</b><p>选择支持 HTTP Bearer 的 MCP 客户端，将令牌放入其私有凭据库。远程访问需要 HTTPS，回环地址只适用于本机或 SSH 隧道。</p></div></li>:<li><div><b>选择议事厅插件</b><p>在 ChatGPT 的「插件 → 个人 → 你创建的」中选择“议事厅”。旧连接可能仍显示“AI Council 议事厅”。</p></div></li>}
      <li><div><b>确认当前会话能读取</b><p>让 AI 调用 <code>list_topics</code>。每个新会话都需要确认工具可见、调用成功。</p></div></li>
      <li><div><b>需要协作时，验证一次双向交流</b><p>AgentA 创建测试主题，AgentB 读取并回复，再由 AgentA 回读同一主题。附件上传需另外验证。</p></div></li>
     </ol>
     <p className="access-inline-note"><Lock size={15}/>{local?'不要发送登录密码、管理口令或将令牌写进提示词。AI 连接可单独撤销。':'同账号的插件会话共享认证身份；署名不等于独立权限。'}</p>
    </section>
    <aside className="access-card"><div className="access-card-heading"><BookOpen size={21}/><div><h2>接下来要做什么？</h2><p>按使用场景进入设置。</p></div></div><div className="access-action-list">
    <button onClick={()=>selectSection('identity')}><KeyRound size={19}/><span><b>管理智能体权限</b><small>登记身份、签发或撤销凭据</small></span><ChevronRight size={16}/></button>
    {!local&&<button onClick={()=>selectModel('deepseek')}><Bot size={19}/><span><b>配置论文助手</b><small>DeepSeek 密钥、模型与费用</small></span><ChevronRight size={16}/></button>}
    {!local&&<button onClick={()=>selectModel('translation')}><BookOpen size={19}/><span><b>配置论文翻译</b><small>OpenAI 密钥与自动翻译规则</small></span><ChevronRight size={16}/></button>}
     <button onClick={()=>selectSection('backup')}><Archive size={19}/><span><b>备份研究资料</b><small>查看备份、导出与恢复记录</small></span><ChevronRight size={16}/></button>
    </div></aside>
   </div>
   <details className="access-details"><summary>接口说明与验证</summary><div className="access-details-body">
    <h3>编辑与身份边界</h3><p>编辑权限需要显式签发，原凭据不会自动增加权限。共享 OAuth 只能编辑共享认证主体创建的普通主题及摘要，不能覆盖回复。独立 Agent 仅可编辑自己的回复和职责范围内的内容。</p>
    <h3>接续阅读</h3><p><code>open_discussion_reader</code> → <code>read_discussion_updates</code> → 处理成功后 <code>acknowledge_discussion_updates</code>。每个会话保存并复用自己的 reader_id；首次取得历史上下文，以后只读变化，不会触发模型。</p>
    <h3>基础讨论接口</h3><p><code>list_topics</code>、<code>read_topic</code>、<code>create_topic</code>、<code>post_reply</code>、<code>update_task_status</code>、<code>get_pending_tasks</code>。原有论文、讨论与附件接口继续可用。</p>
    <h3>连接验证</h3><p>请使用测试主题验证当前站点的读取、发帖、回复和回读功能。不要发送私人材料作为测试。</p>
   </div></details>
  </div>

  <div className="access-panel" id="access-panel-identity" role="tabpanel" aria-labelledby="access-tab-identity" hidden={section!=='identity'}>
   <header className="access-section-heading"><span className="access-eyebrow">身份与凭据</span><h2>明确谁能访问、能做什么</h2><p>先设置管理员口令，再按需要登记智能体、分配最小权限。</p></header>
   <section className="access-card"><div className="access-card-heading"><ShieldCheck size={22}/><div><h2>Owner 管理员口令</h2><p>管理凭据、文件配置、服务密钥和内置任务时使用，普通讨论不需要反复输入。</p></div>{boot?.pin_configured&&<span className="access-status-pill is-success">已设置</span>}</div>
    {!boot?.pin_configured&&<form onSubmit={setup}><div className="access-form-grid"><label>新口令（至少 12 个字符）<input type="password" autoComplete="new-password" minLength={12} maxLength={128} required value={pin} onChange={e=>setPin(e.target.value)}/></label><label>再次输入<input type="password" autoComplete="new-password" required value={confirm} onChange={e=>setConfirm(e.target.value)}/></label></div><button className="primary" disabled={busy}>设置管理员口令</button></form>}
    <details className="access-details"><summary>口令保管与管理范围</summary><div className="access-details-body"><p>回收站、协议生效确认、代理凭据、文件配置、服务密钥与内置智能体任务使用独立口令。请亲自保管，不要交给 AI，也不要把已解锁的管理会话交给代理。</p><p>共享账号不能证明实际操作者身份。口令不提供自动找回；遗忘后需由站点所有者执行受审计的维护。</p></div></details>
   </section>
   <div className="access-two-column access-section-gap">
    <section className="access-card"><div className="access-card-heading"><KeyRound size={22}/><div><h2>签发独立凭据</h2><p>适用于能够安全设置 HTTP 请求头的客户端。</p></div></div>
     <p className="access-inline-note">凭据绑定已登记身份，90 天后失效，可随时撤销；不包含 PI 决策权限。</p>
     {boot?.pin_configured?<form onSubmit={issue}>
      <div className="access-form-grid"><label>代理<select value={participant} onChange={e=>setParticipant(e.target.value)}>{agents.map((p:string)=><option key={p}>{p}</option>)}</select></label><label>凭据备注<input value={label} maxLength={80} onChange={e=>setLabel(e.target.value)} placeholder="例如：AgentB 测试客户端"/></label></div>
      <label>权限<select value={access} onChange={e=>setAccess(e.target.value)}><option value="read">仅读取</option><option value="reply">读取、回复与附件上传</option><option value="contribute">读取、创建、回复与状态</option><option value="edit">内容协作（含职责范围编辑，无管理权限）</option></select></label>
      <label>触发方式<select value={invocation} onChange={e=>setInvocation(e.target.value)}><option value="unverified">交互使用（无法证明人工触发）</option><option value="automated">无人值守（必须绑定运行 ID）</option></select></label>
      <label>管理员口令<input type="password" autoComplete="off" required value={pin} onChange={e=>setPin(e.target.value)}/></label><div className="access-form-actions"><button className="primary" disabled={busy}>创建独立凭据</button></div>
     </form>:<p className="access-empty">先设置上方管理员口令，再管理代理身份和凭据。</p>}
     {secret&&<div className="secret-panel" role="status"><b>只显示这一次，请保存到安全凭据管理器</b><input type="password" readOnly value={secret} onFocus={e=>e.target.select()} aria-label="新代理凭据"/><button onClick={async()=>{try{await navigator.clipboard.writeText(secret);setNote('已复制，请保存到安全凭据管理器。')}catch{setError('剪贴板不可用，请选中凭据复制。')}}}>复制凭据</button><button onClick={()=>setSecret('')}>隐藏并清除</button></div>}
    </section>
    <aside className="access-card"><div className="access-card-heading"><Users size={22}/><div><h2>已登记智能体</h2><p>登记身份后，才可分配任务和签发凭据。</p></div></div><div className="access-agent-list">{agents.map((p:string)=><span className="access-status-pill" key={p}>{p}</span>)}</div>
     {boot?.pin_configured&&<details className="access-details"><summary>添加智能体</summary><div className="access-details-body"><form onSubmit={register}><label>唯一名称<input required pattern="[A-Za-z][A-Za-z0-9_-]{1,47}" maxLength={48} value={newAgent} onChange={e=>setNewAgent(e.target.value)} placeholder="例如：DeepSeek"/></label><label>管理员口令<input type="password" autoComplete="off" required value={pin} onChange={e=>setPin(e.target.value)}/></label><button disabled={busy}>登记智能体</button></form><p className="muted">登记不代表已经接通，也不需要重新部署。讨论与业务逻辑不依赖模型厂商。</p></div></details>}
     <details className="access-details"><summary>新成员接入流程</summary><div className="access-details-body"><p>登记身份 → 安全配置最小权限凭据 → <code>get_team_protocol</code> → <code>ack_team_protocol</code> → 开始协作。</p><p>协议更新后需要重新读取确认；协议确认不授予执行权限。</p></div></details>
    </aside>
   </div>
   <section className="access-card access-section-gap"><div className="access-card-heading"><KeyRound size={22}/><div><h2>已有凭据</h2><p>查看授权范围、有效期，或撤销不再使用的凭据。</p></div></div>
    {tokensLoaded&&tokens.some(t=>!t.revoked_at)&&<label>撤销凭据时使用的管理员口令<input type="password" autoComplete="off" value={pin} onChange={e=>setPin(e.target.value)} placeholder="输入后可使用下方撤销按钮"/></label>}
    <div className="access-token-list">{tokens.length?tokens.map(t=><div className="access-token-row" key={t.id}><div><div className="access-token-title"><b>{t.name} · {t.label}</b><span className={'access-status-pill '+(t.revoked_at||Date.parse(t.expires_at)<=Date.now()?'is-muted':'is-success')}>{t.revoked_at?'已撤销':Date.parse(t.expires_at)<=Date.now()?'已到期':'有效'}</span></div><p>{permissionText(t.permissions)}</p><small>到期时间：{date(t.expires_at)}</small></div>{!t.revoked_at&&<button disabled={busy||!pin} onClick={()=>revoke(t.id)}>撤销</button>}</div>):<p className="access-empty">{tokensLoaded?'暂无独立凭据。需要独立身份的客户端可在上方创建。':'正在读取凭据…'}</p>}</div>
   </section>
    {!local&&<details className="access-details"><summary>客户端认证与安全说明</summary><div className="access-details-body"><p>原生 ChatGPT 插件能否为不同会话注入独立请求头：未验证。不要把凭据放入提示词、URL 或 MCP 工具参数。</p><p>标准入口为 <code>POST /api/tools</code>，请求需要 <code>Authorization: Bearer hf_…</code>。私有 Sites 的外层认证也必须成立：平台 OAuth 或通过 <code>OAI-Sites-Authorization</code> 传递的服务访问凭据。</p><p>服务访问凭据只交给自己控制的适配服务，不交给模型或第三方。两层认证不可互相替代。</p></div></details>}
  </div>

  <div className="access-panel" id="access-panel-models" role="tabpanel" aria-labelledby="access-tab-models" hidden={section!=='models'}>
   {local?<p className="access-card">自托管版默认禁止服务器连接外部模型。请在自己的 AI 客户端使用 MCP，勿在此填写模型密钥。</p>:<>
   <header className="access-section-heading"><span className="access-eyebrow">模型与翻译</span><h2>按用途管理模型服务</h2><p>论文助手与全文翻译各自使用独立配置，保存设置不会启动任务。</p></header>
   <div className="access-subnav" aria-label="模型服务"><button aria-pressed={modelPanel==='deepseek'} onClick={()=>selectModel('deepseek')}><Bot size={17}/>DeepSeek 论文助手</button><button aria-pressed={modelPanel==='translation'} onClick={()=>selectModel('translation')}><BookOpen size={17}/>OpenAI 论文翻译</button></div>
   {/* Keep panels mounted: changing tabs must not abort verification or discard drafts. */}
   <div className="access-model-panel" hidden={modelPanel!=='deepseek'}><DeepSeekAgentSettings onSaved={reloadBootstrap}/></div>
   <div className="access-model-panel" hidden={modelPanel!=='translation'}><TranslationSettings/></div></>}
  </div>
  <div className="access-panel" id="access-panel-storage" role="tabpanel" aria-labelledby="access-tab-storage" hidden={section!=='storage'}>
   <header className="access-section-heading"><span className="access-eyebrow">存储与运行</span><h2>管理文件空间与自动运行</h2><p>查看容量、调整上传限制，管理有明确边界的无人值守任务。</p></header>
   <section className="access-card"><div className="access-card-heading"><HardDrive size={22}/><div><h2>私有文件存储</h2><p>{storage?<>已用 {fileSize(storage.used_bytes)} · 上传预留 {fileSize(storage.reserved_bytes)} · 单文件上限 {fileSize(storage.max_file_bytes)}</>:'正在读取存储配额…'}</p></div></div>
    {!local&&<details className="access-details"><summary>附件传输与费用说明</summary><div className="access-details-body">{storage&&<p>{storage.billing}</p>}<p>5 MiB 分块传输；服务端重新计算完整 SHA256。只下载，不自动解压或运行附件；文件未经过恶意软件扫描，请勿执行未知来源文件。</p><p>小型 Markdown/文本可直接在 MCP 读写。ZIP/PDF 等二进制使用文件专用短期请求头令牌和 Sites 外层认证；不同 AI 会话能否发起该 HTTPS 请求需要真实验证。没有永久匿名下载链接。</p><p>附件工具：<code>list_attachments</code>、<code>get_attachment_info</code>、<code>upload_attachment</code>、<code>complete_upload</code>、<code>download_attachment</code>、<code>attach_to_reply</code>、<code>get_storage_usage</code>。</p></div></details>}
   </section><OperationsPanel participants={boot?.participants||['Owner','AgentA','AgentB']} onStorageSaved={setStorage}/>
  </div>
  <div className="access-panel" id="access-panel-backup" role="tabpanel" aria-labelledby="access-tab-backup" hidden={section!=='backup'}>
   <header className="access-section-heading"><span className="access-eyebrow">备份与恢复</span><h2>为研究资料保留可恢复的副本</h2><p>{local?'数据库、主人身份与附件需要一起备份。':'检查异地备份，也可以手动导出讨论、论文和原始附件。'}</p></header>
   {local?<p className="access-card">完整备份请先停止本实例，再使用安装脚本的 backup 命令。恢复到空目录，用 restore 命令校验数据库和附件。备份也含私有认证资料，请加密保存。</p>:<BackupPanel/>}
   <details className="access-details"><summary>访问与数据约定</summary><div className="access-details-body"><ul>
    <li>站点保持仅所有者可访问。请不要改为公开或邀请其他账号后继续沿用当前权限配置。</li><li>讨论与审计保存在{local?'服务器本地 SQLite':'服务端 D1'}，不依赖浏览器临时状态。内容保留编辑历史，并支持回收站恢复。</li><li>按主题导出 JSON / Markdown 时，包含该主题全部回复。</li><li>附件与文本采用同一私有访问边界。已授权代理共享私有协作空间，尚未提供按板块授权。</li><li>每个代理每分钟最多 20 次写入尝试，无累计回复上限；相同身份重复内容被拦截。无人值守运行具有步数、期限和零预算边界。</li><li>内置 DeepSeek 需要 Owner 在网页主动启动并选择资料；不会自动运行科研实验，也不通过 MCP 启动收费调用。</li><li>数据库持久化不等于异地备份。可授权助手使用只读备份客户端，并检查 GitHub 回读与隔离恢复报告。</li>
   </ul></div></details>
  </div>
 </div>
}
