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
const put=async(k,d)=>{const iv=wc.getRandomValues(new Uint8Array(12)),a=new Uint8Array(await wc.subtle.encrypt({name:'AES-GCM',iv},k,d)),file=`audio.${createHash('sha256').update(a).digest('hex').slice(0,12)}.enc`;
  writeFileSync(root+'data/'+file,a);return{iv:b64(iv),file,bytes:a.length}};
const tidy=v=>{const used=[v.audio,...Object.values(v.packs??{})].map(p=>p.file);for(const f of readdirSync(root+'data'))if(/^audio\..*\.enc$/.test(f)&&!used.includes(f))unlinkSync(root+'data/'+f)};
const load=()=>JSON.parse(readFileSync(root+'data/vault.json','utf8')),store=v=>{writeFileSync(root+'data/vault.json',JSON.stringify(v));tidy(v);stamp()};
const sealText=async(k,t)=>{const iv=wc.getRandomValues(new Uint8Array(12));return{iv:b64(iv),ct:b64(new Uint8Array(await wc.subtle.encrypt({name:'AES-GCM',iv},k,t)))}};
// packs: {r: sound of Rudram, c: sound of Chamakam}. A new salt and key: every device has to enter the password again.
export async function seal(text,audio,packs,pw){const salt=wc.getRandomValues(new Uint8Array(16)),k=await key(pw,salt,ITER,['encrypt']),v={v:2,iter:ITER,salt:b64(salt),text:await sealText(k,text),audio:await put(k,audio),packs:{}};
  for(const[b,d]of Object.entries(packs))v.packs[b]=await put(k,d);store(v)}
export async function open(pw){const v=load(),k=await key(pw,ub(v.salt),v.iter,['decrypt']);
  const dec=(iv,d)=>wc.subtle.decrypt({name:'AES-GCM',iv:ub(iv)},k,d).then(x=>new Uint8Array(x)),file=p=>dec(p.iv,readFileSync(root+'data/'+p.file)),packs={};
  for(const[b,p]of Object.entries(v.packs??{}))packs[b]=await file(p);
  return[await dec(v.text.iv,ub(v.text.ct)),await file(v.audio),packs]}
// gives sw.js a new version whenever any published file changes, so installed copies update
export function stamp(){const h=createHash('sha256');for(const f of['index.html','style.css','app.js','manifest.webmanifest','data/vault.json'])h.update(readFileSync(root+f));
  const p=root+'sw.js',s=readFileSync(p,'utf8');writeFileSync(p,s.replace(/const VERSION='[^']*'/,`const VERSION='${h.digest('hex').slice(0,10)}'`))}
// replaces the text, and any sound files given, keeping the key, so phones stay unlocked and only download what is new
export async function update(text,packs,pw){await open(pw);const v=load(),k=await key(pw,ub(v.salt),v.iter,['encrypt']);v.v=2;v.text=await sealText(k,text);v.packs??={};
  for(const[b,d]of Object.entries(packs))v.packs[b]=await put(k,d);store(v)}
