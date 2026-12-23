// Test: the admin UI + service worker are wired for incoming-text push alerts.
// (The crypto correctness is covered by webpush_crypto.js; this covers the wiring.)
// Run: node scripts/tests/push_ui_wiring.js
const fs=require('fs');
const path=require('path');
const root=path.join(__dirname,'..','..');
const html=fs.readFileSync(path.join(root,'admin.html'),'utf8');
const sw=fs.readFileSync(path.join(root,'sw.js'),'utf8');

let pass=0, fail=0;
function assert(name, cond, got){ if(cond){pass++; console.log('  ok  '+name);} else {fail++; console.log('  FAIL '+name+(got!==undefined?'  (got: '+JSON.stringify(got)+')':''));} }

// --- admin.html ---
assert('VAPID public key constant present', /const VAPID_PUBLIC_KEY='BPQC4PBkGybCngP8/.test(html));
assert('enablePushAlerts() exists', /async function enablePushAlerts\(\)\{/.test(html));
assert('requests Notification permission', /Notification\.requestPermission\(\)/.test(html));
assert('subscribes via pushManager with the VAPID key', /pushManager\.subscribe\(\{ userVisibleOnly:true, applicationServerKey:urlBase64ToUint8Array\(VAPID_PUBLIC_KEY\)/.test(html));
assert('POSTs the subscription to push_subscriptions (upsert by endpoint)', /push_subscriptions\?on_conflict=endpoint/.test(html));
assert('saves user_id + endpoint + keys', /user_id:staffUserId, endpoint:sub\.endpoint, p256dh:j\.keys\.p256dh, auth:j\.keys\.auth/.test(html));
assert('iPhone needs-install guard exists', /function iosNeedsInstall\(\)\{/.test(html) && /Add to Home Screen/.test(html));
assert('enable button present + wired', /id="pushEnable"/.test(html) && /if\(t\.id==='pushEnable'\)\{ enablePushAlerts\(\); return; \}/.test(html));

// --- sw.js ---
assert('service worker handles push', /addEventListener\("push"/.test(sw));
assert('push shows a notification with body + data.url', /showNotification\(data\.title,[\s\S]{0,400}data:\s*\{ url:/.test(sw));
assert('notificationclick focuses/opens the admin app', /addEventListener\("notificationclick"/.test(sw) && /openWindow\(target\)/.test(sw));
assert('shell cache bumped to v3 (so the new SW is picked up)', /SHELL_CACHE = "pk-shell-v3"/.test(sw));

// --- sms-incoming fires the alert, fire-and-forget ---
const inbound=fs.readFileSync(path.join(root,'supabase','functions','sms-incoming','index.ts'),'utf8');
// logged first, then a fire-and-forget push (order matters: logging must not depend on push)
const insertIdx=inbound.indexOf('from("messages").insert');
const fetchIdx=inbound.indexOf('fetch(`${FN_BASE}/push-notify`');
assert('sms-incoming calls push-notify AFTER logging the message', insertIdx>=0 && fetchIdx>insertIdx);
assert('the push-notify call is fire-and-forget (.catch, not awaited)', /fetch\(`\$\{FN_BASE\}\/push-notify`[\s\S]{0,260}\.catch\(\(\) => \{\}\)/.test(inbound));
assert('push-notify call carries the internal secret header', /"x-internal-secret": internalSecret/.test(inbound));

console.log('\n'+pass+' passed, '+fail+' failed');
process.exit(fail?1:0);
