// Server helper regression tests only; does not simulate a real browser login.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import ts from 'typescript';
const unitDirectory=fs.mkdtempSync(path.resolve('.sites-runtime/identity-'));
fs.writeFileSync(unitDirectory+'/forum.mjs',`import {createHash} from 'node:crypto';export const hash = async x=>createHash('sha256').update(x).digest('hex');`);
const output=path.resolve('.sites-runtime/login');fs.mkdirSync(output,{recursive:true});
let source=ts.transpileModule(fs.readFileSync('app/chatgpt-auth.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;
source=source.replace('import { headers } from "next/headers";','const headers=async()=>globalThis.__testHeaders;')
 .replace('import { env } from "cloudflare:workers";','const env=globalThis.__testEnv;')
 .replace('import { hash } from "@/lib/forum";',"import { hash } from '"+unitDirectory+"/forum.mjs';")
 .replace('import { redirect } from "next/navigation";','const redirect=()=>{throw new Error("Unexpected redirect")};');
fs.writeFileSync(output+'/auth.mjs',source);
const {hash}=await import(unitDirectory+'/forum.mjs');
globalThis.__testEnv={FORUM_OWNER_EMAIL_SHA256:await hash('owner@example.test')};
const {getChatGPTAccess}=await import(output+'/auth.mjs');
for(const [name,headers,code] of [
 ['owner email without platform ID remains valid',{'oai-authenticated-user-email':'OWNER@example.test'},'OK'],
 ['wrong account gets actionable mismatch code',{'oai-authenticated-user-email':'different@example.test'},'OWNER_MISMATCH'],
 ['missing identity remains rejected',{},'IDENTITY_MISSING'],
 ['platform ID cannot override owner mismatch',{'oai-authenticated-user-email':'different@example.test','oai-authenticated-user-id':'spoofed'},'OWNER_MISMATCH']
]){globalThis.__testHeaders=new Headers(headers);const result=await getChatGPTAccess();assert.equal(result.code,code);assert.equal(!!result.user,code==='OK');console.log('PASS '+name)}
globalThis.__testEnv.FORUM_OWNER_EMAIL_SHA256=undefined;
globalThis.__testHeaders=new Headers({'oai-authenticated-user-email':'owner@example.test'});
assert.equal((await getChatGPTAccess()).code,'IDENTITY_INCOMPLETE');
console.log('PASS incomplete platform identity fails closed');
console.log('TOTAL 5 PASSED; real browser session still requires user verification');
