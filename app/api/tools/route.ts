import { env } from 'cloudflare:workers';
import { authenticate,bodyJson,errorResponse,json,runTool,type Runtime } from '@/lib/forum';
export const dynamic='force-dynamic';
export async function POST(req:Request){try{const e=env as unknown as Runtime,a=await authenticate(req,e,'api'),b=await bodyJson(req);return json(await runTool(e,a,b.name,b.arguments??{}))}catch(e){return errorResponse(e)}}
