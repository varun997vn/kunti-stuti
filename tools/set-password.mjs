// Change the app's password:  node tools/set-password.mjs   (asks for the old and new one; then commit and push data/ and sw.js)
import {createInterface} from 'node:readline/promises';import {open,seal} from './seal.mjs';
const r=createInterface({input:process.stdin,output:process.stdout});
const old=process.env.OLD_PASSWORD??await r.question('Current password: '),nw=process.env.NEW_PASSWORD??await r.question('New password (12 or more characters): ');r.close();
if(nw.trim().length<12){console.error('Too short. The encrypted files are public, so a short password can be guessed. Use 12 or more characters.');process.exit(1)}
let c;try{c=await open(old)}catch{console.error('The current password is wrong. Nothing was changed.');process.exit(1)}
await seal(...c,nw);console.log('Password changed. Commit and push data/ and sw.js to publish it.');
