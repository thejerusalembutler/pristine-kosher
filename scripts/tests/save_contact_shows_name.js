// Test: after saving a contact, the saved name shows right away — the view
// re-renders, and the Messages list/header prefer the saved customer's name over
// the raw number (the bug: saving from a thread left it showing the number).
// Run: node scripts/tests/save_contact_shows_name.js
const fs=require('fs');
const path=require('path');
const html=fs.readFileSync(path.join(__dirname,'..','..','admin.html'),'utf8');

let pass=0, fail=0;
function assert(name, cond, got){ if(cond){pass++; console.log('  ok  '+name);} else {fail++; console.log('  FAIL '+name+(got!==undefined?'  (got: '+JSON.stringify(got)+')':''));} }

// save re-renders the current view (messages included), not only the customers tab
assert('save re-renders Messages when on the messages tab',
  /if\(tab==='customers'\) drawCustList\(\);\s*\n\s*else if\(tab==='messages'\) renderMessages\(\);\s*\n\s*else render\(\);/.test(html));

// the saved customer is added to the cache so customerForThread can find it
assert('new customer is unshifted into custCache',
  /if\(custCache\) custCache\.unshift\(\{id:created\.id,full_name:name/.test(html));

// conversation LIST prefers a saved customer's name
assert('conversation list prefers the saved customer name',
  /const savedName=\(customerForThread\(c\.key\)\|\|\{\}\)\.full_name\|\|'';\s*\n\s*const name=savedName\|\|c\.name\|\|c\.phone\|\|c\.key;/.test(html));

// thread HEADER prefers a saved customer's name
assert('thread header prefers the saved customer name',
  /const headName=\(threadCust&&threadCust\.full_name\)\|\|sel&&sel\.name\|\|'';/.test(html));
assert('header title uses headName',
  /<b>\$\{esc\(headName\|\|sel\.phone\|\|sel\.key\)\}<\/b>/.test(html));

// Save contact pre-fills the Add-customer name box from a lead's known name.
// A conversation that only RECEIVED a text has no c.name, so without the
// nameForNumber(k) fallback the box opened blank for a known lead.
assert('Save contact falls back to nameForNumber for the prefilled name',
  /openAddCustomer\(\{phone:[^}]*name:\(c&&c\.name\)\|\|\(nt&&nt\.name\)\|\|nameForNumber\(k\)\|\|''\}\)/.test(html));

console.log('\n'+pass+' passed, '+fail+' failed');
process.exit(fail?1:0);
