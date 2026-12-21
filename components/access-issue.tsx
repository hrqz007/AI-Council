import type { AccessCode } from '@/app/chatgpt-auth';

const messages:Record<Exclude<AccessCode,'OK'>,string>={
 IDENTITY_MISSING:'网站没有收到完整的 ChatGPT 登录信息。',
 OWNER_MISMATCH:'当前浏览器传来的账号身份与创建论坛的账号不匹配。',
 IDENTITY_INCOMPLETE:'平台已经传来部分身份信息，但论坛还不能安全确认账号。'
};

export default function AccessIssue({code}:{code:AccessCode}){
 return <main className="access-screen"><section className="access-card" aria-labelledby="access-title">
  <span className="brand-mark" aria-hidden="true">C</span>
  <p className="access-kicker">议事厅 · 私有站点</p>
  <h1 id="access-title">暂时无法确认访问身份</h1>
  <p>{code==='OK'?'请重新验证登录状态。':messages[code]}</p>
  <ol><li>在当前浏览器打开 ChatGPT，确认使用创建论坛时的同一个账号。</li><li>回到本页面，点击“重新进入论坛”。不同浏览器的登录状态不会自动共享。</li><li>如果仍出现此提示，请将下方诊断码发给我继续排查。</li></ol>
  <div className="access-actions"><a className="access-primary" href="/" target="_top">重新进入论坛</a><a href="https://chatgpt.com/sites" target="_top">打开 ChatGPT 站点管理</a></div>
  <p className="access-code">诊断码：<code>{code}</code></p>
  <p className="muted">网页访问使用 ChatGPT 账号，不需要先安装 AI 插件。Owner 的审批口令是在成功进入论坛后另行设置的。</p>
 </section></main>
}
