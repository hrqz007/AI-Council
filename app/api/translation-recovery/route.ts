import {env} from 'cloudflare:workers';
import {errorResponse,type Runtime} from '@/lib/forum';
import {translationRecoveryEndpoint} from '@/lib/translation-recovery-endpoint';

export const dynamic='force-dynamic';

async function handle(req:Request){
 try{return await translationRecoveryEndpoint(env as unknown as Runtime,req)}
 catch(error){return errorResponse(error)}
}

export {handle as GET,handle as POST};
