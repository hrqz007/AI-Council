// This is also exercised by the real workerd engine in translation-worker.test.mjs.
// Older deployed Workers reject redirect:"error" before any network request.
export function deepSeekRequest(key:string,payload:unknown,signal:AbortSignal):Request{
 return translationRequest('https://api.deepseek.com',key,payload,signal);
}
export function translationRequest(baseUrl:string,key:string,payload:unknown,signal:AbortSignal):Request{
 return new Request(baseUrl+'/chat/completions',{
  method:'POST',redirect:'manual',signal,
  headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},
  body:JSON.stringify(payload)
 });
}
