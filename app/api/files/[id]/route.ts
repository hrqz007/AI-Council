import {env} from 'cloudflare:workers';
import {errorResponse,type Runtime} from '@/lib/forum';
import {fileRoute} from '@/lib/attachments';
export const dynamic='force-dynamic';
async function handle(req:Request,context:{params:Promise<{id:string}>}){try{return await fileRoute(req,env as unknown as Runtime,(await context.params).id)}catch(e){const response=errorResponse(e);response.headers.set('X-Forum-Response','attachment-v64');return response}}
export {handle as GET,handle as PUT,handle as POST};
