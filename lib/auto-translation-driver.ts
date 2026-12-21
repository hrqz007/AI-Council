import type {Runtime} from './forum';
import {advanceAutoTranslationJob,recoverTranslationQueue} from './paper-auto-translation';
import {continueAfterResponse} from './worker-lifetime';

export function wakePaperTranslation(env: Runtime, jobId: string): void {
  continueAfterResponse(async () => {
    try {
      await advanceAutoTranslationJob(env, jobId);
    } catch {
      console.error(JSON.stringify({event:'AUTO_TRANSLATION_WAKE_DEFERRED',job_id:jobId}));
    }
  });
}

// A normal authenticated browser request offers a short execution window. A
// reader opening several panels must not fan out many DB probes in one isolate.
// The persistent claim in D1 also coordinates these requests across isolates.
const nextProbe = new WeakMap<Runtime, number>();
export function wakeAfterForumRequest(env: Runtime, req: Request): void {
  if (req.headers.get('origin')!==new URL(req.url).origin || req.headers.get('sec-fetch-site')==='cross-site') return;
  continueAfterResponse(async () => {
    const at=Date.now();
    if ((nextProbe.get(env)??0)>at) return;
    nextProbe.set(env,at+30000);
    try {
      const result=await recoverTranslationQueue(env);
      nextProbe.set(env,Date.now()+(result.has_immediate_work?1000:15000));
    } catch {
      console.error(JSON.stringify({event:'AUTO_TRANSLATION_RECOVERY_DEFERRED'}));
    }
  });
}
