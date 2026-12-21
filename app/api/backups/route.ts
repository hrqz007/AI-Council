import {env} from 'cloudflare:workers';
import {backupRoute} from '@/lib/backups';
import {errorResponse,type Runtime} from '@/lib/forum';
export const dynamic='force-dynamic';
async function handle(req:Request){try{return await backupRoute(req,env as unknown as Runtime)}catch(e){return errorResponse(e)}}
export const GET=handle;
export const POST=handle;
