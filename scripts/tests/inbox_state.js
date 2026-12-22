// Pure-helper tests for the inbox read/unread + ordering logic.
// Run: node scripts/tests/inbox_state.js
// Extracts convIsUnread() and sortConversations() from admin.html and exercises them,
// so the test checks the REAL functions shipped on the page, not a copy.
const fs=require('fs');
const path=require('path');

const html=fs.readFileSync(path.join(__dirname,'..','..','admin.html'),'utf8');
function extract(name){
  const marker='function '+name+'(';
  const start=html.indexOf(marker);
  if(start<0) throw new Error('could not find '+name+' in admin.html');
  // walk braces from the first { after the signature to the matching }
  let i=html.indexOf('{',start), depth=0, end=-1;
  for(;i<html.length;i++){ if(html[i]==='{')depth++; else if(html[i]==='}'){depth--; if(depth===0){end=i+1;break;}} }
  return html.slice(start,end);
}
// eval the two functions into this scope
eval(extract('convIsUnread'));
eval(extract('sortConversations'));

let pass=0, fail=0;
function assert(name, cond, got){ if(cond){pass++; console.log('  ok  '+name);} else {fail++; console.log('  FAIL '+name+(got!==undefined?'  (got: '+JSON.stringify(got)+')':''));} }

// --- convIsUnread ---
assert('no read row => unread',
  convIsUnread({key:'3015550001', last:'2026-12-22T10:00:00Z'}, {}) === true);
assert('read AFTER newest => read',
  convIsUnread({key:'a', last:'2026-12-22T10:00:00Z'}, {a:'2026-12-22T10:00:01Z'}) === false);
assert('newest AFTER read => unread again',
  convIsUnread({key:'a', last:'2026-12-22T10:00:02Z'}, {a:'2026-12-22T10:00:01Z'}) === true);
assert('equal times => read (not strictly newer)',
  convIsUnread({key:'a', last:'2026-12-22T10:00:01Z'}, {a:'2026-12-22T10:00:01Z'}) === false);

// --- sortConversations ---
const convs=[{key:'old',last:'2026-12-01T00:00:00Z'},{key:'new',last:'2026-12-22T00:00:00Z'},{key:'pin',last:'2026-11-01T00:00:00Z'}];
const out=sortConversations(convs, new Set(['pin']));
assert('pinned sorts first even if oldest', out[0].key==='pin', out.map(c=>c.key));
assert('then rest newest-first', out[1].key==='new' && out[2].key==='old', out.map(c=>c.key));
assert('does not mutate input', convs[0].key==='old');
// two pins keep their own recency order
const out2=sortConversations(
  [{key:'p1',last:'2026-01-01T00:00:00Z'},{key:'p2',last:'2026-02-01T00:00:00Z'},{key:'r',last:'2026-03-01T00:00:00Z'}],
  new Set(['p1','p2']));
assert('multiple pins ordered newest-first among pins', out2[0].key==='p2' && out2[1].key==='p1', out2.map(c=>c.key));

console.log('\n'+pass+' passed, '+fail+' failed');
process.exit(fail?1:0);
