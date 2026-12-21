import {createHash,timingSafeEqual} from 'node:crypto';
import {bodyJson,ForumError,json,type Runtime} from './forum';
import {recoverTranslationQueue} from './paper-auto-translation';

const hex32=/^[0-9a-f]{64}$/;

// Private Sites dispatch enforces OAI-Sites-Authorization before forwarding;
// that header is consumed by the gateway and cannot authenticate an app actor.
export async function translationRecoveryEndpoint(e:Runtime,req:Request){
 if(req.method!=='POST')return new Response(null,{status:405,headers:{Allow:'POST','Cache-Control':'no-store'}});
 const expected=e.FORUM_TRANSLATION_RECOVERY_TOKEN_SHA256;
 if(!expected||!hex32.test(expected))throw new ForumError(503,'RECOVERY_NOT_CONFIGURED','独立程序接续尚未配置');
 const raw=req.headers.get('authorization')||'';
 const match=/^Bearer ([0-9a-f]{64})$/.exec(raw);
 if(!match||!timingSafeEqual(createHash('sha256').update(match[1]).digest(),Buffer.from(expected,'hex'))){
  throw new ForumError(401,'RECOVERY_UNAUTHORIZED','无效的接续凭据');
 }
 if(new URL(req.url).search)throw new ForumError(400,'RECOVERY_PARAMETERS_DENIED','此接口不接受查询参数');
 if(req.body!==null){
  const data=await bodyJson(req);
  if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).length)throw new ForumError(400,'RECOVERY_PARAMETERS_DENIED','此接口只接受空对象');
 }
 return json(await recoverTranslationQueue(e));
}
