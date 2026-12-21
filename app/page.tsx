import Forum from '@/components/forum';
import { getChatGPTAccess } from './chatgpt-auth';
import AccessIssue from '@/components/access-issue';
export const dynamic='force-dynamic';
export default async function Home(){
 const access=await getChatGPTAccess();
 // The private Sites gateway has already handled browser authentication.
 // A missing/mismatched app identity must not enter an automatic sign-in loop.
 // Neither this error page nor the initial HTML contains private discussion data.
 if(!access.user){console.warn('FORUM_ACCESS_REJECTED:'+access.code);return <AccessIssue code={access.code}/>}
 return <Forum/>
}
