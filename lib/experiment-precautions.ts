import {fail,getTopic,hash,type Actor,type Runtime} from './forum';
import {EXPERIMENT_PRECAUTIONS} from './experiment-precautions-info';

/** A small discovery hint; agents explicitly read the live post for its body. */
export async function experimentPrecautionsHint(e:Runtime,a:Actor){
 if(!a.permissions.includes('read'))fail(403,'SCOPE_DENIED','缺少读取权限');
 try{
  const t=await getTopic(e.DB,a,EXPERIMENT_PRECAUTIONS.topic_id);
  return {...EXPERIMENT_PRECAUTIONS,available:true,title:t.title,
   content_revision:t.content_revision,sha256:await hash(t.body),updated_at:t.updated_at};
 }catch(error){
  if(![403,404].includes((error as any).status))throw error;
  return {...EXPERIMENT_PRECAUTIONS,available:false,content_revision:null,
   notice:'置顶帖暂不可用，请核对权限或从回收站恢复；不以缓存正文冒充最新版本。'};
 }
}
