// Validates supabase/functions/_shared/webpush.ts against the trusted http_ece
// library (the same aes128gcm implementation web-push uses): encrypt a payload
// with OUR code, decrypt it with http_ece, and confirm it round-trips. Also
// checks the VAPID JWT is well-formed. This proves a real browser can decrypt
// our push payloads.
//
// Requires dev deps http_ece + web-push. If they're not installed, the test
// SKIPS (prints a note and exits 0) rather than failing — so CI without them
// isn't blocked. To run the real check: npm i -D http_ece web-push
// Run: node scripts/tests/webpush_crypto.js
const fs=require('fs');
const path=require('path');
const { webcrypto } = require('crypto');
const nodeCrypto = require('crypto');

let ece, webpush;
try { ece = require('http_ece'); webpush = require('web-push'); }
catch(_) { console.log('  ..  SKIP: install dev deps to run (npm i -D http_ece web-push)'); console.log('\n0 passed, 0 failed (skipped)'); process.exit(0); }

let pass=0, fail=0;
function ok(n,c){ if(c){pass++;console.log('  ok  '+n);} else {fail++;console.log('  FAIL '+n);} }

// Load webpush.ts and strip TS types so Node can run the crypto functions.
let src=fs.readFileSync(path.join(__dirname,'..','..','supabase','functions','_shared','webpush.ts'),'utf8');
src=src.split('// ---------- assemble the full push request')[0]  // drop buildPushRequest (multi-line type)
  .replace(/: Uint8Array\[\]/g,'')
  .replace(/: Uint8Array/g,'').replace(/: CryptoKey/g,'').replace(/: string/g,'').replace(/: number/g,'')
  .replace(/: JsonWebKey/g,'').replace(/: Promise<[^>]*>/g,'')
  .replace(/: \{ body: Uint8Array \}/g,'')
  .replace(/export function /g,'function ').replace(/export async function /g,'async function ')
  .replace(/ as JsonWebKey/g,'');
src+='\nmodule.exports={encryptPayload,vapidAuthHeader,b64urlToBytes,bytesToB64url};';
const mod={exports:{}};
new Function('module','exports','crypto','atob','btoa',src)(mod,mod.exports,webcrypto,
  s=>Buffer.from(s,'base64').toString('binary'), b=>Buffer.from(b,'binary').toString('base64'));
const { encryptPayload, vapidAuthHeader, b64urlToBytes, bytesToB64url } = mod.exports;

(async()=>{
  // client (browser) subscription keypair via Node ECDH (http_ece-compatible)
  const client=nodeCrypto.createECDH('prime256v1'); client.generateKeys();
  const clientPubRaw=new Uint8Array(client.getPublicKey());
  const authSecret=webcrypto.getRandomValues(new Uint8Array(16));
  const p256dh=bytesToB64url(clientPubRaw), authB64=bytesToB64url(authSecret);

  const payload=JSON.stringify({title:'Pristine Kosher',body:'Dina: test',url:'/admin.html#messages'});
  const { body }=await encryptPayload(payload,p256dh,authB64);
  ok('idlen byte = 65 (server key length)', body[20]===65);

  const decrypted=ece.decrypt(Buffer.from(body),{version:'aes128gcm',privateKey:client,authSecret:Buffer.from(authSecret)});
  ok('http_ece decrypts our payload back to the original (a real browser could read it)', decrypted.toString('utf8')===payload);

  const vapid=webpush.generateVAPIDKeys();
  const hdr=await vapidAuthHeader('https://fcm.googleapis.com/fcm/send/abc',vapid.publicKey,vapid.privateKey,'mailto:info@pristinekosher.com');
  ok('vapid header shape (t=, k=)', /^vapid t=.+,k=.+$/.test(hdr));
  const claims=JSON.parse(Buffer.from(hdr.split('t=')[1].split(',k=')[0].split('.')[1].replace(/-/g,'+').replace(/_/g,'/'),'base64').toString());
  ok('vapid aud = endpoint origin', claims.aud==='https://fcm.googleapis.com');
  ok('vapid exp within 24h', claims.exp>Math.floor(Date.now()/1000)&&claims.exp<=Math.floor(Date.now()/1000)+86400);

  console.log('\n'+pass+' passed, '+fail+' failed');
  process.exit(fail?1:0);
})();
