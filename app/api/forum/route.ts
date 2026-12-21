import {env} from 'cloudflare:workers';
import {authenticate,bodyJson,errorResponse,json,webAction,type Runtime} from '@/lib/forum';
import {wakeAfterForumRequest} from '@/lib/auto-translation-driver';
import {retainAfterDisconnect} from '@/lib/worker-lifetime';

export const dynamic='force-dynamic';

export async function POST(req:Request){
 try{
  const e=env as unknown as Runtime;
  const actor=await authenticate(req,e,'web'),body=await bodyJson(req);
  const started=Date.now(),operation=webAction(e,actor,body.action,body.input??{},req);
  const translationStep=['openai_translation_advance','openai_translation_prepare'].includes(body.action);
  const result=await (translationStep?retainAfterDisconnect(operation):operation);
  if(translationStep)console.info(JSON.stringify({event:'TRANSLATION_STEP_FINISHED',action:body.action,elapsed_ms:Date.now()-started,state:result?.run?.state??null,remaining:result?.counts?.pending??null}));
  wakeAfterForumRequest(e,req);
  return result instanceof Response?result:json(result);
 }catch(error){return errorResponse(error)}
}
