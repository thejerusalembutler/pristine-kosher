// Regression test for the cell-first calling bug: when staff use "Ring my cell
// first", Twilio POSTs voice-outbound when the CELL answers, and that POST body
// carries To=<staff cell>. The destination must come from the "Customer" query
// param (set by voice-click2call), NOT the POST "To" — otherwise voice-outbound
// redials the staff cell instead of the customer ("it calls my number again").
//
// This models voice-outbound's destination-resolution precedence and pins it.
// Run: node scripts/tests/voice_outbound_dest.js
const fs=require('fs');
const path=require('path');

// Resolve destination exactly as voice-outbound does (query Customer > form To > query To).
function resolveDest(fullUrl, formObj){
  const url=new URL(fullUrl);
  const form={get:(k)=>Object.prototype.hasOwnProperty.call(formObj,k)?formObj[k]:null};
  return String(url.searchParams.get('Customer') || form.get('To') || url.searchParams.get('To') || '').trim();
}

let pass=0, fail=0;
function assert(name, cond, got){ if(cond){pass++; console.log('  ok  '+name);} else {fail++; console.log('  FAIL '+name+(got!==undefined?'  (got: '+JSON.stringify(got)+')':''));} }

const BASE='https://ref.supabase.co/functions/v1/voice-outbound';

// 1) THE BUG: cell-first. URL has ?Customer=<customer>; POST body To=<staff cell>.
//    Must dial the CUSTOMER, never the cell.
assert('cell-first dials the customer, not the staff cell',
  resolveDest(BASE+'?Customer=%2B13015550001', {To:'+14436168562', From:'+18457567437'})==='+13015550001',
  resolveDest(BASE+'?Customer=%2B13015550001', {To:'+14436168562'}));

// 2) Browser path: no query param; customer is the POST "To". Must still work.
assert('browser path dials the POST To',
  resolveDest(BASE, {To:'+13015550001'})==='+13015550001');

// 3) Legacy ?To= (no Customer, no form To) still honored.
assert('legacy ?To= still works',
  resolveDest(BASE+'?To=%2B13015550001', {})==='+13015550001');

// 4) Empty when nothing supplied.
assert('nothing supplied => empty', resolveDest(BASE, {})==='' , resolveDest(BASE, {}));

// 5) Guard: the two source files are wired consistently.
const click=fs.readFileSync(path.join(__dirname,'..','..','supabase','functions','voice-click2call','index.ts'),'utf8');
const outb=fs.readFileSync(path.join(__dirname,'..','..','supabase','functions','voice-outbound','index.ts'),'utf8');
assert('voice-click2call sends ?Customer=', /voice-outbound\?Customer=\$\{encodeURIComponent\(customer\)\}/.test(click));
assert('voice-outbound reads Customer first', /searchParams\.get\("Customer"\)\s*\|\|\s*form\.get\("To"\)/.test(outb));

console.log('\n'+pass+' passed, '+fail+' failed');
process.exit(fail?1:0);
