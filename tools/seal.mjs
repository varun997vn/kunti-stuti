// Encrypts the plain content into data/. Used by the build and by set-password.mjs.
import {webcrypto as wc} from 'node:crypto';
import {readFileSync,writeFileSync,readdirSync,unlinkSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
export const root=fileURLToPath(new URL('..',import.meta.url));
const b64=u=>Buffer.from(u).toString('base64'),ub=s=>new Uint8Array(Buffer.from(s,'base64'));
export const ITER=600000;
export async function key(pw,salt,iter,use){const m=await wc.subtle.importKey('raw',new TextEncoder().encode(pw.normalize('NFKC').trim()),'PBKDF2',false,['deriveKey']);
  return wc.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:iter},m,{name:'AES-GCM',length:256},false,use)}
export async function seal(text,audio,pw){
  const salt=wc.getRandomValues(new Uint8Array(16)),k=await key(pw,salt,ITER,['encrypt']);
  const enc=async d=>{const iv=wc.getRandomValues(new Uint8Array(12));return[iv,new Uint8Array(await wc.subtle.encrypt({name:'AES-GCM',iv},k,d))]};
  const [ti,t]=await enc(text),[ai,a]=await enc(audio),name=`audio.${createHash('sha256').update(a).digest('hex').slice(0,12)}.enc`;
  for(const f of readdirSync(root+'data'))if(/^audio\..*\.enc$/.test(f))unlinkSync(root+'data/'+f);
  writeFileSync(root+'data/'+name,a);
  writeFileSync(root+'data/vault.json',JSON.stringify({v:1,iter:ITER,salt:b64(salt),text:{iv:b64(ti),ct:b64(t)},audio:{iv:b64(ai),file:name,bytes:a.length}}));
  stamp()}
export async function open(pw){const v=JSON.parse(readFileSync(root+'data/vault.json','utf8')),k=await key(pw,ub(v.salt),v.iter,['decrypt']);
  const dec=(iv,d)=>wc.subtle.decrypt({name:'AES-GCM',iv:ub(iv)},k,d).then(x=>new Uint8Array(x));
  return[await dec(v.text.iv,ub(v.text.ct)),await dec(v.audio.iv,readFileSync(root+'data/'+v.audio.file))]}
// gives sw.js a new version whenever any published file changes, so installed copies update
export function stamp(){const h=createHash('sha256');for(const f of['index.html','style.css','app.js','manifest.webmanifest','data/vault.json'])h.update(readFileSync(root+f));
  const p=root+'sw.js',s=readFileSync(p,'utf8');writeFileSync(p,s.replace(/const VERSION='[^']*'/,`const VERSION='${h.digest('hex').slice(0,10)}'`))}
// replaces only the text, keeping the key and the audio file, so phones stay unlocked and don't download the chanting again
export async function resealText(text,pw){await open(pw);const p=root+'data/vault.json',v=JSON.parse(readFileSync(p,'utf8')),k=await key(pw,ub(v.salt),v.iter,['encrypt']),iv=wc.getRandomValues(new Uint8Array(12));
  v.text={iv:b64(iv),ct:b64(new Uint8Array(await wc.subtle.encrypt({name:'AES-GCM',iv},k,text)))};writeFileSync(p,JSON.stringify(v));stamp()}
