import {getChatGPTAccess} from '../chatgpt-auth';
import AccessIssue from '@/components/access-issue';
import PaperReadingWindow from '@/components/paper-reading-window';
export const dynamic='force-dynamic';
export default async function ReaderPage(){
 const access=await getChatGPTAccess();
 if(!access.user)return <AccessIssue code={access.code}/>;
 return <PaperReadingWindow/>;
}
