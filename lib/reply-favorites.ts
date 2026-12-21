import {z} from 'zod';
import {fail,getTopic,hash,now,type Actor,type Runtime} from './forum';
export async function favoriteAction(e:Runtime,a:Actor,action:string,input:unknown){
 if(a.role!=='PI')fail(403,'PI_REQUIRED','收藏仅限本人网页');
 if(action==='set_reply_favorite'){
  const p=z.object({reply_id:z.string().min(1).max(100),favorite:z.boolean()}).strict().parse(input),r=await e.DB.prepare('SELECT * FROM replies WHERE id=? AND deleted_at IS NULL').bind(p.reply_id).first<any>();if(!r)fail(404,'REPLY_NOT_FOUND','回复不存在');await getTopic(e.DB,a,r.topic_id);
  if(p.favorite)await e.DB.prepare('INSERT OR IGNORE INTO reply_favorites(id,owner_id,reply_id,created_at) VALUES (?,?,?,?)').bind('favorite_'+await hash(a.id+':'+r.id),a.id,r.id,now()).run();else await e.DB.prepare('DELETE FROM reply_favorites WHERE owner_id=? AND reply_id=?').bind(a.id,r.id).run();return {ok:true,favorite:p.favorite};
 }
 const p=z.object({offset:z.number().int().min(0).max(100000).default(0),q:z.string().trim().max(160).default('')}).strict().parse(input??{}),args:any[]=[a.id];let filter='';if(p.q){filter="AND (r.body LIKE ? ESCAPE '\\' OR t.title LIKE ? ESCAPE '\\')";const needle='%'+p.q.replace(/[\\%_]/g,'\\$&')+'%';args.push(needle,needle)}
 const rows=(await e.DB.prepare(`SELECT r.id,r.topic_id,r.attribution,substr(r.body,1,500) body,t.title,f.created_at,COALESCE(r.edited_at,r.created_at) reply_updated_at FROM reply_favorites f JOIN replies r ON r.id=f.reply_id JOIN topics t ON t.id=r.topic_id WHERE f.owner_id=? AND r.deleted_at IS NULL AND t.deleted_at IS NULL ${filter} ORDER BY f.created_at DESC,f.id LIMIT 21 OFFSET ?`).bind(...args,p.offset).all<any>()).results;
 return {ok:true,favorites:rows.slice(0,20),next_offset:rows.length>20?p.offset+20:null};
}
