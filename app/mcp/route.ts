import { env } from 'cloudflare:workers';
import { handleMcp } from '@/lib/mcp';
import type { Runtime } from '@/lib/forum';
export const dynamic='force-dynamic';
export async function POST(req:Request){return handleMcp(req,env as unknown as Runtime)}
export async function GET(){return new Response(null,{status:405,headers:{Allow:'POST','Cache-Control':'no-store'}})}
