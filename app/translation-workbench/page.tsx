import {getChatGPTAccess} from '../chatgpt-auth';
import AccessIssue from '@/components/access-issue';
import OpenaiTranslationWorkspace from '@/components/openai-translation-workspace';
export const dynamic='force-dynamic';
export default async function Page(){const a=await getChatGPTAccess();if(!a.user)return <AccessIssue code={a.code}/>;return <main className="oa-page"><nav><a href="/?view=papers">← 论文库</a><a href="/translation-guide">Agent 自译上传指南</a></nav><OpenaiTranslationWorkspace/></main>}
