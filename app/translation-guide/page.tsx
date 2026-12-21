import {getChatGPTAccess} from '../chatgpt-auth';
import AccessIssue from '@/components/access-issue';
import {translationWorkflow} from '@/lib/translation-workflow';
export const dynamic='force-dynamic';
export default async function TranslationGuide(){
 const access=await getChatGPTAccess();if(!access.user)return <AccessIssue code={access.code}/>;
 return <main style={{maxWidth:880,margin:'40px auto',padding:'0 24px',lineHeight:1.8}}>
  <a href="/">← 返回议事厅</a><h1>助手逐段对照翻译交付说明</h1>
  <p>系统提供原文编号和位置，助手完成翻译，阅读器负责排版与导出。此流程不调用 Qwen 或其他翻译 API。</p>
  <ol>{translationWorkflow.steps.map(step=><li key={step} style={{marginBottom:16}}>{step}</li>)}</ol>
  <h2>跨页句子如何处理</h2><p>分页用于定位和排版，句子可以跨页。先读取 source_context 中的相邻页正文和 continuations，将两侧片段结合理解，再按原 id、page、source 填写对应译文；不要把页眉、脚注、图注机械拼进正文，也不要把另一段的中文重复放入本段。系统连接是可核查的版面提示；仍有歧义或符号损坏时如实说明。</p>
  <h2>已有整页译文如何整理</h2><p>保留旧稿，按系统给出的每段英文逐一找到对应中文，另存一份逐段版。不要按字数平均分割，也不要复制整页中文到多个编号下。无法准确对应的段落由助手重新核对、补译。</p>
  <h2>完成标准</h2><p>回读结果显示“段落编号已对齐”，提交页的全部编号均已保存，并核对译文含义、公式及图表邻接关系。页面包含跨区图表时，会合并相关区域，保留图表完整性。未提交页面明确显示未上传，不自动付费补译。</p>
  <p>旧格式只保存页码，仍可阅读与导出，但会标注“按页对照，尚未逐段对齐”。系统不会将它自动宣称为逐段交付。</p>
  <h2>Agent 的入口</h2><p><code>read_paper</code> 返回的 <code>translation_workflow</code> 与本说明同步。工具列表中新增 <code>get_paper_translation_source</code>；如客户端缓存了旧工具列表，重新获取当前工具列表后继续。无需让 Owner 转发译文或技术参数。</p>
 </main>;
}
