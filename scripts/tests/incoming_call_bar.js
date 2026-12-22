// Tests for the branded incoming-call bar.
// Run: node scripts/tests/incoming_call_bar.js
const fs=require('fs');
const path=require('path');
const html=fs.readFileSync(path.join(__dirname,'..','..','admin.html'),'utf8');
function extract(name){
  const marker=(html.includes('async function '+name+'(')?'async function ':'function ')+name+'(';
  const start=html.indexOf(marker);
  if(start<0) throw new Error('could not find '+name+' in admin.html');
  let i=html.indexOf('{',start), depth=0, end=-1;
  for(;i<html.length;i++){ if(html[i]==='{')depth++; else if(html[i]==='}'){depth--; if(depth===0){end=i+1;break;}} }
  return html.slice(start,end);
}
let pass=0, fail=0;
function assert(name, cond, got){ if(cond){pass++; console.log('  ok  '+name);} else {fail++; console.log('  FAIL '+name+(got!==undefined?'  (got: '+JSON.stringify(got)+')':''));} }

eval(extract('fmtPhone'));

// --- fmtPhone ---
assert('formats +1 E.164', fmtPhone('+18457567437')==='(845) 756-7437', fmtPhone('+18457567437'));
assert('formats bare 10-digit', fmtPhone('8457567437')==='(845) 756-7437', fmtPhone('8457567437'));
assert('falls back on odd input', fmtPhone('12')==='12', fmtPhone('12'));
assert('empty stays empty', fmtPhone('')==='' , fmtPhone(''));

// --- static wiring: branding + caller capture ---
assert('incoming bar leads with the business name', /📞 <b>Pristine Kosher<\/b> — incoming/.test(html));
assert('on-call bar also shows the business name', /🟢 <b>Pristine Kosher<\/b>/.test(html));
assert('captures the caller number from the SDK', /voiceFrom=\(c&&c\.parameters&&c\.parameters\.From\)\|\|''/.test(html));
assert('ensures customer list is loaded on incoming (for the name)', /voiceDevice\.on\('incoming'[\s\S]*ensureCustCache\(\);/.test(html));
assert('clears voiceFrom when the bar goes idle', /if\(bar\) bar\.remove\(\); voiceFrom='';/.test(html));
assert('looks up caller name via customerForThread', /customerForThread\(voiceFrom\)/.test(html));

console.log('\n'+pass+' passed, '+fail+' failed');
process.exit(fail?1:0);
