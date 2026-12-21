import type {Runtime} from './forum';

export const agentMonth=(at=Date.now())=>new Date(at+8*60*60*1000).toISOString().slice(0,7);

export async function agentUsage(e:Runtime,month=agentMonth()){
 const row=await e.DB.prepare("SELECT COALESCE(SUM(charged_micro_usd),0) AS lifetime,COALESCE(SUM(CASE WHEN month=? THEN charged_micro_usd ELSE 0 END),0) AS monthly,COALESCE(SUM(CASE WHEN month=? AND state='RESERVED' THEN charged_micro_usd ELSE 0 END),0) AS pending FROM agent_usage").bind(month,month).first<any>();
 return {month,lifetime:Number(row.lifetime),monthly:Number(row.monthly),pending:Number(row.pending)};
}
