// Regression test for the #view click delegation: the per-conversation pin and
// "mark unread" controls sit INSIDE the .msgconv <button>. The handler resolves
// its target with e.target.closest(<selector>). If that selector only matches
// 'button,a', a click on the <span> control resolves to the parent button and the
// pin/unread branch never fires (the conversation just gets opened instead).
// This test pins the selector so those controls keep working.
// Run: node scripts/tests/inbox_click.js
const fs=require('fs');
const path=require('path');
const html=fs.readFileSync(path.join(__dirname,'..','..','admin.html'),'utf8');

let pass=0, fail=0;
function assert(name, cond, got){ if(cond){pass++; console.log('  ok  '+name);} else {fail++; console.log('  FAIL '+name+(got!==undefined?'  (got: '+JSON.stringify(got)+')':''));} }

// Find the #view click handler's target-resolution line (allow comment lines
// between the handler opening and the `const t=` line).
const h=html.slice(html.indexOf("$('#view').addEventListener('click'"));
const m=h.match(/const t=e\.target\.closest\(([^)]*)\);/);
assert('found the #view click handler closest() call', !!m, m&&m[0]);
const selector=m?m[1]:'';

// The controls are <span data-msgpin> / <span data-msgunread>. For the handler to
// see them, closest() must match those attributes (not only button,a).
assert('closest() selector matches data-msgpin', /data-msgpin/.test(selector), selector);
assert('closest() selector matches data-msgunread', /data-msgunread/.test(selector), selector);

console.log('\n'+pass+' passed, '+fail+' failed');
process.exit(fail?1:0);
